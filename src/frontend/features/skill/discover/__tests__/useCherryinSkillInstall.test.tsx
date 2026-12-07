import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { CherryinSkillLibraryDetail } from '@/shared/contracts/skillMarketplace';
import { SkillsError, type SkillInspection } from '@/shared/contracts/skills';

import { useCherryinSkillInstall } from '../useCherryinSkillInstall';

const mockToastShow = jest.fn();
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockCancelQueries = jest.fn(async () => undefined);
const mockSetQueryData = jest.fn();
const mockInvalidateQueries = jest.fn(async () => undefined);
const mockResolve = jest.fn();
const mockInspect = jest.fn();
const mockInstall = jest.fn();

jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToastShow } }),
}));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}));
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    cancelQueries: mockCancelQueries,
    setQueryData: mockSetQueryData,
    invalidateQueries: mockInvalidateQueries,
  }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${JSON.stringify(params)}` : key,
  }),
}));
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({
    resolve: mockResolve,
    inspect: mockInspect,
    install: mockInstall,
  }),
}));
jest.mock('@/shared/utils/yieldToRuntime', () => ({
  yieldToRuntime: jest.fn(async () => undefined),
}));

function makeDetail(
  overrides: Partial<CherryinSkillLibraryDetail> = {},
): CherryinSkillLibraryDetail {
  return {
    id: 'demo-skill',
    name: { en: 'Demo Skill', zh: 'Demo Skill' },
    description: { en: 'Desc', zh: 'Desc' },
    longDescription: { en: 'Long desc', zh: 'Long desc' },
    author: 'tester',
    version: '1.0.0',
    tags: [],
    hasPackage: true,
    packageSize: 1024,
    installed: [],
    ...overrides,
  } as unknown as CherryinSkillLibraryDetail;
}

function makeInspection(
  candidateId: string,
  options: { entryPath?: string; hasPackage?: boolean } = {},
): SkillInspection {
  const { entryPath = 'SKILL.md', hasPackage = true } = options;
  return {
    candidate: {
      candidateId,
      name: candidateId,
      description: 'Desc',
      source: {
        kind: 'cherryin',
        url: `https://skills.cherryin.ai/skills/demo-skill#${entryPath}`,
      },
    },
    issues: [],
    limitations: null,
    package: hasPackage
      ? {
          name: candidateId,
          description: 'Desc',
          files: [],
        }
      : null,
  } as unknown as SkillInspection;
}

describe('useCherryinSkillInstall', () => {
  let renderer: ReactTestRenderer;
  let state: ReturnType<typeof useCherryinSkillInstall>;
  const queryKey = ['skills', 'cherryin-detail', 'demo-skill'] as const;

  function renderHook(detail: CherryinSkillLibraryDetail = makeDetail()) {
    function Probe() {
      state = useCherryinSkillInstall({
        id: 'demo-skill',
        queryKey,
        detail,
        autoActivate: true,
      });
      return null;
    }
    act(() => {
      renderer = create(<Probe />);
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockResolve.mockReset();
    mockInspect.mockReset();
    mockInstall.mockReset();
  });

  afterEach(() => {
    act(() => {
      renderer.unmount();
    });
  });

  test('shows a danger toast and footer operationError when prepare() throws during resolve', async () => {
    mockResolve.mockRejectedValueOnce(new SkillsError('package-too-large', 'Archive too large'));
    renderHook();

    await act(async () => {
      await state.act();
    });

    expect(state.operationError).toBe('skills.error.package-too-large');
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'skills.error.package-too-large',
      variant: 'danger',
    });
    expect(state.inspections).toBeNull();
  });

  test('shows a danger toast and resets inspections when prepare() throws candidate-expired during inspect', async () => {
    const inspected = makeInspection('cand-1');
    mockResolve.mockResolvedValueOnce([inspected.candidate]);
    mockInspect.mockRejectedValueOnce(new SkillsError('candidate-expired', 'Expired'));
    renderHook();

    await act(async () => {
      await state.act();
    });

    expect(state.operationError).toBe('skills.error.candidate-expired');
    expect(state.inspections).toBeNull();
    expect(state.selected.size).toBe(0);
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'skills.error.candidate-expired',
      variant: 'danger',
    });
  });

  test('falls back to source-unreachable toast and footer error for non-SkillsError failures', async () => {
    mockResolve.mockRejectedValueOnce(new Error('network down'));
    renderHook();

    await act(async () => {
      await state.act();
    });

    expect(state.operationError).toBe('skills.error.source-unreachable');
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'skills.error.source-unreachable',
      variant: 'danger',
    });
  });

  test('shows a danger toast, sets operationError, and resets inspections when install() hits candidate-expired', async () => {
    const inspected = makeInspection('cand-1');
    mockResolve.mockResolvedValueOnce([inspected.candidate]);
    mockInspect.mockResolvedValueOnce(inspected);
    mockInstall.mockRejectedValueOnce(new SkillsError('candidate-expired', 'Expired'));
    renderHook();

    await act(async () => {
      await state.act();
    });

    expect(state.operationError).toBe('skills.error.candidate-expired');
    expect(state.inspections).toBeNull();
    expect(state.selected.size).toBe(0);
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'skills.error.candidate-expired',
      variant: 'danger',
    });
  });

  test('does not cache an empty inspection list so a second tap retries resolving', async () => {
    const inspected = makeInspection('cand-1');
    mockResolve.mockResolvedValueOnce([]).mockResolvedValueOnce([inspected.candidate]);
    mockInspect.mockResolvedValueOnce(inspected);
    mockInstall.mockResolvedValueOnce({
      id: 'skill-1',
      name: 'cand-1',
      sourceUrl: 'https://skills.cherryin.ai/skills/demo-skill#SKILL.md',
    });
    renderHook();

    await act(async () => {
      await state.act();
    });

    expect(state.inspections).toBeNull();
    expect(state.operationError).toBe('skills.marketplace.noInstallablePackage');
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: 'skills.marketplace.noInstallablePackage',
      variant: 'danger',
    });

    await act(async () => {
      await state.act();
    });

    expect(mockResolve).toHaveBeenCalledTimes(2);
    expect(mockInstall).toHaveBeenCalledTimes(1);
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: 'skills.toast.installed',
      variant: 'success',
    });
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/skills/[skillId]',
      params: { skillId: 'skill-1' },
    });
  });

  test('surfaces the concrete failure reason instead of generic 0/1 count when a single skill install fails', async () => {
    const inspected = makeInspection('cand-1');
    mockResolve.mockResolvedValueOnce([inspected.candidate]);
    mockInspect.mockResolvedValueOnce(inspected);
    mockInstall.mockRejectedValueOnce(new SkillsError('already-installed', 'Already exists'));
    renderHook();

    await act(async () => {
      await state.act();
    });

    expect(state.operationError).toBe('skills.error.already-installed');
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'skills.error.already-installed',
      variant: 'danger',
    });
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test('keeps aggregate installResult toast for multi-item collection installs', async () => {
    const itemA = makeInspection('cand-a', { entryPath: 'a/SKILL.md' });
    const itemB = makeInspection('cand-b', { entryPath: 'b/SKILL.md' });
    mockResolve.mockResolvedValueOnce([itemA.candidate, itemB.candidate]);
    mockInspect.mockResolvedValueOnce(itemA).mockResolvedValueOnce(itemB);
    mockInstall
      .mockResolvedValueOnce({
        id: 'skill-a',
        name: 'cand-a',
        sourceUrl: 'https://skills.cherryin.ai/skills/demo-skill#a/SKILL.md',
      })
      .mockRejectedValueOnce(new SkillsError('package-invalid', 'Broken'));
    renderHook(makeDetail({ tags: ['collection'] }));

    // First tap reveals collection
    await act(async () => {
      await state.act();
    });
    expect(state.inspections).toHaveLength(2);

    // Select both and install
    act(() => {
      state.toggleSelected('cand-a');
      state.toggleSelected('cand-b');
    });
    await act(async () => {
      await state.act();
    });

    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: 'skills.marketplace.installResult:{"installed":1,"failed":1}',
      variant: 'danger',
    });
  });
});
