import type { SupabaseClient } from '@supabase/supabase-js';
import type { RecordStatus } from './types';
import { onlyDigits, safeSort, sanitizeSearch } from './validators';
import { parseBrl } from './funnelMath';

export type Outcome = 'open' | 'won' | 'lost';

export interface Pipeline {
  id: string;
  name: string;
  description: string | null;
  is_default: boolean;
  status: RecordStatus;
}

export interface Stage {
  id: string;
  pipeline_id: string;
  name: string;
  position: number;
  probability: number;
  status: RecordStatus;
}

export const OPP_COLUMNS =
  'id, title, pipeline_id, stage_id, company_id, contact_id, value, probability, expected_close, owner_user_id, source, outcome, lost_reason, won_at, lost_at, status, created_at, updated_at';

export interface Opportunity {
  id: string;
  title: string;
  pipeline_id: string;
  stage_id: string;
  company_id: string | null;
  contact_id: string | null;
  value: number;
  probability: number;
  expected_close: string | null;
  owner_user_id: string | null;
  source: string;
  outcome: Outcome;
  lost_reason: string | null;
  won_at: string | null;
  lost_at: string | null;
  status: RecordStatus;
  created_at: string;
  updated_at: string;
}

export interface OpportunityDetail extends Opportunity {
  lost_note: string | null;
  notes: string | null;
}

export const OPP_SORTS = {
  title: 'Título',
  value: 'Valor',
  expected_close: 'Previsão de fechamento',
  probability: 'Probabilidade',
  updated_at: 'Atualização',
} as const;
export type OppSort = keyof typeof OPP_SORTS;

// ----------------------------------------------------------------- funis ----

export async function listPipelines(db: SupabaseClient, tenantId: string): Promise<Pipeline[]> {
  const { data, error } = await db
    .from('pipelines')
    .select('id, name, description, is_default, status')
    .eq('tenant_id', tenantId)
    .order('is_default', { ascending: false })
    .order('name', { ascending: true });
  if (error) throw error;
  return (data ?? []) as Pipeline[];
}

export async function listStages(db: SupabaseClient, pipelineId: string): Promise<Stage[]> {
  const { data, error } = await db
    .from('pipeline_stages')
    .select('id, pipeline_id, name, position, probability, status')
    .eq('pipeline_id', pipelineId)
    .order('position', { ascending: true });
  if (error) throw error;
  return (data ?? []) as Stage[];
}

export async function createPipeline(db: SupabaseClient, tenantId: string, name: string, description: string) {
  const { data, error } = await db
    .from('pipelines')
    .insert({ tenant_id: tenantId, name: name.trim(), description: description.trim() || null })
    .select('id')
    .single();
  if (error) throw error;
  return (data as { id: string }).id;
}

export async function updatePipeline(db: SupabaseClient, id: string, patch: { name?: string; description?: string | null; status?: RecordStatus }) {
  const { error } = await db.from('pipelines').update(patch).eq('id', id);
  if (error) throw error;
}

export async function setDefaultPipeline(db: SupabaseClient, id: string) {
  const { error } = await db.rpc('set_default_pipeline', { p_pipeline: id });
  if (error) throw error;
}

export async function createStage(db: SupabaseClient, tenantId: string, pipelineId: string, name: string, probability: number) {
  const { data, error } = await db
    .from('pipeline_stages')
    .select('position')
    .eq('pipeline_id', pipelineId)
    .order('position', { ascending: false })
    .limit(1);
  if (error) throw error;
  const next = ((data ?? [])[0] as { position: number } | undefined)?.position ?? -1;
  const { error: insErr } = await db.from('pipeline_stages').insert({
    tenant_id: tenantId, pipeline_id: pipelineId, name: name.trim(), position: next + 1, probability,
  });
  if (insErr) throw insErr;
}

export async function updateStage(db: SupabaseClient, id: string, patch: { name?: string; probability?: number; status?: RecordStatus }) {
  const { error } = await db.from('pipeline_stages').update(patch).eq('id', id);
  if (error) throw error;
}

/** Reordena as etapas com a RPC do banco (exige a lista completa do funil). */
export async function reorderStages(db: SupabaseClient, pipelineId: string, orderedIds: string[]) {
  const { error } = await db.rpc('reorder_pipeline_stages', { p_pipeline: pipelineId, p_stage_ids: orderedIds });
  if (error) throw error;
}

// ---------------------------------------------------------- oportunidades ----

export interface OppListParams {
  tenantId: string;
  pipelineId: string;
  search: string;
  stageId: string;
  ownerId: string;
  outcome: '' | Outcome;
  status: '' | RecordStatus;
  companyId: string;
  source: string;
  closeFrom: string;
  closeTo: string;
  sort: string;
  dir: 'asc' | 'desc';
  page: number;
  pageSize: number;
}

export async function listOpportunities(db: SupabaseClient, p: OppListParams) {
  let q = db.from('opportunities').select(OPP_COLUMNS, { count: 'exact' })
    .eq('tenant_id', p.tenantId).eq('pipeline_id', p.pipelineId);
  if (p.stageId) q = q.eq('stage_id', p.stageId);
  if (p.ownerId) q = q.eq('owner_user_id', p.ownerId);
  if (p.outcome) q = q.eq('outcome', p.outcome);
  if (p.status) q = q.eq('status', p.status);
  if (p.companyId) q = q.eq('company_id', p.companyId);
  if (p.source) q = q.eq('source', p.source);
  if (p.closeFrom) q = q.gte('expected_close', p.closeFrom);
  if (p.closeTo) q = q.lte('expected_close', p.closeTo);
  const term = sanitizeSearch(p.search);
  if (term) q = q.ilike('title', `%${term}%`);

  const sort = safeSort<OppSort>(p.sort, OPP_SORTS, 'updated_at');
  const from = (p.page - 1) * p.pageSize;
  const { data, error, count } = await q
    .order(sort, { ascending: p.dir === 'asc', nullsFirst: false })
    .order('id', { ascending: true })
    .range(from, from + p.pageSize - 1);
  if (error) throw error;
  return { rows: (data ?? []) as Opportunity[], total: count ?? 0 };
}

/** Quadro Kanban: oportunidades em aberto e ativas do funil (limite de segurança de 500). */
export async function boardOpportunities(db: SupabaseClient, tenantId: string, pipelineId: string, ownerId: string) {
  let q = db.from('opportunities').select(OPP_COLUMNS)
    .eq('tenant_id', tenantId).eq('pipeline_id', pipelineId)
    .eq('outcome', 'open').eq('status', 'active');
  if (ownerId) q = q.eq('owner_user_id', ownerId);
  const { data, error } = await q.order('updated_at', { ascending: false }).limit(500);
  if (error) throw error;
  return (data ?? []) as Opportunity[];
}

export async function getOpportunity(db: SupabaseClient, id: string): Promise<OpportunityDetail | null> {
  const { data, error } = await db
    .from('opportunities')
    .select(`${OPP_COLUMNS}, lost_note, notes`)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return (data as unknown as OpportunityDetail | null) ?? null;
}

export interface OppPayload {
  title: string;
  pipeline_id: string;
  stage_id: string;
  company_id: string;
  contact_id: string;
  value: string;
  probability: string;
  expected_close: string;
  owner_user_id: string;
  source: string;
  notes: string;
}

/** Converte o formulário. Probabilidade vazia vira null (o banco usa a da etapa). */
export function toOppRow(f: OppPayload) {
  const value = parseBrl(f.value);
  if (value === null) throw new Error('Valor inválido');
  return {
    title: f.title.trim(),
    stage_id: f.stage_id,
    company_id: f.company_id || null,
    contact_id: f.contact_id || null,
    value,
    probability: f.probability.trim() === '' ? null : Number(f.probability),
    expected_close: f.expected_close || null,
    owner_user_id: f.owner_user_id || null,
    source: f.source,
    notes: f.notes.trim() || null,
  };
}

export async function createOpportunity(db: SupabaseClient, tenantId: string, f: OppPayload): Promise<string> {
  const { data, error } = await db
    .from('opportunities')
    .insert({ ...toOppRow(f), tenant_id: tenantId, pipeline_id: f.pipeline_id })
    .select('id')
    .single();
  if (error) throw error;
  return (data as { id: string }).id;
}

export async function updateOpportunity(db: SupabaseClient, id: string, f: OppPayload): Promise<void> {
  const { error } = await db.from('opportunities').update(toOppRow(f)).eq('id', id);
  if (error) throw error;
}

/** Mudança de etapa (arrastar no Kanban ou pelo seletor acessível). Gera histórico no banco. */
export async function moveOpportunity(db: SupabaseClient, id: string, stageId: string): Promise<void> {
  const { error } = await db.from('opportunities').update({ stage_id: stageId }).eq('id', id);
  if (error) throw error;
}

export async function markOutcome(
  db: SupabaseClient,
  id: string,
  outcome: Outcome,
  reason?: string,
  note?: string,
): Promise<void> {
  const patch: Record<string, unknown> = { outcome };
  if (outcome === 'lost') {
    patch.lost_reason = reason ?? null;
    patch.lost_note = note?.trim() || null;
  }
  const { error } = await db.from('opportunities').update(patch).eq('id', id);
  if (error) throw error;
}

export async function setOpportunityStatus(db: SupabaseClient, id: string, status: RecordStatus): Promise<void> {
  const { error } = await db.from('opportunities').update({ status }).eq('id', id);
  if (error) throw error;
}

export interface StageHistoryRow {
  id: number;
  from_stage_id: string | null;
  to_stage_id: string;
  from_outcome: string | null;
  to_outcome: string;
  changed_by: string | null;
  changed_at: string;
}

export async function listStageHistory(db: SupabaseClient, tenantId: string, opportunityId: string): Promise<StageHistoryRow[]> {
  const { data, error } = await db
    .from('opportunity_stage_history')
    .select('id, from_stage_id, to_stage_id, from_outcome, to_outcome, changed_by, changed_at')
    .eq('tenant_id', tenantId)
    .eq('opportunity_id', opportunityId)
    .order('changed_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []) as StageHistoryRow[];
}

/** Nomes de empresas por id (a RLS limita ao que o usuário enxerga; ausentes = sem acesso). */
export async function companyNamesById(db: SupabaseClient, ids: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return {};
  const { data, error } = await db.from('companies').select('id, trade_name').in('id', unique);
  if (error) throw error;
  return Object.fromEntries((data ?? []).map((c: { id: string; trade_name: string }) => [c.id, c.trade_name]));
}

export function cleanCnpjDigits(v: string) {
  return onlyDigits(v);
}

export const OPP_SOURCES = [
  { value: 'manual', label: 'Cadastro manual' },
  { value: 'site', label: 'Site' },
  { value: 'indicacao', label: 'Indicação' },
  { value: 'importacao', label: 'Importação' },
  { value: 'evento', label: 'Evento' },
  { value: 'outro', label: 'Outro' },
] as const;

export async function listActiveContactOptions(db: SupabaseClient, tenantId: string) {
  const { data, error } = await db
    .from('contacts')
    .select('id, first_name, last_name, company_id')
    .eq('tenant_id', tenantId)
    .eq('status', 'active')
    .order('first_name', { ascending: true })
    .limit(500);
  if (error) throw error;
  return (data ?? []) as { id: string; first_name: string; last_name: string | null; company_id: string | null }[];
}

export function contactLabel(c: { first_name: string; last_name: string | null }) {
  return [c.first_name, c.last_name].filter(Boolean).join(' ');
}

export async function setStageStatus(db: SupabaseClient, id: string, status: RecordStatus) {
  const { error } = await db.from('pipeline_stages').update({ status }).eq('id', id);
  if (error) throw error;
}
