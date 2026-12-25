const express = require('express');
const router = express.Router();

const authRoutes = require('./authRoutes');
const parkingRoutes = require('./parkingRoutes');
const reservationRoutes = require('./reservationRoutes');
const sessionRoutes = require('./sessionRoutes');
const vehicleRoutes = require('./vehicleRoutes');
const paymentRoutes = require('./paymentRoutes');
const adminRoutes = require('./adminRoutes');

router.use('/auth', authRoutes);
router.use('/parkings', parkingRoutes);
router.use('/reservations', reservationRoutes);
router.use('/sessions', sessionRoutes);
router.use('/vehicles', vehicleRoutes);
router.use('/payments', paymentRoutes);
router.use('/admin', adminRoutes);

router.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    system: 'SmartPark Intelligent Parking System',
    timestamp: new Date().toISOString()
  });
});

module.exports = router;
