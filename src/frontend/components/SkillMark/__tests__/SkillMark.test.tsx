import BookOpenIcon from '@cherrystudio/app-icons/icons/book-open';
import BotIcon from '@cherrystudio/app-icons/icons/bot';
import CodeIcon from '@cherrystudio/app-icons/icons/code';
import CpuIcon from '@cherrystudio/app-icons/icons/cpu';
import ToolCaseIcon from '@cherrystudio/app-icons/icons/tool-case';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SkillMark } from '..';
import { getSkillSourceAvatarUrl, getSkillSourceOwner } from '../skillSourceAvatar';

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Catalog: {
      Mark: (props: object) => createElement('CatalogMark', props),
    },
  };
});

describe('getSkillSourceAvatarUrl', () => {
  it('extracts GitHub owner avatars from GitHub, raw GitHub, and skills.sh URLs', () => {
    expect(getSkillSourceOwner('https://github.com/anthropics/skills.git')).toBe('anthropics');
    expect(getSkillSourceAvatarUrl('https://github.com/anthropics/skills/tree/main/skills/a')).toBe(
      'https://github.com/anthropics.png?size=96',
    );
    expect(
      getSkillSourceAvatarUrl(
        'https://raw.githubusercontent.com/op7418/Humanizer-zh/main/SKILL.md',
      ),
    ).toBe('https://github.com/op7418.png?size=96');
    expect(getSkillSourceAvatarUrl('https://skills.sh/vercel-labs/skills/find-skills')).toBe(
      'https://github.com/vercel-labs.png?size=96',
    );
  });

  it('returns null for CherryIN detail pages, non-HTTPS URLs, or invalid paths', () => {
    expect(getSkillSourceAvatarUrl('https://skills.cherryin.ai/?detail=abc')).toBeNull();
    expect(getSkillSourceAvatarUrl('http://github.com/anthropics/skills')).toBeNull();
    expect(getSkillSourceAvatarUrl('https://skills.sh/only-owner/repo')).toBeNull();
    expect(getSkillSourceAvatarUrl('not-a-url')).toBeNull();
    expect(getSkillSourceAvatarUrl(null)).toBeNull();
  });
});

describe('SkillMark', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  function renderMark(props: Parameters<typeof SkillMark>[0]) {
    act(() => {
      renderer = create(<SkillMark {...props} />);
    });
    return renderer!.root.findByType('CatalogMark' as never).props as {
      icon: unknown;
      imageUri?: string;
      size?: string;
    };
  }

  it('prefers an explicit CherryIN icon over a GitHub avatar', () => {
    expect(
      renderMark({
        domain: 'Developer Tools',
        githubRepoUrl: 'https://github.com/anthropics/skills',
        icon: 'cpu',
      }),
    ).toEqual({
      icon: CpuIcon,
      imageUri: undefined,
      size: undefined,
    });
  });

  it('uses the GitHub owner avatar when icon is absent or unrecognized', () => {
    expect(
      renderMark({
        domain: 'Developer Tools',
        githubRepoUrl: 'https://github.com/anthropics/skills',
        icon: null,
        size: 'large',
      }),
    ).toEqual({
      icon: CodeIcon,
      imageUri: 'https://github.com/anthropics.png?size=96',
      size: 'large',
    });

    expect(
      renderMark({
        domain: 'Developer Tools',
        githubRepoUrl: 'https://github.com/anthropics/skills',
        icon: 'unrecognized-icon',
      }),
    ).toEqual({
      icon: CodeIcon,
      imageUri: 'https://github.com/anthropics.png?size=96',
      size: undefined,
    });
  });

  it('falls back to skills.sh sourceUrl avatar, domain icon, or ToolCaseIcon', () => {
    expect(
      renderMark({
        sourceUrl: 'https://skills.sh/vercel-labs/skills/find-skills',
      }),
    ).toEqual({
      icon: ToolCaseIcon,
      imageUri: 'https://github.com/vercel-labs.png?size=96',
      size: undefined,
    });

    expect(renderMark({ domain: 'AI & Agents' }).icon).toBe(BotIcon);
    expect(renderMark({ domain: 'Documentation' }).icon).toBe(BookOpenIcon);
    expect(renderMark({ domain: 'Other' }).icon).toBe(ToolCaseIcon);
    expect(renderMark({}).icon).toBe(ToolCaseIcon);
  });
});
