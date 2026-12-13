/** Queue executor. Persist reservations before sending; never replay an uncertain request. */
export function createSummaryQueue({ store, loadCard, prepare, send, limits, parallel = 1, onChange = () => {} }) {
    let running = false, stop = null;
    let writes = Promise.resolve();
    function change(edit, index) {
        const job = writes.then(() => store.change(edit, index));
        writes = job.catch(() => {});
        return job.then(result => { onChange(); return result; });
    }

    async function recover() {
        return change(doc => {
            if (doc.state !== 'running' && !doc.items.some(item => item.state === 'sending')) return;
            for (const item of doc.items) {
                if (item.state === 'sending') {
                    item.state = 'uncertain';
                    item.error = 'Ответ потерян. Запрос мог быть оплачен.';
                }
            }
            doc.state = 'paused';
        });
    }

    async function run() {
        if (running) throw new Error('Queue is already running');
        running = true;
        stop = null;
        try {
            const snapshot = await store.read();
            if (snapshot.retryAfter > Date.now()) throw new Error('Дождитесь окончания Retry-After.');
            await change(doc => { doc.state = 'running'; doc.pauseReason = null; }, -1);
            const pending = snapshot.items.filter(item => item.state === 'pending');
            const positions = new Map(snapshot.items.map(({id}, index) => [id, index]));
            let cursor = 0, budgetWait = false;
            const exceeds = doc => (limits.cost != null && doc.reservedCost > limits.cost + 1e-12) ||
                (limits.tokens != null && doc.reservedTokens > limits.tokens);
            const entryFor = (doc, id) => doc.items[positions.get(id)];
            async function worker() {
                while (!stop && !budgetWait && cursor < pending.length) {
                    const item = pending[cursor++];
                    const index = positions.get(item.id);
                    let prepared;
                    try { prepared = await prepare(await loadCard(item.id), item); }
                    catch {
                        await change(doc => Object.assign(entryFor(doc,item.id), {state:'failed',error:'Не удалось прочитать карточку или подготовить запрос.'}), index);
                        continue;
                    }
                    const claimed = await change(doc => {
                        const entry = entryFor(doc,item.id);
                        if (stop || budgetWait || doc.state !== 'running') return false;
                        const existing = doc.records?.[item.id];
                        if (prepared.skip || existing?.manual || (existing && existing.hash === prepared.hash && existing.language === prepared.language)) {
                            entry.state = 'skipped';
                            return false;
                        }
                        if (!Number.isFinite(prepared.tokens) || prepared.tokens < 0 ||
                            prepared.cost != null && (!Number.isFinite(prepared.cost) || prepared.cost < 0)) throw new Error('Недопустимый резерв запроса.');
                        if ((limits.requests != null && (doc.requests || 0) + 1 > limits.requests)
                            || (limits.tokens != null && (doc.reservedTokens || 0) + prepared.tokens > limits.tokens)
                            || (limits.cost != null && (prepared.cost == null || (doc.reservedCost || 0) + prepared.cost > limits.cost + 1e-12))) {
                            budgetWait = true;
                            return false;
                        }
                        doc.requests = (doc.requests || 0) + 1;
                        doc.reservedTokens = (doc.reservedTokens || 0) + prepared.tokens;
                        doc.reservedCost = (doc.reservedCost || 0) + (prepared.cost || 0);
                        Object.assign(entry,{state:'sending',error:null});
                        return true;
                    }, index);
                    if (claimed !== true) continue;
                    let result, failure;
                    try { result = await send(prepared, item); }
                    catch (error) {
                        failure = error;
                        if (failure.retryAfter != null || !failure.definite || failure.stop) stop ||= 'paused';
                    }
                    await change(doc => {
                        const entry = entryFor(doc,item.id);
                        const usage = result?.usage ?? failure?.usage;
                        for (const key of ['input','output','reasoning','cost']) {
                            if (usage?.[key] != null) {
                                doc.usage ??= {};
                                doc.usage[key] = (doc.usage[key] || 0) + usage[key];
                            }
                        }
                        const cost = usage?.cost ?? usage?.estimatedCost;
                        if (cost != null) doc.reservedCost = Math.max(0, doc.reservedCost + cost - (prepared.cost || 0));
                        if (usage?.input != null && usage?.output != null) {
                            doc.reservedTokens = Math.max(0, doc.reservedTokens + usage.input + usage.output - prepared.tokens);
                        }
                        if (exceeds(doc)) {
                            budgetWait = true;
                            doc.state = 'paused';
                            doc.pauseReason = 'budget-overrun';
                            doc.overrun = Math.max(doc.overrun ?? 0, (doc.reservedCost || 0) - (limits.cost ?? Infinity));
                        }
                        if (!failure) {
                            if (doc.records) doc.records[item.id] = result;
                            entry.state = 'done';
                            return;
                        }
                        entry.state = failure.definite ? 'failed' : 'uncertain';
                        entry.error = String(failure.message || failure).slice(0,200);
                        if (failure.retryAfter != null) doc.retryAfter = Math.max(doc.retryAfter || 0, failure.retryAfter);
                        if (failure.retryAfter != null || !failure.definite || failure.stop) {
                            doc.state = 'paused';
                            if (doc.pauseReason !== 'budget-overrun') doc.pauseReason = failure.retryAfter != null ? 'rate-limit' : failure.stop || 'uncertain';
                        }
                    }, index);
                }
            }
            const workers = await Promise.allSettled(Array.from({length:parallel}, () => worker().catch(error => {
                stop ||= 'paused';
                throw error;
            })));
            const error = workers.find(result => result.status === 'rejected');
            if (error) throw error.reason;
            await change(doc => {
                if (stop === 'cancelled') doc.state = 'cancelled';
                else if (doc.state === 'running') {
                    doc.state = stop || budgetWait ? 'paused' : 'complete';
                    if (budgetWait) doc.pauseReason = 'budget';
                }
            }, -1);
        } finally { running = false; onChange(); }
    }
    return { run, recover, pause() { stop ||= 'paused'; }, cancel() { stop = 'cancelled'; }, get running() { return running; } };
}
