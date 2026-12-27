function validName(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function copyScenario(scenario) {
  const { actions, id, value } = scenario ?? {};
  if (!validName(id)) throw new TypeError('Scenario id must be a nonempty string');
  if (typeof value !== 'string') throw new TypeError('Scenario value must be a string');
  if (!Array.isArray(actions)) throw new TypeError('Scenario actions must be an array');
  const steps = [...actions];
  if (!steps.every(validName)) throw new TypeError('Actions must be nonempty strings');
  return { actions: steps, id, value };
}

// Copy primitives immediately. Some adapters expose their live, mutable rows.
function readRows(rows, phase, intended) {
  if (!Array.isArray(rows)) throw new TypeError(`${phase} snapshot must be an array`);
  const values = new Map();
  for (const row of rows) {
    const { id, value } = row ?? {};
    if (!validName(id) || typeof value !== 'string') {
      throw new TypeError(`${phase} snapshot needs a nonempty string id and string value per row`);
    }
    if (values.has(id)) throw new Error(`Duplicate id ${id} in ${phase} snapshot`);
    values.set(id, value);
  }
  if (!values.has(intended)) throw new Error(`Missing target ${intended} in ${phase} snapshot`);
  return values;
}

function asRows(values) {
  return Array.from(values, ([id, value]) => ({ id, value }));
}

function classify(changed, id, persisted, requested) {
  if (!changed.length) return 'no-change';
  if (!changed.includes(id)) return 'wrong-row';
  if (persisted !== requested) {
    return changed.length === 1 ? 'wrong-value' : 'wrong-value-and-extra-rows';
  }
  return changed.length === 1 ? 'ok' : 'extra-rows';
}

/** Run one edit on a disposable fixture. Invalid evidence rejects the probe. */
export async function probe(adapter, scenario) {
  const { actions, id, value } = copyScenario(scenario);
  await adapter.reset();
  const before = readRows(await adapter.snapshot(), 'initial', id);
  if (before.get(id) === value) {
    throw new Error(`Target ${id} already has the requested value`);
  }

  for (const action of actions) await adapter.act(action);
  await adapter.edit(id, value);
  await adapter.reload();
  const after = readRows(await adapter.snapshot(), 'reloaded', id);
  const changed = [];
  for (const [key, original] of before) {
    if (!after.has(key)) throw new Error(`Row membership changed: missing id ${key}`);
    if (after.get(key) !== original) changed.push(key);
  }
  if (after.size !== before.size) throw new Error('Row membership changed: unexpected new rows');

  const reason = classify(changed, id, after.get(id), value);
  return {
    ok: reason === 'ok', intended: id, changed: changed.sort(),
    before: asRows(before), after: asRows(after), reason,
  };
}

/** Greedily reduce a deterministic failure until no single action can be removed. */
export async function minimize(adapter, scenario) {
  let current = copyScenario(scenario);
  let result = await probe(adapter, current);
  if (result.ok) return { scenario: current, result };

  let index = 0;
  while (index < current.actions.length) {
    const actions = current.actions.filter((_, i) => i !== index);
    const candidate = { ...current, actions };
    index++;
    let trial;
    try {
      trial = await probe(adapter, candidate);
    } catch {
      // Removing a prerequisite may make the edit impossible to run.
      continue;
    }
    if (trial.reason !== result.reason || trial.changed.length !== result.changed.length) continue;
    if (!trial.changed.every((id, i) => id === result.changed[i])) continue;

    current = candidate;
    result = trial;
    index = 0; // A later deletion may have made an earlier action redundant.
  }
  return { scenario: current, result };
}
