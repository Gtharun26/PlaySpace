import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

/// Abstraction over secure client-side token and session-binding storage.
abstract class TokenStorage {
  Future<String?> read(String key);
  Future<void> write(String key, String value);
  Future<void> delete(String key);
}

/// Android Keystore / encrypted platform storage on mobile, with a volatile
/// memory-only fallback on Web so tokens are not persisted into localStorage.
class PlatformTokenStorage implements TokenStorage {
  PlatformTokenStorage({FlutterSecureStorage? secureStorage})
      : _secureStorage = secureStorage ??
            const FlutterSecureStorage(
              aOptions: AndroidOptions(encryptedSharedPreferences: true),
            );

  final FlutterSecureStorage _secureStorage;
  final Map<String, String> _webMemoryFallback = <String, String>{};

  @override
  Future<String?> read(String key) async {
    if (kIsWeb) {
      return _webMemoryFallback[key];
    }
    return _secureStorage.read(key: key);
  }

  @override
  Future<void> write(String key, String value) async {
    if (kIsWeb) {
      _webMemoryFallback[key] = value;
      return;
    }
    await _secureStorage.write(key: key, value: value);
  }

  @override
  Future<void> delete(String key) async {
    if (kIsWeb) {
      _webMemoryFallback.remove(key);
      return;
    }
    await _secureStorage.delete(key: key);
  }
}

/// Supabase LocalStorage adapter backed by PlatformTokenStorage:
/// uses encrypted Android Keystore storage on mobile and volatile memory-only
/// storage on Flutter Web (avoiding SharedPreferences/localStorage token persistence).
class SecureSupabaseLocalStorage extends LocalStorage {
  SecureSupabaseLocalStorage({
    TokenStorage? storage,
    this.sessionStorageKey = 'playspace_supabase_session',
  }) : _storage = storage ?? PlatformTokenStorage();

  final TokenStorage _storage;
  final String sessionStorageKey;

  @override
  Future<void> initialize() async {}

  @override
  Future<bool> hasAccessToken() async {
    final raw = await _storage.read(sessionStorageKey);
    return raw != null && raw.isNotEmpty;
  }

  @override
  Future<String?> accessToken() async {
    return _storage.read(sessionStorageKey);
  }

  @override
  Future<void> removePersistedSession() async {
    await _storage.delete(sessionStorageKey);
  }

  @override
  Future<void> persistSession(String persistSessionString) async {
    await _storage.write(sessionStorageKey, persistSessionString);
  }
}

/// Generates a CSPRNG cooperative clientSessionId when JWT `session_id` is absent.
String generateClientSessionId([Random? secureRandom]) {
  final rng = secureRandom ?? Random.secure();
  const hexChars = '0123456789abcdef';
  final buffer = StringBuffer('mob_');
  for (var i = 0; i < 32; i++) {
    buffer.write(hexChars[rng.nextInt(16)]);
  }
  return buffer.toString();
}
