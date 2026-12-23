# Tracking Integration Gates

**Current state:** BLOCKED on approved Agent B public consumer contracts. Internal tracking-bridge tables and provider identifiers are not client APIs.

## Required contract evidence

- Public REST snapshot endpoint scoped to selected route direction.
- Public-safe vehicle DTO allowlist and exact enum/nullability rules.
- Server-authoritative availability filtering and count semantics.
- Native WebSocket upgrade/authentication, subscription scope, versioned messages, and authorization/expiry failure behavior.
- Revision/ordering/deduplication semantics and delete/unavailable behavior.
- REST reconciliation rules for cold start, reconnect, app resume, focus, and event gaps.
- Error/rate-limit behavior and contract fixtures.
- Tech Lead acceptance plus merged canonical SHA.

## Client state machine

`IDLE → SNAPSHOT_LOADING → RECONCILING → LIVE`; connectivity/event failure moves to `RECONNECTING`, not directly to `LIVE`. Snapshot failure yields `UNAVAILABLE`. A vehicle that becomes stale or ineligible is removed from available results according to the server contract.

## Privacy gate

DTO/event fixtures must prove that driver identity, phone, operator-private data, Traccar credentials, raw provider identifiers, and private GPS history are absent. Client logging must redact tokens, channel auth material, and location payloads.

## Verification required

- Contract parsing tests for every event/snapshot variant.
- Out-of-order, duplicate, missed-event, reconnect, and resume tests.
- Fresh/moving, fresh/stopped, stale, unavailable, and removal visual tests.
- REST/native WebSocket integration test using an authorized test environment.
- Evidence that no client connects to Traccar and no compliance is computed locally.

Until every gate is met, the app may contain typed interfaces and non-navigable adapters only. It must not display mock vehicles as real or claim live GPS integration.


## Client realtime direction (planned, not deployed)

Use the standard browser/WebView WebSocket API over WSS to a VALRYDE endpoint on Vercel Functions with Fluid compute. No Pusher client SDK is needed for this direction. Verify the actual VALRYDE function entry point and upgrade behavior before wiring clients. Endpoint names and authentication/message formats are not frozen by this document.

- Authorized scope: authenticated commuter, limited to eligible vehicles in the selected route direction; no raw tracker IDs or private identities.
- Each connection stays on one function instance and can close at its duration limit. Do not assume in-memory broadcast reaches other instances. Verify shared server-side fan-out or authorized convergence across instances before acceptance.
- REST remains authoritative for initial/repair snapshots. After reconnect, resume, scope change or a revision gap, fetch a freshly authorized snapshot, atomically replace scope, then apply only valid newer messages. Back off with jitter while disconnected. Never present stale data as live.
- Traccar’s provider WebSocket remains private to the standalone Tracking Bridge. Clients do not connect to Traccar, the Bridge, or PostgreSQL. Only committed application state may feed delivery.
- Acceptance: role/scope denial, expiry/revocation, duplicate and out-of-order messages, lost delivery, reconnect/snapshot convergence and multi-instance behavior in preview. No performance or deployment result is implied.

[Vercel WebSockets documentation](https://vercel.com/docs/functions/websockets)

### Preview wiring

The mobile socket is disabled by default in development. Production builds select environment.prod.ts with the approved hosted WSS endpoint and exact trusted origin. Set the build-time `trackingPreviewWsEndpoint` to the exact HTTPS API origin's WSS equivalent and its `/api/ws` path. For a separate preview gateway also set `trackingPreviewWsTrustedOrigin` to that one exact WSS origin (no path, query, fragment, wildcard, or credentials). The separate gateway must be the approved VALRYDE realtime deployment. Do not derive trust from user input. Use the scoped REST snapshots as the authority and retain the 15-second poll if WebSocket is disabled or unavailable. Preview integration is not production acceptance.
