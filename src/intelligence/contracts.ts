import type { FindingEvidence } from '../types';

export type Relation = 'equivalent' | 'contradiction' | 'related_distinct' | 'unrelated' | 'uncertain';

export interface Statement {
  id: string;
  project: string;
  requirement?: string;
  text: string;
  contentHash: string;
  ref: FindingEvidence & {
    version?: string;
    extraction?: string;
    segment?: string | null;
  };
  actor?: string;
  phase?: string;
  modality?: string;
  conditions?: string[];
}

export interface PairResult {
  leftId: string;
  rightId: string;
  relation: Relation;
  similarity: number | null;
  confidence: number | null;
  explanation: string;
  method: 'rule' | 'semantic';
  model: string | null;
  promptVersion: string | null;
}

export interface CandidatePair {
  leftId: string;
  rightId: string;
  reasons: string[];
  similarity: number | null;
}

export interface EmbeddingProvider {
  readonly model: string;
  readonly dimensions: number;
  embed(texts: string[]): Promise<number[][]>;
}

export interface PairClassifier {
  classify(pairs: readonly [Statement, Statement][]): Promise<PairResult[]>;
}

export interface SemanticCoverage {
  statements: number;
  omitted: number;
  candidates: number;
  classified: number;
  remaining: number;
  warnings: string[];
}
