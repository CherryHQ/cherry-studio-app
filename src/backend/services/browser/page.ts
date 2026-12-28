import * as z from 'zod';

import { isPublicWebUrl } from '@/backend/services/http';
import type { BrowserViewport } from '@/shared/contracts/browser';

export function browserUrl(address: string) {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return undefined;
  }
  if (
    url.protocol !== 'https:' ||
    !isPublicWebUrl(url) ||
    url.port ||
    url.pathname.startsWith('//')
  ) {
    return undefined;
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
    action: z.enum(['fill', 'search']),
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
  z.object({ kind: z.enum(['changed', 'login', 'manual', 'stale']) }),
]);

/**
 * Only fixed operations enter the page. Capture the live nodes as well as their labels:
 * a same-looking replacement button must not inherit a previous element reference.
 * No page-to-app bridge, HTML dump, storage access or form values.
 */
export function pageScript(
  origin: string,
  command: BrowserAction,
  revision: string,
  viewport?: BrowserViewport,
) {
  const input = JSON.stringify({ origin, command, revision, viewport });
  return `(() => {
    const {origin,command,revision,viewport}=${input};
    if (location.origin !== origin) return {kind:'stale'};
    if (!document.body) return {loading:true};
    const visible = el => {
      const box=el.getBoundingClientRect();
      return box.height>0 && box.width>0 && box.bottom>0 && box.top<innerHeight &&
        box.left<innerWidth && box.right>0 && getComputedStyle(el).visibility==='visible';
    };
    const actionRequired = () => {
      const has = selector => [...document.querySelectorAll(selector)].some(visible);
      if (has('input[type=password],input[autocomplete~=username i],input[autocomplete~=one-time-code i]')) return {kind:'login'};
      if (has('input[autocomplete^=cc- i]')) return {kind:'manual'};
    };
    const blocked = actionRequired();
    if (blocked) return blocked;
    if(command.action==='scroll'){
      window.scrollBy({top:innerHeight*(command.direction==='up'?-0.8:0.8),behavior:'instant'});
      const afterScroll = actionRequired();
      if (afterScroll) return afterScroll;
    }
    const label = el => (el.getAttribute('aria-label')||el.placeholder||el.innerText||el.title||'').trim().slice(0,120);
    const nodes=[];
    for(const el of document.querySelectorAll('a[href],button,input,summary,[role=button]')){
      if(visible(el))nodes.push(el);
      if(nodes.length===64)break;
    }
    const searchField=el=>el.tagName==='INPUT' && !el.readOnly &&
      ['text','search'].includes(el.type) && el.matches('input[type=search],input[role=searchbox]');
    // Build a navigation from the query alone. Never submit a form or copy its values.
    const searchTarget=el=>{
      if(!searchField(el) || !el.name || el.disabled) return;
      const form=el.form;
      if(!form || form.method!=='get' || (form.target && form.target!=='_self') ||
        typeof form.elements?.[Symbol.iterator]!=='function') return;
      for(const field of form.elements){
        if(field===el) continue;
        if(field.type!=='submit' || field.name || field.hasAttribute('formaction') ||
          field.hasAttribute('formmethod') || field.hasAttribute('formtarget')) return;
      }
      let url;
      try { url=new URL(form.action); } catch { return; }
      if(url.protocol!=='https:' || url.origin!==origin || url.username || url.password || url.pathname.startsWith('//')) return;
      url.search='';
      url.hash='';
      url.searchParams.set(el.name,'');
      return url.href;
    };
    const targets=nodes.map(el=>{
      if(el.tagName==='INPUT') return searchTarget(el);
      if(el.tagName==='BUTTON') return el.getAttribute('aria-controls');
      return el.href;
    });
    const elements=nodes.map((el,ref)=>{
      const link=el.tagName==='A' && el.protocol==='https:' && !el.search && !el.hash && !el.username && !el.password;
      const role=searchField(el)?(targets[ref]?'search':'searchbox'):el.getAttribute('role')||el.type||el.localName;
      return {ref,label:label(el),role:role.slice(0,30),
        ...(link && el.href.length<=2048?{href:el.href}:{})};
    });
    const key='__cherryBrowserPage';
    const prev=window[key];
    delete window[key];
    if(command.action==='read'||command.action==='scroll'){
      window[key]={revision,nodes,elements,url:location.href,targets};
      // Keep the original node indexes for later actions. The sensitive-field check above
      // covers the entire viewport even when the user shares only part of it.
      const upper=(viewport?.top ?? 0)*innerHeight;
      const lower=(viewport?.bottom ?? 1)*innerHeight;
      const inBand=box=>box.bottom>upper && box.top<lower && box.left<innerWidth && box.right>0;
      const shared=elements.filter(({ref})=>inBand(nodes[ref].getBoundingClientRect()));
      const range=document.createRange();
      // Split only text crossing an edge. A paragraph can span several screens.
      const excerpt=(node,start,end)=>{
        range.setStart(node,start);
        range.setEnd(node,end);
        const box=range.getBoundingClientRect();
        if(!inBand(box) || !box.width || !box.height) return '';
        if(box.top>=upper && box.bottom<=lower && box.left>=0 && box.right<=innerWidth)
          return node.data.slice(start,end);
        if(end-start<=1 || (box.left>=0 && box.right<=innerWidth && range.getClientRects().length===1)){
          const y=(box.top+box.bottom)/2;
          return y>=upper && y<lower ? node.data.slice(start,end) : '';
        }
        const middle=(start+end)>>>1;
        return excerpt(node,start,middle)+excerpt(node,middle,end);
      };
      // Keep the tail of one row separate from the start of the next after a scroll.
      // Many lists use repeated containers instead of semantic list items.
      const rowOf=el=>{
        for(let row=el;row;row=row.parentElement){
          if(row.tagName==='LI'||row.tagName==='TR'||row.tagName==='ARTICLE') return row;
          if(row.tagName==='DIV' && row.className &&
            [row.previousElementSibling,row.nextElementSibling].some(
              sibling=>sibling?.tagName===row.tagName && sibling.className===row.className
            )) return row;
        }
      };
      const rows=[];
      const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
      let size=0;
      for(let node=walker.nextNode();node && size<6000;node=walker.nextNode()){
        const el=node.parentElement;
        if(!el || el.closest('script,style,textarea,select,[contenteditable],[aria-hidden=true]')) continue;
        if(!node.data.trim() || !visible(el)) continue;
        const text=excerpt(node,0,node.length).trim();
        if(!text) continue;
        const row=rowOf(el);
        const last=rows[rows.length-1];
        if(last && last.row===row) last.text+=' '+text;
        else rows.push({row,text});
        size+=text.length;
      }
      const text=rows.map(({row,text})=>{
        if(!row) return text;
        const box=row.getBoundingClientRect();
        return (box.top<upper?'… ':'')+text+(box.bottom>lower?' …':'');
      }).join('\\n\\n').slice(0,6000);
      return {kind:'page',revision,elements:shared,title:document.title.slice(0,160),text};
    }
    if(command.action==='back')history.back();
    else {
      const i=command.ref, el=nodes[i];
      if(!el || !prev || prev.revision!==command.revision || prev.url!==location.href ||
        el!==prev.nodes[i] || targets[i]!==prev.targets[i] || JSON.stringify(prev.elements[i])!==JSON.stringify(elements[i])) return {kind:'stale'};
      if(el.disabled||el.matches(':disabled')||el.closest('[inert],[aria-disabled=true]'))return {kind:'manual'};
      if(command.action==='search' && searchField(el) && targets[i]){
        const url=new URL(targets[i]);
        url.searchParams.set(el.name,command.text);
        location.assign(url.href);
      } else if(command.action==='fill' && searchField(el)){
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,command.text);
        el.dispatchEvent(new Event('input',{bubbles:true}));
      } else if(command.action==='click'){
        if(el.tagName==='A' && el.protocol==='https:' && !el.username && !el.password && el.origin===origin && !el.hasAttribute('download'))location.assign(el.href);
        else if(el.tagName==='SUMMARY') el.click();
        else if(el.tagName==='BUTTON' && (el.type==='button' || (!el.form && !el.hasAttribute('type')))){
          const tab=!el.form && el.getAttribute('role')==='tab' && el.closest('[role=tablist]') &&
            targets[i] && document.getElementById(targets[i])?.getAttribute('role')==='tabpanel';
          if(!tab && !el.hasAttribute('aria-expanded')) return {kind:'manual'};
          el.click();
        }
        else return {kind:'manual'};
      } else return {kind:'manual'};
    }
    return {kind:'changed'};
  })()`;
}
