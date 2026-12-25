import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, timeout } from 'rxjs';
import { APP_CONFIG } from '../../core/app-config';
import { REQUIRES_AUTH } from '../../core/auth/auth-api.service';
import { LngLat } from '../map/location.service';

export interface Place {
  id: string;
  name: string;
  label: string;
  lat: number;
  lng: number;
  viewport?: { kind: string; bounds?: [number, number, number, number] };
}

export interface PlaceSearchResult {
  places: Place[];
  attribution: string;
}

export interface DirectRouteCandidate {
  route: { id: string; routeCode: string; publicName: string; routeColorHex: string };
  direction: { id: string; directionLabel: string; originName: string; destinationName: string };
  originDistanceM: number;
  destinationDistanceM: number;
}

export interface DirectRouteDiscovery {
  candidates: DirectRouteCandidate[];
  directRouteFound: boolean;
}

/** Commuter queries never call the geocoder directly; VALRYDE's authenticated adapter owns it. */
@Injectable({ providedIn: 'root' })
export class TripPlannerService {
  private readonly http = inject(HttpClient);
  private readonly base = inject(APP_CONFIG).apiBaseUrl;

  search(query: string): Observable<PlaceSearchResult> {
    const q = query.trim().slice(0, 120);
    return this.http.get<PlaceSearchResult>(`${this.base}/places/search`, {
      context: new HttpContext().set(REQUIRES_AUTH, true),
      params: new HttpParams().set('q', q).set('limit', 5).set('includeViewport', 'true'),
    }).pipe(timeout(15_000));
  }

  /** Explicit origin and destination, direct rides only; no client-side provider or transfers. */
  discover(origin: LngLat, destination: LngLat): Observable<DirectRouteDiscovery> {
    const params = new HttpParams()
      .set('lat', origin[1]).set('lng', origin[0])
      .set('destinationLat', destination[1]).set('destinationLng', destination[0])
      .set('maxWalkM', 500).set('limit', 5);
    return this.http.get<DirectRouteDiscovery>(`${this.base}/transit-routes/discover`, { params }).pipe(timeout(15_000));
  }
}
