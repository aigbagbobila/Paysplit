-- Profile/onboarding fields, wallet targets/types, named split rules and
-- historical rule snapshots (unblocks PUT /split-rules after runs).

CREATE TYPE "OnboardingStep" AS ENUM ('IDENTITY', 'FINANCIAL_SETUP', 'COMPLETE');
CREATE TYPE "WalletType" AS ENUM ('SAVINGS', 'BILLS', 'GOAL');

ALTER TABLE "users"
    ADD COLUMN "onboarding_step" "OnboardingStep" NOT NULL DEFAULT 'IDENTITY',
    ADD COLUMN "employer_name" TEXT,
    ADD COLUMN "expected_salary_kobo" BIGINT,
    ADD COLUMN "expected_payday" SMALLINT,
    ADD COLUMN "verification_country" CHAR(2),
    ADD COLUMN "verification_location" TEXT;

ALTER TABLE "users"
    ADD CONSTRAINT "users_expected_salary_positive_check"
        CHECK ("expected_salary_kobo" IS NULL OR "expected_salary_kobo" > 0),
    ADD CONSTRAINT "users_expected_payday_range_check"
        CHECK ("expected_payday" IS NULL OR ("expected_payday" BETWEEN 1 AND 28));

ALTER TABLE "savings_wallets"
    ADD COLUMN "type" "WalletType" NOT NULL DEFAULT 'SAVINGS',
    ADD COLUMN "purpose" TEXT,
    ADD COLUMN "target_kobo" BIGINT;

ALTER TABLE "savings_wallets"
    ADD CONSTRAINT "savings_wallets_target_positive_check"
        CHECK ("target_kobo" IS NULL OR "target_kobo" > 0);

ALTER TABLE "split_rules"
    ADD COLUMN "name" TEXT;
UPDATE "split_rules" SET "name" = 'Rule ' || "priority" WHERE "name" IS NULL;
ALTER TABLE "split_rules" ALTER COLUMN "name" SET NOT NULL;

ALTER TABLE "split_run_items"
    ADD COLUMN "source_rule_id" UUID,
    ADD COLUMN "rule_name" TEXT;
UPDATE "split_run_items" SET "source_rule_id" = "rule_id" WHERE "source_rule_id" IS NULL;
UPDATE "split_run_items" i
    SET "rule_name" = r."name"
    FROM "split_rules" r
    WHERE i."rule_id" = r."id" AND i."rule_name" IS NULL;
UPDATE "split_run_items"
    SET "rule_name" = 'Rule ' || "priority"
    WHERE "rule_name" IS NULL;
ALTER TABLE "split_run_items" ALTER COLUMN "source_rule_id" SET NOT NULL;
ALTER TABLE "split_run_items" ALTER COLUMN "rule_name" SET NOT NULL;

ALTER TABLE "split_run_items" ALTER COLUMN "rule_id" DROP NOT NULL;
ALTER TABLE "split_run_items" DROP CONSTRAINT "split_run_items_rule_id_fkey";
ALTER TABLE "split_run_items"
    ADD CONSTRAINT "split_run_items_rule_id_fkey"
        FOREIGN KEY ("rule_id") REFERENCES "split_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "transfers_user_id_created_at_idx" ON "transfers"("user_id", "created_at");
