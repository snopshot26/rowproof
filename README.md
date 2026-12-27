# RowProof

**You edit B006. After reload, A001 says `Reviewed` and B006 still says `Pending`.** Filtering moved B006 to the first visible position. The save handler used that position to update the first record in storage, hidden behind the filter.

RowProof checks an editable table by comparing every row before and after a save and reload. It can also shorten the sequence of actions that triggered a wrong edit.

[Try the live demo](https://snopshot26.github.io/rowproof/) · [Playwright example](examples/playwright.mjs) · [Core module](src/rowproof.mjs)

[![Illustration of a filtered table sending an edit intended for B006 to A001](assets/rowproof.gif)](https://snopshot26.github.io/rowproof/)

## Reproduce the bug

1. In the live table, click **Reset**, choose **By visible index** and turn on **B only**.
2. Enter `Reviewed` in B006, click **Save** and choose **Reload saved rows**. Look at A001.
3. Reset and repeat with **By stable ID**. Only B006 should change.

The header animation illustrates the bug. The live table saves sample edits in browser storage. **Run both checks** and **Minimize steps** use fresh copies of the fixture, independent of your manual edits.

## Run all eight cases

From the repository root with Node.js 22 or newer, run

```sh
npm ci
npx playwright install chromium --only-shell
npm run demo
```

The demo serves [the bundled page](docs/index.html) on a temporary loopback port and drives Chromium with Playwright. Each case saves `Reviewed` to B006 and checks all ten rows after a full page reload. The cells below show which ID changed.

| Actions before saving | By visible index | By stable ID |
| --- | --- | --- |
| None | B006 | B006 |
| Filter to B | A001 | B006 |
| Reverse | A005 | B006 |
| Filter to B, then reverse | A005 | B006 |

Three `wrong-row` results are expected. The script asserts those failures as well as the five correct saves. Run `npm test` for the core tests. After editing the core or [page template](src/view.html), run `npm run build` to regenerate the bundled page.

## Check your own table

**Use disposable fixtures only.** Each probe resets the data and performs a real edit. Minimization repeats that process. The core has no runtime dependencies.

```js
import { probe, minimize } from './src/rowproof.mjs'

export async function checkTable(adapter) {
  const scenario = {
    actions: ['sort', 'reload', 'filter'],
    id: 'B006',
    value: 'Reviewed'
  }
  const result = await probe(adapter, scenario)
  if (result.ok) return { scenario, result }
  return minimize(adapter, scenario)
}
```

Implement five methods. RowProof awaits each call.

| Method | Responsibility |
| --- | --- |
| `reset()` | Restore the same rows, values and initial view. |
| `snapshot()` | Return all stored rows, including hidden ones, as `{ id, value }` pairs in an array. Both fields are strings. IDs must be unique and nonblank. |
| `act(action)` | Perform one named action and wait for the view to settle. |
| `edit(id, value)` | Find the intended row by stable ID and save through the UI. |
| `reload()` | Reload persisted data and wait until every row can be read. |

A probe passes only when the target alone changes to the requested value. Inspect `intended`, `changed`, `reason`, `before` and `after` for evidence. Missing targets, duplicate IDs, changes in row membership and a target already holding the requested value cause rejection.

## Reduce a failure

In the demo, `sort → reload → filter` reduces to `filter` because reloading clears the sort. Both runs change A001.

`minimize` greedily deletes one action at a time, keeping the same failure reason and exact set of changed IDs. It skips candidates that throw and propagates errors from the initial probe. For a deterministic fixture, no further single deletion preserves that failure. A shorter sequence may still exist, and the changed values can differ.
