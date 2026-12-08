#!/usr/bin/env bash
# Olive Empire — alpha privata (M12-A02): sandbox locale 3.5.22 con pannello temporale.
# Uso: scripts/alpha/start.sh            (database predefinito olive_alpha_sandbox su localhost:5432)
#      ALPHA_DB_URL=postgres://utente@localhost:5432/mio_sandbox scripts/alpha/start.sh
# Solo database locali il cui nome termina in _sandbox o _dev. Mai Neon, mai produzione.
set -euo pipefail
cd "$(dirname "$0")/../.."
DB_URL="${ALPHA_DB_URL:-postgres://postgres@localhost:5432/olive_alpha_sandbox}"
DB_NAME="${DB_URL##*/}"; DB_NAME="${DB_NAME%%\?*}"; ADMIN_URL="${DB_URL%/*}/postgres"
case "$DB_NAME" in *_sandbox|*_dev) ;; *) echo "Rifiutato: il database deve terminare in _sandbox o _dev" >&2; exit 1;; esac
psql "$ADMIN_URL" -Atc "SELECT 1 FROM pg_database WHERE datname = '$DB_NAME'" | grep -q 1 || psql "$ADMIN_URL" -c "CREATE DATABASE \"$DB_NAME\"" >/dev/null
DATABASE_URL="$DB_URL" pnpm -s db:migrate
export DATABASE_URL="$DB_URL" ALLOW_VIRTUAL_CLOCK=true SANDBOX_TIME_CONTROL=true NODE_ENV=development
# Il codice 75 significa «cambio di mondo» (nuova partita o ripresa): il server riparte sul mondo scelto.
while true; do
  set +e; (cd apps/api && npx tsx src/sandbox.ts); code=$?; set -e
  [ "$code" -eq 75 ] || exit "$code"
  echo "[alpha] cambio di mondo: riavvio"
done
