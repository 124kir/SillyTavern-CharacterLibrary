# Smart Recommendations

Open **My Library → Overview & recommendations**. Choose a shelf to see cards from your library. Each result explains which preference, shared theme, available activity, or variety signal was used. **Similar** uses a result as the example for the next shelf. The card's **Find similar** action uses the same index in the main gallery.

Open **Recommendation preferences** to enter topics such as a genre, setting, character trait or relationship. Use the same panel to exclude genres and tags, select examples from favorites, choose whether to consider favorites and playlists, and adjust how much novelty to show. The profile can be disabled or reset. Under **Recommendation feedback**, use Like, Not interested, More like this, Less like this, or Hide recommendation. Feedback changes recommendations. Cleanup decisions are independent.

The personalized shelf combines explicit topics and exclusions, positive and negative feedback, and optional favorites or playlist entries. A bounded set of examples is compared with the shared cached vectors. With partial coverage, BM25 and tags supply additional evidence. Without usage metadata, the Untried and Long forgotten shelves explain why they are unavailable. A verified activity date is useful for recency. Unknown activity stays unknown. The library does not use conversation contents or use message counts as a measure of satisfaction.

Without Ollama, the recommendations still work. Fresh card projections are indexed locally for text retrieval and cached vectors can still inform ranking. If cl-helper is unavailable, the feature uses the catalog fields already available to the gallery. Opening recommendations never starts new model inference. With no preferences, the default shelf offers varied examples. Near-identical vector matches and repeated titles are limited, but the result can still contain related characters.

Preferences and feedback are stored in the browser for the active SillyTavern profile. Read the [privacy and storage guide](LIBRARY_INTELLIGENCE.md) and [Smart Search setup](SMART_SEARCH.md) for indexing details.
