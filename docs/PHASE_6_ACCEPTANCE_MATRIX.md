# Phase 6 acceptance matrix

| Requirement | Implementation/evidence | State |
|---|---|---|
| Optional Workers AI embedding integration using BGE small v1.5, 384 dimensions | `src/intelligence/embeddings.ts`; optional `AI` binding in Wrangler config | Implemented; live provider call unverified |
| Typed pair, statement, relation, and provider contracts | `src/intelligence/contracts.ts` | Implemented |
| Project-scoped source extraction, stable identities, exact references | `src/intelligence/collect.ts` | Implemented; see per-format provenance limits in API parity notes |
| Bounded candidate retrieval and deterministic conflict rules | `src/intelligence/retrieval.ts` | Implemented; retrieval quality not yet measured on held-out labels |
| Strict classifier validation with uncertain fallback | `src/intelligence/classifier.ts` | Implemented; real provider behavior unverified |
| Persisted resumable runs, cursoring, leases, cancellation, stale basis detection | `migrations/0007_semantic_intelligence.sql`, `src/index.ts` | Implemented; local regression validation pending final run |
| Review UI; semantic comparisons do not approve project decisions | `Godson/Intelligence.tsx`, `Godson/useProject.ts` | Implemented; browser acceptance pending |
| Free-tier/CPU/D1 budget measured under target deployment | No production measurement authorized/performed | Blocked |
| Independent held-out evaluation with at least 200 labeled pairs | Template and protocol provided; no human labels supplied | Blocked |
| Deployment or remote migration | Not performed | Not requested |

The Phase 6 quality gate is not met while independent labels, live-provider evaluation, and target-runtime measurements are absent. Passing deterministic unit or Worker tests does not satisfy those gates.
