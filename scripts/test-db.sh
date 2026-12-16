#!/usr/bin/env bash
# Aplica as migrations e executa os testes pgTAP.
#
# Uso local:   DATABASE_URL=postgresql://postgres@localhost:5432/postgres ./scripts/test-db.sh --local
# Supabase:    DATABASE_URL=<string de conexão do projeto> ./scripts/test-db.sh
#
# --local  cria o banco de teste "crm_test" do zero e aplica o shim de auth
#          (supabase/local). Nunca use --local contra um projeto real.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PSQL="${PSQL:-psql}"
LOCAL=0
[[ "${1:-}" == "--local" ]] && LOCAL=1

if [[ "$LOCAL" -eq 1 ]]; then
  BASE_URL="${DATABASE_URL:-postgresql://postgres@localhost:5432/postgres}"
  "$PSQL" "$BASE_URL" -v ON_ERROR_STOP=1 -q -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = 'crm_test' and pid <> pg_backend_pid()" -c "drop database if exists crm_test" -c "create database crm_test"
  DB_URL="${BASE_URL%/*}/crm_test"
  "$PSQL" "$DB_URL" -v ON_ERROR_STOP=1 -q -f "$ROOT/supabase/local/00_supabase_shim.sql"
else
  : "${DATABASE_URL:?Defina DATABASE_URL}"
  DB_URL="$DATABASE_URL"
fi

# pgTAP: no Supabase fica no schema extensions; localmente também.
"$PSQL" "$DB_URL" -v ON_ERROR_STOP=1 -q -c "create extension if not exists pgtap with schema extensions"

for f in "$ROOT"/supabase/migrations/*.sql; do
  echo ">> migration: $(basename "$f")"
  "$PSQL" "$DB_URL" -v ON_ERROR_STOP=1 -q -f "$f"
done

# SKIP_TESTS=1: só constrói o banco (usado pelo runner de mutações, que precisa de um banco limpo).
if [[ "${SKIP_TESTS:-0}" == "1" ]]; then
  echo "banco construído (SKIP_TESTS=1): testes não executados"
  exit 0
fi

FAIL=0
for t in "$ROOT"/supabase/tests/*.sql; do
  echo ">> teste: $(basename "$t")"
  OUT="$("$PSQL" "$DB_URL" -v ON_ERROR_STOP=1 -At -f "$t" 2>&1)" || FAIL=1
  echo "$OUT" | grep -E '^(ok|not ok|# )' || true
  if echo "$OUT" | grep -q '^not ok'; then FAIL=1; fi
  if echo "$OUT" | grep -qi 'error'; then FAIL=1; fi
done

if [[ "$FAIL" -ne 0 ]]; then echo "FALHOU"; exit 1; fi
echo "OK: todas as migrations aplicadas e todos os testes passaram"
