import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createClientSessionId, getSupabaseClient } from '../api/auth';
import { adminApi, AdminApiError } from '../api/client';
import type { UserProfile } from '../types/admin';

export type AuthAssurance = 'aal1' | 'aal2';

export interface AdminAuthState {
  status: 'unauthenticated' | 'loading' | 'authenticated';
  accessToken: string | null;
  clientSessionId: string | null;
  profile: UserProfile | null;
  assuranceLevel: AuthAssurance;
  errorMessage: string | null;
}

interface AdminAuthContextValue extends AdminAuthState {
  signInWithPassword: (email: string, password: string) => Promise<void>;
  refreshProfile: () => Promise<void>;
  logoutLocalSession: () => Promise<void>;
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

export interface InitialAuthOverride {
  state: AdminAuthState;
  onLogout?: () => Promise<void>;
}

export function AdminAuthProvider({
  children,
  initialOverride,
}: {
  children: ReactNode;
  initialOverride?: InitialAuthOverride;
}) {
  const [state, setState] = useState<AdminAuthState>(
    initialOverride?.state ?? {
      status: 'unauthenticated',
      accessToken: null,
      clientSessionId: null,
      profile: null,
      assuranceLevel: 'aal1',
      errorMessage: null,
    },
  );

  const clientSessionIdRef = useRef<string | null>(
    initialOverride?.state.clientSessionId ?? null,
  );
  useEffect(() => {
    clientSessionIdRef.current = state.clientSessionId;
  }, [state.clientSessionId]);

  useEffect(() => {
    if (initialOverride) {
      return;
    }
    const supabase = getSupabaseClient();
    if (!supabase) {
      return;
    }

    let mounted = true;

    const hydrateSession = async (token: string) => {
      try {
        const sessionId =
          clientSessionIdRef.current ?? createClientSessionId();
        await adminApi.syncProfile(token, sessionId);
        const profile = await adminApi.getMe(token, sessionId);
        const aalResult =
          await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
        const aal: AuthAssurance =
          aalResult.data?.currentLevel === 'aal2' ? 'aal2' : 'aal1';
        if (!mounted) {
          return;
        }
        setState({
          status: 'authenticated',
          accessToken: token,
          clientSessionId: sessionId,
          profile,
          assuranceLevel: aal,
          errorMessage: null,
        });
      } catch {
        if (!mounted) {
          return;
        }
        setState({
          status: 'unauthenticated',
          accessToken: null,
          clientSessionId: null,
          profile: null,
          assuranceLevel: 'aal1',
          errorMessage: null,
        });
      }
    };

    void supabase.auth.getSession().then(({ data }) => {
      const token = data.session?.access_token;
      if (token && mounted) {
        void hydrateSession(token);
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) {
        return;
      }
      if (event === 'SIGNED_OUT') {
        setState({
          status: 'unauthenticated',
          accessToken: null,
          clientSessionId: null,
          profile: null,
          assuranceLevel: 'aal1',
          errorMessage: null,
        });
        return;
      }
      if (event === 'TOKEN_REFRESHED' && session?.access_token) {
        setState((prev) => ({
          ...prev,
          accessToken: session.access_token,
        }));
        return;
      }
      if (event === 'SIGNED_IN' && session?.access_token) {
        void hydrateSession(session.access_token);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [initialOverride]);

  const signInWithPassword = useCallback(
    async (email: string, password: string) => {
      const supabase = getSupabaseClient();
      if (!supabase) {
        setState((prev) => ({
          ...prev,
          errorMessage:
            'Supabase public environment variables are not configured in apps/admin_web/.env.',
        }));
        return;
      }

      setState((prev) => ({
        ...prev,
        status: 'loading',
        errorMessage: null,
      }));

      try {
        const { data, error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (error || !data.session?.access_token) {
          setState({
            status: 'unauthenticated',
            accessToken: null,
            clientSessionId: null,
            profile: null,
            assuranceLevel: 'aal1',
            errorMessage: error?.message ?? 'Invalid administrator credentials.',
          });
          return;
        }

        const token = data.session.access_token;
        const sessionId = createClientSessionId();
        await adminApi.syncProfile(token, sessionId);
        // Verify authoritative profile + roles via GET /api/v1/users/me
        const profile = await adminApi.getMe(token, sessionId);

        const aalResult =
          await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
        const aal: AuthAssurance =
          aalResult.data?.currentLevel === 'aal2' ? 'aal2' : 'aal1';

        setState({
          status: 'authenticated',
          accessToken: token,
          clientSessionId: sessionId,
          profile,
          assuranceLevel: aal,
          errorMessage: null,
        });
      } catch (err) {
        const message =
          err instanceof AdminApiError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Sign-in failed.';
        setState({
          status: 'unauthenticated',
          accessToken: null,
          clientSessionId: null,
          profile: null,
          assuranceLevel: 'aal1',
          errorMessage: message,
        });
      }
    },
    [],
  );

  const refreshProfile = useCallback(async () => {
    if (!state.accessToken) {
      return;
    }
    const profile = await adminApi.getMe(
      state.accessToken,
      state.clientSessionId,
    );
    setState((prev) => ({ ...prev, profile }));
  }, [state.accessToken, state.clientSessionId]);

  const logoutLocalSession = useCallback(async () => {
    if (initialOverride?.onLogout) {
      await initialOverride.onLogout();
    } else {
      const token = state.accessToken;
      const clientSessionId = state.clientSessionId;
      if (token && clientSessionId) {
        try {
          await adminApi.logoutSession(token, clientSessionId);
        } catch {
          // Proceed with local client sign-out even if backend is unreachable
        }
      }

      const supabase = getSupabaseClient();
      if (supabase) {
        // Explicit local scope overrides Supabase JS default 'global' sign-out
        await supabase.auth.signOut({ scope: 'local' });
      }
    }

    setState({
      status: 'unauthenticated',
      accessToken: null,
      clientSessionId: null,
      profile: null,
      assuranceLevel: 'aal1',
      errorMessage: null,
    });
  }, [initialOverride, state.accessToken, state.clientSessionId]);

  const value = useMemo(
    () => ({
      ...state,
      signInWithPassword,
      refreshProfile,
      logoutLocalSession,
    }),
    [state, signInWithPassword, refreshProfile, logoutLocalSession],
  );

  return (
    <AdminAuthContext.Provider value={value}>
      {children}
    </AdminAuthContext.Provider>
  );
}

export function useAdminAuth(): AdminAuthContextValue {
  const ctx = useContext(AdminAuthContext);
  if (!ctx) {
    throw new Error('useAdminAuth must be used inside AdminAuthProvider');
  }
  return ctx;
}
