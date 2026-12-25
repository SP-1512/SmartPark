const http = require('http');
const path = require('path');
const express = require('express');
const cors = require('cors');

const { PORT } = require('./config');
const { initializeDatabase } = require('./database/seed');
const { initWebSocketServer } = require('./websocket/socketServer');
const { autoExpireNoShows } = require('./controllers/reservationController');
const apiRouter = require('./routes/api');

async function startServer() {
  // 1. Initialize and verify database
  await initializeDatabase();

  // 2. Setup Express
  const app = express();
  app.use(cors());
  app.use(express.json());

  // 3. API Routes
  app.use('/api', apiRouter);

  // 4. Serve static frontend assets from parent root directory
  const publicDir = path.join(__dirname, '..', '..');
  app.use(express.static(publicDir));

  // 5. Fallback for SPA routing in Express 5
  app.use((req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
      return next();
    }
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  // 6. Create HTTP Server
  const server = http.createServer(app);

  // 7. Attach WebSocket Server
  const wss = initWebSocketServer(server);

  // 8. Background engine: Auto-expire no-show reservations every 30 seconds
  setInterval(() => {
    autoExpireNoShows();
  }, 30000);

  server.listen(PORT, () => {
    console.log(`=======================================================`);
    console.log(` SmartPark Full-Scale Server Running!`);
    console.log(` Web Application: http://localhost:${PORT}`);
    console.log(` REST API Base:   http://localhost:${PORT}/api`);
    console.log(` WebSocket:       ws://localhost:${PORT}/ws`);
    console.log(`=======================================================`);
  });

  return { server, app, wss };
}

if (require.main === module) {
  startServer().catch(err => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

module.exports = { startServer };
