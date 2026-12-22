# Valryde Commuter Mobile

The consumer-facing Valryde mobile application repository, owned by Agent C for MVP checklist IDs 22–37.

## Current state

- **Map (23):** MapLibre with a configurable style, opt-in current location, recenter, map-loading/error and offline states.
- **Routes (24–28):** route search and paginated list from the Agent A public API; a route sheet over the map with direction choice and the official route line.
- **Account (22):** commuter registration, email verification, sign-in, profile, change email/password, sign-out and password reset against the Agent A auth API. The refresh token is kept in the iOS Keychain / Android Keystore on native builds and in memory only in the browser.
- **Favorites (36):** save routes from the route sheet (star) and reopen them from the Favorites tab. Favorites are stored on this device only and are not synced to your account.
- **Gated:** "Plan a trip" (place search and direct discovery, backend gap G6), live jeepneys and available-jeepney counts (Agent B).

To use real data locally, run `valryde-api` on `127.0.0.1:3000`; `npm start` proxies `/api` to it (`proxy.conf.json`).

## Developer setup

Requires Node 22 and npm 10 (`packageManager` is pinned in `package.json`).

```bash
npm ci
npm start            # http://localhost:4200
npm run lint
npm run typecheck
npm test
npm run build        # dist/valryde-mobile-commuter/browser (Capacitor webDir)
```

Map style, default center and zoom live in `src/environments/environment.ts`.

## Android development

The Capacitor Android project is tracked in `android/`. Build the web bundle before every native sync:

```powershell
npm run build
npx cap sync android
Set-Location android
.\gradlew.bat assembleDebug
```

Capacitor 8 requires Node 22+, Android Studio 2025.2.1 or newer, and an Android SDK platform at API 24 or newer. The generated project currently compiles and targets API 36 and requires Android 7.0 (API 24). See [`docs/testing/ANDROID_BUILD_READINESS.md`](./docs/testing/ANDROID_BUILD_READINESS.md) for the verified toolchain, permissions, reproducibility steps, and remaining owner gates.

`com.valryde.commuter` remains a provisional application ID until the owner confirms the store identity. The bundled `/api` browser development URL is not a deployable device endpoint; an approved HTTPS or LAN API origin and backend CORS entry are still required for emulator or physical-device integration. Never put credentials in the Android project.

## Approved baseline

- Ionic Framework, Angular, Capacitor, and TypeScript
- MapLibre with configurable map styles; OpenFreeMap is the approved MVP reference
- Transit-first, native Ionic interaction patterns inspired by Sakay.ph
- Vercel-hosted native WebSocket delivery plus authorized REST reconciliation (planned; contract verification required)
- Backend-normalized place search and direct transit discovery
- Installed GPS tracker data as the vehicle-location authority

## Repository guidance

- Start with [`AGENTS.md`](./AGENTS.md).
- Read the [Agent C handoff](./handoffs/AGENT_C_COMMUTER_MOBILE_HANDOFF.md).
- Follow the synchronized [status reporting policy](./docs/00_SHARED_AGENT_STATUS_REPORTING_POLICY.md).
- Maintain the single canonical [Agent C status](./docs/agent-status/AGENT_C_STATUS.md).
- Keep architecture, UI/UX, integration, and test documentation in their corresponding folders under `docs/`.

The canonical backend (`valryde-api`) and infrastructure (`valryde-infra`) repositories are read-only references for Agent C. Do not invent or locally duplicate unapproved shared API, DTO, realtime, or geospatial contracts.

### Native production connectivity

Optimized Capacitor builds use the hosted VALRYDE API and the separate trusted
WebSocket gateway. Browser builds and local development keep the existing
relative /api configuration. The API CORS and gateway WebSocket Origin
allowlists must include the actual native WebView origins: https://localhost
(Android with the HTTPS scheme) and capacitor://localhost (default iOS).
The only trusted cross-origin socket is the configured Vercel gateway; scoped
REST remains authoritative and polling remains available if the socket fails.
