// Registry processor: an R2 event for `uploads/{id}` in the staging bucket starts the checks.
// Plugin files: stream SHA-256, check the zip and the manifest, report to Supabase.
// Images: check the real type and size, copy to the CDN, report the CDN key.
import { inspectPackage, type RangeSource } from './zip.ts'
import { checkImage, MAX_IMAGE_BYTES } from './image.ts'
import { rpc, getUpload, type Env, type UploadRow } from './supabase.ts'

interface R2EventMessage {
    action: string
    bucket: string
    object: { key: string; size?: number; eTag?: string }
}

const CREATE_ACTIONS = new Set(['PutObject', 'CompleteMultipartUpload', 'CopyObject'])

class ObjectChanged extends Error {}

export default {
    async queue(batch: MessageBatch<R2EventMessage>, env: Env): Promise<void> {
        for (const msg of batch.messages) {
            try {
                await handle(msg.body, env)
                msg.ack()
            } catch (e) {
                console.error('registry-processor', msg.body?.object?.key, e)
                msg.retry()
            }
        }
    },

    async scheduled(_event: ScheduledController, env: Env): Promise<void> {
        await collectGarbage(env)
    },
}

async function handle(ev: R2EventMessage, env: Env): Promise<void> {
    if (!CREATE_ACTIONS.has(ev.action)) return
    const m = /^uploads\/([0-9A-Za-z]{8})$/.exec(ev.object.key)
    if (!m) return
    const up = await getUpload(env, m[1])
    if (!up) {
        // No row: an object nobody asked for.
        await env.STAGING.delete(ev.object.key)
        return
    }
    if (up.state === 'expired') return
    if (up.kind === 'file') await processFile(env, up)
    else await processImage(env, up)
}

function hex(buf: ArrayBuffer): string {
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
}

// Range reads pinned to one ETag, so a replaced object cannot mix two uploads.
function r2Source(bucket: R2Bucket, key: string, size: number, etag: string): RangeSource {
    return {
        size,
        async read(offset: number, length: number): Promise<Uint8Array> {
            const obj = await bucket.get(key, { range: { offset, length }, onlyIf: { etagMatches: etag } })
            if (!obj || !('body' in obj)) throw new ObjectChanged()
            return new Uint8Array(await obj.arrayBuffer())
        },
    }
}

async function processFile(env: Env, up: UploadRow): Promise<void> {
    const obj = await env.STAGING.get(up.staging_key)
    if (!obj) return
    const etag = obj.etag
    const size = obj.size
    if (size !== up.declared_size) {
        // Check the size before the hash. The upload fails anyway, and a hash of an object
        // larger than declared can use all of the CPU limit, which makes the queue retry.
        await obj.body.cancel()
        await rpc(env, 'processing_result', {
            p_upload: up.id, p_ok: false, p_sha256: null, p_size: size, p_etag: etag,
            p_manifest: null, p_problem: 'size_mismatch', p_cdn_key: null,
        })
        return
    }
    const digest = new crypto.DigestStream('SHA-256')
    await obj.body.pipeTo(digest)
    const sha256 = hex(await digest.digest)

    let problem: string | undefined
    let manifest: Record<string, unknown> | undefined
    try {
        const result = await inspectPackage(r2Source(env.STAGING, up.staging_key, size, etag))
        problem = result.problem
        manifest = result.manifest
    } catch (e) {
        // A newer object event follows a replacement: let that event do the work.
        if (e instanceof ObjectChanged) return
        throw e
    }
    await rpc(env, 'processing_result', {
        p_upload: up.id, p_ok: !problem, p_sha256: sha256, p_size: size, p_etag: etag,
        p_manifest: manifest ?? null, p_problem: problem ?? null, p_cdn_key: null,
    })
}

async function processImage(env: Env, up: UploadRow): Promise<void> {
    const obj = await env.STAGING.get(up.staging_key)
    if (!obj) return
    let problem: string | undefined
    let bytes = new Uint8Array(0)
    if (obj.size > MAX_IMAGE_BYTES || obj.size !== up.declared_size) {
        problem = obj.size > MAX_IMAGE_BYTES ? 'image_size' : 'size_mismatch'
        await obj.body.cancel()
    } else {
        bytes = new Uint8Array(await obj.arrayBuffer())
    }
    const check = problem ? { problem } : checkImage(up.kind as 'icon' | 'avatar', up.declared_type, bytes)
    if (check.problem || !check.info) {
        await rpc(env, 'processing_result', {
            p_upload: up.id, p_ok: false, p_sha256: null, p_size: obj.size, p_etag: obj.etag,
            p_manifest: null, p_problem: check.problem ?? 'image_unreadable', p_cdn_key: null,
        })
        await env.STAGING.delete(up.staging_key)
        return
    }
    const sha256 = hex(await crypto.subtle.digest('SHA-256', bytes))
    const owner = up.kind === 'icon' ? `icons/${up.project_id}` : `avatars/${up.owner_id}`
    const key = `${owner}/${sha256.slice(0, 12)}.${check.info.ext}`
    // The server sets the content type from the real bytes, never from the client.
    await env.CDN.put(key, bytes, {
        httpMetadata: { contentType: check.info.type, cacheControl: 'public, max-age=31536000, immutable' },
    })
    const res = await rpc<{ old_key?: string | null }>(env, 'processing_result', {
        p_upload: up.id, p_ok: true, p_sha256: sha256, p_size: bytes.length, p_etag: obj.etag,
        p_manifest: null, p_problem: null, p_cdn_key: key,
    })
    if (res?.old_key && res.old_key !== key) await env.CDN.delete(res.old_key)
    await env.STAGING.delete(up.staging_key)
}

async function collectGarbage(env: Env): Promise<void> {
    const rows = await rpc<{ upload_id: string; staging_key: string; multipart_id: string | null }[]>(
        env, 'staging_garbage', { p_limit: 200 })
    if (!rows?.length) return
    for (const r of rows) {
        if (r.multipart_id) {
            try { await env.STAGING.resumeMultipartUpload(r.staging_key, r.multipart_id).abort() } catch { /* already gone */ }
        }
        await env.STAGING.delete(r.staging_key)
    }
    await rpc(env, 'staging_deleted', { p_uploads: rows.map(r => r.upload_id) })
}
