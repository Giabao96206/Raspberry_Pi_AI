# Điều phối tính năng và tác vụ nền

Vira dùng danh mục khả năng để hiểu yêu cầu mở và chọn công cụ thực thi. Câu
“mở camera”, điều kiện khoảng cách 30 cm hay thời gian hai phút chỉ là ví dụ;
không có nhánh ghép cứng các câu nói này trong chương trình.

## Công cụ

- `getDeviceFeatures`: khám phá tính năng, nguồn quan sát, đơn vị, chu kỳ lấy
  mẫu, giới hạn tác vụ và những công cụ khác đang có.
- `controlDeviceFeature`: thực thi tính năng an toàn đã đăng ký.
- `createDeviceTask`: tạo tác vụ nền có nguồn, điều kiện so sánh, ngưỡng,
  khoảng lấy mẫu, timeout im lặng, thời hạn tối đa, lặp và hành động khi khớp.
- `listDeviceTasks`, `stopDeviceTask`: xem và dừng đúng tác vụ; chỉ dùng `all`
  khi người dùng yêu cầu dừng tất cả. Dừng cũng hủy thông báo chưa phát của tác vụ.

Các tính năng hiện đăng ký là mở/đóng preview camera và dừng nhạc. Những tính
năng có công cụ riêng, như tìm/phát nhạc, nhắc lịch, đọc Gmail và chẩn đoán, vẫn
được AI gọi bằng công cụ tương ứng. Hành động nền chỉ được chọn trong registry
an toàn, không tự gọi công cụ bất kỳ, chạy mã, điều khiển motor, gửi thư hoặc
bỏ qua xác nhận quản trị hệ thống.

Các nguồn hiện có: `distance_cm`, `cpu_temperature_c`, `memory_used_percent`,
`disk_free_mb`, `cpu_load_1m`, `internet_online`, `battery_percent` và
`task_elapsed_seconds`. Pin dùng số liệu thiết bị báo về; không có số liệu thì
báo không khả dụng. Tải CPU một phút không phải phần trăm sử dụng CPU.

Ví dụ yêu cầu có thể diễn đạt tự nhiên:

- Mở camera lên; đóng camera; dừng nhạc đang phát.
- Báo khi vật ở gần dưới 47 cm, nếu 73 giây chưa thấy thì hỏi có dừng không.
- Theo dõi nhiệt độ CPU, vượt 70 độ thì dừng nhạc và báo, tối đa 10 phút.
- Báo khi RAM vượt 85% hoặc dung lượng còn dưới mức người dùng chỉ định, bằng
  các tác vụ riêng. Một tác vụ hiện dùng một điều kiện; không giả lập điều kiện
  AND bằng hai cảnh báo độc lập.
- Sau 17 giây mở camera: nguồn `task_elapsed_seconds`, toán tử `gte`, ngưỡng
  17, `on_match=camera_open`, `repeat=false`, timeout và thời hạn lớn hơn 17.
  Đây là hẹn giờ một lần; chưa có tác vụ chu kỳ mỗi N giây.

## Vòng đời

Tạo tác vụ chỉ thành công sau khi đọc được phép đo hợp lệ, còn đúng lượt hội
thoại và có host thực thi. Mỗi nguồn có chu kỳ tối thiểu; mỗi tác vụ có tối đa
24 giờ (mặc định một giờ), timeout im lặng mặc định 120 giây và giới hạn tám
tác vụ đang chạy/chờ quyết định. Các giá trị được trả lại trong kết quả tạo.
Tác vụ chỉ sống trong phiên chatbot; khởi động lại không tự khôi phục các tác vụ
cũ hoặc tự mở thiết bị. `DEVICE_TASKS_ENABLED=false` tắt bộ công cụ này.

Scheduler chạy cục bộ, không gọi LLM theo từng mẫu. Mẫu cũ/lỗi không được tính
là không có vật. Mặc định cần ba mẫu mới liên tiếp để xác nhận điều kiện; hẹn
giờ chỉ cần một mẫu. Tác vụ một lần kết thúc khi báo; tác vụ lặp chỉ tái báo
sau khi vượt trở lại phía ngoài ngưỡng với biên 5%, tránh báo dồn khi giá trị
dao động. Nguồn chậm được lấy mẫu độc lập, không chặn nguồn nhanh.

Thông báo đợi lúc rảnh, không chen vào ghi âm, chat, Gmail hay xác nhận khác.
Khi timeout im lặng với `on_timeout=ask`, tác vụ tạm dừng lấy mẫu, đọc câu hỏi
rồi mở mic RNNoise/VAD. “Tắt đi”/“Có” dừng đúng tác vụ; “Tiếp tục”/“Không” tiếp
tục với timeout im lặng mới, giữ nguyên thời hạn tối đa. Im lặng 15 giây, nút
ngắt hoặc câu hỏi khác kết thúc tác vụ đang chờ. Xác nhận này xử lý cục bộ,
không gửi tới LLM hay lưu thành hồ sơ cá nhân. Tắt tác vụ không tự đóng preview
hoặc khôi phục nhạc đã dừng; các tính năng đó có lệnh riêng.

Camera preview do công cụ mở là lớp hiển thị trên trạng thái rảnh; wake phrase
và nút nói vẫn hoạt động. Preview tạm nhường màn hình khi chat/thông báo rồi
trở lại lúc rảnh. Mở preview không đồng nghĩa đã chụp ảnh hay gửi ảnh lên API.

## Chia sẻ cảm biến khoảng cách

`python/distance_sensor.py` cung cấp `Vl53l0x` chung cho navigation và worker chỉ
đọc khoảng cách. Một lease khóa theo bus bảo đảm chỉ một tiến trình khởi tạo
driver. Tiến trình còn lại đọc mẫu mới qua `/dev/shm`; takeover khởi tạo và đo
lại khi chủ cũ thoát. Các giao dịch vẫn giữ khóa I2C chung với OLED và bộ dò
phần cứng. Driver và khóa đều có timeout; dữ liệu 8191/âm/0/cũ bị loại bỏ.

`src/device/distance-sensor.ts` chỉ chạy worker cảm biến khi cần; không import
navigation, không mở UART, không tạo motor controller. Dừng tác vụ cuối cùng
giải phóng worker. Worker có thể đọc dữ liệu của navigation nếu navigation đã
sở hữu cảm biến. Navigation vẫn dừng chuyển động khi không có mẫu khoảng cách
hợp lệ; không dùng số mô phỏng thay số thực cho tác vụ.

## Mở rộng

Thêm adapter bằng `deviceTasks.registerSource(...)` hoặc
`deviceTasks.registerFeature(...)`. Nguồn trả `{value, at}` có đơn vị và chu kỳ
tối thiểu, có thể có `release`, `confirmSamples` và `perTask`. Tính năng khai
báo mô tả, trạng thái khả dụng và hàm thực thi có giới hạn. Danh mục được đọc
khi gọi công cụ nên các adapter mới không cần thêm regex cho câu hỏi người dùng.
Chưa có adapter thì Vira phải báo chưa hỗ trợ, không hứa rồi bỏ đó.

## Kiểm thử

```bash
npm run build
node --test test/device-tasks.cjs test/device-task-event.cjs \
  test/device-features.cjs test/text-input.cjs test/auto-listening.cjs
python3 -m unittest discover -s test -p test_shared_distance.py
python3 -m unittest discover -s test -p test_robot_avoidance.py
```

Kiểm thử dùng đồng hồ, cảm biến, camera và phần cứng giả lập. Không chạy các
script đo phần cứng thủ công như `test_distance.py` để chạy unit test. Tôn trọng
phiên bot người dùng đang mở; sau build, người dùng tự chạy lại để nạp bản mới.
