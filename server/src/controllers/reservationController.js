const db = require('../database/db');
const { broadcast } = require('../websocket/socketServer');
const PricingStrategy = require('../models/PricingStrategy');
const { SlotStateMachine } = require('../models/SlotStateMachine');

/**
 * Standardizes date, time, and duration strings into ISO start and end timestamps.
 */
function parseInterval(dateStr, timeStr, durationStr) {
  let year = 0, month = 0, day = 0;

  if (dateStr && dateStr.includes('-')) {
    const parts = dateStr.split('-');
    if (parts[0].length === 4) {
      year = parseInt(parts[0], 10);
      month = parseInt(parts[1], 10) - 1;
      day = parseInt(parts[2], 10);
    }
  }

  if (!year) {
    const d = new Date(dateStr || Date.now());
    if (isNaN(d.getTime())) {
      throw new Error('Invalid reservation date format');
    }
    year = d.getFullYear();
    month = d.getMonth();
    day = d.getDate();
  }

  let hours = 10;
  let minutes = 0;
  if (timeStr) {
    const timeClean = String(timeStr).trim().toUpperCase();
    const isPM = timeClean.includes('PM');
    const isAM = timeClean.includes('AM');
    const numbersOnly = timeClean.replace(/[^\d:]/g, '');
    const [hPart, mPart] = numbersOnly.split(':');
    hours = parseInt(hPart, 10);
    minutes = mPart ? parseInt(mPart, 10) : 0;
    if (isNaN(hours) || hours < 0 || hours > 23) hours = 10;
    if (isNaN(minutes) || minutes < 0 || minutes > 59) minutes = 0;
    if (isPM && hours < 12) hours += 12;
    if (isAM && hours === 12) hours = 0;
  }

  const durationHours = Math.max(1, Math.min(24, parseInt(durationStr, 10) || 2));
  const startDate = new Date(year, month, day, hours, minutes, 0, 0);
  if (isNaN(startDate.getTime())) {
    throw new Error('Invalid reservation date or time format');
  }

  const endDate = new Date(startDate.getTime() + durationHours * 3600 * 1000);
  return {
    startDate,
    endDate,
    startIso: startDate.toISOString(),
    endIso: endDate.toISOString(),
    durationHours
  };
}

function createReservation(req, res) {
  try {
    const {
      lotId,
      slotCode,
      vehicleId,
      vehicleNumber,
      date,
      time,
      duration = '2 Hours',
      paymentMethod = 'UPI',
      simulatePaymentFailure = false
    } = req.body;

    if (!lotId || !slotCode) {
      return res.status(400).json({ error: 'Parking lot ID and slot code are required' });
    }

    if (!vehicleNumber) {
      return res.status(400).json({ error: 'Vehicle license plate number is required' });
    }

    const cleanPlate = vehicleNumber.trim().toUpperCase();

    // 1. Validate date, arrival time, and duration
    let interval;
    try {
      interval = parseInterval(date, time, duration);
    } catch (e) {
      return res.status(400).json({ error: e.message || 'Invalid reservation date or time' });
    }

    // Past date check: allow a 15-minute grace window for bookings starting "now"
    const nowMs = Date.now();
    if (interval.startDate.getTime() < nowMs - 15 * 60 * 1000) {
      return res.status(400).json({ error: 'Cannot book a parking slot in the past. Please select a valid upcoming time.' });
    }

    // Maximum 30 days advance booking horizon
    if (interval.startDate.getTime() > nowMs + 30 * 24 * 3600 * 1000) {
      return res.status(400).json({ error: 'Reservations can only be made up to 30 days in advance.' });
    }

    // 2. Verify vehicle ownership (Driver role MUST own the vehicle)
    let vehicle = null;
    if (req.user.role === 'driver') {
      vehicle = db.get(
        'SELECT id, type, number, user_id FROM vehicles WHERE UPPER(number) = ? AND user_id = ?',
        [cleanPlate, req.user.id]
      );
      if (!vehicle) {
        return res.status(403).json({
          error: `Vehicle ${cleanPlate} is not registered to your account. Please add it to your vehicle fleet first.`
        });
      }
    } else {
      vehicle = db.get(
        'SELECT id, type, number, user_id FROM vehicles WHERE UPPER(number) = ?',
        [cleanPlate]
      ) || { id: vehicleId || 'v_walkin', type: 'Car', number: cleanPlate, user_id: req.user.id };
    }

    // 3. Verify facility and slot existence
    const lot = db.get('SELECT * FROM parking_lots WHERE id = ?', [lotId]);
    if (!lot) {
      return res.status(404).json({ error: `Parking facility '${lotId}' not found` });
    }

    const slot = db.get(
      'SELECT * FROM parking_slots WHERE lot_id = ? AND slot_code = ?',
      [lotId, slotCode]
    );
    if (!slot) {
      return res.status(404).json({ error: `Slot '${slotCode}' does not exist in facility '${lot.name}'` });
    }

    if (slot.status === 'maintenance') {
      return res.status(409).json({ error: `Slot ${slotCode} is currently undergoing maintenance and is unavailable.` });
    }

    // 4. Validate slot compatibility with vehicle type
    if (slot.slot_type === 'bike' && vehicle.type !== 'Bike') {
      return res.status(400).json({
        error: `Incompatible bay: Slot ${slotCode} is reserved for Two-Wheelers (Bikes). ${vehicle.type}s must book standard or EV bays.`
      });
    }

    if (slot.slot_type === 'ev' && vehicle.type === 'Bike') {
      return res.status(400).json({
        error: `Incompatible bay: Slot ${slotCode} is an EV charging bay and cannot be booked for Two-Wheelers.`
      });
    }

    // 5. Authoritative server-side price calculation (Strategy Pattern)
    const totalSlots = db.get('SELECT COUNT(*) as c FROM parking_slots WHERE lot_id = ?', [lotId])?.c || 20;
    const occupiedSlots = db.get(
      "SELECT COUNT(*) as c FROM parking_slots WHERE lot_id = ? AND status IN ('occupied', 'reserved')",
      [lotId]
    )?.c || 0;
    const occupancyRate = totalSlots > 0 ? (occupiedSlots / totalSlots) : 0;
    const amount = PricingStrategy.calculateFee(vehicle.type, lot.hourly_rate, interval.durationHours, 0, occupancyRate);

    // 5b. Simulated payment flow handling: If payment fails or is declined
    if (simulatePaymentFailure) {
      const failPayId = `PAY-FAIL-${Date.now().toString().slice(-6)}`;
      db.run(
        'INSERT INTO payments (id, reservation_id, user_id, method, amount, status) VALUES (?, ?, ?, ?, ?, ?)',
        [failPayId, null, req.user.id, paymentMethod, amount, 'Failed']
      );
      return res.status(402).json({
        error: 'Simulated payment transaction declined by bank/UPI gateway. Slot reservation was cancelled.',
        paymentId: failPayId,
        paymentStatus: 'Failed'
      });
    }

    // 6. Execute atomic reservation inside database transaction
    const reservation = db.transaction(() => {
      // Check full time interval overlap against active & upcoming reservations
      const overlapRes = db.get(
        `SELECT id, date, time, duration, start_time, end_time 
         FROM reservations 
         WHERE lot_id = ? 
           AND slot_code = ? 
           AND status IN ('Upcoming', 'Active')
           AND (
             (start_time IS NOT NULL AND end_time IS NOT NULL AND start_time < ? AND end_time > ?)
             OR (date = ? AND time = ?)
           )
         LIMIT 1`,
        [lotId, slotCode, interval.endIso, interval.startIso, date, time]
      );

      if (overlapRes) {
        const conflictErr = new Error(
          `Double-booking prevented: Slot ${slotCode} is already booked from ${overlapRes.time} (${overlapRes.duration}) on ${overlapRes.date}.`
        );
        conflictErr.statusCode = 409;
        throw conflictErr;
      }

      // Check if slot is physically occupied right now by an active session
      if (slot.status === 'occupied') {
        // If booking starts within the next 45 minutes, conflict with current occupancy
        if (interval.startDate.getTime() <= nowMs + 45 * 60 * 1000) {
          const occErr = new Error(`Slot ${slotCode} is currently occupied by an active vehicle session.`);
          occErr.statusCode = 409;
          throw occErr;
        }
      }

      // If reservation starts today / within 30 minutes, update physical slot status
      const startsSoon = (interval.startDate.getTime() <= nowMs + 30 * 60 * 1000);
      if (startsSoon) {
        SlotStateMachine.validateTransition(slot.status, 'reserved');
        db.run(
          'UPDATE parking_slots SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE lot_id = ? AND slot_code = ?',
          ['reserved', lotId, slotCode]
        );
      }

      const resId = `SP-${Date.now().toString().slice(-6)}`;
      const reservationDate = date || new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
      const reservationTime = time || '10:00 AM';

      db.run(
        `INSERT INTO reservations 
          (id, user_id, user_name, vehicle_id, vehicle_number, lot_id, slot_code, date, time, duration, amount, status, payment_status, start_time, end_time)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          resId,
          req.user.id,
          req.user.name,
          vehicle.id,
          cleanPlate,
          lotId,
          slotCode,
          reservationDate,
          reservationTime,
          `${interval.durationHours} Hours`,
          amount,
          'Upcoming',
          'Paid',
          interval.startIso,
          interval.endIso
        ]
      );

      const payId = `PAY-${Date.now().toString().slice(-6)}`;
      db.run(
        'INSERT INTO payments (id, reservation_id, user_id, method, amount, status) VALUES (?, ?, ?, ?, ?, ?)',
        [payId, resId, req.user.id, paymentMethod, amount, 'Successful']
      );

      return {
        id: resId,
        parking: lot.name,
        parkingId: lot.id,
        slot: slotCode,
        vehicle: cleanPlate,
        vehicleType: vehicle.type,
        date: reservationDate,
        time: reservationTime,
        duration: `${interval.durationHours} Hours`,
        amount,
        status: 'Upcoming',
        payment: 'Paid',
        paymentId: payId,
        startTime: interval.startIso,
        endTime: interval.endIso
      };
    });

    // Compute updated lot counts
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
      status: 'reserved',
      newStatus: 'reserved',
      lotStats
    });

    broadcast('RESERVATION_CREATED', {
      reservation,
      lotStats
    });

    res.status(201).json({
      message: 'Reservation created successfully',
      reservation
    });
  } catch (err) {
    console.error('Reservation creation failed:', err.message);
    const status = err.statusCode || 500;
    res.status(status).json({ error: err.message || 'Failed to create reservation' });
  }
}

function getReservations(req, res) {
  try {
    let sql = `
      SELECT r.*, p.name as parking_name, p.hourly_rate 
      FROM reservations r 
      JOIN parking_lots p ON r.lot_id = p.id
    `;
    const params = [];

    // Drivers strictly see only their own bookings; staff may see all
    if (req.user.role === 'driver') {
      sql += ' WHERE r.user_id = ? ORDER BY r.created_at DESC';
      params.push(req.user.id);
    } else {
      sql += ' ORDER BY r.created_at DESC';
    }

    const rows = db.all(sql, params);
    const formatted = rows.map(r => ({
      id: r.id,
      parking: r.parking_name,
      parkingId: r.lot_id,
      slot: r.slot_code,
      vehicle: r.vehicle_number,
      date: r.date,
      time: r.time,
      duration: r.duration,
      amount: r.amount,
      status: r.status,
      payment: r.payment_status,
      startTime: r.start_time,
      endTime: r.end_time,
      createdAt: r.created_at
    }));

    res.json(formatted);
  } catch (err) {
    console.error('Error fetching reservations:', err);
    res.status(500).json({ error: 'Failed to fetch reservations' });
  }
}

function cancelReservation(req, res) {
  try {
    const { id } = req.params;
    const reservation = db.get('SELECT * FROM reservations WHERE id = ?', [id]);

    if (!reservation) {
      return res.status(404).json({ error: 'Reservation not found' });
    }

    // Permission check: only reservation owner, facility manager, or administrator
    const isOwner = (reservation.user_id === req.user.id);
    const isAuthorizedStaff = (req.user.role === 'manager' || req.user.role === 'admin');
    if (!isOwner && !isAuthorizedStaff) {
      return res.status(403).json({ error: 'Unauthorized: You do not have permission to cancel this reservation' });
    }

    // Eligibility check: Only Upcoming reservations can be cancelled
    if (reservation.status !== 'Upcoming') {
      return res.status(400).json({
        error: `Cannot cancel reservation in '${reservation.status}' status. Only Upcoming bookings are eligible for cancellation.`
      });
    }

    db.transaction(() => {
      db.run('UPDATE reservations SET status = ? WHERE id = ?', ['Cancelled', id]);

      // If slot was marked reserved for this reservation, restore it to available
      const currentSlot = db.get('SELECT status FROM parking_slots WHERE lot_id = ? AND slot_code = ?', [reservation.lot_id, reservation.slot_code]);
      if (currentSlot && currentSlot.status === 'reserved') {
        db.run(
          'UPDATE parking_slots SET status = ? WHERE lot_id = ? AND slot_code = ?',
          ['available', reservation.lot_id, reservation.slot_code]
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
    `, [reservation.lot_id]);

    broadcast('SLOT_STATUS_CHANGED', {
      lotId: reservation.lot_id,
      slotCode: reservation.slot_code,
      status: 'available',
      newStatus: 'available',
      lotStats
    });

    res.json({ message: 'Reservation cancelled successfully', reservationId: id });
  } catch (err) {
    console.error('Error cancelling reservation:', err);
    res.status(500).json({ error: 'Failed to cancel reservation' });
  }
}

function updateReservationTime(req, res) {
  try {
    const { id } = req.params;
    const { date, time, duration } = req.body;

    const reservation = db.get('SELECT * FROM reservations WHERE id = ?', [id]);
    if (!reservation) {
      return res.status(404).json({ error: 'Reservation not found' });
    }

    // Permission check: only reservation owner, facility manager, or administrator
    const isOwner = (reservation.user_id === req.user.id);
    const isAuthorizedStaff = (req.user.role === 'manager' || req.user.role === 'admin');
    if (!isOwner && !isAuthorizedStaff) {
      return res.status(403).json({ error: 'Unauthorized: You do not have permission to modify this reservation' });
    }

    if (reservation.status !== 'Upcoming') {
      return res.status(400).json({
        error: `Cannot reschedule reservation in '${reservation.status}' status. Only Upcoming reservations can be modified.`
      });
    }

    const newDate = date || reservation.date;
    const newTime = time || reservation.time;
    const newDuration = duration || reservation.duration;

    // Parse and validate new time interval
    let interval;
    try {
      interval = parseInterval(newDate, newTime, newDuration);
    } catch (e) {
      return res.status(400).json({ error: e.message || 'Invalid reschedule date or time' });
    }

    const nowMs = Date.now();
    if (interval.startDate.getTime() < nowMs - 15 * 60 * 1000) {
      return res.status(400).json({ error: 'Rescheduled arrival time cannot be in the past.' });
    }

    // Check for interval conflicts with other reservations on that slot
    const conflict = db.get(
      `SELECT id, date, time FROM reservations 
       WHERE lot_id = ? 
         AND slot_code = ? 
         AND id != ? 
         AND status IN ('Upcoming', 'Active')
         AND start_time < ? AND end_time > ?
       LIMIT 1`,
      [reservation.lot_id, reservation.slot_code, id, interval.endIso, interval.startIso]
    );

    if (conflict) {
      return res.status(409).json({
        error: `Cannot reschedule: Bay ${reservation.slot_code} is already booked by another reservation on ${conflict.date} at ${conflict.time}.`
      });
    }

    // Recalculate price on the server via OOAD Strategy Pattern
    const lot = db.get('SELECT hourly_rate FROM parking_lots WHERE id = ?', [reservation.lot_id]);
    const vehicle = db.get('SELECT type FROM vehicles WHERE number = ?', [reservation.vehicle_number]);
    const vType = vehicle ? vehicle.type : 'Car';
    const totalSlots = db.get('SELECT COUNT(*) as c FROM parking_slots WHERE lot_id = ?', [reservation.lot_id])?.c || 20;
    const occupiedSlots = db.get(
      "SELECT COUNT(*) as c FROM parking_slots WHERE lot_id = ? AND status IN ('occupied', 'reserved')",
      [reservation.lot_id]
    )?.c || 0;
    const occupancyRate = totalSlots > 0 ? (occupiedSlots / totalSlots) : 0;
    const newAmount = PricingStrategy.calculateFee(vType, lot ? lot.hourly_rate : 30, interval.durationHours, 0, occupancyRate);

    db.run(
      `UPDATE reservations 
       SET date = ?,
           time = ?,
           duration = ?,
           amount = ?,
           start_time = ?,
           end_time = ?
       WHERE id = ?`,
      [newDate, newTime, `${interval.durationHours} Hours`, newAmount, interval.startIso, interval.endIso, id]
    );

    const updated = db.get(`
      SELECT r.*, p.name as parking_name 
      FROM reservations r 
      JOIN parking_lots p ON r.lot_id = p.id 
      WHERE r.id = ?
    `, [id]);

    const formatted = {
      id: updated.id,
      parking: updated.parking_name,
      parkingId: updated.lot_id,
      slot: updated.slot_code,
      vehicle: updated.vehicle_number,
      date: updated.date,
      time: updated.time,
      duration: updated.duration,
      amount: updated.amount,
      status: updated.status,
      payment: updated.payment_status,
      startTime: updated.start_time,
      endTime: updated.end_time
    };

    broadcast('RESERVATION_CREATED', { reservation: formatted });

    res.json({
      message: 'Reservation schedule updated successfully',
      reservation: formatted
    });
  } catch (err) {
    console.error('Error updating reservation schedule:', err);
    res.status(500).json({ error: 'Failed to update reservation schedule' });
  }
}

function autoExpireNoShows() {
  const expiredList = [];
  try {
    const upcoming = db.all("SELECT * FROM reservations WHERE status = 'Upcoming'");
    const nowMs = Date.now();
    const graceMs = 30 * 60 * 1000; // 30-minute grace period

    for (const r of upcoming) {
      try {
        let expTime = null;
        if (r.start_time) {
          expTime = new Date(r.start_time).getTime();
        } else {
          const combined = `${r.date} ${r.time}`;
          const d = new Date(combined);
          if (!isNaN(d.getTime())) expTime = d.getTime();
        }

        if (expTime && nowMs > (expTime + graceMs)) {
          console.log(`[AutoExpire] Reservation ${r.id} for slot ${r.slot_code} has expired (no-show). Releasing slot.`);
          db.transaction(() => {
            db.run("UPDATE reservations SET status = 'Expired' WHERE id = ?", [r.id]);
            const currentSlot = db.get('SELECT status FROM parking_slots WHERE lot_id = ? AND slot_code = ?', [r.lot_id, r.slot_code]);
            if (currentSlot && currentSlot.status === 'reserved') {
              SlotStateMachine.validateTransition(currentSlot.status, 'available');
              db.run("UPDATE parking_slots SET status = 'available', updated_at = CURRENT_TIMESTAMP WHERE lot_id = ? AND slot_code = ?", [r.lot_id, r.slot_code]);
            }
          });

          expiredList.push({ id: r.id, slotCode: r.slot_code, lotId: r.lot_id });

          const lotStats = db.get(`
            SELECT 
              COUNT(*) as total,
              SUM(CASE WHEN status = 'available' THEN 1 ELSE 0 END) as available,
              SUM(CASE WHEN status = 'reserved' THEN 1 ELSE 0 END) as reserved,
              SUM(CASE WHEN status = 'occupied' THEN 1 ELSE 0 END) as occupied
            FROM parking_slots WHERE lot_id = ?
          `, [r.lot_id]);

          broadcast('SLOT_STATUS_CHANGED', {
            lotId: r.lot_id,
            slotCode: r.slot_code,
            status: 'available',
            newStatus: 'available',
            lotStats
          });

          broadcast('RESERVATION_CREATED', { reservation: { ...r, status: 'Expired' } });
        }
      } catch (err) {
        // Skip unparseable dates
      }
    }
  } catch (err) {
    console.error('Error running autoExpireNoShows:', err);
  }
  return { count: expiredList.length, expired: expiredList };
}

function handleExpireNoShows(req, res) {
  try {
    const result = autoExpireNoShows();
    res.json({
      message: `Processed no-show expiration check. ${result.count} reservations expired.`,
      ...result
    });
  } catch (err) {
    console.error('Error handling expire no shows:', err);
    res.status(500).json({ error: 'Failed to process no-show expirations' });
  }
}

module.exports = {
  createReservation,
  getReservations,
  cancelReservation,
  updateReservationTime,
  autoExpireNoShows,
  handleExpireNoShows
};
