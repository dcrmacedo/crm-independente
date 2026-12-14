import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { listActiveCompanyOptions } from '../../lib/crm/companies';
import { listMemberOptions } from '../../lib/crm/users';
import type { MemberOption } from '../../lib/crm/types';
import { formatDate } from '../../lib/labels';
import {
  categoryLabel, isSlaBreached, listTickets, priorityLabel, stateLabel, TICKET_CATEGORIES, TICKET_PRIORITIES,
  TICKET_SORTS, TICKET_STATES, type Ticket, type TicketSort,
} from '../../lib/support/tickets';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { EmptyState, ErrorMessage, Loading, PageHeader, Pagination, PAGE_SIZE } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';
import { SortControl, Toolbar } from '../../components/Toolbar';

export function TicketsListPage() {
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const canView = can('support', 'view');
  const [search, setSearch] = useState('');
  const debounced = useDebouncedValue(search);
  const [state, setState] = useState('');
  const [priority, setPriority] = useState('');
  const [category, setCategory] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [status, setStatus] = useState<'' | 'active' | 'inactive'>('');
  const [sort, setSort] = useState<TicketSort>('updated_at');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Ticket[]>([]);
  const [total, setTotal] = useState(0);
  const [companies, setCompanies] = useState<{ id: string; trade_name: string }[]>([]);
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [companyNames, setCompanyNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setPage(1), [debounced, state, priority, category, ownerId, companyId, status, sort, dir]);

  useEffect(() => {
    if (!supabase || !tenantId || !canView) return;
    listActiveCompanyOptions(supabase, tenantId).then(setCompanies).catch(() => undefined);
    listMemberOptions(supabase, tenantId).then(setOwners).catch(() => undefined);
  }, [tenantId, canView]);

  useEffect(() => {
    if (!supabase || !tenantId || !canView) return;
    let alive = true;
    setLoading(true);
    setError(null);
    listTickets(supabase, { tenantId, search: debounced, state, priority, category, ownerId, companyId, status, sort, dir, page, pageSize: PAGE_SIZE })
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
  }, [tenantId, canView, debounced, state, priority, category, ownerId, companyId, status, sort, dir, page]);

  if (!membershipsReady) return <Loading />;
  if (!canView) {
    return (
      <div className="page">
        <PageHeader title="Suporte" />
        <EmptyState title="Sem permissão">Você não tem acesso aos chamados desta conta.</EmptyState>
      </div>
    );
  }

  const now = new Date();
  const anyFilter = debounced || state || priority || category || ownerId || companyId || status;

  return (
    <div className="page">
      <PageHeader
        title="Suporte"
        description="Chamados de clientes, com responsável, prioridade, situação e histórico."
        actions={can('support', 'create') ? <Link className="btn btn--primary" to="/crm/suporte/novo">Novo chamado</Link> : null}
      />
      <Toolbar label="Pesquisar e filtrar chamados">
        <div className="field toolbar__search">
          <label htmlFor="busca-chamados">Pesquisar por assunto ou número</label>
          <input id="busca-chamados" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Ex.: relatório ou 12" />
        </div>
        <div className="field">
          <label htmlFor="f-situacao-ch">Situação</label>
          <select id="f-situacao-ch" value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">Todas</option>
            {TICKET_STATES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-prioridade-ch">Prioridade</label>
          <select id="f-prioridade-ch" value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="">Todas</option>
            {TICKET_PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-categoria-ch">Categoria</label>
          <select id="f-categoria-ch" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Todas</option>
            {TICKET_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-responsavel-ch">Responsável</label>
          <select id="f-responsavel-ch" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
            <option value="">Todos</option>
            {owners.map((o) => <option key={o.user_id} value={o.user_id}>{o.full_name || 'Membro sem nome'}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-empresa-ch">Empresa</label>
          <select id="f-empresa-ch" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            <option value="">Todas</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.trade_name}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-ativo-ch">Cadastro</label>
          <select id="f-ativo-ch" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="">Todos</option>
            <option value="active">Ativos</option>
            <option value="inactive">Desativados</option>
          </select>
        </div>
        <SortControl sort={sort} dir={dir} options={TICKET_SORTS} onSort={(s, d) => { setSort(s as TicketSort); setDir(d); }} />
      </Toolbar>

      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {loading ? <Loading label="Carregando chamados…" /> : null}
      {!loading && !error && rows.length === 0 ? (
        <EmptyState title="Nenhum chamado encontrado">
          {anyFilter ? 'Ajuste a busca ou os filtros.' : 'Quando um cliente pedir ajuda, registre o chamado aqui.'}
        </EmptyState>
      ) : null}

      {rows.length > 0 ? (
        <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Nº</th>
                  <th scope="col">Assunto</th>
                  <th scope="col">Empresa</th>
                  <th scope="col">Prioridade</th>
                  <th scope="col">Situação</th>
                  <th scope="col">Prazo</th>
                  <th scope="col">Atualizado</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id}>
                    <td data-label="Nº">#{t.number}</td>
                    <td data-label="Assunto">
                      <Link to={`/crm/suporte/${t.id}`}>{t.subject}</Link>
                      <div className="muted">{categoryLabel(t.category)}</div>
                      {t.status === 'inactive' ? <> <StatusBadge status="inactive" /></> : null}
                    </td>
                    <td data-label="Empresa">{t.company_id ? (companyNames[t.company_id] ?? 'Sem acesso') : '—'}</td>
                    <td data-label="Prioridade"><span className={`badge badge--prioridade-${t.priority}`}>{priorityLabel(t.priority)}</span></td>
                    <td data-label="Situação">
                      <span className={`badge badge--${t.state}`}>{stateLabel(t.state)}</span>
                      {isSlaBreached(t, now) ? <> <span className="badge badge--sla">Prazo vencido</span></> : null}
                    </td>
                    <td data-label="Prazo">{t.sla_due_at ? formatDate(t.sla_due_at) : '—'}</td>
                    <td data-label="Atualizado">{formatDate(t.updated_at)}</td>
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
