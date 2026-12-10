# AUTGRIT PRO — HUMAN OS

AUTGRIT PRO is one product and one repository. **HUMAN OS is the intelligent operating core of AUTGRIT PRO**, not a separate company or independent application.

The repository currently contains a React 19 + TypeScript + Vite frontend and an Express + Socket.IO backend. Gemini is accessed server-side through the Google GenAI SDK.

## Product structure

The existing codebase is organized as a single application with feature modules:

- **Core experience:** application shell, navigation, command palette, notifications, topology and terminal views.
- **HUMAN OS / AI:** Gemini-backed chat and translation endpoints, with server-side API key handling.
- **Mobility and delivery:** ride-hailing, sober-driver flow and Delivery module.
- **Marketplace and services:** marketplace, physical/digital service entry points.
- **Payments:** payment UI and wallet presentation; real wallet and payment execution are not yet integrated.
- **Trust and compliance:** provider/receiver compliance UI; production identity verification and secure record storage are not yet integrated.
- **Specialized mobility:** aviation and marine modules.
- **Localization:** English defaults, built-in Portuguese and Italian dictionaries, and optional Gemini translation for other supported languages.

These modules remain part of the same AUTGRIT PRO application. Do not split HUMAN OS into a separate repository.

## Development

Requirements: Node.js 22 and npm.

```bash
npm ci
cp .env.example .env
npm run dev
```

Set `GEMINI_API_KEY` in the local `.env` file or hosting provider's secret manager. Never commit real credentials.

For production build:

```bash
npm run lint
npm run build
npm start
```

## Environment variables

- `GEMINI_API_KEY`: server-side Gemini API key.
- `ALLOWED_ORIGINS`: comma-separated exact browser origins allowed by the API and Socket.IO.
- `PORT`: optional server port (default 3000).
- `APP_URL`: optional public application URL.
- `GEMINI_CHAT_MODEL`: optional chat model override; default is `gemini-3-flash-preview`.
- `GEMINI_TRANSLATION_MODEL`: optional translation model override; default is `gemini-3.5-flash`.

Verify model availability, API access and quota with the deployed key before changing model IDs.

## Demo and production boundaries

This repository is an active prototype, not a production-ready marketplace or payment platform.

- Nearby provider markers, network indicators and system telemetry shown in the interface are demo/simulated data. They are not live service providers or verified infrastructure.
- GPS is requested only when the user invokes a location-dependent module. The prototype keeps coordinates and simulated provider markers in client memory; it does not persist them in the JSON demo store.
- The wallet is disconnected by default. No real balance is read and payment execution is intentionally blocked.
- Chat is a demo channel and is not authenticated. Do not send sensitive or personal information through it.
- Public database responses are restricted to non-sensitive demo status fields. Identity/compliance records and precise location are not returned by the public endpoint.
- JSON-file persistence is for local development only. Database writes are disabled in production until real authentication, per-user authorization, audit logging and managed storage are implemented.
- CORS allowlisting and rate limits are defense-in-depth; they are not user authentication.
- Do not use the prototype for real financial transactions, identity verification, emergency response, aviation dispatch or marine dispatch.

## CI

GitHub Actions runs `npm ci`, `npm run lint` and `npm run build` on pushes to `main` and `audit/fix-autgrit-human-os`, and on pull requests targeting `main`.

## Change policy

1. Preserve existing modules and product decisions unless a change is necessary to fix a verified defect or safety/security issue.
2. Develop and validate changes on a feature/audit branch.
3. Keep `main` unchanged until review and explicit approval to merge.
4. Never label simulated data or unavailable integrations as live or operational.
