import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { attachGovernance, compare } from '../lib/diff.mjs';
import { checkNetwork } from '../monitor.mjs';

const load = async (p) => JSON.parse(await readFile(new URL(p, import.meta.url)));
const mainnet = await load('../fixtures/mainnet.json');
const preview = await load('../fixtures/preview.json');
const { networks } = await load('../config.json');
const watch = networks.mainnet.watch;
const SOURCE = 'https://api.koios.rest/api/v1/epoch_params';
const row = (pinned, epoch) => structuredClone(pinned.epochs.find((r) => r.epoch_no === epoch));
const run = (pinned, epoch, list = watch) => attachGovernance(
  compare({ network: pinned.network, previous: row(pinned, epoch - 1), current: row(pinned, epoch), watch: list, source: SOURCE }),
  pinned.proposals, 'https://example.invalid/proposal_list');
const brief = (r) => r.changes.map((c) => [c.parameter, c.previous_value, c.new_value, c.effective_epoch]);

test('one change: committee_min_size 7 -> 5 in epoch 643', () => {
  const [c, ...rest] = run(mainnet, 643).changes;
  assert.equal(rest.length, 0);
  assert.deepEqual([c.network, c.parameter, c.previous_value, c.new_value, c.effective_epoch, c.effective_record],
    ['mainnet', 'committee_min_size', 7, 5, 643, SOURCE + '?_epoch_no=643']);
  assert.equal(c.governance_action.enacted_epoch, 643);
});

test('several changes: each parameter once in epoch 614', () => {
  assert.deepEqual(brief(run(mainnet, 614)), [['max_tx_ex_mem', 14000000, 16500000, 614], ['max_block_ex_mem', 62000000, 72000000, 614]]);
  assert.equal(run(mainnet, 614, [...watch, ...watch]).changes.length, 2);
});

test('second network: three changes on preview in epoch 1367', () => {
  assert.deepEqual(brief(run(preview, 1367)), [['min_pool_cost', '170000000', '75000000', 1367],
    ['max_tx_ex_mem', 16500000, 17500000, 1367], ['max_block_ex_mem', 72000000, 77500000, 1367]]);
});

test('cost models are one parameter, with the edited entries listed', () => {
  const { changes } = run(mainnet, 638);
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0].cost_model_changes.map((m) => [m.language, m.previous_length, m.new_length, m.edited.length]),
    [['PlutusV1', 166, 332, 3], ['PlutusV2', 175, 332, 3], ['PlutusV3', 297, 350, 7]]);
  assert.ok(changes[0].governance_action);
});

test('unchanged pair gives no alert, although nonce and block hash differ', () => {
  assert.notEqual(row(mainnet, 674).nonce, row(mainnet, 675).nonce);
  assert.equal(run(mainnet, 675).changes.length, 0);
});

test('a parameter outside the watch list gives no alert', () => {
  assert.equal(run(mainnet, 643, watch.filter((w) => w !== 'committee_min_size')).changes.length, 0);
});

test('a proposal that expired without being enacted gives no alert', () => {
  assert.ok(mainnet.proposals.some((p) => p.expired_epoch === 661 && p.param_proposal.min_pool_cost === 75000000));
  assert.equal(run(mainnet, 662).changes.length, 0);
});

test('"4310" and 4310 are the same value', () => {
  const current = row(mainnet, 675);
  current.coins_per_utxo_size = 4310;
  assert.equal(compare({ network: 'mainnet', previous: row(mainnet, 674), current, watch, source: SOURCE }).changes.length, 0);
});

test('a misspelt watch entry stops the run', () => {
  assert.throws(() => run(mainnet, 643, ['maxTxSiz']), /Unknown parameter in watch list: maxTxSiz/);
});

test('epochs that are not consecutive are refused', () => {
  assert.throws(() => compare({ network: 'mainnet', previous: row(mainnet, 614), current: row(mainnet, 638), watch, source: SOURCE }), /consecutive/);
});

test('a governance action with another value is not linked', () => {
  const proposals = structuredClone(mainnet.proposals);
  proposals.find((p) => p.enacted_epoch === 643).param_proposal.committee_min_size = 6;
  const report = compare({ network: 'mainnet', previous: row(mainnet, 642), current: row(mainnet, 643), watch, source: SOURCE });
  assert.equal(attachGovernance(report, proposals, 'x').changes[0].governance_action, null);
});

test('replay works with the network switched off', () => {
  const block = 'data:text/javascript,globalThis.fetch=()=>{throw new Error("network used")}';
  const out = execFileSync(process.execPath, ['--import', block, 'monitor.mjs', 'replay', '--fixture', 'fixtures/mainnet.json', '--epoch', '643'],
    { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  assert.match(out, /committee_min_size/);
});

// Scheduled run, against a fake API.
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const fakeApi = ({ epoch, slot = 90000, rows }) => {
  globalThis.fetch = async (url) => {
    const body = url.endsWith('/tip') ? [{ epoch_no: epoch, epoch_slot: slot }]
      : url.includes('/proposal_list') ? mainnet.proposals.filter((p) => url.includes(`eq.${p.enacted_epoch}&`)) : rows;
    return { ok: true, status: 200, json: async () => structuredClone(body) };
  };
};
async function workspace(epoch) {
  const dir = await mkdtemp(join(tmpdir(), 'alert-'));
  if (epoch) await writeFile(join(dir, 'mainnet.json'), JSON.stringify({ network: 'mainnet', epoch }));
  const outDir = join(dir, 'alerts');
  return { args: { network: 'mainnet', settings: networks.mainnet, stateDir: dir, outDir },
    epoch: async () => JSON.parse(await readFile(join(dir, 'mainnet.json'))).epoch, files: () => readdir(outDir).catch(() => []) };
}
const rows = [642, 643, 644].map((e) => row(mainnet, e));

test('after downtime each change keeps its own epoch, and a second run reports nothing', async () => {
  const w = await workspace(642);
  fakeApi({ epoch: 644, rows });
  assert.deepEqual((await checkNetwork(w.args)).reports.map((r) => r.effective_epoch), [643, 644]);
  assert.equal((await checkNetwork(w.args)).reports.length, 0);
  assert.deepEqual((await w.files()).sort(), ['mainnet-643.json', 'mainnet-643.md', 'mainnet-644.json', 'mainnet-644.md']);
});

test('a missing record fails and leaves the state where it was', async () => {
  const w = await workspace(642);
  fakeApi({ epoch: 644, rows: [rows[0], rows[2]] });
  await assert.rejects(checkNetwork(w.args), /No parameter record for epoch 643/);
  assert.equal(await w.epoch(), 642);
  assert.deepEqual(await w.files(), []);
});

test('nothing is reported right at the epoch boundary', async () => {
  const w = await workspace(642);
  fakeApi({ epoch: 643, slot: 20, rows });
  assert.equal((await checkNetwork(w.args)).status, 'epoch boundary not settled');
  assert.equal(await w.epoch(), 642);
});

test('the first run records a baseline without an alert', async () => {
  const w = await workspace();
  fakeApi({ epoch: 643, rows: [rows[1]] });
  assert.equal((await checkNetwork(w.args)).status, 'baseline recorded');
  assert.equal(await w.epoch(), 643);
});
