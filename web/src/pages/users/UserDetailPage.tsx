import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import {
  listMembersDetail, listRoles, listTeams, listUserTeamIds, removeMembership,
  setUserTeam, updateMembership,
} from '../../lib/crm/users';
import { listEntityHistory, actionLabel, fieldsLabel } from '../../lib/crm/audit';
import type { AuditEntry, MemberDetail } from '../../lib/crm/types';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState, ErrorMessage, Loading, PageHeader, SuccessMessage } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';
import { formatDate } from '../../lib/labels';
import { ROLE_LABEL_FALLBACK } from '../../lib/roles';

type Pending = null | { kind: 'suspend' | 'activate' | 'remove' };

export function UserDetailPage() {
  const { userId = '' } = useParams();
  const { session } = useAuth();
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const isSelf = session?.user.id === userId;
  const canEdit = can('administration', 'edit') && !isSelf;
  const canView = can('administration', 'view');
  const [member, setMember] = useState<MemberDetail | null | undefined>(undefined);
  const [roles, setRoles] = useState<Record<string, string>>(ROLE_LABEL_FALLBACK);
  const [teams, setTeams] = useState<{ id: string; name: string }[]>([]);
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [roleDraft, setRoleDraft] = useState('');
  const [history, setHistory] = useState<AuditEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);

  const load = useCallback(async (_quiet = true) => {
    if (!supabase || !tenantId || !canView) return;
    setError(null);
    try {
      const [all, r, t, ut, h] = await Promise.all([
        listMembersDetail(supabase, tenantId),
        listRoles(supabase),
        listTeams(supabase, tenantId),
        listUserTeamIds(supabase, tenantId, userId),
        listEntityHistory(supabase, tenantId, 'memberships', userId),
      ]);
      const found = all.find((m) => m.user_id === userId) ?? null;
      setMember(found);
      setRoleDraft(found?.role_key ?? '');
      setRoles(Object.fromEntries([...r.map((x) => [x.key, x.name] as const), ...Object.entries(ROLE_LABEL_FALLBACK)]));
      setTeams(t);
      setTeamIds(ut);
      setHistory(h);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoaded(true);
    }
  }, [tenantId, userId, canView]);

  useEffect(() => {
    if (membershipsReady) void load();
  }, [load, membershipsReady]);

  if (!membershipsReady) return <Loading label="Carregando usuário…" />;
  if (!canView) {
    return (
      <div className="page">
        <PageHeader title="Usuário" />
        <EmptyState title="Sem permissão">Somente administradores da conta visualizam dados de outros usuários.</EmptyState>
      </div>
    );
  }
  if (!loaded) return <Loading label="Carregando usuário…" />;
  if (!member) {
    return (
      <div className="page">
        <EmptyState title="Usuário não encontrado">Ele não tem vínculo com esta conta.</EmptyState>
        <p><Link to="/usuarios">Voltar para usuários</Link></p>
      </div>
    );
  }

  async function run(fn: () => Promise<void>, ok: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(ok);
      await load();
    } catch (err) {
      setError(friendlyError(err));
      // Falhou: ressincroniza a tela com o banco.
      await load(true);
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  const tenantIdSafe = tenantId as string;

  function toggleTeam(teamId: string) {
    const member = !teamIds.includes(teamId);
    // Atualização otimista (igual ao painel de equipes); run() ressincroniza em caso de erro.
    setTeamIds((prev) => (member ? [...prev, teamId] : prev.filter((id) => id !== teamId)));
    void run(
      async () => {
        await setUserTeam(supabase!, tenantIdSafe, userId, teamId, member);
      },
      member ? 'Usuário incluído na equipe.' : 'Usuário removido da equipe.',
    );
  }

  const isSuspended = member!.status !== 'active';

  return (
    <div className="page">
      <PageHeader
        title={member.full_name || 'Usuário sem nome'}
        description={member.email}
        actions={<Link className="btn btn--ghost" to="/usuarios">Voltar</Link>}
      />
      {notice ? <SuccessMessage>{notice}</SuccessMessage> : null}
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {isSelf ? (
        <p className="muted">Você não pode alterar as próprias permissões nem remover o próprio vínculo. Para editar seu nome, use Meu perfil.</p>
      ) : null}

      <section className="card" aria-labelledby="dados-usuario">
        <h2 id="dados-usuario">Acesso nesta conta</h2>
        <dl className="detail-list">
          <dt>Situação</dt><dd><StatusBadge status={member.status} /></dd>
          <dt>Entrada na conta</dt><dd>{formatDate(member.joined_at)}</dd>
          <dt>Último acesso</dt><dd>{member.last_sign_in_at ? formatDate(member.last_sign_in_at) : 'Nunca'}</dd>
          <dt>Equipes</dt><dd>{member.team_names.length ? member.team_names.join(', ') : '—'}</dd>
        </dl>

        {canEdit ? (
          <div className="form form--inline">
            <div className="field">
              <label htmlFor="papel-usuario">Papel</label>
              <select id="papel-usuario" value={roleDraft} onChange={(e) => setRoleDraft(e.target.value)}>
                {Object.entries(roles).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy || roleDraft === member.role_key}
              onClick={() => run(() => updateMembership(supabase!, tenantIdSafe, userId, { role_key: roleDraft }), 'Papel atualizado.')}
            >
              Salvar papel
            </button>
          </div>
        ) : (
          <p className="muted">Papel: {roles[member.role_key] ?? member.role_key}</p>
        )}

        {canEdit ? (
          <div className="form__actions">
            <button
              type="button"
              className={`btn ${isSuspended ? 'btn--primary' : 'btn--ghost'}`}
              onClick={() => setPending({ kind: isSuspended ? 'activate' : 'suspend' })}
            >
              {isSuspended ? 'Reativar acesso' : 'Suspender acesso'}
            </button>
            <button type="button" className="btn btn--danger" onClick={() => setPending({ kind: 'remove' })}>
              Remover da conta
            </button>
          </div>
        ) : null}
      </section>

      <section className="card" aria-labelledby="equipes-usuario">
        <h2 id="equipes-usuario">Equipes</h2>
        {teams.length === 0 ? (
          <p className="muted">Nenhuma equipe cadastrada nesta conta.</p>
        ) : (
          <ul className="list">
            {teams.map((t) => (
              <li key={t.id} className="list__item">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={teamIds.includes(t.id)}
                    disabled={!canEdit || busy}
                    onChange={() => toggleTeam(t.id)}
                  />
                  {t.name}
                </label>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card" aria-labelledby="historico-usuario">
        <h2 id="historico-usuario">Histórico</h2>
        {history.length === 0 ? (
          <p className="muted">Nenhum evento de vínculo registrado.</p>
        ) : (
          <ol className="timeline">
            {history.map((h) => (
              <li key={h.id}>
                <strong>{actionLabel(h.action)}</strong>
                {fieldsLabel(h) ? <span className="muted"> · campos: {fieldsLabel(h)}</span> : null}
                <div className="muted small">{formatDate(h.created_at)}</div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <ConfirmDialog
        open={pending !== null}
        title={pending?.kind === 'remove' ? 'Remover usuário desta conta?' : pending?.kind === 'activate' ? 'Reativar acesso?' : 'Suspender acesso?'}
        confirmLabel={pending?.kind === 'remove' ? 'Remover vínculo' : pending?.kind === 'activate' ? 'Reativar' : 'Suspender'}
        tone="danger"
        busy={busy}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (pending?.kind === 'remove') {
            void run(() => removeMembership(supabase!, tenantIdSafe, userId), 'Vínculo removido. A identidade do usuário foi preservada.');
          } else {
            const status = pending?.kind === 'activate' ? 'active' : 'suspended';
            void run(() => updateMembership(supabase!, tenantIdSafe, userId, { status }), status === 'active' ? 'Acesso reativado.' : 'Acesso suspenso.');
          }
        }}
      >
        {pending?.kind === 'remove' ? (
          <p>
            O usuário perde o acesso a esta conta e às equipes. Os dados que ele cadastrou permanecem e o histórico é preservado.
            A conta de acesso dele continua existindo e pode ser vinculada a outras contas.
          </p>
        ) : pending?.kind === 'activate' ? (
          <p>O usuário voltará a acessar esta conta.</p>
        ) : (
          <p>O usuário fica sem acesso a esta conta até ser reativado. Nada é excluído.</p>
        )}
      </ConfirmDialog>
    </div>
  );
}
