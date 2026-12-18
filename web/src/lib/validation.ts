// Validações de formulário. A regra definitiva é aplicada no banco (CHECK constraints).

export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function validateEmail(value: string): string | null {
  const v = normalizeEmail(value);
  if (!v) return 'Informe o e-mail.';
  if (!EMAIL_RE.test(v)) return 'Informe um e-mail válido.';
  return null;
}

/**
 * Política de senha controlada pelo frontend (o Auth do Supabase aplica o mínimo de 8 caracteres).
 * Exige letras e números, limita a 72 caracteres (limite do algoritmo de hash) e recusa senhas que
 * contenham a parte local do e-mail informado.
 */
export function validatePassword(value: string, email?: string): string | null {
  if (value.length < 8) return 'A senha deve ter pelo menos 8 caracteres.';
  if (value.length > 72) return 'A senha deve ter no máximo 72 caracteres.';
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) return 'A senha deve ter letras e números.';
  if (email) {
    // Recusa o nome do e-mail inteiro e também a primeira parte dele (antes de . _ + -), como diz a mensagem.
    const local = normalizeEmail(email).split('@')[0] ?? '';
    const initial = local.split(/[._+-]/)[0] ?? '';
    const lower = value.toLowerCase();
    if ((local.length >= 3 && lower.includes(local)) || (initial.length >= 4 && lower.includes(initial))) {
      return 'A senha não pode conter a parte inicial do seu e-mail.';
    }
  }
  return null;
}

export function validateCompanyName(value: string): string | null {
  const v = value.trim();
  if (v.length < 2) return 'O nome deve ter pelo menos 2 caracteres.';
  if (v.length > 120) return 'O nome deve ter no máximo 120 caracteres.';
  return null;
}

export function validateTeamName(value: string): string | null {
  const v = value.trim();
  if (v.length < 2) return 'O nome deve ter pelo menos 2 caracteres.';
  if (v.length > 80) return 'O nome deve ter no máximo 80 caracteres.';
  return null;
}

/** Gera um slug válido a partir do nome (sem acentos, minúsculo, hífens). */
export function slugify(value: string): string {
  const base = value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return base.length >= 3 ? base : '';
}

export function validateSlug(value: string): string | null {
  if (!SLUG_RE.test(value)) {
    return 'Use de 3 a 40 letras minúsculas, números ou hífens, começando por letra ou número.';
  }
  return null;
}
