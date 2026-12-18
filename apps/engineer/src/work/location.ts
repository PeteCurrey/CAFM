import * as Location from 'expo-location';

/**
 * Where the handset is, if it can say so quickly.
 *
 * Everything in here is written around one rule, which is also the first line of
 * `packages/domain/src/geo.ts` and of ADR 0008: **a position corroborates an arrival, it
 * never gates one.** So no function here throws, none of them keeps the caller waiting
 * longer than a person will stand still for, and every failure — permission refused,
 * location services off, no fix in time, a module that is not in this build — comes back
 * as `null`. The arrival goes to the outbox either way.
 *
 * That is not defensiveness. The places this business works are the places GPS does not:
 * basements, risers, steel-clad units, a plant room behind two fire doors. An engineer
 * who learns that "Arrived" hangs for twenty seconds in a plant room will start tapping
 * it in the car park, and the position we then record will be worse than none.
 */

/** How long an engineer will stand still holding a phone. Measured in impatience. */
const FIX_TIMEOUT_MS = 6_000;

/**
 * A cached fix is fine if it is recent.
 *
 * Asked for first, because it usually returns instantly and is usually good: the device
 * has been in a van with a navigation app running. A minute is short enough that it
 * cannot place the engineer at the previous job.
 */
const CACHE_MAX_AGE_MS = 60_000;

/** Below this the cached fix is not worth having and we wait for a real one. */
const CACHE_MIN_ACCURACY_M = 100;

export interface ArrivalFix {
  latitude: number;
  longitude: number;
  /** Metres. Null where the platform gave no estimate — the web one does not. */
  accuracyM: number | null;
  /** The OS's own word that this came from a mock provider or a simulator. */
  mocked: boolean | null;
}

/**
 * Whether we may ask the device where it is.
 *
 * Asks the operating system once, which shows the system prompt the first time. A refusal
 * is remembered by the OS and answered from then on without a prompt, so calling this on
 * every arrival costs nothing and means an engineer who changes their mind in Settings is
 * picked up without reinstalling.
 */
async function permitted(): Promise<boolean> {
  try {
    const { granted } = await Location.requestForegroundPermissionsAsync();
    return granted;
  } catch {
    // The module is not in this build, or the platform has no such concept. Not an error
    // anyone can act on, and not a reason to stop an arrival.
    return false;
  }
}

function toFix(position: Location.LocationObject): ArrivalFix | null {
  const { latitude, longitude, accuracy } = position.coords;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;

  return {
    latitude,
    longitude,
    accuracyM: typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy >= 0
      ? accuracy
      : null,
    mocked: typeof position.mocked === 'boolean' ? position.mocked : null,
  };
}

/**
 * Give up after `FIX_TIMEOUT_MS` whatever the platform is doing.
 *
 * `getCurrentPositionAsync` has no timeout of its own and will sit there indefinitely
 * indoors. The promise it leaves behind is abandoned rather than cancelled, which is
 * acceptable: it resolves into nothing and the module is reused on the next arrival.
 */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

/**
 * The best position available in the next few seconds, or null.
 *
 * `Balanced` accuracy rather than `Highest`: the difference is roughly 10 m against 100 m,
 * and the question being answered is "which building" — 150 m is the radius that decides
 * it. `Highest` spins the GPS chip hard for a precision the verdict throws away, and
 * takes long enough indoors to hit the timeout that `Balanced` would have beaten.
 */
export async function arrivalFix(): Promise<ArrivalFix | null> {
  if (!(await permitted())) return null;

  try {
    const cached = await withTimeout(
      Location.getLastKnownPositionAsync({
        maxAge: CACHE_MAX_AGE_MS,
        requiredAccuracy: CACHE_MIN_ACCURACY_M,
      }),
      1_000,
    );
    if (cached) {
      const fix = toFix(cached);
      if (fix) return fix;
    }
  } catch {
    // Fall through to a live fix. A cache miss is the ordinary case, not a fault.
  }

  const live = await withTimeout(
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
    FIX_TIMEOUT_MS,
  );

  return live === null ? null : toFix(live);
}
