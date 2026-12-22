import type { MessageListItem } from '../types';

// 流式助手消息高度持续变化，不能成为 MVCP 的数据恢复锚点。
export function shouldRestoreMessagePosition(item: MessageListItem): boolean {
  return !(item.role === 'assistant' && item.status === 'pending');
}

export function messageKeyExtractor(item: MessageListItem) {
  return item.branch?.key ?? item.id;
}

// LegendList 按角色维护真实尺寸均值；空助手行单独分类，避免用长回复均值估算 loading 行。
export function getMessageRowType(item: MessageListItem) {
  if (item.role === 'system') {
    return 'system';
  }
  if (item.role !== 'assistant') {
    return item.role;
  }

  return item.data.parts?.length ? 'assistant' : 'assistant-empty';
}
