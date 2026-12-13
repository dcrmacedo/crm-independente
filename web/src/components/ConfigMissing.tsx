export function ConfigMissing() {
  return (
    <main className="auth-page">
      <section className="card card--narrow">
        <h1>Configuração pendente</h1>
        <p>
          Defina as variáveis de ambiente do frontend com os dados do seu projeto Supabase
          (arquivo <code>web/.env.local</code>, baseado em <code>web/.env.example</code>):
        </p>
        <ul>
          <li><code>VITE_SUPABASE_URL</code></li>
          <li><code>VITE_SUPABASE_ANON_KEY</code></li>
        </ul>
        <p className="muted">
          Use somente a chave pública (anon). Nunca use a chave service_role no frontend.
        </p>
      </section>
    </main>
  );
}
