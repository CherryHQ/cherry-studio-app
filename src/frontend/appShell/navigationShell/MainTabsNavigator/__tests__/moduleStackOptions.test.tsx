import { RouterRegistrySettersContext } from 'expo-router/build/global-state/routerRegistry';
import { StackRouter } from 'expo-router/build/layouts/stack-router';
import { EnsureSingleNavigator } from 'expo-router/build/react-navigation/core/EnsureSingleNavigator';
import { NavigationStateContext } from 'expo-router/build/react-navigation/core/NavigationStateContext';
import { Screen } from 'expo-router/build/react-navigation/core/Screen';
import { useNavigationBuilder } from 'expo-router/build/react-navigation/core/useNavigationBuilder';
import { NavigatorStateContext } from 'expo-router/build/react-navigation/core/useNavigationState';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { mainModuleStackRouterOverride } from '../../mainTabsRouter';
import { renderModuleStack, useModuleStackOptions } from '../ModuleStackProvider';

const registry = { register: jest.fn(), unregister: jest.fn() };
const editor = { key: 'editor:1', name: 'editor' };
const tab = { key: 'agents:0', name: 'agents' };

function Page() {
  return null;
}

function EditorOptions(_props: { headerShown?: boolean; gestureEnabled?: boolean }) {
  return null;
}

function EditorStack() {
  const { descriptors } = useNavigationBuilder(StackRouter, {
    UNSTABLE_router: mainModuleStackRouterOverride,
    screenOptions: useModuleStackOptions({ headerShown: true }),
    children: [
      <Screen key="index" name="index" component={Page} />,
      <Screen key="editor" name="editor" component={Page} />,
    ],
  });
  return <EditorOptions {...descriptors[editor.key]!.options} />;
}

function renderStack(crossTab: boolean) {
  const stack = {
    type: 'stack',
    stale: false as const,
    key: 'navigator:agents',
    index: 1,
    routeKeySeq: 2,
    routeNames: ['index', 'editor'],
    routes: [{ key: 'index:0', name: 'index' }, editor],
    crossTabReturnEntries: crossTab ? [{ key: editor.key, ownRoute: false }] : [],
  };
  const tabs = {
    type: 'tab',
    stale: false as const,
    key: 'tabs',
    routeKeySeq: 1,
    index: 0,
    routeNames: [tab.name],
    routes: [{ ...tab, state: stack }],
  };
  return (
    <RouterRegistrySettersContext value={registry}>
      <NavigatorStateContext value={tabs}>
        {renderModuleStack({
          route: tab,
          children: (
            <NavigationStateContext value={{ state: stack }}>
              <EnsureSingleNavigator>
                <EditorStack />
              </EnsureSingleNavigator>
            </NavigationStateContext>
          ),
        })}
      </NavigatorStateContext>
    </RouterRegistrySettersContext>
  );
}

test.each([false, true])(
  'updates a retained editor gesture on the first render from crossTab=%s',
  (initial) => {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(renderStack(initial));
    });
    try {
      const options = tree.root.findByType(EditorOptions);
      expect(options.props.gestureEnabled === false).toBe(initial);
      act(() => tree.update(renderStack(!initial)));
      expect(tree.root.findByType(EditorOptions)).toBe(options);
      expect(options.props.gestureEnabled === false).toBe(!initial);
    } finally {
      act(() => tree.unmount());
    }
  },
);

test('isolates retained stacks and only updates options for changed transition keys', () => {
  const resolve = jest.fn();
  const resolveEditor = jest.fn();
  function RetainedEditor() {
    const options = useModuleStackOptions({ headerShown: true });
    resolveEditor(options({ route: editor }));
    return null;
  }
  function ChatStack() {
    const options = useModuleStackOptions({ animation: 'fade' }, { animation: 'default' });
    resolve(options({ route: { key: 'remote:1' } }));
    return null;
  }
  const chat = { key: 'chat:0', name: '(chat)' };
  const children = <ChatStack />;
  const retained = <RetainedEditor />;
  const agents = { ...tab, state: { routes: [editor] } };
  function render(keys: string[], revision: number, locked = false) {
    const state = {
      routes: keys.map((key) => ({ key, name: 'remote', params: { revision } })),
      crossTabReturnEntries: locked ? [{ key: 'remote:1', ownRoute: false }] : [],
    };
    const tabs = {
      key: 'tabs',
      routeKeySeq: 1,
      index: 0,
      stale: false as const,
      routeNames: [chat.name, tab.name],
      routes: [{ ...chat, state }, agents],
    };
    return (
      <NavigatorStateContext value={tabs}>
        {renderModuleStack({ route: chat, children })}
        {renderModuleStack({ route: tab, children: retained })}
      </NavigatorStateContext>
    );
  }

  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(render(['remote:1'], 0));
  });
  try {
    expect(resolve).toHaveBeenLastCalledWith({ animation: 'fade' });
    act(() => tree.update(render(['remote:1'], 1)));
    expect(resolve).toHaveBeenCalledTimes(1);
    const stack = ['index:0', 'remote:1', 'remote:2'];
    act(() => tree.update(render(stack, 2)));
    expect(resolve).toHaveBeenLastCalledWith({ animation: 'default' });
    act(() => tree.update(render(stack, 3)));
    expect(resolve).toHaveBeenCalledTimes(2);
    act(() => tree.update(render(stack, 4, true)));
    expect(resolve).toHaveBeenLastCalledWith({ animation: 'default', gestureEnabled: false });
    act(() => tree.update(render(['index:0', 'remote:3', 'remote:2'], 5)));
    expect(resolve).toHaveBeenLastCalledWith({ animation: 'fade' });
    expect(resolveEditor).toHaveBeenCalledTimes(1);
    expect(resolveEditor).toHaveBeenCalledWith({ headerShown: true });
  } finally {
    act(() => tree.unmount());
  }
});
