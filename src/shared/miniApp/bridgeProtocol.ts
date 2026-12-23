import type { MiniAppBridgeOutgoingMessage } from './types';

export type MiniAppBridgeInitOptions = {
  generation: number;
  colorScheme: 'light' | 'dark';
  topInset?: number;
  dockInset?: number;
};

/**
 * Builds the `injectedJavaScriptBeforeContentLoaded` script that installs the frozen
 * `window.cherry` API surface, intercepts package-relative `fetch('./...')` reads, and
 * forwards uncaught runtime errors to the mobile host.
 */
export function buildMiniAppBridgeScript(options: MiniAppBridgeInitOptions): string {
  const initJson = JSON.stringify({
    generation: options.generation,
    colorScheme: options.colorScheme,
    topInset: typeof options.topInset === 'number' && options.topInset > 0 ? options.topInset : 0,
    dockInset:
      typeof options.dockInset === 'number' && options.dockInset > 0 ? options.dockInset : 0,
  });

  return `(function () {
  if (window.__cherryMiniAppBridgeInstalled) return;
  Object.defineProperty(window, '__cherryMiniAppBridgeInstalled', { value: true, enumerable: false });

  var INIT = ${initJson};
  if (document.documentElement) {
    document.documentElement.style.setProperty('--cherry-top-inset', INIT.topInset + 'px');
    document.documentElement.style.setProperty('--cherry-dock-inset', INIT.dockInset + 'px');
  }
  var GENERATION = INIT.generation;
  var reqSeq = 0;
  var callSeq = 0;
  var pending = new Map();
  var aiChunkHandlers = new Map();
  var aiReasoningHandlers = new Map();
  var eventListeners = new Map();

  function post(payload) {
    if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
      window.ReactNativeWebView.postMessage(JSON.stringify(payload));
    }
  }

  function invoke(method, params) {
    return new Promise(function (resolve, reject) {
      var id = 'r_' + GENERATION + '_' + (++reqSeq);
      pending.set(id, { resolve: resolve, reject: reject });
      post({ type: 'cherry:req', generation: GENERATION, id: id, method: method, params: params || {} });
    });
  }

  function decodeBase64(b64) {
    var bin = atob(b64);
    var len = bin.length;
    var out = new Uint8Array(len);
    for (var i = 0; i < len; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function receive(msg) {
    if (!msg || typeof msg !== 'object' || msg.generation !== GENERATION) return;
    if (msg.type === 'cherry:res') {
      var entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (msg.ok) {
        entry.resolve(msg.result);
      } else {
        entry.reject(msg.error || { name: 'Internal', message: 'Request failed.' });
      }
      return;
    }
    if (msg.type === 'cherry:chunk') {
      var textDelta = typeof msg.chunk === 'string'
        ? msg.chunk
        : (msg.chunk && typeof msg.chunk.delta === 'string' ? msg.chunk.delta : '');
      var reasoningDelta = msg.chunk && typeof msg.chunk === 'object' && typeof msg.chunk.reasoningDelta === 'string'
        ? msg.chunk.reasoningDelta
        : '';
      if (textDelta) {
        var handler = aiChunkHandlers.get(msg.callId);
        if (typeof handler === 'function') {
          try {
            handler(textDelta);
          } catch (_err) {}
        }
      }
      if (reasoningDelta) {
        var reasoningHandler = aiReasoningHandlers.get(msg.callId);
        if (typeof reasoningHandler === 'function') {
          try {
            reasoningHandler(reasoningDelta);
          } catch (_err) {}
        }
      }
      return;
    }
    if (msg.type === 'cherry:event') {
      if (msg.event === 'app.themeChange' && msg.payload && typeof msg.payload.colorScheme === 'string') {
        var isDark = msg.payload.colorScheme === 'dark';
        if (document.documentElement) {
          document.documentElement.classList.toggle('dark', isDark);
        }
        return;
      }
      if (msg.event === 'app.topInsetChange' && msg.payload && typeof msg.payload.topInset === 'number') {
        if (document.documentElement) {
          document.documentElement.style.setProperty('--cherry-top-inset', Math.max(0, msg.payload.topInset) + 'px');
        }
      } else if (msg.event === 'app.dockInsetChange' && msg.payload && typeof msg.payload.dockInset === 'number') {
        if (document.documentElement) {
          document.documentElement.style.setProperty('--cherry-dock-inset', Math.max(0, msg.payload.dockInset) + 'px');
        }
      }
      var set = eventListeners.get(msg.event);
      if (!set) return;
      set.forEach(function (fn) {
        try {
          fn(msg.payload);
        } catch (_err) {}
      });
    }
  }

  Object.defineProperty(window, '__cherryReceive', {
    value: receive,
    configurable: false,
    writable: false,
    enumerable: false,
  });

  var cherry = Object.freeze({
    app: Object.freeze({
      getInfo: function () {
        return invoke('app.getInfo');
      },
      getPermissions: function () {
        return invoke('app.getPermissions');
      },
    }),
    ai: Object.freeze({
      chat: function (request, opts) {
        var options = opts && typeof opts === 'object' ? opts : {};
        var callId = typeof options.callId === 'string' && options.callId
          ? options.callId
          : 'ai_' + GENERATION + '_' + (++callSeq);
        if (typeof options.onChunk === 'function') {
          aiChunkHandlers.set(callId, options.onChunk);
        }
        if (typeof options.onReasoningChunk === 'function') {
          aiReasoningHandlers.set(callId, options.onReasoningChunk);
        }
        return invoke('ai.chat', { request: request, callId: callId }).finally(function () {
          aiChunkHandlers.delete(callId);
          aiReasoningHandlers.delete(callId);
        });
      },
      cancel: function (callId) {
        aiChunkHandlers.delete(callId);
        aiReasoningHandlers.delete(callId);
        return invoke('ai.cancel', { callId: callId });
      },
      getCapabilities: function (options) {
        return invoke('ai.getCapabilities', options || {});
      },
    }),
    db: Object.freeze({
      insert: function(collection,data){ return invoke('db.insert',{collection:collection,data:data}); },
      update: function(collection,id,data){ return invoke('db.update',{collection:collection,id:id,data:data}); },
      delete: function(collection,id){ return invoke('db.delete',{collection:collection,id:id}); },
      batch: function(changes){return invoke('db.batch',{changes:changes});},
      query: function(collection,options){ return invoke('db.query',Object.assign({},options,{collection:collection})); },
      count: function(collection,options){ return invoke('db.count',Object.assign({},options,{collection:collection})); },
      aggregate: function(collection,options){ return invoke('db.aggregate',Object.assign({},options,{collection:collection})); },
    }),
    media: Object.freeze({
      pickImage: function(){return invoke('media.pickImage');},
      takePhoto: function(){return invoke('media.takePhoto');},
      pickFile: function(){return invoke('media.pickFile');},
    }),
    voice: Object.freeze({
      getCapabilities: function(){return invoke('voice.getCapabilities');},
      listVoices: function(){return invoke('voice.listVoices');},
      speak: function(text){return invoke('voice.speak',{text:text});},
      stopSpeaking: function(){return invoke('voice.stopSpeaking');},
      dictate: function(){return invoke('voice.dictate');},
      stopDictation: function(){return invoke('voice.stopDictation');},
      transcribe: function(name){return invoke('voice.transcribe',{name:name});},
    }),
    storage: Object.freeze({
      get: function (key) {
        return invoke('storage.get', { key: key });
      },
      set: function (key, value) {
        return invoke('storage.set', { key: key, value: value });
      },
      delete: function (key) {
        return invoke('storage.delete', { key: key });
      },
      keys: function () {
        return invoke('storage.keys');
      },
      usage: function () {
        return invoke('storage.usage');
      },
    }),
    file: Object.freeze({
      save: function (name, data) {
        return invoke('file.save', { name: name, data: data });
      },
      load: function (name) {
        return invoke('file.load', { name: name });
      },
      list: function () {
        return invoke('file.list');
      },
      delete: function (name) {
        return invoke('file.delete', { name: name });
      },
      usage: function () {
        return invoke('file.usage');
      },
      export: function (name, options) {
        return invoke('file.export', { name: name, options: options || {} });
      },
    }),
    network: Object.freeze({
      fetch: function (request) {
        return invoke('network.fetch', { request: request });
      },
    }),
    clipboard: Object.freeze({
      read: function () {
        return invoke('clipboard.read');
      },
      write: function (input) {
        return invoke('clipboard.write', typeof input === 'string' ? { text: input } : (input || {}));
      },
    }),
    notification: Object.freeze({
      show: function (input) {
        return invoke('notification.show', input || {});
      },
    }),
    host: Object.freeze({
      getCapabilities: function () {
        return invoke('host.getCapabilities');
      },
      invoke: function (capabilityId, args) {
        return invoke('host.invoke', { capabilityId: capabilityId, args: args || {} });
      },
      listMcpTools: function () {
        return invoke('host.listMcpTools');
      },
      callMcpTool: function (input) {
        return invoke('host.callMcpTool', input || {});
      },
      webSearch: function (args) {
        return invoke('host.invoke', { capabilityId: 'web_search', args: args || {} });
      },
      webFetch: function (args) {
        return invoke('host.invoke', { capabilityId: 'web_fetch', args: args || {} });
      },
      translate: function (args) {
        return invoke('host.invoke', { capabilityId: 'translate', args: args || {} });
      },
      generateImage: function (args) {
        return invoke('host.invoke', { capabilityId: 'generate_image', args: args || {} });
      },
    }),
    on: function (event, handler) {
      if (typeof event !== 'string' || typeof handler !== 'function') {
        return function () {};
      }
      var set = eventListeners.get(event);
      if (!set) {
        set = new Set();
        eventListeners.set(event, set);
      }
      set.add(handler);
      return function () {
        var current = eventListeners.get(event);
        if (current) {
          current.delete(handler);
          if (current.size === 0) eventListeners.delete(event);
        }
      };
    },
  });

  Object.defineProperty(window, 'cherry', {
    value: cherry,
    configurable: false,
    writable: false,
    enumerable: true,
  });

  // Intercept package-relative fetch('./...') requests so multi-file Desktop MiniApps can read JSON/assets.
  var nativeFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '');
    var isRelative = url && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url) && !url.startsWith('//');
    if (isRelative) {
      var id = 'a_' + GENERATION + '_' + (++reqSeq);
      return new Promise(function (resolve, reject) {
        pending.set(id, {
          resolve: function (asset) {
            try {
              var bytes = decodeBase64(asset.base64 || '');
              resolve(new Response(bytes, { status: 200, headers: { 'Content-Type': asset.mediaType || 'application/octet-stream' } }));
            } catch (err) {
              reject(err);
            }
          },
          reject: function (err) {
            resolve(new Response(err && err.message ? err.message : 'Not Found', { status: 404 }));
          },
        });
        post({ type: 'cherry:asset', generation: GENERATION, id: id, path: url });
      });
    }
    if (!nativeFetch) {
      return Promise.reject(new TypeError('Fetch is unavailable; use window.cherry.network.fetch.'));
    }
    return nativeFetch(input, init);
  };

  window.addEventListener('error', function (event) {
    post({
      type: 'cherry:runtime-error',
      generation: GENERATION,
      message: (event && event.message) ? String(event.message) : 'Uncaught script error',
      stack: event && event.error && event.error.stack ? String(event.error.stack) : undefined,
    });
  });

  window.addEventListener('unhandledrejection', function (event) {
    var reason = event ? event.reason : undefined;
    var message = reason && typeof reason.message === 'string'
      ? reason.message
      : (typeof reason === 'string' ? reason : 'Unhandled promise rejection');
    var stack = reason && typeof reason.stack === 'string' ? reason.stack : undefined;
    post({
      type: 'cherry:runtime-error',
      generation: GENERATION,
      message: message,
      stack: stack,
    });
  });
  true;
})();`;
}

/** Formats a host->WebView message injection script safely for `WebView.injectJavaScript`. */
export function buildMiniAppReceiveScript(message: MiniAppBridgeOutgoingMessage): string {
  const serialized = JSON.stringify(message)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `window.__cherryReceive && window.__cherryReceive(${serialized}); true;`;
}
