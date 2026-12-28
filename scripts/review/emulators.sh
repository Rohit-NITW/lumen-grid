#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/env.sh"
cd "$REVIEW_DATA"
# Each simulated channel validates 400 ADC samples per upload.
export JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:--Xms128m -Xmx2048m -XX:+UseG1GC -XX:+ExitOnOutOfMemoryError -XX:ActiveProcessorCount=4}"
if [ ! -s "$REVIEW_DATA/rules.json" ]; then python3 "$REVIEW_ROOT/scripts/review/prepare-rules.py"; fi
cat >firebase.json <<'JSON'
{"database":[{"instance":"demo-candela-platform","rules":"rules.json"}],"emulators":{"singleProjectMode":true,"auth":{"host":"127.0.0.1","port":9200},"database":{"host":"127.0.0.1","port":9101},"hub":{"host":"127.0.0.1","port":4454},"logging":{"host":"127.0.0.1","port":4554},"ui":{"enabled":false}}}
JSON
args=(--config "$REVIEW_DATA/firebase.json" --project demo-candela-platform --only auth,database --export-on-exit "$REVIEW_DATA/firebase-snapshot")
if [[ -f "$REVIEW_DATA/firebase-snapshot/firebase-export-metadata.json" ]]; then
  args+=(--import "$REVIEW_DATA/firebase-snapshot")
fi
exec "$REVIEW_ROOT/stage2/Firebase/node_modules/.bin/firebase" emulators:start "${args[@]}"
