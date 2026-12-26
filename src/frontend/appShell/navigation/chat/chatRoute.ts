import * as z from 'zod';

import { getSingleRouteParam } from '@/frontend/utils/routeParams';

const ChatRouteParamsSchema = z.strictObject({
  agentId: z.string().trim().min(1).optional(),
  draftId: z.uuid().optional(),
  composerHandoff: z.string().trim().min(1).optional(),
  selectionHandoff: z.string().trim().min(1).optional(),
  workspaceDraftId: z.uuid().optional(),
  sshDraftId: z.uuid().optional(),
  sessionId: z.string().trim().min(1).optional(),
  messageId: z.string().trim().min(1).optional(),
  messageRequestId: z.string().trim().min(1).optional(),
});

// Shared by every route entry that can open the chat surface.
export type ChatTarget =
  | {
      agentId: string;
      kind: 'draft';
      /** Distinguishes explicit new-session drafts from Agent switches on the current draft. */
      draftId?: string;
      /** Seeds the composer from a handoff, such as an incoming system share. */
      composerHandoff?: string;
      /** Adds a preview selection to the mounted composer without replacing its draft. */
      selectionHandoff?: string;
      /** Identifies the unsent conversation's optional workspace selection. */
      workspaceDraftId?: string;
      sshDraftId?: string;
    }
  | {
      kind: 'session';
      sessionId: string;
      composerHandoff?: string;
      selectionHandoff?: string;
      messageId?: string;
      /** Distinguishes repeated selections of the same search result. */
      messageRequestId?: string;
    };

export type ChatRouteParamsInput = {
  agentId?: string | string[];
  draftId?: string | string[];
  composerHandoff?: string | string[];
  selectionHandoff?: string | string[];
  workspaceDraftId?: string | string[];
  sshDraftId?: string | string[];
  sessionId?: string | string[];
  messageId?: string | string[];
  messageRequestId?: string | string[];
};

/** The mounted chat screen can update its own params before the root router registers. */
export type ChatRouteNavigation = {
  setParams(params: ChatRouteParamsInput & { cloudModel?: string }): void;
};

export type ParsedChatRoute =
  | { status: 'empty' }
  | { status: 'invalid' }
  | { status: 'ready'; target: ChatTarget };

export function chatRouteParams(target: ChatTarget) {
  return target.kind === 'session'
    ? {
        agentId: undefined,
        draftId: undefined,
        composerHandoff: target.composerHandoff,
        selectionHandoff: target.selectionHandoff,
        workspaceDraftId: undefined,
        sshDraftId: undefined,
        sessionId: target.sessionId,
        messageId: target.messageId,
        messageRequestId: target.messageRequestId,
      }
    : {
        agentId: target.agentId,
        draftId: target.draftId,
        composerHandoff: target.composerHandoff,
        selectionHandoff: target.selectionHandoff,
        workspaceDraftId: target.workspaceDraftId,
        sshDraftId: target.sshDraftId,
        sessionId: undefined,
        messageId: undefined,
        messageRequestId: undefined,
      };
}

let localDraftNavigationEpoch = 0;

/** Synchronously disarms any active local draft handoff before navigating to a new draft. */
export function invalidateLocalDraftHandoffs() {
  localDraftNavigationEpoch += 1;
}

export function getLocalDraftNavigationEpoch() {
  return localDraftNavigationEpoch;
}

export function chatHref(target: ChatTarget) {
  return {
    params: chatRouteParams(target),
    pathname: '/' as const,
  };
}

/** Preserves the chat and its draft workspace when returning from another screen. */
export function chatReturnToHref(target: ChatTarget) {
  if (target.kind === 'session') return `/?sessionId=${encodeURIComponent(target.sessionId)}`;

  const params = [`agentId=${encodeURIComponent(target.agentId)}`];
  if (target.draftId) params.push(`draftId=${encodeURIComponent(target.draftId)}`);
  if (target.workspaceDraftId) {
    params.push(`workspaceDraftId=${encodeURIComponent(target.workspaceDraftId)}`);
  }
  if (target.sshDraftId) params.push(`sshDraftId=${encodeURIComponent(target.sshDraftId)}`);
  return `/?${params.join('&')}`;
}

export function parseChatRoute(input: ChatRouteParamsInput): ParsedChatRoute {
  const result = ChatRouteParamsSchema.safeParse({
    agentId: getSingleRouteParam(input.agentId),
    draftId: getSingleRouteParam(input.draftId),
    composerHandoff: getSingleRouteParam(input.composerHandoff),
    selectionHandoff: getSingleRouteParam(input.selectionHandoff),
    workspaceDraftId: getSingleRouteParam(input.workspaceDraftId),
    sshDraftId: getSingleRouteParam(input.sshDraftId),
    sessionId: getSingleRouteParam(input.sessionId),
    messageId: getSingleRouteParam(input.messageId),
    messageRequestId: getSingleRouteParam(input.messageRequestId),
  });

  if (!result.success) {
    return { status: 'invalid' };
  }

  const {
    agentId,
    draftId,
    composerHandoff,
    selectionHandoff,
    workspaceDraftId,
    sshDraftId,
    sessionId,
    messageId,
    messageRequestId,
  } = result.data;
  if (sessionId) {
    return {
      status: 'ready',
      target: {
        kind: 'session',
        sessionId,
        ...(composerHandoff ? { composerHandoff } : {}),
        ...(selectionHandoff ? { selectionHandoff } : {}),
        ...(messageId ? { messageId, messageRequestId } : {}),
      },
    };
  }
  if (agentId) {
    return {
      status: 'ready',
      target: {
        agentId,
        kind: 'draft',
        ...(draftId ? { draftId } : {}),
        ...(composerHandoff ? { composerHandoff } : {}),
        ...(selectionHandoff ? { selectionHandoff } : {}),
        ...(workspaceDraftId ? { workspaceDraftId } : {}),
        ...(sshDraftId ? { sshDraftId } : {}),
      },
    };
  }

  return { status: 'empty' };
}

/** A file preview carries only its source route identity, never draft text or file content. */
export function parseChatPreviewSource(source: string | undefined): ChatTarget | undefined {
  if (!source) return;
  try {
    const params = ChatRouteParamsSchema.parse(JSON.parse(source));
    const route = parseChatRoute(params);
    return route.status === 'ready' ? route.target : undefined;
  } catch {
    return undefined;
  }
}
