import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { useAuth } from '../../auth/AuthContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { formatDate } from '../../lib/labels';
import { listMemberOptions } from '../../lib/crm/users';
import { listActiveContactOptions, contactLabel } from '../../lib/crm/funnel';
import type { MemberOption } from '../../lib/crm/types';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { EmptyState, ErrorMessage, Loading, PageHeader, Pagination, PAGE_SIZE } from '../../components/States';
import { SortControl, Toolbar } from '../../components/Toolbar';
import {
  assignConversation, CONVERSATION_SORTS, type Conversation, type ConversationSort, getConsent, isWithinWindow, listAccounts,
  listConversations, listMessages, MESSAGE_MAX, newClientKey, queueMessage, recordConsent, setConversationState,
  setConversationUnread, startConversation, type ConsentSource, type ConsentStatus, type MessageRow, type WhatsappAccount,
  validateOutgoing, windowRemainingMs,
} from '../../lib/whatsapp/conversations';

const SOURCES: { value: ConsentSource; label: string }[] = [
  { value: 'formulario', label: 'Formulário' },
  { value: 'presencial', label: 'Presencial' },
  { value: 'importacao', label: 'Importação' },
  { value: 'outro', label: 'Outro' },
];

export function ConversationsPage() {
  const { active, can, membershipsReady } = useTenant();
  const { session } = useAuth();
  const tenantId = active?.tenant.id ?? null;
  const canView = can('inbox', 'view');
  const canEdit = can('inbox', 'edit');
  const canCreate = can('inbox', 'create');
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('c');

  const [state, setState] = useState<'' | 'open' | 'closed'>('open');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [ownerId, setOwnerId] = useState('');
  const [phone, setPhone] = useState('');
  const debouncedPhone = useDebouncedValue(phone);
  const [sort, setSort] = useState<ConversationSort>('last_message_at');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Conversation[]>([]);
  const [total, setTotal] = useState(0);
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => setPage(1), [state, unreadOnly, ownerId, debouncedPhone, sort, dir]);

  const reload = useCallback(async () => {
    if (!supabase || !tenantId || !canView) return;
    setLoading(true);
    try {
      const res = await listConversations(supabase, {
        tenantId, state, unreadOnly, ownerId, phoneDigits: debouncedPhone.replace(/\D/g, ''), sort, dir, page, pageSize: PAGE_SIZE,
      });
      setRows(res.rows);
      setTotal(res.total);
      setError(null);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [tenantId, canView, state, unreadOnly, ownerId, debouncedPhone, sort, dir, page]);

  useEffect(() => {
    reload();
  }, [reload]);

  useEffect(() => {
    if (!supabase || !tenantId || !canView) return;
    listMemberOptions(supabase, tenantId).then(setOwners).catch(() => undefined);
  }, [tenantId, canView]);

  if (!membershipsReady) return <Loading />;
  if (!canView) {
    return (
      <div className="page">
        <PageHeader title="Conversas" />
        <EmptyState title="Sem permissão">Você não tem acesso às conversas de WhatsApp desta conta.</EmptyState>
      </div>
    );
  }

  const selected = rows.find((r) => r.id === selectedId) ?? null;

  function select(id: string) {
    setNotice(null);
    setParams({ c: id });
  }

  return (
    <div className="page">
      <PageHeader
        title="Conversas"
        description="Atendimento por WhatsApp. Respostas só são aceitas dentro da janela de 24 horas e com consentimento registrado."
        actions={canCreate ? <NewConversation tenantId={tenantId!} onCreated={(id) => { reload(); select(id); }} /> : null}
      />
      <Toolbar label="Pesquisar e filtrar conversas">
        <div className="field toolbar__search">
          <label htmlFor="busca-telefone">Pesquisar por telefone</label>
          <input id="busca-telefone" type="search" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Ex.: 91999" />
        </div>
        <div className="field">
          <label htmlFor="f-estado-conv">Situação</label>
          <select id="f-estado-conv" value={state} onChange={(e) => setState(e.target.value as typeof state)}>
            <option value="">Todas</option>
            <option value="open">Abertas</option>
            <option value="closed">Encerradas</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-responsavel-conv">Responsável</label>
          <select id="f-responsavel-conv" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
            <option value="">Todos</option>
            {owners.map((o) => <option key={o.user_id} value={o.user_id}>{o.full_name || 'Membro sem nome'}</option>)}
          </select>
        </div>
        <label className="checkbox">
          <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} /> Só não lidas
        </label>
        <SortControl sort={sort} dir={dir} options={CONVERSATION_SORTS} onSort={(s, d) => { setSort(s as ConversationSort); setDir(d); }} />
      </Toolbar>

      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {notice ? <p className="notice" role="status">{notice}</p> : null}
      {loading ? <Loading label="Carregando conversas…" /> : null}

      <div className="inbox">
        <div>
          {!loading && rows.length === 0 && !error ? (
            <EmptyState title="Nenhuma conversa encontrada">
              {debouncedPhone || ownerId || unreadOnly ? 'Ajuste os filtros.' : 'As conversas aparecem aqui quando um contato escrever ou for iniciada uma conversa.'}
            </EmptyState>
          ) : null}
          <ul className="inbox__list" aria-label="Lista de conversas">
            {rows.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className={`inbox__item${c.id === selectedId ? ' inbox__item--active' : ''}`}
                  aria-current={c.id === selectedId ? 'true' : undefined}
                  onClick={() => select(c.id)}
                  style={{ width: '100%', textAlign: 'left' }}
                >
                  <strong>{c.phone}</strong>{' '}
                  {c.unread ? <span className="badge badge--unread">Não lida</span> : null}{' '}
                  <span className={`badge badge--${c.state}`}>{c.state === 'open' ? 'Aberta' : 'Encerrada'}</span>
                  <div className="muted">
                    {c.last_message_at ? formatDate(c.last_message_at) : 'Sem mensagens'}
                    {c.last_inbound_at && !isWithinWindow(c.last_inbound_at) ? ' · fora da janela de 24 h' : ''}
                  </div>
                </button>
              </li>
            ))}
          </ul>
          {rows.length > 0 ? <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} /> : null}
        </div>

        <div className="inbox__thread">
          {selected ? (
            <Thread
              key={selected.id}
              conversation={selected}
              canEdit={canEdit}
              userId={session?.user.id ?? null}
              owners={owners}
              onChanged={reload}
              onNotice={setNotice}
              busy={busy}
              setBusy={setBusy}
              canSupportCreate={can('support', 'create')}
            />
          ) : (
            <EmptyState title="Selecione uma conversa">Escolha uma conversa na lista para ver as mensagens.</EmptyState>
          )}
        </div>
      </div>
    </div>
  );
}

function Thread({
  conversation: c, canEdit, userId, owners, onChanged, onNotice, busy, setBusy, canSupportCreate,
}: {
  conversation: Conversation;
  canEdit: boolean;
  userId: string | null;
  owners: MemberOption[];
  onChanged: () => void;
  onNotice: (n: string | null) => void;
  busy: boolean;
  setBusy: (b: boolean) => void;
  canSupportCreate: boolean;
}) {
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [consent, setConsent] = useState<{ status: ConsentStatus; recorded_at: string } | null>(null);
  const [consentSource, setConsentSource] = useState<ConsentSource>('formulario');
  const [text, setText] = useState('');
  const [textError, setTextError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const load = useCallback(async () => {
    if (!supabase) return;
    try {
      const [m] = await Promise.all([listMessages(supabase, c.id)]);
      setMessages(m);
      if (c.contact_id) setConsent(await getConsent(supabase, c.contact_id));
      else setConsent(null);
    } catch (err) {
      setError(friendlyError(err));
    }
  }, [c.id, c.contact_id]);

  useEffect(() => {
    load();
  }, [load]);

  const withinWindow = isWithinWindow(c.last_inbound_at, new Date(now));
  const remainingMin = Math.max(0, Math.floor(windowRemainingMs(c.last_inbound_at, new Date(now)) / 60_000));
  const consented = consent?.status === 'granted';
  const canSend = canEdit && c.state === 'open' && withinWindow && consented && Boolean(c.contact_id);

  async function run(action: () => Promise<unknown>, ok: string) {
    setBusy(true);
    setError(null);
    onNotice(null);
    try {
      await action();
      onNotice(ok);
      await load();
      onChanged();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function onSend(ev: FormEvent) {
    ev.preventDefault();
    const msg = validateOutgoing(text);
    setTextError(msg);
    if (msg || !supabase) return;
    await run(async () => {
      await queueMessage(supabase!, c.id, text, newClientKey());
      setText('');
    }, 'Mensagem enfileirada para envio.');
  }

  return (
    <section className="card" aria-labelledby="titulo-conversa">
      <h2 id="titulo-conversa">Conversa com {c.phone}</h2>
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}

      <p className={`window-note ${withinWindow ? 'window-note--open' : 'window-note--closed'}`}>
        {c.last_inbound_at
          ? withinWindow
            ? `Janela de 24 horas aberta: cerca de ${remainingMin} min restantes para resposta livre.`
            : 'Fora da janela de 24 horas: só é possível enviar modelo aprovado, que ainda não está disponível nesta versão.'
          : 'Nenhuma mensagem recebida ainda: a janela de 24 horas não está aberta.'}
      </p>
      <p className="muted">
        Consentimento: {consent ? (consented ? `concedido em ${formatDate(consent.recorded_at)}` : `revogado em ${formatDate(consent.recorded_at)}`) : 'não registrado'}
      </p>

      <div className="thread" role="log" aria-label="Mensagens">
        {messages.length === 0 ? <p className="muted">Sem mensagens.</p> : null}
        {messages.map((m) => (
          <div key={m.id} className={`bubble${m.direction === 'out' ? ' bubble--out' : ''}`}>
            {m.body}
            <div className="bubble__meta">
              {m.direction === 'out' ? `Enviada · ${statusLabel(m.status)}` : 'Recebida'} · {formatDate(m.occurred_at)}
            </div>
          </div>
        ))}
      </div>

      {canEdit ? (
        <div className="action-row" style={{ marginTop: '0.75rem' }}>
          <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => run(() => setConversationUnread(supabase!, c.id, !c.unread), c.unread ? 'Marcada como lida.' : 'Marcada como não lida.')}>
            {c.unread ? 'Marcar como lida' : 'Marcar como não lida'}
          </button>
          {c.state === 'open' ? (
            <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => run(() => setConversationState(supabase!, c.id, 'closed'), 'Conversa encerrada.')}>Encerrar</button>
          ) : (
            <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => run(() => setConversationState(supabase!, c.id, 'open'), 'Conversa reaberta.')}>Reabrir</button>
          )}
          <label htmlFor="resp-conversa">Responsável</label>
          <select id="resp-conversa" value={c.owner_user_id ?? ''} disabled={busy} onChange={(e) => run(() => assignConversation(supabase!, c.id, e.target.value || null), 'Responsável atualizado.')}>
            <option value="">Sem responsável</option>
            {owners.map((o) => <option key={o.user_id} value={o.user_id}>{o.full_name || 'Membro sem nome'}{o.user_id === userId ? ' (você)' : ''}</option>)}
          </select>
        </div>
      ) : null}

      <div className="action-row" style={{ marginTop: '0.75rem' }}>
        {c.contact_id ? <Link to={`/crm/contatos/${c.contact_id}`}>Abrir contato</Link> : null}
        {c.company_id ? <Link to={`/crm/empresas/${c.company_id}`}>Abrir empresa</Link> : null}
        {c.ticket_id ? <Link to={`/crm/suporte/${c.ticket_id}`}>Abrir chamado vinculado</Link> : null}
        {c.contact_id && canSupportCreate ? (
          <Link to={`/crm/suporte/novo?contato=${c.contact_id}${c.company_id ? `&empresa=${c.company_id}` : ''}`}>Abrir chamado a partir daqui</Link>
        ) : null}
      </div>

      {c.contact_id && canEdit ? (
        <div className="action-row" style={{ marginTop: '0.75rem' }}>
          <label htmlFor="fonte-consentimento">Origem do consentimento</label>
          <select id="fonte-consentimento" value={consentSource} onChange={(e) => setConsentSource(e.target.value as ConsentSource)}>
            {SOURCES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
          <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => run(() => recordConsent(supabase!, c.contact_id!, 'granted', consentSource), 'Consentimento registrado.')}>Registrar opt-in</button>
          <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => run(() => recordConsent(supabase!, c.contact_id!, 'revoked', consentSource), 'Consentimento revogado.')}>Revogar</button>
        </div>
      ) : null}

      {canEdit ? (
        c.state === 'open' && canSend ? (
          <form onSubmit={onSend} noValidate className="form-stack" style={{ marginTop: '0.75rem' }}>
            <label htmlFor="resposta">Resposta</label>
            <textarea id="resposta" rows={3} maxLength={MESSAGE_MAX} value={text} onChange={(e) => setText(e.target.value)} aria-invalid={textError ? true : undefined} aria-describedby={textError ? 'erro-resposta' : undefined} />
            {textError ? <span id="erro-resposta" className="field-error">{textError}</span> : null}
            <button type="submit" className="btn btn--primary" disabled={busy}>Enfileirar envio</button>
          </form>
        ) : (
          <p className="muted" style={{ marginTop: '0.75rem' }}>
            {c.state !== 'open' ? 'Reabra a conversa para responder.' : !c.contact_id ? 'Sem contato vinculado: não é possível responder.' : !consented ? 'Registre o opt-in do contato para responder.' : 'Janela de 24 horas fechada: resposta livre indisponível.'}
          </p>
        )
      ) : null}
    </section>
  );
}

function statusLabel(s: MessageRow['status']) {
  return ({ received: 'recebida', queued: 'na fila', sent: 'enviada', delivered: 'entregue', read: 'lida', failed: 'falhou' } as const)[s];
}

function NewConversation({ tenantId, onCreated }: { tenantId: string; onCreated: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [accounts, setAccounts] = useState<WhatsappAccount[]>([]);
  const [contacts, setContacts] = useState<{ id: string; first_name: string; last_name: string | null; company_id: string | null }[]>([]);
  const [accountId, setAccountId] = useState('');
  const [contactId, setContactId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !supabase) return;
    listActiveContactOptions(supabase, tenantId).then(setContacts).catch(() => undefined);
    listAccounts(supabase, tenantId).then((a) => setAccounts(a.filter((x) => x.status === 'active'))).catch(() => undefined);
  }, [open, tenantId]);

  async function onStart(ev: FormEvent) {
    ev.preventDefault();
    if (!supabase || !accountId || !contactId) return setError('Escolha a conta e o contato.');
    setBusy(true);
    setError(null);
    try {
      const id = await startConversation(supabase, accountId, contactId);
      setOpen(false);
      onCreated(id);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  if (!open) return <button type="button" className="btn btn--primary" onClick={() => setOpen(true)}>Iniciar conversa</button>;
  return (
    <form className="card form-stack" onSubmit={onStart} noValidate>
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      <label htmlFor="nc-conta">Conta de WhatsApp</label>
      <select id="nc-conta" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
        <option value="">Escolha…</option>
        {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
      </select>
      <label htmlFor="nc-contato">Contato (precisa de WhatsApp válido)</label>
      <select id="nc-contato" value={contactId} onChange={(e) => setContactId(e.target.value)}>
        <option value="">Escolha…</option>
        {contacts.map((c) => <option key={c.id} value={c.id}>{contactLabel(c)}</option>)}
      </select>
      <div className="action-row">
        <button type="button" className="btn btn--ghost" onClick={() => setOpen(false)}>Cancelar</button>
        <button type="submit" className="btn btn--primary" disabled={busy}>Iniciar</button>
      </div>
    </form>
  );
}
