/**
 * Input validation and sanitization middleware for SmartPark API.
 * Ensures all request bodies, query params, path params, and role values are valid.
 */

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VEHICLE_PLATE_REGEX = /^[A-Za-z0-9\s-]{3,20}$/;
const VALID_ROLES = ['driver', 'attendant', 'manager', 'admin'];
const VALID_VEHICLE_TYPES = ['Car', 'Bike', 'EV'];
const VALID_SLOT_STATUSES = ['available', 'reserved', 'occupied', 'maintenance'];
const VALID_PAYMENT_METHODS = ['UPI', 'Card', 'Cash'];

function sendError(res, message, status = 400) {
  return res.status(status).json({ error: message });
}

function validateRegister(req, res, next) {
  const { name, email, password, role, phone } = req.body || {};

  if (!name || typeof name !== 'string' || name.trim().length < 2) {
    return sendError(res, 'Name must be a valid string of at least 2 characters');
  }

  if (!email || typeof email !== 'string' || !EMAIL_REGEX.test(email.trim())) {
    return sendError(res, 'A valid email address is required');
  }

  if (!password || typeof password !== 'string' || password.length < 6) {
    return sendError(res, 'Password must be at least 6 characters long');
  }

  if (role && !VALID_ROLES.includes(role)) {
    return sendError(res, `Invalid role. Allowed roles: ${VALID_ROLES.join(', ')}`);
  }

  req.body.name = name.trim();
  req.body.email = email.trim().toLowerCase();
  req.body.role = role || 'driver';
  req.body.phone = phone ? String(phone).trim() : '';
  next();
}

function validateLogin(req, res, next) {
  const { email, password } = req.body || {};

  if (!email || typeof email !== 'string' || !EMAIL_REGEX.test(email.trim())) {
    return sendError(res, 'A valid email address is required');
  }

  if (!password || typeof password !== 'string') {
    return sendError(res, 'Password is required');
  }

  req.body.email = email.trim().toLowerCase();
  next();
}

function validateProfileUpdate(req, res, next) {
  const { name, phone } = req.body || {};

  if (name !== undefined) {
    if (typeof name !== 'string' || name.trim().length < 2) {
      return sendError(res, 'Name must be a string of at least 2 characters');
    }
    req.body.name = name.trim();
  }

  if (phone !== undefined) {
    req.body.phone = String(phone).trim();
  }

  next();
}

function validateSlotStatus(req, res, next) {
  const { status } = req.body || {};
  const { slotCode } = req.params;

  if (!slotCode || typeof slotCode !== 'string') {
    return sendError(res, 'Slot code parameter is required');
  }

  if (!status || !VALID_SLOT_STATUSES.includes(status)) {
    return sendError(res, `Invalid status. Allowed statuses: ${VALID_SLOT_STATUSES.join(', ')}`);
  }

  next();
}

function validateCreateLot(req, res, next) {
  const { name, address, latitude, longitude, total_slots, hourly_rate } = req.body || {};

  if (!name || typeof name !== 'string' || name.trim().length < 2) {
    return sendError(res, 'Facility name must be at least 2 characters');
  }

  if (!address || typeof address !== 'string' || address.trim().length < 2) {
    return sendError(res, 'Facility address is required');
  }

  if (hourly_rate !== undefined && (isNaN(hourly_rate) || Number(hourly_rate) < 0)) {
    return sendError(res, 'Hourly rate must be a non-negative number');
  }

  if (total_slots !== undefined && (isNaN(total_slots) || Number(total_slots) <= 0 || Number(total_slots) > 500)) {
    return sendError(res, 'Total slots must be a positive integer between 1 and 500');
  }

  if (latitude !== undefined && (isNaN(latitude) || Number(latitude) < -90 || Number(latitude) > 90)) {
    return sendError(res, 'Latitude must be between -90 and 90');
  }

  if (longitude !== undefined && (isNaN(longitude) || Number(longitude) < -180 || Number(longitude) > 180)) {
    return sendError(res, 'Longitude must be between -180 and 180');
  }

  next();
}

function validateCreateReservation(req, res, next) {
  const { lotId, slotCode, vehicleNumber, paymentMethod, duration } = req.body || {};

  if (!lotId || typeof lotId !== 'string') {
    return sendError(res, 'Parking lot ID is required');
  }

  if (!slotCode || typeof slotCode !== 'string') {
    return sendError(res, 'Slot code is required');
  }

  if (vehicleNumber && !VEHICLE_PLATE_REGEX.test(vehicleNumber.trim())) {
    return sendError(res, 'Invalid vehicle plate number format');
  }

  if (paymentMethod && !VALID_PAYMENT_METHODS.includes(paymentMethod)) {
    return sendError(res, `Invalid payment method. Allowed: ${VALID_PAYMENT_METHODS.join(', ')}`);
  }

  next();
}

function validateUpdateReservationTime(req, res, next) {
  const { date, time, duration } = req.body || {};

  if (!date && !time && !duration) {
    return sendError(res, 'At least one of date, time, or duration must be provided to reschedule');
  }

  next();
}

function validateVehicle(req, res, next) {
  const { type, number } = req.body || {};

  if (!number || typeof number !== 'string' || !VEHICLE_PLATE_REGEX.test(number.trim())) {
    return sendError(res, 'A valid license plate number is required (alphanumeric, 3-20 chars)');
  }

  if (type && !VALID_VEHICLE_TYPES.includes(type)) {
    return sendError(res, `Invalid vehicle type. Allowed types: ${VALID_VEHICLE_TYPES.join(', ')}`);
  }

  req.body.number = number.trim().toUpperCase();
  req.body.type = type || 'Car';
  next();
}

function validateSessionVerify(req, res, next) {
  const { vehicleNumber, reservationId, qrData } = req.body || {};

  if (!vehicleNumber && !reservationId && !qrData) {
    return sendError(res, 'Either a vehicle plate number, reservation ID, or QR code data is required for verification');
  }

  next();
}

function validateCheckIn(req, res, next) {
  const { vehicleNumber, vehicleType, reservationId } = req.body || {};

  if (!vehicleNumber && !reservationId) {
    return sendError(res, 'Either a vehicle license plate or reservation ID is required for check-in');
  }

  if (vehicleNumber && (typeof vehicleNumber !== 'string' || !VEHICLE_PLATE_REGEX.test(vehicleNumber.trim()))) {
    return sendError(res, 'A valid vehicle license plate is required');
  }

  if (vehicleType && !VALID_VEHICLE_TYPES.includes(vehicleType)) {
    return sendError(res, `Invalid vehicle type. Allowed types: ${VALID_VEHICLE_TYPES.join(', ')}`);
  }

  if (vehicleNumber) {
    req.body.vehicleNumber = vehicleNumber.trim().toUpperCase();
  }
  next();
}

function validateCheckOut(req, res, next) {
  const { slotCode, paymentMethod } = req.body || {};

  if (!slotCode || typeof slotCode !== 'string') {
    return sendError(res, 'Slot code is required for check-out');
  }

  if (paymentMethod && !VALID_PAYMENT_METHODS.includes(paymentMethod)) {
    return sendError(res, `Invalid payment method. Allowed: ${VALID_PAYMENT_METHODS.join(', ')}`);
  }

  next();
}

function validateUserRoleUpdate(req, res, next) {
  const { role } = req.body || {};
  const { id } = req.params;

  if (!id || isNaN(id)) {
    return sendError(res, 'A valid numeric user ID path parameter is required');
  }

  if (!role || !VALID_ROLES.includes(role)) {
    return sendError(res, `Invalid role. Allowed roles: ${VALID_ROLES.join(', ')}`);
  }

  next();
}

module.exports = {
  validateRegister,
  validateLogin,
  validateProfileUpdate,
  validateSlotStatus,
  validateCreateLot,
  validateCreateReservation,
  validateUpdateReservationTime,
  validateVehicle,
  validateSessionVerify,
  validateCheckIn,
  validateCheckOut,
  validateUserRoleUpdate
};
