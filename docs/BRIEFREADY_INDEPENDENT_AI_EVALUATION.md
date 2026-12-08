# BriefReady — Independent AI Evaluation

**Gate A: PASS** (corpus created, metrics measured and reported). The metrics themselves are
poor in two of three areas, and that is the finding.

---

## 1. Why this was necessary

The Phase 1 corpus (`Anushree/fixtures/ai/conflicts.json`, 19 cases) was written alongside the
rules it tests and reported precision 1.000 / recall 1.000. That proves the rules do what their
author intended; it cannot establish generalisation. This document reports what happens on 250
cases written as realistic client language, before and after repair.

---

## 2. Corpus

`Anushree/fixtures/ai/independent/` — 250 cases, all authored 2026-12-08.

| File | Cases | Gold | What it tests |
|---|---:|---|---|
| `contradiction_positive.json` | 50 | contradiction | genuine conflicts, including indirect ones phrased without the engine's vocabulary |
| `contradiction_negative.json` | 50 | none | near-misses built to trigger a false positive (two dates for different events, complementary quantities, one-word differences) |
| `duplicate_positive.json` | 50 | duplicate | the same requirement said differently |
| `related_distinct.json` | 50 | distinct | requirements that share vocabulary but differ in fact |
| `ambiguous.json` | 30 | ambiguous | one requirement each, with the check ids a reviewer would expect |
| `complex.json` | 20 | mixed | well-specified multi-condition requirements (must **not** be flagged) plus 1 control |

Every case carries a stable id, the input, the gold classification, the expected evidence, an
explanation of why the gold is correct, and a difficulty level. 16 cases also carry the topic id
a real project row would have, because one check is topic-scoped and the harness must model that
faithfully.

**Independence, stated precisely.** The cases were written from how clients actually phrase
requirements, not from the rule patterns. The author had seen the implementation, so this is not
blind authorship. What makes the measurement meaningful is the discipline in §3: the numbers in
§4 were produced with the engine untouched, and no threshold was adjusted to fit them.

---

## 3. Method

`Anushree/evaluate_intelligence.py` drives the **real** modules — `contradiction.detect`,
`duplicates.classify`, `ambiguity.checks_for` — with no mocks and no stubs. Statement spans are
built over a synthetic source split at clause boundaries, so each case is citable on its own the
way a real requirement is.

It reports precision, recall, F1, false-positive rate, false-negative rate, per-category recall
(contradictions), per-difficulty recall (all), which rules fired on negatives, and the full miss
list with `--verbose`. It asserts nothing, so a regression shows up as a changed number rather
than a red test.

```bash
py -3 Anushree/evaluate_intelligence.py            # table
py -3 Anushree/evaluate_intelligence.py --verbose  # every miss and false positive
py -3 Anushree/evaluate_intelligence.py --json     # machine-readable
```

---

## 4. Result 1 — independent baseline (engine untouched)

This is the number that matters for Phase 1's claims. Nothing was changed before running it.

```
dataset            n   TP   FP   FN   TN    prec    rec     f1    FPR    FNR
----------------------------------------------------------------------------
contradiction    100   24    4   26   46   0.857  0.480  0.615  0.080  0.520
duplicates       100    1   10   49   40   0.091  0.020  0.033  0.200  0.980
ambiguity         30   27    0    3    0   1.000  0.900  0.947  0.000  0.100
```

Contradiction recall by category:

| Category | Caught | Recall |
|---|---:|---:|
| deadline | 5/5 | 1.000 |
| access_rule | 8/13 | 0.615 |
| permission | 4/7 | 0.571 |
| constraint | 3/6 | 0.500 |
| numeric_target | 2/4 | 0.500 |
| technical_decision | 1/4 | 0.250 |
| business_rule | 1/11 | 0.091 |

By difficulty: easy 0.765, medium 0.714, **hard 0.053**.

Well-specified requirements: **4 of 20 correct, 16 over-flagged.**

### Reading it honestly

* **Deadline rules work.** Every date case was caught and every finding carried the right
  category. Category accuracy was 24/24 on what it did catch — a true positive is never
  mislabelled.
* **Indirect contradictions are invisible.** Recall collapses to 5% on the hard third. That is
  the expected consequence of pattern matching with a quoted pair, and it is the strongest
  evidence for replacing the layer with semantic similarity in Phase 2.
* **Duplicate detection does not work.** Recall 0.020: one of fifty genuine paraphrases was
  detected. Precision 0.091: of the eleven pairs it did call duplicates, one was a duplicate.
* **Ambiguity is the one genuinely working area**, and it still missed three cases.

---

## 5. Root cause of the duplicate failure

The classifier scores `max(token Jaccard, trigram cosine)` and merges at 0.75. Measured
distributions over the corpus:

```
duplicate pairs   min 0.03  p25 0.36  median 0.48  p75 0.59  max 0.79
distinct pairs    min 0.18  p25 0.46  median 0.58  p75 0.68  max 0.93
```

The two distributions overlap almost completely, and **distinct pairs score higher on average
than duplicate pairs**. A threshold sweep confirms no setting can rescue it:

| Threshold | Recall | Precision |
|---:|---:|---:|
| 0.45 | 0.56 | 0.42 |
| 0.50 | 0.42 | 0.38 |
| 0.55 | 0.36 | 0.39 |
| 0.60 | 0.22 | 0.35 |
| 0.65 | 0.12 | 0.27 |
| 0.70 | 0.04 | 0.14 |
| 0.75 | 0.02 | 0.09 |

This is not a tuning problem; it is the wrong measurement. Character overlap cannot distinguish
"the same requirement phrased differently" from "a different requirement phrased similarly".
**No threshold was changed.** Lowering it to 0.45 would raise recall to 0.56 at precision 0.42 —
telling a reviewer to merge two genuinely different requirements more often than not.

---

## 6. Result 2 — after repair (no longer held out)

The corpus exposed ten defects. They were repaired, and the fixes were then measured on the same
corpus. **These numbers are a regression measurement, not an independent evaluation**, because the
corpus is what motivated the changes.

```
dataset            n   TP   FP   FN   TN    prec    rec     f1    FPR    FNR
----------------------------------------------------------------------------
contradiction    100   25    4   25   46   0.862  0.500  0.633  0.080  0.500
duplicates       100    1    3   49   47   0.250  0.020  0.037  0.060  0.980
ambiguity         30   30    0    0    0   1.000  1.000  1.000  0.000  0.000
```

| Measure | Baseline | After repair |
|---|---:|---:|
| Contradiction recall | 0.480 | 0.500 |
| Contradiction precision | 0.857 | 0.862 |
| Duplicate precision | 0.091 | 0.250 |
| Duplicate false-positive rate | 0.200 | 0.060 |
| Duplicate recall | 0.020 | 0.020 |
| Ambiguity recall | 0.900 | **1.000** |
| Well-specified requirements correct | 4/20 | **13/20** |
| Well-specified requirements over-flagged | 16 | **7** |

Contradiction recall rose because of one root-cause bug (§7, D-6): percentage targets were never
compared, so "uptime must be 99%" versus "99.9%" was invisible.

Duplicate recall is unchanged by design — it cannot be fixed by a guard or a threshold, only by
a different similarity function.

---

## 7. Defects found and repaired

| ID | Defect | Evidence | Fix |
|---|---|---|---|
| D-1 | `missing_error_handling` ignored conditional wording, so requirements that already described both branches were told to add one | 16/20 over-flagged | recognise `if … ,` / `otherwise` / `if no …` / "when X fails" |
| D-2 | A **merge** recommendation was produced for requirements that disagree (opposite operations, different numbers) | 10/50 distinct pairs, some at 0.93 similarity | merge is refused when the pair states different numbers or opposing wording; the pair is still reported as related |
| D-3 | The vague lexicon missed common unmeasurable words | 3/30 missed; "Load time must be acceptable" produced **no finding at all** | added acceptable, sufficient, excellent, high, promptly, quick, lots of, reasonable, as many as possible |
| D-4 | A written-out deadline counted as "no measurable target"; a quantified NFR was told it had no verification method | 2 cases | date anchoring; verification prompt suppressed when a measure exists |
| D-5 | A performance requirement was scored as if no target were required, because the rubric only looked at the row id | 1 case + real data | topic may be named in the text |
| D-6 | **`%` never matched the unit pattern** (a `\b` after a non-word character), so every percentage target was invisible to the rubric, the ambiguity check and the target-conflict rule | corpus + real data | `(?!\w)` instead of `\b` |
| D-7 | `plural_role` fired on ordinary plural nouns ("Customers can browse") | 20 of 87 real ambiguity findings | requires permission context |
| D-8 | `missing_error_handling` fired on **52 of 52** functional requirements and was severity High, drowning everything else | real data | kept and still reported; severity Medium on its own |
| D-9 | The Intelligence footer read "32 open" after a reviewer resolved one | observed in the browser | counted from the loaded findings |
| D-10 | Navigating to an unknown token then back to a known one left the page on "Opening project…" until a full reload | observed in the browser | a failed load clears the cached project |

D-9 and D-10 are frontend defects; see `docs/BRIEFREADY_FRONTEND_VALIDATION.md`.

---

## 8. What the corpus still gets wrong about the engine

Remaining misses after repair, by category, are listed by `--verbose`. In summary:

* Contradiction misses are dominated by indirection: "Everyone must sign in before browsing"
  against "Visitors can browse freely" needs understanding, not matching.
* 7 of 20 well-specified requirements are still prompted for an error path where the requirement
  is a rule rather than an input ("Orders over 100 GBP ship free"). That is a deliberate design
  stance ("every functional requirement should state its edge behaviour"), not a bug, and
  changing it is a product decision for the owner.
* Duplicate misses are structural (§5).

---

## 9. Recommendation for Phase 2

1. **Do not raise the duplicate threshold.** Either replace `similarity` with an embedding-based
   measure behind the same `classify` interface, or stop recommending merges altogether and keep
   only `related`, which is defensible on lexical evidence.
2. **Keep this corpus frozen.** Add new cases to a *separate* dev set. Re-running this one after
   every change keeps the regression honest; tuning against it destroys its only value.
3. **Contradiction needs a semantic layer for the indirect half.** The deterministic layer earns
   its place on deadlines, access rules, permissions and numeric targets; it should not be
   stretched to cover paraphrase.
4. **Report these numbers, not the 1.000/1.000** from the co-authored corpus, wherever Phase 1's
   capability is described.
