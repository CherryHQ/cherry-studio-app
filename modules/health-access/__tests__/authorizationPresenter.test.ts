import { readFileSync } from 'node:fs';

const source = readFileSync('modules/health-access/ios/HealthAccessModule.swift', 'utf8');
const presenter = source.slice(
  source.indexOf('private func withAuthorizationPresenter'),
  source.indexOf('private func getStatuses'),
);

test('only the dismissal of the original sheet has a deadline, never the HealthKit decision', () => {
  expect(presenter).toMatch(/Task\.checkCancellation\(\)[\s\S]+try await operation\(\)/);
  expect(presenter).toMatch(
    /try await operation\(\)[\s\S]+let sheet = presenter\.presentedViewController[\s\S]+let deadline = ContinuousClock\.now/,
  );
  expect(presenter).toContain('while presenter.presentedViewController === sheet');
  expect(presenter).toMatch(/ContinuousClock\.now >= deadline[\s\S]+throw HealthDataException/);
  expect(presenter).toContain('try await Task.sleep');
  expect(presenter).toContain('defer { store.authorizationViewControllerPresenter = nil }');
});

test('only successful record selection persists a request, even if dismissal later stalls', () => {
  expect(source).toMatch(
    /try await self\.store\.requestPerObjectReadAuthorization[^}]+UserDefaults\.standard\.set\(true, forKey: self\.requestedKey\(type\)\)/,
  );
});
