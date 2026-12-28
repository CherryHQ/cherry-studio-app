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
  return {
    async lookup(name) {
      const host = name.toLowerCase().replace(/\.$/, '');
      if (!host || host === 'localhost' || host.endsWith('.localhost') || host.includes('\0'))
        return [];
      return io.lookup(host).split(',').filter(tcpDestination);
    },
    connect({ host, port }, events) {
      let socket;
      let paused = false;
      let timer;
      function destroy() {
        if (!connections.delete(destroy)) return;
        clearInterval(timer);
        if (socket > 0) io.close(socket);
      }
      function failed() {
        destroy();
        events.onClose(new Error('Linux connection failed'));
      }
      connections.add(destroy);
      // Open after connect returns so the TCP stack already owns the handle.
      queueMicrotask(() => {
        if (!connections.has(destroy)) return;
        if (!Number.isInteger(port) || port < 1 || port > 65535 || !tcpDestination(host))
          return failed();
        socket = io.open(host, port);
        if (!(socket > 0)) return failed();
        timer = setInterval(() => {
          if (paused) return;
          const data = io.receive(socket);
          if (data == null) {
            destroy();
            events.onEnd();
          } else if (data.byteLength) events.onData(new Uint8Array(data));
        }, 4);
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
      for (const destroy of connections) destroy();
    },
  };
}
