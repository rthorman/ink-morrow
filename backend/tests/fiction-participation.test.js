'use strict';

const { createDb } = require('../src/db');
const { createFictionStore } = require('../src/modules/fiction/store');
const { createFictionService } = require('../src/modules/fiction/service');
const { parseReview, reviewMessages } = require('../src/modules/fiction/quality');
const { qualityPlan } = require('../src/modules/fiction/quality-plan');
const { validateIntent, keys, text, fail } = require('../src/modules/fiction/model');

// Captured requests and deterministic review fixtures. These check the
// instructions and what reaches the branch, not the quality of generated prose.
describe('participation, point of view and consistency', () => {
  let db, store, story, complete, service;
  beforeEach(() => {
    db = createDb(':memory:');
    store = createFictionStore(db);
    story = store.create({ scenario_id: 'garden-after-rain' });
    complete = jest.fn();
    service = createFictionService({ store, chatCompletion: complete });
  });
  afterEach(() => db.close());

  function capture(input, preferences) {
    story = store.preferences(story.id, story.revision, preferences);
    const context = store.current(story.id);
    const messages = service.buildMessages(context, validateIntent(input, context.state));
    expect(messages.map(m => m.role)).toEqual(['system', 'user']);
    const payload = JSON.parse(messages[1].content);
    const reviews = ['scribe', 'archivist'].map(role => reviewMessages(payload, { effects: [] }, role)[0].content);
    return { system: messages[0].content, payload, reviews };
  }

  test.each([
    [{ kind: 'follow' }, 'room to initiate'],
    [{ kind: 'steer', text: 'Let the neighbours make room for a potting bench.' }, 'this moment only'],
    [{ kind: 'act', text: 'I try lifting the broken board.' }, 'their next decision'],
    [{ kind: 'say', text: 'I could help on Saturday.' }, 'speech_performance'],
  ])('$kind has one active style for draft and review within the same ownership boundary', (input, cue) => {
    story = store.control(story.id, story.revision, 'jo');
    const shaping = capture(input, { play_style: 'story-shaping', fourth_wall: 'freely' });
    const living = capture(input, { play_style: 'living-world', fourth_wall: 'freely' });
    for (const { system, payload, reviews } of [shaping, living]) {
      const open = payload.play_style === 'living-world';
      for (const rules of [system, ...reviews]) {
        expect(rules).toContain(open ? 'Sufficient grounds' : 'requested development');
        expect(rules).not.toContain(open ? 'Story-shaping' : 'Living-world');
      }
      expect(system).toContain(cue);
      expect(system.includes('Include speech_performance')).toBe(input.kind === 'say');
      expect(system.includes('optional fitting fourth-wall address')).toBe(open);
      expect(payload.control.character_id).toBe('jo');
      expect(payload.fourth_wall.eligible_character_ids).not.toContain('jo');
      expect(payload.input.text).toBe(input.text || '');
    }
    expect(complete).not.toHaveBeenCalled();
  });

  test('a change in tempo changes emphasis while keeping the same creative length and explicit focus', () => {
    const steer = { kind: 'steer', direction_scope: 'ongoing', text: 'Let the rain draw them together.' };
    const slow = capture(steer, { pacing: 'reflective' });
    const fast = capture(steer, { pacing: 'brisk' });
    expect(slow.system).toContain('small pleasure');
    expect(fast.system).toContain('Compress routine transitions');
    expect(fast.payload.creative_settings.length).toEqual(slow.payload.creative_settings.length);
    for (const request of [slow, fast]) {
      expect(request.system).toContain('replaces the ongoing focus after success');
      expect(request.payload.input.direction_scope).toBe('ongoing');
      expect(request.payload.focus).toBe('');
    }
  });

  test('Ask has no conflicting generation task, even in a world that permits direct address', () => {
    const ask = { kind: 'ask', text: 'What did Jo agree to?' };
    for (const play_style of ['story-shaping', 'living-world']) {
      const { system, payload, reviews } = capture(ask, { play_style, fourth_wall: 'freely' });
      expect(system).toContain('reader-visible evidence');
      expect(system).toContain('effects:[]');
      expect(system).not.toMatch(/speech_performance|resolution_disposition|Target approximately|scene_plan|next_move_gate/);
      expect(payload.fourth_wall.allowed).toBe(false);
      for (const review of reviews) expect(review).toContain('reader-known clarification');
    }
    expect(complete).not.toHaveBeenCalled();
  });

  test('review can cite structured story fields but cannot borrow a quote from the instructions or host metadata', () => {
    const candidate = {
      prose: 'Jo speaks.', summary: 'A greeting.', effects: [],
      scene: { present_ids: ['jo'] }, speech_performance: { status: 'interrupted' },
      resolution: { outcome: 'refused' }, assembly: { sha256: 'host-only' },
    };
    const review = quote => parseReview(JSON.stringify({ approved: false, issues: [
      { kind: 'continuity', quote, reason: 'Inconsistent with the ordinary prose.' },
    ] }), candidate, { keys, text, fail });
    for (const key of ['scene', 'speech_performance', 'resolution']) {
      const quote = JSON.stringify(candidate[key]);
      expect(review(quote)[0].quote).toBe(quote);
    }
    for (const other of ['host-only', 'requested development', '"outcome":"granted"'])
      expect(() => review(other)).toThrow('did not cite the candidate');
  });

  test('a scene-only contradiction receives a bounded repair without rewriting the quiet exchange', async () => {
    story = store.preferences(story.id, story.revision, { play_style: 'living-world', quality_mode: 'standard' });
    const prose = 'In the garden Jo waters the seedlings, alone.';
    const passage = ids => ({
      response_version: 2, prose, summary: 'Jo waters the seedlings.', effects: [],
      scene: { location: 'garden', time: '', present_ids: ids, evidence: prose },
    });
    const badCast = '"present_ids":["samir"]';
    for (const value of [
      passage(['samir']),
      { approved: false, issues: [{ kind: 'state', quote: badCast, reason: 'Only Jo is in the garden.' }] },
      passage(['jo']), { approved: true, issues: [] },
    ]) complete.mockResolvedValueOnce({ content: JSON.stringify(value), billed_attempts: 1 });
    const request = {
      gameId: story.id, expectedRevision: story.revision, input: { kind: 'follow' },
      idempotencyKey: 'quiet-repair', qualityReview: qualityPlan(store.current(story.id).state).review_id,
    };
    const result = await service.reply(request);
    expect(result.calls.map(c => c.purpose)).toEqual(['draft', 'review', 'repair', 'review']);
    const repair = complete.mock.calls[2][0];
    expect(repair.slice(0, 2)).toEqual(complete.mock.calls[0][0]);
    expect(JSON.parse(repair.at(-1).content).issues[0].quote).toBe(badCast);
    expect(result.story.beats.at(-1).prose).toBe(prose);
    const state = store.current(story.id).state;
    expect(state.scene_frame.present_ids).toEqual(['jo']);
    expect(state.scene_count).toBe(1);
    expect((await service.reply(request)).reused).toBe(true);
    expect(complete).toHaveBeenCalledTimes(4);
  });
});
