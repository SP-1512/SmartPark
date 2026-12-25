# SmartPark Intelligent Parking Management System

An end-to-end **Intelligent Parking Management System** built as a V Semester **Object-Oriented Analysis & Design (OOAD)** project. SmartPark combines **Node.js + Express 5**, native **SQLite3 (`node:sqlite` in WAL mode)** with foreign keys and atomic transactions, **real-time WebSocket synchronization**, **JWT + bcrypt Role-Based Access Control (RBAC)**, and interactive **OpenFreeMap / MapLibre GL JS** facility discovery across four operational roles: **Driver**, **Parking Attendant**, **Facility Manager**, and **Administrator**.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | Vanilla JavaScript (SPA), HTML5, CSS3 (Light & Dark themes), Lucide Icons, QRCode.js, MapLibre GL JS + OpenFreeMap |
| **Backend** | Node.js (`>=22.5.0`), Express 5 REST API, WebSocket (`ws` at `/ws`) |
| **Database** | SQLite3 (`node:sqlite` `DatabaseSync`), `PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`, ACID transactions |
| **Security & Auth** | JSON Web Tokens (`jsonwebtoken`), `bcryptjs` password hashing, server-side RBAC middleware, input validation |
| **OOAD Patterns** | Strategy Pattern (`PricingStrategy.js`), State Pattern (`SlotStateMachine.js`), MVC / Route-Controller separation |

---

## Architecture Overview

```text
+-------------------------------------------------------------------+
|                        Web Browser Clients                        |
|           (Driver  |  Attendant  |  Manager  |  Admin)            |
+---------------------------------+---------------------------------+
                                  |
                      HTTP REST   |   WebSocket (/ws)
                                  v
+-------------------------------------------------------------------+
|                   Node.js 22+ & Express 5 Server                  |
|                                                                   |
|  +--------------------+  +-------------------+  +--------------+  |
|  |   REST API Routes  |  | WebSocket Server  |  | Static Files |  |
|  |     (/api/*)       |  |       (/ws)       |  | (SPA Root)   |  |
|  +---------+----------+  +---------+---------+  +--------------+  |
|            |                       |                              |
|            v                       v                              |
|  +-------------------------------------------------------------+  |
|  |          Auth & Validation Middleware + Controllers         |  |
|  |   * Strategy Pattern: VehiclePricingStrategy / Context      |  |
|  |   * State Pattern:    SlotStateMachine Lifecycle            |  |
|  +------------------------------+------------------------------+  |
|                                 |                                 |
|                                 v                                 |
|  +-------------------------------------------------------------+  |
|  |        SQLite Database Engine (node:sqlite WAL Mode)        |  |
|  |  users | vehicles | parking_lots | parking_slots            |  |
|  |  reservations | parking_sessions | payments | audit_logs    |  |
|  +-------------------------------------------------------------+  |
+-------------------------------------------------------------------+
```

---

## Key Features

1. **Real-Time Multi-Session Sync (`ws://localhost:5000/ws`)**:
   - Broadcasts `SLOT_STATUS_CHANGED`, `RESERVATION_CREATED`, and `SESSION_UPDATED` events across all connected clients with automatic reconnect and live status indicators.
2. **OOAD Strategy Pattern Dynamic Pricing (`server/src/models/PricingStrategy.js`)**:
   - **Car (`1.0x`)**, **Bike / Two-Wheeler (`0.5x` — 50% discount)**, and **EV (`1.2x` — EV charging premium)** tariff strategies.
   - **Peak Occupancy Surcharge (`1.25x`)**: Applied automatically when facility occupancy reaches or exceeds `80%`.
   - **Overstay Penalty (`1.5x`)**: Authoritative server-side checkout fee calculation for hours past reservation end time.
3. **OOAD State Pattern Slot Lifecycle (`server/src/models/SlotStateMachine.js`)**:
   - Strictly enforces valid bay transitions (`Available -> Reserved -> Occupied -> Available`, plus administrative `Maintenance` isolation) on the backend.
4. **Concurrency-Safe Reservations & Overstay Scheduler**:
   - Atomic SQLite transactions check full date/time-window overlaps, vehicle ownership, and bay category compatibility (`standard`, `ev`, `bike`, `handicap`) before reserving a bay.
   - Includes a background scheduler (every 30 seconds) that auto-expires no-show reservations past the grace period and releases bays.
5. **Geolocation & Interactive Map (`OpenFreeMap` + `MapLibre GL JS`)**:
   - Detects user GPS coordinates and computes driving distance using the Haversine formula (`GET /api/parkings/nearest`), with an offline fallback view when map tiles are unavailable.
6. **Digital QR Passes, Bay Filters & Simulated Boom Barrier Gate**:
   - Generates QR pass tickets verified server-side at the Attendant gate terminal (`POST /api/sessions/verify`).
   - Interactive slot filters for **All**, **Standard**, **EV Charging**, **Two-Wheeler**, and **Accessible** bays.
   - Visual software-simulated boom barrier animation in the Attendant Terminal (explicitly labeled as a software simulation with no physical IoT hardware connected).
7. **Simulated Payment Flow, Printable Receipts & Admin Data Exports**:
   - Simulated UPI / Card / Cash payment recording with atomic rollback on payment failure (`HTTP 402`).
   - Printable (`window.print()`) and downloadable (`.txt`) receipts grounded strictly in real database records.
   - Administrator exports in **CSV** and **JSON** for audit logs, reservations, payments, sessions, or full system archives.

---

## Project Structure

```text
SmartPark-Prototype-Fixed/
├── index.html                          # SPA shell & CDN imports (MapLibre, Lucide, QRCode)
├── app.js                              # Frontend SPA, WebSocket client, map, & role views
├── styles.css                          # Light/dark theme, responsive grid, print & barrier CSS
├── package.json                        # Scripts & dependencies (express, ws, bcryptjs, jwt)
├── .env.example                        # Safe environment variable template
├── start.bat                           # Windows one-click server + browser launcher
├── stop.bat                            # Windows port 5000 stop utility
├── LICENSE                             # ISC License
├── README.md                           # Project documentation
└── server/
    ├── test-suite.js                   # 151 automated tests across 12 verification suites
    └── src/
        ├── server.js                   # Express app, static hosting, WebSocket attach, scheduler
        ├── config/
        │   └── index.js                # Environment variable loader (.env) & runtime defaults
        ├── database/
        │   ├── db.js                   # Native node:sqlite wrapper (WAL mode, FK, transactions)
        │   └── seed.js                 # 8-table schema creation, indexes, & demo account seeding
        ├── middleware/
        │   ├── auth.js                 # JWT verification & server-side RBAC enforcement
        │   └── validator.js            # Request payload, ID, role, & interval validation
        ├── models/
        │   ├── PricingStrategy.js      # OOAD Strategy Pattern pricing & overstay engine
        │   └── SlotStateMachine.js     # OOAD State Pattern slot transition validator
        ├── routes/
        │   ├── api.js                  # Root /api router & /api/health endpoint
        │   ├── authRoutes.js           # /api/auth routes
        │   ├── parkingRoutes.js        # /api/parkings routes
        │   ├── reservationRoutes.js    # /api/reservations routes
        │   ├── sessionRoutes.js        # /api/sessions routes
        │   ├── vehicleRoutes.js        # /api/vehicles routes
        │   ├── paymentRoutes.js        # /api/payments routes
        │   └── adminRoutes.js          # /api/admin governance & export routes
        ├── controllers/                # Route handlers & SQLite transaction logic
        └── websocket/
            └── socketServer.js         # /ws connection management & broadcast helpers
```

---

## Quick Start

### Prerequisites
- **Node.js `v22.5.0+`** (recommended: Node.js 24 LTS) — required for Node's built-in `node:sqlite` (`DatabaseSync`) module.

### 1. Clone & Install
```bash
git clone https://github.com/SP-1512/SmartPark.git
cd SmartPark
npm install
```

### 2. Environment Configuration (Optional)
To customize the port, JWT secret, or SQLite database path, copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
*(In production, set a strong random `JWT_SECRET` inside `.env`.)*

### 3. Run the Application

- **Windows One-Click Launcher:**
  Double-click `start.bat` (or run `.\start.bat`). It checks Node.js & `node:sqlite` availability, installs dependencies if missing, starts port `5000`, and opens `http://localhost:5000` in your default browser. Use `stop.bat` or `Ctrl + C` to stop.

- **Via npm (Cross-Platform):**
  ```bash
  npm start
  ```

*On first startup, `server/smartpark.sqlite` is automatically created, configured in WAL mode with foreign keys enabled, and seeded with initial facilities, bays, and demo accounts.*

### 4. Optional Manual Database Seeding
```bash
npm run seed
```

### 5. Access in Browser
Open:
```text
http://localhost:5000
```

---

## Automated Verification Suite

Run all **151 automated tests across 12 suites** (covering OOAD patterns, SQLite WAL & foreign keys, WebSocket sync, bcrypt & JWT auth, RBAC, IDOR isolation, concurrent booking prevention, overstay settlement, no-show expiration, QR verification, payment failure rollback, and admin CSV/JSON exports):

```bash
npm test
```

> **Note:** Ensure port `5000` is free before running `npm test` (or set `PORT` to an unused port), as the test runner boots its own server instance.

---

## Default Demo Credentials

All seeded demo accounts use the password: **`smartpark`**

| Role | Email | Password | Capabilities |
|---|---|---|---|
| **Driver** | `demo@smartpark.local` | `smartpark` | Search facilities, view GPS distance, book/reschedule/cancel bays, pay, QR pass, fleet management, receipts |
| **Parking Attendant** | `attendant@smartpark.local` | `smartpark` | QR pass & plate verification, walk-in allocation, simulated boom barrier gate, check-in, checkout, active sessions |
| **Facility Manager** | `manager@smartpark.local` | `smartpark` | Slot maintenance toggling, new facility creation, occupancy analytics & reports |
| **Administrator** | `admin@smartpark.local` | `smartpark` | User governance, role management, audit logs, system telemetry, CSV/JSON exports |

---

## REST API Reference

| Group | Method | Endpoint | Access | Description |
|---|---|---|---|---|
| **System** | `GET` | `/api/health` | Public | Server health status & timestamp |
| **Auth** | `POST` | `/api/auth/login` | Public | Authenticate user & issue signed JWT |
| | `POST` | `/api/auth/register` | Public | Register new driver or user account |
| | `GET` | `/api/auth/me` | Authenticated | Fetch authenticated user profile |
| | `PUT` | `/api/auth/profile` | Authenticated | Update own name or phone number |
| **Parkings** | `GET` | `/api/parkings` | Public | List parking facilities & live availability |
| | `GET` | `/api/parkings/nearest` | Public | Find nearest available lot via `lat` & `lng` |
| | `GET` | `/api/parkings/:lotId/slots` | Public | Fetch 20-bay slot layout & statuses |
| | `POST` | `/api/parkings` | Manager, Admin | Create new parking facility |
| | `PUT` | `/api/parkings/:lotId/slots/:slotCode/status` | Operational | Transition slot state (e.g., `maintenance` / `available`) |
| **Reservations** | `POST` | `/api/reservations` | Authenticated | Create booking with overlap & fee checks |
| | `GET` | `/api/reservations` | Authenticated | Get driver's own bookings or all (staff) |
| | `PUT` | `/api/reservations/:id/time` | Authenticated | Reschedule time/duration & recalculate fee |
| | `POST` | `/api/reservations/:id/cancel` | Authenticated | Cancel reservation & release reserved bay |
| | `POST` | `/api/reservations/expire-no-shows` | Operational | Expire overdue upcoming reservations |
| **Sessions** | `POST` | `/api/sessions/verify` | Operational | Verify QR pass payload or license plate |
| | `POST` | `/api/sessions/check-in` | Authenticated | Log vehicle entry & mark bay `occupied` |
| | `POST` | `/api/sessions/check-out` | Authenticated | Calculate exit/overstay fee & free bay |
| | `GET` | `/api/sessions/active` | Operational | List currently parked vehicles |
| **Vehicles** | `GET` | `/api/vehicles` | Authenticated | List driver's registered vehicles |
| | `POST` | `/api/vehicles` | Authenticated | Register Car, Bike, or EV |
| | `PUT` | `/api/vehicles/:id/default` | Authenticated | Set default vehicle |
| | `DELETE` | `/api/vehicles/:id` | Authenticated | Remove registered vehicle |
| **Payments** | `GET` | `/api/payments` | Authenticated | View payment ledger (scoped to user/admin) |
| **Admin** | `GET` | `/api/admin/metrics` | Operational | Occupancy, revenue, & facility statistics |
| | `GET` | `/api/admin/users` | Admin | List user accounts |
| | `PUT` | `/api/admin/users/:id/role` | Admin | Update user role |
| | `GET` | `/api/admin/audit-logs` | Admin | Retrieve latest system audit events |
| | `GET` | `/api/admin/export` | Admin | Export `audit`, `reservations`, `payments`, `sessions`, or `full` (`csv` / `json`) |

---

## Real-Time WebSocket Events

Connect to `ws://localhost:5000/ws` to receive JSON broadcasts:
- `CONNECTED`: Sent upon initial WebSocket handshake.
- `SLOT_STATUS_CHANGED`: Broadcast when a bay transitions status (`{ lotId, slotCode, status, lotStats }`).
- `RESERVATION_CREATED`: Broadcast when a new booking is confirmed.
- `SESSION_UPDATED`: Broadcast on gate check-in or checkout completion.

---

## License

Released under the [ISC License](LICENSE).
