# PC Agent Controller Migration

The prototype Controller, private resource loaders and `agent-version` gate were removed
when remote chat and the sidebar switched to [conversation sources](./README.md#desktop-conversations).

Use [Remote Access](../remote-access/README.md#ownership) for the current call graph,
[interaction forms](../remote-access/README.md#interaction-forms-questions-and-workspace-selection)
for approvals and questions, and [file transfer](../remote-access/file-transfer.md) for attachment
uploads and downloads. The desktop owns its workspaces and execution. Local execution stays
on `Backend.agent`.

Pending commands and their exact parameters belong to the backend journal. Source-level start
operations remain discoverable after route exit, including original input and a partially created
session. Reconnection recovers receipts. Navigation never resubmits an uncertain command.
