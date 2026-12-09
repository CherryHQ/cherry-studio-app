# Git Workflow

This guide defines commit, stacked-review, pull request, and case-only rename procedures.

## Commits

Write small, focused Conventional Commits:

```text
<type>(<specific-kebab-case-scope>): <description>
```

Use a module scope such as `data-api`, `chat-input`, `testing`, or `window-manager`. Generic scopes
such as `main` are not valid. Older unscoped commits are not precedents.

## Stacked Pull Requests

PR layering is the user's decision. Default to a single branch and PR for one coherent task. Use
the project [gh-stack skill](../../.agents/skills/gh-stack/SKILL.md) and create layers only when the
user explicitly requests a stack or layered PRs. Task size, dependent concerns, and reusable
component work do not imply that request.

Once the user opts in, plan the layers before implementation, put foundations at the bottom, and
keep Conventional Commit messages in every layer. Use one stack for one coherent story. Put
unrelated features, bug fixes, or refactors in separate Conductor workspaces; the user chooses their
PR structure independently. A linear stack is not a container for parallel independent work.

Within a user-requested stack, when a feature needs a new reusable CherryUI component, place the
component package change in its own bottom PR and the feature integration in the PR above it.
Otherwise, keep both changes in the same PR. See [UI Development](./ui-development.md).

## Pull Request Lifecycle

1. Run targeted local tests (`pnpm test:changed` or explicit test paths) plus the change-aware
   static gate (`pnpm check:changed`) in [Testing And CI](./testing-and-ci.md).
2. Create a normal PR as ready for review (non-draft) once implementation and local gates are
   complete so remote PR CI runs immediately. Create a draft PR only when the change is still in
   progress, expects follow-up commits before review, or the user explicitly asks for a draft. If
   an automated agent cannot run required local checks or its platform only allows creating
   drafts, record the skipped checks as `inconclusive` with the blocker and note that a
   maintainer needs to mark the PR ready for review. For a user-requested stack, submit all layers
   with `gh stack submit --auto` (add `--open` only when the whole stack is ready for review;
   otherwise mark individual layers ready as they finish, noting that PR CI only runs on non-draft
   layers targeting `main`).
3. After successful PR or stack creation, close device sessions, stop this workspace's Metro, and
   delete its temporary device using [Parallel Device Testing](./parallel-device-testing.md#cleanup).
4. If a PR started as a draft and changed after its local gates, rerun targeted tests and
   `pnpm check:changed` on the final head before marking it ready for review.
5. Treat remote PR CI (incremental static checks with `--no-tests`) plus nightly and release full
   runs as the remote gate in [Testing And CI](./testing-and-ci.md).

For a stack, release resources once after all layers have been submitted, not after each layer.

## Case-Only Renames

Git on macOS may ignore a rename that changes only letter case. Use an intermediate name:

```bash
git mv Foo.tsx _tmp_foo.tsx
git mv _tmp_foo.tsx foo.tsx
```
