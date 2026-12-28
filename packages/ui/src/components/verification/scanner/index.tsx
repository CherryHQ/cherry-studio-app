import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type ViewProps } from 'react-native';

import { ContentStack } from '../../../layout/content-stack';
import { cn } from '../../../utils/cn';

type ScannerProps = {
  variant?: 'setup' | 'standard';
  guidance?: string;
} & (
  | { renderPreview: (props: Pick<ViewProps, 'style'>) => ReactNode; children?: never }
  | { renderPreview?: never; children: ReactNode }
);

/** Keep camera ownership with the host. Only mount its preview when explicitly provided. */
export function Scanner({ variant = 'standard', guidance, renderPreview, children }: ScannerProps) {
  const setup = variant === 'setup';
  return (
    <>
      <View
        className={cn(
          'aspect-square rounded-3xl',
          !setup && 'w-full overflow-hidden border-continuous',
          renderPreview
            ? 'overflow-hidden bg-constant-black'
            : ['justify-center bg-card', setup ? 'gap-4 p-6' : 'px-6'],
        )}
      >
        {renderPreview ? (
          <>
            {renderPreview({ style: StyleSheet.absoluteFill })}
            <ContentStack align="center" justify="center" size="fill" pointerEvents="none">
              {setup ? (
                <View className="aspect-square w-2/3 rounded-3xl border-2 border-constant-white" />
              ) : (
                <View className="aspect-square w-2/3">
                  <View className="absolute top-0 left-0 size-10 rounded-tl-3xl border-constant-white border-t-4 border-l-4" />
                  <View className="absolute top-0 right-0 size-10 rounded-tr-3xl border-constant-white border-t-4 border-r-4" />
                  <View className="absolute bottom-0 left-0 size-10 rounded-bl-3xl border-constant-white border-b-4 border-l-4" />
                  <View className="absolute right-0 bottom-0 size-10 rounded-br-3xl border-constant-white border-r-4 border-b-4" />
                </View>
              )}
            </ContentStack>
          </>
        ) : (
          children
        )}
      </View>
      {guidance ? (
        <Text className="px-6 text-center text-sm text-muted-foreground">{guidance}</Text>
      ) : null}
    </>
  );
}
