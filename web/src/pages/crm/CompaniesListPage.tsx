import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { formatCnpj, COMPANY_SORTS } from '../../lib/crm/validators';
import { listCompanies, type CompanyListRow } from '../../lib/crm/companies';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { ErrorMessage, EmptyState, Loading, PageHeader, Pagination, PAGE_SIZE } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';
import { SortControl, Toolbar } from '../../components/Toolbar';
import { formatDate } from '../../lib/labels';

export function CompaniesListPage() {
  const { active, can } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const [search, setSearch] = useState('');
  const debounced = useDebouncedValue(search);
  const [status, setStatus] = useState<'' | 'active' | 'inactive'>('');
  const [sort, setSort] = useState<string>('legal_name');
  const [dir, setDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<CompanyListRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Mudança de busca ou filtro volta à primeira página.
  useEffect(() => setPage(1), [debounced, status, sort, dir]);

  useEffect(() => {
    if (!supabase || !tenantId) return;
    let alive = true;
    setLoading(true);
    setError(null);
    listCompanies(supabase, { tenantId, search: debounced, status, sort, dir, page, pageSize: PAGE_SIZE })
      .then((res) => {
        if (!alive) return;
        setRows(res.rows);
        setTotal(res.total);
      })
      .catch((err) => alive && setError(friendlyError(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [tenantId, debounced, status, sort, dir, page]);

  return (
    <div className="page">
      <PageHeader
        title="Empresas"
        description="Empresas clientes do CRM. Desativar uma empresa preserva seus contatos e histórico."
        actions={can('companies', 'create') ? <Link className="btn btn--primary" to="/crm/empresas/novo">Nova empresa</Link> : null}
      />
      <Toolbar label="Pesquisar e filtrar empresas">
        <div className="field toolbar__search">
          <label htmlFor="busca-empresas">Pesquisar por nome, CNPJ ou e-mail</label>
          <input id="busca-empresas" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Ex.: Acme ou 11.222.333/0001-81" />
        </div>
        <div className="field">
          <label htmlFor="filtro-status-empresa">Situação</label>
          <select id="filtro-status-empresa" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="">Todas</option>
            <option value="active">Ativas</option>
            <option value="inactive">Inativas</option>
          </select>
        </div>
        <SortControl sort={sort} dir={dir} options={COMPANY_SORTS} onSort={(s, d) => { setSort(s); setDir(d); }} />
      </Toolbar>

      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {loading ? <Loading label="Carregando empresas…" /> : null}

      {!loading && !error && rows.length === 0 ? (
        <EmptyState title="Nenhuma empresa encontrada">
          {debounced || status ? 'Ajuste a busca ou os filtros.' : 'Cadastre a primeira empresa cliente.'}
        </EmptyState>
      ) : null}

      {rows.length > 0 ? (
        <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Razão social</th>
                  <th scope="col">Nome fantasia</th>
                  <th scope="col">CNPJ</th>
                  <th scope="col">E-mail</th>
                  <th scope="col">Situação</th>
                  <th scope="col">Atualizada em</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td data-label="Razão social"><Link to={`/crm/empresas/${c.id}`}>{c.legal_name}</Link></td>
                    <td data-label="Nome fantasia">{c.trade_name}</td>
                    <td data-label="CNPJ">{c.cnpj ? formatCnpj(c.cnpj) : '—'}</td>
                    <td data-label="E-mail">{c.email ?? '—'}</td>
                    <td data-label="Situação"><StatusBadge status={c.status} /></td>
                    <td data-label="Atualizada em">{formatDate(c.updated_at)}</td>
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
