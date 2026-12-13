import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { ErrorMessage, Loading, PageHeader, EmptyState } from '../../components/States';
import { Field } from '../AuthPage';
import {
  createOpportunity, updateOpportunity, getOpportunity, listStages, listPipelines,
  listActiveContactOptions, contactLabel, OPP_SOURCES, type OppPayload, type Pipeline, type Stage,
} from '../../lib/crm/funnel';
import { listActiveCompanyOptions } from '../../lib/crm/companies';
import { listMemberOptions } from '../../lib/crm/users';
import type { MemberOption } from '../../lib/crm/types';
import { validateExpectedClose, validateProbability, validateValue } from '../../lib/crm/funnelMath';
import { useAuth } from '../../auth/AuthContext';
import { validateRequired } from '../../lib/crm/validators';

const EMPTY: OppPayload = {
  title: '', pipeline_id: '', stage_id: '', company_id: '', contact_id: '', value: '', probability: '',
  expected_close: '', owner_user_id: '', source: 'manual', notes: '',
};

type Errors = Partial<Record<keyof OppPayload, string>>;

export function OpportunityFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { active, can, membershipsReady } = useTenant();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  const tenantId = active?.tenant.id ?? null;
  const [form, setForm] = useState<OppPayload>({ ...EMPTY, company_id: params.get('empresa') ?? '', contact_id: params.get('contato') ?? '' });
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [stages, setStages] = useState<Stage[]>([]);
  const [companies, setCompanies] = useState<{ id: string; trade_name: string }[]>([]);
  const [contacts, setContacts] = useState<{ id: string; first_name: string; last_name: string | null; company_id: string | null }[]>([]);
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [locked, setLocked] = useState<{ outcome: string } | null>(null);

  const allowed = editing ? can('pipeline', 'edit') : can('pipeline', 'create');

  // Carrega listas e, na edição, a oportunidade.
  useEffect(() => {
    if (!supabase || !tenantId || !membershipsReady || !allowed) return;
    let alive = true;
    setLoading(true);
    (async () => {
      try {
        const [cs, ct, ow, pl] = await Promise.all([
          listActiveCompanyOptions(supabase!, tenantId),
          listActiveContactOptions(supabase!, tenantId),
          listMemberOptions(supabase!, tenantId).catch(() => [] as MemberOption[]),
          listPipelines(supabase!, tenantId),
        ]);
        if (!alive) return;
        setCompanies(cs); setContacts(ct); setOwners(ow);
        const activePipelines = pl.filter((p) => p.status === 'active');
        setPipelines(activePipelines);
        if (editing && id) {
          const o = await getOpportunity(supabase!, id);
          if (!alive) return;
          if (!o) return setNotFound(true);
          if (o.outcome !== 'open') setLocked({ outcome: o.outcome });
          setForm({
            title: o.title, pipeline_id: o.pipeline_id, stage_id: o.stage_id, company_id: o.company_id ?? '',
            contact_id: o.contact_id ?? '', value: String(o.value).replace('.', ','), probability: String(o.probability),
            expected_close: o.expected_close ?? '', owner_user_id: o.owner_user_id ?? '', source: o.source, notes: o.notes ?? '',
          });
          setStages(await listStages(supabase!, o.pipeline_id));
        } else {
          const def = activePipelines.find((p) => p.is_default) ?? activePipelines[0];
          if (def) {
            const st = await listStages(supabase!, def.id);
            if (!alive) return;
            setStages(st);
            const first = st.find((x) => x.status === 'active');
            setForm((f) => ({ ...f, pipeline_id: def.id, stage_id: first?.id ?? '', owner_user_id: f.owner_user_id || userId }));
          }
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

  // Ao trocar de funil (somente na criação), recarrega as etapas.
  async function changePipeline(pid: string) {
    if (!supabase) return;
    const st = await listStages(supabase, pid);
    setStages(st);
    const first = st.find((x) => x.status === 'active');
    setForm((f) => ({ ...f, pipeline_id: pid, stage_id: first?.id ?? '' }));
  }

  if (!membershipsReady) return <Loading />;
  if (!allowed) {
    return (
      <div className="page">
        <PageHeader title={editing ? 'Editar oportunidade' : 'Nova oportunidade'} />
        <EmptyState title="Sem permissão">Você não pode {editing ? 'editar' : 'cadastrar'} oportunidades nesta conta.</EmptyState>
      </div>
    );
  }
  if (loading) return <Loading />;
  if (notFound) {
    return (
      <div className="page">
        <PageHeader title="Oportunidade" />
        <EmptyState title="Oportunidade não encontrada">Ela pode não existir nesta conta ou você não tem acesso a ela.</EmptyState>
        <p><Link to="/crm/oportunidades">Voltar para oportunidades</Link></p>
      </div>
    );
  }

  function set<K extends keyof OppPayload>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function validate(): Errors {
    const e: Errors = {};
    const t = validateRequired(form.title, 'O título', 2, 160);
    if (t) e.title = t;
    if (!form.stage_id) e.stage_id = 'Escolha a etapa.';
    if (!form.pipeline_id) e.pipeline_id = 'Escolha o funil.';
    const v = validateValue(form.value);
    if (v) e.value = v;
    const p = validateProbability(form.probability);
    if (p) e.probability = p;
    const d = validateExpectedClose(form.expected_close);
    if (d) e.expected_close = d;
    if (form.notes.length > 2000) e.notes = 'Use até 2000 caracteres.';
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
        await updateOpportunity(supabase, id, form);
        navigate(`/crm/oportunidades/${id}`, { state: { notice: 'Oportunidade atualizada.' } });
      } else {
        const newId = await createOpportunity(supabase, tenantId, form);
        navigate(`/crm/oportunidades/${newId}`, { state: { notice: 'Oportunidade criada.' } });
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
      <PageHeader title={editing ? 'Editar oportunidade' : 'Nova oportunidade'} description="Campos marcados com * são obrigatórios." />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {locked ? (
        <p className="alert alert--info" role="note">
          Esta oportunidade está {locked.outcome === 'won' ? 'ganha' : 'perdida'}. Reabra-a na tela de detalhes para mudar a etapa.
        </p>
      ) : null}

      <form className="card form-grid" onSubmit={onSubmit} noValidate>
        <Field id="opp-title" label="Título *" error={errors.title}>
          <input id="opp-title" value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={160} />
        </Field>

        <Field id="opp-pipeline" label="Funil *" error={errors.pipeline_id}>
          <select
            id="opp-pipeline"
            value={form.pipeline_id}
            disabled={editing}
            onChange={(e) => void changePipeline(e.target.value)}
          >
            {pipelines.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>

        <Field id="opp-stage" label="Etapa *" error={errors.stage_id}>
          <select id="opp-stage" value={form.stage_id} onChange={(e) => set('stage_id', e.target.value)} disabled={!!locked}>
            <option value="">Escolha…</option>
            {stages.filter((s) => s.status === 'active').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>

        <Field id="opp-company" label="Empresa">
          <select id="opp-company" value={form.company_id} onChange={(e) => set('company_id', e.target.value)}>
            <option value="">Sem empresa</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.trade_name}</option>)}
          </select>
        </Field>

        <Field id="opp-contact" label="Contato">
          <select id="opp-contact" value={form.contact_id} onChange={(e) => set('contact_id', e.target.value)}>
            <option value="">Sem contato</option>
            {contactsOfCompany.map((c) => <option key={c.id} value={c.id}>{contactLabel(c)}</option>)}
          </select>
        </Field>

        <Field id="opp-value" label="Valor (R$)" error={errors.value} hint="Ex.: 1.500,00">
          <input id="opp-value" inputMode="decimal" value={form.value} onChange={(e) => set('value', e.target.value)} />
        </Field>

        <Field id="opp-prob" label="Probabilidade (%)" error={errors.probability} hint="Vazio usa a probabilidade da etapa">
          <input id="opp-prob" inputMode="numeric" value={form.probability} onChange={(e) => set('probability', e.target.value)} />
        </Field>

        <Field id="opp-close" label="Previsão de fechamento" error={errors.expected_close}>
          <input id="opp-close" type="date" value={form.expected_close} onChange={(e) => set('expected_close', e.target.value)} />
        </Field>

        <Field id="opp-owner" label="Responsável">
          <select id="opp-owner" value={form.owner_user_id} onChange={(e) => set('owner_user_id', e.target.value)}>
            <option value="">Sem responsável</option>
            {owners.map((o) => <option key={o.user_id} value={o.user_id}>{o.full_name || 'Membro sem nome'}</option>)}
          </select>
        </Field>

        <Field id="opp-source" label="Origem">
          <select id="opp-source" value={form.source} onChange={(e) => set('source', e.target.value)}>
            {OPP_SOURCES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </Field>

        <div className="form-grid__full">
          <Field id="opp-notes" label="Observações" error={errors.notes}>
            <textarea id="opp-notes" rows={4} value={form.notes} onChange={(e) => set('notes', e.target.value)} maxLength={2000} />
          </Field>
        </div>

        <div className="form-actions form-grid__full">
          <Link className="btn btn--ghost" to={editing ? `/crm/oportunidades/${id}` : '/crm/oportunidades'}>Cancelar</Link>
          <button type="submit" className="btn btn--primary" disabled={saving}>
            {saving ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </form>
    </div>
  );
}
