// Converte erros do PostgREST/Supabase em mensagens em português para o usuário.
// Mensagens lançadas pelo banco (RAISE EXCEPTION) já são em português e são exibidas como estão.

export interface DbError {
  code?: string;
  message?: string;
}

export function friendlyError(err: unknown): string {
  const e = (err ?? {}) as DbError;
  switch (e.code) {
    case '42501':
      return 'Você não tem permissão para realizar esta ação.';
    case '23505':
      if (e.message && /^Já existe/.test(e.message)) return e.message;
      if (e.message && /companies_tenant_cnpj_key/.test(e.message)) {
        return 'Já existe uma empresa com este CNPJ nesta conta.';
      }
      return 'Já existe um registro com estes dados.';
    case '23503':
      return 'Não é possível concluir: há registros dependentes ou referência inexistente.';
    case '23514':
      if (e.message && /companies_cnpj_check/.test(e.message)) return 'CNPJ inválido. Confira os dígitos informados.';
      if (e.message && /_email_check/.test(e.message)) return 'Informe um e-mail válido.';
      if (e.message && /_phone_check|_whatsapp_check/.test(e.message)) return 'Telefone deve ter entre 8 e 15 dígitos.';
      if (e.message && /tags_check|valid_tags/.test(e.message)) return 'Tags inválidas. Use letras minúsculas, números e hífen.';
      // Demais regras (ex.: último administrador) já vêm com mensagem em português do banco.
      return e.message || 'Os dados informados não atendem às regras da empresa.';
    case '28000':
      return 'Sua sessão expirou. Entre novamente.';
    case 'P0001':
      return e.message || 'Não foi possível concluir a operação.';
    default:
      break;
  }
  if (e.message && /invalid login credentials/i.test(e.message)) {
    return 'E-mail ou senha incorretos.';
  }
  if (e.message && /email not confirmed/i.test(e.message)) {
    return 'Confirme seu e-mail antes de entrar. Verifique sua caixa de entrada.';
  }
  if (e.message && /rate limit|too many requests/i.test(e.message)) {
    return 'Muitas tentativas. Aguarde alguns minutos e tente novamente.';
  }
  return 'Ocorreu um erro inesperado. Tente novamente.';
}
