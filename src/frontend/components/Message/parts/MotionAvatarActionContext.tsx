import { createContext, type ReactNode, use } from 'react';

export type MotionAvatarApplyAction = (sourceUri: string) => Promise<void>;

/** Lets a chat host apply a generated `.cavatar` directly to the active Agent without coupling message parts to agent APIs. */
const MotionAvatarActionContext = createContext<MotionAvatarApplyAction | undefined>(undefined);

export function MotionAvatarActionProvider({
  children,
  onApply,
}: {
  children: ReactNode;
  onApply?: MotionAvatarApplyAction;
}) {
  return <MotionAvatarActionContext value={onApply}>{children}</MotionAvatarActionContext>;
}

export function useMotionAvatarApply() {
  return use(MotionAvatarActionContext);
}
