#!/usr/bin/env node
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { attachGovernance, checkWatchList, compare } from './lib/diff.mjs';
import { checkSequence, endpoints, readEnacted, readEpochs, readTip } from './lib/koios.mjs';
import { renderMarkdown } from './lib/render.mjs';

const USAGE = `Usage
  node monitor.mjs replay --fixture fixtures/mainnet.json --epoch 643   Compare 642 with 643 from pinned records. No network.
  node monitor.mjs check  [--config config.json]                        Look for a new epoch and report changes.
Options
  --config <file>   Networks and watched parameters (default config.json)
  --state <dir>     Where the last checked epoch is kept (default state)
  --out <dir>       Where reports are written (default alerts)`;

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
async function writeAtomic(path, text) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, text);
  await rename(`${path}.tmp`, path);
}

async function replay({ config, fixture, epoch }) {
  const pinned = await readJson(fixture);
  const settings = config.networks[pinned.network];
  if (!settings) throw new Error(`config has no network "${pinned.network}"`);
  const pair = pinned.epochs.filter((r) => r.epoch_no === epoch - 1 || r.epoch_no === epoch);
  checkSequence(pair, epoch - 1, epoch);
  const { params, proposals } = endpoints(pinned.network);
  const report = compare({ network: pinned.network, previous: pair[0], current: pair[1], watch: settings.watch, source: params });
  attachGovernance(report, pinned.proposals, proposals);
  if (report.changes.length === 0) console.log(`${pinned.network} ${epoch - 1} -> ${epoch}: no watched parameter changed. No alert.`);
  else console.log(renderMarkdown(report).body);
}

export async function checkNetwork({ network, settings, stateDir, outDir }) {
  const statePath = join(stateDir, `${network}.json`);
  const state = await readJson(statePath).catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
  if (state && state.network !== network) throw new Error(`${statePath} belongs to ${state.network}`);
  const tip = await readTip(network);
  if (state && tip.epoch_no <= state.epoch) return { network, status: 'no new epoch', epoch: state.epoch, reports: [] };
  // Leave the boundary alone until it is unlikely to be rolled back.
  if (tip.epoch_slot < (settings.settle_slots ?? 3600)) return { network, status: 'epoch boundary not settled', epoch: state?.epoch ?? null, reports: [] };

  const rows = await readEpochs(network, state?.epoch ?? tip.epoch_no, tip.epoch_no);
  checkWatchList(settings.watch, rows.at(-1));
  const { params, proposals } = endpoints(network);
  const reports = [];
  // Walk every missed boundary, so a change is dated to its own epoch even after downtime.
  for (let i = 1; i < rows.length; i++) {
    const report = compare({ network, previous: rows[i - 1], current: rows[i], watch: settings.watch, source: params });
    if (report.changes.length) reports.push(attachGovernance(report, await readEnacted(network, report.effective_epoch), proposals));
  }
  for (const report of reports) {
    const { title, body } = renderMarkdown(report);
    const base = join(outDir, `${network}-${report.effective_epoch}`);
    await writeAtomic(`${base}.json`, JSON.stringify({ title, ...report }, null, 2) + '\n');
    await writeAtomic(`${base}.md`, body);
  }
  // State moves last. If anything above failed, the next run repeats the same epochs.
  await writeAtomic(statePath, JSON.stringify({ network, epoch: tip.epoch_no }, null, 2) + '\n');
  return { network, status: state ? 'checked' : 'baseline recorded', epoch: tip.epoch_no, reports };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    config: { type: 'string', default: 'config.json' }, fixture: { type: 'string' }, epoch: { type: 'string' },
    state: { type: 'string', default: 'state' }, out: { type: 'string', default: 'alerts' } } });
  const [command] = positionals;
  if (command === 'replay' && values.fixture && /^\d+$/.test(values.epoch ?? '')) {
    return replay({ config: await readJson(values.config), fixture: values.fixture, epoch: Number(values.epoch) });
  }
  if (command !== 'check') { console.error(USAGE); process.exitCode = 64; return; }
  const config = await readJson(values.config);
  for (const [network, settings] of Object.entries(config.networks)) {
    try {
      const result = await checkNetwork({ network, settings, stateDir: values.state, outDir: values.out });
      console.log(`${network}: ${result.status}, epoch ${result.epoch}, ${result.reports.length} report(s)`);
      for (const report of result.reports) console.log(renderMarkdown(report).body);
    } catch (error) {
      console.error(`${network}: FAILED, state not moved. ${error.message}`);
      process.exitCode = 1;
    }
  }
}

if (import.meta.main ?? process.argv[1]?.endsWith('monitor.mjs')) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
