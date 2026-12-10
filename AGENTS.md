# Whisplay AI Chatbot - Agent Documentation

> **Note:** This file is intended for AI coding agents. Please keep it updated when making architectural changes.

## Project Overview

Whisplay AI Chatbot is a pocket-sized AI chatbot device built for Raspberry Pi Zero 2W / Pi 5. It features voice interaction (press button, speak, get spoken responses), an LCD display with emoji/status visualization, RGB LED indicators, and extensible AI backend support.

**Key Capabilities:**
- Multi-provider ASR (Automatic Speech Recognition): Tencent, Volcengine, OpenAI, Gemini, Whisper, Vosk, local models
- Multi-provider LLM: OpenAI, Gemini, Claude, Ollama, Qwen, Volcengine Doubao, and more
- Multi-provider TTS: Google, Volcengine, Piper, espeak-ng, local models
- Image generation and vision understanding
- RAG (Retrieval-Augmented Generation) with Qdrant vector database
- Wake word detection for hands-free operation
- Plugin system for third-party extensions
- Web-based display simulation for development

## Technology Stack

### Core Technologies
| Component | Technology |
|-----------|------------|
| Main Runtime | Node.js 20 + TypeScript |
| Hardware Interface | Python 3 + RPi.GPIO / gpiod |
| UI Rendering | Python Pillow (PIL) + socket communication |
| Package Manager | yarn (preferred) or npm |
| Build Tool | TypeScript Compiler (tsc) |

### Key Dependencies
- **Web Framework**: Koa.js (HTTP server)
- **WebSocket**: ws (real-time communication)
- **AI SDKs**: @anthropic-ai/sdk, openai, @google/genai
- **Vector DB**: @qdrant/js-client-rest
- **Hardware**: spidev, onnxruntime-node
- **Audio**: get-audio-duration, mp3-duration

### Hardware Requirements
- Raspberry Pi Zero 2W or Pi 5 (8GB RAM recommended for offline)
- PiSugar Whisplay HAT (LCD 240x280, speaker, microphone, RGB LED, button)
- PiSugar 3 battery (1200mAh or 5000mAh for Pi 5)
- WM8960 audio codec

## Project Structure

```
whisplay-ai-chatbot/
├── src/                          # Main TypeScript source code
│   ├── index.ts                  # Application entry point
│   ├── index-knowledge.ts        # Knowledge base indexing tool
│   ├── configure-env.ts          # Interactive .env configuration tool
│   ├── upgrade-env.ts            # Environment upgrade tool
│   ├── cloud-api/                # AI service providers
│   │   ├── interface.ts          # Common provider interfaces
│   │   ├── server.ts             # Provider factory/dispatcher
│   │   ├── proxy-fetch.ts        # Proxy-aware fetch wrapper
│   │   ├── type.d.ts             # Shared type definitions
│   │   ├── openai/               # OpenAI ASR/LLM/TTS/Vision
│   │   ├── gemini/               # Google Gemini services
│   │   ├── volcengine/           # ByteDance VolcEngine
│   │   ├── tencent/              # Tencent Cloud
│   │   ├── local/                # Local/offline providers
│   │   │   ├── ollama-*.ts       # Ollama integration
│   │   │   ├── whisper-*.ts      # Whisper ASR variants
│   │   │   ├── piper-*.ts        # Piper TTS
│   │   │   └── llm8850*.ts       # LLM8850 accelerator
│   │   └── ...
│   ├── core/                     # Core business logic
│   │   ├── ChatFlow.ts           # Main chat flow controller
│   │   ├── StreamResponsor.ts    # Streaming response handler
│   │   ├── Knowledge.ts          # RAG knowledge management
│   │   └── chat-flow/            # State machine for chat flow
│   ├── device/                   # Hardware abstraction
│   │   ├── display.ts            # LCD display controller
│   │   ├── audio.ts              # Audio playback/recording
│   │   ├── battery.ts            # Battery monitoring
│   │   ├── wakeword.ts           # Wake word detection
│   │   ├── web-display.ts        # Web-based display sim
│   │   └── ...
│   ├── plugin/                   # Plugin system
│   │   ├── types.ts              # Plugin interface definitions
│   │   ├── registry.ts           # Plugin registry
│   │   ├── loader.ts             # External plugin loader
│   │   └── builtin*.ts           # Built-in provider plugins
│   ├── config/                   # Configuration modules
│   │   ├── llm-config.ts         # LLM configuration
│   │   ├── llm-tools.ts          # Tool definitions
│   │   └── custom-tools/         # Custom tool templates
│   ├── utils/                    # Utility functions
│   └── type/                     # Global TypeScript types
├── python/                       # Python hardware interface
│   ├── whisplay.py               # Hardware board abstraction (GPIO, SPI, LCD)
│   ├── chatbot-ui.py             # UI rendering server (socket-based)
│   ├── camera.py                 # Camera module integration
│   ├── whisplay_client.py        # External Whisplay daemon detection/adaptation
│   ├── wakeword.py               # Wake word detection host
│   ├── utils.py                  # Python utilities
│   ├── speech-service/           # Speech recognition hosts
│   ├── status-bar-icon/          # UI icon renderers
│   └── test/                     # Hardware test scripts
├── cli/                          # Bash CLI implementation
│   ├── commands.sh               # Main command dispatcher
│   ├── plugin.sh                 # Plugin management
│   ├── plugin-create.sh          # Plugin scaffolding
│   └── service.sh                # systemd service management
├── bin/whisplay                  # CLI entry point (bash)
├── docker/                       # Docker compose for local services
│   ├── docker-compose.yml        # Ollama, faster-whisper, piper
│   ├── faster-whisper-http/      # Faster Whisper HTTP server
│   └── piper-http/               # Piper TTS HTTP server
├── packaging/pi-gen/basic/       # GitHub Actions Raspberry Pi OS basic image customization
├── wiki/                         # Documentation (GitHub wiki)
├── data/                         # Runtime data (recordings, images, knowledge)
└── patches/                      # patch-package patches
```

## Build and Development Commands

### Initial Setup
```bash
# Install all dependencies (Node.js, Python, fonts)
bash install_dependencies.sh

# Create environment file
cp .env.template .env
# Edit .env with your API keys and configuration
```

### Build Commands
```bash
# Build TypeScript (compiles src/ to dist/)
npm run build
# or
yarn build

# Full rebuild with dependencies
bash build.sh

# CI image build inputs
# See packaging/pi-gen/basic/ for the basic Raspberry Pi OS release image customization
```

### Run Commands
```bash
# Start the chatbot service
bash run_chatbot.sh

# Start with npm/yarn directly (after build)
npm start
# or
yarn start
```

### CLI Commands
The `whisplay` CLI is installed to `/usr/local/bin/whisplay` during setup:

```bash
# Plugin management
whisplay plugin create                    # Create new plugin from template
whisplay plugin install <github-url>      # Install plugin from GitHub
whisplay plugin remove <plugin-name>      # Remove installed plugin
whisplay plugin list                      # List installed plugins
whisplay plugin update <name|--all>       # Update plugin(s)

# Service management
whisplay service install                  # Install systemd service
whisplay service uninstall                # Remove systemd service
whisplay service start|stop|restart       # Control service
whisplay service status                   # Check service status

# Utilities
whisplay update                           # Pull latest code, install deps, build
whisplay configure                        # Interactively manage .env by category
whisplay index-knowledge                  # Index knowledge base
whisplay upgrade-env                      # Upgrade .env to latest template
whisplay help                             # Show help
```

### Knowledge Base Indexing
```bash
# Index documents for RAG
bash index_knowledge.sh
# or via CLI
whisplay index-knowledge
```

## Code Style and Conventions

### TypeScript
- **Target**: ES2020, CommonJS modules
- **Strict mode**: Enabled
- **Path resolution**: Use relative imports within src/
- **File naming**: kebab-case for files, PascalCase for classes

### Python
- **Style**: PEP 8
- **Hardware abstraction**: `python/whisplay.py` provides cross-platform GPIO
- **Platform support**: Raspberry Pi (RPi.GPIO) and Radxa (gpiod)

### Key Conventions
1. **Environment variables**: All configuration via `.env` file, accessed through `process.env`
2. **Audio files**: Stored in `data/recordings/`, auto-cleaned on startup if configured
3. **Plugin development**: Always read config from `ctx.env`, never `process.env` directly
4. **Error handling**: Use try-catch with meaningful error messages; hardware errors should be non-fatal where possible
5. **Logging**: Use `console.log/time/timeEnd` for debugging; Python side uses print with prefixes like `[Server]`, `[Camera]`

## Plugin System Architecture

### Plugin Types
| Type | Interface | Environment Variable |
|------|-----------|---------------------|
| ASR | `ASRProvider.recognizeAudio()` | `ASR_SERVER` |
| LLM | `LLMProvider.chatWithLLMStream()` | `LLM_SERVER` |
| TTS | `TTSProvider.ttsProcessor()` | `TTS_SERVER` |
| Image Generation | `ImageGenerationProvider.addImageGenerationTools()` | `IMAGE_GENERATION_SERVER` |
| Vision | `VisionProvider.addVisionTools()` | `VISION_SERVER` |
| LLM Tools | `LLMToolsProvider.getTools()` | *(all active)* |

### Plugin Loading Order
1. Built-in plugins registered
2. `plugins/` directory (alphabetical)
3. `whisplay-plugin-*` npm packages (alphabetical)
4. Later plugins override earlier ones with same name

### Creating a Plugin
```bash
# Use CLI for scaffolding
whisplay plugin create

# Or manual: create in plugins/my-plugin/index.js
module.exports = {
  name: "my-plugin",
  displayName: "My Plugin",
  version: "1.0.0",
  type: "tts", // or "asr", "llm", etc.
  activate(ctx) {
    // ctx.env - merged global + plugin env
    // ctx.pluginEnv - plugin-only env
    // ctx.imageDir - output directory for images
    // ctx.ttsDir - temp directory for TTS
    return {
      async ttsProcessor(text) {
        // Implementation
        return { buffer, duration };
      }
    };
  }
};
```

## Hardware Abstraction Layer

### WhisplayBoard Class (`python/whisplay.py`)
Cross-platform hardware abstraction supporting Raspberry Pi and Radxa boards:

```python
whisplay = WhisplayBoard()  # Auto-detects platform
whisplay.set_rgb(r, g, b)   # RGB LED control
whisplay.set_backlight(brightness)  # LCD backlight (0-100)
whisplay.draw_image(x, y, w, h, rgb565_data)  # Display buffer
whisplay.on_button_press(callback)
whisplay.on_button_release(callback)
```

### Communication Protocol
- **Node.js** (TypeScript) ↔ **Python** (UI renderer) via TCP socket on port 12345
- JSON messages with newline delimiter
- Key message types: `button_pressed`, `button_released`, `camera_capture`, display updates

### Optional Hardware Daemon
- The optional local-only `whisplay-daemon` service now lives in the separate `Whisplay` driver repository, not in this repo.
- IPC transport: Unix domain socket, fixed default path `/tmp/whisplay-daemon.sock`
- Protocol: line-delimited JSON with `version: 1`
- Core commands expected by this repo: `health.ping`, `app.register`, `app.list`, `app.launch`, `app.focus.acquire`, `app.focus.release`, `framebuffer.acquire`, `events.subscribe`
- `python/chatbot-ui.py` performs daemon auto-detection/adaptation through `python/whisplay_client.py`, maps the shared RGB565 framebuffer directly when foregrounded, and falls back to the legacy embedded `python/whisplay.py` board path when the daemon is unavailable
- The daemon owns the button globally and reserves 4 rapid clicks as app-exit gesture; foreground apps receive normal press/release events only while focused
- The framebuffer support is userspace shared-memory/mmap handoff; it does not create a real `/dev/fb*` kernel device

### Display Update Format
```typescript
display({
  status: "listening" | "thinking" | "answering",
  emoji: "🤔",
  text: "Display text",
  RGB: "#ff6800",        // LED color
  brightness: 100,        // Backlight level
  scroll_speed: 3,        // Text scroll speed
  scroll_sync: {          // Sync scroll with TTS
    char_end: 50,
    duration_ms: 2000
  },
  battery_level: 85,
  battery_color: "#34d351",
  image: "/path/to/image.png"
});
```

## State Machine

The chat flow uses a finite state machine (`src/core/chat-flow/stateMachine.ts`):

| State | Description |
|-------|-------------|
| `sleep` | Idle, waiting for button press or wake word |
| `wake_listening` | Wake word activated, listening for speech |
| `listening` | Button pressed, recording audio |
| `recognizing` | ASR processing |
| `thinking` | LLM generating response |
| `answering` | TTS playing response |
| `camera_mode` | Camera preview active |
| `external_answer` | IM bridge receiving external message |

State transitions are triggered by button events, wake word detection, or completion of async operations.

## Testing Strategy

### Unit Testing
- Currently minimal test coverage (`npm test` returns placeholder)
- Test scripts in `python/test/` for hardware validation

### Integration Testing
```bash
# Test hardware components
python3 python/test/led.py      # RGB LED test
python3 python/test/key.py      # Button test
python3 python/test/socket-test.py  # Socket communication test
# The daemon test client now lives in the separate Whisplay repo:
# python3 ../Whisplay/example/whisplay_daemon_client.py ping

# Test VLM multi-turn
python3 python/test/test_vlm_multiturn.py
```

### Web Display for Development
Enable web-based display simulation without physical hardware:
```bash
# .env
WHISPLAY_WEB_ENABLED=true
WHISPLAY_WEB_PORT=17880
WEB_AUDIO_ENABLED=true      # Use browser mic/speaker
WEB_CAMERA_ENABLED=true     # Use browser camera
```

## Deployment Process

### Systemd Service Setup
```bash
# Install and enable auto-start
bash startup.sh
# or
whisplay service install

# Service file location: /etc/systemd/system/chatbot.service
# If whisplay-daemon.service exists, startup.sh refuses to install chatbot.service.
# In that case the chatbot should be launched and managed by whisplay-daemon instead.
# Logs: ~/whisplay-ai-chatbot/chatbot.log

# View logs
tail -f chatbot.log
sudo journalctl -u chatbot.service -f
```

### Docker Services (Optional)
For local AI services without cloud dependencies:
```bash
cd docker
docker-compose up -d  # Starts Ollama, faster-whisper, piper-http
```

### Environment Upgrade
When `.env.template` changes:
```bash
whisplay upgrade-env
# or
bash upgrade-env.sh
```

## Security Considerations

1. **API Keys**: Store all API keys in `.env` file only; never commit to git
2. **Plugin Isolation**: Plugins receive scoped environment via `ctx.env`; cannot access other plugins' `.env` files
3. **Network**: HTTP proxy support via `HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY` environment variables
4. **Local Services**: Ollama and local speech services bind to localhost by default
5. **File Permissions**: Service runs as user with `audio`, `video`, `gpio` groups

## Common Development Tasks

### Adding a New AI Provider
1. Create provider files in `src/cloud-api/<provider>/`
2. Implement interface from `src/cloud-api/interface.ts`
3. Add to `src/cloud-api/server.ts` dispatcher
4. Add type definitions to `src/type/index.ts`
5. Document in `.env.template`

### Adding a New Tool for LLM
1. Define tool schema in `src/config/llm-tools.ts`
2. Implement handler function
3. Or create `llm-tools` plugin for third-party tools

### Web Search

- `web_search` uses one tool for public web, news and configured-site queries.
  `WEB_SEARCH_PROVIDER=auto` selects Tavily or SerpAPI when configured. For
  the official OpenAI backend it can reuse the existing OpenAI account with
  Responses `web_search` and `WEB_SEARCH_OPENAI_MODEL=gpt-4.1-mini`. General
  search can fall back to DuckDuckGo HTML. News uses Google News RSS when a
  dedicated provider is unavailable and can fall back to OpenAI.
- `WEB_SEARCH_REGION=VN` and `WEB_SEARCH_LANGUAGE=vi` are the defaults.
  Equivalent concurrent lookups share a request. Successful results are cached
  in memory for two minutes for web and 30 seconds for news. The tool limits
  results with `WEB_SEARCH_MAX_RESULTS` and shares one timeout across fallbacks.
  `WEB_TOOL_TIMEOUT_MS` defaults to 15000 and covers response bodies.
- Set `WEB_SEARCH_PROVIDER=duckduckgo` to use the free search paths. Set
  `WEB_SEARCH_ENABLED=false` to turn off search and page-fetch tools.
  `WEB_SEARCH_LEGACY_ENABLED=true` keeps the old `webSearch` tool name available.
  The `sites` mode requires the Google Custom Search credentials and keeps the
  configured site scope. The Bing Search API retired on August 11, 2025, and
  existing Google Custom Search JSON API customers have until January 1, 2027
  to transition.
- The model receives URLs and available excerpts or publication dates. The
  web display renders numeric source links as clickable citations. Speech
  synthesis skips the links. Verify with `node --test test/web-search.cjs`
  after building.

### Modifying UI/Display
1. Python rendering: `python/chatbot-ui.py` (RenderThread class)
2. Status icons: `python/status-bar-icon/` directory
3. Node.js controller: `src/device/display.ts`

### Troubleshooting
- `run_chatbot.sh` checks the web port with `scripts/check-chatbot-port.js`
  before starting hardware workers. If port 17880 is already occupied, inspect
  the existing process and web response rather than launching another instance.
- **Audio issues**: Check `amixer` output, verify WM8960 driver loaded
- **Display not updating**: Check socket connection on port 12345
- **GPIO errors**: Verify user in `gpio` group, check platform detection
- **Build errors**: Ensure Node.js 20, run `bash build.sh` to reset

## Data Directories

| Directory | Purpose | Cleanup |
|-----------|---------|---------|
| `data/recordings/` | Audio recordings | Auto-clean on start if configured |
| `data/images/` | Generated images | Manual cleanup |
| `data/knowledge/` | RAG document storage | Manual cleanup |
| `data/db/` | Qdrant vector database | Manual cleanup |
| `data/robot/` | Persistent topological robot map and camera keyframes | Cleared from Robot Map UI |

## Robot Mapping and Navigation

- `python/robot_nav.py` is a newline-delimited JSON worker for motor commands,
  VL53L0X obstacle distance, mapping, and route execution. The worker does not
  initialize an MPU. Map heading is estimated from commanded turn duration and
  `ROBOT_ESTIMATED_TURN_RATE_DPS`, so it can drift.
- `python/vision_obstacle.py` runs the OpenCV Zoo NanoDet COCO model against the
  shared camera frame while mapping/navigation is active. It reports recognized
  obstacles and left/center/right occupancy. Navigation fuses this with VL53L0X:
  the range sensor remains the hard safety stop. On an obstacle the robot stops,
  waits for three valid range samples (on physical hardware) and a new analyzed
  camera frame (when enabled), then picks a side. It turns in timed steps and
  checks again at rest until it finds clearance or reaches the turn limit.
  It advances briefly in the clear direction, stops and checks again.
- The worker emits a JSON `ready` event after hardware initialization; the
  TypeScript client waits for it before sending commands. Blinka dependency
  installation prompts are disabled because stdin is reserved for JSON. UART
  writes have a finite timeout, and a timed-out command restarts the worker.
- Motor control uses wired Arduino hardware UART (`/dev/serial0`, 9600 baud by
  default). Every new link sends `S` first. Failed writes reopen UART with bounded
  retries. The worker and `test/uart_motor_test.py` use exclusive serial opens.
  The map dashboard shows the UART port and open state. The worker rejects
  serial console devices before opening them or resetting a map.
- `src/device/robot-navigation.ts` is the shared TypeScript client used by both
  the web API and the built-in LLM navigation tools.
- The dashboard is served at `/robot-map.html`; map state is persisted in
  `data/robot/map.json` and keyframes in `data/robot/keyframes/`.
  The live preview reads the recent shared camera JPEG through
  `/api/robot/live-camera` while mapping or navigating, with stale frames hidden.
- Physical movement is opt-in with `ROBOT_MOTOR_ENABLED=true`. Keep
  `ROBOT_SIMULATION=true` while developing without a battery.
- The Arduino receiver must implement `F/B/L/R/S` and a command watchdog. A
  reference sketch is in `arduino/whisplay_robot/whisplay_robot.ino`.

## External I2C OLED

- `python/oled_display.py` drives an optional SSD1306/SH1106 OLED using direct
  SMBus transfers. Its default `eyes` mode renders animated eyes whose shape,
  blink, and gaze follow chatbot status, reply emoji/text emotion, and robot
  navigation state. Set `OLED_MODE=status` for the legacy text/status layout.
- `src/device/oled-display.ts` owns the OLED worker. `src/device/display.ts`
  forwards normal display changes and polls robot status while navigation is
  enabled.
- OLED `eyes` mode recognizes a broad emoji/text emotion set and renders full
  animated faces. Music is detected from the shared display music progress and
  uses a singing face with animated mouth and music notes for both local and
  API-backed playback.
- While chat state is idle/sleep, the OLED cycles through configurable friendly
  expressions. `OLED_IDLE_EXPRESSION_MIN_SEC`,
  `OLED_IDLE_EXPRESSION_MAX_SEC`, and `OLED_IDLE_EXPRESSIONS` control the timing
  and pool; active chat, music, camera, and robot states always take priority.
- Enable with `OLED_ENABLED=true`. The default is SSD1306 128x64 at I2C
  address `0x3c`; driver, dimensions, bus, address, contrast, and animation FPS
  are configurable.
- The OLED shares I2C bus 1 with VL53L0X (`0x29`) without an
  address collision. Both Python workers serialize multi-message bus operations
  through `/tmp/whisplay-i2c-1.lock` to avoid interleaved OLED/sensor transfers.
- The VL53L0X adapter retries initialization every five seconds after an I2C
  fault; navigation treats it as unavailable and stops while recovery is pending.
  Failed range readings such as 8191 are ignored. With the distance sensor
  required, autonomous motion stops on a missing valid reading. Avoidance checks
  the range before sending forward motion after a turn.

## Web Text Input

- The web composer stays editable during TTS, music, LLM processing and recording.
  Enter sends, Shift+Enter inserts a newline; IME composition Enter is ignored.
  A disconnected WebSocket disables only Send and preserves the draft.
- `ChatFlow` registers one global text handler in `chat-flow/text-input.ts`.
  A new typed question invalidates the old answer ID, stops queued speech/music
  and recording, leaves camera/wake mode, and starts the answer flow directly.
  Late recording/ASR/LLM callbacks cannot overwrite the newer question. Pending
  approval is declined, with its stale timer ignored.
- Build then test with `node --test test/text-input.cjs test/web-text-input.cjs`.

## LAN Music API

- `MUSIC_API_URL=http://192.168.25.106:5555` points to the PC music server root.
  `src/cloud-api/music-api.ts` searches `/api/search?q=...`, reads song `encodeId`,
  validates playable quality with `/api/song?id=...`, and builds
  `/api/song/stream?id=...&quality=128`. `/api/info-song` supplies duration when
  search metadata omits it. API errors, empty searches and unavailable sources
  are returned as tool errors. `MUSIC_API_QUALITY=320` falls back to 128 when
  the high-quality source is unavailable. Requests use the shared proxy fetch
  and `MUSIC_API_TIMEOUT_MS` (default 15000).
- `playApiMusic` accepts `song_name` and optional `artist_name`; it queues the
  resolved track on the shared music player instead of starting sound inside
  the LLM tool. After spoken confirmation, the answer state enters music mode,
  including wake-word sessions. `stopApiMusic` cancels search and playback.
- `src/device/music-player.ts` streams the redirect endpoint with FFmpeg through
  the configured `ALSA_OUTPUT_DEVICE`, maintains music/OLED progress using API
  duration, and restores TTS after playback. Timed lyrics are loaded in the
  background from `/api/lyric?id=...` during spoken confirmation (5-second limit;
  failure does not block music). FFmpeg emits `out_time_us` through
  `-progress pipe:1`; these playback positions drive progress and lyric changes.
  `-re` keeps decoding at playback speed. Normal process exit ends the song;
  unexpected exit signals are failures and trigger bounded retries with stderr
  logged. mpg123 remote mode is avoided because ALSA on this Pi aborts with an
  FD_SETSIZE error. This avoids advancing lyrics
  while the network/player is stalled. Current lyric lines replace the main text
  on the web/LCD; song title returns during instrumental passages. Remote text
  updates are throttled to four per second except line changes; stop/replacement
  cancels lyric downloads and clears old lyrics.
  Button interruption cancels queued
  music; generation checks prevent delayed searches or old processes from
  restarting music. API playback uses the Pi speaker, as the previous API tool did.
- Build then test with `node --test test/api-music.cjs test/music-lyrics.cjs`. Native redirect decoding
  can be verified without sound using `ffmpeg -i <stream-url> -t 1 -f null -`.

## Remote WAV TTS

- `TTS_SERVER=http` selects `src/cloud-api/http/http-tts.ts`. Set `TTS_LINK`
  to the full endpoint (including `/tts`) on a PC or through a Cloudflare tunnel.
  It sends POST JSON `{"text":"..."}` and accepts binary PCM/float WAV.
- The built-in plugin reads `ctx.env`, uses the shared proxy-aware fetch and
  calculates duration from RIFF chunks. Returned WAV buffers feed existing
  Pi/browser playback. HTML/JSON error responses and truncated WAVs are rejected.
- `TTS_NORMALIZE_VI_NUMBERS=true` (default) expands quantities into Vietnamese
  before HTTP synthesis: integers, decimal values, money, percentages, dates,
  times, fractions and common units; leading-zero phone/OTP values read digit by
  digit. Technical identifiers, URLs and IP addresses are preserved by the number
  normalizer. Vietnamese dot thousands/comma decimals are the default convention.
  HTTP chunks are passed before symbol cleanup so `%`, `₫` and date separators
  are not lost. Number expansion and speech cleanup live in pure utility modules;
  display text and scroll character offsets remain unchanged.
- `TTS_REQUEST_TIMEOUT_MS` defaults to 30000 and covers headers plus audio body.
  The Pi performs no local speech synthesis when this provider is selected.
- The current PC API is reachable on LAN at `http://192.168.25.106:8000/tts`;
  `/health` reports CUDA-backed Korva sessions. `TTS_LINK` can be changed to
  a full Cloudflare `/tts` URL when LAN is unavailable; restart after editing.
  Do not launch a background duplicate when the user runs the bot manually.
- `src/core/StreamResponsor.ts` splits completed long replies into 2–3 balanced
  parts at sentence/clause/word boundaries (`TTS_CHUNK_TARGET_CHARS=180`). It
  plays the first part while synthesizing the next, with only one part prefetched.
  Playback and scroll synchronization remain ordered, with original display-text
  character offsets. Short replies use one request.
- Stopping or replacing a reply clears playback and queued parts. An AbortSignal
  cancels active HTTP TTS fetches, suppresses retries, and prevents stale audio
  from playing. Other providers may finish synthesis but stale results are ignored.
- Verify after build with `node --test test/http-tts.cjs test/stream-responsor.cjs test/vietnamese-numbers.cjs`.

## Local Personal Memory

- `MEMORY_ENABLED=true` enables `data/memory/memory.sqlite3`. The TypeScript
  memory module calls the Python 3 SQLite standard library through JSON over
  stdio. SQLite failures are nonfatal and the startup cleanup preserves the
  configured memory directory.
- The profile stores explicit Vietnamese self-descriptions and preferences in
  separate fact rows. New information replaces singleton fields such as name,
  job and preferred form of address. A preference reversal about the same topic
  replaces the earlier preference. `MEMORY_PROFILE_TEXT` is optional.
- `MEMORY_IMPORT_HISTORY=true` imports old chat logs once as unattributed
  conversation history. Legacy explicit memories from `memory.json` are
  migrated separately. Completed turns are saved without a second LLM call.
- The Pi caches profile facts for 60 seconds and refreshes them on profile writes.
  History recall still queries SQLite. Relevant facts enter the conversation prompt as context. The OpenAI provider
  includes that context only for the current turn and its tool follow-ups.
  Older transcripts are recalled when the user refers to earlier chats, and
  are not used to create profile facts. This profile is for a personal device,
  with no automatic speaker identification. Additional guest cues in text
  suppress profile injection and automatic fact learning on that turn.
- Set `MEMORY_AUTO_SAVE=false` for recall without automatic learning, or set
  `MEMORY_ENABLED=false` to turn off memory. Verify after building with
  `node --test test/local-memory.cjs`.

## Reminders and Gmail

- `REMINDERS_ENABLED=true` registers the create, list and cancel tools for local
  reminders. `REMINDERS_TIMEZONE` defaults to `Asia/Ho_Chi_Minh`. One-off, daily
  and weekly reminders persist in `reminders.json` in `MEMORY_DIR`. The scheduler
  checks once per second, gives recording and chat playback priority, and
  catches up within 10 minutes after a delay or restart. A reminder can stop
  music to announce on time. The Pi shows the reminder and plays its local chime,
  followed by speech through the configured TTS. The chatbot must be running.
- `GMAIL_ENABLED=true` with `LLM_SERVER=openai` exposes a tool for explicit Gmail
  requests. Reading uses the Gmail read-only OAuth scope. It can search and read text
  email or list headers. Attachments are skipped. When email contents are needed
  for a summary, the selected content goes to a separate OpenAI request with no
  tools. Neither the mail payload nor the summary goes into the saved chat
  transcript or personal memory. The Gmail read turn skips side-effect tools.
- `GMAIL_SEND_ENABLED=true` adds the `gmail.send` scope to the authorization
  script. Run the script again to upgrade an existing read-only grant. OpenAI
  composes plain-text mail for a single recipient in a separate request with no
  tools. A draft is kept in RAM for up to five minutes. The robot previews the
  recipient, subject and body. An explicit `Gửi email này` confirmation uses
  that exact draft and bypasses the model. A short confirmation like `Gửi nó đi`
  works after the preview or a brief acknowledgment. Other conversation leaves
  the draft available for explicit confirmation. `Đọc lại bản nháp` previews
  it again and `Hủy bản nháp` cancels it. Sending does not retry
  automatically. The compose and confirm turns do not enter chat history or
  personal memory. Vietnamese HTTP TTS pronounces symbols in email addresses.
  A request such as `Gửi thông tin này đến email …` uses the previous answer
  from the current conversation as source material for the draft.
  While a draft is active, OpenAI interprets each follow-up with the initial
  request, the current draft and recent drafting turns. The robot can preview
  text without a recipient address and fill that field in a later turn. A turn
  that only supplies a recipient address preserves the staged text verbatim.
  The OpenAI chat model can invoke `prepareGmailDraft` to route contextual
  requests that enter through ordinary chat. This tool only stages mail.
- Gmail setup. Enable the Gmail API in a Google Cloud project, configure the
  consent screen and create a Desktop app OAuth client. Put the downloaded
  JSON in `data/memory/gmail-client.json` (or set `GMAIL_CLIENT_FILE`). Run
  `node scripts/authorize-gmail.cjs` from the project root and complete Google's
  consent in the browser. If the Pi is headless, SSH into it with local port
  forwarding using `ssh -L 8765:127.0.0.1:8765 user@pi-host`, then run the command
  on the Pi and open the printed link on the SSH client computer. The script
  writes the granted refresh token to `gmail-token.json` in `MEMORY_DIR` by
  default; `GMAIL_TOKEN_FILE` overrides it. With an external Google consent app
  in Testing, Google expires the refresh token after seven days.
- For Gmail with web display enabled on the LAN, set `WHISPLAY_WEB_PASSWORD`
  and restart. HTTP and WebSocket requests then require authentication as
  `whisplay`. The built-in web server uses HTTP; use a trusted LAN or bind to
  `127.0.0.1` and use an SSH tunnel on other networks. Gmail also works with the
  web display disabled. An unrestricted LAN web display blocks Gmail access.
- Verify after build with `node --test test/reminders.cjs test/gmail-read.cjs test/gmail-send.cjs`.

## Local Vietnamese ASR

- The default conversational persona in `src/config/llm-config.ts` speaks
  casual, empathetic Vietnamese, adapts forms of address, and avoids assuming
  different speakers share an identity or personal memories. `SYSTEM_PROMPT`
  overrides this persona; speech formatting and wake-session tool rules remain.
- OpenAI conversation defaults to `gpt-5`. `OPENAI_REASONING_EFFORT` defaults to
  `low` for GPT-5/snapshots only, shared by streaming, non-streaming and summary
  requests. Other model families retain their own request defaults. The deployed
  chat history idle reset is 1800 seconds; persistent memory is enabled on this Pi.

- `WAKE_WORD_ENGINE=sherpa-vi` enables idle-only Pi microphone capture in
  `src/device/vietnamese-wakeword.ts`. Energy-based speech segmentation feeds a
  persistent local Sherpa recognizer and matches configurable Vietnamese calls
  such as "Robot ơi". This is an ASR-based prototype, not a custom keyword model.
- Wake capture pauses outside sleep (including TTS and manual web recording).
  The existing wake session handles follow-up conversation with a default
  20-second idle limit. `AUTO_LISTENING` is ignored when wake detection is enabled.
  Automatic Vietnamese sessions use the Pi mic; manual web mic keeps its browser
  recording path. No wake audio is uploaded; temporary WAVs are deleted.

- The deployed Pi uses `ASR_SERVER=sherpa-onnx` with the Vietnamese Zipformer
  30M int8 model. `python/sherpa_asr_worker.py` keeps one recognizer in RAM and
  communicates with `src/cloud-api/local/sherpa-onnx-asr.ts` over newline JSON.
- Recognition is fully local: recordings are never uploaded and no OpenAI API
  key is used. On the deployed Cortex-A72, recent 1-4 second samples decode in
  roughly 150-530 ms after worker startup.
- Automatic listening records for at most eight seconds by default so an
  attempt with no speech returns to idle quickly. Override this with
  `WAKE_WORD_RECORD_MAX_SEC` when a longer prompt window is required.
- whisper.cpp `small-q5_1` and Vosk integrations remain available as offline
  fallbacks, but are not the active ASR because of their latency/accuracy tradeoff.
- `src/cloud-api/local/vosk-asr.ts` supports `VOSK_TRANSCRIBER_BINARY` so Vosk
  can live in a project-local virtual environment rather than system Python.
- The transcriber runs one local task per recording; audio is not uploaded to an
  ASR API. OpenAI may still be used independently for the configured LLM/tools.

## Bluetooth Audio Coexistence

- `config/wireplumber/99-hoco-a2dp-only.lua` is the deployment override for the
  HOCO HC22 speaker. It disables unused HFP/HSP audio roles and keeps the speaker
  on stereo A2DP, preventing periodic hands-free reconnect attempts.
- Install it under
  `~/.config/wireplumber/bluetooth.lua.d/99-hoco-a2dp-only.lua` and restart the
  user `wireplumber` service. Motor control uses wired UART.
- TTS playback children must always be stored in `player.process` in
  `src/device/audio.ts`. Button interruption, playback watchdogs, SIGINT, and
  SIGTERM depend on that reference to prevent stale speech from surviving into
  the next interaction or process start.

## Physical Camera Orientation

- `python/camera.py` applies `WHISPLAY_CAMERA_ROTATION` at the shared camera
  daemon source. Supported values are `0`, `90`, `180`, and `270` degrees.
- Applying orientation at the daemon keeps the LCD/web preview, saved captures,
  vision tools, RPS detection, and robot-map keyframes in the same orientation.

Set `CLEAN_DATA_FOLDER_ON_START=true` in `.env` to clear recordings on startup.

---

## Resources

- **Project Wiki**: https://github.com/PiSugar/whisplay-ai-chatbot/wiki
- **Hardware Docs**: https://docs.pisugar.com/
- **Discord**: https://discord.gg/NMpCMP8RS8
- **License**: GPL-3.0


## RNNoise Microphone Denoising and Automatic Listening

- `bash scripts/build-rnnoise.sh` builds classic upstream RNNoise v0.1 locally
  into `data/rnnoise/whisplay-rnnoise`, including its built-in model and a copy
  of the upstream license. Requires C compiler, git, autoconf, automake, libtool.
  `RNNOISE_SOURCE_DIR` supports an existing upstream v0.1 source checkout.
- `AUDIO_DENOISE_ENABLED=true` enables the native streaming path in
  `src/device/denoised-recording.ts`: ALSA -> PCM16 mono 48 kHz -> RNNoise ->
  SoX 16 kHz -> WAV/MP3 for ASR. Both manual and automatic recordings use it.
  Manual release drains pipes; cancellation terminates all pipeline children.
  Missing binary falls back to the original path with a warning.
- `RNNOISE_BINARY` overrides the executable. `RNNOISE_VOICE_LEVEL` defaults to
  2 percent for automatic speech segmentation after filtering. Browser audio
  and the separate wake-phrase detector retain their existing capture paths.
- `AUTO_LISTENING=true`, `WAKE_WORD_ENABLED=false` continuously rearms from idle
  without a wake phrase or the wake-session idle timeout. It pauses while
  answering, playing music, or using the camera. Button input still works.
  Speech pauses delimit commands; `WAKE_WORD_RECORD_MAX_SEC` bounds each turn.
- Build and verify with `node --test test/denoised-recording.cjs test/auto-listening.cjs`.


## Sherpa VAD and Alo VIRA Wake Phrase

- `SHERPA_VAD_ENABLED=true` replaces amplitude segmentation for local automatic
  recordings and wake detection with Silero VAD through Sherpa-ONNX, CPU/one
  thread. `python/sherpa_vad_worker.py` takes PCM16 mono 16 kHz on stdin and
  emits newline JSON ready/speech events with base64 PCM segments. It supports
  both the installed single-stream API and newer explicit-stream APIs.
- `src/device/sherpa-vad.ts` shares the capture pipeline for wake phrases and
  question segmentation: ALSA -> RNNoise 48 kHz (when enabled) -> SoX 16 kHz ->
  VAD. Manual button recording still uses RNNoise and ends on button release.
  Capture cancellation and shutdown release all pipeline children; subsequent
  captures wait for microphone release. No-speech windows skip ASR and return
  to listening within the wake-session limit or back to waiting for a call.
- Download/validate VAD with `bash scripts/setup-sherpa-vad.sh`; it reuses the
  ASR virtual environment. Model defaults to
  `data/models/silero-vad/silero_vad.onnx`; threshold and minimum silence/speech
  durations are configured by `SHERPA_VAD_*` settings in `.env.template`.
- Set `WAKE_WORD_ENABLED=true`, `WAKE_WORD_ENGINE=sherpa-vi`, and
  `AUTO_LISTENING=false` to require `Alo VIRA`. `WAKE_WORD_VI_PHRASES` includes
  spelled-out Vietnamese variants such as `a lô vi ra`. This implementation
  uses local Vietnamese ASR phrase matching, not a dedicated trained KWS model.
  Wake detection pauses outside idle/image states. The microphone is released
  before the chime, and question capture starts only after the chime finishes.
  Late chime/ASR callbacks cannot override a newer button or text interaction.
- Verify with build, `node --test test/sherpa-vad.cjs test/vira-wakeword.cjs
  test/denoised-recording.cjs test/auto-listening.cjs test/text-input.cjs
  test/web-text-input.cjs`, and `node test/vietnamese-wakeword.cjs`.
