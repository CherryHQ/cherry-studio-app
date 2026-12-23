import fs from 'node:fs';
import path from 'node:path';

import { parseChatPreviewSource } from '../chat/chatRoute';
import { destinations } from '../destinations';
import { parseProviderRoute } from '../providerSetupRoute';

test.each([true, false])('round trips model setup and enable intent %s', (enableProvider) => {
  const params = {
    providerId: 'openai',
    mode: 'sync',
    enableProvider,
    returnTo: '/?agentId=a',
  } as const;
  const href = destinations.provider.addModels(params);
  expect(parseProviderRoute(href.params)).toMatchObject(params);
  expect(href.params.enableProvider).toBe(enableProvider ? 'true' : undefined);
});
test('distinguishes first use, ordinary settings and rejected return URLs', () => {
  const target = { providerId: 'abc', autoEnable: true, openSync: true };
  expect(parseProviderRoute(destinations.provider.detail(target).params)).toMatchObject(target);
  expect(destinations.provider.configure(target, 'chat').pathname).toBe('/onboarding/connection');
  expect(destinations.provider.configure(target).pathname).toBe('/settings/provider/new');
  expect(
    parseProviderRoute({ returnTo: '//external.com', mode: 'unknown', issue: 'bad' }),
  ).toMatchObject({ returnTo: undefined, issue: undefined, mode: 'manual' });
});
test('keeps chat identity through a file preview', () => {
  const sourceChat = { kind: 'draft', agentId: 'agent' } as const;
  expect(
    parseChatPreviewSource(
      destinations.file({ fileEntryId: 'file', sourceChat }).params.sourceChat,
    ),
  ).toEqual(sourceChat);
});
test('preserves device route context', () => {
  expect(destinations.device({ connectionId: 'id' }, '/devices').pathname).toBe(
    '/devices/[connectionId]',
  );
  expect(destinations.scan({}).pathname).toBe('/settings/device-connections/scan');
});

test('business code does not reconstruct migrated dynamic route objects', () => {
  const root = path.resolve(__dirname, '../../..');
  const offenders = fs.readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) => {
    if (
      !/\.tsx?$/.test(file) ||
      file.includes('__tests__') ||
      file.startsWith('appShell/navigation/')
    )
      return false;
    return /pathname:\s*['"]\/(?:settings\/provider\/|agents\/\[agentId\]\/edit|files\/\[fileEntryId\]|settings\/device-connections\/\[connectionId\])/.test(
      fs.readFileSync(path.join(root, file), 'utf8'),
    );
  });
  expect(offenders).toEqual([]);
});
