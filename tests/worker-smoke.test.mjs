import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const base = process.env.BRIEFREADY_TEST_URL || 'http://127.0.0.1:8788';
const baseUrl = new URL(base);
if (baseUrl.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(baseUrl.hostname)) {
  throw new Error('Worker smoke tests only run against a local HTTP server.');
}
const suffix = randomUUID().replaceAll('-', '');
const ownerHandle = `owner${suffix}`.slice(0, 48);
const otherOwnerHandle = `other${suffix}`.slice(0, 48);
const reviewerHandle = `reviewer${suffix}`.slice(0, 48);
const editorHandle = `editor${suffix}`.slice(0, 48);
const thirdHandle = `third${suffix}`.slice(0, 48);
const orgMemberHandle = `orgmember${suffix}`.slice(0, 48);
const password = 'Local-Test-Password-2026!';
const localD1Persist = process.env.BRIEFREADY_TEST_D1_PERSIST || '/tmp/briefready-audit-local-d1-v5';
if (!localD1Persist.startsWith('/tmp/briefready-audit-local-d1-')) {
  throw new Error('Worker tests may only write to an isolated /tmp/briefready-audit-local-d1-* directory.');
}
let reviewerCookie;

function executeLocalD1(command) {
  // Invoke the installed Wrangler CLI directly (no npx/npm network lookup) and
  // keep every fixture write synchronous against this test's single D1 path.
  execFileSync(process.execPath, [
    'node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', 'briefready-db',
    '--local', '--persist-to', localD1Persist, '--command', command,
  ], {
    cwd: process.cwd(),
    stdio: 'ignore',
    env: { ...process.env, XDG_CONFIG_HOME: '/tmp/briefready-wrangler-config' },
  });
}

async function request(path, method = 'GET', body, cookie, origin = base) {
  const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
  let csrfToken;
  if (cookie && unsafe) {
    const csrf = await fetch(base + '/api/v1/account/csrf', { headers: { Cookie: cookie } });
    const data = await csrf.json().catch(() => ({}));
    csrfToken = data.token;
  }
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(unsafe && origin ? { Origin: origin } : {}),
      ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  return { response, data, cookie: response.headers.get('set-cookie')?.split(';', 1)[0] };
}

async function upload(path, bytes, cookie) {
  const csrf = await fetch(base + '/api/v1/account/csrf', { headers: { Cookie: cookie } });
  const csrfData = await csrf.json().catch(() => ({}));
  const response = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', Cookie: cookie, Origin: base, ...(csrfData.token ? { 'X-CSRF-Token': csrfData.token } : {}) },
    body: bytes,
  });
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

test('Worker auth, project isolation, revisions, collaboration, and frontend contracts', async (t) => {
  const health = await request('/api/health');
  assert.equal(health.response.status, 200);
  assert.equal(health.data.status, 'healthy');

  await t.test('returns client errors for malformed JSON instead of a Worker 500', async () => {
    const malformed = await fetch(base + '/api/v1/account/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: '{',
    });
    assert.equal(malformed.status, 400);
    const scalar = await fetch(base + '/api/v1/account/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: 'null',
    });
    assert.equal(scalar.status, 422);
  });

  const ownerSignup = await request('/api/v1/account/signup', 'POST', { handle: ownerHandle, password });
  assert.equal(ownerSignup.response.status, 201);
  assert.match(ownerSignup.cookie || '', /^br_session=/);
  assert.match(ownerSignup.response.headers.get('set-cookie') || '', /HttpOnly/);
  const ownerCookie = ownerSignup.cookie;
  const csrfResponse = await request('/api/v1/account/csrf', 'GET', undefined, ownerCookie);
  assert.equal(csrfResponse.response.status, 200);
  assert.match(csrfResponse.data.token, /^[a-f0-9]{64}$/);
  assert.match(csrfResponse.response.headers.get('cache-control') || '', /no-store/i);
  const csrfMissing = await fetch(base + '/api/v1/account/signout', { method:'POST', headers:{Origin:base,Cookie:ownerCookie,'Content-Type':'application/json'}, body:'{}' });
  assert.equal(csrfMissing.status,403,'authenticated writes require the session-bound CSRF token');
  const noOriginSignup = await fetch(base + '/api/v1/account/signup', { method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({handle:`badorigin${suffix}`.slice(0,48),password}) });
  assert.equal(noOriginSignup.status,403,'unauthenticated writes require a strict same-origin header');

  const ownerSignin = await request('/api/v1/account/signin', 'POST', { handle: ownerHandle, password });
  assert.equal(ownerSignin.response.status, 200);
  assert.match(ownerSignin.cookie || '', /^br_session=/);
  const blockedOrigin = await request('/api/v1/account/signout', 'POST', {}, ownerCookie, 'https://attacker.invalid');
  assert.equal(blockedOrigin.response.status, 403);
  const missingOrigin = await request('/api/v1/account/signout', 'POST', {}, ownerCookie, null);
  assert.equal(missingOrigin.response.status, 403);
  const signedOut = await request('/api/v1/account/signout', 'POST', {}, ownerSignin.cookie);
  assert.equal(signedOut.response.status, 200);
  const restoredSession = await request('/api/v1/account/session', 'GET', undefined, ownerCookie);
  assert.equal(restoredSession.data.user.handle, ownerHandle);

  const session = await request('/api/v1/account/session', 'GET', undefined, ownerCookie);
  assert.equal(session.data.user.handle, ownerHandle);

  await t.test('isolates organization projects and preserves the last-owner invariant', async () => {
    const org = await request('/api/v1/organizations','POST',{name:'Local regression workspace'},ownerCookie);
    assert.equal(org.response.status,201);
    const orgProject = await request('/api/projects','POST',{name:'Org-owned project',source:'Build a private client portal.',organization_id:org.data.id},ownerCookie);
    assert.equal(orgProject.response.status,200);
    assert.equal(orgProject.data.organization_id,org.data.id);
    const invitedAccount = await request('/api/v1/account/signup','POST',{handle:orgMemberHandle,password});
    assert.equal(invitedAccount.response.status,201);
    const invitation = await request(`/api/v1/organizations/${encodeURIComponent(org.data.id)}/invitations`,'POST',{handle:orgMemberHandle,role:'Member'},ownerCookie);
    assert.equal(invitation.response.status,201);
    const joined = await request('/api/v1/account/join-organization','POST',{invitation:invitation.data.invitation},invitedAccount.cookie);
    assert.equal(joined.response.status,200);
    const beforeProjectGrant = await request(`/api/projects/${encodeURIComponent(orgProject.data.token)}`,'GET',undefined,invitedAccount.cookie);
    assert.equal(beforeProjectGrant.response.status,404,'org membership alone must not grant project access');
    const promoted = await request(`/api/v1/organizations/${encodeURIComponent(org.data.id)}/members/${encodeURIComponent(invitedAccount.data.id)}`,'PATCH',{role:'Owner'},ownerCookie);
    assert.equal(promoted.response.status,200);
    const removed = await request(`/api/v1/organizations/${encodeURIComponent(org.data.id)}/members/${encodeURIComponent(ownerSignup.data.id)}`,'DELETE',undefined,ownerCookie);
    assert.equal(removed.response.status,200);
    const lastOwner = await request(`/api/v1/organizations/${encodeURIComponent(org.data.id)}/members/${encodeURIComponent(invitedAccount.data.id)}`,'DELETE',undefined,invitedAccount.cookie);
    assert.equal(lastOwner.response.status,409,'the final organization owner cannot remove themselves');
    const priorOwnerRead = await request(`/api/projects/${encodeURIComponent(orgProject.data.token)}`,'GET',undefined,ownerCookie);
    assert.equal(priorOwnerRead.response.status,404,'revoked org membership blocks existing project grants');
  });

  const created = await request('/api/projects', 'POST', {
    name: 'Worker regression project',
    project_type: 'Website',
    source: 'Build a responsive website with a product catalogue and a secure login.',
  }, ownerCookie);
  assert.equal(created.response.status, 200);
  assert.ok(created.data.token);
  assert.ok(created.data.rows.length > 0);
  const token = created.data.token;

  await t.test('lists remaining idea categories and gives concrete suggestions for all selected categories', async () => {
    const assistantProject = await request('/api/projects', 'POST', {
      name: 'Assistant category regression',
      project_type: 'Website',
      source: 'Build a website for a local bakery with opening hours and a product menu.',
    }, ownerCookie);
    assert.equal(assistantProject.response.status, 200);
    const assistantToken = assistantProject.data.token;
    // Enable the assistant flag in disposable local D1 so the suggestion flow can be
    // exercised without a live Groq credential or provider request.
    executeLocalD1(`UPDATE projects SET ai=1 WHERE token='${assistantToken}'`);
    let revision = assistantProject.data.revision;

    for (const row of assistantProject.data.rows) {
      const answer = row.id === 'accounts'
        ? row.choices[0]
        : `Confirmed for the offline assistant regression: ${row.title}.`;
      const approved = await request(`/api/projects/${encodeURIComponent(assistantToken)}/${encodeURIComponent(row.id)}`, 'PUT', {
        revision,
        answer,
      }, ownerCookie);
      assert.equal(approved.response.status, 200, approved.response.statusText);
      revision = approved.data.revision;
    }

    const offered = await request(`/api/projects/${encodeURIComponent(assistantToken)}/assistant`, 'POST', {
      message: 'what categories are still remaining',
    }, ownerCookie);
    assert.equal(offered.response.status, 200);
    const categoryIds = offered.data.exploratory_categories;
    assert.equal(categoryIds.length, 3, 'the assistant should offer three categories, matching the user-facing prompt');
    assert.equal(offered.data.exploratory_stage, 'offered');
    assert.deepEqual(offered.data.recommendations, []);
    assert.match(offered.data.reply, /not approved decisions|not part of the current scope/i);

    for (const message of [
      'then give me suggestions for all 3 categories',
      'all 3 of these, give me suggestions',
    ]) {
      const detailed = await request(`/api/projects/${encodeURIComponent(assistantToken)}/assistant`, 'POST', { message }, ownerCookie);
      assert.equal(detailed.response.status, 200);
      assert.equal(detailed.data.exploratory_stage, 'details');
      assert.deepEqual(detailed.data.exploratory_categories, categoryIds);
      assert.deepEqual(detailed.data.recommendations, []);
      assert.match(detailed.data.reply, /review before publishing/i, 'content suggestions must include a concrete review choice');
      assert.match(detailed.data.reply, /spam protection/i, 'contact suggestions must include a concrete spam-control choice');
      assert.match(detailed.data.reply, /keyboard use/i, 'accessibility suggestions must name concrete checks');
      assert.doesNotMatch(detailed.data.reply, /which area .* explore/i, 'a selected set must be answered, not re-offered');
      assert.doesNotMatch(detailed.data.reply, /\*\*/, 'assistant copy must not leak Markdown formatting markers');
    }
  });

  await t.test('keeps explicit copy and launch decisions open after the first three approvals', async () => {
    const intake = await request('/api/projects', 'POST', {
      name: 'Campaign landing page',
      source: 'Build a landing page for our summer campaign. Marketing owns the copy. We need approval before launch.',
    }, ownerCookie);
    assert.equal(intake.response.status, 200);
    const assistantToken = intake.data.token;
    const decisionIds = new Set(intake.data.rows.map((row) => row.id));
    for (const id of ['pages', 'responsive', 'hosting', 'content', 'deadline', 'acceptance']) {
      assert.ok(decisionIds.has(id), `expected source-backed decision ${id}`);
    }
    executeLocalD1(`UPDATE projects SET ai=1 WHERE token='${assistantToken}'`);

    let revision = intake.data.revision;
    for (const id of ['pages', 'responsive', 'hosting']) {
      const approved = await request(`/api/projects/${encodeURIComponent(assistantToken)}/${id}`, 'PUT', {
        revision,
        answer: `Initial decision approved for ${id}.`,
      }, ownerCookie);
      assert.equal(approved.response.status, 200);
      revision = approved.data.revision;
    }
    const afterThree = await request(`/api/projects/${encodeURIComponent(assistantToken)}`, 'GET', undefined, ownerCookie);
    assert.equal(afterThree.data.readiness, 50, 'three of six source-backed decisions must not report full completion');

    const more = await request(`/api/projects/${encodeURIComponent(assistantToken)}/assistant`, 'POST', {
      message: 'give me more suggestions',
    }, ownerCookie);
    assert.equal(more.response.status, 200);
    assert.deepEqual(more.data.recommendations.map((rec) => rec.topic), ['content', 'deadline', 'acceptance']);
    assert.equal(more.data.exploratory_stage, 'recommendations');
    assert.ok(more.data.recommendations.every((rec) => decisionIds.has(rec.topic)));

    const nextIdeas = await request(`/api/projects/${encodeURIComponent(assistantToken)}/assistant`, 'POST', {
      message: 'give me more suggestions',
    }, ownerCookie);
    assert.equal(nextIdeas.response.status, 200);
    assert.equal(nextIdeas.data.exploratory_stage, 'offered');
    assert.equal(nextIdeas.data.exploratory_categories.length, 3);
  });

  await t.test('resolves replacement suggestions across turns without changing the selected decision', async () => {
    const intake = await request('/api/projects', 'POST', {
      name: 'Refund replacement regression',
      project_type: 'E-commerce',
      source: 'Build an e-commerce website with payment processing and a clear process for handling refunds.',
    }, ownerCookie);
    assert.equal(intake.response.status, 200);
    const assistantToken = intake.data.token;
    const allRows = intake.data.allRows ?? intake.data.rows;
    const refundRow = allRows.find((row) => row.id === 'refunds' || /refund/i.test(row.title));
    const paymentRow = allRows.find((row) => row.id === 'payment');
    assert.ok(refundRow, `deterministic intake should create the refunds decision; got ${intake.data.rows.map((row) => `${row.id}:${row.title}`).join(', ')}`);
    assert.ok(paymentRow, 'deterministic intake should create the parent payment decision');
    executeLocalD1(`UPDATE projects SET ai=1 WHERE token='${assistantToken}'`);

    const paymentApproved = await request(`/api/projects/${encodeURIComponent(assistantToken)}/payment`, 'PUT', {
      revision: intake.data.revision,
      answer: 'Payment processing is handled by the project team.',
    }, ownerCookie);
    assert.equal(paymentApproved.response.status, 200);
    const approved = await request(`/api/projects/${encodeURIComponent(assistantToken)}/${encodeURIComponent(refundRow.id)}`, 'PUT', {
      revision: paymentApproved.data.revision,
      answer: 'Refunds are reviewed by the project owner.',
    }, ownerCookie);
    assert.equal(approved.response.status, 200);
    const confirmedAnswer = approved.data.rows.find((row) => row.id === refundRow.id).answer;

    const ask = async (message) => request(`/api/projects/${encodeURIComponent(assistantToken)}/assistant`, 'POST', { message }, ownerCookie);
    const clarification = await ask('give me more suggestions to replace');
    assert.equal(clarification.response.status, 200);
    assert.deepEqual(clarification.data.recommendations, []);
    assert.equal(clarification.data.conversation_intent?.kind, 'replacement');
    assert.equal(clarification.data.conversation_intent?.state, 'awaiting_topic');

    const alternatives = await ask('refunds');
    assert.equal(alternatives.response.status, 200);
    assert.deepEqual(alternatives.data.recommendations.map((rec) => rec.topic), [refundRow.id]);
    assert.match(alternatives.data.reply, /only a proposal|remains unchanged/i);
    assert.equal(alternatives.data.conversation_intent, undefined, 'fulfilled replacement intent must be cleared');
    const afterAlternative = await request(`/api/projects/${encodeURIComponent(assistantToken)}`, 'GET', undefined, ownerCookie);
    const unchangedRefund = afterAlternative.data.rows.find((row) => row.id === refundRow.id);
    assert.equal(unchangedRefund.answer, confirmedAnswer);
    assert.equal(unchangedRefund.lifecycle, 'Confirmed');

    const cancelPrompt = await ask('give me more suggestions to replace');
    assert.equal(cancelPrompt.data.conversation_intent?.state, 'awaiting_topic');
    const cancelled = await ask('cancel that');
    assert.equal(cancelled.response.status, 200);
    assert.match(cancelled.data.reply, /cancelled/i);
    assert.equal(cancelled.data.conversation_intent, undefined);
    assert.deepEqual(cancelled.data.recommendations, []);

    const unrelatedPrompt = await ask('give me more suggestions to replace');
    assert.equal(unrelatedPrompt.data.conversation_intent?.state, 'awaiting_topic');
    const unrelated = await ask('what is the weather today?');
    assert.equal(unrelated.response.status, 200);
    assert.match(unrelated.data.reply, /couldn’t match|couldn't match|cancelled/i);
    assert.equal(unrelated.data.conversation_intent, undefined);
    assert.deepEqual(unrelated.data.recommendations, []);

    const ordinaryPrompt = await ask('give me more suggestions to replace');
    assert.equal(ordinaryPrompt.data.conversation_intent?.state, 'awaiting_topic');
    const ordinarySuggestions = await ask('give me more suggestions');
    assert.equal(ordinarySuggestions.response.status, 200);
    assert.equal(ordinarySuggestions.data.conversation_intent, undefined);
    assert.doesNotMatch(ordinarySuggestions.data.reply, /replacement request|which one decision/i);
    assert.ok(ordinarySuggestions.data.recommendations.length > 0 || ordinarySuggestions.data.exploratory_categories?.length > 0);
  });

  await t.test('repairs older projects with missing source-backed decisions when more suggestions are requested', async () => {
    const source = 'Build a landing page for our summer campaign. Marketing owns the copy. We need approval before launch.';
    const intake = await request('/api/projects', 'POST', {
      name: 'Older campaign project', source,
    }, ownerCookie);
    assert.equal(intake.response.status, 200);
    const legacyToken = intake.data.token;
    executeLocalD1(
      `DELETE FROM entities WHERE project='${legacyToken}' AND kind='rows' AND id IN ('content','deadline','acceptance'); ` +
      `UPDATE projects SET ai=1 WHERE token='${legacyToken}'`
    );

    let revision = intake.data.revision;
    for (const id of ['pages', 'responsive', 'hosting']) {
      const approved = await request(`/api/projects/${encodeURIComponent(legacyToken)}/${id}`, 'PUT', {
        revision, answer: `Approved ${id}.`,
      }, ownerCookie);
      assert.equal(approved.response.status, 200);
      revision = approved.data.revision;
    }
    const more = await request(`/api/projects/${encodeURIComponent(legacyToken)}/assistant`, 'POST', {
      message: 'give me more suggestions',
    }, ownerCookie);
    assert.equal(more.response.status, 200);
    assert.deepEqual(more.data.recommendations.map((rec) => rec.topic), ['content', 'deadline', 'acceptance']);
    const repaired = await request(`/api/projects/${encodeURIComponent(legacyToken)}`, 'GET', undefined, ownerCookie);
    assert.equal(repaired.data.rows.length, 6);
    assert.equal(repaired.data.readiness, 50);
  });

  const editorSignup = await request('/api/v1/account/signup', 'POST', { handle: editorHandle, password });
  assert.equal(editorSignup.response.status, 201);
  const editorCookie = editorSignup.cookie;

  await t.test('rejects non-members and unauthenticated project reads', async () => {
    const anonymous = await request(`/api/projects/${encodeURIComponent(token)}`);
    assert.equal(anonymous.response.status, 401);
    const stranger = await request(`/api/projects/${encodeURIComponent(token)}`, 'GET', undefined, editorCookie);
    assert.equal(stranger.response.status, 404);
  });

  await t.test('creates owner membership and enforces optimistic revision conflicts', async () => {
    const row = created.data.rows[0];
    const changed = await request(`/api/projects/${encodeURIComponent(token)}/${encodeURIComponent(row.id)}`, 'PUT', {
      revision: created.data.revision,
      answer: 'The agreed outcome is recorded for this local regression check.',
      owner: ownerHandle,
    }, ownerCookie);
    assert.equal(changed.response.status, 200);
    assert.equal(changed.data.revision, created.data.revision + 1);
    const stale = await request(`/api/projects/${encodeURIComponent(token)}/${encodeURIComponent(row.id)}`, 'PUT', {
      revision: created.data.revision,
      answer: 'This stale update must be rejected.',
    }, ownerCookie);
    assert.equal(stale.response.status, 409);

    const concurrent = await Promise.all([
      request(`/api/projects/${encodeURIComponent(token)}/${encodeURIComponent(row.id)}`, 'PUT', {
        revision: changed.data.revision,
        answer: 'Concurrent update A wins exactly once.',
      }, ownerCookie),
      request(`/api/projects/${encodeURIComponent(token)}/${encodeURIComponent(row.id)}`, 'PUT', {
        revision: changed.data.revision,
        answer: 'Concurrent update B must not partially persist.',
      }, ownerCookie),
    ]);
    assert.deepEqual(concurrent.map((result) => result.response.status).sort(), [200, 409]);
    const persisted = await request(`/api/projects/${encodeURIComponent(token)}`, 'GET', undefined, ownerCookie);
    assert.equal(persisted.data.revision, changed.data.revision + 1);
    const baselineAnswer = persisted.data.rows.find((item) => item.id === row.id).answer;

    const proposed = 'The catalogue displays each product name, price, and availability.';
    const applied = await request(`/api/v1/projects/${encodeURIComponent(token)}/studio/requirements/${encodeURIComponent(row.id)}/refinements/apply`, 'POST', {
      text: proposed,
      revision: persisted.data.revision,
    }, ownerCookie);
    assert.equal(applied.response.status, 200);
    const pendingProject = await request(`/api/projects/${encodeURIComponent(token)}`, 'GET', undefined, ownerCookie);
    const pendingRow = pendingProject.data.rows.find((item) => item.id === row.id);
    assert.equal(pendingRow.refinement_revision, applied.data.revision);
    assert.equal(pendingRow.answer, baselineAnswer, 'pending wording must not replace the current requirement before review');
    const mismatchedApproval = await request(`/api/projects/${encodeURIComponent(token)}/${encodeURIComponent(row.id)}`, 'PUT', {
      revision: pendingProject.data.revision,
      answer: 'Different wording must not settle this pending revision.',
    }, ownerCookie);
    assert.equal(mismatchedApproval.response.status, 409);
    const afterMismatch = await request(`/api/projects/${encodeURIComponent(token)}`, 'GET', undefined, ownerCookie);
    assert.equal(afterMismatch.data.revision, pendingProject.data.revision);
    const approved = await request(`/api/projects/${encodeURIComponent(token)}/${encodeURIComponent(row.id)}`, 'PUT', {
		revision: pendingProject.data.revision,
		answer: proposed,
		refinement: applied.data.revision,
    }, ownerCookie);
    assert.equal(approved.response.status, 200);
    const approvedRow = approved.data.rows.find((item) => item.id === row.id);
    assert.equal(approvedRow.approved_revision, applied.data.revision);
    const revisionHistory = await request(`/api/v1/projects/${encodeURIComponent(token)}/studio/items/${encodeURIComponent(applied.data.revision)}/versions`, 'GET', undefined, ownerCookie);
    assert.equal(revisionHistory.response.status, 200);
    assert.equal(revisionHistory.data[0].status, 'approved');

    const secondProposal = 'The catalogue displays product name and current price.';
    const secondPending = await request(`/api/v1/projects/${encodeURIComponent(token)}/studio/requirements/${encodeURIComponent(row.id)}/refinements/apply`, 'POST', {
      text: secondProposal,
      revision: approved.data.revision,
    }, ownerCookie);
    assert.equal(secondPending.response.status, 200);
    const afterSecond = await request(`/api/projects/${encodeURIComponent(token)}`, 'GET', undefined, ownerCookie);
    const thirdProposal = 'The catalogue displays product name, current price, and stock status.';
    const thirdPending = await request(`/api/v1/projects/${encodeURIComponent(token)}/studio/requirements/${encodeURIComponent(row.id)}/refinements/apply`, 'POST', {
      text: thirdProposal,
      revision: afterSecond.data.revision,
    }, ownerCookie);
    assert.equal(thirdPending.response.status, 200);
    const secondHistory = await request(`/api/v1/projects/${encodeURIComponent(token)}/studio/items/${encodeURIComponent(secondPending.data.revision)}/versions`, 'GET', undefined, ownerCookie);
    assert.equal(secondHistory.data[0].status, 'superseded');
    const thirdProject = await request(`/api/projects/${encodeURIComponent(token)}`, 'GET', undefined, ownerCookie);
    const thirdRow = thirdProject.data.rows.find((item) => item.id === row.id);
    assert.equal(thirdRow.refinement_revision, thirdPending.data.revision);
    assert.equal(thirdRow.answer, proposed, 'a newer pending proposal must leave the approved answer intact');
    const rejectedRevision = await request(`/api/v1/projects/${encodeURIComponent(token)}/studio/items/${encodeURIComponent(thirdPending.data.revision)}/review`, 'POST', {
      version: 1,
      state: 'rejected',
      rationale: 'Keep the currently approved wording.',
    }, ownerCookie);
    assert.equal(rejectedRevision.response.status, 200);
    assert.equal(rejectedRevision.data.status, 'rejected');
    const afterRejectedRevision = await request(`/api/projects/${encodeURIComponent(token)}`, 'GET', undefined, ownerCookie);
    const unchangedRequirement = afterRejectedRevision.data.rows.find((item) => item.id === row.id);
    assert.equal(unchangedRequirement.answer, proposed);
    assert.equal(unchangedRequirement.refinement_revision, undefined);
  });

  await t.test('matches the React invitation-code contract and binds codes to invitees', async () => {
    const invitation = await request(`/api/v1/projects/${encodeURIComponent(token)}/studio/team/invite`, 'POST', {
      handle: editorHandle,
      role: 'Editor',
    }, ownerCookie);
    assert.equal(invitation.response.status, 200);
    assert.ok(invitation.data.invitation);
    assert.equal(typeof invitation.data.digest, 'undefined');

    const accepted = await request('/api/v1/account/join', 'POST', { invitation: invitation.data.invitation }, editorCookie);
    assert.equal(accepted.response.status, 200);
    assert.equal(accepted.data.token, token);
    const nowMember = await request(`/api/projects/${encodeURIComponent(token)}`, 'GET', undefined, editorCookie);
    assert.equal(nowMember.response.status, 200);

    const reviewerSignup = await request('/api/v1/account/signup', 'POST', { handle: reviewerHandle, password });
    assert.equal(reviewerSignup.response.status, 201);
    reviewerCookie = reviewerSignup.cookie;
    const reviewerInvitation = await request(`/api/v1/projects/${encodeURIComponent(token)}/studio/team/invite`, 'POST', {
      handle: reviewerHandle,
      role: 'Reviewer',
    }, ownerCookie);
    assert.equal(reviewerInvitation.response.status, 200);
    const acceptRace = await Promise.all([
      request('/api/v1/account/join', 'POST', { invitation: reviewerInvitation.data.invitation }, reviewerSignup.cookie),
      request('/api/v1/account/join', 'POST', { invitation: reviewerInvitation.data.invitation }, reviewerSignup.cookie),
    ]);
    const statuses = acceptRace.map((result) => result.response.status).sort();
    assert.equal(statuses.filter((status) => status === 200).length, 1);
    const rejectedStatus = statuses.find((status) => status !== 200);
    assert.ok([404, 409].includes(rejectedStatus), `unexpected invitation race result: ${statuses}`);

    const team = await request(
      `/api/v1/projects/${encodeURIComponent(token)}/studio`,
      'GET', undefined, ownerCookie
    );
    assert.equal(team.response.status, 200);
    assert.ok(Array.isArray(team.data.members));
    assert.equal(
      team.data.members.filter((member) => member.id === reviewerSignup.data.id).length,
      1
    );

    const replay = await request('/api/v1/account/join', 'POST', { invitation: reviewerInvitation.data.invitation }, reviewerSignup.cookie);
    assert.ok([404, 409].includes(replay.response.status));

    const thirdSignup = await request('/api/v1/account/signup', 'POST', { handle: thirdHandle, password });
    assert.equal(thirdSignup.response.status, 201);
    const foreignInvitee = await request('/api/v1/account/join', 'POST', { invitation: reviewerInvitation.data.invitation }, thirdSignup.cookie);
    assert.equal(foreignInvitee.response.status, 404);
  });

  await t.test('serves the analysis contract and persists an analysis run', async () => {
    const meta = await request('/api/v1/meta');
    assert.equal(meta.response.status, 200);
    assert.ok(Array.isArray(meta.data.finding_kinds));
    const unconsentedSemantic = await request(`/api/v1/projects/${encodeURIComponent(token)}/analysis`, 'POST', {
      revision: (await request(`/api/projects/${encodeURIComponent(token)}`, 'GET', undefined, ownerCookie)).data.revision,
      mode: 'semantic',
    }, ownerCookie);
    assert.equal(unconsentedSemantic.response.status, 403, 'semantic analysis must require explicit per-project AI consent');
    const currentProject = await request(`/api/projects/${encodeURIComponent(token)}`, 'GET', undefined, ownerCookie);
    const analysis = await request(`/api/v1/projects/${encodeURIComponent(token)}/analysis`, 'POST', {
      revision: currentProject.data.revision,
      mode: 'deterministic',
    }, ownerCookie);
    assert.equal(analysis.response.status, 200);
    assert.ok(analysis.data.run?.id);
    assert.deepEqual(Object.keys(analysis.data.counts.by_kind).sort(), [...meta.data.finding_kinds].sort());
    assert.equal(analysis.data.counts.total, analysis.data.findings.length);
    assert.equal(Object.values(analysis.data.counts.by_kind).reduce((sum, value) => sum + value, 0), analysis.data.counts.total);
    assert.equal(Object.values(analysis.data.counts.by_status).reduce((sum, value) => sum + value, 0), analysis.data.counts.total);
    const latest = await request(`/api/v1/projects/${encodeURIComponent(token)}/analysis/latest`, 'GET', undefined, ownerCookie);
    assert.equal(latest.response.status, 200);
    assert.equal(latest.data.run.id, analysis.data.run.id);
    assert.deepEqual(latest.data.counts, analysis.data.counts);

    const finding = analysis.data.findings[0];
    assert.ok(finding, 'the deterministic analysis fixture should produce a reviewable finding');
    const findingPath = `/api/v1/projects/${encodeURIComponent(token)}/findings/${encodeURIComponent(finding.id)}`;
    const editorBlocked = await request(findingPath, 'POST', { revision: currentProject.data.revision, action: 'accept' }, editorCookie);
    assert.equal(editorBlocked.response.status, 403);
    const reviewerAccepted = await request(findingPath, 'POST', { revision: currentProject.data.revision, action: 'accept' }, reviewerCookie);
    assert.equal(reviewerAccepted.response.status, 200);
    const concurrentFindingReviews = await Promise.all([
      request(findingPath, 'POST', { revision: currentProject.data.revision, action: 'resolve', note: 'Resolution A.' }, reviewerCookie),
      request(findingPath, 'POST', { revision: currentProject.data.revision, action: 'resolve', note: 'Resolution B.' }, reviewerCookie),
    ]);
    assert.deepEqual(concurrentFindingReviews.map((result) => result.response.status).sort(), [200, 409]);
    const reviewerUploadBlocked = await upload(`/api/v1/projects/${encodeURIComponent(token)}/sources?filename=not-allowed.txt`, 'not allowed', reviewerCookie);
    assert.equal(reviewerUploadBlocked.response.status, 403);
    const reviewerAssistantBlocked = await request(`/api/projects/${encodeURIComponent(token)}/assistant`, 'POST', { message: 'read-only role' }, reviewerCookie);
    assert.equal(reviewerAssistantBlocked.response.status, 403);
  });

  await t.test('stores server-extracted text and validates untrusted browser extraction provenance', async () => {
    const root = `/api/v1/projects/${encodeURIComponent(token)}/sources`;
    const currentProject = await request(`/api/projects/${encodeURIComponent(token)}`, 'GET', undefined, ownerCookie);
    const requirementId = currentProject.data.allRows[0].id;
    const plain = await upload(`${root}?filename=brief.txt`, 'First requirement.\nSecond requirement.', ownerCookie);
    assert.equal(plain.response.status, 201);
    assert.equal(plain.data.version.extraction.meta.provenance, 'server_verified');
    const plainText = await request(`${root}/${plain.data.source.id}/versions/${plain.data.version.id}/text`, 'GET', undefined, ownerCookie);
    assert.equal(plainText.response.status, 200);
    assert.equal(plainText.data.text, 'First requirement.\nSecond requirement.');

    const docx = await upload(`${root}?filename=brief.docx`, 'opaque original document bytes', ownerCookie);
    assert.equal(docx.response.status, 201);
    const text = 'Browser extracted text';
    const extractionPath = `${root}/${docx.data.source.id}/versions/${docx.data.version.id}/extraction`;
    const extraction = await request(extractionPath, 'POST', {
      text,
      segments: [{ kind: 'paragraph', text, start: 0, end: text.length, locator: { paragraph: 1 } }],
      warnings: [],
      meta: { pages: 1, verified: true },
      extractor: 'browser-docx',
      extractor_version: 'client-1.0',
    }, ownerCookie);
    assert.equal(extraction.response.status, 201);
    assert.equal(extraction.data.extraction.meta.provenance, 'client_extracted');
    assert.equal(extraction.data.extraction.meta.verified, false);
    const segments = await request(`${root}/${docx.data.source.id}/versions/${docx.data.version.id}/segments`, 'GET', undefined, ownerCookie);
    assert.equal(segments.response.status, 200);
    assert.equal(segments.data.segments[0].text, text);

    const verified = await request(`${root}/${docx.data.source.id}/evidence`, 'POST', {
      version_id: docx.data.version.id,
      extraction_id: extraction.data.extraction.id,
      segment_id: segments.data.segments[0].id,
      quote: text,
    }, ownerCookie);
    assert.equal(verified.response.status, 200);
    const citation = await request(`/api/v1/projects/${encodeURIComponent(token)}/studio/citations`, 'POST', {
      ...verified.data.evidence,
      requirement: requirementId,
      title: 'Verified source citation',
    }, ownerCookie);
    assert.equal(citation.response.status, 200);
    const forgedCitation = await request(`/api/v1/projects/${encodeURIComponent(token)}/studio/citations`, 'POST', {
      ...verified.data.evidence,
      quote: 'Not from this source',
      requirement: requirementId,
    }, ownerCookie);
    assert.equal(forgedCitation.response.status, 422);

    const invalid = await request(extractionPath, 'POST', {
      text,
      segments: [{ kind: 'paragraph', text, start: 2, end: text.length + 1, locator: {} }],
    }, ownerCookie);
    assert.equal(invalid.response.status, 422);

    const versionUploads = await Promise.all([
      upload(`${root}?filename=version-a.txt&version_of=${encodeURIComponent(docx.data.source.id)}`, 'Concurrent source version A.', ownerCookie),
      upload(`${root}?filename=version-b.txt&version_of=${encodeURIComponent(docx.data.source.id)}`, 'Concurrent source version B.', ownerCookie),
    ]);
    const uploadStatuses = versionUploads.map((result) => result.response.status).sort();
    assert.ok(JSON.stringify(uploadStatuses) === JSON.stringify([201, 201]) || JSON.stringify(uploadStatuses) === JSON.stringify([201, 409]));
    const sourceHistory = await request(`${root}/${docx.data.source.id}`, 'GET', undefined, ownerCookie);
    assert.equal(sourceHistory.response.status, 200);
    assert.equal(sourceHistory.data.source.version_count, 1 + uploadStatuses.filter((status) => status === 201).length);
    assert.deepEqual(sourceHistory.data.versions.map((version) => version.version).sort((a, b) => a - b),
      Array.from({ length: sourceHistory.data.source.version_count }, (_, index) => index + 1));
  });

  await t.test('keeps source versions, extraction text, and drift inside their project', async () => {
    const otherSignup = await request('/api/v1/account/signup', 'POST', { handle: otherOwnerHandle, password });
    assert.equal(otherSignup.response.status, 201);
    const otherProject = await request('/api/projects', 'POST', {
      name: 'Second isolated regression project',
      project_type: 'Website',
      source: 'A separate project with private source material.',
    }, otherSignup.cookie);
    assert.equal(otherProject.response.status, 200);
    const foreignToken = otherProject.data.token;
    const foreignMemberCannotReadOwnProjectAsOther = await request(`/api/projects/${encodeURIComponent(token)}`, 'GET', undefined, otherSignup.cookie);
    assert.equal(foreignMemberCannotReadOwnProjectAsOther.response.status, 404);
    const ownerCannotReadForeignProject = await request(`/api/projects/${encodeURIComponent(foreignToken)}`, 'GET', undefined, ownerCookie);
    assert.equal(ownerCannotReadForeignProject.response.status, 404);
    const foreignRoot = `/api/v1/projects/${encodeURIComponent(foreignToken)}/sources`;
    const foreignUpload = await upload(`${foreignRoot}?filename=private.txt`, 'Private source text belongs to another project.', otherSignup.cookie);
    assert.equal(foreignUpload.response.status, 201);
    const sourceId = foreignUpload.data.source.id;
    const versionId = foreignUpload.data.version.id;
    const extractionId = foreignUpload.data.version.extraction.id;
    const foreignArtifact = await request(`/api/v1/projects/${encodeURIComponent(foreignToken)}/studio/artifacts`, 'POST', {
      kind: 'Requirements specification',
      title: 'Private artifact',
      requirements: [otherProject.data.rows[0].id],
    }, otherSignup.cookie);
    assert.equal(foreignArtifact.response.status, 200);
    const artifactRoot = `/api/v1/projects/${encodeURIComponent(foreignToken)}/studio/items/${encodeURIComponent(foreignArtifact.data.id)}`;
    const artifactSubmitted = await request(`${artifactRoot}/review`, 'POST', {
      version: 1, state: 'submitted', rationale: 'Ready for review.',
    }, otherSignup.cookie);
    assert.equal(artifactSubmitted.response.status, 200);
    const artifactApproved = await request(`${artifactRoot}/review`, 'POST', {
      version: 2, state: 'approved', rationale: 'Approved for this project.',
    }, otherSignup.cookie);
    assert.equal(artifactApproved.response.status, 200);
    const editedArtifact = await request(artifactRoot, 'PUT', {
      version: 3, text: 'A revised document awaiting approval.',
    }, otherSignup.cookie);
    assert.equal(editedArtifact.response.status, 200);
    assert.equal(editedArtifact.data.status, 'draft', 'editing an approved artifact must require a new review');
    const artifactVersions = await request(`${artifactRoot}/versions`, 'GET', undefined, otherSignup.cookie);
    assert.equal(artifactVersions.response.status, 200);
    assert.equal(artifactVersions.data.find((version) => version.version === 3).status, 'approved');
    assert.equal(artifactVersions.data.find((version) => version.version === 4).status, 'draft');
    const artifactResubmitted = await request(`${artifactRoot}/review`, 'POST', {
      version: 4, state: 'submitted', rationale: 'Review the new draft.',
    }, otherSignup.cookie);
    assert.equal(artifactResubmitted.response.status, 200);
    const artifactReapproved = await request(`${artifactRoot}/review`, 'POST', {
      version: 5, state: 'approved', rationale: 'The revised version is approved.',
    }, otherSignup.cookie);
    assert.equal(artifactReapproved.response.status, 200);
    const regeneratedArtifact = await request(`${artifactRoot}/regenerate`, 'POST', {
      version: 6, rationale: 'Regenerate from the latest requirement state.',
    }, otherSignup.cookie);
    assert.equal(regeneratedArtifact.response.status, 200);
    assert.equal(regeneratedArtifact.data.status, 'draft');
    assert.equal(regeneratedArtifact.data.version, 7);
    const ownRoot = `/api/v1/projects/${encodeURIComponent(token)}/sources`;

    const foreignPaths = [
      `${ownRoot}/${sourceId}/versions/${versionId}/text`,
      `${ownRoot}/${sourceId}/versions/${versionId}/segments`,
      `${ownRoot}/${sourceId}/versions/${versionId}/extractions`,
      `${ownRoot}/${sourceId}/versions/${versionId}/extractions/${extractionId}/segments`,
      `${ownRoot}/${sourceId}/versions/${versionId}/extractions/${extractionId}/text`,
      `/api/v1/projects/${encodeURIComponent(token)}/studio/drift/${sourceId}`,
      `/api/v1/projects/${encodeURIComponent(token)}/studio/items/${foreignArtifact.data.id}/versions`,
      `/api/v1/projects/${encodeURIComponent(token)}/studio/items/${foreignArtifact.data.id}/diff/1/1`,
      `/api/v1/projects/${encodeURIComponent(token)}/studio/items/${foreignArtifact.data.id}/export/json`,
    ];
    for (const path of foreignPaths) {
      const result = await request(path, 'GET', undefined, ownerCookie);
      assert.equal(result.response.status, 404, `${path} must not disclose another project's source data`);
    }
  });
});
