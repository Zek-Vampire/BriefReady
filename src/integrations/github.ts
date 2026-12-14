import {
  api,
  check,
  numeric,
  DeliveryAdapter,
  Destination,
  Transport,
  ExternalTask,
  ApprovedTask,
  RemoteError,
} from './contracts';
import { bytes, b64url } from './credentials';
import { nowUnix } from '../crypto';
import type { Env } from '../types';
const base = 'https://api.github.com';
const part = (x: unknown) => b64url(new TextEncoder().encode(JSON.stringify(x)));
export async function appJwt(env: Env) {
  const now = nowUnix(),
    data =
      part({ alg: 'RS256', typ: 'JWT' }) +
      '.' +
      part({ iat: now - 60, exp: now + 480, iss: env.GH_CLIENT_ID });
  const key = await crypto.subtle.importKey(
    'pkcs8',
    bytes(env.GH_PRIVATE_KEY!.replace(/-----[^-]+-----|\s/g, '')),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return (
    data +
    '.' +
    b64url(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(data))))
  );
}
function name(repo: any): string {
  check(
    typeof repo.full_name === 'string' &&
      /^[\w.-]+\/[\w.-]+$/.test(repo.full_name) &&
      !repo.full_name.split('/').some((s: string) => s === '.' || s === '..'),
  );
  return repo.full_name;
}
export function githubBody(t: ApprovedTask) {
  return {
    title: t.title,
    body: [
      t.description,
      ...t.criteria.map((x) => '- ' + x),
      '<!-- briefready-operation:' + t.operationId + ' -->',
    ].join('\n\n'),
  };
}
export class Github implements DeliveryAdapter {
  constructor(
    private env: Env,
    private send: Transport,
    private user?: string,
    private d?: Destination,
  ) {}
  async listDestinations() {
    const page = await api(this.send, base + '/user/installations?per_page=5', this.user);
    const items: Destination[] = [];
    let truncated = page.total_count > 5;
    for (const i of page.installations.slice(0, 5)) {
      if (
        i.suspended_at ||
        i.permissions?.issues !== 'write' ||
        (i.client_id && i.client_id !== this.env.GH_CLIENT_ID)
      )
        continue;
      const installation = numeric(i.id);
      const repos = await api(
        this.send,
        base + '/user/installations/' + installation + '/repositories?per_page=20',
        this.user,
      );
      truncated ||= repos.total_count > 20;
      for (const r of repos.repositories.slice(0, 20)) {
        if (!r.permissions?.admin || !r.has_issues || r.archived) continue;
        items.push({
          external_site: 'github.com',
          destination_id: numeric(r.id),
          installation,
          label: name(r),
          site_url: 'https://github.com',
          issue_type: 'Issue',
        });
      }
    }
    return { items, truncated };
  }
  async session() {
    const d = this.d!,
      jwt = await appJwt(this.env);
    const grant = await api(
      this.send,
      base + '/app/installations/' + numeric(d.installation) + '/access_tokens',
      jwt,
      { repository_ids: [Number(numeric(d.destination_id))], permissions: { issues: 'write' } },
    );
    if (!grant.token || !(Date.parse(grant.expires_at) > Date.now()) || grant.permissions?.issues !== 'write')
      throw new RemoteError(403);
    const repo = await api(this.send, base + '/repositories/' + d.destination_id, grant.token);
    if (numeric(repo.id) !== d.destination_id || repo.archived || !repo.has_issues)
      throw new RemoteError(403);
    const path = name(repo),
      url = base + '/repos/' + path + '/issues';
    return {
      call: (suffix: string, data?: unknown) => api(this.send, url + suffix, grant.token, data),
      parse: (r: any): ExternalTask => {
        check(
          !r.pull_request &&
            r.repository_url === base + '/repos/' + path &&
            ['open', 'closed'].includes(r.state) &&
            Number.isFinite(Date.parse(r.updated_at)),
        );
        return {
          id: numeric(r.id),
          key: numeric(r.number),
          url: 'https://github.com/' + path + '/issues/' + r.number,
          rawStatus: r.state,
          status: r.state === 'closed' ? 'done' : 'open',
          updatedAt: r.updated_at,
        };
      },
    };
  }
  async createTask(t: ApprovedTask) {
    const s = await this.session();
    return s.parse(await s.call('', githubBody(t)));
  }
  async getTask(id: string, key: string,operation?:string) {
    const s = await this.session(),
      raw=await s.call('/'+numeric(key)),r=s.parse(raw);
    if(operation)check(raw.performed_via_github_app?.client_id===this.env.GH_CLIENT_ID&&raw.body?.endsWith('<!-- briefready-operation:'+operation+' -->'),'Operation mismatch.',409)
    check(r.id === id);
    return r;
  }
  async reconcile(op: string) {
    const s = await this.session(),
      list = await s.call('?state=all&sort=created&direction=desc&per_page=50');
    return list
      .filter(
        (r: any) =>
          !r.pull_request &&
          r.performed_via_github_app?.client_id === this.env.GH_CLIENT_ID &&
          r.body?.endsWith('<!-- briefready-operation:' + op + ' -->'),
      )
      .map(s.parse);
  }
}
