const fs = require('node:fs');
const cp = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const git = (...args) => cp.execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const tree = process.argv[2];
if (process.argv.length > 3 || (tree && !/^[a-f0-9]{40,64}$/.test(tree))) { console.error('Usage: node tools/check-public.cjs [commit-or-tree-sha]'); process.exit(2); }
const entries = tree ? git('ls-tree', '-rz', '--full-tree', tree).split('\0').filter(Boolean).map(s => { const m = /^(\d+) (\w+) ([a-f0-9]+)\t([\s\S]+)$/.exec(s); if (!m || m[2] !== 'blob' || m[1] === '120000') throw Error('Unsupported tree entry'); return { name: m[4], object: m[3] }; }) : git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean).map(name => ({ name }));
const blockedName = /(^|\/)(?:AGENTS\.md|[^/]*(?:ROADMAP|AUDIT|_REPORT|_ACCEPTANCE)[^/]*\.md|ACCEPTANCE\.md|PROJECT_STATUS\.md|TEST_MATRIX\.md|VISUAL_TEST_MATRIX\.md|SECURITY_REVIEW\.md|MANUAL_VALIDATION\.md|AI_CHARACTER_FINDER_QUALITY\.md|DUPLICATE_QUALITY_BENCHMARK\.md|RECOMMENDATION_QUALITY\.md|GITHUB_RELEASE_DRAFT\.md|\.env(?:\..*)?|[^/]+\.(?:log|tmp|bak|sqlite3?|dmp))$/i;
const tests = [
 ['private key', new RegExp('-----BEGIN (?:RSA |EC |OPENSSH )?' + 'PRIVATE KEY-----')],
 ['credential token', new RegExp('(?:ghp_|github_pat_|sk-proj-)' + '[A-Za-z0-9_]{20,}')],
 ['personal Windows path', new RegExp('[A-Za-z]:[\\\\/](?:Users|Пользователи)[\\\\/][^\\\\/\\s]+', 'i')],
];
let failures = 0;
for (const {name, object} of entries) {
 if (!tree && !fs.existsSync(path.join(root, name))) continue;
 if (name !== 'release/windows/PERSONAL_ACCEPTANCE.md' && blockedName.test(name)) { console.error(`Blocked path: ${name}`); failures++; continue; }
 let data;
 try { data = tree ? cp.execFileSync('git', ['cat-file','blob',object], {cwd:root, maxBuffer:32*1024*1024}) : fs.readFileSync(path.join(root,name)); }
 catch (err) { if (!tree && err.code === 'ENOENT') continue; throw err; }
 if (data.includes(0)) continue;
 const content = data.toString('utf8');
 for (const [label, pattern] of tests) if (pattern.test(content)) { console.error(`${label}: ${name}`); failures++; }
 if (/\.md$/i.test(name) && new RegExp('(?:Project\\s+Sigma|SIGMA_'+'ADOPTION|SIGMA_'+'COMPARATIVE)', 'i').test(content)) { console.error(`Internal comparison: ${name}`); failures++; }
}
if (failures) { console.error(`Public check failed: ${failures} finding(s). Review locally; never print secrets.`); process.exit(1); }
console.log(`Public check passed (${entries.length} paths). Review content and history separately.`);
