import {
  formatMessageDetailValue,
  MAX_MESSAGE_DETAIL_LENGTH,
} from '@/frontend/components/MessageDetail/MessageDetail';

import { workspaceIndentForDepth } from '../FileWorkspaceSheet';
import { shouldStackReviewFooter } from '../UserQuestionSheet/UserQuestionSheet';

jest.mock('@cherrystudio/ui/components', () => {
  const { formatMessagePartValue, hasMessagePartValue } = jest.requireActual(
    '../../../../../../packages/ui/src/components/message-part/utils/message-part-value',
  );
  return {
    BottomSheet: () => null,
    Button: Object.assign(() => null, { Label: () => null }),
    CodeBlock: () => null,
    ContentState: { Empty: () => null, Error: () => null, Loading: () => null },
    Input: () => null,
    MessagePart: { Section: () => null, TextBody: () => null },
    SelectionIndicator: () => null,
    formatMessagePartValue,
    hasMessagePartValue,
    useToast: () => ({ toast: { show: jest.fn() } }),
  };
});
jest.mock('@cherrystudio/ui/utils', () => ({
  normalizeFontSizeStep: (step: number) => step,
}));
jest.mock('@legendapp/list/react-native', () => ({ LegendList: () => null }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('expo-router', () => ({ useIsFocused: () => true }));
jest.mock('react-native-keyboard-controller', () => ({
  KeyboardController: { dismiss: jest.fn() },
}));
jest.mock('uniwind', () => ({ useResolveClassNames: () => ({}) }));
jest.mock('@/frontend/components/Composer', () => ({
  useComposerKeyboardInterruption: () => undefined,
}));
jest.mock('@/frontend/components/FileEntryPreview', () => ({
  FileEntrySkeleton: () => null,
  LoadedFileEntryPreview: () => null,
  fileEntryPreviewKind: () => 'file',
  useOpenFileEntry: () => ({ openFileEntry: jest.fn() }),
}));
jest.mock('@/frontend/components/FileFolderPicker', () => ({
  useCreateFileFolder: () => ({ isCreating: false, requestCreate: jest.fn() }),
}));
jest.mock('@/frontend/components/TextChangePreview', () => ({ TextChangePreview: () => null }));
jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => [0] }));
jest.mock('@/frontend/hooks/agent', () => ({
  useAgentSessionStatus: () => ({ status: undefined }),
}));
jest.mock('@/frontend/hooks/file', () => ({
  useFileEntryPages: () => ({ entries: [] }),
  useFileWorkspace: () => ({ availableFolders: [], select: jest.fn() }),
}));

describe('workspaceIndentForDepth', () => {
  it('indents linearly up to depth 5 and caps deeper levels', () => {
    expect(workspaceIndentForDepth(-2)).toBe(20);
    expect(workspaceIndentForDepth(0)).toBe(20);
    expect(workspaceIndentForDepth(1)).toBe(56);
    expect(workspaceIndentForDepth(5)).toBe(200);
    expect(workspaceIndentForDepth(6)).toBe(200);
    expect(workspaceIndentForDepth(12)).toBe(200);
  });
});

describe('shouldStackReviewFooter', () => {
  it('keeps 1-2 review options inline without a stepper and stacks when crowded', () => {
    expect(shouldStackReviewFooter(1, false)).toBe(false);
    expect(shouldStackReviewFooter(2, false)).toBe(false);
    expect(shouldStackReviewFooter(1, true)).toBe(false);
    expect(shouldStackReviewFooter(2, true)).toBe(true);
    expect(shouldStackReviewFooter(3, false)).toBe(true);
    expect(shouldStackReviewFooter(3, true)).toBe(true);
  });
});

describe('formatMessageDetailValue', () => {
  it('caps oversized detail payloads instead of formatting unbounded strings', () => {
    const huge = 'a'.repeat(MAX_MESSAGE_DETAIL_LENGTH + 1000);
    const result = formatMessageDetailValue(huge);
    expect(result.length).toBeLessThan(huge.length);
    expect(result).toContain(`truncated (${huge.length} chars)`);
  });

  it('preserves short structured values cleanly', () => {
    expect(formatMessageDetailValue({ a: 1 })).toBe('{\n  "a": 1\n}');
  });
});
