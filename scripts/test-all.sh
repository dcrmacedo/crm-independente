#!/usr/bin/env bash
# Suíte completa do CRM Independente (Etapas 10 a 12). SOMENTE TESTES LOCAIS.
# Pré-requisitos: Postgres 16 em localhost:5432; PostgREST em $POSTGREST_BIN; proxy da API em 3001
# (scripts/local-rest-proxy.cjs); Vite de testes em APP_URL (5173) com VITE_SUPABASE_URL apontando para o proxy;
# JWT_SECRET exportado na mesma chamada (segredo fictício, nunca gravado no projeto).
# Uso: JWT_SECRET=... bash scripts/test-all.sh   Gera um resumo em coverage/test-all-summary.txt.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export JWT_SECRET="${JWT_SECRET:?Defina JWT_SECRET (segredo de teste local)}"
LOG_DIR="$ROOT/coverage/test-all"
SUMMARY="$ROOT/coverage/test-all-summary.txt"
mkdir -p "$LOG_DIR"
: > "$SUMMARY"
FAILED=0

step() { # step <nome> <comando...>
  local name="$1"; shift
  local log="$LOG_DIR/$(echo "$name" | tr ' /' '__').log"
  "$@" >"$log" 2>&1
  local code=$?
  local res
  res=$(grep -E "RESULTADO|Resultado|Mutações detectadas|Tests  |pgTAP" "$log" | tail -2 | tr '\n' ' ')
  printf '%-34s exit=%-3s %s\n' "$name" "$code" "$res" | tee -a "$SUMMARY"
  [ "$code" -eq 0 ] || FAILED=$((FAILED+1))
}

cd "$ROOT/web"
step "tipos (tsc)"           npx tsc --noEmit
step "lint (eslint)"         npx eslint .
step "unitários (vitest)"    npx vitest run --coverage
step "build"                 npm run build
cd "$ROOT"
step "banco (pgTAP, 10 suítes)" bash scripts/test-db.sh --local
# Contagem real de asserções pgTAP desta rodada (ok/not ok) vai para o resumo abaixo.
step "mutações de RLS"        bash scripts/rls-mutations.sh
step "ponta a ponta: base"    bash scripts/e2e-local-run.sh
step "ponta a ponta: cadastros" bash scripts/e2e-crm-local-run.sh
step "ponta a ponta: funil"   bash scripts/e2e-funil-local-run.sh
step "ponta a ponta: suporte" bash scripts/e2e-suporte-local-run.sh
step "ponta a ponta: tarefas" bash scripts/e2e-tarefas-local-run.sh
step "ponta a ponta: integrações" bash scripts/e2e-integracoes-local-run.sh
step "ponta a ponta: relatórios"  bash scripts/e2e-relatorios-local-run.sh
step "ponta a ponta: segurança"   bash scripts/e2e-seguranca-local-run.sh
step "acessibilidade e responsividade" bash scripts/e2e-a11y-local-run.sh
step "homologação: lacunas (cadastros, telefone, senha)" bash scripts/e2e-homologacao-local-run.sh
step "publicação (GitHub Pages simulado)" bash scripts/e2e-publicacao-local-run.sh
step "CSP do build de produção" bash scripts/e2e-csp-local-run.sh
echo "pgTAP: $(cat "$LOG_DIR"/banco*.log | grep -c '^ok ') ok, $(cat "$LOG_DIR"/banco*.log | grep -c '^not ok') not ok" | tee -a "$SUMMARY"
echo "----" | tee -a "$SUMMARY"
if [ "$FAILED" -eq 0 ]; then echo "TODAS AS ETAPAS PASSARAM" | tee -a "$SUMMARY"; else echo "FALHAS: $FAILED etapa(s)" | tee -a "$SUMMARY"; fi
exit "$FAILED"
