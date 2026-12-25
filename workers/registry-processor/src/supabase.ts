// Calls to the Supabase `registry` schema with the service key. The schema must be in Exposed schemas.

export interface Env {
    STAGING: R2Bucket
    CDN: R2Bucket
    SUPABASE_URL: string
    SUPABASE_SERVICE_KEY: string
}

export interface UploadRow {
    id: string
    kind: 'file' | 'icon' | 'avatar'
    owner_id: string
    project_id: string | null
    file_id: string | null
    declared_size: number
    declared_type: string
    expected_sha256: string | null
    staging_key: string
    multipart_id: string | null
    state: string
}

function headers(env: Env): Record<string, string> {
    return {
        apikey: env.SUPABASE_SERVICE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`,
        'Content-Type': 'application/json',
        'Content-Profile': 'registry',
        'Accept-Profile': 'registry',
    }
}

export async function rpc<T>(env: Env, fn: string, args: Record<string, unknown>): Promise<T> {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
        method: 'POST', headers: headers(env), body: JSON.stringify(args),
    })
    const text = await res.text()
    if (!res.ok) throw new Error(`${fn}: HTTP ${res.status} ${text}`)
    return (text ? JSON.parse(text) : null) as T
}

export async function getUpload(env: Env, id: string): Promise<UploadRow | null> {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/uploads?id=eq.${encodeURIComponent(id)}&select=*`, { headers: headers(env) })
    if (!res.ok) throw new Error(`uploads: HTTP ${res.status} ${await res.text()}`)
    const rows = (await res.json()) as UploadRow[]
    return rows[0] ?? null
}
