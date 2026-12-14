import { build } from 'esbuild';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
let seal, unseal, JiraWebhookAdmin, api;
test.before(async () => {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents:
        "export * from './src/integrations/credentials';export * from './src/integrations/jira';export * from './src/integrations/contracts'",
    },
    platform: 'node',
    bundle: true,
    format: 'esm',
    write: false,
  });
  ({ seal, unseal, JiraWebhookAdmin, api } = await import(
    'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
  ));
});
const e = {
  DELIVERY_KEY: randomBytes(32).toString('hex'),
  DELIVERY_KEY_ID: 'v1',
  DELIVERY_ORIGIN: 'https://local.example',
};
const scope = { provider: 'jira', organization_id: 'org', project: 'project', id: 'connection' };
test('AES-GCM binds every scope field, key version and purpose', async () => {
  const value = await seal(e, scope, 'jira', 'fixture-token');
  assert.notEqual(value, await seal(e, scope, 'jira', 'fixture-token'));
  assert.equal(await unseal(e, scope, 'jira', value), 'fixture-token');
  for (const k of Object.keys(scope))
    await assert.rejects(unseal(e, { ...scope, [k]: 'other' }, 'jira', value));
  await assert.rejects(unseal(e, scope, 'selection', value));
  await assert.rejects(unseal({ ...e, DELIVERY_KEY_ID: 'new' }, scope, 'jira', value));
  const tamper = JSON.parse(value);
  tamper[2] = tamper[2].slice(4);
  await assert.rejects(unseal(e, scope, 'jira', JSON.stringify(tamper)));
});
test('fixed hosts, redirect refusal and bounded response', async () => {
  let calls = 0;
  const send = async (_, init) => {
    calls++;
    assert.equal(init.redirect, 'manual');
    return Response.redirect('https://example.com');
  };
  await assert.rejects(api(send, 'https://api.github.com.invalid'));
  await assert.rejects(api(send, 'https://api.github.com/'));
  assert.equal(calls, 1);
  await assert.rejects(api(async () => new Response('x'.repeat(524289)), 'https://api.github.com/'));
});
test('isolated Jira registration, inventory, renewal and removal transports', async () => {
  const expirationDate = new Date(Date.now() + 86400000).toISOString(),
    methods = [];
  const send = async (url, { method, body }) => {
    assert.equal(new URL(url).hostname, 'api.atlassian.com');
    methods.push(method);
    if (method === 'POST') {
      const b = JSON.parse(body);
      assert.equal(b.webhooks[0].jqlFilter, 'project = 42');
      assert.equal(b.url, 'https://local.example/api/integrations/webhooks/jira');
      return Response.json({ webhookRegistrationResult: [{ createdWebhookId: 71 }] });
    }
    if (method === 'GET') return Response.json({ isLast: true, values: [{ id: 71, expirationDate,url:"https://local.example/api/integrations/webhooks/jira",jqlFilter:"project = 42",events:["jira:issue_updated","jira:issue_deleted"] }] });
    assert.deepEqual(JSON.parse(body).webhookIds, [71]);
    return method === 'PUT' ? Response.json({ expirationDate }) : new Response(null, { status: 204 });
  };
  const client = new JiraWebhookAdmin(
    send,
    'fixture',
    { destination_id: '42', external_site: crypto.randomUUID() },
    e,
  );
  const hook = await client.register();
  assert.equal(hook.id, '71');
  assert.equal(await client.renew(hook.id), Date.parse(expirationDate));
  await client.remove(hook.id);
  assert.deepEqual(methods, ['POST', 'GET', 'PUT', 'DELETE']);
});
