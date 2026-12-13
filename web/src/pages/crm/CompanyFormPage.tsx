import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { ErrorMessage, Loading, PageHeader, EmptyState } from '../../components/States';
import { Field } from '../AuthPage';
import {
  validateCnpj, validateOptionalCep, validateOptionalEmail, validateOptionalPhone,
  validateOptionalUf, validateOptionalWebsite, validateRequired,
} from '../../lib/crm/validators';
import { createCompany, getCompany, updateCompany, type CompanyPayload } from '../../lib/crm/companies';
import { listMemberOptions } from '../../lib/crm/users';
import type { MemberOption } from '../../lib/crm/types';

const EMPTY: CompanyPayload = {
  legal_name: '', trade_name: '', cnpj: '', state_registration: '', email: '', phone: '', website: '',
  address_street: '', address_number: '', address_complement: '', address_district: '', address_city: '',
  address_state: '', address_zip: '', notes: '', owner_user_id: '',
};

type Errors = Partial<Record<keyof CompanyPayload, string>>;

export function CompanyFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const [form, setForm] = useState<CompanyPayload>(EMPTY);
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [loading, setLoading] = useState(editing);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (!supabase || !tenantId) return;
    let alive = true;
    listMemberOptions(supabase, tenantId).then((o) => alive && setOwners(o)).catch(() => undefined);
    if (editing && id) {
      setLoading(true);
      getCompany(supabase, id)
        .then((c) => {
          if (!alive) return;
          if (!c) return setNotFound(true);
          setForm({
            legal_name: c.legal_name, trade_name: c.trade_name, cnpj: c.cnpj ?? '',
            state_registration: c.state_registration ?? '', email: c.email ?? '', phone: c.phone ?? '',
            website: c.website ?? '', address_street: c.address_street ?? '', address_number: c.address_number ?? '',
            address_complement: c.address_complement ?? '', address_district: c.address_district ?? '',
            address_city: c.address_city ?? '', address_state: c.address_state ?? '', address_zip: c.address_zip ?? '',
            notes: c.notes ?? '', owner_user_id: c.owner_user_id ?? '',
          });
        })
        .catch((err) => alive && setError(friendlyError(err)))
        .finally(() => alive && setLoading(false));
    }
    return () => {
      alive = false;
    };
  }, [editing, id, tenantId]);

  if (!membershipsReady) return <Loading />;
  const allowed = editing ? can('companies', 'edit') : can('companies', 'create');
  if (!allowed) {
    return (
      <div className="page">
        <PageHeader title={editing ? 'Editar empresa' : 'Nova empresa'} />
        <EmptyState title="Sem permissão">Você não pode {editing ? 'editar' : 'cadastrar'} empresas nesta conta.</EmptyState>
      </div>
    );
  }

  function set<K extends keyof CompanyPayload>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function validate(): Errors {
    const e: Errors = {
      legal_name: validateRequired('Razão social', form.legal_name, 2, 160) ?? undefined,
      trade_name: validateRequired('Nome fantasia', form.trade_name, 2, 120) ?? undefined,
      cnpj: validateCnpj(form.cnpj) ?? undefined,
      email: validateOptionalEmail(form.email) ?? undefined,
      phone: validateOptionalPhone(form.phone) ?? undefined,
      website: validateOptionalWebsite(form.website) ?? undefined,
      address_state: validateOptionalUf(form.address_state) ?? undefined,
      address_zip: validateOptionalCep(form.address_zip) ?? undefined,
    };
    return Object.fromEntries(Object.entries(e).filter(([, v]) => v)) as Errors;
  }

  async function onSubmit(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    const errs = validate();
    setErrors(errs);
    if (Object.keys(errs).length || !supabase || !tenantId) return;
    setSaving(true);
    try {
      if (editing && id) {
        await updateCompany(supabase, id, form);
        navigate(`/crm/empresas/${id}`, { replace: true, state: { notice: 'Empresa atualizada.' } });
      } else {
        const newId = await createCompany(supabase, tenantId, form);
        navigate(`/crm/empresas/${newId}`, { replace: true, state: { notice: 'Empresa cadastrada.' } });
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <Loading label="Carregando empresa…" />;
  if (notFound) {
    return (
      <div className="page">
        <EmptyState title="Empresa não encontrada">Ela pode não existir nesta conta ou você não tem acesso.</EmptyState>
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader title={editing ? 'Editar empresa' : 'Nova empresa'} description="Campos marcados com * são obrigatórios." />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      <form className="form card form-grid" onSubmit={onSubmit} noValidate>
        <fieldset className="form-section">
          <legend>Identificação</legend>
          <Field id="razao" label="Razão social *" error={errors.legal_name}>
            <input id="razao" value={form.legal_name} onChange={(e) => set('legal_name', e.target.value)} maxLength={160} aria-invalid={!!errors.legal_name} />
          </Field>
          <Field id="fantasia" label="Nome fantasia *" error={errors.trade_name}>
            <input id="fantasia" value={form.trade_name} onChange={(e) => set('trade_name', e.target.value)} maxLength={120} aria-invalid={!!errors.trade_name} />
          </Field>
          <Field id="cnpj" label="CNPJ" hint="Opcional. Único nesta conta." error={errors.cnpj}>
            <input id="cnpj" inputMode="numeric" value={form.cnpj} onChange={(e) => set('cnpj', e.target.value)} placeholder="00.000.000/0000-00" aria-invalid={!!errors.cnpj} />
          </Field>
          <Field id="ie" label="Inscrição estadual" hint="Opcional.">
            <input id="ie" value={form.state_registration} onChange={(e) => set('state_registration', e.target.value)} maxLength={20} />
          </Field>
        </fieldset>

        <fieldset className="form-section">
          <legend>Contato</legend>
          <Field id="email" label="E-mail" error={errors.email}>
            <input id="email" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} autoComplete="off" aria-invalid={!!errors.email} />
          </Field>
          <Field id="telefone" label="Telefone" hint="Entre 8 e 15 dígitos." error={errors.phone}>
            <input id="telefone" inputMode="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} aria-invalid={!!errors.phone} />
          </Field>
          <Field id="site" label="Site" error={errors.website}>
            <input id="site" value={form.website} onChange={(e) => set('website', e.target.value)} placeholder="https://" aria-invalid={!!errors.website} />
          </Field>
        </fieldset>

        <fieldset className="form-section">
          <legend>Endereço</legend>
          <Field id="rua" label="Logradouro"><input id="rua" value={form.address_street} onChange={(e) => set('address_street', e.target.value)} maxLength={160} /></Field>
          <Field id="numero" label="Número"><input id="numero" value={form.address_number} onChange={(e) => set('address_number', e.target.value)} maxLength={20} /></Field>
          <Field id="complemento" label="Complemento"><input id="complemento" value={form.address_complement} onChange={(e) => set('address_complement', e.target.value)} maxLength={80} /></Field>
          <Field id="bairro" label="Bairro"><input id="bairro" value={form.address_district} onChange={(e) => set('address_district', e.target.value)} maxLength={80} /></Field>
          <Field id="cidade" label="Cidade"><input id="cidade" value={form.address_city} onChange={(e) => set('address_city', e.target.value)} maxLength={80} /></Field>
          <Field id="uf" label="UF" error={errors.address_state}>
            <input id="uf" value={form.address_state} onChange={(e) => set('address_state', e.target.value.toUpperCase())} maxLength={2} aria-invalid={!!errors.address_state} />
          </Field>
          <Field id="cep" label="CEP" error={errors.address_zip}>
            <input id="cep" inputMode="numeric" value={form.address_zip} onChange={(e) => set('address_zip', e.target.value)} placeholder="00000-000" aria-invalid={!!errors.address_zip} />
          </Field>
        </fieldset>

        <fieldset className="form-section">
          <legend>Responsável e observações</legend>
          <Field id="responsavel" label="Responsável interno">
            <select id="responsavel" value={form.owner_user_id} onChange={(e) => set('owner_user_id', e.target.value)}>
              {!editing ? <option value="">Eu (padrão)</option> : null}
              {owners.map((o) => <option key={o.user_id} value={o.user_id}>{o.full_name || 'Membro sem nome'}</option>)}
            </select>
          </Field>
          <Field id="obs" label="Observações">
            <textarea id="obs" rows={4} value={form.notes} onChange={(e) => set('notes', e.target.value)} maxLength={4000} />
          </Field>
        </fieldset>

        <div className="form__actions">
          <Link className="btn btn--ghost" to={editing && id ? `/crm/empresas/${id}` : '/crm/empresas'}>Cancelar</Link>
          <button className="btn btn--primary" type="submit" disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </form>
    </div>
  );
}
