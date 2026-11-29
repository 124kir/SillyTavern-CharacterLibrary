/** Read only the host's public tag list and avatar-to-tag mapping. */
export function evaluateLocalTag(context, character, rule) {
    if (!context || !Array.isArray(context.tags) || !context.tagMap || typeof context.tagMap !== 'object' || !character?.avatar) return false;
    const assigned = context.tagMap[character.avatar];
    if (assigned !== undefined && !Array.isArray(assigned)) return false;
    const ids = new Set(assigned || []);
    const target = String(rule.value || '').toLowerCase();
    const found = context.tags.some(tag => ids.has(tag.id) && typeof tag.name === 'string' && tag.name.toLowerCase() === target);
    return rule.operator === 'includes' ? found : rule.operator === 'excludes' ? !found : false;
}
