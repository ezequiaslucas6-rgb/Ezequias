-- Dia de fechamento da fatura do cartão (além do vencimento).
ALTER TABLE public.cartoes ADD COLUMN IF NOT EXISTS dia_fechamento integer;
DO $$ BEGIN
  ALTER TABLE public.cartoes ADD CONSTRAINT cartoes_dia_fechamento_check CHECK (dia_fechamento IS NULL OR dia_fechamento BETWEEN 1 AND 31);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
