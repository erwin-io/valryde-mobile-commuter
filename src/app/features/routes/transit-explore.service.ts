import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, tap, timeout } from 'rxjs';
import { APP_CONFIG } from '../../core/app-config';
import { Pagination, ROUTE_REQUEST_TIMEOUT_MS } from './transit-routes.service';
import { RouteCacheService } from './route-cache.service';

export interface ExploreDirection {
  id: string;
  directionLabel: string;
  originName: string;
  destinationName: string;
}

export interface ExploreRoute {
  id: string;
  routeCode: string;
  publicName: string;
  description: string | null;
  routeColorHex: string;
  directions: ExploreDirection[];
  distanceM: number | null;
}

export interface ExploreCity {
  id: string;
  name: string;
  bounds: [number, number, number, number];
}

export interface ExplorePage {
  routes: ExploreRoute[];
  pagination: Pagination;
}

export interface ExploreCities {
  cities: ExploreCity[];
  source: { name: string; date: string; attribution: string; license: string };
}

export type ExploreScope =
  | { mode: 'all' }
  | { mode: 'nearby'; lat: number; lng: number; radiusM?: number }
  | { mode: 'city'; cityId: string }
  | { mode: 'viewport'; west: number; south: number; east: number; north: number };

export type ExploreQuery = ExploreScope & { q?: string; page?: number; pageSize?: number };

/** Public summaries only. Never requests live vehicle data or sends account credentials. */
@Injectable({ providedIn: 'root' })
export class TransitExploreService {
  private readonly http = inject(HttpClient);
  private readonly cache = inject(RouteCacheService);
  private readonly base = `${inject(APP_CONFIG).apiBaseUrl}/transit-routes`;

  explore(query: ExploreQuery): Observable<ExplorePage> {
    const { mode, q, page = 1, pageSize = 20 } = query;
    let params = new HttpParams().set('mode', mode).set('page', page).set('pageSize', Math.min(pageSize, 50));
    if (q?.trim()) params = params.set('q', q.trim().slice(0, 160));
    if (mode === 'nearby') {
      params = params.set('lat', query.lat).set('lng', query.lng);
      if (query.radiusM !== undefined) params = params.set('radiusM', query.radiusM);
    } else if (mode === 'city') {
      params = params.set('cityId', query.cityId);
    } else if (mode === 'viewport') {
      for (const coordinate of ['west', 'south', 'east', 'north'] as const)
        params = params.set(coordinate, query[coordinate]);
    }
    return this.http.get<ExplorePage>(`${this.base}/explore`, { params }).pipe(
      timeout(ROUTE_REQUEST_TIMEOUT_MS),
      tap(result => { if (mode === 'all' && !q?.trim() && page === 1) this.cache.saveList(result); }),
    );
  }

  cities(): Observable<ExploreCities> {
    return this.http.get<ExploreCities>(`${this.base}/cities`).pipe(timeout(ROUTE_REQUEST_TIMEOUT_MS));
  }
}
