import FileIcon from '@cherrystudio/app-icons/icons/file';
import { ArchiveList, FileCollection, FileTree, Glyph } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { fn } from 'storybook/test';

const meta = { title: 'Components/File browser' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const preview = <Glyph icon={FileIcon} size="preview" tone="muted" />;
const items = [
  { value: 'all', label: 'All' },
  { value: 'doc', label: 'Documents' },
];

function Collection() {
  const [value, setValue] = useState('all');
  return (
    <FileCollection topInset={0}>
      <FileCollection.Header>
        <FileCollection.Filters
          accessibilityLabel="File types"
          items={items}
          value={value}
          onValueChange={setValue}
        />
      </FileCollection.Header>
      <FileCollection.List
        bottomInset={0}
        data={['Reference.pdf', 'Notes.txt']}
        keyExtractor={(name) => name}
        renderItem={({ item, index }) => (
          <FileCollection.Entry
            active={index === 0}
            name={item}
            description="Today"
            preview={preview}
            onPress={fn()}
            manageLabel={`Manage ${item}`}
            menuItems={[{ id: 'rename', label: 'Rename', onPress: fn() }]}
          />
        )}
      />
    </FileCollection>
  );
}

function Tree() {
  const [expanded, setExpanded] = useState(true);
  const [selected, setSelected] = useState(false);
  const [linked, setLinked] = useState(false);
  const toggle = {
    label: expanded ? 'Collapse' : 'Expand',
    expanded,
    onPress: () => setExpanded(!expanded),
  };
  return (
    <ContentStack gap="group">
      <FileTree.Upload
        action={{ label: 'Upload', onPress: fn() }}
        disabled={false}
        heading="Recent"
      />
      <FileTree.Folder name="References" depth={0} toggle={toggle}>
        <FileTree.FileChoice
          availability="enabled"
          depth={1}
          name="Notes.txt"
          description="Today"
          selected={selected}
          onPress={() => setSelected(!selected)}
          preview={preview}
          recyclingKey="notes"
        />
        <FileTree.FileChoice
          availability="unavailable"
          depth={1}
          name="Notes.txt"
          description="Already added"
          selected
          onPress={fn()}
          preview={preview}
          recyclingKey="other"
        />
      </FileTree.Folder>
      <FileTree.Location
        select={{ label: 'None', onPress: () => setLinked(false) }}
        disabled={false}
        selected={!linked}
        depth={0}
      />
      <FileTree.Location
        select={{ label: 'References', onPress: () => setLinked(true) }}
        disabled={false}
        selected={linked}
        depth={0}
        toggle={toggle}
      />
      {expanded ? (
        <FileTree.Contents depth={1}>
          <FileTree.Preview
            action={{ label: 'Open notes', onPress: fn() }}
            name="Notes.txt"
            preview={<Glyph icon={FileIcon} size="action" />}
            disabled={false}
          />
        </FileTree.Contents>
      ) : null}
    </ContentStack>
  );
}

export const Browser: Story = { render: () => <Collection /> };
export const TreeTargets: Story = { render: () => <Tree /> };

export const RetainedFiles: Story = {
  render: () => (
    <ArchiveList
      notice="Recently removed files"
      data={['Notes.txt']}
      keyExtractor={(name) => name}
      renderItem={({ item }) => (
        <ArchiveList.Item
          title={item}
          description="7 days left"
          disabled={false}
          actions={[
            {
              id: 'restore',
              label: 'Restore',
              accessibilityLabel: 'Restore Notes.txt',
              onPress: fn(),
            },
          ]}
          preview={<ArchiveList.Thumbnail folder={false} recyclingKey={item} />}
        />
      )}
    />
  ),
};
