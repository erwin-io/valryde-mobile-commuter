# Agent C Acceptance Matrix

The final integrated independent-scope disposition and current evidence are recorded in [`INDEPENDENT_UI_CLOSURE.md`](./INDEPENDENT_UI_CLOSURE.md).

## UX contract and rework

| ID | Scenario | Evidence target | Current gate |
|---|---|---|---|
| C-01 | Launch, decide location permission, load map, open route discovery | Unit/component plus phone screenshot | Independent |
| C-02 | Search active route, select direction, draw/focus official geometry | Agent A integration plus map component test | Verified Agent A API available |
| C-03 | Select stop and inspect routes | Contract/E2E | Formal stop registry/API absent; proposed only |
| C-04 | Choose destination and inspect direct route suggestions | Contract/E2E | Existing authenticated place search and public coordinate-based direct discovery; preserve auth |
| C-05 | Choose direction and inspect available live jeepney | Snapshot/realtime integration | Existing scoped REST/native WebSocket; preserve authorization and freshness |
| C-06 | Lose network, show offline/stale state, recover and reconcile | Unit/E2E with network emulation | Shell independent; tracking reconciliation gated |

## Checklist coverage

| Checklist | Minimum acceptance |
|---:|---|
| 22 | COMMUTER register/verify/login/refresh/logout/recovery/profile happy and error paths; revoked session denied |
| 23 | Map loads or explains failure; current location opt-in, denial fallback, recenter, responsive controls |
| 24–25 | Typed search/list uses pagination; loading/empty/error/offline/retry; no invented routes |
| 26–28 | Route detail and explicit direction; validated official geometry/color; fit-to-route and back behavior |
| 29–35 | Server-filtered public-safe vehicles only; preserve bounded interpolation and estimate labels, stale/off-route removal, details privacy and reconciliation after gaps |
| 36 | Server-approved count semantics; local favorite route/direction persistence and storage-failure handling |
| 37 | From/To and swap; normalized place candidates and direct routes; guest coordinate-only planning, no-direct-route state; no multi-transfer implication |
| 74 | Nearby, city and viewport exploration; active route identities, real official boundaries, result pagination; no implication that vehicles are online |
| 75 | Place details and explicit pin confirmation; cancel retains previous value; coordinate fallback; authenticated geocoding |
| 76 | Device-local Home/Work/saved places, recent search, clear-history and failure handling |

## Mandatory clean-rework release gates (owner-approved 2026-12-25)

- Keep only `main` in all VALRYDE remote repositories. Develop in isolated cloud checkouts; do not force-push or touch the owner's PC.
- Trace each affected screen, route, service, DTO and API consumer before removing obsolete code. Replace superseded feature implementations; retain unrelated verified behavior and intentional security gates.
- Record exact base and candidate commits/tree hashes, added/removed/modified files, dependency/lockfile changes and before/after bundle metrics. Review the complete diff independently and resolve every substantive finding before acceptance.
- Check cross-repository contracts against API, Admin, Driver/Operator, bridge, gateway and infrastructure: additive spatial APIs must not alter existing route, direction, tracking, or auth contracts. No duplicate API paths for an identical purpose; remove unused client paths after confirming references. No production data or schema changes without explicit approval.
- Review actual cloud browser flows at 320/390/430 px with isolated documented fixtures, not fabricated production data. Keep native physical pilot acceptance as #72; do not call it completed on the basis of a browser build alone.
- The #22 real email/OAuth activation is independent of UI changes. Deferred ETA, multi-transfer, payment, detours and theme work are outside this rework.

## Automated quality gates

- `npm run lint`
- `npm run typecheck`
- `npm test`
- `npm run build`
- Android sync/build once the Android platform is added and the local SDK is available
- `git diff --check`

## Visual and manual gates

- Required screenshots are listed in `docs/ui-ux/VISUAL_ACCEPTANCE.md`.
- Verify Ionic back behavior, safe areas, 200% text, keyboard focus, screen-reader labels, contrast, and reduced motion.
- Record browser/device, viewport, OS, backend revision, map style, and network condition with evidence.
- Mark untested physical-device, OAuth, Pusher, and provider behavior as owner/operator pending.
