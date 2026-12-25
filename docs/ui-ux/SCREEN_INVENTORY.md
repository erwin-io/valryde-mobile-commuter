# Screen inventory — approved December 25 commuter rework

Scope is the 76-item MVP checklist. This is an acceptance contract, not a claim of completed production/device testing.

| Screen / state | MVP | Entry and primary task | Acceptance boundary |
|---|---:|---|---|
| Welcome / returning session | 22–23 | Explore as guest, sign in or register; returning sessions proceed to Map | No compulsory login for public routes; no location prompt at launch |
| Account / auth | 22 | Verified registration, login, email verification, resend, recovery, profile | Preserve COMMUTER permissions and native secure session storage; real email/OAuth remain separate activation gates |
| Main map | 23, 28, 74 | Search field, nearby sheet and recenter/layers controls | Distinguish official routes from eligible vehicles; map error/permission denial retains browsing |
| Transit Explorer | 24–25, 74 | Unified code/place search; All, Nearby, City, search this map area | Debounced search, bounded pagination, source attribution, exact code first |
| Place details / picker | 75 | View place, nearby transit, use as From/To, save, explicit pin confirmation | Cancel preserves the prior selection; coordinates fallback; authenticated geocoding |
| Direct trip planner | 37 | From/To, swap, place search or map pin, compare direct route options | Public coordinate-only planning; authenticated named-place search; no false walking, transfer, fare or ETA claim |
| Transit detail sheet | 26–28 | Route color/code, distinct direction names, endpoints, fit to canonical geometry, favorite | Retain actual Admin geometry, valid direction, start/end marker and direction arrows |
| Live vehicle sheet / list | 29–35 | Selected route-direction, eligible vehicles, public-safe plate, freshness and direction | Authorized data only, no driver/operator identity, stale/off-route excluded, preserve scoped reconnect and interpolation limits |
| Saved | 36, 76 | Favorite routes/directions, Home, Work, saved places and recent selections | Device-local persistence and clear history; no account synchronization claim |
| Offline / unavailable | Cross-cutting | Meaningful loading, empty, retry and cached state | Never present cached routes or stale fixes as live telemetry |
| Settings / help | 22 supporting | Existing account/profile and privacy/help flows | Preserve authorization and approved external-link configuration |

Navigation: **Map · Explore · Saved · Account**. Public route detail deep links use the canonical existing route and direction IDs. Selecting places and starting a direct trip use the same Explorer flow, not separate legacy Find Route / Plan Trip tabs.

Formal stops, walking navigation, multi-transfer journeys, ETA, fare estimates, ride booking, service alerts and public anonymous live tracking are excluded. UI visual acceptance and actual-device acceptance are tracked separately in #72.
