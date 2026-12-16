import { useEffect, useMemo, useState } from 'react';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { listMemberOptions } from '../../lib/crm/users';
import type { MemberOption } from '../../lib/crm/types';
import {
  DashboardReport, PERIOD_OPTIONS, PeriodPreset, PeriodRange, TICKET_STATE_LABELS,
  fetchDashboard, formatCount, formatMoney, formatPct, resolvePeriod, validatePeriod,
} from '../../lib/reports/reports';
import { BarList, KpiTile, NoAccessCard } from '../../components/charts/BarList';
import { EmptyState, ErrorMessage, Loading, PageHeader } from '../../components/States';

export function DashboardPage() {
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const canView = can('dashboard', 'view');

  const [preset, setPreset] = useState<PeriodPreset>('30d');
  const [custom, setCustom] = useState<PeriodRange>({ from: '', to: '' });
  const [owner, setOwner] = useState('');
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [data, setData] = useState<DashboardReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const range = useMemo(() => resolvePeriod(preset, custom), [preset, custom]);
  const periodError = preset === 'personalizado' ? validatePeriod(custom) : null;

  useEffect(() => {
    if (!supabase || !tenantId || !membershipsReady) return;
    let cancelled = false;
    listMemberOptions(supabase, tenantId)
      .then((rows) => { if (!cancelled) setOwners(rows); })
      .catch(() => { if (!cancelled) setOwners([]); });
    return () => { cancelled = true; };
  }, [tenantId, membershipsReady]);

  // Primitivos nas dependências: o objeto range muda de referência a cada render.
  const rangeFrom = range.from;
  const rangeTo = range.to;
  useEffect(() => {
    if (!membershipsReady) return;
    if (!supabase || !tenantId || !canView || periodError) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetchDashboard(supabase, tenantId, { range: { from: rangeFrom, to: rangeTo }, owner: owner || null })
      .then((d) => { if (!cancelled) { setData(d); setError(null); } })
      .catch((err) => { if (!cancelled) setError(friendlyError(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [tenantId, membershipsReady, canView, rangeFrom, rangeTo, owner, periodError]);

  if (!membershipsReady) return <Loading />;
  if (!canView) {
    return (
      <>
        <PageHeader title="Painel comercial" />
        <EmptyState title="Sem permissão">Seu perfil não acessa o painel desta conta.</EmptyState>
      </>
    );
  }

  const canSales = can('pipeline', 'view');
  const canSupport = can('support', 'view');
  const canTasks = can('activities', 'view');
  const canInbox = can('inbox', 'view');

  const stageBars = (data?.by_stage ?? [])
    .slice()
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map((s) => ({ label: s.stage_name ?? 'Etapa', value: Number(s.open_value ?? 0) }));
  const stateBars = (data?.tickets_by_state ?? []).map((s) => ({
    label: TICKET_STATE_LABELS[s.state] ?? s.state,
    value: Number(s.total ?? 0),
  }));

  return (
    <>
      <PageHeader
        title="Painel comercial"
        description="Indicadores de vendas, funil, suporte, tarefas e conversas. Cada número respeita o seu acesso."
      />

      <form className="toolbar" role="search" aria-label="Filtros do painel" onSubmit={(e) => e.preventDefault()}>
        <div className="field">
          <label htmlFor="painel-periodo">Período</label>
          <select id="painel-periodo" value={preset} onChange={(e) => setPreset(e.target.value as PeriodPreset)}>
            {PERIOD_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        {preset === 'personalizado' ? (
          <>
            <div className="field">
              <label htmlFor="painel-de">De</label>
              <input id="painel-de" type="date" value={custom.from ?? ''} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="painel-ate">Até</label>
              <input id="painel-ate" type="date" value={custom.to ?? ''} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
            </div>
          </>
        ) : null}
        <div className="field">
          <label htmlFor="painel-responsavel">Responsável</label>
          <select id="painel-responsavel" value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">Todos</option>
            {owners.map((o) => <option key={o.user_id} value={o.user_id}>{o.full_name || 'Sem nome'}</option>)}
          </select>
        </div>
      </form>

      {periodError ? <ErrorMessage>{periodError}</ErrorMessage> : null}
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {loading && !data ? <Loading label="Carregando indicadores…" /> : null}

      {data ? (
        <div className="dashboard-grid">
          <section aria-labelledby="painel-vendas">
            <h2 id="painel-vendas" className="section-title">Vendas</h2>
            {canSales ? (
              <>
                <div className="kpi-grid">
                  <KpiTile label="Valor em aberto" value={formatMoney(data.sales.open_value)} hint={`${formatCount(data.sales.open_count)} oportunidades`} />
                  <KpiTile label="Previsão ponderada" value={formatMoney(data.sales.weighted_value)} hint="valor × probabilidade" />
                  <KpiTile label="Ganho no período" value={formatMoney(data.sales.won_value)} hint={`${formatCount(data.sales.won_count)} negócios`} />
                  <KpiTile label="Conversão" value={formatPct(data.sales.conversion_pct)} hint="ganhos sobre fechados" />
                </div>
                <BarList title="Valor em aberto por etapa" items={stageBars} format={formatMoney} emptyLabel="Nenhuma oportunidade aberta no período." />
              </>
            ) : (
              <NoAccessCard title="Funil e vendas" module="o funil" />
            )}
          </section>

          <section aria-labelledby="painel-suporte">
            <h2 id="painel-suporte" className="section-title">Suporte</h2>
            {canSupport ? (
              <>
                <div className="kpi-grid">
                  <KpiTile label="Chamados abertos" value={formatCount(data.tickets.open_count)} hint={`de ${formatCount(data.tickets.total)} no período`} />
                  <KpiTile label="SLA vencido" value={formatCount(data.tickets.sla_overdue_count)} hint="abertos com prazo vencido" />
                  <KpiTile label="Resolvidos ou fechados" value={formatCount(data.tickets.resolved_count + data.tickets.closed_count)} />
                  <KpiTile label="Taxa de resolução" value={formatPct(data.tickets.resolution_pct)} />
                </div>
                <BarList title="Chamados por situação" items={stateBars} format={formatCount} emptyLabel="Nenhum chamado no período." />
                {data.tickets.total > 0 ? (
                  <p className="chart-card__note">Prioridades e responsáveis estão em Relatórios → Suporte.</p>
                ) : null}
              </>
            ) : (
              <NoAccessCard title="Suporte" module="o suporte" />
            )}
          </section>

          <section aria-labelledby="painel-tarefas">
            <h2 id="painel-tarefas" className="section-title">Tarefas</h2>
            {canTasks ? (
              <div className="kpi-grid">
                <KpiTile label="Pendentes" value={formatCount(data.tasks.pending_count)} />
                <KpiTile label="Vencidas" value={formatCount(data.tasks.overdue_count)} hint="pendentes com prazo passado" />
                <KpiTile label="Concluídas" value={formatCount(data.tasks.completed_count)} hint="no período" />
                <KpiTile label="Conclusão" value={formatPct(data.tasks.completion_pct)} />
              </div>
            ) : (
              <NoAccessCard title="Tarefas" module="as tarefas" />
            )}
          </section>

          <section aria-labelledby="painel-conversas">
            <h2 id="painel-conversas" className="section-title">Conversas</h2>
            {canInbox ? (
              <div className="kpi-grid">
                <KpiTile label="Conversas abertas" value={formatCount(data.conversations.open_count)} hint={`de ${formatCount(data.conversations.total)} no período`} />
                <KpiTile label="Não lidas" value={formatCount(data.conversations.unread_count)} />
                <KpiTile label="Mensagens recebidas" value={formatCount(data.conversations.inbound_messages)} />
                <KpiTile label="Mensagens enviadas" value={formatCount(data.conversations.outbound_messages)} />
              </div>
            ) : (
              <NoAccessCard title="Conversas" module="as conversas" />
            )}
          </section>
        </div>
      ) : null}

    </>
  );
}
