const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { TextEncoder, TextDecoder } = require('node:util');
const { fixture } = require('./harness.cjs');
const load = () => fixture({ globals: { crypto:webcrypto, TextEncoder, TextDecoder } }).load('modules/smart-summary-core.js');

test('projection excludes private and irrelevant fields and hashing reflects only projected fields', async () => {
    const m = await load();
    const card = { data:{ name:'A', description:'A detective', tags:['mystery'], extensions:{ secret:'exclude' } }, chat:'exclude', avatar:'one.png' };
    const first = await m.contentHash(card);
    assert.equal(JSON.stringify(m.projectCard(card)).includes('exclude'), false);
    assert.equal(await m.contentHash({ ...card, avatar:'two.png', chat:'changed' }), first);
    assert.notEqual(await m.contentHash({ data:{ ...card.data, description:'Changed' } }), first);
});

test('long synthetic card is bounded and explicitly marked while short card is preserved', async () => {
    const m = await load();
    const short = m.budgetCard({ name:'Ирина', description:'Следователь' }, 1000);
    assert.equal(short.truncated, false);
    assert.equal(short.card.description, 'Следователь');
    const long = m.budgetCard({ name:'Ирина', description:'Описание '.repeat(10000), scenario:'Завязка', alternate_greetings:['Привет', 'Здравствуйте'] }, 600);
    assert.equal(long.truncated, true);
    assert.ok(long.estimatedTokens <= 600);
    assert.equal(long.card.scenario, 'Завязка');
    assert.equal(long.card.alternate_greetings.length, 2);
    const escaped = m.budgetCard({ description:'"\\\n'.repeat(10000) }, 256);
    assert.ok(escaped.estimatedTokens <= 256);
});

test('validates structured answers and rejects invalid output', async () => {
    const m = await load();
    const good = { summary:'A detective solves a mystery.', concept:'Detective', plot:'', user_role:'', setting:'', relationship:'', tone:'', roleplay:'', genres:['mystery'], personality:[], tags:['investigation'] };
    assert.equal(m.parsePassport(JSON.stringify(good)).summary, good.summary);
    assert.throws(() => m.parsePassport('not JSON'), /invalid JSON/);
    assert.throws(() => m.parsePassport(JSON.stringify({ ...good, tags:'bad' })), /tags/);
    assert.equal(m.summaryMatches({ passport:good }, 'detective investigation'), true);
    assert.equal(m.estimateCost(1000, 500, 1, 2), 0.002);
    assert.equal(m.estimateCost(1000, 500, undefined, 2), null);
});

test('generated passports accept surrounding prose, reasoning and missing optional fields', async () => {
    const m = await load();
    const response = '<think>{ignored}</think>\nГотово.\n```json\n{"summary":"Барьер {на месте}.","concept":null,"genres":["Детектив"]}\n```';
    const passport = m.parsePassport(response,{generated:true});
    assert.equal(passport.summary,'Барьер {на месте}.');
    assert.equal(passport.concept,'');
    assert.deepEqual(Array.from(passport.personality),[]);
    assert.throws(() => m.parsePassport('{"summary":"cut',{generated:true}), error=>error.code==='summary-json');
    assert.throws(() => m.parsePassport('{"summary":"a"} {"summary":"b"}',{generated:true}), error=>error.code==='summary-json');
    assert.throws(() => m.parsePassport('[{"summary":"a"}]',{generated:true}), error=>error.code==='summary-format');
    assert.deepEqual(Array.from(m.parsePassport('{"summary":"ok","tags":"one tag"}',{generated:true}).tags), ['one tag']);
    assert.deepEqual(Array.from(m.parsePassport('{"summary":"ok","personality":"Thoughtful, cautious"}',{generated:true}).personality), ['Thoughtful, cautious']);
    assert.throws(() => m.parsePassport('{"summary":"ok","personality":{"trait":"careful"}}',{generated:true}), /personality/);
    assert.throws(() => m.parsePassport('{"summary":"ok"}'), /concept/);
});

test('one bilingual request stores English as canonical and chooses Russian for ru locales', async () => {
    const m = await load();
    const bilingual = m.parseBilingualPassport(JSON.stringify({en:{summary:'The keeper protects the coast.'},ru:{summary:'Смотритель защищает побережье.'}}));
    const uneven = m.parseBilingualPassport(JSON.stringify({en:{summary:'A quiet detective', genres:['mystery'], concept:'Detective'}, ru:{summary:'Тихий детектив', genres:[]}}));
    assert.equal(uneven.passport.genres.length, 1);
    assert.equal(uneven.translations.ru.genres.length, 0);
    assert.equal(bilingual.language,'en');
    assert.equal(m.localizedPassport(bilingual,'ru-RU').summary,'Смотритель защищает побережье.');
    assert.equal(m.localizedPassport(bilingual,'en').summary,'The keeper protects the coast.');
    assert.equal(m.localizedPassport({passport:bilingual.passport,language:'en'},'ru').summary,bilingual.passport.summary);
    assert.throws(()=>m.parseBilingualPassport('{"en":{"summary":"Good summary"},"ru":{"summary":"Also in English"}}'),error=>error.code==='summary-language');
    const flat = m.parseBilingualPassport(JSON.stringify({summary:'A quiet detective', personality:'Thoughtful', tags:Array.from({length:42},(_,i)=>'tag '+i)}));
    assert.equal(flat.passport.tags.length,42);
    assert.equal(flat.passport.personality[0],'Thoughtful');
    assert.equal(flat.translations,undefined);
    assert.equal(m.parseBilingualPassport('{"en":{"summary":"Good summary"}}').passport.summary,'Good summary');
    assert.throws(()=>m.parseBilingualPassport('{"summary":"Только русский текст"}'),error=>error.code==='summary-language');
    assert.throws(()=>m.parseBilingualPassport('{"en":{"summary":"Good summary"}}',{generated:false}),error=>error.code==='summary-language');
    assert.throws(()=>m.parseBilingualPassport('{}'),error=>error.code==='summary-empty' && /пустой объект/.test(m.summaryErrorText(error)));
    assert.match(m.createBilingualMessages({name:'Keeper'},1000).messages[0].content,/translate that same passport/);
});
