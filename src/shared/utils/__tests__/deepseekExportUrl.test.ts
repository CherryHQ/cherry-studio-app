import {
  detectDeepseekExportUrlCandidate,
  extractDeepseekExportUrl,
  parseDeepseekExportUrl,
} from '../deepseekExportUrl';

const origin = 'https://deepseek-chat-history-exports-prod.obs.cn-east-3.myhuaweicloud.com';
// Synthetic capability, never a user's live export link.
const url = `${origin}/00000000-0000-4000-8000-000000000001.zip?response-content-disposition=attachment%3B%20filename%3Ddeepseek_data-2026-11-17.zip&Expires=4102444800&AccessKeyId=EXAMPLE&Signature=abc%2B123%2F%3D`;

test('preserves the exact signed query, trimming only surrounding whitespace', () => {
  expect(parseDeepseekExportUrl(`  ${url}\n`, 0)).toBe(url);
});

test('extracts an export link from email prose or angle brackets without altering query encoding', () => {
  const prose = `Your DeepSeek export is ready: <${url}>。Please download within 7 days.`;
  expect(extractDeepseekExportUrl(prose)).toBe(url);
  expect(parseDeepseekExportUrl(prose, 0)).toBe(url);

  const rawEquals = `${origin}/export.zip?Signature=abc==`;
  expect(parseDeepseekExportUrl(`下载链接：(${rawEquals})，请及时保存。`, 0)).toBe(rawEquals);
});

test.each([
  url.replace(origin, 'https://deepseek-exports.oss-cn-hangzhou.aliyuncs.com'),
  url.replace(origin, 'https://download.deepseek.com'),
  url.replace(origin, 'https://exports.example-cdn.com'),
  url.replace('.zip?', '.bin?'),
  url.replace('&Signature=abc%2B123%2F%3D', ''),
  `${url}&extra=1#export`,
])('admits a changed DeepSeek export location or query shape %s', (input) => {
  expect(parseDeepseekExportUrl(input, 0)).toBe(input);
});

test.each([
  'not a link',
  url.replace('https:', 'http:'),
  url.replace('https://', 'https://user:password@'),
  'https://chat.deepseek.com/',
  'https://chat.deepseek.com',
])('rejects a link that is not a valid HTTPS export link: %s', (input) => {
  expect(() => parseDeepseekExportUrl(input, 0)).toThrow('Conversation import: invalid-link');
});

test.each(['/share', '/share/example', '/a/chat', '/a/chat/s/example'])(
  'recognizes the DeepSeek chat or share route %s',
  (path) => {
    expect(() => parseDeepseekExportUrl(`https://chat.deepseek.com${path}`, 0)).toThrow(
      'Conversation import: share-link',
    );
  },
);

test('rejects SigV2 and SigV4 expiration at the boundary and ignores malformed expiry values', () => {
  expect(() => parseDeepseekExportUrl(url, 4102444800 * 1000)).toThrow(
    'Conversation import: expired-link',
  );
  const unknown = url.replace('Expires=4102444800', 'Expires=later');
  expect(parseDeepseekExportUrl(unknown, 4102444800 * 1000)).toBe(unknown);

  const sigV4 =
    'https://storage.example-cdn.com/export.zip?X-Amz-Date=20261201T000000Z&X-Amz-Expires=3600&X-Amz-Signature=deadbeef';
  const signedAt = Date.UTC(2026, 11, 1, 0, 0, 0);
  expect(parseDeepseekExportUrl(sigV4, signedAt + 3599 * 1000)).toBe(sigV4);
  expect(() => parseDeepseekExportUrl(sigV4, signedAt + 3600 * 1000)).toThrow(
    'Conversation import: expired-link',
  );
});

test('detectDeepseekExportUrlCandidate accepts export links and ignores unrelated URLs', () => {
  expect(detectDeepseekExportUrlCandidate(`导出链接：${url}`, 0)).toBe(url);
  expect(detectDeepseekExportUrlCandidate('https://storage.example.com/archive.zip', 0)).toBe(
    'https://storage.example.com/archive.zip',
  );
  expect(
    detectDeepseekExportUrlCandidate('https://storage.example.com/blob?X-Amz-Signature=abc', 0),
  ).toBe('https://storage.example.com/blob?X-Amz-Signature=abc');
  expect(detectDeepseekExportUrlCandidate('https://example.com', 0)).toBeNull();
  expect(detectDeepseekExportUrlCandidate('https://chat.deepseek.com/share/abc', 0)).toBeNull();
  expect(detectDeepseekExportUrlCandidate(url, 4102444800 * 1000)).toBeNull();
});
