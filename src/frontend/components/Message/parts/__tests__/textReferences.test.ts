import { remapEditedTextReferences } from '@/shared/contracts/agent';

import { splitTextReferences } from '../textReferences';

const SKILL_ID = '00000000-0000-4000-8000-000000000001';
const plugin = { type: 'plugin', pluginId: 'feishu', label: '飞书', offset: 5 };
const selection = {
  type: 'skill',
  skillId: SKILL_ID,
  name: 'grill-me',
  contentHash: 'directory-sha256:9182bf6a50b9',
  origin: 'explicit',
};

describe('message inline references', () => {
  test('decorates each quote at its own recorded range and leaves a repeated ordinary excerpt alone', () => {
    const text = '“First” reading “Second” swimming “First”';
    const quotes = [
      {
        id: 'one',
        sourceMessageId: '00000000-0000-7000-8000-000000000001',
        text: 'Full first snapshot',
        reference: { label: '“First”', offset: 0 },
      },
      {
        id: 'two',
        sourceMessageId: '00000000-0000-7000-8000-000000000002',
        text: 'Full second snapshot',
        reference: { label: '“Second”', offset: text.indexOf('“Second”') },
      },
    ];
    expect(splitTextReferences(text, [], quotes)).toEqual([
      { text: '“First”', reference: { type: 'quote', quote: quotes[0], ...quotes[0].reference } },
      { text: ' reading ' },
      { text: '“Second”', reference: { type: 'quote', quote: quotes[1], ...quotes[1].reference } },
      { text: ' swimming “First”' },
    ]);
  });
  test('preserves arbitrary prose and only decorates the recorded plugin occurrence', () => {
    expect(splitTextReferences('📄 用 飞书，**飞书**', [plugin])).toEqual([
      { text: '📄 用 ' },
      { text: '飞书', reference: plugin },
      { text: '，**飞书**' },
    ]);
  });

  test('decorates an Office selection chip with its label instead of the selection JSON', () => {
    const chip = {
      type: 'selection',
      selection: {
        file_entry_id: '00000000-0000-7000-8000-000000000001',
        anchor: { format: 'xlsx', sheet: '假设', range: 'B4' },
        excerpt: '0.12',
      },
      label: 'a.xlsx · 假设!B4',
      offset: 0,
    };
    expect(splitTextReferences('a.xlsx · 假设!B4 调到 15%', [chip])).toEqual([
      { text: 'a.xlsx · 假设!B4', reference: chip },
      { text: ' 调到 15%' },
    ]);
  });

  test('decorates only the recorded SSH label and leaves plain-text history unchanged', () => {
    const reference = { type: 'ssh', label: 'SSH · guoxu', offset: 3 };
    const text = '📄 SSH · guoxu 这台机器有什么 SSH · guoxu';
    expect(splitTextReferences(text, [reference])).toEqual([
      { text: '📄 ' },
      { text: reference.label, reference },
      { text: ' 这台机器有什么 SSH · guoxu' },
    ]);
    expect(splitTextReferences(text)).toEqual([{ text }]);
    expect(
      splitTextReferences(text, [
        { ...reference, offset: 100 },
        { ...reference, label: 'SSH · renamed' },
        { ...reference, id: 'connection-identity' },
      ]),
    ).toEqual([{ text }]);
  });

  test('ignores foreign, overlapping, out-of-range, and stale metadata', () => {
    expect(
      splitTextReferences('📄 用 飞书', [
        { type: 'citation' },
        { ...plugin, offset: 99 },
        { ...plugin, label: 'Feishu' },
        plugin,
        plugin,
      ]),
    ).toEqual([{ text: '📄 用 ' }, { text: '飞书', reference: plugin }]);
    expect(splitTextReferences('飞书')).toEqual([{ text: '飞书' }]);
  });

  test('merges Skill and plugin ranges without decorating an ordinary repeated name', () => {
    const skill = { type: 'skill', skillId: SKILL_ID, label: 'grill-me', offset: 17 };
    const pluginReference = { ...plugin, offset: 14 };
    const action = {
      type: 'skill-action',
      action: 'find-and-install',
      label: '找技能',
      offset: 26,
    };
    expect(
      splitTextReferences('grill-me 📄 用 飞书 grill-me 找技能', [
        action,
        pluginReference,
        skill,
        selection,
      ]),
    ).toEqual([
      { text: 'grill-me 📄 用 ' },
      { text: '飞书', reference: pluginReference },
      { text: ' ' },
      { text: 'grill-me', reference: skill },
      { text: ' ' },
      { text: '找技能', reference: action },
    ]);
  });

  test('recovers the screenshot message from an older selection receipt', () => {
    expect(splitTextReferences('grill-me ask me some things about launch', [selection])).toEqual([
      {
        text: 'grill-me',
        reference: { type: 'skill', skillId: SKILL_ID, label: 'grill-me', offset: 0 },
      },
      { text: ' ask me some things about launch' },
    ]);
    expect(splitTextReferences('grill-me-extra and grill-me', [selection])).toEqual([
      { text: 'grill-me-extra and ' },
      {
        text: 'grill-me',
        reference: { type: 'skill', skillId: SKILL_ID, label: 'grill-me', offset: 19 },
      },
    ]);
  });

  test('remaps all registered text reference fields and drops removed mentions', () => {
    const skillRef = { type: 'skill' as const, skillId: SKILL_ID, label: 'grill-me', offset: 0 };
    const pluginRef = { type: 'plugin' as const, pluginId: 'feishu', label: '飞书', offset: 9 };
    const selectionRef = {
      type: 'selection' as const,
      selection: {
        file_entry_id: '00000000-0000-7000-8000-000000000001',
        anchor: { format: 'xlsx' as const, sheet: 'S1', range: 'A1' },
        excerpt: '1',
      },
      label: 'a.xlsx · S1!A1',
      offset: 12,
    };
    const sshRef = { type: 'ssh' as const, label: 'SSH · dev', offset: 27 };
    const nextText = '先看 飞书 和 SSH · dev 再看 a.xlsx · S1!A1';

    expect(
      remapEditedTextReferences(
        [
          {
            skillReferences: [skillRef],
            pluginReferences: [pluginRef],
            selectionReferences: [selectionRef],
            sshReferences: [sshRef],
          },
        ],
        nextText,
      ),
    ).toEqual({
      pluginReferences: [{ ...pluginRef, offset: nextText.indexOf(pluginRef.label) }],
      selectionReferences: [{ ...selectionRef, offset: nextText.indexOf(selectionRef.label) }],
      sshReferences: [{ ...sshRef, offset: nextText.indexOf(sshRef.label) }],
      quotes: [],
    });
  });

  test('preserves a longer quote when a shorter mention matches inside it', () => {
    const pluginRef = { type: 'plugin' as const, pluginId: 'feishu', label: '飞书', offset: 0 };
    const quote = {
      id: 'q1',
      sourceMessageId: '00000000-0000-7000-8000-000000000001',
      text: '飞书使用说明全文',
      reference: { label: '“飞书使用说明”', offset: 3 },
    };
    const nextText = '“飞书使用说明” 飞书';

    expect(
      remapEditedTextReferences([{ pluginReferences: [pluginRef], quotes: [quote] }], nextText),
    ).toEqual({
      pluginReferences: [{ ...pluginRef, offset: nextText.lastIndexOf('飞书') }],
      quotes: [{ ...quote, reference: { label: '“飞书使用说明”', offset: 0 } }],
    });
  });

  test('preserves untouched original positions when a longer label appears earlier in edited text', () => {
    const pluginRef = { type: 'plugin' as const, pluginId: 'notion', label: 'Notion', offset: 0 };
    const skillRef = { type: 'skill' as const, skillId: 'on-call', label: 'on-call', offset: 14 };
    const nextText = 'Notion-call / on-call';

    expect(
      remapEditedTextReferences(
        [{ pluginReferences: [pluginRef], skillReferences: [skillRef] }],
        nextText,
      ),
    ).toEqual({
      pluginReferences: [{ ...pluginRef, offset: 0 }],
      skillReferences: [{ ...skillRef, offset: 14 }],
      quotes: [],
    });
  });

  test('picks closest non-overlapping positions after prepending text', () => {
    const pluginRef = { type: 'plugin' as const, pluginId: 'notion', label: 'Notion', offset: 0 };
    const skillRef = { type: 'skill' as const, skillId: 'on-call', label: 'on-call', offset: 14 };
    const nextText = 'Hi Notion-call / on-call';

    expect(
      remapEditedTextReferences(
        [{ pluginReferences: [pluginRef], skillReferences: [skillRef] }],
        nextText,
      ),
    ).toEqual({
      pluginReferences: [{ ...pluginRef, offset: 3 }],
      skillReferences: [{ ...skillRef, offset: 17 }],
      quotes: [],
    });
  });

  test('still prefers a longer quote when a shorter mention is prefixed and moved after it', () => {
    const pluginRef = { type: 'plugin' as const, pluginId: 'feishu', label: '飞书', offset: 1 };
    const quote = {
      id: 'q1',
      sourceMessageId: '00000000-0000-7000-8000-000000000001',
      text: '飞书使用说明全文',
      reference: { label: '“飞书使用说明”', offset: 4 },
    };
    const nextText = '“飞书使用说明” 飞书';

    expect(
      remapEditedTextReferences([{ pluginReferences: [pluginRef], quotes: [quote] }], nextText),
    ).toEqual({
      pluginReferences: [{ ...pluginRef, offset: nextText.lastIndexOf('飞书') }],
      quotes: [{ ...quote, reference: { label: '“飞书使用说明”', offset: 0 } }],
    });
  });
});
