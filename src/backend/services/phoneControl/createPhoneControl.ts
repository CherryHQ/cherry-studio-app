import { applicationId } from 'expo-application';

import { isPhoneControlAvailable } from '../../../../modules/phone-control';
import { PhoneControlDriver } from './PhoneControlDriver';
import { PhoneControlRuntime, type PhoneControlToolPort } from './PhoneControlRuntime';
import { PhoneOperatorAgent, type PreparePhoneOperatorDecider } from './PhoneOperatorAgent';

type Dependencies = Omit<
  ConstructorParameters<typeof PhoneControlRuntime>[0],
  'driver' | 'operator'
> & {
  prepareDecision: PreparePhoneOperatorDecider;
  driver?: PhoneControlDriver;
};

export function createPhoneControl({
  prepareDecision,
  driver = new PhoneControlDriver(),
  ...deps
}: Dependencies) {
  const runtime = new PhoneControlRuntime({
    ...deps,
    driver,
    ownPackageName: applicationId ?? undefined,
    isAvailable: isPhoneControlAvailable,
    operator: new PhoneOperatorAgent(driver, prepareDecision),
  });
  const tools: PhoneControlToolPort = runtime;
  return { module: runtime, tools, dispose: runtime.dispose };
}
