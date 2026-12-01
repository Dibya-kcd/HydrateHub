-- 019: Track the date a vehicle trip was closed so multi-day trips attribute collections up to closure.
ALTER TABLE public.trips
  ADD COLUMN IF NOT EXISTS closed_date DATE;
