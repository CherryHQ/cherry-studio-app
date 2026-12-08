export type SafeParseJsonResult = { ok: true; value: unknown } | { ok: false; error: unknown };

export function safeParseJson(raw: string): SafeParseJsonResult {
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch (error) {
    return { ok: false, error };
  }
}
