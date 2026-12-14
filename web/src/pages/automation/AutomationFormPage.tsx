import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { listMemberOptions } from '../../lib/crm/users';
import type { MemberOption } from '../../lib/crm/types';
import { ErrorMessage, EmptyState, Loading, PageHeader } from '../../components/States';
import { Field } from '../AuthPage';
import { TASK_PRIORITIES, TASK_TYPES } from '../../lib/tasks/tasks';
import {
  ACTION_TYPES, actionsForTrigger, createFlow, emptyFlow, fieldsForTrigger, FIELD_LABELS, flowToForm, getFlow, MAX_ACTIONS,
  MAX_CONDITIONS, OPERATORS, TRIGGERS, updateFlow, validateFlow, type FlowAction, type FlowCondition, type FlowErrors, type FlowForm, type TriggerType,
} from '../../lib/automation/flows';

export function AutomationFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const allowed = can('automation', 'configure');
  const [form, setForm] = useState<FlowForm>(emptyFlow());
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [errors, setErrors] = useState<FlowErrors>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [version, setVersion] = useState<number | null>(null);
  const [wasActive, setWasActive] = useState(false);

  useEffect(() => {
    if (!supabase || !tenantId || !membershipsReady || !allowed) return;
    let alive = true;
    (async () => {
      try {
        const db = supabase!;
        setOwners(await listMemberOptions(db, tenantId).catch(() => [] as MemberOption[]));
        if (editing && id) {
          const f = await getFlow(db, id);
          if (!alive) return;
          if (!f) return setNotFound(true);
          setForm(flowToForm(f));
          setVersion(f.version);
          setWasActive(f.flow_status === 'ativo');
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
        <PageHeader title="Automação" />
        <EmptyState title="Sem permissão">Apenas quem configura automações pode criá-las ou editá-las.</EmptyState>
      </div>
    );
  }
  if (loading) return <Loading />;
  if (notFound) {
    return (
      <div className="page">
        <PageHeader title="Automação" />
        <EmptyState title="Automação não encontrada">Ela pode não existir nesta conta.</EmptyState>
        <p><Link to="/crm/automacoes">Voltar para automações</Link></p>
      </div>
    );
  }

  const allowedFields = fieldsForTrigger(form.trigger_type);
  const allowedActions = actionsForTrigger(form.trigger_type);

  function setTrigger(t: TriggerType) {
    // Ao trocar o gatilho, condições e ações que não servem mais são removidas.
    const fields = fieldsForTrigger(t);
    const types = actionsForTrigger(t);
    setForm((f) => ({
      ...f,
      trigger_type: t,
      conditions: f.conditions.filter((c) => fields.includes(c.field)),
      actions: f.actions.filter((a) => types.includes(a.type)).length
        ? f.actions.filter((a) => types.includes(a.type))
        : [{ type: 'create_task', title: '', task_type: 'retorno', priority: 'media', due_in_hours: null }],
    }));
  }

  function updateCondition(i: number, patch: Partial<FlowCondition>) {
    setForm((f) => ({ ...f, conditions: f.conditions.map((c, idx) => (idx === i ? { ...c, ...patch } : c)) }));
  }
  function updateAction(i: number, patch: Partial<FlowAction>) {
    setForm((f) => ({ ...f, actions: f.actions.map((a, idx) => (idx === i ? { ...a, ...patch } : a)) }));
  }

  async function onSubmit(ev: FormEvent) {
    ev.preventDefault();
    if (!supabase || !tenantId) return;
    setError(null);
    const errs = validateFlow(form);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      if (editing && id) {
        await updateFlow(supabase, id, form);
        navigate(`/crm/automacoes/${id}`, { state: { notice: wasActive ? 'Automação salva. A nova versão passa a valer para os próximos eventos.' : 'Automação salva.' } });
      } else {
        const newId = await createFlow(supabase, tenantId, form);
        navigate(`/crm/automacoes/${newId}`, { state: { notice: 'Automação criada em rascunho. Simule e ative quando estiver pronta.' } });
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page">
      <PageHeader
        title={editing ? 'Editar automação' : 'Nova automação'}
        description={`Gatilho → condições (todas valem) → ações. Até ${MAX_CONDITIONS} condições e ${MAX_ACTIONS} ações.`}
      />
      {editing && version ? <p className="notice">Versão atual: v{version}. Alterar gatilho, condições ou ações cria uma nova versão.</p> : null}
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}

      <form className="form-stack" onSubmit={onSubmit} noValidate>
        <section className="card form-grid" aria-labelledby="sec-geral">
          <h2 id="sec-geral" className="form-grid__full">Geral</h2>
          <Field id="fl-name" label="Nome *" error={errors.name}>
            <input id="fl-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={120} />
          </Field>
          <Field id="fl-trigger" label="Gatilho *">
            <select id="fl-trigger" value={form.trigger_type} onChange={(e) => setTrigger(e.target.value as TriggerType)}>
              {TRIGGERS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </Field>
          <div className="form-grid__full">
            <Field id="fl-desc" label="Descrição" error={errors.description}>
              <textarea id="fl-desc" rows={2} maxLength={500} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </Field>
          </div>
        </section>

        <section className="card" aria-labelledby="sec-cond">
          <h2 id="sec-cond">Condições</h2>
          <p className="muted">Sem condições, a automação vale para todo evento do gatilho. {errors.conditions ? <span className="field-error">{errors.conditions}</span> : null}</p>
          {form.conditions.map((c, i) => (
            <div key={i} className="action-row" style={{ marginTop: '0.5rem' }}>
              <label htmlFor={`cond-field-${i}`}>Campo</label>
              <select id={`cond-field-${i}`} value={c.field} onChange={(e) => updateCondition(i, { field: e.target.value })}>
                {allowedFields.map((f) => <option key={f} value={f}>{FIELD_LABELS[f] ?? f}</option>)}
              </select>
              <label htmlFor={`cond-op-${i}`}>Operador</label>
              <select id={`cond-op-${i}`} value={c.op} onChange={(e) => updateCondition(i, { op: e.target.value as FlowCondition['op'] })}>
                {OPERATORS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              {OPERATORS.find((o) => o.value === c.op)?.needsValue ? (
                <>
                  <label htmlFor={`cond-value-${i}`}>Valor</label>
                  <input id={`cond-value-${i}`} value={c.value} onChange={(e) => updateCondition(i, { value: e.target.value })} maxLength={120} />
                </>
              ) : null}
              <button type="button" className="btn btn--ghost" onClick={() => setForm({ ...form, conditions: form.conditions.filter((_, idx) => idx !== i) })}>Remover</button>
            </div>
          ))}
          <div style={{ marginTop: '0.5rem' }}>
            <button
              type="button"
              className="btn btn--ghost"
              disabled={form.conditions.length >= MAX_CONDITIONS}
              onClick={() => setForm({ ...form, conditions: [...form.conditions, { field: allowedFields[0], op: 'eq', value: '' }] })}
            >
              Adicionar condição
            </button>
          </div>
        </section>

        <section className="card" aria-labelledby="sec-acoes">
          <h2 id="sec-acoes">Ações</h2>
          <p className="muted">Executadas em ordem. {errors.actions ? <span className="field-error">{errors.actions}</span> : null}</p>
          {form.actions.map((a, i) => (
            <div key={i} className="form-grid" style={{ marginTop: '0.5rem' }}>
              <Field id={`act-type-${i}`} label="Ação">
                <select id={`act-type-${i}`} value={a.type} onChange={(e) => updateAction(i, { type: e.target.value as FlowAction['type'] })}>
                  {ACTION_TYPES.filter((t) => allowedActions.includes(t.value)).map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </Field>
              {a.type === 'create_task' ? (
                <>
                  <Field id={`act-title-${i}`} label="Título da tarefa *">
                    <input id={`act-title-${i}`} value={a.title ?? ''} onChange={(e) => updateAction(i, { title: e.target.value })} maxLength={160} />
                  </Field>
                  <Field id={`act-tt-${i}`} label="Tipo">
                    <select id={`act-tt-${i}`} value={a.task_type ?? 'retorno'} onChange={(e) => updateAction(i, { task_type: e.target.value })}>
                      {TASK_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select>
                  </Field>
                  <Field id={`act-pr-${i}`} label="Prioridade">
                    <select id={`act-pr-${i}`} value={a.priority ?? 'media'} onChange={(e) => updateAction(i, { priority: e.target.value })}>
                      {TASK_PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                    </select>
                  </Field>
                  <Field id={`act-due-${i}`} label="Prazo (horas a partir de agora)" hint="Vazio = sem prazo. De 0 a 8760.">
                    <input id={`act-due-${i}`} type="number" min={0} max={8760} value={a.due_in_hours ?? ''} onChange={(e) => updateAction(i, { due_in_hours: e.target.value === '' ? null : Number(e.target.value) })} />
                  </Field>
                </>
              ) : null}
              {a.type === 'set_owner' ? (
                <Field id={`act-owner-${i}`} label="Novo responsável *">
                  <select id={`act-owner-${i}`} value={a.user_id ?? ''} onChange={(e) => updateAction(i, { user_id: e.target.value })}>
                    <option value="">Escolha…</option>
                    {owners.map((o) => <option key={o.user_id} value={o.user_id}>{o.full_name || 'Membro sem nome'}</option>)}
                  </select>
                </Field>
              ) : null}
              {a.type === 'set_ticket_priority' ? (
                <Field id={`act-tpr-${i}`} label="Nova prioridade do chamado *">
                  <select id={`act-tpr-${i}`} value={a.priority ?? 'alta'} onChange={(e) => updateAction(i, { priority: e.target.value })}>
                    {TASK_PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                  </select>
                </Field>
              ) : null}
              <div className="form-actions form-grid__full">
                <button type="button" className="btn btn--ghost" disabled={form.actions.length <= 1} onClick={() => setForm({ ...form, actions: form.actions.filter((_, idx) => idx !== i) })}>Remover ação</button>
              </div>
            </div>
          ))}
          <div style={{ marginTop: '0.5rem' }}>
            <button
              type="button"
              className="btn btn--ghost"
              disabled={form.actions.length >= MAX_ACTIONS}
              onClick={() => setForm({ ...form, actions: [...form.actions, { type: allowedActions[0], title: '', task_type: 'retorno', priority: 'media', due_in_hours: null }] })}
            >
              Adicionar ação
            </button>
          </div>
        </section>

        <div className="form-actions">
          <Link className="btn btn--ghost" to={editing ? `/crm/automacoes/${id}` : '/crm/automacoes'}>Cancelar</Link>
          <button type="submit" className="btn btn--primary" disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </form>
    </div>
  );
}
