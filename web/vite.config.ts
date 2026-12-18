import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { copyFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Caminho público de produção: o site do projeto no GitHub Pages fica em https://dcrmacedo.github.io/crm-independente/.
// Os assets e o roteador usam esse caminho no build e no preview. Em desenvolvimento e nos testes locais, a raiz.
export const PRODUCTION_BASE_PATH = '/crm-independente/';

// Política de conteúdo aplicada somente no build (o servidor de desenvolvimento usa scripts inline e HMR).
// frame-ancestors só vale como cabeçalho HTTP: está também em public/_headers para hospedagens que o aceitam.
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob: https://www.sanisu.com.br",
  "font-src 'self'",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

function securityHeadersPlugin(): Plugin {
  return {
    name: 'crm-security-headers',
    apply: 'build',
    transformIndexHtml(html) {
      const meta = `<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}" />`;
      return html.replace('<title>', `${meta}\n    <title>`);
    },
  };
}

// GitHub Pages devolve 404 para qualquer caminho sem arquivo. Copiar a casca do aplicativo para 404.html
// faz a rota profunda (ex.: /crm-independente/crm/painel) carregar o app, que lê o caminho real do navegador.
function githubPagesSpaPlugin(): Plugin {
  return {
    name: 'crm-github-pages-spa',
    apply: 'build',
    closeBundle() {
      const out = resolve(__dirname, 'dist');
      copyFileSync(resolve(out, 'index.html'), resolve(out, '404.html'));
    },
  };
}

export default defineConfig(({ command, isPreview }) => ({
  base: command === 'build' || isPreview ? PRODUCTION_BASE_PATH : '/',
  plugins: [react(), securityHeadersPlugin(), githubPagesSpaPlugin()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/lib/**/*.ts'],
      exclude: ['src/**/*.test.ts'],
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: '../coverage/web',
    },
  },
}));
