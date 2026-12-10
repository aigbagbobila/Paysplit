-- Initial PaySplit schema.
-- Hand-written to mirror prisma/schema.prisma; regenerate with
-- `prisma migrate diff` once dependencies can be installed.

-- Enums
CREATE TYPE "KycStatus" AS ENUM ('NOT_STARTED', 'PENDING', 'VERIFIED', 'FAILED');
CREATE TYPE "CollectionAccountStatus" AS ENUM ('PENDING', 'ACTIVE', 'FAILED', 'DEALLOCATED');
CREATE TYPE "BeneficiaryStatus" AS ENUM ('ACTIVE', 'ARCHIVED');
CREATE TYPE "RuleKind" AS ENUM ('FIXED', 'PERCENT');
CREATE TYPE "DestinationType" AS ENUM ('BENEFICIARY', 'SAVINGS');
CREATE TYPE "PayInSource" AS ENUM ('WEBHOOK', 'POLL', 'SANDBOX_SIM');
CREATE TYPE "PayInStatus" AS ENUM ('RECEIVED', 'SPLIT_TRIGGERED', 'IGNORED');
CREATE TYPE "SplitRunStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'PARTIALLY_COMPLETED', 'FAILED');
CREATE TYPE "SplitRunItemStatus" AS ENUM ('PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'SKIPPED', 'REVERSED');
CREATE TYPE "TriggeredBy" AS ENUM ('WEBHOOK', 'MANUAL', 'SANDBOX');
CREATE TYPE "TransferStatus" AS ENUM ('PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'REVERSED');
CREATE TYPE "LedgerAccountType" AS ENUM ('ASSET', 'LIABILITY', 'EXPENSE', 'EQUITY');
CREATE TYPE "LedgerOwnerType" AS ENUM ('PLATFORM', 'USER');
CREATE TYPE "LedgerDirection" AS ENUM ('DEBIT', 'CREDIT');
CREATE TYPE "WebhookStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'FAILED');

-- users
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "clerk_user_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "full_name" TEXT,
    "phone" TEXT,
    "onboarding_status" TEXT NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "users_clerk_user_id_key" ON "users"("clerk_user_id");
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- kyc_verifications
CREATE TABLE "kyc_verifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'dojah',
    "provider_reference" TEXT NOT NULL,
    "id_type" TEXT NOT NULL,
    "id_last4" CHAR(4) NOT NULL,
    "status" "KycStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "selfie_match_score" DECIMAL(5,2),
    "failure_reason" TEXT,
    "submitted_at" TIMESTAMPTZ(3),
    "decided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "kyc_verifications_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "kyc_verifications_user_id_key" ON "kyc_verifications"("user_id");
CREATE UNIQUE INDEX "kyc_verifications_provider_reference_key" ON "kyc_verifications"("provider_reference");
ALTER TABLE "kyc_verifications" ADD CONSTRAINT "kyc_verifications_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- collection_accounts
CREATE TABLE "collection_accounts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'hepaid',
    "provider_reference" TEXT NOT NULL,
    "account_name" TEXT NOT NULL,
    "bank_name" TEXT NOT NULL,
    "bank_code" TEXT NOT NULL,
    "account_number" TEXT NOT NULL,
    "status" "CollectionAccountStatus" NOT NULL DEFAULT 'PENDING',
    "provisioned_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "collection_accounts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "collection_accounts_user_id_key" ON "collection_accounts"("user_id");
CREATE UNIQUE INDEX "collection_accounts_provider_reference_key" ON "collection_accounts"("provider_reference");
ALTER TABLE "collection_accounts" ADD CONSTRAINT "collection_accounts_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ledger_accounts
CREATE TABLE "ledger_accounts" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "owner_type" "LedgerOwnerType" NOT NULL,
    "owner_id" UUID,
    "type" "LedgerAccountType" NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'NGN',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ledger_accounts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ledger_accounts_code_key" ON "ledger_accounts"("code");
CREATE INDEX "ledger_accounts_owner_type_owner_id_idx" ON "ledger_accounts"("owner_type", "owner_id");

-- savings_wallets
CREATE TABLE "savings_wallets" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "ledger_account_id" UUID NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "savings_wallets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "savings_wallets_ledger_account_id_key" ON "savings_wallets"("ledger_account_id");
CREATE INDEX "savings_wallets_user_id_idx" ON "savings_wallets"("user_id");
ALTER TABLE "savings_wallets" ADD CONSTRAINT "savings_wallets_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "savings_wallets" ADD CONSTRAINT "savings_wallets_ledger_account_id_fkey"
    FOREIGN KEY ("ledger_account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- beneficiaries
CREATE TABLE "beneficiaries" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "bank_code" TEXT NOT NULL,
    "bank_name" TEXT NOT NULL,
    "account_number" TEXT NOT NULL,
    "resolved_account_name" TEXT NOT NULL,
    "resolution_at" TIMESTAMPTZ(3),
    "status" "BeneficiaryStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "beneficiaries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "beneficiaries_user_id_bank_code_account_number_key"
    ON "beneficiaries"("user_id", "bank_code", "account_number");
ALTER TABLE "beneficiaries" ADD CONSTRAINT "beneficiaries_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- split_rules
CREATE TABLE "split_rules" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "RuleKind" NOT NULL,
    "fixed_amount_kobo" BIGINT,
    "percent_bps" INTEGER,
    "destination_type" "DestinationType" NOT NULL,
    "beneficiary_id" UUID,
    "savings_wallet_id" UUID,
    "priority" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "split_rules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "split_rules_kind_amount_check" CHECK (
        ("kind" = 'FIXED' AND "fixed_amount_kobo" IS NOT NULL AND "percent_bps" IS NULL)
        OR ("kind" = 'PERCENT' AND "percent_bps" IS NOT NULL AND "fixed_amount_kobo" IS NULL)
    ),
    CONSTRAINT "split_rules_percent_bps_check" CHECK ("percent_bps" IS NULL OR ("percent_bps" > 0 AND "percent_bps" <= 10000))
);
CREATE UNIQUE INDEX "split_rules_user_id_priority_key" ON "split_rules"("user_id", "priority");
CREATE INDEX "split_rules_user_id_enabled_idx" ON "split_rules"("user_id", "enabled");
ALTER TABLE "split_rules" ADD CONSTRAINT "split_rules_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "split_rules" ADD CONSTRAINT "split_rules_beneficiary_id_fkey"
    FOREIGN KEY ("beneficiary_id") REFERENCES "beneficiaries"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "split_rules" ADD CONSTRAINT "split_rules_savings_wallet_id_fkey"
    FOREIGN KEY ("savings_wallet_id") REFERENCES "savings_wallets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- pay_schedules
CREATE TABLE "pay_schedules" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "day_of_month" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "next_run_at" TIMESTAMPTZ(3) NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Africa/Lagos',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "pay_schedules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pay_schedules_day_of_month_check" CHECK ("day_of_month" BETWEEN 1 AND 28)
);
CREATE UNIQUE INDEX "pay_schedules_user_id_key" ON "pay_schedules"("user_id");
CREATE INDEX "pay_schedules_enabled_next_run_at_idx" ON "pay_schedules"("enabled", "next_run_at");
ALTER TABLE "pay_schedules" ADD CONSTRAINT "pay_schedules_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- pay_ins
CREATE TABLE "pay_ins" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "collection_account_id" UUID NOT NULL,
    "provider_transaction_id" TEXT NOT NULL,
    "provider_reference" TEXT NOT NULL,
    "gross_kobo" BIGINT NOT NULL,
    "provider_fee_kobo" BIGINT NOT NULL DEFAULT 0,
    "net_kobo" BIGINT NOT NULL,
    "sender_name" TEXT,
    "sender_account_last4" CHAR(4),
    "sender_bank_code" TEXT,
    "source" "PayInSource" NOT NULL,
    "status" "PayInStatus" NOT NULL DEFAULT 'RECEIVED',
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pay_ins_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pay_ins_amounts_check" CHECK ("gross_kobo" > 0 AND "provider_fee_kobo" >= 0 AND "net_kobo" >= 0 AND "net_kobo" + "provider_fee_kobo" = "gross_kobo")
);
CREATE UNIQUE INDEX "pay_ins_provider_transaction_id_key" ON "pay_ins"("provider_transaction_id");
CREATE INDEX "pay_ins_user_id_occurred_at_idx" ON "pay_ins"("user_id", "occurred_at");
ALTER TABLE "pay_ins" ADD CONSTRAINT "pay_ins_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pay_ins" ADD CONSTRAINT "pay_ins_collection_account_id_fkey"
    FOREIGN KEY ("collection_account_id") REFERENCES "collection_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- split_runs
CREATE TABLE "split_runs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "schedule_id" UUID,
    "pay_in_id" UUID,
    "cycle_key" TEXT NOT NULL,
    "status" "SplitRunStatus" NOT NULL DEFAULT 'PENDING',
    "gross_kobo" BIGINT NOT NULL,
    "net_kobo" BIGINT NOT NULL,
    "allocated_kobo" BIGINT NOT NULL DEFAULT 0,
    "remainder_kobo" BIGINT NOT NULL DEFAULT 0,
    "triggered_by" "TriggeredBy" NOT NULL,
    "idempotency_key" TEXT,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "split_runs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "split_runs_amounts_check" CHECK (
        "gross_kobo" > 0 AND "allocated_kobo" >= 0 AND "remainder_kobo" >= 0
    )
);
CREATE UNIQUE INDEX "split_runs_pay_in_id_key" ON "split_runs"("pay_in_id");
CREATE UNIQUE INDEX "split_runs_cycle_key_key" ON "split_runs"("cycle_key");
CREATE INDEX "split_runs_user_id_created_at_idx" ON "split_runs"("user_id", "created_at");
ALTER TABLE "split_runs" ADD CONSTRAINT "split_runs_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "split_runs" ADD CONSTRAINT "split_runs_schedule_id_fkey"
    FOREIGN KEY ("schedule_id") REFERENCES "pay_schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "split_runs" ADD CONSTRAINT "split_runs_pay_in_id_fkey"
    FOREIGN KEY ("pay_in_id") REFERENCES "pay_ins"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- split_run_items
CREATE TABLE "split_run_items" (
    "id" UUID NOT NULL,
    "split_run_id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "destination_type" "DestinationType" NOT NULL,
    "beneficiary_id" UUID,
    "savings_wallet_id" UUID,
    "priority" INTEGER NOT NULL,
    "requested_kobo" BIGINT NOT NULL,
    "amount_kobo" BIGINT NOT NULL,
    "status" "SplitRunItemStatus" NOT NULL DEFAULT 'PENDING',
    "skip_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "split_run_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "split_run_items_amounts_check" CHECK ("requested_kobo" >= 0 AND "amount_kobo" >= 0 AND "amount_kobo" <= "requested_kobo")
);
CREATE UNIQUE INDEX "split_run_items_split_run_id_rule_id_key" ON "split_run_items"("split_run_id", "rule_id");
CREATE INDEX "split_run_items_split_run_id_status_idx" ON "split_run_items"("split_run_id", "status");
ALTER TABLE "split_run_items" ADD CONSTRAINT "split_run_items_split_run_id_fkey"
    FOREIGN KEY ("split_run_id") REFERENCES "split_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "split_run_items" ADD CONSTRAINT "split_run_items_rule_id_fkey"
    FOREIGN KEY ("rule_id") REFERENCES "split_rules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "split_run_items" ADD CONSTRAINT "split_run_items_beneficiary_id_fkey"
    FOREIGN KEY ("beneficiary_id") REFERENCES "beneficiaries"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "split_run_items" ADD CONSTRAINT "split_run_items_savings_wallet_id_fkey"
    FOREIGN KEY ("savings_wallet_id") REFERENCES "savings_wallets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- transfers
CREATE TABLE "transfers" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "split_run_item_id" UUID NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'hepaid',
    "provider_reference" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "amount_kobo" BIGINT NOT NULL,
    "fee_kobo" BIGINT NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'NGN',
    "status" "TransferStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_retry_at" TIMESTAMPTZ(3),
    "provider_transfer_id" TEXT,
    "failure_reason" TEXT,
    "raw_status" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "transfers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "transfers_amount_positive_check" CHECK ("amount_kobo" > 0 AND "fee_kobo" >= 0)
);
CREATE UNIQUE INDEX "transfers_split_run_item_id_key" ON "transfers"("split_run_item_id");
CREATE UNIQUE INDEX "transfers_provider_reference_key" ON "transfers"("provider_reference");
CREATE UNIQUE INDEX "transfers_idempotency_key_key" ON "transfers"("idempotency_key");
CREATE INDEX "transfers_status_next_retry_at_idx" ON "transfers"("status", "next_retry_at");
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_split_run_item_id_fkey"
    FOREIGN KEY ("split_run_item_id") REFERENCES "split_run_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- journal_entries
CREATE TABLE "journal_entries" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "journal_entries_reference_key" ON "journal_entries"("reference");
CREATE INDEX "journal_entries_occurred_at_idx" ON "journal_entries"("occurred_at");

-- ledger_lines
CREATE TABLE "ledger_lines" (
    "id" UUID NOT NULL,
    "journal_entry_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "direction" "LedgerDirection" NOT NULL,
    "amount_kobo" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'NGN',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ledger_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ledger_lines_amount_positive_check" CHECK ("amount_kobo" > 0)
);
CREATE INDEX "ledger_lines_journal_entry_id_idx" ON "ledger_lines"("journal_entry_id");
CREATE INDEX "ledger_lines_account_id_created_at_idx" ON "ledger_lines"("account_id", "created_at");
ALTER TABLE "ledger_lines" ADD CONSTRAINT "ledger_lines_journal_entry_id_fkey"
    FOREIGN KEY ("journal_entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ledger_lines" ADD CONSTRAINT "ledger_lines_account_id_fkey"
    FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- webhook_events
CREATE TABLE "webhook_events" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_event_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "signature_verified" BOOLEAN NOT NULL,
    "status" "WebhookStatus" NOT NULL DEFAULT 'RECEIVED',
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),
    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "webhook_events_provider_event_id_key" ON "webhook_events"("provider_event_id");
CREATE INDEX "webhook_events_type_received_at_idx" ON "webhook_events"("type", "received_at");

-- notifications
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "metadata" JSONB,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "notifications_user_id_read_at_idx" ON "notifications"("user_id", "read_at");
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- notification_preferences
CREATE TABLE "notification_preferences" (
    "user_id" UUID NOT NULL,
    "split_completed" BOOLEAN NOT NULL DEFAULT true,
    "transfer_failed" BOOLEAN NOT NULL DEFAULT true,
    "kyc_result" BOOLEAN NOT NULL DEFAULT true,
    "pay_in_received" BOOLEAN NOT NULL DEFAULT true,
    "rule_changed" BOOLEAN NOT NULL DEFAULT true,
    "email_enabled" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("user_id")
);
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- audit_logs
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "actor_type" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT,
    "before" JSONB,
    "after" JSONB,
    "ip_hash" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "audit_logs_user_id_created_at_idx" ON "audit_logs"("user_id", "created_at");
CREATE INDEX "audit_logs_entity_type_entity_id_idx" ON "audit_logs"("entity_type", "entity_id");
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
