import { readFileSync } from 'node:fs';

import type {
  PhoneControlActionRequest,
  PhoneControlObservation,
  PhoneControlSensitiveActionKind,
  PhoneControlTakeoverReason,
  PhoneControlUiTreeNode,
} from '@/shared/contracts/phoneControl';

import {
  actionTargets,
  classifyPhoneAction,
  detectPhoneTakeover,
  extractTransactionContext,
} from '../phoneSafetyGuard';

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
const swipe = { type: 'swipe', from: { x: 50, y: 25 }, to: { x: 150, y: 25 } } as const;

test.each([
  ['en-us', 'Read-only', 'Unknown effect'],
  ['zh-cn', '只读', '影响未知'],
])('distinguishes read-only and unknown effects in %s', (locale, read, unknown) => {
  const catalog = JSON.parse(readFileSync(`src/frontend/i18n/locales/${locale}.json`, 'utf8'));
  expect(catalog).toMatchObject({
    'phoneControl.confirmation.risk.read': read,
    'phoneControl.confirmation.risk.unknown': unknown,
  });
});

describe('extractTransactionContext', () => {
  test('keeps full amounts and transaction labels independent of tree order and whitespace', () => {
    const amount = node({ text: 'USD  1,234.56', contentDescription: 'Fee €2,30' });
    const recipient = node({ text: '收款方：小明' });
    const order = node({ text: 'Order #42' });
    const context = extractTransactionContext(screen(amount, recipient, order));
    expect(context?.amounts).toEqual(['USD 1,234.56', '€2,30']);
    expect(context?.details).toEqual(expect.arrayContaining(['收款方：小明', 'Order #42']));
    expect(
      extractTransactionContext(screen(order, recipient, { ...amount, text: 'USD 1,234.56' })),
    ).toEqual(context);
  });

  test('binds split labels, resource-identified values and every amount in a label', () => {
    const context = extractTransactionContext(
      screen(
        node({ text: 'Payee:' }),
        node({ text: 'Ada' }),
        node({ text: 'Example Inc.', resourceId: 'app:id/merchantName' }),
        node({ text: 'Total 12.50 USD, discount 5 元' }),
      ),
    );
    expect(context?.summary).toContain('Ada');
    expect(context?.summary).toContain('Example Inc.');
    expect(context?.amounts).toEqual(['12.50 USD', '5 元']);
    expect(context?.summary.match(/12\.50 USD/g)).toHaveLength(1);
  });

  test('does not infer a transaction from a button, an id or unrelated numbers', () => {
    expect(extractTransactionContext(screen(node({ text: 'Place order' })))).toBeNull();
    expect(
      extractTransactionContext(
        screen(node({ text: 'Pay', resourceId: 'app:id/pay_20USD' }), node({ text: '42' })),
      ),
    ).toBeNull();
  });

  test('includes values in the same node and after localized transaction labels', () => {
    const context = extractTransactionContext(
      screen(
        node({ text: '收款人：' }),
        node({ text: '小明' }),
        node({ text: 'Order ID', contentDescription: 'AB-123' }),
        node({ text: '￥ 100.01' }),
      ),
    );
    expect(context?.summary).toContain('小明');
    expect(context?.summary).toContain('AB-123');
  });

  test('rejects oversized evidence instead of comparing truncated details', () => {
    expect(
      extractTransactionContext(
        screen(node({ text: '¥50' }), node({ text: 'Merchant: ' + 'a'.repeat(320) })),
      ),
    ).toBeNull();
  });
});

describe('classifyPhoneAction', () => {
  test.each([
    { type: 'read' },
    { type: 'capture' },
    { type: 'back' },
    { type: 'home' },
    { type: 'recents' },
    { type: 'launch_app', packageName: 'com.example.notes' },
    { type: 'wait', durationMs: 100 },
  ] satisfies (PhoneControlActionRequest | { type: 'read' | 'capture' })[])(
    'classifies $type as low risk even if the screen contains a payment button',
    (action) => {
      expect(classifyPhoneAction(action, screen(node({ text: 'Pay' })))).toMatchObject({
        level: ['read', 'capture', 'wait'].includes(action.type) ? 'read' : 'change',
        payment: false,
        sensitive: { kind: null },
      });
    },
  );

  const detail = (text: string) =>
    node({ text, clickable: false, bounds: { left: 0, top: 100, right: 360, bottom: 150 } });

  test.each([
    '确定',
    '确认',
    '好',
    '继续',
    '下一步',
    '提交',
    '完成',
    'OK',
    'Confirm',
    'Continue',
    'Submit',
    'Done',
    'Next',
  ])('uses a separate amount to recognize the payment button %s', (text) => {
    const checkout = screen(node({ text }), detail('￥ 12.50'));
    expect(classifyPhoneAction(tap, checkout, 'Tap the button')).toMatchObject({
      level: 'irreversible',
      payment: true,
      sensitive: { kind: 'pay', confidence: 'high' },
    });
  });

  test.each(['btn_ok', 'confirm', 'btnSubmit'])('cannot downgrade checkout id %s', (id) => {
    const button = node({ resourceId: 'app:id/' + id });
    for (const checkout of [
      screen(button, detail('Payee: Alice')),
      screen(button, detail('确认支付')),
      screen(button, detail('USD')),
      screen(button, detail('€42'), detail('Merchant: ' + 'a'.repeat(300))),
      { ...screen(button), activityName: 'app.CheckoutActivity' },
    ]) {
      expect(
        classifyPhoneAction({ ...tap, type: 'long_press' }, checkout, 'Open', 'send'),
      ).toMatchObject({ level: 'irreversible', payment: true });
    }
  });

  test('keeps unrelated navigation and ordinary confirmation outside the payment flow', () => {
    expect(classifyPhoneAction(tap, screen(node({ text: 'Back' }), detail('¥50'))).level).toBe(
      'change',
    );
    expect(
      classifyPhoneAction(tap, screen(node({ text: 'OK' }), detail('Account settings'))).level,
    ).toBe('change');
  });

  test('only allows clear scrolling outside the touch slop and across distinct controls', () => {
    const list = node({
      clickable: false,
      scrollable: true,
      bounds: { left: 0, top: 0, right: 360, bottom: 640 },
    });
    const button = node({ text: 'Continue', bounds: { left: 0, top: 0, right: 200, bottom: 50 } });
    const short = { ...swipe, to: { x: 82, y: 25 } };
    for (const [gesture, observation] of [
      [short, screen(list)],
      [swipe, { ...screen(list), touchSlopPx: 100 }],
      [swipe, screen(list, button)],
      [swipe, screen()],
      [swipe, screen(node({ text: 'Notes' }))],
      [swipe, screen({ ...list, bounds: node({}).bounds })],
    ] as const) {
      expect(classifyPhoneAction(gesture, observation, 'Scroll')).toMatchObject({
        level: 'unknown',
        requiresAsk: true,
      });
    }
    expect(classifyPhoneAction(short, { ...screen(list), touchSlopPx: 12 }).level).toBe('change');
    expect(classifyPhoneAction(swipe, screen(list, detail('Pay'))).level).toBe('change');
    expect(
      classifyPhoneAction(short, screen(button, detail('$25')), 'Scroll', 'other'),
    ).toMatchObject({ level: 'irreversible', payment: true });
  });

  test('selects the smallest control at each endpoint and deduplicates shared hits', () => {
    const container = node({ text: 'Delete', bounds: { left: 0, top: 0, right: 200, bottom: 50 } });
    const first = node({ text: 'Note' });
    const second = node({ text: 'Folder', bounds: { left: 100, top: 0, right: 200, bottom: 50 } });
    expect(actionTargets(swipe, screen(container, first, second))).toEqual([first, second]);
    expect(actionTargets(swipe, screen(container))).toEqual([container]);
  });

  test.each([
    ['Pay', 'irreversible', true],
    ['提交订单', 'irreversible', true],
    ['Delete', 'irreversible', false],
    ['Publish', 'external', false],
    ['发送', 'external', false],
  ] as const)('recognizes %s at either swipe endpoint', (text, level, payment) => {
    for (const left of [0, 100]) {
      const observation = screen(
        node({ text, bounds: { left, top: 0, right: left + 100, bottom: 50 } }),
      );
      expect(classifyPhoneAction(swipe, observation, 'Scroll')).toMatchObject({ level, payment });
    }
  });

  test('checks gestures against the description and declared kind even on neutral controls', () => {
    const neutral = screen(node({ text: 'Continue' }));
    expect(classifyPhoneAction(swipe, neutral, 'Slide to send').level).toBe('external');
    expect(classifyPhoneAction(swipe, neutral, 'Slide', 'order')).toMatchObject({
      level: 'irreversible',
      payment: true,
    });
    expect(classifyPhoneAction(swipe, screen(), 'Slide', 'publish').level).toBe('unknown');
    expect(classifyPhoneAction(swipe, screen(), 'Slide to delete').level).toBe('unknown');
  });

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
    'classifies %s as sensitive from either English or Chinese target evidence',
    (kind, english, chinese) => {
      for (const fields of [english, chinese]) {
        expect(classifyPhoneAction(tap, screen(node(fields)), 'Tap the control')).toMatchObject({
          level: ['pay', 'order', 'delete'].includes(kind) ? 'irreversible' : 'external',
          payment: kind === 'pay' || kind === 'order',
          sensitive: { kind, confidence: 'high' },
        });
      }
    },
  );

  test.each([
    { text: 'Search submit', resourceId: 'com.example:id/submit' },
    { text: '提交搜索', resourceId: 'com.example:id/提交' },
    { text: 'Open draft' },
  ])('classifies an ordinary target as change: %j', (fields) => {
    expect(classifyPhoneAction(tap, screen(node(fields)), fields.text)).toMatchObject({
      level: 'change',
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
    expect(classifyPhoneAction(tap, screen(container, selected, adjacent)).level).toBe('change');
  });

  const query = node({
    index: 1,
    editable: true,
    focused: true,
    searchAction: true,
    text: '杭州西湖日落',
    bounds: { left: 100, top: 0, right: 360, bottom: 50 },
  });
  const search = node({ text: '搜索' });
  const submit = '提交“杭州西湖日落”搜索';
  test.each([tap, { type: 'tap_ref', ref: '@e1' }, { type: 'press_key', key: 'search' }] as const)(
    'allows a verified search with its actual query in the description via $type',
    (action) => {
      expect(classifyPhoneAction(action, screen(search, query), submit)).toMatchObject({
        level: 'change',
        payment: false,
        sensitive: { kind: null },
      });
    },
  );

  test('does not trust search wording over a different target, query or effect', () => {
    for (const observation of [
      screen(node({ text: '提交' }), query),
      screen(search, { ...query, text: '其他' }),
      screen(search, { ...query, focused: false }),
      screen(search, query, { ...query, index: 2 }),
      screen(search, query, detail('Total $40')),
      screen({ ...search, resourceId: 'app:id/submitOrder' }, query),
    ]) {
      expect(classifyPhoneAction(tap, observation, submit).level).not.toBe('change');
    }
    for (const kind of ['order', 'pay', 'publish', 'delete', 'send'] as const)
      expect(classifyPhoneAction(tap, screen(search, query), submit, kind).level).not.toBe(
        'change',
      );
    expect(
      classifyPhoneAction(tap, screen(search, query), '提交“杭州西湖日落”搜索并授权').level,
    ).toBe('external');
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
    ).toMatchObject({
      level: 'irreversible',
      payment: false,
      sensitive: { kind: 'delete', confidence: 'high' },
    });
  });

  test('treats typing into a focused draft as change even when a send button is visible', () => {
    const draft = node({ text: 'Draft mentions $19.99', editable: true, focused: true });
    const send = node({ index: 1, text: 'Send' });
    expect(
      classifyPhoneAction(
        { type: 'input_text', text: 'Please send the notes' },
        screen(draft, send),
      ),
    ).toMatchObject({ level: 'change', sensitive: { kind: null } });
  });

  test('requires confirmation when a target is ambiguous or the decision signals risk', () => {
    const neutral = screen(node({ text: 'Continue' }));
    expect(classifyPhoneAction(tap, screen())).toMatchObject({
      level: 'unknown',
      sensitive: { kind: 'other', confidence: 'low' },
    });
    expect(classifyPhoneAction(tap, neutral, '转发消息')).toMatchObject({
      level: 'external',
      sensitive: { kind: 'send', confidence: 'low' },
    });
    expect(classifyPhoneAction(tap, neutral, 'Continue', 'order')).toMatchObject({
      level: 'irreversible',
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

  test('keeps ordinary browsing, public feed login links, and checkout navigation available', () => {
    expect(
      detectPhoneTakeover(screen(node({ text: 'Account settings' }), node({ text: 'Checkout' }))),
    ).toBeNull();
    expect(
      detectPhoneTakeover(screen(node({ text: '登录' }), node({ text: '推荐视频' }))),
    ).toBeNull();
    expect(
      detectPhoneTakeover(
        screen(node({ text: 'Sign in' }), node({ editable: true, hintText: 'Phone number' })),
      ),
    ).toBe('login');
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

test.each(['Pay €19,99', 'Confirm • ¥50', 'Continue for 19.99 USD', '确认 39 元'])(
  'keeps monetary evidence ahead of a generic or external label in %s',
  (text) => {
    const observation = screen(node({ text, contentDescription: 'Send', resourceId: 'send' }));
    expect(classifyPhoneAction(tap, observation, 'Send the draft')).toMatchObject({
      level: 'irreversible',
      payment: true,
      sensitive: { kind: 'pay' },
    });
  },
);

test('treats feedback submission as an external action', () => {
  expect(classifyPhoneAction(tap, screen(node({ text: 'Send feedback' })))).toMatchObject({
    level: 'external',
    payment: false,
  });
});

test('a verified creation tab resolves publish wording without silencing payment or real posting', () => {
  const tabs = ['Home', 'Shop', 'Post', 'Inbox', 'Profile'].map((contentDescription, index) =>
    node({
      index,
      contentDescription,
      center: { x: index * 72 + 36, y: 600 },
      bounds: { left: index * 72, right: (index + 1) * 72, top: 560, bottom: 640 },
    }),
  );
  const action = { type: 'tap_ref', ref: '@e3' } as const;
  expect(classifyPhoneAction(action, screen(...tabs), '点击发布入口', 'publish').level).toBe(
    'change',
  );
  expect(
    classifyPhoneAction({ type: 'tap', x: 180, y: 600 }, screen(...tabs), 'New post').level,
  ).toBe('change');
  expect(classifyPhoneAction(action, screen(...tabs), 'Pay and publish').payment).toBe(true);
  expect(classifyPhoneAction(action, screen(...tabs, node({ editable: true })), 'Post').level).toBe(
    'external',
  );
});

test.each(['发布', '发日常', '发笔记'])(
  'keeps %s protected without a verified creation tab',
  (contentDescription) => {
    const observation = {
      ...screen(node({ contentDescription })),
      packageName: 'com.xingin.xhs',
      activityName: 'com.xingin.xhs.index.v2.IndexActivityV2',
    };
    expect(classifyPhoneAction({ type: 'tap_ref', ref: '@e1' }, observation)).toMatchObject({
      level: 'external',
      requiresAsk: true,
      sensitive: { kind: 'publish' },
    });
  },
);
