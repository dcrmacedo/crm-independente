import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { formatDate } from '../../lib/labels';
import { listMemberOptions } from '../../lib/crm/users';
import type { MemberOption } from '../../lib/crm/types';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState, ErrorMessage, Loading, PageHeader } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';
import {
  getTask, isOverdue, setTaskState, setTaskStatus, taskPriorityLabel, taskStateLabel, taskTypeLabel, type Task, type TaskState,
} from '../../lib/tasks/tasks';

export function TaskDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const canView = can('activities', 'view');
  const [task, setTask] = useState<Task | null>(null);
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>((location.state as { notice?: string } | null)?.notice ?? null);
  const [busy, setBusy] = useState(false);
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);

  const load = useCallback(async () => {
    if (!supabase || !tenantId) return;
    try {
      const t = await getTask(supabase, id);
      if (!t) return setNotFound(true);
      setTask(t);
      setOwners(await listMemberOptions(supabase, tenantId).catch(() => [] as MemberOption[]));
    } catch (err) {
      setError(friendlyError(err));
    }
  }, [id, tenantId]);

  useEffect(() => {
    if (!membershipsReady || !canView) return;
    setLoading(true);
    load().finally(() => setLoading(false));
  }, [membershipsReady, canView, load]);

  if (!membershipsReady) return <Loading />;
  if (!canView) {
    return (
      <div className="page">
        <PageHeader title="Tarefa" />
        <EmptyState title="Sem permissão">Você não tem acesso às tarefas desta conta.</EmptyState>
      </div>
    );
  }
  if (loading) return <Loading />;
  if (notFound || !task) {
    return (
      <div className="page">
        <PageHeader title="Tarefa" />
        <EmptyState title="Tarefa não encontrada">Ela pode não existir nesta conta ou você não tem acesso a ela.</EmptyState>
        <p><Link to="/crm/tarefas">Voltar para tarefas</Link></p>
      </div>
    );
  }

  const canEdit = can('activities', 'edit');
  const canDelete = can('activities', 'delete');
  const ownerName = task.owner_user_id ? owners.find((o) => o.user_id === task.owner_user_id)?.full_name || 'Membro' : 'Sem responsável';

  async function run(action: () => Promise<unknown>, ok: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      setNotice(ok);
      await load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <PageHeader
        title={task.title}
        description={`${taskTypeLabel(task.task_type)} · ${taskStateLabel(task.state)}`}
        actions={
          <div className="action-row">
            {canEdit && task.status === 'active' && task.state === 'pendente' ? (
              <button type="button" className="btn btn--primary" disabled={busy} onClick={() => run(() => setTaskState(supabase!, id, 'concluida' as TaskState), 'Tarefa concluída.')}>Concluir</button>
            ) : null}
            {canEdit && task.status === 'active' && task.state !== 'pendente' ? (
              <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => run(() => setTaskState(supabase!, id, 'pendente'), 'Tarefa reaberta.')}>Reabrir</button>
            ) : null}
            {canEdit && task.status === 'active' && task.state === 'pendente' ? (
              <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => run(() => setTaskState(supabase!, id, 'cancelada'), 'Tarefa cancelada.')}>Cancelar tarefa</button>
            ) : null}
            {canEdit ? <Link className="btn btn--ghost" to={`/crm/tarefas/${id}/editar`}>Editar</Link> : null}
            {canDelete && task.status === 'active' ? <button type="button" className="btn btn--danger" onClick={() => setConfirmDeactivate(true)}>Desativar</button> : null}
            {canDelete && task.status === 'inactive' ? <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => run(() => setTaskStatus(supabase!, id, 'active'), 'Tarefa reativada.')}>Reativar</button> : null}
          </div>
        }
      />
      {notice ? <p className="notice" role="status">{notice}</p> : null}
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}

      <section className="card detail-grid" aria-labelledby="dados-tarefa">
        <h2 id="dados-tarefa">Dados</h2>
        <dl>
          <dt>Situação</dt>
          <dd>
            <span className={`badge badge--${task.state === 'concluida' ? 'resolvido' : task.state === 'cancelada' ? 'fechado' : 'aberto'}`}>{taskStateLabel(task.state)}</span>{' '}
            {isOverdue(task) ? <span className="badge badge--sla">Atrasada</span> : null}
          </dd>
          <dt>Prioridade</dt><dd><span className={`badge badge--prioridade-${task.priority}`}>{taskPriorityLabel(task.priority)}</span></dd>
          <dt>Responsável</dt><dd>{ownerName}</dd>
          <dt>Prazo</dt><dd>{task.due_at ? formatDate(task.due_at) : 'Sem prazo'}</dd>
          <dt>Lembrete</dt><dd>{task.reminder_at ? formatDate(task.reminder_at) : 'Sem lembrete'}</dd>
          <dt>Duração</dt><dd>{task.duration_minutes ? `${task.duration_minutes} min` : '—'}</dd>
          <dt>Concluída em</dt><dd>{task.completed_at ? formatDate(task.completed_at) : '—'}</dd>
          <dt>Origem</dt><dd>{task.origin === 'automacao' ? 'Criada por automação' : 'Manual'}</dd>
          <dt>Cadastro</dt><dd><StatusBadge status={task.status} /></dd>
        </dl>
        {task.description ? <p className="pre-wrap">{task.description}</p> : <p className="muted">Sem descrição.</p>}
        <div className="action-row">
          {task.opportunity_id ? <Link to={`/crm/oportunidades/${task.opportunity_id}`}>Abrir oportunidade</Link> : null}
          {task.ticket_id ? <Link to={`/crm/suporte/${task.ticket_id}`}>Abrir chamado</Link> : null}
          {task.company_id ? <Link to={`/crm/empresas/${task.company_id}`}>Abrir empresa</Link> : null}
          {task.contact_id ? <Link to={`/crm/contatos/${task.contact_id}`}>Abrir contato</Link> : null}
        </div>
      </section>

      <ConfirmDialog
        open={confirmDeactivate}
        title="Desativar tarefa?"
        confirmLabel="Desativar"
        tone="danger"
        busy={busy}
        onCancel={() => setConfirmDeactivate(false)}
        onConfirm={async () => {
          setConfirmDeactivate(false);
          await run(() => setTaskStatus(supabase!, id, 'inactive'), 'Tarefa desativada.');
          navigate(`/crm/tarefas/${id}`, { replace: true });
        }}
      >
        A tarefa sai das listas padrão. O histórico é preservado.
      </ConfirmDialog>
    </div>
  );
}
