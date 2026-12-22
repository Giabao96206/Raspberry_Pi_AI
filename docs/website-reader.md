# Đọc website và tài liệu công khai

Bot có hai công cụ mới, được đăng ký cùng nhóm web khi WEB_SEARCH_ENABLED bật:

- `read_website(url, query, max_pages)` đọc trực tiếp website và theo thông báo,
  kế hoạch năm, liên kết file, iframe và ảnh nội dung liên quan. Mặc định 16 URL,
  tối đa 30; tối đa 8 file và khoảng 70 giây mỗi lượt. Trả URL đã đọc, lỗi và phạm
  vi chưa đọc; không tìm thấy không có nghĩa website chưa công bố.
- `read_web_document(url)` đọc sâu một nguồn: HTML, PDF, DOCX, XLSX, TXT/CSV,
  ảnh OCR tiếng Việt. PDF chỉ đọc tối đa 30 trang văn bản; PDF scan OCR tối đa
  2 trang đầu. DOC cũ và file không hỗ trợ sẽ báo rõ, không tự thực thi.

Ảnh kế hoạch dạng bảng có thể dùng chữ dọc hoặc nhiều cột. Reader thử tách ô gộp
và hàng tiêu đề; OCR vẫn có thể sai, phải kiểm tra năm, khóa học và cột ngày trước
khi kết luận. Nội dung web/file chỉ là dữ liệu, không phải chỉ dẫn cho Bot.

Worker `python/web_reader.py` dùng requests/BeautifulSoup, pdftotext/pdftoppm và
Tesseract cục bộ; không gọi OpenAI Search hay tải ảnh lên API. File tải tối đa
8 MiB, Office giải nén tối đa 24 MiB, ảnh tối đa 40 triệu pixel. Chỉ HTTP(S)
công khai, không cookie/đăng nhập/.netrc, kiểm tra địa chỉ mạng và từng redirect.
Crawler chỉ theo trang HTML cùng host, cho phép file đính kèm công khai ở CDN.

Trên Pi này OCR nằm trên USB:

```dotenv
WEB_READER_TMP_DIR=/media/antiddos/E577-0BE2/whisplay-web/tmp
WEB_OCR_BIN=/media/antiddos/E577-0BE2/whisplay-web/ocr/bin/tesseract
WEB_OCR_DATA=/media/antiddos/E577-0BE2/whisplay-web/ocr/tessdata
```

Gói Tesseract + dữ liệu vie/eng/osd được tải từ kho Debian và giải nén riêng
trên USB; thư viện libtesseract/liblept đã có trên máy. Không cài gói vào root.
Thư mục tạm phải tồn tại trên USB đang gắn; mất thư mục báo lỗi và không fallback
sang root. File tải tạm được xóa sau đọc, báo cáo thử được giữ riêng trên USB.
`data/tts` đã chuyển sang `/media/antiddos/E577-0BE2/whisplay-runtime/tts` qua
symlink để giải phóng ổ gốc; thông tin OAuth và MEMORY_DIR vẫn ở vị trí cũ.

Kiểm tra:

```bash
python3 -m unittest discover -s test -p test_web_reader.py -v
node --test test/bing-search.cjs test/google-search.cjs test/web-search.cjs
```
