import { Alert as AlertPrimitive } from './alert';
import { AlertProvider } from './alert-provider';

export const Alert = Object.assign(AlertPrimitive, {
  Provider: AlertProvider,
});
