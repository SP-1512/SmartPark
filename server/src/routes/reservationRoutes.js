const express = require('express');
const router = express.Router();
const reservationController = require('../controllers/reservationController');
const { authenticate, requireRole } = require('../middleware/auth');
const { validateCreateReservation, validateUpdateReservationTime } = require('../middleware/validator');

router.post('/', authenticate, validateCreateReservation, reservationController.createReservation);
router.get('/', authenticate, reservationController.getReservations);
router.put('/:id/time', authenticate, validateUpdateReservationTime, reservationController.updateReservationTime);
router.post('/:id/cancel', authenticate, reservationController.cancelReservation);
router.post('/expire-no-shows', authenticate, requireRole(['attendant', 'manager', 'admin']), reservationController.handleExpireNoShows);

module.exports = router;
