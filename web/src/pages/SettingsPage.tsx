import { useEffect, useState, type FormEvent } from 'react';
import { useTenant } from '../tenant/TenantContext';
import { supabase } from '../lib/supabase';
import { ErrorMessage, SuccessMessage, PageHeader } from '../components/States';
import { friendlyError } from '../lib/errors';
import { validateCompanyName } from '../lib/validation';
import { STATUS_LABELS } from '../lib/labels';
import { Field } from './AuthPage';
import { DuplicateRulesCard } from '../components/DuplicateRulesCard';

export function SettingsPage() {
  const { active, can, refresh } = useTenant();
  const canConfigure = can('settings', 'configure');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | undefined>();

  useEffect(() => {
    setName(active?.tenant.name ?? '');
  }, [active]);

  if (!active) return null;
  if (!canConfigure) {
    return (
      <div className="page">
        <PageHeader title="Configurações" />
        <p className="muted">Você não tem permissão para alterar as configurações da empresa.</p>
      </div>
    );
  }

  async function onSave(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const err = validateCompanyName(name);
    setNameError(err ?? undefined);
    if (err || !supabase || !active) return;
    setBusy(true);
    const { error: dbErr } = await supabase
      .from('tenants')
      .update({ name: name.trim() })
      .eq('id', active.tenant.id);
    setBusy(false);
    if (dbErr) return setError(friendlyError(dbErr));
    setNotice('Configurações salvas.');
    await refresh();
  }

  return (
    <div className="page page--narrow">
      <PageHeader title="Configurações" description="Dados gerais da empresa." />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {notice ? <SuccessMessage>{notice}</SuccessMessage> : null}
      <section className="card">
        <form className="form" onSubmit={onSave} noValidate>
          <Field id="cfg-nome" label="Nome da empresa" error={nameError}>
            <input id="cfg-nome" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <p className="muted">
            Identificador: <code>{active.tenant.slug}</code> · Situação: {STATUS_LABELS[active.tenant.status] ?? active.tenant.status}
          </p>
          <button className="btn btn--primary" type="submit" disabled={busy}>
            {busy ? 'Salvando…' : 'Salvar'}
          </button>
        </form>
      </section>
      <DuplicateRulesCard tenantId={active.tenant.id} />
    </div>
  );
}
