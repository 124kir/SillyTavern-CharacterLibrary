const cp = require('node:child_process');
const root = require('node:path').resolve(process.env.CL_PUBLIC_CHECK_ROOT || require('node:path').resolve(__dirname, '..'));
const sha = process.argv[2];
if (!/^[a-f0-9]{40,64}$/.test(sha || '')) throw Error('Expected commit SHA');
const run = (args, input, encoding) => cp.execFileSync('git', args, {cwd:root, input, encoding, maxBuffer:512*1024*1024});
const blocked = /(^|\/)(?:AGENTS\.md|[^/]*(?:ROADMAP|AUDIT|_REPORT|_ACCEPTANCE)[^/]*\.md|ACCEPTANCE\.md|PROJECT_STATUS\.md|TEST_MATRIX\.md|VISUAL_TEST_MATRIX\.md|SECURITY_REVIEW\.md|MANUAL_VALIDATION\.md|AI_CHARACTER_FINDER_QUALITY\.md|DUPLICATE_QUALITY_BENCHMARK\.md|RECOMMENDATION_QUALITY\.md|GITHUB_RELEASE_DRAFT\.md|\.env(?:\..*)?|[^/]+\.(?:log|tmp|bak|sqlite3?|dmp))$/i;
const paths = new Set(run(['log','-m','--full-history','--format=','--name-only',sha], null, 'utf8').split('\n').filter(Boolean));
let failures = 0;
for (const name of paths) if (name !== 'release/windows/PERSONAL_ACCEPTANCE.md' && blocked.test(name)) { console.error('Blocked historical path:', name); failures++; }
const ids = run(['rev-list','--objects','--no-object-names',sha], null, 'utf8');
const details = run(['cat-file','--batch-check=%(objectname) %(objecttype) %(objectsize)'], ids, 'utf8');
const blobs = details.split('\n').filter(s => / blob \d+$/.test(s)).map(s => s.split(' ')[0]);
const raw = run(['cat-file','--batch'], blobs.join('\n')+'\n');
const patterns = [ ['private key',new RegExp('-----BEGIN (?:RSA |EC |OPENSSH )?'+'PRIVATE KEY-----')], ['credential token',new RegExp('(?:ghp_|github_pat_|sk-proj-)'+'[A-Za-z0-9_]{20,}')], ['personal Windows path',new RegExp('[A-Za-z]:[\\\\/](?:Users|Пользователи)[\\\\/][^\\\\/\\s]+','i')], ['internal comparison',new RegExp('(?:Project\\s+Sigma|SIGMA_'+'ADOPTION|SIGMA_'+'COMPARATIVE)','i')] ];
let offset=0;
for (const oid of blobs) {
 const end=raw.indexOf(10,offset); if (end<0) throw Error('Invalid git batch header');
 const header=raw.subarray(offset,end).toString().split(' '); if (header[0]!==oid || header[1]!=='blob') throw Error('Invalid git blob');
 const size=Number(header[2]); const data=raw.subarray(end+1,end+1+size); offset=end+1+size+1;
 if (data.includes(0)) continue;
 const content=data.toString('utf8');
 for (const [label,pattern] of patterns) if (pattern.test(content)) { console.error(label+': historical blob '+oid); failures++; }
}
if(failures) { console.error('Historical public check failed:',failures); process.exit(1); }
console.log(`Historical public check passed (${paths.size} paths, ${blobs.length} blobs).`);
