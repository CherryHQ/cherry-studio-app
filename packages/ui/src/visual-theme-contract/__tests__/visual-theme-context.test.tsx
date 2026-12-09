import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  useVisualThemeAmbientPause,
  useVisualThemePack,
  useVisualThemePaused,
  VisualThemeActivityProvider,
  VisualThemeProvider,
} from '../visual-theme-context';
import type { VisualThemePack } from '../visual-theme-contract.types';

function Probe() {
  const pack = useVisualThemePack();
  return <Text testID="theme-id">{pack?.id ?? 'default'}</Text>;
}

function PauseProbe() {
  const paused = useVisualThemePaused();
  return <Text testID="paused-state">{String(paused)}</Text>;
}

function AmbientPauser({ active = true }: { active?: boolean }) {
  useVisualThemeAmbientPause(active);
  return null;
}

const mockGpuPack: VisualThemePack = {
  id: 'living-light',
  surfaces: {},
};

let renderer: ReactTestRenderer | undefined;

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

function readActiveThemeId(node: ReactTestRenderer): string {
  return String(node.root.findByProps({ testID: 'theme-id' }).props.children);
}

function readPaused(node: ReactTestRenderer): string {
  return String(node.root.findByProps({ testID: 'paused-state' }).props.children);
}

test('resolves null (default) without a provider or when pack id is default', () => {
  act(() => {
    renderer = create(<Probe />);
  });
  expect(readActiveThemeId(renderer!)).toBe('default');

  act(() => {
    renderer!.update(
      <VisualThemeProvider pack={{ id: 'default', surfaces: {} }}>
        <Probe />
      </VisualThemeProvider>,
    );
  });
  expect(readActiveThemeId(renderer!)).toBe('default');
});

test('activates custom pack only when reducedMotion is false and falls back to default when true', () => {
  act(() => {
    renderer = create(
      <VisualThemeProvider pack={mockGpuPack} reducedMotion={false}>
        <Probe />
      </VisualThemeProvider>,
    );
  });
  expect(readActiveThemeId(renderer!)).toBe('living-light');

  act(() => {
    renderer!.update(
      <VisualThemeProvider pack={mockGpuPack} reducedMotion>
        <Probe />
      </VisualThemeProvider>,
    );
  });
  expect(readActiveThemeId(renderer!)).toBe('default');
});

test('composes nested VisualThemeActivityProvider pause scopes', () => {
  act(() => {
    renderer = create(
      <VisualThemeProvider pack={mockGpuPack}>
        <VisualThemeActivityProvider paused={false}>
          <VisualThemeActivityProvider paused>
            <PauseProbe />
          </VisualThemeActivityProvider>
        </VisualThemeActivityProvider>
      </VisualThemeProvider>,
    );
  });
  expect(readPaused(renderer!)).toBe('true');

  act(() => {
    renderer!.update(
      <VisualThemeProvider pack={mockGpuPack}>
        <VisualThemeActivityProvider paused>
          <VisualThemeActivityProvider paused={false}>
            <PauseProbe />
          </VisualThemeActivityProvider>
        </VisualThemeActivityProvider>
      </VisualThemeProvider>,
    );
  });
  expect(readPaused(renderer!)).toBe('true');

  act(() => {
    renderer!.update(
      <VisualThemeProvider pack={mockGpuPack}>
        <VisualThemeActivityProvider paused={false}>
          <VisualThemeActivityProvider paused={false}>
            <PauseProbe />
          </VisualThemeActivityProvider>
        </VisualThemeActivityProvider>
      </VisualThemeProvider>,
    );
  });
  expect(readPaused(renderer!)).toBe('false');
});

test('ref-counts ambient pause holders via useVisualThemeAmbientPause', () => {
  act(() => {
    renderer = create(
      <VisualThemeProvider pack={mockGpuPack}>
        <PauseProbe />
        <AmbientPauser active />
        <AmbientPauser active />
      </VisualThemeProvider>,
    );
  });
  expect(readPaused(renderer!)).toBe('true');

  act(() => {
    renderer!.update(
      <VisualThemeProvider pack={mockGpuPack}>
        <PauseProbe />
        <AmbientPauser active={false} />
        <AmbientPauser active />
      </VisualThemeProvider>,
    );
  });
  expect(readPaused(renderer!)).toBe('true');

  act(() => {
    renderer!.update(
      <VisualThemeProvider pack={mockGpuPack}>
        <PauseProbe />
        <AmbientPauser active={false} />
      </VisualThemeProvider>,
    );
  });
  expect(readPaused(renderer!)).toBe('false');
});
