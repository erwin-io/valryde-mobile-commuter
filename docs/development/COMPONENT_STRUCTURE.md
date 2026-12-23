# Mobile component structure

Organize standalone Angular pages/components in their existing feature, shell, or shared domain. Each owns a directory named for its purpose; keep TypeScript behavior, an external HTML template, and independent external SCSS as applicable. The root app can remain beside the app configuration, and services/helpers remain at feature or core level.

Example: features/account/sign-in/sign-in.page.ts and sign-in.page.html. Account screens reuse the existing feature-level account-layout.scss instead of copying the same styles. Components without independent styles need not invent an empty stylesheet. Use relative templateUrl/styleUrl (or styleUrls), preserve standalone Ionic component imports, and keep an individual component test alongside its component; cross-screen tests stay at feature level.

Run npm test (including npm run test:structure) to catch inline production Angular templates or styles, misplaced resources and non-root components that do not have a dedicated directory. Test fixture decorators in *.spec.ts are excluded from production structure checks.

The structural migration does not change account logic, auth gates, navigation paths, live tracking contracts, map data, UI styles, or native runtime config. No mobile web deployment is involved.
