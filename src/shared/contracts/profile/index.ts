import * as z from 'zod';

const fraction = z.number().min(0).max(1);
export const ChatBackgroundFramingSchema = z.object({
  /** Fraction of the overflow cropped from the left and top edges. */
  x: fraction,
  y: fraction,
  zoom: z.number().min(1).max(3),
  intensity: fraction,
});
export type ChatBackgroundFraming = z.infer<typeof ChatBackgroundFramingSchema>;

/** A profile-local filename. The picker URI is intentionally never persisted. */
export const ChatBackgroundSchema = ChatBackgroundFramingSchema.extend({
  fileName: z.string().regex(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\.webp$/i),
});
export type ChatBackground = z.infer<typeof ChatBackgroundSchema>;
/** Following chat temporarily hides the sidebar's own photo without copying the chat file. */
export type SidebarBackground = { followsChat: boolean; photo: ChatBackground | null } | null;

export type ChatBackgroundChange =
  | { kind: 'reset' }
  | { kind: 'replace'; sourceUri: string; framing: ChatBackgroundFraming }
  | { kind: 'adjust'; fileName: string; framing: ChatBackgroundFraming };

export type SidebarBackgroundChange =
  | ChatBackgroundChange
  | { kind: 'follow-chat'; enabled: boolean };

export interface ProfileModule {
  persistAvatar(sourceUri: string): Promise<void>;
  resolveAvatar(avatar: string): Promise<string | undefined>;
  saveChatBackground(change: ChatBackgroundChange): Promise<void>;
  saveSidebarBackground(change: SidebarBackgroundChange): Promise<void>;
  resolveChatBackground(fileName: string): Promise<string | undefined>;
}
