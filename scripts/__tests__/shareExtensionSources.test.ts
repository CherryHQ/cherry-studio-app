import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { IOSConfig } from 'expo/config-plugins';

import withSystemIntegration from '../../plugins/withSystemIntegration';

const target = 'CherryShareExtension';
type Project = ReturnType<typeof IOSConfig.XcodeUtils.getPbxproj>;

function sources(project: Project, uuid: string) {
  const files = project.pbxBuildFileSection();
  const refs = project.pbxFileReferenceSection();
  return project
    .pbxSourcesBuildPhaseObj(uuid)
    .files.map(({ value }: { value: string }) =>
      refs[files[value].fileRef].path.replaceAll('"', ''),
    )
    .sort();
}

test('incremental prebuild reconciles only the share extension Swift sources', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cherry-share-'));
  const ios = join(root, 'ios');
  const pbx = join(ios, 'HelloWorld.xcodeproj', 'project.pbxproj');
  const moduleRoot = join(root, 'modules/system-integration/ios');
  const generate = async () => {
    const project = IOSConfig.XcodeUtils.getPbxproj(root);
    const config = withSystemIntegration({
      ios: { bundleIdentifier: 'com.example.test', appleTeamId: 'FIXTURE123' },
    });
    await config.mods.ios.xcodeproj({
      modResults: project,
      modRequest: { projectRoot: root, platformProjectRoot: ios },
    });
    writeFileSync(pbx, project.writeSync());
    return IOSConfig.XcodeUtils.getPbxproj(root);
  };
  try {
    mkdirSync(join(ios, 'HelloWorld.xcodeproj'), { recursive: true });
    writeFileSync(
      pbx,
      execFileSync('tar', [
        '-xOzf',
        'node_modules/expo/template.tgz',
        'package/ios/HelloWorld.xcodeproj/project.pbxproj',
      ]),
    );
    for (const dir of ['Core', 'ShareExtension', 'Resources']) {
      mkdirSync(join(moduleRoot, dir), { recursive: true });
    }
    const shared = join(moduleRoot, 'Core/Original.swift');
    writeFileSync(shared, 'struct Original {}');
    const retired = join(moduleRoot, 'Core/Retired.swift');
    writeFileSync(retired, 'struct Retired {}');
    writeFileSync(join(moduleRoot, 'ShareExtension/Entry.swift'), 'struct Entry {}');
    const initial = await generate();
    const uuid = initial.findTargetKey(JSON.stringify(target));
    expect(sources(initial, uuid)).toEqual([
      target + '/Core/Original.swift',
      target + '/Core/Retired.swift',
      target + '/ShareExtension/Entry.swift',
    ]);
    const main = initial.getFirstTarget().uuid;
    // xcode can reuse the same build reference in a second target.
    const extension = initial.pbxSourcesBuildPhaseObj(uuid);
    initial.pbxSourcesBuildPhaseObj(main).files.push(extension.files[0]);
    extension.files.push(extension.files[2]);
    initial.addSourceFile(
      'Independent/Retired.swift',
      { target: uuid },
      initial.getFirstProject().firstProject.mainGroup,
    );
    writeFileSync(pbx, initial.writeSync());
    const appSources = sources(initial, main);

    renameSync(shared, join(moduleRoot, 'Core/Renamed.swift'));
    rmSync(retired);
    mkdirSync(join(moduleRoot, 'ShareExtension/Nested'));
    writeFileSync(join(moduleRoot, 'ShareExtension/Nested/New.swift'), 'struct New {}');
    writeFileSync(join(moduleRoot, 'ShareExtension/Entry.swift'), 'struct Updated {}');
    writeFileSync(join(moduleRoot, 'Core/Skip.txt'), 'ignore');
    const updated = await generate();
    expect(sources(updated, uuid)).toEqual([
      target + '/Core/Renamed.swift',
      target + '/ShareExtension/Entry.swift',
      target + '/ShareExtension/Nested/New.swift',
      'Independent/Retired.swift',
    ]);
    expect(updated.writeSync()).not.toContain(target + '/Core/Retired.swift');
    expect(sources(updated, main)).toEqual(appSources);
    expect(readFileSync(join(ios, target, 'ShareExtension/Entry.swift'), 'utf8')).toBe(
      'struct Updated {}',
    );
    const again = await generate();
    expect(again.findTargetKey(JSON.stringify(target))).toBe(uuid);
    expect(again.writeSync()).toBe(updated.writeSync());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
