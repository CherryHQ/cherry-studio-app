import { address, connectionSocket } from './connection.js';

// The guest TCP stack uses IPv4 destinations. Validate the resolved address on every connect,
// including numeric targets, then dial that exact address without another DNS lookup.
function tcpDestination(host) {
  const parts = host.split('.');
  if (
    parts.length !== 4 ||
    parts.some((part) => !/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255)
  )
    return false;
  // Keep loopback inside Linux. The phone routes LAN and internet destinations alike.
  const first = Number(parts[0]);
  return first > 0 && first !== 127 && first < 224;
}

export function linuxNetwork(io) {
  const connections = new Set();
  let exchange;
  // The worker owns one active authenticated request. Normal TCP sockets are independent.
  let turn = Promise.resolve();
  function schedule(serve) {
    turn = turn.then(serve, serve);
  }
  return {
    bind(handler) {
      exchange = handler;
    },
    async lookup(name) {
      const host = name.toLowerCase().replace(/\.$/, '');
      if (!host || host === 'localhost' || host.endsWith('.localhost') || host.includes('\0'))
        return [];
      return io.lookup(host).split(',').filter(tcpDestination);
    },
    connect({ host, port }, events) {
      if (host === address) {
        if (port === 80 && exchange)
          return connectionSocket(events, exchange, connections, io, schedule);
        queueMicrotask(() => events.onClose(new Error('No Cherry connection')));
        return { write() {}, pause() {}, resume() {}, end() {}, destroy() {}, buffered: 0 };
      }
      let socket;
      let paused = false;
      let timer;
      function destroy() {
        if (!connections.delete(destroy)) return;
        clearTimeout(timer);
        if (socket > 0) io.close(socket);
      }
      function failed() {
        destroy();
        events.onClose(new Error('Linux connection failed'));
      }
      function receive() {
        let busy = false;
        // Both native readers are nonblocking and return at most 64 KiB. Drain a
        // bounded burst, yielding to the guest TCP stack and other connections.
        for (let i = 0; i < 4; i++) {
          if (paused || !connections.has(destroy)) break;
          const data = io.receive(socket);
          if (data == null) {
            destroy();
            events.onEnd();
            return;
          }
          if (!data.byteLength) break;
          busy = true;
          events.onData(new Uint8Array(data));
        }
        if (connections.has(destroy)) timer = setTimeout(receive, busy && !paused ? 1 : 4);
      }
      connections.add(destroy);
      // Open after connect returns so the TCP stack already owns the handle.
      queueMicrotask(() => {
        if (!connections.has(destroy)) return;
        if (!Number.isInteger(port) || port < 1 || port > 65535 || !tcpDestination(host))
          return failed();
        socket = io.open(host, port);
        if (!(socket > 0)) return failed();
        timer = setTimeout(receive, 1);
        events.onConnect();
      });
      return {
        write(bytes) {
          if (connections.has(destroy) && !io.send(socket, bytes.slice().buffer)) failed();
        },
        buffered: 0,
        pause() {
          paused = true;
        },
        resume() {
          paused = false;
        },
        end() {
          if (connections.has(destroy)) io.end(socket);
        },
        destroy,
      };
    },
    close() {
      exchange = undefined;
      for (const destroy of connections) destroy();
    },
  };
}
