import 'package:flutter/foundation.dart';
import '../../../core/network/api_client.dart';

enum AuthSessionStatus {
  unauthenticated,
  loading,
  authenticated,
}

@immutable
class AuthState {
  const AuthState({
    required this.status,
    this.accessToken,
    this.clientSessionId,
    this.profile,
    this.errorMessage,
  });

  const AuthState.unauthenticated({String? errorMessage})
      : this(
          status: AuthSessionStatus.unauthenticated,
          errorMessage: errorMessage,
        );

  final AuthSessionStatus status;
  final String? accessToken;
  final String? clientSessionId;
  final PlayspaceUserProfile? profile;
  final String? errorMessage;

  AuthState copyWith({
    AuthSessionStatus? status,
    String? accessToken,
    String? clientSessionId,
    PlayspaceUserProfile? profile,
    String? errorMessage,
  }) {
    return AuthState(
      status: status ?? this.status,
      accessToken: accessToken ?? this.accessToken,
      clientSessionId: clientSessionId ?? this.clientSessionId,
      profile: profile ?? this.profile,
      errorMessage: errorMessage,
    );
  }
}
