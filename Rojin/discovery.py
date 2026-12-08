"""Offline interpretation suggestions. Only a human can turn these into project decisions."""

import re

EDUCATION = [
    (
        "Student records",
        "Registrar and students",
        "Maintain enrolments and student profiles",
        "Which identifiers and records must move from existing systems?",
    ),
    (
        "Attendance tracking",
        "Lecturers and class coordinators",
        "Capture attendance per class and review exceptions",
        "Who may correct an attendance entry?",
    ),
    (
        "Learning management",
        "Teachers and learners",
        "Publish course material and track submissions",
        "What types of assignments must the first release support?",
    ),
    (
        "Examination management",
        "Examination office",
        "Schedule assessments and release results",
        "Who must approve results before publication?",
    ),
    (
        "College ERP",
        "Administrative departments",
        "Coordinate enrolment, fees and departmental workflows",
        "Which department owns the shared student record?",
    ),
]
GENERAL = [
    (
        "Self-service portal",
        "End users",
        "Submit requests and see their status",
        "Which task should users complete without staff assistance?",
    ),
    (
        "Operations workspace",
        "Staff and supervisors",
        "Assign work, handle exceptions and track completion",
        "Who owns a request at each stage?",
    ),
    (
        "Reporting workspace",
        "Decision makers",
        "Compare outcomes and investigate exceptions",
        "Which decision should the first report support?",
    ),
]


def interpretations(project):
    text = project["source"]
    educational = re.search(
        r"\b(college|school|university|campus|student)\b", text, re.I
    )
    candidates = EDUCATION if educational else GENERAL
    return [
        dict(
            title=title,
            audience=users,
            description=scope,
            question=q,
            assumption=f"The first release primarily serves {users.lower()}.",
            evidence=text[:360],
            method="Offline discovery guide",
        )
        for title, users, scope, q in candidates
    ]
