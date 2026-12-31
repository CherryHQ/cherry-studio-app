const SECRET_PATTERNS: readonly RegExp[] = [
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /Basic\s+[A-Za-z0-9._~+/=-]+/gi,
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\b(?:AIza|ghp_|gho_|ghu_|ghs_|xoxb-|xoxp-)[A-Za-z0-9_-]{8,}\b/g,
  /((?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization|x-api-key)\s*[:=]\s*["']?)[^\s"',;}]+/gi,
];

export function redactSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (match, prefix?: string) =>
      typeof prefix === 'string' && prefix.length < match.length
        ? `${prefix}[REDACTED]`
        : '[REDACTED]',
    );
  }
  return out;
}
