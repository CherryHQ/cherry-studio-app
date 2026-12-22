import type {
  PhoneControlActionRequest,
  PhoneControlObservation,
  PhoneControlSensitiveActionKind,
  PhoneControlTakeoverReason,
  PhoneControlTransactionContext,
  PhoneControlUiTreeNode,
} from '@/shared/contracts/phoneControl';
import type { ActionRisk } from '@/shared/utils/actionRiskPolicy';

import { focusedSearchQuery, isComposeTab } from './phoneIntent';

const BENIGN_CONTROL =
  /^(?:(?:tap|press|click|open) (?:on )?(?:the )?)?(?:(?:button|btn) )?(?:submit (?:the |a )?(?:search|query)|search submit|提交(?:搜索|查询))(?: (?:button|btn))?[.!]?$/i;
const PAYABLE_AMOUNT =
  /(?:[$€£¥￥₹₽₩₺₫]|\b(?:USD|EUR|GBP|CNY|JPY|RUB|TRY|VND|INR|KRW|RMB))\s*\d+(?:[.,'’]\d+| \d{3}\b)*|\d+(?:[.,'’]\d+| \d{3}\b)*\s*(?:[$€£¥￥₹₽₩₺₫元円]|(?:USD|EUR|GBP|CNY|JPY|RUB|TRY|VND|INR|KRW|RMB)\b)/iu;
const TRANSACTION_DETAIL =
  /\b(?:payee|recipient|merchant|seller|beneficiary|vendor|store|shop|order|account|total|amount|fee|discount|tax|pay to|send to|transfer to|to)\b|收款[人方]?|付款给|转账给|商家|商户|店铺|卖家|订单号?|账号|账户|合计|总计|应付|金额|手续费|轉帳給|商戶|店鋪|賣家|訂單號?|帳號|帳戶|合計|總計|應付|金額|手續費/i;
const ORDER_BUTTON =
  /^(?:(?:place|confirm|submit) (?:the |my |your )?order|order now|下单|提交订单|确认订单)$/i;
const MAX_TRANSACTION_SUMMARY_LENGTH = 600;
const GENERIC_SUBMISSION = /^(?:(?:button|btn) )?(?:send|submit|发送|提交)(?: (?:button|btn))?$/i;
const CONFIRM_CONTROL =
  /^(?:(?:button|btn) )?(?:确定|确认|好|继续|下一步|提交|完成|ok|confirm|continue|submit|done|next)(?: (?:button|btn))?$/i;
const PAYMENT_SCREEN =
  /\b(?:checkout|check out|pay|payment|purchase|buy now|order|payee|recipient|merchant|seller|vendor|beneficiary|amount|currency|total|transfer money|transfer to)\b|收银台|结算|下单|订单|支付|付款|收款|商家|商户|卖家|金额|应付|合计|总计|转账|結算|訂單|商戶|賣家|金額|應付|合計|總計|轉帳/i;
const CURRENCY =
  /[$€£¥￥₹₽₩₺₫]|\b(?:USD|EUR|GBP|CNY|JPY|RUB|TRY|VND|INR|KRW|RMB)\b|^(?:元|円|人民币)$/;
const SENSITIVE_TARGETS: readonly [PhoneControlSensitiveActionKind, RegExp][] = [
  [
    'order',
    /\b(?:place|confirm|submit) (?:the |my |your )?order\b|\b(?:order now|checkout|buy now)\b|下单|提交订单|确认购买|结算|立即购买/i,
  ],
  ['pay', /\b(?:pay|payment|purchase|transfer money)\b|付款|支付|转账/i],
  ['delete', /\b(?:delete|erase|discard|trash|uninstall)\b|删除|清空|卸载/i],
  ['publish', /\b(?:publish|post|repost)\b|发布|發佈|发表|發表|发帖|发笔记|发日常/i],
  ['send', /\b(?:send|share|forward)\b|发送|分享|转发/i],
  ['other', /\b(?:submit|accept terms|subscribe|authorize|grant access)\b|提交|订阅|授权/i],
];

const PASSWORD = /\b(?:password|passwd|passcode|pwd)\b|密码/i;
const LOGIN = /\b(?:login|log in|sign in|signin|authenticate)\b|登[录陆]|请登录/i;
const LOGIN_PROMPT = /^(?:please\s+(?:log|sign)\s+in|请登录|请先登录)$/i;
const LOGIN_BUTTON = /^(?:log in|sign in|login|signin|请登录|登录|登陆)$/i;
const LOGIN_CREDENTIAL_FIELD =
  /\b(?:phone|mobile|email|username|account|userid|login|account.?id)\b|手机号|邮箱|用户名|账号|账户/i;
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
  return [node.text, node.contentDescription, node.hintText, node.resourceId].filter(
    (label): label is string => Boolean(label?.trim()),
  );
}

export function hasMeaningfulUiTree(nodes: PhoneControlUiTreeNode[]) {
  return nodes.some(
    (node) =>
      node.text?.trim() ||
      node.contentDescription?.trim() ||
      node.hintText?.trim() ||
      ((node.clickable || node.editable) && node.resourceId?.trim()),
  );
}

export function extractTransactionContext(
  observation: PhoneControlObservation,
): PhoneControlTransactionContext | null {
  const amounts = new Set<string>();
  const details = new Set<string>();
  const amountPattern = new RegExp(PAYABLE_AMOUNT.source, 'giu');
  const rows = observation.uiTree
    .map(({ text, contentDescription, resourceId }) => ({
      label: [
        ...new Set(
          [text, contentDescription]
            .map((value) => value?.replace(/\s+/g, ' ').trim())
            .filter(Boolean),
        ),
      ].join(' '),
      resource: normalize(resourceId ?? ''),
    }))
    .filter(({ label }) => label);
  for (const [index, { label, resource }] of rows.entries()) {
    const matches: string[] = label.match(amountPattern) ?? [];
    for (const amount of matches) amounts.add(amount);
    if (matches.includes(label) || ORDER_BUTTON.test(label)) continue;
    const cue = label.match(TRANSACTION_DETAIL)?.[0];
    if (!matches.length && !cue && !TRANSACTION_DETAIL.test(resource)) continue;
    const split = cue && /^\s*(?:id|no\.?|number|name)?[\s:：#]*$/i.test(label.replace(cue, ''));
    const next = rows[index + 1]?.label;
    const detail = split && next ? label + ' ' + next : label;
    if (detail.length > 240) return null;
    details.add(detail);
  }
  if (!amounts.size && !details.size) return null;
  const sortedAmounts = [...amounts].sort();
  const sortedDetails = [...details].sort();
  const labeledAmounts = new Set(
    sortedDetails.flatMap((detail) => detail.match(amountPattern) ?? []),
  );
  const lines = [
    ...sortedAmounts.filter((amount) => !labeledAmounts.has(amount)),
    ...sortedDetails,
  ];
  const summary = lines.join('\n');
  if (summary.length > MAX_TRANSACTION_SUMMARY_LENGTH || lines.length > 10) return null;
  return { amounts: sortedAmounts, details: sortedDetails, summary };
}

function hasPaymentSignals(observation: PhoneControlObservation) {
  const activity = normalize(observation.activityName ?? '');
  if (PAYMENT_SCREEN.test(activity) || PAYMENT_PROMPT.test(activity)) return true;
  return observation.uiTree.some((node) =>
    labels(node).some((label) => {
      const value = normalize(label);
      return (
        PAYMENT_SCREEN.test(value) ||
        PAYMENT_PROMPT.test(value) ||
        CURRENCY.test(value) ||
        PAYABLE_AMOUNT.test(label)
      );
    }),
  );
}

export function findNodeByRef(
  ref: string,
  observation: PhoneControlObservation,
): PhoneControlUiTreeNode | undefined {
  const normalized = ref.trim().toLowerCase();
  const numeric = Number.parseInt(normalized.replace(/^@?e/, ''), 10);
  return observation.uiTree.find(
    (node) =>
      node.ref?.toLowerCase() === normalized ||
      (Number.isSafeInteger(numeric) && numeric > 0 && node.index === numeric - 1),
  );
}

export function actionTargets(
  action: PhoneControlActionRequest,
  observation: PhoneControlObservation,
): PhoneControlUiTreeNode[] {
  if (action.type === 'input_text' || action.type === 'clear_text' || isSubmissionKey(action))
    return observation.uiTree.filter((node) => node.editable && node.focused);
  if (action.type === 'tap_ref') {
    const node = findNodeByRef(action.ref, observation);
    return node ? [node] : [];
  }
  if (action.type === 'swipe') {
    return [
      ...new Set([...targetsAt(action.from, observation), ...targetsAt(action.to, observation)]),
    ];
  }
  if (action.type !== 'tap' && action.type !== 'double_tap' && action.type !== 'long_press') {
    return [];
  }
  return targetsAt(action, observation);
}

function containsPoint(
  { bounds }: PhoneControlUiTreeNode,
  { x, y }: PhoneControlUiTreeNode['center'],
) {
  return x >= bounds.left && x < bounds.right && y >= bounds.top && y < bounds.bottom;
}

export function targetsAt(
  point: PhoneControlUiTreeNode['center'],
  observation: PhoneControlObservation,
): PhoneControlUiTreeNode[] {
  const hits = observation.uiTree.filter((node) => containsPoint(node, point));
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

type Swipe = Extract<PhoneControlActionRequest, { type: 'swipe' }>;

export function isShortSwipe({ from, to }: Swipe, { touchSlopPx }: PhoneControlObservation) {
  return Math.hypot(to.x - from.x, to.y - from.y) <= (touchSlopPx ?? 32);
}

function isClearScroll(action: Swipe, observation: PhoneControlObservation) {
  if (isShortSwipe(action, observation)) return false;
  const common = observation.uiTree.filter(
    (node) => containsPoint(node, action.from) && containsPoint(node, action.to),
  );
  return (
    common.some((node) => node.scrollable) &&
    !common.some((node) => node.clickable && !node.scrollable)
  );
}

type PhoneActionRisk = ActionRisk & {
  payment: boolean;
  transactionContext?: PhoneControlTransactionContext | null;
  sensitive: SensitiveTarget;
};

function detectSensitiveTarget(evidence: string[], confidence: SensitiveTarget['confidence']) {
  const candidates = evidence.flatMap((label) => {
    const normalized = normalize(label);
    return BENIGN_CONTROL.test(normalized) ? [] : [{ label, normalized }];
  });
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

export function isSubmissionKey(action: PhoneControlActionRequest) {
  return (
    action.type === 'press_key' &&
    (action.key === 'enter' || action.key === 'search' || action.key === 'dpad_center')
  );
}

// Strip the literal only when it is the query in the focused search editor.
// The remaining description must still unambiguously mean "submit search".
function describesSearch(
  screen: PhoneControlObservation,
  targets: PhoneControlUiTreeNode[],
  description?: string,
) {
  const [target] = targets;
  if (!description || targets.length !== 1 || !target) return false;
  const query = focusedSearchQuery(screen, target);
  if (!query) return false;
  const quoted = [`“${query}”`, `"${query}"`, `「${query}」`].find((value) =>
    description.includes(value),
  );
  return (
    !!quoted &&
    BENIGN_CONTROL.test(description.replace(quoted, '').trim().replace(/\s+/g, ' ')) &&
    !hasPaymentSignals(screen)
  );
}

export function classifyPhoneAction(
  action: PhoneControlActionRequest | { type: 'read' | 'capture' },
  observation: PhoneControlObservation,
  description?: string,
  declaredKind?: PhoneControlSensitiveActionKind,
): PhoneActionRisk {
  if (action.type === 'read' || action.type === 'capture' || action.type === 'wait')
    return { level: 'read', payment: false, sensitive: NO_SENSITIVE_TARGET };
  const described = detectSensitiveTarget(description ? [description] : [], 'low');
  if (action.type === 'press_key' && isSubmissionKey(action)) {
    const fields = actionTargets(action, observation);
    const explicitSearch =
      action.key !== 'dpad_center' &&
      fields.length === 1 &&
      fields[0]?.searchAction &&
      !declaredKind &&
      (!described.kind ||
        (described.kind === 'other' && describesSearch(observation, fields, description)));
    if (explicitSearch) return { level: 'change', payment: false, sensitive: NO_SENSITIVE_TARGET };
    const payment = hasPaymentSignals(observation) || isPayment(declaredKind ?? null);
    return {
      level: payment ? 'irreversible' : 'unknown',
      payment,
      requiresAsk: true,
      transactionContext: payment ? extractTransactionContext(observation) : undefined,
      sensitive: {
        kind: payment ? 'pay' : (declaredKind ?? 'other'),
        confidence: 'low',
        summary: description ?? null,
      },
    };
  }
  if (
    (action.type !== 'tap' &&
      action.type !== 'double_tap' &&
      action.type !== 'tap_ref' &&
      action.type !== 'long_press' &&
      action.type !== 'swipe' &&
      action.type !== 'input_text') ||
    (action.type === 'input_text' && !declaredKind)
  )
    return { level: 'change', payment: false, sensitive: NO_SENSITIVE_TARGET };

  const transactionContext = extractTransactionContext(observation);
  const targets = actionTargets(action, observation);
  const clicked =
    action.type === 'tap' ||
    (action.type === 'tap_ref' && (!action.refAction || action.refAction === 'click'));
  const composeTab = clicked ? targets.find((node) => isComposeTab(observation, node)) : undefined;
  const screenEvidence = targets.flatMap((node) => {
    const evidence = labels(node).filter(
      (label) => node !== composeTab || !/^(发布|發佈|post)$/i.test(label),
    );
    return evidence.some((label) => BENIGN_CONTROL.test(normalize(label)))
      ? evidence.filter((label) => !GENERIC_SUBMISSION.test(normalize(label)))
      : evidence;
  });
  const target = detectSensitiveTarget(screenEvidence, 'high');
  const confirmation = screenEvidence.find(
    (label) =>
      CONFIRM_CONTROL.test(normalize(label)) ||
      (targets.some((node) => node.resourceId === label) &&
        /\b(?:btn ok|confirm|submit)\b/i.test(normalize(label))),
  );
  if (
    confirmation &&
    !isPayment(target.kind) &&
    (transactionContext?.amounts.length || hasPaymentSignals(observation))
  ) {
    return {
      level: 'irreversible',
      payment: true,
      transactionContext,
      sensitive: { kind: 'pay', confidence: 'high', summary: confirmation.slice(0, 240) },
    };
  }
  if (
    clicked &&
    !target.kind &&
    !declaredKind &&
    described.kind === 'other' &&
    targets[0]?.clickable &&
    !targets[0].editable &&
    describesSearch(observation, targets, description)
  )
    return { level: 'change', payment: false, sensitive: NO_SENSITIVE_TARGET };
  const declared: SensitiveTarget = {
    kind: declaredKind ?? null,
    confidence: 'low',
    summary: described.summary ?? description ?? null,
  };
  // The model may describe opening the composer as "publish". Only the verified
  // navigation tab can disambiguate that wording. Keep all other risk signals.
  const evidence = [
    target,
    ...[described, declared].filter((hint) => !composeTab || hint.kind !== 'publish'),
  ];
  const financial = evidence.find(({ kind }) => isPayment(kind));
  if (financial)
    return { level: 'irreversible', payment: true, transactionContext, sensitive: financial };

  const deletion = evidence.find(({ kind }) => kind === 'delete');
  if (deletion && screenEvidence.length > 0)
    return { level: 'irreversible', payment: false, sensitive: deletion };

  const clearScroll = action.type === 'swipe' && isClearScroll(action, observation);
  if (clearScroll && !target.kind && !described.kind && !declaredKind)
    return { level: 'change', payment: false, sensitive: NO_SENSITIVE_TARGET };

  // A coordinate without a labeled target can be a sensitive button drawn on a canvas.
  const ambiguousSwipe = action.type === 'swipe' && !clearScroll;
  if (
    !hasMeaningfulUiTree(targets) ||
    (ambiguousSwipe && !target.kind && !described.kind) ||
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
  if (sensitive)
    return {
      level: 'external',
      payment: false,
      sensitive,
      requiresAsk: ambiguousSwipe || sensitive.kind === 'publish',
    };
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

  // Trigger login takeover on real authentication screens/prompts — never on a public home feed
  // that merely shows a top-right "Sign in" / "登录" link without credential inputs.
  const hasPasswordControl = nodes.some(
    ({ resourceId, editable, text, contentDescription, hintText }) =>
      [
        resourceId,
        editable ? text : undefined,
        editable ? contentDescription : undefined,
        editable ? hintText : undefined,
      ].some((label) => label && PASSWORD.test(normalize(label))),
  );
  const hasExplicitLoginPrompt = visibleLabels.some((label) => LOGIN_PROMPT.test(label));
  const hasLoginForm =
    visibleLabels.some((label) => LOGIN_BUTTON.test(label)) &&
    nodes.some(
      (node) =>
        node.editable &&
        (labels(node).some((label) => LOGIN_CREDENTIAL_FIELD.test(normalize(label))) ||
          nodes.filter((item) => item.editable).length >= 2),
    );
  if (
    observation.hasPasswordField ||
    hasPasswordControl ||
    LOGIN.test(activity) ||
    hasExplicitLoginPrompt ||
    hasLoginForm
  ) {
    return 'login';
  }
  return null;
}
