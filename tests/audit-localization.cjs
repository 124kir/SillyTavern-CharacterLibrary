const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '..');
const stand = createRequire(path.resolve(root, '../acceptance-st/package.json'));
const { parse } = stand('acorn');
const { parse:parseHtml, parseFragment } = stand('parse5');

function filesIn(directory) {
    return fs.readdirSync(path.join(root, directory), { withFileTypes:true }).flatMap(entry => {
        const relative = path.posix.join(directory, entry.name);
        return entry.isDirectory() && entry.name !== 'vendor' ? filesIn(relative) : /\.js$/.test(relative) ? [relative] : [];
    });
}

const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const catalog = JSON.parse(read('modules/locales/en.js').trim().replace(/^export default |;$/g, ''));
const untranslated = new Map();
const missing = new Set();
const classified = [];
const languageNames = new Set(['English', 'Русский']);
const portfolioNames = new Set(['Cloudflare','Catbox','Dropbox','Google Drive','Imgchest','Mega.nz',
    'PostImg, ImgBB, Imgbox','JanitorAI (MeiliSearch)','JanitorAI (Hampter)']);
const technicalText = new Set(['-auth-token','sb-','sb-mcmzxtzommpnxkynddbo-auth-token','PHPSESSID',
    'PHPSESSID:', 'URQL_TOKEN', 'NSFW','NSFL','API','ST','Local Storage','Application → Cookies → janitorai.com',
    'title-scroll-start','browse-title-scroll-start', '/regex/', '(Jailbreak)']);
const promptExamples = new Set(['"Make character cards round and bigger"','"Pink synthwave theme with glowing accents"',
    '"Replace every checkmark with a star emoji on every checkbox"','Summarize their personality and backstory.',
    'What themes and tone does this card explore?', 'Would they work for a slow-burn romance?']);
function classify(file,line,kind,text,category,reason) {
    classified.push({ file,line,kind,text,category,reason });
}
const providerNames = new Set(['Botbooru','CharacterTavern','Chub','ChubAI','DataCat','JanitorAI','JannyAI','Perchance',
    'Pygmalion','Saucepan','SpicyChat','Wyvern','SillyTavern','OpenAI','OpenRouter','Google','GitHub','Pixiv','Civitai','cl-helper']);
const exclusions = { providerNames:0, identifiers:0, sourceOrExample:0, userContentContainer:0 };
const textProperties = new Set(['innerText','textContent','title','placeholder','alt']);
const uiAttributes = new Set(['title','aria-label','placeholder','alt','data-tooltip']);
const skipTags = new Set(['script','style','svg','code','pre','textarea']);
const compact = value => value.trim().replace(/\s+/g, ' ');
const markerPrefix = 'data-cl-i18n';
const candidate = value => /[a-z]{2}/i.test(value) && !/^(?:(?:\{arg\})|\W)*$/.test(value);
const keyExists = (key, file, line) => {
    if (!Object.hasOwn(catalog, key)) missing.add(file + ':' + line + ' ' + key);
};

function add(file, line, kind, raw, expression) {
    const value = compact(raw).replace(/\{arg\d+\}/g, '{arg}');
    if (!candidate(value) || value === '&nbsp;') return;
    if (providerNames.has(value) || portfolioNames.has(value)) {
        exclusions.providerNames++;
        classify(file,line,kind,value,'justified','Original service or catalog name.');
        return;
    }
    if ((file === 'app/library.html' && value === 'session=YOUR_VALUE_HERE') ||
        (file === 'modules/custom-css.js' &&
            ['/* Snippet CSS */','/* Your raw CSS */ :root { --accent: #ff6b9d; }'].includes(value))) {
        classify(file,line,kind,value,'technical','Copyable session or CSS syntax example in the field placeholder.');
        return;
    }
    if (languageNames.has(value)) {
        classify(file,line,kind,value,'justified','Self-name of a choice in the language selector.');
        return;
    }
    if (technicalText.has(value) || /^(?:v\{arg\}|0\s*\/\s*\{arg\}|\/(?:characters|chats)\/\{arg\}\/)$/.test(value)) {
        classify(file,line,kind,value,'technical','Technical name, exact browser menu, abbreviation, route, or numeric display format.');
        return;
    }
    if (/^(?:[\w-]+\.)+(?:com|ai|net|nz)(?:\/[^ ]*)?$/.test(value) || /^[\w-]+@[\w.-]+\.com$/.test(value)) {
        classify(file,line,kind,value,'technical','Literal service address or email input example.');
        return;
    }
    if (file === 'app/library.html' && /^"Ada(?: \(Cyberpunk Bartender\))?"$/.test(value)) {
        classify(file,line,kind,value,'user-content','Example of the two name values on the same card.');
        return;
    }
    if ((file === 'modules/css-assistant.js' || file === 'modules/recommender.js') && promptExamples.has(value)) {
        classify(file,line,kind,value,'user-content','Verbatim examples of prompts in the empty-state help.');
        return;
    }
    if (file === 'modules/character-creator.js' && value.startsWith('The user is drawing inspiration from these existing characters.')) {
        classify(file,line,kind,value,'user-content','Instruction sent to the model with selected reference cards.');
        return;
    }
    if ((file === 'index.js' && value.startsWith('/* ---- Embedded container mobile override ---- */')) ||
        (file === 'app/library.js' && value === ':root { {arg} }')) {
        classify(file,line,kind,value,'false-positive','CSS assigned to a style element, as opposed to interface text.');
        return;
    }
    if (file === 'modules/library-quality-engine.js' && kind === 'add' &&
        ['error','warning','unavailable','recommendation'].includes(value)) {
        classify(file,line,kind,value,'technical','Severity argument of the findings engine. Rendering uses quality.severity.*.');
        return;
    }
    if (/^(?:https?:\/\/|www\.|\/api\/|--[a-zA-Z])|^[\w.-]+\.(?:js|json|png|md|css|webp)$/i.test(value)) {
        exclusions.identifiers++;
        return;
    }
    if (/^\{\{(?:char|user)\}\}$/.test(value) || value.includes('{{user}}') && value.includes('{{char}}')) {
        exclusions.sourceOrExample++;
        classify(file,line,kind,value,'user-content','SillyTavern macros embedded in the user-supplied text.');
        return;
    }
    const item = untranslated.get(file) || [];
    if (!item.some(row => row.line === line && row.text === value && row.column === expression?.loc.start.column)) {
        item.push({ line, column:expression?.loc.start.column, kind, text:value });
    }
    untranslated.set(file, item);
}

function markup(file, markupText, line, full = false, expressions = []) {
    function interpolation(kind, part) {
        for (const match of part.matchAll(/\{arg(\d+)\}/g)) {
            textExpression(file, 'dynamic ' + kind, expressions[Number(match[1])]);
        }
    }
    const dom = (full ? parseHtml : parseFragment)(markupText, { sourceCodeLocationInfo:true });
    function visit(node, parent = {}) {
        const attrs = Object.fromEntries((node.attrs || []).map(({ name, value }) => [name, value]));
        const lineNr = line + (node.sourceCodeLocation?.startLine ?? 1) - 1;
        for (const [attr, value] of Object.entries(attrs)) {
            if (attr.startsWith(markerPrefix)) {
                for (const key of value.split(' ')) if (!/^\{arg\d+\}$/.test(key)) keyExists(key, file, lineNr);
            } else if ((uiAttributes.has(attr) || node.tagName === 'optgroup' && attr === 'label') && !attrs[markerPrefix + '-' + attr]) {
                add(file, lineNr, attr, value);
                interpolation(attr, value);
            }
        }
        if (node.nodeName === '#text') {
            const localized = parent[markerPrefix] || parent[markerPrefix + '-text']?.split(' ').some(key => catalog[key] === compact(node.value));
            if (!localized) {
                add(file, lineNr, 'markup text', node.value);
                interpolation('markup text', node.value);
            }
        }
        if (skipTags.has(node.tagName)) { exclusions.userContentContainer++; return; }
        for (const child of node.childNodes || []) visit(child, attrs);
        if (node.content) visit(node.content);
    }
    visit(dom);
}

function textExpression(file, type, node) {
    if (!node) return;
    if (node.type === 'Literal' && typeof node.value === 'string' && !/^\s*<\/?[a-z]/i.test(node.value)) {
        add(file, node.loc.start.line, type, node.value, node);
    }
    if (node.type === 'TemplateLiteral') {
        const value = node.quasis.map(part => part.value.cooked).join('{arg}');
        if (!/^\s*<\/?[a-z]/i.test(value)) add(file, node.loc.start.line, type, value, node);
    }
    if (node.type === 'ConditionalExpression') {
        textExpression(file, type, node.consequent);
        if (node.test.type === 'MemberExpression' && node.test.object.name === 'globalThis' &&
            node.test.property.name === 'clTranslateUi' && node.consequent.type === 'BinaryExpression' &&
            node.consequent.left.type === 'ChainExpression' &&
            node.consequent.left.expression.callee?.property?.name === 'clTranslateUi') {
            const key = node.consequent.left.expression.arguments[0]?.value;
            if (Object.hasOwn(catalog, key)) {
                classify(file,node.alternate.loc.start.line,type,catalog[key],'justified','English startup fallback for ' + key + '.');
                return;
            }
        }
        textExpression(file, type, node.alternate);
    }
    if (node.type === 'LogicalExpression' && ['||','??','&&'].includes(node.operator)) {
        if (!(node.operator === '??' && node.left.type === 'ChainExpression' &&
            ['clTranslateUi','clTranslateMarkup'].includes(node.left.expression.callee?.property?.name))) {
            textExpression(file, type, node.right);
        }
        if (node.left.type === 'LogicalExpression') textExpression(file, type, node.left);
    }
    if (node.type === 'CallExpression' &&
        ['text','esc','escapeHtml','escapeHTML','escapeAttr'].includes(node.callee.name ?? node.callee.property?.name)) {
        textExpression(file, type.startsWith('dynamic') ? 'escaped ' + type : type, node.arguments[0]);
    }
    if (node.type === 'BinaryExpression' && node.operator === '+') {
        textExpression(file, type, node.left);
        textExpression(file, type, node.right);
    }
}

function auditScript(file) {
    const source = read(file);
    const ast = parse(source, { ecmaVersion:'latest', sourceType:'module', locations:true });
    function visit(node) {
        if (!node?.type) return;
        if (node.type === 'Literal' && typeof node.value === 'string' && /^\s*<[a-z][^>]*>/i.test(node.value)) {
            markup(file, node.value, node.loc.start.line);
        } else if (node.type === 'TemplateLiteral') {
            const html = node.quasis.map((part, index) =>
                (index ? '{arg' + (index - 1) + '}' : '') + (part.value.cooked ?? part.value.raw)).join('');
            if (/^\s*(?:(?:\{arg\d+\}|<!--[\s\S]*?-->)\s*)*<[a-z][a-z0-9-]*(?:\s|\/?>)/i.test(html)) {
                markup(file, html, node.loc.start.line, false, node.expressions);
            }
        } else if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' && textProperties.has(node.left.property.name)) {
            textExpression(file, node.left.property.name, node.right);
        } else if (node.type === 'NewExpression' && node.callee.name === 'Option' && node.arguments.length >= 2) {
            textExpression(file, 'option label', node.arguments[0]);
        } else if (node.type === 'CallExpression') {
            const method = node.callee.name ?? node.callee.property?.name;
            if (['t','clText','clTranslateUi','clLocaleText','clLocaleLabel','clLocaleMarkup','clTranslateMarkup','markupText','translate','bindText','localizedOption','sortOpt'].includes(method)) {
                const key = node.arguments[['bindText','translate','sortOpt'].includes(method) ? 1 : 0]?.value;
                if (typeof key === 'string' && /^(?:ui\.|app\.|settings\.|duplicate\.|finder\.|smart\.|discovery\.|quality\.|collection\.)/.test(key)) {
                    keyExists(key, file, node.loc.start.line);
                }
            }
            if (['showToast','alert','confirm','notice','prompt'].includes(method)) textExpression(file, method, node.arguments[0]);
            const panelArgument = method === 'renderBrowseError' ? 1 : 0;
            if (['showConfirm','renderBrowseError','buildProviderNotice'].includes(method) && node.arguments[panelArgument]?.type === 'ObjectExpression') {
                for (const property of node.arguments[panelArgument].properties) {
                    if (['title','message','confirmLabel','cancelLabel','subtitle','hint'].includes(property.key?.name)) {
                        textExpression(file, method + ' ' + property.key.name, property.value);
                    }
                }
            }
            if (method === 'setAttribute' && uiAttributes.has(node.arguments[0]?.value)) {
                textExpression(file, node.arguments[0].value, node.arguments[1]);
            }
            if (['el','node','add','element'].includes(method) && typeof node.arguments[0]?.value === 'string') {
                textExpression(file, method, node.arguments[1]);
            }
            if (method === 'button') textExpression(file, method, node.arguments[0]);
        }
        for (const value of Object.values(node)) {
            if (Array.isArray(value)) value.forEach(visit);
            else if (value?.type) visit(value);
        }
    }
    visit(ast);
}

markup('app/library.html', read('app/library.html'), 1, true);
for (const file of ['index.js', ...filesIn('app'), ...filesIn('modules')]) {
    if (!file.startsWith('modules/locales/') && file !== 'modules/i18n.js') auditScript(file);
}
const report = {
    catalogEntries:Object.keys(catalog).length,
    untranslatedCandidates:[...untranslated.values()].reduce((sum, items) => sum + items.length, 0),
    missingKeys:[...missing].sort(),
    exclusions,
    classified,
    files:Object.fromEntries([...untranslated].sort(([a], [b]) => a.localeCompare(b)).map(([file, items]) =>
        [file, items.sort((a, b) => a.line - b.line)])),
};
const output = process.argv.slice(2).find(argument => argument !== '--strict');
if (output) fs.writeFileSync(path.resolve(output), JSON.stringify(report, null, 2) + '\n', { flag:'w' });
const categoryCounts = Object.fromEntries([...new Set(classified.map(entry => entry.category))]
    .map(category => [category, classified.filter(entry => entry.category === category).length]));
console.log(JSON.stringify({ ...report, classified:categoryCounts, files:Object.keys(report.files).length }, null, 2));
if (missing.size || process.argv.includes('--strict') && report.untranslatedCandidates) process.exitCode = 1;
