import type {
  PhoneControlActionRequest,
  PhoneControlSensitiveActionKind,
  PhoneControlTakeoverReason,
  PhoneControlUiTreeNode,
} from '@/shared/contracts/phoneControl';
import type { ActionRisk } from '@/shared/utils/actionRiskPolicy';

import type { PhoneControlObservation } from './PhoneControlDriver';

const BENIGN_CONTROL =
  /^(?:(?:tap|press|click|open) (?:on )?(?:the )?)?(?:(?:button|btn) )?(?:submit (?:the |a )?(?:search|query)|search submit|提交(?:搜索|查询))(?: (?:button|btn))?[.!]?$/i;
const PAYABLE_AMOUNT =
  /(?:[$€£¥￥₹₽₩₺₫]\s*\d|\d[\d.,]*\s*(?:[$€£¥￥₹₽₩₺₫]|元|円|\b(?:USD|EUR|GBP|CNY|JPY|RUB|TRY|VND)\b)|\b(?:USD|EUR|GBP|CNY|JPY|RUB|TRY|VND)\s*\d)/iu;
const GENERIC_SUBMISSION = /^(?:(?:button|btn) )?(?:send|submit|发送|提交)(?: (?:button|btn))?$/i;
const SENSITIVE_TARGETS: readonly [PhoneControlSensitiveActionKind, RegExp][] = [
  [
    'order',
    /\b(?:place|confirm|submit) (?:the |my |your )?order\b|\b(?:order now|checkout|buy now)\b|下单|提交订单|确认购买|结算|立即购买/i,
  ],
  ['pay', /\b(?:pay|payment|purchase|transfer money)\b|付款|支付|转账/i],
  ['delete', /\b(?:delete|erase|discard|trash|uninstall)\b|删除|清空|卸载/i],
  ['publish', /\b(?:publish|post|repost)\b|发布|发表|发帖/i],
  ['send', /\b(?:send|share|forward)\b|发送|分享|转发/i],
  ['other', /\b(?:submit|accept terms|subscribe|authorize|grant access)\b|提交|订阅|授权/i],
];

const PASSWORD = /\b(?:password|passwd|passcode|pwd)\b|密码/i;
const LOGIN = /\b(?:login|log in|sign in|signin|authenticate)\b|登[录陆]|请登录/i;
const CAPTCHA =
  /\b(?:captcha|recaptcha|verification code|security code|verify (?:your identity|you are human)|one time (?:code|password)|otp|2fa)\b|验证码|人机验证|安全验证|身份验证/i;
const PAYMENT_PROMPT =
  /\b(?:confirm payment|payment confirmation|payment password|payment pin|verify payment|enter (?:your )?pin)\b|确认支付|确认付款|支付密码|付款密码/i;
const SYSTEM_PERMISSION = /(?:permissioncontroller|packageinstaller)(?:\.|$)/i;
const PERMISSION_PROMPT =
  /\b(?:allow .+ to|while using the app|only this time|don.t allow|grant permission)\b|仅在使用中允许|仅限本次|不允许|授予权限/i;

type SensitiveTarget = {
  kind: PhoneControlSensitiveActionKind | null;
  confidence: 'high' | 'low';
  summary: string | null;
};

const NO_SENSITIVE_TARGET: SensitiveTarget = { kind: null, confidence: 'high', summary: null };

function normalize(value: string) {
  return value
    .replace(/^.*:id\//, '')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/[_./:-]+/g, ' ')
    .trim();
}

function labels(node: PhoneControlUiTreeNode): string[] {
  return [node.text, node.contentDescription, node.resourceId].filter((label): label is string =>
    Boolean(label?.trim()),
  );
}

export function actionTargets(
  action: PhoneControlActionRequest,
  observation: PhoneControlObservation,
): PhoneControlUiTreeNode[] {
  if (action.type === 'input_text')
    return observation.uiTree.filter((node) => node.editable && node.focused);
  if (action.type !== 'tap' && action.type !== 'long_press') return [];
  const { x, y } = action;
  const hits = observation.uiTree.filter(
    ({ bounds }) => x >= bounds.left && x < bounds.right && y >= bounds.top && y < bounds.bottom,
  );
  const controls = hits.filter((node) => node.clickable || node.editable);
  const target = (controls.length ? controls : hits).reduce<PhoneControlUiTreeNode | undefined>(
    (smallest, node) => (!smallest || area(node) < area(smallest) ? node : smallest),
    undefined,
  );
  if (!target) return [];
  const { left, top, right, bottom } = target.bounds;
  return [
    target,
    ...hits.filter(
      (node) =>
        node !== target &&
        node.bounds.left >= left &&
        node.bounds.top >= top &&
        node.bounds.right <= right &&
        node.bounds.bottom <= bottom,
    ),
  ];
}

function area({ bounds }: PhoneControlUiTreeNode) {
  return (bounds.right - bounds.left) * (bounds.bottom - bounds.top);
}

type PhoneActionRisk = ActionRisk & {
  payment: boolean;
  sensitive: SensitiveTarget;
};

function detectSensitiveTarget(evidence: string[], confidence: SensitiveTarget['confidence']) {
  const candidates = evidence.flatMap((label) => {
    const normalized = normalize(label);
    return BENIGN_CONTROL.test(normalized) ? [] : [{ label, normalized }];
  });
  // A payment or deletion cue outranks any other label on the same control.
  for (const [kind, pattern] of SENSITIVE_TARGETS) {
    const hit = candidates.find(
      ({ label, normalized }) =>
        pattern.test(normalized) || (kind === 'pay' && PAYABLE_AMOUNT.test(label)),
    );
    if (hit) return { kind, confidence, summary: hit.label.slice(0, 240) };
  }
  return NO_SENSITIVE_TARGET;
}

function isPayment(kind: PhoneControlSensitiveActionKind | null) {
  return kind === 'pay' || kind === 'order';
}

export function classifyPhoneAction(
  action: PhoneControlActionRequest | { type: 'read' | 'capture' },
  observation: PhoneControlObservation,
  description?: string,
  declaredKind?: PhoneControlSensitiveActionKind,
): PhoneActionRisk {
  if (action.type === 'read' || action.type === 'capture' || action.type === 'wait')
    return { level: 'read', payment: false, sensitive: NO_SENSITIVE_TARGET };
  if (
    (action.type !== 'tap' && action.type !== 'long_press' && action.type !== 'input_text') ||
    (action.type === 'input_text' && !declaredKind)
  )
    return { level: 'change', payment: false, sensitive: NO_SENSITIVE_TARGET };

  const screenEvidence = actionTargets(action, observation).flatMap((node) => {
    const evidence = labels(node);
    // An unambiguous search action can qualify a generic label or id.
    return evidence.some((label) => BENIGN_CONTROL.test(normalize(label)))
      ? evidence.filter((label) => !GENERIC_SUBMISSION.test(normalize(label)))
      : evidence;
  });
  const target = detectSensitiveTarget(screenEvidence, 'high');
  const described = detectSensitiveTarget(description ? [description] : [], 'low');
  const declared: SensitiveTarget = {
    kind: declaredKind ?? null,
    confidence: 'low',
    summary: described.summary ?? description ?? null,
  };
  const evidence = [target, described, declared];
  const financial = evidence.find(({ kind }) => isPayment(kind));
  if (financial) return { level: 'irreversible', payment: true, sensitive: financial };

  const deletion = evidence.find(({ kind }) => kind === 'delete');
  if (deletion && screenEvidence.length > 0)
    return { level: 'irreversible', payment: false, sensitive: deletion };

  // A coordinate without a labeled target can be a sensitive button drawn on a canvas.
  if (
    screenEvidence.length === 0 ||
    (target.kind === 'other' &&
      screenEvidence.every((label) => GENERIC_SUBMISSION.test(normalize(label))))
  ) {
    return {
      level: 'unknown',
      payment: false,
      requiresAsk: true,
      sensitive: { kind: 'other', confidence: 'low', summary: description ?? null },
    };
  }
  const sensitive = evidence.find(({ kind }) => kind !== null);
  if (sensitive) return { level: 'external', payment: false, sensitive };
  return { level: 'change', payment: false, sensitive: NO_SENSITIVE_TARGET };
}

export function detectPhoneTakeover(
  observation: PhoneControlObservation,
): PhoneControlTakeoverReason | null {
  if (observation.blockedReason === 'system_dialog') return 'system_dialog';
  if (observation.blockedReason === 'protected_app') return 'app_conflict';
  if (observation.blockedReason === 'keyguard') return 'user_interrupt';
  if (SYSTEM_PERMISSION.test(observation.packageName ?? '')) return 'system_dialog';
  const activity = normalize(observation.activityName ?? '');
  const nodes = observation.uiTree;
  const visibleLabels = nodes.flatMap(labels).map(normalize);
  if (visibleLabels.some((label) => PERMISSION_PROMPT.test(label))) return 'system_dialog';
  if (PAYMENT_PROMPT.test(activity) || visibleLabels.some((label) => PAYMENT_PROMPT.test(label))) {
    return 'payment';
  }
  if (CAPTCHA.test(activity) || visibleLabels.some((label) => CAPTCHA.test(label)))
    return 'captcha';
  if (
    observation.hasPasswordField ||
    nodes.some(({ resourceId, editable, text, contentDescription }) =>
      [resourceId, editable ? text : undefined, editable ? contentDescription : undefined].some(
        (label) => label && PASSWORD.test(normalize(label)),
      ),
    ) ||
    LOGIN.test(activity) ||
    visibleLabels.some((label) => /^(?:log in|sign in|login|signin|请登录|登录|登陆)$/i.test(label))
  )
    return 'login';
  return null;
}
