import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import LanguagesIcon from '@cherrystudio/app-icons/icons/languages';
import Trash2Icon from '@cherrystudio/app-icons/icons/trash-2';
import { ActionEditor, type ActionEditorItem } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';

const meta = { title: 'Components/Action editor' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
const options = { Copy: CopyIcon, Translate: LanguagesIcon };
type Action = keyof typeof options;

function Example() {
  const [pinned, setPinned] = useState<Action[]>(['Copy']);
  const [more, setMore] = useState<Action[]>(['Translate']);
  function item(id: Action): ActionEditorItem {
    const active = pinned.includes(id);
    const toggle = active ? 'Move to more' : 'Pin';
    return {
      id,
      icon: options[id],
      label: id,
      accessibilityLabels: {
        moveUp: `Move ${id} up`,
        moveDown: `Move ${id} down`,
        moveToTop: 'Move to top',
      },
      toggleLabel: `${toggle} ${id}`,
      toggleMenuLabel: toggle,
      onToggle: () => {
        setPinned(active ? pinned.filter((action) => action !== id) : [...pinned, id]);
        setMore(active ? [id, ...more] : more.filter((action) => action !== id));
      },
    };
  }
  return (
    <ActionEditor
      counter={`${pinned.length}/2`}
      preview={{ title: 'Preview', sample: '1.2k · 2.1 s', emptyLabel: 'No pinned actions' }}
      pinned={{
        title: 'Pinned',
        items: pinned.map(item),
        emptyLabel: 'Pin up to two actions',
        onReorder: () => setPinned(pinned.toReversed()),
      }}
      overflow={{
        title: 'More',
        items: more.map(item),
        canPin: pinned.length < 2,
        limitHint: 'Unpin an action to make room.',
        locked: { icon: Trash2Icon, label: 'Delete', description: 'Always last' },
        onReorder: () => setMore(more.toReversed()),
      }}
    />
  );
}
export const Customize: Story = { render: () => <Example /> };
