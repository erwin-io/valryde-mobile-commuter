# Valryde Commuter Mobile

The consumer-facing Valryde mobile application repository, owned by Agent C for MVP checklist IDs 22–37.

## Current state

- **Map (23):** MapLibre with a configurable style, opt-in current location, recenter, map-loading/error and offline states.
- **Routes (24–28):** route search and paginated list from the Agent A public API; a route sheet over the map with direction choice and the official route line.
- **Account (22):** commuter registration, email verification, sign-in, profile, change email/password, sign-out and password reset against the Agent A auth API. The refresh token is kept in the iOS Keychain / Android Keystore on native builds and in memory only in the browser.
- **Favorites (36):** save routes from the route sheet (star) and reopen them from the Favorites tab. Favorites are stored on this device only and are not synced to your account.
- **Live tracking (#29-36):** route-scoped REST and adaptive WebSocket updates, current vehicle count, public plate/color where provided, heading, and timestamps. Stale/out-of-scope entries are removed; no guessed GPS data.
- **Destination search (#37):** native Ionic direct-trip flow consumes the existing provider-neutral Fastify contracts; hosted place-search provider remains disabled pending the cost-efficient architecture decision.

By default, `npm start` (or `ionic serve`) proxies `/api` to the hosted VALRYDE API at `https://valryde-api.vercel.app`. No local API process or CORS change is needed.

## Developer setup

Requires Node 22 and npm 10 (`packageManager` is pinned in `package.json`). The repository includes `ionic.config.json` for the Ionic Angular standalone project with Capacitor integration.

```bash
npm ci
npm start            # http://localhost:4200
# Or, with the Ionic CLI installed: ionic serve (http://localhost:8100)
npm run lint
npm run typecheck
npm test
npm run build        # dist/valryde-mobile-commuter/browser (Capacitor webDir)
```

Map style, default center, zoom, API endpoint and feature flags live in the separate `src/environments/environment.ts` (development) and `src/environments/environment.prod.ts` (production). Angular selects the latter via `fileReplacements` on production builds. Do not place secrets in either environment.

## Android development

The Capacitor Android project is tracked in `android/`. Build the web bundle before every native sync:

```powershell
npm run build
npx cap sync android
Set-Location android
.\gradlew.bat assembleDebug
```

Capacitor 8 requires Node 22+, Android Studio 2025.2.1 or newer, and an Android SDK platform at API 24 or newer. The generated project currently compiles and targets API 36 and requires Android 7.0 (API 24). See [`docs/testing/ANDROID_BUILD_READINESS.md`](./docs/testing/ANDROID_BUILD_READINESS.md) for the verified toolchain, permissions, reproducibility steps, and remaining owner gates.

`com.valryde.commuter` remains a provisional application ID until the owner confirms the store identity. The browser development URL remains relative through the proxy. Optimized native builds use the configured hosted endpoints below; emulator and physical-device acceptance remain separate. Never put credentials in the Android project.

## Approved baseline

- Ionic Framework, Angular, Capacitor, and TypeScript
- MapLibre with configurable map styles; OpenFreeMap is the approved MVP reference
- Transit-first, native Ionic interaction patterns inspired by Sakay.ph
- Vercel-hosted native WebSocket delivery plus authorized REST reconciliation
- Backend-normalized place search and direct transit discovery
- Installed GPS tracker data as the vehicle-location authority

## Repository guidance

- Start with [`AGENTS.md`](./AGENTS.md).
- Read the [Agent C handoff](./handoffs/AGENT_C_COMMUTER_MOBILE_HANDOFF.md).
- Follow the synchronized [status reporting policy](./docs/00_SHARED_AGENT_STATUS_REPORTING_POLICY.md).
- Maintain the single canonical [Agent C status](./docs/agent-status/AGENT_C_STATUS.md).
- Keep architecture, UI/UX, integration, and test documentation in their corresponding folders under `docs/`.

The canonical backend (`valryde-api`) and infrastructure (`valryde-infra`) repositories are read-only references for Agent C. Do not invent or locally duplicate unapproved shared API, DTO, realtime, or geospatial contracts.

### Build-time environments and connectivity

Production builds use the hosted VALRYDE API and the separate trusted
WebSocket gateway; development builds (including `npm start`) use relative
`/api` via the Angular dev-server proxy, which targets the hosted API by default. WebSocket stays off in development by
default, with REST fallback. The environment depends on the Angular build
configuration, not whether Capacitor is detected at runtime.

For explicit local full-stack debugging, start the existing VALRYDE API on
port 3000 and override the dev-server upstream in the same shell:

```powershell
$env:VALRYDE_API_URL = "http://127.0.0.1:3000"
npm start
# After stopping the server, restore the hosted default:
Remove-Item Env:VALRYDE_API_URL -ErrorAction SilentlyContinue
```

Use `npm run build -- --configuration development` for a local development
bundle; use `npm run build -- --configuration production` (the default)
before `npx cap sync android` for the native hosted build. A standalone
development bundle needs its same-origin proxy; do not sync it as a native
APK expecting hosted connectivity. A production bundle is not a deployable
mobile website and its browser origin is not allowlisted. Do not broaden
CORS to make a production browser bundle work.

The API CORS and gateway WebSocket Origin
allowlists must include the actual native WebView origins: https://localhost
(Android with the HTTPS scheme) and capacitor://localhost (default iOS).
The only trusted cross-origin socket is the configured Vercel gateway; scoped
REST remains authoritative and polling remains available if the socket fails.
