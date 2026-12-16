import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, withTenant, type TenantDb } from '../../src/server/db.js';
import type { RequestContext } from '../../src/server/auth.js';
import { acknowledgeJob, cancelJob, createJob, endClockStop, startClockStop } from '../../src/server/services/jobs.js';
import { assignToVisit, completeVisit, scheduleVisit, transitionVisit } from '../../src/server/services/visits.js';
import { slaReport, summariseAttainment } from '../../src/server/services/sla.js';

/**
 * Phase 1 exit criterion, as an executable test:
 *
 *   dispatch a multi-visit job against a real contract and have the SLA report come out
 *   right.
 *
 * Dates are fixed and chosen deliberately. 14 January 2027 is a Thursday; the contract is
 * covered Monday to Friday 08:00–17:00 in Europe/London, which in January is UTC.
 */

const ORG = '11111111-1111-1111-1111-111111111111';
const OTHER_ORG = '22222222-2222-2222-2222-222222222222';

const RAISED_AT = new Date('2027-01-14T15:00:00Z'); // Thursday, two hours before close

let ctx: RequestContext;
let fixture: {
  clientId: string;
  siteId: string;
  contractId: string;
  certifiedUserId: string;
  uncertifiedUserId: string;
  fireAlarmSkillId: string;
  lapsedSubcontractorId: string;
  approvedSubcontractorId: string;
};

async function seed() {
  await adminDb.$executeRawUnsafe('TRUNCATE organisation, "user" RESTART IDENTITY CASCADE');

  await adminDb.organisation.createMany({
    data: [
      { id: ORG, slug: 'entirefm', name: 'EntireFM', status: 'ACTIVE', refPrefix: 'EFM' },
      { id: OTHER_ORG, slug: 'rival-fm', name: 'Rival FM', status: 'ACTIVE', refPrefix: 'RFM' },
    ],
  });

  const owner = await adminDb.user.create({ data: { email: 'pete@entirefm.co.uk', name: 'Pete Currey' } });
  await adminDb.membership.create({
    data: { orgId: ORG, userId: owner.id, role: 'OWNER', joinedAt: new Date() },
  });

  const certified = await adminDb.user.create({ data: { email: 'dave@entirefm.co.uk', name: 'Dave Mills' } });
  const uncertified = await adminDb.user.create({ data: { email: 'sam@entirefm.co.uk', name: 'Sam Okafor' } });
  for (const u of [certified, uncertified]) {
    await adminDb.membership.create({
      data: { orgId: ORG, userId: u.id, role: 'ENGINEER', joinedAt: new Date() },
    });
  }

  const skill = await adminDb.skill.create({
    data: { orgId: ORG, code: 'FIRE-ALARM', name: 'Fire alarm servicing (BS 5839)', requiresCertification: true },
  });

  await adminDb.certification.create({
    data: {
      orgId: ORG, userId: certified.id, skillId: skill.id, name: 'BS 5839 competency',
      issuedOn: new Date('2025-01-01'), expiresOn: new Date('2028-01-01'),
    },
  });

  // Expired the day before the job: proves expiry is enforced, not merely stored.
  await adminDb.certification.create({
    data: {
      orgId: ORG, userId: uncertified.id, skillId: skill.id, name: 'BS 5839 competency (lapsed)',
      issuedOn: new Date('2022-01-01'), expiresOn: new Date('2027-01-13'),
    },
  });

  const client = await adminDb.client.create({ data: { orgId: ORG, name: 'Northgate Retail Group' } });
  const site = await adminDb.site.create({
    data: { orgId: ORG, clientId: client.id, name: 'Leeds Central', addressLine1: '42 Briggate', postcode: 'LS1 6ER' },
  });

  const calendar = await adminDb.coverageCalendar.create({
    data: {
      orgId: ORG, name: 'Mon–Fri 08:00–17:00', timezone: 'Europe/London',
      windows: { create: [1, 2, 3, 4, 5].map((d) => ({ dayOfWeek: d, startMinute: 480, endMinute: 1020 })) },
    },
  });

  const contract = await adminDb.contract.create({
    data: {
      orgId: ORG, clientId: client.id, reference: 'EFM-C-2027-001', name: 'Northgate hard FM',
      status: 'ACTIVE', startsOn: new Date('2027-01-01'), coverageCalendarId: calendar.id,
      sites: { create: [{ siteId: site.id }] },
      serviceLevels: {
        create: [
          { orgId: ORG, priority: 'P1_EMERGENCY', respondMinutes: 30, attendMinutes: 120, fixMinutes: 480 },
          { orgId: ORG, priority: 'P2_URGENT', respondMinutes: 60, attendMinutes: 480, fixMinutes: 1440 },
        ],
      },
    },
  });

  const lapsed = await adminDb.subcontractor.create({
    data: {
      orgId: ORG, name: 'Lapsed Lifts Ltd', isApproved: true,
      insuranceExpiresOn: new Date('2024-06-30'),
    },
  });
  const approved = await adminDb.subcontractor.create({
    data: {
      orgId: ORG, name: 'Northern Lift Services', isApproved: true,
      insuranceExpiresOn: new Date('2029-06-30'),
    },
  });

  ctx = {
    membershipId: 'm', userId: owner.id, orgId: ORG, role: 'OWNER', scopes: [],
    clientId: null, subcontractorId: null, email: owner.email,
  };

  fixture = {
    clientId: client.id, siteId: site.id, contractId: contract.id,
    certifiedUserId: certified.id, uncertifiedUserId: uncertified.id,
    fireAlarmSkillId: skill.id,
    lapsedSubcontractorId: lapsed.id, approvedSubcontractorId: approved.id,
  };
}

const run = <T>(fn: (db: TenantDb) => Promise<T>) => withTenant(ORG, fn);

beforeEach(seed);

describe('creating a job', () => {
  it('finds the contract covering the site and derives the SLA from it', async () => {
    const job = await run((db) =>
      createJob(db, ctx, {
        clientId: fixture.clientId, siteId: fixture.siteId,
        title: 'Fire alarm zone 4 fault', priority: 'P2_URGENT', slaStartAt: RAISED_AT,
      }),
    );

    expect(job.reference).toBe('EFM-J-2027-00001');

    // 60 coverage minutes from Thursday 15:00.
    expect(job.respondDueAt?.toISOString()).toBe('2027-01-14T16:00:00.000Z');
    // 480: two hours left on Thursday, then six on Friday morning.
    expect(job.attendDueAt?.toISOString()).toBe('2027-01-15T14:00:00.000Z');
    // 1440: 2h Thu + 9h Fri + 9h Mon + 4h Tue. The weekend does not count.
    expect(job.fixDueAt?.toISOString()).toBe('2027-01-19T12:00:00.000Z');

    const stored = await adminDb.job.findFirstOrThrow({ where: { id: job.id } });
    expect(stored.contractId).toBe(fixture.contractId);
    expect(stored.status).toBe('OPEN');
  });

  it('leaves targets unset where the contract has no service level for that priority', async () => {
    const job = await run((db) =>
      createJob(db, ctx, {
        clientId: fixture.clientId, siteId: fixture.siteId,
        title: 'Routine lamp change', priority: 'P4_PLANNED', slaStartAt: RAISED_AT,
      }),
    );
    expect(job.respondDueAt).toBeNull();
    expect(job.fixDueAt).toBeNull();
  });

  it('refuses a site that belongs to a different client', async () => {
    const otherClient = await adminDb.client.create({ data: { orgId: ORG, name: 'Someone Else' } });
    await expect(
      run((db) =>
        createJob(db, ctx, { clientId: otherClient.id, siteId: fixture.siteId, title: 'Wrong' }),
      ),
    ).rejects.toThrow(/does not belong/);
  });

  it('writes an audit event', async () => {
    const job = await run((db) =>
      createJob(db, ctx, { clientId: fixture.clientId, siteId: fixture.siteId, title: 'Audited' }),
    );
    const events = await adminDb.auditEvent.findMany({ where: { orgId: ORG, entityId: job.id } });
    expect(events.map((e) => e.action)).toContain('job.created');
    expect(events[0]!.actorUserId).toBe(ctx.userId);
  });
});

describe('a multi-visit job, end to end', () => {
  it('tracks attendance, clock-stops and the fix across two visits', async () => {
    const job = await run((db) =>
      createJob(db, ctx, {
        clientId: fixture.clientId, siteId: fixture.siteId,
        title: 'Fire alarm zone 4 fault', priority: 'P2_URGENT', slaStartAt: RAISED_AT,
      }),
    );

    // Acknowledged 23 minutes in: respond target met.
    await run((db) => acknowledgeJob(db, ctx, job.id, new Date('2027-01-14T15:23:00Z')));

    // ── Visit 1: attends Friday morning, finds the fault, orders a part ──────
    const visit1 = await run((db) =>
      scheduleVisit(db, ctx, {
        jobId: job.id,
        plannedStartAt: new Date('2027-01-15T09:00:00Z'),
        assignees: [{ userId: fixture.certifiedUserId, trade: 'electrician' }],
      }),
    );
    expect(visit1.sequence).toBe(1);
    expect((await adminDb.job.findFirstOrThrow({ where: { id: job.id } })).status).toBe('SCHEDULED');

    await run((db) => transitionVisit(db, ctx, visit1.id, 'DISPATCHED', new Date('2027-01-15T08:30:00Z')));
    await run((db) => transitionVisit(db, ctx, visit1.id, 'TRAVELLING', new Date('2027-01-15T08:40:00Z')));
    const arrival = await run((db) =>
      transitionVisit(db, ctx, visit1.id, 'ON_SITE', new Date('2027-01-15T09:05:00Z'), {
        latitude: 53.7965, longitude: -1.5429,
      }),
    );

    // First arrival on any visit is what satisfies the job's attend target.
    expect(arrival.jobAttendedAt?.toISOString()).toBe('2027-01-15T09:05:00.000Z');
    const afterArrival = await adminDb.job.findFirstOrThrow({ where: { id: job.id } });
    expect(afterArrival.attendedAt?.toISOString()).toBe('2027-01-15T09:05:00.000Z');
    expect(afterArrival.status).toBe('IN_PROGRESS');

    await run((db) =>
      completeVisit(db, ctx, {
        visitId: visit1.id, outcome: 'PARTS_ON_ORDER',
        outcomeNotes: 'Failed detector base in stockroom. Base ordered, 2-day lead time.',
        recommendation: 'Loop survey — third base in twelve months.',
        at: new Date('2027-01-15T10:35:00Z'),
      }),
    );

    const onHold = await adminDb.job.findFirstOrThrow({ where: { id: job.id } });
    expect(onHold.status).toBe('ON_HOLD');

    // The fix deadline moves out by the cover the wait consumes. It was Tuesday 12:00.
    expect(onHold.fixDueAt!.getTime()).toBeGreaterThan(new Date('2027-01-19T12:00:00Z').getTime());

    const stops = await adminDb.slaClockStop.findMany({ where: { orgId: ORG, jobId: job.id } });
    expect(stops).toHaveLength(1);
    expect(stops[0]!.reason).toBe('AWAITING_PARTS');

    // ── Visit 2: part arrives, returns Monday, fixes it ─────────────────────
    const visit2 = await run((db) =>
      scheduleVisit(db, ctx, {
        jobId: job.id,
        plannedStartAt: new Date('2027-01-18T09:00:00Z'),
        assignees: [{ userId: fixture.certifiedUserId, trade: 'electrician' }],
      }),
    );
    expect(visit2.sequence).toBe(2);

    await run((db) => endClockStop(db, ctx, job.id, 'AWAITING_PARTS', new Date('2027-01-18T08:00:00Z')));

    await run((db) => transitionVisit(db, ctx, visit2.id, 'DISPATCHED', new Date('2027-01-18T08:15:00Z')));
    await run((db) => transitionVisit(db, ctx, visit2.id, 'ON_SITE', new Date('2027-01-18T09:02:00Z')));
    const done = await run((db) =>
      completeVisit(db, ctx, {
        visitId: visit2.id, outcome: 'FIXED', outcomeNotes: 'Base replaced, loop tested, panel clear.',
        at: new Date('2027-01-18T10:10:00Z'),
      }),
    );
    expect(done.jobStatus).toBe('COMPLETED');

    // ── The report ──────────────────────────────────────────────────────────
    const rows = await run((db) => slaReport(db, ORG, { contractId: fixture.contractId }));
    const row = rows.find((r) => r.jobId === job.id)!;

    expect(row.respond).toBe('MET');
    expect(row.attend).toBe('MET');
    expect(row.fix).toBe('MET');
    expect(row.clockStopReasons).toEqual(['AWAITING_PARTS']);

    // Coverage minutes consumed, excluding the wait for the part:
    //   Thu 15:00–17:00 = 120, Fri 08:00–10:35 = 155, stop Fri 10:35 → Mon 08:00,
    //   Mon 08:00–10:10 = 130. The weekend and the wait are both excluded.
    expect(row.elapsedMinutes).toBe(405);

    const summary = summariseAttainment(rows);
    expect(summary.jobs).toBe(1);
    expect(summary.fix).toBe(100);
    expect(summary.breaches).toBe(0);

    const finalJob = await adminDb.job.findFirstOrThrow({ where: { id: job.id } });
    expect(finalJob.fixedAt?.toISOString()).toBe('2027-01-18T10:10:00.000Z');
    expect(finalJob.status).toBe('COMPLETED');

    const visits = await adminDb.visit.findMany({ where: { jobId: job.id }, orderBy: { sequence: 'asc' } });
    expect(visits.map((v) => v.outcome)).toEqual(['PARTS_ON_ORDER', 'FIXED']);
    expect(visits[0]!.travelStartedAt?.toISOString()).toBe('2027-01-15T08:40:00.000Z');
  });

  it('reports a breach when the fix target passes with the job unfixed', async () => {
    const job = await run((db) =>
      createJob(db, ctx, {
        clientId: fixture.clientId, siteId: fixture.siteId,
        title: 'Still broken', priority: 'P2_URGENT', slaStartAt: RAISED_AT,
      }),
    );

    const rows = await run((db) =>
      slaReport(db, ORG, { contractId: fixture.contractId }, new Date('2027-01-25T09:00:00Z')),
    );
    const row = rows.find((r) => r.jobId === job.id)!;
    expect(row.respond).toBe('BREACHED');
    expect(row.fix).toBe('BREACHED');
    expect(summariseAttainment(rows).breaches).toBe(1);
  });
});

describe('clock stops', () => {
  it('does not create a second stop for the same reason', async () => {
    const job = await run((db) =>
      createJob(db, ctx, { clientId: fixture.clientId, siteId: fixture.siteId, title: 'Access', slaStartAt: RAISED_AT }),
    );
    await run((db) => startClockStop(db, ctx, job.id, 'AWAITING_CLIENT_ACCESS', 'Shop closed'));
    await run((db) => startClockStop(db, ctx, job.id, 'AWAITING_CLIENT_ACCESS', 'Shop closed again'));

    expect(await adminDb.slaClockStop.count({ where: { jobId: job.id } })).toBe(1);
  });

  it('pushes the deadline out and returns the job to the board when it resumes', async () => {
    const job = await run((db) =>
      createJob(db, ctx, {
        clientId: fixture.clientId, siteId: fixture.siteId, title: 'Held',
        priority: 'P2_URGENT', slaStartAt: RAISED_AT,
      }),
    );
    const before = (await adminDb.job.findFirstOrThrow({ where: { id: job.id } })).fixDueAt!;

    await run((db) => startClockStop(db, ctx, job.id, 'AWAITING_CLIENT_ACCESS', undefined, new Date('2027-01-14T15:30:00Z')));
    expect((await adminDb.job.findFirstOrThrow({ where: { id: job.id } })).status).toBe('ON_HOLD');

    const after = await run((db) =>
      endClockStop(db, ctx, job.id, 'AWAITING_CLIENT_ACCESS', new Date('2027-01-15T11:30:00Z')),
    );

    // Stopped across Thu 15:30–17:00 and Fri 08:00–11:30: 90 + 210 = 300 coverage minutes.
    expect(after.fixDueAt!.getTime() - before.getTime()).toBe(300 * 60_000);
    expect((await adminDb.job.findFirstOrThrow({ where: { id: job.id } })).status).toBe('ACKNOWLEDGED');
  });
});

describe('competency enforcement', () => {
  it('refuses to close a visit when nobody attending holds the certification', async () => {
    const job = await run((db) =>
      createJob(db, ctx, { clientId: fixture.clientId, siteId: fixture.siteId, title: 'Alarm service' }),
    );
    const visit = await run((db) =>
      scheduleVisit(db, ctx, { jobId: job.id, assignees: [{ userId: fixture.uncertifiedUserId }] }),
    );
    await adminDb.task.create({
      data: {
        orgId: ORG, jobId: job.id, visitId: visit.id, title: 'Quarterly inspection and test',
        requiredSkillId: fixture.fireAlarmSkillId,
      },
    });

    await run((db) => transitionVisit(db, ctx, visit.id, 'ON_SITE', new Date('2027-01-14T10:00:00Z')));

    await expect(
      run((db) => completeVisit(db, ctx, { visitId: visit.id, outcome: 'FIXED', at: new Date('2027-01-14T11:00:00Z') })),
    ).rejects.toThrow(/Fire alarm servicing/);

    // And the visit is left open rather than half-closed.
    expect((await adminDb.visit.findFirstOrThrow({ where: { id: visit.id } })).status).toBe('ON_SITE');
  });

  it('allows closure once a certified attendee is added', async () => {
    const job = await run((db) =>
      createJob(db, ctx, { clientId: fixture.clientId, siteId: fixture.siteId, title: 'Alarm service' }),
    );
    const visit = await run((db) =>
      scheduleVisit(db, ctx, { jobId: job.id, assignees: [{ userId: fixture.uncertifiedUserId }] }),
    );
    await adminDb.task.create({
      data: {
        orgId: ORG, jobId: job.id, visitId: visit.id, title: 'Quarterly inspection and test',
        requiredSkillId: fixture.fireAlarmSkillId,
      },
    });

    await run((db) => assignToVisit(db, ctx, visit.id, { userId: fixture.certifiedUserId }));
    await run((db) => transitionVisit(db, ctx, visit.id, 'ON_SITE', new Date('2027-01-14T10:00:00Z')));

    const result = await run((db) =>
      completeVisit(db, ctx, { visitId: visit.id, outcome: 'FIXED', at: new Date('2027-01-14T11:00:00Z') }),
    );
    expect(result.jobStatus).toBe('COMPLETED');
  });

  it('does not block a visit whose tasks need no certification', async () => {
    const job = await run((db) =>
      createJob(db, ctx, { clientId: fixture.clientId, siteId: fixture.siteId, title: 'Lamp change' }),
    );
    const visit = await run((db) =>
      scheduleVisit(db, ctx, { jobId: job.id, assignees: [{ userId: fixture.uncertifiedUserId }] }),
    );
    await run((db) => transitionVisit(db, ctx, visit.id, 'ON_SITE', new Date('2027-01-14T10:00:00Z')));
    await expect(
      run((db) => completeVisit(db, ctx, { visitId: visit.id, outcome: 'FIXED' })),
    ).resolves.toBeTruthy();
  });
});

describe('assignment guards', () => {
  it('refuses a subcontractor whose insurance has lapsed', async () => {
    const job = await run((db) =>
      createJob(db, ctx, { clientId: fixture.clientId, siteId: fixture.siteId, title: 'Lift fault' }),
    );
    await expect(
      run((db) =>
        scheduleVisit(db, ctx, { jobId: job.id, assignees: [{ subcontractorId: fixture.lapsedSubcontractorId }] }),
      ),
    ).rejects.toThrow(/insurance has lapsed/);
  });

  it('refuses an unapproved subcontractor', async () => {
    const unapproved = await adminDb.subcontractor.create({
      data: { orgId: ORG, name: 'Bloke With A Van', isApproved: false },
    });
    const job = await run((db) =>
      createJob(db, ctx, { clientId: fixture.clientId, siteId: fixture.siteId, title: 'Lift fault' }),
    );
    await expect(
      run((db) => scheduleVisit(db, ctx, { jobId: job.id, assignees: [{ subcontractorId: unapproved.id }] })),
    ).rejects.toThrow(/not an approved subcontractor/);
  });

  it('accepts an approved, insured subcontractor', async () => {
    const job = await run((db) =>
      createJob(db, ctx, { clientId: fixture.clientId, siteId: fixture.siteId, title: 'Lift fault' }),
    );
    await expect(
      run((db) =>
        scheduleVisit(db, ctx, { jobId: job.id, assignees: [{ subcontractorId: fixture.approvedSubcontractorId }] }),
      ),
    ).resolves.toMatchObject({ sequence: 1 });
  });

  it('refuses someone who is not a member of this tenant', async () => {
    const outsider = await adminDb.user.create({ data: { email: 'nobody@example.com', name: 'Nobody' } });
    const job = await run((db) =>
      createJob(db, ctx, { clientId: fixture.clientId, siteId: fixture.siteId, title: 'Job' }),
    );
    await expect(
      run((db) => scheduleVisit(db, ctx, { jobId: job.id, assignees: [{ userId: outsider.id }] })),
    ).rejects.toThrow(/not an active member/);
  });
});

describe('visit transitions', () => {
  it('refuses to complete a visit nobody attended', async () => {
    // That is an ABORTED visit, not a completed one, and conflating the two is how
    // attendance figures and no-access reporting stop being trustworthy.
    const job = await run((db) =>
      createJob(db, ctx, { clientId: fixture.clientId, siteId: fixture.siteId, title: 'Job' }),
    );
    const visit = await run((db) => scheduleVisit(db, ctx, { jobId: job.id }));

    await expect(run((db) => transitionVisit(db, ctx, visit.id, 'COMPLETED'))).rejects.toThrow(
      /cannot go from PLANNED to COMPLETED/,
    );
  });

  it('lets an engineer drive straight to site without being dispatched', async () => {
    const job = await run((db) =>
      createJob(db, ctx, { clientId: fixture.clientId, siteId: fixture.siteId, title: 'Job' }),
    );
    const visit = await run((db) => scheduleVisit(db, ctx, { jobId: job.id }));

    const arrival = await run((db) =>
      transitionVisit(db, ctx, visit.id, 'ON_SITE', new Date('2027-01-14T10:00:00Z')),
    );
    expect(arrival.jobAttendedAt?.toISOString()).toBe('2027-01-14T10:00:00.000Z');
  });

  it('is idempotent, so a retried offline mutation is harmless', async () => {
    const job = await run((db) =>
      createJob(db, ctx, { clientId: fixture.clientId, siteId: fixture.siteId, title: 'Job' }),
    );
    const visit = await run((db) => scheduleVisit(db, ctx, { jobId: job.id }));

    const first = new Date('2027-01-14T10:00:00Z');
    await run((db) => transitionVisit(db, ctx, visit.id, 'ON_SITE', first));
    await run((db) => transitionVisit(db, ctx, visit.id, 'ON_SITE', new Date('2027-01-14T10:30:00Z')));

    // The second call must not move the arrival time later — that would silently rewrite
    // the evidence the attend target is judged on.
    expect((await adminDb.visit.findFirstOrThrow({ where: { id: visit.id } })).arrivedAt?.toISOString())
      .toBe(first.toISOString());
  });
});

describe('cancelling', () => {
  it('aborts unstarted visits with the job', async () => {
    const job = await run((db) =>
      createJob(db, ctx, { clientId: fixture.clientId, siteId: fixture.siteId, title: 'Job' }),
    );
    const visit = await run((db) => scheduleVisit(db, ctx, { jobId: job.id }));

    await run((db) => cancelJob(db, ctx, job.id, 'Client withdrew the request'));

    expect((await adminDb.job.findFirstOrThrow({ where: { id: job.id } })).status).toBe('CANCELLED');
    expect((await adminDb.visit.findFirstOrThrow({ where: { id: visit.id } })).status).toBe('ABORTED');
  });

  it('refuses to cancel an invoiced job', async () => {
    const job = await run((db) =>
      createJob(db, ctx, { clientId: fixture.clientId, siteId: fixture.siteId, title: 'Job' }),
    );
    await adminDb.job.update({ where: { id: job.id }, data: { status: 'INVOICED' } });

    await expect(run((db) => cancelJob(db, ctx, job.id, 'Oops'))).rejects.toThrow(/credit note/);
  });
});
