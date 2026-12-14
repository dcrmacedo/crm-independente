import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { CONTACT_SORTS, normalizeTag, safeSort } from '../../lib/crm/validators';
import { listContacts, type ContactListRow } from '../../lib/crm/contacts';
import { listActiveCompanyOptions } from '../../lib/crm/companies';
import { listMemberOptions } from '../../lib/crm/users';
import type { MemberOption } from '../../lib/crm/types';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { ErrorMessage, EmptyState, Loading, PageHeader, Pagination, PAGE_SIZE } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';
import { SortControl, Toolbar } from '../../components/Toolbar';
import { CONTACT_SOURCES } from '../../lib/crm/validators';
import { SOURCE_LABELS } from '../../lib/labels';

export function ContactsListPage() {
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const debounced = useDebouncedValue(search);
  const [status, setStatus] = useState<'' | 'active' | 'inactive'>('');
  const [companyId, setCompanyId] = useState(params.get('empresa') ?? '');
  const [ownerId, setOwnerId] = useState('');
  const [source, setSource] = useState('');
  const [tagInput, setTagInput] = useState('');
  const tag = useDebouncedValue(normalizeTag(tagInput));
  const [sort, setSort] = useState('first_name');
  const [dir, setDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<ContactListRow[]>([]);
  const [total, setTotal] = useState(0);
  const [companyNames, setCompanyNames] = useState<Record<string, string>>({});
  const [companies, setCompanies] = useState<{ id: string; trade_name: string }[]>([]);
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setPage(1), [debounced, status, companyId, ownerId, source, tag, sort, dir]);

  useEffect(() => {
    if (!supabase || !tenantId) return;
    let alive = true;
    listActiveCompanyOptions(supabase, tenantId).then((c) => alive && setCompanies(c)).catch(() => undefined);
    listMemberOptions(supabase, tenantId).then((o) => alive && setOwners(o)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [tenantId]);

  useEffect(() => {
    if (!supabase || !tenantId) return;
    let alive = true;
    setLoading(true);
    setError(null);
    listContacts(supabase, {
      tenantId, search: debounced, status, companyId, ownerId, source, tag,
      sort: safeSort(sort, CONTACT_SORTS, 'first_name'), dir, page, pageSize: PAGE_SIZE,
    })
      .then(async (res) => {
        if (!alive) return;
        setRows(res.rows);
        setTotal(res.total);
        const ids = [...new Set(res.rows.map((r) => r.company_id).filter((v): v is string => !!v))];
        if (ids.length && supabase) {
          const { data } = await supabase.from('companies').select('id, trade_name').in('id', ids);
          if (alive) setCompanyNames(Object.fromEntries((data ?? []).map((c: { id: string; trade_name: string }) => [c.id, c.trade_name])));
        }
      })
      .catch((err) => alive && setError(friendlyError(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [tenantId, debounced, status, companyId, ownerId, source, tag, sort, dir, page]);

  useEffect(() => {
    if (companyId) setParams({ empresa: companyId }, { replace: true });
    else setParams({}, { replace: true });
  }, [companyId, setParams]);

  if (!membershipsReady) return <Loading />;

  return (
    <div className="page">
      <PageHeader
        title="Contatos"
        description="Pessoas relacionadas aos seus clientes. Duplicidades seguem as regras configuradas na conta."
        actions={can('contacts', 'create') ? <Link className="btn btn--primary" to="/crm/contatos/novo">Novo contato</Link> : null}
      />
      <Toolbar label="Pesquisar e filtrar contatos">
        <div className="field toolbar__search">
          <label htmlFor="busca-contatos">Pesquisar por nome, e-mail ou telefone</label>
          <input id="busca-contatos" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Ex.: Ana ou 11988887777" />
        </div>
        <div className="field">
          <label htmlFor="f-status">Situação</label>
          <select id="f-status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="">Todas</option>
            <option value="active">Ativos</option>
            <option value="inactive">Inativos</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-empresa">Empresa</label>
          <select id="f-empresa" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            <option value="">Todas</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.trade_name}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-responsavel">Responsável</label>
          <select id="f-responsavel" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
            <option value="">Todos</option>
            {owners.map((o) => <option key={o.user_id} value={o.user_id}>{o.full_name || 'Membro sem nome'}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-origem">Origem</label>
          <select id="f-origem" value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">Todas</option>
            {CONTACT_SOURCES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-tag">Tag</label>
          <input id="f-tag" value={tagInput} onChange={(e) => setTagInput(e.target.value)} placeholder="ex.: lead-quente" />
        </div>
        <SortControl sort={sort} dir={dir} options={CONTACT_SORTS} onSort={(s, d) => { setSort(s); setDir(d); }} />
      </Toolbar>

      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {loading ? <Loading label="Carregando contatos…" /> : null}

      {!loading && !error && rows.length === 0 ? (
        <EmptyState title="Nenhum contato encontrado">
          {debounced || status || companyId || ownerId || source || tag ? 'Ajuste a busca ou os filtros.' : 'Cadastre o primeiro contato.'}
        </EmptyState>
      ) : null}

      {rows.length > 0 ? (
        <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Nome</th>
                  <th scope="col">E-mail</th>
                  <th scope="col">Telefone / WhatsApp</th>
                  <th scope="col">Empresa</th>
                  <th scope="col">Origem</th>
                  <th scope="col">Situação</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td data-label="Nome"><Link to={`/crm/contatos/${c.id}`}>{[c.first_name, c.last_name].filter(Boolean).join(' ')}</Link></td>
                    <td data-label="E-mail">{c.email ?? '—'}</td>
                    <td data-label="Telefone / WhatsApp">{c.phone ?? c.whatsapp ?? '—'}</td>
                    <td data-label="Empresa">{c.company_id ? (companyNames[c.company_id] ?? 'Sem acesso') : '—'}</td>
                    <td data-label="Origem">{SOURCE_LABELS[c.source] ?? c.source}</td>
                    <td data-label="Situação"><StatusBadge status={c.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
        </>
      ) : null}
    </div>
  );
}
