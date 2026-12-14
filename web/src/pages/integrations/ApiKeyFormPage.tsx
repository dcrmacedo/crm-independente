import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { Field } from '../AuthPage';
import { OneTimeSecret } from '../../components/OneTimeSecret';
import { EmptyState, ErrorMessage, Loading, PageHeader } from '../../components/States';
import {
  API_SCOPES, ApiKeyErrors, ApiScope, createApiKey, emptyApiKeyForm, validateApiKeyForm, type ApiKeyForm,
} from '../../lib/integrations/integrations';

export function ApiKeyFormPage() {
  const navigate = useNavigate();
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const allowed = can('integrations', 'configure');
  const [form, setForm] = useState<ApiKeyForm>(emptyApiKeyForm());
  const [errors, setErrors] = useState<ApiKeyErrors>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ key: string } | null>(null);

  if (!membershipsReady) return <Loading />;
  if (!allowed) {
    return (
      <div className="page">
        <PageHeader title="Nova chave de API" />
        <EmptyState title="Sem permissão">Apenas administradores criam chaves de API.</EmptyState>
      </div>
    );
  }

  function toggleScope(scope: ApiScope) {
    setForm((f) => ({
      ...f,
      scopes: f.scopes.includes(scope) ? f.scopes.filter((s) => s !== scope) : [...f.scopes, scope],
    }));
  }

  async function onSubmit(ev: FormEvent) {
    ev.preventDefault();
    if (!supabase || !tenantId) return;
    setError(null);
    const errs = validateApiKeyForm(form);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      const res = await createApiKey(supabase, tenantId, form);
      setCreated({ key: res.key });
      setForm(emptyApiKeyForm());
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  if (created) {
    return (
      <div className="page">
        <PageHeader title="Chave de API criada" description="Guarde a chave em um lugar seguro antes de sair desta tela." />
        <OneTimeSecret
          label="Chave de API"
          value={created.key}
          note="Envie a chave com o cabeçalho x-api-key nas chamadas à API pública. Se perder a chave, revogue-a e crie outra."
        />
        <div className="form-actions">
          <button type="button" className="btn btn--primary" onClick={() => navigate('/crm/integracoes', { state: { notice: 'Chave criada. Ela não será mostrada novamente.' } })}>
            Concluir
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader title="Nova chave de API" description="Campos com * são obrigatórios. A chave é gerada no servidor e mostrada uma única vez." />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      <form className="form-stack" onSubmit={onSubmit} noValidate>
        <section className="card form-grid" aria-labelledby="sec-ak">
          <h2 id="sec-ak" className="form-grid__full">Dados da chave</h2>
          <Field id="ak-name" label="Nome *" error={errors.name}>
            <input id="ak-name" value={form.name} maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field id="ak-rate" label="Limite por minuto *" error={errors.rateLimit} hint="De 1 a 1000. Padrão: 60.">
            <input id="ak-rate" inputMode="numeric" value={form.rateLimit} onChange={(e) => setForm({ ...form, rateLimit: e.target.value })} />
          </Field>
          <Field id="ak-expires" label="Validade" error={errors.expiresOn} hint="Opcional. Sem data, a chave vale até ser revogada.">
            <input id="ak-expires" type="date" value={form.expiresOn} onChange={(e) => setForm({ ...form, expiresOn: e.target.value })} />
          </Field>
          <fieldset className="form-grid__full" aria-describedby={errors.scopes ? 'ak-scopes-erro' : undefined}>
            <legend>Escopos *</legend>
            {API_SCOPES.map((s) => (
              <label key={s.value} className="checkbox">
                <input type="checkbox" checked={form.scopes.includes(s.value)} onChange={() => toggleScope(s.value)} /> {s.label}
              </label>
            ))}
            {errors.scopes ? <span id="ak-scopes-erro" className="field-error">{errors.scopes}</span> : null}
          </fieldset>
        </section>
        <div className="form-actions">
          <Link className="btn btn--ghost" to="/crm/integracoes">Cancelar</Link>
          <button type="submit" className="btn btn--primary" disabled={saving}>{saving ? 'Criando…' : 'Criar chave'}</button>
        </div>
      </form>
    </div>
  );
}
