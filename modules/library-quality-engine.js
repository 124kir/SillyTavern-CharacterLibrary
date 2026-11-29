/** Pure local card checks. Missing input is unknown, never silently empty. */
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string';
const field = (card, key) => { const top = card?.[key], nested = isObject(card?.data) ? card.data[key] : undefined; return top === '' && typeof nested === 'string' ? nested : (top ?? nested); };
const present = value => isText(value) && value.trim().length > 0;

export function inspectCard(card, { image = 'unknown', links = [], linkProblems = [], metadataIssue = null } = {}) {
    const findings = [];
    const add = (code, severity, target, reason, evidence) => findings.push({ code, severity, target, reason, evidence });
    if (!isObject(card)) {
        add('card-unavailable', 'unavailable', 'card', 'Card data could not be read.', null);
        if (metadataIssue === 'invalid-metadata') add('invalid-card-metadata', 'error', 'card', 'Card metadata is invalid or cannot be decoded.', metadataIssue);
        if (metadataIssue === 'invalid-image' && image === 'present') add('invalid-image', 'error', 'image', 'The local PNG has an invalid structure.', metadataIssue);
        if (image === 'missing') add('missing-image', 'warning', 'image', 'The local image could not be found.', null);
        return findings;
    }
    if (card.spec != null && !['chara_card_v1', 'chara_card_v2', 'chara_card_v3'].includes(card.spec)) {
        add('unsupported-card-format', 'unavailable', 'card', 'This card format is not supported for field checks.', card.spec);
        return findings;
    }
    const expectsData = ['chara_card_v2', 'chara_card_v3'].includes(card.spec);
    if ((card.data !== undefined && !isObject(card.data)) || (expectsData && !isObject(card.data))) {
        add('invalid-data', 'error', 'card', 'Card data is missing or is not an object.', card.data ?? null);
        add('fields-unavailable', 'unavailable', 'card', 'Card fields cannot be checked reliably.', null);
        if (image === 'missing') add('missing-image', 'warning', 'image', 'The local image could not be found.', card.avatar ?? null);
        else if (image !== 'present') add('image-unknown', 'unavailable', 'image', 'The local image could not be checked.', card.avatar ?? null);
        return findings;
    }
    if (isObject(card.data) && card.data.extensions !== undefined && !isObject(card.data.extensions)) {
        add('invalid-extensions', 'error', 'card', 'Card extensions metadata is not an object.', card.data.extensions);
    }
    if (isObject(card.data?.extensions)) for (const key of ['gallery_id', 'version_uid']) {
        const id = card.data.extensions[key];
        if (id != null && typeof id !== 'string') add('invalid-identifier:' + key, 'error', 'card', `The ${key} identifier is not text.`, id);
    }
    for (const problem of linkProblems) add(problem.code, problem.severity, 'source', problem.reason, problem.evidence);
    for (const [key, severity] of [['name', 'warning'], ['description', 'recommendation']]) {
        const value = field(card, key);
        if (value != null && !isText(value)) add(`invalid-${key}`, 'error', key, `The ${key} field is not text.`, value);
        else if (!present(value)) add(`missing-${key}`, severity, key, key === 'name' ? 'The character name is empty.' : 'The description is empty; this may be intentional.', value ?? null);
    }
    const greeting = field(card, 'first_mes');
    const alternatives = field(card, 'alternate_greetings');
    if (greeting != null && !isText(greeting)) add('invalid-first-mes', 'error', 'first_mes', 'The first message is not text.', greeting);
    else if (!present(greeting) && !(Array.isArray(alternatives) && alternatives.some(present))) {
        add('missing-greeting', 'warning', 'first_mes', 'No first message or non-empty alternate greeting was found.', [greeting ?? null, alternatives ?? null]);
    }
    if (alternatives != null && (!Array.isArray(alternatives) || alternatives.some(v => !isText(v)))) {
        add('invalid-greetings', 'error', 'alternate_greetings', 'Alternate greetings must be a list of text values.', alternatives);
    }
    const tags = field(card, 'tags');
    if (tags != null && !Array.isArray(tags)) add('invalid-tags', 'warning', 'tags', 'Tags are not stored as a list.', tags);
    else if (Array.isArray(tags)) {
        if (tags.some(t => !isText(t) || !t.trim())) add('invalid-tag', 'warning', 'tags', 'A tag is empty or is not text.', tags);
        const normalized = tags.filter(isText).map(t => t.trim().toLocaleLowerCase()).filter(Boolean);
        if (new Set(normalized).size !== normalized.length) add('duplicate-tags', 'warning', 'tags', 'Some tags repeat after ignoring case and surrounding spaces.', tags);
        if (tags.some(t => isText(t) && t !== t.trim())) add('tag-whitespace', 'recommendation', 'tags', 'A tag has surrounding whitespace.', tags);
    }
    if (image === 'missing') add('missing-image', 'warning', 'image', 'The local image could not be found.', card.avatar ?? null);
    else if (image !== 'present') add('image-unknown', 'unavailable', 'image', 'The local image could not be checked.', card.avatar ?? null);
    if (!Array.isArray(links)) add('links-unknown', 'unavailable', 'source', 'Source links could not be inspected.', null);
    else for (const link of links) {
        if (!isObject(link)) add('invalid-link', 'warning', 'source', 'A source link has invalid metadata.', link);
        else if (link.id != null && (typeof link.id !== 'string' && typeof link.id !== 'number' || !String(link.id).trim())) {
            add('invalid-link-id:' + (link.providerId || 'unknown'), 'warning', 'source', 'A source identifier is empty or invalid.', link.id);
        }
    }
    return findings;
}

/** Bounded parallel reads; callers control access and cancellation. */
export async function scanCards(items, { load, inspect = inspectCard, summarize = () => null, signal, onProgress = () => {}, concurrency = 4, yieldEvery = 25 } = {}) {
    if (typeof load !== 'function') throw new TypeError('load must be a function');
    const results = new Array(items.length);
    let cursor = 0, completed = 0;
    async function worker() {
        while (!signal?.aborted) {
            const index = cursor++;
            if (index >= items.length) return;
            try {
                const loaded = await load(items[index], signal);
                if (signal?.aborted) return;
                results[index] = { item: items[index], findings: await inspect(loaded.card, loaded.checks), summary: await summarize(loaded.card, loaded.checks) };
            } catch (error) {
                if (signal?.aborted) return;
                results[index] = { item: items[index], findings: await inspect(null), summary: await summarize(null) };
            }
            completed++;
            onProgress(completed, items.length);
            if (completed % yieldEvery === 0) await new Promise(resolve => setTimeout(resolve, 0));
        }
    }
    await Promise.all(Array.from({ length: Math.min(items.length, Math.max(1, concurrency | 0)) }, worker));
    return { results: results.filter(Boolean), completed, cancelled: !!signal?.aborted };
}
