import { Section } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { FileOcrCapabilities } from '@/shared/contracts/file';
import type { OcrEngine } from '@/shared/contracts/fileAttachment';
import type { AppLanguage } from '@/shared/utils/languages';

import { OcrToolScreen } from '..';

let mockEngine: OcrEngine = 'local';
let mockLocale: AppLanguage = 'zh-CN';
const mockSetEngine = jest.fn(async (_value: OcrEngine) => {});
const mockGetOcrCapabilities = jest.fn<FileOcrCapabilities, [AppLanguage | undefined]>();

jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({ getOcrCapabilities: mockGetOcrCapabilities }),
  usePreference: () => [mockEngine, mockSetEngine],
}));
jest.mock('@/frontend/i18n', () => ({
  useI18n: () => ({
    locale: mockLocale,
    t: (key: string) => key,
  }),
}));
jest.mock('@/frontend/components/ProviderCredentialsLink', () => ({
  ProviderCredentialsLink: () => null,
}));
jest.mock('../../components/BuiltinToolPage', () => ({
  BuiltinToolPage: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('../../components/DocumentParserSetting', () => ({
  DocumentParserSetting: () => null,
}));
jest.mock('@cherrystudio/ui/components', () => ({
  OptionPickerBottomSheet: () => null,
  Section: Object.assign(({ children }: { children: ReactNode }) => children, {
    Item: () => null,
    SelectItem: () => null,
  }),
  useToast: () => ({ toast: { show: jest.fn() } }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockEngine = 'local';
  mockLocale = 'zh-CN';
});

function renderScreen() {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<OcrToolScreen />);
  });
  return renderer;
}

test('displays Apple Vision structured capability on iOS 26+', () => {
  mockGetOcrCapabilities.mockReturnValue({
    available: true,
    engine: 'apple-vision',
    supportedScripts: ['Hans', 'Hant', 'Jpan', 'Latn'],
    supportedLanguages: ['zh-Hans', 'en-US', 'ja-JP'],
    supportsLanguage: true,
    supportsDocumentStructure: true,
    supportsAutoLanguageDetection: true,
  });
  const renderer = renderScreen();
  try {
    expect(mockGetOcrCapabilities).toHaveBeenCalledWith('zh-CN');
    const item = renderer.root.findByType(Section.Item);
    expect(item.props.description).toBe('plugins.builtinTools.ocr.appleVisionStructured');
  } finally {
    act(() => renderer.unmount());
  }
});

test('displays unsupported-language warning when on-device OCR cannot read the active locale', () => {
  mockLocale = 'ru-RU';
  mockGetOcrCapabilities.mockReturnValue({
    available: true,
    engine: 'mlkit-bundled',
    supportedScripts: ['Latn', 'Hans', 'Hant', 'Jpan'],
    supportedLanguages: ['en', 'zh-Hans', 'zh-Hant', 'ja'],
    supportsLanguage: false,
    supportsDocumentStructure: false,
    supportsAutoLanguageDetection: false,
  });
  const renderer = renderScreen();
  try {
    expect(mockGetOcrCapabilities).toHaveBeenCalledWith('ru-RU');
    const item = renderer.root.findByType(Section.Item);
    expect(item.props.description).toBe('plugins.builtinTools.ocr.localLanguageUnsupported');
  } finally {
    act(() => renderer.unmount());
  }
});

test('hides local device capability row when DeepSeek cloud OCR is selected', () => {
  mockEngine = 'deepseek';
  mockGetOcrCapabilities.mockReturnValue({
    available: true,
    engine: 'mlkit-bundled',
    supportedScripts: ['Latn', 'Hans', 'Hant', 'Jpan'],
    supportedLanguages: ['en', 'zh-Hans', 'zh-Hant', 'ja'],
    supportsLanguage: true,
    supportsDocumentStructure: false,
    supportsAutoLanguageDetection: false,
  });
  const renderer = renderScreen();
  try {
    expect(renderer.root.findAllByType(Section.Item)).toHaveLength(0);
  } finally {
    act(() => renderer.unmount());
  }
});
