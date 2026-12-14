import {atomicMutation,MutationPrecondition} from '../mutations'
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
  Connection,
} from './contracts';
import { seal, unseal } from './credentials';
import { nowUnix } from '../crypto';
import type { Env } from '../types';
export const jiraScopes = ['read:jira-work', 'write:jira-work', 'read:jira-user'];
export async function grant(e: Env, send: Transport, fields: object) {
  const r = await api(send, 'https://auth.atlassian.com/oauth/token', undefined, {
    client_id: e.JIRA_CLIENT_ID,
    client_secret: e.JIRA_CLIENT_SECRET,
    ...fields,
  });
  check(
    typeof r.access_token === 'string' &&
      r.access_token &&
      typeof r.refresh_token === 'string' &&
      r.refresh_token &&
      Number.isInteger(r.expires_in) &&
      r.expires_in > 60,
    'Incomplete Jira grant.',
    503,
  );
  return { token: r.access_token, refresh: r.refresh_token, expires: nowUnix() + r.expires_in };
}
export async function jiraToken(e: Env, c: Connection, send: Transport, guards:MutationPrecondition[]=[]) {
  const row = await e.DB.prepare('SELECT * FROM delivery_credentials WHERE connection_id=?')
    .bind(c.id)
    .first<any>();
  check(row, 'Reconnect Jira.', 409);
  const secrets = await unseal(e, c, 'jira', row.sealed);
  if (row.expires > nowUnix() + 90) return secrets.token;
  if (row.lease) {
    if (row.lease <= nowUnix()) throw new RemoteError(401);
    throw new RemoteError(429);
  }
  const connection={sql:"SELECT 1 FROM delivery_connections WHERE id=? AND state='active' AND version=?",values:[c.id,c.version]}
  try{
    await atomicMutation(e.DB,'SELECT 1 FROM delivery_credentials WHERE connection_id=? AND sealed=? AND lease=0',[c.id,row.sealed],
    [e.DB.prepare('UPDATE delivery_credentials SET lease=unixepoch()+60 WHERE connection_id=?').bind(c.id)],[connection,...guards])
  }catch{throw new RemoteError(429)}
  try {
    const next = await grant(e, send, { grant_type: 'refresh_token', refresh_token: secrets.refresh });
    await atomicMutation(e.DB,'SELECT 1 FROM delivery_credentials WHERE connection_id=? AND sealed=? AND lease>unixepoch()',[c.id,row.sealed],
    [e.DB.prepare('UPDATE delivery_credentials SET sealed=?,expires=?,lease=0 WHERE connection_id=?')
      .bind(await seal(e,c,'jira',next),next.expires,c.id)],[connection,...guards])
    return next.token;
  } catch {
    throw new RemoteError(401);
  }
}
const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
export function jiraBody(d: Destination, t: ApprovedTask) {
  return {
    fields: {
      project: { id: d.destination_id },
      issuetype: { id: d.issue_type },
      summary: t.title,
      description: {
        version: 1,
        type: 'doc',
        content: [t.description, ...t.criteria, 'BriefReady operation: ' + t.operationId].map(paragraph),
      },
    },
    properties: [{ key: 'briefready.operation', value: { id: t.operationId } }],
  };
}
export class Jira implements DeliveryAdapter {
  constructor(
    private send: Transport,
    private token: string,
    private d?: Destination,
    private hooks=false,
  ) {}
  private call(path: string, data?: object, site = this.d?.external_site) {
    check(site && /^[0-9a-f-]{36}$/i.test(site));
    return api(
      this.send,
      'https://api.atlassian.com/ex/jira/' + site + '/rest/api/3' + path,
      this.token,
      data,
    );
  }
  async listDestinations() {
    const sites = await api(
      this.send,
      'https://api.atlassian.com/oauth/token/accessible-resources',
      this.token,
    );
    let truncated = sites.length > 3;
    const items: Destination[] = [];
    for (const s of sites.slice(0, 3)) {
      if (
        (this.hooks&&!s.scopes?.includes("manage:jira-webhook"))||!jiraScopes.every((k) => s.scopes?.includes(k)) ||
        !/^https:\/\/[a-z0-9-]+\.atlassian\.net$/.test(s.url)
      )
        continue;
      const page = await this.call('/project/search?maxResults=5', undefined, s.id);
      truncated ||= !page.isLast;
      for (const p of page.values.slice(0, 5)) {
        const types = await this.call(
          '/issue/createmeta/' + numeric(p.id) + '/issuetypes?maxResults=20',
          undefined,
          s.id,
        );
        truncated ||= types.total > 20;
        for (const t of types.issueTypes.slice(0, 20)) {
          if (!t.subtask)
            items.push({
              external_site: s.id,
              destination_id: numeric(p.id),
              installation: '',
              site_url: s.url,
              issue_type: numeric(t.id),
              label: (s.url.slice(8) + ' / ' + p.key + ' / ' + t.name).slice(0, 150),
            });
        }
      }
    }
    return { items, truncated };
  }
  async fields() {
    const d = this.d!,
      page = await this.call(
        '/issue/createmeta/' +
          numeric(d.destination_id) +
          '/issuetypes/' +
          numeric(d.issue_type) +
          '?maxResults=100',
      );
    const fields = page.fields;
    check(
      page.total <= fields.length &&
        fields.some((x: any) => x.fieldId === 'description') &&
        !fields.some(
          (x: any) =>
            x.required &&
            !x.hasDefaultValue &&
            !['summary', 'description', 'issuetype', 'project'].includes(x.fieldId),
        ),
      'Jira requires unsupported fields or does not allow descriptions.',
    );
  }
  parse(r: any): ExternalTask {
    const f = r.fields,
      cat = f.status?.statusCategory?.key;
    check(
      numeric(f.project.id) === this.d!.destination_id &&
        /^[A-Z][A-Z0-9_]*-\d+$/.test(r.key) &&
        Number.isFinite(Date.parse(f.updated)),
    );
    return {
      id: numeric(r.id),
      key: r.key,
      url: this.d!.site_url + '/browse/' + r.key,
      rawStatus: String(f.status?.name || '').slice(0, 80),
      status:
        cat === 'done'
          ? 'done'
          : cat === 'indeterminate'
            ? 'in_progress'
            : cat === 'new'
              ? 'open'
              : 'unknown',
      updatedAt: f.updated,
    };
  }
  async createTask(t: ApprovedTask) {
    await this.fields();
    const r = await this.call('/issue', jiraBody(this.d!, t));
    check(/^[A-Z][A-Z0-9_]*-\d+$/.test(r.key));
    try {
      return await this.getTask(numeric(r.id));
    } catch {
      throw new RemoteError();
    }
  }
  async getTask(id: string,_key?:string,operation?:string) {
    const raw=await this.call('/issue/'+numeric(id)+'?fields=project,status,updated'+(operation?'&properties=briefready.operation':''))
    if(operation)check(raw.properties?.['briefready.operation']?.id===operation,'Operation mismatch.',409)
    const r=this.parse(raw)
    check(r.id === id);
    return r;
  }
  async reconcile(op: string) {
    const me = await this.call('/myself');
    const r = await this.call('/search/jql', {
      jql: 'project = ' + numeric(this.d!.destination_id) + ' ORDER BY created DESC',
      maxResults: 50,
      fields: ['project', 'status', 'updated', 'creator'],
      properties: ['briefready.operation'],
    });
    return r.issues
      .filter(
        (x: any) =>
          me.accountId &&
          x.fields.creator?.accountId === me.accountId &&
          x.properties?.['briefready.operation']?.id === op,
      )
      .map((x: any) => this.parse(x));
  }
}

// Transport primitives only. There is deliberately no runtime path to register a
// receiver before the 3LO bearer token profile has been independently verified.
export class JiraWebhookAdmin {
  constructor(
    private send: Transport,
    private token: string,
    private destination: Destination,
    private env: Env,
 private routing?:string,
  ) {}
  private request(method: string, body?: object, suffix = '') {
    const site = this.destination.external_site;
    check(/^[0-9a-f-]{36}$/i.test(site));
    return api(
      this.send,
      'https://api.atlassian.com/ex/jira/' + site + '/rest/api/3/webhook' + suffix,
      this.token,
      body,
      method,
    );
  }
  get callback(){return this.env.DELIVERY_ORIGIN+'/api/integrations/webhooks/jira'+(this.routing?'?route='+this.routing:'')}
  get filter(){return 'project = '+numeric(this.destination.destination_id)}
  async list() {
    const response = await this.request('GET', undefined, '?maxResults=50');
    check(Array.isArray(response.values) && response.isLast, 'Webhook inventory incomplete.', 409);
    check(response.values.length<=50&&(!('total' in response)||response.total===response.values.length),'Incomplete inventory.',409)
    return response.values.map((v:any)=>({id:numeric(v.id),expires:Date.parse(v.expirationDate),url:v.url,
    exact:v.url===this.callback&&v.jqlFilter===this.filter&&Array.isArray(v.events)&&[...v.events].sort().join(',')==='jira:issue_deleted,jira:issue_updated'}))
  }
  async match(id?:string|null){
    const rows=(await this.list()).filter((x:any)=>x.url===this.callback)
    check(rows.length===1&&rows[0].exact&&(!id||rows[0].id===id)&&Number.isFinite(rows[0].expires),'Webhook inventory mismatch.',409)
    return rows[0]
  }
  async register(created?:(id:string)=>void) {
    check(/^https:\/\/[a-z0-9.-]+$/.test(this.env.DELIVERY_ORIGIN || ''));
    const r = await this.request('POST', {
      url: this.callback,
      webhooks: [
        {
          jqlFilter: 'project = ' + numeric(this.destination.destination_id),
          events: ['jira:issue_updated', 'jira:issue_deleted'],
        },
      ],
    });
    const id = numeric(r.webhookRegistrationResult?.[0]?.createdWebhookId);
    created?.(id);const item=await this.match(id);
    check(item?.expires > Date.now(), 'Webhook verification failed.', 409);
    return item;
  }
  async renew(id: string) {
    const r = await this.request('PUT', { webhookIds: [Number(numeric(id))] }, '/refresh');
    const expires = Date.parse(r.expirationDate);
    check(expires > Date.now(), 'Webhook renewal failed.', 409);
    return expires;
  }
  async remove(id: string) {
    await this.request('DELETE', { webhookIds: [Number(numeric(id))] });
  }
}
