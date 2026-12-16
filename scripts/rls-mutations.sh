#!/usr/bin/env bash
# Mutações de RLS e de grants: cada uma é aplicada dentro de uma transação, a suíte pgTAP correspondente precisa
# falhar, e a transação é desfeita. Depois, uma impressão digital de políticas e grants é comparada com a de antes:
# se diferir, a restauração falhou e o script para.
# Uso: DATABASE_URL=... ./scripts/rls-mutations.sh   (requer o banco de teste já construído por test-db.sh --local)
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB_URL="${DATABASE_URL:-postgresql://postgres@127.0.0.1:5432/crm_test}"
PSQL="${PSQL:-psql}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Reconstrói o banco de teste do zero (sem rodar as suítes): seeds ou testes anteriores comitados
# no mesmo banco fariam as fixtures colidirem e abortariam a transação antes das asserções.
if [[ "${SKIP_REBUILD:-0}" != "1" ]]; then
  pkill -f postgrest 2>/dev/null || true   # o PostgREST local mantém conexões abertas no banco de teste
  sleep 1
  BASE_URL="${DATABASE_URL_BASE:-postgresql://postgres@127.0.0.1:5432/postgres}"
  DATABASE_URL="$BASE_URL" SKIP_TESTS=1 "$ROOT/scripts/test-db.sh" --local >/dev/null || { echo "falha ao construir o banco"; exit 3; }
fi

fingerprint() {
  "$PSQL" "$DB_URL" -At -c "
    select md5(coalesce(string_agg(x, '|' order by x), ''))
    from (
      select 'pol:'||tablename||':'||policyname||':'||cmd||':'||coalesce(qual,'')||':'||coalesce(with_check,'') x from pg_policies where schemaname='public'
      union all
      select 'grant:'||table_name||':'||grantee||':'||privilege_type from information_schema.role_table_grants where table_schema='public'
      union all
      select 'colgrant:'||table_name||':'||grantee||':'||column_name||':'||privilege_type from information_schema.column_privileges where table_schema='public' and grantee in ('authenticated','anon')
    ) t;"
}

# nome | SQL da mutação | suíte afetada | mínimo de falhas esperadas
MUTATIONS=(
"opportunities_select aberta|drop policy opportunities_select on public.opportunities; create policy opportunities_select on public.opportunities for select to authenticated using (true);|04_funil.sql|1"
"tickets_select aberta|drop policy tickets_select on public.tickets; create policy tickets_select on public.tickets for select to authenticated using (true);|05_suporte_whatsapp.sql|1"
"whatsapp_conversations_select aberta|drop policy whatsapp_conversations_select on public.whatsapp_conversations; create policy whatsapp_conversations_select on public.whatsapp_conversations for select to authenticated using (true);|05_suporte_whatsapp.sql|1"
"tasks_select aberta|drop policy tasks_select on public.tasks; create policy tasks_select on public.tasks for select to authenticated using (true);|06_tarefas_automacao.sql|1"
"automation_flows_select aberta|drop policy automation_flows_select on public.automation_flows; create policy automation_flows_select on public.automation_flows for select to authenticated using (true);|06_tarefas_automacao.sql|1"
"api_keys_select aberta|drop policy api_keys_select_integracoes on public.api_keys; create policy api_keys_select_integracoes on public.api_keys for select to authenticated using (true);|07_integracoes.sql|1"
"webhook_endpoints_select aberta|drop policy webhook_endpoints_select_integracoes on public.webhook_endpoints; create policy webhook_endpoints_select_integracoes on public.webhook_endpoints for select to authenticated using (true);|07_integracoes.sql|1"
"companies_select aberta|drop policy companies_select on public.companies; create policy companies_select on public.companies for select to authenticated using (true);|03_cadastros.sql|1"
"contacts_select aberta|drop policy contacts_select on public.contacts; create policy contacts_select on public.contacts for select to authenticated using (true);|03_cadastros.sql|1"
"contact_consents_select aberta|drop policy contact_consents_select on public.contact_consents; create policy contact_consents_select on public.contact_consents for select to authenticated using (true);|09_seguranca_lgpd.sql|1"
"auditoria titular sem restrição|drop policy audit_logs_titular_admin on public.audit_logs;|09_seguranca_lgpd.sql|1"
"insert direto em consentimentos|grant insert on public.contact_consents to authenticated;|09_seguranca_lgpd.sql|1"
"update direto em retenção|grant update on public.retention_policies to authenticated;|09_seguranca_lgpd.sql|1"
"delete de vínculos sem escopo|drop policy memberships_delete on public.memberships; create policy memberships_delete on public.memberships for delete to authenticated using (true);|01_isolation_rbac.sql|1"
)

echo "Mutação | suíte | falhas detectadas | restaurado"
echo "--- | --- | --- | ---"
total=0; detected=0; restored_all=true; failed_rows=()
for row in "${MUTATIONS[@]}"; do
  IFS='|' read -r name sql suite min <<< "$row"
  total=$((total+1))
  before="$(fingerprint)"
  {
    echo "begin;"
    echo "$sql"
    cat "$ROOT/supabase/tests/$suite"
  } > "$WORK/mut.sql"
  out="$("$PSQL" "$DB_URL" -At -f "$WORK/mut.sql" 2>&1)"
  fails="$(echo "$out" | grep -c '^not ok')"
  sqlerr="$(echo "$out" | grep -c 'ERROR:')"
  if [[ "$sqlerr" -gt 0 ]]; then
    echo "$name | $suite | ERRO SQL ($sqlerr) | - "
    echo "$out" | grep 'ERROR:' | head -2 >&2
    restored_all=false; failed_rows+=("$name (erro SQL)"); continue
  fi
  after="$(fingerprint)"
  restored="sim"
  if [[ "$before" != "$after" ]]; then restored="NÃO"; restored_all=false; fi
  if [[ "$fails" -ge "$min" ]]; then detected=$((detected+1)); status="$fails"; else status="$fails (esperado ≥ $min)"; failed_rows+=("$name"); fi
  echo "$name | $suite | $status | $restored"
done
echo ""
echo "Mutações detectadas: $detected de $total"
if [[ "$restored_all" != true ]]; then echo "ERRO: o banco não voltou ao estado original em alguma mutação"; exit 2; fi
if [[ "$detected" -ne "$total" ]]; then echo "NÃO DETECTADAS: ${failed_rows[*]}"; exit 1; fi
exit 0
