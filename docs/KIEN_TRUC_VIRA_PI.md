# Kiến trúc và bản đồ chức năng VIRA trên Raspberry Pi

Tài liệu dành cho người muốn đọc, sửa hoặc mở rộng code VIRA: chức năng nằm ở đâu,
API được gọi từ đâu, Bot chọn hàm thế nào, dữ liệu được lưu ra sao và cần kiểm tra gì.
Đường dẫn trong tài liệu tính từ thư mục gốc repository.

**Phạm vi:** các chức năng mà mã nguồn VIRA hiện tại hỗ trợ, không phải toàn bộ
chức năng của Raspberry Pi OS. Một driver/công cụ có trong repository chưa có
nghĩa phần cứng đã được gắn hoặc chức năng đã bật. Cấu hình thực tế nằm trong
`.env`; không chép API key, token đăng nhập hoặc nội dung hội thoại vào tài liệu/Git.

## Mục lục

1. [Bản đồ thư mục](#1-bản-đồ-thư-mục)
2. [Khởi động và luồng hội thoại](#2-khởi-động-và-luồng-hội-thoại)
3. [Bot biết gọi hàm bằng cách nào](#3-bot-biết-gọi-hàm-bằng-cách-nào)
4. [Chỗ gọi API](#4-chỗ-gọi-api)
5. [Bộ nhớ và lịch sử USB](#5-bộ-nhớ-và-lịch-sử-usb)
6. [Danh mục chức năng](#6-danh-mục-chức-năng)
7. [Web, giao diện và các cổng](#7-web-giao-diện-và-các-cổng)
8. [Thêm chức năng mới](#8-thêm-chức-năng-mới)
9. [Chạy, kiểm tra và tìm lỗi](#9-chạy-kiểm-tra-và-tìm-lỗi)
10. [Phụ lục công cụ khai báo trong code](#10-phụ-lục-công-cụ-khai-báo-trong-code)

## 1. Bản đồ thư mục

| Nơi | Trách nhiệm |
|---|---|
| `src/index.ts` | Điểm khởi động Node: ChatFlow, trạng thái thiết bị, tunnel TTS, tóm tắt bộ nhớ và shutdown. |
| `src/core/` | Điều phối hội thoại, trạng thái, xử lý câu trả lời streaming, tác vụ và shutdown. |
| `src/cloud-api/` | Adapter ASR/LLM/TTS/vision, SDK và các lời gọi dịch vụ bên ngoài. |
| `src/config/` | Prompt, khai báo công cụ, cấu hình và nghiệp vụ kết nối tính năng với LLM. Không chỉ là các hằng số cấu hình. |
| `src/device/` | Lớp Node giao tiếp phần cứng/Python, âm thanh, camera, web, cảm biến và máy từ xa. |
| `src/plugin/` | Hệ thống plugin và các provider/công cụ tích hợp sẵn. |
| `src/memory/` | Cầu nối kho hội thoại USB, công cụ tra cứu, API web và phân tích ký ức. |
| `src/features/` | Lưu và chạy tính năng JavaScript do AI viết trong QuickJS. |
| `src/documents/` | Tạo/lưu/phục vụ tài liệu và bản xem trước. |
| `src/maps/` | Tìm địa điểm, tìm đường xe máy, ước tính tiền xăng. |
| `src/simulations/` | Lưu tạm mô phỏng động và phục vụ mã vẽ trong sandbox. |
| `src/utils/`, `src/type/`, `src/status/` | Tiện ích, kiểu dữ liệu, cập nhật pin/Wi-Fi/VPN. |
| `python/` | Driver và worker cho phần cứng, ASR, camera, SQLite, tài liệu, OCR. |
| `web/whisplay-display/` | HTML/CSS/JavaScript chạy trong trình duyệt. |
| `hand-games/` | Arcade camera bàn tay độc lập, được Bot mở qua worker. |
| `remote/zalo-agent/` | Agent/trình duyệt trên máy chạy Zalo; khác với worker trên Pi. |
| `scripts/` | Cấp quyền OAuth, supervisor, thiết lập, tìm Google và kiểm tra build/cổng. |
| `arduino/` | Sketch nhận lệnh motor qua UART. |
| `cli/`, `bin/whisplay` | Lệnh CLI quản lý cài đặt/plugin/service. |
| `docker/` | Các dịch vụ tùy chọn như Ollama, ASR/TTS và vector database. |
| `test/` | Kiểm tra Node/Python/browser, phần lớn dùng API và dữ liệu giả. |
| `dist/` | JavaScript được biên dịch từ `src/`. Sửa `src/`, không sửa `dist/` làm nguồn chính. |
| `data/` | Dữ liệu chạy, ảnh/âm thanh/tài liệu/map… tùy cấu hình; không đưa lên Git. |
| `docs/`, `AGENTS.md` | Tài liệu chuyên đề và quy ước kiến trúc cho người sửa code. |

## 2. Khởi động và luồng hội thoại

### 2.1. Khởi động

```text
bash run_chatbot.sh
  → kiểm tra cổng web, môi trường và thiết bị âm thanh
  → scripts/chatbot-supervisor.cjs
  → dist/index.js (biên dịch từ src/index.ts)
  → new ChatFlow(...)
  → worker hiển thị / các adapter cần dùng
```

- `run_chatbot.sh` kiểm tra cổng bằng `scripts/check-chatbot-port.js`, tránh mở hai Bot.
- `scripts/chatbot-supervisor.cjs` theo dõi thay đổi, kiểm tra bản build rồi nạp lại
  khi Bot đủ điều kiện nhàn rỗi; có cơ chế giữ/khôi phục bản build chạy được.
- `src/core/runtime-lifecycle.ts` báo trạng thái sẵn sàng/bận về supervisor.
- `src/core/shutdown.ts` đăng ký và chờ tác vụ shutdown, đặc biệt là chốt bộ nhớ.
- Không phải mọi worker đều chạy ngay: nhiều worker được gọi khi tính năng cần đến.

### 2.2. Từ giọng nói đến câu trả lời

```mermaid
flowchart TD
    A[Nút nhấn hoặc Alo VIRA] --> B[Thu âm / VAD]
    B --> C[ASR: âm thanh thành văn bản]
    D[Tin nhắn từ web] --> E[ChatFlow / states.ts]
    C --> E
    E --> F[Ghi lượt hội thoại vào kho USB]
    E --> G[Lấy ký ức liên quan và ngữ cảnh gần]
    G --> H[LLM chọn trả lời hoặc gọi công cụ]
    H --> I[Hàm TypeScript / worker / dịch vụ]
    I --> H
    H --> J[StreamResponsor: text và các đoạn TTS]
    J --> K[Loa / LCD / OLED / web / khuôn mặt 3D]
    J --> F
```

Các điểm nên đọc theo thứ tự:

1. `src/core/ChatFlow.ts`: đối tượng quản lý một phiên tương tác và các adapter.
2. `src/core/chat-flow/stateMachine.ts`: cơ chế chuyển trạng thái.
3. `src/core/chat-flow/states.ts`: nghiệp vụ nghe, nhận dạng, trả lời, hủy/ngắt lượt.
4. `src/core/chat-flow/text-input.ts`: tin nhắn gõ; dùng cùng luồng hội thoại, có
   xử lý thay thế tác vụ/giọng nói đang chạy.
5. `src/cloud-api/server.ts`, `src/cloud-api/llm.ts`: chọn provider đã cấu hình.
6. `src/core/StreamResponsor.ts`, `src/core/tts-chunks.ts`: ghép text streaming,
   chia đoạn TTS và phát câu trả lời.

Các luồng riêng gồm `gmail-notification.ts`, `system-confirmation.ts`,
`device-task-event.ts`, `camera-mode.ts` trong `src/core/chat-flow/`.
Chúng bảo toàn ngữ cảnh/xác nhận riêng, không chỉ là các câu prompt gửi model.

## 3. Bot biết gọi hàm bằng cách nào?

### 3.1. Có hàm trong code chưa đủ

LLM không tự mở các file `.ts` để tìm hàm. Nó được cung cấp **schema công cụ** gồm:

| Thành phần | Ý nghĩa |
|---|---|
| `function.name` | Tên ổn định, duy nhất mà model dùng để yêu cầu gọi hàm. |
| `function.description` | Khi nào nên dùng, khả năng, giới hạn và điều kiện. |
| `function.parameters` | JSON Schema mô tả các tham số, trường bắt buộc và enum. |
| `func(params)` | Hàm TypeScript thực thi trên Pi sau khi nhận yêu cầu hợp lệ. |

Kiểu chuẩn là `LLMTool` và `ToolReturnTag` trong `src/type/index.ts`.
`[success]`/`[error]` giúp mô hình và luồng hội thoại phân biệt kết quả.

### 3.2. Chỗ đăng ký và gọi thực tế

[Danh mục trung tâm](../src/config/llm-tools.ts) thực hiện:

1. Thu công cụ từ plugin `llm-tools` đã kích hoạt.
2. Gọi các hàm `add…Tools(pluginTools)` như `addDocumentTools`,
   `addSimulationTools`, `addTravelTools`, `addArchiveTools`.
3. Xuất `llmTools`: danh sách định nghĩa và hàm thực thi.
4. Tạo `llmFuncMap`: ánh xạ **tên công cụ → hàm `func`**.
5. Có bản chuyển schema cho Gemini khi provider cần.

Ở OpenAI:

```text
schema đã chọn → request OpenAI
  → model trả function_call: name + arguments JSON
  → src/cloud-api/openai/openai-llm.ts kiểm tra công cụ được cung cấp
  → llmFuncMap[name](args), hoặc bộ xử lý công cụ đặc biệt
  → kết quả gắn với call_id
  → gọi model tiếp để giải thích / gọi tiếp công cụ
```

`src/cloud-api/openai/response-turn.ts` chuyển lịch sử sang định dạng Responses,
nhận text streaming, giữ quan hệ call ID và các mục reasoning cần cho lượt nối
sau. Không thực hiện công cụ từ response bị lỗi/chưa hoàn tất.

Một số công cụ có xử lý riêng, ví dụ đọc/soạn Gmail và `discoverBotTools`.
Không chỉ tìm dòng `llmFuncMap[name]` rồi kết luận mọi luồng đều giống nhau.

### 3.3. Vì sao không gửi mọi công cụ mỗi lần?

`src/config/relevant-tools.ts` định nghĩa các nhóm và `relevantToolNames()`:

- Từ câu hiện tại, chọn nhóm như simulation, web, memory, Gmail, Zalo, game,
  tài liệu, lộ trình, nhắc việc, remote, motor, cảm biến, camera, nhạc…
- Xét câu nối tiếp và các công cụ vừa dùng để giữ tác vụ như “gửi lại”, “nhóm thứ hai”.
- Giữ `discoverBotTools` để model yêu cầu nạp thêm nhóm khi chưa đủ công cụ.
- Công cụ plugin chưa có quy tắc riêng vẫn nằm trong `extensions` để tra cứu.

`discoverBotTools` chỉ nạp định nghĩa vào lượt tiếp, không tự thi hành hành động.
Bộ xử lý thật nằm trong provider OpenAI, không phải hàm placeholder trong schema.

`src/config/llm-config.ts` chứa prompt chung và `systemPromptForTools()` để thêm
hướng dẫn chuyên biệt theo công cụ. `src/cloud-api/request-context.ts` chọn tối đa
bốn lượt gần đây với ngân sách khoảng 18k ký tự của lịch sử cũ, giữ trọn lượt hiện
hành và chuỗi tool call/result. Đó là **bản chiếu cho request**, không phải xóa lịch sử.
Xem [ngân sách ngữ cảnh](context-budget.md).

### 3.4. Quyền và xác nhận không nằm hoàn toàn ở LLM

Các wrapper như `withMemoryTurn`, `withDeviceTurn`, `currentDeviceAction`,
`withSystemTurn` cùng bộ thực thi kiểm tra người dùng, lượt còn hiệu lực, quyền và
xác nhận. Prompt mô tả cách dùng; code vẫn kiểm tra độc lập trước hành động.
Kết quả `running`/`queued`/`accepted` chưa có nghĩa đã hoàn tất.

## 4. Chỗ gọi API

### 4.1. Các adapter chính

| Nhu cầu | Nơi cấu hình/chọn | Nơi gọi hoặc thực thi |
|---|---|---|
| Chọn ASR, LLM, TTS | `.env`; `src/cloud-api/server.ts`; `src/plugin/builtin/{asr,llm,tts}.ts` | Adapter tương ứng trong `src/cloud-api/<provider>/`. |
| Khởi tạo OpenAI SDK/model | `src/cloud-api/openai/openai.ts` | Tạo client từ biến môi trường; không hardcode key. |
| Hội thoại OpenAI | `src/cloud-api/openai/openai-llm.ts` | `chatWithLLMStream()`; Chat Completions hoặc `completeResponseTurn()` tùy luồng/model. |
| Responses và streaming/tool call | `src/cloud-api/openai/response-turn.ts` | `client.responses.create(...)`. |
| Tùy chọn reasoning | `src/cloud-api/openai/chat-options.ts` | Chuẩn hóa tham số tương thích model. |
| ASR OpenAI | `src/cloud-api/openai/openai-asr.ts` | Adapter nhận dạng âm thanh qua OpenAI. |
| ASR offline tiếng Việt | `src/cloud-api/local/sherpa-onnx-asr.ts` | `python/sherpa_asr_worker.py`; VAD có worker riêng. |
| TTS HTTP đang dùng trên Pi | `src/cloud-api/http/http-tts.ts` | POST JSON `{text}` đến `TTS_LINK`, nhận WAV; phát qua `src/device/audio.ts`. |
| TTS OpenAI hoặc provider khác | `src/cloud-api/openai/openai-tts.ts`, các thư mục provider | Theo `TTS_SERVER`, không mặc định mọi TTS đều là OpenAI. |
| Proxy mạng | `src/cloud-api/proxy-fetch.ts` | Wrapper fetch/dispatcher cho request phù hợp; Gmail có `gmail-fetch.ts`. |
| Web search | `src/config/web-search.ts` | `searchOpenAI()` gọi Responses với tool hosted `web_search`; các provider khác theo cấu hình. |
| Tạo ký ức/tóm tắt | `src/memory/analysis.ts` | Request không kèm công cụ; model từ `MEMORY_SUMMARY_MODEL` hoặc model OpenAI chính. |
| Sinh tính năng QuickJS | `src/cloud-api/feature-generation.ts` | OpenAI tạo định nghĩa code và ca kiểm tra; khác với mô phỏng web. |
| Sinh hoạt ảnh | `src/cloud-api/simulation-generation.ts` | `generateSimulation()` gọi OpenAI; model từ `SIMULATION_MODEL` hoặc model chính. |
| Đọc/gửi Gmail | `src/cloud-api/gmail-read.ts`, `gmail-send.ts` | Làm mới OAuth và gọi Gmail API; kiểm tra ý định/quyền/xác nhận. |
| Xuất Google Docs | `src/cloud-api/google-documents.ts` | API Google và quyền OAuth riêng cho tài liệu. |
| Tóm tắt dữ liệu riêng | `src/cloud-api/gmail-notification-answer.ts`, `zalo-analysis.ts`, `remote-file-analysis.ts` | Các lời gọi phân tích chuyên biệt, không tự bật công cụ tùy ý. |
| Tạo ảnh/nhìn ảnh | `src/config/image-generation.ts`, `vision.ts`; plugin image/vision | Adapter provider tương ứng, ví dụ OpenAI/Gemini. |
| Nhạc trực tuyến | `src/cloud-api/music-api.ts` | Tìm/lấy bài qua dịch vụ nhạc cấu hình; phát bằng music player. |
| Embedding/vector DB | `src/cloud-api/knowledge.ts` | Adapter embedding/vector DB đã chọn, dùng bởi `src/core/Knowledge.ts`. |

**Một câu nói có thể tạo nhiều request API:** model chọn tool, tool truy cập dịch
vụ, model đọc kết quả, TTS đọc câu trả lời; tóm tắt ký ức có thể chạy sau đó.
`[ContextBudget]` ghi số lượng/độ dài; `[APIUsage]` ở Responses ghi input/output/cache.
Không suy ra chi phí chỉ từ độ dài câu trả lời hoặc số ký tự.

### 4.2. Provider/plugin

- `src/plugin/types.ts`: hợp đồng ASR/LLM/TTS/vision/image/tools.
- `src/plugin/registry.ts`: đăng ký, tìm và kích hoạt provider.
- `src/plugin/loader.ts`: nạp plugin ngoài.
- `src/plugin/builtin/index.ts`: đăng ký các plugin tích hợp.
- Thứ tự tổng quát: built-in → thư mục `plugins/` → package `whisplay-plugin-*`.
- Plugin đọc cấu hình qua `ctx.env`; không giả định tất cả provider đều dùng
  `process.env` trực tiếp hoặc cùng định dạng API.

## 5. Bộ nhớ và lịch sử USB

### 5.1. Ba loại dữ liệu cần phân biệt

| Loại | Mục đích | Nơi |
|---|---|---|
| Lịch sử nguyên văn | Giữ câu hỏi/trả lời, kể cả nhiều ngày/năm để tra lại | SQLite trên `MEMORY_ARCHIVE_DIR`. |
| Ký ức suy ra | Tóm tắt, sở thích, dự án, thông tin đã thay đổi | Bảng `facts` và trường `conversations.summary` của kho archive. |
| Ngữ cảnh gửi LLM | Những gì model được đọc ở một request | Bản chiếu gần đây + ký ức liên quan trong RAM, có giới hạn. |

Không gửi hết lịch sử lên model không có nghĩa Bot đã xóa lịch sử USB.

### 5.2. Các file quan trọng

| File/hàm | Công việc |
|---|---|
| `src/memory/archive.ts` → `archiveEnabled()` | Kiểm tra cấu hình kho archive. |
| `trackArchiveTurn()` | Ghi câu người dùng trước khi sinh; gom text trả lời streaming, hoàn tất hoặc đánh dấu bị ngắt. |
| `archiveRequest()` | Xếp hàng thao tác, kiểm tra mount, gọi Python bằng stdin/stdout JSON. |
| `flushArchiveTurns()` | Chờ ghi các lượt còn dở khi kết thúc. |
| `python/memory_archive.py` | SQLite, FTS5, tìm kiếm, facts phiên bản, sửa/xóa, migration và recovery. |
| `src/config/local-memory.ts` → `prepareMemoryPrompt()` | Chọn dữ kiện và trích đoạn liên quan đưa vào request. |
| `src/config/personal-facts.ts` | Nhận diện thông tin cá nhân, khách và ý định nhớ lại. |
| `src/memory/analysis.ts` | Tóm tắt và trích facts có bằng chứng; điều phối tác vụ nền và chốt khi tắt. |
| `src/memory/tools.ts` | `searchConversationArchive`, `readArchivedTurn`. |
| `src/memory/routes.ts` | API tìm, đọc, chỉnh sửa và xóa trên web. |
| `web/whisplay-display/memory.html`, `memory.js` | Giao diện quản lý ký ức. |
| `src/utils/chat-history.ts` | Writer snapshot dùng chung; tránh ghi lặp lịch sử lên ổ gốc khi archive bật. |
| `scripts/setup-memory-archive.py` | Thiết lập USB và nhập lịch sử cũ, giữ nguyên bản gốc. |
| `python/local_memory_db.py` | Bộ nhớ SQLite legacy khi không dùng archive USB. |

### 5.3. Lưu ở đâu và lưu thế nào?

Trên Pi này, thư mục archive là:

```text
/media/antiddos/E577-0BE2/whisplay-memory/
  archive.json       # cấu hình kho/mount
  memory.sqlite3    # cơ sở dữ liệu hội thoại, facts và chỉ mục
```

Schema chính gồm `conversations`, `turns`, FTS5 `turn_search`, `facts`,
`blocked_facts`, `imported`, `metadata`. Worker dùng transaction SQLite với
đồng bộ FULL và rollback journal. USB mất/unmount phải báo lỗi, không âm thầm
chuyển bản ghi sang ổ gốc. Tắt nguồn đột ngột vẫn có giới hạn với phần đang
streaming/chưa được ghi; không đồng nhất với shutdown có chờ hoàn tất.

`MEMORY_DIR` **khác** `MEMORY_ARCHIVE_DIR`: OAuth, nhắc việc và thiết lập legacy
vẫn nằm trong vùng riêng trên Pi. Không tự chuyển toàn bộ thư mục credentials lên USB.

### 5.4. Tự nhớ và cập nhật ký ức

- Tự tóm tắt sau khoảng thời gian nhàn rỗi; mặc định cơ chế điều phối dùng khoảng 10 giây.
- Khi Ctrl+C/SIGTERM, shutdown chờ flush/tóm tắt trong thời gian cấu hình,
  mặc định khoảng 45 giây; Ctrl+C lần hai có thể buộc thoát.
- Khởi động lại khôi phục bản ghi đang dở thành interrupted và tiếp tục việc còn chờ.
- Facts có nguồn, bằng chứng, mức tin cậy, bản hiện tại/lịch sử; lời sửa tay có ưu tiên.
- Người khách không được tự biến thành hồ sơ của chủ thiết bị.
- Sửa/xóa nội dung phải làm mất hiệu lực dữ liệu suy ra tương ứng; không để tác vụ AI cũ khôi phục lại.
- **Ngoại lệ riêng tư giữ nguyên:** lượt có kết quả Gmail/Zalo riêng tư thành công
  không được giữ trong kho hội thoại. Công cụ bị từ chối/lỗi không được xóa hội thoại bình thường.

Xem chi tiết: [USB personal memory](usb-personal-memory.md).

## 6. Danh mục chức năng

### 6.1. Hội thoại, giọng nói, màn hình và phần cứng

| Chức năng | Khai báo/điều phối Node | Driver/worker hoặc UI |
|---|---|---|
| Nút nhấn nói chuyện | `src/core/ChatFlow.ts`, `src/core/chat-flow/states.ts` | `python/whisplay.py`, `python/chatbot-ui.py`; nút web trong `app.js`. |
| Wake word “Alo VIRA” | `src/device/wakeword.ts`, `vietnamese-wakeword.ts` | `python/wakeword.py`, engine theo cấu hình. |
| Thu âm, lọc nhiễu, VAD | `src/device/audio.ts`, `denoised-recording.ts`, `sherpa-vad.ts`, `voice-detect.ts` | `python/sherpa_vad_worker.py` và các host ASR tương ứng. |
| Nhận dạng tiếng Việt offline | `src/cloud-api/local/sherpa-onnx-asr.ts` | `python/sherpa_asr_worker.py`. |
| Giọng nói TTS và chia đoạn | `src/core/StreamResponsor.ts`, `tts-chunks.ts`, `src/cloud-api/http/http-tts.ts` | `src/device/audio.ts`; HTTP server TTS từ xa. |
| Tunnel SSH cho TTS | `src/device/tts-tunnel.ts`, đăng ký ở `src/index.ts` | Chỉ quản lý SSH child của Bot; không tự khởi động ứng dụng TTS ở đầu xa. |
| LCD Whisplay, RGB, độ sáng | `src/device/display.ts`, `battery.ts`; điều khiển qua các tool hỗ trợ | `python/chatbot-ui.py`, `whisplay.py`, `pin-convert.ts`. |
| Khuôn mặt 3D / miệng theo TTS | `src/device/speech-visual.ts`, `audio.ts`, luồng chat | `web/whisplay-display/face-avatar.js`; Three.js cục bộ. Đồng bộ năng lượng âm thanh, không phải bộ nhận dạng âm vị chính xác. |
| OLED mắt/biểu cảm/chữ/nhạc | `src/device/oled-display.ts`, `display.ts` | `python/oled_display.py`, `oled_control.py`. |
| Pin, Wi-Fi, VPN trên màn hình | `src/status/{battery,wifi,vpn}-status.ts` | Các lớp thiết bị và `python/status-bar-icon/`. |
| Đo nhiệt độ/áp suất BMP180 | `src/config/environment-tools.ts`, `src/device/environment-sensor.ts`, `web-environment.ts` | `python/bmp180.py`; web `environment.js`. Không đo độ ẩm. |
| Khoảng cách VL53L0X | `src/device/distance-sensor.ts`, `device-tasks.ts` | `python/distance_sensor.py`; giá trị lỗi phải coi là không có phép đo hợp lệ. |
| Thông tin Pi, đĩa/USB, mạng/âm thanh | `src/config/system-tools.ts`, `src/device/system-inspection.ts` | `python/system_inspection.py`, `system_network.py`; các check được cho phép. |
| Camera preview/chụp/nhìn ảnh | `src/config/vision.ts`, `src/core/chat-flow/camera-mode.ts`, `src/device/web-audio-bridge.ts` | `python/camera.py`, adapter vision và `/camera`; camera Pi khác camera trình duyệt. |
| Nhận diện vật thể/vật cản | `src/plugin/builtin/object-detection-tools.ts` | `python/vision_obstacle.py`, adapter camera/vision. |
| Điều khiển hệ thống có xác nhận | `src/config/system-tools.ts`, `src/core/chat-flow/system-confirmation.ts` | `src/device/system-inspection.ts` và các bộ thực thi có giới hạn. |
| Micro/loa/camera trên trình duyệt | `src/device/web-audio-bridge.ts` | `web/whisplay-display/app.js`; phụ thuộc quyền trình duyệt và cấu hình. |

### 6.2. Robot và bản đồ vật lý

| Phần | Vị trí |
|---|---|
| Công cụ model gọi | `src/plugin/builtin/robot-navigation-tools.ts`. |
| Kế hoạch chuyển động | `src/device/robot-motion.ts`, `robot-motion-outcome.ts`. |
| Cầu Node ↔ Python | `src/device/robot-navigation.ts`. |
| Worker UART/cảm biến/map/tránh vật cản | `python/robot_nav.py`, `motion_sequence.py`, `distance_sensor.py`, `vision_obstacle.py`. |
| Bộ nhận Arduino | `arduino/whisplay_robot/whisplay_robot.ino`. |
| Dashboard | `web/whisplay-display/robot-map.html`, `robot-map.js`, `robot-map.css`. |
| Lưu map/keyframe | `data/robot/map.json`, `data/robot/keyframes/`. |

Các tool có `getRobotMotionCapabilities`, `runRobotMotion`, `getRobotMotionStatus`,
`startRobotMapping`, `stopRobot` và nhóm điều hướng đến địa điểm đã lưu.
Heading/góc/khoảng đường có thể được ước tính từ thời gian lệnh, không mặc định
có encoder/IMU. Tránh vật cản kết hợp camera và VL53L0X; cảm biến khoảng cách
là điều kiện dừng an toàn. Motor vật lý phụ thuộc `ROBOT_MOTOR_ENABLED`;
chế độ phát triển nên dùng mô phỏng, không chạy thử chuyển động thật chỉ để đọc code.

**Ba thứ khác nhau:** `robot-map` điều khiển xe thật; `trip-map` lập đường đi cho
người; `simulation` minh họa thuật toán/toán học trên trình duyệt.

### 6.3. Web, công việc và ứng dụng

| Chức năng | Điểm vào/công cụ | Code thực thi và tài liệu |
|---|---|---|
| Tìm web/tin tức | `src/config/web-search.ts` → `web_search` | Provider OpenAI đã chọn trên Pi; `fetch_webpage` là bộ đọc trang riêng. |
| Đọc website, thông báo, file đính kèm/OCR | `src/config/website-reader-tools.ts` | `python/web_reader.py`; [website reader](website-reader.md). |
| Gmail đọc/gửi/bản nháp | `src/cloud-api/gmail-read.ts`, `gmail-send.ts`, `gmail-intent.ts` | `scripts/authorize-gmail.cjs`; [Pub/Sub](gmail-pubsub.md). Gửi thư vẫn theo cơ chế xác nhận. |
| Thông báo Gmail bật/tắt | `src/config/gmail-notification-tools.ts` | `gmail-notifications.ts`, `gmail-pubsub.ts`, `gmail-notification-settings.ts`; `notification-settings.js`. |
| Zalo tìm người/nhóm, soạn, gửi, sửa | `src/config/zalo-tools.ts`, `src/cloud-api/zalo-analysis.ts` | `remote/zalo-agent/`, `scripts/setup-zalo-pc.cjs`; [Zalo](zalo-web.md). |
| Máy tính Windows từ xa | `src/config/remote-pc-tools.ts`, `src/device/remote-pc.ts` | [Remote PC](remote-pc.md), cấu hình agent/khóa trong vùng riêng. |
| Đọc/ghi/sửa/xóa file máy từ xa | `src/config/remote-file-tools.ts` | `src/device/remote-file-content.ts`, `src/cloud-api/remote-file-analysis.ts`, `python/extract_remote_file.py`. |
| Terminal/hành động sâu | `src/config/system-tools.ts`, `harness-command.ts`, `hardness-command.ts` | [System control](system-control.md), các bước duyệt riêng. Không coi code LLM sinh là quyền tự duyệt. |
| Nhắc việc/giờ hẹn | `src/config/reminder-tools.ts`, `reminders.ts` | `ReminderStore`, `startReminders()` và dữ liệu nhắc việc trong `MEMORY_DIR`. |
| Theo dõi điều kiện/tác vụ nền | `src/config/device-features.ts`, `src/core/device-tasks.ts` | `src/core/chat-flow/device-task-event.ts`; [device tasks](device-tasks.md). |
| Nhạc cục bộ | `src/plugin/builtin/music-tools.ts` | `src/device/music-player.ts`, `music-lyrics.ts`, `music-ducker.ts`. |
| Nhạc qua API | `src/plugin/builtin/api-music-tools.ts` | `src/cloud-api/music-api.ts`, cùng music player. |
| Tạo ảnh/hiện lại ảnh | `src/config/image-generation.ts` | `src/plugin/builtin/image-generation.ts` và adapter tạo ảnh. |
| Tài liệu, biểu đồ, thời khóa biểu, Word | `src/config/document-tools.ts` | `src/documents/`, `python/render_document.py`; [documents](documents.md). |
| Xuất Google Docs | `exportGoogleDocument` trong `document-tools.ts` | `google-documents.ts`, `scripts/authorize-documents.cjs`; quyền riêng, không tự dùng quyền Gmail. |
| Hỏi tài liệu RAG | `src/core/Knowledge.ts`, `src/cloud-api/knowledge.ts` | `src/index-knowledge.ts`, adapter embedding/vector DB; không phải kho lịch sử USB. |
| Bộ nhớ legacy/MemPalace | `src/config/local-memory.ts`, `mempalace.ts` | Bổ trợ/tùy chọn; không đồng nhất với toàn bộ kho archive USB. |
| Cầu nối IM ngoài | `src/device/im-bridge.ts`, `src/cloud-api/whisplay-im/whisplay-im.ts` | Inbox/approval của hệ thống IM theo cấu hình. |

Camera trực tiếp dùng MJPEG và tách luồng nhận diện khỏi hình xem trước; xem
[camera streaming](camera-streaming.md) để cấu hình FPS và tra luồng mới.

### 6.4. Game camera bàn tay

- Khai báo: `src/config/hand-games-tools.ts` → `handArcade`.
- Worker lifecycle: `src/device/hand-games.ts`.
- Proxy web được giới hạn đường dẫn: `src/device/hand-games-routes.ts`.
- Giao diện nổi: `web/whisplay-display/hand-games-panel.js`.
- Engine/camera/gesture/render: `hand-games/engine.py`, `tracking.py`, `adapters.py`,
  `render.py`, `app.py`, `web.py`, `web.html`.
- Có bắt sao, đập gạch, né thiên thạch, bóp bong bóng, vẽ trên không và oẳn tù tì.
- Vẽ có giấy, nhấc/hạ bút, màu/độ rộng, tẩy, undo, clear; mất tracking phải ngắt nét.
- Camera được xử lý cục bộ cho game, không tự gửi khung hình cho API AI.
- Runtime/model/điểm có thể nằm ở USB `whisplay-hand-games/`; xem `hand-games/README.md`
  và cấu hình local được ignore. Không tải model vào Git.

### 6.5. Bản đồ đường đi và mô phỏng động

| | Lộ trình xe máy | Mô phỏng nguyên lý/thuật toán |
|---|---|---|
| Tool | `travelMap` | `animatedSimulation` |
| Khai báo | `src/config/travel-tools.ts` | `src/config/simulation-tools.ts` |
| Nghiệp vụ | `src/maps/travel.ts` | `src/simulations/service.ts` |
| API web | `src/maps/routes.ts` | `src/simulations/routes.ts` |
| API ngoài | Photon tìm tên; Valhalla tìm đường | `src/cloud-api/simulation-generation.ts` gọi OpenAI sinh mã. |
| Giao diện | `trip-map.html/js/css`, `travel-map-panel.js` | `simulation.html/js/css`, `simulation-panel.js`, `simulation-runtime.js`. |
| Hiển thị | Leaflet + OpenStreetMap | Canvas 2D trong worker của iframe sandbox. |
| Dữ liệu phiên | Giới hạn RAM, lộ trình hết hạn sau khoảng 30 phút | Tối đa 12 mô phỏng RAM, truy cập trong 1 giờ; restart cần tạo lại. |
| Điều cần phân biệt | Tiền xăng ước tính giữa các tuyến nhận được, phí khác chưa biết | Hình minh họa do AI sinh, không phải phép đo hay lệnh phần cứng. |

Thu gọn mô phỏng làm dừng hoạt ảnh; mở lại giữ trạng thái tạm dừng; đóng/Escape
hủy iframe/worker. Watchdog chặn frame tính quá lâu. Mã mô phỏng không được eval
trên Node/Python. Xem [travel map](travel-map.md), [animated simulations](animated-simulations.md).

### 6.6. Tính năng AI tự viết khác gì mô phỏng?

`src/config/generated-feature-tools.ts` cho Bot phát triển tính năng bằng JavaScript.
`src/cloud-api/feature-generation.ts` sinh code/tests; `src/features/service.ts`
kiểm tra bằng fixture, lưu phiên bản rồi chạy qua `sandbox.ts` / `sandbox-worker.ts`
bằng QuickJS WebAssembly. `src/features/types.ts` định nghĩa các quyền/API được phép.

Đây là tính năng tính toán/quy trình dựa trên API đã cấp, có job, timeout, kết quả
và hủy tác vụ. Nó không phải quyền chạy Node/shell tùy ý, không tự có quyền motor.
Code được lưu dưới `GENERATED_FEATURES_DIR` (mặc định `data/features`).
Mô phỏng web chỉ vẽ/tính trong browser worker, không dùng QuickJS để chạy phần cứng.
Xem [generated features](generated-features.md).

## 7. Web, giao diện và các cổng

### 7.1. File giao diện

| File trong `web/whisplay-display/` | Mục đích |
|---|---|
| `index.html` | Các vùng giao diện và DOM ID mà JavaScript đang dùng. |
| `app.js` | WebSocket, trạng thái, gửi tin nhắn, micro/loa/camera trình duyệt và render text/link nguồn. |
| `styles.css`, `workspace.css` | CSS cơ sở và giao diện xám than hiện tại. |
| `workspace-ui.js` | Điều hướng, kết nối, ngày và gợi ý chỉ điền bản nháp, không tự gửi. |
| `face-avatar.js` | Khuôn mặt Three.js, biểu cảm theo trạng thái, miệng theo TTS, đổi face/chat. |
| `face-composer.js` | Ô nhắn nhỏ, đồng bộ bản nháp với ô nhập chính. |
| `chat-history.js` | Hiển thị lịch sử USB, tải tin cũ và cập nhật streaming. |
| `documents-panel.js` | Mở preview tài liệu trong modal lớn. |
| `memory.html`, `memory.js` | Tìm, xem, sửa/xóa ký ức và hội thoại. |
| `notification-settings.js` | Công tắc thông báo Gmail. |
| `camera-panel.js` | Cửa sổ camera trực tiếp, hiện cả ở chế độ mặt 3D và chat. |
| `hand-games-panel.js` | Game nổi kèm camera bàn tay. |
| `travel-map-panel.js`, `trip-map.*` | Cửa sổ lộ trình. |
| `simulation-panel.js`, `simulation.*`, `simulation-runtime.js` | Cửa sổ mô phỏng và worker cách ly. |
| `robot-map.*` | Dashboard xe/map vật lý. |
| `vendor/` | Three.js, Leaflet và license đã giữ cục bộ. |

`src/device/web-display.ts` là HTTP/WebSocket server Koa. Các router được gắn
sau lớp xác thực. `src/device/web-auth.ts` quản lý Basic/session và kiểm tra
WebSocket. API riêng tư cần giữ cơ chế password/localhost, Origin và allowlist
đang có; không mở tự do chỉ để “cho web gọi được”.

DOM ID cần giữ ổn định khi sửa CSS/HTML vì `app.js` và các panel truy cập chúng.
Đổi biểu cảm, gửi công cụ mở bản đồ/mô phỏng/tài liệu là các thông điệp/event khác
nhau; thêm modal chỉ trong HTML chưa làm Bot biết mở nó.

### 7.2. Cổng mặc định hoặc cổng đang dùng trong kiến trúc

| Cổng | Dùng cho | Ghi chú |
|---|---|---|
| 17880 | Web Bot, API và WebSocket `/ws` | `WHISPLAY_WEB_PORT`; kiểm tra process trước khi mở thêm. |
| 12345 | Node ↔ Python LCD renderer | JSON theo dòng; daemon ngoài có cơ chế IPC riêng. |
| 17860 → 7860 | SSH forward TTS local → dịch vụ TTS đầu xa | HTTP POST theo `TTS_LINK`; không trùng cổng web. |
| 17890 | Hand Arcade worker | Mặc định localhost, web Bot proxy các đường dẫn cho phép. |
| 8765 | Callback cấp quyền Gmail | `GMAIL_OAUTH_PORT`; chỉ tồn tại khi script cấp quyền chạy. |
| 18888 | IM bridge | Mặc định của `WHISPLAY_IM_BRIDGE_PORT`; tùy cấu hình. |

`127.0.0.1` luôn là chính thiết bị mở kết nối. Nếu trình duyệt ở laptop còn
callback Gmail chạy trên Pi, cần SSH forward cổng callback về Pi. Không đổi OAuth
callback tùy tiện sang IP LAN rồi mặc định Google sẽ chấp nhận.

## 8. Thêm chức năng mới

### 8.1. Chọn đúng tầng trước

| Muốn thêm gì? | Nơi bắt đầu |
|---|---|
| Hàm mà LLM chọn gọi | Tạo file tool trong `src/config/`, đăng ký tại `llm-tools.ts`. |
| Provider LLM/ASR/TTS | `src/cloud-api/<provider>/` và hệ thống plugin tương ứng. |
| Thiết bị/cảm biến mới | Driver/worker trong `python/`, client trong `src/device/`, sau đó mới bọc tool. |
| Một nguyên lý động trên web | `animatedSimulation`; chỉ sửa engine nếu cần khả năng chung mới. |
| Tác vụ tính toán tùy biến | Runtime generated feature nếu API hiện có đủ, không mở quyền host tùy ý. |
| API/trang web mới | Router riêng, đăng ký trong `web-display.ts`, UI trong `web/whisplay-display/`. |
| Nguồn/điều kiện nền mới | Đăng ký source/feature với `deviceTasks` trong `device-features.ts`. |
| Plugin độc lập | `whisplay plugin create`, theo hợp đồng trong `src/plugin/types.ts`. |

### 8.2. Ví dụ một công cụ thuần tính toán

Tạo `src/config/unit-tools.ts` (đây là **ví dụ hướng dẫn**, chưa được đăng ký):

```typescript
import { LLMTool, ToolReturnTag } from "../type";

export function addUnitTools(tools: LLMTool[]): void {
  tools.push({
    type: "function",
    function: {
      name: "convertTemperature",
      description: "Đổi nhiệt độ người dùng cung cấp từ Celsius sang Fahrenheit. Không đọc cảm biến.",
      parameters: {
        type: "object",
        properties: {
          celsius: { type: "number", description: "Nhiệt độ Celsius cần đổi" },
        },
        required: ["celsius"],
      },
    },
    func: async (params: any) => {
      if (typeof params?.celsius !== "number" || !Number.isFinite(params.celsius)) {
        return `${ToolReturnTag.Error}Cần một số Celsius hợp lệ.`;
      }
      return `${ToolReturnTag.Success}${JSON.stringify({
        celsius: params.celsius,
        fahrenheit: params.celsius * 9 / 5 + 32,
      })}`;
    },
  });
}
```

Sau đó trong `src/config/llm-tools.ts`:

```typescript
import { addUnitTools } from "./unit-tools";
// ... sau khi đã tạo pluginTools:
addUnitTools(pluginTools);
```

Để được nạp trực tiếp theo chủ đề, bổ sung nhóm tương ứng trong
`src/config/relevant-tools.ts` và mô tả nhóm trong `discoverBotTools`. Nếu chưa
làm, tool vẫn phải được truy cập qua nhóm `extensions`; nên có test chứng minh.
Không tạo nhánh `if userText === "một câu mẫu"` để giả vờ có khả năng tổng quát.

### 8.3. Checklist để Bot gọi được và gọi đúng

1. Hàm thực thi có thật; import/export đúng.
2. Có `LLMTool` với tên duy nhất, schema đủ rõ, mô tả đúng giới hạn.
3. Hàm `add…Tools()` được gọi trong danh mục hoặc provider plugin được đăng ký/kích hoạt.
4. Không bị biến môi trường tắt; driver/API bắt buộc thực sự sẵn sàng.
5. Có trong nhóm công cụ được nạp hoặc có đường khám phá `extensions`.
6. Quyền/lượt còn hiệu lực được kiểm tra trong code nếu có tác động hoặc dữ liệu riêng tư.
7. Schema tham số được kiểm tra lại ở `func`; không tin model luôn gửi JSON đúng.
8. Kết quả báo trạng thái thật; việc xếp hàng không được báo như đã hoàn thành.
9. Không kéo mail/file/kết quả riêng tư vào archive hoặc prompt chung trái quy tắc hiện có.
10. Có test API giả trước; với thiết bị thật chỉ chạy khi đã được yêu cầu và đủ điều kiện.
11. Build và nạp lại bản mới. Trang web cũng cần tải lại nếu đổi JavaScript giao diện.
12. Cập nhật tài liệu kiến trúc/chuyên đề và biến môi trường mẫu nếu thêm cấu hình.

### 8.4. Nếu tính năng cần hiển thị lên web

```text
Model chọn tool
 → tool tạo dữ liệu/job/artifact
 → backend xác nhận và phát event WebSocket
 → app.js nhận, phát CustomEvent thích hợp
 → panel mở/đổi giao diện
 → trang/iframe lấy dữ liệu qua API đã xác thực
```

Xem mẫu thực tế `onSimulation` → message `simulation` → `vira-simulation` →
`simulation-panel.js`. Với lộ trình có `onTravelMap`/`travel_map`/`vira-travel-map`.
Các tác vụ bị hủy cần kiểm tra trước khi mở cửa sổ, không để câu trả lời cũ bật lên.

## 9. Chạy, kiểm tra và tìm lỗi

### 9.1. Các lệnh đọc/build/chạy cơ bản

```bash
# Đang ở thư mục repository
npm run build
bash run_chatbot.sh

# Kiểm tra kiểu mà không xóa/ghi lại dist
./node_modules/.bin/tsc --noEmit

# Tìm một tool được khai báo/gọi ở đâu
rg -n 'animatedSimulation|addSimulationTools' src
rg -n 'responses.create|chat.completions.create' src/cloud-api src/memory
```

`npm run build` có bước tạo lại `dist`; chuẩn bị bản build trước khi chạy Bot.
Không khởi động thêm một phiên khi cổng web đang có Bot sở hữu. Nếu dùng daemon,
service hoặc supervisor, quản lý đúng cơ chế đã chạy thay vì bật thêm worker tay.

### 9.2. Test theo nhóm

| Phần thay đổi | Kiểm tra tiêu biểu |
|---|---|
| Chọn công cụ/ngữ cảnh | `test/relevant-context.cjs`, `test/tool-discovery.cjs`, `test/openai-response-turn.cjs`. |
| Bộ nhớ USB | `test/memory-archive.cjs`, `test/memory-finalization.cjs`, `test/test_memory_archive.py`. |
| Gmail | `test/gmail-read.cjs`, `test/gmail-send.cjs`, `test/gmail-intent.cjs`, các test notification/PubSub. |
| Zalo | `test/zalo-context.cjs`, `test/zalo-tools.cjs`, `test/zalo-privacy.cjs`. |
| Âm thanh/TTS | `test/tts-tunnel.cjs`, `test/http-tts.cjs`, `test/stream-responsor.cjs`, `test/speech-visual.cjs`. |
| Web UI | `test/workspace-ui.cjs`, `test/face-composer.cjs`, `test/chat-history-panel.cjs`. |
| Lộ trình | `test/travel-map.cjs`, `test/travel-map-panel.cjs`. |
| Mô phỏng động | `test/simulations.cjs`. |
| Tài liệu | `test/documents.cjs`, `test/document-tools.cjs`, `test/document-routes.cjs`. |
| AI tự tạo tính năng | `test/generated-features.cjs`, `test/generated-feature-tools.cjs`, các test privacy/cleanup. |
| Arcade | `test/hand-games.cjs`, `test/hand-games-panel.cjs`, `hand-games/tests/`. |
| Robot/cảm biến | `test/robot-motion-intent.cjs`, `test/robot-motion-outcome.cjs`, các `test/test_robot_*.py`, `test/test_shared_distance.py`. |
| Supervisor | `test/chatbot-supervisor.cjs`. |

Ví dụ kiểm tra với dữ liệu tạm:

```bash
MEMORY_ARCHIVE_DIR= node --test test/relevant-context.cjs test/tool-discovery.cjs
python3 -m unittest discover -s test -p test_memory_archive.py -v
TMPDIR=/dev/shm MEMORY_ARCHIVE_DIR= node --test test/simulations.cjs
```

Không dùng kho USB thật hoặc email/người nhận thật cho test fixture. Các test phần
cứng có thể có tác động thật; đọc file test trước khi chạy. `npm test` trong repo
có thể chỉ là placeholder, không thay thế các bài kiểm tra chuyên đề.

### 9.3. Triệu chứng → nơi cần kiểm tra

| Triệu chứng | Xem trước |
|---|---|
| Bot nói không có chức năng đã viết | Registration trong `llm-tools.ts`, nhóm `relevant-tools.ts`, biến enable, metadata gửi model. |
| Tool có nhưng không chạy | `llmFuncMap`, schema JSON, guard người dùng/lượt, lỗi driver/API và kết quả tool. |
| Token đầu vào cao | `[ContextBudget]`, `[APIUsage]`, công cụ chọn nhầm nhóm, kết quả lớn của lượt hiện tại, tóm tắt nền. |
| Tắt bật lại không nhớ | `MEMORY_ENABLED`, `MEMORY_ARCHIVE_DIR`, mount USB, `archive.json`, lỗi SQLite, flush/shutdown. |
| Không tìm thấy chuyện cũ | Tool archive, từ khóa/ngày, speaker và quyền; phân biệt ngữ cảnh request bị rút gọn với dữ liệu đã mất. |
| Gmail báo hết quyền | Làm mới token tại `gmail-read.ts`; script `authorize-gmail.cjs`; không công khai token. |
| Gmail callback 127.0.0.1 bị từ chối | Script còn chạy? Đúng thiết bị/cổng? Có SSH forward nếu dùng trình duyệt máy khác? |
| Không có tiếng TTS | `TTS_LINK`, tunnel, cổng local/remote, HTTP WAV, ALSA, `audio.ts`. |
| Có âm thanh nhưng miệng không động | `speech-visual.ts`, event WebSocket, `face-avatar.js`, nguồn audio browser/Pi. |
| Trang web vẫn giao diện cũ | Tải lại trang, revision asset và server đang chạy từ đúng checkout. |
| Tạo mô phỏng rồi không mở | Tool trả lỗi/hủy? WebSocket có kết nối? `simulation-panel.js` đã tải? API/sandbox có lỗi? |
| Mô phỏng kẹt hoặc đen | Lỗi JS AI sinh, OffscreenCanvas/worker/CSP, watchdog; không thử eval mã đó trên Node để lách lỗi. |
| Robot không chạy/đang dừng | Enable/simulation, UART, obstacle distance hợp lệ, trạng thái job; không bỏ chặn an toàn để sửa triệu chứng. |
| Chạm địa chỉ I2C nhưng chưa đọc được dữ liệu | Driver/init/số đo và lỗi bus; địa chỉ phản hồi chưa chứng minh cảm biến hoạt động đầy đủ. |

## 10. Phụ lục công cụ khai báo trong code

Bảng sau được trích tĩnh từ các khai báo schema/helper `add(...)` trong source.
Nó là danh mục để tìm code, **không phải danh sách công cụ chắc chắn đang bật**.
Một số tên được dựng động hoặc đến từ plugin ngoài có thể không xuất hiện;
nguồn quyết định lúc chạy vẫn là registry và `llmTools`.

| Công cụ | File khai báo |
|---|---|
| `readGmail` | [src/cloud-api/gmail-read.ts](../src/cloud-api/gmail-read.ts) |
| `controlDeviceFeature` | [src/config/device-features.ts](../src/config/device-features.ts) |
| `controlOled` | [src/config/device-features.ts](../src/config/device-features.ts) |
| `createDeviceTask` | [src/config/device-features.ts](../src/config/device-features.ts) |
| `getDeviceFeatures` | [src/config/device-features.ts](../src/config/device-features.ts) |
| `listDeviceTasks` | [src/config/device-features.ts](../src/config/device-features.ts) |
| `stopDeviceTask` | [src/config/device-features.ts](../src/config/device-features.ts) |
| `createDocument` | [src/config/document-tools.ts](../src/config/document-tools.ts) |
| `exportGoogleDocument` | [src/config/document-tools.ts](../src/config/document-tools.ts) |
| `getDocument` | [src/config/document-tools.ts](../src/config/document-tools.ts) |
| `readEnvironment` | [src/config/environment-tools.ts](../src/config/environment-tools.ts) |
| `developGeneratedFeature` | [src/config/generated-feature-tools.ts](../src/config/generated-feature-tools.ts) |
| `getGeneratedFeatureCapabilities` | [src/config/generated-feature-tools.ts](../src/config/generated-feature-tools.ts) |
| `getGeneratedFeatureJob` | [src/config/generated-feature-tools.ts](../src/config/generated-feature-tools.ts) |
| `manageGeneratedFeature` | [src/config/generated-feature-tools.ts](../src/config/generated-feature-tools.ts) |
| `runGeneratedFeature` | [src/config/generated-feature-tools.ts](../src/config/generated-feature-tools.ts) |
| `stopGeneratedFeature` | [src/config/generated-feature-tools.ts](../src/config/generated-feature-tools.ts) |
| `setGmailNotifications` | [src/config/gmail-notification-tools.ts](../src/config/gmail-notification-tools.ts) |
| `handArcade` | [src/config/hand-games-tools.ts](../src/config/hand-games-tools.ts) |
| `checkCommand` | [src/config/harness-command.ts](../src/config/harness-command.ts) |
| `listSkills` | [src/config/harness-command.ts](../src/config/harness-command.ts) |
| `readSkill` | [src/config/harness-command.ts](../src/config/harness-command.ts) |
| `runCommand` | [src/config/harness-command.ts](../src/config/harness-command.ts) |
| `stopCommand` | [src/config/harness-command.ts](../src/config/harness-command.ts) |
| `generateImage` | [src/config/image-generation.ts](../src/config/image-generation.ts) |
| `showPreviouslyGeneratedImage` | [src/config/image-generation.ts](../src/config/image-generation.ts) |
| `endConversation` | [src/config/llm-tools.ts](../src/config/llm-tools.ts) |
| `searchLocalMemory` | [src/config/local-memory.ts](../src/config/local-memory.ts) |
| `storeLocalMemory` | [src/config/local-memory.ts](../src/config/local-memory.ts) |
| `mempalaceSearch` | [src/config/mempalace.ts](../src/config/mempalace.ts) |
| `mempalaceStatus` | [src/config/mempalace.ts](../src/config/mempalace.ts) |
| `mempalaceStore` | [src/config/mempalace.ts](../src/config/mempalace.ts) |
| `mempalaceWakeUp` | [src/config/mempalace.ts](../src/config/mempalace.ts) |
| `discoverBotTools` | [src/config/relevant-tools.ts](../src/config/relevant-tools.ts) |
| `cancelReminder` | [src/config/reminder-tools.ts](../src/config/reminder-tools.ts) |
| `createReminder` | [src/config/reminder-tools.ts](../src/config/reminder-tools.ts) |
| `listReminders` | [src/config/reminder-tools.ts](../src/config/reminder-tools.ts) |
| `deleteRemoteFile` | [src/config/remote-file-tools.ts](../src/config/remote-file-tools.ts) |
| `editRemoteFile` | [src/config/remote-file-tools.ts](../src/config/remote-file-tools.ts) |
| `readRemoteFile` | [src/config/remote-file-tools.ts](../src/config/remote-file-tools.ts) |
| `requestRemoteTerminal` | [src/config/remote-file-tools.ts](../src/config/remote-file-tools.ts) |
| `writeRemoteFile` | [src/config/remote-file-tools.ts](../src/config/remote-file-tools.ts) |
| `getRemotePCJob` | [src/config/remote-pc-tools.ts](../src/config/remote-pc-tools.ts) |
| `readRemotePC` | [src/config/remote-pc-tools.ts](../src/config/remote-pc-tools.ts) |
| `requestRemotePCAction` | [src/config/remote-pc-tools.ts](../src/config/remote-pc-tools.ts) |
| `animatedSimulation` | [src/config/simulation-tools.ts](../src/config/simulation-tools.ts) |
| `getSystemCapabilities` | [src/config/system-tools.ts](../src/config/system-tools.ts) |
| `requestLocalSystemCommand` | [src/config/system-tools.ts](../src/config/system-tools.ts) |
| `requestSystemAction` | [src/config/system-tools.ts](../src/config/system-tools.ts) |
| `runSystemCheck` | [src/config/system-tools.ts](../src/config/system-tools.ts) |
| `travelMap` | [src/config/travel-tools.ts](../src/config/travel-tools.ts) |
| `describeImage` | [src/config/vision.ts](../src/config/vision.ts) |
| `showCapturedImage` | [src/config/vision.ts](../src/config/vision.ts) |
| `fetch_webpage` | [src/config/web-search.ts](../src/config/web-search.ts) |
| `web_search` | [src/config/web-search.ts](../src/config/web-search.ts) |
| `webImageSearch` | [src/config/web-search.ts](../src/config/web-search.ts) |
| `webSearch` | [src/config/web-search.ts](../src/config/web-search.ts) |
| `read_web_document` | [src/config/website-reader-tools.ts](../src/config/website-reader-tools.ts) |
| `read_website` | [src/config/website-reader-tools.ts](../src/config/website-reader-tools.ts) |
| `findZaloUserByPhone` | [src/config/zalo-tools.ts](../src/config/zalo-tools.ts) |
| `getZaloJob` | [src/config/zalo-tools.ts](../src/config/zalo-tools.ts) |
| `getZaloProfile` | [src/config/zalo-tools.ts](../src/config/zalo-tools.ts) |
| `listUnreadZalo` | [src/config/zalo-tools.ts](../src/config/zalo-tools.ts) |
| `prepareZaloMessage` | [src/config/zalo-tools.ts](../src/config/zalo-tools.ts) |
| `readZaloConversation` | [src/config/zalo-tools.ts](../src/config/zalo-tools.ts) |
| `searchZaloContacts` | [src/config/zalo-tools.ts](../src/config/zalo-tools.ts) |
| `sendZaloMessage` | [src/config/zalo-tools.ts](../src/config/zalo-tools.ts) |
| `readArchivedTurn` | [src/memory/tools.ts](../src/memory/tools.ts) |
| `searchConversationArchive` | [src/memory/tools.ts](../src/memory/tools.ts) |
| `playApiMusic` | [src/plugin/builtin/api-music-tools.ts](../src/plugin/builtin/api-music-tools.ts) |
| `stopApiMusic` | [src/plugin/builtin/api-music-tools.ts](../src/plugin/builtin/api-music-tools.ts) |
| `decreaseVolume` | [src/plugin/builtin/llm-tools.ts](../src/plugin/builtin/llm-tools.ts) |
| `increaseVolume` | [src/plugin/builtin/llm-tools.ts](../src/plugin/builtin/llm-tools.ts) |
| `setVolume` | [src/plugin/builtin/llm-tools.ts](../src/plugin/builtin/llm-tools.ts) |
| `playMusic` | [src/plugin/builtin/music-tools.ts](../src/plugin/builtin/music-tools.ts) |
| `playMusicRandom` | [src/plugin/builtin/music-tools.ts](../src/plugin/builtin/music-tools.ts) |
| `detectObjectsWithCamera` | [src/plugin/builtin/object-detection-tools.ts](../src/plugin/builtin/object-detection-tools.ts) |
| `getRobotMotionCapabilities` | [src/plugin/builtin/robot-navigation-tools.ts](../src/plugin/builtin/robot-navigation-tools.ts) |
| `getRobotMotionStatus` | [src/plugin/builtin/robot-navigation-tools.ts](../src/plugin/builtin/robot-navigation-tools.ts) |
| `goToRobotLocation` | [src/plugin/builtin/robot-navigation-tools.ts](../src/plugin/builtin/robot-navigation-tools.ts) |
| `listRobotLocations` | [src/plugin/builtin/robot-navigation-tools.ts](../src/plugin/builtin/robot-navigation-tools.ts) |
| `runRobotMotion` | [src/plugin/builtin/robot-navigation-tools.ts](../src/plugin/builtin/robot-navigation-tools.ts) |
| `saveRobotLocation` | [src/plugin/builtin/robot-navigation-tools.ts](../src/plugin/builtin/robot-navigation-tools.ts) |
| `startRobotMapping` | [src/plugin/builtin/robot-navigation-tools.ts](../src/plugin/builtin/robot-navigation-tools.ts) |
| `stopRobot` | [src/plugin/builtin/robot-navigation-tools.ts](../src/plugin/builtin/robot-navigation-tools.ts) |
| `playRockPaperScissors` | [src/plugin/builtin/rps-tools.ts](../src/plugin/builtin/rps-tools.ts) |

Danh mục này có 86 mục tên/file tại thời điểm viết. Khi thêm hoặc đổi công cụ,
cập nhật tài liệu này cùng schema, router, prompt liên quan và kiểm tra.
