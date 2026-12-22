import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import { View } from 'react-native';

import { cn } from '../../utils';
import { Spinner } from '../loading/spinner';
import { Typography } from '../typography';

export type ProgressStepStatus = 'pending' | 'active' | 'done' | 'error';

export type ProgressStepItem = {
  id: string;
  label: string;
  detail?: string;
  status: ProgressStepStatus;
};

export type ProgressStepsProps = {
  steps: readonly ProgressStepItem[];
  variant?: 'card' | 'embedded';
  testID?: string;
};

/** Compact vertical connected timeline displaying sequential progress stages. */
export function ProgressSteps({ steps, variant = 'card', testID }: ProgressStepsProps) {
  return (
    <View
      className={
        variant === 'card'
          ? 'rounded-3xl border border-border-subtle border-continuous bg-card px-4 py-4'
          : undefined
      }
      testID={testID}
    >
      {steps.map((step, index) => {
        const isLast = index === steps.length - 1;
        return (
          <View
            key={step.id}
            accessibilityLabel={step.detail ? `${step.label}, ${step.detail}` : step.label}
            className="flex-row items-stretch gap-3"
            testID={testID ? `${testID}-${step.id}` : undefined}
          >
            <View className="w-5 items-center">
              <View
                collapsable={false}
                className={cn(
                  'size-5 shrink-0 items-center justify-center rounded-full',
                  step.status === 'done' && 'bg-success-subtle',
                  step.status === 'error' && 'bg-error-subtle',
                )}
              >
                {step.status === 'done' ? (
                  <CheckIcon accessible={false} className="size-3 text-success" />
                ) : step.status === 'active' ? (
                  <Spinner size="sm" />
                ) : step.status === 'error' ? (
                  <CircleAlertIcon accessible={false} className="size-3.5 text-error" />
                ) : (
                  <View className="size-2.5 rounded-full border border-border-strong bg-background" />
                )}
              </View>
              {isLast ? null : (
                <View
                  className={cn(
                    'my-0.5 w-0.5 flex-1 rounded-full',
                    step.status === 'done' ? 'bg-success-border' : 'bg-border-subtle',
                  )}
                />
              )}
            </View>
            <View
              className={cn(
                'flex-1 flex-row items-center justify-between gap-3',
                isLast ? 'pb-0' : 'pb-4',
              )}
            >
              <Typography.Compact
                emphasis={
                  step.status === 'active' || step.status === 'error' ? 'medium' : undefined
                }
                fit="remaining"
                tone={
                  step.status === 'pending'
                    ? 'muted'
                    : step.status === 'error'
                      ? 'error'
                      : 'default'
                }
              >
                {step.label}
              </Typography.Compact>
              {step.detail ? (
                <Typography.Caption
                  fit="shrink"
                  format="numeric"
                  tone={step.status === 'error' ? 'error' : 'muted'}
                >
                  {step.detail}
                </Typography.Caption>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
