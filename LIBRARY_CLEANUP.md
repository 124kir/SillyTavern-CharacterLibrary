# Library Cleanup

Open **More → Library Cleanup** and choose **Scan library**. Use **Minimum priority**, **Reason**, **Decision**, and search to narrow the results. Use **Card details** to inspect plain-text fields and Smart Summary. **Compare cards** opens both cards side by side. **Minimum similarity %** sets the phrase-overlap threshold for the next scan (62% by default). **Select page** and **Select filtered** operate on eligible rows. **Keep**, **Defer**, and **Deletion candidate** are saved in the current SillyTavern profile. Favorites, update-locked cards and cards marked **Keep** are protected. A saved Keep can be cleared individually. Other decisions apply to the exact reviewed PNG revision.

The priority is an aid for manual review on a 0–100 scale. The default threshold is 35. A card with several independent reasons can score up to 100. Absence of optional fields, genre, text length and chat activity carry no points. Minimalist cards with meaningful text can score zero. File fingerprints and structure findings reuse Library Quality and Duplicate Manager infrastructure. Usage, when the catalog already has it, appears as the last activity date in card details.

| Evidence | Points |
| --- | ---: |
| Additional copy of an identical PNG | 66 |
| Additional copy of identical canonical card data | 55 |
| Structurally invalid definition | 42 |
| Empty or punctuation-only definition | 72 |
| Definition filled with recognizable placeholders | 68 |
| Definition consisting only of known generic greetings | 40 |
| Missing or invalid name | 18 |
| Similar Smart Summary concept | up to 12 |
| Unavailable inspection | 0 |

Exact matching prioritizes redundant copies and gives protected ones preference as the comparison reference. Exact PNG and identical card data do not stack for the same copy. Structure checks include invalid types in the character definition and use the existing Quality findings. Empty and generic-greeting checks also consider alternate greetings, prompts and embedded lorebook content. A match from Smart Summary alone stays below the default threshold. A lack of comparable evidence is visible in the confidence and summary status.

Cleanup makes no model requests. It checks the input fingerprint and versions of saved Smart Summaries before reusing them. The detail panel shows signals for concept, personality, dialogue and plot potential, completeness of the premise, and template text. These are interpretations of existing summaries, with reduced confidence for truncated or edited input. Originality, depth and consistency require manual judgment. Semantic comparison uses normalized phrase overlap in the abstracted concepts, plot, setting and relationships. It is language-specific and may miss paraphrases, unrelated wording and matches in large clusters with common phrases. The search caps posting lists and compares at most 24 shortlisted pairs per card.

## Library overview

The Overview in My Library can show the current Cleanup candidate count and link back to review. After edits, deletion, or restoration, refresh Cleanup to get a current result. The overview's recommendations, semantic theme groups, and user feedback never change Cleanup decisions.

## Moving cards and restoring them

Mark eligible cards as **Deletion candidate**, select up to 100, then choose **Move to Trash**. The confirmation lists every selected file and describes what changes. cl-helper rechecks the profile, current decision, revision, favorite and update lock before moving the original PNG into the profile’s `cl-cleanup-trash` folder. Cleanup never rewrites the PNG or uses the host’s character-deletion endpoint. Related chats, lorebooks, and media stay in place. The normal library catalog may need its usual refresh after a move.

Open **Trash & restore** to restore a batch or individual files. Restoration uses the original filename and keeps the archive copy if that name is already in use. The filesystem must support hard links within the profile, as NTFS does. There is no permanent deletion action in this view. The archive is local to the same storage volume. Include the trash folder in any separate profile backup if you want to recover from disk loss. Damaged, unsupported, or oversized cards may require recovery outside this workflow if cl-helper cannot verify their protection or full PNG safely. Changes made concurrently in another process can result in skipped items, reported individually.

Use the bundled cl-helper with this extension revision. Older helpers lack the Cleanup fingerprint view and archive operation. The first run may rebuild the shared fingerprint cache. Card text previews read a bounded file and show the saved summary separately. Corrupt or unreadable rows are marked unavailable.

## Bulk Smart Summary budget and recovery

New bulk queues use durable, profile-scoped browser storage. The existing profile-file queue can still be recovered or finished. Saved Smart Summary records continue to use profile files and remain available across browsers. A new queue can resume after reloading the same origin and browser profile if its site data is retained. Web Locks protect concurrent windows on that origin. Different browser profiles, origins or devices have independent queues and budgets.

Before dispatch, each worker durably reserves a request, a conservative input allowance and the maximum requested output. The executor reconciles with provider cost or, if only both token counts are reported, calculates the charge using the configured rates. Incomplete usage keeps the reservation. HTTP 429 pauses the queue until Retry-After. If SillyTavern reports the rate limit without the upstream header, the queue waits one minute. Provider error envelopes without a definite status remain uncertain. A lost or unconfirmed response retains its reservation and is never automatically replayed. A higher-than-reserved charge can pause new admissions while in-flight requests settle. This budget is an admission limit. A provider invoice can exceed it when the rates, token counts, provider overhead, or reported cost differ.

## Synthetic checks

- `node --experimental-vm-modules --test 'tests/*.test.cjs'`
- `node benchmarks/library-cleanup.cjs` measures projections, matching and filters on 1,000, 10,000 and 50,000 generated entries.
- `node tests/library-cleanup-browser.cjs --lifecycle --sizes=1000,10000,50000 --queue-restart` uses the isolated SillyTavern acceptance stand and Playwright harness. The fixture runs against loopback with external services blocked. It checks desktop and mobile, decisions, PNG restoration, naming conflicts, protection, current and stale summaries, and budget-limited queue recovery. The restart check closes Chromium and reopens the same synthetic browser profile. Use `--cached-host` if the isolated stand already has its versioned host bundle and rebuilding it is slow.
