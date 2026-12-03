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
  const patterns = [`\nfunction ${fnName}(`, `\nasync function ${fnName}(`];
  let start = -1;
  for (const sig of patterns) {
    const idx = src.indexOf(sig);
    if (idx >= 0) {
      start = idx + 1;
      break;
    }
  }
  if (start < 0) {
    start = src.startsWith(`function ${fnName}(`) || src.startsWith(`async function ${fnName}(`) ? 0 : -1;
  }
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

    // 10. Legitimate Rs 1 promo / discounted customer (Finding #2)
    const uOneRupeeCustomerId = Number(
      insertUser.run('Deepak Promo', 'deepak.promo@gmail.com', '9811110010', 'inactive', null, null, null, null).lastInsertRowid
    );

    // 11. Internal test via payment_order_id = 'order_test_*' (Finding #2)
    const uOrderTestId = Number(
      insertUser.run('OrderTest Customer', 'ordertest@gmail.com', '9811110011', 'inactive', null, null, null, null).lastInsertRowid
    );

    // 12 & 13. Two registered users sharing one mobile number (Finding #3: must never merge)
    const uSharedPhoneOneId = Number(
      insertUser.run('Shared Reg One', 'shared.one@gmail.com', '9833330001', 'inactive', null, null, null, null).lastInsertRowid
    );
    const uSharedPhoneTwoId = Number(
      insertUser.run('Shared Reg Two', 'shared.two@gmail.com', '9833330001', 'inactive', null, null, null, null).lastInsertRowid
    );

    // 14 & 15. Legitimate customers with 'test' substring in name/email (Finding #5)
    const uContestCustomerId = Number(
      insertUser.run('Contest Winner', 'contest@gmail.com', '9811110014', 'inactive', null, null, null, null).lastInsertRowid
    );
    const uPriestleyCustomerId = Number(
      insertUser.run('Priya Priestley', 'latest.buyer@gmail.com', '9811110015', 'inactive', null, null, null, null).lastInsertRowid
    );

    // 16. Actual internal test accounts using word/token boundaries (Finding #5)
    const uTokenTestEmailId = Number(
      insertUser.run('QA Person', 'test_user@gmail.com', '9811110016', 'inactive', null, null, null, null).lastInsertRowid
    );

    // Placeholder guest owner user
    const uGuestOwnerId = Number(
      insertUser.run('Guest Booking', 'guest-bookings@h2hbooking.local', null, 'inactive', null, null, null, null).lastInsertRowid
    );

    const insertBooking = db.prepare(`
      INSERT INTO bookings (
        user_id, client_name, client_email, client_phone, service_name,
        booking_date, booking_time, assigned_staff, status, payment_status,
        payment_reference, payment_order_id, paid_amount_paise, is_topup_session,
        guest_name, guest_email, guest_phone, booking_type, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'H2 House Of Health', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const futureDate = '2026-12-20';
    const pastDate = '2026-11-20';

    // Kavya bookings: 1 completed member H2, 1 upcoming booked member H2, 1 paid top-up H2
    insertBooking.run(uPaidHydrogenId, 'Kavya Nair', 'kavya.nair@gmail.com', '9811110001', 'H2 Single Session', pastDate, '10:00', 'completed', 'paid', 'membership', null, 0, 0, null, null, null, 'registered', '2026-11-20 09:00:00');
    insertBooking.run(uPaidHydrogenId, 'Kavya Nair', 'kavya.nair@gmail.com', '9811110001', 'H2 Single Session', futureDate, '11:00', 'booked', 'paid', 'membership', null, 0, 0, null, null, null, 'registered', '2026-12-01 10:00:00');
    insertBooking.run(uPaidHydrogenId, 'Kavya Nair', 'kavya.nair@gmail.com', '9811110001', 'H2 Single Session', futureDate, '12:00', 'booked', 'paid', 'buy_extra', null, 480000, 1, null, null, null, 'registered', '2026-12-02 10:00:00');

    // Rohan: valid upcoming unpaid IV Therapy booking + later email-less guest booking using his unique phone
    insertBooking.run(uUnpaidTherapyId, 'Rohan Verma', 'rohan.verma@gmail.com', '9811110002', 'Gym Hero', futureDate, '14:00', 'booked', 'unpaid', null, null, null, 0, null, null, null, 'registered', '2026-12-02 11:00:00');
    insertBooking.run(uGuestOwnerId, 'Rohan Verma', '', '+91 98111-10002', 'Focus', futureDate, '15:00', 'booked', 'paid', 'pay_rohan_walkin', null, 350000, 0, 'Rohan Verma', '', '+91 98111-10002', 'guest', '2026-12-02 11:30:00');

    // Deepak: legitimate Rs 1 (100 paise) booking -> MUST appear!
    insertBooking.run(uOneRupeeCustomerId, 'Deepak Promo', 'deepak.promo@gmail.com', '9811110010', 'Demo Session', futureDate, '12:00', 'booked', 'paid', 'pay_live_promo_1', 'order_live_promo_1', 100, 0, null, null, null, 'registered', '2026-12-02 11:45:00');

    // OrderTest user: order_test_* in payment_order_id -> MUST stay excluded!
    insertBooking.run(uOrderTestId, 'OrderTest Customer', 'ordertest@gmail.com', '9811110011', 'Demo Session', futureDate, '13:00', 'booked', 'paid', 'pay_dummy', 'order_test_999', 50000, 0, null, null, null, 'registered', '2026-12-02 11:50:00');

    // Shared phone registered users: both kept separate + unlinked phone-only on same mobile kept separate
    insertBooking.run(uSharedPhoneOneId, 'Shared Reg One', 'shared.one@gmail.com', '9833330001', 'Demo Session', futureDate, '14:00', 'booked', 'paid', 'pay_sh_1', null, 400000, 0, null, null, null, 'registered', '2026-12-02 11:51:00');
    insertBooking.run(uSharedPhoneTwoId, 'Shared Reg Two', 'shared.two@gmail.com', '9833330001', 'Focus', futureDate, '15:00', 'booked', 'paid', 'pay_sh_2', null, 400000, 0, null, null, null, 'registered', '2026-12-02 11:52:00');
    insertBooking.run(uGuestOwnerId, 'Shared Walkin Three', '', '9833330001', 'Recharge', futureDate, '16:00', 'booked', 'paid', 'pay_sh_3', null, 400000, 0, 'Shared Walkin Three', '', '9833330001', 'guest', '2026-12-02 11:53:00');

    // Contest & Priestley (legitimate 'test' substrings -> MUST appear!) vs token test_user@ (MUST stay excluded!)
    insertBooking.run(uContestCustomerId, 'Contest Winner', 'contest@gmail.com', '9811110014', 'Demo Session', futureDate, '10:00', 'booked', 'paid', 'pay_contest_1', null, 400000, 0, null, null, null, 'registered', '2026-12-02 11:54:00');
    insertBooking.run(uPriestleyCustomerId, 'Priya Priestley', 'latest.buyer@gmail.com', '9811110015', 'Focus', futureDate, '11:00', 'booked', 'paid', 'pay_priestley_1', null, 400000, 0, null, null, null, 'registered', '2026-12-02 11:55:00');
    insertBooking.run(uTokenTestEmailId, 'QA Person', 'test_user@gmail.com', '9811110016', 'Demo Session', futureDate, '12:00', 'booked', 'paid', 'pay_qa_token_1', null, 400000, 0, null, null, null, 'registered', '2026-12-02 11:56:00');

    // Arjun: cancelled booking only
    insertBooking.run(uCancelledOnlyId, 'Arjun Cancelled', 'arjun.cancel@gmail.com', '9811110006', 'H2 Single Session', futureDate, '15:00', 'cancelled', 'paid', 'pay_cancel_1', null, 950000, 0, null, null, null, 'registered', '2026-12-02 12:00:00');

    // Pooja: abandoned checkout hold (2 hours old, pending + unpaid)
    const expiredHoldTs = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    insertBooking.run(uAbandonedHoldId, 'Pooja Abandoned', 'pooja.hold@gmail.com', '9811110007', 'Demo Session', futureDate, '16:00', 'pending', 'unpaid', null, null, null, 0, null, null, null, 'registered', expiredHoldTs);

    // QA Test User: internal test booking
    insertBooking.run(uInternalTestId, 'QA Test User', 'qa.test@example.com', '9811110008', 'H2 Single Session', futureDate, '17:00', 'booked', 'paid', 'pay_test_001', 'order_test_001', 100, 0, null, null, null, 'registered', '2026-12-02 12:30:00');

    // Sonia: membership perk only ('Lab Tests')
    insertBooking.run(uMembershipPerkOnlyId, 'Sonia LabOnly', 'sonia.lab@gmail.com', '9811110009', 'Lab Tests', futureDate, '10:00', 'booked', 'paid', 'membership', null, 0, 0, null, null, null, 'registered', '2026-12-02 13:00:00');

    // Genuine unlinked Guest 1 (2 bookings with same email -> must collapse into 1 Anita Rao card!)
    insertBooking.run(uGuestOwnerId, 'Anita Rao', 'anita.rao@gmail.com', '9822220001', 'Demo Session', futureDate, '13:00', 'booked', 'paid', 'pay_guest_1', null, 400000, 0, 'Anita Rao', 'anita.rao@gmail.com', '9822220001', 'guest', '2026-12-02 14:00:00');
    insertBooking.run(uGuestOwnerId, 'Anita Rao', 'anita.rao@gmail.com', '9822220001', 'Recharge', futureDate, '14:00', 'confirmed', 'payment_pending', null, null, null, 0, 'Anita Rao', 'anita.rao@gmail.com', '9822220001', 'guest', '2026-12-02 14:15:00');

    // Genuine unlinked Guest 2 (different person under same guestOwnerId -> separate card, never merged with Anita!)
    insertBooking.run(uGuestOwnerId, 'Devika Menon', 'devika.menon@gmail.com', '9822220002', 'Focus', futureDate, '15:00', 'booked', 'unpaid', null, null, null, 0, 'Devika Menon', 'devika.menon@gmail.com', '9822220002', 'guest', '2026-12-02 15:00:00');

    // Genuine unlinked Guest 3: earlier booking with email+phone, LATER booking with same phone & no email -> 1 Rhea Verma card!
    insertBooking.run(uGuestOwnerId, 'Rhea Verma', 'rhea.verma@gmail.com', '9844440001', 'Demo Session', futureDate, '10:00', 'booked', 'paid', 'pay_rhea_1', null, 400000, 0, 'Rhea Verma', 'rhea.verma@gmail.com', '9844440001', 'guest', '2026-12-01 09:00:00');
    insertBooking.run(uGuestOwnerId, 'Rhea Verma', '', '9844440001', 'Focus', futureDate, '11:00', 'booked', 'paid', 'pay_rhea_2', null, 400000, 0, 'Rhea Verma', '', '9844440001', 'guest', '2026-12-03 09:00:00');

    // Shared family phone among unlinked guests with 2 emails + 1 phone-only booking -> 3 separate guest cards!
    insertBooking.run(uGuestOwnerId, 'Family Member A', 'family.a@gmail.com', '9855550001', 'Demo Session', futureDate, '12:00', 'booked', 'paid', 'pay_fam_a', null, 400000, 0, 'Family Member A', 'family.a@gmail.com', '9855550001', 'guest', '2026-12-02 15:10:00');
    insertBooking.run(uGuestOwnerId, 'Family Member B', 'family.b@gmail.com', '9855550001', 'Focus', futureDate, '13:00', 'booked', 'paid', 'pay_fam_b', null, 400000, 0, 'Family Member B', 'family.b@gmail.com', '9855550001', 'guest', '2026-12-02 15:20:00');
    insertBooking.run(uGuestOwnerId, 'Family Member C', '', '9855550001', 'Recharge', futureDate, '14:00', 'booked', 'paid', 'pay_fam_c', null, 400000, 0, 'Family Member C', '', '9855550001', 'guest', '2026-12-02 15:30:00');

    // Phone-only unlinked guests sharing one phone with differing names -> 2 separate guest cards!
    insertBooking.run(uGuestOwnerId, 'Phone Guest Alpha', '', '9866660001', 'Demo Session', futureDate, '15:00', 'booked', 'paid', 'pay_pg_a', null, 400000, 0, 'Phone Guest Alpha', '', '9866660001', 'guest', '2026-12-02 15:40:00');
    insertBooking.run(uGuestOwnerId, 'Phone Guest Beta', '', '9866660001', 'Focus', futureDate, '16:00', 'booked', 'paid', 'pay_pg_b', null, 400000, 0, 'Phone Guest Beta', '', '9866660001', 'guest', '2026-12-02 15:50:00');

    // Guest booking that IS an abandoned hold (expired) -> must NOT appear!
    insertBooking.run(uGuestOwnerId, 'Abandoned Guest', 'abandoned.guest@gmail.com', '9822220003', 'Demo Session', futureDate, '18:00', 'pending', 'payment_pending', null, null, null, 0, 'Abandoned Guest', 'abandoned.guest@gmail.com', '9822220003', 'guest', expiredHoldTs);

    // Guest booking that IS a test account -> must NOT appear!
    insertBooking.run(uGuestOwnerId, 'Test Guest', 'guest.test@example.com', '9822220004', 'Demo Session', futureDate, '19:00', 'booked', 'paid', 'pay_test_guest', null, 400000, 0, 'Test Guest', 'guest.test@example.com', '9822220004', 'guest', '2026-12-02 16:00:00');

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
    assert.strictEqual(stUsers.length, 16, `Expected exact 16 eligible Session Tracking customers, got ${stUsers.length}: ${JSON.stringify(stNames)}`);

    const kavyaEntry = stUsers.find((u) => u.email === 'kavya.nair@gmail.com');
    const rohanEntry = stUsers.find((u) => u.email === 'rohan.verma@gmail.com');
    const anitaEntry = stUsers.find((u) => u.email === 'anita.rao@gmail.com');
    const devikaEntry = stUsers.find((u) => u.email === 'devika.menon@gmail.com');
    const deepakEntry = stUsers.find((u) => u.email === 'deepak.promo@gmail.com');
    const sharedOneEntry = stUsers.find((u) => u.email === 'shared.one@gmail.com');
    const sharedTwoEntry = stUsers.find((u) => u.email === 'shared.two@gmail.com');
    const sharedWalkinEntry = stUsers.find((u) => u.name === 'Shared Walkin Three');
    const contestEntry = stUsers.find((u) => u.email === 'contest@gmail.com');
    const priestleyEntry = stUsers.find((u) => u.email === 'latest.buyer@gmail.com');
    const rheaEntry = stUsers.find((u) => u.name === 'Rhea Verma');
    const famAEntry = stUsers.find((u) => u.email === 'family.a@gmail.com');
    const famBEntry = stUsers.find((u) => u.email === 'family.b@gmail.com');
    const famCEntry = stUsers.find((u) => u.name === 'Family Member C');
    const pgAlphaEntry = stUsers.find((u) => u.name === 'Phone Guest Alpha');
    const pgBetaEntry = stUsers.find((u) => u.name === 'Phone Guest Beta');

    assert(kavyaEntry && kavyaEntry.id === uPaidHydrogenId, 'Paid Hydrogen customer included');
    assert.strictEqual(kavyaEntry.bookingIds.length, 3, 'Customer with multiple bookings appears once with all 3 bookingIds');
    assert.strictEqual(kavyaEntry.membershipStartedAt, '2026-11-01T00:00:00.000Z', 'Includes membershipStartedAt for membership calculations');
    ok('Cases 1 & 9: Paid Hydrogen customer with multiple bookings appears once with membershipStartedAt');

    assert(rohanEntry && rohanEntry.id === uUnpaidTherapyId, 'Customer with valid unpaid/upcoming therapy booking included');
    assert.strictEqual(rohanEntry.bookingIds.length, 2, 'Email-less guest booking on unique registered phone attaches to Rohan without duplicate card');
    ok('Case 2 & Finding #3: Rohan qualifies and unique-phone email-less booking attaches cleanly');

    assert(deepakEntry && deepakEntry.id === uOneRupeeCustomerId, 'Legitimate Rs 1 booking (paid_amount_paise = 100) is NOT excluded (Finding #2)');
    assert(!stUsers.some((u) => u.email === 'ordertest@gmail.com'), 'Explicit order_test_* booking remains excluded (Finding #2)');
    ok('Finding #2: Legitimate Rs 1 promo booking included while order_test_* remains excluded');

    assert(sharedOneEntry && sharedTwoEntry && sharedOneEntry.id !== sharedTwoEntry.id, 'Two registered users sharing one phone never merge (Finding #3)');
    assert(sharedWalkinEntry && sharedWalkinEntry.isGuest === true, 'Unlinked phone-only booking on shared registered phone stays separate');
    assert(rheaEntry && rheaEntry.isGuest === true && rheaEntry.email === 'rhea.verma@gmail.com' && rheaEntry.bookingIds.length === 2, 'Email+phone and phone-only guest bookings for Rhea collapse safely into 1 card even newest-first (Finding #3)');
    assert(famAEntry && famBEntry && famCEntry && famAEntry.id !== famBEntry.id && famBEntry.id !== famCEntry.id, 'Guests sharing a phone with distinct emails/names stay separate (Finding #3)');
    assert(pgAlphaEntry && pgBetaEntry && pgAlphaEntry.id !== pgBetaEntry.id, 'Phone-only guests sharing a phone with different names stay separate (Finding #3)');
    ok('Finding #3: Guest identity grouping & disambiguation verified across all edge cases');

    assert(contestEntry && priestleyEntry, 'Legitimate accounts with "test" substrings (contest@, latest., Priestley) are NOT excluded (Finding #5)');
    assert(!stUsers.some((u) => u.email === 'test_user@gmail.com'), 'Token/word-boundary test account test_user@gmail.com excluded (Finding #5)');
    ok('Finding #5: Word/token boundary test matching keeps Contest/Priestley and excludes test_user@');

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

    // Verify legacy /api/admin/users still returns all 17 role='user' accounts unchanged
    assert.strictEqual(legacyUsers.length, 17, `Expected all 17 role='user' rows preserved on GET /api/admin/users, got ${legacyUsers.length}`);
    ok('Case 11: Shared GET /api/admin/users preserved unchanged for Calendar and Discount Management');

    // Frontend VM verification of booking/app.js functions
    const appSrc = fs.readFileSync(path.join(__dirname, '../booking/app.js'), 'utf8');
    new vm.Script(appSrc);

    const fns = [
      'normalizeSlotStartTime',
      'isPlaceholderEmail',
      'hasRealEmail',
      'getInitials',
      'escapeHtml',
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
      'renderAdminUserCards',
      'loadDashboardData',
    ].map((name) => extractFunctionSource(appSrc, name)).join('\n\n');

    const createdNodes = [];
    const elementsMock = {
      adminUserCards: {
        innerHTML: '',
        appendChild(node) {
          createdNodes.push(node);
        },
      },
      adminUserCardsEmpty: {
        hidden: true,
        textContent: 'No users found.',
      },
    };

    let mockSessionEndpointShouldFail = false;
    const sandbox = {
      Date,
      Math,
      Map,
      Set,
      Array,
      String,
      Number,
      Boolean,
      URLSearchParams,
      console,
      SLOT_OPTIONS: [
        { value: '10:00' }, { value: '11:00' }, { value: '12:00' }, { value: '13:00' }, { value: '14:00' },
        { value: '15:00' }, { value: '16:00' }, { value: '17:00' }, { value: '18:00' }, { value: '19:00' },
      ],
      BOOKING_SLOT_DURATION_MS: 60 * 60 * 1000,
      ADMIN_COMPLETE_GRACE_MS: 30 * 60 * 1000,
      elements: elementsMock,
      document: {
        createElement() {
          return {
            type: '',
            className: '',
            innerHTML: '',
            addEventListener() {},
          };
        },
      },
      getTodayIsoDate: () => '2026-12-03',
      loadServiceAvailability: async () => {},
      isAdminCustomerFormReady: () => false,
      initializeAdminCalendarState: () => {},
      loadAdminCalendarAvailability: async () => {},
      api: async (url) => {
        if (url === '/api/admin/session-tracking/users') {
          if (mockSessionEndpointShouldFail) {
            throw new Error('HTTP 500 Session Tracking failure');
          }
          return { users: [] };
        }
        if (url === '/api/bookings') return { bookings: allBookings };
        if (url === '/api/admin/membership-orders') return { orders: [{ id: 1 }] };
        if (url === '/api/admin/discount-phones') return { discountPhones: ['9999999999'] };
        if (url.startsWith('/api/admin/coupons')) return { coupons: [{ code: 'TESTCOUPON' }] };
        if (url === '/api/services') return { services: [{ category: 'HYDROGEN SESSION', name: 'H2 Single Session' }] };
        if (url === '/api/admin/users') return { users: legacyUsers };
        if (url.startsWith('/api/admin/analytics/payment-link-conversion')) return { analytics: { sent: 1 }, rows: [] };
        return {};
      },
      state: {
        user: { role: 'admin' },
        isGuestUser: false,
        adminSessionUsers: stUsers,
        adminSessionUsersError: '',
        adminUsers: legacyUsers,
        bookings: allBookings,
        services: [
          { category: 'HYDROGEN SESSION', name: 'H2 Single Session' },
          { category: 'IV THERAPIES', name: 'Gym Hero' },
          { category: 'IV SHOTS', name: 'Recharge' },
          { category: 'IV SHOTS', name: 'Focus' },
          { category: 'EXPERIENCE SESSION', name: 'Demo Session' },
        ],
        adminEmailAnalyticsFilters: {},
        adminSessionSearch: '',
        adminUserSessionFilter: 'all',
        selectedServiceCategory: null,
        selectedHydrogenServiceName: '',
        selectedServiceDate: '2026-12-03',
      },
    };
    vm.runInNewContext(fns, sandbox);

    const filteredCards = sandbox.getFilteredAdminUsers();
    assert.strictEqual(filteredCards.length, 16, 'Frontend getFilteredAdminUsers returns exact 16 eligible cards');

    // Paid KPI & Membership assertions on Kavya (2 member H2 + 1 topup H2; plan allowance = 16 -> remaining = 14)
    const kavyaSummary = sandbox.buildAdminUserSessionSummary(kavyaEntry);
    assert.strictEqual(kavyaSummary.total, 3, 'Kavya paid total bookings = 3');
    assert.strictEqual(kavyaSummary.completed, 1, 'Kavya completed = 1');
    assert.strictEqual(kavyaSummary.memberSessions, 2, 'Kavya memberSessions = 2');
    assert.strictEqual(kavyaSummary.topUpSessions, 1, 'Kavya topUpSessions = 1');
    assert.strictEqual(kavyaSummary.remaining, 14, 'Kavya membership remaining = 16 - 2 = 14');

    // Rohan: 1 unpaid upcoming Gym Hero + 1 paid walk-in Focus -> total paid = 1, history = 2
    const rohanSummary = sandbox.buildAdminUserSessionSummary(rohanEntry);
    assert.strictEqual(rohanSummary.total, 1, 'Unpaid upcoming therapy does not inflate paid bookings count (only paid Focus counted)');
    assert.strictEqual(rohanSummary.completed, 0, 'Unpaid upcoming therapy does not inflate completed count');
    assert.strictEqual(rohanSummary.historyBookings.length, 2, 'Modal history still exposes both valid upcoming unpaid & paid bookings');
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

    // Finding #4: >300 eligible customers must NOT be truncated to 10
    sandbox.state.adminSessionSearch = '';
    const largeCustomerSet = Array.from({ length: 305 }, (_, i) => ({
      id: i + 1000,
      isGuest: false,
      name: `Customer ${String(i + 1).padStart(3, '0')}`,
      email: `customer${i + 1}@gmail.com`,
      mobile: `980000${String(i).padStart(4, '0')}`,
      bookingIds: [],
    }));
    sandbox.state.adminSessionUsers = largeCustomerSet;
    const allLargeCards = sandbox.getFilteredAdminUsers();
    assert.strictEqual(allLargeCards.length, 305, 'Finding #4: Directory with >300 eligible customers returns all 305 without truncating to 10');
    sandbox.state.adminSessionSearch = 'Customer 305';
    assert.strictEqual(sandbox.getFilteredAdminUsers().length, 1, 'Finding #4: Search still finds any customer in >300 dataset');
    sandbox.state.adminSessionSearch = '';
    ok('Finding #4: >300 eligible customers accessible with zero truncation');

    // Finding #1: API failure on /api/admin/session-tracking/users must NOT fail loadDashboardData or show "No users found."
    mockSessionEndpointShouldFail = true;
    await sandbox.loadDashboardData();
    assert.strictEqual(sandbox.state.bookings.length, allBookings.length, 'Finding #1: Other admin dashboard bookings still loaded when Session Tracking fails');
    assert.strictEqual(sandbox.state.adminUsers.length, legacyUsers.length, 'Finding #1: Legacy admin users still loaded when Session Tracking fails');
    assert(sandbox.state.adminSessionUsersError.includes('HTTP 500'), 'Finding #1: API error recorded in state.adminSessionUsersError');
    sandbox.renderAdminUserCards();
    assert.strictEqual(elementsMock.adminUserCardsEmpty.hidden, false);
    assert(!elementsMock.adminUserCardsEmpty.textContent.includes('No users found'), 'Finding #1: Must not display "No users found." when API failed');
    assert(elementsMock.adminUserCardsEmpty.textContent.includes('Unable to load Session Tracking customers'), 'Finding #1: Displays explicit Session Tracking API error message');

    // Finding #1 recovery: genuinely empty result clears error and restores "No users found."
    mockSessionEndpointShouldFail = false;
    await sandbox.loadDashboardData();
    assert.strictEqual(sandbox.state.adminSessionUsersError, '', 'Finding #1: Successful load clears adminSessionUsersError');
    sandbox.renderAdminUserCards();
    assert.strictEqual(elementsMock.adminUserCardsEmpty.hidden, false);
    assert.strictEqual(elementsMock.adminUserCardsEmpty.textContent, 'No users found.', 'Finding #1: Genuine empty state shows "No users found."');
    ok('Case 10, Finding #1 & Frontend integration: Error isolation, >300 access, KPIs, and search all pass');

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
