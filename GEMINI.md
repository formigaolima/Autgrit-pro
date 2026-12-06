# Gemini Setup & Configuration

The project uses the Google GenAI SDK from the Express server. The API key must remain server-side.

## Setup

1. Install dependencies:
   ```bash
   npm ci
   ```
2. Set `GEMINI_API_KEY` in the hosting provider's secret store. Never commit a real key.
3. Set `ALLOWED_ORIGINS` to the exact browser origin(s) that host the frontend, separated by commas.
4. Start locally:
   ```bash
   npm run dev
   ```

## Model configuration currently used

- Chat assistant: `gemini-3-flash-preview` (preview model; monitor lifecycle and availability).
- UI translation: `gemini-3.5-flash` (stable model).

Google's model catalogue changes over time. Before changing model IDs, verify the current official catalogue and test the exact model against the project's API key and quota.

## Security notes

- Keep `GEMINI_API_KEY` exclusively on the server.
- Do not expose AI calls directly from browser code.
- CORS origin allowlisting is not user authentication. Before public production launch, protect database writes and AI usage with a real authentication/authorization layer and server-side rate limits shared across clients.
- Configure `ALLOWED_ORIGINS` for the deployed frontend; the example file only includes localhost origins.
