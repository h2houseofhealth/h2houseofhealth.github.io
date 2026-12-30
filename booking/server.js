const fs = require('fs');
const dns = require('dns');
const https = require('https');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
let session;
try {
  session = require('express-session');
} catch {
  session = require('./session-fallback');
}
let passport;
try {
  passport = require('passport');
} catch {
  passport = require('./passport-fallback');
}
let GoogleStrategy;
try {
  ({ Strategy: GoogleStrategy } = require('passport-google-oauth20'));
} catch {
  GoogleStrategy = null;
}
const Database = require('better-sqlite3');
const nodemailer = require('nodemailer');
const sgMail = require('@sendgrid/mail');
const Mailgun = require('mailgun.js');
const formData = require('form-data');
const Razorpay = require('razorpay');
const multer = require('multer');
let puppeteer;
let puppeteerLoadError;
try {
  puppeteer = require('puppeteer');
} catch (error) {
  puppeteer = null;
  puppeteerLoadError = error;
}

loadEnvFromFile(path.join(__dirname, '.env'));

const PORT = process.env.PORT || 3000;
const WEBSITE_ROOT = path.resolve(__dirname, '..');

const H2_INVOICE_LOGO_DATA_URI = (() => {
  try {
    const p = path.join(__dirname, 'assets', 'brand', 'H2_Logo.png');
    if (fs.existsSync(p)) {
      return `data:image/png;base64,${fs.readFileSync(p).toString('base64')}`;
    }
  } catch (err) {
    console.error('Failed to load H2_Logo.png for invoices:', err);
  }
  return '/booking/assets/brand/H2_Logo.png';
})();

const INVOICE_PAGE_BG_DATA_URI = (() => {
  try {
    const p = path.join(__dirname, 'assets', 'invoice-page.png');
    if (fs.existsSync(p)) {
      return `data:image/png;base64,${fs.readFileSync(p).toString('base64')}`;
    }
  } catch (err) {
    console.error('Failed to load invoice-page.png for invoices:', err);
  }
  return '/booking/assets/invoice-page.png';
})();
const JWT_SECRET = process.env.JWT_SECRET || 'dev_super_secret_change_me';
const IS_PRODUCTION = normalizeEnvValue(process.env.NODE_ENV).toLowerCase() === 'production';
if (IS_PRODUCTION && !normalizeEnvValue(process.env.JWT_SECRET)) {
  throw new Error('JWT_SECRET must be configured in production.');
}
const AUTH_COOKIE_SECURE_MODE = normalizeEnvValue(process.env.AUTH_COOKIE_SECURE || 'auto').toLowerCase();
const GOOGLE_CLIENT_ID = normalizeEnvValue(process.env.GOOGLE_CLIENT_ID);
const GOOGLE_CLIENT_SECRET = normalizeEnvValue(process.env.GOOGLE_CLIENT_SECRET);
const GOOGLE_CALLBACK_URL = normalizeEnvValue(process.env.GOOGLE_CALLBACK_URL);
const GOOGLE_OAUTH_ENABLED = Boolean(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET && GOOGLE_CALLBACK_URL);
const ALLOW_DEV_OTP_FALLBACK = normalizeEnvValue(process.env.ALLOW_DEV_OTP_FALLBACK || 'true').toLowerCase() !== 'false';
const SHOW_DEV_OTP_OVERRIDE = parseBooleanEnv(process.env.SHOW_DEV_OTP_IN_UI, false);
const SHOW_DEV_OTP_IN_UI = ALLOW_DEV_OTP_FALLBACK && (!IS_PRODUCTION || SHOW_DEV_OTP_OVERRIDE);
const TOKEN_COOKIE = 'booking_portal_token';
const REFRESH_TOKEN_COOKIE = 'booking_portal_refresh';
const AUTH_SESSION_TTL_MINUTES = 20;
const AUTH_SESSION_TTL_MS = AUTH_SESSION_TTL_MINUTES * 60 * 1000;
const AUTH_SESSION_JWT_EXPIRES_IN = `${AUTH_SESSION_TTL_MINUTES}m`;
const REFRESH_SESSION_TTL_DAYS = 30;
const REFRESH_SESSION_TTL_MS = REFRESH_SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;
const ALLOWED_SLOT_START_TIMES = ['10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00'];
const LEGACY_ALLOWED_SLOT_START_TIMES = ['10:30', '11:30', '12:30', '13:30', '14:30', '15:30', '16:30', '17:30', '18:30', '19:30'];
const MAX_BOOKINGS_PER_SLOT_HYDROGEN = 8;
const MAX_BOOKINGS_PER_SLOT_IV = 1;
const MAX_HYDROGEN_SESSIONS_PER_DAY_PER_USER = 4;
const IV_REBOOK_COOLDOWN_DAYS = 14;
const OTP_TTL_MINUTES = 10;
const WHATSAPP_OTP_TTL_MINUTES = 10;
const SIGNUP_WHATSAPP_OTP_MAX_SENDS = 3;
const SIGNUP_WHATSAPP_OTP_WINDOW_MINUTES = 10;
const WHATSAPP_TOKEN = normalizeEnvValue(process.env.WHATSAPP_TOKEN);
const WHATSAPP_PHONE_NUMBER_ID = normalizeEnvValue(process.env.WHATSAPP_PHONE_NUMBER_ID);
const WHATSAPP_API_VERSION = normalizeEnvValue(process.env.WHATSAPP_API_VERSION);
const WHATSAPP_VERIFY_TOKEN = normalizeEnvValue(process.env.WHATSAPP_VERIFY_TOKEN);
const WHATSAPP_APPOINTMENT_TEMPLATE = normalizeEnvValue(process.env.WHATSAPP_APPOINTMENT_TEMPLATE) || 'appointment_confirmation';
const OTP_RESEND_COOLDOWN_SECONDS = (() => {
  const candidate = Number(process.env.OTP_RESEND_COOLDOWN_SECONDS || 30);
  if (!Number.isFinite(candidate)) return 30;
  return Math.min(Math.max(Math.floor(candidate), 5), 300);
})();
const BOOKING_HOLD_MINUTES = 10;
const BOOKING_HOLD_CUTOFF_SQL = `datetime('now', '-${BOOKING_HOLD_MINUTES} minutes')`;
const BOOKING_STATUSES = ['pending', 'booked', 'confirmed', 'completed', 'cancelled', 'schedule_later'];
const FRONTEND_ORIGINS = String(process.env.FRONTEND_ORIGINS || process.env.FRONTEND_ORIGIN || '')
  .split(',')
  .map((value) => normalizeOriginValue(value))
  .filter(Boolean);
const DEPLOYMENT_ORIGINS = [
  normalizeOriginValue(process.env.PUBLIC_APP_URL || ''),
  normalizeOriginValue(process.env.API_BASE_URL || ''),
].filter(Boolean);
const DEFAULT_ALLOWED_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000'];
const ALLOWED_CORS_ORIGINS = Array.from(
  new Set([...DEFAULT_ALLOWED_ORIGINS, ...FRONTEND_ORIGINS, ...DEPLOYMENT_ORIGINS].map(normalizeOriginValue).filter(Boolean))
);
const HAS_EXPLICIT_CORS_ORIGINS = FRONTEND_ORIGINS.length > 0 || DEPLOYMENT_ORIGINS.length > 0;
console.log('FRONTEND_ORIGINS:', process.env.FRONTEND_ORIGINS || '');
console.log('HAS_EXPLICIT_CORS_ORIGINS:', HAS_EXPLICIT_CORS_ORIGINS);
console.log('ALLOWED_CORS_ORIGINS:', ALLOWED_CORS_ORIGINS);
const ADMIN_DISCOUNT_GATE_PASSWORD = normalizeEnvValue(process.env.ADMIN_DISCOUNT_GATE_PASSWORD || '');
const RAZORPAY_KEY_ID = normalizeEnvValue(process.env.RAZORPAY_KEY_ID);
const RAZORPAY_KEY_SECRET = normalizeEnvValue(process.env.RAZORPAY_KEY_SECRET);
const RAZORPAY_MODE = normalizeEnvValue(process.env.RAZORPAY_MODE || '').toLowerCase() || (RAZORPAY_KEY_ID.startsWith('rzp_live_') ? 'live' : 'test');
const SENDGRID_API_KEY = normalizeEnvValue(process.env.SENDGRID_API_KEY);
const SENDGRID_FROM_EMAIL = normalizeEnvValue(
  process.env.SENDGRID_FROM_EMAIL || process.env.SMTP_FROM || process.env.SMTP_USER || ''
);
const SENDGRID_VERIFIED_SENDER = normalizeEnvValue(process.env.SENDGRID_VERIFIED_SENDER || '');
const SENDGRID_OTP_FROM_EMAIL = normalizeEnvValue(process.env.SENDGRID_OTP_FROM_EMAIL || SENDGRID_FROM_EMAIL);
const SENDGRID_BOOKING_FROM_EMAIL = normalizeEnvValue(
  process.env.SENDGRID_BOOKING_FROM_EMAIL || deriveBookingSenderEmail(SENDGRID_FROM_EMAIL)
);
const SENDGRID_MARKETING_FROM_EMAIL = normalizeEnvValue(process.env.SENDGRID_MARKETING_FROM_EMAIL || SENDGRID_BOOKING_FROM_EMAIL);
const SENDGRID_OTP_VERIFIED_SENDER = normalizeEnvValue(process.env.SENDGRID_OTP_VERIFIED_SENDER || SENDGRID_VERIFIED_SENDER);
const SENDGRID_BOOKING_VERIFIED_SENDER = normalizeEnvValue(
  process.env.SENDGRID_BOOKING_VERIFIED_SENDER || SENDGRID_VERIFIED_SENDER
);
const SENDGRID_MARKETING_VERIFIED_SENDER = normalizeEnvValue(
  process.env.SENDGRID_MARKETING_VERIFIED_SENDER || SENDGRID_VERIFIED_SENDER
);
const MARKETING_LIST_UNSUBSCRIBE = normalizeEnvValue(process.env.MARKETING_LIST_UNSUBSCRIBE || '');
const SENDGRID_WEBHOOK_PUBLIC_KEY = normalizeEnvValue(process.env.SENDGRID_WEBHOOK_PUBLIC_KEY || '');
const SENDGRID_WEBHOOK_TOLERANCE_SECONDS = 5 * 60;
const MAILGUN_API_KEY = normalizeEnvValue(process.env.MAILGUN_API_KEY || '');
const MAILGUN_DOMAIN = normalizeEnvValue(process.env.MAILGUN_DOMAIN || '');
const MAIL_FROM = normalizeEnvValue(
  process.env.MAIL_FROM || 'noreply@h2houseofhealth.com'
);
const BUSINESS_GSTIN = normalizeEnvValue(process.env.BUSINESS_GSTIN || process.env.GSTIN || '');
const AVATAR_MAX_SIZE_BYTES = 10 * 1024 * 1024;
const SEED_DEMO_DOCTORS = normalizeEnvValue(process.env.SEED_DEMO_DOCTORS || 'false').toLowerCase() === 'true';
const SES_API_REGION = (
  normalizeEnvValue(process.env.SES_API_REGION) ||
  normalizeEnvValue(process.env.AWS_REGION) ||
  regionFromSmtpHost(normalizeEnvValue(process.env.SMTP_HOST)) ||
  'ap-southeast-2'
).trim();
const SES_API_ACCESS_KEY_ID = normalizeEnvValue(process.env.SES_API_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID || '');
const SES_API_SECRET_ACCESS_KEY = (
  normalizeEnvValue(process.env.SES_API_SECRET_ACCESS_KEY) ||
  normalizeEnvValue(process.env.AWS_SECRET_ACCESS_KEY) ||
  ''
).trim();
const SES_API_SESSION_TOKEN = normalizeEnvValue(process.env.SES_API_SESSION_TOKEN || process.env.AWS_SESSION_TOKEN || '');

function normalizeSlotStartTime(value) {
  const normalized = String(value || '').trim();
  if (!normalized) return '';
  if (ALLOWED_SLOT_START_TIMES.includes(normalized)) return normalized;

  if (LEGACY_ALLOWED_SLOT_START_TIMES.includes(normalized)) {
    const match = normalized.match(/^(\d{2}):30$/);
    if (match) return `${match[1]}:00`;
  }

  return '';
}

if (SENDGRID_API_KEY) {
  sgMail.setApiKey(SENDGRID_API_KEY);
}
const mailgun = new Mailgun(formData);

const mg =
  MAILGUN_API_KEY && MAILGUN_DOMAIN
    ? mailgun.client({
        username: 'api',
        key: MAILGUN_API_KEY,
      })
    : null;
console.log('MAILGUN_API_KEY:', !!MAILGUN_API_KEY);
console.log('MAILGUN_DOMAIN:', MAILGUN_DOMAIN);
console.log('MAILGUN_CLIENT_CREATED:', !!mg);

async function sendMailgunEmail({ to, from, subject, text, html }) {
  if (!mg) {
    throw new Error('Mailgun is not configured');
  }

  return mg.messages.create(MAILGUN_DOMAIN, {
    from: from || MAIL_FROM,
    to,
    subject,
    text,
    html,
  });
}
async function sendSesEmail({ to, from, subject, text, html, replyTo = [], traceId = '' }) {
  const normalizedTo = String(to || '').trim().toLowerCase();
  const normalizedFrom = String(from || MAIL_FROM).trim();
  const startedAt = Date.now();

  if (!isValidEmail(normalizedTo)) {
    throw new Error('Valid recipient email is required.');
  }

  if (!isValidEmail(normalizedFrom)) {
    throw new Error('Valid sender email is required.');
  }

  if (!hasSesApiCredentials()) {
    throw new Error('SES is not configured');
  }

  const payload = {
    FromEmailAddress: normalizedFrom,
    Destination: {
      ToAddresses: [normalizedTo],
    },
    Content: {
      Simple: {
        Subject: { Data: subject },
        Body: {
          Text: { Data: text || '' },
          Html: { Data: html || '' },
        },
      },
    },
  };

  if (replyTo && replyTo.length) {
    payload.ReplyToAddresses = replyTo;
  }
  console.log('[SES PAYLOAD]', JSON.stringify(payload, null, 2));
  const result = await sesApiRequest(
    'POST',
    '/v2/email/outbound-emails',
    payload
  );
  console.log('[SES] Full response:', JSON.stringify(result, null, 2));
  if (!result.ok) {
    console.error('[EMAIL][SES] rejected', { traceId, to: normalizedTo, subject, statusCode: result.statusCode || 500, elapsedMs: Date.now() - startedAt, message: result.message || '' });
    throw new Error(result.message || 'SES send failed');
  }

  const messageId = String(result.data?.MessageId || result.data?.messageId || '').trim();
  console.log('[EMAIL][SES] accepted', {
    traceId,
    to: normalizedTo,
    subject,
    statusCode: result.statusCode || 200,
    messageId,
    elapsedMs: Date.now() - startedAt,
  });

  return {
    delivery: 'ses',
    statusCode: result.statusCode || 200,
    messageId,
  };
}
async function sendConfiguredEmail({ to, from, subject, text, html, traceId = '' }) {
  const normalizedTo = String(to || '').trim().toLowerCase();
  const normalizedFrom = String(from || '').trim();
  if (!normalizedTo) {
    throw new Error('Recipient email is required');
  }
  if (!normalizedFrom) {
    throw new Error('Sender email is required');
  }
  if (hasSesApiCredentials()) {
    return await sendSesEmail({
     to: normalizedTo,
     from: normalizedFrom,
     subject,
     text,
     html,
     traceId,
    });
  }
  if (mg) {
    await sendMailgunEmail({ to: normalizedTo, from: normalizedFrom, subject, text, html });
    return { delivery: 'mailgun' };
  }

  const transporter = getTransporter();
  if (transporter) {
    await transporter.sendMail({ from: normalizedFrom, to: normalizedTo, subject, text, html });
    return { delivery: 'smtp' };
  }

  throw new Error('Email service is not configured');
}
const SERVICE_CATALOG = [
  {
    category: 'EXPERIENCE SESSION',
    name: 'Demo Session',
    priceInr: 4000,
    includes: '30 min consultation + hydrogen session',
    description: 'Demo hydrogen session for non-members with consultation.',
  },
  {
    category: 'HYDROGEN SESSION',
    name: 'H2 Single Session',
    priceInr: 4800,
    nonMemberPriceInr: 9500,
    memberPriceInr: 4800,
    includes: '1 Hydrogen Session',
    description:
      'Single hydrogen session for immediate recovery and cellular wellness support. Non-member pricing: Rs. 9,500.',
  },
  {
    category: 'HYDROGEN SESSION',
    name: 'H2 1 Week Program (4 Sessions)',
    priceInr: 12000,
    nonMemberPriceInr: 28000,
    memberPriceInr: 12000,
    includes: '4 Hydrogen Sessions in 1 week',
    description:
      'Structured weekly session plan designed for consistency and better recovery outcomes. Non-member pricing: Rs. 28,000.',
  },
  {
    category: 'HYDROGEN SESSION',
    name: 'H2 2 Week Program (8 Sessions)',
    priceInr: 22000,
    nonMemberPriceInr: 48000,
    memberPriceInr: 22000,
    includes: '8 Hydrogen Sessions in 2 weeks',
    description:
      'Enhanced two-week protocol to support sustained detox and energy optimization. Non-member pricing: Rs. 48,000.',
  },
  {
    category: 'HYDROGEN SESSION',
    name: 'H2 1 Month Program (16 Sessions)',
    priceInr: 32000,
    nonMemberPriceInr: 64000,
    memberPriceInr: 32000,
    includes: '16 Hydrogen Sessions in 1 month',
    description:
      'Monthly core plan for ongoing metabolic, inflammation, and vitality support. Non-member pricing: Rs. 64,000.',
  },
  {
    category: 'HYDROGEN SESSION',
    name: 'H2 2 Month Program (32 Sessions)',
    priceInr: 64000,
    nonMemberPriceInr: 128000,
    memberPriceInr: 64000,
    includes: '32 Hydrogen Sessions in 2 months',
    description:
      'Extended plan for sustained recovery and performance support with consistent hydrogen sessions. Non-member pricing: Rs. 1,28,000.',
  },
  {
    category: 'HYDROGEN SESSION',
    name: 'H2 Intensive 3 Month (90 Sessions)',
    priceInr: 100000,
    nonMemberPriceInr: 150000,
    memberPriceInr: 100000,
    includes: '90 Hydrogen Sessions in 3 months',
    description:
      'Long-cycle intensive plan built for deep and sustained wellness transformation. Non-member pricing: Rs. 1,50,000.',
  },
  {
    category: 'MEMBERSHIP SERVICES',
    name: 'Lab Tests',
    priceInr: 0,
    membershipOnly: true,
    includes: 'Comprehensive lab panel included for active members.',
    description: 'Membership-only benefit. Included in active membership.',
  },
  {
    category: 'MEMBERSHIP SERVICES',
    name: 'Oxidative Stress Marker Test',
    priceInr: 0,
    membershipOnly: true,
    includes: 'Oxidative stress marker test included for active members.',
    description: 'Membership-only benefit. Included in active membership.',
  },
  {
    category: 'MEMBERSHIP SERVICES',
    name: 'Radiology Services',
    priceInr: 0,
    membershipOnly: true,
    includes: 'Radiology services included for active members.',
    description: 'Membership-only benefit. Included in active membership.',
  },
  {
    category: 'IV THERAPIES',
    name: 'Gym Hero',
    priceInr: 4800,
    includes: 'Normal saline, B1, B2, B6, B12, Vitamin C, Magnesium, Glutathione',
    description:
      'Designed for fitness enthusiasts to support muscle recovery, hydration, energy production, and antioxidant support after intense workouts.',
  },
  {
    category: 'IV THERAPIES',
    name: 'Skin Luminosity',
    priceInr: 5900,
    includes: 'B1, B2, B6, B12, Vitamin C, Biotin, Zinc, Glutathione',
    description:
      'Promotes brighter, clearer skin by supporting collagen production, antioxidant protection, and overall skin health.',
  },
  {
    category: 'IV THERAPIES',
    name: 'Ultimate Immunity',
    priceInr: 6500,
    includes: 'Vitamin C, N-Acetyl Cysteine (NAC), Zinc, B1, B2, B6, B12, Alpha Lipoic Acid, Glutathione',
    description:
      'A powerful immune support blend that helps fight infections, reduce oxidative stress, and improve overall wellness.',
  },
  {
    category: 'IV THERAPIES',
    name: 'Hangover Cure',
    priceInr: 4500,
    includes: 'Normal saline, B1, B2, B6, B12, Glutathione, Magnesium, Ketorol, Ondansetron',
    description:
      'Rehydrates the body, relieves nausea and headache, and restores energy levels after alcohol consumption.',
  },
  {
    category: 'IV THERAPIES',
    name: 'Migraine',
    priceInr: 4500,
    includes: 'B1, B2, B6, B12, Magnesium, Ondansetron, Ketorol',
    description:
      'Helps reduce migraine intensity by easing pain, correcting deficiencies, and relieving nausea.',
  },
  {
    category: 'IV THERAPIES',
    name: 'Stress Buster',
    priceInr: 4500,
    includes: 'B1, B2, B6, B12, Vitamin C, Magnesium, Zinc',
    description:
      'Supports nervous system balance, reduces fatigue, and helps manage physical and mental stress.',
  },
  {
    category: 'IV THERAPIES',
    name: 'The House Drip',
    priceInr: 7500,
    includes:
      'B1, B2, B6, B12, Folic Acid, Vitamin C, Magnesium, Alpha Lipoic Acid, N-Acetyl Cysteine, Zinc, Biotin, L-Arginine, L-Carnitine',
    description:
      'A comprehensive wellness infusion designed for energy, immunity, detox support, metabolism, and overall vitality.',
  },
  {
    category: 'IV SHOTS',
    name: 'Recharge',
    priceInr: 2300,
    includes: 'B1, B2, B6, B12, Vitamin C',
    description: 'Quick energy booster that helps reduce fatigue and improve daily performance.',
  },
  {
    category: 'IV SHOTS',
    name: 'Focus',
    priceInr: 2900,
    includes: 'B1, B2, B6, B12, Glutathione',
    description: 'Supports mental clarity, concentration, and antioxidant protection.',
  },
  {
    category: 'IV SHOTS',
    name: 'Relax',
    priceInr: 2400,
    includes: 'Magnesium, Zinc, B1, B2, B6',
    description: 'Helps calm the nervous system, ease muscle tension, and promote relaxation.',
  },
  {
    category: 'IV SHOTS',
    name: 'Beauty',
    priceInr: 3500,
    includes: 'B1, B2, B3, B5, B6, Biotin, Vitamin C, Zinc, Glutathione',
    description: 'Enhances skin glow, supports hair and nail strength, and provides antioxidant benefits.',
  },
  {
    category: 'IV SHOTS',
    name: 'Gym Pump',
    priceInr: 3300,
    includes: 'B1, B2, B6, Glutathione, L-Arginine, L-Carnitine',
    description: 'Improves blood flow, endurance, and workout performance.',
  },
  {
    category: 'IV SHOTS',
    name: 'Detox',
    priceInr: 3800,
    includes: 'Vitamin C, N-Acetyl Cysteine, Zinc, Glutathione',
    description: 'Supports liver function, detoxification pathways, and cellular antioxidant defense.',
  },
  {
    category: 'IV SHOTS',
    name: 'Immunity Boost',
    priceInr: 3900,
    includes: 'B1, B2, B6, Vitamin C, N-Acetyl Cysteine, Zinc, Glutathione',
    description: 'Strengthens immune response and helps protect against infections.',
  },
  {
    category: 'IV SHOTS',
    name: 'The House Push',
    priceInr: 4800,
    includes: 'B1, B2, B6, B12, Vitamin C, Biotin, N-Acetyl Cysteine, Zinc, Glutathione',
    description: 'A premium wellness shot designed for full-body support, energy enhancement, and immune strengthening.',
  },
];

const MEMBERSHIP_PLANS = [
  {
    id: 'h2_single',
    name: '1 Person Membership',
    peopleCount: 1,
    priceInr: 84000,
    validityDays: 365,
    h2SessionsIncluded: 16,
    perks:
      'Includes lab tests, oxidative stress marker test, radiology services, concierge primary care, and 16 H2 sessions.',
  },
  {
    id: 'h2_two',
    name: '2 Person Membership',
    peopleCount: 2,
    priceInr: 160000,
    validityDays: 365,
    h2SessionsIncluded: 32,
    perks: '',
  },
  {
    id: 'h2_four',
    name: '4 Person Membership',
    peopleCount: 4,
    priceInr: 288000,
    validityDays: 365,
    h2SessionsIncluded: 64,
    perks: '',
  },
  {
    id: 'h2_add_person',
    name: 'Add Person',
    peopleCount: 1,
    priceInr: 78000,
    validityDays: 365,
    h2SessionsIncluded: 16,
    perks:
      'Add one more member to an existing plan with lab tests, oxidative stress marker test, radiology services, and hydrogen pricing benefits.',
  },
];
const MEMBERSHIP_VALIDITY_DAYS = Number(MEMBERSHIP_PLANS.find((plan) => plan.id === 'h2_single')?.validityDays || 365);
const HYDROGEN_FREE_SESSIONS_PER_USER = 16;

const app = express();
const connection = require("./config/db");
const cors = require("cors");
const corsOptions = {
  origin(origin, callback) {
    if (!origin) {
      callback(null, true);
      return;
    }
    const normalizedOrigin = normalizeOriginValue(origin);
    if (!HAS_EXPLICIT_CORS_ORIGINS) {
      // Fallback for deployments where FRONTEND_ORIGINS/API_BASE_URL is not configured yet.
      callback(null, true);
      return;
    }
    if (ALLOWED_CORS_ORIGINS.includes(normalizedOrigin) || isLocalDevOrigin(normalizedOrigin)) {
      callback(null, true);
      return;
    }
    const error = new Error(`CORS origin not allowed: ${normalizedOrigin || origin}`);
    error.status = 403;
    callback(error);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
};
app.use(cors(corsOptions));
app.options('/{*any}', cors(corsOptions));
app.use((err, req, res, next) => {
  if (String(err?.message || '').toLowerCase().includes('cors origin not allowed')) {
    return res.status(Number(err?.status || 403)).json({
      message: 'CORS origin not allowed for this API. Add your frontend URL to FRONTEND_ORIGINS.',
      origin: String(req.headers.origin || ''),
    });
  }
  return next(err);
});
app.set('trust proxy', 1);
const dataDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const uploadsDir = path.resolve(process.env.UPLOADS_DIR || path.join(__dirname, 'uploads'));
const dbPath = path.join(dataDir, 'booking.db');

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const db = new Database(dbPath, { timeout: 5000 });
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');
db.pragma('synchronous = NORMAL');

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Promise Rejection at:', promise, 'reason:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception thrown:', err?.stack || err);
});
const razorpayConfigError = getRazorpayConfigError();
const RAZORPAY_UNAVAILABLE_MESSAGE = razorpayConfigError || 'Razorpay is not configured';
const razorpay = !razorpayConfigError
  ? new Razorpay({ key_id: RAZORPAY_KEY_ID, key_secret: RAZORPAY_KEY_SECRET })
  : null;

if (razorpayConfigError && (RAZORPAY_KEY_ID || RAZORPAY_KEY_SECRET || process.env.RAZORPAY_MODE)) {
  console.warn(`Razorpay disabled: ${razorpayConfigError}`);
} else if (razorpay) {
  console.log(`Razorpay enabled in ${RAZORPAY_MODE.toUpperCase()} mode.`);
}

migrate();
seedAdmin();
configureGoogleOAuth();

const requestCounters = new Map();

function loadEnvFromFile(filePath) {
  if (!fs.existsSync(filePath)) return;

  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = String(rawLine || '').trim();
    if (!line || line.startsWith('#')) continue;

    const separatorIndex = line.indexOf('=');
    if (separatorIndex <= 0) continue;

    const key = line.slice(0, separatorIndex).trim();
    if (!key || process.env[key] !== undefined) continue;

    let value = line.slice(separatorIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    process.env[key] = value;
  }
}

function normalizeEnvValue(value) {
  let normalized = String(value || '').trim();
  if (
    (normalized.startsWith('"') && normalized.endsWith('"')) ||
    (normalized.startsWith("'") && normalized.endsWith("'"))
  ) {
    normalized = normalized.slice(1, -1).trim();
  }
  return normalized;
}

function parseBooleanEnv(value, fallback = false) {
  const normalized = normalizeEnvValue(value).toLowerCase();
  if (!normalized) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function normalizeOriginValue(value) {
  const normalized = normalizeEnvValue(value);
  if (!normalized) return '';
  return normalized.replace(/\/+$/, '');
}

function isLocalDevOrigin(origin) {
  const normalized = normalizeOriginValue(origin);
  if (!normalized) return false;
  try {
    const parsed = new URL(normalized);
    const host = String(parsed.hostname || '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1';
  } catch {
    return false;
  }
}

function deriveBookingSenderEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized.includes('@')) return normalized;
  const [, domain = ''] = normalized.split('@');
  if (!domain) return normalized;
  return `bookings@${domain}`;
}

function buildMarketingHeaders() {
  const rawValue = String(MARKETING_LIST_UNSUBSCRIBE || '').trim();
  if (!rawValue) return {};
  const value = rawValue.includes('<') ? rawValue : `<${rawValue}>`;
  return {
    'List-Unsubscribe': value,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

function uniqueValidEmails(values = []) {
  const seen = new Set();
  const emails = [];
  for (const value of values) {
    const email = String(value || '').trim().toLowerCase();
    if (!email || seen.has(email) || !isValidEmail(email)) continue;
    seen.add(email);
    emails.push(email);
  }
  return emails;
}

function getSendGridBookingSenderCandidates() {
  return uniqueValidEmails([
    SENDGRID_BOOKING_FROM_EMAIL,
    SENDGRID_BOOKING_VERIFIED_SENDER,
    SENDGRID_FROM_EMAIL,
    SENDGRID_OTP_FROM_EMAIL,
  ]);
}

function extractSendGridErrorDetails(error) {
  const statusCode = Number(error?.code || error?.response?.statusCode || 500);
  const body = error?.response?.body;
  const errors = Array.isArray(body?.errors) ? body.errors : [];
  const detail = errors
    .map((entry) => String(entry?.message || entry?.field || '').trim())
    .filter(Boolean)
    .join(' | ');

  return {
    statusCode,
    detail,
    responseBody: body || null,
  };
}

const TRACKED_PAYMENT_LINK_EVENTS = new Set(['delivered', 'open', 'click', 'bounce', 'deferred', 'spamreport', 'dropped']);

function normalizePaymentLinkEventName(value) {
  const eventName = String(value || '').trim().toLowerCase();
  if (!eventName) return '';
  if (eventName === 'opened') return 'open';
  if (eventName === 'clicked') return 'click';
  if (eventName === 'bounced') return 'bounce';
  return eventName;
}

function buildPaymentLinkEventDedupeKey({ bookingId, eventName, recipient, messageId, sgEventId, eventAt, detail }) {
  const source = [
    String(bookingId || ''),
    String(eventName || ''),
    String(recipient || '').toLowerCase(),
    String(messageId || ''),
    String(sgEventId || ''),
    String(eventAt || ''),
    String(detail || ''),
  ].join('|');
  return crypto.createHash('sha256').update(source).digest('hex');
}

function parseIsoDateOnly(value) {
  const normalized = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return null;
  return normalized;
}

function buildDateRangeFilter({ startDate, endDate, sqlColumn }) {
  const from = parseIsoDateOnly(startDate);
  const to = parseIsoDateOnly(endDate);
  if (from && to && from > to) {
    return { error: 'startDate cannot be after endDate' };
  }
  const clauses = [];
  const params = [];
  if (from) {
    clauses.push(`date(${sqlColumn}) >= date(?)`);
    params.push(from);
  }
  if (to) {
    clauses.push(`date(${sqlColumn}) <= date(?)`);
    params.push(to);
  }
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params, from, to };
}

async function verifySendGridWebhookSignature(req) {
  if (!SENDGRID_WEBHOOK_PUBLIC_KEY) {
    if (IS_PRODUCTION) {
      return { ok: false, statusCode: 500, message: 'SENDGRID_WEBHOOK_PUBLIC_KEY is not configured.' };
    }
    return { ok: true, skipped: true };
  }

  const signature = String(req.headers['x-twilio-email-event-webhook-signature'] || '').trim();
  const timestamp = String(req.headers['x-twilio-email-event-webhook-timestamp'] || '').trim();
  if (!signature || !timestamp) {
    return { ok: false, statusCode: 401, message: 'Missing SendGrid webhook signature headers.' };
  }

  const timestampSeconds = Number(timestamp);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(timestampSeconds) || Math.abs(nowSeconds - timestampSeconds) > SENDGRID_WEBHOOK_TOLERANCE_SECONDS) {
    return { ok: false, statusCode: 401, message: 'Webhook signature timestamp is outside tolerance window.' };
  }

  const rawBody = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(req.body || []);
  const publicKeyBytes = Buffer.from(SENDGRID_WEBHOOK_PUBLIC_KEY, 'base64');
  const signatureBytes = Buffer.from(signature, 'base64');
  if (!publicKeyBytes.length || !signatureBytes.length) {
    return { ok: false, statusCode: 401, message: 'Invalid SendGrid webhook signature encoding.' };
  }

  try {
    const key = await crypto.webcrypto.subtle.importKey('raw', publicKeyBytes, { name: 'Ed25519' }, false, ['verify']);
    const payload = Buffer.from(`${timestamp}${rawBody}`, 'utf8');
    const verified = await crypto.webcrypto.subtle.verify('Ed25519', key, signatureBytes, payload);
    if (!verified) {
      return { ok: false, statusCode: 401, message: 'SendGrid webhook signature verification failed.' };
    }
    return { ok: true };
  } catch (error) {
    console.error('SendGrid webhook signature verification error:', String(error?.message || error));
    return { ok: false, statusCode: 401, message: 'Unable to verify SendGrid webhook signature.' };
  }
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function getRazorpayConfigError() {
  if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
    return 'Razorpay is not configured';
  }

  if (RAZORPAY_MODE === 'live') {
    if (!RAZORPAY_KEY_ID.startsWith('rzp_live_')) {
      return 'Invalid live key. Live mode requires rzp_live_* credentials.';
    }
    return null;
  }

  if (RAZORPAY_MODE === 'test') {
    if (!RAZORPAY_KEY_ID.startsWith('rzp_test_')) {
      return 'Invalid test key. Test mode requires rzp_test_* credentials.';
    }
    return null;
  }

  return 'RAZORPAY_MODE must be either "test" or "live".';
}

app.use(
  express.json({
    verify: (req, _res, buf) => {
      if (String(req.originalUrl || '').startsWith('/api/webhooks/sendgrid')) {
        req.rawBody = buf.toString('utf8');
      }
    },
  })
);
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    console.error('Invalid JSON received:', req.method, req.originalUrl || req.url);
    return res.status(400).json({ message: 'Invalid JSON body.' });
  }
  return next(err);
});
app.get("/users", (req, res) => {
  connection.query("SELECT * FROM users", (err, results) => {
    if (err) return res.status(500).send(err);
    res.json(results);
  });
});
app.use(cookieParser());
app.use(
  session({
    secret: JWT_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: getSessionCookieOptions(),
  })
);
app.use(passport.initialize());
app.use(passport.session());
app.use((req, res, next) => {
  const host = String(req.get('host') || '').toLowerCase().split(':')[0];
  if (host === 'h2houseofhealth.com') {
    return res.redirect(301, `https://www.h2houseofhealth.com${req.originalUrl || req.url}`);
  }
  next();
});

// ─── Search Engine Core Files ───────────────────────────────────────────────
app.get('/robots.txt', (_req, res) => {
  res.type('text/plain').sendFile(path.join(WEBSITE_ROOT, 'robots.txt'));
});

app.get('/sitemap.xml', (_req, res) => {
  res.type('application/xml').sendFile(path.join(WEBSITE_ROOT, 'sitemap.xml'));
});

app.use((req, res, next) => {
  const pathName = String(req.path || '');
  if (
    pathName === '/booking/app.js' ||
    pathName === '/booking/index.html' ||
    pathName === '/booking/styles.css'
  ) {
    res.setHeader('Cache-Control', 'no-store');
  }
  return next();
});

// ─── 301 Redirect from legacy /merch/ to /merch/wellness-products/ ──────────
app.get(['/merch', '/merch/', '/merch/index.html'], (req, res, next) => {
  if (req.path.startsWith('/merch/wellness-products')) {
    return next();
  }
  const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  return res.redirect(301, `/merch/wellness-products/${query}`);
});

app.get(['/merch/wellness-products', '/merch/wellness-products/'], (req, res) => {
  if (req.path === '/merch/wellness-products') {
    const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    return res.redirect(301, `/merch/wellness-products/${query}`);
  }
  res.sendFile(path.join(WEBSITE_ROOT, 'merch', 'wellness-products', 'index.html'));
});

// ─── 301 Redirect legacy individual product pages to /merch/wellness-products/ ───
app.get([
  '/products/hoodies',
  '/products/hoodies/',
  '/products/hoodies.html',
  '/products/molecular-hydrogen-water-bottles',
  '/products/molecular-hydrogen-water-bottles/',
  '/products/molecular-hydrogen-water-bottles.html',
  '/products/spray-bottle',
  '/products/spray-bottle/',
  '/products/spray-bottle.html'
], (req, res) => {
  const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  return res.redirect(301, `/merch/wellness-products/${query}`);
});

app.use('/booking', express.static(path.join(__dirname)));
app.use('/merch', express.static(path.join(WEBSITE_ROOT, 'merch'), {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.js') || filePath.endsWith('.css') || filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  },
}));
app.use('/uploads', express.static(uploadsDir));

const merchImageUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      cb(null, `merch_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: AVATAR_MAX_SIZE_BYTES },
  fileFilter: (_req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
    cb(ok ? null : new Error('Only JPG, PNG, or WEBP images are allowed'), ok);
  },
});

// Mount Merch API routes
const mountMerchApi = require('./merch-api');
mountMerchApi(app, {
  db,
  razorpay,
  RAZORPAY_KEY_ID,
  RAZORPAY_KEY_SECRET,
  JWT_SECRET,
  jwt,
  merchImageUpload,
  sendMerchEmail: ({ to, subject, text, html }) => sendConfiguredEmail({
    to,
    from: MAIL_FROM,
    subject,
    text,
    html,
  }),
  couponHelpers: {
    normalizeCouponCode,
    getCouponByCode,
    validateCouponForUser,
    recordCouponRedemption,
  },
});

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      cb(null, `avatar_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`);
    },
  }),
  limits: {
    fileSize: AVATAR_MAX_SIZE_BYTES,
  },
  fileFilter: (_req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
    cb(ok ? null : new Error('Only JPG, PNG, or WEBP images are allowed'), ok);
  },
});

function healthHandler(_req, res) {
  res.set('Cache-Control', 'no-store');
  try {
    db.prepare('SELECT 1').get();
    res.json({ ok: true, db: 'up', uptimeSeconds: Math.round(process.uptime()) });
  } catch (error) {
    console.error('Health check failed:', error.message);
    res.status(503).json({ ok: false, db: 'down' });
  }
}

app.get(['/health', '/api/health'], healthHandler);

function sanitizeAuthReturnUrl(raw) {
  if (!raw || typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.startsWith('/\\')) {
    return trimmed;
  }
  return '/';
}

app.get('/api/auth/config', (_req, res) => {
  res.json({
    googleOAuthEnabled: GOOGLE_OAUTH_ENABLED,
  });
});

app.get('/auth/google', ensureGoogleOAuthConfigured, (req, res, next) => {
  const returnTo = sanitizeAuthReturnUrl(req.query.returnTo || req.query.state || '/');
  const state = Buffer.from(JSON.stringify({ returnTo })).toString('base64url');
  passport.authenticate('google', {
    scope: ['profile', 'email'],
    state,
  })(req, res, next);
});

app.get('/auth/google/callback', ensureGoogleOAuthConfigured, (req, res, next) => {
  let returnTo = '/';
  if (req.query.state) {
    try {
      const decoded = JSON.parse(Buffer.from(String(req.query.state), 'base64url').toString('utf8'));
      if (decoded && typeof decoded.returnTo === 'string') {
        returnTo = sanitizeAuthReturnUrl(decoded.returnTo);
      }
    } catch {
      if (typeof req.query.state === 'string' && req.query.state.startsWith('/')) {
        returnTo = sanitizeAuthReturnUrl(req.query.state);
      }
    }
  }

  const isMerch = returnTo.startsWith('/merch');
  const failureRedirect = isMerch ? '/merch/auth.html?auth_error=google' : '/booking/?auth_error=google';

  passport.authenticate('google', { session: true }, (error, user) => {
    if (error) {
      console.error('Google OAuth callback error:', String(error?.message || error));
      return res.redirect(failureRedirect);
    }

    if (!user) {
      return res.redirect(failureRedirect);
    }

    req.logIn(user, (loginError) => {
      if (loginError) {
        console.error('Google OAuth login error:', String(loginError?.message || loginError));
        return res.redirect(failureRedirect);
      }

      const token = setAuthCookie(req, res, user);
      app.locals.merchGuestOrderSync?.(user);

      if (user.role === 'admin') {
        if (isMerch) {
          return res.redirect('/merch/admin/index.html');
        }
        return res.redirect(`/booking/#auth_token=${encodeURIComponent(token)}`);
      }

      if (isMerch || !returnTo.startsWith('/booking')) {
        return res.redirect(returnTo);
      }

      if (returnTo.includes('#')) {
        const [basePath, hashPart] = returnTo.split('#');
        const hashParams = new URLSearchParams(hashPart);
        hashParams.set('auth_token', token);
        return res.redirect(`${basePath}#${hashParams.toString()}`);
      }

      const cleanReturnTo = returnTo.includes('?') ? returnTo : (returnTo.endsWith('/') ? returnTo : `${returnTo}/`);
      return res.redirect(`${cleanReturnTo}#auth_token=${encodeURIComponent(token)}`);
    });
  })(req, res, next);
});

app.use('/api/auth', rateLimit({ windowMs: 60_000, max: 40 }));

function getMobileVariants(mobile) {
  const raw = String(mobile || '').trim();
  if (!raw) return [];
  const digits = raw.replace(/\D/g, '');
  const withoutPlus = raw.replace(/^\+/, '').replace(/[\s\-()]/g, '');
  let local = digits;
  if (digits.length === 12 && digits.startsWith('91')) {
    local = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('1')) {
    local = digits.slice(1);
  } else if ((digits.length === 12 || digits.length === 13) && digits.startsWith('44')) {
    local = digits.slice(2);
    if (local.startsWith('0')) local = local.slice(1);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    local = digits.slice(1);
  }

  const variants = new Set();
  variants.add(raw);
  variants.add(withoutPlus);
  variants.add(digits);
  variants.add(local);
  if (local.length === 10) {
    variants.add(`+91${local}`);
    variants.add(`91${local}`);
    variants.add(`0${local}`);
  }
  return Array.from(variants).filter(Boolean);
}

function findUserByMobile(mobile, excludeUserId = null) {
  const variants = getMobileVariants(mobile);
  if (!variants.length) return null;
  const placeholders = variants.map(() => '?').join(', ');
  let sql = `SELECT * FROM users WHERE (mobile IN (${placeholders}) OR (length(replace(replace(replace(replace(mobile, ' ', ''), '-', ''), '+', ''), '(', '')) >= 10 AND substr(replace(replace(replace(replace(mobile, ' ', ''), '-', ''), '+', ''), '(', ''), -10) = ?))`;
  const params = [...variants];
  const digits = String(mobile || '').replace(/\D/g, '');
  const last10 = digits.slice(-10);
  params.push(last10.length === 10 ? last10 : digits);

  if (excludeUserId) {
    sql += ' AND id != ?';
    params.push(Number(excludeUserId));
  }
  sql += ' ORDER BY CASE WHEN email IS NOT NULL AND email != \'\' AND email NOT LIKE \'%@h2houseofhealth.local\' AND email NOT LIKE \'%@h2health.local\' THEN 0 ELSE 1 END, id ASC LIMIT 1';
  return db.prepare(sql).get(...params);
}

function getLatestSignupOtp(mobile) {
  return db.prepare(
    `SELECT id, otp, expires_at AS expiresAt, verified
     FROM login_otps
     WHERE mobile = ? AND purpose = 'signup'
     ORDER BY id DESC
     LIMIT 1`
  ).get(mobile);
}

function expireSignupOtps(mobile) {
  db.prepare(
    `DELETE FROM login_otps
     WHERE mobile = ? AND purpose = 'signup' AND expires_at < ?`
  ).run(mobile, new Date().toISOString());
}

async function issueSignupWhatsAppOtp(mobile) {
  expireSignupOtps(mobile);
  const recentRows = db.prepare(
    `SELECT created_at AS createdAt
     FROM login_otps
     WHERE mobile = ? AND purpose = 'signup'
     ORDER BY id DESC
     LIMIT ?`
  ).all(mobile, SIGNUP_WHATSAPP_OTP_MAX_SENDS);
  const windowStart = Date.now() - SIGNUP_WHATSAPP_OTP_WINDOW_MINUTES * 60 * 1000;
  const recentCount = recentRows.filter((row) => new Date(row.createdAt).getTime() >= windowStart).length;
  if (recentCount >= SIGNUP_WHATSAPP_OTP_MAX_SENDS) {
    return {
      ok: false,
      statusCode: 429,
      message: 'Too many OTP requests. Please try again later.',
    };
  }

  const otp = generateOtp();
  const expiresAt = new Date(Date.now() + WHATSAPP_OTP_TTL_MINUTES * 60 * 1000).toISOString();
  const result = db.prepare(
    `INSERT INTO login_otps (mobile, otp, expires_at, verified, purpose, created_at)
     VALUES (?, ?, ?, 0, 'signup', ?)`
  ).run(mobile, otp, expiresAt, new Date().toISOString());

  const whatsappResult = await sendWhatsAppMessage(
    mobile,
    'login_otp',
    [otp],
    [{
      type: 'button',
      sub_type: 'url',
      index: '0',
      parameters: [{ type: 'text', text: otp }],
    }]
  );
  if (!whatsappResult.ok) {
    db.prepare('DELETE FROM login_otps WHERE id = ?').run(result.lastInsertRowid);
    return whatsappResult;
  }

  return { ok: true, otp, statusCode: whatsappResult.statusCode, messageId: whatsappResult.messageId };
}

function verifySignupWhatsAppOtp(mobile, otp) {
  const latestOtp = getLatestSignupOtp(mobile);
  if (!latestOtp) return { ok: false, statusCode: 400, message: 'OTP not found. Please request a new OTP.' };
  if (Number(latestOtp.verified) === 1) return { ok: false, statusCode: 400, message: 'OTP has already been used.' };
  if (new Date(latestOtp.expiresAt).getTime() < Date.now()) {
    db.prepare('DELETE FROM login_otps WHERE id = ?').run(latestOtp.id);
    return { ok: false, statusCode: 400, message: 'OTP expired. Please request a new OTP.' };
  }
  if (String(latestOtp.otp) !== otp) return { ok: false, statusCode: 401, message: 'Invalid OTP.' };
  db.prepare('UPDATE login_otps SET verified = 1 WHERE id = ?').run(latestOtp.id);
  db.prepare('DELETE FROM login_otps WHERE mobile = ? AND purpose = \'signup\' AND id <> ?').run(mobile, latestOtp.id);
  return { ok: true, otpId: latestOtp.id };
}

app.post('/api/auth/register/start', async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!name || !email) {
    return res.status(400).json({ message: 'name and email are required' });
  }

  if (!isValidEmail(email)) {
    return res.status(400).json({ message: 'Please enter a valid email address.' });
  }
  const emailPolicyCheck = await validateSignupEmail(email);
  if (!emailPolicyCheck.valid) {
    return res.status(400).json({ message: emailPolicyCheck.message });
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    return res.status(409).json({ message: 'email already registered' });
  }

  const pendingCooldown = db
    .prepare("SELECT strftime('%s', created_at) AS createdAtEpoch FROM pending_registrations WHERE email = ?")
    .get(email);
  const pendingCreatedAtMs = Number(pendingCooldown?.createdAtEpoch || 0) * 1000;
  if (pendingCreatedAtMs > 0) {
    const elapsedMs = Date.now() - pendingCreatedAtMs;
    if (elapsedMs >= 0 && elapsedMs < OTP_RESEND_COOLDOWN_SECONDS * 1000) {
      const retryAfterSeconds = Math.ceil((OTP_RESEND_COOLDOWN_SECONDS * 1000 - elapsedMs) / 1000);
      return res.status(429).json({
        message: `Please wait ${retryAfterSeconds}s before requesting another signup OTP.`,
        retryAfterSeconds,
      });
    }
  }

  const otp = generateOtp();
  const otpHash = hashOtp(otp);
  const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000).toISOString();
  const placeholderPasswordHash = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 10);
  db.prepare(
    `INSERT INTO pending_registrations (email, name, password_hash, otp_hash, expires_at, attempts_left, otp_verified, created_at)
     VALUES (?, ?, ?, ?, ?, 5, 0, datetime('now'))
     ON CONFLICT(email) DO UPDATE SET
       name = excluded.name,
       password_hash = excluded.password_hash,
       otp_hash = excluded.otp_hash,
       expires_at = excluded.expires_at,
       attempts_left = 5,
       otp_verified = 0,
       created_at = datetime('now')`
  ).run(email, name, placeholderPasswordHash, otpHash, expiresAt);

  const mailResult = await sendOtpEmail(email, otp, 'signup');
  if (!mailResult.ok) {
    return res.status(mailResult.statusCode || 500).json({ message: mailResult.message });
  }
  const responsePayload = {
    message: mailResult.message || `Signup OTP sent to ${email}. It expires in ${OTP_TTL_MINUTES} minutes.`,
    otpRequired: true,
    verificationRequired: true,
  };
  if (SHOW_DEV_OTP_IN_UI) {
    responsePayload.devOtp = otp;
  }
  return res.status(200).json(responsePayload);
});

app.post('/api/auth/signup/send-whatsapp-otp', async (req, res) => {
  const mobile = normalizeWhatsAppMobile(req.body?.mobile);
  if (!mobile) {
    return res.status(400).json({ message: 'Enter a valid mobile number with country code.' });
  }

  const existingUser = findUserByMobile(mobile);
  if (existingUser) {
    return res.status(409).json({ message: 'mobile number already registered' });
  }

  const result = await issueSignupWhatsAppOtp(mobile);
  if (!result.ok) {
    return res.status(result.statusCode || 502).json({ message: result.message });
  }
  const response = { success: true, message: 'WhatsApp signup OTP sent.' };
  if (SHOW_DEV_OTP_IN_UI) response.devOtp = result.otp;
  return res.json(response);
});

app.post('/api/auth/signup/verify', (req, res) => {
  const mobile = normalizeWhatsAppMobile(req.body?.mobile);
  const otp = String(req.body?.otp || '').trim();
  const name = String(req.body?.name || '').trim();
  if (!mobile || !/^\d{6}$/.test(otp) || !name) {
    return res.status(400).json({ message: 'mobile, otp, and name are required' });
  }
  if (findUserByMobile(mobile)) {
    return res.status(409).json({ message: 'mobile number already registered' });
  }

  const verification = verifySignupWhatsAppOtp(mobile, otp);
  if (!verification.ok) return res.status(verification.statusCode).json({ message: verification.message });

  const passwordHash = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 10);
  const result = db.transaction(() => db.prepare(
    `INSERT INTO users (name, email, mobile, mobile_verified, password_hash, role, created_at)
     VALUES (?, NULL, ?, 1, ?, 'user', datetime('now'))`
  ).run(name, mobile, passwordHash))();
  const userId = Number(result.lastInsertRowid);
  const user = syncMembershipForUser({ userId }) || { id: userId, name, email: '', mobile, role: 'user' };
  app.locals.merchGuestOrderSync?.(user);
  const token = setAuthCookie(req, res, user);
  return res.status(201).json({ id: userId, user, token });
});

app.post('/api/auth/register', async (_req, res) => {
  return res.status(410).json({
    message: 'Signup flow changed. Use /api/auth/register/start, /api/auth/register/verify, and /api/auth/register/complete.',
  });
});

app.post('/api/auth/register/verify-email', async (req, res) => {
  return res.status(410).json({
    message: 'Use /api/auth/register/start with name and email to begin signup.',
  });
});

app.post('/api/auth/register/verify', (req, res) => {
  const { email, otp } = req.body || {};
  if (!email || !otp) {
    return res.status(400).json({ message: 'email and otp are required' });
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  if (!isValidEmail(normalizedEmail)) {
    return res.status(400).json({ message: 'Please enter a valid email address.' });
  }
  const pending = db.prepare(
    `SELECT email, name, otp_hash AS otpHash, expires_at AS expiresAt, attempts_left AS attemptsLeft, otp_verified AS otpVerified
     FROM pending_registrations
     WHERE email = ?`
  ).get(normalizedEmail);

  if (!pending) {
    return res.status(404).json({ message: 'No pending registration found. Please register again.' });
  }

  if (Number(pending.otpVerified) === 1) {
    return res.json({
      verified: true,
      verificationStatus: 'SUCCESS',
      message: 'OTP already verified. Please set your password to complete signup.',
    });
  }

  if (new Date(pending.expiresAt).getTime() < Date.now()) {
    db.prepare('DELETE FROM pending_registrations WHERE email = ?').run(normalizedEmail);
    return res.status(400).json({ message: 'OTP expired. Please register again.' });
  }

  const isOtpValid = hashOtp(String(otp).trim()) === pending.otpHash;
  if (!isOtpValid) {
    db.prepare(
      'UPDATE pending_registrations SET attempts_left = attempts_left - 1 WHERE email = ?'
    ).run(normalizedEmail);

    const updated = db
      .prepare('SELECT attempts_left AS attemptsLeft FROM pending_registrations WHERE email = ?')
      .get(normalizedEmail);

    if (!updated || updated.attemptsLeft <= 0) {
      db.prepare('DELETE FROM pending_registrations WHERE email = ?').run(normalizedEmail);
      return res.status(400).json({ message: 'Too many invalid OTP attempts. Please register again.' });
    }

    return res.status(400).json({ message: `Invalid OTP. ${updated.attemptsLeft} attempts left.` });
  }

  const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
  if (existingUser) {
    db.prepare('DELETE FROM pending_registrations WHERE email = ?').run(normalizedEmail);
    return res.status(409).json({ message: 'email already registered' });
  }

  db.prepare(
    `UPDATE pending_registrations
     SET otp_verified = 1, otp_hash = '', expires_at = datetime('now'), attempts_left = 0
     WHERE email = ?`
  ).run(normalizedEmail);

  return res.json({
    verified: true,
    verificationStatus: 'SUCCESS',
    message: 'OTP verified. Now set your password to complete signup.',
  });
});

app.post('/api/auth/register/complete', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!email || !password) {
    return res.status(400).json({ message: 'email and password are required' });
  }
  if (!isValidEmail(email)) {
    return res.status(400).json({ message: 'Please enter a valid email address.' });
  }
  const emailPolicyCheck = await validateSignupEmail(email);
  if (!emailPolicyCheck.valid) {
    return res.status(400).json({ message: emailPolicyCheck.message });
  }

  if (String(password).length < 8) {
    return res.status(400).json({ message: 'password must be at least 8 characters' });
  }

  const pending = db.prepare(
    `SELECT email, name, mobile, otp_verified AS otpVerified
     FROM pending_registrations
     WHERE email = ?`
  ).get(email);
  if (!pending) {
    return res.status(404).json({ message: 'No pending signup found. Start registration again.' });
  }

  if (Number(pending.otpVerified) !== 1) {
    return res.status(400).json({ message: 'Please verify signup OTP first.' });
  }
  const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existingUser) {
    db.prepare('DELETE FROM pending_registrations WHERE email = ?').run(email);
    return res.status(409).json({ message: 'email already registered' });
  }

  const passwordHash = bcrypt.hashSync(password, 10);
  const result = db
    .prepare(
      `INSERT INTO users (name, email, mobile, mobile_verified, password_hash, role, created_at)
       VALUES (?, ?, NULL, 0, ?, 'user', datetime('now'))`
    )
    .run(String(pending.name || '').trim() || 'User', email, passwordHash);

  db.prepare('DELETE FROM pending_registrations WHERE email = ?').run(email);

  const user = syncMembershipForUser({ userId: Number(result.lastInsertRowid), email }) || {
    id: Number(result.lastInsertRowid),
    name: String(pending.name || 'User'),
    email,
    role: 'user',
    membershipStatus: 'inactive',
    membershipPlan: '',
    membershipStartedAt: null,
    membershipExpiresAt: null,
    membershipPeopleCount: null,
    membershipSubscriptionId: null,
  };
  app.locals.merchGuestOrderSync?.(user);
  transferGuestBookingsToUserByEmail(email, user.id);
  const token = setAuthCookie(req, res, user);
  return res.status(201).json({ user, token });
});

app.post('/api/auth/login', (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ message: 'email and password are required' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
  if (!isValidEmail(normalizedEmail)) {
    return res.status(400).json({ message: 'Please enter a valid email address.' });
  }
    let user = null;
    try {
      user = db
        .prepare(
          `SELECT id, name, email, password_hash, role, age, gender, mobile, avatar_url AS avatarUrl,
                  membership_status AS membershipStatus, membership_plan AS membershipPlan,
                  membership_started_at AS membershipStartedAt, membership_expires_at AS membershipExpiresAt,
                  membership_people_count AS membershipPeopleCount,
                  membership_subscription_id AS membershipSubscriptionId
           FROM users
           WHERE email = ?`
        )
        .get(normalizedEmail);
    } catch {
      // Older DB schema fallback.
      user = db
        .prepare(
          `SELECT id, name, email, password_hash, role, age, gender, mobile
           FROM users
           WHERE email = ?`
        )
        .get(normalizedEmail);
    }

    if (!user) {
      return res.status(404).json({ message: 'User not found. Please register.' });
    }

    const passwordHash = String(user.password_hash || '').trim();
    if (!passwordHash) {
      return res.status(500).json({
        message: 'This account is missing a password. Please contact support or reseed the admin account.',
      });
    }

    let passwordMatches = false;
    try {
      passwordMatches = bcrypt.compareSync(String(password), passwordHash);
    } catch {
      return res.status(500).json({ message: 'Stored password format is invalid. Please reset your password.' });
    }

    if (!passwordMatches) {
      return res.status(401).json({ message: 'Invalid password.' });
    }

    let syncedUser = null;
    try {
      syncedUser = syncMembershipForUser({ userId: Number(user.id), email: normalizedEmail }) || getUserProfileById(Number(user.id));
    } catch {
      syncedUser = null;
    }
    app.locals.merchGuestOrderSync?.(syncedUser || user);
    transferGuestBookingsToUserByEmail(normalizedEmail, Number(user.id));

    const authSource = syncedUser || user;
    const authUser = {
      id: Number(authSource.id),
      name: String(authSource.name),
      email: authSource.email ? String(authSource.email) : '',
      role: String(authSource.role || 'user'),
      age: authSource.age ?? null,
      gender: authSource.gender || '',
      mobile: authSource.mobile || '',
      avatarUrl: authSource.avatarUrl || '',
      membershipStatus: authSource.membershipStatus || 'inactive',
      membershipPlan: authSource.membershipPlan || '',
      membershipStartedAt: authSource.membershipStartedAt || null,
      membershipExpiresAt: authSource.membershipExpiresAt || null,
      membershipPeopleCount: authSource.membershipPeopleCount ?? null,
      membershipSubscriptionId: authSource.membershipSubscriptionId || null,
    };

    const token = setAuthCookie(req, res, authUser);
    return res.json({ user: authUser, token });
  } catch (error) {
    console.error('Login route error:', String(error?.message || error));
    return res.status(500).json({ message: 'Login failed due to a server configuration error. Check server logs.' });
  }
});

app.post('/api/auth/send-whatsapp-otp', async (req, res) => {
  const mobile = normalizeWhatsAppMobile(req.body?.mobile);
  if (!mobile) {
    return res.status(400).json({ success: false, message: 'Enter a valid mobile number with country code.' });
  }

  const user = findUserByMobile(mobile);
  if (!user || String(user.role || 'user').toLowerCase() === 'admin') {
    return res.status(404).json({ success: false, message: 'Account not found. Please sign up first.' });
  }

  const otp = generateOtp();
  const expiresAt = new Date(Date.now() + WHATSAPP_OTP_TTL_MINUTES * 60 * 1000).toISOString();
  db.prepare(
    `INSERT INTO login_otps (mobile, otp, expires_at, verified, purpose, created_at)
     VALUES (?, ?, ?, 0, 'login', ?)`
  ).run(mobile, otp, expiresAt, new Date().toISOString());

  const whatsappResult = await sendWhatsAppMessage(
    mobile,
    'login_otp',
    [otp],
    [{
      type: 'button',
      sub_type: 'url',
      index: '0',
      parameters: [{ type: 'text', text: otp }],
    }]
  );
  if (!whatsappResult.ok) {
    console.error('Failed to send WhatsApp login OTP:', whatsappResult.message);
    return res.status(whatsappResult.statusCode || 502).json({
      success: false,
      message: 'Unable to send WhatsApp OTP. Please try again.',
    });
  }
  console.log('WhatsApp login OTP accepted by Meta:', {
    recipient: mobile,
    statusCode: whatsappResult.statusCode,
    messageId: whatsappResult.messageId || '',
  });

  return res.json({ success: true });
});

app.post('/api/auth/verify-whatsapp-otp', (req, res) => {
  const mobile = normalizeWhatsAppMobile(req.body?.mobile);
  const otp = String(req.body?.otp || '').trim();
  if (!mobile || !/^\d{6}$/.test(otp)) {
    return res.status(400).json({ message: 'Valid mobile number and 6-digit OTP are required.' });
  }

  const latestOtp = db
    .prepare(
      `SELECT id, otp, expires_at AS expiresAt, verified
       FROM login_otps
       WHERE mobile = ? AND purpose = 'login'
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(mobile);
  if (!latestOtp) {
    return res.status(400).json({ message: 'OTP not found. Please request a new OTP.' });
  }
  if (Number(latestOtp.verified) === 1) {
    return res.status(400).json({ message: 'OTP has already been used. Please request a new OTP.' });
  }
  if (new Date(latestOtp.expiresAt).getTime() < Date.now()) {
    db.prepare('DELETE FROM login_otps WHERE id = ?').run(latestOtp.id);
    return res.status(400).json({ message: 'OTP expired. Please request a new OTP.' });
  }
  if (String(latestOtp.otp) !== otp) {
    return res.status(401).json({ message: 'Invalid OTP.' });
  }

  const userRow = findUserByMobile(mobile);
  if (!userRow) {
    return res.status(404).json({ message: 'Account not found' });
  }

  db.prepare('UPDATE login_otps SET verified = 1 WHERE id = ?').run(latestOtp.id);
  db.prepare('UPDATE users SET mobile_verified = 1 WHERE id = ?').run(userRow.id);
  const syncedUser = syncMembershipForUser({ userId: Number(userRow.id) }) || getUserProfileById(Number(userRow.id));
  if (!syncedUser || String(syncedUser.role || 'user').toLowerCase() === 'admin') {
    return res.status(404).json({ message: 'Account not found' });
  }

  app.locals.merchGuestOrderSync?.(syncedUser);
  transferGuestBookingsToUserByEmail(syncedUser.email, Number(syncedUser.id));
  const authUser = {
    id: Number(syncedUser.id),
    name: String(syncedUser.name),
    email: syncedUser.email ? String(syncedUser.email) : '',
    role: String(syncedUser.role || 'user'),
    age: syncedUser.age ?? null,
    gender: syncedUser.gender || '',
    mobile: syncedUser.mobile || '',
    avatarUrl: syncedUser.avatarUrl || '',
    membershipStatus: syncedUser.membershipStatus || 'inactive',
    membershipPlan: syncedUser.membershipPlan || '',
    membershipStartedAt: syncedUser.membershipStartedAt || null,
    membershipExpiresAt: syncedUser.membershipExpiresAt || null,
    membershipPeopleCount: syncedUser.membershipPeopleCount ?? null,
    membershipSubscriptionId: syncedUser.membershipSubscriptionId || null,
  };
  const token = setAuthCookie(req, res, authUser);
  return res.json({ user: authUser, token });
});

app.post('/api/auth/login/verify', (req, res) => {
  return res.status(410).json({ message: 'Login OTP flow is disabled. Please login using email and password.' });
});

app.post('/api/auth/password/forgot', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!email) {
    return res.status(400).json({ message: 'email is required' });
  }

  if (!isValidEmail(email)) {
    return res.status(400).json({ message: 'Please enter a valid email address.' });
  }
  const emailPolicyCheck = await validateSignupEmail(email);
  if (!emailPolicyCheck.valid) {
    return res.status(400).json({ message: emailPolicyCheck.message });
  }

  const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (!user) {
    return res.status(404).json({ message: 'User not found.' });
  }

  const resetCooldown = db
    .prepare("SELECT strftime('%s', created_at) AS createdAtEpoch FROM pending_password_resets WHERE email = ?")
    .get(email);
  const resetCreatedAtMs = Number(resetCooldown?.createdAtEpoch || 0) * 1000;
  if (resetCreatedAtMs > 0) {
    const elapsedMs = Date.now() - resetCreatedAtMs;
    if (elapsedMs >= 0 && elapsedMs < OTP_RESEND_COOLDOWN_SECONDS * 1000) {
      const retryAfterSeconds = Math.ceil((OTP_RESEND_COOLDOWN_SECONDS * 1000 - elapsedMs) / 1000);
      return res.status(429).json({
        message: `Please wait ${retryAfterSeconds}s before requesting another reset OTP.`,
        retryAfterSeconds,
      });
    }
  }

  const otp = generateOtp();
  const otpHash = hashOtp(otp);
  const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000).toISOString();
  db.prepare(
    `INSERT INTO pending_password_resets (email, otp_hash, expires_at, attempts_left, verified, created_at)
     VALUES (?, ?, ?, 5, 0, datetime('now'))
     ON CONFLICT(email) DO UPDATE SET
       otp_hash = excluded.otp_hash,
       expires_at = excluded.expires_at,
       attempts_left = 5,
       verified = 0,
       created_at = datetime('now')`
  ).run(email, otpHash, expiresAt);

  const mailResult = await sendOtpEmail(email, otp, 'password_reset');
  if (!mailResult.ok) {
    return res.status(mailResult.statusCode || 500).json({ message: mailResult.message });
  }

  const responsePayload = {
    message: mailResult.message || `Password reset OTP sent to ${email}. It expires in ${OTP_TTL_MINUTES} minutes.`,
  };
  if (SHOW_DEV_OTP_IN_UI) {
    responsePayload.devOtp = otp;
  }
  return res.json(responsePayload);
});

app.post('/api/auth/password/verify', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const otp = String(req.body?.otp || '').trim();
  if (!email || !otp) {
    return res.status(400).json({ message: 'email and otp are required' });
  }

  const pending = db
    .prepare(
      `SELECT email, otp_hash AS otpHash, expires_at AS expiresAt, attempts_left AS attemptsLeft, verified
       FROM pending_password_resets
       WHERE email = ?`
    )
    .get(email);

  if (!pending) {
    return res.status(404).json({ message: 'No pending password reset found. Request OTP again.' });
  }

  if (Number(pending.verified) === 1) {
    return res.json({ verified: true, message: 'OTP already verified. Set your new password.' });
  }

  if (new Date(pending.expiresAt).getTime() < Date.now()) {
    db.prepare('DELETE FROM pending_password_resets WHERE email = ?').run(email);
    return res.status(400).json({ message: 'OTP expired. Request a new one.' });
  }

  if (hashOtp(otp) !== pending.otpHash) {
    db.prepare('UPDATE pending_password_resets SET attempts_left = attempts_left - 1 WHERE email = ?').run(email);
    const updated = db
      .prepare('SELECT attempts_left AS attemptsLeft FROM pending_password_resets WHERE email = ?')
      .get(email);
    if (!updated || updated.attemptsLeft <= 0) {
      db.prepare('DELETE FROM pending_password_resets WHERE email = ?').run(email);
      return res.status(400).json({ message: 'Too many invalid OTP attempts. Request a new one.' });
    }
    return res.status(400).json({ message: `Invalid OTP. ${updated.attemptsLeft} attempts left.` });
  }

  db.prepare(
    `UPDATE pending_password_resets
     SET verified = 1, otp_hash = '', expires_at = datetime('now'), attempts_left = 0
     WHERE email = ?`
  ).run(email);

  return res.json({ verified: true, message: 'OTP verified. Set your new password.' });
});

app.post('/api/auth/password/reset', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!email || !password) {
    return res.status(400).json({ message: 'email and password are required' });
  }

  if (password.length < 8) {
    return res.status(400).json({ message: 'password must be at least 8 characters' });
  }

  const pending = db
    .prepare('SELECT email, verified FROM pending_password_resets WHERE email = ?')
    .get(email);
  if (!pending) {
    return res.status(404).json({ message: 'No pending password reset found. Request OTP again.' });
  }

  if (Number(pending.verified) !== 1) {
    return res.status(400).json({ message: 'Please verify OTP first.' });
  }

  const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (!user) {
    db.prepare('DELETE FROM pending_password_resets WHERE email = ?').run(email);
    return res.status(404).json({ message: 'User not found.' });
  }

  const passwordHash = bcrypt.hashSync(password, 10);
  db.prepare('UPDATE users SET password_hash = ? WHERE email = ?').run(passwordHash, email);
  db.prepare('DELETE FROM pending_password_resets WHERE email = ?').run(email);
  db.prepare('DELETE FROM pending_login_otps WHERE email = ?').run(email);

  return res.json({ message: 'Password reset successful. Please login with your new password.' });
});

app.post('/api/auth/logout', (req, res) => {
  const authorizationHeader = String(req.headers.authorization || '').trim();
  const bearerToken = authorizationHeader.toLowerCase().startsWith('bearer ')
    ? authorizationHeader.slice(7).trim()
    : '';
  const accessToken = String(req.cookies?.[TOKEN_COOKIE] || bearerToken).trim();
  const refreshToken = String(req.cookies?.[REFRESH_TOKEN_COOKIE] || '').trim();
  try {
    const payload = accessToken ? jwt.decode(accessToken) : null;
    if (payload?.jti) {
      db.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
        .run(new Date().toISOString(), String(payload.jti));
    }
  } catch {
    // Logout remains idempotent even if the access token is malformed.
  }
  if (refreshToken) {
    db.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE refresh_token_hash = ? AND revoked_at IS NULL")
      .run(new Date().toISOString(), hashSessionToken(refreshToken));
  }
  res.clearCookie(TOKEN_COOKIE, getAuthCookieOptions(req));
  res.clearCookie(REFRESH_TOKEN_COOKIE, getRefreshCookieOptions(req));
  res.status(204).send();
});

app.post('/api/auth/refresh', (req, res) => {
  const refreshToken = String(req.cookies?.[REFRESH_TOKEN_COOKIE] || '').trim();
  if (!refreshToken) return res.status(401).json({ message: 'unauthorized' });

  const existing = db.prepare(
    `SELECT id, user_id AS userId, expires_at AS expiresAt, revoked_at AS revokedAt
     FROM auth_sessions WHERE refresh_token_hash = ?`
  ).get(hashSessionToken(refreshToken));
  if (!existing || existing.revokedAt || new Date(existing.expiresAt).getTime() <= Date.now()) {
    return res.status(401).json({ message: 'unauthorized' });
  }

  const user = getUserProfileById(Number(existing.userId));
  if (!user) return res.status(401).json({ message: 'unauthorized' });
  db.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
    .run(new Date().toISOString(), String(existing.id));
  const authUser = {
    id: Number(user.id), name: String(user.name), email: user.email ? String(user.email) : '',
    role: String(user.role || 'user'), age: user.age ?? null, gender: user.gender || '',
    mobile: user.mobile || '', avatarUrl: user.avatarUrl || '',
    membershipStatus: user.membershipStatus || 'inactive', membershipPlan: user.membershipPlan || '',
    membershipStartedAt: user.membershipStartedAt || null, membershipExpiresAt: user.membershipExpiresAt || null,
    membershipPeopleCount: user.membershipPeopleCount ?? null, membershipSubscriptionId: user.membershipSubscriptionId || null,
  };
  const token = issueAuthSession(req, res, authUser);
  return res.json({ user: authUser, token });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

app.get('/api/profile', requireAuth, (req, res) => {
  const profile = db.prepare(
    `SELECT id, name, role, age, gender, mobile, avatar_url AS avatarUrl,
            membership_status AS membershipStatus, membership_plan AS membershipPlan,
            membership_started_at AS membershipStartedAt, membership_expires_at AS membershipExpiresAt,
            membership_people_count AS membershipPeopleCount,
            membership_subscription_id AS membershipSubscriptionId
     FROM users
     WHERE id = ?`
  ).get(req.user.id);

  res.json({ profile });
});

app.get('/api/doctor/profile', requireAuth, requireDoctor, (req, res) => {
  const doctor = db
    .prepare(
      `SELECT id, user_id AS userId, name, specialty, bio, experience_years AS experienceYears,
              consultation_fee AS consultationFee, available_days AS availableDays,
              approval_status AS approvalStatus, created_at AS createdAt
       FROM doctors
       WHERE user_id = ?`
    )
    .get(req.user.id);

  res.json({ doctor: doctor || null });
});

app.put('/api/doctor/profile', requireAuth, requireDoctor, (req, res) => {
  const payload = validateDoctorSelfProfilePayload(req.body);
  if (payload.error) return res.status(400).json({ message: payload.error });

  const existing = db
    .prepare('SELECT id FROM doctors WHERE user_id = ?')
    .get(req.user.id);

  if (existing) {
    db.prepare(
      `UPDATE doctors
       SET name = ?, specialty = ?, bio = ?, experience_years = ?, consultation_fee = ?, available_days = ?, approval_status = 'pending'
       WHERE id = ?`
    ).run(
      req.user.name,
      payload.data.specialty,
      payload.data.bio,
      payload.data.experienceYears,
      payload.data.consultationFee,
      payload.data.availableDays,
      existing.id
    );
  } else {
    db.prepare(
      `INSERT INTO doctors (
        user_id, name, specialty, bio, experience_years, consultation_fee, available_days, approval_status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', datetime('now'))`
    ).run(
      req.user.id,
      req.user.name,
      payload.data.specialty,
      payload.data.bio,
      payload.data.experienceYears,
      payload.data.consultationFee,
      payload.data.availableDays
    );
  }

  const doctor = db
    .prepare(
      `SELECT id, user_id AS userId, name, specialty, bio, experience_years AS experienceYears,
              consultation_fee AS consultationFee, available_days AS availableDays,
              approval_status AS approvalStatus, created_at AS createdAt
       FROM doctors
       WHERE user_id = ?`
    )
    .get(req.user.id);

  res.json({ doctor });
});

app.put('/api/profile', requireAuth, (req, res) => {
  const hasAvatarField = Object.prototype.hasOwnProperty.call(req.body || {}, 'avatarUrl');
  const name = String(req.body?.name || '').trim();
  const ageRaw = String(req.body?.age ?? '').trim();
  const gender = String(req.body?.gender || '').trim().toLowerCase();
  const mobile = String(req.body?.mobile || '').trim();
  const avatarUrl = hasAvatarField ? String(req.body?.avatarUrl || '').trim() : null;

  if (!name) {
    return res.status(400).json({ message: 'name is required' });
  }

  let age = null;
  if (ageRaw) {
    if (!/^\d{1,3}$/.test(ageRaw)) {
      return res.status(400).json({ message: 'age must be a valid number between 1 and 120' });
    }
    const parsed = Number(ageRaw);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 120) {
      return res.status(400).json({ message: 'age must be a valid number between 1 and 120' });
    }
    age = parsed;
  }

  const allowedGenders = ['', 'male', 'female', 'other', 'prefer_not_to_say'];
  if (!allowedGenders.includes(gender)) {
    return res.status(400).json({ message: 'invalid gender' });
  }

  if (mobile) {
    if (!/^[0-9+\-\s()]{7,20}$/.test(mobile)) {
      return res.status(400).json({ message: 'invalid mobile number' });
    }
    const incomingMobileNormalized = normalizeWhatsAppMobile(mobile) || mobile;
    const currentMobileNormalized = normalizeWhatsAppMobile(req.user?.mobile || '') || String(req.user?.mobile || '').trim();
    if (!currentMobileNormalized || incomingMobileNormalized !== currentMobileNormalized) {
      const mobileOwner = findUserByMobile(mobile, req.user.id);
      if (mobileOwner) {
        return res.status(409).json({ message: 'Mobile number is already linked to another account' });
      }
    }
  }

  const hasEmailField = Object.prototype.hasOwnProperty.call(req.body || {}, 'email');
  const email = hasEmailField ? String(req.body?.email || '').trim().toLowerCase() : '';
  if (hasEmailField && email) {
    if (!isValidEmail(email)) {
      return res.status(400).json({ message: 'invalid email address' });
    }
    const emailOwner = db
      .prepare('SELECT id FROM users WHERE lower(email) = ? AND id != ? LIMIT 1')
      .get(email, req.user.id);
    if (emailOwner) {
      return res.status(409).json({ message: 'Email address is already linked to another account' });
    }
  }

  if (hasAvatarField && avatarUrl && !/^https?:\/\/.+/i.test(avatarUrl) && !avatarUrl.startsWith('/uploads/')) {
    return res.status(400).json({ message: 'avatarUrl must be a valid http/https URL or /uploads path' });
  }

  const current = db
    .prepare('SELECT avatar_url AS avatarUrl FROM users WHERE id = ?')
    .get(req.user.id);
  const nextAvatarUrl = hasAvatarField ? (avatarUrl || null) : (current?.avatarUrl || null);
  const normalizedMobile = mobile ? (normalizeWhatsAppMobile(mobile) || mobile) : null;

  const updateFields = ['name = ?', 'age = ?', 'gender = ?', 'mobile = ?', 'avatar_url = ?'];
  const updateParams = [name, age, gender || null, normalizedMobile, nextAvatarUrl];
  if (hasEmailField && email) {
    updateFields.push('email = ?');
    updateParams.push(email);
  }
  updateParams.push(req.user.id);

  db.prepare(
    `UPDATE users
     SET ${updateFields.join(', ')}
     WHERE id = ?`
  ).run(...updateParams);

  const profile = db.prepare(
    `SELECT id, name, email, role, age, gender, mobile, avatar_url AS avatarUrl,
            membership_status AS membershipStatus, membership_plan AS membershipPlan,
            membership_started_at AS membershipStartedAt, membership_expires_at AS membershipExpiresAt,
            membership_people_count AS membershipPeopleCount
     FROM users
     WHERE id = ?`
  ).get(req.user.id);

  res.json({ profile });
});

app.post('/api/profile/avatar', requireAuth, (req, res) => {
  upload.single('avatar')(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ message: 'File is too large. Max size is 10MB.' });
      }
      return res.status(400).json({ message: err.message || 'Image upload failed' });
    }

    if (!req.file) {
      return res.status(400).json({ message: 'avatar file is required' });
    }

    const avatarUrl = `/uploads/${req.file.filename}`;
    db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(avatarUrl, req.user.id);

    const profile = db.prepare(
      `SELECT id, name, role, age, gender, mobile, avatar_url AS avatarUrl,
              membership_status AS membershipStatus, membership_plan AS membershipPlan,
              membership_started_at AS membershipStartedAt, membership_expires_at AS membershipExpiresAt,
              membership_people_count AS membershipPeopleCount
       FROM users
       WHERE id = ?`
    ).get(req.user.id);

    return res.json({ profile });
  });
});

app.get('/webhooks/whatsapp', (req, res) => {
  const mode = String(req.query['hub.mode'] || '').trim();
  const token = String(req.query['hub.verify_token'] || '').trim();
  const challenge = String(req.query['hub.challenge'] || '').trim();

  console.log('========================');
  console.log('Mode:', mode);
  console.log('Token:', token);
  console.log('Expected:', WHATSAPP_VERIFY_TOKEN);
  console.log('Challenge:', challenge);
  console.log('========================');

  if (mode !== 'subscribe') {
    return res.status(400).send(`Wrong mode: ${mode}`);
  }

  if (token !== WHATSAPP_VERIFY_TOKEN) {
    return res.status(400).send(
      `Token mismatch. Received="${token}" Expected="${WHATSAPP_VERIFY_TOKEN}"`
    );
  }

  return res.status(200).send(challenge);
});

app.post('/webhooks/whatsapp', (req, res) => {
  console.log(
    'WhatsApp Webhook:',
    JSON.stringify(req.body, null, 2)
  );

  res.sendStatus(200);
});
app.get('/webhooks/test', (req, res) => {
  res.json({
    ok: true,
    message: 'Webhook routes are deployed',
    time: new Date().toISOString()
  });
});
app.get('/webhooks/whatsapp', (req, res) => {
  console.log("========== WEBHOOK VERIFY ==========");
  console.log("Query:", req.query);
  console.log("Mode:", req.query["hub.mode"]);
  console.log("Token from Meta:", req.query["hub.verify_token"]);
  console.log("Token from ENV:", WHATSAPP_VERIFY_TOKEN);

  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === WHATSAPP_VERIFY_TOKEN) {
    console.log("Webhook VERIFIED");
    return res.status(200).send(challenge);
  }

  console.log("Webhook FAILED");
  return res.sendStatus(403);
});
app.post('/api/admin/ses/verify-recipient', requireAuth, requireAdmin, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!isValidEmail(email)) {
    return res.status(400).json({ message: 'Please enter a valid email address.' });
  }
  const emailPolicyCheck = await validateSignupEmail(email);
  if (!emailPolicyCheck.valid) {
    return res.status(400).json({ message: emailPolicyCheck.message });
  }

  const verification = await requestSesRecipientVerification(email);
  if (!verification.ok) {
    return res.status(400).json({
      message: verification.message,
      configured: Boolean(verification.configured),
    });
  }

  return res.json({
    email,
    verificationStatus: verification.status,
    message: 'Verification email requested. Ask recipient to click the SES verification link.',
  });
});

app.get('/api/admin/ses/identity-status', requireAuth, requireAdmin, async (req, res) => {
  const email = String(req.query?.email || '').trim().toLowerCase();
  if (!isValidEmail(email)) {
    return res.status(400).json({ message: 'valid email query param is required' });
  }

  const statusResult = await getSesIdentityStatus(email);
  if (!statusResult.ok) {
    return res.status(statusResult.statusCode || 400).json({ message: statusResult.message });
  }

  return res.json({
    email,
    verificationStatus: statusResult.status,
  });
});

app.get('/api/services', requireAuth, (req, res) => {
  if (req.user.role !== 'admin') {
    syncMembershipCoveredHydrogenBookings(req.user.id, req.user);
  }
  const hydrogenBalance = getHydrogenFreeSessionBalance(req.user.id, req.user);
  const services = getVisibleServicesForUser(req.user).map((service) => {
    const response = toServiceResponse(service, req.user);
    if (String(response?.category || '').toUpperCase() === 'HYDROGEN SESSION' && hydrogenBalance.active) {
      response.membershipRemainingHydrogenSessions = hydrogenBalance.remaining;
    }
    return response;
  });
  res.json({ services, membershipActive: isMembershipActiveForUser(req.user) });
});
app.get('/api/public/services', (_req, res) => {
  try {
    const guestUser = {
      role: 'guest',
      id: null,
      email: null,
    };

    const services = getVisibleServicesForUser(guestUser).map((service) => {
      return toServiceResponse(service, guestUser);
    });

    res.json({
      services,
      membershipActive: false,
    });
  } catch (error) {
    console.error('Public services error:', error);
    res.status(500).json({
      message: 'Unable to load services',
    });
  }
});
app.get('/api/services/availability', requireAuth, (req, res) => {
  const bookingDate = String(req.query?.bookingDate || '').trim();
  const category = String(req.query?.category || '').trim().toUpperCase();
  let availabilityUser = req.user;

  if (req.user.role === 'admin') {
    const customerEmail = String(req.query?.customerEmail || '').trim().toLowerCase();
    if (customerEmail) {
      const resolvedCustomer = resolveAdminCustomerContext({
        customerEmail,
        createIfMissing: false,
      });
      if (resolvedCustomer.error) {
        return res.status(400).json({ message: resolvedCustomer.error });
      }
      availabilityUser = resolvedCustomer.user;
    }
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(bookingDate)) {
    return res.status(400).json({ message: 'bookingDate query must be in YYYY-MM-DD format' });
  }

  const selectedDate = new Date(`${bookingDate}T00:00:00`);
  if (Number.isNaN(selectedDate.getTime())) {
    return res.status(400).json({ message: 'bookingDate is invalid' });
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (selectedDate < today && req.user.role !== 'admin') {
    return res.status(400).json({ message: 'bookingDate cannot be in the past' });
  }

  const allServices = getVisibleServicesForUser(availabilityUser).filter((service) => {
    if (!category) return true;
    return String(service.category || '').toUpperCase() === category;
  });

  const availability = {};
  const holds = {};
  for (const service of allServices) {
    availability[service.name] = {};
    holds[service.name] = {};
    for (const slot of ALLOWED_SLOT_START_TIMES) {
      availability[service.name][slot] = 0;
      holds[service.name][slot] = 0;
    }
  }

  if (allServices.length > 0) {
    const placeholders = allServices.map(() => '?').join(', ');
    const params = [bookingDate, ...allServices.map((service) => service.name)];
    const rows = db
      .prepare(
        `SELECT service_name AS serviceName,
                booking_time AS bookingTime,
                SUM(CASE WHEN ${calendarBookedBookingSql()} THEN 1 ELSE 0 END) AS total,
                SUM(CASE WHEN ${holdBookingSql()} THEN 1 ELSE 0 END) AS holdTotal
         FROM bookings
         WHERE booking_date = ?
           AND status IN ('pending', 'booked', 'confirmed', 'completed')
           AND service_name IN (${placeholders})
         GROUP BY service_name, booking_time`
      )
      .all(...params);

    for (const row of rows) {
      const serviceName = String(row.serviceName || '');
      const bookingTime = normalizeSlotStartTime(row.bookingTime);
      if (!availability[serviceName] || !bookingTime) continue;
      availability[serviceName][bookingTime] = Number(availability[serviceName][bookingTime] || 0) + Number(row.total || 0);
      holds[serviceName][bookingTime] = Number(holds[serviceName][bookingTime] || 0) + Number(row.holdTotal || 0);
    }
  }

  return res.json({
    bookingDate,
    category,
    maxPerSlot: MAX_BOOKINGS_PER_SLOT_HYDROGEN,
    slotCapacityByService: Object.fromEntries(
      allServices.map((service) => [service.name, getSlotCapacityForServiceName(service.name)])
    ),
    slots: ALLOWED_SLOT_START_TIMES,
    availability,
    holds,
    holdMinutes: BOOKING_HOLD_MINUTES,
  });
});

app.get('/api/membership/plans', requireAuth, (req, res) => {
  const active = isMembershipActiveForUser(req.user);
  return res.json({
    active,
    current: {
      status: req.user.membershipStatus || 'inactive',
      plan: req.user.membershipPlan || '',
      startedAt: req.user.membershipStartedAt || null,
      expiresAt: req.user.membershipExpiresAt || null,
      peopleCount: req.user.membershipPeopleCount ?? null,
      subscriptionId: req.user.membershipSubscriptionId || null,
    },
    plans: MEMBERSHIP_PLANS,
  });
});

app.post('/api/membership/preview-coupon', requireAuth, (req, res) => {
  if (req.user.role !== 'user') {
    return res.status(403).json({ message: 'Only users can preview membership coupons.' });
  }

  const planId = String(req.body?.planId || '').trim();
  const plan = MEMBERSHIP_PLANS.find((item) => item.id === planId);
  if (!plan) {
    return res.status(400).json({ message: 'Invalid membership plan selected.' });
  }

  const additionalPeople = Number(req.body?.additionalPeople ?? 0);
  if (!Number.isInteger(additionalPeople) || additionalPeople < 0) {
    return res.status(400).json({ message: 'additionalPeople must be a non-negative integer' });
  }

  const addPersonPlan = MEMBERSHIP_PLANS.find((item) => item.id === 'h2_add_person');
  const addPersonPriceInr = Number(addPersonPlan?.priceInr || 0);
  const subtotalAmountPaise = Math.round((Number(plan.priceInr || 0) + additionalPeople * addPersonPriceInr) * 100);
  const couponResult = validateCouponForUser({
    code: req.body?.couponCode,
    userId: req.user.id,
    appliesTo: 'membership',
    subtotalAmountPaise,
  });
  if (couponResult.error) {
    return res.status(400).json({ message: couponResult.error });
  }

  return res.json({ coupon: serializeCouponPreview(couponResult) });
});

app.post('/api/membership/subscribe', requireAuth, (req, res) => {
  return res.status(410).json({
    message: 'Direct membership activation is disabled. Use /api/membership/create-order and /api/membership/verify.',
  });
});

app.post('/api/membership/create-order', requireAuth, async (req, res) => {
  if (req.user.role !== 'user') {
    return res.status(403).json({ message: 'Only users can subscribe to membership.' });
  }
  if (!razorpay) {
    return res.status(503).json({ message: RAZORPAY_UNAVAILABLE_MESSAGE });
  }

  const planId = String(req.body?.planId || '').trim();
  const plan = MEMBERSHIP_PLANS.find((item) => item.id === planId);
  if (!plan) {
    return res.status(400).json({ message: 'Invalid membership plan selected.' });
  }
  const additionalPeople = Number(req.body?.additionalPeople ?? 0);
  if (!Number.isInteger(additionalPeople) || additionalPeople < 0) {
    return res.status(400).json({ message: 'additionalPeople must be a non-negative integer' });
  }

  const userRow = db
    .prepare(
      `SELECT membership_status AS membershipStatus, membership_plan AS membershipPlan,
              membership_started_at AS membershipStartedAt, membership_expires_at AS membershipExpiresAt,
              membership_people_count AS membershipPeopleCount
       FROM users
       WHERE id = ?`
    )
    .get(req.user.id);
  const hasActiveMembership = isMembershipActiveForUser({
    membershipStatus: userRow?.membershipStatus || req.user.membershipStatus,
    membershipExpiresAt: userRow?.membershipExpiresAt || req.user.membershipExpiresAt,
  });

  if (planId === 'h2_add_person' && !hasActiveMembership) {
    return res.status(409).json({ message: 'Add Person is available only for active memberships.' });
  }

  if (planId === 'h2_add_person' && additionalPeople > 0) {
    return res.status(400).json({ message: 'additionalPeople is not supported for Add Person plan' });
  }

  const addPersonPlan = MEMBERSHIP_PLANS.find((item) => item.id === 'h2_add_person');
  const addPersonPriceInr = Number(addPersonPlan?.priceInr || 0);
  const basePeopleCount = Number(plan.peopleCount || 1);
  const targetPeopleCount =
    planId === 'h2_add_person'
      ? Number(userRow?.membershipPeopleCount || req.user.membershipPeopleCount || 1) + 1
      : basePeopleCount + additionalPeople;
  const subtotalAmountInr =
    planId === 'h2_add_person'
      ? Number(plan.priceInr || 0)
      : Number(plan.priceInr || 0) + additionalPeople * addPersonPriceInr;
  const subtotalAmountPaise = Math.round(subtotalAmountInr * 100);
  const couponResult = validateCouponForUser({
    code: req.body?.couponCode,
    userId: req.user.id,
    appliesTo: 'membership',
    subtotalAmountPaise,
  });
  if (couponResult.error) {
    return res.status(400).json({ message: couponResult.error });
  }
  const taxableAmountPaise = Number(couponResult.finalAmountPaise || subtotalAmountPaise);
  const amountInPaise = Math.max(100, taxableAmountPaise);
  const gstAmountPaise = Math.max(0, amountInPaise - Math.round(amountInPaise / (1 + GST_RATE_PERCENT / 100)));

  const memberDetailsResult = normalizeMembershipMembers(req.body?.memberDetails, targetPeopleCount);
  if (memberDetailsResult.error) {
    return res.status(400).json({ message: memberDetailsResult.error });
  }
  const memberDetails = memberDetailsResult.data;
  if (!memberDetails.some((member) => String(member.email || '').trim().toLowerCase() === String(req.user.email || '').trim().toLowerCase())) {
    return res.status(400).json({ message: 'Buyer email must be included in the membership member list.' });
  }
  const subscriptionConflict = validateSubscriptionMemberConflicts(getMembershipSubscriptionId(req.user.id), memberDetails);
  if (subscriptionConflict.error) {
    return res.status(409).json({ message: subscriptionConflict.error });
  }

  try {
    const order = await razorpay.orders.create({
      amount: amountInPaise,
      currency: 'INR',
      receipt: buildRazorpayReceipt('membership', req.user.id),
      notes: {
        userId: String(req.user.id),
        planId: String(plan.id),
        peopleCount: String(targetPeopleCount),
        couponCode: String(couponResult.couponCode || ''),
      },
    });

    db.prepare(
      `INSERT OR REPLACE INTO membership_payment_orders (
        order_id, user_id, plan_id, people_count, member_details_json, original_amount_paise, discount_amount_paise, coupon_id, coupon_code, amount_paise, status, payment_reference, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, datetime('now'))`
    ).run(
      order.id,
      req.user.id,
      plan.id,
      targetPeopleCount,
      JSON.stringify(memberDetails),
      Number(couponResult.originalAmountPaise || subtotalAmountPaise),
      Number(couponResult.discountAmountPaise || 0),
      couponResult.coupon?.id || null,
      couponResult.couponCode || null,
      amountInPaise
    );

    return res.json({
      keyId: RAZORPAY_KEY_ID,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      plan: {
        id: plan.id,
        name: plan.name,
        priceInr: Math.round(amountInPaise / 100),
        subtotalAmountInr,
        gstAmountInr: Math.round(gstAmountPaise / 100),
        basePriceInr: Number(plan.priceInr || 0),
        addPersonPriceInr,
        additionalPeople,
        basePeopleCount,
        peopleCount: targetPeopleCount,
        validityDays: plan.validityDays,
        coupon: serializeCouponPreview(couponResult),
      },
      members: memberDetails,
      user: {
        name: req.user.name,
        email: req.user.email,
      },
    });
  } catch (error) {
    console.error('Razorpay membership order create failed:', getRazorpayOrderErrorMessage(error, 'Unable to create membership order'));
    return res.status(500).json({ message: getRazorpayOrderErrorMessage(error, 'Unable to create membership order') });
  }
});

app.post('/api/membership/verify', requireAuth, (req, res) => {
  if (req.user.role !== 'user') {
    return res.status(403).json({ message: 'Only users can subscribe to membership.' });
  }
  if (!razorpay || !RAZORPAY_KEY_SECRET) {
    return res.status(503).json({ message: RAZORPAY_UNAVAILABLE_MESSAGE });
  }

  const planId = String(req.body?.planId || '').trim();
  const razorpayOrderId = String(req.body?.razorpay_order_id || '');
  const razorpayPaymentId = String(req.body?.razorpay_payment_id || '');
  const razorpaySignature = String(req.body?.razorpay_signature || '');
  if (!planId || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    return res.status(400).json({ message: 'Invalid membership verification payload' });
  }

  const plan = MEMBERSHIP_PLANS.find((item) => item.id === planId);
  if (!plan) {
    return res.status(400).json({ message: 'Invalid membership plan selected.' });
  }

  const pendingOrder = db
    .prepare(
      `SELECT order_id AS orderId, user_id AS userId, plan_id AS planId, people_count AS peopleCount, status,
              member_details_json AS memberDetailsJson,
              coupon_id AS couponId, coupon_code AS couponCode, discount_amount_paise AS discountAmountPaise
       FROM membership_payment_orders
       WHERE order_id = ?`
    )
    .get(razorpayOrderId);

  if (!pendingOrder) {
    return res.status(404).json({ message: 'Membership order not found' });
  }
  if (Number(pendingOrder.userId) !== Number(req.user.id)) {
    return res.status(403).json({ message: 'forbidden' });
  }
  if (String(pendingOrder.planId) !== plan.id) {
    return res.status(400).json({ message: 'Plan mismatch for this order' });
  }
  if (String(pendingOrder.status) === 'paid') {
    return res.status(409).json({ message: 'Membership payment already verified for this order' });
  }

  const peopleCount = Number(pendingOrder.peopleCount || plan.peopleCount || 1);
  let memberDetails = [];
  try {
    memberDetails = pendingOrder.memberDetailsJson ? JSON.parse(pendingOrder.memberDetailsJson) : [];
  } catch {
    memberDetails = [];
  }
  const memberDetailsResult = normalizeMembershipMembers(memberDetails, peopleCount);
  if (memberDetailsResult.error) {
    return res.status(400).json({ message: memberDetailsResult.error });
  }
  memberDetails = memberDetailsResult.data;
  if (!memberDetails.some((member) => String(member.email || '').trim().toLowerCase() === String(req.user.email || '').trim().toLowerCase())) {
    return res.status(400).json({ message: 'Buyer email must be included in the membership member list.' });
  }

  const expectedSignature = crypto
    .createHmac('sha256', RAZORPAY_KEY_SECRET)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');

  if (expectedSignature !== razorpaySignature) {
    return res.status(400).json({ message: 'Invalid payment signature' });
  }
  if (Number(pendingOrder.couponId || 0) > 0) {
    const couponLimitError = validateCouponRedemptionLimit(Number(pendingOrder.couponId), req.user.id);
    if (couponLimitError) {
      return res.status(409).json({ message: couponLimitError });
    }
  }

  const existingUser = db
    .prepare(
      `SELECT membership_status AS membershipStatus, membership_plan AS membershipPlan,
              membership_started_at AS membershipStartedAt, membership_expires_at AS membershipExpiresAt,
              membership_subscription_id AS membershipSubscriptionId
       FROM users
       WHERE id = ?`
    )
    .get(req.user.id);
  const hasActiveMembership = isMembershipActiveForUser({
    membershipStatus: existingUser?.membershipStatus || req.user.membershipStatus,
    membershipExpiresAt: existingUser?.membershipExpiresAt || req.user.membershipExpiresAt,
  });

  if (plan.id === 'h2_add_person' && !hasActiveMembership) {
    return res.status(409).json({ message: 'Add Person is available only for active memberships.' });
  }

  const now = new Date();
  const startedAt =
    plan.id === 'h2_add_person' && existingUser?.membershipStartedAt ? existingUser.membershipStartedAt : now.toISOString();
  const expiresAt =
    plan.id === 'h2_add_person' && existingUser?.membershipExpiresAt
      ? existingUser.membershipExpiresAt
      : new Date(now.getTime() + Number(plan.validityDays || MEMBERSHIP_VALIDITY_DAYS) * 24 * 60 * 60 * 1000).toISOString();
  const membershipPlanId =
    plan.id === 'h2_add_person' ? String(existingUser?.membershipPlan || req.user.membershipPlan || 'h2_single') : plan.id;
  const subscriptionId =
    existingUser?.membershipSubscriptionId ||
    req.user.membershipSubscriptionId ||
    getMembershipSubscriptionId(req.user.id);

  db.prepare(
    `UPDATE users
     SET membership_status = 'active',
         membership_plan = ?,
         membership_started_at = ?,
         membership_expires_at = ?,
         membership_people_count = ?,
         membership_subscription_id = ?
     WHERE id = ?`
  ).run(membershipPlanId, startedAt, expiresAt, peopleCount, subscriptionId, req.user.id);

  db.prepare(
    `UPDATE membership_payment_orders
     SET status = 'paid',
         payment_reference = ?,
         paid_at = datetime('now')
     WHERE order_id = ?`
  ).run(razorpayPaymentId, razorpayOrderId);

  if (Number(pendingOrder.couponId || 0) > 0 && Number(pendingOrder.discountAmountPaise || 0) > 0) {
    recordCouponRedemption({
      couponId: Number(pendingOrder.couponId),
      userId: req.user.id,
      contextType: 'membership',
      contextRef: razorpayOrderId,
      discountAmountPaise: Number(pendingOrder.discountAmountPaise || 0),
    });
  }

  const saveMembersResult = saveMembershipSubscriptionMembers({
    ownerUserId: req.user.id,
    subscriptionId,
    planId: membershipPlanId,
    peopleCount,
    startedAt,
    expiresAt,
    members: memberDetails.map((member) => ({
      ...member,
      email: String(member.email || '').trim().toLowerCase(),
    })),
  });
  if (saveMembersResult.error) {
    return res.status(409).json({ message: saveMembersResult.error });
  }

  const profile = syncMembershipForUser({ userId: req.user.id, email: req.user.email }) || getUserProfileById(req.user.id);

  return res.json({
    message:
      plan.id === 'h2_add_person'
        ? `Member added successfully. Current covered members: ${peopleCount}.`
        : `${plan.name} activated successfully for ${peopleCount} member(s).`,
    profile,
    paid: true,
    coupon: serializeAppliedCouponFromOrder(pendingOrder),
  });
});

app.get('/api/doctors', requireAuth, (_req, res) => {
  return res.json({ doctors: [] });
});

app.get('/api/admin/doctors', requireAuth, requireAdmin, (_req, res) => {
  const doctors = db
    .prepare(
      `SELECT id, name, specialty, bio, experience_years AS experienceYears,
              consultation_fee AS consultationFee, available_days AS availableDays, created_at AS createdAt,
              approval_status AS approvalStatus,
              user_id AS userId
       FROM doctors
       ORDER BY id ASC`
    )
    .all();
  res.json({ doctors });
});

app.get('/api/admin/users', requireAuth, requireAdmin, (_req, res) => {
  const search = String(_req.query?.search || '').trim().toLowerCase();
  let query = `
    SELECT id,
           name,
           email,
           mobile,
           membership_status AS membershipStatus,
           membership_plan AS membershipPlan,
           membership_expires_at AS membershipExpiresAt,
           membership_people_count AS membershipPeopleCount
    FROM users
    WHERE role = 'user'
  `;
  const params = [];
  if (search) {
    const like = `%${search}%`;
    query += ` AND (
      CAST(id AS TEXT) LIKE ? OR
      LOWER(name) LIKE ? OR
      LOWER(email) LIKE ? OR
      mobile LIKE ?
    )`;
    params.push(like, like, like, like);
  }
  query += ' ORDER BY name COLLATE NOCASE ASC, id ASC';
  const users = db.prepare(query).all(...params);

  res.json({ users });
});

const SESSION_TRACKING_SERVICE_CATEGORIES = new Set([
  'HYDROGEN SESSION',
  'IV THERAPIES',
  'IV SHOTS',
  'EXPERIENCE SESSION',
]);
const SESSION_TRACKING_VALID_STATUSES = new Set([
  'pending',
  'booked',
  'confirmed',
  'completed',
  'schedule_later',
  'missed',
  'rescheduled',
]);
const GUEST_BOOKING_OWNER_EMAIL = 'guest-bookings@h2hbooking.local';

function isEligibleSessionTrackingService(serviceName) {
  const service = getServiceByName(serviceName);
  if (!service || service.membershipOnly) return false;
  return SESSION_TRACKING_SERVICE_CATEGORIES.has(String(service.category || '').trim().toUpperCase());
}

const INTERNAL_TEST_NAME_PATTERN = /(?:^|[\s._-])test(?:s|ing|er|user|account)?\d*(?:$|[\s._-])/i;
const INTERNAL_TEST_EMAIL_LOCAL_PATTERN = /(?:^|[._+-])test(?:s|ing|er|user|account)?\d*(?:$|[._+-])/i;

function isInternalTestSessionAccount({ name = '', email = '' } = {}) {
  const normName = String(name || '').trim().toLowerCase();
  const normEmail = String(email || '').trim().toLowerCase();
  if (normEmail === GUEST_BOOKING_OWNER_EMAIL) return true;
  if (normEmail.endsWith('@example.com') || normEmail.endsWith('@example.org')) return true;
  if (
    normEmail.endsWith('@h2health.local') ||
    normEmail.endsWith('@h2hbooking.local') ||
    normEmail.endsWith('@h2houseofhealth.local')
  ) {
    return !normEmail.startsWith('walkin-') && !normEmail.startsWith('customer-');
  }
  const emailLocal = normEmail.split('@')[0] || '';
  if (emailLocal && !normEmail.startsWith('walkin-') && INTERNAL_TEST_EMAIL_LOCAL_PATTERN.test(emailLocal)) {
    return true;
  }
  if (normName === 'portal admin' || normName === 'guest booking') return true;
  if (normName && !normName.includes('walk-in') && INTERNAL_TEST_NAME_PATTERN.test(normName)) return true;
  return false;
}

function isInternalTestSessionBooking(booking) {
  if (!booking) return true;
  const notes = String(booking.notes || '').trim().toLowerCase();
  const paymentRef = String(booking.paymentReference || booking.payment_reference || '').trim().toLowerCase();
  const paymentOrderId = String(booking.paymentOrderId || booking.payment_order_id || '').trim().toLowerCase();
  if (notes.includes('[internal test]') || notes.includes('smoke test') || notes.includes('internal_test')) {
    return true;
  }
  if (
    paymentRef.startsWith('pay_test_') ||
    paymentRef.startsWith('order_test_') ||
    paymentOrderId.startsWith('pay_test_') ||
    paymentOrderId.startsWith('order_test_')
  ) {
    return true;
  }
  return false;
}

function isValidSessionTrackingBooking(booking) {
  if (!booking) return false;
  if (!isEligibleSessionTrackingService(booking.serviceName ?? booking.service_name)) return false;
  const status = String(booking.status || '').trim().toLowerCase();
  if (!SESSION_TRACKING_VALID_STATUSES.has(status) || status === 'cancelled') return false;
  if (isInternalTestSessionBooking(booking)) return false;
  const paymentStatus = String(booking.paymentStatus ?? booking.payment_status ?? '').trim().toLowerCase();
  if (paymentStatus === 'paid') return true;
  if (status === 'pending' && isHoldExpiredBooking(booking)) return false;
  return true;
}

function normalizeSessionPhoneKey(phone) {
  const digits = String(phone || '').replace(/\D+/g, '');
  if (!digits) return '';
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function normalizeGuestNameForIdentity(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function areGuestNamesCompatible(normName, knownNamesSet) {
  if (!normName || !knownNamesSet || knownNamesSet.size === 0) return true;
  if (knownNamesSet.has(normName)) return true;
  for (const existing of knownNamesSet) {
    if (existing.startsWith(`${normName} `) || normName.startsWith(`${existing} `)) {
      return true;
    }
  }
  return false;
}

function buildAdminSessionTrackingUsers({ search = '' } = {}) {
  const registeredUsers = db
    .prepare(
      `SELECT id,
              name,
              email,
              mobile,
              membership_status AS membershipStatus,
              membership_plan AS membershipPlan,
              membership_started_at AS membershipStartedAt,
              membership_expires_at AS membershipExpiresAt,
              membership_people_count AS membershipPeopleCount
       FROM users
       WHERE role = 'user'
       ORDER BY name COLLATE NOCASE ASC, id ASC`
    )
    .all();

  const userById = new Map();
  const regByEmail = new Map();
  const regByPhone = new Map();
  const ambiguousRegPhones = new Set();
  let guestOwnerUserId = null;

  for (const user of registeredUsers) {
    const id = Number(user.id);
    const email = String(user.email || '').trim().toLowerCase();
    userById.set(id, user);
    if (email === GUEST_BOOKING_OWNER_EMAIL) {
      guestOwnerUserId = id;
      continue;
    }
    if (isInternalTestSessionAccount({ name: user.name, email })) continue;
    if (email && !regByEmail.has(email)) {
      regByEmail.set(email, user);
    }
    const phoneKey = normalizeSessionPhoneKey(user.mobile);
    if (phoneKey.length >= 10 && !ambiguousRegPhones.has(phoneKey)) {
      if (!regByPhone.has(phoneKey)) {
        regByPhone.set(phoneKey, user);
      } else if (Number(regByPhone.get(phoneKey).id) !== id) {
        regByPhone.delete(phoneKey);
        ambiguousRegPhones.add(phoneKey);
      }
    }
  }

  const allBookings = db
    .prepare(
      `SELECT b.id,
              b.user_id AS userId,
              b.client_name AS clientName,
              b.client_email AS clientEmail,
              b.client_phone AS clientPhone,
              b.service_name AS serviceName,
              b.booking_date AS bookingDate,
              b.booking_time AS bookingTime,
              b.status,
              b.payment_status AS paymentStatus,
              b.payment_reference AS paymentReference,
              b.payment_order_id AS paymentOrderId,
              b.paid_amount_paise AS paidAmountPaise,
              b.guest_name AS guestName,
              b.guest_email AS guestEmail,
              b.guest_phone AS guestPhone,
              b.booking_type AS bookingType,
              b.notes,
              b.created_at AS createdAt
       FROM bookings b
       ORDER BY datetime(COALESCE(b.created_at, b.booking_date)) DESC, b.id DESC`
    )
    .all();

  const eligibleCustomers = new Map();
  const unregisteredGuestBookings = [];
  const guestEmailsByPhone = new Map();
  const guestNamesByEmail = new Map();
  const phoneOnlyNamesByPhone = new Map();

  const ensureRegisteredCustomer = (user) => {
    const key = `user:${Number(user.id)}`;
    if (!eligibleCustomers.has(key)) {
      eligibleCustomers.set(key, {
        id: Number(user.id),
        sessionUserKey: key,
        isGuest: false,
        name: user.name || '',
        email: user.email || '',
        mobile: user.mobile || '',
        membershipStatus: user.membershipStatus || 'inactive',
        membershipPlan: user.membershipPlan || '',
        membershipStartedAt: user.membershipStartedAt || null,
        membershipExpiresAt: user.membershipExpiresAt || null,
        membershipPeopleCount: user.membershipPeopleCount ?? null,
        bookingIds: [],
      });
    }
    return eligibleCustomers.get(key);
  };

  for (const booking of allBookings) {
    if (!isValidSessionTrackingBooking(booking)) continue;

    const rawUserId = booking.userId == null ? null : Number(booking.userId);
    const ownerUser = Number.isInteger(rawUserId) ? userById.get(rawUserId) || null : null;
    const ownerEmail = String(ownerUser?.email || '').trim().toLowerCase();
    const isUnlinkedGuest =
      !ownerUser ||
      (guestOwnerUserId !== null && Number(ownerUser.id) === guestOwnerUserId) ||
      ownerEmail === GUEST_BOOKING_OWNER_EMAIL;

    if (!isUnlinkedGuest && ownerUser) {
      if (isInternalTestSessionAccount({ name: ownerUser.name, email: ownerUser.email })) continue;
      if (
        isInternalTestSessionAccount({
          name: booking.guestName || booking.clientName,
          email: booking.guestEmail || booking.clientEmail,
        })
      ) {
        continue;
      }
      const entry = ensureRegisteredCustomer(ownerUser);
      entry.bookingIds.push(Number(booking.id));
      continue;
    }

    const rawGuestEmail = String(booking.guestEmail || booking.clientEmail || '').trim().toLowerCase();
    const guestEmail = rawGuestEmail === GUEST_BOOKING_OWNER_EMAIL ? '' : rawGuestEmail;
    const rawGuestName = String(booking.guestName || booking.clientName || '').trim();
    const guestName = rawGuestName.toLowerCase() === 'guest booking' ? '' : rawGuestName;
    const rawGuestPhone = String(booking.guestPhone || booking.clientPhone || '').trim();
    const guestPhone = rawGuestPhone === '-' ? '' : rawGuestPhone;

    if (!guestName && !guestEmail && !guestPhone) continue;
    if (isInternalTestSessionAccount({ name: guestName, email: guestEmail })) continue;

    const phoneKey = normalizeSessionPhoneKey(guestPhone);
    const matchedRegistered = guestEmail
      ? regByEmail.get(guestEmail) || null
      : phoneKey.length >= 10
        ? regByPhone.get(phoneKey) || null
        : null;
    if (matchedRegistered) {
      const entry = ensureRegisteredCustomer(matchedRegistered);
      entry.bookingIds.push(Number(booking.id));
      continue;
    }

    const normGuestName = normalizeGuestNameForIdentity(guestName);
    if (guestEmail) {
      if (phoneKey.length >= 10) {
        if (!guestEmailsByPhone.has(phoneKey)) guestEmailsByPhone.set(phoneKey, new Set());
        guestEmailsByPhone.get(phoneKey).add(guestEmail);
      }
      if (normGuestName) {
        if (!guestNamesByEmail.has(guestEmail)) guestNamesByEmail.set(guestEmail, new Set());
        guestNamesByEmail.get(guestEmail).add(normGuestName);
      }
    } else if (phoneKey && normGuestName) {
      if (!phoneOnlyNamesByPhone.has(phoneKey)) phoneOnlyNamesByPhone.set(phoneKey, new Set());
      phoneOnlyNamesByPhone.get(phoneKey).add(normGuestName);
    }

    unregisteredGuestBookings.push({
      booking,
      guestName,
      normGuestName,
      guestEmail,
      guestPhone,
      phoneKey,
    });
  }

  for (const item of unregisteredGuestBookings) {
    const { booking, guestName, normGuestName, guestEmail, guestPhone, phoneKey } = item;
    let identityKey = '';
    let resolvedEmail = guestEmail;

    if (guestEmail) {
      identityKey = `email:${guestEmail}`;
    } else if (phoneKey) {
      const emailsForPhone = phoneKey.length >= 10 ? guestEmailsByPhone.get(phoneKey) : null;
      const phoneOnlyNames = phoneOnlyNamesByPhone.get(phoneKey);
      const isSharedRegisteredPhone = phoneKey.length >= 10 && ambiguousRegPhones.has(phoneKey);

      if (emailsForPhone && emailsForPhone.size === 1 && !isSharedRegisteredPhone) {
        const soleEmail = Array.from(emailsForPhone)[0];
        if (areGuestNamesCompatible(normGuestName, guestNamesByEmail.get(soleEmail))) {
          identityKey = `email:${soleEmail}`;
          resolvedEmail = soleEmail;
        } else {
          identityKey = normGuestName ? `phone:${phoneKey}:name:${normGuestName}` : `booking:${Number(booking.id)}`;
        }
      } else if (emailsForPhone && emailsForPhone.size > 1) {
        identityKey = normGuestName ? `phone:${phoneKey}:name:${normGuestName}` : `booking:${Number(booking.id)}`;
      } else if (isSharedRegisteredPhone || (phoneOnlyNames && phoneOnlyNames.size > 1)) {
        identityKey = normGuestName ? `phone:${phoneKey}:name:${normGuestName}` : `booking:${Number(booking.id)}`;
      } else {
        identityKey = `phone:${phoneKey}`;
      }
    } else {
      identityKey = `booking:${Number(booking.id)}`;
    }

    const guestCustomerKey = `guest:${identityKey}`;

    if (!eligibleCustomers.has(guestCustomerKey)) {
      eligibleCustomers.set(guestCustomerKey, {
        id: guestCustomerKey,
        sessionUserKey: guestCustomerKey,
        isGuest: true,
        name: guestName || resolvedEmail || guestPhone || 'Guest Customer',
        email: resolvedEmail,
        mobile: guestPhone,
        membershipStatus: 'inactive',
        membershipPlan: '',
        membershipStartedAt: null,
        membershipExpiresAt: null,
        membershipPeopleCount: null,
        bookingIds: [],
      });
    } else {
      const existingGuest = eligibleCustomers.get(guestCustomerKey);
      if ((!existingGuest.name || existingGuest.name === existingGuest.email) && guestName) {
        existingGuest.name = guestName;
      }
      if (!existingGuest.email && resolvedEmail) {
        existingGuest.email = resolvedEmail;
      }
      if (!existingGuest.mobile && guestPhone) {
        existingGuest.mobile = guestPhone;
      }
    }
    eligibleCustomers.get(guestCustomerKey).bookingIds.push(Number(booking.id));
  }

  let result = Array.from(eligibleCustomers.values()).sort(
    (a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' })
  );

  const normalizedSearch = String(search || '').trim().toLowerCase();
  if (normalizedSearch) {
    result = result.filter((entry) => {
      const haystack = [entry.id, entry.name, entry.email, entry.mobile].join(' ').toLowerCase();
      return haystack.includes(normalizedSearch);
    });
  }

  return result;
}

app.get('/api/admin/session-tracking/users', requireAuth, requireAdmin, (req, res) => {
  const users = buildAdminSessionTrackingUsers({ search: req.query?.search || '' });
  res.json({ users });
});

app.post('/api/admin/users', requireAuth, requireAdmin, (req, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const mobile = String(req.body?.mobile || '').trim();

  if (!name || !email || !mobile) {
    return res.status(400).json({ message: 'Name, email, and phone are required.' });
  }
  if (!isValidPersonName(name)) {
    return res.status(400).json({ message: 'Customer name can only contain letters, spaces, and hyphens.' });
  }
  if (!isValidEmail(email)) {
    return res.status(400).json({ message: 'A valid email address is required.' });
  }

  const result = resolveAdminCustomerContext({
    customerName: name,
    customerEmail: email,
    customerPhone: mobile,
    createIfMissing: true,
  });
  if (result?.error) {
    return res.status(400).json({ message: result.error });
  }
  if (!result?.user) {
    return res.status(500).json({ message: 'Unable to create user.' });
  }

  return res.json({ user: result.user, created: Boolean(result.createdUser) });
});

app.post('/api/admin/discount-access', requireAuth, requireAdmin, (req, res) => {
  const password = String(req.body?.password || '').trim();
  if (!password) {
    return res.status(400).json({ message: 'Password is required.' });
  }
  if (password !== ADMIN_DISCOUNT_GATE_PASSWORD) {
    return res.status(401).json({ message: 'Invalid discount password.' });
  }
  return res.json({ ok: true });
});

app.patch('/api/admin/users/:id', requireAuth, requireAdmin, (req, res) => {
  const userId = Number(req.params.id);
  if (!Number.isInteger(userId)) {
    return res.status(400).json({ message: 'Invalid user id.' });
  }

  const existing = db
    .prepare('SELECT id, name, email, mobile FROM users WHERE id = ?')
    .get(userId);
  if (!existing) {
    return res.status(404).json({ message: 'User not found.' });
  }

  const nextEmailRaw = String(req.body?.email || '').trim().toLowerCase();
  const nextMobileRaw = String(req.body?.mobile || '').trim();
  const nextEmail = nextEmailRaw || existing.email;
  const nextMobile = nextMobileRaw || '';

  if (!nextEmail || !isValidEmail(nextEmail)) {
    return res.status(400).json({ message: 'A valid email address is required.' });
  }

  if (nextEmail !== existing.email) {
    const emailConflict = db
      .prepare('SELECT id FROM users WHERE lower(email) = ? AND id <> ?')
      .get(nextEmail, userId);
    if (emailConflict) {
      return res.status(409).json({ message: 'That email is already in use.' });
    }
  }

  if (nextMobile && nextMobile !== existing.mobile) {
    const mobileConflict = findUserByMobile(nextMobile, userId);
    if (mobileConflict) {
      return res.status(409).json({ message: 'That mobile number is already in use.' });
    }
  }

  const normalizedNextMobile = nextMobile ? (normalizeWhatsAppMobile(nextMobile) || nextMobile) : null;
  db.prepare('UPDATE users SET email = ?, mobile = ? WHERE id = ?').run(nextEmail, normalizedNextMobile, userId);

  return res.json({
    user: {
      id: userId,
      name: existing.name,
      email: nextEmail,
      mobile: nextMobile,
    },
  });
});

app.post('/api/admin/services', requireAuth, requireAdmin, (req, res) => {
  const resolvedCustomer = resolveAdminCustomerContext({
    customerName: req.body?.customerName,
    customerEmail: req.body?.customerEmail,
    customerPhone: req.body?.customerPhone,
    createIfMissing: false,
  });
  if (resolvedCustomer.error) {
    return res.status(400).json({ message: resolvedCustomer.error });
  }

  if (!resolvedCustomer.user || !resolvedCustomer.user.email) {
    return res.json({ services: [], membershipActive: false, resolvedCustomer: null });
  }

  const services = getVisibleServicesForUser(resolvedCustomer.user).map((service) =>
    toServiceResponse(service, resolvedCustomer.user)
  );
  const sessionSummary = getAdminHydrogenSessionSummary(resolvedCustomer.user.id, resolvedCustomer.user);
  res.json({
    services,
    membershipActive: isMembershipActiveForUser(resolvedCustomer.user),
    sessionSummary,
    resolvedCustomer: {
      id: resolvedCustomer.user.id ?? null,
      name: resolvedCustomer.user.name || '',
      email: resolvedCustomer.user.email || '',
      mobile: resolvedCustomer.user.mobile || '',
      discountPercent: getDiscountPercentForPhone(resolvedCustomer.user.mobile || ''),
      membershipStatus: resolvedCustomer.user.membershipStatus || 'inactive',
      membershipStartedAt: resolvedCustomer.user.membershipStartedAt || null,
      membershipExpiresAt: resolvedCustomer.user.membershipExpiresAt || null,
      membershipPeopleCount: resolvedCustomer.user.membershipPeopleCount ?? null,
      membershipRemainingHydrogenSessions: sessionSummary.membershipRemainingHydrogenSessions,
    },
  });
});

app.get('/api/admin/membership-orders', requireAuth, requireAdmin, (_req, res) => {
  const orders = db
    .prepare(
      `SELECT mpo.order_id AS orderId,
              mpo.plan_id AS planId,
              mpo.people_count AS peopleCount,
              mpo.member_details_json AS memberDetailsJson,
              mpo.amount_paise AS amountPaise,
              mpo.status,
              mpo.payment_reference AS paymentReference,
              mpo.paid_at AS paidAt,
              mpo.created_at AS createdAt,
              u.id AS userId,
              u.name AS userName,
              u.email AS userEmail,
              u.mobile AS userMobile
       FROM membership_payment_orders mpo
       JOIN users u ON u.id = mpo.user_id
       WHERE LOWER(COALESCE(mpo.status, '')) = 'paid'
       ORDER BY datetime(COALESCE(mpo.paid_at, mpo.created_at)) DESC`
    )
    .all()
    .map((row) => {
      let memberDetails = [];
      try {
        memberDetails = row.memberDetailsJson ? JSON.parse(row.memberDetailsJson) : [];
      } catch {
        memberDetails = [];
      }
      return {
        orderId: row.orderId,
        planId: row.planId,
        peopleCount: Number(row.peopleCount || 0),
        amountPaise: Number(row.amountPaise || 0),
        status: row.status,
        paymentReference: row.paymentReference || '',
        paidAt: row.paidAt || null,
        createdAt: row.createdAt,
        userId: Number(row.userId),
        userName: row.userName,
        userEmail: row.userEmail,
        userMobile: row.userMobile || '',
        memberDetails,
      };
    });

  res.json({ orders });
});

app.get('/api/membership/orders', requireAuth, (req, res) => {
  if (req.user.role !== 'user') {
    return res.status(403).json({ message: 'only users can access membership orders' });
  }

  const orders = db
    .prepare(
      `SELECT order_id AS orderId,
              plan_id AS planId,
              people_count AS peopleCount,
              member_details_json AS memberDetailsJson,
              amount_paise AS amountPaise,
              status,
              payment_reference AS paymentReference,
              paid_at AS paidAt,
              created_at AS createdAt
       FROM membership_payment_orders
       WHERE user_id = ?
       ORDER BY datetime(COALESCE(paid_at, created_at)) DESC`
    )
    .all(req.user.id)
    .map((row) => {
      let memberDetails = [];
      try {
        memberDetails = row.memberDetailsJson ? JSON.parse(row.memberDetailsJson) : [];
      } catch {
        memberDetails = [];
      }
      return {
        orderId: row.orderId,
        planId: row.planId,
        peopleCount: Number(row.peopleCount || 0),
        amountPaise: Number(row.amountPaise || 0),
        status: row.status,
        paymentReference: row.paymentReference || '',
        paidAt: row.paidAt || null,
        createdAt: row.createdAt,
        memberDetails,
      };
    });

  return res.json({ orders });
});

app.get('/api/membership/members', requireAuth, (req, res) => {
  if (req.user.role !== 'user') {
    return res.status(403).json({ message: 'only users can access membership members' });
  }

  const subscriptionId = String(req.user.membershipSubscriptionId || getMembershipSubscriptionId(req.user.id) || '').trim();
  if (!subscriptionId) {
    return res.status(404).json({ message: 'membership not found' });
  }

  const subscription = getMembershipSubscriptionById(subscriptionId);
  if (!subscription) {
    return res.status(404).json({ message: 'membership not found' });
  }
  if (!isMembershipSubscriptionActive(subscription)) {
    return res.status(404).json({ message: 'membership is not active' });
  }

  const members = db
    .prepare(
      `SELECT id,
              user_id AS userId,
              email,
              name,
              place,
              contact_number AS contactNumber,
              is_registered AS isRegistered,
              created_at AS createdAt,
              updated_at AS updatedAt
       FROM membership_subscription_members
       WHERE subscription_id = ?
       ORDER BY id ASC`
    )
    .all(subscriptionId)
    .map((row) => ({
      id: Number(row.id),
      userId: Number(row.userId || 0) || null,
      email: row.email || '',
      name: row.name || '',
      place: row.place || '',
      contactNumber: row.contactNumber || '',
      isRegistered: Number(row.isRegistered || 0) === 1,
      createdAt: row.createdAt || null,
      updatedAt: row.updatedAt || null,
    }));

  return res.json({
    subscription,
    members,
    totalCovered: Number(subscription.peopleCount || members.length || 0),
    slotsRemaining: Math.max(0, Number(subscription.peopleCount || members.length || 0) - members.length),
  });
});

app.get('/api/membership-orders/:orderId/invoice-link', requireAuth, (req, res) => {
  const orderId = String(req.params.orderId || '').trim();
  if (!orderId) {
    return res.status(400).json({ message: 'orderId is required' });
  }

  const order = db
    .prepare(
      `SELECT order_id AS orderId,
              user_id AS userId,
              status,
              amount_paise AS amountPaise,
              discount_amount_paise AS discountAmountPaise,
              coupon_code AS couponCode,
              payment_reference AS paymentReference,
              paid_at AS paidAt,
              created_at AS createdAt
       FROM membership_payment_orders
       WHERE order_id = ?`
    )
    .get(orderId);
  if (!order) {
    return res.status(404).json({ message: 'membership order not found' });
  }

  if (req.user.role !== 'admin' && Number(order.userId) !== Number(req.user.id)) {
    return res.status(403).json({ message: 'forbidden' });
  }

  const normalizedOrderStatus = String(order.status || '').trim().toLowerCase();
  if (normalizedOrderStatus !== 'paid') {
    return res.status(409).json({ message: `invoice is available only for paid membership orders (status=${order.status ?? ''})` });
  }

  const token = createInvoiceAccessToken({
    scope: 'membership_invoice',
    orderId: order.orderId,
    userId: order.userId,
  });

  const invoiceUrl = `${getRequestOrigin(req)}/invoice/membership?token=${encodeURIComponent(token)}`;
  return res.json({
    invoiceUrl,
    invoiceDownloadUrl: `${invoiceUrl}&format=pdf&download=1`,
  });
});

app.get('/api/merch/orders/:id/invoice-link', (req, res) => {
  let authUser = null;
  const authorizationHeader = String(req.headers.authorization || '').trim();
  const bearerToken = authorizationHeader.toLowerCase().startsWith('bearer ')
    ? authorizationHeader.slice(7).trim()
    : '';
  const tokens = [req.cookies[TOKEN_COOKIE], bearerToken]
    .map((token) => String(token || '').trim())
    .filter(Boolean);
  for (const tokenValue of tokens) {
    try {
      const payload = jwt.verify(tokenValue, JWT_SECRET);
      const user = getUserProfileById(Number(payload.sub));
      if (user) {
        authUser = user;
        break;
      }
    } catch {
      // Guest invoice access is checked against the order below.
    }
  }

  if (authUser) {
    app.locals.merchGuestOrderSync?.(authUser);
  }
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    return res.status(400).json({ message: 'order id is required' });
  }

  const order = db
    .prepare(
      `SELECT id,
              order_number AS orderNumber,
              customer_email AS customerEmail,
              guest_email AS guestEmail,
              is_guest AS isGuest,
              customer_user_id AS customerUserId,
              customer_id AS customerId,
              payment_status AS paymentStatus
       FROM merch_orders
       WHERE id = ?`
    )
    .get(orderId);
  if (!order) {
    return res.status(404).json({ message: 'merch order not found' });
  }

  if (!authUser) {
    const guestEmail = String(req.query?.guestEmail || req.query?.email || '').trim().toLowerCase();
    const orderEmail = String(order.guestEmail || order.customerEmail || '').trim().toLowerCase();
    const isGuestOrder = Number(order.isGuest || 0) === 1 && !Number(order.customerUserId || 0);
    if (!isGuestOrder || !guestEmail || guestEmail !== orderEmail) {
      return res.status(401).json({ message: 'unauthorized' });
    }

    const token = createInvoiceAccessToken({
      scope: 'merch_invoice',
      orderId: order.id,
      isGuest: true,
    });
    const invoiceUrl = `${getRequestOrigin(req)}/invoice/merch?token=${encodeURIComponent(token)}`;
    return res.json({
      invoiceUrl,
      invoiceDownloadUrl: `${invoiceUrl}&format=pdf&download=1`,
    });
  }

  const isAdmin = String(authUser?.role || '').trim().toLowerCase() === 'admin';
  let invoiceUserId = Number(order.customerUserId || 0) || 0;
  let ownsOrder = invoiceUserId === Number(authUser.id);
  if (!ownsOrder && Number(order.customerId || 0) > 0) {
    const profile = db
      .prepare('SELECT id, user_id AS userId FROM merch_customer_profiles WHERE id = ?')
      .get(Number(order.customerId));
    if (profile) {
      invoiceUserId = Number(profile.userId || invoiceUserId || 0);
      ownsOrder = Number(profile.userId || 0) === Number(authUser.id);
    }
  }

  if (!isAdmin && !ownsOrder) {
    return res.status(403).json({ message: 'forbidden' });
  }
  if (!Number.isInteger(invoiceUserId) || invoiceUserId <= 0) {
    if (isAdmin) {
      invoiceUserId = Number(authUser.id);
    } else {
      return res.status(409).json({ message: 'invoice is available only for linked customer accounts' });
    }
  }

  const token = createInvoiceAccessToken({
    scope: 'merch_invoice',
    orderId: order.id,
    userId: invoiceUserId,
    isAdmin,
  });

  const invoiceUrl = `${getRequestOrigin(req)}/invoice/merch?token=${encodeURIComponent(token)}`;
  return res.json({
    invoiceUrl,
    invoiceDownloadUrl: `${invoiceUrl}&format=pdf&download=1`,
  });
});

app.post('/api/merch/orders/:id/invoice-email', requireAuth, async (req, res) => {
  app.locals.merchGuestOrderSync?.(req.user);
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    return res.status(400).json({ message: 'order id is required' });
  }

  const order = db
    .prepare(
      `SELECT id,
              order_number AS orderNumber,
              customer_name AS customerName,
              customer_email AS customerEmail,
              customer_user_id AS customerUserId,
              customer_id AS customerId,
              payment_status AS paymentStatus
       FROM merch_orders
       WHERE id = ?`
    )
    .get(orderId);
  if (!order) {
    return res.status(404).json({ message: 'merch order not found' });
  }

  const isAdmin = String(req.user?.role || '').trim().toLowerCase() === 'admin';
  let invoiceUserId = Number(order.customerUserId || 0) || 0;
  let ownsOrder = invoiceUserId === Number(req.user.id);
  let recipientEmail = '';
  if (!ownsOrder && Number(order.customerId || 0) > 0) {
    const profile = db
      .prepare('SELECT id, user_id AS userId, email FROM merch_customer_profiles WHERE id = ?')
      .get(Number(order.customerId));
    if (profile) {
      invoiceUserId = Number(profile.userId || invoiceUserId || 0);
      ownsOrder = Number(profile.userId || 0) === Number(req.user.id);
      recipientEmail = String(profile.email || '').trim().toLowerCase();
    }
  }
  if (!recipientEmail && Number(req.user?.id || 0) === Number(invoiceUserId || 0) && !isAdmin) {
    recipientEmail = String(req.user?.email || '').trim().toLowerCase();
  }
  if (!recipientEmail) {
    recipientEmail = String(order.customerEmail || '').trim().toLowerCase();
  }
  if (isAdmin && String(req.body?.recipientEmail || '').trim()) {
    recipientEmail = String(req.body.recipientEmail || '').trim().toLowerCase();
  }

  if (!isAdmin && !ownsOrder) {
    return res.status(403).json({ message: 'forbidden' });
  }
  if (!recipientEmail || !isValidEmail(recipientEmail)) {
    return res.status(400).json({ message: 'A valid recipient email is required' });
  }

  if (!Number.isInteger(invoiceUserId) || invoiceUserId <= 0) {
    invoiceUserId = Number(req.user.id);
  }

  const token = createInvoiceAccessToken({
    scope: 'merch_invoice',
    orderId: order.id,
    userId: invoiceUserId,
    isAdmin,
  });
  const invoiceUrl = `${getRequestOrigin(req)}/invoice/merch?token=${encodeURIComponent(token)}`;
  const invoiceDownloadUrl = `${invoiceUrl}&format=pdf&download=1`;
  const subject = `${order.orderNumber || `Order #${order.id}`} invoice from H2 House of Health`;
  const greeting = order.customerName ? `Hi ${order.customerName},` : 'Hi,';
  const text =
    `${greeting}\n\n` +
    `Your invoice for ${order.orderNumber || `Order #${order.id}`} is ready.\n\n` +
    `View invoice: ${invoiceUrl}\n` +
    `Download PDF: ${invoiceDownloadUrl}\n\n` +
    `If you need anything else, please reply to this email.`;
  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #1f2937;">
      <p style="margin: 0 0 12px;">${escapeHtml(greeting)}</p>
      <p style="margin: 0 0 12px;">Your invoice for <strong>${escapeHtml(order.orderNumber || `Order #${order.id}`)}</strong> is ready.</p>
      <p style="margin: 0 0 12px;">You can open the secure invoice page or download the PDF directly.</p>
      <p style="margin: 0 0 8px;">
        <a href="${escapeHtml(invoiceUrl)}" style="display:inline-block;padding:10px 16px;border-radius:999px;background:#111827;color:#fff;text-decoration:none;font-weight:600;">View Invoice</a>
      </p>
      <p style="margin: 0 0 12px;">
        <a href="${escapeHtml(invoiceDownloadUrl)}" style="display:inline-block;padding:10px 16px;border-radius:999px;background:#9f3e1f;color:#fff;text-decoration:none;font-weight:600;">Download PDF</a>
      </p>
      <p style="margin: 0; color: #6b7280;">If you need anything else, please reply to this email.</p>
    </div>
  `;

  try {
    await sendConfiguredEmail({
      to: recipientEmail,
      from: MAIL_FROM,
      subject,
      text,
      html,
    });
    return res.json({
      success: true,
      message: 'Invoice email sent',
      recipientEmail,
      invoiceUrl,
      invoiceDownloadUrl,
    });
  } catch (error) {
    console.error('Failed to send merch invoice email:', error);
    return res.status(500).json({ message: error.message || 'Unable to send invoice email' });
  }
});

app.get('/api/admin/discount-phones', requireAuth, requireAdmin, (_req, res) => {
  const discountPhones = db
    .prepare(
      `SELECT id,
              phone_key AS phoneKey,
              phone_display AS phoneDisplay,
              discount_percent AS discountPercent,
              redeemed_at AS redeemedAt,
              redeemed_booking_id AS redeemedBookingId,
              created_at AS createdAt
       FROM admin_discount_phones
       ORDER BY redeemed_at IS NOT NULL ASC, datetime(created_at) DESC, id DESC`
    )
    .all()
    .map((row) => ({
      id: Number(row.id),
      phoneKey: row.phoneKey || '',
      phoneDisplay: row.phoneDisplay || '',
      discountPercent: Number(row.discountPercent || 0),
      redeemedAt: row.redeemedAt || null,
      redeemedBookingId: row.redeemedBookingId == null ? null : Number(row.redeemedBookingId),
      createdAt: row.createdAt || null,
    }));

  res.json({ discountPhones });
});

app.post('/api/admin/discount-phones', requireAuth, requireAdmin, (req, res) => {
  const phoneDisplay = String(req.body?.phone || '').trim();
  const phoneKey = normalizeDiscountPhoneKey(phoneDisplay);
  const discountPercent = Number(req.body?.discountPercent || 0);

  if (!phoneKey) {
    return res.status(400).json({ message: 'Valid phone number is required.' });
  }
  if (!Number.isFinite(discountPercent) || discountPercent <= 0 || discountPercent > 100) {
    return res.status(400).json({ message: 'discountPercent must be between 1 and 100.' });
  }

  db.prepare(
    `INSERT INTO admin_discount_phones (phone_key, phone_display, discount_percent, created_at)
     VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(phone_key) DO UPDATE SET
       phone_display = excluded.phone_display,
       discount_percent = excluded.discount_percent,
       redeemed_at = NULL,
       redeemed_booking_id = NULL`
  ).run(phoneKey, phoneDisplay, discountPercent);

  res.status(201).json({ message: 'Discount phone saved.' });
});

app.delete('/api/admin/discount-phones/:id', requireAuth, requireAdmin, (req, res) => {
  const discountId = Number(req.params.id);
  if (!Number.isInteger(discountId)) {
    return res.status(400).json({ message: 'Invalid discount id.' });
  }

  db.prepare('DELETE FROM admin_discount_phones WHERE id = ?').run(discountId);
  res.json({ message: 'Discount phone removed.' });
});

function parseCouponScopeRules(raw) {
  if (!raw) return null;
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    return null;
  } catch {
    return null;
  }
}

function validateAndNormalizeScopeRules(rawScopeRules, portal) {
  if (rawScopeRules === undefined || rawScopeRules === null) {
    return { rules: null, error: null };
  }
  let parsed = rawScopeRules;
  if (typeof rawScopeRules === 'string') {
    const trimmed = rawScopeRules.trim();
    if (!trimmed) return { rules: null, error: null };
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { rules: null, error: 'Invalid scopeRules JSON.' };
    }
  }
  if (!Array.isArray(parsed)) {
    return { rules: null, error: 'scopeRules must be an array.' };
  }
  if (parsed.length === 0) {
    return { rules: null, error: null };
  }
  if (portal !== 'merch') {
    return { rules: null, error: 'Scope rules are only supported for merch coupons.' };
  }

  const normalized = [];
  const seenScopes = new Set();

  for (let i = 0; i < parsed.length; i++) {
    const rule = parsed[i];
    if (!rule || typeof rule !== 'object') {
      return { rules: null, error: `Rule at index ${i} must be an object.` };
    }
    const scope = String(rule.scope || '').trim().toLowerCase();
    if (!scope) {
      return { rules: null, error: `Rule at index ${i} is missing scope.` };
    }
    if (seenScopes.has(scope)) {
      return { rules: null, error: `Duplicate scope "${scope}" in scopeRules.` };
    }
    seenScopes.add(scope);

    const isCategory = /^category:[a-z0-9_\-]+$/i.test(scope);
    const isProduct = /^product:\d+$/i.test(scope);
    const isVariant = /^variant:\d+$/i.test(scope);
    const isBundle = /^bundle:[a-z0-9_\-:+]+$/i.test(scope);
    if (!isCategory && !isProduct && !isVariant && !isBundle) {
      return { rules: null, error: `Rule at index ${i} has invalid scope format: "${scope}".` };
    }

    const discountType = String(rule.discountType || 'percentage').trim().toLowerCase();
    if (!['percentage', 'flat'].includes(discountType)) {
      return { rules: null, error: `Rule at index ${i} discountType must be "percentage" or "flat".` };
    }
    const discountValue = Number(rule.discountValue ?? 0);
    if (!Number.isFinite(discountValue) || discountValue < 0) {
      return { rules: null, error: `Rule at index ${i} discountValue cannot be negative.` };
    }
    if (discountType === 'percentage' && discountValue > 100) {
      return { rules: null, error: `Rule at index ${i} percentage discount cannot exceed 100%.` };
    }

    let commissionType = 'flat';
    let commissionValue = 0;
    if (rule.commissionType !== undefined || rule.commissionValue !== undefined) {
      commissionType = String(rule.commissionType || 'flat').trim().toLowerCase();
      if (!['flat', 'percentage'].includes(commissionType)) {
        return { rules: null, error: `Rule at index ${i} commissionType must be "flat" or "percentage".` };
      }
      commissionValue = Number(rule.commissionValue ?? 0);
      if (!Number.isFinite(commissionValue) || commissionValue < 0) {
        return { rules: null, error: `Rule at index ${i} commissionValue cannot be negative.` };
      }
      if (commissionType === 'percentage' && commissionValue > 100) {
        return { rules: null, error: `Rule at index ${i} percentage commission cannot exceed 100%.` };
      }
    }

    normalized.push({
      scope,
      discountType,
      discountValue,
      commissionType,
      commissionValue,
    });
  }

  return { rules: normalized, error: null };
}

app.get('/api/admin/coupons', requireAuth, requireAdmin, (req, res) => {
  const portal = String(req.query?.portal || 'booking')
    .trim()
    .toLowerCase();
  const coupons = db
    .prepare(
      `SELECT c.id,
              c.code,
              c.description,
              c.discount_type AS discountType,
              c.discount_value AS discountValue,
              c.commission_type AS commissionType,
              c.commission_rate AS commissionRate,
              c.commission_per_order_paise AS commissionPerOrderPaise,
              c.commission_by_product_json AS commissionByProductJson,
              c.scope_rules_json AS scopeRulesJson,
              c.applies_to AS appliesTo,
              c.max_redemptions AS maxRedemptions,
              c.per_user_limit AS perUserLimit,
              c.expires_at AS expiresAt,
              c.active,
              c.coupon_type AS couponType,
              c.assigned_user_email AS assignedUserEmail,
              c.used_by AS usedBy,
              c.is_active AS isActive,
              c.valid_from AS validFrom,
              c.valid_till AS validTill,
              c.recipient_email AS recipientEmail,
              c.recipient_name AS recipientName,
              c.festival_name AS festivalName,
              c.emailed_at AS emailedAt,
              c.email_status AS emailStatus,
              c.email_error AS emailError,
              c.portal,
              c.influencer_id AS influencerId,
              c.tracking_slug AS trackingSlug,
              COALESCE(c.show_at_checkout, 1) AS showAtCheckout,
              i.name AS influencerName,
              i.handle AS influencerHandle,
              i.email AS influencerEmail,
              c.created_at AS createdAt
       FROM coupons c
       LEFT JOIN merch_influencers i ON i.id = c.influencer_id
       WHERE c.portal = ?
       ORDER BY c.active DESC, datetime(c.created_at) DESC, c.id DESC`
    )
    .all(portal)
    .map((row) => {
      const stats = getCouponRedemptionStats(row.id, -1);
      const normalizedRowType = String(row.couponType || '').trim().toLowerCase();
      const linkedCampaign = portal === 'merch' && hasTable('merch_campaigns')
        ? db.prepare('SELECT id, slug FROM merch_campaigns WHERE coupon_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1').get(row.id)
        : null;
      const effectiveTrackingSlug = row.trackingSlug || linkedCampaign?.slug || null;
      const isFF = normalizedRowType === 'friends_family';
      const isInfluencerTracked = (normalizedRowType === 'influencer' || Number(row.influencerId || 0) > 0) && Boolean(effectiveTrackingSlug);
      const isTrackedCoupon = ['private', 'public', 'seasonal', 'festival', 'first_purchase'].includes(normalizedRowType) && Boolean(effectiveTrackingSlug);
      let ffStats = null;
      if (portal === 'merch' && (isFF || isTrackedCoupon || isInfluencerTracked)) {
        let clickStats = { totalClicks: 0, uniqueClicks: 0 };
        try {
          clickStats = db.prepare(`
            SELECT COUNT(*) AS totalClicks, COUNT(DISTINCT ip_hash) AS uniqueClicks
            FROM merch_coupon_clicks
            WHERE coupon_id = ?
          `).get(row.id) || { totalClicks: 0, uniqueClicks: 0 };
          if (linkedCampaign?.id) {
            const campClickStats = db.prepare(`
              SELECT COUNT(*) AS totalClicks, COUNT(DISTINCT ip_address) AS uniqueClicks
              FROM merch_campaign_clicks
              WHERE campaign_id = ?
            `).get(linkedCampaign.id) || { totalClicks: 0, uniqueClicks: 0 };
            clickStats = {
              totalClicks: Number(clickStats.totalClicks || 0) + Number(campClickStats.totalClicks || 0),
              uniqueClicks: Number(clickStats.uniqueClicks || 0) + Number(campClickStats.uniqueClicks || 0),
            };
          }
        } catch {}

        let orderStats = { ordersPlaced: 0, paidOrders: 0, cancelledOrders: 0, refundedOrders: 0, realizedRevenuePaise: 0, totalDiscountAmountPaise: 0 };
        try {
          orderStats = db.prepare(`
            SELECT 
              COUNT(*) AS ordersPlaced,
              SUM(CASE 
                WHEN status NOT IN ('cancelled', 'refunded', 'payment_failed') 
                 AND (payment_status = 'paid' OR (payment_method = 'cod' AND status = 'delivered')) 
                THEN 1 ELSE 0 
              END) AS paidOrders,
              SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelledOrders,
              SUM(CASE WHEN status = 'refunded' OR payment_status = 'refunded' THEN 1 ELSE 0 END) AS refundedOrders,
              SUM(CASE 
                WHEN status NOT IN ('cancelled', 'refunded', 'payment_failed') 
                 AND (payment_status = 'paid' OR (payment_method = 'cod' AND status = 'delivered')) 
                THEN total_amount 
                ELSE 0 
              END) AS realizedRevenuePaise,
              SUM(CASE 
                WHEN status NOT IN ('cancelled', 'refunded', 'payment_failed') 
                THEN discount_amount 
                ELSE 0 
              END) AS totalDiscountAmountPaise
            FROM merch_orders
            WHERE coupon_id = ? OR coupon_code = ? OR (? IS NOT NULL AND campaign_id = ?)
          `).get(row.id, row.code, linkedCampaign?.id || null, linkedCampaign?.id || null) || orderStats;
        } catch {}

        const totalClicks = Number(clickStats?.totalClicks || 0);
        const uniqueClicks = Number(clickStats?.uniqueClicks || 0);
        const ordersPlaced = Number(orderStats?.ordersPlaced || 0);
        const paidOrders = Number(orderStats?.paidOrders || 0);
        const cancelledOrders = Number(orderStats?.cancelledOrders || 0);
        const refundedOrders = Number(orderStats?.refundedOrders || 0);
        const realizedRevenuePaise = Math.max(0, Number(orderStats?.realizedRevenuePaise || 0));
        const totalDiscountAmountPaise = Math.max(0, Number(orderStats?.totalDiscountAmountPaise || 0));
        const realizedRevenue = Math.round(realizedRevenuePaise / 100);
        const totalDiscountAmount = Math.round(totalDiscountAmountPaise / 100);
        const conversionRate = uniqueClicks > 0
          ? ((paidOrders / uniqueClicks) * 100).toFixed(1) + '%'
          : (paidOrders > 0 ? '100.0%' : '0.0%');

        ffStats = {
          totalClicks,
          uniqueClicks,
          ordersPlaced,
          paidOrders,
          cancelledOrders,
          refundedOrders,
          realizedRevenue,
          realizedRevenuePaise,
          totalDiscountAmount,
          totalDiscountAmountPaise,
          conversionRate,
        };
      }

      const merchDiscountStats = portal === 'merch'
        ? db.prepare(`
            SELECT COUNT(*) AS orderRedemptions,
                   COALESCE(SUM(discount_amount), 0) AS totalDiscountAmount
            FROM merch_orders
            WHERE coupon_id = ?
              AND discount_amount > 0
              AND (
                payment_status IN ('paid', 'cod_pending', 'refunded')
                OR status IN ('processing', 'shipped', 'delivered', 'cancelled', 'returned')
              )
          `).get(row.id)
        : null;
      const coupon = mapCouponRow(row);
      const effectiveTotalRedemptions = portal === 'merch'
        ? Math.max(Number(stats.total || 0), Number(merchDiscountStats?.orderRedemptions || 0))
        : Number(stats.total || 0);
      return {
        ...coupon,
        trackingSlug: effectiveTrackingSlug || coupon.trackingSlug || null,
        totalRedemptions: effectiveTotalRedemptions,
        orderRedemptions: Number(merchDiscountStats?.orderRedemptions || 0),
        totalDiscountAmount: (isFF || isTrackedCoupon || isInfluencerTracked) && ffStats ? ffStats.totalDiscountAmount : Number(merchDiscountStats?.totalDiscountAmount || 0),
        ...(ffStats || {}),
      };
    });

      res.set('Cache-Control', 'no-store');
      res.json({ coupons });
});

app.get('/api/admin/coupons/generate-code', requireAuth, requireAdmin, (req, res) => {
  const prefix = String(req.query?.prefix || 'H2')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 10) || 'H2';
  res.set({
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    Pragma: 'no-cache',
    Expires: '0',
    'Surrogate-Control': 'no-store',
  });
  const code = generateUniqueCouponCode(prefix);
  res.status(200).json({ code });
});

app.patch('/api/admin/coupons/:id/active', requireAuth, requireAdmin, (req, res) => {
  const couponId = Number(req.params.id);
  if (!Number.isInteger(couponId)) {
    return res.status(400).json({ message: 'Invalid coupon id.' });
  }
  const active = Number(req.body?.active) === 1 ? 1 : 0;
  db.prepare('UPDATE coupons SET active = ?, is_active = ? WHERE id = ?').run(active, active, couponId);
  res.json({ message: active ? 'Coupon activated.' : 'Coupon deactivated.' });
});

app.get('/api/coupons/general', requireAuth, (req, res) => {
  const appliesTo = String(req.query?.appliesTo || '').trim().toLowerCase();
  const allowedAppliesTo = new Set(['services', 'membership', 'merch']);
  const filterAppliesTo = allowedAppliesTo.has(appliesTo) ? appliesTo : '';
  const requesterRole = String(req.user?.role || '').trim().toLowerCase();

  if (requesterRole !== 'user') {
    console.warn('[coupons/general] non-user access, returning empty payload', {
      requesterRole,
      appliesTo: filterAppliesTo || 'all',
      userId: req.user?.id || null,
    });
    return res.status(200).json({ coupons: [] });
  }

  try {
    const rows = db
      .prepare(
        `SELECT id,
                code,
                description,
                discount_type AS discountType,
                discount_value AS discountValue,
                commission_per_order_paise AS commissionPerOrderPaise,
                applies_to AS appliesTo,
                max_redemptions AS maxRedemptions,
                per_user_limit AS perUserLimit,
                expires_at AS expiresAt,
                active,
                coupon_type AS couponType,
                assigned_user_email AS assignedUserEmail,
                used_by AS usedBy,
                is_active AS isActive,
                valid_from AS validFrom,
                valid_till AS validTill,
                festival_name AS festivalName,
                created_at AS createdAt
         FROM coupons
         WHERE portal = 'booking'
           AND active = 1
           AND COALESCE(is_active, 1) = 1
           AND COALESCE(coupon_type, 'public') = 'public'
           AND (valid_from IS NULL OR datetime(valid_from) <= datetime('now'))
           AND (
             (valid_till IS NOT NULL AND datetime(valid_till) > datetime('now'))
             OR (valid_till IS NULL AND (expires_at IS NULL OR datetime(expires_at) > datetime('now')))
           )
         ORDER BY datetime(created_at) DESC, id DESC`
      )
      .all();

    console.log('[coupons/general] db rows fetched', {
      appliesTo: filterAppliesTo || 'all',
      rowCount: Array.isArray(rows) ? rows.length : 0,
      userId: req.user?.id || null,
    });

    const coupons = rows
      .map((row) => {
        const coupon = mapCouponRow(row);
        const couponAppliesTo = String(coupon.appliesTo || 'all').trim().toLowerCase();
        if (filterAppliesTo && !['all', filterAppliesTo].includes(couponAppliesTo)) {
          return null;
        }
        const stats = getCouponRedemptionStats(coupon.id, req.user.id);
        const maxRedemptions = coupon.maxRedemptions;
        const perUserLimit = Number(coupon.perUserLimit || 1);
        let canRedeem = true;
        let unavailableReason = '';
        const userEmail = String(req.user?.email || '').trim().toLowerCase();
        if (userEmail && Array.isArray(coupon.usedBy) && coupon.usedBy.includes(userEmail)) {
          canRedeem = false;
          unavailableReason = 'Already used by you';
        } else if (
          coupon.couponType === 'private' &&
          Number.isFinite(maxRedemptions) &&
          maxRedemptions > 0 &&
          Number(stats.total || 0) >= maxRedemptions
        ) {
          canRedeem = false;
          unavailableReason = 'Coupon fully redeemed';
        } else if (perUserLimit > 0 && Number(stats.userTotal || 0) >= perUserLimit) {
          canRedeem = false;
          unavailableReason = 'Already used by you';
        }
        return {
          id: coupon.id,
          code: coupon.code,
          description: coupon.description,
          festivalName: coupon.festivalName,
          discountType: coupon.discountType,
          discountValue: coupon.discountValue,
          appliesTo: couponAppliesTo || 'all',
          active: coupon.active ? 1 : 0,
          isActive: coupon.isActive ? 1 : 0,
          validFrom: coupon.validFrom || null,
          validTill: coupon.validTill || null,
          expiresAt: coupon.validTill || coupon.expiresAt || null,
          couponType: coupon.couponType,
          canRedeem,
          unavailableReason,
        };
      })
      .filter(Boolean);

    console.log('[coupons/general] response payload ready', {
      appliesTo: filterAppliesTo || 'all',
      couponCount: coupons.length,
      couponCodes: coupons.map((item) => item.code).slice(0, 25),
      userId: req.user?.id || null,
    });

    return res.status(200).json({ coupons: Array.isArray(coupons) ? coupons : [] });
  } catch (error) {
    console.error('[coupons/general] failed, returning empty payload', {
      appliesTo: filterAppliesTo || 'all',
      userId: req.user?.id || null,
      message: String(error?.message || error),
    });
    return res.status(200).json({ coupons: [] });
  }
});

const APP_TIME_ZONE = 'Asia/Kolkata';

function getAppTodayDateString(timeZone = APP_TIME_ZONE) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function normalizeDateOnlyString(value, timeZone = APP_TIME_ZONE) {
  if (!value) return '';
  const str = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return str;
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

app.post('/api/admin/coupons', requireAuth, requireAdmin, async (req, res) => {
  const requestId = String(req.headers['x-request-id'] || '').trim() || crypto.randomUUID();
  let code = normalizeCouponCode(req.body?.code);
  const description = String(req.body?.description || '').trim();
  const festivalName = String(req.body?.festivalName || '').trim();
  const discountType = String(req.body?.discountType || 'flat').trim().toLowerCase() === 'percentage' ? 'percentage' : 'flat';
  const discountValue = Number(req.body?.discountValue ?? req.body?.discount ?? 0);
  const couponCategory = String(req.body?.couponCategory || '').trim().toLowerCase();
  let commissionType = String(req.body?.commissionType || 'flat').trim().toLowerCase() === 'percentage' ? 'percentage' : 'flat';
  let commissionRate = commissionType === 'percentage'
    ? Math.max(0, Math.min(100, Number(req.body?.commissionRate ?? req.body?.commissionValue ?? req.body?.commissionPerOrder ?? 0)))
    : 0;
  let commissionPerOrderPaise = couponCategory && couponCategory !== 'influencer'
    ? 0
    : commissionType === 'percentage'
      ? 0
      : Math.max(0, Math.round(Number(req.body?.commissionPerOrderPaise ?? req.body?.commissionPerOrder ?? req.body?.commissionValue ?? 0) * (req.body?.commissionPerOrderPaise != null ? 1 : 100)));
  let commissionByProductJson = normalizeCommissionByProduct(req.body?.commissionByProduct);
  const portalRaw = String(req.body?.portal || 'booking')
    .trim()
    .toLowerCase();
  const portal = ['booking', 'merch'].includes(portalRaw) ? portalRaw : 'booking';
  if (portal === 'merch' && req.body?.appliesTo === '' && !Array.isArray(req.body?.scopeRules)) {
    return res.status(400).json({ message: 'Please select at least one product or category for this coupon.' });
  }
  const appliesToRaw = String(req.body?.appliesTo || 'all').trim().toLowerCase();
  const productAppliesTo = appliesToRaw.match(/^product:([\d,]+)$/);
  const categoryAppliesTo = appliesToRaw.match(/^category:([a-z0-9_\-,]+)$/);
  const variantAppliesTo = appliesToRaw.match(/^variant:([\d,]+)$/);
  const productIds = productAppliesTo
    ? [...new Set(productAppliesTo[1].split(',').map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))]
    : [];
  const appliesTo = ['all', 'services', 'membership', 'merch'].includes(appliesToRaw) || productAppliesTo || categoryAppliesTo || variantAppliesTo ? appliesToRaw : 'all';
  const recipientEmail = String(req.body?.recipientEmail || '').trim().toLowerCase();
  let influencerId = Number(req.body?.influencerId || req.body?.influencer_id || 0);
  const rawScopeRules = req.body?.scopeRules ?? req.body?.scope_rules_json ?? req.body?.scopeRulesJson;
  const { rules: validatedScopeRules, error: scopeRulesError } = validateAndNormalizeScopeRules(rawScopeRules, portal);
  if (scopeRulesError) {
    return res.status(400).json({ message: scopeRulesError });
  }
  const scopeRulesJson = validatedScopeRules ? JSON.stringify(validatedScopeRules) : null;
  if (portal === 'merch' && productAppliesTo) {
    for (const productId of productIds) {
      const product = db.prepare('SELECT id FROM merch_products WHERE id = ?').get(productId);
      if (!product) return res.status(400).json({ message: 'Product not found.' });
    }
  }
  const VALID_COUPON_TYPES = ['public', 'seasonal', 'festival', 'first_purchase', 'private', 'friends_family', 'influencer'];
  const rawCategoryOrType = ['seasonal', 'festival', 'first_purchase'].includes(couponCategory)
    ? couponCategory
    : (req.body?.couponType || req.body?.couponCategory || '');
  let couponType = String(rawCategoryOrType).trim().toLowerCase();
  if (!VALID_COUPON_TYPES.includes(couponType)) {
    couponType = recipientEmail ? 'private' : 'public';
  }
  const sendEmail = couponType === 'private' ? req.body?.sendEmail !== false : Boolean(req.body?.sendEmail);
  let trackingSlug = null;
  if (couponType === 'friends_family') {
    commissionType = 'flat';
    commissionRate = 0;
    commissionPerOrderPaise = 0;
    commissionByProductJson = '{}';
    influencerId = 0;
    trackingSlug = generateUniqueTrackingSlug(req.body?.trackingSlug || code);
  } else if (portal === 'merch' && (['private', 'public', 'seasonal', 'festival', 'first_purchase', 'influencer'].includes(couponType) || influencerId > 0)) {
    const requestedSlug = String(req.body?.trackingSlug || '').trim();
    if (requestedSlug) {
      trackingSlug = generateUniqueTrackingSlug(requestedSlug);
    } else if (req.body?.generateTrackingLink === true) {
      trackingSlug = generateUniqueTrackingSlug(code);
    }
  }
  const singleUse = Boolean(req.body?.singleUse);
  const maxRedemptionsRaw = req.body?.maxRedemptions;
  let maxRedemptions =
    maxRedemptionsRaw === '' || maxRedemptionsRaw == null ? null : Number(maxRedemptionsRaw);
  if (singleUse && maxRedemptions == null) {
    maxRedemptions = 1;
  }
  const perUserLimitRaw = req.body?.perUserLimit ?? req.body?.sessionLimit;
  let perUserLimit = perUserLimitRaw === '' || perUserLimitRaw == null ? 1 : Number(perUserLimitRaw);
  const isInfluencerCreate = couponType === 'influencer' || influencerId > 0;
  if (
    !isInfluencerCreate &&
    (couponType === 'private' || (portal === 'merch' && ['public', 'seasonal', 'festival', 'first_purchase'].includes(couponType) && Boolean(trackingSlug))) &&
    Number.isFinite(maxRedemptions) &&
    maxRedemptions > 0
  ) {
    perUserLimit = Math.max(perUserLimit, maxRedemptions);
  }
  const active = req.body?.active == null ? 1 : Number(req.body?.active) === 1 ? 1 : 0;
  const rawShowAtCheckout = req.body?.showAtCheckout;
  const showAtCheckout = couponType !== 'public' || isInfluencerCreate
    ? 0
    : rawShowAtCheckout === undefined || rawShowAtCheckout === null || rawShowAtCheckout === ''
      ? 1
      : (rawShowAtCheckout === true || rawShowAtCheckout === 1 || ['1', 'true', 'yes', 'on'].includes(String(rawShowAtCheckout).trim().toLowerCase()) ? 1 : 0);
  const validFrom = String(req.body?.validFrom || '').trim();
  const validTill = String(req.body?.validTill || req.body?.expiresAt || '').trim();

  if (!code) {
    code = generateUniqueCouponCode();
  }
  const existingCouponWithCode = getCouponByCode(code);
  if (existingCouponWithCode && String(existingCouponWithCode.portal || 'booking').trim().toLowerCase() !== portal) {
    return res.status(409).json({ message: 'Coupon code already exists in another portal.' });
  }
  if (!Number.isFinite(discountValue) || discountValue <= 0) {
    return res.status(400).json({ message: 'discountValue must be greater than 0.' });
  }
  if (discountType === 'percentage' && discountValue > 100) {
    return res.status(400).json({ message: 'Percentage discount cannot exceed 100%.' });
  }
  if (discountType === 'flat' && discountValue > 10000000) {
    return res.status(400).json({ message: 'discountValue is too large.' });
  }
  if (recipientEmail && !isValidEmail(recipientEmail)) {
    return res.status(400).json({ message: 'recipientEmail must be a valid email.' });
  }
  if (couponType === 'private' && !recipientEmail) {
    return res.status(400).json({ message: 'recipientEmail is required for private coupons.' });
  }
  if (sendEmail && couponType !== 'private') {
    return res.status(400).json({ message: 'Email sending is supported only for private coupons.' });
  }
  if (sendEmail && !recipientEmail) {
    return res.status(400).json({ message: 'recipientEmail is required to send the coupon.' });
  }
  if (maxRedemptions != null && (!Number.isInteger(maxRedemptions) || maxRedemptions <= 0)) {
    return res.status(400).json({ message: 'maxRedemptions must be a positive integer.' });
  }
  if (!Number.isInteger(perUserLimit) || perUserLimit <= 0) {
    return res.status(400).json({ message: 'perUserLimit must be a positive integer.' });
  }
  if (validFrom) {
    const parsedStart = new Date(validFrom);
    if (Number.isNaN(parsedStart.getTime())) {
      return res.status(400).json({ message: 'validFrom must be a valid date.' });
    }
  }
  if (validTill) {
    const todayDateStr = getAppTodayDateString();
    const expiryDateStr = normalizeDateOnlyString(validTill);
    const parsedExpiry = new Date(validTill);
    if (!expiryDateStr || Number.isNaN(parsedExpiry.getTime())) {
      return res.status(400).json({ message: 'validTill must be a valid date.' });
    }
    if (expiryDateStr < todayDateStr) {
      return res.status(400).json({ message: 'validTill cannot be in the past.' });
    }
  }
  if (validFrom && validTill && new Date(validFrom).getTime() >= new Date(validTill).getTime()) {
    return res.status(400).json({ message: 'validTill must be after validFrom.' });
  }
  if (portal === 'merch' && couponCategory === 'influencer') {
    if (!Number.isInteger(influencerId) || influencerId <= 0) {
      return res.status(400).json({ message: 'An assigned influencer is required for influencer coupons.' });
    }
    const influencer = db.prepare('SELECT id FROM merch_influencers WHERE id = ?').get(influencerId);
    if (!influencer) {
      return res.status(400).json({ message: 'Influencer not found.' });
    }
  } else if (portal === 'merch' && Number.isInteger(influencerId) && influencerId > 0) {
    const influencer = db.prepare('SELECT id FROM merch_influencers WHERE id = ?').get(influencerId);
    if (!influencer) {
      return res.status(400).json({ message: 'Influencer not found.' });
    }
  }

  const assignedUserEmail = couponType === 'private' ? recipientEmail : '';
  const recipient = assignedUserEmail ? getUserByEmail(assignedUserEmail) : null;
  const recipientName = recipient?.name || '';
  const initialEmailStatus = sendEmail && couponType === 'private' ? 'pending' : 'draft';

  db.prepare(
    `INSERT INTO coupons (
      code, description, discount_type, discount_value, commission_type, commission_rate, commission_per_order_paise, commission_by_product_json, scope_rules_json, applies_to, max_redemptions, per_user_limit, expires_at, active,
      coupon_type, assigned_user_email, used_by, is_active, valid_from, valid_till,
      recipient_email, recipient_name, festival_name, emailed_at, email_status, email_error, portal, influencer_id, tracking_slug, show_at_checkout, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(code) DO UPDATE SET
      description = excluded.description,
      discount_type = excluded.discount_type,
      discount_value = excluded.discount_value,
      commission_type = excluded.commission_type,
      commission_rate = excluded.commission_rate,
      commission_per_order_paise = excluded.commission_per_order_paise,
      commission_by_product_json = excluded.commission_by_product_json,
      scope_rules_json = excluded.scope_rules_json,
      applies_to = excluded.applies_to,
      max_redemptions = excluded.max_redemptions,
      per_user_limit = excluded.per_user_limit,
      expires_at = excluded.expires_at,
      coupon_type = excluded.coupon_type,
      assigned_user_email = excluded.assigned_user_email,
      is_active = excluded.is_active,
      valid_from = excluded.valid_from,
      valid_till = excluded.valid_till,
      recipient_email = excluded.recipient_email,
      recipient_name = excluded.recipient_name,
      festival_name = excluded.festival_name,
      email_status = excluded.email_status,
      email_error = excluded.email_error,
      influencer_id = excluded.influencer_id,
      tracking_slug = COALESCE(excluded.tracking_slug, coupons.tracking_slug),
      show_at_checkout = excluded.show_at_checkout,
      active = excluded.active,
      created_at = datetime('now')`
  ).run(
    code,
    description,
    discountType,
    discountValue,
    commissionType,
    commissionRate,
    commissionPerOrderPaise,
    commissionByProductJson,
    scopeRulesJson,
    appliesTo,
    maxRedemptions,
    perUserLimit,
    validTill || null,
    active,
    couponType,
    assignedUserEmail || null,
    active,
    validFrom || null,
    validTill || null,
    assignedUserEmail || null,
    recipientName || null,
    festivalName || null,
    initialEmailStatus,
    '',
    portal,
    portal === 'merch' && Number.isInteger(influencerId) && influencerId > 0 ? influencerId : null,
    trackingSlug || null,
    showAtCheckout
  );

  console.log('[COUPON][CREATE] persisted before email', {
    requestId,
    code,
    recipientEmail: assignedUserEmail || '',
    sendEmail,
    emailStatus: initialEmailStatus,
    createdAt: new Date().toISOString(),
  });

  let emailStatus = initialEmailStatus;
  let emailMessage = '';
  if (sendEmail && assignedUserEmail) {
    const emailResult = await sendCouponEmail({
      toEmail: assignedUserEmail,
      recipientName,
      code,
      discountValue,
      appliesTo,
      expiresAt: validTill,
      traceId: requestId,
    });
    console.log('[COUPON][CREATE] send completed', {
      requestId,
      code,
      ok: Boolean(emailResult.ok),
      delivery: emailResult.delivery || '',
      messageId: emailResult.messageId || '',
    });
    if (!emailResult.ok) {
      emailStatus = 'failed';
      emailMessage = emailResult.message || 'Unable to send email.';
      db.prepare(
        `UPDATE coupons
         SET email_status = ?, email_error = ?, emailed_at = NULL
         WHERE code = ?`
      ).run(emailStatus, emailMessage, code);
    } else {
      emailStatus = 'sent';
      db.prepare(
        `UPDATE coupons
         SET email_status = ?, email_error = '', emailed_at = datetime('now')
         WHERE code = ?`
      ).run(emailStatus, code);
    }
  }

  const savedCoupon = getCouponByCode(code);
  res.status(201).json({
    message: 'Coupon saved.',
    code,
    coupon: savedCoupon ? getCouponById(savedCoupon.id) : null,
    emailStatus,
    emailMessage,
    requestId,
  });
});

app.put('/api/admin/coupons/:id', requireAuth, requireAdmin, (req, res) => {
  const couponId = Number(req.params.id);
  if (!Number.isInteger(couponId)) {
    return res.status(400).json({ message: 'Invalid coupon id.' });
  }

  const existing = getCouponById(couponId);
  if (!existing) {
    return res.status(404).json({ message: 'Coupon not found.' });
  }

  let code = normalizeCouponCode(req.body?.code || existing.code);
  const description = String(req.body?.description || existing.description || '').trim();
  const festivalName = String(req.body?.festivalName || existing.festivalName || '').trim();
  const discountType = String(req.body?.discountType || existing.discountType || 'flat').trim().toLowerCase() === 'percentage' ? 'percentage' : 'flat';
  const discountValue = Number(req.body?.discountValue ?? req.body?.discount ?? existing.discountValue ?? 0);
  const couponCategory = String(req.body?.couponCategory || '').trim().toLowerCase();
  let commissionType = String(req.body?.commissionType || existing.commissionType || 'flat').trim().toLowerCase() === 'percentage' ? 'percentage' : 'flat';
  let commissionRate = commissionType === 'percentage'
    ? Math.max(0, Math.min(100, Number(req.body?.commissionRate ?? req.body?.commissionValue ?? req.body?.commissionPerOrder ?? existing.commissionRate ?? 0)))
    : 0;
  let commissionPerOrderPaise = couponCategory && couponCategory !== 'influencer'
    ? 0
    : commissionType === 'percentage'
      ? 0
      : Math.max(0, Math.round(Number(req.body?.commissionPerOrderPaise ?? req.body?.commissionPerOrder ?? req.body?.commissionValue ?? existing.commissionPerOrderPaise ?? 0) * (req.body?.commissionPerOrderPaise != null ? 1 : 100)));
  let commissionByProductJson = normalizeCommissionByProduct(req.body?.commissionByProduct, existing.commissionByProduct);
  const appliesToRaw = String(req.body?.appliesTo || existing.appliesTo || 'all').trim().toLowerCase();
  const productAppliesTo = appliesToRaw.match(/^product:([\d,]+)$/);
  const categoryAppliesTo = appliesToRaw.match(/^category:([a-z0-9_\-,]+)$/);
  const variantAppliesTo = appliesToRaw.match(/^variant:([\d,]+)$/);
  const productIds = productAppliesTo
    ? [...new Set(productAppliesTo[1].split(',').map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))]
    : [];
  const appliesTo = ['all', 'services', 'membership', 'merch'].includes(appliesToRaw) || productAppliesTo || categoryAppliesTo || variantAppliesTo ? appliesToRaw : 'all';
  const recipientEmail = String(req.body?.recipientEmail || existing.recipientEmail || '').trim().toLowerCase();
  const recipientName = String(req.body?.recipientName || existing.recipientName || '').trim();
  const influencerIdRaw = Object.prototype.hasOwnProperty.call(req.body || {}, 'influencerId')
    ? req.body.influencerId
    : Object.prototype.hasOwnProperty.call(req.body || {}, 'influencer_id')
      ? req.body.influencer_id
      : existing.influencerId;
  let influencerId = Number(influencerIdRaw || 0);
  const portalRaw = String(req.body?.portal || existing.portal || 'booking')
    .trim()
    .toLowerCase();
  const portal = ['booking', 'merch'].includes(portalRaw) ? portalRaw : 'booking';

  const hasScopeRulesParam = Object.prototype.hasOwnProperty.call(req.body || {}, 'scopeRules') ||
    Object.prototype.hasOwnProperty.call(req.body || {}, 'scopeRulesJson') ||
    Object.prototype.hasOwnProperty.call(req.body || {}, 'scope_rules_json');
  let scopeRulesJson = existing.scopeRulesJson || null;
  if (hasScopeRulesParam) {
    const rawScopeRules = req.body?.scopeRules ?? req.body?.scope_rules_json ?? req.body?.scopeRulesJson;
    const { rules: validatedScopeRules, error: scopeRulesError } = validateAndNormalizeScopeRules(rawScopeRules, portal);
    if (scopeRulesError) {
      return res.status(400).json({ message: scopeRulesError });
    }
    scopeRulesJson = validatedScopeRules ? JSON.stringify(validatedScopeRules) : null;
  }
  if (portal === 'merch' && productAppliesTo) {
    for (const productId of productIds) {
      if (!db.prepare('SELECT id FROM merch_products WHERE id = ?').get(productId)) {
        return res.status(400).json({ message: 'Product not found.' });
      }
    }
  }
  const VALID_COUPON_TYPES = ['public', 'seasonal', 'festival', 'first_purchase', 'private', 'friends_family', 'influencer'];
  const rawCategoryOrType = ['seasonal', 'festival', 'first_purchase'].includes(couponCategory)
    ? couponCategory
    : (req.body?.couponType || req.body?.couponCategory || existing.couponType || '');
  let couponType = String(rawCategoryOrType).trim().toLowerCase();
  if (!VALID_COUPON_TYPES.includes(couponType)) {
    couponType = recipientEmail ? 'private' : 'public';
  }
  let trackingSlug = existing.trackingSlug || null;
  if (couponType === 'friends_family') {
    commissionType = 'flat';
    commissionRate = 0;
    commissionPerOrderPaise = 0;
    commissionByProductJson = '{}';
    influencerId = 0;
    const incomingSlug = req.body?.trackingSlug ? String(req.body.trackingSlug).trim() : null;
    if (incomingSlug || !trackingSlug) {
      trackingSlug = generateUniqueTrackingSlug(incomingSlug || code, existing.id);
    }
  } else if (portal === 'merch' && (['private', 'public', 'seasonal', 'festival', 'first_purchase', 'influencer'].includes(couponType) || influencerId > 0)) {
    const incomingSlug = req.body?.trackingSlug ? String(req.body.trackingSlug).trim() : '';
    if (incomingSlug && incomingSlug.toLowerCase() !== String(trackingSlug || '').toLowerCase()) {
      trackingSlug = generateUniqueTrackingSlug(incomingSlug, existing.id);
    } else if (req.body?.generateTrackingLink === true && !trackingSlug) {
      trackingSlug = generateUniqueTrackingSlug(code, existing.id);
    }
  }
  const singleUse = Boolean(req.body?.singleUse);
  const hasMaxRedemptions = Object.prototype.hasOwnProperty.call(req.body || {}, 'maxRedemptions');
  const maxRedemptionsRaw = req.body?.maxRedemptions;
  let maxRedemptions =
    !hasMaxRedemptions
      ? existing.maxRedemptions ?? null
      : maxRedemptionsRaw === '' || maxRedemptionsRaw == null
      ? null
      : Number(maxRedemptionsRaw);
  if (singleUse && maxRedemptions == null) {
    maxRedemptions = 1;
  }
  const perUserLimitRaw = req.body?.perUserLimit ?? req.body?.sessionLimit;
  let perUserLimit =
    perUserLimitRaw === '' || perUserLimitRaw == null
      ? Number(existing.perUserLimit || 1)
      : Number(perUserLimitRaw);
  const isInfluencerUpdate = couponType === 'influencer' || influencerId > 0;
  if (
    !isInfluencerUpdate &&
    (couponType === 'private' || (portal === 'merch' && couponType === 'public' && Boolean(trackingSlug))) &&
    Number.isFinite(maxRedemptions) &&
    maxRedemptions > 0
  ) {
    perUserLimit = Math.max(perUserLimit, maxRedemptions);
  }
  const validFrom = String(req.body?.validFrom || existing.validFrom || '').trim();
  const hasValidTill =
    Object.prototype.hasOwnProperty.call(req.body || {}, 'validTill') ||
    Object.prototype.hasOwnProperty.call(req.body || {}, 'expiresAt');
  const validTill = hasValidTill
    ? String(req.body?.validTill ?? req.body?.expiresAt ?? '').trim()
    : String(existing.validTill || existing.expiresAt || '').trim();
  const active = req.body?.active == null ? Number(existing.active || existing.isActive || 1) : Number(req.body?.active) === 1 ? 1 : 0;
  const hasShowAtCheckout = Object.prototype.hasOwnProperty.call(req.body || {}, 'showAtCheckout');
  const rawShowAtCheckout = req.body?.showAtCheckout;
  const showAtCheckout = couponType !== 'public' || isInfluencerUpdate
    ? 0
    : !hasShowAtCheckout
      ? (existing.showAtCheckout === false ? 0 : 1)
      : (rawShowAtCheckout === true || rawShowAtCheckout === 1 || ['1', 'true', 'yes', 'on'].includes(String(rawShowAtCheckout).trim().toLowerCase()) ? 1 : 0);

  if (!code) {
    code = generateUniqueCouponCode();
  }
  if (!Number.isFinite(discountValue) || discountValue <= 0) {
    return res.status(400).json({ message: 'discountValue must be greater than 0.' });
  }
  if (discountType === 'percentage' && discountValue > 100) {
    return res.status(400).json({ message: 'Percentage discount cannot exceed 100%.' });
  }
  if (discountType === 'flat' && discountValue > 10000000) {
    return res.status(400).json({ message: 'discountValue is too large.' });
  }
  if (couponType === 'private' && !recipientEmail) {
    return res.status(400).json({ message: 'recipientEmail is required for private coupons.' });
  }
  if (maxRedemptions != null && (!Number.isInteger(maxRedemptions) || maxRedemptions <= 0)) {
    return res.status(400).json({ message: 'maxRedemptions must be a positive integer.' });
  }
  if (!Number.isInteger(perUserLimit) || perUserLimit <= 0) {
    return res.status(400).json({ message: 'perUserLimit must be a positive integer.' });
  }
  if (validFrom && Number.isNaN(new Date(validFrom).getTime())) {
    return res.status(400).json({ message: 'validFrom must be a valid date.' });
  }
  if (validTill) {
    const parsedExpiry = new Date(validTill);
    const incomingExpiryStr = normalizeDateOnlyString(validTill);
    if (!incomingExpiryStr || Number.isNaN(parsedExpiry.getTime())) {
      return res.status(400).json({ message: 'validTill must be a valid date.' });
    }
    const todayDateStr = getAppTodayDateString();
    const existingExpiryStr = normalizeDateOnlyString(existing.validTill || existing.expiresAt);
    const isExpiryChanged = hasValidTill && incomingExpiryStr !== existingExpiryStr;

    if (isExpiryChanged && incomingExpiryStr < todayDateStr) {
      return res.status(400).json({ message: 'validTill cannot be in the past.' });
    }
  }
  if (validFrom && validTill && new Date(validFrom).getTime() >= new Date(validTill).getTime()) {
    return res.status(400).json({ message: 'validTill must be after validFrom.' });
  }
  if (portal === 'merch' && couponCategory === 'influencer') {
    if (!Number.isInteger(influencerId) || influencerId <= 0) {
      return res.status(400).json({ message: 'An assigned influencer is required for influencer coupons.' });
    }
    const influencer = db.prepare('SELECT id FROM merch_influencers WHERE id = ?').get(influencerId);
    if (!influencer) {
      return res.status(400).json({ message: 'Influencer not found.' });
    }
  } else if (portal === 'merch' && Number.isInteger(influencerId) && influencerId > 0) {
    const influencer = db.prepare('SELECT id FROM merch_influencers WHERE id = ?').get(influencerId);
    if (!influencer) {
      return res.status(400).json({ message: 'Influencer not found.' });
    }
  }

  try {
    db.prepare(
      `UPDATE coupons SET
        code = ?,
        description = ?,
        discount_type = ?,
        discount_value = ?,
        commission_type = ?,
        commission_rate = ?,
        commission_per_order_paise = ?,
        commission_by_product_json = ?,
        scope_rules_json = ?,
        applies_to = ?,
        max_redemptions = ?,
        coupon_type = ?,
        assigned_user_email = ?,
        is_active = ?,
        valid_from = ?,
        valid_till = ?,
        recipient_email = ?,
        recipient_name = ?,
        festival_name = ?,
        expires_at = ?,
        active = ?,
        portal = ?,
        influencer_id = ?,
        per_user_limit = ?,
        tracking_slug = ?,
        show_at_checkout = ?
       WHERE id = ?`
    ).run(
      code,
      description,
      discountType || 'flat',
      discountValue,
      commissionType || 'flat',
      commissionRate || 0,
      commissionPerOrderPaise,
      commissionByProductJson,
      scopeRulesJson,
      appliesTo,
      maxRedemptions,
      couponType,
      recipientEmail || null,
      active,
      validFrom || null,
      validTill || null,
      recipientEmail || null,
      recipientName || null,
      festivalName || null,
      validTill || null,
      active,
      portal,
      portal === 'merch' && Number.isInteger(influencerId) && influencerId > 0 ? influencerId : null,
      perUserLimit,
      trackingSlug || null,
      showAtCheckout,
      couponId
    );
  } catch (error) {
    if (String(error?.message || '').includes('UNIQUE')) {
      return res.status(409).json({ message: 'Coupon code already exists.' });
    }
    console.error('Failed to update coupon:', error);
    return res.status(500).json({ message: 'Unable to update coupon.' });
  }

  return res.json({
    message: 'Coupon updated.',
    coupon: getCouponById(couponId),
  });
});

app.post('/api/admin/coupons/:id/tracking-link', requireAuth, requireAdmin, (req, res) => {
  const couponId = Number(req.params.id);
  if (!Number.isInteger(couponId)) {
    return res.status(400).json({ message: 'Invalid coupon id.' });
  }
  const existing = getCouponById(couponId);
  if (!existing) {
    return res.status(404).json({ message: 'Coupon not found.' });
  }
  if (existing.portal !== 'merch' || !['public', 'seasonal', 'festival', 'first_purchase', 'private', 'friends_family', 'influencer'].includes(existing.couponType)) {
    return res.status(400).json({ message: 'Tracking link generation is supported only for Merch coupons.' });
  }
  const linkedCampaign = hasTable('merch_campaigns')
    ? db.prepare('SELECT id, slug FROM merch_campaigns WHERE coupon_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1').get(couponId)
    : null;
  const requestedSlug = String(req.body?.trackingSlug || '').trim();
  const nextSlug = existing.trackingSlug && !requestedSlug
    ? existing.trackingSlug
    : (!requestedSlug && linkedCampaign?.slug)
      ? linkedCampaign.slug
      : generateUniqueTrackingSlug(requestedSlug || existing.code, existing.id);
  if (nextSlug !== existing.trackingSlug) {
    db.prepare('UPDATE coupons SET tracking_slug = ? WHERE id = ?').run(nextSlug, couponId);
  }
  const isInfluencerTarget = existing.couponType === 'influencer' || Number(existing.influencerId || 0) > 0;
  if (!isInfluencerTarget && existing.couponType !== 'private' && existing.couponType !== 'friends_family' && Number.isFinite(existing.maxRedemptions) && existing.maxRedemptions > 0) {
    db.prepare('UPDATE coupons SET per_user_limit = MAX(COALESCE(per_user_limit, 1), ?) WHERE id = ?').run(existing.maxRedemptions, couponId);
  }
  const updated = getCouponById(couponId);
  return res.json({
    message: existing.trackingSlug ? 'Tracking link ready.' : 'Tracking link generated.',
    trackingSlug: nextSlug,
    trackingUrl: `/c/${nextSlug}`,
    coupon: updated,
  });
});

app.post('/api/admin/coupons/:id/send-tracking-email', requireAuth, requireAdmin, async (req, res) => {
  const requestId = String(req.headers['x-request-id'] || '').trim() || crypto.randomUUID();
  const couponId = Number(req.params.id);
  if (!Number.isInteger(couponId)) {
    return res.status(400).json({ message: 'Invalid coupon id.' });
  }

  const coupon = getCouponById(couponId);
  if (!coupon) {
    return res.status(404).json({ message: 'Coupon not found.' });
  }
  if (coupon.portal !== 'merch' || !['public', 'seasonal', 'festival', 'first_purchase', 'private', 'friends_family', 'influencer'].includes(coupon.couponType)) {
    return res.status(400).json({ message: 'Tracking link emails are supported only for Merch coupons.' });
  }

  const linkedCampaign = hasTable('merch_campaigns')
    ? db.prepare('SELECT id, slug FROM merch_campaigns WHERE coupon_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1').get(couponId)
    : null;
  const trackingSlug = coupon.trackingSlug || linkedCampaign?.slug || (coupon.couponType === 'friends_family' ? coupon.code : '');
  if (!trackingSlug) {
    return res.status(400).json({ message: 'Generate a tracking link first before sending.' });
  }

  const toEmail = String(req.body?.recipientEmail || req.body?.toEmail || coupon.assignedUserEmail || coupon.recipientEmail || coupon.influencerEmail || coupon.influencer?.email || '').trim().toLowerCase();
  if (!toEmail || !isValidEmail(toEmail)) {
    return res.status(400).json({ message: 'Valid recipient email is required.' });
  }

  const recipientName = String(req.body?.recipientName || coupon.recipientName || coupon.influencerName || coupon.influencer?.name || '').trim();
  const customNote = String(req.body?.note || '').trim();
  const proto = String(req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http')).split(',')[0].trim() || 'https';
  const host = req.get('host');
  const requestedOrigin = String(req.body?.origin || '').trim().replace(/\/+$/, '');
  const safeOrigin = /^https?:\/\/[a-z0-9.:-]+$/i.test(requestedOrigin)
    ? requestedOrigin
    : (host ? `${proto}://${host}` : (normalizeOriginValue(process.env.PUBLIC_APP_URL || '') || 'https://www.h2houseofhealth.com'));
  const trackingUrl = `${safeOrigin}/c/${encodeURIComponent(trackingSlug)}`;

  const discountLabel = String(coupon.discountType || '').toLowerCase() === 'percentage'
    ? `${Number(coupon.discountValue || 0)}% off`
    : `Rs. ${Number(coupon.discountValue || 0).toLocaleString('en-IN')} off`;
  const expiryLabel = (coupon.validTill || coupon.expiresAt) ? formatDateAsDayMonthYear(coupon.validTill || coupon.expiresAt) : 'No expiry date';
  const isFF = coupon.couponType === 'friends_family';
  const greeting = recipientName ? `Hi ${recipientName},` : 'Hi,';
  const subject = isFF
    ? `Your Exclusive Friends & Family Discount (${discountLabel}) – H2 House of Health`
    : `Your Exclusive Discount Link (${discountLabel}) – H2 House of Health`;

  const text =
    `${greeting}\n\n` +
    (customNote ? `${customNote}\n\n` : '') +
    `Here is your exclusive discount link for H2 House of Health Merch:\n` +
    `${trackingUrl}\n\n` +
    `Coupon Code: ${coupon.code}\n` +
    `Discount: ${discountLabel}\n` +
    `Valid Till: ${expiryLabel}\n\n` +
    `Click the link above to automatically apply the discount to your cart.\n\n` +
    `If you did not expect this email, please ignore it.`;

  const html = `
    <p>${escapeHtml(greeting)}</p>
    ${customNote ? `<p>${escapeHtml(customNote)}</p>` : ''}
    <p>Here is your exclusive discount link for H2 House of Health Merch:</p>
    <p><a href="${escapeHtml(trackingUrl)}" style="display:inline-block;padding:10px 18px;background:#c8652d;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">Claim ${escapeHtml(discountLabel)}</a></p>
    <p style="font-size:13px;color:#555;">Or copy this link: <a href="${escapeHtml(trackingUrl)}">${escapeHtml(trackingUrl)}</a></p>
    <p><strong>Coupon Code:</strong> ${escapeHtml(coupon.code)}<br>
    <strong>Discount:</strong> ${escapeHtml(discountLabel)}<br>
    <strong>Valid Till:</strong> ${escapeHtml(expiryLabel)}</p>
    <p>If you did not expect this email, please ignore it.</p>
  `;

  try {
    const emailResult = await sendConfiguredEmail({
      to: toEmail,
      from: MAIL_FROM,
      subject,
      text,
      html,
      traceId: requestId,
    });
    console.log('[COUPON][TRACKING_EMAIL] sent', {
      requestId,
      couponId,
      code: coupon.code,
      to: toEmail,
      delivery: emailResult.delivery || '',
      messageId: emailResult.messageId || '',
    });
    return res.json({
      message: `Tracking link emailed to ${toEmail}.`,
      delivery: emailResult.delivery || 'ses',
      messageId: emailResult.messageId || '',
      trackingUrl,
      requestId,
    });
  } catch (error) {
    console.error('[COUPON][TRACKING_EMAIL] send failed', {
      requestId,
      couponId,
      code: coupon.code,
      to: toEmail,
      error: error?.message || String(error),
    });
    return res.status(500).json({ message: error?.message || 'Unable to send tracking link email.' });
  }
});

app.delete('/api/admin/coupons/:id', requireAuth, requireAdmin, (req, res) => {
  const couponId = Number(req.params.id);
  if (!Number.isInteger(couponId)) {
    return res.status(400).json({ message: 'Invalid coupon id.' });
  }

  db.prepare('DELETE FROM coupons WHERE id = ?').run(couponId);
  res.json({ message: 'Coupon removed.' });
});

app.post('/api/admin/coupons/:id/resend', requireAuth, requireAdmin, async (req, res) => {
  const requestId = String(req.headers['x-request-id'] || '').trim() || crypto.randomUUID();
  const couponId = Number(req.params.id);
  if (!Number.isInteger(couponId)) {
    return res.status(400).json({ message: 'Invalid coupon id.' });
  }

  const coupon = getCouponById(couponId);
  if (!coupon) {
    return res.status(404).json({ message: 'Coupon not found.' });
  }
  if (coupon.couponType !== 'private') {
    return res.status(400).json({ message: 'Only private coupons can be emailed.' });
  }

  const recipientEmail = String(req.body?.recipientEmail || coupon.assignedUserEmail || coupon.recipientEmail || '').trim().toLowerCase();
  if (!recipientEmail || !isValidEmail(recipientEmail)) {
    return res.status(400).json({ message: 'Valid recipientEmail is required.' });
  }

  const recipient = getUserByEmail(recipientEmail);
  const recipientName = recipient?.name || coupon.recipientName || '';
  const emailResult = await sendCouponEmail({
    toEmail: recipientEmail,
    recipientName,
    code: coupon.code,
    discountValue: coupon.discountValue,
    appliesTo: coupon.appliesTo,
    expiresAt: coupon.expiresAt,
    traceId: requestId,
  });

  console.log('[COUPON][RESEND] send completed', {
    requestId,
    couponId,
    code: coupon.code,
    ok: Boolean(emailResult.ok),
    delivery: emailResult.delivery || '',
    messageId: emailResult.messageId || '',
  });

  if (!emailResult.ok) {
    const message = emailResult.message || 'Unable to send email.';
    db.prepare(
      `UPDATE coupons
       SET recipient_email = ?, assigned_user_email = ?, recipient_name = ?, email_status = ?, email_error = ?, emailed_at = NULL
       WHERE id = ?`
    ).run(recipientEmail, recipientEmail, recipientName || null, 'failed', message, couponId);
    return res.status(500).json({ message });
  }

  db.prepare(
    `UPDATE coupons
     SET recipient_email = ?, assigned_user_email = ?, recipient_name = ?, email_status = ?, email_error = '', emailed_at = datetime('now')
     WHERE id = ?`
  ).run(recipientEmail, recipientEmail, recipientName || null, 'sent', couponId);

  res.json({ message: 'Coupon emailed.', emailStatus: 'sent', requestId, messageId: emailResult.messageId || '' });
});

app.patch('/api/admin/doctors/:id/approval', requireAuth, requireAdmin, (req, res) => {
  const doctorId = Number(req.params.id);
  const approvalStatus = String(req.body?.approvalStatus || '').trim().toLowerCase();

  if (!Number.isInteger(doctorId)) {
    return res.status(400).json({ message: 'invalid doctor id' });
  }
  if (!['pending', 'approved', 'rejected'].includes(approvalStatus)) {
    return res.status(400).json({ message: 'approvalStatus must be pending/approved/rejected' });
  }

  const existing = db.prepare('SELECT id FROM doctors WHERE id = ?').get(doctorId);
  if (!existing) {
    return res.status(404).json({ message: 'doctor not found' });
  }

  db.prepare('UPDATE doctors SET approval_status = ? WHERE id = ?').run(approvalStatus, doctorId);
  const doctor = db
    .prepare(
      `SELECT id, user_id AS userId, name, specialty, bio, experience_years AS experienceYears,
              consultation_fee AS consultationFee, available_days AS availableDays,
              approval_status AS approvalStatus, created_at AS createdAt
       FROM doctors
       WHERE id = ?`
    )
    .get(doctorId);

  res.json({ doctor });
});

app.post('/api/admin/doctors', requireAuth, requireAdmin, (req, res) => {
  const payload = validateDoctorPayload(req.body);
  if (payload.error) return res.status(400).json({ message: payload.error });

  const result = db
    .prepare(
      `INSERT INTO doctors (
        name, specialty, bio, experience_years, consultation_fee, available_days, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`
    )
    .run(
      payload.data.name,
      payload.data.specialty,
      payload.data.bio,
      payload.data.experienceYears,
      payload.data.consultationFee,
      payload.data.availableDays
    );

  const doctor = db
    .prepare(
      `SELECT id, name, specialty, bio, experience_years AS experienceYears,
              consultation_fee AS consultationFee, available_days AS availableDays, created_at AS createdAt
       FROM doctors WHERE id = ?`
    )
    .get(result.lastInsertRowid);

  res.status(201).json({ doctor });
});

app.put('/api/admin/doctors/:id', requireAuth, requireAdmin, (req, res) => {
  const doctorId = Number(req.params.id);
  if (!Number.isInteger(doctorId)) {
    return res.status(400).json({ message: 'invalid doctor id' });
  }

  const existing = db.prepare('SELECT id FROM doctors WHERE id = ?').get(doctorId);
  if (!existing) {
    return res.status(404).json({ message: 'doctor not found' });
  }

  const payload = validateDoctorPayload(req.body);
  if (payload.error) return res.status(400).json({ message: payload.error });

  db.prepare(
    `UPDATE doctors
     SET name = ?, specialty = ?, bio = ?, experience_years = ?, consultation_fee = ?, available_days = ?
     WHERE id = ?`
  ).run(
    payload.data.name,
    payload.data.specialty,
    payload.data.bio,
    payload.data.experienceYears,
    payload.data.consultationFee,
    payload.data.availableDays,
    doctorId
  );

  const doctor = db
    .prepare(
      `SELECT id, name, specialty, bio, experience_years AS experienceYears,
              consultation_fee AS consultationFee, available_days AS availableDays, created_at AS createdAt
       FROM doctors WHERE id = ?`
    )
    .get(doctorId);

  res.json({ doctor });
});

app.delete('/api/admin/doctors/:id', requireAuth, requireAdmin, (req, res) => {
  const doctorId = Number(req.params.id);
  if (!Number.isInteger(doctorId)) {
    return res.status(400).json({ message: 'invalid doctor id' });
  }

  const existing = db.prepare('SELECT id FROM doctors WHERE id = ?').get(doctorId);
  if (!existing) {
    return res.status(404).json({ message: 'doctor not found' });
  }

  const activeBooking = db
    .prepare(
      `SELECT id
       FROM bookings
       WHERE doctor_id = ?
         AND status IN ('pending', 'booked', 'confirmed')
       LIMIT 1`
    )
    .get(doctorId);

  if (activeBooking) {
    return res.status(409).json({ message: 'cannot delete doctor with active bookings' });
  }

  db.prepare('DELETE FROM doctors WHERE id = ?').run(doctorId);
  res.status(204).send();
});

app.get('/api/bookings', requireAuth, (req, res) => {
  if (req.user.role !== 'admin') {
    syncMembershipCoveredHydrogenBookings(req.user.id, req.user);
  }

  const baseQuery = `
    SELECT b.id,
           b.user_id AS userId,
           b.booking_group_id AS bookingGroupId,
           u.name AS clientName,
           u.email AS clientEmail,
           u.mobile AS clientMobile,
           u.age AS clientAge,
           u.gender AS clientGender,
           b.service_name AS serviceName,
           b.booking_date AS bookingDate,
           b.booking_time AS bookingTime,
           b.status,
           b.payment_status AS paymentStatus,
           b.payment_reference AS paymentReference,
           b.paid_amount_paise AS paidAmountPaise,
           b.is_topup_session AS isTopUpSession,
           b.payment_method AS paymentMethod,
           b.paid_at AS paidAt,
           b.payment_link_recipient_email AS paymentLinkRecipientEmail,
           b.payment_link_emailed_at AS paymentLinkEmailedAt,
           b.payment_link_email_status AS paymentLinkEmailStatus,
           b.payment_link_email_error AS paymentLinkEmailError,
           b.payment_link_delivery_status AS paymentLinkDeliveryStatus,
           b.payment_link_delivery_detail AS paymentLinkDeliveryDetail,
           b.payment_link_email_event AS paymentLinkEmailEvent,
           b.payment_link_email_event_at AS paymentLinkEmailEventAt,
           b.reschedule_count AS rescheduleCount,
           b.notes,
           b.created_at AS createdAt
    FROM bookings b
    JOIN users u ON u.id = b.user_id
  `;

  const rows = req.user.role === 'admin'
    ? db.prepare(`${baseQuery} ORDER BY b.booking_date, b.booking_time`).all()
    : db
        .prepare(`${baseQuery} WHERE b.user_id = ? ORDER BY b.booking_date DESC, b.booking_time DESC, b.id DESC`)
        .all(req.user.id);

  const mapped = rows.map(applyHoldMeta);
  if (req.user.role !== 'admin') {
    for (const booking of mapped) {
      if (!booking) continue;
      const paymentStatus = String(booking.paymentStatus || '').trim().toLowerCase();
      if (paymentStatus === 'paid') continue;
      const service = getServiceByName(booking.serviceName);
      if (!service) continue;
      const category = String(service.category || '').toUpperCase();
      if (category === 'EXPERIENCE SESSION') continue;
      const effectivePriceInr = Number(getEffectiveServicePriceInr(service, req.user) || 0);
      if (effectivePriceInr <= 0) {
        booking.paymentStatus = 'paid';
      }
    }
  }

  res.json({ bookings: mapped });
});

function mapBookingNote(row) {
  if (!row) return null;
  return {
    id: row.id,
    bookingId: row.bookingId,
    noteText: row.noteText || '',
    createdBy: row.createdBy ?? null,
    createdByName: row.createdByName || '',
    createdAt: row.createdAt,
    updatedAt: row.updatedAt || null,
  };
}

function getAdminBookingNote(noteId) {
  return db
    .prepare(
      `SELECT n.id,
              n.booking_id AS bookingId,
              n.note_text AS noteText,
              n.created_by AS createdBy,
              u.name AS createdByName,
              n.created_at AS createdAt,
              n.updated_at AS updatedAt
       FROM booking_notes n
       LEFT JOIN users u ON u.id = n.created_by
       WHERE n.id = ?`
    )
    .get(noteId);
}

app.get('/api/bookings/:id/notes', requireAuth, requireAdmin, (req, res) => {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId) || bookingId <= 0) {
    return res.status(400).json({ message: 'invalid booking id' });
  }

  const booking = db.prepare('SELECT id FROM bookings WHERE id = ?').get(bookingId);
  if (!booking) {
    return res.status(404).json({ message: 'booking not found' });
  }

  const rows = db
    .prepare(
      `SELECT n.id,
              n.booking_id AS bookingId,
              n.note_text AS noteText,
              n.created_by AS createdBy,
              u.name AS createdByName,
              n.created_at AS createdAt,
              n.updated_at AS updatedAt
       FROM booking_notes n
       LEFT JOIN users u ON u.id = n.created_by
       WHERE n.booking_id = ?
       ORDER BY n.created_at DESC, n.id DESC`
    )
    .all(bookingId);

  res.json({ notes: rows.map(mapBookingNote) });
});

app.post('/api/notes', requireAuth, requireAdmin, (req, res) => {
  const bookingId = Number(req.body?.bookingId);
  const noteText = String(req.body?.noteText || '').trim();

  if (!Number.isInteger(bookingId) || bookingId <= 0) {
    return res.status(400).json({ message: 'invalid booking id' });
  }
  if (!noteText) {
    return res.status(400).json({ message: 'note text is required' });
  }

  const booking = db.prepare('SELECT id FROM bookings WHERE id = ?').get(bookingId);
  if (!booking) {
    return res.status(404).json({ message: 'booking not found' });
  }

  const result = db
    .prepare(
      `INSERT INTO booking_notes (booking_id, note_text, created_by, created_at)
       VALUES (?, ?, ?, datetime('now'))`
    )
    .run(bookingId, noteText, req.user.id);

  const note = mapBookingNote(getAdminBookingNote(result.lastInsertRowid));
  return res.status(201).json({ note });
});

app.put('/api/notes/:id', requireAuth, requireAdmin, (req, res) => {
  const noteId = Number(req.params.id);
  const noteText = String(req.body?.noteText || '').trim();

  if (!Number.isInteger(noteId) || noteId <= 0) {
    return res.status(400).json({ message: 'invalid note id' });
  }
  if (!noteText) {
    return res.status(400).json({ message: 'note text is required' });
  }

  const existing = getAdminBookingNote(noteId);
  if (!existing) {
    return res.status(404).json({ message: 'note not found' });
  }

  db.prepare("UPDATE booking_notes SET note_text = ?, updated_at = datetime('now') WHERE id = ?").run(noteText, noteId);
  const note = mapBookingNote(getAdminBookingNote(noteId));
  return res.json({ note });
});

app.delete('/api/notes/:id', requireAuth, requireAdmin, (req, res) => {
  const noteId = Number(req.params.id);
  if (!Number.isInteger(noteId) || noteId <= 0) {
    return res.status(400).json({ message: 'invalid note id' });
  }

  const existing = getAdminBookingNote(noteId);
  if (!existing) {
    return res.status(404).json({ message: 'note not found' });
  }

  db.prepare('DELETE FROM booking_notes WHERE id = ?').run(noteId);
  return res.status(204).send();
});

app.get('/api/doctor/bookings', requireAuth, requireDoctor, (req, res) => {
  return res.status(410).json({ message: 'Doctor bookings are currently disabled.' });
});

app.post('/api/bookings', requireAuth, (req, res) => {
  const requestRole = String(req.user?.role || '').trim().toLowerCase();
  if (requestRole === 'admin') {
    const resolvedCustomer = resolveAdminCustomerContext({
      userId: req.body?.userId,
      customerName: req.body?.customerName,
      customerEmail: req.body?.customerEmail,
      customerPhone: req.body?.customerPhone,
      createIfMissing: true,
    });
    if (resolvedCustomer.error) {
      return res.status(400).json({ message: resolvedCustomer.error });
    }
    return createSingleBookingResponse(req, res, {
      targetUser: resolvedCustomer.user,
      defaultNotes: 'Booked by admin',
      includeAdminMeta: true,
    });
  }

  return createSingleBookingResponse(req, res, {
    targetUser: req.user,
    defaultNotes: '',
    includeAdminMeta: false,
  });
});

app.post('/api/admin/bookings', requireAuth, requireAdmin, (req, res) => {
  const resolvedCustomer = resolveAdminCustomerContext({
    userId: req.body?.userId,
    customerName: req.body?.customerName,
    customerEmail: req.body?.customerEmail,
    customerPhone: req.body?.customerPhone,
    createIfMissing: true,
  });
  if (resolvedCustomer.error) {
    return res.status(400).json({ message: resolvedCustomer.error });
  }
  return createSingleBookingResponse(req, res, {
    targetUser: resolvedCustomer.user,
    defaultNotes: 'Booked by admin',
    includeAdminMeta: true,
  });
});

app.post('/api/hydrogen/create-order', requireAuth, async (req, res) => {
  if (req.user.role !== 'user') {
    return res.status(403).json({ message: 'only users can create hydrogen bookings' });
  }
  if (!razorpay) {
    return res.status(503).json({ message: RAZORPAY_UNAVAILABLE_MESSAGE });
  }

  const serviceName = String(req.body?.serviceName || '').trim();
  const service = getServiceByName(serviceName);
  if (!service || String(service.category || '').toUpperCase() !== 'HYDROGEN SESSION') {
    return res.status(400).json({ message: 'Invalid hydrogen package selected.' });
  }

  const packageSessions = getHydrogenSessionCountFromServiceName(service.name);
  const extraSessions = Number(req.body?.extraSessions ?? 0);
  if (!Number.isInteger(extraSessions) || extraSessions < 0) {
    return res.status(400).json({ message: 'extraSessions must be a non-negative integer' });
  }

  const totalSessions = packageSessions + extraSessions;
  const slots = Array.isArray(req.body?.slots) ? req.body.slots : [];
  if (slots.length !== totalSessions) {
    return res.status(400).json({ message: `Please select exactly ${totalSessions} slots.` });
  }
  const duplicateSlot = findDuplicateHydrogenSlot(slots);
  if (duplicateSlot) {
    return res.status(409).json({
      message: `Duplicate/conflicting session slot selected for ${duplicateSlot.bookingDate} ${duplicateSlot.bookingTime}.`,
    });
  }

  const normalizedSlots = [];
  for (const slot of slots) {
    const bookingDate = String(slot?.bookingDate || '').trim();
    const bookingTimeRaw = String(slot?.bookingTime || '').trim();
    const bookingTime = normalizeSlotStartTime(bookingTimeRaw);
    const selectedDate = new Date(`${bookingDate}T00:00:00`);
    if (Number.isNaN(selectedDate.getTime())) {
      return res.status(400).json({ message: `Invalid bookingDate: ${bookingDate}` });
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (selectedDate < today) {
      return res.status(400).json({ message: 'bookingDate cannot be in the past' });
    }
    if (!bookingTime) {
      return res.status(400).json({ message: `Invalid bookingTime: ${bookingTimeRaw}` });
    }
    if (isBookingSlotInPast(bookingDate, bookingTime)) {
      return res.status(400).json({ message: `bookingTime cannot be in the past for ${bookingDate}` });
    }
    normalizedSlots.push({ bookingDate, bookingTime });
  }

  const singleSessionService =
    SERVICE_CATALOG.find(
      (item) =>
        String(item.category || '').toUpperCase() === 'HYDROGEN SESSION' &&
        getHydrogenSessionCountFromServiceName(item.name) === 1
    ) || service;
  const addOnServiceName = String(req.body?.addOnServiceName || '').trim();
  const addOnSessionIndexRaw = req.body?.addOnSessionIndex;
  let addOnService = null;
  let addOnSessionIndex = null;
  let resolvedAddOnSlot = null;
  if (addOnServiceName) {
    addOnService = getServiceByName(addOnServiceName);
    if (!addOnService || !isAddOnService(addOnService)) {
      return res.status(400).json({ message: 'Invalid add-on selected. Choose one IV Therapy or IV Shot.' });
    }
    addOnSessionIndex = Number(addOnSessionIndexRaw);
    if (!Number.isInteger(addOnSessionIndex) || addOnSessionIndex < 0 || addOnSessionIndex >= totalSessions) {
      return res.status(400).json({ message: 'addOnSessionIndex must point to a valid session.' });
    }
    const addOnSlotResolution = resolveHydrogenPackAddOnSlot(
      req.body,
      normalizedSlots,
      addOnSessionIndex,
      addOnService,
      typeof targetUser !== 'undefined' ? targetUser : req.user
    );
    if (addOnSlotResolution.error) {
      return res.status(400).json({ message: addOnSlotResolution.error });
    }
    resolvedAddOnSlot = addOnSlotResolution.slot;
  }
  const addOnPriceInr = addOnService ? getEffectiveServicePriceInr(addOnService, req.user) : 0;
  const forceChargeable = Boolean(req.body?.forceChargeable || req.body?.chargeAllSessions);
  const pricing = buildHydrogenPackPricingSummary({
    user: req.user,
    userId: req.user.id,
    baseService: service,
    packageSessions,
    extraSessions,
    addOnAmountInr: addOnPriceInr,
    forceChargeable,
  });
  const pricingSummary = finalizeSummaryWithGst(pricing.summary || { totalAmountInr: pricing.totalAmountInr || 0 });
  const totalAmountInr = Number(pricingSummary.totalAmountInr || 0);
  const duplicateHydrogenTimeSlot = findHydrogenDuplicateTimeSlotConflict(req.user.id, normalizedSlots);
  if (duplicateHydrogenTimeSlot) {
    return res.status(409).json({
      message: `You already have a Hydrogen Session booked on ${duplicateHydrogenTimeSlot.bookingDate} at ${duplicateHydrogenTimeSlot.bookingTime}. Please choose a different time slot.`,
    });
  }
  const hydrogenDailyLimitConflict = validateHydrogenDailySessionLimit(req.user.id, normalizedSlots);
  if (hydrogenDailyLimitConflict) {
    return res.status(409).json({
      message: `Only ${hydrogenDailyLimitConflict.maxAllowed} hydrogen sessions can be booked in one day.`,
    });
  }
  if (addOnService) {
    const addOnSlot = resolvedAddOnSlot || normalizedSlots[addOnSessionIndex];
    const cooldownConflict = findIvCooldownConflict(req.user.id, addOnService.name, addOnSlot?.bookingDate);
    if (cooldownConflict) {
      return res.status(409).json({
        message: getIvCooldownResponseMessage(cooldownConflict),
      });
    }
  }
  if (totalAmountInr <= 0) {
    return res.status(409).json({ message: 'No payment is required for this booking.' });
  }
  const amountInPaise = Math.round(totalAmountInr * 100);

  try {
    const order = await razorpay.orders.create({
      amount: amountInPaise,
      currency: 'INR',
      receipt: buildRazorpayReceipt('hydrogen', req.user.id),
      notes: {
        userId: String(req.user.id),
        serviceName: service.name,
        sessions: String(totalSessions),
      },
    });

    const insertBooking = db.prepare(
      `INSERT INTO bookings (
        user_id, doctor_id, client_name, client_email, client_phone,
        service_name, booking_date, booking_time, assigned_staff, status, payment_status, payment_order_id, booking_group_id, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'payment_pending', ?, ?, ?, ?)`
    );
    const countActiveForSlot = db.prepare(
      `SELECT
          SUM(CASE WHEN ${activeBookingSql()} THEN 1 ELSE 0 END) AS activeTotal,
          SUM(CASE WHEN ${holdBookingSql()} THEN 1 ELSE 0 END) AS holdTotal
       FROM bookings
       WHERE service_name = ?
         AND booking_date = ?
         AND booking_time = ?
         AND status IN ('pending', 'booked', 'confirmed')`
    );
    const maxPerSlot = getSlotCapacityForServiceName(service.name);
    const inRequestCounter = new Map();
    const bookingGroupId = createBookingGroupId('hydrogen');
    let addOnSummary = null;

    const createdIds = [];
    const txn = db.transaction((entries) => {
      entries.forEach((entry, index) => {
        const key = `${entry.bookingDate}|${entry.bookingTime}`;
        const alreadyInRequest = Number(inRequestCounter.get(key) || 0);
        const slotStats = countActiveForSlot.get(service.name, entry.bookingDate, entry.bookingTime) || {};
        const existing = Number(slotStats.activeTotal || 0);
        const holdCount = Number(slotStats.holdTotal || 0);
        if (existing + alreadyInRequest >= maxPerSlot) {
          throw new Error(holdCount > 0 ? buildHoldSlotMessage() : `Slot full for ${entry.bookingDate} ${entry.bookingTime}`);
        }
        inRequestCounter.set(key, alreadyInRequest + 1);

        const result = insertBooking.run(
          req.user.id,
          null,
          req.user.name,
          req.user.email,
          req.user.mobile || '-',
          service.name,
          entry.bookingDate,
          entry.bookingTime,
          'H2 House Of Health',
          order.id,
          bookingGroupId,
          `Hydrogen package ${packageSessions} + extra ${extraSessions}`,
          getCurrentSqliteTimestamp()
        );
        createdIds.push(Number(result.lastInsertRowid));
      });

      if (addOnService) {
        const addOnSlot = resolvedAddOnSlot || entries[addOnSessionIndex];
        if (!addOnSlot) {
          throw new Error('Invalid add-on session selection');
        }
        if (hasStandaloneIvBookingOnDate(req.user.id, addOnSlot.bookingDate, addOnSlot.bookingTime)) {
          throw new Error(
            'A separate IV Therapy/IV Shot is already booked at this time. Please choose a different slot time.'
          );
        }
        if (hasConflictingAddOnBooking(req.user.id, addOnSlot.bookingDate, addOnSlot.bookingTime)) {
          throw new Error(
            'Only 1 IV add-on (IV Therapy or IV Shot) can be booked in the same time slot. Additional add-ons are handled by admin after consultation.'
          );
        }
        const addOnStats = countActiveForSlot.get(addOnService.name, addOnSlot.bookingDate, addOnSlot.bookingTime) || {};
        const existingAddOn = Number(addOnStats.activeTotal || 0);
        const holdAddOn = Number(addOnStats.holdTotal || 0);
        const addOnCapacity = getSlotCapacityForServiceName(addOnService.name);
        if (existingAddOn >= addOnCapacity) {
          throw new Error(holdAddOn > 0 ? buildHoldSlotMessage() : `Add-on slot full for ${addOnSlot.bookingDate} ${addOnSlot.bookingTime}`);
        }

        const result = insertBooking.run(
          req.user.id,
          null,
          req.user.name,
          req.user.email,
          req.user.mobile || '-',
          addOnService.name,
          addOnSlot.bookingDate,
          addOnSlot.bookingTime,
          'H2 House Of Health',
          order.id,
          bookingGroupId,
          `IV add-on for ${service.name} (Session ${addOnSessionIndex + 1})`,
          getCurrentSqliteTimestamp()
        );
        createdIds.push(Number(result.lastInsertRowid));

        addOnSummary = {
          serviceName: addOnService.name,
          bookingDate: addOnSlot.bookingDate,
          bookingTime: addOnSlot.bookingTime,
          sessionNumber: addOnSessionIndex + 1,
          amountInr: Number(addOnPriceInr || 0),
        };
      }
    });

    txn(normalizedSlots);
    setPaymentAmountForBookingIds(createdIds, amountInPaise);

    return res.json({
      keyId: RAZORPAY_KEY_ID,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      totalSessions,
      amountInr: totalAmountInr,
      summary: {
        ...pricingSummary,
        addOn: addOnSummary,
      },
      user: {
        name: req.user.name,
        email: req.user.email,
      },
    });
  } catch (error) {
    return res.status(409).json({ message: error?.message || 'Unable to prepare hydrogen order' });
  }
});

app.post('/api/hydrogen/book-pack', requireAuth, (req, res) => {
  if (req.user.role !== 'user') {
    return res.status(403).json({ message: 'only users can create hydrogen bookings' });
  }

  const serviceName = String(req.body?.serviceName || '').trim();
  const service = getServiceByName(serviceName);
  if (!service || String(service.category || '').toUpperCase() !== 'HYDROGEN SESSION') {
    return res.status(400).json({ message: 'Invalid hydrogen package selected.' });
  }

  const packageSessions = getHydrogenSessionCountFromServiceName(service.name);
  const extraSessions = Number(req.body?.extraSessions ?? 0);
  if (!Number.isInteger(extraSessions) || extraSessions < 0) {
    return res.status(400).json({ message: 'extraSessions must be a non-negative integer' });
  }

  const totalSessions = packageSessions + extraSessions;
  const slots = Array.isArray(req.body?.slots) ? req.body.slots : [];
  if (slots.length !== totalSessions) {
    return res.status(400).json({ message: `Please select exactly ${totalSessions} slots.` });
  }
  const duplicateSlot = findDuplicateHydrogenSlot(slots);
  if (duplicateSlot) {
    return res.status(409).json({
      message: `Duplicate/conflicting session slot selected for ${duplicateSlot.bookingDate} ${duplicateSlot.bookingTime}.`,
    });
  }

  const normalizedSlots = [];
  for (const slot of slots) {
    const bookingDate = String(slot?.bookingDate || '').trim();
    const bookingTimeRaw = String(slot?.bookingTime || '').trim();
    const bookingTime = normalizeSlotStartTime(bookingTimeRaw);
    const selectedDate = new Date(`${bookingDate}T00:00:00`);
    if (Number.isNaN(selectedDate.getTime())) {
      return res.status(400).json({ message: `Invalid bookingDate: ${bookingDate}` });
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (selectedDate < today) {
      return res.status(400).json({ message: 'bookingDate cannot be in the past' });
    }
    if (!bookingTime) {
      return res.status(400).json({ message: `Invalid bookingTime: ${bookingTimeRaw}` });
    }
    if (isBookingSlotInPast(bookingDate, bookingTime)) {
      return res.status(400).json({ message: `bookingTime cannot be in the past for ${bookingDate}` });
    }
    normalizedSlots.push({ bookingDate, bookingTime });
  }

  const addOnServiceName = String(req.body?.addOnServiceName || '').trim();
  const addOnSessionIndexRaw = req.body?.addOnSessionIndex;
  let addOnService = null;
  let addOnSessionIndex = null;
  let resolvedAddOnSlot = null;
  if (addOnServiceName) {
    addOnService = getServiceByName(addOnServiceName);
    if (!addOnService || !isAddOnService(addOnService)) {
      return res.status(400).json({ message: 'Invalid add-on selected. Choose one IV Therapy or IV Shot.' });
    }
    addOnSessionIndex = Number(addOnSessionIndexRaw);
    if (!Number.isInteger(addOnSessionIndex) || addOnSessionIndex < 0 || addOnSessionIndex >= totalSessions) {
      return res.status(400).json({ message: 'addOnSessionIndex must point to a valid session.' });
    }
    const addOnSlotResolution = resolveHydrogenPackAddOnSlot(
      req.body,
      normalizedSlots,
      addOnSessionIndex,
      addOnService,
      typeof targetUser !== 'undefined' ? targetUser : req.user
    );
    if (addOnSlotResolution.error) {
      return res.status(400).json({ message: addOnSlotResolution.error });
    }
    resolvedAddOnSlot = addOnSlotResolution.slot;
  }
  const addOnPriceInr = addOnService ? getEffectiveServicePriceInr(addOnService, req.user) : 0;
  const forceChargeable = Boolean(req.body?.forceChargeable || req.body?.chargeAllSessions);
  const pricing = buildHydrogenPackPricingSummary({
    user: req.user,
    userId: req.user.id,
    baseService: service,
    packageSessions,
    extraSessions,
    addOnAmountInr: addOnPriceInr,
    forceChargeable,
  });
  const pricingSummary = finalizeSummaryWithGst(pricing.summary || { totalAmountInr: pricing.totalAmountInr || 0 });
  const totalAmountInr = Number(pricingSummary.totalAmountInr || 0);
  const freeHydrogenSessionsApplied = Number(pricingSummary.freeSessionsApplied || 0);
  const duplicateHydrogenTimeSlot = findHydrogenDuplicateTimeSlotConflict(req.user.id, normalizedSlots);
  if (duplicateHydrogenTimeSlot) {
    return res.status(409).json({
      message: `You already have a Hydrogen Session booked on ${duplicateHydrogenTimeSlot.bookingDate} at ${duplicateHydrogenTimeSlot.bookingTime}. Please choose a different time slot.`,
    });
  }
  const hydrogenDailyLimitConflict = validateHydrogenDailySessionLimit(req.user.id, normalizedSlots);
  if (hydrogenDailyLimitConflict) {
    return res.status(409).json({
      message: `Only ${hydrogenDailyLimitConflict.maxAllowed} hydrogen sessions can be booked in one day.`,
    });
  }
  if (addOnService) {
    const addOnSlot = resolvedAddOnSlot || normalizedSlots[addOnSessionIndex];
    const cooldownConflict = findIvCooldownConflict(req.user.id, addOnService.name, addOnSlot?.bookingDate);
    if (cooldownConflict) {
      return res.status(409).json({
        message: getIvCooldownResponseMessage(cooldownConflict),
      });
    }
  }

  try {
    const bookingGroupId = createBookingGroupId('hydrogen');
    const insertBooking = db.prepare(
      `INSERT INTO bookings (
        user_id, doctor_id, client_name, client_email, client_phone,
        service_name, booking_date, booking_time, assigned_staff, status, payment_status, paid_at, payment_reference, is_topup_session, booking_group_id, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const countActiveForSlot = db.prepare(
      `SELECT
          SUM(CASE WHEN ${activeBookingSql()} THEN 1 ELSE 0 END) AS activeTotal,
          SUM(CASE WHEN ${holdBookingSql()} THEN 1 ELSE 0 END) AS holdTotal
       FROM bookings
       WHERE service_name = ?
         AND booking_date = ?
         AND booking_time = ?
         AND status IN ('pending', 'booked', 'confirmed')`
    );
    const maxPerSlot = getSlotCapacityForServiceName(service.name);
    const inRequestCounter = new Map();
    const createdIds = [];
    let addOnSummary = null;

    const txn = db.transaction((entries) => {
      entries.forEach((entry, index) => {
        const key = `${entry.bookingDate}|${entry.bookingTime}`;
        const alreadyInRequest = Number(inRequestCounter.get(key) || 0);
        const slotStats = countActiveForSlot.get(service.name, entry.bookingDate, entry.bookingTime) || {};
        const existing = Number(slotStats.activeTotal || 0);
        const holdCount = Number(slotStats.holdTotal || 0);
        if (existing + alreadyInRequest >= maxPerSlot) {
          throw new Error(holdCount > 0 ? buildHoldSlotMessage() : `Slot full for ${entry.bookingDate} ${entry.bookingTime}`);
        }
        inRequestCounter.set(key, alreadyInRequest + 1);

        const isMembershipCovered = index < freeHydrogenSessionsApplied;
        const paymentReference = isMembershipCovered ? 'membership' : forceChargeable ? 'buy_extra' : null;
        const entryPaymentStatus = isMembershipCovered ? 'paid' : 'unpaid';
        const result = insertBooking.run(
          req.user.id,
          null,
          req.user.name,
          req.user.email,
          req.user.mobile || '-',
          service.name,
          entry.bookingDate,
          entry.bookingTime,
          'H2 House Of Health',
          isMembershipCovered ? 'booked' : 'pending',
          entryPaymentStatus,
          isMembershipCovered ? getCurrentSqliteTimestamp() : null,
          paymentReference,
          forceChargeable ? 1 : 0,
          bookingGroupId,
          `Hydrogen package ${packageSessions} + extra ${extraSessions}`,
          getCurrentSqliteTimestamp()
        );
        createdIds.push(Number(result.lastInsertRowid));
      });

      if (addOnService) {
        const addOnSlot = resolvedAddOnSlot || entries[addOnSessionIndex];
        if (!addOnSlot) {
          throw new Error('Invalid add-on session selection');
        }
        if (hasStandaloneIvBookingOnDate(req.user.id, addOnSlot.bookingDate, addOnSlot.bookingTime)) {
          throw new Error(
            'A separate IV Therapy/IV Shot is already booked at this time. Please choose a different slot time.'
          );
        }
        if (hasConflictingAddOnBooking(req.user.id, addOnSlot.bookingDate, addOnSlot.bookingTime)) {
          throw new Error(
            'Only 1 IV add-on (IV Therapy or IV Shot) can be booked in the same time slot. Additional add-ons are handled by admin after consultation.'
          );
        }
        const addOnStats = countActiveForSlot.get(addOnService.name, addOnSlot.bookingDate, addOnSlot.bookingTime) || {};
        const existingAddOn = Number(addOnStats.activeTotal || 0);
        const holdAddOn = Number(addOnStats.holdTotal || 0);
        const addOnCapacity = getSlotCapacityForServiceName(addOnService.name);
        if (existingAddOn >= addOnCapacity) {
          throw new Error(holdAddOn > 0 ? buildHoldSlotMessage() : `Add-on slot full for ${addOnSlot.bookingDate} ${addOnSlot.bookingTime}`);
        }

        const addOnPaymentStatus = addOnPriceInr > 0 ? 'unpaid' : 'paid';
        const addOnResult = insertBooking.run(
          req.user.id,
          null,
          req.user.name,
          req.user.email,
          req.user.mobile || '-',
          addOnService.name,
          addOnSlot.bookingDate,
          addOnSlot.bookingTime,
          'H2 House Of Health',
          addOnPaymentStatus === 'paid' ? 'booked' : 'pending',
          addOnPaymentStatus,
          addOnPaymentStatus === 'paid' ? getCurrentSqliteTimestamp() : null,
          null,
          0,
          bookingGroupId,
          `IV add-on for ${service.name} (Session ${addOnSessionIndex + 1})`,
          getCurrentSqliteTimestamp()
        );
        createdIds.push(Number(addOnResult.lastInsertRowid));
        addOnSummary = {
          serviceName: addOnService.name,
          bookingDate: addOnSlot.bookingDate,
          bookingTime: addOnSlot.bookingTime,
          sessionNumber: addOnSessionIndex + 1,
          amountInr: Number(addOnPriceInr || 0),
        };
      }
    });

    txn(normalizedSlots);

    const bookings = db
      .prepare(
        `SELECT b.id, b.service_name AS serviceName, b.booking_date AS bookingDate, b.booking_time AS bookingTime, b.status, b.payment_status AS paymentStatus
                , b.payment_reference AS paymentReference
         FROM bookings b
         WHERE b.id IN (${createdIds.map(() => '?').join(', ')})
         ORDER BY b.booking_date, b.booking_time`
      )
      .all(...createdIds);

    return res.status(201).json({
      message: 'Hydrogen bookings saved successfully.',
      summary: {
        serviceName: service.name,
        addOn: addOnSummary,
        ...pricingSummary,
      },
      bookings,
    });
  } catch (error) {
    return res.status(409).json({ message: error?.message || 'Unable to save hydrogen bookings' });
  }
});

app.post('/api/admin/hydrogen/book-pack', requireAuth, requireAdmin, (req, res) => {
  const resolvedCustomer = resolveAdminCustomerContext({
    userId: req.body?.userId,
    customerName: req.body?.customerName,
    customerEmail: req.body?.customerEmail,
    customerPhone: req.body?.customerPhone,
    createIfMissing: true,
  });
  if (resolvedCustomer.error) {
    return res.status(400).json({ message: resolvedCustomer.error });
  }
  const targetUser = resolvedCustomer.user;

  const serviceName = String(req.body?.serviceName || '').trim();
  const service = getServiceByName(serviceName);
  if (!service || String(service.category || '').toUpperCase() !== 'HYDROGEN SESSION') {
    return res.status(400).json({ message: 'Invalid hydrogen package selected.' });
  }

  const packageSessions = getHydrogenSessionCountFromServiceName(service.name);
  const extraSessions = Number(req.body?.extraSessions ?? 0);
  if (!Number.isInteger(extraSessions) || extraSessions < 0) {
    return res.status(400).json({ message: 'extraSessions must be a non-negative integer' });
  }

  const totalSessions = packageSessions + extraSessions;
  const slots = Array.isArray(req.body?.slots) ? req.body.slots : [];
  if (slots.length !== totalSessions) {
    return res.status(400).json({ message: `Please select exactly ${totalSessions} slots.` });
  }
  const duplicateSlot = findDuplicateHydrogenSlot(slots);
  if (duplicateSlot) {
    return res.status(409).json({
      message: `Duplicate/conflicting session slot selected for ${duplicateSlot.bookingDate} ${duplicateSlot.bookingTime}.`,
    });
  }

  const normalizedSlots = [];
  for (const slot of slots) {
    const bookingDate = String(slot?.bookingDate || '').trim();
    const bookingTimeRaw = String(slot?.bookingTime || '').trim();
    const bookingTime = normalizeSlotStartTime(bookingTimeRaw);
    const selectedDate = new Date(`${bookingDate}T00:00:00`);
    if (Number.isNaN(selectedDate.getTime())) {
      return res.status(400).json({ message: `Invalid bookingDate: ${bookingDate}` });
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (selectedDate < today) {
      return res.status(400).json({ message: 'bookingDate cannot be in the past' });
    }
    if (!bookingTime) {
      return res.status(400).json({ message: `Invalid bookingTime: ${bookingTimeRaw}` });
    }
    if (isBookingSlotInPast(bookingDate, bookingTime)) {
      return res.status(400).json({ message: `bookingTime cannot be in the past for ${bookingDate}` });
    }
    normalizedSlots.push({ bookingDate, bookingTime });
  }

  const addOnServiceName = String(req.body?.addOnServiceName || '').trim();
  const addOnSessionIndexRaw = req.body?.addOnSessionIndex;
  let addOnService = null;
  let addOnSessionIndex = null;
  let resolvedAddOnSlot = null;
  if (addOnServiceName) {
    addOnService = getServiceByName(addOnServiceName);
    if (!addOnService || !isAddOnService(addOnService)) {
      return res.status(400).json({ message: 'Invalid add-on selected. Choose one IV Therapy or IV Shot.' });
    }
    addOnSessionIndex = Number(addOnSessionIndexRaw);
    if (!Number.isInteger(addOnSessionIndex) || addOnSessionIndex < 0 || addOnSessionIndex >= totalSessions) {
      return res.status(400).json({ message: 'addOnSessionIndex must point to a valid session.' });
    }
    const addOnSlotResolution = resolveHydrogenPackAddOnSlot(
      req.body,
      normalizedSlots,
      addOnSessionIndex,
      addOnService,
      typeof targetUser !== 'undefined' ? targetUser : req.user
    );
    if (addOnSlotResolution.error) {
      return res.status(400).json({ message: addOnSlotResolution.error });
    }
    resolvedAddOnSlot = addOnSlotResolution.slot;
  }
  const addOnPriceInr = addOnService ? getEffectiveServicePriceInr(addOnService, targetUser) : 0;
  const forceChargeable = Boolean(req.body?.forceChargeable || req.body?.chargeAllSessions);
  const pricing = buildHydrogenPackPricingSummary({
    user: targetUser,
    userId: targetUser.id,
    baseService: service,
    packageSessions,
    extraSessions,
    addOnAmountInr: addOnPriceInr,
    forceChargeable,
  });
  const pricingSummary = finalizeSummaryWithGst(pricing.summary || { totalAmountInr: pricing.totalAmountInr || 0 });
  const totalAmountInr = Number(pricingSummary.totalAmountInr || 0);
  const freeHydrogenSessionsApplied = Number(pricingSummary.freeSessionsApplied || 0);
  const duplicateHydrogenTimeSlot = findHydrogenDuplicateTimeSlotConflict(targetUser.id, normalizedSlots);
  if (duplicateHydrogenTimeSlot) {
    return res.status(409).json({
      message: `You already have a Hydrogen Session booked on ${duplicateHydrogenTimeSlot.bookingDate} at ${duplicateHydrogenTimeSlot.bookingTime}. Please choose a different time slot.`,
    });
  }
  const hydrogenDailyLimitConflict = validateHydrogenDailySessionLimit(targetUser.id, normalizedSlots);
  if (hydrogenDailyLimitConflict) {
    return res.status(409).json({
      message: `Only ${hydrogenDailyLimitConflict.maxAllowed} hydrogen sessions can be booked in one day.`,
    });
  }

  try {
    const bookingGroupId = createBookingGroupId('hydrogen');
    const insertBooking = db.prepare(
      `INSERT INTO bookings (
        user_id, doctor_id, client_name, client_email, client_phone,
        service_name, booking_date, booking_time, assigned_staff, status, payment_status, paid_at, payment_reference, is_topup_session, booking_group_id, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const countActiveForSlot = db.prepare(
      `SELECT
          SUM(CASE WHEN ${activeBookingSql()} THEN 1 ELSE 0 END) AS activeTotal,
          SUM(CASE WHEN ${holdBookingSql()} THEN 1 ELSE 0 END) AS holdTotal
       FROM bookings
       WHERE service_name = ?
         AND booking_date = ?
         AND booking_time = ?
         AND status IN ('pending', 'booked', 'confirmed')`
    );
    const maxPerSlot = getSlotCapacityForServiceName(service.name);
    const inRequestCounter = new Map();
    const createdIds = [];
    let addOnSummary = null;

    const txn = db.transaction((entries) => {
      entries.forEach((entry, index) => {
        const key = `${entry.bookingDate}|${entry.bookingTime}`;
        const alreadyInRequest = Number(inRequestCounter.get(key) || 0);
        const slotStats = countActiveForSlot.get(service.name, entry.bookingDate, entry.bookingTime) || {};
        const existing = Number(slotStats.activeTotal || 0);
        const holdCount = Number(slotStats.holdTotal || 0);
        if (existing + alreadyInRequest >= maxPerSlot) {
          throw new Error(holdCount > 0 ? buildHoldSlotMessage() : `Slot full for ${entry.bookingDate} ${entry.bookingTime}`);
        }
        inRequestCounter.set(key, alreadyInRequest + 1);

        const isMembershipCovered = index < freeHydrogenSessionsApplied;
        const paymentReference = isMembershipCovered ? 'membership' : forceChargeable ? 'buy_extra' : null;
        const entryPaymentStatus = isMembershipCovered ? 'paid' : 'unpaid';
        const result = insertBooking.run(
          targetUser.id,
          null,
          targetUser.name,
          targetUser.email,
          targetUser.mobile || '-',
          service.name,
          entry.bookingDate,
          entry.bookingTime,
          'H2 House Of Health',
          isMembershipCovered ? 'booked' : 'pending',
          entryPaymentStatus,
          isMembershipCovered ? getCurrentSqliteTimestamp() : null,
          paymentReference,
          forceChargeable ? 1 : 0,
          bookingGroupId,
          `Hydrogen package ${packageSessions} + extra ${extraSessions} (booked by admin)`,
          getCurrentSqliteTimestamp()
        );
        createdIds.push(Number(result.lastInsertRowid));
      });

      if (addOnService) {
        const addOnSlot = resolvedAddOnSlot || entries[addOnSessionIndex];
        if (!addOnSlot) {
          throw new Error('Invalid add-on session selection');
        }
        if (hasStandaloneIvBookingOnDate(targetUser.id, addOnSlot.bookingDate, addOnSlot.bookingTime)) {
          throw new Error(
            'A separate IV Therapy/IV Shot is already booked at this time. Please choose a different slot time.'
          );
        }
        if (hasConflictingAddOnBooking(targetUser.id, addOnSlot.bookingDate, addOnSlot.bookingTime)) {
          throw new Error(
            'Only 1 IV add-on (IV Therapy or IV Shot) can be booked in the same time slot. Additional add-ons are handled by admin after consultation.'
          );
        }
        const addOnStats = countActiveForSlot.get(addOnService.name, addOnSlot.bookingDate, addOnSlot.bookingTime) || {};
        const existingAddOn = Number(addOnStats.activeTotal || 0);
        const holdAddOn = Number(addOnStats.holdTotal || 0);
        const addOnCapacity = getSlotCapacityForServiceName(addOnService.name);
        if (existingAddOn >= addOnCapacity) {
          throw new Error(holdAddOn > 0 ? buildHoldSlotMessage() : `Add-on slot full for ${addOnSlot.bookingDate} ${addOnSlot.bookingTime}`);
        }

        const addOnPaymentStatus = addOnPriceInr > 0 ? 'unpaid' : 'paid';
        const addOnResult = insertBooking.run(
          targetUser.id,
          null,
          targetUser.name,
          targetUser.email,
          targetUser.mobile || '-',
          addOnService.name,
          addOnSlot.bookingDate,
          addOnSlot.bookingTime,
          'H2 House Of Health',
          addOnPaymentStatus === 'paid' ? 'booked' : 'pending',
          addOnPaymentStatus,
          addOnPaymentStatus === 'paid' ? getCurrentSqliteTimestamp() : null,
          null,
          0,
          bookingGroupId,
          `IV add-on for ${service.name} (Session ${addOnSessionIndex + 1}) (booked by admin)`,
          getCurrentSqliteTimestamp()
        );
        createdIds.push(Number(addOnResult.lastInsertRowid));
        addOnSummary = {
          serviceName: addOnService.name,
          bookingDate: addOnSlot.bookingDate,
          bookingTime: addOnSlot.bookingTime,
          sessionNumber: addOnSessionIndex + 1,
          amountInr: Number(addOnPriceInr || 0),
        };
      }
    });

    txn(normalizedSlots);

    const bookings = db
      .prepare(
        `SELECT b.id, b.service_name AS serviceName, b.booking_date AS bookingDate, b.booking_time AS bookingTime, b.status, b.payment_status AS paymentStatus,
                b.payment_reference AS paymentReference
         FROM bookings b
         WHERE b.id IN (${createdIds.map(() => '?').join(', ')})
         ORDER BY b.booking_date, b.booking_time`
      )
      .all(...createdIds);

    return res.status(201).json({
      message: 'Hydrogen bookings saved successfully.',
      summary: {
        serviceName: service.name,
        ...pricingSummary,
        addOn: addOnSummary,
      },
      bookings,
      customer: {
        id: targetUser.id,
        name: targetUser.name,
        email: targetUser.email,
        mobile: targetUser.mobile || '',
        membershipStatus: targetUser.membershipStatus || 'inactive',
        membershipExpiresAt: targetUser.membershipExpiresAt || null,
        membershipPeopleCount: targetUser.membershipPeopleCount ?? null,
      },
      paymentLinkUrl:
        totalAmountInr > 0
          ? buildBookingPaymentLink(
              req,
              (bookings.find((entry) => String(entry.paymentStatus || '').toLowerCase() !== 'paid') || bookings[0])?.id,
              targetUser.id
            )
          : '',
    });
  } catch (error) {
    return res.status(409).json({ message: error?.message || 'Unable to save hydrogen bookings' });
  }
});

app.put('/api/hydrogen/packages/:groupId', requireAuth, (req, res) => {
  if (req.user.role !== 'user') {
    return res.status(403).json({ message: 'only users can edit hydrogen bookings' });
  }

  const bookingGroupId = String(req.params.groupId || '').trim();
  if (!bookingGroupId) {
    return res.status(400).json({ message: 'booking group id is required' });
  }

  const existingBookings = db
    .prepare(
      `SELECT id,
              user_id AS userId,
              service_name AS serviceName,
              booking_date AS bookingDate,
              booking_time AS bookingTime,
              status,
              payment_status AS paymentStatus,
              reschedule_count AS rescheduleCount,
              notes
       FROM bookings
       WHERE booking_group_id = ?
       ORDER BY booking_date, booking_time, id`
    )
    .all(bookingGroupId);

  if (!existingBookings.length) {
    return res.status(404).json({ message: 'hydrogen booking package not found' });
  }

  if (existingBookings.some((entry) => !canAccessBooking(req.user, entry.userId))) {
    return res.status(403).json({ message: 'forbidden' });
  }

  if (existingBookings.some((entry) => ['completed', 'cancelled'].includes(String(entry.status || '').toLowerCase()))) {
    return res.status(409).json({ message: 'completed or cancelled package cannot be edited' });
  }

  const hydrogenBookings = existingBookings.filter((entry) => {
    const service = getServiceByName(entry.serviceName);
    return String(service?.category || '').toUpperCase() === 'HYDROGEN SESSION';
  });
  if (!hydrogenBookings.length) {
    return res.status(400).json({ message: 'invalid hydrogen booking package' });
  }

  const existingAddOnBookings = existingBookings.filter((entry) => {
    const service = getServiceByName(entry.serviceName);
    return isAddOnService(service);
  });
  if (existingAddOnBookings.length > 1) {
    return res.status(409).json({ message: 'package contains multiple add-ons and cannot be edited automatically' });
  }

  const serviceName = String(req.body?.serviceName || '').trim();
  const service = getServiceByName(serviceName);
  if (!service || String(service.category || '').toUpperCase() !== 'HYDROGEN SESSION') {
    return res.status(400).json({ message: 'Invalid hydrogen package selected.' });
  }

  const packageSessions = getHydrogenSessionCountFromServiceName(service.name);
  const extraSessions = Number(req.body?.extraSessions ?? 0);
  if (!Number.isInteger(extraSessions) || extraSessions < 0) {
    return res.status(400).json({ message: 'extraSessions must be a non-negative integer' });
  }

  const totalSessions = packageSessions + extraSessions;
  if (totalSessions !== hydrogenBookings.length) {
    return res.status(400).json({ message: 'Package size cannot be changed during edit.' });
  }

  const slots = Array.isArray(req.body?.slots) ? req.body.slots : [];
  if (slots.length !== totalSessions) {
    return res.status(400).json({ message: `Please select exactly ${totalSessions} slots.` });
  }
  const duplicateSlot = findDuplicateHydrogenSlot(slots);
  if (duplicateSlot) {
    return res.status(409).json({
      message: `Duplicate/conflicting session slot selected for ${duplicateSlot.bookingDate} ${duplicateSlot.bookingTime}.`,
    });
  }

  const normalizedSlots = [];
  for (const slot of slots) {
    const bookingDate = String(slot?.bookingDate || '').trim();
    const bookingTimeRaw = String(slot?.bookingTime || '').trim();
    const bookingTime = normalizeSlotStartTime(bookingTimeRaw);
    const selectedDate = new Date(`${bookingDate}T00:00:00`);
    if (Number.isNaN(selectedDate.getTime())) {
      return res.status(400).json({ message: `Invalid bookingDate: ${bookingDate}` });
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (selectedDate < today) {
      return res.status(400).json({ message: 'bookingDate cannot be in the past' });
    }
    if (!bookingTime) {
      return res.status(400).json({ message: `Invalid bookingTime: ${bookingTimeRaw}` });
    }
    if (isBookingSlotInPast(bookingDate, bookingTime)) {
      return res.status(400).json({ message: `bookingTime cannot be in the past for ${bookingDate}` });
    }
    normalizedSlots.push({ bookingDate, bookingTime });
  }

  const addOnServiceName = String(req.body?.addOnServiceName || '').trim();
  const addOnSessionIndexRaw = req.body?.addOnSessionIndex;
  let addOnService = null;
  let addOnSessionIndex = null;
  let resolvedAddOnSlot = null;
  if (addOnServiceName) {
    addOnService = getServiceByName(addOnServiceName);
    if (!addOnService || !isAddOnService(addOnService)) {
      return res.status(400).json({ message: 'Invalid add-on selected. Choose one IV Therapy or IV Shot.' });
    }
    addOnSessionIndex = Number(addOnSessionIndexRaw);
    if (!Number.isInteger(addOnSessionIndex) || addOnSessionIndex < 0 || addOnSessionIndex >= totalSessions) {
      return res.status(400).json({ message: 'addOnSessionIndex must point to a valid session.' });
    }
    const addOnSlotResolution = resolveHydrogenPackAddOnSlot(
      req.body,
      normalizedSlots,
      addOnSessionIndex,
      addOnService,
      typeof targetUser !== 'undefined' ? targetUser : req.user
    );
    if (addOnSlotResolution.error) {
      return res.status(400).json({ message: addOnSlotResolution.error });
    }
    resolvedAddOnSlot = addOnSlotResolution.slot;
  }

  const groupHasPaidBookings = existingBookings.some((entry) => String(entry.paymentStatus || '').toLowerCase() === 'paid');
  const existingAddOnServiceName = existingAddOnBookings[0]?.serviceName || '';
  if (groupHasPaidBookings && existingAddOnServiceName && addOnServiceName !== existingAddOnServiceName) {
    return res.status(409).json({ message: 'Paid packages can only reschedule the existing add-on. Add-on pricing changes are blocked.' });
  }
  if (groupHasPaidBookings) {
    const sortedExistingHydrogenBookings = [...hydrogenBookings].sort((a, b) =>
      `${a.bookingDate}T${a.bookingTime}`.localeCompare(`${b.bookingDate}T${b.bookingTime}`) || a.id - b.id
    );
    const hydrogenSlotChanged = sortedExistingHydrogenBookings.some((entry, index) => {
      const nextSlot = normalizedSlots[index] || {};
      return entry.bookingDate !== nextSlot.bookingDate || normalizeSlotStartTime(entry.bookingTime) !== nextSlot.bookingTime;
    });
    const addOnSlot = addOnService ? (resolvedAddOnSlot || normalizedSlots[addOnSessionIndex]) : null;
    const addOnSlotChanged = Boolean(
      existingAddOnBookings[0] &&
        addOnSlot &&
        (existingAddOnBookings[0].bookingDate !== addOnSlot.bookingDate ||
          normalizeSlotStartTime(existingAddOnBookings[0].bookingTime) !== addOnSlot.bookingTime)
    );

    if (hydrogenSlotChanged || addOnSlotChanged) {
      const changedHydrogenAlreadyRescheduled = sortedExistingHydrogenBookings.some((entry, index) => {
        const nextSlot = normalizedSlots[index] || {};
        const slotChanged =
          entry.bookingDate !== nextSlot.bookingDate ||
          normalizeSlotStartTime(entry.bookingTime) !== nextSlot.bookingTime;
        return slotChanged && Number(entry.rescheduleCount || 0) >= 1;
      });
      const changedAddOnAlreadyRescheduled =
        addOnSlotChanged && existingAddOnBookings.some((entry) => Number(entry.rescheduleCount || 0) >= 1);
      const alreadyRescheduled = changedHydrogenAlreadyRescheduled || changedAddOnAlreadyRescheduled;
      if (alreadyRescheduled) {
        return res.status(409).json({
          message: 'You can reschedule only once. Please contact admin for further reschedule changes.',
        });
      }
      const rescheduleCutoffMs = 12 * 60 * 60 * 1000;
      const tooLateBooking = existingBookings.find((entry) => {
        const normalizedExistingTime = normalizeSlotStartTime(String(entry.bookingTime || '').trim()) || String(entry.bookingTime || '').trim();
        const slotStart = new Date(`${String(entry.bookingDate || '').trim()}T${normalizedExistingTime}:00`).getTime();
        return !Number.isFinite(slotStart) || Date.now() > slotStart - rescheduleCutoffMs;
      });
      if (tooLateBooking) {
        return res.status(409).json({
          message: 'Reschedule is allowed only up to 12 hours before slot start time. Please contact admin.',
        });
      }
    }
  }

  const excludeIds = existingBookings.map((entry) => Number(entry.id)).filter((id) => Number.isInteger(id));
  const duplicateHydrogenTimeSlot = findHydrogenDuplicateTimeSlotConflict(req.user.id, normalizedSlots, excludeIds);
  if (duplicateHydrogenTimeSlot) {
    return res.status(409).json({
      message: `You already have a Hydrogen Session booked on ${duplicateHydrogenTimeSlot.bookingDate} at ${duplicateHydrogenTimeSlot.bookingTime}. Please choose a different time slot.`,
    });
  }
  const hydrogenDailyLimitConflict = validateHydrogenDailySessionLimit(req.user.id, normalizedSlots, excludeIds);
  if (hydrogenDailyLimitConflict) {
    return res.status(409).json({
      message: `Only ${hydrogenDailyLimitConflict.maxAllowed} hydrogen sessions can be booked in one day.`,
    });
  }
  const excludePlaceholders = excludeIds.map(() => '?').join(', ');
  const countActiveForSlot = db.prepare(
    `SELECT
        SUM(CASE WHEN ${activeBookingSql()} THEN 1 ELSE 0 END) AS activeTotal,
        SUM(CASE WHEN ${holdBookingSql()} THEN 1 ELSE 0 END) AS holdTotal
     FROM bookings
     WHERE service_name = ?
       AND booking_date = ?
       AND booking_time = ?
       AND status IN ('pending', 'booked', 'confirmed')
       ${excludePlaceholders ? `AND id NOT IN (${excludePlaceholders})` : ''}`
  );
  const inRequestCounter = new Map();

  for (const slot of normalizedSlots) {
    const key = `${slot.bookingDate}|${slot.bookingTime}`;
    const alreadyInRequest = Number(inRequestCounter.get(key) || 0);
    const slotStats = countActiveForSlot.get(service.name, slot.bookingDate, slot.bookingTime, ...excludeIds) || {};
    const existing = Number(slotStats.activeTotal || 0);
    const holdCount = Number(slotStats.holdTotal || 0);
    if (existing + alreadyInRequest >= getSlotCapacityForServiceName(service.name)) {
      return res.status(409).json({ message: holdCount > 0 ? buildHoldSlotMessage() : `Slot full for ${slot.bookingDate} ${slot.bookingTime}` });
    }
    inRequestCounter.set(key, alreadyInRequest + 1);
  }

  let addOnSummary = null;
  if (addOnService) {
    const addOnSlot = resolvedAddOnSlot || normalizedSlots[addOnSessionIndex];
    const cooldownConflict = findIvCooldownConflict(req.user.id, addOnService.name, addOnSlot.bookingDate, excludeIds);
    if (cooldownConflict) {
      return res.status(409).json({
        message: getIvCooldownResponseMessage(cooldownConflict),
      });
    }
    if (hasStandaloneIvBookingOnDate(req.user.id, addOnSlot.bookingDate, addOnSlot.bookingTime, excludeIds)) {
      return res.status(409).json({
        message:
          'A separate IV Therapy/IV Shot is already booked at this time. Please choose a different slot time.',
      });
    }
    const addOnNames = SERVICE_CATALOG.filter((entry) => isAddOnService(entry)).map((entry) => entry.name);
    const addOnNamePlaceholders = addOnNames.map(() => '?').join(', ');
    const conflictingAddOn = db
      .prepare(
        `SELECT COUNT(*) AS total
         FROM bookings
         WHERE user_id = ?
           AND booking_date = ?
           AND booking_time = ?
           AND ${activeBookingSql()}
           AND service_name IN (${addOnNamePlaceholders})
           ${excludePlaceholders ? `AND id NOT IN (${excludePlaceholders})` : ''}`
      )
      .get(req.user.id, addOnSlot.bookingDate, addOnSlot.bookingTime, ...addOnNames, ...excludeIds);
    if (Number(conflictingAddOn?.total || 0) > 0) {
      return res.status(409).json({
        message:
          'Only 1 IV add-on (IV Therapy or IV Shot) can be booked in the same time slot. Additional add-ons are handled by admin after consultation.',
      });
    }

    const addOnSlotStats = countActiveForSlot.get(addOnService.name, addOnSlot.bookingDate, addOnSlot.bookingTime, ...excludeIds) || {};
    const existingAddOnSlotCount = Number(addOnSlotStats.activeTotal || 0);
    const holdAddOn = Number(addOnSlotStats.holdTotal || 0);
    if (existingAddOnSlotCount >= getSlotCapacityForServiceName(addOnService.name)) {
      return res.status(409).json({ message: holdAddOn > 0 ? buildHoldSlotMessage() : `Add-on slot full for ${addOnSlot.bookingDate} ${addOnSlot.bookingTime}` });
    }
    addOnSummary = {
      serviceName: addOnService.name,
      bookingDate: addOnSlot.bookingDate,
      bookingTime: addOnSlot.bookingTime,
      sessionNumber: addOnSessionIndex + 1,
      amountInr: Number(getEffectiveServicePriceInr(addOnService, req.user) || 0),
    };
  }

  const sortedHydrogenBookings = [...hydrogenBookings].sort((a, b) =>
    `${a.bookingDate}T${a.bookingTime}`.localeCompare(`${b.bookingDate}T${b.bookingTime}`) || a.id - b.id
  );
  const existingAddOnBooking = existingAddOnBookings[0] || null;
  const packagePriceInr = getEffectiveServicePriceInr(service, req.user);
  const singleSessionService =
    SERVICE_CATALOG.find(
      (item) =>
        String(item.category || '').toUpperCase() === 'HYDROGEN SESSION' &&
        getHydrogenSessionCountFromServiceName(item.name) === 1
    ) || service;
  const extraSessionPriceInr = getEffectiveServicePriceInr(singleSessionService, req.user);
  const addOnPriceInr = addOnService ? getEffectiveServicePriceInr(addOnService, req.user) : 0;
  const calculatedTotalAmountInr =
    Number(packagePriceInr || 0) + Number(extraSessionPriceInr || 0) * extraSessions + Number(addOnPriceInr || 0);
  const payableAmountInr = groupHasPaidBookings
    ? addOnService && (!existingAddOnBooking || String(existingAddOnBooking.paymentStatus || '').toLowerCase() !== 'paid')
      ? Number(addOnPriceInr || 0)
      : 0
    : calculatedTotalAmountInr;
  let paymentBookingId = null;

  try {
    const txn = db.transaction(() => {
      const updateHydrogenBooking = db.prepare(
        `UPDATE bookings
         SET service_name = ?,
             booking_date = ?,
             booking_time = ?,
             assigned_staff = 'H2 House Of Health',
             notes = ?,
             reschedule_count = CASE WHEN ? = 1 THEN COALESCE(reschedule_count, 0) + 1 ELSE COALESCE(reschedule_count, 0) END,
             payment_status = CASE WHEN payment_status = 'paid' THEN 'paid' ELSE 'unpaid' END,
             payment_order_id = CASE WHEN payment_status = 'paid' THEN payment_order_id ELSE NULL END,
             payment_reference = CASE WHEN payment_status = 'paid' THEN payment_reference ELSE NULL END,
             paid_at = CASE WHEN payment_status = 'paid' THEN paid_at ELSE NULL END,
             paid_amount_paise = CASE WHEN payment_status = 'paid' THEN paid_amount_paise ELSE NULL END,
             status = CASE WHEN status = 'booked' THEN 'booked' ELSE 'pending' END
         WHERE id = ?`
      );
      const updateAddOnBooking = db.prepare(
        `UPDATE bookings
         SET service_name = ?,
             booking_date = ?,
             booking_time = ?,
             assigned_staff = 'H2 House Of Health',
             notes = ?,
             reschedule_count = CASE WHEN ? = 1 THEN COALESCE(reschedule_count, 0) + 1 ELSE COALESCE(reschedule_count, 0) END,
             payment_status = CASE WHEN payment_status = 'paid' THEN 'paid' ELSE 'unpaid' END,
             payment_order_id = CASE WHEN payment_status = 'paid' THEN payment_order_id ELSE NULL END,
             payment_reference = CASE WHEN payment_status = 'paid' THEN payment_reference ELSE NULL END,
             paid_at = CASE WHEN payment_status = 'paid' THEN paid_at ELSE NULL END,
             paid_amount_paise = CASE WHEN payment_status = 'paid' THEN paid_amount_paise ELSE NULL END,
             status = CASE WHEN status = 'booked' THEN 'booked' ELSE 'pending' END
         WHERE id = ?`
      );
      const insertAddOnBooking = db.prepare(
        `INSERT INTO bookings (
          user_id, doctor_id, client_name, client_email, client_phone,
          service_name, booking_date, booking_time, assigned_staff, status, payment_status, booking_group_id, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'unpaid', ?, ?, ?)`
      );

      sortedHydrogenBookings.forEach((entry, index) => {
        const slot = normalizedSlots[index];
        const slotChanged =
          entry.bookingDate !== slot.bookingDate ||
          normalizeSlotStartTime(String(entry.bookingTime || '').trim()) !== slot.bookingTime;
        const baseNote = `Hydrogen package ${packageSessions} + extra ${extraSessions}`;
        const rescheduleNote = slotChanged
          ? `Rescheduled by user from ${entry.bookingDate} ${entry.bookingTime} to ${slot.bookingDate} ${slot.bookingTime}`
          : '';
        const nextNotes = [baseNote, String(entry.notes || '').trim(), rescheduleNote].filter(Boolean).join('\n');
        updateHydrogenBooking.run(
          service.name,
          slot.bookingDate,
          slot.bookingTime,
          nextNotes,
          slotChanged ? 1 : 0,
          entry.id
        );
      });

      if (addOnService) {
        const addOnSlot = resolvedAddOnSlot || normalizedSlots[addOnSessionIndex];
        const addOnNote = `IV add-on for ${service.name} (Session ${addOnSessionIndex + 1})`;
        if (existingAddOnBooking) {
          const addOnSlotChanged =
            existingAddOnBooking.bookingDate !== addOnSlot.bookingDate ||
            normalizeSlotStartTime(String(existingAddOnBooking.bookingTime || '').trim()) !== addOnSlot.bookingTime;
          const rescheduleNote = addOnSlotChanged
            ? `Rescheduled by user from ${existingAddOnBooking.bookingDate} ${existingAddOnBooking.bookingTime} to ${addOnSlot.bookingDate} ${addOnSlot.bookingTime}`
            : '';
          const nextAddOnNote = [addOnNote, String(existingAddOnBooking.notes || '').trim(), rescheduleNote].filter(Boolean).join('\n');
          updateAddOnBooking.run(
            addOnService.name,
            addOnSlot.bookingDate,
            addOnSlot.bookingTime,
            nextAddOnNote,
            addOnSlotChanged ? 1 : 0,
            existingAddOnBooking.id
          );
          if (String(existingAddOnBooking.paymentStatus || '').toLowerCase() !== 'paid' && Number(addOnPriceInr || 0) > 0) {
            paymentBookingId = Number(existingAddOnBooking.id);
          } else if (String(existingAddOnBooking.paymentStatus || '').toLowerCase() !== 'paid') {
            db.prepare(
              `UPDATE bookings
               SET payment_status = 'paid',
                   paid_at = CASE WHEN paid_at IS NULL THEN datetime('now') ELSE paid_at END,
                   paid_amount_paise = 0,
                   status = CASE WHEN status = 'pending' THEN 'booked' ELSE status END
               WHERE id = ?`
            ).run(existingAddOnBooking.id);
          }
        } else {
          const addOnResult = insertAddOnBooking.run(
            req.user.id,
            null,
            req.user.name,
            req.user.email,
            req.user.mobile || '-',
            addOnService.name,
            addOnSlot.bookingDate,
            addOnSlot.bookingTime,
            'H2 House Of Health',
            bookingGroupId,
            addOnNote,
            getCurrentSqliteTimestamp()
          );
          if (Number(addOnPriceInr || 0) > 0) {
            paymentBookingId = Number(addOnResult.lastInsertRowid);
          } else {
            db.prepare(
              `UPDATE bookings
               SET payment_status = 'paid',
                   paid_at = datetime('now'),
                   paid_amount_paise = 0,
                   status = 'booked'
               WHERE id = ?`
            ).run(Number(addOnResult.lastInsertRowid));
          }
        }
      } else if (existingAddOnBooking) {
        if (String(existingAddOnBooking.paymentStatus || '').toLowerCase() === 'paid') {
          throw new Error('Paid add-on cannot be removed from this package.');
        }
        db.prepare('DELETE FROM bookings WHERE id = ?').run(existingAddOnBooking.id);
      }
    });

    txn();

    const bookings = db
      .prepare(
        `SELECT id,
                service_name AS serviceName,
                booking_date AS bookingDate,
                booking_time AS bookingTime,
                status,
                payment_status AS paymentStatus,
                booking_group_id AS bookingGroupId
         FROM bookings
         WHERE booking_group_id = ?
         ORDER BY booking_date, booking_time, id`
      )
      .all(bookingGroupId);

    return res.json({
      message: 'Hydrogen package updated successfully.',
      summary: {
        serviceName: service.name,
        packageSessions,
        extraSessions,
        totalSessions,
        packagePriceInr,
        extraSessionPriceInr,
        totalAmountInr: payableAmountInr,
        calculatedTotalAmountInr,
        requiresPayment: payableAmountInr > 0,
        addOn: addOnSummary,
      },
      requiresPayment: payableAmountInr > 0,
      paymentBookingId,
      bookings,
    });
  } catch (error) {
    return res.status(409).json({ message: error?.message || 'Unable to update hydrogen package' });
  }
});

app.post('/api/hydrogen/verify', requireAuth, async (req, res) => {
  if (req.user.role !== 'user') {
    return res.status(403).json({ message: 'only users can verify hydrogen payment' });
  }
  if (!razorpay || !RAZORPAY_KEY_SECRET) {
    return res.status(503).json({ message: RAZORPAY_UNAVAILABLE_MESSAGE });
  }

  const razorpayOrderId = String(req.body?.razorpay_order_id || '');
  const razorpayPaymentId = String(req.body?.razorpay_payment_id || '');
  const razorpaySignature = String(req.body?.razorpay_signature || '');
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    return res.status(400).json({ message: 'Invalid payment verification payload' });
  }

  const expectedSignature = crypto
    .createHmac('sha256', RAZORPAY_KEY_SECRET)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');
  if (expectedSignature !== razorpaySignature) {
    return res.status(400).json({ message: 'Invalid payment signature' });
  }

  const paymentMethod = await getRazorpayPaymentMethod(razorpayPaymentId);

  const bookings = db
    .prepare(
      `SELECT id
       FROM bookings
       WHERE user_id = ?
         AND payment_order_id = ?`
    )
    .all(req.user.id, razorpayOrderId);
  if (!bookings.length) {
    return res.status(404).json({ message: 'Hydrogen order bookings not found' });
  }

  db.prepare(
    `UPDATE bookings
     SET payment_status = 'paid',
         paid_at = CASE WHEN paid_at IS NULL THEN datetime('now') ELSE paid_at END,
         payment_reference = CASE
           WHEN LOWER(COALESCE(payment_reference, '')) IN ('membership', 'buy_extra') THEN payment_reference
           ELSE ?
         END,
         is_topup_session = CASE
           WHEN LOWER(COALESCE(payment_reference, '')) = 'buy_extra' THEN 1
           ELSE COALESCE(is_topup_session, 0)
         END,
         payment_method = CASE WHEN ? <> '' THEN ? ELSE payment_method END,
         status = CASE WHEN status = 'pending' THEN 'booked' ELSE status END
     WHERE user_id = ?
       AND payment_order_id = ?`
  ).run(razorpayPaymentId, paymentMethod, paymentMethod, req.user.id, razorpayOrderId);

  return res.json({ paid: true, bookingCount: bookings.length });
});

app.put('/api/bookings/:id', requireAuth, (req, res) => {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId)) {
    return res.status(400).json({ message: 'invalid booking id' });
  }

  const existing = db
    .prepare(
      `SELECT id,
              user_id AS userId,
              status,
              booking_group_id AS bookingGroupId,
              service_name AS serviceName,
              booking_date AS bookingDate,
              booking_time AS bookingTime,
              reschedule_count AS rescheduleCount,
              notes,
              created_at AS createdAt
       FROM bookings
       WHERE id = ?`
    )
    .get(bookingId);

  if (!existing) {
    return res.status(404).json({ message: 'booking not found' });
  }

  if (!canAccessBooking(req.user, existing.userId)) {
    return res.status(403).json({ message: 'forbidden' });
  }

  if (req.user.role !== 'admin' && req.user.role !== 'user') {
    return res.status(403).json({ message: 'forbidden' });
  }

  const existingStatus = String(existing.status || '').trim().toLowerCase();
  if (req.user.role !== 'admin' && ['completed', 'cancelled'].includes(existingStatus)) {
    return res.status(409).json({ message: 'completed/cancelled booking cannot be edited by user' });
  }

  const bookingOwner =
    req.user.role === 'admin'
      ? db
          .prepare(
            `SELECT membership_status AS membershipStatus, membership_expires_at AS membershipExpiresAt
             FROM users
             WHERE id = ?`
          )
          .get(existing.userId)
      : req.user;

  const payload = validateBookingPayload(req.body, bookingOwner || req.user, { excludeExperienceBookingIds: [bookingId] });
  if (payload.error) return res.status(400).json({ message: payload.error });

  const isUser = req.user.role === 'user';
  const isScheduleLaterBooking = existingStatus === 'schedule_later';
  const isRescheduleAttempt =
    isUser &&
    (String(payload.data.bookingDate || '').trim() !== String(existing.bookingDate || '').trim() ||
      String(payload.data.bookingTime || '').trim() !== String(existing.bookingTime || '').trim());
  if (isRescheduleAttempt && !isScheduleLaterBooking) {
    const normalizedExistingTime = normalizeSlotStartTime(String(existing.bookingTime || '').trim()) || String(existing.bookingTime || '').trim();
    const slotStart = new Date(`${String(existing.bookingDate || '').trim()}T${normalizedExistingTime}:00`).getTime();
    if (!Number.isFinite(slotStart)) {
      return res.status(409).json({ message: 'Current booking slot is invalid for reschedule.' });
    }
    const rescheduleCutoffMs = 12 * 60 * 60 * 1000;
    if (Date.now() > slotStart - rescheduleCutoffMs) {
      return res.status(409).json({
        message: 'Reschedule is allowed only up to 12 hours before slot start time. Please contact admin.',
      });
    }
  }

  if (existing.bookingGroupId && payload.data.serviceName !== existing.serviceName) {
    return res.status(400).json({ message: 'Grouped hydrogen bookings can only update date, time, and notes.' });
  }

  const selectedService = getServiceByName(payload.data.serviceName);
  const selectedCategory = String(selectedService?.category || '').toUpperCase();
  const selectedAddOnServiceName = String(req.body?.addOnServiceName || '').trim();
  const requestedAddOnBookingDate = String(req.body?.addOnBookingDate || '').trim();
  const requestedAddOnBookingTime = normalizeSlotStartTime(String(req.body?.addOnBookingTime || '').trim());
  const effectiveAddOnBookingDate = requestedAddOnBookingDate || String(payload.data.bookingDate || '').trim();
  const effectiveAddOnBookingTime = requestedAddOnBookingTime || String(payload.data.bookingTime || '').trim();
  let addOnService = null;
  let existingAddOnBooking = null;
  let nextBookingGroupId = String(existing.bookingGroupId || '').trim();
  let addOnPaymentBookingId = null;
  let addOnAmountInr = 0;

  if (selectedAddOnServiceName) {
    if (req.user.role !== 'user') {
      return res.status(403).json({ message: 'only users can add an add-on while rescheduling' });
    }
    addOnService = getServiceByName(selectedAddOnServiceName);
    const addOnCategory = String(addOnService?.category || '').toUpperCase();
    const isHydrogenAddOn = addOnCategory === 'HYDROGEN SESSION';
    const isIvAddOn = isAddOnService(addOnService);
    const validAddOn =
      (selectedCategory === 'HYDROGEN SESSION' && isIvAddOn) ||
      ((selectedCategory === 'IV THERAPIES' || selectedCategory === 'IV SHOTS') && isHydrogenAddOn);
    if (!addOnService || !validAddOn) {
      return res.status(400).json({
        message:
          selectedCategory === 'HYDROGEN SESSION'
            ? 'Invalid add-on selected. Choose one IV Therapy or IV Shot.'
            : 'Invalid add-on selected. Choose a Hydrogen Session.',
      });
    }
    const addOnSlotPayloadValidation = validateBookingPayload(
      {
        serviceName: addOnService.name,
        bookingDate: effectiveAddOnBookingDate,
        bookingTime: effectiveAddOnBookingTime,
      },
      bookingOwner || req.user
    );
    if (addOnSlotPayloadValidation.error) {
      return res.status(400).json({ message: `Invalid add-on schedule: ${addOnSlotPayloadValidation.error}` });
    }
    addOnAmountInr = Number(getEffectiveServicePriceInr(addOnService, bookingOwner || req.user) || 0);
    if (isHydrogenAddOn && !nextBookingGroupId) {
      const duplicateHydrogenTimeSlot = findHydrogenDuplicateTimeSlotConflict(
        existing.userId,
        [{ bookingDate: effectiveAddOnBookingDate, bookingTime: effectiveAddOnBookingTime }],
        [bookingId]
      );
      if (duplicateHydrogenTimeSlot) {
        return res.status(409).json({
          message: `You already have a Hydrogen Session booked on ${duplicateHydrogenTimeSlot.bookingDate} at ${duplicateHydrogenTimeSlot.bookingTime}. Please choose a different time slot.`,
        });
      }
      const dailyLimitConflict = validateHydrogenDailySessionLimit(
        existing.userId,
        [{ bookingDate: effectiveAddOnBookingDate, bookingTime: effectiveAddOnBookingTime }],
        [bookingId]
      );
      if (dailyLimitConflict) {
        return res.status(409).json({
          message: `Only ${dailyLimitConflict.maxAllowed} hydrogen sessions can be booked in one day.`,
        });
      }
    }
    if (nextBookingGroupId) {
      if (isHydrogenAddOn) {
        existingAddOnBooking = db
          .prepare(
            `SELECT id,
                    service_name AS serviceName,
                    booking_date AS bookingDate,
                    booking_time AS bookingTime,
                    status,
                    payment_status AS paymentStatus,
                    notes
             FROM bookings
             WHERE booking_group_id = ?
               AND status <> 'cancelled'
               AND service_name IN (${SERVICE_CATALOG.filter((item) => isHydrogenSessionService(item))
                 .map(() => '?')
                 .join(', ')})
             ORDER BY id
             LIMIT 1`
          )
          .get(
            nextBookingGroupId,
            ...SERVICE_CATALOG.filter((item) => isHydrogenSessionService(item)).map((item) => item.name)
          );
      } else {
        existingAddOnBooking = db
          .prepare(
            `SELECT id,
                    service_name AS serviceName,
                    booking_date AS bookingDate,
                    booking_time AS bookingTime,
                    status,
                    payment_status AS paymentStatus,
                    notes
             FROM bookings
             WHERE booking_group_id = ?
               AND status <> 'cancelled'
               AND service_name IN (${getAddOnServiceNames().map(() => '?').join(', ')})
             ORDER BY id
             LIMIT 1`
          )
          .get(nextBookingGroupId, ...getAddOnServiceNames());
      }
    }
  }
  if (
    req.user.role !== 'admin' &&
    selectedService &&
    isAddOnService(selectedService) &&
    hasConflictingAddOnBooking(req.user.id, payload.data.bookingDate, payload.data.bookingTime, bookingId)
  ) {
    return res.status(409).json({
      message:
        'Only 1 IV add-on (IV Therapy or IV Shot) can be booked in the same time slot. Additional add-ons are handled by admin after consultation.',
    });
  }
  if (
    req.user.role !== 'admin' &&
    selectedService &&
    isAddOnService(selectedService) &&
    !existing.bookingGroupId &&
    hasHydrogenPackageAddOnOnDate(req.user.id, payload.data.bookingDate, payload.data.bookingTime, [bookingId])
  ) {
    return res.status(409).json({
      message:
        'A hydrogen package already has an IV add-on at this time. Please choose a different slot time.',
    });
  }
  if (selectedService && String(selectedService.category || '').toUpperCase() === 'HYDROGEN SESSION') {
    const duplicateHydrogenTimeSlot = findHydrogenDuplicateTimeSlotConflict(existing.userId, [
      { bookingDate: payload.data.bookingDate, bookingTime: payload.data.bookingTime },
    ], [bookingId]);
    if (duplicateHydrogenTimeSlot) {
      return res.status(409).json({
        message: `You already have a Hydrogen Session booked on ${duplicateHydrogenTimeSlot.bookingDate} at ${duplicateHydrogenTimeSlot.bookingTime}. Please choose a different time slot.`,
      });
    }
    const dailyLimitConflict = validateHydrogenDailySessionLimit(existing.userId, [
      { bookingDate: payload.data.bookingDate, bookingTime: payload.data.bookingTime },
    ], [bookingId]);
    if (dailyLimitConflict) {
      return res.status(409).json({
        message: `Only ${dailyLimitConflict.maxAllowed} hydrogen sessions can be booked in one day.`,
      });
    }
  }
  if (req.user.role !== 'admin' && selectedService && isAddOnService(selectedService)) {
    const cooldownConflict = findIvCooldownConflict(existing.userId, payload.data.serviceName, payload.data.bookingDate, [bookingId]);
    if (cooldownConflict) {
      return res.status(409).json({
        message: getIvCooldownResponseMessage(cooldownConflict),
      });
    }
  }
  if (addOnService) {
    const excludeAddOnBookingId = existingAddOnBooking?.id ? Number(existingAddOnBooking.id) : null;
    const excludeIds = [bookingId, excludeAddOnBookingId].filter((id) => Number.isInteger(Number(id)));
    const addOnCategory = String(addOnService.category || '').toUpperCase();
    const isHydrogenAddOn = addOnCategory === 'HYDROGEN SESSION';
    if (isHydrogenAddOn) {
      const addOnDuplicateSlot = findHydrogenDuplicateTimeSlotConflict(existing.userId, [
        { bookingDate: effectiveAddOnBookingDate, bookingTime: effectiveAddOnBookingTime },
      ], excludeIds);
      if (addOnDuplicateSlot) {
        return res.status(409).json({
          message: `You already have a Hydrogen Session booked on ${addOnDuplicateSlot.bookingDate} at ${addOnDuplicateSlot.bookingTime}. Please choose a different time slot.`,
        });
      }
      const addOnDailyLimitConflict = validateHydrogenDailySessionLimit(existing.userId, [
        { bookingDate: effectiveAddOnBookingDate, bookingTime: effectiveAddOnBookingTime },
      ], excludeIds);
      if (addOnDailyLimitConflict) {
        return res.status(409).json({
          message: `Only ${addOnDailyLimitConflict.maxAllowed} hydrogen sessions can be booked in one day.`,
        });
      }
    } else {
      if (hasStandaloneIvBookingOnDate(existing.userId, effectiveAddOnBookingDate, effectiveAddOnBookingTime, excludeIds)) {
        return res.status(409).json({
          message:
            'A separate IV Therapy/IV Shot is already booked at this time. Please choose a different slot time.',
        });
      }
      if (hasConflictingAddOnBooking(existing.userId, effectiveAddOnBookingDate, effectiveAddOnBookingTime, excludeAddOnBookingId)) {
        return res.status(409).json({
          message:
            'Only 1 IV add-on (IV Therapy or IV Shot) can be booked in the same time slot. Additional add-ons are handled by admin after consultation.',
        });
      }
      const cooldownConflict = findIvCooldownConflict(existing.userId, addOnService.name, effectiveAddOnBookingDate, excludeIds);
      if (cooldownConflict) {
        return res.status(409).json({
          message: getIvCooldownResponseMessage(cooldownConflict),
        });
      }
    }
    const addOnSlotStatus = getSlotCapacityStatus(
      addOnService.name,
      effectiveAddOnBookingDate,
      effectiveAddOnBookingTime,
      excludeAddOnBookingId
    );
    if (addOnSlotStatus.reached) {
      const message = addOnSlotStatus.holdTotal > 0
        ? buildHoldSlotMessage()
        : `This add-on slot is full. Maximum ${addOnSlotStatus.maxPerSlot} bookings are allowed.`;
      return res.status(409).json({ message });
    }
  }

  const slotStatus = getSlotCapacityStatus(
    payload.data.serviceName,
    payload.data.bookingDate,
    payload.data.bookingTime,
    bookingId
  );
  if (slotStatus.reached) {
    const message = slotStatus.holdTotal > 0
      ? buildHoldSlotMessage()
      : `This slot is full. Maximum ${slotStatus.maxPerSlot} bookings are allowed.`;
    return res.status(409).json({ message });
  }

  const nextStatus = req.user.role === 'admin'
    ? normalizeBookingStatus(req.body?.status || existing.status)
    : isScheduleLaterBooking && isRescheduleAttempt
      ? 'booked'
      : String(existing.status || 'pending');

  if (!isValidStatus(nextStatus)) {
    return res.status(400).json({
      message: `invalid status: ${String(req.body?.status ?? nextStatus ?? '').trim() || '(empty)'}`,
      allowedStatuses: BOOKING_STATUSES,
    });
  }

  let nextNotes = String(payload.data.notes || '').trim();
  if (isRescheduleAttempt) {
    const userRescheduleNote = isScheduleLaterBooking
      ? `Scheduled later by user from ${existing.bookingDate} ${existing.bookingTime} to ${payload.data.bookingDate} ${payload.data.bookingTime}`
      : `Rescheduled by user from ${existing.bookingDate} ${existing.bookingTime} to ${payload.data.bookingDate} ${payload.data.bookingTime}`;
    nextNotes = [nextNotes, userRescheduleNote].filter(Boolean).join('\n');
  }
  const shouldIncrementRescheduleCount = isRescheduleAttempt && !isScheduleLaterBooking;

  const txn = db.transaction(() => {
    if (addOnService && !nextBookingGroupId) {
      nextBookingGroupId = createBookingGroupId('booking');
    }

    db.prepare(
      `UPDATE bookings SET
        doctor_id = NULL,
        booking_group_id = CASE WHEN ? <> '' THEN ? ELSE booking_group_id END,
        service_name = ?,
        booking_date = ?,
        booking_time = ?,
        assigned_staff = 'H2 House Of Health',
        notes = ?,
        reschedule_count = CASE WHEN ? = 1 THEN COALESCE(reschedule_count, 0) + 1 ELSE COALESCE(reschedule_count, 0) END,
        payment_status = CASE WHEN ? = 1 THEN 'paid' ELSE payment_status END,
        status = ?
      WHERE id = ?`
    ).run(
      nextBookingGroupId,
      nextBookingGroupId,
      payload.data.serviceName,
      payload.data.bookingDate,
      payload.data.bookingTime,
      nextNotes,
      shouldIncrementRescheduleCount ? 1 : 0,
      selectedService?.membershipOnly ? 1 : 0,
      nextStatus,
      bookingId
    );

    if (addOnService) {
      const addOnNote =
        String(addOnService.category || '').toUpperCase() === 'HYDROGEN SESSION'
          ? `Hydrogen add-on for ${payload.data.serviceName} (rescheduled session)`
          : `IV add-on for ${payload.data.serviceName} (rescheduled session)`;
      if (existingAddOnBooking) {
        if (
          String(existingAddOnBooking.paymentStatus || '').trim().toLowerCase() === 'paid' &&
          String(existingAddOnBooking.serviceName || '') !== addOnService.name
        ) {
          throw new Error('Paid add-on cannot be changed while rescheduling.');
        }
        db.prepare(
          `UPDATE bookings SET
             service_name = ?,
             booking_date = ?,
             booking_time = ?,
             assigned_staff = 'H2 House Of Health',
             notes = ?,
             payment_status = CASE WHEN payment_status = 'paid' THEN 'paid' ELSE 'unpaid' END,
             payment_order_id = CASE WHEN payment_status = 'paid' THEN payment_order_id ELSE NULL END,
             payment_reference = CASE WHEN payment_status = 'paid' THEN payment_reference ELSE NULL END,
             paid_at = CASE WHEN payment_status = 'paid' THEN paid_at ELSE NULL END,
             paid_amount_paise = CASE WHEN payment_status = 'paid' THEN paid_amount_paise ELSE NULL END,
             status = CASE WHEN status = 'booked' THEN 'booked' ELSE 'pending' END
           WHERE id = ?`
        ).run(
          addOnService.name,
          effectiveAddOnBookingDate,
          effectiveAddOnBookingTime,
          [addOnNote, String(existingAddOnBooking.notes || '').trim()].filter(Boolean).join('\n'),
          existingAddOnBooking.id
        );
        if (String(existingAddOnBooking.paymentStatus || '').trim().toLowerCase() !== 'paid') {
          if (addOnAmountInr > 0) {
            addOnPaymentBookingId = Number(existingAddOnBooking.id);
          } else {
            db.prepare(
              `UPDATE bookings
               SET payment_status = 'paid',
                   paid_at = CASE WHEN paid_at IS NULL THEN datetime('now') ELSE paid_at END,
                   paid_amount_paise = 0,
                   status = CASE WHEN status = 'pending' THEN 'booked' ELSE status END
               WHERE id = ?`
            ).run(existingAddOnBooking.id);
          }
        }
      } else {
        const result = db.prepare(
          `INSERT INTO bookings (
            user_id, doctor_id, client_name, client_email, client_phone,
            service_name, booking_date, booking_time, assigned_staff, status, payment_status, booking_group_id, notes, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`
        ).run(
          existing.userId,
          null,
          req.user.name,
          req.user.email,
          req.user.mobile || '-',
          addOnService.name,
          effectiveAddOnBookingDate,
          effectiveAddOnBookingTime,
          'H2 House Of Health',
          addOnAmountInr > 0 ? 'unpaid' : 'paid',
          nextBookingGroupId,
          addOnNote,
          getCurrentSqliteTimestamp()
        );
        if (addOnAmountInr > 0) {
          addOnPaymentBookingId = Number(result.lastInsertRowid);
        } else {
          db.prepare(
            `UPDATE bookings
             SET paid_at = datetime('now'),
                 paid_amount_paise = 0,
                 status = 'booked'
             WHERE id = ?`
          ).run(Number(result.lastInsertRowid));
        }
      }
    }
  });

  try {
    txn();
  } catch (error) {
    return res.status(409).json({ message: error?.message || 'Unable to update booking.' });
  }

  const booking = db
    .prepare(
      `SELECT b.id,
              b.user_id AS userId,
              b.booking_group_id AS bookingGroupId,
              u.name AS clientName,
              u.email AS clientEmail,
              u.mobile AS clientMobile,
              b.service_name AS serviceName,
              b.booking_date AS bookingDate,
              b.booking_time AS bookingTime,
              b.status,
              b.payment_status AS paymentStatus,
              b.paid_at AS paidAt,
              b.reschedule_count AS rescheduleCount,
              b.notes,
              b.created_at AS createdAt
       FROM bookings b
       JOIN users u ON u.id = b.user_id
       WHERE b.id = ?`
    )
    .get(bookingId);

  res.json({
    booking,
    requiresPayment: Boolean(addOnPaymentBookingId && addOnAmountInr > 0),
    paymentBookingId: addOnPaymentBookingId,
    summary: addOnService
      ? {
          addOn: {
            serviceName: addOnService.name,
            bookingDate: effectiveAddOnBookingDate,
            bookingTime: effectiveAddOnBookingTime,
            amountInr: addOnAmountInr,
          },
          totalAmountInr: addOnPaymentBookingId ? addOnAmountInr : 0,
        }
      : null,
  });
});

const { getCurrencyConfig, refreshLiveFxRatesIfStale } = require('./currency');

app.get('/api/currency/config', async (_req, res) => {
  await refreshLiveFxRatesIfStale();
  return res.json(getCurrencyConfig());
});

app.get('/api/payments/config', requireAuth, (_req, res) => {
  if (!razorpay) {
    return res.status(503).json({ message: RAZORPAY_UNAVAILABLE_MESSAGE });
  }

  return res.json({ keyId: RAZORPAY_KEY_ID, currency: 'INR' });
});

app.get('/api/bookings/:id/payment-link', requireAuth, (req, res) => {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId)) {
    return res.status(400).json({ message: 'invalid booking id' });
  }

  const booking = db
    .prepare(
      'SELECT id, user_id AS userId, status, payment_status AS paymentStatus, service_name AS serviceName, created_at AS createdAt FROM bookings WHERE id = ?'
    )
    .get(bookingId);
  if (!booking) {
    return res.status(404).json({ message: 'booking not found' });
  }
  if (!canAccessBooking(req.user, booking.userId)) {
    return res.status(403).json({ message: 'forbidden' });
  }
 
  const service = getServiceByName(booking.serviceName);
  if (!service || service.membershipOnly || String(booking.paymentStatus || '').trim().toLowerCase() === 'paid') {
    return res.status(409).json({ message: 'payment link is not required for this booking' });
  }
  if (isHoldExpiredBooking(booking)) {
    return res.status(409).json({ message: 'This booking hold has expired. Please book another slot.' });
  }

  return res.json({
    paymentLinkUrl: buildBookingPaymentLink(req, booking.id, booking.userId),
  });
});

app.get('/api/bookings/:id/payment-link-events', requireAuth, (req, res) => {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId)) {
    return res.status(400).json({ message: 'invalid booking id' });
  }

  const booking = db
    .prepare(
      `SELECT id,
              user_id AS userId,
              payment_status AS paymentStatus,
              paid_at AS paidAt,
              payment_link_emailed_at AS paymentLinkEmailedAt
       FROM bookings
       WHERE id = ?`
    )
    .get(bookingId);
  if (!booking) {
    return res.status(404).json({ message: 'booking not found' });
  }
  if (!canAccessBooking(req.user, booking.userId)) {
    return res.status(403).json({ message: 'forbidden' });
  }

  const range = buildDateRangeFilter({
    startDate: req.query?.startDate,
    endDate: req.query?.endDate,
    sqlColumn: 'event_at',
  });
  if (range.error) {
    return res.status(400).json({ message: range.error });
  }

  const events = db
    .prepare(
      `SELECT id,
              event_name AS eventName,
              recipient_email AS recipientEmail,
              message_id AS messageId,
              sg_event_id AS sgEventId,
              detail,
              event_at AS eventAt
       FROM booking_email_events
       WHERE booking_id = ?
         ${range.where ? `AND ${range.where.replace(/^WHERE\s+/i, '')}` : ''}
       ORDER BY datetime(event_at) ASC, id ASC`
    )
    .all(bookingId, ...range.params);

  const paidAtMs = booking.paidAt ? Date.parse(`${String(booking.paidAt).replace(' ', 'T')}Z`) : NaN;
  let firstDeliveredAt = '';
  let firstOpenedAt = '';
  let firstClickedAt = '';
  let firstBouncedAt = '';
  let firstDeferredAt = '';
  let firstSpamReportedAt = '';
  for (const event of events) {
    const eventName = normalizePaymentLinkEventName(event?.eventName);
    const eventAt = String(event?.eventAt || '');
    if (eventName === 'delivered' && !firstDeliveredAt) firstDeliveredAt = eventAt;
    if (eventName === 'open' && !firstOpenedAt) firstOpenedAt = eventAt;
    if (eventName === 'click' && !firstClickedAt) firstClickedAt = eventAt;
    if (eventName === 'bounce' && !firstBouncedAt) firstBouncedAt = eventAt;
    if (eventName === 'deferred' && !firstDeferredAt) firstDeferredAt = eventAt;
    if (eventName === 'spamreport' && !firstSpamReportedAt) firstSpamReportedAt = eventAt;
  }

  const toMs = (value) => {
    if (!value) return NaN;
    const normalized = String(value).includes('T') ? String(value) : `${String(value).replace(' ', 'T')}Z`;
    return Date.parse(normalized);
  };
  const conversionAfter = (value) => {
    const eventMs = toMs(value);
    if (!Number.isFinite(paidAtMs) || !Number.isFinite(eventMs) || paidAtMs < eventMs) return null;
    return Math.max(0, Math.round((paidAtMs - eventMs) / 1000));
  };

  return res.json({
    events,
    analytics: {
      bookingId,
      startDate: range.from || null,
      endDate: range.to || null,
      paid: String(booking.paymentStatus || '').toLowerCase() === 'paid',
      paidAt: booking.paidAt || null,
      requestedAt: booking.paymentLinkEmailedAt || null,
      firstDeliveredAt: firstDeliveredAt || null,
      firstOpenedAt: firstOpenedAt || null,
      firstClickedAt: firstClickedAt || null,
      firstBouncedAt: firstBouncedAt || null,
      firstDeferredAt: firstDeferredAt || null,
      firstSpamReportedAt: firstSpamReportedAt || null,
      conversionAfterDeliveredSeconds: conversionAfter(firstDeliveredAt),
      conversionAfterOpenedSeconds: conversionAfter(firstOpenedAt),
      conversionAfterClickedSeconds: conversionAfter(firstClickedAt),
    },
  });
});

app.get('/api/admin/analytics/payment-link-conversion', requireAuth, requireAdmin, (_req, res) => {
  const range = buildDateRangeFilter({
    startDate: _req.query?.startDate,
    endDate: _req.query?.endDate,
    sqlColumn: 'payment_link_emailed_at',
  });
  if (range.error) {
    return res.status(400).json({ message: range.error });
  }

  const rows = db
    .prepare(
      `SELECT id,
              payment_link_emailed_at AS emailedAt,
              payment_status AS paymentStatus,
              paid_at AS paidAt
       FROM bookings
       WHERE payment_link_emailed_at IS NOT NULL
         ${range.where ? `AND ${range.where.replace(/^WHERE\s+/i, '')}` : ''}`
    )
    .all(...range.params);

  const eventsByBooking = db
    .prepare(
      `SELECT booking_id AS bookingId, event_name AS eventName
       FROM booking_email_events`
    )
    .all();

  const bucket = new Map();
  for (const row of rows) {
    bucket.set(Number(row.id), {
      paid: String(row.paymentStatus || '').toLowerCase() === 'paid' && Boolean(row.paidAt),
      delivered: false,
      opened: false,
      clicked: false,
      bounced: false,
      deferred: false,
      spamreport: false,
    });
  }
  for (const event of eventsByBooking) {
    const bookingId = Number(event.bookingId);
    const item = bucket.get(bookingId);
    if (!item) continue;
    const eventName = normalizePaymentLinkEventName(event.eventName);
    if (eventName in item) item[eventName] = true;
  }

  const totals = {
    startDate: range.from || null,
    endDate: range.to || null,
    emailedBookings: bucket.size,
    delivered: 0,
    opened: 0,
    clicked: 0,
    bounced: 0,
    deferred: 0,
    spamreport: 0,
    convertedPaid: 0,
    convertedAfterDelivered: 0,
    convertedAfterOpened: 0,
    convertedAfterClicked: 0,
  };
  const exportRows = [];
  for (const entry of bucket.values()) {
    if (entry.delivered) totals.delivered += 1;
    if (entry.opened) totals.opened += 1;
    if (entry.clicked) totals.clicked += 1;
    if (entry.bounced) totals.bounced += 1;
    if (entry.deferred) totals.deferred += 1;
    if (entry.spamreport) totals.spamreport += 1;
    if (entry.paid) totals.convertedPaid += 1;
    if (entry.paid && entry.delivered) totals.convertedAfterDelivered += 1;
    if (entry.paid && entry.opened) totals.convertedAfterOpened += 1;
    if (entry.paid && entry.clicked) totals.convertedAfterClicked += 1;
  }

  for (const row of rows) {
    const bookingId = Number(row.id);
    const event = bucket.get(bookingId) || {};
    exportRows.push({
      bookingId,
      emailedAt: row.emailedAt || '',
      paidAt: row.paidAt || '',
      paid: Boolean(event.paid),
      delivered: Boolean(event.delivered),
      opened: Boolean(event.opened),
      clicked: Boolean(event.clicked),
      bounced: Boolean(event.bounced),
      deferred: Boolean(event.deferred),
      spamreport: Boolean(event.spamreport),
    });
  }

  return res.json({ analytics: totals, rows: exportRows });
});

app.post('/api/bookings/:id/send-whatsapp', requireAuth, async (req, res) => {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId)) {
    return res.status(400).json({ message: 'Invalid booking id' });
  }

  const booking = getBookingForWhatsApp(bookingId);
  if (!booking) {
    return res.status(404).json({ message: 'Booking not found' });
  }

  if (!canAccessBooking(req.user, booking.userId)) {
    return res.status(403).json({ message: 'forbidden' });
  }

  const paymentStatus = String(booking.paymentStatus || '').trim().toLowerCase();
  if (paymentStatus !== 'paid') {
    return res.status(400).json({
      success: false,
      message: `Cannot send WhatsApp confirmation: booking payment status is '${paymentStatus || 'unpaid'}'. WhatsApp confirmation requires verified payment.`,
    });
  }

  const result = await sendWhatsAppBookingConfirmation(booking);
  if (!result.ok) {
    return res.status(result.statusCode || 500).json({
      success: false,
      message: result.message || 'Failed to send WhatsApp confirmation',
    });
  }

  return res.json({
    success: true,
    message: 'WhatsApp appointment confirmation sent',
    messageId: result.messageId || '',
  });
});

app.post('/api/bookings/:id/send-payment-link-email', requireAuth, async (req, res) => {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId)) {
    return res.status(400).json({ message: 'invalid booking id' });
  }

  const booking = db
    .prepare(
      `SELECT b.id,
              b.user_id AS userId,
              b.client_name AS clientName,
              b.client_email AS clientEmail,
              u.email AS userEmail,
              b.service_name AS serviceName,
              b.booking_date AS bookingDate,
              b.booking_time AS bookingTime,
              b.status,
              b.payment_status AS paymentStatus,
              b.created_at AS createdAt
       FROM bookings b
       LEFT JOIN users u ON u.id = b.user_id
       WHERE b.id = ?`
    )
    .get(bookingId);

  if (!booking) {
    return res.status(404).json({ message: 'booking not found' });
  }

  if (!canAccessBooking(req.user, booking.userId)) {
    return res.status(403).json({ message: 'forbidden' });
  }

  const service = getServiceByName(booking.serviceName);
  if (!service || service.membershipOnly || booking.paymentStatus === 'paid') {
    return res.status(409).json({ message: 'payment link is not required for this booking' });
  }
  if (booking.status === 'cancelled') {
    return res.status(409).json({ message: 'cannot send payment link for a cancelled booking' });
  }
  if (isHoldExpiredBooking(booking)) {
    return res.status(409).json({ message: 'This booking hold has expired. Please book another slot.' });
  }

  const recipientEmail = String(req.body?.email || booking.clientEmail || booking.userEmail || '')
    .trim()
    .toLowerCase();
  if (!isValidEmail(recipientEmail)) {
    return res.status(400).json({ message: 'valid recipient email is required' });
  }
  console.log('Payment link email recipient resolved:', {
    bookingId,
    requestedEmail: String(req.body?.email || '').trim().toLowerCase(),
    bookingClientEmail: String(booking.clientEmail || '').trim().toLowerCase(),
    userEmail: String(booking.userEmail || '').trim().toLowerCase(),
    selectedRecipient: recipientEmail,
  });

  const paymentLinkUrl = buildBookingPaymentLink(req, booking.id, booking.userId);
  const markEmailDelivery = db.prepare(
    `UPDATE bookings
     SET payment_link_recipient_email = ?,
         payment_link_emailed_at = CASE WHEN ? = 'sent' THEN datetime('now') ELSE payment_link_emailed_at END,
         payment_link_email_status = ?,
         payment_link_email_error = ?,
         payment_link_delivery_status = ?,
         payment_link_delivery_detail = ?
     WHERE id = ?`
  );
  const insertBookingEmailEvent = db.prepare(
    `INSERT INTO booking_email_events (
      booking_id, event_name, recipient_email, message_id, sg_event_id, dedupe_key, detail, event_at, raw_payload, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
  );

  const emailResult = await sendBookingPaymentLinkEmail({
    toEmail: recipientEmail,
    recipientName: booking.clientName || '',
    serviceName: booking.serviceName || '',
    bookingDate: booking.bookingDate || '',
    bookingTime: booking.bookingTime || '',
    paymentLinkUrl,
    bookingId,
    userId: booking.userId,
  });

  if (!emailResult.ok) {
    markEmailDelivery.run(
      recipientEmail,
      'failed',
      'failed',
      String(emailResult.message || 'Unable to send payment link email.').slice(0, 500),
      bookingId
    );
    const eventAt = new Date().toISOString();
    const messageId = String(emailResult.messageId || '');
    const detail = String(emailResult.message || 'Unable to send payment link email.').slice(0, 1000);
    const dedupeKey = buildPaymentLinkEventDedupeKey({
      bookingId,
      eventName: 'request_failed',
      recipient: recipientEmail,
      messageId,
      sgEventId: '',
      eventAt,
      detail,
    });
    insertBookingEmailEvent.run(bookingId, 'request_failed', recipientEmail, messageId, '', dedupeKey, detail, eventAt, null);
    return res.status(emailResult.statusCode || 500).json({ message: emailResult.message || 'Unable to send payment link email.' });
  }

  if (Number(emailResult.statusCode || 0) !== 202) {
    const detail = `Email provider did not confirm 202 acceptance (status: ${Number(emailResult.statusCode || 0) || 'unknown'}).`;
    markEmailDelivery.run(recipientEmail, 'failed', 'failed', detail, 'failed',detail, bookingId);
    const eventAt = new Date().toISOString();
    const messageId = String(emailResult.messageId || '');
    const dedupeKey = buildPaymentLinkEventDedupeKey({
      bookingId,
      eventName: 'request_failed',
      recipient: recipientEmail,
      messageId,
      sgEventId: '',
      eventAt,
      detail,
    });
    insertBookingEmailEvent.run(bookingId, 'request_failed', recipientEmail, messageId, '', dedupeKey, detail, eventAt, null);
    return res.status(502).json({ message: detail });
  }

  markEmailDelivery.run(recipientEmail, 'sent', 'sent', null, bookingId);
  const acceptedAt = new Date().toISOString();
  const acceptedMessageId = String(emailResult.messageId || '');
  const acceptedDetail = 'Send request accepted by email provider (202).';
  const acceptedDedupeKey = buildPaymentLinkEventDedupeKey({
    bookingId,
    eventName: 'request_accepted',
    recipient: recipientEmail,
    messageId: acceptedMessageId,
    sgEventId: '',
    eventAt: acceptedAt,
    detail: acceptedDetail,
  });
  insertBookingEmailEvent.run(
    bookingId,
    'request_accepted',
    recipientEmail,
    acceptedMessageId,
    '',
    acceptedDedupeKey,
    acceptedDetail,
    acceptedAt,
    null
  );

  return res.status(202).json({
    sent: true,
    paymentLinkUrl,
    messageId: String(emailResult.messageId || ''),
    message: 'Payment email sent successfully.',
  });
});

app.post('/api/webhooks/sendgrid', async (req, res) => {
  const verification = await verifySendGridWebhookSignature(req);
  if (!verification.ok) {
    return res.status(verification.statusCode || 401).json({ message: verification.message || 'Unauthorized webhook signature.' });
  }

  const events = Array.isArray(req.body) ? req.body : [];
  if (!events.length) {
    return res.status(400).json({ message: 'No SendGrid events provided.' });
  }

  const updateDelivery = db.prepare(
    `UPDATE bookings
     SET payment_link_recipient_email = CASE WHEN ? <> '' THEN ? ELSE payment_link_recipient_email END,
         payment_link_delivery_status = ?,
         payment_link_delivery_detail = ?,
         payment_link_email_event = ?,
         payment_link_email_event_at = ?,
         payment_link_email_status = CASE
           WHEN ? IN ('bounce', 'dropped', 'spamreport') THEN 'failed'
           WHEN ? IN ('delivered', 'open', 'click') THEN 'sent'
           ELSE payment_link_email_status
         END,
         payment_link_email_error = CASE
           WHEN ? IN ('bounce', 'dropped', 'spamreport') THEN COALESCE(?, payment_link_email_error)
           ELSE payment_link_email_error
         END
     WHERE id = ?`
  );
  const insertEvent = db.prepare(
    `INSERT OR IGNORE INTO booking_email_events (
      booking_id, event_name, recipient_email, message_id, sg_event_id, dedupe_key, detail, event_at, raw_payload, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
  );

  let updated = 0;
  let stored = 0;
  for (const event of events) {
    const customArgs = event?.custom_args || event?.unique_args || {};
    if (String(customArgs?.context || '').trim() !== 'booking_payment_link') continue;

    const bookingId = Number(customArgs?.bookingId);
    if (!Number.isInteger(bookingId)) continue;

    const eventName = normalizePaymentLinkEventName(event?.event);
    if (!eventName) continue;

    const recipient = String(event?.email || '').trim().toLowerCase();
    const messageId = String(event?.sg_message_id || event?.smtp-id || '').trim();
    const sgEventId = String(event?.sg_event_id || '').trim();
    const eventAt = Number.isFinite(Number(event?.timestamp))
      ? new Date(Number(event.timestamp) * 1000).toISOString()
      : new Date().toISOString();
    const detailParts = [
      String(event?.reason || '').trim(),
      String(event?.response || '').trim(),
      String(event?.status || '').trim(),
      String(event?.url || '').trim(),
    ].filter(Boolean);
    const detail = detailParts.join(' | ').slice(0, 500) || null;
    const dedupeKey = buildPaymentLinkEventDedupeKey({
      bookingId,
      eventName,
      recipient,
      messageId,
      sgEventId,
      eventAt,
      detail,
    });

    const insertResult = insertEvent.run(
      bookingId,
      eventName,
      recipient,
      messageId,
      sgEventId,
      dedupeKey,
      detail,
      eventAt,
      JSON.stringify(event)
    );
    if (Number(insertResult?.changes || 0) > 0) stored += Number(insertResult.changes || 0);

    if (!TRACKED_PAYMENT_LINK_EVENTS.has(eventName)) {
      continue;
    }

    const result = updateDelivery.run(
      recipient,
      recipient,
      eventName,
      detail,
      eventName,
      eventAt,
      eventName,
      eventName,
      eventName,
      detail,
      bookingId
    );
    if (Number(result?.changes || 0) > 0) updated += Number(result.changes || 0);

    if (eventName === 'delivered' || eventName === 'deferred' || eventName === 'bounce') {
      console.log('Payment link delivery webhook event:', {
        bookingId,
        event: eventName,
        recipient,
        messageId,
        detail: detail || '',
        eventAt,
      });
    }
  }

  return res.json({ ok: true, processed: events.length, updated, stored });
});

// Backward-compatible endpoint used by older cached frontend builds.
// We do not have an SMS gateway wired yet, so this returns the link with a clear message
// instead of failing the request.
app.post('/api/bookings/:id/send-payment-link-sms', requireAuth, (req, res) => {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId)) {
    return res.status(400).json({ message: 'invalid booking id' });
  }

  const booking = db
    .prepare(
      `SELECT id, user_id AS userId, service_name AS serviceName, status, payment_status AS paymentStatus, created_at AS createdAt
       FROM bookings
       WHERE id = ?`
    )
    .get(bookingId);

  if (!booking) {
    return res.status(404).json({ message: 'booking not found' });
  }
  if (!canAccessBooking(req.user, booking.userId)) {
    return res.status(403).json({ message: 'forbidden' });
  }

  const service = getServiceByName(booking.serviceName);
  if (!service || service.membershipOnly || booking.paymentStatus === 'paid') {
    return res.status(409).json({ message: 'payment link is not required for this booking' });
  }
  if (booking.status === 'cancelled') {
    return res.status(409).json({ message: 'cannot send payment link for a cancelled booking' });
  }
  if (isHoldExpiredBooking(booking)) {
    return res.status(409).json({ message: 'This booking hold has expired. Please book another slot.' });
  }

  const phoneNumber = String(req.body?.phoneNumber || '').trim();
  if (!phoneNumber) {
    return res.status(400).json({ message: 'phoneNumber is required' });
  }

  const paymentLinkUrl = buildBookingPaymentLink(req, booking.id, booking.userId);
  return res.json({
    sent: false,
    paymentLinkUrl,
    message: 'SMS gateway is not configured yet. Share the copied payment link with the customer, or use email delivery.',
  });
});

app.get('/api/bookings/:id/invoice-link',(req, res) => {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId)) {
    return res.status(400).json({ message: 'invalid booking id' });
  }

  const booking = db
    .prepare(
      `SELECT id,
              user_id AS userId,
              booking_group_id AS bookingGroupId,
              service_name AS serviceName,
              booking_date AS bookingDate,
              booking_time AS bookingTime,
              status,
              payment_status AS paymentStatus,
              payment_order_id AS paymentOrderId,
              payment_reference AS paymentReference,
              is_topup_session AS isTopUpSession,
              paid_amount_paise AS paidAmountPaise
       FROM bookings
       WHERE id = ?`
    )
    .get(bookingId);

  if (!booking) {
    return res.status(404).json({ message: 'booking not found' });
  }
  const guestToken = String(req.query.token || '').trim();
  if (guestToken) {
    const access = verifyGuestCheckoutAccessToken(guestToken);
    if (!access || !access.bookingIds.includes(booking.id)) {
      return res.status(401).json({ message: 'unauthorized' });
    }
    req.user = {
      role: 'guest',
      id: booking.userId,
    };
  } else {
    requireAuth(req, res, () => {});
    if (!req.user) {
      return;
    }
  }

  if (!canAccessBooking(req.user, booking.userId)) {
    return res.status(403).json({ message: 'forbidden' });
  }
  const normalizedPaymentStatus = String(booking.paymentStatus || '').trim().toLowerCase();
  if (normalizedPaymentStatus !== 'paid') {
    return res
      .status(409)
      .json({ message: `invoice is available only for paid bookings (paymentStatus=${booking.paymentStatus ?? ''})` });
  }

  const bookingOwner = getUserById(booking.userId);
  const pricingUser = {
    membershipStatus: bookingOwner?.membershipStatus || 'inactive',
    membershipStartedAt: bookingOwner?.membershipStartedAt || null,
    membershipExpiresAt: bookingOwner?.membershipExpiresAt || null,
    mobile: bookingOwner?.mobile || '',
  };
  const groupBookings = booking.bookingGroupId
    ? db
        .prepare(
          `SELECT id,
                  user_id AS userId,
                  booking_group_id AS bookingGroupId,
                  service_name AS serviceName,
                  booking_date AS bookingDate,
                  booking_time AS bookingTime,
                  status,
                  payment_status AS paymentStatus,
                  payment_order_id AS paymentOrderId,
                  payment_reference AS paymentReference,
                  is_topup_session AS isTopUpSession,
                  paid_amount_paise AS paidAmountPaise
           FROM bookings
           WHERE booking_group_id = ?
           ORDER BY booking_date, booking_time, id`
        )
        .all(booking.bookingGroupId)
    : [booking];
  const activeBookings = groupBookings.filter((entry) => String(entry.status || '').toLowerCase() !== 'cancelled');
  let summary = null;
  try {
    summary = buildBookingInvoiceSummary(activeBookings, pricingUser);
  } catch {
    summary = null;
  }
  const amountInr = Number(summary?.totalAmountInr ?? summary?.amountInr ?? 0);
  if (amountInr <= 0) {
    return res.status(409).json({ message: 'invoice is available only for paid bookings with amount greater than 0' });
  }

  const token = createInvoiceAccessToken({
    scope: 'booking_invoice',
    bookingId: booking.id,
    userId: booking.userId,
  });

  const invoiceUrl = `${getRequestOrigin(req)}/invoice/booking?token=${encodeURIComponent(token)}`;
  return res.json({
    invoiceUrl,
    invoiceDownloadUrl: `${invoiceUrl}&format=pdf&download=1`,
  });
});

app.get('/api/bookings/:id/payment-link-events', requireAuth, (req, res) => {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId)) {
    return res.status(400).json({ message: 'invalid booking id' });
  }

  const booking = db
    .prepare(
      `SELECT id,
              user_id AS userId,
              payment_status AS paymentStatus,
              paid_at AS paidAt,
              payment_link_emailed_at AS paymentLinkEmailedAt
       FROM bookings
       WHERE id = ?`
    )
    .get(bookingId);
  if (!booking) {
    return res.status(404).json({ message: 'booking not found' });
  }
  if (!canAccessBooking(req.user, booking.userId)) {
    return res.status(403).json({ message: 'forbidden' });
  }

  const range = buildDateRangeFilter({
    startDate: req.query?.startDate,
    endDate: req.query?.endDate,
    sqlColumn: 'event_at',
  });
  if (range.error) {
    return res.status(400).json({ message: range.error });
  }

  const events = db
    .prepare(
      `SELECT id,
              event_name AS eventName,
              recipient_email AS recipientEmail,
              message_id AS messageId,
              sg_event_id AS sgEventId,
              detail,
              event_at AS eventAt
       FROM booking_email_events
       WHERE booking_id = ?
         ${range.where ? `AND ${range.where.replace(/^WHERE\\s+/i, '')}` : ''}
       ORDER BY datetime(event_at) ASC, id ASC`
    )
    .all(bookingId, ...range.params);

  const paidAtMs = booking.paidAt ? Date.parse(`${String(booking.paidAt).replace(' ', 'T')}Z`) : NaN;
  let firstDeliveredAt = '';
  let firstOpenedAt = '';
  let firstClickedAt = '';
  let firstBouncedAt = '';
  let firstDeferredAt = '';
  let firstSpamReportedAt = '';
  for (const event of events) {
    const eventName = normalizePaymentLinkEventName(event?.eventName);
    const eventAt = String(event?.eventAt || '');
    if (eventName === 'delivered' && !firstDeliveredAt) firstDeliveredAt = eventAt;
    if (eventName === 'open' && !firstOpenedAt) firstOpenedAt = eventAt;
    if (eventName === 'click' && !firstClickedAt) firstClickedAt = eventAt;
    if (eventName === 'bounce' && !firstBouncedAt) firstBouncedAt = eventAt;
    if (eventName === 'deferred' && !firstDeferredAt) firstDeferredAt = eventAt;
    if (eventName === 'spamreport' && !firstSpamReportedAt) firstSpamReportedAt = eventAt;
  }

  const toMs = (value) => {
    if (!value) return NaN;
    const normalized = String(value).includes('T') ? String(value) : `${String(value).replace(' ', 'T')}Z`;
    return Date.parse(normalized);
  };
  const conversionAfter = (value) => {
    const eventMs = toMs(value);
    if (!Number.isFinite(paidAtMs) || !Number.isFinite(eventMs) || paidAtMs < eventMs) return null;
    return Math.max(0, Math.round((paidAtMs - eventMs) / 1000));
  };

  return res.json({
    events,
    analytics: {
      bookingId,
      startDate: range.from || null,
      endDate: range.to || null,
      paid: String(booking.paymentStatus || '').toLowerCase() === 'paid',
      paidAt: booking.paidAt || null,
      requestedAt: booking.paymentLinkEmailedAt || null,
      firstDeliveredAt: firstDeliveredAt || null,
      firstOpenedAt: firstOpenedAt || null,
      firstClickedAt: firstClickedAt || null,
      firstBouncedAt: firstBouncedAt || null,
      firstDeferredAt: firstDeferredAt || null,
      firstSpamReportedAt: firstSpamReportedAt || null,
      conversionAfterDeliveredSeconds: conversionAfter(firstDeliveredAt),
      conversionAfterOpenedSeconds: conversionAfter(firstOpenedAt),
      conversionAfterClickedSeconds: conversionAfter(firstClickedAt),
    },
  });
});

app.get('/api/admin/analytics/payment-link-conversion', requireAuth, requireAdmin, (_req, res) => {
  const range = buildDateRangeFilter({
    startDate: _req.query?.startDate,
    endDate: _req.query?.endDate,
    sqlColumn: 'payment_link_emailed_at',
  });
  if (range.error) {
    return res.status(400).json({ message: range.error });
  }

  const rows = db
    .prepare(
      `SELECT id,
              payment_link_emailed_at AS emailedAt,
              payment_status AS paymentStatus,
              paid_at AS paidAt
       FROM bookings
       WHERE payment_link_emailed_at IS NOT NULL
         ${range.where ? `AND ${range.where.replace(/^WHERE\s+/i, '')}` : ''}`
    )
    .all(...range.params);

  const eventsByBooking = db
    .prepare(
      `SELECT booking_id AS bookingId, event_name AS eventName
       FROM booking_email_events`
    )
    .all();

  const bucket = new Map();
  for (const row of rows) {
    bucket.set(Number(row.id), {
      paid: String(row.paymentStatus || '').toLowerCase() === 'paid' && Boolean(row.paidAt),
      delivered: false,
      opened: false,
      clicked: false,
      bounced: false,
      deferred: false,
      spamreport: false,
    });
  }
  for (const event of eventsByBooking) {
    const bookingId = Number(event.bookingId);
    const item = bucket.get(bookingId);
    if (!item) continue;
    const eventName = normalizePaymentLinkEventName(event.eventName);
    if (eventName in item) item[eventName] = true;
  }

  const totals = {
    startDate: range.from || null,
    endDate: range.to || null,
    emailedBookings: bucket.size,
    delivered: 0,
    opened: 0,
    clicked: 0,
    bounced: 0,
    deferred: 0,
    spamreport: 0,
    convertedPaid: 0,
    convertedAfterDelivered: 0,
    convertedAfterOpened: 0,
    convertedAfterClicked: 0,
  };
  const exportRows = [];
  for (const entry of bucket.values()) {
    if (entry.delivered) totals.delivered += 1;
    if (entry.opened) totals.opened += 1;
    if (entry.clicked) totals.clicked += 1;
    if (entry.bounced) totals.bounced += 1;
    if (entry.deferred) totals.deferred += 1;
    if (entry.spamreport) totals.spamreport += 1;
    if (entry.paid) totals.convertedPaid += 1;
    if (entry.paid && entry.delivered) totals.convertedAfterDelivered += 1;
    if (entry.paid && entry.opened) totals.convertedAfterOpened += 1;
    if (entry.paid && entry.clicked) totals.convertedAfterClicked += 1;
  }

  for (const row of rows) {
    const bookingId = Number(row.id);
    const event = bucket.get(bookingId) || {};
    exportRows.push({
      bookingId,
      emailedAt: row.emailedAt || '',
      paidAt: row.paidAt || '',
      paid: Boolean(event.paid),
      delivered: Boolean(event.delivered),
      opened: Boolean(event.opened),
      clicked: Boolean(event.clicked),
      bounced: Boolean(event.bounced),
      deferred: Boolean(event.deferred),
      spamreport: Boolean(event.spamreport),
    });
  }

  return res.json({ analytics: totals, rows: exportRows });
});

app.post('/api/bookings/:id/send-payment-link-email', requireAuth, async (req, res) => {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId)) {
    return res.status(400).json({ message: 'invalid booking id' });
  }

  const booking = db
    .prepare(
      `SELECT b.id,
              b.user_id AS userId,
              b.client_name AS clientName,
              b.client_email AS clientEmail,
              u.email AS userEmail,
              b.service_name AS serviceName,
              b.booking_date AS bookingDate,
              b.booking_time AS bookingTime,
              b.status,
              b.payment_status AS paymentStatus,
              b.created_at AS createdAt
       FROM bookings b
       LEFT JOIN users u ON u.id = b.user_id
       WHERE b.id = ?`
    )
    .get(bookingId);

  if (!booking) {
    return res.status(404).json({ message: 'booking not found' });
  }

  if (!canAccessBooking(req.user, booking.userId)) {
    return res.status(403).json({ message: 'forbidden' });
  }

  const service = getServiceByName(booking.serviceName);
  if (!service || service.membershipOnly || booking.paymentStatus === 'paid') {
    return res.status(409).json({ message: 'payment link is not required for this booking' });
  }
  if (booking.status === 'cancelled') {
    return res.status(409).json({ message: 'cannot send payment link for a cancelled booking' });
  }
  if (isHoldExpiredBooking(booking)) {
    return res.status(409).json({ message: 'This booking hold has expired. Please book another slot.' });
  }

  const recipientEmail = String(req.body?.email || booking.clientEmail || booking.userEmail || '')
    .trim()
    .toLowerCase();
  if (!isValidEmail(recipientEmail)) {
    return res.status(400).json({ message: 'valid recipient email is required' });
  }
  console.log('Payment link email recipient resolved:', {
    bookingId,
    requestedEmail: String(req.body?.email || '').trim().toLowerCase(),
    bookingClientEmail: String(booking.clientEmail || '').trim().toLowerCase(),
    userEmail: String(booking.userEmail || '').trim().toLowerCase(),
    selectedRecipient: recipientEmail,
  });

  const paymentLinkUrl = buildBookingPaymentLink(req, booking.id, booking.userId);
  const markEmailDelivery = db.prepare(
    `UPDATE bookings
     SET payment_link_recipient_email = ?,
         payment_link_emailed_at = CASE WHEN ? = 'sent' THEN datetime('now') ELSE payment_link_emailed_at END,
         payment_link_email_status = ?,
         payment_link_email_error = ?
     WHERE id = ?`
  );
  const insertBookingEmailEvent = db.prepare(
    `INSERT INTO booking_email_events (
      booking_id, event_name, recipient_email, message_id, sg_event_id, dedupe_key, detail, event_at, raw_payload, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
  );

  const emailResult = await sendBookingPaymentLinkEmail({
    toEmail: recipientEmail,
    recipientName: booking.clientName || '',
    serviceName: booking.serviceName || '',
    bookingDate: booking.bookingDate || '',
    bookingTime: booking.bookingTime || '',
    paymentLinkUrl,
    bookingId,
    userId: booking.userId,
  });

  if (!emailResult.ok) {
    markEmailDelivery.run(
      recipientEmail,
      'failed',
      'failed',
      String(emailResult.message || 'Unable to send payment link email.').slice(0, 500),
      bookingId
    );
    const eventAt = new Date().toISOString();
    const messageId = String(emailResult.messageId || '');
    const detail = String(emailResult.message || 'Unable to send payment link email.').slice(0, 1000);
    const dedupeKey = buildPaymentLinkEventDedupeKey({
      bookingId,
      eventName: 'request_failed',
      recipient: recipientEmail,
      messageId,
      sgEventId: '',
      eventAt,
      detail,
    });
    insertBookingEmailEvent.run(bookingId, 'request_failed', recipientEmail, messageId, '', dedupeKey, detail, eventAt, null);
    return res.status(emailResult.statusCode || 500).json({ message: emailResult.message || 'Unable to send payment link email.' });
  }

  if (Number(emailResult.statusCode || 0) !== 202) {
    const detail = `Email provider did not confirm 202 acceptance (status: ${Number(emailResult.statusCode || 0) || 'unknown'}).`;
    markEmailDelivery.run(recipientEmail, 'failed', 'failed', detail, bookingId);
    const eventAt = new Date().toISOString();
    const messageId = String(emailResult.messageId || '');
    const dedupeKey = buildPaymentLinkEventDedupeKey({
      bookingId,
      eventName: 'request_failed',
      recipient: recipientEmail,
      messageId,
      sgEventId: '',
      eventAt,
      detail,
    });
    insertBookingEmailEvent.run(bookingId, 'request_failed', recipientEmail, messageId, '', dedupeKey, detail, eventAt, null);
    return res.status(502).json({ message: detail });
  }

  markEmailDelivery.run(recipientEmail, 'sent', 'sent', null,'accepted', 'Send request accepted by Mailgun.', bookingId);
  const acceptedAt = new Date().toISOString();
  const acceptedMessageId = String(emailResult.messageId || '');
  const acceptedDetail = 'Send request accepted by email provider (202).';
  const acceptedDedupeKey = buildPaymentLinkEventDedupeKey({
    bookingId,
    eventName: 'request_accepted',
    recipient: recipientEmail,
    messageId: acceptedMessageId,
    sgEventId: '',
    eventAt: acceptedAt,
    detail: acceptedDetail,
  });
  insertBookingEmailEvent.run(
    bookingId,
    'request_accepted',
    recipientEmail,
    acceptedMessageId,
    '',
    acceptedDedupeKey,
    acceptedDetail,
    acceptedAt,
    null
  );

  return res.status(202).json({
    sent: true,
    paymentLinkUrl,
    messageId: String(emailResult.messageId || ''),
    message: 'Payment email sent successfully.',
  });
});

app.post('/api/webhooks/sendgrid', async (req, res) => {
  const verification = await verifySendGridWebhookSignature(req);
  if (!verification.ok) {
    return res.status(verification.statusCode || 401).json({ message: verification.message || 'Unauthorized webhook signature.' });
  }

  const events = Array.isArray(req.body) ? req.body : [];
  if (!events.length) {
    return res.status(400).json({ message: 'No SendGrid events provided.' });
  }

  const updateDelivery = db.prepare(
    `UPDATE bookings
     SET payment_link_recipient_email = CASE WHEN ? <> '' THEN ? ELSE payment_link_recipient_email END,
         payment_link_delivery_status = ?,
         payment_link_delivery_detail = ?,
         payment_link_email_event = ?,
         payment_link_email_event_at = ?,
         payment_link_email_status = CASE
           WHEN ? IN ('bounce', 'dropped', 'spamreport') THEN 'failed'
           WHEN ? IN ('delivered', 'open', 'click') THEN 'sent'
           ELSE payment_link_email_status
         END,
         payment_link_email_error = CASE
           WHEN ? IN ('bounce', 'dropped', 'spamreport') THEN COALESCE(?, payment_link_email_error)
           ELSE payment_link_email_error
         END
     WHERE id = ?`
  );
  const insertEvent = db.prepare(
    `INSERT OR IGNORE INTO booking_email_events (
      booking_id, event_name, recipient_email, message_id, sg_event_id, dedupe_key, detail, event_at, raw_payload, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
  );

  let updated = 0;
  let stored = 0;
  for (const event of events) {
    const customArgs = event?.custom_args || event?.unique_args || {};
    if (String(customArgs?.context || '').trim() !== 'booking_payment_link') continue;

    const bookingId = Number(customArgs?.bookingId);
    if (!Number.isInteger(bookingId)) continue;

    const eventName = normalizePaymentLinkEventName(event?.event);
    if (!eventName) continue;

    const recipient = String(event?.email || '').trim().toLowerCase();
    const messageId = String(event?.sg_message_id || event?.smtp-id || '').trim();
    const sgEventId = String(event?.sg_event_id || '').trim();
    const eventAt = Number.isFinite(Number(event?.timestamp))
      ? new Date(Number(event.timestamp) * 1000).toISOString()
      : new Date().toISOString();
    const detailParts = [
      String(event?.reason || '').trim(),
      String(event?.response || '').trim(),
      String(event?.status || '').trim(),
      String(event?.url || '').trim(),
    ].filter(Boolean);
    const detail = detailParts.join(' | ').slice(0, 500) || null;
    const dedupeKey = buildPaymentLinkEventDedupeKey({
      bookingId,
      eventName,
      recipient,
      messageId,
      sgEventId,
      eventAt,
      detail,
    });

    const insertResult = insertEvent.run(
      bookingId,
      eventName,
      recipient,
      messageId,
      sgEventId,
      dedupeKey,
      detail,
      eventAt,
      JSON.stringify(event)
    );
    if (Number(insertResult?.changes || 0) > 0) stored += Number(insertResult.changes || 0);

    if (!TRACKED_PAYMENT_LINK_EVENTS.has(eventName)) {
      continue;
    }

    const result = updateDelivery.run(
      recipient,
      recipient,
      eventName,
      detail,
      eventName,
      eventAt,
      eventName,
      eventName,
      eventName,
      detail,
      bookingId
    );
    if (Number(result?.changes || 0) > 0) updated += Number(result.changes || 0);

    if (eventName === 'delivered' || eventName === 'deferred' || eventName === 'bounce') {
      console.log('Payment link delivery webhook event:', {
        bookingId,
        event: eventName,
        recipient,
        messageId,
        detail: detail || '',
        eventAt,
      });
    }
  }

  return res.json({ ok: true, processed: events.length, updated, stored });
});

// Backward-compatible endpoint used by older cached frontend builds.
// We do not have an SMS gateway wired yet, so this returns the link with a clear message
// instead of failing the request.
app.post('/api/bookings/:id/send-payment-link-sms', requireAuth, (req, res) => {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId)) {
    return res.status(400).json({ message: 'invalid booking id' });
  }

  const booking = db
    .prepare(
      `SELECT id, user_id AS userId, service_name AS serviceName, status, payment_status AS paymentStatus, created_at AS createdAt
       FROM bookings
       WHERE id = ?`
    )
    .get(bookingId);

  if (!booking) {
    return res.status(404).json({ message: 'booking not found' });
  }
  if (!canAccessBooking(req.user, booking.userId)) {
    return res.status(403).json({ message: 'forbidden' });
  }

  const service = getServiceByName(booking.serviceName);
  if (!service || service.membershipOnly || booking.paymentStatus === 'paid') {
    return res.status(409).json({ message: 'payment link is not required for this booking' });
  }
  if (booking.status === 'cancelled') {
    return res.status(409).json({ message: 'cannot send payment link for a cancelled booking' });
  }
  if (isHoldExpiredBooking(booking)) {
    return res.status(409).json({ message: 'This booking hold has expired. Please book another slot.' });
  }

  const phoneNumber = String(req.body?.phoneNumber || '').trim();
  if (!phoneNumber) {
    return res.status(400).json({ message: 'phoneNumber is required' });
  }

  const paymentLinkUrl = buildBookingPaymentLink(req, booking.id, booking.userId);
  return res.json({
    sent: false,
    paymentLinkUrl,
    message: 'SMS gateway is not configured yet. Share the copied payment link with the customer, or use email delivery.',
  });
});

app.get('/api/public/payments/booking', (req, res) => {
  const access = verifyPaymentAccessToken(req.query?.token);
  const guestAccess = access ? null : verifyGuestCheckoutAccessToken(req.query?.token);

  if (access && Number.isInteger(access.bookingId) && Number.isInteger(access.userId)) {
    const booking = db
      .prepare(
        `SELECT id, user_id AS userId, booking_group_id AS bookingGroupId, service_name AS serviceName,
                booking_date AS bookingDate, booking_time AS bookingTime, status, payment_status AS paymentStatus,
                payment_reference AS paymentReference, is_topup_session AS isTopUpSession,
                created_at AS createdAt
         FROM bookings
         WHERE id = ?`
      )
      .get(access.bookingId);
    if (!booking || Number(booking.userId) !== access.userId) {
      return res.status(404).json({ message: 'booking not found' });
    }

    const bookingOwner = getUserById(booking.userId);
    const service = getServiceByName(booking.serviceName);
    if (!service) {
      return res.status(400).json({ message: 'Invalid service configured on booking' });
    }

    const groupBookings = booking.bookingGroupId
      ? db
          .prepare(
            `SELECT id, user_id AS userId, booking_group_id AS bookingGroupId, service_name AS serviceName,
                    booking_date AS bookingDate, booking_time AS bookingTime, status, payment_status AS paymentStatus,
                    payment_reference AS paymentReference, is_topup_session AS isTopUpSession,
                    created_at AS createdAt
             FROM bookings
             WHERE booking_group_id = ?
             ORDER BY booking_date, booking_time, id`
          )
          .all(booking.bookingGroupId)
      : [booking];
    const holdMetaEntries = groupBookings.map(applyHoldMeta);
    const holdActiveEntries = holdMetaEntries.filter((entry) => entry.holdActive);
    const holdExpired = holdMetaEntries.some((entry) => entry.holdExpired);
    const holdActive = holdActiveEntries.length > 0;
    const holdRemainingMinutes = holdActive
      ? Math.min(...holdActiveEntries.map((entry) => Number(entry.holdRemainingMinutes || 0)).filter((value) => value > 0))
      : 0;
    const holdExpiresAt = holdActive
      ? holdActiveEntries.map((entry) => entry.holdExpiresAt).filter(Boolean).sort()[0] || ''
      : '';
    const activeBookings = groupBookings.filter((entry) => entry.status !== 'cancelled');
    const payableBookings = activeBookings.filter((entry) => String(entry.paymentStatus || 'unpaid').trim().toLowerCase() !== 'paid');
    const pricingUser = {
      membershipStatus: bookingOwner?.membershipStatus || 'inactive',
      membershipExpiresAt: bookingOwner?.membershipExpiresAt || null,
      membershipStartedAt: bookingOwner?.membershipStartedAt || null,
      mobile: bookingOwner?.mobile || '',
    };
    let summary;
    try {
      if (booking.bookingGroupId) {
        const summaryBookings = payableBookings.length ? payableBookings : activeBookings;
        const payableHydrogenBookings = summaryBookings.filter((entry) => {
          const entryService = getServiceByName(entry.serviceName);
          return String(entryService?.category || '').toUpperCase() === 'HYDROGEN SESSION';
        });
        summary = payableHydrogenBookings.length
          ? buildHydrogenGroupPaymentSummary(summaryBookings, pricingUser)
          : buildAddOnOnlyPaymentSummary(summaryBookings, pricingUser);
      } else {
        summary = {
          serviceName: booking.serviceName,
          amountInr: getEffectiveServicePriceInr(service, pricingUser),
          totalAmountInr: getEffectiveServicePriceInr(service, pricingUser),
          bookingCount: 1,
        };
      }
    } catch (error) {
      return res.status(409).json({ message: error?.message || 'Unable to calculate payment details.' });
    }

    return res.json({
      bookingId: booking.id,
      bookingGroupId: booking.bookingGroupId || '',
      status: booking.status,
      paymentStatus: booking.paymentStatus || 'unpaid',
      customer: {
        name: bookingOwner?.name || '',
        email: bookingOwner?.email || '',
        mobile: bookingOwner?.mobile || '',
      },
      booking: {
        serviceName: summary.serviceName || booking.serviceName,
        bookingDate: booking.bookingDate,
        bookingTime: booking.bookingTime,
      },
      summary,
      hold: {
        active: holdActive,
        expired: holdExpired,
        remainingMinutes: holdRemainingMinutes,
        expiresAt: holdExpiresAt,
        holdMinutes: BOOKING_HOLD_MINUTES,
      },
      keyId: RAZORPAY_KEY_ID,
    });
  }

  if (!guestAccess) {
    return res.status(400).json({ message: 'Invalid or expired payment link' });
  }

  const bookings = loadBookingsByIds(guestAccess.bookingIds);
  if (!bookings.length || bookings.length !== guestAccess.bookingIds.length) {
    return res.status(404).json({ message: 'booking not found' });
  }

  const activeBookings = bookings.filter((entry) => entry.status !== 'cancelled');
  const payableBookings = activeBookings.filter((entry) => String(entry.paymentStatus || 'unpaid').trim().toLowerCase() !== 'paid');
  if (!payableBookings.length) {
    return res.status(409).json({ message: 'All bookings in this package are already paid or cancelled.' });
  }
  if (payableBookings.some((entry) => isHoldExpiredBooking(entry))) {
    return res.status(409).json({ message: 'This booking hold has expired. Please book another slot.' });
  }

  const pricingUser = {
    membershipStatus: 'inactive',
    membershipExpiresAt: null,
    membershipStartedAt: null,
    mobile: guestAccess.guestPhone || '',
  };

  let summary;
  try {
    summary = applyOneUseAdminPhoneDiscountToSummary(
      payableBookings,
      pricingUser,
      buildAggregatePaymentSummary(payableBookings, pricingUser)
    );
  } catch (error) {
    return res.status(409).json({ message: error?.message || 'Unable to calculate payment details.' });
  }

  const firstBooking = payableBookings[0] || bookings[0];
  return res.json({
    bookingId: Number(firstBooking.id || 0),
    bookingIds: bookings.map((entry) => Number(entry.id)).filter((id) => Number.isInteger(id) && id > 0),
    bookingGroupId: '',
    status: firstBooking.status || 'pending',
    paymentStatus: firstBooking.paymentStatus || 'unpaid',
    customer: {
      name: guestAccess.guestName || firstBooking.guestName || '',
      email: guestAccess.guestEmail || firstBooking.guestEmail || '',
      mobile: guestAccess.guestPhone || firstBooking.guestPhone || '',
    },
    booking: {
      serviceName: summary.units?.[0]?.label || firstBooking.serviceName,
      bookingDate: firstBooking.bookingDate,
      bookingTime: firstBooking.bookingTime,
      guestName: guestAccess.guestName || firstBooking.guestName || '',
      guestEmail: guestAccess.guestEmail || firstBooking.guestEmail || '',
      guestPhone: guestAccess.guestPhone || firstBooking.guestPhone || '',
    },
    bookings: bookings.map((entry) => ({
      id: entry.id,
      serviceName: entry.serviceName,
      bookingDate: entry.bookingDate,
      bookingTime: entry.bookingTime,
      guestName: entry.guestName || '',
      guestEmail: entry.guestEmail || '',
      guestPhone: entry.guestPhone || '',
    })),
    summary,
    hold: {
      active: false,
      expired: false,
      remainingMinutes: 0,
      expiresAt: '',
      holdMinutes: BOOKING_HOLD_MINUTES,
    },
    keyId: RAZORPAY_KEY_ID,
  });
});

app.get('/api/public/guest/bookings', (req, res) => {
  const guestAccess = verifyGuestCheckoutAccessToken(req.query?.token);
  if (!guestAccess) {
    return res.status(400).json({ message: 'Invalid or expired guest session' });
  }

  const bookings = loadBookingsByIds(guestAccess.bookingIds);
  if (!bookings.length || bookings.length !== guestAccess.bookingIds.length) {
    return res.status(404).json({ message: 'booking not found' });
  }

  const sortedBookings = [...bookings].sort((a, b) => {
    const aKey = `${String(a.bookingDate || '')}T${String(a.bookingTime || '')}`;
    const bKey = `${String(b.bookingDate || '')}T${String(b.bookingTime || '')}`;
    if (aKey !== bKey) return aKey.localeCompare(bKey);
    return Number(a.id || 0) - Number(b.id || 0);
  });

  const responseBookings = sortedBookings.map((booking) => ({
    ...booking,
    bookingType: booking.bookingType || 'guest',
    clientName: booking.guestName || guestAccess.guestName || '',
    clientEmail: booking.guestEmail || guestAccess.guestEmail || '',
    clientMobile: booking.guestPhone || guestAccess.guestPhone || '',
    guestName: booking.guestName || guestAccess.guestName || '',
    guestEmail: booking.guestEmail || guestAccess.guestEmail || '',
    guestPhone: booking.guestPhone || guestAccess.guestPhone || '',
  }));

  return res.json({
    bookings: responseBookings,
    guest: {
      name: guestAccess.guestName || responseBookings[0]?.guestName || '',
      email: guestAccess.guestEmail || responseBookings[0]?.guestEmail || '',
      phone: guestAccess.guestPhone || responseBookings[0]?.guestPhone || '',
    },
  });
});

app.put('/api/public/guest/bookings/:id', (req, res) => {
  const guestAccess = verifyGuestCheckoutAccessToken(req.body?.token || req.query?.token);
  const bookingId = Number(req.params.id);
  if (!guestAccess || !Number.isInteger(bookingId) || !guestAccess.bookingIds.map(Number).includes(bookingId)) {
    return res.status(403).json({ message: 'Invalid or expired guest session' });
  }

  const existing = db
    .prepare(
      `SELECT id, status, service_name AS serviceName, booking_date AS bookingDate,
              booking_time AS bookingTime, notes, reschedule_count AS rescheduleCount,
              guest_phone AS guestPhone
       FROM bookings WHERE id = ? AND booking_type = 'guest'`
    )
    .get(bookingId);
  if (!existing) return res.status(404).json({ message: 'booking not found' });
  const existingStatus = String(existing.status || '').trim().toLowerCase();
  if (['completed', 'cancelled'].includes(existingStatus)) {
    return res.status(409).json({ message: 'Completed or cancelled bookings cannot be edited.' });
  }

  const bookingDate = String(req.body?.bookingDate || '').trim();
  const bookingTime = normalizeSlotStartTime(String(req.body?.bookingTime || '').trim());
  const selectedDate = new Date(`${bookingDate}T00:00:00`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bookingDate) || Number.isNaN(selectedDate.getTime())) {
    return res.status(400).json({ message: 'bookingDate is invalid' });
  }
  if (selectedDate < new Date(new Date().setHours(0, 0, 0, 0))) {
    return res.status(400).json({ message: 'bookingDate cannot be in the past' });
  }
  if (!bookingTime) return res.status(400).json({ message: 'bookingTime must be one of the allowed 1-hour slots' });
  if (isBookingSlotInPast(bookingDate, bookingTime)) {
    return res.status(400).json({ message: 'bookingTime cannot be in the past for the selected date' });
  }

  const changedSlot = bookingDate !== String(existing.bookingDate || '') || bookingTime !== normalizeSlotStartTime(existing.bookingTime);
  if (changedSlot && existingStatus !== 'schedule_later') {
    const currentTime = normalizeSlotStartTime(String(existing.bookingTime || '').trim()) || String(existing.bookingTime || '').trim();
    const slotStart = new Date(`${String(existing.bookingDate || '').trim()}T${currentTime}:00`).getTime();
    if (!Number.isFinite(slotStart) || Date.now() > slotStart - 12 * 60 * 60 * 1000) {
      return res.status(409).json({ message: 'Reschedule is allowed only up to 12 hours before slot start time.' });
    }
  }

  const phone = String(req.body?.customerPhone || existing.guestPhone || guestAccess.guestPhone || '').replace(/\D+/g, '');
  if (phone && !/^[6-9]\d{9}$/.test(phone)) {
    return res.status(400).json({ message: 'Contact number must be exactly 10 digits.' });
  }
  const nextNotes = String(req.body?.notes || '').trim();
  db.prepare(
    `UPDATE bookings
     SET booking_date = ?, booking_time = ?, notes = ?,
         guest_phone = CASE WHEN ? <> '' THEN ? ELSE guest_phone END,
         client_phone = CASE WHEN ? <> '' THEN ? ELSE client_phone END,
         reschedule_count = CASE WHEN ? = 1 AND ? <> 'schedule_later' THEN COALESCE(reschedule_count, 0) + 1 ELSE reschedule_count END
     WHERE id = ?`
  ).run(
    bookingDate, bookingTime, nextNotes,
    phone, phone, phone, phone,
    changedSlot ? 1 : 0, existingStatus,
    bookingId
  );
  const booking = db.prepare(
    `SELECT id, service_name AS serviceName, booking_date AS bookingDate, booking_time AS bookingTime,
            status, notes, guest_phone AS guestPhone FROM bookings WHERE id = ?`
  ).get(bookingId);
  return res.json({ booking });
});

app.patch('/api/public/guest/bookings/:id/status', (req, res) => {
  const guestAccess = verifyGuestCheckoutAccessToken(req.body?.token || req.query?.token);
  const bookingId = Number(req.params.id);
  const status = normalizeBookingStatus(req.body?.status);
  if (!guestAccess || !Number.isInteger(bookingId) || !guestAccess.bookingIds.map(Number).includes(bookingId)) {
    return res.status(403).json({ message: 'Invalid or expired guest session' });
  }
  if (!['cancelled', 'schedule_later'].includes(status)) {
    return res.status(403).json({ message: 'Guest sessions can only be cancelled or moved to Schedule Later.' });
  }

  const existing = db
    .prepare(
      `SELECT id, status, payment_status AS paymentStatus, booking_date AS bookingDate,
              booking_time AS bookingTime, notes
       FROM bookings WHERE id = ? AND booking_type = 'guest'`
    )
    .get(bookingId);
  if (!existing) return res.status(404).json({ message: 'booking not found' });

  const existingStatus = String(existing.status || '').trim().toLowerCase();
  if (['completed', 'cancelled'].includes(existingStatus)) {
    return res.status(409).json({ message: 'Completed or cancelled bookings cannot be changed.' });
  }
  if (status === 'schedule_later') {
    if (existingStatus === 'schedule_later') {
      return res.status(409).json({ message: 'This session is already waiting to be scheduled.' });
    }
    if (!['booked', 'confirmed'].includes(existingStatus)) {
      return res.status(409).json({ message: 'Only booked sessions can be moved to Schedule Later.' });
    }
    if (String(existing.paymentStatus || '').trim().toLowerCase() !== 'paid') {
      return res.status(409).json({ message: 'Only paid bookings can be moved to Schedule Later.' });
    }
    const normalizedTime = normalizeSlotStartTime(String(existing.bookingTime || '').trim()) || String(existing.bookingTime || '').trim();
    const slotStart = new Date(`${String(existing.bookingDate || '').trim()}T${normalizedTime}:00`).getTime();
    if (!Number.isFinite(slotStart) || Date.now() > slotStart - 12 * 60 * 60 * 1000) {
      return res.status(409).json({ message: 'Schedule Later can be used only up to 12 hours before slot start.' });
    }
    if (String(existing.notes || '').toLowerCase().includes('moved to schedule later')) {
      return res.status(409).json({ message: 'Schedule Later can be used only once for this session.' });
    }
    const note = `Moved to Schedule Later by user from ${existing.bookingDate} ${existing.bookingTime}`;
    db.prepare('UPDATE bookings SET status = ?, notes = ? WHERE id = ?')
      .run(status, [String(existing.notes || '').trim(), note].filter(Boolean).join('\n'), bookingId);
  } else {
    db.prepare('UPDATE bookings SET status = ? WHERE id = ?').run(status, bookingId);
  }
  return res.status(204).send();
});

// Guest Checkout Endpoint
// Allows unauthenticated users to start checkout with basic info
app.post('/api/guest/checkout', async (req, res) => {
  const { guestName, guestEmail, guestPhone, bookings, couponCode } = req.body;

  // Validate guest information
  if (!guestName || typeof guestName !== 'string' || !isValidPersonName(guestName)) {
    return res.status(400).json({ message: 'Valid guest name (letters and spaces only, 2-80 characters) is required' });
  }

  if (!guestEmail || typeof guestEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmail.trim())) {
    return res.status(400).json({ message: 'Valid guest email is required' });
  }

  const rawGuestPhone = typeof guestPhone === 'string' ? guestPhone.trim() : '';
  const digitsOnlyGuestPhone = rawGuestPhone.replace(/\D+/g, '');
  const normalizedGuestPhone = rawGuestPhone.startsWith('+91') && digitsOnlyGuestPhone.length === 12
    ? digitsOnlyGuestPhone.slice(2)
    : rawGuestPhone;
  const isValidIndia10 = /^[6-9]\d{9}$/.test(normalizedGuestPhone);
  const isValidE164 = /^\+[1-9]\d{6,14}$/.test(normalizedGuestPhone) && !normalizedGuestPhone.startsWith('+91');
  if (!normalizedGuestPhone || (!isValidIndia10 && !isValidE164)) {
    return res.status(400).json({ message: 'Valid 10-digit guest phone number is required' });
  }

  if (!Array.isArray(bookings) || bookings.length === 0) {
    return res.status(400).json({ message: 'At least one booking is required' });
  }

  // Validate each booking and create provisional records
  const createdBookings = [];
  const errors = [];
  const guestUserId = ensureGuestBookingOwnerUser();

  try {
    for (const booking of bookings) {
      const { serviceName, bookingDate, bookingTime, addOnService } = booking;

      if (!serviceName || !bookingDate || !bookingTime) {
        errors.push('Invalid booking details: service, date, and time required');
        continue;
      }

      const selectedDate = new Date(`${bookingDate}T00:00:00`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(bookingDate).trim()) || Number.isNaN(selectedDate.getTime())) {
        errors.push(`Invalid booking date: ${bookingDate}`);
        continue;
      }
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (selectedDate < today) {
        errors.push(`Booking date cannot be in the past: ${bookingDate}`);
        continue;
      }
      const normalizedTime = normalizeSlotStartTime(bookingTime);
      if (!normalizedTime) {
        errors.push(`Invalid booking time: ${bookingTime}`);
        continue;
      }
      if (isBookingSlotInPast(bookingDate, normalizedTime)) {
        errors.push(`Booking time cannot be in the past: ${bookingDate} ${bookingTime}`);
        continue;
      }

      // Validate service exists
      const service = getServiceByName(serviceName);
      if (!service) {
        errors.push(`Service not found: ${serviceName}`);
        continue;
      }
      const bookingGroupId = String(booking.bookingGroupId || booking.booking_group_id || '').trim() || null;

      if (String(service.category || '').toUpperCase() === 'HYDROGEN SESSION') {
        const duplicateHydrogenTimeSlot = findHydrogenDuplicateTimeSlotConflict(guestUserId, [
          { bookingDate, bookingTime: normalizedTime },
        ]);
        if (duplicateHydrogenTimeSlot) {
          errors.push(`You already have a Hydrogen Session booked on ${bookingDate} at ${normalizedTime}`);
          continue;
        }
      }

      // Check slot availability
      const slotLookupNames = getServiceLookupNames(service.name);
      const slotPlaceholders = slotLookupNames.map(() => '?').join(', ');
      const slotCheck = db
        .prepare(
          `SELECT COUNT(*) as total FROM bookings
           WHERE LOWER(TRIM(service_name, ' ' || char(9) || char(10) || char(13))) IN (${slotPlaceholders})
             AND booking_date = ? AND booking_time = ? 
             AND status IN ('booked', 'confirmed') AND payment_status = 'paid'`
        )
        .get(...slotLookupNames, bookingDate, normalizedTime);

      if (Number(slotCheck.total || 0) >= getSlotCapacityForServiceName(service.name)) {
        errors.push(`Slot full for ${service.name} on ${bookingDate} at ${normalizedTime}`);
        continue;
      }

      const now = new Date().toISOString();

      const insertResult = db.prepare(
        `INSERT INTO bookings (
          user_id, booking_group_id, client_name, client_email, client_phone, service_name,
          booking_date, booking_time, assigned_staff, status, payment_status,
          is_topup_session, reschedule_count, notes, guest_name, guest_email, guest_phone,
          booking_type, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        guestUserId,
        bookingGroupId,
        guestName.trim(),
        guestEmail.trim(),
        guestPhone.trim(),
        service.name,
        bookingDate,
        normalizedTime,
        'pending',
        'pending',
        'unpaid',
        0,
        0,
        '',
        guestName.trim(),
        guestEmail.trim(),
        guestPhone.trim(),
        'guest',
        now
      );

      const bookingId = Number(insertResult.lastInsertRowid);
      createdBookings.push({ id: bookingId, bookingGroupId, serviceName, bookingDate, bookingTime });
    }

    if (errors.length > 0 && createdBookings.length === 0) {
      return res.status(400).json({ message: errors[0] });
    }

    if (createdBookings.length === 0) {
      return res.status(400).json({ message: 'No valid bookings to create' });
    }

    const pricingBookings = db
      .prepare(
        `SELECT id,
                user_id AS userId,
                booking_group_id AS bookingGroupId,
                service_name AS serviceName,
                booking_date AS bookingDate,
                booking_time AS bookingTime,
                status,
                payment_status AS paymentStatus,
                payment_reference AS paymentReference,
                is_topup_session AS isTopUpSession,
                created_at AS createdAt
         FROM bookings
         WHERE id IN (${createdBookings.map(() => '?').join(', ')})
         ORDER BY booking_date, booking_time, id`
      )
      .all(...createdBookings.map((b) => b.id));

    const guestPricingUser = {
      membershipStatus: 'inactive',
      membershipExpiresAt: null,
      membershipStartedAt: null,
      mobile: guestPhone.trim(),
    };
    const pricingSummary = finalizeSummaryWithGst(buildAggregatePaymentSummary(pricingBookings, guestPricingUser));
    let guestCouponPreview = null;
    if (String(couponCode || '').trim()) {
      const couponResult = validateCouponForUser({
        code: couponCode,
        userId: null,
        appliesTo: 'services',
        portal: 'booking',
        subtotalAmountPaise: Math.round(Number(pricingSummary.totalAmountInr || 0) * 100),
        singleBookingAmountPaise: getSingleBookingCouponBasePaise(pricingSummary),
      });
      if (couponResult.error) {
        db.prepare(`DELETE FROM bookings WHERE id IN (${createdBookings.map(() => '?').join(', ')})`).run(...createdBookings.map((booking) => booking.id));
        return res.status(400).json({ message: couponResult.error });
      }
      guestCouponPreview = serializeCouponPreview(couponResult);
    }

    // Generate payment token for guest after coupon validation succeeds.
    const paymentToken = createGuestCheckoutAccessToken({
      guestEmail: guestEmail.trim(),
      guestPhone: guestPhone.trim(),
      guestName: guestName.trim(),
      bookingIds: createdBookings.map((b) => b.id),
      couponCode: String(couponCode || '').trim(),
    });

    if (!paymentToken) {
      return res.status(500).json({ message: 'Unable to prepare guest payment token' });
    }

    res.json({
      success: true,
      paymentToken,
      summary: {
        totalAmountInr: Number(pricingSummary.totalAmountInr || 0),
        subtotalAmountInr: Number(pricingSummary.subtotalAmountInr || 0),
        gstAmountInr: Number(pricingSummary.gstAmountInr || 0),
        bookingCount: Number(pricingSummary.bookingCount || createdBookings.length),
        guestName: guestName.trim(),
        guestEmail: guestEmail.trim(),
        guestPhone: guestPhone.trim(),
        items: (Array.isArray(pricingSummary.units) ? pricingSummary.units : []).map((unit) => ({
          serviceName: unit.label || 'Booking',
          bookingDate: '',
          bookingTime: '',
          amountInr: Number(unit.amountInr || 0),
          bookingCount: Number(unit.bookingCount || 0),
        })),
        units: pricingSummary.units || [],
        coupon: guestCouponPreview,
      },
    });
  } catch (error) {
    console.error('Guest checkout error:', error);
    return res.status(500).json({ message: 'Unable to process guest checkout' });
  }
});

app.post('/api/public/payments/create-order', async (req, res) => {
  if (!razorpay) {
    return res.status(503).json({ message: RAZORPAY_UNAVAILABLE_MESSAGE });
  }

  const access = verifyPaymentAccessToken(req.body?.token);
  const guestAccess = access ? null : verifyGuestCheckoutAccessToken(req.body?.token);

  const paymentContext = (() => {
    if (access && Number.isInteger(access.bookingId) && Number.isInteger(access.userId)) {
      const booking = db
        .prepare(
          `SELECT id, user_id AS userId, booking_group_id AS bookingGroupId, status, payment_status AS paymentStatus,
                  payment_reference AS paymentReference, is_topup_session AS isTopUpSession,
                  service_name AS serviceName, booking_date AS bookingDate, booking_time AS bookingTime,
                  created_at AS createdAt
           FROM bookings
           WHERE id = ?`
        )
        .get(access.bookingId);
      if (!booking || Number(booking.userId) !== access.userId) {
        return null;
      }
      const bookingOwner = getUserById(booking.userId);
      const service = getServiceByName(booking.serviceName);
      if (!service) return null;
      const groupBookings = booking.bookingGroupId
        ? db
            .prepare(
              `SELECT id, user_id AS userId, booking_group_id AS bookingGroupId, service_name AS serviceName,
                      booking_date AS bookingDate, booking_time AS bookingTime, status, payment_status AS paymentStatus,
                      payment_reference AS paymentReference, is_topup_session AS isTopUpSession
               FROM bookings
               WHERE booking_group_id = ?
               ORDER BY booking_date, booking_time, id`
            )
            .all(booking.bookingGroupId)
        : [];
      const payableBookings = booking.bookingGroupId
        ? groupBookings.filter((entry) => entry.status !== 'cancelled' && entry.paymentStatus !== 'paid')
        : [booking];
      if (!payableBookings.length) return null;
      if (payableBookings.some((entry) => isHoldExpiredBooking(entry))) return null;
      const pricingUser = {
        membershipStatus: bookingOwner?.membershipStatus || 'inactive',
        membershipExpiresAt: bookingOwner?.membershipExpiresAt || null,
        membershipStartedAt: bookingOwner?.membershipStartedAt || null,
        mobile: bookingOwner?.mobile || '',
      };
      return {
        kind: 'user',
        booking,
        bookingOwner,
        service,
        payableBookings,
        pricingUser,
      };
    }

    if (!guestAccess) return null;
    const bookings = loadBookingsByIds(guestAccess.bookingIds);
    if (!bookings.length || bookings.length !== guestAccess.bookingIds.length) return null;
    const activeBookings = bookings.filter((entry) => entry.status !== 'cancelled');
    const payableBookings = activeBookings.filter((entry) => String(entry.paymentStatus || 'unpaid').trim().toLowerCase() !== 'paid');
    if (!payableBookings.length) return null;
    if (payableBookings.some((entry) => isHoldExpiredBooking(entry))) return null;
    return {
      kind: 'guest',
      booking: activeBookings[0] || bookings[0],
      bookings,
      payableBookings,
      pricingUser: {
        membershipStatus: 'inactive',
        membershipExpiresAt: null,
        membershipStartedAt: null,
        mobile: guestAccess.guestPhone || '',
      },
      guestAccess,
    };
  })();

  if (!paymentContext) {
    return res.status(400).json({ message: 'Invalid or expired payment link' });
  }

  let paymentSummary;
  try {
    if (paymentContext.kind === 'user') {
      const { booking, bookingOwner, service, payableBookings, pricingUser } = paymentContext;
      if (booking.bookingGroupId) {
        const payableHydrogenBookings = payableBookings.filter((entry) => {
          const entryService = getServiceByName(entry.serviceName);
          return String(entryService?.category || '').toUpperCase() === 'HYDROGEN SESSION';
        });
        paymentSummary = payableHydrogenBookings.length
          ? buildHydrogenGroupPaymentSummary(payableBookings, pricingUser)
          : buildAddOnOnlyPaymentSummary(payableBookings, pricingUser);
      } else {
        paymentSummary = {
          serviceName: booking.serviceName,
          amountInr: getEffectiveServicePriceInr(service, pricingUser),
          totalAmountInr: getEffectiveServicePriceInr(service, pricingUser),
          bookingCount: 1,
        };
      }
      paymentContext.bookingOwner = bookingOwner;
    } else {
      paymentSummary = applyOneUseAdminPhoneDiscountToSummary(
        paymentContext.payableBookings,
        paymentContext.pricingUser,
        buildAggregatePaymentSummary(paymentContext.payableBookings, paymentContext.pricingUser)
      );
    }
    paymentSummary = finalizeSummaryWithGst(paymentSummary);
  } catch (error) {
    return res.status(409).json({ message: error?.message || 'Unable to calculate payment total for this booking.' });
  }

  let guestCouponResult = null;
  if (paymentContext.kind === 'guest' && paymentContext.guestAccess?.couponCode) {
    guestCouponResult = validateCouponForUser({
      code: paymentContext.guestAccess.couponCode,
      userId: null,
      appliesTo: 'services',
      portal: 'booking',
      subtotalAmountPaise: Math.round(Number(paymentSummary.totalAmountInr || 0) * 100),
      singleBookingAmountPaise: getSingleBookingCouponBasePaise(paymentSummary),
    });
    if (guestCouponResult.error) {
      return res.status(400).json({ message: guestCouponResult.error });
    }
  }

  const payableTotalInr = guestCouponResult
    ? Number(guestCouponResult.finalAmountPaise || 0) / 100
    : Number(paymentSummary.totalAmountInr || 0);
  const amountInPaise = Math.max(0, Math.round(payableTotalInr * 100));

  try {
    if (amountInPaise <= 0) {
      if (paymentContext.kind === 'user') {
        const { booking, payableBookings } = paymentContext;
        if (booking.bookingGroupId) {
          db.prepare(
            `UPDATE bookings
             SET payment_status = 'paid',
                 paid_at = CASE WHEN paid_at IS NULL THEN datetime('now') ELSE paid_at END,
                 paid_amount_paise = 0,
                 status = CASE WHEN status = 'pending' THEN 'booked' ELSE status END
             WHERE booking_group_id = ?
               AND status <> 'cancelled'
               AND payment_status <> 'paid'`
          ).run(booking.bookingGroupId);
          payableBookings.forEach((b) => {
            void sendWhatsAppBookingConfirmation(b.id).catch((err) => {
              console.error('[WhatsApp] Group booking confirmation error:', err?.message || err);
            });
            void sendBookingConfirmationEmail(b.id).catch((err) => {
              console.error('[Email] Group booking confirmation error:', err?.message || err);
            });
          });
        } else {
          db.prepare(
            `UPDATE bookings
             SET payment_status = 'paid',
                 paid_at = CASE WHEN paid_at IS NULL THEN datetime('now') ELSE paid_at END,
                 paid_amount_paise = 0,
                 status = CASE WHEN status = 'pending' THEN 'booked' ELSE status END
             WHERE id = ?`
          ).run(booking.id);
          void sendWhatsAppBookingConfirmation(booking.id).catch((err) => {
            console.error('[WhatsApp] Booking confirmation error:', err?.message || err);
          });
          void sendBookingConfirmationEmail(booking.id).catch((err) => {
            console.error('[Email] Booking confirmation error:', err?.message || err);
          });
        }
        return res.json({
          paid: true,
          bookingId: booking.id,
          bookingCount: Number(paymentSummary.bookingCount || payableBookings.length || 1),
          summary: paymentSummary,
        });
      }

      for (const booking of paymentContext.payableBookings) {
        db.prepare(
          `UPDATE bookings
           SET payment_status = 'paid',
               paid_at = CASE WHEN paid_at IS NULL THEN datetime('now') ELSE paid_at END,
               paid_amount_paise = 0,
               status = CASE WHEN status = 'pending' THEN 'booked' ELSE status END
           WHERE id = ?
             AND status <> 'cancelled'
             AND payment_status <> 'paid'`
        ).run(booking.id);
        void sendWhatsAppBookingConfirmation(booking.id).catch((err) => {
          console.error('[WhatsApp] Guest booking confirmation error:', err?.message || err);
        });
        void sendBookingConfirmationEmail(booking.id).catch((err) => {
          console.error('[Email] Guest booking confirmation error:', err?.message || err);
        });
      }
      return res.json({
        paid: true,
        bookingId: Number(paymentContext.payableBookings[0]?.id || paymentContext.bookings[0]?.id || 0),
        bookingIds: paymentContext.payableBookings.map((booking) => Number(booking.id)).filter((id) => Number.isInteger(id) && id > 0),
        bookingCount: Number(paymentSummary.bookingCount || paymentContext.payableBookings.length || 1),
        summary: paymentSummary,
      });
    }

    const booking = paymentContext.booking;
    const bookingOwner = paymentContext.bookingOwner;
    const order = await razorpay.orders.create({
      amount: amountInPaise,
      currency: 'INR',
      receipt: buildRazorpayReceipt(
        booking.bookingGroupId ? 'bkgroup' : paymentContext.kind === 'guest' ? 'guest' : 'booking',
        booking.bookingGroupId || booking.id
      ),
      notes: paymentContext.kind === 'guest'
        ? {
            bookingIds: paymentContext.payableBookings.map((entry) => String(entry.id)).join(','),
            guestEmail: paymentContext.guestAccess?.guestEmail || '',
            guestPhone: paymentContext.guestAccess?.guestPhone || '',
            couponCode: paymentContext.guestAccess?.couponCode || '',
          }
        : {
            bookingId: String(booking.id),
            userId: String(booking.userId),
            bookingGroupId: String(booking.bookingGroupId || ''),
          },
    });

    if (paymentContext.kind === 'user') {
      const { payableBookings } = paymentContext;
      if (booking.bookingGroupId) {
        setPaymentAmountForBookings(payableBookings, amountInPaise);
        db.prepare(
          `UPDATE bookings
           SET payment_status = CASE WHEN payment_status = 'unpaid' THEN 'payment_pending' ELSE payment_status END,
               payment_order_id = ?
           WHERE booking_group_id = ?
             AND status <> 'cancelled'
             AND payment_status <> 'paid'`
        ).run(order.id, booking.bookingGroupId);
      } else {
        setPaymentAmountForBookings([booking], amountInPaise);
        db.prepare(
          `UPDATE bookings
           SET payment_status = CASE WHEN payment_status = 'unpaid' THEN 'payment_pending' ELSE payment_status END,
               payment_order_id = ?
           WHERE id = ?`
        ).run(order.id, booking.id);
      }
    } else {
      setPaymentAmountForBookings(paymentContext.payableBookings, amountInPaise);
      db.prepare(
        `UPDATE bookings
         SET payment_status = CASE WHEN payment_status = 'unpaid' THEN 'payment_pending' ELSE payment_status END,
             payment_order_id = ?
         WHERE id = ?
           AND status <> 'cancelled'
           AND payment_status <> 'paid'`
      );
      for (const guestBooking of paymentContext.payableBookings) {
        db.prepare(
          `UPDATE bookings
           SET payment_status = CASE WHEN payment_status = 'unpaid' THEN 'payment_pending' ELSE payment_status END,
               payment_order_id = ?
           WHERE id = ?
             AND status <> 'cancelled'
             AND payment_status <> 'paid'`
        ).run(order.id, guestBooking.id);
      }
    }

    return res.json({
      keyId: RAZORPAY_KEY_ID,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      bookingId: Number(booking.id || 0),
      bookingIds: paymentContext.kind === 'guest'
        ? paymentContext.payableBookings.map((entry) => Number(entry.id)).filter((id) => Number.isInteger(id) && id > 0)
        : undefined,
      bookingCount: Number(paymentSummary.bookingCount || paymentContext.payableBookings?.length || 1),
      summary: paymentSummary,
      booking: {
        serviceName: paymentSummary.serviceName || booking.serviceName,
        bookingDate: booking.bookingDate,
        bookingTime: booking.bookingTime,
        amountInr: Number(paymentSummary.payableAmountInr || paymentSummary.totalAmountInr || 0),
        guestName: paymentContext.kind === 'guest' ? paymentContext.guestAccess?.guestName || '' : '',
        guestEmail: paymentContext.kind === 'guest' ? paymentContext.guestAccess?.guestEmail || '' : '',
        guestPhone: paymentContext.kind === 'guest' ? paymentContext.guestAccess?.guestPhone || '' : '',
      },
      customer: paymentContext.kind === 'guest'
        ? {
            name: paymentContext.guestAccess?.guestName || '',
            email: paymentContext.guestAccess?.guestEmail || '',
            mobile: paymentContext.guestAccess?.guestPhone || '',
          }
        : {
            name: bookingOwner?.name || '',
            email: bookingOwner?.email || '',
          },
    });
  } catch (error) {
    console.error('Razorpay public booking order create failed:', getRazorpayOrderErrorMessage(error, 'Unable to create Razorpay order'));
    return res.status(500).json({ message: getRazorpayOrderErrorMessage(error, 'Unable to create Razorpay order') });
  }
});

app.post('/api/public/payments/verify', async (req, res) => {
  const access = verifyPaymentAccessToken(req.body?.token);
  const guestAccess = access ? null : verifyGuestCheckoutAccessToken(req.body?.token);
  const razorpayOrderId = String(req.body?.razorpay_order_id || '');
  const razorpayPaymentId = String(req.body?.razorpay_payment_id || '');
  const razorpaySignature = String(req.body?.razorpay_signature || '');

  if (!razorpay || !RAZORPAY_KEY_SECRET) {
    return res.status(503).json({ message: RAZORPAY_UNAVAILABLE_MESSAGE });
  }

  if ((!access && !guestAccess) || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    return res.status(400).json({ message: 'Invalid payment verification payload' });
  }

  const expectedSignature = crypto
    .createHmac('sha256', RAZORPAY_KEY_SECRET)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');

  if (expectedSignature !== razorpaySignature) {
    return res.status(400).json({ message: 'Invalid payment signature' });
  }

  const paymentMethod = await getRazorpayPaymentMethod(razorpayPaymentId);

  if (access && Number.isInteger(access.bookingId) && Number.isInteger(access.userId)) {
    const booking = db
      .prepare(
        'SELECT id, user_id AS userId, booking_group_id AS bookingGroupId, payment_order_id AS paymentOrderId FROM bookings WHERE id = ?'
      )
      .get(access.bookingId);

    if (!booking || Number(booking.userId) !== access.userId) {
      return res.status(404).json({ message: 'booking not found' });
    }

    if (booking.paymentOrderId && booking.paymentOrderId !== razorpayOrderId) {
      return res.status(400).json({ message: 'Order mismatch' });
    }

    if (booking.bookingGroupId) {
      const groupBookings = db
        .prepare(
          `SELECT id
           FROM bookings
           WHERE booking_group_id = ?
             AND status <> 'cancelled'
             AND payment_status <> 'paid'`
        )
        .all(booking.bookingGroupId);

      db.prepare(
        `UPDATE bookings
         SET payment_status = 'paid',
             paid_at = CASE WHEN paid_at IS NULL THEN datetime('now') ELSE paid_at END,
             payment_order_id = CASE WHEN ? <> '' THEN ? ELSE payment_order_id END,
             payment_reference = CASE WHEN ? <> '' THEN ? ELSE payment_reference END,
             payment_method = CASE WHEN ? <> '' THEN ? ELSE payment_method END,
             status = CASE WHEN status = 'pending' THEN 'booked' ELSE status END
         WHERE booking_group_id = ?
           AND status <> 'cancelled'
           AND payment_status <> 'paid'`
      ).run(razorpayOrderId, razorpayOrderId, razorpayPaymentId, razorpayPaymentId, paymentMethod, paymentMethod, booking.bookingGroupId);

      return res.json({ bookingId: access.bookingId, paid: true, bookingCount: groupBookings.length });
    }

    markBookingPaid(access.bookingId, razorpayOrderId, razorpayPaymentId, paymentMethod);
    return res.json({ bookingId: access.bookingId, paid: true });
  }

  const guestBookings = loadBookingsByIds(guestAccess.bookingIds);
  if (!guestBookings.length || guestBookings.length !== guestAccess.bookingIds.length) {
    return res.status(404).json({ message: 'booking not found' });
  }
  if (guestBookings.some((booking) => booking.paymentOrderId && booking.paymentOrderId !== razorpayOrderId)) {
    return res.status(400).json({ message: 'Order mismatch' });
  }

  const payableGuestBookings = guestBookings.filter(
    (booking) => booking.status !== 'cancelled' && String(booking.paymentStatus || '').trim().toLowerCase() !== 'paid'
  );
  if (!payableGuestBookings.length) {
    return res.status(409).json({ message: 'All bookings in this package are already paid or cancelled.' });
  }

  db.transaction(() => {
    for (const booking of payableGuestBookings) {
      db.prepare(
        `UPDATE bookings
         SET payment_status = 'paid',
             paid_at = CASE WHEN paid_at IS NULL THEN datetime('now') ELSE paid_at END,
             payment_order_id = CASE WHEN ? <> '' THEN ? ELSE payment_order_id END,
             payment_reference = CASE WHEN ? <> '' THEN ? ELSE payment_reference END,
             payment_method = CASE WHEN ? <> '' THEN ? ELSE payment_method END,
             status = CASE WHEN status = 'pending' THEN 'booked' ELSE status END
         WHERE id = ?
           AND status <> 'cancelled'
           AND payment_status <> 'paid'`
      ).run(razorpayOrderId, razorpayOrderId, razorpayPaymentId, razorpayPaymentId, paymentMethod, paymentMethod, booking.id);
    }
  })();

  return res.json({
    bookingId: Number(payableGuestBookings[0]?.id || guestBookings[0]?.id || 0),
    bookingIds: payableGuestBookings.map((booking) => Number(booking.id)).filter((id) => Number.isInteger(id) && id > 0),
    paid: true,
    bookingCount: payableGuestBookings.length,
  });
});

app.post('/api/payments/preview-cart-coupon', (req, res) => {
  if (req.user && req.user.role !== 'user') {
    return res.status(403).json({ message: 'forbidden' });
  }

  const isGuestPreview = !req.user;
  const pricingUser = isGuestPreview
    ? { membershipStatus: 'inactive', membershipExpiresAt: null, mobile: '' }
    : {
        membershipStatus: req.user.membershipStatus || 'inactive',
        membershipExpiresAt: req.user.membershipExpiresAt || null,
        mobile: req.user.mobile || '',
      };
  const payableBookings = isGuestPreview
    ? (Array.isArray(req.body?.bookings) ? req.body.bookings : [])
        .map((booking, index) => ({
          id: Number(booking?.id || index + 1),
          bookingGroupId: String(booking?.bookingGroupId || booking?.booking_group_id || '').trim() || null,
          serviceName: String(booking?.serviceName || '').trim(),
          bookingDate: String(booking?.bookingDate || '').trim(),
          bookingTime: String(booking?.bookingTime || '').trim(),
          status: 'pending',
          paymentStatus: 'unpaid',
        }))
        .filter((booking) => booking.serviceName)
    : getPayableUserBookings(req.user.id);
  if (!payableBookings.length) {
    return res.status(409).json({ message: 'No unpaid payable bookings found.' });
  }

  let paymentSummary;
  try {
    paymentSummary = buildAggregatePaymentSummary(payableBookings, pricingUser);
    if (!isGuestPreview) {
      paymentSummary = applyOneUseAdminPhoneDiscountToSummary(payableBookings, { ...pricingUser, mobile: req.user.mobile || '' }, paymentSummary);
    }
    paymentSummary = finalizeSummaryWithGst(paymentSummary);
  } catch (error) {
    return res.status(409).json({ message: error?.message || 'Unable to calculate payment total for current bookings.' });
  }

  const couponResult = validateCouponForUser({
    code: req.body?.couponCode,
    userId: req.user?.id ?? null,
    appliesTo: 'services',
    portal: 'booking',
    subtotalAmountPaise: Math.round(Number(paymentSummary.totalAmountInr || 0) * 100),
    singleBookingAmountPaise: getSingleBookingCouponBasePaise(paymentSummary),
  });
  if (couponResult.error) {
    return res.status(400).json({ message: couponResult.error });
  }

  return res.json({ coupon: serializeCouponPreview(couponResult), summary: paymentSummary });
});

app.post('/api/payments/create-cart-order', requireAuth, async (req, res) => {
  if (!razorpay) {
    return res.status(503).json({ message: RAZORPAY_UNAVAILABLE_MESSAGE });
  }
  if (req.user.role !== 'user') {
    return res.status(403).json({ message: 'forbidden' });
  }

  const pricingUser = {
    membershipStatus: req.user.membershipStatus || 'inactive',
    membershipExpiresAt: req.user.membershipExpiresAt || null,
    mobile: req.user.mobile || '',
  };
  const payableBookings = getPayableUserBookings(req.user.id);
  if (!payableBookings.length) {
    return res.status(409).json({ message: 'No unpaid payable bookings found.' });
  }

  let paymentSummary;
  try {
    paymentSummary = buildAggregatePaymentSummary(payableBookings, pricingUser);
    paymentSummary = applyOneUseAdminPhoneDiscountToSummary(payableBookings, { ...pricingUser, mobile: req.user.mobile || '' }, paymentSummary);
  } catch (error) {
    return res.status(409).json({ message: error?.message || 'Unable to calculate payment total for current bookings.' });
  }

  const subtotalAmountPaise = Math.round(Number(paymentSummary.subtotalAmountInr ?? paymentSummary.totalAmountInr ?? 0) * 100);
  let couponResult = req.body?.couponCode
    ? validateCouponForUser({
        code: req.body?.couponCode,
        userId: req.user.id,
        appliesTo: 'services',
        portal: 'booking',
        subtotalAmountPaise,
        singleBookingAmountPaise: getSingleBookingCouponBasePaise(paymentSummary),
      })
    : { coupon: null, couponCode: '', discountAmountPaise: 0, finalAmountPaise: subtotalAmountPaise };
  if (couponResult?.error) {
    console.warn('[Booking] Invalid or expired coupon during cart order creation, proceeding without discount:', couponResult.error);
    couponResult = { coupon: null, couponCode: '', discountAmountPaise: 0, finalAmountPaise: subtotalAmountPaise };
  }
  const taxableAmountPaise = Number(couponResult.finalAmountPaise || subtotalAmountPaise);
  const amountInPaise = Math.max(100, taxableAmountPaise);
  paymentSummary = finalizeSummaryWithGst(paymentSummary);

  try {
    const order = await razorpay.orders.create({
      amount: amountInPaise,
      currency: 'INR',
      receipt: buildRazorpayReceipt('cart', req.user.id),
      notes: {
        userId: String(req.user.id),
        scope: 'cart',
        couponCode: String(couponResult.couponCode || ''),
      },
    });

    const ids = payableBookings.map((entry) => Number(entry.id)).filter((id) => Number.isInteger(id));
    db.prepare(
      `INSERT OR REPLACE INTO cart_payment_orders (
        order_id, user_id, original_amount_paise, discount_amount_paise, coupon_id, coupon_code, amount_paise, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', datetime('now'))`
    ).run(
      order.id,
      req.user.id,
      Number(couponResult.originalAmountPaise || subtotalAmountPaise),
      Number(couponResult.discountAmountPaise || 0),
      couponResult.coupon?.id || null,
      couponResult.couponCode || null,
      amountInPaise
    );

    db.prepare(
      `UPDATE bookings
       SET payment_status = CASE WHEN payment_status = 'unpaid' THEN 'payment_pending' ELSE payment_status END,
           payment_order_id = ?
       WHERE id IN (${ids.map(() => '?').join(', ')})`
    ).run(order.id, ...ids);
    setPaymentAmountForBookings(payableBookings, amountInPaise);

    return res.json({
      keyId: RAZORPAY_KEY_ID,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      summary: paymentSummary,
      subtotalAmountInr: Number(paymentSummary.subtotalAmountInr || subtotalAmountPaise / 100),
      gstAmountInr: Number(paymentSummary.gstAmountInr || Math.max(0, amountInPaise / 100 - subtotalAmountPaise / 100)),
      payableAmountInr: Number(paymentSummary.payableAmountInr || amountInPaise / 100),
      coupon: serializeCouponPreview(couponResult),
      user: {
        name: req.user.name,
        email: req.user.email,
      },
    });
  } catch (error) {
    console.error('Razorpay cart order create failed:', getRazorpayOrderErrorMessage(error, 'Unable to create Razorpay order'));
    return res.status(500).json({ message: getRazorpayOrderErrorMessage(error, 'Unable to create Razorpay order') });
  }
});

app.post('/api/payments/create-order', requireAuth, async (req, res) => {
  if (!razorpay) {
    return res.status(503).json({ message: RAZORPAY_UNAVAILABLE_MESSAGE });
  }

  const bookingId = Number(req.body?.bookingId);
  if (!Number.isInteger(bookingId)) {
    return res.status(400).json({ message: 'bookingId is required' });
  }

  const booking = db.prepare(
    `SELECT b.id, b.user_id AS userId, b.booking_group_id AS bookingGroupId, b.status, b.payment_status AS paymentStatus,
            b.payment_reference AS paymentReference, b.is_topup_session AS isTopUpSession,
            b.service_name AS serviceName, b.booking_date AS bookingDate, b.booking_time AS bookingTime,
            b.created_at AS createdAt
     FROM bookings b
     WHERE b.id = ?`
  ).get(bookingId);

  if (!booking) {
    return res.status(404).json({ message: 'booking not found' });
  }

  if (!canAccessBooking(req.user, booking.userId)) {
    return res.status(403).json({ message: 'forbidden' });
  }

  if (booking.status === 'cancelled') {
    return res.status(400).json({ message: 'cannot pay for a cancelled booking' });
  }

  if (booking.paymentStatus === 'paid' && !booking.bookingGroupId) {
    return res.status(409).json({ message: 'booking is already paid' });
  }

  const service = getServiceByName(booking.serviceName);
  if (!service) {
    return res.status(400).json({ message: 'Invalid service configured on booking' });
  }
  if (service.membershipOnly) {
    return res.status(409).json({ message: 'This membership service is included. Payment is not required.' });
  }

  const bookingOwner = db
    .prepare(
      `SELECT membership_status AS membershipStatus,
              membership_started_at AS membershipStartedAt,
              membership_expires_at AS membershipExpiresAt,
              mobile
       FROM users
       WHERE id = ?`
    )
    .get(booking.userId);
  const pricingUser = {
    membershipStatus: bookingOwner?.membershipStatus || req.user.membershipStatus || 'inactive',
    membershipExpiresAt: bookingOwner?.membershipExpiresAt || req.user.membershipExpiresAt || null,
    membershipStartedAt: bookingOwner?.membershipStartedAt || req.user.membershipStartedAt || null,
    mobile: bookingOwner?.mobile || req.user.mobile || '',
  };
  const groupBookings = booking.bookingGroupId
    ? db
        .prepare(
          `SELECT id,
                  user_id AS userId,
                  booking_group_id AS bookingGroupId,
                  service_name AS serviceName,
                  booking_date AS bookingDate,
                  booking_time AS bookingTime,
                  status,
                  payment_status AS paymentStatus,
                  payment_reference AS paymentReference,
                  is_topup_session AS isTopUpSession,
                  created_at AS createdAt
           FROM bookings
           WHERE booking_group_id = ?
           ORDER BY booking_date, booking_time, id`
        )
        .all(booking.bookingGroupId)
    : [];

  if (groupBookings.some((entry) => !canAccessBooking(req.user, entry.userId))) {
    return res.status(403).json({ message: 'forbidden' });
  }

  const payableBookings = booking.bookingGroupId
    ? groupBookings.filter((entry) => entry.status !== 'cancelled' && entry.paymentStatus !== 'paid')
    : [booking];

  if (!payableBookings.length) {
    return res.status(409).json({ message: 'All bookings in this package are already paid or cancelled.' });
  }
  if (payableBookings.some((entry) => isHoldExpiredBooking(entry))) {
    return res.status(409).json({ message: 'This booking hold has expired. Please book another slot.' });
  }

  let paymentSummary;
  try {
    if (booking.bookingGroupId) {
      const payableHydrogenBookings = payableBookings.filter((entry) => {
        const entryService = getServiceByName(entry.serviceName);
        return String(entryService?.category || '').toUpperCase() === 'HYDROGEN SESSION';
      });
      paymentSummary = payableHydrogenBookings.length
        ? buildHydrogenGroupPaymentSummary(payableBookings, pricingUser)
        : buildAddOnOnlyPaymentSummary(payableBookings, pricingUser);
    } else {
      paymentSummary = {
          serviceName: booking.serviceName,
          amountInr: getEffectiveServicePriceInr(service, pricingUser),
          totalAmountInr: getEffectiveServicePriceInr(service, pricingUser),
          bookingCount: 1,
        };
    }
    if (booking.bookingGroupId) {
      const aggregateSummary = buildAggregatePaymentSummary(payableBookings, pricingUser);
      const oneUseSummary = applyOneUseAdminPhoneDiscountToSummary(payableBookings, pricingUser, aggregateSummary);
      paymentSummary = {
        ...paymentSummary,
        totalAmountInr: Number(oneUseSummary.totalAmountInr || paymentSummary.totalAmountInr || 0),
      };
    }
    paymentSummary = finalizeSummaryWithGst(paymentSummary);
  } catch (error) {
    return res.status(409).json({ message: error?.message || 'Unable to calculate payment total for this booking.' });
  }

  const payableTotalInr = Number(paymentSummary.totalAmountInr || 0);
  if (payableTotalInr <= 0) {
    if (booking.bookingGroupId) {
      db.prepare(
        `UPDATE bookings
         SET payment_status = 'paid',
             paid_at = CASE WHEN paid_at IS NULL THEN datetime('now') ELSE paid_at END,
             paid_amount_paise = 0,
             status = CASE WHEN status = 'pending' THEN 'booked' ELSE status END
         WHERE booking_group_id = ?
           AND status <> 'cancelled'
           AND payment_status <> 'paid'`
      ).run(booking.bookingGroupId);
    } else {
      db.prepare(
        `UPDATE bookings
         SET payment_status = 'paid',
             paid_at = CASE WHEN paid_at IS NULL THEN datetime('now') ELSE paid_at END,
             paid_amount_paise = 0,
             status = CASE WHEN status = 'pending' THEN 'booked' ELSE status END
         WHERE id = ?`
      ).run(booking.id);
    }

    return res.json({
      paid: true,
      bookingId: booking.id,
      bookingCount: Number(paymentSummary.bookingCount || 1),
      summary: paymentSummary,
    });
  }

  const amountInPaise = Math.round(payableTotalInr * 100);

  try {
    const order = await razorpay.orders.create({
      amount: amountInPaise,
      currency: 'INR',
      receipt: buildRazorpayReceipt(booking.bookingGroupId ? 'bkgroup' : 'booking', booking.bookingGroupId || booking.id),
      notes: {
        bookingId: String(booking.id),
        userId: String(booking.userId),
        bookingGroupId: String(booking.bookingGroupId || ''),
      },
    });

    if (booking.bookingGroupId) {
      setPaymentAmountForBookings(payableBookings, amountInPaise);
      db.prepare(
        `UPDATE bookings
         SET payment_status = CASE WHEN payment_status = 'unpaid' THEN 'payment_pending' ELSE payment_status END,
             payment_order_id = ?
         WHERE booking_group_id = ?
           AND status <> 'cancelled'
           AND payment_status <> 'paid'`
      ).run(order.id, booking.bookingGroupId);
    } else {
      setPaymentAmountForBookings([booking], amountInPaise);
      db.prepare(
        `UPDATE bookings
         SET payment_status = CASE WHEN payment_status = 'unpaid' THEN 'payment_pending' ELSE payment_status END,
             payment_order_id = ?
         WHERE id = ?`
      ).run(order.id, booking.id);
    }

    return res.json({
      keyId: RAZORPAY_KEY_ID,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      bookingId: booking.id,
      bookingCount: Number(paymentSummary.bookingCount || 1),
      summary: paymentSummary,
      subtotalAmountInr: Number(paymentSummary.subtotalAmountInr || 0),
      gstAmountInr: Number(paymentSummary.gstAmountInr || 0),
      booking: {
        serviceName: paymentSummary.serviceName || booking.serviceName,
        bookingDate: booking.bookingDate,
        bookingTime: booking.bookingTime,
        amountInr: Number(paymentSummary.payableAmountInr || paymentSummary.totalAmountInr || 0),
      },
      user: {
        name: req.user.name,
        email: req.user.email,
      },
    });
  } catch (error) {
    console.error('Razorpay booking order create failed:', getRazorpayOrderErrorMessage(error, 'Unable to create Razorpay order'));
    return res.status(500).json({ message: getRazorpayOrderErrorMessage(error, 'Unable to create Razorpay order') });
  }
});

function shouldDownloadInvoicePdf(req) {
  const format = String(req.query?.format || '').trim().toLowerCase();
  const download = String(req.query?.download || '').trim().toLowerCase();
  return format === 'pdf' || ['1', 'true', 'yes'].includes(download);
}

function sanitizeInvoiceFilenamePart(value) {
  return String(value || 'Invoice')
    .replace(/[^a-z0-9_-]+/gi, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'Invoice';
}

function prepareInvoiceHtmlForPdf(html, req) {
  const origin = getRequestOrigin(req).replace(/\/+$/, '');
  let prepared = String(html || '');
  if (H2_INVOICE_LOGO_DATA_URI && H2_INVOICE_LOGO_DATA_URI.startsWith('data:')) {
    prepared = prepared.replace(/\/booking\/assets\/brand\/H2_Logo\.png/g, H2_INVOICE_LOGO_DATA_URI);
  }
  if (INVOICE_PAGE_BG_DATA_URI && INVOICE_PAGE_BG_DATA_URI.startsWith('data:')) {
    prepared = prepared.replace(/\/booking\/assets\/invoice-page\.png/g, INVOICE_PAGE_BG_DATA_URI);
  }
  prepared = prepared.replace(/<div class="invoice-toolbar"[\s\S]*?<\/div>/i, '');
  return prepared
    .replace(/<head>/i, `<head><base href="${escapeHtml(origin)}/">`)
    .replace(/url\('\/([^']+)'\)/g, `url('${origin}/$1')`)
    .replace(/url\("\/([^"]+)"\)/g, `url("${origin}/$1")`)
    .replace(/url\(\/([^)]+)\)/g, `url(${origin}/$1)`)
    .replace(/\ssrc="\/([^"]+)"/g, ` src="${origin}/$1"`)
    .replace(/\shref="\/([^"]+)"/g, ` href="${origin}/$1"`);
}

function findChromeExecutable() {
  const fs = require('fs');
  const path = require('path');

  if (process.env.PUPPETEER_EXECUTABLE_PATH && fs.existsSync(process.env.PUPPETEER_EXECUTABLE_PATH)) {
    return process.env.PUPPETEER_EXECUTABLE_PATH;
  }

  const systemCandidates = [
    '/opt/google/chrome/chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  for (const p of systemCandidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {}
  }

  const cacheDirs = [
    path.join(__dirname, '..', '.cache', 'puppeteer'),
    path.join(process.env.HOME || '', '.cache', 'puppeteer'),
    '/root/.cache/puppeteer',
    '/home/ubuntu/.cache/puppeteer',
  ];

  for (const base of cacheDirs) {
    try {
      if (!fs.existsSync(base)) continue;
      const searchDirs = [base];
      while (searchDirs.length > 0) {
        const curr = searchDirs.pop();
        let entries = [];
        try {
          entries = fs.readdirSync(curr, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const entry of entries) {
          const full = path.join(curr, entry.name);
          if (entry.isDirectory()) {
            if (entry.name === 'Google Chrome for Testing.app') {
              const macBin = path.join(full, 'Contents', 'MacOS', 'Google Chrome for Testing');
              if (fs.existsSync(macBin)) return macBin;
            } else if (!entry.name.endsWith('.app')) {
              searchDirs.push(full);
            }
          } else if (entry.isFile()) {
            if (entry.name === 'chrome' || entry.name === 'chrome-headless-shell' || entry.name === 'Google Chrome for Testing') {
              try {
                fs.accessSync(full, fs.constants.X_OK);
                return full;
              } catch {}
            }
          }
        }
      }
    } catch {}
  }
  return undefined;
}

function getPuppeteerLaunchOptions() {
  const options = {
    headless: 'new',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--no-first-run',
    ],
  };
  const execPath = findChromeExecutable();
  if (execPath) {
    options.executablePath = execPath;
  }
  return options;
}

async function sendInvoiceResponse(req, res, html, invoiceNo) {
  if (!shouldDownloadInvoicePdf(req)) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  }

  if (puppeteer) {
    let browser;
    try {
      const launchOptions = getPuppeteerLaunchOptions();
      browser = await puppeteer.launch(launchOptions);
      const page = await browser.newPage();
      await page.setViewport({ width: 1200, height: 1600, deviceScaleFactor: 1 });
      await page.setContent(prepareInvoiceHtmlForPdf(html, req), {
        waitUntil: ['load', 'domcontentloaded'],
        timeout: 15000,
      });
      const pdfBuffer = await page.pdf({
        width: '240mm',
        height: '320mm',
        preferCSSPageSize: true,
        printBackground: true,
        margin: { top: '0', right: '0', bottom: '0', left: '0' },
      });
      const safeInvoiceNo = sanitizeInvoiceFilenamePart(invoiceNo || 'invoice');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="H2_invoice_${safeInvoiceNo}.pdf"`);
      return res.send(pdfBuffer);
    } catch (error) {
      console.error('Invoice PDF generation failed via Puppeteer:', error);
    } finally {
      if (browser) {
        await browser.close().catch(() => {});
      }
    }
  }

  // Never return raw JSON error responses for PDF download requests because browsers
  // with <a download> or users expecting a PDF file will save the JSON error as a .json file.
  // Instead, send the HTML invoice with an automatic print trigger so the browser's native Save-as-PDF dialog opens:
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  const printFallbackHtml = html.replace(
    '</body>',
    `<script>
      window.addEventListener('DOMContentLoaded', function() {
        setTimeout(function() { window.print(); }, 400);
      });
    </script></body>`
  );
  return res.send(printFallbackHtml);
}

function formatInvoiceInr(amountInr) {
  const amount = Number(amountInr || 0);
  const safeAmount = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  return `Rs. ${safeAmount.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function getInvoiceServiceLookupName(serviceName) {
  return String(serviceName || '')
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .trim();
}

function getInvoiceServiceCatalogEntry(serviceName) {
  const rawName = String(serviceName || '').trim();
  const lookupName = getInvoiceServiceLookupName(rawName).toLowerCase();
  return (
    SERVICE_CATALOG.find((service) => String(service.name || '').trim().toLowerCase() === lookupName) ||
    SERVICE_CATALOG.find((service) => rawName.toLowerCase().startsWith(String(service.name || '').trim().toLowerCase())) ||
    null
  );
}

function getInvoiceItemQuantity(item) {
  const explicitQuantity = Number(item?.quantity ?? item?.qty ?? item?.sessions ?? item?.sessionCount);
  if (Number.isFinite(explicitQuantity) && explicitQuantity > 0) return Math.max(1, Math.round(explicitQuantity));
  const label = String(item?.serviceName || '');
  const sessionMatch = label.match(/\((\d+)\s+(?:paid\s+)?sessions?\)/i) || label.match(/(\d+)\s+(?:paid\s+)?sessions?/i);
  if (sessionMatch) return Math.max(1, Number(sessionMatch[1] || 1));
  return 1;
}

function normalizeInvoiceLineItems(rawItems, subtotalAmountInr) {
  const items = (Array.isArray(rawItems) ? rawItems : []).filter((item) => Number(item?.amountInr || 0) > 0);
  if (!items.length) return [];
  const safeSubtotal = Math.max(0, Math.round(Number(subtotalAmountInr || 0)));
  const rawTotal = items.reduce((sum, item) => sum + Math.max(0, Number(item.amountInr || 0)), 0);
  let runningAmount = 0;

  return items.map((item, index) => {
    const quantity = getInvoiceItemQuantity(item);
    let lineAmountInr;
    if (items.length === 1) {
      lineAmountInr = safeSubtotal;
    } else if (rawTotal > 0) {
      lineAmountInr =
        index === items.length - 1
          ? Math.max(0, safeSubtotal - runningAmount)
          : Math.max(0, Math.round((Number(item.amountInr || 0) / rawTotal) * safeSubtotal));
    } else {
      lineAmountInr = 0;
    }
    runningAmount += lineAmountInr;
    return {
      ...item,
      serviceName: String(item.serviceName || 'Booking').trim() || 'Booking',
      quantity,
      unitPriceInr: quantity > 0 ? Math.round(lineAmountInr / quantity) : lineAmountInr,
      lineAmountInr,
      catalogEntry: getInvoiceServiceCatalogEntry(item.serviceName),
    };
  });
}

function buildInvoiceRowsHtml(lineItems) {
  return lineItems
    .map((item, index) => `<tr>
          <td>${index + 1}</td>
          <td>${escapeHtml(item.serviceName)}</td>
          <td>${escapeHtml(String(item.quantity || 1))}</td>
          <td class="right">${formatInvoiceInr(item.unitPriceInr)}</td>
          <td class="right">${formatInvoiceInr(item.lineAmountInr)}</td>
        </tr>`)
    .join('');
}

function buildDiscountInvoiceRowHtml(discountAmountInr, couponCode = '') {
  const amount = Math.max(0, Math.round(Number(discountAmountInr || 0)));
  if (amount <= 0) return '';
  const label = String(couponCode || '').trim() ? `Discount (${String(couponCode).trim()})` : 'Discount';
  return `<tr>
          <td></td>
          <td>${escapeHtml(label)}</td>
          <td></td>
          <td class="right"></td>
          <td class="right">- ${formatInvoiceInr(amount)}</td>
        </tr>`;
}

function buildServiceDescriptionHtml(lineItems, fallbackLabel = 'Booking') {
  const items = Array.isArray(lineItems) && lineItems.length ? lineItems : [{ serviceName: fallbackLabel }];
  return items
    .map((item) => {
      const service = item.catalogEntry || getInvoiceServiceCatalogEntry(item.serviceName);
      const description = service?.description || service?.includes || 'Booked service.';
      return `<div class="invoice-service-summary">
        <strong>${escapeHtml(item.serviceName || fallbackLabel)}</strong>
        <span>${escapeHtml(description)}</span>
      </div>`;
    })
    .join('');
}

function buildServiceDetailsHtml(lineItems, fallbackLabel = 'Booking') {
  const items = Array.isArray(lineItems) && lineItems.length ? lineItems : [{ serviceName: fallbackLabel, quantity: 1 }];
  return `<ul class="invoice-detail-list">${items
    .map((item) => {
      const service = item.catalogEntry || getInvoiceServiceCatalogEntry(item.serviceName);
      const details = [
        service?.category ? `Category: ${service.category}` : '',
        service?.includes ? `Includes: ${service.includes}` : '',
        item.bookingDate || item.bookingTime
          ? `Scheduled: ${formatDateTimeWithComma(item.bookingDate || '', item.bookingTime || '')}`
          : '',
        `Quantity: ${item.quantity || 1}`,
      ].filter(Boolean);
      return `<li><strong>${escapeHtml(item.serviceName || fallbackLabel)}</strong>${details.length ? `<span>${escapeHtml(details.join(' | '))}</span>` : ''}</li>`;
    })
    .join('')}</ul>`;
}

function numberToIndianWords(value) {
  const amount = Math.max(0, Math.round(Number(value || 0)));
  if (amount === 0) return 'Zero';
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const belowHundred = (num) => (num < 20 ? ones[num] : [tens[Math.floor(num / 10)], ones[num % 10]].filter(Boolean).join(' '));
  const belowThousand = (num) => {
    const hundred = Math.floor(num / 100);
    const rest = num % 100;
    return [hundred ? `${ones[hundred]} Hundred` : '', rest ? belowHundred(rest) : ''].filter(Boolean).join(' ');
  };
  const parts = [];
  const crore = Math.floor(amount / 10000000);
  const lakh = Math.floor((amount % 10000000) / 100000);
  const thousand = Math.floor((amount % 100000) / 1000);
  const rest = amount % 1000;
  if (crore) parts.push(`${belowThousand(crore)} Crore`);
  if (lakh) parts.push(`${belowThousand(lakh)} Lakh`);
  if (thousand) parts.push(`${belowThousand(thousand)} Thousand`);
  if (rest) parts.push(belowThousand(rest));
  return parts.join(' ');
}

function buildAmountInWordsHtml(amountInr) {
  return `${numberToIndianWords(amountInr)} Only`;
}

function buildMembershipInvoiceModel(order) {
  const plan = MEMBERSHIP_PLANS.find((item) => item.id === order.planId) || null;
  const planName = plan?.name || String(order.planId || 'Membership');
  const peopleCount = Math.max(1, Number(order.peopleCount || plan?.peopleCount || 1));
  const originalAmountInr = Math.round(Number(order.originalAmountPaise || order.amountPaise || 0) / 100);
  const discountInr = Math.round(Number(order.discountAmountPaise || 0) / 100);
  const amountInr = Math.max(0, originalAmountInr - discountInr);
  const taxableAmountInr = Math.max(0, Math.round(amountInr / (1 + GST_RATE_PERCENT / 100)));
  const gstAmountInr = Math.max(0, amountInr - taxableAmountInr);
  const unitPriceInr = Math.round(originalAmountInr / peopleCount);
  const lineItem = {
    serviceName: planName,
    quantity: peopleCount,
    unitPriceInr,
    lineAmountInr: originalAmountInr,
    catalogEntry: null,
  };
  return {
    plan,
    planName,
    peopleCount,
    originalAmountInr,
    discountInr,
    taxableAmountInr,
    gstAmountInr,
    amountInr,
    lineItems: [lineItem],
    rowsHtml: `<tr>
          <td>1</td>
          <td>${escapeHtml(planName)}</td>
          <td>${peopleCount}</td>
          <td class="right">${formatInvoiceInr(unitPriceInr)}</td>
          <td class="right">${formatInvoiceInr(originalAmountInr)}</td>
        </tr>${discountInr > 0 ? `<tr><td colspan="4">Discount${order.couponCode ? ` (${escapeHtml(String(order.couponCode))})` : ''}</td><td class="right">- ${formatInvoiceInr(discountInr)}</td></tr>` : ''}`,
    descriptionHtml: `<div class="invoice-service-summary">
        <strong>${escapeHtml(planName)}</strong>
        <span>${escapeHtml(plan?.perks || `${peopleCount} member membership plan with H2 House of Health benefits.`)}</span>
      </div>`,
    detailsHtml: `<ul class="invoice-detail-list">
        <li><strong>${escapeHtml(planName)}</strong><span>${escapeHtml(
          [
            `Members: ${peopleCount}`,
            plan?.validityDays ? `Validity: ${plan.validityDays} days` : '',
            plan?.h2SessionsIncluded ? `H2 sessions included: ${plan.h2SessionsIncluded}` : '',
            order.couponCode ? `Coupon: ${order.couponCode}` : '',
          ].filter(Boolean).join(' | ')
        )}</span></li>
      </ul>`,
  };
}

function getPaidBookingDiscountMeta(bookings) {
  const orderIds = Array.from(
    new Set(
      (Array.isArray(bookings) ? bookings : [])
        .map((entry) => String(entry?.paymentOrderId || '').trim())
        .filter(Boolean)
    )
  );
  if (!orderIds.length || !hasTable('cart_payment_orders')) {
    return { couponCode: '', discountAmountInr: 0 };
  }
  const placeholders = orderIds.map(() => '?').join(', ');
  const row = db
    .prepare(
      `SELECT coupon_code AS couponCode,
              SUM(COALESCE(discount_amount_paise, 0)) AS discountAmountPaise
       FROM cart_payment_orders
       WHERE order_id IN (${placeholders})
       GROUP BY coupon_code
       ORDER BY MAX(created_at) DESC
       LIMIT 1`
    )
    .get(...orderIds);
  return {
    couponCode: String(row?.couponCode || '').trim(),
    discountAmountInr: Math.max(0, Math.round(Number(row?.discountAmountPaise || 0) / 100)),
  };
}

function merchPaiseToInr(value) {
  return Math.max(0, Math.round(Number(value || 0) / 100));
}

function parseMerchShippingAddress(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(String(value));
  } catch {
    return { full: String(value || '').trim() };
  }
}

function formatMerchAddressHtml(address) {
  const parsed = parseMerchShippingAddress(address);
  const lines = [
    parsed.recipientName || parsed.name || '',
    parsed.phone || parsed.mobile || '',
    parsed.line1 || '',
    parsed.line2 || '',
    [parsed.city, parsed.state, parsed.postalCode || parsed.pincode].filter(Boolean).join(', '),
    parsed.country || '',
  ].filter(Boolean);
  if (!lines.length && parsed.full) lines.push(parsed.full);
  if (!lines.length) return '<span>Shipping address unavailable.</span>';
  return lines.map((line) => `<span>${escapeHtml(line)}</span>`).join('');
}

function buildMerchOrderSummaryHtml(items) {
  if (!Array.isArray(items) || !items.length) {
    return '<div class="invoice-service-summary"><strong>Merchandise Order</strong><span>Purchased merchandise details unavailable.</span></div>';
  }
  return items
    .map((item) => `<div class="invoice-service-summary">
        <strong>${escapeHtml(item.productName || 'Merchandise')}</strong>
        <span>${escapeHtml(
          [
            item.variantLabel ? `Variant: ${item.variantLabel}` : '',
            item.sku ? `SKU: ${item.sku}` : '',
            `Quantity: ${item.quantity || 1}`,
          ].filter(Boolean).join(' | ')
        )}</span>
      </div>`)
    .join('');
}

function buildMerchInvoiceRowsHtml(items) {
  return (Array.isArray(items) ? items : [])
    .map((item, index) => `<tr>
          <td>${index + 1}</td>
          <td>${escapeHtml(item.productName || 'Merchandise')}</td>
          <td>${escapeHtml(item.variantLabel || '-')}</td>
          <td>${escapeHtml(String(item.quantity || 1))}</td>
          <td class="right">${formatInvoiceInr(merchPaiseToInr(item.unitPrice))}</td>
          <td class="right">${formatInvoiceInr(merchPaiseToInr(item.lineTotal))}</td>
        </tr>`)
    .join('');
}

function buildMerchOrderInfoHtml(order) {
  const rows = [
    ['Order Number', order.orderNumber || `Order #${order.id}`],
    ['Payment Status', order.paymentStatus || 'Pending'],
    ['Order Status', order.status || 'Pending'],
    ['Payment Method', order.paymentMethod || 'Online'],
    ['Order Date', formatInvoiceDateTime(order.createdAt) || order.createdAt || ''],
  ];
  return `<ul class="invoice-detail-list">${rows
    .map(([label, value]) => `<li><strong>${escapeHtml(label)}</strong><span>${escapeHtml(value)}</span></li>`)
    .join('')}</ul>`;
}

app.get('/invoice/merch', async (req, res) => {
  const access = verifyInvoiceAccessToken(req.query?.token);
  const orderId = Number(access?.orderId);
  if (!access || access.scope !== 'merch_invoice' || !Number.isInteger(orderId) || (!access.isGuest && !Number.isInteger(access.userId))) {
    return res.status(400).send('Invalid or expired invoice link');
  }

  const order = db
    .prepare(
      `SELECT id,
              order_number AS orderNumber,
              customer_name AS customerName,
              customer_email AS customerEmail,
              customer_phone AS customerPhone,
              is_guest AS isGuest,
              customer_user_id AS customerUserId,
              customer_id AS customerId,
              status,
              subtotal,
              gst_amount AS gstAmount,
              shipping_charge AS shippingCharge,
              discount_amount AS discountAmount,
              total_amount AS totalAmount,
              payment_method AS paymentMethod,
              payment_status AS paymentStatus,
              shipping_address AS shippingAddress,
              created_at AS createdAt,
              updated_at AS updatedAt
       FROM merch_orders
       WHERE id = ?`
    )
    .get(orderId);
  if (!order) {
    return res.status(404).send('Invoice not found');
  }

  // Admin invoice links are intentionally scoped to the admin token created by
  // /api/merch/orders/:id/invoice-link. They do not belong to the admin's
  // customer account, so the normal customer ownership check must be bypassed.
  let ownsOrder = Boolean(access.isAdmin) || (access.isGuest
    ? Number(order.isGuest || 0) === 1 && !Number(order.customerUserId || 0)
    : Number(order.customerUserId || 0) === Number(access.userId));
  if (!ownsOrder && !access.isAdmin && Number(order.customerId || 0) > 0) {
    const profile = db
      .prepare('SELECT id FROM merch_customer_profiles WHERE id = ? AND user_id = ?')
      .get(Number(order.customerId), Number(access.userId));
    ownsOrder = Boolean(profile);
  }
  if (!ownsOrder) {
    return res.status(404).send('Invoice not found');
  }

  const items = db
    .prepare(
      `SELECT id,
              product_name AS productName,
              variant_label AS variantLabel,
              sku,
              unit_price AS unitPrice,
              quantity,
              line_total AS lineTotal
       FROM merch_order_items
       WHERE order_id = ?
       ORDER BY id`
    )
    .all(order.id);

  const subtotalAmountInr = merchPaiseToInr(order.subtotal);
  const discountAmountInr = merchPaiseToInr(order.discountAmount);
  const shippingAmountInr = merchPaiseToInr(order.shippingCharge);
  const gstAmountInr = merchPaiseToInr(order.gstAmount);
  const amountInr = merchPaiseToInr(order.totalAmount);
  const invoiceNo = `MR-${order.orderNumber || order.id}`;
  const invoiceDownloadUrl = `/invoice/merch?token=${encodeURIComponent(String(req.query.token || ''))}&format=pdf&download=1`;
  const invoiceDateLabel = formatInvoiceDateTime(order.updatedAt || order.createdAt || new Date()) || formatInvoiceDateTime(new Date());
  const orderSummaryHtml = buildMerchOrderSummaryHtml(items);
  const orderInfoHtml = buildMerchOrderInfoHtml(order);
  const addressHtml = formatMerchAddressHtml(order.shippingAddress);
  const invoiceRowsHtml = buildMerchInvoiceRowsHtml(items);
  const amountInWordsHtml = buildAmountInWordsHtml(amountInr);

  const invoiceHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Merchandise Invoice ${escapeHtml(invoiceNo)}</title>
  <style>
    @page{size:240mm 320mm;margin:0}
    :root{--ink:#111;--muted:#444;--line:#e8e8f0}
    html,body{min-height:100%;height:auto;overflow-y:auto}
    body{
      font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;
      margin:0;
      color:var(--ink);
      background:#f3f3f7;
      -webkit-print-color-adjust:exact;
      print-color-adjust:exact;
    }
    .invoice-toolbar{
      position:fixed;
      top:18px;
      right:18px;
      z-index:10;
      display:flex;
      justify-content:flex-end;
      pointer-events:none;
    }
    .invoice-download-btn{
      display:inline-flex;
      align-items:center;
      justify-content:center;
      min-height:42px;
      padding:0 18px;
      border:none;
      cursor:pointer;
      border-radius:6px;
      background:#AE5431;
      color:#fff;
      text-decoration:none;
      font-size:13px;
      font-weight:800;
      text-transform:uppercase;
      letter-spacing:.04em;
      box-shadow:0 8px 18px rgba(174,84,49,.22);
      pointer-events:auto;
      font-family:inherit;
      transition:background 0.15s ease, opacity 0.15s ease;
    }
    .invoice-download-btn:hover,
    .invoice-download-btn:focus-visible{
      background:#963f22;
    }
    .page{
      position:relative;
      width:min(240mm, calc(100% - 24px));
      margin:18px auto;
      box-sizing:border-box;
      background:#fff;
      padding:30mm 18mm 18mm 18mm;
      box-shadow:0 10px 32px rgba(0,0,0,.10);
      overflow:visible;
    }
    .page::before{
      content:"";
      position:absolute;
      inset:0 0 auto 0;
      height:120mm;
      background:url('${INVOICE_PAGE_BG_DATA_URI}') no-repeat top center;
      background-size:100% auto;
      pointer-events:none;
      z-index:0;
    }
    .page > *{
      position:relative;
      z-index:1;
    }
    .row{display:flex;gap:16px;justify-content:space-between;align-items:flex-start;flex-wrap:wrap}
    .invoice-header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:8px}
    .invoice-logo-wrap{margin-left:auto;text-align:right}
    .invoice-logo-img{height:52px;width:auto;max-width:180px;object-fit:contain;display:block}
    .title{font-size:18px;margin:0 0 4px;letter-spacing:.02em}
    .muted{color:var(--muted);font-size:13px;line-height:1.35}
    .block{margin-top:10px}
    .invoice-box{
       border:1px solid rgba(174,84,49,0.35);
       margin-top:8px;
       width:220px;
       margin-left:auto;
       margin-bottom:12px;
    }
    .invoice-box-label,
    .invoice-section-title{

       background:#AE5431;
       color:#fff;
       padding:12px;
       font-weight:700;
       text-align:center;
    }
    .invoice-box,
    .invoice-to-card{
      border:1px solid rgba(174,84,49,0.35);
    }
    .invoice-box div:last-child{
       padding:10px;
       text-align:center;
    }
    .invoice-to-card{
      margin-top:24px;
      border:1px solid rgba(174,84,49,0.35);
    }
    .invoice-to-body{
      padding:14px 18px;
    }
    .invoice-to-body span{
      display:block;
      line-height:1.55;
    }
    .invoice-section-title{
      background:#AE5431;
      padding:10px;
      font-weight:700;
      text-align:center;
    }
    .customer-table{
       width:100%;
       margin-top:24px;
       border-collapse:collapse;
       table-layout:fixed;
    }

    .customer-table th{
       background:#AE5431;
       color:#fff;
       padding:12px;
    }
    .customer-table td{
       padding:16px;
       border:1px solid #d7b5a2;
    }
    .service-info-card{
      display:grid;
      grid-template-columns:1fr 1fr;
      margin-top:24px;
      margin-bottom:24px;
      border:1px solid rgba(174,84,49,0.35);
    }
    .invoice-bottom-section{
      display:flex;
      justify-content:space-between;
      align-items:flex-start;
      margin-top:24px;
      gap:40px;
    }
     
    .invoice-bottom-left{
      flex:1;
    }
    .summary-box{
       width:340px;
       margin-left:auto;
       margin-top:24px;
       border:1px solid rgba(174,84,49,.35);
    }
    .invoice-bottom-section .summary-box{
      margin-top:0;
    }
    .summary-row{
       display:flex;
       justify-content:space-between;
       padding:12px 18px;
       border-bottom:1px solid rgba(174,84,49,.15);
    }

    .summary-row:last-child{
      border-bottom:none;
    }

    .summary-total{
      background:#AE5431;
      color:#fff;
      font-weight:700;
    
    }
    .service-info-col{
      border-right:1px solid rgba(174,84,49,0.35);
    }
    .service-info-col:last-child{
      border-right:none;
    }
    .service-info-title{
      background:#AE5431;
      color:#fff;
      padding:12px;
      font-weight:700;
      text-align:center;
    }
    .service-info-body{
      padding:18px;
      min-height:120px;
      line-height:1.8;
    }
    .invoice-service-summary + .invoice-service-summary{
      margin-top:14px;
      padding-top:14px;
      border-top:1px solid rgba(174,84,49,0.16);
    }
    .invoice-service-summary strong,
    .invoice-detail-list strong{
      display:block;
      color:#AE5431;
      line-height:1.35;
    }
    .invoice-service-summary span,
    .invoice-detail-list span{
      display:block;
      line-height:1.55;
    }
    .invoice-detail-list{
      margin:0;
      padding-left:18px;
    }
    .invoice-detail-list li + li{
      margin-top:10px;
    }
    
    .gst{margin-top:6px}
    .gst-space{display:inline-block;min-width:240px;border-bottom:1px solid #777;transform:translateY(-2px)}
    table{width:100%;border-collapse:collapse;margin-top:18px}
    .invoice-service-table{width:100%;border-collapse:collapse;margin-top:24px;}
    .invoice-service-table th{background:#AE5431;color:#fff;border:1px solid rgba(174,84,49,.35);padding:12px;}
    .invoice-service-table td{border:1px solid rgba(174,84,49,.35);padding:14px;}
    .invoice-service-table thead{display:table-header-group}
    .invoice-service-table tr{break-inside:avoid;page-break-inside:avoid}
    th,td{border-bottom:1px solid var(--line);padding:10px 8px;text-align:left;font-size:14px;vertical-align:top}
    th{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.05em}
    .right{text-align:right}
    .total{font-weight:700;font-size:16px}
    .footer{margin-top:14px}
    .invoice-service-summary,
    .invoice-detail-list li,
    .summary-box{
      break-inside:avoid;
      page-break-inside:avoid;
    }
    .invoice-company-footer{
      display:grid;
      grid-template-columns:1fr 1fr;
      gap:24px;
      margin-top:24px;
      font-size:14px;
      line-height:1.55;
      color:#111;
    }
    .invoice-company-footer div:last-child{text-align:right}
    @media screen and (max-width:700px){
      html,body{height:auto;min-height:100%}
      body{background:#fff}
      .invoice-toolbar{left:12px;right:12px;top:10px}
      .invoice-download-btn{width:100%;box-shadow:0 8px 18px rgba(174,84,49,.18)}
      .page{
        width:100%;
        margin:0;
        padding:132px 16px 24px;
        box-shadow:none;
      }
      .page::before{
        height:180px;
        background-size:100% auto;
      }
      .invoice-box{width:min(220px, 100%)}
      .customer-table{table-layout:auto}
      .customer-table th,
      .customer-table td{display:block;width:100%;text-align:left}
      .customer-table colgroup,
      .customer-table thead{display:none}
      .customer-table td:nth-child(1)::before{content:"Name: ";font-weight:700;color:#AE5431}
      .customer-table td:nth-child(2)::before{content:"Email: ";font-weight:700;color:#AE5431}
      .customer-table td:nth-child(3)::before{content:"Phone: ";font-weight:700;color:#AE5431}
      .service-info-card{display:block}
      .service-info-col{border-right:0;border-bottom:1px solid rgba(174,84,49,0.35)}
      .service-info-col:last-child{border-bottom:0}
      .service-info-body{min-height:auto}
      .invoice-bottom-section{display:block}
      .summary-box{width:100%;margin-left:0}
      .invoice-bottom-section .summary-box{margin-top:16px}
      .row{display:block}
      .row > div{max-width:100%;overflow-wrap:anywhere}
      .row > div + div{margin-top:18px}
      .title{font-size:17px}
      .muted{font-size:12px}
      .gst-space{display:block;min-width:0;width:100%;max-width:260px;margin-top:4px;transform:none}
      table{table-layout:fixed;margin-top:16px}
      th,td{padding:9px 5px;font-size:12px;overflow-wrap:anywhere}
      th{font-size:10px;letter-spacing:.03em}
      .total{font-size:14px}
      .invoice-company-footer{grid-template-columns:1fr;margin-top:40px;gap:18px}
      .invoice-company-footer div:last-child{text-align:left}
    }
    @media print{
      body{background:#fff}
      .invoice-toolbar{display:none}
      .page{
        width:240mm;
        margin:0;
        box-shadow:none;
        break-after:auto;
      }
      .service-info-card,
      .invoice-bottom-section{
        break-inside:auto;
        page-break-inside:auto;
      }
    }
  </style>
</head>
<body>
  <div class="invoice-toolbar">
    <button class="invoice-download-btn" id="invoiceDownloadBtn" type="button">Download Invoice (PDF)</button>
  </div>
  <div class="page">
    <div class="row invoice-header">
      <div>
        <div style="font-weight:700;font-size:15px;color:#111;">
           Vasporixus Apex Therapeutics LLP
        </div>
        <div class="muted" style="margin-top:2px;">
           GSTIN: 36ABBFV3058K1ZW
        </div>
      </div>
      <div class="invoice-logo-wrap">
        <img class="invoice-logo-img" src="${H2_INVOICE_LOGO_DATA_URI}" alt="H2 House of Health" />
      </div>
    </div>
    <div style="text-align:right;">

      <div class="invoice-box">
         <div class="invoice-box-label">INVOICE</div>
         <div>${escapeHtml(invoiceNo)}</div>
      </div>

      <div class="invoice-box">
         <div class="invoice-box-label">DATE</div>
         <div>${escapeHtml(invoiceDateLabel)}</div>
      </div>
    </div>
    <table class="customer-table">
      <colgroup>
        <col style="width:33%">
        <col style="width:34%">
        <col style="width:33%">
      </colgroup>
      <thead>
       <tr>
         <th>NAME</th>
         <th>EMAIL</th>
         <th>PHONE</th>
       </tr>
      </thead>
      <tbody>
        <tr>
           <td>${escapeHtml(order.customerName || '')}</td>
           <td>${escapeHtml(order.customerEmail || '')}</td>
           <td>${escapeHtml(order.customerPhone || '')}</td>
        </tr>
      </tbody>
    </table>
    <div class="service-info-card">

      <div class="service-info-col">
         <div class="service-info-title">
            ORDER SUMMARY
         </div>

         <div class="service-info-body">
           ${orderSummaryHtml}
         </div>
      </div>

      <div class="service-info-col">
        <div class="service-info-title">
            ORDER INFORMATION
        </div>
        <div class="service-info-body">
            ${orderInfoHtml}
        </div>
      </div>

    </div>
    <div class="invoice-to-card">
      <div class="invoice-section-title">SHIPPING ADDRESS</div>
      <div class="invoice-to-body">
        ${addressHtml}
      </div>
    </div>
    

    <table class="invoice-service-table">
      <thead>
        <tr>
          <th>S.No</th>
          <th>Product</th>
          <th>Variant (Size / Color)</th>
          <th>Quantity</th>
          <th class="right">Unit Price</th>
          <th class="right">Amount</th>
        </tr>
      </thead>
      <tbody>
        ${invoiceRowsHtml}
      </tbody>
      
    </table>
    <div class="invoice-bottom-section">
      <div class="invoice-bottom-left">
        <div class="amount-words">
          <strong>Amount in Words:</strong><br>
          ${escapeHtml(amountInWordsHtml)}
        </div>
        <div class="invoice-notes">
           <strong>Notes:</strong>
             <ul>
              <li>Thank you for your merchandise purchase from H2 House of Health.</li>
              <li>Please keep this invoice for order, warranty, exchange, and support reference.</li>
             </ul>
        </div>
      </div>
      <div class="summary-box">
       <div class="summary-row">
         <span>Subtotal</span>
         <span>
            ${formatInvoiceInr(subtotalAmountInr)}
         </span>
       </div>
       <div class="summary-row">
         <span>Discount</span>
         <span>
           - ${formatInvoiceInr(discountAmountInr)}
         </span>
       </div>
       <div class="summary-row">
         <span>Shipping</span>
         <span>
           ${formatInvoiceInr(shippingAmountInr)}
         </span>
       </div>
       <div class="summary-row">
         <span>CGST (9%)</span>
         <span>
           ${formatInvoiceInr((gstAmountInr || 0) / 2)}
         </span>
       </div>
       <div class="summary-row">
         <span>SGST (9%)</span>
         <span>
           ${formatInvoiceInr((gstAmountInr || 0) / 2)}
         </span>
       </div>
       <div class="summary-row summary-total">
         <span>GRAND TOTAL</span>
         <span>
            ${formatInvoiceInr(amountInr)}
         </span>
       </div>
      </div>
    </div>
    <div class="invoice-company-footer">
      <div>
        P: 91000 56979, 91000 86979<br>
        E: hello@h2houseofhealth.com
      </div>
      <div>
        A: 47A, Journalist Colony, Road No:70,<br>
        Jubilee Hills, Hyderabad - 500033<br>
        W: www.h2houseofhealth.com
      </div>
    </div>
    
  </div>
  <script>
    (function() {
      var btn = document.getElementById('invoiceDownloadBtn');
      if (!btn) return;
      var downloadUrl = ${JSON.stringify(invoiceDownloadUrl)};
      var invoiceNo = ${JSON.stringify(invoiceNo || 'invoice')};
      btn.addEventListener('click', async function(e) {
        e.preventDefault();
        var origText = btn.textContent;
        btn.textContent = 'Downloading PDF...';
        btn.style.opacity = '0.7';
        btn.disabled = true;
        try {
          var res = await fetch(downloadUrl);
          var ct = res.headers.get('content-type') || '';
          if (res.ok && ct.toLowerCase().indexOf('application/pdf') !== -1) {
            var blob = await res.blob();
            var blobUrl = window.URL.createObjectURL(blob);
            var a = document.createElement('a');
            a.href = blobUrl;
            a.download = 'H2_Invoice_' + String(invoiceNo).replace(/[^a-zA-Z0-9_-]/g, '_') + '.pdf';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(function() { window.URL.revokeObjectURL(blobUrl); }, 2000);
            btn.textContent = origText;
            btn.style.opacity = '1';
            btn.disabled = false;
            return;
          }
        } catch (err) {
          console.warn('PDF download error:', err);
        }
        btn.textContent = origText;
        btn.style.opacity = '1';
        btn.disabled = false;
        window.print();
      });
    })();
  </script>
</body>
</html>`;
  return sendInvoiceResponse(req, res, invoiceHtml, invoiceNo);
});

app.get('/invoice/booking', async (req, res) => {
  const access = verifyInvoiceAccessToken(req.query?.token);
  if (!access || access.scope !== 'booking_invoice' || !Number.isInteger(access.bookingId) || !Number.isInteger(access.userId)) {
    return res.status(400).send('Invalid or expired invoice link');
  }

  const booking = db
    .prepare(
      `SELECT id,
              user_id AS userId,
              booking_group_id AS bookingGroupId,
              service_name AS serviceName,
              booking_date AS bookingDate,
              booking_time AS bookingTime,
              status,
              payment_status AS paymentStatus,
              payment_order_id AS paymentOrderId,
              payment_reference AS paymentReference,
              is_topup_session AS isTopUpSession,
              paid_amount_paise AS paidAmountPaise,
              paid_at AS paidAt,
              created_at AS createdAt,
              guest_name AS guestName,
              guest_email AS guestEmail,
              guest_phone AS guestPhone
              FROM bookings
              WHERE id = ?`
    )
    .get(access.bookingId);
  if (!booking || Number(booking.userId) !== access.userId) {
    return res.status(404).send('Invoice not found');
  }
  if (String(booking.paymentStatus || '').trim().toLowerCase() !== 'paid') {
    return res.status(409).send('Invoice is available only for paid bookings');
  }

  const bookingOwner = getUserById(booking.userId);
  const pricingUser = {
    membershipStatus: bookingOwner?.membershipStatus || 'inactive',
    membershipStartedAt: bookingOwner?.membershipStartedAt || null,
    membershipExpiresAt: bookingOwner?.membershipExpiresAt || null,
    mobile: bookingOwner?.mobile || '',
  };

  const groupBookings = booking.bookingGroupId
    ? db
        .prepare(
          `SELECT id,
                  user_id AS userId,
                  booking_group_id AS bookingGroupId,
                  service_name AS serviceName,
                  booking_date AS bookingDate,
                  booking_time AS bookingTime,
                  status,
                  payment_status AS paymentStatus,
                  payment_order_id AS paymentOrderId,
                  payment_reference AS paymentReference,
                  is_topup_session AS isTopUpSession,
                  paid_amount_paise AS paidAmountPaise
           FROM bookings
           WHERE booking_group_id = ?
           ORDER BY booking_date, booking_time, id`
        )
        .all(booking.bookingGroupId)
    : [booking];

  const activeBookings = groupBookings.filter((entry) => String(entry.status || '').toLowerCase() !== 'cancelled');
  let summary = null;
  try {
    summary = buildBookingInvoiceSummary(activeBookings, pricingUser);
  } catch {
    summary = null;
  }

  const invoiceSummary = summary?.gstIncluded ? summary : summary ? finalizeSummaryWithGst(summary) : null;
  const amountInr = Number(
    invoiceSummary?.payableAmountInr ?? invoiceSummary?.totalAmountInr ?? invoiceSummary?.amountInr ?? 0
  );
  if (amountInr <= 0) {
    return res.status(409).send('Invoice is available only for paid bookings with amount greater than 0');
  }
  const invoiceItems =
    Array.isArray(invoiceSummary?.invoiceItems) && invoiceSummary.invoiceItems.length
      ? invoiceSummary.invoiceItems
      : [
          {
            serviceName: invoiceSummary?.serviceName || booking.serviceName || 'Booking',
            bookingDate: booking.bookingDate,
            bookingTime: booking.bookingTime,
            amountInr,
          },
      ];
  const grossBreakdown = getGstBreakdownForAmountInr(amountInr, { fromGross: true });
  const explicitSubtotalAmountInr = Number(invoiceSummary?.subtotalAmountInr);
  const explicitTaxableAmountInr = Number(invoiceSummary?.taxableAmountInr);
  const explicitGstAmountInr = Number(invoiceSummary?.gstAmountInr);
  const useExplicitSplit =
    Number.isFinite(explicitSubtotalAmountInr) &&
    Number.isFinite(explicitGstAmountInr) &&
    explicitSubtotalAmountInr > 0 &&
    explicitGstAmountInr > 0;
  const taxableAmountInr =
    Number.isFinite(explicitTaxableAmountInr) && explicitTaxableAmountInr > 0
      ? explicitTaxableAmountInr
      : useExplicitSplit
        ? Math.max(0, explicitSubtotalAmountInr - Number(invoiceSummary?.discountAmountInr || 0))
        : grossBreakdown.subtotalAmountInr;
  const subtotalAmountInr = useExplicitSplit ? explicitSubtotalAmountInr : taxableAmountInr;
  const gstAmountInr = useExplicitSplit ? explicitGstAmountInr : grossBreakdown.gstAmountInr;
  const invoiceLineItems = normalizeInvoiceLineItems(invoiceItems, subtotalAmountInr);
  const discountRowsHtml = buildDiscountInvoiceRowHtml(invoiceSummary?.discountAmountInr, invoiceSummary?.couponCode);
  const invoiceRowsHtml = `${buildInvoiceRowsHtml(invoiceLineItems)}${discountRowsHtml}`;
  const serviceDescriptionHtml = buildServiceDescriptionHtml(invoiceLineItems, invoiceSummary?.serviceName || booking.serviceName || 'Booking');
  const serviceDetailsHtml = buildServiceDetailsHtml(invoiceLineItems, invoiceSummary?.serviceName || booking.serviceName || 'Booking');
  const amountInWordsHtml = buildAmountInWordsHtml(amountInr);
  const invoiceNo = `BK-${booking.id}`;
  const invoiceDownloadUrl = `/invoice/booking?token=${encodeURIComponent(String(req.query.token || ''))}&format=pdf&download=1`;
  const paidAtLabel = formatInvoiceDateTime(booking.paidAt);
  const generatedAtLabel = formatInvoiceDateTime(new Date());
  const customerName = bookingOwner?.name || booking.guestName || '';
  const customerEmail = bookingOwner?.email || booking.guestEmail || '';
  const customerMobile = bookingOwner?.mobile || booking.guestPhone || '';
  console.log({bookingId: booking.id,bookingOwnerMobile: bookingOwner?.mobile,guestPhone: booking.guestPhone,customerMobile,});


  const invoiceHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Billing Invoice ${escapeHtml(invoiceNo)}</title>
  <style>
    @page{size:240mm 320mm;margin:0}
    :root{--ink:#111;--muted:#444;--line:#e8e8f0}
    html,body{min-height:100%;height:auto;overflow-y:auto}
    body{
      font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;
      margin:0;
      color:var(--ink);
      background:#f3f3f7;
      -webkit-print-color-adjust:exact;
      print-color-adjust:exact;
    }
    .invoice-toolbar{
      position:fixed;
      top:18px;
      right:18px;
      z-index:10;
      display:flex;
      justify-content:flex-end;
      pointer-events:none;
    }
    .invoice-download-btn{
      display:inline-flex;
      align-items:center;
      justify-content:center;
      min-height:42px;
      padding:0 18px;
      border:none;
      cursor:pointer;
      border-radius:6px;
      background:#AE5431;
      color:#fff;
      text-decoration:none;
      font-size:13px;
      font-weight:800;
      text-transform:uppercase;
      letter-spacing:.04em;
      box-shadow:0 8px 18px rgba(174,84,49,.22);
      pointer-events:auto;
      font-family:inherit;
      transition:background 0.15s ease, opacity 0.15s ease;
    }
    .invoice-download-btn:hover,
    .invoice-download-btn:focus-visible{
      background:#963f22;
    }
    .page{
      position:relative;
      width:min(240mm, calc(100% - 24px));
      margin:18px auto;
      box-sizing:border-box;
      background:#fff;
      padding:30mm 18mm 18mm 18mm;
      box-shadow:0 10px 32px rgba(0,0,0,.10);
      overflow:visible;
    }
    .page::before{
      content:"";
      position:absolute;
      inset:0 0 auto 0;
      height:120mm;
      background:url('${INVOICE_PAGE_BG_DATA_URI}') no-repeat top center;
      background-size:100% auto;
      pointer-events:none;
      z-index:0;
    }
    .page > *{
      position:relative;
      z-index:1;
    }
    .row{display:flex;gap:16px;justify-content:space-between;align-items:flex-start;flex-wrap:wrap}
    .invoice-header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:8px}
    .invoice-logo-wrap{margin-left:auto;text-align:right}
    .invoice-logo-img{height:52px;width:auto;max-width:180px;object-fit:contain;display:block}
    .title{font-size:18px;margin:0 0 4px;letter-spacing:.02em}
    .muted{color:var(--muted);font-size:13px;line-height:1.35}
    .block{margin-top:10px}
    .invoice-box{
       border:1px solid rgba(174,84,49,0.35);
       margin-top:8px;
       width:220px;
       margin-left:auto;
       margin-bottom:12px;
    }
    .invoice-box-label,
    .invoice-section-title{

       background:#AE5431;
       color:#fff;
       padding:12px;
       font-weight:700;
       text-align:center;
    }
    .invoice-box,
    .invoice-to-card{
      border:1px solid rgba(174,84,49,0.35);
    }
    .invoice-box div:last-child{
       padding:10px;
       text-align:center;
    }
    .invoice-to-card{
      margin-top:24px;
      border:1px solid rgba(174,84,49,0.35);
    }
    .invoice-to-body{
      padding:14px 18px;
    }
    .invoice-section-title{
      background:#AE5431;
      padding:10px;
      font-weight:700;
      text-align:center;
    }
    .customer-table{
       width:100%;
       margin-top:24px;
       border-collapse:collapse;
       table-layout:fixed;
    }

    .customer-table th{
       background:#AE5431;
       color:#fff;
       padding:12px;
    }
    .customer-table td{
       padding:16px;
       border:1px solid #d7b5a2;
    }
    .service-info-card{
      display:grid;
      grid-template-columns:1fr 1fr;
      margin-top:24px;
      margin-bottom:24px;
      border:1px solid rgba(174,84,49,0.35);
    }
    .invoice-bottom-section{
      display:flex;
      justify-content:space-between;
      align-items:flex-start;
      margin-top:24px;
      gap:40px;
    }
     
    .invoice-bottom-left{
      flex:1;
    }
    .summary-box{
       width:340px;
       margin-left:auto;
       margin-top:24px;
       border:1px solid rgba(174,84,49,.35);
    }
    .invoice-bottom-section .summary-box{
      margin-top:0;
    }
    .summary-row{
       display:flex;
       justify-content:space-between;
       padding:12px 18px;
       border-bottom:1px solid rgba(174,84,49,.15);
    }

    .summary-row:last-child{
      border-bottom:none;
    }

    .summary-total{
      background:#AE5431;
      color:#fff;
      font-weight:700;
    
    }
    .service-info-col{
      border-right:1px solid rgba(174,84,49,0.35);
    }
    .service-info-col:last-child{
      border-right:none;
    }
    .service-info-title{
      background:#AE5431;
      color:#fff;
      padding:12px;
      font-weight:700;
      text-align:center;
    }
    .service-info-body{
      padding:18px;
      min-height:120px;
      line-height:1.8;
    }
    .invoice-service-summary + .invoice-service-summary{
      margin-top:14px;
      padding-top:14px;
      border-top:1px solid rgba(174,84,49,0.16);
    }
    .invoice-service-summary strong,
    .invoice-detail-list strong{
      display:block;
      color:#AE5431;
      line-height:1.35;
    }
    .invoice-service-summary span,
    .invoice-detail-list span{
      display:block;
      line-height:1.55;
    }
    .invoice-detail-list{
      margin:0;
      padding-left:18px;
    }
    .invoice-detail-list li + li{
      margin-top:10px;
    }
    
    .gst{margin-top:6px}
    .gst-space{display:inline-block;min-width:240px;border-bottom:1px solid #777;transform:translateY(-2px)}
    table{width:100%;border-collapse:collapse;margin-top:18px}
    .invoice-service-table{width:100%;border-collapse:collapse;margin-top:24px;}
    .invoice-service-table th{background:#AE5431;color:#fff;border:1px solid rgba(174,84,49,.35);padding:12px;}
    .invoice-service-table td{border:1px solid rgba(174,84,49,.35);padding:14px;}
    .invoice-service-table thead{display:table-header-group}
    .invoice-service-table tr{break-inside:avoid;page-break-inside:avoid}
    th,td{border-bottom:1px solid var(--line);padding:10px 8px;text-align:left;font-size:14px;vertical-align:top}
    th{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.05em}
    .right{text-align:right}
    .total{font-weight:700;font-size:16px}
    .footer{margin-top:14px}
    .invoice-service-summary,
    .invoice-detail-list li,
    .summary-box{
      break-inside:avoid;
      page-break-inside:avoid;
    }
    .invoice-company-footer{
      display:grid;
      grid-template-columns:1fr 1fr;
      gap:24px;
      margin-top:24px;
      font-size:14px;
      line-height:1.55;
      color:#111;
    }
    .invoice-company-footer div:last-child{text-align:right}
    @media screen and (max-width:700px){
      html,body{height:auto;min-height:100%}
      body{background:#fff}
      .page{
        width:100%;
        margin:0;
        padding:132px 16px 24px;
        box-shadow:none;
      }
      .page::before{
        height:180px;
        background-size:100% auto;
      }
      .invoice-box{width:min(220px, 100%)}
      .customer-table{table-layout:auto}
      .customer-table th,
      .customer-table td{display:block;width:100%;text-align:left}
      .customer-table colgroup,
      .customer-table thead{display:none}
      .customer-table td:nth-child(1)::before{content:"Invoice to: ";font-weight:700;color:#AE5431}
      .customer-table td:nth-child(2)::before{content:"Email: ";font-weight:700;color:#AE5431}
      .customer-table td:nth-child(3)::before{content:"Phone: ";font-weight:700;color:#AE5431}
      .service-info-card{display:block}
      .service-info-col{border-right:0;border-bottom:1px solid rgba(174,84,49,0.35)}
      .service-info-col:last-child{border-bottom:0}
      .service-info-body{min-height:auto}
      .invoice-bottom-section{display:block}
      .summary-box{width:100%;margin-left:0}
      .invoice-bottom-section .summary-box{margin-top:16px}
      .row{display:block}
      .row > div{max-width:100%;overflow-wrap:anywhere}
      .row > div + div{margin-top:18px}
      .title{font-size:17px}
      .muted{font-size:12px}
      .gst-space{display:block;min-width:0;width:100%;max-width:260px;margin-top:4px;transform:none}
      table{table-layout:fixed;margin-top:16px}
      th,td{padding:9px 5px;font-size:12px;overflow-wrap:anywhere}
      th{font-size:10px;letter-spacing:.03em}
      .total{font-size:14px}
      .invoice-company-footer{grid-template-columns:1fr;margin-top:40px;gap:18px}
      .invoice-company-footer div:last-child{text-align:left}
    }
    @media print{
      body{background:#fff}
      .page{
        width:240mm;
        margin:0;
        box-shadow:none;
        break-after:auto;
      }
      .service-info-card,
      .invoice-bottom-section{
        break-inside:auto;
        page-break-inside:auto;
      }
    }
  </style>
</head>
<body>
  <div class="invoice-toolbar">
    <button class="invoice-download-btn" id="invoiceDownloadBtn" type="button">Download Invoice (PDF)</button>
  </div>
  <div class="page">
    <div class="row invoice-header">
      <div>
        <div style="font-weight:700;font-size:15px;color:#111;">
           Vasporixus Apex Therapeutics LLP
        </div>
        <div class="muted" style="margin-top:2px;">
           GSTIN: 36ABBFV3058K1ZW
        </div>
      </div>
      <div class="invoice-logo-wrap">
        <img class="invoice-logo-img" src="${H2_INVOICE_LOGO_DATA_URI}" alt="H2 House of Health" />
      </div>
    </div>
    <div style="text-align:right;">

      <div class="invoice-box">
         <div class="invoice-box-label">INVOICE</div>
         <div>${escapeHtml(invoiceNo)}</div>
      </div>

      <div class="invoice-box">
         <div class="invoice-box-label">DATE</div>
         <div>${escapeHtml(paidAtLabel || generatedAtLabel)}</div>
      </div>
    </div>
    <table class="customer-table">
      <colgroup>
        <col style="width:33%">
        <col style="width:34%">
        <col style="width:33%">
      </colgroup>
      <thead>
       <tr>
         <th>INVOICE TO</th>
         <th>EMAIL</th>
         <th>PHONE</th>
       </tr>
      </thead>
      <tbody>
        <tr>
           <td>${escapeHtml(customerName)}</td>
           <td>${escapeHtml(customerEmail)}</td>
           <td>${escapeHtml(customerMobile)}</td>
        </tr>
      </tbody>
    </table>
    <div class="service-info-card">

      <div class="service-info-col">
         <div class="service-info-title">
            DESCRIPTION
         </div>

         <div class="service-info-body">
           ${serviceDescriptionHtml}
         </div>
      </div>

      <div class="service-info-col">
        <div class="service-info-title">
            SERVICE DETAILS
        </div>
        <div class="service-info-body">
            ${serviceDetailsHtml}
        </div>
      </div>

    </div>
    

    <table class="invoice-service-table">
      <thead>
        <tr>
          <th>S.N0</th>
          <th>DESCRIPTION</th>
          <th>QYT</th>
          <th class="right">UNIT PRICE</th>
          <th class="right">Amount</th>
        </tr>
      </thead>
      <tbody>
        ${invoiceRowsHtml}
      </tbody>
      
    </table>
    <div class="invoice-bottom-section">
      <div class="invoice-bottom-left">
        <div class="amount-words">
          <strong>Amount in Words:</strong><br>
          ${escapeHtml(amountInWordsHtml)}
        </div>
        <div class="invoice-notes">
           <strong>Notes:</strong>
             <ul>
              <li>Payment to be made within 15 days from the date of invoice.</li>
              <li>Please quote the invoice number while making the payment.</li>
             </ul>
        </div>
      </div>
      <div class="summary-box">
       <div class="summary-row">
         <span>Sub Total</span>
         <span>
            ${formatInvoiceInr(subtotalAmountInr)}
         </span>
       </div>
       ${Number(invoiceSummary?.discountAmountInr || 0) > 0 ? `<div class="summary-row">
         <span>Discount${invoiceSummary?.couponCode ? ` (${escapeHtml(String(invoiceSummary.couponCode))})` : ''}</span>
         <span>
           - ${formatInvoiceInr(invoiceSummary.discountAmountInr)}
         </span>
       </div>` : ''}
       <div class="summary-row">
         <span>CGST (9%)</span>
         <span>
           ${formatInvoiceInr((gstAmountInr || 0) / 2)}
         </span>
       </div>
       <div class="summary-row">
         <span>SGST (9%)</span>
         <span>
           ${formatInvoiceInr((gstAmountInr || 0) / 2)}
         </span>
       </div>
       <div class="summary-row summary-total">
         <span>TOTAL</span>
         <span>
            ${formatInvoiceInr(amountInr)}
         </span>
       </div>
      </div>
    </div>
    <div class="invoice-company-footer">
      <div>
        P: 91000 56979, 91000 86979<br>
        E: hello@h2houseofhealth.com
      </div>
      <div>
        A: 47A, Journalist Colony, Road No:70,<br>
        Jubilee Hills, Hyderabad - 500033<br>
        W: www.h2houseofhealth.com
      </div>
    </div>
    
  </div>
  <script>
    (function() {
      var btn = document.getElementById('invoiceDownloadBtn');
      if (!btn) return;
      var downloadUrl = ${JSON.stringify(invoiceDownloadUrl)};
      var invoiceNo = ${JSON.stringify(invoiceNo || 'invoice')};
      btn.addEventListener('click', async function(e) {
        e.preventDefault();
        var origText = btn.textContent;
        btn.textContent = 'Downloading PDF...';
        btn.style.opacity = '0.7';
        btn.disabled = true;
        try {
          var res = await fetch(downloadUrl);
          var ct = res.headers.get('content-type') || '';
          if (res.ok && ct.toLowerCase().indexOf('application/pdf') !== -1) {
            var blob = await res.blob();
            var blobUrl = window.URL.createObjectURL(blob);
            var a = document.createElement('a');
            a.href = blobUrl;
            a.download = 'H2_Invoice_' + String(invoiceNo).replace(/[^a-zA-Z0-9_-]/g, '_') + '.pdf';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(function() { window.URL.revokeObjectURL(blobUrl); }, 2000);
            btn.textContent = origText;
            btn.style.opacity = '1';
            btn.disabled = false;
            return;
          }
        } catch (err) {
          console.warn('PDF download error:', err);
        }
        btn.textContent = origText;
        btn.style.opacity = '1';
        btn.disabled = false;
        window.print();
      });
    })();
  </script>
</body>
</html>`;
  return sendInvoiceResponse(req, res, invoiceHtml, invoiceNo);
});

app.get('/invoice/membership', async (req, res) => {
  const access = verifyInvoiceAccessToken(req.query?.token);
  if (!access || access.scope !== 'membership_invoice' || !access.orderId || !Number.isInteger(access.userId)) {
    return res.status(400).send('Invalid or expired invoice link');
  }

  const order = db
    .prepare(
      `SELECT order_id AS orderId,
              user_id AS userId,
              plan_id AS planId,
              people_count AS peopleCount,
              original_amount_paise AS originalAmountPaise,
              amount_paise AS amountPaise,
              discount_amount_paise AS discountAmountPaise,
              coupon_code AS couponCode,
              status,
              payment_reference AS paymentReference,
              paid_at AS paidAt,
              created_at AS createdAt
       FROM membership_payment_orders
       WHERE order_id = ?`
    )
    .get(access.orderId);

  if (!order || Number(order.userId) !== Number(access.userId)) {
    return res.status(404).send('Invoice not found');
  }
  if (String(order.status || '').trim().toLowerCase() !== 'paid') {
    return res.status(409).send('Invoice is available only for paid membership orders');
  }

  const user = getUserById(order.userId);
  const invoiceNo = `MB-${escapeHtml(order.orderId)}`;
  const invoiceDownloadUrl = `/invoice/membership?token=${encodeURIComponent(String(req.query.token || ''))}&format=pdf&download=1`;
  const paidAtLabel = formatInvoiceDateTime(order.paidAt);
  const generatedAtLabel = formatInvoiceDateTime(new Date());
  const originalAmountInr = Math.round(Number(order.originalAmountPaise || 0) / 100);
  const discountInr = Math.round(Number(order.discountAmountPaise || 0) / 100);
  const amountInr = Math.max(0, originalAmountInr - discountInr);
  const taxableAmountInr = Math.max(0, Math.round(amountInr / (1 + GST_RATE_PERCENT / 100)));
  const gstAmountInr = Math.max(0, amountInr - taxableAmountInr);

  const invoiceHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Membership Invoice ${invoiceNo}</title>
  <style>
    :root{--ink:#111;--muted:#444;--line:#e8e8f0}
    html,body{min-height:100%;height:auto;overflow-y:auto}
    body{
      font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;
      margin:0;
      color:var(--ink);
      background:#f3f3f7;
      -webkit-print-color-adjust:exact;
      print-color-adjust:exact;
    }
    .invoice-toolbar{
      position:fixed;
      top:18px;
      right:18px;
      z-index:10;
      display:flex;
      justify-content:flex-end;
      pointer-events:none;
    }
    .invoice-download-btn{
      display:inline-flex;
      align-items:center;
      justify-content:center;
      min-height:42px;
      padding:0 18px;
      border:none;
      cursor:pointer;
      border-radius:6px;
      background:#AE5431;
      color:#fff;
      text-decoration:none;
      font-size:13px;
      font-weight:800;
      text-transform:uppercase;
      letter-spacing:.04em;
      box-shadow:0 8px 18px rgba(174,84,49,.22);
      pointer-events:auto;
      font-family:inherit;
      transition:background 0.15s ease, opacity 0.15s ease;
    }
    .invoice-download-btn:hover,
    .invoice-download-btn:focus-visible{
      background:#963f22;
    }
    .page{
      width:min(240mm, calc(100% - 24px));
      min-height:320mm;
      margin:18px auto;
      box-sizing:border-box;
      background:#fff url('${INVOICE_PAGE_BG_DATA_URI}') no-repeat top center;
      background-size:100% 100%;
      padding:30mm 18mm 18mm 18mm;
      box-shadow:0 10px 32px rgba(0,0,0,.10);
      overflow:visible;
    }
    .row{display:flex;gap:16px;justify-content:space-between;align-items:flex-start;flex-wrap:wrap}
    .invoice-header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:12px}
    .invoice-logo-wrap{margin-left:auto;text-align:right}
    .invoice-logo-img{height:52px;width:auto;max-width:180px;object-fit:contain;display:block}
    .title{font-size:18px;margin:0 0 4px;letter-spacing:.02em}
    .muted{color:var(--muted);font-size:13px;line-height:1.35}
    .gst{margin-top:6px}
    .gst-space{display:inline-block;min-width:240px;border-bottom:1px solid #777;transform:translateY(-2px)}
    table{width:100%;border-collapse:collapse;margin-top:18px}
    th,td{border-bottom:1px solid var(--line);padding:10px 8px;text-align:left;font-size:14px;vertical-align:top}
    th{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.05em}
    .right{text-align:right}
    .total{font-weight:700;font-size:16px}
    .summary-box{
       width:320px;
       margin-left:auto;
       margin-top:20px;
       border:1px solid #d7b5a2;
       flex-shrink:0;
      }
    .summary-row{
       display:flex;
       justify-content:space-between;
       padding:10px 16px;
       border-bottom:1px solid #e5d4cb;
    }
    .summary-total{
      background:#AE5431;
      color:#fff;
      font-weight:700;
    }
    .amount-words{margin-top:60px;font-size:16px;}
    .amount-words strong{color:#AE5431;}
    .amount-words{clear:both;margin-top:50px;}
    .invoice-notes strong{color:#AE5431;}
    .invoice-notes ol{margin-top:10px;padding-left:22px;}
    .invoice-notes{margin-top:24px;margin-bottom:120px;}
    .invoice-company-footer{
        display:grid;
        margin-top:180px;
        padding-top:20px;
        border-top:1px solid #d7b5a2;
        clear:both;
        gap:40px;
        grid-template-columns:1fr 1fr;
    }
    .invoice-company-footer div{word-break:break-word;}
    .footer{margin-top:24px}
    @media screen and (max-width:700px){
      html,body{height:auto;min-height:100%}
      body{background:#fff}
      .page{
        width:100%;
        min-height:calc(100vw * 1448 / 1086);
        margin:0;
        padding:132px 16px 24px;
        box-shadow:none;
        background-size:100% 100%;
      }
      .summary-box{width:100%;margin-left:0}
      .invoice-company-footer{grid-template-columns:1fr;margin-top:72px;gap:18px}
      .invoice-company-footer div{text-align:left !important}
      .row{display:block}
      .row > div{max-width:100%;overflow-wrap:anywhere}
      .row > div + div{margin-top:18px}
      .title{font-size:17px}
      .muted{font-size:12px}
      .gst-space{display:block;min-width:0;width:100%;max-width:260px;margin-top:4px;transform:none}
      table{table-layout:fixed;margin-top:16px}
      th,td{padding:9px 5px;font-size:12px;overflow-wrap:anywhere}
      th{font-size:10px;letter-spacing:.03em}
      .total{font-size:14px}
    }
    @media print{
      body{background:#fff}
      .page{width:240mm;margin:0;box-shadow:none}
    }
  </style>
</head>
<body>
  <div class="invoice-toolbar">
    <button class="invoice-download-btn" id="invoiceDownloadBtn" type="button">Download Invoice (PDF)</button>
  </div>
  <div class="page">
    <div class="row invoice-header">
      <div>
        <div style="font-weight:700;font-size:15px;color:#111;">
           Vasporixus Apex Therapeutics LLP
        </div>
        <div class="muted" style="margin-top:2px;">
           GSTIN: 36ABBFV3058K1ZW
        </div>
      </div>
      <div class="invoice-logo-wrap">
        <img class="invoice-logo-img" src="${H2_INVOICE_LOGO_DATA_URI}" alt="H2 House of Health" />
      </div>
    </div>
    <div class="row" style="margin-top:16px;">
      <div>
        <h1 class="title">Membership Invoice</h1>
        <div class="muted">Invoice No: ${invoiceNo}</div>
        ${paidAtLabel ? `<div class="muted">Paid at: ${escapeHtml(paidAtLabel)}</div>` : ''}
      </div>
      <div>
        <div class="muted"><strong>Customer</strong></div>
        <div>${escapeHtml(user?.name || '')}</div>
        <div class="muted">${escapeHtml(user?.email || '')}</div>
        <div class="muted">${escapeHtml(user?.mobile || '')}</div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th>Plan</th>
          <th>Members</th>
          <th class="right">Amount</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>${escapeHtml(String(order.planId || 'Membership'))}</td>
          <td>${escapeHtml(String(order.peopleCount || 1))}</td>
          <td class="right">Rs. ${Number(originalAmountInr || 0).toLocaleString('en-IN')}</td>
        </tr>
        ${discountInr > 0 ? `<tr><td colspan="2">Discount ${order.couponCode ? `(${escapeHtml(String(order.couponCode))})` : ''}</td><td class="right">- Rs. ${discountInr.toLocaleString('en-IN')}</td></tr>` : ''}
      </tbody>
    </table>
    <div class="summary-box">
      <div class="summary-row">
        <span>Sub Total</span>
        <span>
           Rs. ${Number((amountInr || 0) - (gstAmountInr || 0)).toLocaleString('en-IN')}
        </span>
      </div>

      <div class="summary-row">
         <span>CGST (9%)</span>
         <span>
            Rs. ${Number((gstAmountInr || 0)/2).toLocaleString('en-IN')}
         </span>
      </div>

      <div class="summary-row">
         <span>SGST (9%)</span>
         <span>
             Rs. ${Number((gstAmountInr || 0)/2).toLocaleString('en-IN')}
          </span>
      </div>

      <div class="summary-row summary-total">
         <span>Total</span>
         <span>
           Rs. ${Number(amountInr || 0).toLocaleString('en-IN')}
         </span>
       </div>
    </div>
    <div class="summary-box">
      <div class="summary-row">
        <span>Sub Total</span>
        <span>
           Rs. ${Number((amountInr || 0) - (gstAmountInr || 0)).toLocaleString('en-IN')}
        </span>
      </div>
      <div class="summary-row">
         <span>CGST (9%)</span>
         <span>
           Rs. ${Number((gstAmountInr || 0)/2).toLocaleString('en-IN')}
         </span>
      </div>
      <div class="summary-row">
       <span>SGST (9%)</span>
       <span>
         Rs. ${Number((gstAmountInr || 0)/2).toLocaleString('en-IN')}
       </span>
      </div>
      <div class="summary-row summary-total">
        <span>Total</span>
        <span>
          Rs. ${Number(amountInr || 0).toLocaleString('en-IN')}
        </span>
      </div>
    </div>
    <div class="invoice-company-footer">
      <div>
        <strong>P:</strong> 91000 56979, 91000 86979<br>
        <strong>E:</strong> hello@h2houseofhealth.com
      </div>
      <div style="text-align:right;">
          <strong>A:</strong> 47A Journalist Colony,<br>
          Jubilee Hills, Hyderabad - 500033<br>
          <strong>W:</strong> www.h2houseofhealth.com
      </div>
    </div>
  </div>
  <script>
    (function() {
      var btn = document.getElementById('invoiceDownloadBtn');
      if (!btn) return;
      var downloadUrl = ${JSON.stringify(invoiceDownloadUrl)};
      var invoiceNo = ${JSON.stringify(invoiceNo || 'invoice')};
      btn.addEventListener('click', async function(e) {
        e.preventDefault();
        var origText = btn.textContent;
        btn.textContent = 'Downloading PDF...';
        btn.style.opacity = '0.7';
        btn.disabled = true;
        try {
          var res = await fetch(downloadUrl);
          var ct = res.headers.get('content-type') || '';
          if (res.ok && ct.toLowerCase().indexOf('application/pdf') !== -1) {
            var blob = await res.blob();
            var blobUrl = window.URL.createObjectURL(blob);
            var a = document.createElement('a');
            a.href = blobUrl;
            a.download = 'H2_Invoice_' + String(invoiceNo).replace(/[^a-zA-Z0-9_-]/g, '_') + '.pdf';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(function() { window.URL.revokeObjectURL(blobUrl); }, 2000);
            btn.textContent = origText;
            btn.style.opacity = '1';
            btn.disabled = false;
            return;
          }
        } catch (err) {
          console.warn('PDF download error:', err);
        }
        btn.textContent = origText;
        btn.style.opacity = '1';
        btn.disabled = false;
        window.print();
      });
    })();
  </script>
</body>
</html>`;
  return sendInvoiceResponse(req, res, invoiceHtml, invoiceNo);
});

app.post('/api/payments/verify', requireAuth, async (req, res) => {
  const bookingId = Number(req.body?.bookingId);
  const razorpayOrderId = String(req.body?.razorpay_order_id || '');
  const razorpayPaymentId = String(req.body?.razorpay_payment_id || '');
  const razorpaySignature = String(req.body?.razorpay_signature || '');

  if (!razorpay || !RAZORPAY_KEY_SECRET) {
    return res.status(503).json({ message: RAZORPAY_UNAVAILABLE_MESSAGE });
  }

  if (!Number.isInteger(bookingId) || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    return res.status(400).json({ message: 'Invalid payment verification payload' });
  }

  const booking = db
    .prepare(
      'SELECT id, user_id AS userId, booking_group_id AS bookingGroupId, payment_order_id AS paymentOrderId FROM bookings WHERE id = ?'
    )
    .get(bookingId);

  if (!booking) {
    return res.status(404).json({ message: 'booking not found' });
  }

  if (!canAccessBooking(req.user, booking.userId)) {
    return res.status(403).json({ message: 'forbidden' });
  }

  if (booking.paymentOrderId && booking.paymentOrderId !== razorpayOrderId) {
    return res.status(400).json({ message: 'Order mismatch' });
  }

  const expectedSignature = crypto
    .createHmac('sha256', RAZORPAY_KEY_SECRET)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');

  if (expectedSignature !== razorpaySignature) {
    return res.status(400).json({ message: 'Invalid payment signature' });
  }

  const paymentMethod = await getRazorpayPaymentMethod(razorpayPaymentId);

  if (booking.bookingGroupId) {
    const groupBookings = db
      .prepare(
        `SELECT id
         FROM bookings
         WHERE booking_group_id = ?
           AND status <> 'cancelled'
           AND payment_status <> 'paid'`
      )
      .all(booking.bookingGroupId);

    db.prepare(
      `UPDATE bookings
       SET payment_status = 'paid',
           paid_at = CASE WHEN paid_at IS NULL THEN datetime('now') ELSE paid_at END,
           payment_order_id = CASE WHEN ? <> '' THEN ? ELSE payment_order_id END,
           payment_reference = CASE WHEN ? <> '' THEN ? ELSE payment_reference END,
           payment_method = CASE WHEN ? <> '' THEN ? ELSE payment_method END,
           status = CASE WHEN status = 'pending' THEN 'booked' ELSE status END
       WHERE booking_group_id = ?
         AND status <> 'cancelled'
         AND payment_status <> 'paid'`
    ).run(razorpayOrderId, razorpayOrderId, razorpayPaymentId, razorpayPaymentId, paymentMethod, paymentMethod, booking.bookingGroupId);

    for (const gb of groupBookings) {
      void sendWhatsAppBookingConfirmation(gb.id).catch((err) => {
        console.error('[WhatsApp] Group booking confirmation error:', err?.message || err);
      });
      void sendBookingConfirmationEmail(gb.id).catch((err) => {
        console.error('[Email] Group booking confirmation error:', err?.message || err);
      });
    }

    return res.json({ bookingId, paid: true, bookingCount: groupBookings.length });
  }

  markBookingPaid(bookingId, razorpayOrderId, razorpayPaymentId, paymentMethod);
  return res.json({ bookingId, paid: true });
});

app.post('/api/payments/verify-cart', requireAuth, async (req, res) => {
  const razorpayOrderId = String(req.body?.razorpay_order_id || '');
  const razorpayPaymentId = String(req.body?.razorpay_payment_id || '');
  const razorpaySignature = String(req.body?.razorpay_signature || '');

  if (!razorpay || !RAZORPAY_KEY_SECRET) {
    return res.status(503).json({ message: RAZORPAY_UNAVAILABLE_MESSAGE });
  }
  if (req.user.role !== 'user') {
    return res.status(403).json({ message: 'forbidden' });
  }
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    return res.status(400).json({ message: 'Invalid payment verification payload' });
  }

  const expectedSignature = crypto
    .createHmac('sha256', RAZORPAY_KEY_SECRET)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');

  if (expectedSignature !== razorpaySignature) {
    return res.status(400).json({ message: 'Invalid payment signature' });
  }

  const paymentMethod = await getRazorpayPaymentMethod(razorpayPaymentId);

  const cartOrder = db
    .prepare(
      `SELECT order_id AS orderId,
              user_id AS userId,
              coupon_id AS couponId,
              coupon_code AS couponCode,
              discount_amount_paise AS discountAmountPaise,
              amount_paise AS amountPaise
       FROM cart_payment_orders
       WHERE order_id = ?`
    )
    .get(razorpayOrderId);
  if (!cartOrder || Number(cartOrder.userId) !== Number(req.user.id)) {
    return res.status(404).json({ message: 'Cart payment order not found.' });
  }

  const matchedBookings = db
    .prepare(
      `SELECT id,
              user_id AS userId,
              booking_group_id AS bookingGroupId,
              service_name AS serviceName,
              booking_date AS bookingDate,
              booking_time AS bookingTime,
              status,
              payment_status AS paymentStatus
       FROM bookings
       WHERE user_id = ?
         AND payment_order_id = ?
         AND status <> 'cancelled'
         AND payment_status <> 'paid'
       ORDER BY booking_date, booking_time, id`
    )
    .all(req.user.id, razorpayOrderId);

  if (!matchedBookings.length) {
    return res.status(404).json({ message: 'No payable bookings found for this payment order.' });
  }
  if (Number(cartOrder.couponId || 0) > 0) {
    const couponLimitError = validateCouponRedemptionLimit(Number(cartOrder.couponId), req.user.id);
    if (couponLimitError) {
      return res.status(409).json({ message: couponLimitError });
    }
  }

  const pricingUser = {
    membershipStatus: req.user.membershipStatus || 'inactive',
    membershipExpiresAt: req.user.membershipExpiresAt || null,
    mobile: req.user.mobile || '',
  };
  const summary = applyOneUseAdminPhoneDiscountToSummary(
    matchedBookings,
    pricingUser,
    buildAggregatePaymentSummary(matchedBookings, pricingUser)
  );

  db.prepare(
    `UPDATE bookings
     SET payment_status = 'paid',
         paid_at = CASE WHEN paid_at IS NULL THEN datetime('now') ELSE paid_at END,
         payment_order_id = CASE WHEN ? <> '' THEN ? ELSE payment_order_id END,
         payment_reference = CASE
           WHEN LOWER(COALESCE(payment_reference, '')) IN ('membership', 'buy_extra') THEN payment_reference
           WHEN ? <> '' THEN ?
           ELSE payment_reference
         END,
         is_topup_session = CASE
           WHEN LOWER(COALESCE(payment_reference, '')) = 'buy_extra' THEN 1
           ELSE COALESCE(is_topup_session, 0)
         END,
         payment_method = CASE WHEN ? <> '' THEN ? ELSE payment_method END,
         status = CASE WHEN status = 'pending' THEN 'booked' ELSE status END
     WHERE user_id = ?
       AND payment_order_id = ?
       AND status <> 'cancelled'
       AND payment_status <> 'paid'`
  ).run(razorpayOrderId, razorpayOrderId, razorpayPaymentId, razorpayPaymentId, paymentMethod, paymentMethod, req.user.id, razorpayOrderId);

  db.prepare(
    `UPDATE cart_payment_orders
     SET status = 'paid',
         payment_reference = ?,
         paid_at = datetime('now')
     WHERE order_id = ?`
  ).run(razorpayPaymentId, razorpayOrderId);

  if (Number(cartOrder.couponId || 0) > 0 && Number(cartOrder.discountAmountPaise || 0) > 0) {
    recordCouponRedemption({
      couponId: Number(cartOrder.couponId),
      userId: req.user.id,
      contextType: 'cart',
      contextRef: razorpayOrderId,
      discountAmountPaise: Number(cartOrder.discountAmountPaise || 0),
    });
  }
  if (matchedBookings.length) {
    consumeAdminDiscountForBooking(req.user.id, matchedBookings[0].id);
    for (const mb of matchedBookings) {
      void sendWhatsAppBookingConfirmation(mb.id).catch((err) => {
        console.error('[WhatsApp] Cart booking confirmation error:', err?.message || err);
      });
      void sendBookingConfirmationEmail(mb.id).catch((err) => {
        console.error('[Email] Cart booking confirmation error:', err?.message || err);
      });
    }
  }

  const paidAmountPaise = Number.isFinite(Number(cartOrder.amountPaise))
    ? Number(cartOrder.amountPaise)
    : Math.max(0, Math.round(Number(summary.totalAmountInr || 0) * 100) - Number(cartOrder.discountAmountPaise || 0));

  return res.json({
    paid: true,
    bookingCount: matchedBookings.length,
    bookingIds: matchedBookings.map((booking) => Number(booking.id)).filter((id) => Number.isInteger(id) && id > 0),
    unitCount: Number(summary.unitCount || 0),
    totalAmountInr: Math.round(paidAmountPaise / 100),
    discountAmountInr: Math.round(Number(cartOrder.discountAmountPaise || 0) / 100),
    originalAmountInr: Number(summary.totalAmountInr || 0),
    coupon: serializeAppliedCouponFromOrder(cartOrder),
  });
});

app.patch('/api/bookings/:id/status', requireAuth, (req, res) => {
  const bookingId = Number(req.params.id);
  const status = normalizeBookingStatus(req.body?.status);

  if (!Number.isInteger(bookingId)) {
    return res.status(400).json({ message: 'invalid booking id' });
  }

  if (!isValidStatus(status)) {
    return res.status(400).json({
      message: `invalid status: ${String(req.body?.status ?? '').trim() || '(empty)'}`,
      allowedStatuses: BOOKING_STATUSES,
    });
  }

  const existing = db
    .prepare(
      'SELECT id, user_id AS userId, status, payment_status AS paymentStatus, booking_group_id AS bookingGroupId, booking_date AS bookingDate, booking_time AS bookingTime, notes FROM bookings WHERE id = ?'
    )
    .get(bookingId);

  if (!existing) {
    return res.status(404).json({ message: 'booking not found' });
  }

  if (!canAccessBooking(req.user, existing.userId)) {
    return res.status(403).json({ message: 'forbidden' });
  }

  if (req.user.role !== 'admin' && ['completed', 'cancelled'].includes(String(existing.status || '').trim().toLowerCase())) {
    return res.status(409).json({ message: 'completed/cancelled booking cannot be moved to schedule later' });
  }

  if (req.user.role !== 'admin' && !['cancelled', 'schedule_later'].includes(status)) {
    return res.status(403).json({ message: 'only admin can set this status' });
  }

  if (req.user.role !== 'admin' && status === 'schedule_later' && String(existing.paymentStatus || '').trim().toLowerCase() !== 'paid') {
    return res.status(409).json({ message: 'Only paid bookings can be moved to Schedule Later.' });
  }

  const existingStatus = String(existing.status || '').trim().toLowerCase();
  const existingNotesLower = String(existing.notes || '').toLowerCase();
  if (status === 'schedule_later') {
    if (['completed', 'cancelled', 'schedule_later'].includes(existingStatus)) {
      return res.status(409).json({ message: 'This session is already completed, cancelled, or waiting to be scheduled.' });
    }
    if (!['booked', 'confirmed'].includes(existingStatus)) {
      return res.status(409).json({ message: 'Only booked sessions can be moved to Schedule Later.' });
    }
    if (String(existing.paymentStatus || '').trim().toLowerCase() !== 'paid') {
      return res.status(409).json({ message: 'Only paid bookings can be moved to Schedule Later.' });
    }
    const normalizedExistingTime = normalizeSlotStartTime(String(existing.bookingTime || '').trim()) || String(existing.bookingTime || '').trim();
    const slotStart = new Date(`${String(existing.bookingDate || '').trim()}T${normalizedExistingTime}:00`).getTime();
    if (!Number.isFinite(slotStart)) {
      return res.status(409).json({ message: 'Current booking slot is invalid.' });
    }
    if (req.user.role === 'admin') {
      const adminScheduleLaterWindowMs = 15 * 60 * 1000;
      if (Date.now() > slotStart + adminScheduleLaterWindowMs) {
        return res.status(409).json({ message: 'Admin can move a session to Schedule Later only until 15 minutes after slot start.' });
      }
    } else {
      const scheduleLaterCutoffMs = 12 * 60 * 60 * 1000;
      if (Date.now() > slotStart - scheduleLaterCutoffMs) {
        return res.status(409).json({ message: 'Schedule Later can be used only up to 12 hours before slot start.' });
      }
    }
    if (existingNotesLower.includes('moved to schedule later by user') || existingNotesLower.includes('moved to schedule later by admin')) {
      return res.status(409).json({ message: 'Schedule Later can be used only once for this session.' });
    }
  }

  if (status === 'confirmed' && existing.paymentStatus !== 'paid') {
    return res.status(400).json({ message: 'booking must be paid before confirming' });
  }

  if (status === 'cancelled' && existing.bookingGroupId) {
    db.prepare('UPDATE bookings SET status = ? WHERE booking_group_id = ?').run(status, existing.bookingGroupId);
  } else if (status === 'schedule_later') {
    const actorLabel = req.user.role === 'admin' ? 'admin' : 'user';
    const scheduleLaterNote = `Moved to Schedule Later by ${actorLabel} from ${existing.bookingDate} ${existing.bookingTime}`;
    const nextNotes = [String(existing.notes || '').trim(), scheduleLaterNote].filter(Boolean).join('\n');
    db.prepare('UPDATE bookings SET status = ?, notes = ? WHERE id = ?').run(status, nextNotes, bookingId);
  } else {
    db.prepare('UPDATE bookings SET status = ? WHERE id = ?').run(status, bookingId);
  }
  if (status === 'cancelled' || status === 'schedule_later') {
    const targetUser = getUserProfileById(Number(existing.userId));
    if (targetUser) {
      syncMembershipForUser({ userId: Number(existing.userId) });
      syncMembershipCoveredHydrogenBookings(Number(existing.userId), targetUser);
    }
  }
  res.status(204).send();
});

app.patch('/api/bookings/:id/mark-paid-cash', requireAuth, requireAdmin, (req, res) => {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId)) {
    return res.status(400).json({ message: 'invalid booking id' });
  }

  const booking = db
    .prepare(
      `SELECT id,
              user_id AS userId,
              booking_group_id AS bookingGroupId,
              service_name AS serviceName,
              booking_date AS bookingDate,
              booking_time AS bookingTime,
              status,
              payment_status AS paymentStatus,
              payment_reference AS paymentReference,
              is_topup_session AS isTopUpSession,
              created_at AS createdAt
       FROM bookings
       WHERE id = ?`
    )
    .get(bookingId);

  if (!booking) {
    return res.status(404).json({ message: 'booking not found' });
  }

  const bookingStatus = String(booking.status || '').trim().toLowerCase();
  if (bookingStatus === 'cancelled') {
    return res.status(409).json({ message: 'cannot accept cash for a cancelled booking' });
  }

  const targetGroupId = String(booking.bookingGroupId || '').trim();
  if (targetGroupId) {
    const groupBookings = db
      .prepare(
        `SELECT id,
                user_id AS userId,
                booking_group_id AS bookingGroupId,
                service_name AS serviceName,
                booking_date AS bookingDate,
                booking_time AS bookingTime,
                status,
                payment_status AS paymentStatus,
                payment_reference AS paymentReference,
                is_topup_session AS isTopUpSession,
                created_at AS createdAt
         FROM bookings
         WHERE booking_group_id = ?
           AND status <> 'cancelled'
         ORDER BY booking_date, booking_time, id`
      )
      .all(targetGroupId);
    const targetUser = getUserProfileById(Number(booking.userId));
    try {
      const summary = buildHydrogenGroupPaymentSummary(groupBookings, targetUser || {});
      setPaymentAmountForBookings(groupBookings, Math.round(Number(summary.totalAmountInr || 0) * 100));
    } catch {
      // Keep cash marking available even if historical pricing cannot be reconstructed.
    }
    db.prepare(
      `UPDATE bookings
       SET payment_status = 'paid',
           paid_at = datetime('now'),
           payment_reference = 'cash',
           payment_method = 'cash',
           status = CASE
             WHEN status IN ('cancelled','completed') THEN status
             ELSE 'confirmed'
           END
       WHERE booking_group_id = ?
         AND status <> 'cancelled'`
    ).run(targetGroupId);
  } else {
    const targetUser = getUserProfileById(Number(booking.userId));
    const service = getServiceByName(booking.serviceName);
    const amountPaise =
      String(booking.paymentReference || '').trim().toLowerCase() === 'membership'
        ? 0
        : Math.round(Number(getEffectiveServicePriceInr(service, targetUser || {}) || 0) * 100);
    db.prepare(
      `UPDATE bookings
       SET payment_status = 'paid',
           paid_at = datetime('now'),
           paid_amount_paise = ?,
           payment_reference = 'cash',
           payment_method = 'cash',
           status = CASE
             WHEN status IN ('cancelled','completed') THEN status
             ELSE 'confirmed'
           END
       WHERE id = ?`
    ).run(amountPaise, bookingId);
  }

  const token = createInvoiceAccessToken({
    scope: 'booking_invoice',
    bookingId: booking.id,
    userId: booking.userId,
  });

  const invoiceUrl = `${getRequestOrigin(req)}/invoice/booking?token=${encodeURIComponent(token)}`;
  return res.json({
    paid: true,
    invoiceUrl,
    invoiceDownloadUrl: `${invoiceUrl}&format=pdf&download=1`,
  });
});

function getAdminRescheduleEligibility(booking) {
  const status = String(booking?.status || '').trim().toLowerCase();
  if (status === 'completed' || status === 'cancelled') {
    return { eligible: false, message: 'completed or cancelled sessions cannot be rescheduled here' };
  }
  if (status === 'schedule_later') {
    return { eligible: true, mode: 'schedule_later' };
  }
  const notes = String(booking?.notes || '').toLowerCase();
  const wasAlreadyRescheduled =
    Number(booking?.rescheduleCount || 0) > 0 ||
    notes.includes('rescheduled by admin from') ||
    notes.includes('rescheduled by user from') ||
    notes.includes('scheduled later by user from');
  if (wasAlreadyRescheduled) {
    return { eligible: false, message: 'this session was already rescheduled once and cannot be rescheduled again' };
  }
  const slotStart = new Date(`${booking.bookingDate}T${normalizeSlotStartTime(booking.bookingTime) || booking.bookingTime}:00`).getTime();
  if (!Number.isFinite(slotStart)) {
    return { eligible: false, message: 'booking slot is invalid' };
  }
  const now = Date.now();
  if (slotStart > now) {
    return { eligible: true, mode: 'upcoming' };
  }
  const missedWindowMs = 15 * 60 * 1000;
  if (now <= slotStart + missedWindowMs) {
    return { eligible: true, mode: 'missed' };
  }
  return { eligible: false, message: 'missed bookings can be rescheduled only within 15 minutes after the slot starts' };
}

function loadBookingForAdminReschedule(bookingId) {
  return db
    .prepare(
      `SELECT b.id,
              b.user_id AS userId,
              b.service_name AS serviceName,
              b.booking_date AS bookingDate,
              b.booking_time AS bookingTime,
              b.status,
              b.payment_status AS paymentStatus,
              b.reschedule_count AS rescheduleCount,
              b.notes,
              u.name,
              u.email,
              u.mobile,
              u.membership_status AS membershipStatus,
              u.membership_expires_at AS membershipExpiresAt
       FROM bookings b
       JOIN users u ON u.id = b.user_id
       WHERE b.id = ?`
    )
    .get(bookingId);
}

function validateAdminRescheduleTarget(booking, body) {
  const owner = {
    id: booking.userId,
    name: booking.name,
    email: booking.email,
    mobile: booking.mobile,
    membershipStatus: booking.membershipStatus,
    membershipExpiresAt: booking.membershipExpiresAt,
  };
  const payload = validateBookingPayload(
    {
      serviceName: booking.serviceName,
      bookingDate: body?.bookingDate,
      bookingTime: body?.bookingTime,
      notes: booking.notes || '',
    },
    owner
  );
  if (payload.error) return { error: payload.error };

  const selectedService = getServiceByName(booking.serviceName);
  if (selectedService && String(selectedService.category || '').toUpperCase() === 'HYDROGEN SESSION') {
    const duplicateHydrogenTimeSlot = findHydrogenDuplicateTimeSlotConflict(
      booking.userId,
      [{ bookingDate: payload.data.bookingDate, bookingTime: payload.data.bookingTime }],
      [booking.id]
    );
    if (duplicateHydrogenTimeSlot) {
      return {
        error: `You already have a Hydrogen Session booked on ${duplicateHydrogenTimeSlot.bookingDate} at ${duplicateHydrogenTimeSlot.bookingTime}. Please choose a different time slot.`,
        statusCode: 409,
      };
    }
    const dailyLimitConflict = validateHydrogenDailySessionLimit(
      booking.userId,
      [{ bookingDate: payload.data.bookingDate, bookingTime: payload.data.bookingTime }],
      [booking.id]
    );
    if (dailyLimitConflict) {
      return { error: `Only ${dailyLimitConflict.maxAllowed} hydrogen sessions can be booked in one day.`, statusCode: 409 };
    }
  }

  const slotStatus = getSlotCapacityStatus(booking.serviceName, payload.data.bookingDate, payload.data.bookingTime, booking.id);
  if (slotStatus.reached) {
    const message = slotStatus.holdTotal > 0
      ? buildHoldSlotMessage()
      : `This slot is full. Maximum ${slotStatus.maxPerSlot} bookings are allowed.`;
    return { error: message, statusCode: 409 };
  }

  return { data: payload.data };
}

app.post('/api/admin/bookings/:id/reschedule-otp', requireAuth, requireAdmin, async (req, res) => {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId)) {
    return res.status(400).json({ message: 'invalid booking id' });
  }

  const booking = loadBookingForAdminReschedule(bookingId);

  if (!booking) {
    return res.status(404).json({ message: 'booking not found' });
  }

  const eligibility = getAdminRescheduleEligibility(booking);
  if (!eligibility.eligible) {
    return res.status(409).json({ message: eligibility.message });
  }

  if (!isValidEmail(booking.email)) {
    return res.status(409).json({ message: 'customer email is required for reschedule OTP verification' });
  }

  const target = validateAdminRescheduleTarget(booking, req.body || {});
  if (target.error) {
    return res.status(target.statusCode || 400).json({ message: target.error });
  }

  const otp = generateOtp();
  db.prepare(
    `INSERT INTO pending_booking_reschedules (booking_id, otp_hash, booking_date, booking_time, expires_at, attempts_left, created_at)
     VALUES (?, ?, ?, ?, ?, 5, datetime('now'))
     ON CONFLICT(booking_id) DO UPDATE SET
       otp_hash = excluded.otp_hash,
       booking_date = excluded.booking_date,
       booking_time = excluded.booking_time,
       expires_at = excluded.expires_at,
       attempts_left = 5,
       created_at = datetime('now')`
  ).run(
    booking.id,
    hashOtp(otp),
    target.data.bookingDate,
    target.data.bookingTime,
    new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000).toISOString()
  );

  const mailResult = await sendOtpEmail(booking.email, otp, 'booking_reschedule');
  if (!mailResult.ok) {
    return res.status(mailResult.statusCode || 500).json({ message: mailResult.message || 'Unable to send reschedule OTP.' });
  }

  return res.json({
    otpRequired: true,
    message: mailResult.message || `Reschedule OTP sent to ${booking.email}. It expires in ${OTP_TTL_MINUTES} minutes.`,
  });
});

app.patch('/api/admin/bookings/:id/reschedule-missed', requireAuth, requireAdmin, (req, res) => {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId)) {
    return res.status(400).json({ message: 'invalid booking id' });
  }

  const booking = loadBookingForAdminReschedule(bookingId);
  if (!booking) {
    return res.status(404).json({ message: 'booking not found' });
  }

  const eligibility = getAdminRescheduleEligibility(booking);
  if (!eligibility.eligible) {
    return res.status(409).json({ message: eligibility.message });
  }

  const pending = db
    .prepare(
      `SELECT booking_id AS bookingId,
              otp_hash AS otpHash,
              booking_date AS bookingDate,
              booking_time AS bookingTime,
              expires_at AS expiresAt,
              attempts_left AS attemptsLeft
       FROM pending_booking_reschedules
       WHERE booking_id = ?`
    )
    .get(booking.id);
  if (!pending) {
    return res.status(400).json({ message: 'request a reschedule OTP before confirming' });
  }
  if (new Date(pending.expiresAt).getTime() < Date.now()) {
    db.prepare('DELETE FROM pending_booking_reschedules WHERE booking_id = ?').run(booking.id);
    return res.status(400).json({ message: 'OTP expired. Request a new reschedule OTP.' });
  }
  const otp = String(req.body?.otp || '').trim();
  if (!otp) {
    return res.status(400).json({ message: 'otp is required' });
  }
  if (hashOtp(otp) !== pending.otpHash) {
    const attemptsLeft = Math.max(0, Number(pending.attemptsLeft || 0) - 1);
    if (attemptsLeft <= 0) {
      db.prepare('DELETE FROM pending_booking_reschedules WHERE booking_id = ?').run(booking.id);
      return res.status(400).json({ message: 'Too many invalid OTP attempts. Request a new reschedule OTP.' });
    }
    db.prepare('UPDATE pending_booking_reschedules SET attempts_left = ? WHERE booking_id = ?').run(attemptsLeft, booking.id);
    return res.status(400).json({ message: `Invalid OTP. ${attemptsLeft} attempts left.` });
  }

  const requestedDate = String(req.body?.bookingDate || '').trim();
  const requestedTime = normalizeSlotStartTime(String(req.body?.bookingTime || '').trim());
  if (requestedDate !== pending.bookingDate || requestedTime !== pending.bookingTime) {
    return res.status(400).json({ message: 'selected slot changed after OTP was sent. Request a new OTP.' });
  }

  const target = validateAdminRescheduleTarget(booking, {
    bookingDate: pending.bookingDate,
    bookingTime: pending.bookingTime,
  });
  if (target.error) {
    return res.status(target.statusCode || 400).json({ message: target.error });
  }

  const rescheduleNote = `Rescheduled by admin from ${booking.bookingDate} ${booking.bookingTime} to ${target.data.bookingDate} ${target.data.bookingTime}`;
  const nextNotes = [String(booking.notes || '').trim(), rescheduleNote].filter(Boolean).join('\n');

  db.prepare(
    `UPDATE bookings
     SET booking_date = ?,
         booking_time = ?,
         status = 'confirmed',
         notes = ?
     WHERE id = ?`
  ).run(target.data.bookingDate, target.data.bookingTime, nextNotes, booking.id);
  db.prepare('DELETE FROM pending_booking_reschedules WHERE booking_id = ?').run(booking.id);

  const updated = db
    .prepare(
      `SELECT id,
              user_id AS userId,
              service_name AS serviceName,
              booking_date AS bookingDate,
              booking_time AS bookingTime,
              status,
              payment_status AS paymentStatus,
              notes
       FROM bookings
       WHERE id = ?`
    )
    .get(booking.id);

  return res.json({ booking: updated });
});

app.post('/api/bookings/:id/pay', requireAuth, (req, res) => {
  return res.status(410).json({ message: 'Use /api/payments/create-order and /api/payments/verify for Razorpay.' });
});

app.delete('/api/bookings/:id', requireAuth, (req, res) => {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId)) {
    return res.status(400).json({ message: 'invalid booking id' });
  }

  const existing = db
    .prepare('SELECT id, user_id AS userId, booking_group_id AS bookingGroupId FROM bookings WHERE id = ?')
    .get(bookingId);

  if (!existing) {
    return res.status(404).json({ message: 'booking not found' });
  }

  if (!canAccessBooking(req.user, existing.userId)) {
    return res.status(403).json({ message: 'forbidden' });
  }

  if (existing.bookingGroupId) {
    db.prepare('DELETE FROM bookings WHERE booking_group_id = ?').run(existing.bookingGroupId);
  } else {
    db.prepare('DELETE FROM bookings WHERE id = ?').run(bookingId);
  }
  res.status(204).send();
});

app.get(/^\/booking(?:\/.*)?$/, (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.use(express.static(WEBSITE_ROOT));

// ─── Support & Legal Page Routes ──────────────────────────────────────────
app.get(['/shipping', '/shipping/', '/shipping-policy', '/shipping-policy/'], (_req, res) => {
  res.sendFile(path.join(WEBSITE_ROOT, 'shipping', 'index.html'));
});

app.get(['/refund', '/refund/', '/refund-policy', '/refund-policy/', '/returns', '/returns/', '/return-policy', '/return-policy/', '/replacement-policy', '/replacement-policy/', '/warranty', '/warranty/', '/warranty-policy', '/warranty-policy/'], (_req, res) => {
  res.sendFile(path.join(WEBSITE_ROOT, 'refund', 'index.html'));
});


app.get(['/faq', '/faq/'], (_req, res) => {
  res.sendFile(path.join(WEBSITE_ROOT, 'faq', 'index.html'));
});

app.get(['/privacy', '/privacy/', '/privacy-policy', '/privacy-policy/'], (_req, res) => {
  res.sendFile(path.join(WEBSITE_ROOT, 'privacy', 'index.html'));
});

app.get(['/data-deletion', '/data-deletion/', '/data-deletion-request', '/data-deletion-request/'], (_req, res) => {
  res.sendFile(path.join(WEBSITE_ROOT, 'data-deletion', 'index.html'));
});

app.get(['/terms', '/terms/', '/terms-of-service', '/terms-of-service/'], (_req, res) => {
  res.sendFile(path.join(WEBSITE_ROOT, 'terms', 'index.html'));
});

app.get(['/contact', '/contact/', '/contact-us', '/contact-us/'], (_req, res) => {
  res.sendFile(path.join(WEBSITE_ROOT, 'pages', 'contact.html'));
});

app.get(/.*/, (_req, res) => {
  res.sendFile(path.join(WEBSITE_ROOT, 'index.html'));
});

// ─── Contact Form Endpoint ───────────────────────────────────────────────────
app.post('/api/contact', async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const phone = String(req.body?.phone || '').trim();
  const message = String(req.body?.message || '').trim();

  if (!name || !email || !message) {
    return res.status(400).json({ message: 'Name, email, and message are required.' });
  }

  if (!/^[a-zA-Z\s]{2,50}$/.test(name)) {
    return res.status(400).json({ message: 'Name can only contain letters and spaces (2-50 characters).' });
  }

  if (phone && !/^\d{10}$/.test(phone)) {
    return res.status(400).json({ message: 'Phone number must be a valid 10-digit number.' });
  }

  const CONTACT_TO_EMAIL = 'hello@h2houseofhealth.com';
  const CONTACT_FROM_EMAIL = MAIL_FROM || 'noreply@h2houseofhealth.com';

  const subject = `New Contact Form Submission from ${name}`;
  const text = [
    `Name: ${name}`,
    `Email: ${email}`,
    `Phone: ${phone || 'Not provided'}`,
    ``,
    `Message:`,
    message,
  ].join('\n');
  const html = `
    <h2>New Contact Form Submission</h2>
    <table style="border-collapse:collapse;font-family:sans-serif;font-size:14px;">
      <tr><td style="padding:8px 12px;font-weight:bold;">Name</td><td style="padding:8px 12px;">${escapeHtml(name)}</td></tr>
      <tr><td style="padding:8px 12px;font-weight:bold;">Email</td><td style="padding:8px 12px;"><a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a></td></tr>
      <tr><td style="padding:8px 12px;font-weight:bold;">Phone</td><td style="padding:8px 12px;">${escapeHtml(phone || 'Not provided')}</td></tr>
    </table>
    <h3 style="margin-top:20px;">Message</h3>
    <p style="white-space:pre-wrap;font-family:sans-serif;font-size:14px;">${escapeHtml(message)}</p>
  `;

  // Try Mailgun first, then SES API, then SMTP
  try {
    if (mg) {
      await sendConfiguredEmail({ to: CONTACT_TO_EMAIL, from: CONTACT_FROM_EMAIL, subject, text, html });
    } else if (hasSesApiCredentials()) {
      const sesResult = await sesApiRequest('POST', '/v2/email/outbound-emails', {
        FromEmailAddress: CONTACT_FROM_EMAIL,
        Destination: { ToAddresses: [CONTACT_TO_EMAIL] },
        ReplyToAddresses: [email],
        Content: {
          Simple: {
            Subject: { Data: subject },
            Body: {
              Text: { Data: text },
              Html: { Data: html },
            },
          },
        },
      });
      if (!sesResult.ok) {
        throw new Error(sesResult.message || 'SES send failed');
      }
    } else {
      const smtpTransporter = getTransporter();
      if (!smtpTransporter) {
        return res.status(503).json({ message: 'Email service is not configured.' });
      }
      await smtpTransporter.sendMail({ from: CONTACT_FROM_EMAIL, to: CONTACT_TO_EMAIL, replyTo: email, subject, text, html });
    }
    return res.json({ ok: true, message: 'Your message has been sent successfully.' });
  } catch (error) {
    console.error('Contact form email error:', error?.message || error);
    return res.status(500).json({ message: 'Failed to send your message. Please try again later.' });
  }
});

// Global Express error handler to prevent process crashes and 502 Bad Gateway
app.use((err, req, res, _next) => {
  console.error(`Unhandled Express route error [${req.method} ${req.originalUrl || req.url}]:`, err?.stack || err);
  if (res.headersSent) {
    return;
  }
  const status = Number(err?.status || err?.statusCode || 500);
  return res.status(status >= 400 && status < 600 ? status : 500).json({
    error: 'Internal Server Error',
    message: IS_PRODUCTION ? 'An unexpected error occurred. Please try again.' : (err?.message || 'Internal Server Error')
  });
});

const HOST = normalizeEnvValue(process.env.HOST || (IS_PRODUCTION ? '0.0.0.0' : '127.0.0.1'));
const BASE_PORT = Number(PORT) || 3000;
const MAX_PORT_TRIES = 10;

function logMailerConfiguration() {
  if (SENDGRID_API_KEY && SENDGRID_OTP_FROM_EMAIL && SENDGRID_BOOKING_FROM_EMAIL) {
    console.log(`SendGrid OTP mailer configured with sender ${SENDGRID_OTP_FROM_EMAIL}`);
    console.log(`SendGrid booking mailer configured with sender ${SENDGRID_BOOKING_FROM_EMAIL}`);
  } else {
    console.warn(
      'SendGrid mailers are not fully configured. Check SENDGRID_API_KEY, SENDGRID_OTP_FROM_EMAIL, and SENDGRID_BOOKING_FROM_EMAIL.'
    );
  }
}

function startServer(port, triesLeft = MAX_PORT_TRIES) {
  const server = app.listen(port, HOST, () => {
    const hostLabel = HOST === '0.0.0.0' ? 'localhost' : HOST;
    console.log(`Server listening on http://${hostLabel}:${port}`);
    if (hostLabel !== '127.0.0.1') {
      console.log(`Server listening on http://127.0.0.1:${port}`);
    }
    if (port !== BASE_PORT) {
      console.log(`Port ${BASE_PORT} was busy. Using fallback port ${port}.`);
    }
    logMailerConfiguration();
  });

  server.on('error', (error) => {
    const code = String(error?.code || '');
    if (code === 'EADDRINUSE' && triesLeft > 0) {
      const nextPort = port + 1;
      console.warn(`Port ${port} is in use. Retrying on ${nextPort}...`);
      return startServer(nextPort, triesLeft - 1);
    }
    console.error('Server failed to start:', error?.message || error);
  });

  server.on('close', () => {
    console.error('Server closed.');
  });

  return server;
}

startServer(BASE_PORT);

function canAccessBooking(user, ownerId) {
  return user.role === 'admin' || user.id === Number(ownerId);
}

function getUserById(userId) {
  if (!Number.isInteger(Number(userId))) return null;
  return db
    .prepare(
      `SELECT id, role, name, email, mobile,
              membership_status AS membershipStatus,
              membership_expires_at AS membershipExpiresAt,
              membership_people_count AS membershipPeopleCount
       FROM users
       WHERE id = ?`
    )
    .get(Number(userId));
}

function getUserByEmail(email) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail) return null;
  return db
    .prepare(
      `SELECT id, role, name, email, mobile,
              membership_status AS membershipStatus,
              membership_expires_at AS membershipExpiresAt,
              membership_people_count AS membershipPeopleCount
       FROM users
       WHERE email = ?`
    )
    .get(normalizedEmail);
}
function transferGuestBookingsToUserByEmail(email, userId) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const numericUserId = Number(userId);
  if (!normalizedEmail || !Number.isInteger(numericUserId) || numericUserId <= 0) {
    return 0;
  }

  const guestUserId = ensureGuestBookingOwnerUser();
  if (!Number.isInteger(guestUserId) || guestUserId <= 0 || guestUserId === numericUserId) {
    return 0;
  }

  const result = db
    .prepare(
      `UPDATE bookings
       SET user_id = ?
       WHERE user_id = ?
         AND LOWER(COALESCE(guest_email, '')) = ?`
    )
    .run(numericUserId, guestUserId, normalizedEmail);

  return Number(result?.changes || 0);
}
function normalizeDiscountPhoneKey(phone) {
  const digits = String(phone || '').replace(/\D+/g, '');
  if (digits.length < 7) return '';
  return digits.length > 10 ? digits.slice(-10) : digits;
}

function getDiscountPercentForPhone(phone) {
  const phoneKey = normalizeDiscountPhoneKey(phone);
  if (!phoneKey) return 0;
  const row = db
    .prepare(
      `SELECT discount_percent AS discountPercent
       FROM admin_discount_phones
       WHERE phone_key = ?
         AND redeemed_at IS NULL`
    )
    .get(phoneKey);
  const percent = Number(row?.discountPercent || 0);
  if (!Number.isFinite(percent) || percent <= 0) return 0;
  return Math.min(100, percent);
}

function consumeAdminDiscountForBooking(userId, bookingId) {
  const user = getUserById(userId);
  const phoneKey = normalizeDiscountPhoneKey(user?.mobile || '');
  if (!phoneKey || !Number.isInteger(Number(bookingId))) return;

  db.prepare(
    `UPDATE admin_discount_phones
     SET redeemed_at = datetime('now'),
         redeemed_booking_id = ?
     WHERE phone_key = ?
       AND redeemed_at IS NULL`
  ).run(Number(bookingId), phoneKey);
}

function applyPhoneDiscount(amountInr, phone) {
  const baseAmount = Number(amountInr || 0);
  if (!Number.isFinite(baseAmount) || baseAmount <= 0) return 0;
  const discountPercent = getDiscountPercentForPhone(phone);
  if (discountPercent <= 0) return baseAmount;
  return Math.max(0, Math.round(baseAmount * (1 - discountPercent / 100)));
}

function normalizeCouponCode(code) {
  return String(code || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/[^A-Z0-9_-]/g, '');
}

function generateCouponCode(prefix = 'H2') {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  const suffix = Array.from(bytes)
    .map((value) => alphabet[value % alphabet.length])
    .join('');
  return prefix ? `${prefix}-${suffix}` : suffix;
}

function parseCouponUsedBy(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(String(value));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry) => String(entry || '').trim().toLowerCase())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function mapCouponRow(row) {
  const rawType = String(row?.couponType || row?.coupon_type || '').trim().toLowerCase();
  const couponType = rawType === 'private' ? 'private' : (rawType === 'friends_family' ? 'friends_family' : (rawType === 'influencer' ? 'influencer' : 'public'));
  const trackingSlug = row?.trackingSlug || row?.tracking_slug || null;
  const assignedUserEmail = String(row?.assignedUserEmail || row?.recipientEmail || '').trim().toLowerCase();
  const validTill = row?.validTill || row?.expiresAt || null;
  const isActiveFlag = row?.isActive == null ? Number(row?.active || 0) === 1 : Number(row?.isActive || 0) === 1;
  const usedBy = parseCouponUsedBy(row?.usedBy);
  const scopeRulesJson = row?.scope_rules_json || row?.scopeRulesJson || null;
  const scopeRules = parseCouponScopeRules(scopeRulesJson);
  return {
    id: Number(row.id),
    code: row.code || '',
    description: row.description || '',
    discountType: row.discountType || 'flat',
    discountValue: Number(row.discountValue || 0),
    commissionType: row.commissionType || 'flat',
    commissionRate: Number(row.commissionRate || 0),
    commissionPerOrderPaise: Math.max(0, Number(row.commissionPerOrderPaise || 0)),
    commissionByProduct: parseCommissionByProduct(row.commissionByProductJson),
    scopeRulesJson,
    scopeRules,
    appliesTo: row.appliesTo || 'all',
    maxRedemptions: row.maxRedemptions == null ? null : Number(row.maxRedemptions),
    perUserLimit: Number(row.perUserLimit || 1),
    expiresAt: row.expiresAt || null,
    active: isActiveFlag,
    recipientEmail: row.recipientEmail || assignedUserEmail || '',
    recipientName: row.recipientName || '',
    festivalName: row.festivalName || '',
    emailedAt: row.emailedAt || null,
    emailStatus: row.emailStatus || '',
    emailError: row.emailError || '',
    createdAt: row.createdAt || null,
    portal: row.portal || 'booking',
    influencerId: row.influencerId == null ? null : Number(row.influencerId),
    influencerName: row.influencerName || '',
    influencerHandle: row.influencerHandle || '',
    influencerEmail: row.influencerEmail || '',
    influencer: row.influencerId
      ? {
          id: Number(row.influencerId),
          name: row.influencerName || '',
          handle: row.influencerHandle || '',
          email: row.influencerEmail || '',
        }
      : null,
    couponType,
    trackingSlug,
    showAtCheckout: row?.showAtCheckout == null ? true : Number(row.showAtCheckout) === 1,
    assignedUserEmail,
    usedBy,
    isActive: isActiveFlag,
    validFrom: row.validFrom || null,
    validTill,
  };
}

function parseCommissionByProduct(value) {
  if (!value) return {};
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).map(([id, amount]) => [id, Math.max(0, Math.round(Number(amount) || 0))]));
  } catch { return {}; }
}

function normalizeCommissionByProduct(value, fallback = {}) {
  return JSON.stringify(parseCommissionByProduct(value == null ? fallback : value));
}

function getCouponByCode(code) {
  const normalizedCode = normalizeCouponCode(code);
  if (!normalizedCode) return null;
  const row = db
    .prepare(
      `SELECT c.id,
              c.code,
              c.description,
              c.discount_type AS discountType,
              c.discount_value AS discountValue,
              c.commission_type AS commissionType,
              c.commission_rate AS commissionRate,
              c.commission_per_order_paise AS commissionPerOrderPaise,
              c.commission_by_product_json AS commissionByProductJson,
              c.scope_rules_json AS scopeRulesJson,
              c.applies_to AS appliesTo,
              c.max_redemptions AS maxRedemptions,
              c.per_user_limit AS perUserLimit,
              c.expires_at AS expiresAt,
              c.active,
              c.coupon_type AS couponType,
              c.assigned_user_email AS assignedUserEmail,
              c.used_by AS usedBy,
              c.is_active AS isActive,
              c.valid_from AS validFrom,
              c.valid_till AS validTill,
              c.recipient_email AS recipientEmail,
              c.recipient_name AS recipientName,
              c.festival_name AS festivalName,
              c.emailed_at AS emailedAt,
              c.email_status AS emailStatus,
              c.email_error AS emailError,
              c.portal,
              c.influencer_id AS influencerId,
              c.tracking_slug AS trackingSlug,
              COALESCE(c.show_at_checkout, 1) AS showAtCheckout,
              i.name AS influencerName,
              i.handle AS influencerHandle,
              i.email AS influencerEmail,
              c.created_at AS createdAt
       FROM coupons c
       LEFT JOIN merch_influencers i ON i.id = c.influencer_id
       WHERE c.code = ?`
    )
    .get(normalizedCode);
  if (!row) return null;
  return mapCouponRow(row);
}

function getCouponById(couponId) {
  const id = Number(couponId);
  if (!Number.isInteger(id)) return null;
  const row = db
    .prepare(
      `SELECT c.id,
              c.code,
              c.description,
              c.discount_type AS discountType,
              c.discount_value AS discountValue,
              c.commission_type AS commissionType,
              c.commission_rate AS commissionRate,
              c.commission_per_order_paise AS commissionPerOrderPaise,
              c.commission_by_product_json AS commissionByProductJson,
              c.scope_rules_json AS scopeRulesJson,
              c.applies_to AS appliesTo,
              c.max_redemptions AS maxRedemptions,
              c.per_user_limit AS perUserLimit,
              c.expires_at AS expiresAt,
              c.active,
              c.coupon_type AS couponType,
              c.assigned_user_email AS assignedUserEmail,
              c.used_by AS usedBy,
              c.is_active AS isActive,
              c.valid_from AS validFrom,
              c.valid_till AS validTill,
              c.recipient_email AS recipientEmail,
              c.recipient_name AS recipientName,
              c.festival_name AS festivalName,
              c.emailed_at AS emailedAt,
              c.email_status AS emailStatus,
              c.email_error AS emailError,
              c.portal,
              c.influencer_id AS influencerId,
              c.tracking_slug AS trackingSlug,
              COALESCE(c.show_at_checkout, 1) AS showAtCheckout,
              i.name AS influencerName,
              i.handle AS influencerHandle,
              i.email AS influencerEmail,
              c.created_at AS createdAt
       FROM coupons c
       LEFT JOIN merch_influencers i ON i.id = c.influencer_id
       WHERE c.id = ?`
    )
    .get(id);
  if (!row) return null;
  const stats = getCouponRedemptionStats(row.id, -1);
  const merchDiscountStats = row.portal === 'merch'
    ? db.prepare(`
        SELECT COUNT(*) AS orderRedemptions,
               COALESCE(SUM(discount_amount), 0) AS totalDiscountAmount
        FROM merch_orders
        WHERE coupon_id = ?
          AND discount_amount > 0
          AND (
            payment_status IN ('paid', 'cod_pending', 'refunded')
            OR status IN ('processing', 'shipped', 'delivered', 'cancelled', 'returned')
          )
      `).get(row.id)
    : null;
  const coupon = mapCouponRow(row);
  const effectiveTotalRedemptions = row.portal === 'merch'
    ? Math.max(Number(stats.total || 0), Number(merchDiscountStats?.orderRedemptions || 0))
    : Number(stats.total || 0);
  return {
    ...coupon,
    totalRedemptions: effectiveTotalRedemptions,
    orderRedemptions: Number(merchDiscountStats?.orderRedemptions || 0),
    totalDiscountAmount: Number(merchDiscountStats?.totalDiscountAmount || 0),
  };
}

function generateUniqueTrackingSlug(baseSlugOrCode, existingCouponId = null) {
  let base = String(baseSlugOrCode || 'family')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'family';
  let candidate = base;
  let counter = 1;
  const hasCampaigns = hasTable('merch_campaigns');
  while (true) {
    let inCampaigns = false;
    if (hasCampaigns) {
      try {
        inCampaigns = Boolean(db.prepare('SELECT id FROM merch_campaigns WHERE LOWER(slug) = LOWER(?) LIMIT 1').get(candidate));
      } catch {}
    }
    let inCoupons = false;
    try {
      inCoupons = existingCouponId
        ? Boolean(db.prepare('SELECT id FROM coupons WHERE LOWER(tracking_slug) = LOWER(?) AND id != ? LIMIT 1').get(candidate, Number(existingCouponId)))
        : Boolean(db.prepare('SELECT id FROM coupons WHERE LOWER(tracking_slug) = LOWER(?) LIMIT 1').get(candidate));
    } catch {}

    if (!inCampaigns && !inCoupons) {
      return candidate;
    }
    counter += 1;
    candidate = `${base}-${counter}`;
  }
}

function generateUniqueCouponCode(prefix = 'H2') {
  const normalizedPrefix = String(prefix || 'H2')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 10) || 'H2';
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const candidate = generateCouponCode(normalizedPrefix);
    if (!getCouponByCode(candidate)) return candidate;
  }
  return generateCouponCode(`${normalizedPrefix}${Date.now().toString(36).toUpperCase()}`);
}

function getCouponRedemptionStats(couponId, userId) {
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN user_id = ? THEN 1 ELSE 0 END) AS userTotal
       FROM coupon_redemptions
       WHERE coupon_id = ?`
    )
    .get(Number(userId), Number(couponId));
  return {
    total: Number(totals?.total || 0),
    userTotal: Number(totals?.userTotal || 0),
  };
}

function calculateCouponDiscountPaise(coupon, subtotalAmountPaise) {
  const subtotal = Math.max(0, Math.round(Number(subtotalAmountPaise || 0)));
  if (!coupon || subtotal <= 0) return 0;

  const discountType = String(coupon.discountType || 'flat').toLowerCase();
  let discountPaise = 0;
  if (discountType === 'percentage' || discountType === '%') {
    discountPaise = Math.round(subtotal * (Number(coupon.discountValue || 0) / 100));
  } else {
    discountPaise = Math.round(Number(coupon.discountValue || 0) * 100);
  }

  if (!Number.isFinite(discountPaise) || discountPaise <= 0) return 0;
  return Math.min(discountPaise, Math.max(0, subtotal - 100));
}

function validateCouponForUser({ code, userId, appliesTo, productIds = [], productLineTotals = {}, variantIds = [], variantLineTotals = {}, productSubtotalAmountPaise, subtotalAmountPaise, singleBookingAmountPaise, portal, userEmail: rawUserEmail, customerEmail: rawCustomerEmail, allowPrivateTrackingBypass = false }) {
  const normalizedCode = normalizeCouponCode(code);
  if (!normalizedCode) {
    return {
      coupon: null,
      couponCode: '',
      discountAmountPaise: 0,
      finalAmountPaise: Math.max(0, Math.round(Number(subtotalAmountPaise || 0))),
      originalAmountPaise: Math.max(0, Math.round(Number(subtotalAmountPaise || 0))),
    };
  }

  const coupon = getCouponByCode(normalizedCode);
  if (!coupon) {
    return { error: 'Invalid coupon code.' };
  }
  const expectedPortal = String(portal || '').trim().toLowerCase();
  if (expectedPortal && String(coupon.portal || 'booking').trim().toLowerCase() !== expectedPortal) {
    return { error: 'Invalid coupon code.' };
  }
  if (!coupon.active || !coupon.isActive) {
    return { error: 'This coupon is no longer active. Please remove it and try checkout again.' };
  }
  if (coupon.validFrom && new Date(coupon.validFrom).getTime() > Date.now()) {
    return { error: 'This coupon is not active yet.' };
  }
  if (coupon.validTill && new Date(coupon.validTill).getTime() <= Date.now()) {
    return { error: 'This coupon has expired.' };
  }
  const couponAppliesTo = String(coupon.appliesTo || 'all').trim().toLowerCase();
  const productRestriction = couponAppliesTo.match(/^product:([\d,]+)$/);
  const categoryRestriction = couponAppliesTo.match(/^category:([a-z0-9_\-,]+)$/);
  const variantRestriction = couponAppliesTo.match(/^variant:([\d,]+)$/);
  const restrictedProductIds = productRestriction
    ? [...new Set(productRestriction[1].split(',').map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))]
    : [];
  const restrictedVariantIds = variantRestriction
    ? [...new Set(variantRestriction[1].split(',').map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))]
    : [];

  if (categoryRestriction) {
    const rawCategories = categoryRestriction[1].split(',').map((c) => c.trim().toLowerCase()).filter(Boolean);
    const targetCategories = new Set();
    for (const c of rawCategories) {
      targetCategories.add(c);
      if (c === 'bottle' || c.includes('bottle')) targetCategories.add('bottles');
      if (c === 'spray' || c.includes('spray') || c.includes('mist')) targetCategories.add('sprays');
      if (c === 'hoodie' || c.includes('hoodie')) targetCategories.add('hoodies');
      if (c === 'tshirt' || c.includes('t-shirt') || c.includes('tshirt')) targetCategories.add('t-shirt');
    }
    const categoriesList = Array.from(targetCategories);
    if (categoriesList.length > 0) {
      try {
        const placeholders = categoriesList.map(() => '?').join(',');
        const catRows = db.prepare(`SELECT id FROM merch_products WHERE LOWER(category) IN (${placeholders})`).all(...categoriesList);
        catRows.forEach((r) => restrictedProductIds.push(Number(r.id)));
      } catch (err) {
        console.warn('[Merch] Failed to resolve category products:', err?.message || err);
      }
    }
  }

  const hasRestriction = Boolean(productRestriction || categoryRestriction || variantRestriction);
  const productIdSet = new Set((Array.isArray(productIds) ? productIds : [productIds]).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0));
  const variantIdSet = new Set((Array.isArray(variantIds) ? variantIds : [variantIds]).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0));
  const appliesToProduct = Boolean(productRestriction || categoryRestriction) && restrictedProductIds.some((id) => productIdSet.has(id));
  const appliesToVariant = Boolean(variantRestriction) && restrictedVariantIds.some((id) => variantIdSet.has(id));
  const hasScopeRules = coupon.portal === 'merch' && Array.isArray(coupon.scopeRules) && coupon.scopeRules.length > 0;
  if (!hasScopeRules && !['all', appliesTo].includes(couponAppliesTo) && !appliesToProduct && !appliesToVariant) {
    return { error: 'This coupon is not valid for this payment.' };
  }
  const restrictedVariantSubtotalPaise = variantRestriction
    ? Math.max(0, Math.round(restrictedVariantIds.reduce((sum, id) => sum + Number(variantLineTotals?.[id] || 0), 0) || 0))
    : 0;
  if (appliesToVariant && restrictedVariantSubtotalPaise <= 0) {
    return { error: 'This coupon is only valid when the selected product variant is in the cart.' };
  }
  const hasProductLineTotals = Boolean(productLineTotals && Object.keys(productLineTotals).length > 0);
  const restrictedProductSubtotalPaise = Boolean(productRestriction || categoryRestriction)
    ? Math.max(0, Math.round(hasProductLineTotals
        ? restrictedProductIds.reduce((sum, id) => sum + Number(productLineTotals[id] || 0), 0)
        : (productSubtotalAmountPaise || 0)))
    : 0;
  if (appliesToProduct && restrictedProductSubtotalPaise <= 0) {
    return { error: categoryRestriction ? 'This coupon is only valid when an item from the selected category is in the cart.' : 'This coupon is only valid when the selected product is in the cart.' };
  }

  const user = getUserById(userId);
  const userEmail = String(rawUserEmail || rawCustomerEmail || user?.email || '').trim().toLowerCase();
  const assignedEmail = String(coupon.assignedUserEmail || coupon.recipientEmail || '').trim().toLowerCase();
  const canBypassPrivateEmail = Boolean(
    allowPrivateTrackingBypass &&
    coupon.couponType === 'private' &&
    coupon.portal === 'merch' &&
    coupon.trackingSlug
  );
  const isPrivateEmailRestricted = coupon.couponType === 'private' || (assignedEmail && coupon.couponType !== 'friends_family');
  if (isPrivateEmailRestricted && !canBypassPrivateEmail) {
    if (!userEmail || userEmail !== assignedEmail) {
      return { error: 'This coupon is assigned to another user.' };
    }
  }

  const stats = getCouponRedemptionStats(coupon.id, userId);
  if (
    Number.isFinite(coupon.maxRedemptions) &&
    coupon.maxRedemptions > 0 &&
    stats.total >= coupon.maxRedemptions
  ) {
    return { error: 'This coupon has reached its maximum usage limit.' };
  }
  const isTrackedShareablePublic = Boolean(
    coupon.portal === 'merch' &&
    ['public', 'seasonal', 'festival', 'first_purchase'].includes(coupon.couponType) &&
    coupon.trackingSlug
  );
  const effectivePerUserLimit = isTrackedShareablePublic
    ? (Number.isFinite(coupon.maxRedemptions) && coupon.maxRedemptions > 0 ? coupon.maxRedemptions : 0)
    : (!canBypassPrivateEmail && coupon.couponType === 'private' && Number.isFinite(coupon.maxRedemptions) && coupon.maxRedemptions > 0
      ? Math.max(Number(coupon.perUserLimit || 1), coupon.maxRedemptions)
      : (canBypassPrivateEmail ? 1 : Number(coupon.perUserLimit || 1)));
  if (effectivePerUserLimit > 0 && stats.userTotal >= effectivePerUserLimit) {
    return { error: 'You have already used this coupon.' };
  }
  if (effectivePerUserLimit === 1 && userEmail && Array.isArray(coupon.usedBy) && coupon.usedBy.includes(userEmail)) {
    return { error: 'You have already used this coupon.' };
  }

  const isAssignedSingleBookingServiceCoupon =
    appliesTo === 'services' &&
    (coupon.couponType === 'private' || assignedEmail) &&
    Number(coupon.maxRedemptions || 0) === 1 &&
    Number(singleBookingAmountPaise || 0) > 0;
  const subtotalPaise = Math.max(0, Math.round(Number(subtotalAmountPaise || 0)));
  if (hasScopeRules) {
    return {
      coupon,
      couponCode: normalizedCode,
      originalAmountPaise: subtotalPaise,
      discountAmountPaise: 0,
      finalAmountPaise: subtotalPaise,
    };
  }
  const discountBasePaise = Math.max(
    0,
    Math.round(Number(isAssignedSingleBookingServiceCoupon
      ? singleBookingAmountPaise
      : appliesToVariant
        ? restrictedVariantSubtotalPaise
        : appliesToProduct
          ? restrictedProductSubtotalPaise
          : subtotalPaise || 0))
  );
  const discountAmountPaise = calculateCouponDiscountPaise(coupon, discountBasePaise);
  if (discountAmountPaise <= 0) {
    return { error: 'This coupon does not apply to the current payable amount.' };
  }

  return {
    coupon,
    couponCode: normalizedCode,
    originalAmountPaise: subtotalPaise,
    discountAmountPaise,
    finalAmountPaise: Math.max(100, subtotalPaise - discountAmountPaise),
  };
}

function serializeCouponPreview(result) {
  const finalAmountPaise = Math.max(0, Math.round(Number(result?.finalAmountPaise || 0)));
  const gstAmountPaise = Math.max(0, finalAmountPaise - Math.round(finalAmountPaise / (1 + GST_RATE_PERCENT / 100)));
  return {
    code: result?.coupon?.code || result?.couponCode || '',
    description: result?.coupon?.description || '',
    discountType: result?.coupon?.discountType || '',
    appliesTo: result?.coupon?.appliesTo || '',
    originalAmountInr: Math.round(Number(result?.originalAmountPaise || 0) / 100),
    discountAmountInr: Math.round(Number(result?.discountAmountPaise || 0) / 100),
    gstAmountInr: Math.round(gstAmountPaise / 100),
    payableAmountInr: Math.round(finalAmountPaise / 100),
  };
}

function serializeAppliedCouponFromOrder(order) {
  const code = String(order?.couponCode || '').trim();
  const discountAmountInr = Math.round(Number(order?.discountAmountPaise || 0) / 100);
  if (!code && discountAmountInr <= 0) return null;
  return {
    code,
    discountAmountInr,
  };
}

function recordCouponRedemption({ couponId, userId, contextType, contextRef, discountAmountPaise }) {
  if (!Number.isInteger(Number(couponId)) || !Number.isInteger(Number(userId))) return;
  const normalizedContextRef = String(contextRef || '').trim();
  const exists = db
    .prepare(
      `SELECT id
       FROM coupon_redemptions
       WHERE coupon_id = ?
         AND user_id = ?
         AND context_type = ?
         AND context_ref = ?`
    )
    .get(Number(couponId), Number(userId), String(contextType || '').trim(), normalizedContextRef);
  if (exists) return;

  const coupon = getCouponById(couponId);
  if (coupon && Number.isFinite(coupon.maxRedemptions) && coupon.maxRedemptions > 0) {
    const stats = getCouponRedemptionStats(couponId, userId);
    if (stats.total >= coupon.maxRedemptions) {
      return;
    }
  }

  db.prepare(
    `INSERT INTO coupon_redemptions (
      coupon_id, user_id, context_type, context_ref, discount_amount_paise, created_at
    ) VALUES (?, ?, ?, ?, ?, datetime('now'))`
  ).run(
    Number(couponId),
    Number(userId),
    String(contextType || '').trim(),
    normalizedContextRef,
    Math.max(0, Math.round(Number(discountAmountPaise || 0)))
  );

  const user = getUserById(userId);
  const userEmail = String(user?.email || '').trim().toLowerCase();
  if (coupon && userEmail) {
    const usedBySet = new Set(Array.isArray(coupon.usedBy) ? coupon.usedBy : []);
    usedBySet.add(userEmail);
    const usedBy = JSON.stringify(Array.from(usedBySet));
    db.prepare('UPDATE coupons SET used_by = ? WHERE id = ?').run(usedBy, Number(couponId));
  }
}

function validateCouponRedemptionLimit(couponId, userId) {
  const coupon = getCouponById(couponId);
  if (!coupon) return 'Invalid coupon code.';
  if (!coupon.active || !coupon.isActive) return 'This coupon is no longer active. Please contact the front desk for help with this payment.';
  if (coupon.validFrom && new Date(coupon.validFrom).getTime() > Date.now()) return 'This coupon is not active yet.';
  if (coupon.validTill && new Date(coupon.validTill).getTime() <= Date.now()) return 'This coupon has expired.';
  const user = getUserById(userId);
  const userEmail = String(user?.email || '').trim().toLowerCase();
  const assignedEmail = String(coupon.assignedUserEmail || coupon.recipientEmail || '').trim().toLowerCase();
  if (coupon.couponType === 'private' || assignedEmail) {
    if (!userEmail || userEmail !== assignedEmail) {
      return 'This coupon is assigned to another user.';
    }
  }
  const stats = getCouponRedemptionStats(coupon.id, userId);
  if (
    Number.isFinite(coupon.maxRedemptions) &&
    coupon.maxRedemptions > 0 &&
    stats.total >= coupon.maxRedemptions
  ) {
    return 'This coupon has reached its maximum usage limit.';
  }
  const effectivePerUserLimit = coupon.couponType === 'private' && Number.isFinite(coupon.maxRedemptions) && coupon.maxRedemptions > 0
    ? Math.max(Number(coupon.perUserLimit || 1), coupon.maxRedemptions)
    : Number(coupon.perUserLimit || 1);
  if (effectivePerUserLimit > 0 && stats.userTotal >= effectivePerUserLimit) {
    return 'You have already used this coupon.';
  }
  if (effectivePerUserLimit === 1 && userEmail && Array.isArray(coupon.usedBy) && coupon.usedBy.includes(userEmail)) {
    return 'You have already used this coupon.';
  }
  return '';
}

function resolveAdminCustomerContext({ userId, customerName, customerEmail, customerPhone, createIfMissing = false } = {}) {
  const normalizedName = String(customerName || '').trim();
  const normalizedEmail = String(customerEmail || '').trim().toLowerCase();
  const normalizedPhone = String(customerPhone || '').trim();
  const numericUserId = Number(userId);

  if (normalizedName && !isValidPersonName(normalizedName)) {
    return { error: 'Customer name can only contain letters, spaces, and hyphens' };
  }

  if (normalizedEmail && !isValidEmail(normalizedEmail)) {
    return { error: 'valid customerEmail is required' };
  }

  let existingUser = null;
  if (Number.isInteger(numericUserId)) {
    existingUser = getUserById(numericUserId);
  } else if (normalizedEmail) {
    existingUser = getUserByEmail(normalizedEmail);
  }

  if (existingUser) {
    if (String(existingUser.role || '').toLowerCase() !== 'user') {
      return { error: 'customer account is invalid' };
    }

    const nextName = normalizedName || existingUser.name;
    const nextPhone = normalizedPhone || existingUser.mobile || '';
    if (nextName !== existingUser.name || (nextPhone && nextPhone !== (existingUser.mobile || ''))) {
      let finalPhone = existingUser.mobile || '';
      if (nextPhone && nextPhone !== existingUser.mobile) {
        const phoneConflict = findUserByMobile(nextPhone, existingUser.id);
        if (!phoneConflict) {
          finalPhone = nextPhone;
        }
      }
      db.prepare('UPDATE users SET name = ?, mobile = ? WHERE id = ?').run(nextName, finalPhone, existingUser.id);
      existingUser = getUserById(existingUser.id);
    }
    return { user: existingUser, existingUser: true };
  }

  if (!createIfMissing) {
    if (!normalizedEmail) {
      return { user: null, existingUser: false };
    }
    return {
      user: {
        id: null,
        role: 'user',
        name: normalizedName || 'Customer',
        email: normalizedEmail,
        mobile: normalizedPhone,
        membershipStatus: 'inactive',
        membershipExpiresAt: null,
        membershipPeopleCount: null,
      },
      existingUser: false,
    };
  }

  if (!normalizedName || !normalizedEmail || !normalizedPhone) {
    return { error: 'customerName, customerEmail, and customerPhone are required' };
  }

  const passwordHash = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 10);
  try {
    const insert = db
      .prepare(
        `INSERT INTO users (name, email, mobile, password_hash, role, created_at)
         VALUES (?, ?, ?, ?, 'user', datetime('now'))`
      )
      .run(normalizedName, normalizedEmail, normalizedPhone, passwordHash);
    return { user: getUserById(insert.lastInsertRowid), existingUser: false, createdUser: true };
  } catch {
    const fallbackUser = getUserByEmail(normalizedEmail);
    if (!fallbackUser || String(fallbackUser.role || '').toLowerCase() !== 'user') {
      return { error: 'Unable to create customer account' };
    }
    db.prepare('UPDATE users SET name = ?, mobile = ? WHERE id = ?').run(normalizedName, normalizedPhone, fallbackUser.id);
    return { user: getUserById(fallbackUser.id), existingUser: true };
  }
}

function createPaymentAccessToken(bookingId, userId) {
  return jwt.sign(
    {
      scope: 'booking_payment',
      bookingId: Number(bookingId),
      userId: Number(userId),
    },
    JWT_SECRET,
    { expiresIn: '30d' }
  );
}

function verifyPaymentAccessToken(token) {
  try {
    const payload = jwt.verify(String(token || ''), JWT_SECRET);
    if (payload?.scope !== 'booking_payment') return null;
    return {
      bookingId: Number(payload.bookingId),
      userId: Number(payload.userId),
    };
  } catch {
    return null;
  }
}

function createGuestCheckoutAccessToken(payload) {
  const bookingIds = (Array.isArray(payload?.bookingIds) ? payload.bookingIds : [])
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0);
  if (!bookingIds.length) return '';
  return jwt.sign(
    {
      scope: 'guest_checkout',
      bookingIds,
      guestName: String(payload?.guestName || '').trim(),
      guestEmail: String(payload?.guestEmail || '').trim(),
      guestPhone: String(payload?.guestPhone || '').trim(),
      couponCode: normalizeCouponCode(payload?.couponCode || ''),
    },
    JWT_SECRET,
    { expiresIn: '15m' }
  );
}

function verifyGuestCheckoutAccessToken(token) {
  try {
    const payload = jwt.verify(String(token || ''), JWT_SECRET);
    if (payload?.scope !== 'guest_checkout') return null;
    const bookingIds = Array.isArray(payload.bookingIds)
      ? payload.bookingIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)
      : [];
    if (!bookingIds.length) return null;
    return {
      bookingIds,
      guestName: String(payload.guestName || '').trim(),
      guestEmail: String(payload.guestEmail || '').trim(),
      guestPhone: String(payload.guestPhone || '').trim(),
      couponCode: String(payload.couponCode || '').trim(),
    };
  } catch {
    return null;
  }
}

function createInvoiceAccessToken(payload) {
  const scope = String(payload?.scope || '').trim();
  if (!scope) return '';
  return jwt.sign(
    {
      scope,
      bookingId: payload?.bookingId != null ? Number(payload.bookingId) : undefined,
      userId: payload?.userId != null ? Number(payload.userId) : undefined,
      orderId: payload?.orderId != null ? String(payload.orderId) : undefined,
      isAdmin: payload?.isAdmin === true,
      isGuest: payload?.isGuest === true,
    },
    JWT_SECRET,
    { expiresIn: '30d' }
  );
}

function verifyInvoiceAccessToken(token) {
  try {
    const payload = jwt.verify(String(token || ''), JWT_SECRET);
    const scope = String(payload?.scope || '').trim();
    if (!scope) return null;
    return {
      scope,
      bookingId: payload?.bookingId != null ? Number(payload.bookingId) : null,
      userId: payload?.userId != null ? Number(payload.userId) : null,
      orderId: payload?.orderId != null ? String(payload.orderId) : '',
      isAdmin: payload?.isAdmin === true,
      isGuest: payload?.isGuest === true,
    };
  } catch {
    return null;
  }
}

function getRequestOrigin(req) {
  return `${req.protocol}://${req.get('host')}`;
}

function buildBookingPaymentLink(req, bookingId, userId) {
  const token = createPaymentAccessToken(bookingId, userId);
  return `${getRequestOrigin(req)}/booking/payment.html?token=${encodeURIComponent(token)}`;
}

function buildRazorpayReceipt(prefix, identifier = '') {
  const safePrefix = String(prefix || 'ord')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8) || 'ord';
  const safeIdentifier = String(identifier || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(-12);
  const stamp = Date.now().toString(36);
  return [safePrefix, safeIdentifier, stamp].filter(Boolean).join('_').slice(0, 40);
}

const GST_RATE_PERCENT = 18;

function normalizeCurrencyAmountInr(amountInr) {
  return Math.max(0, Math.round(Number(amountInr || 0)));
}

function getGstBreakdownForAmountInr(amountInr, { fromGross = false } = {}) {
  const sourceAmountInr = normalizeCurrencyAmountInr(amountInr);
  if (sourceAmountInr <= 0) {
    return {
      subtotalAmountInr: 0,
      gstAmountInr: 0,
      totalAmountInr: 0,
      gstRatePercent: GST_RATE_PERCENT,
    };
  }

  if (fromGross) {
    const subtotalAmountInr = Math.max(0, Math.round(sourceAmountInr / (1 + GST_RATE_PERCENT / 100)));
    const gstAmountInr = Math.max(0, sourceAmountInr - subtotalAmountInr);
    return {
      subtotalAmountInr,
      gstAmountInr,
      totalAmountInr: sourceAmountInr,
      gstRatePercent: GST_RATE_PERCENT,
    };
  }

  const subtotalAmountInr = sourceAmountInr;
  const gstAmountInr = Math.max(0, Math.round((subtotalAmountInr * GST_RATE_PERCENT) / 100));
  return {
    subtotalAmountInr,
    gstAmountInr,
    totalAmountInr: subtotalAmountInr + gstAmountInr,
    gstRatePercent: GST_RATE_PERCENT,
  };
}

function finalizeSummaryWithGst(summary, options = {}) {
  if (!summary) return summary;
  if (summary.gstIncluded) return summary;

  const sourceAmountInr = Number(summary.subtotalAmountInr ?? summary.totalAmountInr ?? summary.amountInr ?? 0);
  const breakdown = getGstBreakdownForAmountInr(sourceAmountInr, { fromGross: true, ...options });
  return {
    ...summary,
    subtotalAmountInr: breakdown.subtotalAmountInr,
    gstAmountInr: breakdown.gstAmountInr,
    gstRatePercent: breakdown.gstRatePercent,
    payableAmountInr: breakdown.totalAmountInr,
    amountInr: breakdown.totalAmountInr,
    gstIncluded: true,
  };
}

function getCurrentSqliteTimestamp() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function getRazorpayOrderErrorMessage(error, fallbackMessage) {
  const message =
    error?.error?.description ||
    error?.description ||
    error?.error?.message ||
    error?.message ||
    fallbackMessage;
  return String(message || fallbackMessage || 'Razorpay request failed');
}

function parseSqliteDateToUtcMs(value) {
  const raw = String(value || '').trim();
  if (!raw) return NaN;
  if (raw.includes('T')) {
    const parsed = Date.parse(raw);
    return Number.isNaN(parsed) ? NaN : parsed;
  }
  const parsed = Date.parse(`${raw.replace(' ', 'T')}Z`);
  return Number.isNaN(parsed) ? NaN : parsed;
}

function isHoldEligible(status, paymentStatus) {
  const normalizedStatus = String(status || '').toLowerCase();
  if (normalizedStatus !== 'pending') return false;
  const normalizedPayment = String(paymentStatus || '').toLowerCase();
  return normalizedPayment !== 'paid';
}

function getBookingHoldMeta(booking) {
  if (!booking || !isHoldEligible(booking.status, booking.paymentStatus)) {
    return {
      holdActive: false,
      holdExpired: false,
      holdExpiresAt: '',
      holdRemainingMinutes: 0,
    };
  }

  const createdMs = parseSqliteDateToUtcMs(booking.createdAt);
  if (!Number.isFinite(createdMs)) {
    return {
      holdActive: false,
      holdExpired: false,
      holdExpiresAt: '',
      holdRemainingMinutes: 0,
    };
  }

  const expiresMs = createdMs + BOOKING_HOLD_MINUTES * 60 * 1000;
  const remainingMs = expiresMs - Date.now();
  const holdExpired = remainingMs <= 0;
  return {
    holdActive: !holdExpired,
    holdExpired,
    holdExpiresAt: new Date(expiresMs).toISOString(),
    holdRemainingMinutes: holdExpired ? 0 : Math.ceil(remainingMs / 60000),
  };
}

function isHoldExpiredBooking(booking) {
  return Boolean(getBookingHoldMeta(booking).holdExpired);
}

function applyHoldMeta(booking) {
  const meta = getBookingHoldMeta(booking);
  return { ...booking, ...meta };
}

function activeBookingSql(alias = '') {
  const prefix = alias ? `${alias}.` : '';
  return `(${prefix}status IN ('booked', 'confirmed') OR (${prefix}status = 'pending' AND (${prefix}payment_status = 'paid' OR ${prefix}created_at >= ${BOOKING_HOLD_CUTOFF_SQL})))`;
}

function holdBookingSql(alias = '') {
  const prefix = alias ? `${alias}.` : '';
  return `(${prefix}status = 'pending' AND COALESCE(${prefix}payment_status, '') <> 'paid' AND ${prefix}created_at >= ${BOOKING_HOLD_CUTOFF_SQL})`;
}

function calendarBookedBookingSql(alias = '') {
  const prefix = alias ? `${alias}.` : '';
  return `(${prefix}status IN ('booked', 'confirmed', 'completed') OR (${prefix}status = 'pending' AND (${prefix}payment_status = 'paid' OR ${prefix}created_at >= ${BOOKING_HOLD_CUTOFF_SQL})))`;
}

function buildHoldSlotMessage() {
  return `This slot is currently on hold. Please try again in ${BOOKING_HOLD_MINUTES} minutes or choose another slot.`;
}

function createSingleBookingResponse(req, res, { targetUser, defaultNotes = '', includeAdminMeta = false } = {}) {
  const payload = validateBookingPayload(req.body, targetUser);
  if (payload.error) return res.status(400).json({ message: payload.error });

  const selectedService = getServiceByName(payload.data.serviceName);
  const effectivePriceInr = selectedService ? Number(getEffectiveServicePriceInr(selectedService, targetUser) || 0) : 0;
  const selectedCategory = String(selectedService?.category || '').toUpperCase();
  const isHydrogenBase = selectedCategory === 'HYDROGEN SESSION';
  const isTherapyOrShotBase = selectedCategory === 'IV THERAPIES' || selectedCategory === 'IV SHOTS';
  const isExperienceSession = selectedCategory === 'EXPERIENCE SESSION';
  const adminHydrogenSummary =
    includeAdminMeta && isHydrogenBase ? getAdminHydrogenSessionSummary(targetUser.id, targetUser) : null;
  const selectedAddOnServiceName = String(req.body?.addOnServiceName || '').trim();
  const addOnBookingDate = String(req.body?.addOnBookingDate || payload.data.bookingDate || '').trim();
  const addOnBookingTime = normalizeSlotStartTime(
    String(req.body?.addOnBookingTime || payload.data.bookingTime || '').trim()
  );
  const requestedAddOnHydrogenSlots = Array.isArray(req.body?.addOnHydrogenSlots) ? req.body.addOnHydrogenSlots : [];
  let addOnService = null;
  let addOnAmountInr = 0;
  let bookingGroupId = '';
  let addOnHydrogenSlots = [];
  if (selectedAddOnServiceName) {
    addOnService = getServiceByName(selectedAddOnServiceName);
    const addOnCategory = String(addOnService?.category || '').toUpperCase();
    const isHydrogenAddOn = addOnCategory === 'HYDROGEN SESSION';
    const isIvAddOn = isAddOnService(addOnService);
    const validAddOn =
      (isHydrogenBase && isIvAddOn) ||
      (isTherapyOrShotBase && isHydrogenAddOn);
    if (!addOnService || !validAddOn) {
      return res.status(400).json({
        message: isHydrogenBase
          ? 'Invalid add-on selected. Choose one IV Therapy or IV Shot.'
          : 'Invalid add-on selected. Choose a Hydrogen Session.',
      });
    }
    const addOnValidation = validateBookingPayload(
      {
        serviceName: addOnService.name,
        bookingDate: addOnBookingDate,
        bookingTime: addOnBookingTime,
        notes: payload.data.notes || defaultNotes,
      },
      targetUser
    );
    if (addOnValidation.error) {
      return res.status(400).json({ message: `Invalid add-on schedule: ${addOnValidation.error}` });
    }
    if (isHydrogenAddOn) {
      const expectedSessions = Math.max(1, getHydrogenSessionCountFromServiceName(addOnService.name));
      const sourceSlots = requestedAddOnHydrogenSlots.length
        ? requestedAddOnHydrogenSlots
        : [{ bookingDate: addOnBookingDate, bookingTime: addOnBookingTime }];
      if (sourceSlots.length !== expectedSessions) {
        return res.status(400).json({
          message: `Please select exactly ${expectedSessions} hydrogen add-on session${expectedSessions === 1 ? '' : 's'}.`,
        });
      }
      const normalizedHydrogenSlots = [];
      const firstHydrogenDate = String(sourceSlots[0]?.bookingDate || '').trim();
      for (let slotIndex = 0; slotIndex < sourceSlots.length; slotIndex += 1) {
        const slot = sourceSlots[slotIndex];
        const bookingDate = String(slot?.bookingDate || '').trim();
        const bookingTimeRaw = String(slot?.bookingTime || '').trim();
        const bookingTime = normalizeSlotStartTime(bookingTimeRaw);
        const selectedDate = new Date(`${bookingDate}T00:00:00`);
        if (Number.isNaN(selectedDate.getTime())) {
          return res.status(400).json({ message: `Invalid hydrogen add-on bookingDate: ${bookingDate}` });
        }
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        if (selectedDate < today) {
          return res.status(400).json({ message: 'Hydrogen add-on bookingDate cannot be in the past' });
        }
        if (!bookingTime) {
          return res.status(400).json({ message: `Invalid hydrogen add-on bookingTime: ${bookingTimeRaw}` });
        }
        if (isBookingSlotInPast(bookingDate, bookingTime)) {
          return res.status(400).json({ message: `Hydrogen add-on bookingTime cannot be in the past for ${bookingDate}` });
        }
        if (slotIndex > 0) {
          const expectedDate = new Date(`${firstHydrogenDate}T00:00:00`);
          expectedDate.setDate(expectedDate.getDate() + slotIndex);
          const expectedDateIso = `${expectedDate.getFullYear()}-${String(expectedDate.getMonth() + 1).padStart(2, '0')}-${String(expectedDate.getDate()).padStart(2, '0')}`;
          if (bookingDate !== expectedDateIso) {
            return res.status(400).json({
              message: 'Hydrogen add-on sessions must be booked on consecutive dates.',
            });
          }
        }
        normalizedHydrogenSlots.push({ bookingDate, bookingTime });
      }
      const duplicateHydrogenSlot = findDuplicateHydrogenSlot(normalizedHydrogenSlots);
      if (duplicateHydrogenSlot) {
        return res.status(409).json({
          message: `Duplicate/conflicting session slot selected for ${duplicateHydrogenSlot.bookingDate} ${duplicateHydrogenSlot.bookingTime}.`,
        });
      }
      const duplicateHydrogenTimeSlot = findHydrogenDuplicateTimeSlotConflict(targetUser.id, normalizedHydrogenSlots);
      if (duplicateHydrogenTimeSlot) {
        return res.status(409).json({
          message: `You already have a Hydrogen Session booked on ${duplicateHydrogenTimeSlot.bookingDate} at ${duplicateHydrogenTimeSlot.bookingTime}. Please choose a different time slot.`,
        });
      }
      const hydrogenLimitConflict = validateHydrogenDailySessionLimit(targetUser.id, normalizedHydrogenSlots);
      if (hydrogenLimitConflict) {
        return res.status(409).json({
          message: `Only ${hydrogenLimitConflict.maxAllowed} hydrogen sessions can be booked in one day.`,
        });
      }
      addOnHydrogenSlots = normalizedHydrogenSlots;
    } else {
      const cooldownConflict = findIvCooldownConflict(targetUser.id, addOnService.name, addOnBookingDate);
      if (cooldownConflict) {
        return res.status(409).json({
          message: getIvCooldownResponseMessage(cooldownConflict),
        });
      }
    }
    addOnAmountInr = Number(getEffectiveServicePriceInr(addOnService, targetUser) || 0);
    bookingGroupId = createBookingGroupId('booking');
  }
  const hasAdminHydrogenBalance = Boolean(
    includeAdminMeta &&
      isHydrogenBase &&
      adminHydrogenSummary &&
      Number(adminHydrogenSummary.totalAvailableHydrogenSessions || 0) > 0
  );
  let computedPaymentStatus = isExperienceSession || effectivePriceInr > 0 ? 'unpaid' : 'paid';
  let computedPaymentReference = '';
  let computedPaidAmountPaise = null;
  if (hasAdminHydrogenBalance) {
    computedPaymentStatus = 'paid';
    computedPaymentReference = Number(adminHydrogenSummary.membershipRemainingHydrogenSessions || 0) > 0 ? 'membership' : 'buy_extra';
    computedPaidAmountPaise = 0;
  }
  if (addOnService && addOnAmountInr > 0) {
    computedPaymentStatus = 'unpaid';
    computedPaymentReference = '';
    computedPaidAmountPaise = null;
  }
  if (
    selectedService &&
    isAddOnService(selectedService) &&
    hasConflictingAddOnBooking(targetUser.id, payload.data.bookingDate, payload.data.bookingTime)
  ) {
    return res.status(409).json({
      message:
        'Only 1 IV add-on (IV Therapy or IV Shot) can be booked in the same time slot. Additional add-ons are handled by admin after consultation.',
    });
  }
  if (
    selectedService &&
    isAddOnService(selectedService) &&
    hasHydrogenPackageAddOnOnDate(targetUser.id, payload.data.bookingDate, payload.data.bookingTime)
  ) {
    return res.status(409).json({
      message:
        'A hydrogen package already has an IV add-on at this time. Please choose a different slot time.',
    });
  }
  if (!includeAdminMeta && selectedService && isAddOnService(selectedService)) {
    const cooldownConflict = findIvCooldownConflict(targetUser.id, payload.data.serviceName, payload.data.bookingDate);
    if (cooldownConflict) {
      return res.status(409).json({
        message: getIvCooldownResponseMessage(cooldownConflict),
      });
    }
  }
  if (selectedService && String(selectedService.category || '').toUpperCase() === 'HYDROGEN SESSION') {
    const duplicateHydrogenTimeSlot = findHydrogenDuplicateTimeSlotConflict(targetUser.id, [
      { bookingDate: payload.data.bookingDate, bookingTime: payload.data.bookingTime },
    ]);
    if (duplicateHydrogenTimeSlot) {
      return res.status(409).json({
        message: `You already have a Hydrogen Session booked on ${duplicateHydrogenTimeSlot.bookingDate} at ${duplicateHydrogenTimeSlot.bookingTime}. Please choose a different time slot.`,
      });
    }
    const dailyLimitConflict = validateHydrogenDailySessionLimit(targetUser.id, [
      { bookingDate: payload.data.bookingDate, bookingTime: payload.data.bookingTime },
    ]);
    if (dailyLimitConflict) {
      return res.status(409).json({
        message: `Only ${dailyLimitConflict.maxAllowed} hydrogen sessions can be booked in one day.`,
      });
    }
  }

  const slotStatus = getSlotCapacityStatus(payload.data.serviceName, payload.data.bookingDate, payload.data.bookingTime);
  if (slotStatus.reached) {
    const message = slotStatus.holdTotal > 0
      ? buildHoldSlotMessage()
      : `This slot is full. Maximum ${slotStatus.maxPerSlot} bookings are allowed.`;
    return res.status(409).json({ message });
  }

  const result = db
    .prepare(
      `INSERT INTO bookings (
        user_id, doctor_id, client_name, client_email, client_phone,
        service_name, booking_date, booking_time, assigned_staff, status, payment_status, payment_reference, paid_at, paid_amount_paise, booking_group_id, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      targetUser.id,
      null,
      targetUser.name,
      targetUser.email,
      targetUser.mobile || '-',
      payload.data.serviceName,
      payload.data.bookingDate,
      payload.data.bookingTime,
      'H2 House Of Health',
      computedPaymentStatus,
      computedPaymentReference || null,
      computedPaymentStatus === 'paid' ? getCurrentSqliteTimestamp() : null,
      computedPaidAmountPaise,
      bookingGroupId,
      payload.data.notes || defaultNotes,
      getCurrentSqliteTimestamp()
    );

  if (addOnService) {
    if (String(addOnService.category || '').trim().toUpperCase() === 'HYDROGEN SESSION') {
      addOnHydrogenSlots.forEach((slot, index) => {
        db
          .prepare(
            `INSERT INTO bookings (
              user_id, doctor_id, client_name, client_email, client_phone,
              service_name, booking_date, booking_time, assigned_staff, status, payment_status, booking_group_id, notes, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`
          )
          .run(
            targetUser.id,
            null,
            targetUser.name,
            targetUser.email,
            targetUser.mobile || '-',
            addOnService.name,
            slot.bookingDate,
            slot.bookingTime,
            'H2 House Of Health',
            computedPaymentStatus,
            bookingGroupId,
            `Hydrogen add-on for ${payload.data.serviceName} (Session ${index + 1})`,
            getCurrentSqliteTimestamp()
          );
      });
    } else {
      const addOnNote = isHydrogenBase
        ? `IV add-on for ${payload.data.serviceName}`
        : `Hydrogen add-on for ${payload.data.serviceName}`;
      db
        .prepare(
          `INSERT INTO bookings (
            user_id, doctor_id, client_name, client_email, client_phone,
            service_name, booking_date, booking_time, assigned_staff, status, payment_status, booking_group_id, notes, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`
        )
        .run(
          targetUser.id,
          null,
          targetUser.name,
          targetUser.email,
          targetUser.mobile || '-',
          addOnService.name,
          addOnBookingDate,
          addOnBookingTime,
          'H2 House Of Health',
          computedPaymentStatus,
          bookingGroupId,
          addOnNote,
          getCurrentSqliteTimestamp()
        );
    }
  }

  const booking = db
    .prepare(
      `SELECT b.id,
              b.user_id AS userId,
              u.name AS clientName,
              u.email AS clientEmail,
              u.mobile AS clientMobile,
              b.service_name AS serviceName,
              b.booking_date AS bookingDate,
              b.booking_time AS bookingTime,
              b.status,
              b.payment_status AS paymentStatus,
              b.paid_at AS paidAt,
              b.notes,
              b.created_at AS createdAt
       FROM bookings b
       JOIN users u ON u.id = b.user_id
       WHERE b.id = ?`
    )
    .get(result.lastInsertRowid);

  if (computedPaymentStatus === 'paid') {
    void sendWhatsAppBookingConfirmation(booking).then((whatsappResult) => {
      if (!whatsappResult.ok) {
        console.error('Booking WhatsApp confirmation was not sent:', whatsappResult.message);
      }
    }).catch((error) => {
      console.error('Booking WhatsApp confirmation failed:', String(error?.message || error));
    });
    void sendBookingConfirmationEmail(booking).catch((error) => {
      console.error('Booking confirmation email failed:', String(error?.message || error));
    });
  }

  if (!includeAdminMeta) {
    return res.status(201).json({ booking });
  }

  return res.status(201).json({
    booking,
    customer: {
      id: targetUser.id,
      name: targetUser.name,
      email: targetUser.email,
      mobile: targetUser.mobile || '',
      membershipStatus: targetUser.membershipStatus || 'inactive',
      membershipStartedAt: targetUser.membershipStartedAt || null,
      membershipExpiresAt: targetUser.membershipExpiresAt || null,
      membershipPeopleCount: targetUser.membershipPeopleCount ?? null,
    },
    paymentLinkUrl: computedPaymentStatus === 'paid' ? '' : buildBookingPaymentLink(req, booking.id, targetUser.id),
  });
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ message: 'admin only' });
  }
  return next();
}

function requireDoctor(req, res, next) {
  if (req.user?.role !== 'doctor') {
    return res.status(403).json({ message: 'doctor only' });
  }
  return next();
}

function getSlotCapacityStatus(serviceName, bookingDate, bookingTime, excludeBookingId = null) {
  const maxPerSlot = getSlotCapacityForServiceName(serviceName);
  const lookupNames = getServiceLookupNames(serviceName);
  if (!lookupNames.length) {
    return { maxPerSlot, activeTotal: 0, holdTotal: 0, reached: false };
  }
  const placeholders = lookupNames.map(() => '?').join(', ');
  const params = [...lookupNames, bookingDate, bookingTime];
  let excludeClause = '';
  if (excludeBookingId) {
    excludeClause = 'AND id <> ?';
    params.push(excludeBookingId);
  }
  const row = db
    .prepare(
      `SELECT
          SUM(CASE WHEN ${activeBookingSql()} THEN 1 ELSE 0 END) AS activeTotal,
          SUM(CASE WHEN ${holdBookingSql()} THEN 1 ELSE 0 END) AS holdTotal
       FROM bookings
       WHERE LOWER(TRIM(service_name, ' ' || char(9) || char(10) || char(13))) IN (${placeholders})
         AND booking_date = ?
         AND booking_time = ?
         AND status IN ('pending', 'booked', 'confirmed')
         ${excludeClause}`
    )
    .get(...params);
  const activeTotal = Number(row?.activeTotal || 0);
  const holdTotal = Number(row?.holdTotal || 0);
  return {
    maxPerSlot,
    activeTotal,
    holdTotal,
    reached: activeTotal >= maxPerSlot,
  };
}

function isSlotCapacityReached(serviceName, bookingDate, bookingTime, excludeBookingId = null) {
  return getSlotCapacityStatus(serviceName, bookingDate, bookingTime, excludeBookingId).reached;
}

function getSlotCapacityForServiceName(serviceName) {
  const service = getServiceByName(serviceName);
  const category = String(service?.category || '').toUpperCase();
  if (category === 'HYDROGEN SESSION') return MAX_BOOKINGS_PER_SLOT_HYDROGEN;
  if (category === 'IV THERAPIES' || category === 'IV SHOTS') return MAX_BOOKINGS_PER_SLOT_IV;
  return MAX_BOOKINGS_PER_SLOT_HYDROGEN;
}

function getVisibleServicesForUser(user) {
  if (String(user?.role || '').toLowerCase() === 'admin') {
    return SERVICE_CATALOG;
  }
  return SERVICE_CATALOG;
}

function isAddOnService(service) {
  const category = String(service?.category || '').toUpperCase();
  return category === 'IV THERAPIES' || category === 'IV SHOTS';
}

function isHydrogenSessionService(service) {
  return String(service?.category || '').toUpperCase() === 'HYDROGEN SESSION';
}

function getAddOnServiceNames() {
  return SERVICE_CATALOG.filter((service) => isAddOnService(service)).map((service) => service.name);
}

function buildExcludedBookingIdsClause(excludeBookingIds = []) {
  const ids = Array.isArray(excludeBookingIds)
    ? excludeBookingIds.map((id) => Number(id)).filter((id) => Number.isInteger(id))
    : [];
  if (!ids.length) {
    return { clause: '', params: [] };
  }
  return {
    clause: ` AND id NOT IN (${ids.map(() => '?').join(', ')})`,
    params: ids,
  };
}

function hasConflictingAddOnBooking(userId, bookingDate, bookingTime, excludeBookingId = null) {
  const addOnNames = getAddOnServiceNames();
  if (!addOnNames.length) return false;

  const placeholders = addOnNames.map(() => '?').join(', ');
  if (excludeBookingId) {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS total
         FROM bookings
         WHERE user_id = ?
           AND booking_date = ?
           AND booking_time = ?
           AND ${activeBookingSql()}
           AND service_name IN (${placeholders})
           AND id <> ?`
      )
      .get(userId, bookingDate, bookingTime, ...addOnNames, Number(excludeBookingId));
    return Number(row?.total || 0) > 0;
  }

  const row = db
    .prepare(
      `SELECT COUNT(*) AS total
       FROM bookings
       WHERE user_id = ?
         AND booking_date = ?
         AND booking_time = ?
         AND ${activeBookingSql()}
         AND service_name IN (${placeholders})`
    )
    .get(userId, bookingDate, bookingTime, ...addOnNames);

  return Number(row?.total || 0) > 0;
}

function hasHydrogenPackageAddOnOnDate(userId, bookingDate, bookingTime, excludeBookingIds = []) {
  const addOnNames = getAddOnServiceNames();
  if (!addOnNames.length) return false;

  const placeholders = addOnNames.map(() => '?').join(', ');
  const exclusion = buildExcludedBookingIdsClause(excludeBookingIds);
  const targetDate = String(bookingDate || '').trim();
  const targetTime = normalizeSlotStartTime(String(bookingTime || '').trim());
  if (!targetDate || !targetTime) return false;
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total
       FROM bookings
       WHERE user_id = ?
         AND booking_date = ?
         AND booking_time = ?
         AND booking_group_id IS NOT NULL
         AND ${activeBookingSql()}
         AND service_name IN (${placeholders})
         ${exclusion.clause}`
    )
    .get(userId, targetDate, targetTime, ...addOnNames, ...exclusion.params);

  return Number(row?.total || 0) > 0;
}

function hasStandaloneIvBookingOnDate(userId, bookingDate, bookingTime, excludeBookingIds = []) {
  const addOnNames = getAddOnServiceNames();
  if (!addOnNames.length) return false;

  const placeholders = addOnNames.map(() => '?').join(', ');
  const exclusion = buildExcludedBookingIdsClause(excludeBookingIds);
  const targetDate = String(bookingDate || '').trim();
  const targetTime = normalizeSlotStartTime(String(bookingTime || '').trim());
  if (!targetDate || !targetTime) return false;
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total
       FROM bookings
       WHERE user_id = ?
         AND booking_date = ?
         AND booking_time = ?
         AND (booking_group_id IS NULL OR booking_group_id = '')
         AND ${activeBookingSql()}
         AND service_name IN (${placeholders})
         ${exclusion.clause}`
    )
    .get(userId, targetDate, targetTime, ...addOnNames, ...exclusion.params);

  return Number(row?.total || 0) > 0;
}

function getIvCooldownResponseMessage(conflict) {
  return `An IV Therapy/IV Shot can be booked again only after 2 weeks. Existing IV booking found on ${conflict?.bookingDate}. Reach out to us to book if you still want this.`;
}

function startOfDayUtcMs(dateString) {
  return new Date(`${String(dateString || '').trim()}T00:00:00`).getTime();
}

function findIvCooldownConflict(userId, serviceName, bookingDate, excludeBookingIds = []) {
  const service = getServiceByName(serviceName);
  if (!isAddOnService(service)) return null;

  const addOnNames = getAddOnServiceNames();
  if (!addOnNames.length) return null;

  const exclusion = buildExcludedBookingIdsClause(excludeBookingIds);
  const placeholders = addOnNames.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT id, service_name AS serviceName, booking_date AS bookingDate, booking_time AS bookingTime
       FROM bookings
       WHERE user_id = ?
         AND service_name IN (${placeholders})
         AND (status = 'completed' OR ${activeBookingSql()})
         ${exclusion.clause}
       ORDER BY booking_date ASC, booking_time ASC`
    )
    .all(userId, ...addOnNames, ...exclusion.params);

  const targetMs = startOfDayUtcMs(bookingDate);
  if (Number.isNaN(targetMs)) return null;

  for (const row of rows) {
    const existingMs = startOfDayUtcMs(row.bookingDate);
    if (Number.isNaN(existingMs)) continue;
    const diffDays = Math.abs(Math.round((existingMs - targetMs) / 86400000));
    if (diffDays < IV_REBOOK_COOLDOWN_DAYS) {
      return {
        bookingId: Number(row.id),
        bookingDate: row.bookingDate,
        bookingTime: row.bookingTime,
        diffDays,
      };
    }
  }

  return null;
}

function validateHydrogenDailySessionLimit(userId, slots, excludeBookingIds = []) {
  const exclusion = buildExcludedBookingIdsClause(excludeBookingIds);
  const existingRows = db
    .prepare(
      `SELECT booking_date AS bookingDate, COUNT(*) AS total
       FROM bookings
       WHERE user_id = ?
         AND (status = 'completed' OR ${activeBookingSql()})
         AND service_name IN (${SERVICE_CATALOG.filter((item) => String(item.category || '').toUpperCase() === 'HYDROGEN SESSION')
           .map(() => '?')
           .join(', ')})
         ${exclusion.clause}
       GROUP BY booking_date`
    )
    .all(
      userId,
      ...SERVICE_CATALOG.filter((item) => String(item.category || '').toUpperCase() === 'HYDROGEN SESSION').map((item) => item.name),
      ...exclusion.params
    );

  const existingByDate = new Map(existingRows.map((row) => [String(row.bookingDate), Number(row.total || 0)]));
  const requestedByDate = new Map();
  for (const slot of Array.isArray(slots) ? slots : []) {
    const date = String(slot?.bookingDate || '').trim();
    if (!date) continue;
    requestedByDate.set(date, Number(requestedByDate.get(date) || 0) + 1);
  }

  let expiryDateIso = '';
  const memberRow = db
    .prepare(
      `SELECT membership_status AS membershipStatus,
              membership_started_at AS membershipStartedAt,
              membership_expires_at AS membershipExpiresAt
       FROM users
       WHERE id = ?`
    )
    .get(Number(userId));
  if (memberRow && String(memberRow.membershipStatus || '').toLowerCase() === 'active') {
    const startedAtMs = memberRow.membershipStartedAt ? new Date(memberRow.membershipStartedAt).getTime() : NaN;
    const storedExpiresAtMs = memberRow.membershipExpiresAt ? new Date(memberRow.membershipExpiresAt).getTime() : NaN;
    const effectiveExpiresAtMs = Number.isFinite(startedAtMs)
      ? startedAtMs + MEMBERSHIP_VALIDITY_DAYS * 24 * 60 * 60 * 1000
      : storedExpiresAtMs;
    if (Number.isFinite(effectiveExpiresAtMs) && effectiveExpiresAtMs > Date.now()) {
      expiryDateIso = new Date(effectiveExpiresAtMs).toISOString().slice(0, 10);
    }
  }

  for (const [bookingDate, requestedTotal] of requestedByDate.entries()) {
    const existingTotal = Number(existingByDate.get(bookingDate) || 0);
    const maxAllowed =
      expiryDateIso && bookingDate === expiryDateIso ? 3 : MAX_HYDROGEN_SESSIONS_PER_DAY_PER_USER;
    if (existingTotal + requestedTotal > maxAllowed) {
      return {
        bookingDate,
        existingTotal,
        requestedTotal,
        maxAllowed,
      };
    }
  }

  return null;
}

/**
 * Prevent the same user from booking two Hydrogen Sessions on the exact same date and time.
 */
function findHydrogenDuplicateTimeSlotConflict(userId, slots, excludeBookingIds = []) {
  const hydrogenServiceNames = SERVICE_CATALOG
    .filter((item) => String(item.category || '').toUpperCase() === 'HYDROGEN SESSION')
    .map((item) => String(item.name || '').trim().toLowerCase())
    .filter(Boolean);
  if (!hydrogenServiceNames.length) return null;

  const normalizedSlots = [];
  const seenInRequest = new Set();
  for (const slot of Array.isArray(slots) ? slots : []) {
    const bookingDate = String(slot?.bookingDate || '').trim();
    const bookingTime = normalizeSlotStartTime(String(slot?.bookingTime || '').trim());
    if (!bookingDate || !bookingTime) continue;
    const key = `${bookingDate}|${bookingTime}`;
    if (seenInRequest.has(key)) {
      return { bookingDate, bookingTime, source: 'request' };
    }
    seenInRequest.add(key);
    normalizedSlots.push({ bookingDate, bookingTime });
  }
  if (!normalizedSlots.length || !Number.isInteger(Number(userId)) || Number(userId) <= 0) {
    return null;
  }

  const exclusion = buildExcludedBookingIdsClause(excludeBookingIds);
  const placeholders = hydrogenServiceNames.map(() => '?').join(', ');
  const checkStmt = db.prepare(
    `SELECT id
     FROM bookings
     WHERE user_id = ?
       AND booking_date = ?
       AND booking_time = ?
       AND (status = 'completed' OR ${activeBookingSql()})
       AND LOWER(TRIM(service_name, ' ' || char(9) || char(10) || char(13))) IN (${placeholders})
       ${exclusion.clause}
     LIMIT 1`
  );

  for (const slot of normalizedSlots) {
    const existing = checkStmt.get(
      Number(userId),
      slot.bookingDate,
      slot.bookingTime,
      ...hydrogenServiceNames,
      ...exclusion.params
    );
    if (existing) {
      return { bookingDate: slot.bookingDate, bookingTime: slot.bookingTime, source: 'existing' };
    }
  }

  return null;
}

function getHydrogenSessionCountFromServiceName(serviceName) {
  const raw = String(serviceName || '').trim();
  const normalized = raw.toLowerCase();
  if (normalized.includes('single')) return 1;

  let match = raw.match(/\((\d+)\s*session/i);
  if (match) return Number(match[1]);

  match = raw.match(/\b(\d+)\s*session/i);
  if (match) return Number(match[1]);

  const cleaned = normalized.replace(/\bh2\b/g, ' ');
  match = cleaned.match(/\b(\d+)\b/);
  return match ? Number(match[1]) : 1;
}

function createBookingGroupId(prefix = 'group') {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

function buildHydrogenPackPricingSummary({
  user,
  userId,
  baseService,
  packageSessions,
  extraSessions,
  addOnAmountInr = 0,
  forceChargeable = false,
}) {
  const totalSessions = Math.max(1, Number(packageSessions || 1) + Number(extraSessions || 0));
  const addOnTotal = Number(addOnAmountInr || 0);

  const singleSessionService =
    SERVICE_CATALOG.find(
      (item) =>
        String(item.category || '').toUpperCase() === 'HYDROGEN SESSION' &&
        getHydrogenSessionCountFromServiceName(item.name) === 1
    ) || baseService;

  const membershipBalance = getHydrogenFreeSessionBalance(Number(userId), user);
  if (membershipBalance.active) {
    if (forceChargeable) {
      const packagePriceInr = getEffectiveServicePriceInr(baseService, user);
      const extraSessionPriceInr = getEffectiveServicePriceInr(singleSessionService, user);
      const totalAmountInr =
        Number(packagePriceInr || 0) + Number(extraSessionPriceInr || 0) * Number(extraSessions || 0) + addOnTotal;

      return {
        totalAmountInr,
        summary: {
          membershipActive: true,
          freeSessionsApplied: 0,
          chargeableHydrogenSessions: totalSessions,
          memberSessionPriceInr: 0,
          packageSessions: Number(packageSessions || 0),
          extraSessions: Number(extraSessions || 0),
          totalSessions,
          packagePriceInr: Number(packagePriceInr || 0),
          extraSessionPriceInr: Number(extraSessionPriceInr || 0),
          addOnAmountInr: addOnTotal,
          membershipSessionsRemaining: Number(membershipBalance.remaining || 0),
          forceChargeable: true,
          totalAmountInr,
        },
      };
    }

    const freeSessionsApplied = forceChargeable ? 0 : Math.min(membershipBalance.remaining, totalSessions);
    const chargeableHydrogenSessions = Math.max(0, totalSessions - freeSessionsApplied);
    const memberSessionPriceInr = getEffectiveServicePriceInr(singleSessionService, user);
    const totalAmountInr = chargeableHydrogenSessions * Number(memberSessionPriceInr || 0) + addOnTotal;

    return {
      totalAmountInr,
      summary: {
        membershipActive: true,
        freeSessionsApplied,
        chargeableHydrogenSessions,
        memberSessionPriceInr: Number(memberSessionPriceInr || 0),
        packageSessions: Number(packageSessions || 0),
        extraSessions: Number(extraSessions || 0),
        totalSessions,
        packagePriceInr: 0,
        extraSessionPriceInr: 0,
        addOnAmountInr: addOnTotal,
        membershipSessionsRemaining: Math.max(0, membershipBalance.remaining - freeSessionsApplied),
        forceChargeable: Boolean(forceChargeable),
        totalAmountInr,
      },
    };
  }

  const packagePriceInr = getEffectiveServicePriceInr(baseService, user);
  const extraSessionPriceInr = getEffectiveServicePriceInr(singleSessionService, user);
  const totalAmountInr = Number(packagePriceInr || 0) + Number(extraSessionPriceInr || 0) * Number(extraSessions || 0) + addOnTotal;

  return {
    totalAmountInr,
    summary: {
      membershipActive: false,
      freeSessionsApplied: 0,
      chargeableHydrogenSessions: totalSessions,
      memberSessionPriceInr: 0,
      packageSessions: Number(packageSessions || 0),
      extraSessions: Number(extraSessions || 0),
      totalSessions,
      packagePriceInr: Number(packagePriceInr || 0),
      extraSessionPriceInr: Number(extraSessionPriceInr || 0),
      addOnAmountInr: addOnTotal,
      membershipSessionsRemaining: 0,
      totalAmountInr,
    },
  };
}

function buildHydrogenGroupPaymentSummary(bookings, user) {
  if (!Array.isArray(bookings) || !bookings.length) {
    throw new Error('No bookings available for payment.');
  }

  const inferredUserId = Number(bookings[0]?.userId);
  const hydrogenBookings = bookings.filter((entry) => {
    const service = getServiceByName(entry.serviceName);
    return String(service?.category || '').toUpperCase() === 'HYDROGEN SESSION';
  });
  if (!hydrogenBookings.length) {
    throw new Error('Grouped payment is only supported for hydrogen package bookings.');
  }

  const baseService = getServiceByName(hydrogenBookings[0].serviceName);
  if (!baseService) {
    throw new Error('Invalid hydrogen service configured on booking group.');
  }

  const packageSessions = getHydrogenSessionCountFromServiceName(baseService.name);
  const extraSessions = Math.max(0, hydrogenBookings.length - packageSessions);
  const addOnBookings = bookings.filter((entry) => {
    const service = getServiceByName(entry.serviceName);
    return isAddOnService(service);
  });
  const addOnItems = addOnBookings.map((entry) => {
    const service = getServiceByName(entry.serviceName);
    return {
      bookingId: entry.id,
      serviceName: entry.serviceName,
      amountInr: getEffectiveServicePriceInr(service, user),
      bookingDate: entry.bookingDate,
      bookingTime: entry.bookingTime,
    };
  });
  const addOnAmountInr = addOnItems.reduce((sum, item) => sum + Number(item.amountInr || 0), 0);
  const addOnLineItems = addOnItems.map((item) => ({
    serviceName: item.serviceName,
    bookingDate: item.bookingDate,
    bookingTime: item.bookingTime,
    amountInr: Number(item.amountInr || 0),
  }));
  const isForceChargeableGroup = hydrogenBookings.some((entry) => {
    const paymentReference = String(entry?.paymentReference || '').trim().toLowerCase();
    return paymentReference === 'buy_extra' || Number(entry?.isTopUpSession || 0) === 1;
  });

  if (isMembershipActiveForUser(user) && isForceChargeableGroup) {
    const pricing = buildHydrogenPackPricingSummary({
      user,
      userId: inferredUserId,
      baseService,
      packageSessions,
      extraSessions,
      addOnAmountInr,
      forceChargeable: true,
    });

    return {
      serviceName: baseService.name,
      packageSessions,
      extraSessions,
      addOnItems,
      addOnAmountInr,
      bookingCount: bookings.length,
      totalAmountInr: pricing.totalAmountInr,
      invoiceItems: [
        {
          serviceName: `${baseService.name}${hydrogenBookings.length > 1 ? ` (${hydrogenBookings.length} sessions)` : ''}`,
          bookingDate: hydrogenBookings[0]?.bookingDate || '',
          bookingTime: hydrogenBookings[0]?.bookingTime || '',
          amountInr: Number(pricing.totalAmountInr || 0) - addOnAmountInr,
        },
        ...addOnLineItems,
      ].filter((item) => Number(item.amountInr || 0) > 0),
      ...pricing.summary,
    };
  }

  if (isMembershipActiveForUser(user)) {
    const singleSessionService =
      SERVICE_CATALOG.find(
        (item) =>
          String(item.category || '').toUpperCase() === 'HYDROGEN SESSION' &&
          getHydrogenSessionCountFromServiceName(item.name) === 1
      ) || baseService;
    const chargeableHydrogenBookings = hydrogenBookings.filter((entry) => {
      if (String(entry.paymentReference || '').trim().toLowerCase() === 'membership') return false;
      return String(entry.paymentStatus || 'unpaid').trim().toLowerCase() !== 'paid';
    });
    const memberSessionPriceInr = getEffectiveServicePriceInr(singleSessionService, user);
    const hydrogenAmountInr = chargeableHydrogenBookings.length * Number(memberSessionPriceInr || 0);
    const totalAmountInr = hydrogenAmountInr + addOnAmountInr;

    return {
      serviceName: baseService.name,
      packageSessions,
      extraSessions,
      addOnItems,
      addOnAmountInr,
      bookingCount: bookings.length,
      membershipActive: true,
      freeSessionsApplied: Math.max(0, hydrogenBookings.length - chargeableHydrogenBookings.length),
      chargeableHydrogenSessions: chargeableHydrogenBookings.length,
      memberSessionPriceInr: Number(memberSessionPriceInr || 0),
      totalSessions: hydrogenBookings.length,
      totalAmountInr,
      invoiceItems: [
        {
          serviceName:
            chargeableHydrogenBookings.length > 1
              ? `${baseService.name} (${chargeableHydrogenBookings.length} paid sessions)`
              : baseService.name,
          bookingDate: chargeableHydrogenBookings[0]?.bookingDate || hydrogenBookings[0]?.bookingDate || '',
          bookingTime: chargeableHydrogenBookings[0]?.bookingTime || hydrogenBookings[0]?.bookingTime || '',
          amountInr: hydrogenAmountInr,
        },
        ...addOnLineItems,
      ].filter((item) => Number(item.amountInr || 0) > 0),
    };
  }

  const pricing = buildHydrogenPackPricingSummary({
    user,
    userId: inferredUserId,
    baseService,
    packageSessions,
    extraSessions,
    addOnAmountInr,
  });

  return {
    serviceName: baseService.name,
    packageSessions,
    extraSessions,
    addOnItems,
    addOnAmountInr,
    bookingCount: bookings.length,
    totalAmountInr: pricing.totalAmountInr,
    invoiceItems: [
      {
        serviceName: `${baseService.name}${hydrogenBookings.length > 1 ? ` (${hydrogenBookings.length} sessions)` : ''}`,
        bookingDate: hydrogenBookings[0]?.bookingDate || '',
        bookingTime: hydrogenBookings[0]?.bookingTime || '',
        amountInr: Number(pricing.totalAmountInr || 0) - addOnAmountInr,
      },
      ...addOnLineItems,
    ].filter((item) => Number(item.amountInr || 0) > 0),
    ...pricing.summary,
  };
}

function buildAddOnOnlyPaymentSummary(bookings, user) {
  const orderedBookings = Array.isArray(bookings) ? bookings.filter(Boolean) : [];
  if (!orderedBookings.length) {
    throw new Error('No payable add-ons found.');
  }

  const baseBooking = orderedBookings.find((entry) => {
    const service = getServiceByName(entry.serviceName);
    return String(service?.category || '').toUpperCase() !== 'HYDROGEN SESSION';
  }) || null;
  const addOnBookings = baseBooking
    ? orderedBookings.filter((entry) => entry !== baseBooking)
    : orderedBookings.filter((entry) => {
        const service = getServiceByName(entry.serviceName);
        const category = String(service?.category || '').toUpperCase();
        return isAddOnService(service) || category === 'HYDROGEN SESSION';
      });
  if (!addOnBookings.length && !baseBooking) {
    throw new Error('No payable add-ons found.');
  }

  const addOnItems = addOnBookings.map((entry) => {
    const service = getServiceByName(entry.serviceName);
    return {
      bookingId: entry.id,
      serviceName: entry.serviceName,
      amountInr: Number(getEffectiveServicePriceInr(service, user) || 0),
      bookingDate: entry.bookingDate,
      bookingTime: entry.bookingTime,
    };
  });
  const addOnAmountInr = addOnItems.reduce((sum, item) => sum + Number(item.amountInr || 0), 0);
  const baseAmountInr = baseBooking ? Number(getEffectiveServicePriceInr(getServiceByName(baseBooking.serviceName), user) || 0) : 0;
  const totalAmountInr = baseAmountInr + addOnAmountInr;

  if (baseBooking) {
    const baseService = getServiceByName(baseBooking.serviceName);
    return {
      serviceName: baseService?.name || baseBooking.serviceName || 'Booking',
      addOnItems,
      addOnAmountInr,
      bookingCount: orderedBookings.length,
      totalAmountInr,
      amountInr: totalAmountInr,
      invoiceItems: [
        {
          serviceName: baseService?.name || baseBooking.serviceName || 'Booking',
          bookingDate: baseBooking.bookingDate || '',
          bookingTime: baseBooking.bookingTime || '',
          amountInr: baseAmountInr,
        },
        ...addOnItems.map((item) => ({
          serviceName: item.serviceName,
          bookingDate: item.bookingDate,
          bookingTime: item.bookingTime,
          amountInr: Number(item.amountInr || 0),
        })),
      ].filter((item) => Number(item.amountInr || 0) > 0),
    };
  }

  return {
    serviceName: addOnItems.length === 1 ? addOnItems[0].serviceName : 'IV Add-ons',
    addOnItems,
    addOnAmountInr,
    bookingCount: addOnBookings.length,
    totalAmountInr: addOnAmountInr,
    amountInr: addOnAmountInr,
    invoiceItems: addOnItems.map((item) => ({
      serviceName: item.serviceName,
      bookingDate: item.bookingDate,
      bookingTime: item.bookingTime,
      amountInr: Number(item.amountInr || 0),
    })),
  };
}

function getMemberHydrogenSingleSessionPriceInr(user) {
  const singleSessionService =
    SERVICE_CATALOG.find(
      (item) =>
        String(item.category || '').toUpperCase() === 'HYDROGEN SESSION' &&
        getHydrogenSessionCountFromServiceName(item.name) === 1
    ) || null;
  const amountInr = Number(
    singleSessionService?.memberPriceInr ??
      singleSessionService?.priceInr ??
      singleSessionService?.nonMemberPriceInr ??
      0
  );
  return applyPhoneDiscount(amountInr, user?.mobile || '');
}

function groupInvoiceItemsByService(items) {
  const byName = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const serviceName = String(item?.serviceName || '').trim();
    const amountInr = Math.max(0, Number(item?.amountInr || 0));
    if (!serviceName || amountInr <= 0) continue;
    if (!byName.has(serviceName)) {
      byName.set(serviceName, {
        serviceName,
        quantity: 0,
        bookingDate: item.bookingDate || '',
        bookingTime: item.bookingTime || '',
        amountInr: 0,
      });
    }
    const current = byName.get(serviceName);
    current.quantity += Math.max(1, Number(item.quantity || 1));
    current.amountInr += amountInr;
    if (!current.bookingDate && item.bookingDate) current.bookingDate = item.bookingDate;
    if (!current.bookingTime && item.bookingTime) current.bookingTime = item.bookingTime;
  }
  return Array.from(byName.values());
}

function buildStoredPaidInvoiceWeights(activeBookings, user) {
  const bookings = Array.isArray(activeBookings) ? activeBookings.filter(Boolean) : [];
  const hydrogenBookings = bookings.filter((entry) => {
    const service = getServiceByName(entry.serviceName);
    return String(service?.category || '').toUpperCase() === 'HYDROGEN SESSION';
  });
  const nonHydrogenBookings = bookings.filter((entry) => {
    const service = getServiceByName(entry.serviceName);
    return String(service?.category || '').toUpperCase() !== 'HYDROGEN SESSION';
  });
  const items = [];

  if (hydrogenBookings.length) {
    const baseBooking = hydrogenBookings[0];
    const baseService = getServiceByName(baseBooking.serviceName);
    const singleSessionService =
      SERVICE_CATALOG.find(
        (item) =>
          String(item.category || '').toUpperCase() === 'HYDROGEN SESSION' &&
          getHydrogenSessionCountFromServiceName(item.name) === 1
      ) || baseService;
    const packageSessions = Math.max(1, getHydrogenSessionCountFromServiceName(baseService?.name || baseBooking.serviceName));
    const extraSessions = Math.max(0, hydrogenBookings.length - packageSessions);
    const isTopUpGroup = hydrogenBookings.some((entry) => {
      const reference = String(entry.paymentReference || '').trim().toLowerCase();
      return reference === 'buy_extra' || Number(entry.isTopUpSession || 0) === 1;
    });
    const chargeableHydrogenBookings = hydrogenBookings.filter(
      (entry) => String(entry.paymentReference || '').trim().toLowerCase() !== 'membership'
    );
    let hydrogenAmountInr = 0;
    let hydrogenQuantity = hydrogenBookings.length;

    if (isTopUpGroup) {
      hydrogenAmountInr =
        Number(getEffectiveServicePriceInr(singleSessionService, user) || 0) * Math.max(1, chargeableHydrogenBookings.length);
      hydrogenQuantity = Math.max(1, chargeableHydrogenBookings.length);
    } else if (isMembershipActiveForUser(user)) {
      hydrogenAmountInr =
        Number(getMemberHydrogenSingleSessionPriceInr(user) || 0) * Math.max(0, chargeableHydrogenBookings.length);
      hydrogenQuantity = Math.max(1, chargeableHydrogenBookings.length);
    } else {
      hydrogenAmountInr =
        Number(getEffectiveServicePriceInr(baseService, user) || 0) +
        Number(getEffectiveServicePriceInr(singleSessionService, user) || 0) * extraSessions;
    }

    if (hydrogenAmountInr > 0) {
      const paidSessionsLabel =
        isMembershipActiveForUser(user) && chargeableHydrogenBookings.length !== hydrogenBookings.length
          ? `${chargeableHydrogenBookings.length} paid sessions`
          : `${hydrogenBookings.length} sessions`;
      items.push({
        serviceName:
          hydrogenBookings.length > 1
            ? `${baseService?.name || baseBooking.serviceName || 'Hydrogen Session'} (${paidSessionsLabel})`
            : baseService?.name || baseBooking.serviceName || 'Hydrogen Session',
        quantity: hydrogenQuantity,
        bookingDate: chargeableHydrogenBookings[0]?.bookingDate || baseBooking.bookingDate || '',
        bookingTime: chargeableHydrogenBookings[0]?.bookingTime || baseBooking.bookingTime || '',
        amountInr: hydrogenAmountInr,
      });
    }
  }

  for (const booking of nonHydrogenBookings) {
    const service = getServiceByName(booking.serviceName);
    if (!service || service.membershipOnly) continue;
    const paymentReference = String(booking.paymentReference || '').trim().toLowerCase();
    if (paymentReference === 'membership') continue;
    items.push({
      serviceName: service.name || booking.serviceName,
      quantity: 1,
      bookingDate: booking.bookingDate || '',
      bookingTime: booking.bookingTime || '',
      amountInr: Number(getEffectiveServicePriceInr(service, user) || 0),
    });
  }

  if (items.length) return groupInvoiceItemsByService(items);

  return groupInvoiceItemsByService(
    bookings.map((booking) => ({
      serviceName: booking.serviceName || 'Booking',
      quantity: 1,
      bookingDate: booking.bookingDate || '',
      bookingTime: booking.bookingTime || '',
      amountInr: 1,
    }))
  );
}

function buildPaidBookingInvoiceSummaryFromStoredAmounts(activeBookings, user) {
  const paidBookings = (Array.isArray(activeBookings) ? activeBookings : []).filter(
    (entry) => String(entry?.paymentStatus || '').trim().toLowerCase() === 'paid'
  );
  if (!paidBookings.length || paidBookings.length !== activeBookings.length) return null;
  const storedPaidAmountPaise = paidBookings.reduce(
    (sum, entry) => sum + Math.max(0, Math.round(Number(entry?.paidAmountPaise || 0))),
    0
  );
  if (storedPaidAmountPaise <= 0) return null;

  const totalAmountInr = storedPaidAmountPaise / 100;
  const breakdown = getGstBreakdownForAmountInr(totalAmountInr, { fromGross: true });
  const discountMeta = getPaidBookingDiscountMeta(paidBookings);
  const discountAmountInr = Math.max(0, Number(discountMeta.discountAmountInr || 0));
  const taxableAmountInr = breakdown.subtotalAmountInr;
  const subtotalAmountInr = taxableAmountInr + discountAmountInr;
  const weightedItems = buildStoredPaidInvoiceWeights(paidBookings, user);
  const weightTotal = weightedItems.reduce((sum, item) => sum + Math.max(0, Number(item.amountInr || 0)), 0);
  let runningSubtotal = 0;
  const invoiceItems = weightedItems.map((item, index) => {
    const amountInr =
      index === weightedItems.length - 1
        ? Math.max(0, subtotalAmountInr - runningSubtotal)
        : Math.max(0, Math.round((Math.max(0, Number(item.amountInr || 0)) / Math.max(1, weightTotal)) * subtotalAmountInr));
    runningSubtotal += amountInr;
    return {
      serviceName: item.serviceName,
      quantity: Math.max(1, Number(item.quantity || 1)),
      bookingDate: item.bookingDate || '',
      bookingTime: item.bookingTime || '',
      amountInr,
    };
  }).filter((item) => Number(item.amountInr || 0) > 0);

  return {
    serviceName: invoiceItems.length === 1 ? invoiceItems[0].serviceName : 'Booking',
    totalAmountInr,
    payableAmountInr: totalAmountInr,
    amountInr: totalAmountInr,
    subtotalAmountInr,
    taxableAmountInr,
    gstAmountInr: breakdown.gstAmountInr,
    gstRatePercent: GST_RATE_PERCENT,
    gstIncluded: true,
    bookingCount: paidBookings.length,
    discountAmountInr,
    couponCode: discountMeta.couponCode,
    invoiceItems,
  };
}

function buildBookingInvoiceSummary(bookings, user) {
  const activeBookings = (Array.isArray(bookings) ? bookings : []).filter(
    (entry) => String(entry?.status || '').toLowerCase() !== 'cancelled'
  );
  if (!activeBookings.length) {
    return { serviceName: 'Booking', totalAmountInr: 0, amountInr: 0, bookingCount: 0 };
  }

  const storedPaidSummary = buildPaidBookingInvoiceSummaryFromStoredAmounts(activeBookings, user);
  if (storedPaidSummary) return storedPaidSummary;

  const hydrogenBookings = activeBookings.filter((entry) => {
    const service = getServiceByName(entry.serviceName);
    return String(service?.category || '').toUpperCase() === 'HYDROGEN SESSION';
  });

  if (hydrogenBookings.length) {
    const hasNonHydrogenBooking = activeBookings.some((entry) => {
      const service = getServiceByName(entry.serviceName);
      return String(service?.category || '').toUpperCase() !== 'HYDROGEN SESSION';
    });
    if (hasNonHydrogenBooking) {
      const orderedBookings = [...activeBookings].sort((a, b) =>
        `${a.bookingDate || ''}T${a.bookingTime || ''}`.localeCompare(`${b.bookingDate || ''}T${b.bookingTime || ''}`)
      );
      const primaryService = getServiceByName(orderedBookings[0]?.serviceName);
      const primaryCategory = String(primaryService?.category || '').toUpperCase();
      return primaryCategory === 'HYDROGEN SESSION'
        ? buildHydrogenGroupPaymentSummary(orderedBookings, user)
        : buildAddOnOnlyPaymentSummary(orderedBookings, user);
    }

    const hasMembershipPricingReference = hydrogenBookings.some((entry) => {
      const ref = String(entry.paymentReference || '').trim().toLowerCase();
      return ref === 'membership' || ref === 'buy_extra';
    });

    if (!hasMembershipPricingReference) {
      return buildHydrogenGroupPaymentSummary(activeBookings, user);
    }

    const baseService = getServiceByName(hydrogenBookings[0].serviceName);
    const addOnBookings = activeBookings.filter((entry) => isAddOnService(getServiceByName(entry.serviceName)));
    const addOnItems = addOnBookings.map((entry) => ({
      serviceName: entry.serviceName,
      bookingDate: entry.bookingDate,
      bookingTime: entry.bookingTime,
      amountInr: Number(getEffectiveServicePriceInr(getServiceByName(entry.serviceName), user) || 0),
    }));
    const addOnAmountInr = addOnItems.reduce((sum, entry) => sum + Number(entry.amountInr || 0), 0);
    const chargeableHydrogenSessions = hydrogenBookings.filter(
      (entry) => String(entry.paymentReference || '').trim().toLowerCase() !== 'membership'
    ).length;
    const memberSessionPriceInr = getMemberHydrogenSingleSessionPriceInr(user);
    const hydrogenAmountInr = chargeableHydrogenSessions * Number(memberSessionPriceInr || 0);

    return {
      serviceName: baseService?.name || hydrogenBookings[0].serviceName || 'Hydrogen Session',
      bookingCount: activeBookings.length,
      totalSessions: hydrogenBookings.length,
      freeSessionsApplied: Math.max(0, hydrogenBookings.length - chargeableHydrogenSessions),
      chargeableHydrogenSessions,
      memberSessionPriceInr,
      addOnAmountInr,
      totalAmountInr: hydrogenAmountInr + addOnAmountInr,
      amountInr: hydrogenAmountInr + addOnAmountInr,
      invoiceItems: [
        {
          serviceName:
            chargeableHydrogenSessions > 1
              ? `${baseService?.name || hydrogenBookings[0].serviceName || 'Hydrogen Session'} (${chargeableHydrogenSessions} paid sessions)`
              : baseService?.name || hydrogenBookings[0].serviceName || 'Hydrogen Session',
          bookingDate: hydrogenBookings[0]?.bookingDate || '',
          bookingTime: hydrogenBookings[0]?.bookingTime || '',
          amountInr: hydrogenAmountInr,
        },
        ...addOnItems,
      ].filter((item) => Number(item.amountInr || 0) > 0),
    };
  }

  const booking = activeBookings[0];
  const service = getServiceByName(booking.serviceName);
  const paymentReference = String(booking.paymentReference || '').trim().toLowerCase();
  const amountInr = paymentReference === 'membership' ? 0 : Number(getEffectiveServicePriceInr(service, user) || 0);
  return {
    serviceName: booking.serviceName,
    amountInr,
    totalAmountInr: amountInr,
    bookingCount: 1,
    invoiceItems: [
      {
        serviceName: booking.serviceName,
        bookingDate: booking.bookingDate,
        bookingTime: booking.bookingTime,
        amountInr,
      },
    ].filter((item) => Number(item.amountInr || 0) > 0),
  };
}

function getPayableUserBookings(userId) {
  const rows = db
    .prepare(
      `SELECT id,
              user_id AS userId,
              booking_group_id AS bookingGroupId,
              service_name AS serviceName,
              booking_date AS bookingDate,
              booking_time AS bookingTime,
              status,
              payment_status AS paymentStatus,
              payment_reference AS paymentReference,
              created_at AS createdAt
       FROM bookings
       WHERE user_id = ?
         AND status <> 'cancelled'
         AND payment_status <> 'paid'
       ORDER BY booking_date, booking_time, id`
    )
    .all(userId);

  return rows.filter((entry) => {
    if (isHoldExpiredBooking(entry)) return false;
    const service = getServiceByName(entry.serviceName);
    return service && !service.membershipOnly;
  });
}

function buildAggregatePaymentSummary(bookings, user) {
  if (!Array.isArray(bookings) || !bookings.length) {
    throw new Error('No bookings available for payment.');
  }

  const byKey = new Map();
  for (const booking of bookings) {
    const key = booking.bookingGroupId || `single_${booking.id}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(booking);
  }

  const units = [];
  let totalAmountInr = 0;
  for (const [groupKey, entries] of byKey.entries()) {
    const orderedEntries = [...entries].sort((a, b) =>
      `${a.bookingDate || ''}T${a.bookingTime || ''}`.localeCompare(`${b.bookingDate || ''}T${b.bookingTime || ''}`)
    );
    const primaryService = getServiceByName(orderedEntries[0]?.serviceName);
    const primaryCategory = String(primaryService?.category || '').toUpperCase();
    const hydrogenEntries = entries.filter((entry) => {
      const service = getServiceByName(entry.serviceName);
      return String(service?.category || '').toUpperCase() === 'HYDROGEN SESSION';
    });
    const hasNonHydrogenEntry = entries.some((entry) => {
      const service = getServiceByName(entry.serviceName);
      return String(service?.category || '').toUpperCase() !== 'HYDROGEN SESSION';
    });

    if (hydrogenEntries.length && hasNonHydrogenEntry) {
      const summary =
        primaryCategory === 'HYDROGEN SESSION'
          ? buildHydrogenGroupPaymentSummary(orderedEntries, user)
          : buildAddOnOnlyPaymentSummary(orderedEntries, user);
      units.push({
        type: primaryCategory === 'HYDROGEN SESSION' ? 'hydrogen_package' : 'hydrogen_add_on',
        key: groupKey,
        label: summary.serviceName,
        amountInr: Number(summary.totalAmountInr || 0),
        bookingCount: Number(summary.bookingCount || orderedEntries.length),
      });
      totalAmountInr += Number(summary.totalAmountInr || 0);
      continue;
    }

    if (groupKey.startsWith('hydrogen_') || hydrogenEntries.length) {
      if (!hydrogenEntries.length && entries.every((entry) => isAddOnService(getServiceByName(entry.serviceName)))) {
        const summary = buildAddOnOnlyPaymentSummary(entries, user);
        units.push({
          type: 'hydrogen_add_on',
          key: groupKey,
          label: summary.serviceName,
          amountInr: Number(summary.totalAmountInr || 0),
          bookingCount: Number(summary.bookingCount || entries.length),
        });
        totalAmountInr += Number(summary.totalAmountInr || 0);
        continue;
      }
      const groupEntries =
        groupKey.startsWith('hydrogen_')
          ? db
              .prepare(
                `SELECT id,
                        user_id AS userId,
                        booking_group_id AS bookingGroupId,
                        service_name AS serviceName,
                        booking_date AS bookingDate,
                        booking_time AS bookingTime,
                        status,
                        payment_status AS paymentStatus,
                        payment_reference AS paymentReference,
                        created_at AS createdAt
                 FROM bookings
                 WHERE booking_group_id = ?
                   AND status <> 'cancelled'
                 ORDER BY booking_date, booking_time, id`
              )
              .all(groupKey)
          : entries;
      const summary = buildHydrogenGroupPaymentSummary(groupEntries.length ? groupEntries : entries, user);
      units.push({
        type: 'hydrogen_package',
        key: groupKey,
        label: summary.serviceName,
        amountInr: Number(summary.totalAmountInr || 0),
        bookingCount: Number(summary.bookingCount || entries.length),
      });
      totalAmountInr += Number(summary.totalAmountInr || 0);
      continue;
    }

    const booking = entries[0];
    const service = getServiceByName(booking.serviceName);
    if (!service || service.membershipOnly) continue;
    const amountInr = Number(getEffectiveServicePriceInr(service, user) || 0);
    units.push({
      type: 'single',
      key: groupKey,
      label: booking.serviceName,
      amountInr,
      bookingCount: 1,
    });
    totalAmountInr += amountInr;
  }

  return {
    unitCount: units.length,
    bookingCount: bookings.length,
    totalAmountInr,
    units,
  };
}

function getSingleBookingCouponBasePaise(paymentSummary) {
  const units = Array.isArray(paymentSummary?.units) ? paymentSummary.units : [];
  const firstPaidUnit = units.find((unit) => Number(unit?.amountInr || 0) > 0);
  return Math.round(Number(firstPaidUnit?.amountInr || 0) * 100);
}

function applyOneUseAdminPhoneDiscountToSummary(bookings, user, summary) {
  const discountPercent = getDiscountPercentForPhone(user?.mobile || '');
  if (discountPercent <= 0 || !Array.isArray(bookings) || !bookings.length) return summary;

  const baseUser = { ...user, mobile: '' };
  let baseSummary;
  try {
    baseSummary = buildAggregatePaymentSummary(bookings, baseUser);
  } catch {
    return summary;
  }

  const baseUnits = Array.isArray(baseSummary.units) ? baseSummary.units : [];
  const firstPaidUnitIndex = baseUnits.findIndex((unit) => Number(unit?.amountInr || 0) > 0);
  if (firstPaidUnitIndex < 0) return summary;

  const nextUnits = baseUnits.map((unit, index) => {
    if (index !== firstPaidUnitIndex) return unit;
    const baseAmountInr = Number(unit.amountInr || 0);
    return {
      ...unit,
      amountInr: Math.max(0, Math.round(baseAmountInr * (1 - discountPercent / 100))),
    };
  });
  const totalAmountInr = nextUnits.reduce((sum, unit) => sum + Number(unit.amountInr || 0), 0);
  return {
    ...baseSummary,
    units: nextUnits,
    totalAmountInr,
    oneUseDiscountPercent: discountPercent,
  };
}

async function getRazorpayPaymentMethod(paymentId) {
  const id = String(paymentId || '').trim();
  if (!id || !razorpay?.payments?.fetch) return '';

  try {
    const payment = await razorpay.payments.fetch(id);
    return String(payment?.method || '').trim().toLowerCase();
  } catch (error) {
    console.warn('Unable to fetch Razorpay payment method:', error?.message || error);
    return '';
  }
}

function splitAmountPaise(totalAmountPaise, itemCount) {
  const count = Math.max(0, Number(itemCount || 0));
  const total = Math.max(0, Math.round(Number(totalAmountPaise || 0)));
  if (!count) return [];
  const base = Math.floor(total / count);
  let remainder = total - base * count;
  return Array.from({ length: count }, () => {
    const value = base + (remainder > 0 ? 1 : 0);
    remainder -= 1;
    return value;
  });
}

function setPaymentAmountForBookingIds(bookingIds, totalAmountPaise) {
  const ids = (Array.isArray(bookingIds) ? bookingIds : [])
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0);
  if (!ids.length) return;
  const amounts = splitAmountPaise(totalAmountPaise, ids.length);
  const update = db.prepare('UPDATE bookings SET paid_amount_paise = ? WHERE id = ?');
  const txn = db.transaction(() => {
    ids.forEach((id, index) => update.run(Number(amounts[index] || 0), id));
  });
  txn();
}

function setPaymentAmountForBookings(bookings, totalAmountPaise) {
  setPaymentAmountForBookingIds(
    (Array.isArray(bookings) ? bookings : []).map((entry) => entry?.id),
    totalAmountPaise
  );
}

function markBookingPaid(bookingId, paymentOrderId, paymentRef, paymentMethod = '', paidAmountPaise = null) {
  if (!Number.isInteger(Number(bookingId))) return;

  const booking = db
    .prepare('SELECT id, user_id AS userId FROM bookings WHERE id = ?')
    .get(Number(bookingId));
  const orderId = String(paymentOrderId || '');
  const paymentId = String(paymentRef || '');
  const method = String(paymentMethod || '').trim().toLowerCase();
  db.prepare(
    `UPDATE bookings
     SET payment_status = 'paid',
         paid_at = CASE WHEN paid_at IS NULL THEN datetime('now') ELSE paid_at END,
         payment_order_id = CASE WHEN ? <> '' THEN ? ELSE payment_order_id END,
         payment_reference = CASE WHEN ? <> '' THEN ? ELSE payment_reference END,
         payment_method = CASE WHEN ? <> '' THEN ? ELSE payment_method END,
         paid_amount_paise = CASE WHEN ? IS NOT NULL THEN ? ELSE paid_amount_paise END,
         status = CASE WHEN status = 'pending' THEN 'booked' ELSE status END
     WHERE id = ?`
  ).run(orderId, orderId, paymentId, paymentId, method, method, paidAmountPaise, paidAmountPaise, Number(bookingId));
  if (booking) {
    consumeAdminDiscountForBooking(booking.userId, booking.id);
    void sendWhatsAppBookingConfirmation(booking.id).then((result) => {
      if (!result?.ok) {
        console.warn('[WhatsApp] Booking confirmation notice:', result?.message);
      }
    }).catch((err) => {
      console.error('[WhatsApp] Booking confirmation error:', err?.message || err);
    });
    void sendBookingConfirmationEmail(booking.id).catch((err) => {
      console.error('[Email] Booking confirmation error:', err?.message || err);
    });
  }
}

function getHistoricalBookingAmountPaise(booking) {
  if (!booking) return 0;
  const paymentReference = String(booking.paymentReference || '').trim().toLowerCase();
  if (paymentReference === 'membership') return 0;
  const service = getServiceByName(booking.serviceName);
  if (!service) return 0;
  const category = String(service.category || '').toUpperCase();
  if (category === 'HYDROGEN SESSION') {
    if (paymentReference === 'buy_extra' || Number(booking.isTopUpSession || 0) === 1) {
      const singleSessionService =
        SERVICE_CATALOG.find(
          (item) =>
            String(item.category || '').toUpperCase() === 'HYDROGEN SESSION' &&
            getHydrogenSessionCountFromServiceName(item.name) === 1
        ) || service;
      return Math.round(Number(singleSessionService.memberPriceInr || singleSessionService.priceInr || 0) * 100);
    }
    return Math.round(Number(service.nonMemberPriceInr || service.priceInr || 0) * 100);
  }
  return Math.round(Number(service.priceInr || 0) * 100);
}

function backfillPaidBookingAmounts() {
  if (!hasColumn('bookings', 'paid_amount_paise')) return;
  const rows = db
    .prepare(
      `SELECT id,
              booking_group_id AS bookingGroupId,
              service_name AS serviceName,
              payment_reference AS paymentReference,
              is_topup_session AS isTopUpSession,
              notes
       FROM bookings
       WHERE payment_status = 'paid'
         AND (paid_amount_paise IS NULL OR paid_amount_paise < 0)`
    )
    .all();
  if (!rows.length) return;
  const byGroup = new Map();
  for (const row of rows) {
    const key = row.bookingGroupId || `single:${row.id}`;
    if (!byGroup.has(key)) byGroup.set(key, []);
    byGroup.get(key).push(row);
  }
  const updates = [];
  for (const entries of byGroup.values()) {
    const hydrogenEntries = entries.filter((entry) => {
      const service = getServiceByName(entry.serviceName);
      return String(service?.category || '').toUpperCase() === 'HYDROGEN SESSION';
    });
    if (hydrogenEntries.length > 1) {
      const firstHydrogen = hydrogenEntries[0];
      const firstService = getServiceByName(firstHydrogen.serviceName);
      const isTopUpGroup = hydrogenEntries.some(
        (entry) =>
          String(entry.paymentReference || '').trim().toLowerCase() === 'buy_extra' ||
          Number(entry.isTopUpSession || 0) === 1
      );
      let hydrogenTotalPaise = 0;
      if (isTopUpGroup) {
        hydrogenTotalPaise = hydrogenEntries.reduce((sum, entry) => sum + getHistoricalBookingAmountPaise(entry), 0);
      } else {
        const packageSessions = getHydrogenSessionCountFromServiceName(firstService?.name || firstHydrogen.serviceName);
        const extraSessions = Math.max(0, hydrogenEntries.length - packageSessions);
        const singleSessionService =
          SERVICE_CATALOG.find(
            (item) =>
              String(item.category || '').toUpperCase() === 'HYDROGEN SESSION' &&
              getHydrogenSessionCountFromServiceName(item.name) === 1
          ) || firstService;
        hydrogenTotalPaise =
          Math.round(Number(firstService?.nonMemberPriceInr || firstService?.priceInr || 0) * 100) +
          extraSessions * Math.round(Number(singleSessionService?.nonMemberPriceInr || singleSessionService?.priceInr || 0) * 100);
      }
      const split = splitAmountPaise(hydrogenTotalPaise, hydrogenEntries.length);
      hydrogenEntries.forEach((entry, index) => updates.push({ id: entry.id, amountPaise: split[index] || 0 }));
      entries
        .filter((entry) => !hydrogenEntries.some((hydrogenEntry) => hydrogenEntry.id === entry.id))
        .forEach((entry) => updates.push({ id: entry.id, amountPaise: getHistoricalBookingAmountPaise(entry) }));
      continue;
    }
    entries.forEach((entry) => updates.push({ id: entry.id, amountPaise: getHistoricalBookingAmountPaise(entry) }));
  }
  const update = db.prepare('UPDATE bookings SET paid_amount_paise = ? WHERE id = ?');
  const txn = db.transaction((items) => {
    for (const row of items) {
      update.run(row.amountPaise, row.id);
    }
  });
  txn(updates);
}

const USER_PROFILE_SELECT = `SELECT id, name, email, role, age, gender, mobile, avatar_url AS avatarUrl,
        membership_status AS membershipStatus, membership_plan AS membershipPlan,
        membership_started_at AS membershipStartedAt, membership_expires_at AS membershipExpiresAt,
        membership_people_count AS membershipPeopleCount, membership_subscription_id AS membershipSubscriptionId
 FROM users`;

function getMembershipSubscriptionId(ownerUserId) {
  return Number.isInteger(Number(ownerUserId)) ? `membership:${Number(ownerUserId)}` : '';
}

function getUserProfileById(userId) {
  if (!Number.isInteger(Number(userId))) return null;
  return db.prepare(`${USER_PROFILE_SELECT} WHERE id = ?`).get(Number(userId));
}

function getUserProfileByEmail(email) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail) return null;
  return db.prepare(`${USER_PROFILE_SELECT} WHERE email = ?`).get(normalizedEmail);
}

function refreshMembershipSubscriptionStates() {
  db.prepare(
    `UPDATE membership_subscriptions
     SET status = CASE
       WHEN datetime(expires_at) <= datetime('now') THEN 'expired'
       ELSE 'active'
     END,
         updated_at = datetime('now')`
  ).run();
}

function getMembershipSubscriptionById(subscriptionId) {
  const normalizedId = String(subscriptionId || '').trim();
  if (!normalizedId) return null;
  refreshMembershipSubscriptionStates();
  return db
    .prepare(
      `SELECT subscription_id AS subscriptionId, owner_user_id AS ownerUserId, plan_id AS planId,
              people_count AS peopleCount, status, started_at AS startedAt, expires_at AS expiresAt
       FROM membership_subscriptions
       WHERE subscription_id = ?`
    )
    .get(normalizedId);
}

function isMembershipSubscriptionActive(subscription) {
  if (!subscription) return false;
  if (String(subscription.status || '').toLowerCase() !== 'active') return false;
  const expiresAt = subscription.expiresAt ? new Date(subscription.expiresAt).getTime() : NaN;
  return Number.isFinite(expiresAt) && expiresAt > Date.now();
}

function findMembershipMemberByEmail(email) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail) return null;
  refreshMembershipSubscriptionStates();
  return db
    .prepare(
      `SELECT mm.id, mm.subscription_id AS subscriptionId, mm.user_id AS userId, mm.email, mm.name, mm.place,
              mm.contact_number AS contactNumber, mm.is_registered AS isRegistered,
              ms.owner_user_id AS ownerUserId, ms.plan_id AS planId, ms.people_count AS peopleCount,
              ms.status, ms.started_at AS startedAt, ms.expires_at AS expiresAt
       FROM membership_subscription_members mm
       JOIN membership_subscriptions ms ON ms.subscription_id = mm.subscription_id
       WHERE mm.email = ?
       ORDER BY CASE WHEN ms.status = 'active' THEN 0 ELSE 1 END, datetime(ms.expires_at) DESC, mm.id DESC
       LIMIT 1`
    )
    .get(normalizedEmail);
}

function setUserMembershipState(userId, subscription) {
  if (!Number.isInteger(Number(userId))) return;
  if (subscription && isMembershipSubscriptionActive(subscription)) {
    db.prepare(
      `UPDATE users
       SET membership_status = 'active',
           membership_plan = ?,
           membership_started_at = ?,
           membership_expires_at = ?,
           membership_people_count = ?,
           membership_subscription_id = ?
       WHERE id = ?`
    ).run(
      String(subscription.planId || ''),
      subscription.startedAt || null,
      subscription.expiresAt || null,
      Number(subscription.peopleCount || 1),
      String(subscription.subscriptionId || ''),
      Number(userId)
    );
    return;
  }

  db.prepare(
    `UPDATE users
     SET membership_status = 'inactive',
         membership_plan = NULL,
         membership_started_at = NULL,
         membership_expires_at = NULL,
         membership_people_count = NULL,
         membership_subscription_id = NULL
     WHERE id = ?`
  ).run(Number(userId));
}

function syncMembershipStatusForSubscription(subscriptionId) {
  const subscription = getMembershipSubscriptionById(subscriptionId);
  const members = db
    .prepare(
      `SELECT user_id AS userId
       FROM membership_subscription_members
       WHERE subscription_id = ?
         AND user_id IS NOT NULL`
    )
    .all(String(subscriptionId || ''));

  members.forEach((member) => {
    if (Number.isInteger(Number(member.userId))) {
      setUserMembershipState(member.userId, subscription);
    }
  });
}

function syncMembershipForUser({ userId, email } = {}) {
  const numericUserId = Number(userId);
  let user = Number.isInteger(numericUserId) ? getUserProfileById(numericUserId) : null;
  const normalizedEmail = String(email || user?.email || '').trim().toLowerCase();
  if (!user && normalizedEmail) {
    user = getUserProfileByEmail(normalizedEmail);
  }
  if (!user) return null;

  const linkedMember = findMembershipMemberByEmail(normalizedEmail);
  if (!linkedMember) {
    if (user.membershipSubscriptionId) {
      setUserMembershipState(user.id, null);
    }
    return getUserProfileById(user.id);
  }

  if (!linkedMember.userId || Number(linkedMember.userId) !== Number(user.id) || Number(linkedMember.isRegistered) !== 1) {
    db.prepare(
      `UPDATE membership_subscription_members
       SET user_id = ?, is_registered = 1, updated_at = datetime('now')
       WHERE id = ?`
    ).run(Number(user.id), Number(linkedMember.id));
  }

  setUserMembershipState(user.id, linkedMember);
  return getUserProfileById(user.id);
}

function validateSubscriptionMemberConflicts(subscriptionId, members) {
  for (const member of Array.isArray(members) ? members : []) {
    const existing = db
      .prepare(
        `SELECT mm.email, mm.subscription_id AS subscriptionId
         FROM membership_subscription_members mm
         JOIN membership_subscriptions ms ON ms.subscription_id = mm.subscription_id
         WHERE mm.email = ?
           AND mm.subscription_id <> ?
           AND ms.status = 'active'
           AND datetime(ms.expires_at) > datetime('now')
         LIMIT 1`
      )
      .get(String(member?.email || '').trim().toLowerCase(), String(subscriptionId || ''));

    if (existing) {
      return {
        error: `${member.email} is already linked to another active subscription. Remove it there before reusing it here.`,
      };
    }
  }

  return { ok: true };
}

function saveMembershipSubscriptionMembers({ ownerUserId, subscriptionId, planId, peopleCount, startedAt, expiresAt, members }) {
  const normalizedSubscriptionId = String(subscriptionId || '').trim();
  if (!normalizedSubscriptionId) {
    return { error: 'Missing subscription id.' };
  }

  const conflict = validateSubscriptionMemberConflicts(normalizedSubscriptionId, members);
  if (conflict.error) return conflict;

  db.prepare(
    `INSERT INTO membership_subscriptions (
      subscription_id, owner_user_id, plan_id, people_count, status, started_at, expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'active', ?, ?, datetime('now'), datetime('now'))
    ON CONFLICT(subscription_id) DO UPDATE SET
      owner_user_id = excluded.owner_user_id,
      plan_id = excluded.plan_id,
      people_count = excluded.people_count,
      status = 'active',
      started_at = excluded.started_at,
      expires_at = excluded.expires_at,
      updated_at = datetime('now')`
  ).run(
    normalizedSubscriptionId,
    Number(ownerUserId),
    String(planId || ''),
    Number(peopleCount || 1),
    startedAt || null,
    expiresAt || null
  );

  const previousMembers = db
    .prepare(
      `SELECT DISTINCT user_id AS userId
       FROM membership_subscription_members
       WHERE subscription_id = ?
         AND user_id IS NOT NULL`
    )
    .all(normalizedSubscriptionId);

  db.prepare('DELETE FROM membership_subscription_members WHERE subscription_id = ?').run(normalizedSubscriptionId);

  const insertMember = db.prepare(
    `INSERT INTO membership_subscription_members (
      subscription_id, user_id, email, name, place, contact_number, is_registered, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`
  );

  for (const member of members) {
    const matchedUser = getUserByEmail(member.email);
    const userId = Number(matchedUser?.id || 0) || null;
    const isRegistered = userId ? 1 : 0;
    insertMember.run(
      normalizedSubscriptionId,
      userId,
      String(member.email || '').trim().toLowerCase(),
      String(member.name || '').trim(),
      String(member.place || '').trim(),
      String(member.contactNumber || '').trim(),
      isRegistered
    );
  }

  syncMembershipStatusForSubscription(normalizedSubscriptionId);
  previousMembers.forEach((member) => {
    if (Number.isInteger(Number(member.userId))) {
      syncMembershipForUser({ userId: Number(member.userId) });
    }
  });
  return { ok: true };
}

function backfillMembershipSubscriptionsFromOrders() {
  const paidOrders = db
    .prepare(
      `SELECT mpo.order_id AS orderId, mpo.user_id AS userId, mpo.plan_id AS planId,
              mpo.people_count AS peopleCount, mpo.member_details_json AS memberDetailsJson,
              mpo.paid_at AS paidAt, mpo.created_at AS createdAt,
              u.email AS ownerEmail,
              u.membership_plan AS membershipPlan,
              u.membership_started_at AS membershipStartedAt,
              u.membership_expires_at AS membershipExpiresAt
       FROM membership_payment_orders mpo
       JOIN users u ON u.id = mpo.user_id
       WHERE mpo.status = 'paid'
       ORDER BY mpo.user_id ASC, datetime(COALESCE(mpo.paid_at, mpo.created_at)) DESC, mpo.created_at DESC`
    )
    .all();

  const processedOwners = new Set();
  for (const order of paidOrders) {
    const ownerUserId = Number(order.userId);
    if (!Number.isInteger(ownerUserId) || processedOwners.has(ownerUserId)) continue;
    processedOwners.add(ownerUserId);

    const subscriptionId = getMembershipSubscriptionId(ownerUserId);
    const existingMembers = db
      .prepare(
        `SELECT COUNT(1) AS count
         FROM membership_subscription_members
         WHERE subscription_id = ?`
      )
      .get(subscriptionId);
    if (Number(existingMembers?.count || 0) > 0) continue;

    let members = [];
    try {
      members = order.memberDetailsJson ? JSON.parse(order.memberDetailsJson) : [];
    } catch {
      members = [];
    }

    const expectedCount = Number(order.peopleCount || 1);
    const membersResult = normalizeMembershipMembers(members, expectedCount);
    if (membersResult.error) continue;

    const normalizedMembers = membersResult.data;
    const ownerEmail = String(order.ownerEmail || '').trim().toLowerCase();
    if (!normalizedMembers.some((member) => String(member.email || '').trim().toLowerCase() === ownerEmail)) {
      continue;
    }

    const startedAt = order.membershipStartedAt || order.paidAt || order.createdAt || new Date().toISOString();
    const planId =
      String(order.membershipPlan || '').trim() ||
      (String(order.planId || '').trim() === 'h2_add_person' ? 'h2_single' : String(order.planId || '').trim());
    const plan = MEMBERSHIP_PLANS.find((item) => item.id === planId) || MEMBERSHIP_PLANS.find((item) => item.id === 'h2_single');
    const expiresAt =
      order.membershipExpiresAt ||
      new Date(
        new Date(startedAt).getTime() + Number(plan?.validityDays || MEMBERSHIP_VALIDITY_DAYS) * 24 * 60 * 60 * 1000
      ).toISOString();

    saveMembershipSubscriptionMembers({
      ownerUserId,
      subscriptionId,
      planId,
      peopleCount: expectedCount,
      startedAt,
      expiresAt,
      members: normalizedMembers,
    });
  }
}

function configureGoogleOAuth() {
  passport.serializeUser((user, done) => {
    done(null, Number(user?.id));
  });

  passport.deserializeUser((id, done) => {
    try {
      const user = getUserProfileById(Number(id));
      done(null, user || false);
    } catch (error) {
      done(error);
    }
  });

  if (!GOOGLE_OAUTH_ENABLED) {
    return;
  }

  passport.use(
    new GoogleStrategy(
      {
        clientID: GOOGLE_CLIENT_ID,
        clientSecret: GOOGLE_CLIENT_SECRET,
        callbackURL: GOOGLE_CALLBACK_URL,
      },
      (_accessToken, _refreshToken, profile, done) => {
        try {
          const user = findOrCreateGoogleUser(profile);
          return done(null, user);
        } catch (error) {
          return done(error);
        }
      }
    )
  );
}

function ensureGoogleOAuthConfigured(_req, res, next) {
  if (GOOGLE_OAUTH_ENABLED) return next();
  return res.status(500).send('Google OAuth is not configured.');
}

function findOrCreateGoogleUser(profile) {
  const googleId = String(profile?.id || '').trim();
  const email = String(profile?.emails?.[0]?.value || '').trim().toLowerCase();
  const name = String(profile?.displayName || profile?.name?.givenName || email || 'User').trim();

  if (!googleId || !email) {
    throw new Error('Google profile did not include a usable id and email.');
  }

  const existingUser = getUserProfileByEmail(email);
  if (existingUser) {
    db.prepare('UPDATE users SET google_id = ? WHERE id = ?').run(googleId, Number(existingUser.id));
    const user = syncMembershipForUser({ userId: Number(existingUser.id), email }) || getUserProfileById(Number(existingUser.id));
    app.locals.merchGuestOrderSync?.(user);
    return user;
  }

  const result = db
    .prepare(
      `INSERT INTO users (name, email, google_id, password_hash, role, created_at)
       VALUES (?, ?, ?, '', 'user', datetime('now'))`
    )
    .run(name || 'User', email, googleId);

  const userId = Number(result.lastInsertRowid);
  const user = syncMembershipForUser({ userId, email }) || getUserProfileById(userId);
  app.locals.merchGuestOrderSync?.(user);
  return user;
}

function setAuthCookie(req, res, user) {
  return issueAuthSession(req, res, user);
}

function hashSessionToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function issueAuthSession(req, res, user) {
  const sessionId = crypto.randomUUID();
  const refreshToken = crypto.randomBytes(48).toString('base64url');
  const refreshExpiresAt = new Date(Date.now() + REFRESH_SESSION_TTL_MS).toISOString();
  db.prepare(
    `INSERT INTO auth_sessions (id, user_id, refresh_token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(sessionId, Number(user.id), hashSessionToken(refreshToken), refreshExpiresAt, new Date().toISOString());

  const token = jwt.sign(
    { sub: user.id, name: user.name, email: user.email, role: user.role },
    JWT_SECRET,
    { expiresIn: AUTH_SESSION_JWT_EXPIRES_IN, jwtid: sessionId, algorithm: 'HS256' }
  );

  res.cookie(TOKEN_COOKIE, token, {
    ...getAuthCookieOptions(req),
    maxAge: AUTH_SESSION_TTL_MS,
  });
  res.cookie(REFRESH_TOKEN_COOKIE, refreshToken, {
    ...getRefreshCookieOptions(req),
  });
  return token;
}

function getAuthCookieOptions(req) {
  const secure = shouldUseSecureAuthCookie(req);
  const useCrossSiteCookie = secure && FRONTEND_ORIGINS.length > 0;
  return {
    httpOnly: true,
    sameSite: useCrossSiteCookie ? 'none' : 'lax',
    secure,
    path: '/',
    maxAge: AUTH_SESSION_TTL_MS,
  };
}

function getRefreshCookieOptions(req) {
  return {
    ...getAuthCookieOptions(req),
    httpOnly: true,
    path: '/api/auth',
    maxAge: REFRESH_SESSION_TTL_MS,
  };
}

function getSessionCookieOptions() {
  const secureMode = AUTH_COOKIE_SECURE_MODE;
  const secure =
    secureMode === 'true' || secureMode === 'always'
      ? true
      : secureMode === 'false' || secureMode === 'never'
        ? false
        : IS_PRODUCTION
          ? 'auto'
          : false;
  const useCrossSiteCookie = (secure === true || secure === 'auto') && FRONTEND_ORIGINS.length > 0;
  return {
    httpOnly: true,
    sameSite: useCrossSiteCookie ? 'none' : 'lax',
    secure,
    path: '/',
  };
}

function shouldUseSecureAuthCookie(req) {
  if (AUTH_COOKIE_SECURE_MODE === 'true' || AUTH_COOKIE_SECURE_MODE === 'always') return true;
  if (AUTH_COOKIE_SECURE_MODE === 'false' || AUTH_COOKIE_SECURE_MODE === 'never') return false;
  if (!IS_PRODUCTION) return false;
  if (req?.secure) return true;
  const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return forwardedProto === 'https';
}

function requireAuth(req, res, next) {
  const authorizationHeader = String(req.headers.authorization || '').trim();
  const bearerToken = authorizationHeader.toLowerCase().startsWith('bearer ')
    ? authorizationHeader.slice(7).trim()
    : '';
  const tokens = [req.cookies[TOKEN_COOKIE], bearerToken]
    .map((token) => String(token || '').trim())
    .filter(Boolean);
  if (!tokens.length) return res.status(401).json({ message: 'unauthorized' });

  for (const token of tokens) {
    try {
      const payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
      if (payload?.jti) {
        const authSession = db.prepare(
          `SELECT id, expires_at AS expiresAt, revoked_at AS revokedAt
           FROM auth_sessions WHERE id = ?`
        ).get(String(payload.jti));
        if (!authSession || authSession.revokedAt || new Date(authSession.expiresAt).getTime() <= Date.now()) {
          continue;
        }
      }
      syncMembershipForUser({ userId: Number(payload.sub) });
      const user = getUserProfileById(Number(payload.sub));

      if (!user) continue;

      req.user = {
        id: Number(user.id),
        name: String(user.name),
        email: user.email ? String(user.email) : '',
        role: String(user.role || 'user'),
        age: user.age ?? null,
        gender: user.gender || '',
        mobile: user.mobile || '',
        avatarUrl: user.avatarUrl || '',
        membershipStatus: user.membershipStatus || 'inactive',
        membershipPlan: user.membershipPlan || '',
        membershipStartedAt: user.membershipStartedAt || null,
        membershipExpiresAt: user.membershipExpiresAt || null,
        membershipPeopleCount: user.membershipPeopleCount ?? null,
        membershipSubscriptionId: user.membershipSubscriptionId || null,
      };

      return next();
    } catch {
      // Try the next available auth source before rejecting the request.
    }
  }

  return res.status(401).json({ message: 'unauthorized' });
}

function resolveHydrogenPackAddOnSlot(reqBody, normalizedSlots, addOnSessionIndex, addOnService, user) {
  const fallbackSlot = normalizedSlots[addOnSessionIndex] || {};
  const bookingDate = String(reqBody?.addOnBookingDate || fallbackSlot.bookingDate || '').trim();
  const rawTime = String(reqBody?.addOnBookingTime || fallbackSlot.bookingTime || '').trim();
  const bookingTime = normalizeSlotStartTime(rawTime);
  const validation = validateBookingPayload(
    {
      serviceName: addOnService.name,
      bookingDate,
      bookingTime: bookingTime || rawTime,
      notes: '',
    },
    user
  );
  if (validation.error) {
    return { error: `Invalid add-on schedule: ${validation.error}` };
  }
  return {
    slot: {
      bookingDate: validation.data.bookingDate,
      bookingTime: validation.data.bookingTime,
    },
  };
}

function validateBookingPayload(body, user, options = {}) {
  if (!body || typeof body !== 'object') {
    return { error: 'invalid payload' };
  }

  const serviceName = String(body.serviceName || '').trim();
  const bookingDate = String(body.bookingDate || '').trim();
  const bookingTime = String(body.bookingTime || '').trim();
  const notes = String(body.notes || '').trim();
  const customerName = String(body.customerName || '').trim();

  if (customerName && !isValidPersonName(customerName)) {
    return { error: 'Customer name can only contain letters, spaces, and hyphens.' };
  }

  if (!serviceName || !bookingDate || !bookingTime) {
    return { error: 'serviceName, bookingDate, bookingTime are required' };
  }

  const service = getServiceByName(serviceName);
  if (!service) {
    return { error: 'Invalid service selected.' };
  }
  if (String(service.category || '').toUpperCase() === 'EXPERIENCE SESSION' && isMembershipActiveForUser(user)) {
    return { error: 'Demo hydrogen session is available only for non-members.' };
  }
  if (
    String(service.category || '').toUpperCase() === 'EXPERIENCE SESSION' &&
    hasUserUsedExperienceSession(user?.id, options.excludeExperienceBookingIds)
  ) {
    return { error: 'Demo hydrogen session can be attended only once.' };
  }

  if (service.membershipOnly && !isMembershipActiveForUser(user)) {
    return { error: '✨ An exclusive benefit for our members. Activate your membership to enjoy this service at no cost.' };
  }

  const selectedDate = new Date(`${bookingDate}T00:00:00`);
  if (Number.isNaN(selectedDate.getTime())) {
    return { error: 'bookingDate is invalid' };
  }

  if (String(service.category || '').toUpperCase() === 'HYDROGEN SESSION' && isMembershipActiveForUser(user)) {
    const startedAtMs = user?.membershipStartedAt ? new Date(user.membershipStartedAt).getTime() : NaN;
    const storedExpiresAtMs = user?.membershipExpiresAt ? new Date(user.membershipExpiresAt).getTime() : NaN;
    const effectiveExpiresAtMs = Number.isFinite(startedAtMs)
      ? startedAtMs + MEMBERSHIP_VALIDITY_DAYS * 24 * 60 * 60 * 1000
      : storedExpiresAtMs;
    if (Number.isFinite(effectiveExpiresAtMs)) {
      const expiryDateIso = new Date(effectiveExpiresAtMs).toISOString().slice(0, 10);
      if (bookingDate > expiryDateIso) {
        return { error: `Membership sessions can only be scheduled until ${expiryDateIso}.` };
      }
    }
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (selectedDate < today) {
    return { error: 'bookingDate cannot be in the past' };
  }

  const normalizedBookingTime = normalizeSlotStartTime(bookingTime);
  if (!normalizedBookingTime) {
    return { error: 'bookingTime must be one of the allowed 1-hour slots' };
  }

  if (isBookingSlotInPast(bookingDate, normalizedBookingTime)) {
    return { error: 'bookingTime cannot be in the past for the selected date' };
  }

  return {
    data: {
      serviceName: service.name,
      bookingDate,
      bookingTime: normalizedBookingTime,
      notes,
    },
  };
}

function isBookingSlotInPast(bookingDate, bookingTime) {
  const normalizedDate = String(bookingDate || '').trim();
  const normalizedTime = String(bookingTime || '').trim();
  if (!normalizedDate || !normalizedTime) return false;
  const slotDateTime = new Date(`${normalizedDate}T${normalizedTime}:00`);
  if (Number.isNaN(slotDateTime.getTime())) return false;
  return slotDateTime.getTime() < Date.now();
}

function normalizeMembershipMembers(rawMembers, expectedCount) {
  if (!Number.isInteger(expectedCount) || expectedCount <= 0) {
    return { error: 'Invalid people count for membership.' };
  }

  if (!Array.isArray(rawMembers)) {
    return { error: 'memberDetails must be provided for all members.' };
  }

  if (rawMembers.length !== expectedCount) {
    return { error: `Please provide details for exactly ${expectedCount} member(s).` };
  }

  const normalized = [];
  const seenEmails = new Set();
  for (let i = 0; i < rawMembers.length; i += 1) {
    const item = rawMembers[i] || {};
    const name = String(item.name || '').trim();
    const place = String(item.place || '').trim();
    const email = String(item.email || '').trim().toLowerCase();
    const contactNumber = String(item.contactNumber || '').trim();
    const contactDigits = contactNumber.replace(/\D+/g, '');

    if (!name || !place || !email || !contactNumber) {
      return { error: `Member ${i + 1}: name, place, email, and contact number are required.` };
    }
    if (!/^[A-Za-z][A-Za-z\s.'-]{1,}$/.test(name)) {
      return { error: `Member ${i + 1}: please enter a valid full name (letters only).` };
    }
    if (!/^[A-Za-z0-9\s,.'-]{2,}$/.test(place) || !/[A-Za-z]{2,}/.test(place)) {
      return { error: `Member ${i + 1}: please enter a valid place.` };
    }
    if (!isValidEmail(email)) {
      return { error: `Member ${i + 1}: valid email is required.` };
    }
    if (contactDigits.length !== 10) {
      return { error: `Member ${i + 1}: contact number must be exactly 10 digits.` };
    }
    if (seenEmails.has(email)) {
      return { error: `Member ${i + 1}: duplicate email entries are not allowed.` };
    }
    seenEmails.add(email);

    normalized.push({ name, place, email, contactNumber: contactDigits });
  }

  return { data: normalized };
}

function isMembershipActiveForUser(user) {
  if (!user) return false;
  if (String(user.membershipStatus || '').toLowerCase() !== 'active') return false;
  const startedAt = user.membershipStartedAt ? new Date(user.membershipStartedAt).getTime() : null;
  const storedExpiresAt = user.membershipExpiresAt ? new Date(user.membershipExpiresAt).getTime() : null;
  const normalizedExpiresAt =
    Number.isFinite(startedAt) && startedAt > 0 ? startedAt + MEMBERSHIP_VALIDITY_DAYS * 24 * 60 * 60 * 1000 : storedExpiresAt;
  const expiresAt = Number.isFinite(normalizedExpiresAt) ? normalizedExpiresAt : null;
  if (!expiresAt) return false;
  return expiresAt > Date.now();
}

function getMembershipWindow(user) {
  if (!user) return null;
  const startedAtMs = user.membershipStartedAt ? new Date(user.membershipStartedAt).getTime() : null;
  if (!Number.isFinite(startedAtMs) || startedAtMs <= 0) return null;
  const expiresAtMs = startedAtMs + MEMBERSHIP_VALIDITY_DAYS * 24 * 60 * 60 * 1000;
  return { startedAtMs, expiresAtMs };
}

function getHydrogenServiceNames() {
  return SERVICE_CATALOG
    .filter((service) => String(service?.category || '').toUpperCase() === 'HYDROGEN SESSION')
    .map((service) => service.name)
    .filter(Boolean);
}

function getExperienceSessionNames() {
  const names = SERVICE_CATALOG
    .filter((service) => String(service?.category || '').toUpperCase() === 'EXPERIENCE SESSION')
    .map((service) => service.name)
    .filter(Boolean);
  return Array.from(new Set([...names, 'Demo Session', 'Demo Hydrogen Session']));
}

function hasUserUsedExperienceSession(userId, excludeBookingIds = []) {
  const normalizedUserId = Number(userId);
  if (!Number.isInteger(normalizedUserId)) return false;
  const serviceNames = getExperienceSessionNames();
  if (!serviceNames.length) return false;
  const exclusion = buildExcludedBookingIdsClause(excludeBookingIds);

  const placeholders = serviceNames.map(() => '?').join(', ');
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total
       FROM bookings
       WHERE user_id = ?
         AND service_name IN (${placeholders})
         AND status <> 'cancelled'
         AND (status IN ('completed', 'schedule_later') OR ${activeBookingSql()})`
          + exclusion.clause
    )
    .get(normalizedUserId, ...serviceNames, ...exclusion.params);

  return Number(row?.total || 0) > 0;
}

function countPaidHydrogenSessionsDuringMembership(userId, user) {
  if (!Number.isInteger(Number(userId))) return 0;
  if (!isMembershipActiveForUser(user)) return 0;
  const window = getMembershipWindow(user);
  if (!window) return 0;

  const startedAtIso = new Date(window.startedAtMs).toISOString().slice(0, 10);
  const expiresAtIso = new Date(window.expiresAtMs).toISOString().slice(0, 10);
  const serviceNames = getHydrogenServiceNames();
  if (!serviceNames.length) return 0;

  const placeholders = serviceNames.map(() => '?').join(', ');
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total
       FROM bookings
       WHERE user_id = ?
         AND status NOT IN ('cancelled', 'schedule_later')
         AND COALESCE(payment_status, '') = 'paid'
         AND COALESCE(is_topup_session, 0) = 0
         AND LOWER(COALESCE(payment_reference, '')) = 'membership'
         AND service_name IN (${placeholders})
         AND booking_date >= ?
         AND booking_date <= ?`
    )
    .get(Number(userId), ...serviceNames, startedAtIso, expiresAtIso);

  return Number(row?.total || 0);
}

function getHydrogenFreeSessionBalance(userId, user, { usedOverride } = {}) {
  if (!isMembershipActiveForUser(user)) {
    return {
      active: false,
      used: 0,
      remaining: 0,
    };
  }
  const used =
    Number.isFinite(Number(usedOverride)) ? Number(usedOverride) : countPaidHydrogenSessionsDuringMembership(userId, user);
  const remaining = Math.max(0, HYDROGEN_FREE_SESSIONS_PER_USER - Math.max(0, used));
  return {
    active: true,
    used,
    remaining,
  };
}

function getAdminHydrogenSessionSummary(userId, user) {
  const normalizedUserId = Number(userId);
  if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
    return {
      membershipActive: false,
      membershipRemainingHydrogenSessions: 0,
      topUpPurchasedHydrogenSessions: 0,
      topUpCompletedHydrogenSessions: 0,
      topUpRemainingHydrogenSessions: 0,
      scheduledHydrogenSessions: 0,
      completedHydrogenSessions: 0,
      totalAvailableHydrogenSessions: 0,
    };
  }

  const hydrogenServiceNames = SERVICE_CATALOG
    .filter((service) => String(service.category || '').toUpperCase() === 'HYDROGEN SESSION')
    .map((service) => service.name);
  if (!hydrogenServiceNames.length) {
    return {
      membershipActive: isMembershipActiveForUser(user),
      membershipRemainingHydrogenSessions: getHydrogenFreeSessionBalance(normalizedUserId, user).remaining,
      topUpPurchasedHydrogenSessions: 0,
      topUpCompletedHydrogenSessions: 0,
      topUpRemainingHydrogenSessions: 0,
      scheduledHydrogenSessions: 0,
      completedHydrogenSessions: 0,
      totalAvailableHydrogenSessions: getHydrogenFreeSessionBalance(normalizedUserId, user).remaining,
    };
  }

  const placeholders = hydrogenServiceNames.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT id,
              service_name AS serviceName,
              booking_date AS bookingDate,
              booking_time AS bookingTime,
              status,
              payment_status AS paymentStatus,
              payment_reference AS paymentReference,
              is_topup_session AS isTopUpSession,
              created_at AS createdAt
       FROM bookings
       WHERE user_id = ?
         AND service_name IN (${placeholders})
       ORDER BY booking_date ASC, booking_time ASC, id ASC`
    )
    .all(normalizedUserId, ...hydrogenServiceNames);

  const activeRows = rows.filter((booking) => {
    const status = String(booking.status || '').trim().toLowerCase();
    return status !== 'cancelled' && status !== 'schedule_later';
  });
  const completedRows = activeRows.filter((booking) => String(booking.status || '').trim().toLowerCase() === 'completed');
  const scheduledRows = activeRows.filter((booking) => String(booking.status || '').trim().toLowerCase() !== 'completed');
  const topUpRows = activeRows.filter((booking) => {
    if (Number(booking.isTopUpSession || 0) === 1) return true;
    const paymentReference = String(booking.paymentReference || '').trim().toLowerCase();
    return paymentReference === 'buy_extra';
  });
  const topUpCompletedRows = topUpRows.filter((booking) => String(booking.status || '').trim().toLowerCase() === 'completed');
  const membershipBalance = getHydrogenFreeSessionBalance(normalizedUserId, user);
  const topUpPurchasedHydrogenSessions = topUpRows.length;
  const topUpRemainingHydrogenSessions = Math.max(0, topUpPurchasedHydrogenSessions - topUpCompletedRows.length);

  return {
    membershipActive: Boolean(membershipBalance.active),
    membershipRemainingHydrogenSessions: Number(membershipBalance.remaining || 0),
    topUpPurchasedHydrogenSessions,
    topUpCompletedHydrogenSessions: topUpCompletedRows.length,
    topUpRemainingHydrogenSessions,
    scheduledHydrogenSessions: scheduledRows.length,
    completedHydrogenSessions: completedRows.length,
    totalAvailableHydrogenSessions: Number(membershipBalance.remaining || 0) + topUpRemainingHydrogenSessions,
  };
}

function syncMembershipCoveredHydrogenBookings(userId, user) {
  const balance = getHydrogenFreeSessionBalance(userId, user);
  if (!balance.active || balance.remaining <= 0) return;
  const window = getMembershipWindow(user);
  if (!window) return;
  const startedAtIso = new Date(window.startedAtMs).toISOString().slice(0, 10);
  const expiresAtIso = new Date(window.expiresAtMs).toISOString().slice(0, 10);
  const hydrogenServiceNames = SERVICE_CATALOG
    .filter((service) => String(service.category || '').toUpperCase() === 'HYDROGEN SESSION')
    .map((service) => service.name);
  if (!hydrogenServiceNames.length) return;

  const placeholders = hydrogenServiceNames.map(() => '?').join(', ');
  const candidates = db
    .prepare(
      `SELECT id
       FROM bookings
       WHERE user_id = ?
         AND COALESCE(payment_status, 'unpaid') <> 'paid'
         AND COALESCE(payment_reference, '') <> 'buy_extra'
         AND COALESCE(is_topup_session, 0) = 0
         AND status IN ('pending', 'booked', 'confirmed')
         AND service_name IN (${placeholders})
         AND booking_date >= ?
         AND booking_date <= ?
       ORDER BY booking_date, booking_time, id
       LIMIT ?`
    )
    .all(Number(userId), ...hydrogenServiceNames, startedAtIso, expiresAtIso, Number(balance.remaining || 0));

  if (!candidates.length) return;
  const update = db.prepare(
    `UPDATE bookings
     SET payment_status = 'paid',
         paid_at = CASE WHEN paid_at IS NULL THEN datetime('now') ELSE paid_at END,
         paid_amount_paise = 0,
         payment_reference = 'membership',
         status = CASE WHEN status = 'pending' THEN 'booked' ELSE status END
     WHERE id = ?`
  );
  const txn = db.transaction((rows) => {
    for (const row of rows) update.run(row.id);
  });
  txn(candidates);
}

function getEffectiveServicePriceInr(service, user) {
  if (!service) return 0;
  const category = String(service.category || '').toUpperCase();
  const isHydrogen = category === 'HYDROGEN SESSION';
  const isExperienceSession = category === 'EXPERIENCE SESSION';
  const membershipActive = isMembershipActiveForUser(user);
  const userPhone = user?.mobile || '';

  if (service.membershipOnly) {
    return membershipActive ? Number(service.priceInr || 0) : 0;
  }

  if (category === 'IV THERAPIES' || category === 'IV SHOTS') {
    return applyPhoneDiscount(Number(service.priceInr || 0), userPhone);
  }

  // Demo/experience session should always stay chargeable at its catalog price.
  if (isExperienceSession) {
    return Number(service.priceInr || 0);
  }

  if (isHydrogen && membershipActive && Number(service.memberPriceInr) > 0) {
    return applyPhoneDiscount(Number(service.memberPriceInr), userPhone);
  }

  if (isHydrogen && Number(service.nonMemberPriceInr) > 0) {
    return applyPhoneDiscount(Number(service.nonMemberPriceInr), userPhone);
  }

  return applyPhoneDiscount(Number(service.priceInr || 0), userPhone);
}

function findDuplicateHydrogenSlot(slots = []) {
  const seen = new Set();
  for (const slot of slots) {
    const bookingDate = String(slot?.bookingDate || '').trim();
    const bookingTime = normalizeSlotStartTime(String(slot?.bookingTime || '').trim());
    if (!bookingDate || !bookingTime) continue;
    const key = `${bookingDate}|${bookingTime}`;
    if (seen.has(key)) {
      return { bookingDate, bookingTime };
    }
    seen.add(key);
  }
  return null;
}

function toServiceResponse(service, user) {
  const membershipActive = isMembershipActiveForUser(user);
  const effectivePriceInr = getEffectiveServicePriceInr(service, user);
  const discountPercent = getDiscountPercentForPhone(user?.mobile || '');
  return {
    ...service,
    effectivePriceInr,
    membershipActive,
    discountPercent,
  };
}

function getServiceByName(name) {
  const normalized = String(name || '').trim().toLowerCase();
  const directMatch = SERVICE_CATALOG.find((service) => service.name.toLowerCase() === normalized) || null;
  if (directMatch) return directMatch;
  if (normalized === 'experience session' || normalized === 'demo hydrogen session') {
    return SERVICE_CATALOG.find((service) => String(service.name || '').trim().toLowerCase() === 'demo session') || null;
  }
  return null;
}

function getServiceLookupNames(name) {
  const service = getServiceByName(name);
  const canonical = String(service?.name || name || '').trim().toLowerCase();
  if (!canonical) return [];
  if (canonical === 'demo session') {
    return ['demo session', 'experience session', 'demo hydrogen session'];
  }
  return [canonical];
}

function ensureGuestBookingOwnerUser() {
  const guestEmail = 'guest-bookings@h2hbooking.local';
  const existingUser = db
    .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1')
    .get(guestEmail);

  if (existingUser && Number.isFinite(Number(existingUser.id))) {
    return Number(existingUser.id);
  }

  const passwordHash = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 10);
  const result = db
    .prepare(
      `INSERT INTO users (name, email, password_hash, role, created_at)
       VALUES (?, ?, ?, 'user', datetime('now'))`
    )
    .run('Guest Booking', guestEmail, passwordHash);

  return Number(result.lastInsertRowid);
}

function validateDoctorPayload(body) {
  if (!body || typeof body !== 'object') {
    return { error: 'invalid payload' };
  }

  const data = {
    name: String(body.name || '').trim(),
    specialty: String(body.specialty || '').trim(),
    bio: String(body.bio || '').trim(),
    experienceYears: Number(body.experienceYears),
    consultationFee: Number(body.consultationFee),
    availableDays: String(body.availableDays || '').trim(),
  };

  if (!data.name || !data.specialty || !data.bio || !data.availableDays) {
    return { error: 'name, specialty, bio, and availableDays are required' };
  }
  if (!Number.isInteger(data.experienceYears) || data.experienceYears < 0 || data.experienceYears > 80) {
    return { error: 'experienceYears must be between 0 and 80' };
  }
  if (!Number.isFinite(data.consultationFee) || data.consultationFee <= 0 || data.consultationFee > 100000) {
    return { error: 'consultationFee must be a valid positive number' };
  }
  const days = normalizeAvailableDays(data.availableDays);
  if (days.error) return days;
  data.availableDays = days.value;

  return { data };
}

function validateDoctorSelfProfilePayload(body) {
  if (!body || typeof body !== 'object') {
    return { error: 'invalid payload' };
  }

  const data = {
    specialty: String(body.specialty || '').trim(),
    bio: String(body.bio || '').trim(),
    experienceYears: Number(body.experienceYears),
    consultationFee: Number(body.consultationFee),
    availableDays: String(body.availableDays || '').trim(),
  };

  if (!data.specialty || !data.bio || !data.availableDays) {
    return { error: 'specialty, bio, and availableDays are required' };
  }
  if (!Number.isInteger(data.experienceYears) || data.experienceYears < 0 || data.experienceYears > 80) {
    return { error: 'experienceYears must be between 0 and 80' };
  }
  if (!Number.isFinite(data.consultationFee) || data.consultationFee <= 0 || data.consultationFee > 100000) {
    return { error: 'consultationFee must be a valid positive number' };
  }
  const days = normalizeAvailableDays(data.availableDays);
  if (days.error) return days;
  data.availableDays = days.value;

  return { data };
}

function normalizeAvailableDays(availableDays) {
  const order = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const valid = new Set(order);
  const selected = new Set(
    String(availableDays || '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
  );

  if (selected.size === 0) {
    return { error: 'please select at least one available day' };
  }

  for (const day of selected) {
    if (!valid.has(day)) {
      return { error: 'availableDays must be comma-separated weekday codes like Sun, Mon, Tue' };
    }
  }

  return {
    value: order.filter((day) => selected.has(day)).join(', '),
  };
}

function weekdayShortFromDate(dateISO) {
  const [year, month, day] = String(dateISO || '').split('-').map(Number);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return '';
  const date = new Date(year, month - 1, day);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getDay()] || '';
}

function isDoctorAvailableOnDate(availableDays, bookingDate) {
  const weekday = weekdayShortFromDate(bookingDate);
  if (!weekday) return false;
  const allowed = new Set(
    String(availableDays || '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
  );
  return allowed.has(weekday);
}

function isValidStatus(status) {
  return BOOKING_STATUSES.includes(normalizeBookingStatus(status));
}

function normalizeBookingStatus(status) {
  const normalized = String(status || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (['schedulelater', 'scheduled_later', 'scheduledlater'].includes(normalized)) return 'schedule_later';
  return normalized;
}

function hasColumn(tableName, columnName) {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all();
  return columns.some((column) => column.name === columnName);
}

function makeUsersEmailNullable() {
  const emailColumn = db.prepare('PRAGMA table_info(users)').all().find((column) => column.name === 'email');
  if (!emailColumn || Number(emailColumn.notnull) !== 1) return;

  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN');
    db.exec(`
      CREATE TABLE users_nullable_email (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT UNIQUE,
        age INTEGER,
        gender TEXT,
        mobile TEXT,
        google_id TEXT,
        avatar_url TEXT,
        membership_status TEXT NOT NULL DEFAULT 'inactive',
        membership_plan TEXT,
        membership_started_at TEXT,
        membership_expires_at TEXT,
        membership_people_count INTEGER,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        membership_subscription_id TEXT,
        mobile_verified INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO users_nullable_email (
        id, name, email, age, gender, mobile, google_id, avatar_url,
        membership_status, membership_plan, membership_started_at, membership_expires_at,
        membership_people_count, password_hash, created_at, role,
        membership_subscription_id, mobile_verified
      )
      SELECT id, name, email, age, gender, mobile, google_id, avatar_url,
        membership_status, membership_plan, membership_started_at, membership_expires_at,
        membership_people_count, password_hash, created_at, role,
        membership_subscription_id, mobile_verified
      FROM users;
      DROP TABLE users;
      ALTER TABLE users_nullable_email RENAME TO users;
    `);
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

function hasTable(tableName) {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(String(tableName || ''));
  return Boolean(row);
}

function generateOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

function hashOtp(otp) {
  return crypto.createHash('sha256').update(String(otp)).digest('hex');
}

function validateNormalizedMobile(e164) {
  if (!e164 || !e164.startsWith('+')) return '';
  const digits = e164.slice(1);
  if (digits.startsWith('91')) {
    if (!/^91[6-9]\d{9}$/.test(digits) || /^91(\d)\1{9}$/.test(digits)) return '';
    return e164;
  }
  if (digits.startsWith('1')) {
    if (!/^1\d{10}$/.test(digits) || /^1(\d)\1{9}$/.test(digits)) return '';
    return e164;
  }
  if (digits.startsWith('44')) {
    if (!/^44\d{9,10}$/.test(digits) || /^44(\d)\1+$/.test(digits)) return '';
    return e164;
  }
  if (digits.length >= 7 && digits.length <= 15 && !/^(\d)\1+$/.test(digits)) {
    return e164;
  }
  return '';
}

function normalizeWhatsAppMobile(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/[^\d\s+\-]/.test(raw)) return '';

  if (raw.startsWith('+')) {
    const digits = raw.slice(1).replace(/[\s\-]/g, '');
    if (digits.length >= 7 && digits.length <= 15) {
      if (digits.startsWith('440')) {
        return validateNormalizedMobile(`+44${digits.slice(3)}`);
      }
      return validateNormalizedMobile(`+${digits}`);
    }
    return '';
  }

  const digits = raw.replace(/[\s\-]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return validateNormalizedMobile(`+${digits}`);
  }
  if (digits.length === 11 && digits.startsWith('1')) {
    return validateNormalizedMobile(`+${digits}`);
  }
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('44')) {
    let local = digits.slice(2);
    if (local.startsWith('0')) local = local.slice(1);
    return validateNormalizedMobile(`+44${local}`);
  }
  if (/^\d{10}$/.test(digits)) {
    return validateNormalizedMobile(`+91${digits}`);
  }
  if (digits.length >= 7 && digits.length <= 15) {
    return validateNormalizedMobile(`+${digits}`);
  }
  return '';
}

function sendWhatsAppMessage(to, templateName, parameters = [], extraComponents = []) {
  const recipient = normalizeWhatsAppMobile(to);
  const normalizedTemplateName = String(templateName || '').trim();
  if (!recipient || !normalizedTemplateName) {
    return Promise.resolve({ ok: false, statusCode: 400, message: 'Valid WhatsApp recipient and template are required.' });
  }
  if (!WHATSAPP_TOKEN || !WHATSAPP_PHONE_NUMBER_ID || !WHATSAPP_API_VERSION) {
    return Promise.resolve({
      ok: false,
      statusCode: 503,
      message: 'WhatsApp Cloud API is not configured. Set WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, and WHATSAPP_API_VERSION.',
    });
  }
  console.log('==============================');
  console.log('WhatsApp recipient:', recipient);
  const apiRecipient = recipient.replace(/^\+/, '');
  const languageCode = 'en';
  console.log('WhatsApp API `to`:', apiRecipient);
  console.log('Template:', normalizedTemplateName);
  console.log('WhatsApp template language:', languageCode);
  console.log('==============================');

  const bodyParameters = (Array.isArray(parameters) ? parameters : [parameters]).map((parameter) => ({
    type: 'text',
    text: String(parameter ?? ''),
  }));
  const templateComponents = [
    ...(bodyParameters.length ? [{ type: 'body', parameters: bodyParameters }] : []),
    ...(Array.isArray(extraComponents) ? extraComponents : []),
  ];
  const payload = JSON.stringify({
    messaging_product: 'whatsapp',
    to: apiRecipient,
    type: 'template',
    template: {
      name: normalizedTemplateName,
      language: { code: languageCode },
      components: templateComponents.length ? templateComponents : undefined,
    },
  });
  const apiVersion = WHATSAPP_API_VERSION.startsWith('v') ? WHATSAPP_API_VERSION : `v${WHATSAPP_API_VERSION}`;

  return new Promise((resolve) => {
    const request = https.request(
      {
        hostname: 'graph.facebook.com',
        path: `/${apiVersion}/${encodeURIComponent(WHATSAPP_PHONE_NUMBER_ID)}/messages`,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${WHATSAPP_TOKEN}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (response) => {
        let responseBody = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => { responseBody += chunk; });
        response.on('end', () => {
          let parsed = null;
          try { parsed = responseBody ? JSON.parse(responseBody) : null; } catch { parsed = null; }
          const statusCode = Number(response.statusCode || 500);
          if (statusCode >= 200 && statusCode < 300) {
            return resolve({ ok: true, statusCode, messageId: parsed?.messages?.[0]?.id || '' });
          }
          console.error('WhatsApp API failure:', {
            statusCode,
            rawBody: responseBody,
            error: parsed?.error || null,
          });
          resolve({ ok: false, statusCode, message: parsed?.error?.message || 'WhatsApp message could not be sent.' });
        });
      }
    );
    request.on('error', (error) => resolve({ ok: false, statusCode: 502, message: error.message }));
    request.write(payload);
    request.end();
  });
}

function sendWhatsAppText(to, message) {
  const recipient = normalizeWhatsAppMobile(to);
  const text = String(message || '').trim();
  if (!recipient || !text) {
    return Promise.resolve({ ok: false, statusCode: 400, message: 'Valid WhatsApp recipient and message are required.' });
  }
  if (!WHATSAPP_TOKEN || !WHATSAPP_PHONE_NUMBER_ID || !WHATSAPP_API_VERSION) {
    return Promise.resolve({
      ok: false,
      statusCode: 503,
      message: 'WhatsApp Cloud API is not configured. Set WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, and WHATSAPP_API_VERSION.',
    });
  }

  const payload = JSON.stringify({
    messaging_product: 'whatsapp',
    to: recipient.replace(/^\+/, ''),
    type: 'text',
    text: {
      preview_url: false,
      body: text,
    },
  });
  const apiVersion = WHATSAPP_API_VERSION.startsWith('v') ? WHATSAPP_API_VERSION : `v${WHATSAPP_API_VERSION}`;

  return new Promise((resolve) => {
    const request = https.request(
      {
        hostname: 'graph.facebook.com',
        path: `/${apiVersion}/${encodeURIComponent(WHATSAPP_PHONE_NUMBER_ID)}/messages`,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${WHATSAPP_TOKEN}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (response) => {
        let responseBody = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => { responseBody += chunk; });
        response.on('end', () => {
          let parsed = null;
          try { parsed = responseBody ? JSON.parse(responseBody) : null; } catch { parsed = null; }
          const statusCode = Number(response.statusCode || 500);
          if (statusCode >= 200 && statusCode < 300) {
            return resolve({ ok: true, statusCode, messageId: parsed?.messages?.[0]?.id || '' });
          }
          resolve({ ok: false, statusCode, message: parsed?.error?.message || 'WhatsApp message could not be sent.' });
        });
      }
    );
    request.on('error', (error) => resolve({ ok: false, statusCode: 502, message: error.message }));
    request.write(payload);
    request.end();
  });
}


function validateNormalizedMobile(e164) {
  if (!e164 || !e164.startsWith('+')) return '';
  const digits = e164.slice(1);
  if (digits.startsWith('91')) {
    if (!/^91[6-9]\d{9}$/.test(digits) || /^91(\d)\1{9}$/.test(digits)) return '';
    return e164;
  }
  if (digits.startsWith('1')) {
    if (!/^1\d{10}$/.test(digits) || /^1(\d)\1{9}$/.test(digits)) return '';
    return e164;
  }
  if (digits.startsWith('44')) {
    if (!/^44\d{9,10}$/.test(digits) || /^44(\d)\1+$/.test(digits)) return '';
    return e164;
  }
  if (digits.length >= 7 && digits.length <= 15 && !/^(\d)\1+$/.test(digits)) {
    return e164;
  }
  return '';
}

function normalizeWhatsAppMobile(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/[^\d\s+\-]/.test(raw)) return '';

  if (raw.startsWith('+')) {
    const digits = raw.slice(1).replace(/[\s\-]/g, '');
    if (digits.length >= 7 && digits.length <= 15) {
      if (digits.startsWith('440')) {
        return validateNormalizedMobile(`+44${digits.slice(3)}`);
      }
      return validateNormalizedMobile(`+${digits}`);
    }
    return '';
  }

  const digits = raw.replace(/[\s\-]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return validateNormalizedMobile(`+${digits}`);
  }
  if (digits.length === 11 && digits.startsWith('1')) {
    return validateNormalizedMobile(`+${digits}`);
  }
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('44')) {
    let local = digits.slice(2);
    if (local.startsWith('0')) local = local.slice(1);
    return validateNormalizedMobile(`+44${local}`);
  }
  if (/^\d{10}$/.test(digits)) {
    return validateNormalizedMobile(`+91${digits}`);
  }
  if (digits.length >= 7 && digits.length <= 15) {
    return validateNormalizedMobile(`+${digits}`);
  }
  return '';
}

function sendWhatsAppMessage(to, templateName, parameters = [], extraComponents = []) {
  const recipient = normalizeWhatsAppMobile(to);
  const normalizedTemplateName = String(templateName || '').trim();
  if (!recipient || !normalizedTemplateName) {
    return Promise.resolve({ ok: false, statusCode: 400, message: 'Valid WhatsApp recipient and template are required.' });
  }
  if (!WHATSAPP_TOKEN || !WHATSAPP_PHONE_NUMBER_ID || !WHATSAPP_API_VERSION) {
    return Promise.resolve({
      ok: false,
      statusCode: 503,
      message: 'WhatsApp Cloud API is not configured. Set WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, and WHATSAPP_API_VERSION.',
    });
  }
  console.log('==============================');
  console.log('WhatsApp recipient:', recipient);
  const apiRecipient = recipient.replace(/^\+/, '');
  const languageCode = 'en';
  console.log('WhatsApp API `to`:', apiRecipient);
  console.log('Template:', normalizedTemplateName);
  console.log('WhatsApp template language:', languageCode);
  console.log('==============================');

  const bodyParameters = (Array.isArray(parameters) ? parameters : [parameters]).map((parameter) => ({
    type: 'text',
    text: String(parameter ?? ''),
  }));
  const templateComponents = [
    ...(bodyParameters.length ? [{ type: 'body', parameters: bodyParameters }] : []),
    ...(Array.isArray(extraComponents) ? extraComponents : []),
  ];
  const payload = JSON.stringify({
    messaging_product: 'whatsapp',
    to: apiRecipient,
    type: 'template',
    template: {
      name: normalizedTemplateName,
      language: { code: languageCode },
      components: templateComponents.length ? templateComponents : undefined,
    },
  });
  const apiVersion = WHATSAPP_API_VERSION.startsWith('v') ? WHATSAPP_API_VERSION : `v${WHATSAPP_API_VERSION}`;

  return new Promise((resolve) => {
    const request = https.request(
      {
        hostname: 'graph.facebook.com',
        path: `/${apiVersion}/${encodeURIComponent(WHATSAPP_PHONE_NUMBER_ID)}/messages`,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${WHATSAPP_TOKEN}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (response) => {
        let responseBody = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => { responseBody += chunk; });
        response.on('end', () => {
          let parsed = null;
          try { parsed = responseBody ? JSON.parse(responseBody) : null; } catch { parsed = null; }
          const statusCode = Number(response.statusCode || 500);
          if (statusCode >= 200 && statusCode < 300) {
            return resolve({ ok: true, statusCode, messageId: parsed?.messages?.[0]?.id || '' });
          }
          console.error('WhatsApp API failure:', {
            statusCode,
            rawBody: responseBody,
            error: parsed?.error || null,
          });
          resolve({ ok: false, statusCode, message: parsed?.error?.message || 'WhatsApp message could not be sent.' });
        });
      }
    );
    request.on('error', (error) => resolve({ ok: false, statusCode: 502, message: error.message }));
    request.write(payload);
    request.end();
  });
}

function sendWhatsAppText(to, message) {
  const recipient = normalizeWhatsAppMobile(to);
  const text = String(message || '').trim();
  if (!recipient || !text) {
    return Promise.resolve({ ok: false, statusCode: 400, message: 'Valid WhatsApp recipient and message are required.' });
  }
  if (!WHATSAPP_TOKEN || !WHATSAPP_PHONE_NUMBER_ID || !WHATSAPP_API_VERSION) {
    return Promise.resolve({
      ok: false,
      statusCode: 503,
      message: 'WhatsApp Cloud API is not configured. Set WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, and WHATSAPP_API_VERSION.',
    });
  }
  console.log('==============================');
  console.log('WhatsApp recipient:', recipient);
  console.log('Message:', text);
  console.log('==============================');
  const payload = JSON.stringify({
    messaging_product: 'whatsapp',
    to: recipient.replace(/^\+/, ''),
    type: 'text',
    text: {
      preview_url: false,
      body: text,
    },
  });
  const apiVersion = WHATSAPP_API_VERSION.startsWith('v') ? WHATSAPP_API_VERSION : `v${WHATSAPP_API_VERSION}`;

  return new Promise((resolve) => {
    const request = https.request(
      {
        hostname: 'graph.facebook.com',
        path: `/${apiVersion}/${encodeURIComponent(WHATSAPP_PHONE_NUMBER_ID)}/messages`,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${WHATSAPP_TOKEN}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (response) => {
        let responseBody = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => { responseBody += chunk; });
        response.on('end', () => {
          let parsed = null;
          try { parsed = responseBody ? JSON.parse(responseBody) : null; } catch { parsed = null; }
          console.log('WhatsApp API Status:', response.statusCode);
          console.log('WhatsApp API Response:', responseBody);
          const statusCode = Number(response.statusCode || 500);
          if (statusCode >= 200 && statusCode < 300) {
            return resolve({ ok: true, statusCode, messageId: parsed?.messages?.[0]?.id || '' });
          }
          resolve({ ok: false, statusCode, message: parsed?.error?.message || 'WhatsApp message could not be sent.' });
        });
      }
    );
    request.on('error', (error) => resolve({ ok: false, statusCode: 502, message: error.message }));
    request.write(payload);
    request.end();
  });
}

function formatWhatsAppBookingDate(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [year, month, day] = raw.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (!Number.isNaN(date.getTime())) {
      return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    }
  }
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  }
  return raw;
}

function formatWhatsAppBookingTime(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/am|pm/i.test(raw)) return raw;
  const match = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (match) {
    let hours = parseInt(match[1], 10);
    const minutes = match[2];
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    return `${hours}:${minutes} ${ampm}`;
  }
  return raw;
}

function getBookingForWhatsApp(bookingId) {
  if (!Number.isInteger(Number(bookingId))) return null;
  return db
    .prepare(
      `SELECT b.id,
              b.user_id AS userId,
              COALESCE(NULLIF(TRIM(b.client_name), ''), NULLIF(TRIM(u.name), ''), NULLIF(TRIM(b.guest_name), ''), 'Valued Guest') AS clientName,
              COALESCE(NULLIF(TRIM(b.client_email), ''), NULLIF(TRIM(u.email), ''), NULLIF(TRIM(b.guest_email), ''), '') AS clientEmail,
              COALESCE(NULLIF(TRIM(b.client_phone), ''), NULLIF(TRIM(u.mobile), ''), NULLIF(TRIM(b.guest_phone), ''), '') AS clientPhone,
              b.service_name AS serviceName,
              b.booking_date AS bookingDate,
              b.booking_time AS bookingTime,
              b.status,
              b.payment_status AS paymentStatus
       FROM bookings b
       LEFT JOIN users u ON u.id = b.user_id
       WHERE b.id = ?`
    )
    .get(Number(bookingId));
}

const sentBookingConfirmationEmailIds = new Set();

async function sendBookingConfirmationEmail(bookingOrId) {
  let booking = bookingOrId;
  const bookingId = Number(typeof bookingOrId === 'object' ? bookingOrId?.id : bookingOrId);
  if (!booking || typeof booking !== 'object' || !booking.serviceName || !booking.clientEmail) {
    booking = getBookingForWhatsApp(bookingId);
  }
  if (!booking) {
    return { ok: false, message: 'Booking not found for confirmation email.' };
  }

  let paymentStatus = String(booking.paymentStatus || booking.payment_status || '').trim().toLowerCase();
  if (paymentStatus !== 'paid' && Number.isInteger(bookingId) && bookingId > 0) {
    const dbBooking = getBookingForWhatsApp(bookingId);
    if (dbBooking) {
      paymentStatus = String(dbBooking.paymentStatus || '').trim().toLowerCase();
      booking = { ...dbBooking, ...booking, paymentStatus };
    }
  }
  if (paymentStatus !== 'paid') {
    return { ok: false, message: `Booking confirmation email skipped: payment status is '${paymentStatus || 'unpaid'}'.` };
  }
  if (String(booking.status || '').trim().toLowerCase() === 'cancelled') {
    return { ok: false, message: 'Booking is cancelled. Confirmation email not sent.' };
  }

  const recipientEmail = String(booking.clientEmail || booking.guestEmail || '').trim().toLowerCase();
  if (!recipientEmail || !isValidEmail(recipientEmail) || recipientEmail.endsWith('@whatsapp.local')) {
    return { ok: false, message: 'No valid recipient email found for booking.' };
  }
  if (Number.isInteger(bookingId) && bookingId > 0 && sentBookingConfirmationEmailIds.has(bookingId)) {
    return { ok: true, skipped: true };
  }

  const clientName = String(booking.clientName || 'Valued Guest').trim();
  const serviceName = String(booking.serviceName || 'Wellness Session').trim();
  const dateFormatted = formatWhatsAppBookingDate(booking.bookingDate);
  const timeFormatted = formatWhatsAppBookingTime(booking.bookingTime);
  const formattedBookingId = booking.id ? `BK${booking.id}` : 'BK-REF';
  const subject = `Booking Confirmed: ${serviceName} (${formattedBookingId})`;
  const greeting = clientName ? `Hi ${clientName},` : 'Hi,';

  const text =
    `${greeting}\n\n` +
    `Your session at H2 House Of Health is confirmed.\n\n` +
    `Booking ID: ${formattedBookingId}\n` +
    `Service: ${serviceName}\n` +
    `Date: ${dateFormatted}\n` +
    `Time: ${timeFormatted}\n\n` +
    `Location: 47A, Journalist's Colony, Road No. 70, Jubilee Hills, Hyderabad - 500033\n` +
    `View your bookings: https://www.h2houseofhealth.com/booking/#bookings\n\n` +
    `We look forward to welcoming you!`;

  const html = `
    <div style="font-family: 'Segoe UI', Tahoma, Arial, sans-serif; line-height: 1.6; color: #1f2937; background: #f9fafb; padding: 24px;">
      <div style="max-width: 560px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 14px; overflow: hidden;">
        <div style="padding: 16px 20px; background: linear-gradient(135deg, #fff7ed, #ffedd5); border-bottom: 1px solid #fed7aa;">
          <h2 style="margin: 0; font-size: 18px; color: #7c2d12;">H2 House Of Health</h2>
          <p style="margin: 6px 0 0; font-size: 13px; color: #9a3412;">Your booking is confirmed</p>
        </div>
        <div style="padding: 18px 20px 20px;">
          <p style="margin: 0 0 12px;">${escapeHtml(greeting)}</p>
          <p style="margin: 0 0 14px;">Thank you for booking with us. Your session details are below:</p>
          <div style="background: #fffaf5; border: 1px solid #fed7aa; border-radius: 10px; padding: 12px 14px; margin-bottom: 16px;">
            <p style="margin: 0 0 4px;"><strong>Booking ID:</strong> ${escapeHtml(formattedBookingId)}</p>
            <p style="margin: 0 0 4px;"><strong>Service:</strong> ${escapeHtml(serviceName)}</p>
            <p style="margin: 0 0 4px;"><strong>Date:</strong> ${escapeHtml(dateFormatted)}</p>
            <p style="margin: 0;"><strong>Time:</strong> ${escapeHtml(timeFormatted)}</p>
          </div>
          <p style="margin: 0 0 14px; font-size: 13px; color: #4b5563;"><strong>Location:</strong> 47A, Journalist's Colony, Road No. 70, Jubilee Hills, Hyderabad - 500033</p>
          <a href="https://www.h2houseofhealth.com/booking/#bookings" style="display: inline-block; background: #c96a2d; color: #ffffff; text-decoration: none; padding: 11px 18px; border-radius: 8px; font-weight: 700;">View My Bookings</a>
        </div>
      </div>
    </div>
  `;

  if (Number.isInteger(bookingId) && bookingId > 0) {
    sentBookingConfirmationEmailIds.add(bookingId);
  }
  try {
    await sendConfiguredEmail({
      to: recipientEmail,
      from: MAIL_FROM || 'noreply@h2houseofhealth.com',
      subject,
      text,
      html,
    });
    return { ok: true };
  } catch (err) {
    if (Number.isInteger(bookingId) && bookingId > 0) {
      sentBookingConfirmationEmailIds.delete(bookingId);
    }
    throw err;
  }
}

async function sendWhatsAppBookingConfirmation(bookingOrId) {
  let booking = bookingOrId;
  const bookingId = typeof bookingOrId === 'object' ? bookingOrId?.id : bookingOrId;
  if (!booking || typeof booking !== 'object' || !booking.serviceName) {
    booking = getBookingForWhatsApp(bookingId);
  }
  if (!booking) {
    return { ok: false, message: 'Booking not found for WhatsApp confirmation.' };
  }

  // Ensure WhatsApp confirmation is sent only after backend-verified successful payment
  let paymentStatus = String(booking.paymentStatus || booking.payment_status || '').trim().toLowerCase();
  if (paymentStatus !== 'paid' && bookingId) {
    const dbBooking = getBookingForWhatsApp(bookingId);
    if (dbBooking) {
      paymentStatus = String(dbBooking.paymentStatus || '').trim().toLowerCase();
      booking = { ...dbBooking, ...booking, paymentStatus };
    }
  }
  if (paymentStatus !== 'paid') {
    return {
      ok: false,
      message: `Booking confirmation not sent: payment status is '${paymentStatus || 'unpaid'}'. WhatsApp confirmation requires verified payment.`,
    };
  }

  const bookingStatus = String(booking.status || '').trim().toLowerCase();
  if (bookingStatus === 'cancelled') {
    return { ok: false, message: 'Booking is cancelled. WhatsApp confirmation not sent.' };
  }

  const recipient = booking.clientPhone || booking.clientMobile;
  if (!recipient) {
    return { ok: false, message: 'No recipient mobile number found for booking.' };
  }

  const clientName = String(booking.clientName || 'Valued Guest').trim();
  const dateFormatted = formatWhatsAppBookingDate(booking.bookingDate);
  const timeFormatted = formatWhatsAppBookingTime(booking.bookingTime);
  const serviceName = String(booking.serviceName || 'Consultation').trim();
  const formattedBookingId = booking.id ? `BK${booking.id}` : 'BK-REF';

  const templateName = WHATSAPP_APPOINTMENT_TEMPLATE || 'appointment_confirmation';
  console.log('[WhatsApp] Sending booking confirmation:', {
    recipient,
    templateName,
    clientName,
    dateFormatted,
    timeFormatted,
    serviceName,
    bookingId: formattedBookingId,
  });

  return sendWhatsAppMessage(recipient, templateName, [
    clientName,
    dateFormatted,
    timeFormatted,
    serviceName,
    formattedBookingId,
  ]);
}
function getTransporter() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!host || !user || !pass) {
    return null;
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
  });
}

function isValidPersonName(name) {
  const clean = String(name || '').trim();
  if (!clean || clean.length < 2 || clean.length > 80) return false;
  if (!/^[a-zA-Z\s'-]+$/.test(clean)) return false;
  const letterCount = (clean.match(/[a-zA-Z]/g) || []).length;
  return letterCount >= 2;
}

function isValidEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized || normalized.length > 254 || /\s/.test(normalized)) return false;
  const parts = normalized.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || local.length > 64) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local)) return false;
  if (!domain || domain.length < 3 || domain.length > 253 || !domain.includes('.')) return false;
  if (domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) return false;
  const labels = domain.split('.');
  if (labels.some((label) => !label || label.length > 63 || !/^[a-z0-9-]+$/i.test(label) || label.startsWith('-') || label.endsWith('-'))) {
    return false;
  }
  const tld = labels[labels.length - 1];
  return /^[a-z]{2,}$/i.test(tld);
}

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com', 'tempmail.com', 'temp-mail.org', 'guerrillamail.com',
  'yopmail.com', '10minutemail.com', 'trashmail.com', 'datingbomb.com',
  'getnada.com', 'sharklasers.com', 'dispostable.com', 'maildrop.cc',
  'throwawaymail.com', 'fakeinbox.com', 'mintemail.com',
]);

const TYPO_EMAIL_DOMAINS = {
  'gamil.com': 'gmail.com',
  'gmial.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'hotmal.com': 'hotmail.com',
  'outlok.com': 'outlook.com',
};

async function validateSignupEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!isValidEmail(normalized)) {
    return { valid: false, message: 'Please enter a valid email address.' };
  }
  const domain = normalized.split('@')[1] || '';
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
    return { valid: false, message: 'Disposable or temporary email addresses are not allowed.' };
  }
  if (TYPO_EMAIL_DOMAINS[domain]) {
    return { valid: false, message: `Did you mean @${TYPO_EMAIL_DOMAINS[domain]}? Please check your email address.` };
  }
  try {
    const mxRecords = await Promise.race([
      dns.promises.resolveMx(domain),
      new Promise((_, reject) => setTimeout(() => reject(new Error('DNS_TIMEOUT')), 2500)),
    ]);
    const usableMxRecords = Array.isArray(mxRecords)
      ? mxRecords.filter((rec) => {
          const exchange = String(rec?.exchange || '').trim();
          // RFC 7505 null MX has priority 0 and root exchange "." (or empty in some resolvers)
          return Boolean(exchange && exchange !== '.');
        })
      : [];
    if (usableMxRecords.length === 0) {
      return { valid: false, message: 'Email domain cannot receive emails. Please enter a valid email address.' };
    }
  } catch (err) {
    const code = String(err?.code || err?.message || '').toUpperCase();
    if (['ENOTFOUND', 'ENODATA', 'NXDOMAIN', 'ENOENT'].includes(code)) {
      return { valid: false, message: 'Email domain does not exist or cannot receive emails.' };
    }
  }
  return { valid: true };
}

function regionFromSmtpHost(host) {
  const match = String(host || '')
    .trim()
    .toLowerCase()
    .match(/^email-smtp\.([a-z0-9-]+)\.amazonaws\.com$/);
  return match?.[1] || '';
}

function hasSesApiCredentials() {
  return Boolean(SES_API_ACCESS_KEY_ID && SES_API_SECRET_ACCESS_KEY && SES_API_REGION);
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

function hmacSha256(key, value, encoding) {
  return crypto.createHmac('sha256', key).update(value, 'utf8').digest(encoding);
}

function amzDateParts(date = new Date()) {
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

function awsSigV4Authorization({ method, host, canonicalUri, payloadHash, amzDate, dateStamp, includeContentHeaders = true }) {
  const service = 'ses';
  const credentialScope = `${dateStamp}/${SES_API_REGION}/${service}/aws4_request`;

  const baseHeaders = {
    host,
    'x-amz-date': amzDate,
  };
  if (includeContentHeaders) {
    baseHeaders['content-type'] = 'application/json';
    baseHeaders['x-amz-content-sha256'] = payloadHash;
  }
  if (SES_API_SESSION_TOKEN) {
    baseHeaders['x-amz-security-token'] = SES_API_SESSION_TOKEN;
  }

  const sortedHeaderKeys = Object.keys(baseHeaders).sort();
  const canonicalHeaders = sortedHeaderKeys
    .map((key) => `${key}:${String(baseHeaders[key]).trim()}\n`)
    .join('');
  const signedHeaders = sortedHeaderKeys.join(';');
  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${SES_API_SECRET_ACCESS_KEY}`, dateStamp);
  const kRegion = hmacSha256(kDate, SES_API_REGION);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = hmacSha256(kSigning, stringToSign, 'hex');

  return {
    headers: {
      Host: baseHeaders.host,
      'X-Amz-Date': baseHeaders['x-amz-date'],
      ...(includeContentHeaders ? { 'Content-Type': baseHeaders['content-type'] } : {}),
      ...(includeContentHeaders ? { 'X-Amz-Content-Sha256': baseHeaders['x-amz-content-sha256'] } : {}),
      ...(SES_API_SESSION_TOKEN ? { 'X-Amz-Security-Token': SES_API_SESSION_TOKEN } : {}),
      Authorization:
        `AWS4-HMAC-SHA256 Credential=${SES_API_ACCESS_KEY_ID}/${credentialScope}, ` +
        `SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

async function sesApiRequest(method, pathName, payload = null) {
  if (!hasSesApiCredentials()) {
    return {
      ok: false,
      configured: false,
      message:
        'SES identity API is not configured. Set AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY (or SES_API_* equivalents).',
    };
  }

  const host = `email.${SES_API_REGION}.amazonaws.com`;
  const canonicalUri = String(pathName || '/');
  const body = payload ? JSON.stringify(payload) : '';
  const payloadHash = sha256Hex(body);
  const includeContentHeaders = String(method || '').toUpperCase() !== 'GET';
  const { amzDate, dateStamp } = amzDateParts();
  const signed = awsSigV4Authorization({
    method,
    host,
    canonicalUri,
    payloadHash,
    amzDate,
    dateStamp,
    includeContentHeaders,
  });

  const headers = { ...signed.headers };
  if (body) {
    headers['Content-Length'] = String(Buffer.byteLength(body));
  }

  return new Promise((resolve) => {
    const req = https.request(
      {
        hostname: host,
        port: 443,
        method,
        path: canonicalUri,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch {
            parsed = { message: raw };
          }

          const statusCode = Number(res.statusCode || 500);
          if (statusCode >= 200 && statusCode < 300) {
            resolve({ ok: true, data: parsed, statusCode });
            return;
          }

          resolve({
            ok: false,
            statusCode,
            data: parsed,
            message: parsed?.message || parsed?.Message || `SES API request failed with ${statusCode}`,
          });
        });
      }
    );

    req.on('error', (error) => {
      resolve({
        ok: false,
        statusCode: 500,
        message: `SES API request failed: ${error.message}`,
      });
    });

    if (body) req.write(body);
    req.end();
  });
}

async function getSesIdentityStatus(email) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const result = await sesApiRequest('GET', `/v2/email/identities/${normalizedEmail}`);
  if (!result.ok) {
    if (!result.configured && result.message) {
      return { ok: false, statusCode: 400, message: result.message };
    }
    if (result.statusCode === 404) {
      return { ok: false, statusCode: 404, message: 'Email identity not found. Request verification first.' };
    }
    return { ok: false, statusCode: result.statusCode || 500, message: result.message || 'Unable to read SES identity status.' };
  }

  const status = String(result.data?.VerificationStatus || 'UNKNOWN').toUpperCase();
  return { ok: true, status };
}

async function requestSesRecipientVerification(email) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!hasSesApiCredentials()) {
    return {
      ok: false,
      configured: false,
      message:
        'SES identity API is not configured. Set AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY (or SES_API_* equivalents).',
    };
  }

  const createResult = await sesApiRequest('POST', '/v2/email/identities', { EmailIdentity: normalizedEmail });
  const createMessage = String(createResult.message || '').toLowerCase();
  const identityAlreadyExists = createMessage.includes('already exist');
  if (!createResult.ok && createResult.statusCode !== 409 && !identityAlreadyExists) {
    return {
      ok: false,
      configured: true,
      message: createResult.message || 'Unable to request email verification.',
    };
  }

  return {
    ok: true,
    status: 'PENDING',
  };
}

async function sendSignupConfirmationEmail(toEmail, name) {
  const transporter = getTransporter();
  const fromEmail = process.env.SMTP_FROM || process.env.SMTP_USER;
  if (!transporter || !fromEmail) {
    return {
      ok: false,
      statusCode: 500,
      message: 'Email service is not configured. Please contact support.',
    };
  }

  try {
    await transporter.sendMail({
      from: fromEmail,
      to: toEmail,
      subject: 'Signup Verification Check',
      text: `Hello ${name || 'User'}, your email has been verified and signup can continue.`,
    });
    return { ok: true };
  } catch (error) {
    const responseText = String(error?.response || '').toLowerCase();
    const isUnverified =
      Number(error?.responseCode) === 554 &&
      responseText.includes('email address is not verified');

    if (isUnverified) {
      return {
        ok: false,
        code: 'UNVERIFIED',
        statusCode: 400,
        message: 'Verification email sent. Click the verification link in your inbox, then sign up again.',
      };
    }

    return {
      ok: false,
      code: 'SEND_FAILED',
      statusCode: 500,
      message: 'Unable to send verification check email. Please try again.',
    };
  }
}

async function sendCouponEmail({ toEmail, recipientName, code, discountValue, appliesTo, expiresAt, traceId = '' }) {
  const normalizedToEmail = String(toEmail || '').trim().toLowerCase();
  if (!normalizedToEmail) {
    return { ok: false, statusCode: 400, message: 'Recipient email is required.' };
  }

  const appliesLabel = 'all payments';
  const expiryLabel = expiresAt ? formatDateAsDayMonthYear(expiresAt) : 'No expiry date';
  const discountLabel = `Rs. ${Number(discountValue || 0).toLocaleString('en-IN')} off`;
  const subject = `Your ${discountLabel} coupon`;
  const greeting = recipientName ? `Hi ${recipientName},` : 'Hi,';
  const text =
    `${greeting}\n\n` +
    `Here is your single-use coupon code: ${String(code || '').trim()}\n` +
    `Discount: ${discountLabel} (${appliesLabel})\n` +
    `Expiry: ${expiryLabel}\n\n` +
    `Use this code at checkout. It can be redeemed only once.\n\n` +
    `If you did not expect this email, please ignore it.`;
  // Keep the coupon body intentionally close to the OTP body. This avoids
  // promotional markup/CSS affecting first-time Gmail delivery while keeping
  // the complete plain-text alternative for mail clients that prefer it.
  const html = `
    <p>${escapeHtml(greeting)}</p>
    <p>Here is your single-use coupon code:</p>
    <p><strong>${escapeHtml(String(code || '').trim())}</strong></p>
    <p>Discount: ${escapeHtml(discountLabel)} (${escapeHtml(appliesLabel)})</p>
    <p>Expiry: ${escapeHtml(expiryLabel)}</p>
    <p>Use this code at checkout. It can be redeemed only once.</p>
    <p>If you did not expect this email, please ignore it.</p>
  `;

  try {
    console.log('[COUPON][EMAIL] about to send', {
      traceId,
      to: normalizedToEmail,
      from: MAIL_FROM,
      subject,
      code,
      textBytes: Buffer.byteLength(text, 'utf8'),
      htmlBytes: Buffer.byteLength(html, 'utf8'),
      time: new Date().toISOString(),
    });
    console.log('[COUPON] About to send coupon email', {
      traceId,
      to: normalizedToEmail,
      code,
      subject,
      time: new Date().toISOString(),
    });
    const emailResult = await sendConfiguredEmail({
      to: normalizedToEmail,
      from: MAIL_FROM,
      subject,
      text,
      html,
      traceId,
    });
    console.log('[COUPON][EMAIL] sendConfiguredEmail completed', {
      traceId,
      to: normalizedToEmail,
      code,
      delivery: emailResult.delivery || '',
      statusCode: emailResult.statusCode || 200,
      messageId: emailResult.messageId || '',
    });
    return { ok: true, ...emailResult };
  } catch (error) {
    console.error('[COUPON][EMAIL] send failed', {
      traceId,
      to: normalizedToEmail,
      code,
      error: error?.message || String(error),
    });
    return {
      ok: false,
      statusCode: 500,
      message: 'Unable to send coupon email. Please try again.',
    };
  }
}

function formatDateTimeWithComma(bookingDate, bookingTime) {
  const normalizedDate = String(bookingDate || '').trim();
  const normalizedTime = String(bookingTime || '').trim();
  if (!normalizedDate || !normalizedTime) return `${normalizedDate} ${normalizedTime}`.trim();
  if (normalizedTime.includes('-')) return `${formatDateAsDayMonthYear(normalizedDate)}, ${normalizedTime}`;

  let dt = new Date(`${normalizedDate}T${normalizedTime}:00`);
  if (Number.isNaN(dt.getTime())) {
    const timeMatch = normalizedTime.match(/^(\d{1,2}):(\d{2})\s*([ap]m)?$/i);
    if (timeMatch) {
      let hours = Number(timeMatch[1]);
      const minutes = Number(timeMatch[2]);
      const meridiem = String(timeMatch[3] || '').toLowerCase();
      if (meridiem === 'pm' && hours < 12) hours += 12;
      if (meridiem === 'am' && hours === 12) hours = 0;
      dt = new Date(`${normalizedDate}T${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00`);
    }
  }
  if (Number.isNaN(dt.getTime())) return `${normalizedDate}, ${normalizedTime}`;

  const datePart = formatDateAsDayMonthYear(dt);
  const timePart = dt.toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  const endTime = new Date(dt.getTime() + 60 * 60 * 1000);
  const endTimePart = endTime.toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return `${datePart}, ${timePart} - ${endTimePart}`;
}

function formatInvoiceDateTime(value) {
  if (!value) return '';
  const raw = String(value || '').trim();
  const normalized = raw.replace(' ', 'T');
  const hasExplicitTimezone = /(?:Z|[+\-]\d{2}:\d{2})$/i.test(normalized);
  const parsed = value instanceof Date ? value : new Date(hasExplicitTimezone ? normalized : `${normalized}Z`);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function formatDateAsDayMonthYear(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = String(date.getFullYear());
  return `${day}/${month}/${year}`;
}

async function sendBookingPaymentLinkEmail({
  toEmail,
  recipientName,
  serviceName,
  bookingDate,
  bookingTime,
  paymentLinkUrl,
  bookingId,
  userId,
}) {
  const normalizedToEmail = String(toEmail || '').trim().toLowerCase();
  if (!normalizedToEmail || !isValidEmail(normalizedToEmail)) {
    return { ok: false, statusCode: 400, message: 'Valid recipient email is required.' };
  }

  const bookingLabel =
    bookingDate && bookingTime ? formatDateTimeWithComma(bookingDate, bookingTime) : `${String(bookingDate || '').trim()} ${String(bookingTime || '').trim()}`.trim();
  const subject = `Your H2 booking link: ${String(serviceName || 'Session').trim()}`;
  const greeting = recipientName ? `Hi ${recipientName},` : 'Hi,';
  const safeLink = String(paymentLinkUrl || '').trim();
  if (!safeLink) {
    return { ok: false, statusCode: 400, message: 'Payment link URL is required.' };
  }
  let parsedPaymentUrl = null;
  try {
    parsedPaymentUrl = new URL(safeLink);
  } catch {
    return { ok: false, statusCode: 400, message: 'Payment link URL is invalid.' };
  }
  if (!['http:', 'https:'].includes(String(parsedPaymentUrl.protocol || '').toLowerCase())) {
    return { ok: false, statusCode: 400, message: 'Payment link URL protocol is invalid.' };
  }
  const text =
    `${greeting}\n\n` +
    `Your session has been reserved with H2 House Of Health.\n` +
    `Service: ${String(serviceName || 'Booking Session').trim()}\n` +
    `Schedule: ${bookingLabel || '-'}\n\n` +
    `To confirm this booking, please use your secure link:\n${safeLink}\n\n` +
    `If you did not request this booking, please ignore this email.`;

  const html = `
    <div style="font-family: 'Segoe UI', Tahoma, Arial, sans-serif; line-height: 1.6; color: #1f2937; background: #f9fafb; padding: 24px;">
      <div style="max-width: 560px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 14px; overflow: hidden;">
        <div style="padding: 16px 20px; background: linear-gradient(135deg, #fff7ed, #ffedd5); border-bottom: 1px solid #fed7aa;">
          <h2 style="margin: 0; font-size: 18px; color: #7c2d12;">H2 House Of Health</h2>
          <p style="margin: 6px 0 0; font-size: 13px; color: #9a3412;">Your booking is on hold for confirmation</p>
        </div>
        <div style="padding: 18px 20px 20px;">
          <p style="margin: 0 0 12px;">${escapeHtml(greeting)}</p>
          <p style="margin: 0 0 10px;">Thank you for booking with us. Please confirm your session using the secure link below.</p>
          <p style="margin: 0 0 4px;"><strong>Service:</strong> ${escapeHtml(String(serviceName || 'Booking Session').trim())}</p>
          <p style="margin: 0 0 16px;"><strong>Schedule:</strong> ${escapeHtml(bookingLabel || '-')}</p>
          <a href="${escapeHtml(safeLink)}" style="display: inline-block; background: #c96a2d; color: #ffffff; text-decoration: none; padding: 11px 18px; border-radius: 8px; font-weight: 700;">Open Secure Booking Link</a>
          <p style="margin: 14px 0 0; font-size: 13px; color: #4b5563;">If the button does not open, copy this link:</p>
          <p style="margin: 6px 0 0; word-break: break-all; font-size: 13px;"><a href="${escapeHtml(safeLink)}">${escapeHtml(safeLink)}</a></p>
          <p style="margin: 14px 0 0; font-size: 12px; color: #6b7280;">If you did not request this booking, you can safely ignore this email.</p>
        </div>
      </div>
    </div>
  `;

  try {
    await sendConfiguredEmail({
      to: normalizedToEmail,
      from: MAIL_FROM || 'noreply@h2houseofhealth.com',
      subject,
      text,
      html,
    });
    console.log('Payment link email send attempt result (Mailgun):', {
      to: normalizedToEmail,
      from: MAIL_FROM || 'noreply@h2houseofhealth.com',
      subject,
      statusCode: 202,
    });
    return {
      ok: true,
      delivery: 'mailgun',
      statusCode: 202,
    };
  } catch (error) {
    console.error('Failed to send booking payment link email via Mailgun:', {
      to: normalizedToEmail,
      from: MAIL_FROM || 'noreply@h2houseofhealth.com',
      subject,
      error: error?.message,
    });
    return {
      ok: false,
      statusCode: 500,
      message: error?.message || 'Unable to send payment link email.',
    };
  }


  if (transporter && smtpFromEmail) {
    providerAttempts.push({
      name: 'smtp',
      run: async () => {
        const info = await transporter.sendMail({
          from: smtpFromEmail,
          to: normalizedToEmail,
          subject,
          text,
          html,
        });
        const messageId = String(info?.messageId || '').trim();
        console.log('Payment link email send attempt result (SMTP):', {
          to: normalizedToEmail,
          from: smtpFromEmail,
          subject,
          statusCode: 202,
          messageId,
        });
        return { ok: true, delivery: 'smtp', provider: 'smtp', statusCode: 202, messageId };
      },
    });
  }

  if (!providerAttempts.length) {
    return {
      ok: false,
      statusCode: 503,
      message: 'Email service is not configured. Please contact support.',
    };
  }

  try {
    const info = await transporter.sendMail({
      from: fromEmail,
      to: normalizedToEmail,
      subject,
      text,
      html,
    });
    const messageId = String(info?.messageId || '').trim();
    console.log('Payment link email send attempt result (SMTP):', {
      to: normalizedToEmail,
      from: fromEmail,
      subject,
      statusCode: 202,
      messageId,
    });
    return { ok: true, delivery: 'smtp', statusCode: 202, messageId };
  } catch (error) {
    console.error('Failed to send booking payment link email via SMTP:', {
      to: normalizedToEmail,
      from: fromEmail,
      subject,
      error: String(error?.message || error),
    });
    return {
      ok: false,
      statusCode: 500,
      message: 'Unable to send payment link email. Please try again.',
    };
  }
}

async function sendOtpEmail(toEmail, otp, purpose = 'signup') {
  const normalizedToEmail = String(toEmail || '').trim().toLowerCase();
  const otpValue = String(otp || '').trim();
  const normalizedPurpose = String(purpose || '').trim().toLowerCase();
  const isPasswordReset = normalizedPurpose === 'password_reset';
  const isBookingReschedule = normalizedPurpose === 'booking_reschedule';
  const flowLabel = isBookingReschedule ? 'booking reschedule' : isPasswordReset ? 'password reset' : 'signup';

  const subject = isBookingReschedule
    ? 'Booking Reschedule Verification'
    : isPasswordReset
      ? 'Password Reset Verification'
      : 'Sign Up Verification';
  const heading = subject;
  const intro = isBookingReschedule
    ? 'Share this OTP with H2 House Of Health staff to confirm your booking reschedule.'
    : isPasswordReset
      ? 'Use the OTP below to continue resetting your password.'
      : 'Use the OTP below to complete your sign up.';
  const text = `${heading}\n\n${intro}\n\nOTP: ${otpValue}\nValid for: ${OTP_TTL_MINUTES} minutes\n\nIf you did not request this, please ignore this email.`;
  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #1f2937;">
      <h2 style="margin: 0 0 16px;">${heading}</h2>
      <p style="margin: 0 0 12px;">${intro}</p>
      <p style="margin: 0 0 8px;">Your OTP is:</p>
      <div style="display: inline-block; padding: 12px 18px; border-radius: 8px; background: #f3f4f6; font-size: 24px; font-weight: 700; letter-spacing: 4px;">
        ${otpValue}
      </div>
      <p style="margin: 16px 0 0;">This OTP is valid for ${OTP_TTL_MINUTES} minutes.</p>
      <p style="margin: 12px 0 0; color: #6b7280;">If you did not request this, please ignore this email.</p>
    </div>
  `;

  if (!isValidEmail(MAIL_FROM)) {
    if (ALLOW_DEV_OTP_FALLBACK) {
      return { ok: true, delivery: 'development-ui', message: `OTP generated for ${normalizedToEmail}. Use the development code shown below.` };
    }
    return { ok: false, statusCode: 500, message: 'MAIL_FROM is not configured.' };
  }

  if (!hasSesApiCredentials()) {
    if (ALLOW_DEV_OTP_FALLBACK) {
      return { ok: true, delivery: 'development-ui', message: `OTP generated for ${normalizedToEmail}. Use the development code shown below.` };
    }
    return { ok: false, statusCode: 500, message: 'Email service (SES) is not configured.' };
  }

  try {
    const traceId = `otp-${crypto.randomUUID()}`;
    const emailResult = await sendConfiguredEmail({
      to: normalizedToEmail,
      from: MAIL_FROM,
      subject,
      text,
      html,
      traceId,
    });
    console.log('[OTP][EMAIL] content accepted', {
      traceId,
      to: normalizedToEmail,
      subject,
      textBytes: Buffer.byteLength(text, 'utf8'),
      htmlBytes: Buffer.byteLength(html, 'utf8'),
      messageId: emailResult.messageId || '',
    });
    return {
      ok: true,
      ...emailResult,
      message: `${isBookingReschedule ? 'Booking reschedule' : isPasswordReset ? 'Password reset' : 'Signup'} OTP sent to ${normalizedToEmail}. It expires in ${OTP_TTL_MINUTES} minutes.`,
    };
  } catch (error) {
    console.error('Failed to send OTP email via SES:', {
      to: normalizedToEmail,
      from: MAIL_FROM,
      error: error?.message || error,
    });
    if (ALLOW_DEV_OTP_FALLBACK) {
      return {
        ok: true,
        delivery: 'development-ui',
        message: `OTP generated for ${normalizedToEmail}. Use the development code shown below.`,
      };
    }

    return {
      ok: false,
      statusCode: 500,
      message: 'Unable to send OTP email. Please try again.',
    };
  }
}

function migrate() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE,
      age INTEGER,
      gender TEXT,
      mobile TEXT,
      google_id TEXT,
      avatar_url TEXT,
      membership_status TEXT NOT NULL DEFAULT 'inactive',
      membership_plan TEXT,
      membership_started_at TEXT,
      membership_expires_at TEXT,
      membership_people_count INTEGER,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      refresh_token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_auth_sessions_user_id ON auth_sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires_at ON auth_sessions(expires_at);

    CREATE TABLE IF NOT EXISTS doctors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE,
      name TEXT NOT NULL,
      specialty TEXT NOT NULL,
      bio TEXT NOT NULL,
      experience_years INTEGER NOT NULL,
      consultation_fee INTEGER NOT NULL,
      available_days TEXT NOT NULL,
      approval_status TEXT NOT NULL DEFAULT 'approved',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      doctor_id INTEGER REFERENCES doctors(id),
      booking_group_id TEXT,
      client_name TEXT NOT NULL,
      client_email TEXT NOT NULL,
      client_phone TEXT NOT NULL,
      service_name TEXT NOT NULL,
      booking_date TEXT NOT NULL,
      booking_time TEXT NOT NULL,
      assigned_staff TEXT NOT NULL,
      status TEXT NOT NULL,
      payment_status TEXT NOT NULL DEFAULT 'unpaid',
      paid_at TEXT,
      payment_order_id TEXT,
      paid_amount_paise INTEGER,
      payment_reference TEXT,
      payment_method TEXT,
      is_topup_session INTEGER NOT NULL DEFAULT 0,
      reschedule_count INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      guest_name TEXT,
      guest_email TEXT,
      guest_phone TEXT,
      booking_type TEXT NOT NULL DEFAULT 'registered',
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS booking_email_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      event_name TEXT NOT NULL,
      recipient_email TEXT,
      message_id TEXT,
      sg_event_id TEXT,
      dedupe_key TEXT,
      detail TEXT,
      event_at TEXT NOT NULL,
      raw_payload TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS booking_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      note_text TEXT NOT NULL,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS pending_registrations (
      email TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts_left INTEGER NOT NULL,
      otp_verified INTEGER NOT NULL DEFAULT 0,
      registration_role TEXT NOT NULL DEFAULT 'user',
      doctor_profile_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pending_login_otps (
      email TEXT PRIMARY KEY,
      otp_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts_left INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS login_otps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mobile TEXT NOT NULL,
      otp TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pending_password_resets (
      email TEXT PRIMARY KEY,
      otp_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts_left INTEGER NOT NULL,
      verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pending_booking_reschedules (
      booking_id INTEGER PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
      otp_hash TEXT NOT NULL,
      booking_date TEXT NOT NULL,
      booking_time TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts_left INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS membership_payment_orders (
      order_id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      plan_id TEXT NOT NULL,
      people_count INTEGER NOT NULL DEFAULT 1,
      member_details_json TEXT,
      original_amount_paise INTEGER,
      discount_amount_paise INTEGER NOT NULL DEFAULT 0,
      coupon_id INTEGER REFERENCES coupons(id),
      coupon_code TEXT,
      amount_paise INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      payment_reference TEXT,
      paid_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS membership_subscriptions (
      subscription_id TEXT PRIMARY KEY,
      owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_id TEXT NOT NULL,
      people_count INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      started_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS membership_subscription_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subscription_id TEXT NOT NULL REFERENCES membership_subscriptions(subscription_id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      email TEXT NOT NULL,
      name TEXT NOT NULL,
      place TEXT NOT NULL,
      contact_number TEXT NOT NULL,
      is_registered INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(subscription_id, email)
    );

    CREATE TABLE IF NOT EXISTS coupons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      description TEXT,
      discount_type TEXT NOT NULL,
      discount_value REAL NOT NULL,
      commission_per_order_paise INTEGER NOT NULL DEFAULT 0,
      commission_by_product_json TEXT NOT NULL DEFAULT '{}',
      applies_to TEXT NOT NULL DEFAULT 'all',
      max_redemptions INTEGER,
      per_user_limit INTEGER NOT NULL DEFAULT 1,
      expires_at TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      coupon_type TEXT NOT NULL DEFAULT 'public',
      assigned_user_email TEXT,
      used_by TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1,
      valid_from TEXT,
      valid_till TEXT,
      recipient_email TEXT,
      recipient_name TEXT,
      festival_name TEXT,
      emailed_at TEXT,
      email_status TEXT,
      email_error TEXT,
      show_at_checkout INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS coupon_redemptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      coupon_id INTEGER NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      context_type TEXT NOT NULL,
      context_ref TEXT NOT NULL,
      discount_amount_paise INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cart_payment_orders (
      order_id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      original_amount_paise INTEGER NOT NULL,
      discount_amount_paise INTEGER NOT NULL DEFAULT 0,
      coupon_id INTEGER REFERENCES coupons(id),
      coupon_code TEXT,
      amount_paise INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      payment_reference TEXT,
      paid_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_discount_phones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone_key TEXT NOT NULL UNIQUE,
      phone_display TEXT NOT NULL,
      discount_percent REAL NOT NULL,
      redeemed_at TEXT,
      redeemed_booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_bookings_user_date
      ON bookings(user_id, booking_date, booking_time);
    CREATE INDEX IF NOT EXISTS idx_booking_email_events_booking_event_at
      ON booking_email_events(booking_id, event_at);
    CREATE INDEX IF NOT EXISTS idx_admin_discount_phones_phone_key
      ON admin_discount_phones(phone_key);
    CREATE INDEX IF NOT EXISTS idx_membership_subscription_members_email
      ON membership_subscription_members(email);
    CREATE INDEX IF NOT EXISTS idx_membership_subscriptions_owner
      ON membership_subscriptions(owner_user_id, status, expires_at);
  `);

  if (!hasColumn('users', 'role')) {
    db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
  }

  if (!hasColumn('users', 'age')) {
    db.exec('ALTER TABLE users ADD COLUMN age INTEGER');
  }

  if (!hasColumn('users', 'gender')) {
    db.exec('ALTER TABLE users ADD COLUMN gender TEXT');
  }

  if (!hasColumn('users', 'mobile')) {
    db.exec('ALTER TABLE users ADD COLUMN mobile TEXT');
  }

  if (!hasColumn('users', 'mobile_verified')) {
    db.exec('ALTER TABLE users ADD COLUMN mobile_verified INTEGER NOT NULL DEFAULT 0');
  }

  if (!hasColumn('users', 'google_id')) {
    db.exec('ALTER TABLE users ADD COLUMN google_id TEXT');
  }

  if (!hasColumn('users', 'avatar_url')) {
    db.exec('ALTER TABLE users ADD COLUMN avatar_url TEXT');
  }

  if (!hasColumn('users', 'membership_status')) {
    db.exec("ALTER TABLE users ADD COLUMN membership_status TEXT NOT NULL DEFAULT 'inactive'");
  }

  if (!hasColumn('users', 'membership_plan')) {
    db.exec('ALTER TABLE users ADD COLUMN membership_plan TEXT');
  }

  if (!hasColumn('users', 'membership_started_at')) {
    db.exec('ALTER TABLE users ADD COLUMN membership_started_at TEXT');
  }

  if (!hasColumn('users', 'membership_expires_at')) {
    db.exec('ALTER TABLE users ADD COLUMN membership_expires_at TEXT');
  }

  if (!hasColumn('users', 'membership_people_count')) {
    db.exec('ALTER TABLE users ADD COLUMN membership_people_count INTEGER');
  }

  if (!hasColumn('users', 'membership_subscription_id')) {
    db.exec('ALTER TABLE users ADD COLUMN membership_subscription_id TEXT');
  }

  makeUsersEmailNullable();

  if (!hasColumn('bookings', 'doctor_id')) {
    db.exec('ALTER TABLE bookings ADD COLUMN doctor_id INTEGER REFERENCES doctors(id)');
  }

  if (!hasColumn('bookings', 'booking_group_id')) {
    db.exec('ALTER TABLE bookings ADD COLUMN booking_group_id TEXT');
  }

  if (!hasColumn('doctors', 'user_id')) {
    db.exec('ALTER TABLE doctors ADD COLUMN user_id INTEGER');
  }

  if (!hasColumn('doctors', 'approval_status')) {
    db.exec("ALTER TABLE doctors ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'approved'");
  }

  if (!hasColumn('pending_registrations', 'registration_role')) {
    db.exec("ALTER TABLE pending_registrations ADD COLUMN registration_role TEXT NOT NULL DEFAULT 'user'");
  }

  if (!hasColumn('pending_registrations', 'doctor_profile_json')) {
    db.exec('ALTER TABLE pending_registrations ADD COLUMN doctor_profile_json TEXT');
  }

  if (!hasColumn('pending_registrations', 'otp_verified')) {
    db.exec("ALTER TABLE pending_registrations ADD COLUMN otp_verified INTEGER NOT NULL DEFAULT 0");
  }

  if (!hasColumn('pending_registrations', 'mobile')) {
    db.exec('ALTER TABLE pending_registrations ADD COLUMN mobile TEXT');
  }

  if (!hasColumn('login_otps', 'purpose')) {
    db.exec("ALTER TABLE login_otps ADD COLUMN purpose TEXT NOT NULL DEFAULT 'login'");
  }

  if (!hasColumn('pending_password_resets', 'verified')) {
    db.exec("ALTER TABLE pending_password_resets ADD COLUMN verified INTEGER NOT NULL DEFAULT 0");
  }

  if (hasTable('membership_payment_orders') && !hasColumn('membership_payment_orders', 'people_count')) {
    db.exec("ALTER TABLE membership_payment_orders ADD COLUMN people_count INTEGER NOT NULL DEFAULT 1");
  }

  if (hasTable('membership_payment_orders') && !hasColumn('membership_payment_orders', 'member_details_json')) {
    db.exec('ALTER TABLE membership_payment_orders ADD COLUMN member_details_json TEXT');
  }

  if (hasTable('membership_payment_orders') && !hasColumn('membership_payment_orders', 'original_amount_paise')) {
    db.exec('ALTER TABLE membership_payment_orders ADD COLUMN original_amount_paise INTEGER');
  }

  if (hasTable('membership_payment_orders') && !hasColumn('membership_payment_orders', 'discount_amount_paise')) {
    db.exec("ALTER TABLE membership_payment_orders ADD COLUMN discount_amount_paise INTEGER NOT NULL DEFAULT 0");
  }

  if (hasTable('membership_payment_orders') && !hasColumn('membership_payment_orders', 'coupon_id')) {
    db.exec('ALTER TABLE membership_payment_orders ADD COLUMN coupon_id INTEGER REFERENCES coupons(id)');
  }

  if (hasTable('membership_payment_orders') && !hasColumn('membership_payment_orders', 'coupon_code')) {
    db.exec('ALTER TABLE membership_payment_orders ADD COLUMN coupon_code TEXT');
  }

  if (hasTable('coupons') && !hasColumn('coupons', 'recipient_email')) {
    db.exec('ALTER TABLE coupons ADD COLUMN recipient_email TEXT');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'commission_per_order_paise')) {
    db.exec('ALTER TABLE coupons ADD COLUMN commission_per_order_paise INTEGER NOT NULL DEFAULT 0');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'commission_type')) {
    db.exec("ALTER TABLE coupons ADD COLUMN commission_type TEXT NOT NULL DEFAULT 'flat'");
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'commission_rate')) {
    db.exec('ALTER TABLE coupons ADD COLUMN commission_rate REAL NOT NULL DEFAULT 0');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'commission_by_product_json')) {
    db.exec("ALTER TABLE coupons ADD COLUMN commission_by_product_json TEXT NOT NULL DEFAULT '{}'");
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'coupon_type')) {
    db.exec("ALTER TABLE coupons ADD COLUMN coupon_type TEXT NOT NULL DEFAULT 'public'");
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'assigned_user_email')) {
    db.exec('ALTER TABLE coupons ADD COLUMN assigned_user_email TEXT');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'used_by')) {
    db.exec("ALTER TABLE coupons ADD COLUMN used_by TEXT NOT NULL DEFAULT '[]'");
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'is_active')) {
    db.exec('ALTER TABLE coupons ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'valid_from')) {
    db.exec('ALTER TABLE coupons ADD COLUMN valid_from TEXT');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'valid_till')) {
    db.exec('ALTER TABLE coupons ADD COLUMN valid_till TEXT');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'recipient_name')) {
    db.exec('ALTER TABLE coupons ADD COLUMN recipient_name TEXT');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'festival_name')) {
    db.exec('ALTER TABLE coupons ADD COLUMN festival_name TEXT');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'emailed_at')) {
    db.exec('ALTER TABLE coupons ADD COLUMN emailed_at TEXT');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'email_status')) {
    db.exec('ALTER TABLE coupons ADD COLUMN email_status TEXT');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'email_error')) {
    db.exec('ALTER TABLE coupons ADD COLUMN email_error TEXT');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'portal')) {
    db.exec("ALTER TABLE coupons ADD COLUMN portal TEXT NOT NULL DEFAULT 'booking'");
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'influencer_id')) {
    db.exec('ALTER TABLE coupons ADD COLUMN influencer_id INTEGER REFERENCES merch_influencers(id)');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'scope_rules_json')) {
    db.exec('ALTER TABLE coupons ADD COLUMN scope_rules_json TEXT');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'tracking_slug')) {
    db.exec('ALTER TABLE coupons ADD COLUMN tracking_slug TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS idx_coupons_tracking_slug ON coupons(tracking_slug)');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'show_at_checkout')) {
    db.exec('ALTER TABLE coupons ADD COLUMN show_at_checkout INTEGER NOT NULL DEFAULT 1');
  }
  if (!hasTable('merch_coupon_clicks')) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS merch_coupon_clicks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        coupon_id INTEGER NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
        coupon_code TEXT NOT NULL,
        tracking_slug TEXT NOT NULL,
        ip_hash TEXT,
        user_agent TEXT,
        referer TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_merch_coupon_clicks_coupon_id ON merch_coupon_clicks(coupon_id);
      CREATE INDEX IF NOT EXISTS idx_merch_coupon_clicks_coupon_ip ON merch_coupon_clicks(coupon_id, ip_hash);
    `);
  }
  if (hasTable('coupons')) {
    db.exec(`
      UPDATE coupons
      SET coupon_type = CASE
          WHEN LOWER(TRIM(COALESCE(coupon_type, ''))) IN ('public', 'private', 'friends_family', 'influencer') THEN LOWER(TRIM(coupon_type))
          WHEN TRIM(COALESCE(assigned_user_email, recipient_email, '')) <> '' THEN 'private'
          ELSE 'public'
        END,
        assigned_user_email = COALESCE(NULLIF(TRIM(assigned_user_email), ''), NULLIF(TRIM(recipient_email), '')),
        used_by = CASE
          WHEN used_by IS NULL OR TRIM(used_by) = '' THEN '[]'
          ELSE used_by
        END,
        is_active = CASE
          WHEN is_active IS NULL THEN COALESCE(active, 1)
          ELSE is_active
        END,
        valid_till = COALESCE(valid_till, expires_at);
    `);
  }
  if (hasTable('admin_discount_phones') && !hasColumn('admin_discount_phones', 'redeemed_at')) {
    db.exec('ALTER TABLE admin_discount_phones ADD COLUMN redeemed_at TEXT');
  }
  if (hasTable('admin_discount_phones') && !hasColumn('admin_discount_phones', 'redeemed_booking_id')) {
    db.exec('ALTER TABLE admin_discount_phones ADD COLUMN redeemed_booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL');
  }

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_doctors_user_id
      ON doctors(user_id)
      WHERE user_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_bookings_doctor_slot_active
      ON bookings(doctor_id, booking_date, booking_time)
      WHERE status IN ('pending', 'booked', 'confirmed');

    CREATE INDEX IF NOT EXISTS idx_bookings_service_slot_active
      ON bookings(service_name, booking_date, booking_time)
      WHERE status IN ('pending', 'booked', 'confirmed');

    CREATE INDEX IF NOT EXISTS idx_membership_payment_orders_user_status
      ON membership_payment_orders(user_id, status, created_at);

    CREATE INDEX IF NOT EXISTS idx_bookings_group_id
      ON bookings(booking_group_id);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_email_events_sg_event_id
      ON booking_email_events(sg_event_id)
      WHERE sg_event_id IS NOT NULL AND sg_event_id <> '';

    CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_email_events_dedupe_key
      ON booking_email_events(dedupe_key)
      WHERE dedupe_key IS NOT NULL AND dedupe_key <> '';

    CREATE INDEX IF NOT EXISTS idx_booking_notes_booking_created
      ON booking_notes(booking_id, created_at);

    CREATE INDEX IF NOT EXISTS idx_coupons_code
      ON coupons(code);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_coupon_redemptions_context
      ON coupon_redemptions(coupon_id, user_id, context_type, context_ref);

    CREATE INDEX IF NOT EXISTS idx_cart_payment_orders_user_status
      ON cart_payment_orders(user_id, status, created_at);
  `);

  if (!hasColumn('bookings', 'payment_status')) {
    db.exec("ALTER TABLE bookings ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'unpaid'");
  }

  if (!hasColumn('bookings', 'paid_at')) {
    db.exec('ALTER TABLE bookings ADD COLUMN paid_at TEXT');
  }

  if (!hasColumn('bookings', 'payment_reference')) {
    db.exec('ALTER TABLE bookings ADD COLUMN payment_reference TEXT');
  }

  if (!hasColumn('bookings', 'payment_method')) {
    db.exec('ALTER TABLE bookings ADD COLUMN payment_method TEXT');
  }

  if (!hasColumn('bookings', 'payment_order_id')) {
    db.exec('ALTER TABLE bookings ADD COLUMN payment_order_id TEXT');
  }
  if (!hasColumn('bookings', 'paid_amount_paise')) {
    db.exec('ALTER TABLE bookings ADD COLUMN paid_amount_paise INTEGER');
  }
  if (!hasColumn('bookings', 'is_topup_session')) {
    db.exec("ALTER TABLE bookings ADD COLUMN is_topup_session INTEGER NOT NULL DEFAULT 0");
  }
  if (!hasColumn('bookings', 'reschedule_count')) {
    db.exec("ALTER TABLE bookings ADD COLUMN reschedule_count INTEGER NOT NULL DEFAULT 0");
  }
  if (!hasColumn('bookings', 'payment_link_recipient_email')) {
    db.exec('ALTER TABLE bookings ADD COLUMN payment_link_recipient_email TEXT');
  }
  if (!hasColumn('bookings', 'payment_link_emailed_at')) {
    db.exec('ALTER TABLE bookings ADD COLUMN payment_link_emailed_at TEXT');
  }
  if (!hasColumn('bookings', 'payment_link_email_status')) {
    db.exec('ALTER TABLE bookings ADD COLUMN payment_link_email_status TEXT');
  }
  if (!hasColumn('bookings', 'payment_link_email_error')) {
    db.exec('ALTER TABLE bookings ADD COLUMN payment_link_email_error TEXT');
  }
  if (!hasColumn('bookings', 'payment_link_delivery_status')) {
    db.exec('ALTER TABLE bookings ADD COLUMN payment_link_delivery_status TEXT');
  }
  if (!hasColumn('bookings', 'payment_link_delivery_detail')) {
    db.exec('ALTER TABLE bookings ADD COLUMN payment_link_delivery_detail TEXT');
  }
  if (!hasColumn('bookings', 'payment_link_email_event')) {
    db.exec('ALTER TABLE bookings ADD COLUMN payment_link_email_event TEXT');
  }
  if (!hasColumn('bookings', 'payment_link_email_event_at')) {
    db.exec('ALTER TABLE bookings ADD COLUMN payment_link_email_event_at TEXT');
  }
  if (!hasColumn('bookings', 'guest_name')) {
    db.exec('ALTER TABLE bookings ADD COLUMN guest_name TEXT');
  }
  if (!hasColumn('bookings', 'guest_email')) {
    db.exec('ALTER TABLE bookings ADD COLUMN guest_email TEXT');
  }
  if (!hasColumn('bookings', 'guest_phone')) {
    db.exec('ALTER TABLE bookings ADD COLUMN guest_phone TEXT');
  }
  if (!hasColumn('bookings', 'booking_type')) {
    db.exec("ALTER TABLE bookings ADD COLUMN booking_type TEXT NOT NULL DEFAULT 'registered'");
  }
  db.exec(`
    UPDATE bookings
    SET is_topup_session = 1
    WHERE LOWER(COALESCE(payment_reference, '')) = 'buy_extra'
       OR (
         booking_group_id LIKE 'hydrogen_%'
         AND LOWER(COALESCE(notes, '')) LIKE 'hydrogen package%'
         AND LOWER(COALESCE(payment_reference, '')) NOT IN ('', 'membership', 'cash')
       );

    UPDATE bookings
    SET reschedule_count = CASE
      WHEN LOWER(COALESCE(notes, '')) LIKE '%rescheduled by user from%' THEN 1
      ELSE COALESCE(reschedule_count, 0)
    END
    WHERE COALESCE(reschedule_count, 0) = 0;
  `);
  if (hasTable('booking_email_events') && !hasColumn('booking_email_events', 'dedupe_key')) {
    db.exec('ALTER TABLE booking_email_events ADD COLUMN dedupe_key TEXT');
  }

  db.exec(`
    UPDATE bookings
    SET payment_status = CASE
      WHEN status IN ('booked', 'confirmed', 'completed') THEN 'paid'
      ELSE 'unpaid'
    END
    WHERE payment_status IS NULL OR payment_status = '';
  `);

  db.exec(`
    UPDATE membership_payment_orders
    SET original_amount_paise = amount_paise
    WHERE original_amount_paise IS NULL;
  `);

  db.exec("UPDATE users SET role = 'user' WHERE role IS NULL OR role = ''");
  db.exec("UPDATE users SET role = 'user' WHERE role = 'doctor'");
  db.exec("UPDATE users SET membership_status = 'inactive' WHERE membership_status IS NULL OR membership_status = ''");
  db.exec("UPDATE doctors SET approval_status = 'approved' WHERE approval_status IS NULL OR approval_status = ''");

  backfillPaidBookingAmounts();
  backfillMembershipSubscriptionsFromOrders();
  refreshMembershipSubscriptionStates();
  const linkedSubscriptions = db
    .prepare(
      `SELECT DISTINCT subscription_id AS subscriptionId
       FROM membership_subscription_members
       WHERE user_id IS NOT NULL`
    )
    .all();
  linkedSubscriptions.forEach((row) => {
    syncMembershipStatusForSubscription(row.subscriptionId);
  });
}

function seedDoctors() {
  const existing = db.prepare('SELECT id FROM doctors LIMIT 1').get();
  if (existing) return;

  const now = new Date().toISOString();
  const insert = db.prepare(
    `INSERT INTO doctors (
      user_id, name, specialty, bio, experience_years, consultation_fee, available_days, approval_status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const doctors = [
    [
      null,
      'Dr. Olivia Bennett',
      'Physiotherapy',
      'Focuses on sports injury recovery and postural correction plans.',
      11,
      90,
      'Mon, Wed, Fri',
      'approved',
      now,
    ],
    [
      null,
      'Dr. Ethan Brooks',
      'Chiropractic Care',
      'Specializes in spinal alignment and chronic lower-back pain treatment.',
      14,
      110,
      'Tue, Thu, Sat',
      'approved',
      now,
    ],
  ];

  const txn = db.transaction((rows) => {
    for (const row of rows) insert.run(...row);
  });

  txn(doctors);
}

function seedAdmin() {
  const email = normalizeEnvValue(process.env.ADMIN_LOGIN_EMAIL || 'h2houseofhealth@gmail.com').toLowerCase();
  const initialPassword = normalizeEnvValue(process.env.ADMIN_INITIAL_PASSWORD);
  if (!email || !initialPassword) {
    if (IS_PRODUCTION) {
      console.warn('ADMIN_INITIAL_PASSWORD is not configured; skipping automatic production admin creation/reset.');
    }
    return;
  }
  const defaultPasswordHash = bcrypt.hashSync(initialPassword, 10);
  const existing = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(email);

  if (!existing) {
    const legacyAdmin = db.prepare("SELECT id FROM users WHERE email = 'admin@h2health.local'").get();
    if (legacyAdmin) {
      db.prepare("UPDATE users SET email = ?, password_hash = ?, role = 'admin' WHERE id = ?")
        .run(email, defaultPasswordHash, legacyAdmin.id);
      return;
    }

    db.prepare(
      `INSERT INTO users (name, email, password_hash, role, created_at)
       VALUES (?, ?, ?, 'admin', datetime('now'))`
    ).run('H2', email, defaultPasswordHash);
    return;
  }

  db.prepare("UPDATE users SET role = 'admin' WHERE email = ?").run(email);

  const existingPasswordHash = String(existing.password_hash || '').trim();
  if (!existingPasswordHash) {
    db.prepare('UPDATE users SET password_hash = ? WHERE email = ?').run(defaultPasswordHash, email);
  }
}

function rateLimit({ windowMs, max }) {
  return (req, res, next) => {
    const key = `${req.ip}:${req.path}`;
    const now = Date.now();
    const row = requestCounters.get(key) || { count: 0, resetAt: now + windowMs };

    if (now > row.resetAt) {
      row.count = 0;
      row.resetAt = now + windowMs;
    }

    row.count += 1;
    requestCounters.set(key, row);

    if (row.count > max) {
      return res.status(429).json({ message: 'Too many requests. Please try again shortly.' });
    }

    return next();
  };
}

// Periodically clean up expired rate-limit buckets to prevent memory leaks under load
setInterval(() => {
  const now = Date.now();
  for (const [key, row] of requestCounters.entries()) {
    if (now > row.resetAt) {
      requestCounters.delete(key);
    }
  }
}, 120_000).unref();
