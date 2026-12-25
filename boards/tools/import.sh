#!/bin/sh
set -eu
unset CDPATH
tools=$(cd "$(dirname "$0")" && pwd)
mode=${2:-publish}
request=${3:-}
case "$mode $request" in
  "$mode "|"preview estimate-outline") ;;
  *) echo 'Only a private preview can estimate an outline' >&2; exit 2 ;;
esac
if [ "$mode" != preview ]; then
  cd "${1:?Pass the path to a board pack}"
  exec < board.kicad_pcb
fi
case "$mode" in
  publish|enriched)
    set -- \
      --ro-bind "$tools/appearance.py" /appearance.py \
      --ro-bind "$tools/profiles.py" /profiles.py --ro-bind "$tools/components.json" /components.json \
      --ro-bind "$tools/terminals.py" /terminals.py --ro-bind "$tools/steps.py" /steps.py \
      --ro-bind "$tools/step_jobs.py" /step_jobs.py \
      --ro-bind /usr/bin/kicad-cli /usr/bin/kicad-cli \
      --ro-bind-try "$PWD/models" /models \
      --ro-bind "$PWD/LICENSE" /LICENSE --ro-bind "$PWD/pack.json" /pack.json \
      --ro-bind-try "$PWD/markings.json" /markings.json ;;
  standalone|preview) set -- --ro-bind "$tools/preview.py" /preview.py --ro-bind "$tools/describe.py" /describe.py --ro-bind "$tools/outer_edge.py" /outer_edge.py ;;
  *) echo 'Expected publish, standalone, enriched or preview' >&2; exit 2 ;;
esac
exec bwrap --unshare-all --unshare-user --clearenv --disable-userns --die-with-parent --new-session \
  --ro-bind-try /usr/bin/_pcbnew.kiface /usr/bin/_pcbnew.kiface \
  --ro-bind /usr/bin/python3 /usr/bin/python3 --ro-bind /usr/lib /usr/lib \
  --ro-bind-try /usr/lib64 /usr/lib64 --ro-bind-try /lib /lib --ro-bind-try /lib64 /lib64 \
  --ro-bind-try /usr/share/kicad /usr/share/kicad --dev /dev --proc /proc \
  --size 536870912 --tmpfs /tmp --setenv GLIBC_TUNABLES glibc.malloc.arena_max=2 --setenv OPENBLAS_NUM_THREADS 1 --setenv HOME /tmp --setenv ESTIMATE_OUTLINE_SHA256 "${ESTIMATE_OUTLINE_SHA256:-}" --chdir /tmp \
  --ro-bind "$tools/stackup.py" /stackup.py \
  --ro-bind "$tools/placement.py" /placement.py \
  --ro-bind "$tools/modules.py" /modules.py \
  --ro-bind "$tools/cases.py" /cases.py \
  --ro-bind "$tools/connectors.py" /connectors.py \
  --ro-bind "$tools/designators.py" /designators.py \
  --ro-bind "$tools/families.py" /families.py \
  --ro-bind "$tools/headers.py" /headers.py \
  --ro-bind "$tools/housings.py" /housings.py \
  --ro-bind "$tools/land_patterns.py" /land_patterns.py \
  --ro-bind "$tools/leadless.py" /leadless.py \
  --ro-bind "$tools/named_cases.py" /named_cases.py \
  --ro-bind "$tools/other_side.py" /other_side.py \
  --ro-bind "$tools/passives.py" /passives.py \
  --ro-bind "$tools/reconstruct.py" /reconstruct.py \
  --ro-bind "$tools/import.py" /import.py \
  "$@" --remount-ro / /usr/bin/python3 -I /import.py "$mode" "$request"
