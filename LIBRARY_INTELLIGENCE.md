# Library Intelligence

Open **My Library → Overview & recommendations**, then choose **Overview** or **Recommendations**. This uses the existing gallery, card preview, Smart Collections, Quality, Duplicate Manager, Cleanup and reviewed Smart Summary queue.

## Read the overview

- Card, favorite, source, author and tag counts come from the catalog. Summary availability and embedding coverage come from the current shared index.
- Usage separates known activity, verified no activity and unknown data. Some hosts only provide a last-activity date.
- Quality, exact and possible duplicate counts and Cleanup candidates show the most recent usable session result. A dash means you need to run or refresh that tool. Edit, removal and restoration invalidate results tied to older revisions.
- Genre, setting, relationship, character traits, plot and concept counts use actual field labels or text from the indexed projection. Summary prose can produce different labels for similar ideas.
- Semantic theme groups use up to 384 deterministically sampled indexed cards and up to 12 representatives. The label is taken from a representative card's genre, tag, concept or name. Open a group to view its sampled cards. Group size describes the sample, and outliers can remain ungrouped. Popular themes reflect the contents of the library.

## Dynamic collections

Use **Dynamic collections and actions** in the overview, or add an Intelligence criterion in the existing Smart Collection editor. Combine it with ordinary rules for tags, favorites, dates and provider links. Available options include missing or stale summaries, recently added, plot or scenario present, discovered or unusual cards, similar to favorites, dormant cards, rare labels, Cleanup review and potentially redundant copies. A card can belong to any number of collections. Changes to cards, summaries, activity and review results refresh the corresponding rule memberships.

Smart Search can create a collection from the text query and its exclusions or usage constraint. Membership updates with local BM25 retrieval, up to 160 results. A Deep Search shortlist or embedding query is not executed when you open such a collection. The rule editor labels this a text query. For open-ended semantic retrieval, use Smart Search directly.

## Sorting and Shuffle

A new profile starts with Random in the local library. An existing profile keeps its saved order. Shuffle creates a new order. Filters, search and newly added cards preserve the relative order of cards already in the library. Provider catalogs remember native sorting and direction where supported. In server-paginated catalogs the provider supplies the order. Smart Search, Deep Search and recommendations start in relevance order. In the search results, the gallery sort control can override that order for the current search.

## Smart Compare

Open **Smart Compare** from a card or from a pair in Find similar, Duplicate Manager, Library Cleanup, the local/online comparison, or selection mode with two cards selected. Opening the comparison loads available definitions and looks for a saved analysis. Choose **Review and run analysis** to see the recipient, current SillyTavern model, input, and estimated cost before explicitly sending one request. Enter the model's rates to estimate cost. With no rates the cost is shown as unknown.

The available-data panel lists original or public fields, missing fields and excerpts shortened to fit the context. Sources can omit private definitions. Comparisons need substantive text from both sides. The request uses selected fields from the two cards, including embedded lorebook text and current Smart Summaries when available. It excludes avatars, conversations, global user prompts, credentials, and unrelated extension fields. The model is asked to cite fields and distinguish textual observations from interpretation and predicted roleplay behavior.

Results live separately in the SillyTavern profile. Opening the same pair in either order reuses the saved result for the current model, language and format versions. Changes to the analyzed fields or current summary mark that result as outdated. Repeat analysis requires another review. The recommendation has no action on the cards.

### Сортировка и Smart Compare

Новый профиль открывает локальную библиотеку в случайном порядке. Существующий профиль сохраняет выбранную сортировку. Кнопка **Перемешать** задаёт новый порядок. Поиск, фильтры и добавление карточек сохраняют взаимный порядок уже известных карточек. Внешние каталоги запоминают свой порядок и направление, если провайдер ими управляет. Smart Search и Deep Search начинают с сортировки по релевантности. Порядок можно изменить в текущих результатах поиска.

**Smart Compare** доступен из карточки, результатов «Найти похожих», менеджера дубликатов, ревизии библиотеки, окна сравнения с каталогом и при выборе пары карточек. До отправки показываются текущая модель, получатель, объём данных, точный запрос и оценка стоимости. Если тарифы модели не указаны, стоимость показана как неизвестная. Перечень данных отмечает пропущенные поля, сокращения по контексту и неполные определения из каталогов. Результат сохраняется в профиле. Повторное открытие и перестановка сторон используют кеш, а изменение содержимого отмечает сохранённый результат как устаревший.

## Privacy and storage

A single browser Worker and IndexedDB cache serve Smart Search, recommendations, thematic analysis and dynamic text collections. The index maintains compact projections and optional 768-dimensional quantized vectors. Exact and conservative duplicate signals stay with Library Quality, Duplicate Manager and Cleanup. Screens are connected through the existing catalog revisions and update events. Cleanup keeps its independent review criteria, protected-card checks and confirmation step.

The cache uses the authenticated SillyTavern profile, projection format and validated embedding model identity. Compatible existing index rows and stored summaries can be reused. A change to indexed text invalidates the corresponding vector. An unchanged projection can keep the existing vector even when other card metadata has changed. An incompatible vector can contribute no semantic score, and the text record can still serve BM25. Clearing browser site data removes the index, query history, local recommendation preferences and browser-local queue state. Existing profile collections, Summary files and reviewed Cleanup decisions remain in profile storage.

The recommendations and overview never invoke a paid API or request fresh embeddings. Optional Smart Search encoding sends bounded card fields and the canonical English summary to Ollama on the SillyTavern host's loopback interface. Cards, summaries and excerpts are data. The local index excludes conversation contents, lorebooks, external media and provider credentials. Smart Summary and Deep Search only use a configured completion provider after request review. The Deep Search review caps the shortlist at 12 and the excerpt at 650 characters per entry. External embedding services and background telemetry are not configured.

IndexedDB isolation includes the browser profile and SillyTavern origin. Synced browser settings do not move the vector cache to another device. Shared server-side caching would require a separately designed profile-scoped persistence and retention policy, cache eviction and resource budgets, authenticated readback, and invalidation during concurrent changes. The current design reuses what each device already has and avoids a storage migration. Profile-file collections and Smart Summaries are independently reusable across devices.

## Acceptance measurements

A synthetic catalog Playwright comparison against Smart Search revision `351df1a` timed one first and one repeat gallery open at each size on Windows. The 1,000-card gallery took 1.72 → 1.44 s cold and 0.29 → 0.30 s on reload. At 10,000 it took 5.27 → 5.52 s and 0.63 → 0.72 s. At 50,000 it took 18.28 → 20.87 s and 1.85 → 2.14 s. The largest cold and warm runs were approximately 14% and 15% slower. Sustained latency should be checked in the pilot. Under the 50,000-vector mixed workload the browser's longest sampled timer gap was 82 ms. See [Smart Search measurements](SMART_SEARCH.md) for indexing, recommendation and query timings.

## Try it on an isolated library

Start with the paired Windows package and an isolated SillyTavern copy. Import synthetic cards with varied settings, languages and quality. Leave Ollama unavailable, open Recommendations and Overview, choose a topic and create a collection for missing summaries. Open Smart Search to verify its text fallback. With an already installed local EmbeddingGemma, explicitly choose **Index local cards**, search for English cards in Russian, and use **Find similar**. Edit a synthetic card or its saved summary, then move one eligible fixture to Cleanup Trash and restore it. Check the index, recommendation shelf, collection, and original PNG after reload. For a pilot on copied data, keep the same explicit input and cost review when opening any completion feature.

- [Smart Recommendations](SMART_RECOMMENDATIONS.md)
- [Smart Search and quality measurements](SMART_SEARCH.md)
- [Smart Summary](SMART_SUMMARY.md)
- [Library Cleanup](LIBRARY_CLEANUP.md)
