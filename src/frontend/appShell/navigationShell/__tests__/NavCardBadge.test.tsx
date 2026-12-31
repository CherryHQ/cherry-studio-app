import { LAUNCHPAD_ICONS } from '@cherrystudio/ui/icons/launchpad';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MORE_MODULE_IDS, NAV_DESTINATION_IDS, type StaticNavTabId } from '../manifest';
import { NavCardBadge } from '../NavCardBadge';
import { getNavLaunchpadArtwork, NAV_ICON_ENUM } from '../navIconRegistry';

const mockDockBadge = jest.fn((_props: unknown) => null);

jest.mock('@cherrystudio/ui/components', () => ({
  NavigationDock: {
    Badge: (props: unknown) => mockDockBadge(props),
  },
}));

describe('NavCardBadge & NAV_ICON_ENUM', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockDockBadge.mockClear();
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('assigns every static navigation tab a unique icon motif', () => {
    const staticTabs = NAV_DESTINATION_IDS.filter((id): id is StaticNavTabId => id !== 'settings');
    const motifs = staticTabs.map((id) => NAV_ICON_ENUM[id].motif);
    expect(new Set(motifs).size).toBe(staticTabs.length);
  });

  it('maps every More module through NAV_ICON_ENUM to its launchpad artwork icon', () => {
    const expectedSources = {
      marketplace: LAUNCHPAD_ICONS.marketplace,
      miniApps: LAUNCHPAD_ICONS['mini-apps'],
      drawings: LAUNCHPAD_ICONS.drawings,
      files: LAUNCHPAD_ICONS.files,
      plugins: LAUNCHPAD_ICONS.plugins,
      builtinTools: LAUNCHPAD_ICONS['builtin-tools'],
      devices: LAUNCHPAD_ICONS.devices,
    };

    for (const id of MORE_MODULE_IDS) {
      expect(getNavLaunchpadArtwork(id)).toBe(expectedSources[id]);
      act(() => {
        renderer = create(<NavCardBadge id={id} />);
      });
      expect(mockDockBadge).toHaveBeenLastCalledWith({ source: expectedSources[id] });
    }
  });
});
