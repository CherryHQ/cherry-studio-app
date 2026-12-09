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

1. Complete the [applicable local checks](./testing-and-ci.md#before-requesting-review) before
   requesting review. If a required check cannot run, record it as `inconclusive` in the PR with
   the blocker and the verification still needed.
2. Open completed PRs as ready for review by default once their applicable local checks pass.
   Use a draft while work is in progress or when the user explicitly requests one. If a tool limit
   forces you to create an otherwise review-ready PR as a draft, mark it ready with `gh pr ready`
   or another available control. If the transition is blocked, record the blocker and note that a
   maintainer needs to mark the PR ready.
3. After successful PR or stack creation, close device sessions, stop this workspace's Metro, and
   delete its temporary device using [Parallel Device Testing](./parallel-device-testing.md#cleanup).
4. Before marking a draft ready, complete pending local checks. If the draft changed after its
   checks passed, rerun the applicable checks on the latest revision.
5. Follow [Testing And CI](./testing-and-ci.md#pull-request-ci) for remote checks and merge readiness.

For a user-requested stack, use `gh stack submit --auto --open` when all layers are ready for
review. If any layer should stay in draft, use `gh stack submit --auto` and mark ready layers
individually. PR CI runs on qualifying events for ready layers targeting `main`. After retargeting
an already-ready layer to `main`, confirm that a qualifying event, such as pushing a new commit,
starts a fresh run. A base change alone does not trigger PR CI. Release resources once after all
layers have been submitted.

## Case-Only Renames

Git on macOS may ignore a rename that changes only letter case. Use an intermediate name:

```bash
git mv Foo.tsx _tmp_foo.tsx
git mv _tmp_foo.tsx foo.tsx
```
