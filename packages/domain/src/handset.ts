import type { IdentifierKind } from './scanning';

/**
 * The contract between the server and a handset: what one pull carries.
 *
 * It lives here, rather than in the app that serves it, because both ends compile it.
 * The server's read model returns these types, so a field the office stops sending is a
 * typecheck failure in the app that reads it rather than an `undefined` discovered in a
 * plant room.
 *
 * The enums below mirror the schema's as string unions, because this package may not
 * import Prisma and the Expo app has no access to it. That duplication is deliberately
 * load-bearing: the server assigns Prisma's own enum types into these, so adding a value
 * to the schema and forgetting the handset fails to compile. The mirror is the guard, not
 * the risk — as long as the assignment stays, which is what `satisfies` in the read model
 * is there to keep.
 */

export type HandsetVisitStatus =
  | 'PLANNED'
  | 'DISPATCHED'
  | 'TRAVELLING'
  | 'ON_SITE'
  | 'COMPLETED'
  | 'ABORTED';

export type HandsetVisitOutcome =
  | 'FIXED'
  | 'RETURN_REQUIRED'
  | 'PARTS_ON_ORDER'
  | 'NO_ACCESS'
  | 'QUOTE_REQUIRED'
  | 'NO_FAULT_FOUND'
  | 'REFERRED_TO_SPECIALIST';

export type HandsetJobStatus =
  | 'OPEN'
  | 'ACKNOWLEDGED'
  | 'SCHEDULED'
  | 'IN_PROGRESS'
  | 'ON_HOLD'
  | 'COMPLETED'
  | 'APPROVED'
  | 'INVOICED'
  | 'CANCELLED';

export type HandsetJobType =
  | 'REACTIVE'
  | 'PPM'
  | 'INSPECTION'
  | 'REMEDIAL'
  | 'PROJECT'
  | 'QUOTED_WORKS';

export type HandsetJobPriority = 'P1_EMERGENCY' | 'P2_URGENT' | 'P3_ROUTINE' | 'P4_PLANNED';

export type HandsetTaskStatus =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'SKIPPED'
  | 'FAILED';

export type HandsetAssetStatus =
  | 'OPERATIONAL'
  | 'REQUIRES_ATTENTION'
  | 'OUT_OF_SERVICE'
  | 'DECOMMISSIONED';

export type HandsetCriticality = 'LOW' | 'MEDIUM' | 'HIGH' | 'BUSINESS_CRITICAL';

export interface HandsetIdentifier {
  kind: IdentifierKind;
  /** As printed. For display, and for reprinting a label. */
  value: string;
  /**
   * The only field a scan is matched against, offline included.
   *
   * Cached rather than recomputed on the device, so the handset and the server can never
   * disagree about what a label means. `normaliseIdentifier` stays the single writer, per
   * non-negotiable 11, and this is its output.
   */
  normalisedValue: string;
  isPrimary: boolean;
}

export interface HandsetAsset {
  id: string;
  name: string;
  assetTag: string | null;
  categoryCode: string;
  make: string | null;
  model: string | null;
  serialNumber: string | null;
  locationNote: string | null;
  criticality: HandsetCriticality;
  isStatutory: boolean;
  status: HandsetAssetStatus;
  identifiers: HandsetIdentifier[];
}

export interface HandsetTask {
  id: string;
  sequence: number;
  title: string;
  instructions: string | null;
  status: HandsetTaskStatus;
  assetId: string | null;
  requiredSkillName: string | null;
  completedAt: string | null;
  skippedReason: string | null;
  /** Photographs the office already holds against this task. */
  evidenceCount: number;
}

export interface HandsetJob {
  id: string;
  reference: string;
  title: string;
  description: string | null;
  type: HandsetJobType;
  priority: HandsetJobPriority;
  status: HandsetJobStatus;
  /** SLA instants, so the device can show what is tight without recomputing coverage. */
  attendDueAt: string | null;
  fixDueAt: string | null;
}

export interface HandsetSite {
  id: string;
  name: string;
  reference: string | null;
  addressLine1: string;
  addressLine2: string | null;
  city: string | null;
  postcode: string;
  latitude: number | null;
  longitude: number | null;
  /**
   * Key safe codes, induction requirements, parking.
   *
   * The one field here that is worthless until there is no signal, which is precisely
   * when an engineer is standing at a locked gate needing it.
   */
  accessNotes: string | null;
  clientName: string;
}

export interface HandsetVisit {
  id: string;
  sequence: number;
  status: HandsetVisitStatus;
  plannedStartAt: string | null;
  plannedEndAt: string | null;
  travelStartedAt: string | null;
  arrivedAt: string | null;
  /**
   * Where the handset thought it was when it arrived, if it knew.
   *
   * Sent back down so the engineer can see what was recorded about them — a position
   * taken from someone and never shown to them is surveillance, and this one is going to
   * be read out in a dispute about an attendance SLA. The device already holds the site's
   * coordinates, so it can say "30 m from the site" without asking the server to.
   */
  arrivalLatitude: number | null;
  arrivalLongitude: number | null;
  arrivalAccuracyM: number | null;
  /** Null means the device never said, which is not the same as "genuine". */
  arrivalMocked: boolean | null;
  departedAt: string | null;
  outcome: HandsetVisitOutcome | null;
  outcomeNotes: string | null;
  recommendation: string | null;
  /**
   * Who signed the work off on site, if anyone has.
   *
   * The name and the time, never the image — for the same reason as `evidenceCount`.
   * The device needs to know whether a signature is on file, so that an engineer is not
   * asked for one twice and can see that the one they captured has landed; it does not
   * need to look at it, and sending it back would be the largest thing on the wire.
   */
  signedByName: string | null;
  signedByRole: string | null;
  signedAt: string | null;
  job: HandsetJob;
  site: HandsetSite;
  tasks: HandsetTask[];
  /** Every asset this visit touches, from the job and from its tasks, de-duplicated. */
  assets: HandsetAsset[];
  /**
   * Evidence the office already holds against this visit.
   *
   * A count and not the files. The handset shows it beside what is still in the outbox,
   * so an engineer can see that four photographs are on file and one is still going —
   * without which a photograph appears to vanish the moment it is delivered. Sending the
   * images back down would double the traffic to tell a device something it already knew
   * when it took them.
   *
   * Counts rows whose `visitId` is this visit, which is every photograph a handset takes
   * here: the device sends the visit on a task photograph too. Evidence filed against a
   * task alone, from the office, is in `HandsetTask.evidenceCount` and not in this.
   */
  evidenceCount: number;
}

export interface HandsetPull {
  /**
   * Pass back as `since` on the next pull.
   *
   * Taken from the database clock rather than an app server's, because that is the clock
   * that stamps every row it will be compared against. Already carries an overlap, so a
   * device stores it verbatim rather than doing arithmetic the server has already done.
   */
  syncedAt: string;
  /** Echoed so a device can tell a full refresh from an incremental one in its logs. */
  since: string | null;
  /**
   * Every visit id currently in scope, whether or not it changed.
   *
   * This is what makes the cache self-correcting, and the reason there is no tombstone
   * table and no record of which device holds what. An incremental pull can only describe
   * rows that *match* its filter — it is structurally incapable of mentioning the visit
   * reassigned to someone else this morning, because that visit no longer matches
   * anything. A device filtering only on what arrives would show an engineer a job that is
   * not theirs, indefinitely.
   *
   * So a device deletes every cached visit whose id is absent here. A full id list is
   * cheap where the payload is not: a day's work is a few hundred bytes of UUIDs, and a
   * handset that missed a week of pulls still converges on one.
   */
  visitIds: string[];
  /** Detail for the visits that changed; all of them when `since` is absent. */
  visits: HandsetVisit[];
  /**
   * Set when more changed than one pull will carry.
   *
   * `syncedAt` is then held at `since` rather than advanced, so nothing is dropped: the
   * device keeps the soonest work and pulls again.
   */
  truncated: boolean;
}
