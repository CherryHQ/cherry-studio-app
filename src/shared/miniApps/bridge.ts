import { sha256HexOfText } from '@/shared/utils/sha256';

import {
  MINI_APP_BRIDGE_CHANNEL,
  MINI_APP_BRIDGE_VERSION,
  MINI_APP_MAX_BRIDGE_MESSAGE_BYTES,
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

const MINI_APP_CSP = [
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

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

/** Serialized JSON embedded inside an inline `<script>` without risking closing tags or line breaks. */
function scriptValue(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function invokeBridgeHook(fnName: string, payload: unknown): string {
  return `window.${fnName}?.(${scriptValue(payload)});true;`;
}

/** Strict offline CSP: inline scripts/styles and data/blob media only; zero network egress or frames. */
export function buildMiniAppCsp(): string {
  return MINI_APP_CSP;
}

// Hash both identifiers together so case folding, separators and long ids cannot alias hosts.
export function miniAppOrigin(profileId: string, appId: string): string {
  const host = sha256HexOfText(JSON.stringify([profileId, appId])).slice(0, 48);
  return `https://${host}.miniapp.cherrystudio.invalid`;
}

/** Navigation policy for the Mini App WebView: stays strictly inside the initial offline shell. */
export function miniAppNavigationAction(
  url: string,
  origin: string,
  isTopFrame = true,
): 'allow' | 'block' {
  if (!isTopFrame) return 'block';
  if (url === 'about:blank' || url.startsWith('about:blank#')) return 'allow';
  if (
    url === origin ||
    url === `${origin}/` ||
    url.startsWith(`${origin}/#`) ||
    url.startsWith(`${origin}#`)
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

let currentTheme=${initialTheme};
const themeListeners=new Set();
const dataListeners=new Set();
function subscribe(set,cb){
  if(typeof cb!=='function')return function(){};
  set.add(cb);
  return function(){set.delete(cb);};
}
function themeSnapshot(){
  return Object.freeze({colorScheme:currentTheme.colorScheme,tokens:Object.assign({},currentTheme.tokens)});
}
function applyTheme(next){
  if(!next||typeof next!=='object')return;
  currentTheme={
    colorScheme:next.colorScheme==='dark'?'dark':'light',
    tokens:Object.freeze(Object.assign({},next.tokens))
  };
  const root=document.documentElement;
  if(!root)return;
  root.setAttribute('data-cherry-theme',currentTheme.colorScheme);
  root.style.colorScheme=currentTheme.colorScheme;
  const keys=Object.keys(currentTheme.tokens);
  for(let i=0;i<keys.length;i+=1){
    const k=keys[i];
    const val=currentTheme.tokens[k];
    if(typeof val==='string'){
      root.style.setProperty('--cherry-'+k.replace(/[A-Z]/g,function(m){return '-'+m.toLowerCase();}),val);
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
    const id='req-'+(++reqSeq);
    const timer=setTimeout(function(){
      if(pending.delete(id))reject(new Error('Mini App bridge request timed out.'));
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
  const snapshot=themeSnapshot();
  themeListeners.forEach(function(cb){try{cb(snapshot);}catch(_e){}});
});

defineLocked(window,'__cherryMiniAppDataChanged',function(event){
  dataListeners.forEach(function(cb){try{cb(event);}catch(_e){}});
});

const api=Object.freeze({
  version:${version},
  app:APP_META,
  get theme(){return themeSnapshot();},
  onThemeChange:function(cb){return subscribe(themeListeners,cb);},
  onDataChange:function(cb){return subscribe(dataListeners,cb);},
  kv:Object.freeze({
    get:function(key){return callHost('kv.get',{key:key}).then(function(r){return r&&r.found?r.value:null;});},
    set:function(key,value){return callHost('kv.set',{key:key,value:value});},
    delete:function(key){return callHost('kv.delete',{key:key});},
    list:function(prefix,options){return callHost('kv.list',{prefix:prefix,limit:options&&options.limit,offset:options&&options.offset}).then(function(r){return (r&&r.entries)||[];});}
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

function findTagClose(html: string, start: number): number {
  let quote: '"' | "'" | null = null;
  for (let i = start; i < html.length; i += 1) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i + 1;
    }
  }
  return -1;
}

type HtmlInjectionTarget =
  | { kind: 'after-head'; index: number }
  | { kind: 'head-wrap'; index: number }
  | { kind: 'document-wrap' };

/**
 * Scans leading HTML preamble (whitespace, comments, declarations, `<html>`, `<head>`)
 * and stops on the first non-`html`/`head` tag or text node so neither HTML comments nor
 * raw-text elements (`<style>`, `<title>`, `<textarea>`, `<script>`, etc.) can ever trap
 * the offline CSP meta tag or the `window.cherryApp` network-lockdown bootstrap.
 */
function findMiniAppInjectionTarget(html: string): HtmlInjectionTarget {
  let htmlEnd: number | null = null;
  let i = 0;

  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;
    // Non-whitespace text in the preamble implicitly opens <body> in HTML5; stop before it.
    if (html.slice(i, lt).trim().length > 0) break;

    if (html.startsWith('<!--', lt)) {
      const commentEnd = html.indexOf('-->', lt + 4);
      if (commentEnd === -1) break;
      i = commentEnd + 3;
      continue;
    }

    const next = html[lt + 1];
    if (next === '!' || next === '?') {
      const declEnd = findTagClose(html, lt + 2);
      if (declEnd === -1) break;
      i = declEnd;
      continue;
    }

    if (!next || !/[a-zA-Z]/.test(next)) break;

    let nameEnd = lt + 1;
    while (nameEnd < html.length && /[a-zA-Z0-9-]/.test(html[nameEnd]!)) {
      nameEnd += 1;
    }
    const boundary = html[nameEnd];
    if (boundary !== undefined && boundary !== '>' && boundary !== '/' && !/\s/.test(boundary)) {
      break;
    }

    const tagName = html.slice(lt + 1, nameEnd).toLowerCase();
    const closeEnd = findTagClose(html, nameEnd);
    if (closeEnd === -1) break;

    if (tagName === 'html' && htmlEnd === null) {
      htmlEnd = closeEnd;
      i = closeEnd;
      continue;
    }
    if (tagName === 'head') {
      return { kind: 'after-head', index: closeEnd };
    }
    // Any other start tag (<style>, <script>, <title>, <textarea>, <body>, <svg>, ...) ends the preamble.
    return { kind: 'head-wrap', index: htmlEnd ?? lt };
  }

  return htmlEnd !== null ? { kind: 'head-wrap', index: htmlEnd } : { kind: 'document-wrap' };
}

/**
 * Wraps authored HTML with offline CSP lockdown, mobile viewport fallback, Cherry theme tokens,
 * and the `window.cherryApp` bridge injected before any authored script can execute.
 */
export function createMiniAppHtml(input: CreateMiniAppHtmlInput): string {
  const html = validateMiniAppHtml(input.html);
  const cspTag = `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(MINI_APP_CSP)}">`;
  const hasViewport = /<meta\s[^>]*name\s*=\s*["']viewport["']/i.test(
    html.replace(/<!--[\s\S]*?(?:-->|$)/g, ''),
  );
  const viewportTag = hasViewport
    ? ''
    : '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">';
  const bridgeTag = `<script>${createMiniAppBridgeScript({
    app: input.app,
    nonce: input.nonce,
    theme: input.theme,
  })}</script>`;
  const injection = `<meta charset="utf-8">${cspTag}${viewportTag}${bridgeTag}`;

  const target = findMiniAppInjectionTarget(html);
  if (target.kind === 'after-head') {
    return `${html.slice(0, target.index)}${injection}${html.slice(target.index)}`;
  }
  if (target.kind === 'head-wrap') {
    return `${html.slice(0, target.index)}<head>${injection}</head>${html.slice(target.index)}`;
  }
  return `<!doctype html><html><head>${injection}</head><body>${html}</body></html>`;
}

export function createMiniAppReceiveScript(response: MiniAppBridgeResponse): string {
  const script = invokeBridgeHook('__cherryMiniAppReceive', response);
  if (utf8ByteLength(script) <= MINI_APP_MAX_BRIDGE_MESSAGE_BYTES) return script;
  return invokeBridgeHook('__cherryMiniAppReceive', {
    id: response.id,
    ok: false,
    error: {
      code: 'quota_exceeded',
      message: 'Bridge response exceeds the byte limit. Request a smaller page.',
    },
  });
}

export function createMiniAppThemeSyncScript(theme: MiniAppThemePayload): string {
  return invokeBridgeHook('__cherryMiniAppSyncTheme', theme);
}

export function createMiniAppDataChangedScript(event: MiniAppDataChangedNotification): string {
  return invokeBridgeHook('__cherryMiniAppDataChanged', event);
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
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

  const envelope = parsed as Record<string, unknown>;
  if (
    envelope.channel !== MINI_APP_BRIDGE_CHANNEL ||
    envelope.nonce !== expectedNonce ||
    typeof envelope.id !== 'string' ||
    !envelope.id ||
    envelope.id.length > 64 ||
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
  return { id: envelope.id, method: envelope.method as MiniAppBridgeMethod, params };
}

export function normalizeMiniAppNotifyTone(tone: unknown): MiniAppNotifyTone {
  return typeof tone === 'string' && ALLOWED_NOTIFY_TONES.has(tone as MiniAppNotifyTone)
    ? (tone as MiniAppNotifyTone)
    : 'default';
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
