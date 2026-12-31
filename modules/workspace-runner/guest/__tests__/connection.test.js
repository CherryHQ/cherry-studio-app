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

test('a split binary POST strips guest headers and preserves response bytes with backpressure', async () => {
  const net = linuxNetwork({});
  const exchange = jest.fn(async () =>
    JSON.stringify({ status: 200, type: 'application/x-git-receive-pack-result', body: 'AP8=' }),
  );
  net.bind(exchange);
  const chunks = [];
  const done = Promise.withResolvers();
  const socket = net.connect(
    { host: address, port: 80 },
    {
      onConnect() {},
      onData(bytes) {
        chunks.push(bytes);
      },
      onEnd: done.resolve,
    },
  );
  socket.pause();
  const encode = (s) => new TextEncoder().encode(s);
  socket.write(
    encode(
      'POST /org/game.git/git-receive-pack HTTP/1.1\r\nHost: invalid\r\nAuthorization: unwanted\r',
    ),
  );
  socket.write(encode('\nContent-Length: 3\r\n\r\n'));
  socket.write(Uint8Array.of(0, 255));
  expect(exchange).not.toHaveBeenCalled();
  socket.write(Uint8Array.of(1));
  await Promise.resolve();
  expect(exchange).toHaveBeenCalledWith(
    JSON.stringify({ method: 'POST', path: '/org/game.git/git-receive-pack', body: 'AP8B' }),
  );
  socket.resume();
  await done.promise;
  expect(chunks.at(-1)).toEqual(Uint8Array.of(0, 255));
  net.close();
});
