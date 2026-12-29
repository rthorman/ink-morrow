'use strict';

const { fail, text } = require('./model');

// Only the missing quote is editable. The stored prose, ruling, source and
// requested operation all came from the original generation.
function evidenceField(value, source, field) {
  try {
    const quote = text(value, 'Evidence', 1000);
    if (!source.includes(quote)) {
      if (field.kind === 'resolution') fail('Quote the ruling in the narration.', 'INVALID_STORY_RESOLUTION', 502);
      fail('An effect needs its declared exact ordinary source.', 'INVALID_EFFECT_SOURCE', 502);
    }
    return quote;
  } catch (error) {
    error.evidenceField = field;
    throw error;
  }
}

function mayOmit(effect, decision) {
  return !decision && effect?.op === 'remember' && (effect.fact?.kind ?? 'fact') === 'fact'
    && effect.fact?.visibility !== 'secret' && !effect.fact?.actor_id
    && effect.source_kind !== 'submitted_input';
}

function prepareRecovery(error, parsed, input, decision, prose) {
  const field = error.evidenceField;
  if (!field) return;
  const effect = parsed.effects?.[field.index];
  const label = field.kind === 'resolution' ? 'Ruling: ' + decision.outcome
    : 'State change ' + (field.index + 1) + ' (' + String(effect?.op ?? 'unknown').slice(0, 40) + ')';
  error.recovery = { input, parsed, field, preview: {
    prose, label, can_omit: field.kind === 'effect' && mayOmit(effect, decision),
    source: effect?.source_kind === 'submitted_input' ? 'your submitted contribution' : 'the narration',
    ...(effect?.source_kind === 'submitted_input' && { submitted: input.text }),
    ...(effect?.op === 'remember' && effect.fact?.visibility !== 'secret' &&
      typeof effect.fact?.text === 'string' && { description: effect.fact.text.slice(0, 1000) }),
  } };
}

function editEvidence(draft, action, quote) {
  if (action === 'omit' && draft.preview.can_omit) {
    draft.parsed.effects.splice(draft.field.index, 1);
  } else if (action === 'quote') {
    const record = draft.field.kind === 'resolution' ? draft.parsed.resolution : draft.parsed.effects[draft.field.index];
    record.evidence = text(quote, 'Exact evidence', 1000);
  } else fail('Choose an available evidence repair.');
}

module.exports = { evidenceField, prepareRecovery, editEvidence };
