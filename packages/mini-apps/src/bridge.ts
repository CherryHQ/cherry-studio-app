import {
  MINI_APP_BRIDGE_CHANNEL,
  MINI_APP_BRIDGE_VERSION,
  MINI_APP_MAX_BRIDGE_MESSAGE_BYTES,
  MINI_APP_SHELL_ORIGIN,
  MiniAppProtocolError,
  type MiniAppBridgeMethod,
  type MiniAppBridgeRequest,
  type MiniAppBridgeResponse,
  type MiniAppDataChangedNotification,
  type MiniAppJsonObject,
  type MiniAppNotifyTone,
  type MiniAppThemePayload,
} from './types';
import { utf8ByteLength, validateJsonObject, validateMiniAppHtml } from './validation';

const ALLOWED_METHODS = new Set<MiniAppBridgeMethod>([
  'kv.get',
  'kv.set',
  'kv.delete',
  'kv.list',
  'tables.list',
  'table.list',
  'table.get',
  'table.insert',
  'table.update',
  'table.delete',
  'table.clear',
  'table.query',
  'undo',
  'notify',
]);

const ALLOWED_NOTIFY_TONES = new Set<MiniAppNotifyTone>(['default', 'success', 'danger']);

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

/** Serialized JSON embedded inside an inline `<script>` without risking closing tags or line breaks. */
function escapeScriptJson(json: string): string {
  return json
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function scriptValue(value: unknown): string {
  return escapeScriptJson(JSON.stringify(value));
}

/** Strict offline CSP: inline scripts/styles and data/blob media only; zero network egress or frames. */
export function buildMiniAppCsp(): string {
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'font-src data:',
    'media-src data: blob:',
    "connect-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/** Navigation policy for the Mini App WebView: stays strictly inside the initial offline shell. */
export function miniAppNavigationAction(url: string, isTopFrame = true): 'allow' | 'block' {
  if (!isTopFrame) return 'block';
  if (url === 'about:blank' || url.startsWith('about:blank#')) return 'allow';
  if (
    url === MINI_APP_SHELL_ORIGIN ||
    url === `${MINI_APP_SHELL_ORIGIN}/` ||
    url.startsWith(`${MINI_APP_SHELL_ORIGIN}/#`) ||
    url.startsWith(`${MINI_APP_SHELL_ORIGIN}#`)
  ) {
    return 'allow';
  }
  return 'block';
}

export type CreateMiniAppHtmlInput = {
  app: { id: string; name: string; version: number };
  html: string;
  nonce: string;
  theme: MiniAppThemePayload;
};

/**
 * Generates the bootstrap script injected ahead of all authored scripts.
 * Locks down external network APIs, applies Cherry theme CSS variables, and exposes a frozen
 * `window.cherryApp` RPC bridge authenticated by a closure-private `nonce`.
 */
export function createMiniAppBridgeScript(input: {
  app: { id: string; name: string; version: number };
  nonce: string;
  theme: MiniAppThemePayload;
}): string {
  const channel = scriptValue(MINI_APP_BRIDGE_CHANNEL);
  const version = scriptValue(MINI_APP_BRIDGE_VERSION);
  const appMeta = scriptValue(input.app);
  const nonce = scriptValue(input.nonce);
  const initialTheme = scriptValue(input.theme);

  return `(function(){
'use strict';
if(window.__cherryMiniAppInstalled)return;
Object.defineProperty(window,'__cherryMiniAppInstalled',{value:true,writable:false,configurable:false});
const CHANNEL=${channel};
const NONCE=${nonce};
const APP_META=Object.freeze(${appMeta});
const nativePost=window.ReactNativeWebView&&typeof window.ReactNativeWebView.postMessage==='function'
  ? window.ReactNativeWebView.postMessage.bind(window.ReactNativeWebView)
  : null;

function blockedNetworkError(api){
  const err=new TypeError('Offline Mini App sandbox blocked '+api+'.');
  err.code='network_blocked';
  return err;
}
function defineLocked(target,prop,value){
  try{Object.defineProperty(target,prop,{value:value,writable:false,configurable:false});}catch(_e){}
}
defineLocked(window,'fetch',function(){return Promise.reject(blockedNetworkError('fetch'));});
defineLocked(window,'XMLHttpRequest',function BlockedXMLHttpRequest(){throw blockedNetworkError('XMLHttpRequest');});
defineLocked(window,'WebSocket',function BlockedWebSocket(){throw blockedNetworkError('WebSocket');});
defineLocked(window,'EventSource',function BlockedEventSource(){throw blockedNetworkError('EventSource');});
defineLocked(window,'open',function(){return null;});
if(window.navigator&&typeof window.navigator==='object'){
  defineLocked(window.navigator,'sendBeacon',function(){return false;});
}

const CSS_TOKEN_MAP={
  background:'--cherry-background',
  backgroundSubtle:'--cherry-background-subtle',
  foreground:'--cherry-foreground',
  mutedForeground:'--cherry-muted-foreground',
  card:'--cherry-card',
  cardForeground:'--cherry-card-foreground',
  secondary:'--cherry-secondary',
  secondaryForeground:'--cherry-secondary-foreground',
  primary:'--cherry-primary',
  primaryForeground:'--cherry-primary-foreground',
  border:'--cherry-border',
  borderSubtle:'--cherry-border-subtle',
  destructive:'--cherry-destructive',
  success:'--cherry-success',
  warning:'--cherry-warning',
  info:'--cherry-info',
  radius:'--cherry-radius'
};

let currentTheme=${initialTheme};
const themeListeners=new Set();
const dataListeners=new Set();

function applyTheme(next){
  if(!next||typeof next!=='object')return;
  currentTheme={
    colorScheme:next.colorScheme==='dark'?'dark':'light',
    tokens:Object.freeze(Object.assign({},next.tokens))
  };
  const root=document.documentElement;
  if(root){
    root.setAttribute('data-cherry-theme',currentTheme.colorScheme);
    root.style.colorScheme=currentTheme.colorScheme;
    const keys=Object.keys(CSS_TOKEN_MAP);
    for(let i=0;i<keys.length;i+=1){
      const k=keys[i];
      const val=currentTheme.tokens[k];
      if(typeof val==='string')root.style.setProperty(CSS_TOKEN_MAP[k],val);
    }
  }
}
applyTheme(currentTheme);

let reqSeq=0;
const pending=new Map();
function callHost(method,params){
  return new Promise(function(resolve,reject){
    if(!nativePost){
      reject(new Error('Cherry Mini App host bridge is unavailable.'));
      return;
    }
    reqSeq+=1;
    const id='req-'+reqSeq;
    const timer=setTimeout(function(){
      if(pending.has(id)){
        pending.delete(id);
        reject(new Error('Mini App bridge request timed out.'));
      }
    },15000);
    pending.set(id,{resolve:resolve,reject:reject,timer:timer});
    try{
      nativePost(JSON.stringify({channel:CHANNEL,nonce:NONCE,id:id,method:method,params:params||{}}));
    }catch(error){
      clearTimeout(timer);
      pending.delete(id);
      reject(error);
    }
  });
}

defineLocked(window,'__cherryMiniAppReceive',function(response){
  if(!response||typeof response!=='object')return;
  const entry=pending.get(response.id);
  if(!entry)return;
  clearTimeout(entry.timer);
  pending.delete(response.id);
  if(response.ok){
    entry.resolve(response.result);
  }else{
    const err=new Error((response.error&&response.error.message)||'Mini App bridge error');
    if(response.error&&response.error.code)err.code=response.error.code;
    entry.reject(err);
  }
});

defineLocked(window,'__cherryMiniAppSyncTheme',function(nextTheme){
  applyTheme(nextTheme);
  const snapshot={colorScheme:currentTheme.colorScheme,tokens:Object.assign({},currentTheme.tokens)};
  themeListeners.forEach(function(cb){try{cb(snapshot);}catch(_e){}});
});

defineLocked(window,'__cherryMiniAppDataChanged',function(event){
  dataListeners.forEach(function(cb){try{cb(event);}catch(_e){}});
});

const api=Object.freeze({
  version:${version},
  app:APP_META,
  get theme(){return Object.freeze({colorScheme:currentTheme.colorScheme,tokens:Object.assign({},currentTheme.tokens)});},
  onThemeChange:function(cb){
    if(typeof cb!=='function')return function(){};
    themeListeners.add(cb);
    return function(){themeListeners.delete(cb);};
  },
  onDataChange:function(cb){
    if(typeof cb!=='function')return function(){};
    dataListeners.add(cb);
    return function(){dataListeners.delete(cb);};
  },
  kv:Object.freeze({
    get:function(key){return callHost('kv.get',{key:key}).then(function(r){return r&&r.found?r.value:null;});},
    set:function(key,value){return callHost('kv.set',{key:key,value:value});},
    delete:function(key){return callHost('kv.delete',{key:key});},
    list:function(prefix){return callHost('kv.list',prefix?{prefix:prefix}:{}).then(function(r){return (r&&r.entries)||[];});}
  }),
  tables:Object.freeze({
    listTables:function(){return callHost('tables.list',{}).then(function(r){return (r&&r.tables)||[];});},
    list:function(table,options){return callHost('table.list',Object.assign({table:table},options?{options:options}:{})).then(function(r){return (r&&r.rows)||[];});},
    get:function(table,id){return callHost('table.get',{table:table,id:id}).then(function(r){return r?r.row:null;});},
    insert:function(table,data,id){return callHost('table.insert',id!==undefined?{table:table,data:data,id:id}:{table:table,data:data});},
    update:function(table,id,patch,options){return callHost('table.update',Object.assign({table:table,id:id,patch:patch},options&&options.merge===false?{merge:false}:{}));},
    delete:function(table,id){return callHost('table.delete',{table:table,id:id});},
    clear:function(table){return callHost('table.clear',{table:table});},
    query:function(table,query){return callHost('table.query',{table:table,query:query||{}}).then(function(r){return (r&&r.rows)||[];});}
  }),
  undo:function(mutationId){return callHost('undo',mutationId?{mutationId:mutationId}:{});},
  notify:function(message,tone){void callHost('notify',{message:String(message||'').slice(0,160),tone:tone||'default'}).catch(function(){});}
});

defineLocked(window,'cherryApp',api);
})();`;
}

/**
 * Wraps authored HTML with offline CSP lockdown, mobile viewport fallback, Cherry theme tokens,
 * and the `window.cherryApp` bridge injected before any authored script can execute.
 */
export function createMiniAppHtml(input: CreateMiniAppHtmlInput): string {
  const html = validateMiniAppHtml(input.html);
  const cspTag = `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(buildMiniAppCsp())}">`;
  const hasViewport = /<meta\s[^>]*name\s*=\s*["']viewport["']/i.test(html);
  const viewportTag = hasViewport
    ? ''
    : '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">';
  const bridgeTag = `<script>${createMiniAppBridgeScript({
    app: input.app,
    nonce: input.nonce,
    theme: input.theme,
  })}</script>`;
  const injection = `<meta charset="utf-8">${cspTag}${viewportTag}${bridgeTag}`;

  const headMatch = /<head(\s[^>]*)?>/i.exec(html);
  if (headMatch) {
    const insertAt = headMatch.index + headMatch[0].length;
    return `${html.slice(0, insertAt)}${injection}${html.slice(insertAt)}`;
  }
  const htmlTagMatch = /<html(\s[^>]*)?>/i.exec(html);
  if (htmlTagMatch) {
    const insertAt = htmlTagMatch.index + htmlTagMatch[0].length;
    return `${html.slice(0, insertAt)}<head>${injection}</head>${html.slice(insertAt)}`;
  }
  return `<!doctype html><html><head>${injection}</head><body>${html}</body></html>`;
}

export function createMiniAppReceiveScript(response: MiniAppBridgeResponse): string {
  return `window.__cherryMiniAppReceive?.(${scriptValue(response)});true;`;
}

export function createMiniAppThemeSyncScript(theme: MiniAppThemePayload): string {
  return `window.__cherryMiniAppSyncTheme?.(${scriptValue(theme)});true;`;
}

export function createMiniAppDataChangedScript(event: MiniAppDataChangedNotification): string {
  return `window.__cherryMiniAppDataChanged?.(${scriptValue(event)});true;`;
}

/** Validates an untrusted `WebView` `onMessage` string and verifies its closure-bound `nonce`. */
export function parseMiniAppBridgeMessage(
  rawData: string,
  expectedNonce: string,
): MiniAppBridgeRequest | null {
  if (typeof rawData !== 'string' || utf8ByteLength(rawData) > MINI_APP_MAX_BRIDGE_MESSAGE_BYTES) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawData);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const envelope = parsed as Record<string, unknown>;
  if (envelope.channel !== MINI_APP_BRIDGE_CHANNEL || envelope.nonce !== expectedNonce) {
    return null;
  }
  if (typeof envelope.id !== 'string' || !envelope.id || envelope.id.length > 64) {
    return null;
  }
  if (
    typeof envelope.method !== 'string' ||
    !ALLOWED_METHODS.has(envelope.method as MiniAppBridgeMethod)
  ) {
    return null;
  }
  let params: MiniAppJsonObject = {};
  if (envelope.params !== undefined) {
    try {
      params = validateJsonObject(envelope.params);
    } catch {
      return null;
    }
  }
  return {
    id: envelope.id,
    method: envelope.method as MiniAppBridgeMethod,
    params,
  };
}

export function normalizeMiniAppNotifyTone(tone: unknown): MiniAppNotifyTone {
  if (typeof tone === 'string' && ALLOWED_NOTIFY_TONES.has(tone as MiniAppNotifyTone)) {
    return tone as MiniAppNotifyTone;
  }
  return 'default';
}

export function toMiniAppBridgeErrorResponse(id: string, error: unknown): MiniAppBridgeResponse {
  if (error instanceof MiniAppProtocolError) {
    return { id, ok: false, error: { code: error.code, message: error.message } };
  }
  return {
    id,
    ok: false,
    error: {
      code: 'invalid_input',
      message: error instanceof Error ? error.message : 'Mini App request failed.',
    },
  };
}
