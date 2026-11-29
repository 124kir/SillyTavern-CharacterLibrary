const assert = require('node:assert/strict');
const { test } = require('node:test');
const { fixture } = require('./harness.cjs');

const load = () => fixture().load('modules/i18n.js');

test('interface locale resolves Auto, explicit choices and unknown locales', async () => {
    const { resolveLanguage, translate, hostLanguage } = await load();
    assert.equal(resolveLanguage('auto', 'ru-RU'), 'ru');
    assert.equal(resolveLanguage('auto', 'zh-CN'), 'en');
    assert.equal(resolveLanguage('invalid', 'ru'), 'ru');
    assert.equal(resolveLanguage('en', 'ru'), 'en');
    assert.equal(resolveLanguage('ru', 'en'), 'ru');
    assert.equal(translate('uk', 'settings.language'), 'Interface language');
    assert.equal(hostLanguage({getItem: () => 'ru'}, 'en-US'), 'ru');
    assert.equal(hostLanguage({getItem: () => { throw Error('unavailable'); }}, 'en-US'), 'en-US');
});

test('choice persists only for the matching SillyTavern profile and account creation time', async () => {
    const { createLanguagePreference } = await load();
    const values = new Map([['language', 'en-US']]);
    const storage = { getItem:key => values.get(key), setItem:(key, value) => values.set(key, value) };
    const a = { handle:'fixture-a', created:1 }, b = { handle:'fixture-b', created:2 };
    const first = createLanguagePreference(a, storage);
    assert.equal(first.read(), 'auto');
    first.write('ru');
    assert.equal(createLanguagePreference(a, storage).read(), 'ru');
    assert.equal(createLanguagePreference(b, storage).read(), 'auto');
    assert.equal(createLanguagePreference({ ...a, created:3 }, storage).read(), 'auto');
    assert.equal(values.get('language'), 'en-US');
    assert.throws(() => createLanguagePreference({}, storage));
});

test('catalogs agree on keys, variables and supported plural forms', async () => {
    const f = fixture();
    const { default:en } = await f.load('modules/locales/en.js');
    const { default:ru } = await f.load('modules/locales/ru.js');
    assert.deepEqual(Object.keys(en).sort(), Object.keys(ru).sort());
    const placeholders = value => [...new Set([...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]))].sort();
    for (const [key, english] of Object.entries(en)) {
        assert.equal(typeof english, typeof ru[key], key);
        const keys = value => Object.keys(value).sort();
        const pattern = typeof english === 'string' ? english : english.other;
        assert.ok(pattern?.trim(), key);
        if (typeof english !== 'string') {
            assert.deepEqual(keys(english), new Intl.PluralRules('en').resolvedOptions().pluralCategories.sort(), key);
            assert.deepEqual(keys(ru[key]), new Intl.PluralRules('ru').resolvedOptions().pluralCategories.sort(), key);
        }
        for (const value of [english, ru[key]].flatMap(entry => typeof entry === 'string' ? [entry] : Object.values(entry))) {
            assert.ok(value.trim() || key === 'ui.the-article' && value === '', key);
            assert.deepEqual(placeholders(value), placeholders(pattern), key);
        }
    }
});

test('pluralization follows Russian grammar and interpolation leaves provided text intact', async () => {
    const { translate } = await load();
    for (const [count, expected] of [[1,'1 карточка'], [2,'2 карточки'], [5,'5 карточек'], [11,'11 карточек'], [21,'21 карточка'], [24,'24 карточки']]) {
        assert.ok(translate('ru', 'duplicate.scan.complete', { count, insufficient:0 }).includes(expected));
    }
    const original = '<img src=x> {count} & Имя';
    assert.equal(translate('ru', 'duplicate.scan.stopped', { reason:original }), 'Сканирование остановлено · ' + original);
});

test('a missing Russian key falls back to its English message', async () => {
    const f = fixture();
    const { default:ru } = await f.load('modules/locales/ru.js');
    delete ru['settings.language'];
    const { translate } = await f.load('modules/i18n.js');
    assert.equal(translate('ru', 'settings.language'), 'Interface language');
    assert.equal(translate('ru', 'missing.test.key'), 'missing.test.key');
});


test('markup messages preserve the escaping contract of their existing interpolations', async () => {
    const { markupText, setHostLocale, translate } = await load();
    const original = '&lt;img src=x&gt; &amp; Fixture';
    const key = 'ui.search-failed-d5060a8a';
    assert.equal(markupText(key, [original]), 'Search failed: ' + original);
    setHostLocale('ru', 'en', []);
    assert.equal(markupText(key, [original]), 'Ошибка поиска: ' + original);
    assert.equal(translate('ru', 'ui.the-article'), '');
});
