const db = require('../database/db');
const { broadcast } = require('../websocket/socketServer');
const PricingStrategy = require('../models/PricingStrategy');
const { SlotStateMachine } = require('../models/SlotStateMachine');

function verifyVehicle(req, res) {
  try {
    const { vehicleNumber, reservationId, qrData } = req.body;
    let passId = reservationId;

    if (!passId && qrData) {
      passId = String(qrData).split('|')[0].trim();
    }

    if (!vehicleNumber && !passId) {
      return res.status(400).json({ error: 'Vehicle number, Reservation ID, or QR code data is required' });
    }

    // 1. If a specific pass ID or QR code was scanned/submitted
    if (passId) {
      const reservation = db.get(
        `SELECT r.*, p.name as parking_name 
         FROM reservations r 
         JOIN parking_lots p ON r.lot_id = p.id 
         WHERE r.id = ?`,
        [passId]
      );

      if (!reservation) {
        return res.status(404).json({
          found: false,
          verified: false,
          error: `Invalid QR pass: Reservation '${passId}' does not exist in the system.`
        });
      }

      // Check reservation status
      if (reservation.status === 'Cancelled') {
        return res.status(400).json({
          found: true,
          verified: false,
          status: 'Cancelled',
          reservationId: reservation.id,
          error: `Invalid QR pass: Reservation '${passId}' was cancelled.`
        });
      }

      if (reservation.status === 'Expired') {
        return res.status(400).json({
          found: true,
          verified: false,
          status: 'Expired',
          reservationId: reservation.id,
          error: `Invalid QR pass: Reservation '${passId}' has expired (no-show).`
        });
      }

      if (reservation.status === 'Completed') {
        return res.status(400).json({
          found: true,
          verified: false,
          status: 'Completed',
          reservationId: reservation.id,
          error: `Invalid QR pass: Reservation '${passId}' has already been completed.`
        });
      }

      return res.json({
        found: true,
        verified: true,
        reservationId: reservation.id,
        vehicleNumber: reservation.vehicle_number,
        parkingId: reservation.lot_id,
        parkingName: reservation.parking_name,
        slotCode: reservation.slot_code,
        driverName: reservation.user_name || 'Registered Driver',
        date: reservation.date,
        time: reservation.time,
        duration: reservation.duration,
        status: reservation.status,
        amount: reservation.amount,
        message: reservation.status === 'Upcoming' ? 'Valid upcoming reservation pass.' : 'Active reservation pass.'
      });
    }

    // 2. If verified by vehicle license plate at entry barrier
    const cleanPlate = vehicleNumber.trim().toUpperCase();
    const reservation = db.get(
      `SELECT r.*, p.name as parking_name 
       FROM reservations r 
       JOIN parking_lots p ON r.lot_id = p.id 
       WHERE UPPER(r.vehicle_number) = ? AND r.status IN ('Upcoming', 'Active')
       ORDER BY r.created_at DESC LIMIT 1`,
      [cleanPlate]
    );

    if (reservation) {
      return res.json({
        found: true,
        verified: true,
        reservationId: reservation.id,
        vehicleNumber: reservation.vehicle_number,
        parkingId: reservation.lot_id,
        parkingName: reservation.parking_name,
        slotCode: reservation.slot_code,
        driverName: reservation.user_name || 'Registered Driver',
        date: reservation.date,
        time: reservation.time,
        duration: reservation.duration,
        status: reservation.status,
        amount: reservation.amount
      });
    }

    // 3. No reservation found -> verified as walk-in vehicle
    const vehicle = db.get('SELECT type, model FROM vehicles WHERE UPPER(number) = ?', [cleanPlate]);

    res.json({
      found: false,
      verified: true,
      isWalkIn: true,
      vehicleNumber: cleanPlate,
      vehicleType: vehicle ? vehicle.type : 'Car',
      message: 'Vehicle verified as walk-in (no prior reservation)'
    });
  } catch (err) {
    console.error('Error verifying vehicle:', err);
    res.status(500).json({ error: 'Failed to verify vehicle or QR pass' });
  }
}

function checkIn(req, res) {
  try {
    let { lotId = 'central', slotCode, vehicleNumber, vehicleType = 'Car', reservationId } = req.body;

    if (!vehicleNumber && !reservationId) {
      return res.status(400).json({ error: 'Vehicle number or reservation ID is required' });
    }

    let reservationRecord = null;
    if (reservationId) {
      reservationRecord = db.get('SELECT * FROM reservations WHERE id = ?', [reservationId]);
      if (!reservationRecord) {
        return res.status(404).json({ error: `Reservation '${reservationId}' not found` });
      }

      // Enforce driver ownership
      if (req.user.role === 'driver' && reservationRecord.user_id !== req.user.id) {
        return res.status(403).json({ error: 'Unauthorized: Drivers can only check in to their own reservations' });
      }

      if (reservationRecord.status === 'Active') {
        return res.status(409).json({ error: `Duplicate check-in: Reservation '${reservationId}' is already checked in and active.` });
      }

      if (reservationRecord.status !== 'Upcoming') {
        return res.status(400).json({ error: `Cannot check in. Reservation is currently in '${reservationRecord.status}' status.` });
      }

      slotCode = reservationRecord.slot_code;
      lotId = reservationRecord.lot_id;
      vehicleNumber = reservationRecord.vehicle_number;
    } else if (req.user.role === 'driver') {
      // Walk-in check-in by driver requires vehicle ownership
      const userVeh = db.get('SELECT id, type FROM vehicles WHERE UPPER(number) = ? AND user_id = ?', [vehicleNumber.trim().toUpperCase(), req.user.id]);
      if (!userVeh) {
        return res.status(403).json({ error: `Unauthorized: Vehicle ${vehicleNumber} is not registered to your driver account` });
      }
      vehicleType = userVeh.type;
    }

    const cleanPlate = vehicleNumber.trim().toUpperCase();

    // Prevent duplicate active sessions for the same vehicle
    const activeVehSession = db.get(
      "SELECT id, slot_code, lot_id FROM parking_sessions WHERE UPPER(vehicle_number) = ? AND status = 'Occupied'",
      [cleanPlate]
    );
    if (activeVehSession) {
      return res.status(409).json({
        error: `Duplicate session: Vehicle ${cleanPlate} is already parked in slot ${activeVehSession.slot_code} (session ${activeVehSession.id}).`
      });
    }

    // Prevent duplicate check-in for the same reservation
    if (reservationId) {
      const activeResSession = db.get(
        "SELECT id, slot_code FROM parking_sessions WHERE reservation_id = ? AND status = 'Occupied'",
        [reservationId]
      );
      if (activeResSession) {
        return res.status(409).json({
          error: `Duplicate session: Reservation ${reservationId} already has an active check-in session (${activeResSession.id}).`
        });
      }
    }

    let assignedSlot = slotCode;

    // Real-world walk-in scenario: auto-assign slot if not specified or 'auto'
    if (!assignedSlot || assignedSlot === 'auto') {
      const preferredType = (vehicleType === 'Bike') ? 'bike' : (vehicleType === 'EV' ? 'ev' : 'standard');
      const availableSlot = db.get(
        `SELECT slot_code FROM parking_slots 
         WHERE lot_id = ? AND status = 'available' 
         ORDER BY (CASE WHEN slot_type = ? THEN 0 ELSE 1 END), slot_code ASC LIMIT 1`,
        [lotId, preferredType]
      );

      if (!availableSlot) {
        return res.status(409).json({ error: 'Facility is currently at 100% occupancy. No available bays.' });
      }
      assignedSlot = availableSlot.slot_code;
    }

    // Verify slot existence
    const currentSlot = db.get('SELECT slot_code, slot_type, status FROM parking_slots WHERE lot_id = ? AND slot_code = ?', [lotId, assignedSlot]);
    if (!currentSlot) {
      return res.status(404).json({ error: `Slot ${assignedSlot} not found in facility ${lotId}` });
    }

    // For walk-in vehicles, the slot must be strictly available (cannot steal a reserved or maintenance bay)
    if (!reservationId && currentSlot.status !== 'available') {
      return res.status(409).json({
        error: `Slot ${assignedSlot} is currently '${currentSlot.status}' and cannot be assigned to a walk-in vehicle.`
      });
    }

    // Check slot compatibility with vehicle type for walk-ins
    if (!reservationId) {
      if (currentSlot.slot_type === 'bike' && vehicleType !== 'Bike') {
        return res.status(400).json({ error: `Incompatible bay: Slot ${assignedSlot} is reserved for Two-Wheelers.` });
      }
      if (currentSlot.slot_type === 'ev' && vehicleType === 'Bike') {
        return res.status(400).json({ error: `Incompatible bay: Slot ${assignedSlot} is an EV charging bay.` });
      }
    }

    // OOAD State Machine verification: Can the slot transition to 'occupied'?
    if (!SlotStateMachine.canTransition(currentSlot.status, 'occupied')) {
      return res.status(409).json({
        error: `Invalid slot transition: Slot ${assignedSlot} is currently in '${currentSlot.status}' state and cannot transition to 'occupied'.`
      });
    }

    const sessionId = `SESS-${Date.now().toString().slice(-6)}`;
    const nowIso = new Date().toISOString();

    db.transaction(() => {
      // 1. Mark slot as occupied
      db.run(
        'UPDATE parking_slots SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE lot_id = ? AND slot_code = ?',
        ['occupied', lotId, assignedSlot]
      );

      // 2. If reservation exists, update its status to Active
      if (reservationId) {
        db.run('UPDATE reservations SET status = ? WHERE id = ?', ['Active', reservationId]);
      }

      // 3. Create parking session
      db.run(
        `INSERT INTO parking_sessions (id, reservation_id, vehicle_number, lot_id, slot_code, entry_time, status)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [sessionId, reservationId || null, cleanPlate, lotId, assignedSlot, nowIso, 'Occupied']
      );
    });

    const lotStats = db.get(`
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN status = 'available' THEN 1 ELSE 0 END) as available,
        SUM(CASE WHEN status = 'reserved' THEN 1 ELSE 0 END) as reserved,
        SUM(CASE WHEN status = 'occupied' THEN 1 ELSE 0 END) as occupied
      FROM parking_slots WHERE lot_id = ?
    `, [lotId]);

    // Live broadcast over WebSockets
    broadcast('SLOT_STATUS_CHANGED', {
      lotId,
      slotCode: assignedSlot,
      status: 'occupied',
      lotStats
    });

    broadcast('SESSION_UPDATED', {
      sessionId,
      vehicleNumber: cleanPlate,
      lotId,
      slotCode: assignedSlot,
      status: 'Occupied'
    });

    if (reservationId) {
      const updatedRes = db.get(`
        SELECT r.*, p.name as parking_name 
        FROM reservations r 
        JOIN parking_lots p ON r.lot_id = p.id 
        WHERE r.id = ?
      `, [reservationId]);
      if (updatedRes) {
        broadcast('RESERVATION_CREATED', {
          reservation: {
            id: updatedRes.id,
            parking: updatedRes.parking_name,
            parkingId: updatedRes.lot_id,
            slot: updatedRes.slot_code,
            vehicle: updatedRes.vehicle_number,
            date: updatedRes.date,
            time: updatedRes.time,
            duration: updatedRes.duration,
            amount: updatedRes.amount,
            status: updatedRes.status,
            payment: updatedRes.payment_status,
            startTime: updatedRes.start_time,
            endTime: updatedRes.end_time
          },
          lotStats
        });
      }
    }

    res.status(201).json({
      message: `Vehicle ${cleanPlate} checked in to slot ${assignedSlot}. Barrier opened.`,
      sessionId,
      slotCode: assignedSlot,
      entryTime: nowIso,
      barrierState: 'OPEN',
      vehicleNumber: cleanPlate
    });
  } catch (err) {
    console.error('Error during check-in:', err);
    res.status(500).json({ error: 'Failed to record check-in' });
  }
}

function checkOut(req, res) {
  try {
    const { slotCode, lotId = 'central', paymentMethod = 'Cash' } = req.body;
    if (!slotCode) {
      return res.status(400).json({ error: 'Slot code is required for check-out' });
    }

    // Find active session for this slot
    const session = db.get(
      `SELECT * FROM parking_sessions 
       WHERE lot_id = ? AND slot_code = ? AND status = 'Occupied' 
       ORDER BY entry_time DESC LIMIT 1`,
      [lotId, slotCode]
    );

    if (!session) {
      // Check if slot was already checked out (duplicate checkout)
      const completedSession = db.get(
        `SELECT * FROM parking_sessions 
         WHERE lot_id = ? AND slot_code = ? AND status = 'Completed' 
         ORDER BY exit_time DESC LIMIT 1`,
        [lotId, slotCode]
      );
      if (completedSession) {
        return res.status(409).json({
          error: `Duplicate checkout: Slot ${slotCode} has already been checked out. Session ${completedSession.id} is already completed.`
        });
      }
      return res.status(404).json({ error: `No active parking session found for slot ${slotCode}.` });
    }

    // Slot existence and state machine transition check
    const currentSlot = db.get('SELECT status FROM parking_slots WHERE lot_id = ? AND slot_code = ?', [lotId, slotCode]);
    if (!currentSlot) {
      return res.status(404).json({ error: `Slot ${slotCode} not found in facility ${lotId}` });
    }
    if (!SlotStateMachine.canTransition(currentSlot.status, 'available')) {
      return res.status(409).json({
        error: `Invalid slot transition: Slot ${slotCode} is currently in '${currentSlot.status}' state and cannot transition to 'available'.`
      });
    }

    // Role verification for driver checkout
    if (req.user.role === 'driver') {
      let isOwner = false;
      if (session.reservation_id) {
        const rRec = db.get('SELECT user_id FROM reservations WHERE id = ?', [session.reservation_id]);
        if (rRec && rRec.user_id === req.user.id) isOwner = true;
      }
      if (!isOwner) {
        const vRec = db.get('SELECT user_id FROM vehicles WHERE UPPER(number) = ? AND user_id = ?', [session.vehicle_number.toUpperCase(), req.user.id]);
        if (vRec) isOwner = true;
      }
      if (!isOwner) {
        return res.status(403).json({ error: 'Unauthorized: Drivers can only check out from their own parking sessions' });
      }
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const entryDate = new Date(session.entry_time);
    
    // Duration in minutes and billable hours
    const parkedMinutes = Math.max(1, Math.round((now - entryDate) / (1000 * 60)));
    const parkedHours = Math.max(1, Math.ceil(parkedMinutes / 60));

    const lot = db.get('SELECT name, hourly_rate FROM parking_lots WHERE id = ?', [lotId]) || { name: 'Central Parking', hourly_rate: 30 };
    const vehicle = db.get('SELECT type FROM vehicles WHERE number = ?', [session.vehicle_number]);
    const vehicleType = vehicle ? vehicle.type : 'Car';

    // Compute facility occupancy rate for surge pricing (occupancy counts both occupied and reserved bays)
    const totalSlots = db.get('SELECT COUNT(*) as c FROM parking_slots WHERE lot_id = ?', [lotId])?.c || 20;
    const occupiedSlots = db.get(
      "SELECT COUNT(*) as c FROM parking_slots WHERE lot_id = ? AND status IN ('occupied', 'reserved')",
      [lotId]
    )?.c || 0;
    const occupancyRate = totalSlots > 0 ? (occupiedSlots / totalSlots) : 0;

    let totalDue = 0;
    let overstayHours = 0;
    let overstayFee = 0;
    let isWalkIn = !session.reservation_id;

    if (session.reservation_id) {
      const reservation = db.get('SELECT * FROM reservations WHERE id = ?', [session.reservation_id]);
      const bookedHours = reservation ? (parseInt(reservation.duration) || 2) : 2;
      
      if (parkedHours > bookedHours) {
        overstayHours = parkedHours - bookedHours;
        const breakdown = PricingStrategy.getFeeBreakdown(vehicleType, lot.hourly_rate, bookedHours, overstayHours, occupancyRate);
        overstayFee = breakdown.penaltyFee;
        totalDue = overstayFee; // Base was already prepaid online
      } else {
        totalDue = 0; // Completely prepaid
      }
    } else {
      // Walk-in vehicle: full duration billed
      const breakdown = PricingStrategy.getFeeBreakdown(vehicleType, lot.hourly_rate, parkedHours, 0, occupancyRate);
      totalDue = breakdown.total;
    }

    const receiptNumber = `RCPT-${Date.now().toString().slice(-6)}`;

    db.transaction(() => {
      // 1. Release slot to available
      db.run(
        'UPDATE parking_slots SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE lot_id = ? AND slot_code = ?',
        ['available', lotId, slotCode]
      );

      // 2. Complete session
      db.run(
        'UPDATE parking_sessions SET status = ?, exit_time = ?, amount = ? WHERE id = ?',
        ['Completed', nowIso, totalDue, session.id]
      );

      if (session.reservation_id) {
        db.run('UPDATE reservations SET status = ? WHERE id = ?', ['Completed', session.reservation_id]);
      }

      // 3. Record payment if walk-in or overstay
      if (totalDue > 0) {
        db.run(
          'INSERT INTO payments (id, reservation_id, user_id, method, amount, status) VALUES (?, ?, ?, ?, ?, ?)',
          [receiptNumber, session.reservation_id || null, req.user.id, paymentMethod, totalDue, 'Successful']
        );
      }
    });

    const lotStats = db.get(`
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN status = 'available' THEN 1 ELSE 0 END) as available,
        SUM(CASE WHEN status = 'reserved' THEN 1 ELSE 0 END) as reserved,
        SUM(CASE WHEN status = 'occupied' THEN 1 ELSE 0 END) as occupied
      FROM parking_slots WHERE lot_id = ?
    `, [lotId]);

    // Live broadcast over WebSockets
    broadcast('SLOT_STATUS_CHANGED', {
      lotId,
      slotCode,
      status: 'available',
      lotStats
    });

    broadcast('SESSION_UPDATED', {
      slotCode,
      lotId,
      status: 'Completed',
      amount: totalDue
    });

    if (session.reservation_id) {
      const compRes = db.get(`
        SELECT r.*, p.name as parking_name 
        FROM reservations r 
        JOIN parking_lots p ON r.lot_id = p.id 
        WHERE r.id = ?
      `, [session.reservation_id]);
      if (compRes) {
        broadcast('RESERVATION_CREATED', {
          reservation: {
            id: compRes.id,
            parking: compRes.parking_name,
            parkingId: compRes.lot_id,
            slot: compRes.slot_code,
            vehicle: compRes.vehicle_number,
            date: compRes.date,
            time: compRes.time,
            duration: compRes.duration,
            amount: compRes.amount,
            status: compRes.status,
            payment: compRes.payment_status,
            startTime: compRes.start_time,
            endTime: compRes.end_time
          },
          lotStats
        });
      }
    }

    const receipt = {
      receiptNumber,
      sessionId: session.id,
      vehicleNumber: session.vehicle_number,
      slotCode,
      parkingName: lot.name,
      entryTime: entryDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      exitTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      durationFormatted: parkedMinutes < 60 ? `${parkedMinutes} mins` : `${Math.floor(parkedMinutes / 60)}h ${parkedMinutes % 60}m`,
      parkedHours,
      overstayHours,
      overstayFee,
      totalDue,
      isWalkIn,
      paymentMethod,
      barrierState: 'OPEN'
    };

    res.json({
      message: `Exit cleared. Slot ${slotCode} is now available. Barrier lifted.`,
      receipt
    });
  } catch (err) {
    console.error('Error during check-out:', err);
    res.status(500).json({ error: 'Failed to record vehicle exit' });
  }
}

function getActiveSessions(req, res) {
  try {
    const { lotId = 'central' } = req.query;
    let sql = `
      SELECT s.*, p.name as parking_name 
      FROM parking_sessions s 
      JOIN parking_lots p ON s.lot_id = p.id 
      WHERE s.lot_id = ? AND s.status = 'Occupied'
    `;
    const params = [lotId];

    if (req.user.role === 'driver') {
      sql += ` AND (
        s.vehicle_number IN (SELECT number FROM vehicles WHERE user_id = ?)
        OR s.reservation_id IN (SELECT id FROM reservations WHERE user_id = ?)
      )`;
      params.push(req.user.id, req.user.id);
    }

    sql += ' ORDER BY s.entry_time DESC';

    const sessions = db.all(sql, params);

    const now = new Date();
    const formatted = sessions.map(s => {
      const entryDate = new Date(s.entry_time);
      const dwellMins = Math.max(1, Math.round((now - entryDate) / (60 * 1000)));
      const timeStr = entryDate.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

      return {
        id: s.id,
        vehicle: s.vehicle_number,
        slot: s.slot_code,
        entry: timeStr,
        dwellFormatted: dwellMins < 60 ? `${dwellMins}m` : `${Math.floor(dwellMins/60)}h ${dwellMins%60}m`,
        status: s.status,
        reservationId: s.reservation_id,
        isWalkIn: !s.reservation_id
      };
    });

    res.json(formatted);
  } catch (err) {
    console.error('Error fetching active sessions:', err);
    res.status(500).json({ error: 'Failed to fetch active sessions' });
  }
}

module.exports = {
  verifyVehicle,
  checkIn,
  checkOut,
  getActiveSessions
};
