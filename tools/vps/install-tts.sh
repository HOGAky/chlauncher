#!/bin/bash
# install-tts.sh — one-time provisioning of the voice server on the VPS:
# Python venv + PyTorch(CPU) + silero/RVC stack + systemd unit. The service
# binds loopback only; the public surface is the JWT-gated proxy at
# /api/tts/* (apps/server/src/routes/tts.js). Re-running is safe/idempotent.
set -euo pipefail

VENV=/opt/chlauncher/tts/venv
ROOT=/opt/chlauncher/tts

export DEBIAN_FRONTEND=noninteractive
apt-get install -y python3.10-venv python3-pip ffmpeg libsndfile1

mkdir -p "$ROOT/models"
cd "$ROOT"
[ -x "$VENV/bin/pip" ] || python3 -m venv "$VENV"
"$VENV/bin/pip" install --upgrade pip -q
# torch pinned to 2.3.1 — >= 2.6 breaks checkpoint loading (weights_only).
"$VENV/bin/pip" install torch==2.3.1 torchaudio==2.3.1 --index-url https://download.pytorch.org/whl/cpu
"$VENV/bin/pip" install fastapi 'uvicorn[standard]' soundfile
# RVC character conversion — best effort. Character .pth models themselves
# are user-supplied: drop them into /opt/chlauncher/tts/models/<name>/.
"$VENV/bin/pip" install cython
"$VENV/bin/pip" install fairseq==0.12.2 || echo "[install-tts] fairseq failed — RVC conversion unavailable, silero still works"
"$VENV/bin/pip" install 'https://github.com/JarodMica/rvc-python/archive/refs/heads/main.zip' \
  || echo "[install-tts] rvc-python failed — RVC conversion unavailable, silero still works"

cat > /etc/systemd/system/chlauncher-tts.service <<'UNIT'
[Unit]
Description=chlauncher TTS/RVC voice server
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=/opt/chlauncher/tts
ExecStart=/opt/chlauncher/tts/venv/bin/python /opt/chlauncher/tools/rvc-server/server.py
Restart=on-failure
RestartSec=5
MemoryMax=3G
# Model downloads land in a predictable place (torch.hub cache).
Environment=HOME=/opt/chlauncher/tts
Environment=TORCH_HOME=/opt/chlauncher/tts/.torch

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable --now chlauncher-tts

# Warmup: the first /tts call downloads silero (~100 MB) — better here
# than on a streamer's live alert.
echo "[install-tts] warming up silero (downloads models, may take minutes)..."
curl -s -m 300 -X POST 'http://127.0.0.1:7865/tts?speaker=aidar&speed=1.0&vol=1.0' \
  --data-binary 'прогрев' -o /dev/null -w '[install-tts] warmup: http %{http_code}\n' \
  || echo "[install-tts] warmup failed — check: journalctl -u chlauncher-tts"
systemctl is-active chlauncher-tts
