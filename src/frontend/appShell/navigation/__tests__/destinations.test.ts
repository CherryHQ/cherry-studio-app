import { parseChatPreviewSource } from '../chat/chatRoute';
import { destinations, parseFileRoute } from '../destinations';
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
  expect(destinations.scan().pathname).toBe('/settings/device-connections/scan');
});

test('keeps parameter-free navigation and return destinations with the route owners', () => {
  expect(destinations.createAgent()).toEqual({ pathname: '/agents/new', params: {} });
  expect(destinations.provider.configure()).toEqual({
    pathname: '/settings/provider/new',
    params: {},
  });
  expect(destinations.scan({}, '/devices')).toEqual({ pathname: '/devices/scan', params: {} });
  expect(destinations.pair('/devices')).toBe('/devices/pair');
  expect(destinations.deviceReturn('a/b', '/devices')).toBe('/devices/a%2Fb');
  expect(destinations.painting().pathname).toBe('/paintings');
  expect(destinations.paintingReturn()).toBe('/paintings');
  expect(destinations.paintingReturn('a/b')).toBe('/paintings?paintingId=a%2Fb');
});

it('passes a managed image identity and chat return target without copying chat content', () => {
  const fileEntryId = '8ca3807a-391f-4ee9-b0b2-fb043a21b1fe';
  const sourceChat = { kind: 'draft', agentId: 'agent' } as const;
  const route = destinations.videoStudio({ sourceChat, fileEntryId });
  expect(route.pathname).toBe('/video-studio');
  expect(Object.keys(route.params ?? {}).sort()).toEqual(['fileEntryId', 'sourceChat']);
  const source = parseFileRoute(route.params ?? {});
  expect(source.entryId.data).toBe(fileEntryId);
  expect(source.sourceChat).toEqual(sourceChat);
  expect(destinations.videoStudio().params).toBeUndefined();
  expect(parseFileRoute({ fileEntryId: 'file:///tmp/private.png' }).entryId.success).toBe(false);
});
