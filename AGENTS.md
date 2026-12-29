# Whisplay AI Chatbot - Agent Documentation

## Animated web simulations

- `animatedSimulation` in `src/config/simulation-tools.ts` generates Canvas 2D
  drawing code using a separate bounded OpenAI call, returning only metadata to
  the conversation. Owner/current-turn checks prevent late windows after an
  interruption. The simulation category participates in relevant-tool routing.
- `src/simulations/` keeps at most 12 simulations in RAM for an hour, exposes
  authenticated/private no-store metadata and an opaque sandbox run route, and
  emits WebSocket open/close events. No generated code is evaluated on Node or
  Python, and no motors/credentials are available. USB chat retention is intact.
- `simulation-panel.js` opens a large native modal. Minimize pauses playback;
  restore stays paused, close/Escape destroys the frame/worker. Library buttons
  reopen the most recent item in this process. Restart requires regeneration.
- The nested `sandbox="allow-scripts"` frame has CSP denying network, forms,
  frames and same-origin privilege. Generated drawing runs in a Blob worker
  with OffscreenCanvas; the trusted frame terminates unresponsive code after
  1.5s. Playback, time, next step, reset and parameter controls are trusted UI.
  Generated visuals remain illustrative and need verification, not hardware data.
- Test `TMPDIR=/dev/shm MEMORY_ARCHIVE_DIR= node --test test/simulations.cjs`;
  fixtures exercise real browser CSP/worker, hung code, pause/minimize/close.
  See `docs/animated-simulations.md`.

## Personal travel map (motor scooter)

- `src/maps/travel.ts` uses Photon for explicit place lookup and Valhalla FOSSGIS
  `motor_scooter` for routes. `travelMap` in `src/config/travel-tools.ts` exposes
  open/search/plan and asks for selection on ambiguous names. No Google keys,
  paid search fallback, car-route substitution, or physical robot movement.
- `/trip-map.html` uses locally vendored Leaflet 1.9.4 + OpenStreetMap tiles.
  Main web opens a large native dialog via button or private WS `travel_map`
  event. Preserve visible OSM attribution and the fix-map link. No tile prefetch.
- Take standard alternatives + a shortest-distance candidate, discard flagged
  or unverified highway routes. Rank estimated fuel cost; editable fuel assumptions
  and per-route known fees must never imply unknown tolls are confirmed zero.
  No guarantee of global cheapest total, current fuel price or live traffic.
- `/api/travel/` shares authentication, privacy and same-origin write checks.
  Endpoints are owner-configurable, not caller-supplied. Public demos are for
  occasional personal use: requests coalesce/cache with 1.1s per-origin pacing,
  bounded queue/timeout/body. Results live only in bounded RAM; chat text still
  follows the USB archive. Never silently use public Nominatim as a substitute.
- See `docs/travel-map.md`; verify with build, `MEMORY_ARCHIVE_DIR= node --test
  test/travel-map.cjs` and `TMPDIR=/dev/shm node test/travel-map-panel.cjs`.

## USB conversation archive

- OpenAI request projection is optimized independently of USB storage:
  `relevant-tools.ts` selects tool families per turn, with `discoverBotTools`
  loading any deferred family (including unknown plugins) into the same tool
  continuation. It never executes discovered tools itself or bypasses existing
  Gmail/Zalo/privacy/confirmation gates. `systemPromptForTools` adds relevant
  specialized guidance. `request-context.ts` sends up to four complete recent
  exchanges / 18k characters of older context, always retaining the current
  exchange intact. It must never mutate the raw provider history/archive.
- Automatic memory injection filters relevant facts (plus communication style),
  bounds excerpts to three hits, and keeps full archive search/paging available.
  No retention/deletion/import policy changes. `[ContextBudget]` records only
  counts/chars; Responses `[APIUsage]` records actual input/output/cached tokens,
  never prompts or personal text. Verify `test/relevant-context.cjs`,
  `test/tool-discovery.cjs`, existing Gmail tests and memory archive tests.

- `MEMORY_ARCHIVE_DIR` enables the full-text SQLite archive in `src/memory/`
  and `python/memory_archive.py`. This Pi uses
  `/media/antiddos/E577-0BE2/whisplay-memory/`. `MEMORY_DIR` remains on the Pi
  for OAuth, reminders and legacy settings; never move those credentials blindly.
- `scripts/setup-memory-archive.py --directory <mounted USB folder>` imports
  legacy SQLite and all available chat JSON without removing originals, updates
  `.env`, and migrates the fixed profile into an editable memory entry. Import
  markers prevent reimporting deleted material. Older source files can overlap.
- Full user/assistant text is retained without the old truncation/retention cap.
  `trackArchiveTurn` captures the request, streaming snapshots, completion or
  interruption. Private Gmail/Zalo tool turns are purged. All provider rolling
  snapshot writers use `utils/chat-history.ts` and stop duplicating logs on root
  when the archive is enabled. Legacy behavior remains if not configured.
- Only successful private Gmail/Zalo results opt a turn out of the archive;
  rejected tool attempts must not delete ordinary dialogue. Gmail read intent
  distinguishes accented `thư` from `thử`/`thứ`/`thu nhập`, with regression cases
  in `test/gmail-intent.cjs` and `test/text-input.cjs`. A real-process restart
  smoke test verified USB persistence and exact recall using two distinct PIDs;
  its local evidence is `whisplay-memory/restart-test-report.json` on USB.
- Worker transactions use SQLite FULL synchronous rollback journals and FTS5.
  A missing/unmounted USB fails visibly and never falls back to writing root.
  Retrieval uses excerpts/IDs, full-text paging, dates, and related memories on
  each turn. Do not confuse prompt limits with archive retention.
- `memory/analysis.ts` performs bounded background no-tools model requests using
  the configured OpenAI account, merging summaries and evidence-linked facts.
  The offline summary is extractive. Facts have current/historical versions,
  source IDs, manual-edit precedence and deletion tombstones. Guest/unattributed
  turns cannot become owner profile facts. Raw text remains separately stored.
- Conversation consolidation runs after about 10 seconds idle and on graceful
  Ctrl+C/SIGTERM. `core/shutdown.ts` awaits memory flush/finalization up to
  `MEMORY_SHUTDOWN_TIMEOUT_MS` (45s default); display shutdown and the supervisor
  share the grace period. A second Ctrl+C forces exit. The newest conversation
  takes priority over backlog. Aborted/invalid API results stay pending, and boot
  recovery marks orphaned streaming turns interrupted. Test with
  `test/memory-finalization.cjs` and the Python archive tests. A live API smoke
  test on a separate USB test database confirmed summary+facts before exit.
- `/memory.html` provides search, full text, editing, current/prior profiles,
  projects and deletion behind the existing private web access checks. Its API
  is allowlisted and checks foreign origins. Raw conversation editing invalidates
  derived facts/summary; stale AI jobs cannot restore deleted or edited sources.
- See `docs/usb-personal-memory.md` for privacy, power-loss bounds and operation.
  Test with `python3 -m unittest discover -s test -p test_memory_archive.py -v`,
  `MEMORY_ARCHIVE_DIR= node --test test/memory-archive.cjs test/local-memory.cjs
  test/text-input.cjs test/gmail-read.cjs test/gmail-send.cjs`, and
  `node test/memory-panel.cjs`. Use temporary data and fake model completions.

## Live camera streaming

- `python/camera.py` targets 30 FPS (`WHISPLAY_CAMERA_FPS`, up to 60), budgets
  processing time within each interval, and disables Picamera2's old-frame queue.
  Atomic JPEG compatibility remains; status exposes measured capture FPS.
- `src/device/camera-stream.ts` serves backpressured latest-frame MJPEG behind
  existing web auth; browser and robot map stop/reconnect streams with visibility.
- Hand Arcade `CameraWorker` and web camera publisher are independent of
  inference/game/LCD. Never feed preview from the inference worker's last frame.
  Proxy MJPEG with `latest-mjpeg.ts` (drain upstream, keep newest complete frame),
  use `http-stream.ts` for expected disconnect cleanup, retain stale-hand pause
  and placeholders. Browser multipart decoding keeps one pending frame, with
  one decode in flight; preview output caps at 30 FPS. Video stays local.
- See `docs/camera-streaming.md`; verify Python arcade tests, camera-stream.cjs,
  hand-games.cjs and the existing real-browser arcade/panel tests with fake data.

## Standalone Hand Arcade

- Bot integration: `src/config/hand-games-tools.ts` exposes `handArcade`
  list/start/stop/status. `src/device/hand-games.ts` owns the Python worker on
  localhost:17890; `hand-games-routes.ts` proxies only allowlisted paths behind
  existing web authentication. `hand-games-panel.js` automatically shows the
  selected game in the chatbot page, retaining text input. Camera is on the Pi.
  Test the tool and routes with `node --test test/hand-games.cjs`.
- Games appear in a fixed floating window with minimize/restore/stop controls.
  The embedded arcade shows the game beside a separate `/hand-games/camera.jpg`
  preview with hand connections, fingertip highlights and pinch/gesture status.
  Stale camera images become a placeholder; camera encoding is cached per frame.
  Verify the window with `node test/hand-games-panel.cjs`.
- Arcade panel assets are revisioned and served with no-store. The panel uses
  the browser popover top layer where available, outside chatbot layout columns.
  Its browser test loads the real chatbot HTML/CSS at 1920x1080 and checks the
  window bounds, plus the embedded game and camera at desktop/mobile sizes.
- Air painting uses a clipped white paper layer and replayable ink/eraser
  strokes with per-stroke color/width. Gesture or explicit up/down pen modes,
  six colors, four widths, undo and clear are exposed on web and the LCD toolbar.
  Clear/undo lift the pen; lost tracking breaks strokes. Paint actions validate
  bounded values in the Python HTTP worker. Pixel tests cover local erasing/undo.

- `hand-games/` contains a separate Python camera-controlled arcade: star catch,
  brick breaker, asteroid dodge, pinch-to-pop bubbles, air painting and RPS.
  Run `bash hand-games/run.sh`; `--web-only` keeps the existing chatbot LCD,
  and `--demo` uses browser pointer controls without camera/hardware.
- MediaPipe Hand Landmarker runs locally in VIDEO mode on a worker thread,
  with smoothing, pinch hysteresis and stale-frame/hand timeouts. Game rules
  and the 240x280 Pillow renderer run independently; lost tracking pauses play.
- Camera access reuses `python/camera.py`'s daemon and balances stream refs.
  The arcade never stops the user's chatbot. Direct LCD mode refuses a busy
  chatbot UI; a Whisplay daemon uses its app focus/framebuffer lifecycle.
- `python3 hand-games/setup.py` reuses existing packages/models, chooses mounted
  USB when the root disk has under 512 MB free, and copies source into USB
  `whisplay-hand-games/app/`. On this Pi the runtime/model/scores live at
  `/media/antiddos/E577-0BE2/whisplay-hand-games/`; local paths are in ignored
  `settings.local.json`. An absent USB never falls back to writing on root.
- The optional web mirror binds `127.0.0.1:17890` by default; LAN binding is
  explicit. No camera frames are uploaded to an AI API or recorded by the game.
  No motor commands are used. See `hand-games/README.md` for controls/setup.
- Verify with `python3 -m unittest discover -s hand-games/tests -v` and
  `python3 hand-games/app.py --check` (real model, synthetic blank image).

> **Note:** This file is intended for AI coding agents. Please keep it updated when making architectural changes.

## Project Overview

### SSH-managed HTTP TTS

- With `TTS_SERVER=http` and `TTS_SSH_TUNNEL_ENABLED=true`, `src/index.ts`
  starts the shared `src/device/tts-tunnel.ts` manager. HTTP TTS waits for it
  before posting `{text}` to `TTS_LINK` and reconnects on a later request if SSH
  exits. Loopback HTTP bypasses outbound proxies. The response must be WAV.
- Default forwarding is `127.0.0.1:17860` to remote `127.0.0.1:7860`, using
  `TTS_SSH_TARGET` and `TTS_SSH_CODEX_BIN`. Preserve `%n` in ProxyCommand because
  environment IDs are case-sensitive. Keep SSH host verification and BatchMode.
  The remote TTS application must already be running; SSH only forwards it.
- The tunnel port must differ from `WHISPLAY_WEB_PORT` (17880 by default).
  Occupied foreign ports, including manually started tunnels, produce an error;
  never kill or borrow the listener. Only the owned SSH child is stopped on
  graceful shutdown, with a bounded force-kill fallback. Concurrent TTS chunks
  share startup; shutdown during startup must prevent spawning a late child.
- See `docs/ssh-tts.md`. After building, run `node --test test/tts-tunnel.cjs
  test/http-tts.cjs test/stream-responsor.cjs test/vietnamese-numbers.cjs`.

### Gmail notification preference

- `gmail-notification-settings.ts` stores the owner's enabled/disabled override
  atomically in `MEMORY_DIR/gmail-notification-settings.json` (0600). Until a
  choice is saved it follows `GMAIL_NOTIFICATIONS_ENABLED` from `.env`.
- `startGmailNotifications` subscribes to changes and stops/restarts its polling
  and Pub/Sub coordinator immediately, including when initially disabled. Existing
  privacy/OAuth checks and durable cursor/pending-message behavior remain.
- The web "Thông báo" card and `setGmailNotifications` tool share this preference.
  GET/POST `/api/settings/gmail-notifications` use existing web authentication;
  writes require a boolean and reject foreign browser origins. Toggling affects
  automatic alerts; explicit mail reads/sends and already-started reading remain.
- Test with `node --test test/gmail-notification-settings.cjs
  test/gmail-notifications.cjs test/gmail-pubsub.cjs` and
  `node test/gmail-notification-panel.cjs`. Tests use fake mail and temporary files.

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
| `gmail_notification` | New-mail notice, voice consent and transient email reading |
| `system_confirmation` | Frozen system-action preview, direct human consent, single execution |
| `device_task_event` | Background task alert or direct voice/text timeout review |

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

- `web_search` defaults to Bing RSS when no dedicated provider is configured.
  This Pi now explicitly uses `WEB_SEARCH_PROVIDER=openai` (owner accepts API
  charges). Both web and news use the existing OpenAI account's Responses
  `web_search`, with clickable sources; errors never silently fall back to
  Google/DuckDuckGo/Bing. `sites` remains Google-specific: use `site:domain` in
  a web query with OpenAI. Search timeout on this Pi is 60 seconds. Bing remains
  available by explicitly choosing `WEB_SEARCH_PROVIDER=bing`: public Bing RSS, with
  Bing News RSS for news (publisher URLs unwrapped, supplied dates retained,
  sorted newest first). News must not silently use Google when Bing is selected. Bing mode never calls
  paid search APIs or launches a browser. It rejects non-RSS/challenge pages.
  Use site:domain queries in web mode to restrict sites. Google browser mode
  remains opt-in via `WEB_SEARCH_PROVIDER=google` and `scripts/google-search.cjs`.
  No OpenAI or DuckDuckGo fallback in Bing or Google mode.
  OpenAI search requires an explicit `WEB_SEARCH_PROVIDER=openai` opt-in.
- Google browser search reuses the installed Playwright/Chromium, needs no API
  key, preserves result URLs/snippets, and reports blocked/CAPTCHA pages as
  errors. Never automate verification or bypass Google's access controls.
  Profiles are temporary; low system disk uses RAM because the FAT USB cannot
  support Chromium profile symlinks. Configured Google API key+CX instead use
  the existing Programmable Search API and its separate quota/billing.
- `WEB_SEARCH_REGION=VN` and `WEB_SEARCH_LANGUAGE=vi` remain defaults. Search
  coalesces concurrent duplicate queries and caches successes. The timeout
  covers browser work and provider requests; this Pi uses 60000ms for OpenAI.
  `sites` searches still require the configured Google API credentials.
  Verify with `node --test test/web-search.cjs test/google-search.cjs test/bing-search.cjs` after build.
- The model receives URLs and available excerpts or publication dates. The
  web display renders numeric source links as clickable citations. Speech
  synthesis skips the links. Verify with `node --test test/web-search.cjs`
  after building.

### Modifying UI/Display
The main web page uses a fluid conversation workspace, a persistent composer
and an independently scrolling utilities sidebar on desktop. Mobile stacks the
utilities below the conversation. Keep DOM IDs used by `app.js` unchanged.
`documents-panel.js` renders previews in the native `documentDialog` modal;
initial document discovery must not open it, but a new `vira-document` event does.
Never embed a full document reader in the narrow sidebar.

`workspace.css` is the shared visual layer over the legacy display styles:
neutral charcoal palette (owner prefers flat lighter black to green ambient
glows/dotted backgrounds), fixed desktop navigation rail, centered face canvas and right
composer, responsive chat timeline and utility cards. Keep face mode the default.
`workspace-ui.js` owns navigation button state, the actual connection badge,
local date and draft-only suggestions; suggestions must never auto-send. The
welcome panel yields to the existing transient speech transcript during a turn.
`face-avatar.js` measures its actual canvas mount for resizing/pointer tracking,
not the full viewport: changing surrounding layout must not stretch the 3D face.
Keep the existing composer, mic, transcript, archive and dialog IDs intact.
Verify layout and these interactions with `TMPDIR=/dev/shm node
test/workspace-ui.cjs` (real WebGL, fake conversation), plus the existing
`test/face-composer.cjs`, `test/travel-map-panel.cjs` and notification panel tests.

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
- Both VL53L0X no-return values 8190 and 8191 are invalid, including shared
  cache reads, TypeScript passive reads and the final motor readiness gate.
  Sensor cache/status includes raw millimeters and error detail, so connected
  hardware is not confused with a usable distance measurement. A fresh valid
  target clears the error without reinitialization; recovered measurements do
  not automatically resume a canceled motion plan.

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

- `MUSIC_API_URL=http://100.81.9.49:5555` points to the PC music server root over Tailscale, so changing the Pi Wi-Fi does not require another LAN IP update.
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
- The current PC API is reachable through Tailscale at `http://100.81.9.49:8000/tts` so Pi Wi-Fi changes do not require a new LAN address;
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
- OpenAI conversation defaults to `gpt-5.5` (the deployed device has the same
  model explicitly configured). `OPENAI_REASONING_EFFORT` defaults to `low` for
  GPT-5.5 and GPT-5 aliases/snapshots, shared by streaming, non-streaming and summary
  requests. With the installed SDK the app exposes `low`/`medium`/`high` for
  GPT-5.5, while legacy GPT-5 also accepts `minimal`; unsupported effort values
  fall back to `low`. GPT-5.5 Chat Completions requests with function tools force
  `none`, as required by the live API; non-tool compose/summary calls preserve
  the configured effort. The small SDK compatibility cast is confined to
  `chat-options.ts` because SDK 5.12 predates the `none` literal. Other model families
  retain their own request defaults. The deployed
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

## Proactive Gmail Notifications

- `GMAIL_NOTIFICATIONS_ENABLED=true` starts the local poller in
  `src/cloud-api/gmail-notifications.ts`. It uses the existing Gmail read-only
  grant and `users.history.list` at `GMAIL_POLL_INTERVAL_SEC` (default 30).
  The first successful profile read establishes a baseline and ignores existing
  unread mail. Pagination completes before cursor advancement; transient errors
  retain the old cursor. Expired history (404) rebaselines to the current cursor,
  so mail from an expired history gap may not be announced.
- `MEMORY_DIR/gmail-notifications.json` stores only a hashed account identity,
  history cursor and pending/claimed message IDs, atomically with mode 0600.
  Account changes reset the cursor and queues. Claims are persisted before
  announcement to prevent repeats after restart; an interrupted notice is not
  automatically repeated. It never changes Gmail read/unread labels.
- Notifications wait for idle/image and do not interrupt recording, chat, music,
  camera or approvals. Only still-unread Inbox messages qualify. The monitor
  checks the mailbox account after startup before delivering queued IDs and
  pauses if the web display is not private, just like manual Gmail reading.
- The `gmail_notification` state in `chat-flow/gmail-notification.ts` releases
  wake capture and fetches only the From header (`format=metadata`, `metadataHeaders=From`,
  `fields=payload(headers)`) and announces the sender name or address before
  offering reading and summarization. MIME encoded names are decoded for speech; failed header
  lookup falls back to the generic notice. After the chime/question and TTS
  completion, it starts local RNNoise/VAD recording without a wake phrase.
  Typed replies can interrupt the notice. A local recording interruption or
  silence (`GMAIL_REPLY_TIMEOUT_SEC`, default 10) leaves the exact message ID
  available for a follow-up for two minutes. Declines and unrelated requests
  end that context. Unrelated requests resume normal chat.
- Explicit requests to read the email use sanitized text through TTS. OpenAI
  interprets open follow-up questions using the notice and the previous question
  without the email body. A request for a summary, translation or other content
  fetches the exact message and answers in a separate model call without tools.
  Header questions use metadata. Attachments are skipped. Email text and
  answers do not enter chat history or personal memory; the last short Q&A
  is available in RAM for the follow-up window.
  Capture, ASR and network callbacks are guarded by state/answer ID and abort
  signals; leaving the state cancels capture/downloads/playback. Temporary
  confirmation audio is removed and the email display is cleared on completion.
  Existing drafts/sending are unaffected.
- Build then verify with `node --test test/gmail-notifications.cjs
  test/gmail-notification-flow.cjs test/gmail-read.cjs test/gmail-send.cjs
  test/text-input.cjs test/web-text-input.cjs test/auto-listening.cjs`.

## Gmail Pub/Sub StreamingPull

- `GMAIL_NOTIFICATION_TRANSPORT=pubsub` adds `src/cloud-api/gmail-pubsub.ts`
  to the notification coordinator. It uses the official `@google-cloud/pubsub`
  5.x SDK (Node.js 20 compatible), one gRPC stream, bounded message/byte flow
  control and separate Pub/Sub credentials/ADC. No public HTTP endpoint or
  incoming port is needed. Gmail HTTPS operations still use shared proxy fetch.
- `node scripts/setup-gmail-pubsub.cjs` performs optional loopback PKCE consent
  for a separate Pub/Sub grant, creates/validates dedicated topic/subscription
  resources in the Gmail OAuth client's project, preserves topic IAM/etag while
  granting Gmail's publisher service account, verifies consume permission,
  registers Gmail watch and writes local `.env`. Existing Gmail grant files are
  never overwritten. Pub/Sub API and project IAM permissions are prerequisites;
  an OAuth grant alone is insufficient. Full steps: `docs/gmail-pubsub.md`.
- Real Gmail Pub/Sub events may encode `historyId` as a JSON number. Accept
  nonnegative safe integers as well as decimal strings; reject unsafe numeric
  values and never use the event ID to replace the saved cursor. A string-only
  validator drops real notifications despite passing synthetic string tests.
- A push event is only a sync trigger. Mailbox account hashes are checked and
  no email/event payload is logged. Events ACK only after cursor and pending IDs
  are persisted; transient failures NACK. Events arriving mid-sync force a
  trailing pass before ACK. Duplicate/out-of-order events use existing dedupe.
  Gmail watch responses never overwrite the durable history cursor.
- Watch registration renews daily and before expiration, including after an
  account change. Stream failures close the old client and retry with backoff.
  Healthy push keeps a `GMAIL_FALLBACK_POLL_INTERVAL_SEC=300` periodic sync;
  degraded/unconfigured push keeps the original 30-second polling. Shutdown
  aborts Gmail requests and closes subscription/client without deleting cloud
  resources or stopping watches used across restarts.
- Consent, idle-only delivery, exact-message reading, voice input and privacy
  behavior remain in `gmail_notification`. See `test/gmail-pubsub.cjs`,
  `test/gmail-pubsub-setup.cjs` and notification scheduler/flow tests.

## Device Diagnostics and Confirmed System Control

- Hardware/network extensions: `python/system_inspection.py` provides fixed
  modes `hardware`, `i2c`, `camera`, `wifi`, `lan`, `lan_scan` through
  `runSystemCheck`. No model-provided Python or shell is executed. Hardware
  inventory is passive; I2C scans only approved `SYSTEM_I2C_SCAN_BUSES` (default
  header bus 1), under the same lock as OLED/range workers, without force or
  scanning CSI/HDMI buses. Keep driver-claimed addresses and permission/busy
  errors distinct from absent devices. Camera enumerates rpicam/libcamera
  sensors without capture or stopping the shared worker; codecs are not cameras.
- Wi-Fi scans expose no secrets. LAN discovery is limited to the directly
  connected private /24 through /30 (254 hosts/16 concurrent pings, no ports).
  Native commands retain a five-second timeout; fixed inspection helpers have
  23 seconds, LAN scan 35 seconds. Output is bounded and treated as untrusted.
- `wifi_connect` resolves a saved profile UUID/SSID locally before staging. The
  existing direct-human confirmation is mandatory. `python/system_network.py`
  revalidates profile identity, creates an OS-owned 75-second NetworkManager
  checkpoint before switching, verifies Internet and configured HTTP TTS access,
  then commits or rolls back. A killed bot/worker cannot remove the NM rollback
  deadline. Missing permission/checkpoint prevents the switch. No password is
  accepted through the model; new profiles must be saved locally. Network worker
  timeout is 65 seconds; no mutation retries. Do not change live Wi-Fi to test.
- Test with build, `node --test test/system-tools.cjs
  test/system-confirmation.cjs` and `python3 test/system-workers.py`. Worker
  mutation tests stub subprocess/DBus and never create real checkpoints. Respect
  the user's manual-terminal workflow: do not restart or duplicate their bot.

- `SYSTEM_INSPECTION_ENABLED=true` adds `getSystemCapabilities` and
  `runSystemCheck`. The model chooses/composes checks rather than matching
  Vietnamese question strings. `src/device/system-inspection.ts` contains the
  permission catalogue: fixed system files or fixed executable/argv builders,
  no shell/interpreter, no arbitrary paths, process arguments, service logs or
  inherited application secrets. Results include measurement timestamps. Native
  checks have five-second deadlines and bounded output; at most three checks run
  concurrently. Missing hardware/programs are reported as unavailable.
- Checks cover RAM/swap, CPU/load, thermal zones, filesystem capacity, interfaces,
  DNS plus TLS-verified HTTPS, Bluetooth, actual audio sinks/streams, safe service
  counters, process names/resources, pressure, USB and Pi throttling. A paired
  Bluetooth device is not proof of connection or playback; correlate audio data.
- `SYSTEM_CONTROL_ENABLED=true` adds `requestSystemAction`, which only stages
  reboot/poweroff or service start/stop/restart. `SYSTEM_ACTION_SERVICES` limits
  system service targets (default `bluetooth.service`). No mutation tool is
  exposed that can approve or directly execute proposals. The legacy shell and
  skill tools are not registered while inspection mode is enabled.
- `withSystemTurn` binds staged requests to the active local answer. At the end
  of answer playback, `system_confirmation` reads the frozen action and opens
  local RNNoise/VAD capture. Direct voice/text `Xác nhận thực hiện` or
  `Đồng ý thực hiện` approves; explicit decline/silence cancels. Ambiguous replies
  are not consent. A button or unrelated text/speech cancels and starts a new
  question. Leaving the flow, shutdown and stale answer IDs invalidate requests;
  confirmation ASR is not routed to the LLM or personal-memory learning.
- Proposals expire after two minutes and are consumed before async execution.
  The executor checks validity again immediately before spawn; commands have
  fixed argv, no shell and no automatic retries. Optional `sudo -n` uses existing
  OS permissions without changing sudoers. The web display must be private or
  disabled. This is local device consent, not speaker identity authentication.
  Minimal action results append to `MEMORY_DIR/system-actions.jsonl` mode 0600.
- Setup and limits: `docs/system-control.md`. Build then verify with
  `node --test test/system-tools.cjs test/system-confirmation.cjs
  test/text-input.cjs test/web-text-input.cjs test/auto-listening.cjs`.
  All mutation tests stub child execution; never reboot real hardware to test.

## Registry-Based Device Features and Background Tasks

- `src/core/device-tasks.ts` is the local task engine. Sources and safe features
  are registered adapters, not utterance matching. Tasks configure comparison,
  threshold/unit, poll interval, quiet timeout, total lifetime, one-shot/repeat
  behavior and an optional registered feature on match. Sources run independently
  and share concurrent reads; a slow network check cannot stall distance polling.
  Late reads and queued events are invalidated on cancellation. Stop-all clears
  undelivered notifications even from completed tasks.
- `src/config/device-features.ts` adds discovery/control/create/list/stop tools.
  AsyncLocalStorage binds writes to the current user turn. Tasks start only after
  a valid initial reading. Registry sources cover distance, CPU temperature/load,
  RAM, disk space, reported battery, Internet and task-relative one-off timers.
  Safe features currently cover camera preview on/off and music stop. Existing
  LLM tools remain separately composable; background tasks cannot execute arbitrary
  tools, code, motor commands, email or system-admin operations.
- Up to eight tasks, maximum lifetime 24h (default 1h), quiet timeout default
  120s, normally three distinct fresh samples and 5% repeat hysteresis. Timer
  sources use one sample. Timings and thresholds come from tool arguments.
  Session-only: shutdown cancels tasks and releases hardware; no auto-resume.
- `device_task_event` defers alerts until idle. Quiet-time review pauses sampling,
  speaks then records local RNNoise/VAD consent: stop/yes, continue/no. Silence
  (15s), unrelated speech/text and button interruption stop the reviewed task.
  Review does not pass through the LLM/memory. Camera preview opened by a tool
  remains compatible with wake/button conversation and is restored on idle.
- `python/distance_sensor.py` now owns the shared `Vl53l0x` adapter imported by
  robot_nav. The sensor-only worker has no navigation/motor imports or UART opens.
  An exclusive bus lease prevents double initialization; peers read fresh samples
  from same-user `/dev/shm` cache and take over when the owner exits. Use the
  common I2C lock, finite driver IO/lock timeouts and reject stale/invalid ranges.
  `src/device/distance-sensor.ts` starts/stops it on demand and rejects stale IPC.
- Build then test `test/device-tasks.cjs`, `test/device-task-event.cjs`,
  `test/device-features.cjs`, text-input/auto-listening and existing consent tests.
  Python: `python3 -m unittest discover -s test -p test_shared_distance.py` and
  `python3 -m unittest discover -s test -p test_robot_avoidance.py`. Tests simulate
  sensor/camera/motors; never start navigation just to read distance. Details and
  extension contract: `docs/device-tasks.md`. Preserve manual bot startup.

## User OLED Control and Windows Laptop

- `controlOled` routes through `src/device/oled-display.ts` to the existing worker,
  with readiness/acknowledgments. `python/oled_control.py` keeps manual text,
  expression/mode, expiry and power overrides above normal chat/nav updates.
  Long Vietnamese text pages every three seconds. No second hardware worker.
- `src/device/remote-pc.ts` uses fixed endpoint SSH role keys and pinned host keys.
  `src/config/remote-pc-tools.ts` registers live reads, job status and action
  proposals. Owner-granted routine actions (all catalog apps, URLs, graceful supported
  closes and user-scope winget installs) execute directly in the current private
  conversation. Lock/reboot/poweroff use the frozen `system_confirmation` broker.
  Deep security/account/firewall/password changes require direct consent and
  use the separately confirmed terminal executor when requested. Admin rights do not waive consent.
- `scripts/setup-remote-pc.cjs` provisions `remote/windows-agent.ps1`, policy and
  role keys using owner-provided PASS_WIN only at setup. Runtime SSH gets a
  minimal environment without passwords/API secrets. Forced-command role keys
  refuse general shell/forwarding; the PC verifies RSA approvals and nonce/TTL.
- `remote/windows-desktop.ps1` is manually launched on the actual Windows desktop
  through `C:\Users\Public\ViraRemote\Start-Desktop.cmd`. It discovers the
  interactive user's SID, publishes a bounded app catalog, and consumes signed
  requests. Code/policy are read-only for ordinary users; state/job files use
  creator-owner ACLs and ownership checks. Session 0 SSH is not a visible GUI.
- App open resolves a real Start menu AppID. Installation accepts an exact winget
  package ID and is restricted to current-user scope. General terminal commands
  and explicit admin execution now use a separate confirmed executor; normal
  file edits/deletes use guarded APIs. Mouse/keyboard automation is not exposed.
  Missing permissions are reported, never bypassed or retried.
  A queued job is not completion; getRemotePCJob reads the actual result.
- Details: `docs/remote-pc.md`. Build, then test `test/remote-pc.cjs`,
  `test/oled-control.cjs`, system confirmation regressions and Python
  `test/test_oled_control.py`. Do not run real changes or duplicate the user's bot
  during verification.

- Remote requests carry signed authorization (`policy_routine` or `human_confirmed`).
  Windows policy independently restricts routine actions; model approval flags
  cannot broaden them. New installed app names use the live Windows catalog.


## Remote File Analysis and Terminal

- `src/config/remote-file-tools.ts` exposes private list/read, UTF-8 create/write,
  instruction-based edit, single-file recycle and confirmed PowerShell commands.
  `remote/windows-files.ps1` enforces protected paths, reparse/ADS denial,
  bounded reads, SHA256 preconditions, backup-before-replace and Recycle Bin.
  Ordinary file changes use owner standing permission; ALL general terminal
  scripts require frozen direct consent, with admin privilege explicitly shown.
- `terminal` runs only in a non-elevated desktop session; `terminal_admin` runs
  in the already-authorized SSH admin account after consent. Foreground wait is
  20 seconds with capped output and best-effort process-tree termination. It is
  not an OS sandbox and does not undo effects or guarantee detached-child cleanup.
- `src/device/remote-file-content.ts` plus `python/extract_remote_file.py` extract
  text/DOCX; PDF uses installed `/usr/bin/pdftotext`. Limits: 1 MiB read, 24000
  text chars, PDF 30 pages, UTF-8 writes 48000 bytes. Scans need OCR; PDFs/DOCX
  are read-only. Known secrets are redacted; flagged files are not rewritten.
- OpenAI routes file tool calls and job results into separate no-tools analysis
  in `src/cloud-api/remote-file-analysis.ts`, skips concurrent side-effect calls,
  and excludes file/terminal turns from transcript/personal memory. Instruction
  edits also use a separate no-tools generation before a guarded file write.
- Queue/request/result files containing user data use creator-only plus paired
  desktop/SSH/Admin/SYSTEM ACLs, applied at creation. RPC requests remain signed,
  expiring and one-use. Policy routine grants never include terminal/admin.
- Windows fixtures: `test/windows-files.ps1`; extraction tests:
  `test/remote-file-content.cjs`, `test/test_remote_file_extraction.py`; broker
  tests in `test/remote-pc.cjs`. Tests must never operate on real user data or
  run disruptive terminal commands. See `docs/remote-pc.md` for limitations.

## BMP180 Environment Sensor

- `python/bmp180.py` performs one targeted 0x77 temperature/pressure conversion,
  verifies compatible chip ID 0x55, applies EEPROM calibration using Bosch's
  integer compensation, and rejects invalid/out-of-range values. BMP085 shares
  this protocol; do not assert unique model identification from the ID alone.
- Whole conversion uses the existing finite I2C lock shared with OLED/VL53L0X;
  no bus scan, sensor reset, motors, or extra persistent process. smbus2 is the
  only driver dependency. `src/device/environment-sensor.ts` coalesces reads,
  caches for <=1 second, validates timestamps and caps worker runtime at 4 sec.
- `readEnvironment` reads sensor temperature, local absolute pressure, estimated
  altitude from a stated sea-level reference and optional sea-level pressure
  from a known elevation. Parameters do not silently persist calibration.
  Pressure trend requires >=3 real samples spanning >=60 sec, capped to 3600
  observations/six hours in memory; there is no unattended sampling by default.
- Task sources: bmp180_temperature_c, bmp180_pressure_hpa,
  bmp180_altitude_estimate_m. Distinguish sensor vs CPU/room temperature and
  calculated altitude vs real height; no humidity/air-quality/definite weather
  predictions. Near-board heat and weather affect readings/derived altitude.
- Config: BMP180_ENABLED=true, BMP180_I2C_BUS=1, BMP180_OVERSAMPLING=3,
  BMP180_SEA_LEVEL_HPA=1013.25. See docs/bmp180.md and tests
  test/environment-sensor.cjs, test/test_bmp180.py plus device task regressions.


## Live Environment Web Card

- `web/whisplay-display/environment.js` renders the dedicated main-page BMP180
  temperature/pressure/estimated-altitude card. Polls `/api/environment` every
  five seconds only while visible; no overlapping fetch, 6.5-second abort,
  cancellation/generation checks on hide/resume and stale-value expiry at 15 sec.
  Unavailable/disabled/stale data clears numbers instead of looking current.
- `src/device/web-environment.ts` coalesces requests and caches both successful
  reads and failures for five seconds across tabs. The route in web-display.ts
  uses existing authentication plus no-store; it returns no secrets/OS diagnostics.
  No server sensor timer is added. The reference pressure and sample time are
  shown; negative calculated altitude remains valid as an estimate, never GPS.
- Tests: test/web-environment.cjs (DOM polling/state, reader cache and authenticated
  HTTP route), test/environment-sensor.cjs, test/web-text-input.cjs. Do not start
  another chatbot instance or motor workers to verify this UI.

## Gmail Network Selection

- `src/cloud-api/gmail-fetch.ts` wraps the existing proxy fetch for Gmail OAuth,
  read and send requests. Direct connections use an IPv4 Undici agent, avoiding
  premature Happy Eyeballs timeouts on this Pi's unreachable IPv6 route.
  Hostnames/DNS and TLS verification remain unchanged. Explicit proxy settings
  take precedence; `GMAIL_FORCE_IPV4=false` restores default address selection.
- Pre-send non-Gmail errors log only a sanitized error code, never mail/token
  contents, and state that preparation failed before the send request. Send POST
  transport errors remain ambiguous, never auto-retry or tell the user it is
  definitely unsent. Do not send a real test email when diagnosing connectivity.
- Build, then test test/gmail-fetch.cjs, test/gmail-send.cjs and Gmail read/
  notification regressions. Live checks may refresh authorization and read the
  profile without logging the account address, token or email contents.

## Active OpenAI Cost Profile

- Owner-selected runtime model is `gpt-5.6-luna` with
  `OPENAI_REASONING_EFFORT=none`. Do not silently substitute another model.
  `chat-options.ts` handles Luna reasoning separately from GPT-5.5 compatibility;
  none/low/medium/high/xhigh/max are documented for Luna. SDK 5.12 compatibility
  casts are scoped to the options boundary. Existing GPT-5.5 regression cases
  remain intentional; do not force its function-tool rule onto Luna.
- Model access is verified on the configured account; verify chat, streaming
  tools and JSON output with synthetic inputs after changing models. Tests:
  test/openai-chat-options.cjs and private-file/Gmail regression tests.


## Gmail Read vs Draft Routing

- `src/cloud-api/gmail-intent.ts` recognizes explicit mailbox read/search intent
  independently of draft context. `handleGmailSendTurn` returns immediately on
  those requests even when a draft exists or the model asks to prepare one;
  it keeps the draft but disables shorthand sending after the topic switch.
- OpenAI mailbox-read turns expose only `readGmail`, force that tool when present,
  and omit `prepareGmailDraft`. Reads still use the existing isolated no-tools
  summary and exclude mail contents from history. Preserve senders, numbers and
  units in the actual request; never turn a request to check mail into an email
  draft using a previous conversation answer. Explicit draft-review phrases stay
  with the draft controller. Compound read/reply flows must preserve existing
  separate human confirmation before sending.
- Tests: test/gmail-intent.cjs, test/gmail-send.cjs (including the reported OpenAI
  credits query with active/absent drafts), test/gmail-read.cjs (read-only tool
  exposure/forced routing, no concurrent side effects and no content persistence).

## Default Sink Volume and Music Conversation Pause

- Volume tools use pactl get/set-sink-volume @DEFAULT_SINK@ by default, with
  bounded execFileSync argv calls and percent validation; no Speaker control is
  assumed. Plugin reads ctx.env.VOLUME_BACKEND; explicit amixer retains legacy
  mixer mapping. Exact targets such as "lên 14%" use setVolume; relative
  increase/decrease accept amount in percentage points (default 10).
- Native music on ALSA default/pulse output pauses via SIGSTOP for microphone capture
  instead of discarding its decoder, current track or playback position. TTS is
  restored while recording. During an ordinary answer, music resumes quietly
  alongside TTS through MusicDucker; completion restores its exact stream volume. A resume revision prevents a
  delayed release from resuming during a newer question. Explicit stop clears
  paused state; replacement tracks and shutdown continue/terminate stopped
  children so they cannot survive cleanup. Raw hardware ALSA/browser playback
  retain prior stop behavior because holding those devices can block TTS.
- Tests: test/volume.cjs, test/api-music.cjs, test/text-input.cjs,
  test/auto-listening.cjs. Do not alter the user's current volume or launch
  audible test playback/a duplicate bot while validating this change.


## Music Alongside Spoken Replies

- `src/device/music-ducker.ts` controls only Pulse sink-inputs whose
  application.process.id matches the native music child. Saves original raw
  channel volumes, uses zero during mic capture, MUSIC_DUCK_PERCENT (default 60)
  during answers, then restores exact originals. It never changes default-sink
  volume or TTS streams. PID/index checks and serialized guarded commands prevent
  stale operations from altering replacement streams. No match falls back to
  the existing pause/resume behavior rather than ducking unrelated sound.
- `ChatFlow` starts quiet background music in answer state. Decoder progress
  continues privately but lyrics/progress cannot overwrite speech text. New mic
  capture pauses/mutes again; explicit stop/replacement cancels restoration.
  Background decoder failures during conversation do not retry at full volume.
  If restoration fails, stop that stream and keep speech available.
- Tests: test/music-ducker.cjs, API music mock conversation tests and existing
  volume/chat-flow/TTS regressions. Use fake processes or a generated silent
  stream for validation, never alter the user's existing master/other streams.

## Composable Robot Motion Plans

- `runRobotMotion` accepts bounded ordered steps (forward, left/right, wait,
  simulation-only backward), durations, estimated turn angles/distances, and
  repeats. `getRobotMotionCapabilities` is hardware-free discovery;
  `getRobotMotionStatus` reads accepted/running/completed/blocked/stopped/error.
  getDeviceFeatures advertises the dedicated executor; generic background task
  rules still cannot drive motors. Parameters come from intent, not fixed phrases.
  The tool reply distinguishes plan acceptance from physical movement: a response
  with `motion:S` does not establish that wheels started. Status must support any
  claim of actual motion or completion.
- The motion tool observes the same accepted plan for up to eight seconds before
  replying, so immediate sensor blocks and short-plan completion reach the model
  without an optional follow-up status call. Blocked/error/stopped outcomes return
  a tool error with the actual step/reason; waiting remains explicitly unconfirmed.
  Observation never restarts movement and stops on a stale turn or replacement
  plan. Test with `node --test test/robot-motion-outcome.cjs` after building.
- TypeScript validates structure, current private device turn and startup
  freshness before sending `motion_sequence` through the existing sole UART
  worker. `python/motion_sequence.py` validates the entire expanded plan: 32
  input steps, 64 expanded steps, repeats 1–5, 0.05–10 sec per step, <=60 sec
  total, plus a hard 60-second wall-clock limit after the first step starts.
  Turns default to estimated 90 degrees; degrees/meters use configured
  turn rate/speed, never claim encoder/IMU accuracy. No arbitrary Python/shell.
- `RobotNavigation` executes cooperatively in the 80-ms loop, STOP between
  steps and at completion, with >0.5-sec loop-gap cancellation. By default,
  physical motion requires valid VL53L0X and respects front range/camera obstacles;
  the direct-motion distance opt-out is documented below. Plans cancel on required
  sensor/vision loss or motor error. Initial readiness can
  wait up to 3 sec while stationary. It does not silently reroute/retry a plan.
  Rear/swept-area coverage is not supplied by the front sensor; physical reverse
  is rejected. Contradictory simulation+enabled-motor configuration is rejected.
- User button/wake interruption stops an active/pending plan without starting an
  idle worker. Explicit stopRobot/dashboard stop remains available. Mapping and
  other plans cannot overwrite active sequences; manual motion clears the saved
  map-node anchor. Worker close sets idle/cancels while locked before closing UART.
- `ROBOT_MOTION_DISTANCE_STOP_ENABLED=false` disables only the front range
  threshold stop for direct user motion sequences, per the owner's preference.
  Mapping/navigation retain their range threshold. Camera obstacles, missing
  valid range, STOP, timing bounds and watchdogs still apply. The default is true.
- `ROBOT_MOTION_REQUIRE_DISTANCE_SENSOR=false` removes the VL53L0X availability,
  valid-reading and proximity checks from direct user motion sequences entirely.
  The owner currently uses this with `ROBOT_VL53L0X_ENABLED=false` because the
  sensor is no longer in use. Camera checks, interruption, timing limits and final
  STOP remain active. Autonomous mapping/navigation still use their own distance
  requirement. Defaults require the sensor. Test absent/invalid/close readings,
  full sequence completion and camera/interruption with fake hardware only.
- Tests `test/robot-motion.cjs`, `test/test_motion_sequence.py` and existing robot
  avoidance tests use fake UART, sensors and clocks. Never start the actual
  robot worker, move real wheels, or enable motors for tests. Existing sessions
  need one initial manual restart into the supervised launcher; never duplicate
  the bot. Later code reloads are managed by that launcher.
- Regression tests cover forward 3 seconds, estimated right 90 degrees, forward
  another 3 seconds, and automatic final STOP using fake clocks/UART. Missing
  duration on a later forward leg must be clarified before submitting the plan.
  `ROBOT_INTENT_LIVE_MODEL=1 node --test test/robot-motion-intent.cjs` tests the
  model's follow-up interpretation with all robot execution mocked. It must not
  issue a concurrent stopRobot to implement the final stop. Also run
  `test/distance-service.cjs` and `test/test_shared_distance.py` for 8190/8191
  rejection, invalidation of old samples and recovery with valid data.

## Documents, Charts and Timetables

- `src/documents/` validates and persists structured content in `data/documents`
  (or `DOCUMENTS_DIR`), preserved by startup cleanup. `createDocument` uses the
  conversational model's actual content and produces Word DOCX plus PNG previews
  through `python/render_document.py`. No model-generated code executes.
- Supports paragraphs, tables, weekly schedules and bar/line/pie charts. Schedule
  days are 1=Monday through 7=Sunday with HH:mm intervals. Overlapping times fail
  before rendering. Data is bounded, numbers must be finite; missing user data
  needs clarification or explicit proposed/example labeling. Tables in Word/web
  retain all rows; the LCD image is a compact preview. Schedules do not create
  reminders automatically. `getDocument` retrieves structured content for edits.
- The authenticated `/documents.html` viewer renders data via DOM text nodes,
  shows numeric chart data, downloads Word and offers Google export. The main web
  display embeds the latest document, and the LCD uses a portrait PNG through
  the existing image display flow. APIs are under `/api/documents`; private web
  access is required. UUIDs/fixed artifact names and no-follow reads bound access.
- `exportGoogleDocument` converts the generated DOCX to native Google Docs using
  Drive multipart upload and `drive.file`. Permission is separate from Gmail:
  `node scripts/authorize-documents.cjs` uses the existing Desktop client and
  stores `google-documents-credentials.json` in MEMORY_DIR. Enable Google Drive
  API first; an SSH loopback forward of port 8767 is needed from another PC.
  No full-Drive permission or public sharing. Published documents reuse the same
  ID; uncertain creates only reconcile by the stable app property and never
  automatically retry the POST. Cloud failure preserves the local Word/preview.
- `DOCUMENTS_ENABLED=false` disables these tools/APIs;
  `GOOGLE_DOCUMENTS_ENABLED=false` disables cloud export only. Dependencies are
  in `python/requirements-documents.txt` and the main Python requirements.
  Build and verify with `node --test test/documents.cjs test/document-tools.cjs
  test/google-documents.cjs test/document-routes.cjs` (cloud is mocked; no real
  upload or hardware commands). Local examples use explicitly labeled data.

## Generated Features and Automatic Reload

- `src/features/` implements reusable generated JavaScript in QuickJS WASM,
  inside disposable Node workers. Never replace this with Node eval/vm or expose
  require/process/environment/network/fs/child_process to generated code.
- `developGeneratedFeature` uses a separate no-tools OpenAI request, validates
  a permission manifest and runs 2–8 mock-only tests. One repair attempt is
  permitted. Only passing revisions are saved under `data/features`, which
  startup cleanup must preserve. Do not execute real hardware during development
  tests. New functions compose APIs and JavaScript; no fixed utterance mapping.
- `runGeneratedFeature` starts a bounded job with explicit capability grants;
  inspect status before claiming completion. No generated motor/admin/remote-shell
  access. All host calls recheck job state and use the existing trusted executors.
  Workspace writes are private, size bounded, with path/link checks. Artifacts
  are authenticated downloads with CSP sandbox and nosniff, never served as HTML.
- Generated result data gets a no-tools summary and is excluded from saved
  conversation/memory. It must not trigger other tools. Long jobs use local
  sleeps/sampling and notifications, not repeated LLM requests. Jobs do not resume
  automatically on bot restart. Stop APIs cancel workers and future effects.
- `requestLocalSystemCommand` stages an exact immutable command, hash and admin
  flag through the same separate direct-human confirmation broker. All general
  host commands require confirmation, regardless of privilege. There is no model
  approve/execute tool. Execution uses existing sudo permission if requested,
  clean environment, GNU timeout, one-shot expiry/currentness checks and an audit
  hash; never pass secrets or automatically retry configuration changes.
- `run_chatbot.sh` and `npm start` use `scripts/chatbot-supervisor.cjs`. It checks
  port ownership and takes a singleton lock before opening the bot. It builds
  changes into a candidate directory without deleting the running dist, validates
  TypeScript output/JavaScript scripts/Python syntax, waits for idle chat/jobs/navigation, stops the
  old process and then promotes/restarts. Failed validation keeps the old bot;
  immediate startup failure can restore the prior TypeScript build only.
  Source Python/web or OS changes are not promised full automatic rollback.
- `CHATBOT_AUTO_RELOAD=true` and `GENERATED_FEATURES_ENABLED=true` default on.
  `.env` changes and generated data/artifacts are excluded from reload watching.
  Installed revision changes use a dedicated reload marker. Ctrl+C shuts down
  rather than starting a restart loop. Existing manually launched bots require
  one initial manual restart into the new launcher; never create a duplicate.
- Read `docs/generated-features.md`. Build then run
  `test/generated-features.cjs`, `test/chatbot-supervisor.cjs`, system-confirmation
  and conversation/privacy regressions. Use mock processes for reload and no real
  hardware or administrative commands. A model-only synthesis check may use an
  isolated temporary store and pure computation, never actual device effects.

## Zalo Web PC Controller

- `remote/zalo-agent/` is a standalone Node 20+ Playwright program installed on
  the Windows PC by `scripts/setup-zalo-pc.cjs`. It binds the configured Tailscale
  IPv4 on port 8766, authenticates bearer requests, and runs a dedicated persistent
  Chromium profile. `Start-Zalo.cmd` runs on the interactive desktop for QR login.
- `src/config/zalo-tools.ts` registers contact search, send and job status when
  `ZALO_ENABLED=true`. `withZaloTurn` in the answer flow rejects stale callbacks
  and shares one request ID across duplicate calls within a turn. Pi network
  uncertainty never retries a POST. The PC serializes browser jobs, persists IDs
  before accepting, marks uncertainty before Enter, and never replays sends.
- Search/open accepts a partial person/group name. `openByQuery` compares visible
  conversation names ignoring case/accents and opens only one matching result.
  Multiple results or a list over the 30-row cap return `needs_selection` without
  clicking. Message/file search hits are not conversation candidates. The Pi keeps
  the candidate names for five minutes as transient selection context and blocks
  opening/reading/sending from that ambiguous result in the same turn. A later
  owner choice can be an ordinal or name, resolved by the model. A uniquely chosen
  full name uses `exact:true` for opening, so a name that prefixes another result
  can still be selected. Duplicate identical names remain ambiguous.
- Typing/sending/reading still requires the resolved exact displayed name and
  verifies the conversation header before typing and again before sending.
  It clicks the editor and waits
  for Zalo to enable contenteditable before filling. A locked editor blocks sends
  with a specific error. An explicit `send` clears/replaces existing editor text
  with the requested message after recipient verification, per the owner's
  preference. Prepare-only diagnostics still preserve unrelated drafts.
  `editable-text.cjs` reads Chromium contenteditable text structurally: empty
  block caret `<br>` elements are not extra paragraph characters. Draft and
  outgoing verification share this reader, normalize CRLF/NBSP encodings only,
  and preserve interior spaces and blank-line counts. Filling waits for two
  matching reads before the separate pre-send verification. Outgoing success
  requires a new matching own bubble and an empty editor; uncertain sends never
  replay. The exact 542-character Madara failure is in `test/zalo-editor.cjs`
  alongside multiline, Unicode, mutation, existing-draft and idempotency checks.
  Always include the helper in the PC install bundle.
  `sent` confirms a newly observed outgoing bubble, not delivery/read receipts.
  Selectors are configurable because Zalo Web markup can change. Details and
  setup are in `docs/zalo-web.md`.
- Authenticated `POST /api/zalo/check-draft` compares the current draft with
  supplied recipient/text without changing it. It returns match/length/structure
  diagnostics, never the raw draft body. A queued `prepare` action fills and
  verifies a draft without Enter and is not registered as an LLM sending tool.
  It refuses an existing nonempty draft. This supports actual-PC validation
  without a real message. Chromium profile persistence does not guarantee that
  Zalo retains an unsent draft across restarts; do not claim otherwise.
  Prepare-only calls can reuse an unchanged draft owned by this browser instance.
  Explicit send jobs instead pass `replaceExisting:true`, clear existing text,
  fill the exact requested text and reverify. An earlier `failed` job (before
  Enter) can be tried once on a new direct owner request. Same-turn duplicates
  and uncertain outcomes never create another send POST.
- A request that explicitly selects Zalo bypasses automatic Gmail draft handling,
  including an older draft in RAM. Mixed Gmail/Zalo requests go through the main
  conversational planner. Pure Zalo turns exclude Gmail tools through tool
  follow-ups. They disable shorthand confirmation of an unrelated Gmail draft.
- Conversation content is cataloged by ID, original question and a preview for
  the model to resolve semantic references across turns. The catalog retains up
  to 12 answers/64000 characters for 30 minutes in RAM and clears on conversation
  reset. Zalo operation outcomes are excluded structurally, without topic or
  error-phrase matching. Private reads/summaries never enter this catalog.
- `OPENAI_API_MODE=auto` selects Responses for GPT-5.6 tool-enabled turns so
  `OPENAI_TOOL_REASONING_EFFORT=low` can plan across calls. Legacy Chat
  Completions rejects reasoning with these tools. `response-turn.ts` translates
  existing messages, images and function outputs, keeps streaming text incremental
  and returns calls only from completed responses. Encrypted reasoning is replayed
  from a bounded in-memory cache keyed by call IDs; it is excluded from chat
  transcripts. Requests use `store:false`. Other model routes stay as before;
  `OPENAI_API_MODE=chat` explicitly selects the legacy endpoint.
- `prepareZaloMessage` stages content without contacting the PC. It and
  `sendZaloMessage` take exactly one of `source_id`, `draft_id`, or `message`.
  The main model selects the intended source/topic or the staged draft using
  conversation history; the obsolete `use_previous_answer` shortcut is rejected.
  Retargeting a draft preserves its exact text across failed contact searches.
  The active draft is supplied as transient context on each tool follow-up, and
  pending Zalo work or a recent lookup defers generic Gmail drafting to the
  conversational planner. Recent operations retain only ID/action/recipient/
  status, never replacing the source content, including search-only failures.
  Per-recipient send IDs stay with the draft across turns, so uncertain sends
  only query the existing job. Drafts expire after 30 minutes and never execute
  automatically. Missing/expired sources, stale turns, mixed content choices and
  content over the 2000-character message limit fail before dispatch. Exact
  `My Document` / `My Documents` aliases map to the canonical self-chat name;
  other names retain exact matching.
- Verify with `test/zalo-context.cjs`, `test/zalo-tools.cjs`, `test/gmail-send.cjs`
  and `test/gmail-intent.cjs`. Optional `ZALO_CONTEXT_LIVE_MODEL=1 node
  test/zalo-context.cjs` exercises the configured model against a missing contact,
  recipient changes, uncertain sends and an intervening topic. All Zalo effects
  remain mocked and mail has no delivery implementation in this harness. Add
  `ZALO_CONTEXT_STREAM=1` for a streaming semantic evaluation. Check translation,
  reasoning replay and interrupted-stream safety with `test/openai-response-turn.cjs`.
- Tests must intercept all browser traffic and use fake contacts. Never send a
  real Zalo message for testing unless the owner names the test recipient and
  authorizes its content. Build and run `node --test test/zalo-agent.cjs
  test/zalo-tools.cjs`, with local Chromium and the standalone dependencies.

- Zalo tools now also include bounded conversation/history reads, loaded unread
  previews, phone lookup, profile state, friend requests and blocking. Read tools
  are registered for the OpenAI backend. Its private result branch intercepts
  `readZaloConversation`, `listUnreadZalo` and `getZaloJob`, analyzes message data
  in a separate no-tools completion, skips co-emitted actions, and omits the read
  and summary from subsequent context/history. ChatFlow skips personal memory
  writes for those turns. PC read bodies stay in RAM for up to five minutes and
  are stripped from durable job files, including after restart.
- Friend/block actions require an explicit owner request and a unique matching
  profile, with optional verified phone. They persist uncertainty before the
  first potentially mutating click and never replay it. Existing request/friend/
  blocked markers avoid duplicate changes. UI selectors are configurable and
  missing/ambiguous UI fails closed. Owned dialogs are dismissed with Escape
  before subsequent operations. New checks are `test/zalo-features.cjs` and
  `test/zalo-privacy.cjs`. Tests must use fake contacts and intercepted pages.

## Direct public website reader

- `src/config/website-reader-tools.ts` registers `read_website` and
  `read_web_document` through web-search.ts. The LLM prompt directs named-site
  notice/calendar requests to these tools; search snippets cannot prove absence.
- `python/web_reader.py` follows bounded same-host HTML links and public file
  attachments/embedded images, extracts PDF/Office text and runs local Vietnamese
  OCR. Tall merged calendar cells include aligned header context; always check
  year/cohort/column alignment, and preserve partial/OCR warnings to the user.
- Network guards reject private/local targets on each redirect; no .netrc or
  browser credentials. Budgets cap URLs/time/download bytes/Office expansion.
  Scan PDFs cover only first two pages; text PDFs first 30 pages. No-match and
  incomplete scans must never become a claim that a notice does not exist.
- OCR binaries/data and temporary extraction live on USB `whisplay-web/`.
  This task also moved TTS scratch `data/tts` to USB `whisplay-runtime/tts` with
  its old path retained as a symlink; never migrate MEMORY_DIR/OAuth blindly.
- See docs/website-reader.md and test/test_web_reader.py. Tests use fixtures and
  fake HTTP/OCR, with separate real VKU evidence saved under USB whisplay-web/.

## In-conversation web chat history

- `chat-history.js` renders user/assistant turns directly in the conversation
  workspace, using private GET `/api/memory/chat`. USB archive is the source;
  no transcript is copied into localStorage or IndexedDB. Existing LCD/status
  rendering stays separate and does not overwrite chat bubbles on idle.
- The archive `chat` action returns the latest 20 turns in chronological order,
  with a stable (at,id) older cursor, text prefixes and full-length metadata.
  Long messages page through `/api/memory/turns/:id`; prefix limits are a UI
  transfer bound, never archive retention. All memory responses use no-store.
- Successful archive mutations emit metadata-only `chat_changed` WS events
  through the authenticated WebDisplayServer and private-web guard. Save events
  refresh live text; edits/deletes invalidate loaded windows, and opted-out
  private tool turns get only a transient live display. Unsubscribe on close.
- Stream chunks update one existing bubble; older-message scroll position and
  unchanged DOM nodes are preserved. Reconnect/reload fetches USB history again.
  Mobile keeps the composer visible; older conversations use the selector and
  the existing memory panel for full search. Missing USB is reported visibly.
- Verify after build with Python archive tests, `node --test
  test/memory-archive.cjs test/web-text-input.cjs`, and Chromium
  `TMPDIR=/dev/shm node test/chat-history-panel.cjs`. Browser fixtures contain
  no personal conversations; cover paging, streaming, source-link safety,
  reload, scroll preservation, private purge and desktop/mobile layouts.
- VIRA's web eyes (`#viraEyes`) live in `.conversation-identity`, outside the
  legacy `.header-visual-row` that chat history hides. `updateViraEyes` maps
  device status to idle/thinking/listening/answering/sleep/error; updates must
  never hide the face when history exists. Reduced-motion disables animation.
  `test/chat-history-panel.cjs` verifies visibility and state changes on both
  desktop/mobile without overwriting conversation messages.

## Immersive 3D face mode

- Main web display defaults to `body.face-mode`: fullscreen `#faceStage`, with
  chat/utilities hidden until `#displayModeToggle` is pressed. Toggle restores
  the existing complete chat workspace; no conversations are cleared. Escape
  returns to the face unless a dialog/popover is open. No transcript in storage.
- `face-avatar.js` renders a procedural Three.js robot with separate shell,
  visor, eyes, brows and mouth. It reads metadata-only `vira-face-state` events
  from app.js, plus the latest cached status for module-load/reconnect races.
  Thinking/listening/answering/music/sleep/error and reply emoji affect the pose.
  Mouth motion is a status animation, not phoneme-level lip synchronization.
- Three.js r170 is vendored locally under web/vendor with MIT license and npm
  SHA512 provenance. No runtime CDN or model download. Cap at 30 FPS/render
  resolution, pause hidden tabs/chat mode and honor reduced motion. Portrait
  camera must fit the whole head; WebGL failures keep a CSS face and controls.
- Face hold-to-talk uses the existing press/release path through
  `vira-face-button`, including pointer cancel, key release and window blur.
  Test real WebGL, mode switching, voice button and history with
  `TMPDIR=/dev/shm node test/chat-history-panel.cjs` (SwiftShader in CI).

## Speech-driven face and temporary transcript

- `device/speech-visual.ts` emits ephemeral turn text and 20ms RMS audio energy
  envelopes to authenticated/private web clients via `speech_visual` messages.
  `audio.ts` wraps actual TTS playback start/end, with cancellation generations;
  envelope preparation cannot revive stopped audio. WAV PCM/float is local;
  other encoded TTS uses bounded SoX decoding. No raw audio upload is added.
- Browser speaker playback uses an AnalyserNode on the actual source, so pauses,
  autoplay blocking, cancellation and onended drive silence. Pi speaker mode
  uses the same TTS buffer's energy timeline. This is audio-energy lip sync,
  not phoneme/viseme alignment. Mouth motion no longer uses synthetic sine waves.
- `states.ts` begins the question/answer overlay after ASR/text input and clears
  it after the complete multi-chunk reply finishes, or when interrupted. It is
  not persisted to browser storage; private opted-out tool content remains live
  only. Websocket reconnect snapshots include only the active turn/playback;
  stale turn completion must never clear a newer question.
- `face-avatar.js` adds softened, asynchronous gaze shifts and voice-linked head
  motion. Upper-right transcript pins the question with a scrollable answer;
  it clears after reply completion, cancellation or disconnect.
- Test `node --test test/speech-visual.cjs test/stream-responsor.cjs` plus
  `TMPDIR=/dev/shm node test/chat-history-panel.cjs`. Synthetic silence/tone
  verifies mouth energy and browser tests check overlay timing and clearing.
- Face mode includes `#faceComposer` on the right (above the mode switch on
  mobile). `face-composer.js` uses app.js `submitChatText`, so typing has the same
  interruption and validation path as the full chat. Drafts stay synchronized
  in memory across both composers; disconnected sends preserve drafts, disable
  only Send, and no browser storage is used. Enter sends, Shift+Enter/IME do not.
  The existing faceTalk hold-to-speak button sits inside this compact composer.
  Verify the compact composer independently with
  `TMPDIR=/dev/shm node test/face-composer.cjs` (no WebGL required).
