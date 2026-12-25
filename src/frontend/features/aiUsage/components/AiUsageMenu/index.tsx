import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import { ActionMenu, Button, Glyph, type MenuItem } from '@cherrystudio/ui/components';

export function AiUsageMenu({
  label,
  accessibilityLabel = label,
  items,
}: {
  label: string;
  accessibilityLabel?: string;
  items: readonly MenuItem[];
}) {
  return (
    <ActionMenu items={items}>
      <Button accessibilityLabel={accessibilityLabel} size="sm" variant="ghost">
        <Button.Label>{label}</Button.Label>
        <Glyph icon={ChevronDownIcon} size="caption" tone="muted" />
      </Button>
    </ActionMenu>
  );
}
