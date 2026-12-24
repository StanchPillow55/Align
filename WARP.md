# Align – Goal-Aware Daily Planning Agent

## Mission
Build a Next.js/TS MVP that ingests existing Google Calendar events and pasted text commitments, runs them through NVIDIA Nemotron with user constraints, and outputs ranked, tradeoff-aware schedule options.

## Stack
- **Framework:** Next.js (App Router) + TypeScript
- **AI:** NVIDIA NIM API (`/v1/chat/completions`) with Nemotron for extraction, ranking, and explanation
- **Calendar:** Google Calendar API (read/write) via Google Identity Services (in-browser JS auth)
- **Auth:** Google Identity Services – browser-only token acquisition, no server-side OAuth flow
- **Database:** None
- **Embeddings:** None
- **Third-party OAuth (Slack/Discord/Email):** None – pasted text inputs only
- **Strictly no** databases, embeddings, or complex backend OAuth

## Key APIs
### NVIDIA NIM
- Endpoint pattern: `https://integrate.api.nvidia.com/v1/chat/completions`
- Standard OpenAI-compatible chat completions interface
- Auth: Bearer token via `NIM_API_KEY` env var

### Google Calendar
- JS quickstart designed for browser apps
- Scopes: `https://www.googleapis.com/auth/calendar.readonly`, `https://www.googleapis.com/auth/calendar.events`
- Event creation: `POST https://www.googleapis.com/calendar/v3/calendars/{calendarId}/events`
- Event list: `GET https://www.googleapis.com/calendar/v3/calendars/{calendarId}/events`
- Auth: Google Identity Services in-browser token (no server secret needed for Calendar access)

## Project Structure
See "Architecture" in README.md.

## Environment Variables
| Variable | Purpose |
|---|---|
| `NIM_API_KEY` | NVIDIA NIM API key |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Google OAuth client ID (public, used in browser) |

## Dev Commands
```bash
npm install
npm run dev       # Start dev server on localhost:3000
npm run build     # Production build
npm run lint      # Lint
npm test          # Tests
```

## Core Logic
Four API routes. The three that call NIM send a JSON schema and check the reply against it:
- `/api/extract` – Extract structured commitments from pasted text via NIM
- `/api/plan` – Generate 2–3 ranked schedule options with tradeoff explanations via NIM
- `/api/explain` – Explain a plan's tradeoffs and risks via NIM
- `/api/apply-plan` – Write the chosen plan back to Google Calendar

## Failsafes
- Fully integrated fixture data (`sampleCalendarEvents`, `sampleCommitments`, etc.) in `lib/fixtures.ts`, ready to hot-swap if live APIs fail
- Debug prompts for JSON parsing issues and Google Auth routing errors
- A NIM reply that does not match its schema is an error

## Architecture Notes
- **No backend auth flow.** Google tokens are acquired entirely in the browser via Google Identity Services and passed to API routes as needed.
- **Pasted text only for email/Slack/Discord.** No OAuth integrations for messaging platforms. Users copy-paste candidate commitments.
- **Stateless.** No database. All state lives in React component state for the duration of a session.
- **NIM handles all LLM work:** commitment extraction from pasted text, schedule generation/ranking, and tradeoff explanation.
