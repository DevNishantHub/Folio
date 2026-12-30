import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../services/api';

export function useAuth() {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: api.me,
    retry: (failureCount, err) => {
      if (err instanceof ApiError && err.status === 401) return false;
      return failureCount < 1;
    },
    staleTime: 5 * 60 * 1000,
  });

  const logout = async () => {
    await api.logout();
    queryClient.clear();
    queryClient.setQueryData(['auth', 'me'], null);
  };

  const authCheckFailed =
    Boolean(query.error) && !(query.error instanceof ApiError && query.error.status === 401);

  return {
    user: query.data ?? null,
    isLoading: query.isLoading,
    isAuthenticated: Boolean(query.data),
    error: authCheckFailed ? query.error : null,
    refetch: query.refetch,
    logout,
  };
}
