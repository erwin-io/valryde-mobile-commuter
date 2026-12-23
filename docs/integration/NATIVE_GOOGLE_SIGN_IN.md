# Native Google sign-in (MVP #22)

The Android app uses Google's Credential Manager through Capacitor 8-compatible @capgo/capacitor-social-login 8.7.13. Its Google ID token goes only to the existing HTTPS POST /api/auth/google with role COMMUTER. VALRYDE retains its normal access token and secure refresh-token store. Neither Firebase nor client secrets are used. Google sign-in is hidden unless configured and supported natively; desktop/browser sign-in continues using email.

1. Configure the owner-approved Google Auth Platform brand/consent and OpenID, email, profile scopes. Create a Web OAuth client ID (public server audience).
2. Register Android OAuth client for the actual package com.valryde.commuter and each signing certificate SHA-1, including Play signing if applicable. Run android/gradlew signingReport (gradlew.bat on Windows) to inspect fingerprints. The Android client ID is not the web audience.
3. Configure the existing API GOOGLE_CLIENT_IDS allowlist for the approved public web audience. Set public googleSignIn.webClientId in src/environments/environment.prod.ts. Do not add secrets.
4. Run npm run build and npx cap sync android; build a signed APK using the registered certificate, then verify Google chooser and token exchange on a consented native device.
5. iOS project is not checked in; after provisioning it, supply its exact iOS OAuth client ID, reverse client ID scheme and URL forwarding according to Capgo's iOS instructions, in addition to the server audience.

The Google button's official image is https://developers.google.com/static/identity/gsi/web/images/standard-button-white.png. It is kept unmodified and presented using Ionic.
Plugin 8.7.13 matches Capacitor 8. Upstream only actively maintains its newest major; reassess an approved coordinated future upgrade.

References: https://capgo.app/docs/plugins/social-login/google/android/ ; https://capgo.app/docs/plugins/social-login/google/ios/ ; https://developer.android.com/identity/sign-in/credential-manager-siwg-implementation ; https://developers.google.com/identity/branding-guidelines
