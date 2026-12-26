// Image checks for project icons and avatars: real type from the first bytes, size and dimensions.

export type ImageType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

export interface ImageInfo {
    type: ImageType
    ext: string
    width: number
    height: number
}

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024
export const MAX_IMAGE_SIDE = 2048

export const ALLOWED_TYPES: Record<'icon' | 'avatar', readonly ImageType[]> = {
    icon: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
    avatar: ['image/png', 'image/jpeg', 'image/gif'],
}

const be32 = (b: Uint8Array, o: number) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]
const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n))

/** The type and size from the header, or null if the bytes are not a supported image. */
export function sniffImage(b: Uint8Array): ImageInfo | null {
    // PNG: signature, then the IHDR chunk with width and height.
    if (b.length >= 24 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) {
        if (ascii(b, 12, 4) !== 'IHDR') return null
        return { type: 'image/png', ext: 'png', width: be32(b, 16), height: be32(b, 20) }
    }
    // GIF87a / GIF89a: logical screen size, little-endian.
    if (b.length >= 10 && ascii(b, 0, 4) === 'GIF8' && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) {
        return { type: 'image/gif', ext: 'gif', width: b[6] | (b[7] << 8), height: b[8] | (b[9] << 8) }
    }
    // JPEG: walk the markers to the first start-of-frame.
    if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
        let p = 2
        while (p + 9 < b.length) {
            if (b[p] !== 0xff) return null
            const marker = b[p + 1]
            if (marker === 0xff) { p++; continue }
            if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { p += 2; continue }
            const len = (b[p + 2] << 8) | b[p + 3]
            if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
                return { type: 'image/jpeg', ext: 'jpg', height: (b[p + 5] << 8) | b[p + 6], width: (b[p + 7] << 8) | b[p + 8] }
            }
            if (len < 2) return null
            p += 2 + len
        }
        return null
    }
    // WebP: RIFF container with a VP8, VP8L or VP8X first chunk.
    if (b.length >= 30 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') {
        const chunk = ascii(b, 12, 4)
        if (chunk === 'VP8 ') {
            if (!(b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a)) return null
            return { type: 'image/webp', ext: 'webp', width: ((b[27] << 8) | b[26]) & 0x3fff, height: ((b[29] << 8) | b[28]) & 0x3fff }
        }
        if (chunk === 'VP8L') {
            if (b[20] !== 0x2f) return null
            const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0
            return { type: 'image/webp', ext: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
        }
        if (chunk === 'VP8X') {
            return {
                type: 'image/webp', ext: 'webp',
                width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)),
                height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)),
            }
        }
    }
    return null
}

export function checkImage(kind: 'icon' | 'avatar', declaredType: string, bytes: Uint8Array): { info?: ImageInfo; problem?: string } {
    if (bytes.length > MAX_IMAGE_BYTES) return { problem: 'image_size' }
    const info = sniffImage(bytes)
    if (!info) return { problem: 'image_unreadable' }
    if (!ALLOWED_TYPES[kind].includes(info.type)) return { problem: 'image_type' }
    if (info.type !== declaredType) return { problem: 'image_type_mismatch' }
    if (info.width < 1 || info.height < 1 || info.width > MAX_IMAGE_SIDE || info.height > MAX_IMAGE_SIDE) return { problem: 'image_dimensions' }
    return { info }
}
