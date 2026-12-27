// Image checks with hand-built headers. Run: node workers/registry-processor/test/image.test.mts
import assert from 'node:assert/strict'
import { checkImage, sniffImage } from '../src/image.ts'

const bytes = (...parts: (number[] | string)[]) =>
    new Uint8Array(parts.flatMap(p => (typeof p === 'string' ? [...p].map(c => c.charCodeAt(0)) : p)))
const pad = (b: Uint8Array, n = 64) => { const out = new Uint8Array(Math.max(n, b.length)); out.set(b); return out }

const png = (w: number, h: number) => pad(bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13], 'IHDR',
    [w >>> 24, (w >> 16) & 255, (w >> 8) & 255, w & 255, h >>> 24, (h >> 16) & 255, (h >> 8) & 255, h & 255]))
const gif = (w: number, h: number) => pad(bytes('GIF89a', [w & 255, w >> 8, h & 255, h >> 8]))
const jpeg = (w: number, h: number) => pad(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 16], 'JFIF', [0, 1, 1, 0, 0, 1, 0, 1, 0, 0],
    [0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3]))
const webpX = (w: number, h: number) => pad(bytes('RIFF', [0, 0, 0, 0], 'WEBP', 'VP8X', [10, 0, 0, 0, 0, 0, 0, 0],
    [(w - 1) & 255, ((w - 1) >> 8) & 255, (w - 1) >> 16, (h - 1) & 255, ((h - 1) >> 8) & 255, (h - 1) >> 16]))

assert.deepEqual(sniffImage(png(512, 256)), { type: 'image/png', ext: 'png', width: 512, height: 256 })
assert.deepEqual(sniffImage(gif(64, 32)), { type: 'image/gif', ext: 'gif', width: 64, height: 32 })
assert.deepEqual(sniffImage(jpeg(300, 200)), { type: 'image/jpeg', ext: 'jpg', width: 300, height: 200 })
assert.deepEqual(sniffImage(webpX(1024, 768)), { type: 'image/webp', ext: 'webp', width: 1024, height: 768 })

assert.equal(checkImage('icon', 'image/png', png(512, 512)).problem, undefined)
assert.equal(checkImage('icon', 'image/webp', webpX(256, 256)).problem, undefined)
assert.equal(checkImage('avatar', 'image/webp', webpX(256, 256)).problem, 'image_type')
assert.equal(checkImage('avatar', 'image/gif', png(64, 64)).problem, 'image_type_mismatch')
assert.equal(checkImage('icon', 'image/png', png(4096, 64)).problem, 'image_dimensions')
assert.equal(checkImage('icon', 'image/svg+xml', bytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>')).problem, 'image_unreadable')
assert.equal(checkImage('icon', 'image/jpeg', new Uint8Array(2 * 1024 * 1024 + 1)).problem, 'image_size')

console.log('image tests passed')
