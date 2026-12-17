import { beforeAll, describe, expect, it } from 'vitest';
import type { RequestContext } from '../../src/server/auth';
import { adminDb, withTenant, type TenantDb } from '../../src/server/db';
import { getEvidenceFile, getJobEvidence } from '../../src/server/queries/evidence';
import { ROLE_PERMISSIONS, type Role } from '@cafm/domain/permissions';

/**
 * Who may see a photograph.
 *
 * Evidence is the part of this system a client argues with and an auditor relies on, and
 * it is also the part most likely to show the inside of somebody else's building. RLS
 * pins the tenant; everything narrower — a client seeing only their own estate, a
 * subcontractor only what they were given, an engineer only what they attended — is this
 * query's job, and it cannot be checked by reading it.
 */

const ORG = '11111111-1111-1111-1111-111111111111';
const OTHER_ORG = '22222222-2222-2222-2222-222222222222';
const NOW = new Date('2026-12-17T09:00:00Z');

let fixture: {
  northgateJobId: string;
  westfieldJobId: string;
  rivalJobId: string;
  northgateClientId: string;
  brightwellId: string;
  daveUserId: string;
  samUserId: string;
  /** On the Northgate job: one against the visit, one against a task, one job-wide. */
  northgateEvidenceIds: string[];
  westfieldEvidenceId: string;
  rivalEvidenceId: string;
};

async function seed() {
  await adminDb.$executeRawUnsafe('TRUNCATE organisation, "user" RESTART IDENTITY CASCADE');

  await adminDb.organisation.createMany({
    data: [
      { id: ORG, slug: 'entirefm', name: 'EntireFM', status: 'ACTIVE', refPrefix: 'EFM' },
      { id: OTHER_ORG, slug: 'rival-fm', name: 'Rival FM', status: 'ACTIVE', refPrefix: 'RFM' },
    ],
  });

  const dave = await adminDb.user.create({
    data: { email: 'dave@entirefm.co.uk', name: 'Dave Mills' },
  });
  const sam = await adminDb.user.create({
    data: { email: 'sam@entirefm.co.uk', name: 'Sam Okafor' },
  });
  // Both hold a membership, because an engineer without one cannot sign in — and because
  // the `user` policy only shows an identity to a tenant that it is a member of, so an
  // uploader with no membership comes back nameless rather than missing.
  await adminDb.membership.createMany({
    data: [
      { orgId: ORG, userId: dave.id, role: 'ENGINEER', joinedAt: new Date() },
      { orgId: ORG, userId: sam.id, role: 'ENGINEER', joinedAt: new Date() },
    ],
  });

  const brightwell = await adminDb.subcontractor.create({
    data: { orgId: ORG, name: 'Brightwell Lift Services', trades: ['lift-engineer'] },
  });

  let reference = 0;
  const makeClientSiteJob = async (orgId: string, name: string) => {
    const client = await adminDb.client.create({ data: { orgId, name } });
    const site = await adminDb.site.create({
      data: {
        orgId, clientId: client.id, name: `${name} site`,
        addressLine1: '1 Test Street', postcode: 'AB1 2CD',
      },
    });
    const job = await adminDb.job.create({
      data: {
        orgId, clientId: client.id, siteId: site.id,
        reference: `REF-${String(++reference).padStart(5, '0')}`,
        title: `${name} fire alarm fault`,
        priority: 'P2_URGENT', status: 'OPEN', slaStartAt: NOW,
      },
    });
    return { client, site, job };
  };

  const northgate = await makeClientSiteJob(ORG, 'Northgate Retail');
  const westfield = await makeClientSiteJob(ORG, 'Westfield Estates');
  const rival = await makeClientSiteJob(OTHER_ORG, 'Rival Client');

  // Dave attended Northgate; Brightwell was given Westfield. Sam attended neither.
  const northgateVisit = await adminDb.visit.create({
    data: { orgId: ORG, jobId: northgate.job.id, sequence: 1, status: 'COMPLETED' },
  });
  await adminDb.visitAssignment.create({
    data: { orgId: ORG, visitId: northgateVisit.id, userId: dave.id, isPrimary: true },
  });
  const northgateTask = await adminDb.task.create({
    data: {
      orgId: ORG, jobId: northgate.job.id, visitId: northgateVisit.id,
      sequence: 1, title: 'Replace detector head',
    },
  });

  const westfieldVisit = await adminDb.visit.create({
    data: { orgId: ORG, jobId: westfield.job.id, sequence: 1, status: 'PLANNED' },
  });
  await adminDb.visitAssignment.create({
    data: {
      orgId: ORG, visitId: westfieldVisit.id, subcontractorId: brightwell.id, isPrimary: true,
    },
  });

  let photo = 0;
  const addPhoto = async (
    orgId: string,
    where: { jobId?: string; visitId?: string; taskId?: string },
    over: { uploadedByUserId?: string; caption?: string; capturedAt?: Date } = {},
  ) => {
    photo += 1;
    return adminDb.evidence.create({
      data: {
        orgId,
        kind: 'PHOTO',
        storageKey: `evidence/${orgId}/photo-${photo}.jpg`,
        filename: `photo-${photo}.jpg`,
        mimeType: 'image/jpeg',
        sizeBytes: 512_000,
        capturedAt: over.capturedAt ?? new Date(NOW.getTime() + photo * 60_000),
        ...where,
        ...(over.uploadedByUserId ? { uploadedByUserId: over.uploadedByUserId } : {}),
        ...(over.caption ? { caption: over.caption } : {}),
      },
    });
  };

  // Three routes to the same job, which is the point: a row may hang off the job, the
  // visit or the task, and all three have to resolve to the same visibility answer.
  const viaJob = await addPhoto(ORG, { jobId: northgate.job.id }, {
    uploadedByUserId: dave.id, caption: 'Panel on arrival',
  });
  const viaVisit = await addPhoto(ORG, { visitId: northgateVisit.id });
  const viaTask = await addPhoto(ORG, { taskId: northgateTask.id });

  const westfieldPhoto = await addPhoto(ORG, { jobId: westfield.job.id });
  const rivalPhoto = await addPhoto(OTHER_ORG, { jobId: rival.job.id });

  fixture = {
    northgateJobId: northgate.job.id,
    westfieldJobId: westfield.job.id,
    rivalJobId: rival.job.id,
    northgateClientId: northgate.client.id,
    brightwellId: brightwell.id,
    daveUserId: dave.id,
    samUserId: sam.id,
    northgateEvidenceIds: [viaJob.id, viaVisit.id, viaTask.id],
    westfieldEvidenceId: westfieldPhoto.id,
    rivalEvidenceId: rivalPhoto.id,
  };
}

beforeAll(seed);

function context(over: Partial<RequestContext> & { role: Role }): RequestContext {
  return {
    membershipId: 'membership-1',
    userId: fixture.daveUserId,
    orgId: ORG,
    scopes: [],
    clientId: null,
    subcontractorId: null,
    email: 'someone@entirefm.co.uk',
    ...over,
  };
}

const run = <T>(fn: (db: TenantDb) => Promise<T>, orgId = ORG) => withTenant(orgId, fn);

describe('what an office role sees', () => {
  it('finds every route to a job: its own, its visits and its tasks', async () => {
    const items = await run((db) =>
      getJobEvidence(db, context({ role: 'OPERATIONS' }), fixture.northgateJobId),
    );
    expect(items.map((item) => item.id).sort()).toEqual(
      [...fixture.northgateEvidenceIds].sort(),
    );
  });

  it('describes a photograph well enough to file it', async () => {
    const items = await run((db) =>
      getJobEvidence(db, context({ role: 'OPERATIONS' }), fixture.northgateJobId),
    );
    const first = items[0];
    expect(first).toMatchObject({
      kind: 'PHOTO',
      mimeType: 'image/jpeg',
      caption: 'Panel on arrival',
      uploadedByName: 'Dave Mills',
    });
    // Taken-at order, which is the order the engineer worked in.
    expect(items.map((item) => item.capturedAt?.getTime() ?? 0)).toEqual(
      [...items.map((item) => item.capturedAt?.getTime() ?? 0)].sort((a, b) => a - b),
    );
  });

  it('never returns another job, even one in the same tenant', async () => {
    const items = await run((db) =>
      getJobEvidence(db, context({ role: 'OPERATIONS' }), fixture.northgateJobId),
    );
    expect(items.map((item) => item.id)).not.toContain(fixture.westfieldEvidenceId);
  });

  it('never crosses a tenant boundary', async () => {
    const items = await run((db) =>
      getJobEvidence(db, context({ role: 'OPERATIONS' }), fixture.rivalJobId),
    );
    expect(items).toEqual([]);
  });
});

describe('what a narrowed role sees', () => {
  it('shows an engineer the job they attended', async () => {
    const items = await run((db) =>
      getJobEvidence(
        db,
        context({ role: 'ENGINEER', userId: fixture.daveUserId }),
        fixture.northgateJobId,
      ),
    );
    expect(items).toHaveLength(3);
  });

  it('shows an engineer nothing on a job they did not attend', async () => {
    const items = await run((db) =>
      getJobEvidence(
        db,
        context({ role: 'ENGINEER', userId: fixture.samUserId }),
        fixture.northgateJobId,
      ),
    );
    expect(items).toEqual([]);
  });

  it('shows a client only its own estate', async () => {
    const own = context({ role: 'CLIENT', clientId: fixture.northgateClientId });

    expect(await run((db) => getJobEvidence(db, own, fixture.northgateJobId))).toHaveLength(3);
    expect(await run((db) => getJobEvidence(db, own, fixture.westfieldJobId))).toEqual([]);
  });

  it('shows a client membership with no client attached nothing at all', async () => {
    const items = await run((db) =>
      getJobEvidence(db, context({ role: 'CLIENT', clientId: null }), fixture.northgateJobId),
    );
    expect(items).toEqual([]);
  });

  it('shows a subcontractor only the work it was given', async () => {
    const brightwell = context({
      role: 'SUBCONTRACTOR',
      subcontractorId: fixture.brightwellId,
    });

    expect(await run((db) => getJobEvidence(db, brightwell, fixture.westfieldJobId))).toHaveLength(1);
    expect(await run((db) => getJobEvidence(db, brightwell, fixture.northgateJobId))).toEqual([]);
  });
});

describe('fetching the bytes', () => {
  it('hands back the storage key for a row the caller may read', async () => {
    const id = fixture.northgateEvidenceIds[0]!;
    const found = await run((db) =>
      getEvidenceFile(db, context({ role: 'OPERATIONS' }), id),
    );
    expect(found?.storageKey).toContain(`evidence/${ORG}/`);
    expect(found?.mimeType).toBe('image/jpeg');
  });

  it('refuses a row the caller may not read, by id', async () => {
    // The id is a real one and guessing is not the attack — holding it is. An engineer
    // who was sent a link to a job they never attended must still get nothing.
    const id = fixture.northgateEvidenceIds[0]!;
    const found = await run((db) =>
      getEvidenceFile(db, context({ role: 'ENGINEER', userId: fixture.samUserId }), id),
    );
    expect(found).toBeNull();
  });

  it('refuses a row in another tenant, by id', async () => {
    const found = await run((db) =>
      getEvidenceFile(db, context({ role: 'OWNER' }), fixture.rivalEvidenceId),
    );
    expect(found).toBeNull();
  });
});

describe('who holds evidence.read', () => {
  it('is granted to the roles that have to look at the work, and withheld from none that do', () => {
    for (const role of [
      'OWNER', 'ADMIN', 'OPERATIONS', 'FINANCE', 'ENGINEER', 'SUBCONTRACTOR',
      'CLIENT', 'AUDITOR',
    ] as const) {
      expect(ROLE_PERMISSIONS[role]).toContain('evidence.read');
    }
  });
});
