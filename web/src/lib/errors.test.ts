import { describe, expect, it } from 'vitest';
import { friendlyError } from './errors';

describe('friendlyError', () => {
  it('traduz código de permissão negada', () => {
    expect(friendlyError({ code: '42501', message: 'permission denied' })).toMatch(/permissão/);
  });
  it('preserva mensagens de regra de negócio lançadas pelo banco', () => {
    expect(friendlyError({ code: 'P0001', message: 'Convite inválido ou expirado' }))
      .toBe('Convite inválido ou expirado');
  });
  it('traduz credenciais inválidas do Auth', () => {
    expect(friendlyError({ message: 'Invalid login credentials' })).toBe('E-mail ou senha incorretos.');
  });
  it('não vaza detalhes técnicos desconhecidos', () => {
    expect(friendlyError({ message: 'relation "x" does not exist' })).toBe('Ocorreu um erro inesperado. Tente novamente.');
  });
});

describe('friendlyError — cadastros', () => {
  it('CNPJ duplicado na conta tem mensagem específica', () => {
    expect(friendlyError({ code: '23505', message: 'duplicate key value violates unique constraint "companies_tenant_cnpj_key"' }))
      .toBe('Já existe uma empresa com este CNPJ nesta conta.');
  });
  it('contato duplicado mantém a mensagem do banco', () => {
    expect(friendlyError({ code: '23505', message: 'Já existe contato ativo com este e-mail, nesta conta' }))
      .toBe('Já existe contato ativo com este e-mail, nesta conta');
  });
  it('CNPJ inválido por restrição tem mensagem específica', () => {
    expect(friendlyError({ code: '23514', message: 'new row violates check constraint "companies_cnpj_check"' }))
      .toMatch(/CNPJ inválido/);
  });
  it('regra do último administrador preserva a mensagem do banco (código 23514)', () => {
    expect(friendlyError({ code: '23514', message: 'A empresa precisa de pelo menos um administrador ativo' }))
      .toBe('A empresa precisa de pelo menos um administrador ativo');
  });
});
