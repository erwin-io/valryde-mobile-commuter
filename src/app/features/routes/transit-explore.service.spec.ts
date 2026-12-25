import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { APP_CONFIG } from '../../core/app-config';
import { REQUIRES_AUTH } from '../../core/auth/auth-api.service';
import { TransitExploreService } from './transit-explore.service';
import { exploreRoute } from './explore-test-fixtures';

describe('TransitExploreService', () => {
  let service: TransitExploreService;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(), provideHttpClientTesting(), { provide: APP_CONFIG, useValue: { apiBaseUrl: '/api' } },
    ] });
    service = TestBed.inject(TransitExploreService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());
  const body = { routes: [exploreRoute()], pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 } };

  it('sends explicit nearby location and never authentication', () => {
    service.explore({ mode: 'nearby', lat: 10.3, lng: 123.9, radiusM: 1000 }).subscribe();
    const req = http.expectOne(r => r.url === '/api/transit-routes/explore');
    expect(req.request.context.get(REQUIRES_AUTH)).toBe(false);
    expect(req.request.params.get('mode')).toBe('nearby');
    expect(req.request.params.get('lat')).toBe('10.3');
    expect(req.request.params.get('lng')).toBe('123.9');
    expect(req.request.params.get('radiusM')).toBe('1000');
    req.flush(body);
  });

  it('sends city id, search and bounded pagination; no coordinates guessed', () => {
    service.explore({ mode: 'city', cityId: 'cebu-city', q: ' 01K ', page: 2, pageSize: 100 }).subscribe();
    const req = http.expectOne(r => r.url === '/api/transit-routes/explore');
    expect(req.request.params.get('cityId')).toBe('cebu-city');
    expect(req.request.params.get('q')).toBe('01K');
    expect(req.request.params.get('page')).toBe('2');
    expect(req.request.params.get('pageSize')).toBe('50');
    expect(req.request.params.has('lat')).toBe(false);
    req.flush(body);
  });

  it('sends explicit map viewport independently of tracking', () => {
    service.explore({ mode: 'viewport', west: 123.8, south: 10.2, east: 124, north: 10.4 }).subscribe();
    const req = http.expectOne(r => r.url === '/api/transit-routes/explore');
    expect(req.request.params.get('west')).toBe('123.8');
    expect(req.request.params.get('north')).toBe('10.4');
    expect(req.request.context.get(REQUIRES_AUTH)).toBe(false);
    req.flush(body);
  });
  it('loads the attributed city list without auth', () => {
    service.cities().subscribe();
    const req = http.expectOne('/api/transit-routes/cities');
    expect(req.request.context.get(REQUIRES_AUTH)).toBe(false);
    req.flush({ cities: [], source: { name: 'source', attribution: 'credit', date: '2020', license: 'license' } });
  });
});
