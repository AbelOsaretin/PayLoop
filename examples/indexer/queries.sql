-- Sample analytical SQL queries for the PayLoop SQLite indexer example.
-- Run with: sqlite3 -header -column payloop-invoices.sqlite < queries.sql

-- 1. Summary totals by invoice status
SELECT
  status,
  COUNT(*) AS invoice_count,
  ROUND(SUM(CAST(amount_human AS REAL)), 2) AS total_amount
FROM invoices
GROUP BY status;

-- 2. Top freelancers by paid volume
SELECT
  freelancer,
  COUNT(*) AS paid_invoices,
  ROUND(SUM(CAST(amount_human AS REAL)), 2) AS total_earned
FROM invoices
WHERE status = 'Paid'
GROUP BY freelancer
ORDER BY total_earned DESC
LIMIT 10;

-- 3. Unpaid invoices past their due date
SELECT
  id,
  freelancer,
  client,
  amount_human,
  datetime(due_date, 'unixepoch') AS due_utc
FROM invoices
WHERE status = 'Pending'
  AND due_date > 0
  AND due_date < unixepoch('now')
ORDER BY due_date ASC;

-- 4. Average time to payment (in hours) for paid invoices
SELECT
  COUNT(*) AS paid_count,
  ROUND(AVG(paid_at - created_at) / 3600.0, 2) AS avg_hours_to_pay
FROM invoices
WHERE status = 'Paid'
  AND created_at > 0
  AND paid_at >= created_at;

-- 5. Third-party payments (paid by someone other than the named client)
SELECT
  id,
  client,
  payer,
  amount_human,
  datetime(paid_at, 'unixepoch') AS paid_utc
FROM invoices
WHERE status = 'Paid'
  AND payer IS NOT NULL
  AND payer != client
ORDER BY paid_at DESC;

-- 6. Daily paid volume
SELECT
  date(paid_at, 'unixepoch') AS day,
  COUNT(*) AS payments,
  ROUND(SUM(CAST(amount_human AS REAL)), 2) AS volume
FROM invoices
WHERE status = 'Paid'
  AND paid_at > 0
GROUP BY day
ORDER BY day DESC;

-- 7. Indexer checkpoint / sync status
SELECT key, value, updated_at
FROM indexer_state
ORDER BY key;
