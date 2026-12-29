'use strict';

// These are admission limits for the existing narration call. Every entry
// comes from the same head and a fact may compete in more than one group.
const limits = {
  secret: 32, commitment: 16, relationship: 16, goal: 8, resource: 8, resolved: 12, general: 32,
};

const fold = text => text.normalize('NFC').toLowerCase();
function mentionsName(text, name) {
  const literal = fold(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])${literal}(?![\\p{L}\\p{M}\\p{N}_])`, 'u').test(fold(text));
}

function terms(text) {
  return new Set(fold(text).match(/[\p{L}\p{M}\p{N}]{2,}/gu) || []);
}

// Count each cue once per applicable fact. The input and ongoing focus
// already have host limits. No corpus-wide vocabulary or saved search state.
function cueWeights(rows, query, focus) {
  const cues = new Map();
  for (const word of terms(focus)) cues.set(word, 4);
  for (const word of terms(query)) cues.set(word, 12);
  if (!cues.size) return cues;
  const counts = new Map();
  let total = 0;
  for (const row of rows()) {
    total++;
    for (const word of terms(JSON.parse(row.fact).text)) {
      if (cues.has(word)) counts.set(word, (counts.get(word) || 0) + 1);
    }
  }
  for (const [word, count] of counts) {
    // Words shared by the whole branch cannot distinguish one event.
    cues.set(word, cues.get(word) * Math.log2((total + 1) / (count + 1)));
  }
  return cues;
}

function selectAttention(rows, { query = '', focus = '', actorIds, requiredIds }) {
  const weights = cueWeights(rows, query, focus);
  const actors = new Set(actorIds);
  const required = new Set(requiredIds);
  const selected = new Map();
  const groups = new Map();
  function offer(group, item) {
    const list = groups.get(group) || [];
    if (list.length === limits[group] && item.score <= list.at(-1).score) return;
    const at = list.findIndex(prior => prior.score < item.score);
    list.splice(at < 0 ? list.length : at, 0, item);
    if (list.length > limits[group]) list.pop();
    groups.set(group, list);
  }
  // SQL gives most recent applicable versions first. Keep that order for
  // equal scores, including across groups when forming the chapter handoff.
  let order = 0;
  for (const row of rows()) {
    const fact = JSON.parse(row.fact);
    const active = fact.status === 'active';
    const privateFact = fact.visibility === 'secret';
    const obligation = fact.kind === 'commitment' || fact.kind === 'goal';
    let score = (actors.has(fact.actor_id) || actors.has(fact.toward_id) ? 12 : 0) +
      (active ? 4 : 0) + (privateFact ? 2 : 0) + (obligation ? 3 : 0);
    if (weights.size) for (const word of terms(fact.text)) score += weights.get(word) || 0;
    const item = { fact, order: order++, score };
    if (required.has(fact.id)) selected.set(fact.id, item);
    if (privateFact) offer('secret', item);
    if (!active) offer('resolved', item);
    if ((active && obligation) || fact.kind === 'resource' || fact.kind === 'relationship')
      offer(fact.kind, item);
    offer('general', item);
  }
  for (const list of groups.values()) for (const item of list) selected.set(item.fact.id, item);
  return [...selected.values()].sort((a, b) => b.score - a.score || a.order - b.order).map(item => item.fact);
}

module.exports = { mentionsName, selectAttention };
