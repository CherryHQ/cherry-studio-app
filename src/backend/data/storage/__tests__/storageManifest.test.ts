import {
  ALLOWLISTED_TEMP_CACHE_SPECS,
  CACHE_STORAGE_RESOURCES,
  PROFILE_RESET_CACHE_DIRECTORIES,
  STORAGE_GENERATION_CACHE_DIRECTORIES,
} from '../manifest';

it.each([
  [CACHE_STORAGE_RESOURCES.miniAppExports, 'MiniAppExports'],
  [CACHE_STORAGE_RESOURCES.miniAppPackTemp, 'MiniAppPackTemp'],
] as const)('keeps %s under the existing MiniApp handoff policy', (resource, name) => {
  expect(resource.name).toBe(name);
  expect(resource.category).toBeNull();
  expect(ALLOWLISTED_TEMP_CACHE_SPECS.map((spec) => spec.name)).not.toContain(name);
  expect(PROFILE_RESET_CACHE_DIRECTORIES).not.toContain(name);
  expect(STORAGE_GENERATION_CACHE_DIRECTORIES).not.toContain(name);
});
