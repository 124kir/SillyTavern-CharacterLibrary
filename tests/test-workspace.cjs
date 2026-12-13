// Owned synthetic test workspace. Never deletes pre-existing runs.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function checkSpace(dir, bytes) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('Invalid space estimate');
    const s = fs.statfsSync(dir, { bigint: true });
    const available = s.bavail * s.bsize;
    if (available < BigInt(bytes)) throw new Error(`Insufficient test space: need ${bytes}, available ${available}`);
}
function createWorkspace(kind, override) {
    const base = path.resolve(override || process.env.CL_TEST_TMP || os.tmpdir());
    fs.mkdirSync(base, { recursive: true });
    checkSpace(base, 2 * 1024 ** 3);
    // Crashed runs are only reported: a PID can be reused and metadata alone does
    // not authorize deletion of another process's or a user's files.
    for (const entry of fs.readdirSync(base, { withFileTypes:true })) {
        if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
        try {
            const previous = JSON.parse(fs.readFileSync(path.join(base, entry.name, '.cl-owned-run.json'), 'utf8'));
            if (previous.version !== 1 || previous.dataRemoved || !Number.isInteger(previous.pid)) continue;
            try { process.kill(previous.pid, 0); }
            catch (error) { if (error.code === 'ESRCH') console.warn(`Possibly interrupted synthetic run retained for review: ${path.join(base, entry.name)}`); }
        } catch { /* Not a recognized owned marker. Never delete it. */ }
    }
    const container = fs.mkdtempSync(path.join(base, `cl-${kind}-`));
    const id = randomUUID();
    const marker = path.join(container, '.cl-owned-run.json');
    const data = path.join(container, 'data');
    const reports = path.join(container, 'reports');
    fs.writeFileSync(marker, JSON.stringify({ version: 1, id, pid: process.pid, kind, created: new Date().toISOString() }), { flag:'wx' });
    fs.mkdirSync(data);
    fs.mkdirSync(reports);
    const identity = fs.lstatSync(data, { bigint:true });
    const dataReal = fs.realpathSync(data);
    console.log(`Synthetic test workspace: ${container}; reports: ${reports}`);
    function finish() {
        const info = JSON.parse(fs.readFileSync(marker, 'utf8'));
        const current = fs.lstatSync(data, { bigint:true });
        if (info.id !== id || current.isSymbolicLink() || !current.isDirectory() || current.ino !== identity.ino || current.dev !== identity.dev || fs.realpathSync(data) !== dataReal) {
            throw new Error(`Workspace ownership changed; data retained at ${data}`);
        }
        // Copy diagnostics without following directory links. Fail closed if copying fails.
        function preserve(dir, rel = '') {
            for (const ent of fs.readdirSync(dir, { withFileTypes:true })) {
                if (ent.isSymbolicLink()) continue;
                const next = path.join(rel, ent.name), source = path.join(dir, ent.name);
                if (ent.isDirectory()) preserve(source, next);
                else if (ent.isFile() && (ent.name === 'server.log' || /^_cl_tag_(?:steps|plan).*\.(?:json|jsonl)$/.test(ent.name) || (!rel && /^\d+\.json$/.test(ent.name)))) {
                    const target = path.join(reports, next);
                    fs.mkdirSync(path.dirname(target), { recursive:true });
                    fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
                }
            }
        }
        preserve(data);
        fs.rmSync(data, { recursive:true, maxRetries:3, retryDelay:100 });
        fs.writeFileSync(marker, JSON.stringify({ ...info, completed: new Date().toISOString(), dataRemoved:true }));
    }
    return { data, reports, container, finish, checkSpace: bytes => checkSpace(container, bytes) };
}
module.exports = { createWorkspace, checkSpace };
