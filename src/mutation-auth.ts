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

export function authorizationGuard(project: string, actor: MutationActor, capability: string): MutationGuard {
  const roles = [...(CAPS[capability] ?? [])];
  if (!roles.length) throw new HttpError(403, 'Unsupported capability.');
  const authenticated = actor.userId !== null && actor.sessionDigest !== null;
  const personalAllowed = actor.personal && roles.includes('Owner');
  const noMembers = 'NOT EXISTS (SELECT 1 FROM members WHERE project=?)';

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
    AND m.role IN (${roles.map(() => '?').join(',')})`;
  const membershipValues: Array<string | number | null> = [project, actor.userId, actor.sessionDigest, ...roles];
  if (personalAllowed) {
    return {
      sql: `SELECT 1 WHERE EXISTS (${membershipSql}) OR (${noMembers} AND EXISTS (
        SELECT 1 FROM sessions WHERE user_id=? AND digest=? AND expires>unixepoch()))`,
      values: [...membershipValues, project, actor.userId, actor.sessionDigest],
    };
  }
  return { sql: membershipSql, values: membershipValues };
}
