#!/bin/sh
# Back up the database and the screenshots into ./backups, keeping 30 days.
# Run from this folder on the server, e.g. daily from cron:
#   30 1 * * * cd /path/to/outreach-tracker && ./backup.sh >> backups/backup.log 2>&1
set -eu
cd "$(dirname "$0")"
mkdir -p backups
day=$(date +%F)

docker compose exec -T db pg_dump -U tracker -Fc tracker > "backups/db-$day.dump"
docker compose run --rm --no-deps -T -v "$PWD/backups:/backup" backend \
  tar czf "/backup/screenshots-$day.tgz" -C /data/screenshots .

find backups -name 'db-*.dump' -mtime +30 -delete
find backups -name 'screenshots-*.tgz' -mtime +30 -delete
echo "$(date '+%F %T') backup ok: backups/db-$day.dump backups/screenshots-$day.tgz"
