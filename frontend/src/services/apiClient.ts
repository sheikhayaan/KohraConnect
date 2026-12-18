import type { ApiErrorBody } from '../types/contracts';

export class ApiClientError extends Error {
  readonly status: number;
  readonly details: string[];
  readonly traceId?: string;
  readonly isNetworkError: boolean;

  constructor(
    message: string,
    opts: {
      status: number;
      details?: string[];
      traceId?: string;
      isNetworkError?: boolean;
    },
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = opts.status;
    this.details = opts.details ?? [];
    this.traceId = opts.traceId;
    this.isNetworkError = opts.isNetworkError ?? false;
  }
}

export async function requestJson<T>(
  baseUrl: string,
  path: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<T> {
  const { timeoutMs = 10000, headers, ...rest } = init;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;

  try {
    const response = await fetch(`${normalizedBase}${normalizedPath}`, {
      ...rest,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
    });

    const rawText = await response.text();
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const errBody = (parsed && typeof parsed === 'object' ? parsed : {}) as Partial<ApiErrorBody>;
      throw new ApiClientError(errBody.error || `HTTP ${response.status} request failed.`, {
        status: response.status,
        details: Array.isArray(errBody.details) ? errBody.details : [],
        traceId: errBody.trace_id,
      });
    }

    return parsed as T;
  } catch (err) {
    if (err instanceof ApiClientError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiClientError('Request timed out while contacting KohraConnect API.', {
        status: 0,
        isNetworkError: true,
      });
    }
    throw new ApiClientError(
      err instanceof Error ? err.message : 'Network error while contacting KohraConnect API.',
      { status: 0, isNetworkError: true },
    );
  } finally {
    window.clearTimeout(timer);
  }
}
