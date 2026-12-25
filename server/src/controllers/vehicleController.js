const db = require('../database/db');

function getVehicles(req, res) {
  try {
    const vehicles = db.all(
      'SELECT id, type, number, model, is_default as "default" FROM vehicles WHERE user_id = ? ORDER BY is_default DESC, created_at ASC',
      [req.user.id]
    );
    res.json(vehicles.map(v => ({ ...v, default: Boolean(v.default) })));
  } catch (err) {
    console.error('Error fetching vehicles:', err);
    res.status(500).json({ error: 'Failed to fetch vehicles' });
  }
}

function addVehicle(req, res) {
  try {
    const { type = 'Car', number, model = 'Personal Vehicle' } = req.body;
    if (!number) {
      return res.status(400).json({ error: 'Vehicle number is required' });
    }

    const cleanNum = number.trim().toUpperCase();
    const existingCount = db.get('SELECT COUNT(*) as count FROM vehicles WHERE user_id = ?', [req.user.id]);
    const isDefault = existingCount.count === 0 ? 1 : 0;
    const vId = `v${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    db.run(
      'INSERT INTO vehicles (id, user_id, type, number, model, is_default) VALUES (?, ?, ?, ?, ?, ?)',
      [vId, req.user.id, type, cleanNum, model, isDefault]
    );

    res.status(201).json({
      message: 'Vehicle added successfully',
      vehicle: { id: vId, type, number: cleanNum, model, default: Boolean(isDefault) }
    });
  } catch (err) {
    console.error('Error adding vehicle:', err);
    res.status(500).json({ error: 'Failed to add vehicle' });
  }
}

function setDefaultVehicle(req, res) {
  try {
    const { id } = req.params;
    const vehicle = db.get('SELECT * FROM vehicles WHERE id = ?', [id]);
    if (!vehicle) {
      return res.status(404).json({ error: 'Vehicle not found' });
    }

    // IDOR protection: only vehicle owner or administrator can modify default status
    if (vehicle.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Unauthorized: Cannot modify a vehicle belonging to another user' });
    }

    db.transaction(() => {
      db.run('UPDATE vehicles SET is_default = 0 WHERE user_id = ?', [vehicle.user_id]);
      db.run('UPDATE vehicles SET is_default = 1 WHERE id = ? AND user_id = ?', [id, vehicle.user_id]);
    });
    res.json({ message: 'Default vehicle updated' });
  } catch (err) {
    console.error('Error setting default vehicle:', err);
    res.status(500).json({ error: 'Failed to set default vehicle' });
  }
}

function deleteVehicle(req, res) {
  try {
    const { id } = req.params;
    const vehicle = db.get('SELECT * FROM vehicles WHERE id = ?', [id]);
    if (!vehicle) {
      return res.status(404).json({ error: 'Vehicle not found' });
    }

    // IDOR protection: only vehicle owner or administrator can delete vehicle
    if (vehicle.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Unauthorized: Cannot delete a vehicle belonging to another user' });
    }

    const totalVehicles = db.get('SELECT COUNT(*) as count FROM vehicles WHERE user_id = ?', [vehicle.user_id]);
    if (totalVehicles.count <= 1) {
      return res.status(400).json({ error: 'Cannot delete the only registered vehicle.' });
    }

    db.transaction(() => {
      db.run('DELETE FROM vehicles WHERE id = ? AND user_id = ?', [id, vehicle.user_id]);
      // If deleted vehicle was default, make another one default
      const hasDefault = db.get('SELECT id FROM vehicles WHERE user_id = ? AND is_default = 1', [vehicle.user_id]);
      if (!hasDefault) {
        db.run('UPDATE vehicles SET is_default = 1 WHERE id = (SELECT id FROM vehicles WHERE user_id = ? LIMIT 1)', [vehicle.user_id]);
      }
    });

    res.json({ message: 'Vehicle deleted successfully' });
  } catch (err) {
    console.error('Error deleting vehicle:', err);
    res.status(500).json({ error: 'Failed to delete vehicle' });
  }
}

module.exports = {
  getVehicles,
  addVehicle,
  setDefaultVehicle,
  deleteVehicle
};
