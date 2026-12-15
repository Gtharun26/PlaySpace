import 'dart:convert';

import 'package:flame/game.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:playspace_user_app/app.dart';
import 'package:playspace_user_app/core/config/app_config.dart';
import 'package:playspace_user_app/core/network/api_client.dart';
import 'package:playspace_user_app/core/network/ws_client.dart';
import 'package:playspace_user_app/core/storage/secure_token_storage.dart';
import 'package:playspace_user_app/features/auth/domain/auth_state.dart';
import 'package:playspace_user_app/features/auth/presentation/auth_controller.dart';
import 'package:playspace_user_app/games/playspace_lobby_smoke_game.dart';
import 'package:supabase_flutter/supabase_flutter.dart' as supa;

class _InMemoryTokenStorage implements TokenStorage {
  final Map<String, String> _store = <String, String>{};

  @override
  Future<void> delete(String key) async => _store.remove(key);

  @override
  Future<String?> read(String key) async => _store[key];

  @override
  Future<void> write(String key, String value) async => _store[key] = value;
}

class _TestAuthController extends AuthController {
  _TestAuthController(this._initial);
  final AuthState _initial;

  @override
  AuthState build() => _initial;
}

void main() {
  test('AppConfig detects placeholder vs configured Supabase settings', () {
    const placeholder = AppConfig(
      apiBaseUrl: 'http://10.0.2.2:3000/api/v1',
      wsUrl: 'http://10.0.2.2:3000/ws',
      supabaseUrl: 'https://your-project-ref.supabase.co',
      supabaseAnonKey: 'your-supabase-anon-key',
      livekitUrl: 'wss://example.livekit.cloud',
    );
    expect(placeholder.isSupabaseConfigured, isFalse);

    const configured = AppConfig(
      apiBaseUrl: 'https://api.playspace.example/api/v1',
      wsUrl: 'wss://api.playspace.example/ws',
      supabaseUrl: 'https://abc123.supabase.co',
      supabaseAnonKey: 'public-anon-token',
      livekitUrl: 'wss://example.livekit.cloud',
    );
    expect(configured.isSupabaseConfigured, isTrue);
  });

  test('generateClientSessionId and computeReconnectDelay behave deterministically', () {
    final sessionId = generateClientSessionId();
    expect(sessionId, startsWith('mob_'));
    expect(sessionId.length, 36);

    expect(computeReconnectDelay(0), const Duration(seconds: 1));
    expect(computeReconnectDelay(3), const Duration(seconds: 8));
    expect(computeReconnectDelay(10, maxSeconds: 30), const Duration(seconds: 30));
  });

  testWidgets('renders AuthScreen when unauthenticated', (tester) async {
    await tester.pumpWidget(
      const ProviderScope(
        child: PlayspaceApp(),
      ),
    );

    expect(find.text('PLAYSPACE'), findsOneWidget);
    expect(find.text('Sign In'), findsOneWidget);
  });

  testWidgets('renders HomeScreen and embedded Flame GameWidget when authenticated', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          authControllerProvider.overrideWith(
            () => _TestAuthController(
              const AuthState(
                status: AuthSessionStatus.authenticated,
                accessToken: 'jwt-test',
                clientSessionId: 'mob_0123456789abcdef0123456789abcdef',
                profile: PlayspaceUserProfile(
                  id: 'user-1',
                  username: 'tester_one',
                  displayName: 'Tester One',
                  status: 'active',
                  roles: ['player'],
                ),
              ),
            ),
          ),
        ],
        child: const PlayspaceApp(),
      ),
    );

    await tester.pump();
    expect(find.text('PLAYSPACE Lobby'), findsOneWidget);
    expect(find.text('Tester One'), findsOneWidget);
    expect(find.byType(GameWidget<PlayspaceLobbySmokeGame>), findsOneWidget);
  });

  test('SecureSupabaseLocalStorage persists and clears Supabase session via TokenStorage', () async {
    final storage = _InMemoryTokenStorage();
    final localStorage = SecureSupabaseLocalStorage(storage: storage);

    await localStorage.initialize();
    expect(await localStorage.hasAccessToken(), isFalse);
    await localStorage.persistSession('{"access_token":"tok"}');
    expect(await localStorage.hasAccessToken(), isTrue);
    expect(await localStorage.accessToken(), '{"access_token":"tok"}');
    await localStorage.removePersistedSession();
    expect(await localStorage.hasAccessToken(), isFalse);
  });

  test('PlayspaceApiClient.getMyProfile sends Bearer JWT and x-client-session-id', () async {
    late http.Request captured;
    final mockHttp = MockClient((request) async {
      captured = request;
      return http.Response(
        jsonEncode(<String, dynamic>{
          'success': true,
          'data': <String, dynamic>{
            'id': 'u-1',
            'username': 'alice',
            'displayName': 'Alice',
            'status': 'active',
            'roles': <String>['player'],
          },
          'meta': <String, dynamic>{'timestamp': '2026-12-14T12:00:00Z'},
        }),
        200,
      );
    });

    final client = PlayspaceApiClient(
      baseUrl: 'https://api.playspace.example/api/v1',
      httpClient: mockHttp,
    );
    final profile = await client.getMyProfile(
      'jwt-123',
      clientSessionId: 'mob_1234567890abcdef1234567890abcdef',
    );
    expect(profile.username, 'alice');
    expect(captured.headers['Authorization'], 'Bearer jwt-123');
    expect(
      captured.headers['x-client-session-id'],
      'mob_1234567890abcdef1234567890abcdef',
    );
  });

  test('PlayspaceWsClient schedules bounded reconnect timers and cancels on disconnect', () {
    var latestToken = 'jwt-initial';
    final ws = PlayspaceWsClient(wsUrl: 'wss://api.playspace.example/ws');
    ws.connect(
      accessToken: latestToken,
      clientSessionId: 'mob_1234567890abcdef1234567890abcdef',
      tokenProvider: () => latestToken,
    );

    latestToken = 'jwt-refreshed';
    expect(ws.resolveReconnectToken(), 'jwt-refreshed');

    ws.scheduleReconnect(() {});
    expect(ws.reconnectAttempt, 1);
    expect(ws.hasPendingReconnectTimer, isTrue);

    ws.disconnect();
    expect(ws.hasPendingReconnectTimer, isFalse);
    ws.dispose();
  });

  test('AuthController updates accessToken on tokenRefreshed and clears state on signedOut', () async {
    final container = ProviderContainer(
      overrides: [
        tokenStorageProvider.overrideWithValue(_InMemoryTokenStorage()),
      ],
    );
    addTearDown(container.dispose);

    final controller = container.read(authControllerProvider.notifier);
    final refreshedSession = supa.Session(
      accessToken: 'jwt-new-refreshed',
      tokenType: 'bearer',
      user: supa.User(
        id: 'u-1',
        appMetadata: const <String, dynamic>{},
        userMetadata: const <String, dynamic>{},
        aud: 'authenticated',
        createdAt: '2026-12-14T00:00:00Z',
      ),
    );

    await controller.handleAuthEvent(
      supa.AuthChangeEvent.tokenRefreshed,
      refreshedSession,
    );
    expect(
      container.read(authControllerProvider).accessToken,
      'jwt-new-refreshed',
    );
    expect(
      container.read(wsClientProvider).currentToken,
      'jwt-new-refreshed',
    );

    await controller.handleAuthEvent(supa.AuthChangeEvent.signedOut, null);
    expect(
      container.read(authControllerProvider).status,
      AuthSessionStatus.unauthenticated,
    );
    expect(container.read(authControllerProvider).accessToken, isNull);
  });
}
