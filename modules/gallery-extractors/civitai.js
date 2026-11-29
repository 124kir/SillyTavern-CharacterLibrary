// Civitai public image API for an explicit post or image URL.
import { registerExtractor } from './extractor-registry.js';

async function extractImages(url, { signal } = {}) {
    const match = /^https:\/\/civitai\.com\/(posts|images)\/(\d+)(?:[/?#]|$)/i.exec(url);
    if (!match) return { images: [], error: 'Unsupported Civitai URL' };
    if (signal?.aborted) return { images: [], aborted: true };

    const endpoint = new URL('https://civitai.com/api/v1/images');
    endpoint.searchParams.set(match[1].toLowerCase() === 'posts' ? 'postId' : 'imageId', match[2]);
    endpoint.searchParams.set('limit', '200');
    try {
        const response = await fetch(endpoint, { signal, credentials: 'omit', redirect: 'error' });
        if (!response.ok) return { images: [], error: 'Civitai HTTP ' + response.status };
        const { items } = await response.json();
        const images = (Array.isArray(items) ? items.slice(0, 200) : []).flatMap(item => {
            if (!item || typeof item.url !== 'string') return [];
            let image;
            try { image = new URL(item.url); } catch { return []; }
            if (image.origin !== 'https://image.civitai.com' || image.username || image.password) return [];
            return [{ url: image.href, filename: 'civitai_' + String(item.id ?? image.pathname.split('/').pop()).replace(/[^a-zA-Z0-9_.-]/g, '_') + '.jpeg' }];
        });
        return images.length ? { images } : { images, error: 'No public images found' };
    } catch (error) {
        if (signal?.aborted || error?.name === 'AbortError') return { images: [], aborted: true };
        return { images: [], error: 'Civitai public API request failed' };
    }
}

registerExtractor({
    id: 'civitai',
    name: 'Civitai',
    patterns: [/https:\/\/civitai\.com\/(?:posts|images)\/\d+/i],
    extractImages,
    requestDelay: 300,
});
