import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { formatDate } from '../../lib/labels';
import { listMemberOptions } from '../../lib/crm/users';
import type { MemberOption } from '../../lib/crm/types';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { EmptyState, ErrorMessage, Loading, PageHeader, Pagination, PAGE_SIZE } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';
import { SortControl, Toolbar } from '../../components/Toolbar';
import {
  isOverdue, listTasks, TASK_PRIORITIES, TASK_SORTS, TASK_TYPES, TASK_VIEWS, taskPriorityLabel, taskStateLabel,
  taskTypeLabel, type Task, type TaskSort, type TaskView,
} from '../../lib/tasks/tasks';

function relation(t: Task): string {
  if (t.opportunity_id) return 'Oportunidade';
  if (t.ticket_id) return 'Chamado';
  if (t.company_id) return 'Empresa';
  if (t.contact_id) return 'Contato';
  return '—';
}

export function TasksListPage() {
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const canView = can('activities', 'view');
  const [search, setSearch] = useState('');
  const debounced = useDebouncedValue(search);
  const [view, setView] = useState<TaskView>('abertas');
  const [priority, setPriority] = useState('');
  const [taskType, setTaskType] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [status, setStatus] = useState<'' | 'active' | 'inactive'>('');
  const [sort, setSort] = useState<TaskSort>('due_at');
  const [dir, setDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Task[]>([]);
  const [total, setTotal] = useState(0);
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setPage(1), [debounced, view, priority, taskType, ownerId, status, sort, dir]);

  useEffect(() => {
    if (!supabase || !tenantId || !canView) return;
    listMemberOptions(supabase, tenantId).then(setOwners).catch(() => undefined);
  }, [tenantId, canView]);

  useEffect(() => {
    if (!supabase || !tenantId || !canView) return;
    let alive = true;
    setLoading(true);
    setError(null);
    listTasks(supabase, { tenantId, search: debounced, view, priority, taskType, ownerId, status, sort, dir, page, pageSize: PAGE_SIZE })
      .then((res) => alive && (setRows(res.rows), setTotal(res.total)))
      .catch((err) => alive && setError(friendlyError(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [tenantId, canView, debounced, view, priority, taskType, ownerId, status, sort, dir, page]);

  if (!membershipsReady) return <Loading />;
  if (!canView) {
    return (
      <div className="page">
        <PageHeader title="Tarefas" />
        <EmptyState title="Sem permissão">Você não tem acesso às tarefas desta conta.</EmptyState>
      </div>
    );
  }

  const now = new Date();
  const anyFilter = debounced || priority || taskType || ownerId || status;

  return (
    <div className="page">
      <PageHeader
        title="Tarefas"
        description="Compromissos e retornos com prazo, responsável e lembrete."
        actions={can('activities', 'create') ? <Link className="btn btn--primary" to="/crm/tarefas/novo">Nova tarefa</Link> : null}
      />
      <div className="action-row" role="group" aria-label="Visões de tarefas">
        {(Object.keys(TASK_VIEWS) as TaskView[]).map((v) => (
          <button key={v} type="button" className={`btn ${view === v ? 'btn--primary' : 'btn--ghost'}`} aria-pressed={view === v} onClick={() => setView(v)}>
            {TASK_VIEWS[v]}
          </button>
        ))}
      </div>
      <Toolbar label="Pesquisar e filtrar tarefas">
        <div className="field toolbar__search">
          <label htmlFor="busca-tarefas">Pesquisar por título</label>
          <input id="busca-tarefas" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Ex.: proposta" />
        </div>
        <div className="field">
          <label htmlFor="f-prioridade-t">Prioridade</label>
          <select id="f-prioridade-t" value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="">Todas</option>
            {TASK_PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-tipo-t">Tipo</label>
          <select id="f-tipo-t" value={taskType} onChange={(e) => setTaskType(e.target.value)}>
            <option value="">Todos</option>
            {TASK_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-responsavel-t">Responsável</label>
          <select id="f-responsavel-t" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
            <option value="">Todos</option>
            {owners.map((o) => <option key={o.user_id} value={o.user_id}>{o.full_name || 'Membro sem nome'}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-ativo-t">Cadastro</label>
          <select id="f-ativo-t" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="">Todos</option>
            <option value="active">Ativas</option>
            <option value="inactive">Desativadas</option>
          </select>
        </div>
        <SortControl sort={sort} dir={dir} options={TASK_SORTS} onSort={(s, d) => { setSort(s as TaskSort); setDir(d); }} />
      </Toolbar>

      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {loading ? <Loading label="Carregando tarefas…" /> : null}
      {!loading && !error && rows.length === 0 ? (
        <EmptyState title="Nenhuma tarefa encontrada">
          {anyFilter ? 'Ajuste a busca ou os filtros.' : view === 'atrasadas' ? 'Nenhuma tarefa atrasada. Bom sinal.' : 'Crie uma tarefa para o próximo passo com o cliente.'}
        </EmptyState>
      ) : null}

      {rows.length > 0 ? (
        <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Tarefa</th>
                  <th scope="col">Tipo</th>
                  <th scope="col">Prioridade</th>
                  <th scope="col">Situação</th>
                  <th scope="col">Prazo</th>
                  <th scope="col">Vínculo</th>
                  <th scope="col">Responsável</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id}>
                    <td data-label="Tarefa">
                      <Link to={`/crm/tarefas/${t.id}`}>{t.title}</Link>
                      {t.origin === 'automacao' ? <div className="muted">Criada por automação</div> : null}
                      {t.status === 'inactive' ? <> <StatusBadge status="inactive" /></> : null}
                    </td>
                    <td data-label="Tipo">{taskTypeLabel(t.task_type)}</td>
                    <td data-label="Prioridade"><span className={`badge badge--prioridade-${t.priority}`}>{taskPriorityLabel(t.priority)}</span></td>
                    <td data-label="Situação">
                      <span className={`badge badge--${t.state === 'concluida' ? 'resolvido' : t.state === 'cancelada' ? 'fechado' : 'aberto'}`}>{taskStateLabel(t.state)}</span>
                      {isOverdue(t, now) ? <> <span className="badge badge--sla">Atrasada</span></> : null}
                    </td>
                    <td data-label="Prazo">{t.due_at ? formatDate(t.due_at) : 'Sem prazo'}</td>
                    <td data-label="Vínculo">{relation(t)}</td>
                    <td data-label="Responsável">{owners.find((o) => o.user_id === t.owner_user_id)?.full_name || (t.owner_user_id ? 'Membro' : '—')}</td>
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
