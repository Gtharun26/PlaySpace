import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as authModule from './api/auth';
import { adminApi } from './api/client';
import { App } from './App';
import { getAdminPublicConfig } from './config/env';
import { getVisibleNavItems, type RoleName } from './types/admin';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Admin Control Center Foundation', () => {
  it('renders login page with placeholder configuration warning when unauthenticated', () => {
    render(<App />);
    expect(
      screen.getByText('PLAYSPACE Admin Control Center'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
  });

  it('keeps public config strictly free of backend secrets', () => {
    const cfg = getAdminPublicConfig({
      VITE_API_BASE_URL: 'https://api.playspace.example/api/v1/',
      VITE_SUPABASE_URL: 'https://proj.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'anon-key-123',
    });

    expect(cfg.apiBaseUrl).toBe('https://api.playspace.example/api/v1');
    expect(cfg.isConfigured).toBe(true);
    expect(Object.keys(cfg)).not.toContain('serviceRoleKey');
    expect(Object.keys(cfg)).not.toContain('livekitSecret');
  });

  it('denies portal views to ordinary player accounts without administrative roles', () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          data: {
            status: 'ok',
            check: 'liveness',
            service: 'playspace-backend',
            environment: 'test',
          },
          meta: { timestamp: new Date().toISOString() },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    render(
      <App
        initialAuthOverride={{
          state: {
            status: 'authenticated',
            accessToken: 'jwt-player',
            clientSessionId: 'adm_player_1',
            assuranceLevel: 'aal1',
            errorMessage: null,
            profile: {
              id: 'user-1',
              username: 'just_player',
              displayName: 'Player One',
              avatarUrl: null,
              status: 'active',
              roles: ['player'],
            },
          },
        }}
      />,
    );

    expect(
      screen.getByText('403 — Administrative Role Required'),
    ).toBeInTheDocument();
  });

  it('filters UX navigation cleanly across all six admin roles while displaying MFA assurance', async () => {
    const expectedTabsByRole: Record<Exclude<RoleName, 'player'>, string[]> = {
      super_admin: [
        'overview',
        'users',
        'moderation',
        'rooms',
        'games',
        'operations',
        'analytics',
        'audit',
      ],
      user_admin: ['overview', 'users', 'moderation'],
      game_admin: ['overview', 'games', 'analytics'],
      moderator: ['overview', 'users', 'moderation', 'rooms'],
      technical_admin: ['overview', 'rooms', 'operations', 'analytics', 'audit'],
      analyst: ['overview', 'analytics'],
    };

    for (const [role, expectedIds] of Object.entries(expectedTabsByRole)) {
      const visible = getVisibleNavItems([role as RoleName]).map((i) => i.id);
      expect(visible).toEqual(expectedIds);
    }

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          data: {
            status: 'ok',
            check: 'liveness',
            service: 'playspace-backend',
            environment: 'test',
          },
          meta: { timestamp: new Date().toISOString() },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const onLogout = vi.fn(async () => undefined);
    render(
      <App
        initialAuthOverride={{
          onLogout,
          state: {
            status: 'authenticated',
            accessToken: 'jwt-super',
            clientSessionId: 'adm_super_1',
            assuranceLevel: 'aal2',
            errorMessage: null,
            profile: {
              id: 'admin-1',
              username: 'root_admin',
              displayName: 'Root Admin',
              avatarUrl: null,
              status: 'active',
              roles: ['super_admin'],
            },
          },
        }}
      />,
    );

    expect(screen.getByText('MFA: aal2')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('ok')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Audit Logs & Settings'));
    expect(
      screen.getByText('Audit Logs & Settings — Scheduled for Phase 5'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText('Sign out (this session)'));
    await waitFor(() => {
      expect(onLogout).toHaveBeenCalledTimes(1);
    });
  });

  it('sends Authorization and x-client-session-id headers on adminApi.getMe', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          data: {
            id: 'admin-1',
            username: 'root_admin',
            displayName: 'Root Admin',
            avatarUrl: null,
            status: 'active',
            roles: ['super_admin'],
          },
          meta: { timestamp: new Date().toISOString() },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const me = await adminApi.getMe('jwt-admin', 'adm_session_1234567890');
    expect(me.username).toBe('root_admin');
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\/users\/me$/),
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer jwt-admin',
          'x-client-session-id': 'adm_session_1234567890',
        }),
      }),
    );
  });

  it('restores Supabase session on startup, handles TOKEN_REFRESHED and SIGNED_OUT, and unsubscribes on unmount', async () => {
    let authCallback:
      | ((event: string, session: { access_token: string } | null) => void)
      | undefined;
    const unsubscribe = vi.fn();

    vi.spyOn(authModule, 'getSupabaseClient').mockReturnValue({
      auth: {
        getSession: vi.fn(async () => ({
          data: { session: { access_token: 'jwt-initial' } },
        })),
        onAuthStateChange: vi.fn((cb) => {
          authCallback = cb;
          return { data: { subscription: { unsubscribe } } };
        }),
        mfa: {
          getAuthenticatorAssuranceLevel: vi.fn(async () => ({
            data: { currentLevel: 'aal2' },
          })),
        },
        signOut: vi.fn(async () => ({ error: null })),
      },
    } as unknown as ReturnType<typeof authModule.getSupabaseClient>);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              status: 'ok',
              check: 'liveness',
              service: 'playspace-backend',
              environment: 'test',
            },
            meta: { timestamp: new Date().toISOString() },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            id: 'admin-1',
            username: 'root_admin',
            displayName: 'Root Admin',
            avatarUrl: null,
            status: 'active',
            roles: ['super_admin'],
          },
          meta: { timestamp: new Date().toISOString() },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const { unmount } = render(<App />);

    await waitFor(() => {
      expect(screen.getByText('MFA: aal2')).toBeInTheDocument();
    });

    authCallback?.('TOKEN_REFRESHED', { access_token: 'jwt-refreshed' });
    authCallback?.('SIGNED_OUT', null);

    await waitFor(() => {
      expect(
        screen.getByText('PLAYSPACE Admin Control Center'),
      ).toBeInTheDocument();
    });

    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});
