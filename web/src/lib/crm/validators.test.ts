import { describe, expect, it } from 'vitest';
import {
  formatCnpj, isValidCnpj, normalizeTag, parseTags, safeSort, sanitizeSearch,
  validateCnpj, validateOptionalCep, validateOptionalPhone, validateTags, normalizeWhatsapp,
  validateOptionalWebsite, validateOptionalEmail, COMPANY_SORTS,
} from './validators';

describe('CNPJ', () => {
  it('aceita CNPJ válido com ou sem pontuação', () => {
    expect(isValidCnpj('11.222.333/0001-81')).toBe(true);
    expect(isValidCnpj('11222333000181')).toBe(true);
    expect(validateCnpj('11.444.777/0001-61')).toBeNull();
  });
  it('recusa dígito verificador errado, sequência repetida e tamanho incorreto', () => {
    expect(isValidCnpj('11.222.333/0001-82')).toBe(false);
    expect(isValidCnpj('11111111111111')).toBe(false);
    expect(isValidCnpj('1122233300018')).toBe(false);
    expect(validateCnpj('11.222.333/0001-82')).not.toBeNull();
  });
  it('CNPJ vazio é permitido', () => {
    expect(validateCnpj('')).toBeNull();
    expect(validateCnpj('  ')).toBeNull();
  });
  it('formata 14 dígitos', () => {
    expect(formatCnpj('11222333000181')).toBe('11.222.333/0001-81');
  });
});

describe('campos de contato e empresa', () => {
  it('telefone exige de 8 a 15 dígitos quando informado', () => {
    expect(validateOptionalPhone('')).toBeNull();
    expect(validateOptionalPhone('(11) 98888-7777')).toBeNull();
    expect(validateOptionalPhone('1234567')).not.toBeNull();
    expect(validateOptionalPhone('1234567890123456')).not.toBeNull();
  });
  it('e-mail e site são opcionais, mas validados quando informados', () => {
    expect(validateOptionalEmail('')).toBeNull();
    expect(validateOptionalEmail('sem-arroba')).not.toBeNull();
    expect(validateOptionalWebsite('https://exemplo.com.br')).toBeNull();
    expect(validateOptionalWebsite('exemplo.com.br')).not.toBeNull();
  });
  it('CEP tem 8 dígitos (aceita hífen)', () => {
    expect(validateOptionalCep('01310-100')).toBeNull();
    expect(validateOptionalCep('0131')).not.toBeNull();
  });
});

describe('tags', () => {
  it('normaliza rótulos para kebab-case sem acento', () => {
    expect(normalizeTag('  Lead Quente! ')).toBe('lead-quente');
    expect(normalizeTag('Indicação_Feira')).toBe('indicacao-feira');
  });
  it('separa por vírgula sem repetir', () => {
    expect(parseTags('Lead quente, feira 2026, lead quente')).toEqual(['lead-quente', 'feira-2026']);
  });
  it('valida quantidade e formato', () => {
    expect(validateTags(['ok-1'])).toBeNull();
    expect(validateTags(['Não Pode'])).not.toBeNull();
    expect(validateTags(Array.from({ length: 21 }, (_, i) => `t${i}`))).not.toBeNull();
  });
});

describe('busca e ordenação', () => {
  it('remove caracteres de sintaxe PostgREST e curingas', () => {
    expect(sanitizeSearch('acme, (x)*%_')).toBe('acme x');
    expect(sanitizeSearch('a"b\'c')).toBe('a b c');
  });
  it('limita o tamanho do termo', () => {
    expect(sanitizeSearch('x'.repeat(200)).length).toBe(80);
  });
  it('ordenação aceita apenas colunas da lista', () => {
    expect(safeSort('legal_name', COMPANY_SORTS, 'created_at')).toBe('legal_name');
    expect(safeSort('password', COMPANY_SORTS, 'created_at')).toBe('created_at');
    expect(safeSort('x; drop table', COMPANY_SORTS, 'created_at')).toBe('created_at');
  });
});

// Homologação (Etapa 12): WhatsApp preserva o código do país digitado com "+".
describe('normalizeWhatsapp', () => {
  it('guarda só os dígitos quando não há "+" (o banco aplica +55)', () => {
    expect(normalizeWhatsapp('(11) 99999-0001')).toBe('11999990001');
  });
  it('preserva o "+" e o código do país informados', () => {
    expect(normalizeWhatsapp('+1 415 555-0100')).toBe('+14155550100');
  });
  it('vazio ou sem dígitos vira nulo', () => {
    expect(normalizeWhatsapp('   ')).toBeNull();
    expect(normalizeWhatsapp('abc')).toBeNull();
  });
});
