import { execFileSync } from 'node:child_process';

// Both published entry points are patched. Use Node's real package resolution outside Jest.
test.each(['module', 'commonjs'])('OpenRouter preserves per-image media types in %s', (format) => {
  const load =
    format === 'module'
      ? "import('@openrouter/ai-sdk-provider')"
      : "require('@openrouter/ai-sdk-provider')";
  const result = execFileSync(
    process.execPath,
    [
      `--input-type=${format}`,
      '-e',
      `
    async function generate() {
      const { createOpenRouter } = await ${load};
      const provider = createOpenRouter({
        apiKey: 'test',
        fetch: async () => Response.json({
          data: [
            { b64_json: 'AQID', media_type: 'image/webp' },
            { b64_json: 'BAUG' },
            { b64_json: 'BwgJ', media_type: '' },
            { b64_json: 'CgsM', media_type: 'image/jpeg' },
          ],
          usage: { prompt_tokens: 4, completion_tokens: 6, total_tokens: 10 },
        }),
      });
      const { images, usage } = await provider.imageModel('test').doGenerate({
        prompt: 'test', n: 4, providerOptions: {},
      });
      process.stdout.write(JSON.stringify({ images, usage }));
    }
    generate().catch(error => { console.error(error); process.exitCode = 1; });
  `,
    ],
    { encoding: 'utf8' },
  );
  expect(JSON.parse(result)).toEqual({
    images: ['data:image/webp;base64,AQID', 'BAUG', 'BwgJ', 'data:image/jpeg;base64,CgsM'],
    usage: { inputTokens: 4, outputTokens: 6, totalTokens: 10 },
  });
});
