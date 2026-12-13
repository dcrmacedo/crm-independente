import type { SupabaseClient } from '@supabase/supabase-js';
import type { MemberDetail, MemberOption } from './types';

/** Membros do tenant com e-mail e último acesso. Exige administration.view (checado no banco). */
export async function listMembersDetail(db: SupabaseClient, tenantId: string): Promise<MemberDetail[]> {
  const { data, error } = await db.rpc('tenant_members_detail', { p_tenant: tenantId });
  if (error) throw error;
  return (data ?? []) as MemberDetail[];
}

/** Nomes dos membros ativos, para responsável (sem e-mail). Qualquer membro ativo. */
export async function listMemberOptions(db: SupabaseClient, tenantId: string): Promise<MemberOption[]> {
  const { data, error } = await db.rpc('tenant_member_options', { p_tenant: tenantId });
  if (error) throw error;
  return (data ?? []) as MemberOption[];
}

export async function listRoles(db: SupabaseClient): Promise<{ key: string; name: string }[]> {
  const { data, error } = await db.from('roles').select('key, name').order('name');
  if (error) throw error;
  return (data ?? []) as { key: string; name: string }[];
}

export async function listTeams(db: SupabaseClient, tenantId: string): Promise<{ id: string; name: string }[]> {
  const { data, error } = await db.from('teams').select('id, name').eq('tenant_id', tenantId).order('name');
  if (error) throw error;
  return (data ?? []) as { id: string; name: string }[];
}

export async function listUserTeamIds(db: SupabaseClient, tenantId: string, userId: string): Promise<string[]> {
  const { data, error } = await db
    .from('team_members')
    .select('team_id')
    .eq('tenant_id', tenantId)
    .eq('user_id', userId);
  if (error) throw error;
  return (data ?? []).map((r: { team_id: string }) => r.team_id);
}

export async function setUserTeam(
  db: SupabaseClient,
  tenantId: string,
  userId: string,
  teamId: string,
  member: boolean,
): Promise<void> {
  if (member) {
    const { error } = await db.from('team_members').insert({ team_id: teamId, tenant_id: tenantId, user_id: userId });
    if (error) throw error;
  } else {
    const { error } = await db
      .from('team_members')
      .delete()
      .eq('team_id', teamId)
      .eq('tenant_id', tenantId)
      .eq('user_id', userId);
    if (error) throw error;
  }
}

/** Alterar papel ou situação do vínculo. A regra do último administrador é aplicada no banco. */
export async function updateMembership(
  db: SupabaseClient,
  tenantId: string,
  userId: string,
  patch: { role_key?: string; status?: 'active' | 'suspended' },
): Promise<void> {
  const { error } = await db
    .from('memberships')
    .update(patch)
    .eq('tenant_id', tenantId)
    .eq('user_id', userId);
  if (error) throw error;
}

/** Remove somente o vínculo com a empresa. A identidade e o perfil são preservados. */
export async function removeMembership(db: SupabaseClient, tenantId: string, userId: string): Promise<void> {
  const { error } = await db.from('memberships').delete().eq('tenant_id', tenantId).eq('user_id', userId);
  if (error) throw error;
}

export interface PendingInvite {
  id: string;
  email: string;
  role_key: string;
  expires_at: string;
  created_at: string;
}

export async function listPendingInvites(db: SupabaseClient, tenantId: string): Promise<PendingInvite[]> {
  const { data, error } = await db
    .from('invitations')
    .select('id, email, role_key, expires_at, created_at')
    .eq('tenant_id', tenantId)
    .is('accepted_at', null)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []) as PendingInvite[];
}

/**
 * Reenvia convite: gera um novo token pela RPC existente. O convite pendente anterior
 * para o mesmo e-mail é substituído (um único convite pendente por e-mail).
 * Retorna o token UMA vez; o banco guarda apenas o hash.
 */
export async function resendInvite(db: SupabaseClient, tenantId: string, email: string, role: string): Promise<string> {
  const { data, error } = await db.rpc('create_invitation', {
    p_tenant: tenantId,
    p_email: email,
    p_role: role,
  });
  if (error) throw error;
  return data as string;
}

export async function updateOwnProfile(db: SupabaseClient, userId: string, fullName: string): Promise<void> {
  const { error } = await db.from('profiles').update({ full_name: fullName.trim() }).eq('user_id', userId);
  if (error) throw error;
}

export async function getOwnProfile(db: SupabaseClient, userId: string): Promise<{ full_name: string } | null> {
  const { data, error } = await db.from('profiles').select('full_name').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return (data as { full_name: string } | null) ?? null;
}
