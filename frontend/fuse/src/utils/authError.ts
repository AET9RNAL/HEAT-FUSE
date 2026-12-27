/** The Supabase error codes that a user can cause, and their keys in the catalogs. */
const KEY_BY_CODE: Record<string, string> = {
    invalid_credentials: 'autherror.credentials',
    email_not_confirmed: 'autherror.emailNotConfirmed',
    user_already_exists: 'autherror.emailTaken',
    email_exists: 'autherror.emailTaken',
    email_address_invalid: 'autherror.emailInvalid',
    weak_password: 'autherror.weakPassword',
    same_password: 'autherror.samePassword',
    otp_expired: 'autherror.expired',
    over_email_send_rate_limit: 'autherror.rateLimit',
    over_request_rate_limit: 'autherror.rateLimit',
}

/** Supabase throws these when the request got no usable answer, so they carry no code. */
const OFFLINE_ERRORS = ['AuthRetryableFetchError', 'FunctionsFetchError']

/** The catalog key for an auth error, or null when only the English message of the server describes it. */
export function authErrorKey(err: unknown): string | null {
    const { code, name } = (err ?? {}) as { code?: string; name?: string }
    if (name && OFFLINE_ERRORS.includes(name)) return 'autherror.offline'
    return (code && KEY_BY_CODE[code]) || null
}
