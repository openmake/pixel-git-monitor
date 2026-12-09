#!/bin/zsh
# launchd에서 실행하는 모니터 기동 래퍼.
# 비밀값은 저장소 밖(~/.config/pixel-git-monitor)에 둔다.
set -euo pipefail

cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"

CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/pixel-git-monitor"

if [[ -f "$CONFIG_DIR/monitor.env" ]]; then
  set -a
  source "$CONFIG_DIR/monitor.env"
  set +a
fi

# 파일이 비어 있으면 public API로 동작하게 둔다.
if [[ -s "$CONFIG_DIR/github-token" ]]; then
  export PIXEL_GITHUB_TOKEN="$CONFIG_DIR/github-token"
fi

exec /opt/homebrew/bin/npm start
