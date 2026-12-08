"""Regression tests for the defects found by the Phase 1.5 independent evaluation.

Each test names the defect it locks down. The reproduction is the failure that was measured
before the fix; the assertion is the behaviour a reviewer depends on afterwards.
"""

import pytest

from Siddharth.app.intelligence import ambiguity, duplicates, quality, text

# --------------------------------------------------------------------- defect D-1
# `missing_error_handling` fired on requirements that already described their edge cases,
# because it only recognised the literal vocabulary of failure ("error", "invalid", "retry").
# Measured: 16 of 20 well-specified multi-condition requirements were flagged.


@pytest.mark.parametrize(
    "requirement",
    [
        "If the customer is signed in, the cart is restored; otherwise a guest cart is created.",
        "When payment fails, the order is held for 24 hours and the customer is emailed.",
        "If stock is zero, the product page shows an out-of-stock notice.",
        "When a refund is approved, the payment provider is called within 1 hour.",
        "The admin dashboard shows daily sales totals, and if no sales occurred it shows zero.",
        "If the client supplies no logo by 2027-03-01, the agency uses the placeholder.",
    ],
)
def test_conditional_requirements_do_not_ask_for_error_handling(requirement):
    checks, _ = ambiguity.checks_for(
        {"id": "checkout", "answer": requirement, "category": "Functional"},
        requirement,
        {"customer"},
    )
    assert "missing_error_handling" not in checks


def test_requirement_without_any_edge_behaviour_is_still_flagged():
    requirement = "The dashboard must display the total."
    checks, _ = ambiguity.checks_for(
        {"id": "dashboard", "answer": requirement, "category": "Functional"}, requirement, set()
    )
    assert "missing_error_handling" in checks


# --------------------------------------------------------------------- defect D-2
# A merge recommendation was produced for requirements that disagree: opposite operations
# ("block" / "unblock") and different numbers ("1000 users" / "5000 users") scored above the
# paraphrase threshold. Measured: 10 of 50 distinct pairs were told to merge.


@pytest.mark.parametrize(
    "left,right",
    [
        ("Admins can block a customer account.", "Admins can unblock a customer account."),
        ("Admins can create discount codes.", "Admins can deactivate discount codes."),
        ("Products can be imported from a spreadsheet.", "Products can be exported to a spreadsheet."),
        ("The site must support 1000 concurrent users.", "The site must support 5000 concurrent users."),
        ("The dashboard shows revenue for the last 30 days.",
         "The dashboard shows revenue for the last 12 months."),
    ],
)
def test_disagreeing_requirements_are_never_told_to_merge(left, right):
    verdict = duplicates.classify(left, right, same_topic=True)
    classification = verdict[0] if verdict else None
    # `overlap` / `related_distinct` are still reported; they just never say "merge".
    assert classification not in {"exact", "paraphrase"}


def test_genuine_duplicates_are_still_detected_after_the_guard():
    # The guard must not suppress a real duplicate: only true opposites are listed.
    verdict = duplicates.classify(
        "Admins must be able to add new products.",
        "Administrators can create new product listings.",
        same_topic=True,
    )
    assert verdict is not None


def test_disagreements_explains_itself():
    reasons = duplicates.disagreements(
        "Admins can block a customer account.", "Admins can unblock a customer account."
    )
    assert reasons and "opposing" in reasons[0]


# --------------------------------------------------------------------- defect D-3
# The vague lexicon omitted common unmeasurable words, so "Uptime must be high",
# "Load time must be acceptable" and "Storage must be sufficient" produced no ambiguity
# finding at all. Measured: 3 of 30 ambiguous requirements were missed.


@pytest.mark.parametrize(
    "requirement",
    [
        "Uptime must be high.",
        "Load time must be acceptable.",
        "Performance must be excellent.",
        "Storage must be sufficient.",
        "The site must have lots of products.",
        "The app must support as many devices as possible.",
    ],
)
def test_obviously_unmeasurable_requirements_are_flagged(requirement):
    checks, _ = ambiguity.checks_for(
        {"id": "performance", "answer": requirement, "category": "Performance"}, requirement, set()
    )
    assert checks, f"no ambiguity check fired for {requirement!r}"


def test_lexicon_additions_are_whole_word_matches():
    assert "high" in text.vague_terms("Uptime must be high.")
    assert text.vague_terms("The highest tier") == []


# --------------------------------------------------------------------- defect D-4
# A written-out deadline ("by 2027-03-01", "Friday") was treated as having no measurable
# target, and a quantified non-functional requirement ("99.9% monthly") was told it had no
# verification method.


def test_written_out_deadline_counts_as_a_measurable_target():
    requirement = "The site must launch by 2027-03-01."
    checks, _ = ambiguity.checks_for(
        {"id": "deadline", "answer": requirement, "category": "Delivery"}, requirement, set()
    )
    assert "missing_numeric_target" not in checks


def test_asap_is_still_not_a_measurable_deadline():
    requirement = "The site should launch ASAP."
    checks, _ = ambiguity.checks_for(
        {"id": "deadline", "answer": requirement, "category": "Delivery"}, requirement, set()
    )
    assert "missing_numeric_target" in checks


def test_quantified_non_functional_requirement_needs_no_verification_prompt():
    requirement = "The site remains available at 99.9% monthly."
    checks, _ = ambiguity.checks_for(
        {"id": "availability", "answer": requirement, "category": "Non-functional"},
        requirement,
        set(),
    )
    assert "no_verification" not in checks


# --------------------------------------------------------------------- defect D-5
# A performance requirement whose text named the topic was scored as though no numeric target
# were ever required, because the rubric only looked at the row id.


def test_quality_holds_a_named_numeric_topic_to_a_target():
    scored = quality.score_row(
        {"id": "content", "answer": "Page load time must be under 2 seconds.", "title": "Content"}
    )
    credits = {entry["rule_id"]: entry for entry in scored["deductions"]}
    assert credits["completeness.target"]["points"] == 5


def test_quality_still_credits_a_non_numeric_topic():
    scored = quality.score_row({"id": "content", "answer": "The content team owns copy.", "title": "Content"})
    credits = {entry["rule_id"]: entry for entry in scored["deductions"]}
    assert credits["completeness.target"]["points"] == 5


# --------------------------------------------------------------------- statement splitting


def test_split_sentences_produces_exact_offsets():
    from Siddharth.app.intelligence.sources import split_sentences

    text_value = "Guest checkout is available. Customers must register before payment."
    for start, end, quote in split_sentences(text_value):
        assert text_value[start:end] == quote
