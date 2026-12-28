# Source this file from bash. Review settings point only at the dedicated loopback services.
REVIEW_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
REVIEW_DATA="$REVIEW_ROOT/.data/platform-review"
mkdir -p "$REVIEW_DATA"
chmod 700 "$REVIEW_DATA"
if [ ! -s "$REVIEW_DATA/jwt-secret" ]; then
  (umask 077; openssl rand -hex 48 > "$REVIEW_DATA/jwt-secret")
fi
unset GOOGLE_APPLICATION_CREDENTIALS FIREBASE_SERVICE_ACCOUNT_JSON STAGE2_SERVICE_ACCOUNT_JSON FIREBASE_TOKEN FIREBASE_CONFIG
unset HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy FIREBASE_EMULATOR_HUB
unset PGHOST PGPORT PGUSER PGPASSWORD PGSERVICE PGSERVICEFILE PGPASSFILE PGSSLMODE PGSSLROOTCERT
export DB_SSL=false TRUST_PROXY=0 STAGE2_LIVE_COMMISSIONED=false STAGE2_LIVE_CHANNELS= STAGE2_EXTRA_CHANNELS="$(node "$REVIEW_ROOT/scripts/review/fleet.mjs" --extra)" AUTOMATION_LIVE_CHANNELS= STAGE2_AUTO_CALIBRATION_CHANNELS=
export STAGE2_CHANNELS="$(node "$REVIEW_ROOT/scripts/review/fleet.mjs" --enrollment)"
export XDG_CONFIG_HOME="$REVIEW_DATA/config" CLOUDSDK_CONFIG="$REVIEW_DATA/config/gcloud"
mkdir -p "$CLOUDSDK_CONFIG"
export REVIEW_ROOT REVIEW_DATA
export HOST=127.0.0.1 PORT=4384 STAGE2_LOCAL_REVIEW=true NODE_ENV=development DEMO_MODE=false STAGE2_ENABLED=true
export DATABASE_URL=postgres://candela_review:candela_local_only@127.0.0.1:55484/candela_review
export GCLOUD_PROJECT=demo-candela-platform GOOGLE_CLOUD_PROJECT=demo-candela-platform FIREBASE_PROJECT_ID=demo-candela-platform
export FIREBASE_DATABASE_EMULATOR_HOST=127.0.0.1:9101 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9200
export FIREBASE_DATABASE_URL=http://127.0.0.1:9101/?ns=demo-candela-platform
export STAGE2_STORE_PATH="$REVIEW_DATA/waveforms.sqlite"
export STAGE2_OPERATOR_UIDS='{"moderator@candela.example":"candela-review-moderator"}'
export CHANNELS_JSON="$(node "$REVIEW_ROOT/scripts/review/fleet.mjs" --channels)"
export MODERATOR_EMAIL=moderator@candela.example ADMIN_EMAIL=admin@candela.example
export MODERATOR_PASSWORD='CandelaReview!2026' ADMIN_PASSWORD='CandelaReview!2026'
export JWT_SECRET="$(cat "$REVIEW_DATA/jwt-secret")" FRONTEND_URL=http://127.0.0.1:4384 INITIAL_UNIT_COST=8
export NO_PROXY=localhost,127.0.0.1,::1 no_proxy=localhost,127.0.0.1,::1
