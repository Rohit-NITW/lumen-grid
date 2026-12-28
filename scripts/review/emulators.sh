#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/env.sh"
cd "$REVIEW_DATA"
cp "$REVIEW_ROOT/stage2/Firebase/database.rules.json" rules.json
cat >firebase.json <<'JSON'
{"database":[{"instance":"demo-candela-complete","rules":"rules.json"}],"emulators":{"singleProjectMode":true,"auth":{"host":"127.0.0.1","port":9199},"database":{"host":"127.0.0.1","port":9100},"hub":{"host":"127.0.0.1","port":4453},"logging":{"host":"127.0.0.1","port":4553},"ui":{"enabled":false}}}
JSON
args=(--config "$REVIEW_DATA/firebase.json" --project demo-candela-complete --only auth,database --export-on-exit "$REVIEW_DATA/firebase-snapshot")
if [[ -f "$REVIEW_DATA/firebase-snapshot/firebase-export-metadata.json" ]]; then
  args+=(--import "$REVIEW_DATA/firebase-snapshot")
fi
exec "$REVIEW_ROOT/stage2/Firebase/node_modules/.bin/firebase" emulators:start "${args[@]}"
