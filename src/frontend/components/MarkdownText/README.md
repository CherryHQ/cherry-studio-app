# Markdown

Application adapter over CherryUI `MarkdownText` for chat content and non-chat previews. It owns
the global typography preference and opening external links. The transcript, expanded answers and
subagent details share the inline image preview action for chat Markdown containing data images. During share
selection, the transcript leaves image taps to the selection row. CherryUI owns renderer selection,
theme tokens, syntax highlighting, GitHub flavor, LaTeX, and typography styles.

Message citations use an internal `cite:` link prefix. CherryUI recognizes that prefix for its
quiet gray superscript treatment, while this adapter decodes it back to the original HTTP URL
before opening it. Ordinary body links keep the standard link treatment.

Complete top-level Mermaid fences become a [Mermaid diagram block](../MermaidDiagram/README.md)
through CherryUI's `blockRenderers.mermaid` entry. This is the only entry registered by the app. Fences inside quotes, lists, or longer code examples and
fences still streaming stay ordinary code blocks, as does any diagram that cannot be rendered.

## Code blocks

Syntax highlighting is native (tree-sitter, compiled into the binary) and math is rendered by
RaTeX, both enabled by default in react-native-enriched-markdown. Neither is reachable from JS
alone: highlighting draws every token type without a color in the plain code color, so the
palettes in CherryUI are what makes it visible. Only the grammars compiled
into the build highlight at all — the curated default set covers 14 languages, and `cpp`, `swift`,
`php`, `ruby`, and `c-sharp` are opt-in through the library's Expo config plugin. A language that
is not compiled in renders as plain code rather than failing.
