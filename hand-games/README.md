# VIRA Hand Arcade

## Chơi bằng cách chat với Bot

Mở web chatbot như bình thường (trên Pi này là
`http://100.112.219.74:17880` qua Tailscale), rồi nói hoặc gõ:

- “Có game nào chơi bằng tay không?” — Bot đọc danh sách 6 game.
- “Mở trò hứng sao” / “Tôi chọn phá gạch” — Bot mở game được chọn.
- “Đổi sang né thiên thạch” — Bot chuyển trò.
- “Đóng game” — Bot kết thúc game và trả camera.

Khung game tự xuất hiện trên chính trang đang chat; không cần chạy terminal,
không cần thoát chatbot. Rê tay trước **camera gắn trên Pi** để chơi. Có thể mở
riêng `/hand-games/` trên cùng địa chỉ web sau khi nhờ Bot mở game. Proxy game
dùng cùng xác thực web chatbot; cổng worker 17890 chỉ nghe localhost.
Nếu trang đã mở trước khi cập nhật code, tải lại trang một lần.

Game hiện trong **cửa sổ nổi**, có **Thu gọn / Mở rộng / Đóng game**. Cạnh vùng
chơi luôn có hình camera trực tiếp, đường nối các khớp tay và chấm đánh dấu đầu
ngón cái/ngón trỏ để căn tay. Dòng trạng thái cho biết đã thấy tay, đang chụm hay
mở ngón và cử chỉ búa/kéo/bao khi nhận được. Ảnh quá cũ được thay bằng màn hình
chờ camera. Thu gọn cửa sổ để nhập chat, rồi mở rộng để chơi tiếp.
Vùng chơi được phóng lớn theo chiều cao cửa sổ và chiếm phần chính màn hình.
Trên điện thoại, game chiếm toàn chiều rộng; camera nằm trong ô nhỏ nổi ở góc
dưới. Bấm hình camera để xem toàn màn hình (trên trình duyệt hỗ trợ fullscreen).

Công cụ `handArcade` thực hiện list/start/stop/status. Tiến trình game được Bot
quản lý, không sử dụng LCD hoặc motor. Các lệnh chạy độc lập bên dưới dành cho
khi bạn muốn dùng LCD hoặc kiểm tra riêng.

Bộ trò chơi điều khiển bằng bàn tay cho camera Raspberry Pi và LCD Whisplay
240×280. Nhận diện **21 điểm bàn tay ngay trên Pi**, không gọi LLM hay gửi ảnh
lên mạng. Camera dùng chung với chatbot; có bản xem màn hình trên trình duyệt.

## Chạy trên thiết bị này

Đã thiết lập dùng thư viện có sẵn. Mô hình, cache, kỷ lục và bản sao mã nguồn ở
USB `/media/antiddos/E577-0BE2/whisplay-hand-games/`. Ổ gốc lúc thiết lập chỉ còn
khoảng 172 MB; USB còn khoảng 58 GB. Không di chuyển hoặc xóa dữ liệu chatbot.

1. Thoát chatbot đang chạy bằng **Ctrl+C trong terminal của chatbot** để trả LCD.
2. Chạy từ thư mục dự án:

   ```bash
   bash hand-games/run.sh
   ```

   Hoặc chạy bản mã nguồn trên USB, từ bất kỳ thư mục nào:

   ```bash
   bash /media/antiddos/E577-0BE2/whisplay-hand-games/app/run.sh
   ```

3. Đưa trọn một bàn tay vào camera, cách khoảng 30–80 cm, đủ sáng.
4. **Ctrl+C** để thoát game, sau đó chạy lại chatbot bằng lệnh thường dùng.

Game không tự dừng hoặc tự khởi động lại chatbot. Nếu LCD còn bị giữ, game báo
lý do và thoát. Khi có `whisplay-daemon`, game dùng focus/framebuffer của daemon,
có mục **Hand Arcade** và trả focus khi thoát; nhấn nhanh 4 lần theo quy ước daemon
để thoát app. Bản USB vẫn dùng driver/camera từ đường dẫn repo lưu trong
`settings.local.json`; cần giữ repo này trên Pi.

## Sáu trò chơi

| Trò | Điều khiển | Mục tiêu |
|---|---|---|
| Hứng sao | Rê ngón trỏ trái/phải | Đưa giỏ hứng sao; bỏ lỡ mất lượt |
| Phá gạch | Rê ngón trỏ trái/phải | Đỡ bóng phá gạch, dọn bàn được thưởng |
| Né thiên thạch | Rê ngón trỏ trái/phải | Lái phi thuyền tránh đá rơi |
| Chạm bong bóng | Trỏ vào bóng, chụm ngón cái + trỏ | Chạm trước khi bóng hết hạn |
| Vẽ trên không | Chụm để vẽ, thả để nhấc bút | Chọn màu hoặc XÓA ở thanh dưới |
| Oẳn tù tì | Giữ búa/kéo/bao khoảng 1 giây | Đấu máy, có thời gian nghỉ giữa vòng |

**Giấy vẽ:** nền giấy trắng riêng, bút có 6 màu (đen, đỏ, xanh dương, xanh lá,
tím, cam), 4 cỡ nét. Chọn **Theo cử chỉ** để chụm ngón hạ bút, thả nhấc bút;
hoặc bấm **Hạ bút / Nhấc bút** để giữ trạng thái cố định. **Tẩy** xóa vùng đi qua,
**Hoàn tác** khôi phục nét vẽ hoặc nét tẩy vừa rồi, **Xóa giấy** dọn toàn bộ.
Hoàn tác/xóa giấy tự nhấc bút để tránh vẽ lại ngay. Mất tay hoặc ra ngoài giấy
ngắt nét, không nối qua thanh công cụ. Thanh trên LCD cũng có Bút/Tẩy/Hạ/Nhấc/Xóa;
thanh dưới chọn màu và cỡ nét. Camera bàn tay vẫn hiện bên cạnh giấy trên web.

Menu: rê con trỏ lên tên trò, **chụm ngón cái và ngón trỏ để chọn**. Thả ra rồi
chụm lại cho lần chọn tiếp theo. Vị trí tay được lật gương để điều khiển tự nhiên.
Dùng `--no-mirror` nếu muốn tắt. Hướng camera kế thừa `WHISPLAY_CAMERA_ROTATION`
từ `.env` qua camera daemon hiện tại.

Trong trò chơi, giữ con trỏ trên **biểu tượng ngôi nhà góc trên trái 1,25 giây**
để về menu. Không thấy tay/ảnh quá cũ thì tự tạm dừng; thấy tay lại thì tiếp tục.

Nút vật lý:

| Vị trí | Bấm ngắn | Giữ ≥0,8 giây rồi thả | Giữ ≥3 giây rồi thả |
|---|---|---|---|
| Menu | Trò kế tiếp | Chọn trò | Thoát game |
| Đang chơi | Tạm dừng / tiếp tục | Về menu | Về menu |
| Hết lượt | Chơi lại | Về menu | Về menu |

Nhận diện có độ trễ tùy Pi/ánh sáng. Luật chơi/LCD chạy 20 FPS mặc định, suy luận
chạy ở luồng riêng và chỉ đọc ảnh camera mới. Camera dùng chung mặc định cấp
khoảng 5 ảnh/giây; đây không phải cam theo dõi 30 FPS. Khi thử trên Pi 4 này,
MediaPipe xử lý ảnh trống khoảng 6 ảnh/giây; tốc độ khi thấy tay có thể khác.

## Xem trên trình duyệt hoặc thử khi chatbot còn chạy

Chỉ dùng camera Pi + web, không lấy LCD:

```bash
bash hand-games/run.sh --web-only
```

Mở **http://127.0.0.1:17890** ngay trên Pi. Từ máy khác, dùng SSH forwarding:

```bash
ssh -L 17890:127.0.0.1:17890 antiddos@<IP-cua-Pi>
```

Rồi mở cùng địa chỉ trên máy đó. Hoặc mở trực tiếp trong **LAN tin cậy**:

```bash
bash hand-games/run.sh --web-only --host 0.0.0.0
```

Truy cập `http://<IP-cua-Pi>:17890`. Chế độ LAN không có mật khẩu; người truy cập
có thể xem màn hình và chọn game. Mặc định chỉ bind localhost. Trang web dùng
camera gắn trên **Pi**, không dùng webcam điện thoại/laptop. Khi chơi oẳn tù tì,
màn hình có ảnh camera giúp căn tay; các trò khác ưu tiên vùng chơi.

Thử giao diện bằng chuột/cảm ứng, không dùng camera hoặc LCD và không cần setup:

```bash
bash hand-games/run.sh --demo
```

Rê chuột trên màn hình web, giữ chuột để giả lập chụm ngón. Chọn các nút Búa/Bao/Kéo
trong bảng demo để thử oẳn tù tì. Kỷ lục demo chỉ nằm trong RAM.

Chọn trò ngay khi chạy / chỉ dùng LCD:

```bash
bash hand-games/run.sh --game bricks --no-web
```

## Thiết lập lại hoặc đổi USB

```bash
python3 hand-games/setup.py
# Hoặc chọn nơi lưu:
python3 hand-games/setup.py --data-dir /media/antiddos/<USB>/whisplay-hand-games
```

Setup ưu tiên `data/hand-games` khi ổ dự án còn ≥512 MB; nếu thiếu, chọn USB đã
mount còn đủ chỗ và tạo thư mục riêng `whisplay-hand-games`. Không ghi vào đường
dẫn `/media`/`/mnt` khi USB chưa mount. Khi USB được chọn, setup chép mã nguồn nhỏ
sang `app/` và ghi cấu hình cho cả hai bản. **Sau khi sửa code trong repo, chạy
lại setup cùng `--data-dir` để cập nhật bản USB**. USB ExFAT không cần quyền execute:
dùng `bash .../run.sh` như trên.

`settings.local.json` chỉ chứa đường dẫn và checksum model, được Git bỏ qua.
Mô hình `models/hand_landmarker.task` khoảng 7,8 MB được dùng lại từ repo nếu có;
nếu thiếu mới tải từ Google. Không tự cài thư viện lên ổ gốc. Kỷ lục lưu atomically
trong `scores.json`. Game chỉ giữ ảnh camera trong RAM, không lưu video/ảnh chụp.
Luồng camera có JPEG dùng chung do daemon hiện có quản lý. Rút USB lúc đang chơi
có thể mất khả năng ghi kỷ lục; game báo lỗi ghi. Lần khởi động sau yêu cầu cắm và
mount lại, không lặng lẽ ghi thay vào ổ gốc.

Trên máy mới thiếu thư viện, tạo môi trường **trên USB**, dùng system site packages
để thấy Picamera2/GPIO của Raspberry Pi OS (ExFAT cần `--copies`):

```bash
python3 -m venv --system-site-packages --copies /media/antiddos/<USB>/whisplay-hand-games/venv
/media/antiddos/<USB>/whisplay-hand-games/venv/bin/python -m pip install --no-cache-dir -r hand-games/requirements.txt
HAND_GAMES_PYTHON=/media/antiddos/<USB>/whisplay-hand-games/venv/bin/python bash hand-games/run.sh
```

Nếu pip thiếu wheel cho kiến trúc/Python của bạn, dùng bộ MediaPipe tương thích
Raspberry Pi OS; không ép nâng NumPy/OpenCV toàn hệ thống. Thiết bị hiện tại đã có
MediaPipe 0.10.14, NumPy, Pillow, OpenCV, Picamera2 và driver, không cần bước này.

## Kiểm tra

```bash
python3 -m unittest discover -s hand-games/tests -v
python3 hand-games/app.py --check
bash hand-games/run.sh --demo --no-web --frames 2 --snapshot /tmp/hand-games-menu.png
```

Kiểm thử bao gồm luật cả 6 trò, mất tay/pause, pinch có hysteresis, cử chỉ khi xoay
tay, va chạm bóng, tách nét vẽ, ảnh camera cũ, USB đầy/rút, lưu kỷ lục và HTTP API.
`--check` nạp model thật và xử lý ảnh trống, không mở camera. `--frames N` giúp
chạy có giới hạn; `--snapshot` chỉ lưu màn hình nếu truyền rõ tùy chọn này.

Nguồn thuật toán/API: [MediaPipe Hand Landmarker của Google](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker?tab=Python).

## Cấu trúc

```text
hand-games/
  app.py         # Vòng game, nút, lifecycle và các chế độ chạy
  engine.py      # Luật 6 trò, không phụ thuộc phần cứng
  tracking.py    # MediaPipe VIDEO, cử chỉ, lọc rung và timeout tay
  render.py      # Pillow, giao diện LCD 240×280
  adapters.py    # Camera daemon dùng chung, LCD/daemon và khóa một phiên
  web.py         # HTTP mirror và hàng đợi lệnh có kiểm tra dữ liệu
  web.html       # Trang điều khiển tiếng Việt, responsive
  storage.py     # Chọn USB, kiểm tra mount, kỷ lục
  setup.py       # Thiết lập model và bản code USB
  run.sh         # Điểm chạy
  tests/         # Kiểm thử không cần motor/camera/LCD
```
