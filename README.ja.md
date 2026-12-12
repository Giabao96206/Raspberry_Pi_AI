# VIRA — Raspberry Pi AI Assistant

**日本語** | [English](README.en.md)

Raspberry Pi 4 Model B を中心に開発している音声対話型 AI アシスタントです。

[![GitHub](https://img.shields.io/badge/GitHub-Raspberry__Pi__AI-181717?logo=github)](https://github.com/Giabao96206/Raspberry_Pi_AI)
[![License](https://img.shields.io/badge/License-GPL--3.0-blue)](LICENSE)

## プロジェクト概要

本プロジェクトは、PiSugar の [Whisplay-AI-Chatbot](https://github.com/PiSugar/whisplay-ai-chatbot) をベースに、Raspberry Pi 4 Model B を主な開発対象として改良した AI アシスタントです。専用の Whisplay HAT に依存しない構成も選択でき、音声認識（ASR）、大規模言語モデル（LLM）、音声合成（TTS）を組み合わせて音声対話を行います。

既存の実装を調査・分析し、音声入出力、ベトナム語のウェイクワード、音楽再生、外部ディスプレイ、カメラ、ロボット連携などの機能を環境に合わせて拡張しています。すべての構成や機能について実機での動作を保証するものではありません。

## 主な機能

| 機能 | 実装・構成 |
|---|---|
| 音声認識 | Gemini、Whisper、whisper.cpp、Sherpa-ONNX、Vosk など |
| AI 対話 | Gemini、OpenAI、Claude、Ollama など |
| 音声合成 | Gemini、Saydi、Piper、OpenAI など |
| 音声による起動 | Sherpa-ONNX を利用したベトナム語の呼びかけ（例：Alo VIRA） |
| 音声入出力 | ALSA デバイスの指定、外部マイク・Bluetooth スピーカーとの連携 |
| 音楽再生 | 外部 Music API、ローカルプレーヤー、歌詞表示 |
| 表示 | Web Display、外部 I2C OLED、Whisplay HAT（任意） |
| カメラ | 画像取得、対応する AI サービスによる画像解析 |
| 知識検索 | RAG 用の知識インデックス・検索処理 |
| ロボット連携 | Arduino、距離センサー、ナビゲーションおよびシミュレーション |

上記はリポジトリ内に実装や設定項目が存在する機能です。利用には対応するモデル、API、ドライバー、周辺機器などの準備が必要です。

## 対象ハードウェア

| モデル | 位置付け |
|---|---|
| Raspberry Pi 4 Model B | 本プロジェクトの主な開発対象 |
| Raspberry Pi 5 | 高負荷処理やローカル AI の利用候補。個別検証が必要 |
| Raspberry Pi Zero 2 W | 元プロジェクトの対象機種。拡張機能の動作は未確認 |

### Raspberry Pi 4 の推奨構成

- Raspberry Pi 4 Model B（RAM 4GB 以上を推奨。用途に応じて調整）
- Raspberry Pi OS 64-bit（Bookworm を想定）
- microSD カード 32GB 以上を推奨
- 安定した USB-C 電源（5V / 3A）および冷却機構
- ALSA 対応マイク（USB、I2S、対応オーディオ HAT など）
- Bluetooth または有線スピーカー
- Wi-Fi または Ethernet

オプション：Google Voice HAT などのオーディオ機器、I2C OLED（SSD1306）、CSI/USB カメラ、VL53L0X 距離センサー、Arduino。専用ドライバーや配線は各機器の仕様に従ってください。Whisplay HAT および PiSugar バッテリーは必須ではありません。

Pi 4 ではクラウド LLM と軽量なローカル音声認識を組み合わせる構成を推奨します。完全オフラインの処理速度やメモリ使用量はモデルと RAM 容量に依存します。

## システム構成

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

## インストール手順

### 1. リポジトリを取得

```bash
sudo apt update
sudo apt install -y git curl alsa-utils
git clone https://github.com/Giabao96206/Raspberry_Pi_AI.git
cd Raspberry_Pi_AI
```

### 2. 依存関係をインストール

```bash
bash install_dependencies.sh
source ~/.bashrc
node -v
python3 --version
```

既存のインストーラーは Node.js 20 系、Python ライブラリ、SoX、FFmpeg などを準備します。SPI の有効化やシステム Python への pip インストールも行うため、実行前に [install_dependencies.sh](install_dependencies.sh) を確認してください。Node.js 20 は既存スクリプトの指定であり、保守されている Node.js への移行は別途検証が必要です。

必要に応じて npm レジストリを変更できます（既定値は公式レジストリ）。

### 3. 環境変数を設定

```bash
cp -n .env.template .env
chmod 600 .env
whisplay configure
```

または `nano .env` で編集します。既定の ASR / LLM / TTS は test なので、実際のサービスを選択してください。

#### Pi 4：Gemini と Web Display を利用する設定例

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

既存の同名設定を置き換えてください。API キーは自分で取得し、利用可能なモデル名を確認してください。この例はクラウド API を使用するため、インターネット接続が必要です。API キーを GitHub に公開しないでください。

#### 音声機器の確認

```bash
arecord -l
aplay -l
arecord -L
aplay -L
```

必要に応じて ALSA_INPUT_DEVICE と ALSA_OUTPUT_DEVICE を変更します。カード番号は環境によって変わるため固定しないでください。Bluetooth スピーカーは OS 側でペアリングし、PipeWire/PulseAudio などの出力先を設定します（利用可能なら wpctl status で確認）。

### 4. ビルドと起動

```bash
bash build.sh
bash run_chatbot.sh
```

Web Display を有効にした場合は Pi 上のブラウザーで http://127.0.0.1:17880 を開きます。別の PC からは SSH ポートフォワーディングを利用できます。

```bash
ssh -L 17880:127.0.0.1:17880 USER@PI_IP
```

PC のブラウザーで同じ URL を開いてください。LAN に公開する場合は WHISPLAY_WEB_HOST と WHISPLAY_WEB_PASSWORD を適切に設定し、無制限にインターネットへ公開しないでください。

## オプション機能

### ベトナム語 Wake Word / ローカル ASR

```dotenv
WAKE_WORD_ENABLED=true
WAKE_WORD_ENGINE=sherpa-vi
WAKE_WORD_VI_PHRASES=Alo VIRA,a lô vira,alo vi ra
AUTO_LISTENING=false
SHERPA_ONNX_THREADS=2
```

Sherpa-ONNX の Python 環境と対応するベトナム語モデルを別途用意し、SHERPA_ONNX_PYTHON、SHERPA_ONNX_MODEL_DIR などを設定します。通常の音声認識もローカル化する場合は ASR_SERVER=sherpa-onnx を選択します。詳細は [.env.template](.env.template) と [実装](src/device/vietnamese-wakeword.ts) を参照してください。

### 音楽再生

MUSIC_API_URL に利用可能な外部 Music API の URL を設定します。API は本リポジトリとは別途準備が必要です。[音楽 API 実装](src/cloud-api/music-api.ts) を参照してください。

### 外部 OLED / カメラ

OLED を使用する場合は I2C を有効にし、OLED_ENABLED=true、OLED_DRIVER=ssd1306、OLED_I2C_ADDRESS などを設定します。カメラは ENABLE_CAMERA=true で有効化し、OS での認識を事前に確認してください。専用 Whisplay HAT を使用する場合のみ、対応する [ドライバー](https://github.com/PiSugar/whisplay) を準備してください。

### ロボット連携

[Arduino ファームウェア](arduino/whisplay_robot) と [ナビゲーション処理](python/robot_nav.py) が含まれています。初期検証では ROBOT_SIMULATION=true、ROBOT_MOTOR_ENABLED=false を維持してください。物理機器の動作確認は別途必要です。

## 更新・保守

```bash
git pull --ff-only origin main
bash upgrade-env.sh
bash build.sh
bash run_chatbot.sh
```

既存の .env は事前にバックアップしてください。実行中のプロセスは停止してから再起動します。

### 自動起動について

[startup.sh](startup.sh) は systemd の chatbot.service を作成する既存スクリプトですが、現在は $HOME/whisplay-ai-chatbot を固定パスとして使用しています。上記の Raspberry_Pi_AI ディレクトリにクローンした場合は、そのまま実行せず、WorkingDirectory、ExecStart、ログ出力先を実際の絶対パスに変更してください。既存の whisplay-daemon と二重起動しないよう注意してください。GUI の無効化はスクリプト内で選択できます。Bluetooth 音声を利用する場合はユーザーセッションの音声サービスも確認してください。

サービスが適切に設定されている場合：

```bash
sudo systemctl restart chatbot.service
sudo systemctl status chatbot.service
tail -f chatbot.log
```

## ソースコード構成

| パス | 内容 |
|---|---|
| [src/core/](src/core/) | 対話フロー、知識検索 |
| [src/cloud-api/](src/cloud-api/) | AI サービス、音楽 API |
| [src/device/](src/device/) | 音声、表示、ウェイクワード、周辺機器 |
| [src/plugin/](src/plugin/) | プラグイン、LLM ツール |
| [python/](python/) | Python ワーカー、カメラ、OLED、ロボット |
| [web/](web/) | Web Display |
| [arduino/](arduino/) | Arduino ファームウェア |
| [test/](test/) | 個別機能のテスト |
| [.env.template](.env.template) | 設定項目と説明 |

## 開発状況と今後の目標

Pi 4 における音声対話の安定性、ローカル ASR の軽量化、音声機器との互換性、周辺機器との連携、ローカル処理の性能評価を継続的に改善することを目指しています。

元プロジェクトの LLM8850、Hailo-10H、Pi 5 向けの構成や筐体、事前構築済みイメージについては [PiSugar Wiki](https://github.com/PiSugar/whisplay-ai-chatbot/wiki) を参照してください。これらは VIRA の Pi 4 構成で検証済みという意味ではありません。

## 参考資料・謝辞

- 元プロジェクト：[PiSugar/whisplay-ai-chatbot](https://github.com/PiSugar/whisplay-ai-chatbot)
- 元プロジェクトの [セットアップ動画](https://www.youtube.com/watch?v=Nwu2DruSuyI)（VIRA の実機デモではありません）
- [Sherpa-ONNX](https://github.com/k2-fsa/sherpa-onnx)

PiSugar およびオープンソースコミュニティの開発者の皆様に感謝いたします。

## ライセンス

本プロジェクトは [GPL-3.0](LICENSE) のもとで公開されています。元プロジェクトのライセンスと著作権表示を尊重します。
