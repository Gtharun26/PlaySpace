import 'package:flutter/foundation.dart';

/// Public runtime configuration injected at build time via `--dart-define`
/// or `--dart-define-from-file=config.example.json`.
///
/// Never store backend secrets (such as Supabase service-role keys or
/// LiveKit API secrets) in Flutter configuration.
@immutable
class AppConfig {
  const AppConfig({
    required this.apiBaseUrl,
    required this.wsUrl,
    required this.supabaseUrl,
    required this.supabaseAnonKey,
    required this.livekitUrl,
  });

  final String apiBaseUrl;
  final String wsUrl;
  final String supabaseUrl;
  final String supabaseAnonKey;
  final String livekitUrl;

  bool get isSupabaseConfigured =>
      supabaseUrl.startsWith('http') &&
      !supabaseUrl.contains('your-project-ref') &&
      supabaseAnonKey.isNotEmpty &&
      !supabaseAnonKey.contains('your-supabase-anon-key');

  factory AppConfig.fromEnvironment() {
    const apiBase = String.fromEnvironment(
      'API_BASE_URL',
      defaultValue: 'http://10.0.2.2:3000/api/v1',
    );
    const ws = String.fromEnvironment(
      'WS_URL',
      defaultValue: 'http://10.0.2.2:3000/ws',
    );
    const supaUrl = String.fromEnvironment('SUPABASE_URL', defaultValue: '');
    const supaAnon = String.fromEnvironment(
      'SUPABASE_ANON_KEY',
      defaultValue: '',
    );
    const lkUrl = String.fromEnvironment('LIVEKIT_URL', defaultValue: '');

    return const AppConfig(
      apiBaseUrl: apiBase,
      wsUrl: ws,
      supabaseUrl: supaUrl,
      supabaseAnonKey: supaAnon,
      livekitUrl: lkUrl,
    );
  }
}
