// cl-helper: SillyTavern server plugin for Character Library
//
// Provides profile-scoped library operations and thumbnails.

import { createHash, randomUUID } from 'node:crypto';
import { join, resolve, sep, dirname } from 'node:path';
import { existsSync, mkdirSync, readdirSync, readFileSync, lstatSync, realpathSync, openSync, writeFileSync, fsyncSync, closeSync, renameSync, unlinkSync } from 'node:fs';
import { stat, lstat, readFile, writeFile, rename, unlink, readdir, open } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const info = {
    id: 'cl-helper',
    name: 'Character Library Helper',
    description: 'Local library operations for the Character Library extension.',
};

let _runningVersion = 'unknown';
try {
    const pkg = JSON.parse(readFileSync(join(__dirname, 'package.json'), 'utf-8'));
    if (pkg?.version) _runningVersion = String(pkg.version);
} catch {}

// Detect symlink/junction; on Windows ESM resolves junctions at load so __dirname is the target, also check the canonical plugins path.
let _isLinkedInstall = false;
const _pathEq = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
try {
    if (lstatSync(__dirname).isSymbolicLink()) _isLinkedInstall = true;
} catch {}
if (!_isLinkedInstall) {
    try {
        const real = realpathSync(__dirname);
        if (real && !_pathEq(real, __dirname)) _isLinkedInstall = true;
    } catch {}
}
if (!_isLinkedInstall) {
    try {
        const pluginPath = resolve(process.cwd(), 'plugins', 'cl-helper');
        const st = lstatSync(pluginPath);
        if (st.isSymbolicLink()) {
            _isLinkedInstall = true;
        } else {
            const real = realpathSync(pluginPath);
            if (real && !_pathEq(real, pluginPath)) _isLinkedInstall = true;
        }
    } catch {}
}

// =============================================================================
// Gallery thumbnails
// =============================================================================

const THUMB_QUALITY = 82;
const THUMB_MAX_SIZE = 1024;
// only types the loaded Jimp decoders handle; anything else 400s instead of decode-500ing
const THUMB_EXTENSIONS = /\.(png|jpe?g|webp|gif)$/i;
const THUMB_CONCURRENCY = 2;
const THUMB_MAX_FILE_BYTES = 50 * 1024 * 1024;   // 50 MB on-disk
// PNG-only avatar route: the pixel cap is the real RAM gate, so a detailed tall avatar (legitimately >50 MB on disk) gets a higher byte pre-filter than the multi-format gallery route
const AVATAR_THUMB_MAX_FILE_BYTES = 256 * 1024 * 1024;  // 256 MB on-disk
const THUMB_MAX_PIXELS = 150_000_000;            // ~150 MP (decoded RAM ~600 MB worst case)
const THUMB_HEADER_PEEK_BYTES = 65536;           // 64 KB scan for JPEG SOF

/**
 * Peek image dimensions without decoding. Returns {w, h} when known, null otherwise.
 * Handles PNG (IHDR at fixed offset), GIF (LSD), and JPEG (scan first 64KB for SOF).
 * WebP/AVIF/TIFF/BMP fall through to the file-size cap.
 */
async function peekImageDimensions(filePath) {
    let fh;
    try {
        fh = await open(filePath, 'r');
        const buf = Buffer.alloc(THUMB_HEADER_PEEK_BYTES);
        const { bytesRead } = await fh.read(buf, 0, THUMB_HEADER_PEEK_BYTES, 0);
        if (bytesRead < 16) return null;

        // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width/height at bytes 16..23 (BE uint32)
        if (bytesRead >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) {
            return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
        }

        // GIF: "GIF87a"/"GIF89a", logical screen width/height at bytes 6..9 (LE uint16)
        if (bytesRead >= 10 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
            return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
        }

        // JPEG: starts FF D8; scan markers for SOF0/1/2 (FF C0/C1/C2)
        if (bytesRead >= 4 && buf[0] === 0xFF && buf[1] === 0xD8) {
            let i = 2;
            while (i + 9 < bytesRead) {
                if (buf[i] !== 0xFF) { i++; continue; }
                let marker = buf[i + 1];
                // skip padding 0xFF bytes
                while (marker === 0xFF && i + 2 < bytesRead) { i++; marker = buf[i + 1]; }
                if (marker === 0xD8 || marker === 0xD9) { i += 2; continue; }
                // SOF0/1/2/3/5/6/7/9..11/13..15 carry dimensions; SOF4/8/12 are not frame headers
                if ((marker >= 0xC0 && marker <= 0xCF) && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) {
                    if (i + 9 >= bytesRead) return null;
                    const h = buf.readUInt16BE(i + 5);
                    const w = buf.readUInt16BE(i + 7);
                    return { w, h };
                }
                // Other markers carry length at next 2 bytes (BE)
                const segLen = buf.readUInt16BE(i + 2);
                if (segLen < 2) return null;
                i += 2 + segLen;
            }
        }

        return null;
    } catch {
        return null;
    } finally {
        if (fh) await fh.close().catch(() => {});
    }
}

let _Jimp = null;
let _imagesDir = null;
let _charactersDir = null;
let _thumbsReady = false;
let _thumbActive = 0;
let _thumbQueue = [];

function _thumbSemaphore() {
    if (_thumbActive < THUMB_CONCURRENCY) {
        _thumbActive++;
        return Promise.resolve();
    }
    return new Promise(resolve => _thumbQueue.push(resolve));
}

function _thumbRelease() {
    if (_thumbQueue.length > 0) {
        _thumbQueue.shift()();
    } else {
        _thumbActive--;
    }
}

// Single guaranteed release; a throw after a manual release used to double-release and corrupt the counter.
async function withThumbSlot(fn) {
    await _thumbSemaphore();
    try {
        return await fn();
    } finally {
        _thumbRelease();
    }
}

function resolveImagesDir() {
    const dataDir = resolve(globalThis.DATA_ROOT || join(process.cwd(), 'data'));
    if (!existsSync(dataDir)) return null;

    const defaultPath = join(dataDir, 'default-user', 'user', 'images');
    if (existsSync(defaultPath)) return defaultPath;

    try {
        for (const entry of readdirSync(dataDir, { withFileTypes: true })) {
            if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.startsWith('_')) continue;
            const candidate = join(dataDir, entry.name, 'user', 'images');
            if (existsSync(candidate)) return candidate;
        }
    } catch {}

    return null;
}

function resolveCharactersDir() {
    // ST's USER_DIRECTORY_TEMPLATE puts `characters` at the user root (data/<user>/characters),
    // NOT under user/ like gallery images (data/<user>/user/images).
    const dataDir = resolve(globalThis.DATA_ROOT || join(process.cwd(), 'data'));
    if (!existsSync(dataDir)) return null;

    const defaultPath = join(dataDir, 'default-user', 'characters');
    if (existsSync(defaultPath)) return defaultPath;

    try {
        for (const entry of readdirSync(dataDir, { withFileTypes: true })) {
            if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.startsWith('_')) continue;
            const candidate = join(dataDir, entry.name, 'characters');
            if (existsSync(candidate)) return candidate;
        }
    } catch {}

    return null;
}

// resolve() to absolute: a relative DATA_ROOT (eg. ./data) fails the routes' absolute-path startsWith guard and 403s
function imagesDirForReq(req) {
    const dir = req.user?.directories?.userImages || _imagesDir;
    return dir ? resolve(dir) : null;
}
function charactersDirForReq(req) {
    const dir = req.user?.directories?.characters || _charactersDir;
    return dir ? resolve(dir) : null;
}
function avatarThumbDirForReq(req) {
    const charactersDir = charactersDirForReq(req);
    return charactersDir ? join(charactersDir, '..', 'cl_avatar_thumbs') : null;
}

async function initImageLib() {
    const stModules = join(process.cwd(), 'node_modules');
    const stImport = async (pkg) => {
        const pj = JSON.parse(await readFile(join(stModules, pkg, 'package.json'), 'utf8'));
        const entry = pj.exports?.['.']?.import?.default || pj.module || 'index.js';
        return import(pathToFileURL(join(stModules, pkg, entry)).href);
    };

    try {
        const { createJimp } = await stImport('@jimp/core');
        const jpeg = (await stImport('@jimp/wasm-jpeg')).default;
        const png = (await stImport('@jimp/wasm-png')).default;
        const resize = await stImport('@jimp/plugin-resize');
        const crop = await stImport('@jimp/plugin-crop');
        const cover = await stImport('@jimp/plugin-cover');

        const formats = [jpeg, png];
        try { formats.push((await stImport('@jimp/wasm-webp')).default); } catch (e) { console.log('[cl-helper] webp not available:', e.message); }
        try { formats.push((await stImport('@jimp/js-gif')).default); } catch (e) { console.log('[cl-helper] gif not available:', e.message); }

        _Jimp = createJimp({
            plugins: [resize.methods, crop.methods, cover.methods],
            formats,
        });
        return true;
    } catch (err) {
        console.log('[cl-helper] jimp not available:', err.message);
        return false;
    }
}

function registerThumbnailRoutes(router) {
    router.get('/gallery-thumb/:folder/:file', async (req, res) => {
        if (!_Jimp || !_imagesDir) {
            return res.status(503).json({ error: 'Thumbnails not available' });
        }

        const { folder, file } = req.params;
        const size = Math.min(Math.max(parseInt(req.query.s) || 384, 64), THUMB_MAX_SIZE);

        const imagesDir = imagesDirForReq(req);
        if (!imagesDir) {
            return res.status(503).json({ error: 'Thumbnails not available' });
        }

        // Block path separators only; benign filenames can legitimately contain ".." (eg. ellipsis).
        // The resolve + startsWith check below catches any traversal that survives this.
        if (!folder || !file
            || folder.includes('/') || folder.includes('\\')
            || file.includes('/') || file.includes('\\')) {
            return res.status(400).json({ error: 'Invalid path' });
        }

        if (!THUMB_EXTENSIONS.test(file)) {
            return res.status(400).json({ error: 'Unsupported file type' });
        }

        const originalPath = resolve(imagesDir, folder, file);
        if (!originalPath.startsWith(imagesDir + sep)) {
            return res.status(403).json({ error: 'Access denied' });
        }

        let origStat;
        try {
            origStat = await stat(originalPath);
        } catch {
            console.log(`[cl-helper] 404: ${originalPath}`);
            return res.status(404).json({ error: 'Not found' });
        }

        if (origStat.size > THUMB_MAX_FILE_BYTES) {
            console.log(`[cl-helper] thumb rejected (file too large ${origStat.size}): ${folder}/${file}`);
            return res.status(413).json({ error: 'Image too large' });
        }

        const dims = await peekImageDimensions(originalPath);
        if (dims && (dims.w * dims.h) > THUMB_MAX_PIXELS) {
            console.log(`[cl-helper] thumb rejected (dimensions ${dims.w}x${dims.h}): ${folder}/${file}`);
            return res.status(413).json({ error: 'Image dimensions too large' });
        }

        const cacheFolder = join(imagesDir, '..', 'cl_thumbs', folder);
        const cachePath = join(cacheFolder, `${file}_${size}.jpg`);

        try {
            const cacheStat = await stat(cachePath);
            if (cacheStat.mtimeMs > origStat.mtimeMs) {
                res.set('Content-Type', 'image/jpeg');
                res.set('Cache-Control', 'public, max-age=86400');
                return res.send(await readFile(cachePath));
            }
        } catch { /* cache miss */ }

        try {
            const buffer = await withThumbSlot(async () => {
                const image = await _Jimp.read(originalPath);
                image.cover({ w: size, h: size });
                return image.getBuffer('image/jpeg', { quality: THUMB_QUALITY, jpegColorSpace: 'ycbcr' });
            });

            mkdirSync(cacheFolder, { recursive: true });
            writeFile(cachePath, buffer).catch(() => {});

            res.set('Content-Type', 'image/jpeg');
            res.set('Cache-Control', 'public, max-age=86400');
            res.send(buffer);
        } catch (err) {
            console.error(`[cl-helper] Thumb error ${folder}/${file}:`, err.message);
            res.status(500).json({ error: 'Generation failed' });
        }
    });

    router.post('/gallery-thumb-cleanup/:folder', (req, res) => {
        const imagesDir = imagesDirForReq(req);
        if (!imagesDir) {
            return res.status(503).json({ error: 'Thumbnails not available' });
        }

        const { folder } = req.params;
        if (!folder || folder.includes('/') || folder.includes('\\')) {
            return res.status(400).json({ error: 'Invalid folder' });
        }

        const cacheDir = join(imagesDir, '..', 'cl_thumbs');
        const cacheFolder = resolve(cacheDir, folder);
        if (!cacheFolder.startsWith(cacheDir + sep)) {
            return res.status(403).json({ error: 'Access denied' });
        }

        try {
            if (existsSync(cacheFolder)) {
                rmSync(cacheFolder, { recursive: true, force: true });
                console.log(`[cl-helper] Cleaned thumb cache: ${folder}`);
                res.json({ ok: true, deleted: true });
            } else {
                res.json({ ok: true, deleted: false });
            }
        } catch (err) {
            console.error(`[cl-helper] Cache cleanup error ${folder}:`, err.message);
            res.status(500).json({ error: 'Cleanup failed' });
        }
    });

    // Avatar thumbnail: aspect-preserving JPEG resize of a character PNG.
    // ST's built-in /thumbnail?type=avatar serves 96x144 which is too small
    // for retina-DPR mobile grids; we serve a larger one (default 512w) with
    // our own jimp pipeline + on-disk cache.
    router.get('/avatar-thumb/:file', async (req, res) => {
        const charactersDir = charactersDirForReq(req);
        if (!_Jimp || !charactersDir) {
            return res.status(503).json({ error: 'Avatar thumbnails not available' });
        }

        const { file } = req.params;
        const size = Math.min(Math.max(parseInt(req.query.s) || 512, 64), THUMB_MAX_SIZE);

        if (!file || file.includes('/') || file.includes('\\')) {
            return res.status(400).json({ error: 'Invalid path' });
        }
        if (!/\.png$/i.test(file)) {
            return res.status(400).json({ error: 'Unsupported file type' });
        }

        const originalPath = resolve(charactersDir, file);
        if (!originalPath.startsWith(charactersDir + sep)) {
            return res.status(403).json({ error: 'Access denied' });
        }

        let origStat;
        try {
            origStat = await stat(originalPath);
        } catch {
            return res.status(404).json({ error: 'Not found' });
        }

        if (origStat.size > AVATAR_THUMB_MAX_FILE_BYTES) {
            return res.status(413).json({ error: 'Image too large' });
        }

        const dims = await peekImageDimensions(originalPath);
        if (dims && (dims.w * dims.h) > THUMB_MAX_PIXELS) {
            console.log(`[cl-helper] avatar thumb rejected (dimensions ${dims.w}x${dims.h}): ${file}`);
            return res.status(413).json({ error: 'Image dimensions too large' });
        }

        const avatarThumbDir = avatarThumbDirForReq(req);
        const cachePath = join(avatarThumbDir, `${file}_${size}.jpg`);

        try {
            const cacheStat = await stat(cachePath);
            if (cacheStat.mtimeMs > origStat.mtimeMs) {
                res.set('Content-Type', 'image/jpeg');
                res.set('Cache-Control', 'public, max-age=86400');
                return res.send(await readFile(cachePath));
            }
        } catch { /* cache miss */ }

        try {
            const buffer = await withThumbSlot(async () => {
                const image = await _Jimp.read(originalPath);
                // Match .char-card aspect (2:3) so browser object-fit: cover is a no-op and doesnt double-crop.
                image.cover({ w: size, h: Math.round(size * 1.5) });
                return image.getBuffer('image/jpeg', { quality: THUMB_QUALITY, jpegColorSpace: 'ycbcr' });
            });

            mkdirSync(avatarThumbDir, { recursive: true });
            writeFile(cachePath, buffer).catch(() => {});

            res.set('Content-Type', 'image/jpeg');
            res.set('Cache-Control', 'public, max-age=86400');
            res.send(buffer);
        } catch (err) {
            console.error(`[cl-helper] Avatar thumb error ${file}:`, err.message);
            res.status(500).json({ error: 'Generation failed' });
        }
    });

    router.get('/avatar-thumb-stats', async (req, res) => {
        const avatarThumbDir = avatarThumbDirForReq(req);
        if (!avatarThumbDir) {
            return res.json({ count: 0, bytes: 0, available: false });
        }
        try {
            if (!existsSync(avatarThumbDir)) return res.json({ count: 0, bytes: 0, available: true });
            const entries = readdirSync(avatarThumbDir);
            let bytes = 0;
            for (const name of entries) {
                try {
                    const s = await stat(join(avatarThumbDir, name));
                    if (s.isFile()) bytes += s.size;
                } catch { /* skip */ }
            }
            res.json({ count: entries.length, bytes, available: true });
        } catch (err) {
            console.error('[cl-helper] Avatar thumb stats error:', err.message);
            res.status(500).json({ error: 'Stats failed' });
        }
    });

    router.post('/avatar-thumb-cleanup', (req, res) => {
        const avatarThumbDir = avatarThumbDirForReq(req);
        if (!avatarThumbDir) {
            return res.status(503).json({ error: 'Avatar thumbnails not available' });
        }
        try {
            let deleted = 0;
            if (existsSync(avatarThumbDir)) {
                deleted = readdirSync(avatarThumbDir).length;
                rmSync(avatarThumbDir, { recursive: true, force: true });
                console.log(`[cl-helper] Purged avatar thumb cache (${deleted} files)`);
            }
            res.json({ ok: true, deleted });
        } catch (err) {
            console.error('[cl-helper] Avatar thumb cleanup error:', err.message);
            res.status(500).json({ error: 'Cleanup failed' });
        }
    });

    // Populate runs as a background job: client kicks it off, polls /populate-status
    // for progress. Sequential + setImmediate yield between each thumb keeps ST's
    // event loop responsive (jimp's PNG decode is synchronous on the main thread).
    router.post('/avatar-thumb-populate', async (req, res) => {
        const charactersDir = charactersDirForReq(req);
        const avatarThumbDir = avatarThumbDirForReq(req);
        if (!_Jimp || !charactersDir || !avatarThumbDir) {
            return res.status(503).json({ error: 'Avatar thumbnails not available' });
        }
        if (_populateJob && _populateJob.running) {
            return res.status(409).json({ error: 'Populate already running', job: _populateJob });
        }
        const size = Math.min(Math.max(parseInt(req.query.s) || 512, 64), THUMB_MAX_SIZE);

        let files;
        try {
            files = readdirSync(charactersDir).filter(f => /\.png$/i.test(f));
        } catch (err) {
            return res.status(500).json({ error: 'Failed to read characters directory' });
        }

        mkdirSync(avatarThumbDir, { recursive: true });
        runAvatarPopulateJob(size, files, charactersDir, avatarThumbDir).catch(err => {
            console.error('[cl-helper] populate job crashed:', err.message);
            if (_populateJob) { _populateJob.running = false; _populateJob.finishedAt = Date.now(); }
        });
        res.json({ started: true, total: files.length, size });
    });

    router.get('/avatar-thumb-populate-status', (req, res) => {
        res.json(_populateJob || { running: false, total: 0, processed: 0, generated: 0, skipped: 0, failed: 0 });
    });
}

let _populateJob = null;

async function runAvatarPopulateJob(size, files, charactersDir, avatarThumbDir) {
    _populateJob = {
        running: true,
        total: files.length,
        processed: 0,
        generated: 0,
        skipped: 0,
        failed: 0,
        size,
        startedAt: Date.now(),
        finishedAt: null,
    };

    for (const file of files) {
        const originalPath = resolve(charactersDir, file);
        const cachePath = join(avatarThumbDir, `${file}_${size}.jpg`);

        try {
            const origStat = await stat(originalPath);
            const dims = origStat.size > AVATAR_THUMB_MAX_FILE_BYTES ? null : await peekImageDimensions(originalPath);
            if (origStat.size > AVATAR_THUMB_MAX_FILE_BYTES) {
                console.warn(`[cl-helper] Avatar thumb populate skipped (over ${Math.round(AVATAR_THUMB_MAX_FILE_BYTES / 1024 / 1024)} MB cap, ${(origStat.size / 1024 / 1024).toFixed(1)} MB): ${file}`);
                _populateJob.failed++;
            } else if (dims && (dims.w * dims.h) > THUMB_MAX_PIXELS) {
                console.warn(`[cl-helper] Avatar thumb populate skipped (dimensions ${dims.w}x${dims.h}): ${file}`);
                _populateJob.failed++;
            } else {
                let needs = true;
                try {
                    const cacheStat = await stat(cachePath);
                    if (cacheStat.mtimeMs > origStat.mtimeMs) { _populateJob.skipped++; needs = false; }
                } catch { /* cache miss */ }
                if (needs) {
                    try {
                        const buffer = await withThumbSlot(async () => {
                            const image = await _Jimp.read(originalPath);
                            image.cover({ w: size, h: Math.round(size * 1.5) });
                            return image.getBuffer('image/jpeg', { quality: THUMB_QUALITY, jpegColorSpace: 'ycbcr' });
                        });
                        await writeFile(cachePath, buffer);
                        _populateJob.generated++;
                    } catch (err) {
                        console.warn(`[cl-helper] Avatar thumb populate failed for ${file}:`, err.message);
                        _populateJob.failed++;
                    }
                }
            }
        } catch (err) {
            console.warn(`[cl-helper] Avatar thumb populate failed for ${file} (stat):`, err.message);
            _populateJob.failed++;
        }

        _populateJob.processed++;
        // Yield back to the event loop between every thumb so other ST requests still get serviced during a long populate.
        await new Promise(r => setImmediate(r));
    }

    _populateJob.running = false;
    _populateJob.finishedAt = Date.now();
    console.log(`[cl-helper] Avatar thumb populate done: ${_populateJob.generated} new, ${_populateJob.skipped} cached, ${_populateJob.failed} failed (size ${size})`);
}

// =============================================================================
// Plugin entry
// =============================================================================

/**
 * @param {import('express').Router} router
 */
// Files installed by /self-update. Add here if the bundle grows; nothing else lands on disk.
const _SELF_UPDATE_FILES = ['package.json', 'index.js'];
const _SELF_UPDATE_MAX_BYTES = 2 * 1024 * 1024;
const _SELF_UPDATE_VERSION_RE = /^[\w.\-+]{1,32}$/;
const _SELF_UPDATE_REPOSITORY = 'https://github.com/124kir/SillyTavern-CharacterLibrary';
let _selfUpdateInFlight = false;

function isForkHelperPackage(pkg) {
    return pkg?.name === 'cl-helper'
        && pkg.repository === _SELF_UPDATE_REPOSITORY
        && typeof pkg.characterLibraryVersion === 'string'
        && _SELF_UPDATE_VERSION_RE.test(pkg.characterLibraryVersion)
        && typeof pkg.version === 'string'
        && _SELF_UPDATE_VERSION_RE.test(pkg.version);
}

// Find bundled cl-helper dirs under the requesting user's extensions folder; scoping to the active user disambiguates multi-user setups.
async function findBundledClHelperDirs(userExtDir) {
    if (!userExtDir) return [];
    let extNames;
    try { extNames = await readdir(userExtDir); }
    catch { return []; }
    const matches = [];
    for (const ext of extNames) {
        const candidate = join(userExtDir, ext, 'extras', 'cl-helper');
        try {
            const pkgContent = await readFile(join(candidate, 'package.json'), 'utf-8');
            const pkg = JSON.parse(pkgContent);
            if (!isForkHelperPackage(pkg)) continue;
            const manifest = JSON.parse(await readFile(join(userExtDir, ext, 'manifest.json'), 'utf-8'));
            if (manifest.version === pkg.characterLibraryVersion) {
                matches.push({ path: candidate, extensionVersion: manifest.version });
            }
        } catch {}
    }
    return matches;
}

const LIBRARY_STORAGE_KEYS = new Map([
    ['_cl_smart_collections.json', 'collections'],
    ['_cl_saved_for_later.json', 'bookmarks'],
]);
const LIBRARY_STORAGE_LIMIT = 2_000_000;
const DUPLICATE_REVIEW_LIMIT = 8_000_000;

function writeLibraryStorage(req, res, reviewGuard = null) {
    const { expected, data } = req.body || {};
    const name = reviewGuard ? '_cl_duplicate_review.json' : req.body?.name;
    const key = reviewGuard ? 'reviews' : LIBRARY_STORAGE_KEYS.get(name);
    if (!key || !(expected === null || typeof expected === 'string') || typeof data !== 'string') {
        return res.status(400).json({ ok:false, error:'invalid request' });
    }
    const limit = reviewGuard ? DUPLICATE_REVIEW_LIMIT : LIBRARY_STORAGE_LIMIT;
    if (Buffer.byteLength(data) > limit || (expected !== null && Buffer.byteLength(expected) > limit)) {
        return res.status(413).json({ ok:false, error:'storage limit exceeded' });
    }
    let parsed;
    try { parsed = JSON.parse(data); } catch { /* handled by the schema check */ }
    if (parsed?.version !== 1 || (reviewGuard ? !record(parsed[key]) || !record(parsed.primaries)
        || !record(parsed.quarantine) || !Array.isArray(parsed.rules) : !Array.isArray(parsed[key]))) {
        return res.status(400).json({ ok:false, error:'invalid data' });
    }

    const { root, files } = req.user?.directories || {};
    if (!root || !files) return res.status(403).json({ ok:false, error:'profile unavailable' });

    try {
        const dir = realpathSync(files);
        if (!lstatSync(root).isDirectory() || !lstatSync(files).isDirectory()
            || !_pathEq(dir, join(realpathSync(root), 'user', 'files'))) {
            return res.status(403).json({ ok:false, error:'invalid profile storage' });
        }
        const target = join(dir, name);
        let info;
        try { info = lstatSync(target); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        if (info && (!info.isFile() || info.nlink !== 1)) {
            return res.status(403).json({ ok:false, error:'invalid storage file' });
        }
        if (info?.size > limit) {
            return res.status(413).json({ ok:false, error:'storage limit exceeded' });
        }
        const previous = info ? readFileSync(target, 'utf8') : null;
        if (previous !== expected) return res.status(409).json({ ok:false, error:'conflict' });

        if (reviewGuard) {
            const conflicts = reviewGuard(previous, parsed);
            if (conflicts === null) return res.status(400).json({ ok:false, error:'missing or invalid revision evidence' });
            if (conflicts.length) return res.status(409).json({ ok:false, error:'card revision conflict', conflicts });
        }
        replaceProfileFile(dir, name, data, info?.mode);
        return res.json({ ok:true });
    } catch {
        return res.status(500).json({ ok:false, error:'storage unavailable' });
    }
}

// Keep compare and replacement in one turn of the ST event loop.
function replaceProfileFile(dir, name, data, mode) {
    const temporary = join(dir, '.' + randomUUID() + '.tmp');
    const fd = openSync(temporary, 'wx', mode == null ? 0o600 : mode & 0o777);
    let renamed = false;
    try {
        try {
            writeFileSync(fd, data);
            fsyncSync(fd);
        } finally {
            closeSync(fd);
        }
        renameSync(temporary, join(dir, name));
        renamed = true;
    } finally {
        if (!renamed) unlinkSync(temporary);
    }
}

// Only fields produced by the existing provider setLinkInfo contracts are accepted.
const CARD_LINK_KEYS = new Map(Object.entries({
    spicychat: 'id path pageName tagline linkedAt',
    chartavern: 'id path pageName linkedAt',
    botbooru: 'id slug filename rev uploaderId uploaderName origin sauce pageName tagline linkedAt',
    chub: 'id full_path pageName linkedAt',
    datacat: 'id sourceKind pageName linkedAt',
    janitorai: 'id pageName linkedAt',
    jannyai: 'id slug pageName linkedAt',
    pygmalion: 'id versionId pageName linkedAt',
    saucepan: 'id pageName linkedAt',
    wyvern: 'id pageName linkedAt',
}));
const CARD_LIMIT = 32 * 1024 * 1024;
let pngCodec;
function getCardPngCodec() {
    // Use the same PNG codec dependencies as ST. Load when this feature is used.
    const host = createRequire(join(process.cwd(), 'package.json'));
    return pngCodec ??= import(pathToFileURL(join(process.cwd(), 'src/png/encode.js')).href)
        .then(({ default: encode }) => ({
            encode, extract: host('png-chunks-extract'), text: host('png-chunk-text'),
        }));
}

function record(value) {
    return value != null && typeof value === 'object' && !Array.isArray(value);
}

function cardPngData(bytes, codec) {
    const chunks = codec.extract(bytes);
    const cards = new Map();
    for (const [index, chunk] of chunks.entries()) {
        if (!['tEXt', 'iTXt', 'zTXt'].includes(chunk.name)) continue;
        const end = chunk.data.indexOf(0);
        if (end < 0) continue;
        const key = Buffer.from(chunk.data.subarray(0, end)).toString('ascii');
        const kind = key.toLowerCase();
        if (kind !== 'chara' && kind !== 'ccv3') continue;
        if (chunk.name !== 'tEXt' || cards.has(kind)) throw new Error('Unsupported card metadata');
        const value = JSON.parse(Buffer.from(codec.text.decode(chunk.data).text, 'base64').toString('utf8'));
        if (!record(value?.data) || ![value.data.extensions, value.extensions].every(v => v == null || record(v))) {
            throw new Error('Unsupported card metadata');
        }
        cards.set(kind, { key, index, value });
    }
    const card = (cards.get('ccv3') || cards.get('chara'))?.value;
    if (!card) throw new Error('Missing card metadata');
    return { card, cards, chunks };
}

async function characterLinkRoute(req, res) {
    const { avatar, expected, provider, metadata } = req.body || {};
    const writing = expected !== undefined || provider !== undefined || metadata !== undefined;
    const keys = CARD_LINK_KEYS.get(provider);
    if (typeof avatar !== 'string' || avatar.length > 255 || !/^[^\x00-\x1f<>:"/\\|?*]+\.png$/i.test(avatar)
        || (writing && (typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected)
            || !keys || !record(metadata)
            || !String(provider === 'chartavern' ? metadata.path ?? '' : provider === 'chub'
                ? metadata.full_path ?? '' : metadata.id ?? '').trim()
            || Object.entries(metadata).some(([key, value]) => !keys.split(' ').includes(key)
                || !(value === null || typeof value === 'string' && value.length <= 1024 || Number.isSafeInteger(value)))))) {
        return res.status(400).json({ error:'Invalid character link request.' });
    }
    const { root, characters } = req.user?.directories || {};
    if (!root || !characters) return res.status(403).json({ error:'Profile unavailable.' });

    // Load tooling before entering the synchronous read/compare/replace section.
    try {
        const codec = await getCardPngCodec();
        const dir = realpathSync(characters);
        if (!lstatSync(root).isDirectory() || !lstatSync(characters).isDirectory()
            || !_pathEq(dir, join(realpathSync(root), 'characters'))) {
            return res.status(403).json({ error:'Invalid profile storage.' });
        }
        const target = join(dir, avatar);
        const info = lstatSync(target);
        if (!info.isFile() || info.nlink !== 1) return res.status(403).json({ error:'Invalid character file.' });
        if (info.size > CARD_LIMIT) return res.status(413).json({ error:'Character file exceeds the safe size limit.' });
        const bytes = readFileSync(target);
        const revision = createHash('sha256').update(bytes).digest('hex');
        if (writing && revision !== expected) {
            return res.status(409).json({ error:'The character changed. Reopen the comparison and review the saved card.' });
        }

        const { card, cards, chunks } = cardPngData(bytes, codec);
        res.set('Cache-Control', 'no-store');
        if (!writing) return res.json({ revision, card:{ avatar, data:card.data, extensions:card.extensions } });

        for (const { value } of cards.values()) {
            for (const extensions of [value.data.extensions, value.extensions]) {
                if (extensions && [...CARD_LINK_KEYS.keys()].some(key => {
                    const entry = extensions[key];
                    return entry != null && (!record(entry) || Object.keys(entry).length > 0);
                })) return res.status(409).json({ error:'Existing source metadata conflicts with this link.' });
            }
        }
        for (const { key, index, value } of cards.values()) {
            value.data.extensions ??= {};
            value.data.extensions[provider] = metadata;
            chunks[index] = codec.text.encode(key, Buffer.from(JSON.stringify(value), 'utf8').toString('base64'));
        }
        const replacement = Buffer.from(codec.encode(chunks));
        if (replacement.length > CARD_LIMIT) return res.status(413).json({ error:'Character file exceeds the safe size limit.' });
        replaceProfileFile(dir, avatar, replacement, info.mode);
        return res.json({ ok:true });
    } catch (error) {
        if (error.code === 'ENOENT') return res.status(404).json({ error:'Character or profile storage unavailable.' });
        return res.status(422).json({ error:'The character file could not be safely read or written.' });
    }
}

const revisionSyntax = /^[a-f0-9]{64}$/;
const reviewAvatarSyntax = /^(?!\s)(?!con\.|prn\.|aux\.|nul\.|com[1-9]\.|lpt[1-9]\.)[^\x00-\x1f\x7f<>:"/\\|?*]{1,251}\.png$/i;
const sameCardStamp = (a, b) => a?.ino === b?.ino && a?.dev === b?.dev && a?.size === b?.size
    && a?.nlink === b?.nlink && a?.mtimeNs === b?.mtimeNs && a?.ctimeNs === b?.ctimeNs;
const acceptableCardFile = info => info.isFile() && info.nlink === 1n && info.size <= BigInt(CARD_LIMIT);

async function verifyReviewCard(path, revision) {
    let handle;
    try {
        const info = await lstat(path, { bigint:true });
        if (!acceptableCardFile(info) || revision === null) return false;
        handle = await open(path, 'r');
        if (!sameCardStamp(info, await handle.stat({ bigint:true }))) return false;
        const sha = createHash('sha256');
        const buffer = Buffer.allocUnsafe(65536);
        for (let remaining = Number(info.size); remaining > 0;) {
            const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, remaining), null);
            if (!bytesRead) return false;
            sha.update(buffer.subarray(0, bytesRead));
            remaining -= bytesRead;
        }
        if (sha.digest('hex') !== revision || !sameCardStamp(info, await handle.stat({ bigint:true }))) return false;
        return info;
    } catch (error) {
        return error.code === 'ENOENT' && revision === null ? null : false;
    } finally {
        await handle?.close();
    }
}

function reviewReferences(key, value) {
    if (!Array.isArray(value) || value.length !== 2 || typeof value[0] !== 'string'
        || !['confirm', 'reject', 'keep'].includes(value[1])) return [];
    if (key.startsWith('[')) {
        try {
            const identity = JSON.parse(key);
            return Array.isArray(identity) && identity.length === 2 && typeof identity[0] === 'string'
                && revisionSyntax.test(value[0]) ? [identity[1]] : [];
        } catch { return []; }
    }
    try {
        const proof = JSON.parse(value[0]);
        return Array.isArray(proof) && proof.every(pair => Array.isArray(pair) && pair.length === 2
            && typeof pair[1] === 'string' && revisionSyntax.test(pair[1])) ? proof.map(pair => pair[0]) : [];
    } catch { return []; }
}

function reviewChangesAreStamped(previous, next, stamps) {
    const before = previous === null ? {} : JSON.parse(previous);
    for (const map of ['reviews', 'primaries', 'quarantine']) {
        const prior = before[map] || {};
        for (const key of new Set([...Object.keys(prior), ...Object.keys(next[map])])) {
            const left = Object.hasOwn(prior, key) ? prior[key] : undefined;
            const right = Object.hasOwn(next[map], key) ? next[map][key] : undefined;
            if (JSON.stringify(left) === JSON.stringify(right)) continue;
            const value = right ?? left;
            const names = map === 'reviews' ? reviewReferences(key, value)
                : map === 'quarantine' ? typeof value === 'string' && revisionSyntax.test(value) ? [key] : []
                    : Array.isArray(value) && value.length === 2 && typeof value[1] === 'string'
                        && revisionSyntax.test(value[1]) ? [value[0]] : [];
            if (!names.length || names.some(avatar => !stamps.has(avatar))) return false;
        }
    }
    return true;
}

async function writeDuplicateReview(req, res) {
    const { cards, expected, data } = req.body || {};
    if (!Array.isArray(cards) || cards.length > 5000 || !(expected === null || typeof expected === 'string')
        || typeof data !== 'string') return res.status(400).json({ ok:false, error:'invalid review request' });
    if (Buffer.byteLength(data) > DUPLICATE_REVIEW_LIMIT || (expected !== null && Buffer.byteLength(expected) > DUPLICATE_REVIEW_LIMIT)) {
        return res.status(413).json({ ok:false, error:'storage limit exceeded' });
    }
    const unique = new Set();
    for (const pair of cards) {
        if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || !reviewAvatarSyntax.test(pair[0])
            || !(pair[1] === null || typeof pair[1] === 'string' && revisionSyntax.test(pair[1]))) {
            return res.status(400).json({ ok:false, error:'invalid card revision' });
        }
        const name = process.platform === 'win32' ? pair[0].toLowerCase() : pair[0];
        if (unique.has(name)) return res.status(400).json({ ok:false, error:'duplicate card revision' });
        unique.add(name);
    }
    const { root, characters } = req.user?.directories || {};
    if (!root || !characters) return res.status(403).json({ ok:false, error:'profile unavailable' });
    try {
        const directory = () => {
            const dir = realpathSync(characters);
            if (!lstatSync(root).isDirectory() || !lstatSync(characters).isDirectory()
                || !_pathEq(dir, join(realpathSync(root), 'characters'))) throw new Error('invalid profile directory');
            return dir;
        };
        const dir = directory();
        const dirStamp = lstatSync(dir, { bigint:true });
        let cursor = 0;
        const stamps = new Array(cards.length);
        await Promise.all(Array.from({ length:Math.min(cards.length, 8) }, async () => {
            for (let i = cursor++; i < cards.length; i = cursor++) {
                const [avatar, revision] = cards[i];
                stamps[i] = await verifyReviewCard(join(dir, avatar), revision);
            }
        }));
        const checkedAvatars = new Set(cards.map(([avatar]) => avatar));
        return writeLibraryStorage(req, res, (previous, next) => {
            if (!reviewChangesAreStamped(previous, next, checkedAvatars)) return null;
            const currentDir = lstatSync(directory(), { bigint:true });
            if (currentDir.ino !== dirStamp.ino || currentDir.dev !== dirStamp.dev) return cards.map(([avatar]) => avatar);
            return cards.filter(([avatar], i) => {
                if (stamps[i] === false) return true;
                try {
                    const current = lstatSync(join(dir, avatar), { bigint:true });
                    return !acceptableCardFile(current) || !sameCardStamp(current, stamps[i]);
                } catch (error) {
                    return error.code !== 'ENOENT' || stamps[i] !== null;
                }
            }).map(([avatar]) => avatar);
        });
    } catch {
        return res.status(500).json({ ok:false, error:'review storage unavailable' });
    }
}

let getLocalTokenizer;
async function countCharacterTokens(req, res) {
    const { texts } = req.body || {};
    if (!Array.isArray(texts) || texts.length > 32 || texts.some(text => typeof text !== 'string')) {
        return res.status(400).json({ error:'Invalid token count request.' });
    }
    if (texts.reduce((bytes, text) => bytes + Buffer.byteLength(text), 0) > 128_000) {
        return res.status(413).json({ error:'Text exceeds the local token count limit.' });
    }
    try {
        getLocalTokenizer ??= import(pathToFileURL(join(process.cwd(), 'src/endpoints/tokenizers.js')).href)
            .then(module => module.getTiktokenTokenizer);
        const tokenizer = (await getLocalTokenizer)('gpt2');
        res.set('Cache-Control', 'no-store');
        return res.json({ counts:texts.map(text => tokenizer.encode_ordinary(text).length) });
    } catch {
        return res.status(503).json({ error:'Local GPT-2 tokenizer unavailable.' });
    }
}

// Civitai personal keys are held only in the server process, by ST profile.
const civitaiKeys = new Map();

function registerCivitaiByokRoutes(router) {
    function withProfile(handler) {
        return (req, res) => {
            res.set('Cache-Control', 'no-store');
            const profile = req.user?.profile?.handle;
            if (!profile) return res.sendStatus(403);
            return handler(req, res, profile);
        };
    }

    router.get('/civitai-byok', withProfile((_req, res, profile) =>
        res.json({ configured: civitaiKeys.has(profile) })));
    router.post('/civitai-byok', withProfile((req, res, profile) => {
        const value = req.body?.value;
        if (typeof value !== 'string' || !/^[!-~]{1,512}$/.test(value)) return res.sendStatus(400);
        civitaiKeys.set(profile, { value });
        return res.json({ configured: true });
    }));
    router.delete('/civitai-byok', withProfile((_req, res, profile) => {
        civitaiKeys.delete(profile);
        return res.json({ configured: false });
    }));
    router.get('/civitai-byok/images', withProfile(async (req, res, profile) => {
        const session = civitaiKeys.get(profile);
        if (!session) return res.sendStatus(401);
        const { kind, id } = req.query || {};
        if (!['postId', 'imageId'].includes(kind) || typeof id !== 'string' || !/^[0-9]{1,16}$/.test(id)) {
            return res.sendStatus(400);
        }
        const url = new URL('https://civitai.com/api/v1/images');
        url.searchParams.set(kind, id);
        url.searchParams.set('limit', '200');
        try {
            const response = await fetch(url, {
                headers: { Accept: 'application/json', Authorization: 'Bearer ' + session.value },
                redirect: 'error',
                signal: AbortSignal.timeout(15000),
            });
            if (!response.ok) {
                await response.body?.cancel();
                return res.sendStatus(response.status >= 400 && response.status < 500 ? response.status : 502);
            }
            const maxBytes = 8 * 1024 * 1024;
            const reader = response.body?.getReader();
            if (!reader) return res.sendStatus(502);
            const chunks = [];
            let length = 0;
            for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                length += value.length;
                if (length > maxBytes) {
                    await reader.cancel();
                    return res.sendStatus(502);
                }
                chunks.push(value);
            }
            const result = JSON.parse(Buffer.concat(chunks, length).toString('utf8'));
            if (civitaiKeys.get(profile) !== session) return res.sendStatus(409);
            if (!Array.isArray(result.items)) return res.sendStatus(502);
            const items = result.items.slice(0, 200).flatMap(item => {
                if (typeof item?.url !== 'string') return [];
                let image;
                try { image = new URL(item.url); } catch { return []; }
                if (image.origin !== 'https://image.civitai.com' || image.username || image.password) return [];
                image.search = '';
                image.hash = '';
                const id = Number.isSafeInteger(item.id) ? item.id : undefined;
                return [{ id, url: image.href }];
            });
            return res.json({ items });
        } catch {
            return res.sendStatus(502);
        }
    }));
}

export async function init(router) {
    registerCivitaiByokRoutes(router);
    router.post('/library-storage-cas', (req, res) => writeLibraryStorage(req, res));
    router.post('/duplicate-review-cas', writeDuplicateReview);
    router.post('/character-link', characterLinkRoute);
    router.post('/character-token-counts', countCharacterTokens);
    router.get('/health', (req, res) => {
        const auth = req.headers.authorization;
        res.json({
            ok: true,
            version: _runningVersion,
            thumbnails: _thumbsReady,
            linked: _isLinkedInstall,
            installPath: __dirname,
            admin: !!req.user?.profile?.admin,
            basicAuth: typeof auth === 'string' && auth.startsWith('Basic '),
        });
    });

    // Server-side fetch: request body ignored, source comes from the bundled folder on disk. Admin-only since it rewrites plugin code.
    router.post('/self-update', async (req, res) => {
        if (!req.user?.profile?.admin) {
            return res.status(403).json({ ok: false, error: 'admin privilege required to update cl-helper' });
        }
        if (_isLinkedInstall) {
            return res.status(400).json({ ok: false, error: 'plugin folder is symlinked; restart SillyTavern to load changes' });
        }
        if (_selfUpdateInFlight) {
            return res.status(409).json({ ok: false, error: 'self-update already in progress' });
        }
        _selfUpdateInFlight = true;
        try {
            const userExtDir = req.user?.directories?.extensions;
            if (!userExtDir) {
                return res.status(500).json({ ok: false, error: 'no user extensions directory in request context' });
            }
            const matches = await findBundledClHelperDirs(userExtDir);
            if (matches.length === 0) {
                return res.status(404).json({ ok: false, error: `no compatible Character Library fork bundle found under ${userExtDir}; fall back to manual copy` });
            }
            if (matches.length > 1) {
                return res.status(400).json({ ok: false, error: `multiple cl-helper bundles found (${matches.map(m => m.path).join(' | ')}); resolve before retrying` });
            }
            const source = matches[0];
            const sourceFiles = {};
            for (const name of _SELF_UPDATE_FILES) {
                let content;
                try { content = await readFile(join(source.path, name), 'utf-8'); }
                catch (e) {
                    return res.status(500).json({ ok: false, error: `failed to read source ${name}: ${e.message}` });
                }
                if (Buffer.byteLength(content, 'utf-8') > _SELF_UPDATE_MAX_BYTES) {
                    return res.status(400).json({ ok: false, error: `source ${name}: exceeds size cap` });
                }
                if (content.indexOf('\0') !== -1) {
                    return res.status(400).json({ ok: false, error: `source ${name}: contains null bytes` });
                }
                sourceFiles[name] = content;
            }
            // Sanity-check the bundled package.json (defense-in-depth: even if extras/ was tampered, refuse the obviously-wrong shapes).
            let parsedPkg;
            try { parsedPkg = JSON.parse(sourceFiles['package.json']); }
            catch { return res.status(400).json({ ok: false, error: 'source package.json is not valid JSON' }); }
            if (!isForkHelperPackage(parsedPkg) || parsedPkg.characterLibraryVersion !== source.extensionVersion) {
                return res.status(400).json({ ok: false, error: 'incompatible Character Library fork bundle; use the paired release package' });
            }
            // Refuse pre-planted symlinks: write to a random .tmp via wx (no symlink-follow on create), then atomic-rename; old contents go to .bak.
            const tmpSuffix = `.cl-tmp-${randomUUID()}`;
            const tmpPaths = [];
            const cleanup = async () => {
                for (const t of tmpPaths) { try { await unlink(t); } catch {} }
            };
            try {
                for (const name of _SELF_UPDATE_FILES) {
                    const finalPath = join(__dirname, name);
                    try {
                        if ((await lstat(finalPath)).isSymbolicLink()) {
                            await cleanup();
                            return res.status(400).json({ ok: false, error: `${name}: refusing to overwrite symlink` });
                        }
                    } catch (e) {
                        if (e.code !== 'ENOENT') throw e;
                    }
                    const tmpPath = finalPath + tmpSuffix;
                    await writeFile(tmpPath, sourceFiles[name], { encoding: 'utf-8', flag: 'wx' });
                    tmpPaths.push(tmpPath);
                }
                for (let i = 0; i < _SELF_UPDATE_FILES.length; i++) {
                    const finalPath = join(__dirname, _SELF_UPDATE_FILES[i]);
                    try {
                        const old = await readFile(finalPath, 'utf-8');
                        try { await writeFile(finalPath + '.bak', old, 'utf-8'); } catch {}
                    } catch {}
                    await rename(tmpPaths[i], finalPath);
                }
                console.log(`[cl-helper] /self-update installed ${parsedPkg.version} from ${source.path} (was v${_runningVersion})`);
                res.json({ ok: true, written: [..._SELF_UPDATE_FILES], source: source.path, version: parsedPkg.version });
            } catch (e) {
                await cleanup();
                console.warn(`[cl-helper] /self-update failed: ${e.message}`);
                res.status(500).json({ ok: false, error: e.message });
            }
        } finally {
            _selfUpdateInFlight = false;
        }
    });

    registerThumbnailRoutes(router);

    console.log('[cl-helper] Character Library helper plugin loaded');

    // Image library load happens after route registration so a slow or
    // failed jimp import never delays /health or other routes from being
    // available. Thumbnail routes degrade gracefully when _thumbsReady is false.
    _imagesDir = resolveImagesDir();
    _charactersDir = resolveCharactersDir();
    if (_imagesDir) {
        const ok = await initImageLib();
        _thumbsReady = ok;
        if (ok) {
            console.log(`[cl-helper] Gallery thumbnails enabled (images: ${_imagesDir})`);
        } else {
            console.log('[cl-helper] Gallery thumbnails disabled (jimp not available)');
        }
    } else {
        console.log('[cl-helper] Gallery thumbnails disabled (images directory not found)');
    }
    if (_charactersDir && _thumbsReady) {
        console.log(`[cl-helper] Avatar thumbnails enabled (characters: ${_charactersDir})`);
    } else if (!_charactersDir) {
        console.log('[cl-helper] Avatar thumbnails disabled (characters directory not found)');
    }
}
