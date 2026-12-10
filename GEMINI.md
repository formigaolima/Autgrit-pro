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


## Production readiness and data handling

- The JSON file store is a demo persistence mechanism, not a production database.
- Public database reads return only non-sensitive demo status fields; identity/compliance records and precise GPS are not exposed by that endpoint.
- Database writes are disabled when `NODE_ENV=production`. Do not enable public writes until real user authentication, per-user authorization, audit logging, and a managed database are implemented.
- Browser API requests must originate from an exact `ALLOWED_ORIGINS` entry. This is a browser boundary, not a substitute for authentication.
- GPS coordinates and simulated nearby-provider markers are kept in client memory and are not persisted by the demo.
- Wallet balances and payment execution remain disabled until a wallet/payment provider is integrated and independently verified.
- Translation requests are size-limited and validated; Gemini output must preserve the requested dictionary keys.
- Set `GEMINI_CHAT_MODEL` and `GEMINI_TRANSLATION_MODEL` only after verifying the model IDs in Google's current model catalogue and testing with the deployed API key.
