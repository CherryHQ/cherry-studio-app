# Runtime plugins

This service prepares downloadable Linux environments for [#2786](https://github.com/CherryHQ/cherry-studio-app/issues/2786).
It contains no engine, release catalog, kernel, root filesystem, language runtime or project dependencies.
The [device binding](../../../../modules/workspace-runner/index.ts) is optional. Until a supported
client supplies that module and trusted release pins, device creation returns `null`.

## From selection to offline launch

1. A channel supplies immutable catalog pins, including the digest and exact byte count. Opening
   the catalog may explicitly fetch metadata. The region service orders GitCode and GitHub
   release attachments. Both attempts verify the same bytes. A previously saved catalog remains
   usable offline while its pin is trusted by the current build.
2. A project records the catalog digest and exact tool builds. The catalog fixes the Linux build
   each tool needs, including guest architecture, system library and kernel ABI. An installation
   preview resolves conflicts and counts shared files once. Unspecified expansion size stays unknown.
3. Only an explicit install or repair acquires missing objects. Successful objects survive cancellation
   and process death. An interrupted object starts over. The engine prepares a separate system image,
   closes its writers and boots it offline to run every declared check. Only then does the installer
   record the image hash and move the candidate into the installed directory.
4. Opening uses the same pinned selection and rechecks local bytes. An engine fingerprint change
   requires a fresh probe. Missing or damaged content requires explicit repair. A failed upgrade
   leaves other build keys intact. A project must retain its former selection until it accepts a
   successfully installed replacement.

The catalog describes trusted runtime distributions. For a new online package install, the backend
orders its built-in npm or pip endpoints by the current network region and probes a fixed public
package with a credential-free HEAD request. A failed probe can switch endpoints before launching
the installer. Once started, the job is never automatically replayed. Neither the UI nor Agent
chooses an endpoint. Existing offline projects do not probe package sources. Project dependencies never supply host
code or mirror pins. Network authorization, package scripts, project layers and publishing file
versions belong to the workspace operation.

## Native obligations

The signed module owns channel eligibility, a private persistent root excluded from device backup,
and a fingerprint covering the app, OS and engine. iOS uses the system JavaScriptCore engine. Android uses
V8 in every distribution. The module must return no configuration on an unverified platform.
Reading configuration must leave engines unloaded.

The service hashes profile and active storage identifiers into a scope. Under that scope, use
`objects/<sha256>` for immutable downloads, `installations/<key>.part/system.img` for preparation
and the read-only offline probe, and `installations/<key>/system.img` for the published image.
The native boundary must resolve the keys under its own root, reject links and escaping paths,
and verify opened object handles. Only trusted host code can hold the file bridge. Keep the guest
isolated from app paths and place all mutable project writes outside the installation.

Each native call takes a fresh attempt ID. Cancellation must interrupt pending and running work on
an independent path. Resolve or reject only once handles, workers and timers are released. A caller
can then reclaim the candidate safely.

## Release boundary

Unit suites exercise the resolver, actual transfer orchestration, lifecycle and optional binding
with simulated storage, native calls and transport. Shipping still requires channel approval,
licensed release artifacts, native implementations, physical-device resource and interruption
evidence, and workspace and Agent integration. Previous standalone experiments with preloaded
assets cannot establish those properties.
