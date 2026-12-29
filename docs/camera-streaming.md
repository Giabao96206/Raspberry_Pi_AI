# Camera trực tiếp: FPS và độ trễ

Camera Pi mặc định nhắm 30 FPS; có thể đặt `WHISPLAY_CAMERA_FPS=60` nếu cảm biến,
độ phân giải, ánh sáng và tài nguyên Pi đáp ứng. Đây là mục tiêu, không phải cam kết
FPS thực tế. `WHISPLAY_CAMERA_JPEG_QUALITY=75` cân bằng chất lượng/băng thông.
`WHISPLAY_CAMERA_DAEMON_INTERVAL_MS`, nếu đã đặt, vẫn ghi đè nhịp xuất ảnh.
Cần nạp lại camera daemon để đổi các giá trị này; không giết daemon khi ứng dụng
khác đang giữ stream. Đổi FPS không liên quan đến motor hoặc bộ nhớ hội thoại USB.

## Luồng xử lý

- `python/camera.py`: cấu hình FrameRate của Picamera2, tắt hàng đợi ảnh cũ,
  giữ JPEG atomic dùng chung để các công cụ chụp/vision hiện có vẫn hoạt động.
  Thời gian xử lý nằm trong ngân sách mỗi frame, không cộng thêm một lần sleep.
  `status` trả `target_fps` và `capture_fps` đo ở nguồn; không đọc hoặc gửi ảnh lên AI.
- `src/device/camera-stream.ts`: chuyển JPEG mới thành MJPEG, bỏ ảnh trùng/cũ,
  dùng backpressure để tránh xếp hàng khi client chậm; đóng luồng dừng vòng đọc.
- `camera-panel.js` mở cửa sổ camera riêng cả ở chế độ mặt 3D và chat; Ẩn
  chỉ giấu cửa sổ, người dùng nói tắt camera để dừng nguồn. Nhóm camera nạp
  chung `getDeviceFeatures`/`controlDeviceFeature` khi chọn hoặc khám phá tool,
  mở bằng `camera_open`, đóng bằng `camera_close`.
- Web Bot dùng `/camera-stream`; dashboard robot dùng
  `/api/robot/live-camera-stream`. Cả hai giữ lớp xác thực web hiện có và giới hạn
  số luồng đồng thời. Các endpoint JPEG cũ vẫn tồn tại cho client cũ.
- Camera trình duyệt nhắm 30 FPS, chỉ encode một frame live mỗi lần và bỏ frame
  khi WebSocket đang tồn đọng. Chụp ảnh riêng vẫn giữ chất lượng cao.

## Game bàn tay

`hand-games/tracking.py` có `CameraWorker` đọc JPEG độc lập. Chỉ giữ một
cặp JPEG/timestamp mới nhất; chỉ giải mã RGB khi nhận diện yêu cầu; `TrackingWorker` nhắm tối đa 20 FPS trên
khung mới (RGB tối đa rộng 320 px), không xử lý lại cùng timestamp. Bộ lọc
chuyển động dùng hằng số 35 ms để giảm trễ mà vẫn giữ pinch hysteresis. Nhận diện chậm không giữ khóa camera.

`hand-games/web.py` có luồng riêng xuất nguyên JPEG camera, không giải mã/vẽ/nén
lại từng frame. Trình duyệt vẽ SVG các điểm tay từ kết quả mới nhất còn hiệu lực,
giữ đúng lật gương và khoảng trống do object-fit; fullscreen gồm cả overlay. Camera không chờ nhận diện, game loop hoặc LCD. Khi mất
ảnh, trở về placeholder; tay quá hạn vẫn trung tính và game vẫn tạm dừng như cũ.
Tọa độ overlay là kết quả nhận diện gần nhất, có thể trễ hơn hình camera khi
nhận diện chậm; không kéo chậm video để chờ tọa độ.

Ảnh game `/frame.mjpg` và camera `/camera.mjpg` truyền độc lập; `/status` chỉ cập
nhật điều khiển/trạng thái. Proxy `hand-games-routes.ts` truyền stream trực tiếp,
không gom cả video vào Buffer và không áp timeout 2,5 giây cho toàn luồng.
Proxy parse multipart liên tục và chỉ giữ JPEG hoàn chỉnh mới nhất; client
chậm không làm ngừng đọc upstream rồi tích một chuỗi ảnh cũ. Readable chỉ đệm
một frame; socket phía Python dùng TCP_NODELAY và send buffer nhỏ. Preview
được giới hạn 30 FPS để giảm băng thông, độc lập FPS nguồn. Trình duyệt đọc
multipart bằng fetch, chỉ giữ một JPEG chờ và giải mã từng ảnh; không dùng bộ
đệm MJPEG không kiểm soát của img. Ẩn tab/đổi trang hủy fetch và thu hồi Blob URL.
Đóng client hủy upstream; `http-stream.ts` chỉ bỏ qua lỗi ngắt kết nối dự kiến
sau khi client đóng, vẫn báo lỗi thực từ upstream. Mỗi worker nhận tối đa 8 luồng video đồng thời; client
chậm bỏ qua frame trung gian. Ẩn tab dừng tải, mở lại kết nối mới. FPS camera
quan sát ở game được hiển thị để phân biệt nhịp video và nhịp suy luận.

Trên Pi này đã đặt riêng `WHISPLAY_CAMERA_FPS=60`; nguồn camera đo được khoảng
56–57 FPS khi thử trực tiếp. Đây chưa phải FPS được đảm bảo qua mạng/web hoặc
khi Pi cùng chạy các tác vụ khác. Một lượt đo với MediaPipe đang hoạt động
(không phát hiện bàn tay) cho bộ đọc JPEG khoảng 30–41 FPS và client MJPEG
localhost khoảng 25 FPS. Nhịp nhận diện riêng khoảng 5–6 FPS trong lượt này;
video không chờ nhận diện. Khởi tạo model và tải hệ thống có thể làm FPS thấp hơn.

Game mặc định vẽ 30 FPS; `--fps` điều khiển nhịp game/LCD, không khóa FPS camera.

## Kiểm tra không dùng phần cứng

```bash
npx tsc
TMPDIR=/dev/shm python3 -m unittest discover -s hand-games/tests -v
TMPDIR=/dev/shm node test/camera-stream.cjs
TMPDIR=/dev/shm node test/latest-mjpeg.cjs
TMPDIR=/dev/shm node test/http-stream.cjs
TMPDIR=/dev/shm node test/hand-games.cjs
TMPDIR=/dev/shm node hand-games/tests/browser.cjs
TMPDIR=/dev/shm node test/hand-games-panel.cjs
```

Fixtures kiểm tra inference cố tình chặn trong lúc camera vẫn cập nhật, stale
frame, multipart MJPEG, slow reader, hủy upstream, điều khiển sáu game và layout
trên desktop/mobile. Không dùng kết quả benchmark ảnh giả để khẳng định FPS
camera thật; đo `capture_fps` khi camera hoạt động và quan sát FPS game/mạng.
