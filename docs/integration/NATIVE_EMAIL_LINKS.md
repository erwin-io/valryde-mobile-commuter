# Native HTTPS email links (no mobile web deployment)

The app's native receiver is disabled by default. No API deployment, association, credentials, or public mobile website is created by this change. Only three callback URLs are recognized on the existing VALRYDE API HTTPS domain:
- https://valryde-api.vercel.app/auth/verify-email#token=...
- https://valryde-api.vercel.app/auth/reset-password#token=...
- https://valryde-api.vercel.app/account/confirm-email-change#token=...

Native email requests select client: COMMUTER_NATIVE only when the Android flag and App plugin are available; legacy clients omit it. API must have COMMUTER_NATIVE_EMAIL_LINKS enabled only after actual association, SMTP, and physical link checks. Native links carry tokens exclusively in the URI fragment, never the HTTP query. Links use authentic base64url one-time API challenges; no secrets in routes, navigation state, persistent storage, or logs. The App plugin listens for warm opens and reads the cold launch URL after attaching the listener. A late cold result cannot override a new warm link. Each accepted link has an expiring memory-only handoff and random internal navigation ID. The API remains responsible for token verification, expiration, consumption and all account mutations.

## Android activation (owner-approved signing identity required)

Before enabling, the existing API host must serve metadata only: HTTPS GET /.well-known/assetlinks.json, HTTP 200, application/json, no authorization, no redirects. No mobile web UI is required. Example shape, replacing the placeholder with the actual authorized APK signing SHA256 (not SHA1):

```json
[{"relation":["delegate_permission/common.handle_all_urls"],"target":{"namespace":"android_app","package_name":"com.valryde.commuter","sha256_cert_fingerprints":["APPROVED_SIGNING_CERTIFICATE_SHA256"]}}]
```

Register the exact installed release/Play App Signing certificate(s); use approved debug association only for an intentional test. Do not associate unspecified debug keys. The API may return the metadata from its existing Fastify/Vercel host without an additional service. Keep existing legacy APP_* URL settings unchanged; the API chooses the native callback URLs only from its fixed allowlist. If Android cannot verify the association or the app is absent, the browser will open the API URL; it may return 404. There is intentionally no hosted mobile fallback, and opening it must not consume a challenge. Explain this limitation to users before enabling.

Once the signing identity and association are confirmed, uncomment the prepared exact data path filter inside the existing MainActivity element of android/app/src/main/AndroidManifest.xml, **not** a wildcard path, custom scheme or HTTP fallback. These are deliberately not active in this commit until the association gate is confirmed:

```xml
<intent-filter android:autoVerify="true">
  <action android:name="android.intent.action.VIEW"/>
  <category android:name="android.intent.category.DEFAULT"/>
  <category android:name="android.intent.category.BROWSABLE"/>
  <data android:scheme="https" android:host="valryde-api.vercel.app" android:path="/auth/verify-email"/>
  <data android:scheme="https" android:host="valryde-api.vercel.app" android:path="/auth/reset-password"/>
  <data android:scheme="https" android:host="valryde-api.vercel.app" android:path="/account/confirm-email-change"/>
</intent-filter>
```

Then set verifiedNativeEmailLinks=true in src/environments/environment.prod.ts; npm run build; npx cap sync android; build a correctly signed native APK. Install it on an approved test device and verify `adb shell pm get-app-links com.valryde.commuter` reports verified for the API host. Verify each cold/warm link and invalid/missing/expired token, duplicate/reopen, signout/sign-in race and absence of token persistence. Do not enable in a release before this gate passes. Native App Link association is not verified by software mocks.

## iOS later

No native iOS project exists in this repository. Universal Links require a configured Xcode app, owner-approved Team ID/bundle ID and Associated Domains entitlement (applinks:valryde-api.vercel.app), plus /.well-known/apple-app-site-association served as HTTPS JSON without redirect by the existing API host, restricted to the same three paths. Capacitor 8 App lifecycle forwarding and physical device verification are needed; the receiver is Android-only until this is implemented and approved.

Primary docs:
- https://capacitorjs.com/docs/v8/apis/app
- https://capacitorjs.com/docs/v8/android/configuration
- https://developer.android.com/training/app-links/configure-assetlinks
- https://developer.apple.com/documentation/xcode/supporting-associated-domains

## Mandatory native logging privacy check

Capacitor 8.5.3 defaults to logging bridge request/response payloads in debug builds. The App plugin's cold launch result and warm URL event contain the original email fragment, so even a memory-only application handoff is insufficient without disabling native bridge logs. Keep `loggingBehavior: 'none'` in capacitor.config.ts for **all** builds, and never override it with debug/production platform settings. This follows the official [Capacitor configuration documentation](https://capacitorjs.com/docs/v8/config). Android's CapConfig sets loggingEnabled=false, the bridge supplies isLoggingEnabled=false to JavaScript, and both outgoing/incoming RPC logging and native Logger calls respect that flag in the installed 8.5.3 runtime.

After build and cap sync, verify the generated Android assets/capacitor.config.json includes loggingBehavior none. Build and install the approved test APK; capture a bounded fresh logcat window while exercising cold and warm synthetic fragment links, without using real tokens. Search for the synthetic token without printing it, fail on any match, and ensure the app still renders each callback screen. This is an actual device acceptance gate, not a claim that framework configuration prevents independent Android OS, third-party SDK or email-client logging. Do not activate real delivery until the runtime gate passes.
