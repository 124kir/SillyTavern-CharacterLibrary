'use strict';

const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { performance } = require('node:perf_hooks');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launch } = require('./stand74.cjs');

const sourceWidth = 1024, sourceHeight = 1536, width = 512, height = 768;
const stand = path.resolve(process.env.CL_PERF_ST || path.join(__dirname, '../../acceptance-st'));
const modules = path.join(stand, 'node_modules');

async function loadJimp(name) {
    const root = path.join(modules, name);
    const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
    return import(pathToFileURL(path.join(root, manifest.exports['.'].import.default)).href);
}

function raster(number) {
    const data = Buffer.alloc(sourceWidth * sourceHeight * 4);
    for (let y = 0; y < sourceHeight; y++) {
        for (let x = 0; x < sourceWidth; x++) {
            const offset = (y * sourceWidth + x) * 4;
            const noise = ((13 * x + 17 * y + x * y + number) % 31) - 15;
            data[offset] = 128 + 95 * Math.sin(x / (40 + number)) + noise;
            data[offset + 1] = 128 + 90 * Math.cos((x + y) / 55) + noise;
            data[offset + 2] = 95 + 75 * Math.cos(Math.hypot(x - 480, y - 740) / 30) + noise;
            data[offset + 3] = 255;
        }
    }
    return data;
}

(async () => {
    if (!process.env.CL_PERF_SHARP_PATH) throw new Error('Set CL_PERF_SHARP_PATH to a directory with a local Sharp installation');
    const sharp = require(require.resolve('sharp', { paths: [process.env.CL_PERF_SHARP_PATH] }));
    await import(pathToFileURL(path.join(stand, 'src', 'fetch-patch.js')).href);
    const { createJimp } = await loadJimp('@jimp/core');
    const jpeg = (await loadJimp('@jimp/wasm-jpeg')).default;
    const png = (await loadJimp('@jimp/wasm-png')).default;
    const { methods: resize } = await loadJimp('@jimp/plugin-resize');
    const { methods: cover } = await loadJimp('@jimp/plugin-cover');
    const { methods: crop } = await loadJimp('@jimp/plugin-crop');
    const Jimp = createJimp({ formats: [jpeg, png], plugins: [resize, crop, cover] });
    const output = new Map();
    const results = [];
    const variants = {
        'jimp-jpeg': async input => (await Jimp.fromBuffer(input)).cover({ w: width, h: height })
            .getBuffer('image/jpeg', { quality: 82, jpegColorSpace: 'ycbcr' }),
        'sharp-jpeg': input => sharp(input).resize(width, height).jpeg({ quality: 82 }).toBuffer(),
        'sharp-webp': input => sharp(input).resize(width, height).webp({ quality: 82 }).toBuffer(),
    };

    for (let sample = 0; sample < 8; sample++) {
        const input = await sharp(raster(sample), { raw: { width: sourceWidth, height: sourceHeight, channels: 4 } }).png().toBuffer();
        output.set('/original-' + sample, { buffer: input, type: 'image/png' });
        const order = Object.entries(variants);
        for (let index = 0; index < order.length; index++) {
            const [name, encode] = order[(index + sample) % order.length];
            const before = performance.now();
            const cpu = process.cpuUsage();
            const buffer = await encode(input);
            const spent = process.cpuUsage(cpu);
            const row = { sample, name, bytes: buffer.length, resizeMs: performance.now() - before,
                cpuMs: (spent.user + spent.system) / 1000 };
            results.push(row);
            output.set('/' + name + '-' + sample, { buffer, type: name.endsWith('webp') ? 'image/webp' : 'image/jpeg' });
        }
    }

    const server = createServer((request, response) => {
        if (request.url === '/') return response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Synthetic thumbnail comparison</title>');
        const row = output.get(request.url);
        if (!row) return response.writeHead(404).end();
        response.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': row.type, 'Content-Length': row.buffer.length });
        response.end(row.buffer);
    });
    let browser;
    try {
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        browser = await launch();
        const page = await browser.newPage();
        await page.goto('http://127.0.0.1:' + server.address().port);
        for (const row of results) {
            Object.assign(row, await page.evaluate(async ({ sample, name, width, height }) => {
                const load = async path => {
                    const image = new Image();
                    image.src = path;
                    await image.decode();
                    return image;
                };
                const original = await load('/original-' + sample);
                const before = performance.now();
                const image = await load('/' + name + '-' + sample);
                const httpAndDecodeMs = performance.now() - before;
                const canvas = new OffscreenCanvas(width, height);
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(original, 0, 0, width, height);
                const expected = ctx.getImageData(0, 0, width, height).data;
                ctx.drawImage(image, 0, 0, width, height);
                const pixels = ctx.getImageData(0, 0, width, height).data;
                let error = 0;
                for (let i = 0; i < pixels.length; i++) error += Math.abs(pixels[i] - expected[i]);
                return { httpAndDecodeMs, rgbMeanAbsoluteError: error / (width * height * 3) };
            }, { ...row, width, height }));
        }
        console.log(JSON.stringify({ node: process.version, browser: browser.version(), sharp: sharp.versions, results }));
    } finally {
        await browser?.close();
        await new Promise(resolve => server.close(resolve));
    }
})().catch(error => { console.error(error); process.exitCode = 1; });