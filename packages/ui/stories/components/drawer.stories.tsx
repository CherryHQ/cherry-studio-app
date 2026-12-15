import ClockIcon from '@cherrystudio/app-icons/icons/clock';
import { Drawer, DisclosureContent, useDrawerBranchTransition } from '@cherrystudio/ui/components';
import { useSelectionProgress } from '@cherrystudio/ui/motion';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { fn } from 'storybook/test';

const meta = { title: 'Components/Drawer' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const select = fn();

function Group() {
  const [expanded, setExpanded] = useState(true);
  const toggle = () => setExpanded((value) => !value);
  const transition = useDrawerBranchTransition();
  return (
    <Drawer.Inset>
      <Drawer.Branch
        position={{
          kind: 'item',
          depth: 0,
          ancestorContinuations: [],
          hasFollowingSibling: false,
          expanded,
          onSelectedPath: true,
        }}
        disclosure={
          <Drawer.Toggle
            accessibilityLabel={expanded ? 'Collapse' : 'Expand'}
            action={{ expanded, toggle }}
          />
        }
      >
        {(canvas) => (
          <Drawer.Button onPress={select}>
            {({ pressed }) =>
              canvas(
                <Drawer.Row pressed={pressed} leading={<Drawer.Indent depth={0} />} flushEnd>
                  <Drawer.Label>Parent</Drawer.Label>
                </Drawer.Row>,
              )
            }
          </Drawer.Button>
        )}
      </Drawer.Branch>
      <DisclosureContent animateOnMount={false} onAnimatingChange={transition}>
        {expanded ? (
          <Drawer.Branch
            selected
            position={{
              kind: 'item',
              depth: 1,
              ancestorContinuations: [],
              hasFollowingSibling: false,
              expanded: false,
              onSelectedPath: true,
            }}
          >
            {(canvas) =>
              canvas(
                <Drawer.Row leading={<Drawer.Indent depth={1} />}>
                  <Drawer.Label selected>Child</Drawer.Label>
                  <Drawer.Status state="success" />
                </Drawer.Row>,
              )
            }
          </Drawer.Branch>
        ) : null}
      </DisclosureContent>
      <Drawer.Action
        label="New conversation"
        accessibilityLabel="New conversation"
        onPress={select}
      />
    </Drawer.Inset>
  );
}

function Example() {
  const [selecting, setSelecting] = useState(false);
  const progress = useSelectionProgress(selecting);
  return (
    <View className="h-96 bg-sidebar">
      <Drawer.Body headerHeight={0} onEndReached={select}>
        {(render) => (
          <>
            {render(
              <>
                <Drawer.Navigation
                  progress={progress}
                  icon={ClockIcon}
                  label="Toggle selection"
                  onPress={() => setSelecting((value) => !value)}
                  testID="drawer-example"
                />
                <Group />
              </>,
            )}
          </>
        )}
      </Drawer.Body>
      <Drawer.Header headerHeight={0}>
        <Drawer.Title name="A very long desktop name that should remain readable" active />
      </Drawer.Header>
    </View>
  );
}
export const Tree: Story = { render: () => <Example /> };
export const Search: Story = {
  render: () => (
    <Drawer.Result
      title={[
        { text: 'Cherry', highlighted: true },
        { text: ' Studio', highlighted: false },
      ]}
      description="Search result"
    />
  ),
};
