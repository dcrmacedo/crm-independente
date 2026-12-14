import type { SupabaseClient } from '@supabase/supabase-js';
import type { RecordStatus } from '../crm/types';
import { safeSort, sanitizeSearch } from '../crm/validators';

export const TASK_TYPES = [
  { value: 'retorno', label: 'Retorno' },
  { value: 'ligacao', label: 'Ligação' },
  { value: 'reuniao', label: 'Reunião' },
  { value: 'demonstracao', label: 'Demonstração' },
  { value: 'visita', label: 'Visita' },
  { value: 'email', label: 'E-mail' },
  { value: 'proposta', label: 'Preparar proposta' },
  { value: 'personalizada', label: 'Personalizada' },
] as const;

export const TASK_PRIORITIES = [
  { value: 'baixa', label: 'Baixa' },
  { value: 'media', label: 'Média' },
  { value: 'alta', label: 'Alta' },
  { value: 'urgente', label: 'Urgente' },
] as const;

export const TASK_STATES = [
  { value: 'pendente', label: 'Pendente' },
  { value: 'concluida', label: 'Concluída' },
  { value: 'cancelada', label: 'Cancelada' },
] as const;

/** Visões prontas da lista. "hoje" e "atrasadas" usam a data local do navegador. */
export const TASK_VIEWS = {
  abertas: 'Pendentes',
  hoje: 'Para hoje',
  atrasadas: 'Atrasadas',
  concluidas: 'Concluídas',
  todas: 'Todas',
} as const;
export type TaskView = keyof typeof TASK_VIEWS;

export const TASK_SORTS = {
  due_at: 'Prazo',
  priority: 'Prioridade',
  title: 'Título',
  updated_at: 'Atualização',
} as const;
export type TaskSort = keyof typeof TASK_SORTS;

export type TaskType = (typeof TASK_TYPES)[number]['value'];
export type TaskPriority = (typeof TASK_PRIORITIES)[number]['value'];
export type TaskState = (typeof TASK_STATES)[number]['value'];

export const TASK_COLUMNS =
  'id, title, description, task_type, priority, state, status, due_at, reminder_at, duration_minutes, owner_user_id, company_id, contact_id, opportunity_id, ticket_id, origin, completed_at, created_at, updated_at';

export interface Task {
  id: string;
  title: string;
  description: string | null;
  task_type: TaskType;
  priority: TaskPriority;
  state: TaskState;
  status: RecordStatus;
  due_at: string | null;
  reminder_at: string | null;
  duration_minutes: number | null;
  owner_user_id: string | null;
  company_id: string | null;
  contact_id: string | null;
  opportunity_id: string | null;
  ticket_id: string | null;
  origin: 'manual' | 'automacao';
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskFormValues {
  title: string;
  description: string;
  task_type: TaskType;
  priority: TaskPriority;
  due_at: string; // datetime-local
  reminder_at: string; // datetime-local
  duration_minutes: string;
  owner_user_id: string;
  company_id: string;
  contact_id: string;
  opportunity_id: string;
  ticket_id: string;
}

export const EMPTY_TASK_FORM: TaskFormValues = {
  title: '', description: '', task_type: 'retorno', priority: 'media', due_at: '', reminder_at: '',
  duration_minutes: '', owner_user_id: '', company_id: '', contact_id: '', opportunity_id: '', ticket_id: '',
};

export function taskTypeLabel(v: string): string {
  return TASK_TYPES.find((t) => t.value === v)?.label ?? v;
}
export function taskPriorityLabel(v: string): string {
  return TASK_PRIORITIES.find((t) => t.value === v)?.label ?? v;
}
export function taskStateLabel(v: string): string {
  return TASK_STATES.find((t) => t.value === v)?.label ?? v;
}

/** Atrasada: pendente, ativa, com prazo já passado. */
export function isOverdue(t: Pick<Task, 'state' | 'status' | 'due_at'>, now: Date = new Date()): boolean {
  return t.state === 'pendente' && t.status === 'active' && !!t.due_at && new Date(t.due_at).getTime() < now.getTime();
}

/** Intervalo do dia local, em ISO, para a visão "Para hoje". */
export function todayRange(now: Date = new Date()): { start: string; end: string } {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start: start.toISOString(), end: end.toISOString() };
}

export function validateTitle(raw: string): string | null {
  const t = raw.trim();
  if (t.length < 3) return 'O título precisa ter pelo menos 3 caracteres.';
  if (t.length > 160) return 'O título pode ter no máximo 160 caracteres.';
  return null;
}

export function validateDescription(raw: string): string | null {
  return raw.length > 4000 ? 'A descrição pode ter no máximo 4000 caracteres.' : null;
}

/** Prazo é opcional; quando informado precisa ser uma data válida. */
export function validateDue(raw: string): string | null {
  if (!raw) return null;
  return Number.isNaN(new Date(raw).getTime()) ? 'Informe uma data e hora válidas.' : null;
}

/** Lembrete exige prazo e não pode ser posterior a ele (mesma regra do banco). */
export function validateReminder(reminder: string, due: string): string | null {
  if (!reminder) return null;
  if (!due) return 'Defina um prazo antes de programar o lembrete.';
  const r = new Date(reminder).getTime();
  const d = new Date(due).getTime();
  if (Number.isNaN(r)) return 'Informe uma data e hora válidas para o lembrete.';
  return r <= d ? null : 'O lembrete não pode ser depois do prazo.';
}

export function validateDuration(raw: string): string | null {
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 5 || n > 1440) return 'A duração deve ser de 5 a 1440 minutos.';
  return null;
}

export function validateTaskForm(f: TaskFormValues): Partial<Record<keyof TaskFormValues, string>> {
  const e: Partial<Record<keyof TaskFormValues, string>> = {};
  const t = validateTitle(f.title);
  if (t) e.title = t;
  const d = validateDescription(f.description);
  if (d) e.description = d;
  const due = validateDue(f.due_at);
  if (due) e.due_at = due;
  const rem = validateReminder(f.reminder_at, f.due_at);
  if (rem) e.reminder_at = rem;
  const dur = validateDuration(f.duration_minutes);
  if (dur) e.duration_minutes = dur;
  return e;
}

/** Linha enviada ao banco. Situação, origem e datas de conclusão não são enviadas: o banco controla. */
export function toTaskRow(f: TaskFormValues) {
  const iso = (v: string) => (v ? new Date(v).toISOString() : null);
  return {
    title: f.title.trim(),
    description: f.description.trim() || null,
    task_type: f.task_type,
    priority: f.priority,
    due_at: iso(f.due_at),
    reminder_at: iso(f.reminder_at),
    duration_minutes: f.duration_minutes ? Number(f.duration_minutes) : null,
    owner_user_id: f.owner_user_id || null,
    company_id: f.company_id || null,
    contact_id: f.contact_id || null,
    opportunity_id: f.opportunity_id || null,
    ticket_id: f.ticket_id || null,
  };
}

export interface TaskListParams {
  tenantId: string;
  search: string;
  view: TaskView;
  priority: string;
  taskType: string;
  ownerId: string;
  status: '' | RecordStatus;
  sort: string;
  dir: 'asc' | 'desc';
  page: number;
  pageSize: number;
  now?: Date;
}

export async function listTasks(db: SupabaseClient, p: TaskListParams) {
  const now = p.now ?? new Date();
  let q = db.from('tasks').select(TASK_COLUMNS, { count: 'exact' }).eq('tenant_id', p.tenantId);
  if (p.view === 'abertas') q = q.eq('state', 'pendente').eq('status', 'active');
  if (p.view === 'concluidas') q = q.eq('state', 'concluida');
  if (p.view === 'atrasadas') q = q.eq('state', 'pendente').eq('status', 'active').lt('due_at', now.toISOString());
  if (p.view === 'hoje') {
    const r = todayRange(now);
    q = q.eq('state', 'pendente').eq('status', 'active').gte('due_at', r.start).lt('due_at', r.end);
  }
  if (p.priority) q = q.eq('priority', p.priority);
  if (p.taskType) q = q.eq('task_type', p.taskType);
  if (p.ownerId) q = q.eq('owner_user_id', p.ownerId);
  if (p.status) q = q.eq('status', p.status);
  const term = sanitizeSearch(p.search);
  if (term) q = q.ilike('title', `%${term}%`);
  const sort = safeSort<TaskSort>(p.sort, TASK_SORTS, 'due_at');
  const from = (p.page - 1) * p.pageSize;
  const { data, error, count } = await q
    .order(sort, { ascending: p.dir === 'asc', nullsFirst: false })
    .order('id', { ascending: true })
    .range(from, from + p.pageSize - 1);
  if (error) throw error;
  return { rows: (data ?? []) as Task[], total: count ?? 0 };
}

export async function getTask(db: SupabaseClient, id: string): Promise<Task | null> {
  const { data, error } = await db.from('tasks').select(TASK_COLUMNS).eq('id', id).maybeSingle();
  if (error) throw error;
  return (data ?? null) as Task | null;
}

export async function createTask(db: SupabaseClient, tenantId: string, f: TaskFormValues): Promise<string> {
  const { data, error } = await db
    .from('tasks')
    .insert({ tenant_id: tenantId, ...toTaskRow(f) })
    .select('id')
    .single();
  if (error) throw error;
  return (data as { id: string }).id;
}

export async function updateTask(db: SupabaseClient, id: string, f: TaskFormValues): Promise<void> {
  const { error } = await db.from('tasks').update(toTaskRow(f)).eq('id', id);
  if (error) throw error;
}

export async function setTaskState(db: SupabaseClient, id: string, state: TaskState): Promise<void> {
  const { error } = await db.from('tasks').update({ state }).eq('id', id);
  if (error) throw error;
}

export async function setTaskStatus(db: SupabaseClient, id: string, status: RecordStatus): Promise<void> {
  const { error } = await db.from('tasks').update({ status }).eq('id', id);
  if (error) throw error;
}

/** Converte a tarefa salva para os valores do formulário (datas no formato datetime-local). */
export function taskToForm(t: Task): TaskFormValues {
  const local = (iso: string | null) => (iso ? toLocalInput(iso) : '');
  return {
    title: t.title,
    description: t.description ?? '',
    task_type: t.task_type,
    priority: t.priority,
    due_at: local(t.due_at),
    reminder_at: local(t.reminder_at),
    duration_minutes: t.duration_minutes ? String(t.duration_minutes) : '',
    owner_user_id: t.owner_user_id ?? '',
    company_id: t.company_id ?? '',
    contact_id: t.contact_id ?? '',
    opportunity_id: t.opportunity_id ?? '',
    ticket_id: t.ticket_id ?? '',
  };
}

export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Oportunidades ativas da conta, para o seletor de vínculo (RLS limita ao que o usuário vê). */
export async function listOpportunityOptions(db: SupabaseClient, tenantId: string): Promise<{ id: string; title: string }[]> {
  const { data, error } = await db
    .from('opportunities')
    .select('id, title')
    .eq('tenant_id', tenantId)
    .eq('status', 'active')
    .order('title', { ascending: true })
    .limit(500);
  if (error) throw error;
  return (data ?? []) as { id: string; title: string }[];
}

/** Chamados ativos da conta, para o seletor de vínculo. */
export async function listTicketOptions(db: SupabaseClient, tenantId: string): Promise<{ id: string; number: number; subject: string }[]> {
  const { data, error } = await db
    .from('tickets')
    .select('id, number, subject')
    .eq('tenant_id', tenantId)
    .eq('status', 'active')
    .order('number', { ascending: false })
    .limit(500);
  if (error) throw error;
  return (data ?? []) as { id: string; number: number; subject: string }[];
}
