# Ký ức cá nhân đầy đủ trên USB

Thiết bị này dùng `/media/antiddos/E577-0BE2/whisplay-memory/` cho kho mới.
Mở **Ký ức cá nhân** trên web chatbot, hoặc `/memory.html` trên cùng địa chỉ.
Trang dùng cùng đăng nhập web của Bot; truy cập LAN không bảo vệ bị từ chối.

## Dữ liệu được giữ

- Hội thoại văn bản được ghi nguyên văn, không cắt 1.200/1.600 ký tự và không
  giới hạn 4.000 lượt hay tuổi bản ghi. Câu hỏi được ghi khi bắt đầu trả lời;
  phần Bot trả lời được cập nhật khoảng hai giây/lần và ghi hoàn chỉnh trước
  khi luồng trả lời kết thúc. Lượt bị ngắt có nhãn riêng. Không ghi âm liên tục.
- SQLite trên USB là nguồn chính. Snapshot cuộn theo provider trên ổ gốc được
  thay bằng kho này, nên reset ngữ cảnh hoặc nén prompt không xóa bản gốc.
- Đọc lại sau khi khởi động không phụ thuộc RAM. FTS5 tìm tiếng Việt có/không dấu,
  từ khóa, dự án và khoảng ngày, không tự loại bỏ dữ liệu nhiều năm trước.
- Trích đoạn tìm kiếm/prompt được giới hạn để tiết kiệm tài nguyên; bản gốc không
  bị cắt. Trang quản lý và `readArchivedTurn` đọc tiếp theo trang đến hết nội dung.
- Dữ liệu SQLite cũ và JSON cũ được nhập có nguồn, giữ nguyên bản cũ. Các nguồn có
  thể trùng nhau. Không thể khôi phục phần đã bị cắt/xóa trước khi nâng cấp.

## Hồ sơ, dự án, tóm tắt

Bot đưa hồ sơ hiện tại và ký ức liên quan vào mỗi lượt, có công cụ tìm chuyện cũ
và đọc đủ bản gốc khi cần. Đây là tìm kiếm có chỉ mục kết hợp mô hình hội thoại,
không phải cam kết nhớ đúng mọi thứ hay tự nhận dạng người đang nói.

Tóm tắt trích ý tạo ngay trên Pi. Khi Bot đã về trạng thái nghỉ khoảng 10 giây, một tác vụ dùng tài khoản OpenAI
và model đang cấu hình để tổng hợp dần các nhóm hội thoại, nhận diện sở thích,
thói quen, cách giao tiếp và dự án/tiến độ được người dùng tự kể. Model nhận
văn bản cần phân tích, không có công cụ, không có quyền chạy lệnh. Việc này có
thêm yêu cầu API so với chỉ trò chuyện. Có thể đặt `MEMORY_AUTO_SUMMARY=false`
để chỉ dùng bản trích ý cục bộ và dữ kiện được nhận diện trực tiếp.

Dữ kiện do AI rút ra phải có câu dẫn nguyên văn từ lượt người dùng, nguồn ID,
độ tin cậy và loại dữ kiện. Không học lời Bot suy đoán thành sự thật. Không tự
chẩn đoán tính cách; chỉ ghi nhận tự mô tả rõ ràng. Lượt có dấu hiệu khách và
lịch sử cũ không xác định người nói không dùng làm hồ sơ của chủ thiết bị.

Cùng một thuộc tính dùng khóa ổn định. Khi có thông tin mới, phiên bản cũ có mốc
kết thúc, bản mới có mốc bắt đầu. Bản do bạn sửa trực tiếp được ưu tiên; dữ kiện
cũ không được tự động ghi đè dữ kiện mới. Hồ sơ cố định cũ trong `.env` được nhập
thành một mục có thể sửa/xóa, thay vì luôn được chèn lại từ cấu hình.

Tóm tắt không thay bản gốc. Khi mất mạng/model lỗi, bản gốc và tìm kiếm USB vẫn
hoạt động; tác vụ nền thử lại sau. Tóm tắt tồn đọng được xử lý dần, không gửi
đồng loạt toàn kho nhiều năm trong một yêu cầu.

## Xem, sửa và xóa

Trong `/memory.html`:

- **Hội thoại:** tìm từ khóa/khoảng ngày, mở hội thoại, mở từng lượt để đọc đủ
  văn bản; sửa câu hỏi/câu trả lời nếu nhận dạng giọng nói sai.
- **Hồ sơ & dự án:** xem nguồn, loại ký ức và phiên bản trước; sửa nội dung tạo
  một phiên bản mới.
- **Xóa ký ức:** xóa các phiên bản của mục hồ sơ, chặn học lại tự động theo khóa.
  Hội thoại gốc vẫn còn và có thể được tìm khi bạn chủ động hỏi. Muốn xóa luôn
  bản gốc, xóa hội thoại tương ứng.
- **Xóa hội thoại:** xóa nội dung, chỉ mục tìm kiếm, bản tóm tắt và dữ kiện lấy
  từ nguồn đó. Kết quả AI đang chạy cho bản đã xóa/sửa bị bỏ qua.

Các bản gốc trước nâng cấp ở `data/chat_history` và SQLite cũ được giữ nguyên
để bạn đối chiếu; xóa trong kho mới không xóa các bản cũ đó hoặc bản sao USB
bạn tự tạo. Dấu nhập dữ liệu ngăn chạy setup lại làm sống lại hội thoại đã xóa.

Mặc định vẫn loại trừ nội dung riêng tư được công cụ Gmail/Zalo trả về, giống
luồng cũ. Câu chuyện thông thường về dự án/công việc vẫn được ghi. Không dùng
nội dung thư/tin nhắn để tự ra lệnh lưu hồ sơ hay gọi công cụ.

## Chốt ký ức khi kết thúc hoặc Ctrl+C

Bot gom phần mới sau khi cuộc trò chuyện yên lặng (`MEMORY_SUMMARY_IDLE_SEC=10`).
Khi nhấn Ctrl+C một lần, Bot ngừng nghe/phát tiếng, ghi nốt phần đang trả lời,
ưu tiên tóm tắt cuộc trò chuyện vừa diễn ra và rút những ý quan trọng vào hồ sơ.
Console hiện “Đang tóm tắt và chốt ký ức…” rồi “Đã chốt ký ức trên USB”.

Thời gian chờ tối đa mặc định 45 giây (`MEMORY_SHUTDOWN_TIMEOUT_MS`). Supervisor
chờ đủ thời gian này trước khi buộc dừng; nhấn Ctrl+C lần hai là thoát cưỡng bức.
Khi mất mạng/API lỗi hoặc quá hạn, dữ liệu gốc và con trỏ xử lý còn trên USB để
lần bật sau tiếp tục. Các lượt còn dang dở sau lần dừng cưỡng bức được đánh dấu
bị ngắt lúc khởi động lại, không bị kẹt vĩnh viễn ở trạng thái đang trả lời.

Đây là cơ chế ký ức dài hạn của ứng dụng: dữ kiện được lưu vào SQLite và chọn
đưa lại vào các lượt chat sau. Không cần huấn luyện lại trọng số mô hình.
Tóm tắt nền/đóng phiên dùng API và có thêm lượt tính phí theo tài khoản đang dùng.
Việc rút ý luôn giữ nguồn, kiểm tra dẫn chứng và không biến lời Bot suy đoán thành
thông tin cá nhân đã xác nhận.

## Vận hành

```bash
python3 scripts/setup-memory-archive.py --directory /media/antiddos/E577-0BE2/whisplay-memory
npm run build
# Chạy lại Bot bằng cách thường dùng, không chạy thêm phiên trùng.
```

Setup không chuyển OAuth/Gmail token sang kho này và không xóa dữ liệu nguồn.
`MEMORY_ENABLED` bật bộ nhớ, `MEMORY_AUTO_SAVE=false` tắt tự ghi/học nhưng vẫn cho
tra cứu. USB vắng mặt hoặc đầy: báo không truy cập được kho, không ghi thay lên
ổ gốc. Cắm và mount USB lại để tiếp tục; dữ liệu nói khi không ghi được không
được tuyên bố là đã nhớ.

SQLite dùng giao dịch, `synchronous=FULL`, rollback journal và kiểm tra mount.
Bản đã commit còn sau khi tắt/bật. Không phần mềm nào bảo đảm giữ phần chưa ghi
hoặc tránh mọi lỗi phần cứng khi cắt điện/rút USB lúc ghi; dùng tắt máy đúng cách.

## Kiểm thử

```bash
python3 -m unittest discover -s test -p test_memory_archive.py -v
MEMORY_ARCHIVE_DIR= node --test test/memory-archive.cjs test/local-memory.cjs test/text-input.cjs test/gmail-read.cjs test/gmail-send.cjs
node test/memory-panel.cjs
node test/memory-e2e.cjs
```

Kiểm thử dùng dữ liệu giả/thư mục tạm: văn bản dài, khởi động lại, ngắt trước
commit, tìm chuyện nhiều năm, phiên bản hồ sơ, tẩy dữ liệu riêng tư, sửa/xóa,
quyền truy cập và tóm tắt có dẫn chứng. Không gọi model hoặc hộp thư thật.
