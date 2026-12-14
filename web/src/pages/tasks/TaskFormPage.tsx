import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { useAuth } from '../../auth/AuthContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { ErrorMessage, EmptyState, Loading, PageHeader } from '../../components/States';
import { Field } from '../AuthPage';
import { listActiveCompanyOptions } from '../../lib/crm/companies';
import { listActiveContactOptions, contactLabel } from '../../lib/crm/funnel';
import { listMemberOptions } from '../../lib/crm/users';
import type { MemberOption } from '../../lib/crm/types';
import {
  createTask, EMPTY_TASK_FORM, getTask, listOpportunityOptions, listTicketOptions, TASK_PRIORITIES, TASK_TYPES,
  taskToForm, updateTask, validateTaskForm, type TaskFormValues,
} from '../../lib/tasks/tasks';

export function TaskFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { active, can, membershipsReady } = useTenant();
  const { session } = useAuth();
  const tenantId = active?.tenant.id ?? null;
  const allowed = editing ? can('activities', 'edit') : can('activities', 'create');
  const [form, setForm] = useState<TaskFormValues>({
    ...EMPTY_TASK_FORM,
    company_id: params.get('empresa') ?? '',
    contact_id: params.get('contato') ?? '',
    opportunity_id: params.get('oportunidade') ?? '',
    ticket_id: params.get('chamado') ?? '',
    owner_user_id: session?.user.id ?? '',
  });
  const [companies, setCompanies] = useState<{ id: string; trade_name: string }[]>([]);
  const [contacts, setContacts] = useState<{ id: string; first_name: string; last_name: string | null }[]>([]);
  const [opportunities, setOpportunities] = useState<{ id: string; title: string }[]>([]);
  const [tickets, setTickets] = useState<{ id: string; number: number; subject: string }[]>([]);
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [errors, setErrors] = useState<Partial<Record<keyof TaskFormValues, string>>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (!supabase || !tenantId || !membershipsReady || !allowed) return;
    let alive = true;
    (async () => {
      try {
        const db = supabase!;
        const [cs, ct, op, tk, ow] = await Promise.all([
          listActiveCompanyOptions(db, tenantId),
          listActiveContactOptions(db, tenantId),
          listOpportunityOptions(db, tenantId).catch(() => []),
          listTicketOptions(db, tenantId).catch(() => []),
          listMemberOptions(db, tenantId).catch(() => [] as MemberOption[]),
        ]);
        if (!alive) return;
        setCompanies(cs);
        setContacts(ct);
        setOpportunities(op);
        setTickets(tk);
        setOwners(ow);
        if (editing && id) {
          const t = await getTask(db, id);
          if (!alive) return;
          if (!t) return setNotFound(true);
          setForm(taskToForm(t));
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
        <PageHeader title={editing ? 'Editar tarefa' : 'Nova tarefa'} />
        <EmptyState title="Sem permissão">Você não pode {editing ? 'editar' : 'criar'} tarefas nesta conta.</EmptyState>
      </div>
    );
  }
  if (loading) return <Loading />;
  if (notFound) {
    return (
      <div className="page">
        <PageHeader title="Tarefa" />
        <EmptyState title="Tarefa não encontrada">Ela pode não existir nesta conta ou você não tem acesso a ela.</EmptyState>
        <p><Link to="/crm/tarefas">Voltar para tarefas</Link></p>
      </div>
    );
  }

  function set<K extends keyof TaskFormValues>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function onSubmit(ev: FormEvent) {
    ev.preventDefault();
    if (!supabase || !tenantId) return;
    setError(null);
    const errs = validateTaskForm(form);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      if (editing && id) {
        await updateTask(supabase, id, form);
        navigate(`/crm/tarefas/${id}`, { state: { notice: 'Tarefa atualizada.' } });
      } else {
        const newId = await createTask(supabase, tenantId, form);
        navigate(`/crm/tarefas/${newId}`, { state: { notice: 'Tarefa criada.' } });
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }



  return (
    <div className="page">
      <PageHeader title={editing ? 'Editar tarefa' : 'Nova tarefa'} description="Campos com * são obrigatórios. O lembrete avisa antes do prazo e precisa ser anterior a ele." />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      <form className="card form-grid" onSubmit={onSubmit} noValidate>
        <div className="form-grid__full">
          <Field id="tk-title" label="Título *" error={errors.title}>
            <input id="tk-title" value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={160} />
          </Field>
        </div>
        <Field id="tk-type" label="Tipo">
          <select id="tk-type" value={form.task_type} onChange={(e) => set('task_type', e.target.value)}>
            {TASK_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </Field>
        <Field id="tk-priority" label="Prioridade">
          <select id="tk-priority" value={form.priority} onChange={(e) => set('priority', e.target.value)}>
            {TASK_PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </Field>
        <Field id="tk-due" label="Prazo" error={errors.due_at} hint="Opcional.">
          <input id="tk-due" type="datetime-local" value={form.due_at} onChange={(e) => set('due_at', e.target.value)} />
        </Field>
        <Field id="tk-reminder" label="Lembrete" error={errors.reminder_at} hint="Precisa de prazo e ser anterior a ele.">
          <input id="tk-reminder" type="datetime-local" value={form.reminder_at} onChange={(e) => set('reminder_at', e.target.value)} />
        </Field>
        <Field id="tk-duration" label="Duração (minutos)" error={errors.duration_minutes} hint="De 5 a 1440. Opcional.">
          <input id="tk-duration" type="number" min={5} max={1440} value={form.duration_minutes} onChange={(e) => set('duration_minutes', e.target.value)} />
        </Field>
        <Field id="tk-owner" label="Responsável">
          <select id="tk-owner" value={form.owner_user_id} onChange={(e) => set('owner_user_id', e.target.value)}>
            <option value="">Sem responsável</option>
            {owners.map((o) => <option key={o.user_id} value={o.user_id}>{o.full_name || 'Membro sem nome'}</option>)}
          </select>
        </Field>
        <Field id="tk-company" label="Empresa">
          <select id="tk-company" value={form.company_id} onChange={(e) => set('company_id', e.target.value)}>
            <option value="">Sem empresa</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.trade_name}</option>)}
          </select>
        </Field>
        <Field id="tk-contact" label="Contato">
          <select id="tk-contact" value={form.contact_id} onChange={(e) => set('contact_id', e.target.value)}>
            <option value="">Sem contato</option>
            {contacts.map((c) => <option key={c.id} value={c.id}>{contactLabel(c)}</option>)}
          </select>
        </Field>
        <Field id="tk-opp" label="Oportunidade">
          <select id="tk-opp" value={form.opportunity_id} onChange={(e) => set('opportunity_id', e.target.value)}>
            <option value="">Nenhuma</option>
            {opportunities.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
          </select>
        </Field>
        <Field id="tk-ticket" label="Chamado">
          <select id="tk-ticket" value={form.ticket_id} onChange={(e) => set('ticket_id', e.target.value)}>
            <option value="">Nenhum</option>
            {tickets.map((t) => <option key={t.id} value={t.id}>#{t.number} {t.subject}</option>)}
          </select>
        </Field>
        <div className="form-grid__full">
          <Field id="tk-desc" label="Descrição" error={errors.description}>
            <textarea id="tk-desc" rows={4} maxLength={4000} value={form.description} onChange={(e) => set('description', e.target.value)} />
          </Field>
        </div>
        <div className="form-actions form-grid__full">
          <Link className="btn btn--ghost" to={editing ? `/crm/tarefas/${id}` : '/crm/tarefas'}>Cancelar</Link>
          <button type="submit" className="btn btn--primary" disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </form>
    </div>
  );
}
