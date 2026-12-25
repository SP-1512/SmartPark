const express = require('express');
const router = express.Router();
const vehicleController = require('../controllers/vehicleController');
const { authenticate } = require('../middleware/auth');
const { validateVehicle } = require('../middleware/validator');

router.get('/', authenticate, vehicleController.getVehicles);
router.post('/', authenticate, validateVehicle, vehicleController.addVehicle);
router.put('/:id/default', authenticate, vehicleController.setDefaultVehicle);
router.delete('/:id', authenticate, vehicleController.deleteVehicle);

module.exports = router;
