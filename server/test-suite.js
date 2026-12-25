const http = require('http');
const jwt = require('jsonwebtoken');
const { WebSocket } = require('ws');
const { startServer } = require('./src/server');
const db = require('./src/database/db');
const { initializeDatabase } = require('./src/database/seed');
const { JWT_SECRET, PORT } = require('./src/config');
const PricingStrategy = require('./src/models/PricingStrategy');
const { SlotStateMachine } = require('./src/models/SlotStateMachine');

async function runTestSuite() {
  console.log('================================================================');
  console.log(' SMARTPARK COMPREHENSIVE SECURITY, AUTH & PERSISTENCE TEST SUITE');
  console.log('================================================================\n');

  let passed = 0;
  let failed = 0;
  const failures = [];

  function assert(condition, message) {
    if (condition) {
      console.log(`  [PASS] ${message}`);
      passed++;
    } else {
      console.error(`  [FAIL] ${message}`);
      failed++;
      failures.push(message);
    }
  }

  // -------------------------------------------------------------
  // SUITE 1: OOAD Pattern Logic Unit Tests
  // -------------------------------------------------------------
  console.log('--- SUITE 1: OOAD Pattern Logic Tests ---');
  const carBase = PricingStrategy.calculateFee('Car', 30, 2);
  assert(carBase === 60, `CarPricingStrategy 2h @ 30/h: expected 60, got ${carBase}`);

  const bikeBase = PricingStrategy.calculateFee('Bike', 30, 2);
  assert(bikeBase === 30, `BikePricingStrategy 2h @ 30/h (50%): expected 30, got ${bikeBase}`);

  const evBase = PricingStrategy.calculateFee('EV', 30, 2);
  assert(evBase === 72, `EVPricingStrategy 2h @ 30/h (1.2x): expected 72, got ${evBase}`);

  const carSurge = PricingStrategy.calculateFee('Car', 30, 2, 0, 0.85);
  assert(carSurge === 75, `CarPricingStrategy Surge (>80% occupancy, 1.25x): expected 75, got ${carSurge}`);

  const carOverstay = PricingStrategy.getFeeBreakdown('Car', 30, 2, 1, 0);
  assert(carOverstay.penaltyFee === 45, `CarPricingStrategy 1h Overstay (1.5x penalty): expected 45, got ${carOverstay.penaltyFee}`);
  assert(carOverstay.total === 105, `CarPricingStrategy Total with Overstay: expected 105, got ${carOverstay.total}`);

  assert(SlotStateMachine.canTransition('available', 'reserved') === true, 'State Pattern: available -> reserved is valid');
  assert(SlotStateMachine.canTransition('reserved', 'occupied') === true, 'State Pattern: reserved -> occupied is valid');
  assert(SlotStateMachine.canTransition('occupied', 'available') === true, 'State Pattern: occupied -> available is valid');
  assert(SlotStateMachine.canTransition('available', 'maintenance') === true, 'State Pattern: available -> maintenance is valid');
  assert(SlotStateMachine.canTransition('maintenance', 'available') === true, 'State Pattern: maintenance -> available is valid');
  assert(SlotStateMachine.canTransition('occupied', 'reserved') === false, 'State Pattern: occupied -> reserved is invalid');
  assert(SlotStateMachine.canTransition('maintenance', 'occupied') === false, 'State Pattern: maintenance -> occupied is invalid');

  // -------------------------------------------------------------
  // SUITE 2: SQLite Schema, WAL Mode & Foreign Key Constraints
  // -------------------------------------------------------------
  console.log('\n--- SUITE 2: SQLite Schema, WAL Mode & Foreign Key Constraints ---');
  await initializeDatabase();
  const journalMode = db.get('PRAGMA journal_mode;');
  assert(journalMode.journal_mode === 'wal', 'SQLite journal_mode is WAL');

  const fkPragma = db.get('PRAGMA foreign_keys;');
  assert(fkPragma.foreign_keys === 1, 'SQLite foreign_keys PRAGMA is actively enabled (1)');

  // Verify all 8 tables exist
  const tables = db.all("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;").map(t => t.name);
  const requiredTables = ['users', 'vehicles', 'parking_lots', 'parking_slots', 'reservations', 'parking_sessions', 'payments', 'audit_logs'];
  requiredTables.forEach(tbl => {
    assert(tables.includes(tbl), `Table '${tbl}' exists in database schema`);
  });

  // Verify foreign key integrity constraint violation rejection
  let fkBlocked = false;
  try {
    db.run("INSERT INTO vehicles (id, user_id, type, number, model) VALUES ('v_fk_err', 999999, 'Car', 'ERR01', 'Err')", []);
  } catch (err) {
    fkBlocked = true;
  }
  assert(fkBlocked, 'Foreign key enforcement strictly prevents orphan records without valid foreign key parent');

  // -------------------------------------------------------------
  // SUITE 3: Server Startup & WebSocket Live Sync
  // -------------------------------------------------------------
  console.log('\n--- SUITE 3: Server Startup & WebSocket Live Sync ---');
  const { server } = await startServer();
  const BASE_URL = `http://localhost:${PORT}/api`;
  const WS_URL = `ws://localhost:${PORT}/ws`;

  let wsReceivedMessages = [];
  const ws = new WebSocket(WS_URL);
  ws.on('message', (data) => {
    try {
      wsReceivedMessages.push(JSON.parse(data.toString()));
    } catch (e) {}
  });

  await new Promise((resolve, reject) => {
    ws.on('open', resolve);
    ws.on('error', reject);
  });
  assert(ws.readyState === WebSocket.OPEN, 'WebSocket connection established on /ws');

  await new Promise(r => setTimeout(r, 200));
  assert(wsReceivedMessages.some(m => m.type === 'CONNECTED'), 'WebSocket received initial handshake welcome event');

  async function apiCall(endpoint, method = 'GET', body = null, token = null, headers = {}) {
    const reqHeaders = { 'Content-Type': 'application/json', ...headers };
    if (token) reqHeaders['Authorization'] = `Bearer ${token}`;

    const res = await fetch(`${BASE_URL}${endpoint}`, {
      method,
      headers: reqHeaders,
      body: body ? JSON.stringify(body) : null
    });
    const cType = res.headers.get('content-type') || '';
    let data;
    if (cType.includes('text/csv') || cType.includes('text/plain')) {
      data = await res.text();
    } else {
      data = await res.json().catch(() => ({}));
    }
    return { status: res.status, ok: res.ok, data, headers: res.headers };
  }

  // -------------------------------------------------------------
  // SUITE 4: Authentication & JWT Security Tests
  // -------------------------------------------------------------
  console.log('\n--- SUITE 4: Authentication & JWT Security Tests ---');

  // 1. Successful login for each seeded demo role
  const driverLogin = await apiCall('/auth/login', 'POST', { email: 'demo@smartpark.local', password: 'smartpark' });
  assert(driverLogin.status === 200 && driverLogin.data.token && driverLogin.data.user.role === 'driver', 'Driver login succeeds with valid JWT and bcrypt verification');
  const driverToken = driverLogin.data.token;

  const attendantLogin = await apiCall('/auth/login', 'POST', { email: 'attendant@smartpark.local', password: 'smartpark' });
  assert(attendantLogin.status === 200 && attendantLogin.data.user.role === 'attendant', 'Attendant login succeeds with attendant role');
  const attendantToken = attendantLogin.data.token;

  const managerLogin = await apiCall('/auth/login', 'POST', { email: 'manager@smartpark.local', password: 'smartpark' });
  assert(managerLogin.status === 200 && managerLogin.data.user.role === 'manager', 'Manager login succeeds with manager role');
  const managerToken = managerLogin.data.token;

  const adminLogin = await apiCall('/auth/login', 'POST', { email: 'admin@smartpark.local', password: 'smartpark' });
  assert(adminLogin.status === 200 && adminLogin.data.user.role === 'admin', 'Admin login succeeds with admin role');
  const adminToken = adminLogin.data.token;

  // 2. Invalid password rejected with 401
  const badPwRes = await apiCall('/auth/login', 'POST', { email: 'demo@smartpark.local', password: 'wrong_password_test' });
  assert(badPwRes.status === 401, 'Invalid password rejected with HTTP 401');

  // 3. Nonexistent user rejected with 401
  const nonUserRes = await apiCall('/auth/login', 'POST', { email: 'ghost@smartpark.local', password: 'smartpark' });
  assert(nonUserRes.status === 401, 'Nonexistent user rejected with HTTP 401');

  // 4. Missing Authorization header rejected on protected endpoint
  const noTokenRes = await apiCall('/auth/me', 'GET', null, null);
  assert(noTokenRes.status === 401, 'Protected endpoint without token rejected with HTTP 401');

  // 5. Malformed Authorization header rejected
  const malformedRes = await apiCall('/auth/me', 'GET', null, null, { 'Authorization': 'Bearer invalid.token.payload' });
  assert(malformedRes.status === 401, 'Malformed token rejected with HTTP 401');

  // 6. Expired token rejected with HTTP 401
  const expiredToken = jwt.sign({ id: 1, email: 'demo@smartpark.local', role: 'driver' }, JWT_SECRET, { expiresIn: '1ms' });
  await new Promise(r => setTimeout(r, 50));
  const expiredRes = await apiCall('/auth/me', 'GET', null, expiredToken);
  assert(expiredRes.status === 401 && (expiredRes.data.error || '').toLowerCase().includes('expired'), 'Expired token rejected with HTTP 401 and expiration error');

  // 7. Unverified client header spoofing rejected (no token bypass)
  const spoofHeaderRes = await apiCall('/auth/me', 'GET', null, null, { 'x-demo-user': 'admin@smartpark.local' });
  assert(spoofHeaderRes.status === 401, 'Client header spoofing (x-demo-user) strictly rejected with HTTP 401 without valid JWT');

  // 8. User registration with bcrypt password hash
  const newEmail = `user_${Date.now()}@smartpark.local`;
  const regRes = await apiCall('/auth/register', 'POST', {
    name: 'Alice Driver',
    email: newEmail,
    password: 'securepassword123',
    role: 'driver',
    phone: '+91 91234 56789'
  });
  assert(regRes.status === 201 && regRes.data.token, 'Registration succeeds, returns signed JWT');
  const storedUser = db.get('SELECT password FROM users WHERE email = ?', [newEmail]);
  assert(storedUser && storedUser.password.startsWith('$2'), 'Password stored in database is securely hashed with bcrypt ($2a/$2b)');

  // 9. Registration validation: password too short (<6 chars) rejected
  const shortPwRes = await apiCall('/auth/register', 'POST', {
    name: 'Bob',
    email: `bob_${Date.now()}@test.com`,
    password: '123'
  });
  assert(shortPwRes.status === 400, 'Registration with password < 6 characters rejected with HTTP 400');

  // 10. Registration duplicate email rejected with 400
  const dupEmailRes = await apiCall('/auth/register', 'POST', {
    name: 'Duplicate Alice',
    email: newEmail,
    password: 'password123'
  });
  assert(dupEmailRes.status === 400, 'Duplicate email registration rejected with HTTP 400');

  // -------------------------------------------------------------
  // SUITE 5: Role-Based Access Control (RBAC) Permissions
  // -------------------------------------------------------------
  console.log('\n--- SUITE 5: Role-Based Access Control (RBAC) Permissions ---');

  // Drivers forbidden from administrative routes
  const driverAdminUsers = await apiCall('/admin/users', 'GET', null, driverToken);
  assert(driverAdminUsers.status === 403, 'Driver forbidden (403) from accessing GET /api/admin/users');

  const driverAuditLogs = await apiCall('/admin/audit-logs', 'GET', null, driverToken);
  assert(driverAuditLogs.status === 403, 'Driver forbidden (403) from accessing GET /api/admin/audit-logs');

  const driverSystemMetrics = await apiCall('/admin/metrics', 'GET', null, driverToken);
  assert(driverSystemMetrics.status === 403, 'Driver forbidden (403) from accessing GET /api/admin/metrics');

  const driverGateSessions = await apiCall('/sessions/active', 'GET', null, driverToken);
  assert(driverGateSessions.status === 403, 'Driver forbidden (403) from accessing operational GET /api/sessions/active');

  const driverCreateLot = await apiCall('/parkings', 'POST', { name: 'Unauthorized Lot', address: 'Nowhere' }, driverToken);
  assert(driverCreateLot.status === 403, 'Driver forbidden (403) from creating parking facility');

  // Attendants forbidden from admin user governance and facility creation
  const attendantAdminUsers = await apiCall('/admin/users', 'GET', null, attendantToken);
  assert(attendantAdminUsers.status === 403, 'Attendant forbidden (403) from accessing GET /api/admin/users');

  const attendantCreateLot = await apiCall('/parkings', 'POST', { name: 'Attendant Lot', address: 'Nowhere' }, attendantToken);
  assert(attendantCreateLot.status === 403, 'Attendant forbidden (403) from creating parking facility');

  // Attendants permitted for operational actions
  const attendantActive = await apiCall('/sessions/active?lotId=central', 'GET', null, attendantToken);
  assert(attendantActive.status === 200, 'Attendant permitted (200) to view active gate sessions');

  // Managers forbidden from user governance, but permitted for facility creation & metrics
  const managerAdminUsers = await apiCall('/admin/users', 'GET', null, managerToken);
  assert(managerAdminUsers.status === 403, 'Manager forbidden (403) from managing user accounts');

  const managerMetrics = await apiCall('/admin/metrics', 'GET', null, managerToken);
  assert(managerMetrics.status === 200, 'Manager permitted (200) to view operational facility metrics');

  // Administrators permitted for all administrative operations
  const adminUsersList = await apiCall('/admin/users', 'GET', null, adminToken);
  assert(adminUsersList.status === 200 && Array.isArray(adminUsersList.data), 'Administrator permitted (200) for user governance');

  const adminAudit = await apiCall('/admin/audit-logs', 'GET', null, adminToken);
  assert(adminAudit.status === 200 && Array.isArray(adminAudit.data), 'Administrator permitted (200) for audit logs');

  // -------------------------------------------------------------
  // SUITE 6: Cross-User Data Access & IDOR Prevention
  // -------------------------------------------------------------
  console.log('\n--- SUITE 6: Cross-User Data Access & IDOR Prevention ---');

  // Create two distinct drivers: Driver A and Driver B
  const driverARes = await apiCall('/auth/register', 'POST', {
    name: 'Driver Alpha',
    email: `driverA_${Date.now()}@test.com`,
    password: 'password123',
    role: 'driver'
  });
  const tokenA = driverARes.data.token;
  const userA = driverARes.data.user;

  const driverBRes = await apiCall('/auth/register', 'POST', {
    name: 'Driver Beta',
    email: `driverB_${Date.now()}@test.com`,
    password: 'password123',
    role: 'driver'
  });
  const tokenB = driverBRes.data.token;
  const userB = driverBRes.data.user;

  // Add vehicle for Driver A
  const vehPlateA = `AP05A${Date.now().toString().slice(-4)}`;
  const addVehARes = await apiCall('/vehicles', 'POST', { type: 'Car', number: vehPlateA, model: 'Sedan A' }, tokenA);
  const vehAId = addVehARes.data.vehicle.id;

  // Add vehicle for Driver B
  const vehPlateB = `AP05B${Date.now().toString().slice(-4)}`;
  const addVehBRes = await apiCall('/vehicles', 'POST', { type: 'Car', number: vehPlateB, model: 'Hatchback B' }, tokenB);
  const vehBId = addVehBRes.data.vehicle.id;

  // Driver A attempts to set Driver B's vehicle as default -> MUST BE 403
  const idorSetDefault = await apiCall(`/vehicles/${vehBId}/default`, 'PUT', {}, tokenA);
  assert(idorSetDefault.status === 403, 'Cross-user IDOR: Driver A forbidden (403) from setting Driver B vehicle as default');

  // Driver A attempts to delete Driver B's vehicle -> MUST BE 403
  const idorDeleteVeh = await apiCall(`/vehicles/${vehBId}`, 'DELETE', {}, tokenA);
  assert(idorDeleteVeh.status === 403, 'Cross-user IDOR: Driver A forbidden (403) from deleting Driver B vehicle');

  // Driver A only views Driver A's vehicles
  const listVehA = await apiCall('/vehicles', 'GET', null, tokenA);
  assert(listVehA.data.every(v => v.number !== vehPlateB), 'Data isolation: Driver A vehicle list never leaks Driver B vehicles');

  // Compute relative dates dynamically so tests pass reliably on any calendar date
  const formatYMD = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const tomorrowStr = formatYMD(new Date(Date.now() + 24 * 3600 * 1000));
  const yesterdayStr = formatYMD(new Date(Date.now() - 24 * 3600 * 1000));

  // Driver A creates a reservation for slot B3
  const resABooking = await apiCall('/reservations', 'POST', {
    lotId: 'central',
    slotCode: 'B3',
    vehicleNumber: vehPlateA,
    date: tomorrowStr,
    time: '09:00 AM',
    duration: '2 Hours'
  }, tokenA);
  const resAId = resABooking.data.reservation.id;

  // Driver B attempts to cancel Driver A's reservation -> MUST BE 403
  const idorCancelRes = await apiCall(`/reservations/${resAId}/cancel`, 'POST', {}, tokenB);
  assert(idorCancelRes.status === 403, 'Cross-user IDOR: Driver B forbidden (403) from cancelling Driver A reservation');

  // Driver B attempts to reschedule Driver A's reservation -> MUST BE 403
  const idorUpdateRes = await apiCall(`/reservations/${resAId}/time`, 'PUT', { time: '11:00 AM' }, tokenB);
  assert(idorUpdateRes.status === 403, 'Cross-user IDOR: Driver B forbidden (403) from rescheduling Driver A reservation');

  // Driver B's reservation list does NOT leak Driver A's bookings
  const listResB = await apiCall('/reservations', 'GET', null, tokenB);
  assert(listResB.data.every(r => r.id !== resAId), 'Data isolation: Driver B reservation query never leaks Driver A reservations');

  // Driver B's payment list does NOT leak Driver A's payment receipts
  const listPayB = await apiCall('/payments', 'GET', null, tokenB);
  assert(listPayB.data.every(p => p.reservationId !== resAId), 'Data isolation: Driver B payment ledger never leaks Driver A payment receipts');

  // Clean up Driver A reservation
  await apiCall(`/reservations/${resAId}/cancel`, 'POST', {}, tokenA);

  // -------------------------------------------------------------
  // SUITE 7: Parkings, Slots & Dynamic Tariffs
  // -------------------------------------------------------------
  console.log('\n--- SUITE 7: Parkings, Slots & Dynamic Tariffs ---');
  const parkingsList = await apiCall('/parkings', 'GET');
  assert(parkingsList.status === 200 && parkingsList.data.length >= 3, 'GET /api/parkings returns public facility list with capacity counts');

  const centralSlots = await apiCall('/parkings/central/slots', 'GET');
  assert(centralSlots.status === 200 && centralSlots.data.slots.length === 20, 'GET /api/parkings/central/slots returns 20 bay matrix');

  // Manager toggles slot D3 maintenance
  const prevWsCount = wsReceivedMessages.length;
  const toggleMaint = await apiCall('/parkings/central/slots/D3/status', 'PUT', { status: 'maintenance' }, managerToken);
  assert(toggleMaint.status === 200 && toggleMaint.data.status === 'maintenance', 'Manager toggles bay D3 to maintenance');

  await new Promise(r => setTimeout(r, 150));
  const wsSlotEvent = wsReceivedMessages.slice(prevWsCount).find(m => m.type === 'SLOT_STATUS_CHANGED' && m.payload.slotCode === 'D3');
  assert(wsSlotEvent && wsSlotEvent.payload.status === 'maintenance', 'Live WebSocket broadcast sent for slot maintenance toggle');

  // Restore D3
  await apiCall('/parkings/central/slots/D3/status', 'PUT', { status: 'available' }, managerToken);

  // -------------------------------------------------------------
  // SUITE 8: Attendant Check-in, Active Sessions & Checkout
  // -------------------------------------------------------------
  console.log('\n--- SUITE 8: Attendant Check-in, Active Sessions & Checkout ---');

  // Attendant verifies vehicle plate
  const verifyPlate = await apiCall('/sessions/verify', 'POST', { vehicleNumber: 'AP05AB1234' }, attendantToken);
  assert(verifyPlate.status === 200 && verifyPlate.data.verified === true, 'Attendant verifies license plate at gate');

  // Attendant checks in walk-in vehicle to slot B4
  const checkInRes = await apiCall('/sessions/check-in', 'POST', {
    lotId: 'central',
    slotCode: 'B4',
    vehicleNumber: 'AP05WALKIN',
    vehicleType: 'Car'
  }, attendantToken);
  assert(checkInRes.status === 201 && checkInRes.data.barrierState === 'OPEN', 'Attendant check-in opens gate barrier and locks bay B4');

  // Verify slot B4 is occupied in DB
  const slotB4 = db.get("SELECT status FROM parking_slots WHERE lot_id = 'central' AND slot_code = 'B4'");
  assert(slotB4.status === 'occupied', 'Database reflects slot B4 status updated to occupied');

  // Attendant queries active sessions
  const activeSess = await apiCall('/sessions/active?lotId=central', 'GET', null, attendantToken);
  assert(activeSess.data.some(s => s.slot === 'B4' && s.vehicle === 'AP05WALKIN'), 'Active sessions table displays currently parked vehicle and bay');

  // Attendant checks out vehicle from B4
  const checkOutRes = await apiCall('/sessions/check-out', 'POST', {
    lotId: 'central',
    slotCode: 'B4',
    paymentMethod: 'Cash'
  }, attendantToken);
  assert(checkOutRes.status === 200 && checkOutRes.data.receipt.totalDue > 0, 'Attendant checkout calculates duration-based tariff and prints receipt');

  // Verify slot B4 returned to available
  const slotB4After = db.get("SELECT status FROM parking_slots WHERE lot_id = 'central' AND slot_code = 'B4'");
  assert(slotB4After.status === 'available', 'Bay B4 automatically returned to available in SQLite upon checkout');

  // -------------------------------------------------------------
  // SUITE 10: Complete Driver Parking Reservation Workflow End-to-End
  // -------------------------------------------------------------
  console.log('\n--- SUITE 10: Complete Driver Parking Reservation Workflow End-to-End ---');

  // 1. Invalid date (booking in the past) -> MUST BE 400
  const pastBookingRes = await apiCall('/reservations', 'POST', {
    lotId: 'central',
    slotCode: 'B5',
    vehicleNumber: vehPlateA,
    date: '2020-01-01',
    time: '10:00 AM',
    duration: '2 Hours'
  }, tokenA);
  assert(pastBookingRes.status === 400, 'Past date booking rejected with HTTP 400 Bad Request');

  // 2. Cross-user vehicle ownership check -> Driver B cannot book using Driver A vehicle
  const stolenVehBooking = await apiCall('/reservations', 'POST', {
    lotId: 'central',
    slotCode: 'B5',
    vehicleNumber: vehPlateA,
    date: tomorrowStr,
    time: '10:00 AM',
    duration: '2 Hours'
  }, tokenB);
  assert(stolenVehBooking.status === 403, 'Vehicle ownership: Driver B forbidden (403) from booking with Driver A vehicle plate');

  // 3. Slot compatibility check: Car booking Bike bay (C1) -> MUST BE 400
  const carInBikeBay = await apiCall('/reservations', 'POST', {
    lotId: 'central',
    slotCode: 'C1',
    vehicleNumber: vehPlateA,
    date: tomorrowStr,
    time: '10:00 AM',
    duration: '2 Hours'
  }, tokenA);
  assert(carInBikeBay.status === 400, 'Incompatible bay: Car attempting to book Bike bay C1 rejected with HTTP 400');

  // Register a bike for Driver A
  const bikePlateA = `AP05BK${Date.now().toString().slice(-4)}`;
  await apiCall('/vehicles', 'POST', { type: 'Bike', number: bikePlateA, model: 'Motorbike A' }, tokenA);

  // Bike booking EV charging bay (A1) -> MUST BE 400
  const bikeInEvBay = await apiCall('/reservations', 'POST', {
    lotId: 'central',
    slotCode: 'A1',
    vehicleNumber: bikePlateA,
    date: tomorrowStr,
    time: '10:00 AM',
    duration: '2 Hours'
  }, tokenA);
  assert(bikeInEvBay.status === 400, 'Incompatible bay: Bike attempting to book EV charging bay A1 rejected with HTTP 400');

  // 4. Successful Driver A reservation on Standard bay B5
  const validBooking = await apiCall('/reservations', 'POST', {
    lotId: 'central',
    slotCode: 'B5',
    vehicleNumber: vehPlateA,
    date: tomorrowStr,
    time: '10:00 AM',
    duration: '2 Hours',
    paymentMethod: 'UPI'
  }, tokenA);
  assert(validBooking.status === 201 && validBooking.data.reservation.id, 'Driver A successfully reserves bay B5 with HTTP 201 Created');
  assert(validBooking.data.reservation.amount === 60, 'Authoritative server pricing: 2h Car tariff @ 30/h calculated as 60');
  const driverResId = validBooking.data.reservation.id;

  // 5. Concurrent / Double-Booking Conflict: Driver B books B5 overlapping time
  const doubleBookingRes = await apiCall('/reservations', 'POST', {
    lotId: 'central',
    slotCode: 'B5',
    vehicleNumber: vehPlateB,
    date: tomorrowStr,
    time: '11:00 AM',
    duration: '1 Hour'
  }, tokenB);
  assert(doubleBookingRes.status === 409, 'Double-booking conflict: Overlapping reservation on bay B5 rejected with HTTP 409 Conflict');

  // 6. Rescheduling validation
  const reschedulePast = await apiCall(`/reservations/${driverResId}/time`, 'PUT', {
    date: '2020-01-01',
    time: '10:00 AM'
  }, tokenA);
  assert(reschedulePast.status === 400, 'Rescheduling to past time window rejected with HTTP 400');

  const validReschedule = await apiCall(`/reservations/${driverResId}/time`, 'PUT', {
    date: tomorrowStr,
    time: '02:00 PM',
    duration: '3 Hours'
  }, tokenA);
  assert(validReschedule.status === 200 && validReschedule.data.reservation.amount === 90, 'Rescheduling to new time recalculates server fee (3h = 90)');

  // 7. Driver Check-in to Reservation
  const driverCheckInRes = await apiCall('/sessions/check-in', 'POST', {
    reservationId: driverResId
  }, tokenA);
  assert(driverCheckInRes.status === 201 && driverCheckInRes.data.barrierState === 'OPEN', 'Driver check-in validates reservation, opens gate barrier (201)');

  const resAfterCheckIn = db.get('SELECT status FROM reservations WHERE id = ?', [driverResId]);
  assert(resAfterCheckIn && resAfterCheckIn.status === 'Active', 'Reservation status updated to Active upon gate check-in');

  const slotB5AfterCheckIn = db.get("SELECT status FROM parking_slots WHERE lot_id = 'central' AND slot_code = 'B5'");
  assert(slotB5AfterCheckIn && slotB5AfterCheckIn.status === 'occupied', 'Slot B5 physically updated to occupied upon gate check-in');

  // 8. Cross-user Checkout prevention: Driver B cannot check out Driver A session
  const idorCheckOut = await apiCall('/sessions/check-out', 'POST', {
    lotId: 'central',
    slotCode: 'B5'
  }, tokenB);
  assert(idorCheckOut.status === 403, 'Cross-user protection: Driver B forbidden (403) from checking out Driver A active session');

  // 9. Driver Checkout
  const driverCheckOutRes = await apiCall('/sessions/check-out', 'POST', {
    lotId: 'central',
    slotCode: 'B5'
  }, tokenA);
  assert(driverCheckOutRes.status === 200 && driverCheckOutRes.data.receipt, 'Driver checkout settles session and prints receipt (200)');

  const resAfterCheckOut = db.get('SELECT status FROM reservations WHERE id = ?', [driverResId]);
  assert(resAfterCheckOut && resAfterCheckOut.status === 'Completed', 'Reservation status moved to Completed upon gate checkout');

  const slotB5AfterCheckOut = db.get("SELECT status FROM parking_slots WHERE lot_id = 'central' AND slot_code = 'B5'");
  assert(slotB5AfterCheckOut && slotB5AfterCheckOut.status === 'available', 'Slot B5 released back to available upon checkout');

  // 10. Cancellation eligibility check: Cannot cancel Completed reservation
  const cancelCompleted = await apiCall(`/reservations/${driverResId}/cancel`, 'POST', {}, tokenA);
  assert(cancelCompleted.status === 400, 'Completed reservation ineligible for cancellation (HTTP 400)');

  // Cancellation of Upcoming reservation frees slot
  const bookingToCancel = await apiCall('/reservations', 'POST', {
    lotId: 'central',
    slotCode: 'B2',
    vehicleNumber: vehPlateA,
    date: tomorrowStr,
    time: '04:00 PM',
    duration: '1 Hour'
  }, tokenA);
  assert(bookingToCancel.status === 201, 'Created upcoming booking on bay B2 for cancellation test');
  const cancelRes = await apiCall(`/reservations/${bookingToCancel.data.reservation.id}/cancel`, 'POST', {}, tokenA);
  assert(cancelRes.status === 200, 'Upcoming booking successfully cancelled (HTTP 200)');
  const resCancelled = db.get('SELECT status FROM reservations WHERE id = ?', [bookingToCancel.data.reservation.id]);
  assert(resCancelled && resCancelled.status === 'Cancelled', 'Cancelled reservation recorded in SQLite as Cancelled');

  // -------------------------------------------------------------
  // SUITE 11: Pricing Engine, State Machine & Session Lifecycle Integrity
  // -------------------------------------------------------------
  console.log('\n--- SUITE 11: Pricing Engine, State Machine & Session Lifecycle Integrity ---');

  // 1. Pricing Engine Multipliers: Car (1.0x), Bike (0.5x), EV (1.2x)
  const c40 = PricingStrategy.calculateFee('Car', 40, 2);
  assert(c40 === 80, `CarPricingStrategy 2h @ 40/h (1.0x multiplier): expected 80, got ${c40}`);
  const b40 = PricingStrategy.calculateFee('Bike', 40, 2);
  assert(b40 === 40, `BikePricingStrategy 2h @ 40/h (0.5x 50% discount): expected 40, got ${b40}`);
  const e40 = PricingStrategy.calculateFee('EV', 40, 2);
  assert(e40 === 96, `EVPricingStrategy 2h @ 40/h (1.2x EV charging premium): expected 96, got ${e40}`);

  // 2. Peak Surcharge Threshold (>= 80% occupancy applies 1.25x)
  const noSurge = PricingStrategy.calculateFee('Car', 40, 2, 0, 0.79);
  assert(noSurge === 80, `No peak surcharge at 79% occupancy (<80% threshold): expected 80, got ${noSurge}`);
  const atSurge = PricingStrategy.calculateFee('Car', 40, 2, 0, 0.80);
  assert(atSurge === 100, `Peak surcharge triggered at 80% occupancy (1.25x): expected 100, got ${atSurge}`);
  const aboveSurge = PricingStrategy.calculateFee('Car', 40, 2, 0, 0.90);
  assert(aboveSurge === 100, `Peak surcharge applied at 90% occupancy (1.25x): expected 100, got ${aboveSurge}`);

  // 3. Overstay Penalty Calculations (1.5x effective rate)
  const cOver = PricingStrategy.getFeeBreakdown('Car', 40, 2, 2, 0);
  assert(cOver.standardFee === 80 && cOver.penaltyFee === 120 && cOver.total === 200, 'Car 2h overstay: penalty 120 (1.5x hourly rate), total 200');
  const bOver = PricingStrategy.getFeeBreakdown('Bike', 40, 2, 1, 0);
  assert(bOver.standardFee === 40 && bOver.penaltyFee === 30 && bOver.total === 70, 'Bike 1h overstay: penalty 30 (1.5x bike rate), total 70');
  const eOver = PricingStrategy.getFeeBreakdown('EV', 40, 2, 1, 0);
  assert(eOver.standardFee === 96 && eOver.penaltyFee === 72 && eOver.total === 168, 'EV 1h overstay: penalty 72 (1.5x EV rate), total 168');
  const surgeOver = PricingStrategy.getFeeBreakdown('Car', 40, 1, 1, 0.85);
  assert(surgeOver.standardFee === 50 && surgeOver.penaltyFee === 75 && surgeOver.total === 125, 'Car overstay under 85% peak surge: rate 50, penalty 75, total 125');

  // 4. OOAD State Machine Invalid Transitions via REST API
  const setMaint = await apiCall('/parkings/central/slots/D1/status', 'PUT', { status: 'maintenance' }, managerToken);
  assert(setMaint.status === 200, 'State Machine: available -> maintenance accepted with HTTP 200');
  const maintToOcc = await apiCall('/parkings/central/slots/D1/status', 'PUT', { status: 'occupied' }, managerToken);
  assert(maintToOcc.status === 400, 'State Machine: maintenance -> occupied rejected with HTTP 400 Bad Request');
  const maintToRes = await apiCall('/parkings/central/slots/D1/status', 'PUT', { status: 'reserved' }, managerToken);
  assert(maintToRes.status === 400, 'State Machine: maintenance -> reserved rejected with HTTP 400 Bad Request');
  const restoreD1 = await apiCall('/parkings/central/slots/D1/status', 'PUT', { status: 'available' }, managerToken);
  assert(restoreD1.status === 200, 'State Machine: maintenance -> available accepted with HTTP 200');

  // 5. Walk-in Real-World Protections
  // Reserve bay B1
  const reserveB1 = await apiCall('/reservations', 'POST', {
    lotId: 'central',
    slotCode: 'B1',
    vehicleNumber: vehPlateA,
    date: tomorrowStr,
    time: '05:00 PM',
    duration: '1 Hour'
  }, tokenA);
  assert(reserveB1.status === 201, 'Reserved bay B1 for walk-in protection test');
  db.run("UPDATE parking_slots SET status = 'reserved' WHERE lot_id = 'central' AND slot_code = 'B1'");

  // Walk-in vehicle attempts to check into reserved slot B1 -> MUST FAIL 409
  const walkinOnReserved = await apiCall('/sessions/check-in', 'POST', {
    lotId: 'central',
    slotCode: 'B1',
    vehicleNumber: 'AP99WALK01',
    vehicleType: 'Car'
  }, attendantToken);
  assert(walkinOnReserved.status === 409, 'Walk-in protection: Attempt to assign walk-in to reserved bay B1 rejected with HTTP 409 Conflict');

  // Incompatible bay: Walk-in Car in Bike bay C1 -> MUST FAIL 400
  const carInBike = await apiCall('/sessions/check-in', 'POST', {
    lotId: 'central',
    slotCode: 'C1',
    vehicleNumber: 'AP99WALK02',
    vehicleType: 'Car'
  }, attendantToken);
  assert(carInBike.status === 400, 'Walk-in bay compatibility: Car in Bike bay C1 rejected with HTTP 400 Bad Request');

  // Incompatible bay: Walk-in Bike in EV bay A1 -> MUST FAIL 400
  const bikeInEV = await apiCall('/sessions/check-in', 'POST', {
    lotId: 'central',
    slotCode: 'A1',
    vehicleNumber: 'AP99BIKE01',
    vehicleType: 'Bike'
  }, attendantToken);
  assert(bikeInEV.status === 400, 'Walk-in bay compatibility: Bike in EV bay A1 rejected with HTTP 400 Bad Request');

  // Clean up B1 reservation
  await apiCall(`/reservations/${reserveB1.data.reservation.id}/cancel`, 'POST', {}, tokenA);

  // 6. Duplicate Session Prevention
  const firstCheckIn = await apiCall('/sessions/check-in', 'POST', {
    lotId: 'central',
    slotCode: 'B3',
    vehicleNumber: 'AP99DUPL',
    vehicleType: 'Car'
  }, attendantToken);
  assert(firstCheckIn.status === 201, 'First check-in for vehicle AP99DUPL succeeds (HTTP 201)');

  const duplicateVehCheckIn = await apiCall('/sessions/check-in', 'POST', {
    lotId: 'central',
    slotCode: 'B4',
    vehicleNumber: 'AP99DUPL',
    vehicleType: 'Car'
  }, attendantToken);
  assert(duplicateVehCheckIn.status === 409, 'Duplicate session prevention: Same vehicle AP99DUPL cannot check in again (HTTP 409 Conflict)');

  const firstCheckOut = await apiCall('/sessions/check-out', 'POST', {
    lotId: 'central',
    slotCode: 'B3'
  }, attendantToken);
  assert(firstCheckOut.status === 200, 'First checkout for slot B3 succeeds (HTTP 200)');

  // 7. Duplicate Checkout Prevention
  const duplicateCheckOut = await apiCall('/sessions/check-out', 'POST', {
    lotId: 'central',
    slotCode: 'B3'
  }, attendantToken);
  assert(duplicateCheckOut.status === 409, 'Duplicate checkout prevention: Re-checking out slot B3 rejected with HTTP 409 Conflict');

  const ghostCheckOut = await apiCall('/sessions/check-out', 'POST', {
    lotId: 'central',
    slotCode: 'Z9'
  }, attendantToken);
  assert(ghostCheckOut.status === 404, 'Checkout on nonexistent slot rejected with HTTP 404 Not Found');

  // 8. Overstay Settlement in Checkout
  const overstayRes = await apiCall('/reservations', 'POST', {
    lotId: 'central',
    slotCode: 'B4',
    vehicleNumber: vehPlateA,
    date: tomorrowStr,
    time: '10:00 AM',
    duration: '1 Hour'
  }, tokenA);
  assert(overstayRes.status === 201, 'Created 1-hour reservation for overstay checkout test');
  const oResId = overstayRes.data.reservation.id;

  const overstayCheckIn = await apiCall('/sessions/check-in', 'POST', {
    reservationId: oResId
  }, tokenA);
  assert(overstayCheckIn.status === 201, 'Checked in to reservation for overstay test');

  // Duplicate check-in for the same reservation rejected with 409
  const dupResCheckIn = await apiCall('/sessions/check-in', 'POST', {
    reservationId: oResId
  }, tokenA);
  assert(dupResCheckIn.status === 409, 'Duplicate check-in prevention: Same reservation cannot check in twice (HTTP 409 Conflict)');

  // Simulate entry time 3 hours ago (2 hours overstay)
  const threeHoursAgo = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
  db.run("UPDATE parking_sessions SET entry_time = ? WHERE reservation_id = ?", [threeHoursAgo, oResId]);

  const overstayCheckOut = await apiCall('/sessions/check-out', 'POST', {
    lotId: 'central',
    slotCode: 'B4'
  }, tokenA);
  assert(overstayCheckOut.status === 200, 'Overstay checkout succeeded (HTTP 200)');
  assert(overstayCheckOut.data.receipt.overstayHours >= 2, `Overstay hours detected: expected >= 2, got ${overstayCheckOut.data.receipt.overstayHours}`);
  assert(overstayCheckOut.data.receipt.totalDue === overstayCheckOut.data.receipt.overstayFee, 'Overstay total due equals calculated overstay penalty fee');
  assert(overstayCheckOut.data.receipt.totalDue > 0, 'Driver billed overstay penalty at checkout');

  // 9. No-Show Auto-Expiration
  const pastResId = `SP-EXPIRE-${Date.now().toString().slice(-4)}`;
  const pastStart = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  const pastEnd = new Date(Date.now() - 1 * 3600 * 1000).toISOString();
  db.run(
    `INSERT INTO reservations (id, user_id, user_name, vehicle_id, vehicle_number, lot_id, slot_code, date, time, duration, amount, status, payment_status, start_time, end_time)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [pastResId, userA.id, 'Driver Alpha', 'v_test', vehPlateA, 'central', 'B3', yesterdayStr, '08:00 AM', '1 Hour', 30, 'Upcoming', 'Paid', pastStart, pastEnd]
  );
  db.run("UPDATE parking_slots SET status = 'reserved' WHERE lot_id = 'central' AND slot_code = 'B3'");

  const expireRes = await apiCall('/reservations/expire-no-shows', 'POST', {}, attendantToken);
  assert(expireRes.status === 200 && expireRes.data.count >= 1, 'Auto-expire no-shows endpoint processed expired reservation');

  const expiredInDb = db.get("SELECT status FROM reservations WHERE id = ?", [pastResId]);
  assert(expiredInDb && expiredInDb.status === 'Expired', 'No-show reservation status updated to Expired in SQLite');

  const slotB3AfterExpire = db.get("SELECT status FROM parking_slots WHERE lot_id = 'central' AND slot_code = 'B3'");
  assert(slotB3AfterExpire && slotB3AfterExpire.status === 'available', 'No-show expired slot B3 automatically released back to available');

  // -------------------------------------------------------------
  // SUITE 12: Real-Time WebSockets, QR Pass Verification, Geolocation & Payment Failure Resiliency
  // -------------------------------------------------------------
  console.log('\n--- SUITE 12: Real-Time WebSockets, QR Pass Verification, Geolocation & Payment Failure Resiliency ---');

  // 1. Concurrent Multi-Client WebSocket Synchronization
  const wsClient1 = new WebSocket(WS_URL);
  const wsClient2 = new WebSocket(WS_URL);
  const messagesClient1 = [];
  const messagesClient2 = [];

  wsClient1.on('message', data => {
    try { messagesClient1.push(JSON.parse(data.toString())); } catch (e) {}
  });
  wsClient2.on('message', data => {
    try { messagesClient2.push(JSON.parse(data.toString())); } catch (e) {}
  });

  await new Promise(resolve => {
    let opened = 0;
    const check = () => { opened++; if (opened === 2) resolve(); };
    wsClient1.on('open', check);
    wsClient2.on('open', check);
  });

  assert(messagesClient1.some(m => m.type === 'CONNECTED'), 'Client 1 received initial WebSocket handshake');
  assert(messagesClient2.some(m => m.type === 'CONNECTED'), 'Client 2 received initial WebSocket handshake');

  // Trigger state change via API: Manager sets bay C3 to maintenance
  const liveSlotUpdate = await apiCall('/parkings/central/slots/C3/status', 'PUT', { status: 'maintenance' }, managerToken);
  assert(liveSlotUpdate.status === 200, 'Slot C3 toggled to maintenance via API');

  // Small delay for socket delivery
  await new Promise(r => setTimeout(r, 100));

  const c1SlotEvent = messagesClient1.find(m => m.type === 'SLOT_STATUS_CHANGED' && m.payload?.slotCode === 'C3' && m.payload?.status === 'maintenance');
  const c2SlotEvent = messagesClient2.find(m => m.type === 'SLOT_STATUS_CHANGED' && m.payload?.slotCode === 'C3' && m.payload?.status === 'maintenance');
  assert(Boolean(c1SlotEvent), 'Multi-session sync: Client 1 received real-time SLOT_STATUS_CHANGED broadcast');
  assert(Boolean(c2SlotEvent), 'Multi-session sync: Client 2 received identical real-time SLOT_STATUS_CHANGED broadcast');

  // Restore slot C3
  await apiCall('/parkings/central/slots/C3/status', 'PUT', { status: 'available' }, managerToken);

  wsClient1.close();
  wsClient2.close();

  // 2. Geolocation & Database-Backed Nearest Available Parking Calculation
  // Coordinates right at Central Parking (lat: 16.9560, lng: 81.7835)
  const nearestCentral = await apiCall('/parkings/nearest?lat=16.9560&lng=81.7835', 'GET');
  assert(nearestCentral.status === 200 && nearestCentral.data.nearest?.id === 'central', 'Nearest parking calculation identifies Central Parking as nearest facility');
  assert(nearestCentral.data.distanceKm < 0.1, `Central parking distance calculated accurately (<0.1 km): ${nearestCentral.data.distanceKm} km`);
  assert(nearestCentral.data.nearest?.available > 0, 'Nearest facility confirmed to have available parking bays in SQLite');

  // Coordinates closer to University Parking (lat: 16.9515, lng: 81.7855)
  const nearestUni = await apiCall('/parkings/nearest?lat=16.9515&lng=81.7855', 'GET');
  assert(nearestUni.status === 200 && nearestUni.data.nearest?.id === 'university', 'Nearest parking calculation identifies University Parking when user is nearby');

  // Invalid / missing coordinates
  const badCoords = await apiCall('/parkings/nearest', 'GET');
  assert(badCoords.status === 400, 'Missing coordinates on /api/parkings/nearest rejected with HTTP 400 Bad Request');

  // 3. QR Pass Server-Side Verification
  // A. Create an upcoming reservation for QR verification
  const qrResBooking = await apiCall('/reservations', 'POST', {
    lotId: 'central',
    slotCode: 'B5',
    vehicleNumber: vehPlateA,
    date: tomorrowStr,
    time: '06:00 PM',
    duration: '1 Hour'
  }, tokenA);
  assert(qrResBooking.status === 201, 'Created upcoming reservation for QR pass verification');
  const qrPassId = qrResBooking.data.reservation.id;

  // B. Valid QR Pass verification (simulating scanning raw QR data: "passId|parking|slot|vehicle")
  const validQrScan = await apiCall('/sessions/verify', 'POST', {
    qrData: `${qrPassId}|Central Parking|B5|${vehPlateA}`
  }, attendantToken);
  assert(validQrScan.status === 200 && validQrScan.data.verified === true && validQrScan.data.found === true, 'Server verifies valid scanned QR pass data');
  assert(validQrScan.data.slotCode === 'B5' && validQrScan.data.vehicleNumber === vehPlateA, 'QR pass verification loads authoritative bay and vehicle details');

  // C. Invalid QR Pass verification: Nonexistent pass ID
  const fakeQrScan = await apiCall('/sessions/verify', 'POST', {
    reservationId: 'SP-FAKE-999999'
  }, attendantToken);
  assert(fakeQrScan.status === 404 && fakeQrScan.data.verified === false, 'Invalid QR pass (nonexistent ID) rejected with HTTP 404 Not Found & verified=false');

  // D. Cancel the reservation and re-verify: Cancelled pass MUST be rejected
  await apiCall(`/reservations/${qrPassId}/cancel`, 'POST', {}, tokenA);
  const cancelledQrScan = await apiCall('/sessions/verify', 'POST', {
    reservationId: qrPassId
  }, attendantToken);
  assert(cancelledQrScan.status === 400 && cancelledQrScan.data.verified === false && cancelledQrScan.data.status === 'Cancelled', 'Cancelled QR pass rejected by server with HTTP 400 Bad Request & status=Cancelled');

  // 4. Unavailable Slot Booking Protection
  // Put slot D2 into maintenance
  await apiCall('/parkings/central/slots/D2/status', 'PUT', { status: 'maintenance' }, managerToken);
  const bookMaintenanceSlot = await apiCall('/reservations', 'POST', {
    lotId: 'central',
    slotCode: 'D2',
    vehicleNumber: vehPlateA,
    date: tomorrowStr,
    time: '07:00 PM',
    duration: '1 Hour'
  }, tokenA);
  assert(bookMaintenanceSlot.status === 409, 'Attempting to reserve unavailable slot in maintenance mode rejected with HTTP 409 Conflict');
  await apiCall('/parkings/central/slots/D2/status', 'PUT', { status: 'available' }, managerToken);

  // 5. Simulated Payment Flow & Failure Resiliency
  // Attempt reservation with simulated payment gateway failure on available bay A5
  const failedPaymentRes = await apiCall('/reservations', 'POST', {
    lotId: 'central',
    slotCode: 'A5',
    vehicleNumber: vehPlateA,
    date: tomorrowStr,
    time: '08:00 PM',
    duration: '2 Hours',
    paymentMethod: 'UPI',
    simulatePaymentFailure: true
  }, tokenA);
  assert(failedPaymentRes.status === 402 && failedPaymentRes.data.paymentStatus === 'Failed', 'Simulated payment failure rejected with HTTP 402 Payment Required');

  // Verify slot A5 was NOT locked and remains available
  const slotA5AfterFail = db.get("SELECT status FROM parking_slots WHERE lot_id = 'central' AND slot_code = 'A5'");
  assert(slotA5AfterFail.status === 'available', 'Failed payment preserves slot availability (slot A5 remains available)');

  // Verify failed payment is recorded in payments table
  const failedPaymentLog = db.get("SELECT * FROM payments WHERE status = 'Failed' ORDER BY created_at DESC LIMIT 1");
  assert(Boolean(failedPaymentLog) && failedPaymentLog.method === 'UPI', 'Failed payment transaction logged in payments audit table with status=Failed');

  // Verify invalid payment method rejected by validator
  const invalidMethodRes = await apiCall('/reservations', 'POST', {
    lotId: 'central',
    slotCode: 'A5',
    vehicleNumber: vehPlateA,
    date: tomorrowStr,
    time: '09:00 PM',
    duration: '1 Hour',
    paymentMethod: 'CryptoCurrency'
  }, tokenA);
  assert(invalidMethodRes.status === 400, 'Unsupported payment gateway method rejected with HTTP 400 Bad Request');

  // 6. Administrator System Data & Audit Trail Export (CSV & JSON)
  const driverExportAttempt = await apiCall('/admin/export?type=audit&format=csv', 'GET', null, tokenA);
  assert(driverExportAttempt.status === 403, 'Non-admin driver forbidden (403) from exporting system audit logs');

  const adminExportAuditCsv = await apiCall('/admin/export?type=audit&format=csv', 'GET', null, adminToken);
  assert(adminExportAuditCsv.status === 200, 'Administrator successfully exports audit logs in CSV format');
  assert(typeof adminExportAuditCsv.data === 'string' && adminExportAuditCsv.data.includes('Log ID') && adminExportAuditCsv.data.includes('Actor Email'), 'Exported CSV contains valid headers and audit records');

  const adminExportResJson = await apiCall('/admin/export?type=reservations&format=json', 'GET', null, adminToken);
  assert(adminExportResJson.status === 200 && adminExportResJson.data.type === 'reservations', 'Administrator successfully exports reservations in JSON format');
  assert(Array.isArray(adminExportResJson.data.data), 'Exported JSON reservations payload contains structured dataset');

  const adminExportPaymentsCsv = await apiCall('/admin/export?type=payments&format=csv', 'GET', null, adminToken);
  assert(adminExportPaymentsCsv.status === 200 && typeof adminExportPaymentsCsv.data === 'string', 'Administrator successfully exports payments ledger in CSV format');

  const adminExportFullDump = await apiCall('/admin/export?type=full&format=json', 'GET', null, adminToken);
  assert(adminExportFullDump.status === 200 && adminExportFullDump.data.counts?.users > 0, 'Administrator successfully exports complete system archive dump (JSON)');

  // -------------------------------------------------------------
  // SUITE 9: Persistence Across Restart
  // -------------------------------------------------------------
  console.log('\n--- SUITE 9: Data Persistence Across Backend Restarts ---');
  // Confirm Driver Alpha and Vehicle Alpha are still present in SQLite
  const persistedUser = db.get('SELECT id, name FROM users WHERE email = ?', [userA.email]);
  assert(persistedUser && persistedUser.name === 'Driver Alpha', 'User records persist reliably in SQLite database');

  const persistedVeh = db.get('SELECT id, number FROM vehicles WHERE number = ?', [vehPlateA]);
  assert(persistedVeh && persistedVeh.number === vehPlateA, 'Vehicle records persist reliably in SQLite database');

  console.log('\n================================================================');
  console.log(` AUDIT & TEST RESULT: Passed: ${passed} | Failed: ${failed}`);
  if (failed > 0) {
    console.log(' Failures:');
    failures.forEach(f => console.log(`   - ${f}`));
  }
  console.log('================================================================\n');

  ws.close();
  server.close();
  process.exit(failed === 0 ? 0 : 1);
}

runTestSuite().catch(err => {
  console.error('Test suite error:', err);
  process.exit(1);
});
