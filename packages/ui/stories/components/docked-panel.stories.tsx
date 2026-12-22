import {
  DockedPanel,
  FileBrowserRow,
  FilePlaceholder,
  type PanelDock,
  useDockedPanel,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { useSharedValue } from 'react-native-reanimated';

const meta = { title: 'Components/Docked panel' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

function Example() {
  const panel = useDockedPanel();
  const [dock, setDock] = useState<PanelDock>();
  const accessory = useSharedValue(0);
  return (
    <ContentStack size="fill" align="center" justify="center">
      <Typography.Body>
        {dock ? `${dock.side} ${Math.round(dock.yRatio * 100)}%` : 'Drag or tap the handle'}
      </Typography.Body>
      <DockedPanel
        active
        handleHint="Drag to reposition"
        handleLabel="Tasks and files"
        controller={panel}
        bottomAccessoryHeight={accessory}
        contentTopInset={0}
        contentBottomInset={0}
        initialDock={dock}
        onDockChange={setDock}
        hasTurnDirectory
        keyboardOffset={0}
      >
        <DockedPanel.Contents>
          <DockedPanel.Section kind="tasks" title="Tasks">
            <DockedPanel.Task
              title="Read transcript"
              state="completed"
              status="Completed"
              onPress={panel.close}
            />
            <DockedPanel.Task title="Format notes" state="running" status="Running" />
          </DockedPanel.Section>
          <DockedPanel.Section kind="files" title="Files" divided>
            <FileBrowserRow
              name="Notes.txt"
              description="Today"
              onPress={panel.close}
              preview={<Typography.Caption>TXT</Typography.Caption>}
            />
            <FilePlaceholder.Row />
          </DockedPanel.Section>
        </DockedPanel.Contents>
      </DockedPanel>
    </ContentStack>
  );
}
export const TasksAndFiles: Story = { render: () => <Example /> };
