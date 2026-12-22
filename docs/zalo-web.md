# Điều khiển Zalo Web từ Robot

Robot gọi chương trình Node.js trên PC qua Tailscale. Chương trình dùng Playwright điều khiển một cửa sổ Chromium riêng, giữ phiên đăng nhập trong thư mục `profile`. Tìm kiếm và gửi văn bản được thực hiện theo từng tác vụ có ID. Bộ chọn DOM nhận diện ô tìm kiếm, kết quả, tên cuộc trò chuyện, ô nhập và tin gửi.

## Cài trên máy tính Windows đã kết nối

Trên Pi, chạy `node scripts/setup-zalo-pc.cjs`. Script dùng thông tin SSH Windows đã cấu hình, cài vào `C:\Users\Public\ViraZalo`, cài Playwright/Chromium, tạo token ngẫu nhiên và cập nhật `.env` của Pi. Quy tắc Windows Firewall chỉ cho IP Tailscale của Pi vào cổng 8766. Chạy lại script để cập nhật mã, giữ phiên và bộ chọn giao diện.

Khi có tài khoản Windows đang đăng nhập, script mở chương trình qua tác vụ `ViraZaloWeb` chạy trong phiên màn hình, không có lịch tự gửi. Để cập nhật và nạp lại chương trình, dùng `node scripts/setup-zalo-pc.cjs --restart`.

Trên màn hình Windows, mở `C:\Users\Public\ViraZalo\Start-Zalo.cmd` rồi đăng nhập Zalo bằng mã QR. Giữ cửa sổ dòng lệnh và Chromium chạy. Cần Node.js 20 trở lên. Nếu bước tải Chromium thất bại, chạy `Install-Zalo.cmd` ngay trên PC rồi mở `Start-Zalo.cmd`.

Các mục cấu hình trên Pi do script tạo gồm `ZALO_ENABLED=true`, `ZALO_AGENT_URL=http://<IP-Tailscale-PC>:8766` và `ZALO_AGENT_TOKEN`. Token phải khớp `config.json` trên PC. Khởi động lại chatbot sau khi đổi `.env`.

## Sử dụng

- “Tìm Uyên Thái trên Zalo.”
- “Mở nhóm robotics trên Zalo.”
- “Nhắn Zalo cho Uyên Thái rằng tối nay anh về muộn.”
- “Kiểm tra tin Zalo vừa gửi.”
- “Gửi thông tin vừa nói vào My Documents của Zalo.”

AI chọn nội dung cần gửi theo chủ đề và mạch trò chuyện. Khi bạn yêu cầu gửi phần giải thích đã nói, Robot dùng đúng nội dung đó, kể cả khi sau đó đã có thông báo không tìm thấy người nhận hoặc bạn ngắt phần đọc. Những lượt chỉ tìm người cũng giữ riêng kết quả thao tác và nội dung đã trao đổi. Bản tin được giữ tạm trong RAM 30 phút để bạn có thể đổi nơi nhận, chẳng hạn “gửi vào documents”, mà vẫn giữ nội dung. Nếu bạn nhắc rõ một chủ đề khác, AI chọn lại phần trao đổi tương ứng. Thông báo lỗi và trạng thái gửi không tự trở thành nội dung bản tin. Khi còn mơ hồ, Robot cần hỏi lại.

“My Document” cũng được nhận là “My Documents”. Nếu nội dung vượt giới hạn 2000 ký tự của một tin nhắn, Robot báo để bạn chọn tóm tắt trước. Yêu cầu chọn Zalo được xử lý riêng với bản nháp Gmail đang chờ. Bản tin được giữ không tự gửi; cần yêu cầu gửi trực tiếp. Gửi chưa xác minh được thì kiểm tra ID cũ, không tạo lần gửi mới khi bạn tiếp tục nhắc cùng nội dung và nơi nhận.

Với GPT-5.6, `OPENAI_API_MODE=auto` dùng Responses API cho lượt có công cụ và `OPENAI_TOOL_REASONING_EFFORT=low` để AI suy luận qua nhiều bước. Model vẫn lấy từ `OPENAI_LLM_MODEL`. API Chat Completions hiện yêu cầu tắt suy luận khi dùng công cụ với model này. Những lượt có công cụ có thể tốn thêm thời gian và token suy luận. Có thể chỉnh hai biến trên trong `.env`; cần dùng máy chủ hỗ trợ `/v1/responses`.

Bạn có thể nói một phần tên người hoặc nhóm. Robot tìm các tên hội thoại hiển thị có chứa phần tên đó, không phân biệt hoa thường hoặc dấu tiếng Việt. Nếu chỉ có một kết quả phù hợp, Robot mở đúng tên đầy đủ và xác minh tên trên đầu cuộc trò chuyện. Nếu có nhiều kết quả, Robot hỏi bạn chọn và đợi lượt trả lời tiếp theo; bạn có thể nói “nhóm thứ hai” hoặc tên nhóm. Kết quả tin nhắn và tệp không được dùng thay cho người/nhóm. Danh sách lựa chọn được giữ năm phút; khi kết quả vượt giới hạn 30 dòng, cần thu hẹp tìm kiếm. Các nhóm có tên hiển thị giống hệt nhau vẫn cần tên gợi nhớ riêng để phân biệt.

Mở hoặc chọn nhóm không tự gửi tin nhắn. Khi gửi/đọc, Robot dùng tên đầy đủ đã xác định. Chương trình bấm vào ô soạn và chờ Zalo bật chế độ nhập. Nếu ô vẫn bị khóa, tác vụ gửi dừng với thông báo cụ thể. Với lệnh gửi trực tiếp, Robot xóa chữ đang có trong ô soạn rồi điền đúng nội dung mới và xác minh lại trước khi gửi. Bản này gửi một tin văn bản mỗi yêu cầu.

API có `GET /health`, `POST /api/zalo/jobs` và `GET /api/zalo/jobs/<UUID>`. Mỗi request cần `Authorization: Bearer <token>`. Body tạo tác vụ gồm `id`, `action` (`search`, `open` hoặc `send`), `recipient`, và `message` khi gửi. API chỉ bind IP Tailscale đã cấu hình. Các endpoint quản trị có xác thực gồm `/api/zalo/inspect`, `/api/zalo/screenshot`, `/api/zalo/selectors` và `/api/zalo/shutdown`. Chúng phục vụ kiểm tra cấu trúc, xem màn hình, cập nhật bộ chọn trực tiếp và đóng trình duyệt để lưu phiên. Không cung cấp API chuột, shell hay điều hướng tùy ý.

`sent` nghĩa là đã thấy một tin gửi mới xuất hiện trong giao diện, chưa xác nhận người nhận đã nhận/đọc. `queued` và `running` cần kiểm tra tiếp. `unavailable` ở thao tác tìm/mở nghĩa là chưa xác nhận được kết quả từ PC. `uncertain` ở thao tác gửi nghĩa là có thể đã gửi, phải kiểm tra Zalo trước khi yêu cầu gửi lại. Các trạng thái lỗi được trả về chatbot với thẻ lỗi để tránh thông báo đã thành công. Yêu cầu có cùng ID chỉ được thực hiện một lần, kể cả sau khi khởi động lại. Tác vụ còn trong hàng đợi khi khởi động lại được đánh dấu gián đoạn. Không tự chạy lại tác vụ gửi.

Token, phiên đăng nhập và thư mục `jobs` giữ riêng trên PC. Nhật ký tác vụ chỉ giữ tên người nhận, trạng thái và mã băm yêu cầu, bỏ nội dung tin nhắn. Kết quả tìm kiếm được xem như dữ liệu bên ngoài, không có quyền ra lệnh cho Robot.

## Khi Zalo thay đổi giao diện

Bộ chọn mặc định cần kiểm chứng với giao diện Zalo đang đăng nhập. Nếu Robot báo không tìm thấy ô hoặc không xác minh được tên/tin gửi, dừng yêu cầu gửi và chỉnh `selectors` trong `config.json`. Có thể đóng chương trình rồi chạy `node calibrate.cjs` trên PC để chọn lại phần tử. Bộ chọn `outgoing` phải khớp mọi phần chữ tin nhắn do chính tài khoản gửi trong cuộc trò chuyện hiện tại, tránh chọn riêng ID của một tin. `results` khớp hàng người nhận, `resultName` khớp phần tên bên trong hàng.

Chương trình sẽ dừng khi không xác minh được người nhận. Nếu đã bấm Enter mà chưa quan sát được tin gửi, nó báo `uncertain`.

Với nội dung nhiều đoạn, chương trình đọc cấu trúc dòng trong ô soạn thay cho so sánh trực tiếp `innerText`: Chromium có thể thêm ký tự xuống dòng khi biểu diễn thẻ `<div><br></div>`. Khoảng trắng giữa chữ, số lượng dòng trống và nội dung vẫn được đối chiếu; sửa chữ hoặc mất đoạn sẽ chặn gửi. Tin gửi mới được xác minh bằng cùng cách đọc văn bản và ô soạn phải trống sau khi gửi.

Để kiểm tra ô soạn mà không gửi thật, API quản trị có `POST /api/zalo/check-draft` với `recipient` và `message`, chỉ trả kết quả đối chiếu và số lượng ký tự. Tác vụ `prepare` trong hàng đợi điền và xác minh bản nháp rồi dừng trước Enter; chế độ kiểm tra này không ghi đè bản nháp có nội dung. Lệnh `send` trực tiếp sẽ thay nội dung ô soạn theo yêu cầu gửi mới. Lỗi trước khi bấm gửi có thể thử lại khi bạn ra lệnh gửi ở lượt mới; trạng thái không chắc chắn chỉ được kiểm tra, không tự gửi lại. Những chức năng này cần cùng bearer token. Phiên Chromium giữ đăng nhập; Zalo có thể không giữ bản nháp chưa gửi sau khi đóng chương trình.

## Kiểm thử

Chạy `npm install --omit=dev --ignore-scripts` trong `remote/zalo-agent`, rồi build chatbot và chạy `node --test test/zalo-agent.cjs test/zalo-tools.cjs`. Bài kiểm thử trình duyệt dùng Chromium tại `CHROMIUM_PATH` (mặc định `/usr/bin/chromium`) và chặn toàn bộ request bằng trang giả lập. Kiểm tra tìm người, trùng tên, bản nháp, sai cuộc trò chuyện, gửi một lần, mất kết nối và khởi động lại.

Chỉ thử gửi tin Zalo thật khi chủ máy đã chỉ định người nhận và nội dung thử.

Chạy thêm `node --test test/zalo-editor.cjs` để tái hiện nguyên lỗi Madara 542 ký tự và kiểm tra toàn bộ luồng điền/xác minh/gửi trên trang giả lập, bao gồm các trường hợp nội dung thực sự bị thay đổi phải dừng trước Enter.

## Đọc hội thoại, tìm số điện thoại và quản lý liên hệ

Các lệnh mới gồm “Đọc 10 tin gần đây với An”, “Tóm tắt 30 tin gần đây của nhóm học”, “Xem Zalo có tin chưa đọc không”, “Tìm người dùng số 090…”, “Gửi lời mời kết bạn cho An” và “Chặn An trên Zalo”. Với người chưa có trong danh sách, tra số trước rồi dùng đúng tên hiển thị và số đã tra để gửi lời mời. Chỉ yêu cầu tìm hoặc nhắn tin sẽ không tự tạo lời mời kết bạn. Lệnh kết bạn/chặn cần thể hiện rõ ý muốn và xác định đúng người.

`readZaloConversation` đọc phần văn bản và tên tệp của một hội thoại cụ thể, mặc định 20 tin, tối đa 50 tin, cuộn nạp thêm tối đa 5 lần. Tên hội thoại đọc thành công gần nhất được giữ tạm 5 phút để xử lý câu hỏi tiếp nối mà không cần nhắc lại tên. Khi mở hội thoại, Zalo có thể đánh dấu tin là đã đọc. Nội dung ảnh, giọng nói và tệp chưa được trích xuất. Tin quá cũ chưa đồng bộ lên Zalo Web cần xem trong ứng dụng Zalo PC. `listUnreadZalo` trả các hội thoại có dấu chưa đọc và phần xem trước trong danh sách đang tải, tối đa 50 hội thoại. Danh sách có thể chỉ bao phủ các dòng đã được Zalo render. Việc đọc diễn ra theo yêu cầu người dùng.

Hai công cụ đọc dùng backend OpenAI để phân tích trong một request riêng không có công cụ, rồi kết thúc lượt. Nội dung và bản tóm tắt được loại khỏi ngữ cảnh có công cụ, bản ghi hội thoại và bộ nhớ cá nhân. Kết quả đọc trên PC chỉ giữ trong RAM tối đa 5 phút, không lưu thân tin vào các tệp tác vụ. Sau khi hết hạn hoặc khởi động lại, yêu cầu đọc mới sẽ lấy dữ liệu mới. `getZaloJob` cũng đi qua nhánh phân tích riêng nếu kết quả chứa nội dung đã đọc.

`findZaloUserByPhone` mở chức năng tìm bạn bằng số điện thoại của Zalo. Kết quả phụ thuộc quyền riêng tư và giao diện Zalo. `getZaloProfile` xem các dấu trạng thái hiển thị trong hồ sơ, giá trị false nghĩa là chưa thấy dấu tương ứng. `requestZaloFriend` và `blockZaloUser` xác minh tên hồ sơ trước khi thao tác. Các trạng thái đã kết bạn, đang chờ lời mời hoặc đã chặn được trả về để tránh thao tác lặp. Trạng thái không chắc chắn sau khi bấm nút cần kiểm tra trên Zalo trước khi thực hiện lại.

Các nút hồ sơ, tra số và dấu tin chưa đọc có bộ chọn trong `config.json`. Giao diện Zalo thay đổi có thể cần cập nhật `profileName`, `dialog`, `phoneLookup`, `phoneInput`, `phoneSubmit`, `unreadBadge`, `unreadMarker` hoặc các bộ chọn tin nhắn. Nếu bộ chọn hoặc nút không rõ, chương trình dừng với trạng thái lỗi thay vì khẳng định đã hoàn tất.

API tác vụ bổ sung các action `read`, `unread`, `lookup_phone`, `profile`, `friend_request` và `block`. `limit` và `scrollPages` giới hạn đọc, `phone` xác định người đã tra, `note` là lời mời do người dùng cung cấp. Chương trình đóng các hộp thoại do chính nó mở trước khi chuyển thao tác. Khi nhật ký cũ có ID và mã băm phiên bản trước, tính chống thực hiện lặp vẫn được giữ.

Kiểm tra sau build bằng `node --test test/zalo-agent.cjs test/zalo-features.cjs test/zalo-tools.cjs test/zalo-privacy.cjs`. Kiểm thử trình duyệt dùng trang giả lập đã chặn mọi request. Việc gửi lời mời, chặn hoặc gửi tin trên tài khoản thật cần một yêu cầu cụ thể của chủ máy.
