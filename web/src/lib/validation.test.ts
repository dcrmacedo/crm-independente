import { describe, expect, it } from 'vitest';
import { slugify, validateEmail, validatePassword, validateSlug, validateCompanyName } from './validation';

describe('validateEmail', () => {
  it('aceita e-mail válido, ignorando maiúsculas e espaços', () => {
    expect(validateEmail('  Ana@Exemplo.com ')).toBeNull();
  });
  it('rejeita vazio e formato inválido', () => {
    expect(validateEmail('')).toBe('Informe o e-mail.');
    expect(validateEmail('ana@exemplo')).toBe('Informe um e-mail válido.');
  });
});

describe('validatePassword', () => {
  it('exige pelo menos 8 caracteres', () => {
    expect(validatePassword('abc123x')).not.toBeNull();
    expect(validatePassword('abcdef12')).toBeNull();
  });
  it('exige letras e números', () => {
    expect(validatePassword('12345678')).toBe('A senha deve ter letras e números.');
    expect(validatePassword('abcdefgh')).toBe('A senha deve ter letras e números.');
  });
  it('limita a 72 caracteres', () => {
    expect(validatePassword('a1' + 'x'.repeat(71))).toBe('A senha deve ter no máximo 72 caracteres.');
    expect(validatePassword('a1' + 'x'.repeat(70))).toBeNull();
  });
  it('recusa senha que contém a parte inicial do e-mail, sem diferenciar maiúsculas', () => {
    expect(validatePassword('Ana.Silva2026', 'ana.silva@exemplo.com')).toBe('A senha não pode conter a parte inicial do seu e-mail.');
    expect(validatePassword('Forte2026x', 'ana.silva@exemplo.com')).toBeNull();
  });
  it('ignora a verificação de e-mail com parte local muito curta', () => {
    expect(validatePassword('ab1234567', 'ab@exemplo.com')).toBeNull();
  });
});

describe('validateCompanyName', () => {
  it('limita tamanho após trim', () => {
    expect(validateCompanyName(' A ')).not.toBeNull();
    expect(validateCompanyName('Empresa')).toBeNull();
    expect(validateCompanyName('x'.repeat(121))).not.toBeNull();
  });
});

describe('slugify e validateSlug', () => {
  it('remove acentos e normaliza para slug válido', () => {
    expect(slugify('Comércio & Serviços Ltda')).toBe('comercio-servicos-ltda');
    expect(validateSlug(slugify('Comércio & Serviços Ltda'))).toBeNull();
  });
  it('retorna vazio quando o nome não gera slug de 3+ caracteres', () => {
    expect(slugify('!!')).toBe('');
  });
  it('rejeita slugs fora do padrão aceito pelo banco', () => {
    expect(validateSlug('-ab')).not.toBeNull();
    expect(validateSlug('ab')).not.toBeNull();
    expect(validateSlug('Empresa')).not.toBeNull();
  });
});
