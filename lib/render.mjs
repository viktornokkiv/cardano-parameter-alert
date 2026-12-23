const show = (value) => (value === null ? 'not set' : typeof value === 'object' ? JSON.stringify(value) : String(value));

export function renderMarkdown(report) {
  const n = report.changes.length;
  const title = `${report.network}: ${n} protocol parameter change${n === 1 ? '' : 's'} effective in epoch ${report.effective_epoch}`;
  const lines = [`# ${title}`, ''];
  lines.push('| Network | Parameter | Previous | New | Effective epoch | Effective record |', '| --- | --- | --- | --- | --- | --- |');
  for (const c of report.changes) {
    const isModels = c.parameter === 'cost_models';
    const before = isModels ? 'see below' : show(c.previous_value);
    const after = isModels ? 'see below' : show(c.new_value);
    lines.push(`| ${c.network} | \`${c.parameter}\` (${c.ledger_name}) | ${before} | ${after} | ${c.effective_epoch} | [record](${c.effective_record}) |`);
  }
  for (const c of report.changes.filter((x) => x.cost_model_changes)) {
    lines.push('', '**Cost models** (complete previous and new arrays are in the JSON report)', '');
    for (const m of c.cost_model_changes) {
      const detail = m.edited.slice(0, 10).map((e) => `#${e.index}: ${e.previous} → ${e.new}`).join(', ');
      const more = m.edited.length > 10 ? `, and ${m.edited.length - 10} more` : '';
      lines.push(`- ${m.language}: ${m.previous_length} → ${m.new_length} entries, ${m.edited.length} existing entries edited${detail ? ` (${detail}${more})` : ''}`);
    }
  }
  const actions = new Map(report.changes.filter((c) => c.governance_action).map((c) => [c.governance_action.id, c.governance_action]));
  for (const a of actions.values()) {
    lines.push('', `Enacted by [${a.id}](${a.record}): proposed in epoch ${a.proposed_epoch}, ratified in ${a.ratified_epoch}, effective from ${a.enacted_epoch}.`);
  }
  if (report.unwatched_new_fields.length) lines.push('', `New fields in the source that are not on the watch list: ${report.unwatched_new_fields.join(', ')}.`);
  return { title, body: lines.join('\n') + '\n' };
}
