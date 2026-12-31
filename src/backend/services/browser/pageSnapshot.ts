// Group visible text and controls before applying the output budget. A scoped read uses
// the same viewport and sensitive-field rules as the original document.
export const pageSnapshot = String.raw`
  function snapshot(root, scroll) {
    const query = command.action === 'find' || command.action === 'wait' ? command.text.toLowerCase() : '';
    const matches = text => text.toLowerCase().includes(query);
    const rows = [];
    const matchedRows = new Set();
    const candidates = [];
    const range = document.createRange();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let size = 0;
    let truncated = false;

    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!el || !node.data.trim() || !visible(el)) continue;
      const text = excerpt(node, range, 0, node.length).trim();
      if (!text) continue;
      const row = rowOf(el);
      const last = rows[rows.length - 1];
      if (last && last.row === row && (row || last.parent === el)) last.text += ' ' + text;
      else rows.push({row, parent:el, text});
      size += text.length;
      if (!query && size > 6000) {
        truncated = true;
        break;
      }
    }

    if (query) {
      for (const item of rows) {
        if (matches(item.text)) matchedRows.add(item.row || item.parent);
      }
    }

    const selector = controls + ',' + searchButtons + ',main,section,article,ul,ol,li,div,[role=list],[role=listitem],[role=article],[role=region],[role=listbox]';
    const nodes = root === document.body ? document.querySelectorAll(selector) : root.querySelectorAll(selector);
    for (const node of nodes) {
      const control = interactive(node);
      if ((!control && !scrollable(node)) || !visible(node)) continue;
      const entry = describe(node, !control || rowOf(node) === node, control);
      if (!entry.info.actions.length && !node.matches(controls)) continue;
      if (query && matches(entry.info.label)) matchedRows.add(entry.row || node);
      candidates.push(entry);
      if (!query && candidates.length > 64) break;
    }

    const entries = new Map();
    const refs = new Map();
    const elements = [];
    function add(entry, group) {
      if (refs.has(entry.node)) return refs.get(entry.node);
      if (elements.length >= 64) {
        truncated = true;
        return;
      }
      if (group === undefined) {
        for (let parent = entry.node.parentElement; parent && parent !== root; parent = parent.parentElement) {
          if (!refs.has(parent)) continue;
          group = refs.get(parent);
          break;
        }
      }
      const ref = elements.length;
      elements.push({ref, ...entry.info, ...(group !== undefined ? {group} : {})});
      entries.set(ref, entry);
      refs.set(entry.node, ref);
      return ref;
    }

    function includeRow(row) {
      if (row !== root && !refs.has(row) && root.contains(row) && visible(row))
        add(describe(row, true, interactive(row)));
      return refs.get(row);
    }

    for (const entry of candidates) {
      const {node, row} = entry;
      if (query && !matchedRows.has(row || node)) continue;
      add(entry, row && row !== node ? includeRow(row) : undefined);
    }

    const lines = [];
    for (const item of rows) {
      const {row, text, parent} = item;
      if (query && !matchedRows.has(row || parent)) continue;
      if (!row) {
        lines.push(text);
        continue;
      }
      const ref = includeRow(row);
      const box = row.getBoundingClientRect();
      lines.push((ref === undefined ? '' : '[#' + ref + '] ') +
        (box.top < upper ? '… ' : '') + text + (box.bottom > lower ? ' …' : ''));
    }

    const text = lines.join('\n\n');
    // A video, carousel or task meter elsewhere does not block the requested content.
    const busy = (!rows.length && !candidates.length) ||
      root.getAttribute?.('aria-busy') === 'true';
    window[key] = {document, revision, entries, url:location.href};
    return {
      kind:'page', revision, title:document.title.slice(0,160), elements,
      text:text.slice(0,6000), truncated:truncated || text.length > 6000,
      ...(busy ? {busy:true} : {}),
      ...(query ? {matched:matchedRows.size > 0} : {}),
      ...(scroll ? {scroll} : {}),
    };
  }
`;
