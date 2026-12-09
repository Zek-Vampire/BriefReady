import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = process.env.BRIEFREADY_TEST_URL || 'http://127.0.0.1:8788';
const suffix = randomUUID().replaceAll('-', '');
const ownerHandle = `owner${suffix}`.slice(0, 48);
const editorHandle = `editor${suffix}`.slice(0, 48);
const thirdHandle = `third${suffix}`.slice(0, 48);
const password = 'Local-Test-Password-2026!';

async function request(path, method = 'GET', body, cookie) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  return { response, data, cookie: response.headers.get('set-cookie')?.split(';', 1)[0] };
}

async function upload(path, bytes, cookie) {
  const response = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', Cookie: cookie },
    body: bytes,
  });
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

test('Worker auth, project isolation, revisions, collaboration, and frontend contracts', async (t) => {
  const health = await request('/api/health');
  assert.equal(health.response.status, 200);
  assert.equal(health.data.status, 'healthy');

  const ownerSignup = await request('/api/v1/account/signup', 'POST', { handle: ownerHandle, password });
  assert.equal(ownerSignup.response.status, 201);
  assert.match(ownerSignup.cookie || '', /^br_session=/);
  assert.match(ownerSignup.response.headers.get('set-cookie') || '', /HttpOnly/);
  const ownerCookie = ownerSignup.cookie;

  const session = await request('/api/v1/account/session', 'GET', undefined, ownerCookie);
  assert.equal(session.data.user.handle, ownerHandle);

  const created = await request('/api/projects', 'POST', {
    name: 'Worker regression project',
    project_type: 'Website',
    source: 'Build a responsive website with a product catalogue and a secure login.',
  }, ownerCookie);
  assert.equal(created.response.status, 200);
  assert.ok(created.data.token);
  assert.ok(created.data.rows.length > 0);
  const token = created.data.token;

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
  });

  await t.test('matches the React invitation-code contract and binds codes to invitees', async () => {
    const invitation = await request(`/api/v1/projects/${encodeURIComponent(token)}/studio/team/invite`, 'POST', {
      handle: editorHandle,
      role: 'Reviewer',
    }, ownerCookie);
    assert.equal(invitation.response.status, 200);
    assert.ok(invitation.data.invitation);
    assert.equal(typeof invitation.data.digest, 'undefined');

    const accepted = await request('/api/v1/account/join', 'POST', { invitation: invitation.data.invitation }, editorCookie);
    assert.equal(accepted.response.status, 200);
    assert.equal(accepted.data.token, token);
    const nowMember = await request(`/api/projects/${encodeURIComponent(token)}`, 'GET', undefined, editorCookie);
    assert.equal(nowMember.response.status, 200);

    const third = await request('/api/v1/account/signup', 'POST', { handle: thirdHandle, password });
    assert.equal(third.response.status, 201);
    const reused = await request('/api/v1/account/join', 'POST', { invitation: invitation.data.invitation }, third.cookie);
    assert.equal(reused.response.status, 404);
  });

  await t.test('serves the analysis contract and persists an analysis run', async () => {
    const meta = await request('/api/v1/meta');
    assert.equal(meta.response.status, 200);
    assert.ok(Array.isArray(meta.data.finding_kinds));
    const analysis = await request(`/api/v1/projects/${encodeURIComponent(token)}/analysis`, 'POST', {
      revision: created.data.revision + 1,
      mode: 'deterministic',
    }, ownerCookie);
    assert.equal(analysis.response.status, 200);
    assert.ok(analysis.data.run?.id);
    const latest = await request(`/api/v1/projects/${encodeURIComponent(token)}/analysis/latest`, 'GET', undefined, ownerCookie);
    assert.equal(latest.response.status, 200);
    assert.equal(latest.data.run.id, analysis.data.run.id);
  });

  await t.test('stores server-extracted text and validates untrusted browser extraction provenance', async () => {
    const root = `/api/v1/projects/${encodeURIComponent(token)}/sources`;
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

    const invalid = await request(extractionPath, 'POST', {
      text,
      segments: [{ kind: 'paragraph', text, start: 2, end: text.length + 1, locator: {} }],
    }, ownerCookie);
    assert.equal(invalid.response.status, 422);
  });
});
