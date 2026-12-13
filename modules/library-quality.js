import { createLibraryReadJob } from './library-job.js';
import { isLibraryAnalysisCurrent, loadLibraryFingerprints, prepareLibraryAnalysis } from './library-fingerprints.js';
import { duplicateDigest } from '../extras/cl-helper/fingerprint-algorithms.js';
import { t as clLocaleText } from './i18n.js';
import { t } from './i18n.js';
import CoreAPI from './core-api.js';
import { inspectCard, scanCards } from './library-quality-engine.js';
import { summarizeCard, aggregateInsightsAsync } from './library-insights.js';
import { createExceptions } from './library-quality-exceptions.js';
import { createQualityStorage } from './library-quality-storage.js';
import { summarizeDuplicates, groupDuplicateSummaries, duplicateGroupEvidence, hashPng, hashCardData } from './library-quality-duplicates.js';
import { inspectProviderLinks } from './library-quality-links.js';

let modal, rows = [], entries = [], selection = null, controller = null, store = null, exceptionsAvailable = true, page = 0, duplicateGroups = { files: [], cardData: [], exact: [], probable: [], content: [], identifiers: [] };
const PAGE_SIZE = 40;
let qualityOpener;
let resultsStale = false;
let metricLimits = {}, insightCache = null, insightEpoch = 0, hasScan = false, contentEnabledAtScan = false;
const rank = { error: 0, warning: 1, recommendation: 2, unavailable: 3 };
const byId = id => modal.querySelector(`#${id}`);
const el = (tag, text, className) => { const node = document.createElement(tag); if (text != null) node.textContent = text; if (className) node.className = className; return node; };

function setup() {
    if (modal) return;
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = new URL('./library-quality.css', import.meta.url).href; document.head.append(css);
    modal = document.createElement('div'); modal.className = 'cl-modal'; modal.id = 'libraryQualityModal';
    modal.innerHTML = `<div class="cl-modal-content lq-dialog" role="dialog" aria-modal="true" aria-labelledby="lqTitle">
        <div class="cl-modal-header"><h3 data-cl-i18n-text="ui.library-quality-insights" id="lqTitle"><i class="fa-solid fa-heart-pulse"></i> Library Quality &amp; Insights</h3><button data-cl-i18n-aria-label="ui.close" class="cl-modal-close" id="lqClose" aria-label="Close"><i class="fa-solid fa-xmark"></i></button></div>
        <div class="cl-modal-body lq-body">
          <details class="lq-note"><summary data-cl-i18n-text="ui.local-scan-review-suggestions-manually">Local scan · review suggestions manually</summary><p data-cl-i18n-text="ui.only-cards-returned-by-sillytavern-can-be">Only cards returned by SillyTavern can be checked; corrupt or unnamed files may be absent. Source availability is not checked online. Matching PNG hashes identify identical files; parsed data excludes images. Text, name and content matches are review hints. Chat statistics are not used. Cards opened here use plain-text previews and hide lorebooks; the connected editor is read-only.</p></details>
          <div class="lq-controls"><button data-cl-i18n-text="ui.scan-library" class="action-btn primary" id="lqScan">Scan library</button><button data-cl-i18n-text="ui.cancel-scan" class="action-btn secondary" id="lqCancel" disabled hidden>Cancel scan</button><span data-cl-i18n-text="ui.ready-to-scan-locally" id="lqProgress" role="status">Ready to scan locally.</span></div>
          <label data-cl-i18n-text="ui.experimental-content-matching-manual-review-applies-on" class="lq-note"><input type="checkbox" id="lqExperimental"> Experimental content matching (manual review; applies on next scan)</label><progress data-cl-i18n-aria-label="ui.scan-progress" id="lqBar" hidden value="0" max="1" aria-label="Scan progress"></progress>
          <div id="lqMessage" role="status"></div><div id="lqSummary" class="lq-summary"></div><div data-cl-i18n-aria-label="ui.collection-status" id="lqHealth" class="lq-health" aria-label="Collection status"></div>
          <div class="lq-tabs"><button data-cl-i18n-text="ui.review-findings" class="action-btn secondary" id="lqShowIssues" aria-pressed="true">Review findings</button><button data-cl-i18n-text="ui.insights" class="action-btn secondary" id="lqShowInsights" aria-pressed="false">Insights</button></div>
          <section id="lqIssueView"><div class="lq-controls"><label data-cl-i18n-text="ui.severity">Severity <select id="lqSeverity"><option data-cl-i18n-text="ui.all" value="all">All</option><option data-cl-i18n-text="ui.errors" value="error">Errors</option><option data-cl-i18n-text="ui.warnings" value="warning">Warnings</option><option data-cl-i18n-text="ui.recommendations" value="recommendation">Recommendations</option><option data-cl-i18n-text="ui.unavailable" value="unavailable">Unavailable</option></select></label><label data-cl-i18n-text="ui.category">Category <select id="lqCategory"><option data-cl-i18n-text="ui.all" value="all">All</option></select></label><label data-cl-i18n-text="ui.sort">Sort <select id="lqSort"><option data-cl-i18n-text="ui.severity" value="severity">Severity</option><option data-cl-i18n-text="ui.name" value="name">Name</option></select></label><label data-cl-i18n-text="ui.show-accepted"><input type="checkbox" id="lqAccepted"> Show accepted</label></div><div id="lqIssues"></div></section>
          <section id="lqInsightsView" hidden><p data-cl-i18n-text="ui.values-describe-card-metadata-and-text-length" class="lq-note">Values describe card metadata and text length, not chat activity. Select a count to review matching cards.</p><div id="lqInsights"></div><div id="lqSelection"></div></section>
          <div class="lq-controls lq-paging"><button data-cl-i18n-text="ui.previous" class="action-btn secondary" id="lqPrev">Previous</button><span id="lqPage"></span><button data-cl-i18n-text="ui.next" class="action-btn secondary" id="lqNext">Next</button></div>
        </div></div>`;
    document.body.append(modal);
    store = createExceptions(createQualityStorage(CoreAPI));
    byId('lqClose').onclick = close;
    byId('lqScan').onclick = run;
    byId('lqCancel').onclick = () => controller?.abort();
    for (const id of ['lqSeverity', 'lqCategory', 'lqSort', 'lqAccepted']) byId(id).onchange = () => { page = 0; renderIssues(); };
    byId('lqShowIssues').onclick = () => { insightEpoch++; selection = null; page = 0; byId('lqShowIssues').setAttribute('aria-pressed', 'true'); byId('lqShowInsights').setAttribute('aria-pressed', 'false'); byId('lqIssueView').hidden = false; byId('lqInsightsView').hidden = true; renderIssues(); };
    byId('lqShowInsights').onclick = () => { selection = null; page = 0; byId('lqShowIssues').setAttribute('aria-pressed', 'false'); byId('lqShowInsights').setAttribute('aria-pressed', 'true'); byId('lqIssueView').hidden = true; byId('lqInsightsView').hidden = false; renderInsights(); };
    byId('lqPrev').onclick = () => { page = Math.max(0, page - 1); renderCurrent(); };
    byId('lqNext').onclick = () => { page++; renderCurrent(); };
    document.addEventListener('cl-library-change', () => {
        if (hasScan) {
            resultsStale = true;
            byId('lqProgress').textContent = t('ui.results-are-from-the-last-scan-and');
            if (modal.classList.contains('visible') && !byId('lqIssueView').hidden) renderIssues();
        }
    });
    window.registerOverlay?.({ id: 'libraryQualityModal', tier: 7, close });
}
function close() {
    insightEpoch++;
    controller?.abort();
    modal?.classList.remove('visible');
    CoreAPI.restoreOverlayLauncherFocus(qualityOpener);
}
export function openModal() {
    setup();
    if (!modal.classList.contains('visible')) qualityOpener = document.activeElement;
    modal.classList.add('visible');
    byId('lqClose').focus({ preventScroll:true });
}
// A session result is available without starting a new scan; it may become stale after edits.
window.libraryQualityHasResults = () => hasScan;
window.openLibraryQualityResults = openModal;
window.getLibraryQualitySnapshot = () => {
    if (!hasScan || resultsStale) return null;
    const avatars = key => [...new Set(duplicateGroups[key].flatMap(group=>group.indexes)
        .map(index=>rows[index]?.item.avatar).filter(Boolean))];
    return {findings:[...new Set(entries.filter(entry=>!entry.accepted && entry.finding.severity!=='unavailable').map(entry=>entry.char.avatar))],
        files:avatars('files'),cardData:avatars('cardData'),exact:avatars('exact'),
        possible:[...new Set([...avatars('content'),...avatars('probable')])]};
};
function status(message) { byId('lqMessage').textContent = message; }
function paged(list) {
    const total = Math.max(1, Math.ceil(list.length / PAGE_SIZE)); page = Math.min(page, total - 1);
    byId('lqPage').textContent = clLocaleText("ui.items-b04a7f89", { p0: (list.length), p1: (page + 1), p2: (total) });
    byId('lqPrev').disabled = page === 0; byId('lqNext').disabled = page >= total - 1;
    return list.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
}
export async function readLocalCard(char, signal, includeFileHash = false, maxBytes = Infinity) {
    const response = await fetch(`/characters/${encodeURIComponent(char.avatar)}`, { cache: 'no-store', signal });
    if (response.status === 404) return { card: null, image: 'missing', fileBytes: null };
    if (!response.ok) throw new Error('Card unavailable');
    if (Number(response.headers.get('content-length')) > maxBytes) {
        await response.body?.cancel();
        throw new Error('Card file exceeds the safe size limit.');
    }
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > maxBytes) throw new Error('Card file exceeds the safe size limit.');
    const image = response.headers.get('content-type')?.startsWith('image/') ? 'present' : 'unknown';
    const modified = Date.parse(response.headers.get('last-modified')) || 0;
    let fileHash = null, fileHashUnavailable = false;
    if (includeFileHash) { try { fileHash = await hashPng(bytes); } catch (_) { fileHashUnavailable = true; } }
    let metadataIssue = null;
    const parsed = CoreAPI.extractCharacterDataFromPng(bytes, { quiet: true, preferV3: true, validateCrc: true, onIssue: code => { metadataIssue = code; } });
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { card: null, image, fileBytes: bytes.byteLength, metadataIssue, fileHash, fileHashUnavailable };
    let cardHash = null, cardHashUnavailable = false;
    if (includeFileHash) { try { cardHash = await hashCardData(parsed); } catch (_) { cardHashUnavailable = true; } }
    return { cardHash, cardHashUnavailable, modified, card: { ...parsed, avatar: char.avatar, date_added: char.date_added ?? parsed.date_added, create_date: char.create_date ?? parsed.create_date }, image, fileBytes: bytes.byteLength, fileHash, fileHashUnavailable };
}
export async function openLocalCharacterCard(char, signal) {
    const { card } = await readLocalCard(char, signal);
    signal?.throwIfAborted();
    const data = card?.data, ext = data?.extensions;
    if (!['chara_card_v2', 'chara_card_v3'].includes(card?.spec) || !data || typeof data !== 'object' || Array.isArray(data) || (ext != null && (typeof ext !== 'object' || Array.isArray(ext)))) {
        throw new Error('This card cannot be opened safely; its format or metadata is unsupported.');
    }
    // Use an isolated hydrated copy and a one-card navigation list. This avoids
    // the host's /characters/get and neighbor prefetch, which inspect chat sizes.
    const hydrated = { ...char, ...card, data, avatar: char.avatar, _slim: false, _qualityLocalOnly: true };
    for (const key of ['name', 'description', 'personality', 'scenario', 'first_mes', 'mes_example', 'tags']) {
        if (data[key] !== undefined) hydrated[key] = data[key];
    }
    if (ext?.fav !== undefined) hydrated.fav = ext.fav;
    if (ext?.talkativeness !== undefined) hydrated.talkativeness = ext.talkativeness;
    CoreAPI.openCharModalElevated(hydrated, [hydrated]);
}
async function goToCard(char, target) {
    try { await openLocalCharacterCard(char); }
    catch (error) { status(error.message || 'Could not read this local card.'); return; }
    const ids = { name: 'editName', description: 'editDescription', first_mes: 'editFirstMes', alternate_greetings: 'altGreetingsEditContainer', tags: 'modalTags', image: 'modalImage', source: 'providerLinkIndicator' };
    const until = performance.now() + 15000;
    const current = () => window.getActiveChar?.()?.avatar === char.avatar && !document.getElementById('charModal')?.classList.contains('hidden');
    while (!current() && performance.now() < until) await new Promise(resolve => setTimeout(resolve, 50));
    if (!current()) return;
    if (['name', 'description', 'first_mes', 'alternate_greetings'].includes(target)) {
        document.querySelector('#charModal .tab-btn[data-tab="edit"]')?.click();
        const pane = document.getElementById('pane-edit');
        while (current() && pane?.classList.contains('pane-loading') && performance.now() < until) await new Promise(resolve => setTimeout(resolve, 50));
        if (!current() || pane?.classList.contains('pane-loading')) return;
    }
    const field = document.getElementById(ids[target]);
    if (!field || !current()) return;
    field.scrollIntoView({ block: 'center' });
    field.focus?.({ preventScroll: true });
    field.classList.add('lq-target');
    setTimeout(() => field.classList.remove('lq-target'), 2500);
}
async function run() {
    if (controller) return;
    const current = controller = createLibraryReadJob('quality');
    const includeContent = byId('lqExperimental').checked; byId('lqExperimental').disabled = true;
    byId('lqCancel').hidden = byId('lqBar').hidden = false;
    byId('lqScan').disabled = true; byId('lqCancel').disabled = false; byId('lqIssueView').inert = true; byId('lqInsightsView').inert = true; byId('lqProgress').textContent = t("ui.preparing-scan"); status('');
    try {
        const context = await prepareLibraryAnalysis();
        current.signal.throwIfAborted();
        current.owner = context?.scope ?? null;
        const chars = CoreAPI.getAllCharacters().slice();
        byId('lqBar').max = Math.max(chars.length, 1); byId('lqBar').value = 0;
        const fingerprints = await loadLibraryFingerprints(context, 'quality', current.signal);
        exceptionsAvailable = true;
        const providers = CoreAPI.getAllProviders();
        const result = await scanCards(chars, {
            signal: current.signal,
            async load(char, signal) {
                const cached = fingerprints?.get(char.avatar);
                if (cached?.qualityChecks && cached.providerProjectionExact) {
                    const links = inspectProviderLinks(char, providers);
                    return { card: char, checks: { ...links, cached } };
                }
                const { card, image, fileBytes, metadataIssue, fileHash, fileHashUnavailable, cardHash, cardHashUnavailable } = await readLocalCard(char, signal, true);
                if (!card) return { card: null, checks: { image, links: null, sources: [], linkKnown: false, fileBytes, metadataIssue } };
                const linkChecks = inspectProviderLinks(card, providers);
                return { card, checks: { image, ...linkChecks, fileBytes, fileHash, fileHashUnavailable, cardHash, cardHashUnavailable } };
            },
            inspect(card, checks) {
                if (!checks?.cached) return inspectCard(card, checks);
                const local = checks.cached.qualityChecks;
                if (local.some(finding => ['unsupported-card-format', 'invalid-data'].includes(finding.code))) return [...local];
                const providerFindings = inspectCard({}, { image: 'present', ...checks }).filter(finding => finding.target === 'source');
                return [...local, ...providerFindings];
            },
            summarize: async (card, checks) => {
                if (checks?.cached) {
                    const { quality, cardHash, insights } = checks.cached;
                    const identifiers = quality ? [...quality.identifiers] : [];
                    for (const link of checks.links) {
                        const id = link.id ?? link.fullPath;
                        if ((typeof id === 'string' || typeof id === 'number') && String(id).trim()) {
                            identifiers.push({ kind: 'source:' + link.providerId, value: String(id).trim() });
                        }
                    }
                    return { ...insights, source: checks.sources[0] ?? null, sources: checks.sources, linkKnown: checks.linkKnown,
                        duplicate: quality && { ...quality, identifiers, cardHash }, duplicateUnavailable: !quality };
                }
                let duplicate = null;
                try { duplicate = await summarizeDuplicates(card, checks?.links, undefined, checks?.fileHash); if (duplicate) {
                    duplicate.cardHash = checks?.cardHash;
                    if (fingerprints && includeContent) duplicate.tokens = await Promise.all(duplicate.tokens.map(async token => (await duplicateDigest(token)).slice(0, 32)));
                } } catch (_) {}
                return { ...summarizeCard(card, checks?.sources, checks?.linkKnown !== false, checks?.fileBytes), duplicate, duplicateUnavailable: !!card && !duplicate, fileHashUnavailable: !!card && !!checks?.fileHashUnavailable, cardHashUnavailable: !!card && !!checks?.cardHashUnavailable };
            },
            onProgress(done, total) { current.progress = { phase:'reading', done, total }; byId('lqBar').value = current.progress.done; byId('lqProgress').textContent = clLocaleText("ui.scanning-52cf6f6d", { p0: (done), p1: (total) }); },
        });
        if (result.cancelled) { current.state = 'cancelled'; byId('lqProgress').textContent = clLocaleText("ui.cancelled-after-previous-results-retained-d96e191d", { p0: (result.completed), p1: (chars.length) }); return; }
        for (const row of result.results) if (row.summary.fileHashUnavailable) row.findings.push({ code: 'file-duplicate-check-unavailable', severity: 'unavailable', target: 'card', reason: 'Exact PNG comparison could not be completed for this card.', evidence: null });
        for (const row of result.results) if (row.summary.cardHashUnavailable) row.findings.push({ code: 'card-data-comparison-unavailable', severity: 'unavailable', target: 'card', reason: 'Card data comparison could not be completed for this card.', evidence: null });
        for (const row of result.results) if (row.summary.duplicateUnavailable) row.findings.push({ code: 'duplicate-check-unavailable', severity: 'unavailable', target: 'card', reason: 'Duplicate comparison could not be completed for this card.', evidence: null });
        const groups = groupDuplicateSummaries(result.results.map(row => row.summary.duplicate), { includeContent });
        for (const [type, list] of Object.entries(groups)) {
            // One content finding per card keeps exception keys unambiguous even
            // when a card has several candidate matches.
            if (type === 'content') {
                const matches = new Map();
                for (const group of list) for (const index of group.indexes) {
                    if (!matches.has(index)) matches.set(index, []);
                    matches.get(index).push(group.key);
                }
                for (const [index, keys] of matches) result.results[index].findings.push({
                    code: 'possible-content-duplicate', severity: 'recommendation', target: 'card',
                    reason: `${keys.length} similar card text ${keys.length === 1 ? 'match suggests' : 'matches suggest'} a possible variant; review manually.`,
                    count:keys.length,
                    evidence: keys.sort(),
                });
                continue;
            }
            for (const group of list) for (const index of group.indexes) {
                const row = result.results[index];
                const finding = type === 'files'
                    ? { code: 'duplicate-png', severity: 'warning', target: 'card', count:group.indexes.length, reason: `${group.indexes.length} PNG files have identical SHA-256 fingerprints.` }
                    : type === 'cardData'
                    ? { code: 'duplicate-card-data', severity: 'warning', target: 'card', count:group.indexes.length, reason: `${group.indexes.length} cards have matching parsed card data; PNG images may differ.` }
                    : type === 'exact'
                    ? { code: 'duplicate-text', severity: 'warning', target: 'card', count:group.indexes.length, reason: `Selected text fields exactly match on ${group.indexes.length} cards; other data may differ.` }
                    : type === 'probable'
                        ? { code: 'possible-duplicate', severity: 'recommendation', target: 'card', count:group.indexes.length, reason: `${group.indexes.length} cards share a normalized name and author; they may be variants.` }
                        : { code: 'duplicate-identifier:' + JSON.parse(group.key)[0], severity: 'warning', target: 'card', count:group.indexes.length, reason: `An identifier is shared by ${group.indexes.length} cards; review whether this is intentional.` };
                finding.evidence = duplicateGroupEvidence(type, group, row.summary.duplicate.fingerprint);
                row.findings.push(finding);
            }
        }
        const nextEntries = [];
        let checked = 0;
        for (const row of result.results) {
            for (const finding of row.findings) nextEntries.push({ char: row.item, finding, accepted: false });
            if (++checked % 100 === 0) { byId('lqProgress').textContent = clLocaleText("ui.preparing-findings-5ceab089", { p0: (checked), p1: (result.completed) }); await new Promise(resolve => setTimeout(resolve, 0)); }
            if (current.signal.aborted) { byId('lqProgress').textContent = t("ui.cancelled-previous-results-retained"); return; }
        }
        try {
            byId('lqProgress').textContent = t("ui.checking-exceptions");
            const accepted = await store.checkMany(nextEntries, current.signal);
            nextEntries.forEach((entry, index) => { entry.accepted = accepted[index]; });
        } catch (error) {
            if (current.signal.aborted) throw error;
            exceptionsAvailable = false;
            status('Exceptions could not be loaded. Findings remain visible and cannot be accepted until storage is available.');
        }
        if (!isLibraryAnalysisCurrent(context)) throw new Error(t('ui.results-are-from-the-last-scan-and'));
        Object.assign(current, { state:'completed', result:{ cards:result.completed }, resumable:false });
        resultsStale = false;
        rows = result.results; entries = nextEntries; duplicateGroups = groups; contentEnabledAtScan = includeContent; metricLimits = {}; insightCache = null; insightEpoch++; hasScan = true; selection = null; page = 0;
        if (!chars.length) byId('lqBar').value = 1;
        byId('lqProgress').textContent = clLocaleText("ui.scan-complete-cards-05e26f97", { p0:current.result.cards });
        const unresolved = result.results.filter(row => row.findings.some(finding => finding.severity === 'unavailable')).length;
        if (unresolved && exceptionsAvailable) status(t('library.analysis.partial', { count: unresolved }));
        renderSummary(); renderCurrent();
        document.dispatchEvent(new Event('cl-review-change'));
    } catch (error) {
        current.state = current.signal.aborted ? 'cancelled' : 'failed';
        if (current.state === 'cancelled') byId('lqProgress').textContent = t("ui.cancelled-previous-results-retained");
        else { current.error = error.message; status(`Scan failed: ${current.error}. Previous results were retained.`); }
    }
    finally { if (controller === current) controller = null; byId('lqScan').disabled = false; byId('lqExperimental').disabled = false; byId('lqCancel').disabled = true; byId('lqCancel').hidden = byId('lqBar').hidden = true; byId('lqIssueView').inert = false; byId('lqInsightsView').inert = false; }
}
function renderSummary() {
    const categories = new Map();
    for (const item of entries) if (!item.accepted) categories.set(item.finding.code, (categories.get(item.finding.code) || 0) + 1);
    const select = byId('lqCategory'), previous = select.value;
    select.replaceChildren(new Option(clLocaleText("ui.all"), 'all'));
    for (const [code, count] of [...categories].sort((a,b) => a[0].localeCompare(b[0]))) select.add(new Option(`${code.replaceAll(/[-:]/g, ' ')} (${count})`, code));
    if ([...select.options].some(option => option.value === previous)) select.value = previous;
    const root = byId('lqSummary'); root.replaceChildren();
    const allCards = el('button', clLocaleText("ui.cards-cf6ebe07", { p0: (rows.length) }), 'lq-counter lq-counter-total');
    allCards.onclick = () => { byId('lqShowInsights').click(); selectAndReveal({ label: 'All cards', indices: rows.map((_, index) => index) }); }; root.append(allCards);
    for (const severity of ['error', 'warning', 'recommendation', 'unavailable']) {
        const count = entries.filter(e => e.finding.severity === severity && !e.accepted).length;
        const button = el('button', null, `lq-counter lq-counter-${severity}`);
        button.append(el('strong', String(count)), el('span', t('quality.severity.' + severity))); button.type = 'button';
        button.onclick = () => { byId('lqSeverity').value = severity; byId('lqShowIssues').click(); };
        root.append(button);
    }
    const worst = new Map();
    for (const entry of entries) if (!entry.accepted) {
        const avatar = entry.char.avatar, severity = entry.finding.severity;
        if (!worst.has(avatar) || rank[severity] < rank[worst.get(avatar)]) worst.set(avatar, severity);
    }
    const health = byId('lqHealth'); health.replaceChildren();
    for (const [label, severity] of [['No findings', null], ['Errors', 'error'], ['Warnings', 'warning'], ['Recommendations', 'recommendation'], ['Unavailable', 'unavailable']]) {
        const indices = []; rows.forEach((row, i) => { if ((worst.get(row.item.avatar) ?? null) === severity) indices.push(i); });
        if (!indices.length) continue;
        const segment = el('button', null, `lq-health-segment lq-health-${severity || 'clear'}`);
        segment.style.flexGrow = indices.length; segment.title = `${label}: ${indices.length}`; segment.setAttribute('aria-label', segment.title);
        segment.onclick = () => { byId('lqShowInsights').click(); selectAndReveal({label, indices}); };
        health.append(segment);
    }
}
function findingMessage(finding) {
    const [family, qualifier] = finding.code.split(':');
    let key = family;
    if (family === 'possible-content-duplicate') key = 'similar-text';
    if (family === 'source-address-unavailable') {
        if (finding.reason.endsWith('does not expose an address for local validation.')) key = 'source-address-missing';
        else if (finding.reason.endsWith('source address could not be checked by its URL parser.')) key = 'source-address-check';
    }
    const provider = qualifier ? CoreAPI.getProvider(qualifier)?.name || qualifier : undefined;
    const messageKey = 'quality.' + key;
    if (family === 'source-address-unavailable' && key !== family || finding.count !== undefined || qualifier === undefined ||
        family.endsWith('-identifier') || provider) {
        const translated = clLocaleText(messageKey, { field:qualifier, provider, count:finding.count });
        if (translated !== messageKey) return translated;
    }
    return finding.reason;
}

function renderIssues() {
    const severity = byId('lqSeverity').value, category = byId('lqCategory').value, accepted = byId('lqAccepted').checked;
    const filtered = entries.filter(e => (severity === 'all' || e.finding.severity === severity) && (category === 'all' || e.finding.code === category) && (accepted || !e.accepted));
    filtered.sort((a, b) => byId('lqSort').value === 'name' ? String(a.char.name || '').localeCompare(String(b.char.name || '')) : rank[a.finding.severity] - rank[b.finding.severity]);
    const root = byId('lqIssues'); root.replaceChildren();
    for (const item of paged(filtered)) {
        const row = el('article', null, 'lq-row'); const info = el('div');
        const severity = item.finding.severity;
        const badge = el('span', t('quality.severity.' + severity), 'lq-severity');
        badge.dataset.severity = severity;
        info.append(badge, el('strong', item.char.name || item.char.avatar || t('ui.unnamed-card-4e9b9cbf')), el('p', findingMessage(item.finding)));
        const actions = el('div', null, 'lq-row-actions');
        const open = el('button', item.finding.target === 'card' ? t("ui.open-card") : t("ui.open-field"), 'action-btn secondary'); open.onclick = () => goToCard(item.char, item.finding.target);
        const accept = el('button', item.accepted ? t("ui.undo-acceptance") : t("ui.accept-finding"), 'action-btn secondary');
        accept.disabled = !exceptionsAvailable || resultsStale;
        accept.onclick = async () => {
            accept.disabled = true;
            try { if (item.accepted) await store.remove(item.char.avatar, item.finding); else await store.accept(item.char.avatar, item.finding); item.accepted = !item.accepted; status('Finding updated.'); renderSummary(); renderIssues(); document.dispatchEvent(new Event('cl-review-change')); }
            catch (error) { status(`Could not save finding: ${error.message}`); accept.disabled = false; }
        };
        actions.append(open, accept); row.append(info, actions); root.append(row);
    }
    if (!filtered.length) root.append(el('p', t("ui.no-findings-in-this-view")));
}
async function renderInsights() {
    const epoch = ++insightEpoch, currentRows = rows;
    const root = byId('lqInsights'); root.replaceChildren();
    if (!hasScan) { root.append(el('p', t("ui.run-a-scan-to-see-insights"))); paged([]); return; }
    let stats = insightCache;
    if (!stats) {
        root.append(el('p', t("ui.preparing-insights")));
        byId('lqSelection').replaceChildren(); paged([]);
        try { stats = await aggregateInsightsAsync(currentRows.map(row => row.summary), { shouldCancel: () => epoch !== insightEpoch || rows !== currentRows }); }
        catch (error) { status(`Could not prepare insights: ${error.message}`); return; }
        if (!stats || epoch !== insightEpoch || rows !== currentRows) return;
        insightCache = stats; root.replaceChildren();
    }
    const totals = el('div', null, 'lq-controls');
    for (const [label, indices] of [['All cards', rows.map((_, index) => index)], ['Unavailable cards', stats.unavailable]]) {
        const button = el('button', `${label}: ${indices.length}`, 'lq-chip');
        button.onclick = () => { selectAndReveal({ label, indices }); };
        totals.append(button);
    }
    root.append(totals);
    const ranking = el('details', null, 'lq-metric'); ranking.open = true;
    ranking.append(el('summary', t("ui.most-common-findings")));
    const counts = new Map();
    for (const entry of entries) if (!entry.accepted) counts.set(entry.finding.code, (counts.get(entry.finding.code) || 0) + 1);
    for (const [code, count] of [...counts].sort((a,b) => b[1]-a[1]).slice(0, 8)) {
        const button = el('button', `${code.replaceAll(/[-:]/g, ' ')}: ${count}`, 'lq-chip');
        button.onclick = () => { byId('lqCategory').value = code; byId('lqSeverity').value = 'all'; byId('lqShowIssues').click(); };
        ranking.append(button);
    }
    if (!counts.size) ranking.append(el('p', t("ui.no-active-findings")));
    root.append(ranking);
    const duplicates = el('details', null, 'lq-metric'); duplicates.open = true; duplicates.append(el('summary', t("ui.duplicate-candidates")));
    for (const [label, groups] of [['Identical PNG groups', duplicateGroups.files], ['Matching card data groups', duplicateGroups.cardData], ['Matching text groups', duplicateGroups.exact], ['Similar name and author groups', duplicateGroups.probable], ...(contentEnabledAtScan ? [['Experimental content pairs (manual review)', duplicateGroups.content]] : [])]) {
        const indices = [...new Set(groups.flatMap(group => group.indexes))];
        const button = el('button', clLocaleText("ui.groups-cards-fe2a32a5", { p0: (label), p1: (groups.length), p2: (indices.length) }), 'lq-chip');
        button.onclick = () => { selectAndReveal({ label, groups }); };
        duplicates.append(button);
    }
    root.append(duplicates);
    for (const [name, map] of [['Sources', stats.sources], ['Authors', stats.creators], ['Tags', stats.tags], ['Added by month', stats.months], ['Card text size', stats.sizes], ['PNG file size', stats.fileSizes], ['Field coverage', stats.fields], ['Source link status', stats.linked]]) {
        const block = el('details', null, 'lq-metric'); block.open = ['Sources', 'Authors', 'Tags'].includes(name);
        block.append(el('summary', name));
        const sorted = [...map].sort((a, b) => b[1].length - a[1].length);
        const search = el('input', null, 'lq-search'); search.type = 'search'; search.placeholder = clLocaleText("ui.search-2f824d00", { p0: (name.toLowerCase()) }); search.setAttribute('aria-label', search.placeholder);
        const list = el('div', null, 'lq-metric-list');
        const draw = () => {
            list.replaceChildren();
            const filtered = sorted.filter(([label]) => String(label).toLocaleLowerCase().includes(search.value.toLocaleLowerCase()));
            const limit = metricLimits[name] || 10, max = sorted[0]?.[1].length || 1;
            for (const [label, indices] of filtered.slice(0, limit)) {
                const button = el('button', null, 'lq-bar-row');
                button.setAttribute('aria-label', `${label}: ${indices.length}`);
                const bar = el('span', null, 'lq-bar-track'), fill = el('span', null, 'lq-bar-fill'); fill.style.width = `${100 * indices.length / max}%`; bar.append(fill);
                button.append(el('span', label, 'lq-bar-label'), bar, el('strong', String(indices.length)));
                button.onclick = () => { selectAndReveal({ label: `${name}: ${label}`, indices }); };
                list.append(button);
            }
            if (filtered.length > limit) {
                const more = el('button', clLocaleText("ui.show-more-ff43e80e", { p0: (limit), p1: (filtered.length) }), 'lq-chip');
                more.onclick = () => { metricLimits[name] = limit + 10; draw(); }; list.append(more);
            }
            if (!filtered.length) list.append(el('p', t("ui.no-matching-values")));
        };
        search.oninput = () => { metricLimits[name] = 10; draw(); }; block.append(search, list); draw(); root.append(block);
    }
    renderSelection();
}
function selectAndReveal(next) {
    selection = next; page = 0; renderSelection();
    byId('lqSelection').scrollIntoView({ block: 'nearest' });
}
function renderSelection() {
    const root = byId('lqSelection'); root.replaceChildren();
    if (!selection) { paged([]); return; }
    root.append(el('h4', selection.label));
    if (selection.groups) {
        for (const group of paged(selection.groups)) {
            const box = el('div', null, 'lq-duplicate-group');
            const list = el('div'); let limit = 20, query = '';
            const draw = () => {
                list.replaceChildren();
                const matches = group.indexes.filter(index => String(rows[index].item.name || rows[index].item.avatar || '').toLowerCase().includes(query));
                for (const index of matches.slice(0, limit)) {
                    const char = rows[index].item, button = el('button', char.name || char.avatar || clLocaleText("ui.unnamed-card-4e9b9cbf"), 'lq-selection');
                    button.onclick = () => goToCard(char, 'card'); list.append(button);
                }
                if (matches.length > limit) {
                    const more = el('button', clLocaleText("ui.show-more-ff43e80e", { p0: (limit), p1: (matches.length) }), 'lq-chip');
                    more.onclick = () => { limit += 20; draw(); }; list.append(more);
                }
            };
            if (group.indexes.length > 20) {
                const search = el('input', null, 'lq-search'); search.type = 'search'; search.placeholder = t("ui.search-this-group"); search.setAttribute('aria-label', t("ui.search-this-duplicate-group"));
                search.oninput = () => { query = search.value.toLowerCase(); limit = 20; draw(); }; box.append(search);
            }
            box.append(list); draw(); root.append(box);
        }
        return;
    }
    for (const index of paged(selection.indices)) {
        const char = rows[index].item, button = el('button', char.name || char.avatar || clLocaleText("ui.unnamed-card-4e9b9cbf"), 'lq-selection');
        button.onclick = () => goToCard(char, 'card'); root.append(button);
    }
}
function renderCurrent() { if (byId('lqIssueView').hidden) renderInsights(); else renderIssues(); }
