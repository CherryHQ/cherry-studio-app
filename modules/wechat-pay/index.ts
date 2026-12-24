import { requireOptionalNativeModule } from 'expo';

export type WechatMiniProgramRequest = Readonly<{
  appId: string;
  userName: string;
  path: string;
  miniprogramType?: number;
}>;

export type WechatMiniProgramNativeResult =
  | Readonly<{ status: 'opened' }>
  | Readonly<{ status: 'not_installed' }>
  | Readonly<{ status: 'failed' }>;

export type NativeWechatPay = {
  readonly apiVersion: number;
  isWechatInstalled(appId?: string | null): Promise<boolean>;
  launchMiniProgram(input: WechatMiniProgramRequest): Promise<WechatMiniProgramNativeResult>;
};

export function getNativeWechatPay(): NativeWechatPay | null {
  const native = requireOptionalNativeModule<NativeWechatPay>('WechatPay');
  return native &&
    native.apiVersion === 1 &&
    typeof native.isWechatInstalled === 'function' &&
    typeof native.launchMiniProgram === 'function'
    ? native
    : null;
}
