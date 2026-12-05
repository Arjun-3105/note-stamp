-- Mint hardening: keep the signed transaction so a dropped broadcast can be
-- resent with the same nonce and hash instead of minting a second token.
-- The raw transaction is already signed and public once broadcast; it holds no secret.

ALTER TABLE public.badges ADD COLUMN IF NOT EXISTS "mintRawTx" TEXT;

-- Fast lookup for the per-user mint cap (pending + submitted + minted).
CREATE INDEX IF NOT EXISTS badges_user_mint_status_idx ON public.badges ("userId", "mintStatus");
