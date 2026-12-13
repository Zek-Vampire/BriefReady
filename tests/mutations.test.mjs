import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = await readFile(new URL('../src/mutations.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const moduleUrl = `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`;
const { atomicMutation, MutationPreconditionError } = await import(moduleUrl);

class MockD1 {
  marker = new Set();
  writes = [];

  prepare(sql) {
    return {
      sql,
      values: [],
      bind: (...values) => ({ sql, values }),
    };
  }

  async batch(statements) {
    const markerBefore = new Set(this.marker);
    const writesBefore = [...this.writes];
    const results = [];
    try {
      for (const statement of statements) {
        if (statement.sql.startsWith('INSERT INTO mutation_assertion')) {
          const allowed = !statement.sql.includes('SELECT 1 WHERE 1=0');
          if (!allowed) throw new Error('CHECK constraint failed: authorized = 1');
          this.marker.add(1);
        } else if (statement.sql.startsWith('DELETE FROM mutation_assertion')) {
          this.marker.delete(1);
        } else {
          if (statement.sql.includes('INJECT_FAILURE')) throw new Error('injected domain write failure');
          this.writes.push(statement.sql);
        }
        results.push({ success: true, meta: { changes: 1 } });
      }
      return results;
    } catch (error) {
      this.marker = markerBefore;
      this.writes = writesBefore;
      throw error;
    }
  }
}

test('atomicMutation asserts independent guards before writes and rolls back the whole batch', async (t) => {
  await t.test('clears assertion rows after success and preserves result ordering', async () => {
    const db = new MockD1();
    const result = await atomicMutation(
      db,
      'SELECT 1 WHERE 1=1',
      [],
      [db.prepare('INSERT INTO domain_table VALUES(1)')],
      [{ sql: 'SELECT 1 WHERE 2=2', values: [] }],
    );
    assert.equal(result.length, 5, 'two results per guard precede domain results');
    assert.deepEqual([...db.marker], []);
    assert.deepEqual(db.writes, ['INSERT INTO domain_table VALUES(1)']);
  });

  await t.test('a false second guard rolls back earlier assertions and domain writes', async () => {
    const db = new MockD1();
    await assert.rejects(
      atomicMutation(db, 'SELECT 1 WHERE 1=1', [], [db.prepare('INSERT INTO domain_table VALUES(1)')], [
        { sql: 'SELECT 1 WHERE 1=0', values: [] },
      ]),
      MutationPreconditionError,
    );
    assert.deepEqual([...db.marker], []);
    assert.deepEqual(db.writes, []);
  });

  await t.test('a later domain SQL failure rolls back assertion rows and earlier writes', async () => {
    const db = new MockD1();
    await assert.rejects(
      atomicMutation(db, 'SELECT 1 WHERE 1=1', [], [
        db.prepare('INSERT INTO domain_table VALUES(1)'),
        db.prepare('INJECT_FAILURE'),
      ], [{ sql: 'SELECT 1 WHERE 2=2', values: [] }]),
      /injected domain write failure/,
    );
    assert.deepEqual([...db.marker], []);
    assert.deepEqual(db.writes, []);
  });
});
