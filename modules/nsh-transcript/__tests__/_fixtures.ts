import type { TranscriptAppearance, TranscriptRow } from '../protocol';

export const appearance: TranscriptAppearance = {
  primary: '#4466ee',
  success: '#008800',
  actionSize: 15,
  actionPadding: 6,
  actionHitSlop: 8,
  rowPadding: 16,
  assistantPadding: 12,
  userPadding: 8,
  authorSize: 24,
  labels: { copy: 'Copy' },
  showDetails: 'Show',
  scrollToBottom: 'Latest',
  background: '#ffffff',
  foreground: '#171717',
  muted: '#767676',
  destructive: '#b82222',
  secondary: '#f0f0f0',
  link: '#0066ff',
  bubble: '#eeeaff',
  fontSize: 16,
  lineHeight: 24,
  captionSize: 13,
};
export const question: TranscriptRow = {
  id: 'q',
  role: 'user',
  text: 'Question',
  pending: false,
  details: false,
};
export function answer(text: string, pending = true): TranscriptRow {
  return { id: 'a', role: 'assistant', text, pending, details: false };
}
