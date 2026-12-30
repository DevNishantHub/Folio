import { useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { api, setSessionToken } from '../services/api';

/**
 * Completes cross-origin OAuth sign-in by exchanging the single-use URL code
 * for a revocable session token + HttpOnly cookie. Works even when browsers
 * block third-party cookies across *.onrender.com subdomains.
 */
export function AuthCallbackPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    const code = params.get('code');
    if (!code) {
      navigate('/login?error=invalid_callback', { replace: true });
      return;
    }

    api
      .exchangeCode(code)
      .then((res) => {
        if (res.token) {
          setSessionToken(res.token);
        }
        queryClient.setQueryData(['auth', 'me'], res.user);
        const dest = res.returnTo && res.returnTo.startsWith('/') ? res.returnTo : '/';
        navigate(dest, { replace: true });
      })
      .catch(() => {
        navigate('/login?error=session_failed', { replace: true });
      });
  }, [params, navigate, queryClient]);

  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center gap-3 bg-bg text-fg-secondary">
      <Loader2 className="w-5 h-5 animate-spin" strokeWidth={1.75} />
      <p className="text-xs">Signing you in...</p>
    </div>
  );
}
