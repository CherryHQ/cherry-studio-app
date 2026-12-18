import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import { Pressable, Text, View } from 'react-native';

import { haptics } from '../../haptics';
import { Inline } from '../../layout/content-stack';
import { Button } from '../button';
import { Badge } from '../chip/badge';
import { Chip } from '../chip/chip';
import { ContentState } from '../content-state';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import type { SwarmBoardViewProps } from './swarm.types';

const LONG_POST_CHAR_THRESHOLD = 160;

/**
 * Swappable Group Chat Stream board view with quiet pill filters, right-aligned user
 * bubbles, airy left-aligned agent speech cards, long-post collapse disclosures,
 * audit metadata lines, and quick `@mention` steering chips.
 */
export function SwarmBoardView({
  collapseLabel,
  detailsLabel,
  emptyLabel,
  filters,
  mentionTargets,
  pendingDecisions,
  posts,
  steerLabel,
  testID,
  waitingLabel,
}: SwarmBoardViewProps) {
  return (
    <View className="gap-3.5" testID={testID}>
      <Inline gap="compact" wrap>
        {filters.map((filter) => (
          <Chip.Selectable
            key={filter.id}
            onSelectedChange={filter.onSelect}
            selected={filter.selected}
            testID={filter.testID}
          >
            {filter.label}
          </Chip.Selectable>
        ))}
      </Inline>

      {pendingDecisions && pendingDecisions.length > 0 && waitingLabel ? (
        <View className="gap-1.5 rounded-2xl border-continuous border border-border-strong bg-card px-3.5 py-2.5">
          <Typography.Caption emphasis="medium" tone="warning">
            {waitingLabel}
          </Typography.Caption>
          {pendingDecisions.map((decision) => (
            <Inline gap="compact" justify="between" key={decision.id}>
              <Inline gap="tight" size="remaining">
                <Typography.Caption emphasis="medium" format="code" tone="warning">
                  {decision.memberLabel}
                </Typography.Caption>
                <Typography.Caption fit="remaining" numberOfLines={1}>
                  {decision.title}
                </Typography.Caption>
              </Inline>
              {decision.actionLabel && decision.onPress ? (
                <Button haptic="light" onPress={decision.onPress} shape="pill" size="sm">
                  <Button.Label numberOfLines={1}>{decision.actionLabel}</Button.Label>
                </Button>
              ) : null}
            </Inline>
          ))}
        </View>
      ) : null}

      {posts.length === 0 ? (
        <ContentState.Empty title={emptyLabel} />
      ) : (
        <View className="gap-3">
          {posts.map((post) => {
            if (post.isUser) {
              return (
                <View className="items-end gap-1" key={post.seq} testID={post.testID}>
                  <View className="max-w-[86%] rounded-2xl rounded-tr-md border-continuous bg-secondary px-3.5 py-2.5">
                    <Text className="text-sm leading-5 text-foreground" selectable>
                      {post.segments.map((segment) => (
                        <Text
                          className={
                            segment.kind === 'mention'
                              ? 'font-medium text-link'
                              : 'font-normal text-foreground'
                          }
                          key={`${segment.kind}:${segment.offset}`}
                        >
                          {segment.text}
                        </Text>
                      ))}
                    </Text>
                  </View>
                  <Typography.Caption format="code" numberOfLines={1} tone="subtle">
                    {post.seqLabel} · {post.timestampLabel}
                  </Typography.Caption>
                </View>
              );
            }

            const isLong = post.charCount > LONG_POST_CHAR_THRESHOLD;
            const hasMeta = Boolean(post.metaLines && post.metaLines.length > 0);
            const showDisclosure = isLong || hasMeta;
            const disclosureText = post.isExpanded
              ? collapseLabel
              : isLong && post.expandLabel
                ? post.expandLabel
                : detailsLabel;

            return (
              <View className="gap-1.5" key={post.seq} testID={post.testID}>
                <Inline gap="control" justify="between">
                  <Inline gap="compact" size="remaining">
                    <View className="shrink-0 overflow-hidden rounded-full bg-secondary">
                      {post.renderAvatar(20)}
                    </View>
                    <Typography.Caption emphasis="strong" format="code" numberOfLines={1}>
                      @{post.authorLabel}
                    </Typography.Caption>
                    <Typography.Caption format="code" numberOfLines={1} tone="subtle">
                      {post.seqLabel} · {post.timestampLabel}
                    </Typography.Caption>
                  </Inline>
                  {post.markers.length > 0 ? (
                    <Inline gap="tight" size="fixed">
                      {post.markers.map((marker) => (
                        <Badge key={marker.key} label={marker.label} tone={marker.tone} />
                      ))}
                    </Inline>
                  ) : null}
                </Inline>

                <View className="gap-2 rounded-2xl rounded-tl-md border-continuous bg-card px-3.5 py-3">
                  <Text
                    className="text-sm leading-5 text-foreground"
                    numberOfLines={isLong && !post.isExpanded ? 4 : undefined}
                    selectable
                  >
                    {post.segments.map((segment) => (
                      <Text
                        className={
                          segment.kind === 'mention'
                            ? 'font-medium text-link'
                            : 'font-normal text-foreground'
                        }
                        key={`${segment.kind}:${segment.offset}`}
                      >
                        {segment.text}
                      </Text>
                    ))}
                  </Text>

                  {post.artifacts && post.artifacts.length > 0 ? (
                    <View className="flex-row flex-wrap gap-1.5">
                      {post.artifacts.map((artifact) => (
                        <Badge key={artifact.id} label={artifact.label} tone="neutral" truncate />
                      ))}
                    </View>
                  ) : null}

                  {post.isExpanded && post.metaLines && post.metaLines.length > 0 ? (
                    <View className="gap-0.5 rounded-xl bg-secondary px-3 py-2">
                      {post.metaLines.map((line) => (
                        <Typography.Caption format="code" key={line.id} tone="subtle">
                          {line.text}
                        </Typography.Caption>
                      ))}
                    </View>
                  ) : null}

                  {showDisclosure ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: post.isExpanded }}
                      className="flex-row items-center gap-1 self-start pt-0.5"
                      hitSlop={8}
                      onPress={() => {
                        haptics.selection();
                        post.onToggleExpand();
                      }}
                      testID={`swarm-board-toggle-${post.seq}`}
                    >
                      <Typography.Caption emphasis="medium" tone="subtle">
                        {disclosureText}
                      </Typography.Caption>
                      <Glyph
                        fixed
                        icon={post.isExpanded ? ChevronUpIcon : ChevronDownIcon}
                        size="caption"
                        tone="subtle"
                      />
                    </Pressable>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      )}

      {mentionTargets && mentionTargets.length > 0 ? (
        <View className="gap-1.5 pt-1">
          {steerLabel ? (
            <Typography.Caption emphasis="medium" tone="subtle">
              {steerLabel}
            </Typography.Caption>
          ) : null}
          <Inline gap="tight" wrap>
            {mentionTargets.map((target) => (
              <Pressable
                accessibilityRole="button"
                className="rounded-full bg-secondary px-2.5 py-1 active:bg-secondary-active"
                key={target.name}
                onPress={() => {
                  haptics.selection();
                  target.onPress();
                }}
                testID={`swarm-steer-mention-${target.name}`}
              >
                <Typography.Caption emphasis="medium" format="code">
                  @{target.name}
                </Typography.Caption>
              </Pressable>
            ))}
          </Inline>
        </View>
      ) : null}
    </View>
  );
}
