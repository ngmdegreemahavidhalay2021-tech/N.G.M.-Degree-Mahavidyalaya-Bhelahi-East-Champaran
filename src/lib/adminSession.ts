const ADMIN_TOKEN_STORAGE_KEY = 'admin_session_token';

// In-memory fallback so auth continues working within the active tab
// even if iframe/browser privacy rules block or partition localStorage.
let inMemoryAdminToken: string | null = null;
let lastExpiredDispatchAt = 0;

function normalizeToken(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return null;
  return trimmed;
}

export function getAdminSessionToken(): string | null {
  if (inMemoryAdminToken) {
    return inMemoryAdminToken;
  }
  if (typeof window === 'undefined') return null;
  try {
    const stored = normalizeToken(window.localStorage.getItem(ADMIN_TOKEN_STORAGE_KEY));
    if (stored) {
      inMemoryAdminToken = stored;
      return stored;
    }
  } catch {
    // Ignore storage access errors in restricted iframe contexts
  }
  return null;
}

export function setAdminSessionToken(token: string | null | undefined): void {
  const clean = normalizeToken(token);
  inMemoryAdminToken = clean;
  if (typeof window === 'undefined') return;
  try {
    if (clean) {
      window.localStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, clean);
    } else {
      window.localStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors; in-memory token remains active for this tab
  }
}

export function clearAdminSessionToken(): void {
  setAdminSessionToken(null);
}

export function getAdminAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = getAdminSessionToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extra,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
    headers['X-Admin-Session'] = token;
  }
  return headers;
}

export function dispatchAdminSessionExpired(message?: string): void {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  // Avoid flooding duplicate logout events when Promise.allSettled runs parallel requests
  if (now - lastExpiredDispatchAt < 1500) return;
  lastExpiredDispatchAt = now;
  window.dispatchEvent(
    new CustomEvent('ngm-admin-session-expired', {
      detail: {
        message: message || 'Your administrator session has expired. Please sign in again.',
      },
    })
  );
}
