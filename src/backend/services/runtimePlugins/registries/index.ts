import { createHttpClient } from '@/backend/services/http';
import { regionalOrder, type NetworkRegion } from '@/backend/services/region';
import { raceAbort } from '@/backend/utils/raceAbort';
import { RuntimePluginError } from '@/shared/contracts/runtimePlugins';

const registries = {
  npm: {
    domestic: 'https://registry.npmmirror.com/',
    global: 'https://registry.npmjs.org/',
    probe: 'npm',
  },
  pip: {
    domestic: 'https://mirrors.tuna.tsinghua.edu.cn/pypi/web/simple/',
    global: 'https://pypi.org/simple/',
    probe: 'pip/',
  },
} as const;

/** Resolve before spawning the installer. Trying another source after scripts start may repeat writes. */
export async function selectRegistry(
  manager: keyof typeof registries,
  getRegion: () => Promise<NetworkRegion | null>,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const region = await raceAbort(getRegion(), signal);
  const { domestic, global, probe } = registries[manager];
  for (const baseUrl of regionalOrder(region, domestic, global)) {
    signal.throwIfAborted();
    try {
      const client = createHttpClient({
        baseUrl,
        serviceName: 'RuntimePlugins',
        operation: 'probeRegistry',
        timeoutMs: 3000,
      });
      const response = await client.request({
        method: 'HEAD',
        path: '/' + probe,
        credentials: 'omit',
        redirect: 'error',
        signal,
      });
      signal.throwIfAborted();
      if (response.status === 200) return baseUrl;
    } catch {
      signal.throwIfAborted();
    }
  }
  throw new RuntimePluginError('download');
}
