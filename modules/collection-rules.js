// Smart Collections reuse the character advanced-filter evaluator. Chat-derived
// fields are deliberately excluded even if a saved preset contains them.
import { smartRule } from './library-intelligence-engine.js';
const OPERATORS = Object.freeze({
    name: ['contains', 'not_contains', 'equals', 'starts_with', 'is_empty', 'is_not_empty'],
    listingName: ['contains', 'not_contains', 'equals', 'starts_with', 'is_empty', 'is_not_empty'],
    creator: ['contains', 'not_contains', 'equals', 'starts_with', 'is_empty', 'is_not_empty'],
    tags: ['includes', 'excludes'],
    localTags: ['includes', 'excludes'],
    creatorNotes: ['contains', 'not_contains', 'is_empty', 'is_not_empty'],
    favorite: ['is_true', 'is_false'],
    providerLink: ['is_linked', 'is_not_linked', 'linked_to', 'not_linked_to'],
    dateAdded: ['before', 'after', 'in_the_last'],
    dateCreated: ['before', 'after', 'in_the_last'],
    version: ['contains', 'is_empty', 'is_not_empty'],
    tokens: ['more_than', 'less_than', 'equals'],
    textLength: ['more_than', 'less_than', 'equals'],
    intelligence: ['equals'],
    playlist: ['in', 'not_in', 'in_any', 'not_in_any'],
    nameOverride: ['has_override', 'no_override', 'set_to_card', 'set_to_listing'],
});
const NO_VALUE = new Set(['is_empty', 'is_not_empty', 'is_true', 'is_false', 'is_linked', 'is_not_linked', 'in_any', 'not_in_any', 'has_override', 'no_override', 'set_to_card', 'set_to_listing']);

/** Reject unsupported and incomplete rules rather than silently broadening a collection. */
export function validateCollectionRules(rules, mode = 'and') {
    if (!['and', 'or'].includes(mode)) throw new Error('Invalid collection rule mode');
    if (!Array.isArray(rules) || rules.length === 0) throw new Error('Add at least one rule');
    return rules.map(rule => {
        if (!rule || !Object.hasOwn(OPERATORS, rule.field) || !OPERATORS[rule.field].includes(rule.operator)) {
            throw new Error('Unsupported collection rule');
        }
        const value = rule.value == null ? '' : String(rule.value).trim();
        if (!NO_VALUE.has(rule.operator) && !value) throw new Error('Collection rule requires a value');
        if (['more_than', 'less_than'].includes(rule.operator) || (['tokens', 'textLength'].includes(rule.field) && rule.operator === 'equals')) {
            if (!Number.isFinite(Number(value)) || Number(value) < 0) throw new Error('Invalid numeric value');
        }
        if (rule.field === 'intelligence' && !smartRule(value)) throw new Error('Unsupported collection rule');
        if (rule.operator === 'in_the_last' && (!/^\d+$/.test(value) || Number(value) < 1)) throw new Error('Invalid day count');
        if (['before', 'after'].includes(rule.operator)) {
            const timestamp = Date.parse(value);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) throw new Error('Invalid date');
        }
        return { field: rule.field, operator: rule.operator, value };
    });
}

/** Evaluate loaded summaries only; the caller supplies the existing ST filter evaluator. */
export function compileCollection(rules, mode, evaluateRule) {
    const valid = validateCollectionRules(rules, mode);
    if (typeof evaluateRule !== 'function') throw new TypeError('Filter evaluator required');
    return character => mode === 'or'
        ? valid.some(rule => evaluateRule(character, rule))
        : valid.every(rule => evaluateRule(character, rule));
}

/** Count all matches while keeping a bounded preview and leaving source cards untouched. */
export function previewCollection(characters, predicate, limit = 12) {
    if (!Array.isArray(characters) || typeof predicate !== 'function') throw new TypeError('Characters and predicate required');
    if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('Invalid preview limit');
    let count = 0;
    const preview = [];
    for (const character of characters) {
        if (!predicate(character)) continue;
        count++;
        if (preview.length < limit) preview.push(character);
    }
    return { count, preview };
}
