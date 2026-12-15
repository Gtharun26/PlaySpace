import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;

enum WsConnectionStatus {
  disconnected,
  connecting,
  connected,
}

/// Computes bounded exponential backoff for WebSocket reconnects.
Duration computeReconnectDelay(int attempt, {int maxSeconds = 30}) {
  final clamped = attempt < 0 ? 0 : (attempt > 6 ? 6 : attempt);
  final seconds = min(maxSeconds, 1 << clamped);
  return Duration(seconds: seconds);
}

/// Socket.IO client wrapper targeting NestJS `/ws` namespace with explicit
/// JWT handshake payload, cooperative `clientSessionId`, dynamic token refresh
/// support on reconnects, and bounded exponential-backoff reconnection.
class PlayspaceWsClient {
  PlayspaceWsClient({required this.wsUrl});

  final String wsUrl;
  io.Socket? _socket;
  Timer? _reconnectTimer;
  int _reconnectAttempt = 0;
  bool _manualDisconnect = false;
  bool _forceDisconnected = false;
  String? _latestToken;
  String? _clientSessionId;
  String? Function()? _tokenProvider;
  final _statusController = StreamController<WsConnectionStatus>.broadcast();

  Stream<WsConnectionStatus> get statusStream => _statusController.stream;

  @visibleForTesting
  int get reconnectAttempt => _reconnectAttempt;

  @visibleForTesting
  bool get hasPendingReconnectTimer => _reconnectTimer?.isActive ?? false;

  @visibleForTesting
  String? get currentToken => _latestToken;

  void updateAccessToken(String accessToken) {
    _latestToken = accessToken;
    final current = _socket;
    if (current != null && _clientSessionId != null) {
      current.auth = <String, dynamic>{
        'token': accessToken,
        'clientSessionId': _clientSessionId,
      };
    }
  }

  /// Resolves the latest valid token prior to a Socket.IO reconnect attempt.
  @visibleForTesting
  String? resolveReconnectToken() {
    final fresh = _tokenProvider?.call();
    if (fresh != null && fresh.isNotEmpty) {
      _latestToken = fresh;
    }
    return _latestToken;
  }

  void connect({
    required String accessToken,
    required String clientSessionId,
    String? Function()? tokenProvider,
    void Function(String reason)? onForceDisconnect,
  }) {
    disconnect();
    _manualDisconnect = false;
    _forceDisconnected = false;
    _reconnectAttempt = 0;
    _latestToken = accessToken;
    _clientSessionId = clientSessionId;
    _tokenProvider = tokenProvider;
    _statusController.add(WsConnectionStatus.connecting);

    final socket = io.io(
      wsUrl,
      io.OptionBuilder()
          .setTransports(['websocket'])
          .disableAutoConnect()
          .disableReconnection()
          .setAuth(<String, dynamic>{
            'token': accessToken,
            'clientSessionId': clientSessionId,
          })
          .build(),
    );

    socket.onConnect((_) {
      _reconnectTimer?.cancel();
      _reconnectAttempt = 0;
      _statusController.add(WsConnectionStatus.connected);
    });

    socket.onDisconnect((_) {
      _statusController.add(WsConnectionStatus.disconnected);
      scheduleReconnect(() {
        if (!_manualDisconnect && !_forceDisconnected && _socket == socket) {
          final freshToken = resolveReconnectToken();
          if (freshToken == null || freshToken.isEmpty) {
            return;
          }
          socket.auth = <String, dynamic>{
            'token': freshToken,
            'clientSessionId': clientSessionId,
          };
          _statusController.add(WsConnectionStatus.connecting);
          socket.connect();
        }
      });
    });

    socket.onConnectError((_) {
      _statusController.add(WsConnectionStatus.disconnected);
      scheduleReconnect(() {
        if (!_manualDisconnect && !_forceDisconnected && _socket == socket) {
          final freshToken = resolveReconnectToken();
          if (freshToken == null || freshToken.isEmpty) {
            return;
          }
          socket.auth = <String, dynamic>{
            'token': freshToken,
            'clientSessionId': clientSessionId,
          };
          _statusController.add(WsConnectionStatus.connecting);
          socket.connect();
        }
      });
    });

    socket.on('system:force_disconnect', (dynamic payload) {
      _forceDisconnected = true;
      _reconnectTimer?.cancel();
      if (payload is Map && onForceDisconnect != null) {
        final data = payload['data'];
        final reason =
            data is Map ? (data['reason']?.toString() ?? 'REVOKED') : 'REVOKED';
        onForceDisconnect(reason);
      }
      disconnect();
    });

    _socket = socket;
    socket.connect();
  }

  @visibleForTesting
  void scheduleReconnect(VoidCallback onRetry) {
    if (_manualDisconnect || _forceDisconnected) {
      return;
    }
    if (_reconnectTimer?.isActive ?? false) {
      return;
    }
    final delay = computeReconnectDelay(_reconnectAttempt);
    _reconnectAttempt += 1;
    _reconnectTimer = Timer(delay, onRetry);
  }

  void disconnect() {
    _manualDisconnect = true;
    _reconnectTimer?.cancel();
    _reconnectTimer = null;
    final current = _socket;
    _socket = null;
    if (current != null) {
      current.dispose();
    }
    _statusController.add(WsConnectionStatus.disconnected);
  }

  void dispose() {
    disconnect();
    _statusController.close();
  }
}
