import registries from '../registries.json';

// unkernel resolves DNS to IPs before calling connect. Map its synthetic addresses back to
// the selected service and download host only. TLS and certificate checks stay in the guest.
export function packageNetwork(manager, registry, io) {
  const entry = registries[manager];
  const region = ['domestic', 'global'].find((key) => entry?.[key] === registry);
  if (!region || !registry) throw new Error('Unknown package source');
  const names = [registry.split('/')[2], ...entry.downloads[region]];
  const addresses = names.map((_, i) => '192.0.2.' + (i + 1));
  const connections = new Set();
  return {
    async lookup(name) {
      const address = addresses[names.indexOf(name.toLowerCase())];
      return address ? [address] : [];
    },
    connect({ host, port }, events) {
      const name = names[addresses.indexOf(host)];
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
        events.onClose(new Error('Package connection failed'));
      }
      connections.add(destroy);
      // Open after connect returns so the TCP stack already owns the handle.
      queueMicrotask(() => {
        if (!connections.has(destroy)) return;
        if (port !== 443 || !name) return failed();
        socket = io.open(name);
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
