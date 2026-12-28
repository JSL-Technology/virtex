import { Injectable, Logger } from '@nestjs/common';
import { isDevLikeEnvironment } from '../config/environment';
import * as geoip from 'geoip-lite';
import { isBlockedAddress } from '../common/net/outbound-address';

export interface GeoLocation {
    country: string | null;
    city: string | null;
    region: string | null;
    ll: [number, number] | null; // Latitude, Longitude
    ip: string;
}

@Injectable()
export class GeoService {
  private readonly logger = new Logger(GeoService.name);

  // Set this to a country code (e.g., 'CO', 'DO', 'US') to globally simulate
  // that country for all requests in dev mode. Set to null to use real detection.
  private readonly DEBUG_COUNTRY_OVERRIDE: string | null = null;

  getLocation(ip: string): GeoLocation {

    // 1. Handle Debug Override
    // Allow-list: a hardcoded country override is development behaviour, and `!== 'production'`
    // admitted every other value of NODE_ENV — including an unset one.
    if (isDevLikeEnvironment() && this.DEBUG_COUNTRY_OVERRIDE) {
        this.logger.debug(`Using DEBUG_COUNTRY_OVERRIDE: ${this.DEBUG_COUNTRY_OVERRIDE}`);
        return { country: this.DEBUG_COUNTRY_OVERRIDE, city: 'Debug City', region: null, ll: [0, 0], ip };
    }

    // 2. Handle Localhost / Private IPs
    //
    // Outside development this returns NOTHING, not a plausible-looking placeholder.
    //
    // The placeholder used to be returned unconditionally, and this branch is reachable in
    // production far more often than it looks: behind a load balancer, a Kubernetes ingress or
    // any reverse proxy where `TRUST_PROXY` is not configured, `request.ip` IS a private
    // address. Every session then rendered as "Santo Domingo, República Dominicana" with real
    // coordinates on the "Active sessions" screen — the screen a user reads to spot an intruder —
    // and those same fabricated coordinates fed the impossible-travel calculation.
    //
    // An unknown location is honest and the UI already renders it as unknown. A fabricated one
    // is worse than no location at all, because it is believed.
    //
    // Development included (QA B-02): a session opened from `localhost` read «Santo Domingo»,
    // which taught the reader that the screen guesses. A developer who needs a country sets
    // `DEBUG_COUNTRY_OVERRIDE`, which is explicit and says so («Debug City»).
    if (isBlockedAddress(ip)) {
      this.logger.debug(`Local or private IP ${ip}: no location can be determined.`);
      return { country: null, city: null, region: null, ll: null, ip };
    }

    // 3. Real Lookup
    const geo = geoip.lookup(ip);
    this.logger.debug(`Geo lookup for ${ip}: ${JSON.stringify(geo)}`);

    return {
      country: geo ? geo.country : null,
      city: geo ? geo.city : null,
      region: geo ? geo.region : null,
      ll: geo ? geo.ll : null,
      ip
    };
  }

  calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371; // Radius of the earth in km
    const dLat = this.deg2rad(lat2 - lat1);
    const dLon = this.deg2rad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(this.deg2rad(lat1)) * Math.cos(this.deg2rad(lat2)) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const d = R * c; // Distance in km
    return d;
  }

  private deg2rad(deg: number): number {
    return deg * (Math.PI / 180);
  }
}
