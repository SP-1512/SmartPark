const db = require('../database/db');
const { broadcast } = require('../websocket/socketServer');

function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371; // Earth's radius in km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function getAllParkings(req, res) {
  try {
    const lots = db.all('SELECT * FROM parking_lots');

    // Aggregate real-time slot counts per parking lot
    const counts = db.all(`
      SELECT lot_id,
        COUNT(*) as total,
        SUM(CASE WHEN status = 'available' THEN 1 ELSE 0 END) as available,
        SUM(CASE WHEN status = 'reserved' THEN 1 ELSE 0 END) as reserved,
        SUM(CASE WHEN status = 'occupied' THEN 1 ELSE 0 END) as occupied,
        SUM(CASE WHEN status = 'maintenance' THEN 1 ELSE 0 END) as maintenance
      FROM parking_slots
      GROUP BY lot_id
    `);

    const countMap = {};
    counts.forEach(c => {
      countMap[c.lot_id] = c;
    });

    const userLat = parseFloat(req.query.lat);
    const userLng = parseFloat(req.query.lng);
    const hasLocation = !isNaN(userLat) && !isNaN(userLng);

    const enrichedLots = lots.map(lot => {
      const c = countMap[lot.id] || { total: lot.total_slots, available: lot.total_slots, reserved: 0, occupied: 0, maintenance: 0 };
      const dist = hasLocation ? haversine(userLat, userLng, lot.latitude, lot.longitude) : undefined;
      return {
        id: lot.id,
        name: lot.name,
        address: lot.address,
        lat: lot.latitude,
        lng: lot.longitude,
        price: lot.hourly_rate,
        total: c.total,
        available: c.available,
        reserved: c.reserved,
        occupied: c.occupied,
        maintenance: c.maintenance,
        distanceKm: dist !== undefined ? Math.round(dist * 100) / 100 : undefined
      };
    });

    if (hasLocation) {
      enrichedLots.sort((a, b) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999));
    }

    res.json(enrichedLots);
  } catch (err) {
    console.error('Error fetching parking lots:', err);
    res.status(500).json({ error: 'Failed to fetch parking lots' });
  }
}

function getNearestParking(req, res) {
  try {
    const lat = parseFloat(req.query.lat);
    const lng = parseFloat(req.query.lng);
    if (isNaN(lat) || isNaN(lng)) {
      return res.status(400).json({ error: 'Valid latitude and longitude query parameters are required' });
    }

    const lots = db.all('SELECT * FROM parking_lots');
    const counts = db.all(`
      SELECT lot_id,
        COUNT(*) as total,
        SUM(CASE WHEN status = 'available' THEN 1 ELSE 0 END) as available,
        SUM(CASE WHEN status = 'reserved' THEN 1 ELSE 0 END) as reserved,
        SUM(CASE WHEN status = 'occupied' THEN 1 ELSE 0 END) as occupied
      FROM parking_slots
      GROUP BY lot_id
    `);

    const countMap = {};
    counts.forEach(c => { countMap[c.lot_id] = c; });

    let nearest = null;
    let minDistance = Infinity;

    const enriched = lots.map(lot => {
      const c = countMap[lot.id] || { total: lot.total_slots, available: lot.total_slots };
      const dist = haversine(lat, lng, lot.latitude, lot.longitude);
      const distRounded = Math.round(dist * 100) / 100;
      const lotData = {
        id: lot.id,
        name: lot.name,
        address: lot.address,
        lat: lot.latitude,
        lng: lot.longitude,
        price: lot.hourly_rate,
        total: c.total,
        available: c.available,
        distanceKm: distRounded
      };

      if (c.available > 0 && dist < minDistance) {
        minDistance = dist;
        nearest = lotData;
      }
      return lotData;
    });

    if (!nearest) {
      return res.status(404).json({ error: 'No parking facilities with available bays found near this location' });
    }

    res.json({
      nearest,
      distanceKm: nearest.distanceKm,
      allLots: enriched
    });
  } catch (err) {
    console.error('Error finding nearest parking:', err);
    res.status(500).json({ error: 'Failed to calculate nearest parking' });
  }
}

function getParkingSlots(req, res) {
  try {
    const { lotId } = req.params;
    const slots = db.all(
      'SELECT id, lot_id, slot_code, slot_type, status, updated_at FROM parking_slots WHERE lot_id = ? ORDER BY slot_code ASC',
      [lotId]
    );

    if (!slots || slots.length === 0) {
      return res.status(404).json({ error: 'Parking lot or slots not found' });
    }

    const statusMap = {};
    slots.forEach(s => {
      statusMap[s.slot_code] = s.status;
    });

    res.json({
      lotId,
      slots,
      statusMap
    });
  } catch (err) {
    console.error('Error fetching slots:', err);
    res.status(500).json({ error: 'Failed to fetch slots' });
  }
}

function createParkingLot(req, res) {
  try {
    const { id, name, address, latitude, longitude, total_slots = 20, hourly_rate = 30 } = req.body;
    if (!name || !address) {
      return res.status(400).json({ error: 'Name and address are required' });
    }

    const lotId = id || name.toLowerCase().replace(/[^a-z0-9]/g, '_');
    db.run(
      'INSERT INTO parking_lots (id, name, address, latitude, longitude, total_slots, hourly_rate) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [lotId, name, address, latitude || 16.956, longitude || 81.783, total_slots, hourly_rate]
    );

    // Generate slots A1-D5
    const slotCodes = ['A1','A2','A3','A4','A5','B1','B2','B3','B4','B5','C1','C2','C3','C4','C5','D1','D2','D3','D4','D5'];
    for (const code of slotCodes) {
      db.run(
        'INSERT INTO parking_slots (id, lot_id, slot_code, status) VALUES (?, ?, ?, ?)',
        [`${lotId}_${code}`, lotId, code, 'available']
      );
    }

    broadcast('PARKING_LOT_ADDED', { lotId, name });

    res.status(201).json({ message: 'Parking lot created successfully', id: lotId });
  } catch (err) {
    console.error('Error creating parking lot:', err);
    res.status(500).json({ error: 'Failed to create parking lot' });
  }
}

module.exports = {
  getAllParkings,
  getNearestParking,
  getParkingSlots,
  createParkingLot
};
