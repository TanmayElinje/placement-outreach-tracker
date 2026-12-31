#!/usr/bin/env bash
# Run the app without Docker or admin rights (e.g. on PARAM Shavak), from a conda env that has
# Python 3.11+, PostgreSQL 16 and Node.js. See README "Run on Shavak without Docker".
#   ./local.sh setup    once, and after every code update
#   ./local.sh fill-companies   re-read the screenshots of contacts whose company is "Unknown"
#   ./local.sh start | stop | status | backup | restore YYYY-MM-DD
#   ./local.sh relay-setup TOKEN.json   once, for using the tracker from outside the office (README)
# Everything the app stores lives in ./data (database, screenshots, logs); backups go to ./backups.
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$PWD"
DATA="$ROOT/data"
[ -f "$DATA/env-path" ] && PATH="$(cat "$DATA/env-path"):$PATH"  # so cron finds the conda env's programs
set -a; . <(tr -d '\r' < .env); set +a  # tr: .env edited or pasted from Windows still works

PGPORT="${PGPORT:-5433}"  # not 5432, in case someone else runs Postgres on this machine
PORT="${WEB_PORT:-8080}"
export PGHOST=localhost PGPORT PGUSER=tracker PGPASSWORD="$POSTGRES_PASSWORD"
# Escaped, so a password with @ : / # % still works inside the URL.
PW_URL=$(python -c 'import os, urllib.parse; print(urllib.parse.quote(os.environ["PGPASSWORD"], safe=""))')
export DATABASE_URL="postgresql+psycopg://tracker:$PW_URL@localhost:$PGPORT/tracker"
export UPLOAD_DIR="$DATA/screenshots"
PG="$DATA/postgres"

running() { [ -f "$DATA/$1.pid" ] && kill -0 "$(cat "$DATA/$1.pid")" 2>/dev/null; }

stop_apps() {  # waits until they've exited, so a quick restart finds the port free
  for p in relay backend; do
    if running $p; then
      kill "$(cat "$DATA/$p.pid")"
      for _ in $(seq 50); do running $p || break; sleep 0.2; done
    fi
    rm -f "$DATA/$p.pid"
  done
}

start_db() {
  pg_ctl -D "$PG" status >/dev/null 2>&1 ||
    pg_ctl -D "$PG" -w -l "$DATA/logs/postgres.log" -o "-p $PGPORT -k $DATA -c listen_addresses=localhost" start >/dev/null
  psql -d postgres -tAc "select 1 from pg_database where datname='tracker'" | grep -q 1 || createdb tracker
}

case "${1:-}" in
setup)
  mkdir -p "$DATA/screenshots" "$DATA/logs" backups
  dirname "$(command -v python)" > "$DATA/env-path"
  if [ ! -d "$PG" ]; then
    printf %s "$POSTGRES_PASSWORD" > "$DATA/.pw"
    # UTF8 always: without it initdb may pick SQL_ASCII (no locale set), which breaks names like "Aditi Rao · TCS".
    initdb -D "$PG" -U tracker -E UTF8 --no-locale --auth=scram-sha-256 --pwfile="$DATA/.pw" >/dev/null
    rm "$DATA/.pw"
  fi
  python -m pip install -q -r backend/requirements.txt -r backend/requirements-ocr.txt
  # The OCR brings an OpenCV that needs libGL, which can't be installed without sudo: put the headless one's files
  # over it if so (as in Abhilekh; the original stays recorded, because paddlex checks for it by name).
  if ! python -c "import cv2" 2>/dev/null; then
    v=$(python -m pip show opencv-contrib-python 2>/dev/null | awk '/^Version/{print $2}')
    python -m pip install -q --no-deps --force-reinstall "opencv-contrib-python-headless${v:+==$v}"
  fi
  python -c "import cv2, paddleocr" || { echo "The OCR didn't install; see above."; exit 1; }
  (cd frontend && npm ci --no-audit --no-fund && npm run build)
  echo "Setup done. Start it with: ./local.sh start"
  ;;
start)
  start_db
  (cd backend && alembic upgrade head)
  if ! running backend; then
    (cd backend; nohup uvicorn app.main:app --host 0.0.0.0 --port "$PORT" >> "$DATA/logs/backend.log" 2>&1 & echo $! > "$DATA/backend.pid")
  fi
  if [ -n "${RELAY_REQUESTS_FOLDER:-}" ] && ! running relay; then  # from outside the office, through Drive
    (cd backend; RELAY_TOKEN_FILE="$DATA/drive_token.json" RELAY_API_URL="http://127.0.0.1:$PORT" \
      nohup python -m app.relay >> "$DATA/logs/relay.log" 2>&1 & echo $! > "$DATA/relay.pid")
  fi
  sleep 3
  running backend || { echo "The app didn't start. Last lines of data/logs/backend.log:"; tail -n 15 "$DATA/logs/backend.log"; exit 1; } >&2
  echo "Running on port $PORT. Logs: data/logs/"
  ;;
fill-companies)
  (cd backend && python -c "from app.db import SessionLocal; from app.services.uploads import fill_unknown_companies as f; f(SessionLocal())")
  ;;
stop)
  stop_apps
  pg_ctl -D "$PG" status >/dev/null 2>&1 && pg_ctl -D "$PG" -w stop >/dev/null
  echo "Stopped."
  ;;
status)
  for p in backend relay; do running $p && echo "$p: running" || echo "$p: stopped"; done
  pg_ctl -D "$PG" status >/dev/null 2>&1 && echo "database: running" || echo "database: stopped"
  ;;
relay-setup)  # ./local.sh relay-setup TOKEN.json : a Google sign-in with Drive access, e.g. Abhilekh's drive_token.json
  token="${2:?Usage: ./local.sh relay-setup path/to/drive_token.json}"
  mkdir -p "$DATA" && cp "$token" "$DATA/drive_token.json" && chmod 600 "$DATA/drive_token.json"
  (cd backend && python -m app.relay setup "$DATA/drive_token.json")
  ;;
backup)  # keeps 30 days; run daily from cron
  day=$(date +%F)
  pg_dump -Fc tracker > "backups/db-$day.dump"
  tar czf "backups/screenshots-$day.tgz" -C "$DATA/screenshots" .
  find backups -name 'db-*.dump' -mtime +30 -delete
  find backups -name 'screenshots-*.tgz' -mtime +30 -delete
  echo "$(date '+%F %T') backup ok: backups/db-$day.dump backups/screenshots-$day.tgz"
  ;;
restore)  # ./local.sh restore YYYY-MM-DD : replaces the current data with that day's backup
  day="${2:?Usage: ./local.sh restore YYYY-MM-DD}"
  [ -f "backups/db-$day.dump" ] || { echo "No backups/db-$day.dump"; exit 1; }
  stop_apps
  start_db
  pg_restore -d tracker --clean --if-exists "backups/db-$day.dump"
  tar xzf "backups/screenshots-$day.tgz" -C "$DATA/screenshots"
  echo "Restored $day. Start the app again with: ./local.sh start"
  ;;
*)
  echo "Usage: ./local.sh setup | start | stop | status | backup | restore YYYY-MM-DD | relay-setup TOKEN.json"; exit 1
  ;;
esac
