import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url).pathname;
const entry = join(root, 'src/lib/database/system-prompt.action.ts');
const output = join(await mkdtemp(join(tmpdir(), 'nurikabe-default-prompts-')), 'prompts.mjs');
await build({
  entryPoints: [entry], outfile: output, bundle: true, platform: 'node', format: 'esm',
  plugins: [{ name: 'local-database', setup(bundler) {
    bundler.onResolve({ filter: /^\.\/config$/ }, (args) =>
      args.importer === entry ? { path: 'database', namespace: 'fixture' } : undefined);
    bundler.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
      contents: 'export const getDatabase = async () => globalThis.__promptDatabase;',
    }));
    bundler.onResolve({ filter: /\.md\?raw$/ }, (args) => ({
      path: resolve(dirname(args.importer), args.path.slice(0, -4)), namespace: 'raw',
    }));
    bundler.onLoad({ filter: /.*/, namespace: 'raw' }, async (args) => ({
      contents: await readFile(args.path, 'utf8'), loader: 'text',
    }));
  } }],
});

let instance = 0;
const loadActions = () => import(pathToFileURL(output).href + '?instance=' + instance++);
const seedKey = 'nurikabe_default_system_prompts_v1';
async function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(await readFile(join(root, 'src-tauri/src/db/migrations/system-prompts.sql'), 'utf8'));
  const storage = new Map([['system_prompt', 'Existing selection']]);
  globalThis.window = {};
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  const database = {
    execute: async (sql, values = []) => {
      const result = db.prepare(sql).run(...values);
      return { rowsAffected: Number(result.changes), lastInsertId: Number(result.lastInsertRowid) };
    },
    select: async (sql, values = []) => db.prepare(sql).all(...values),
  };
  globalThis.__promptDatabase = database;
  return { db, database, storage, actions: await loadActions() };
}

test('bundles both Markdown prompts and seeds once across repeated reads and windows', async () => {
  const { db, storage, actions } = await fixture();
  try {
    const otherWindow = await loadActions();
    await Promise.all([actions.getAllSystemPrompts(), otherWindow.getAllSystemPrompts()]);
    const rows = await actions.getAllSystemPrompts();
    assert.equal(rows.length, 2);
    for (const [name, filename] of [
      ['Pair Programming', 'Pair-Programming.md'],
      ['Technical Discussion', 'Technical-Discussion.md'],
    ]) {
      assert.equal(rows.find((row) => row.name === name).prompt,
        (await readFile(join(root, 'prompts', filename), 'utf8')).trim());
    }
    assert.equal(storage.get('system_prompt'), 'Existing selection');
    assert.equal(storage.get(seedKey), 'true');
  } finally { db.close(); }
});

test('keeps existing customized prompts and respects later edits and deletions', async () => {
  const { db, actions } = await fixture();
  try {
    db.prepare('INSERT INTO system_prompts(name, prompt) VALUES (?, ?)')
      .run('Pair-Programming', 'My customized instructions');
    let rows = await actions.getAllSystemPrompts();
    assert.equal(rows.length, 2);
    assert.equal(rows.find((row) => row.name === 'Pair-Programming').prompt, 'My customized instructions');
    const discussion = rows.find((row) => row.name === 'Technical Discussion');
    await actions.updateSystemPrompt(discussion.id, { prompt: 'An edited default' });
    const restarted = await loadActions();
    rows = await restarted.getAllSystemPrompts();
    assert.equal(rows.find((row) => row.id === discussion.id).prompt, 'An edited default');
    await restarted.deleteSystemPrompt(discussion.id);
    assert.equal((await (await loadActions()).getAllSystemPrompts()).length, 1);
  } finally { db.close(); }
});

test('retries a partial import without duplicating prompts', async () => {
  const { db, database, storage, actions } = await fixture();
  try {
    const execute = database.execute;
    let failOnce = true;
    database.execute = async (sql, values) => {
      if (values[0] === 'Technical Discussion' && failOnce) {
        failOnce = false;
        throw new Error('Synthetic write failure');
      }
      return execute(sql, values);
    };
    await assert.rejects(actions.getAllSystemPrompts(), /Synthetic write failure/);
    assert.equal(storage.get(seedKey), undefined);
    assert.equal((await actions.getAllSystemPrompts()).length, 2);
  } finally { db.close(); }
});
