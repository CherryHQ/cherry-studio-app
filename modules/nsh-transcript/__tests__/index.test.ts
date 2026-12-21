const mockRequireNativeView = jest.fn(() => 'TranscriptView');
let mockIncluded = false;

jest.mock('expo', () => ({ requireNativeView: mockRequireNativeView }));
jest.mock('expo-constants', () => ({
  expoConfig: { extra: { includeNshTranscript: mockIncluded } },
}));

test.each([false, true])(
  'loads the native view only in a client that includes it (%s)',
  (included) => {
    mockIncluded = included;
    mockRequireNativeView.mockClear();
    jest.isolateModules(() => {
      const { NativeTranscript, NativeMessage } = jest.requireActual('../index');
      expect(NativeTranscript).toBe(included ? 'TranscriptView' : null);
      expect(NativeMessage).toBe(included ? 'TranscriptView' : null);
      expect(mockRequireNativeView.mock.calls).toEqual(
        included
          ? [
              ['NshTranscript', 'NshTranscriptView'],
              ['NshTranscript', 'NshMessageView'],
            ]
          : [],
      );
    });
  },
);
