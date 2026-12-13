import { cosine } from './embeddings';
import type { CandidatePair, Relation, Statement } from './contracts';

export const MAX_STATEMENTS = 200;
export const TOP_K = 5;
export const MAX_CANDIDATES = 500;
export const MAX_CLASSIFICATION_BATCH = 8;
export const MAX_CLASSIFIED_PAIRS_PER_RUN = 64;
export const MAX_SEMANTIC_RUNS_PER_PROJECT_PER_DAY = 5;
export const MAX_SEMANTIC_RUNS_PER_ACCOUNT_PER_DAY = 20;

function stablePair(left: Statement, right: Statement): [Statement, Statement] {
  return left.id.localeCompare(right.id) <= 0 ? [left, right] : [right, left];
}

function tokens(value: string): Set<string> {
  return new Set(value.toLowerCase().match(/[a-z0-9]+/g)?.filter((word) => word.length > 2) ?? []);
}

function ruleConflict(left: Statement, right: Statement): boolean {
  const a = left.text.toLowerCase();
  const b = right.text.toLowerCase();
  const sameAnchor = [...tokens(a)].filter((word) => tokens(b).has(word)).length >= 2;
  const opposing = /\b(no|not|never|without|exclude|excluded|cannot|can't)\b/.test(a) !==
    /\b(no|not|never|without|exclude|excluded|cannot|can't)\b/.test(b);
  const sameRole = left.actor && right.actor && left.actor.toLowerCase() === right.actor.toLowerCase();
  return sameAnchor && (opposing || Boolean(sameRole && /\b(only|must|shall|may|can)\b/.test(a) && /\b(only|must|shall|may|can)\b/.test(b)));
}

export function deterministicRelation(left: Statement, right: Statement): Relation | null {
  // Lexical overlap and role/modality cues are candidate retrieval signals,
  // not proof of a scoped logical incompatibility.
  void left; void right;
  return null;
}

/** Top-k retrieval streams comparisons and only retains each statement's best k hits. */
export function retrieveCandidates(
  statements: Statement[],
  vectors: Map<string, number[]>,
  topK = TOP_K,
  candidateLimit = MAX_CANDIDATES,
  queryOffset = 0,
  queryLimit = statements.length
): CandidatePair[] {
  if (statements.length > MAX_STATEMENTS) throw new Error(`At most ${MAX_STATEMENTS} statements may be retrieved per run.`);
  const byId = new Map(statements.map((statement) => [statement.id, statement]));
  const candidates = new Map<string, CandidatePair>();
  const add = (a: Statement, b: Statement, reason: string, similarity: number | null) => {
    if (a.id === b.id) return;
    const [left, right] = stablePair(a, b);
    const key = `${left.id}\u0000${right.id}`;
    const existing = candidates.get(key);
    if (existing) {
      if (!existing.reasons.includes(reason)) existing.reasons.push(reason);
      if (similarity !== null && (existing.similarity === null || similarity > existing.similarity)) existing.similarity = similarity;
      return;
    }
    if (candidates.size < candidateLimit) candidates.set(key, { leftId: left.id, rightId: right.id, reasons: [reason], similarity });
  };

  const queryStatements = statements.slice(queryOffset, queryOffset + queryLimit);
  for (const statement of queryStatements) {
    const vector = vectors.get(statement.id);
    if (!vector) continue;
    const best: Array<{ other: Statement; score: number }> = [];
    for (const other of statements) {
      if (other.id === statement.id) continue;
      const otherVector = vectors.get(other.id);
      if (!otherVector) continue;
      const score = cosine(vector, otherVector);
      best.push({ other, score });
      best.sort((left, right) => right.score - left.score || left.other.id.localeCompare(right.other.id));
      if (best.length > topK) best.pop();
    }
    for (const item of best) add(statement, item.other, 'embedding_top_k', item.score);
  }

  // Deterministic conflicts bypass embedding rank, so low similarity cannot hide them.
  for (const left of queryStatements) {
    for (const right of statements) {
      if (left.id.localeCompare(right.id) >= 0) continue;
      if (ruleConflict(left, right)) add(left, right, 'rule_conflict', null);
    }
  }
  return [...candidates.values()]
    .sort((left, right) => {
      const leftRule = left.reasons.includes('rule_conflict') ? 0 : 1;
      const rightRule = right.reasons.includes('rule_conflict') ? 0 : 1;
      return leftRule - rightRule || (right.similarity ?? -2) - (left.similarity ?? -2) ||
        left.leftId.localeCompare(right.leftId) || left.rightId.localeCompare(right.rightId);
    })
    .slice(0, candidateLimit);
}

export function candidateStatements(candidate: CandidatePair, statements: Map<string, Statement>): [Statement, Statement] {
  const left = statements.get(candidate.leftId);
  const right = statements.get(candidate.rightId);
  if (!left || !right) throw new Error('Candidate references unavailable statement data.');
  return [left, right];
}
