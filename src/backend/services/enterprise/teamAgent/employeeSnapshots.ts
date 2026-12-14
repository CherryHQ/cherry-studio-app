import { TeamAgentError } from '@/shared/contracts/teamAgent';

import {
  chatViewSchema,
  type EmployeeChatStreamEvent,
  streamEventSchema,
} from './employeeProtocol';

const STREAM_EVENT_TYPES = new Set(['reset', 'message', 'patch', 'finalize', 'live', 'live-delta']);

/** Bounded SSE frames. Heartbeats and unknown events are ignored; v1 snapshots normalize to reset. */
export function createEmployeeStreamParser(onEvent: (event: EmployeeChatStreamEvent) => void) {
  let line = '';
  let data: string[] = [];
  let size = 0;
  let carriageReturn = false;
  const finishLine = () => {
    if (!line) {
      if (data.length) {
        let event: unknown;
        try {
          event = JSON.parse(data.join('\n'));
        } catch {
          throw new TeamAgentError('unsupported');
        }
        if (
          event &&
          typeof event === 'object' &&
          'type' in event &&
          typeof event.type === 'string'
        ) {
          if (event.type === 'snapshot' && 'snapshot' in event) {
            const view = chatViewSchema.parse(event.snapshot);
            onEvent({
              type: 'reset',
              view,
              ...(view.run?.state !== 'running' ? { streamDone: true } : {}),
            });
          } else if (STREAM_EVENT_TYPES.has(event.type)) {
            onEvent(streamEventSchema.parse(event));
          }
        }
      }
      data = [];
      size = 0;
    } else if (line.startsWith('data:')) {
      data.push(line.slice(5).replace(/^ /, ''));
    }
    line = '';
  };
  const append = (text: string) => {
    size += text.length;
    if (size > 8 * 1024 * 1024) throw new TeamAgentError('unsupported');
    line += text;
  };
  return (input: string) => {
    if (!input) return;
    const chunk = carriageReturn && input.startsWith('\n') ? input.slice(1) : input;
    carriageReturn = false;
    let start = 0;
    for (const match of chunk.matchAll(/\r\n|\r|\n/g)) {
      append(chunk.slice(start, match.index));
      finishLine();
      start = match.index + match[0].length;
      carriageReturn = match[0] === '\r' && start === chunk.length;
    }
    append(chunk.slice(start));
  };
}
