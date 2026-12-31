import { Section } from '@ui/components/section';
import { Typography } from '@ui/components/typography';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { Input } from '../control';
import type { InputProps } from '../input.types';

type PreviewProps = { value: string; placeholder: string; testID?: string };
type EditorProps = Pick<
  InputProps,
  'accessibilityLabel' | 'onBlur' | 'onChangeText' | 'placeholder' | 'testID' | 'value'
>;

function Preview({ value, placeholder, testID }: PreviewProps) {
  return (
    <View className="px-4 pt-3 pb-2" testID={testID}>
      <Typography.Body tone={value ? 'default' : 'muted'} numberOfLines={5} selectable={false}>
        {value || placeholder}
      </Typography.Body>
    </View>
  );
}

function Editor(props: EditorProps) {
  return (
    <View className="min-h-0 flex-1 pb-6">
      <Input
        {...props}
        autoCorrect
        autoFocus
        className="min-h-0 flex-1 px-6 pt-4 pb-6 text-base text-foreground"
        multiline
        multilineMode="fill"
        variant="bare"
      />
    </View>
  );
}

function Hint({ children }: { children: string }) {
  return <Text className="px-1 text-muted-foreground text-xs">{children}</Text>;
}

function Segment({
  title,
  ...props
}: Pick<InputProps, 'accessibilityLabel' | 'editable' | 'onChangeText' | 'value'> & {
  title?: string;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Section
      title={title}
      contentClassName={
        focused ? 'border-[1.5px] border-foreground' : 'border-[1.5px] border-transparent'
      }
    >
      <Input
        {...props}
        autoCorrect
        className="min-h-12 px-4 py-3 text-base text-foreground"
        multiline
        multilineMode="autoGrow"
        onBlur={() => setFocused(false)}
        onFocus={() => setFocused(true)}
        variant="bare"
      />
    </Section>
  );
}
export const LongText = { Preview, Editor, Segment, Hint };
