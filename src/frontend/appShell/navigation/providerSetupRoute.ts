import { readInternalHref } from '@/frontend/utils/internalHref';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import {
  ProviderConfigurationIssueSchema,
  type ProviderConfigurationIssue,
} from '@/shared/contracts/providers';

export type ProviderSetupRouteParamsInput = {
  returnTo?: string | string[];
};

/** Opt-in for dedicated first-use route adapters, not an ordinary settings URL parameter. */
export type FirstUseSetupIntent = 'chat';

/** Day-to-day provider setup never enters the first-use onboarding stack. */
export function providerSetupHref(returnTo: string) {
  return {
    params: { returnTo },
    pathname: '/settings/provider/catalog' as const,
  };
}

/** Accepts internal hrefs only; schemes, protocol-relative URLs, and fragments fail closed. */
export function readProviderSetupReturnTo(
  value: ProviderSetupRouteParamsInput['returnTo'],
): string | undefined {
  return readInternalHref(value);
}

type ProviderTarget = { providerId: string; providerName?: string; returnTo?: string };
type ConnectionTarget = Partial<ProviderTarget> & {
  intent?: 'sync' | 'enable';
  issue?: ProviderConfigurationIssue;
};
type ProviderParams = Partial<
  Record<
    keyof ConnectionTarget | 'mode' | 'enableProvider' | 'autoEnable' | 'openSync' | 'presetId',
    string | string[]
  >
>;

export function parseProviderRoute(params: ProviderParams) {
  const field = (key: keyof ProviderParams) => getSingleRouteParam(params[key]);
  return {
    providerId: field('providerId'),
    providerName: field('providerName'),
    autoEnable: field('autoEnable') === 'true',
    openSync: field('openSync') === 'true',
    presetId: field('presetId'),
    mode: field('mode') === 'sync' ? 'sync' : 'manual',
    intent: field('intent') === 'sync' ? 'sync' : 'enable',
    enableProvider: field('enableProvider') === 'true',
    issue: ProviderConfigurationIssueSchema.safeParse(field('issue')).data,
    returnTo: readProviderSetupReturnTo(params.returnTo),
  } as const;
}

export const providerRoutes = {
  detail({
    autoEnable,
    openSync,
    ...params
  }: ProviderTarget & { presetId?: string; autoEnable?: boolean; openSync?: boolean }) {
    return {
      pathname: '/settings/provider/[providerId]',
      params: {
        ...params,
        ...(autoEnable && { autoEnable: 'true' }),
        ...(openSync && { openSync: 'true' }),
      },
    } as const;
  },
  returnTo(providerId: string) {
    return `/settings/provider/${encodeURIComponent(providerId)}`;
  },
  configure(params: ConnectionTarget = {}, firstUse?: FirstUseSetupIntent) {
    return {
      pathname: firstUse === 'chat' ? '/onboarding/connection' : '/settings/provider/new',
      params,
    } as const;
  },
  addModels({
    enableProvider,
    ...params
  }: ProviderTarget & { mode: 'manual' | 'sync'; enableProvider?: boolean }) {
    return {
      pathname: '/settings/provider/[providerId]/model-add',
      params: { ...params, ...(enableProvider && { enableProvider: 'true' }) },
    } as const;
  },
  model(params: { providerId: string; modelId: string }) {
    return { pathname: '/settings/provider/[providerId]/model', params } as const;
  },
  desktop(params: { connectionId?: string; returnTo?: string }) {
    return { pathname: '/settings/provider/desktop-sync', params } as const;
  },
};
