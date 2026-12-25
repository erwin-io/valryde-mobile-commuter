# User flows — approved commuter rework

1. **First launch:** Welcome → Explore transit or Sign in/Create account → Map. A returning user proceeds to Map. Location permission is requested only for an explicit location-related action; denying it leaves route discovery usable.
2. **Discover:** Map search → Explore unified route/place search. Route codes are prioritized; nearby/city/viewport results are separate from live GPS availability. City filtering uses an attributed administrative polygon, not simply its map-fit rectangle. Search the current area explicitly instead of issuing requests on every drag.
3. **Inspect transit:** Select result → Map + native detail sheet → switch direction → fit canonical geometry with endpoint markers/arrows. Preserve selected route and map state during navigation. Vehicle details are available only within authorized, fresh, eligible scope.
4. **Inspect place:** Search named place when authenticated or choose a map pin → place details → nearby transit, set start/destination, save. Explicit pin confirmation; cancel retains previous value. Never send an anonymous geocoder or live tracking request.
5. **Plan direct journey:** From/To → swap/edit or confirm pins → compare valid direct directions and approximate route access distances. A guest can plan using coordinates. No claimed pedestrian route, stop, fare, ETA, transfer or on-demand booking.
6. **Resume a gated action:** Prompt sign-in only when required; keep a typed, short-lived in-memory continuation, then return to the requested route/place/trip UI after a verified COMMUTER session. Location tracking consent remains separate. Account recovery retains existing verification and native email-link protections.
7. **Save:** Favorite official route/direction or location, Home/Work, recent searches; clear history. Device-local only. Avoid duplicate storage of route geometry or authentication credentials.
8. **Recover:** Distinguish network, server, empty and no-direct-route states. Preserve authorized REST reconciliation on native WebSocket reconnect and stop foreground tracking on background, scope or permission loss. Never label expired position data live.

## Navigation and compatibility

- Map, Explore, Saved and Account use existing native Ionic routes. Route/detail deep links remain compatible.
- Mobile back, sheet dismissal, safe areas, input keyboard and reduced motion are mandatory acceptance checks. No unrelated rewrite of Driver/Operator, Admin, GPS bridge or gateway contracts.
- Explicitly remove superseded UI routes/components/styles when no callers remain; do not keep parallel flow implementations.
