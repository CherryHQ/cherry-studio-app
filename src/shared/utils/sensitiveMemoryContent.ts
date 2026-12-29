export type SensitiveMemoryReason =
  | 'secret-token'
  | 'password'
  | 'private-key'
  | 'bank-card'
  | 'national-id'
  | 'phone-number'
  | 'medical';

export type SensitiveMemoryDetection = {
  readonly isSensitive: boolean;
  readonly reasons: readonly SensitiveMemoryReason[];
};

const SENSITIVE_PATTERNS: readonly {
  readonly reason: SensitiveMemoryReason;
  readonly patterns: readonly RegExp[];
}[] = [
  {
    reason: 'private-key',
    patterns: [
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i,
      /ssh-(?:rsa|ed25519|ecdsa)\s+[A-Za-z0-9+/=]{20,}/i,
    ],
  },
  {
    reason: 'secret-token',
    patterns: [
      /\bsk-[A-Za-z0-9_-]{16,}\b/,
      /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
      /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
      /\bAIza[0-9A-Za-z_-]{20,}\b/,
      /\bAKIA[0-9A-Z]{16}\b/,
      /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/,
      /\bBearer\s+[A-Za-z0-9._-]{20,}\b/i,
      /\b(?:api[_ -]?key|access[_ -]?token|auth[_ -]?token|client[_ -]?secret|secret[_ -]?key)\s*[:=]\s*['"]?[A-Za-z0-9._~+/-]{8,}/i,
      /(?:密钥|令牌|私钥)\s*[:：=]\s*\S{6,}/,
    ],
  },
  {
    reason: 'password',
    patterns: [
      /\b(?:password|passwd|pwd|passcode)\s*[:=]\s*\S+/i,
      /(?:密码|口令)\s*(?:是|为|[:：=])\s*\S+/,
    ],
  },
  {
    reason: 'bank-card',
    patterns: [
      /(?:\b(?:card|visa|mastercard|credit|debit)\b|银行卡|信用卡|卡号).{0,24}(?:\d[ -]?){13,19}/i,
      /\b(?:4\d{3}|5[1-5]\d{2}|62\d{2}|3[47]\d{2})(?:[ -]\d{4}){2,3}(?:[ -]\d{1,4})?\b/,
    ],
  },
  {
    reason: 'national-id',
    patterns: [
      /(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/,
      /\b\d{3}-\d{2}-\d{4}\b/,
      /(?:身份证|护照号|ssn|social\s+security)\s*(?:号|号码|number)?\s*(?:是|为|[:：=])?\s*[A-Za-z0-9-]{6,}/i,
    ],
  },
  {
    reason: 'phone-number',
    patterns: [
      /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/,
      /(?:电话|手机|phone|tel|mobile)\s*(?:号|号码|number)?\s*(?:是|为|[:：=])\s*\+?[\d\s()-]{7,}/i,
    ],
  },
  {
    reason: 'medical',
    patterns: [
      /\b(?:diagnosis|prescription|medication|medical\s+record|blood\s+type|hiv|cancer|diabetes)\b/i,
      /(?:病历|诊断|处方|过敏史|血型|服药|确诊|糖尿病|高血压|抑郁症|癌症)/,
    ],
  },
];

/**
 * Classifies whether proposed Agent memory content appears to contain secrets,
 * personal identifiers, financial details, or health information.
 */
export function detectSensitiveMemoryContent(content: string): SensitiveMemoryDetection {
  const reasons: SensitiveMemoryReason[] = [];
  for (const group of SENSITIVE_PATTERNS) {
    if (group.patterns.some((pattern) => pattern.test(content))) {
      reasons.push(group.reason);
    }
  }
  return {
    isSensitive: reasons.length > 0,
    reasons,
  };
}
