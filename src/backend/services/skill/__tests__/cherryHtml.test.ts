import { runInNewContext } from 'node:vm';

import { DOMParser, type Element } from '@xmldom/xmldom';

import { GENERATED_FILE_AUTHOR } from '@/shared/data/types/file';
import { aiContentTextForEdit, writeAiContentText } from '@/shared/utils/aiContentText';

import { cherryHtmlFiles } from '../cherryHtml';

const files = cherryHtmlFiles();
const read = (path: string) => new TextDecoder().decode(files.get(path));

function example(name: string) {
  const guide = read(`references/${name}.md`);
  const html = guide.split('```html\n')[1]?.split('```')[0].trim();
  if (!html) throw new Error(`Missing ${name} example`);
  const saved = writeAiContentText(
    html,
    'text/html',
    {
      Label: '1',
      ContentProducer: 'CherryStudio',
      ProduceID: 'example',
      ReservedCode1: '',
      ContentPropagator: '',
      PropagateID: '',
      ReservedCode2: '',
    },
    { name: GENERATED_FILE_AUTHOR, replace: true },
  );
  const page = new DOMParser({
    onError: (_, message) => {
      throw new Error(message);
    },
  }).parseFromString(saved, 'text/html');
  const head = page.getElementsByTagName('head')[0];
  expect(head.getElementsByTagName('title')).toHaveLength(1);
  expect(aiContentTextForEdit(saved, 'text/html', '<title>')).toBe(html);
  return page;
}

// Exercise the packaged inline scripts against the actual markup. Supply only
// the form values, events and child operations missing from the XML DOM.
function interactive(name: string) {
  const page = example(name);
  const listeners = new Map<string, () => void>();
  function control(element: Element) {
    const initial =
      element.getAttribute('value') ?? element.getElementsByTagName('option')[0]?.textContent ?? '';
    return Object.assign(element, {
      value: initial,
      defaultValue: initial,
      addEventListener: (event: string, callback: () => void) =>
        listeners.set(`${element.getAttribute('id')}:${event}`, callback),
      append(...items: (string | Element)[]) {
        for (const item of items)
          element.appendChild(typeof item === 'string' ? page.createTextNode(item) : item);
      },
      replaceChildren() {
        element.textContent = '';
      },
    });
  }
  const elements = new Map<string, ReturnType<typeof control>>(
    Array.from(page.getElementsByTagName('*'))
      .filter((element) => element.hasAttribute('id'))
      .map((element) => [`#${element.getAttribute('id')}`, control(element)] as const),
  );
  const document = {
    querySelector: (selector: string) => elements.get(selector),
    createElement: (tag: string) => control(page.createElement(tag)),
  };
  runInNewContext(page.getElementsByTagName('script')[0].textContent!, { document });
  return {
    element: (id: string) => elements.get('#' + id)!,
    emit: (event: string) => listeners.get(event)!(),
    page,
  };
}

test('the Skill entry links every packaged reference, without loading the examples inline', () => {
  const entry = read('SKILL.md');
  const references = entry.match(/references\/[a-z-]+\.md/g) ?? [];
  expect(references.sort()).toEqual([...files.keys()].filter((path) => path !== 'SKILL.md').sort());
  expect(entry).not.toContain('<!doctype');
});

test.each(['visual-design', 'dashboard', 'interactive', 'presentation'])(
  '%s is one standalone document with a title and zoomable mobile viewport',
  (name) => {
    const page = example(name);
    expect(page.documentElement?.tagName).toBe('html');
    expect(page.getElementsByTagName('title')[0].textContent).toBeTruthy();
    const elements = Array.from(page.getElementsByTagName('*'));
    const head = page.getElementsByTagName('head')[0];
    const viewport = Array.from(head.getElementsByTagName('meta')).find(
      (el) => el.getAttribute('name') === 'viewport',
    );
    expect(viewport?.getAttribute('content')).toBe('width=device-width,initial-scale=1');
    expect(elements.some((el) => el.hasAttribute('src') || el.tagName === 'link')).toBe(false);
  },
);

test('the summary and month bars follow the same station filter and reset together', () => {
  const { element, emit, page } = interactive('dashboard');
  function expectRepairs(total: number, counts: number[]) {
    expect(element('total').textContent).toBe(`${total} repairs`);
    const bars = Array.from(page.getElementsByTagName('meter'));
    expect(bars).toMatchObject(counts.map((value) => ({ value, max: 49 })));
  }
  expectRepairs(125, [35, 41, 49]);
  element('station').value = 'East';
  emit('station:change');
  expectRepairs(64, [21, 17, 26]);
  element('station').value = 'West';
  emit('station:change');
  expectRepairs(61, [14, 24, 23]);
  element('station').value = 'All';
  emit('station:change');
  expectRepairs(125, [35, 41, 49]);
});

test('trip budget handles both endpoints and restores the initial figures', () => {
  const { element, emit } = interactive('interactive');
  const result = element('estimate');
  const days = element('days');
  expect(result.textContent).toBe('5 days · $350 · $150 left');
  days.value = days.getAttribute('max')!;
  emit('days:input');
  expect(result.textContent).toBe('14 days · $980 · $480 over budget');
  days.value = days.getAttribute('min')!;
  emit('days:input');
  expect(result.textContent).toBe('1 day · $70 · $430 left');
  emit('reset:click');
  expect(result.textContent).toBe('5 days · $350 · $150 left');
});

test('web slides are siblings in capture order and both navigation targets exist', () => {
  const page = example('presentation');
  const slides = Array.from(page.getElementsByTagName('section'));
  expect(slides).toHaveLength(2);
  expect(slides[0].parentNode).toBe(slides[1].parentNode);
  for (const [index, slide] of slides.entries()) {
    expect(slide.hasAttribute('data-slide')).toBe(true);
    const href = slide.getElementsByTagName('a')[0].getAttribute('href')!;
    expect(page.getElementById(href.slice(1))).toBe(slides[1 - index]);
  }
});
