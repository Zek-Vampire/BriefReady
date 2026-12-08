# BriefReady — Finding Quality Review

**Gate E: PASS for the analysis; no independent human review was conducted** (§7).

Phase 1 produced 270 findings across the 12 stored projects. This reviews whether that volume is
useful. The answer is: the volume is roughly right, but **two of the four generators were
producing noise**, and one of them was ranking that noise above real defects.

All numbers below are measured on the 12 sanitised fixtures, in-process, with no database writes.

---

## 1. Volume before and after

| Kind | Phase 1 report | After Phase 1.5 repairs |
|---|---:|---:|
| ambiguity | 87 | 87 |
| quality | 101 | 101 |
| duplicate | 28 | 28 |
| risk | 54 | 54 |
| **total** | **270** | **270** |

**The count did not change.** Nothing was deleted, hidden or suppressed to make the interface
look calmer. What changed is severity, applicability and explanation quality. Any report that
claimed a cleaner dashboard by removing findings would be hiding the product's own state.

---

## 2. `missing_error_handling` — the worst offender, measured

* Findings: **52** of 87 ambiguity findings (60%).
* Coverage: it fired on **52 of 52** functional requirements. Every single one.

A check that fires on 100% of its population carries *zero* information. It cannot rank, it
cannot be acted on selectively, and because it was classified as blocking it made 52 findings
`High`, which drowned the 12 genuinely blocking ones (missing numeric targets, unnamed roles).

| Aspect | Before | After |
|---|---|---|
| Fires on | 52/52 functional requirements | 52/52 (unchanged — it is not wrong, it is universal) |
| Severity when it is the only check | High | **Medium** |
| Recognises "if … otherwise", "when X fails", "if no …" | no | **yes** |
| Ambiguity severity spread | 64 High / 23 Medium / 0 Low (approx.) | **12 High / 51 Medium / 24 Low** |

The severity change is the important one. A reviewer working a queue should meet the 12 blocking
items before the 52 documentation gaps. Nothing was removed: the same 52 findings are still
listed.

**Judgement call for the owner:** the check's premise is "every functional requirement should
state its edge behaviour". That is defensible as a standard and indefensible as a *finding that
ranks high*. If the owner wants it quieter still, the next step is to scope it to requirements
that describe an input (submit, upload, pay, search) rather than any action.

## 3. `plural_role` — fired on ordinary English

* Findings: **20** of 87 before, **0** of 87 after.
* Trigger was: any plural role noun in a project that defines two or more roles.

"Customers can browse products" is not ambiguous; the client did not leave a role unclear. The
check only means something where a **permission** is being assigned — "Admins can approve
refunds" raises "which admins?", "Customers can browse" does not. It now requires permission
context.

This one *is* a reduction in findings, and it is justified by the check being wrong about the
world, not by the count being inconvenient.

## 4. `vague_term` and `missing_numeric_target` — the useful ones

* `vague_term`: 31 findings. Actionable and specific: it names the words and asks for a number.
* `missing_numeric_target`: 11 findings, all High, all on genuinely unmeasurable topics.
* Together these are the highest-value output of the ambiguity layer, and the independent corpus
  confirmed external validity: 30/30 detected, with the three previous misses traced to two real
  bugs (the `%` unit regex and a short lexicon).

## 5. Quality rubric — 101 findings, average 66.0

| Band | Count |
|---|---:|
| Low (≥ 60) | 77 |
| Medium (40–59) | 24 |
| High (< 40) | **0** |

No requirement scored below 40, so the rubric never produced an alarm on this data. That is
consistent rather than suspicious: the stored projects are short briefs with named actors and
some numeric targets. Two observations:

1. **A 13-character fragment scored 50/100.** The extractor emits unmapped statements as
   `Source statement N` rows, and the rubric scored one of them: clarity 15 (too short),
   completeness 5, testability 0, consistency 20, feasibility 10. The score is arithmetically
   correct and practically useless — "state the actor" is not advice a reviewer needs for a
   fragment the extractor could not classify.
   **Recommendation (not done):** do not score rows under ~20 characters, or label them
   "fragment" rather than scoring them. This is a product decision, not a defect.
2. **Deductions are explainable and that is the rubric's strength.** Every point carries a rule
   id, a rationale and a fix, and each fix is rendered next to the deduction. This was the one
   part of Phase 1 that needed no repair.

## 6. Duplicate findings — 28, mostly not duplicates

| Classification | Count | Recommendation shown |
|---|---:|---|
| exact | 3 | merge |
| overlap | 1 | separate |
| related_distinct | **24** | retain |

Twenty-four of twenty-eight "duplicate" findings tell the reviewer to keep both. The finding is
correct, but it arrives under the kind `duplicate`, which is misleading: a reviewer filtering for
duplicates expects candidate merges and gets mostly "these two are related, keep both".

Combined with the independent evaluation (recall 0.02 on genuine paraphrases), the honest status
of this layer is **not fit for its stated purpose**. It is not noise — 24 accurate "related"
observations are mild value — but it is not duplicate detection.

**Recommendation for Phase 2:** either move `related_distinct` to its own kind
(`related`), or replace the similarity function. Do not raise sensitivity to increase the merge
count; §5 of the evaluation shows that produces more wrong merges than right ones.

## 7. Risk register — 54 findings, all Medium or Low

| Severity | Category | Count |
|---|---|---:|
| Medium | delivery | 26 |
| Medium | technical | 12 |
| Medium | dependency | 4 |
| Medium | scope | 1 |
| Low | delivery | 11 |
| High | — | **0** |

Every row states its `basis` and its probability × impact, and every owner is empty for a human
to fill. Nothing here pretends to forecast: the labels are "indicative". The absence of High is
honest — these are healthy demo projects. A register that invented a High would be worse.

---

## 8. Answers to the required questions

| # | Question | Answer |
|---|---|---|
| 1 | Are findings actionable? | Ambiguity and quality: yes, each names the requirement, the reason and the fix. Duplicates: only the 4 merge/separate ones; the 24 "retain" ones are informational. Risk: yes, each has a signal and a mitigation. |
| 2 | Relevant to project discovery? | Yes for ambiguity, quality and risk. Partly for duplicates, which mostly confirm that two related requirements are indeed related. |
| 3 | Too repetitive? | Yes, before repair: 52 identical "add an error path" findings and 20 "plural role" findings. Now: 52 still share a theme but no longer dominate severity, and 20 are gone. |
| 4 | Are early-stage requirements penalised unfairly? | Yes, in the precise sense that every functional requirement was told it lacked an error path. Partly fixed (severity, conditional awareness); the remaining 7 cases per 20 in the corpus are a standard, not a defect. |
| 5 | Understandable to a non-technical client? | Mostly. "No error or edge-case behaviour is described" is plain. "Plural role" and "no_verification" are developer vocabulary and appear in the panel as check ids. |
| 6 | Severity proportionate? | Before: no (64 of 87 ambiguity findings High). After: yes (12 High, all genuinely blocking). |
| 7 | Recommendations backed by evidence? | Every finding carries at least one span; a finding without a span cannot be created. Verified by the guard, not by inspection. |
| 8 | Can a user tell how to resolve each finding? | Yes for ambiguity (specific question), quality (per-point fix), scope (affected work) and risk (mitigation). Duplicates say "merge" or "retain" without saying which wording to keep. |

## 9. What was not done

* **No independent human review.** The reviewer of this document is the engineer who wrote the
  fixes, so this is an author review, not a study. No "users found this useful" claim is made
  anywhere.
* **No calibration against client outcomes.** Whether a 72/100 requirement is genuinely better
  than a 46/100 one is asserted by construction, not measured against delivery results.
* **No severity study.** The bands are defensible, not validated.
