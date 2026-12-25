/**
 * Item-level edits of a project file (coldwar.project, or patched_project.json in a content patch).
 *
 * A path names a place under "settings": keys between "/", a list item as `[n]` by position or `[field=value]` by
 * its name field, and a key with `/`, `[`, `]`, `=` or `"` in it as a JSON string.
 * A name field matches a string, a number or a handle (`{"handle": ...}`).
 *
 * Each edit is a state that a read of the file can test (`holds`). FUSE writes only the edits that the file does not
 * hold, so a game update that rewrites the file gets the edits again on top of its own new data. An edit changes only
 * its own span of the text. With `keepSize` the text keeps its length, because a stored zip entry cannot grow:
 * spaces next to the edit and line indents give or take the room.
 */
import { fromLatin1, latin1, shrinkIndents, skipWs, stringEnd, valueEnd } from './gameZip'

export type PathStep = { key: string } | { index: number } | { field: string; value: string }

/**
 * `put` writes a value at a path, and a missing last key goes into its object. `add` makes sure that a list holds the
 * value: an item that `match` finds is replaced, else the value goes at the end. `drop` takes out every item that
 * `match` finds. Without `match`, an item matches when it equals the value.
 */
export interface ItemEdit {
  kind: 'put' | 'add' | 'drop'
  steps: PathStep[]
  value: unknown
  match?: string[]
}

/** What an edit did to the file, so that a revert can take back exactly that. */
export type EditDone =
  | { kind: 'put'; had: boolean; old?: unknown }
  | { kind: 'add'; replaced?: unknown }
  | { kind: 'drop'; removed: Array<{ index: number; item: unknown }> }

type Json = Record<string, unknown>
const isDict = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const BAD = 'the project file is not valid JSON'

// paths

const PLAIN = /^[^/[\]"=]+$/
const quote = (s: string): string => (PLAIN.test(s) ? s : JSON.stringify(s))

export function formatPath(steps: PathStep[]): string {
  let out = ''
  for (const s of steps) {
    if ('key' in s) out = `${out}${out ? '/' : ''}${quote(s.key)}`
    else if ('index' in s) out = `${out}[${s.index}]`
    else out = `${out}[${quote(s.field)}=${quote(s.value)}]`
  }
  return out
}

export function parsePath(text: string): PathStep[] {
  const steps: PathStep[] = []
  let i = 0
  const fail = (what: string): never => {
    throw new Error(`project path: ${what} at ${i} in ${JSON.stringify(text)}`)
  }
  const word = (stops: string): string => {
    if (text[i] === '"') {
      let j = i + 1
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1
      if (j >= text.length) fail('an open quote')
      const s = JSON.parse(text.slice(i, j + 1)) as string
      i = j + 1
      return s
    }
    const start = i
    while (i < text.length && !stops.includes(text[i])) i++
    if (i === start) fail('an empty name')
    return text.slice(start, i)
  }
  while (i < text.length) {
    if (text[i] === '[') {
      i++
      const m = /^\d+/.exec(text.slice(i))
      if (m) {
        i += m[0].length
        steps.push({ index: Number(m[0]) })
      } else {
        const field = word('=]')
        if (text[i] !== '=') fail("'='")
        i++
        steps.push({ field, value: word(']') })
      }
      if (text[i] !== ']') fail("']'")
      i++
    } else {
      if (steps.length) {
        if (text[i] !== '/') fail("'/'")
        i++
      }
      steps.push({ key: word('/[') })
    }
  }
  if (!steps.length) fail('an empty path')
  return steps
}

// values

/** JSON text with sorted keys: the engine writes members in its own order, so equal values can differ in key order. */
export function canonJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonJson).join(',')}]`
  if (isDict(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonJson(v[k])}`).join(',')}}`
  return JSON.stringify(v) ?? 'undefined'
}

export function sameJson(a: unknown, b: unknown): boolean {
  return canonJson(a) === canonJson(b)
}

/** A text key of a list item field: a string, a number or a handle. */
export function keyText(v: unknown): string | null {
  if (typeof v === 'string' || typeof v === 'number') return String(v)
  if (isDict(v) && typeof v.handle === 'string' && Object.keys(v).length === 1) return v.handle
  return null
}

export function matches(item: unknown, e: { value: unknown; match?: string[] }): boolean {
  if (!e.match?.length) return sameJson(item, e.value)
  if (!isDict(item) || !isDict(e.value)) return false
  const want = e.value
  return e.match.every((f) => sameJson(item[f], want[f]))
}

// JSON text, latin1 so that one char is one byte

interface Member { name: string; start: number; valueStart: number; valueEnd: number }

function members(t: string, at: number): { list: Member[]; close: number } {
  const list: Member[] = []
  let i = skipWs(t, at + 1)
  if (t[i] === '}') return { list, close: i }
  for (;;) {
    if (t[i] !== '"') throw new Error(BAD)
    const start = i
    const end = stringEnd(t, i)
    const name = JSON.parse(fromLatin1(t.slice(i, end))) as string
    i = skipWs(t, end)
    if (t[i] !== ':') throw new Error(BAD)
    const valueStart = skipWs(t, i + 1)
    const vEnd = valueEnd(t, valueStart)
    list.push({ name, start, valueStart, valueEnd: vEnd })
    i = skipWs(t, vEnd)
    if (t[i] === ',') { i = skipWs(t, i + 1); continue }
    if (t[i] === '}') return { list, close: i }
    throw new Error(BAD)
  }
}

function elements(t: string, at: number): { list: Array<[number, number]>; close: number } {
  const list: Array<[number, number]> = []
  let i = skipWs(t, at + 1)
  if (t[i] === ']') return { list, close: i }
  for (;;) {
    const end = valueEnd(t, i)
    list.push([i, end])
    i = skipWs(t, end)
    if (t[i] === ',') { i = skipWs(t, i + 1); continue }
    if (t[i] === ']') return { list, close: i }
    throw new Error(BAD)
  }
}

const readSpan = (t: string, a: number, b: number): unknown => JSON.parse(fromLatin1(t.slice(a, b)))
const jsonText = (v: unknown): string => latin1(JSON.stringify(v))

/** The span of the value at a path from the document root, or null when a step names nothing. */
export function locate(t: string, steps: PathStep[]): { start: number; end: number } | null {
  let i = skipWs(t, 0)
  for (const s of steps) {
    if ('key' in s) {
      if (t[i] !== '{') return null
      const m = members(t, i).list.find((x) => x.name === s.key)
      if (!m) return null
      i = m.valueStart
      continue
    }
    if (t[i] !== '[') return null
    const els = elements(t, i).list
    const hit = 'index' in s
      ? els[s.index]
      : els.find(([a]) => {
        if (t[a] !== '{') return false
        const m = members(t, a).list.find((x) => x.name === s.field)
        return !!m && keyText(readSpan(t, m.valueStart, m.valueEnd)) === s.value
      })
    if (!hit) return null
    i = hit[0]
  }
  return { start: i, end: valueEnd(t, i) }
}

export function valueAt(t: string, steps: PathStep[]): unknown {
  const spot = locate(t, steps)
  return spot ? readSpan(t, spot.start, spot.end) : undefined
}

function listItems(t: string, steps: PathStep[]): { at: number; els: Array<[number, number]>; close: number; items: unknown[] } | null {
  const spot = locate(t, steps)
  if (!spot || t[spot.start] !== '[') return null
  const { list, close } = elements(t, spot.start)
  return { at: spot.start, els: list, close, items: list.map(([a, b]) => readSpan(t, a, b)) }
}

/** Replaces a span. With `keepSize`, spaces after the new text or line indents pay for growth, and spaces fill a shrink. */
function splice(t: string, start: number, end: number, ins: string, keepSize: boolean): string {
  let out = t.slice(0, start) + ins + t.slice(end)
  if (!keepSize) return out
  const after = start + ins.length
  let grow = ins.length - (end - start)
  if (grow > 0) {
    let pad = 0
    while (out[after + pad] === ' ' && pad < grow) pad++
    out = out.slice(0, after) + out.slice(after + pad)
    grow -= pad
    if (grow > 0) out = shrinkIndents(out, after, grow)
  } else if (grow < 0) {
    out = out.slice(0, after) + ' '.repeat(-grow) + out.slice(after)
  }
  return out
}

/** The span to cut so that a list or an object loses one of its parts, with the comma next to it. */
function cutSpan(parts: Array<[number, number]>, i: number): [number, number] {
  const [a, b] = parts[i]
  if (parts.length === 1) return [a, b]
  return i < parts.length - 1 ? [a, parts[i + 1][0]] : [parts[i - 1][1], b]
}

// edits

export function holds(t: string, e: ItemEdit): boolean {
  if (e.kind === 'put') {
    const spot = locate(t, e.steps)
    return spot !== null && sameJson(readSpan(t, spot.start, spot.end), e.value)
  }
  const list = listItems(t, e.steps)
  if (e.kind === 'add') return !!list && list.items.some((x) => sameJson(x, e.value))
  return !list || !list.items.some((x) => matches(x, e))
}

export function applyEdit(t: string, e: ItemEdit, keepSize: boolean): { text: string; done: EditDone } {
  const where = formatPath(e.steps.slice(1))
  if (e.kind === 'put') {
    const spot = locate(t, e.steps)
    if (spot) return { text: splice(t, spot.start, spot.end, jsonText(e.value), keepSize), done: { kind: 'put', had: true, old: readSpan(t, spot.start, spot.end) } }
    const last = e.steps[e.steps.length - 1]
    const parent = 'key' in last ? locate(t, e.steps.slice(0, -1)) : null
    if (!parent || t[parent.start] !== '{' || !('key' in last)) throw new Error(`the project file has no ${where}`)
    const { list, close } = members(t, parent.start)
    const member = `${jsonText(last.key)}:${jsonText(e.value)}`
    const at = list.length ? list[list.length - 1].valueEnd : close
    return { text: splice(t, at, at, list.length ? `,${member}` : member, keepSize), done: { kind: 'put', had: false } }
  }
  const list = listItems(t, e.steps)
  if (!list) throw new Error(`the project file has no list ${where}`)
  if (e.kind === 'add') {
    const i = e.match?.length ? list.items.findIndex((x) => matches(x, e)) : -1
    if (i >= 0) return { text: splice(t, list.els[i][0], list.els[i][1], jsonText(e.value), keepSize), done: { kind: 'add', replaced: list.items[i] } }
    const at = list.els.length ? list.els[list.els.length - 1][1] : list.close
    return { text: splice(t, at, at, list.els.length ? `,${jsonText(e.value)}` : jsonText(e.value), keepSize), done: { kind: 'add' } }
  }
  // From the last item down: a cut pads with spaces at its own place, so the spans before it stay where they are.
  let out = t
  const removed: Array<{ index: number; item: unknown }> = []
  for (let i = list.items.length - 1; i >= 0; i--) {
    if (!matches(list.items[i], e)) continue
    const now = listItems(out, e.steps)!
    const [a, b] = cutSpan(now.els, i)
    out = splice(out, a, b, '', keepSize)
    removed.unshift({ index: i, item: list.items[i] })
  }
  return { text: out, done: { kind: 'drop', removed } }
}

/** Takes back what an edit did. Null when the file no longer holds the edit: someone else changed the place. */
export function revertEdit(t: string, e: ItemEdit, done: EditDone, keepSize: boolean): string | null {
  if (!holds(t, e)) return null
  if (done.kind === 'put') {
    if (done.had) return applyEdit(t, { ...e, value: done.old }, keepSize).text
    const last = e.steps[e.steps.length - 1]
    const parent = locate(t, e.steps.slice(0, -1))
    if (!parent || !('key' in last)) return null
    const { list } = members(t, parent.start)
    const i = list.findIndex((m) => m.name === last.key)
    if (i < 0) return null
    const [a, b] = cutSpan(list.map((m): [number, number] => [m.start, m.valueEnd]), i)
    return splice(t, a, b, '', keepSize)
  }
  if (done.kind === 'add') {
    const list = listItems(t, e.steps)
    const i = list ? list.items.findIndex((x) => sameJson(x, e.value)) : -1
    if (!list || i < 0) return null
    if (done.replaced !== undefined) return splice(t, list.els[i][0], list.els[i][1], jsonText(done.replaced), keepSize)
    const [a, b] = cutSpan(list.els, i)
    return splice(t, a, b, '', keepSize)
  }
  // `holds` above found no match in the list, so every removed item goes back, in index order to its old place.
  let out = t
  for (const r of done.removed) {
    const list = listItems(out, e.steps)
    if (!list) return null
    const json = jsonText(r.item)
    if (r.index < list.els.length) out = splice(out, list.els[r.index][0], list.els[r.index][0], `${json},`, keepSize)
    else {
      const at = list.els.length ? list.els[list.els.length - 1][1] : list.close
      out = splice(out, at, at, list.els.length ? `,${json}` : json, keepSize)
    }
  }
  return out
}
