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
  "/api/v1/account/recovery/reset",
]);
const ROTATES_SESSION_PATHS = new Set([
  ...PUBLIC_CREDENTIAL_PATHS,
  "/api/v1/account/password",
  "/api/v1/account/signout",
]);

async function csrfToken(): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (sessionCsrfToken) return sessionCsrfToken;
    const generation = sessionGeneration;
    const response = await fetch("/api/v1/account/csrf", {
      credentials: "same-origin",
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || typeof data.token !== "string") {
      throw new ApiError(
        typeof data.detail === "string" ? data.detail : "Your session security token is unavailable. Sign in again.",
        response.status,
        data.code,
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
  const unsafe = !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());
  const publicCredential = PUBLIC_CREDENTIAL_PATHS.has(path);
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (unsafe && !publicCredential) headers["X-CSRF-Token"] = await csrfToken();
  const response = await fetch(path, {
    signal,
    method,
    credentials: publicCredential && path.endsWith("/recovery/reset") ? "omit" : "same-origin",
    cache: "no-store",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 || data.code === "csrf_invalid") invalidateSessionSecurity();
  if (!response.ok) {
    throw new ApiError(
      typeof data.detail === "string" ? data.detail : data.error?.message || "The request could not be completed. Check the fields and try again.",
      response.status,
      data.code,
    );
  }
  if (ROTATES_SESSION_PATHS.has(path)) invalidateSessionSecurity();
  return data;
}

export async function apiUploadRequest(path: string, file: File, onProgress?: (percent: number) => void): Promise<any> {
  const token = await csrfToken();
  const response = await new Promise<XMLHttpRequest>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", path);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("X-CSRF-Token", token);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => resolve(xhr);
    xhr.onerror = () => reject(new ApiError("Upload failed. Check the connection; submit again only after confirming whether it completed.", 0));
    xhr.send(file);
  });
  const data = JSON.parse(response.responseText || "{}");
  if (response.status === 401 || data.code === "csrf_invalid") invalidateSessionSecurity();
  if (response.status < 200 || response.status >= 300) {
    throw new ApiError(typeof data.detail === "string" ? data.detail : `Upload failed (${response.status}).`, response.status, data.code);
  }
  return data;
}
