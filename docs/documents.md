# Tài liệu, biểu đồ và thời khóa biểu

Robot dùng mô hình hội thoại hiện tại để soạn nội dung từ yêu cầu và ngữ cảnh.
Pi chuyển dữ liệu có cấu trúc thành file Word và ảnh xem trước; không chạy mã do
mô hình viết. Không cần thêm một model local hoặc một API key AI khác.

Ví dụ yêu cầu:

- “Tạo thời khóa biểu: thứ Hai học Toán từ 7 giờ đến 8 giờ 30, thứ Ba học
  Robotics từ 9 giờ đến 10 giờ, xuất Word cho tôi.”
- “Vẽ biểu đồ cột với số giờ học Toán 3, Văn 2, Anh 4. Đây là dữ liệu minh họa.
  Xuất cả Word và Google Docs.”
- “Đổi tiết Robotics trong lịch vừa tạo sang thứ Tư, giữ nguyên giờ.”

Robot kiểm tra lịch trùng giờ và hỏi thêm nếu thiếu dữ liệu cần thiết. Khi chỉnh
sửa, nó đọc tài liệu cũ rồi tạo phiên bản mới. Việc xuất bảng lịch **không tự đặt
nhắc việc**; yêu cầu nhắc theo giờ vẫn dùng tính năng nhắc việc riêng.

## Xem và tải tài liệu

Mở giao diện web của robot, chọn **Tài liệu · Biểu đồ · Thời khóa biểu** hoặc
`/documents.html`. Trang này có bảng/nội dung đầy đủ, hình biểu đồ, số liệu và
nút **Tải Word .docx**. Màn hình LCD hiển thị bản xem trước gọn hơn.

Tài liệu nằm trong `data/documents` và được giữ lại khi khởi động. Mỗi tài liệu
có ID riêng; xuất Google bị lỗi không làm mất Word. Giao diện web phải được bảo
vệ bằng mật khẩu khi truy cập trên LAN, hoặc giới hạn ở localhost.

Nội dung Word không có giới hạn ứng dụng về số từ, số đoạn, độ dài đoạn/ghi chú
hay tổng 60 KB trước đây; dữ liệu được giữ đầy đủ khi lưu, xuất và tải lại.
Giới hạn đầu ra của model, RAM, ổ đĩa và thời gian render vẫn áp dụng; JSON sai
định dạng cần được gửi lại hợp lệ, không phải tự cắt ngắn nội dung. Thời gian
render tối đa 120 giây.

Các giới hạn cấu trúc: 100 tài liệu, 100 hàng bảng/lịch, 8 cột, 50 nhãn biểu đồ, 6 chuỗi
số liệu. Có biểu đồ cột, đường và tròn; Word/Google Docs chứa hình biểu đồ và
bảng lịch chỉnh sửa được. Biểu đồ không phải biểu đồ Sheets liên kết trực tiếp.

## Kết nối Google Docs một lần

1. Trong Google Cloud project đang dùng cho Gmail, bật **Google Drive API**.
2. Trong Google Auth Platform → Data Access, thêm scope
   `https://www.googleapis.com/auth/drive.file` nếu chưa có.
3. Trên Pi, tại thư mục dự án, chạy:

   ```bash
   node scripts/authorize-documents.cjs
   ```

4. Mở liên kết script in ra, chọn tài khoản và đồng ý. Nếu dùng trình duyệt trên
   PC, mở SSH có chuyển tiếp cổng trước khi chạy script:

   ```bash
   ssh -L 8767:127.0.0.1:8767 antiddos@<IP-cua-Pi>
   ```

Script dùng lại OAuth client loại Desktop app hiện có, nhưng lưu quyền Docs
riêng trong `data/memory/google-documents-credentials.json`. Không ghi đè token
Gmail. Scope `drive.file` phục vụ các tệp ứng dụng tạo ra; không yêu cầu quyền
đọc toàn bộ Drive và không tự chia sẻ công khai.

Sau đó yêu cầu robot xuất Google Docs hoặc bấm **Xuất sang Google Docs** trên
trang tài liệu. Link chỉ hiện khi Google xác nhận tạo thành công. Lần xuất chưa
rõ kết quả sẽ được kiểm tra theo ID; chương trình không tự tải lại để tránh
tạo trùng. Nếu chưa tìm được kết quả, kiểm tra Drive trước khi làm tiếp.

## Cấu hình và phụ thuộc

```dotenv
DOCUMENTS_ENABLED=true
GOOGLE_DOCUMENTS_ENABLED=true
GOOGLE_DOCUMENTS_OAUTH_PORT=8767
# DOCUMENTS_DIR=data/documents
# GOOGLE_DOCUMENTS_CLIENT_FILE=data/memory/gmail-client.json
# GOOGLE_DOCUMENTS_CREDENTIALS_FILE=data/memory/google-documents-credentials.json
```

Các thư viện Python đã có trên Pi hiện tại. Máy cài mới dùng requirements chính,
hoặc cài phần tài liệu trong môi trường Python đang dùng:

```bash
python3 -m pip install -r python/requirements-documents.txt
npm run build
```

Khởi động lại `bash run_chatbot.sh` sau khi đổi `.env`. Tắt
`GOOGLE_DOCUMENTS_ENABLED` chỉ tắt xuất Google; Word và xem trước vẫn hoạt động.

Kiểm thử: `node --test test/documents.cjs test/document-tools.cjs
test/google-documents.cjs test/document-routes.cjs`. Google được giả lập hoàn
toàn; các bài test không gửi tài liệu thật hoặc điều khiển phần cứng.
