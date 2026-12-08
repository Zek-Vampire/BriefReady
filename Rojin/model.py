"""Local, deterministic candidate extraction. Source wording is always preserved."""
import re
from dataclasses import dataclass


@dataclass(frozen=True)
class Topic:
    title: str
    pattern: str
    question: str
    choices: tuple[str, str]
    risk: str
    parent: str = ""


TOPICS = {
    "scope": Topic("Deliverables", r"website|app\b|platform|portal|dashboard|page|catalogue", "What should the first release deliver?", ("One focused landing page", "A multi-page experience"), "The team may estimate different deliverables."),
    "design": Topic("Visual direction", r"modern|clean|bold|minimal|design|professional|sleek|polished", "What should the visual direction look like?", ("Minimal layout with generous space", "Bold editorial layout with strong colour"), "A subjective design target can trigger repeated revisions."),
    "accounts": Topic("Customer accounts", r"account|sign.?in|log.?in|guest checkout", "Does the first release need customer accounts?", ("Yes, include customer accounts", "No, exclude customer accounts"), "Account requirements can change the delivery estimate."),
    "login": Topic("Sign-in method", r"password|magic link|sign.?in", "How should customers sign in?", ("Email and password", "Email sign-in link"), "An unspecified sign-in method can delay onboarding.", "accounts"),
    "recovery": Topic("Account recovery", r"recover|reset", "How should users recover access?", ("Email recovery link", "Support-assisted recovery"), "Users may lose access to their accounts.", "accounts"),
    "data": Topic("Account data", r"profile|customer data", "Which account details should be stored?", ("Email address only", "Email and display name"), "The team may collect unnecessary customer data.", "accounts"),
    "content": Topic("Content ownership", r"content|copy\b|photos?|images?", "Who supplies the launch content?", ("Client supplies final copy and images", "Delivery team prepares copy and images"), "Launch can stall while both sides wait for content."),
    "deadline": Topic("Delivery target", r"quickly|soon|deadline|launch|weeks?|months?|by \w+day", "What delivery milestone can both sides commit to?", ("Agree a launch date at kickoff", "Schedule a prototype review first"), "An undefined milestone creates conflicting expectations."),
    "acceptance": Topic("Acceptance criteria", r"acceptance|approved|sign.off|successful|definition of done", "How will the client accept the work?", ("Client approves the agreed checklist", "Client signs off after a walkthrough"), "The team may deliver without a shared definition of done."),
}


def extract(source):
    rows = []
    for key, topic in TOPICS.items():
        sentence = next((s.group() for s in re.finditer(r"[^.!?\n]+[.!?]?", source)
                         if re.search(topic.pattern, s.group(), re.I)), "").strip()
        rows.append(dict(id=key, title=topic.title, evidence=sentence, question=topic.question,
                         choices=topic.choices, risk=topic.risk, parent=topic.parent,
                         status="unclear" if sentence else "missing", answer="", owner=""))
    # Keep unmapped statements reviewable, including domain-specific deliverables.
    seen = {row["evidence"] for row in rows}
    statement_number = 0
    for match in re.finditer(r"[^.!?\n]+[.!?]?", source):
        quote = match.group().strip()
        if len(quote) < 3 or quote in seen:
            continue
        seen.add(quote)
        statement_number += 1
        rows.append(dict(id=f"statement-{match.start()}", title=f"Source statement {statement_number}",
                         evidence=quote, question="What wording should enter the agreed scope?",
                         choices=[quote], risk="Confirm the intended meaning with the client.",
                         parent="", status="unclear", answer="", owner=""))
    return rows


def clarify(row, message):
    words = set(re.findall(r"[a-z]+", message.lower()))
    context = set(re.findall(r"[a-z]+", " ".join([row["title"], row["question"], row["evidence"], *row["choices"]]).lower()))
    if not (words & (context - set("a an the i we to and what how of at should can do it is first will my".split()))):
        return "Let’s stay with " + row["title"].lower() + ". " + row["question"]
    if not row["choices"]:
        return row["question"]+" Describe the behaviour you need and how you would check it."
    if len(row["choices"]) == 1:
        return "Which parts of this source statement should the team commit to? Keep its wording or propose a more specific version."
    return f"For {row['title'].lower()}, one option is “{row['choices'][0]}”. Another is “{row['choices'][1]}”. Which fits your project, or what would you change?"
