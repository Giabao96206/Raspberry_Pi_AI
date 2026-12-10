import os
import time
import cv2
from flask import Flask, Response, render_template_string
from picamera2 import Picamera2

app = Flask(__name__)

# ================= CẤU HÌNH CHO CAMERA OV5647 =================
KNOWN_WIDTH_CM = 15.0  # Chiều rộng thực tế của khuôn mặt (~15 cm)
# Với cảm biến OV5647 ở Full FoV thu về 640x480, tiêu cự chuẩn rơi vào khoảng 480 - 520
FOCAL_LENGTH = 500.0

# 1. Nạp file XML nhận diện khuôn mặt từ gói opencv-data của hệ thống
CASCADE_PATHS = [
    "/usr/share/opencv4/haarcascades/haarcascade_frontalface_default.xml",
    "/usr/share/opencv/haarcascades/haarcascade_frontalface_default.xml",
]
cascade_file = next((p for p in CASCADE_PATHS if os.path.exists(p)), None)
if cascade_file is None and hasattr(cv2, "data"):
  cascade_file = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"

face_cascade = cv2.CascadeClassifier(cascade_file)

# 2. Khởi tạo trực tiếp cảm biến OV5647 bằng Picamera2
picam2 = Picamera2()
# Mẹo quan trọng cho OV5647: Chọn sensor output_size=(1296, 972) để lấy TOÀN BỘ góc nhìn (không bị zoom hẹp)
# sau đó ISP của Pi sẽ tự thu nhỏ (downscale) về main size=(640, 480) siêu nét và nhẹ CPU
config = picam2.create_video_configuration(
    sensor={"output_size": (1296, 972)},
    main={"size": (640, 480), "format": "RGB888"},
)
picam2.configure(config)
picam2.start()
print("✅ Đã khởi chạy thành công cảm biến OV5647 ở chế độ Full góc nhìn!")


def calculate_distance(known_width, focal_length, pixel_width):
  if pixel_width == 0:
    return 0
  return (known_width * focal_length) / pixel_width


def generate_frames():
  prev_time = 0

  while True:
    # Lấy trực tiếp khung hình từ OV5647 (Trả về mảng Numpy chuẩn cho OpenCV)
    frame = picam2.capture_array()

    # Tính FPS thực tế
    curr_time = time.time()
    fps = 1 / (curr_time - prev_time) if prev_time > 0 else 0
    prev_time = curr_time

    # Nhận diện đối tượng
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    faces = face_cascade.detectMultiScale(
        gray, scaleFactor=1.1, minNeighbors=5, minSize=(30, 30)
    )

    # Vẽ tâm ngắm màn hình (Crosshair)
    frame_h, frame_w, _ = frame.shape
    center_screen_x, center_screen_y = frame_w // 2, frame_h // 2
    cv2.drawMarker(
        frame,
        (center_screen_x, center_screen_y),
        (255, 255, 255),
        cv2.MARKER_CROSS,
        15,
        1,
    )

    for x, y, w, h in faces:
      distance_cm = calculate_distance(KNOWN_WIDTH_CM, FOCAL_LENGTH, w)
      obj_center_x = x + w // 2
      obj_center_y = y + h // 2
      offset_x = obj_center_x - center_screen_x

      # Vẽ khung theo dõi và đường nối về tâm
      cv2.rectangle(frame, (x, y), (x + w, y + h), (0, 255, 0), 2)
      cv2.circle(frame, (obj_center_x, obj_center_y), 5, (0, 0, 255), -1)
      cv2.line(
          frame,
          (center_screen_x, center_screen_y),
          (obj_center_x, obj_center_y),
          (0, 255, 255),
          1,
      )

      info_text = f"Dist: {distance_cm:.1f} cm | Offset X: {offset_x}px"
      cv2.putText(
          frame,
          info_text,
          (x, y - 10),
          cv2.FONT_HERSHEY_SIMPLEX,
          0.55,
          (0, 255, 0),
          2,
      )

    # Hiển thị thông số góc trái
    cv2.putText(
        frame,
        f"OV5647 | FPS: {fps:.1f}",
        (10, 25),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.65,
        (0, 165, 255),
        2,
    )

    # Nén sang JPEG để đẩy lên Web
    ret, buffer = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
    yield (
        b"--frame\r\nContent-Type: image/jpeg\r\n\r\n"
        + buffer.tobytes()
        + b"\r\n"
    )


HTML_TEMPLATE = """
<!DOCTYPE html>
<html lang="vi">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Pi 4 (OV5647) - AI Tracking</title>
    <style>
        body { background-color: #121212; color: #ffffff; font-family: sans-serif; text-align: center; padding: 20px; }
        h2 { color: #00e676; margin-bottom: 5px; }
        p { color: #b0bec5; margin-top: 0; font-size: 14px; }
        .video-container {
            display: inline-block;
            border: 3px solid #00e676;
            border-radius: 10px;
            overflow: hidden;
            background: #000;
            box-shadow: 0 8px 25px rgba(0, 230, 118, 0.2);
        }
        img { display: block; width: 640px; height: 480px; max-width: 100%; }
    </style>
</head>
<body>
    <h2>🎥 Raspberry Pi 4 (OV5647) - AI Object Tracking & Distance</h2>
    <p>Live Stream thời gian thực (MJPEG) | Chế độ Full FoV (1296x972 -> 640x480)</p>
    <div class="video-container">
        <img src="{{ url_for('video_feed') }}" alt="Camera Live Stream">
    </div>
</body>
</html>
"""


@app.route("/")
def index():
  return render_template_string(HTML_TEMPLATE)


@app.route("/video_feed")
def video_feed():
  return Response(
      generate_frames(), mimetype="multipart/x-mixed-replace; boundary=frame"
  )


if __name__ == "__main__":
  # Bắt buộc có use_reloader=False để Flask không chiếm quyền điều khiển camera 2 lần
  app.run(host="0.0.0.0", port=5000, threaded=True, use_reloader=False)
