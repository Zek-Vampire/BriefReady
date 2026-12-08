# BriefReady V1 User Guide

## Getting started

### Create a project
1. Start the backend server (see Local Startup below).
2. Open the application in your browser.
3. Sign up or sign in (team mode) or proceed as Owner (personal mode).
4. Click "Storefront" (or your project type) and enter a plain-text description of your project idea.
5. Click "Analyse request" to extract requirements.

### Work with requirements
- The queue shows unresolved requirements ranked by severity.
- Click a requirement to view its details.
- **Editor** role: can edit requirement wording, phase, owner, etc.
- **Reviewer** role: can approve or reject requirements through designated endpoints.
- **Owner** role: can do everything including membership management.
- Editing a confirmed requirement's wording demotes it to `Unreviewed` — approval must be re-granted.

### Refine a requirement
- Open the "Refine a requirement" panel.
- Select a requirement and click "Propose wording".
- The proposal shows suggested changes (vague terms marked with `[X]`, missing actors, missing units).
- Click "Save as unapproved revision" to submit for review — this does not approve the requirement.
- A Reviewer or Owner can then approve the exact revision wording through the approval endpoint.

### Upload supporting documents
- Go to the Sources section.
- Drag and drop a PDF, DOCX, TXT, MD, XLSX or CSV file.
- Extraction runs automatically. You can view segments, full text, and extraction warnings.
- If extraction fails, you can retry it.
- Each attempt is preserved in extraction history. Historical citations remain valid even after retries.

### Verify citations
- Select a text segment and click "Verify citation" to confirm the quotation matches the source at the specified offsets.
- Link verified citations to requirements through the citation dialog.

### Plan delivery
- Add estimates for requirements (hours, confidence).
- Create scenarios to compute schedules using Critical Path Method.
- View total float, free float and critical path.
- Add resources, risks and change requests.

### Generate specifications
- Go to the Documents/Workbench section.
- Generate a technical specification (SRS, architecture, API contract, database design, test specification).
- Export as PDF, DOCX, Markdown, JSON, CSV or OpenAPI.
- Regenerate sections when inputs change; version history is preserved.

### Collaborate
- Invite team members by handle (they must register first).
- Assign roles: Editor, Reviewer or Viewer.
- Add comments on requirements, findings, sources, decisions, estimates, risks and change requests.
- Resolve comment threads when discussions are complete.
- View activity history and notifications.

## Roles and permissions

| Action | Owner | Editor | Reviewer | Viewer |
|---|---|---|---|---|
| Read requirements | Yes | Yes | Yes | Yes |
| Edit requirement wording | Yes | Yes | No | No |
| Approve requirement | Yes | No | Yes | No |
| Reject submitted revision | Yes | No | Yes | No |
| Create source/upload document | Yes | Yes | No | No |
| Create artifact/specification | Yes | Yes | No | No |
| Approve artifact | Yes | No | Yes | No |
| Manage membership | Yes | No | No | No |
| Create comments | Yes | Yes | Yes | No |
| Resolve comment threads | Yes | Yes | Yes | No |

## Local startup

### Backend
```bash
export BRIEFREADY_MODE=team
export BRIEFREADY_DB=/tmp/kilo/briefready-test.sqlite3
export PYTHONPATH=/home/siddharth/Personal_Projects/BriefReady
Siddharth/.venv/bin/python -m uvicorn Siddharth.api:app --host 127.0.0.1 --port 8000
```

### Frontend (development)
```bash
cd Godson
npm run dev
```

### Frontend (production build)
```bash
cd Godson
npm run build
```

### Run tests
```bash
export PYTHONPATH=/home/siddharth/Personal_Projects/BriefReady
Siddharth/.venv/bin/python -m pytest -q -p no:cacheprovider Anushree/
```

## What's not in V1

- Semantic AI understanding (cross-source analysis is lexical)
- Email-based password recovery or verification
- Working calendars with user-defined holidays (frontend)
- Granular section-level document editing
- Unified conversational discovery loop
- WCAG-certified accessibility

## Support

Report issues at https://github.com/Kilo-Org/kilocode/issues
