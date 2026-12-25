const db = require('../database/db');

function getPayments(req, res) {
  try {
    let sql = `
      SELECT p.*, r.slot_code, r.lot_id, u.name as user_name
      FROM payments p
      LEFT JOIN reservations r ON p.reservation_id = r.id
      LEFT JOIN users u ON p.user_id = u.id
    `;
    const params = [];

    if (req.user.role === 'driver') {
      sql += ' WHERE p.user_id = ? ORDER BY p.created_at DESC';
      params.push(req.user.id);
    } else {
      sql += ' ORDER BY p.created_at DESC';
    }

    const rows = db.all(sql, params);
    const formatted = rows.map(r => ({
      id: r.id,
      reservationId: r.reservation_id || 'N/A',
      method: r.method,
      amount: r.amount,
      status: r.status,
      userName: r.user_name,
      createdAt: r.created_at
    }));

    res.json(formatted);
  } catch (err) {
    console.error('Error fetching payments:', err);
    res.status(500).json({ error: 'Failed to fetch payments' });
  }
}

module.exports = {
  getPayments
};
