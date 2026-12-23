// Pure comparison code. No network, no clock, no file access.

// Koios field name -> name used by cardano-cli / the ledger.
export const LEDGER_NAMES = {
  min_fee_a: 'txFeePerByte', min_fee_b: 'txFeeFixed', max_block_size: 'maxBlockBodySize',
  max_tx_size: 'maxTxSize', max_bh_size: 'maxBlockHeaderSize', key_deposit: 'stakeAddressDeposit',
  pool_deposit: 'stakePoolDeposit', min_pool_cost: 'minPoolCost', max_epoch: 'poolRetireMaxEpoch',
  optimal_pool_count: 'stakePoolTargetNum', influence: 'poolPledgeInfluence',
  monetary_expand_rate: 'monetaryExpansion', treasury_growth_rate: 'treasuryCut',
  cost_models: 'costModels', price_mem: 'executionUnitPrices.priceMemory',
  price_step: 'executionUnitPrices.priceSteps', max_tx_ex_mem: 'maxTxExecutionUnits.memory',
  max_tx_ex_steps: 'maxTxExecutionUnits.steps', max_block_ex_mem: 'maxBlockExecutionUnits.memory',
  max_block_ex_steps: 'maxBlockExecutionUnits.steps', max_val_size: 'maxValueSize',
  collateral_percent: 'collateralPercentage', max_collateral_inputs: 'maxCollateralInputs',
  coins_per_utxo_size: 'utxoCostPerByte', committee_min_size: 'committeeMinSize',
  committee_max_term_length: 'committeeMaxTermLength', gov_action_lifetime: 'govActionLifetime',
  gov_action_deposit: 'govActionDeposit', drep_deposit: 'dRepDeposit', drep_activity: 'dRepActivity',
  min_fee_ref_script_cost_per_byte: 'minFeeRefScriptCostPerByte',
};

// Fields that are facts about the epoch, not protocol parameters.
export const NOT_PARAMETERS = new Set(['epoch_no', 'era', 'nonce', 'block_hash', 'extra_entropy']);

export const parametersIn = (record) => Object.keys(record).filter((k) => !NOT_PARAMETERS.has(k));

// The API returns some integers as strings ("4310") and others as numbers. Same value, same parameter.
const canon = (v) => {
  if (v === undefined || v === null) return null;
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) return Number.isSafeInteger(Number(v)) || v.includes('.') ? Number(v) : v;
  if (Array.isArray(v)) return v.map(canon);
  if (typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]));
  return v;
};
export const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

export function describeCostModels(before, after) {
  const languages = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].sort();
  return languages.flatMap((language) => {
    const a = before?.[language] ?? [];
    const b = after?.[language] ?? [];
    if (same(a, b)) return [];
    const shared = Math.min(a.length, b.length);
    const edited = [];
    for (let i = 0; i < shared; i++) if (!same(a[i], b[i])) edited.push({ index: i, previous: a[i], new: b[i] });
    return [{ language, previous_length: a.length, new_length: b.length, edited }];
  });
}

export function checkWatchList(watch, record) {
  if (!Array.isArray(watch) || watch.length === 0) throw new Error('watch must be a non-empty list of parameter names');
  const known = new Set([...Object.keys(LEDGER_NAMES), ...parametersIn(record)]);
  const unknown = watch.filter((name) => !known.has(name));
  if (unknown.length) throw new Error(`Unknown parameter in watch list: ${unknown.join(', ')}. Known: ${[...known].sort().join(', ')}`);
}

// Compare two consecutive effective records of one network.
export function compare({ network, previous, current, watch, source }) {
  if (!network) throw new Error('network is required');
  if (current.epoch_no !== previous.epoch_no + 1) {
    throw new Error(`Epochs must be consecutive, got ${previous.epoch_no} and ${current.epoch_no}`);
  }
  checkWatchList(watch, current);
  const changes = [];
  for (const parameter of [...new Set(watch)]) {
    if (same(previous[parameter], current[parameter])) continue;
    const change = {
      id: `${network}:${current.epoch_no}:${parameter}`,
      network,
      parameter,
      ledger_name: LEDGER_NAMES[parameter] ?? parameter,
      previous_value: previous[parameter] ?? null,
      new_value: current[parameter] ?? null,
      effective_epoch: current.epoch_no,
      effective_record: `${source}?_epoch_no=${current.epoch_no}`,
    };
    if (parameter === 'cost_models') change.cost_model_changes = describeCostModels(previous[parameter], current[parameter]);
    changes.push(change);
  }
  const unwatched_new_fields = parametersIn(current).filter((k) => !(k in previous) && !watch.includes(k));
  return { network, from_epoch: previous.epoch_no, effective_epoch: current.epoch_no, changes, unwatched_new_fields };
}

// Attach the governance action that enacted a change, only when it was enacted in that exact epoch
// and carries the value that is now effective. Anything else is left unlinked instead of guessed.
export function attachGovernance(report, proposals, proposalSource) {
  for (const change of report.changes) {
    const match = (proposals ?? []).find((p) => {
      if (p.enacted_epoch !== change.effective_epoch) return false;
      if (p.proposal_type === 'HardForkInitiation') {
        const version = p.proposal_description?.contents?.[1];
        return ['protocol_major', 'protocol_minor'].includes(change.parameter)
          && version?.[change.parameter === 'protocol_major' ? 'major' : 'minor'] === change.new_value;
      }
      if (change.parameter === 'cost_models') {
        const proposed = p.proposal_description?.contents?.[1]?.costModels;
        return proposed && Object.entries(proposed).every(([k, v]) => same(v, change.new_value?.[k]));
      }
      const proposed = p.param_proposal?.[change.parameter];
      return proposed !== undefined && same(proposed, change.new_value);
    });
    change.governance_action = match
      ? { id: match.proposal_id, proposed_epoch: match.proposed_epoch, ratified_epoch: match.ratified_epoch,
          enacted_epoch: match.enacted_epoch, record: `${proposalSource}?proposal_id=eq.${match.proposal_id}` }
      : null;
  }
  return report;
}
