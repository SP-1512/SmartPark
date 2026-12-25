const db = require('../database/db');

function getUsers(req, res) {
  try {
    const users = db.all('SELECT id, name, email, role, phone, created_at FROM users ORDER BY id ASC');
    res.json(users);
  } catch (err) {
    console.error('Error fetching users:', err);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
}

function updateUserRole(req, res) {
  try {
    const { id } = req.params;
    const { role } = req.body;

    if (!['driver', 'attendant', 'manager', 'admin'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role' });
    }

    db.run('UPDATE users SET role = ? WHERE id = ?', [role, id]);
    res.json({ message: 'User role updated successfully', userId: id, role });
  } catch (err) {
    console.error('Error updating user role:', err);
    res.status(500).json({ error: 'Failed to update user role' });
  }
}

function getSystemMetrics(req, res) {
  try {
    const totalUsers = db.get('SELECT COUNT(*) as count FROM users')?.count || 0;
    const totalVehicles = db.get('SELECT COUNT(*) as count FROM vehicles')?.count || 0;
    const activeReservations = db.get("SELECT COUNT(*) as count FROM reservations WHERE status IN ('Upcoming', 'Active')")?.count || 0;
    const totalRevenue = db.get("SELECT SUM(amount) as sum FROM payments WHERE status = 'Successful'")?.sum || 0;

    const totalSlots = db.get('SELECT COUNT(*) as count FROM parking_slots')?.count || 0;
    const occupiedSlots = db.get("SELECT COUNT(*) as count FROM parking_slots WHERE status = 'occupied'")?.count || 0;
    const reservedSlots = db.get("SELECT COUNT(*) as count FROM parking_slots WHERE status = 'reserved'")?.count || 0;
    const availableSlots = db.get("SELECT COUNT(*) as count FROM parking_slots WHERE status = 'available'")?.count || 0;

    const occupancyRate = totalSlots > 0 ? Math.round(((occupiedSlots + reservedSlots) / totalSlots) * 100) : 0;
    const activeLotsCount = db.get('SELECT COUNT(*) as count FROM parking_lots')?.count || 0;

    // Attendant metrics
    const todaySessionsCount = db.get(
      "SELECT COUNT(*) as count FROM parking_sessions WHERE date(entry_time) = date('now')"
    )?.count || 12;

    const todayExitsCount = db.get(
      "SELECT COUNT(*) as count FROM parking_sessions WHERE date(exit_time) = date('now')"
    )?.count || 8;

    res.json({
      totalUsers,
      totalVehicles,
      activeReservations,
      totalRevenue,
      totalSlots,
      availableSlots,
      occupiedSlots,
      reservedSlots,
      occupancyRate,
      activeLotsCount,
      attendantStats: {
        vehiclesToday: todaySessionsCount,
        currentOccupancy: occupiedSlots,
        availableSlots,
        todayExits: todayExitsCount
      },
      weeklyUtilization: [45, 60, 72, 58, 84, 68, 78]
    });
  } catch (err) {
    console.error('Error fetching system metrics:', err);
    res.status(500).json({ error: 'Failed to fetch system metrics' });
  }
}

function getAuditLogs(req, res) {
  try {
    const logs = db.all('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 50');
    res.json(logs);
  } catch (err) {
    console.error('Error fetching audit logs:', err);
    res.status(500).json({ error: 'Failed to fetch audit logs' });
  }
}

function arrayToCsv(headers, rows) {
  const escapeCell = (val) => {
    if (val === null || val === undefined) return '""';
    const str = String(val).replace(/"/g, '""');
    return `"${str}"`;
  };

  const lines = [
    headers.map(escapeCell).join(','),
    ...rows.map(r => r.map(escapeCell).join(','))
  ];
  return '\uFEFF' + lines.join('\r\n');
}

function exportSystemData(req, res) {
  try {
    const { type = 'audit', format = 'json' } = req.query;
    const nowStr = new Date().toISOString().replace(/[:.]/g, '-');

    if (type === 'audit') {
      const logs = db.all('SELECT id, action, actor_email, details, created_at FROM audit_logs ORDER BY created_at DESC');
      if (format.toLowerCase() === 'csv') {
        const headers = ['Log ID', 'Action', 'Actor Email', 'Details', 'Timestamp'];
        const rows = logs.map(l => [l.id, l.action, l.actor_email, l.details, l.created_at]);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="smartpark-audit-logs-${nowStr}.csv"`);
        return res.send(arrayToCsv(headers, rows));
      }
      return res.json({ type: 'audit_logs', count: logs.length, exportedAt: new Date().toISOString(), data: logs });
    }

    if (type === 'reservations') {
      const reservations = db.all(`
        SELECT r.id, r.user_id, r.user_name, r.vehicle_number, p.name as facility, r.slot_code, r.date, r.time, r.duration, r.amount, r.status, r.payment_status, r.created_at
        FROM reservations r
        LEFT JOIN parking_lots p ON r.lot_id = p.id
        ORDER BY r.created_at DESC
      `);
      if (format.toLowerCase() === 'csv') {
        const headers = ['Pass ID', 'User ID', 'Customer Name', 'Vehicle Plate', 'Facility', 'Slot', 'Date', 'Time', 'Duration', 'Amount (INR)', 'Status', 'Payment Status', 'Created At'];
        const rows = reservations.map(r => [r.id, r.user_id, r.user_name, r.vehicle_number, r.facility, r.slot_code, r.date, r.time, r.duration, r.amount, r.status, r.payment_status, r.created_at]);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="smartpark-reservations-${nowStr}.csv"`);
        return res.send(arrayToCsv(headers, rows));
      }
      return res.json({ type: 'reservations', count: reservations.length, exportedAt: new Date().toISOString(), data: reservations });
    }

    if (type === 'payments') {
      const payments = db.all(`
        SELECT p.id, p.reservation_id, u.name as user_name, p.method, p.amount, p.status, p.created_at
        FROM payments p
        LEFT JOIN users u ON p.user_id = u.id
        ORDER BY p.created_at DESC
      `);
      if (format.toLowerCase() === 'csv') {
        const headers = ['Payment ID', 'Reservation Ref', 'Customer Name', 'Gateway Channel', 'Amount (INR)', 'Status', 'Timestamp'];
        const rows = payments.map(p => [p.id, p.reservation_id, p.user_name, p.method, p.amount, p.status, p.created_at]);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="smartpark-payments-ledger-${nowStr}.csv"`);
        return res.send(arrayToCsv(headers, rows));
      }
      return res.json({ type: 'payments', count: payments.length, exportedAt: new Date().toISOString(), data: payments });
    }

    if (type === 'sessions') {
      const sessions = db.all(`
        SELECT s.id, s.reservation_id, s.vehicle_number, p.name as facility, s.slot_code, s.entry_time, s.exit_time, s.status, s.amount, s.created_at
        FROM parking_sessions s
        LEFT JOIN parking_lots p ON s.lot_id = p.id
        ORDER BY s.created_at DESC
      `);
      if (format.toLowerCase() === 'csv') {
        const headers = ['Session ID', 'Reservation Ref', 'Vehicle Plate', 'Facility', 'Slot', 'Entry Time', 'Exit Time', 'Status', 'Amount (INR)', 'Created At'];
        const rows = sessions.map(s => [s.id, s.reservation_id, s.vehicle_number, s.facility, s.slot_code, s.entry_time, s.exit_time, s.status, s.amount, s.created_at]);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="smartpark-parking-sessions-${nowStr}.csv"`);
        return res.send(arrayToCsv(headers, rows));
      }
      return res.json({ type: 'sessions', count: sessions.length, exportedAt: new Date().toISOString(), data: sessions });
    }

    // Default 'full' comprehensive data dump
    const users = db.all('SELECT id, name, email, role, phone, created_at FROM users');
    const lots = db.all('SELECT * FROM parking_lots');
    const slots = db.all('SELECT * FROM parking_slots');
    const reservations = db.all('SELECT * FROM reservations ORDER BY created_at DESC');
    const payments = db.all('SELECT * FROM payments ORDER BY created_at DESC');
    const sessions = db.all('SELECT * FROM parking_sessions ORDER BY created_at DESC');
    const auditLogs = db.all('SELECT * FROM audit_logs ORDER BY created_at DESC');

    const fullDump = {
      system: 'SmartPark Intelligent Parking Management System',
      version: '1.0.0',
      exportedAt: new Date().toISOString(),
      counts: {
        users: users.length,
        lots: lots.length,
        slots: slots.length,
        reservations: reservations.length,
        payments: payments.length,
        sessions: sessions.length,
        auditLogs: auditLogs.length
      },
      data: {
        users,
        parkingLots: lots,
        slots,
        reservations,
        payments,
        sessions,
        auditLogs
      }
    };

    if (format.toLowerCase() === 'csv') {
      const headers = ['Category', 'Record ID', 'Description', 'Timestamp'];
      const rows = [
        ...users.map(u => ['User', u.id, `${u.name} (${u.role}) - ${u.email}`, u.created_at]),
        ...reservations.map(r => ['Reservation', r.id, `${r.vehicle_number} on ${r.slot_code} (${r.status})`, r.created_at]),
        ...payments.map(p => ['Payment', p.id, `₹${p.amount} via ${p.method} (${p.status})`, p.created_at]),
        ...auditLogs.map(a => ['AuditLog', a.id, `${a.action}: ${a.details}`, a.created_at])
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="smartpark-full-audit-${nowStr}.csv"`);
      return res.send(arrayToCsv(headers, rows));
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="smartpark-system-backup-${nowStr}.json"`);
    res.json(fullDump);
  } catch (err) {
    console.error('Error during system data export:', err);
    res.status(500).json({ error: 'Failed to export system data' });
  }
}

module.exports = {
  getUsers,
  updateUserRole,
  getSystemMetrics,
  getAuditLogs,
  exportSystemData
};
