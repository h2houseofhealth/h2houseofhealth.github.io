'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');
const jwt = require('jsonwebtoken');

let passed = 0;
function ok(message) {
  passed += 1;
  console.log(`  ✓ ${message}`);
}

function readJwtSecret() {
  let jwtSecret = process.env.JWT_SECRET || 'dev_super_secret_change_me';
  const envPath = path.join(__dirname, '../booking/.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*JWT_SECRET\s*=\s*(.+)\s*$/);
      if (m) jwtSecret = m[1].replace(/^['"]|['"]$/g, '').trim();
    }
  }
  return jwtSecret;
}

function httpGet(port, reqPath, token = '') {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method: 'GET',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let data = null;
          try {
            data = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode, text, data });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

function extractFunctionSource(src, fnName) {
  const sig = `\nfunction ${fnName}(`;
  const idx = src.indexOf(sig);
  const start = idx >= 0 ? idx + 1 : src.indexOf(`function ${fnName}(`);
  assert(start >= 0, `Could not find function ${fnName}( in booking/app.js`);
  const endMarker = '\n}';
  const endIdx = src.indexOf(endMarker, start);
  assert(endIdx >= 0, `Could not find closing brace for ${fnName}`);
  return src.slice(start, endIdx + endMarker.length);
}

async function run() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'h2-session-track-'));
  const dataDir = path.join(tempRoot, 'data');
  const uploadsDir = path.join(tempRoot, 'uploads');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });

  const testPort = 3297;
  let serverProc = null;
  let serverLogs = '';

  try {
    let listeningPort = testPort;
    serverProc = spawn('node', ['booking/server.js'], {
      cwd: path.resolve(__dirname, '..'),
      env: {
        ...process.env,
        PORT: String(testPort),
        DATA_DIR: dataDir,
        UPLOADS_DIR: uploadsDir,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    serverProc.stdout.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      serverLogs += text;
      const m = text.match(/Server listening on http:\/\/[^:]+:(\d+)/);
      if (m) listeningPort = Number(m[1]);
    });
    serverProc.stderr.on('data', (chunk) => {
      serverLogs += chunk.toString('utf8');
    });

    // Wait for /health 200
    let booted = false;
    for (let i = 0; i < 80; i += 1) {
      try {
        const res = await httpGet(listeningPort, '/health');
        if (res.status === 200) {
          booted = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    assert(booted, `Server failed to boot with isolated DATA_DIR. Logs:\n${serverLogs}`);
    const activePort = listeningPort;
    ok(`Booted booking/server.js cleanly on port ${activePort} against isolated SQLite DB`);

    const dbPath = path.join(dataDir, 'booking.db');
    const db = new Database(dbPath);
    const adminRow = db.prepare("SELECT id, email, role FROM users WHERE LOWER(role) = 'admin' LIMIT 1").get();
    assert(adminRow, 'Seeded admin user exists');

    const insertUser = db.prepare(`
      INSERT INTO users (name, email, mobile, password_hash, role, membership_status, membership_plan, membership_started_at, membership_expires_at, membership_people_count, created_at)
      VALUES (?, ?, ?, 'hash', 'user', ?, ?, ?, ?, ?, datetime('now'))
    `);

    // 1. Paid Hydrogen customer with active membership (2 member H2 + 1 top-up H2 = 3 bookings -> appears once!)
    const uPaidHydrogenId = Number(
      insertUser.run(
        'Kavya Nair',
        'kavya.nair@gmail.com',
        '9811110001',
        'active',
        'h2_single',
        '2026-11-01T00:00:00.000Z',
        '2027-02-01T00:00:00.000Z',
        1
      ).lastInsertRowid
    );

    // 2. Unpaid/upcoming IV Therapy customer (confirmed / booked awaiting payment)
    const uUnpaidTherapyId = Number(
      insertUser.run('Rohan Verma', 'rohan.verma@gmail.com', '9811110002', 'inactive', null, null, null, null).lastInsertRowid
    );

    // 3. Merch-only customer (0 session bookings, 1 paid merch order)
    const uMerchOnlyId = Number(
      insertUser.run('Neha Merchant', 'neha.merch@gmail.com', '9811110003', 'inactive', null, null, null, null).lastInsertRowid
    );
    db.prepare(`
      INSERT INTO merch_orders (order_number, customer_user_id, customer_name, customer_email, customer_phone, status, subtotal, gst_amount, total_amount, payment_method, payment_status, created_at, updated_at)
      VALUES ('HM-ST-001', ?, 'Neha Merchant', 'neha.merch@gmail.com', '9811110003', 'shipped', 2299000, 0, 2299000, 'online', 'paid', datetime('now'), datetime('now'))
    `).run(uMerchOnlyId);

    // 4. Registration-only customer (0 bookings)
    const uRegOnlyId = Number(
      insertUser.run('Vikram Signup', 'vikram.signup@gmail.com', '9811110004', 'inactive', null, null, null, null).lastInsertRowid
    );

    // 5. Membership-only customer (active plan + paid membership order, 0 bookings)
    const uMemberOnlyId = Number(
      insertUser.run(
        'Meera MemberOnly',
        'meera.member@gmail.com',
        '9811110005',
        'active',
        'h2_single',
        '2026-11-15T00:00:00.000Z',
        '2027-02-15T00:00:00.000Z',
        1
      ).lastInsertRowid
    );
    db.prepare(`
      INSERT INTO membership_payment_orders (order_id, user_id, plan_id, people_count, amount_paise, status, paid_at, created_at)
      VALUES ('order_mem_only_1', ?, 'h2_single', 1, 8400000, 'paid', datetime('now'), datetime('now'))
    `).run(uMemberOnlyId);

    // 6. Cancelled-only customer
    const uCancelledOnlyId = Number(
      insertUser.run('Arjun Cancelled', 'arjun.cancel@gmail.com', '9811110006', 'inactive', null, null, null, null).lastInsertRowid
    );

    // 7. Abandoned checkout hold customer (> 10 minutes old, pending + unpaid)
    const uAbandonedHoldId = Number(
      insertUser.run('Pooja Abandoned', 'pooja.hold@gmail.com', '9811110007', 'inactive', null, null, null, null).lastInsertRowid
    );

    // 8. Internal test accounts (with paid booking AND ₹1 smoke booking)
    const uInternalTestId = Number(
      insertUser.run('QA Test User', 'qa.test@example.com', '9811110008', 'inactive', null, null, null, null).lastInsertRowid
    );

    // 9. Membership-service-only customer (only 'Lab Tests' which is membershipOnly, not therapy/session)
    const uMembershipPerkOnlyId = Number(
      insertUser.run('Sonia LabOnly', 'sonia.lab@gmail.com', '9811110009', 'active', 'h2_single', '2026-11-15T00:00:00.000Z', '2027-02-15T00:00:00.000Z', 1).lastInsertRowid
    );

    // Placeholder guest owner user
    const uGuestOwnerId = Number(
      insertUser.run('Guest Booking', 'guest-bookings@h2hbooking.local', null, 'inactive', null, null, null, null).lastInsertRowid
    );

    const insertBooking = db.prepare(`
      INSERT INTO bookings (
        user_id, client_name, client_email, client_phone, service_name,
        booking_date, booking_time, assigned_staff, status, payment_status,
        payment_reference, paid_amount_paise, is_topup_session,
        guest_name, guest_email, guest_phone, booking_type, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'H2 House Of Health', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const futureDate = '2026-12-20';
    const pastDate = '2026-11-20';

    // Kavya bookings: 1 completed member H2, 1 upcoming booked member H2, 1 paid top-up H2
    insertBooking.run(uPaidHydrogenId, 'Kavya Nair', 'kavya.nair@gmail.com', '9811110001', 'H2 Single Session', pastDate, '10:00', 'completed', 'paid', 'membership', 0, 0, null, null, null, 'registered', '2026-11-20 09:00:00');
    insertBooking.run(uPaidHydrogenId, 'Kavya Nair', 'kavya.nair@gmail.com', '9811110001', 'H2 Single Session', futureDate, '11:00', 'booked', 'paid', 'membership', 0, 0, null, null, null, 'registered', '2026-12-01 10:00:00');
    insertBooking.run(uPaidHydrogenId, 'Kavya Nair', 'kavya.nair@gmail.com', '9811110001', 'H2 Single Session', futureDate, '12:00', 'booked', 'paid', 'buy_extra', 480000, 1, null, null, null, 'registered', '2026-12-02 10:00:00');

    // Rohan: valid upcoming unpaid IV Therapy booking
    insertBooking.run(uUnpaidTherapyId, 'Rohan Verma', 'rohan.verma@gmail.com', '9811110002', 'Gym Hero', futureDate, '14:00', 'booked', 'unpaid', null, null, 0, null, null, null, 'registered', '2026-12-02 11:00:00');

    // Arjun: cancelled booking only
    insertBooking.run(uCancelledOnlyId, 'Arjun Cancelled', 'arjun.cancel@gmail.com', '9811110006', 'H2 Single Session', futureDate, '15:00', 'cancelled', 'paid', 'pay_cancel_1', 950000, 0, null, null, null, 'registered', '2026-12-02 12:00:00');

    // Pooja: abandoned checkout hold (2 hours old, pending + unpaid)
    const expiredHoldTs = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    insertBooking.run(uAbandonedHoldId, 'Pooja Abandoned', 'pooja.hold@gmail.com', '9811110007', 'Demo Session', futureDate, '16:00', 'pending', 'unpaid', null, null, 0, null, null, null, 'registered', expiredHoldTs);

    // QA Test User: internal test booking
    insertBooking.run(uInternalTestId, 'QA Test User', 'qa.test@example.com', '9811110008', 'H2 Single Session', futureDate, '17:00', 'booked', 'paid', 'pay_test_001', 100, 0, null, null, null, 'registered', '2026-12-02 12:30:00');

    // Sonia: membership perk only ('Lab Tests')
    insertBooking.run(uMembershipPerkOnlyId, 'Sonia LabOnly', 'sonia.lab@gmail.com', '9811110009', 'Lab Tests', futureDate, '10:00', 'booked', 'paid', 'membership', 0, 0, null, null, null, 'registered', '2026-12-02 13:00:00');

    // Genuine unlinked Guest 1 (2 bookings with same email -> must collapse into 1 Anita Rao card!)
    insertBooking.run(uGuestOwnerId, 'Anita Rao', 'anita.rao@gmail.com', '9822220001', 'Demo Session', futureDate, '13:00', 'booked', 'paid', 'pay_guest_1', 400000, 0, 'Anita Rao', 'anita.rao@gmail.com', '9822220001', 'guest', '2026-12-02 14:00:00');
    insertBooking.run(uGuestOwnerId, 'Anita Rao', 'anita.rao@gmail.com', '9822220001', 'Recharge', futureDate, '14:00', 'confirmed', 'payment_pending', null, null, 0, 'Anita Rao', 'anita.rao@gmail.com', '9822220001', 'guest', '2026-12-02 14:15:00');

    // Genuine unlinked Guest 2 (different person under same guestOwnerId -> separate card, never merged with Anita!)
    insertBooking.run(uGuestOwnerId, 'Devika Menon', 'devika.menon@gmail.com', '9822220002', 'Focus', futureDate, '15:00', 'booked', 'unpaid', null, null, 0, 'Devika Menon', 'devika.menon@gmail.com', '9822220002', 'guest', '2026-12-02 15:00:00');

    // Guest booking that IS an abandoned hold (expired) -> must NOT appear!
    insertBooking.run(uGuestOwnerId, 'Abandoned Guest', 'abandoned.guest@gmail.com', '9822220003', 'Demo Session', futureDate, '18:00', 'pending', 'payment_pending', null, null, 0, 'Abandoned Guest', 'abandoned.guest@gmail.com', '9822220003', 'guest', expiredHoldTs);

    // Guest booking that IS a test account -> must NOT appear!
    insertBooking.run(uGuestOwnerId, 'Test Guest', 'guest.test@example.com', '9822220004', 'Demo Session', futureDate, '19:00', 'booked', 'paid', 'pay_test_guest', 400000, 0, 'Test Guest', 'guest.test@example.com', '9822220004', 'guest', '2026-12-02 16:00:00');

    db.close();

    const jwtSecret = readJwtSecret();
    const adminToken = jwt.sign(
      { sub: adminRow.id, id: adminRow.id, email: adminRow.email, role: 'admin' },
      jwtSecret,
      { expiresIn: '10m' }
    );
    const nonAdminToken = jwt.sign(
      { sub: uPaidHydrogenId, id: uPaidHydrogenId, email: 'kavya.nair@gmail.com', role: 'user' },
      jwtSecret,
      { expiresIn: '10m' }
    );

    // Auth check on new endpoint
    const unauthRes = await httpGet(activePort, '/api/admin/session-tracking/users');
    assert.strictEqual(unauthRes.status, 401);
    const userRes = await httpGet(activePort, '/api/admin/session-tracking/users', nonAdminToken);
    assert.strictEqual(userRes.status, 403);
    ok('GET /api/admin/session-tracking/users enforces requireAuth + requireAdmin (401 / 403)');

    // Fetch Session Tracking users, /api/admin/users, and /api/bookings
    const stRes = await httpGet(activePort, '/api/admin/session-tracking/users', adminToken);
    assert.strictEqual(stRes.status, 200);
    const stUsers = stRes.data.users;

    const legacyUsersRes = await httpGet(activePort, '/api/admin/users', adminToken);
    assert.strictEqual(legacyUsersRes.status, 200);
    const legacyUsers = legacyUsersRes.data.users;

    const legacySearchRes = await httpGet(activePort, '/api/admin/users?search=neha.merch', adminToken);
    assert.strictEqual(legacySearchRes.status, 200);
    assert.strictEqual(legacySearchRes.data.users.length, 1, 'Calendar/Discount lookup must still find merch-only users in /api/admin/users');

    const bookingsRes = await httpGet(activePort, '/api/bookings', adminToken);
    assert.strictEqual(bookingsRes.status, 200);
    const allBookings = bookingsRes.data.bookings;

    // Verify exact Session Tracking inclusion/exclusion
    const stNames = stUsers.map((u) => u.name);
    assert.strictEqual(stUsers.length, 4, `Expected exact 4 eligible Session Tracking customers, got ${stUsers.length}: ${JSON.stringify(stNames)}`);

    const kavyaEntry = stUsers.find((u) => u.email === 'kavya.nair@gmail.com');
    const rohanEntry = stUsers.find((u) => u.email === 'rohan.verma@gmail.com');
    const anitaEntry = stUsers.find((u) => u.email === 'anita.rao@gmail.com');
    const devikaEntry = stUsers.find((u) => u.email === 'devika.menon@gmail.com');

    assert(kavyaEntry && kavyaEntry.id === uPaidHydrogenId, 'Paid Hydrogen customer included');
    assert.strictEqual(kavyaEntry.bookingIds.length, 3, 'Customer with multiple bookings appears once with all 3 bookingIds');
    assert.strictEqual(kavyaEntry.membershipStartedAt, '2026-11-01T00:00:00.000Z', 'Includes membershipStartedAt for membership calculations');
    ok('Cases 1 & 9: Paid Hydrogen customer with multiple bookings appears once with membershipStartedAt');

    assert(rohanEntry && rohanEntry.id === uUnpaidTherapyId, 'Customer with valid unpaid/upcoming therapy booking included');
    assert.strictEqual(rohanEntry.bookingIds.length, 1);
    ok('Case 2: Customer with valid unpaid/upcoming therapy booking qualifies');

    assert(!stUsers.some((u) => u.email === 'neha.merch@gmail.com'), 'Merch-only user excluded');
    assert(!stUsers.some((u) => u.email === 'vikram.signup@gmail.com'), 'Registration-only user excluded');
    assert(!stUsers.some((u) => u.email === 'meera.member@gmail.com'), 'Membership-only user with 0 bookings excluded');
    assert(!stUsers.some((u) => u.email === 'sonia.lab@gmail.com'), 'Membership-perk-only (Lab Tests) user excluded');
    assert(!stUsers.some((u) => u.email === 'arjun.cancel@gmail.com'), 'Cancelled-only user excluded');
    assert(!stUsers.some((u) => u.email === 'pooja.hold@gmail.com'), 'Abandoned checkout hold excluded');
    assert(!stUsers.some((u) => u.email === 'qa.test@example.com'), 'Internal test account excluded');
    assert(!stUsers.some((u) => u.email === 'guest-bookings@h2hbooking.local' || u.name === 'Guest Booking'), 'Synthetic Guest Booking placeholder excluded');
    assert(!stUsers.some((u) => u.email === 'abandoned.guest@gmail.com'), 'Expired guest hold excluded');
    assert(!stUsers.some((u) => u.email === 'guest.test@example.com'), 'Test guest booking excluded');
    ok('Cases 3-7 & Internal Tests: Merch-only, reg-only, membership-only, cancelled-only, expired holds, and test accounts excluded');

    assert(anitaEntry && anitaEntry.isGuest === true && anitaEntry.name === 'Anita Rao' && anitaEntry.mobile === '9822220001');
    assert.strictEqual(anitaEntry.bookingIds.length, 2, 'Two bookings from same genuine guest merge into one guest entry');
    assert(devikaEntry && devikaEntry.isGuest === true && devikaEntry.name === 'Devika Menon' && devikaEntry.mobile === '9822220002');
    assert.strictEqual(devikaEntry.bookingIds.length, 1, 'Separate genuine guest gets separate card');
    ok('Case 8: Genuine guest bookings render individually using real guest details and never merge across different guests');

    // Verify legacy /api/admin/users still returns all 10 role='user' accounts unchanged
    assert.strictEqual(legacyUsers.length, 10, `Expected all 10 role='user' rows preserved on GET /api/admin/users, got ${legacyUsers.length}`);
    ok('Case 11: Shared GET /api/admin/users preserved unchanged for Calendar and Discount Management');

    // Frontend VM verification of booking/app.js functions
    const appSrc = fs.readFileSync(path.join(__dirname, '../booking/app.js'), 'utf8');
    new vm.Script(appSrc);

    const fns = [
      'normalizeSlotStartTime',
      'isPlaceholderEmail',
      'hasRealEmail',
      'getBookingCategory',
      'getBookingCategoryLabel',
      'isAdminHydrogenSessionBooking',
      'isAdminTopUpSessionBooking',
      'isAdminMemberSessionBooking',
      'getBookingStartTime',
      'getBookingMissedTime',
      'isBookingMissed',
      'getBookingRescheduleHistory',
      'isBookingRescheduled',
      'getDerivedBookingStatus',
      'getEffectiveMembershipExpiryDate',
      'getMembershipPlanDisplayName',
      'getMembershipPlanSessionAllowance',
      'getFilteredAdminUsers',
      'getAdminUserBookings',
      'getAdminUserMembershipSessionSummary',
      'buildAdminUserSessionSummary',
      'getAdminUserSessionsByFilter',
    ].map((name) => extractFunctionSource(appSrc, name)).join('\n\n');

    const sandbox = {
      Date,
      Math,
      Map,
      Set,
      Array,
      String,
      Number,
      Boolean,
      SLOT_OPTIONS: [
        { value: '10:00' }, { value: '11:00' }, { value: '12:00' }, { value: '13:00' }, { value: '14:00' },
        { value: '15:00' }, { value: '16:00' }, { value: '17:00' }, { value: '18:00' }, { value: '19:00' },
      ],
      ADMIN_USER_CARD_DEFAULT_LIMIT: 10,
      ADMIN_USER_CARD_LARGE_DATASET_THRESHOLD: 300,
      BOOKING_SLOT_DURATION_MS: 60 * 60 * 1000,
      ADMIN_COMPLETE_GRACE_MS: 30 * 60 * 1000,
      state: {
        adminSessionUsers: stUsers,
        adminUsers: legacyUsers,
        bookings: allBookings,
        services: [
          { category: 'HYDROGEN SESSION', name: 'H2 Single Session' },
          { category: 'IV THERAPIES', name: 'Gym Hero' },
          { category: 'IV SHOTS', name: 'Recharge' },
          { category: 'IV SHOTS', name: 'Focus' },
          { category: 'EXPERIENCE SESSION', name: 'Demo Session' },
        ],
        adminSessionSearch: '',
        adminUserSessionFilter: 'all',
      },
    };
    vm.runInNewContext(fns, sandbox);

    const filteredCards = sandbox.getFilteredAdminUsers();
    assert.strictEqual(filteredCards.length, 4, 'Frontend getFilteredAdminUsers returns exact 4 eligible cards');

    // Paid KPI & Membership assertions on Kavya (2 member H2 + 1 topup H2; plan allowance = 16 -> remaining = 14)
    const kavyaSummary = sandbox.buildAdminUserSessionSummary(kavyaEntry);
    assert.strictEqual(kavyaSummary.total, 3, 'Kavya paid total bookings = 3');
    assert.strictEqual(kavyaSummary.completed, 1, 'Kavya completed = 1');
    assert.strictEqual(kavyaSummary.memberSessions, 2, 'Kavya memberSessions = 2');
    assert.strictEqual(kavyaSummary.topUpSessions, 1, 'Kavya topUpSessions = 1');
    assert.strictEqual(kavyaSummary.remaining, 14, 'Kavya membership remaining = 16 - 2 = 14');

    // Unpaid-only customer Rohan: KPIs stay strictly 0, while Session History modal list shows his 1 upcoming unpaid booking!
    const rohanSummary = sandbox.buildAdminUserSessionSummary(rohanEntry);
    assert.strictEqual(rohanSummary.total, 0, 'Unpaid upcoming therapy does not inflate paid bookings count');
    assert.strictEqual(rohanSummary.completed, 0, 'Unpaid upcoming therapy does not inflate completed count');
    assert.strictEqual(rohanSummary.memberSessions, 0);
    assert.strictEqual(rohanSummary.topUpSessions, 0);
    assert.strictEqual(rohanSummary.remaining, 0);
    assert.strictEqual(rohanSummary.historyBookings.length, 1, 'Modal history still exposes valid unpaid upcoming booking');
    assert.strictEqual(rohanSummary.historyBookings[0].serviceName, 'Gym Hero');
    assert.strictEqual(sandbox.getAdminUserSessionsByFilter(rohanSummary.bookings, 'completed').length, 0);

    // Genuine guest Anita: 1 paid Demo Session + 1 pending payment_pending IV Shot -> total paid = 1, history = 2
    const anitaSummary = sandbox.buildAdminUserSessionSummary(anitaEntry);
    assert.strictEqual(anitaSummary.total, 1, 'Guest Anita paid count = 1');
    assert.strictEqual(anitaSummary.historyBookings.length, 2, 'Guest Anita modal history includes both paid + payment_pending bookings');

    // Search test in frontend
    sandbox.state.adminSessionSearch = 'devika';
    const searchRes = sandbox.getFilteredAdminUsers();
    assert.strictEqual(searchRes.length, 1);
    assert.strictEqual(searchRes[0].name, 'Devika Menon');

    ok('Case 10 & Frontend integration: Paid/membership calculations unchanged, unpaid does not inflate KPIs, guest & search work cleanly');

    console.log(`\nALL ${passed} SESSION TRACKING OPTION-B ASSERTIONS PASSED SUCCESSFULLY.`);
  } finally {
    if (serverProc && !serverProc.killed) {
      serverProc.kill('SIGTERM');
    }
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {}
  }
}

run().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
