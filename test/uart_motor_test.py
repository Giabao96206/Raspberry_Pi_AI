#!/usr/bin/env python3
"""Movement smoke test for Raspberry Pi GPIO UART connected to Arduino.

Expected Arduino protocol at 9600 baud:
    F = forward, B = backward, L = turn left, R = turn right, S = stop

Example:
    python3 test/uart_motor_test.py --direction stop
    python3 test/uart_motor_test.py --direction forward --duration 0.5
    python3 test/uart_motor_test.py --dry-run
"""

from __future__ import annotations

import argparse
import signal
import sys
import time
from pathlib import Path
from typing import Optional

try:
    import serial
except ImportError:
    serial = None  # type: ignore[assignment]


HEARTBEAT_SECONDS = 0.20


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Test tiến, lùi, quay trái và quay phải qua UART Arduino."
    )
    parser.add_argument(
        "--port",
        default="/dev/serial0",
        help="Cổng UART của Raspberry Pi (mặc định: /dev/serial0).",
    )
    parser.add_argument(
        "--direction",
        choices=("all", "forward", "backward", "left", "right", "stop"),
        default="all",
        help="Chọn một hướng hoặc chạy cả bốn. stop chỉ gửi S.",
    )
    parser.add_argument(
        "--baud",
        type=int,
        default=9600,
        help="Tốc độ serial (mặc định: 9600).",
    )
    parser.add_argument(
        "--duration",
        type=float,
        default=1.0,
        help="Số giây chạy cho mỗi chiều (mặc định: 1.0).",
    )
    parser.add_argument(
        "--pause",
        type=float,
        default=1.0,
        help="Số giây dừng giữa các chuyển động (mặc định: 1.0).",
    )
    parser.add_argument(
        "--turn-duration",
        type=float,
        default=0.6,
        help="Số giây quay cho mỗi bên (mặc định: 0.6).",
    )
    parser.add_argument(
        "--yes",
        action="store_true",
        help="Bỏ qua câu hỏi xác nhận an toàn.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Chỉ in chuỗi lệnh, không mở UART và không chạy motor.",
    )
    return parser.parse_args()


class MotorLink:
    def __init__(self, port: str, baud: int, dry_run: bool) -> None:
        self.port = port
        self.baud = baud
        self.dry_run = dry_run
        self.connection: Optional[object] = None

    def open(self) -> None:
        if self.dry_run:
            print(f"[DRY RUN] Giả lập kết nối {self.port}@{self.baud}")
            return
        if serial is None:
            raise RuntimeError(
                "Chưa có pyserial. Cài bằng: python3 -m pip install pyserial"
            )
        if not Path(self.port).exists():
            raise FileNotFoundError(
                f"Không thấy {self.port}. Kiểm tra hardware UART trong raspi-config."
            )
        self.connection = serial.Serial(
            self.port,
            self.baud,
            timeout=0.2,
            write_timeout=0.5,
            exclusive=True,
        )
        self.stop()
        print(f"Đã mở UART {self.port}@{self.baud}; sketch hiện không gửi ACK.")

    def send(self, command: str) -> None:
        command = command.upper()[:1]
        if command not in {"F", "B", "L", "R", "S"}:
            raise ValueError(f"Lệnh không được phép trong bài test: {command}")
        if self.dry_run:
            print(f"[DRY RUN] Gửi: {command}")
            return
        if self.connection is None:
            raise RuntimeError("Serial chưa được mở")
        if self.connection.write(command.encode("ascii")) != 1:  # type: ignore[attr-defined]
            raise OSError("Cổng UART không nhận đủ byte lệnh")

    def drive(self, command: str, duration: float, label: str) -> None:
        print(f"{label} trong {duration:.1f} giây...")
        deadline = time.monotonic() + duration
        while time.monotonic() < deadline:
            self.send(command)
            remaining = deadline - time.monotonic()
            if remaining > 0:
                time.sleep(min(HEARTBEAT_SECONDS, remaining))
        self.stop()

    def stop(self) -> None:
        for _ in range(3):
            self.send("S")
            time.sleep(0.05)
        print("Đã gửi lệnh dừng S.")

    def close(self) -> None:
        if not self.dry_run and self.connection is None:
            return
        try:
            self.stop()
        except Exception as exc:
            print(f"Cảnh báo: không gửi được lệnh dừng cuối: {exc}", file=sys.stderr)
        if self.connection is not None:
            try:
                self.connection.close()  # type: ignore[attr-defined]
            finally:
                self.connection = None


def confirm_motion(skip_confirmation: bool, dry_run: bool) -> None:
    if dry_run or skip_confirmation:
        return
    print("\nCẢNH BÁO AN TOÀN:")
    print("- Nâng bánh xe khỏi mặt đất trong lần thử đầu tiên.")
    print("- Để tay gần công tắc nguồn và dọn trống phía trước/sau xe.")
    answer = input("Nhập CHAY để bắt đầu: ").strip().upper()
    if answer != "CHAY":
        raise KeyboardInterrupt("Đã hủy theo yêu cầu người dùng")


def main() -> int:
    args = parse_args()
    if args.duration <= 0 or args.duration > 5:
        print("--duration phải lớn hơn 0 và không quá 5 giây.", file=sys.stderr)
        return 2
    if args.pause < 0 or args.pause > 10:
        print("--pause phải từ 0 đến 10 giây.", file=sys.stderr)
        return 2
    if args.turn_duration <= 0 or args.turn_duration > 3:
        print("--turn-duration phải lớn hơn 0 và không quá 3 giây.", file=sys.stderr)
        return 2

    link = MotorLink(args.port, args.baud, args.dry_run)

    def interrupt(_signum, _frame) -> None:
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, interrupt)
    try:
        if args.direction != "stop":
            confirm_motion(args.yes, args.dry_run)
        link.open()
        if args.direction == "stop":
            link.stop()
            return 0
        directions = {
            "forward": ("F", args.duration, "Thử tiến"),
            "backward": ("B", args.duration, "Thử lùi"),
            "left": ("L", args.turn_duration, "Thử quay trái"),
            "right": ("R", args.turn_duration, "Thử quay phải"),
        }
        plan = list(directions.values()) if args.direction == "all" else [directions[args.direction]]
        for index, (command, duration, label) in enumerate(plan):
            if index:
                time.sleep(args.pause)
            link.drive(command, duration, label)
        print("Đã gửi xong chuỗi lệnh. Đối chiếu chiều quay thực tế của bánh.")
        return 0
    except KeyboardInterrupt:
        print("\nĐã hủy bài kiểm tra.")
        return 130
    except Exception as exc:
        print(f"Lỗi kiểm tra motor: {exc}", file=sys.stderr)
        return 1
    finally:
        link.close()


if __name__ == "__main__":
    raise SystemExit(main())
