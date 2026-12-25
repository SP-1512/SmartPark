const { WebSocketServer, WebSocket } = require('ws');

let wss = null;

function initWebSocketServer(server) {
  wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });

    console.log(`[WebSocket] New client connected. Total clients: ${wss.clients.size}`);

    // Send immediate welcome & initial sync message
    ws.send(JSON.stringify({
      type: 'CONNECTED',
      message: 'Connected to SmartPark Real-Time Live Sync',
      timestamp: new Date().toISOString()
    }));

    ws.on('message', (message) => {
      try {
        const data = JSON.parse(message);
        if (data.type === 'PING') {
          ws.send(JSON.stringify({ type: 'PONG' }));
        }
      } catch (err) {
        console.error('[WebSocket] Invalid client message:', err);
      }
    });

    ws.on('close', () => {
      console.log(`[WebSocket] Client disconnected. Total clients: ${wss.clients.size}`);
    });

    ws.on('error', (err) => {
      console.error('[WebSocket] Client error:', err.message);
    });
  });

  // Keep-alive heartbeat every 30 seconds
  const interval = setInterval(() => {
    if (!wss) return;
    wss.clients.forEach((ws) => {
      if (ws.isAlive === false) return ws.terminate();
      ws.isAlive = false;
      ws.ping();
    });
  }, 30000);

  wss.on('close', () => {
    clearInterval(interval);
  });

  return wss;
}

/**
 * Broadcast an event to all connected clients
 * @param {string} type Event type
 * @param {object} payload Event payload
 */
function broadcast(type, payload = {}) {
  if (!wss) return;
  const message = JSON.stringify({
    type,
    payload,
    timestamp: new Date().toISOString()
  });

  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  });
}

module.exports = {
  initWebSocketServer,
  broadcast
};
