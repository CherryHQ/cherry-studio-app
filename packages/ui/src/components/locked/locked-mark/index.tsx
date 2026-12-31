import { cn } from '../../../utils/cn';
import { useLockedAppearance } from '../locked-context';

/** The owner's mark in a locked component's affordance slot, or after a managed item's name. */
export function LockedMark({ className, compact }: { className?: string; compact?: boolean }) {
  const { icon: Icon } = useLockedAppearance();
  return (
    <Icon
      className={cn('size-4 shrink-0 text-muted-foreground', compact && 'size-3.5', className)}
    />
  );
}
