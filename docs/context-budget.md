# Ngữ cảnh API và kho lưu trữ

OpenAI dùng một bản chiếu ngắn của cuộc trò chuyện để giảm đầu vào. Kho USB
vẫn lưu nội dung đầy đủ bằng cơ chế `trackArchiveTurn` có sẵn; không xóa, cắt,
di chuyển hay giảm thời gian giữ dữ liệu. Việc tìm lịch sử nhiều năm và phân
trang nguyên văn vẫn dùng `searchConversationArchive` / `readArchivedTurn`.

Mỗi lượt chọn nhóm công cụ theo chủ đề, giữ nhóm tác vụ đang được tiếp nối và
luôn cung cấp `discoverBotTools`. Khi cần tính năng chưa được nạp, model chọn
nhóm; lượt API kế tiếp nhận định nghĩa thật. Khám phá không thực hiện hành động.
Tất cả công cụ/plugin vẫn thuộc một nhóm, kể cả nhóm `extensions`. Các kiểm tra
quyền, Gmail/Zalo riêng tư, khách và xác nhận hành động vẫn ở bộ thực thi cũ.

Hướng dẫn chuyên biệt chỉ đi cùng công cụ liên quan. Yêu cầu API nhận tối đa
bốn lượt người dùng gần đây, ưu tiên giữ trọn nhóm hỏi–gọi tool–kết quả–trả lời.
Các nhóm cũ bị bỏ khỏi bản chiếu khi vượt khoảng 18.000 ký tự. Lượt hiện tại và
kết quả công cụ hiện tại được giữ nguyên, nên tài liệu/ảnh/tác vụ lớn vẫn có thể
tạo yêu cầu lớn. Đây không phải giới hạn token cứng hay giới hạn lưu trữ USB.

Ký ức tự động lọc dữ kiện liên quan, giữ cách giao tiếp, tối đa bốn dữ kiện và
ba trích đoạn ngắn. Hỏi rõ về hồ sơ/sở thích sẽ nạp dữ kiện cá nhân. Muốn đọc
thêm, Bot dùng công cụ tra cứu đầy đủ. Việc tóm tắt nền vẫn được bật như trước.

`[ContextBudget]` ghi số tin nhắn, số công cụ và ký tự; `[APIUsage]` của Responses
ghi token đầu vào/đầu ra/cache thực tế. Không ghi nội dung cá nhân vào các dòng
thống kê này. Không suy ra giá tiền hay số token chính xác từ số ký tự.

Kiểm tra bằng dữ liệu giả:
```
MEMORY_ARCHIVE_DIR= node --test test/relevant-context.cjs test/tool-discovery.cjs test/openai-response-turn.cjs test/local-memory.cjs test/gmail-read.cjs test/gmail-send.cjs test/memory-archive.cjs test/zalo-context.cjs
python3 -m unittest discover -s test -p test_memory_archive.py -q
```
