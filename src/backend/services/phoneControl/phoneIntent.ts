import type {
  PhoneControlObservation as Screen,
  PhoneControlUiTreeNode as Node,
} from '@/shared/contracts/phoneControl';

import type { PhoneOperatorDecider } from './PhoneOperatorAgent';

export type PhoneIntent =
  | { type: 'search'; query: string; read: boolean }
  | { type: 'draft'; text: string };

// A model can omit optional fields or split one request into separate calls. Only fill
// gaps from a single explicitly quoted value in this turn for the resolved app.
export function resolvePhoneIntent(
  intent?: PhoneIntent,
  userText?: string,
  label?: string,
): PhoneIntent | undefined {
  if (!userText || !label || intent?.type === 'draft') return intent;
  const parts = /^([^“”"]*)(?:“([^“”"]+)”|"([^“”"]+)")([^“”"]*)$/.exec(userText);
  if (!parts) return intent;
  const prefix = parts[1]!.trim();
  const value = parts[2] ?? parts[3]!;
  const suffix = parts[4]!.trim();
  if (
    !value.trim() ||
    !prefix.toLowerCase().includes(label.toLowerCase()) ||
    /不要|禁止|别|无需|不用|不想|不许|\b(?:never|not|don't|avoid)\b/i.test(prefix)
  )
    return intent;
  if (
    /(?:搜索|搜尋|查找|\bsearch(?: for)?)\s*[:：]?\s*$/i.test(prefix) &&
    /^[，,。.\s]*(?:然后|并|再|and\s+|then\s+)?(?:打开|阅读|查看|点开|open\s+|read\s+)(?:第一[条篇个项]|(?:the\s+)?first\b)/i.test(
      suffix,
    ) &&
    value.length <= 200 &&
    (!intent || intent.query === value)
  ) {
    return { type: 'search', query: value, read: true };
  }
  if (
    !intent &&
    value.length <= 300 &&
    /(?:新建|创建|撰写|写)[^，。.!?]{0,20}(?:文字|笔记|草稿|帖子)|\b(?:draft|compose|write)\b/i.test(
      prefix,
    ) &&
    /(?:正文|原文|内容|文案|文字|text|content)(?:是|为| is)?\s*[:：]?\s*$/i.test(prefix) &&
    /(?:严禁|不要|禁止|不许|不)(?:发布|发送)|(?:do not|don't|never) (?:post|publish|send)/i.test(
      suffix,
    )
  ) {
    return { type: 'draft', text: value };
  }
  return intent;
}

type Decision = Awaited<ReturnType<PhoneOperatorDecider>>;
type Stage =
  | 'start'
  | 'query'
  | 'entered'
  | 'results'
  | 'detail'
  | 'compose'
  | 'editor'
  | 'typing'
  | 'written'
  | 'preview'
  | 'review';
type Step =
  | (Extract<Decision, { type: 'action' }> & { next: Stage })
  | Extract<Decision, { type: 'complete' | 'error' }>;

const SEARCH = /^(search|find|搜索|搜尋|搜一搜|查找)$/i;
const BACK = /^(back|返回)$/i;
const COMPOSE =
  /^(compose|create post|new post|new note|write|新建笔记|写笔记|发起创作|开始创作|写文字|写文章|撰写|新建动态)$/i;
const TEXT = /^(write text|text|text post|写文字|文字|纯文字|文字笔记)$/i;
const NEXT = /^(next|preview|review|下一步|预览|预覽)$/i;
const PUBLISH = /^(publish|post|share|send|发布|發佈|发笔记|发日常|发表|發表|发送|分享)$/i;
const PREVIEW = /^(preview|review|预览|预覽|确认内容)$/i;

function matches(node: Node, pattern: RegExp) {
  return [node.text, node.hintText, node.contentDescription].some(
    (s) => s && pattern.test(s.trim()),
  );
}

function unique(nodes: Node[]) {
  return nodes.length === 1 ? nodes[0] : undefined;
}

function control(screen: Screen, pattern: RegExp) {
  return unique(
    screen.uiTree.filter(
      (n) => n.enabled !== false && n.clickable && !n.editable && matches(n, pattern),
    ),
  );
}

// A middle creation tab navigates within a bottom bar. A standalone publish control never qualifies.
export function isComposeTab(screen: Screen, node: Node) {
  if (
    !node.clickable ||
    node.text ||
    !matches(node, /^(发布|發佈|create|compose|post|新建|加号|\+)$/i) ||
    node.center.y < screen.height * 0.8 ||
    screen.uiTree.some((n) => n.editable)
  )
    return false;
  const { top, bottom } = node.bounds;
  const tabs = screen.uiTree
    .filter((n) => n.clickable && n.bounds.top === top && n.bounds.bottom === bottom)
    .sort((a, b) => a.bounds.left - b.bounds.left);
  return (
    tabs.length === 5 &&
    tabs[2] === node &&
    tabs.every((tab, i) => i === 0 || tabs[i - 1]!.bounds.right === tab.bounds.left) &&
    matches(tabs[0]!, /^(home|首页|首頁|主页)$/i) &&
    matches(tabs[4]!, /^(me|profile|我|我的|个人中心)$/i)
  );
}

function tap(node: Node | undefined, description: string, next: Stage): Step | undefined {
  if (!node || node.enabled === false) return;
  return {
    type: 'action',
    description,
    action: { type: 'tap_ref', ref: node.ref ?? `@e${node.index + 1}` },
    next,
  };
}

function scroll(screen: Screen, next: Stage): Step | undefined {
  if (!screen.uiTree.some((n) => n.scrollable)) return;
  const x = Math.round(screen.width / 2);
  return {
    type: 'action',
    description: 'Scroll',
    next,
    action: {
      type: 'swipe',
      from: { x, y: Math.round(screen.height * 0.75) },
      to: { x, y: Math.round(screen.height * 0.38) },
      durationMs: 410,
    },
  };
}

function resultLabels(screen: Screen) {
  // Select a caption inside a clickable card or row, excluding author links and controls.
  const containers = screen.uiTree.filter(
    (n) =>
      n.clickable &&
      n.enabled !== false &&
      !n.editable &&
      n.bounds.right - n.bounds.left > screen.width * 0.3 &&
      n.bounds.top > screen.height * 0.14,
  );
  return screen.uiTree.filter(
    (n) =>
      !n.clickable &&
      !n.editable &&
      n.text &&
      n.text.length > 2 &&
      n.bounds.right - n.bounds.left > screen.width * 0.3 &&
      containers.some(
        (card) =>
          card.bounds.left <= n.bounds.left &&
          card.bounds.right >= n.bounds.right &&
          card.bounds.top <= n.bounds.top &&
          card.bounds.bottom >= n.bounds.bottom,
      ),
  );
}

function readArticle(screen: Screen, scrolls: number): Step | undefined {
  const author = screen.uiTree.find((n) =>
    /author|nickname|user_name/i.test(n.resourceId ?? ''),
  )?.text;
  const body = screen.uiTree.filter(
    (n) =>
      !n.editable &&
      n.text &&
      n.bounds.right - n.bounds.left > screen.width * 0.8 &&
      !/^共.*条评论/.test(n.text) &&
      n.className?.endsWith('TextView'),
  );
  if (body.length >= 2 && (author || body.some((n) => (n.text?.length ?? 0) > 50))) {
    return {
      type: 'complete',
      summary: JSON.stringify({ author, title: body[0]!.text, excerpt: body[1]!.text }),
    };
  }
  if (scrolls < 2 && (author || control(screen, BACK))) return scroll(screen, 'detail');
}

function searchField(screen: Screen, button = control(screen, SEARCH)) {
  return unique(
    screen.uiTree.filter(
      (n) =>
        n.editable &&
        n.enabled !== false &&
        (n.searchAction ||
          matches(n, SEARCH) ||
          /search|query/i.test(n.resourceId ?? '') ||
          (button && Math.abs(n.center.y - button.center.y) < screen.height * 0.05)),
    ),
  );
}

function hasQuery(field: Node, query: string) {
  return (
    !field.isShowingHintText &&
    (field.text === query ||
      field.text?.replace(/^(?:搜索|搜尋|search)\s*[,，:：]\s*/i, '') === query)
  );
}

// Native focus can lag behind a dispatched write. Verify the same editor on a fresh tree;
// never paste twice or accept a substring of another field.
export function confirmsInput(before: Screen, after: Screen | null, text: string) {
  if (
    !before.packageName ||
    before.packageName !== after?.packageName ||
    before.displayId !== after.displayId ||
    before.activityName !== after.activityName ||
    after.blockedReason ||
    after.hasPasswordField
  )
    return false;
  const focused = (s: Screen) =>
    unique(s.uiTree.filter((n) => n.editable && n.focused && n.enabled !== false));
  const original = focused(before);
  const current = focused(after);
  if (
    !original ||
    !current ||
    current.isShowingHintText ||
    original.resourceId !== current.resourceId ||
    original.className !== current.className ||
    original.bounds.top !== current.bounds.top ||
    original.bounds.left !== current.bounds.left
  )
    return false;
  return (
    current.text === text ||
    (original === searchField(before) && current === searchField(after) && hasQuery(current, text))
  );
}

function search(
  screen: Screen,
  intent: Extract<PhoneIntent, { type: 'search' }>,
  stage: Stage,
  scrolls: number,
): Step | undefined {
  const nodes = screen.uiTree;
  const button = control(screen, SEARCH);
  const field = searchField(screen, button);
  if (stage === 'detail') {
    if (!nodes.some((n) => n.text === intent.query && n.clickable))
      return readArticle(screen, scrolls);
    return;
  }
  if (stage === 'results') {
    if (
      (!nodes.some((n) => n.text === intent.query) && !(field && hasQuery(field, intent.query))) ||
      screen.keyboardVisible
    )
      return;
    const results = resultLabels(screen);
    if (!results.length) {
      if (scrolls < 2 && nodes.some((n) => matches(n, /^(综合|全部|最新|results|all|top)$/i)))
        return scroll(screen, 'results');
      return;
    }
    if (!intent.read)
      return {
        type: 'complete',
        summary: JSON.stringify({
          query: intent.query,
          results: results.slice(0, 4).map((n) => n.text),
        }),
      };
    return tap(results[0], 'Open first result', 'detail');
  }
  if (!field && stage === 'start') {
    const query =
      button &&
      nodes.find(
        (n) =>
          n.clickable &&
          n.text &&
          !n.editable &&
          n.bounds.right - n.bounds.left > screen.width * 0.5 &&
          Math.abs(n.center.y - button.center.y) < screen.height * 0.05,
      );
    return tap(query ?? button, 'Open search', 'query');
  }
  if (!field?.focused) return stage === 'start' ? tap(field, 'Focus search', 'query') : undefined;
  if (!hasQuery(field, intent.query)) {
    if (stage === 'entered') return;
    return {
      type: 'action',
      action: { type: 'input_text', text: intent.query },
      description: 'Enter query',
      next: 'entered',
    };
  }
  if (button) return tap(button, 'Search', 'results');
  if (field.searchAction)
    return {
      type: 'action',
      action: { type: 'press_key', key: 'search' },
      description: 'Search',
      next: 'results',
    };
}

function draft(screen: Screen, text: string, stage: Stage): Step | undefined {
  const nodes = screen.uiTree;
  const fields = nodes.filter((n) => n.editable && n.enabled !== false);
  const field = unique(fields);

  if (stage === 'start') {
    const entry = nodes.find((n) => isComposeTab(screen, n)) ?? control(screen, COMPOSE);
    if (entry) return tap(entry, 'Open creator', 'compose');
    const query = searchField(screen);
    if (
      !fields.some((n) => n.text && !n.isShowingHintText && n !== query) &&
      !nodes.some((n) => matches(n, /^(首页|home|主页)$/i)) &&
      nodes.some(
        (n) =>
          n.clickable &&
          (matches(n, SEARCH) || matches(n, /^(评论框|add a comment|like|点赞)( .*)?$/i)),
      )
    ) {
      return (
        tap(control(screen, BACK), 'Back', 'start') ?? {
          type: 'action',
          action: { type: 'back' },
          description: 'Back',
          next: 'start',
        }
      );
    }
  }
  const textEntry = control(screen, TEXT);
  if (stage === 'compose' && textEntry) return tap(textEntry, 'Write text', 'editor');
  if (stage === 'compose' || stage === 'editor' || stage === 'typing') {
    if (!field?.focused) {
      const prompt = unique(
        nodes.filter((n) =>
          matches(n, /^(说点什么|写下你的|分享你的|write something|what.s on your mind)/i),
        ),
      );
      return stage === 'typing' ? undefined : tap(field ?? prompt, 'Focus editor', 'typing');
    }
    if (field.text && !field.isShowingHintText)
      return { type: 'error', summary: 'The editor already contains text.' };
    return {
      type: 'action',
      action: { type: 'input_text', text },
      description: 'Enter draft',
      next: 'written',
    };
  }
  if (stage === 'written' && !fields.some((n) => n.text === text)) return;
  if (stage === 'written' || stage === 'preview' || stage === 'review') {
    const publish = nodes.some(
      (n) => n.clickable && matches(n, PUBLISH) && !isComposeTab(screen, n),
    );
    if (
      publish &&
      (fields.length || nodes.some((n) => matches(n, /^(存草稿|保存草稿|save draft)$/i)))
    )
      return {
        type: 'complete',
        summary: 'Text entered and verified. Reached final review. Nothing published or saved.',
      };
    if (
      stage === 'review' ||
      (stage === 'preview' && !nodes.some((n) => !n.clickable && matches(n, PREVIEW)))
    )
      return;
    const next = nodes.filter((n) => n.clickable && n.enabled !== false && matches(n, NEXT));
    const visible =
      screen.keyboardVisible || next.length > 1
        ? next.filter((n) => n.center.y < screen.height / 2)
        : next;
    return tap(
      unique(visible),
      stage === 'written' ? 'Preview draft' : 'Review draft',
      stage === 'written' ? 'preview' : 'review',
    );
  }
}

// Only advance after native dispatch. The same resolver is applied to the fresh pre-dispatch tree.
export class PhoneIntentPlan {
  private stage: Stage = 'start';
  private scrolls = 0;
  private waitingSince?: number;
  constructor(
    private readonly intent: PhoneIntent,
    private readonly packageName: string,
  ) {}
  next(screen: Screen): Step | undefined {
    if (screen.packageName !== this.packageName) return;
    return this.intent.type === 'search'
      ? search(screen, this.intent, this.stage, this.scrolls)
      : draft(screen, this.intent.text, this.stage);
  }
  waiting() {
    this.waitingSince ??= Date.now();
    return (
      Date.now() - this.waitingSince <
      (this.stage === 'preview' || this.stage === 'results' ? 6000 : 2500)
    );
  }
  commit(step: Extract<Step, { type: 'action' }>) {
    if (this.stage !== step.next) this.scrolls = 0;
    if (step.action.type === 'swipe') this.scrolls++;
    this.stage = step.next;
    this.waitingSince = undefined;
  }
}
