import * as Core from './core-api.js';

export const portraitDataUrl = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export async function imageDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

export async function cropPortrait(blob, { aspect = 2 / 3, zoom = 1, x = 50, y = 50 } = {}) {
    const bitmap = await createImageBitmap(blob);
    try {
        const width = Math.min(bitmap.width, bitmap.height * aspect) / zoom;
        const height = width / aspect;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.min(960, Math.round(width)));
        canvas.height = Math.max(1, Math.round(canvas.width / aspect));
        canvas.getContext('2d').drawImage(bitmap, (bitmap.width - width) * x / 100, (bitmap.height - height) * y / 100,
            width, height, 0, 0, canvas.width, canvas.height);
        return await new Promise((resolve, reject) => canvas.toBlob(png => png ? resolve(png) : reject(Error('image')), 'image/png'));
    } finally { bitmap.close(); }
}

export async function cleanReference(blob) {
    if (!blob?.size || blob.size > 16_000_000) throw Error('image');
    const bitmap = await createImageBitmap(blob);
    try {
        const ratio = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
        canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const data = canvas.toDataURL('image/jpeg', 0.9);
        if (!portraitDataUrl.test(data)) throw Error('image');
        return data;
    } finally { bitmap.close(); }
}

export async function portraitRequest(endpoint, payload, signal) {
    const response = await Core.apiRequest('/plugins/cl-helper/' + endpoint, 'POST', payload, { redirect: 'error', signal });
    if (!response.ok) throw Object.assign(Error('http'), { status: response.status });
    return response.json();
}

function bridgeInterface() {
    try {
        const bridge = Core.getHostWindow()?.PerchanceBridgePortrait ?? window.PerchanceBridgePortrait;
        return bridge?.version === 1 ? bridge : null;
    } catch { return null; }
}

export function portraitProviders(scope) {
    const request = (action, data, signal) => portraitRequest('portrait-openrouter', { scope, ...data, action }, signal);
    const bridge = () => {
        const api = bridgeInterface();
        if (!api) throw Error('bridge-missing');
        return api;
    };
    return {
        openrouter: {
            models: signal => request('models', {}, signal),
            endpoints: (model, signal) => request('endpoints', { model }, signal),
            quote: (input, signal) => request('quote', input, signal),
            generate: (id, signal) => request('generate', { quote: id }, signal),
        },
        perchance: {
            available: () => !!bridgeInterface(),
            capabilities: () => bridge().capabilities(),
            connect: reference => bridge().connect({ reference }),
            generate: (input, signal, onProgress) => bridge().generate({ ...input, signal, onProgress }),
        },
    };
}

export async function resultBlob(result, signal) {
    const local = typeof result === 'string' ? result : result?.dataUrl;
    let url = local;
    if (!portraitDataUrl.test(local ?? '')) {
        // Only Bridge can return a trusted provider URL. OpenRouter returns inline raster bytes.
        const external = typeof result?.url === 'string' && new URL(result.url);
        if (!external || external.protocol !== 'https:' || external.username || external.password) throw Error('image');
        url = external.href;
    }
    const response = await fetch(url, { signal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw Error('image');
    const reader = response.body.getReader();
    const parts = [];
    let size = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > 15_000_000) throw Error('image');
            parts.push(value);
        }
    } finally { await reader.cancel().catch(() => {}); }
    const type = response.headers.get('Content-Type')?.split(';')[0];
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(type)) throw Error('image');
    const blob = new Blob(parts, { type });
    const bitmap = await createImageBitmap(blob);
    bitmap.close();
    return blob;
}
