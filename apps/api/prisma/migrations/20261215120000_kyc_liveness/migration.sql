-- Dojah liveness gate: store the liveness score alongside the selfie match.
ALTER TABLE "kyc_verifications"
    ADD COLUMN "liveness_score" DECIMAL(5, 2);
