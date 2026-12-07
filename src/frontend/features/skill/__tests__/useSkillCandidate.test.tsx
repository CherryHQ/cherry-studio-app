import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createInstance } from 'i18next';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import en from '@/frontend/i18n/locales/en-us.json';
import { SkillsError, type SkillInspection } from '@/shared/contracts/skills';
import { cherryinSkillLocator, cherryinSkillUrl } from '@/shared/utils/cherryinSkills';

import { useSkillCandidate } from '../useSkillCandidate';

const mockResolve = jest.fn();
const mockInspect = jest.fn();
const mockInstall = jest.fn();
const mockToastShow = jest.fn();
const mockReplace = jest.fn();
const mockI18n = createInstance();

beforeAll(async () => {
  await mockI18n.init({
    lng: 'en-US',
    keySeparator: false,
    interpolation: { escapeValue: false },
    resources: { 'en-US': { translation: en } },
  });
});

jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({ resolve: mockResolve, inspect: mockInspect, install: mockInstall }),
}));
jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToastShow } }),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ replace: mockReplace }) }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mockI18n.t, i18n: mockI18n }),
}));

const stableUrl = cherryinSkillUrl('demo-skill', 'notes/SKILL.md');
const makeInspection = (candidateId: string): SkillInspection => ({
  candidate: {
    candidateId,
    name: 'notes',
    description: 'Take notes.',
    author: null,
    version: null,
    tags: [],
    installedSkillId: null,
    source: {
      registry: 'cherryin',
      locator: cherryinSkillLocator('demo-skill', 'notes/SKILL.md'),
      url: stableUrl,
      revision: candidateId,
    },
  },
  issues: [],
  limitations: null,
  package: {
    name: 'notes',
    description: 'Take notes.',
    author: null,
    version: null,
    license: null,
    compatibility: null,
    tags: [],
    invocation: { modelInvocable: true, userInvocable: true },
    manifest: [],
    contentHash: candidateId,
    instructions: 'Write a note.',
  },
});

describe('useSkillCandidate', () => {
  let client: QueryClient;
  let renderer: ReactTestRenderer;
  let state: ReturnType<typeof useSkillCandidate>;
  const old = makeInspection('old');
  const fresh = makeInspection('fresh');

  async function flushQueryNotifications() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  async function renderHook(candidateId: string, url = '') {
    function Probe() {
      state = useSkillCandidate(candidateId, url);
      return null;
    }

    await act(async () => {
      renderer = create(
        <QueryClientProvider client={client}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    await flushQueryNotifications();
  }

  beforeEach(() => {
    jest.resetAllMocks();
    client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    mockInstall.mockResolvedValue({ id: 'skill-1' });
  });

  afterEach(async () => {
    await act(async () => renderer.unmount());
    client.clear();
  });

  test('recovers an expired route candidate using the URL passed by discovery', async () => {
    mockInspect
      .mockRejectedValueOnce(new SkillsError('candidate-expired', 'Expired'))
      .mockResolvedValueOnce(fresh);
    mockResolve.mockResolvedValueOnce([fresh.candidate]);

    await renderHook('old', stableUrl);

    expect(state.inspection.data).toEqual(fresh);
    expect(mockResolve).toHaveBeenCalledWith(stableUrl, expect.anything());
    await act(async () => state.install());
    expect(mockInstall).toHaveBeenCalledWith({ candidateId: 'fresh' });
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/skills/[skillId]',
      params: { skillId: 'skill-1' },
    });
  });

  test('refreshes an expired install from the inspected source and lets the user install the new preview', async () => {
    mockInspect.mockResolvedValueOnce(old).mockResolvedValueOnce(fresh);
    mockResolve.mockResolvedValueOnce([fresh.candidate]);
    mockInstall.mockRejectedValueOnce(new SkillsError('candidate-expired', 'Expired'));

    await renderHook('old');
    expect(state.inspection.data).toEqual(old);

    await act(async () => state.install());
    await flushQueryNotifications();

    expect(mockResolve).toHaveBeenCalledWith(stableUrl, expect.anything());
    expect(mockToastShow).toHaveBeenCalledWith({
      label: en['skills.error.candidate-expired'],
      variant: 'danger',
    });
    expect(mockInspect.mock.calls.map(([id]) => id)).toEqual(['old', 'fresh']);
    expect(state.inspection.data).toEqual(fresh);
    expect(mockReplace).not.toHaveBeenCalled();

    await act(async () => state.install());
    expect(mockInstall.mock.calls.map(([input]) => input.candidateId)).toEqual(['old', 'fresh']);
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/skills/[skillId]',
      params: { skillId: 'skill-1' },
    });
  });

  test('shows the structured file limit as a concise install toast', async () => {
    mockInspect.mockResolvedValueOnce(old);
    mockInstall.mockRejectedValueOnce(
      new SkillsError('package-too-large', 'File too large', {
        details: { subject: 'notes/SKILL.md', limit: 2_097_152, unit: 'bytes' },
      }),
    );
    await renderHook('old');

    await act(async () => state.install());

    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'File too large · notes/SKILL.md · Limit 2 MB',
      variant: 'danger',
    });
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test('a failed refresh retries the stable source without inspecting the retired ID again', async () => {
    mockInspect
      .mockRejectedValueOnce(new SkillsError('candidate-expired', 'Expired'))
      .mockResolvedValueOnce(fresh);
    mockResolve
      .mockRejectedValueOnce(new SkillsError('source-unreachable', 'Offline'))
      .mockResolvedValueOnce([fresh.candidate]);

    await renderHook('old', stableUrl);
    expect(state.inspection.error).toMatchObject({ code: 'source-unreachable' });

    await act(async () => {
      await state.inspection.refetch();
    });
    await flushQueryNotifications();

    expect(mockResolve).toHaveBeenCalledTimes(2);
    expect(mockInspect.mock.calls.map(([id]) => id)).toEqual(['old', 'fresh']);
    expect(state.inspection.data).toEqual(fresh);
  });
});
