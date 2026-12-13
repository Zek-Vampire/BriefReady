import { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';

export class MutationPreconditionError extends Error {
  constructor(message = 'The project changed or access was revoked. Reload and try again.') {
    super(message);
    this.name = 'MutationPreconditionError';
  }
}

export interface MutationPrecondition {
  sql: string;
  values: Array<string | number | null>;
}

/**
 * Run a guarded D1 transaction. The CHECK constraint converts a false
 * precondition into a statement failure, which causes D1.batch() to roll back
 * every statement in the batch. The marker is inserted and deleted inside the
 * same transaction, so it does not persist between requests.
 *
 * `predicateSql` is trusted, application-owned SQL and must be a SELECT that
 * returns a row only when all ownership, authorization, version and lifecycle
 * preconditions still hold.
 */
export async function atomicMutation(
  db: D1Database,
  predicateSql: string,
  predicateValues: Array<string | number | null>,
  statements: D1PreparedStatement[],
  extraPreconditions: MutationPrecondition[] = []
): Promise<D1Result[]> {
  const guards = [
    { sql: predicateSql, values: predicateValues },
    ...extraPreconditions,
  ];
  const assertions: D1PreparedStatement[] = [];
  for (const guard of guards) {
    assertions.push(
      db.prepare(`INSERT INTO mutation_assertion(singleton, authorized)
        SELECT 1, CASE WHEN EXISTS (${guard.sql}) THEN 1 ELSE 0 END`)
        .bind(...guard.values),
      db.prepare('DELETE FROM mutation_assertion WHERE singleton=1')
    );
  }
  try {
    // The result order remains two assertion results per guard, followed by
    // domain statements. Existing four-argument callers retain their offsets.
    return await db.batch([...assertions, ...statements]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/mutation_assertion|CHECK constraint failed: authorized\s*=\s*1/i.test(message)) {
      throw new MutationPreconditionError();
    }
    throw error;
  }
}
