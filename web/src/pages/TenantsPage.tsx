import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTenant } from '../tenant/TenantContext';
import { supabase } from '../lib/supabase';
import { ErrorMessage, PageHeader, EmptyState } from '../components/States';
import { friendlyError } from '../lib/errors';
import { slugify, validateCompanyName, validateSlug } from '../lib/validation';
import { ROLE_LABEL_FALLBACK } from '../lib/roles';
import { STATUS_LABELS } from '../lib/labels';
import { Field } from './AuthPage';

export function TenantsPage() {
  const { memberships, selectTenant, refresh, loading } = useTenant();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function onNameChange(value: string) {
    setName(value);
    if (!slugTouched) setSlug(slugify(value));
  }

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const errs: Record<string, string> = {};
    const nameErr = validateCompanyName(name);
    if (nameErr) errs.name = nameErr;
    const slugErr = validateSlug(slug);
    if (slugErr) errs.slug = slugErr;
    setFieldErrors(errs);
    if (Object.keys(errs).length) return;
    if (!supabase) return;
    setBusy(true);
    try {
      const { data, error: err } = await supabase.rpc('create_tenant', { p_name: name.trim(), p_slug: slug });
      if (err) throw err;
      await refresh();
      selectTenant(data as string);
      navigate('/', { replace: true });
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page page--narrow">
      <PageHeader title="Empresas" description="Escolha uma empresa para trabalhar ou crie uma nova." />

      {error ? <ErrorMessage>{error}</ErrorMessage> : null}

      <section className="card">
        <h2>Suas empresas</h2>
        {loading ? <p className="muted">Carregando…</p> : null}
        {!loading && memberships.length === 0 ? (
          <EmptyState title="Você ainda não pertence a nenhuma empresa.">
            Crie uma empresa abaixo ou aceite um convite recebido por e-mail.
          </EmptyState>
        ) : null}
        <ul className="list">
          {memberships.map((m) => (
            <li key={m.tenant.id} className="list__item">
              <div>
                <strong>{m.tenant.name}</strong>
                <div className="muted">
                  {ROLE_LABEL_FALLBACK[m.role_key] ?? m.role_key} · {STATUS_LABELS[m.status] ?? m.status}
                </div>
              </div>
              <button
                type="button"
                className="btn btn--primary btn--small"
                onClick={() => {
                  selectTenant(m.tenant.id);
                  navigate('/', { replace: true });
                }}
              >
                Abrir
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <h2>Criar empresa</h2>
        <p className="muted">Você será o administrador da nova empresa.</p>
        <form className="form" onSubmit={onCreate} noValidate>
          <Field id="empresa-nome" label="Nome da empresa" error={fieldErrors.name}>
            <input id="empresa-nome" value={name} onChange={(e) => onNameChange(e.target.value)} />
          </Field>
          <Field id="empresa-slug" label="Identificador (slug)" error={fieldErrors.slug} hint="Usado internamente em URLs e integrações. Não pode ser alterado depois.">
            <input
              id="empresa-slug"
              value={slug}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value.toLowerCase());
              }}
            />
          </Field>
          <button className="btn btn--primary" type="submit" disabled={busy}>
            {busy ? 'Criando…' : 'Criar empresa'}
          </button>
        </form>
      </section>
    </div>
  );
}
