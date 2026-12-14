import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { Field } from '../AuthPage';
import { OneTimeSecret } from '../../components/OneTimeSecret';
import { EmptyState, ErrorMessage, Loading, PageHeader } from '../../components/States';
import {
  WEBHOOK_EVENTS, WebhookErrors, WebhookEvent, WebhookForm, createWebhook, emptyWebhookForm, getWebhook, updateWebhook, validateWebhookForm,
} from '../../lib/integrations/integrations';

export function WebhookFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const allowed = can('integrations', 'configure');
  const [form, setForm] = useState<WebhookForm>(emptyWebhookForm());
  const [errors, setErrors] = useState<WebhookErrors>({});
  const [loading, setLoading] = useState(editing);
  const [notFound, setNotFound] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ id: string; secret: string } | null>(null);

  useEffect(() => {
    if (!supabase || !membershipsReady || !allowed || !editing || !id) return;
    let alive = true;
    getWebhook(supabase, id)
      .then((w) => {
        if (!alive) return;
        if (!w) return setNotFound(true);
        setForm({ name: w.name, url: w.url, events: w.events as WebhookEvent[] });
      })
      .catch((err) => alive && setError(friendlyError(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [membershipsReady, allowed, editing, id]);

  if (!membershipsReady) return <Loading />;
  if (!allowed) {
    return (
      <div className="page">
        <PageHeader title="Webhook" />
        <EmptyState title="Sem permissão">Apenas administradores configuram webhooks.</EmptyState>
      </div>
    );
  }
  if (loading) return <Loading />;
  if (notFound) {
    return (
      <div className="page">
        <PageHeader title="Webhook" />
        <EmptyState title="Webhook não encontrado">Ele pode não existir nesta conta.</EmptyState>
        <p><Link to="/crm/integracoes">Voltar para integrações</Link></p>
      </div>
    );
  }

  function toggleEvent(ev: WebhookEvent) {
    setForm((f) => ({ ...f, events: f.events.includes(ev) ? f.events.filter((e) => e !== ev) : [...f.events, ev] }));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!supabase || !tenantId) return;
    setError(null);
    const errs = validateWebhookForm(form);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      if (editing && id) {
        await updateWebhook(supabase, tenantId, id, form);
        navigate(`/crm/integracoes/webhooks/${id}`, { state: { notice: 'Webhook atualizado.' } });
      } else {
        const res = await createWebhook(supabase, tenantId, form);
        setCreated({ id: res.id, secret: res.signing_secret });
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  if (created) {
    return (
      <div className="page">
        <PageHeader title="Webhook criado" description="O webhook já está ativo para os eventos escolhidos." />
        <OneTimeSecret
          label="Segredo de assinatura"
          value={created.secret}
          note="Use este segredo para validar a assinatura (cabeçalho X-CRM-Signature) de cada entrega. Não é possível vê-lo depois; se perder, gire o segredo."
        />
        <div className="form-actions">
          <button type="button" className="btn btn--primary" onClick={() => navigate(`/crm/integracoes/webhooks/${created.id}`, { state: { notice: 'Webhook criado.' } })}>
            Abrir webhook
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader
        title={editing ? 'Editar webhook' : 'Novo webhook de saída'}
        description="A URL precisa ser https e pública. Endereços locais e de rede privada são recusados."
      />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      <form className="form-stack" onSubmit={onSubmit} noValidate>
        <section className="card form-grid" aria-labelledby="sec-wh">
          <h2 id="sec-wh" className="form-grid__full">Destino</h2>
          <Field id="wh-name" label="Nome *" error={errors.name}>
            <input id="wh-name" value={form.name} maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <div className="form-grid__full">
            <Field id="wh-url" label="URL de destino *" error={errors.url} hint="Exemplo: https://sistema.exemplo.com/crm">
              <input id="wh-url" type="url" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
            </Field>
          </div>
          <fieldset className="form-grid__full" aria-describedby={errors.events ? 'wh-events-erro' : undefined}>
            <legend>Eventos *</legend>
            {WEBHOOK_EVENTS.map((ev) => (
              <label key={ev.value} className="checkbox">
                <input type="checkbox" checked={form.events.includes(ev.value)} onChange={() => toggleEvent(ev.value)} /> {ev.label}
              </label>
            ))}
            {errors.events ? <span id="wh-events-erro" className="field-error">{errors.events}</span> : null}
          </fieldset>
        </section>
        <div className="form-actions">
          <Link className="btn btn--ghost" to={editing ? `/crm/integracoes/webhooks/${id}` : '/crm/integracoes'}>Cancelar</Link>
          <button type="submit" className="btn btn--primary" disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </form>
    </div>
  );
}
