import { describe, expect, it } from 'vitest';
import {
  SITE_RADIUS_M,
  corroborateArrival,
  distanceMetres,
  formatMetres,
  isValidCoordinates,
  type Coordinates,
} from '../src/geo';

/**
 * Distance, and what a fix is worth.
 *
 * The distance tests are against published figures rather than against a second
 * implementation of haversine, which would only prove the two agree. The verdict tests
 * are about the one thing the office will argue over: that a position is never reported
 * as damning when the accuracy it came with cannot support the claim.
 */

const SHEFFIELD: Coordinates = { latitude: 53.4084, longitude: -1.4674 };

/** Ed Williams' aviation formulary worked example: LAX to JFK, published as 2144 nm. */
const LAX: Coordinates = { latitude: 33.9425, longitude: -118.4081 };
const JFK: Coordinates = { latitude: 40.6397, longitude: -73.7789 };

/** Chris Veness's published haversine example: Land's End to Dunnet Head, 968.9 km. */
const LANDS_END: Coordinates = { latitude: 50 + 3 / 60 + 59 / 3600, longitude: -(5 + 42 / 60 + 53 / 3600) };
const DUNNET_HEAD: Coordinates = { latitude: 58 + 38 / 60 + 38 / 3600, longitude: -(3 + 4 / 60 + 12 / 3600) };

/** Metres per degree of latitude is near enough constant; used to place points exactly. */
const METRES_PER_DEGREE_LAT = 111_194.9;

function northOf(from: Coordinates, metres: number): Coordinates {
  return { latitude: from.latitude + metres / METRES_PER_DEGREE_LAT, longitude: from.longitude };
}

describe('distanceMetres', () => {
  it('is zero for a point against itself', () => {
    expect(distanceMetres(SHEFFIELD, SHEFFIELD)).toBe(0);
  });

  it('reproduces a published worked example of the formula', () => {
    // 968.9 km, to the tenth of a kilometre the source quotes it to.
    expect(distanceMetres(LANDS_END, DUNNET_HEAD) / 1000).toBeCloseTo(968.9, 1);
  });

  it('agrees with a published aviation great-circle distance', () => {
    // 2144 nautical miles. The published figure uses a slightly smaller Earth radius for
    // nautical-mile work, so allow 0.5% — which is also the error a sphere is entitled to
    // against the real ellipsoid, and is metres at the range this is actually read at.
    const nauticalMiles = distanceMetres(LAX, JFK) / 1852;
    expect(nauticalMiles).toBeGreaterThan(2144 * 0.995);
    expect(nauticalMiles).toBeLessThan(2144 * 1.005);
  });

  it('gives a degree of latitude as about 111 km, anywhere', () => {
    for (const latitude of [0, 23.5, 45, 60, -37]) {
      const d = distanceMetres({ latitude, longitude: 10 }, { latitude: latitude + 1, longitude: 10 });
      expect(d).toBeGreaterThan(110_500);
      expect(d).toBeLessThan(111_500);
    }
  });

  it('shrinks a degree of longitude towards the pole', () => {
    const atEquator = distanceMetres({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 1 });
    const atSixty = distanceMetres({ latitude: 60, longitude: 0 }, { latitude: 60, longitude: 1 });
    // cos 60° = 0.5 exactly, so the second is half the first.
    expect(atSixty / atEquator).toBeCloseTo(0.5, 3);
  });

  it('is symmetric', () => {
    expect(distanceMetres(LAX, JFK)).toBeCloseTo(distanceMetres(JFK, LAX), 6);
  });

  it('crosses the antimeridian the short way', () => {
    const west = { latitude: 0, longitude: 179.9 };
    const east = { latitude: 0, longitude: -179.9 };
    // 0.2° at the equator, not 359.8°.
    expect(distanceMetres(west, east)).toBeLessThan(23_000);
  });

  it('survives antipodal points rather than returning NaN', () => {
    const d = distanceMetres({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 180 });
    expect(Number.isFinite(d)).toBe(true);
    expect(d).toBeGreaterThan(20_000_000);
  });

  it('keeps its precision at the distances it is actually read at', () => {
    for (const metres of [1, 5, 25, 150, 400]) {
      expect(distanceMetres(SHEFFIELD, northOf(SHEFFIELD, metres))).toBeCloseTo(metres, 0);
    }
  });
});

describe('isValidCoordinates', () => {
  it('rejects nothing, and rejects nonsense', () => {
    expect(isValidCoordinates(null)).toBe(false);
    expect(isValidCoordinates(undefined)).toBe(false);
    expect(isValidCoordinates({ latitude: Number.NaN, longitude: 0 })).toBe(false);
    expect(isValidCoordinates({ latitude: 0, longitude: Number.POSITIVE_INFINITY })).toBe(false);
    expect(isValidCoordinates({ latitude: 91, longitude: 0 })).toBe(false);
    expect(isValidCoordinates({ latitude: 0, longitude: -181 })).toBe(false);
  });

  it('accepts the edges and the origin', () => {
    expect(isValidCoordinates({ latitude: 90, longitude: 180 })).toBe(true);
    expect(isValidCoordinates({ latitude: -90, longitude: -180 })).toBe(true);
    // Null Island is a real place and a common bug. This function is not where that is
    // caught — a fix of exactly 0,0 in Sheffield reads as 5,000 km away, which is the
    // right answer to give and the one a reader will question.
    expect(isValidCoordinates({ latitude: 0, longitude: 0 })).toBe(true);
  });
});

describe('corroborateArrival', () => {
  const at = (fix: Coordinates | null, accuracyM: number | null = null) =>
    corroborateArrival({ fix, accuracyM, site: SHEFFIELD });

  it('says nothing when the handset sent nothing', () => {
    expect(at(null).kind).toBe('not_recorded');
    expect(at({ latitude: 200, longitude: 0 }).kind).toBe('not_recorded');
  });

  it('says nothing when the site has never been located', () => {
    const verdict = corroborateArrival({ fix: SHEFFIELD, accuracyM: 5, site: null });
    expect(verdict.kind).toBe('site_not_located');
  });

  it('confirms an arrival whose whole error circle is inside the radius', () => {
    const verdict = at(northOf(SHEFFIELD, 40), 20);
    expect(verdict.kind).toBe('at_site');
    if (verdict.kind !== 'at_site') throw new Error('unreachable');
    expect(verdict.distanceM).toBeCloseTo(40, 0);
  });

  it('confirms an exact fix right on the radius, and not one metre past it', () => {
    expect(at(northOf(SHEFFIELD, SITE_RADIUS_M - 1), 0).kind).toBe('at_site');
    expect(at(northOf(SHEFFIELD, SITE_RADIUS_M + 1), 0).kind).toBe('away');
  });

  it('refuses to confirm a close fix that is too rough to support it', () => {
    // Twenty metres from the site, but the handset only knew where it was to within a
    // kilometre. The engineer was probably there; this fix is not why.
    const verdict = at(northOf(SHEFFIELD, 20), 1000);
    expect(verdict.kind).toBe('uncertain');
  });

  it('refuses to condemn a distant fix that is too rough to support it', () => {
    // This is the one that matters. 600 m away, ± 800 m: the device could have been
    // standing in the building. Reporting "away from the site" here would put a
    // dispatcher in an argument they cannot win.
    const verdict = at(northOf(SHEFFIELD, 600), 800);
    expect(verdict.kind).toBe('uncertain');
  });

  it('condemns a distant fix only when even the nearest reading is outside', () => {
    const verdict = at(northOf(SHEFFIELD, 4000), 100);
    expect(verdict.kind).toBe('away');
    if (verdict.kind !== 'away') throw new Error('unreachable');
    expect(verdict.distanceM).toBeCloseTo(4000, -1);
    expect(verdict.nearestM).toBeCloseTo(3900, -1);
  });

  it('treats a missing or absurd accuracy as no accuracy, not as a perfect one', () => {
    // Nothing claimed: the distance is taken at face value, which is all there is.
    expect(at(northOf(SHEFFIELD, 50)).kind).toBe('at_site');
    expect(at(northOf(SHEFFIELD, 5000)).kind).toBe('away');
    // Claimed and nonsense: same treatment, rather than discarding a usable position.
    expect(at(northOf(SHEFFIELD, 50), -40).kind).toBe('at_site');
    expect(at(northOf(SHEFFIELD, 50), Number.NaN).kind).toBe('at_site');

    // Big enough to matter if it were believed: a margin of -400 m read literally would
    // put the nearest possible position 450 m out and condemn an arrival that happened
    // across the car park. The sign has to be refused, not merely tolerated.
    const absurd = at(northOf(SHEFFIELD, 50), -400);
    expect(absurd.kind).toBe('at_site');
    // And it is reported as unknown, so nothing downstream prints "±400 m".
    expect(absurd.kind === 'at_site' ? absurd.accuracyM : 'missing').toBeNull();
  });

  it('never reports an arrival as away when the accuracy covers the gap', () => {
    // A property rather than a case: for any distance, an accuracy big enough to reach
    // the radius must stop the verdict being `away`.
    for (const distance of [200, 500, 1200, 5000]) {
      const generous = distance - SITE_RADIUS_M + 1;
      expect(at(northOf(SHEFFIELD, distance), generous).kind).not.toBe('away');
    }
  });
});

describe('formatMetres', () => {
  it('rounds to a precision the instrument has', () => {
    expect(formatMetres(0)).toBe('0 m');
    expect(formatMetres(7.4)).toBe('7 m');
    expect(formatMetres(127.4)).toBe('130 m');
    expect(formatMetres(994)).toBe('990 m');
    expect(formatMetres(1240)).toBe('1.2 km');
    expect(formatMetres(43_000)).toBe('43 km');
  });

  it('has something to say about a number it cannot render', () => {
    expect(formatMetres(Number.NaN)).toBe('—');
    expect(formatMetres(-1)).toBe('—');
  });
});
