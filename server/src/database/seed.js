const db = require('./db');
const bcrypt = require('bcryptjs');

async function initializeDatabase() {
  console.log('--- Initializing SmartPark Database Schema ---');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('driver', 'attendant', 'manager', 'admin')),
      phone TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS vehicles (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('Car', 'Bike', 'EV')),
      number TEXT NOT NULL,
      model TEXT,
      is_default INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS parking_lots (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      total_slots INTEGER NOT NULL,
      hourly_rate REAL NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS parking_slots (
      id TEXT PRIMARY KEY,
      lot_id TEXT NOT NULL,
      slot_code TEXT NOT NULL,
      slot_type TEXT DEFAULT 'standard',
      status TEXT NOT NULL CHECK(status IN ('available', 'reserved', 'occupied', 'maintenance')),
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(lot_id) REFERENCES parking_lots(id) ON DELETE CASCADE,
      UNIQUE(lot_id, slot_code)
    );

    CREATE TABLE IF NOT EXISTS reservations (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      user_name TEXT,
      vehicle_id TEXT,
      vehicle_number TEXT NOT NULL,
      lot_id TEXT NOT NULL,
      slot_code TEXT NOT NULL,
      date TEXT NOT NULL,
      time TEXT NOT NULL,
      duration TEXT NOT NULL,
      amount REAL NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('Upcoming', 'Active', 'Completed', 'Cancelled', 'Expired')),
      payment_status TEXT DEFAULT 'Paid',
      start_time DATETIME,
      end_time DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id),
      FOREIGN KEY(lot_id) REFERENCES parking_lots(id)
    );

    CREATE TABLE IF NOT EXISTS parking_sessions (
      id TEXT PRIMARY KEY,
      reservation_id TEXT,
      vehicle_number TEXT NOT NULL,
      lot_id TEXT NOT NULL,
      slot_code TEXT NOT NULL,
      entry_time DATETIME NOT NULL,
      exit_time DATETIME,
      status TEXT NOT NULL CHECK(status IN ('Occupied', 'Completed')),
      amount REAL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(reservation_id) REFERENCES reservations(id),
      FOREIGN KEY(lot_id) REFERENCES parking_lots(id)
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      reservation_id TEXT,
      user_id INTEGER,
      method TEXT NOT NULL CHECK(method IN ('UPI', 'Card', 'Cash')),
      amount REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'Successful',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(reservation_id) REFERENCES reservations(id),
      FOREIGN KEY(user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      actor_email TEXT,
      details TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Performance and foreign-key integrity indexes
    CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
    CREATE INDEX IF NOT EXISTS idx_vehicles_user_id ON vehicles(user_id);
    CREATE INDEX IF NOT EXISTS idx_vehicles_number ON vehicles(number);
    CREATE INDEX IF NOT EXISTS idx_slots_lot_id ON parking_slots(lot_id);
    CREATE INDEX IF NOT EXISTS idx_slots_status ON parking_slots(status);
    CREATE INDEX IF NOT EXISTS idx_reservations_user_id ON reservations(user_id);
    CREATE INDEX IF NOT EXISTS idx_reservations_lot_id ON reservations(lot_id);
    CREATE INDEX IF NOT EXISTS idx_reservations_status ON reservations(status);
    CREATE INDEX IF NOT EXISTS idx_sessions_lot_id ON parking_sessions(lot_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_status ON parking_sessions(status);
    CREATE INDEX IF NOT EXISTS idx_payments_user_id ON payments(user_id);
    CREATE INDEX IF NOT EXISTS idx_payments_reservation_id ON payments(reservation_id);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor_email);
  `);

  // Ensure start_time and end_time columns exist on existing databases
  const resColumns = db.all('PRAGMA table_info(reservations)').map(c => c.name);
  if (!resColumns.includes('start_time')) {
    db.exec('ALTER TABLE reservations ADD COLUMN start_time DATETIME;');
  }
  if (!resColumns.includes('end_time')) {
    db.exec('ALTER TABLE reservations ADD COLUMN end_time DATETIME;');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_reservations_interval ON reservations(lot_id, slot_code, status, start_time, end_time);');

  console.log('Tables initialized. Checking seed data...');

  const userCount = db.get('SELECT COUNT(*) as count FROM users');
  if (!userCount || userCount.count === 0) {
    console.log('Seeding initial users and parking entities...');
    const hashedPw = await bcrypt.hash('smartpark', 10);

    const users = [
      { name: 'Sriram', email: 'demo@smartpark.local', role: 'driver', phone: '+91 90000 00000' },
      { name: 'Bhargavi', email: 'bhargavi@smartpark.local', role: 'driver', phone: '+91 98765 43211' },
      { name: 'Attendant 01', email: 'attendant@smartpark.local', role: 'attendant', phone: '+91 98765 43212' },
      { name: 'Rajesh Manager', email: 'manager@smartpark.local', role: 'manager', phone: '+91 98765 43213' },
      { name: 'System Administrator', email: 'admin@smartpark.local', role: 'admin', phone: '+91 98765 43214' }
    ];

    for (const u of users) {
      db.run(
        'INSERT INTO users (name, email, password, role, phone) VALUES (?, ?, ?, ?, ?)',
        [u.name, u.email, hashedPw, u.role, u.phone]
      );
    }

    const sriram = db.get('SELECT id FROM users WHERE email = ?', ['demo@smartpark.local']);

    // Seed vehicles
    db.run(
      'INSERT INTO vehicles (id, user_id, type, number, model, is_default) VALUES (?, ?, ?, ?, ?, ?)',
      ['v1', sriram.id, 'Car', 'AP05AB1234', 'Personal Car', 1]
    );
    db.run(
      'INSERT INTO vehicles (id, user_id, type, number, model, is_default) VALUES (?, ?, ?, ?, ?, ?)',
      ['v2', sriram.id, 'Bike', 'AP05CD5678', 'Personal Bike', 0]
    );

    // Seed parking lots
    const lots = [
      { id: 'central', name: 'Central Parking', address: 'Main Road', lat: 16.9560, lng: 81.7835, total: 20, price: 30 },
      { id: 'university', name: 'University Parking', address: 'University Road', lat: 16.9515, lng: 81.7855, total: 20, price: 20 },
      { id: 'city', name: 'City Center Parking', address: 'City Center', lat: 16.9585, lng: 81.7890, total: 20, price: 40 }
    ];

    for (const lot of lots) {
      db.run(
        'INSERT INTO parking_lots (id, name, address, latitude, longitude, total_slots, hourly_rate) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [lot.id, lot.name, lot.address, lot.lat, lot.lng, lot.total, lot.price]
      );
    }

    // Default status map for slots A1 to D5
    const slotCodes = ['A1','A2','A3','A4','A5','B1','B2','B3','B4','B5','C1','C2','C3','C4','C5','D1','D2','D3','D4','D5'];
    const defaultStatuses = {
      A1:'available', A2:'occupied', A3:'available', A4:'reserved', A5:'available',
      B1:'available', B2:'occupied', B3:'available', B4:'available', B5:'reserved',
      C1:'available', C2:'occupied', C3:'available', C4:'available', C5:'occupied',
      D1:'reserved', D2:'available', D3:'available', D4:'occupied', D5:'available'
    };

    for (const lot of lots) {
      for (const code of slotCodes) {
        const slotId = `${lot.id}_${code}`;
        const status = (lot.id === 'central') ? (defaultStatuses[code] || 'available') : (code === 'A2' || code === 'C1' ? 'occupied' : 'available');
        db.run(
          'INSERT INTO parking_slots (id, lot_id, slot_code, status) VALUES (?, ?, ?, ?)',
          [slotId, lot.id, code, status]
        );
      }
    }

    // Seed sample reservations
    const todayStr = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    const resId = 'SP-DEMO01';
    db.run(
      `INSERT INTO reservations (id, user_id, user_name, vehicle_id, vehicle_number, lot_id, slot_code, date, time, duration, amount, status, payment_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [resId, sriram.id, 'Sriram', 'v1', 'AP05AB1234', 'central', 'A4', todayStr, '10:00 AM', '2 Hours', 60, 'Upcoming', 'Paid']
    );

    // Seed sample active sessions for attendant
    db.run(
      `INSERT INTO parking_sessions (id, reservation_id, vehicle_number, lot_id, slot_code, entry_time, status, amount)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ['SESS-001', null, 'AP05AB1234', 'central', 'A2', new Date(Date.now() - 3600000).toISOString(), 'Occupied', 60]
    );
    db.run(
      `INSERT INTO parking_sessions (id, reservation_id, vehicle_number, lot_id, slot_code, entry_time, status, amount)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ['SESS-002', null, 'AP05CD5678', 'central', 'B2', new Date(Date.now() - 1800000).toISOString(), 'Occupied', 40]
    );

    // Seed payment records
    db.run(
      `INSERT INTO payments (id, reservation_id, user_id, method, amount, status)
       VALUES (?, ?, ?, ?, ?, ?)`,
      ['PAY-001', resId, sriram.id, 'UPI', 60, 'Successful']
    );
    db.run(
      `INSERT INTO payments (id, reservation_id, user_id, method, amount, status)
       VALUES (?, ?, ?, ?, ?, ?)`,
      ['PAY-002', null, sriram.id, 'Card', 80, 'Successful']
    );

    // Seed audit log
    db.run(
      'INSERT INTO audit_logs (action, actor_email, details) VALUES (?, ?, ?)',
      ['SYSTEM_INITIALIZE', 'admin@smartpark.local', 'Database schema created and seeded with default data']
    );

    console.log('Seed data successfully inserted!');
  } else {
    console.log('Database already initialized with data.');
  }

  // Ensure real-world slot type categorization across all facilities
  db.exec(`
    UPDATE parking_slots SET slot_type = 'ev' WHERE slot_code IN ('A1', 'A2');
    UPDATE parking_slots SET slot_type = 'bike' WHERE slot_code LIKE 'C%';
    UPDATE parking_slots SET slot_type = 'handicap' WHERE slot_code IN ('D1', 'D2');
    UPDATE parking_slots SET slot_type = 'standard' WHERE slot_type IS NULL OR slot_type = '' OR (slot_code NOT IN ('A1', 'A2', 'D1', 'D2') AND slot_code NOT LIKE 'C%');
  `);
}

if (require.main === module) {
  initializeDatabase().then(() => {
    console.log('Database initialization complete.');
    process.exit(0);
  }).catch(err => {
    console.error('Database initialization failed:', err);
    process.exit(1);
  });
}

module.exports = { initializeDatabase };
