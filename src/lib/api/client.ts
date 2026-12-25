export interface HealthResponse {
  ok: boolean;
  service: string;
  environment: string;
  database: 'connected' | 'not_configured';
  githubConfigured: boolean;
  timestamp: string;
}

export interface AuthStatusResponse {
  configured: boolean;
  authenticated: boolean;
  state: 'configuration_required' | 'unauthenticated' | 'session_expired' | 'authenticated';
  userLogin?: string;
  expiresAt?: string;
  csrfToken?: string;
  message?: string;
}

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  errorCode?: string;
  errorMessage?: string;
  mode: 'live' | 'mock';
}

export interface ApiClientOptions {
  baseUrl?: string;
  mockMode?: boolean;
}

/**
 * Centralized frontend API client for the Cloudflare Worker backend.
 * Mock mode is strictly explicit and never impersonates a live connected service.
 */
export function createApiClient(options: ApiClientOptions = {}) {
  const baseUrl = (options.baseUrl ?? '/api').replace(/\/+$/, '');
  const mockMode = Boolean(options.mockMode);

  async function request<T>(
    path: string,
    init: RequestInit = {}
  ): Promise<ApiResult<T>> {
    if (mockMode) {
      return {
        ok: false,
        status: 0,
        errorCode: 'MOCK_MODE_ACTIVE',
        errorMessage: 'Running in explicit mock mode; no live backend request was sent.',
        mode: 'mock',
      };
    }

    try {
      const response = await fetch(`${baseUrl}${path}`, {
        ...init,
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...(init.headers ?? {}),
        },
      });

      const payload = (await response.json().catch(() => null)) as
        | (T & { error?: string; message?: string })
        | null;

      if (!response.ok) {
        return {
          ok: false,
          status: response.status,
          errorCode:
            payload?.error ??
            (response.status === 401 ? 'SESSION_EXPIRED' : 'API_ERROR'),
          errorMessage:
            payload?.message ??
            (response.status === 401
              ? 'Authentication required or session expired.'
              : `Backend request failed (HTTP ${response.status}).`),
          mode: 'live',
        };
      }

      return {
        ok: true,
        status: response.status,
        data: payload as T,
        mode: 'live',
      };
    } catch {
      return {
        ok: false,
        status: 0,
        errorCode: 'NETWORK_ERROR',
        errorMessage:
          'Unable to reach the Cloudflare Worker API. Running in static frontend mode.',
        mode: 'live',
      };
    }
  }

  return {
    isMockMode: mockMode,
    getHealth: () => request<HealthResponse>('/health', { method: 'GET' }),
    getAuthStatus: () => request<AuthStatusResponse>('/auth/status', { method: 'GET' }),
    logout: (csrfToken: string) =>
      request<{ ok: boolean }>('/auth/logout', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken },
      }),
    getSettings: () =>
      request<{
        settings: {
          defaultBranch: string;
          requireExplicitConfirm: boolean;
          updatedAt: string;
        };
      }>('/settings', { method: 'GET' }),
  };
}
