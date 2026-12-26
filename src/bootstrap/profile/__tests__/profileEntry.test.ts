const mockStartup: string[] = [];
const mockSelect = jest.fn(() => {
  mockStartup.push('select');
});
const mockRecovery = jest.fn();
const mockLoadRouter = jest.fn(() => {
  mockStartup.push('router');
});

jest.mock('@/shared/core/logger/startupDiagnostics', () => ({ recordJavaScriptEntry: jest.fn() }));
jest.mock('@/bootstrap/runtime/diagnosticRecording', () => ({}));
jest.mock('@/frontend/appShell/observability/reportingRegistry', () => ({
  configureReporting: () => mockStartup.push('reporting'),
}));
jest.mock('@/frontend/appShell/observability/configureSentry', () => ({
  recordSentryBreadcrumb: (stage: string) => mockStartup.push(stage),
}));
jest.mock('../installationProfiles', () => ({ selectActiveProfile: mockSelect }));
jest.mock('../registerProfileFailure', () => ({
  registerProfileFailure: mockRecovery,
}));
jest.mock('expo-router/entry', () => {
  mockLoadRouter();
  return {};
});

function launch() {
  jest.isolateModules(() => {
    require('../../../../index');
  });
}

beforeEach(() => {
  mockStartup.length = 0;
  jest.clearAllMocks();
});

test('loads the router only after selecting a profile', () => {
  launch();
  expect(mockStartup).toEqual([
    'reporting',
    'startup.profile',
    'select',
    'startup.router',
    'router',
  ]);
  expect(mockRecovery).not.toHaveBeenCalled();
});

test('a failed selection registers only recovery and the next launch selects again', () => {
  const error = new Error('Cache unavailable');
  mockSelect.mockImplementationOnce(() => {
    throw error;
  });
  launch();
  expect(mockRecovery).toHaveBeenCalledWith(error);
  expect(mockLoadRouter).not.toHaveBeenCalled();
  expect(mockStartup).toEqual(['reporting', 'startup.profile', 'startup.failed']);

  launch();
  expect(mockSelect).toHaveBeenCalledTimes(2);
  expect(mockLoadRouter).toHaveBeenCalledTimes(1);
  expect(mockRecovery).toHaveBeenCalledTimes(1);
});

test('an exception from loading routes still reaches the native recovery handler', () => {
  mockLoadRouter.mockImplementationOnce(() => {
    throw new Error('Route failed to load');
  });
  expect(launch).toThrow('Route failed to load');
  expect(mockRecovery).not.toHaveBeenCalled();
});
