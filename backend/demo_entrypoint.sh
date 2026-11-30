#!/bin/sh
# Public-demo entrypoint. Used only by docker-compose.public-demo.yml; the default compose file and the Dockerfile CMD do not use it.
# Written, NOT run, NOT tested (owner instruction, 2026-11-30).
#
# What it does: on the FIRST start, when the data volume has no database yet, it copies the demo snapshot (mounted read-only at
# $INCIDENTIQ_DEMO_SNAPSHOT_FILE) into the data volume as $INCIDENTIQ_DB_PATH. On every later start the database in the volume is kept
# unchanged, so a restart or `docker compose down` + `up` keeps its data (only `down -v` deletes the volume).
# The database is a COPY in a writable volume, not a read-only mount: start-up still runs the WAL pragma, migrations and recovery routines
# against it. Public-demo mode makes every HTTP write return 403, and start-up seeding skips the held-out cases.
# It refuses to start when there is neither a database nor a usable snapshot, so a public demo never comes up with an empty database.
set -eu
DB="${INCIDENTIQ_DB_PATH:?INCIDENTIQ_DB_PATH is not set}"
SNAP="${INCIDENTIQ_DEMO_SNAPSHOT_FILE:-/snapshot/incidentiq.demo.sqlite}"
if [ -e "$DB" ]; then
  echo "demo-init: database already present at $DB; keeping it (the snapshot is copied only on first start)"
else
  if [ ! -f "$SNAP" ] || [ ! -s "$SNAP" ]; then
    echo "demo-init: no snapshot file at $SNAP and no database at $DB; refusing to start with an empty database" >&2
    exit 1
  fi
  if [ "$(head -c 15 "$SNAP")" != "SQLite format 3" ]; then
    echo "demo-init: $SNAP is not an SQLite database file; refusing to start" >&2
    exit 1
  fi
  TMP="$DB.part"
  rm -f "$TMP" "$DB-wal" "$DB-shm" "$DB-journal"
  cp "$SNAP" "$TMP"
  chmod 600 "$TMP"
  mv "$TMP" "$DB"
  echo "demo-init: first start: copied the demo snapshot to $DB"
fi
exec "$@"
