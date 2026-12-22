# AUTGRIT PRO — HUMAN OS Phase 1: Secure AI Gateway

Status: implementation plan for `feature/human-os-secure-chat-v1`
Base: `audit/fix-autgrit-human-os`
Scope: secure the existing HUMAN OS chat path without redesigning the product or changing established modules.

## Goals
1. Keep the Gemini API key exclusively on the server.
2. Never trust a client-supplied sender, role, operator flag, or socket ID.
3. Never broadcast private user prompts or AI replies to other connected clients.
4. Apply bounded message size, per-session rate limits, and AI concurrency limits.
5. Clearly distinguish a temporary guest session from a verified AUTGRIT account.
6. Keep offline/static-host behavior honest: show that chat is unavailable instead of fabricating an AI response.
7. Preserve the existing ChatWidget visual design and the current application modules.

## Important security boundary
A server-issued guest session is not account authentication, identity verification, or operator authorization. It only establishes a short-lived, server-recognized connection for the demo chat. Privileged actions must remain unavailable until a real identity provider, role model, and authorization policy are implemented.

## Implementation sequence

### 1. Session gateway
- Add a same-origin `POST /api/session` endpoint.
- Issue cryptographically random, short-lived guest tokens.
- Store only token hashes in memory; expire and prune sessions.
- Rate-limit session issuance and reject untrusted browser origins.
- Do not accept a user ID, role, or privilege from the request body.

### 2. Socket.IO authorization and privacy
- Require a valid, unexpired guest token during the Socket.IO handshake.
- Derive sender identity and session metadata on the server.
- Accept only a bounded text payload.
- Emit user and AI messages to the originating socket only; never use `io.emit` for private chat content.
- Apply per-session cooldowns and one in-flight AI request per session.
- Do not add privileged operator commands in this phase.

### 3. ChatWidget integration
- Request a guest session from the same-origin API before connecting.
- Pass the token in Socket.IO auth metadata.
- Remove the local fake-AI fallback; show a clear unavailable/error message when the server is unreachable.
- Preserve the current chat layout and message presentation.

### 4. Automated verification
- Session issuance returns a token but never exposes secrets or roles.
- Missing, expired, and invalid socket tokens are rejected.
- Client-supplied sender/role fields cannot grant privileges.
- Chat messages and AI responses are private to the originating socket.
- Oversized messages and rapid repeated messages are rejected.
- Existing API, demo-safety, module-contract, TypeScript, and production-build checks continue to pass.

## Explicitly out of scope
- Real account registration, password storage, email verification, OAuth, or MFA.
- Operator/admin privileges and privileged actions.
- Persistent conversation history or production database writes.
- Payments, wallet transactions, KYC decisions, ride dispatch, or live provider discovery.
- Merging into `main`.

## Release gate
Do not describe HUMAN OS as authenticated production chat until a real identity provider and durable session/revocation strategy are connected, security tests pass, and deployment secrets/origins are configured. Do not merge this branch into `main` without review and explicit approval.