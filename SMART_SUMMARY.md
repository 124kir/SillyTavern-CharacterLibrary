# Smart Summary

The output limit defaults to 8192 tokens and accepts 256–32768. The selected limit applies to the estimate and the request, including a separately approved translation if the first response contains only English. A batch retains its reviewed settings when resumed.

In character details, expand **AI Summary** and choose **Generate summary**. Use **Bulk Smart Summary** for a reviewed batch. The review shows the model connection, recipient, bounded source fields, and available estimated cost before sending. A generation asks for the English summary and its Russian translation in a single request.

English is the canonical stored passport and the language used for indexing. The interface displays its Russian counterpart when set to Russian. An older passport with no translation continues displaying its stored text. If you edit the English fields manually, provide an updated Russian counterpart in the bilingual JSON editor or the stale translation is dropped. Changes in source fields mark the passport stale. Saved passports are separate from the PNG and available to the same SillyTavern profile on other browsers.

The parser accepts a valid JSON object with optional surrounding prose or a code fence. Truncated and invalid responses produce a single actionable error without replacing an existing passport. An unconfirmed request can still incur a provider charge. Re-generation requires a new reviewed action.

Bulk runs reserve requests, estimated input and maximum output before dispatch. Interrupted work and uncertain requests are recorded durably in the active browser profile. A charge above the reservation can block new requests while existing requests finish. A browser-local budget cannot guarantee the provider's final invoice or cap another browser's activity. See [the queue and recovery guide](LIBRARY_CLEANUP.md#bulk-smart-summary-budget-and-recovery).

For bulk generation, OpenRouter model token prices are loaded from its public model catalogue without a key or card data. The user still sets a budget and confirms the request. If pricing is unavailable, dynamic, or includes a fixed request charge, enter prices manually; token-only estimates do not account for fixed charges. Existing paused queues retain their saved prices. Catalogue prices are estimates and provider charges may differ.

Choose 'Только без саммари' to scan the library and queue only cards without any saved summary. The confirmation shows the number found; existing summaries, including stale ones, are not regenerated in this mode. Cards gaining a summary before their turn are skipped.
