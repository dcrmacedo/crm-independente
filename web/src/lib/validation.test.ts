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
    expect(validatePassword('1234567')).not.toBeNull();
    expect(validatePassword('12345678')).toBeNull();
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
