'use strict';

const { createDb } = require('../src/db');
const { createMemory } = require('../src/modules/fiction/memory');
const { mentionsName } = require('../src/modules/fiction/memory-attention');
const { createFictionStore } = require('../src/modules/fiction/store');
const { createFictionService } = require('../src/modules/fiction/service');

// Does the existing narration call actually carry a relevant record, its
// latest evidence, and (where applicable) its place in the handoff?
const cases = [
  { id: 'bell', text: 'Mira declined the bluebell commission.', status: 'resolved',
    cue: 'Mira revisits the bluebell.', handoff: 'recorded_milestones' },
  { id: 'debt', kind: 'commitment', text: 'Return the lyre to the innkeeper.',
    cue: 'When the concert rehearsal is over and all of the instruments are safely put away, remember the lyre.',
    handoff: 'unresolved_commitments' },
  { id: 'boat', kind: 'goal', text: 'Rescue the skiff before rain.',
    cue: 'A skiff, Mira?', handoff: 'active_intentions' },
  { id: 'fund', kind: 'resource', text: 'Three florins remain.', value: 3,
    cue: 'Mira checks the florins.' },
  { id: 'letter', kind: 'relationship', text: 'Her trust in Lin survived ÖREBRO.',
    actor_id: 'mira', facet: 'trust', toward_id: 'lin', cue: 'Mira tänker på örebro.', handoff: 'relationship_records' },
  { id: 'choice', text: 'Ash means the kiln has cooled.', status: 'resolved',
    cue: 'Mira looks for ash.', handoff: 'recorded_milestones' },
];

describe('branch memory under competing scene and cast cues', () => {
  let db, store, story, service, complete;
  beforeEach(() => {
    db = createDb(':memory:');
    store = createFictionStore(db);
    complete = jest.fn();
    service = createFictionService({ store, chatCompletion: complete });
    story = store.create({
      title: 'After rehearsal', premise: 'The musicians have other lives.',
      cast: [{ id: 'mira', name: 'Mira' }, { id: 'lin', name: 'Lin' }],
      opening: 'Mira washes the brushes.',
      facts: [{ id: 'sealed', text: 'A private commission.', visibility: 'secret', known_by: ['lin'] }],
    });
  });
  afterEach(() => db.close());
  function record(fact) {
    story = store.correct(story.id, story.revision, { fact, reason: 'Synthetic record.' });
    return story.head_beat_id;
  }
  function payload(text) {
    return JSON.parse(service.buildMessages(store.current(story.id), { kind: 'steer', text })[1].content);
  }

  test('old choices and promises survive 156 newer records, conflicting focus and snapshot eviction', () => {
    const sources = new Map();
    for (const example of cases) {
      const fact = { ...example };
      delete fact.cue;
      delete fact.handoff;
      sources.set(fact.id, record(fact));
    }
    for (let i = 0; i < 156; i++) {
      const { kind, status } = cases[i % cases.length];
      record({ id: 'rehearsal-' + i, text: 'Mira washes the brushes for the concert rehearsal ' + i,
        actor_id: 'mira', kind, status });
    }
    story = store.preferences(story.id, story.revision, { focus: 'Concert rehearsal and brushes.' });
    expect(story.state.facts.some(f => f.id === 'bell')).toBe(false);
    const misses = [], missedHandoffs = [];
    for (const { cue, text, id, handoff } of cases) {
      const turn = payload(cue);
      const continuity = turn.narrative_continuity;
      if (!turn.facts.some(f => f.id === id && f.text === text) ||
          !continuity.memory_sources.some(s => s.fact_id === id && s.source_beat_id === sources.get(id) &&
            s.source_kind === 'owner_assertion' && s.quote === text)) misses.push(id);
      if (handoff && !(continuity[handoff] || continuity.handoff[handoff]).some(s => s.fact_id === id))
        missedHandoffs.push(id);
      expect(turn.facts.some(f => f.id === 'sealed' && f.visibility === 'secret')).toBe(true);
      expect(new Set(turn.facts.map(f => f.id)).size).toBe(turn.facts.length);
    }
    expect({ misses, missedHandoffs }).toEqual({ misses: [], missedHandoffs: [] });
    expect(complete).not.toHaveBeenCalled();
  });

  test('cast attention matches complete names, including Unicode and literal punctuation', () => {
    expect(payload('Outline the rehearsal.').narrative_continuity.current_attention.actor_ids).toEqual([]);
    expect(payload('LIN, wait.').narrative_continuity.current_attention.actor_ids).toEqual(['lin']);
    expect(mentionsName('Listen.', 'Li')).toBe(false);
    expect(mentionsName('ÅSA (II) waits.', 'Åsa (II)')).toBe(true);
    expect(mentionsName('Åsa II waits.', 'Åsa (II)')).toBe(false);
  });

  test('bounded fallback on Node without iterate() retains the same current versions', () => {
    record({ id: 'key', text: 'Mira keeps the key.' });
    const earlyNode = createMemory({ prepare(sql) {
      const stmt = db.prepare(sql);
      return { get: stmt.get.bind(stmt), all: stmt.all.bind(stmt) };
    } });
    const args = [story.id, story.head_beat_id, { actorIds: ['mira'], query: 'key', requiredIds: ['sealed'] }];
    expect(earlyNode.attention(...args)).toEqual(store.memory.attention(...args));
  });

  test('latest evidence wins, retirement and sibling paths do not supply clues', () => {
    const first = record({ id: 'pledge', text: 'Deliver the lyre at midnight.', kind: 'commitment' });
    const second = record({ id: 'pledge', text: 'Deliver the lyre at noon.', kind: 'commitment' });
    const updated = payload('Check the lyre.');
    expect(updated.narrative_continuity.memory_sources.find(s => s.fact_id === 'pledge')).toMatchObject({
      source_beat_id: second, quote: 'Deliver the lyre at noon.',
    });
    expect(JSON.stringify(updated)).not.toContain('midnight');
    story = store.correct(story.id, story.revision, { remove_id: 'pledge', reason: 'Retire.' });
    expect(payload('Check the lyre.').facts.some(f => f.id === 'pledge')).toBe(false);
    story = store.fork(story.id, story.revision, { beat_id: first, name: 'Early departure' });
    const forked = payload('Check the lyre.');
    expect(forked.facts.find(f => f.id === 'pledge').text).toContain('midnight');
    expect(JSON.stringify(forked)).not.toContain('noon');
    expect(store.recall(story.id, 'commission')).toEqual([]);
    expect(payload('Check the lyre.')).toEqual(forked);
    expect(complete).not.toHaveBeenCalled();
  });
});
