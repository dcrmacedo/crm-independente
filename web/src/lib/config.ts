// Configuração pública do frontend. Somente a URL e a chave ANON entram aqui.
// Se faltarem, a aplicação mostra a tela de configuração pendente (sem dados fictícios).
export const config = {
  supabaseUrl: (import.meta.env.VITE_SUPABASE_URL ?? '').trim(),
  supabaseAnonKey: (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim(),
};

export const isConfigured = config.supabaseUrl !== '' && config.supabaseAnonKey !== '';
