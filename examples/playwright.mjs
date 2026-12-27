import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { minimize, probe } from '../src/rowproof.mjs';

const edit = { id: 'B006', value: 'Reviewed' };
const ids = ['A001', 'A002', 'A003', 'A004', 'A005', 'B006', 'B007', 'B008', 'B009', 'B010'];

async function expectView(page, expected) {
  const actual = await page.locator('tbody tr[data-id]').evaluateAll(rows => rows.map(r => r.dataset.id));
  assert.deepEqual(actual, expected);
}

function adapter(page, mode) {
  let filtered, reversed;
  return {
    async reset() {
      await page.locator('#reset').click();
      await page.locator('#mode').selectOption(mode);
      filtered = reversed = false;
      await expectView(page, ids);
    },
    async act(action) {
      assert.ok(['filter', 'sort', 'reload'].includes(action), `Unknown action: ${action}`);
      await page.locator(`#${action}`).click();
      if (action === 'reload') filtered = reversed = false;
      if (action === 'filter') filtered = !filtered;
      if (action === 'sort') reversed = !reversed;
      const visible = filtered ? ids.slice(5) : ids.slice();
      await expectView(page, reversed ? visible.reverse() : visible);
    },
    async edit(id, value) {
      const row = page.locator(`tbody tr[data-id="${id}"]`);
      await row.locator('input').fill(value);
      await row.locator('button').click();
    },
    async reload() {
      await page.reload();
    },
    async snapshot() {
      // Reset and a full page reload both display all ten stored rows.
      const rows = await page.locator('tbody tr[data-id]').evaluateAll(elements =>
        elements.map(row => ({ id: row.dataset.id, value: row.querySelector('input').value }))
      );
      assert.deepEqual(rows.map(row => row.id).sort(), ids);
      return rows;
    },
  };
}

function verify(result, expectedId) {
  const correct = expectedId === edit.id;
  assert.equal(result.intended, edit.id);
  assert.equal(result.ok, correct);
  assert.equal(result.reason, correct ? 'ok' : 'wrong-row');
  assert.deepEqual(result.changed, [expectedId]);
  for (const row of result.before) assert.equal(row.value, 'Pending', row.id);
  for (const row of result.after) {
    assert.equal(row.value, row.id === expectedId ? edit.value : 'Pending', row.id);
  }
}

async function run(page) {
  const cases = [
    // Actions and the ID at the corresponding position in the unfiltered store.
    [[], 'B006'],
    [['filter'], 'A001'],
    [['sort'], 'A005'],
    [['filter', 'sort'], 'A005'],
  ];
  console.log(`Saving ${edit.id} as "${edit.value}" and checking all ten rows after reload`);
  for (const mode of ['index', 'id']) {
    const table = adapter(page, mode);
    for (const [actions, indexId] of cases) {
      const result = await probe(table, { ...edit, actions });
      const steps = actions.join(' + ') || 'no actions';
      console.log(`${mode.padEnd(5)}  ${steps.padEnd(13)}  changed ${result.changed.join(', ')}  ${result.reason}`);
      verify(result, mode === 'index' ? indexId : edit.id);
    }
  }

  // The fixture's reload button clears the sort. Filtering alone reproduces the edit.
  const actions = ['sort', 'reload', 'filter'];
  const reduced = await minimize(adapter(page, 'index'), { ...edit, actions });
  assert.deepEqual(reduced.scenario, { ...edit, actions: ['filter'] });
  verify(reduced.result, 'A001');
  console.log(`Minimized [${actions.join(', ')}] to [${reduced.scenario.actions.join(', ')}] — still changed A001`);
}

async function checkDrafts(page) {
  await page.locator('#reset').click();
  const input = page.locator('tr[data-id="B006"] input');
  await input.fill('Draft');
  await page.locator('#filter').click();
  await page.locator('#sort').click();
  assert.equal(await input.inputValue(), 'Draft');
  await page.locator('#reload').click();
  assert.equal(await input.inputValue(), 'Pending');

  const other = await page.context().newPage();
  await other.goto(page.url());
  for (const [tab, id] of [[page,'A001'],[other,'A002']]) {
    const row = tab.locator(`tr[data-id="${id}"]`);
    await row.locator('input').fill('Reviewed');
    await row.locator('button').click();
  }
  await page.reload();
  for (const id of ['A001','A002'])
    assert.equal(await page.locator(`tr[data-id="${id}"] input`).inputValue(), 'Reviewed');
  await other.close();
}

// Give this disposable fixture its own origin for localStorage.
const html = await readFile(new URL('../docs/index.html', import.meta.url));
const server = createServer((request, response) => {
  if (request.url !== '/') return response.writeHead(404).end();
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
});

try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await run(page);
    await checkDrafts(page);
  } finally {
    await browser.close();
  }
} finally {
  server.close();
}
