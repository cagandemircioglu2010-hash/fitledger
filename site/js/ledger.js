// Decision history is append-only within an analysis session. The active
// decisions can be rebuilt by replaying the entries in order.

const phases = {
  'before-reveal': 'Before reference reveal',
  'after-reveal': 'After reference reveal',
  'no-reference': 'No reference available',
  unknown: 'Original reveal status unknown',
};

export function decisionPhase(reference) {
  if (!Number.isFinite(reference.value)) return 'no-reference';
  return reference.revealedAt ? 'after-reveal' : 'before-reveal';
}

export function phaseLabel(phase) {
  return phases[phase] ?? phases.unknown;
}

export function decisionHistoryLabel(entry) {
  if (entry.action === 'undo') return entry.status === 'exclude' ? 'Undid exclusion' : 'Undid keep decision';
  const choice = entry.status === 'exclude' ? 'Exclude' : 'Keep';
  if (entry.action === 'update') return `Updated decision: ${choice}`;
  if (entry.action === 'legacy') return `Imported prior decision: ${choice}`;
  return choice;
}

export function currentDecisions(history) {
  const decisions = new Map();
  for (const entry of history) {
    if (entry.action === 'undo') decisions.delete(entry.line);
    else decisions.set(entry.line, entry);
  }
  return decisions;
}

export function restoreLedger(saved) {
  const history = Array.isArray(saved.history)
    ? saved.history
    : (saved.decisions ?? []).map(([line, entry]) => ({ ...entry, line, action: 'legacy', phase: 'unknown' }));
  const entries = history
    .map((entry) => ({ ...entry, line: Number(entry.line), at: new Date(entry.at) }))
    .filter((entry) => Number.isInteger(entry.line) && entry.line > 0 && Number.isFinite(entry.at.getTime()));
  // Earlier saves only kept the latest decision per row. Their original order,
  // amendments, and reference state cannot be reconstructed.
  if (!Array.isArray(saved.history)) entries.sort((a, b) => a.at - b.at);
  const reference = saved.reference;
  const revealedAt = reference?.revealedAt ? new Date(reference.revealedAt) : null;
  return {
    history: entries,
    reference: Number.isFinite(reference?.value) && revealedAt && Number.isFinite(revealedAt.getTime())
      ? { ...reference, revealedAt }
      : null,
  };
}
