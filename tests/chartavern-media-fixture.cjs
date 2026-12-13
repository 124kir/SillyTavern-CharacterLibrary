const { crc32, deflateSync } = require('node:zlib');
const w = 12, h = 16;
const u32 = (...nums) => Buffer.from(Uint32Array.from(nums).buffer).swap32();
function chunk(type, data) {
    const body = Buffer.concat([Buffer.from(type), data]);
    return Buffer.concat([u32(data.length), body, u32(crc32(body))]);
}
function raster(red, green) {
    const row = [0];
    for (let x = 0; x < w; x++) row.push(red, green, 0, 255);
    return deflateSync(Buffer.concat(Array.from({ length:h }, () => Buffer.from(row))));
}
const control = sequence => Buffer.concat([u32(sequence, w, h, 0, 0), Buffer.from([0, 1, 0, 4, 0, 0])]);
const card = { spec:'chara_card_v3', spec_version:'3.0', data:{
    name:'Synthetic animated portrait', description:'The archivist finds a red lighthouse.',
    first_mes:'Mind the stairs.', character_book:{ entries:[{ content:'Synthetic book entry' }] },
} };
function png(animated, metadata = false) {
    return Buffer.concat([
        Buffer.from('89504e470d0a1a0a','hex'),
        chunk('IHDR',Buffer.concat([u32(w,h),Buffer.from([8,6,0,0,0])])),
        ...(animated ? [chunk('acTL',u32(2,0)), chunk('fcTL',control(0))] : []),
        chunk('IDAT',raster(255,0)),
        ...(animated ? [chunk('fcTL',control(1)), chunk('fdAT',Buffer.concat([u32(2),raster(0,255)]))] : []),
        ...(metadata ? [chunk('tEXt',Buffer.from('ccv3\0'+Buffer.from(JSON.stringify(card)).toString('base64')))] : []),
        chunk('IEND',Buffer.alloc(0)),
    ]);
}
const gif = Buffer.from('47494638396101000100800000ff000000ff0021ff0b4e45545343415045322e30030100000021f904040a0000002c000000000100010000020244010021f904040a0000002c00000000010001000002024c01003b','hex');
function webp(frames) {
    const item = (tag, data) => {
        const length = Buffer.alloc(4);
        length.writeUInt32LE(data.length);
        return Buffer.concat([Buffer.from(tag), length, data, Buffer.alloc(data.length % 2)]);
    };
    const animation = Buffer.concat([
        Buffer.from('WEBP'),
        item('VP8X', Buffer.from([2,0,0,0,w-1,0,0,h-1,0,0])),
        item('ANIM', Buffer.alloc(6)),
        ...frames.map(frame => {
            const header = Buffer.alloc(16);
            header[6] = w - 1;
            header[9] = h - 1;
            header[12] = 100;
            const still = Buffer.from(frame,'base64');
            for (let offset=12;offset+8<=still.length;) {
                const type = still.toString('ascii',offset,offset+4);
                const length = still.readUInt32LE(offset+4);
                const end = offset+8+length+(length % 2);
                if (type === 'VP8 ' || type === 'VP8L') {
                    return item('ANMF', Buffer.concat([header, still.subarray(offset,end)]));
                }
                offset = end;
            }
            throw Error('Canvas WebP did not contain a frame bitstream');
        }),
    ]);
    return item('RIFF', animation);
}
module.exports = { w,h,card,png,gif,webp };
