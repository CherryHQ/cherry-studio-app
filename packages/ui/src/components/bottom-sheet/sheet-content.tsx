import type { PropsWithChildren } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';

import { layoutSpacing } from '../../layout/spacing';

const layouts = {
  sections: 'gap-6 px-4 pb-6 pt-4',
  reading: 'px-5 pb-6 pt-3',
  description: 'gap-4 px-4 py-3',
  details: 'gap-3 px-4 pb-4',
  progress: 'gap-4 px-4 py-2',
  options: 'px-2 pt-2 pb-4',
};

const fill = { flex: 1 };
const formContent = { paddingBottom: layoutSpacing.listBottomPadding };

function Body({ children, layout }: PropsWithChildren<{ layout: keyof typeof layouts | 'form' }>) {
  if (layout === 'form') {
    return (
      <KeyboardAvoidingView behavior="padding" style={fill}>
        <ScrollView
          contentContainerStyle={formContent}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }
  return (
    <ScrollView
      className={layout === 'description' ? 'flex-1' : undefined}
      contentContainerClassName={layouts[layout]}
      keyboardShouldPersistTaps={
        layout === 'sections' || layout === 'reading' ? 'handled' : undefined
      }
      showsVerticalScrollIndicator={layout === 'options' ? false : undefined}
    >
      {children}
    </ScrollView>
  );
}

function Description({ children, testID }: { children: string; testID?: string }) {
  return (
    <Text className="text-base leading-6 text-foreground" testID={testID}>
      {children}
    </Text>
  );
}

function Controls({ children }: PropsWithChildren) {
  return <View className="flex-row flex-wrap items-center gap-3 px-4 pb-3">{children}</View>;
}
function Fields({ children }: PropsWithChildren) {
  return <View className="gap-4 px-4 pb-4">{children}</View>;
}
function ErrorMessage({ children }: { children: string }) {
  return <Text className="px-4 text-error text-sm">{children}</Text>;
}
export const SheetContent = Object.assign(Body, {
  Description,
  Fields,
  Controls,
  Error: ErrorMessage,
});
