import { requireOptionalNativeModule } from 'expo';

export type WechatPayRequest = Readonly<{
  appId: string;
  partnerId: string;
  prepayId: string;
  packageValue: string;
  nonceStr: string;
  timeStamp: string;
  sign: string;
}>;

export type WechatPayNativeResult =
  | Readonly<{ status: 'ok' }>
  | Readonly<{ status: 'cancelled' }>
  | Readonly<{ status: 'not_installed' }>
  | Readonly<{ status: 'returned_without_callback' }>
  | Readonly<{ status: 'failed'; errCode?: number }>;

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
  pay(input: WechatPayRequest): Promise<WechatPayNativeResult>;
  launchMiniProgram?(input: WechatMiniProgramRequest): Promise<WechatMiniProgramNativeResult>;
};

export function getNativeWechatPay(): NativeWechatPay | null {
  const native = requireOptionalNativeModule<NativeWechatPay>('WechatPay');
  return native &&
    native.apiVersion === 1 &&
    typeof native.isWechatInstalled === 'function' &&
    typeof native.pay === 'function'
    ? native
    : null;
}
