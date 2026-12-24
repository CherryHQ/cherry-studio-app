import { canCaptureFeedbackRoute } from '../feedbackCapturePolicy';

test.each([
  '/settings/provider',
  '/settings/provider/new',
  '/settings/provider/openai',
  '/settings/device-connections/pair',
  '/settings/device-connections/scan',
  '/devices',
  '/devices/pair',
  '/devices/scan',
  '/login',
  '/auth/callback',
  '/settings/data/s3',
  '/settings/data/webdav',
  '/plugins',
  '/plugins/mcp/server',
  '/plugins/ssh/profile',
  '/tools/web-search',
  '/tools/fetch-urls',
  '/plugins/feishu/connect',
  '/plugins/feishu/callback',
  '/oauth/callback',
  '/uu-remote/callback',
])('does not capture credential and pairing routes: %s', (route) => {
  expect(canCaptureFeedbackRoute(route)).toBe(false);
});

test.each([
  '/',
  '/home',
  '/agents',
  '/chat/session',
  '/settings/data',
  '/settings/about',
  '/settings/privacy',
  '/plugins-other',
])('allows ordinary pages: %s', (route) => {
  expect(canCaptureFeedbackRoute(route)).toBe(true);
});
