import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { ErrorMessage, SuccessMessage, EmptyState } from '../../components/States';
import { friendlyError } from '../../lib/errors';
import { validateTeamName } from '../../lib/validation';
import { Field } from '../AuthPage';

interface TeamRow { id: string; name: string }
interface MemberOption { user_id: string; name: string }

export function TeamsPanel() {
  const { active, can } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const canEdit = can('administration', 'edit');
  const canCreate = can('administration', 'create');
  const canDelete = can('administration', 'delete');
  const [teams, setTeams] = useState<TeamRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [teamMembers, setTeamMembers] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const loadTeams = useCallback(async () => {
    if (!supabase || !tenantId) return;
    const { data, error: err } = await supabase.from('teams').select('id, name').order('name');
    if (err) return setError(friendlyError(err));
    setTeams((data ?? []) as TeamRow[]);
  }, [tenantId]);

  const loadMembers = useCallback(async () => {
    if (!supabase || !tenantId) return;
    const { data: ms, error: err } = await supabase
      .from('memberships').select('user_id').eq('tenant_id', tenantId).eq('status', 'active');
    if (err) return setError(friendlyError(err));
    const ids = (ms ?? []).map((m: { user_id: string }) => m.user_id);
    if (ids.length === 0) return setMembers([]);
    const { data: profiles } = await supabase.from('profiles').select('user_id, full_name').in('user_id', ids);
    const names = new Map((profiles ?? []).map((p: { user_id: string; full_name: string }) => [p.user_id, p.full_name || 'Sem nome']));
    setMembers(ids.map((id) => ({ user_id: id, name: names.get(id) ?? 'Sem nome' })));
  }, [tenantId]);

  const loadTeamMembers = useCallback(async () => {
    if (!supabase || !selected) return setTeamMembers([]);
    const { data, error: err } = await supabase.from('team_members').select('user_id').eq('team_id', selected);
    if (err) return setError(friendlyError(err));
    setTeamMembers((data ?? []).map((r: { user_id: string }) => r.user_id));
  }, [selected]);

  useEffect(() => { void loadTeams(); void loadMembers(); }, [loadTeams, loadMembers, reloadKey]);
  useEffect(() => { void loadTeamMembers(); }, [loadTeamMembers, reloadKey]);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const err = validateTeamName(name);
    setNameError(err ?? undefined);
    if (err || !supabase || !tenantId) return;
    const { error: dbErr } = await supabase.from('teams').insert({ tenant_id: tenantId, name: name.trim() });
    if (dbErr) return setError(friendlyError(dbErr));
    setName('');
    setNotice('Equipe criada.');
    setReloadKey((k) => k + 1);
  }

  async function removeTeam(id: string) {
    if (!supabase || !window.confirm('Excluir esta equipe? Os vínculos dos membros com ela serão removidos.')) return;
    const { error: err } = await supabase.from('teams').delete().eq('id', id);
    if (err) return setError(friendlyError(err));
    if (selected === id) setSelected(null);
    setNotice('Equipe excluída.');
    setReloadKey((k) => k + 1);
  }

  async function toggleMember(userId: string) {
    if (!supabase || !tenantId || !selected) return;
    setError(null);
    setNotice(null);
    if (teamMembers.includes(userId)) {
      const { error: err } = await supabase.from('team_members').delete().eq('team_id', selected).eq('user_id', userId);
      if (err) return setError(friendlyError(err));
      // Atualiza o estado local já na confirmação da escrita.
      setTeamMembers((prev) => prev.filter((id) => id !== userId));
      setNotice('Membro removido da equipe.');
    } else {
      const { error: err } = await supabase.from('team_members').insert({ team_id: selected, tenant_id: tenantId, user_id: userId });
      if (err) return setError(friendlyError(err));
      setTeamMembers((prev) => [...prev, userId]);
      setNotice('Membro adicionado à equipe.');
    }
  }

  return (
    <section className="card" aria-labelledby="equipes-titulo">
      <h2 id="equipes-titulo">Equipes</h2>
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {notice ? <SuccessMessage>{notice}</SuccessMessage> : null}

      {canCreate ? (
        <form className="form form--inline" onSubmit={onCreate} noValidate>
          <Field id="equipe-nome" label="Nova equipe" error={nameError}>
            <input id="equipe-nome" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <button className="btn btn--primary" type="submit">Criar equipe</button>
        </form>
      ) : null}

      {teams.length === 0 ? <EmptyState title="Nenhuma equipe cadastrada." /> : (
        <ul className="list">
          {teams.map((t) => (
            <li key={t.id} className="list__item">
              <button type="button" className={`btn btn--ghost${selected === t.id ? ' is-active' : ''}`} onClick={() => setSelected(t.id)} aria-pressed={selected === t.id}>
                {t.name}
              </button>
              {canDelete ? (
                <button type="button" className="btn btn--danger btn--small" onClick={() => removeTeam(t.id)}>Excluir</button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {selected && canEdit ? (
        <fieldset className="team-members">
          <legend>Membros da equipe</legend>
          {members.map((m) => (
            <label key={m.user_id} className="check">
              <input type="checkbox" checked={teamMembers.includes(m.user_id)} onChange={() => toggleMember(m.user_id)} />
              {m.name}
            </label>
          ))}
        </fieldset>
      ) : null}
    </section>
  );
}
