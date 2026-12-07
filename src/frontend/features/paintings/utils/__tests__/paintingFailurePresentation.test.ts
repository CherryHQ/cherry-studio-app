import { paintingFailurePresentation } from '../paintingFailurePresentation';

const failure = { version: 1, reasonCode: 'network', source: { layer: 'provider' } } as const;

test.each([
  [404, 'painting.status.downloadFailed'],
  [410, 'painting.status.artifactExpired'],
])(
  'names HTTP %d from the download stage before model error classification',
  (statusCode, titleKey) => {
    expect(
      paintingFailurePresentation('failed', {
        ...failure,
        context: { stage: 'download', statusCode },
      }).titleKey,
    ).toBe(titleKey);
  },
);

test('uses a saved reason and only classifies the message for legacy jobs', () => {
  expect(
    paintingFailurePresentation('failed', { ...failure, reasonCode: 'unknown' }, 'HTTP 404')
      .titleKey,
  ).toBe('painting.status.failed');
  expect(paintingFailurePresentation('failed', undefined, 'Invalid JSON response').titleKey).toBe(
    'chat.errorPart.reason.parse',
  );
  expect(paintingFailurePresentation('interrupted', failure).titleKey).toBe(
    'painting.status.interrupted',
  );
});
