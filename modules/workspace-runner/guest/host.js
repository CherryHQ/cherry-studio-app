import { runGuest } from './bridge.js';
import { packageNetwork } from './network.js';

// Entry point for a separately produced and authenticated plugin, never imported by Metro.
export function installWorkspaceHost(sdk, seed, scope = globalThis) {
  const transport = {
    open: scope.workspaceOpen,
    send: scope.workspaceSend,
    receive: scope.workspaceReceive,
    end: scope.workspaceEnd,
    close: scope.workspaceClose,
  };
  const network = (manager, registry) => packageNetwork(manager, registry, transport);
  const handles = { read: scope.workspaceRead, write: scope.workspaceWrite };
  let response = '';
  let started = false;
  scope.workspaceStart = (input) => {
    if (started) throw new Error('Duplicate workspace call');
    started = true;
    const request = typeof input === 'string' ? JSON.parse(input) : input;
    runGuest(sdk, seed, network, handles, request, new AbortController().signal)
      .then((value) => {
        response = JSON.stringify(value);
      })
      .catch(() => {
        response = JSON.stringify({ error: 'operation' });
      });
  };
  scope.workspaceTick = () => {
    scope.workspaceTimers();
    return response;
  };
}
