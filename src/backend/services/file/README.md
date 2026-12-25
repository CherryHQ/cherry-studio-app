# Managed Files

`storage/index.ts` owns managed-file creation, version publication, draft replacement and rollback.
`fileContent` supplies the host's `FileModule`, imports, workspace copies and upload snapshots.
AI operations are declared by producing callers. Labels live in file metadata, with no added database fields.

`metadata/index.ts` owns `completeFileAiContent`, `readFileAiContent` and `readSourceAiContent`
for managed-file producers and transformations. Read source bytes before encoding and pass the captured
label only for that operation. Only pending, caller-owned outputs may be completed; immutable
managed files must not be edited through this capability.
HTML inspection streams the complete head, retaining only bounded metadata tags
and skipping script/style bodies; document-body bytes are not needed for label discovery.
The caller retains publication, cancellation and cleanup ownership.

Programmatic sharing and document rendering do not use this metadata capability. They neither
classify selected assistant content as a new AI file nor add or restore declarations on generated
share artifacts. Original-file copies naturally retain their bytes and existing declarations.

- `aiContentMetadata` validates inherited declarations, dispatches carriers,
  reads the completed bytes back, and returns the label extracted from the completed file.
- `imageMetadata` builds random-access copy plans for PNG, JPEG, WebP and GIF containers. It changes
  metadata without decoding pixel payloads; `xmpMetadata` owns the TC260 namespace and preserves
  unrelated XMP. Legacy PNG and EXIF AIGC declarations can be inherited.
- `shared/utils/aiContentText` owns Markdown front matter and HTML head metadata, including the
  iOS `text/x-markdown` type and heads closed implicitly by their first body element. The Markdown
  reading projection hides valid AIGC metadata and its `Cherry Studio` author; exact reads, copying
  and edits use stored text. Other authors and unrelated front matter remain visible.
- `office.processOfficeMetadata` owns OOXML custom and core properties in the existing native
  compute pool.

Actual AI document generation sets the file-property author to `Cherry Studio` before
publication, including Office script outputs; an AI edit keeps an author already present and adds
`Cherry Studio` only when none exists. The shared `GENERATED_FILE_AUTHOR` identity
is separate from the AIGC service name `CherryStudio`. DOCX/XLSX/PPTX use the core `dc:creator`
property, Markdown uses front-matter `author`, and HTML uses a head `meta name="author"` property.
Imported files and inherited declarations do not receive this author override. Invalid Markdown
front matter fails the AI write with a correction the model can apply. TXT, JSON, CSV and other
raw formats keep their original content; no author line or sidecar is added. Import reads a source
declaration only when image normalization re-encodes the file; other imports copy their bytes.

Metadata handling completes before publishing the managed file and committing its final size.
Draft content and metadata are prepared before replacing existing bytes. New AI edits clear
superseded declarations and write a fresh application-service label. Known AI outputs without a
usable upstream declaration receive the same automatic label: `CherryStudio` is the application
service name, with a new content UUID and matching initial propagation fields. Valid original
model-image declarations retain their independently supplied fields. Mechanical transformations
restore labels captured from their source.
Unchanged copies retain their bytes. Local file/artifact IDs stay separate from upstream production
IDs and the separate application-service content UUIDs. Ordinary files and unlabeled mechanical
conversions are not classified as AI by default. Unsupported raw/code formats add no private flags,
sidecars or delivery restrictions.

See [AI Content Metadata](../../../../docs/references/ai-content-labeling-design.md) for identity policy,
format coverage, upstream declarations, and pending native acceptance.
