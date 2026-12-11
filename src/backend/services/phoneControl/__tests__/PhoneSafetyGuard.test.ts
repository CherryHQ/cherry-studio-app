import type {
  PhoneControlActionRequest,
  PhoneControlSensitiveActionKind,
  PhoneControlTakeoverReason,
  PhoneControlUiTreeNode,
} from '@/shared/contracts/phoneControl';

import type { PhoneControlObservation } from '../PhoneControlDriver';
import { classifyPhoneAction, detectPhoneTakeover } from '../PhoneSafetyGuard';

function node(fields: Partial<PhoneControlUiTreeNode>): PhoneControlUiTreeNode {
  return {
    index: 0,
    bounds: { left: 0, top: 0, right: 100, bottom: 50 },
    center: { x: 50, y: 25 },
    clickable: true,
    editable: false,
    scrollable: false,
    ...fields,
  };
}

function screen(...uiTree: PhoneControlUiTreeNode[]): PhoneControlObservation {
  return { displayId: 0, width: 360, height: 640, uiTree, capturedAt: 1 };
}

const tap = { type: 'tap', x: 50, y: 25 } as const;

describe('classifyPhoneAction', () => {
  test.each([
    { type: 'read' },
    { type: 'capture' },
    { type: 'back' },
    { type: 'home' },
    { type: 'recents' },
    { type: 'swipe', from: { x: 10, y: 30 }, to: { x: 10, y: 90 } },
    { type: 'launch_app', packageName: 'com.example.notes' },
    { type: 'wait', durationMs: 100 },
  ] satisfies (PhoneControlActionRequest | { type: 'read' | 'capture' })[])(
    'classifies $type as L1 even if the screen contains a payment button',
    (action) => {
      expect(classifyPhoneAction(action, screen(node({ text: 'Pay' })))).toMatchObject({
        level: 'L1',
        sensitive: { kind: null },
      });
    },
  );

  test.each<
    [
      PhoneControlSensitiveActionKind,
      Partial<PhoneControlUiTreeNode>,
      Partial<PhoneControlUiTreeNode>,
    ]
  >([
    ['send', { text: 'Send message' }, { resourceId: 'com.example:id/发送消息' }],
    ['pay', { resourceId: 'com.example:id/btnPay' }, { text: '付款' }],
    [
      'order',
      { resourceId: 'com.example:id/placeOrderButton' },
      { contentDescription: '提交订单' },
    ],
    ['delete', { contentDescription: 'Delete note' }, { resourceId: 'com.example:id/删除' }],
    ['publish', { resourceId: 'com.example:id/publish_post' }, { text: '发布' }],
  ])(
    'classifies %s as L3 from either English or Chinese target evidence',
    (kind, english, chinese) => {
      for (const fields of [english, chinese]) {
        expect(classifyPhoneAction(tap, screen(node(fields)), 'Tap the control')).toMatchObject({
          level: 'L3',
          sensitive: { kind, confidence: 'high' },
        });
      }
    },
  );

  test.each([
    { text: 'Send feedback', resourceId: 'com.example:id/sendButton' },
    { text: '发送反馈', resourceId: 'com.example:id/发送' },
    { text: 'Search submit', resourceId: 'com.example:id/submit' },
    { text: '提交搜索', resourceId: 'com.example:id/提交' },
    { text: 'Open draft' },
  ])('classifies an ordinary target as L2: %j', (fields) => {
    expect(classifyPhoneAction(tap, screen(node(fields)), fields.text)).toMatchObject({
      level: 'L2',
      sensitive: { kind: null },
    });
  });

  test('uses the selected control instead of adjacent buttons or the whole page', () => {
    const selected = node({ index: 1, text: 'Open draft' });
    const adjacent = node({
      index: 2,
      text: 'Delete draft',
      bounds: { left: 100, top: 0, right: 200, bottom: 50 },
    });
    const container = node({
      index: 3,
      text: 'Share and edit',
      clickable: false,
      bounds: { left: 0, top: 0, right: 300, bottom: 100 },
    });
    expect(classifyPhoneAction(tap, screen(container, selected, adjacent)).level).toBe('L2');
  });

  test('uses a label nested inside a long-pressed clickable control', () => {
    const label = node({
      index: 1,
      text: '删除',
      clickable: false,
      bounds: { left: 40, top: 10, right: 80, bottom: 40 },
    });
    expect(
      classifyPhoneAction(
        { type: 'long_press', x: 50, y: 25 },
        screen(node({ resourceId: 'com.example:id/row' }), label),
      ),
    ).toMatchObject({ level: 'L3', sensitive: { kind: 'delete', confidence: 'high' } });
  });

  test('treats typing into a focused draft as L2 even when a send button is visible', () => {
    const draft = node({ text: 'Draft', editable: true, focused: true });
    const send = node({ index: 1, text: 'Send' });
    expect(
      classifyPhoneAction(
        { type: 'input_text', text: 'Please send the notes' },
        screen(draft, send),
      ),
    ).toMatchObject({ level: 'L2', sensitive: { kind: null } });
  });

  test('requires L3 confirmation when a target is ambiguous or the decision signals risk', () => {
    const neutral = screen(node({ text: 'Continue' }));
    expect(classifyPhoneAction(tap, screen())).toMatchObject({
      level: 'L3',
      sensitive: { kind: 'other', confidence: 'low' },
    });
    expect(classifyPhoneAction(tap, neutral, '转发消息')).toMatchObject({
      level: 'L3',
      sensitive: { kind: 'send', confidence: 'low' },
    });
    expect(classifyPhoneAction(tap, neutral, 'Continue', 'order')).toMatchObject({
      level: 'L3',
      sensitive: { kind: 'order', confidence: 'low' },
    });
  });
});

describe('detectPhoneTakeover', () => {
  test.each<[string, Partial<PhoneControlObservation>, PhoneControlTakeoverReason]>([
    ['native password flag', { hasPasswordField: true }, 'login'],
    [
      'password resource id',
      { uiTree: [node({ resourceId: 'com.example:id/userPassword' })] },
      'login',
    ],
    ['login activity', { activityName: 'com.example.LoginActivity' }, 'login'],
    ['Chinese login', { uiTree: [node({ text: '请登录' })] }, 'login'],
    ['captcha activity', { activityName: 'com.example.CaptchaChallenge' }, 'captcha'],
    ['Chinese verification code', { uiTree: [node({ text: '输入验证码' })] }, 'captcha'],
    ['payment activity', { activityName: 'com.example.PaymentConfirmation' }, 'payment'],
    [
      'payment password',
      { hasPasswordField: true, uiTree: [node({ text: '支付密码' })] },
      'payment',
    ],
    [
      'permission controller',
      { packageName: 'com.google.android.permissioncontroller' },
      'system_dialog',
    ],
    ['package installer', { packageName: 'com.android.packageinstaller' }, 'system_dialog'],
    ['Chinese permission prompt', { uiTree: [node({ text: '仅限本次' })] }, 'system_dialog'],
  ])('pauses for %s', (_name, fields, reason) => {
    expect(detectPhoneTakeover({ ...screen(), ...fields })).toBe(reason);
  });

  test('keeps ordinary browsing and checkout navigation available', () => {
    expect(
      detectPhoneTakeover(screen(node({ text: 'Account settings' }), node({ text: 'Checkout' }))),
    ).toBeNull();
  });
});

test.each([
  ['system_dialog', 'system_dialog'],
  ['protected_app', 'app_conflict'],
  ['keyguard', 'user_interrupt'],
] as const)(
  'honors native %s redaction even when no window content is present',
  (blockedReason, takeover) => {
    expect(
      detectPhoneTakeover({
        blockedReason,
        displayId: 0,
        width: 0,
        height: 0,
        uiTree: [],
        capturedAt: 1,
      }),
    ).toBe(takeover);
  },
);
