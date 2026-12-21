#!/bin/sh
set -eu
cd "$(dirname "$0")"
bwrap --unshare-all --unshare-user --clearenv --disable-userns --die-with-parent --new-session \
  --ro-bind /usr/bin/python3 /usr/bin/python3 --ro-bind /usr/lib /usr/lib \
  --ro-bind-try /usr/lib64 /usr/lib64 --ro-bind-try /lib /lib --ro-bind-try /lib64 /lib64 \
  --ro-bind "$PWD/LICENSE" /LICENSE --ro-bind "$PWD/import.py" /import.py \
  --remount-ro / /usr/bin/python3 -IS /import.py < sensor-breakout.kicad_pcb
