# 订阅页 H5 接入文档（Native ↔ H5 Bridge v1）

本文档说明 Cherry Mobile 与 H5 订阅页之间的分工、入口下发规则、JS Bridge 协议、降级策略与本地联调方式。

---

## 一、职责划分

| 层次 | 负责内容 | 不负责 |
| --- | --- | --- |
| **Native（Cherry Mobile）** | 支付渠道决策、App Store / Google Play 实时询价、支付宝下单/轮询/结算弹窗（`Order.Sheet`）、交易验单、未登录回跳续接、恢复购买、协议外链解析打开、异常降级回原生 `SubscriptionSheet` | 未订阅转换页的排版、头图、卖点、模型额度表、主按钮样式 |
| **H5** | 未订阅页的全部 UI 展示与交互（顶部关闭按钮、套餐切换 Tabs、头图/背景/卖点/模型额度表、主按钮、协议复选框、恢复购买与 Web 订阅入口、加载态与动效） | 不持有登录 Token/Cookie、不直接调支付或验单接口、不写死商店价格、不直接跳转外部支付 URL |

> **已订阅状态保持原生**：当 `summary.isSubscribed === true` 时，客户端始终使用原生 `SubscriptionSheet` 展示已订阅管理态，不会加载 H5。

---

## 二、入口 URL 下发与域名白名单

1. **服务端下发字段**：在 `GET /plans`（`CloudPlansSchema`）与 `GET /public/plans`（`CloudPublicPlansSchema`）顶层响应中可选返回：

   ```json
   {
     "subscription_page_url": "https://cloud.cherryai.com.cn/app/subscription"
   }
   ```

   - 不返回、为空或未通过白名单校验时，客户端自动展示原生 `SubscriptionSheet`（天然支持灰度与审核期一键回切）。
2. **生产域名白名单**：仅允许 `https://`，且 hostname 为 `cherryai.com.cn`、`cherryai.com` 或其子域（不允许 URL 中携带账号密码或控制字符，最长 2048 字符）。
3. **WebView 导航限制**：容器通过 `onShouldStartLoadWithRequest` 仅放行与初始 `subscription_page_url` 同源（`origin` 相同）的请求及 `about:blank`，并禁用多窗口弹窗；所有外链必须通过 `open_legal_link` 指令交由原生打开。
4. **本地联调热更新**：`__DEV__` 模式下可通过环境变量覆盖：

   ```bash
   EXPO_PUBLIC_SUBSCRIPTION_H5_URL=http://127.0.0.1:5173/
   ```

   开发模式下额外允许 `http://localhost`、`http://127.0.0.1`、`http://10.0.2.2` 及私有局域网 IPv4（`10.*` / `192.168.*` / `172.16–31.*`）以及任意 `https://` 地址。

---

## 三、Bridge 协议（`window.CherrySubscriptionBridge`）

客户端在页面脚本执行前（`injectedJavaScriptBeforeContentLoaded`）注入全局对象 `window.CherrySubscriptionBridge`。

### 1. 对象签名

```ts
export interface CherrySubscriptionBridge {
  readonly version: 1;
  getState(): SubscriptionH5State | null;
  subscribe(listener: (state: SubscriptionH5State) => void): () => void;
  send(command: SubscriptionH5Command): void;
}

declare global {
  interface Window {
    CherrySubscriptionBridge?: CherrySubscriptionBridge;
  }
}
```

### 2. Native → H5 状态快照（`SubscriptionH5State`）

```ts
export type SubscriptionH5PrimaryActionMode =
  | 'subscribe' // 可直接发起购买（含首月优惠、待支付订单恢复）
  | 'sign_in' // 需要重新登录（reauth / legacy_session）
  | 'manage' // 已订阅管理态（通常原生直接渲染）
  | 'retry_store' // 商店询价失败，允许点击重试
  | 'disabled'; // 不可购买 / 正在加载 / 渠道不可用

export type SubscriptionH5PlanSnapshot = {
  id: string;
  displayName: string;
  priceLabel?: string; // 商店实时价格或服务端价格（iOS/Google Play 以原生为准）
  offerBadge?: string; // 如首月特惠角标
  storeDescription?: string; // App Store 等商店返回的描述
  canPurchase: boolean;
};

export type SubscriptionH5State = {
  version: 1;
  locale: string; // 如 'zh-CN' / 'en-US'
  theme: 'light' | 'dark';
  platform: 'ios' | 'android';
  region?: string; // 如 'cn' / 'global'
  safeArea: {
    top: number;
    right: number;
    bottom: number;
    left: number;
  };
  isSignedIn: boolean;
  requiresSignIn: boolean;
  isSubscribed: boolean;
  activePlanId?: string;
  activeExpiresAt?: string;
  plans: readonly SubscriptionH5PlanSnapshot[];
  selectedPlanId?: string;
  contextualModelName?: string; // 从锁定模型入口进入时的模型名称
  primaryActionMode: SubscriptionH5PrimaryActionMode;
  primaryCtaLabel?: string; // 若有值（如“重试”/“继续支付”/首月优惠文案），优先使用
  isLoading: boolean;
  isPrimaryBusy: boolean;
  isRestoreBusy: boolean;
  initialAgreed: boolean; // 未登录点购买回跳后会自动为 true
  requiresAgreement: boolean; // 为 true 时原生会二次校验 agreed === true
  canResumePendingOrder: boolean;
  supportsRestore: boolean; // 是否展示“恢复购买”入口
  supportsWebCheckout: boolean; // 是否展示“网页订阅”入口
  unavailableNotice?: string;
  legalFootnote?: string;
};
```

> **重要**：
> - `plans[].priceLabel` 在 App Store / Google Play 场景下取自商店实时询价结果；H5 必须直接展示 `priceLabel`，不得在前端写死价格。
> - `isLoading === true` 或 `primaryActionMode === 'disabled'` 时应禁用主按钮并展示对应加载/不可用提示（`unavailableNotice`）。

### 3. H5 → Native 指令集（`SubscriptionH5Command`）

原生对所有消息做严格的 Zod 校验，未知或非法消息会被直接忽略。

```ts
export type SubscriptionH5LegalLinkKind = 'terms' | 'quota_details';

export type SubscriptionH5Command =
  | { type: 'ready' }
  | { type: 'select_plan'; planId: string }
  | { type: 'subscribe'; planId?: string; agreed: boolean }
  | { type: 'restore' }
  | { type: 'open_web_checkout' }
  | { type: 'open_legal_link'; kind: SubscriptionH5LegalLinkKind }
  | { type: 'close' };
```

| 指令 | 触发时机 | 原生行为 |
| --- | --- | --- |
| `ready` | H5 完成首屏挂载并注册 `subscribe` 后立即发送 | 取消 4 秒超时定时器，立即下发首份 `SubscriptionH5State`，隐藏原生 loading 遮罩 |
| `select_plan` | 用户切换套餐 Tab | 同步切换当前套餐并重新推送含对应价格、角标与按钮状态的快照 |
| `subscribe` | 用户点击底部主按钮 | 校验并发锁与 `requiresAgreement && !agreed` 后，按当前态触发登录 / 支付 / 支付宝弹窗 / 重试询价 |
| `restore` | 用户点击「恢复购买」 | 仅当 `supportsRestore === true` 时触发原生恢复购买 |
| `open_web_checkout` | 用户点击「网页订阅」 | 仅当 `supportsWebCheckout === true` 时触发原生 Web 结账 |
| `open_legal_link` | 用户点击协议或额度说明链接 | **只传枚举**，原生通过 `legalLinks.ts` 解析地区 URL 并用系统浏览器打开 |
| `close` | 用户点击关闭按钮 | 关闭当前 `/subscription` 路由 |

---

## 四、握手时序与自动降级规则

1. 原生挂载 `WebSurface` 并覆上一层 `<ContentState.Loading />`（背景色跟随 `theme` 防白屏）。
2. H5 加载并执行 `bridge.subscribe(cb)` 后发送 `{ type: 'ready' }`。
3. 原生收到 `ready` 后立即下发首份 `SubscriptionH5State` 并移除 Loading 遮罩；后续状态变化（价格返回、登录态、busy 态、深浅色切换等）自动推送新快照。
4. **自动降级回原生 `SubscriptionSheet` 的条件**：
   - 挂载后 **4000ms** 内未收到 `{ type: 'ready' }`；
   - WebView 触发 `onError`；
   - HTTP 响应状态码 `>= 400`（`onHttpError`）；
   - WebView 渲染进程崩溃（`onRenderProcessGone`）。
5. **支付宝结账面板叠加**：在 Android CN 支付宝流程中，用户点击 H5 主按钮触发下单后，原生会自动弹出 `Order.Sheet` 覆盖在 WebView 上方处理报价确认与支付等待，H5 只需保持页面静默即可（`pointerEvents` 已自动锁定）。

---

## 五、H5 接入示例（React Hook + 浏览器 Mock）

```ts
import { useEffect, useState } from 'react';

export function useCherrySubscriptionBridge(mockState?: SubscriptionH5State) {
  const bridge = typeof window !== 'undefined' ? window.CherrySubscriptionBridge : undefined;
  const [state, setState] = useState<SubscriptionH5State | null>(
    () => bridge?.getState() ?? mockState ?? null,
  );

  useEffect(() => {
    if (!bridge) return;
    const unsubscribe = bridge.subscribe((next) => setState(next));
    bridge.send({ type: 'ready' });
    return unsubscribe;
  }, [bridge]);

  const send = (command: SubscriptionH5Command) => {
    if (bridge) {
      bridge.send(command);
      return;
    }
    // 浏览器本地联调兜底
    console.info('[MockBridge send]', command);
  };

  return { state, send, isInApp: Boolean(bridge) };
}
```

### 浏览器本地联调 Mock 状态示例

```ts
export const DEV_MOCK_STATE: SubscriptionH5State = {
  version: 1,
  locale: 'zh-CN',
  theme: 'light',
  platform: 'ios',
  region: 'cn',
  safeArea: { top: 59, right: 0, bottom: 34, left: 0 },
  isSignedIn: true,
  requiresSignIn: false,
  isSubscribed: false,
  plans: [
    {
      id: 'cherry-plus',
      displayName: 'Cherry Plus',
      priceLabel: '¥19.90/月',
      canPurchase: true,
    },
  ],
  selectedPlanId: 'cherry-plus',
  primaryActionMode: 'subscribe',
  isLoading: false,
  isPrimaryBusy: false,
  isRestoreBusy: false,
  initialAgreed: false,
  requiresAgreement: true,
  canResumePendingOrder: false,
  supportsRestore: true,
  supportsWebCheckout: false,
  legalFootnote: '自动续费与账单请通过平台订阅管理修改。',
};
```
