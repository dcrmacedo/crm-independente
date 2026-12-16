import type { ReactElement } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import { useTenant } from './tenant/TenantContext';
import { TicketsListPage } from './pages/support/TicketsListPage';
import { TicketFormPage } from './pages/support/TicketFormPage';
import { TicketDetailPage } from './pages/support/TicketDetailPage';
import { ConversationsPage } from './pages/whatsapp/ConversationsPage';
import { WhatsappAccountsPage } from './pages/whatsapp/WhatsappAccountsPage';
import { Layout } from './components/Layout';
import { ConfigMissing } from './components/ConfigMissing';
import { Loading } from './components/States';
import { isConfigured } from './lib/config';
import { AuthPage } from './pages/AuthPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { AcceptInvitePage } from './pages/AcceptInvitePage';
import { TenantsPage } from './pages/TenantsPage';
import { OverviewPage } from './pages/OverviewPage';
import { AdminPage } from './pages/AdminPage';
import { SettingsPage } from './pages/SettingsPage';
import { ProfilePage } from './pages/ProfilePage';
import { CompaniesListPage } from './pages/crm/CompaniesListPage';
import { CompanyFormPage } from './pages/crm/CompanyFormPage';
import { CompanyDetailPage } from './pages/crm/CompanyDetailPage';
import { ContactsListPage } from './pages/crm/ContactsListPage';
import { ContactFormPage } from './pages/crm/ContactFormPage';
import { ContactDetailPage } from './pages/crm/ContactDetailPage';
import { FunnelBoardPage } from './pages/funil/FunnelBoardPage';
import { OpportunitiesListPage } from './pages/funil/OpportunitiesListPage';
import { OpportunityFormPage } from './pages/funil/OpportunityFormPage';
import { OpportunityDetailPage } from './pages/funil/OpportunityDetailPage';
import { PipelineSettingsPage } from './pages/funil/PipelineSettingsPage';
import { UsersPage } from './pages/users/UsersPage';
import { UserDetailPage } from './pages/users/UserDetailPage';
import { TasksListPage } from './pages/tasks/TasksListPage';
import { TaskFormPage } from './pages/tasks/TaskFormPage';
import { TaskDetailPage } from './pages/tasks/TaskDetailPage';
import { AutomationsListPage } from './pages/automation/AutomationsListPage';
import { AutomationFormPage } from './pages/automation/AutomationFormPage';
import { AutomationDetailPage } from './pages/automation/AutomationDetailPage';
import { DashboardPage } from './pages/reports/DashboardPage';
import { ReportsPage } from './pages/reports/ReportsPage';
import { IntegrationsPage } from './pages/integrations/IntegrationsPage';
import { ApiKeyFormPage } from './pages/integrations/ApiKeyFormPage';
import { WebhookFormPage } from './pages/integrations/WebhookFormPage';
import { WebhookDetailPage } from './pages/integrations/WebhookDetailPage';
import { InboundSourceFormPage } from './pages/integrations/InboundSourceFormPage';
import { AuditPage } from './pages/security/AuditPage';
import { PrivacyPage } from './pages/security/PrivacyPage';

/** Exige sessão. Sem sessão, envia para o login e preserva o destino. */
function RequireAuth({ children }: { children: ReactElement }) {
  const { session, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loading />;
  if (!session) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/entrar?next=${next}`} replace />;
  }
  return children;
}

/** Exige empresa ativa. Sem seleção, envia para a lista de empresas. */
function RequireTenant({ children }: { children: ReactElement }) {
  const { active, membershipsReady, permissionsReady } = useTenant();
  // Espera a primeira resposta de vínculos e permissões antes de decidir redirecionar.
  if (!membershipsReady) return <Loading label="Carregando empresas…" />;
  if (!active) return <Navigate to="/empresas" replace />;
  if (!permissionsReady) return <Loading label="Carregando permissões…" />;
  return children;
}

export default function App() {
  if (!isConfigured) return <ConfigMissing />;

  return (
    <Routes>
      <Route path="/entrar" element={<AuthPage mode="login" />} />
      <Route path="/criar-conta" element={<AuthPage mode="cadastro" />} />
      <Route path="/esqueci-senha" element={<AuthPage mode="esqueci" />} />
      <Route path="/redefinir-senha" element={<ResetPasswordPage />} />
      <Route path="/convite" element={<RequireAuth><AcceptInvitePage /></RequireAuth>} />
      <Route path="/empresas" element={<RequireAuth><TenantsPage /></RequireAuth>} />
      <Route
        element={
          <RequireAuth>
            <RequireTenantLayout />
          </RequireAuth>
        }
      >
        <Route index element={<OverviewPage />} />
        <Route path="administracao" element={<AdminPage />} />
        <Route path="configuracoes" element={<SettingsPage />} />
        <Route path="perfil" element={<ProfilePage />} />
        <Route path="crm/empresas" element={<CompaniesListPage />} />
        <Route path="crm/empresas/novo" element={<CompanyFormPage />} />
        <Route path="crm/empresas/:id" element={<CompanyDetailPage />} />
        <Route path="crm/empresas/:id/editar" element={<CompanyFormPage />} />
        <Route path="crm/contatos" element={<ContactsListPage />} />
        <Route path="crm/contatos/novo" element={<ContactFormPage />} />
        <Route path="crm/contatos/:id" element={<ContactDetailPage />} />
        <Route path="crm/contatos/:id/editar" element={<ContactFormPage />} />
        <Route path="crm/funil" element={<FunnelBoardPage />} />
        <Route path="crm/oportunidades" element={<OpportunitiesListPage />} />
        <Route path="crm/oportunidades/novo" element={<OpportunityFormPage />} />
        <Route path="crm/oportunidades/:id" element={<OpportunityDetailPage />} />
        <Route path="crm/oportunidades/:id/editar" element={<OpportunityFormPage />} />
        <Route path="crm/funis" element={<PipelineSettingsPage />} />
        <Route path="crm/suporte" element={<TicketsListPage />} />
        <Route path="crm/suporte/novo" element={<TicketFormPage />} />
        <Route path="crm/suporte/:id" element={<TicketDetailPage />} />
        <Route path="crm/suporte/:id/editar" element={<TicketFormPage />} />
        <Route path="crm/tarefas" element={<TasksListPage />} />
        <Route path="crm/tarefas/novo" element={<TaskFormPage />} />
        <Route path="crm/tarefas/:id" element={<TaskDetailPage />} />
        <Route path="crm/tarefas/:id/editar" element={<TaskFormPage />} />
        <Route path="crm/automacoes" element={<AutomationsListPage />} />
        <Route path="crm/automacoes/novo" element={<AutomationFormPage />} />
        <Route path="crm/automacoes/:id" element={<AutomationDetailPage />} />
        <Route path="crm/automacoes/:id/editar" element={<AutomationFormPage />} />
        <Route path="crm/integracoes" element={<IntegrationsPage />} />
        <Route path="crm/integracoes/chaves/nova" element={<ApiKeyFormPage />} />
        <Route path="crm/integracoes/webhooks/novo" element={<WebhookFormPage />} />
        <Route path="crm/integracoes/webhooks/:id" element={<WebhookDetailPage />} />
        <Route path="crm/integracoes/webhooks/:id/editar" element={<WebhookFormPage />} />
        <Route path="crm/integracoes/entrada/nova" element={<InboundSourceFormPage />} />
        <Route path="crm/painel" element={<DashboardPage />} />
        <Route path="crm/relatorios" element={<ReportsPage />} />
        <Route path="crm/auditoria" element={<AuditPage />} />
        <Route path="crm/privacidade" element={<PrivacyPage />} />
        <Route path="crm/conversas" element={<ConversationsPage />} />
        <Route path="crm/whatsapp" element={<WhatsappAccountsPage />} />
        <Route path="usuarios" element={<UsersPage />} />
        <Route path="usuarios/:userId" element={<UserDetailPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function RequireTenantLayout() {
  return (
    <RequireTenant>
      <Layout />
    </RequireTenant>
  );
}
