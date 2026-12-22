import type { MarkdownBlockRenderer } from '@cherrystudio/ui/components';
import { createContext } from 'react';

export type MessageBlocks = Readonly<Record<string, MarkdownBlockRenderer>>;
export type MessageBlockFactory = (messageId: string, partKey: string) => MessageBlocks;

// Only the assistant's main text opts into the host's extra blocks.
export const MessageBlockContext = createContext<MessageBlockFactory | undefined>(undefined);
