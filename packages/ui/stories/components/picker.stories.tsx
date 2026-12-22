import CheckIcon from '@cherrystudio/app-icons/icons/check';
import {
  ActionList,
  BottomSheet,
  Button,
  IdentityChoice,
  IndexRail,
  IndexedPicker,
  Picker,
  SearchField,
  useOverlayPickerSheet,
  useSearchablePickerSheet,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { BlurTargetView } from '@cherrystudio/ui/materials';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useRef, useState } from 'react';
import { Text, View, type ViewInstance } from 'react-native';
import { fn } from 'storybook/test';

const meta = { title: 'Components/Picker' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const options = ['Alpine', 'Birch', 'Cherry'].map((label) => ({ label, key: label }));

function PickerDemo() {
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState('Alpine');
  const [filter, setFilter] = useState('');
  const [searching, setSearching] = useState(false);
  const choices = useOverlayPickerSheet({
    open,
    title: 'Library',
    onClose: () => setOpen(false),
    children: options.map(({ label }, index) => (
      <Picker.Option
        key={label}
        index={index}
        accessibilityLabel={label}
        accessibilityState={{ selected: label === selection }}
        icon={<CheckIcon />}
        onPress={() => {
          setSelection(label);
          setOpen(false);
        }}
      />
    )),
  });
  const search = useSearchablePickerSheet({
    open: searching,
    title: 'Search',
    onClose: () => setSearching(false),
    onReset: () => setFilter(''),
    children: ({ close, expand }) => (
      <ContentStack size="viewport">
        <Picker.Search placement="toolbar">
          <SearchField
            accessibilityLabel="Filter by name"
            clearAccessibilityLabel="Clear"
            value={filter}
            onChangeText={setFilter}
            onClear={() => setFilter('')}
            onFocus={expand}
          />
        </Picker.Search>
        <Picker.InsetList>
          {options
            .filter(({ label }) => label.includes(filter))
            .map(({ label }) => (
              <Picker.Choice
                key={label}
                icon={<CheckIcon />}
                label={label}
                selected={label === selection}
                onPress={() => {
                  setSelection(label);
                  close();
                }}
              />
            ))}
        </Picker.InsetList>
      </ContentStack>
    ),
  });
  return (
    <>
      <ActionList>
        <ActionList.Tiles>
          <ActionList.Tile icon={<CheckIcon />} label="Choose" onPress={() => setOpen(true)} />
          <ActionList.Tile icon={<CheckIcon />} label="Find" onPress={() => setSearching(true)} />
        </ActionList.Tiles>
        <ActionList.Row icon={<CheckIcon />} label="Current" value={selection} />
        <IdentityChoice
          accessibilityLabel={selection}
          edit={{ accessibilityLabel: 'Edit', onPress: fn() }}
          label={selection}
          onPress={fn()}
          renderAvatar={() => <CheckIcon />}
          selected
        />
      </ActionList>
      <BottomSheet {...choices} />
      {search ? <BottomSheet {...search} /> : null}
    </>
  );
}

function RailDemo() {
  const [activeIndex, setActiveIndex] = useState(0);
  const target = useRef<ViewInstance>(null);
  return (
    <View className="flex-1">
      <BlurTargetView ref={target} className="flex-1">
        <Button onPress={() => setActiveIndex(0)}>{options[activeIndex]?.label}</Button>
      </BlurTargetView>
      <IndexRail
        accessibilityLabel="Groups"
        accessibilityHint="Move between groups"
        accessibilityValueText={({ label }) => label}
        activeIndex={activeIndex}
        anchors={options}
        blurTarget={target}
        onNavigate={setActiveIndex}
        renderIcon={({ label }) => <Text>{label[0]}</Text>}
      />
    </View>
  );
}

export const Sheets: Story = { render: () => <PickerDemo /> };
const groups = options.map((option, index) => ({ ...option, listIndex: index * 6 }));
const rows = groups.flatMap((group) =>
  Array.from({ length: 6 }, (_, index) => group.label + ' ' + (index + 1)),
);

export const Indexed: Story = {
  render: () => (
    <IndexedPicker
      data={rows}
      bottomInset={0}
      density="default"
      selectedIndex={2}
      isOpen
      rail={{
        anchors: groups,
        anchorIndexByListIndex: rows.map((_, i) => Math.floor(i / 6)),
        itemCount: rows.length,
        accessibilityLabel: 'Groups',
        accessibilityHint: 'Move between groups',
        accessibilityValueText: (anchor) => anchor.label,
        renderIcon: (anchor) => <Text>{anchor.label[0]}</Text>,
      }}
      keyExtractor={(item) => item}
      renderItem={({ item, index }) => (
        <Picker.Result
          contentInset="default"
          label={item}
          accessibilityLabel={item}
          selected={index === 2}
          multiple={false}
          disabled={false}
          density="default"
          onPress={fn()}
          indicator={<IndexedPicker.Indicator selected={index === 2} recyclingKey={item} />}
        />
      )}
      empty={<Picker.Status loading={false} label="No matches" />}
    />
  ),
};

export const Index: Story = { render: () => <RailDemo /> };

export const Targets: Story = {
  render: () => (
    <Picker.OverlayList>
      <Picker.Help>Choose a destination</Picker.Help>
      <Picker.Option
        index={0}
        label="Design"
        numberOfLines={2}
        accessibilityLabel="Design, personal space"
        accessibilityState={{ selected: true }}
        description="Personal space"
        layout="compact"
        icon={<CheckIcon />}
        onPress={fn()}
      />
      <Picker.Radio
        label="Shared workspace"
        disabled={false}
        selected={false}
        icon={<CheckIcon />}
        onPress={fn()}
      />
    </Picker.OverlayList>
  ),
};
