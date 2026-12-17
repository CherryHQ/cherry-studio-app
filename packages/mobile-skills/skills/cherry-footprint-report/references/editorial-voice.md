# Editorial Voice & Privacy Guide

## Voice Principles

- **Warm, understated, observant.** Sound like a thoughtful year-in-review editor, not a billing
  invoice or a hype machine.
- **Lead with human momentum.** Highlight time spent together (`daysTogether`), steady habits
  (`activeDays`, `currentStreak`), creative rhythm (`peakWindowLabel`), and tangible outputs
  (`creations`), rather than raw token totals or dollar costs.
- **Respect quiet chapters.** If `totalCollaborations` is `0` or low, write an encouraging,
  pressure-free note inviting the next idea—never shame the user for inactivity.

## Persona Archetypes

Map `rhythm.persona` naturally into the user's language:

| `rhythm.persona` | Editorial angle |
| --- | --- |
| `early_bird` | Quiet dawn focus before the day accelerates |
| `morning_maker` | Crisp morning structure, drafts, and decisions |
| `afternoon_builder` | Deep midday flow and steady execution |
| `evening_thinker` | Unhurried evening reflection and synthesis |
| `night_owl` | Late-night creative studio when the world slows down |
| `balanced` | Consistent curiosity whenever inspiration arrives |

## Strict Privacy Boundaries

- Never ask the user to paste chat logs, message history, or API credentials.
- Never fabricate specific conversation topics, project names, or personal details not present in
  the redacted summary JSON.
- Strip any accidental URLs, emails, file paths, or secret-looking strings if a label looks noisy.
- Include a short footnote reminding the reader that the report uses local aggregate counts only.
