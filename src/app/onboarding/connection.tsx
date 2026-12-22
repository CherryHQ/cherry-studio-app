import { useLocalSearchParams, useRouter } from 'expo-router';

import { OnboardingConnectionScreen } from '@/frontend/features/onboarding/provider';
import { useProviderApiServiceSheetClose } from '@/frontend/features/settings/provider/apiService';
import {
  ProviderConfiguration,
  useNewProviderConfiguration,
  useSavedProviderConfiguration,
} from '@/frontend/features/settings/provider/new';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

/** Mount the original configuration UI and controllers inside the first-use frame. */
export default function OnboardingConnectionRoute() {
  const params = useLocalSearchParams<{
    providerId?: string | string[];
  }>();
  const providerId = getSingleRouteParam(params.providerId);
  return providerId ? (
    <SavedConnection key={providerId} providerId={providerId} />
  ) : (
    <NewConnection />
  );
}

function NewConnection() {
  const router = useRouter();
  const configuration = useNewProviderConfiguration();
  const { allowNavigation, requestClose } = useProviderApiServiceSheetClose({
    hasUnsavedChanges: configuration.isDirty,
    isSaving: configuration.isCreating,
    onClose: () => router.replace('/onboarding/provider'),
  });
  return (
    <OnboardingConnectionScreen
      {...configuration}
      isSaving={configuration.isCreating}
      onBack={requestClose}
      onContinue={() => {
        void configuration.create().then((created) => {
          if (created) {
            allowNavigation();
            router.replace({
              pathname: '/onboarding/model',
              params: { providerId: created.providerId },
            });
          }
        });
      }}
    >
      <ProviderConfiguration value={configuration.value} />
    </OnboardingConnectionScreen>
  );
}

function SavedConnection({ providerId }: { providerId: string }) {
  const router = useRouter();
  const configuration = useSavedProviderConfiguration(providerId);
  return (
    <OnboardingConnectionScreen
      {...configuration}
      onContinue={() =>
        router.replace({
          pathname: '/onboarding/model',
          params: { providerId },
        })
      }
    >
      <ProviderConfiguration value={configuration.value} />
    </OnboardingConnectionScreen>
  );
}
