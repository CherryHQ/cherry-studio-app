import * as z from 'zod';

import { isPublicWebUrl } from '@/backend/services/http';

export function browserUrl(address: string) {
  const url = new URL(address);
  if (
    url.protocol !== 'https:' ||
    !isPublicWebUrl(url) ||
    url.port ||
    url.pathname.startsWith('//')
  ) {
    throw new Error('Use a public HTTPS website without embedded credentials.');
  }
  return url;
}

export const browserAction = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('read') }),
  z.strictObject({
    action: z.literal('click'),
    revision: z.string(),
    ref: z.number().int().nonnegative(),
  }),
  z.strictObject({
    action: z.literal('fill'),
    revision: z.string(),
    ref: z.number().int().nonnegative(),
    text: z.string().max(500),
  }),
  z.strictObject({ action: z.literal('scroll'), direction: z.enum(['up', 'down']) }),
  z.strictObject({ action: z.literal('back') }),
  z.strictObject({ action: z.literal('switch'), tab: z.number().int().positive() }),
  z.strictObject({ action: z.literal('handover') }),
]);
export type BrowserAction = z.infer<typeof browserAction>;

export const pageResult = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('page'),
    title: z.string().max(160),
    text: z.string().max(6000),
    revision: z.string().max(128),
    elements: z
      .array(
        z.object({
          ref: z.number().int(),
          label: z.string().max(120),
          role: z.string().max(30),
          href: z.string().max(2048).optional(),
        }),
      )
      .max(64),
  }),
  z.object({ kind: z.enum(['changed', 'manual', 'stale', 'busy']) }),
]);

/**
 * Only fixed operations enter the page. Capture the live nodes as well as their labels:
 * a same-looking replacement button must not inherit a previous element reference.
 * No page-to-app bridge, HTML dump, storage access or form values.
 */
export function pageScript(origin: string, command: BrowserAction, revision: string) {
  const input = JSON.stringify({ origin, command, revision });
  return `(() => {
    const {origin,command,revision}=${input};
    if (location.origin !== origin) return {kind:'stale'};
    if (!document.body) return {kind:'busy'};
    const visible = el => {
      const box=el.getBoundingClientRect();
      return box.height>0 && box.width>0 && box.bottom>0 && box.top<innerHeight &&
        box.left<innerWidth && box.right>0 && getComputedStyle(el).visibility==='visible';
    };
    const privateFieldsVisible = () => [...document.querySelectorAll('input[type=password],input[autocomplete=one-time-code],input[autocomplete^=cc-]')].some(visible);
    if (privateFieldsVisible()) return {kind:'manual'};
    if(command.action==='scroll'){
      window.scrollBy({top:innerHeight*(command.direction==='up'?-0.8:0.8),behavior:'instant'});
      if(privateFieldsVisible())return {kind:'manual'};
    }
    const label = el => (el.getAttribute('aria-label')||el.placeholder||el.innerText||el.title||'').trim().slice(0,120);
    const nodes=[];
    for(const el of document.querySelectorAll('a[href],button,input,summary,[role=button]')){
      if(visible(el))nodes.push(el);
      if(nodes.length===64)break;
    }
    const elements=nodes.map((el,ref)=>{
      const link=el.tagName==='A' && el.protocol==='https:' && !el.search && !el.hash && !el.username && !el.password;
      return {ref,label:label(el),role:(el.getAttribute('role')||el.type||el.localName).slice(0,30),
        ...(link && el.href.length<=2048?{href:el.href}:{})};
    });
    const key='__cherryBrowserPage';
    const prev=window[key];
    delete window[key];
    if(command.action==='read'||command.action==='scroll'){
      window[key]={revision,nodes,elements,url:location.href,targets:nodes.map(el=>el.href)};
      const lines=[];
      const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
      let size=0;
      for(let node=walker.nextNode();node && size<6000;node=walker.nextNode()){
        const el=node.parentElement;
        if(!el || el.closest('script,style,textarea,select,[contenteditable],[aria-hidden=true]')) continue;
        const text=node.textContent.trim();
        if(!text || !visible(el)) continue;
        lines.push(text);size+=text.length;
      }
      return {kind:'page',revision,elements,title:document.title.slice(0,160),text:lines.join(' ').slice(0,6000)};
    }
    if(command.action==='back')history.back();
    else {
      const i=command.ref, el=nodes[i];
      if(!el || !prev || prev.revision!==command.revision || prev.url!==location.href ||
        el!==prev.nodes[i] || el.href!==prev.targets[i] || JSON.stringify(prev.elements[i])!==JSON.stringify(elements[i])) return {kind:'stale'};
      if(el.disabled||el.closest('[inert],[aria-disabled=true]'))return {kind:'manual'};
      if(command.action==='fill' && el.matches('input[type=search],input[role=searchbox]') && !el.readOnly && ['text','search'].includes(el.type)){
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,command.text);
        el.dispatchEvent(new Event('input',{bubbles:true}));
      } else if(command.action==='click'){
        if(el.tagName==='A' && el.protocol==='https:' && !el.username && !el.password && el.origin===origin && !el.hasAttribute('download'))location.assign(el.href);
        else if(el.matches('summary,button[type=button][aria-expanded]'))el.click();
        else return {kind:'manual'};
      } else return {kind:'manual'};
    }
    return {kind:'changed'};
  })()`;
}
