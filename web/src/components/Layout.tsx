import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useTenant } from '../tenant/TenantContext';
import { ErrorMessage } from './States';
import { friendlyError } from '../lib/errors';
import { ROLE_LABEL_FALLBACK } from '../lib/roles';
import { useIdleSignOut } from '../hooks/useIdleSignOut';

interface NavItem {
  to: string;
  label: string;
  visible: boolean;
}

export function Layout() {
  const { signOut, session } = useAuth();
  const { active, can, clearActive } = useTenant();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const items: NavItem[] = [
    { to: '/', label: 'Visão geral', visible: can('dashboard', 'view') },
    { to: '/crm/painel', label: 'Painel comercial', visible: can('dashboard', 'view') },
    { to: '/crm/relatorios', label: 'Relatórios', visible: can('reports', 'view') },
    { to: '/crm/empresas', label: 'Empresas', visible: can('companies', 'view') },
    { to: '/crm/contatos', label: 'Contatos', visible: can('contacts', 'view') },
    { to: '/crm/funil', label: 'Funil', visible: can('pipeline', 'view') },
    { to: '/crm/oportunidades', label: 'Oportunidades', visible: can('pipeline', 'view') },
    { to: '/crm/suporte', label: 'Suporte', visible: can('support', 'view') },
    { to: '/crm/tarefas', label: 'Tarefas', visible: can('activities', 'view') },
    { to: '/crm/automacoes', label: 'Automações', visible: can('automation', 'view') },
    { to: '/crm/integracoes', label: 'Integrações', visible: can('integrations', 'view') },
    { to: '/crm/conversas', label: 'Conversas', visible: can('inbox', 'view') },
    { to: '/crm/whatsapp', label: 'WhatsApp', visible: can('integrations', 'view') },
    { to: '/usuarios', label: 'Usuários', visible: can('administration', 'view') },
    { to: '/administracao', label: 'Administração', visible: can('administration', 'view') },
    { to: '/crm/auditoria', label: 'Auditoria', visible: can('administration', 'admin') },
    { to: '/crm/privacidade', label: 'Privacidade (LGPD)', visible: can('administration', 'admin') },
    { to: '/configuracoes', label: 'Configurações', visible: can('settings', 'configure') },
  ].filter((i) => i.visible);

  async function onSignOut() {
    setError(null);
    try {
      await signOut();
      clearActive();
      navigate('/entrar', { replace: true });
    } catch (err) {
      setError(friendlyError(err));
    }
  }

  // Sessão encerrada por inatividade: mesma saída do botão Sair, com aviso na tela de entrada.
  useIdleSignOut(() => {
    void signOut()
      .catch(() => undefined)
      .finally(() => {
        clearActive();
        navigate('/entrar?motivo=inatividade', { replace: true });
      });
  }, undefined, !!session);

  return (
    <div className={`app${open ? ' app--nav-open' : ''}`}>
      <a className="skip-link" href="#conteudo">Pular para o conteúdo</a>
      <header className="topbar">
        <button
          type="button"
          className="icon-btn topbar__menu"
          aria-label={open ? 'Fechar menu' : 'Abrir menu'}
          aria-expanded={open}
          aria-controls="menu-lateral"
          onClick={() => setOpen((v) => !v)}
        >
          ☰
        </button>
        <div className="topbar__brand">CRM</div>
        <div className="topbar__tenant">
          <strong>{active?.tenant.name ?? 'Nenhuma empresa'}</strong>
          {active ? <span className="muted">{ROLE_LABEL_FALLBACK[active.role_key] ?? active.role_key}</span> : null}
        </div>
        <div className="topbar__user">
          <NavLink to="/empresas" className="btn btn--ghost btn--small">Trocar empresa</NavLink>
          <NavLink className="muted topbar__email" to="/perfil">{session?.user.email}</NavLink>
          <button type="button" className="btn btn--ghost btn--small" onClick={onSignOut}>Sair</button>
        </div>
      </header>

      <nav id="menu-lateral" className="sidebar" aria-label="Menu principal">
        <ul>
          {items.map((i) => (
            <li key={i.to}>
              <NavLink to={i.to} end={i.to === '/'} onClick={() => setOpen(false)}>
                {i.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="app__backdrop" onClick={() => setOpen(false)} aria-hidden="true" />

      <main id="conteudo" className="content">
        {error ? <ErrorMessage>{error}</ErrorMessage> : null}
        <Outlet />
      </main>
    </div>
  );
}
