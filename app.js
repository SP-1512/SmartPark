// SmartPark Full-Scale Production Client with Real-Time WebSockets & SQLite REST API

const API_BASE = window.location.origin.includes('http') ? `${window.location.origin}/api` : 'http://localhost:5000/api';
const WS_BASE = window.location.origin.includes('http') 
  ? `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws`
  : 'ws://localhost:5000/ws';

let PARKINGS = [
  { id: 'central', name: 'Central Parking', address: 'Main Road', lat: 16.9560, lng: 81.7835, total: 20, available: 12, price: 30 },
  { id: 'university', name: 'University Parking', address: 'University Road', lat: 16.9515, lng: 81.7855, total: 20, available: 18, price: 20 },
  { id: 'city', name: 'City Center Parking', address: 'City Center', lat: 16.9585, lng: 81.7890, total: 20, available: 15, price: 40 }
];

const SLOTS = ['A1','A2','A3','A4','A5','B1','B2','B3','B4','B5','C1','C2','C3','C4','C5','D1','D2','D3','D4','D5'];
const DEFAULT_STATUS = {
  A1:'available', A2:'occupied', A3:'available', A4:'reserved', A5:'available',
  B1:'available', B2:'occupied', B3:'available', B4:'available', B5:'reserved',
  C1:'available', C2:'occupied', C3:'available', C4:'available', C5:'occupied',
  D1:'reserved', D2:'available', D3:'available', D4:'occupied', D5:'available'
};

const state = {
  page: 'landing',
  role: localStorage.getItem('sp_role') || 'driver',
  token: localStorage.getItem('sp_token') || null,
  user: JSON.parse(localStorage.getItem('sp_user') || 'null') || { name: 'Sriram', email: 'demo@smartpark.local', role: 'driver' },
  selectedParking: null,
  selectedSlot: null,
  selectedVehicleNumber: null,
  isSubmitting: false,
  bookingError: null,
  slotsList: [],
  bookingDate: today(),
  bookingTime: '10:00',
  bookingDuration: 2,
  slotStatuses: { ...DEFAULT_STATUS },
  reservation: null,
  userLocation: null,
  search: '',
  wsConnected: false,
  reservations: [],
  vehicles: [],
  activeSessions: [],
  payments: [],
  adminUsers: [],
  systemMetrics: null,
  attendantVerificationResult: null,
  barrierState: 'CLOSED',
  slotCategoryFilter: 'all'
};

function calculateEstimatedTariff(lotPrice, vehicleType, durationHours) {
  let multiplier = 1.0;
  if (vehicleType === 'Bike') multiplier = 0.5;
  if (vehicleType === 'EV') multiplier = 1.2;
  return Math.round((lotPrice || 30) * multiplier * (durationHours || 2));
}

function formatTime(t) {
  if (!t) return '10:00 AM';
  if (t.includes('AM') || t.includes('PM')) return t;
  const parts = t.split(':');
  if (parts.length < 2) return t;
  let h = parseInt(parts[0]);
  const m = parts[1];
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h.toString().padStart(2, '0')}:${m} ${ampm}`;
}


// Lucide Icon mappings
const icons = {
  parking: 'square-parking', search: 'search', calendar: 'calendar-days', clock: 'clock-3',
  car: 'car-front', bike: 'bike', history: 'history', credit: 'credit-card', user: 'user-round',
  users: 'users', settings: 'settings', map: 'map-pin', dashboard: 'layout-dashboard',
  list: 'list-checks', wallet: 'wallet-cards', logout: 'log-out', sun: 'sun', moon: 'moon',
  menu: 'menu', close: 'x', check: 'check-circle-2', arrow: 'arrow-right', back: 'arrow-left',
  plus: 'plus', edit: 'pencil', trash: 'trash-2', shield: 'shield-check', chart: 'chart-column',
  building: 'building-2', entry: 'log-in', exit: 'log-out', refresh: 'refresh-cw',
  navigation: 'navigation', location: 'locate-fixed', filter: 'filter', download: 'download',
  more: 'ellipsis', bell: 'bell', chevron: 'chevron-right', home: 'house', info: 'info',
  lock: 'lock-keyhole', qr: 'qr-code', zap: 'zap', printer: 'printer'
};

function I(name, cls = '') {
  return `<i data-lucide="${icons[name] || name}" class="${cls}"></i>`;
}

function hydrateIcons() {
  if (window.lucide) {
    window.lucide.createIcons({ attrs: { 'stroke-width': 1.8 } });
  }
}

function theme() {
  return localStorage.getItem('sp_theme') || 'light';
}

function applyTheme() {
  document.documentElement.dataset.theme = theme();
}

function toggleTheme() {
  localStorage.setItem('sp_theme', theme() === 'dark' ? 'light' : 'dark');
  applyTheme();
  render();
  toast(`${theme() === 'dark' ? 'Dark' : 'Light'} mode enabled`);
}

function toast(msg) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(window._toast);
  window._toast = setTimeout(() => t.classList.remove('show'), 3200);
}

// ----------------------------------------------------
// REST API Client
// ----------------------------------------------------
async function fetchAPI(endpoint, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(state.token ? { 'Authorization': `Bearer ${state.token}` } : {}),
    ...options.headers
  };

  try {
    const res = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      headers
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `HTTP error ${res.status}`);
    }
    return data;
  } catch (err) {
    console.warn(`[API] ${endpoint} failed:`, err.message);
    throw err;
  }
}

// ----------------------------------------------------
// WebSocket Live Sync
// ----------------------------------------------------
let wsClient = null;
let wsReconnectTimer = null;

function connectWebSocket() {
  if (wsClient && (wsClient.readyState === WebSocket.OPEN || wsClient.readyState === WebSocket.CONNECTING)) {
    return;
  }

  try {
    wsClient = new WebSocket(WS_BASE);

    wsClient.onopen = () => {
      console.log('[WebSocket] Connected to SmartPark Real-time Engine');
      state.wsConnected = true;
      updateLiveBadge();
      clearTimeout(wsReconnectTimer);

      // Resynchronize client state from database source of truth on reconnect
      loadParkings().then(() => {
        if (state.token) {
          loadReservations();
          loadVehicles();
          if (state.role !== 'driver') loadActiveSessions();
        }
        if (state.selectedParking) loadSlots(state.selectedParking.id);
        render();
      });
    };

    wsClient.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        handleLiveEvent(msg);
      } catch (err) {
        console.error('[WebSocket] Parse error:', err);
      }
    };

    wsClient.onclose = () => {
      state.wsConnected = false;
      updateLiveBadge();
      wsReconnectTimer = setTimeout(connectWebSocket, 4000);
    };

    wsClient.onerror = () => {
      state.wsConnected = false;
      updateLiveBadge();
    };
  } catch (e) {
    console.warn('[WebSocket] Connection failed. Using fallback polling.');
  }
}

function updateLiveBadge() {
  const el = document.getElementById('liveSyncBadge');
  if (el) {
    el.className = `live-badge ${state.wsConnected ? '' : 'disconnected'}`;
    el.innerHTML = `<span class="live-dot"></span><span>${state.wsConnected ? 'Live Sync' : 'Reconnecting'}</span>`;
  }
}

function handleLiveEvent(event) {
  const { type, payload } = event;

  if (type === 'SLOT_STATUS_CHANGED') {
    const { lotId, slotCode, status, lotStats } = payload;
    
    // Update local slot status cache
    if (state.selectedParking && state.selectedParking.id === lotId) {
      state.slotStatuses[slotCode] = status;
      // If currently on slots view, update the DOM slot element directly for real-time reactivity!
      const btn = document.querySelector(`button[data-slot-code="${slotCode}"]`);
      if (btn) {
        btn.className = `slot ${status}`;
        btn.disabled = (status !== 'available' && state.role === 'driver');
        const label = btn.querySelector('small');
        if (label) label.textContent = status[0].toUpperCase() + status.slice(1);
      }
    }

    // Update lot list counts
    const lot = PARKINGS.find(p => p.id === lotId);
    if (lot && lotStats) {
      lot.available = lotStats.available ?? lot.available;
      lot.occupied = lotStats.occupied ?? lot.occupied;
      lot.reserved = lotStats.reserved ?? lot.reserved;
    }

    // Re-render views showing lot statistics or slots to synchronize immediately
    if (['find', 'dashboard', 'manager'].includes(state.page)) {
      render();
    }

    toast(`Live: Slot ${slotCode} in ${lot ? lot.name : lotId} is now ${status}`);
  } else if (type === 'RESERVATION_CREATED') {
    loadReservations().then(() => {
      loadParkings();
      if (['reservations', 'history', 'dashboard', 'manager', 'admin'].includes(state.page)) {
        render();
      }
    });
  } else if (type === 'SESSION_UPDATED') {
    loadActiveSessions().then(() => {
      loadReservations();
      loadParkings();
      if (['attendant', 'history', 'dashboard', 'manager', 'admin'].includes(state.page)) {
        render();
      }
    });
  }
}

// ----------------------------------------------------
// Data Loaders
// ----------------------------------------------------
async function loadParkings() {
  try {
    const query = state.userLocation ? `?lat=${state.userLocation.lat}&lng=${state.userLocation.lng}` : '';
    const data = await fetchAPI(`/parkings${query}`);
    if (Array.isArray(data) && data.length > 0) {
      PARKINGS = data;
    }
  } catch (e) {
    // Keep local fallback
  }
}

async function loadSlots(lotId) {
  try {
    const data = await fetchAPI(`/parkings/${lotId}/slots`);
    if (data && data.statusMap) {
      state.slotStatuses = { ...DEFAULT_STATUS, ...data.statusMap };
      state.slotsList = data.slots || [];
    }
  } catch (e) {
    state.slotStatuses = { ...DEFAULT_STATUS };
    state.slotsList = [];
  }
}

async function loadVehicles() {
  try {
    const data = await fetchAPI('/vehicles');
    if (Array.isArray(data)) {
      state.vehicles = data;
      localStorage.setItem('sp_vehicles', JSON.stringify(data));
    }
  } catch (e) {
    state.vehicles = JSON.parse(localStorage.getItem('sp_vehicles') || 'null') || [
      { id: 'v1', type: 'Car', number: 'AP05AB1234', model: 'Personal Car', default: true },
      { id: 'v2', type: 'Bike', number: 'AP05CD5678', model: 'Personal Bike', default: false }
    ];
  }
}

async function loadReservations() {
  try {
    const data = await fetchAPI('/reservations');
    if (Array.isArray(data)) {
      state.reservations = data;
      localStorage.setItem('sp_reservations', JSON.stringify(data));
    }
  } catch (e) {
    state.reservations = JSON.parse(localStorage.getItem('sp_reservations') || '[]');
  }
}

async function loadActiveSessions() {
  try {
    const lotId = state.selectedParking ? state.selectedParking.id : 'central';
    const data = await fetchAPI(`/sessions/active?lotId=${lotId}`);
    if (Array.isArray(data)) {
      state.activeSessions = data;
    }
  } catch (e) {
    state.activeSessions = [
      { id: 'SESS-001', vehicle: 'AP05AB1234', slot: 'A2', entry: '10:00 AM', status: 'Occupied' },
      { id: 'SESS-002', vehicle: 'AP05CD5678', slot: 'B2', entry: '10:25 AM', status: 'Occupied' }
    ];
  }
}

async function loadPayments() {
  try {
    const data = await fetchAPI('/payments');
    if (Array.isArray(data)) {
      state.payments = data;
    }
  } catch (e) {
    state.payments = [
      { id: 'PAY-001', reservationId: 'SP-DEMO01', method: 'UPI', amount: 60, status: 'Successful' },
      { id: 'PAY-002', reservationId: 'SP-002', method: 'Card', amount: 80, status: 'Successful' }
    ];
  }
}

async function loadAdminMetrics() {
  try {
    const data = await fetchAPI('/admin/metrics');
    state.systemMetrics = data;
  } catch (e) {
    state.systemMetrics = {
      totalUsers: 120, totalVehicles: 86, activeReservations: 18, totalRevenue: 12480,
      totalSlots: 240, availableSlots: 95, occupiedSlots: 103, reservedSlots: 42,
      occupancyRate: 61, activeLotsCount: 3,
      attendantStats: { vehiclesToday: 34, currentOccupancy: 38, availableSlots: 42, todayExits: 17 },
      weeklyUtilization: [45, 60, 72, 58, 84, 68, 78]
    };
  }
}

async function loadAdminUsers() {
  try {
    const data = await fetchAPI('/admin/users');
    if (Array.isArray(data)) {
      state.adminUsers = data;
    }
  } catch (e) {
    state.adminUsers = [
      { id: 1, name: 'Sriram', email: 'demo@smartpark.local', role: 'driver' },
      { id: 2, name: 'Bhargavi', email: 'bhargavi@smartpark.local', role: 'driver' },
      { id: 3, name: 'Attendant 01', email: 'attendant@smartpark.local', role: 'attendant' },
      { id: 4, name: 'Rajesh Manager', email: 'manager@smartpark.local', role: 'manager' }
    ];
  }
}

// ----------------------------------------------------
// Navigation & Core Utilities
// ----------------------------------------------------
function navigate(page) {
  state.page = page;
  
  // Trigger contextual data loading
  if (page === 'reservations' || page === 'dashboard' || page === 'history') {
    loadReservations().then(render);
  }
  if (page === 'vehicles') {
    loadVehicles().then(render);
  }
  if (page === 'attendant') {
    loadActiveSessions().then(render);
    loadAdminMetrics().then(render);
  }
  if (page === 'manager') {
    loadAdminMetrics().then(render);
    loadParkings().then(render);
  }
  if (page === 'admin') {
    loadAdminUsers().then(render);
    loadAdminMetrics().then(render);
  }
  if (page === 'payments') {
    loadPayments().then(render);
  }

  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function haversine(a, b, c, d) {
  const R = 6371;
  const x = (c - a) * Math.PI / 180;
  const y = (d - b) * Math.PI / 180;
  const z = Math.sin(x/2)**2 + Math.cos(a*Math.PI/180) * Math.cos(c*Math.PI/180) * Math.sin(y/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(z), Math.sqrt(1 - z));
}

function formatDistance(km) {
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
}

function requestLocation() {
  if (!navigator.geolocation) {
    toast('Geolocation is not supported by this browser.');
    return;
  }
  toast('Requesting your location...');
  navigator.geolocation.getCurrentPosition(
    p => {
      state.userLocation = { lat: p.coords.latitude, lng: p.coords.longitude };
      PARKINGS.forEach(x => x.distanceKm = haversine(state.userLocation.lat, state.userLocation.lng, x.lat, x.lng));
      render();
      toast('Location updated. Nearest available parking is highlighted.');
    },
    e => {
      const m = e.code === 1 ? 'Location permission was denied.' : e.code === 2 ? 'Location is unavailable.' : 'Location request timed out.';
      toast(`${m} Showing demo distances.`);
    },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
  );
}

function nearestAvailable() {
  const list = PARKINGS.filter(p => p.available > 0);
  if (!list.length) return null;
  if (state.userLocation) {
    return [...list].sort((a, b) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999))[0];
  }
  return list[0];
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

// ----------------------------------------------------
// UI Components
// ----------------------------------------------------
function brand() {
  return `<button class="brand" onclick="navigate('landing')">
    <span class="brand-mark">${I('parking')}</span>
    <span>SmartPark</span>
  </button>`;
}

function topbar() {
  return `<header class="topbar">
    <div class="mobile-brand">${brand()}</div>
    <div class="top-actions">
      <div id="liveSyncBadge" class="live-badge ${state.wsConnected ? '' : 'disconnected'}">
        <span class="live-dot"></span>
        <span>${state.wsConnected ? 'Live Sync' : 'Connecting...'}</span>
      </div>
      <button class="btn btn-secondary desktop-find" onclick="navigate('find')">${I('search')} Find Parking</button>
      <button class="icon-btn" onclick="toggleTheme()" title="Toggle theme">${I(theme() === 'dark' ? 'sun' : 'moon')}</button>
      <button class="icon-btn" title="Notifications" onclick="toast('Live WebSocket connection active.')">${I('bell')}</button>
      <div class="avatar" style="cursor: pointer;" onclick="navigate('profile')" title="${state.user?.name || 'User'} (${state.role})">${(state.user?.name || 'SR').slice(0, 2).toUpperCase()}</div>
    </div>
  </header>`;
}

function navItem(id, label, ico) {
  return `<button class="nav-btn ${state.page === id ? 'active' : ''}" onclick="navigate('${id}')">
    ${I(ico)}
    <span>${label}</span>
  </button>`;
}

function sidebar() {
  const roleName = state.role ? (state.role[0].toUpperCase() + state.role.slice(1)) : 'Driver';
  return `<aside class="sidebar">
    <div class="side-brand">${brand()}</div>
    
    <div class="demo-role-switcher" title="Switch Role Perspective">
      <button class="demo-role-btn ${state.role === 'driver' ? 'active' : ''}" onclick="switchRole('driver')">Driver</button>
      <button class="demo-role-btn ${state.role === 'attendant' ? 'active' : ''}" onclick="switchRole('attendant')">Attendant</button>
      <button class="demo-role-btn ${state.role === 'manager' ? 'active' : ''}" onclick="switchRole('manager')">Manager</button>
      <button class="demo-role-btn ${state.role === 'admin' ? 'active' : ''}" onclick="switchRole('admin')">Admin</button>
    </div>

    <div class="nav-title">Driver Services</div>
    ${navItem('dashboard', 'Dashboard', 'dashboard')}
    ${navItem('find', 'Find Parking', 'search')}
    ${navItem('reservations', 'My Reservations', 'list')}
    ${navItem('vehicles', 'My Vehicles', 'car')}
    ${navItem('history', 'Parking History', 'history')}
    ${navItem('payments', 'Payments', 'credit')}

    <div class="nav-title">Operations</div>
    ${navItem('attendant', 'Attendant Portal', 'entry')}
    ${navItem('manager', 'Facility Manager', 'building')}
    ${navItem('admin', 'Administrator', 'shield')}

    <div class="side-spacer"></div>
    <div style="padding: 0 12px 10px;">
      <span class="role-badge">${roleName} Portal</span>
    </div>
    <button class="nav-btn" onclick="logout()">${I('logout')}<span>Sign Out</span></button>
  </aside>`;
}

function shell(content) {
  return `<div class="app-shell">${topbar()}<div class="layout">${sidebar()}<main class="content">${content}</main></div></div>`;
}

function button(text, action, kind = 'primary', ico = '') {
  return `<button class="btn btn-${kind}" onclick="${action}">${ico ? I(ico) : ''}<span>${text}</span></button>`;
}

// ----------------------------------------------------
// Authentication & Roles
// ----------------------------------------------------
async function switchRole(targetRole) {
  state.role = targetRole;
  localStorage.setItem('sp_role', targetRole);

  const roleEmails = {
    driver: 'demo@smartpark.local',
    attendant: 'attendant@smartpark.local',
    manager: 'manager@smartpark.local',
    admin: 'admin@smartpark.local'
  };

  const email = roleEmails[targetRole] || 'demo@smartpark.local';
  try {
    const res = await fetchAPI('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password: 'smartpark' })
    });
    state.token = res.token;
    state.user = res.user;
    localStorage.setItem('sp_token', res.token);
    localStorage.setItem('sp_user', JSON.stringify(res.user));
    toast(`Switched to ${targetRole[0].toUpperCase() + targetRole.slice(1)} portal`);
  } catch (e) {
    toast(`Switched to ${targetRole} mode (offline)`);
  }

  const roleLanding = {
    driver: 'dashboard',
    attendant: 'attendant',
    manager: 'manager',
    admin: 'admin'
  };
  navigate(roleLanding[targetRole] || 'dashboard');
}

async function loginDemo() {
  await switchRole('driver');
}

async function handleLoginFormSubmit(e) {
  if (e) e.preventDefault();
  const email = document.getElementById('email')?.value.trim();
  const password = document.getElementById('password')?.value;

  if (!email || !password) {
    toast('Please enter email and password.');
    return;
  }

  try {
    const res = await fetchAPI('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });

    state.token = res.token;
    state.user = res.user;
    state.role = res.user.role;
    localStorage.setItem('sp_token', res.token);
    localStorage.setItem('sp_user', JSON.stringify(res.user));
    localStorage.setItem('sp_role', res.user.role);

    toast(`Welcome back, ${res.user.name}!`);
    navigate('dashboard');
  } catch (err) {
    toast(err.message || 'Login failed. Please check credentials.');
  }
}

function logout() {
  state.token = null;
  state.user = null;
  localStorage.removeItem('sp_token');
  localStorage.removeItem('sp_user');
  toast('Signed out successfully.');
  navigate('landing');
}

// ----------------------------------------------------
// Page Views
// ----------------------------------------------------
function landing() {
  return `<div class="landing">
    <header class="topbar">
      <div>${brand()}</div>
      <div class="top-actions">
        <div id="liveSyncBadge" class="live-badge ${state.wsConnected ? '' : 'disconnected'}">
          <span class="live-dot"></span>
          <span>${state.wsConnected ? 'Live Network' : 'Connecting'}</span>
        </div>
        <button class="nav-link" onclick="document.getElementById('features').scrollIntoView({behavior:'smooth'})">Features</button>
        <button class="nav-link" onclick="document.getElementById('how').scrollIntoView({behavior:'smooth'})">Architecture</button>
        <button class="icon-btn" onclick="toggleTheme()">${I(theme() === 'dark' ? 'sun' : 'moon')}</button>
        ${button('Login', "navigate('login')", 'outline')}
        ${button('Enter Dashboard', "switchRole('driver')", 'primary')}
      </div>
    </header>
    <main class="landing-main">
      <section class="hero">
        <div class="hero-copy">
          <span class="eyebrow">FULL-SCALE OOAD & REAL-TIME PARKING SYSTEM</span>
          <h1>Smart parking.<br><span>Real-time precision.</span></h1>
          <p>Enterprise intelligent parking platform with live WebSocket slot state synchronization, attendant vehicle check-in/out, dynamic tariff strategies, and automated occupancy telemetry.</p>
          <div class="hero-actions">
            ${button('Find Live Parking', "navigate('find')", 'white', 'search')}
            ${button('Quick Demo Login', "switchRole('driver')", 'blue', 'arrow')}
          </div>
        </div>
        <div class="hero-visual">
          <div class="hero-map">
            <div class="map-grid"></div>
            <span class="pin pin1">${I('parking')}</span>
            <span class="pin pin2">${I('parking')}</span>
            <span class="pin pin3">${I('parking')}</span>
            <div class="hero-route"></div>
            <div class="hero-card">
              <div class="mini-icon">${I('navigation')}</div>
              <div>
                <b>Central Parking Hub</b>
                <small>Live WebSocket Telemetry · ${PARKINGS[0]?.available || 12} slots available</small>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="features" class="section">
        <div class="section-center">
          <span class="eyebrow light">PRODUCTION CAPABILITIES</span>
          <h2>Engineered for High-Density Operations</h2>
          <p>Integrated workflows connecting Drivers, Parking Attendants, Managers, and System Administrators.</p>
        </div>
        <div class="feature-grid">
          ${[
            ['search', 'Real-Time Availability', 'Instantaneous WebSocket slot broadcast when spaces are reserved or freed.'],
            ['entry', 'Attendant Gate Terminal', 'Vehicle license plate verification, instant entry check-in, and duration tracking.'],
            ['chart', 'Dynamic Tariff Engine', 'OOAD Strategy Pattern for differential rates across Cars, Bikes, and EVs.'],
            ['shield', 'Role-Based Control', 'Comprehensive dashboards tailored for drivers, field staff, facility managers, and admins.']
          ].map(x => `<div class="card feature">
            <div class="feature-icon">${I(x[0])}</div>
            <h3>${x[1]}</h3>
            <p>${x[2]}</p>
          </div>`).join('')}
        </div>
      </section>

      <section id="how" class="section how">
        <div class="section-center">
          <span class="eyebrow light">OOAD STATE MACHINE</span>
          <h2>Slot Lifecycle Workflow</h2>
        </div>
        <div class="steps">
          ${[
            ['1. Available', 'Slot is vacant in SQLite database and open for booking or drive-up entry.'],
            ['2. Reserved', 'Driver reserves slot via atomic transaction; status locked across all connected clients.'],
            ['3. Occupied', 'Attendant verifies license plate at entry barrier, starting the parking session timer.'],
            ['4. Cleared / Exit', 'Attendant logs exit, calculates duration-based tariff, and returns slot to Available.']
          ].map((x, i) => `<div class="step">
            <span>0${i+1}</span>
            <div>
              <h3>${x[0]}</h3>
              <p>${x[1]}</p>
            </div>
          </div>`).join('')}
        </div>
      </section>
    </main>
  </div>`;
}

function login() {
  return `<div class="auth">
    <div class="auth-left">
      <div>${brand()}</div>
      <div class="auth-hero">
        <span class="eyebrow">SECURE ACCESS</span>
        <h1>SmartPark Enterprise.</h1>
        <p>Real-time intelligent parking platform backed by SQLite persistence and WebSocket state coordination.</p>
        <div class="auth-points">
          <div>${I('check')} Live bidirectional slot synchronization</div>
          <div>${I('shield')} Multi-role RBAC (Driver, Attendant, Manager, Admin)</div>
          <div>${I('zap')} Digital QR parking ticket validation</div>
        </div>
      </div>
    </div>
    <div class="auth-right">
      <div class="auth-card">
        <button class="back-link" onclick="navigate('landing')">${I('back')} Back to Home</button>
        <h1>Sign In</h1>
        <p class="subtitle">Access your SmartPark dashboard.</p>
        <div class="card form-card">
          <div class="field">
            <label>Email Address</label>
            <div class="input-icon">
              ${I('user')}
              <input id="email" type="email" value="demo@smartpark.local">
            </div>
          </div>
          <div class="field">
            <label>Password</label>
            <div class="input-icon">
              ${I('lock')}
              <input id="password" type="password" value="smartpark">
            </div>
          </div>
          <div class="form-row">
            <label class="check"><input type="checkbox" checked> Remember session</label>
            <a href="#" onclick="event.preventDefault();toast('Contact administrator for password resets.')">Help</a>
          </div>
          ${button('Sign In', "handleLoginFormSubmit(event)", 'primary', 'arrow')}
          
          <div style="margin: 18px 0 10px; text-align: center; font-size: 12px; color: var(--muted);">— OR QUICK SWITCH ROLE —</div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">
            ${button('Driver Portal', "switchRole('driver')", 'secondary', 'car')}
            ${button('Attendant Portal', "switchRole('attendant')", 'secondary', 'entry')}
            ${button('Manager Portal', "switchRole('manager')", 'secondary', 'building')}
            ${button('Administrator', "switchRole('admin')", 'secondary', 'shield')}
          </div>
        </div>
        <p class="demo-note">Default demo password for all accounts: <code>smartpark</code></p>
      </div>
    </div>
  </div>`;
}

function dashboard() {
  const rs = state.reservations || [];
  const active = rs.find(r => r.status === 'Upcoming' || r.status === 'Active');
  const totalAvail = PARKINGS.reduce((acc, p) => acc + (p.available || 0), 0);

  return shell(`
    <div class="section-head">
      <div>
        <h1 class="page-title">Good morning, ${state.user?.name || 'Driver'}</h1>
        <p class="subtitle">Real-time status overview and rapid booking.</p>
      </div>
      ${button('Find Available Parking', "navigate('find')", 'primary', 'search')}
    </div>

    <div class="stats">
      ${[
        ['list', 'Total Reservations', rs.length, 'In database'],
        ['calendar', 'Active Reservation', active ? '1' : '0', active ? `${active.parking} · ${active.slot}` : 'None active'],
        ['parking', 'Live Available Slots', totalAvail, 'Across all facilities'],
        ['car', 'Registered Vehicles', state.vehicles.length || 2, 'Linked to profile']
      ].map(x => `<div class="card stat-card">
        <div class="stat-icon">${I(x[0])}</div>
        <div>
          <div class="stat-label">${x[1]}</div>
          <div class="stat-value">${x[2]}</div>
          <div class="stat-foot">${x[3]}</div>
        </div>
      </div>`).join('')}
    </div>

    <div class="grid two mt">
      <div class="card">
        <div class="section-head compact">
          <div>
            <h2>Find Parking</h2>
            <p class="muted">Search facility and inspect live bay availability.</p>
          </div>
        </div>
        <div class="form-grid">
          <div class="field">
            <label>Location</label>
            <div class="input-icon">${I('map')}<input value="All Facilities (Auto-Detect)" readonly></div>
          </div>
          <div class="field">
            <label>Date</label>
            <div class="input-icon">${I('calendar')}<input type="date" value="${today()}"></div>
          </div>
        </div>
        ${button('Search Available Slots', "navigate('find')", 'primary', 'search')}
      </div>

      <div class="card">
        <div class="section-head compact">
          <div><h2>Current Active Reservation</h2></div>
          ${active ? `<span class="badge ${active.status === 'Active' ? 'occupied' : 'reserved'}">${active.status}</span>` : ''}
        </div>
        ${active ? `
          <div class="reservation-preview">
            <div class="big-icon">${I('parking')}</div>
            <div>
              <h3>${active.parking}</h3>
              <p>Slot <strong>${active.slot}</strong> · Vehicle ${active.vehicle} · ${active.date} at ${active.time}</p>
              <small style="color: var(--blue);">Pass ID: ${active.id} (Paid: ₹${active.amount} · ${active.duration})</small>
            </div>
          </div>
          <div style="margin-top: 14px; display: flex; gap: 8px; flex-wrap: wrap;">
            ${button('View QR Ticket', `showQrModal('${active.id}', '${active.parking}', '${active.slot}', '${active.vehicle}')`, 'outline', 'qr')}
            ${active.status === 'Upcoming' ? button('Change Time', `openRescheduleModal('${active.id}', '${active.date}', '${active.time}', '${active.duration}', '${active.parking}', '${active.slot}')`, 'secondary', 'clock') : ''}
            ${button('Cancel Booking', `cancelBooking('${active.id}')`, 'outline', 'close')}
          </div>
        ` : `
          <div class="empty">
            <div>${I('calendar')}</div>
            <p>No active reservation at the moment.</p>
            ${button('Book a Slot', "navigate('find')", 'secondary', 'search')}
          </div>
        `}
      </div>
    </div>

    <div class="card mt">
      <div class="section-head compact">
        <div>
          <h2>Connected Facilities</h2>
          <p class="muted">Live slot counts updated via WebSocket.</p>
        </div>
        ${button('View Live Map', "navigate('find')", 'outline', 'arrow')}
      </div>
      <div class="parking-list">
        ${PARKINGS.map(p => `
          <div class="parking-row">
            <div class="row-icon">${I('parking')}</div>
            <div class="row-main">
              <b>${p.name}</b>
              <span>${p.available} available bays of ${p.total} · ₹${p.price}/hour</span>
            </div>
            <button class="btn btn-secondary small" onclick="openParking('${p.id}')">Select Bay ${I('chevron')}</button>
          </div>
        `).join('')}
      </div>
    </div>
  `);
}

function openParking(id) {
  state.selectedParking = PARKINGS.find(p => p.id === id) || PARKINGS[0];
  state.selectedSlot = null;
  loadSlots(state.selectedParking.id).then(() => {
    navigate('slots');
  });
}

function find() {
  const nearest = nearestAvailable();
  const ordered = state.userLocation ? [...PARKINGS].sort((a,b) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999)) : PARKINGS;

  return shell(`
    <div class="section-head">
      <div>
        <h1 class="page-title">Find Parking</h1>
        <p class="subtitle">Search locations with live capacity telemetry and route distances.</p>
      </div>
      <div class="action-row">
        ${button('Use GPS Location', "requestLocation()", 'secondary', 'location')}
        ${nearest ? button('View Nearest Facility', `openParking('${nearest.id}')`, 'primary', 'navigation') : ''}
      </div>
    </div>

    <div class="card search-card">
      <div class="form-grid four">
        <div class="field">
          <label>Location Search</label>
          <div class="input-icon">
            ${I('search')}
            <input placeholder="Filter by facility name or road" value="${state.search}" oninput="state.search=this.value;render()">
          </div>
        </div>
        <div class="field">
          <label>Reservation Date</label>
          <div class="input-icon">${I('calendar')}<input type="date" value="${state.bookingDate}" onchange="state.bookingDate=this.value"></div>
        </div>
        <div class="field">
          <label>Arrival Time</label>
          <div class="input-icon">${I('clock')}<input type="time" value="${state.bookingTime}" onchange="state.bookingTime=this.value"></div>
        </div>
        <div class="field">
          <label>Estimated Duration</label>
          <select id="searchDuration" onchange="state.bookingDuration=parseInt(this.value)||2">
            <option value="1" ${state.bookingDuration === 1 ? 'selected' : ''}>1 Hour</option>
            <option value="2" ${state.bookingDuration === 2 ? 'selected' : ''}>2 Hours</option>
            <option value="3" ${state.bookingDuration === 3 ? 'selected' : ''}>3 Hours</option>
            <option value="4" ${state.bookingDuration === 4 ? 'selected' : ''}>4 Hours</option>
            <option value="6" ${state.bookingDuration === 6 ? 'selected' : ''}>6 Hours</option>
            <option value="8" ${state.bookingDuration === 8 ? 'selected' : ''}>8 Hours</option>
          </select>
        </div>
      </div>
    </div>

    ${state.userLocation && nearest ? `
      <div class="nearest-banner">
        ${I('navigation')}
        <div>
          <b>Nearest Facility: ${nearest.name}</b>
          <span>${formatDistance(nearest.distanceKm)} away · ${nearest.available} open bays · ₹${nearest.price}/hr</span>
        </div>
      </div>
    ` : `
      <div class="info-banner">
        ${I('info')}
        <div>
          <b>Live GPS routing enabled.</b>
          <span>Click "Use GPS Location" to sort parking facilities by driving distance.</span>
        </div>
      </div>
    `}

    <div class="find-layout mt">
      <div class="card map-card">
        <div class="map-wrap">
          <div id="map"></div>
          <div class="map-attribution">OpenStreetMap & OpenFreeMap · Real-time Markers</div>
        </div>
      </div>

      <div class="location-results">
        ${ordered
          .filter(p => !state.search || p.name.toLowerCase().includes(state.search.toLowerCase()) || p.address.toLowerCase().includes(state.search.toLowerCase()))
          .map(p => `
          <div class="card parking-result ${state.userLocation && nearest?.id === p.id ? 'nearest-card' : ''}">
            <div class="result-head">
              <div class="row-icon">${I('parking')}</div>
              <div>
                <h3>${p.name}</h3>
                <span>${state.userLocation ? formatDistance(p.distanceKm) : p.address}</span>
              </div>
              ${state.userLocation && nearest?.id === p.id ? '<span class="badge nearest">Nearest</span>' : ''}
            </div>
            <div class="result-meta">
              <span>${I('parking')} <b>${p.available}</b> / ${p.total} available</span>
              <span>${I('credit')} ₹${p.price}/hr</span>
            </div>
            ${button('Select Bay', `openParking('${p.id}')`, 'primary', 'chevron')}
          </div>
        `).join('')}
      </div>
    </div>
  `);
}

function setSlotFilter(cat) {
  state.slotCategoryFilter = cat;
  render();
}

function slotsPage() {
  const p = state.selectedParking || PARKINGS[0];
  const statuses = state.slotStatuses || DEFAULT_STATUS;
  const isManager = (state.role === 'manager' || state.role === 'admin');
  const filter = state.slotCategoryFilter || 'all';
  const allSlots = SLOTS;

  const slotTypes = {};
  (state.slotsList || []).forEach(item => {
    slotTypes[item.slot_code] = item.slot_type || 'standard';
  });

  const getSlotType = (s) => slotTypes[s] || (s.startsWith('A') && (s === 'A1' || s === 'A2') ? 'ev' : (s.startsWith('C') ? 'bike' : (s === 'D1' || s === 'D2' ? 'handicap' : 'standard')));

  const categories = [
    { id: 'all', label: 'All Bays', icon: 'parking' },
    { id: 'standard', label: 'Standard', icon: 'car' },
    { id: 'ev', label: '⚡ EV Charging', icon: 'zap' },
    { id: 'bike', label: '🏍️ Two-Wheeler', icon: 'bike' },
    { id: 'handicap', label: '♿ Accessible', icon: 'shield' }
  ];

  const categoryAvailCounts = {};
  categories.forEach(c => {
    categoryAvailCounts[c.id] = allSlots.filter(s => {
      const st = getSlotType(s);
      const matches = (c.id === 'all') || (st === c.id);
      return matches && statuses[s] === 'available';
    }).length;
  });

  const filteredSlots = allSlots.filter(s => {
    if (filter === 'all') return true;
    return getSlotType(s) === filter;
  });

  const selectedSlotObj = state.slotsList?.find(item => item.slot_code === state.selectedSlot);
  const selectedType = selectedSlotObj ? (selectedSlotObj.slot_type === 'bike' ? 'Two-Wheeler Bay' : (selectedSlotObj.slot_type === 'ev' ? 'EV Charging Bay' : (selectedSlotObj.slot_type === 'handicap' ? 'Accessible Bay' : 'Standard Bay'))) : 'Standard Bay';

  return shell(`
    <div class="section-head">
      <div>
        <button class="back-link" onclick="navigate('find')">${I('back')} Back to parking search</button>
        <h1 class="page-title">${p.name} - Slot Layout</h1>
        <p class="subtitle">${p.address} · Hourly Tariff: ₹${p.price} ${isManager ? '· [Manager Mode: Click any slot to toggle Maintenance]' : ''}</p>
      </div>
    </div>

    <div class="grid two slot-layout">
      <div class="card">
        <div class="section-head compact">
          <div>
            <h2>Interactive Bay Grid</h2>
            <p class="muted">Live status synchronized via WebSockets.</p>
          </div>
          <span class="badge available">${p.available || 12} open</span>
        </div>

        <div class="legend">
          <span><i class="dot available"></i>Available</span>
          <span><i class="dot occupied"></i>Occupied</span>
          <span><i class="dot reserved"></i>Reserved</span>
          <span><i class="dot maintenance"></i>Maintenance</span>
          <span><i class="dot selected"></i>Selected</span>
        </div>
        <p style="font-size: 11px; color: var(--muted); margin: 8px 0 0;">
          Bay Indicators: <b>⚡ EV</b> (Charging Bay) · <b>🏍️ Bike</b> (Two-Wheeler) · <b>♿ Acc</b> (Accessible) · <b>Car</b> (Standard)
        </p>

        <div class="slot-filters">
          ${categories.map(c => `
            <button class="slot-filter-btn ${filter === c.id ? 'active' : ''}" onclick="setSlotFilter('${c.id}')">
              ${I(c.icon)} <span>${c.label}</span>
              <span class="filter-count">${categoryAvailCounts[c.id]} open</span>
            </button>
          `).join('')}
        </div>

        <div class="slot-grid mt">
          ${filteredSlots.length ? filteredSlots.map(s => {
            const currentStatus = statuses[s] || 'available';
            const isSelected = state.selectedSlot === s;
            const cls = isSelected ? 'selected' : currentStatus;
            const disabled = (currentStatus !== 'available' && !isManager);

            const slotType = getSlotType(s);
            const typeLabel = slotType === 'bike' ? '🏍️ Bike' : (slotType === 'ev' ? '⚡ EV' : (slotType === 'handicap' ? '♿ Acc' : 'Car'));

            return `
              <button class="slot ${cls}" data-slot-code="${s}" ${disabled ? 'disabled' : ''} onclick="${isManager ? `managerToggleSlot('${p.id}', '${s}', '${currentStatus}')` : `selectSlot('${s}')`}">
                <b>${s}</b>
                <small>${isSelected ? 'Selected' : (currentStatus[0].toUpperCase() + currentStatus.slice(1))}</small>
                <span class="slot-badge">${typeLabel}</span>
              </button>
            `;
          }).join('') : `
            <div style="grid-column: 1 / -1; padding: 25px; text-align: center; color: var(--muted);">
              No parking bays match the selected "${filter}" filter.
            </div>
          `}
        </div>
      </div>

      <div class="card sticky-card">
        <h2>Booking Summary</h2>
        <div class="summary-item">
          <span>Target Slot</span>
          <b>${state.selectedSlot ? `${state.selectedSlot} (${selectedType})` : 'Select an open slot'}</b>
        </div>
        <div class="summary-item">
          <span>Facility</span>
          <b>${p.name}</b>
        </div>
        <div class="summary-item" style="flex-direction: column; align-items: flex-start; gap: 6px; padding: 10px 0;">
          <span>Booking Date & Time</span>
          <div style="display: flex; gap: 8px; width: 100%;">
            <input type="date" min="${today()}" value="${state.bookingDate}" style="height: 36px; font-size: 13px;" onchange="state.bookingDate=this.value;render()">
            <input type="time" value="${state.bookingTime}" style="height: 36px; font-size: 13px;" onchange="state.bookingTime=this.value;render()">
          </div>
        </div>
        <div class="summary-item" style="align-items: center;">
          <span>Duration</span>
          <select style="width: auto; height: 36px; font-size: 13px;" onchange="state.bookingDuration=parseInt(this.value)||2;render()">
            <option value="1" ${state.bookingDuration === 1 ? 'selected' : ''}>1 Hour</option>
            <option value="2" ${state.bookingDuration === 2 ? 'selected' : ''}>2 Hours</option>
            <option value="3" ${state.bookingDuration === 3 ? 'selected' : ''}>3 Hours</option>
            <option value="4" ${state.bookingDuration === 4 ? 'selected' : ''}>4 Hours</option>
            <option value="6" ${state.bookingDuration === 6 ? 'selected' : ''}>6 Hours</option>
            <option value="8" ${state.bookingDuration === 8 ? 'selected' : ''}>8 Hours</option>
          </select>
        </div>
        <div class="summary-total">
          <span>Estimated Tariff (${state.bookingDuration}h)</span>
          <strong>₹${p.price * state.bookingDuration}</strong>
        </div>
        ${button('Proceed to Details', "goReservation()", 'primary', 'arrow')}
      </div>
    </div>
  `);
}

function selectSlot(s) {
  state.selectedSlot = s;
  state.bookingError = null;
  render();
}

async function managerToggleSlot(lotId, slotCode, currentStatus) {
  const newStatus = (currentStatus === 'maintenance') ? 'available' : 'maintenance';
  try {
    const res = await fetchAPI(`/parkings/${lotId}/slots/${slotCode}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status: newStatus })
    });
    state.slotStatuses[slotCode] = newStatus;
    toast(`Slot ${slotCode} set to ${newStatus}`);
    render();
  } catch (err) {
    toast(`Failed to update slot status: ${err.message}`);
  }
}

function goReservation() {
  if (!state.selectedSlot) {
    toast('Please select an available slot first.');
    return;
  }
  loadVehicles().then(() => {
    if (!state.selectedVehicleNumber && state.vehicles.length) {
      const def = state.vehicles.find(v => v.default) || state.vehicles[0];
      state.selectedVehicleNumber = def.number;
    }
    state.bookingError = null;
    navigate('confirm');
  });
}

function confirmPage() {
  const p = state.selectedParking || PARKINGS[0];
  const vs = state.vehicles.length ? state.vehicles : [
    { id: 'v1', type: 'Car', number: 'AP05AB1234', default: true }
  ];

  if (!state.selectedVehicleNumber && vs.length) {
    const def = vs.find(v => v.default) || vs[0];
    state.selectedVehicleNumber = def.number;
  }

  const currentVeh = vs.find(v => v.number === state.selectedVehicleNumber) || vs[0];
  const slotObj = state.slotsList?.find(s => s.slot_code === state.selectedSlot);
  const slotType = slotObj ? slotObj.slot_type : 'standard';

  let compatibilityError = null;
  if (slotType === 'bike' && currentVeh.type !== 'Bike') {
    compatibilityError = `Incompatible Bay: Slot ${state.selectedSlot} is reserved for Two-Wheelers (Bikes). Your vehicle (${currentVeh.type} · ${currentVeh.number}) requires a standard bay.`;
  } else if (slotType === 'ev' && currentVeh.type === 'Bike') {
    compatibilityError = `Incompatible Bay: Slot ${state.selectedSlot} is an EV charging bay and cannot be reserved for Two-Wheelers.`;
  }

  const estFee = calculateEstimatedTariff(p.price, currentVeh.type, state.bookingDuration);
  const vehicleMultiplier = currentVeh.type === 'Bike' ? '50% tariff (Bike rate)' : (currentVeh.type === 'EV' ? '1.2x tariff (EV charging)' : 'Standard tariff');

  return shell(`
    <div class="section-head">
      <div>
        <button class="back-link" onclick="navigate('slots')">${I('back')} Back to slots</button>
        <h1 class="page-title">Confirm Reservation</h1>
        <p class="subtitle">Review booking parameters, adjust arrival time, and select vehicle.</p>
      </div>
    </div>

    <div class="card reservation-form">
      ${compatibilityError ? `
        <div class="alert error" style="margin-bottom: 20px;">
          <b>⚠️ Bay Compatibility Warning:</b> ${compatibilityError}
        </div>
      ` : ''}

      <div class="grid two">
        <div>
          <h2>Booking Specifications</h2>
          <div class="detail-list">
            <div><span>${I('parking')} Location</span><b>${p.name}</b></div>
            <div><span>${I('map')} Bay Code</span><b>Slot ${state.selectedSlot} (${slotType === 'bike' ? 'Two-Wheeler' : (slotType === 'ev' ? 'EV Charging' : (slotType === 'handicap' ? 'Accessible' : 'Standard'))})</b></div>
            <div style="flex-direction: column; align-items: flex-start; gap: 6px; padding: 10px 0;">
              <span>${I('calendar')} Arrival Date & Time</span>
              <div style="display: flex; gap: 8px; width: 100%;">
                <input type="date" id="confirmDate" min="${today()}" value="${state.bookingDate}" style="height: 38px;" onchange="state.bookingDate=this.value">
                <input type="time" id="confirmTime" value="${state.bookingTime}" style="height: 38px;" onchange="state.bookingTime=this.value">
              </div>
            </div>
            <div style="align-items: center; padding: 10px 0;">
              <span>${I('clock')} Duration</span>
              <select id="confirmDuration" style="width: auto; height: 38px;" onchange="state.bookingDuration=parseInt(this.value)||2;render()">
                <option value="1" ${state.bookingDuration === 1 ? 'selected' : ''}>1 Hour</option>
                <option value="2" ${state.bookingDuration === 2 ? 'selected' : ''}>2 Hours</option>
                <option value="3" ${state.bookingDuration === 3 ? 'selected' : ''}>3 Hours</option>
                <option value="4" ${state.bookingDuration === 4 ? 'selected' : ''}>4 Hours</option>
                <option value="6" ${state.bookingDuration === 6 ? 'selected' : ''}>6 Hours</option>
                <option value="8" ${state.bookingDuration === 8 ? 'selected' : ''}>8 Hours</option>
              </select>
            </div>
          </div>
        </div>
        <div>
          <h2>Vehicle Details</h2>
          <div class="field">
            <label>Selected Vehicle</label>
            <select id="selectedVehicle" onchange="state.selectedVehicleNumber=this.value; state.bookingError=null; render()">
              ${vs.map(v => `<option value="${v.number}" ${v.number === currentVeh.number ? 'selected' : ''}>${v.type} · ${v.number}${v.default ? ' (Default)' : ''}</option>`).join('')}
            </select>
          </div>
          <button class="btn btn-outline full mt" onclick="openVehicleModal()">${I('plus')} Add Another Vehicle</button>
          <div class="fee-box mt" style="flex-direction: column; align-items: flex-start; gap: 4px;">
            <div style="display: flex; justify-content: space-between; width: 100%; align-items: center;">
              <span>Estimated Tariff (${state.bookingDuration}h)</span>
              <strong>₹${estFee}</strong>
            </div>
            <small style="color: var(--muted); font-size: 11px;">Authoritative Strategy Calculation: ${vehicleMultiplier} (Base: ₹${p.price}/hr)</small>
          </div>
        </div>
      </div>
      <div class="form-actions">
        ${button('Change Slot', "navigate('slots')", 'outline', 'back')}
        ${compatibilityError ? `
          <button class="btn btn-primary" disabled style="opacity: 0.5; cursor: not-allowed;">${I('arrow')} Incompatible Bay</button>
        ` : `
          ${button('Proceed to Checkout', "goToPayment()", 'primary', 'arrow')}
        `}
      </div>
    </div>
  `);
}

function goToPayment() {
  const vs = state.vehicles.length ? state.vehicles : [{ type: 'Car', number: 'AP05AB1234' }];
  const currentVeh = vs.find(v => v.number === state.selectedVehicleNumber) || vs[0];
  const slotObj = state.slotsList?.find(s => s.slot_code === state.selectedSlot);
  const slotType = slotObj ? slotObj.slot_type : 'standard';

  if (slotType === 'bike' && currentVeh.type !== 'Bike') {
    toast(`Slot ${state.selectedSlot} is reserved for Two-Wheelers only.`);
    return;
  }
  if (slotType === 'ev' && currentVeh.type === 'Bike') {
    toast(`Slot ${state.selectedSlot} is an EV bay and cannot be used for Two-Wheelers.`);
    return;
  }

  state.bookingError = null;
  navigate('payment');
}

function payment() {
  const p = state.selectedParking || PARKINGS[0];
  const vs = state.vehicles.length ? state.vehicles : [{ type: 'Car', number: 'AP05AB1234' }];
  const vehObj = vs.find(v => v.number === state.selectedVehicleNumber) || vs[0];
  const totalAmount = calculateEstimatedTariff(p.price, vehObj.type, state.bookingDuration);

  return shell(`
    <div class="section-head">
      <div>
        <button class="back-link" onclick="navigate('confirm')">${I('back')} Back</button>
        <h1 class="page-title">Payment & Ticket Issuance</h1>
        <p class="subtitle">Select settlement method to lock slot and generate digital ticket.</p>
      </div>
    </div>

    ${state.bookingError ? `
      <div class="alert error" style="margin-bottom: 20px;">
        <div style="font-weight: 700; margin-bottom: 4px;">⚠️ Reservation Failed:</div>
        <div>${state.bookingError}</div>
        <div style="margin-top: 10px; display: flex; gap: 10px;">
          <button class="btn btn-secondary small" onclick="state.bookingError=null; navigate('slots')">Pick Different Bay</button>
          <button class="btn btn-primary small" onclick="state.bookingError=null; executePayment()">Retry Transaction</button>
        </div>
      </div>
    ` : ''}

    <div class="grid two">
      <div class="card">
        <h2>Order Invoice</h2>
        <div class="summary-card">
          <div class="big-icon">${I('parking')}</div>
          <div>
            <b>${p.name}</b>
            <span>Slot ${state.selectedSlot} · Vehicle: ${vehObj.number} (${vehObj.type})</span>
            <small style="display:block; color:var(--muted); margin-top: 4px;">${state.bookingDate} at ${formatTime(state.bookingTime)} (${state.bookingDuration} Hours)</small>
          </div>
        </div>
        <div class="summary-total">
          <span>Amount Due (${state.bookingDuration}h)</span>
          <strong>₹${totalAmount}</strong>
        </div>
      </div>

      <div class="card">
        <h2>Payment Mode</h2>
        <div class="payment-methods">
          <label class="payment-option selected">
            <input type="radio" name="payMethod" value="UPI" checked>
            <span>${I('wallet')}<b>UPI / Instant QR</b></span>
          </label>
          <label class="payment-option">
            <input type="radio" name="payMethod" value="Card">
            <span>${I('credit')}<b>Credit / Debit Card</b></span>
          </label>
          <label class="payment-option">
            <input type="radio" name="payMethod" value="Cash">
            <span>${I('credit')}<b>Pay at Attendant Barrier</b></span>
          </label>
        </div>
        ${state.isSubmitting ? `
          <button class="btn btn-primary full" disabled style="opacity: 0.75; cursor: not-allowed;">
            ${I('refresh', 'spin')} Processing Transaction & Locking Bay...
          </button>
        ` : `
          ${button('Pay & Confirm Reservation', "executePayment()", 'primary', 'check')}
        `}
        <p class="prototype-note">Simulated enterprise transaction. Updates SQLite & triggers live WebSocket sync.</p>
      </div>
    </div>
  `);
}

async function executePayment() {
  if (state.isSubmitting) return;
  state.isSubmitting = true;
  state.bookingError = null;
  render();

  const p = state.selectedParking || PARKINGS[0];
  const vs = state.vehicles.length ? state.vehicles : [{ type: 'Car', number: 'AP05AB1234' }];
  const vehObj = vs.find(v => v.number === state.selectedVehicleNumber) || vs[0];
  const payMethod = document.querySelector('input[name="payMethod"]:checked')?.value || 'UPI';

  toast('Processing transaction and locking slot...');

  try {
    const res = await fetchAPI('/reservations', {
      method: 'POST',
      body: JSON.stringify({
        lotId: p.id,
        slotCode: state.selectedSlot,
        vehicleNumber: vehObj.number,
        date: state.bookingDate || today(),
        time: formatTime(state.bookingTime || '10:00'),
        duration: `${state.bookingDuration || 2} Hours`,
        paymentMethod: payMethod
      })
    });

    state.isSubmitting = false;
    state.bookingError = null;
    state.reservation = res.reservation;
    toast('Reservation confirmed! Digital pass generated.');
    await loadReservations();
    navigate('success');
  } catch (err) {
    state.isSubmitting = false;
    state.bookingError = err.message || 'Payment processing failed';
    toast(`Reservation error: ${state.bookingError}`);
    render();
  }
}

function success() {
  const r = state.reservation || state.reservations[0] || {
    id: 'SP-DEMO01', parking: 'Central Parking', slot: 'A4', vehicle: 'AP05AB1234', time: '10:00 AM', amount: 60
  };

  setTimeout(() => {
    generateQrTicket('qrCanvas', `${r.id}|${r.parking}|${r.slot}|${r.vehicle}`);
  }, 100);

  return shell(`
    <div class="confirmation card">
      <div class="success-icon">${I('check')}</div>
      <h1>Reservation Confirmed!</h1>
      <p class="subtitle">Digital pass issued. Slot <strong>${r.slot}</strong> is locked in the system.</p>

      <div class="qr-ticket">
        <canvas id="qrCanvas"></canvas>
        <small style="color: var(--muted); margin-top: 6px; font-family: monospace;">${r.id}</small>
      </div>

      <div class="confirmation-grid">
        <div><span>Pass ID</span><b>${r.id}</b></div>
        <div><span>Facility</span><b>${r.parking}</b></div>
        <div><span>Bay</span><b style="color: var(--blue); font-size: 16px;">Slot ${r.slot}</b></div>
        <div><span>Vehicle Plate</span><b>${r.vehicle}</b></div>
        <div><span>Arrival Window</span><b>${r.time || '10:00 AM'}</b></div>
        <div><span>Settlement</span><b class="success-text">${I('check')} Paid · ₹${r.amount}</b></div>
      </div>

      <div class="form-actions center-actions">
        ${button('View / Print Receipt', `showReservationReceipt('${r.id}')`, 'outline', 'printer')}
        ${button('View All Bookings', "navigate('reservations')", 'secondary', 'list')}
        ${button('Return to Dashboard', "navigate('dashboard')", 'primary', 'dashboard')}
      </div>
    </div>
  `);
}

function generateQrTicket(canvasId, text) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  if (window.QRCode) {
    QRCode.toCanvas(canvas, text, { width: 140, margin: 1, color: { dark: '#061E47', light: '#FFFFFF' } }, (err) => {
      if (err) console.warn('QR render error:', err);
    });
  }
}

function showQrModal(id, parking, slot, vehicle) {
  const modalHtml = `
    <div class="modal-backdrop" id="qrModal">
      <div class="modal" style="text-align: center;">
        <button class="icon-btn close" onclick="document.getElementById('qrModal').remove()">${I('close')}</button>
        <div class="feature-icon" style="margin: 0 auto 10px;">${I('qr')}</div>
        <h2>Parking Pass</h2>
        <p class="muted">${parking} · Slot <b>${slot}</b> · ${vehicle}</p>
        <div class="qr-ticket mt">
          <canvas id="modalQrCanvas"></canvas>
          <small style="font-family: monospace; display: block; margin-top: 8px;">${id}</small>
        </div>
        <p style="font-size: 12px; color: var(--muted); margin-top: 12px;">Present this pass to the attendant terminal at the entry barrier.</p>
      </div>
    </div>
  `;
  document.body.insertAdjacentHTML('beforeend', modalHtml);
  hydrateIcons();
  generateQrTicket('modalQrCanvas', `${id}|${parking}|${slot}|${vehicle}`);
}

async function showReservationReceipt(resId) {
  if (!state.payments || !state.payments.length) {
    try { await loadPayments(); } catch (e) {}
  }
  const r = state.reservations.find(item => item.id === resId);
  if (!r) {
    toast('Reservation details not found.');
    return;
  }
  const p = state.payments.find(pay => pay.reservationId === resId);
  const receiptData = {
    receiptId: p ? p.id : `REC-${r.id}`,
    reservationId: r.id,
    facility: r.parking,
    slot: r.slot,
    vehicle: r.vehicle,
    schedule: `${r.date} · ${r.time} (${r.duration})`,
    paymentMethod: p ? p.method : (r.payment ? `${r.payment} (Prepaid)` : 'UPI (Prepaid)'),
    paymentStatus: r.payment || (p ? p.status : 'Paid'),
    totalAmount: r.amount,
    timestamp: r.createdAt || (p ? p.createdAt : new Date().toISOString()),
    driverName: state.user?.name || 'Driver'
  };
  showReceiptModal(receiptData);
}

async function showPaymentReceipt(payId) {
  if (!state.reservations || !state.reservations.length) {
    try { await loadReservations(); } catch (e) {}
  }
  const p = state.payments.find(item => item.id === payId);
  if (!p) {
    toast('Payment record not found.');
    return;
  }
  const r = state.reservations.find(res => res.id === p.reservationId);
  const receiptData = {
    receiptId: p.id,
    reservationId: p.reservationId || 'Walk-In Settlement',
    facility: r ? r.parking : (state.selectedParking ? state.selectedParking.name : 'Central Parking Hub'),
    slot: r ? r.slot : 'Direct Entry',
    vehicle: r ? r.vehicle : 'Verified Vehicle',
    schedule: r ? `${r.date} · ${r.time} (${r.duration})` : 'Operational Settlement',
    paymentMethod: p.method || 'Digital Gateway',
    paymentStatus: p.status || 'Successful',
    totalAmount: p.amount,
    timestamp: p.createdAt || new Date().toISOString(),
    driverName: p.userName || state.user?.name || 'Customer'
  };
  showReceiptModal(receiptData);
}

function showReceiptModal(data) {
  const modalHtml = `
    <div class="modal-backdrop printable-receipt-modal" id="receiptModal">
      <div class="modal" style="max-width: 480px; padding: 24px;">
        <button class="icon-btn close no-print" onclick="document.getElementById('receiptModal').remove()">${I('close')}</button>
        <div class="receipt-paper">
          <div style="text-align: center; margin-bottom: 12px;">
            <h3 style="margin: 0; color: #061e47; font-size: 18px; font-weight: 800;">SmartPark</h3>
            <div style="font-size: 11px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; font-family: Inter, sans-serif;">Intelligent Parking Management System</div>
          </div>
          <div class="receipt-divider"></div>
          <div class="receipt-line"><span>Receipt / Txn ID:</span><b>${data.receiptId}</b></div>
          <div class="receipt-line"><span>Pass Reference:</span><span>${data.reservationId}</span></div>
          <div class="receipt-line"><span>Billed To:</span><span>${data.driverName}</span></div>
          <div class="receipt-line"><span>Timestamp:</span><span>${data.timestamp ? new Date(data.timestamp).toLocaleString() : new Date().toLocaleString()}</span></div>
          <div class="receipt-divider"></div>
          <div class="receipt-line"><span>Parking Facility:</span><b>${data.facility}</b></div>
          <div class="receipt-line"><span>Bay Assigned:</span><b>Slot ${data.slot}</b></div>
          <div class="receipt-line"><span>Vehicle Plate:</span><b>${data.vehicle}</b></div>
          <div class="receipt-line"><span>Schedule & Span:</span><span>${data.schedule}</span></div>
          <div class="receipt-divider"></div>
          <div class="receipt-line"><span>Payment Channel:</span><span>${data.paymentMethod}</span></div>
          <div class="receipt-line"><span>Payment Status:</span><span style="color: #16a34a; font-weight: 700;">${data.paymentStatus}</span></div>
          <div class="receipt-divider"></div>
          <div class="receipt-line total"><span>Total Settled:</span><span>₹${data.totalAmount}</span></div>
          <div class="receipt-divider"></div>
          <p style="text-align: center; font-size: 10px; color: #64748b; margin: 10px 0 0; font-family: Inter, sans-serif;">
            Official system electronic payment record. Verified by SmartPark Database Ledger. No physical ticket required.
          </p>
        </div>

        <div class="form-actions no-print" style="margin-top: 18px; display: flex; gap: 8px; justify-content: flex-end;">
          <button class="btn btn-outline small" id="downloadReceiptBtn">${I('download')} Download TXT</button>
          <button class="btn btn-primary small" onclick="window.print()">${I('printer')} Print Receipt</button>
        </div>
      </div>
    </div>
  `;
  document.body.insertAdjacentHTML('beforeend', modalHtml);
  hydrateIcons();

  const dlBtn = document.getElementById('downloadReceiptBtn');
  if (dlBtn) {
    dlBtn.onclick = () => downloadReceiptText(data);
  }
}

function downloadReceiptText(d) {
  const content = [
    '====================================================',
    '       SMARTPARK INTELLIGENT PARKING SYSTEM         ',
    '             OFFICIAL PARKING RECEIPT               ',
    '====================================================',
    `Receipt / Txn ID   : ${d.receiptId}`,
    `Pass Reference     : ${d.reservationId}`,
    `Timestamp          : ${d.timestamp ? new Date(d.timestamp).toLocaleString() : new Date().toLocaleString()}`,
    `Customer Name      : ${d.driverName}`,
    '----------------------------------------------------',
    `Parking Facility   : ${d.facility}`,
    `Parking Bay        : Slot ${d.slot}`,
    `Vehicle Plate      : ${d.vehicle}`,
    `Schedule & Span    : ${d.schedule}`,
    '----------------------------------------------------',
    `Payment Channel    : ${d.paymentMethod}`,
    `Payment Status     : ${d.paymentStatus}`,
    `Total Settled      : INR ${d.totalAmount}`,
    '====================================================',
    '   System Electronic Record · Verified by SQLite    ',
    '===================================================='
  ].join('\\r\\n');

  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `smartpark-receipt-${d.receiptId}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  toast('Receipt text downloaded!');
}

async function cancelBooking(id) {
  if (!confirm('Are you sure you want to cancel this reservation? The slot will be released.')) return;
  try {
    await fetchAPI(`/reservations/${id}/cancel`, { method: 'POST' });
    toast('Reservation cancelled. Slot has been freed.');
    loadReservations().then(render);
  } catch (err) {
    toast(`Cancellation failed: ${err.message}`);
  }
}

function openRescheduleModal(resId, currentDate, currentTime, currentDuration, lotName, slotCode) {
  let timeVal = '10:00';
  if (currentTime) {
    const match = currentTime.match(/(\d+):(\d+)\s*(AM|PM)?/i);
    if (match) {
      let h = parseInt(match[1]);
      const m = match[2];
      const ampm = match[3]?.toUpperCase();
      if (ampm === 'PM' && h < 12) h += 12;
      if (ampm === 'AM' && h === 12) h = 0;
      timeVal = `${h.toString().padStart(2, '0')}:${m}`;
    }
  }

  const durVal = parseInt(currentDuration) || 2;

  const modalHtml = `
    <div class="modal-backdrop" id="rescheduleModal">
      <div class="modal">
        <button class="icon-btn close" onclick="document.getElementById('rescheduleModal').remove()">${I('close')}</button>
        <div class="feature-icon">${I('clock')}</div>
        <h2>Change Reservation Time</h2>
        <p class="muted">Update arrival schedule or booking duration for <b>${resId}</b> (${lotName || 'Parking'} · Slot ${slotCode || ''}).</p>
        <div class="field mt">
          <label>Arrival Date</label>
          <div class="input-icon">
            ${I('calendar')}
            <input type="date" id="rescheduleDate" value="${today()}">
          </div>
        </div>
        <div class="field mt">
          <label>Arrival Time</label>
          <div class="input-icon">
            ${I('clock')}
            <input type="time" id="rescheduleTime" value="${timeVal}">
          </div>
        </div>
        <div class="field mt">
          <label>Duration</label>
          <select id="rescheduleDuration">
            <option value="1 Hour" ${durVal === 1 ? 'selected' : ''}>1 Hour</option>
            <option value="2 Hours" ${durVal === 2 ? 'selected' : ''}>2 Hours</option>
            <option value="3 Hours" ${durVal === 3 ? 'selected' : ''}>3 Hours</option>
            <option value="4 Hours" ${durVal === 4 ? 'selected' : ''}>4 Hours</option>
            <option value="6 Hours" ${durVal === 6 ? 'selected' : ''}>6 Hours</option>
            <option value="8 Hours" ${durVal === 8 ? 'selected' : ''}>8 Hours</option>
          </select>
        </div>
        ${button('Save New Schedule', `saveReschedule('${resId}')`, 'primary', 'check')}
      </div>
    </div>
  `;
  document.body.insertAdjacentHTML('beforeend', modalHtml);
  hydrateIcons();
}

async function saveReschedule(resId) {
  const d = document.getElementById('rescheduleDate')?.value || today();
  const t = document.getElementById('rescheduleTime')?.value || '10:00';
  const dur = document.getElementById('rescheduleDuration')?.value || '2 Hours';
  const formattedTime = formatTime(t);

  try {
    const res = await fetchAPI(`/reservations/${resId}/time`, {
      method: 'PUT',
      body: JSON.stringify({
        date: d,
        time: formattedTime,
        duration: dur
      })
    });

    document.getElementById('rescheduleModal')?.remove();
    toast(`Schedule updated to ${d} at ${formattedTime} (${dur})!`);
    loadReservations().then(render);
  } catch (err) {
    toast(`Failed to update schedule: ${err.message}`);
  }
}

function reservations() {
  const rs = state.reservations.filter(r => r.status === 'Upcoming' || r.status === 'Active');

  return shell(`
    <div class="section-head">
      <div>
        <h1 class="page-title">My Reservations</h1>
        <p class="subtitle">Active and upcoming parking bookings requiring action or gate check-in.</p>
      </div>
      ${button('New Reservation', "navigate('find')", 'primary', 'plus')}
    </div>

    ${rs.length ? `
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Pass ID</th>
                <th>Facility</th>
                <th>Bay</th>
                <th>Vehicle</th>
                <th>Schedule</th>
                <th>Status</th>
                <th>Tariff</th>
                <th>Gate Action</th>
              </tr>
            </thead>
            <tbody>
              ${rs.map(r => `
                <tr>
                  <td><b>${r.id}</b></td>
                  <td>${r.parking}</td>
                  <td><span class="badge available">${r.slot}</span></td>
                  <td>${r.vehicle}</td>
                  <td>${r.date} · ${r.time} (${r.duration})</td>
                  <td><span class="badge ${r.status === 'Active' ? 'occupied' : 'reserved'}">${r.status === 'Active' ? 'Parked / Active' : 'Upcoming'}</span></td>
                  <td>₹${r.amount} · <span class="badge available">${r.payment || 'Paid'}</span></td>
                  <td>
                    <div style="display: flex; gap: 6px; align-items: center;">
                      <button class="icon-btn small" title="Show QR Ticket" onclick="showQrModal('${r.id}', '${r.parking}', '${r.slot}', '${r.vehicle}')">${I('qr')}</button>
                      <button class="icon-btn small" title="View / Print Receipt" onclick="showReservationReceipt('${r.id}')">${I('printer')}</button>
                      ${r.status === 'Upcoming' ? `
                        <button class="icon-btn small" title="Change Time / Reschedule" onclick="openRescheduleModal('${r.id}', '${r.date}', '${r.time}', '${r.duration}', '${r.parking}', '${r.slot}')">${I('clock')}</button>
                        <button class="icon-btn small" title="Cancel Booking" onclick="cancelBooking('${r.id}')">${I('trash')}</button>
                        <button class="btn btn-primary small" style="padding: 4px 10px; font-size: 12px;" onclick="driverCheckIn('${r.id}')">${I('entry')} Check-in</button>
                      ` : `
                        <button class="btn btn-outline small" style="padding: 4px 10px; font-size: 12px; color: var(--red); border-color: var(--red);" onclick="driverCheckOut('${r.parkingId}', '${r.slot}')">${I('exit')} Checkout</button>
                      `}
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    ` : `
      <div class="card center" style="padding: 45px 20px;">
        <div class="feature-icon" style="margin: 0 auto 14px;">${I('parking')}</div>
        <h2>No Active Reservations</h2>
        <p class="muted" style="max-width: 400px; margin: 0 auto 20px;">You have no active or upcoming parking bookings. Completed and cancelled bookings can be viewed in Parking History.</p>
        ${button('Find & Reserve Parking', "navigate('find')", 'primary', 'search')}
      </div>
    `}
  `);
}

async function driverCheckIn(resId) {
  const r = state.reservations.find(item => item.id === resId);
  if (!r) return;
  toast('Simulating gate arrival & opening barrier...');
  try {
    const res = await fetchAPI('/sessions/check-in', {
      method: 'POST',
      body: JSON.stringify({
        reservationId: r.id,
        vehicleNumber: r.vehicle,
        slotCode: r.slot,
        lotId: r.parkingId
      })
    });
    toast(`Gate barrier opened! Vehicle ${r.vehicle} checked in to Slot ${r.slot}.`);
    await loadReservations();
    render();
  } catch (err) {
    toast(`Check-in failed: ${err.message}`);
  }
}

async function driverCheckOut(lotId, slotCode) {
  toast('Processing gate exit & tariff clearance...');
  try {
    const res = await fetchAPI('/sessions/check-out', {
      method: 'POST',
      body: JSON.stringify({
        lotId,
        slotCode,
        paymentMethod: 'UPI'
      })
    });
    toast(res.message || 'Exit cleared! Barrier lifted. Reservation moved to Parking History.');
    await loadReservations();
    render();
  } catch (err) {
    toast(`Checkout failed: ${err.message}`);
  }
}

function history() {
  const rs = state.reservations.filter(r => r.status === 'Completed' || r.status === 'Cancelled' || r.status === 'Expired');

  return shell(`
    <div class="section-head">
      <div>
        <h1 class="page-title">Parking History</h1>
        <p class="subtitle">Complete audit record of past sessions, completed stays, and cancelled bookings.</p>
      </div>
      ${rs.length ? button('Export History (CSV)', "exportDriverHistory()", 'outline', 'download') : ''}
    </div>

    ${rs.length ? `
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Location</th>
                <th>Slot</th>
                <th>Vehicle</th>
                <th>Time & Duration</th>
                <th>Status</th>
                <th>Settled Tariff</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${rs.map(r => `
                <tr>
                  <td>${r.date}</td>
                  <td>${r.parking}</td>
                  <td>${r.slot}</td>
                  <td>${r.vehicle || 'AP05AB1234'}</td>
                  <td>${r.time || '10:00 AM'} (${r.duration || '2 Hours'})</td>
                  <td><span class="badge ${r.status === 'Completed' ? 'available' : (r.status === 'Cancelled' ? 'occupied' : 'maintenance')}">${r.status}</span></td>
                  <td>₹${r.amount}</td>
                  <td>
                    <div style="display: flex; gap: 6px; align-items: center;">
                      <button class="icon-btn small" title="View Pass" onclick="showQrModal('${r.id}', '${r.parking}', '${r.slot}', '${r.vehicle}')">${I('qr')}</button>
                      <button class="icon-btn small" title="View / Print Receipt" onclick="showReservationReceipt('${r.id}')">${I('printer')}</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    ` : `
      <div class="card center" style="padding: 45px 20px;">
        <div class="feature-icon" style="margin: 0 auto 14px;">${I('clock')}</div>
        <h2>No Parking History Yet</h2>
        <p class="muted" style="max-width: 400px; margin: 0 auto 20px;">Completed sessions, cancelled reservations, and expired passes will appear in this audit log.</p>
        ${button('Find & Reserve Parking', "navigate('find')", 'primary', 'search')}
      </div>
    `}
  `);
}

function vehicles() {
  const vs = state.vehicles;

  return shell(`
    <div class="section-head">
      <div>
        <h1 class="page-title">Registered Vehicles</h1>
        <p class="subtitle">Manage vehicle fleet for automatic tariff application.</p>
      </div>
      ${button('Add Vehicle', "openVehicleModal()", 'primary', 'plus')}
    </div>

    <div class="vehicle-grid">
      ${vs.map(v => `
        <div class="card vehicle-card">
          <div class="vehicle-head">
            <div class="feature-icon">${I(v.type.toLowerCase() === 'bike' ? 'bike' : 'car')}</div>
            ${v.default ? '<span class="badge available">Default</span>' : ''}
          </div>
          <h3>${v.type}</h3>
          <p>${v.number}</p>
          <span class="muted">${v.model || 'Personal Vehicle'}</span>
          <div class="vehicle-actions">
            ${!v.default ? `<button class="btn btn-outline" onclick="setDefaultVehicle('${v.id}')">Set Default</button>` : ''}
            <button class="icon-btn" onclick="removeVehicle('${v.id}')">${I('trash')}</button>
          </div>
        </div>
      `).join('')}
    </div>
  `);
}

async function setDefaultVehicle(id) {
  try {
    await fetchAPI(`/vehicles/${id}/default`, { method: 'PUT' });
    toast('Default vehicle updated.');
    loadVehicles().then(render);
  } catch (err) {
    toast(`Failed to set default: ${err.message}`);
  }
}

async function removeVehicle(id) {
  try {
    await fetchAPI(`/vehicles/${id}`, { method: 'DELETE' });
    toast('Vehicle deleted.');
    loadVehicles().then(render);
  } catch (err) {
    toast(err.message || 'Cannot delete default vehicle.');
  }
}

function openVehicleModal() {
  document.body.insertAdjacentHTML('beforeend', `
    <div class="modal-backdrop" id="modal">
      <div class="modal">
        <button class="icon-btn close" onclick="closeModal()">${I('close')}</button>
        <div class="feature-icon">${I('car')}</div>
        <h2>Add Vehicle</h2>
        <p class="muted">Vehicle type influences strategy-based parking tariff.</p>
        <div class="field mt">
          <label>Vehicle Type</label>
          <select id="newType">
            <option value="Car">Car (Standard Tariff)</option>
            <option value="Bike">Bike (50% Tariff)</option>
            <option value="EV">EV (Electric Charging Bay)</option>
          </select>
        </div>
        <div class="field mt">
          <label>License Plate Number</label>
          <input id="newNumber" placeholder="AP05AB1234">
        </div>
        <div class="field mt">
          <label>Make / Model</label>
          <input id="newModel" placeholder="e.g. Honda City / Activa">
        </div>
        ${button('Add Vehicle', "handleAddVehicle()", 'primary', 'plus')}
      </div>
    </div>
  `);
  hydrateIcons();
}

function closeModal() {
  document.getElementById('modal')?.remove();
}

async function handleAddVehicle() {
  const num = document.getElementById('newNumber')?.value.trim().toUpperCase();
  const type = document.getElementById('newType')?.value;
  const model = document.getElementById('newModel')?.value.trim();

  if (!num) {
    toast('Please enter license plate number.');
    return;
  }

  try {
    await fetchAPI('/vehicles', {
      method: 'POST',
      body: JSON.stringify({ number: num, type, model })
    });
    closeModal();
    toast('Vehicle added successfully.');
    loadVehicles().then(render);
  } catch (err) {
    toast(`Failed to add vehicle: ${err.message}`);
  }
}

function payments() {
  const pms = state.payments;

  return shell(`
    <div class="section-head">
      <div>
        <h1 class="page-title">Payment Receipts</h1>
        <p class="subtitle">Real-time ledger of parking fee transactions.</p>
      </div>
      ${pms.length ? button('Export Ledger (CSV)', "exportPaymentsLedger()", 'outline', 'download') : ''}
    </div>

    <div class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Receipt ID</th>
              <th>Pass Reference</th>
              <th>Payment Gateway</th>
              <th>Amount Settled</th>
              <th>Status</th>
              <th>Timestamp</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${pms.length ? pms.map(p => `
              <tr>
                <td><b>${p.id}</b></td>
                <td>${p.reservationId}</td>
                <td><span class="badge nearest">${p.method}</span></td>
                <td>₹${p.amount}</td>
                <td><span class="badge available">${p.status}</span></td>
                <td>${p.createdAt ? new Date(p.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Recent'}</td>
                <td>
                  <button class="btn btn-outline small" style="padding: 4px 8px; font-size: 11px;" onclick="showPaymentReceipt('${p.id}')">${I('printer')} View Receipt</button>
                </td>
              </tr>
            `).join('') : `<tr><td colspan="7" style="text-align:center; padding: 25px;">No transactions recorded.</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>
  `);
}

let barrierTimer = null;
function setBarrierState(newState) {
  state.barrierState = newState;
  render();
}

function triggerBarrierCycle(autoCloseSeconds = 4) {
  state.barrierState = 'OPEN';
  render();
  clearTimeout(barrierTimer);
  barrierTimer = setTimeout(() => {
    state.barrierState = 'CLOSED';
    render();
  }, autoCloseSeconds * 1000);
}

// ----------------------------------------------------
// Operational Dashboards: Attendant, Manager, Admin
// ----------------------------------------------------
function attendant() {
  const stats = state.systemMetrics?.attendantStats || {
    vehiclesToday: 34, currentOccupancy: 38, availableSlots: 42, todayExits: 17
  };
  const activeSessions = state.activeSessions;
  const vr = state.attendantVerificationResult;

  return shell(`
    <div class="section-head">
      <div>
        <h1 class="page-title">Parking Attendant Terminal</h1>
        <p class="subtitle">Gate barrier verification, check-in, and exit settlement.</p>
      </div>
    </div>

    <div class="stats">
      ${[
        ['car', 'Vehicles Checked-In', stats.vehiclesToday, 'Today across gates'],
        ['parking', 'Active Bays Inside', stats.currentOccupancy, 'Real-time occupancy'],
        ['check', 'Available Bays', stats.availableSlots, 'Ready for entry'],
        ['exit', 'Exits Recorded', stats.todayExits, 'Completed sessions']
      ].map(x => `<div class="card stat-card">
        <div class="stat-icon">${I(x[0])}</div>
        <div>
          <div class="stat-label">${x[1]}</div>
          <div class="stat-value">${x[2]}</div>
          <div class="stat-foot">${x[3]}</div>
        </div>
      </div>`).join('')}
    </div>

    <div class="barrier-widget mt">
      <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 14px; flex-wrap: wrap; gap: 10px;">
        <div>
          <h3 style="margin: 0 0 4px; display: flex; align-items: center; gap: 8px;">
            ${I('shield')} Automated Boom Barrier Gate
            <span class="badge ${state.barrierState === 'OPEN' ? 'available' : 'occupied'}">${state.barrierState || 'CLOSED'}</span>
          </h3>
          <p class="muted" style="font-size: 12px; margin: 0;">
            ⚠️ <b>Software Simulation Mode:</b> Visual animated demonstration of barrier gate logic. No physical IoT/servo hardware connected.
          </p>
        </div>
        <div style="display: flex; gap: 8px;">
          <button class="btn btn-outline small" onclick="setBarrierState('CLOSED')" ${(!state.barrierState || state.barrierState === 'CLOSED') ? 'disabled' : ''}>Manual Close</button>
          <button class="btn btn-primary small" onclick="triggerBarrierCycle(5)" ${(state.barrierState === 'OPEN') ? 'disabled' : ''}>Manual Open (5s Cycle)</button>
        </div>
      </div>

      <div class="barrier-visual">
        <div class="barrier-post">
          <div class="barrier-pivot"></div>
        </div>
        <div class="barrier-arm ${(state.barrierState === 'OPEN') ? 'open' : 'closed'}"></div>
        <div style="position: absolute; right: 20px; top: 15px; font-size: 12px; font-weight: 600; color: var(--muted); background: var(--card); padding: 4px 10px; border-radius: 6px; border: 1px solid var(--line);">
          Barrier Status: <span style="color: ${state.barrierState === 'OPEN' ? 'var(--green)' : 'var(--red)'}; font-weight: 700;">${state.barrierState || 'CLOSED'}</span>
        </div>
      </div>
    </div>

    <div class="card mt">
      <h2>Gate Entry Verification</h2>
      <div class="form-grid mt">
        <div class="field">
          <label>Vehicle License Plate</label>
          <div class="input-icon">
            ${I('car')}
            <input id="attVehicle" placeholder="e.g. AP05AB1234">
          </div>
        </div>
        <div class="field">
          <label>Pass ID (from QR scan)</label>
          <div class="input-icon">
            ${I('qr')}
            <input id="attRes" placeholder="e.g. SP-123456">
          </div>
        </div>
      </div>
      <div class="form-actions mt">
        ${button('Verify Vehicle', "verifyAttendantVehicle()", 'primary', 'check')}
      </div>

      ${vr ? (vr.verified === false ? `
        <div class="verification-box" style="border-left: 4px solid #ef4444; background: rgba(239, 68, 68, 0.08);">
          <div class="verification-header">
            <b style="color: #ef4444;">Verification Failed: Invalid QR Pass</b>
            <span class="badge occupied">${vr.status || 'Rejected'}</span>
          </div>
          <p style="color: #dc2626; margin: 8px 0 0;">${vr.error || 'The scanned QR pass is not valid, cancelled, or expired.'}</p>
        </div>
      ` : `
        <div class="verification-box">
          <div class="verification-header">
            <b>${vr.found ? 'Valid Reservation Found!' : 'Walk-In Vehicle'}</b>
            <span class="badge ${vr.found ? 'available' : 'nearest'}">${vr.status || 'Verified'}</span>
          </div>
          <p class="muted">
            Vehicle: <b>${vr.vehicleNumber}</b> | 
            Assigned Slot: <b>${vr.slotCode || 'Any Available'}</b> | 
            Driver: <b>${vr.driverName || 'Walk-In Customer'}</b>
          </p>
          <div style="margin-top: 10px;">
            ${button(`Check-In Vehicle to Slot ${vr.slotCode || 'auto'}`, `attendantCheckIn('${vr.vehicleNumber}', '${vr.slotCode || 'auto'}', '${vr.reservationId || ''}')`, 'primary', 'entry')}
          </div>
        </div>
      `) : ''}
    </div>

    <div class="card mt">
      <div class="section-head compact">
        <h2>Currently Parked Vehicles</h2>
        ${button('Refresh Live Feed', "loadActiveSessions().then(render)", 'outline', 'refresh')}
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Vehicle Number</th>
              <th>Bay Code</th>
              <th>Entry Time</th>
              <th>Status</th>
              <th>Barrier Action</th>
            </tr>
          </thead>
          <tbody>
            ${activeSessions.length ? activeSessions.map(s => `
              <tr>
                <td><b>${s.vehicle}</b></td>
                <td><span class="badge available">${s.slot}</span></td>
                <td>${s.entry}</td>
                <td><span class="badge occupied">${s.status}</span></td>
                <td>
                  ${button('Record Exit & Free Slot', `attendantCheckOut('${s.slot}')`, 'secondary', 'exit')}
                </td>
              </tr>
            `).join('') : `<tr><td colspan="5" style="text-align:center; padding: 20px;">No vehicles currently parked.</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>
  `);
}

async function verifyAttendantVehicle() {
  const v = document.getElementById('attVehicle')?.value.trim();
  const r = document.getElementById('attRes')?.value.trim();

  if (!v && !r) {
    toast('Enter a license plate or Pass ID.');
    return;
  }

  try {
    const res = await fetchAPI('/sessions/verify', {
      method: 'POST',
      body: JSON.stringify({ vehicleNumber: v, reservationId: r, qrData: r })
    });

    state.attendantVerificationResult = res;
    toast(res.found ? `Reservation verified for ${res.vehicleNumber}` : `Vehicle ${res.vehicleNumber} verified for walk-in`);
    render();
  } catch (err) {
    state.attendantVerificationResult = { found: false, verified: false, error: err.message };
    toast(`Verification error: ${err.message}`);
    render();
  }
}

async function attendantCheckIn(vNum, slotCode, resId) {
  try {
    await fetchAPI('/sessions/check-in', {
      method: 'POST',
      body: JSON.stringify({
        lotId: state.selectedParking ? state.selectedParking.id : 'central',
        slotCode,
        vehicleNumber: vNum,
        reservationId: resId || null
      })
    });

    state.attendantVerificationResult = null;
    toast(`Vehicle ${vNum} checked in to slot ${slotCode}. Barrier lifted!`);
    triggerBarrierCycle(4);
    loadActiveSessions().then(render);
  } catch (err) {
    toast(`Check-in failed: ${err.message}`);
  }
}

async function attendantCheckOut(slotCode) {
  try {
    const res = await fetchAPI('/sessions/check-out', {
      method: 'POST',
      body: JSON.stringify({
        lotId: state.selectedParking ? state.selectedParking.id : 'central',
        slotCode
      })
    });

    toast(res.message || `Exit recorded for slot ${slotCode}. Barrier lifted!`);
    triggerBarrierCycle(4);
    loadActiveSessions().then(render);
  } catch (err) {
    toast(`Check-out failed: ${err.message}`);
  }
}

function manager() {
  const metrics = state.systemMetrics || {
    totalSlots: 240, availableSlots: 95, occupiedSlots: 103, reservedSlots: 42,
    weeklyUtilization: [45, 60, 72, 58, 84, 68, 78]
  };

  return shell(`
    <div class="section-head">
      <div>
        <h1 class="page-title">Parking Facility Manager</h1>
        <p class="subtitle">Operational analytics, slot lifecycle control, and facility configuration.</p>
      </div>
      <div style="display: flex; gap: 8px;">
        ${button('Export Facilities', "exportFacilityReport()", 'outline', 'download')}
        ${button('Add Parking Facility', "openAddLotModal()", 'primary', 'plus')}
      </div>
    </div>

    <div class="stats">
      ${[
        ['parking', 'Total Monitored Bays', metrics.totalSlots, 'Across facilities'],
        ['check', 'Available Bays', metrics.availableSlots, 'Live capacity'],
        ['car', 'Occupied Bays', metrics.occupiedSlots, 'Active sessions'],
        ['calendar', 'Reserved Bays', metrics.reservedSlots, 'Locked by drivers']
      ].map(x => `<div class="card stat-card">
        <div class="stat-icon">${I(x[0])}</div>
        <div>
          <div class="stat-label">${x[1]}</div>
          <div class="stat-value">${x[2]}</div>
          <div class="stat-foot">${x[3]}</div>
        </div>
      </div>`).join('')}
    </div>

    <div class="grid two mt">
      <div class="card">
        <div class="section-head compact">
          <h2>Active Facilities</h2>
          ${button('Configure Slots', "navigate('find')", 'outline', 'list')}
        </div>
        <div class="parking-list">
          ${PARKINGS.map(p => `
            <div class="parking-row">
              <div class="row-icon">${I('parking')}</div>
              <div class="row-main">
                <b>${p.name}</b>
                <span>${p.total} bays · ${p.available} available · Rate: ₹${p.price}/hr</span>
              </div>
              <button class="btn btn-secondary small" onclick="openParking('${p.id}')">Manage Bays ${I('chevron')}</button>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="card">
        <div class="section-head compact">
          <h2>Weekly Occupancy Index (%)</h2>
          ${I('chart')}
        </div>
        <div class="chart">
          ${(metrics.weeklyUtilization || [45, 60, 72, 58, 84, 68, 78]).map(v => `
            <div class="bar" style="height:${v}%" title="${v}% Occupancy"></div>
          `).join('')}
        </div>
        <div class="chart-labels">
          ${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(x => `<span>${x}</span>`).join('')}
        </div>
      </div>
    </div>
  `);
}

function openAddLotModal() {
  document.body.insertAdjacentHTML('beforeend', `
    <div class="modal-backdrop" id="lotModal">
      <div class="modal">
        <button class="icon-btn close" onclick="document.getElementById('lotModal').remove()">${I('close')}</button>
        <div class="feature-icon">${I('building')}</div>
        <h2>Add Parking Facility</h2>
        <p class="muted">Creates facility record with 20 auto-generated slots.</p>
        <div class="field mt"><label>Facility Name</label><input id="lotName" placeholder="e.g. Metro Station Parking"></div>
        <div class="field mt"><label>Address / Zone</label><input id="lotAddress" placeholder="e.g. Station Road, North Wing"></div>
        <div class="field mt"><label>Hourly Rate (₹)</label><input id="lotRate" type="number" value="25"></div>
        ${button('Create Facility', "handleCreateLot()", 'primary', 'plus')}
      </div>
    </div>
  `);
  hydrateIcons();
}

async function handleCreateLot() {
  const name = document.getElementById('lotName')?.value.trim();
  const address = document.getElementById('lotAddress')?.value.trim();
  const rate = parseFloat(document.getElementById('lotRate')?.value) || 25;

  if (!name || !address) {
    toast('Name and address are required.');
    return;
  }

  try {
    await fetchAPI('/parkings', {
      method: 'POST',
      body: JSON.stringify({ name, address, hourly_rate: rate, total_slots: 20 })
    });
    document.getElementById('lotModal')?.remove();
    toast('Facility created successfully!');
    loadParkings().then(render);
  } catch (err) {
    toast(`Failed to create facility: ${err.message}`);
  }
}

function admin() {
  const m = state.systemMetrics || {
    totalUsers: 120, totalVehicles: 86, activeReservations: 18, totalRevenue: 12480, occupancyRate: 61, activeLotsCount: 3
  };
  const users = state.adminUsers;

  return shell(`
    <div class="section-head">
      <div>
        <h1 class="page-title">System Administrator</h1>
        <p class="subtitle">Platform governance, user access management, and audit logs.</p>
      </div>
      ${button('Export System Audit', "exportAudit()", 'primary', 'download')}
    </div>

    <div class="stats">
      ${[
        ['users', 'Registered Users', m.totalUsers, 'Accounts in DB'],
        ['car', 'Fleet Vehicles', m.totalVehicles, 'Registered plates'],
        ['calendar', 'Active Bookings', m.activeReservations, 'Current reservations'],
        ['wallet', 'Total Revenue', `₹${m.totalRevenue}`, 'Settled payments']
      ].map(x => `<div class="card stat-card">
        <div class="stat-icon">${I(x[0])}</div>
        <div>
          <div class="stat-label">${x[1]}</div>
          <div class="stat-value">${x[2]}</div>
          <div class="stat-foot">${x[3]}</div>
        </div>
      </div>`).join('')}
    </div>

    <div class="grid two mt">
      <div class="card">
        <h2>User Governance & Role Assignment</h2>
        <div class="table-wrap mt">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Change Role</th>
              </tr>
            </thead>
            <tbody>
              ${users.map(u => `
                <tr>
                  <td>
                    <b>${u.name}</b><br>
                    <small style="color:var(--muted);">${u.email}</small>
                  </td>
                  <td><span class="badge ${u.role === 'admin' ? 'reserved' : 'available'}">${u.role}</span></td>
                  <td>
                    <select onchange="updateUserRole(${u.id}, this.value)">
                      <option value="driver" ${u.role === 'driver' ? 'selected' : ''}>Driver</option>
                      <option value="attendant" ${u.role === 'attendant' ? 'selected' : ''}>Attendant</option>
                      <option value="manager" ${u.role === 'manager' ? 'selected' : ''}>Manager</option>
                      <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option>
                    </select>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <h2>System Telemetry</h2>
        <div class="overview-line">
          <span>Active Reservations</span><b>${m.activeReservations}</b>
        </div>
        <div class="overview-line">
          <span>Overall Bay Occupancy</span><b>${m.occupancyRate}%</b>
        </div>
        <div class="progress">
          <span style="width: ${m.occupancyRate}%;"></span>
        </div>
        <div class="overview-line">
          <span>Connected Parking Facilities</span><b>${m.activeLotsCount}</b>
        </div>
        <div class="overview-line">
          <span>WebSocket Real-Time Engine</span><b style="color: #16a34a;">Active (Port 5000)</b>
        </div>
        <div class="overview-line">
          <span>Database Engine</span><b>SQLite3 (Native WAL Mode)</b>
        </div>
      </div>
    </div>
  `);
}

async function updateUserRole(userId, newRole) {
  try {
    await fetchAPI(`/admin/users/${userId}/role`, {
      method: 'PUT',
      body: JSON.stringify({ role: newRole })
    });
    toast(`User role updated to ${newRole}`);
  } catch (err) {
    toast(`Failed to update role: ${err.message}`);
  }
}

function downloadCSV(filename, headers, rows) {
  const escapeCell = (val) => {
    if (val === null || val === undefined) return '""';
    const str = String(val).replace(/"/g, '""');
    return `"${str}"`;
  };

  const csvContent = [
    headers.map(escapeCell).join(','),
    ...rows.map(row => row.map(escapeCell).join(','))
  ].join('\r\n');

  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function downloadJSON(filename, data) {
  const jsonContent = JSON.stringify(data, null, 2);
  const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function triggerAdminExport(type, format) {
  toast(`Generating ${type.toUpperCase()} export (${format.toUpperCase()})...`);
  try {
    const res = await fetch(`${API_BASE}/admin/export?type=${type}&format=${format}`, {
      headers: {
        'Authorization': `Bearer ${state.token}`
      }
    });

    if (!res.ok) {
      throw new Error(`Export failed with HTTP ${res.status}`);
    }

    const timestamp = today();
    if (format === 'csv') {
      const text = await res.text();
      const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `smartpark-${type}-${timestamp}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } else {
      const data = await res.json();
      downloadJSON(`smartpark-${type}-${timestamp}.json`, data);
    }

    toast(`Export completed: smartpark-${type}-${timestamp}.${format}`);
    closeExportModal();
  } catch (err) {
    toast(`Export error: ${err.message}`);
  }
}

function openExportModal() {
  const modalHtml = `
    <div class="modal-backdrop" id="exportModal">
      <div class="modal" style="max-width: 500px;">
        <button class="icon-btn close" onclick="closeExportModal()">${I('close')}</button>
        <div class="feature-icon">${I('download')}</div>
        <h2>Export System Data & Audit Trail</h2>
        <p class="muted">Generate authenticated reports directly from the SQLite database.</p>

        <div class="field mt">
          <label>Data Domain</label>
          <select id="exportDomain">
            <option value="audit">System Audit Logs (Actor Actions & Telemetry)</option>
            <option value="reservations">Reservations Ledger (Driver Bookings & States)</option>
            <option value="payments">Financial Payments Ledger (Transactions & Gateway)</option>
            <option value="sessions">Physical Parking Sessions (Gate Entry/Exit Logs)</option>
            <option value="full">Complete System Archive (All Entities & Settings)</option>
          </select>
        </div>

        <div class="field mt">
          <label>File Format</label>
          <select id="exportFormat">
            <option value="csv">CSV Spreadsheet (Excel / Google Sheets / Calc)</option>
            <option value="json">JSON Structured Document (Full Data Schema)</option>
          </select>
        </div>

        <div style="display: flex; gap: 10px; margin-top: 20px;">
          <button class="btn btn-outline" style="flex: 1;" onclick="triggerAdminExport('audit', 'csv')">${I('download')} Quick Audit CSV</button>
          <button class="btn btn-primary" style="flex: 1;" onclick="handleCustomExport()">${I('download')} Download Export</button>
        </div>
      </div>
    </div>
  `;
  document.body.insertAdjacentHTML('beforeend', modalHtml);
  hydrateIcons();
}

function closeExportModal() {
  document.getElementById('exportModal')?.remove();
}

function handleCustomExport() {
  const domain = document.getElementById('exportDomain')?.value || 'audit';
  const format = document.getElementById('exportFormat')?.value || 'csv';
  triggerAdminExport(domain, format);
}

function exportAudit() {
  openExportModal();
}

function exportDriverHistory() {
  const rs = state.reservations || [];
  if (!rs.length) {
    toast('No reservation records found to export.');
    return;
  }
  const headers = ['Pass ID', 'Facility', 'Slot', 'Vehicle', 'Date', 'Time', 'Duration', 'Amount (INR)', 'Status', 'Payment Status', 'Created At'];
  const rows = rs.map(r => [
    r.id,
    r.parking,
    r.slot,
    r.vehicle,
    r.date,
    r.time,
    r.duration,
    r.amount,
    r.status,
    r.payment || 'Paid',
    r.createdAt || r.date
  ]);
  downloadCSV(`smartpark-driver-history-${today()}.csv`, headers, rows);
  toast('Driver parking history exported as CSV!');
}

function exportPaymentsLedger() {
  const pms = state.payments || [];
  if (!pms.length) {
    toast('No payment transactions recorded to export.');
    return;
  }
  const headers = ['Receipt ID', 'Pass Reference', 'Payment Gateway', 'Amount Settled (INR)', 'Status', 'Timestamp'];
  const rows = pms.map(p => [
    p.id,
    p.reservationId,
    p.method,
    p.amount,
    p.status,
    p.createdAt ? new Date(p.createdAt).toLocaleString() : 'Recent'
  ]);
  downloadCSV(`smartpark-payments-ledger-${today()}.csv`, headers, rows);
  toast('Payment ledger exported as CSV!');
}

function exportFacilityReport() {
  if (!PARKINGS || !PARKINGS.length) {
    toast('No facility data available.');
    return;
  }
  const headers = ['Facility ID', 'Facility Name', 'Address', 'Total Bays', 'Available Bays', 'Occupied/Reserved', 'Base Hourly Rate (INR)'];
  const rows = PARKINGS.map(p => [
    p.id,
    p.name,
    p.address,
    p.total,
    p.available,
    (p.total - p.available),
    p.price
  ]);
  downloadCSV(`smartpark-facilities-report-${today()}.csv`, headers, rows);
  toast('Facility occupancy report exported as CSV!');
}

function profile() {
  const u = state.user || { name: 'Sriram', email: 'demo@smartpark.local', phone: '+91 90000 00000' };

  return shell(`
    <div class="section-head">
      <div>
        <h1 class="page-title">Profile Settings</h1>
        <p class="subtitle">Manage credentials and linked account information.</p>
      </div>
    </div>

    <div class="card profile-card">
      <div class="profile-head">
        <div class="avatar large">${(u.name || 'SR').slice(0, 2).toUpperCase()}</div>
        <div>
          <h2>${u.name}</h2>
          <p>${u.role ? (u.role[0].toUpperCase() + u.role.slice(1)) : 'Driver'} · SmartPark Account</p>
        </div>
      </div>

      <div class="form-grid">
        <div class="field">
          <label>Full Name</label>
          <input id="profileName" value="${u.name}">
        </div>
        <div class="field">
          <label>Email Address</label>
          <input value="${u.email}" readonly>
        </div>
        <div class="field">
          <label>Phone Number</label>
          <input id="profilePhone" value="${u.phone || '+91 90000 00000'}">
        </div>
        <div class="field">
          <label>Account Role</label>
          <input value="${u.role || 'driver'}" readonly>
        </div>
      </div>
      ${button('Save Changes', "saveProfile()", 'primary', 'check')}
    </div>
  `);
}

async function saveProfile() {
  const name = document.getElementById('profileName')?.value;
  const phone = document.getElementById('profilePhone')?.value;

  try {
    const res = await fetchAPI('/auth/profile', {
      method: 'PUT',
      body: JSON.stringify({ name, phone })
    });

    state.user = res.user;
    localStorage.setItem('sp_user', JSON.stringify(res.user));
    toast('Profile updated successfully.');
    render();
  } catch (err) {
    toast(`Failed to update profile: ${err.message}`);
  }
}

// ----------------------------------------------------
// Map Initializer
// ----------------------------------------------------
function initMap() {
  setTimeout(() => {
    const el = document.getElementById('map');
    if (!el || !window.maplibregl) return;

    try {
      const center = state.userLocation ? [state.userLocation.lng, state.userLocation.lat] : [81.7855, 16.955];
      const map = new maplibregl.Map({
        container: 'map',
        style: 'https://tiles.openfreemap.org/styles/liberty',
        center,
        zoom: 14
      });

      map.addControl(new maplibregl.NavigationControl(), 'top-right');

      PARKINGS.forEach(p => {
        const near = state.userLocation && nearestAvailable()?.id === p.id;
        const popup = new maplibregl.Popup({ offset: 24 }).setHTML(`
          <div class="popup">
            <b>${p.name}</b>
            <span>${state.userLocation ? formatDistance(p.distanceKm) : p.address}</span>
            <span><b>${p.available}</b> bays open · ₹${p.price}/hr</span>
            <button onclick="openParking('${p.id}')">Select Bay</button>
          </div>
        `);

        new maplibregl.Marker({ color: near ? '#16a34a' : '#1f4591' })
          .setLngLat([p.lng, p.lat])
          .setPopup(popup)
          .addTo(map);
      });

      if (state.userLocation) {
        new maplibregl.Marker({ color: '#061e47' })
          .setLngLat([state.userLocation.lng, state.userLocation.lat])
          .setPopup(new maplibregl.Popup().setText('Current Location'))
          .addTo(map);
      }
    } catch (e) {
      el.innerHTML = `
        <div class="map-fallback">
          ${I('map')}
          <b>Map Preview Offline</b>
          <span>Check network connectivity. Live facility slots remain fully interactive below.</span>
        </div>
      `;
      hydrateIcons();
    }
  }, 150);
}

// ----------------------------------------------------
// Root Render Function
// ----------------------------------------------------
function render() {
  applyTheme();
  const views = {
    landing, login, dashboard, find, slots: slotsPage, confirm: confirmPage,
    payment, success, reservations, history, vehicles, payments,
    attendant, manager, admin, profile
  };

  const appEl = document.getElementById('app');
  if (appEl) {
    appEl.innerHTML = (views[state.page] || landing)();
  }
  hydrateIcons();
  updateLiveBadge();

  if (state.page === 'find') {
    initMap();
  }
}

// ----------------------------------------------------
// Initialization
// ----------------------------------------------------
async function initSession() {
  applyTheme();
  connectWebSocket();
  render();

  // If no token stored, authenticate as default demo driver
  if (!state.token) {
    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'demo@smartpark.local', password: 'smartpark' })
      });
      const data = await res.json();
      if (data && data.token) {
        state.token = data.token;
        state.user = data.user;
        state.role = data.user.role;
        localStorage.setItem('sp_token', data.token);
        localStorage.setItem('sp_user', JSON.stringify(data.user));
        localStorage.setItem('sp_role', data.user.role);
      }
    } catch (e) {
      console.warn('Initial demo login fallback');
    }
  }

  await Promise.all([loadParkings(), loadVehicles(), loadReservations()]);
  render();
}

initSession();
