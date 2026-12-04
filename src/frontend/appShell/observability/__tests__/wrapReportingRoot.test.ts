import { wrapReportingRoot } from '../wrapReportingRoot';

const Root = () => null;
const ObserveRoot = () => null;
const mockObserveWrap = jest.fn(() => ObserveRoot);
let mockIsObserveLinked = false;

jest.mock('../configureObserve', () => ({
  get observe() {
    return mockIsObserveLinked ? { ObserveRoot: { wrap: mockObserveWrap } } : null;
  },
}));

jest.mock('@sentry/react-native', () => {
  throw new Error('Root wrapping must be independent of the Sentry SDK');
});

test('uses the original root when the Observe native module is absent', () => {
  expect(wrapReportingRoot(Root)).toBe(Root);
  expect(mockObserveWrap).not.toHaveBeenCalled();
});

test('keeps the Observe root above the app when its native module is linked', () => {
  mockIsObserveLinked = true;
  expect(wrapReportingRoot(Root)).toBe(ObserveRoot);
  expect(mockObserveWrap).toHaveBeenCalledWith(Root);
});
