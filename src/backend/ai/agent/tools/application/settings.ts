import * as z from 'zod';

import { editionCapabilities } from '@/shared/data/managedPolicy';
import { ThemeMode, type PreferenceKeyType, type PreferenceSchema } from '@/shared/data/preference';
import { APP_LANGUAGES } from '@/shared/utils/languages';

import { requireModel } from './models';
import {
  type ApplicationContext,
  appTool,
  ApplicationToolError,
  conflict,
  identifier,
} from './tool';

const settings = z.strictObject({
  theme: z.enum(ThemeMode),
  font_size_step: z.int().min(0).max(2),
  language: z.enum(APP_LANGUAGES.map((item) => item.value)).nullable(),
  haptics: z.boolean(),
  keep_screen_on: z.boolean(),
  auto_collapse: z.boolean(),
  default_model: identifier.nullable(),
  translate_model: identifier.nullable(),
  naming_model: identifier.nullable(),
  painting_model: identifier.nullable(),
});
type Field = keyof z.infer<typeof settings>;
const keys = {
  theme: 'ui.theme_mode',
  font_size_step: 'ui.font_size_step',
  language: 'app.language',
  haptics: 'ui.haptics.enabled',
  keep_screen_on: 'app.keep_screen_on.enabled',
  auto_collapse: 'chat.process.auto_collapse',
  default_model: 'agent.default_model_id',
  translate_model: 'feature.translate.model_id',
  naming_model: 'agent.session_naming.model_id',
  painting_model: 'feature.paintings.default_model_id',
} as const satisfies Record<Field, PreferenceKeyType>;
const purposes: Partial<Record<Field, 'default' | 'translate' | 'naming' | 'painting'>> = {
  default_model: 'default',
  translate_model: 'translate',
  naming_model: 'naming',
  painting_model: 'painting',
};
const read = z.strictObject({ fields: z.array(settings.keyof()).min(1).max(10) });
const patch = settings.partial();
const update = z
  .strictObject({ changes: patch, expected: patch })
  .refine(({ changes, expected }) => {
    const fields = Object.keys(changes);
    return (
      fields.length > 0 &&
      fields.length === Object.keys(expected).length &&
      fields.every((key) => Object.hasOwn(expected, key))
    );
  }, 'Provide one saved expected value per changed field, read with settings_get.');

type Selection = z.infer<typeof patch>;
function mapped(values: Selection) {
  return Object.fromEntries(
    (Object.keys(values) as Field[]).map((field) => [keys[field], values[field]]),
  ) as Partial<Pick<PreferenceSchema, (typeof keys)[Field]>>;
}
async function valuesFor(ctx: ApplicationContext, fields: Field[]) {
  const withDefault = fields.includes('translate_model') || fields.includes('naming_model');
  const stored = await ctx.services.preference.getCommitted([
    ...fields.map((field) => keys[field]),
    ...(withDefault ? [keys.default_model] : []),
  ]);
  const values = Object.fromEntries(fields.map((field) => [field, stored[keys[field]]]));
  const effective: Partial<Record<Field, string | null>> = {};
  const sources: Partial<Record<Field, string>> = {};
  for (const field of fields) {
    if (values[field] !== null) continue;
    if (field === 'language') {
      effective.language = ctx.services.language();
      sources.language = 'device';
    }
    if (field === 'translate_model' || field === 'naming_model') {
      effective[field] = stored[keys.default_model];
      sources[field] = 'app_default_if_available';
    }
  }
  return {
    values,
    effective,
    sources,
    read_only: fields.filter((field) => purposes[field] && !editionCapabilities().modelSettings),
  };
}

async function checked(ctx: ApplicationContext, input: z.infer<typeof update>) {
  const fields = Object.keys(input.changes) as Field[];
  const { values, read_only } = await valuesFor(ctx, fields);
  if (read_only.length)
    throw new ApplicationToolError(
      'managed_setting',
      'These model settings are managed by the organization.',
    );
  if (fields.some((field) => values[field] !== input.expected[field])) conflict();
  const changed = fields.filter((field) => input.changes[field] !== values[field]);
  await Promise.all(
    changed.map(async (field) => {
      const purpose = purposes[field];
      const value = input.changes[field];
      if (purpose && typeof value === 'string') await requireModel(ctx, value, purpose);
    }),
  );
  return {
    from: values,
    to: input.changes,
    changed,
    unchanged: fields.filter((field) => !changed.includes(field)),
    scope: 'application',
    existing_session_models_changed: false,
  };
}

export function createSettingsTools(ctx: ApplicationContext) {
  return [
    appTool(
      'settings_get',
      'Read selected saved Cherry app preferences. Copy values into expected for changes. Null language follows device. Null naming/translate uses the app default.',
      read,
      async ({ fields }) => ({ status: 'ok', ...(await valuesFor(ctx, fields)) }),
    ),
    appTool(
      'settings_update',
      'Apply explicitly requested app preferences together after settings_get. Copy model IDs from model_list for the matching purpose. App default affects new Agents and fallback features, not saved session models.',
      update,
      async (input, signal) => {
        const receipt = await checked(ctx, input);
        signal.throwIfAborted();
        await ctx.services.preference.setIfUnchanged(mapped(input.changes), mapped(input.expected));
        return { status: 'ok', ...receipt };
      },
      {
        confirm: (input) =>
          Object.keys(input.changes).some(
            (key) => !['theme', 'font_size_step', 'haptics', 'auto_collapse'].includes(key),
          ),
        preview: (input) => checked(ctx, input),
      },
    ),
  ];
}
