import { describe, expect, it } from 'vitest';
import { buildAppUrl } from './config';

// Regressão da publicação no GitHub Pages: links de e-mail e de convite precisam incluir o caminho do site.
describe('buildAppUrl', () => {
  it('inclui o caminho de publicação do projeto (GitHub Pages)', () => {
    expect(buildAppUrl('https://dcrmacedo.github.io', '/crm-independente', '/redefinir-senha'))
      .toBe('https://dcrmacedo.github.io/crm-independente/redefinir-senha');
  });

  it('gera o link de convite dentro do caminho de publicação, com o token', () => {
    expect(buildAppUrl('https://dcrmacedo.github.io', '/crm-independente', '/convite?token=abc%20d'))
      .toBe('https://dcrmacedo.github.io/crm-independente/convite?token=abc%20d');
  });

  it('em desenvolvimento (caminho vazio) gera a URL na raiz', () => {
    expect(buildAppUrl('http://localhost:5173', '', '/convite?token=x')).toBe('http://localhost:5173/convite?token=x');
  });

  it('não duplica barras quando a origem termina com barra', () => {
    expect(buildAppUrl('https://exemplo.com/', '/crm-independente', '/')).toBe('https://exemplo.com/crm-independente/');
  });
});
