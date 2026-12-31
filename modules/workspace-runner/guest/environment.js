// Install before loading the separately built SDK in a bare JS engine.
(() => {
  globalThis.self = globalThis;
  globalThis.window = globalThis;
  const nativeOrigin = Date.now();
  globalThis.performance = { now: () => Date.now() - nativeOrigin, timeOrigin: nativeOrigin };
  globalThis.queueMicrotask = (fn) =>
    Promise.resolve()
      .then(fn)
      .catch((e) => {
        error = e;
      });
  globalThis.console = { log() {}, info() {}, warn() {}, error() {}, debug() {}, trace() {} };
  let error;
  const __timers = new Map();
  let __id = 0;
  function setTimer(fn, ms, repeat, args) {
    const x = ++__id;
    __timers.set(x, { fn, args, at: Date.now() + (ms || 0), repeat });
    return x;
  }
  globalThis.setTimeout = (fn, ms = 0, ...args) => setTimer(fn, ms, false, args);
  globalThis.setImmediate = (fn, ...args) => setTimer(fn, 0, false, args);
  globalThis.setInterval = (fn, ms = 0, ...args) => setTimer(fn, ms, Math.max(ms, 1), args);
  globalThis.clearTimeout =
    globalThis.clearInterval =
    globalThis.clearImmediate =
      (id) => {
        __timers.delete(id);
      };
  globalThis.workspaceTimers = () => {
    const now = Date.now();
    if (error) throw error;
    for (const [id, t] of Array.from(__timers)) {
      if (t.at > now || !__timers.has(id)) continue;
      if (t.repeat) t.at = now + t.repeat;
      else __timers.delete(id);
      t.fn(...t.args);
    }
  };
  globalThis.DOMException = class extends Error {
    constructor(msg, n) {
      super(msg);
      this.name = n;
    }
  };
  globalThis.AbortSignal = class {
    constructor() {
      this.aborted = false;
      this.listeners = new Set();
    }
    static timeout(ms) {
      const c = new AbortController();
      setTimeout(() => c.abort(new DOMException('timeout', 'TimeoutError')), ms);
      return c.signal;
    }
    static any(signals) {
      const c = new AbortController();
      for (const s of signals) {
        if (s.aborted) c.abort(s.reason);
        else s.addEventListener('abort', () => c.abort(s.reason));
      }
      return c.signal;
    }
    addEventListener(k, f) {
      if (k === 'abort') this.listeners.add(f);
    }
    removeEventListener(k, f) {
      this.listeners.delete(f);
    }
    throwIfAborted() {
      if (this.aborted) throw this.reason;
    }
  };
  globalThis.AbortController = class {
    constructor() {
      this.signal = new AbortSignal();
    }
    abort(reason = new DOMException('aborted', 'AbortError')) {
      const s = this.signal;
      if (s.aborted) return;
      s.reason = reason;
      s.aborted = true;
      for (const f of s.listeners) f.call(s, { target: s, type: 'abort' });
      s.listeners.clear();
    }
  };
  globalThis.crypto = {
    getRandomValues(a) {
      if (!a.byteLength) return a;
      if (a.byteLength > 65536) throw Error('too many bytes');
      new Uint8Array(a.buffer, a.byteOffset, a.byteLength).set(
        new Uint8Array(globalThis.workspaceRead('entropy', 0, a.byteLength)),
      );
      return a;
    },
  };

  globalThis.URL = class {
    constructor(input, base = 'file:///') {
      const s = String(input);
      if (
        !String(base).startsWith('file:///') ||
        (/^[a-z]+:/i.test(s) && !s.startsWith('file:///'))
      )
        throw Error('external URL');
      this.href = s.startsWith('file:///') ? s : String(base).replace(/[^/]*$/, '') + s;
      this.pathname = this.href.slice(7);
      this.protocol = 'file:';
    }
    toString() {
      return this.href;
    }
  };
})();
