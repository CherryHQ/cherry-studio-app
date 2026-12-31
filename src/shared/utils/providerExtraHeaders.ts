const HTTP_HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
// RFC 7230 field-value excludes CR, LF, NUL, and ASCII control chars other than HTAB (0x09).
const INVALID_HEADER_VALUE_PATTERN = /[\u0000-\u0008\u000a-\u001f\u007f]/;

export type ProviderExtraHeaderNameError = 'empty-name' | 'invalid-name' | 'duplicate-name';
export type ProviderExtraHeaderValueError = 'empty-value' | 'invalid-value';

export type ProviderExtraHeaderDraftValidation = {
  nameError?: ProviderExtraHeaderNameError;
  valueError?: ProviderExtraHeaderValueError;
};

export type ValidateProviderExtraHeadersResult =
  | { ok: true; value: Record<string, string> }
  | { ok: false; errors: string[] };

export function validateProviderExtraHeaderDraft(
  draft: { name: string; value: string },
  existingHeaders: Readonly<Record<string, string>>,
  originalName?: string,
): ProviderExtraHeaderDraftValidation {
  const name = draft.name.trim();
  const value = draft.value.trim();
  const originalLower = originalName?.trim().toLowerCase();

  let nameError: ProviderExtraHeaderNameError | undefined;
  if (!name) {
    nameError = 'empty-name';
  } else if (!HTTP_HEADER_NAME_PATTERN.test(name)) {
    nameError = 'invalid-name';
  } else {
    const nameLower = name.toLowerCase();
    const hasDuplicate = Object.keys(existingHeaders).some((existingName) => {
      const existingLower = existingName.trim().toLowerCase();
      return existingLower !== originalLower && existingLower === nameLower;
    });
    if (hasDuplicate) {
      nameError = 'duplicate-name';
    }
  }

  let valueError: ProviderExtraHeaderValueError | undefined;
  if (!value) {
    valueError = 'empty-value';
  } else if (INVALID_HEADER_VALUE_PATTERN.test(value)) {
    valueError = 'invalid-value';
  }

  return {
    ...(nameError ? { nameError } : {}),
    ...(valueError ? { valueError } : {}),
  };
}

export function validateProviderExtraHeaders(headers: unknown): ValidateProviderExtraHeadersResult {
  if (headers === undefined) {
    return { ok: true, value: {} };
  }
  if (headers === null || typeof headers !== 'object' || Array.isArray(headers)) {
    return { ok: false, errors: ['extraHeaders must be an object'] };
  }

  const normalized: Record<string, string> = {};
  const errors: string[] = [];
  const seenLowercase = new Map<string, string>();

  for (const [rawName, rawValue] of Object.entries(headers as Record<string, unknown>)) {
    const name = rawName.trim();
    if (!name) {
      errors.push('Header name cannot be empty');
      continue;
    }
    if (!HTTP_HEADER_NAME_PATTERN.test(name)) {
      errors.push(`Invalid header name: ${name}`);
      continue;
    }
    const lowerName = name.toLowerCase();
    const existingName = seenLowercase.get(lowerName);
    if (existingName !== undefined) {
      errors.push(`Duplicate header name (case-insensitive): ${name}`);
      continue;
    }
    if (typeof rawValue !== 'string') {
      errors.push(`Header value must be a string: ${name}`);
      continue;
    }
    const value = rawValue.trim();
    if (!value) {
      errors.push(`Header value cannot be empty: ${name}`);
      continue;
    }
    if (INVALID_HEADER_VALUE_PATTERN.test(value)) {
      errors.push(`Header value contains invalid control characters: ${name}`);
      continue;
    }

    seenLowercase.set(lowerName, name);
    normalized[name] = value;
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, value: normalized };
}

export function normalizeProviderExtraHeaders(
  headers: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const normalized: Record<string, string> = {};
  const nameByLowercase = new Map<string, string>();

  for (const [rawName, rawValue] of Object.entries(headers ?? {})) {
    if (typeof rawValue !== 'string') {
      continue;
    }
    const name = rawName.trim();
    const value = rawValue.trim();
    if (
      !name ||
      !HTTP_HEADER_NAME_PATTERN.test(name) ||
      !value ||
      INVALID_HEADER_VALUE_PATTERN.test(value)
    ) {
      continue;
    }
    const lowerName = name.toLowerCase();
    const previousName = nameByLowercase.get(lowerName);
    if (previousName !== undefined) {
      delete normalized[previousName];
    }
    nameByLowercase.set(lowerName, name);
    normalized[name] = value;
  }

  return normalized;
}

export function areProviderExtraHeadersEqual(
  left: Readonly<Record<string, string>> | undefined,
  right: Readonly<Record<string, string>> | undefined,
): boolean {
  const leftNormalized = normalizeProviderExtraHeaders(left);
  const rightNormalized = normalizeProviderExtraHeaders(right);
  const leftKeys = Object.keys(leftNormalized);
  const rightKeys = Object.keys(rightNormalized);

  if (leftKeys.length !== rightKeys.length) {
    return false;
  }

  return leftKeys.every(
    (key) => Object.hasOwn(rightNormalized, key) && leftNormalized[key] === rightNormalized[key],
  );
}

export function replaceProviderExtraHeader(
  headers: Readonly<Record<string, string>>,
  nextName: string,
  nextValue: string,
  originalName?: string,
): Record<string, string> {
  const trimmedName = nextName.trim();
  const trimmedValue = nextValue.trim();
  const nextLower = trimmedName.toLowerCase();
  const originalLower = originalName?.trim().toLowerCase();
  const result: Record<string, string> = {};
  let inserted = false;

  for (const [key, value] of Object.entries(headers)) {
    const keyLower = key.trim().toLowerCase();
    if (originalLower !== undefined && keyLower === originalLower) {
      if (!inserted) {
        result[trimmedName] = trimmedValue;
        inserted = true;
      }
      continue;
    }
    if (keyLower === nextLower) {
      if (!inserted) {
        result[trimmedName] = trimmedValue;
        inserted = true;
      }
      continue;
    }
    result[key] = value;
  }

  if (!inserted) {
    result[trimmedName] = trimmedValue;
  }

  return result;
}

export function removeProviderExtraHeader(
  headers: Readonly<Record<string, string>>,
  nameToRemove: string,
): Record<string, string> {
  const targetLower = nameToRemove.trim().toLowerCase();
  const result: Record<string, string> = {};

  for (const [key, value] of Object.entries(headers)) {
    if (key.trim().toLowerCase() === targetLower) {
      continue;
    }
    result[key] = value;
  }

  return result;
}
