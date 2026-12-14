import { HttpError } from '../services';
import type { Env } from '../types';
export type Provider = 'github' | 'jira';
export type DeliveryStatus = 'open' | 'in_progress' | 'done' | 'unknown' | 'deleted';
export interface ApprovedTask {
  requirementId: string;
  approvedHash: string;
  operationId: string;
  title: string;
  description: string;
  criteria: string[];
  revision: string | null;
}
export interface ExternalTask {
  id: string;
  key: string;
  url: string;
  rawStatus: string;
  status: DeliveryStatus;
  updatedAt: string | null;
}
export interface Destination {
  external_site: string;
  destination_id: string;
  installation: string;
  label: string;
  site_url: string;
  issue_type: string;
}
export interface DestinationPage {
  items: Destination[];
  truncated: boolean;
}
export interface Connection extends Destination {
  id: string;
  provider: Provider;
  organization_id: string;
  project: string;
  state: string;
  version: number;
}
export interface DeliveryAdapter {
  listDestinations(): Promise<DestinationPage>;
  createTask(task: ApprovedTask): Promise<ExternalTask>;
  getTask(id: string, key: string): Promise<ExternalTask>;
  reconcile(operationId: string): Promise<ExternalTask[]>;
}
export type Transport = (url: string, init: RequestInit) => Promise<Response>;
export class RemoteError extends HttpError {
  constructor(
    public remote = 0,
    public delay = 60,
  ) {
    super(
      remote === 429 ? 429 : 503,
      remote === 429
        ? 'Provider busy. Wait before retrying.'
        : 'Provider unavailable or access changed. Check connection and reconcile before retrying.',
    );
  }
}
export function check(ok: unknown, message = 'Invalid delivery request.', status = 422): asserts ok {
  if (!ok) throw new HttpError(status, message);
}
export function numeric(n: unknown) {
  check(
    (typeof n === 'string' || Number.isSafeInteger(n)) && /^[1-9]\d{0,18}$/.test(String(n)),
    'Invalid provider identifier.',
  );
  return String(n);
}
export function configured(e: Env, p: Provider) {
  return !!(
    e.DELIVERY_ORIGIN &&
    /^https:\/\/[a-z0-9.-]+$/.test(e.DELIVERY_ORIGIN) &&
    e.DELIVERY_KEY_ID &&
    /^[a-f0-9]{64}$/i.test(e.DELIVERY_KEY || '') &&
    e.DELIVERY_KEY!.toLowerCase() !== e.BRIEFREADY_CSRF_SECRET?.toLowerCase() &&
    (p === 'github'
      ? e.GH_CLIENT_ID && e.GH_CLIENT_SECRET && e.GH_PRIVATE_KEY && e.GH_WEBHOOK_SECRET
      : e.JIRA_CLIENT_ID && e.JIRA_CLIENT_SECRET)
  );
}
export async function bounded(body: ReadableStream | null, max = 262144) {
  const reader = body?.getReader();
  check(reader, 'Missing body.', 400);
  const bytes = new Uint8Array(max);
  let offset = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.length > max) {
      await reader.cancel();
      throw new HttpError(413, 'Body too large.');
    }
    bytes.set(value, offset);
    offset += value.length;
  }
  return bytes.slice(0, offset);
}
export async function api(
  send: Transport,
  url: string,
  token?: string,
  data?: unknown,
  method = data ? 'POST' : 'GET',
): Promise<any> {
  const u = new URL(url);
  check(
    [
      'https://github.com',
      'https://api.github.com',
      'https://api.atlassian.com',
      'https://auth.atlassian.com',
    ].includes(u.origin) &&
      !u.username &&
      !u.password,
  );
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), 8000);
  try {
    const r = await send(url, {
      method,
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'BriefReady',
        'Content-Type': 'application/json',
        ...(u.host === 'api.github.com' ? { 'X-GitHub-Api-Version': '2026-03-10' } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    if (!r.ok) {
      const wait = r.headers.get('retry-after');
      const delay = wait ? Number(wait) || Math.ceil((Date.parse(wait) - Date.now()) / 1000) : 60;
      throw new RemoteError(
        r.status === 403 && wait ? 429 : r.status,
        Math.max(10, Math.min(3600, delay || 60)),
      );
    }
    if (r.status === 204) return null;
    return JSON.parse(new TextDecoder().decode(await bounded(r.body, 524288)));
  } catch (err) {
    if (err instanceof RemoteError) throw err;
    throw new RemoteError();
  } finally {
    clearTimeout(timer);
  }
}
