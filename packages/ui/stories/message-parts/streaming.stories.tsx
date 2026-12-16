import { MarkdownStyleProvider, MarkdownText } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { streamingAppends, streamingSamples } from './streaming-replay';

const ignoreLink = () => {};
const blockRenderers = { mermaid: ({ fallback }: { fallback: ReactElement }) => fallback };
const cases = ['prose', 'mixed', 'prose', 'mixed', 'prose', 'mixed'] as const;

function StreamingReplay() {
  const [sample, setSample] = useState({ run: -1, markdown: '', step: 0 });
  const [results, setResults] = useState<string[]>([]);
  const record = useRef<(run: number, height: number) => void>(() => {});

  useEffect(() => {
    let stopped = false;
    let frame = 0;
    let timer: ReturnType<typeof setTimeout>;
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      });

    async function replay() {
      await wait(1800);
      for (const [run, name] of cases.entries()) {
        let markdown = streamingSamples[name];
        const start = performance.now();
        const changes: number[] = [];
        let first = 0;
        let height = 0;
        let shrinks = 0;
        let previous = 0;
        let slowFrames = 0;
        let flow = 0;
        record.current = (id, next) => {
          if (id !== run || next === height || next <= 0) return;
          const now = performance.now();
          if (!first) first = now - start;
          if (flow) {
            changes.push(now);
            if (next < height) shrinks++;
          }
          height = next;
        };
        setSample({ run, markdown, step: 0 });
        await wait(1500);
        if (stopped) return;
        flow = performance.now();
        const tick = () => {
          const now = performance.now();
          if (previous && now - previous > 50) slowFrames++;
          previous = now;
          frame = requestAnimationFrame(tick);
        };
        tick();
        for (const [index, chunk] of streamingAppends.entries()) {
          markdown += chunk;
          setSample({ run, markdown, step: index + 1 });
          await wait(50);
          if (stopped) return;
        }
        cancelAnimationFrame(frame);
        const end = performance.now();
        setSample({ run, markdown, step: streamingAppends.length + 1 });
        await wait(1200);
        if (stopped) return;
        const stamps = [flow, ...changes, Math.max(end, changes.at(-1) ?? end)];
        const gaps = stamps
          .slice(1)
          .map((t, i) => t - stamps[i])
          .sort((a, b) => a - b);
        const stats = [
          first,
          changes.length,
          gaps[Math.ceil(gaps.length * 0.95) - 1],
          Math.max(...gaps),
          slowFrames,
          shrinks,
          height,
        ];
        const result = name + ' ' + stats.map(Math.round).join(' ');
        setResults((rows) => [...rows, result]);
      }
    }
    void replay();
    return () => {
      stopped = true;
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, []);

  const live = sample.step <= streamingAppends.length;
  return (
    <View className="flex-1 bg-background px-4">
      <Text className="font-mono text-foreground text-xs" style={{ height: 144 }} selectable>
        {['case ms N p95 max >50 shrink height', ...results].join('\n')}
      </Text>
      {/* The video analyzer uses the color change to time each independent mount. */}
      <View
        style={{
          height: 8,
          width: live ? `${50 + (sample.step * 30) / streamingAppends.length}%` : '100%',
          backgroundColor:
            sample.run < 0 || results.length === cases.length
              ? 'transparent'
              : cases[sample.run] === 'prose'
                ? '#00ffff'
                : '#ff00ff',
        }}
      />
      <ScrollView
        key={sample.run}
        onContentSizeChange={(_, height) => record.current(sample.run, height)}
      >
        <MarkdownStyleProvider>
          {sample.run >= 0 && (
            <MarkdownText
              fontSizeStep={0}
              markdown={sample.markdown}
              isStreaming={live}
              onLinkPress={ignoreLink}
              blockRenderers={blockRenderers}
            />
          )}
        </MarkdownStyleProvider>
      </ScrollView>
    </View>
  );
}

const meta = {
  title: 'Message Parts/Streaming',
  component: StreamingReplay,
  parameters: { controls: { disable: true } },
} satisfies Meta<typeof StreamingReplay>;
export default meta;
export const Replay: StoryObj<typeof meta> = {};
