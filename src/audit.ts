import { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import { nowIso, uid } from './crypto';
const integrationFields = ['provider','destination','site','connection','operation','requirement','hash','external','previous','status','service'] as const;

export type AuditAction =
  | 'integration.hook_change'
  | 'integration.delegation'
  | 'integration.attached'
  | 'integration.connected' | 'integration.disconnected' | 'integration.intent' | 'integration.linked' | 'integration.sync' | 'integration.review' | 'integration.webhook' | 'integration.rejected' | 'integration.reconcile' | 'integration.paused' | 'integration.sending' | 'integration.uncertain' | 'integration.failed' | 'integration.retryable'
  | 'work.created' | 'work.updated' | 'work.compared'
  | 'project.created' | 'project.updated'
  | 'organization.created' | 'organization.invitation_created' | 'organization.invitation_accepted'
  | 'organization.member_role_changed' | 'organization.member_removed'
  | 'project.invitation_created' | 'project.invitation_accepted'
  | 'project.member_removed' | 'project.member_role_changed'
  | 'source.created' | 'source.version_created' | 'source.archived'
  | 'artifact.exported' | 'artifact.created' | 'artifact.updated' | 'artifact.approved'
  | 'analysis.completed' | 'finding.reviewed' | 'semantic.cancelled' | 'source.extracted' | 'source.retry'
  | 'semantic.started' | 'semantic.reviewed'
  | 'backup.started' | 'backup.completed' | 'backup.cancelled' | 'restore.activated';

type AuditResource = { type: string; id: string | null };
type AuditContext = { organizationId: string; projectId?: string | null; actorId: string | null };

const detailAllowlist: Record<AuditAction, readonly string[]> = {
  'integration.hook_change': integrationFields,
  'integration.delegation': integrationFields,
  'integration.attached': integrationFields,
  'integration.connected': integrationFields,
  'integration.disconnected': integrationFields,
  'integration.intent': integrationFields,
  'integration.linked': integrationFields,
  'integration.sync': integrationFields,
  'integration.review': integrationFields,
  'integration.webhook': integrationFields,
  'integration.rejected': integrationFields,
  'integration.reconcile': integrationFields,
  'integration.paused': integrationFields,
  'integration.sending': integrationFields,
  'integration.uncertain': integrationFields,
  'integration.failed': integrationFields,
  'integration.retryable': integrationFields,
  'work.created':['version'], 'work.updated':['version'], 'work.compared':['count'],
  'project.created': ['revision'], 'project.updated': ['revision'],
  'organization.created': [], 'organization.invitation_created': ['role'], 'organization.invitation_accepted': ['role'],
  'organization.member_role_changed': ['from','to'], 'organization.member_removed': ['project_grants_revoked','replacement_owner'],
  'project.invitation_created': ['role'], 'project.invitation_accepted': [], 'project.member_removed': [],
  'project.member_role_changed': ['from','to'], 'source.created': ['source_id','version'],
  'source.version_created': ['source_id','version'], 'source.archived': ['source_id'],
  'artifact.exported':['format','version'], 'artifact.created': ['kind','version'], 'artifact.updated': ['kind','version'], 'artifact.approved': ['kind','version'],
  'analysis.completed':['mode'], 'finding.reviewed':['action'], 'semantic.cancelled':[],
  'source.extracted':['version'], 'source.retry':['version'],
  'semantic.started': ['mode','run_id'], 'semantic.reviewed': ['run_id','pair_id','action'],
  'backup.started': ['run_id','generation'], 'backup.completed': ['run_id','generation','total_bytes'],
  'backup.cancelled': ['run_id'], 'restore.activated': ['restore_id','manifest_hash','project_count'],
};

function safeDetail(action: AuditAction, input: Record<string, unknown>): string {
  const allowed = detailAllowlist[action];
  const output: Record<string, string | number | boolean> = {};
  for (const key of allowed) {
    const value = input[key];
    if (typeof value === 'string' && value.length <= 120) output[key] = value;
    else if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) output[key] = value;
  }
  return JSON.stringify(output);
}

export function auditStatement(
  db: D1Database,
  context: AuditContext,
  action: AuditAction,
  resource: AuditResource,
  detail: Record<string, unknown> = {},
  requestId = uid(),
  at = nowIso(),
): D1PreparedStatement {
  return db.prepare(`INSERT INTO audit_events(id,organization_id,project,actor,action,resource_type,resource_id,outcome,request_id,detail,at)
    VALUES(?,?,?,?,?,?,?,'success',?,?,?)`).bind(uid(),context.organizationId,context.projectId ?? null,
      context.actorId,action,resource.type,resource.id,requestId,safeDetail(action,detail),at);
}
