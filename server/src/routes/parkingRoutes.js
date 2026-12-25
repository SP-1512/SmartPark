const express = require('express');
const router = express.Router();
const parkingController = require('../controllers/parkingController');
const slotController = require('../controllers/slotController');
const { authenticate, requireRole } = require('../middleware/auth');
const { validateCreateLot, validateSlotStatus } = require('../middleware/validator');

router.get('/', parkingController.getAllParkings);
router.get('/nearest', parkingController.getNearestParking);
router.get('/:lotId/slots', parkingController.getParkingSlots);
router.post('/', authenticate, requireRole(['manager', 'admin']), validateCreateLot, parkingController.createParkingLot);
router.put('/:lotId/slots/:slotCode/status', authenticate, requireRole(['attendant', 'manager', 'admin']), validateSlotStatus, slotController.updateSlotStatus);

module.exports = router;
