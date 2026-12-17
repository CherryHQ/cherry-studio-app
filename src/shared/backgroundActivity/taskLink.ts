/**
 * Deep-link contract between background task surfaces and app routes. The
 * backend builds every task URL here; App Shell parses them here and maps the
 * result to a route. Nothing else needs to know the URL shape.
 */
export type BackgroundTaskLink =
  | { kind: 'chat'; sessionId: string }
  | { kind: 'painting'; paintingId: string }
  | { kind: 'remote-chat'; connectionId: string; sessionId: string }
  | { kind: 'ssh-agent-chat'; profileId: string; sessionId: string };

const PAINTINGS_SEGMENT = 'paintings';
const SSH_AGENT_SEGMENT = 'ssh-agent';

/** Builds the URL a task notification or Live Activity opens. */
export function createBackgroundTaskUrl(scheme: string, link: BackgroundTaskLink): string {
  switch (link.kind) {
    case 'chat':
      return `${scheme}:///?sessionId=${encodeURIComponent(link.sessionId)}`;
    case 'remote-chat':
      return `${scheme}://remote?connectionId=${encodeURIComponent(link.connectionId)}&sessionId=${encodeURIComponent(link.sessionId)}`;
    case 'ssh-agent-chat':
      return `${scheme}://${SSH_AGENT_SEGMENT}?profileId=${encodeURIComponent(link.profileId)}&sessionId=${encodeURIComponent(link.sessionId)}`;
    case 'painting':
      return `${scheme}://${PAINTINGS_SEGMENT}?paintingId=${encodeURIComponent(link.paintingId)}`;
  }
}

/** Reads a current or legacy task URL; unrelated destinations are `undefined`. */
export function parseBackgroundTaskUrl(
  url: unknown,
  scheme: string,
): BackgroundTaskLink | undefined {
  if (typeof url !== 'string') return undefined;
  const prefix = `${scheme}://`;
  if (!url.startsWith(prefix)) return undefined;
  const [pathPart, query] = splitOnce(url.slice(prefix.length), '?');
  const segments = pathPart.split('/').filter(Boolean);
  try {
    if (segments.length === 0) {
      const params = parseQuery(query);
      const sessionId = params.get('sessionId');
      // Older notifications also carry agentId; the persisted session owns it.
      return sessionId ? { kind: 'chat', sessionId } : undefined;
    }
    if (segments.length === 1 && segments[0] === 'remote') {
      const params = parseQuery(query);
      const connectionId = params.get('connectionId');
      const sessionId = params.get('sessionId');
      return connectionId && sessionId
        ? { kind: 'remote-chat', connectionId, sessionId }
        : undefined;
    }
    if (segments.length === 1 && segments[0] === SSH_AGENT_SEGMENT) {
      const params = parseQuery(query);
      const profileId = params.get('profileId');
      const sessionId = params.get('sessionId');
      return profileId && sessionId ? { kind: 'ssh-agent-chat', profileId, sessionId } : undefined;
    }
    if (segments.length === 2 && segments[0] === PAINTINGS_SEGMENT) {
      // Legacy task links pointed to the image viewer without an image id.
      const paintingId = decodeURIComponent(segments[1] ?? '');
      return paintingId ? { kind: 'painting', paintingId } : undefined;
    }
    if (segments.length === 1 && segments[0] === PAINTINGS_SEGMENT) {
      const paintingId = parseQuery(query).get('paintingId');
      return paintingId ? { kind: 'painting', paintingId } : undefined;
    }
  } catch {
    // Malformed percent-encoding is not one of our links.
  }
  return undefined;
}

export function isSameBackgroundTask(
  left: BackgroundTaskLink | undefined,
  right: BackgroundTaskLink | undefined,
): boolean {
  if (!left || !right || left.kind !== right.kind) return false;
  if (left.kind === 'remote-chat' && right.kind === 'remote-chat')
    return left.connectionId === right.connectionId && left.sessionId === right.sessionId;
  if (left.kind === 'ssh-agent-chat' && right.kind === 'ssh-agent-chat')
    return left.profileId === right.profileId && left.sessionId === right.sessionId;
  return left.kind === 'chat' && right.kind === 'chat'
    ? left.sessionId === right.sessionId
    : left.kind === 'painting' && right.kind === 'painting' && left.paintingId === right.paintingId;
}

function parseQuery(query: string): Map<string, string> {
  const params = new Map<string, string>();
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const [key, value] = splitOnce(pair, '=');
    params.set(decodeURIComponent(key), decodeURIComponent(value));
  }
  return params;
}

function splitOnce(value: string, separator: string): [string, string] {
  const index = value.indexOf(separator);
  return index === -1 ? [value, ''] : [value.slice(0, index), value.slice(index + 1)];
}
