const express = require('express');
const router = express.Router();
const sessionController = require('../controllers/sessionController');
const { authenticate, requireRole } = require('../middleware/auth');
const { validateSessionVerify, validateCheckIn, validateCheckOut } = require('../middleware/validator');

const OPERATIONAL_ROLES = ['attendant', 'manager', 'admin'];
const ALL_ROLES = ['driver', 'attendant', 'manager', 'admin'];

router.post('/verify', authenticate, requireRole(OPERATIONAL_ROLES), validateSessionVerify, sessionController.verifyVehicle);
router.post('/check-in', authenticate, requireRole(ALL_ROLES), validateCheckIn, sessionController.checkIn);
router.post('/check-out', authenticate, requireRole(ALL_ROLES), validateCheckOut, sessionController.checkOut);
router.get('/active', authenticate, requireRole(OPERATIONAL_ROLES), sessionController.getActiveSessions);

module.exports = router;
