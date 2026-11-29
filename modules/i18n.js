import en from './locales/en.js';
import ru from './locales/ru.js';

const catalogs = { en, ru };
const languageKey = 'character-library/language/v1/';
const formControlAttributes = ['title', 'aria-label', 'placeholder', 'alt', 'data-tooltip', 'label'];
const textAttribute = 'data-cl-i18n';
const inlineTextAttribute = 'data-cl-i18n-text';
const markers = [textAttribute, inlineTextAttribute, ...formControlAttributes.map(attribute => textAttribute + '-' + attribute)];
const selector = markers.map(attribute => '[' + attribute + ']').join(',');
const parameters = new WeakMap();
const inlineBindings = new WeakMap();
const numberFormats = new Map();
const pluralRules = new Map();
let locale = 'en';

export function normalizeLanguage(choice) {
    return typeof choice === 'string' && Object.hasOwn(catalogs, choice) ? choice : 'auto';
}

export function resolveLanguage(choice, hostLanguage) {
    const explicit = normalizeLanguage(choice);
    if (explicit !== 'auto') return explicit;
    const base = String(hostLanguage || '').toLowerCase().split(/[-_]/)[0];
    return Object.hasOwn(catalogs, base) ? base : 'en';
}

export function createLanguagePreference(profile, storage) {
    if (typeof profile?.handle !== 'string' || !profile.handle.trim()) {
        throw new Error('The SillyTavern profile could not be identified.');
    }
    const key = languageKey + encodeURIComponent(JSON.stringify([profile.handle, profile.created ?? null]));
    return {
        key,
        read: () => normalizeLanguage(storage.getItem(key)),
        write: choice => storage.setItem(key, normalizeLanguage(choice)),
    };
}

export function hostLanguage(storage, browserLanguage) {
    // The host i18n module reads this override before the browser language.
    try { return storage.getItem('language') || browserLanguage; }
    catch { return browserLanguage; }
}

export function number(value, language = locale) {
    if (!numberFormats.has(language)) numberFormats.set(language, new Intl.NumberFormat(language));
    return numberFormats.get(language).format(value);
}

function pattern(entry, count, language) {
    if (typeof entry === 'string') return entry;
    if (!entry) return undefined;
    if (!pluralRules.has(language)) pluralRules.set(language, new Intl.PluralRules(language));
    return entry[pluralRules.get(language).select(count)] ?? entry.other;
}

export function translate(language, key, values = {}) {
    const supported = Object.hasOwn(catalogs, language) ? language : 'en';
    const catalog = catalogs[supported];
    const localized = Object.hasOwn(catalog, key) ? pattern(catalog[key], values.count, supported) : undefined;
    const fallback = Object.hasOwn(en, key) ? pattern(en[key], values.count, 'en') : undefined;
    const message = localized ?? fallback ?? key;
    return message.replace(/\{([a-zA-Z0-9_]+)\}/g, (placeholder, name) => {
        if (!Object.hasOwn(values, name)) return placeholder;
        const value = values[name];
        return typeof value === 'number' ? number(value, supported) : String(value ?? '');
    });
}

export const t = (key, values) => translate(locale, key, values);

function escapeMarkup(value) {
    return value.replace(/[&<>"']/g, character => ({
        '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
    })[character]);
}

// Interpolations retain their caller's escaping. Only the new dictionary text
// is added here, and it must always be escaped before insertion into markup.
export function markupText(key, interpolations) {
    return escapeMarkup(t(key)).replace(/\{p(\d+)\}/g,
        (_, index) => String(interpolations[index]));
}

export function setHostLocale(choice, currentHostLanguage, roots) {
    locale = resolveLanguage(choice, currentHostLanguage);
    for (const root of roots) localize(root);
}

export function localizeExtensionRoot(root) {
    localize(root);
}

function apply(element) {
    let changed = false;
    for (const marker of markers) {
        const key = element.getAttribute(marker);
        if (key === null) continue;
        if (marker === inlineTextAttribute) {
            for (const node of element.childNodes) {
                if (node.nodeType !== 3) continue;
                let binding = inlineBindings.get(node);
                if (!binding) {
                    const original = node.data.trim().replace(/\s+/g, ' ');
                    const messageKey = key.split(' ').find(candidate => en[candidate] === original);
                    if (!messageKey) continue;
                    if (element.tagName === 'OPTION' && !element.hasAttribute('value')) element.value = element.text;
                    binding = { key:messageKey, before:node.data.match(/^\s*/)[0], after:node.data.match(/\s*$/)[0] };
                    inlineBindings.set(node, binding);
                }
                const value = binding.before + t(binding.key) + binding.after;
                if (node.data !== value) {
                    node.data = value;
                    changed = true;
                }
            }
        } else if (!Object.hasOwn(en, key)) {
            continue;
        } else if (marker === textAttribute) {
            const value = t(key, parameters.get(element));
            // Some original option elements rely on their English text as the value.
            if (element.tagName === 'OPTION' && !element.hasAttribute('value')) element.value = element.text;
            if (element.textContent !== value) {
                element.textContent = value;
                changed = true;
            }
        } else {
            const attribute = marker.slice(textAttribute.length + 1);
            const value = t(key);
            if (element.getAttribute(attribute) !== value) element.setAttribute(attribute, value);
        }
    }
    return changed;
}

function localize(root, selects) {
    const update = element => {
        if (apply(element) && (element.tagName === 'OPTION' || element.tagName === 'OPTGROUP')) {
            const select = element.closest('select');
            if (select?._customSelect) selects?.add(select);
        }
    };
    if (root.matches?.(selector)) update(root);
    root.querySelectorAll?.(selector).forEach(update);
}

export function bindText(element, key, values) {
    parameters.set(element, values);
    element.setAttribute(textAttribute, key);
    apply(element);
    return element;
}

export function clearTextBinding(element) {
    parameters.delete(element);
    element.removeAttribute(textAttribute);
}

export function option(key, value) {
    const entry = document.createElement('option');
    entry.value = value;
    return bindText(entry, key);
}

export function setLocale(document, choice, currentHostLanguage) {
    const next = resolveLanguage(choice, currentHostLanguage);
    locale = next;
    document.documentElement.lang = locale;
    document.documentElement.style.setProperty('--cl-label-no-tags', JSON.stringify(t('ui.no-tags-11beef6d')));
    document.documentElement.style.setProperty('--cl-label-no-tags-edit', JSON.stringify(t('ui.no-tags-yet-type-above-to-c8bc8070')));
    document.documentElement.style.setProperty('--cl-label-current', JSON.stringify(t('ui.current-6250986c')));
    document.documentElement.style.setProperty('--cl-label-author-prefix', JSON.stringify(t('ui.by-44c38dfe')));
    document.documentElement.style.setProperty('--cl-label-expand', JSON.stringify(t('ui.expand-7ef05774')));
    localize(document);
    document.dispatchEvent(new Event('cl:languagechange'));
}

export function observeLocalization(document) {
    const observer = new MutationObserver(records => {
        const selects = new Set();
        for (const record of records) {
            for (const node of record.addedNodes) {
                if (node.nodeType === 1) localize(node, selects);
            }
        }
        selects.forEach(select => select._customSelect.refresh());
    });
    observer.observe(document.body, { childList:true, subtree:true });
    return observer;
}
