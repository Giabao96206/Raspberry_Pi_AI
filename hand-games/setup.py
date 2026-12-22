#!/usr/bin/env python3
"""Small, idempotent setup; reuse installed packages and the existing model."""

import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import urllib.request
import zipfile

from storage import APP_DIR, SETTINGS, choose_storage


MODEL_URL = (
    "https://storage.googleapis.com/mediapipe-models/"
    "hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"
)


def valid_model(path):
    try:
        return path.stat().st_size > 1_000_000 and zipfile.is_zipfile(path)
    except OSError:
        return False


def main():
    parser = argparse.ArgumentParser(description="Thiết lập game tay, tự chọn USB khi đầy ổ")
    parser.add_argument("--data-dir")
    parser.add_argument("--repo", type=Path, default=APP_DIR.parent)
    args = parser.parse_args()
    repo = args.repo.resolve()
    if not (repo / "python" / "camera.py").is_file():
        parser.error("--repo phải trỏ tới whisplay-ai-chatbot")
    missing = [m for m in ("PIL", "numpy", "mediapipe", "cv2", "dotenv")
               if importlib.util.find_spec(m) is None]
    if missing:
        parser.error("Thiếu thư viện: " + ", ".join(missing) +
                     ". Xem README.md; không cài thư viện nặng lên ổ đang đầy.")
    data, mount = choose_storage(repo, args.data_dir)
    data.mkdir(parents=True, exist_ok=True)
    model = data / "models" / "hand_landmarker.task"
    model.parent.mkdir(exist_ok=True)
    if not valid_model(model):
        temp = model.with_suffix(".download")
        existing = repo / "data" / "hand_landmarker.task"
        try:
            if valid_model(existing):
                shutil.copyfile(existing, temp)
                print("Dùng lại mô hình sẵn có, không tải Internet.")
            else:
                with urllib.request.urlopen(MODEL_URL, timeout=45) as response:
                    with temp.open("wb") as output:
                        shutil.copyfileobj(response, output)
            if not valid_model(temp):
                raise RuntimeError("Mô hình tải về không hợp lệ")
            temp.replace(model)
        finally:
            temp.unlink(missing_ok=True)
    config = {"repo": str(repo), "data_dir": str(data),
              "mount": str(mount) if mount else None,
              "model": str(model),
              "model_sha256": hashlib.sha256(model.read_bytes()).hexdigest()}
    SETTINGS.write_text(json.dumps(config, ensure_ascii=False, indent=2) + "\n")
    if mount:
        exported = data / "app"
        if exported.resolve() != APP_DIR:
            shutil.copytree(APP_DIR, exported, dirs_exist_ok=True,
                            ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "preview*.png", ".venv"))
        print(f"Bản mã nguồn trên USB: {exported}")
    print(f"Dữ liệu game: {data}")
    print(f"Còn trống: {shutil.disk_usage(data).free / 1024**3:.1f} GB")
    print("Sẵn sàng: bash hand-games/run.sh")


if __name__ == "__main__":
    main()
