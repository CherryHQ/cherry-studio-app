# Internationalization

Mobile owns its locale catalogs and language behavior independently of desktop.

## Language Contract

[`APP_LANGUAGES`](../../src/shared/utils/languages.ts) defines the supported languages, native
display names, and shared resolver. It currently covers Simplified Chinese, Traditional Chinese,
English, German, Japanese, Russian, Greek, Spanish, French, Portuguese, Romanian, Vietnamese,
Turkish, and Italian.

- `app.language: null` follows the device's ordered language preferences. Settings exposes this
  as **Follow system**; selecting a language stores its canonical code.
- Explicit preferences win. Unknown saved values resolve to English without rewriting storage.
- Regional variants match their supported language, for example `fr-CA` to `fr-FR` and `pt-BR`
  to `pt-PT`. Chinese script takes precedence over region: `zh-Hans-HK` uses Simplified Chinese,
  while `zh-Hant`, `zh-TW`, `zh-HK`, and `zh-MO` use Traditional Chinese.
- Bootstrap initializes translations before first-run data is seeded. After bootstrap,
  `LanguagePreferenceObserver` observes committed preferences and Expo locale changes. Language
  changes are serialized by the i18n module. Failed preference writes retain the old value and
  show a translated error.
- The Agent reads the same resolver with the current preference and full device language tags.
  Backend code must not import frontend i18n or implement another language fallback policy.
- In both standard and minimal modes, reply language follows the user's explicit language request,
  then the Agent Instructions' language preference, then the user's message and conversation context.
  The resolved app language is only a fallback when those do not establish a language. Replies may
  use languages outside the supported UI locales. Pure mode injects no app language prompt.
- `app.config.ts` derives the native supported-language declaration from the same list. Native
  configuration changes need a new development build; changing JavaScript does not rebuild it.
  It registers `tsx/cjs` to import the shared TypeScript module, following
  [Expo's configuration guidance](https://docs.expo.dev/workflow/configuration/).

## Catalog Ownership

[`src/frontend/i18n/locales`](../../src/frontend/i18n/locales) owns application UI translations.
English (`en-us.json`) is the canonical source; Chinese provides semantic context. Catalogs are
flat, sorted JSON objects. The whole dotted key is literal: i18next uses `keySeparator: false`.
The resource registry uses lazy static `require` loaders so all languages work offline in Metro
while loading only the active locale at startup (falling back to the default locale on demand).

The initial additional locales combine matching existing desktop translations with Google
Translate drafts and targeted terminology/plural corrections. Traditional Chinese also uses
converted Simplified Chinese text with terminology adjustments. This describes the initial
catalogs' provenance, not an ongoing translation service. Passing checks establishes structural
coverage, not semantic accuracy.

Business UI imports `useI18n` and `Trans` from `@/frontend/i18n`. Read `{ t, locale, format }` from
`useI18n()`. Pass `t` as `Translate` to pure presentation helpers. Use `Trans` for embedded
components. The bootstrap entry `@/frontend/i18n/runtime` is reserved for initialization and
preference observation. Recovery pages use the hook's `ready` flag for startup fallback copy.
The language of a voice sample can be selected with `t(key, { locale })` without switching the UI.

Feature owners translate text before passing it to CherryUI. Translate user-visible text,
accessibility labels, notifications, and user-facing errors. Keep technical identifiers, logs,
model output, and user-authored content unchanged. Follow
[Domain Language](../references/domain-language.md) for Agent, Session, Provider, and other product
terms; preserve product and protocol names such as Cherry Studio, MCP, OpenAI, and GitHub.
[`scripts/i18nGlossary.json`](../../scripts/i18nGlossary.json) owns protected names and preferred
terminology. Protected names are checked automatically; preferred terms guide translation and
review rather than rejecting legitimate grammatical inflections.

The English catalog also defines the public TypeScript key and parameter types in
[`translation.ts`](../../src/frontend/i18n/translation.ts). Use `TextKey` for a label that needs
no arguments. `pnpm i18n:sync` generates only the missing interpolation names from English,
merging plural forms under their public stem. `pnpm i18n:check` rejects stale generated types.
The declarations are type-only so the English catalog stays lazy at runtime.

Use `{{name}}` interpolation instead of concatenating sentence fragments. Preserve interpolations,
component tags, and `$t(...)` references in every translation. Finite dynamic states should use
explicit key maps; a variable argument is not evidence that every possible key exists.

For counted text, use `t('files.count', { count })`. English has `_one` and `_other`, Chinese and
Japanese have `_other`, and Russian also needs `_few` and `_many`. The tooling derives each
language's categories with `Intl.PluralRules`; it does not copy English's suffix set to all
languages. Keep zero-specific product wording out of the catalog until its lookup and checks are
implemented together.

The runtime loads `intl-pluralrules` before initializing i18next because Hermes does not provide
`Intl.PluralRules`. Keep this compatibility layer when changing the translation initialization;
otherwise counted text can silently select English plural categories.

Use `format.number(value)`, `format.percent(ratio)` (0.25 means 25%), `format.date(value, options)`
and `format.dateTime(date)` for display. Pass `format` as `LocaleFormat` to pure helpers. For a
list or chart, reuse `format.numberFormatter(options)` or `format.dateFormatter(options)`.
Only the i18n module constructs these formatters. It uses the same resolved language as the text.
Features still choose precision, compact units, currency and time zone. Changing the UI language
must preserve those choices and the device region.

Painting template names and prompts have a separate catalog under
[`assets/paintings/templates`](../../assets/paintings/templates/README.md). Its current explicit
policy is Simplified Chinese for `zh-CN` and English for other languages; user-edited prompts are
never retranslated. Agent templates use a separate
[remote catalog with local snapshots](../../src/backend/services/agentTemplates/README.md): Chinese UI locales use the
upstream Chinese content and all other locales use the upstream English content. The newer
marketplace templates retain their upstream shared English instructions. Source routing follows
the network country independently of the UI language. Marketplace controls are translated
in every UI locale; names and instructions copied into an Agent remain user-owned.
Native permission descriptions are separate from the UI catalog:
`app.json` supplies the English defaults, and
[`assets/permissions/locales`](../../assets/permissions/locales) supplies calendar, reminders and
foreground-location descriptions in every supported language through Expo's `locales` setting.
These resources cover both legacy and full-access calendar/reminders keys and the separate
write-only calendar key. Other native permission descriptions currently remain in English.
The native resources use Apple language identifiers, including `zh-Hans` and `zh-Hant`;
iOS selects them using its app language, independently of Cherry's in-app language preference.
The app's iOS `CFBundleLocalizations` is derived from the same `locales` keys; the location
prompt ignores `.lproj` directories that list does not name.
Keep the English defaults and localized values aligned, and add a native resource when adding
a supported UI language. Changes require a new iOS binary; an OTA update cannot replace
`InfoPlist.strings`.
Follow Apple's [purpose-string guidance](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-purpose-strings):
explain the feature, give a concrete example, and localize the description.

## Changing Translations

Translation is part of the coding AI's development work: it writes all supported languages
directly using the feature context and glossary. CI only validates the resulting files. Do not
add an automatic translation workflow or external translation service.

1. Add or update the English source and accurate Chinese text. Choose a key that describes the
   feature's meaning, not its position or current wording.
2. Run `pnpm i18n:sync`. This explicitly modifies catalogs: it sorts keys, creates missing locale
   files, scaffolds missing values with `[to be translated]`, and removes obsolete keys. Review
   its diff. It preserves existing translations, including migrating a legacy unsuffixed count
   key to `_other`.
3. The coding AI translates every new or changed value in every supported language in the same
   change. When English wording changes under an existing key, update its existing translations
   as well: sync cannot infer that a fluent translation has become stale.
4. Review meaning, terminology, tone, and text length. Automated checks do not establish semantic
   accuracy.
5. Run `pnpm i18n:check` when validation is authorized. It is read-only and fails for missing or
   unregistered catalogs, malformed/duplicate/non-string keys, unsorted keys, incorrect key sets
   and plural categories, empty/pending values, damaged placeholders, dropped protected names,
   and unknown literal translation calls (including literal conditional branches).

The source check enforces the app entry point and covers literal `t(...)`, `i18n.t(...)`, and
`<Trans i18nKey>` references. TypeScript checks declared keys and interpolation inputs. Dynamic
paths such as a plugin ID must match an existing catalog pattern. Neither check proves that every
runtime ID is valid, finds all hardcoded strings or verifies translation quality. Review those
cases in the owning feature. A missing literal reference alone cannot prove a key is unused.

The PR CI lint job runs the translation check. The editor uses i18n Ally with the current catalog
path and flat-key mode. Before adding a language, update the shared language list, static resource
registry, all required translations, and any native/template coverage claims together.

## Validation Ownership

The focused regressions are `src/shared/utils/__tests__/languages.test.ts`,
`scripts/__tests__/i18nCatalog.test.ts`, and the settings/i18n behavior suites. Run those locally
(or via `pnpm test:changed` when editing `scripts/i18n*`); remote PR CI runs `i18n:check` on static
changes and covers test suites in nightly and release full runs. Follow
[Testing And CI](./testing-and-ci.md).

Device acceptance should cover manual/system mode, a system-language change, a failed preference
write, rapid changes, Traditional Chinese script matching, plural counts, long translated labels,
and app-language versus device-language formatting. These requirements do not authorize an agent
to run tests, create devices, or build the app without the user's request.
