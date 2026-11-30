#!/usr/bin/env bash
# Apply every migration to an empty Postgres, run tests_rls.sql, and fail unless every check passed.
# Uses the standard PG* environment variables (PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
supa="$here/.."
psql_q=(psql -v ON_ERROR_STOP=1 -q)

"${psql_q[@]}" -f "$here/auth_stub.sql" >/dev/null
for f in "$supa"/migrations/*.sql; do
  echo "applying $(basename "$f")"
  "${psql_q[@]}" -f "$f" >/dev/null 2>&1 || { "${psql_q[@]}" -f "$f"; exit 1; }
done
# Re-running the newest migration must be harmless (people re-paste it in the SQL Editor).
"${psql_q[@]}" -f "$(ls "$supa"/migrations/*.sql | tail -1)" >/dev/null 2>&1

out="$(psql -v ON_ERROR_STOP=1 -At -F '|' -f "$supa/tests_rls.sql" 2>&1 | grep -E '\|[tf]$' || true)"
echo "$out"
total="$(printf '%s\n' "$out" | grep -c . || true)"
failed="$(printf '%s\n' "$out" | grep -c '|f$' || true)"
if [ "$total" -lt 19 ] || [ "$failed" -ne 0 ]; then
  echo "RLS tests: $failed failed out of $total (expected at least 19, all passing)"
  exit 1
fi
echo "RLS tests: all $total passed"
