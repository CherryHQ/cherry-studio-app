import { Button, MarkdownText } from '@cherrystudio/ui/components';
import { createCodeBlockMarkdown } from '@cherrystudio/ui/markdown';
import type { Meta, StoryObj } from '@storybook/react-native';
import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { ScopedTheme } from 'uniwind';

import { calculatorPrompt, coffee, video } from './examples';
import { renderOpenUI } from './OpenUILibrary';

const blockRenderers = { 'openui-lang': renderOpenUI };
const ignoreLink = () => {};

function Calculator({ example, theme }: { example: string; theme: 'light' | 'dark' }) {
  const [reply, setReply] = useState(example);
  const [length, setLength] = useState<number>();
  const [notice, setNotice] = useState('');
  const replaying = length !== undefined;
  useEffect(() => {
    if (!replaying) return;
    const timer = setInterval(() => {
      setLength((current) => {
        const next = (current ?? 0) + 24;
        return next < reply.length ? next : undefined;
      });
    }, 100);
    return () => clearInterval(timer);
  }, [replaying, reply]);

  async function copyPrompt() {
    try {
      const copied = await Clipboard.setStringAsync(calculatorPrompt());
      setNotice(
        copied
          ? 'Prompt copied. Add a calculator request in your model of choice.'
          : 'Copy failed.',
      );
    } catch {
      setNotice('Copy failed.');
    }
  }

  async function pasteReply() {
    try {
      const text = await Clipboard.getStringAsync();
      if (!text.trim() || text.length > 16384) {
        setNotice('Paste a Markdown reply of 1–16,384 characters.');
        return;
      }
      setLength(undefined);
      setReply(text);
      setNotice('');
    } catch {
      setNotice('Could not read the clipboard.');
    }
  }

  return (
    <ScopedTheme theme={theme}>
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-5 p-4"
        contentInsetAdjustmentBehavior="automatic"
      >
        <MarkdownText
          markdown={reply.slice(0, length)}
          isStreaming={replaying}
          fontSizeStep={0}
          onLinkPress={ignoreLink}
          blockRenderers={blockRenderers}
        />
        <View className="flex-row flex-wrap gap-2">
          <Button size="sm" variant="secondary" onPress={() => setLength(0)} disabled={replaying}>
            Replay stream
          </Button>
          <Button size="sm" variant="outline" onPress={copyPrompt}>
            Copy prompt
          </Button>
          <Button size="sm" variant="outline" onPress={pasteReply}>
            Paste reply
          </Button>
        </View>
        {notice ? <Text className="text-muted-foreground text-sm">{notice}</Text> : null}
      </ScrollView>
    </ScopedTheme>
  );
}

const meta = {
  title: 'Messages/OpenUI',
  component: Calculator,
  args: {
    example:
      'Adjust price and volume to explore daily profit.\n\n' +
      createCodeBlockMarkdown(coffee, 'openui-lang'),
    theme: 'light',
  },
  parameters: { controls: { disable: true } },
} satisfies Meta<typeof Calculator>;

export default meta;
type Story = StoryObj<typeof meta>;

export const CoffeeStand: Story = {};
export const VideoSize: Story = {
  args: { example: createCodeBlockMarkdown(video, 'openui-lang'), theme: 'dark' },
};
