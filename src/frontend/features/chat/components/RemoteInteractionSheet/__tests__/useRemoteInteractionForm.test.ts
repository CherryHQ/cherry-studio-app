import { createInstance } from 'i18next';
import { createElement, useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import english from '@/frontend/i18n/locales/en-us.json';
import type {
  InteractionAction,
  InteractionField,
  InteractionForm,
} from '@/shared/contracts/interaction';

import { remoteInteractionActionLabel } from '../remoteInteractionActionLabel';
import { useRemoteInteractionForm } from '../useRemoteInteractionForm';

const submit: InteractionAction = {
  id: 'confirm',
  label: 'Confirm',
  tone: 'primary',
  submitMode: 'validate-required',
};
const deny: InteractionAction = {
  id: 'deny',
  label: 'Deny',
  tone: 'destructive',
  submitMode: 'always',
};

let renderer: ReactTestRenderer;
function render(fields: InteractionField[], overrides: Partial<InteractionForm> = {}) {
  const form: InteractionForm = {
    version: 1,
    formType: 'test',
    title: 'Review',
    actions: [submit, deny],
    fields,
    ...overrides,
  };
  let state: ReturnType<typeof useRemoteInteractionForm>;
  function Harness() {
    const value = useRemoteInteractionForm(form);
    useEffect(() => {
      state = value;
    }, [value]);
    return null;
  }
  act(() => {
    renderer = create(createElement(Harness));
  });
  return {
    get state() {
      return state!;
    },
    submit(action = submit) {
      let result: ReturnType<typeof state.submission>;
      act(() => {
        result = state.submission(action);
      });
      return result;
    },
  };
}

afterEach(() => act(() => renderer?.unmount()));
const options = [
  { label: 'A', value: 'a' },
  { label: 'B', value: 'b' },
];
const single = { id: 'single', label: 'Single', kind: 'select', multiple: false, options } as const;
const multiple = { ...single, id: 'multiple', label: 'Multiple', multiple: true } as const;

it('submits displayed defaults and excludes keys outside the Desktop form', () => {
  const test = render([
    { id: 'name', label: 'Name', kind: 'text', defaultValue: 'Default name' },
    { id: 'size', label: 'Size', kind: 'number', defaultValue: 0 },
    { id: 'count', label: 'Count', kind: 'integer', defaultValue: 2 },
    { id: 'enabled', label: 'Enabled', kind: 'boolean', defaultValue: false },
    { ...single, defaultValue: 'a' },
    { ...multiple, defaultValue: ['a', 'b'] },
  ]);
  expect(test.state.drafts.get('size')).toBe('0');
  act(() => test.state.setValue('unknown', 'not a Desktop field'));
  expect(test.submit()).toEqual({
    kind: 'submit',
    actionId: 'confirm',
    values: {
      name: 'Default name',
      size: 0,
      count: 2,
      enabled: false,
      single: 'a',
      multiple: ['a', 'b'],
    },
  });
});

it('retains step values, opens invalid collapsed fields, and returns to the step with the missing value', () => {
  const test = render(
    [
      { id: 'reason', label: 'Reason', kind: 'text', collapsible: true, required: true },
      { id: 'count', label: 'Count', kind: 'integer' },
    ],
    {
      presentation: 'stepper',
      steps: [
        { id: 'first', fieldIds: ['reason'] },
        { id: 'second', fieldIds: ['count'] },
      ],
    },
  );
  expect(test.state.visibleFields.map(({ id }) => id)).toEqual(['reason']);
  expect(test.state.expanded.has('reason')).toBe(false);
  act(() => test.state.navigate(1));
  act(() => test.state.setValue('count', '3'));
  expect(test.state.step?.id).toBe('second');
  expect(test.submit()).toBeUndefined();
  expect(test.state.stepIndex).toBe(0);
  expect(test.state.errors.get('reason')).toBe('required');
  expect(test.state.expanded.has('reason')).toBe(true);
  act(() => test.state.setValue('reason', 'Reviewed'));
  act(() => test.state.toggle('reason'));
  expect(test.state.expanded.has('reason')).toBe(false);
  expect(test.submit()?.values).toEqual({ reason: 'Reviewed', count: 3 });
});

it('serializes note, fallback, and standalone custom answers with explicit selection arrays', () => {
  const note = { ...multiple, customText: { mode: 'note' as const }, minItems: 2 };
  const fallback = {
    ...single,
    customText: { mode: 'fallback' as const },
    defaultValue: 'b',
    required: true,
  };
  const test = render([note, fallback]);
  act(() => {
    test.state.select(note, 'a');
    test.state.select(note, 'b');
    test.state.setCustomText(note, 'Additional context');
    test.state.setCustomText(fallback, 'Different choice');
  });
  expect(test.submit()?.values).toEqual({
    multiple: { selected: ['a', 'b'], text: 'Additional context' },
    single: { selected: [], text: 'Different choice' },
  });
  act(() => {
    test.state.select(note, 'a');
    test.state.select(note, 'b');
    test.state.select(fallback, 'a');
  });
  expect(test.submit()?.values).toEqual({
    multiple: { selected: [], text: 'Additional context' },
    single: { selected: ['a'] },
  });
});

it('validates field constraints on confirmation and submits a denial with only valid populated values', () => {
  const selection = { ...multiple, minItems: 1, maxItems: 1 };
  const test = render([
    { id: 'required', label: 'Required', kind: 'boolean', required: true },
    { id: 'reason', label: 'Reason', kind: 'text', collapsible: true, maxLength: 20 },
    { id: 'pattern', label: 'Pattern', kind: 'text', minLength: 2, maxLength: 4, pattern: '^A+$' },
    { id: 'number', label: 'Number', kind: 'number', minimum: -2, maximum: 2 },
    { id: 'integer', label: 'Integer', kind: 'integer', minimum: 1, maximum: 4 },
    selection,
  ]);
  act(() => {
    test.state.setValue('reason', 'Wrong directory');
    test.state.setValue('pattern', 'AAAAB');
    test.state.setValue('number', '-3');
    test.state.setValue('integer', '2.5');
    test.state.select(selection, 'a');
    test.state.select(selection, 'b');
  });
  expect(test.submit()).toBeUndefined();
  expect(Object.fromEntries(test.state.errors)).toEqual({
    required: 'required',
    pattern: 'invalid',
    number: 'invalid',
    integer: 'invalid',
    multiple: 'invalid',
  });
  expect(test.submit(deny)).toEqual({
    kind: 'submit',
    actionId: 'deny',
    values: { reason: 'Wrong directory' },
  });
  expect(test.state.errors.size).toBe(0);
  act(() => {
    test.state.setValue('required', false);
    test.state.setValue('pattern', 'AAA');
    test.state.setValue('number', '-1.5');
    test.state.setValue('integer', '2');
    test.state.select(selection, 'b');
  });
  expect(test.submit()?.values).toEqual({
    required: false,
    reason: 'Wrong directory',
    pattern: 'AAA',
    number: -1.5,
    integer: 2,
    multiple: ['a'],
  });
});

it.each([
  ['email', 'name@', 'name@example.com'],
  ['uri', '/relative', 'https://example.com/path'],
  ['date', '2026-02-29', '2028-02-29'],
  ['date-time', '2026-01-02T03:04:05', '2026-01-02T03:04:05+08:00'],
] as const)('validates the %s format', (format, invalid, valid) => {
  const test = render([{ id: 'field', label: 'Field', kind: 'text', format }]);
  act(() => test.state.setValue('field', invalid));
  expect(test.submit()).toBeUndefined();
  expect(test.submit(deny)).toEqual({ kind: 'submit', actionId: 'deny' });
  act(() => test.state.setValue('field', valid));
  expect(test.submit()?.values).toEqual({ field: valid });
});

it('interpolates Desktop action parameters and falls back to the Desktop label when necessary', async () => {
  const i18n = createInstance();
  await i18n.init({
    lng: 'en-US',
    fallbackLng: false,
    keySeparator: false,
    resources: { 'en-US': { translation: english } },
    interpolation: { escapeValue: false },
  });
  expect(
    remoteInteractionActionLabel(
      { ...submit, labelKey: 'allow_always_target', labelParams: { target: 'Workspace' } },
      i18n.t,
    ),
  ).toBe('Always allow Workspace');
  expect(
    remoteInteractionActionLabel(
      { ...deny, labelKey: 'deny_always_host', labelParams: { host: 'example.org' } },
      i18n.t,
    ),
  ).toBe('Always deny example.org');
  expect(remoteInteractionActionLabel({ ...submit, labelKey: 'allow_always_target' }, i18n.t)).toBe(
    'Confirm',
  );
  expect(remoteInteractionActionLabel(submit, i18n.t)).toBe('Confirm');
  await i18n.changeLanguage('zz');
  expect(
    remoteInteractionActionLabel({ ...deny, labelKey: 'deny', label: 'Do not continue' }, i18n.t),
  ).toBe('Do not continue');
});
