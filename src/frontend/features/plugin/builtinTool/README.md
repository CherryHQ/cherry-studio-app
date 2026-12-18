# Built-In Tools

This page branch owns `/tools` (`BuiltinToolListScreen`) and `/tools/web-search`, `/tools/fetch-urls`,
`/tools/document-parser`, `/tools/ocr` and `/tools/phone-control` (Android APK), the capability
settings listed under Built-in tools. Only Phone Control gates device-automation tools (`phone_*`).

## Public Interface

- `index.ts` exports `BuiltinToolListScreen` and the five route screens, including `PhoneControlToolScreen`.
- `components/BuiltinToolGroup.tsx` reads `BUILTIN_TOOLS` and `getWebSearchProviderDisplayName`
  inside this branch. It mounts the Phone Control row only when the APK includes the native module.
- API management components, context, hooks, and helpers remain private to this page branch.

## Organization

- `BuiltinToolScreen.tsx` renders either tool: identity, its provider and credentials, and for web
  search the result count and compression settings.
- `FileToolScreens.tsx` owns document parsing and OCR settings. AnyDoc remains the document default;
  DeepSeek selects native document input for the DeepSeek Provider's `deepseek-flash`, and cloud
  PDF/Word/PowerPoint text for other models. Other formats retain AnyDoc. The chosen parser travels
  through the managed reader boundary with the operation. OCR independently chooses on-device or
  DeepSeek image/PDF recognition without changing Office parser choices.
  Shared credentials link to the existing DeepSeek model Provider; no separate service settings exist.
- `apiService/` owns provider checks, the API key, API address, and basic-auth fields, and API key
  parsing.
- `components/` contains controls owned by the tool pages.
- `context/` coordinates each provider's API management section.
- `hooks/` owns search and fetch provider preferences.
- `utils/` owns provider presentation, the settings each provider exposes, and override helpers.
