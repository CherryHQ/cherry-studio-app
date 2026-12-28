import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { createInstance } from 'i18next';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import en from '@/frontend/i18n/locales/en-us.json';
import type { CherryinSkillLibraryDetail } from '@/shared/contracts/skillMarketplace';
import { SkillsError } from '@/shared/contracts/skills';
import type { SkillCandidate, SkillPackageIssue } from '@/shared/data/types/skill';
import { cherryinSkillLocator, cherryinSkillUrl } from '@/shared/utils/cherryinSkills';

import { useCherryinSkillInstall } from '../useCherryinSkillInstall';

const mockToastShow = jest.fn();
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockResolve = jest.fn();
const mockInspect = jest.fn();
const mockInstall = jest.fn();
const mockI18n = createInstance();

beforeAll(async () => {
  await mockI18n.init({
    lng: 'en-US',
    keySeparator: false,
    interpolation: { escapeValue: false },
    resources: { 'en-US': { translation: en } },
  });
});

jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToastShow } }),
}));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: mockI18n,
    t: mockI18n.t,
  }),
}));
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({
    resolve: mockResolve,
    inspect: mockInspect,
    install: mockInstall,
  }),
}));

function makeDetail(
  overrides: Partial<CherryinSkillLibraryDetail> = {},
): CherryinSkillLibraryDetail {
  return {
    id: 'demo-skill',
    name: { en: 'Demo Skill', zh: 'Demo Skill' },
    description: { en: 'Desc', zh: 'Desc' },
    longDescription: { en: 'Long desc', zh: 'Long desc' },
    domain: 'Other',
    author: 'tester',
    version: '1.0.0',
    tags: [],
    hasPackage: true,
    packageSize: 1024,
    mobileSupport: 'supported',
    downloads: 1,
    githubRepoUrl: null,
    sourceUrl: null,
    icon: null,
    installed: [],
    ...overrides,
  };
}

function makeCandidate(candidateId: string, entryPath = 'SKILL.md'): SkillCandidate {
  return {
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

  test('keeps rich archive feedback in the footer and resolves again on Retry', async () => {
    const candidate = makeCandidate('valid');
    const details = { limit: 67_108_864, unit: 'bytes', archive: true } as const;
    mockResolve
      .mockRejectedValueOnce(new SkillsError('package-too-large', 'Archive too large', { details }))
      .mockResolvedValueOnce([candidate]);
    mockInstall.mockResolvedValueOnce({
      id: 'skill-1',
      name: candidate.name,
      sourceUrl: candidate.source.url,
    });
    renderHook();

    await tap();

    expect(state.operationError).toMatchObject({ code: 'package-too-large', details });
    expect(state.members).toBeNull();
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: 'The Skill ZIP archive is too large · Limit 64 MB',
      variant: 'danger',
    });

    await tap();

    expect(mockResolve).toHaveBeenNthCalledWith(
      2,
      cherryinSkillUrl('demo-skill'),
      expect.anything(),
    );
    expect(state.operationError).toBeNull();
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/skills/[skillId]',
      params: { skillId: 'skill-1' },
    });
  });

  test('does not cache an empty resolve, and reveals the collection after Retry', async () => {
    const candidate = makeCandidate('member', 'member/SKILL.md');
    mockResolve.mockResolvedValueOnce([]).mockResolvedValueOnce([candidate]);
    renderHook(makeDetail({ tags: ['collection'] }));

    await tap();

    expect(state.members).toBeNull();
    expect(state.operationError).toMatchObject({ code: 'package-invalid' });
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: en['skills.error.package-invalid'],
      variant: 'danger',
    });

    await tap();

    expect(mockResolve).toHaveBeenCalledTimes(2);
    expect(state.members).toEqual([candidate]);
    expect(state.operationError).toBeNull();
    expect(mockInspect).not.toHaveBeenCalled();
    expect(mockInstall).not.toHaveBeenCalled();
  });

  test.each([
    [new Error('disk write failed'), 'operation-failed'],
    [new SkillsError('storage-unavailable', 'Disk full'), 'storage-unavailable'],
    [new SkillsError('name-conflict', 'Another source owns the name'), 'name-conflict'],
  ] as const)('surfaces %s accurately in the single Skill footer', async (error, code) => {
    mockResolve.mockResolvedValueOnce([makeCandidate('cand-1')]);
    mockInstall.mockRejectedValueOnce(error);
    renderHook();

    await tap();

    expect(state.operationError).toMatchObject({ code });
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: en[`skills.error.${code}`],
      variant: 'danger',
    });
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test('clears expired collection members, selection and row errors before Retry', async () => {
    const a = makeCandidate('a', 'a/SKILL.md');
    const b = makeCandidate('b', 'b/SKILL.md');
    const fresh = makeCandidate('fresh', 'b/SKILL.md');
    mockResolve.mockResolvedValueOnce([a, b]).mockResolvedValueOnce([fresh]);
    mockInstall
      .mockRejectedValueOnce(new SkillsError('storage-unavailable', 'Disk full'))
      .mockRejectedValueOnce(new SkillsError('candidate-expired', 'Expired'));
    renderHook(makeDetail({ tags: ['collection'] }));

    await tap();
    act(() => state.toggleSelected(a.candidateId));
    await tap();
    expect(state.failures.a).toMatchObject({ code: 'storage-unavailable' });

    act(() => {
      state.toggleSelected(a.candidateId);
      state.toggleSelected(b.candidateId);
    });
    await tap();

    expect(state.operationError).toMatchObject({ code: 'candidate-expired' });
    expect(state.members).toBeNull();
    expect(state.selected.size).toBe(0);
    expect(state.failures).toEqual({});
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: en['skills.error.candidate-expired'],
      variant: 'danger',
    });

    await tap();

    expect(mockResolve).toHaveBeenNthCalledWith(
      2,
      cherryinSkillUrl('demo-skill'),
      expect.anything(),
    );
    expect(state.members).toEqual([fresh]);
    expect(state.operationError).toBeNull();
    expect(mockInstall).toHaveBeenCalledTimes(2);
  });

  test('rechecks a single Skill with a validation error using a fresh candidate', async () => {
    const broken = makeCandidate('broken');
    const fresh = makeCandidate('fresh');
    const issues = [
      {
        code: 'file-too-large',
        subject: 'notes/SKILL.md',
        size: { actual: 2_097_153, limit: 2_097_152, unit: 'bytes' },
      },
    ] satisfies SkillPackageIssue[];
    mockResolve.mockResolvedValueOnce([broken]).mockResolvedValueOnce([fresh]);
    mockInstall
      .mockRejectedValueOnce(new SkillsError('package-invalid', 'Oversized file', { issues }))
      .mockResolvedValueOnce({ id: 'skill-1', name: fresh.name, sourceUrl: fresh.source.url });
    renderHook();

    await tap();

    expect(state.operationError).toMatchObject({ code: 'package-invalid', issues });
    expect(state.canRecheck).toBe(true);
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: 'File too large · notes/SKILL.md · Actual 2.01 MB · Limit 2 MB',
      variant: 'danger',
    });

    await tap();

    expect(mockResolve).toHaveBeenCalledTimes(2);
    expect(mockInstall).toHaveBeenNthCalledWith(2, { candidateId: 'fresh' }, expect.anything());
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: en['skills.toast.installed'],
      variant: 'success',
    });
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/skills/[skillId]',
      params: { skillId: 'skill-1' },
    });
  });

  test('opens a same-source installation returned with the candidate', async () => {
    mockResolve.mockResolvedValueOnce([
      { ...makeCandidate('cand-1'), installedSkillId: 'skill-1' },
    ]);
    renderHook();

    await tap();

    expect(mockInstall).not.toHaveBeenCalled();
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/skills/[skillId]',
      params: { skillId: 'skill-1' },
    });
  });

  test('resolves a collection lazily and preserves a rejected member while installing its sibling', async () => {
    const broken = makeCandidate('broken', 'broken/SKILL.md');
    const valid = makeCandidate('valid', 'valid/SKILL.md');
    const issues = [
      {
        code: 'too-many-files',
        subject: null,
        size: { actual: 201, limit: 200, unit: 'files' },
      },
    ] satisfies SkillPackageIssue[];
    mockResolve.mockResolvedValueOnce([broken, valid]);
    mockInstall
      .mockRejectedValueOnce(new SkillsError('package-invalid', 'Too many files', { issues }))
      .mockResolvedValueOnce({ id: 'skill-1', name: valid.name, sourceUrl: valid.source.url });
    renderHook();

    await tap();

    expect(state.members).toEqual([broken, valid]);
    expect(state.isCollection).toBe(true);
    expect(mockInspect).not.toHaveBeenCalled();
    expect(mockInstall).not.toHaveBeenCalled();

    act(() => state.toggleSelected(broken.candidateId));
    await tap();

    expect(state.canRecheck).toBe(true);
    expect(state.selectedCount).toBe(0);
    expect(state.operationError).toMatchObject({ code: 'package-invalid', issues });
    expect(state.failures.broken).toMatchObject({ code: 'package-invalid', issues });
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: 'The package has too many files · Actual 201 files · Limit 200 files',
      variant: 'danger',
    });

    act(() => state.toggleSelected(valid.candidateId));
    expect(state.canRecheck).toBe(false);
    await tap();

    expect(mockResolve).toHaveBeenCalledTimes(1);
    expect(mockInspect).not.toHaveBeenCalled();
    expect(mockInstall.mock.calls.map(([input]) => input.candidateId)).toEqual(['broken', 'valid']);
    expect(state.installedIdFor(valid)).toBe('skill-1');
    expect(state.failures.broken).toMatchObject({ code: 'package-invalid', issues });
  });

  test('projects partial collection success into the detail cache and retries only the failed member', async () => {
    const itemA = makeCandidate('cand-a', 'a/SKILL.md');
    const itemB = makeCandidate('cand-b', 'b/SKILL.md');
    mockResolve.mockResolvedValueOnce([itemA, itemB]);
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
    expect(state.members).toHaveLength(2);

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
      label: 'Installed: 1 · Failed: 1',
      variant: 'danger',
    });

    expect(queryClient.getQueryData<CherryinSkillLibraryDetail>(queryKey)?.installed).toEqual([
      { skillId: 'skill-a', name: 'cand-a', entryPath: 'a/SKILL.md' },
    ]);
    expect(state.installedIdFor(itemA)).toBe('skill-a');
    expect(state.selected).toEqual(new Set(['cand-b']));
    expect(state.selectedCount).toBe(1);

    await tap();

    expect(state.failures['cand-b']).toMatchObject({ code: 'storage-unavailable' });
    expect(state.operationError).toMatchObject({ code: 'storage-unavailable' });
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: en['skills.error.storage-unavailable'],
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
