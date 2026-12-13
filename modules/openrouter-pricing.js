// OpenRouter's public catalogue contains USD per token; no credentials or card data are sent.
export function openRouterPrice(catalog, model) {
    const entry = catalog?.data?.find(item => item?.id === model);
    const pricing = entry?.pricing;
    if (!pricing || !['prompt','completion'].every(key => typeof pricing[key] === 'string' && pricing[key].trim() !== '' && Number.isFinite(Number(pricing[key])) && Number(pricing[key]) >= 0)) return null;
    // Fixed request fees cannot be represented by the existing token-only budget.
    if (pricing.request != null && (!Number.isFinite(Number(pricing.request)) || Number(pricing.request) !== 0)) return null;
    return { input:Number(pricing.prompt) * 1e6, output:Number(pricing.completion) * 1e6 };
}

export async function fetchOpenRouterPrice(model, signal) {
    const response = await fetch('https://openrouter.ai/api/v1/models', { method:'GET', credentials:'omit', referrerPolicy:'no-referrer', signal });
    if (!response.ok) throw new Error('OpenRouter catalogue unavailable');
    return openRouterPrice(await response.json(), model);
}