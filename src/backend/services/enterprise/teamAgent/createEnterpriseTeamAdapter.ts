import { fromByteArray } from 'base64-js';
import { fetch as expoFetch } from 'expo/fetch';
import { v4 as uuid } from 'uuid';
import * as z from 'zod';

import { isHttpError } from '@/backend/services/http';
import type { TeamAgentAdapter, TeamAgentConnection } from '@/backend/services/teamAgent';
import { linkAbortSignals, type LinkedAbortSignal } from '@/backend/utils/linkAbortSignals';
import { raceAbort } from '@/backend/utils/raceAbort';
import { AccountError } from '@/shared/contracts/account';
import {
  TeamAgentError,
  type TeamAgent,
  type TeamSession,
  type TeamSessionRef,
  type TeamSubmission,
  type TeamSubmitResult,
} from '@/shared/contracts/teamAgent';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { imageMediaTypeFromHeader } from '@/shared/utils/imageFileTypes';
import { createScheduledFlush, getStreamingTextIntervalMs } from '@/shared/utils/scheduling';

import type { AccountRuntime } from '../account/AccountRuntime';
import { createEnterpriseRequest } from '../enterpriseApi';
import {
  chatViewSchema,
  decodePartContentRef,
  detailSchema,
  employeeAgentId,
  employeesSchema,
  employeeTarget,
  employeeView,
  isReady,
  partChunkSchema,
  runSchema,
  sessionSchema,
  type Employee,
  type EmployeeSession,
} from './employeeProtocol';
import { createEmployeeStreamParser } from './employeeSnapshots';
import {
  type EmployeeTranscript,
  prependHistoryPage,
  reduceEmployeeChatEvent,
} from './employeeTranscript';

const logger = loggerService.withContext('EnterpriseTeamAgent');

function withQuery(basePath: string, query: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const encoded = params.toString();
  return encoded ? `${basePath}?${encoded}` : basePath;
}

const sessionMapKey = (target: TeamSessionRef) =>
  JSON.stringify([target.agentId, target.sessionId]);

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_PORTRAIT_BYTES = 1024 * 1024;
const PORTRAIT_MEDIA_TYPES = new Set([
  'image/webp',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/avif',
]);
const inputSchema = z
  .string()
  .min(1)
  .max(16000)
  .refine((text) => text.trim().length > 0 && !text.includes('\0'));
function teamError(error: unknown): TeamAgentError {
  if (error instanceof TeamAgentError) return error;
  if (error instanceof AccountError) return new TeamAgentError('signed-out');
  if (error instanceof z.ZodError) return new TeamAgentError('unsupported');
  const status = isHttpError(error) ? error.status : undefined;
  const code =
    status === 401
      ? 'signed-out'
      : status === 403 || status === 404
        ? 'not-visible'
        : status === 422
          ? 'unsupported'
          : status === 400
            ? 'invalid-input'
            : status === 409
              ? 'busy'
              : status === 503
                ? 'unavailable'
                : 'offline';
  return new TeamAgentError(code, status);
}
const explicitRejection = (error: unknown) =>
  error instanceof TeamAgentError &&
  error.status !== undefined &&
  [400, 401, 403, 404, 409, 422, 429].includes(error.status);

/** Enterprise account details stay here; the common team owner receives only normalized values. */
export function createEnterpriseTeamAdapter(
  account: Pick<AccountRuntime, 'getEnterpriseContext' | 'createEnterpriseSession' | 'subscribe'>,
): TeamAgentAdapter {
  let cached: TeamAgentConnection | null = null;
  return {
    subscribe: account.subscribe,
    current() {
      const context = account.getEnterpriseContext();
      if (!context) {
        cached = null;
        return null;
      }
      if (cached?.context.key === context.key) return cached;
      const session = account.createEnterpriseSession();
      const request = createEnterpriseRequest({
        baseUrl: context.address,
        session,
      });
      const employees = new Map<string, Employee>();
      const sessions = new Map<string, EmployeeSession[]>();
      const transcripts = new Map<string, EmployeeTranscript>();
      const streamVersions = new Map<string, number>();
      const readVersions = new Map<string, number>();
      const freshSessions = new Set<string>();
      const clearTranscript = (key: string) => {
        transcripts.delete(key);
        streamVersions.delete(key);
        readVersions.delete(key);
        freshSessions.delete(key);
      };
      const portraits = new Map<string, { key: string; uri: string | undefined }>();
      const portraitInFlight = new Map<
        string,
        { key: string; signal: AbortSignal; promise: Promise<string | undefined> }
      >();
      const assertCurrent = () => {
        if (account.getEnterpriseContext()?.key !== context.key)
          throw new TeamAgentError('retired');
      };
      const read = async <T>(work: () => Promise<T>) => {
        assertCurrent();
        try {
          const result = await work();
          assertCurrent();
          return result;
        } catch (error) {
          assertCurrent();
          throw teamError(error);
        }
      };
      const base = (id: string) => {
        const target = employeeTarget(id);
        return `/ai-employees/${target.employeeId}/agents/${target.agentId}`;
      };
      const path = (target: TeamSessionRef) => {
        if (!z.uuid().safeParse(target.sessionId).success)
          throw new TeamAgentError('invalid-input');
        return `${base(target.agentId)}/sessions/${target.sessionId}`;
      };
      const employeeFor = (id: string) => {
        const { employeeId, agentId } = employeeTarget(id);
        const employee = employees.get(employeeId);
        if (!employee?.agents.some((agent) => agent.id === agentId))
          throw new TeamAgentError('not-visible');
        return { employee, agentId };
      };
      const sessionValue = (id: string, session: EmployeeSession): TeamSession => {
        const { employee, agentId } = employeeFor(id);
        return {
          agentId: id,
          sessionId: session.id,
          title: session.title,
          createdAt: session.createdAt ?? session.created_at,
          canDelete:
            isReady(employee, agentId) &&
            employee.runtimeKind === 'astra' &&
            session.canDelete === true,
        };
      };
      const listSessions = (id: string, signal: AbortSignal) =>
        read(async () => {
          const response = await request<unknown>({
            method: 'GET',
            path: `${base(id)}/sessions`,
            signal,
            maxResponseBytes: MAX_RESPONSE_BYTES,
          });
          const rows = z.object({ sessions: z.array(sessionSchema) }).parse(response.data).sessions;
          sessions.set(id, rows);
          return rows.map((session) => sessionValue(id, session));
        });
      const metadata = async (target: TeamSessionRef, signal: AbortSignal) => {
        const findSession = () =>
          sessions.get(target.agentId)?.find((row) => row.id === target.sessionId);
        let session = findSession();
        if (!session) {
          await listSessions(target.agentId, signal);
          session = findSession();
        }
        if (!session) throw new TeamAgentError('not-visible');
        return { ...employeeFor(target.agentId), session };
      };
      const loadView = (
        target: TeamSessionRef,
        signal: AbortSignal,
        query?: { before?: string; limit?: number },
      ) =>
        read(async () => {
          const meta = await metadata(target, signal);
          const response = await request<unknown>({
            method: 'GET',
            path: withQuery(path(target), {
              protocol: 'v2',
              before: query?.before,
              limit: query?.limit,
            }),
            signal,
            maxResponseBytes: MAX_RESPONSE_BYTES,
          });
          const view = chatViewSchema.parse(response.data);
          return { view, meta };
        });
      const postRun = (target: TeamSessionRef, submission: TeamSubmission, signal: AbortSignal) =>
        read(async () => {
          const response = await request<unknown>({
            method: 'POST',
            path: `${path(target)}/inputs`,
            body: submission,
            signal,
            maxResponseBytes: MAX_RESPONSE_BYTES,
          });
          return runSchema.parse(response.data);
        });
      cached = {
        context: { bindingId: 'enterprise', key: context.key, name: context.name },
        listAgents: (signal) =>
          read(async () => {
            const response = await request<unknown>({
              method: 'GET',
              path: '/ai-employees',
              signal,
              maxResponseBytes: MAX_RESPONSE_BYTES,
            });
            const rows = employeesSchema.parse(response.data);
            employees.clear();
            const result: TeamAgent[] = [];
            for (const employee of rows) {
              employees.set(employee.id, employee);
              for (const agent of employee.agents) {
                const ready = isReady(employee, agent.id);
                const status = ready
                  ? 'ready'
                  : employee.status === 'failed' || agent.status === 'failed'
                    ? 'failed'
                    : employee.status === 'stopped' ||
                        employee.runtimeStatus === 'stopped' ||
                        agent.status === 'stopped'
                      ? 'stopped'
                      : 'preparing';
                result.push({
                  id: employeeAgentId(employee.id, agent.id),
                  name: agent.name,
                  description: agent.description,
                  groupName: employee.name,
                  canCreateSession: ready,
                  status,
                  portraitKey: agent.portraitId == null ? null : String(agent.portraitId),
                  maxInputLength: 16000,
                });
              }
            }
            const portraitKeys = new Map(result.map((agent) => [agent.id, agent.portraitKey]));
            for (const id of sessions.keys()) {
              if (!portraitKeys.has(id)) {
                sessions.delete(id);
                for (const key of transcripts.keys()) {
                  const [agentId] = JSON.parse(key) as [string, string];
                  if (agentId === id) clearTranscript(key);
                }
              }
            }
            for (const key of freshSessions) {
              const [agentId] = JSON.parse(key) as [string, string];
              if (!portraitKeys.has(agentId)) freshSessions.delete(key);
            }
            for (const [id, { key }] of portraits)
              if (portraitKeys.get(id) !== key) portraits.delete(id);
            for (const [id, { key }] of portraitInFlight)
              if (portraitKeys.get(id) !== key) portraitInFlight.delete(id);
            return result;
          }),
        listSessions,
        createSession: (id, signal) =>
          read(async () => {
            const { employee, agentId } = employeeFor(id);
            if (!isReady(employee, agentId)) throw new TeamAgentError('unavailable');
            const response = await request<unknown>({
              method: 'POST',
              path: `${base(id)}/sessions`,
              body: { id: uuid() },
              signal,
              maxResponseBytes: MAX_RESPONSE_BYTES,
            });
            const created = sessionSchema.parse(response.data);
            const canSendInitial =
              created.channel === false ||
              (employee.runtimeKind === 'hermes' && created.channel === undefined);
            if (canSendInitial) {
              freshSessions.add(sessionMapKey({ agentId: id, sessionId: created.id }));
            }
            if (created.channel !== undefined || employee.runtimeKind === 'hermes') {
              const existing = sessions.get(id);
              sessions.set(
                id,
                existing
                  ? [created, ...existing.filter((row) => row.id !== created.id)]
                  : [created],
              );
            } else {
              sessions.delete(id);
            }
            return {
              ...sessionValue(id, created),
              ...(canSendInitial ? { canSendInitial: true } : {}),
            };
          }),
        deleteSession: (target, signal) =>
          read(async () => {
            await request({
              method: 'DELETE',
              path: path(target),
              signal,
              maxResponseBytes: MAX_RESPONSE_BYTES,
            });
            sessions.delete(target.agentId);
            clearTranscript(sessionMapKey(target));
          }),
        releaseSession: (target) => clearTranscript(sessionMapKey(target)),
        readDetail: (id, signal) =>
          read(async () => {
            const response = await request<unknown>({
              method: 'GET',
              path: `${base(id)}/configuration`,
              signal,
              maxResponseBytes: MAX_RESPONSE_BYTES,
            });
            return detailSchema.parse(response.data);
          }),
        readPortrait: async (id, signal) => {
          try {
            assertCurrent();
            signal.throwIfAborted();
            const { employee, agentId } = employeeFor(id);
            const portraitId = employee.agents.find((agent) => agent.id === agentId)?.portraitId;
            if (portraitId == null) {
              portraits.delete(id);
              return undefined;
            }
            const key = String(portraitId);
            const cachedPortrait = portraits.get(id);
            if (cachedPortrait?.key === key) return cachedPortrait.uri;
            portraits.delete(id);
            const pending = portraitInFlight.get(id);
            if (pending?.key === key && !pending.signal.aborted)
              return await raceAbort(pending.promise, signal);
            const promise: Promise<string | undefined> = read(async () => {
              const response = await request<ArrayBuffer>({
                method: 'GET',
                path: `${base(id)}/portrait`,
                signal,
                responseType: 'arraybuffer',
                maxResponseBytes: MAX_PORTRAIT_BYTES,
              });
              const bytes = new Uint8Array(response.data);
              const mediaType = imageMediaTypeFromHeader(bytes);
              if (!mediaType || !PORTRAIT_MEDIA_TYPES.has(mediaType)) return undefined;
              return `data:${mediaType};base64,${fromByteArray(bytes)}`;
            })
              .then((uri) => {
                signal.throwIfAborted();
                if (portraitInFlight.get(id)?.promise !== promise) return undefined;
                portraits.set(id, { key, uri });
                return uri;
              })
              .finally(() => {
                if (portraitInFlight.get(id)?.promise === promise) portraitInFlight.delete(id);
              });
            portraitInFlight.set(id, { key, signal, promise });
            return await promise;
          } catch (error) {
            assertCurrent();
            if (error instanceof TeamAgentError && ['signed-out', 'retired'].includes(error.code))
              throw error;
            return undefined;
          }
        },
        readView: async (target, signal) => {
          const key = sessionMapKey(target);
          const streamVersion = streamVersions.get(key) ?? 0;
          const readVersion = (readVersions.get(key) ?? 0) + 1;
          readVersions.set(key, readVersion);
          const { view, meta } = await loadView(target, signal);
          signal.throwIfAborted();
          const current = transcripts.get(key);
          if ((readVersions.get(key) ?? 0) !== readVersion) {
            return employeeView(current ?? view, meta.employee, meta.agentId, meta.session);
          }
          if (current) {
            const rewoundCursor =
              current.cursor !== undefined &&
              view.cursor !== undefined &&
              BigInt(view.cursor) < BigInt(current.cursor);
            const supersededByStream =
              (streamVersions.get(key) ?? 0) !== streamVersion &&
              (current.cursor === undefined ||
                view.cursor === undefined ||
                BigInt(view.cursor) <= BigInt(current.cursor));
            if (rewoundCursor || supersededByStream) {
              return employeeView(current, meta.employee, meta.agentId, meta.session);
            }
          }
          const next = reduceEmployeeChatEvent(current, { type: 'reset', view })!;
          freshSessions.delete(key);
          transcripts.set(key, next);
          return employeeView(next, meta.employee, meta.agentId, meta.session);
        },
        loadOlder: async (target, signal) => {
          const key = sessionMapKey(target);
          const current = transcripts.get(key);
          const before = current?.before;
          if (!current || !before) return null;
          const { view, meta } = await loadView(target, signal, { before });
          signal.throwIfAborted();
          const latest = transcripts.get(key);
          if (!latest || latest.before !== before || latest.generation !== current.generation)
            return null;
          const merged = prependHistoryPage(latest, view);
          transcripts.set(key, merged);
          return employeeView(merged, meta.employee, meta.agentId, meta.session);
        },
        readPartContent: (target, ref, signal) =>
          read(async () => {
            const { entryId, partIndex } = decodePartContentRef(ref);
            const encoder = new TextEncoder();
            const chunks: string[] = [];
            let bytes = 0;
            let cursor: string | undefined;
            let content: { totalBytes: number; encoding: string } | undefined;
            do {
              const response = await request<unknown>({
                method: 'GET',
                path: withQuery(`${path(target)}/entries/${entryId}/parts/${partIndex}`, {
                  cursor,
                }),
                signal,
                maxResponseBytes: MAX_RESPONSE_BYTES,
              });
              const page = partChunkSchema.parse(response.data);
              bytes += encoder.encode(page.chunk).length;
              content ??= page;
              if (
                page.entryId !== entryId ||
                page.partIndex !== partIndex ||
                page.totalBytes !== content.totalBytes ||
                page.encoding !== content.encoding ||
                page.totalBytes > MAX_RESPONSE_BYTES ||
                bytes > page.totalBytes ||
                page.done !== (bytes === page.totalBytes) ||
                (!page.done && (!page.chunk || page.nextCursor !== String(bytes)))
              )
                throw new TeamAgentError('unsupported');
              chunks.push(page.chunk);
              cursor = page.done ? undefined : page.nextCursor;
            } while (cursor !== undefined);
            return chunks.join('');
          }),
        watch: (target, signal, snapshot) =>
          read(async () => {
            const meta = await metadata(target, signal);
            const key = sessionMapKey(target);
            let idle = new AbortController();
            let idleTimedOut = false;
            let linked: LinkedAbortSignal | undefined;
            let timer: ReturnType<typeof setTimeout> | undefined;
            const heartbeat = () => {
              clearTimeout(timer);
              timer = setTimeout(() => {
                idleTimedOut = true;
                idle.abort();
              }, 45_000);
            };
            const connect = async () => {
              for (let attempt = 0; ; attempt++) {
                signal.throwIfAborted();
                const token = await session.getProductToken();
                assertCurrent();
                signal.throwIfAborted();
                linked = linkAbortSignals([signal, idle.signal]);
                heartbeat();
                const after = transcripts.get(key)?.cursor;
                const response = await expoFetch(
                  `${context.address}${withQuery(`${path(target)}/events`, { protocol: 'v2', after })}`,
                  {
                    headers: {
                      Authorization: `Bearer ${token}`,
                      Accept: 'text/event-stream',
                      'Cache-Control': 'no-store, no-cache',
                      Pragma: 'no-cache',
                    },
                    signal: linked.signal,
                    redirect: 'error',
                    credentials: 'omit',
                  },
                );
                if (response.status !== 401) return response;
                clearTimeout(timer);
                await response.body?.cancel().catch(() => {});
                idle.abort();
                linked.dispose();
                assertCurrent();
                signal.throwIfAborted();
                if (attempt === 1) {
                  session.reportRejected?.();
                  throw new TeamAgentError('signed-out', 401);
                }
                await session.refuseProductToken(token);
                assertCurrent();
                idle = new AbortController();
                idleTimedOut = false;
              }
            };
            let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
            const present = () => {
              if (signal.aborted) return;
              assertCurrent();
              const transcript = transcripts.get(key);
              if (!transcript) return;
              const currentMeta = employeeFor(target.agentId);
              snapshot(
                employeeView(transcript, currentMeta.employee, currentMeta.agentId, meta.session),
              );
            };
            let presentationError: unknown;
            const textFlush = createScheduledFlush(() => {
              try {
                present();
              } catch (error) {
                // Route asynchronous projection failures through the watcher's error handling.
                presentationError = error;
                idle.abort();
              }
            });
            try {
              const response = await connect();
              assertCurrent();
              if (!response.ok) {
                await response.body?.cancel().catch(() => {});
                throw new TeamAgentError(
                  response.status === 403 || response.status === 404
                    ? 'not-visible'
                    : response.status === 422
                      ? 'unsupported'
                      : response.status === 503
                        ? 'unavailable'
                        : 'offline',
                  response.status,
                );
              }
              if (
                !response.headers.get('content-type')?.includes('text/event-stream') ||
                !response.body
              ) {
                await response.body?.cancel().catch(() => {});
                throw new TeamAgentError('unsupported');
              }
              let terminal = false;
              const parse = createEmployeeStreamParser((event) => {
                assertCurrent();
                signal.throwIfAborted();
                if (terminal) return;
                const current = transcripts.get(key);
                const next = reduceEmployeeChatEvent(current, event);
                if (next && next !== current) {
                  transcripts.set(key, next);
                  streamVersions.set(key, (streamVersions.get(key) ?? 0) + 1);
                  // Apply every delta immediately. Only coalesce pure text projections.
                  if (
                    event.type === 'live-delta' &&
                    !event.streamDone &&
                    event.run === undefined &&
                    event.queued === undefined &&
                    event.pending === undefined
                  ) {
                    for (const { partIndex, type } of event.deltas) {
                      const part = current?.live?.parts[partIndex];
                      if (part?.type === type)
                        textFlush.schedule(getStreamingTextIntervalMs(part.text.length));
                    }
                  } else {
                    textFlush.markFlushed();
                    present();
                  }
                }
                // A settled run can still have trailing messages, tool results and reply metadata.
                terminal = event.streamDone === true;
              });
              reader = response.body.getReader();
              const decoder = new TextDecoder();
              while (true) {
                const chunk = await reader.read();
                if (chunk.done || idle.signal.aborted) break;
                heartbeat();
                parse(decoder.decode(chunk.value, { stream: true }));
                if (terminal) break;
              }
              if (presentationError) throw presentationError;
              return terminal;
            } catch (error) {
              if (presentationError) throw presentationError;
              if (idleTimedOut && !signal.aborted && !(error instanceof TeamAgentError))
                return false;
              throw error;
            } finally {
              clearTimeout(timer);
              idle.abort();
              linked?.dispose();
              const pending = textFlush.isScheduled();
              textFlush.cancel();
              await reader?.cancel().catch(() => {});
              if (pending) present();
            }
          }),
        submit: async (target, submission, signal): Promise<TeamSubmitResult> => {
          const assertSubmitting = () => {
            if (signal.aborted) throw new TeamAgentError('retired');
            assertCurrent();
          };
          assertSubmitting();
          if (!inputSchema.safeParse(submission.input).success) return 'rejected';
          const key = sessionMapKey(target);
          const isFresh = freshSessions.delete(key);
          const cachedTranscript = transcripts.get(key);
          const cachedSession = sessions
            .get(target.agentId)
            ?.find((row) => row.id === target.sessionId);
          let view: { idempotentSubmit: boolean } | undefined;
          let employee: Employee;
          if (cachedTranscript && cachedSession) {
            const meta = { ...employeeFor(target.agentId), session: cachedSession };
            if (!employeeView(cachedTranscript, meta.employee, meta.agentId, meta.session).canSend)
              return 'rejected';
            view = cachedTranscript;
            employee = meta.employee;
          } else if (isFresh) {
            const meta = employeeFor(target.agentId);
            if (!isReady(meta.employee, meta.agentId)) return 'rejected';
            employee = meta.employee;
          } else {
            const loaded = await loadView(target, signal).catch((error: unknown) => {
              assertSubmitting();
              throw error;
            });
            assertSubmitting();
            if (
              !employeeView(
                loaded.view,
                loaded.meta.employee,
                loaded.meta.agentId,
                loaded.meta.session,
              ).canSend
            )
              return 'rejected';
            view = loaded.view;
            employee = loaded.meta.employee;
          }
          assertSubmitting();
          let run;
          try {
            run = await postRun(target, submission, signal);
          } catch (error) {
            assertSubmitting();
            if (explicitRejection(error)) return 'rejected';
            try {
              const response = await request<unknown>({
                method: 'GET',
                path: `${path(target)}/inputs/${submission.requestId}`,
                signal,
                maxResponseBytes: MAX_RESPONSE_BYTES,
              });
              assertSubmitting();
              run = runSchema.parse(response.data);
              if (run.state === 'missing' && employee.runtimeKind === 'astra') {
                let canRetry = Boolean(view?.idempotentSubmit);
                if (!view) {
                  const loaded = await loadView(target, signal);
                  assertSubmitting();
                  const loadedView = employeeView(
                    loaded.view,
                    loaded.meta.employee,
                    loaded.meta.agentId,
                    loaded.meta.session,
                  );
                  if (!loadedView.canSend) return 'rejected';
                  canRetry = loaded.view.idempotentSubmit;
                }
                if (canRetry) run = await postRun(target, submission, signal);
              }
            } catch (recoveryError) {
              assertSubmitting();
              logger.warn(
                'Enterprise team agent submission outcome unknown',
                recoveryError as Error,
                {
                  operation: 'team_agent.submit_recovery',
                  agentId: target.agentId,
                  sessionId: target.sessionId,
                },
              );
              return 'unknown';
            }
          }
          assertSubmitting();
          return run.state === 'missing' || run.state === 'unknown'
            ? 'unknown'
            : run.state === 'busy'
              ? 'rejected'
              : 'accepted';
        },
        stop: (target, runId, signal) =>
          read(async () => {
            const response = await request<unknown>({
              method: 'POST',
              path: `${path(target)}/inputs/${encodeURIComponent(runId)}/cancel`,
              signal,
              maxResponseBytes: MAX_RESPONSE_BYTES,
            });
            runSchema.parse(response.data);
          }),
        respond: (target, pendingId, requestId, reply, signal) =>
          read(async () => {
            if (
              !pendingId ||
              pendingId.length > 256 ||
              !requestId ||
              requestId.length > 256 ||
              ('text' in reply && !inputSchema.safeParse(reply.text).success)
            )
              throw new TeamAgentError('invalid-input');
            await request({
              method: 'POST',
              path: `${path(target)}/responses`,
              body: { pendingId, requestId, ...reply },
              signal,
              maxResponseBytes: MAX_RESPONSE_BYTES,
            });
          }),
      };
      return cached;
    },
  };
}
