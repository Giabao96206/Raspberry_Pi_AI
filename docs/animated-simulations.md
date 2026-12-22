# Mô phỏng động trên web VIRA

Nói/nhắn: “Mô phỏng Backtracking giải 4 quân hậu”, hoặc “Mô phỏng chuyển động
tròn, cho chỉnh tốc độ quay để giải thích π”. Bot gọi `animatedSimulation`
action=create, ChatGPT tạo mã vẽ rồi web mở một cửa sổ lớn. Có thể mô phỏng chủ
đề khác bằng Canvas 2D, không giới hạn hai ví dụ. Đây là tính năng tạo nội dung
qua API đang cấu hình, có chi phí model; không phải video tải sẵn.

Điều khiển: chạy/tạm dừng, tiến 0,5 giây mô phỏng, làm lại, tốc độ 0,25–3× và
các tham số do mô phỏng cung cấp. Với thuật toán dùng `state.step`, mỗi bước ứng
với một vị trí trace ở nhịp 2 bước/giây. Khi ẩn tab hoặc thu gọn, phát tự dừng.
Mở lại bằng nút nổi; nhấn Chạy để tiếp tục. Đóng hoặc Escape sẽ hủy worker.
Nút Mô phỏng trên thanh trái và tiện ích trong chế độ chat mở lại mục gần nhất.

Mã được giữ tạm trong RAM (tối đa 12 mục, truy cập trong 1 giờ), không ghi gói
thư viện/model/khung hình lên ổ gốc. Sau khi Bot khởi động lại cần tạo lại.
Yêu cầu và metadata trong chat vẫn theo cơ chế lưu đầy đủ trên USB hiện có.

Có thể đặt `SIMULATIONS_ENABLED=false` để tắt, `SIMULATION_MODEL` để chọn model
sinh mã khác. Mặc định dùng model OpenAI chính, một lần tạo có timeout 60 giây,
không tự gọi lại khi lỗi. Mã tối đa 32k ký tự, sáu tham số được kiểm tra giá trị.

Mã AI chỉ chạy trong worker của iframe opaque-origin, CSP chặn kết nối mạng,
không có DOM/parent, storage hay API phần cứng. Một frame tính quá 1,5 giây sẽ
bị kết thúc và báo lỗi; mã lỗi không được chạy lại tự động. Trình duyệt cần hỗ
trợ Worker + OffscreenCanvas (Chrome/Edge hiện đại). Mô phỏng minh họa có thể có
sai sót; người dùng có thể nhờ Bot tạo lại hoặc giải thích để đối chiếu.

Kiểm tra tự động dùng Koa/Chromium và nội dung giả, gồm các nút, tham số,
desktop/mobile, đường mở từ WS, thu gọn/đóng, mạng bị chặn và vòng lặp vô hạn:

```
TMPDIR=/dev/shm MEMORY_ARCHIVE_DIR= node --test test/simulations.cjs
```
