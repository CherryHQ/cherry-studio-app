import { runGuest } from './bridge.js';
import { linuxNetwork } from './network.js';

function parse(input) {
  return typeof input === 'string' ? JSON.parse(input) : input;
}

// Never include native exceptions, paths or command arguments in protocol errors.
const failures = {
  boot: 'Linux could not start or reopen its disk.',
  mount: 'Linux could not mount the linked folder or its dependencies.',
  command:
    'Linux could not finish the command. Check the executable and arguments. Alpine provides sh by default.',
  install: 'Linux could not finish installing the requested dependencies.',
  unmount: 'Linux could not release the project. Check for background processes.',
  checkpoint: 'Linux could not save a consistent disk checkpoint.',
};

// Never keep the operation, its file contents or its arguments in the session key.
function identity({ reuse, mode, operation, installation, systemLength }) {
  if (
    !reuse ||
    mode !== 'execute' ||
    (operation.kind !== 'run' && operation.kind !== 'install' && operation.kind !== 'snapshot') ||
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
    snapshot: {
      info: scope.workspaceSnapshotInfo,
      headroom: scope.workspaceSnapshotHeadroom,
      load: scope.workspaceLoadSnapshot,
      save: scope.workspaceSaveSnapshot,
    },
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
  let pending;
  scope.workspaceGitStream = true;
  scope.workspaceReply = (value) => {
    if (!pending) throw new Error('No pending request');
    const { resolve } = pending;
    pending = undefined;
    resolve(value);
  };
  function start(request, key) {
    checkpoint = undefined;
    if (request.operation?.kind === 'run' && request.operation.connection) {
      network.bind(
        (message) =>
          new Promise((resolve, reject) => {
            if (pending) reject(new Error('Busy'));
            else pending = { message, resolve };
          }),
      );
    }
    const signal = new AbortController().signal;
    let stage = 'boot';
    if (key) session.key = key;
    runGuest(sdk, seed, network, handles, request, signal, key ? session : undefined, (value) => {
      stage = value;
    })
      .finally(() => network.close())
      .then((value) => {
        response = JSON.stringify(value);
        if (value.reusable)
          checkpoint = { key, length: value.result.compaction?.length ?? value.length };
      })
      .catch(() => {
        response = JSON.stringify({
          error: 'operation',
          message: failures[stage] + ' No checkpoint was committed. Do not replay automatically.',
        });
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
    if (pending) return '@' + pending.message;
    const value = response;
    response = '';
    return value;
  };
}
