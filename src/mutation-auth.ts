import { CAPS, HttpError } from './services';

export interface MutationGuard {
  sql: string;
  values: Array<string | number | null>;
}

export interface MutationActor {
  userId: string | null;
  sessionDigest: string | null;
  personal: boolean;
}

export const ACTIVE_SESSION_SQL = `SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id
  WHERE s.user_id=? AND s.digest=? AND s.expires>unixepoch()
    AND s.security_version=u.security_version
    AND julianday(s.last_seen)>julianday('now','-30 minutes')`;

export function activeSessionGuard(userId: string, sessionDigest: string): MutationGuard {
  return { sql: ACTIVE_SESSION_SQL, values: [userId, sessionDigest] };
}

export function authorizationGuard(project: string, actor: MutationActor, capability: string): MutationGuard {
  const roles = [...(CAPS[capability] ?? [])];
  if (!roles.length) throw new HttpError(403, 'Unsupported capability.');
  const authenticated = actor.userId !== null && actor.sessionDigest !== null;
  const personalAllowed = actor.personal && roles.includes('Owner');
  const noMembers = `EXISTS (SELECT 1 FROM projects p JOIN organizations o ON o.id=p.organization_id
    WHERE p.token=? AND o.kind='personal' AND o.id='local:'||p.token AND o.archived_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM members m WHERE m.project=p.token))`;

  if (!authenticated) {
    if (personalAllowed && actor.userId === null && actor.sessionDigest === null) {
      return { sql: `SELECT 1 WHERE ${noMembers}`, values: [project] };
    }
    throw new HttpError(401, 'Sign in before making changes.');
  }

  const membershipSql = `SELECT 1 FROM members m JOIN sessions s ON s.user_id=m.user_id
    JOIN projects p ON p.token=m.project JOIN organizations o ON o.id=p.organization_id AND o.archived_at IS NULL AND o.kind<>'quarantine'
    JOIN organization_members om ON om.organization_id=o.id AND om.user_id=m.user_id
    JOIN users u ON u.id=m.user_id
    WHERE m.project=? AND m.user_id=? AND s.digest=? AND s.expires>unixepoch() AND s.security_version=u.security_version
    AND julianday(s.last_seen)>julianday('now','-30 minutes')
    AND m.role IN (${roles.map(() => '?').join(',')})`;
  const membershipValues: Array<string | number | null> = [project, actor.userId, actor.sessionDigest, ...roles];
  if (personalAllowed) {
    return {
      sql: `SELECT 1 WHERE EXISTS (${membershipSql}) OR (${noMembers} AND EXISTS (
        SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.user_id=? AND s.digest=? AND s.expires>unixepoch()
          AND s.security_version=u.security_version AND julianday(s.last_seen)>julianday('now','-30 minutes'))`,
      values: [...membershipValues, project, actor.userId, actor.sessionDigest],
    };
  }
  return { sql: membershipSql, values: membershipValues };
}
