import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import CircleCheckIcon from '@cherrystudio/app-icons/icons/circle-check';
import { View } from 'react-native';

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
  testID?: string;
};

/** Compact vertical checklist displaying sequential progress stages. */
export function ProgressSteps({ steps, testID }: ProgressStepsProps) {
  return (
    <View
      className="gap-3 rounded-2xl border border-border border-continuous bg-card px-4 py-3"
      testID={testID}
    >
      {steps.map((step) => (
        <View
          key={step.id}
          accessibilityLabel={step.detail ? `${step.label}, ${step.detail}` : step.label}
          className="flex-row items-center gap-3"
          testID={testID ? `${testID}-${step.id}` : undefined}
        >
          <View className="size-4 shrink-0 items-center justify-center">
            {step.status === 'done' ? (
              <CircleCheckIcon accessible={false} className="size-4 text-success" />
            ) : step.status === 'active' ? (
              <Spinner size="sm" />
            ) : step.status === 'error' ? (
              <CircleAlertIcon accessible={false} className="size-4 text-error" />
            ) : (
              <View className="size-2 rounded-full bg-border-strong" />
            )}
          </View>
          <Typography.Compact
            emphasis={step.status === 'active' ? 'medium' : undefined}
            fit="remaining"
            tone={
              step.status === 'pending' ? 'muted' : step.status === 'error' ? 'error' : 'default'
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
      ))}
    </View>
  );
}
