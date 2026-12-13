# Phase 6 blind-labeling set

`pairs_template.csv` is intentionally header-only until reviewers provide real, permitted examples. Never fill the acceptance set with generated or model-labeled examples.

Use exactly one gold relation per pair: `equivalent`, `contradiction`, `related_distinct`, `unrelated`, or `uncertain`. `uncertain` means the available text does not support a reliable relation, not that reviewers disagree. Both reviewers label independently before adjudication; keep their original labels and rationales, and use an independent third reviewer for disagreements.

Record a source domain, difficulty band, and license/permission for each case. Remove personal or confidential data. Freeze and hash the corpus before any evaluation run. Keep it held out from prompt, threshold, and retrieval tuning. The acceptance minimum is 200 adjudicated cases.
