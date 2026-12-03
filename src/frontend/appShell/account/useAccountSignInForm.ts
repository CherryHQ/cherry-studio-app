import { useEffect, useState } from 'react';

import type { PrivateServer } from '@/shared/contracts/account';

import { rememberAccountReturnTo } from './accountNavigation';
import { useAccount } from './useAccount';
import { useAccountErrorReporter } from './useAccountErrorReporter';

/**
 * Account owns submission; each entry owns its navigation after success. A private deployment is
 * reached first, then offers the sign-in methods it supports.
 */
export function useAccountSignInForm({
  expired = false,
  isBusy = false,
  returnTo,
}: {
  expired?: boolean;
  isBusy?: boolean;
  returnTo: string;
}) {
  const { account, state } = useAccount();
  const reportError = useAccountErrorReporter('AccountSignInForm');
  const lockedAddress = expired ? state.privateAddress : undefined;
  const lockedUsername = lockedAddress ? state.privateUsername : undefined;
  const [isPrivate, setIsPrivate] = useState(Boolean(lockedAddress));
  const [address, setAddress] = useState(state.privateAddress ?? '');
  const [server, setServer] = useState<PrivateServer | null>(
    lockedAddress ? { address: lockedAddress, sso: false } : null,
  );
  const [isInspecting, setIsInspecting] = useState(false);
  const [submitting, setSubmitting] = useState<'password' | 'sso' | null>(null);
  const [username, setUsername] = useState(lockedUsername ?? '');
  const [password, setPassword] = useState('');
  const busy = isBusy || state.isBusy || isInspecting;

  // The expired deployment is already known; only its single sign-on offer is read again.
  useEffect(() => {
    if (!lockedAddress) return;
    let current = true;
    account.inspectPrivateServer(lockedAddress).then(
      (inspected) => {
        if (current) setServer({ address: lockedAddress, sso: inspected.sso });
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [account, lockedAddress]);

  const canContinue = !busy && isPrivate && !server && Boolean(address.trim());
  const canSignIn = !busy && (!isPrivate || Boolean(server && username.trim() && password));

  const inspect = async () => {
    if (!canContinue) return;
    setIsInspecting(true);
    try {
      setServer(await account.inspectPrivateServer(address));
    } catch (error) {
      reportError(error, 'account.inspectPrivateServer');
    } finally {
      setIsInspecting(false);
    }
  };
  const submit = async (sso: boolean) => {
    setSubmitting(sso ? 'sso' : 'password');
    try {
      rememberAccountReturnTo(returnTo);
      if (!isPrivate) return await account.signIn();
      if (!server) return false;
      return await account.signIn(
        sso
          ? { method: 'sso', address: server.address }
          : { method: 'password', address: server.address, username, password },
      );
    } catch (error) {
      reportError(error, 'account.signIn');
      return false;
    } finally {
      setSubmitting(null);
    }
  };
  const signIn = async () => (canSignIn ? submit(false) : false);
  const signInSso = async () => (!busy && server?.sso ? submit(true) : false);
  const changeServer = () => {
    if (lockedAddress) return;
    setPassword('');
    setServer(null);
  };
  const switchMethod = () => {
    setPassword('');
    if (!lockedAddress) setServer(null);
    setIsPrivate((current) => !current);
  };
  return {
    address,
    username,
    password,
    setAddress,
    setUsername,
    setPassword,
    isPrivate,
    /** The reached deployment; null while its address is still being entered. */
    server,
    isBusy: busy,
    isInspecting,
    /** The sign-in method in progress, so only its control shows progress. */
    submitting,
    canContinue,
    canSignIn,
    inspect,
    signIn,
    signInSso,
    changeServer,
    switchMethod,
    isAddressLocked: Boolean(lockedAddress),
    isUsernameLocked: Boolean(lockedUsername),
  };
}
