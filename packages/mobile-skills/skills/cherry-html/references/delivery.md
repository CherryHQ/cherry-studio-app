# Publishing and revision

Use an authorized workspace-relative path or a plain filename at the file-library root when there is no workspace. For an edit read the current file, use its file_entry_id with edit_file, and group related replacements. Use exact source text for files over 1 MiB or when replacing all matches. After a conflict read the latest version. Keep sections easy to target with stable, meaningful identifiers and line breaks.

Count UTF-8 bytes, including inline data, with room for generated file metadata. A direct write and a full in-app preview each support up to 1 MiB. A staged file may save successfully up to 5 MiB yet show only truncated source. Keep required content. Reduce repeated markup or unused media first. Explain any remaining preview limit.

If one write fits, use it. For a long new file when segmented writes are available, start write_file with mode part and part 1. Split between complete sections, preserve separators, reuse the returned filename and nextPart. Each part is at most 512 KiB. Only finish publishes. Use status with empty content for an uncertain staged receipt. After an interrupted finish check for an existing file before retrying. Never publish a second copy to verify the first.

Confirm fileEntryId, filename, size and revision. Inspect only the ranges needed for any unresolved check. Verify script references, event targets, data totals, closing tags and the requested interactions. If rendering is available and authorized, check a narrow phone and a wide layout, a changed value, reset and offline behavior. Otherwise report only source checks.

Sharing the original preserves the file. Image and slide conversion reload saved defaults at a width of 1280 CSS pixels, without transient filter or input state. Keep content in document flow and choose a useful default view. Use data-slide only for intentional slide boundaries.
