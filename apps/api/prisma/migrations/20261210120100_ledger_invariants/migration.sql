-- Ledger invariants live in the database, not only in application code.
--
-- 1. Every journal entry must have debits == credits (checked at COMMIT).
-- 2. Ledger lines and journal entries are append-only (no UPDATE/DELETE).
-- 3. A line's currency must match its account's currency.
-- 4. Asset and liability accounts may never go negative (checked at COMMIT),
--    which makes an overdrawn collection account impossible even if a future
--    code path forgets to lock the row.
-- 5. A derived balances view for reconciliation against the provider.

-- 1. Balanced journal entries -------------------------------------------------
CREATE OR REPLACE FUNCTION "assert_journal_balanced"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    debit_total  BIGINT;
    credit_total BIGINT;
BEGIN
    SELECT
        COALESCE(SUM(CASE WHEN "direction" = 'DEBIT'  THEN "amount_kobo" ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN "direction" = 'CREDIT' THEN "amount_kobo" ELSE 0 END), 0)
    INTO debit_total, credit_total
    FROM "ledger_lines"
    WHERE "journal_entry_id" = NEW."journal_entry_id";

    IF debit_total <> credit_total THEN
        RAISE EXCEPTION
            'Unbalanced journal entry %: debits %, credits %',
            NEW."journal_entry_id", debit_total, credit_total
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "ledger_lines_balanced"
    AFTER INSERT ON "ledger_lines"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION "assert_journal_balanced"();

-- 2. Append-only --------------------------------------------------------------
CREATE OR REPLACE FUNCTION "reject_ledger_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION
        '% is append-only; post a reversing journal entry instead', TG_TABLE_NAME
        USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "ledger_lines_append_only"
    BEFORE UPDATE OR DELETE ON "ledger_lines"
    FOR EACH ROW
    EXECUTE FUNCTION "reject_ledger_mutation"();

CREATE TRIGGER "journal_entries_append_only"
    BEFORE UPDATE OR DELETE ON "journal_entries"
    FOR EACH ROW
    EXECUTE FUNCTION "reject_ledger_mutation"();

-- 3. Currency must match the account ----------------------------------------
CREATE OR REPLACE FUNCTION "assert_line_currency"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    account_currency CHAR(3);
BEGIN
    SELECT "currency" INTO account_currency
    FROM "ledger_accounts"
    WHERE "id" = NEW."account_id";

    IF account_currency IS NULL THEN
        RAISE EXCEPTION 'Unknown ledger account %', NEW."account_id"
            USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF account_currency <> NEW."currency" THEN
        RAISE EXCEPTION
            'Ledger line currency % does not match account currency %',
            NEW."currency", account_currency
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "ledger_lines_currency"
    BEFORE INSERT ON "ledger_lines"
    FOR EACH ROW
    EXECUTE FUNCTION "assert_line_currency"();

-- 4. No negative asset or liability balances --------------------------------
CREATE OR REPLACE FUNCTION "assert_account_not_negative"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    account_type "LedgerAccountType";
    balance      BIGINT;
BEGIN
    SELECT "type" INTO account_type
    FROM "ledger_accounts"
    WHERE "id" = NEW."account_id";

    IF account_type IN ('ASSET', 'LIABILITY') THEN
        SELECT COALESCE(SUM(
            CASE WHEN "direction" = 'DEBIT' THEN "amount_kobo" ELSE -"amount_kobo" END
        ), 0)
        INTO balance
        FROM "ledger_lines"
        WHERE "account_id" = NEW."account_id";

        IF account_type = 'LIABILITY' THEN
            balance := -balance;  -- liabilities are credit-normal
        END IF;

        IF balance < 0 THEN
            RAISE EXCEPTION
                'Account % (%) would go negative: % kobo',
                NEW."account_id", account_type, balance
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "ledger_lines_non_negative"
    AFTER INSERT ON "ledger_lines"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION "assert_account_not_negative"();

-- 5. Derived balances --------------------------------------------------------
CREATE OR REPLACE VIEW "ledger_account_balances" AS
SELECT
    a."id"          AS "account_id",
    a."code",
    a."owner_type",
    a."owner_id",
    a."type",
    a."currency",
    COALESCE(SUM(CASE WHEN l."direction" = 'DEBIT' THEN l."amount_kobo" ELSE -l."amount_kobo" END), 0)
        AS "debit_minus_credit_kobo",
    CASE
        WHEN a."type" IN ('ASSET', 'EXPENSE')
            THEN COALESCE(SUM(CASE WHEN l."direction" = 'DEBIT' THEN l."amount_kobo" ELSE -l."amount_kobo" END), 0)
        ELSE
            COALESCE(SUM(CASE WHEN l."direction" = 'CREDIT' THEN l."amount_kobo" ELSE -l."amount_kobo" END), 0)
    END AS "balance_kobo"
FROM "ledger_accounts" a
LEFT JOIN "ledger_lines" l ON l."account_id" = a."id"
GROUP BY a."id", a."code", a."owner_type", a."owner_id", a."type", a."currency";

-- Platform accounts. Every posting matrix uses these exact codes.
INSERT INTO "ledger_accounts" ("id", "code", "owner_type", "type", "currency")
VALUES
    (gen_random_uuid(), 'provider_balance',    'PLATFORM', 'ASSET',    'NGN'),
    (gen_random_uuid(), 'provider_fee_expense', 'PLATFORM', 'EXPENSE',  'NGN'),
    (gen_random_uuid(), 'platform_equity',      'PLATFORM', 'EQUITY',   'NGN')
ON CONFLICT ("code") DO NOTHING;
