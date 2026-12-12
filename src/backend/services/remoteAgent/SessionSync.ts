import {
  agentNotificationSchema,
  applyAgentEvents,
  installAgentCheckpoint,
  type AgentCheckpointPage,
  type AgentInteraction,
  type AgentPart,
  type AgentProjection,
  type ContentRef,
} from '@cherrystudio/remote-protocol/agent';

import type { DesktopNotification } from '@/backend/services/desktopConnections/DesktopSession';
import {
  DesktopUnreachableError,
  RemoteFailureError,
  RemoteTransportError,
} from '@/backend/services/desktopConnections/remoteErrors';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { createScheduledFlush, getStreamingTextIntervalMs } from '@/shared/utils/scheduling';

import { RemoteAgentError } from './RemoteAgentError';
import {
  decodeContent,
  integrity,
  readContent,
  readContentWithRetry,
  type AgentRequest,
} from './remoteContent';
import { isPresentationData } from './remotePresentation';

type Connection = {
  disconnect(): void;
  closeSubscription(subscriptionId: string, signal: AbortSignal): Promise<unknown>;
  refresh?: (signal: AbortSignal) => Promise<void>;
  readContent?: (ref: ContentRef, signal: AbortSignal) => Promise<Uint8Array>;
  request: AgentRequest;
  onNotification(listener: (notification: DesktopNotification) => void): () => void;
};

type Notification = ReturnType<typeof agentNotificationSchema.parse>;
type ReadablePart = Extract<AgentPart, { kind: 'text' | 'reasoning' | 'data' }>;

const TOOL_INPUT_INTERVAL_MS = 100;
const SUBSCRIPTION_CLEANUP_MS = 2000;

function isConnectionError(error: unknown): boolean {
  return (
    error instanceof RemoteTransportError ||
    error instanceof DesktopUnreachableError ||
    (error instanceof RemoteAgentError && error.code === 'CONNECTION_LOST')
  );
}

function isTokenExpiredError(error: unknown): boolean {
  return (
    (error instanceof RemoteAgentError && error.code === 'TOKEN_EXPIRED') ||
    (error instanceof RemoteFailureError && error.reason === 'TOKEN_EXPIRED')
  );
}

function isNotFoundError(error: unknown): boolean {
  return (
    (error instanceof RemoteAgentError && error.code === 'NOT_FOUND') ||
    (error instanceof RemoteFailureError && error.reason === 'NOT_FOUND')
  );
}

/** Matches desktop precedence: prefer persisted when live is from an inactive execution or stale pending. */
function mergeInteractions(
  persisted: AgentInteraction[],
  live: AgentProjection['interactions'],
  activeExecutionId?: string,
): AgentProjection['interactions'] {
  const merged: AgentProjection['interactions'] = Object.create(null);
  for (const item of persisted) merged[item.interactionId] = item;
  for (const [id, item] of Object.entries(live)) {
    const existing = merged[id];
    if (
      existing &&
      (item.executionId !== activeExecutionId ||
        (item.status === 'pending' && existing.status !== 'pending'))
    )
      continue;
    merged[id] = item;
  }
  return merged;
}

/** Synchronizes a session from a desktop replay cursor or checkpoint. */
export class SessionSync {
  private readonly lifetime = new AbortController();
  private readonly subscriptionReply = new AbortController();
  private tail: Promise<void> = Promise.resolve();
  private inbox: Notification[] = [];
  private ack?: { subscriptionId: string; cursor: AgentProjection['cursor'] };
  private acking = false;
  private presenting = false;
  private readonly presentTimer = createScheduledFlush(() => this.queuePresent());
  private unsubscribe?: () => void;
  private subscriptionId?: string;
  private projection?: AgentProjection;
  private replayTargetSeq?: bigint;
  private hasPublished = false;
  private started?: Promise<void>;
  private readonly textCache = new Map<string, string>();
  private readonly materializedParts = new WeakMap<ReadablePart, ReadablePart>();
  private interactionRevision?: string;
  private persistedInteractions: AgentInteraction[] = [];
  constructor(
    readonly sessionId: string,
    private readonly connection: Connection,
    private readonly publish: (projection: AgentProjection, current: boolean) => void,
    private readonly failed: (error: unknown) => void,
    initialProjection?: AgentProjection,
  ) {
    if (initialProjection?.cursor.sessionId === sessionId) this.projection = initialProjection;
  }
  get current() {
    return this.projection;
  }
  refreshContent() {
    if (this.lifetime.signal.aborted || !this.projection || !this.subscriptionId) return;
    this.queuePresent();
  }
  private isCurrent(): boolean {
    return this.replayTargetSeq === undefined;
  }
  private emit(projection: AgentProjection, current: boolean) {
    this.hasPublished = true;
    this.publish(projection, current);
  }
  start(previousCleanup?: Promise<void>): Promise<void> {
    if (this.started) return this.started;
    this.unsubscribe = this.connection.onNotification((notification) => {
      if (!notification.method.startsWith('agent.')) return;
      const parsed = agentNotificationSchema.safeParse({ jsonrpc: '2.0', ...notification });
      if (!parsed.success) {
        this.failed(new RemoteAgentError('PROTOCOL_ERROR'));
        return;
      }
      const event = parsed.data;
      if (event.params.subscriptionId !== this.subscriptionId) return;
      this.inbox.push(event);
      if (this.inbox.length === 1)
        void this.enqueue(() => this.applyInbox()).catch(() => undefined);
    });
    this.started = this.enqueue(async () => {
      if (previousCleanup) await previousCleanup;
      this.lifetime.signal.throwIfAborted();
      await this.prepare();
    });
    return this.started;
  }
  /** Applies every batch that arrived meanwhile, then presents once; ACK tracks application, not rendering. */
  private async applyInbox() {
    let applied = false;
    let structural = false;
    let interval = Infinity;
    try {
      while (this.inbox.length) {
        const event = this.inbox[0]!;
        if (event.params.subscriptionId === this.subscriptionId) {
          if (event.method === 'agent.subscriptions.resetRequired') {
            applied = false;
            await this.prepare(false);
          } else {
            if (!this.projection) throw new RemoteAgentError('PROTOCOL_ERROR');
            const parts = event.params.events.flatMap((item) =>
              item.kind === 'part.created' || item.kind === 'part.replaced'
                ? [item.payload.part]
                : [],
            );
            const content = await this.materialize(parts);
            this.lifetime.signal.throwIfAborted();
            const result = applyAgentEvents(this.projection, event.params, content, integrity);
            if (result.ok) {
              const previous = this.projection;
              this.projection = result.projection;
              applied = true;
              if (
                this.replayTargetSeq !== undefined &&
                BigInt(this.projection.cursor.seq) >= this.replayTargetSeq
              ) {
                this.replayTargetSeq = undefined;
                structural = true;
              }
              for (const item of event.params.events) {
                if (item.kind !== 'part.append') {
                  structural = true;
                  break;
                }
                const part = previous.parts[item.payload.partId];
                const delay =
                  (part?.kind === 'text' || part?.kind === 'reasoning') && 'text' in part.content
                    ? getStreamingTextIntervalMs(part.content.text.length)
                    : TOOL_INPUT_INTERVAL_MS;
                interval = Math.min(interval, delay);
              }
            } else {
              applied = false;
              await this.prepare(false);
            }
          }
        }
        // Removing only after handling keeps later notifications from starting a second drain.
        this.inbox.shift();
      }
    } catch (error) {
      this.inbox = [];
      throw error;
    }
    if (!applied || !this.projection || !this.subscriptionId) return;
    this.acknowledge(this.subscriptionId, this.projection.cursor);
    if (this.presenting) return;
    if (structural || !Number.isFinite(interval)) this.queuePresent();
    else this.presentTimer.schedule(interval);
  }
  private acknowledge(subscriptionId: string, cursor: AgentProjection['cursor']) {
    this.ack = { subscriptionId, cursor };
    if (this.acking) return;
    this.acking = true;
    void (async () => {
      try {
        for (let ack = this.ack; ack; ack = this.ack) {
          this.ack = undefined;
          if (ack.subscriptionId !== this.subscriptionId) continue;
          try {
            await this.connection.request('agent.subscriptions.ack', ack, this.lifetime.signal);
          } catch (error) {
            let failure: unknown = error;
            if (
              !this.lifetime.signal.aborted &&
              ack.subscriptionId === this.subscriptionId &&
              isTokenExpiredError(error) &&
              this.connection.refresh
            ) {
              try {
                await this.connection.refresh(this.lifetime.signal);
                if (this.lifetime.signal.aborted || ack.subscriptionId !== this.subscriptionId)
                  return;
                const latest = this.takeLatestAck(ack);
                await this.connection.request(
                  'agent.subscriptions.ack',
                  latest,
                  this.lifetime.signal,
                );
                continue;
              } catch (retryError) {
                failure = retryError;
              }
            }
            // A reset may close the subscription while its last ACK is in flight.
            if (!this.lifetime.signal.aborted && ack.subscriptionId === this.subscriptionId)
              this.failed(failure);
            return;
          }
        }
      } finally {
        this.acking = false;
      }
    })();
  }
  private takeLatestAck(fallback: { subscriptionId: string; cursor: AgentProjection['cursor'] }): {
    subscriptionId: string;
    cursor: AgentProjection['cursor'];
  } {
    const next = this.ack;
    if (next?.subscriptionId === fallback.subscriptionId) {
      this.ack = undefined;
      return next;
    }
    return fallback;
  }
  private queuePresent() {
    this.presentTimer.cancel();
    if (this.presenting) return;
    this.presenting = true;
    void this.enqueue(async () => {
      this.presenting = false;
      if (this.projection) await this.present(this.projection, this.isCurrent());
    }).catch(() => undefined);
  }
  private enqueue(work: () => Promise<void>): Promise<void> {
    const pending = this.tail.then(async () => {
      this.lifetime.signal.throwIfAborted();
      await work();
    });
    this.tail = pending.catch((error: unknown) => {
      if (!this.lifetime.signal.aborted) this.failed(error);
    });
    return pending;
  }
  private read(ref: ContentRef) {
    return readContentWithRetry(
      () =>
        this.connection.readContent?.(ref, this.lifetime.signal) ??
        readContent(this.connection.request, this.sessionId, ref, this.lifetime.signal),
      this.lifetime.signal,
    );
  }
  private async materialize(parts: AgentPart[]) {
    const content: Record<string, Uint8Array> = Object.create(null);
    for (const part of parts) {
      if (
        (part.kind !== 'text' && part.kind !== 'reasoning' && part.kind !== 'tool-input') ||
        part.state !== 'streaming' ||
        !('ref' in part.content)
      )
        continue;
      const ref = part.content.ref;
      const key = `${ref.contentId}:${ref.revision}`;
      if (!content[key]) content[key] = await this.read(ref);
    }
    return content;
  }
  private async prepare(allowReplay = true): Promise<void> {
    if (this.projection && this.hasPublished) this.emit(this.projection, false);
    await this.closeSubscription();
    this.lifetime.signal.throwIfAborted();
    this.replayTargetSeq = undefined;
    const cursor =
      allowReplay && this.projection?.cursor.sessionId === this.sessionId
        ? this.projection.cursor
        : undefined;
    // Keep the reply during the cleanup window so the desktop subscription can be closed by ID.
    const signal = this.subscriptionReply.signal;
    const prepared = await this.waitForSubscription(
      this.connection.request(
        'agent.sessions.subscribe',
        { sessionId: this.sessionId, ...(cursor ? { cursor } : {}) },
        signal,
      ),
      signal,
    );
    this.subscriptionId = prepared.subscriptionId;
    this.lifetime.signal.throwIfAborted();
    if (prepared.mode === 'replay') {
      if (
        !cursor ||
        !this.projection ||
        prepared.fromCursor.sessionId !== this.sessionId ||
        prepared.fromCursor.streamEpoch !== this.projection.cursor.streamEpoch ||
        prepared.fromCursor.seq !== this.projection.cursor.seq ||
        prepared.highWatermark.sessionId !== this.sessionId ||
        prepared.highWatermark.streamEpoch !== this.projection.cursor.streamEpoch ||
        BigInt(prepared.highWatermark.seq) < BigInt(prepared.fromCursor.seq)
      )
        throw new RemoteAgentError('PROTOCOL_ERROR');
      const highWatermark = BigInt(prepared.highWatermark.seq);
      const caughtUp = BigInt(this.projection.cursor.seq) >= highWatermark;
      this.replayTargetSeq = caughtUp ? undefined : highWatermark;
      try {
        await this.connection.request(
          'agent.subscriptions.activate',
          { subscriptionId: prepared.subscriptionId, appliedCursor: this.projection.cursor },
          this.lifetime.signal,
        );
      } catch (error) {
        if (
          !this.lifetime.signal.aborted &&
          error instanceof RemoteAgentError &&
          (error.code === 'RESET_REQUIRED' || error.code === 'CHECKPOINT_EXPIRED')
        ) {
          await this.prepare(false);
          return;
        }
        throw error;
      }
      this.lifetime.signal.throwIfAborted();
      await this.present(this.projection, caughtUp);
      return;
    }
    if (prepared.mode !== 'checkpoint') throw new RemoteAgentError('PROTOCOL_ERROR');
    this.interactionRevision = undefined;
    const pages: AgentCheckpointPage[] = [];
    let pageCursor: string | undefined;
    for (let index = 0; index < prepared.checkpoint.pageCount; index++) {
      const page = await this.connection.request(
        'agent.checkpoints.read',
        {
          subscriptionId: prepared.subscriptionId,
          checkpointId: prepared.checkpoint.checkpointId,
          ...(pageCursor ? { pageCursor } : {}),
        },
        this.lifetime.signal,
      );
      pages.push(page);
      pageCursor = page.nextCursor ?? undefined;
    }
    const content = await this.materialize(
      pages.flatMap((page) =>
        page.items.flatMap((item) => (item.kind === 'part' ? [item.value] : [])),
      ),
    );
    const installed = installAgentCheckpoint(prepared.checkpoint, pages, content, integrity);
    if (!installed.ok || installed.cursor.sessionId !== this.sessionId)
      throw new RemoteAgentError('PROTOCOL_ERROR');
    await this.updateProjection(installed.projection, false);
    await this.connection.request(
      'agent.subscriptions.activate',
      { subscriptionId: prepared.subscriptionId, appliedCursor: installed.cursor },
      this.lifetime.signal,
    );
    this.lifetime.signal.throwIfAborted();
    await this.present(installed.projection, true);
  }
  private async updateProjection(projection: AgentProjection, current = true) {
    this.lifetime.signal.throwIfAborted();
    this.projection = projection;
    await this.present(projection, current);
  }
  private async present(projection: AgentProjection, current: boolean) {
    this.lifetime.signal.throwIfAborted();
    this.presentTimer.markFlushed();
    const parts = { ...projection.parts };
    const view = () => ({
      ...projection,
      parts: { ...parts },
      interactions: mergeInteractions(
        this.persistedInteractions,
        projection.interactions,
        projection.session.activeExecutionId,
      ),
    });
    const retained = new Set<string>();
    const missing: { part: ReadablePart; ref: ContentRef; key: string }[] = [];
    for (const part of Object.values(parts)) {
      if (
        (part.kind === 'text' || part.kind === 'reasoning' || isPresentationData(part)) &&
        'ref' in part.content
      ) {
        const ref = part.content.ref;
        const key = `${ref.contentId}:${ref.revision}:${ref.sha256}`;
        retained.add(key);
        const text = this.textCache.get(key);
        if (text !== undefined) parts[part.partId] = this.materialized(part, text);
        else missing.push({ part, ref, key });
      }
    }
    for (const key of this.textCache.keys()) if (!retained.has(key)) this.textCache.delete(key);
    const refresh = current && this.interactionRevision !== projection.session.historyRevision;
    // Readable projection need not wait for content or persisted interactions.
    // Only the final publication below grants current operation targets.
    if (missing.length || refresh) this.emit(view(), false);
    for (const { part, ref, key } of missing) {
      try {
        const text = decodeContent(await this.read(ref));
        this.textCache.set(key, text);
        parts[part.partId] = this.materialized(part, text);
      } catch (error) {
        this.lifetime.signal.throwIfAborted();
        if (isConnectionError(error)) throw error;
      }
    }
    this.lifetime.signal.throwIfAborted();
    if (missing.length && refresh) this.emit(view(), false);
    if (refresh) {
      const interactions: AgentInteraction[] = [];
      let cursor: string | undefined;
      do {
        const page = await this.connection.request(
          'agent.interactions.list',
          { sessionId: this.sessionId, cursor },
          this.lifetime.signal,
        );
        interactions.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      this.persistedInteractions = interactions;
      this.interactionRevision = projection.session.historyRevision;
    }
    this.lifetime.signal.throwIfAborted();
    this.emit(view(), current);
  }
  /** Unchanged parts keep one materialized object, so message views projected from them are reused. */
  private materialized(part: ReadablePart, text: string): ReadablePart {
    let value = this.materializedParts.get(part);
    if (!value) {
      value = { ...part, content: { text } };
      this.materializedParts.set(part, value);
    }
    return value;
  }
  private async waitForSubscription<T>(request: Promise<T>, signal: AbortSignal): Promise<T> {
    try {
      return await request;
    } catch (error) {
      // With no verdict the desktop may still own the subscription. Disconnecting releases it.
      if (
        signal.aborted ||
        error instanceof RemoteTransportError ||
        (error instanceof RemoteAgentError && error.code === 'CONNECTION_LOST')
      )
        this.connection.disconnect();
      throw error;
    }
  }
  private async closeSubscription() {
    const subscriptionId = this.subscriptionId;
    if (!subscriptionId) return;
    if (this.subscriptionReply.signal.aborted) {
      this.subscriptionId = undefined;
      this.connection.disconnect();
      return;
    }
    const timeout = new AbortController();
    const linked = linkAbortSignals([timeout.signal, this.subscriptionReply.signal]);
    const timer = setTimeout(() => timeout.abort(), SUBSCRIPTION_CLEANUP_MS);
    try {
      const { signal } = linked;
      const sendClose = () =>
        this.lifetime.signal.aborted
          ? this.connection.closeSubscription(subscriptionId, signal)
          : this.connection.request('agent.subscriptions.close', { subscriptionId }, signal);
      const disconnectIfOpen = (error: unknown) => {
        if (signal.aborted || isConnectionError(error) || isNotFoundError(error)) return;
        this.connection.disconnect();
      };
      try {
        await this.waitForSubscription(sendClose(), signal);
      } catch (error) {
        if (isNotFoundError(error)) return;
        if (!isTokenExpiredError(error) || signal.aborted) {
          disconnectIfOpen(error);
          throw error;
        }
        if (!this.connection.refresh) {
          this.connection.disconnect();
          throw error;
        }
        try {
          await this.waitForSubscription(
            this.connection.refresh(signal).then(() => sendClose()),
            signal,
          );
        } catch (retryError) {
          if (isNotFoundError(retryError)) return;
          disconnectIfOpen(retryError);
          throw retryError;
        }
      }
    } finally {
      this.subscriptionId = undefined;
      clearTimeout(timer);
      linked.dispose();
    }
  }
  stop() {
    if (this.lifetime.signal.aborted) return;
    this.lifetime.abort();
    this.presentTimer.cancel();
    this.unsubscribe?.();
    const timer = setTimeout(() => this.subscriptionReply.abort(), SUBSCRIPTION_CLEANUP_MS);
    this.tail = this.tail
      .then(() => this.closeSubscription())
      .catch(() => undefined)
      .finally(() => {
        this.subscriptionId = undefined;
        clearTimeout(timer);
      });
  }
  async drain() {
    await this.tail;
  }
}
