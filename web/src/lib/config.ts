// Configuração pública do frontend. Somente a URL e a chave ANON entram aqui.
// Se faltarem, a aplicação mostra a tela de configuração pendente (sem dados fictícios).
export const config = {
  supabaseUrl: (import.meta.env.VITE_SUPABASE_URL ?? '').trim(),
  supabaseAnonKey: (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim(),
};

export const isConfigured = config.supabaseUrl !== '' && config.supabaseAnonKey !== '';

// Caminho público do aplicativo. Em produção o site fica em /crm-independente/ (GitHub Pages do projeto);
// em desenvolvimento e nos testes locais fica na raiz. Vem de vite.config.ts (base), sem fixar aqui.
export const APP_BASE_PATH = import.meta.env.BASE_URL.replace(/\/+$/, '');

// Monta uma URL pública do aplicativo, sempre dentro do caminho de publicação.
// Usada em redirecionamentos de e-mail e em links de convite: nunca apenas a origem.
export function buildAppUrl(origin: string, basePath: string, path: string): string {
  return `${origin.replace(/\/+$/, '')}${basePath}${path}`;
}

export function appUrl(path: string): string {
  return buildAppUrl(window.location.origin, APP_BASE_PATH, path);
}
