import type { SupabaseClient } from '@supabase/supabase-js';

// ---------------------------------------------------------------- períodos ---

export type PeriodPreset = '7d' | '30d' | '90d' | 'mes' | 'personalizado';

export const PERIOD_OPTIONS: { value: PeriodPreset; label: string }[] = [
  { value: '7d', label: 'Últimos 7 dias' },
  { value: '30d', label: 'Últimos 30 dias' },
  { value: '90d', label: 'Últimos 90 dias' },
  { value: 'mes', label: 'Mês atual' },
  { value: 'personalizado', label: 'Personalizado' },
];

export interface PeriodRange {
  from: string | null;
  to: string | null;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Data local no formato AAAA-MM-DD (sem conversão para UTC, que deslocaria o dia no Brasil). */
export function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(d: Date, delta: number): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  copy.setDate(copy.getDate() + delta);
  return copy;
}

/**
 * Converte a escolha do usuário em datas do período. "Últimos N dias" inclui hoje.
 * Para "personalizado", usa as datas informadas (ou null, que significa sem limite).
 */
export function resolvePeriod(
  preset: PeriodPreset,
  custom: PeriodRange,
  today: Date = new Date(),
): PeriodRange {
  const todayIso = toIsoDate(today);
  switch (preset) {
    case '7d':
      return { from: toIsoDate(addDays(today, -6)), to: todayIso };
    case '30d':
      return { from: toIsoDate(addDays(today, -29)), to: todayIso };
    case '90d':
      return { from: toIsoDate(addDays(today, -89)), to: todayIso };
    case 'mes':
      return { from: toIsoDate(new Date(today.getFullYear(), today.getMonth(), 1)), to: todayIso };
    case 'personalizado':
      return { from: custom.from || null, to: custom.to || null };
  }
}

/** Valida as datas do período personalizado. Retorna mensagem ou null. */
export function validatePeriod(range: PeriodRange): string | null {
  if (range.from && !ISO_DATE_RE.test(range.from)) return 'Informe uma data inicial válida.';
  if (range.to && !ISO_DATE_RE.test(range.to)) return 'Informe uma data final válida.';
  if (range.from && range.to && range.from > range.to) {
    return 'A data inicial não pode ser posterior à data final.';
  }
  return null;
}

// ---------------------------------------------------------------- situações ---

export const SALES_SITUATIONS = [
  { value: 'todas', label: 'Todas' },
  { value: 'aberta', label: 'Abertas' },
  { value: 'ganha', label: 'Ganhas' },
  { value: 'perdida', label: 'Perdidas' },
] as const;

export const TICKET_SITUATIONS = [
  { value: 'todas', label: 'Todos' },
  { value: 'abertas', label: 'Abertos' },
  { value: 'resolvidas', label: 'Resolvidos ou fechados' },
] as const;

export const TASK_SITUATIONS = [
  { value: 'todas', label: 'Todas' },
  { value: 'pendente', label: 'Pendentes' },
  { value: 'concluida', label: 'Concluídas' },
  { value: 'cancelada', label: 'Canceladas' },
] as const;

export const TICKET_STATE_LABELS: Record<string, string> = {
  aberto: 'Aberto',
  em_andamento: 'Em andamento',
  aguardando_cliente: 'Aguardando cliente',
  resolvido: 'Resolvido',
  fechado: 'Fechado',
};

export const PRIORITY_LABELS: Record<string, string> = {
  baixa: 'Baixa',
  media: 'Média',
  alta: 'Alta',
  urgente: 'Urgente',
};

// ---------------------------------------------------------------- formatação ---

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export function formatMoney(value: number | null | undefined): string {
  return BRL.format(Number(value ?? 0));
}

export function formatCount(value: number | null | undefined): string {
  return String(Number(value ?? 0));
}

/** Percentual com uma casa decimal. Quando não há base (null), mostra travessão. */
export function formatPct(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  return `${Number(value).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

// ---------------------------------------------------------------- CSV ---

export interface CsvColumn {
  key: string;
  label: string;
}

/**
 * Monta CSV para planilhas em português: separador ponto e vírgula, quebra CRLF, números com vírgula decimal.
 * Textos que começam com =, +, -, @ ou tabulação recebem apóstrofo, para não virar fórmula ao abrir.
 */
export function toCsv(columns: CsvColumn[], rows: Record<string, unknown>[]): string {
  const header = columns.map((c) => escapeCell(c.label)).join(';');
  const body = rows.map((row) => columns.map((c) => formatCell(row[c.key])).join(';'));
  return [header, ...body].join('\r\n');
}

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isInteger(value) ? String(value) : value.toFixed(2).replace('.', ',');
  }
  return escapeCell(String(value));
}

export function escapeCell(text: string): string {
  let out = text;
  if (/^[=+\-@\t\r]/.test(out)) out = `'${out}`;
  if (/[;"\r\n]/.test(out)) out = `"${out.replace(/"/g, '""')}"`;
  return out;
}

/** Nome de arquivo seguro: só letras ASCII, dígitos e hífens. */
export function reportFileName(report: string, range: PeriodRange, today: Date = new Date()): string {
  const from = range.from ?? 'inicio';
  const to = range.to ?? toIsoDate(today);
  return `relatorio-${report}-${from}-${to}.csv`;
}

/** Prefixa BOM UTF-8 para o Excel reconhecer acentos. */
export function csvWithBom(csv: string): string {
  return `\uFEFF${csv}`;
}

// ---------------------------------------------------------------- tipos das respostas ---

export interface SalesSummary {
  total: number;
  open_count: number;
  open_value: number;
  weighted_value: number;
  won_count: number;
  won_value: number;
  lost_count: number;
  lost_value: number;
  conversion_pct: number | null;
}

export interface StageRow {
  stage_id: string | null;
  stage_name: string | null;
  position: number | null;
  total: number;
  open_count: number;
  open_value: number;
  won_count: number;
  lost_count: number;
}

export interface OwnerSalesRow {
  owner_user_id: string | null;
  owner_name: string;
  total: number;
  open_count: number;
  open_value: number;
  won_count: number;
  won_value: number;
  lost_count: number;
  lost_value: number;
}

export interface SalesReport {
  summary: SalesSummary;
  by_stage: StageRow[];
  by_owner: OwnerSalesRow[];
}

export interface TicketsSummary {
  total: number;
  open_count: number;
  resolved_count: number;
  closed_count: number;
  sla_overdue_count: number;
  resolution_pct: number | null;
}

export interface TicketsReport {
  summary: TicketsSummary;
  by_state: { state: string; total: number }[];
  by_priority: { priority: string; total: number; open_count: number }[];
  by_owner: { owner_user_id: string | null; owner_name: string; total: number; open_count: number; resolved_count: number }[];
}

export interface TasksSummary {
  total: number;
  pending_count: number;
  completed_count: number;
  cancelled_count: number;
  overdue_count: number;
  completion_pct: number | null;
}

export interface TasksReport {
  summary: TasksSummary;
  by_owner: { owner_user_id: string | null; owner_name: string; total: number; pending_count: number; overdue_count: number; completed_count: number }[];
}

export interface ConversationsSummary {
  total: number;
  open_count: number;
  unread_count: number;
  inbound_messages: number;
  outbound_messages: number;
}

export interface ConversationsReport {
  summary: ConversationsSummary;
  by_owner: { owner_user_id: string | null; owner_name: string; total: number; open_count: number; unread_count: number }[];
}

export interface DashboardReport {
  sales: SalesSummary;
  by_stage: StageRow[];
  tickets: TicketsSummary;
  tickets_by_state: { state: string; total: number }[];
  tasks: TasksSummary;
  conversations: ConversationsSummary;
}

// ---------------------------------------------------------------- chamadas ao banco ---
// Todas as leituras passam por RPCs com SECURITY INVOKER: o banco aplica RLS e RBAC ao usuário que chama.

export interface ReportFilters {
  range: PeriodRange;
  owner: string | null;
}

function rpcArgs(tenantId: string, f: ReportFilters) {
  return { p_tenant: tenantId, p_from: f.range.from, p_to: f.range.to, p_owner: f.owner || null };
}

export async function fetchDashboard(db: SupabaseClient, tenantId: string, f: ReportFilters): Promise<DashboardReport> {
  const { data, error } = await db.rpc('report_dashboard', rpcArgs(tenantId, f));
  if (error) throw error;
  return data as DashboardReport;
}

export async function fetchSales(
  db: SupabaseClient,
  tenantId: string,
  f: ReportFilters & { stage: string | null; situacao: string },
): Promise<SalesReport> {
  const { data, error } = await db.rpc('report_sales', {
    ...rpcArgs(tenantId, f),
    p_stage: f.stage || null,
    p_situacao: f.situacao,
  });
  if (error) throw error;
  return data as SalesReport;
}

export async function fetchTickets(
  db: SupabaseClient,
  tenantId: string,
  f: ReportFilters & { situacao: string },
): Promise<TicketsReport> {
  const { data, error } = await db.rpc('report_tickets', { ...rpcArgs(tenantId, f), p_situacao: f.situacao });
  if (error) throw error;
  return data as TicketsReport;
}

export async function fetchTasks(
  db: SupabaseClient,
  tenantId: string,
  f: ReportFilters & { situacao: string },
): Promise<TasksReport> {
  const { data, error } = await db.rpc('report_tasks', { ...rpcArgs(tenantId, f), p_situacao: f.situacao });
  if (error) throw error;
  return data as TasksReport;
}

export async function fetchConversations(db: SupabaseClient, tenantId: string, f: ReportFilters): Promise<ConversationsReport> {
  const { data, error } = await db.rpc('report_conversations', rpcArgs(tenantId, f));
  if (error) throw error;
  return data as ConversationsReport;
}

export type ReportKey = 'vendas' | 'suporte' | 'tarefas' | 'conversas';

/** Registra a exportação na auditoria (somente nome e quantidade de linhas) antes de baixar o arquivo. */
export async function registerExport(db: SupabaseClient, tenantId: string, report: ReportKey, rows: number): Promise<void> {
  const { error } = await db.rpc('register_report_export', { p_tenant: tenantId, p_report: report, p_rows: rows });
  if (error) throw error;
}

/** Baixa o CSV no navegador. Só deve ser chamada depois de registerExport ter sucesso. */
export function downloadCsv(fileName: string, csv: string): void {
  const blob = new Blob([csvWithBom(csv)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
