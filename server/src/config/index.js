const path = require('path');
const fs = require('fs');

// Attempt to load .env file if available (supported natively in Node 20.6+)
const projectRootEnvPath = path.join(__dirname, '..', '..', '..', '.env');
const serverRootEnvPath = path.join(__dirname, '..', '..', '.env');
const serverSrcEnvPath = path.join(__dirname, '..', '.env');

try {
  if (typeof process.loadEnvFile === 'function') {
    for (const envPath of [projectRootEnvPath, serverRootEnvPath, serverSrcEnvPath]) {
      if (fs.existsSync(envPath)) {
        process.loadEnvFile(envPath);
        break;
      }
    }
  }
} catch (err) {
  // If .env parsing fails or not present, rely on process.env
}

module.exports = {
  PORT: parseInt(process.env.PORT, 10) || 5000,
  JWT_SECRET: process.env.JWT_SECRET || 'dev_secret_key_change_in_production_2026',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  DB_PATH: process.env.DB_PATH || path.join(__dirname, '..', '..', 'smartpark.sqlite'),
  TICKET_GRACE_PERIOD_MINUTES: parseInt(process.env.TICKET_GRACE_PERIOD_MINUTES, 10) || 30
};
