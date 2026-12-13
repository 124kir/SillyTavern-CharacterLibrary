
const STOP_WORDS = new Set((
    'a an and are as at be by for from has have how i in is it of on or that the their them these they this to was were what who will with would you your ' +
    'а без бы был была были быть в вам вас во вот все вы где для до его ее если есть еще же за и из или им их к как ко кто ли мне мы на над не него нет но о об он она они от по под при про с со так там те то того тоже тут ты у уже чем что чтобы это я ' +
    'character characters card cards roleplay персонаж персонажа персонажи карточка карточки'
).split(' '));
const FIELD_WEIGHTS = [4, 5, 3, 2, 1];
const PAUSE = () => new Promise(resolve => setTimeout(resolve, 0));

export function normalize(value) {
    return String(value ?? '').normalize('NFKC').toLowerCase().replaceAll('ё', 'е').trim().replace(/\s+/gu, ' ');
}

export function terms(text, limit = 96) {
    const result = new Set();
    for (const [term] of normalize(text).matchAll(/[\p{L}\p{N}]{2,}/gu)) {
        if (STOP_WORDS.has(term)) continue;
        result.add(term);
        if (result.size >= limit) break;
    }
    return result;
}

function indexCard(card) {
    const words = new Map();
    [card.name, card.tags.join(' '), card.creator, card.tagline, card.description].forEach((value, field) => {
        for (const word of terms(value)) words.set(word, Math.max(words.get(word) || 0, FIELD_WEIGHTS[field]));
    });
    const tags = new Set(card.tags.map(normalize).filter(Boolean));
    const creator = normalize(card.creator);
    return { card, words, tags, creator, group: [...tags].sort().slice(0, 2).join('|') };
}

/** Reuse tokenization across runs, updating only when a card's allowed text changes. */
export function createRecommendationIndex() {
    const cache = new Map();
    return async function build(cards, signal) {
        const rows = [];
        const frequencies = new Map();
        const byId = new Map();
        for (let start = 0; start < cards.length; start += 300) {
            signal?.throwIfAborted();
            for (let i = start; i < Math.min(start + 300, cards.length); i++) {
                const card = cards[i];
                if (!card.id || byId.has(card.id)) continue;
                const key = JSON.stringify([card.name, card.tags, card.creator, card.tagline, card.description]);
                let indexed = cache.get(card.id);
                if (indexed?.key !== key) {
                    indexed = { key, ...indexCard(card) };
                    cache.set(card.id, indexed);
                }
                const row = { ...indexed, card };
                rows.push(row);
                byId.set(card.id, row);
                for (const word of row.words.keys()) frequencies.set(word, (frequencies.get(word) || 0) + 1);
            }
            if (start + 300 < cards.length) await PAUSE();
        }
        for (const id of cache.keys()) if (!byId.has(id)) cache.delete(id);
        return { rows, frequencies, byId };
    };
}

export function randomSample(items, count, random = Math.random) {
    if (count >= items.length) return [...items];
    const shuffled = [...items];
    for (let i = 0; i < count; i++) {
        const j = i + Math.floor(random() * (shuffled.length - i));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled.slice(0, count);
}

function diversityOrder(rows, size, diversity) {
    if (!diversity) return rows.slice(0, size);
    const usedAuthors = new Map();
    const usedGroups = new Map();
    const results = [];
    const window = rows.slice(0, 24);
    let next = window.length;
    while (window.length && results.length < size) {
        let best = 0;
        let bestScore = -Infinity;
        for (const [i, row] of window.entries()) {
            const repeats = (usedAuthors.get(row.creator) || 0) + (usedGroups.get(row.group) || 0);
            const adjusted = row.score / (1 + diversity * repeats);
            if (adjusted > bestScore) {
                best = i;
                bestScore = adjusted;
            }
        }
        const [row] = window.splice(best, 1);
        results.push(row);
        if (row.creator) usedAuthors.set(row.creator, (usedAuthors.get(row.creator) || 0) + 1);
        if (row.group) usedGroups.set(row.group, (usedGroups.get(row.group) || 0) + 1);
        if (next < rows.length) window.push(rows[next++]);
    }
    return results;
}

function weightsFor(index, query) {
    return [...terms(query, 48)].map(word => [word, Math.log1p(index.rows.length / (1 + (index.frequencies.get(word) || 0)))]);
}

function scoreWords(row, weights) {
    let score = 0;
    const matched = [];
    for (const [word, weight] of weights) {
        if (!row.words.has(word)) continue;
        matched.push(word);
        score += row.words.get(word) * weight;
    }
    return { score, matched };
}

export async function sampleForQuery(index, query, size, mode, { exploration = 25, random = Math.random, signal } = {}) {
    if (mode === 'random') return randomSample(index.rows.map(row => row.card), size, random);
    const weights = weightsFor(index, query);
    const ranked = [];
    const remaining = [];
    for (let i = 0; i < index.rows.length; i++) {
        if (i % 500 === 0) {
            signal?.throwIfAborted();
            if (i) await PAUSE();
        }
        const row = index.rows[i];
        const { score } = scoreWords(row, weights);
        if (score > 0) ranked.push({ ...row, score });
        else remaining.push(row);
    }
    ranked.sort((a, b) => b.score - a.score);
    const reserved = mode === 'hybrid' ? Math.round(size * exploration / 100) : 0;
    const picked = diversityOrder(ranked, size - reserved, 0.18);
    const selected = new Set(picked.map(row => row.card.id));
    const extras = randomSample([...remaining, ...ranked.filter(row => !selected.has(row.card.id))], size - picked.length, random);
    signal?.throwIfAborted();
    return [...picked, ...extras].map(row => row.card);
}

function preferenceSignals(index, profile) {
    const latest = new Map(profile.feedback.map(event => [event.id, event.kind]));
    const excluded = new Set(profile.excludedCards);
    const feedbackTags = new Map();
    for (const [id, kind] of latest) {
        if (kind === 'hide') excluded.add(id);
        else for (const tag of index.byId.get(id)?.tags || []) {
            feedbackTags.set(tag, (feedbackTags.get(tag) || 0) + (kind === 'more' ? 1 : -1));
        }
    }
    return { excluded, feedbackTags };
}

function describeScore(row, weights, tags, creators, feedbackTags) {
    const { score: textScore, matched } = scoreWords(row, weights);
    let score = textScore;
    const reasons = [];
    if (matched.length) reasons.push('Matching terms: ' + matched.slice(0, 4).join(', '));
    const shared = [...tags].filter(tag => row.tags.has(tag));
    if (shared.length) {
        score += Math.min(shared.length, 4) * 6;
        reasons.push('Matching tags: ' + shared.slice(0, 3).join(', '));
    }
    if (row.creator && creators.has(row.creator)) {
        score += 4;
        reasons.push('Matching author: ' + row.card.creator);
    }
    const feedback = [...row.tags].reduce((sum, tag) => sum + (feedbackTags.get(tag) || 0), 0);
    if (feedback > 0) {
        score += Math.min(3, feedback);
        reasons.push('Tags overlap with cards marked More like this');
    } else if (feedback < 0) {
        score -= Math.min(3, -feedback);
    }
    return { ...row, score, reasons };
}

export async function discover(index, profile, { query = '', tags = [], authors = [], size = 6, random = Math.random, signal } = {}) {
    const preferred = new Set(profile.tags.map(normalize));
    const creators = new Set(profile.authors.map(normalize));
    const excludedTags = new Set(profile.excludedTags.map(normalize));
    const { excluded, feedbackTags } = preferenceSignals(index, profile);
    const isEligible = row => !excluded.has(row.card.id) && ![...row.tags].some(tag => excludedTags.has(tag));
    const anchors = profile.anchors.map(id => index.byId.get(id)).filter(row => row && isEligible(row)).slice(0, 8);
    const primary = anchors[0] || (profile.useFavorites && index.rows.find(row => row.card.favorite && isEligible(row))) || null;
    const seedIds = new Set(anchors.map(row => row.card.id));
    for (const row of anchors) {
        for (const tag of row.tags) preferred.add(tag);
        if (row.creator) creators.add(row.creator);
    }
    if (profile.useFavorites) {
        for (const row of index.rows) {
            if (!row.card.favorite || !isEligible(row)) continue;
            for (const tag of row.tags) preferred.add(tag);
            if (row.creator) creators.add(row.creator);
        }
    }

    const weights = weightsFor(index, query);
    const anchorWeights = primary ? weightsFor(index, primary.card.name + ' ' + primary.card.tagline) : [];
    const anchorCreators = new Set(primary?.creator ? [primary.creator] : []);
    const requiredTags = tags.map(normalize);
    for (const tag of requiredTags) preferred.add(tag);
    const requiredAuthors = new Set(authors.map(normalize));
    for (const author of requiredAuthors) creators.add(author);
    const searching = Boolean(query || tags.length || authors.length);
    const matches = [];
    const because = [];
    const candidates = [];
    const noSignals = new Map();
    for (let i = 0; i < index.rows.length; i++) {
        if (i % 500 === 0) {
            signal?.throwIfAborted();
            if (i) await PAUSE();
        }
        const row = index.rows[i];
        if (!isEligible(row) || seedIds.has(row.card.id) && !searching) continue;
        if (!requiredTags.every(tag => row.tags.has(tag)) || requiredAuthors.size && !requiredAuthors.has(row.creator)) continue;
        if (searching && query && !scoreWords(row, weights).score) continue;
        const scored = describeScore(row, weights, preferred, creators, feedbackTags);
        candidates.push(scored);
        if (scored.score > 0 || searching) matches.push(scored);
        if (primary && !searching && row.card.id !== primary.card.id) {
            const similar = describeScore(row, anchorWeights, primary.tags, anchorCreators, noSignals);
            if (similar.score > 0) because.push(similar);
        }
    }
    const rank = (rows, limit = size) => diversityOrder(rows.sort((a, b) => b.score - a.score), limit, profile.diversity);
    if (searching) return { search: rank(matches) };
    // Leave room for the preferences shelf when an example matches the same cards.
    const overlap = matches.filter(row => row.reasons.some(reason => reason.startsWith('Matching '))).length;
    const related = rank(because, overlap > 1 ? Math.min(size, Math.ceil(overlap / 2)) : size);
    const shown = new Set(related.map(row => row.card.id));
    const recommended = rank(matches.filter(row => !shown.has(row.card.id)));
    recommended.forEach(row => shown.add(row.card.id));
    const gems = rank(matches.filter(row => !shown.has(row.card.id) && !row.card.favorite));
    gems.forEach(row => shown.add(row.card.id));
    const different = candidates.filter(row => !shown.has(row.card.id) && row.reasons.length === 0);
    for (const row of different) {
        row.score = 1 / (1 + Math.max(0, -row.score) * 0.25);
        row.reasons = [preferred.size || creators.size || feedbackTags.size
            ? 'Outside your strongest matching themes' : 'Explore a card from your library'];
    }
    signal?.throwIfAborted();
    return { recommended, related, anchor: primary?.card, gems, different: diversityOrder(randomSample(different, Math.min(100, different.length), random), size, profile.diversity) };
}
