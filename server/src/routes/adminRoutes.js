const express = require('express');
const router = express.Router();
const adminController = require('../controllers/adminController');
const { authenticate, requireRole } = require('../middleware/auth');
const { validateUserRoleUpdate } = require('../middleware/validator');

// Operational telemetry permitted to operational roles (Attendant, Manager, Admin); Drivers are strictly forbidden
router.get('/metrics', authenticate, requireRole(['attendant', 'manager', 'admin']), adminController.getSystemMetrics);

// System governance strictly restricted to Administrator only
router.get('/users', authenticate, requireRole(['admin']), adminController.getUsers);
router.put('/users/:id/role', authenticate, requireRole(['admin']), validateUserRoleUpdate, adminController.updateUserRole);
router.get('/audit-logs', authenticate, requireRole(['admin']), adminController.getAuditLogs);
router.get('/export', authenticate, requireRole(['admin']), adminController.exportSystemData);

module.exports = router;
