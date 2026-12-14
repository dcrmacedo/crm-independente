import type { SupabaseClient } from '@supabase/supabase-js';
import type { RecordStatus } from '../crm/types';
import { safeSort, sanitizeSearch } from '../crm/validators';
import { TASK_PRIORITIES } from '../tasks/tasks';

export const MAX_CONDITIONS = 5;
export const MAX_ACTIONS = 5;
export const MAX_DUE_HOURS = 8760;

export const TRIGGERS = [
  { value: 'opportunity_stage_changed', label: 'Oportunidade mudou de etapa', module: 'opportunities' },
  { value: 'opportunity_won', label: 'Oportunidade ganha', module: 'opportunities' },
  { value: 'opportunity_lost', label: 'Oportunidade perdida', module: 'opportunities' },
  { value: 'ticket_created', label: 'Chamado aberto', module: 'tickets' },
  { value: 'ticket_state_changed', label: 'Situação do chamado mudou', module: 'tickets' },
  { value: 'task_completed', label: 'Tarefa concluída', module: 'tasks' },
] as const;
export type TriggerType = (typeof TRIGGERS)[number]['value'];
export type TriggerModule = (typeof TRIGGERS)[number]['module'];

const OPPORTUNITY_FIELDS = ['stage_id', 'pipeline_id', 'outcome', 'probability', 'value', 'source', 'owner_user_id'] as const;
const TICKET_FIELDS = ['state', 'priority', 'category', 'owner_user_id'] as const;
const TASK_FIELDS = ['priority', 'task_type', 'owner_user_id'] as const;

/** Mesma lista do banco (automation_fields). */
export function fieldsForTrigger(trigger: string): readonly string[] {
  if (trigger.startsWith('opportunity')) return OPPORTUNITY_FIELDS;
  if (trigger.startsWith('ticket')) return TICKET_FIELDS;
  if (trigger === 'task_completed') return TASK_FIELDS;
  return [];
}

export const FIELD_LABELS: Record<string, string> = {
  stage_id: 'Etapa (id)', pipeline_id: 'Funil (id)', outcome: 'Resultado', probability: 'Probabilidade',
  value: 'Valor', source: 'Origem', owner_user_id: 'Responsável (id)', state: 'Situação', priority: 'Prioridade',
  category: 'Categoria', task_type: 'Tipo de tarefa',
};

export const NUMERIC_FIELDS = ['value', 'probability'] as const;

export const OPERATORS = [
  { value: 'eq', label: 'é igual a', needsValue: true },
  { value: 'neq', label: 'é diferente de', needsValue: true },
  { value: 'gt', label: 'é maior que', needsValue: true },
  { value: 'lt', label: 'é menor que', needsValue: true },
  { value: 'empty', label: 'está vazio', needsValue: false },
  { value: 'filled', label: 'está preenchido', needsValue: false },
] as const;

export type ConditionOp = (typeof OPERATORS)[number]['value'];

export interface FlowCondition {
  field: string;
  op: ConditionOp;
  value: string;
}

export type ActionType = 'create_task' | 'set_owner' | 'set_ticket_priority';

export const ACTION_TYPES: { value: ActionType; label: string; modules: TriggerModule[] }[] = [
  { value: 'create_task', label: 'Criar tarefa', modules: ['opportunities', 'tickets', 'tasks'] },
  { value: 'set_owner', label: 'Definir responsável', modules: ['opportunities', 'tickets'] },
  { value: 'set_ticket_priority', label: 'Definir prioridade do chamado', modules: ['tickets'] },
];

export function actionsForTrigger(trigger: string): ActionType[] {
  const mod = TRIGGERS.find((t) => t.value === trigger)?.module;
  return ACTION_TYPES.filter((a) => mod !== undefined && a.modules.includes(mod)).map((a) => a.value);
}

export interface FlowAction {
  type: ActionType;
  title?: string;
  task_type?: string;
  priority?: string;
  due_in_hours?: number | null;
  user_id?: string;
}

export interface FlowForm {
  name: string;
  description: string;
  trigger_type: TriggerType;
  conditions: FlowCondition[];
  actions: FlowAction[];
}

export function emptyFlow(): FlowForm {
  return { name: '', description: '', trigger_type: 'opportunity_stage_changed', conditions: [], actions: [{ type: 'create_task', title: '', task_type: 'retorno', priority: 'media', due_in_hours: null }] };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface FlowErrors {
  name?: string;
  description?: string;
  conditions?: string;
  actions?: string;
}

/** Espelha as regras do banco. A decisão final é sempre do banco. */
export function validateFlow(f: FlowForm): FlowErrors {
  const e: FlowErrors = {};
  const name = f.name.trim();
  if (name.length < 3 || name.length > 120) e.name = 'O nome deve ter de 3 a 120 caracteres.';
  if (f.description.length > 500) e.description = 'A descrição pode ter no máximo 500 caracteres.';

  const allowed = fieldsForTrigger(f.trigger_type);
  if (f.conditions.length > MAX_CONDITIONS) e.conditions = `No máximo ${MAX_CONDITIONS} condições.`;
  for (const c of f.conditions) {
    if (!allowed.includes(c.field)) { e.conditions = 'Há uma condição com campo que não serve para este gatilho.'; break; }
    const op = OPERATORS.find((o) => o.value === c.op);
    if (!op) { e.conditions = 'Há uma condição com operador inválido.'; break; }
    if (op.needsValue && (!c.value.trim() || c.value.length > 120)) { e.conditions = 'Preencha o valor de cada condição (até 120 caracteres).'; break; }
    if ((c.op === 'gt' || c.op === 'lt')) {
      if (!(NUMERIC_FIELDS as readonly string[]).includes(c.field)) { e.conditions = 'Comparação de maior/menor só vale para valor e probabilidade.'; break; }
      if (!/^-?\d+(\.\d+)?$/.test(c.value)) { e.conditions = 'Use um número na comparação de maior/menor.'; break; }
    }
  }

  const types = actionsForTrigger(f.trigger_type);
  if (f.actions.length < 1 || f.actions.length > MAX_ACTIONS) {
    e.actions = `Informe de 1 a ${MAX_ACTIONS} ações.`;
  } else {
    for (const a of f.actions) {
      if (!types.includes(a.type)) { e.actions = 'Há uma ação que não se aplica a este gatilho.'; break; }
      if (a.type === 'create_task') {
        const t = (a.title ?? '').trim();
        if (t.length < 3 || t.length > 160) { e.actions = 'O título de cada tarefa deve ter de 3 a 160 caracteres.'; break; }
        if (a.due_in_hours != null && (!Number.isInteger(a.due_in_hours) || a.due_in_hours < 0 || a.due_in_hours > MAX_DUE_HOURS)) {
          e.actions = `O prazo da tarefa deve ser de 0 a ${MAX_DUE_HOURS} horas.`; break;
        }
      }
      if (a.type === 'set_owner' && !UUID.test(a.user_id ?? '')) { e.actions = 'Escolha o responsável da ação.'; break; }
      if (a.type === 'set_ticket_priority' && !TASK_PRIORITIES.some((p) => p.value === a.priority)) { e.actions = 'Escolha a prioridade do chamado.'; break; }
    }
  }
  return e;
}

export function toFlowRow(f: FlowForm) {
  return {
    name: f.name.trim(),
    description: f.description.trim() || null,
    trigger_type: f.trigger_type,
    conditions: f.conditions.map((c) => ({ field: c.field, op: c.op, ...(OPERATORS.find((o) => o.value === c.op)?.needsValue ? { value: c.value.trim() } : {}) })),
    actions: f.actions.map((a) => {
      if (a.type === 'create_task') {
        return { type: 'create_task', title: (a.title ?? '').trim(), task_type: a.task_type ?? 'retorno', priority: a.priority ?? 'media', ...(a.due_in_hours != null ? { due_in_hours: a.due_in_hours } : {}) };
      }
      if (a.type === 'set_owner') return { type: 'set_owner', user_id: a.user_id };
      return { type: 'set_ticket_priority', priority: a.priority };
    }),
  };
}

export const FLOW_STATUSES = [
  { value: 'rascunho', label: 'Rascunho' },
  { value: 'ativo', label: 'Ativo' },
  { value: 'pausado', label: 'Pausado' },
] as const;
export type FlowStatus = (typeof FLOW_STATUSES)[number]['value'];

export function flowStatusLabel(v: string): string {
  return FLOW_STATUSES.find((s) => s.value === v)?.label ?? v;
}
export function triggerLabel(v: string): string {
  return TRIGGERS.find((t) => t.value === v)?.label ?? v;
}

export const FLOW_SORTS = { name: 'Nome', trigger_type: 'Gatilho', updated_at: 'Atualização' } as const;
export type FlowSort = keyof typeof FLOW_SORTS;

export const FLOW_COLUMNS =
  'id, name, description, trigger_type, conditions, actions, flow_status, version, status, created_at, updated_at';

export interface Flow {
  id: string;
  name: string;
  description: string | null;
  trigger_type: TriggerType;
  conditions: FlowCondition[];
  actions: FlowAction[];
  flow_status: FlowStatus;
  version: number;
  status: RecordStatus;
  created_at: string;
  updated_at: string;
}

export interface FlowListParams {
  tenantId: string;
  search: string;
  flowStatus: '' | FlowStatus;
  trigger: string;
  sort: string;
  dir: 'asc' | 'desc';
  page: number;
  pageSize: number;
}

export async function listFlows(db: SupabaseClient, p: FlowListParams) {
  let q = db.from('automation_flows').select(FLOW_COLUMNS, { count: 'exact' }).eq('tenant_id', p.tenantId);
  if (p.flowStatus) q = q.eq('flow_status', p.flowStatus);
  if (p.trigger) q = q.eq('trigger_type', p.trigger);
  const term = sanitizeSearch(p.search);
  if (term) q = q.ilike('name', `%${term}%`);
  const sort = safeSort<FlowSort>(p.sort, FLOW_SORTS, 'updated_at');
  const from = (p.page - 1) * p.pageSize;
  const { data, error, count } = await q
    .order(sort, { ascending: p.dir === 'asc', nullsFirst: false })
    .order('id', { ascending: true })
    .range(from, from + p.pageSize - 1);
  if (error) throw error;
  return { rows: (data ?? []) as Flow[], total: count ?? 0 };
}

export async function getFlow(db: SupabaseClient, id: string): Promise<Flow | null> {
  const { data, error } = await db.from('automation_flows').select(FLOW_COLUMNS).eq('id', id).maybeSingle();
  if (error) throw error;
  return (data ?? null) as Flow | null;
}

/** Ao criar, o banco força rascunho e versão 1; a ativação é uma ação separada. */
export async function createFlow(db: SupabaseClient, tenantId: string, f: FlowForm): Promise<string> {
  const { data, error } = await db.from('automation_flows').insert({ tenant_id: tenantId, ...toFlowRow(f) }).select('id').single();
  if (error) throw error;
  return (data as { id: string }).id;
}

export async function updateFlow(db: SupabaseClient, id: string, f: FlowForm): Promise<void> {
  const { error } = await db.from('automation_flows').update(toFlowRow(f)).eq('id', id);
  if (error) throw error;
}

export async function setFlowStatus(db: SupabaseClient, id: string, flowStatus: FlowStatus): Promise<void> {
  const { error } = await db.from('automation_flows').update({ flow_status: flowStatus }).eq('id', id);
  if (error) throw error;
}

export async function setFlowActive(db: SupabaseClient, id: string, status: RecordStatus): Promise<void> {
  const { error } = await db.from('automation_flows').update({ status }).eq('id', id);
  if (error) throw error;
}

export function flowToForm(f: Flow): FlowForm {
  return {
    name: f.name,
    description: f.description ?? '',
    trigger_type: f.trigger_type,
    conditions: (f.conditions ?? []).map((c) => ({ field: c.field, op: c.op, value: c.value ?? '' })),
    actions: (f.actions ?? []).map((a) => ({ ...a, due_in_hours: a.due_in_hours ?? null })) as FlowAction[],
  };
}

export interface ExecutionRow {
  id: string;
  flow_version: number;
  record_table: string;
  record_id: string;
  status: 'succeeded' | 'failed' | 'skipped';
  error_code: string | null;
  actions_result: { type: string; status: string; error_code?: string }[];
  started_at: string;
  duration_ms: number | null;
}

export async function listExecutions(db: SupabaseClient, flowId: string): Promise<ExecutionRow[]> {
  const { data, error } = await db
    .from('automation_executions')
    .select('id, flow_version, record_table, record_id, status, error_code, actions_result, started_at, duration_ms')
    .eq('flow_id', flowId)
    .order('started_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data ?? []) as ExecutionRow[];
}

export interface SimulationResult {
  dry_run: true;
  trigger_type: string;
  version: number;
  matched: boolean;
  planned_actions: FlowAction[];
}

/** Aceita apenas JSON de objeto simples; nada é gravado nem enviado. */
export function parseSimulationPayload(raw: string): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const t = raw.trim();
  if (!t) return { ok: true, value: {} };
  try {
    const v = JSON.parse(t);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, error: 'O exemplo deve ser um objeto JSON, como {"stage_id": "..."}.' };
    return { ok: true, value: v as Record<string, unknown> };
  } catch {
    return { ok: false, error: 'O exemplo não é um JSON válido.' };
  }
}

export async function simulateFlow(db: SupabaseClient, flowId: string, payload: Record<string, unknown>): Promise<SimulationResult> {
  const { data, error } = await db.rpc('simulate_automation_flow', { p_flow: flowId, p_payload: payload });
  if (error) throw error;
  return data as SimulationResult;
}

export async function duplicateFlow(db: SupabaseClient, flowId: string): Promise<string> {
  const { data, error } = await db.rpc('duplicate_automation_flow', { p_flow: flowId });
  if (error) throw error;
  return data as string;
}
