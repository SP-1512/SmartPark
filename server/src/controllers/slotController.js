const db = require('../database/db');
const { broadcast } = require('../websocket/socketServer');
const { SlotStateMachine } = require('../models/SlotStateMachine');

function updateSlotStatus(req, res) {
  try {
    const { lotId, slotCode } = req.params;
    const { status } = req.body;

    if (!['available', 'reserved', 'occupied', 'maintenance'].includes(status)) {
      return res.status(400).json({ error: 'Invalid slot status' });
    }

    const slot = db.get('SELECT * FROM parking_slots WHERE lot_id = ? AND slot_code = ?', [lotId, slotCode]);
    if (!slot) {
      return res.status(404).json({ error: 'Slot not found' });
    }

    if (!SlotStateMachine.canTransition(slot.status, status)) {
      return res.status(400).json({
        error: `Invalid slot transition from '${slot.status}' to '${status}'. Allowed transitions: Available -> Reserved -> Occupied -> Available, or Under Maintenance.`
      });
    }

    // Update status
    db.run(
      'UPDATE parking_slots SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE lot_id = ? AND slot_code = ?',
      [status, lotId, slotCode]
    );

    // Compute updated lot availability
    const counts = db.get(`
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN status = 'available' THEN 1 ELSE 0 END) as available,
        SUM(CASE WHEN status = 'reserved' THEN 1 ELSE 0 END) as reserved,
        SUM(CASE WHEN status = 'occupied' THEN 1 ELSE 0 END) as occupied
      FROM parking_slots WHERE lot_id = ?
    `, [lotId]);

    // Broadcast live WebSocket event to all connected screens!
    broadcast('SLOT_STATUS_CHANGED', {
      lotId,
      slotCode,
      status,
      newStatus: status,
      previousStatus: slot.status,
      lotStats: counts
    });

    res.json({
      message: `Slot ${slotCode} status updated to ${status}`,
      lotId,
      slotCode,
      status,
      lotStats: counts
    });
  } catch (err) {
    console.error('Error updating slot status:', err);
    res.status(500).json({ error: 'Failed to update slot status' });
  }
}

module.exports = {
  updateSlotStatus
};
