import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuditEntry } from './types';

const ACTION_LABELS: Record<string, string> = {
  'companies.created': 'Empresa cadastrada',
  'companies.updated': 'Empresa editada',
  'companies.deactivated': 'Empresa desativada',
  'companies.reactivated': 'Empresa reativada',
  'contacts.created': 'Contato cadastrado',
  'contacts.updated': 'Contato editado',
  'contacts.deactivated': 'Contato desativado',
  'contacts.reactivated': 'Contato reativado',
  'profile.updated': 'Perfil atualizado',
  'memberships.created': 'Vínculo criado',
  'memberships.updated': 'Papel ou situação alterada',
  'memberships.deleted': 'Vínculo removido da empresa',
  'team_members.created': 'Incluído em equipe',
  'team_members.deleted': 'Removido de equipe',
  'invitations.created': 'Convite enviado',
  'invitations.updated': 'Convite atualizado',
  'invitations.deleted': 'Convite revogado',
  'opportunities.created': 'Oportunidade criada',
  'opportunities.updated': 'Oportunidade editada',
  'opportunities.stage_changed': 'Mudança de etapa',
  'opportunities.won': 'Oportunidade ganha',
  'opportunities.lost': 'Oportunidade perdida',
  'opportunities.reopened': 'Oportunidade reaberta',
  'opportunities.deactivated': 'Oportunidade desativada',
  'opportunities.reactivated': 'Oportunidade reativada',
  'pipelines.created': 'Funil criado',
  'pipelines.updated': 'Funil editado',
  'pipelines.deactivated': 'Funil desativado',
  'pipelines.reactivated': 'Funil reativado',
  'pipeline_stages.created': 'Etapa criada',
  'pipeline_stages.updated': 'Etapa editada',
  'pipeline_stages.deactivated': 'Etapa desativada',
  'pipeline_stages.reactivated': 'Etapa reativada',
  'ticket.created': 'Chamado aberto',
  'ticket.updated': 'Chamado editado',
  'ticket.state_changed': 'Situação do chamado alterada',
  'ticket.owner_changed': 'Responsável do chamado alterado',
  'ticket.priority_changed': 'Prioridade do chamado alterada',
  'ticket.comment_added': 'Comentário no chamado',
  'ticket.deactivated': 'Chamado desativado',
  'ticket.reactivated': 'Chamado reativado',
  'whatsapp.account_created': 'Conta de WhatsApp criada',
  'whatsapp.account_updated': 'Conta de WhatsApp editada',
  'whatsapp.account_status_changed': 'Conta de WhatsApp ativada/desativada',
  'whatsapp.conversation_started': 'Conversa iniciada',
  'whatsapp.conversation_assigned': 'Conversa atribuída',
  'whatsapp.conversation_closed': 'Conversa encerrada',
  'whatsapp.conversation_reopened': 'Conversa reaberta',
  'whatsapp.conversation_updated': 'Conversa editada',
  'whatsapp.message_queued': 'Mensagem enfileirada',
  'whatsapp.consent_recorded': 'Consentimento registrado',
};

export function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

/** Nomes de campos alterados (nunca valores). */
export function fieldsLabel(entry: AuditEntry): string {
  const fields = entry.metadata?.fields;
  return Array.isArray(fields) && fields.length ? fields.join(', ') : '';
}

/**
 * Histórico de um registro. A RLS do banco decide o que é visível:
 * administradores veem toda a trilha; demais usuários só o histórico de registros que podem ver.
 */
export async function listEntityHistory(
  db: SupabaseClient,
  tenantId: string,
  entity: string,
  entityId: string,
  limit = 50,
): Promise<AuditEntry[]> {
  const { data, error } = await db
    .from('audit_logs')
    .select('id, action, actor_id, metadata, created_at')
    .eq('tenant_id', tenantId)
    .eq('entity', entity)
    .eq('entity_id', entityId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as AuditEntry[];
}
