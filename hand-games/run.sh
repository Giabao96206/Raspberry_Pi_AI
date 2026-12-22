#!/usr/bin/env bash
set -euo pipefail
GAME_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
export PYTHONDONTWRITEBYTECODE=1
exec "${HAND_GAMES_PYTHON:-python3}" "$GAME_DIR/app.py" "$@"
