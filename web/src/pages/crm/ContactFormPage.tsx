import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { ErrorMessage, EmptyState, Loading, PageHeader } from '../../components/States';
import { Field } from '../AuthPage';
import { CONTACT_SOURCES, MAX_TAGS, parseTags, validateOptionalEmail, validateOptionalPhone, validateRequired, validateTags } from '../../lib/crm/validators';
import { createContact, getContact, getDuplicateRules, updateContact, type ContactPayload } from '../../lib/crm/contacts';
import { listActiveCompanyOptions } from '../../lib/crm/companies';
import { listMemberOptions } from '../../lib/crm/users';
import type { MemberOption } from '../../lib/crm/types';

const EMPTY: ContactPayload = {
  first_name: '', last_name: '', email: '', phone: '', whatsapp: '', job_title: '', company_id: '',
  department: '', source: 'manual', owner_user_id: '', notes: '', tags: [],
};

type Errors = Partial<Record<'first_name' | 'email' | 'phone' | 'whatsapp' | 'tags' | 'company_id', string>>;

const RULE_NAMES: Record<string, string> = { email: 'e-mail', whatsapp: 'WhatsApp', phone: 'telefone' };

export function ContactFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const [form, setForm] = useState<ContactPayload>({ ...EMPTY, company_id: searchParams.get('empresa') ?? '' });
  const [tagsText, setTagsText] = useState('');
  const [companies, setCompanies] = useState<{ id: string; trade_name: string }[]>([]);
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [rules, setRules] = useState<string[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [loading, setLoading] = useState(editing);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (!supabase || !tenantId) return;
    let alive = true;
    listActiveCompanyOptions(supabase, tenantId).then((c) => alive && setCompanies(c)).catch(() => undefined);
    listMemberOptions(supabase, tenantId).then((o) => alive && setOwners(o)).catch(() => undefined);
    getDuplicateRules(supabase, tenantId).then((r) => {
      if (alive) setRules(Object.entries(r).filter(([, on]) => on).map(([k]) => RULE_NAMES[k] ?? k));
    }).catch(() => undefined);
    if (editing && id) {
      getContact(supabase, id)
        .then((c) => {
          if (!alive) return;
          if (!c) return setNotFound(true);
          setForm({
            first_name: c.first_name, last_name: c.last_name ?? '', email: c.email ?? '', phone: c.phone ?? '',
            whatsapp: c.whatsapp ?? '', job_title: c.job_title ?? '', company_id: c.company_id ?? '',
            department: c.department ?? '', source: c.source, owner_user_id: c.owner_user_id ?? '',
            notes: c.notes ?? '', tags: c.tags,
          });
          setTagsText(c.tags.join(', '));
        })
        .catch((err) => alive && setError(friendlyError(err)))
        .finally(() => alive && setLoading(false));
    }
    return () => {
      alive = false;
    };
  }, [editing, id, tenantId]);

  if (!membershipsReady) return <Loading />;
  const allowed = editing ? can('contacts', 'edit') : can('contacts', 'create');
  if (!allowed) {
    return (
      <div className="page">
        <PageHeader title={editing ? 'Editar contato' : 'Novo contato'} />
        <EmptyState title="Sem permissão">Você não pode {editing ? 'editar' : 'cadastrar'} contatos nesta conta.</EmptyState>
      </div>
    );
  }

  function set<K extends keyof ContactPayload>(key: K, value: ContactPayload[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function validate(): Errors {
    const tags = parseTags(tagsText);
    const e: Errors = {
      first_name: validateRequired('Nome', form.first_name, 1, 80) ?? undefined,
      email: validateOptionalEmail(form.email) ?? undefined,
      phone: validateOptionalPhone(form.phone) ?? undefined,
      whatsapp: validateOptionalPhone(form.whatsapp, 'WhatsApp') ?? undefined,
      tags: validateTags(tags) ?? undefined,
    };
    return Object.fromEntries(Object.entries(e).filter(([, v]) => v)) as Errors;
  }

  async function onSubmit(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    const errs = validate();
    setErrors(errs);
    if (Object.keys(errs).length || !supabase || !tenantId) return;
    const payload: ContactPayload = { ...form, tags: parseTags(tagsText) };
    setSaving(true);
    try {
      if (editing && id) {
        await updateContact(supabase, id, payload);
        navigate(`/crm/contatos/${id}`, { replace: true, state: { notice: 'Contato atualizado.' } });
      } else {
        const newId = await createContact(supabase, tenantId, payload);
        navigate(`/crm/contatos/${newId}`, { replace: true, state: { notice: 'Contato cadastrado.' } });
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <Loading label="Carregando contato…" />;
  if (notFound) {
    return (
      <div className="page">
        <EmptyState title="Contato não encontrado">Ele pode não existir nesta conta ou você não tem acesso.</EmptyState>
      </div>
    );
  }

  const tagPreview = parseTags(tagsText);

  return (
    <div className="page">
      <PageHeader
        title={editing ? 'Editar contato' : 'Novo contato'}
        description={rules.length ? `Duplicidade verificada por: ${rules.join(', ')}.` : 'Duplicidade por e-mail e WhatsApp desligada nesta conta.'}
      />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      <form className="form card form-grid" onSubmit={onSubmit} noValidate>
        <fieldset className="form-section">
          <legend>Pessoa</legend>
          <Field id="nome" label="Nome *" error={errors.first_name}>
            <input id="nome" value={form.first_name} onChange={(e) => set('first_name', e.target.value)} maxLength={80} aria-invalid={!!errors.first_name} />
          </Field>
          <Field id="sobrenome" label="Sobrenome">
            <input id="sobrenome" value={form.last_name} onChange={(e) => set('last_name', e.target.value)} maxLength={80} />
          </Field>
          <Field id="cargo" label="Cargo"><input id="cargo" value={form.job_title} onChange={(e) => set('job_title', e.target.value)} maxLength={120} /></Field>
          <Field id="depto" label="Departamento"><input id="depto" value={form.department} onChange={(e) => set('department', e.target.value)} maxLength={80} /></Field>
        </fieldset>

        <fieldset className="form-section">
          <legend>Contato</legend>
          <Field id="email-contato" label="E-mail" error={errors.email}>
            <input id="email-contato" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} aria-invalid={!!errors.email} />
          </Field>
          <Field id="tel-contato" label="Telefone" hint="Entre 8 e 15 dígitos." error={errors.phone}>
            <input id="tel-contato" inputMode="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} aria-invalid={!!errors.phone} />
          </Field>
          <Field id="whatsapp" label="WhatsApp" hint="Com DDD. Entre 8 e 15 dígitos." error={errors.whatsapp}>
            <input id="whatsapp" inputMode="tel" value={form.whatsapp} onChange={(e) => set('whatsapp', e.target.value)} aria-invalid={!!errors.whatsapp} />
          </Field>
        </fieldset>

        <fieldset className="form-section">
          <legend>Relacionamento</legend>
          <Field id="empresa-contato" label="Empresa" hint="Opcional. Só são listadas empresas ativas.">
            <select id="empresa-contato" value={form.company_id} onChange={(e) => set('company_id', e.target.value)}>
              <option value="">Sem empresa</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.trade_name}</option>)}
            </select>
          </Field>
          <Field id="origem" label="Origem">
            <select id="origem" value={form.source} onChange={(e) => set('source', e.target.value)}>
              {CONTACT_SOURCES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </Field>
          <Field id="responsavel-contato" label="Responsável interno">
            <select id="responsavel-contato" value={form.owner_user_id} onChange={(e) => set('owner_user_id', e.target.value)}>
              {!editing ? <option value="">Eu (padrão)</option> : null}
              {owners.map((o) => <option key={o.user_id} value={o.user_id}>{o.full_name || 'Membro sem nome'}</option>)}
            </select>
          </Field>
          <Field id="tags" label="Tags" hint={`Separe por vírgula. Até ${MAX_TAGS} tags.`} error={errors.tags}>
            <input id="tags" value={tagsText} onChange={(e) => setTagsText(e.target.value)} aria-invalid={!!errors.tags} />
          </Field>
          {tagPreview.length ? (
            <div className="tag-list" aria-label="Tags que serão salvas">
              {tagPreview.map((t) => <span key={t} className="tag">{t}</span>)}
            </div>
          ) : null}
          <Field id="obs-contato" label="Observações">
            <textarea id="obs-contato" rows={4} value={form.notes} onChange={(e) => set('notes', e.target.value)} maxLength={4000} />
          </Field>
        </fieldset>

        <div className="form__actions">
          <Link className="btn btn--ghost" to={editing && id ? `/crm/contatos/${id}` : '/crm/contatos'}>Cancelar</Link>
          <button className="btn btn--primary" type="submit" disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </form>
    </div>
  );
}
