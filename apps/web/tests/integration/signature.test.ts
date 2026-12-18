import { beforeEach, describe, expect, it } from 'vitest';
import { signaturePng } from '@cafm/domain/signature';
import { adminDb, withTenant, type TenantDb } from '../../src/server/db';
import type { RequestContext } from '../../src/server/auth';
import { createJob } from '../../src/server/services/jobs';
import {
  completeVisit,
  scheduleVisit,
  signVisit,
  transitionVisit,
} from '../../src/server/services/visits';
import { DomainError } from '../../src/server/services/jobs';

/**
 * Signing a visit off.
 *
 * What is being protected is the meaning of the signature, so the tests are about the
 * claims it makes rather than about the plumbing: that it cannot be attached to an
 * attendance nobody made, that a handset replaying yesterday's queue does not restamp
 * the time the client signed, and that recapturing a smudged signature leaves the first
 * one in the record rather than erasing it.
 */

const ORG = '11111111-1111-1111-1111-111111111111';
const OTHER_ORG = '22222222-2222-2222-2222-222222222222';

const SIGNED_AT = new Date('2027-01-14T16:20:00Z');

let ctx: RequestContext;
let fixture: { jobId: string; visitId: string; plannedVisitId: string };

/** A real signature, rendered by the same code the handset runs. */
function aSignature(): { storageKey: string; filename: string; mimeType: string; sizeBytes: number } {
  const stroke = Array.from({ length: 60 }, (_, i) => ({
    x: 20 + i * 4,
    y: 50 + Math.sin(i / 4) * 18,
  }));
  const bytes = signaturePng([stroke], { width: 300, height: 100 });
  return {
    storageKey: 'evidence/11111111-1111-1111-1111-111111111111/signature-aaa.png',
    filename: 'signature.png',
    mimeType: 'image/png',
    sizeBytes: bytes.byteLength,
  };
}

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
  await adminDb.membership.create({
    data: { orgId: ORG, userId: dave.id, role: 'ENGINEER', joinedAt: new Date() },
  });

  const client = await adminDb.client.create({ data: { orgId: ORG, name: 'Northgate Retail' } });
  const site = await adminDb.site.create({
    data: {
      orgId: ORG, clientId: client.id, name: 'Sheffield Meadowhall',
      addressLine1: 'Unit 42', postcode: 'S9 1EP',
    },
  });

  ctx = {
    membershipId: 'm', userId: dave.id, orgId: ORG, role: 'ENGINEER', scopes: [],
    clientId: null, subcontractorId: null, email: dave.email,
  };

  const made = await withTenant(ORG, async (db) => {
    const job = await createJob(db, ctx, {
      clientId: client.id, siteId: site.id,
      title: 'Chiller 2 high-pressure lockout', priority: 'P2_URGENT',
      slaStartAt: new Date('2027-01-14T09:00:00Z'),
    });

    const attended = await scheduleVisit(db, ctx, {
      jobId: job.id,
      assignees: [{ userId: ctx.userId }],
    });
    await transitionVisit(
      db, ctx, attended.id, 'ON_SITE', new Date('2027-01-14T10:00:00Z'),
    );

    const planned = await scheduleVisit(db, ctx, {
      jobId: job.id,
      assignees: [{ userId: ctx.userId }],
    });

    return { jobId: job.id, visitId: attended.id, plannedVisitId: planned.id };
  });

  fixture = made;
}

const run = <T>(fn: (db: TenantDb) => Promise<T>, orgId = ORG) => withTenant(orgId, fn);
const sign = (over: Partial<Parameters<typeof signVisit>[2]> = {}) =>
  run((db) =>
    signVisit(db, ctx, {
      visitId: fixture.visitId,
      signedByName: 'A. Okonkwo',
      signedByRole: 'Store Manager',
      ...aSignature(),
      at: SIGNED_AT,
      ...over,
    }),
  );

beforeEach(seed);

describe('signing a visit', () => {
  it('records the signer against the visit and files the image as evidence', async () => {
    const { evidenceId, replayed } = await sign();
    expect(replayed).toBe(false);

    const visit = await adminDb.visit.findUniqueOrThrow({ where: { id: fixture.visitId } });
    expect(visit.signedByName).toBe('A. Okonkwo');
    expect(visit.signedByRole).toBe('Store Manager');
    expect(visit.signedAt).toEqual(SIGNED_AT);
    expect(visit.signatureEvidenceId).toBe(evidenceId);

    const evidence = await adminDb.evidence.findUniqueOrThrow({ where: { id: evidenceId } });
    expect(evidence.kind).toBe('SIGNATURE');
    expect(evidence.mimeType).toBe('image/png');
    expect(evidence.visitId).toBe(fixture.visitId);
    expect(evidence.uploadedByUserId).toBe(ctx.userId);
    // The signer's name is on the evidence row too, so the file is identifiable on its
    // own — an export of the evidence table is a thing an auditor asks for.
    expect(evidence.caption).toBe('A. Okonkwo');
  });

  it('trims the name, and refuses one that is only spaces', async () => {
    await sign({ signedByName: '  A. Okonkwo  ' });
    const visit = await adminDb.visit.findUniqueOrThrow({ where: { id: fixture.visitId } });
    expect(visit.signedByName).toBe('A. Okonkwo');

    await expect(sign({ signedByName: '   ' })).rejects.toThrow(DomainError);
  });

  it('leaves the role null when none was given', async () => {
    await sign({ signedByRole: undefined });
    const visit = await adminDb.visit.findUniqueOrThrow({ where: { id: fixture.visitId } });
    expect(visit.signedByRole).toBeNull();
  });

  it('refuses a visit nobody has arrived at', async () => {
    await expect(sign({ visitId: fixture.plannedVisitId })).rejects.toMatchObject({
      code: 'visit_not_attended',
    });
  });

  it('refuses an aborted visit', async () => {
    await run((db) => transitionVisit(db, ctx, fixture.visitId, 'ABORTED'));
    await expect(sign()).rejects.toMatchObject({ code: 'visit_aborted' });
  });

  it('refuses a visit in another tenant, rather than signing it', async () => {
    const rival = await adminDb.user.create({
      data: { email: 'rival@rival-fm.co.uk', name: 'Rival Engineer' },
    });
    const rivalCtx: RequestContext = { ...ctx, orgId: OTHER_ORG, userId: rival.id };
    await expect(
      run((db) => signVisit(db, rivalCtx, {
        visitId: fixture.visitId,
        signedByName: 'A. Okonkwo',
        ...aSignature(),
        at: SIGNED_AT,
      }), OTHER_ORG),
    ).rejects.toThrow();

    const visit = await adminDb.visit.findUniqueOrThrow({ where: { id: fixture.visitId } });
    expect(visit.signedByName).toBeNull();
  });
});

describe('a handset that re-sends', () => {
  it('does not move the time the client signed', async () => {
    const first = await sign();
    const again = await sign({ at: new Date('2027-01-15T08:00:00Z') });

    expect(again.evidenceId).toBe(first.evidenceId);
    expect(again.replayed).toBe(true);

    const visit = await adminDb.visit.findUniqueOrThrow({ where: { id: fixture.visitId } });
    expect(visit.signedAt).toEqual(SIGNED_AT);
    expect(await adminDb.evidence.count({ where: { visitId: fixture.visitId } })).toBe(1);
  });

  it('does not file the same signature twice', async () => {
    await sign();
    await sign();
    await sign();
    expect(await adminDb.evidence.count({ where: { kind: 'SIGNATURE' } })).toBe(1);
  });
});

describe('signing again', () => {
  it('supersedes the first signature and keeps it', async () => {
    const first = await sign();
    const second = await sign({
      signedByName: 'B. Shah',
      signedByRole: 'Duty Manager',
      storageKey: 'evidence/11111111-1111-1111-1111-111111111111/signature-bbb.png',
      at: new Date('2027-01-14T16:45:00Z'),
    });

    expect(second.evidenceId).not.toBe(first.evidenceId);

    const visit = await adminDb.visit.findUniqueOrThrow({ where: { id: fixture.visitId } });
    expect(visit.signedByName).toBe('B. Shah');
    expect(visit.signedAt).toEqual(new Date('2027-01-14T16:45:00Z'));
    expect(visit.signatureEvidenceId).toBe(second.evidenceId);

    // The superseded image is still there. A deletion would be the one thing an auditor
    // could not be shown.
    const kept = await adminDb.evidence.findUnique({ where: { id: first.evidenceId } });
    expect(kept).not.toBeNull();
    expect(await adminDb.evidence.count({ where: { kind: 'SIGNATURE' } })).toBe(2);
  });

  it('says in the audit trail which signature it replaced', async () => {
    const first = await sign();
    await sign({
      signedByName: 'B. Shah',
      storageKey: 'evidence/11111111-1111-1111-1111-111111111111/signature-bbb.png',
    });

    const events = await adminDb.auditEvent.findMany({
      where: { orgId: ORG, action: 'visit.signed' },
      orderBy: { occurredAt: 'asc' },
    });
    expect(events).toHaveLength(2);
    expect(events[0]?.changes).toMatchObject({ superseded: null });
    expect(events[1]?.changes).toMatchObject({ superseded: first.evidenceId });
  });
});

describe('a visit that has been signed', () => {
  it('keeps the signature through completion', async () => {
    await sign();
    await run((db) =>
      completeVisit(db, ctx, {
        visitId: fixture.visitId,
        outcome: 'FIXED',
        outcomeNotes: 'Transducer replaced',
        at: new Date('2027-01-14T16:50:00Z'),
      }),
    );

    const visit = await adminDb.visit.findUniqueOrThrow({ where: { id: fixture.visitId } });
    expect(visit.status).toBe('COMPLETED');
    expect(visit.signedByName).toBe('A. Okonkwo');
    expect(visit.signedAt).toEqual(SIGNED_AT);
  });

  it('can still be signed after it was completed, because the pad comes last', async () => {
    await run((db) =>
      completeVisit(db, ctx, {
        visitId: fixture.visitId, outcome: 'FIXED', at: new Date('2027-01-14T16:50:00Z'),
      }),
    );
    await sign({ at: new Date('2027-01-14T16:52:00Z') });

    const visit = await adminDb.visit.findUniqueOrThrow({ where: { id: fixture.visitId } });
    expect(visit.signedByName).toBe('A. Okonkwo');
  });
});
