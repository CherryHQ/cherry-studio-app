import { Image } from '@cherrystudio/ui/components';
import { type ComponentProps, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

/** CherryUI image that degrades to its label when the preview fails; callers own any viewer link. */
export function PreviewImage({
  label,
  onError,
  ...props
}: ComponentProps<typeof Image> & { label: string }) {
  const [hasError, setHasError] = useState(false);

  if (hasError) {
    return <PreviewImageFailure label={label} />;
  }

  return (
    <Image
      {...props}
      onError={(event) => {
        setHasError(true);
        onError?.(event);
      }}
    />
  );
}

export function PreviewImageFailure({ label }: { label: string }) {
  const { t } = useTranslation();
  return (
    <View className="flex-1 items-center justify-center gap-2 p-4">
      <Text className="text-base text-foreground">{label}</Text>
      <Text className="text-sm text-muted-foreground">{t('fileViewer.previewFailed')}</Text>
    </View>
  );
}
