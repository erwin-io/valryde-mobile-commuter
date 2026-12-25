import { ExploreRoute } from './transit-explore.service';
import { transitRoute } from './test-fixtures';

/** Test-only public summaries, without Admin geometry or tracking data. */
export function exploreRoute(overrides: Partial<ExploreRoute> = {}): ExploreRoute {
  const route = transitRoute();
  return {
    id: route.id, routeCode: route.routeCode, publicName: route.publicName,
    description: route.description, routeColorHex: route.routeColorHex, distanceM: null,
    directions: route.directions.map(({ id, directionLabel, originName, destinationName }) =>
      ({ id, directionLabel, originName, destinationName })),
    ...overrides,
  };
}
