import { runInNewContext } from 'node:vm';

import { getBuiltInSkillFiles } from '@cherrystudio/mobile-skills/files';
import { DOMParser, type Element } from '@xmldom/xmldom';

import { GENERATED_FILE_AUTHOR } from '@/shared/data/types/file';
import { aiContentTextForEdit, writeAiContentText } from '@/shared/utils/aiContentText';

const files = getBuiltInSkillFiles('cherry-html');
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

test('the entry reaches all guides through on-demand reads, including the six playground templates', () => {
  const paths = new Set(['SKILL.md']);
  for (const path of paths) {
    const guide = read(path).replace(/<!--[^]*?-->/g, '');
    for (const link of guide.match(/(?:references|templates)\/[a-z-]+\.md/g) ?? []) paths.add(link);
  }
  expect([...paths].sort()).toEqual(
    [...files.keys()].filter((path) => path.endsWith('.md')).sort(),
  );
  expect([...paths].filter((path) => path.startsWith('templates/'))).toHaveLength(6);
  expect(read('SKILL.md')).not.toContain('<!doctype');
  expect(read('SKILL.md')).not.toContain('templates/');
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

function dashboardDateFilters() {
  const [dropdown, range, combined] = read('references/dashboard-filters.md')
    .split('```javascript\n')
    .slice(1)
    .map((block) => block.split('```')[0]);
  const input: Record<string, string> = {
    'filter-region': 'all',
    'filter-category': 'all',
    'filter-date-start': '',
    'filter-date-end': '',
  };
  const document = { getElementById: (id: string) => ({ value: input[id] }) };
  const filters = runInNewContext(`${dropdown}\n${range}\n({ filterByDateRange, ${combined} })`, {
    document,
  });
  return { input, filters };
}

test('date ranges include the whole final day and leave plain calendar dates unchanged', () => {
  const { filters } = dashboardDateFilters();
  const data = [
    '2026-06-29T23:59:59Z',
    '2026-06-30',
    '2026-06-30T00:00:00Z',
    '2026-06-30T12:00:00Z',
    '2026-06-30T23:59:59.999Z',
    '2026-07-01T00:00:00Z',
    '2026-07-01T02:00:00+08:00',
    '',
    null,
    'bad',
    '2026-06-31',
  ].map((at) => ({ at }));
  const day = '2026-06-30';
  expect(filters.filterByDateRange(data, 'at', day, day)).toEqual([...data.slice(1, 5), data[6]]);
  expect(filters.filterByDateRange(data, 'at', '', day, 'Asia/Shanghai')).toEqual(data.slice(0, 4));
  expect(filters.filterByDateRange(data, 'at', day, '', 'America/New_York')).toEqual([
    data[1],
    ...data.slice(3, 7),
  ]);
  expect(filters.filterByDateRange(data, 'at', '', '')).toEqual(data);
});

test('report-local times and dates stay in their calendar day across the daylight saving change', () => {
  const { filters } = dashboardDateFilters();
  const data = [
    '2026-03-08',
    '2026-03-08T00:01:00',
    '2026-03-08 23:59:59',
    '2026-03-08T04:59:59Z',
    '2026-03-08T05:00:00Z',
    '2026-03-09T03:59:59Z',
    '2026-03-09T04:00:00Z',
  ].map((date) => ({ date }));
  const range = filters.filterByDateRange(
    data,
    'date',
    '2026-03-08',
    '2026-03-08',
    'America/New_York',
  );
  expect(range).toEqual([...data.slice(0, 3), data[4], data[5]]);
});

test('combined filters share inclusive report dates and update every view on reset', () => {
  const { filters, input } = dashboardDateFilters();
  const rawData = [
    { region: 'East', category: 'A', date: '2026-06-30T15:59:59Z' },
    { region: 'East', category: 'A', date: '2026-06-30T16:00:00Z' },
    { region: 'West', category: 'A', date: '2026-06-30' },
    { region: 'East', category: 'B', date: '2026-06-30' },
  ];
  const dashboard = {
    rawData,
    filteredData: [],
    timeZone: 'Asia/Shanghai',
    renderKPIs: jest.fn(),
    updateCharts: jest.fn(),
    renderTable: jest.fn(),
  };
  input['filter-region'] = 'East';
  input['filter-category'] = 'A';
  input['filter-date-end'] = '2026-06-30';
  filters.applyFilters.call(dashboard);
  expect(dashboard.filteredData).toEqual([rawData[0]]);
  input['filter-region'] = input['filter-category'] = 'all';
  input['filter-date-end'] = '';
  filters.applyFilters.call(dashboard);
  expect(dashboard.filteredData).toEqual(rawData);
  for (const render of [dashboard.renderKPIs, dashboard.updateCharts, dashboard.renderTable])
    expect(render).toHaveBeenCalledTimes(2);
});

test('filtering clears obsolete comparisons and every series with no remaining data', () => {
  const scripts = read('references/dashboard-charts.md')
    .split('```javascript\n')
    .slice(1)
    .map((block) => block.split('```')[0])
    .join('\n');
  const change = { textContent: '', className: '' };
  const document = { getElementById: (id: string) => (id === 'sales-change' ? change : {}) };
  const chart = {
    data: { labels: ['Q1'], datasets: [{ data: [4] }, { data: [7] }] },
    update: jest.fn(),
  };
  runInNewContext(`${scripts}\nrenderKPI('sales', 11, 10);`, { document });
  expect(change.textContent).toBe('+10.0% vs prior period');
  runInNewContext(`${scripts}\nrenderKPI('sales', 0, 0); updateChart(chart, [], []);`, {
    document,
    chart,
  });
  expect(change).toEqual({ textContent: '', className: 'kpi-change' });
  expect(chart.data).toEqual({ labels: [], datasets: [{ data: [] }, { data: [] }] });
  expect(chart.update).toHaveBeenCalledWith('none');
});

test('the data explorer highlights SQL without interpreting input as HTML', () => {
  const sql = "SELECT * FROM users WHERE name = '<img src=x>'";
  const script = read('templates/data-explorer.md').split('```javascript\n')[1].split('```')[0];
  const preview = { replaceChildren: jest.fn(), append: jest.fn() };
  const document = { getElementById: () => preview, createElement: () => ({}) };
  runInNewContext(`${script}\nrenderPreview();`, { document, sql });
  const parts = preview.append.mock.calls.map(([part]) => part);
  expect(parts).toContainEqual({ className: 'str', textContent: "'<img src=x>'" });
  expect(parts.map((part) => part.textContent ?? part).join('')).toBe(sql);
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
