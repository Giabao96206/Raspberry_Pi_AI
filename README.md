# VIRA — Raspberry Pi AI Assistant

**English** | [日本語](README.ja.md)

A voice-enabled AI assistant developed primarily for the Raspberry Pi 4 Model B.

[![GitHub](https://img.shields.io/badge/GitHub-Raspberry__Pi__AI-181717?logo=github)](https://github.com/Giabao96206/Raspberry_Pi_AI)
[![License](https://img.shields.io/badge/License-GPL--3.0-blue)](LICENSE)

## Project Overview

VIRA is an AI assistant based on PiSugar's [Whisplay-AI-Chatbot](https://github.com/PiSugar/whisplay-ai-chatbot), adapted primarily for Raspberry Pi 4 Model B. It combines automatic speech recognition (ASR), large language models (LLMs), and text-to-speech (TTS) for conversational interactions, with an optional hardware configuration that does not require a Whisplay HAT.

The project studies and extends the original implementation, adapting audio input/output, Vietnamese wake words, music playback, external displays, cameras, and robot integration to the target environment. Not every configuration or feature has been verified on physical hardware.

## Key Features

| Feature | Implementation / configuration |
|---|---|
| Speech recognition | Gemini, Whisper, whisper.cpp, Sherpa-ONNX, Vosk, and others |
| AI conversation | Gemini, OpenAI, Claude, Ollama, and others |
| Text-to-speech | Gemini, Saydi, Piper, OpenAI, and others |
| Voice activation | Vietnamese wake phrases using Sherpa-ONNX (e.g., Alo VIRA) |
| Audio input/output | Configurable ALSA devices, external microphones and Bluetooth speakers |
| Music playback | External Music API, local player, lyrics display |
| Display | Web Display, external I2C OLED, optional Whisplay HAT |
| Camera | Image capture and analysis through compatible AI services |
| Knowledge retrieval | RAG knowledge indexing and retrieval |
| Robot integration | Arduino, distance sensors, navigation and simulation |

These features have implementations or configuration options in the repository. Suitable models, APIs, drivers, and peripherals must be prepared separately as required.

## Target Hardware

| Model | Role |
|---|---|
| Raspberry Pi 4 Model B | Primary development target |
| Raspberry Pi 5 | Candidate for heavier workloads and local AI; requires separate validation |
| Raspberry Pi Zero 2 W | Original upstream target; extended features have not been verified |

### Recommended Raspberry Pi 4 Configuration

- Raspberry Pi 4 Model B (4 GB RAM or more recommended, depending on workload)
- Raspberry Pi OS 64-bit (Bookworm assumed)
- microSD card, 32 GB or more recommended
- Stable USB-C power supply (5 V / 3 A) and cooling
- ALSA-compatible microphone (USB, I2S, or compatible audio HAT)
- Bluetooth or wired speaker
- Wi-Fi or Ethernet

Optional peripherals include Google Voice HAT or other audio hardware, an I2C OLED (SSD1306), CSI/USB camera, VL53L0X distance sensor, and Arduino. Follow the device-specific driver and wiring instructions. Whisplay HAT and PiSugar batteries are not mandatory.

For Pi 4, a cloud LLM combined with lightweight local speech recognition is recommended. Fully offline processing speed and memory consumption depend on the model and available RAM.

## System Architecture

```mermaid
flowchart TD
    A[Microphone / Web Audio] --> B[Wake Word / Audio Capture]
    B --> C[ASR]
    C --> D[ChatFlow / LLM]
    D --> E[TTS]
    E --> F[Speaker]
    D --> G[Tools / Plugins]
    G --> H[Music / Knowledge / Camera / Robot]
    D --> I[Web Display / OLED]
```

## Installation

### 1. Clone the Repository

```bash
sudo apt update
sudo apt install -y git curl alsa-utils
git clone https://github.com/Giabao96206/Raspberry_Pi_AI.git
cd Raspberry_Pi_AI
```

### 2. Install Dependencies

```bash
bash install_dependencies.sh
source ~/.bashrc
node -v
python3 --version
```

The existing installer prepares Node.js 20, Python libraries, SoX, FFmpeg, and other dependencies. It also enables SPI and installs packages into system Python using pip, so review [install_dependencies.sh](install_dependencies.sh) before running it. Node.js 20 is the version specified by the existing script; migration to a maintained Node.js release requires separate validation.

The npm registry can be customized if needed (the official registry is the default).

### 3. Configure Environment Variables

```bash
cp -n .env.template .env
chmod 600 .env
whisplay configure
```

Alternatively, edit the file with `nano .env`. ASR, LLM, and TTS default to test providers, so select actual services before use.

#### Pi 4: Example Configuration with Gemini and Web Display

```dotenv
ASR_SERVER=gemini
LLM_SERVER=gemini
TTS_SERVER=gemini
GEMINI_API_KEY=your_api_key
GEMINI_MODEL=gemini-2.5-flash

WHISPLAY_DEVICE_ENABLED=false
WHISPLAY_WEB_ENABLED=true
WHISPLAY_WEB_HOST=127.0.0.1
WHISPLAY_WEB_PORT=17880

ALSA_INPUT_DEVICE=default
ALSA_OUTPUT_DEVICE=default
SERVE_OLLAMA=false
```

Replace existing entries with the same names. Obtain your own API key and check which model names are available. This example requires internet access because it uses cloud APIs. Never publish API keys on GitHub.

#### Check Audio Devices

```bash
arecord -l
aplay -l
arecord -L
aplay -L
```

Adjust ALSA_INPUT_DEVICE and ALSA_OUTPUT_DEVICE as needed. Do not hard-code sound card numbers because they may vary between environments. Pair Bluetooth speakers at the OS level and configure the output through PipeWire or PulseAudio (check with wpctl status when available).

### 4. Build and Run

```bash
bash build.sh
bash run_chatbot.sh
```

When Web Display is enabled, open http://127.0.0.1:17880 in a browser on the Pi. To access it from another PC, use SSH port forwarding:

```bash
ssh -L 17880:127.0.0.1:17880 USER@PI_IP
```

Open the same URL in your PC's browser. For LAN access, configure WHISPLAY_WEB_HOST and WHISPLAY_WEB_PASSWORD appropriately. Do not expose the service unrestricted to the internet.

## Optional Features

### Vietnamese Wake Word / Local ASR

```dotenv
WAKE_WORD_ENABLED=true
WAKE_WORD_ENGINE=sherpa-vi
WAKE_WORD_VI_PHRASES=Alo VIRA,a lô vira,alo vi ra
AUTO_LISTENING=false
SHERPA_ONNX_THREADS=2
```

Prepare a Sherpa-ONNX Python environment and a compatible Vietnamese model separately, then configure SHERPA_ONNX_PYTHON, SHERPA_ONNX_MODEL_DIR, and other required settings. To use local speech recognition for ordinary conversation as well, select ASR_SERVER=sherpa-onnx. See [.env.template](.env.template) and the [implementation](src/device/vietnamese-wakeword.ts).

### Music Playback

Set MUSIC_API_URL to the URL of an available external Music API. The API must be prepared separately from this repository. See the [Music API implementation](src/cloud-api/music-api.ts).

### External OLED / Camera

For OLED displays, enable I2C and configure OLED_ENABLED=true, OLED_DRIVER=ssd1306, OLED_I2C_ADDRESS, and related settings. Enable the camera with ENABLE_CAMERA=true and verify OS-level camera detection beforehand. Install the corresponding [driver](https://github.com/PiSugar/whisplay) only when using the dedicated Whisplay HAT.

### Robot Integration

The repository includes [Arduino firmware](arduino/whisplay_robot) and [navigation logic](python/robot_nav.py). For initial validation, keep ROBOT_SIMULATION=true and ROBOT_MOTOR_ENABLED=false. Physical hardware operation requires separate testing.

## Updates and Maintenance

```bash
git pull --ff-only origin main
bash upgrade-env.sh
bash build.sh
bash run_chatbot.sh
```

Back up your existing .env first. Stop any running process before restarting.

### Automatic Startup

The existing [startup.sh](startup.sh) creates a systemd chatbot.service, but currently hard-codes $HOME/whisplay-ai-chatbot. If you cloned into Raspberry_Pi_AI as described above, do not run the script unchanged: first update WorkingDirectory, ExecStart, and log output paths to match the actual absolute directory. Avoid running it alongside the existing whisplay-daemon. Disabling the GUI is optional and can be selected in the script. When using Bluetooth audio, also check the user-session audio services.

Once the service is configured correctly:

```bash
sudo systemctl restart chatbot.service
sudo systemctl status chatbot.service
tail -f chatbot.log
```

## Source Code Structure

| Path | Description |
|---|---|
| [src/core/](src/core/) | Conversation flow and knowledge retrieval |
| [src/cloud-api/](src/cloud-api/) | AI services and Music API |
| [src/device/](src/device/) | Audio, display, wake words, and peripherals |
| [src/plugin/](src/plugin/) | Plugins and LLM tools |
| [python/](python/) | Python workers, camera, OLED, robot |
| [web/](web/) | Web Display |
| [arduino/](arduino/) | Arduino firmware |
| [test/](test/) | Individual feature tests |
| [.env.template](.env.template) | Configuration options and documentation |

## Development Status and Roadmap

The project aims to continuously improve voice interaction stability on Pi 4, lightweight local ASR, audio device compatibility, peripheral integration, and local processing performance evaluation.

For upstream LLM8850, Hailo-10H, Pi 5 configurations, enclosures, and prebuilt images, see the [PiSugar Wiki](https://github.com/PiSugar/whisplay-ai-chatbot/wiki). These are not necessarily verified for VIRA's Pi 4 configuration.

## References and Acknowledgments

- Upstream project: [PiSugar/whisplay-ai-chatbot](https://github.com/PiSugar/whisplay-ai-chatbot)
- Upstream [setup video](https://www.youtube.com/watch?v=Nwu2DruSuyI) (not a VIRA hardware demonstration)
- [Sherpa-ONNX](https://github.com/k2-fsa/sherpa-onnx)

Thanks to PiSugar and the open-source community for their contributions.

## License

This project is released under the [GPL-3.0](LICENSE). Upstream licensing and copyright notices are respected.
