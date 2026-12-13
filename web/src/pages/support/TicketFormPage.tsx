import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { useAuth } from '../../auth/AuthContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { ErrorMessage, Loading, PageHeader, EmptyState } from '../../components/States';
import { Field } from '../AuthPage';
import { listActiveCompanyOptions } from '../../lib/crm/companies';
import { listActiveContactOptions, contactLabel } from '../../lib/crm/funnel';
import { listMemberOptions } from '../../lib/crm/users';
import type { MemberOption } from '../../lib/crm/types';
import {
  createTicket, getTicket, updateTicket, TICKET_CATEGORIES, TICKET_PRIORITIES,
  validateDescription, validateSla, validateSubject, type TicketFormValues,
} from '../../lib/support/tickets';

const EMPTY: TicketFormValues = {
  subject: '', description: '', category: 'duvida', priority: 'media', company_id: '', contact_id: '', owner_user_id: '', sla_due_at: '',
};

export function TicketFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { active, can, membershipsReady } = useTenant();
  const { session } = useAuth();
  const tenantId = active?.tenant.id ?? null;
  const allowed = editing ? can('support', 'edit') : can('support', 'create');
  const [form, setForm] = useState<TicketFormValues>({
    ...EMPTY,
    company_id: params.get('empresa') ?? '',
    contact_id: params.get('contato') ?? '',
    owner_user_id: session?.user.id ?? '',
  });
  const [companies, setCompanies] = useState<{ id: string; trade_name: string }[]>([]);
  const [contacts, setContacts] = useState<{ id: string; first_name: string; last_name: string | null; company_id: string | null }[]>([]);
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [errors, setErrors] = useState<Partial<Record<keyof TicketFormValues, string>>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (!supabase || !tenantId || !membershipsReady || !allowed) return;
    let alive = true;
    (async () => {
      try {
        const [cs, ct, ow] = await Promise.all([
          listActiveCompanyOptions(supabase!, tenantId),
          listActiveContactOptions(supabase!, tenantId),
          listMemberOptions(supabase!, tenantId).catch(() => [] as MemberOption[]),
        ]);
        if (!alive) return;
        setCompanies(cs);
        setContacts(ct);
        setOwners(ow);
        if (editing && id) {
          const t = await getTicket(supabase!, id);
          if (!alive) return;
          if (!t) return setNotFound(true);
          setForm({
            subject: t.subject, description: t.description ?? '', category: t.category, priority: t.priority,
            company_id: t.company_id ?? '', contact_id: t.contact_id ?? '', owner_user_id: t.owner_user_id ?? '',
            sla_due_at: t.sla_due_at ? t.sla_due_at.slice(0, 16) : '',
          });
        }
      } catch (err) {
        if (alive) setError(friendlyError(err));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, membershipsReady, allowed, editing, id]);

  if (!membershipsReady) return <Loading />;
  if (!allowed) {
    return (
      <div className="page">
        <PageHeader title={editing ? 'Editar chamado' : 'Novo chamado'} />
        <EmptyState title="Sem permissão">Você não pode {editing ? 'editar' : 'abrir'} chamados nesta conta.</EmptyState>
      </div>
    );
  }
  if (loading) return <Loading />;
  if (notFound) {
    return (
      <div className="page">
        <PageHeader title="Chamado" />
        <EmptyState title="Chamado não encontrado">Ele pode não existir nesta conta ou você não tem acesso a ele.</EmptyState>
        <p><Link to="/crm/suporte">Voltar para suporte</Link></p>
      </div>
    );
  }

  function set<K extends keyof TicketFormValues>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function validate() {
    const e: Partial<Record<keyof TicketFormValues, string>> = {};
    const s = validateSubject(form.subject);
    if (s) e.subject = s;
    const d = validateDescription(form.description);
    if (d) e.description = d;
    const sla = validateSla(form.sla_due_at);
    if (sla) e.sla_due_at = sla;
    return e;
  }

  async function onSubmit(ev: FormEvent) {
    ev.preventDefault();
    if (!supabase || !tenantId) return;
    setError(null);
    const errs = validate();
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      if (editing && id) {
        await updateTicket(supabase, id, form);
        navigate(`/crm/suporte/${id}`, { state: { notice: 'Chamado atualizado.' } });
      } else {
        const newId = await createTicket(supabase, tenantId, form);
        navigate(`/crm/suporte/${newId}`, { state: { notice: 'Chamado aberto.' } });
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  const contactsOfCompany = form.company_id ? contacts.filter((c) => c.company_id === form.company_id) : contacts;

  return (
    <div className="page">
      <PageHeader title={editing ? 'Editar chamado' : 'Novo chamado'} description="Campos com * são obrigatórios. A situação começa em aberto e é alterada no detalhe do chamado." />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      <form className="card form-grid" onSubmit={onSubmit} noValidate>
        <div className="form-grid__full">
          <Field id="ch-subject" label="Assunto *" error={errors.subject}>
            <input id="ch-subject" value={form.subject} onChange={(e) => set('subject', e.target.value)} maxLength={160} />
          </Field>
        </div>
        <Field id="ch-category" label="Categoria">
          <select id="ch-category" value={form.category} onChange={(e) => set('category', e.target.value)}>
            {TICKET_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </Field>
        <Field id="ch-priority" label="Prioridade">
          <select id="ch-priority" value={form.priority} onChange={(e) => set('priority', e.target.value)}>
            {TICKET_PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </Field>
        <Field id="ch-company" label="Empresa">
          <select id="ch-company" value={form.company_id} onChange={(e) => set('company_id', e.target.value)}>
            <option value="">Sem empresa</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.trade_name}</option>)}
          </select>
        </Field>
        <Field id="ch-contact" label="Contato">
          <select id="ch-contact" value={form.contact_id} onChange={(e) => set('contact_id', e.target.value)}>
            <option value="">Sem contato</option>
            {contactsOfCompany.map((c) => <option key={c.id} value={c.id}>{contactLabel(c)}</option>)}
          </select>
        </Field>
        <Field id="ch-owner" label="Responsável">
          <select id="ch-owner" value={form.owner_user_id} onChange={(e) => set('owner_user_id', e.target.value)}>
            <option value="">Sem responsável</option>
            {owners.map((o) => <option key={o.user_id} value={o.user_id}>{o.full_name || 'Membro sem nome'}</option>)}
          </select>
        </Field>
        <Field id="ch-sla" label="Prazo (SLA)" error={errors.sla_due_at} hint="Opcional. Chamado aberto após o prazo aparece como vencido.">
          <input id="ch-sla" type="datetime-local" value={form.sla_due_at} onChange={(e) => set('sla_due_at', e.target.value)} />
        </Field>
        <div className="form-grid__full">
          <Field id="ch-desc" label="Descrição" error={errors.description}>
            <textarea id="ch-desc" rows={5} maxLength={4000} value={form.description} onChange={(e) => set('description', e.target.value)} />
          </Field>
        </div>
        <div className="form-actions form-grid__full">
          <Link className="btn btn--ghost" to={editing ? `/crm/suporte/${id}` : '/crm/suporte'}>Cancelar</Link>
          <button type="submit" className="btn btn--primary" disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </form>
    </div>
  );
}
