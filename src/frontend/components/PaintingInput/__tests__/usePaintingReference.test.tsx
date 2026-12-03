import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ComposerAttachmentReady } from '@/frontend/components/Composer/utils/composerAttachments';

import { type PaintingReferenceImage, usePaintingReference } from '../usePaintingReference';

const image = (id: string): PaintingReferenceImage => ({
  fileEntryId: id,
  mediaType: 'image/png',
  name: `${id}.png`,
});
const attachment = (id: string): ComposerAttachmentReady => ({
  ...image(id),
  id,
  kind: 'image',
  status: 'ready',
  uri: `file:///${id}.png`,
});
type Props = {
  adoptSubmitted?: boolean;
  attachments?: ComposerAttachmentReady[];
  draft?: string;
  ids: string[];
  sessionKey?: string;
};
const noAttachments: ComposerAttachmentReady[] = [];

describe('painting reference intent', () => {
  let renderer: ReactTestRenderer;
  let reference: ReturnType<typeof usePaintingReference>;
  function Probe({
    adoptSubmitted,
    ids,
    draft = '',
    attachments = noAttachments,
    sessionKey,
  }: Props) {
    reference = usePaintingReference(
      { id: ids.join(','), images: ids.map(image) },
      draft,
      attachments,
      adoptSubmitted,
      sessionKey,
    );
    return null;
  }
  const update = (props: Props) => act(() => renderer.update(<Probe {...props} />));
  beforeEach(() => {
    act(() => {
      renderer = create(<Probe ids={[]} />);
    });
  });
  afterEach(() => act(() => renderer.unmount()));

  it('preserves dismissal across refresh and adopts a new result', () => {
    update({ ids: ['first'] });
    expect(reference.selection?.image.fileEntryId).toBe('first');
    act(() => reference.clear());
    update({ ids: ['first'] });
    expect(reference.selection).toBeUndefined();
    update({ ids: ['second'] });
    expect(reference.selection?.image.fileEntryId).toBe('second');
  });

  it('leaves multiple results as optional candidates until explicitly selected', () => {
    update({ ids: ['first', 'second'] });
    expect(reference.selection).toBeUndefined();
    expect(reference.isPickerOpen).toBe(true);
    act(() => reference.select(image('second')));
    update({ ids: ['first', 'second'] });
    expect(reference.selection).toEqual({ image: image('second'), origin: 'explicit' });
    expect(reference.isPickerOpen).toBe(false);
  });

  it('lets manual attachments replace automatic references without resurrecting them on removal', () => {
    update({ ids: ['first'] });
    update({ ids: ['first'], attachments: [attachment('manual')] });
    expect(reference.selection).toBeUndefined();
    update({ ids: ['first'] });
    expect(reference.selection).toBeUndefined();
  });

  it('keeps explicit reference choices when extra manual images arrive', () => {
    update({ ids: ['first'] });
    act(() => reference.select(image('first')));
    update({ ids: ['first'], attachments: [attachment('manual')] });
    expect(reference.selection?.image.fileEntryId).toBe('first');
  });

  it('does not replace the editing target when the next draft was edited during generation', () => {
    update({ ids: ['first'] });
    act(() => reference.beginSubmission([attachment('first')]));
    update({ ids: ['first'], draft: 'Next edit' });
    update({ ids: ['second'], draft: 'Next edit' });
    expect(reference.selection?.image.fileEntryId).toBe('first');
    expect(reference.images[0].fileEntryId).toBe('second');
  });

  it('preserves input intent even when the user clears the next draft before completion', () => {
    update({ ids: ['first'] });
    act(() => reference.beginSubmission([attachment('first')]));
    update({ ids: ['first'], draft: 'Next edit' });
    update({ ids: ['first'] });
    update({ ids: ['second'] });
    expect(reference.selection?.image.fileEntryId).toBe('first');
  });

  it('adopts a successful result when the next input was untouched', () => {
    update({ ids: ['first'] });
    act(() => reference.beginSubmission([attachment('first')]));
    update({ ids: ['second'] });
    expect(reference.selection?.image.fileEntryId).toBe('second');
  });

  it('keeps a submitted manual reference on failure and isolates a different composer', () => {
    act(() => reference.beginSubmission([attachment('manual')]));
    act(() => reference.rejectSubmission());
    expect(reference.selection?.image.fileEntryId).toBe('manual');
    update({ ids: [], sessionKey: 'session-2' });
    expect(reference.selection).toBeUndefined();
  });

  it('starts with fresh selection, picker and submission intent when a mounted composer changes sessions', () => {
    update({ ids: ['same'], sessionKey: 'first' });
    act(() => {
      reference.beginSubmission([attachment('same')]);
      reference.select(image('chosen'));
      reference.choose();
    });
    expect(reference.selection?.image.fileEntryId).toBe('chosen');
    expect(reference.isPickerOpen).toBe(true);

    update({ ids: ['same'], sessionKey: 'second' });
    expect(reference.selection).toEqual({ image: image('same'), origin: 'automatic' });
    expect(reference.isPickerOpen).toBe(false);

    update({ ids: ['same'], draft: 'Typed and cleared in the new session', sessionKey: 'second' });
    update({ ids: ['same'], sessionKey: 'second' });
    update({ ids: ['new-1', 'new-2'], sessionKey: 'second' });
    expect(reference.selection).toBeUndefined();
    expect(reference.isPickerOpen).toBe(true);
  });

  it('keeps the new submission active when the previous session rejects late', () => {
    update({ ids: ['old'], sessionKey: 'first' });
    act(() => reference.beginSubmission([attachment('old')]));
    const rejectOld = reference.rejectSubmission;

    update({ ids: ['current'], sessionKey: 'second' });
    act(() => reference.beginSubmission([attachment('current')]));
    act(() => rejectOld());
    update({ ids: ['current'], draft: 'Next edit', sessionKey: 'second' });
    update({ ids: ['current'], sessionKey: 'second' });
    update({ ids: ['latest'], sessionKey: 'second' });
    expect(reference.selection?.image.fileEntryId).toBe('current');
  });

  it('leaves a submitted image behind when the caller owns the reference', () => {
    update({ adoptSubmitted: false, ids: [], sessionKey: 'board' });
    act(() => reference.beginSubmission([attachment('focused')]));
    act(() => reference.rejectSubmission());
    expect(reference.selection).toBeUndefined();
  });
});
