import {
  DesktopPairingQrSchema,
  DesktopProvidersSnapshotSchema,
  PairDesktopConnectionSchema,
  parseSupportedAuthConfig,
  UpdateDesktopConnectionSchema,
} from '../desktopConnections';

describe('desktop connection api schemas', () => {
  test('normalizes local aliases and requires at least one supported update', () => {
    expect(UpdateDesktopConnectionSchema.parse({ alias: '  Work.mac  ' })).toEqual({
      alias: 'Work.mac',
    });
    expect(UpdateDesktopConnectionSchema.parse({ alias: '  ' })).toEqual({ alias: null });
    expect(UpdateDesktopConnectionSchema.parse({ alias: null })).toEqual({ alias: null });
    expect(UpdateDesktopConnectionSchema.parse({ configuredEndpoints: [] })).toEqual({
      configuredEndpoints: [],
    });
    for (const input of [{}, { name: 'Desktop' }, { alias: 'a'.repeat(129) }, { alias: 42 }]) {
      expect(UpdateDesktopConnectionSchema.safeParse(input).success).toBe(false);
    }
  });

  test('does not let QR payloads inject a local connection ID', () => {
    const qr = DesktopPairingQrSchema.parse({
      connectionId: '0ad227b7-d202-4e30-a17d-6f6e22fbf1ef',
      desktopIdentity: '12D3KooWDesktop',
      invitationId: 'invitation',
      invitationSecret: 'secret',
      ips: ['192.168.1.10'],
      name: 'Cherry Studio PC',
      port: 23333,
      protocolVersions: [1],
      t: 'cherry-studio-pair',
      v: 2,
    });

    expect(qr).not.toHaveProperty('connectionId');
  });

  test('accepts 32 ordered QR addresses and rejects a 33rd', () => {
    const ips = Array.from({ length: 32 }, (_, i) => `10.0.0.${i + 1}`);
    const input = {
      desktopIdentity: '12D3KooWDesktop',
      invitationId: 'invitation',
      invitationSecret: 'secret',
      ips,
      name: 'Desktop',
      port: 23333,
      protocolVersions: [1],
      t: 'cherry-studio-pair',
      v: 2,
    };
    expect(DesktopPairingQrSchema.parse(input)).toMatchObject({ v: 2, ips });
    expect(DesktopPairingQrSchema.safeParse({ ...input, ips: [...ips, '10.0.0.33'] }).success).toBe(
      false,
    );
  });

  test('accepts v3 endpoint invitations while keeping local pairing choices out of the QR', () => {
    const endpoints = [
      { host: 'Desktop.Example.com', port: 443, security: 'wss' },
      { host: '2001:db8::2', port: 24444, security: 'ws' },
    ];
    const input = {
      t: 'cherry-studio-pair',
      v: 3,
      name: 'Desktop',
      desktopIdentity: '12D3KooWDesktop',
      invitationId: 'invitation',
      invitationSecret: 'secret',
      protocolVersions: [1],
      endpoints,
      connectionId: '0ad227b7-d202-4e30-a17d-6f6e22fbf1ef',
      capabilities: ['agent'],
    };
    const qr = DesktopPairingQrSchema.parse(input);
    expect(qr).toMatchObject({
      v: 3,
      endpoints: [{ ...endpoints[0], host: 'desktop.example.com' }, endpoints[1]],
    });
    expect(qr).not.toHaveProperty('connectionId');
    expect(qr).not.toHaveProperty('capabilities');
    expect(
      PairDesktopConnectionSchema.parse({ ...qr, capabilities: ['configuration'] }),
    ).toMatchObject({
      v: 3,
      capabilities: ['configuration'],
    });
    expect(
      PairDesktopConnectionSchema.safeParse({ ...qr, capabilities: ['agent', 'agent'] }).success,
    ).toBe(false);
    for (const invalid of [
      [],
      Array.from({ length: 33 }, () => endpoints[0]),
      [{ ...endpoints[0], port: 65536 }],
      [{ ...endpoints[0], security: 'https' }],
      [{ ...endpoints[0], host: 'desktop.example.com/path' }],
    ]) {
      expect(DesktopPairingQrSchema.safeParse({ ...input, endpoints: invalid }).success).toBe(
        false,
      );
    }
  });

  test('bounds v3 endpoints and retains only local pairing options supplied by the caller', () => {
    const endpoints = Array.from({ length: 32 }, (_, i) => ({
      host: `desktop-${i}.example.com`,
      port: 443,
      security: 'wss',
    }));
    const input = {
      desktopIdentity: '12D3KooWDesktop',
      invitationId: 'invitation',
      invitationSecret: 'secret',
      name: 'Desktop',
      protocolVersions: [1],
      t: 'cherry-studio-pair',
      v: 3,
      endpoints,
      capabilities: ['configuration', 'agent'],
      connectionId: '0ad227b7-d202-4e30-a17d-6f6e22fbf1ef',
    };
    expect(PairDesktopConnectionSchema.parse(input)).toEqual(input);
    expect(DesktopPairingQrSchema.parse(input)).not.toHaveProperty('connectionId');
    expect(
      DesktopPairingQrSchema.safeParse({ ...input, endpoints: [...endpoints, endpoints[0]] })
        .success,
    ).toBe(false);
    expect(
      PairDesktopConnectionSchema.safeParse({ ...input, capabilities: ['agent', 'agent'] }).success,
    ).toBe(false);
    expect(PairDesktopConnectionSchema.safeParse({ ...input, capabilities: [] }).success).toBe(
      false,
    );
  });

  test('validates v4 invitations with optional Relay metadata and canonicalizes Relay origins', () => {
    const endpoints = [{ host: 'desktop.example.com', port: 24443, security: 'wss' as const }];
    const targetId = 'a'.repeat(64);
    const base = {
      t: 'cherry-studio-pair' as const,
      v: 4 as const,
      name: 'Desktop',
      desktopIdentity: '12D3KooWDesktop',
      invitationId: 'invitation',
      invitationSecret: 'secret',
      protocolVersions: [1],
    };

    const withDirectAndRelay = {
      ...base,
      endpoints,
      relay: { origin: 'https://RELAY.Example.com:443/', targetId },
      connectionId: '0ad227b7-d202-4e30-a17d-6f6e22fbf1ef',
      capabilities: ['agent'],
    };
    const parsedQr = DesktopPairingQrSchema.parse(withDirectAndRelay);
    expect(parsedQr).toEqual({
      ...base,
      endpoints,
      relay: { origin: 'https://relay.example.com', targetId },
    });
    expect(parsedQr).not.toHaveProperty('connectionId');
    expect(parsedQr).not.toHaveProperty('capabilities');
    expect(
      PairDesktopConnectionSchema.parse({
        ...withDirectAndRelay,
        capabilities: ['configuration', 'agent'],
      }),
    ).toEqual({
      ...base,
      endpoints,
      relay: { origin: 'https://relay.example.com', targetId },
      connectionId: '0ad227b7-d202-4e30-a17d-6f6e22fbf1ef',
      capabilities: ['configuration', 'agent'],
    });

    const relayOnly = {
      ...base,
      endpoints: [],
      relay: { origin: 'https://relay.example.com', targetId },
    };
    expect(DesktopPairingQrSchema.parse(relayOnly)).toEqual(relayOnly);

    for (const invalid of [
      { ...base, endpoints: [] },
      { ...base, endpoints: [], relay: { origin: 'http://relay.example.com', targetId } },
      {
        ...base,
        endpoints: [],
        relay: { origin: 'https://user:secret@relay.example.com', targetId },
      },
      { ...base, endpoints: [], relay: { origin: 'https://relay.example.com/v1', targetId } },
      {
        ...base,
        endpoints: [],
        relay: { origin: 'https://relay.example.com', targetId, hostKey: 'b'.repeat(64) },
      },
    ]) {
      expect(DesktopPairingQrSchema.safeParse(invalid).success).toBe(false);
    }
  });

  test('preserves desktop provider and model registry metadata', () => {
    const snapshot = DesktopProvidersSnapshotSchema.parse({
      providers: [
        {
          apiKeys: [{ id: 'key-1', isEnabled: true, key: 'secret' }],
          authConfig: { required: true, type: 'api-key' },
          authMethods: ['api-key'],
          authOptional: false,
          authType: 'api-key',
          defaultChatEndpoint: 'openai-chat-completions',
          id: 'openai-work',
          isEnabled: true,
          models: [
            {
              apiModelId: 'deployment-gpt-5',
              capabilities: [],
              id: 'openai-work::deployment-gpt-5',
              isDeprecated: true,
              isEnabled: false,
              isHidden: true,
              presetModelId: 'gpt-5',
              providerId: 'openai-work',
            },
          ],
          name: 'OpenAI Work',
          presetProviderId: 'openai',
          reportsActualCost: true,
        },
      ],
      version: 1,
    });

    expect(snapshot.providers[0]).toMatchObject({
      authMethods: ['api-key'],
      authOptional: false,
      authType: 'api-key',
      isEnabled: true,
      presetProviderId: 'openai',
      reportsActualCost: true,
    });
    expect(snapshot.providers[0]?.models[0]).toMatchObject({
      isDeprecated: true,
      isEnabled: false,
      isHidden: true,
      modelId: 'deployment-gpt-5',
      presetModelId: 'gpt-5',
    });
  });

  test('retains unsupported OAuth metadata without treating it as mobile auth config', () => {
    const snapshot = DesktopProvidersSnapshotSchema.parse({
      providers: [
        {
          apiKeys: [],
          authConfig: { type: 'oauth' },
          authMethods: ['oauth'],
          authType: 'oauth',
          id: 'openai-codex',
          models: [],
          name: 'OpenAI Codex',
        },
      ],
      version: 1,
    });

    expect(snapshot.providers[0]).toMatchObject({
      authMethods: ['oauth'],
      authType: 'oauth',
    });
    expect(parseSupportedAuthConfig(snapshot.providers[0]?.authConfig)).toBeNull();
  });
  test('drops desktop OAuth secrets while deriving eligibility from authConfig when authType is absent', () => {
    const snapshot = DesktopProvidersSnapshotSchema.parse({
      version: 1,
      providers: [
        {
          id: 'cherryin',
          name: 'CherryIN',
          models: [],
          apiKeys: [{ id: 'model', key: 'model-key', isEnabled: true }],
          authConfig: {
            type: 'oauth',
            accessToken: 'desktop-access',
            refreshToken: 'desktop-refresh',
          },
        },
      ],
    });
    expect(snapshot.providers[0]).toMatchObject({ authType: 'oauth', authConfig: null });
    expect(JSON.stringify(snapshot)).not.toContain('desktop-access');
    expect(JSON.stringify(snapshot)).not.toContain('desktop-refresh');
    expect(snapshot.providers[0]?.apiKeys[0]?.key).toBe('model-key');
  });
});
