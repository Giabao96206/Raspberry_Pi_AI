# Điều khiển OLED và laptop

Vira có thể đọc CPU, RAM, thời gian chạy, dung lượng ổ đĩa, tên tiến trình và danh mục ứng dụng thật của laptop. Phân biệt `readRemotePC` (Windows) và `runSystemCheck` (Raspberry Pi).

Trên Windows, mở `C:\Users\Public\ViraRemote\Start-Desktop.cmd` bằng Win+R. Giữ cửa sổ Vira Desktop mở, có thể thu nhỏ. Bộ kết nối tự nhận tài khoản/màn hình đang dùng; SSH không cần mật khẩu của tài khoản desktop. Không mở ứng dụng qua phiên SSH ẩn rồi báo rằng cửa sổ đã xuất hiện. Bộ kết nối không tự khởi động cùng Windows.

Các ví dụ: “Laptop còn bao nhiêu RAM?”, “Laptop có những ứng dụng nào?”, “Mở Notepad trên laptop”, “Mở trang VKU trên laptop”, “Tìm gói VLC trên winget”, “Cài VideoLAN.VLC trên laptop”, “Cài đặt xong chưa?”, “Khóa laptop”. Tên ứng dụng tra trong danh mục Windows, không nhận diện bằng danh sách câu nói cố định. Đóng cửa sổ hiện hỗ trợ Notepad, Calculator và Edge, không ép bỏ thay đổi chưa lưu.

Chủ thiết bị đã cấp quyền thường trực: mở mọi ứng dụng có trong danh mục Windows, mở trang web, đóng cửa sổ được hỗ trợ và cài gói winget trong tài khoản hiện tại thực hiện ngay khi được yêu cầu, không hỏi duyệt lại. Khóa/tắt/khởi động lại laptop vẫn tạo bản xem trước riêng. Cấu hình sâu như mật khẩu, firewall, quyền truy cập và bảo mật luôn cần xác nhận; có thể đề xuất lệnh terminal cụ thể với quyền phù hợp, chỉ chạy sau xác nhận trực tiếp. Chủ thiết bị nói hoặc gõ **Xác nhận thực hiện** để chạy; **Hủy**, hết thời gian, hoặc chuyển câu hỏi sẽ hủy. Tài khoản `piuser` có quyền Admin cũng không bỏ qua bước này. Lệnh thường có chữ ký ghi policy_routine, lệnh đã xác nhận có chữ ký human_confirmed. Windows kiểm tra nhóm quyền thường trực trong policy.json; không chấp nhận cờ do mô hình tự chọn để bỏ duyệt. Chữ ký gắn với đúng thao tác, đích, tài khoản desktop, thời hạn và mã dùng một lần. Mô hình không có công cụ xác nhận.

Cài phần mềm dùng `winget install --id <ID> --exact --source winget --scope user`; nhận đúng ID gói thay vì nhận lệnh terminal tùy ý. Chỉ cài trong phạm vi tài khoản desktop hiện tại và chấp nhận điều khoản theo quyền cài phần mềm thông thường chủ máy đã cấp. Gói bắt buộc cài cho toàn máy hoặc cần nâng quyền sẽ báo lỗi/giới hạn; Vira không tự nâng quyền hay tự thử lại. Đã bổ sung công cụ file và terminal bên dưới. Không điều khiển chuột/bàn phím. Gỡ phần mềm hoặc cấu hình khác có thể đề xuất lệnh terminal chính xác để chủ máy xem và xác nhận.

`queued` chỉ có nghĩa đã chuyển yêu cầu. Dùng `getRemotePCJob` xem kết quả thật. Cài đặt có thể mất vài phút; trong lúc chạy, bộ kết nối tạm bận và chưa nhận thêm yêu cầu desktop. Kết quả thành công mới cho phép báo hoàn tất; Windows từ chối hoặc lỗi mạng không tự chạy lại.

## Thiết lập và phân quyền

`node scripts/setup-remote-pc.cjs` là công cụ thiết lập một lần do chủ thiết bị chủ động chạy. `.env` chứa `PASS_WIN` phục vụ riêng bước này. SSH phải có host key đã xác minh trong `data/remote-control/known_hosts`. Setup tạo hai khóa Ed25519 riêng và khóa RSA phê duyệt trong thư mục `data/remote-control/` bị Git bỏ qua. Khóa mật chmod 600; `.env` được sao lưu cục bộ trước khi thêm các biến `REMOTE_PC_*`.

Trên Windows, khóa bị ép chạy duy nhất giao thức `vira-rpc` với vai trò reader/operator, cấm shell tự do và SSH forwarding. Với tài khoản Admin, OpenSSH mặc định đọc `%ProgramData%\ssh\administrators_authorized_keys`; setup giữ nguyên các khóa khác. Không sửa sshd_config hoặc firewall, không bỏ kiểm tra host key. Không đưa PASS_WIN hoặc API key vào môi trường tiến trình SSH của các công cụ runtime.

Mã giao thức và policy nằm trong `C:\Users\Public\ViraRemote`, người dùng thường chỉ đọc. `state` và `jobs` cho phép tạo tệp nhưng chỉ chủ tệp/quản trị viên được sửa tệp của mình. Bộ kết nối kiểm tra chủ sở hữu của heartbeat/catalog/result và từ chối NTFS reparse point. Phê duyệt ký RSA SHA256, thời hạn tối đa 120 giây, chống dùng lại. Reader không nhận lệnh thay đổi, operator không nhận thay đổi thiếu chữ ký. RSA private key chỉ nằm trên Pi, chỉ ký sau xác nhận trực tiếp hoặc khi bộ phân loại cục bộ khớp danh mục thường trực chủ máy đã cấp.

Tắt `REMOTE_PC_ENABLED` rồi khởi động lại bot để tắt công cụ. Đóng cửa sổ Vira Desktop để dừng điều khiển màn hình; kiểm tra thông số qua SSH vẫn dùng được. Xóa riêng các dòng khóa `vira-reader`/`vira-operator` trên Windows để thu hồi khóa kết nối. Không xóa các khóa khác.

## OLED

`controlOled` hỗ trợ chữ tiếng Việt, biểu cảm, eyes/status, off, auto; chỉnh font 8–32 và contrast 0–255. Nội dung dài tự chia trang sau ba giây. `duration_seconds=0` giữ đến khi đổi; số dương tự trở lại chế độ tự động. Các cập nhật chat/music/navigation vẫn được nhận nhưng không đè lên chế độ người dùng đang giữ. `auto` khôi phục giao diện tự động.

Ví dụ: “Hiện Xin chào Gia Bảo trên OLED”, “Cho Vira biểu cảm vui trong 20 giây”, “Tắt OLED”, “Trả OLED về tự động”. Có 19 biểu cảm trong danh mục công cụ. Tính năng OLED có thể làm hành động của tác vụ nền; thao tác Windows không được chạy bằng tác vụ nền để tránh bỏ qua xác nhận. Chỉ báo OLED thành công sau phản hồi từ worker phần cứng. Không chạy thêm worker để thử khi bot đang sở hữu OLED.

## Kiểm tra

Sau build: `node --test test/remote-pc.cjs test/oled-control.cjs test/system-tools.cjs test/system-confirmation.cjs test/device-features.cjs`; Python: `python3 -m unittest discover -s test -p test_oled_control.py`.

Kiểm tra trực tiếp chỉ đọc số đo, danh mục app và thử chữ ký sai/quyền sai. Không cài ứng dụng, tắt máy hoặc thay đổi laptop thật trong kiểm thử tự động. Bot do người dùng chạy thủ công cần khởi động lại để nhận công cụ mới.


## Đọc, sửa, xóa file và terminal

`readRemoteFile` liệt kê thư mục hoặc đọc file văn bản UTF-8/UTF-16, mã nguồn, DOCX và PDF có lớp chữ. Dùng đường dẫn Windows tuyệt đối, không tự đoán khi có nhiều file trùng tên. Giới hạn đọc 1 MiB, trích tối đa 24000 ký tự; PDF đọc tối đa 30 trang bằng `pdftotext` (gói poppler-utils trên Pi), không OCR ảnh scan. File không hỗ trợ/mã hóa báo lỗi rõ ràng. Lệnh đọc không chạy macro/script trong tài liệu.

Nội dung và kết quả lệnh đi vào lượt phân tích OpenAI riêng, **không có công cụ**, không đi vào lịch sử chat hay bộ nhớ cá nhân. Một lượt đọc không chạy đồng thời các lệnh khác mô hình đề xuất. Khóa bí mật phổ biến được che; `.env`, thư mục SSH/credentials/AppData, đường dẫn hệ thống và cấu hình được chặn ở bộ xử lý Windows. Đây là giới hạn kiểm tra định dạng/đường dẫn, không phải cam kết phát hiện mọi bí mật tùy ý nằm trong văn bản. Tệp vẫn được gửi tới API đang cấu hình để phân tích, như các yêu cầu chat khác.

`writeRemoteFile` tạo/ghi file văn bản tối đa 48000 byte UTF-8. `editRemoteFile` đọc nội dung, dùng một lượt mô hình riêng không công cụ để tạo bản sửa theo đúng yêu cầu chủ máy, rồi ghi nếu SHA256 vẫn khớp. Không chỉnh file bị cắt hoặc có bí mật được nhận diện; PDF/DOCX hiện chỉ đọc. File cũ sao lưu trong `%LOCALAPPDATA%\ViraRemote\backups\<job-id>.bak`, thay thế bằng file tạm cùng thư mục. Dữ liệu mới được lưu UTF-8. `deleteRemoteFile` đọc hash và đưa **một file** vào Thùng rác; không xóa vĩnh viễn/thư mục đệ quy. Hashing cho xóa giới hạn 2 GiB. File đã thay đổi phải đọc lại. Các thao tác file thường dùng quyền chủ máy đã cấp, không hỏi lại; đường dẫn bảo vệ/NTFS reparse/ADS bị từ chối.

`requestRemoteTerminal` nhận câu lệnh PowerShell và thư mục làm việc cụ thể. **Mọi script terminal tổng quát đều phải xác nhận**, vì không thể suy ra an toàn tác động sâu từ tên lệnh hay regex. Bản xem trước đóng băng toàn bộ lệnh, cwd và quyền admin. Mô hình không có công cụ tự duyệt. Hành động `terminal` chạy trên desktop không nâng quyền; `terminal_admin` chạy bằng tài khoản SSH Admin đã được chủ máy cấp, sau xác nhận riêng. Không tự vượt UAC. Dùng công cụ app/package/file cho thao tác thường để tránh hỏi lại.

Chờ tiến trình foreground tối đa 20 giây, stdout/stderr tối đa 12000 ký tự mỗi luồng. Khi quá thời gian, thử dừng cây tiến trình; không đảm bảo thu hồi tác động đã có hoặc tiến trình đã tách rời trước đó. Không tự thử lại. File tác vụ chứa nội dung và kết quả có ACL riêng chỉ cho chủ desktop, tài khoản SSH và Admin/SYSTEM; không cho toàn bộ Users đọc. Kết quả terminal Admin được giữ trong thư mục riêng để tra lại ngay cả khi mất phản hồi; `getRemotePCJob` chỉ trả dữ liệu qua bộ tóm tắt không công cụ.

Sau cập nhật lần này cần mở lại Vira Desktop; bản mới tự nạp các handler được chủ máy cập nhật trong thư mục code có bảo vệ. Bot do chủ máy chạy thủ công cần khởi động lại. Không tự dừng/mở bot khác.

Kiểm thử: `node --test test/remote-pc.cjs test/remote-file-content.cjs test/system-tools.cjs test/system-confirmation.cjs`; `python3 -m unittest discover -s test -p test_remote_file_extraction.py`. `test/windows-files.ps1` kiểm tra trên Windows bằng thư mục fixture riêng và lệnh chỉ in chữ; không sử dụng dữ liệu cá nhân. Không dùng kiểm thử này để sửa cấu hình hay chạy lệnh nhạy cảm thật.
