# Smart Search

Open **Smart Search** above the character grid. **Normal Search** keeps the existing name, tag, author and note search. In **Smart Search**, enter a natural-language request and choose **Find**. The ordinary search box, tags, favorites, collections and advanced filters can still narrow the candidates. The displayed number is the result’s rank. **Why these results** shows examples of the matching text and, where available, the lexical evidence. **Find similar** in the character details uses the selected card’s embedding.

## Local setup

Use the extension and the bundled cl-helper from this revision together. Run Ollama on the same host as SillyTavern, with `embeddinggemma:latest` available locally. Ollama can download the model with `ollama pull embeddinggemma`. The current model weighs about 622 MB. Smart Search connects to `127.0.0.1:11434` on the SillyTavern host. Server operators can set `CL_SMART_SEARCH_OLLAMA_PORT` to a different local port. Normal Search works without Ollama. Smart Search can use local BM25 and saved embeddings for card similarity when Ollama is unavailable. [Ollama model card](https://ollama.com/library/embeddinggemma)

Choose **Index local cards** to authorize local encoding. Card text and current Smart Summaries are used for personality, plot, setting, atmosphere, relationships and topics. The index also works on cards with no summary. Lorebooks, chat text, system prompts, creator notes and media are outside the projection. Short card excerpts and vectors stay in the current browser profile. Query history and saved queries are local to the same SillyTavern profile and can be cleared from the panel.

Use semicolons to separate parts of a complex positive query or items in the exclusion field. Natural phrasing such as *lighthouse keeper without vampires* and quoted exclusions also works. Literal exclusions are checked against indexed fields. Semantic exclusion changes the score and can miss indirect references or exclude a card whose text discusses the subject in another sense. A second language does not require an additional query or an external translation service. The activity filter uses the catalog’s available last-activity date. Cards without a known date remain visible when activity is set to **Any**.

The index shows card coverage, current-summary coverage, how many embeddings changed and why any cards were skipped. Edits to a card or its summary are reconciled on the next scan or update. Removed cards leave the index after inventory reconciliation. Restored cards are indexed when they return. A metadata edit that leaves the text projection unchanged reuses the saved vector. Profile and projection format identify the collection of projected rows. Rows store their embedding identity and incompatible digests or dimensions are excluded from semantic ranking. Existing vectors remain usable across browser sessions while that site’s local storage is retained. The same browser profile and SillyTavern origin are required. The index can be cleared independently of the cards and summaries.

## Architecture and alternatives

| Option | Role in this implementation |
| --- | --- |
| Existing text search | Fast lookup and existing UI filters. It can match exact strings but cannot reliably retrieve a paraphrase or a different language. |
| BM25 on projected card text | Adds evidence for rare words, names, genre labels and direct matches. It has low setup cost and works without model inference, with the vocabulary limits seen in the evaluation. |
| Local multilingual embeddings | The selected semantic branch. EmbeddingGemma maps semantic queries and passages into 768 dimensions. The runtime is optional and its compute cost is on the SillyTavern host. |
| External embedding API | An alternative for hosts without inference capacity. It would send projected card content to a recipient, require versioned cache keys and need a separate explicit data and spend review before mass indexing. It is not enabled. |
| Hybrid retrieval | Combines BM25 and cosine relevance using reciprocal ranks weighted by semantic similarity. Cosine is estimated from per-vector int8 data. The browser worker performs a flat scan and persists per-card records in IndexedDB. No dedicated vector database is needed at the tested sizes. |
| LLM reranking | Optional Deep Search. It interprets the original query and exclusions against at most 12 excerpts and returns an ordered list using only the supplied IDs. |

EmbeddingGemma uses distinct retrieval prefixes for documents and queries. The model family, digest and dimensions are checked before using its output. cl-helper accepts the local model by name, verifies its digest again after embedding and rejects redirects and remote model aliases. An existing compatible projection namespace is reused when possible. A model change replaces incompatible vectors incrementally and can leave usable text rows during a partial rebuild. [EmbeddingGemma prompts and dimensions](https://huggingface.co/google/embeddinggemma-300m#prompt-instructions) · [Ollama embedding API](https://docs.ollama.com/api/embed) · [Ollama model digests](https://docs.ollama.com/api/tags) · [BEIR baseline comparison](https://arxiv.org/abs/2104.08663) · [Reciprocal rank fusion](https://docs.opensearch.org/latest/vector-search/ai-search/hybrid-search/rrf/)

## Deep Search and cost

Deep Search uses the active SillyTavern chat-completion connection. Enter the input and output rates for that model. Before any send, the existing review dialog shows the receiving connection, the query, exactly which excerpts are included and the estimated reservation. Only the shortlist is sent, with up to 650 characters of evidence per candidate and up to 1,200 output tokens. Canceling keeps the Smart Search results. Provider overhead and actual billed usage can exceed the estimate. Local search and indexing have no per-token API fee.

## Bilingual Smart Summary

A new single-card or bulk request asks for an English passport and its Russian translation together. English is the canonical stored passport. Russian is displayed automatically in the Russian interface. Existing single-language passports still display in their stored language. A manual English edit drops a previous translation unless an updated Russian counterpart was supplied in the bilingual JSON editor. A fresh generation still requires a reviewed request. Saved summary records are separate from the original PNG.

## Reference measurements

The semantic check used the local 768-dimensional EmbeddingGemma build with digest beginning `85462619`, 66 synthetic English-language cards and 19 labeled English and Russian queries. The set includes exact genre queries, paraphrases, distractors, compound requests, exclusions and cards without summaries. The normal-search baseline matches the literal query in the fixture’s names and tags, following the default text filter over those available fields.

| Retrieval | Precision@10 | Recall@10 | nDCG@10 |
| --- | ---: | ---: | ---: |
| Normal literal search | 0.053 | 0.105 | 0.105 |
| BM25 on projected card text | 0.237 | 0.505 | 0.504 |
| Hybrid with actual EmbeddingGemma | 0.442 | 1.000 | 0.995 |

The labeled set has three to five relevant cards per query and contains families of related synthetic cards. These scores describe this fixture. They do not establish precision on real collections or the quality of chat-completion reranking. The real local model encoded and ranked-indexed 1,000 short synthetic cards in 17.8 seconds in a separate loopback test.

The browser measurements below use deterministic synthetic vectors and exercise real IndexedDB writes and the worker. They exclude Ollama inference and full PNG extraction. The renderer timer was scheduled at 16 ms. The mixed column includes cloning three requests' inputs and sequential Worker processing. In the separate Node recommendation and overview benchmark, peak process RSS was 63, 159 and 449 MiB respectively.

| Cards | Browser index creation | Median ranked query | One changed row | Browser storage | Mixed recommendations, overview and rule | Longest timer gap |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 85 ms | 3.2 ms | 0.5 ms | 0.9 MiB | 35 ms | 17 ms |
| 10,000 | 535 ms | 12.8 ms | 1.7 ms | 8.3 MiB | 266 ms | 26 ms |
| 50,000 | 2.72 s | 111 ms | 3.5 ms | 41.3 MiB | 1.50 s | 82 ms |

## Checks

- `node --experimental-vm-modules --test 'tests/*.test.cjs'`
- `node benchmarks/library-intelligence.cjs` measures the shared ranking, overview, filters and memory.
- `node benchmarks/smart-search.cjs` measures ranking and memory at 1,000, 10,000 and 50,000 synthetic vectors.
- `node benchmarks/smart-search.cjs --real` evaluates labeled natural-language queries with a real isolated EmbeddingGemma instance. `--real-1000` times local encoding of 1,000 synthetic cards. The bench connects to the loopback host in `CL_EMBED_BENCH_HOST`, defaulting to `127.0.0.1:11439`.
- `node tests/smart-search-browser.cjs --scales` uses an isolated acceptance stand, a loopback embedding fixture, fake chat completion responses, and synthetic vectors for the large-index timings. Pass `--real-embedding` to exercise the local embedding endpoint on port 11439.

## Catalog-to-library comparison

When comparing a catalog card to the local library, the picker combines source and field-fingerprint matches with the shared profile-scoped Smart Search index. It searches available catalog description, personality, scenario and greetings as text, and uses an already active local embedding model and cached vectors if available. It does not generate library embeddings or call paid providers. The index is synchronized incrementally; first-time projection indexing can take longer and shows progress with cancellation. The top 20 indexed candidates receive a bounded content check, and possible matches remain suggestions. Cards without indexed projections and catalog entries without substantial public text can be missed; the picker reports index coverage or unavailable content and retains manual search. Similar text and image/name matches do not establish identity.

Run `node tests/smart-import-index-browser.cjs` on the isolated synthetic acceptance stand to exercise a renamed content match, missing catalog text and selection in the comparison dialog.
