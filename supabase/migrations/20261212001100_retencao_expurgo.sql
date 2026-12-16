-- =============================================================================
-- Etapa 09 — Retenção e expurgo (migration 1100).
--
-- Políticas de retenção por conta, configuráveis pelo administrador (30 a 3650 dias):
--   * mensagens_whatsapp: o texto das mensagens mais antigas que o prazo é substituído por um aviso.
--     A linha da mensagem (data, direção, situação) é mantida para as métricas.
--   * uso_api: o registro de uso da API mais antigo que o prazo é removido.
-- A trilha de auditoria (audit_logs) NÃO entra na retenção: ela é imutável por gatilho e
-- preserva o histórico de conformidade. Nenhuma função de expurgo apaga audit_logs.
-- Expurgo só por administrador (administration.admin), registrado na auditoria com contagens.
-- =============================================================================

create table if not exists public.retention_policies (
  tenant_id       uuid not null references public.tenants (id),
  kind            text not null check (kind in ('mensagens_whatsapp', 'uso_api')),
  retention_days  integer not null check (retention_days between 30 and 3650),
  updated_by      uuid references auth.users (id) on delete set null,
  updated_at      timestamptz not null default now(),
  primary key (tenant_id, kind)
);

alter table public.retention_policies enable row level security;

drop policy if exists retention_policies_select on public.retention_policies;
create policy retention_policies_select on public.retention_policies for select to authenticated
  using (public.is_active_member(tenant_id) and public.has_permission(tenant_id, 'administration', 'admin'));

revoke all on public.retention_policies from anon, authenticated;
grant select on public.retention_policies to authenticated;

-- Define ou altera o prazo de uma política (somente administrador).
create or replace function public.set_retention_policy(p_tenant uuid, p_kind text, p_days integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_tenant is null or not public.has_permission(p_tenant, 'administration', 'admin') then
    raise exception 'Sem permissão para alterar a retenção' using errcode = '42501';
  end if;
  if p_kind not in ('mensagens_whatsapp', 'uso_api') then
    raise exception 'Tipo de retenção inválido' using errcode = '22023';
  end if;
  if p_days is null or p_days < 30 or p_days > 3650 then
    raise exception 'O prazo deve ficar entre 30 e 3650 dias' using errcode = '22023';
  end if;
  insert into public.retention_policies (tenant_id, kind, retention_days, updated_by, updated_at)
  values (p_tenant, p_kind, p_days, auth.uid(), now())
  on conflict (tenant_id, kind) do update
    set retention_days = excluded.retention_days, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  perform public.record_audit(p_tenant, 'retention.policy_set', 'retention', p_kind,
    jsonb_build_object('days', p_days));
end;
$$;

-- Executa o expurgo de um tipo, conforme o prazo configurado. Devolve as contagens.
create or replace function public.run_retention(p_tenant uuid, p_kind text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days integer;
  v_rows integer := 0;
begin
  if p_tenant is null or not public.has_permission(p_tenant, 'administration', 'admin') then
    raise exception 'Sem permissão para executar a retenção' using errcode = '42501';
  end if;
  if p_kind not in ('mensagens_whatsapp', 'uso_api') then
    raise exception 'Tipo de retenção inválido' using errcode = '22023';
  end if;
  select retention_days into v_days from public.retention_policies
   where tenant_id = p_tenant and kind = p_kind;
  if v_days is null then
    raise exception 'Política de retenção não configurada para este tipo' using errcode = '22023';
  end if;

  if p_kind = 'mensagens_whatsapp' then
    update public.whatsapp_messages
       set body = '[expurgada por retenção]'
     where tenant_id = p_tenant
       and occurred_at < now() - make_interval(days => v_days)
       and body <> '[expurgada por retenção]';
    get diagnostics v_rows = row_count;
  else
    delete from public.api_usage_log
     where tenant_id = p_tenant
       and created_at < now() - make_interval(days => v_days);
    get diagnostics v_rows = row_count;
  end if;

  perform public.record_audit(p_tenant, 'retention.ran', 'retention', p_kind,
    jsonb_build_object('rows', v_rows, 'days', v_days));
  return jsonb_build_object('kind', p_kind, 'rows', v_rows, 'days', v_days);
end;
$$;

revoke all on function public.set_retention_policy(uuid, text, integer) from public, anon;
revoke all on function public.run_retention(uuid, text) from public, anon;
grant execute on function public.set_retention_policy(uuid, text, integer) to authenticated;
grant execute on function public.run_retention(uuid, text) to authenticated;
