const GITHUB_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

function isValidSegment(value: string | undefined): value is string {
  return Boolean(value && value !== '.' && value !== '..' && GITHUB_SEGMENT.test(value));
}

/** Extracts the GitHub repository owner from a GitHub or skills.sh URL when present. */
export function getSkillSourceOwner(url: string | null | undefined): string | null {
  const trimmed = url?.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    return null;
  }
  const hostname = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split('/').filter(Boolean);
  const [owner, rawRepo] = segments;
  const repo = rawRepo?.replace(/\.git$/i, '');

  if (hostname === 'github.com' || hostname === 'raw.githubusercontent.com') {
    return isValidSegment(owner) && isValidSegment(repo) ? owner : null;
  }
  if (hostname === 'skills.sh' || hostname === 'www.skills.sh') {
    return segments.length >= 3 && isValidSegment(owner) && isValidSegment(repo) ? owner : null;
  }
  return null;
}

/** GitHub owner avatar URL for a Skill's repository or listing source, aligned with desktop. */
export function getSkillSourceAvatarUrl(url: string | null | undefined): string | null {
  const owner = getSkillSourceOwner(url);
  return owner ? `https://github.com/${encodeURIComponent(owner)}.png?size=96` : null;
}
