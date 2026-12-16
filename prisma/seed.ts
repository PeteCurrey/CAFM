import 'dotenv/config';
import { PrismaClient } from '../generated/prisma/client.js';
import { PrismaPg } from '@prisma/adapter-pg';

/**
 * Development seed: EntireFM as the first tenant, plus a second tenant so that tenant
 * isolation is visible in the running application and not only in the tests.
 *
 * Runs on the owner connection, which bypasses row-level security. That is correct for a
 * seed and wrong for anything serving a request.
 *
 * Maintenance regimes here are in-house schedules that cite public statutory standards
 * (BS 5839-1, BS 5266-1, LOLER, L8 ACoP and so on). They are NOT SFG20 content: licensed
 * SFG20 schedules arrive through the Facilities-iQ sync in Phase 3 and are never
 * transcribed by hand.
 */

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const ENTIREFM = '11111111-1111-1111-1111-111111111111';
const DEMO = '33333333-3333-3333-3333-333333333333';

async function main() {
  console.log('Seeding…');

  await prisma.$executeRawUnsafe('TRUNCATE organisation, "user" RESTART IDENTITY CASCADE');

  // ── Tenants ────────────────────────────────────────────────────────────────
  const entirefm = await prisma.organisation.create({
    data: {
      id: ENTIREFM,
      slug: 'entirefm',
      name: 'EntireFM',
      legalName: 'EntireFM Limited',
      status: 'ACTIVE',
      refPrefix: 'EFM',
    },
  });

  await prisma.organisation.create({
    data: { id: DEMO, slug: 'demo-fm', name: 'Demo FM', status: 'TRIAL', refPrefix: 'DFM' },
  });

  // ── People ─────────────────────────────────────────────────────────────────
  const people = await Promise.all(
    [
      { email: 'pete@entirefm.co.uk', name: 'Pete Currey', role: 'OWNER' as const },
      { email: 'ops@entirefm.co.uk', name: 'Operations Desk', role: 'OPERATIONS' as const },
      { email: 'accounts@entirefm.co.uk', name: 'Accounts', role: 'FINANCE' as const },
      { email: 'dave@entirefm.co.uk', name: 'Dave Mills', role: 'ENGINEER' as const },
      { email: 'sam@entirefm.co.uk', name: 'Sam Okafor', role: 'ENGINEER' as const },
    ].map(async ({ email, name, role }) => {
      const user = await prisma.user.create({ data: { email, name, verifiedAt: new Date() } });
      await prisma.membership.create({
        data: { orgId: entirefm.id, userId: user.id, role, joinedAt: new Date() },
      });
      return { ...user, role };
    }),
  );

  const dave = people.find((p) => p.email === 'dave@entirefm.co.uk')!;
  const sam = people.find((p) => p.email === 'sam@entirefm.co.uk')!;

  // ── Skills and competency ──────────────────────────────────────────────────
  const skills = await Promise.all(
    [
      { code: 'GAS-COMM', name: 'Gas Safe — commercial boilers', requiresCertification: true },
      { code: 'ELEC-18TH', name: '18th Edition (BS 7671)', requiresCertification: true },
      { code: 'FGAS-1', name: 'F-Gas Category 1', requiresCertification: true },
      { code: 'FIRE-ALARM', name: 'Fire alarm servicing (BS 5839)', requiresCertification: true },
      { code: 'LOLER', name: 'LOLER thorough examination', requiresCertification: true },
      { code: 'IPAF-3A', name: 'IPAF 3a mobile vertical', requiresCertification: true },
    ].map((s) => prisma.skill.create({ data: { ...s, orgId: entirefm.id } })),
  );

  const skillByCode = Object.fromEntries(skills.map((s) => [s.code, s]));

  await prisma.certification.createMany({
    data: [
      {
        orgId: entirefm.id, userId: dave.id, skillId: skillByCode['GAS-COMM']!.id,
        name: 'Gas Safe registration', issuer: 'Gas Safe Register', reference: 'GS-558134',
        issuedOn: new Date('2025-04-01'), expiresOn: new Date('2027-03-31'),
      },
      {
        orgId: entirefm.id, userId: dave.id, skillId: skillByCode['FGAS-1']!.id,
        name: 'F-Gas Category 1', issuer: 'REFCOM', reference: 'FG-88213',
        issuedOn: new Date('2024-02-01'), expiresOn: new Date('2029-01-31'),
      },
      {
        orgId: entirefm.id, userId: sam.id, skillId: skillByCode['ELEC-18TH']!.id,
        name: 'City & Guilds 2382-22', issuer: 'City & Guilds', reference: 'CG-2382-44119',
        issuedOn: new Date('2024-09-01'), expiresOn: new Date('2029-08-31'),
      },
      {
        // Expires inside 60 days: exercises the expiry warning in the compliance sentinel.
        orgId: entirefm.id, userId: sam.id, skillId: skillByCode['IPAF-3A']!.id,
        name: 'IPAF operator licence', issuer: 'IPAF', reference: 'IPAF-70231',
        issuedOn: new Date('2022-02-01'), expiresOn: new Date('2027-01-31'),
      },
    ],
  });

  // ── Commercial frame ───────────────────────────────────────────────────────
  const calendar = await prisma.coverageCalendar.create({
    data: {
      orgId: entirefm.id,
      name: 'Business hours (Mon–Fri 08:00–17:00)',
      timezone: 'Europe/London',
      // England & Wales bank holidays 2027.
      holidays: [
        '2027-01-01', '2027-03-26', '2027-03-29', '2027-05-03',
        '2027-05-31', '2027-08-30', '2027-12-27', '2027-12-28',
      ],
      windows: {
        create: [1, 2, 3, 4, 5].map((dayOfWeek) => ({
          dayOfWeek, startMinute: 8 * 60, endMinute: 17 * 60,
        })),
      },
    },
  });

  // Seeded so that an out-of-hours contract can be attached to it in Phase 1.
  await prisma.coverageCalendar.create({
    data: { orgId: entirefm.id, name: '24/7/365', timezone: 'Europe/London', isAlwaysOpen: true },
  });

  const rateCard = await prisma.rateCard.create({
    data: {
      orgId: entirefm.id,
      name: 'Standard 2027',
      effectiveFrom: new Date('2027-01-01'),
      lines: {
        create: [
          { orgId: entirefm.id, trade: 'electrician', band: 'STANDARD', costPerHour: '28.00', sellPerHour: '68.00', minimumMinutes: 60 },
          { orgId: entirefm.id, trade: 'electrician', band: 'OUT_OF_HOURS', costPerHour: '42.00', sellPerHour: '102.00', minimumMinutes: 120 },
          { orgId: entirefm.id, trade: 'hvac-engineer', band: 'STANDARD', costPerHour: '31.00', sellPerHour: '74.00', minimumMinutes: 60 },
          { orgId: entirefm.id, trade: 'hvac-engineer', band: 'OUT_OF_HOURS', costPerHour: '46.50', sellPerHour: '111.00', minimumMinutes: 120 },
          { orgId: entirefm.id, trade: 'multi-skilled', band: 'STANDARD', costPerHour: '24.00', sellPerHour: '58.00', minimumMinutes: 60 },
          { orgId: entirefm.id, trade: 'mate', band: 'STANDARD', costPerHour: '16.00', sellPerHour: '38.00', minimumMinutes: 60 },
        ],
      },
    },
  });

  // ── Client, estate and plant ───────────────────────────────────────────────
  const client = await prisma.client.create({
    data: {
      orgId: entirefm.id,
      name: 'Northgate Retail Group',
      reference: 'NRG',
      accountsEmail: 'ap@northgate-retail.example',
      paymentTermsDays: 45,
      portalEnabled: true,
      contacts: {
        create: [
          { name: 'Alex Reid', email: 'alex.reid@northgate-retail.example', role: 'Estates Manager', isPrimary: true },
          { name: 'Priya Shah', email: 'priya.shah@northgate-retail.example', role: 'Finance' },
        ],
      },
    },
  });

  const sites = await Promise.all(
    [
      { name: 'Northgate — Leeds Central', addressLine1: '42 Briggate', city: 'Leeds', postcode: 'LS1 6ER', latitude: 53.7965, longitude: -1.5429 },
      { name: 'Northgate — Manchester Arndale', addressLine1: 'Unit 118, Market Street', city: 'Manchester', postcode: 'M4 3AQ', latitude: 53.4831, longitude: -2.2398 },
      { name: 'Northgate — Sheffield Meadowhall', addressLine1: 'Unit 42, Meadowhall Centre', city: 'Sheffield', postcode: 'S9 1EP', latitude: 53.4136, longitude: -1.4119 },
    ].map((s) =>
      prisma.site.create({
        data: { ...s, orgId: entirefm.id, clientId: client.id, accessNotes: 'Report to centre management. Induction required before roof access.' },
      }),
    ),
  );

  const contract = await prisma.contract.create({
    data: {
      orgId: entirefm.id,
      clientId: client.id,
      reference: 'EFM-C-2027-001',
      name: 'Northgate Retail — hard FM, 3 sites',
      status: 'ACTIVE',
      startsOn: new Date('2027-01-01'),
      endsOn: new Date('2029-12-31'),
      renewalNoticeOn: new Date('2029-09-30'),
      billingModel: 'FIXED_PPM',
      annualValue: '184500.00',
      periodicCharge: '15375.00',
      billingPeriod: 'MONTHLY',
      coverageCalendarId: calendar.id,
      rateCardId: rateCard.id,
      sites: { create: sites.map((s) => ({ siteId: s.id })) },
      serviceLevels: {
        create: [
          // P1 is served on the 24/7 calendar in the real contract; modelled here as the
          // tightest target under business hours for the seed.
          { orgId: entirefm.id, priority: 'P1_EMERGENCY', respondMinutes: 30, attendMinutes: 120, fixMinutes: 480 },
          { orgId: entirefm.id, priority: 'P2_URGENT', respondMinutes: 60, attendMinutes: 480, fixMinutes: 1440 },
          { orgId: entirefm.id, priority: 'P3_ROUTINE', respondMinutes: 240, attendMinutes: 2400, fixMinutes: 4800 },
          { orgId: entirefm.id, priority: 'P4_PLANNED', respondMinutes: 480, attendMinutes: null, fixMinutes: null },
        ],
      },
    },
  });

  const leeds = sites[0]!;

  const assets = await Promise.all(
    [
      { name: 'Fire alarm panel — Advanced MxPro 5', categoryCode: 'fire-alarm-system', make: 'Advanced', model: 'MxPro 5', isStatutory: true, criticality: 'BUSINESS_CRITICAL' as const, assetTag: 'NRG-LDS-FA-01' },
      { name: 'Passenger lift — car 1', categoryCode: 'passenger-lift', make: 'Kone', model: 'MonoSpace 500', isStatutory: true, criticality: 'HIGH' as const, assetTag: 'NRG-LDS-LIFT-01' },
      { name: 'AHU 1 — sales floor', categoryCode: 'air-handling-unit', make: 'Trox', model: 'X-Cube', isStatutory: false, criticality: 'HIGH' as const, assetTag: 'NRG-LDS-AHU-01' },
      { name: 'Emergency lighting — ground floor', categoryCode: 'emergency-lighting', isStatutory: true, criticality: 'HIGH' as const, assetTag: 'NRG-LDS-EL-01' },
      { name: 'Calorifier — plant room', categoryCode: 'hot-water-system', isStatutory: true, criticality: 'MEDIUM' as const, assetTag: 'NRG-LDS-HWS-01' },
    ].map((a) =>
      prisma.asset.create({
        data: {
          ...a, orgId: entirefm.id, siteId: leeds.id,
          installedOn: new Date('2019-06-01'), expectedLifeYears: 15, conditionGrade: 2,
          qrToken: `efm-${a.assetTag!.toLowerCase()}`,
        },
      }),
    ),
  );

  // AHU filters as child plant, to exercise the hierarchy.
  const ahu = assets.find((a) => a.categoryCode === 'air-handling-unit')!;
  await prisma.asset.create({
    data: {
      orgId: entirefm.id, siteId: leeds.id, parentId: ahu.id,
      name: 'AHU 1 — supply filter bank', categoryCode: 'filter', criticality: 'LOW',
      assetTag: 'NRG-LDS-AHU-01-F1',
    },
  });

  // ── Maintenance regimes (in-house; SFG20 arrives via Facilities-iQ in Phase 3) ──
  interface RegimeTaskSpec {
    title: string;
    frequency: 'MONTHLY' | 'QUARTERLY' | 'SIX_MONTHLY' | 'ANNUAL';
    standard: string;
    isStatutory: boolean;
    toleranceDays: number;
    estimatedMinutes: number;
    skill?: string;
  }

  const regimeSpecs: {
    code: string;
    name: string;
    categoryCode: string;
    tasks: RegimeTaskSpec[];
  }[] = [
    {
      code: 'IH-FIRE-ALARM', name: 'Fire alarm system — statutory service', categoryCode: 'fire-alarm-system',
      tasks: [
        { title: 'Quarterly inspection and test', frequency: 'QUARTERLY', standard: 'BS 5839-1', isStatutory: true, toleranceDays: 14, estimatedMinutes: 120, skill: 'FIRE-ALARM' },
        { title: 'Annual service and full device test', frequency: 'ANNUAL', standard: 'BS 5839-1', isStatutory: true, toleranceDays: 30, estimatedMinutes: 300, skill: 'FIRE-ALARM' },
      ],
    },
    {
      code: 'IH-EMERGENCY-LIGHTING', name: 'Emergency lighting', categoryCode: 'emergency-lighting',
      tasks: [
        { title: 'Monthly functional test', frequency: 'MONTHLY', standard: 'BS 5266-1', isStatutory: true, toleranceDays: 7, estimatedMinutes: 45, skill: 'ELEC-18TH' },
        { title: 'Annual three-hour duration test', frequency: 'ANNUAL', standard: 'BS 5266-1', isStatutory: true, toleranceDays: 30, estimatedMinutes: 240, skill: 'ELEC-18TH' },
      ],
    },
    {
      code: 'IH-PASSENGER-LIFT', name: 'Passenger lift', categoryCode: 'passenger-lift',
      tasks: [
        { title: 'LOLER thorough examination', frequency: 'SIX_MONTHLY', standard: 'LOLER 1998 reg. 9', isStatutory: true, toleranceDays: 0, estimatedMinutes: 120, skill: 'LOLER' },
      ],
    },
    {
      code: 'IH-HOT-WATER', name: 'Hot and cold water services', categoryCode: 'hot-water-system',
      tasks: [
        { title: 'Monthly sentinel outlet temperature monitoring', frequency: 'MONTHLY', standard: 'L8 ACoP / HSG274', isStatutory: true, toleranceDays: 7, estimatedMinutes: 60 },
        { title: 'Annual legionella risk assessment review', frequency: 'ANNUAL', standard: 'L8 ACoP', isStatutory: true, toleranceDays: 30, estimatedMinutes: 180 },
      ],
    },
    {
      code: 'IH-AHU', name: 'Air handling unit', categoryCode: 'air-handling-unit',
      tasks: [
        { title: 'Quarterly filter inspection and belt check', frequency: 'QUARTERLY', standard: 'In-house / CIBSE TM44', isStatutory: false, toleranceDays: 21, estimatedMinutes: 90, skill: 'FGAS-1' },
        { title: 'Annual full service', frequency: 'ANNUAL', standard: 'In-house', isStatutory: false, toleranceDays: 30, estimatedMinutes: 300, skill: 'FGAS-1' },
      ],
    },
  ];

  const regimes = await Promise.all(
    regimeSpecs.map((r) =>
      prisma.maintenanceRegime.create({
        data: {
          orgId: entirefm.id, source: 'IN_HOUSE', code: r.code, name: r.name,
          version: '2027.1', categoryCode: r.categoryCode, isCurrent: true,
          tasks: {
            create: r.tasks.map((t, i) => ({
              orgId: entirefm.id,
              reference: `${r.code}-${String(i + 1).padStart(2, '0')}`,
              title: t.title,
              frequency: t.frequency,
              standard: t.standard,
              isStatutory: t.isStatutory,
              toleranceDays: t.toleranceDays,
              estimatedMinutes: t.estimatedMinutes,
              classification: t.isStatutory ? 'RED_STATUTORY' : 'AMBER_OPTIONAL',
              requiredSkillId: t.skill ? skillByCode[t.skill]?.id : undefined,
            })),
          },
        },
      }),
    ),
  );

  const regimeByCategory = Object.fromEntries(regimes.map((r) => [r.categoryCode, r]));

  // ── PPM schedules, one per statutory asset ────────────────────────────────
  for (const asset of assets) {
    const regime = regimeByCategory[asset.categoryCode];
    if (!regime) continue;

    const frequency = asset.categoryCode === 'passenger-lift' ? 'SIX_MONTHLY'
      : asset.categoryCode === 'emergency-lighting' || asset.categoryCode === 'hot-water-system' ? 'MONTHLY'
      : 'QUARTERLY';

    await prisma.ppmSchedule.create({
      data: {
        orgId: entirefm.id, contractId: contract.id, siteId: leeds.id, assetId: asset.id,
        regimeId: regime.id, frequency, startsOn: new Date('2027-01-15'),
        nextDueOn: new Date('2027-01-15'), leadTimeDays: 14, isActive: true,
      },
    });
  }

  // ── A reactive job with two visits, to exercise the work model ────────────
  const firePanel = assets[0]!;
  const job = await prisma.job.create({
    data: {
      orgId: entirefm.id, clientId: client.id, siteId: leeds.id, contractId: contract.id,
      assetId: firePanel.id, reference: 'EFM-J-2027-00001',
      title: 'Fire alarm panel showing zone 4 fault',
      description: 'Panel in reception showing a fault on zone 4. Audible silenced on site.',
      type: 'REACTIVE', priority: 'P2_URGENT', status: 'IN_PROGRESS',
      slaStartAt: new Date('2027-01-12T09:15:00Z'),
      respondedAt: new Date('2027-01-12T09:38:00Z'),
      attendedAt: new Date('2027-01-12T13:05:00Z'),
      visits: {
        create: [
          {
            orgId: entirefm.id, sequence: 1, status: 'COMPLETED',
            plannedStartAt: new Date('2027-01-12T13:00:00Z'),
            travelStartedAt: new Date('2027-01-12T12:20:00Z'),
            arrivedAt: new Date('2027-01-12T13:05:00Z'),
            departedAt: new Date('2027-01-12T14:40:00Z'),
            outcome: 'PARTS_ON_ORDER',
            outcomeNotes: 'Zone 4 loop fault traced to a failed detector base in the stockroom. Base ordered.',
            recommendation: 'Replace detector base. Consider loop survey — three bases now replaced in twelve months.',
            assignments: { create: [{ orgId: entirefm.id, userId: dave.id, isPrimary: true, trade: 'electrician' }] },
          },
          {
            orgId: entirefm.id, sequence: 2, status: 'PLANNED',
            plannedStartAt: new Date('2027-01-16T09:00:00Z'),
            plannedEndAt: new Date('2027-01-16T11:00:00Z'),
            assignments: { create: [{ orgId: entirefm.id, userId: dave.id, isPrimary: true, trade: 'electrician' }] },
          },
        ],
      },
      // Waiting on the part: the SLA clock must not run while it does.
      clockStops: {
        create: [{
          orgId: entirefm.id, reason: 'AWAITING_PARTS',
          note: 'Detector base on order, 2-day lead time.',
          startedAt: new Date('2027-01-12T14:40:00Z'),
        }],
      },
    },
    include: { visits: true },
  });

  const firstVisit = job.visits.find((v) => v.sequence === 1)!;

  await prisma.timeEntry.createMany({
    data: [
      {
        orgId: entirefm.id, jobId: job.id, visitId: firstVisit.id, userId: dave.id,
        kind: 'TRAVEL', trade: 'electrician', band: 'STANDARD',
        startedAt: new Date('2027-01-12T12:20:00Z'), endedAt: new Date('2027-01-12T13:05:00Z'),
        minutes: 45, costPerHour: '28.00', sellPerHour: '68.00', isBillable: true,
      },
      {
        orgId: entirefm.id, jobId: job.id, visitId: firstVisit.id, userId: dave.id,
        kind: 'ON_SITE', trade: 'electrician', band: 'STANDARD',
        startedAt: new Date('2027-01-12T13:05:00Z'), endedAt: new Date('2027-01-12T14:40:00Z'),
        minutes: 95, costPerHour: '28.00', sellPerHour: '68.00', isBillable: true,
      },
    ],
  });

  await prisma.numberSequence.createMany({
    data: [
      { orgId: entirefm.id, kind: 'JOB', year: 2027, lastValue: 1 },
      { orgId: entirefm.id, kind: 'CONTRACT', year: 2027, lastValue: 1 },
    ],
  });

  const counts = {
    organisations: await prisma.organisation.count(),
    users: await prisma.user.count(),
    sites: await prisma.site.count(),
    assets: await prisma.asset.count(),
    regimeTasks: await prisma.maintenanceRegimeTask.count(),
    ppmSchedules: await prisma.ppmSchedule.count(),
    visits: await prisma.visit.count(),
  };

  console.log('Seeded:', counts);
  console.log(
    `\nDev sign-in cookie for Pete (set CAFM_DEV_SESSION to this value):\n  ` +
      Buffer.from(
        JSON.stringify({ userId: people[0]!.id, email: people[0]!.email, orgId: ENTIREFM }),
      ).toString('base64url'),
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
