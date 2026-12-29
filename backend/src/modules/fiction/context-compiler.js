"use strict";
const {
  narrativeDrive,
  NEXT_MOVE_GATE,
  CONTINUITY_RULES,
} = require("./narrative-drive");
const { publicState } = require("./model");
const { mentionsName } = require("./memory-attention");
const { configuration, defaults } = require("./creative-model");
const { createHash } = require("node:crypto");
// This is a conservative serialized UTF-8 bound, not a tokenizer estimate. It
// counts one token per byte plus protocol overhead and never drops authority.
const inputBound = (messages) =>
  Buffer.byteLength(JSON.stringify(messages), "utf8") +
  messages.length * 32 +
  256;
function compileContext({ store, context, intent, plan, decision, instructions, base }) {
  const state = store.effectiveState(context.game.id, context.state);
  const creative = configuration(
    state.creative || defaults(context.state.version !== 2),
    state.cast.map((person) => person.id),
  );
  const asking = intent.kind === "ask";
  const head = context.branch.head_beat_id;
  const mentioned = state.cast
    .filter(
      (person) =>
        mentionsName(intent.text, person.name) ||
        creative.focal_id === person.id ||
        creative.speaker_id === person.id ||
        state.control.character_id === person.id,
    )
    .map((person) => person.id);
  const attentionActors = [
    ...new Set([...mentioned, ...(state.scene_frame?.present_ids || [])]),
  ].filter((id) => state.cast.some((person) => person.id === id));
  const foundationIds = asking ? [] : JSON.parse(context.game.initial_state_json)
    .facts.filter((fact) => fact.visibility === "secret")
    .map((fact) => fact.id);
  const bindings = asking ? [] : store.creativeRecords?.boundFacts(
    context.game.id,
    context.state,
    head,
  ) || [];
  const facts = store.memory.attention(context.game.id, head, {
    query: intent.text,
    publicOnly: asking,
    focus: asking ? "" : state.focus,
    actorIds: attentionActors,
    requiredIds: [
      ...foundationIds,
      ...bindings.map((fact) => fact.id),
      ...plan.fact_ids,
    ],
  });
  const recent = store
    .narrativeRows(context.game.id, head, 12)
    .map((row) => ({
      beat_id: row.id,
      kind: row.kind,
      prose: row.prose,
      summary: row.summary,
    }));
  const payload = { ...base, facts, recent };
  if (asking) {
    // Limit both the clarifier and its optional reviewers to what the reader
    // can inspect. Private source quotes can accompany even a public fact.
    const reader = publicState(state);
    payload.cast = reader.cast;
    payload.challenges = reader.challenges;
    payload.adjudications = reader.adjudications;
    payload.creative_settings = { language: creative.language, length: creative.length };
  } else {
    payload.cast = state.cast;
    payload.catalogue_context = state.library;
    payload.creative_settings = creative;
    payload.scene_circumstances = state.scene_frame || null;
    payload.next_scene_proposal = state.creative_scene_plan || null;
    payload.authority_order = [
      "application rules and ownership",
      "recorded branch truth and knowledge",
      "current contribution and scope",
      "established scene and cast",
      "explicit creative settings",
      "frozen or locally revised Scribe craft",
      "provisional opportunity",
    ];
    payload.scene_plan = plan;
    payload.adjudication = decision;
    payload.narrative_continuity = narrativeDrive({
      state,
      head,
      facts,
      recent: payload.recent,
      actorIds: attentionActors,
      plan,
      sources: store.narrativeMemory.sources(
        context.game.id,
        head,
        facts.map((fact) => fact.id),
      ),
      outcomes: store.narrativeMemory.outcomes(
        context.game.id,
        head,
        intent.challenge_id || null,
      ),
      chapter: store.narrativeMemory.chapter(context.game.id, head, state),
    });
  }
  // Kept after history/handoff without changing the two-message JSON protocol
  // used by purchase planning and optional review. Capacity counts every byte.
  payload.next_move_gate =
    intent.kind === "ask"
      ? [
          "Answer reader-known clarification only. Do not enact a next move, advance time, disclose hidden truth or make effects.",
        ]
      : NEXT_MOVE_GATE;
  const system = (intent.kind === "ask" ? [
    instructions,
    "Answer in creative_settings.language. Use only reader-visible evidence from the selected path. Current records supersede earlier conflicting prose. A missing record leaves the question open. Keep the answer as short as the question allows.",
  ] : [
    instructions,
    ...CONTINUITY_RULES,
    "Creative settings control the telling, not recorded events. Perspective does not assign the reader a character. A Scribe is a narration preference, never an automatically introduced person. Explicit settings outrank Scribe craft; both remain below ownership, boundaries and recorded truth.",
    "Reference descriptions, motives, background, world lore and a proposed next scene are reference intent/data. They never silently correct recorded facts. A proposed location/time/presence is not an already completed transition.",
    "Narrate in creative_settings.language and creative_settings.tense. Respect the explicit speaker or focal identity. Flexible perspective changes intentionally at scene boundaries; omniscience still respects knowledge disclosure and inhabited interiority.",
    `Target approximately ${creative.length.target} ${creative.length.unit} (${creative.length.preset}; definition ${creative.length.definition_version}), independently of pacing. This is a creative target, not a minimum. Stop early at an owned decision. Do not pad or force crisis. Language-specific units are approximate; preserve complete JSON.`,
    "Completed, failed, abandoned and superseded goals have distinct meanings. Plans, attempts, reported claims and narrated occurred events are not interchangeable. A quiet or goal-free scene can be complete.",
  ]).join("\n");
  const compiled = [
    { role: "system", content: system },
    { role: "user", content: JSON.stringify(payload) },
  ];
  const manifest = {
    version: 1,
    game_id: context.game.id,
    branch_id: context.branch.id,
    head_id: head,
    configuration_id: context.state.config_revision_id || null,
    reference_ids: Object.values(context.state.reference_heads || {}),
    fact_ids: facts.map((fact) => fact.id),
    recent_ids: payload.recent.map((row) => row.beat_id),
    categories: Object.fromEntries(
      Object.entries(payload).map(([key, value]) => [
        key,
        Buffer.byteLength(JSON.stringify(value), "utf8"),
      ]),
    ),
    input_bound: inputBound(compiled),
    contract_sha256: createHash("sha256")
      .update(JSON.stringify(compiled))
      .digest("hex"),
    counter:
      "serialized UTF-8 bytes plus protocol overhead; conservative one-token-per-byte bound",
  };
  return { messages: compiled, manifest, creative, payload };
}
module.exports = { compileContext, inputBound };
