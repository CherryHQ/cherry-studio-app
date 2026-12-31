import { address, connectionEnv } from '../connection.js';
import { linuxNetwork } from '../network.js';

test('an ordinary job never opens the private address on the phone or reuses a previous tool', async () => {
  const io = { open: jest.fn() };
  const network = linuxNetwork(io);
  const exchange = jest.fn();
  network.bind(exchange);
  network.close();
  const onClose = jest.fn();
  network.connect({ host: address, port: 80 }, { onClose });
  await Promise.resolve();
  expect(onClose).toHaveBeenCalled();
  expect(io.open).not.toHaveBeenCalled();
  expect(exchange).not.toHaveBeenCalled();
  expect(connectionEnv('tool')).toEqual({ CHERRY_URL: 'http://' + address + '/call' });
  expect(Object.values(connectionEnv('git'))).toContain('maintenance.autoDetach');
});

const encode = (s) => new TextEncoder().encode(s);
const decode = (b) => new TextDecoder().decode(b);
const ok = JSON.stringify({ status: 200, type: 'application/x-git-receive-pack-result', body: '' });
const start = JSON.stringify({ status: 100, type: '', body: '' });

function fixture(io, exchange, data) {
  const net = linuxNetwork(io);
  net.bind(exchange);
  const done = Promise.withResolvers();
  const socket = net.connect(
    { host: address, port: 80 },
    {
      onConnect() {},
      onData: data,
      onEnd() {
        done.resolve('end');
      },
      onClose() {
        done.resolve('reset');
      },
    },
  );
  return { net, socket, done: done.promise };
}

test('a split binary POST drops untrusted headers and pauses before reading the next native block', async () => {
  const exchange = jest.fn(async (msg) => (msg === 'git-response' ? ok : start));
  const chunks = [];
  const paused = Promise.withResolvers();
  const io = {
    send: jest.fn(() => true),
    receive: jest.fn().mockReturnValueOnce(Uint8Array.of(0, 255).buffer).mockReturnValue(null),
    close: jest.fn(),
  };
  const { socket, done } = fixture(io, exchange, (b) => {
    chunks.push(b);
    if (chunks.length === 1) {
      socket.pause();
      paused.resolve();
    }
  });
  socket.write(
    encode(
      'POST /org/game.git/git-receive-pack HTTP/1.1\r\nHost: invalid\r\nAuthorization: unwanted\r',
    ),
  );
  socket.write(encode('\nContent-Length: 3\r\n\r\n'));
  socket.write(Uint8Array.of(0, 255));
  socket.write(Uint8Array.of(1));
  await paused.promise;
  expect(JSON.parse(exchange.mock.calls[0][0])).toEqual({
    method: 'POST',
    path: '/org/game.git/git-receive-pack',
    length: 3,
    body: 'AP8=',
  });
  expect(new Uint8Array(io.send.mock.calls[0][1])).toEqual(Uint8Array.of(0, 255, 1));
  expect(io.receive).not.toHaveBeenCalled();
  socket.resume();
  await expect(done).resolves.toBe('end');
  expect(chunks[2]).toEqual(Uint8Array.of(0, 255));
  expect(decode(chunks.at(-1))).toBe('0\r\n\r\n');
  expect(io.close).toHaveBeenCalledTimes(1);
});

test('Git streams more than 16 MiB in both directions with a bounded working set', async () => {
  const block = new Uint8Array(65536).fill(129);
  const exchange = jest.fn(async (msg) => (msg === 'git-response' ? ok : start));
  let sent = 0;
  let received = 0;
  let count = 0;
  const drained = Promise.withResolvers();
  const io = {
    send(_id, buffer) {
      if (buffer.byteLength > 65536) throw new Error('Unbounded request');
      sent += buffer.byteLength;
      if (sent === 65536) drained.resolve();
      return true;
    },
    receive() {
      return count++ < 272 ? block.buffer : null;
    },
    close: jest.fn(),
  };
  const { socket, done } = fixture(io, exchange, (b) => {
    if (b[0] === 129) received += b.length;
  });
  const head =
    'POST /org/game.git/git-receive-pack HTTP/1.1\r\nTransfer-Encoding: chunked\r\nExpect: 100-continue\r\n\r\n';
  const piece = () => {
    socket.write(encode('10000\r\n'));
    socket.write(block);
    socket.write(encode('\r\n'));
  };
  for (const b of encode(head)) socket.write(Uint8Array.of(b));
  piece();
  await drained.promise;
  expect(sent).toBe(65536);
  expect(io.close).not.toHaveBeenCalled();
  for (let i = 1; i < 272; i++) {
    piece();
    while (socket.buffered > 131072) await Promise.resolve();
  }
  socket.write(encode('0\r\n\r\n'));
  await expect(done).resolves.toBe('end');
  expect(sent).toBe(17 * 1024 ** 2);
  expect(received).toBe(sent);
  expect(exchange).toHaveBeenCalledTimes(2);
  expect(JSON.parse(exchange.mock.calls[0][0]).length).toBe(-1);
  expect(io.close).toHaveBeenCalledTimes(1);
});

test.each([
  'Content-Length: 1\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n',
  'Transfer-Encoding: chunked\r\n\r\nzz\r\n',
  'Content-Length: 2\r\n\r\na',
])('rejects ambiguous or incomplete requests before authorization: %s', async (body) => {
  const exchange = jest.fn();
  const chunks = [];
  const { socket, done } = fixture({}, exchange, (b) => chunks.push(decode(b)));
  socket.write(encode('POST /org/game.git/git-receive-pack HTTP/1.1\r\n' + body));
  socket.end();
  await expect(done).resolves.toBe('end');
  expect(chunks[0]).toContain('400');
  expect(exchange).not.toHaveBeenCalled();
});

test('a broken upstream after headers resets Git instead of producing a successful EOF', async () => {
  const exchange = jest.fn(async (msg) => (msg === 'git-response' ? ok : start));
  const chunks = [];
  const io = {
    receive: jest
      .fn()
      .mockReturnValueOnce(Uint8Array.of(42).buffer)
      .mockReturnValue(new ArrayBuffer(0)),
    close: jest.fn(),
  };
  const { socket, done } = fixture(io, exchange, (b) => chunks.push(decode(b)));
  socket.write(encode('GET /org/game.git/info/refs?service=git-upload-pack HTTP/1.1\r\n\r\n'));
  await expect(done).resolves.toBe('reset');
  expect(chunks).not.toContain('0\r\n\r\n');
  expect(io.close).toHaveBeenCalledTimes(1);
});

test('closing a command while paused releases the stream without reading or resuming it', async () => {
  const paused = Promise.withResolvers();
  const io = { receive: jest.fn(), close: jest.fn() };
  const { socket, net } = fixture(
    io,
    async (msg) => (msg === 'git-response' ? ok : start),
    () => {
      socket.pause();
      paused.resolve();
    },
  );
  socket.write(encode('GET /org/game.git/info/refs?service=git-upload-pack HTTP/1.1\r\n\r\n'));
  await paused.promise;
  net.close();
  socket.resume();
  await Promise.resolve();
  expect(io.receive).not.toHaveBeenCalled();
  expect(io.close).toHaveBeenCalledTimes(1);
});
