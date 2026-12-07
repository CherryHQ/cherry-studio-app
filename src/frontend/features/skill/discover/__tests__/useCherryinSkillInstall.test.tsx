import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { CherryinSkillLibraryDetail } from '@/shared/contracts/skillMarketplace';
import { SkillsError, type SkillInspection } from '@/shared/contracts/skills';
import { cherryinSkillLocator, cherryinSkillUrl } from '@/shared/utils/cherryinSkills';

import { useCherryinSkillInstall } from '../useCherryinSkillInstall';

const mockToastShow = jest.fn();
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockResolve = jest.fn();
const mockInspect = jest.fn();
const mockInstall = jest.fn();

jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToastShow } }),
}));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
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
    mobileSupport: 'supported',
    downloads: 1,
    sourceUrl: null,
    installed: [],
    ...overrides,
  };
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
      author: null,
      version: null,
      tags: [],
      installedSkillId: null,
      source: {
        registry: 'cherryin',
        locator: cherryinSkillLocator('demo-skill', entryPath),
        revision: candidateId,
        url: cherryinSkillUrl('demo-skill', entryPath),
      },
    },
    issues: [],
    limitations: null,
    package: hasPackage
      ? {
          name: candidateId,
          description: 'Desc',
          author: null,
          version: null,
          license: null,
          compatibility: null,
          tags: [],
          invocation: { modelInvocable: true, userInvocable: true },
          manifest: [],
          contentHash: candidateId,
          instructions: 'Demo instructions.',
        }
      : null,
  };
}

describe('useCherryinSkillInstall', () => {
  let renderer: ReactTestRenderer;
  let queryClient: QueryClient;
  let state: ReturnType<typeof useCherryinSkillInstall>;
  const queryKey = ['skills', 'cherryin-detail', 'demo-skill'] as const;

  function renderHook(detail: CherryinSkillLibraryDetail = makeDetail()) {
    queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    queryClient.setQueryData(queryKey, detail);
    function Probe() {
      const query = useQuery<CherryinSkillLibraryDetail>({
        queryKey,
        queryFn: async () => detail,
        enabled: false,
      });
      state = useCherryinSkillInstall({
        id: 'demo-skill',
        queryKey,
        detail: query.data,
      });
      return null;
    }
    act(() => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    act(() => state.activate());
  }

  async function tap() {
    await act(async () => {
      await state.act();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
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
    queryClient.clear();
  });

  test('reports a resolve failure and downloads again on the second tap', async () => {
    const checked = makeInspection('valid');
    mockResolve
      .mockRejectedValueOnce(new SkillsError('package-invalid', 'Archive has no SKILL.md'))
      .mockResolvedValueOnce([checked.candidate]);
    mockInspect.mockResolvedValueOnce(checked);
    mockInstall.mockResolvedValueOnce({
      id: 'skill-1',
      name: checked.candidate.name,
      sourceUrl: checked.candidate.source.url,
    });
    renderHook();

    await tap();

    expect(state.operationError).toBe('package-invalid');
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'skills.error.package-invalid',
      variant: 'danger',
    });
    expect(state.inspections).toBeNull();

    await tap();

    expect(mockResolve).toHaveBeenNthCalledWith(
      2,
      cherryinSkillUrl('demo-skill'),
      expect.anything(),
    );
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/skills/[skillId]',
      params: { skillId: 'skill-1' },
    });
  });

  test('shows a danger toast and resets inspections when prepare() throws candidate-expired during inspect', async () => {
    const inspected = makeInspection('cand-1');
    mockResolve.mockResolvedValueOnce([inspected.candidate]);
    mockInspect.mockRejectedValueOnce(new SkillsError('candidate-expired', 'Expired'));
    renderHook();

    await tap();

    expect(state.operationError).toBe('candidate-expired');
    expect(state.inspections).toBeNull();
    expect(state.selected.size).toBe(0);
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'skills.error.candidate-expired',
      variant: 'danger',
    });
  });

  test.each([
    [new Error('disk write failed'), 'operation-failed'],
    [new SkillsError('storage-unavailable', 'Disk full'), 'storage-unavailable'],
    [new SkillsError('name-conflict', 'Another source owns the name'), 'name-conflict'],
  ])('surfaces %s accurately in the single Skill footer', async (error, code) => {
    const inspected = makeInspection('cand-1');
    mockResolve.mockResolvedValueOnce([inspected.candidate]);
    mockInspect.mockResolvedValueOnce(inspected);
    mockInstall.mockRejectedValueOnce(error);
    renderHook();

    await tap();

    expect(state.operationError).toBe(code);
    expect(mockToastShow).toHaveBeenCalledWith({
      label: `skills.error.${code}`,
      variant: 'danger',
    });
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test('resets an expired inspection and installs from a fresh candidate on retry', async () => {
    const expired = makeInspection('expired');
    const fresh = makeInspection('fresh');
    mockResolve.mockResolvedValueOnce([expired.candidate]).mockResolvedValueOnce([fresh.candidate]);
    mockInspect.mockResolvedValueOnce(expired).mockResolvedValueOnce(fresh);
    mockInstall.mockRejectedValueOnce(new SkillsError('candidate-expired', 'Expired'));
    mockInstall.mockResolvedValueOnce({
      id: 'skill-1',
      name: fresh.candidate.name,
      sourceUrl: fresh.candidate.source.url,
    });
    renderHook();

    await tap();

    expect(state.operationError).toBe('candidate-expired');
    expect(state.inspections).toBeNull();
    expect(state.selected.size).toBe(0);
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'skills.error.candidate-expired',
      variant: 'danger',
    });

    await tap();

    expect(mockResolve).toHaveBeenNthCalledWith(
      2,
      cherryinSkillUrl('demo-skill'),
      expect.anything(),
    );
    expect(mockInstall).toHaveBeenNthCalledWith(2, { candidateId: 'fresh' }, expect.anything());
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/skills/[skillId]',
      params: { skillId: 'skill-1' },
    });
  });

  test('a second tap checks a new download after package validation fails', async () => {
    const inspected = makeInspection('cand-1');
    const broken = makeInspection('broken', { hasPackage: false });
    broken.issues = [{ code: 'frontmatter-missing', subject: null }];
    mockResolve
      .mockResolvedValueOnce([broken.candidate])
      .mockResolvedValueOnce([inspected.candidate]);
    mockInspect.mockResolvedValueOnce(broken).mockResolvedValueOnce(inspected);
    mockInstall.mockResolvedValueOnce({
      id: 'skill-1',
      name: 'cand-1',
      sourceUrl: cherryinSkillUrl('demo-skill', 'SKILL.md'),
    });
    renderHook();

    await tap();

    expect(state.inspections?.[0]?.issues).toEqual(broken.issues);
    expect(state.canRecheck).toBe(true);
    expect(state.operationError).toBe('package-invalid');
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: 'skills.error.package-invalid',
      variant: 'danger',
    });

    await tap();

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

  test('opens a same-source Skill confirmed by inspection before trying to install', async () => {
    const inspected = makeInspection('cand-1');
    inspected.candidate.installedSkillId = 'skill-1';
    mockResolve.mockResolvedValueOnce([inspected.candidate]);
    mockInspect.mockResolvedValueOnce(inspected);
    renderHook();

    await tap();

    expect(mockInstall).not.toHaveBeenCalled();
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/skills/[skillId]',
      params: { skillId: 'skill-1' },
    });
  });

  test('projects partial collection success into the detail cache and retries only the failed member', async () => {
    const itemA = makeInspection('cand-a', { entryPath: 'a/SKILL.md' });
    const itemB = makeInspection('cand-b', { entryPath: 'b/SKILL.md' });
    mockResolve.mockResolvedValueOnce([itemA.candidate, itemB.candidate]);
    mockInspect.mockResolvedValueOnce(itemA).mockResolvedValueOnce(itemB);
    mockInstall
      .mockResolvedValueOnce({
        id: 'skill-a',
        name: 'cand-a',
        sourceUrl: cherryinSkillUrl('demo-skill', 'a/SKILL.md'),
      })
      .mockRejectedValueOnce(new SkillsError('storage-unavailable', 'Disk full'))
      .mockRejectedValueOnce(new SkillsError('storage-unavailable', 'Disk still full'))
      .mockResolvedValueOnce({
        id: 'skill-b',
        name: 'cand-b',
        sourceUrl: cherryinSkillUrl('demo-skill', 'b/SKILL.md'),
      });
    renderHook(makeDetail({ tags: ['collection'] }));

    await tap();
    expect(state.inspections).toHaveLength(2);

    act(() => {
      state.toggleSelected('cand-a');
      state.toggleSelected('cand-b');
    });
    let staleReadSignal: AbortSignal | undefined;
    void queryClient
      .fetchQuery({
        queryKey,
        queryFn: ({ signal }) => {
          staleReadSignal = signal;
          return new Promise<never>(() => {});
        },
      })
      .catch(() => undefined);

    await tap();

    expect(staleReadSignal?.aborted).toBe(true);
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: 'skills.marketplace.installResult:{"installed":1,"failed":1}',
      variant: 'danger',
    });

    expect(queryClient.getQueryData<CherryinSkillLibraryDetail>(queryKey)?.installed).toEqual([
      { skillId: 'skill-a', name: 'cand-a', entryPath: 'a/SKILL.md' },
    ]);
    expect(state.installedIdFor(itemA)).toBe('skill-a');
    expect(state.selected).toEqual(new Set(['cand-b']));
    expect(state.selectedCount).toBe(1);

    await tap();

    expect(state.failures).toEqual({ 'cand-b': 'storage-unavailable' });
    expect(state.operationError).toBeNull();
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: 'skills.error.storage-unavailable',
      variant: 'danger',
    });

    await tap();

    expect(mockInstall.mock.calls.map(([input]) => input.candidateId)).toEqual([
      'cand-a',
      'cand-b',
      'cand-b',
      'cand-b',
    ]);
    expect(state.installedIdFor(itemB)).toBe('skill-b');
    expect(state.selectedCount).toBe(0);
    expect(state.failures).toEqual({});
  });
});
