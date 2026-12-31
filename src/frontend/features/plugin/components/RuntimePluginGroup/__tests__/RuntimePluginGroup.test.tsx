import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { RuntimeInstallProgress } from '@/shared/contracts/runtimePlugins';

import { RuntimePluginGroup } from '..';

const mockRuntime = {
  availability: jest.fn(),
  selected: jest.fn(),
  readCatalog: jest.fn(),
  preview: jest.fn(),
  install: jest.fn(),
};
const mockConfirm = jest.fn();
jest.mock('@/frontend/data', () => ({ useBackendModule: () => mockRuntime }));
jest.mock('@/frontend/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: { tools: string }) => params?.tools ?? key,
    format: { number: String },
  }),
}));
jest.mock('@/frontend/utils/skillFeedback', () => ({ formatByteSize: () => '10 MB' }));
jest.mock('@cherrystudio/ui/components', () => {
  const { View } = jest.requireActual('react-native');
  const Section = Object.assign((props: object) => <View {...props} />, { Item: View });
  return {
    Section,
    ContentState: { Loading: View, Error: View },
    ProgressBar: View,
    Typography: { Compact: View, Description: View },
    useAlert: () => ({ alert: { confirm: mockConfirm } }),
  };
});

const linux = { id: 'linux', version: 'alpine' };
const node = { id: 'node', version: '24' };
let view: ReactTestRenderer;
async function render() {
  const client = new QueryClient();
  await act(async () => {
    view = create(
      <QueryClientProvider client={client}>
        <RuntimePluginGroup />
      </QueryClientProvider>,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
beforeEach(() => {
  jest.resetAllMocks();
  mockRuntime.availability.mockReturnValue({ status: 'supported', catalogs: ['digest'] });
  mockRuntime.readCatalog.mockResolvedValue([linux, node, { id: 'node', version: '23' }]);
  mockRuntime.selected.mockResolvedValue(null);
  mockRuntime.preview.mockResolvedValue({
    status: 'ready',
    downloadBytes: 10,
    releases: [linux, node],
  });
});
afterEach(() =>
  act(() => {
    view.unmount();
  }),
);

test('clients without a compatible binding show nothing and fetch nothing', async () => {
  mockRuntime.availability.mockReturnValue({ status: 'unavailable' });
  await render();
  expect(view.toJSON()).toBeNull();
  expect(mockRuntime.readCatalog).not.toHaveBeenCalled();
});

test('one row per tool, no source picker, explicit confirmation, and refresh from installed state', async () => {
  await render();
  const row = () => view.root.findByProps({ label: 'Node.js + npm' });
  const labels = view.root
    .findAll((item) => typeof item.type === 'string' && !!item.props.label)
    .map((item) => item.props.label);
  expect(labels).toEqual(['Linux', 'Node.js + npm']);
  expect(row().props.description).toBe('24');
  await act(async () => {
    row().props.onPress();
  });
  expect(mockConfirm.mock.calls[0][0].title).toBe('Linux + Node.js + npm');
  expect(mockRuntime.install).not.toHaveBeenCalled();
  await act(async () => {
    mockConfirm.mock.calls[0][0].onCancel();
  });
  await act(async () => {
    row().props.onPress();
  });
  mockRuntime.selected.mockResolvedValue({ catalog: 'digest', plugins: [linux, node] });
  await act(async () => {
    mockConfirm.mock.calls[1][0].onConfirm();
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(mockRuntime.install).toHaveBeenCalledWith(
    { catalog: 'digest', plugins: [node] },
    expect.anything(),
    expect.any(Function),
  );
  expect(row().props.onPress).toBeUndefined();
  expect(view.root.findByProps({ label: 'Linux' }).props.onPress).toBeUndefined();
});

test('only the active row shows aggregate download and setup progress until cancellation', async () => {
  let report!: (event: RuntimeInstallProgress) => void;
  mockRuntime.install.mockImplementation((_selection, signal: AbortSignal, callback) => {
    report = callback;
    return new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()));
  });
  await render();
  const row = () => view.root.findByProps({ label: 'Node.js + npm' });
  await act(async () => {
    row().props.onPress();
  });
  await act(async () => {
    mockConfirm.mock.calls[0][0].onConfirm();
  });
  await act(async () => {
    report({ status: 'downloading', receivedBytes: 6, totalBytes: 10 });
  });
  expect(row().props.description.props.children[1].props.percent).toBe(60);
  expect(view.root.findByProps({ label: 'Linux' }).props.description).toBe('alpine');
  await act(async () => {
    report({ status: 'preparing' });
  });
  expect(row().props.description.props.label).toBe('plugins.runtime.installing');
  await act(async () => {
    report({ status: 'probing' });
  });
  expect(row().props.description.props.label).toBe('plugins.runtime.checking');
  await act(async () => {
    row().props.onPress();
  });
  await act(async () => {
    report({ status: 'probing' });
  });
  expect(row().props.description).toBe('24');
});

test('the confirmation omits an available Linux base but keeps it in the selection', async () => {
  mockRuntime.selected.mockResolvedValue({ catalog: 'digest', plugins: [linux] });
  await render();
  expect(view.root.findByProps({ label: 'Linux' }).props.onPress).toBeUndefined();
  await act(async () => {
    view.root.findByProps({ label: 'Node.js + npm' }).props.onPress();
  });
  expect(mockConfirm.mock.calls[0][0].title).toBe('Node.js + npm');
  await act(async () => {
    mockConfirm.mock.calls[0][0].onConfirm();
  });
  expect(mockRuntime.install).toHaveBeenCalledWith(
    { catalog: 'digest', plugins: [linux, node] },
    expect.anything(),
    expect.any(Function),
  );
});

test('a pending extension only offers repair for the unapplied tool', async () => {
  mockRuntime.selected.mockResolvedValue({ catalog: 'digest', plugins: [linux, node] });
  mockRuntime.preview.mockResolvedValue({
    status: 'repair',
    downloadBytes: 10,
    releases: [linux, node],
    pendingTools: ['node'],
  });
  await render();
  expect(view.root.findByProps({ label: 'Linux' }).props.onPress).toBeUndefined();
  const row = view.root.findByProps({ label: 'Node.js + npm' });
  expect(row.props.accessibilityLabel).toContain('plugins.runtime.repair');
  await act(async () => {
    row.props.onPress();
  });
  expect(mockConfirm.mock.calls[0][0].title).toBe('Node.js + npm');
  await act(async () => {
    mockConfirm.mock.calls[0][0].onCancel();
  });
});
