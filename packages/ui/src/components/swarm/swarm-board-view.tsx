import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import { Pressable, Text, View } from 'react-native';

import { haptics } from '../../haptics';
import { Inline } from '../../layout/content-stack';
import { cn } from '../../utils';
import { Button } from '../button';
import { Badge } from '../chip/badge';
import { Chip } from '../chip/chip';
import { ContentState } from '../content-state';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import type { SwarmBoardViewProps } from './swarm.types';

/**
 * Swappable Antigravity-style `#seq` shared message board view with filter chips,
 * inline decision callouts, expandable audit metadata, and quick `@mention` steering chips.
 */
export function SwarmBoardView({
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
  const postItems = posts.map((post, pos) => ({ post, divided: pos > 0 }));

  return (
    <View className="gap-3" testID={testID}>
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

      {postItems.length === 0 ? (
        <ContentState.Empty title={emptyLabel} />
      ) : (
        <View>
          {postItems.map(({ divided, post }) => {
            const hasMeta = Boolean(post.metaLines && post.metaLines.length > 0);
            return (
              <View
                className={cn('gap-1.5 py-3', divided && 'border-t border-border-subtle')}
                key={post.seq}
                testID={post.testID}
              >
                <Inline gap="control" justify="between">
                  <Inline gap="compact" size="remaining">
                    <View className="shrink-0 overflow-hidden rounded-full bg-secondary">
                      {post.renderAvatar(22)}
                    </View>
                    <Typography.Compact emphasis="strong" format="code" numberOfLines={1}>
                      {post.authorLabel}
                    </Typography.Compact>
                    <Typography.Caption format="code" numberOfLines={1} tone="subtle">
                      {post.seqLabel}
                    </Typography.Caption>
                  </Inline>
                  <Inline gap="tight" size="fixed">
                    {post.markers.map((marker) => (
                      <Badge key={marker.key} label={marker.label} tone={marker.tone} />
                    ))}
                    <Typography.Caption format="code" numberOfLines={1} tone="subtle">
                      {post.timestampLabel}
                    </Typography.Caption>
                    {hasMeta ? (
                      <Pressable
                        accessibilityLabel={detailsLabel}
                        accessibilityRole="button"
                        accessibilityState={{ expanded: post.isExpanded }}
                        hitSlop={8}
                        onPress={() => {
                          haptics.selection();
                          post.onToggleExpand();
                        }}
                      >
                        <Glyph
                          fixed
                          icon={post.isExpanded ? ChevronUpIcon : ChevronDownIcon}
                          size="caption"
                          tone="subtle"
                        />
                      </Pressable>
                    ) : null}
                  </Inline>
                </Inline>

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

                {post.artifacts && post.artifacts.length > 0 ? (
                  <View className="flex-row flex-wrap gap-1.5 pt-0.5">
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
              </View>
            );
          })}
        </View>
      )}

      {mentionTargets && mentionTargets.length > 0 ? (
        <View className="gap-1.5 border-t border-border-subtle pt-3">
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
