# Team Chat

The route imports only `TeamChatScreen` from this public boundary. It composes the existing
unified header, workspace, interaction controls and composer around `Backend.teamAgent`. The
Agent pill opens read-only details, the wide-rail Agent switcher opens `UnifiedAgentPicker`, and the new-chat
action opens a draft for the current Agent. Selecting
an Agent never creates an empty server session; the first submission creates the session and sends
the initial message. The app-shell `conversation/team` boundary supplies the catalog, focused
foreground observation and resource hooks, and message projection shared by the sidebar and this
page; the backend owns submission settlement.

The composer retains text until confirmed admission, keeps drafts in Team memory and offers an
explicit duplicate warning for uncertain sends. The composer explains when a channel is read-only,
an Agent is unavailable to send, or a response must be given elsewhere. The detail sheet and draft
screen show the Team memory notice. No Team ID is passed to the local Agent
editor, local chat persistence, attachment tools or desktop recovery journal.

See [Team Agent](../../../../../docs/references/team-agent.md).
