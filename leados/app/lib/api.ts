/** Thin typed fetch client. Access token lives in memory only; the refresh cookie is HttpOnly. */
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
let onAuthLost: (() => void) | null = null;

export const setAccessToken = (t: string | null) => { accessToken = t; };
export const getAccessToken = () => accessToken;
export const setAuthLostHandler = (fn: (() => void) | null) => { onAuthLost = fn; };

export async function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const r = await fetch(`${API_URL}/api/v1/auth/refresh`, { method: "POST", credentials: "include" });
      if (!r.ok) return false;
      const j = await r.json();
      accessToken = j.data.accessToken;
      return true;
    } catch {
      return false;
    } finally {
      setTimeout(() => { refreshing = null; }, 0);
    }
  })();
  return refreshing;
}

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown; query?: Record<string, string | number | undefined> } = {}, retry = true): Promise<T> {
  const url = new URL(`${API_URL}/api/v1${path}`);
  for (const [k, v] of Object.entries(init.query ?? {})) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  const res = await fetch(url, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    credentials: "include",
    headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  if (res.status === 401 && retry && !path.startsWith("/auth/login")) {
    if (await refreshSession()) return api<T>(path, init, false);
    onAuthLost?.();
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const e = json.error ?? {};
    throw new ApiError(res.status, e.code ?? "ERROR", e.message ?? res.statusText, e.details);
  }
  return json as T;
}

export const get = <T,>(path: string, query?: Record<string, string | number | undefined>) => api<{ data: T; page?: { limit: number; offset: number; total: number }; meta?: Record<string, unknown> }>(path, { query });
export const post = <T,>(path: string, body?: unknown) => api<{ data: T; meta?: Record<string, unknown> }>(path, { method: "POST", body: body ?? {} });
export const put = <T,>(path: string, body: unknown) => api<{ data: T }>(path, { method: "PUT", body });
export const patch = <T,>(path: string, body: unknown) => api<{ data: T }>(path, { method: "PATCH", body });
export const del = (path: string, query?: Record<string, string>) => api<void>(path, { method: "DELETE", query });

export async function downloadCsv(path: string, filename: string) {
  const res = await fetch(`${API_URL}/api/v1${path}`, { credentials: "include", headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {} });
  if (!res.ok) throw new ApiError(res.status, "ERROR", "Export failed");
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}
