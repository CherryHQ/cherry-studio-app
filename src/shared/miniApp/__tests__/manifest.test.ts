import {
  compareSemver,
  evaluateMiniAppUpdateEligibility,
  expandPermissions,
  isValidMiniAppId,
  isValidNetworkHost,
  normalizeLocalizedManifestField,
  normalizePackagePath,
  parseMiniAppDistributionManifest,
  parseMiniAppManifest,
  resolveInstallDisposition,
  resolveLocalizedText,
} from '../manifest';

describe('miniApp manifest validation', () => {
  it('validates reverse-DNS IDs and rejects traversal or Windows device prefixes', () => {
    expect(isValidMiniAppId('com.example.six-hats')).toBe(true);
    expect(isValidMiniAppId('local.cherry.timer-1')).toBe(true);
    expect(isValidMiniAppId('singlelabel')).toBe(false);
    expect(isValidMiniAppId('Com.Upper.Case')).toBe(false);
    expect(isValidMiniAppId('con.example.app')).toBe(false);
    expect(isValidMiniAppId('com..example')).toBe(false);
  });

  it('normalizes package paths and blocks traversal or __cherry namespace', () => {
    expect(normalizePackagePath('./index.html')).toBe('index.html');
    expect(normalizePackagePath('assets/app.js')).toBe('assets/app.js');
    expect(normalizePackagePath('../secret.txt')).toBeNull();
    expect(normalizePackagePath('/etc/passwd')).toBeNull();
    expect(normalizePackagePath('__cherry/theme.css')).toBeNull();
    expect(normalizePackagePath('a\\b.js')).toBeNull();
  });

  it('validates bare HTTPS network hosts only', () => {
    expect(isValidNetworkHost('api.github.com')).toBe(true);
    expect(isValidNetworkHost('https://api.github.com')).toBe(false);
    expect(isValidNetworkHost('api.github.com:443')).toBe(false);
    expect(isValidNetworkHost('127.0.0.1')).toBe(false);
    expect(isValidNetworkHost('localhost')).toBe(false);
    expect(isValidNetworkHost('*.github.com')).toBe(false);
  });

  it('expands wildcards and rejects overlap between permissions and optionalPermissions', () => {
    expect(expandPermissions(['storage.*', 'ai.chat'])).toEqual([
      'storage.get',
      'storage.set',
      'storage.delete',
      'storage.keys',
      'ai.chat',
    ]);

    expect(() =>
      parseMiniAppManifest({
        id: 'com.example.overlap',
        name: 'Overlap',
        description: 'Test overlap',
        version: '1.0.0',
        entry: 'index.html',
        permissions: ['storage.*'],
        optionalPermissions: ['storage.get'],
      }),
    ).toThrow(/overlaps/i);
  });

  it('resolves localized names deterministically across Simplified/Traditional Chinese and compares semver', () => {
    const text = { en: 'Six Hats', 'zh-CN': '六顶思考帽' };
    expect(resolveLocalizedText(text, 'zh-CN')).toBe('六顶思考帽');
    expect(resolveLocalizedText(text, 'zh-Hans')).toBe('六顶思考帽');
    expect(resolveLocalizedText(text, 'zh-TW')).toBe('六顶思考帽');
    expect(resolveLocalizedText(text, 'ja-JP')).toBe('Six Hats');

    // Deterministic script precedence regardless of object key insertion order
    const mixedOrder = { 'zh-HK': '六頂思考帽（港）', 'zh-CN': '六顶思考帽', en: 'Six Hats' };
    expect(resolveLocalizedText(mixedOrder, 'zh-CN')).toBe('六顶思考帽');
    expect(resolveLocalizedText(mixedOrder, 'zh-Hans-HK')).toBe('六顶思考帽');
    expect(resolveLocalizedText(mixedOrder, 'zh-TW')).toBe('六頂思考帽（港）');

    const withSharedZh = { zh: '六顶思考帽', 'zh-TW': '六頂思考帽', en: 'Six Hats' };
    expect(resolveLocalizedText(withSharedZh, 'zh-CN')).toBe('六顶思考帽');
    expect(resolveLocalizedText(withSharedZh, 'zh-HK')).toBe('六頂思考帽');

    expect(compareSemver('1.0.0', '1.0.1')).toBe(-1);
    expect(compareSemver('1.0.0-beta.1', '1.0.0')).toBe(-1);
    expect(resolveInstallDisposition('1.0.0', '1.1.0')).toBe('upgrade');
    expect(resolveInstallDisposition('1.0.0', '1.0.0')).toBe('reinstall');
    expect(resolveInstallDisposition('2.0.0', '1.9.9')).toBe('downgrade');
  });

  it('normalizes authored localized manifest fields to Desktop-compatible en/zh keys', () => {
    expect(
      normalizeLocalizedManifestField(
        { 'zh-CN': '习惯打卡', 'en-US': 'Habit Tracker' },
        'name',
        64,
        true,
      ),
    ).toEqual({ en: 'Habit Tracker', zh: '习惯打卡' });

    expect(
      normalizeLocalizedManifestField(
        { 'zh-CN': '记账本', 'zh-TW': '記帳本', en: 'Ledger' },
        'name',
        64,
        true,
      ),
    ).toEqual({ en: 'Ledger', zh: '记账本', 'zh-TW': '記帳本' });

    expect(normalizeLocalizedManifestField({ 'zh-CN': '仅中文名称' }, 'name', 64, true)).toEqual({
      zh: '仅中文名称',
    });

    expect(() =>
      normalizeLocalizedManifestField({ ja: '習慣トラッカー' }, 'name', 64, true),
    ).toThrow(/at least "en" or "zh"/i);

    expect(() =>
      parseMiniAppManifest({
        id: 'com.example.notes',
        name: 'Notes',
        description: 'Notes app',
        version: '1.0.0',
        entry: 'index.html',
        releaseNotes: 'x'.repeat(501),
      }),
    ).toThrow(/500 characters/i);
  });

  it('enforces same-origin package.url, urlCn pairing, and iconUrl verification requirements', () => {
    const valid = parseMiniAppDistributionManifest(
      {
        id: 'com.example.council',
        name: 'Council',
        description: 'Debate council',
        version: '1.2.0',
        entry: 'index.html',
        icon: { path: 'icon.png', sha256: 'b'.repeat(64) },
        permissions: ['ai.chat', 'storage.*'],
        update: {
          url: 'https://apps.example.com/council/manifest.json',
          urlCn: 'https://apps.example.cn/council/manifest.json',
        },
        package: {
          url: 'https://apps.example.com/council/council-1.2.0.miniapp',
          urlCn: 'https://apps.example.cn/council/council-1.2.0.miniapp',
          iconUrl: 'https://apps.example.cn/council/icon.png',
          sha256: 'a'.repeat(64),
          size: 4096,
        },
      },
      'https://apps.example.cn/council/manifest.json',
    );
    expect(valid.manifest.package.size).toBe(4096);
    expect(valid.manifest.package.iconUrl).toBe('https://apps.example.cn/council/icon.png');
    expect(valid.requiredPermissions).toContain('ai.chat');

    expect(() =>
      parseMiniAppDistributionManifest(
        {
          id: 'com.example.council',
          name: 'Council',
          description: 'Debate council',
          version: '1.2.0',
          entry: 'index.html',
          package: {
            url: 'https://evil.example.net/council.miniapp',
            sha256: 'a'.repeat(64),
            size: 4096,
          },
        },
        'https://apps.example.com/council/manifest.json',
      ),
    ).toThrow(/same origin/i);

    expect(() =>
      parseMiniAppDistributionManifest(
        {
          id: 'com.example.council',
          name: 'Council',
          description: 'Debate council',
          version: '1.2.0',
          entry: 'index.html',
          package: {
            url: 'https://apps.example.com/council/council.miniapp',
            iconUrl: 'https://apps.example.com/council/icon.png',
            sha256: 'a'.repeat(64),
            size: 4096,
          },
        },
        'https://apps.example.com/council/manifest.json',
      ),
    ).toThrow(/manifest\.icon/i);

    expect(() =>
      parseMiniAppDistributionManifest(
        {
          id: 'com.example.council',
          name: 'Council',
          description: 'Debate council',
          version: '1.2.0',
          entry: 'index.html',
          icon: { path: 'icon.png', sha256: 'b'.repeat(64) },
          package: {
            url: 'https://apps.example.com/council/council.miniapp',
            iconUrl: 'https://cdn.other.net/council/icon.png',
            sha256: 'a'.repeat(64),
            size: 4096,
          },
        },
        'https://apps.example.com/council/manifest.json',
      ),
    ).toThrow(/declared origin/i);
  });

  it('rejects duplicate network hosts and enforces network <-> network.fetch consistency', () => {
    expect(() =>
      parseMiniAppManifest({
        id: 'com.example.net',
        name: 'Net',
        description: 'Duplicate hosts',
        version: '1.0.0',
        entry: 'index.html',
        permissions: ['network.fetch'],
        network: ['api.github.com', 'api.github.com'],
      }),
    ).toThrow(/duplicate hostname/i);

    expect(() =>
      parseMiniAppManifest({
        id: 'com.example.net',
        name: 'Net',
        description: 'Missing perm',
        version: '1.0.0',
        entry: 'index.html',
        network: ['api.github.com'],
      }),
    ).toThrow(/network\.fetch permission/i);

    expect(() =>
      parseMiniAppManifest({
        id: 'com.example.net',
        name: 'Net',
        description: 'Missing hosts',
        version: '1.0.0',
        entry: 'index.html',
        permissions: ['network.fetch'],
      }),
    ).toThrow(/at least one hostname/i);
  });

  it('evaluates one-tap update eligibility consistently', () => {
    const installed = {
      id: 'com.example.habits',
      manifest: {
        id: 'com.example.habits',
        name: 'Habits',
        description: 'Habits',
        version: '1.0.0',
        entry: 'index.html',
      },
      requiredPermissions: ['storage.get' as const],
      optionalPermissions: [],
      runtimeKey: 'test',
      grantedPermissions: ['storage.get' as const, 'storage.set' as const],
      networkHosts: ['api.github.com'],
      modelSlots: {},
      pinned: false,
      source: { kind: 'agent' as const, fileEntryId: 'entry-1' },
      packageSizeBytes: 100,
      installedAt: 1,
      updatedAt: 1,
      lastOpenedAt: null,
    };

    expect(
      evaluateMiniAppUpdateEligibility({
        installed,
        incomingVersion: '1.1.0',
        incomingRequiredPermissions: ['storage.get'],
        incomingNetworkHosts: ['api.github.com'],
        incomingFileEntryId: 'entry-2',
      }),
    ).toEqual({
      isAlreadyApplied: false,
      canOneTapUpdate: true,
      disposition: 'upgrade',
    });

    expect(
      evaluateMiniAppUpdateEligibility({
        installed,
        incomingVersion: '1.0.0',
        incomingRequiredPermissions: ['storage.get'],
        incomingNetworkHosts: [],
        incomingFileEntryId: 'entry-1',
      }),
    ).toEqual({
      isAlreadyApplied: true,
      canOneTapUpdate: false,
      disposition: 'reinstall',
    });

    expect(
      evaluateMiniAppUpdateEligibility({
        installed,
        incomingVersion: '1.2.0',
        incomingRequiredPermissions: ['clipboard.read'],
        incomingNetworkHosts: [],
        incomingFileEntryId: 'entry-2',
      }).canOneTapUpdate,
    ).toBe(false);

    expect(
      evaluateMiniAppUpdateEligibility({
        installed,
        incomingVersion: '0.9.0',
        incomingRequiredPermissions: ['storage.get'],
        incomingNetworkHosts: [],
        incomingFileEntryId: 'entry-2',
      }),
    ).toEqual({
      isAlreadyApplied: false,
      canOneTapUpdate: false,
      disposition: 'downgrade',
    });
  });
});
