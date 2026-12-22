/**
 * Inline markup for short UI text: tooltips, and the reasons the runtime gives. `code` marks file names and ids,
 * **strong** marks names, *em* marks a muted aside. A backslash makes the next character plain. There is no underscore
 * form, because plain UI text holds ids such as plugin_id.
 */
export type RichKind = 'text' | 'code' | 'strong' | 'em'

export interface RichSegment {
    kind: RichKind
    text: string
}

// '**' before '*', so a strong mark is not read as two empty em marks.
const MARKS: ReadonlyArray<readonly [string, RichKind]> = [['`', 'code'], ['**', 'strong'], ['*', 'em']]

function findClose(source: string, from: number, mark: string): number {
    for (let i = from; i < source.length; i++) {
        if (source[i] === '\\') {
            i++
            continue
        }
        if (source.startsWith(mark, i)) return i
    }
    return -1
}

const unescape = (text: string): string => text.replace(/\\(.)/g, '$1')

/** A mark with no closing mark, or with nothing inside, stays plain text. */
export function parseRich(source: string): RichSegment[] {
    const out: RichSegment[] = []
    let plain = ''
    let i = 0
    while (i < source.length) {
        if (source[i] === '\\' && i + 1 < source.length) {
            plain += source[i + 1]
            i += 2
            continue
        }
        const hit = MARKS.find(([mark]) => source.startsWith(mark, i))
        if (hit) {
            const [mark, kind] = hit
            const end = findClose(source, i + mark.length, mark)
            if (end > i + mark.length) {
                if (plain) out.push({ kind: 'text', text: plain })
                plain = ''
                out.push({ kind, text: unescape(source.slice(i + mark.length, end)) })
                i = end + mark.length
                continue
            }
        }
        plain += source[i]
        i++
    }
    if (plain) out.push({ kind: 'text', text: plain })
    return out
}

/** Makes a value plain inside marked text, for example a preset name that holds an asterisk. */
export const escapeRich = (text: string): string => text.replace(/[\\`*]/g, '\\$&')

export const richStrong = (text: string): string => `**${escapeRich(text)}**`
