import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:supabase_flutter/supabase_flutter.dart' as supa;
import '../../../core/config/app_config.dart';
import '../../../core/network/api_client.dart';
import '../../../core/network/ws_client.dart';
import '../../../core/storage/secure_token_storage.dart';
import '../domain/auth_state.dart';

final appConfigProvider = Provider<AppConfig>((ref) {
  return AppConfig.fromEnvironment();
});

final tokenStorageProvider = Provider<TokenStorage>((ref) {
  return PlatformTokenStorage();
});

Override tokenStorageProviderOverrides(TokenStorage storage) {
  return tokenStorageProvider.overrideWithValue(storage);
}

final apiClientProvider = Provider<PlayspaceApiClient>((ref) {
  final config = ref.watch(appConfigProvider);
  final client = PlayspaceApiClient(baseUrl: config.apiBaseUrl);
  ref.onDispose(client.dispose);
  return client;
});

final wsClientProvider = Provider<PlayspaceWsClient>((ref) {
  final config = ref.watch(appConfigProvider);
  final ws = PlayspaceWsClient(wsUrl: config.wsUrl);
  ref.onDispose(ws.dispose);
  return ws;
});

final authControllerProvider =
    NotifierProvider<AuthController, AuthState>(AuthController.new);

class AuthController extends Notifier<AuthState> {
  static const _clientSessionKey = 'playspace_client_session_id';
  StreamSubscription<supa.AuthState>? _authSubscription;

  @override
  AuthState build() {
    ref.onDispose(() {
      _authSubscription?.cancel();
      _authSubscription = null;
    });

    final config = ref.read(appConfigProvider);
    if (config.isSupabaseConfigured) {
      _subscribeToSupabaseAuth();
      Future.microtask(restoreSession);
    }

    return const AuthState.unauthenticated();
  }

  void _subscribeToSupabaseAuth() {
    if (_authSubscription != null) {
      return;
    }
    try {
      _authSubscription = supa.Supabase.instance.client.auth.onAuthStateChange
          .listen((authEvent) {
        unawaited(handleAuthEvent(authEvent.event, authEvent.session));
      });
    } catch (_) {
      // Safe fallback when Supabase.initialize was not called (e.g. unit tests).
    }
  }

  Future<void> restoreSession() async {
    try {
      final session = supa.Supabase.instance.client.auth.currentSession;
      if (session == null) {
        return;
      }
      if (session.isExpired) {
        final refreshed =
            await supa.Supabase.instance.client.auth.refreshSession();
        if (refreshed.session == null) {
          await _clearLocalAuthState();
          return;
        }
        await _completeBackendSync(refreshed.session!.accessToken);
        return;
      }
      await _completeBackendSync(session.accessToken);
    } catch (_) {
      await _clearLocalAuthState(
        errorMessage: 'Session expired. Please sign in again.',
      );
    }
  }

  @visibleForTesting
  Future<void> handleAuthEvent(
    supa.AuthChangeEvent event,
    supa.Session? session,
  ) async {
    if (event == supa.AuthChangeEvent.signedOut) {
      await _clearLocalAuthState();
      return;
    }

    if (event == supa.AuthChangeEvent.tokenRefreshed && session != null) {
      state = state.copyWith(accessToken: session.accessToken);
      ref.read(wsClientProvider).updateAccessToken(session.accessToken);
      return;
    }

    if (event == supa.AuthChangeEvent.signedIn &&
        session != null &&
        state.status != AuthSessionStatus.authenticated) {
      await _completeBackendSync(session.accessToken);
    }
  }

  Future<void> _clearLocalAuthState({String? errorMessage}) async {
    ref.read(wsClientProvider).disconnect();
    await ref.read(tokenStorageProvider).delete(_clientSessionKey);
    state = AuthState.unauthenticated(errorMessage: errorMessage);
  }

  Future<void> signInWithPassword({
    required String email,
    required String password,
  }) async {
    final config = ref.read(appConfigProvider);
    if (!config.isSupabaseConfigured) {
      state = const AuthState.unauthenticated(
        errorMessage:
            'Supabase public environment values are not configured via --dart-define.',
      );
      return;
    }

    state = state.copyWith(status: AuthSessionStatus.loading, errorMessage: null);
    try {
      final response = await supa.Supabase.instance.client.auth
          .signInWithPassword(email: email, password: password);
      final session = response.session;
      if (session == null) {
        state = const AuthState.unauthenticated(
          errorMessage: 'Sign-in did not yield an active session.',
        );
        return;
      }

      await _completeBackendSync(session.accessToken);
    } catch (error) {
      state = AuthState.unauthenticated(errorMessage: error.toString());
    }
  }

  Future<void> signUp({
    required String email,
    required String password,
  }) async {
    final config = ref.read(appConfigProvider);
    if (!config.isSupabaseConfigured) {
      state = const AuthState.unauthenticated(
        errorMessage:
            'Supabase public environment values are not configured via --dart-define.',
      );
      return;
    }

    state = state.copyWith(status: AuthSessionStatus.loading, errorMessage: null);
    try {
      final response = await supa.Supabase.instance.client.auth
          .signUp(email: email, password: password);
      final session = response.session;
      if (session == null) {
        state = const AuthState.unauthenticated(
          errorMessage:
              'Verification email sent. Please confirm your email before signing in.',
        );
        return;
      }

      await _completeBackendSync(session.accessToken);
    } catch (error) {
      state = AuthState.unauthenticated(errorMessage: error.toString());
    }
  }

  Future<void> _completeBackendSync(String accessToken) async {
    final storage = ref.read(tokenStorageProvider);
    var clientSessionId = await storage.read(_clientSessionKey);
    clientSessionId ??= generateClientSessionId();
    await storage.write(_clientSessionKey, clientSessionId);

    final api = ref.read(apiClientProvider);
    await api.syncProfile(
      accessToken: accessToken,
      clientSessionId: clientSessionId,
    );
    // Verify authoritative profile + roles via GET /api/v1/users/me
    final profile = await api.getMyProfile(
      accessToken,
      clientSessionId: clientSessionId,
    );

    final ws = ref.read(wsClientProvider);
    ws.connect(
      accessToken: accessToken,
      clientSessionId: clientSessionId,
      tokenProvider: () => state.accessToken,
      onForceDisconnect: (reason) {
        state = AuthState.unauthenticated(
          errorMessage: 'Disconnected by server ($reason).',
        );
      },
    );

    state = AuthState(
      status: AuthSessionStatus.authenticated,
      accessToken: accessToken,
      clientSessionId: clientSessionId,
      profile: profile,
    );
  }

  Future<void> signOutLocal() async {
    final token = state.accessToken;
    final sessionId = state.clientSessionId;
    final api = ref.read(apiClientProvider);
    final ws = ref.read(wsClientProvider);
    final storage = ref.read(tokenStorageProvider);

    ws.disconnect();
    if (token != null && sessionId != null) {
      try {
        await api.logoutSession(
          accessToken: token,
          clientSessionId: sessionId,
        );
      } catch (_) {
        // Complete local sign-out even if backend is temporarily unreachable.
      }
    }

    await storage.delete(_clientSessionKey);
    if (ref.read(appConfigProvider).isSupabaseConfigured) {
      try {
        // Explicit local scope per Task 0.9 single-device logout policy.
        await supa.Supabase.instance.client.auth.signOut(
          scope: supa.SignOutScope.local,
        );
      } catch (_) {
        // Safe cleanup if Supabase was not initialized in test context.
      }
    }

    state = const AuthState.unauthenticated();
  }
}
