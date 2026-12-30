#!/bin/bash
# Scoped setup for the existing Qubicle pilot; never installs or starts a service.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
QB_HOME="$HOME/.qubicle"
PILOT="$QB_HOME/hermes-pilot"
PROFILE="$PILOT/profile"
SRC="$PILOT/source"
PIN="d8778557d325ba4ad5c7da02ec9717c7e7b72e66"
NODE="$(command -v node)"
PY="$(command -v python3)"
RIG="$(command -v rig)"
HERMES="$SRC/.hermes/bin/hermes"
cfg() {
  "$PY" "$HERE/configure.py" "$1" --profile "$PROFILE" --node "$NODE" \
    --bridge "$HERE/qubicle-mcp.mjs" --qb-home "$QB_HOME" --rig "$RIG" \
    --drafts "$PILOT/drafts" --soul "$HERE/SOUL.md"
}
verify_source() {
  [ -d "$SRC/.git" ] && [ "$(git -C "$SRC" rev-parse HEAD)" = "$PIN" ] || {
    echo "Official pinned Hermes v1.1.2 checkout missing or changed; see README."; exit 1;
  }
  [ -z "$(git -C "$SRC" status --porcelain)" ] || {
    echo "Hermes source has local modifications; inspect before using it."; exit 1;
  }
}
runtime_env() {
  env -i HOME="$HOME" USER="$USER" PATH="$(dirname "$NODE"):$(dirname "$RIG"):$HOME/.local/bin:/opt/homebrew/bin:/usr/bin:/bin" \
    HERMES_HOME="$PROFILE" HERMES_RUNTIME_DIR="$PROFILE/tools" HERMES_DISABLE_LAZY_INSTALLS=1 \
    UV_CACHE_DIR="$PROFILE/cache/uv" TMPDIR="$PROFILE/cache/tmp" XDG_CACHE_HOME="$PROFILE/cache" \
    PYTHONNOUSERSITE=1 UV_NO_CONFIG=1 "$@"
}
selected_python() {
  "$PY" -B - "$PROFILE" "$SRC" <<'PINNEDPY'
import hashlib,json,os,sys
from pathlib import Path
profile,source=map(lambda x:Path(x).resolve(),sys.argv[1:])
key=hashlib.sha256(str(source).encode()).hexdigest()[:16]
root=profile/"installs"/key
v=json.loads((root/"facts.json").read_text())["packages"]["venv"]
if not {"anthropic","messaging","mcp"}.issubset(v["extras"]): raise SystemExit("Required runtime extras absent")
env=Path(v["environment"]).resolve()
env.relative_to(root/"environments")
python=env/"bin"/"python"
if not os.access(python,os.X_OK): raise SystemExit("Managed Python missing")
print(python)
PINNEDPY
}
case "${1:---check}" in
  --check)
    if [ -x "$HERMES" ] && selected_python >/dev/null 2>&1; then echo "Hermes runtime: installed"; else echo "Hermes runtime: not installed"; fi
    if [ -d "$SRC/.git" ]; then echo "Pinned source: $(git -C "$SRC" rev-parse --short HEAD)"; fi
    cfg check
    ;;
  --prepare)
    umask 077
    mkdir -p "$PILOT"
    cfg prepare
    ;;
  --install-runtime)
    umask 077
    verify_source
    cfg prepare
    [ ! -e "$PROFILE/.env" ] || { echo "Install the initial runtime before adding credentials."; exit 1; }
    mkdir -p "$PROFILE/cache/uv" "$PROFILE/cache/tmp"
    (cd "$SRC" && runtime_env "$PY" -B -m pm.cli install venv --extra anthropic --extra messaging --extra mcp)
    (cd "$SRC" && runtime_env "$PY" -B -m pm.cli install python)
    [ -x "$HERMES" ] && selected_python >/dev/null
    echo "Isolated runtime ready. No gateway or login item started."
    ;;
  --smoke)
    verify_source
    runtime_env "$(selected_python)" -B "$HERE/smoke-mcp.py" "$HERE/qubicle-mcp.mjs"
    ;;
  --configure|--keys)
    umask 077
    mkdir -p "$PILOT"
    if [ "$1" = "--configure" ]; then cfg credentials; else cfg rotate; fi
    ;;
  --run)
    [ -t 0 ] && [ -t 1 ] || { echo "Use your own Terminal to start the pilot."; exit 1; }
    verify_source
    [ -x "$HERMES" ] && selected_python >/dev/null || { echo "Hermes runtime missing; run --install-runtime."; exit 1; }
    cfg ready
    echo "This starts the private Discord gateway and permits Anthropic model requests against your budget."
    read -r -p "Type START HERMES to launch in the foreground: " answer
    [ "$answer" = "START HERMES" ] || { echo "Not started."; exit 1; }
    exec env -i HOME="$HOME" USER="$USER" PATH="$(dirname "$NODE"):$(dirname "$RIG"):/opt/homebrew/bin:/usr/bin:/bin" \
      HERMES_HOME="$PROFILE" HERMES_RUNTIME_DIR="$PROFILE/tools" HERMES_DISABLE_LAZY_INSTALLS=1 "$HERMES" gateway run
    ;;
  *) echo "Usage: setup-hermes.sh [--check|--prepare|--install-runtime|--smoke|--configure|--keys|--run]"; exit 2 ;;
esac
