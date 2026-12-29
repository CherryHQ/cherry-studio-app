import { runGuest } from './bridge.js';
import { linuxNetwork } from './network.js';

function parse(input) {
  return typeof input === 'string' ? JSON.parse(input) : input;
}

// Never keep the operation, its file contents or its arguments in the session key.
function identity({ reuse, mode, operation, installation, systemLength }) {
  if (
    !reuse ||
    mode !== 'execute' ||
    (operation.kind !== 'run' && operation.kind !== 'install') ||
    !installation.systemDigest
  )
    return null;
  return JSON.stringify([
    installation.scope,
    operation.project,
    installation.key,
    installation.systemDigest,
    installation.host.sha256,
    installation.kernel.sha256,
    installation.rootfs.sha256,
    systemLength,
  ]);
}

// Entry point for a separately produced and authenticated plugin, never imported by Metro.
export function installWorkspaceHost(sdk, seed, scope = globalThis) {
  const transport = {
    lookup: scope.workspaceLookup,
    open: scope.workspaceOpen,
    send: scope.workspaceSend,
    receive: scope.workspaceReceive,
    end: scope.workspaceEnd,
    close: scope.workspaceClose,
  };
  const network = linuxNetwork(transport);
  const handles = {
    read: scope.workspaceRead,
    sourceSize: scope.workspaceSourceSize,
    write: scope.workspaceWrite,
    stage: scope.workspaceStage,
    resize: scope.workspaceResize,
  };
  // Native keeps this realm only after it has published the matching journal cursor.
  const session = {};
  let response = '';
  let started = false;
  let checkpoint;
  function start(request, key) {
    checkpoint = undefined;
    const signal = new AbortController().signal;
    runGuest(sdk, seed, network, handles, request, signal, key ? session : undefined)
      .finally(() => network.close())
      .then((value) => {
        response = JSON.stringify(value);
        if (value.reusable)
          checkpoint = { key, length: value.result.compaction?.length ?? value.length };
      })
      .catch(() => {
        response = JSON.stringify({ error: 'operation' });
      });
  }
  scope.workspaceStart = (input) => {
    if (started) throw new Error('Duplicate workspace call');
    started = true;
    const request = parse(input);
    start(request, identity(request));
  };
  // Only a clean mismatch permits a cold start. Never replay a started command on error.
  scope.workspaceResume = (input) => {
    if (!checkpoint || response) throw new Error('No idle workspace');
    const request = parse(input);
    if (checkpoint.length !== request.projectLength || checkpoint.key !== identity(request))
      return false;
    start(request, checkpoint.key);
    return true;
  };
  scope.workspaceTick = () => {
    if (!response) scope.workspaceTimers();
    const value = response;
    response = '';
    return value;
  };
}
