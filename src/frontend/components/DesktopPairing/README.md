# Desktop pairing

The desktop connection and first-use routes supply the permission snapshot, invitation
handlers, active state and accepted pairing events. `DesktopScanner` attaches the QR reader
only after permission, disables input on blur or submission, and maps recoverable errors to
the caller's actions. `PairingSteps` turns confirmed events into localized progress.
CherryUI `Verification` owns the preview frame, code and status layout. Session lifetime,
clipboard reads, approval and navigation stay with the routes.
