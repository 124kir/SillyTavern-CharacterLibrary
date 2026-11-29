export function retryDelay(header, now) {
    if (typeof header !== 'string' || !header.trim()) return null;
    const value = header.trim();
    if (/^\d+$/.test(value)) {
        const delay = Number(value) * 1000;
        return Number.isSafeInteger(delay) ? delay : null;
    }
    // Retry-After uses an HTTP-date, which always contains a weekday and time.
    if (!value.includes(':')) return null;
    const time = Date.parse(value);
    return Number.isFinite(time) ? Math.max(0, time - now) : null;
}
