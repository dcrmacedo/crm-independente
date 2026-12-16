import { useEffect, useMemo, useState } from 'react';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { listMemberOptions } from '../../lib/crm/users';
import type { MemberOption } from '../../lib/crm/types';
import {
  CsvColumn, ConversationsReport, PERIOD_OPTIONS, PeriodPreset, PeriodRange, ReportKey, SALES_SITUATIONS,
  TASK_SITUATIONS, TICKET_SITUATIONS, TasksReport, TicketsReport, SalesReport,
  downloadCsv, fetchConversations, fetchSales, fetchTasks, fetchTickets, formatCount, formatMoney, formatPct,
  registerExport, reportFileName, resolvePeriod, toCsv, validatePeriod, TICKET_STATE_LABELS,
} from '../../lib/reports/reports';
import { KpiTile } from '../../components/charts/BarList';
import type { Action, Module } from '../../lib/rbac';
import { EmptyState, ErrorMessage, Loading, PageHeader, SuccessMessage } from '../../components/States';

type Grouping = 'responsavel' | 'etapa';

interface TabDef {
  key: ReportKey;
  label: string;
  module: Module;
  action: Action;
  moduleLabel: string;
}

const TABS: TabDef[] = [
  { key: 'vendas', label: 'Vendas', module: 'pipeline', action: 'view', moduleLabel: 'o funil' },
  { key: 'suporte', label: 'Suporte', module: 'support', action: 'view', moduleLabel: 'o suporte' },
  { key: 'tarefas', label: 'Tarefas', module: 'activities', action: 'view', moduleLabel: 'as tarefas' },
  { key: 'conversas', label: 'Conversas', module: 'inbox', action: 'view', moduleLabel: 'as conversas' },
];

interface TableCol {
  key: string;
  label: string;
  format?: (v: unknown) => string;
}

const money = (v: unknown) => formatMoney(Number(v ?? 0));
const count = (v: unknown) => formatCount(Number(v ?? 0));
const ownerName = (v: unknown) => (typeof v === 'string' && v.trim() ? v : 'Sem responsável');

const SALES_OWNER_COLS: TableCol[] = [
  { key: 'owner_name', label: 'Responsável', format: ownerName },
  { key: 'total', label: 'Total', format: count },
  { key: 'open_count', label: 'Abertas', format: count },
  { key: 'open_value', label: 'Valor aberto', format: money },
  { key: 'won_count', label: 'Ganhas', format: count },
  { key: 'won_value', label: 'Valor ganho', format: money },
  { key: 'lost_count', label: 'Perdidas', format: count },
  { key: 'lost_value', label: 'Valor perdido', format: money },
];
const SALES_STAGE_COLS: TableCol[] = [
  { key: 'stage_name', label: 'Etapa', format: (v) => (typeof v === 'string' ? v : 'Etapa removida') },
  { key: 'total', label: 'Total', format: count },
  { key: 'open_count', label: 'Abertas', format: count },
  { key: 'open_value', label: 'Valor aberto', format: money },
  { key: 'won_count', label: 'Ganhas', format: count },
  { key: 'lost_count', label: 'Perdidas', format: count },
];
const TICKET_OWNER_COLS: TableCol[] = [
  { key: 'owner_name', label: 'Responsável', format: ownerName },
  { key: 'total', label: 'Total', format: count },
  { key: 'open_count', label: 'Abertos', format: count },
  { key: 'resolved_count', label: 'Resolvidos ou fechados', format: count },
];
const TASK_OWNER_COLS: TableCol[] = [
  { key: 'owner_name', label: 'Responsável', format: ownerName },
  { key: 'total', label: 'Total', format: count },
  { key: 'pending_count', label: 'Pendentes', format: count },
  { key: 'overdue_count', label: 'Vencidas', format: count },
  { key: 'completed_count', label: 'Concluídas', format: count },
];
const CONVERSATION_OWNER_COLS: TableCol[] = [
  { key: 'owner_name', label: 'Responsável', format: ownerName },
  { key: 'total', label: 'Total', format: count },
  { key: 'open_count', label: 'Abertas', format: count },
  { key: 'unread_count', label: 'Não lidas', format: count },
];

/** Colunas da exportação: os mesmos campos da tabela, com valores crus (o CSV formata números). */
function csvColumns(cols: TableCol[]): CsvColumn[] {
  return cols.map((c) => ({ key: c.key, label: c.label }));
}

export function ReportsPage() {
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const canReports = can('reports', 'view');
  const canExport = can('reports', 'export');

  const available = TABS.filter((t) => can(t.module, t.action));
  const canPipeline = can('pipeline', 'view');

  const [tab, setTab] = useState<ReportKey>('vendas');
  const [preset, setPreset] = useState<PeriodPreset>('30d');
  const [custom, setCustom] = useState<PeriodRange>({ from: '', to: '' });
  const [owner, setOwner] = useState('');
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [stage, setStage] = useState('');
  const [stages, setStages] = useState<{ id: string; name: string }[]>([]);
  const [situacao, setSituacao] = useState('todas');
  const [grouping, setGrouping] = useState<Grouping>('responsavel');

  const [sales, setSales] = useState<SalesReport | null>(null);
  const [tickets, setTickets] = useState<TicketsReport | null>(null);
  const [tasks, setTasks] = useState<TasksReport | null>(null);
  const [conversations, setConversations] = useState<ConversationsReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const range = useMemo(() => resolvePeriod(preset, custom), [preset, custom]);
  const periodError = preset === 'personalizado' ? validatePeriod(custom) : null;
  const activeTab = available.find((t) => t.key === tab) ?? available[0];

  useEffect(() => {
    if (available.length && !available.some((t) => t.key === tab)) setTab(available[0].key);
  }, [available, tab]);

  useEffect(() => { setSituacao('todas'); setNotice(null); }, [tab]);

  useEffect(() => {
    if (!supabase || !tenantId || !membershipsReady) return;
    let cancelled = false;
    listMemberOptions(supabase, tenantId)
      .then((rows) => { if (!cancelled) setOwners(rows); })
      .catch(() => { if (!cancelled) setOwners([]); });
    if (canPipeline) {
      supabase.from('pipeline_stages').select('id, name, position').eq('tenant_id', tenantId).order('position')
        .then(({ data }) => { if (!cancelled) setStages((data ?? []) as { id: string; name: string }[]); });
    }
    return () => { cancelled = true; };
  }, [tenantId, membershipsReady, canPipeline]);

  // Primitivos nas dependências: range e activeTab mudam de referência a cada render.
  const tabKey = activeTab?.key;
  const rangeFrom = range.from;
  const rangeTo = range.to;
  useEffect(() => {
    if (!membershipsReady || !tabKey || periodError) return;
    if (!supabase || !tenantId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    const filters = { range: { from: rangeFrom, to: rangeTo }, owner: owner || null };
    const job =
      tabKey === 'vendas'
        ? fetchSales(supabase, tenantId, { ...filters, stage: stage || null, situacao }).then((r) => { if (!cancelled) setSales(r); })
        : tabKey === 'suporte'
          ? fetchTickets(supabase, tenantId, { ...filters, situacao }).then((r) => { if (!cancelled) setTickets(r); })
          : tabKey === 'tarefas'
            ? fetchTasks(supabase, tenantId, { ...filters, situacao }).then((r) => { if (!cancelled) setTasks(r); })
            : fetchConversations(supabase, tenantId, filters).then((r) => { if (!cancelled) setConversations(r); });
    job
      .catch((err) => { if (!cancelled) setError(friendlyError(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [membershipsReady, tabKey, tenantId, rangeFrom, rangeTo, owner, stage, situacao, periodError]);

  if (!membershipsReady) return <Loading />;
  if (!canReports) {
    return (
      <>
        <PageHeader title="Relatórios" />
        <EmptyState title="Sem permissão">Seu perfil não acessa relatórios nesta conta.</EmptyState>
      </>
    );
  }
  if (!activeTab) {
    return (
      <>
        <PageHeader title="Relatórios" />
        <EmptyState title="Sem permissão">Seu perfil não tem acesso a nenhum módulo com relatório.</EmptyState>
      </>
    );
  }

  const situacoes = activeTab.key === 'vendas' ? SALES_SITUATIONS
    : activeTab.key === 'suporte' ? TICKET_SITUATIONS
      : activeTab.key === 'tarefas' ? TASK_SITUATIONS : [];

  // Tabela exibida e colunas, conforme a aba e o agrupamento escolhido.
  let rows: Record<string, unknown>[] = [];
  let cols: TableCol[] = [];
  if (activeTab.key === 'vendas' && sales) {
    rows = (grouping === 'etapa' ? sales.by_stage : sales.by_owner) as unknown as Record<string, unknown>[];
    cols = grouping === 'etapa' ? SALES_STAGE_COLS : SALES_OWNER_COLS;
  } else if (activeTab.key === 'suporte' && tickets) {
    rows = tickets.by_owner as unknown as Record<string, unknown>[];
    cols = TICKET_OWNER_COLS;
  } else if (activeTab.key === 'tarefas' && tasks) {
    rows = tasks.by_owner as unknown as Record<string, unknown>[];
    cols = TASK_OWNER_COLS;
  } else if (activeTab.key === 'conversas' && conversations) {
    rows = conversations.by_owner as unknown as Record<string, unknown>[];
    cols = CONVERSATION_OWNER_COLS;
  }

  async function onExport() {
    if (!supabase || !tenantId || !activeTab || rows.length === 0) return;
    setExporting(true);
    setError(null);
    setNotice(null);
    try {
      // Primeiro a auditoria (nome do relatório e quantidade de linhas); só depois o download.
      await registerExport(supabase, tenantId, activeTab.key, rows.length);
      const csv = toCsv(csvColumns(cols), rows);
      downloadCsv(reportFileName(activeTab.key, range), csv);
      setNotice(`Relatório exportado: ${rows.length} linha(s).`);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Relatórios"
        description="Resultados por período, responsável, etapa e situação. Os dados seguem o seu acesso."
        actions={canExport ? (
          <button type="button" className="btn" onClick={onExport} disabled={exporting || rows.length === 0 || loading}>
            {exporting ? 'Exportando…' : 'Exportar CSV'}
          </button>
        ) : undefined}
      />

      <div className="tabs" role="tablist" aria-label="Tipo de relatório">
        {available.map((t) => (
          <button
            key={t.key}
            id={`tab-${t.key}`}
            type="button"
            role="tab"
            aria-selected={activeTab.key === t.key}
            aria-controls="relatorio-painel"
            className={`tab${activeTab.key === t.key ? ' is-active' : ''}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <form className="toolbar" role="search" aria-label="Filtros do relatório" onSubmit={(e) => e.preventDefault()}>
        <div className="field">
          <label htmlFor="rel-periodo">Período</label>
          <select id="rel-periodo" value={preset} onChange={(e) => setPreset(e.target.value as PeriodPreset)}>
            {PERIOD_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        {preset === 'personalizado' ? (
          <>
            <div className="field">
              <label htmlFor="rel-de">De</label>
              <input id="rel-de" type="date" value={custom.from ?? ''} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="rel-ate">Até</label>
              <input id="rel-ate" type="date" value={custom.to ?? ''} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
            </div>
          </>
        ) : null}
        <div className="field">
          <label htmlFor="rel-responsavel">Responsável</label>
          <select id="rel-responsavel" value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">Todos</option>
            {owners.map((o) => <option key={o.user_id} value={o.user_id}>{o.full_name || 'Sem nome'}</option>)}
          </select>
        </div>
        {activeTab.key === 'vendas' ? (
          <>
            <div className="field">
              <label htmlFor="rel-etapa">Etapa</label>
              <select id="rel-etapa" value={stage} onChange={(e) => setStage(e.target.value)}>
                <option value="">Todas</option>
                {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="rel-agrupar">Agrupar por</label>
              <select id="rel-agrupar" value={grouping} onChange={(e) => setGrouping(e.target.value as Grouping)}>
                <option value="responsavel">Responsável</option>
                <option value="etapa">Etapa</option>
              </select>
            </div>
          </>
        ) : null}
        {situacoes.length ? (
          <div className="field">
            <label htmlFor="rel-situacao">Situação</label>
            <select id="rel-situacao" value={situacao} onChange={(e) => setSituacao(e.target.value)}>
              {situacoes.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>
        ) : null}
      </form>

      {periodError ? <ErrorMessage>{periodError}</ErrorMessage> : null}
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {notice ? <SuccessMessage>{notice}</SuccessMessage> : null}

      <div id="relatorio-painel" role="tabpanel" aria-labelledby={`tab-${activeTab.key}`}>
        {loading && !rows.length ? <Loading label="Carregando relatório…" /> : null}

        {activeTab.key === 'vendas' && sales ? (
          <>
            <div className="kpi-grid">
              <KpiTile label="Valor em aberto" value={formatMoney(sales.summary.open_value)} hint={`${formatCount(sales.summary.open_count)} oportunidades`} />
              <KpiTile label="Previsão ponderada" value={formatMoney(sales.summary.weighted_value)} />
              <KpiTile label="Valor ganho" value={formatMoney(sales.summary.won_value)} hint={`${formatCount(sales.summary.won_count)} negócios`} />
              <KpiTile label="Valor perdido" value={formatMoney(sales.summary.lost_value)} hint={`${formatCount(sales.summary.lost_count)} negócios`} />
              <KpiTile label="Conversão" value={formatPct(sales.summary.conversion_pct)} hint="ganhos sobre fechados" />
            </div>
          </>
        ) : null}
        {activeTab.key === 'suporte' && tickets ? (
          <>
            <div className="kpi-grid">
              <KpiTile label="Total" value={formatCount(tickets.summary.total)} />
              <KpiTile label="Abertos" value={formatCount(tickets.summary.open_count)} />
              <KpiTile label="SLA vencido" value={formatCount(tickets.summary.sla_overdue_count)} />
              <KpiTile label="Taxa de resolução" value={formatPct(tickets.summary.resolution_pct)} />
            </div>
            <p className="chart-card__note">
              Situações: {tickets.by_state.map((s) => `${TICKET_STATE_LABELS[s.state] ?? s.state} ${s.total}`).join(' · ') || 'nenhuma'}.
            </p>
          </>
        ) : null}
        {activeTab.key === 'tarefas' && tasks ? (
          <div className="kpi-grid">
            <KpiTile label="Total" value={formatCount(tasks.summary.total)} />
            <KpiTile label="Pendentes" value={formatCount(tasks.summary.pending_count)} />
            <KpiTile label="Vencidas" value={formatCount(tasks.summary.overdue_count)} />
            <KpiTile label="Conclusão" value={formatPct(tasks.summary.completion_pct)} />
          </div>
        ) : null}
        {activeTab.key === 'conversas' && conversations ? (
          <div className="kpi-grid">
            <KpiTile label="Total" value={formatCount(conversations.summary.total)} />
            <KpiTile label="Abertas" value={formatCount(conversations.summary.open_count)} />
            <KpiTile label="Não lidas" value={formatCount(conversations.summary.unread_count)} />
            <KpiTile label="Recebidas" value={formatCount(conversations.summary.inbound_messages)} />
            <KpiTile label="Enviadas" value={formatCount(conversations.summary.outbound_messages)} />
          </div>
        ) : null}

        {rows.length === 0 && !loading ? (
          <EmptyState title="Nenhum resultado">Ajuste o período ou os filtros para ver dados.</EmptyState>
        ) : null}

        {rows.length > 0 ? (
          <div className="table-wrap">
            <table className="table">
              <caption className="sr-only">{activeTab.label}, dados agrupados</caption>
              <thead>
                <tr>{cols.map((c) => <th key={c.key} scope="col">{c.label}</th>)}</tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={`${String(row.owner_user_id ?? row.stage_id ?? i)}`}>
                    {cols.map((c) => (
                      <td key={c.key}>{c.format ? c.format(row[c.key]) : String(row[c.key] ?? '')}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </>
  );
}
