export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
    this.name = "ApiError";
  }
}

let sessionCsrfToken: string | null = null;
let sessionGeneration = 0;

export function invalidateSessionSecurity() {
  sessionCsrfToken = null;
  sessionGeneration++;
}

const PUBLIC_CREDENTIAL_PATHS = new Set([
  "/api/v1/account/signup",
  "/api/v1/account/signin",
  "/api/v1/account/demo",
  "/api/v1/account/recovery/reset",
]);
const ROTATES_SESSION_PATHS = new Set([
  ...PUBLIC_CREDENTIAL_PATHS,
  "/api/v1/account/password",
  "/api/v1/account/signout",
]);

export const SESSION_CHECK_EVENT = "briefready:check-session";

function checkSession(status: number, code: unknown, path: string) {
  if (status !== 401 && code !== "csrf_invalid") return;
  invalidateSessionSecurity();
  if (!PUBLIC_CREDENTIAL_PATHS.has(path)) window.dispatchEvent(new Event(SESSION_CHECK_EVENT));
}

function decodeResponse(raw: string, contentType: string | null, status: number): any {
  if (status === 204 || status === 205) return null;
  if (contentType?.split(";")[0].trim().toLowerCase() === "application/json") {
    try {
      const data = JSON.parse(raw);
      if (data !== null && typeof data === "object") return data;
    } catch {}
  }
  if (status < 200 || status >= 300) return {};
  throw new ApiError("The server returned an unreadable response.", status, "invalid_response");
}

async function readResponse(path: string, options: RequestInit, signal?: AbortSignal) {
  const controller = new AbortController();
  const write = !["GET", "HEAD", "OPTIONS"].includes(options.method ?? "GET");
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const timer = setTimeout(abort, 45_000);
  try {
    const response = await fetch(path, { ...options, signal: controller.signal });
    const raw = options.method === "HEAD" ? "" : await response.text();
    const data = options.method === "HEAD" ? null : decodeResponse(raw, response.headers.get("content-type"), response.status);
    return { response, data };
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof ApiError) {
      if (write && error.code === "invalid_response") {
        throw new ApiError(error.message + " Check whether your change was saved before trying again.", error.status, error.code);
      }
      throw error;
    }
    const message = controller.signal.aborted ? "The request timed out." : "The server could not be reached.";
    throw new ApiError(message + (write ? " Check whether your change was saved before trying again." : " Check your connection and try again."), 0);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

async function csrfToken(signal?: AbortSignal): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (sessionCsrfToken) return sessionCsrfToken;
    const generation = sessionGeneration;
    const path = "/api/v1/account/csrf";
    const { response, data } = await readResponse(path, {
      credentials: "same-origin",
      cache: "no-store",
    }, signal);
    checkSession(response.status, data?.code, path);
    if (!response.ok || typeof data?.token !== "string") {
      throw new ApiError(
        typeof data?.detail === "string" ? data.detail : "Your session security token is unavailable. Sign in again.",
        response.status,
        data?.code,
      );
    }
    if (generation === sessionGeneration) {
      sessionCsrfToken = data.token;
      return data.token;
    }
  }
  throw new ApiError("Your session changed while loading its security token. Try the action again.", 409, "session_changed");
}

export async function apiRequest(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<any> {
  method = method.toUpperCase();
  const unsafe = !["GET", "HEAD", "OPTIONS"].includes(method);
  const publicCredential = PUBLIC_CREDENTIAL_PATHS.has(path);
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (unsafe && !publicCredential) headers["X-CSRF-Token"] = await csrfToken(signal);
  const { response, data } = await readResponse(path, {
    method,
    credentials: publicCredential && path.endsWith("/recovery/reset") ? "omit" : "same-origin",
    cache: "no-store",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  }, signal);
  checkSession(response.status, data?.code, path);
  if (!response.ok) {
    throw new ApiError(
      typeof data?.detail === "string" ? data.detail : data?.error?.message || `The request could not be completed (HTTP ${response.status}). Try again or check the server connection.`,
      response.status,
      data?.code,
    );
  }
  if (ROTATES_SESSION_PATHS.has(path)) invalidateSessionSecurity();
  return data;
}

export async function apiUploadRequest(path: string, file: File, onProgress?: (percent: number) => void, signal?: AbortSignal): Promise<any> {
  const token = await csrfToken(signal);
  if (signal?.aborted) throw new DOMException("Upload cancelled.", "AbortError");
  const response = await new Promise<XMLHttpRequest>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", path);
    xhr.withCredentials = true;
    xhr.timeout = 90_000;
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("X-CSRF-Token", token);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    const abort = () => xhr.abort();
    signal?.addEventListener("abort", abort, { once: true });
    xhr.onloadend = () => signal?.removeEventListener("abort", abort);
    xhr.onload = () => resolve(xhr);
    xhr.onerror = () => reject(new ApiError("Upload failed. Check the connection; submit again only after confirming whether it completed.", 0));
    xhr.ontimeout = xhr.onabort = () => reject(new ApiError("Upload interrupted. Check the source library before uploading again.", 0));
    xhr.send(file);
  });
  let data;
  try {
    data = decodeResponse(response.responseText, response.getResponseHeader("content-type"), response.status);
  } catch {
    throw new ApiError("The upload result could not be read. Check the source library before uploading again.", response.status, "invalid_response");
  }
  checkSession(response.status, data?.code, path);
  if (response.status < 200 || response.status >= 300) {
    throw new ApiError(typeof data?.detail === "string" ? data.detail : `Upload failed (${response.status}).`, response.status, data.code);
  }
  return data;
}
