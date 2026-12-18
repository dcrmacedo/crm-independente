// Validações de cadastro. Espelham as regras do banco (migrations 500/600);
// o banco é a autoridade final. Não dependem de rede.

export const COMPANY_STATUS = ['active', 'inactive'] as const;
export const CONTACT_SOURCES = [
  { value: 'manual', label: 'Cadastro manual' },
  { value: 'site', label: 'Site' },
  { value: 'indicacao', label: 'Indicação' },
  { value: 'importacao', label: 'Importação' },
  { value: 'evento', label: 'Evento' },
  { value: 'outro', label: 'Outro' },
] as const;

export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const TAG_RE = /^[a-z0-9][a-z0-9-]{0,29}$/;
export const MAX_TAGS = 20;

export function onlyDigits(value: string): string {
  return value.replace(/\D/g, '');
}

/** CNPJ: 14 dígitos, sem sequência repetida, com dígitos verificadores válidos. */
export function isValidCnpj(value: string): boolean {
  const d = onlyDigits(value);
  if (!/^\d{14}$/.test(d) || /^(\d)\1{13}$/.test(d)) return false;
  const check = (len: number, weights: number[]): number => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(d[i]) * weights[i];
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  return check(12, w1) === Number(d[12]) && check(13, w2) === Number(d[13]);
}

export function formatCnpj(value: string): string {
  const d = onlyDigits(value);
  if (d.length !== 14) return value;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

/** Retorna mensagem de erro, ou null. CNPJ vazio é permitido. */
export function validateCnpj(value: string): string | null {
  if (!onlyDigits(value)) return null;
  return isValidCnpj(value) ? null : 'CNPJ inválido. Confira os dígitos informados.';
}

export function validateRequired(label: string, value: string, min = 1, max = 120): string | null {
  const t = value.trim();
  if (!t) return `${label} é obrigatório.`;
  if (t.length < min) return `${label} deve ter pelo menos ${min} caracteres.`;
  if (t.length > max) return `${label} deve ter no máximo ${max} caracteres.`;
  return null;
}

export function validateOptionalEmail(value: string): string | null {
  const t = value.trim();
  if (!t) return null;
  if (!EMAIL_RE.test(t) || t.length > 254) return 'Informe um e-mail válido.';
  return null;
}

/** Telefone/WhatsApp: 8 a 15 dígitos (com DDD e DDI, se houver). */
// WhatsApp: se o usuário digitou "+", o código do país foi informado e é preservado (ex.: +1 415 555-0100
// vira +14155550100). Sem "+", guarda só os dígitos, e o banco aplica a regra brasileira (to_e164).
export function normalizeWhatsapp(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  const d = onlyDigits(t);
  if (!d) return null;
  return t.startsWith('+') ? `+${d}` : d;
}

export function validateOptionalPhone(value: string, label = 'Telefone'): string | null {
  const t = value.trim();
  if (!t) return null;
  const d = onlyDigits(t);
  if (d.length < 8 || d.length > 15) return `${label} deve ter entre 8 e 15 dígitos.`;
  return null;
}

export function validateOptionalWebsite(value: string): string | null {
  const t = value.trim();
  if (!t) return null;
  if (!/^https?:\/\/[^\s]+$/i.test(t) || t.length > 200) return 'Informe um site iniciando com http:// ou https://.';
  return null;
}

export function validateOptionalUf(value: string): string | null {
  const t = value.trim();
  if (!t) return null;
  return /^[A-Z]{2}$/.test(t) ? null : 'UF deve ter duas letras maiúsculas (ex.: SP).';
}

export function validateOptionalCep(value: string): string | null {
  const t = value.trim();
  if (!t) return null;
  return /^\d{5}-?\d{3}$/.test(t) ? null : 'CEP deve ter 8 dígitos (ex.: 01310-100).';
}

/** Normaliza um rótulo de tag: minúsculas, sem acento, espaços viram hífen. */
export function normalizeTag(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Converte "Lead quente, Feira 2026" em ["lead-quente", "feira-2026"], sem repetição. */
export function parseTags(raw: string): string[] {
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const t = normalizeTag(part);
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

export function validateTags(tags: string[]): string | null {
  if (tags.length > MAX_TAGS) return `Use no máximo ${MAX_TAGS} tags.`;
  for (const t of tags) {
    if (!TAG_RE.test(t)) return `Tag "${t}" inválida. Use letras minúsculas, números e hífen (até 30 caracteres).`;
  }
  return null;
}

/**
 * Prepara termo de busca para uso em filtros PostgREST `or()` e `ilike`.
 * Remove caracteres de sintaxe e curingas; a busca é sempre contida (*termo*).
 */
export function sanitizeSearch(raw: string): string {
  return raw.replace(/[,()*%_\\"'`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export const COMPANY_SORTS = {
  legal_name: 'Razão social',
  trade_name: 'Nome fantasia',
  created_at: 'Cadastro',
  updated_at: 'Atualização',
} as const;

export const CONTACT_SORTS = {
  first_name: 'Nome',
  email: 'E-mail',
  created_at: 'Cadastro',
  updated_at: 'Atualização',
} as const;

export type CompanySort = keyof typeof COMPANY_SORTS;
export type ContactSort = keyof typeof CONTACT_SORTS;

/** Lista somente valores permitidos para ordenação (nunca interpola entrada livre). */
export function safeSort<T extends string>(value: string, allowed: Record<T, string>, fallback: T): T {
  return (Object.prototype.hasOwnProperty.call(allowed, value) ? value : fallback) as T;
}
