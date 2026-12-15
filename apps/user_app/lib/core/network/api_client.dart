import 'dart:convert';

import 'package:http/http.dart' as http;

class ApiException implements Exception {
  ApiException({
    required this.statusCode,
    required this.code,
    required this.message,
  });

  final int statusCode;
  final String code;
  final String message;

  @override
  String toString() => 'ApiException($statusCode $code): $message';
}

class PlayspaceUserProfile {
  const PlayspaceUserProfile({
    required this.id,
    required this.username,
    required this.displayName,
    required this.status,
    required this.roles,
    this.avatarUrl,
  });

  final String id;
  final String username;
  final String displayName;
  final String? avatarUrl;
  final String status;
  final List<String> roles;

  factory PlayspaceUserProfile.fromJson(Map<String, dynamic> json) {
    final rawRoles = json['roles'];
    return PlayspaceUserProfile(
      id: json['id'] as String,
      username: json['username'] as String,
      displayName: json['displayName'] as String,
      avatarUrl: json['avatarUrl'] as String?,
      status: json['status'] as String,
      roles: rawRoles is List
          ? rawRoles.map((e) => e.toString()).toList(growable: false)
          : const <String>[],
    );
  }
}

class PlayspaceApiClient {
  PlayspaceApiClient({
    required this.baseUrl,
    http.Client? httpClient,
  }) : _http = httpClient ?? http.Client();

  final String baseUrl;
  final http.Client _http;

  Future<Map<String, dynamic>> getHealth() async {
    return _request('GET', '/health');
  }

  Future<PlayspaceUserProfile> syncProfile({
    required String accessToken,
    String? clientSessionId,
  }) async {
    final data = await _request(
      'POST',
      '/auth/sync',
      accessToken: accessToken,
      clientSessionId: clientSessionId,
      body: <String, dynamic>{
        'clientSessionId': ?clientSessionId,
      },
    );
    return PlayspaceUserProfile.fromJson(data);
  }

  Future<PlayspaceUserProfile> getMyProfile(
    String accessToken, {
    String? clientSessionId,
  }) async {
    final data = await _request(
      'GET',
      '/users/me',
      accessToken: accessToken,
      clientSessionId: clientSessionId,
    );
    return PlayspaceUserProfile.fromJson(data);
  }

  Future<void> logoutSession({
    required String accessToken,
    required String clientSessionId,
  }) async {
    await _request(
      'POST',
      '/auth/logout',
      accessToken: accessToken,
      clientSessionId: clientSessionId,
      body: <String, dynamic>{'clientSessionId': clientSessionId},
    );
  }

  Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    String? accessToken,
    String? clientSessionId,
    Map<String, dynamic>? body,
  }) async {
    final normalizedBase = baseUrl.endsWith('/')
        ? baseUrl.substring(0, baseUrl.length - 1)
        : baseUrl;
    final uri = Uri.parse('$normalizedBase$path');
    final headers = <String, String>{
      'Accept': 'application/json',
      if (accessToken != null) 'Authorization': 'Bearer $accessToken',
      'x-client-session-id': ?clientSessionId,
      if (body != null) 'Content-Type': 'application/json',
    };

    late http.Response response;
    if (method == 'GET') {
      response = await _http.get(uri, headers: headers);
    } else if (method == 'POST') {
      response = await _http.post(
        uri,
        headers: headers,
        body: body != null ? jsonEncode(body) : null,
      );
    } else {
      throw ArgumentError('Unsupported HTTP method: $method');
    }

    if (response.statusCode == 204 || response.body.isEmpty) {
      return <String, dynamic>{};
    }

    final decoded = jsonDecode(response.body) as Map<String, dynamic>;
    final isSuccess = decoded['success'] == true;
    if (response.statusCode >= 400 || !isSuccess) {
      final err = decoded['error'] as Map<String, dynamic>?;
      throw ApiException(
        statusCode: response.statusCode,
        code: (err?['code'] as String?) ?? 'HTTP_ERROR',
        message: (err?['message'] as String?) ?? 'Request failed.',
      );
    }

    final data = decoded['data'];
    return data is Map<String, dynamic> ? data : <String, dynamic>{};
  }

  void dispose() {
    _http.close();
  }
}
