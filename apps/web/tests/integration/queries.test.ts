import { beforeAll, describe, expect, it } from 'vitest';
import { adminDb, withTenant } from '../../src/server/db';
import type { RequestContext } from '../../src/server/auth';
import { createJob } from '../../src/server/services/jobs';
import { scheduleVisit } from '../../src/server/services/visits';
import { getJobDetail, jobStatusCounts, listJobs } from '../../src/server/queries/jobs';

/**
 * Role narrowing in the read layer.
 *
 * Row-level security pins the tenant; it cannot express "only the visits assigned to me".
 * These tests cover the part that has to be composed into the query, which is therefore
 * the part that can be forgotten.
 */

const ORG = '11111111-1111-1111-1111-111111111111';

const base = {
  membershipId: 'm', orgId: ORG, scopes: [], clientId: null, subcontractorId: null,
};

let owner: RequestContext;
let engineerDave: RequestContext;
let engineerSam: RequestContext;
let clientUser: RequestContext;
let ids: { daveJobId: string; samJobId: string; unassignedJobId: string; otherClientJobId: string };

beforeAll(async () => {
  await adminDb.$executeRawUnsafe('TRUNCATE organisation, "user" RESTART IDENTITY CASCADE');
  await adminDb.organisation.create({
    data: { id: ORG, slug: 'entirefm', name: 'EntireFM', status: 'ACTIVE', refPrefix: 'EFM' },
  });

  const mk = async (email: string, name: string, role: RequestContext['role'], extra: Record<string, unknown> = {}) => {
    const user = await adminDb.user.create({ data: { email, name } });
    await adminDb.membership.create({
      data: { orgId: ORG, userId: user.id, role, joinedAt: new Date(), ...extra },
    });
    return { ...base, userId: user.id, role, email, ...extra } as RequestContext;
  };

  owner = await mk('pete@entirefm.co.uk', 'Pete Currey', 'OWNER');
  engineerDave = await mk('dave@entirefm.co.uk', 'Dave Mills', 'ENGINEER');
  engineerSam = await mk('sam@entirefm.co.uk', 'Sam Okafor', 'ENGINEER');

  const northgate = await adminDb.client.create({ data: { orgId: ORG, name: 'Northgate Retail' } });
  const otherClient = await adminDb.client.create({ data: { orgId: ORG, name: 'Southbank Offices' } });

  clientUser = await mk('alex@northgate.example', 'Alex Reid', 'CLIENT', { clientId: northgate.id });

  const site = await adminDb.site.create({
    data: { orgId: ORG, clientId: northgate.id, name: 'Leeds Central', addressLine1: '42 Briggate', postcode: 'LS1 6ER' },
  });
  const otherSite = await adminDb.site.create({
    data: { orgId: ORG, clientId: otherClient.id, name: 'Southbank HQ', addressLine1: '1 Riverside', postcode: 'SE1 9GF' },
  });

  const made = await withTenant(ORG, async (db) => {
    const daveJob = await createJob(db, owner, {
      clientId: northgate.id, siteId: site.id, title: "Dave's job", priority: 'P2_URGENT',
    });
    await scheduleVisit(db, owner, { jobId: daveJob.id, assignees: [{ userId: engineerDave.userId }] });

    const samJob = await createJob(db, owner, {
      clientId: northgate.id, siteId: site.id, title: "Sam's job", priority: 'P3_ROUTINE',
    });
    await scheduleVisit(db, owner, { jobId: samJob.id, assignees: [{ userId: engineerSam.userId }] });

    const unassigned = await createJob(db, owner, {
      clientId: northgate.id, siteId: site.id, title: 'Nobody assigned yet',
    });

    const other = await createJob(db, owner, {
      clientId: otherClient.id, siteId: otherSite.id, title: 'Different client',
    });

    return {
      daveJobId: daveJob.id, samJobId: samJob.id,
      unassignedJobId: unassigned.id, otherClientJobId: other.id,
    };
  });

  ids = made;
});

const list = (ctx: RequestContext, filters = {}) =>
  withTenant(ORG, (db) => listJobs(db, ctx, filters));

describe('listJobs', () => {
  it('shows an owner every job in the tenant', async () => {
    const { rows, total } = await list(owner);
    expect(total).toBe(4);
    expect(new Set(rows.map((r) => r.title))).toEqual(new Set([
      'Different client', "Dave's job", 'Nobody assigned yet', "Sam's job",
    ]));
  });

  it('shows an engineer only the jobs they are assigned to', async () => {
    const { rows } = await list(engineerDave);
    expect(rows.map((r) => r.title)).toEqual(["Dave's job"]);
  });

  it('does not show one engineer another engineer\'s work', async () => {
    const { rows } = await list(engineerSam);
    expect(rows.map((r) => r.title)).toEqual(["Sam's job"]);
  });

  it('shows a client user only their own client\'s jobs', async () => {
    const { rows } = await list(clientUser);
    expect(new Set(rows.map((r) => r.title))).toEqual(new Set([
      "Dave's job", 'Nobody assigned yet', "Sam's job",
    ]));
    expect(rows.map((r) => r.title)).not.toContain('Different client');
  });

  it('carries the engineer on the next visit', async () => {
    const { rows } = await list(owner);
    const daveJob = rows.find((r) => r.title === "Dave's job")!;
    expect(daveJob.engineerNames).toEqual(['Dave Mills']);
    expect(daveJob.visitCount).toBe(1);
  });

  it('orders by the soonest deadline, so what is about to go wrong is first', async () => {
    const { rows } = await list(owner);
    const withDeadlines = rows.filter((r) => r.fixDueAt);
    const times = withDeadlines.map((r) => r.fixDueAt!.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it('filters by status and by free text', async () => {
    const scheduled = await list(owner, { status: ['SCHEDULED'] });
    expect(scheduled.rows).toHaveLength(2);

    const searched = await list(owner, { search: 'southbank' });
    expect(searched.rows.map((r) => r.title)).toEqual(['Different client']);
  });

  it('counts only what the caller may see', async () => {
    const asOwner = await withTenant(ORG, (db) => jobStatusCounts(db, owner));
    const asEngineer = await withTenant(ORG, (db) => jobStatusCounts(db, engineerDave));
    expect(asOwner.openTotal).toBe(4);
    expect(asEngineer.openTotal).toBe(1);
  });
});

describe('getJobDetail', () => {
  it('returns null for a job the caller may not see, rather than leaking its existence', async () => {
    const detail = await withTenant(ORG, (db) => getJobDetail(db, engineerDave, ids.samJobId));
    expect(detail).toBeNull();
  });

  it('returns null for another client\'s job to a client user', async () => {
    const detail = await withTenant(ORG, (db) => getJobDetail(db, clientUser, ids.otherClientJobId));
    expect(detail).toBeNull();
  });

  it('gives the owner the full record including the activity trail', async () => {
    const detail = await withTenant(ORG, (db) => getJobDetail(db, owner, ids.daveJobId));
    expect(detail?.reference).toMatch(/^EFM-J-/);
    expect(detail?.visits).toHaveLength(1);
    expect(detail?.visits[0]!.attendees).toEqual(['Dave Mills']);
    expect(detail?.activity.map((a) => a.action)).toContain('job.created');
  });

  it('withholds the activity trail from roles that may not read the audit log', async () => {
    const detail = await withTenant(ORG, (db) => getJobDetail(db, engineerDave, ids.daveJobId));
    expect(detail).not.toBeNull();
    expect(detail!.activity).toEqual([]);
  });

  it('gives an engineer their own job', async () => {
    const detail = await withTenant(ORG, (db) => getJobDetail(db, engineerDave, ids.daveJobId));
    expect(detail?.title).toBe("Dave's job");
  });

  it('does not show an unassigned job to an engineer', async () => {
    const detail = await withTenant(ORG, (db) => getJobDetail(db, engineerDave, ids.unassignedJobId));
    expect(detail).toBeNull();
  });
});

/**
 * The SLA warning on the jobs list.
 *
 * `slaState` can only say AT_RISK if it is told how big the window was. `listJobs` and
 * `getJobDetail` once left that argument out, so the "at risk or breached" filter could only
 * ever show jobs that had already breached: the headline feature, quietly not working. These
 * tests need a job under a contract with a service level, which the setup above does not
 * create, so they have a tenant of their own.
 *
 * Every instant is derived from the job's own stored deadlines and handed to the query as
 * `now`, so nothing here depends on when the suite runs.
 */

const SLA_ORG = '44444444-4444-4444-4444-444444444444';
const MINUTE_MS = 60_000;

describe('SLA state on the jobs list', () => {
  let slaOwner: RequestContext;
  let urgent: { id: string; slaStartAt: Date; respondDueAt: Date; attendDueAt: Date; fixDueAt: Date };
  let emergency: { id: string; fixDueAt: Date };
  let routine: { id: string };

  const minutesBefore = (instant: Date, minutes: number) => new Date(instant.getTime() - minutes * MINUTE_MS);
  const slaList = (filters = {}, now?: Date) =>
    withTenant(SLA_ORG, (db) => listJobs(db, slaOwner, filters, now));
  const slaDetail = (jobId: string, now: Date) =>
    withTenant(SLA_ORG, (db) => getJobDetail(db, slaOwner, jobId, now));

  beforeAll(async () => {
    await adminDb.organisation.create({
      data: { id: SLA_ORG, slug: 'sla-tenant', name: 'SLA Tenant', status: 'ACTIVE', refPrefix: 'SLA' },
    });

    const user = await adminDb.user.create({ data: { email: 'owner@sla-tenant.example', name: 'Sla Owner' } });
    await adminDb.membership.create({
      data: { orgId: SLA_ORG, userId: user.id, role: 'OWNER', joinedAt: new Date() },
    });
    slaOwner = { ...base, orgId: SLA_ORG, userId: user.id, role: 'OWNER', email: 'owner@sla-tenant.example' } as RequestContext;

    const client = await adminDb.client.create({ data: { orgId: SLA_ORG, name: 'Eastgate Logistics' } });
    const site = await adminDb.site.create({
      data: { orgId: SLA_ORG, clientId: client.id, name: 'Eastgate Depot', addressLine1: '7 Dock Road', postcode: 'M1 1AA' },
    });

    // Monday to Friday, 08:00–17:00: the ordinary hard-FM contract, so deadlines are real
    // coverage arithmetic and not wall-clock.
    const calendar = await adminDb.coverageCalendar.create({
      data: {
        orgId: SLA_ORG,
        name: 'Business hours',
        timezone: 'Europe/London',
        windows: {
          create: [1, 2, 3, 4, 5].map((dayOfWeek) => ({ dayOfWeek, startMinute: 8 * 60, endMinute: 17 * 60 })),
        },
      },
    });

    const contract = await adminDb.contract.create({
      data: {
        orgId: SLA_ORG,
        clientId: client.id,
        reference: 'SLA-C-0001',
        name: 'Eastgate hard FM',
        status: 'ACTIVE',
        startsOn: new Date('2026-01-01'),
        coverageCalendarId: calendar.id,
        sites: { create: [{ siteId: site.id }] },
        serviceLevels: {
          create: [
            { orgId: SLA_ORG, priority: 'P1_EMERGENCY', respondMinutes: 30, attendMinutes: null, fixMinutes: 480 },
            { orgId: SLA_ORG, priority: 'P2_URGENT', respondMinutes: 60, attendMinutes: 480, fixMinutes: 1440 },
            { orgId: SLA_ORG, priority: 'P3_ROUTINE', respondMinutes: 240, attendMinutes: 2400, fixMinutes: 4800 },
          ],
        },
      },
    });

    // A fixed start in the past (a Monday morning, UTC is London in January), so the stored
    // deadlines are the same whenever the suite runs.
    const slaStartAt = new Date('2026-01-12T09:00:00Z');

    await withTenant(SLA_ORG, async (db) => {
      const common = { clientId: client.id, siteId: site.id, contractId: contract.id, slaStartAt };

      const u = await createJob(db, slaOwner, { ...common, title: 'Boiler failure', priority: 'P2_URGENT' });
      urgent = {
        id: u.id, slaStartAt,
        respondDueAt: u.respondDueAt!, attendDueAt: u.attendDueAt!, fixDueAt: u.fixDueAt!,
      };

      // Only a fix target, so nothing about it can be breached until the fix deadline.
      const e = await createJob(db, slaOwner, {
        ...common, title: 'Water ingress', priority: 'P1_EMERGENCY',
        slaStartAt: new Date('2026-01-13T09:00:00Z'),
      });
      emergency = { id: e.id, fixDueAt: e.fixDueAt! };

      const r = await createJob(db, slaOwner, { ...common, title: 'Dripping tap', priority: 'P3_ROUTINE' });
      routine = { id: r.id };
    });
  });

  it('gives the jobs their deadlines from the contract, which is what the rest depends on', () => {
    expect(urgent.fixDueAt.getTime()).toBeGreaterThan(urgent.attendDueAt.getTime());
    expect(urgent.attendDueAt.getTime()).toBeGreaterThan(urgent.respondDueAt.getTime());
    expect(urgent.respondDueAt.toISOString()).toBe('2026-01-12T10:00:00.000Z');
  });

  it('reads AT_RISK for a job inside the last fifth of its fix window', async () => {
    // The fix window is 1,440 minutes; a fifth is 288. Ten percent left is well inside it.
    const now = minutesBefore(urgent.fixDueAt, 144);
    const { rows } = await slaList({}, now);
    expect(rows.find((r) => r.id === urgent.id)!.fixState).toBe('AT_RISK');
  });

  it('reads PENDING for the same job earlier in its window', async () => {
    // Before the fix both this and the case above returned PENDING, because the window
    // size never reached slaState. This is the assertion that pins it.
    const now = minutesBefore(urgent.fixDueAt, 864);
    const { rows } = await slaList({}, now);
    expect(rows.find((r) => r.id === urgent.id)!.fixState).toBe('PENDING');
  });

  it('switches from PENDING to AT_RISK exactly at the last fifth of the window', async () => {
    const justOutside = await slaList({}, minutesBefore(urgent.fixDueAt, 289));
    const justInside = await slaList({}, minutesBefore(urgent.fixDueAt, 288));
    expect(justOutside.rows.find((r) => r.id === urgent.id)!.fixState).toBe('PENDING');
    expect(justInside.rows.find((r) => r.id === urgent.id)!.fixState).toBe('AT_RISK');
  });

  it('warns about attendance on its own window, not the fix window', async () => {
    // Forty-eight minutes before the attend deadline is inside the last fifth of 480, and
    // a long way outside the last fifth of the fix window.
    const now = minutesBefore(urgent.attendDueAt, 48);
    const row = (await slaList({}, now)).rows.find((r) => r.id === urgent.id)!;
    expect(row.attendState).toBe('AT_RISK');
    expect(row.fixState).toBe('PENDING');
  });

  it('reads BREACHED once the deadline has passed, whatever the window', async () => {
    const now = new Date(urgent.fixDueAt.getTime() + MINUTE_MS);
    const row = (await slaList({}, now)).rows.find((r) => r.id === urgent.id)!;
    expect(row.fixState).toBe('BREACHED');
    expect(row.attendState).toBe('BREACHED');
  });

  it('returns a job in its last fifth under atRiskOnly, and not one that is comfortably on time', async () => {
    const now = minutesBefore(urgent.fixDueAt, 144);
    const { rows } = await slaList({ atRiskOnly: true }, now);
    const found = rows.map((r) => r.id);
    expect(found).toContain(urgent.id);
    expect(found).not.toContain(routine.id);
  });

  it('warns under atRiskOnly before anything has breached', async () => {
    // The emergency job has no attend target, so at ten percent of its fix window left it
    // is at risk and nothing at all is breached on it. Before the fix this filter returned
    // nothing until the deadline had gone.
    const now = minutesBefore(emergency.fixDueAt, 48);
    const { rows } = await slaList({ atRiskOnly: true }, now);
    const row = rows.find((r) => r.id === emergency.id);
    expect(row).toBeDefined();
    expect(row!.attendState).toBe('NOT_APPLICABLE');
    expect(row!.fixState).toBe('AT_RISK');
    expect(rows.map((r) => r.id)).not.toContain(routine.id);
  });

  it('returns nothing under atRiskOnly while every job has time in hand', async () => {
    const now = new Date(urgent.slaStartAt.getTime() + MINUTE_MS);
    const { rows } = await slaList({ atRiskOnly: true }, now);
    expect(rows).toEqual([]);
  });

  it('reports respond, attend and fix states on the detail view, each against its own window', async () => {
    // Ten percent of each window left, in turn.
    const respondAtRisk = (await slaDetail(urgent.id, minutesBefore(urgent.respondDueAt, 6)))!.sla;
    expect([respondAtRisk.respondState, respondAtRisk.attendState, respondAtRisk.fixState])
      .toEqual(['AT_RISK', 'PENDING', 'PENDING']);

    const attendAtRisk = (await slaDetail(urgent.id, minutesBefore(urgent.attendDueAt, 48)))!.sla;
    expect([attendAtRisk.respondState, attendAtRisk.attendState, attendAtRisk.fixState])
      .toEqual(['BREACHED', 'AT_RISK', 'PENDING']);

    const fixAtRisk = (await slaDetail(urgent.id, minutesBefore(urgent.fixDueAt, 144)))!.sla;
    expect([fixAtRisk.respondState, fixAtRisk.attendState, fixAtRisk.fixState])
      .toEqual(['BREACHED', 'BREACHED', 'AT_RISK']);
  });

  it('reports PENDING on the detail view with time in hand, and BREACHED after the deadline', async () => {
    const early = (await slaDetail(urgent.id, new Date(urgent.slaStartAt.getTime() + MINUTE_MS)))!.sla;
    expect([early.respondState, early.attendState, early.fixState])
      .toEqual(['PENDING', 'PENDING', 'PENDING']);

    const late = (await slaDetail(urgent.id, new Date(urgent.fixDueAt.getTime() + MINUTE_MS)))!.sla;
    expect([late.respondState, late.attendState, late.fixState])
      .toEqual(['BREACHED', 'BREACHED', 'BREACHED']);
  });
});
