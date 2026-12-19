#!/bin/zsh
# Double-click this file in Finder (or run in Terminal) to download
# trimmed YouTube match clips ready for Cricket Player Analysis.

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
OUT_DIR="$SCRIPT_DIR/YouTube Clips"
mkdir -p "$OUT_DIR"

echo "========================================================"
echo "  🏏 Cricket YouTube Match Clip Downloader"
echo "========================================================"
echo ""

# Check dependencies
MISSING=()
command -v yt-dlp >/dev/null 2>&1 || MISSING+=("yt-dlp")
command -v ffmpeg >/dev/null 2>&1 || MISSING+=("ffmpeg")

if (( ${#MISSING[@]} > 0 )); then
  echo "⚠️  Missing required tool(s): ${MISSING[*]}"
  if command -v brew >/dev/null 2>&1; then
    echo -n "Install them now with Homebrew (brew install ${MISSING[*]})? [y/N]: "
    read -r REPLY
    if [[ "$REPLY" =~ ^[Yy]$ ]]; then
      brew install "${MISSING[@]}" || { echo "❌ Homebrew install failed."; read -r "?Press Enter to close..."; exit 1; }
    else
      echo "Run this in Terminal when ready:  brew install yt-dlp ffmpeg"
      read -r "?Press Enter to close..."
      exit 1
    fi
  else
    echo "Homebrew not found. Install Homebrew first (https://brew.sh), then run:"
    echo "  brew install yt-dlp ffmpeg"
    read -r "?Press Enter to close..."
    exit 1
  fi
fi

while true; do
  echo ""
  echo -n "🔗 Paste YouTube URL (or press Enter to quit): "
  read -r YT_URL
  YT_URL="${YT_URL// /}"
  if [[ -z "$YT_URL" ]]; then
    echo "Bye!"
    break
  fi

  echo -n "🏷️  Clip / Player name (e.g. Theo_Innings_Rnd8): "
  read -r CLIP_NAME
  CLIP_NAME="${CLIP_NAME:-Match_Clip_$(date +%Y%m%d_%H%M)}"
  SAFE_NAME="$(echo "$CLIP_NAME" | tr ' /:' '_' | tr -cd '[:alnum:]_-')"

  echo ""
  echo "⏱️  Time range(s) to cut (e.g. 1:14:20-1:29:00)"
  echo "   • Multiple spells? Separate with commas: 0:42:10-0:55:00, 2:10:00-2:22:30"
  echo "   • Leave blank to download the full video (best for short clips only)"
  echo -n "   Time range(s): "
  read -r TIME_RANGES

  ARGS=(
    --cookies-from-browser chrome
    -f "bestvideo[height<=720][vcodec^=avc1][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720][ext=mp4]/best[ext=mp4]/best"
    --merge-output-format mp4
    -N 4
  )

  if [[ -n "${TIME_RANGES// /}" ]]; then
    IFS=',' read -rA RANGES <<< "$TIME_RANGES"
    for r in "${RANGES[@]}"; do
      CLEAN_R="$(echo "$r" | tr -d ' ')"
      [[ -n "$CLEAN_R" ]] && ARGS+=(--download-sections "*${CLEAN_R}")
    done
    if (( ${#RANGES[@]} > 1 )); then
      OUT_TEMPLATE="$OUT_DIR/${SAFE_NAME}_part%(autonumber)s.%(ext)s"
    else
      OUT_TEMPLATE="$OUT_DIR/${SAFE_NAME}.%(ext)s"
    fi
  else
    OUT_TEMPLATE="$OUT_DIR/${SAFE_NAME}.%(ext)s"
  fi

  echo ""
  echo "⬇️  Downloading to: $OUT_DIR"
  echo ""
  yt-dlp "${ARGS[@]}" -o "$OUT_TEMPLATE" "$YT_URL"

  if [[ $? -eq 0 ]]; then
    echo ""
    echo "✅ Done! Opening 'YouTube Clips' folder so you can drag it into Step 1..."
    open "$OUT_DIR"
  else
    echo ""
    echo "⚠️  Download failed — check the URL and time format (e.g. 1:14:20-1:29:00)."
  fi

  echo ""
  echo -n "Download another clip? [Y/n]: "
  read -r AGAIN
  [[ "$AGAIN" =~ ^[Nn]$ ]] && break
done
