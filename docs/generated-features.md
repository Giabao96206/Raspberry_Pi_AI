# Vira tự viết tính năng

`GENERATED_FEATURES_ENABLED=true` (mặc định) cho phép Vira tạo tính năng JavaScript
tái sử dụng theo yêu cầu trực tiếp của chủ thiết bị. Không cần viết sẵn từng câu
lệnh. Model hiện có của dự án được dùng để sinh code; không cần API key thứ hai.

## Cách dùng

Ví dụ: “Tạo tính năng thống kê một dãy số bất kỳ, tính trung bình và trung vị.”
Hoặc “Ghi nhiệt độ và áp suất mỗi 5 giây trong 2 phút, lưu CSV rồi báo kết quả.”
Thời gian, dữ liệu và ngưỡng là tham số theo yêu cầu, không phải câu mẫu cố định.

Vira khám phá API hiện có, viết `async function main(input, api)`, kiểm tra với
ít nhất hai bộ dữ liệu giả và tự sửa thêm một lần nếu kiểm tra thất bại. Chỉ bản
đạt kiểm tra được lưu. Tạo code chưa có nghĩa là đã chạy thiết bị: Vira phải gọi
`runGeneratedFeature`, sau đó kiểm tra `getGeneratedFeatureJob` để biết kết quả.
Theo dõi dài hạn chạy cục bộ, không gọi AI liên tục. `api.notify` thông báo bằng
màn hình/giọng nói khi bot rảnh. Có thể yêu cầu dừng đúng tác vụ, tắt một tính năng
hoặc chọn lại phiên bản cũ.

## Quyền và giới hạn

- Code chạy trong QuickJS WebAssembly ở worker riêng, không chạy bằng `eval`
  hay `vm` của Node. Không có `require`, `process`, khóa API, shell, mạng trực tiếp,
  filesystem hệ thống hoặc quyền mở UART/I2C tùy ý.
- Khai báo quyền cho từng API: kiểm tra hệ thống, BMP180, OLED, camera preview và
  bộ theo dõi điều kiện hiện có. API được kiểm tra lại ở bên ngoài sandbox.
  Code điều khiển motor vẫn phải dùng công cụ chuyển động chuyên dụng trong
  hội thoại; không cấp motor cho code tự sinh.
- Workspace riêng mỗi tính năng: tên file đơn giản `.txt`, `.json`, `.csv`, `.svg`,
  tối đa 256 KiB/file, 32 file và 2 MiB/tính năng; chặn traversal và liên kết.
  Tải file tại `/api/features/<tên>/files/<file>` qua đăng nhập web hiện có.
  SVG được trả dưới dạng tệp tải về, với CSP sandbox và nosniff.
- RAM guest 32 MiB, ngắt CPU sau 1 giây mỗi lượt xử lý, tối đa hai tác vụ cùng
  lúc, 4096 lần gọi API/tác vụ, thời gian chạy tối đa một giờ. API đọc giãn cách
  ít nhất hai giây theo công cụ, API điều khiển 500 ms. Thông báo cách nhau ít
  nhất năm giây, tối đa tám thông báo/tác vụ.
- Lưu tại `data/features`: tối đa 32 tính năng, 20 phiên bản/tính năng. Thư mục
  này được giữ khi dọn dữ liệu lúc khởi động. Phiên bản cũ được giữ khi tạo bản
  mới thất bại; mã nguồn có hash và không nạp nếu bị sửa ngoài bộ quản lý.
- Đầu ra code là dữ liệu không đáng tin. `getGeneratedFeatureJob` được phân tích
  bằng lượt AI không có tools; không dùng dữ liệu đó để tự phát lệnh tiếp theo.
- Không tự cài thư viện Node vào sandbox, không tự sửa phần lõi hoặc bộ phân quyền.
  Phần cứng/driver chưa hỗ trợ vẫn cần được tích hợp trước.

## Cấu hình sâu và lệnh host

Các thao tác đã có vẫn dùng `requestSystemAction`. Lệnh cấu hình mới dùng
`requestLocalSystemCommand`: lưu nguyên văn lệnh Bash, quyền người dùng/quản trị,
hash và thời hạn. Công cụ chỉ đề xuất; bộ xác nhận riêng đọc/hiện lệnh và chờ
người dùng nói/gõ **“Xác nhận thực hiện”**. Model, code sinh và trường `approved`
không thể duyệt thay. Mỗi xác nhận chỉ dùng một lần; hủy/hết hạn/ngắt lượt thì
không chạy. Có giới hạn lệnh 20 giây qua GNU timeout, không truyền API key của bot
vào environment và không tự retry. Quyền admin dùng `sudo -n` hiện có, không cài
thêm quyền sudo.

## Tự nạp lại bot khi code đổi

Chạy bằng `bash run_chatbot.sh` hoặc `npm start`. Launcher dùng
`scripts/chatbot-supervisor.cjs`; `CHATBOT_AUTO_RELOAD=true` là mặc định.
Sau lần khởi động đầu tiên bằng launcher mới, không cần khởi động lại thủ công
cho các lần đổi code tiếp theo.

Supervisor theo dõi `src/`, `python/`, `web/`, các script và marker phiên bản tính
năng. Thay đổi `.env`, dữ liệu ghi âm, file CSV và thư mục `dist` không gây vòng
lặp restart. Với mỗi đợt thay đổi ổn định, TypeScript được build vào thư mục tạm,
kiểm tra đầu ra, cú pháp script JavaScript và Python. Code lỗi giữ phiên bot hiện tại.

Nạp bản đạt kiểm tra sau khi lượt trả lời, xác nhận, nhạc và tác vụ đang chạy kết
thúc. Supervisor dừng phiên cũ trước khi mở phiên mới, tránh hai bot giữ mic/port/
UART cùng lúc. `Ctrl+C` dừng hẳn; không tự lặp restart khi bot chết liên tục.
Bản build TypeScript trước được giữ để khôi phục nếu bản mới chết ngay lúc mở.
Đây không phải rollback toàn bộ cây source Python/web hay thay đổi OS. Tác vụ tự
sinh đang chạy không tự tiếp tục sau restart; cần yêu cầu chạy lại.

Tắt reload bằng `CHATBOT_AUTO_RELOAD=false`; tắt công cụ tự viết code bằng
`GENERATED_FEATURES_ENABLED=false`. Cần khởi động lại launcher khi đổi các cờ này.

## Kiểm tra

Sau build:

```bash
node --test test/generated-features.cjs test/chatbot-supervisor.cjs \
  test/system-tools.cjs test/system-confirmation.cjs
```

Các bài kiểm tra dùng WASM thật cho tính toán/code lỗi và fake API cho phần cứng;
không chạy bot, motor, reboot hoặc lệnh admin thật.
