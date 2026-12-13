import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config, isConfigured } from './config';

// Cliente único da aplicação. É null enquanto as variáveis de ambiente não forem definidas.
export const supabase: SupabaseClient | null = isConfigured
  ? createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  : null;
