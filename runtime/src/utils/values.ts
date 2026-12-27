export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** A plain object as a record. Anything else, arrays included, becomes an empty record. */
export function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
