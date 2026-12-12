# Whisplay-AI-Chatbot

<img src="https://docs.pisugar.com/img/whisplay_logo@4x-8.png" alt="Whisplay AI Chatbot" width="200" />

[![Discord](https://img.shields.io/discord/1483017948305297501?logo=discord&logoColor=white&label=Discord&color=5865F2)](https://discord.gg/NMpCMP8RS8)

## プロジェクト概要

Whisplay-AI-Chatbot は、Raspberry Pi Zero 2W / Raspberry Pi 5 をベースに構築された、ポケットサイズの AI チャットボットデバイスです。

ボタンを押して話しかけるだけで、AI が音声で応答します。まるで未来の AI 搭載トランシーバーのように、いつでも手軽に AI と会話することができます。

本プロジェクトでは、音声認識（ASR）、大規模言語モデル（LLM）、音声合成（TTS）などの技術を組み合わせ、自然な音声対話を実現します。

### 開発・改良について

本プロジェクトは、既存の Whisplay-AI-Chatbot のソースコードをベースとして開発しています。

既存のコードをそのまま利用するのではなく、ソースコードの構成や各機能の仕組みを自ら調査・分析し、動作原理を理解したうえで、必要な部分の修正や改良を行っています。

また、既存の実装を参考にしながら、環境に合わせた設定の調整、コードの変更、機能の検証などを自主的に進めています。

これにより、既存の技術を活用しながら、ソースコードへの理解を深め、独自に開発・改良することを目指しています。

### デモ動画

**テスト動画プレイリスト：**

https://www.youtube.com/playlist?list=PLpTS9YM-tG_mW5H7Xs2EO0qvlAI-Jm1e_

**セットアップチュートリアル：**

https://www.youtube.com/watch?v=Nwu2DruSuyI

**オフライン版の構築チュートリアル（Raspberry Pi 5）：**

- https://youtu.be/kFmhSTh167U
- https://youtu.be/QNbHdJUW6z8
- https://youtu.be/xGzvFzdBAwc

---

## ハードウェア構成

必要なハードウェアは以下のとおりです。

- Raspberry Pi Zero 2W / Raspberry Pi 5
  - オフライン環境での構築には、Raspberry Pi 5（RAM 8GB）を推奨します。
- PiSugar Whisplay HAT
  - LCD ディスプレイ
  - 内蔵スピーカー
  - 内蔵マイク
- PiSugar 3 バッテリー（1200mAh）
  - Raspberry Pi 5 を使用する場合は、5000mAh の Plus バージョンを推奨します。

## 事前構築済みイメージ

事前構築済みのシステムイメージは、以下のプロジェクト Wiki からダウンロードできます。

https://github.com/PiSugar/whisplay-ai-chatbot/wiki

## ドライバーのインストール

Whisplay HAT を使用する前に、オーディオドライバーをインストールする必要があります。

以下のリポジトリに記載されている手順に従って、必要なドライバーをセットアップしてください。

[Whisplay HAT Repository](https://github.com/PiSugar/whisplay)

---

## インストール手順

### 1. リポジトリのクローン

```bash
git clone https://github.com/PiSugar/whisplay-ai-chatbot.git
cd whisplay-ai-chatbot
```

### 2. 依存関係のインストール

```bash
bash install_dependencies.sh
source ~/.bashrc
```

`source ~/.bashrc` を実行することで、新しく追加された環境変数を現在のシェルに反映できます。

**npm レジストリのカスタマイズ：**

すべてのスクリプトは `NPM_REGISTRY` 環境変数に対応しています。

環境変数が設定されていない場合、デフォルトで公式 npm レジストリ（https://registry.npmjs.org）が使用されます。

ミラーサイトを利用する場合は、スクリプトを実行する前に以下のように設定してください。

```bash
export NPM_REGISTRY="https://registry.npmmirror.com"
bash install_dependencies.sh
```

この設定は、`build.sh` および以下の Whisplay CLI コマンドにも適用されます。

- `plugin install`
- `plugin update`
- `update`

### 3. 環境変数の設定

以下のコマンドを実行します。

```bash
whisplay configure
```

このコマンドを実行すると、対話形式の設定ウィザードが起動します。

`.env` ファイルが存在しない場合は、`.env.template` をもとに自動的に作成されます。

手動で設定する場合は、以下のコマンドを使用してください。

```bash
cp .env.template .env
```

### 4. プロジェクトのビルド

```bash
bash build.sh
```

### 5. チャットボットの起動

```bash
bash run_chatbot.sh
```

### 6. システム起動時の自動実行（任意）

Raspberry Pi の起動時にチャットボットを自動実行する場合は、以下のコマンドを実行してください。

```bash
bash startup.sh
```

**注意：**

この設定を適用すると、グラフィカルインターフェースが無効になり、システムはマルチユーザーモードに切り替わります。

ディスプレイ環境を必要としないヘッドレス運用に適した設定です。

ログは `chatbot.log` に保存されます。

リアルタイムでログを確認するには、以下のコマンドを実行してください。

```bash
tail -f chatbot.log
```

---

## ソースコード変更後の再ビルド

Node.js のコードを変更した場合、または GitHub から最新のソースコードを取得した場合は、プロジェクトを再ビルドする必要があります。

```bash
bash build.sh
```

Python のコードで `ModuleNotFoundError` が発生した場合や、新しいサードパーティライブラリを追加した場合は、以下のコマンドで Python の依存関係を更新してください。

```bash
cd python
pip install -r requirements.txt --break-system-packages
```

また、`.env.template` が更新された場合、既存の `.env` ファイルに最新の設定項目を反映するには、以下のコマンドを使用できます。

```bash
bash upgrade-env.sh
```

## 環境変数の更新

環境変数を変更する場合は、以下のコマンドを使用することを推奨します。

```bash
whisplay configure
```

このコマンドでは、カテゴリごとに `.env` の設定を管理できます。また、`.env` ファイルが存在しない場合は自動的に作成されます。

`.env` ファイルを直接編集することも可能です。

設定を変更した後は、以下のコマンドでチャットボットサービスを再起動してください。

```bash
sudo systemctl restart chatbot.service
```

---

## 追加機能

Whisplay-AI-Chatbot では、以下の追加機能にも対応しています。

### Wake Word（ウェイクワード）

音声による呼び出し機能です。ボタンを押さなくても、特定のキーワードを認識させて AI との対話を開始できます。

[Wake Word の設定方法](https://github.com/PiSugar/whisplay-ai-chatbot/wiki/Wakeword)

### 画像生成（Image Generation）

テキストプロンプトから画像を生成する機能です。

[画像生成機能の設定方法](https://github.com/PiSugar/whisplay-ai-chatbot/wiki/Image-Generation)

### バッテリー残量表示（Battery Level Display）

デバイスのバッテリー残量を LCD ディスプレイに表示する機能です。

[バッテリー残量表示の設定方法](https://github.com/PiSugar/whisplay-ai-chatbot/wiki/Battery-Level-Display)

### データフォルダー（Data Folder）

プロジェクトで使用するデータの保存先やフォルダー構成、不要なデータの削除方法について説明しています。

[データフォルダーの詳細](https://github.com/PiSugar/whisplay-ai-chatbot/wiki/Data-Folder)

---

## ケース・筐体設計（Enclosure）

Raspberry Pi のモデルに対応したケースの設計データは、以下のリポジトリで公開されています。

- [Whisplay Chatbot Case for Pi02](https://github.com/PiSugar/suit-cases/tree/main/pisugar3-whisplay-chatbot)
- [Whisplay Chatbot Case (FDM) for Pi02](https://github.com/PiSugar/suit-cases/tree/main/pisugar3-whisplay-chatbot-fdm)
- [Whisplay Chatbot Case (FDM) for Pi5](https://github.com/PiSugar/suit-cases/tree/main/pi5-whisplay-chatbot)
- [Whisplay Chatbot Case (FDM) for Pi5 & LLM8850](https://github.com/PiSugar/suit-cases/tree/main/pi5-whisplay-chatbot-llm8850)

---

## AI アクセラレータカードへの対応

本プロジェクトでは、AI の処理性能を向上させるため、専用の AI アクセラレータカードにも対応しています。

### LLM8850

LLM8850 を利用した AI 処理の統合に対応しています。

[LLM8850 Integration](https://github.com/PiSugar/whisplay-ai-chatbot/wiki/LLM8850-Integration)

### Raspberry Pi AI HAT+ 2（Hailo-10H）

Hailo-10H を搭載した Raspberry Pi AI HAT+ 2 に対応しています。

[ Raspberry Pi AI HAT+ 2 Integration](https://github.com/PiSugar/whisplay-ai-chatbot/wiki/Raspberry-Pi-AI-HAT+-2)

---

## 開発目標・対応状況（Goals）

現在、以下の機能への対応を進めています。

| 機能 | 対応状況 |
|---|---|
| LLM8850 による Whisper 音声認識 | ✅ 対応済み |
| LLM8850 による MeloTTS 音声合成 | ✅ 対応済み |
| LLM8850 による Qwen3 LLM API（Tool 非対応） | ✅ 対応済み |
| LLM8850 による Qwen3-VL マルチモーダル LLM API（Tool 非対応） | ✅ 対応済み |
| LLM8850 による画像生成 | ✅ 対応済み |
| Raspberry Pi AI HAT+ 2（Hailo-10H）による Whisper / LLM / VLM | ✅ 対応済み |
| 話者認識（Speaker Recognition） | 🔄 今後の開発目標 |

※ 上記の対応状況は、元のプロジェクトに記載されている情報に基づいています。

---

## Star History

本プロジェクトの GitHub Star 数の推移は、以下から確認できます。

[![Star History Chart](https://api.star-history.com/svg?repos=PiSugar/whisplay-ai-chatbot&type=date)](https://www.star-history.com/#PiSugar/whisplay-ai-chatbot&Date)

---

## ライセンス

本プロジェクトは **GPL-3.0 License** のもとで公開されています。

詳細については、以下を参照してください。

[GPL-3.0 License](https://github.com/PiSugar/whisplay-ai-chatbot?tab=GPL-3.0-1-ov-file#readme)

---

## 謝辞

本プロジェクトの開発にあたり、Whisplay-AI-Chatbot の既存ソースコードおよび PiSugar が公開している技術資料・ドキュメントを参考にしています。

オープンソースコミュニティと開発者の皆様に感謝いたします。
