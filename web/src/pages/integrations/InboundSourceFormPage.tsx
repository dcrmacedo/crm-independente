import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { Field } from '../AuthPage';
import { OneTimeSecret } from '../../components/OneTimeSecret';
import { EmptyState, ErrorMessage, Loading, PageHeader } from '../../components/States';
import { InboundErrors, InboundForm, createInboundSource, validateInboundForm } from '../../lib/integrations/integrations';

export function InboundSourceFormPage() {
  const navigate = useNavigate();
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const allowed = can('integrations', 'configure');
  const [form, setForm] = useState<InboundForm>({ name: '', sourceKey: '' });
  const [errors, setErrors] = useState<InboundErrors>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ source_key: string; secret: string } | null>(null);

  if (!membershipsReady) return <Loading />;
  if (!allowed) {
    return (
      <div className="page">
        <PageHeader title="Nova fonte de entrada" />
        <EmptyState title="Sem permissão">Apenas administradores cadastram fontes de entrada.</EmptyState>
      </div>
    );
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!supabase || !tenantId) return;
    setError(null);
    const errs = validateInboundForm(form);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      const res = await createInboundSource(supabase, tenantId, form);
      setCreated({ source_key: res.source_key, secret: res.secret });
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  if (created) {
    return (
      <div className="page">
        <PageHeader title="Fonte de entrada criada" />
        <OneTimeSecret
          label="Segredo de assinatura"
          value={created.secret}
          note={`Envie os eventos para /functions/v1/inbound-webhook/${tenantId}/${created.source_key} (no endereço do seu projeto Supabase), com o cabeçalho X-CRM-Signature e um X-CRM-Event-Id único por evento.`}
        />
        <div className="form-actions">
          <button type="button" className="btn btn--primary" onClick={() => navigate('/crm/integracoes', { state: { notice: 'Fonte criada. O segredo não será mostrado novamente.' } })}>
            Concluir
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader title="Nova fonte de entrada" description="Cada fonte tem sua própria chave e segredo de assinatura." />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      <form className="form-stack" onSubmit={onSubmit} noValidate>
        <section className="card form-grid" aria-labelledby="sec-in">
          <h2 id="sec-in" className="form-grid__full">Fonte</h2>
          <Field id="in-name" label="Nome *" error={errors.name}>
            <input id="in-name" value={form.name} maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field id="in-key" label="Chave da fonte *" error={errors.sourceKey} hint="De 3 a 40: letras minúsculas, números e hífen.">
            <input id="in-key" value={form.sourceKey} maxLength={40} onChange={(e) => setForm({ ...form, sourceKey: e.target.value.toLowerCase() })} />
          </Field>
        </section>
        <div className="form-actions">
          <Link className="btn btn--ghost" to="/crm/integracoes">Cancelar</Link>
          <button type="submit" className="btn btn--primary" disabled={saving}>{saving ? 'Criando…' : 'Criar fonte'}</button>
        </div>
      </form>
    </div>
  );
}
