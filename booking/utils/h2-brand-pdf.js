'use strict';

const fs = require('fs');
const path = require('path');

let puppeteer;
try {
  puppeteer = require('puppeteer');
} catch {
  puppeteer = null;
}

const BOOKING_DIR = path.resolve(__dirname, '..');

const H2_BRAND_INFO = Object.freeze({
  companyName: 'Vasporixus Apex Therapeutics LLP',
  brandName: 'H2 House of Health',
  gstin: '36ABBFV3058K1ZW',
  phones: '91000 56979, 91000 86979',
  email: 'hello@h2houseofhealth.com',
  addressLine1: '47A, Journalist Colony, Road No:70,',
  addressLine2: 'Jubilee Hills, Hyderabad - 500033',
  website: 'www.h2houseofhealth.com',
  primaryColor: '#AE5431',
  primaryDark: '#963F22',
  borderColor: 'rgba(174, 84, 49, 0.35)',
  tintBg: '#FBF6F3',
});

let cachedBrandAssets = null;

function readPngAsDataUri(filePath, fallbackPath) {
  try {
    if (fs.existsSync(filePath)) {
      return `data:image/png;base64,${fs.readFileSync(filePath).toString('base64')}`;
    }
  } catch (err) {
    console.error(`Failed to load brand asset ${path.basename(filePath)}:`, err.message);
  }
  return fallbackPath;
}

/**
 * Load the exact H2 letterhead logo and top banner artwork used by customer invoices.
 */
function getH2BrandAssets() {
  if (cachedBrandAssets) return cachedBrandAssets;
  cachedBrandAssets = Object.freeze({
    logoDataUri: readPngAsDataUri(
      path.join(BOOKING_DIR, 'assets', 'brand', 'H2_Logo.png'),
      '/booking/assets/brand/H2_Logo.png'
    ),
    pageBgDataUri: readPngAsDataUri(
      path.join(BOOKING_DIR, 'assets', 'invoice-page.png'),
      '/booking/assets/invoice-page.png'
    ),
  });
  return cachedBrandAssets;
}

/**
 * Locate a usable Chrome / Chromium binary across macOS and Linux EC2 environments.
 */
function findChromeExecutable() {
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
  for (const candidate of systemCandidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {}
  }

  const cacheDirs = [
    path.join(BOOKING_DIR, '..', '.cache', 'puppeteer'),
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

function escapeHeaderHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Render an A4 HTML report document to a print-ready PDF Buffer with running footer & page numbers.
 */
async function renderBrandHtmlToPdfBuffer(html, { footerLeftText = '' } = {}) {
  if (!puppeteer) {
    throw new Error('Puppeteer is not available in this environment for PDF generation.');
  }

  let browser;
  try {
    browser = await puppeteer.launch(getPuppeteerLaunchOptions());
    const page = await browser.newPage();
    await page.setViewport({ width: 1240, height: 1754, deviceScaleFactor: 1 });
    await page.setContent(String(html || ''), {
      waitUntil: ['load', 'domcontentloaded'],
      timeout: 20000,
    });

    const leftFooter = footerLeftText || `${H2_BRAND_INFO.companyName} · ${H2_BRAND_INFO.brandName} · ${H2_BRAND_INFO.website}`;
    const footerTemplate = `
      <div style="width:100%;padding:0 14mm;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:8.5px;color:#6b7280;display:flex;justify-content:space-between;align-items:center;border-top:1px solid rgba(174,84,49,0.22);padding-top:4px;box-sizing:border-box;">
        <span>${escapeHeaderHtml(leftFooter)}</span>
        <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
      </div>
    `;

    const pdfData = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: false,
      displayHeaderFooter: true,
      headerTemplate: '<div style="font-size:1px;"></div>',
      footerTemplate,
      margin: {
        top: '12mm',
        right: '12mm',
        bottom: '18mm',
        left: '12mm',
      },
    });
    return Buffer.from(pdfData);
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}

module.exports = {
  H2_BRAND_INFO,
  getH2BrandAssets,
  findChromeExecutable,
  getPuppeteerLaunchOptions,
  renderBrandHtmlToPdfBuffer,
};
