import { buildMiniAppBridgeScript, buildMiniAppReceiveScript } from '../bridgeProtocol';

describe('miniApp bridgeProtocol', () => {
  it('generates a frozen window.cherry bridge script with generation guard and relative fetch shim', () => {
    const script = buildMiniAppBridgeScript({ generation: 7, colorScheme: 'light' });
    expect(script).toContain('"generation":7');
    expect(script).toContain("Object.defineProperty(window, 'cherry'");
    expect(script).toContain('ai.getCapabilities');
    expect(script).toContain('cherry:asset');
    expect(script).toContain('cherry:runtime-error');
  });

  it('escapes HTML script breakers in host->WebView receive payloads', () => {
    const script = buildMiniAppReceiveScript({
      type: 'cherry:chunk',
      generation: 3,
      callId: 'c1',
      chunk: { delta: '</script><script>alert(1)</script>' },
    });
    expect(script).not.toContain('</script>');
    expect(script).toContain('\\u003c/script>');
  });

  it('delivers plain text strings to onChunk and reasoning deltas to onReasoningChunk', () => {
    const script = buildMiniAppBridgeScript({ generation: 1, colorScheme: 'light' });
    expect(script).toContain('aiReasoningHandlers');
    expect(script).toContain('options.onReasoningChunk');
    expect(script).toContain('handler(textDelta)');
    expect(script).toContain('reasoningHandler(reasoningDelta)');
  });
});
