import {
  Button,
  Catalog,
  ContentState,
  PageAction,
  ShortcutGrid,
  Section,
  LockedGroup,
} from '@cherrystudio/ui/components';
import {
  ActionRow,
  KeyboardForm,
  ReadingFrame,
  ScrollPage,
  PageFooter,
  StateRegion,
} from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { Gesture } from 'react-native-gesture-handler';
import { fn } from 'storybook/test';

const meta = { title: 'Components/Page layout' } satisfies Meta;
export default meta;

type Story = StoryObj<typeof meta>;
const entries = [
  {
    key: 'a',
    title: 'Release notes',
    description: 'An overview of the latest changes and improvements',
  },
  { key: 'b', title: 'Meeting summary', description: 'Extract actions and decisions' },
  { key: 'c', title: 'Translate' },
  { key: 'd', title: 'Proofread' },
];

function renderEntry(entry: (typeof entries)[number], isCard: boolean) {
  return (
    <Catalog.Entry
      title={entry.title}
      description={entry.description}
      icon={<Catalog.Mark name={entry.title} />}
      isCard={isCard}
      onPress={fn()}
    />
  );
}

export const Scrolling: Story = {
  render: () => (
    <ReadingFrame>
      <ScrollPage>
        <StateRegion spacing="page">
          <ContentState.Empty
            title="Connect a device"
            description="Scan the code on the other device."
          />
        </StateRegion>
      </ScrollPage>
      <PageAction disabled={false} label="Scan" onPress={fn()} />
    </ReadingFrame>
  ),
};

export const Form: Story = {
  render: () => (
    <KeyboardForm
      headerHeight={0}
      layout="column"
      footer={
        <ActionRow>
          <Button>Save</Button>
          <Button variant="secondary">Test</Button>
        </ActionRow>
      }
    >
      <Button variant="secondary">Choose a destination</Button>
    </KeyboardForm>
  ),
};

export const Preview: Story = {
  render: () => (
    <Catalog.Browse
      bottomClearance={0}
      header={
        <Catalog.Library
          items={entries.slice(0, 2).map((entry) => (
            <Catalog.LibraryItem key={entry.key} name={entry.title} onPress={fn()}>
              <Catalog.Mark name={entry.title} />
            </Catalog.LibraryItem>
          ))}
          onOpen={fn()}
          state={null}
          title="Library"
        />
      }
    >
      <Catalog.Preview title="Browse" entries={entries} renderEntry={renderEntry} onOpen={fn()} />
    </Catalog.Browse>
  ),
};

export const FullList: Story = {
  render: () => (
    <Catalog.List
      bottomClearance={0}
      empty={<ContentState.Empty title="Empty" />}
      entries={entries}
      renderEntry={renderEntry}
    />
  ),
};

export const Shortcuts: Story = {
  render: () => (
    <ShortcutGrid
      wide={false}
      bottomClearance={0}
      emptyLabel="No shortcuts"
      hint="Choose a shortcut"
      scrollEnabled
      scrollHandlers={{}}
    >
      {['Drawings', 'Plugins', 'Device Connections'].map((label) => (
        <ShortcutGrid.Tile
          gesture={Gesture.LongPress()}
          icon={<Catalog.Mark name={label} />}
          key={label}
          label={label}
          onPress={fn()}
        />
      ))}
    </ShortcutGrid>
  ),
};

export const CatalogDetails: Story = {
  render: () => (
    <>
      <Catalog.Details>
        <Catalog.Heading>Collection</Catalog.Heading>
        <Catalog.Retry label="Retry" onPress={fn()}>
          Saved results
        </Catalog.Retry>
        <Catalog.Result title="Notes" description="Keep notes in one place" />
        <Catalog.Issue title="Unsupported file" subject="Notes.md" />
        <Section.Callout>
          <Catalog.Result title="Connected" description="Workspace linked" />
        </Section.Callout>
        <LockedGroup layout="document">
          <Section.Block header={<Section.Header title="Managed settings" />}>
            <Section.Feedback>
              <ContentState.Loading layout="row" title="Loading tools" />
            </Section.Feedback>
          </Section.Block>
        </LockedGroup>
      </Catalog.Details>
      <PageFooter divided>
        <Button size="lg">Create</Button>
      </PageFooter>
    </>
  ),
};
