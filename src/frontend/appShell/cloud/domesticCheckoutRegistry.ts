import { getLegalLinkUrl } from '@/frontend/utils/legalLinks';
import { openAlipayAppUrl } from '@/frontend/utils/openExternalUrl';
import type {
  CloudAlipayCreatePurchaseInput,
  CloudAlipayPurchase,
  CloudAlipayQuote,
  CloudModule,
  CloudWechatCreatePurchaseInput,
  CloudWechatPayParams,
  CloudWechatPurchase,
  CloudWechatQuote,
} from '@/shared/contracts/cloud';

import {
  getNativeWechatPay,
  type NativeWechatPay,
  type WechatPayRequest,
} from '../../../../modules/wechat-pay';
import { isNativeWechatPayAvailable } from './storeBillingClient';

export type DomesticCheckoutMethod = 'alipay_app' | 'wechat_app';

export const DOMESTIC_CHECKOUT_METHODS: readonly DomesticCheckoutMethod[] = [
  'alipay_app',
  'wechat_app',
];

export function isDomesticCheckoutMethod(
  method: string | undefined,
): method is DomesticCheckoutMethod {
  return method === 'alipay_app' || method === 'wechat_app';
}

export type DomesticCheckoutQuote = CloudAlipayQuote | CloudWechatQuote;
export type DomesticCheckoutPurchase = CloudAlipayPurchase | CloudWechatPurchase;

export type DomesticCheckoutCloud = Pick<
  CloudModule,
  | 'getAlipayQuote'
  | 'createAlipayPurchase'
  | 'getAlipayPurchase'
  | 'checkAlipayPurchase'
  | 'refreshAlipayPurchase'
  | 'cancelAlipayPurchase'
  | 'getWechatQuote'
  | 'createWechatPurchase'
  | 'getWechatPurchase'
  | 'checkWechatPurchase'
  | 'refreshWechatPurchase'
  | 'cancelWechatPurchase'
  | 'refresh'
  | 'refreshProvider'
> &
  Partial<Pick<CloudModule, 'getState'>>;

export type DomesticCreatePurchaseInput =
  | CloudAlipayCreatePurchaseInput
  | CloudWechatCreatePurchaseInput;

export type DomesticCheckoutEndpoints<
  TQuote extends DomesticCheckoutQuote = DomesticCheckoutQuote,
  TPurchase extends DomesticCheckoutPurchase = DomesticCheckoutPurchase,
  TCreateInput extends DomesticCreatePurchaseInput = DomesticCreatePurchaseInput,
> = Readonly<{
  getQuote?: (planId: string, flowId?: string) => Promise<TQuote>;
  createPurchase?: (input: TCreateInput) => Promise<TPurchase>;
  getPurchase?: (purchaseId: string) => Promise<TPurchase>;
  checkPurchase?: (purchaseId: string) => Promise<TPurchase>;
  refreshPurchase?: (purchaseId: string) => Promise<TPurchase>;
  cancelPurchase?: (purchaseId: string) => Promise<TPurchase>;
}>;

export type DomesticLogPhase =
  | 'load_quote'
  | 'submit_purchase'
  | 'resume_purchase'
  | 'launch_from_purchase'
  | 'refresh_purchase'
  | 'validate_link'
  | 'open_url'
  | 'invoke_sdk'
  | 'settle_conflict'
  | 'cancel_conflict'
  | 'check_return';

export type DomesticCheckoutLogFailure = (entry: {
  operation: string;
  phase: DomesticLogPhase;
  reasonCode: string;
  code?: string;
  status?: number;
  requestId?: string;
  outcome?: string;
}) => void;

export type DomesticNotInstalledStatus = 'alipay_not_installed' | 'wechat_not_installed';

export type DomesticLaunchResult<
  TPurchase extends DomesticCheckoutPurchase = DomesticCheckoutPurchase,
  TNotInstalled extends DomesticNotInstalledStatus = DomesticNotInstalledStatus,
> = Readonly<
  | { status: 'opened'; purchase: TPurchase; checkImmediately?: boolean }
  | { status: 'sdk_succeeded'; purchase: TPurchase }
  | { status: 'resume'; purchase: TPurchase }
  | { status: 'cancelled'; purchase?: TPurchase }
  | { status: 'agreements_required' }
  | { status: 'quote_expired' }
  | { status: TNotInstalled }
  | { status: 'already_active'; reason?: string }
  | { status: 'paid' }
  | { status: 'failed'; code?: string }
>;

export type DomesticCheckoutI18nKeys = Readonly<{
  loadingQuote: string;
  firstCycleLabel: string;
  renewalLabel: string;
  paymentMethodLabel: string;
  confirmAndPay: string;
  consent: string;
  consentWithLinks: string;
  agreementsUnavailable: string;
  resumeNotice: string;
  checkPaymentNow: string;
  reopenApp: string;
  checkingPayment: string;
  checkingPaymentHint: string;
  paymentNotConfirmed: string;
  paymentNotConfirmedHint: string;
  waitingForPayment: string;
  waitingForPaymentHint: string;
  confirmingTimeout: string;
  quoteExpired: string;
  appUnavailable: string;
  paymentCancelled?: string;
}>;

export type DomesticCheckoutDriver<
  TQuote extends DomesticCheckoutQuote = DomesticCheckoutQuote,
  TPurchase extends DomesticCheckoutPurchase = DomesticCheckoutPurchase,
  TNotInstalled extends DomesticNotInstalledStatus = DomesticNotInstalledStatus,
  TCreateInput extends DomesticCreatePurchaseInput = DomesticCreatePurchaseInput,
> = Readonly<{
  method: DomesticCheckoutMethod;
  channelLabelKey: string;
  serviceName: 'AlipayCheckout' | 'WechatCheckout';
  logFailedMessage: string;
  operationPrefix: 'alipay' | 'wechat';
  uuidErrorLabel: 'Alipay' | 'WeChat Pay';
  testIdPrefix: 'alipay-checkout' | 'wechat-checkout';
  supportsPendingOrderResumeOnPlan: boolean;
  keepPendingOnPanelHide: boolean;
  persistPendingReturn: boolean;
  returnPollUsesGetAfterCheck: boolean;
  triggerReturnCheckOnSdkReturn: boolean;
  errorCodes: Readonly<{
    purchaseConflict: string;
    quoteExpired: string;
    purchaseNotRefreshable: string;
  }>;
  mapErrorCodeToI18nKey: (code: string | undefined) => string | undefined;
  i18n: DomesticCheckoutI18nKeys;
  isAvailable: (platform: string) => boolean;
  canStart: (cloud: DomesticCheckoutCloud) => boolean;
  canCheckReturn: (cloud: DomesticCheckoutCloud) => boolean;
  getEndpoints: (
    cloud: DomesticCheckoutCloud,
  ) => DomesticCheckoutEndpoints<TQuote, TPurchase, TCreateInput>;
  getPurchaseId: (purchase: TPurchase) => string;
  isAwaitingPayment: (purchase: TPurchase) => boolean;
  isSignedAwaitingDebit: (purchase: TPurchase) => boolean;
  isClosedStatus: (status: string) => boolean;
  isInProgressStatus: (status: string) => boolean;
  isReviewStatus: (status: string) => boolean;
  isRevokedStatus: (status: string) => boolean;
  getFailureCode: (purchase: TPurchase) => string | undefined;
  getQuoteAgreementLinks: (
    quote: TQuote,
    language?: string,
  ) => Readonly<{ serviceTermsUrl?: string; renewalTermsUrl?: string }>;
  hasValidAgreements: (quote: TQuote) => boolean;
  buildCreatePurchaseInput: (params: {
    planId: string;
    quote: TQuote;
    flowId?: string;
  }) => TCreateInput;
  hasLaunchablePayload: (purchase: TPurchase) => boolean;
  classifyNonLaunchablePurchase: (purchase: TPurchase) => string;
  checkBeforeCreate?: (params: {
    signal?: AbortSignal;
    logFailure: DomesticCheckoutLogFailure;
  }) => Promise<DomesticLaunchResult<TPurchase, TNotInstalled> | undefined>;
  triggerLaunch: (params: {
    purchase: TPurchase;
    signal?: AbortSignal;
    markReturnPending?: (purchase: TPurchase) => unknown;
    clearReturnPending?: (token?: unknown) => void;
    logFailure: DomesticCheckoutLogFailure;
  }) => Promise<DomesticLaunchResult<TPurchase, TNotInstalled>>;
}>;

const ALIPAY_I18N: DomesticCheckoutI18nKeys = {
  loadingQuote: 'cloud.alipay.loadingQuote',
  firstCycleLabel: 'cloud.alipay.firstCycleLabel',
  renewalLabel: 'cloud.alipay.renewalLabel',
  paymentMethodLabel: 'cloud.alipay.paymentMethodLabel',
  confirmAndPay: 'cloud.alipay.confirmAndPay',
  consent: 'cloud.alipay.consent',
  consentWithLinks: 'cloud.alipay.consentWithLinks',
  agreementsUnavailable: 'cloud.alipay.agreementsUnavailable',
  resumeNotice: 'cloud.alipay.resumeNotice',
  checkPaymentNow: 'cloud.alipay.checkPaymentNow',
  reopenApp: 'cloud.alipay.reopenAlipay',
  checkingPayment: 'cloud.alipay.checkingPayment',
  checkingPaymentHint: 'cloud.alipay.checkingPaymentHint',
  paymentNotConfirmed: 'cloud.alipay.paymentNotConfirmed',
  paymentNotConfirmedHint: 'cloud.alipay.paymentNotConfirmedHint',
  waitingForPayment: 'cloud.alipay.waitingForPayment',
  waitingForPaymentHint: 'cloud.alipay.waitingForPaymentHint',
  confirmingTimeout: 'cloud.alipay.confirmingTimeout',
  quoteExpired: 'cloud.alipay.quoteExpired',
  appUnavailable: 'cloud.alipay.appUnavailable',
};

const WECHAT_I18N: DomesticCheckoutI18nKeys = {
  loadingQuote: 'cloud.wechat.loadingQuote',
  firstCycleLabel: 'cloud.wechat.firstCycleLabel',
  renewalLabel: 'cloud.wechat.renewalLabel',
  paymentMethodLabel: 'cloud.wechat.paymentMethodLabel',
  confirmAndPay: 'cloud.wechat.confirmAndPay',
  consent: 'cloud.wechat.consent',
  consentWithLinks: 'cloud.wechat.consentWithLinks',
  agreementsUnavailable: 'cloud.wechat.agreementsUnavailable',
  resumeNotice: 'cloud.wechat.resumeNotice',
  checkPaymentNow: 'cloud.wechat.checkPaymentNow',
  reopenApp: 'cloud.wechat.reopenWechat',
  checkingPayment: 'cloud.wechat.checkingPayment',
  checkingPaymentHint: 'cloud.wechat.checkingPaymentHint',
  paymentNotConfirmed: 'cloud.wechat.paymentNotConfirmed',
  paymentNotConfirmedHint: 'cloud.wechat.paymentNotConfirmedHint',
  waitingForPayment: 'cloud.wechat.waitingForPayment',
  waitingForPaymentHint: 'cloud.wechat.waitingForPaymentHint',
  confirmingTimeout: 'cloud.wechat.confirmingTimeout',
  quoteExpired: 'cloud.wechat.quoteExpired',
  appUnavailable: 'cloud.wechat.appUnavailable',
  paymentCancelled: 'cloud.wechat.paymentCancelled',
};

function mapAlipayErrorCodeToI18nKey(code: string | undefined): string | undefined {
  switch (code) {
    case 'ALIPAY_LAUNCH_FAILED':
      return 'cloud.billing.checkoutFailed';
    case 'ALIPAY_QUOTE_EXPIRED':
      return 'cloud.alipay.quoteExpired';
    case 'ALIPAY_CONTACT_REQUIRED':
      return 'cloud.alipay.contactRequired';
    case 'ALIPAY_AGREEMENT_UNAVAILABLE':
      return 'cloud.alipay.agreementsUnavailable';
    case 'ALIPAY_PLAN_NOT_PURCHASABLE':
      return 'cloud.alipay.planUnavailable';
    case 'ALIPAY_PURCHASE_CONFLICT':
    case 'ALIPAY_PURCHASE_NOT_CANCELLABLE':
    case 'ALIPAY_PURCHASE_NOT_REFRESHABLE':
    case 'ALIPAY_PURCHASE_CHANNEL_MISMATCH':
      return 'cloud.alipay.pendingOrderConflict';
    case 'ALIPAY_ACQUISITION_PAUSED':
    case 'ALIPAY_CHANNEL_NOT_READY':
    case 'ALIPAY_CHECKOUT_UNAVAILABLE':
      return 'cloud.alipay.checkoutUnavailable';
    default:
      return undefined;
  }
}

function mapWechatErrorCodeToI18nKey(code: string | undefined): string | undefined {
  switch (code) {
    case 'WECHAT_LAUNCH_FAILED':
    case 'WECHAT_SDK_UNAVAILABLE':
      return 'cloud.billing.checkoutFailed';
    case 'WECHAT_QUOTE_EXPIRED':
      return 'cloud.wechat.quoteExpired';
    case 'WECHAT_CONTACT_REQUIRED':
      return 'cloud.wechat.contactRequired';
    case 'WECHAT_AGREEMENT_UNAVAILABLE':
      return 'cloud.wechat.agreementsUnavailable';
    case 'WECHAT_PLAN_NOT_PURCHASABLE':
      return 'cloud.wechat.planUnavailable';
    case 'WECHAT_PURCHASE_CONFLICT':
    case 'WECHAT_PURCHASE_NOT_CANCELLABLE':
    case 'WECHAT_PURCHASE_NOT_REFRESHABLE':
    case 'WECHAT_PURCHASE_CHANNEL_MISMATCH':
      return 'cloud.wechat.pendingOrderConflict';
    case 'WECHAT_ACQUISITION_PAUSED':
    case 'WECHAT_CHANNEL_NOT_READY':
    case 'WECHAT_CHECKOUT_UNAVAILABLE':
      return 'cloud.wechat.checkoutUnavailable';
    default:
      return undefined;
  }
}

function classifyLaunchLinkProtocol(link: string) {
  let parsed: URL;
  try {
    parsed = new URL(link.trim());
  } catch {
    return 'invalid_url' as const;
  }
  switch (parsed.protocol) {
    case 'alipays:':
      return 'alipays' as const;
    case 'alipay:':
      return 'unexpected_protocol_alipay' as const;
    case 'https:':
      return 'unexpected_protocol_https' as const;
    case 'http:':
      return 'unexpected_protocol_http' as const;
    default:
      return 'unexpected_protocol_other' as const;
  }
}

export function isHttpsUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

const CHERRY_WECHAT_MOBILE_APP_ID = 'wxb1a6c820ef28b26b';

function resolveWechatMobileAppId(appid?: string): string {
  return appid ?? (process.env.EXPO_PUBLIC_WECHAT_APP_ID?.trim() || CHERRY_WECHAT_MOBILE_APP_ID);
}

function toWechatPayRequest(params: CloudWechatPayParams): WechatPayRequest {
  return {
    appId: params.appid,
    partnerId: params.partnerid,
    prepayId: params.prepayid,
    packageValue: params.package,
    nonceStr: params.noncestr,
    timeStamp: params.timestamp,
    sign: params.sign,
  };
}

export function createAlipayCheckoutDriver({
  openAlipayUrl = openAlipayAppUrl,
}: {
  openAlipayUrl?: typeof openAlipayAppUrl;
} = {}): DomesticCheckoutDriver<
  CloudAlipayQuote,
  CloudAlipayPurchase,
  'alipay_not_installed',
  CloudAlipayCreatePurchaseInput
> {
  return {
    method: 'alipay_app',
    channelLabelKey: 'cloud.billing.channelAlipayApp',
    serviceName: 'AlipayCheckout',
    logFailedMessage: 'Alipay checkout failed',
    operationPrefix: 'alipay',
    uuidErrorLabel: 'Alipay',
    testIdPrefix: 'alipay-checkout',
    supportsPendingOrderResumeOnPlan: true,
    keepPendingOnPanelHide: true,
    persistPendingReturn: false,
    returnPollUsesGetAfterCheck: false,
    triggerReturnCheckOnSdkReturn: false,
    errorCodes: {
      purchaseConflict: 'ALIPAY_PURCHASE_CONFLICT',
      quoteExpired: 'ALIPAY_QUOTE_EXPIRED',
      purchaseNotRefreshable: 'ALIPAY_PURCHASE_NOT_REFRESHABLE',
    },
    mapErrorCodeToI18nKey: mapAlipayErrorCodeToI18nKey,
    i18n: ALIPAY_I18N,
    isAvailable: () => true,
    canStart: (cloud) => Boolean(cloud.getAlipayQuote && cloud.createAlipayPurchase),
    canCheckReturn: (cloud) => Boolean(cloud.checkAlipayPurchase || cloud.getAlipayPurchase),
    getEndpoints: (cloud) => ({
      getQuote: cloud.getAlipayQuote?.bind(cloud),
      createPurchase: cloud.createAlipayPurchase?.bind(cloud),
      getPurchase: cloud.getAlipayPurchase?.bind(cloud),
      checkPurchase: cloud.checkAlipayPurchase?.bind(cloud),
      refreshPurchase: cloud.refreshAlipayPurchase?.bind(cloud),
      cancelPurchase: cloud.cancelAlipayPurchase?.bind(cloud),
    }),
    getPurchaseId: (purchase) => purchase.purchase_id,
    isAwaitingPayment: (purchase) => purchase.status === 'awaiting_payment',
    isSignedAwaitingDebit: () => false,
    isClosedStatus: (status) => status === 'closed' || status === 'create_rejected',
    isInProgressStatus: (status) =>
      ['reserved', 'creating', 'create_unknown', 'awaiting_customer'].includes(status),
    isReviewStatus: () => false,
    isRevokedStatus: () => false,
    getFailureCode: (purchase) => purchase.reason,
    getQuoteAgreementLinks: (quote) => ({
      serviceTermsUrl: quote.agreement_documents?.service_terms_url,
      renewalTermsUrl: quote.agreement_documents?.renewal_terms_url,
    }),
    hasValidAgreements: (quote) =>
      isHttpsUrl(quote.agreement_documents?.service_terms_url) &&
      isHttpsUrl(quote.agreement_documents?.renewal_terms_url),
    buildCreatePurchaseInput: ({ planId, quote, flowId }) => ({
      planId,
      quoteVersion: quote.quote_version,
      offerType: quote.offer_type,
      flowId: flowId ?? quote.flow_id,
    }),
    hasLaunchablePayload: (purchase) =>
      purchase.status === 'awaiting_payment' &&
      purchase.link_status !== 'expired' &&
      Boolean(purchase.alipay_launch_link),
    classifyNonLaunchablePurchase: (purchase) => {
      if (purchase.status !== 'awaiting_payment') return 'status_not_launchable';
      if (!purchase.alipay_launch_link) return 'missing_launch_link';
      if (purchase.link_status === 'expired') return 'link_expired';
      if (purchase.link_status === 'unavailable') return 'link_unavailable';
      return 'not_launchable';
    },
    async triggerLaunch({ purchase, signal, markReturnPending, clearReturnPending, logFailure }) {
      const link = purchase.alipay_launch_link;
      if (!link) return { status: 'failed' };
      signal?.throwIfAborted();
      const pendingToken = markReturnPending?.(purchase);
      try {
        const opened = await openAlipayUrl(link);
        signal?.throwIfAborted();
        if (opened === 'opened') return { status: 'opened', purchase };
        clearReturnPending?.(pendingToken);
        logFailure({
          operation: 'alipay.launch',
          phase: 'open_url',
          reasonCode: 'app_unavailable',
        });
        return { status: 'alipay_not_installed' };
      } catch (error) {
        clearReturnPending?.(pendingToken);
        if (signal?.aborted) throw error;
        const protocol = classifyLaunchLinkProtocol(link);
        if (protocol !== 'alipays') {
          logFailure({
            operation: 'alipay.launch',
            phase: 'validate_link',
            reasonCode: protocol,
            code: 'ALIPAY_LAUNCH_FAILED',
          });
        } else {
          logFailure({
            operation: 'alipay.launch',
            phase: 'open_url',
            reasonCode: 'open_url_rejected',
            code: 'ALIPAY_LAUNCH_FAILED',
          });
        }
        return { status: 'failed', code: 'ALIPAY_LAUNCH_FAILED' };
      }
    },
  };
}

export function createWechatCheckoutDriver({
  getNativeWechatPay: resolveNativeWechatPay = getNativeWechatPay,
}: {
  getNativeWechatPay?: () => NativeWechatPay | null;
} = {}): DomesticCheckoutDriver<
  CloudWechatQuote,
  CloudWechatPurchase,
  'wechat_not_installed',
  CloudWechatCreatePurchaseInput
> {
  return {
    method: 'wechat_app',
    channelLabelKey: 'cloud.billing.channelWechatApp',
    serviceName: 'WechatCheckout',
    logFailedMessage: 'WeChat Pay checkout failed',
    operationPrefix: 'wechat',
    uuidErrorLabel: 'WeChat Pay',
    testIdPrefix: 'wechat-checkout',
    supportsPendingOrderResumeOnPlan: true,
    keepPendingOnPanelHide: true,
    persistPendingReturn: true,
    returnPollUsesGetAfterCheck: true,
    triggerReturnCheckOnSdkReturn: true,
    errorCodes: {
      purchaseConflict: 'WECHAT_PURCHASE_CONFLICT',
      quoteExpired: 'WECHAT_QUOTE_EXPIRED',
      purchaseNotRefreshable: 'WECHAT_PURCHASE_NOT_REFRESHABLE',
    },
    mapErrorCodeToI18nKey: mapWechatErrorCodeToI18nKey,
    i18n: WECHAT_I18N,
    isAvailable: isNativeWechatPayAvailable,
    canStart: (cloud) => Boolean(cloud.getWechatQuote && cloud.createWechatPurchase),
    canCheckReturn: (cloud) => Boolean(cloud.checkWechatPurchase || cloud.getWechatPurchase),
    getEndpoints: (cloud) => ({
      getQuote: cloud.getWechatQuote?.bind(cloud),
      createPurchase: cloud.createWechatPurchase?.bind(cloud),
      getPurchase: cloud.getWechatPurchase?.bind(cloud),
      checkPurchase: cloud.checkWechatPurchase?.bind(cloud),
      refreshPurchase: cloud.refreshWechatPurchase?.bind(cloud),
      cancelPurchase: cloud.cancelWechatPurchase?.bind(cloud),
    }),
    getPurchaseId: (purchase) => purchase.id,
    isAwaitingPayment: (purchase) =>
      !purchase.signed && (purchase.status === 'awaiting_sign' || purchase.status === 'pending'),
    isSignedAwaitingDebit: (purchase) =>
      Boolean(
        purchase.signed && (purchase.status === 'awaiting_sign' || purchase.status === 'pending'),
      ),
    isClosedStatus: (status) => status === 'failed',
    isInProgressStatus: (status) => status === 'awaiting_sign' || status === 'pending',
    isReviewStatus: (status) => status === 'review',
    isRevokedStatus: (status) => status === 'revoked',
    getFailureCode: (purchase) => purchase.failure_code,
    getQuoteAgreementLinks: (quote, language) => ({
      serviceTermsUrl: getLegalLinkUrl('subscriptionTerms', {
        region: 'cn',
        currency: 'CNY',
        language,
      }),
      renewalTermsUrl: quote.agreement_url,
    }),
    hasValidAgreements: (quote) => isHttpsUrl(quote.agreement_url),
    buildCreatePurchaseInput: ({ planId, quote }) => ({
      planId,
      revision: quote.revision,
      amountFen: quote.amount_fen,
      quoteVersion: quote.quote_version,
      offerType: quote.offer_type,
      agreementUrl: quote.agreement_url ?? '',
      ...(typeof resolveNativeWechatPay()?.launchMiniProgram === 'function' && {
        checkoutMode: 'app_entrust' as const,
      }),
    }),
    hasLaunchablePayload: (purchase) =>
      !purchase.signed &&
      ((purchase.status === 'awaiting_sign' && Boolean(purchase.app_entrust)) ||
        (purchase.status === 'pending' && Boolean(purchase.app_pay))),
    classifyNonLaunchablePurchase: (purchase) => {
      if (purchase.status !== 'awaiting_sign' && purchase.status !== 'pending') {
        return 'status_not_launchable';
      }
      if (!purchase.app_entrust && !purchase.app_pay) return 'missing_pay_params';
      return 'not_launchable';
    },
    async checkBeforeCreate({ signal, logFailure }) {
      signal?.throwIfAborted();
      const native = resolveNativeWechatPay();
      if (!native) {
        logFailure({
          operation: 'wechat.launch',
          phase: 'invoke_sdk',
          reasonCode: 'sdk_unavailable',
          code: 'WECHAT_SDK_UNAVAILABLE',
        });
        return { status: 'failed', code: 'WECHAT_SDK_UNAVAILABLE' };
      }
      try {
        const installed = await native.isWechatInstalled(null);
        signal?.throwIfAborted();
        if (!installed) {
          logFailure({
            operation: 'wechat.launch',
            phase: 'invoke_sdk',
            reasonCode: 'app_unavailable',
          });
          return { status: 'wechat_not_installed' };
        }
      } catch (error) {
        if (signal?.aborted) throw error;
      }
      return undefined;
    },
    async triggerLaunch({ purchase, signal, markReturnPending, clearReturnPending, logFailure }) {
      const entrust = purchase.app_entrust;
      if (entrust) {
        signal?.throwIfAborted();
        const native = resolveNativeWechatPay();
        if (!native?.launchMiniProgram) {
          logFailure({
            operation: 'wechat.launch',
            phase: 'invoke_sdk',
            reasonCode: 'sdk_unavailable',
            code: 'WECHAT_SDK_UNAVAILABLE',
          });
          return { status: 'failed', code: 'WECHAT_SDK_UNAVAILABLE' };
        }

        const pendingToken = markReturnPending?.(purchase);
        try {
          const sdkResult = await native.launchMiniProgram({
            appId: resolveWechatMobileAppId(entrust.appid),
            userName: entrust.miniprogram_username,
            path: entrust.miniprogram_path,
            miniprogramType: entrust.miniprogram_type,
          });
          signal?.throwIfAborted();
          switch (sdkResult.status) {
            case 'opened':
              return { status: 'opened', purchase };
            case 'not_installed':
              clearReturnPending?.(pendingToken);
              logFailure({
                operation: 'wechat.launch',
                phase: 'invoke_sdk',
                reasonCode: 'app_unavailable',
              });
              return { status: 'wechat_not_installed' };
            case 'failed':
              clearReturnPending?.(pendingToken);
              logFailure({
                operation: 'wechat.launch',
                phase: 'invoke_sdk',
                reasonCode: 'sdk_failed',
                code: 'WECHAT_LAUNCH_FAILED',
              });
              return { status: 'failed', code: 'WECHAT_LAUNCH_FAILED' };
          }
        } catch (error) {
          if (signal?.aborted) throw error;
          clearReturnPending?.(pendingToken);
          logFailure({
            operation: 'wechat.launch',
            phase: 'invoke_sdk',
            reasonCode: 'sdk_rejected',
            code: 'WECHAT_LAUNCH_FAILED',
          });
          return { status: 'failed', code: 'WECHAT_LAUNCH_FAILED' };
        }
      }

      const params = purchase.app_pay;
      if (!params) return { status: 'failed' };
      signal?.throwIfAborted();
      const native = resolveNativeWechatPay();
      if (!native) {
        logFailure({
          operation: 'wechat.launch',
          phase: 'invoke_sdk',
          reasonCode: 'sdk_unavailable',
          code: 'WECHAT_SDK_UNAVAILABLE',
        });
        return { status: 'failed', code: 'WECHAT_SDK_UNAVAILABLE' };
      }

      const pendingToken = markReturnPending?.(purchase);
      try {
        const sdkResult = await native.pay(toWechatPayRequest(params));
        signal?.throwIfAborted();
        switch (sdkResult.status) {
          case 'ok':
            return { status: 'sdk_succeeded', purchase };
          case 'returned_without_callback':
            return { status: 'opened', purchase, checkImmediately: true };
          case 'cancelled':
            // WeChat requires server-side verification even when the SDK reports cancel.
            return { status: 'cancelled', purchase };
          case 'not_installed':
            clearReturnPending?.(pendingToken);
            logFailure({
              operation: 'wechat.launch',
              phase: 'invoke_sdk',
              reasonCode: 'app_unavailable',
            });
            return { status: 'wechat_not_installed' };
          case 'failed': {
            const returnedFromWechat = typeof sdkResult.errCode === 'number';
            if (!returnedFromWechat) clearReturnPending?.(pendingToken);
            logFailure({
              operation: 'wechat.launch',
              phase: 'invoke_sdk',
              reasonCode: 'sdk_failed',
              code: 'WECHAT_LAUNCH_FAILED',
              ...(returnedFromWechat && {
                outcome:
                  sdkResult.errCode! < 0
                    ? `err_neg_${Math.abs(sdkResult.errCode!)}`
                    : `err_${sdkResult.errCode!}`,
              }),
            });
            return returnedFromWechat
              ? { status: 'opened', purchase, checkImmediately: true }
              : { status: 'failed', code: 'WECHAT_LAUNCH_FAILED' };
          }
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        clearReturnPending?.(pendingToken);
        logFailure({
          operation: 'wechat.launch',
          phase: 'invoke_sdk',
          reasonCode: 'sdk_rejected',
          code: 'WECHAT_LAUNCH_FAILED',
        });
        return { status: 'failed', code: 'WECHAT_LAUNCH_FAILED' };
      }
    },
  };
}

export const alipayCheckoutDriver = createAlipayCheckoutDriver();
export const wechatCheckoutDriver = createWechatCheckoutDriver();

export const DOMESTIC_CHECKOUT_REGISTRY: Readonly<
  Record<DomesticCheckoutMethod, DomesticCheckoutDriver>
> = {
  alipay_app: alipayCheckoutDriver as unknown as DomesticCheckoutDriver,
  wechat_app: wechatCheckoutDriver as unknown as DomesticCheckoutDriver,
};

export function getDomesticCheckoutDriver(method: DomesticCheckoutMethod): DomesticCheckoutDriver {
  return DOMESTIC_CHECKOUT_REGISTRY[method];
}

export function resolveDomesticBillingErrorKey(code: string | undefined): string | undefined {
  for (const method of DOMESTIC_CHECKOUT_METHODS) {
    const key = DOMESTIC_CHECKOUT_REGISTRY[method].mapErrorCodeToI18nKey(code);
    if (key) return key;
  }
  return undefined;
}
