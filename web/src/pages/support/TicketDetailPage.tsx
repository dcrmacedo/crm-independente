import { useCallback, useEffect, useState, type FormEvent } from 'react';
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
  addTicketComment, categoryLabel, getTicket, isSlaBreached, listTicketComments, listTicketHistory, priorityLabel,
  setTicketState, setTicketStatus, stateLabel, TICKET_STATES, validateComment, type Ticket, type TicketComment,
  type TicketHistoryRow, type TicketState,
} from '../../lib/support/tickets';

export function TicketDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const canView = can('support', 'view');
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [comments, setComments] = useState<TicketComment[]>([]);
  const [history, setHistory] = useState<TicketHistoryRow[]>([]);
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>((location.state as { notice?: string } | null)?.notice ?? null);
  const [busy, setBusy] = useState(false);
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(true);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);

  const load = useCallback(async () => {
    if (!supabase || !tenantId) return;
    try {
      const t = await getTicket(supabase, id);
      if (!t) {
        setNotFound(true);
        return;
      }
      setTicket(t);
      const [c, h, o] = await Promise.all([
        listTicketComments(supabase, id),
        listTicketHistory(supabase, tenantId, id),
        listMemberOptions(supabase, tenantId).catch(() => [] as MemberOption[]),
      ]);
      setComments(c);
      setHistory(h);
      setOwners(o);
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
        <PageHeader title="Chamado" />
        <EmptyState title="Sem permissão">Você não tem acesso aos chamados desta conta.</EmptyState>
      </div>
    );
  }
  if (loading) return <Loading />;
  if (notFound || !ticket) {
    return (
      <div className="page">
        <PageHeader title="Chamado" />
        <EmptyState title="Chamado não encontrado">Ele pode não existir nesta conta ou você não tem acesso a ele.</EmptyState>
        <p><Link to="/crm/suporte">Voltar para suporte</Link></p>
      </div>
    );
  }

  const canEdit = can('support', 'edit');
  const canDelete = can('support', 'delete');
  const canComment = can('support', 'edit');
  const ownerName = (uid: string | null) => (uid ? (owners.find((o) => o.user_id === uid)?.full_name || 'Membro sem nome') : 'Sem responsável');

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

  async function onComment(ev: FormEvent) {
    ev.preventDefault();
    if (!supabase || !tenantId) return;
    const msg = validateComment(body);
    setCommentError(msg);
    if (msg) return;
    await run(() => addTicketComment(supabase!, tenantId, id, body, internal).then(() => setBody('')), internal ? 'Nota interna registrada.' : 'Comentário registrado.');
  }

  return (
    <div className="page">
      <PageHeader
        title={`Chamado #${ticket.number}`}
        description={ticket.subject}
        actions={
          <div className="action-row">
            {canEdit ? <Link className="btn btn--ghost" to={`/crm/suporte/${id}/editar`}>Editar</Link> : null}
            {canDelete && ticket.status === 'active' ? (
              <button type="button" className="btn btn--danger" onClick={() => setConfirmDeactivate(true)}>Desativar</button>
            ) : null}
            {canDelete && ticket.status === 'inactive' ? (
              <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => run(() => setTicketStatus(supabase!, id, 'active'), 'Chamado reativado.')}>Reativar</button>
            ) : null}
          </div>
        }
      />
      {notice ? <p className="notice" role="status">{notice}</p> : null}
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}

      <section className="card detail-grid" aria-labelledby="dados-chamado">
        <h2 id="dados-chamado">Dados</h2>
        <dl>
          <dt>Situação</dt>
          <dd>
            <span className={`badge badge--${ticket.state}`}>{stateLabel(ticket.state)}</span>{' '}
            {isSlaBreached(ticket) ? <span className="badge badge--sla">Prazo vencido</span> : null}
          </dd>
          <dt>Prioridade</dt><dd><span className={`badge badge--prioridade-${ticket.priority}`}>{priorityLabel(ticket.priority)}</span></dd>
          <dt>Categoria</dt><dd>{categoryLabel(ticket.category)}</dd>
          <dt>Responsável</dt><dd>{ownerName(ticket.owner_user_id)}</dd>
          <dt>Prazo (SLA)</dt><dd>{ticket.sla_due_at ? formatDate(ticket.sla_due_at) : 'Sem prazo'}</dd>
          <dt>Cadastro</dt><dd><StatusBadge status={ticket.status} /></dd>
          <dt>Aberto em</dt><dd>{formatDate(ticket.created_at)}</dd>
          <dt>Resolvido em</dt><dd>{ticket.resolved_at ? formatDate(ticket.resolved_at) : '—'}</dd>
          <dt>Fechado em</dt><dd>{ticket.closed_at ? formatDate(ticket.closed_at) : '—'}</dd>
        </dl>
        {ticket.description ? <p className="pre-wrap">{ticket.description}</p> : <p className="muted">Sem descrição.</p>}
      </section>

      {canEdit && ticket.status === 'active' ? (
        <section className="card" aria-labelledby="acoes-chamado">
          <h2 id="acoes-chamado">Situação e responsável</h2>
          <div className="action-row">
            <label htmlFor="nova-situacao">Alterar situação</label>
            <select id="nova-situacao" value={ticket.state} disabled={busy} onChange={(e) => run(() => setTicketState(supabase!, id, e.target.value as TicketState), 'Situação alterada.')}>
              {TICKET_STATES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            <label htmlFor="novo-responsavel">Responsável</label>
            <select
              id="novo-responsavel"
              value={ticket.owner_user_id ?? ''}
              disabled={busy}
              onChange={(e) => run(async () => {
                if (!supabase) return;
                const { error: upErr } = await supabase.from('tickets').update({ owner_user_id: e.target.value || null }).eq('id', id);
                if (upErr) throw upErr;
              }, 'Responsável alterado.')}
            >
              <option value="">Sem responsável</option>
              {owners.map((o) => <option key={o.user_id} value={o.user_id}>{o.full_name || 'Membro sem nome'}</option>)}
            </select>
          </div>
        </section>
      ) : null}

      <section className="card" aria-labelledby="comentarios-chamado">
        <h2 id="comentarios-chamado">Comentários e notas</h2>
        {comments.length === 0 ? <p className="muted">Nenhum comentário ainda.</p> : null}
        <ul className="stack-list">
          {comments.map((c) => (
            <li key={c.id} className={`comment${c.internal ? ' comment--internal' : ''}`}>
              <div className="muted">{c.internal ? 'Nota interna' : 'Comentário'} · {formatDate(c.created_at)}</div>
              <div className="pre-wrap">{c.body}</div>
            </li>
          ))}
        </ul>
        {canComment && ticket.status === 'active' ? (
          <form onSubmit={onComment} noValidate className="form-stack">
            <label htmlFor="novo-comentario">Novo comentário</label>
            <textarea id="novo-comentario" rows={3} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} aria-invalid={commentError ? true : undefined} aria-describedby={commentError ? 'erro-comentario' : undefined} />
            {commentError ? <span id="erro-comentario" className="field-error">{commentError}</span> : null}
            <label className="checkbox">
              <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Nota interna (visível só para a equipe)
            </label>
            <button type="submit" className="btn btn--primary" disabled={busy}>Adicionar</button>
          </form>
        ) : null}
      </section>

      <section className="card" aria-labelledby="historico-chamado">
        <h2 id="historico-chamado">Histórico de alterações</h2>
        {history.length === 0 ? <p className="muted">Sem alterações de situação, prioridade ou responsável.</p> : (
          <ol className="stack-list">
            {history.map((h) => (
              <li key={h.id}>
                <span className="muted">{formatDate(h.changed_at)}</span> ·{' '}
                {h.from_state !== h.to_state ? <>Situação: {stateLabel(h.from_state ?? 'aberto')} → {stateLabel(h.to_state)}. </> : null}
                {h.from_priority !== h.to_priority ? <>Prioridade: {priorityLabel(h.from_priority ?? h.to_priority)} → {priorityLabel(h.to_priority)}. </> : null}
                {h.from_owner !== h.to_owner ? <>Responsável alterado.</> : null}
              </li>
            ))}
          </ol>
        )}
      </section>

      <ConfirmDialog
        open={confirmDeactivate}
        title="Desativar chamado?"
        confirmLabel="Desativar"
        tone="danger"
        busy={busy}
        onCancel={() => setConfirmDeactivate(false)}
        onConfirm={async () => {
          setConfirmDeactivate(false);
          await run(() => setTicketStatus(supabase!, id, 'inactive'), 'Chamado desativado. O histórico foi preservado.');
          navigate(`/crm/suporte/${id}`, { replace: true });
        }}
      >
        O chamado sai das listas padrão, mas o histórico e os comentários são preservados.
      </ConfirmDialog>
    </div>
  );
}
