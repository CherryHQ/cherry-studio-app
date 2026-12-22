import { type ComponentProps, type ReactNode, useState } from 'react';

import { type LabelMeasurement, ToolbarLabel } from '../typography/toolbar-label';
import { ParameterTrigger } from './trigger';

type ParameterToolbarProps = {
  label: string;
  settings?: Omit<ComponentProps<typeof ParameterTrigger>, 'variant' | 'onMeasure'>;
  renderChoice(props: { hideLabel: boolean; renderLabel: (label: string) => ReactNode }): ReactNode;
};

/** Keep the model identifiable. Drop the optional summary first and use the icon alone last. */
export function useParameterToolbar({ label, settings, renderChoice }: ParameterToolbarProps) {
  const [modelMeasurement, setModelMeasurement] = useState<LabelMeasurement>();
  const [settingsMeasurement, setSettingsMeasurement] = useState<LabelMeasurement>();

  const modelTextWidth = modelMeasurement?.label === label ? modelMeasurement.width : 0;
  const summaryWidth =
    settingsMeasurement && settingsMeasurement.label === settings?.summary
      ? settingsMeasurement.width
      : 0;
  return ({ active, toolbarWidth }: { active: boolean; toolbarWidth: number }) => {
    const hasSettings = Boolean(settings);
    // Two 32pt actions and up to three 8pt gaps frame the model and settings.
    const fixedWidth = hasSettings ? 88 : 80;
    // Allow for the model pill's icon, padding, gaps and optional lock mark.
    const preferredModelWidth = Math.max(72, Math.ceil(modelTextWidth) + 68);
    const wideSettingsWidth = Math.ceil(summaryWidth) + (settings?.invalid ? 54 : 42);
    const showSummary =
      active &&
      modelTextWidth > 0 &&
      summaryWidth > 0 &&
      toolbarWidth >= fixedWidth + preferredModelWidth + wideSettingsWidth;
    const availableModelWidth =
      toolbarWidth - fixedWidth - (hasSettings ? (showSummary ? wideSettingsWidth : 32) : 0);
    return {
      secondaryAction: (
        <>
          {renderChoice({
            hideLabel: active && toolbarWidth > 0 && availableModelWidth < 72,
            renderLabel: (value) => (
              <ToolbarLabel.Title label={value} naturalWidth={modelTextWidth} />
            ),
          })}
          <ToolbarLabel.Measure label={label} role="primary" onMeasure={setModelMeasurement} />
        </>
      ),
      trailingAction: settings ? (
        <ParameterTrigger
          {...settings}
          onMeasure={setSettingsMeasurement}
          variant={showSummary ? 'summary' : 'icon'}
        />
      ) : undefined,
    };
  };
}
