import assert from 'node:assert/strict';
import test from 'node:test';
import { minimize, probe } from '../src/rowproof.mjs';

const scenario = Object.freeze({
  actions: Object.freeze(['filter', 'sort']), id: 'B006', value: 'Reviewed',
});

function initialRows() {
  return ['A001', 'B006', 'C003'].map(id => ({ id, value: 'Pending' }));
}

function fixture(write = ({ rows, id, value }) => {
  rows.find(row => row.id === id).value = value;
}) {
  let rows, actions;
  return {
    calls: [],
    async reset() {
      this.calls.push('reset');
      rows = initialRows();
      actions = [];
    },
    async snapshot() {
      this.calls.push('snapshot');
      return rows;
    },
    async act(action) {
      await Promise.resolve();
      this.calls.push(action);
      actions.push(action);
    },
    async edit(id, value) {
      this.calls.push(['edit', id, value]);
      await write({ rows, id, value, actions });
    },
    async reload() {
      await Promise.resolve();
      this.calls.push('reload');
      rows.reverse();
    },
  };
}

test('awaits actions and reload, protects live snapshots, and ignores row order', async () => {
  const adapter = fixture();
  const result = await probe(adapter, scenario);
  assert.deepEqual(adapter.calls, [
    'reset', 'snapshot', 'filter', 'sort', ['edit', 'B006', 'Reviewed'], 'reload', 'snapshot',
  ]);
  const after = initialRows().reverse();
  after[1].value = 'Reviewed';
  assert.deepEqual(result, {
    ok: true, intended: 'B006', changed: ['B006'], before: initialRows(), after, reason: 'ok',
  });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
});

test('supports empty string edits and opaque string IDs', async () => {
  const adapter = fixture();
  const rows = [{ id: '__proto__', value: 'Pending', unrelated: 1n }];
  adapter.snapshot = async () => rows;
  adapter.edit = async (id, value) => { rows[0].value = value; };
  const result = await probe(adapter, { actions: [], id: '__proto__', value: '' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.after, [{ id: '__proto__', value: '' }]);
});

for (const [reason, writes, changed] of [
  ['no-change', {}, []],
  ['wrong-row', { A001: 'Reviewed' }, ['A001']],
  ['wrong-value', { B006: 'Other' }, ['B006']],
  ['extra-rows', { C003: 'Other', B006: 'Reviewed' }, ['B006', 'C003']],
  ['wrong-value-and-extra-rows', { C003: 'Reviewed', B006: 'Other' }, ['B006', 'C003']],
]) {
  test(`detects ${reason} after reload`, async () => {
    const adapter = fixture(({ rows }) => {
      for (const row of rows) row.value = writes[row.id] ?? row.value;
    });
    const result = await probe(adapter, scenario);
    assert.equal(result.ok, false);
    assert.equal(result.reason, reason);
    assert.deepEqual(result.changed, changed);
  });
}

test('rejects invalid scenarios before touching the fixture', async () => {
  const adapter = fixture();
  for (const input of [
    null, {}, { ...scenario, id: ' ' }, { ...scenario, value: 1 },
    { ...scenario, actions: 'sort' }, { ...scenario, actions: [null] },
    { ...scenario, actions: Array(1) },
  ]) {
    await assert.rejects(probe(adapter, input), TypeError);
  }
  assert.deepEqual(adapter.calls, []);
});

test('rejects absent targets, ambiguous baselines and malformed rows before editing', async () => {
  for (const [rows, error] of [
    [[], /Missing target B006/],
    [[{ id: 'B006', value: 'Reviewed' }], /already has/],
    [[...initialRows(), ...initialRows()], /Duplicate id/],
    [[null], TypeError], [[{ id: '', value: 'Pending' }], TypeError],
    [[{ id: 'B006', value: false }], TypeError], [{}, TypeError],
  ]) {
    const adapter = fixture();
    adapter.snapshot = async () => rows;
    await assert.rejects(probe(adapter, scenario), error);
    assert.deepEqual(adapter.calls, ['reset']);
  }
});

test('rejects missing, duplicated, added and replaced rows after reload', async () => {
  for (const [change, error] of [
    [rows => rows.splice(1, 1), /Missing target B006/],
    [rows => rows.push(rows[0]), /Duplicate id/],
    [rows => rows.pop(), /membership/],
    [rows => rows.push({ id: 'D004', value: 'Pending' }), /membership/],
    [rows => { rows[0].id = 'D004'; }, /membership/],
    [rows => { rows[0].value = null; }, TypeError],
  ]) {
    await assert.rejects(probe(fixture(({ rows }) => change(rows)), scenario), error);
  }
});

test('minimize isolates the filter action that misroutes B006 to A001', async () => {
  const adapter = fixture(({ rows, actions, value }) => {
    rows[actions.includes('filter') ? 0 : 1].value = value;
  });
  const reduced = await minimize(adapter, scenario);
  assert.deepEqual(reduced.scenario.actions, ['filter']);
  assert.deepEqual(reduced.result.changed, ['A001']);
  assert.deepEqual(reduced.result, await probe(adapter, reduced.scenario));
  assert.equal((await probe(adapter, { ...scenario, actions: [] })).ok, true);
});

test('minimize restarts after deletion and returns evidence from the accepted run', async () => {
  const adapter = fixture(({ rows, actions, value }) => {
    // Removing filter first passes. After dropping sort, filter is redundant too.
    const pass = actions.join() === 'sort';
    rows[pass ? 1 : 0].value = value;
  });
  const reduced = await minimize(adapter, scenario);
  assert.deepEqual(reduced.scenario.actions, []);
  assert.deepEqual(reduced.result.changed, ['A001']);
  assert.deepEqual(reduced.result, await probe(adapter, reduced.scenario));
});

test('a shorter run that throws, drops the target or changes a different ID is rejected', async () => {
  const adapter = fixture(({ rows, actions, value }) => {
    if (!actions.includes('open')) throw new Error('Closed');
    if (!actions.includes('filter')) rows.splice(1, 1);
    rows[actions.includes('sort') ? 0 : 2].value = value;
  });
  const reduced = await minimize(adapter, { ...scenario, actions: ['open', 'filter', 'sort', 'noop'] });
  assert.deepEqual(reduced.scenario.actions, ['open', 'filter', 'sort']);
  assert.deepEqual(reduced.result.changed, ['A001']);
});

test('same IDs with a different failure or extra changes do not qualify', async () => {
  const adapter = fixture(({ rows, actions, value }) => {
    rows[0].value = value;
    rows[1].value = actions.includes('sort') ? value : 'Other';
    if (!actions.includes('filter')) rows[2].value = value;
  });
  const reduced = await minimize(adapter, scenario);
  assert.deepEqual(reduced.scenario, scenario);
  assert.equal(reduced.result.reason, 'extra-rows');
});

test('minimize leaves a pass intact and propagates initial errors', async () => {
  const adapter = fixture();
  const reduced = await minimize(adapter, scenario);
  assert.deepEqual(reduced.scenario, scenario);
  assert.equal(reduced.result.ok, true);
  assert.equal(adapter.calls.filter(call => call === 'reset').length, 1);
  adapter.reload = async () => { throw new Error('Offline'); };
  await assert.rejects(minimize(adapter, scenario), /Offline/);
});
