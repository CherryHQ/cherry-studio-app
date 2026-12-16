import { useEffect, useRef, useState } from 'react';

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
    lockedAddress ? { address: lockedAddress, sso: false, canUsePassword: true } : null,
  );
  const [isInspecting, setIsInspecting] = useState(false);
  const inspection = useRef(0);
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
        if (current) setServer({ ...inspected, address: lockedAddress });
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [account, lockedAddress]);

  const canContinue = !busy && isPrivate && !server && Boolean(address.trim());
  const canSignIn =
    !busy && (!isPrivate || Boolean(server?.canUsePassword && username.trim() && password));

  const inspect = async () => {
    if (!canContinue) return;
    const attempt = ++inspection.current;
    setIsInspecting(true);
    try {
      const inspected = await account.inspectPrivateServer(address);
      if (attempt === inspection.current) setServer(inspected);
    } catch (error) {
      if (attempt === inspection.current) reportError(error, 'account.inspectPrivateServer');
    } finally {
      if (attempt === inspection.current) setIsInspecting(false);
    }
  };
  /** A pending server check belongs to the address entry it started from. */
  const cancelInspection = () => {
    inspection.current++;
    setIsInspecting(false);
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
    cancelInspection();
    setPassword('');
    setServer(null);
  };
  const switchMethod = () => {
    cancelInspection();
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
    /** The reached deployment; null while its address is still being entered or for cloud. */
    server: isPrivate ? server : null,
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
