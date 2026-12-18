import { describe, expect, it } from 'vitest';
import {
  PERMISSIONS, ROLE_PERMISSIONS, membershipHas, roleHas, type Permission, type Role,
} from '../src/permissions';

describe('role permissions', () => {
  it('gives the owner everything', () => {
    for (const p of PERMISSIONS) expect(roleHas('OWNER', p)).toBe(true);
  });

  it('withholds billing from everyone but the owner', () => {
    const roles: Role[] = ['ADMIN', 'OPERATIONS', 'FINANCE', 'ENGINEER', 'SUBCONTRACTOR', 'CLIENT', 'AUDITOR'];
    for (const r of roles) expect(roleHas(r, 'billing.manage')).toBe(false);
  });

  it('keeps commercial data away from engineers', () => {
    // This is the control that stops an engineer — or an engineer's AI assistant — asking
    // for company revenue and getting it.
    const forbidden: Permission[] = ['cost.read', 'invoice.read', 'report.financial', 'client.write'];
    for (const p of forbidden) expect(roleHas('ENGINEER', p)).toBe(false);
  });

  it('lets engineers do their own work', () => {
    const allowed: Permission[] = [
      'job.read.assigned', 'visit.read.assigned', 'visit.complete', 'asset.write', 'certificate.issue',
    ];
    for (const p of allowed) expect(roleHas('ENGINEER', p)).toBe(true);
  });

  it('does not give engineers the whole job list', () => {
    expect(roleHas('ENGINEER', 'job.read')).toBe(false);
    expect(roleHas('ENGINEER', 'job.read.assigned')).toBe(true);
  });

  it('gives subcontractors less than engineers', () => {
    const sub = new Set(ROLE_PERMISSIONS.SUBCONTRACTOR);
    const eng = new Set(ROLE_PERMISSIONS.ENGINEER);
    for (const p of sub) expect(eng.has(p)).toBe(true);
    expect(sub.size).toBeLessThan(eng.size);
    expect(roleHas('SUBCONTRACTOR', 'certificate.issue')).toBe(false);
  });

  it('keeps client users out of our commercial data', () => {
    expect(roleHas('CLIENT', 'cost.read')).toBe(false);
    expect(roleHas('CLIENT', 'report.financial')).toBe(false);
    expect(roleHas('CLIENT', 'client.read')).toBe(false);
    // But they can see their own estate and evidence, which is why they renew.
    expect(roleHas('CLIENT', 'compliance.read')).toBe(true);
    expect(roleHas('CLIENT', 'certificate.read')).toBe(true);
  });

  it('makes auditors read-only', () => {
    const writes: Permission[] = [
      'client.write', 'site.write', 'job.write', 'invoice.write', 'quote.write',
      'purchase.write', 'certificate.issue', 'user.manage', 'ai.act',
    ];
    for (const p of writes) expect(roleHas('AUDITOR', p)).toBe(false);
    expect(roleHas('AUDITOR', 'audit.read')).toBe(true);
  });

  it('separates dispatch from invoice approval', () => {
    expect(roleHas('OPERATIONS', 'job.dispatch')).toBe(true);
    expect(roleHas('OPERATIONS', 'invoice.approve')).toBe(false);
    expect(roleHas('FINANCE', 'invoice.approve')).toBe(true);
    expect(roleHas('FINANCE', 'job.dispatch')).toBe(false);
  });

  it('allows only admins and owners to read the audit trail', () => {
    expect(roleHas('ADMIN', 'audit.read')).toBe(true);
    expect(roleHas('OPERATIONS', 'audit.read')).toBe(false);
    expect(roleHas('FINANCE', 'audit.read')).toBe(false);
  });

  it('keeps credentials and role administration on admins alone', () => {
    const others: Role[] = ['OPERATIONS', 'FINANCE', 'ENGINEER', 'SUBCONTRACTOR', 'CLIENT', 'AUDITOR'];
    for (const r of others) {
      expect(roleHas(r, 'user.manage')).toBe(false);
      expect(roleHas(r, 'user.credentials')).toBe(false);
    }
    expect(roleHas('ADMIN', 'user.manage')).toBe(true);
    expect(roleHas('ADMIN', 'user.credentials')).toBe(true);
    expect(roleHas('OWNER', 'user.credentials')).toBe(true);
  });

  it('restricts acting AI to roles that could take the action themselves', () => {
    expect(roleHas('ENGINEER', 'ai.assist')).toBe(true);
    expect(roleHas('ENGINEER', 'ai.act')).toBe(false);
    expect(roleHas('OPERATIONS', 'ai.act')).toBe(true);
  });
});

describe('membershipHas', () => {
  it('honours a per-membership grant beyond the role', () => {
    const m = { role: 'OPERATIONS' as Role, scopes: ['invoice.approve'] };
    expect(roleHas('OPERATIONS', 'invoice.approve')).toBe(false);
    expect(membershipHas(m, 'invoice.approve')).toBe(true);
  });

  it('ignores an unrecognised scope', () => {
    const m = { role: 'ENGINEER' as Role, scopes: ['nonsense'] };
    expect(membershipHas(m, 'report.financial')).toBe(false);
  });

  it('works with no scopes at all', () => {
    expect(membershipHas({ role: 'FINANCE' as Role }, 'invoice.approve')).toBe(true);
  });
});
