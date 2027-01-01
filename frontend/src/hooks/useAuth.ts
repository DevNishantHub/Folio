import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, setCSRFToken } from '../services/api';
import { cachedProfile } from '../lib/offline';
import type { UserProfile } from '../types';

// Show the last signed-in user at once; /me re-checks in the background.
const remembered = cachedProfile<UserProfile>() ?? undefined;
if (remembered) setCSRFToken(remembered.csrfToken);

export function useAuth() {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: api.me,
    initialData: remembered,
    initialDataUpdatedAt: 0,
    retry: (failureCount, err) => {
      if (err instanceof ApiError && err.status === 401) return false;
      return failureCount < 1;
    },
    staleTime: 5 * 60 * 1000,
  });

  const logout = async () => {
    await api.logout();
    // Keep the auth query itself: clear() would detach its observer, so the app
    // would never see the signed-out state and would stay on the current page.
    queryClient.setQueryData(['auth', 'me'], null);
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
  };

  const signedOut = query.error instanceof ApiError && query.error.status === 401;
  const authCheckFailed = Boolean(query.error) && !signedOut;
  const user = signedOut ? null : (query.data ?? null);

  return {
    user,
    isLoading: query.isLoading,
    isAuthenticated: Boolean(user),
    error: authCheckFailed ? query.error : null,
    refetch: query.refetch,
    logout,
  };
}
