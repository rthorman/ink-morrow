# Narrative regression scenarios

These checks exercise the request and the resulting story state. A fixture
can establish whether a narrator sees the right evidence, whether the host
accepts a false claim and how many calls were made. Assess voice, pacing
and sustained literary quality with human readings of generated scenes.

Run from the root after installing the backend dependencies.

```sh
cd backend
node node_modules/jest/bin/jest.js --runInBand tests/fiction-attention.test.js tests/fiction-opportunities.test.js tests/fiction-participation.test.js tests/fiction-effect-authority.test.js
```

## Scenario results

The comparison uses synthetic stories on main at `13118b0` and this revision.
All completions are scripted. Counts refer to these cases only.

| Probe | Before | Revised |
| --- | ---: | ---: |
| Older records included with evidence despite 156 newer records | 0/6 | 6/6 |
| Applicable older records also carried into the handoff or relationship list | 0/5 | 5/5 |
| Distinct active promises nominated across 48 Follow turns | 1/12 | 12/12 |
| Distinct goals nominated in the same turns | 1/4 | 4/4 |
| Quiet nominations in the same turns | 12 | 12 |
| Narrative actions with different draft and review instructions for the two styles | 0/4 | 4/4 |
| Review can cite a contradiction in the scene, speech status or ruling | 0/3 | 3/3 |
| Invalid changes committed in nine ownership and disposition cases | 9 | 0 |

The recall fixture uses a rare cue, a short name inside a longer word,
a late cue, a Swedish place name and competing ongoing focus. Selection is
lexical. Synonyms, inflection and references such as “her old offer” may
still need an explicit name. The twelve-scene schedule uses active public
facts in the working snapshot. A changed cast, new focus, changed presence
or a long series of directed turns may change the next nomination.

The mystery fixture checks Ask with both reviewers. They receive the public
clue and question while the hidden solution, a formerly public fact now
marked secret, private source text and creative focus stay out. The fixture
checks the different consent identity as well as a three-call successful
review. Sensitive text already in reader-visible prose or the question can
still reach the configured providers.

Separate controls cover a quiet scene repaired once and replayed without
another purchase, the same turn recording both an intention and its
narrated failure, source preservation on save copying, and returning to a
fork before a nomination. Default quality stays off. No live evaluation,
new model role or background generation is part of these tests.


## Live reading and truncation comparison

Use one frozen synthetic opening and one reader direction. Run the same branch
snapshot for each condition. Hold model, temperature, word target and reviewer
settings fixed. Cross default versus low reasoning with the original and raised
output allowances. Record actual output allowance, elapsed seconds, provider
completion tokens, visible prose words, and whether the turn entered the branch.
Keep rejected drafts separate. Compare endings with speaker labels hidden and
ask which action changed the next character’s options. Report attempts and
variation before attributing a difference to either setting.
