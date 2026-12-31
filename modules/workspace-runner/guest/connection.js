import { fromByteArray, toByteArray } from 'base64-js';

// TEST-NET-1 is reserved. This address never opens a socket on the phone.
export const address = '192.0.2.1';
const origin = 'http://' + address;
const encoder = new TextEncoder();

export function connectionEnv(mode) {
  if (mode === 'tool') return { CHERRY_URL: origin + '/call' };
  // Rewrite only for this process. Git saves the original HTTPS or SSH remote.
  const redirect = 'url.' + origin + '/.insteadOf';
  const settings = [
    [redirect, 'https://github.com/'],
    [redirect, 'git@github.com:'],
    [redirect, 'ssh://git@github.com/'],
    ['http.' + origin + '/.proxy', ''],
    // Detached maintenance after fetch leaves a child behind and retires the resident kernel.
    ['maintenance.autoDetach', 'false'],
    ['protocol.version', '0'],
  ];
  const env = { GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: String(settings.length) };
  settings.forEach(([key, value], i) => {
    env['GIT_CONFIG_KEY_' + i] = key;
    env['GIT_CONFIG_VALUE_' + i] = value;
  });
  return env;
}

// One HTTP/1 request per virtual connection. Decode the guest's framing here.
// The native transport builds a fresh request and never sees guest headers.
const block = 64 * 1024;
const gitSocket = -1; // Native handles for ordinary TCP sockets are strictly positive.

function requestReader(events) {
  const queue = [];
  let buffered = 0;
  let ended = false;
  let wake;
  let bytes = new Uint8Array();
  function write(chunk) {
    if (chunk.length) {
      queue.push(chunk.slice());
      buffered += chunk.length;
    }
    wake?.();
  }
  function end() {
    ended = true;
    wake?.();
  }
  async function next() {
    if (!queue.length && !ended)
      await new Promise((resolve) => {
        wake = resolve;
      });
    wake = undefined;
    if (!queue.length) throw new SyntaxError('Incomplete HTTP request');
    bytes = queue.shift();
    buffered -= bytes.length;
    events.onDrain?.();
  }
  async function line(max) {
    let text = '';
    for (;;) {
      if (!bytes.length) await next();
      const c = bytes[0];
      bytes = bytes.subarray(1);
      if (c === 10 && text.endsWith('\r')) return text.slice(0, -1);
      if (text.length >= max || c === 10) throw new SyntaxError('Invalid HTTP framing');
      text += String.fromCharCode(c);
    }
  }
  async function head() {
    let remaining = 16384;
    const first = await line(remaining);
    remaining -= first.length + 2;
    const match = /^(GET|POST) (\/\S+) HTTP\/1\.[01]$/.exec(first);
    if (!match) throw new SyntaxError('Invalid request');
    let length;
    let expect = false;
    for (;;) {
      const header = await line(remaining);
      if (!header) break;
      remaining -= header.length + 2;
      const colon = header.indexOf(':');
      if (colon <= 0 || /^[ \t]/.test(header)) throw new SyntaxError('Invalid header');
      const name = header.slice(0, colon).trim().toLowerCase();
      const value = header
        .slice(colon + 1)
        .trim()
        .toLowerCase();
      if (name === 'content-length' || name === 'transfer-encoding') {
        if (length !== undefined) throw new SyntaxError('Conflicting HTTP framing');
        if (name === 'transfer-encoding' && value === 'chunked') length = -1;
        else if (name === 'content-length' && /^\d+$/.test(value) && Number.isSafeInteger(+value))
          length = +value;
        else throw new SyntaxError('Invalid HTTP framing');
      } else if (name === 'expect' && value === '100-continue') expect = true;
    }
    if (match[1] === 'GET' && length) throw new SyntaxError('Unexpected GET body');
    if (expect) events.onData(encoder.encode('HTTP/1.1 100 Continue\r\n\r\n'));
    return { method: match[1], path: match[2], length: length ?? 0 };
  }
  async function* body(length) {
    // Coalesce tiny TCP writes into bounded native writes, even when Git uses chunked POST.
    if (!length) {
      if (bytes.length || queue.length) throw new SyntaxError('Unexpected request body');
      return;
    }
    let chunk = new Uint8Array(block);
    let pos = 0;
    for (;;) {
      let left = length;
      if (length < 0) {
        const size = await line(1024);
        if (!/^[0-9a-f]+(?:;.*)?$/i.test(size)) throw new SyntaxError('Invalid chunk');
        left = parseInt(size, 16);
        if (!Number.isSafeInteger(left)) throw new SyntaxError('Invalid chunk');
      }
      const last = left === 0;
      while (left > 0) {
        if (!bytes.length) await next();
        const n = Math.min(left, bytes.length, block - pos);
        chunk.set(bytes.subarray(0, n), pos);
        left -= n;
        bytes = bytes.subarray(n);
        pos += n;
        if (pos === block) {
          yield chunk;
          pos = 0;
          chunk = new Uint8Array(block);
        }
      }
      if (length >= 0) break;
      if (await line(1)) throw new SyntaxError('Invalid chunk terminator');
      if (last) break;
    }
    if (bytes.length || queue.length) throw new SyntaxError('Unexpected trailing data');
    if (pos) yield chunk.slice(0, pos);
  }
  return {
    write,
    end,
    head,
    body,
    get buffered() {
      return buffered;
    },
  };
}

export function connectionSocket(events, exchange, connections, io, schedule) {
  const input = requestReader(events);
  let paused = false;
  let wake;
  let streaming = false;
  let started = false;
  const live = () => connections.has(destroy);
  function destroy() {
    if (!connections.delete(destroy)) return;
    input.end();
    wake?.();
    if (streaming) io.close(gitSocket);
  }
  async function ready() {
    if (paused)
      await new Promise((resolve) => {
        wake = resolve;
      });
    wake = undefined;
    if (!live()) throw new Error('Closed');
  }
  async function reply({ status, type, body }) {
    await ready();
    const stream = status === 200 && streaming;
    const data = toByteArray(body);
    const framing = stream ? 'Transfer-Encoding: chunked' : 'Content-Length: ' + data.length;
    started = true;
    events.onData(
      encoder.encode(
        'HTTP/1.1 ' +
          status +
          (status === 200 ? ' OK' : ' Error') +
          '\r\nContent-Type: ' +
          type +
          '\r\n' +
          framing +
          '\r\nConnection: close\r\n\r\n',
      ),
    );
    if (stream) {
      const crlf = encoder.encode('\r\n');
      for (;;) {
        await ready();
        const bytes = io.receive(gitSocket);
        if (bytes == null) break;
        if (!bytes.byteLength) {
          // A response already published to Git cannot be replaced with an HTTP error.
          // Preserve the native failure on the job and reset without a success terminator.
          await exchange('git-response');
          throw new Error('Git stream interrupted');
        }
        events.onData(encoder.encode(bytes.byteLength.toString(16) + '\r\n'));
        events.onData(new Uint8Array(bytes));
        events.onData(crlf);
      }
      events.onData(encoder.encode('0\r\n\r\n'));
    } else {
      for (let pos = 0; pos < data.length; pos += block) {
        await ready();
        events.onData(data.subarray(pos, pos + block));
      }
    }
    destroy();
    events.onEnd();
  }
  async function serve(head, body, first) {
    try {
      if (!live()) return;
      const preview = first ? fromByteArray(first.subarray(0, 2)) : '';
      const answer = JSON.parse(await exchange(JSON.stringify({ ...head, body: preview })));
      if (answer.status !== 100) return await reply(answer);
      streaming = true;
      if (!live()) return io.close(gitSocket);
      let chunk = first;
      while (chunk && live() && io.send(gitSocket, chunk.buffer)) {
        chunk = (await body.next()).value;
      }
      if (live()) await reply(JSON.parse(await exchange('git-response')));
    } catch (error) {
      await failed(error);
    }
  }
  async function failed(error) {
    if (!live()) return;
    if (started) {
      destroy();
      events.onClose(new Error('Incomplete Cherry response'));
    } else {
      const status = error instanceof SyntaxError ? 400 : 500;
      await reply({
        status,
        type: 'text/plain',
        body: fromByteArray(
          encoder.encode(
            status === 400 ? 'Invalid or incomplete request' : 'Cherry connection unavailable',
          ),
        ),
      });
    }
  }
  connections.add(destroy);
  queueMicrotask(async () => {
    if (!live()) return;
    events.onConnect();
    try {
      const head = await input.head();
      const body = input.body(head.length);
      const first = (await body.next()).value;
      if (live()) schedule(() => serve(head, body, first));
    } catch (error) {
      await failed(error);
    }
  });
  return {
    write: input.write,
    get buffered() {
      return input.buffered;
    },
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
      wake?.();
    },
    end: input.end,
    destroy,
  };
}
