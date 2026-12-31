// Never narrow the sensitive-input scan to a search result, selected card or handback band.
export const pageVisibility = String.raw`
  const upper = (viewport?.top ?? 0) * innerHeight;
  const lower = (viewport?.bottom ?? 1) * innerHeight;
  const screenBounds = {top:0, bottom:innerHeight, left:0, right:innerWidth};
  const band = {...screenBounds, top:upper, bottom:lower};
  const excluded = 'script,style,textarea,select,[contenteditable],[aria-hidden=true],[inert]';
  const intersects = (box, clip) => box.bottom > clip.top && box.top < clip.bottom &&
    box.left < clip.right && box.right > clip.left;
  let clips = new WeakMap();

  // Only snapshot reads share clips. Site handlers can change visibility before a sensitive scan.
  function bounds(el, area = band) {
    if (area === band && clips.has(el)) return clips.get(el);
    let clip = {...area};
    for (let p = el.parentElement; p; p = p.parentElement) {
      const style = getComputedStyle(p);
      if (style.opacity === '0') {
        clip = null;
        break;
      }
      if (p === document.body || p === document.documentElement) continue;
      const box = p.getBoundingClientRect();
      if (style.overflowY && style.overflowY !== 'visible') {
        clip.top = Math.max(clip.top, box.top);
        clip.bottom = Math.min(clip.bottom, box.bottom);
      }
      if (style.overflowX && style.overflowX !== 'visible') {
        clip.left = Math.max(clip.left, box.left);
        clip.right = Math.min(clip.right, box.right);
      }
    }
    if (area === band) clips.set(el, clip);
    return clip;
  }

  function rendered(el, area) {
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height || !intersects(box, area)) return false;
    const style = getComputedStyle(el);
    if (style.visibility !== 'visible' || style.opacity === '0') return false;
    const clip = bounds(el, area);
    return clip && clip.bottom > clip.top && clip.right > clip.left && intersects(box, clip);
  }

  function actionRequired() {
    // A site can mark a painted credential field aria-hidden. Check its actual layout.
    const has = selector => [...document.querySelectorAll(selector)].some(el => rendered(el, screenBounds));
    if (has('input[type=password],input[autocomplete~=username i],input[autocomplete~=one-time-code i]'))
      return {kind:'login'};
    if (has('input[autocomplete^=cc- i]')) return {kind:'manual'};
  }

  function visible(el) {
    return (!modal || modal.contains(el)) && rendered(el, band) && !el.closest(excluded);
  }

  function hit(el, box, text = false) {
    const clip = bounds(el);
    const x = (Math.max(clip.left, box.left) + Math.min(clip.right, box.right)) / 2;
    const y = (Math.max(clip.top, box.top) + Math.min(clip.bottom, box.bottom)) / 2;
    const top = document.elementFromPoint(x, y);
    return top === el || (top && (el.contains(top) ||
      (text && getComputedStyle(el).pointerEvents === 'none' && top.contains(el))));
  }

  // Text can cross a viewport edge even when the parent is fully in view.
  function excerpt(node, range, start, end) {
    range.setStart(node, start);
    range.setEnd(node, end);
    const box = range.getBoundingClientRect();
    const clip = bounds(node.parentElement);
    const {top, bottom, left, right} = clip;
    if (!intersects(box, clip) || !box.width || !box.height) return '';
    if (box.top >= top && box.bottom <= bottom && box.left >= left && box.right <= right)
      return hit(node.parentElement, box, true) ? node.data.slice(start, end) : '';
    if (end - start <= 1 || (box.left >= left && box.right <= right && range.getClientRects().length === 1)) {
      const y = (box.top + box.bottom) / 2;
      return y >= top && y < bottom && hit(node.parentElement, box, true) ? node.data.slice(start, end) : '';
    }
    const middle = (start + end) >>> 1;
    return excerpt(node, range, start, middle) + excerpt(node, range, middle, end);
  }
`;

// Snapshot and execution share the same set of browsing actions. Only a search
// field can receive public text or a search activation.
export const pageControls = String.raw`
  // The sensitive scan always ran first, including inputs outside the dialog.
  const dialog = window.CSS?.supports('selector(:modal)') ? 'dialog:modal' : 'dialog[open]';
  const dialogs = document.querySelectorAll(dialog + ',[role=dialog][aria-modal=true],[role=alertdialog][aria-modal=true]');
  let modal;
  for (const el of dialogs) {
    if (rendered(el, screenBounds) && !el.closest(excluded)) modal = el;
  }
  const controls = 'a[href],button,input,summary,[role=button],[role=tab],[role=link],[role=searchbox],[role=option],[onclick],[tabindex="0"]';
  const searchButtons = '[class~=search-icon],[class~=search-btn],[class~=search-button]';

  function interactive(node) {
    // Most framework listeners are delegated. Count only the start of a pointer
    // region so a single clickable card doesn't consume the entire snapshot.
    return node.matches(controls) || node.matches(searchButtons) || typeof node.onclick === 'function' ||
      (getComputedStyle(node).cursor === 'pointer' &&
        (!node.parentElement || getComputedStyle(node.parentElement).cursor !== 'pointer'));
  }

  function rowOf(el) {
    for (let row = el; row && row !== document.body; row = row.parentElement) {
      if (['LI','TR','ARTICLE'].includes(row.tagName) ||
          row.matches('[role=listitem],[role=article],[role=row],[data-post-id],[data-article-id],[data-item-id]')) return row;
      if (row.matches('div.card,section.card')) return row;
      if ((row.tagName === 'DIV' || row.tagName === 'SECTION') && row.className && [row.previousElementSibling, row.nextElementSibling]
        .some(sibling => sibling?.tagName === row.tagName && sibling.className === row.className)) return row;
    }
  }

  // Some mobile sites use a plain text input and only label it in the placeholder.
  const searchLabel = /^(?:search\b|find\b|suche\b|buscar\b|recherch(?:e|er)\b|cerca\b|pesquisar\b|tìm kiếm|ara\b|搜索|搜尋|搜一搜|查找|检索|檢索|検索|поиск|αναζήτηση|căutare)/i;
  function searchField(el, label) {
    return el.tagName === 'INPUT' && !el.readOnly && ['text','search'].includes(el.type) &&
      (el.matches('input[type=search],input[role=searchbox],input[inputmode=search],input[enterkeyhint=search]') ||
        !!el.closest('search,[role=search]') || /^(q|query|keyword|search)$/i.test(el.name) ||
        /(?:^|[-_ ])search(?:$|[-_ ]|input|box)/i.test(el.id + ' ' + el.className) ||
        searchLabel.test(label) || searchLabel.test(el.placeholder));
  }

  // Rebuild the query from the model's public text alone. Never submit existing form data.
  function searchTarget(el) {
    const form = el.form;
    if (!form) return 'enter';
    if (form.method !== 'get' || (form.target && form.target !== '_self') ||
        typeof form.elements?.[Symbol.iterator] !== 'function') return;
    for (const field of form.elements) {
      if (field === el || field.type === 'button' || field.type === 'reset') continue;
      if (field.type !== 'submit' || field.name || field.hasAttribute('formaction') ||
          field.hasAttribute('formmethod') || field.hasAttribute('formtarget')) return;
    }
    let url;
    try { url = new URL(form.action); } catch { return; }
    if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password ||
        url.pathname.startsWith('//')) return;
    if (!el.name) return 'submit';
    url.search = '';
    url.hash = '';
    url.searchParams.set(el.name, '');
    return url.href;
  }

  function scrollable(el) {
    return el !== document.scrollingElement && el.clientHeight > 0 && el.scrollHeight > el.clientHeight &&
      /^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowY);
  }

  function labelText(el) {
    if (!el || !visible(el) || el.matches('input,textarea,select') || !hit(el, el.getBoundingClientRect())) return '';
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let text = '';
    for (let n = walk.nextNode(); n && text.length < 120; n = walk.nextNode()) {
      if (n.data.trim() && visible(n.parentElement)) text += ' ' + excerpt(n, range, 0, n.length);
    }
    return text.trim();
  }

  function name(el, region) {
    const ids = el.getAttribute('aria-labelledby');
    const labelled = ids && ids.trim().split(/\s+/).map(id => labelText(document.getElementById(id))).join(' ').trim();
    const image = !region && el.querySelector('img[alt]');
    const label = labelled || el.getAttribute('aria-label') || el.placeholder || el.title ||
      (!region && (labelText(el.labels?.[0]) || labelText(el) || (image && visible(image) && image.alt)));
    return (label || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  }

  function clickable(node, info, target) {
    const {tagName:tag} = node;
    if (tag === 'A' && node.href) return node.protocol === 'https:' && node.origin === origin &&
      !node.username && !node.password && !node.hasAttribute('download');
    if (tag === 'SUMMARY') return true;
    const button = tag === 'BUTTON' ? node : node.closest('button');
    if (typeof node.click !== 'function' || tag === 'INPUT' || node.closest('a[href],label') ||
        node.matches('[aria-pressed],[aria-checked],[formaction],[download]') ||
        (button && button.type !== 'button' && (button.form || button.hasAttribute('type')))) return false;
    const {role, label} = info;
    if (node.hasAttribute('aria-expanded')) return true;
    const form = node.form || node.closest('form');
    const search = searchLabel.test(label) || node.matches(searchButtons);
    if (form) {
      if (role !== 'option' && !search) return false;
      return [...form.elements].some(field => {
        if (field.tagName !== 'INPUT' || !searchField(field, name(field, false))) return false;
        if (role !== 'option') return !!searchTarget(field);
        // A suggestion can be selected even when the form only supports filling.
        const ids = field.getAttribute('aria-controls') || field.getAttribute('aria-owns');
        return ids ? ids.trim().split(/\s+/).some(id => document.getElementById(id)?.contains(node))
          : !!node.closest('search,[role=search],[role=listbox]');
      });
    }
    if (role === 'tab') return node.closest('[role=tablist]') &&
      (!target || document.getElementById(target)?.getAttribute('role') === 'tabpanel');
    if (role === 'link' || role === 'option' || node.matches('[aria-haspopup=menu],[aria-haspopup=listbox]')) return true;
    // A list row or navigation container can also hold account actions.
    if (tag === 'ARTICLE' || role === 'article' || node.querySelector('h1,h2,h3,h4,[role=heading]')) return true;
    return search || node.matches('[rel=next],[rel=prev]') ||
      /^(next|previous|back|close|more|load more|show more|view details|open post|下一页|上一页|下一頁|上一頁|返回|关闭|關閉|更多|加载更多|查看更多|查看详情|查看詳情)$/i.test(label);
  }

  function describe(node, region, control) {
    const tag = node.tagName;
    const box = node.getBoundingClientRect();
    const covered = !hit(node, box);
    const label = covered ? '' : name(node, region && !control);
    const search = searchField(node, label);
    const target = search ? searchTarget(node) : tag === 'A' ? node.href : node.getAttribute('aria-controls');
    const link = tag === 'A' && node.protocol === 'https:' && !node.username && !node.password;
    const implicit = {A:'link', LI:'listitem', UL:'list', OL:'list', ARTICLE:'article', TR:'row', INPUT:node.type};
    const role = search ? (target?.startsWith('https:') ? 'search' : 'searchbox') : node.getAttribute('role') ||
      implicit[tag] || (region ? 'group' : node.localName);
    const actions = [];
    const info = {role: role.slice(0, 30), label, actions};
    const row = rowOf(node);
    if (!covered && link && !node.search && !node.hash && node.href.length <= 2048) info.href = node.href;
    if (!covered && region) actions.push('read');
    if (node.hasAttribute('aria-expanded')) info.expanded = node.getAttribute('aria-expanded') === 'true';
    if (node.hasAttribute('aria-selected')) info.selected = node.getAttribute('aria-selected') === 'true';
    if (tag === 'SUMMARY') info.expanded = !!node.parentElement?.open;
    if (covered) info.reason = 'covered';
    else if (node.disabled || node.matches(':disabled') || node.closest('[aria-disabled=true]')) info.reason = 'disabled';
    else {
      if (scrollable(node)) actions.push('scroll');
      if (search) {
        actions.push('fill');
        if (target) actions.push('search');
      } else if (control && clickable(node, info, target)) actions.push('click');
      if (link && node.origin !== origin && !node.hasAttribute('download'))
        info.reason = 'cross_origin';
      else if (!actions.length) info.reason = 'unsupported';
    }
    const card = row || node;
    const rowId = card.getAttribute('data-id') || card.getAttribute('data-post-id') ||
      card.getAttribute('data-article-id') || card.getAttribute('data-item-id');
    return {node, region, target, info, row, rowId, box};
  }

  function unavailable(reason, actions = []) {
    return {kind:'unavailable', reason, actions};
  }

  function checkTarget(entry) {
    const node = entry.node;
    if (!entry.info.actions.includes(command.action)) {
      const reason = entry.info.reason === 'cross_origin' && command.action !== 'click'
        ? 'unsupported'
        : (entry.info.reason || 'unsupported');
      return unavailable(reason, entry.info.actions);
    }
    if (!node.isConnected) return {kind:'stale'};
    if (!visible(node)) return unavailable('hidden');
    const live = describe(node, entry.region, interactive(node));
    const {info} = live;
    if (info.reason === 'covered' || (info.reason === 'disabled' && command.action !== 'read'))
      return unavailable(info.reason);
    if (live.target !== entry.target || live.row !== entry.row || live.rowId !== entry.rowId ||
        info.role !== entry.info.role || !info.actions.includes(command.action)) return {kind:'stale'};
    if (command.action !== 'click') return;
    // A link keeps its identity when view counts or relative timestamps change.
    const identified = (node.tagName === 'A' && node.href && node.href !== location.href && node.getAttribute('href') !== '#') ||
      (live.row === node && live.rowId);
    if ((!identified && info.label !== entry.info.label) ||
        info.expanded !== entry.info.expanded || info.selected !== entry.info.selected) return {kind:'stale'};
    const last = entry.box;
    entry.box = live.box;
    if (['top','left','width','height'].some(key => Math.abs(live.box[key] - last[key]) >= 1))
      return unavailable('moving');
  }

  function activate(node) {
    if (command.action === 'click') {
      // Give client-side routers the normal click, including preventDefault().
      // The embedded browser has no popup target for links opening a new tab.
      if (node.tagName !== 'A' || !node.target || node.target === '_self') return node.click();
      const target = node.target;
      node.target = '_self';
      try { node.click(); } finally { node.target = target; }
      return;
    }
    const target = searchTarget(node);
    const form = node.form;
    const urlBefore = location.href;
    // Focusing a field may clear its placeholder. Keep checking the same live
    // input and destination without requiring its presentation to stay fixed.
    const current = () => location.href === urlBefore && node.isConnected && !node.disabled && !node.readOnly &&
      ['text','search'].includes(node.type) && node.form === form &&
      searchTarget(node) === target && !actionRequired();
    node.focus({preventScroll:true});
    if (!current()) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(node, command.text);
    node.dispatchEvent(new InputEvent('input', {
      bubbles:true, composed:true, inputType:'insertReplacementText', data:command.text,
    }));
    // Input handlers can synchronously replace the field or reveal a login form.
    if (command.action !== 'search' || !target || !current()) return;
    if (target === 'enter') {
      const key = {key:'Enter', code:'Enter', keyCode:13, which:13, bubbles:true, cancelable:true, composed:true};
      if (node.dispatchEvent(new KeyboardEvent('keydown', key)) && current())
        node.dispatchEvent(new KeyboardEvent('keypress', key));
      if (current()) node.dispatchEvent(new KeyboardEvent('keyup', key));
    } else {
      // A client-side search form can handle the event. Never submit its stored values.
      const proceed = form.dispatchEvent(new SubmitEvent('submit', {bubbles:true, cancelable:true}));
      if (proceed && target !== 'submit' && current()) {
        const url = new URL(target);
        url.searchParams.set(node.name, command.text);
        location.assign(url.href);
      }
    }
  }

  function move(node) {
    const area = node || document.scrollingElement || document.documentElement;
    const before = area.scrollTop;
    const height = node ? node.clientHeight : innerHeight;
    const down = command.direction === 'down';
    (node || window).scrollBy({top:height * (down ? 0.8 : -0.8), behavior:'instant'});
    clips = new WeakMap();
    const delta = area.scrollTop - before;
    const atBoundary = down ? area.scrollTop + area.clientHeight >= area.scrollHeight - 1 : area.scrollTop <= 0;
    return {delta, atBoundary};
  }
`;
