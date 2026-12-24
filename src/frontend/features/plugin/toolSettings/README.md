# Built-In Tools

This page branch owns `/tools` (`BuiltinToolListScreen`) and `/tools/web-search`, `/tools/fetch-urls`,
`/tools/document-parser` and `/tools/ocr`, the capability settings listed under
Built-in tools. It does not register additional Agent tools.

## Public Interface

- `index.tsx` exports `BuiltinToolListScreen`, the four route screens, the `BUILTIN_TOOLS` definitions, and
  `getWebSearchProviderDisplayName`, which names the provider serving each listed tool.
- API management components, context, hooks, and helpers remain private to this page branch.

## Organization

- [`web/index.tsx`](./web/index.tsx) renders provider identity and credentials for search and URL fetching.
  Web search also exposes result count and compression settings.
- [`files/index.tsx`](./files/index.tsx) owns document parsing and OCR settings. AnyDoc remains the document default.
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
