import { getAdminPublicConfig } from '../config/env';
import type {
  ApiErrorEnvelope,
  ApiSuccessEnvelope,
  HealthStatus,
  UserProfile,
} from '../types/admin';

export class AdminApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AdminApiError';
  }
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    accessToken?: string;
    clientSessionId?: string | null;
    body?: unknown;
  } = {},
): Promise<T> {
  const { apiBaseUrl } = getAdminPublicConfig();
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }
  if (options.clientSessionId) {
    headers['x-client-session-id'] = options.clientSessionId;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${apiBaseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const parsed = (await response.json()) as
    | ApiSuccessEnvelope<T>
    | ApiErrorEnvelope;

  if (!response.ok || !parsed.success) {
    const errPayload = parsed as ApiErrorEnvelope;
    throw new AdminApiError(
      response.status,
      errPayload?.error?.code ?? 'HTTP_ERROR',
      errPayload?.error?.message ?? 'Request failed.',
    );
  }

  return parsed.data;
}

export const adminApi = {
  getHealth: () => apiRequest<HealthStatus>('/health'),
  getMe: (accessToken: string, clientSessionId?: string | null) =>
    apiRequest<UserProfile>('/users/me', { accessToken, clientSessionId }),
  syncProfile: (accessToken: string, clientSessionId: string) =>
    apiRequest<UserProfile>('/auth/sync', {
      method: 'POST',
      accessToken,
      clientSessionId,
      body: { clientSessionId },
    }),
  logoutSession: (accessToken: string, clientSessionId: string) =>
    apiRequest<{ revokedSessionKey: string }>('/auth/logout', {
      method: 'POST',
      accessToken,
      clientSessionId,
      body: { clientSessionId },
    }),
};
