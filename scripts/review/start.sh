#!/usr/bin/env bash
# Run in the foreground. Ctrl+C stops the simulator, app, emulators and review database.
set -euo pipefail
source "$(dirname "$0")/env.sh"
cd "$REVIEW_ROOT"
exec node scripts/review/run.mjs
