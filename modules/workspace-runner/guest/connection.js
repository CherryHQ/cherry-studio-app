import { fromByteArray, toByteArray } from 'base64-js';

// TEST-NET-1 is reserved. This address never opens a socket on the phone.
export const address = '192.0.2.1';
const origin = 'http://' + address;
const limit = 16 * 1024 * 1024;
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
    ['http.' + origin + '/.postBuffer', String(limit)],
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

// One HTTP request per virtual connection. Only the path and body cross into the
// app. In particular, the guest cannot choose headers, redirects or a destination.
export function connectionSocket(events, exchange, connections) {
  let headers = '';
  let request;
  let pos = 0;
  let sent = false;
  let paused = false;
  let output;
  let cursor = 0;

  function destroy() {
    connections.delete(destroy);
    output = request = undefined;
  }
  function drain() {
    if (!output || paused || !connections.has(destroy)) return;
    const bytes = output.subarray(cursor, cursor + 65536);
    cursor += bytes.length;
    if (bytes.length) {
      events.onData(bytes);
      queueMicrotask(drain);
    } else {
      destroy();
      events.onEnd();
    }
  }
  function reply(status, type, bytes) {
    if (!connections.has(destroy)) return;
    sent = true;
    request = undefined;
    const head =
      'HTTP/1.1 ' +
      status +
      (status === 200 ? ' OK' : ' Error') +
      '\r\nContent-Type: ' +
      type +
      '\r\nContent-Length: ' +
      bytes.length +
      '\r\nConnection: close\r\n\r\n';
    events.onData(encoder.encode(head));
    output = bytes;
    drain();
  }
  function write(chunk) {
    if (sent || !connections.has(destroy)) return;
    if (!request) {
      let i = 0;
      for (; i < chunk.length && !headers.endsWith('\r\n\r\n'); i++) {
        if (headers.length >= 16384)
          return reply(400, 'text/plain', encoder.encode('Invalid headers'));
        headers += String.fromCharCode(chunk[i]);
      }
      if (!headers.endsWith('\r\n\r\n')) return;
      const line = /^(GET|POST) (\/\S+) HTTP\/1\.[01]\r\n/.exec(headers);
      const size = Number(/^Content-Length:\s*(\d+)\r?$/im.exec(headers)?.[1] ?? 0);
      if (!line || size > limit || /^Transfer-Encoding:/im.test(headers))
        return reply(413, 'text/plain', encoder.encode('Cherry transfer exceeds 16 MiB'));
      request = { method: line[1], path: line[2], bytes: new Uint8Array(size) };
      if (/^Expect: 100-continue/im.test(headers))
        events.onData(encoder.encode('HTTP/1.1 100 Continue\r\n\r\n'));
      chunk = chunk.subarray(i);
    }
    if (pos + chunk.length > request.bytes.length)
      return reply(400, 'text/plain', encoder.encode('Invalid request size'));
    request.bytes.set(chunk, pos);
    pos += chunk.length;
    if (pos !== request.bytes.length) return;
    sent = true;
    const { method, path, bytes } = request;
    request = undefined;
    exchange(JSON.stringify({ method, path, body: fromByteArray(bytes) }))
      .then((value) => {
        const { status, type, body } = JSON.parse(value);
        reply(status, type, toByteArray(body));
      })
      .catch(() =>
        reply(
          502,
          'text/plain',
          encoder.encode('Cherry connection failed. Check the result before retrying.'),
        ),
      );
  }
  connections.add(destroy);
  queueMicrotask(() => {
    if (connections.has(destroy)) events.onConnect();
  });
  return {
    write,
    buffered: 0,
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
      drain();
    },
    end() {},
    destroy,
  };
}
