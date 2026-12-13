// Regras puras do funil (sem rede). O banco continua sendo a autoridade final.

export const OUTCOME_LABELS: Record<string, string> = {
  open: 'Em aberto',
  won: 'Ganha',
  lost: 'Perdida',
};

export const LOST_REASONS: { value: string; label: string }[] = [
  { value: 'preco', label: 'Preço' },
  { value: 'concorrente', label: 'Concorrente' },
  { value: 'sem_orcamento', label: 'Sem orçamento' },
  { value: 'sem_resposta', label: 'Sem resposta do cliente' },
  { value: 'prazo', label: 'Prazo' },
  { value: 'sem_interesse', label: 'Sem interesse' },
  { value: 'outro', label: 'Outro' },
];

export const MAX_VALUE = 999_999_999_999.99;

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export function formatBrl(value: number | null | undefined): string {
  return BRL.format(Number.isFinite(value ?? NaN) ? (value as number) : 0);
}

/**
 * Converte o texto digitado em reais para número.
 * Aceita "1.500,50", "1500,5", "1500.50" e "R$ 1.500". Retorna null se inválido ou negativo.
 */
export function parseBrl(raw: string): number | null {
  let t = raw.replace(/R\$|\s/g, '');
  if (t === '') return 0;
  if (t.includes(',')) {
    // Formato brasileiro: ponto é separador de milhar, vírgula é decimal.
    t = t.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(t)) {
    // Sem vírgula, "2.000" ou "1.250.000" são milhares.
    t = t.replace(/\./g, '');
  }
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > MAX_VALUE) return null;
  return Math.round(n * 100) / 100;
}

export function validateValue(raw: string): string | null {
  return parseBrl(raw) === null ? 'Informe um valor válido, em reais, sem negativos (ex.: 1.500,00).' : null;
}

export function validateProbability(raw: string): string | null {
  if (raw.trim() === '') return null; // vazio: usa a probabilidade da etapa
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 100 ? null : 'Probabilidade deve ser um número inteiro de 0 a 100.';
}

export function validateExpectedClose(raw: string): string | null {
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return 'Informe uma data válida.';
  const d = new Date(`${raw}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== raw ? 'Informe uma data válida.' : null;
}

/** Valor ponderado pela probabilidade (previsão de receita). */
export function weightedValue(value: number, probability: number): number {
  return Math.round(value * probability) / 100;
}

export interface StageLike {
  id: string;
  status: string;
  position: number;
}

export interface OpportunityLike {
  id: string;
  stage_id: string;
  value: number;
  probability: number;
}

/** Agrupa oportunidades por etapa, na ordem das etapas ativas. */
export function groupByStage<T extends OpportunityLike>(opps: T[], stages: StageLike[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const s of [...stages].sort((a, b) => a.position - b.position)) {
    if (s.status === 'active') map.set(s.id, []);
  }
  for (const o of opps) {
    const bucket = map.get(o.stage_id);
    if (bucket) bucket.push(o);
  }
  return map;
}

export function columnTotals<T extends OpportunityLike>(items: T[]) {
  return {
    count: items.length,
    total: items.reduce((sum, o) => sum + Number(o.value || 0), 0),
    weighted: items.reduce((sum, o) => sum + weightedValue(Number(o.value || 0), o.probability), 0),
  };
}

/** Só etapas ativas recebem oportunidades. */
export function canMoveTo(stage: StageLike | undefined): boolean {
  return !!stage && stage.status === 'active';
}

/** Troca um item de posição (delta -1 para cima, +1 para baixo). Retorna nova lista. */
export function moveItem<T>(items: T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) return items;
  const next = [...items];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export function validateStageName(raw: string): string | null {
  const t = raw.trim();
  if (t.length < 2) return 'Nome da etapa deve ter pelo menos 2 caracteres.';
  if (t.length > 60) return 'Nome da etapa deve ter no máximo 60 caracteres.';
  return null;
}
