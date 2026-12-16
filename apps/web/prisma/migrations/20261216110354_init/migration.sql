-- CreateEnum
CREATE TYPE "OrgStatus" AS ENUM ('TRIAL', 'ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "MembershipRole" AS ENUM ('OWNER', 'ADMIN', 'OPERATIONS', 'FINANCE', 'ENGINEER', 'SUBCONTRACTOR', 'CLIENT', 'AUDITOR');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('OPERATIONAL', 'REQUIRES_ATTENTION', 'OUT_OF_SERVICE', 'DECOMMISSIONED');

-- CreateEnum
CREATE TYPE "Criticality" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'BUSINESS_CRITICAL');

-- CreateEnum
CREATE TYPE "BillingModel" AS ENUM ('FIXED_PPM', 'REACTIVE_ON_APPLICATION', 'SCHEDULE_OF_RATES', 'TIME_AND_MATERIALS');

-- CreateEnum
CREATE TYPE "ContractStatus" AS ENUM ('DRAFT', 'ACTIVE', 'EXPIRED', 'TERMINATED');

-- CreateEnum
CREATE TYPE "JobPriority" AS ENUM ('P1_EMERGENCY', 'P2_URGENT', 'P3_ROUTINE', 'P4_PLANNED');

-- CreateEnum
CREATE TYPE "RateBand" AS ENUM ('STANDARD', 'OVERTIME', 'OUT_OF_HOURS', 'WEEKEND', 'BANK_HOLIDAY');

-- CreateEnum
CREATE TYPE "RequestStatus" AS ENUM ('NEW', 'TRIAGED', 'ACCEPTED', 'REJECTED', 'DUPLICATE');

-- CreateEnum
CREATE TYPE "RequestSource" AS ENUM ('PORTAL', 'EMAIL', 'PHONE', 'MOBILE', 'API', 'CLIENT_CAFM');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'SCHEDULED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'APPROVED', 'INVOICED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "JobType" AS ENUM ('REACTIVE', 'PPM', 'INSPECTION', 'REMEDIAL', 'PROJECT', 'QUOTED_WORKS');

-- CreateEnum
CREATE TYPE "VisitStatus" AS ENUM ('PLANNED', 'DISPATCHED', 'TRAVELLING', 'ON_SITE', 'COMPLETED', 'ABORTED');

-- CreateEnum
CREATE TYPE "VisitOutcome" AS ENUM ('FIXED', 'RETURN_REQUIRED', 'PARTS_ON_ORDER', 'NO_ACCESS', 'QUOTE_REQUIRED', 'NO_FAULT_FOUND', 'REFERRED_TO_SPECIALIST');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED', 'FAILED');

-- CreateEnum
CREATE TYPE "ClockStopReason" AS ENUM ('AWAITING_CLIENT_ACCESS', 'AWAITING_PARTS', 'AWAITING_QUOTE_APPROVAL', 'AWAITING_THIRD_PARTY', 'AWAITING_CLIENT_INFORMATION', 'OUT_OF_SCOPE_PENDING_INSTRUCTION');

-- CreateEnum
CREATE TYPE "EvidenceKind" AS ENUM ('PHOTO', 'SIGNATURE', 'DOCUMENT', 'AUDIO', 'VIDEO');

-- CreateEnum
CREATE TYPE "RegimeSource" AS ENUM ('SFG20', 'IN_HOUSE', 'MANUFACTURER');

-- CreateEnum
CREATE TYPE "Frequency" AS ENUM ('WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'TWO_MONTHLY', 'QUARTERLY', 'FOUR_MONTHLY', 'SIX_MONTHLY', 'ANNUAL', 'TWO_YEARLY', 'FIVE_YEARLY');

-- CreateEnum
CREATE TYPE "SkillLevel" AS ENUM ('RED_STATUTORY', 'PINK_MANDATORY', 'AMBER_OPTIONAL', 'GREEN_DISCRETIONARY');

-- CreateEnum
CREATE TYPE "ComplianceOutcome" AS ENUM ('COMPLIANT', 'NON_COMPLIANT', 'NOT_APPLICABLE', 'OVERDUE');

-- CreateEnum
CREATE TYPE "CertificateType" AS ENUM ('LOLER_THOROUGH_EXAMINATION', 'EICR', 'GAS_SAFETY', 'F_GAS_LEAK_CHECK', 'EMERGENCY_LIGHTING_DURATION', 'FIRE_ALARM_SERVICE', 'FIRE_EXTINGUISHER_SERVICE', 'LEGIONELLA_RISK_ASSESSMENT', 'WATER_TEMPERATURE_LOG', 'DRY_RISER_TEST', 'SPRINKLER_SERVICE', 'PAT', 'AIR_CONDITIONING_INSPECTION', 'OTHER');

-- CreateEnum
CREATE TYPE "QuoteStatus" AS ENUM ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "TimeEntryKind" AS ENUM ('TRAVEL', 'ON_SITE', 'WORKSHOP', 'WAITING');

-- CreateEnum
CREATE TYPE "PurchaseOrderStatus" AS ENUM ('DRAFT', 'SENT', 'PART_RECEIVED', 'RECEIVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CostCategory" AS ENUM ('LABOUR', 'TRAVEL', 'MATERIALS', 'SUBCONTRACTOR', 'EXPENSE', 'OTHER');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT', 'AWAITING_APPROVAL', 'SENT', 'PART_PAID', 'PAID', 'OVERDUE', 'CREDITED', 'CANCELLED');

-- CreateTable
CREATE TABLE "organisation" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "legalName" TEXT,
    "status" "OrgStatus" NOT NULL DEFAULT 'TRIAL',
    "timezone" TEXT NOT NULL DEFAULT 'Europe/London',
    "currency" TEXT NOT NULL DEFAULT 'GBP',
    "vatNumber" TEXT,
    "vatRate" DECIMAL(5,2) NOT NULL DEFAULT 20.00,
    "refPrefix" TEXT NOT NULL DEFAULT 'JOB',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "organisation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "avatarUrl" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "membership" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "MembershipRole" NOT NULL,
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "clientId" UUID,
    "subcontractorId" UUID,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "invitedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "joinedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "membership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "team" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "division" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "team_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "team_member" (
    "id" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "isLead" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "team_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "skill" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "requiresCertification" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "skill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "membership_skill" (
    "id" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "skillId" UUID NOT NULL,

    CONSTRAINT "membership_skill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "certification" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "skillId" UUID,
    "name" TEXT NOT NULL,
    "issuer" TEXT,
    "reference" TEXT,
    "issuedOn" DATE,
    "expiresOn" DATE,
    "documentId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "certification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "reference" TEXT,
    "billingAddress" JSONB,
    "accountsEmail" TEXT,
    "paymentTermsDays" INTEGER NOT NULL DEFAULT 30,
    "creditLimit" DECIMAL(12,2),
    "portalEnabled" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "client_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_contact" (
    "id" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "role" TEXT,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "reference" TEXT,
    "addressLine1" TEXT NOT NULL,
    "addressLine2" TEXT,
    "city" TEXT,
    "postcode" TEXT NOT NULL,
    "country" TEXT NOT NULL DEFAULT 'GB',
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "accessNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "site_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "building" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "siteId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "reference" TEXT,
    "floors" INTEGER,
    "grossInternalAreaM2" DECIMAL(12,2),
    "yearBuilt" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "building_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "space" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "buildingId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "floor" TEXT,
    "spaceType" TEXT,
    "areaM2" DECIMAL(12,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "space_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "siteId" UUID NOT NULL,
    "buildingId" UUID,
    "spaceId" UUID,
    "parentId" UUID,
    "assetTag" TEXT,
    "name" TEXT NOT NULL,
    "categoryCode" TEXT NOT NULL,
    "make" TEXT,
    "model" TEXT,
    "serialNumber" TEXT,
    "locationNote" TEXT,
    "installedOn" DATE,
    "warrantyEndsOn" DATE,
    "expectedLifeYears" INTEGER,
    "replacementCost" DECIMAL(12,2),
    "conditionGrade" INTEGER,
    "criticality" "Criticality" NOT NULL DEFAULT 'MEDIUM',
    "isStatutory" BOOLEAN NOT NULL DEFAULT false,
    "status" "AssetStatus" NOT NULL DEFAULT 'OPERATIONAL',
    "qrToken" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "asset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "meter_reading" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "metric" TEXT NOT NULL,
    "value" DECIMAL(14,4) NOT NULL,
    "unit" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL,
    "visitId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "meter_reading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "ContractStatus" NOT NULL DEFAULT 'DRAFT',
    "startsOn" DATE NOT NULL,
    "endsOn" DATE,
    "renewalNoticeOn" DATE,
    "billingModel" "BillingModel" NOT NULL DEFAULT 'REACTIVE_ON_APPLICATION',
    "annualValue" DECIMAL(12,2),
    "periodicCharge" DECIMAL(12,2),
    "billingPeriod" TEXT,
    "coverageCalendarId" UUID,
    "rateCardId" UUID,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "contract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_site" (
    "id" UUID NOT NULL,
    "contractId" UUID NOT NULL,
    "siteId" UUID NOT NULL,

    CONSTRAINT "contract_site_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coverage_calendar" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Europe/London',
    "isAlwaysOpen" BOOLEAN NOT NULL DEFAULT false,
    "holidays" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coverage_calendar_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coverage_window" (
    "id" UUID NOT NULL,
    "calendarId" UUID NOT NULL,
    "dayOfWeek" INTEGER NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,

    CONSTRAINT "coverage_window_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_level" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "contractId" UUID NOT NULL,
    "priority" "JobPriority" NOT NULL,
    "respondMinutes" INTEGER,
    "attendMinutes" INTEGER,
    "fixMinutes" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_level_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_card" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "rate_card_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_card_line" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "rateCardId" UUID NOT NULL,
    "trade" TEXT NOT NULL,
    "band" "RateBand" NOT NULL DEFAULT 'STANDARD',
    "sellPerHour" DECIMAL(12,2) NOT NULL,
    "costPerHour" DECIMAL(12,2) NOT NULL,
    "minimumMinutes" INTEGER NOT NULL DEFAULT 60,

    CONSTRAINT "rate_card_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pricebook_item" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'each',
    "costPrice" DECIMAL(12,2) NOT NULL,
    "sellPrice" DECIMAL(12,2) NOT NULL,
    "nominalCode" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pricebook_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "accountRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subcontractor" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "trades" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "insuranceExpiresOn" DATE,
    "isApproved" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "subcontractor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "request" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "clientId" UUID,
    "siteId" UUID,
    "source" "RequestSource" NOT NULL DEFAULT 'PORTAL',
    "externalRef" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "reportedBy" TEXT,
    "contactPhone" TEXT,
    "contactEmail" TEXT,
    "status" "RequestStatus" NOT NULL DEFAULT 'NEW',
    "rejectedReason" TEXT,
    "duplicateOfId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "triagedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "clientId" UUID NOT NULL,
    "siteId" UUID NOT NULL,
    "contractId" UUID,
    "assetId" UUID,
    "requestId" UUID,
    "ppmScheduleId" UUID,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "type" "JobType" NOT NULL DEFAULT 'REACTIVE',
    "priority" "JobPriority" NOT NULL DEFAULT 'P3_ROUTINE',
    "status" "JobStatus" NOT NULL DEFAULT 'OPEN',
    "slaStartAt" TIMESTAMP(3) NOT NULL,
    "respondDueAt" TIMESTAMP(3),
    "attendDueAt" TIMESTAMP(3),
    "fixDueAt" TIMESTAMP(3),
    "respondedAt" TIMESTAMP(3),
    "attendedAt" TIMESTAMP(3),
    "fixedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelledReason" TEXT,
    "costTotal" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "chargeTotal" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visit" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "status" "VisitStatus" NOT NULL DEFAULT 'PLANNED',
    "plannedStartAt" TIMESTAMP(3),
    "plannedEndAt" TIMESTAMP(3),
    "travelStartedAt" TIMESTAMP(3),
    "arrivedAt" TIMESTAMP(3),
    "departedAt" TIMESTAMP(3),
    "outcome" "VisitOutcome",
    "outcomeNotes" TEXT,
    "recommendation" TEXT,
    "arrivalLatitude" DOUBLE PRECISION,
    "arrivalLongitude" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "visit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visit_assignment" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "userId" UUID,
    "subcontractorId" UUID,
    "isPrimary" BOOLEAN NOT NULL DEFAULT true,
    "trade" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "visit_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "visitId" UUID,
    "assetId" UUID,
    "regimeTaskId" UUID,
    "requiredSkillId" UUID,
    "sequence" INTEGER NOT NULL DEFAULT 1,
    "title" TEXT NOT NULL,
    "instructions" TEXT,
    "status" "TaskStatus" NOT NULL DEFAULT 'PENDING',
    "skippedReason" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sla_clock_stop" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "reason" "ClockStopReason" NOT NULL,
    "note" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sla_clock_stop_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "form_template" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "definition" JSONB NOT NULL,
    "certificateType" "CertificateType",
    "isPublished" BOOLEAN NOT NULL DEFAULT false,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "form_template_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "form_response" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "templateId" UUID NOT NULL,
    "jobId" UUID,
    "visitId" UUID,
    "taskId" UUID,
    "answers" JSONB NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "submittedByUserId" UUID,
    "clientMutationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "form_response_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "kind" "EvidenceKind" NOT NULL,
    "jobId" UUID,
    "visitId" UUID,
    "taskId" UUID,
    "formResponseId" UUID,
    "formFieldId" TEXT,
    "storageKey" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "checksum" TEXT,
    "capturedAt" TIMESTAMP(3),
    "capturedLatitude" DOUBLE PRECISION,
    "capturedLongitude" DOUBLE PRECISION,
    "deviceId" TEXT,
    "caption" TEXT,
    "uploadedByUserId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_regime" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "source" "RegimeSource" NOT NULL DEFAULT 'IN_HOUSE',
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "categoryCode" TEXT NOT NULL,
    "licenceRef" TEXT,
    "synchronisedAt" TIMESTAMP(3),
    "isCurrent" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "maintenance_regime_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_regime_task" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "regimeId" UUID NOT NULL,
    "reference" TEXT,
    "title" TEXT NOT NULL,
    "instructions" TEXT,
    "frequency" "Frequency" NOT NULL,
    "toleranceDays" INTEGER NOT NULL DEFAULT 0,
    "classification" "SkillLevel" NOT NULL DEFAULT 'AMBER_OPTIONAL',
    "standard" TEXT,
    "isStatutory" BOOLEAN NOT NULL DEFAULT false,
    "estimatedMinutes" INTEGER,
    "requiredSkillId" UUID,
    "formTemplateCode" TEXT,

    CONSTRAINT "maintenance_regime_task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ppm_schedule" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "contractId" UUID,
    "siteId" UUID NOT NULL,
    "assetId" UUID,
    "regimeId" UUID NOT NULL,
    "frequency" "Frequency" NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE,
    "lastCompletedOn" DATE,
    "nextDueOn" DATE,
    "leadTimeDays" INTEGER NOT NULL DEFAULT 14,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ppm_schedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_requirement" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "siteId" UUID,
    "assetId" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "standard" TEXT,
    "frequency" "Frequency",
    "isStatutory" BOOLEAN NOT NULL DEFAULT true,
    "dutyHolder" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "compliance_requirement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_record" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "requirementId" UUID NOT NULL,
    "jobId" UUID,
    "certificateId" UUID,
    "outcome" "ComplianceOutcome" NOT NULL,
    "dueOn" DATE NOT NULL,
    "completedOn" DATE,
    "nextDueOn" DATE,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "compliance_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "certificate" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "type" "CertificateType" NOT NULL,
    "assetId" UUID,
    "jobId" UUID,
    "visitId" UUID,
    "formResponseId" UUID,
    "issuedByUserId" UUID,
    "issuerCompetencyId" UUID,
    "issuedOn" DATE NOT NULL,
    "expiresOn" DATE,
    "passed" BOOLEAN NOT NULL,
    "defects" JSONB,
    "documentId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "certificate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quote" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "clientId" UUID NOT NULL,
    "jobId" UUID,
    "title" TEXT NOT NULL,
    "status" "QuoteStatus" NOT NULL DEFAULT 'DRAFT',
    "currentRevisionId" UUID,
    "validUntil" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quote_revision" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "quoteId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "lines" JSONB NOT NULL,
    "netTotal" DECIMAL(12,2) NOT NULL,
    "vatTotal" DECIMAL(12,2) NOT NULL,
    "grossTotal" DECIMAL(12,2) NOT NULL,
    "costTotal" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "notes" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quote_revision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "part" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "pricebookItemId" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantityOnHand" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "reorderLevel" DECIMAL(12,3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "part_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "part_usage" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "visitId" UUID,
    "partId" UUID,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unitCost" DECIMAL(12,2) NOT NULL,
    "unitSell" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "part_usage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_entry" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "visitId" UUID,
    "userId" UUID,
    "kind" "TimeEntryKind" NOT NULL DEFAULT 'ON_SITE',
    "trade" TEXT,
    "band" "RateBand" NOT NULL DEFAULT 'STANDARD',
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "minutes" INTEGER NOT NULL,
    "costPerHour" DECIMAL(12,2),
    "sellPerHour" DECIMAL(12,2),
    "isBillable" BOOLEAN NOT NULL DEFAULT true,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "time_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "visitId" UUID,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "netAmount" DECIMAL(12,2) NOT NULL,
    "vatAmount" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "isRechargeable" BOOLEAN NOT NULL DEFAULT false,
    "rechargeAmount" DECIMAL(12,2),
    "incurredOn" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "jobId" UUID,
    "supplierId" UUID,
    "subcontractorId" UUID,
    "status" "PurchaseOrderStatus" NOT NULL DEFAULT 'DRAFT',
    "lines" JSONB NOT NULL,
    "netTotal" DECIMAL(12,2) NOT NULL,
    "vatTotal" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "grossTotal" DECIMAL(12,2) NOT NULL,
    "expectedOn" DATE,
    "raisedByUserId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchase_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_invoice" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "supplierId" UUID,
    "subcontractorId" UUID,
    "purchaseOrderId" UUID,
    "externalRef" TEXT NOT NULL,
    "netTotal" DECIMAL(12,2) NOT NULL,
    "vatTotal" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "grossTotal" DECIMAL(12,2) NOT NULL,
    "invoicedOn" DATE NOT NULL,
    "dueOn" DATE,
    "varianceAmount" DECIMAL(12,2),
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cost_line" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "category" "CostCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "costAmount" DECIMAL(12,2) NOT NULL,
    "chargeAmount" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "isBillable" BOOLEAN NOT NULL DEFAULT true,
    "sourceType" TEXT NOT NULL,
    "sourceId" UUID,
    "incurredOn" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cost_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "clientId" UUID NOT NULL,
    "contractId" UUID,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "clientPoNumber" TEXT,
    "issuedOn" DATE,
    "dueOn" DATE,
    "netTotal" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "vatTotal" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "grossTotal" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "paidTotal" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "externalRef" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_line" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "jobId" UUID,
    "costLineId" UUID,
    "sequence" INTEGER NOT NULL DEFAULT 1,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL DEFAULT 1,
    "unitPrice" DECIMAL(12,2) NOT NULL,
    "netAmount" DECIMAL(12,2) NOT NULL,
    "vatRate" DECIMAL(5,2) NOT NULL,
    "vatAmount" DECIMAL(12,2) NOT NULL,
    "nominalCode" TEXT,

    CONSTRAINT "invoice_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" TEXT,
    "receivedOn" DATE NOT NULL,
    "externalRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "number_sequence" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "lastValue" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "number_sequence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_event" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "actorUserId" UUID,
    "actorKind" TEXT NOT NULL DEFAULT 'WEB',
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" UUID,
    "changes" JSONB,
    "requestId" TEXT,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_action" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "userId" UUID,
    "capability" TEXT NOT NULL,
    "tool" TEXT,
    "model" TEXT NOT NULL,
    "input" JSONB,
    "output" JSONB,
    "status" TEXT NOT NULL DEFAULT 'PROPOSED',
    "entityType" TEXT,
    "entityId" UUID,
    "approvedByUserId" UUID,
    "approvedAt" TIMESTAMP(3),
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "costPence" INTEGER,
    "latencyMs" INTEGER,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_action_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "recipientUserId" UUID,
    "recipientAddress" TEXT,
    "payload" JSONB,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "sentAt" TIMESTAMP(3),
    "error" TEXT,
    "entityType" TEXT,
    "entityId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "organisation_slug_key" ON "organisation"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "user_email_key" ON "user"("email");

-- CreateIndex
CREATE INDEX "membership_orgId_role_idx" ON "membership"("orgId", "role");

-- CreateIndex
CREATE INDEX "membership_userId_idx" ON "membership"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "membership_orgId_userId_key" ON "membership"("orgId", "userId");

-- CreateIndex
CREATE INDEX "team_orgId_idx" ON "team"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "team_orgId_name_key" ON "team"("orgId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "team_member_teamId_membershipId_key" ON "team_member"("teamId", "membershipId");

-- CreateIndex
CREATE INDEX "skill_orgId_idx" ON "skill"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "skill_orgId_code_key" ON "skill"("orgId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "membership_skill_membershipId_skillId_key" ON "membership_skill"("membershipId", "skillId");

-- CreateIndex
CREATE INDEX "certification_orgId_userId_idx" ON "certification"("orgId", "userId");

-- CreateIndex
CREATE INDEX "certification_orgId_expiresOn_idx" ON "certification"("orgId", "expiresOn");

-- CreateIndex
CREATE INDEX "client_orgId_idx" ON "client"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "client_orgId_name_key" ON "client"("orgId", "name");

-- CreateIndex
CREATE INDEX "client_contact_clientId_idx" ON "client_contact"("clientId");

-- CreateIndex
CREATE INDEX "site_orgId_clientId_idx" ON "site"("orgId", "clientId");

-- CreateIndex
CREATE INDEX "site_orgId_postcode_idx" ON "site"("orgId", "postcode");

-- CreateIndex
CREATE INDEX "building_orgId_siteId_idx" ON "building"("orgId", "siteId");

-- CreateIndex
CREATE INDEX "space_orgId_buildingId_idx" ON "space"("orgId", "buildingId");

-- CreateIndex
CREATE UNIQUE INDEX "asset_qrToken_key" ON "asset"("qrToken");

-- CreateIndex
CREATE INDEX "asset_orgId_siteId_idx" ON "asset"("orgId", "siteId");

-- CreateIndex
CREATE INDEX "asset_orgId_categoryCode_idx" ON "asset"("orgId", "categoryCode");

-- CreateIndex
CREATE INDEX "asset_orgId_isStatutory_idx" ON "asset"("orgId", "isStatutory");

-- CreateIndex
CREATE UNIQUE INDEX "asset_orgId_assetTag_key" ON "asset"("orgId", "assetTag");

-- CreateIndex
CREATE INDEX "meter_reading_orgId_assetId_metric_readAt_idx" ON "meter_reading"("orgId", "assetId", "metric", "readAt");

-- CreateIndex
CREATE INDEX "contract_orgId_clientId_idx" ON "contract"("orgId", "clientId");

-- CreateIndex
CREATE INDEX "contract_orgId_status_idx" ON "contract"("orgId", "status");

-- CreateIndex
CREATE INDEX "contract_orgId_renewalNoticeOn_idx" ON "contract"("orgId", "renewalNoticeOn");

-- CreateIndex
CREATE UNIQUE INDEX "contract_orgId_reference_key" ON "contract"("orgId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "contract_site_contractId_siteId_key" ON "contract_site"("contractId", "siteId");

-- CreateIndex
CREATE UNIQUE INDEX "coverage_calendar_orgId_name_key" ON "coverage_calendar"("orgId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "coverage_window_calendarId_dayOfWeek_startMinute_key" ON "coverage_window"("calendarId", "dayOfWeek", "startMinute");

-- CreateIndex
CREATE INDEX "service_level_orgId_contractId_idx" ON "service_level"("orgId", "contractId");

-- CreateIndex
CREATE UNIQUE INDEX "service_level_contractId_priority_key" ON "service_level"("contractId", "priority");

-- CreateIndex
CREATE INDEX "rate_card_orgId_idx" ON "rate_card"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "rate_card_orgId_name_effectiveFrom_key" ON "rate_card"("orgId", "name", "effectiveFrom");

-- CreateIndex
CREATE INDEX "rate_card_line_orgId_rateCardId_idx" ON "rate_card_line"("orgId", "rateCardId");

-- CreateIndex
CREATE UNIQUE INDEX "rate_card_line_rateCardId_trade_band_key" ON "rate_card_line"("rateCardId", "trade", "band");

-- CreateIndex
CREATE INDEX "pricebook_item_orgId_idx" ON "pricebook_item"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "pricebook_item_orgId_code_key" ON "pricebook_item"("orgId", "code");

-- CreateIndex
CREATE INDEX "supplier_orgId_idx" ON "supplier"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_orgId_name_key" ON "supplier"("orgId", "name");

-- CreateIndex
CREATE INDEX "subcontractor_orgId_idx" ON "subcontractor"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "subcontractor_orgId_name_key" ON "subcontractor"("orgId", "name");

-- CreateIndex
CREATE INDEX "request_orgId_status_idx" ON "request"("orgId", "status");

-- CreateIndex
CREATE INDEX "request_orgId_receivedAt_idx" ON "request"("orgId", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "request_orgId_reference_key" ON "request"("orgId", "reference");

-- CreateIndex
CREATE INDEX "job_orgId_status_idx" ON "job"("orgId", "status");

-- CreateIndex
CREATE INDEX "job_orgId_clientId_status_idx" ON "job"("orgId", "clientId", "status");

-- CreateIndex
CREATE INDEX "job_orgId_siteId_idx" ON "job"("orgId", "siteId");

-- CreateIndex
CREATE INDEX "job_orgId_fixDueAt_idx" ON "job"("orgId", "fixDueAt");

-- CreateIndex
CREATE INDEX "job_orgId_contractId_idx" ON "job"("orgId", "contractId");

-- CreateIndex
CREATE UNIQUE INDEX "job_orgId_reference_key" ON "job"("orgId", "reference");

-- CreateIndex
CREATE INDEX "visit_orgId_status_idx" ON "visit"("orgId", "status");

-- CreateIndex
CREATE INDEX "visit_orgId_plannedStartAt_idx" ON "visit"("orgId", "plannedStartAt");

-- CreateIndex
CREATE UNIQUE INDEX "visit_jobId_sequence_key" ON "visit"("jobId", "sequence");

-- CreateIndex
CREATE INDEX "visit_assignment_orgId_visitId_idx" ON "visit_assignment"("orgId", "visitId");

-- CreateIndex
CREATE INDEX "visit_assignment_orgId_userId_idx" ON "visit_assignment"("orgId", "userId");

-- CreateIndex
CREATE INDEX "task_orgId_jobId_idx" ON "task"("orgId", "jobId");

-- CreateIndex
CREATE INDEX "task_orgId_visitId_idx" ON "task"("orgId", "visitId");

-- CreateIndex
CREATE INDEX "task_orgId_assetId_idx" ON "task"("orgId", "assetId");

-- CreateIndex
CREATE INDEX "sla_clock_stop_orgId_jobId_idx" ON "sla_clock_stop"("orgId", "jobId");

-- CreateIndex
CREATE INDEX "form_template_orgId_code_idx" ON "form_template"("orgId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "form_template_orgId_code_version_key" ON "form_template"("orgId", "code", "version");

-- CreateIndex
CREATE INDEX "form_response_orgId_jobId_idx" ON "form_response"("orgId", "jobId");

-- CreateIndex
CREATE INDEX "form_response_orgId_templateId_idx" ON "form_response"("orgId", "templateId");

-- CreateIndex
CREATE UNIQUE INDEX "form_response_orgId_clientMutationId_key" ON "form_response"("orgId", "clientMutationId");

-- CreateIndex
CREATE INDEX "evidence_orgId_jobId_idx" ON "evidence"("orgId", "jobId");

-- CreateIndex
CREATE INDEX "evidence_orgId_visitId_idx" ON "evidence"("orgId", "visitId");

-- CreateIndex
CREATE INDEX "maintenance_regime_orgId_categoryCode_isCurrent_idx" ON "maintenance_regime"("orgId", "categoryCode", "isCurrent");

-- CreateIndex
CREATE UNIQUE INDEX "maintenance_regime_orgId_code_version_key" ON "maintenance_regime"("orgId", "code", "version");

-- CreateIndex
CREATE INDEX "maintenance_regime_task_orgId_regimeId_idx" ON "maintenance_regime_task"("orgId", "regimeId");

-- CreateIndex
CREATE INDEX "ppm_schedule_orgId_nextDueOn_idx" ON "ppm_schedule"("orgId", "nextDueOn");

-- CreateIndex
CREATE INDEX "ppm_schedule_orgId_siteId_idx" ON "ppm_schedule"("orgId", "siteId");

-- CreateIndex
CREATE INDEX "ppm_schedule_orgId_assetId_idx" ON "ppm_schedule"("orgId", "assetId");

-- CreateIndex
CREATE INDEX "compliance_requirement_orgId_siteId_idx" ON "compliance_requirement"("orgId", "siteId");

-- CreateIndex
CREATE INDEX "compliance_requirement_orgId_assetId_idx" ON "compliance_requirement"("orgId", "assetId");

-- CreateIndex
CREATE INDEX "compliance_record_orgId_requirementId_dueOn_idx" ON "compliance_record"("orgId", "requirementId", "dueOn");

-- CreateIndex
CREATE INDEX "compliance_record_orgId_outcome_idx" ON "compliance_record"("orgId", "outcome");

-- CreateIndex
CREATE INDEX "certificate_orgId_type_expiresOn_idx" ON "certificate"("orgId", "type", "expiresOn");

-- CreateIndex
CREATE INDEX "certificate_orgId_assetId_idx" ON "certificate"("orgId", "assetId");

-- CreateIndex
CREATE UNIQUE INDEX "certificate_orgId_reference_key" ON "certificate"("orgId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "quote_currentRevisionId_key" ON "quote"("currentRevisionId");

-- CreateIndex
CREATE INDEX "quote_orgId_status_idx" ON "quote"("orgId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "quote_orgId_reference_key" ON "quote"("orgId", "reference");

-- CreateIndex
CREATE INDEX "quote_revision_orgId_quoteId_idx" ON "quote_revision"("orgId", "quoteId");

-- CreateIndex
CREATE UNIQUE INDEX "quote_revision_quoteId_revision_key" ON "quote_revision"("quoteId", "revision");

-- CreateIndex
CREATE INDEX "part_orgId_idx" ON "part"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "part_orgId_code_key" ON "part"("orgId", "code");

-- CreateIndex
CREATE INDEX "part_usage_orgId_jobId_idx" ON "part_usage"("orgId", "jobId");

-- CreateIndex
CREATE INDEX "time_entry_orgId_jobId_idx" ON "time_entry"("orgId", "jobId");

-- CreateIndex
CREATE INDEX "time_entry_orgId_userId_startedAt_idx" ON "time_entry"("orgId", "userId", "startedAt");

-- CreateIndex
CREATE INDEX "expense_orgId_jobId_idx" ON "expense"("orgId", "jobId");

-- CreateIndex
CREATE INDEX "purchase_order_orgId_status_idx" ON "purchase_order"("orgId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_orgId_reference_key" ON "purchase_order"("orgId", "reference");

-- CreateIndex
CREATE INDEX "supplier_invoice_orgId_purchaseOrderId_idx" ON "supplier_invoice"("orgId", "purchaseOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_invoice_orgId_supplierId_externalRef_key" ON "supplier_invoice"("orgId", "supplierId", "externalRef");

-- CreateIndex
CREATE INDEX "cost_line_orgId_jobId_idx" ON "cost_line"("orgId", "jobId");

-- CreateIndex
CREATE INDEX "cost_line_orgId_category_idx" ON "cost_line"("orgId", "category");

-- CreateIndex
CREATE UNIQUE INDEX "cost_line_orgId_sourceType_sourceId_key" ON "cost_line"("orgId", "sourceType", "sourceId");

-- CreateIndex
CREATE INDEX "invoice_orgId_status_idx" ON "invoice"("orgId", "status");

-- CreateIndex
CREATE INDEX "invoice_orgId_clientId_status_idx" ON "invoice"("orgId", "clientId", "status");

-- CreateIndex
CREATE INDEX "invoice_orgId_dueOn_idx" ON "invoice"("orgId", "dueOn");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_orgId_reference_key" ON "invoice"("orgId", "reference");

-- CreateIndex
CREATE INDEX "invoice_line_orgId_invoiceId_idx" ON "invoice_line"("orgId", "invoiceId");

-- CreateIndex
CREATE INDEX "invoice_line_orgId_jobId_idx" ON "invoice_line"("orgId", "jobId");

-- CreateIndex
CREATE INDEX "payment_orgId_invoiceId_idx" ON "payment"("orgId", "invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "number_sequence_orgId_kind_year_key" ON "number_sequence"("orgId", "kind", "year");

-- CreateIndex
CREATE INDEX "audit_event_orgId_entityType_entityId_idx" ON "audit_event"("orgId", "entityType", "entityId");

-- CreateIndex
CREATE INDEX "audit_event_orgId_occurredAt_idx" ON "audit_event"("orgId", "occurredAt");

-- CreateIndex
CREATE INDEX "ai_action_orgId_capability_createdAt_idx" ON "ai_action"("orgId", "capability", "createdAt");

-- CreateIndex
CREATE INDEX "ai_action_orgId_status_idx" ON "ai_action"("orgId", "status");

-- CreateIndex
CREATE INDEX "notification_orgId_status_idx" ON "notification"("orgId", "status");

-- CreateIndex
CREATE INDEX "notification_orgId_recipientUserId_idx" ON "notification"("orgId", "recipientUserId");

-- AddForeignKey
ALTER TABLE "membership" ADD CONSTRAINT "membership_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membership" ADD CONSTRAINT "membership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membership" ADD CONSTRAINT "membership_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membership" ADD CONSTRAINT "membership_subcontractorId_fkey" FOREIGN KEY ("subcontractorId") REFERENCES "subcontractor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team" ADD CONSTRAINT "team_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_member" ADD CONSTRAINT "team_member_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_member" ADD CONSTRAINT "team_member_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "membership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skill" ADD CONSTRAINT "skill_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membership_skill" ADD CONSTRAINT "membership_skill_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "membership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membership_skill" ADD CONSTRAINT "membership_skill_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "skill"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certification" ADD CONSTRAINT "certification_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certification" ADD CONSTRAINT "certification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certification" ADD CONSTRAINT "certification_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "skill"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certification" ADD CONSTRAINT "certification_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "evidence"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client" ADD CONSTRAINT "client_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_contact" ADD CONSTRAINT "client_contact_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "site" ADD CONSTRAINT "site_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "site" ADD CONSTRAINT "site_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "building" ADD CONSTRAINT "building_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "building" ADD CONSTRAINT "building_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "site"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "space" ADD CONSTRAINT "space_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "space" ADD CONSTRAINT "space_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "building"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset" ADD CONSTRAINT "asset_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset" ADD CONSTRAINT "asset_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "site"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset" ADD CONSTRAINT "asset_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "building"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset" ADD CONSTRAINT "asset_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "space"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset" ADD CONSTRAINT "asset_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meter_reading" ADD CONSTRAINT "meter_reading_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meter_reading" ADD CONSTRAINT "meter_reading_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "asset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meter_reading" ADD CONSTRAINT "meter_reading_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract" ADD CONSTRAINT "contract_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract" ADD CONSTRAINT "contract_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract" ADD CONSTRAINT "contract_coverageCalendarId_fkey" FOREIGN KEY ("coverageCalendarId") REFERENCES "coverage_calendar"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract" ADD CONSTRAINT "contract_rateCardId_fkey" FOREIGN KEY ("rateCardId") REFERENCES "rate_card"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_site" ADD CONSTRAINT "contract_site_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_site" ADD CONSTRAINT "contract_site_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "site"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coverage_calendar" ADD CONSTRAINT "coverage_calendar_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coverage_window" ADD CONSTRAINT "coverage_window_calendarId_fkey" FOREIGN KEY ("calendarId") REFERENCES "coverage_calendar"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_level" ADD CONSTRAINT "service_level_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_level" ADD CONSTRAINT "service_level_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_card" ADD CONSTRAINT "rate_card_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_card_line" ADD CONSTRAINT "rate_card_line_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_card_line" ADD CONSTRAINT "rate_card_line_rateCardId_fkey" FOREIGN KEY ("rateCardId") REFERENCES "rate_card"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricebook_item" ADD CONSTRAINT "pricebook_item_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier" ADD CONSTRAINT "supplier_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subcontractor" ADD CONSTRAINT "subcontractor_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request" ADD CONSTRAINT "request_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request" ADD CONSTRAINT "request_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request" ADD CONSTRAINT "request_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "site"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request" ADD CONSTRAINT "request_duplicateOfId_fkey" FOREIGN KEY ("duplicateOfId") REFERENCES "request"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job" ADD CONSTRAINT "job_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job" ADD CONSTRAINT "job_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job" ADD CONSTRAINT "job_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "site"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job" ADD CONSTRAINT "job_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "contract"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job" ADD CONSTRAINT "job_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job" ADD CONSTRAINT "job_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "request"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job" ADD CONSTRAINT "job_ppmScheduleId_fkey" FOREIGN KEY ("ppmScheduleId") REFERENCES "ppm_schedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit" ADD CONSTRAINT "visit_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit" ADD CONSTRAINT "visit_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_assignment" ADD CONSTRAINT "visit_assignment_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_assignment" ADD CONSTRAINT "visit_assignment_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_assignment" ADD CONSTRAINT "visit_assignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_assignment" ADD CONSTRAINT "visit_assignment_subcontractorId_fkey" FOREIGN KEY ("subcontractorId") REFERENCES "subcontractor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task" ADD CONSTRAINT "task_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task" ADD CONSTRAINT "task_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task" ADD CONSTRAINT "task_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task" ADD CONSTRAINT "task_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task" ADD CONSTRAINT "task_regimeTaskId_fkey" FOREIGN KEY ("regimeTaskId") REFERENCES "maintenance_regime_task"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task" ADD CONSTRAINT "task_requiredSkillId_fkey" FOREIGN KEY ("requiredSkillId") REFERENCES "skill"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sla_clock_stop" ADD CONSTRAINT "sla_clock_stop_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sla_clock_stop" ADD CONSTRAINT "sla_clock_stop_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_template" ADD CONSTRAINT "form_template_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_response" ADD CONSTRAINT "form_response_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_response" ADD CONSTRAINT "form_response_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "form_template"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_response" ADD CONSTRAINT "form_response_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_response" ADD CONSTRAINT "form_response_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_response" ADD CONSTRAINT "form_response_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "task"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "task"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_formResponseId_fkey" FOREIGN KEY ("formResponseId") REFERENCES "form_response"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_regime" ADD CONSTRAINT "maintenance_regime_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_regime_task" ADD CONSTRAINT "maintenance_regime_task_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_regime_task" ADD CONSTRAINT "maintenance_regime_task_regimeId_fkey" FOREIGN KEY ("regimeId") REFERENCES "maintenance_regime"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_regime_task" ADD CONSTRAINT "maintenance_regime_task_requiredSkillId_fkey" FOREIGN KEY ("requiredSkillId") REFERENCES "skill"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ppm_schedule" ADD CONSTRAINT "ppm_schedule_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ppm_schedule" ADD CONSTRAINT "ppm_schedule_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "contract"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ppm_schedule" ADD CONSTRAINT "ppm_schedule_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "site"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ppm_schedule" ADD CONSTRAINT "ppm_schedule_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "asset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ppm_schedule" ADD CONSTRAINT "ppm_schedule_regimeId_fkey" FOREIGN KEY ("regimeId") REFERENCES "maintenance_regime"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_requirement" ADD CONSTRAINT "compliance_requirement_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_requirement" ADD CONSTRAINT "compliance_requirement_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "site"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_requirement" ADD CONSTRAINT "compliance_requirement_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "asset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_record" ADD CONSTRAINT "compliance_record_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_record" ADD CONSTRAINT "compliance_record_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "compliance_requirement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_record" ADD CONSTRAINT "compliance_record_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_record" ADD CONSTRAINT "compliance_record_certificateId_fkey" FOREIGN KEY ("certificateId") REFERENCES "certificate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate" ADD CONSTRAINT "certificate_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate" ADD CONSTRAINT "certificate_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate" ADD CONSTRAINT "certificate_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate" ADD CONSTRAINT "certificate_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate" ADD CONSTRAINT "certificate_formResponseId_fkey" FOREIGN KEY ("formResponseId") REFERENCES "form_response"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate" ADD CONSTRAINT "certificate_issuerCompetencyId_fkey" FOREIGN KEY ("issuerCompetencyId") REFERENCES "certification"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate" ADD CONSTRAINT "certificate_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "evidence"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote" ADD CONSTRAINT "quote_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote" ADD CONSTRAINT "quote_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote" ADD CONSTRAINT "quote_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_revision" ADD CONSTRAINT "quote_revision_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_revision" ADD CONSTRAINT "quote_revision_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "quote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "part" ADD CONSTRAINT "part_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "part" ADD CONSTRAINT "part_pricebookItemId_fkey" FOREIGN KEY ("pricebookItemId") REFERENCES "pricebook_item"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "part_usage" ADD CONSTRAINT "part_usage_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "part_usage" ADD CONSTRAINT "part_usage_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "part_usage" ADD CONSTRAINT "part_usage_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "part_usage" ADD CONSTRAINT "part_usage_partId_fkey" FOREIGN KEY ("partId") REFERENCES "part"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_entry" ADD CONSTRAINT "time_entry_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_entry" ADD CONSTRAINT "time_entry_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_entry" ADD CONSTRAINT "time_entry_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_entry" ADD CONSTRAINT "time_entry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense" ADD CONSTRAINT "expense_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense" ADD CONSTRAINT "expense_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense" ADD CONSTRAINT "expense_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_subcontractorId_fkey" FOREIGN KEY ("subcontractorId") REFERENCES "subcontractor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoice" ADD CONSTRAINT "supplier_invoice_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoice" ADD CONSTRAINT "supplier_invoice_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoice" ADD CONSTRAINT "supplier_invoice_subcontractorId_fkey" FOREIGN KEY ("subcontractorId") REFERENCES "subcontractor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoice" ADD CONSTRAINT "supplier_invoice_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "purchase_order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_line" ADD CONSTRAINT "cost_line_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_line" ADD CONSTRAINT "cost_line_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "contract"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_costLineId_fkey" FOREIGN KEY ("costLineId") REFERENCES "cost_line"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "number_sequence" ADD CONSTRAINT "number_sequence_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_event" ADD CONSTRAINT "audit_event_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_event" ADD CONSTRAINT "audit_event_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_action" ADD CONSTRAINT "ai_action_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_action" ADD CONSTRAINT "ai_action_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
