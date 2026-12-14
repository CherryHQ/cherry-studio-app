import type { LucideIconProps } from '@cherrystudio/app-icons';
import BrainIcon from '@cherrystudio/app-icons/icons/brain';
import CircleCheckIcon from '@cherrystudio/app-icons/icons/circle-check';
import CircleXIcon from '@cherrystudio/app-icons/icons/circle-x';
import HourglassIcon from '@cherrystudio/app-icons/icons/hourglass';
import MessageCircleMoreIcon from '@cherrystudio/app-icons/icons/message-circle-more';
import MessageCircleWarningIcon from '@cherrystudio/app-icons/icons/message-circle-warning';
import PaintbrushIcon from '@cherrystudio/app-icons/icons/paintbrush';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import WrenchIcon from '@cherrystudio/app-icons/icons/wrench';
import { Image } from 'expo-image';
import type { ComponentType } from 'react';
import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import type {
  BackgroundActivityIcon,
  BackgroundActivityPresentation,
} from './background-activity.types';
import { CHERRY_ACTIVITY_LOGO_DARK_BASE64, CHERRY_ACTIVITY_LOGO_LIGHT_BASE64 } from './logo';

const BRAND_COLOR = '#FF5757';

export type BackgroundActivityPreviewProps = Omit<
  BackgroundActivityPresentation,
  'finishedAtEpochMs' | 'startedAtEpochMs'
> & {
  elapsedSeconds: number;
  levelOfDetail: 'default' | 'simplified';
  liveTimer: boolean;
  showLogo: boolean;
  theme: 'dark' | 'light';
};

const ICONS: Record<BackgroundActivityIcon, ComponentType<LucideIconProps>> = {
  brain: BrainIcon,
  'bubble-ellipsis': MessageCircleMoreIcon,
  'bubble-exclamation': MessageCircleWarningIcon,
  'check-circle': CircleCheckIcon,
  hourglass: HourglassIcon,
  paintbrush: PaintbrushIcon,
  'warning-triangle': TriangleAlertIcon,
  wrench: WrenchIcon,
  'x-circle': CircleXIcon,
};

export function BackgroundActivityPreview(props: BackgroundActivityPreviewProps) {
  const [elapsedSeconds, setElapsedSeconds] = useState(props.elapsedSeconds);

  useEffect(() => {
    if (!props.liveTimer || props.compactLabel !== undefined) return;

    const timer = setInterval(() => setElapsedSeconds((current) => current + 1), 1000);
    return () => clearInterval(timer);
  }, [props.compactLabel, props.liveTimer]);

  const elapsed = formatElapsedTime(elapsedSeconds);
  const colors =
    props.theme === 'dark'
      ? {
          canvas: '#2C2C2E',
          foreground: '#FFFFFF',
          label: '#C7C7CC',
          secondary: '#C7C7CC',
          surface: '#1C1C1E',
        }
      : {
          canvas: '#ECECF0',
          foreground: '#151515',
          label: '#5E5E63',
          secondary: '#5E5E63',
          surface: '#FFFFFF',
        };

  return (
    <ScrollView
      contentContainerClassName="items-center gap-6 p-4"
      contentContainerStyle={{ backgroundColor: colors.canvas }}
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      className="flex-1"
    >
      <PreviewSurface label="Lock Screen / Banner" labelColor={colors.label}>
        <BannerPreview colors={colors} elapsed={elapsed} {...props} />
      </PreviewSurface>

      <PreviewSurface label="Dynamic Island / Compact" labelColor={colors.label}>
        <CompactPreview elapsed={elapsed} {...props} />
      </PreviewSurface>

      <PreviewSurface label="Dynamic Island / Expanded" labelColor={colors.label}>
        <ExpandedPreview elapsed={elapsed} {...props} />
      </PreviewSurface>

      <PreviewSurface label="Dynamic Island / Minimal" labelColor={colors.label}>
        <View
          className="size-11 items-center justify-center rounded-full bg-constant-black"
          style={{ borderCurve: 'continuous' }}
        >
          {props.showLogo ? <CherryLogo size={17} /> : <ActivityIcon icon={props.icon} size={17} />}
        </View>
      </PreviewSurface>
    </ScrollView>
  );
}

export function formatElapsedTime(elapsedSeconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedSeconds));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

type PreviewColors = {
  foreground: string;
  secondary: string;
  surface: string;
};

function BannerPreview({
  attribution,
  colors,
  compactLabel,
  detail,
  elapsed,
  icon,
  levelOfDetail,
  preview,
  showLogo,
  theme,
  title,
}: BackgroundActivityPreviewProps & { colors: PreviewColors; elapsed: string }) {
  const summary = preview && levelOfDetail !== 'simplified' ? preview : title;

  return (
    <View
      className="min-h-15 flex-row items-center self-stretch gap-2.5 rounded-3xl p-3"
      style={{ backgroundColor: colors.surface, borderCurve: 'continuous' }}
    >
      {showLogo ? <CherryLogo size={32} theme={theme} /> : <ActivityIcon icon={icon} size={24} />}
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row items-center gap-1.5">
          <Text
            numberOfLines={1}
            className="shrink font-semibold text-[14px] tracking-normal"
            style={{ color: colors.foreground }}
          >
            {detail}
          </Text>
          {attribution ? (
            <Text
              numberOfLines={1}
              className="font-medium text-[12px] tracking-normal"
              style={{ color: colors.secondary, flexShrink: 2 }}
            >
              {attribution}
            </Text>
          ) : null}
          <View className="flex-1" />
          {compactLabel === undefined ? (
            <Text
              className="font-medium text-[12px] tracking-normal tabular-nums"
              style={{ color: colors.secondary }}
            >
              {elapsed}
            </Text>
          ) : null}
        </View>
        <Text
          ellipsizeMode="tail"
          numberOfLines={1}
          className="text-[12px] tracking-normal"
          style={{ color: colors.secondary }}
        >
          {summary}
        </Text>
      </View>
    </View>
  );
}

function CompactPreview({
  compactIcon,
  compactLabel,
  elapsed,
  showLogo,
}: BackgroundActivityPreviewProps & { elapsed: string }) {
  return (
    <View className="h-11.5 w-70 flex-row items-center justify-between rounded-full bg-constant-black px-4">
      {showLogo ? <CherryLogo size={16} /> : <ActivityIcon icon={compactIcon} size={16} />}
      {compactLabel !== undefined ? (
        <Text
          numberOfLines={1}
          className="font-semibold text-[12px] tracking-normal text-constant-white"
        >
          {compactLabel}
        </Text>
      ) : (
        <Timer elapsed={elapsed} />
      )}
    </View>
  );
}

function Timer({ elapsed }: { elapsed: string }) {
  return (
    <Text className="min-w-11 text-right font-medium text-[13px] tracking-normal text-constant-white tabular-nums">
      {elapsed}
    </Text>
  );
}

function ExpandedPreview({
  compactLabel,
  detail,
  elapsed,
  levelOfDetail,
  preview,
  showLogo,
  title,
}: BackgroundActivityPreviewProps & { elapsed: string }) {
  const content = preview && levelOfDetail !== 'simplified' ? preview : detail;

  return (
    <View
      className="min-h-26 self-stretch gap-1.5 rounded-4xl bg-constant-black px-3 pt-2.5 pb-3.5"
      style={{ borderCurve: 'continuous' }}
    >
      <View className="flex-row items-center gap-2">
        {showLogo ? <CherryLogo size={24} /> : <View className="size-6" />}
        <Text
          numberOfLines={1}
          className="flex-1 font-semibold text-[14px] tracking-normal text-constant-white"
        >
          {title}
        </Text>
        {compactLabel !== undefined ? (
          <Text
            numberOfLines={1}
            className="font-semibold text-[12px] tracking-normal text-constant-white"
          >
            {compactLabel}
          </Text>
        ) : (
          <Timer elapsed={elapsed} />
        )}
      </View>
      <Text
        ellipsizeMode="tail"
        numberOfLines={levelOfDetail === 'simplified' ? 1 : 2}
        className="text-[13px] leading-[17px] tracking-normal"
        style={{ color: '#C7C7CC' }}
      >
        {content}
      </Text>
    </View>
  );
}

function PreviewSurface({
  children,
  label,
  labelColor,
}: {
  children: React.ReactNode;
  label: string;
  labelColor: string;
}) {
  return (
    <View className="w-full max-w-102.5 gap-2">
      <Text className="font-semibold text-[12px] tracking-normal" style={{ color: labelColor }}>
        {label}
      </Text>
      <View className="items-center">{children}</View>
    </View>
  );
}

function ActivityIcon({ icon, size }: { icon: BackgroundActivityIcon; size: number }) {
  const Icon = ICONS[icon];
  return <Icon color={BRAND_COLOR} size={size} />;
}

function CherryLogo({ size, theme = 'dark' }: { size: number; theme?: 'dark' | 'light' }) {
  const logo =
    theme === 'dark' ? CHERRY_ACTIVITY_LOGO_DARK_BASE64 : CHERRY_ACTIVITY_LOGO_LIGHT_BASE64;
  return (
    <Image
      contentFit="contain"
      source={{ uri: `data:image/png;base64,${logo}` }}
      style={{ height: size, width: size }}
    />
  );
}
