# Kiểm tra và điều khiển hệ thống

Vira dùng function calling để tự chọn và kết hợp các phép kiểm tra theo câu hỏi.
Không có bảng ghép câu hỏi tiếng Việt với lệnh. Danh mục công cụ quy định quyền
truy cập, có thể mở rộng khi bổ sung phần cứng hoặc chức năng.

```dotenv
SYSTEM_INSPECTION_ENABLED=true
SYSTEM_CONTROL_ENABLED=true
SYSTEM_ACTION_SERVICES=bluetooth.service
SYSTEM_CONTROL_USE_SUDO=true
SYSTEM_CONFIRMATION_TIMEOUT_SEC=15
SYSTEM_I2C_SCAN_BUSES=1
```

Khởi động lại chatbot sau khi sửa cấu hình. Không cần cài thêm thư viện/model.

## Đọc thông số

- `getSystemCapabilities`: danh mục phép kiểm tra, tham số và chương trình có sẵn.
- `runSystemCheck`: đọc OS/board, RAM/swap, CPU/load, nhiệt độ, ổ đĩa, mạng,
  kết nối HTTPS, Bluetooth, đầu ra âm thanh, dịch vụ, tiến trình, pressure,
  USB và cờ throttling của Pi.

Mỗi kết quả có thời điểm đo. RAM sử dụng tính bằng tổng RAM trừ `MemAvailable`;
CPU đo qua hai mẫu cách nhau 200 ms. Dung lượng trả về theo byte. Phép kiểm tra
Internet phân biệt DNS với HTTPS, xác minh chứng chỉ TLS, không theo redirect,
và chỉ kết luận về endpoint đã thử. Có thể thử Google và Cloudflare riêng.

Bluetooth đã ghép đôi không chứng minh đang kết nối. Để biết loa đang sử dụng,
AI cần đối chiếu thông tin Bluetooth với default sink, playback streams và thiết
bị ALSA; khi dữ liệu thiếu hoặc khác nhau phải nói rõ. Các thiết bị ALSA trực
tiếp có thể không xuất hiện trong danh sách playback streams của PulseAudio.

Không có shell, trình thông dịch mã, truy cập tệp tùy ý, biến môi trường của
chatbot, command line của tiến trình hoặc log dịch vụ. Tiến trình kiểm tra nhận
môi trường tối thiểu và giới hạn output. Lệnh cơ bản có deadline 5 giây;
helper phần cứng/Wi-Fi tối đa 23 giây, quét LAN tối đa 35 giây. Tối đa ba phép kiểm
tra đồng thời. Công cụ shell
và đọc skill cũ bị bỏ khỏi danh sách công cụ khi bật chế độ này.

## Thay đổi có xác nhận

`requestSystemAction` chỉ tạo đề xuất; không thực thi. Các thao tác hiện có:
khởi động lại/tắt Pi, chuyển sang Wi-Fi đã lưu và bật/dừng/khởi động lại dịch vụ trong
`SYSTEM_ACTION_SERVICES`. Để trống danh sách nếu không muốn điều khiển dịch vụ.
Danh sách gồm **system service**, không phải `systemctl --user`.

Sau khi câu trả lời kết thúc, bộ điều khiển riêng đọc chính xác thao tác và hậu
quả, rồi mở mic RNNoise/VAD. Nói hoặc gõ **“Xác nhận thực hiện”** hoặc **“Đồng ý
thực hiện”** để duyệt. Nói **“Hủy”** / **“Không”**, im lặng hoặc nhấn nút sẽ hủy.
Câu khác hủy đề xuất và chuyển sang hội thoại mới. Những câu mơ hồ như “ừ”,
“ok” không được tính là xác nhận.

AI không có công cụ tự xác nhận. Mã đề xuất chỉ sống trong RAM, gắn với lượt
hội thoại, hết hạn sau hai phút và dùng một lần. Đổi câu hỏi, ngắt phiên hoặc
khởi động lại chatbot làm mất đề xuất. Xác nhận từ mic hoặc ô nhập liệu không
được gửi cho mô hình để xét duyệt. Nội dung web/email/đầu ra công cụ không được
coi là câu trả lời xác nhận.

Thao tác chạy bằng argv cố định, không qua shell. `sudo -n` chỉ sử dụng quyền
hiện có của hệ điều hành và thất bại nếu chưa đủ quyền. Không tự cài sudoers,
không thử lại thao tác thất bại. Nhật ký tối thiểu nằm trong
`MEMORY_DIR/system-actions.jsonl`, không ghi lời nói, đầu ra lệnh hoặc khóa API.
Reboot/poweroff có thể làm bot ngắt trước khi báo kết quả; chỉ thực hiện khi
bạn thực sự sẵn sàng.

Phải bảo vệ web display bằng mật khẩu, bind localhost hoặc tắt web trước khi
điều khiển hệ thống. Đây là thiết bị cá nhân: xác nhận bằng giọng nói trực tiếp
không xác minh danh tính người nói. Không cung cấp quyền chạy mã Python/shell
tùy ý; khả năng mới cần thêm vào danh mục kiểm tra hoặc thao tác có kiểm soát.

## Kiểm tra

```bash
npm run build
node --test test/system-tools.cjs test/system-confirmation.cjs \
  test/text-input.cjs test/web-text-input.cjs test/auto-listening.cjs
```

Các kiểm thử thay thế toàn bộ lệnh hệ thống và phần cứng bằng mô phỏng. Không
khởi động lại, tắt Pi hoặc thay đổi dịch vụ thật trong kiểm thử.

## Kiểm tra phần cứng và mạng

`hardware` liệt kê các bus I2C, thiết bị có driver, USB, video, serial, SPI và
GPIO chip từ sysfs. Các node UART/SPI chỉ chứng minh giao diện tồn tại, không
chứng minh đang có Arduino/cảm biến nối dây. Không thể tự xác định linh kiện GPIO
từ dây nối. Không gửi lệnh UART, điều khiển motor hoặc bật/tắt chân GPIO để thử.

`i2c` chủ động dò địa chỉ trên bus trong `SYSTEM_I2C_SCAN_BUSES` (mặc định chỉ bus
header 1). Dùng cùng khóa `/tmp/whisplay-i2c-1.lock` hoặc
`WHISPLAY_I2C_LOCK_PATH` với OLED/VL53L0X. Bus bận, thiếu quyền hoặc thiếu chương
trình được báo riêng. Không tự dò bus CSI/HDMI, không dùng ép truy cập `-f` hay
ép chế độ `-q/-r`. `UU` là địa chỉ đã có driver chiếm giữ. Phép dò I2C là giao
dịch SMBus, không phải đọc danh sách thuần túy; không thêm bus chứa phần cứng
nhạy cảm vào danh sách cho phép tùy tiện. Địa chỉ không đủ xác định model chip.

`camera` dùng `rpicam-hello --list-cameras` hoặc `libcamera-hello --list-cameras`
và bổ sung danh sách V4L2. Phân biệt cảm biến ribbon/CSI với node codec, không
chụp ảnh và không dừng worker camera. Nhận diện cảm biến không chứng minh chất
lượng hình ảnh hay camera đang truyền hình thành công.

`wifi` quét SSID, tín hiệu, tần số, kênh, bảo mật và UUID cấu hình đã lưu; không
đọc mật khẩu. `lan` đọc dải IP/route/neighbor. `lan_scan` ping tối đa 254 địa chỉ
trong subnet riêng /24 đến /30 của giao diện đang có default route, tối đa 16
ping cùng lúc. Không quét cổng, không nhận dải tùy ý từ AI. Thiết bị ngủ, chặn
ICMP hay cách ly Wi-Fi có thể không xuất hiện; neighbor cũ không chứng minh đang
online. Đây là công cụ tổng quát, không ghép cứng từng câu hỏi tiếng Việt.

## Chuyển Wi-Fi có khôi phục

`requestSystemAction` với `wifi_connect` chỉ nhận UUID Wi-Fi **đã lưu** từ phép
kiểm tra `wifi`. Bộ điều khiển tự tra SSID thật, đọc tên mạng trong câu hỏi xác
nhận, rồi cố định UUID/SSID; không dùng tên mạng do AI tự bịa. Nếu profile đổi
SSID sau bước đề xuất, helper từ chối. Mạng mới cần lưu cục bộ bằng công cụ của
hệ điều hành trước; không đưa mật khẩu vào cuộc trò chuyện gửi API.

Sau đồng ý, `python/system_network.py` tạo checkpoint NetworkManager 75 giây
trên đúng giao diện Wi-Fi đang kết nối. Không tạo được checkpoint thì không đổi
mạng. Worker kích hoạt profile có deadline, kiểm tra UUID đang active, HTTPS
Internet và `/health` của máy TTS HTTP đang cấu hình. Chỉ chốt checkpoint khi
đạt kiểm tra. Nếu lỗi thì rollback và kiểm tra profile cũ; nếu worker/bot chết,
NetworkManager vẫn giữ deadline tự rollback. Không tự thử lại. Worker có giới
hạn 65 giây. Cần NetworkManager, busctl và quyền OS hiện có qua `sudo -n` (hoặc
tắt sudo khi tài khoản đã có quyền tương ứng). Không sửa sudoers.

Với máy TTS nằm trong LAN cũ, chuyển sang LAN khác có thể bị rollback vì không
tới được máy TTS. Dùng địa chỉ TTS có thể truy cập ở mạng mới (ví dụ tunnel)
trước nếu cần chuyển ra ngoài LAN. Không tự khởi động lại bot người dùng đang
chạy để nạp cấu hình/code mới; người dùng chạy lại từ terminal để xem log.

Kiểm thử worker: `python3 test/system-workers.py`. Toàn bộ chuyển mạng trong
kiểm thử đều được giả lập, không tạo checkpoint hay đổi Wi-Fi thật.
