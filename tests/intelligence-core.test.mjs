import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function loadModule(entryPoint) {
  const result = await build({
    entryPoints: [entryPoint], bundle: true, write: false, platform: 'node', format: 'esm', target: 'es2022',
  });
  const source = Buffer.from(result.outputFiles[0].text).toString('base64');
  return import(`data:text/javascript;base64,${source}`);
}

test('embedding vectors validate, normalize, and round-trip little-endian Float32 bytes', async () => {
  const { normalizeVector, cosine, encodeVector, decodeVector, EMBEDDING_DIMENSIONS, EMBEDDING_BATCH_LIMIT, MAX_EMBEDDING_TEXT_BYTES, WorkersAIEmbeddingProvider, FixtureEmbeddingProvider } = await loadModule('src/intelligence/embeddings.ts');
  const vector = Array(EMBEDDING_DIMENSIONS).fill(0);
  vector[0] = 3;
  vector[1] = 4;
  const normalized = normalizeVector(vector);
  assert.equal(normalized[0], 0.6);
  assert.equal(normalized[1], 0.8);
  assert.throws(() => normalizeVector(Array(EMBEDDING_DIMENSIONS - 1).fill(1)), /Invalid embedding/);
  assert.throws(() => normalizeVector([NaN, ...Array(EMBEDDING_DIMENSIONS - 1).fill(1)]), /Invalid embedding/);
  assert.throws(() => normalizeVector(Array(EMBEDDING_DIMENSIONS).fill(0)), /norm/);
  assert.equal(cosine(normalized, normalized), 1);
  assert.throws(() => cosine([1], [1, 0]), /dimension/);

  const bytes = encodeVector(vector);
  assert.equal(bytes.byteLength, EMBEDDING_DIMENSIONS * 4);
  const decoded = decodeVector(bytes);
  assert.ok(Math.abs(decoded[0] - 0.6) < 1e-6);
  assert.ok(Math.abs(decoded[1] - 0.8) < 1e-6);
  assert.throws(() => decodeVector(new Uint8Array(3)), /byte length/);
  assert.deepEqual(decodeVector(Array.from(new Uint8Array(bytes))).slice(0, 2), decoded.slice(0, 2));
  assert.throws(() => decodeVector(Array(EMBEDDING_DIMENSIONS * 4).fill(256)), /invalid/i);
  assert.throws(() => decodeVector(bytes, EMBEDDING_DIMENSIONS - 1), /dimensions/i);
  const padded = new Uint8Array(bytes.byteLength + 9);
  padded.set(new Uint8Array(bytes), 4);
  assert.ok(Math.abs(decodeVector(padded.subarray(4, 4 + bytes.byteLength))[0] - 0.6) < 1e-6);

  const provider = new WorkersAIEmbeddingProvider({ run: async (_model, input) => ({ data: input.text.map(() => vector) }) });
  assert.equal((await provider.embed(['one', 'two'])).length, 2);
  await assert.rejects(() => provider.embed(Array(EMBEDDING_BATCH_LIMIT + 1).fill('x')), /batch size/);
  await assert.rejects(() => provider.embed(['x'.repeat(MAX_EMBEDDING_TEXT_BYTES + 1)]), /byte input bound/);
  const fixture = new FixtureEmbeddingProvider({ hello: vector });
  await fixture.embed(['hello']);
  assert.equal(fixture.calls, 1);
});

test('candidate retrieval treats conflicts as nominations, not final classifications', async () => {
  const { retrieveCandidates, deterministicRelation } = await loadModule('src/intelligence/retrieval.ts');
  const left = { id: 'a', project: 'p', text: 'Customers may export their account data.', contentHash: 'a', ref: { source: 'doc-a', quote: 'Customers may export their account data.', start: 0, end: 39 } };
  const right = { id: 'z', project: 'p', text: 'Customers may not export their account data.', contentHash: 'z', ref: { source: 'doc-b', quote: 'Customers may not export their account data.', start: 0, end: 43 } };
  const candidates = retrieveCandidates([left, right], new Map([['a', [1, 0]], ['z', [0, 1]]]), 1, 20);
  assert.equal(candidates.length, 1);
  assert.deepEqual([candidates[0].leftId, candidates[0].rightId], ['a', 'z']);
  assert.ok(candidates[0].reasons.includes('rule_conflict'), 'rule conflicts must bypass embedding rank');
  assert.equal(deterministicRelation(left, right), null);
});

test('pair classifier validates a mocked provider response and rejects malformed output', async () => {
  const { GroqPairClassifier } = await loadModule('src/intelligence/classifier.ts');
  const left = { id: 'left', project: 'p', text: 'Users can reset passwords.', contentHash: 'left', ref: { source: 'brief', quote: 'Users can reset passwords.', start: 0, end: 27 } };
  const right = { id: 'right', project: 'p', text: 'Users may reset their passwords.', contentHash: 'right', ref: { source: 'source-1', quote: 'Users may reset their passwords.', start: 5, end: 37, version: 'v1' } };
  const oldFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (_url, init) => {
      assert.match(init.body, /semantic_pairs@1|same obligation/);
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ pairs: [{ leftId: 'left', rightId: 'right', relation: 'equivalent', explanation: 'Both statements describe password reset.' }] }) } }] }), { status: 200 });
    };
    const [result] = await new GroqPairClassifier({ GROQ_API_KEY: 'fixture', GROQ_MODEL: 'fixture-model' }).classify([[left, right]]);
    assert.equal(result.relation, 'equivalent');
    assert.equal(result.method, 'semantic');
    assert.equal(result.model, 'fixture-model');
    assert.equal(result.confidence, null);
    assert.equal(result.similarity, null);

    const right2 = { ...right, id: 'right-2', text: 'A second password reset statement.', contentHash: 'right-2' };
    globalThis.fetch = async (_url, init) => {
      const payload = JSON.parse(init.body);
      const requested = JSON.parse(payload.messages.find((message) => message.role === 'user').content).pairs;
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ pairs: requested.slice().reverse().map((pair) => ({
        leftId: pair.left.id, rightId: pair.right.id, relation: 'related_distinct', explanation: 'Separately scoped statements.',
      })) }) } }] }), { status: 200 });
    };
    const reversed = await new GroqPairClassifier({ GROQ_API_KEY: 'fixture' }).classify([[left, right], [left, right2]]);
    assert.deepEqual(reversed.map((item) => item.rightId), ['right-2', 'right']);

    globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ pairs: [{ leftId: 'foreign', rightId: 'right', relation: 'contradiction', explanation: 'bad id' }] }) } }] }), { status: 200 });
    await assert.rejects(() => new GroqPairClassifier({ GROQ_API_KEY: 'fixture' }).classify([[left, right]]), /invalid pair classification/i);
  } finally {
    globalThis.fetch = oldFetch;
  }
});
