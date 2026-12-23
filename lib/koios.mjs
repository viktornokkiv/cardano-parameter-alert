// Read-only access to the public Koios API. No key needed.
export const HOSTS = { mainnet: 'api', preprod: 'preprod', preview: 'preview' };

export function endpoints(network) {
  const host = HOSTS[network];
  if (!host) throw new Error(`Unknown network "${network}". Use one of: ${Object.keys(HOSTS).join(', ')}`);
  const base = `https://${host}.koios.rest/api/v1`;
  return { tip: `${base}/tip`, params: `${base}/epoch_params`, proposals: `${base}/proposal_list` };
}

async function getJson(url, attempts = 3) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      last = error;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
  throw new Error(`Could not read ${url}: ${last.message}`);
}

export async function readTip(network) {
  const [tip] = await getJson(endpoints(network).tip);
  if (!Number.isInteger(tip?.epoch_no) || !Number.isInteger(tip?.epoch_slot)) throw new Error('Tip response has no epoch');
  return tip;
}

// One effective record per epoch, first..last inclusive. A gap is an error, never "no change".
export async function readEpochs(network, first, last) {
  const url = `${endpoints(network).params}?epoch_no=gte.${first}&epoch_no=lte.${last}&order=epoch_no.asc`;
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const page = await getJson(`${url}&limit=500&offset=${offset}`);
    rows.push(...page);
    if (page.length < 500) break;
  }
  checkSequence(rows, first, last);
  return rows;
}

export function checkSequence(rows, first, last) {
  for (let epoch = first; epoch <= last; epoch++) {
    const row = rows[epoch - first];
    if (row?.epoch_no !== epoch) throw new Error(`No parameter record for epoch ${epoch} yet`);
    if (row.min_fee_a == null || row.max_tx_size == null) throw new Error(`Parameter record for epoch ${epoch} is incomplete`);
  }
}

export const readEnacted = (network, epoch) =>
  getJson(`${endpoints(network).proposals}?enacted_epoch=eq.${epoch}&proposal_type=in.(ParameterChange,HardForkInitiation)`);
