# TTS qua SSH do Bot quản lý

Mỗi lần chạy Bot bằng `bash run_chatbot.sh` hoặc `npm start`, Bot tự mở SSH
tunnel và dùng API sau để tổng hợp giọng nói:

```http
POST http://127.0.0.1:17860/api/tts
Content-Type: application/json

{"text":"Nội dung muốn đọc"}
```

API cần trả file WAV. Cấu hình trong `.env`:

```dotenv
TTS_SERVER=http
TTS_LINK=http://127.0.0.1:17860/api/tts
TTS_SSH_TUNNEL_ENABLED=true
TTS_SSH_TARGET=agent@ccarenv_<environment-id>
TTS_SSH_CODEX_BIN=/usr/bin/codex
TTS_SSH_LOCAL_PORT=17860
TTS_SSH_REMOTE_PORT=7860
TTS_SSH_START_TIMEOUT_MS=20000
TTS_REQUEST_TIMEOUT_MS=30000
WHISPLAY_WEB_PORT=17880
```

Giữ nguyên chữ hoa/thường của environment ID. Codex CLI ở đường dẫn cấu hình
phải hỗ trợ `tcp-tunnel` và đã đăng nhập bằng tài khoản có quyền vào môi trường.
SSH dùng xác thực hiện có, giữ kiểm tra host key và không hỏi mật khẩu tương tác.
Lần kết nối đầu tiên cần có host key đã được người dùng xác minh và tin cậy.

Web Bot dùng cổng 17880; tunnel TTS dùng 17860 và chỉ nghe trên loopback.
Nếu cấu hình hai cổng giống nhau hoặc 17860 đã bị chiếm, Bot báo lỗi TTS và
không dừng tiến trình đang giữ cổng. Không cần chạy lệnh SSH thủ công song song.

Ctrl+C hoặc SIGTERM sẽ đóng SSH con do Bot tạo, cùng với các tác vụ tắt Bot.
Lần gọi TTS tiếp theo có thể mở lại tunnel nếu kết nối trước đã thoát.
Tắt `TTS_SSH_TUNNEL_ENABLED` để tự quản lý kết nối như trước.

Tunnel chỉ chuyển tiếp tới server TTS đang chạy trong môi trường từ xa ở
`127.0.0.1:7860`; nó không khởi chạy ứng dụng TTS từ xa. Khi môi trường từ xa
ngừng hoạt động, Bot ghi lỗi kết nối và vẫn cho phép dùng các chức năng khác.

Kiểm tra sau khi build:

```bash
node --test test/tts-tunnel.cjs test/http-tts.cjs test/stream-responsor.cjs test/vietnamese-numbers.cjs
```
