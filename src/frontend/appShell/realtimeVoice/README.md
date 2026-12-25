# Realtime Voice Overlay

App-wide single-instance Realtime Voice call stage and floating minimized pill mounted inside the `(drawer)` shell content column.

- **Ownership:** Observes `Backend.voice.realtime` call state and audio RMS levels via `useRealtimeCall` (`useSyncExternalStore`) and renders CherryUI `RealtimeVoice.CallOverlay` (full-screen perimeter breathing edge glow, centered Agent avatar, rolling two-turn fade captions, and labeled call controls) or `RealtimeVoice.FloatingPill` when minimized.
- **Placement & Navigation:** Mounted once alongside `SpeechPlaybackOverlay` inside `src/app/(drawer)/_layout.tsx` so active calls persist across tabs and settings routes. Expanding the minimized pill or inspecting delegated Agent work reuses `conversationHref` / `useConversationTarget`, dismissing Settings rather than stacking duplicate chat routes.
- **Delegated Work & Persistence:** Auto-minimizes when delegated background Agent work enters `awaiting-approval` or `awaiting-input` so the user can approve or answer in the conversation timeline, and reports transcript persistence failures once per call.
