-- 020: Supplier Payables (supplier_payments) and Cash Book (cash_entries)
-- Safe and idempotent on live databases. Reversals are appended as new rows via reversal_of; financial rows are never deleted.

CREATE TABLE IF NOT EXISTS public.supplier_payments (
    id TEXT PRIMARY KEY,
    supplier_name TEXT NOT NULL DEFAULT '',
    grn_id TEXT,
    date DATE NOT NULL DEFAULT CURRENT_DATE,
    amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    mode TEXT NOT NULL DEFAULT 'cash'
        CHECK (mode IN ('cash', 'upi', 'bank', 'cheque', 'other')),
    reference TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    recorded_by TEXT NOT NULL DEFAULT '',
    reversal_of TEXT,
    is_advance BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.cash_entries (
    id TEXT PRIMARY KEY,
    date DATE NOT NULL DEFAULT CURRENT_DATE,
    kind TEXT NOT NULL
        CHECK (kind IN ('bank_deposit', 'bank_withdrawal', 'owner_capital_in', 'owner_drawing', 'other_in', 'other_out')),
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    account TEXT NOT NULL
        CHECK (account IN ('cash', 'bank')),
    note TEXT NOT NULL DEFAULT '',
    recorded_by TEXT NOT NULL DEFAULT '',
    reversal_of TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_supplier_payments_supplier ON public.supplier_payments(supplier_name);
CREATE INDEX IF NOT EXISTS idx_supplier_payments_grn ON public.supplier_payments(grn_id);
CREATE INDEX IF NOT EXISTS idx_supplier_payments_date ON public.supplier_payments(date DESC);
CREATE INDEX IF NOT EXISTS idx_supplier_payments_reversal_of ON public.supplier_payments(reversal_of);

CREATE INDEX IF NOT EXISTS idx_cash_entries_date ON public.cash_entries(date DESC);
CREATE INDEX IF NOT EXISTS idx_cash_entries_kind ON public.cash_entries(kind);
CREATE INDEX IF NOT EXISTS idx_cash_entries_reversal_of ON public.cash_entries(reversal_of);

DO $$ BEGIN
    IF NOT (SELECT c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'supplier_payments') THEN
        ALTER TABLE public.supplier_payments ENABLE ROW LEVEL SECURITY;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'supplier_payments' AND policyname = 'Allow all access to supplier_payments') THEN
        CREATE POLICY "Allow all access to supplier_payments" ON public.supplier_payments FOR ALL USING (true) WITH CHECK (true);
    END IF;
END $$;

DO $$ BEGIN
    IF NOT (SELECT c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'cash_entries') THEN
        ALTER TABLE public.cash_entries ENABLE ROW LEVEL SECURITY;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cash_entries' AND policyname = 'Allow all access to cash_entries') THEN
        CREATE POLICY "Allow all access to cash_entries" ON public.cash_entries FOR ALL USING (true) WITH CHECK (true);
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
