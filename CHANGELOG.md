# Changelog

## 7.15.3 — local consolidation, 2026-12-13

- Botbooru waits at least three seconds after a rate-limit response before retrying a card download. Longer provider cooldowns still apply.
- Pair with cl-helper 1.12.21. Includes Character Studio model selection and context controls, Portrait Studio and the library grid module.
- Smart Summary supports missing-only batches, model pricing and configurable output limits, including separately reviewed translations.
- Smart Import improves online candidates. JanitorAI can restrict results to confirmed public definitions on one page at a time.
- The public preview remains a separate distribution.

## 7.15.1

- Retry broken Character Tavern portraits from the original asset URL and preserve PNG/APNG metadata on the independent download path.
- Remember local sort and catalog-native sort choices by profile. Keep the local random order stable across filtering, reloads and additions, with an explicit Shuffle action.
- Add reviewed Smart Compare for two card definitions with structured results, per-field disclosure, and profile-scoped, revision-aware caching.
- Bundle cl-helper 1.12.19.

## 7.15.0-rc.2 — Library Intelligence

- Add local recommendations, preference feedback, and an actionable overview in My Library.
- Share a profile-scoped BM25 and optional EmbeddingGemma index across Smart Search, recommendations, themes, and dynamic collections.
- Add multilingual Smart Search and optional reviewed shortlist reranking. Card fields and current English summaries share one projection.
- Generate bilingual English and Russian Smart Summaries with clearer validation and request status.
- Include Library Cleanup with recoverable PNG Trash, protected-card checks, and durable bulk-summary queues.
- Bundle cl-helper 1.12.18.

## 7.13.1 — Smart Library Management candidate

- Resume Universal Discovery imports with a profile journal and check the saved PNG before continuing an uncertain write.
- Preview and journal bulk tag changes, with revision checks for resumed writes and undo.
- Reconcile selected tag references in character filters, presets and Smart Collections.
- Search local cards and collections in My Library and distinguish incomplete and rate-limited provider responses.
- Bundle cl-helper 1.12.16.

## 7.13.0 — Intelligent Library Engine

- Store revision-bound fingerprints for duplicate review and Quality. Reconcile only changed cards after the first scan.
- Resolve catalog presence through confirmed provider links. Show conflicting identifiers and matching fields in Smart Import before writes.
- Bundle cl-helper 1.12.15.

## 7.12.0 — Reliability & Performance

- Local card previews require permission before loading external media. Provider credentials are saved through the authenticated SillyTavern profile.
- Profile catalog deltas carry confirmed changes. Thumbnail requests revalidate by image revision, and background processing uses a shared helper budget.
- The Windows tools support updating, verifying and rolling back a direct deployment from a pinned Git commit.

## 7.11.0 — Interface and accessibility improvements

- Prepared a bilingual preview with the paired Windows package, synthetic screenshots and third-party notices.
- Подготовлены двуязычные инструкции, парный комплект Windows и синтетические скриншоты.

- Improved Duplicate Manager navigation, portraits, filters, individual and batch review previews and quarantine guidance.
- Improved keyboard access, modal focus, responsive text and comparison views.

## 7.10.0 — Internationalization and Russian localization

- Added independent Auto, English and Russian interface language settings scoped to the active SillyTavern profile in the current browser.
- Localized legacy tools, all catalogs, library management, editor and lorebooks, dynamic statuses, confirmations and error messages.
- Added translation coverage and Chromium regression checks. The Windows package retains cl-helper 1.12.8.

## 7.9.1 — Live catalog audit and Botbooru repair

- Route anonymous Botbooru lists, details and tags through the existing bounded helper relay when cl-helper 1.12.5 or newer is available.
- Verify live SFW search, sort, preview, local linking, Discovery paging and a one-card import from Botbooru. Record the live and fixture evidence for all ten catalogs. [Compatibility matrix](CATALOG_COMPATIBILITY_MATRIX.md)

## 7.9.0 — Smart Deduplication & Batch Review

- Group exact PNG, canonical JSON and definition matches, retain provider-scoped source evidence and add optional local text candidates.
- Compare fields and GPT-2 token counts, choose a primary and save batch decisions across sessions.
- Preview and undo batches. Present Duplicate Quarantine through the existing playlist views.
- Bundle cl-helper 1.12.8 for profile-scoped, revision-checked and verified review writes.

## 7.7.0 — Smart Import & Linking

- Review duplicate candidates side by side, link the selected card, selectively apply known differences, import a separate card or skip.
- Compare public online fields with saved local fields and count tokens with SillyTavern’s local GPT-2 tokenizer.
- Bundled cl-helper 1.12.7 adds profile-scoped, revision-checked source metadata writes and local token counts.
- Updated catalog, Discovery and bookmark indicators after verified links. The Discovery queue records linked and updated outcomes.

## 7.5.0 RC1 — local candidate

- Bundled cl-helper 1.12.6. Separated DataCat, Civitai, Pixiv and Saucepan credentials and pending operations by ST profile.
- Made outbound redirects deny-by-default, with bounded same-share Dropbox handling and a checked Imgchest transition. Added time, cancellation and body limits to the remaining relays.
- The extension checks for 1.12.6 before sending credentials to the hardened helper routes. Public Discovery and collection-storage compatibility floors are retained.

- Hardened modified catalog proxies and collection/bookmark storage. Isolated CharacterTavern sessions by ST profile, limited the JanitorAI browser bridge to its designated administrator and upgraded the bundled HTML sanitizer.
- Added synthetic checks for profile isolation, link rejection, catalog response bounds and package-only upgrade and rollback.

## 7.5.0 — Universal Discovery

- Added explicit public search across SpicyChat, CharacterTavern and Botbooru with independent paging, retry, cancellation and results per catalog.
- Added exact and possible local matches, shared bookmarks, native previews, read-only comparison and a sequential in-tab queue. The queue distinguishes an uncertain write from a retryable failure.
- Bundled the cl-helper 1.12.5 public proxy transports and reused Botbooru's complete-download limiter in the queue.

## 7.4.0 — My Library and Saved for Later

- Added My Library with manual playlists, dynamic collections, compatible filter presets, pinning, startup preference and optional host-local tags.
- Added Saved for Later for the same three providers. The list keeps minimal public metadata in the profile and opens an existing provider preview for explicit import.
- Added profile-scoped compare-and-swap storage in cl-helper 1.12.4, with conflict handling for independent browser sessions.

## 7.3.0 — Quality and Insights

- Added local PNG checks, field-sensitive exceptions, cancellable scans, aggregate insights and read-only inspection in a connected ST host.
- Added independent PNG, parsed JSON, text and name duplicate signals. Content-based candidate search is experimental, off by default and intended for manual review.
- Limited editor changes to the chosen fields and retained unrelated card metadata.

## 7.2.5 and early fork

- Added SpicyChat public browse, filters, preview, explicit linking, verified writes and field-level card updates that preserve local metadata.
- Restored CharacterTavern search and full PNG metadata import. Fixed Botbooru proxy compatibility, shared JSON/PNG rate limiting and in-place replacement.
- Preserved original authorship and the GNU Affero General Public License v3. [Upstream](https://github.com/Sillyanonymous/SillyTavern-CharacterLibrary)
