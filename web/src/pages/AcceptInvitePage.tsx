import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useTenant } from '../tenant/TenantContext';
import { supabase } from '../lib/supabase';
import { ErrorMessage, Loading } from '../components/States';
import { friendlyError } from '../lib/errors';

export function AcceptInvitePage() {
  const { session, loading: authLoading } = useAuth();
  const { refresh, selectTenant } = useTenant();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [error, setError] = useState<string | null>(null);
  // Garante uma única tentativa de aceite por visita, mesmo se a sessão mudar de objeto.
  const attemptedRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (authLoading || !session || !token || !supabase || attemptedRef.current) return;
    attemptedRef.current = true;
    (async () => {
      const { data, error: err } = await supabase!.rpc('accept_invitation', { p_token: token });
      if (!mountedRef.current) return;
      if (err) {
        setError(friendlyError(err));
        return;
      }
      await refresh();
      selectTenant(data as string);
      navigate('/', { replace: true });
    })();
  }, [authLoading, session, token, refresh, selectTenant, navigate]);

  if (!token) {
    return <div className="page"><ErrorMessage>Link de convite incompleto.</ErrorMessage></div>;
  }
  if (authLoading) return <Loading />;
  if (!session) {
    const next = `/convite?token=${encodeURIComponent(token)}`;
    return (
      <div className="page page--narrow">
        <h1>Convite para uma empresa</h1>
        <p>Entre com o e-mail que recebeu o convite para aceitá-lo.</p>
        <p>
          <Link className="btn btn--primary" to={`/entrar?next=${encodeURIComponent(next)}`}>Entrar</Link>{' '}
          <Link className="btn btn--ghost" to={`/criar-conta?next=${encodeURIComponent(next)}`}>Criar conta</Link>
        </p>
      </div>
    );
  }
  return (
    <div className="page page--narrow">
      <h1>Aceitando convite</h1>
      {error ? (
        <>
          <ErrorMessage>{error}</ErrorMessage>
          <p><Link to="/empresas">Voltar para empresas</Link></p>
        </>
      ) : (
        <Loading label="Validando convite…" />
      )}
    </div>
  );
}
