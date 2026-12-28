// Named read-only queries for the Buyz database (see buyzQueries.ts). No imports: scripts/gen-buyz-php.mjs reads this file.

// Income exactly as Buyz counts it (docs/ospa/DATA.md §5): issued invoices + completed payments that have no document.
// Never bookings.total_price. One row per document. Params: sid, from, to (exclusive), sid, from, to (exclusive).
const REVENUE = `SELECT i.created_at AS d,
        CASE WHEN COALESCE(i.booking_id, 0) > 0 THEN 'booking' WHEN p.type = 'voucher' THEN 'voucher'
             WHEN p.type = 'staff_cart' THEN 'product_sale' ELSE 'booking' END AS kind,
        COALESCE(p.payment_method, b.payment_method, 'credit') AS method, i.amount AS amount
      FROM invoices i
      LEFT JOIN payments p ON p.id = i.payment_id
      LEFT JOIN bookings b ON b.id = i.booking_id AND b.supplier_id = i.supplier_id
      WHERE i.supplier_id = ? AND i.kind = 'invoice' AND COALESCE(b.voucher_id, 0) = 0
        AND NOT EXISTS (SELECT 1 FROM invoices c WHERE c.refund_of = i.id AND c.kind IN ('credit_invoice', 'credit_receipt'))
        AND i.created_at >= ? AND i.created_at < ?
      UNION ALL
      SELECT COALESCE(pay.updated_at, pay.created_at),
        CASE pay.type WHEN 'voucher' THEN 'voucher' WHEN 'staff_cart' THEN 'product_sale' ELSE 'booking' END,
        COALESCE(pay.payment_method, pb.payment_method, 'credit'),
        pay.amount - COALESCE((SELECT SUM(r.amount) FROM payment_refunds r WHERE r.payment_id = pay.id AND r.status IN ('refunded', 'done')), 0)
      FROM payments pay
      LEFT JOIN bookings pb ON pb.id = pay.booking_id AND pb.supplier_id = pay.supplier_id
      WHERE pay.supplier_id = ? AND pay.status = 'completed'
        AND COALESCE(pay.updated_at, pay.created_at) >= ? AND COALESCE(pay.updated_at, pay.created_at) < ?
        AND ((pay.type = 'booking' AND COALESCE(pay.payment_method, '') NOT IN ('voucher', 'punch_card'))
          OR (pay.type = 'voucher' AND COALESCE(pay.payment_method, '') NOT IN ('manual', 'cash'))
          OR pay.type = 'external'
          OR (pay.type = 'staff_cart' AND EXISTS (SELECT 1 FROM staff_cart_orders o WHERE o.payment_id = pay.id AND o.status = 'paid')))
        AND NOT EXISTS (SELECT 1 FROM invoices i2 WHERE i2.payment_id = pay.id)
        AND NOT (pay.type = 'booking' AND pay.booking_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM invoices i3 WHERE i3.booking_id = pay.booking_id AND i3.supplier_id = pay.supplier_id AND i3.payment_id IS NULL))`;

// Which suppliers may be the owner's two branches. The owner confirms the pair; only confirmed ids are ever queried.
const BRANCH_CANDIDATES = `SELECT id, name, slug, city, network_id FROM suppliers
    WHERE slug = 'ospa'
      OR ((name LIKE '%spa%' OR name LIKE '%ספא%') AND (name LIKE '%ראשון%' OR city LIKE '%ראשון%'))
      OR (network_id > 0 AND network_id = (SELECT s.network_id FROM suppliers s WHERE s.slug = 'ospa' LIMIT 1))
    ORDER BY id`;

export const BUYZ_SQL = {
  supplier: 'SELECT id, name FROM suppliers WHERE slug = ? LIMIT 1',
  network: `SELECT id, name, slug FROM suppliers
    WHERE network_id = (SELECT network_id FROM suppliers WHERE id = ?) AND network_id IS NOT NULL ORDER BY id`,
  revenueByMonth: `SELECT DATE_FORMAT(x.d, '%Y-%m') AS m, SUM(x.amount) AS total FROM (${REVENUE}) x
    WHERE x.amount > 0.009 GROUP BY m ORDER BY m`,
  // O-SPA dashboard: the one revenue query every income figure is computed from (day × kind × payment method).
  revenueRows: `SELECT DATE_FORMAT(x.d, '%Y-%m-%d') AS d, x.kind, x.method, SUM(x.amount) AS total, COUNT(*) AS cnt FROM (${REVENUE}) x
    WHERE x.amount > 0.009 GROUP BY DATE_FORMAT(x.d, '%Y-%m-%d'), x.kind, x.method ORDER BY d`,
  branchCandidates: BRANCH_CANDIDATES,
  branchInfo: 'SELECT id, name, vat_percent FROM suppliers WHERE id = ?',
  sold: `SELECT COALESCE(au.display_name, b.created_by_username) AS name, b.created_by_username AS u, COUNT(*) AS n, SUM(b.total_price) AS total
    FROM bookings b LEFT JOIN admin_users au ON au.username = b.created_by_username
    WHERE b.supplier_id = ? AND b.status IN ('confirmed','completed') AND b.created_at >= ? AND b.created_at < ?
    GROUP BY b.created_by_username, au.display_name`,
  treated: `SELECT tm.full_name AS name, tm.portal_username AS u, COUNT(*) AS n, SUM(b.total_price) AS total
    FROM bookings b JOIN team_members tm ON tm.id = b.team_member_id
    WHERE b.supplier_id = ? AND b.status IN ('confirmed','completed') AND b.booking_date >= ? AND b.booking_date < ?
    GROUP BY tm.id, tm.full_name, tm.portal_username`,
  cart: `SELECT tm.full_name AS name, tm.portal_username AS u, COUNT(*) AS n, SUM(o.total_amount) AS total
    FROM staff_cart_orders o JOIN team_members tm ON tm.id = o.team_member_id
    WHERE o.supplier_id = ? AND o.status = 'paid' AND o.created_at >= ? AND o.created_at < ?
    GROUP BY tm.id, tm.full_name, tm.portal_username`,
  hours: `SELECT tm.full_name AS name, tm.portal_username AS u,
      SUM(TIME_TO_SEC(TIMEDIFF(s.end_time, s.start_time)) + IF(s.end_time < s.start_time, 86400, 0)) / 3600 AS h
    FROM team_shifts s JOIN team_members tm ON tm.id = s.team_member_id
    WHERE s.supplier_id = ? AND s.status = 'approved' AND s.shift_date >= ? AND s.shift_date < ?
      AND s.start_time IS NOT NULL AND s.end_time IS NOT NULL
      AND (s.source IN ('punch','manual') OR (s.source IS NULL AND DATE(s.created_at) >= s.shift_date))
    GROUP BY tm.id, tm.full_name, tm.portal_username`,
  fixedExpenses: 'SELECT label, amount, calc_type, rate, is_active FROM supplier_fixed_expenses WHERE supplier_id = ?',
  participants: `SELECT DATE_FORMAT(booking_date, '%Y-%m') AS m, SUM(COALESCE(participant_count, 1)) AS p
    FROM bookings WHERE supplier_id = ? AND status IN ('confirmed','completed') AND booking_date >= ? AND booking_date < ?
    GROUP BY m`,
  bookings: `SELECT status, COUNT(*) AS n, SUM(booking_date = ?) AS today, SUM(booking_date > ?) AS upcoming
    FROM bookings WHERE supplier_id = ? AND booking_date >= ? AND booking_date < ? GROUP BY status`,
  leads: `SELECT COALESCE(ls.label, l.source, 'ללא מקור') AS source, COUNT(*) AS n
    FROM supplier_leads l LEFT JOIN supplier_lead_sources ls ON ls.supplier_id = l.supplier_id AND ls.source_key = l.source
    WHERE l.supplier_id = ? AND l.created_at >= ? AND l.created_at < ? GROUP BY source ORDER BY n DESC`,
} as const;
