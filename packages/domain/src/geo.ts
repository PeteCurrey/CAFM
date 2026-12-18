/**
 * Where a thing happened, and how much that is worth.
 *
 * One rule governs everything here: **a location corroborates an arrival, it never gates
 * one.** Nothing in this module may be wired to a guard that refuses to let an engineer
 * say they are on site. GPS fails exactly where this business works — a plant room in a
 * basement, a riser cupboard, a steel-framed retail unit — and a system that refused the
 * arrival would be teaching engineers to stand in the car park and tap the button before
 * they go in, which is worse than no fix at all. It is also trivially spoofable, so the
 * refusal would stop only the honest.
 *
 * What a fix is worth is therefore a *statement*, not a boolean, and the statement has to
 * carry its own uncertainty. A position 200 m from the site means nothing without knowing
 * whether it is 200 ± 15 or 200 ± 900; the first says they were not quite there and the
 * second says the handset had no idea. `corroborateArrival` folds the accuracy in rather
 * than leaving the reader to, because the reader is a dispatcher settling an argument
 * about an attendance SLA and will not do that arithmetic.
 */

export interface Coordinates {
  latitude: number;
  longitude: number;
}

/**
 * Mean Earth radius, IUGG.
 *
 * Haversine on a sphere is wrong by up to about 0.5% against the real ellipsoid. At the
 * distances this is read at — tens to hundreds of metres — that is centimetres, and far
 * inside the accuracy of any handset fix. Vincenty would be more precise and no more
 * true.
 */
const EARTH_RADIUS_M = 6_371_008.8;

/**
 * How far from a site's recorded position still counts as being at it.
 *
 * A site is a building, often on an estate, and its coordinates are one point — usually
 * the one a geocoder returned for the postcode, which for a retail park is the entrance
 * road rather than the unit. 150 m covers that without covering the next client's unit.
 */
export const SITE_RADIUS_M = 150;

export function isValidCoordinates(value: Coordinates | null | undefined): value is Coordinates {
  if (value === null || value === undefined) return false;
  const { latitude, longitude } = value;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return false;
  return latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
}

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/**
 * Great-circle distance in metres.
 *
 * Haversine rather than the spherical law of cosines, which loses its precision at short
 * range through a `cos` of something very close to 1 — and short range is the only range
 * this is asked about.
 */
export function distanceMetres(a: Coordinates, b: Coordinates): number {
  const phi1 = toRadians(a.latitude);
  const phi2 = toRadians(b.latitude);
  const deltaPhi = toRadians(b.latitude - a.latitude);
  const deltaLambda = toRadians(b.longitude - a.longitude);

  const h =
    Math.sin(deltaPhi / 2) ** 2 +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) ** 2;

  // Clamped because accumulated floating-point error can push `h` a hair above 1 for
  // antipodal points, and `asin` of that is NaN — a distance that silently poisons every
  // comparison downstream.
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type ArrivalVerdict =
  /** The handset sent no position: no permission, no signal, or an older build. */
  | { kind: 'not_recorded' }
  /** We do not know where the site is, so the fix cannot say anything about it. */
  | { kind: 'site_not_located' }
  /** The fix, with its accuracy allowed for, puts them at the site. */
  | { kind: 'at_site'; distanceM: number; accuracyM: number | null }
  /** The fix cannot settle it — too rough, or just outside the radius. */
  | { kind: 'uncertain'; distanceM: number; accuracyM: number | null }
  /** The fix puts them away from the site even at its most generous reading. */
  | { kind: 'away'; distanceM: number; nearestM: number; accuracyM: number | null };

/**
 * What an arrival's position is worth as corroboration.
 *
 * The three substantive answers come from the interval the fix describes, not from the
 * fix itself. `nearest` is the closest the device could have been and `furthest` the
 * farthest; a verdict is only given where the whole interval falls on one side of the
 * site radius. Anything straddling it is `uncertain`, which is the honest answer and the
 * one a rough fix will usually get.
 *
 * A negative or absurd accuracy is treated as no accuracy at all rather than rejected:
 * the field comes off a handset API, and a bad number there should degrade the claim, not
 * throw away a position that is probably fine.
 */
export function corroborateArrival(input: {
  fix: Coordinates | null | undefined;
  accuracyM?: number | null;
  site: Coordinates | null | undefined;
}): ArrivalVerdict {
  if (!isValidCoordinates(input.fix)) return { kind: 'not_recorded' };
  if (!isValidCoordinates(input.site)) return { kind: 'site_not_located' };

  const accuracyM =
    input.accuracyM !== undefined &&
    input.accuracyM !== null &&
    Number.isFinite(input.accuracyM) &&
    input.accuracyM >= 0
      ? input.accuracyM
      : null;

  const distanceM = distanceMetres(input.fix, input.site);
  const margin = accuracyM ?? 0;
  const nearestM = Math.max(0, distanceM - margin);
  const furthestM = distanceM + margin;

  if (nearestM > SITE_RADIUS_M) return { kind: 'away', distanceM, nearestM, accuracyM };
  if (furthestM <= SITE_RADIUS_M) return { kind: 'at_site', distanceM, accuracyM };
  return { kind: 'uncertain', distanceM, accuracyM };
}

/**
 * Metres, as a person reads them.
 *
 * Rounded to something the number deserves: a GPS fix is not accurate to the metre below
 * about ten of them, and "127.4 m" claims a precision the instrument does not have.
 */
export function formatMetres(metres: number): string {
  if (!Number.isFinite(metres) || metres < 0) return '—';
  if (metres < 10) return `${Math.round(metres)} m`;
  if (metres < 1000) return `${Math.round(metres / 10) * 10} m`;
  return `${(metres / 1000).toFixed(metres < 10_000 ? 1 : 0)} km`;
}
