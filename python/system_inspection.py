"""Bounded hardware/network observations; no shell, secrets or arbitrary paths."""
import concurrent.futures
import fcntl
import ipaddress
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time


def command(program, args, timeout=5):
    executable = shutil.which(program)
    if not executable:
        return {"available": False, "error": "Program not installed: " + program}
    try:
        result = subprocess.run([executable] + args, capture_output=True,
                                text=True, timeout=timeout, stdin=subprocess.DEVNULL)
        return {"available": True, "exitCode": result.returncode,
                "output": result.stdout[:12000], "error": result.stderr[:1000],
                "truncated": len(result.stdout) > 12000 or len(result.stderr) > 1000}
    except subprocess.TimeoutExpired:
        return {"available": True, "error": "Timed out; result unknown"}
    except OSError as error:
        return {"available": False, "error": error.strerror}


def attribute(file):
    try:
        return Path(file).read_text().strip()[:160]
    except OSError:
        return None


def entries(root, pattern):
    try:
        return sorted(p for p in Path(root).iterdir() if re.fullmatch(pattern, p.name))[:64]
    except OSError:
        return []


def inventory():
    adapters = [{"bus": int(p.name[4:]), "name": attribute(p / "name"),
                 "accessible": os.access("/dev/" + p.name, os.R_OK | os.W_OK)}
                for p in entries("/sys/class/i2c-dev", r"i2c-\d+")]
    devices = []
    for item in entries("/sys/bus/i2c/devices", r"\d+-[0-9a-f]{4}"):
        bus, address = item.name.split("-")
        driver = item / "driver"
        devices.append({"bus": int(bus), "address": "0x" + address[-2:],
                        "name": attribute(item / "name"),
                        "driver": driver.resolve().name if driver.exists() else None})
    return {"i2cAdapters": adapters, "kernelI2cDevices": devices,
            "videoNodes": [{"node": "/dev/" + p.name, "name": attribute(p / "name")}
                           for p in entries("/sys/class/video4linux", r"(?:video|v4l-subdev)\d+")],
            "usb": command("lsusb", []),
            "serial": ["/dev/" + p.name for p in entries("/sys/class/tty", r"tty(?:USB|ACM|AMA|S)\d+")],
            "spi": [p.name for p in entries("/sys/class/spidev", r"spidev\d+\.\d+")],
            "gpioChips": [p.name for p in entries("/dev", r"gpiochip\d+")],
            "limitations": "Kernel inventory is not a complete physical wiring test. GPIO components cannot be identified from wires alone. Built-in UART/SPI nodes do not prove an external board is connected. Video nodes may be codecs; use camera check for CSI sensors. Unbound I2C devices need an explicit i2c scan."}


def i2c_scan(bus):
    allowed = [v.strip() for v in os.getenv("SYSTEM_I2C_SCAN_BUSES", "1").split(",")]
    if not re.fullmatch(r"\d{1,3}", bus) or bus not in allowed:
        raise ValueError("Bus is not in SYSTEM_I2C_SCAN_BUSES. Camera/HDMI buses are not scanned automatically.")
    base = inventory()
    if not Path("/dev/i2c-" + bus).exists():
        return {"status": "unavailable", "bus": int(bus), "reason": "I2C bus device is absent/disabled", "inventory": base}
    lock_path = os.getenv("WHISPLAY_I2C_LOCK_PATH", "/tmp/whisplay-i2c-" + bus + ".lock")
    with open(lock_path, "a") as lock:
        deadline = time.monotonic() + 1
        while True:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    return {"status": "busy", "bus": int(bus), "reason": "OLED/sensor owns the I2C lock; retry later"}
                time.sleep(0.025)
        # Default address-dependent SMBus probe, no forced access or -q/-r.
        result = command("i2cdetect", ["-y", bus], timeout=4)
    addresses = []
    for line in result.get("output", "").splitlines():
        if not re.match(r"^[0-7]0:", line):
            continue
        row = int(line[:2], 16)
        # Fixed columns retain the offset of unused cells in the first/last row.
        for column in range(16):
            cell = line[4 + 3 * column:6 + 3 * column].strip()
            if cell == "UU" or re.fullmatch(r"[0-9a-f]{2}", cell):
                addresses.append({"address": f"0x{row + column:02x}",
                                  "state": "driver_claimed" if cell == "UU" else "responded"})
    return {"bus": int(bus), "status": "ok" if result.get("exitCode") == 0 else "unavailable",
            "addresses": addresses, "probe": result,
            "kernelDevices": base["kernelI2cDevices"],
            "interpretation": "UU means driver-claimed, not absent. An address alone cannot establish a chip model. Only the selected approved header bus was probed."}


def camera():
    program = next((name for name in ("rpicam-hello", "libcamera-hello") if shutil.which(name)), "rpicam-hello")
    result = command(program, ["--list-cameras"], timeout=6)
    sensors = []
    for line in result.get("output", "").splitlines():
        match = re.match(r"\s*(\d+)\s*:\s*(\S+)\s*\[(.*?)\]\s*\((.*?)\)", line)
        if match:
            sensors.append({"index": int(match[1]), "model": match[2], "format": match[3], "devicePath": match[4]})
    return {"status": "detected" if sensors else "none_reported" if result.get("exitCode") == 0 else "unavailable",
            "sensors": sensors, "enumeration": result,
            "videoDevices": command("v4l2-ctl", ["--list-devices"]),
            "interpretation": "Enumerates CSI/ribbon sensors without capturing frames or stopping the camera worker. Detection proves driver enumeration, not successful image capture. /dev/video* alone is not proof of a ribbon camera."}


def wifi():
    return {"networks": command("nmcli", ["--colors", "no", "-t", "-f", "IN-USE,SSID,BSSID,SIGNAL,FREQ,CHAN,SECURITY", "device", "wifi", "list", "--rescan", "yes"], 15),
            "savedConnections": command("nmcli", ["--colors", "no", "-t", "-f", "NAME,UUID,TYPE,DEVICE", "connection", "show"]),
            "note": "Colon/backslash are escaped by nmcli. No passwords are returned. wifi_connect takes a saved Wi-Fi connection UUID, never SSID guessed from similar names. New networks must first be saved locally outside the AI conversation."}


def lan(active=False):
    addresses = command("ip", ["-j", "address", "show"])
    routes = command("ip", ["-j", "route", "show"])
    result = {"addresses": addresses, "routes": routes}
    if active:
        default = next((r for r in json.loads(routes.get("output", "[]")) if r.get("dst") == "default"), None)
        interface = next((d for d in json.loads(addresses.get("output", "[]")) if default and d.get("ifname") == default.get("dev")), None)
        ipv4 = next((a for a in (interface or {}).get("addr_info", []) if a.get("family") == "inet"), None)
        if not ipv4:
            raise ValueError("No connected IPv4 LAN interface")
        network = ipaddress.ip_interface(f"{ipv4['local']}/{ipv4['prefixlen']}").network
        if not network.is_private or network.prefixlen < 24 or network.prefixlen > 30:
            raise ValueError("LAN scan is limited to the directly connected private /24 through /30 subnet")
        targets = [str(ip) for ip in network.hosts() if str(ip) != ipv4["local"]]
        def probe(host):
            response = command("ping", ["-n", "-c", "1", "-W", "1", "-I", interface["ifname"], host], 2)
            return host if response.get("exitCode") == 0 else None
        with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
            result["pingResponders"] = sorted(ip for ip in pool.map(probe, targets) if ip)
        result["scannedSubnet"] = str(network)
    result["neighbors"] = command("ip", ["-j", "neigh", "show"])
    result["limitations"] = "Only discovered neighbors/responders, not a complete device list. ICMP filtering, stale ARP, isolation and sleeping devices affect results. No port scans or external subnets."
    return result


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "hardware"
    if mode == "hardware": result = inventory()
    elif mode == "i2c": result = i2c_scan(sys.argv[2] if len(sys.argv) > 2 else "1")
    elif mode == "camera": result = camera()
    elif mode == "wifi": result = wifi()
    elif mode == "lan": result = lan()
    elif mode == "lan_scan": result = lan(True)
    else: raise ValueError("Unsupported inspection mode")
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        print(json.dumps({"status": "unavailable", "error": str(error)[:400]}))
        sys.exit(1)
