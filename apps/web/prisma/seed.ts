import { config } from 'dotenv';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { dueAt, type CoverageCalendar } from '@cafm/domain/coverage';
import { normaliseIdentifier } from '@cafm/domain/scanning';
import type { JobPriority, JobStatus, JobType, VisitOutcome, VisitStatus } from '../generated/prisma/enums';
import { recomputeSlaTargets } from '../src/server/services/sla';
import { hashPassword } from '../src/server/auth/password';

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

// One .env at the repo root, whatever directory a command is run from.
config({ path: new URL('../../../.env', import.meta.url).pathname });

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const ENTIREFM = '11111111-1111-1111-1111-111111111111';
const DEMO = '33333333-3333-3333-3333-333333333333';

// ── Time ───────────────────────────────────────────────────────────────────
// Everything below is placed relative to the day the seed is run, in London time, so the
// board always has a "today" and the SLA states (breached, at risk, on time) hold whenever
// the seed is run. Date-only values and instants are built by separate helpers on purpose.

const NOW = new Date();
const LONDON = 'Europe/London';

/** The London calendar date `dayOffset` days from today, as yyyy-mm-dd. */
function londonDate(dayOffset = 0): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: LONDON }).format(NOW);
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + dayOffset);
  return day.toISOString().slice(0, 10);
}

/** A value for a `@db.Date` column: a date, not an instant. */
const dateOnly = (dayOffset: number) => new Date(`${londonDate(dayOffset)}T00:00:00Z`);

/** An instant: wall-clock `hour:minute` on a London day. */
function londonAt(dayOffset: number, hour: number, minute = 0): Date {
  const wall = new Date(`${londonDate(dayOffset)}T00:00:00Z`);
  wall.setUTCHours(hour, minute);

  // What London's clock reads at that instant; the difference is the UTC offset (0 or +1h).
  const shown = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: LONDON, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(wall).map((part) => [part.type, part.value]),
  );
  const shownAsUtc = Date.UTC(
    Number(shown['year']), Number(shown['month']) - 1, Number(shown['day']),
    Number(shown['hour']), Number(shown['minute']),
  );

  return new Date(wall.getTime() - (shownAsUtc - wall.getTime()));
}

const plusMinutes = (from: Date, minutes: number) => new Date(from.getTime() + minutes * 60_000);

// England & Wales bank holidays 2026 and 2027.
const HOLIDAYS = [
  '2026-01-01', '2026-04-03', '2026-04-06', '2026-05-04', '2026-05-25', '2026-08-31',
  '2026-12-25', '2026-12-28',
  '2027-01-01', '2027-03-26', '2027-03-29', '2027-05-03',
  '2027-05-31', '2027-08-30', '2027-12-27', '2027-12-28',
];

const BUSINESS_HOURS: CoverageCalendar = {
  timezone: LONDON,
  isAlwaysOpen: false,
  holidays: HOLIDAYS,
  windows: [1, 2, 3, 4, 5].map((dayOfWeek) => ({ dayOfWeek, startMinute: 8 * 60, endMinute: 17 * 60 })),
};

/**
 * An SLA start time that leaves `minRemaining`–`maxRemaining` minutes before the fix
 * deadline falls due, found by walking back from now with the real coverage arithmetic.
 * `slaState` reports AT_RISK once less than a fifth of the target remains, so the window
 * is chosen inside that. Needs the run to be inside, or just before, cover hours; outside
 * them no such start exists and the job is left comfortably on time instead.
 */
function startWithFixRemaining(fixMinutes: number, minRemaining: number, maxRemaining: number): Date {
  for (let back = 0; back <= 7 * 24 * 60; back += 5) {
    const start = plusMinutes(NOW, -back);
    const due = dueAt(BUSINESS_HOURS, start, fixMinutes);
    const remaining = due ? (due.getTime() - NOW.getTime()) / 60_000 : -1;
    if (remaining >= minRemaining && remaining <= maxRemaining) return start;
  }

  console.warn('No at-risk SLA start found for the current time of day; seeding the job on time.');
  return londonAt(-1, 13, 0);
}

interface VisitSpec {
  status: VisitStatus;
  plannedStartAt: Date;
  plannedEndAt: Date;
  travelStartedAt?: Date;
  arrivedAt?: Date;
  /**
   * Where the handset said it was when it arrived.
   *
   * Three of the seeded visits carry one, deliberately spread across the verdicts
   * `corroborateArrival` can give: a fix at the site, one too rough to read, and one at a
   * gatehouse half a kilometre from the plant. Nothing in the system behaves differently
   * because of any of them — see ADR 0008 — so the only way to see that the wording is
   * right is to have all three on a screen.
   */
  arrival?: { latitude: number; longitude: number; accuracyM?: number; mocked?: boolean };
  departedAt?: Date;
  outcome?: VisitOutcome;
  outcomeNotes?: string;
  recommendation?: string;
  /** Left out, the visit exists with nobody assigned: it joins the dispatch queue. */
  assignee?: { userId: string; trade: string } | { subcontractorId: string; trade: string };
}

interface JobSpec {
  siteId: string;
  assetId?: string;
  ppmScheduleId?: string;
  title: string;
  description: string;
  type?: JobType;
  priority: JobPriority;
  status: JobStatus;
  slaStartAt: Date;
  respondedAt?: Date;
  visits?: VisitSpec[];
  clockStop?: { reason: 'AWAITING_PARTS'; note: string; startedAt: Date };
}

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
  //
  // Every seeded account gets the same password, hashed with the same parameters a real
  // sign-in verifies against. One password across the seed is a development convenience
  // and nothing else: it is printed at the end of this script, which is the clearest
  // possible statement that it is not a secret and must never reach an environment that
  // holds a real tenant's data.
  const password = process.env.SEED_PASSWORD ?? 'entirefm-dev-password';
  const passwordHash = await hashPassword(password);

  const people = await Promise.all(
    [
      { email: 'pete@entirefm.co.uk', name: 'Pete Currey', role: 'OWNER' as const },
      { email: 'ops@entirefm.co.uk', name: 'Operations Desk', role: 'OPERATIONS' as const },
      { email: 'accounts@entirefm.co.uk', name: 'Accounts', role: 'FINANCE' as const },
      { email: 'dave@entirefm.co.uk', name: 'Dave Mills', role: 'ENGINEER' as const },
      { email: 'sam@entirefm.co.uk', name: 'Sam Okafor', role: 'ENGINEER' as const },
      { email: 'callum@entirefm.co.uk', name: 'Callum Hughes', role: 'ENGINEER' as const },
    ].map(async ({ email, name, role }) => {
      const user = await prisma.user.create({ data: { email, name, verifiedAt: new Date() } });
      await prisma.credential.create({ data: { userId: user.id, passwordHash } });
      await prisma.membership.create({
        data: { orgId: entirefm.id, userId: user.id, role, joinedAt: new Date() },
      });
      return { ...user, role };
    }),
  );

  const dave = people.find((p) => p.email === 'dave@entirefm.co.uk')!;
  const sam = people.find((p) => p.email === 'sam@entirefm.co.uk')!;
  const callum = people.find((p) => p.email === 'callum@entirefm.co.uk')!;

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
      holidays: HOLIDAYS,
      windows: {
        create: BUSINESS_HOURS.windows.map(({ dayOfWeek, startMinute, endMinute }) => ({
          dayOfWeek, startMinute, endMinute,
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
      name: 'Standard 2026',
      effectiveFrom: new Date('2026-01-01'),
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
      reference: 'EFM-C-2026-001',
      name: 'Northgate Retail — hard FM, 3 sites',
      status: 'ACTIVE',
      startsOn: new Date('2026-01-01'),
      endsOn: new Date('2028-12-31'),
      renewalNoticeOn: new Date('2028-09-30'),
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

  const [leeds, manchester, sheffield] = sites as [(typeof sites)[number], (typeof sites)[number], (typeof sites)[number]];

  // The lift specialist that EFM sub-lets to. Insurance is in date, which is what lets
  // the assignment guard pass.
  const brightwell = await prisma.subcontractor.create({
    data: {
      orgId: entirefm.id, name: 'Brightwell Lift Services Ltd', email: 'office@brightwell-lifts.example',
      trades: ['lift-engineer'], insuranceExpiresOn: new Date('2027-09-30'), isApproved: true,
    },
  });

  const brightwellUser = await prisma.user.create({
    data: { email: 'ian@brightwell-lifts.example', name: 'Ian Brightwell', verifiedAt: new Date() },
  });
  await prisma.credential.create({ data: { userId: brightwellUser.id, passwordHash } });
  await prisma.membership.create({
    data: {
      orgId: entirefm.id, userId: brightwellUser.id, role: 'SUBCONTRACTOR',
      subcontractorId: brightwell.id, joinedAt: new Date(),
    },
  });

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
  const ahuFilters = await prisma.asset.create({
    data: {
      orgId: entirefm.id, siteId: leeds.id, parentId: ahu.id,
      name: 'AHU 1 — supply filter bank', categoryCode: 'filter', criticality: 'LOW',
      assetTag: 'NRG-LDS-AHU-01-F1',
    },
  });

  // ── What an engineer can actually scan ────────────────────────────────────
  //
  // A hardware imager reads whatever is physically stuck to the plant, which is rarely
  // our own QR. These rows are the interesting resolution cases, so that scanning can be
  // exercised in the running application rather than only in tests.
  const identifier = (
    assetId: string,
    kind: 'QR_TOKEN' | 'CLIENT_TAG' | 'BARCODE' | 'NFC_TAG' | 'SERIAL' | 'GTIN',
    value: string,
    extra: { isPrimary?: boolean; symbology?: string; archivedAt?: Date; notes?: string } = {},
  ) =>
    prisma.assetIdentifier.create({
      data: {
        orgId: entirefm.id,
        assetId,
        kind,
        value,
        // Always via the domain helper: a hand-written normalised value is a scan that
        // silently never matches.
        normalisedValue: normaliseIdentifier(value),
        ...extra,
      },
    });

  const byTag = (tag: string) => assets.find((a) => a.assetTag === tag)!;
  const panel = byTag('NRG-LDS-FA-01');
  const lift = byTag('NRG-LDS-LIFT-01');
  const calorifier = byTag('NRG-LDS-HWS-01');

  await Promise.all([
    // The ordinary case: every asset carries the client's tag and our QR.
    ...assets.map((a) =>
      identifier(a.id, 'CLIENT_TAG', a.assetTag!, { isPrimary: true, symbology: ']A0' }),
    ),
    ...assets.map((a) => identifier(a.id, 'QR_TOKEN', a.qrToken!, { symbology: ']Q3' })),
    identifier(ahuFilters.id, 'CLIENT_TAG', ahuFilters.assetTag!, { isPrimary: true }),

    // Manufacturer plates. A serial names the unit; it is still not unique to us, because
    // two manufacturers can issue the same one.
    identifier(lift.id, 'SERIAL', 'KM-2019-884213', { symbology: ']d2' }),
    identifier(ahu.id, 'SERIAL', 'TRX-XC-2019-04417', { symbology: ']d2' }),

    // The same product code on the AHU and its filter bank: a GTIN names a model, never a
    // unit, so scanning it must ask which rather than pick one.
    identifier(ahu.id, 'GTIN', '05012345678900'),
    identifier(ahuFilters.id, 'GTIN', '05012345678900'),

    // Plant-room labels get painted over; an NFC disc survives.
    identifier(panel.id, 'NFC_TAG', '04A2B3C4D5E680', {
      notes: 'NTAG213 disc on the panel door, fitted 2024.',
    }),

    // A tag from the client's previous CAFM, replaced at mobilisation. Kept, so a scan of
    // it explains itself instead of reporting no such asset.
    identifier(panel.id, 'CLIENT_TAG', 'OLD-FA-0001', {
      archivedAt: new Date('2025-03-01T00:00:00Z'),
      notes: 'Superseded by NRG-LDS-FA-01 at mobilisation.',
    }),

    // A legacy Code 39 barcode, upper case because that symbology carries nothing else.
    identifier(calorifier.id, 'BARCODE', 'HWS-PLANT-0042', { symbology: ']A0' }),
  ]);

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
  // Tolerance follows the frequency: a week on a monthly task, a fortnight on a quarterly
  // one. The LOLER examination carries none, matching its regime. The due dates are placed
  // so the site screen shows one of each state: overdue, due today, in tolerance, not yet due.
  const ppmPlan: Record<string, { dueOffsetDays: number }> = {
    'fire-alarm-system': { dueOffsetDays: -31 },
    'emergency-lighting': { dueOffsetDays: 0 },
    'hot-water-system': { dueOffsetDays: -4 },
    'passenger-lift': { dueOffsetDays: 35 },
    'air-handling-unit': { dueOffsetDays: 47 },
  };
  const toleranceByFrequency = { MONTHLY: 7, QUARTERLY: 14, SIX_MONTHLY: 0, ANNUAL: 30 } as const;
  const periodDays = { MONTHLY: 30, QUARTERLY: 91, SIX_MONTHLY: 182, ANNUAL: 365 } as const;

  const ppmScheduleByCategory: Record<string, { id: string }> = {};

  for (const asset of assets) {
    const regime = regimeByCategory[asset.categoryCode];
    const plan = ppmPlan[asset.categoryCode];
    if (!regime || !plan) continue;

    const frequency = asset.categoryCode === 'passenger-lift' ? 'SIX_MONTHLY'
      : asset.categoryCode === 'emergency-lighting' || asset.categoryCode === 'hot-water-system' ? 'MONTHLY'
      : 'QUARTERLY';

    ppmScheduleByCategory[asset.categoryCode] = await prisma.ppmSchedule.create({
      data: {
        orgId: entirefm.id, contractId: contract.id, siteId: leeds.id, assetId: asset.id,
        regimeId: regime.id, frequency, startsOn: new Date('2026-01-15'),
        lastCompletedOn: dateOnly(plan.dueOffsetDays - periodDays[frequency]),
        nextDueOn: dateOnly(plan.dueOffsetDays),
        leadTimeDays: 14, toleranceDays: toleranceByFrequency[frequency], isActive: true,
      },
    });
  }

  // ── Jobs ───────────────────────────────────────────────────────────────────
  // Jobs are created directly, which skips the service layer, so every deadline is
  // computed here through `recomputeSlaTargets` once the job and its clock-stops exist.
  // `attendedAt` and `fixedAt` are copied from the visit that earned them, never invented.
  const year = Number(londonDate().slice(0, 4));
  let jobNumber = 0;

  async function seedJob(spec: JobSpec) {
    const visits = spec.visits ?? [];
    const arrivals = visits.flatMap((v) => (v.arrivedAt ? [v.arrivedAt.getTime()] : []));
    const fixingVisit = visits.find((v) => v.outcome === 'FIXED');
    jobNumber += 1;

    const created = await prisma.job.create({
      data: {
        orgId: entirefm.id, clientId: client.id, siteId: spec.siteId, contractId: contract.id,
        assetId: spec.assetId, ppmScheduleId: spec.ppmScheduleId,
        reference: `EFM-J-${year}-${String(jobNumber).padStart(5, '0')}`,
        title: spec.title, description: spec.description,
        type: spec.type ?? 'REACTIVE', priority: spec.priority, status: spec.status,
        slaStartAt: spec.slaStartAt,
        respondedAt: spec.respondedAt,
        attendedAt: arrivals.length > 0 ? new Date(Math.min(...arrivals)) : undefined,
        fixedAt: fixingVisit?.departedAt,
        completedAt: spec.status === 'COMPLETED' ? fixingVisit?.departedAt : undefined,
        visits: {
          create: visits.map((v, index) => ({
            orgId: entirefm.id, sequence: index + 1, status: v.status,
            plannedStartAt: v.plannedStartAt, plannedEndAt: v.plannedEndAt,
            travelStartedAt: v.travelStartedAt, arrivedAt: v.arrivedAt, departedAt: v.departedAt,
            arrivalLatitude: v.arrival?.latitude, arrivalLongitude: v.arrival?.longitude,
            arrivalAccuracyM: v.arrival?.accuracyM, arrivalMocked: v.arrival?.mocked,
            outcome: v.outcome, outcomeNotes: v.outcomeNotes, recommendation: v.recommendation,
            assignments: v.assignee
              ? { create: [{ orgId: entirefm.id, isPrimary: true, ...v.assignee }] }
              : undefined,
          })),
        },
        clockStops: spec.clockStop ? { create: [{ orgId: entirefm.id, ...spec.clockStop }] } : undefined,
      },
      include: { visits: true },
    });

    // The seed's owner client satisfies the service's `TenantDb` structurally.
    await recomputeSlaTargets(prisma, entirefm.id, created.id);

    return created;
  }

  const asset = (categoryCode: string) => assets.find((a) => a.categoryCode === categoryCode)!;
  const engineer = (user: { id: string }, trade: string) => ({ userId: user.id, trade });

  // A reactive job with two visits, held for parts: the clock-stop is still running, so
  // the fix deadline is pushed out for as long as it does.
  const job = await seedJob({
    siteId: leeds.id, assetId: asset('fire-alarm-system').id,
    title: 'Fire alarm panel showing zone 4 fault',
    description: 'Panel in reception showing a fault on zone 4. Audible silenced on site.',
    priority: 'P2_URGENT', status: 'ON_HOLD',
    slaStartAt: londonAt(-2, 9, 15), respondedAt: londonAt(-2, 9, 38),
    visits: [
      {
        status: 'COMPLETED',
        plannedStartAt: londonAt(-2, 13, 0), plannedEndAt: londonAt(-2, 15, 0),
        travelStartedAt: londonAt(-2, 12, 20), arrivedAt: londonAt(-2, 13, 5), departedAt: londonAt(-2, 14, 40),
        // Thirty metres from the site's recorded position, well inside its own accuracy:
        // the ordinary case, and the one that makes the attendance unarguable.
        arrival: { latitude: 53.79677, longitude: -1.5429, accuracyM: 11, mocked: false },
        outcome: 'PARTS_ON_ORDER',
        outcomeNotes: 'Zone 4 loop fault traced to a failed detector base in the stockroom. Base ordered.',
        recommendation: 'Replace detector base. Consider loop survey — three bases now replaced in twelve months.',
        assignee: engineer(dave, 'electrician'),
      },
      {
        status: 'PLANNED',
        plannedStartAt: londonAt(1, 9, 0), plannedEndAt: londonAt(1, 11, 0),
        assignee: engineer(dave, 'electrician'),
      },
    ],
    // Waiting on the part: the SLA clock must not run while it does.
    clockStop: {
      reason: 'AWAITING_PARTS', note: 'Detector base on order, 2-day lead time.',
      startedAt: londonAt(-2, 14, 40),
    },
  });

  const firstVisit = job.visits.find((v) => v.sequence === 1)!;

  await prisma.timeEntry.createMany({
    data: [
      {
        orgId: entirefm.id, jobId: job.id, visitId: firstVisit.id, userId: dave.id,
        kind: 'TRAVEL', trade: 'electrician', band: 'STANDARD',
        startedAt: londonAt(-2, 12, 20), endedAt: londonAt(-2, 13, 5),
        minutes: 45, costPerHour: '28.00', sellPerHour: '68.00', isBillable: true,
      },
      {
        orgId: entirefm.id, jobId: job.id, visitId: firstVisit.id, userId: dave.id,
        kind: 'ON_SITE', trade: 'electrician', band: 'STANDARD',
        startedAt: londonAt(-2, 13, 5), endedAt: londonAt(-2, 14, 40),
        minutes: 95, costPerHour: '28.00', sellPerHour: '68.00', isBillable: true,
      },
    ],
  });

  // P1, acknowledged within target and then left: no visit, fix deadline long gone.
  const p1Start = londonAt(-5, 10, 20);
  await seedJob({
    siteId: manchester.id,
    title: 'Total loss of power to sales-floor lighting',
    description: 'Lighting circuits on the sales floor have tripped and will not reset. Unit trading in reduced light; centre management want an engineer urgently.',
    priority: 'P1_EMERGENCY', status: 'ACKNOWLEDGED',
    slaStartAt: p1Start, respondedAt: plusMinutes(p1Start, 25),
  });

  // Two P2s inside the last fifth of their fix window. Each has had a first visit and
  // needs a return today.
  const chillerStart = startWithFixRemaining(1440, 30, 100);
  await seedJob({
    siteId: sheffield.id,
    title: 'Chiller 2 high-pressure lockout',
    description: 'Chiller 2 locking out on high pressure shortly after start-up. Sales-floor temperature rising.',
    priority: 'P2_URGENT', status: 'IN_PROGRESS',
    slaStartAt: chillerStart, respondedAt: plusMinutes(chillerStart, 15),
    visits: [
      {
        status: 'COMPLETED',
        plannedStartAt: plusMinutes(chillerStart, 90), plannedEndAt: plusMinutes(chillerStart, 210),
        travelStartedAt: plusMinutes(chillerStart, 75), arrivedAt: plusMinutes(chillerStart, 95),
        departedAt: plusMinutes(chillerStart, 200),
        outcome: 'RETURN_REQUIRED',
        outcomeNotes: 'High-pressure switch tripping on start-up. Condenser fans checked and running.',
        recommendation: 'Return with gauges and a replacement pressure transducer.',
        assignee: engineer(dave, 'hvac-engineer'),
      },
      {
        status: 'ON_SITE',
        plannedStartAt: londonAt(0, 11, 30), plannedEndAt: londonAt(0, 13, 30),
        travelStartedAt: londonAt(0, 10, 45), arrivedAt: londonAt(0, 11, 35),
        // A rough fix from a rooftop plant deck between two cores: 300 m out, give or
        // take 450. It reads as uncertain, which is the honest answer and the one the
        // office must not be invited to read as a contradiction.
        arrival: { latitude: 53.4163, longitude: -1.4119, accuracyM: 450, mocked: false },
        assignee: engineer(dave, 'hvac-engineer'),
      },
    ],
  });

  const liftStart = startWithFixRemaining(1440, 150, 250);
  await seedJob({
    siteId: leeds.id, assetId: asset('passenger-lift').id,
    title: 'Lift 1 stopping short of landing level',
    description: 'Car 1 intermittently stops 40mm short of the landing. Lift left in service with a warning notice; customers are tripping.',
    priority: 'P2_URGENT', status: 'SCHEDULED',
    slaStartAt: liftStart, respondedAt: plusMinutes(liftStart, 20),
    visits: [
      {
        status: 'COMPLETED',
        plannedStartAt: plusMinutes(liftStart, 120), plannedEndAt: plusMinutes(liftStart, 240),
        travelStartedAt: plusMinutes(liftStart, 100), arrivedAt: plusMinutes(liftStart, 125),
        departedAt: plusMinutes(liftStart, 225),
        // Signed in at the service yard on the far side of the block, 550 m from the
        // position the address geocoded to, and precise about it. Reads as away — which
        // is a fact about two coordinates and not an accusation about an engineer.
        arrival: { latitude: 53.8014, longitude: -1.5429, accuracyM: 8, mocked: false },
        outcome: 'RETURN_REQUIRED',
        outcomeNotes: 'Levelling fault reproduced; encoder signal intermittent.',
        recommendation: 'Replace the car encoder.',
        assignee: { subcontractorId: brightwell.id, trade: 'lift-engineer' },
      },
      {
        status: 'PLANNED',
        plannedStartAt: londonAt(0, 14, 0), plannedEndAt: londonAt(0, 16, 30),
        assignee: { subcontractorId: brightwell.id, trade: 'lift-engineer' },
      },
    ],
  });

  // Raised and acknowledged but not yet planned: these fill "Jobs with no visit".
  await seedJob({
    siteId: leeds.id,
    title: 'Customer WC extractor fan noisy',
    description: 'Extractor in the ground-floor customer WC is rattling. Not affecting use.',
    priority: 'P3_ROUTINE', status: 'OPEN',
    slaStartAt: londonAt(0, 9, 40),
  });

  await seedJob({
    siteId: manchester.id,
    title: 'Staff entrance door closer detached',
    description: 'Closer has come away from the frame and the door no longer self-closes.',
    priority: 'P3_ROUTINE', status: 'ACKNOWLEDGED',
    slaStartAt: londonAt(-1, 15, 10), respondedAt: londonAt(-1, 15, 50),
  });

  // Visits today, spread across the resource rows at 09:00, 11:30 and 14:00.
  await seedJob({
    siteId: manchester.id,
    title: 'Hand dryer not working — customer WC',
    description: 'Hand dryer in the customer WC dead; cleaners report it has been off since yesterday.',
    priority: 'P3_ROUTINE', status: 'COMPLETED',
    slaStartAt: londonAt(-1, 16, 30), respondedAt: londonAt(-1, 16, 50),
    visits: [
      {
        status: 'COMPLETED',
        plannedStartAt: londonAt(0, 9, 0), plannedEndAt: londonAt(0, 10, 0),
        travelStartedAt: londonAt(0, 8, 30), arrivedAt: londonAt(0, 9, 5), departedAt: londonAt(0, 9, 50),
        outcome: 'FIXED',
        outcomeNotes: 'Fused spur isolator found off. Reinstated and tested; no fault with the unit.',
        assignee: engineer(callum, 'multi-skilled'),
      },
    ],
  });

  await seedJob({
    siteId: sheffield.id,
    title: 'Intermittent emergency lighting failure — first floor',
    description: 'Several first-floor fittings dropping out during the daily check. Statutory lighting, so priority is the client\'s log book.',
    priority: 'P3_ROUTINE', status: 'IN_PROGRESS',
    slaStartAt: londonAt(-1, 11, 15), respondedAt: londonAt(-1, 11, 45),
    visits: [
      {
        status: 'ON_SITE',
        plannedStartAt: londonAt(0, 11, 30), plannedEndAt: londonAt(0, 13, 0),
        travelStartedAt: londonAt(0, 11, 0), arrivedAt: londonAt(0, 11, 35),
        assignee: engineer(sam, 'electrician'),
      },
    ],
  });

  await seedJob({
    siteId: leeds.id, assetId: asset('fire-alarm-system').id, type: 'PPM',
    ppmScheduleId: ppmScheduleByCategory['fire-alarm-system']!.id,
    title: 'Quarterly fire alarm inspection and test (BS 5839-1)',
    description: 'Quarterly inspection and functional test of the fire detection and alarm system. Overdue against the schedule; raised and booked.',
    priority: 'P4_PLANNED', status: 'SCHEDULED',
    slaStartAt: londonAt(-14, 9, 0), respondedAt: londonAt(-14, 10, 0),
    visits: [
      {
        status: 'PLANNED',
        plannedStartAt: londonAt(0, 14, 0), plannedEndAt: londonAt(0, 16, 0),
        assignee: engineer(callum, 'multi-skilled'),
      },
    ],
  });

  // Visits planned for today with nobody assigned: these fill "Visits with nobody assigned".
  await seedJob({
    siteId: manchester.id,
    title: 'Roof access hatch not latching',
    description: 'Hatch drops open when released. Roof access restricted until it is made safe.',
    priority: 'P3_ROUTINE', status: 'SCHEDULED',
    slaStartAt: londonAt(-1, 14, 0), respondedAt: londonAt(-1, 14, 45),
    visits: [{ status: 'PLANNED', plannedStartAt: londonAt(0, 11, 30), plannedEndAt: londonAt(0, 12, 30) }],
  });

  await seedJob({
    siteId: sheffield.id,
    title: 'Replace failed LED panels — stockroom',
    description: 'Four 600x600 LED panels out in the stockroom. Stock handling is being done by torchlight.',
    priority: 'P3_ROUTINE', status: 'SCHEDULED',
    slaStartAt: londonAt(-2, 15, 0), respondedAt: londonAt(-2, 15, 30),
    visits: [{ status: 'PLANNED', plannedStartAt: londonAt(0, 14, 0), plannedEndAt: londonAt(0, 15, 30) }],
  });

  // Planned for later in the week, assigned.
  await seedJob({
    siteId: sheffield.id,
    title: 'Relabel distribution board schedules — plant room',
    description: 'Board schedules are handwritten and out of date. Relabel against the latest test results.',
    priority: 'P4_PLANNED', status: 'SCHEDULED',
    slaStartAt: londonAt(-2, 10, 30), respondedAt: londonAt(-2, 12, 0),
    visits: [
      {
        status: 'PLANNED',
        plannedStartAt: londonAt(5, 9, 0), plannedEndAt: londonAt(5, 12, 0),
        assignee: engineer(callum, 'multi-skilled'),
      },
    ],
  });

  await seedJob({
    siteId: leeds.id, assetId: asset('air-handling-unit').id,
    title: 'AHU 1 supply fan vibration',
    description: 'Vibration felt through the plant-room floor when AHU 1 ramps up. Belt and bearings to be checked.',
    priority: 'P3_ROUTINE', status: 'SCHEDULED',
    slaStartAt: londonAt(-1, 13, 20), respondedAt: londonAt(-1, 14, 10),
    visits: [
      {
        status: 'PLANNED',
        plannedStartAt: londonAt(1, 10, 0), plannedEndAt: londonAt(1, 13, 0),
        assignee: engineer(callum, 'multi-skilled'),
      },
    ],
  });

  // Finished work: one fixed inside its target, one fixed late, so the SLA report has
  // both a met and a breached fix to explain.
  await seedJob({
    siteId: leeds.id, assetId: asset('emergency-lighting').id,
    title: 'Replace failed emergency light fitting — stockroom corridor',
    description: 'Fitting failed the monthly flick test. Replace and retest.',
    priority: 'P3_ROUTINE', status: 'COMPLETED',
    slaStartAt: londonAt(-6, 10, 0), respondedAt: londonAt(-6, 10, 30),
    visits: [
      {
        status: 'COMPLETED',
        plannedStartAt: londonAt(-5, 9, 0), plannedEndAt: londonAt(-5, 10, 30),
        travelStartedAt: londonAt(-5, 8, 30), arrivedAt: londonAt(-5, 9, 5), departedAt: londonAt(-5, 10, 20),
        outcome: 'FIXED',
        outcomeNotes: 'Fitting and battery pack replaced. Three-hour duration test passed.',
        assignee: engineer(sam, 'electrician'),
      },
    ],
  });

  const lateStart = londonAt(-12, 13, 0);
  await seedJob({
    siteId: manchester.id,
    title: 'Staff kitchen hot water unit not reaching temperature',
    description: 'Under-sink unit delivering lukewarm water only. Raised by the centre manager.',
    priority: 'P2_URGENT', status: 'COMPLETED',
    slaStartAt: lateStart, respondedAt: plusMinutes(lateStart, 45),
    visits: [
      {
        status: 'COMPLETED',
        plannedStartAt: londonAt(-9, 11, 0), plannedEndAt: londonAt(-9, 13, 0),
        travelStartedAt: londonAt(-9, 10, 15), arrivedAt: londonAt(-9, 11, 30), departedAt: londonAt(-9, 12, 30),
        outcome: 'RETURN_REQUIRED',
        outcomeNotes: 'Thermostat and element both suspect. Element not held on the van.',
        assignee: engineer(dave, 'hvac-engineer'),
      },
      {
        status: 'COMPLETED',
        plannedStartAt: londonAt(-6, 10, 0), plannedEndAt: londonAt(-6, 11, 30),
        travelStartedAt: londonAt(-6, 9, 30), arrivedAt: londonAt(-6, 10, 0), departedAt: londonAt(-6, 11, 15),
        outcome: 'FIXED',
        outcomeNotes: 'Element and thermostat replaced. Delivering at 65°C.',
        assignee: engineer(dave, 'hvac-engineer'),
      },
    ],
  });

  await prisma.numberSequence.createMany({
    data: [
      { orgId: entirefm.id, kind: 'JOB', year, lastValue: jobNumber },
      { orgId: entirefm.id, kind: 'CONTRACT', year: 2026, lastValue: 1 },
    ],
  });

  const counts = {
    organisations: await prisma.organisation.count(),
    users: await prisma.user.count(),
    sites: await prisma.site.count(),
    assets: await prisma.asset.count(),
    assetIdentifiers: await prisma.assetIdentifier.count(),
    regimeTasks: await prisma.maintenanceRegimeTask.count(),
    ppmSchedules: await prisma.ppmSchedule.count(),
    jobs: await prisma.job.count(),
    visits: await prisma.visit.count(),
    jobsWithDeadlines: await prisma.job.count({ where: { fixDueAt: { not: null } } }),
  };

  console.log('Seeded:', counts);
  console.log(
    `\nSign in at /sign-in with any of:\n` +
      people.map((p) => `  ${p.email}  (${p.role.toLowerCase()})`).join('\n') +
      `\n  ian@brightwell-lifts.example  (subcontractor)` +
      `\n\nPassword for all of them: ${password}\n`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
