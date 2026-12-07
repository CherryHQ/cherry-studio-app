import { strToU8, zipSync } from 'fflate';

import {
  openSkillCollectionArchive,
  readSkillArchive,
  SKILL_ARCHIVE_MAX_BYTES,
  SKILL_COLLECTION_ARCHIVE_MAX_EXPANDED_BYTES,
} from '../skillArchive';

function directoryOffset(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(
    bytes.length - 6,
    true,
  );
}

describe('Skill ZIP packages', () => {
  it('keeps embedded ZIP documents intact without treating their entries as package files', async () => {
    const document = zipSync({ 'word/document.xml': strToU8('<document/>') });
    const archive = zipSync({ 'SKILL.md': strToU8('Skill'), 'assets/template.docx': document });
    const files = await readSkillArchive(archive);
    expect([...files.keys()]).toEqual(['SKILL.md', 'assets/template.docx']);
    expect(files.get('assets/template.docx')).toEqual(document);
  });

  it.each<Record<string, Uint8Array>>([
    { '../SKILL.md': strToU8('Skill') },
    { '/SKILL.md': strToU8('Skill') },
    { 'A/SKILL.md': strToU8('Skill'), 'a/reference.md': strToU8('Reference') },
    { assets: strToU8('File'), 'assets/reference.md': strToU8('Reference') },
  ])('rejects traversal and file or case collisions before installation', async (files) => {
    await expect(readSkillArchive(zipSync(files))).rejects.toMatchObject({
      code: 'package-invalid',
    });
  });

  it('rejects symlinks and advertised oversized expansion before inflation', async () => {
    const symlink = zipSync({ 'SKILL.md': strToU8('Skill') });
    const view = new DataView(symlink.buffer);
    const offset = directoryOffset(symlink);
    view.setUint32(offset + 38, 0o120777 << 16, true);
    await expect(readSkillArchive(symlink)).rejects.toMatchObject({ code: 'package-invalid' });

    const oversized = zipSync({ 'SKILL.md': strToU8('Skill') });
    new DataView(oversized.buffer).setUint32(
      directoryOffset(oversized) + 24,
      SKILL_ARCHIVE_MAX_BYTES + 1,
      true,
    );
    await expect(readSkillArchive(oversized)).rejects.toMatchObject({ code: 'package-too-large' });
  });

  it('rejects corrupt file bytes instead of publishing a package with an invalid checksum', async () => {
    const archive = zipSync({ 'SKILL.md': strToU8('Skill') }, { level: 0 });
    const view = new DataView(archive.buffer);
    const start = 30 + view.getUint16(26, true) + view.getUint16(28, true);
    archive[start] = archive[start]! ^ 1;
    await expect(readSkillArchive(archive)).rejects.toMatchObject({ code: 'package-invalid' });
  });

  it('honors cancellation without converting it to a package error', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      readSkillArchive(zipSync({ 'SKILL.md': strToU8('Skill') }), controller.signal),
    ).rejects.toBe(controller.signal.reason);
  });

  it('attaches structured size details when single-skill archive exceeds expanded limit', async () => {
    const oversized = zipSync({ 'SKILL.md': strToU8('Skill') });
    new DataView(oversized.buffer).setUint32(
      directoryOffset(oversized) + 24,
      SKILL_ARCHIVE_MAX_BYTES + 1,
      true,
    );
    await expect(readSkillArchive(oversized)).rejects.toMatchObject({
      code: 'package-too-large',
      details: {
        actual: SKILL_ARCHIVE_MAX_BYTES + 1,
        limit: SKILL_ARCHIVE_MAX_BYTES,
        unit: 'bytes',
      },
    });
  });

  it('opens collection archives over 32 MiB expanded and extracts only selected entries while blocking zip bombs', async () => {
    // 1. Zip bomb (2 MiB of zeros deflated to ~2 KiB -> ratio ~1000x > 100x) rejected before inflation
    const bomb = zipSync(
      { 'a/SKILL.md': strToU8('Skill'), 'a/zero.bin': new Uint8Array(2 * 1024 * 1024) },
      { level: 9 },
    );
    expect(() => openSkillCollectionArchive(bomb)).toThrow(
      expect.objectContaining({
        code: 'package-too-large',
        details: expect.objectContaining({ unit: 'bytes', subject: 'a/zero.bin' }),
      }),
    );

    // 2. Collection declaring > SKILL_COLLECTION_ARCHIVE_MAX_EXPANDED_BYTES rejected with details
    const hugeHeader = zipSync({ 'a/SKILL.md': strToU8('Skill') }, { level: 0 });
    new DataView(hugeHeader.buffer).setUint32(
      directoryOffset(hugeHeader) + 24,
      SKILL_COLLECTION_ARCHIVE_MAX_EXPANDED_BYTES + 1,
      true,
    );
    expect(() => openSkillCollectionArchive(hugeHeader)).toThrow(
      expect.objectContaining({
        code: 'package-too-large',
        details: {
          actual: SKILL_COLLECTION_ARCHIVE_MAX_EXPANDED_BYTES + 1,
          limit: SKILL_COLLECTION_ARCHIVE_MAX_EXPANDED_BYTES,
          unit: 'bytes',
        },
      }),
    );

    // 3. Selective extraction extracts only requested skill entries
    const collection = zipSync(
      {
        'a/SKILL.md': strToU8('Alpha'),
        'a/ref.txt': strToU8('A-ref'),
        'b/SKILL.md': strToU8('Beta'),
        'b/ref.txt': strToU8('B-ref'),
      },
      { level: 0 },
    );
    const opened = openSkillCollectionArchive(collection);
    const onlyB = await opened.extract(opened.entries.filter((item) => item.name.startsWith('b/')));
    expect([...onlyB.keys()]).toEqual(['b/SKILL.md', 'b/ref.txt']);
    expect(onlyB.get('b/SKILL.md')).toEqual(strToU8('Beta'));
  });
});
