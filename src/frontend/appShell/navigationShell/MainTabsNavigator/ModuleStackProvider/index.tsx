import { useNavigationState } from 'expo-router/react-navigation';
import { createContext, type ReactElement, use, useState } from 'react';

import { getCrossTabReturnKey } from '../../mainTabsRouter';

type ModuleStackOptions = {
  returnKey?: string;
  pushedKeys: readonly (string | undefined)[];
};

const ModuleStackContext = createContext<ModuleStackOptions>({ pushedKeys: [] });

type TabScreenProps = {
  children: ReactElement;
  route: { key: string; name: string };
};

// Read the tab state above the native stack. The stack's navigation.getState()
// still describes the previous commit while screen options are being resolved.
function ModuleStackProvider({ route, children }: TabScreenProps) {
  const stack = useNavigationState(
    (tabs) => tabs.routes.find((tab) => tab.key === route.key)?.state,
  );
  const returnKey = getCrossTabReturnKey(stack);
  // Updating params replaces the routes array without changing any screen's transition.
  const pushedKeys =
    route.name === '(chat)' && stack ? stack.routes.slice(1).map((item) => item.key) : [];
  const [value, setValue] = useState<ModuleStackOptions>({ returnKey, pushedKeys });
  if (
    value.returnKey !== returnKey ||
    value.pushedKeys.length !== pushedKeys.length ||
    value.pushedKeys.some((key, index) => key !== pushedKeys[index])
  ) {
    setValue({ returnKey, pushedKeys });
  }
  return <ModuleStackContext value={value}>{children}</ModuleStackContext>;
}

export function renderModuleStack(props: TabScreenProps) {
  return <ModuleStackProvider {...props} />;
}

export function useModuleStackOptions<Root extends object, Pushed extends object = Root>(
  root: Root,
  pushed?: Pushed,
) {
  const { returnKey, pushedKeys } = use(ModuleStackContext);
  return ({ route }: { route: { key?: string } }) => {
    const key = route.key;
    const options = pushed && key !== undefined && pushedKeys.includes(key) ? pushed : root;
    return key !== undefined && key === returnKey ? { ...options, gestureEnabled: false } : options;
  };
}
