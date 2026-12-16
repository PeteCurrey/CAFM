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
