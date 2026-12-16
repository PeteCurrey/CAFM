-- Row-level security.
--
-- Defence in depth. The application's data-access layer already injects orgId into
-- every query; these policies make a forgotten `where` clause fail closed instead of
-- leaking another tenant's data. FORCE ROW LEVEL SECURITY applies them to the table
-- owner too, so migrations are the only thing that can see across tenants.

CREATE SCHEMA IF NOT EXISTS app;

-- The tenant for the current transaction. Returns NULL when unset, so every policy
-- evaluates to NULL and no rows are visible: default deny.
CREATE OR REPLACE FUNCTION app.current_org_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.org_id', true), '')::uuid;
$$;

-- Runtime role. Not a superuser and not the table owner, so it cannot bypass RLS.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cafm_app') THEN
    CREATE ROLE cafm_app LOGIN PASSWORD 'cafm_app';
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO cafm_app;
GRANT USAGE ON SCHEMA app TO cafm_app;
GRANT EXECUTE ON FUNCTION app.current_org_id() TO cafm_app;

-- ── Tenant-owned tables ──────────────────────────────────────────────────────

ALTER TABLE "ai_action" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_action" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ai_action"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "ai_action" TO cafm_app;

ALTER TABLE "asset" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "asset" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "asset"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "asset" TO cafm_app;

ALTER TABLE "audit_event" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_event" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "audit_event"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT ON "audit_event" TO cafm_app;

ALTER TABLE "building" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "building" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "building"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "building" TO cafm_app;

ALTER TABLE "certificate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "certificate" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "certificate"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "certificate" TO cafm_app;

ALTER TABLE "certification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "certification" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "certification"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "certification" TO cafm_app;

ALTER TABLE "client" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "client" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "client"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "client" TO cafm_app;

ALTER TABLE "compliance_record" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "compliance_record" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "compliance_record"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "compliance_record" TO cafm_app;

ALTER TABLE "compliance_requirement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "compliance_requirement" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "compliance_requirement"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "compliance_requirement" TO cafm_app;

ALTER TABLE "contract" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "contract" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "contract"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "contract" TO cafm_app;

ALTER TABLE "cost_line" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cost_line" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "cost_line"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "cost_line" TO cafm_app;

ALTER TABLE "coverage_calendar" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "coverage_calendar" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "coverage_calendar"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "coverage_calendar" TO cafm_app;

ALTER TABLE "evidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "evidence" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "evidence"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "evidence" TO cafm_app;

ALTER TABLE "expense" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "expense" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "expense"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "expense" TO cafm_app;

ALTER TABLE "form_response" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "form_response" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "form_response"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "form_response" TO cafm_app;

ALTER TABLE "form_template" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "form_template" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "form_template"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "form_template" TO cafm_app;

ALTER TABLE "invoice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoice" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "invoice"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "invoice" TO cafm_app;

ALTER TABLE "invoice_line" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoice_line" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "invoice_line"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "invoice_line" TO cafm_app;

ALTER TABLE "job" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "job" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "job"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "job" TO cafm_app;

ALTER TABLE "maintenance_regime" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "maintenance_regime" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "maintenance_regime"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "maintenance_regime" TO cafm_app;

ALTER TABLE "maintenance_regime_task" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "maintenance_regime_task" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "maintenance_regime_task"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "maintenance_regime_task" TO cafm_app;

ALTER TABLE "membership" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "membership" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "membership"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "membership" TO cafm_app;

ALTER TABLE "meter_reading" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "meter_reading" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "meter_reading"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "meter_reading" TO cafm_app;

ALTER TABLE "notification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "notification"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "notification" TO cafm_app;

ALTER TABLE "number_sequence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "number_sequence" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "number_sequence"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "number_sequence" TO cafm_app;

ALTER TABLE "part" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "part" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "part"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "part" TO cafm_app;

ALTER TABLE "part_usage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "part_usage" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "part_usage"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "part_usage" TO cafm_app;

ALTER TABLE "payment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "payment"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "payment" TO cafm_app;

ALTER TABLE "ppm_schedule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ppm_schedule" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ppm_schedule"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "ppm_schedule" TO cafm_app;

ALTER TABLE "pricebook_item" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pricebook_item" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pricebook_item"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "pricebook_item" TO cafm_app;

ALTER TABLE "purchase_order" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "purchase_order" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "purchase_order"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "purchase_order" TO cafm_app;

ALTER TABLE "quote" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "quote" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "quote"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "quote" TO cafm_app;

ALTER TABLE "quote_revision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "quote_revision" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "quote_revision"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "quote_revision" TO cafm_app;

ALTER TABLE "rate_card" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rate_card" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "rate_card"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "rate_card" TO cafm_app;

ALTER TABLE "rate_card_line" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rate_card_line" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "rate_card_line"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "rate_card_line" TO cafm_app;

ALTER TABLE "request" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "request" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "request"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "request" TO cafm_app;

ALTER TABLE "service_level" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "service_level" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "service_level"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "service_level" TO cafm_app;

ALTER TABLE "site" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "site" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "site"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "site" TO cafm_app;

ALTER TABLE "skill" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "skill" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "skill"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "skill" TO cafm_app;

ALTER TABLE "sla_clock_stop" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sla_clock_stop" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "sla_clock_stop"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "sla_clock_stop" TO cafm_app;

ALTER TABLE "space" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "space" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "space"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "space" TO cafm_app;

ALTER TABLE "subcontractor" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subcontractor" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "subcontractor"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "subcontractor" TO cafm_app;

ALTER TABLE "supplier" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "supplier" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "supplier"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "supplier" TO cafm_app;

ALTER TABLE "supplier_invoice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "supplier_invoice" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "supplier_invoice"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "supplier_invoice" TO cafm_app;

ALTER TABLE "task" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "task"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "task" TO cafm_app;

ALTER TABLE "team" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "team" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "team"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "team" TO cafm_app;

ALTER TABLE "time_entry" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "time_entry" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "time_entry"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "time_entry" TO cafm_app;

ALTER TABLE "visit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "visit" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "visit"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "visit" TO cafm_app;

ALTER TABLE "visit_assignment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "visit_assignment" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "visit_assignment"
  USING ("orgId" = app.current_org_id())
  WITH CHECK ("orgId" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "visit_assignment" TO cafm_app;

-- ── The tenant row itself ────────────────────────────────────────────────────
ALTER TABLE "organisation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organisation" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "organisation"
  USING ("id" = app.current_org_id())
  WITH CHECK ("id" = app.current_org_id());
GRANT SELECT, INSERT, UPDATE ON "organisation" TO cafm_app;

-- ── Child tables, reached through a parent that carries orgId ────────────────

ALTER TABLE "client_contact" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "client_contact" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "client_contact"
  USING (EXISTS (SELECT 1 FROM "client" p WHERE p."id" = "client_contact"."clientId"
                   AND p."orgId" = app.current_org_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM "client" p WHERE p."id" = "client_contact"."clientId"
                        AND p."orgId" = app.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON "client_contact" TO cafm_app;

ALTER TABLE "contract_site" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "contract_site" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "contract_site"
  USING (EXISTS (SELECT 1 FROM "contract" p WHERE p."id" = "contract_site"."contractId"
                   AND p."orgId" = app.current_org_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM "contract" p WHERE p."id" = "contract_site"."contractId"
                        AND p."orgId" = app.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON "contract_site" TO cafm_app;

ALTER TABLE "coverage_window" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "coverage_window" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "coverage_window"
  USING (EXISTS (SELECT 1 FROM "coverage_calendar" p WHERE p."id" = "coverage_window"."calendarId"
                   AND p."orgId" = app.current_org_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM "coverage_calendar" p WHERE p."id" = "coverage_window"."calendarId"
                        AND p."orgId" = app.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON "coverage_window" TO cafm_app;

ALTER TABLE "membership_skill" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "membership_skill" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "membership_skill"
  USING (EXISTS (SELECT 1 FROM "membership" p WHERE p."id" = "membership_skill"."membershipId"
                   AND p."orgId" = app.current_org_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM "membership" p WHERE p."id" = "membership_skill"."membershipId"
                        AND p."orgId" = app.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON "membership_skill" TO cafm_app;

ALTER TABLE "team_member" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "team_member" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "team_member"
  USING (EXISTS (SELECT 1 FROM "team" p WHERE p."id" = "team_member"."teamId"
                   AND p."orgId" = app.current_org_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM "team" p WHERE p."id" = "team_member"."teamId"
                        AND p."orgId" = app.current_org_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON "team_member" TO cafm_app;

-- ── Identities ───────────────────────────────────────────────────────────────
-- A User is a shared identity: the same person may work for two FM companies. A
-- tenant may only see identities that hold a membership in that tenant. Inserts are
-- allowed so that inviting a new person can create their identity first; the
-- membership insert that follows is itself policy-checked.
ALTER TABLE "user" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_members_only ON "user" FOR SELECT
  USING (EXISTS (SELECT 1 FROM "membership" m WHERE m."userId" = "user"."id"
                   AND m."orgId" = app.current_org_id()));
CREATE POLICY tenant_members_insert ON "user" FOR INSERT WITH CHECK (true);
CREATE POLICY tenant_members_update ON "user" FOR UPDATE
  USING (EXISTS (SELECT 1 FROM "membership" m WHERE m."userId" = "user"."id"
                   AND m."orgId" = app.current_org_id()));
GRANT SELECT, INSERT, UPDATE ON "user" TO cafm_app;

-- Sequences are not used for ids (uuid defaults), but grant for completeness.
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO cafm_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO cafm_app;
