# BriefReady — Groq Validation

**Gate B: BLOCKED for the live call; PASS for the 13 offline scenarios.**

`GROQ_API_KEY` is not set in this environment. No live provider call was made, and no recorded
response is presented as a live result.

```
$ py -3 Anushree/groq_live_check.py
RESULT BLOCKED
reason   GROQ_API_KEY is not set in this environment
covered  13 of 13 scenarios are exercised offline against the real adapter and orchestrator
command  GROQ_API_KEY=<key> py -3 Anushree/groq_live_check.py
exit=2
```

---

## 1. What was validated, and how

`Anushree/test_groq_validation.py` — **18 tests, all passing**. Every case drives the real
`GroqProvider` and the real `intelligence.detect_all`; only `Siddharth.groq.complete` (the
transport) is replaced. So what is asserted is the behaviour a user would see, not the behaviour
of a mock.

```bash
py -3 -m pytest -q -p no:cacheprovider Anushree/test_groq_validation.py
# 18 passed in 0.54s
```

| # | Scenario | Result | Assertion |
|---|---|---|---|
| 1 | Valid structured response | PASS | one semantic finding accepted, `rejected = 0`, `prompt_version = semantic_conflicts@2` |
| 2 | Malformed / non-JSON response | PASS | `provider_error` recorded, deterministic findings intact |
| 3 | Missing required fields | PASS | rejected by the schema, no semantic finding persisted |
| 4 | Unexpected extra fields | PASS | rejected (`extra="forbid"`), no semantic finding |
| 5 | Empty response `{}` | PASS | harmless: 0 rejected, statements still considered, rules still run |
| 6 | Provider timeout | PASS | one attempt, no retry storm, degrades to deterministic |
| 7 | Rate limit (429) | PASS | same, with the transport message preserved in `stats.provider_error` |
| 8 | Server-side error (500) | PASS | same |
| 9 | Paraphrased (non-verbatim) quotation | PASS | rejected and **counted**, not silently dropped |
| 10 | Fabricated quotation | PASS | rejected and counted |
| 11 | Duplicate semantic finding | PASS | a pair a deterministic rule already found is rejected; the same batch twice yields one finding |
| 12 | Repeated analysis of unchanged data | PASS | identical fingerprints, identical counts, identical rejection count |
| 13 | Provider failure with deterministic fallback | PASS | the rule findings are **byte-identical** with and without the provider |

Additional assertions in the same file:

* the provider is only offered when a key exists (`provider_if_configured`);
* **no log record contains the credential or the client's text** — the log carries prompt id,
  model, context byte count only;
* an invalid payload is `ProviderRejected` (a response defect), not `ProviderUnavailable`
  (an outage), because the two need different handling.

---

## 2. The evidence guard, restated

The semantic pass may not create a finding unless **both** quotations resolve to exact spans in
stored text (`evidence.resolve` does a verbatim search, no case folding, no whitespace repair).
Three independent rejections exist, in this order:

1. either quotation is not verbatim → rejected;
2. the two quotations are identical → rejected;
3. the pair is already covered by a deterministic rule (pair-key comparison, independent of the
   rule id) → rejected;
4. the resulting fingerprint already exists → rejected.

Rejections are counted in `analysis_runs.stats.rejected`, so a model that hallucinates is
visible in the run record rather than invisible in the output.

---

## 3. Attribution preserved

`analysis_runs` stores `engine_version`, `mode` and `prompt_version`; the findings carry
`detected_by: "rule" | "semantic"`. A reviewer can always tell which layer produced a finding,
and a change in prompt wording can never be confused with a change in the engine.

---

## 4. What remains unvalidated (BLOCKED)

| Item | Why blocked |
|---|---|
| A real Groq response for `semantic_conflicts@2` | no `GROQ_API_KEY` on this machine |
| Real latency, timeout thresholds and retry behaviour under load | needs the live provider |
| Whether the model actually returns verbatim quotations on real briefs | needs the live provider; the guard is proven, the model's compliance is not |
| Rate-limit behaviour of the real account | needs the live provider |

**How the owner unblocks it:** set the key in the server environment (never in a file committed to
the project) and run

```bash
GROQ_API_KEY=<key> py -3 Anushree/groq_live_check.py
```

That command prints PASS/FAIL with the model, prompt version, conflict count and quote byte
lengths — never the key, never the client's wording. It exits 2 when blocked, 1 on failure.

---

## 5. Honest limits

* Scenario coverage proves the *plumbing*; it does not prove the model is useful. Offline tests
  cannot distinguish "the guard rejects bad output" from "the model rarely produces good output".
* The orchestrator makes exactly one provider call per run and does not retry. That is deliberate
  (no retry storm, bounded latency) but it means a transient 429 loses the semantic pass for that
  run; the deterministic results are unaffected and the reason is recorded.
