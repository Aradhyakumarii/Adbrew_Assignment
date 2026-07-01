// todoApi.js
// Thin wrapper around the Django TODO endpoints. Keeping this separate from
// App.js means components deal with data, not with fetch/URL/error-shape
// details — and it gives us one place to change the base URL, add auth
// headers, handle network failures, or add timeouts without touching UI code.

const API_BASE_URL = process.env.REACT_APP_API_BASE_URL || 'http://localhost:8000';
const DEFAULT_TIMEOUT_MS = 10000;

// Set this to true if your Django backend uses session auth and requires
// APPEND_SLASH-style trailing slashes on all routes. Mismatches here cause
// silent 301 redirects that drop POST/PUT bodies in some browsers.
const TRAILING_SLASH = true;

class TodoApiError extends Error {
  constructor(message, status, details = null) {
    super(message);
    this.name = 'TodoApiError';
    this.status = status; // 0 = network/timeout error, no HTTP response
    this.details = details;
  }
}

function buildUrl(path) {
  const base = API_BASE_URL.replace(/\/+$/, '');
  let cleanPath = `/${path.replace(/^\/+/, '')}`;
  if (TRAILING_SLASH && !cleanPath.endsWith('/')) {
    cleanPath += '/';
  }
  return `${base}${cleanPath}`;
}

async function parseJsonSafely(response) {
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    return null;
  }
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function getCsrfToken() {
  // Django's default CSRF cookie name. Adjust if CSRF_COOKIE_NAME is
  // customized server-side, or remove entirely if using token/JWT auth.
  const match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

/**
 * Core request helper. Centralizes:
 * - network failure handling (fetch throws TypeError, not an HTTP error)
 * - timeouts via AbortController
 * - optional caller-supplied AbortSignal (for unmount cleanup)
 * - CSRF header injection for mutating requests
 * - consistent TodoApiError shape for every failure mode
 */
async function request(path, { method = 'GET', body, signal, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);

  // If the caller passed their own signal (e.g. tied to component unmount),
  // forward its abort into our controller too.
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  }

  const headers = { 'Content-Type': 'application/json' };
  const isMutating = method !== 'GET' && method !== 'HEAD';
  if (isMutating) {
    const csrfToken = getCsrfToken();
    if (csrfToken) headers['X-CSRFToken'] = csrfToken;
  }

  let response;
  try {
    response = await fetch(buildUrl(path), {
      method,
      headers,
      credentials: 'include', // send session/CSRF cookies
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timeoutId);
    if (err?.name === 'AbortError') {
      // Distinguish "we timed out" from "caller cancelled us on purpose"
      if (signal?.aborted) throw err; // let intentional cancellation propagate as-is
      throw new TodoApiError('Request timed out', 0);
    }
    throw new TodoApiError('Network error — check your connection', 0, { cause: err });
  }
  clearTimeout(timeoutId);

  if (!response.ok) {
    const errorBody = await parseJsonSafely(response);
    throw new TodoApiError(
      errorBody?.error || errorBody?.detail || `Request failed (status ${response.status})`,
      response.status,
      errorBody
    );
  }

  if (response.status === 204) return null; // No Content
  return parseJsonSafely(response);
}

export async function fetchTodos({ signal } = {}) {
  const data = await request('todos', { method: 'GET', signal });
  return data ?? [];
}

export async function createTodo(text, { signal } = {}) {
  const trimmed = (text ?? '').trim();
  if (!trimmed) {
    throw new TodoApiError('Todo text cannot be empty', 400);
  }
  return request('todos', { method: 'POST', body: { text: trimmed }, signal });
}

export async function updateTodo(id, updates, { signal } = {}) {
  if (id === undefined || id === null) {
    throw new TodoApiError('Todo id is required', 400);
  }
  return request(`todos/${id}`, { method: 'PATCH', body: updates, signal });
}

export async function deleteTodo(id, { signal } = {}) {
  if (id === undefined || id === null) {
    throw new TodoApiError('Todo id is required', 400);
  }
  await request(`todos/${id}`, { method: 'DELETE', signal });
  return true;
}

export { TodoApiError };