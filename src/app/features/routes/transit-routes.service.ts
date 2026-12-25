import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, tap, timeout } from 'rxjs';
import { APP_CONFIG } from '../../core/app-config';
import { LngLat } from '../map/location.service';
import { RouteCacheService } from './route-cache.service';

// DTOs mirror Agent A's merged OpenAPI (valryde-api docs/integration/AGENT_A_OPENAPI_AUDIT.json).
export type TransitStatus = 'DRAFT' | 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';

export interface RouteDirection {
  id: string;
  routeId: string;
  directionLabel: string;
  originName: string;
  destinationName: string;
  /** GeoJSON LineString, WGS84 [longitude, latitude]. */
  geometry: { type: 'LineString'; coordinates: LngLat[] };
  corridorM: number;
  status: TransitStatus;
  createdAt: string;
  updatedAt: string;
}

export interface TransitRoute {
  id: string;
  routeCode: string;
  publicName: string;
  description: string | null;
  routeColorHex: string;
  status: TransitStatus;
  createdAt: string;
  updatedAt: string;
  directions: RouteDirection[];
}

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/** Slow mobile networks fail into the offline path instead of spinning indefinitely. */
export const ROUTE_REQUEST_TIMEOUT_MS = 15_000;

/** Public, unauthenticated Agent A transit-route endpoints (active routes and directions only). */
@Injectable({ providedIn: 'root' })
export class TransitRoutesService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${inject(APP_CONFIG).apiBaseUrl}/transit-routes`;
  private readonly cache = inject(RouteCacheService);

  get(routeId: string): Observable<TransitRoute> {
    return this.http
      .get<{ route: TransitRoute }>(`${this.baseUrl}/${encodeURIComponent(routeId)}`)
      .pipe(
        timeout(ROUTE_REQUEST_TIMEOUT_MS),
        map((body) => body.route),
        tap({
          next: (route) => this.cache.saveDetail(route),
          // Deleted, deactivated (no longer public) or malformed id: drop any saved copy.
          error: (error) =>
            error instanceof HttpErrorResponse && [400, 404].includes(error.status) && this.cache.removeDetail(routeId),
        }),
      );
  }
}
