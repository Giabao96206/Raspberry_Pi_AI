"""Apply one human-approved saved Wi-Fi profile, guarded by an NM checkpoint.

NetworkManager owns the rollback deadline, so losing the chatbot/SSH process
cannot strand the Pi on the new network. No passwords or arbitrary commands.
"""
import json
import os
import re
import subprocess
import sys
import urllib.request

UUID = re.compile(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")
NM = "org.freedesktop.NetworkManager"
ROOT = "/org/freedesktop/NetworkManager"


def run(args, timeout=8, privileged=False):
    if privileged and os.getenv("SYSTEM_CONTROL_USE_SUDO", "true") != "false":
        args = ["/usr/bin/sudo", "-n", "--"] + args
    result = subprocess.run(args, text=True, capture_output=True,
                            stdin=subprocess.DEVNULL, timeout=timeout)
    if result.returncode:
        raise RuntimeError("NetworkManager command failed; connection/permissions unavailable")
    return result.stdout.rstrip("\n")


def dbus(method, signature, args, privileged=True):
    text = run(["/usr/bin/busctl", "--system", "--json=short", "call",
                NM, ROOT, NM, method, signature] + args, privileged=privileged)
    return json.loads(text).get("data", [])


def reachable(url):
    try:
        # No proxy environment, credentials, redirects containing secrets, or
        # request data from the model. Only fixed HTTPS hosts and configured TTS.
        with urllib.request.urlopen(url, timeout=4) as response:
            return response.status < 400
    except Exception:
        return False


def switch(uuid, expected_ssid=None):
    if not UUID.fullmatch(uuid):
        raise ValueError("Invalid saved connection UUID")
    uuid = uuid.lower()
    kind = run(["/usr/bin/nmcli", "-g", "connection.type", "connection", "show", "uuid", uuid])
    if kind != "802-11-wireless":
        raise ValueError("Target is not a saved Wi-Fi connection")
    ssid = run(["/usr/bin/nmcli", "--escape", "no", "-g", "802-11-wireless.ssid", "connection", "show", "uuid", uuid])
    if expected_ssid is not None and ssid != expected_ssid:
        raise ValueError("Saved profile changed after confirmation was requested")
    devices = run(["/usr/bin/nmcli", "-t", "-f", "DEVICE,TYPE,STATE", "device", "status"])
    candidates = [line.split(":")[0] for line in devices.splitlines() if line.endswith(":wifi:connected")]
    if len(candidates) != 1 or not re.fullmatch(r"[A-Za-z0-9_.-]{1,32}", candidates[0]):
        raise ValueError("Exactly one connected Wi-Fi interface is required")
    interface = candidates[0]
    old_uuid = run(["/usr/bin/nmcli", "-g", "GENERAL.CON-UUID", "device", "show", interface])
    if old_uuid == uuid:
        return {"status": "already_connected", "changed": False}
    device = dbus("GetDeviceByIpIface", "s", [interface], privileged=False)[0]
    # No destructive flags. Failure to create checkpoint prevents any switch.
    checkpoint = dbus("CheckpointCreate", "aouu", ["1", device, "75", "0"])[0]
    try:
        run(["/usr/bin/nmcli", "--wait", "20", "connection", "up", "uuid", uuid,
             "ifname", interface], timeout=25, privileged=True)
        active = run(["/usr/bin/nmcli", "-g", "GENERAL.CON-UUID", "device", "show", interface])
        if active != uuid:
            raise RuntimeError("Target profile did not become active")
        if not any(reachable(url) for url in ["https://www.google.com/generate_204", "https://www.cloudflare.com/"]):
            raise RuntimeError("New network has no verified HTTPS access")
        tts = os.getenv("SYSTEM_NETWORK_TTS_HEALTH_URL")
        if tts and not reachable(tts):
            raise RuntimeError("New network cannot reach the configured TTS server")
        dbus("CheckpointDestroy", "o", [checkpoint])
        return {"status": "connected", "changed": True, "internetVerified": True,
                "ttsVerified": bool(tts)}
    except Exception as error:
        try:
            dbus("CheckpointRollback", "o", [checkpoint])
            restored = run(["/usr/bin/nmcli", "-g", "GENERAL.CON-UUID", "device", "show", interface]) == old_uuid
            state = run(["/usr/bin/nmcli", "-g", "GENERAL.STATE", "device", "show", interface])
            restored = restored and state.startswith("100")
            # Never cancel the OS rollback deadline before restoration has
            # actually been verified. A failed rollback must retain its guard.
            if restored:
                try:
                    dbus("CheckpointDestroy", "o", [checkpoint])
                except Exception:
                    pass
            return {"status": "rolled_back" if restored else "rollback_pending", "changed": False,
                    "reason": str(error), "previousProfileVerified": restored}
        except Exception:
            return {"status": "rollback_pending", "changed": False,
                    "reason": "NetworkManager checkpoint will restore the previous network at its deadline"}


if __name__ == "__main__":
    try:
        if len(sys.argv) != 3:
            raise ValueError("A saved Wi-Fi UUID and confirmed SSID are required")
        print(json.dumps(switch(sys.argv[1], sys.argv[2])))
    except Exception as error:
        print(json.dumps({"status": "failed_before_switch", "changed": False, "reason": str(error)[:300]}))
        sys.exit(1)
