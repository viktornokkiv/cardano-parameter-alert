# Protocol Parameter Alert

Tells you which Cardano protocol parameters changed, from what to what, in which epoch, with a link to the effective record. It reports a change when it **takes effect**. A proposal that is only submitted, or that expires, produces nothing.

Node 20 or newer. No dependencies, no API key.

## Replay recorded changes (no network, sends nothing)

```sh
node monitor.mjs replay --fixture fixtures/mainnet.json --epoch 643   # one change
node monitor.mjs replay --fixture fixtures/mainnet.json --epoch 614   # two changes in one epoch
node monitor.mjs replay --fixture fixtures/mainnet.json --epoch 638   # cost models
node monitor.mjs replay --fixture fixtures/mainnet.json --epoch 675   # nothing changed, no alert
node monitor.mjs replay --fixture fixtures/preview.json --epoch 1367  # another network
node --test                                                           # all checks
```

Expected values, readable in the public record:

| Network | Epoch | Parameter | Previous | New |
| --- | --- | --- | --- | --- |
| mainnet | 614 | max_tx_ex_mem | 14000000 | 16500000 |
| mainnet | 614 | max_block_ex_mem | 62000000 | 72000000 |
| mainnet | 638 | cost_models | V1 166, V2 175, V3 297 entries | V1 332, V2 332, V3 350 entries |
| mainnet | 643 | committee_min_size | 7 | 5 |
| mainnet | 675 | none | | |
| preview | 1367 | min_pool_cost | 170000000 | 75000000 |
| preview | 1367 | max_tx_ex_mem | 16500000 | 17500000 |
| preview | 1367 | max_block_ex_mem | 72000000 | 77500000 |

## Run it on live data

```sh
node monitor.mjs check
```

The first run records the current epoch and reports nothing. Later runs exit at once unless a new epoch has started. Reports are written to `alerts/<network>-<epoch>.md` and `.json`. Reading Koios is the only thing it does over the network.

## Change the network or the parameters

Edit `config.json`. Networks: `mainnet`, `preprod`, `preview`. Parameters use Koios field names; the report also shows the cardano-cli name. A misspelt name stops the run and prints the valid names. `settle_slots` is how long to wait after an epoch boundary before trusting it (3600 slots, one hour).

## Trigger

`.github/workflows/parameter-alert.yml` looks every six hours and does work only when the epoch is new. Issues are off until you set the repository variable `PARAM_ALERT_ISSUES` to `true`. It then opens one issue per network and epoch.

## Source records

Two records from [Koios](https://koios.rest) are compared for each change:

1. `epoch_params`: the parameters in force in each epoch. This decides whether there is a change.
2. `proposal_list`: the governance action enacted in that same epoch. It is linked only if it carries the value now in force. Otherwise the link is left out.

Pinned copies are in `fixtures/`, retrieved 23 December 2026, with checksums in `fixtures/SHA256SUMS`.

## When something goes wrong

| Situation | What happens |
| --- | --- |
| Koios is down, or has no record for an epoch yet | The run fails visibly. The checked epoch does not move, so the next run tries again. |
| The monitor was off for several epochs | Every missed boundary is compared. Each change keeps its own epoch. |
| The same epoch is checked twice | No second report. |
| A new field appears in the source | It is listed under the next report. It is not an alert until you add it to the watch list. |

## Limits

- Both records come from Koios. A second provider is not built in.
- The GitHub workflow file has not yet run on GitHub. The script it calls has been run against live mainnet and preview.
