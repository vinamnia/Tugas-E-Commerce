/* ==========================================================
   FUNSTUFF - Laporan Google Analytics 4 Data API (Vercel Serverless Function)
   Lokasi file: /api/ga4-report.js

   ENV VARIABLES (Vercel > Project > Settings > Environment Variables):
     GA4_PROPERTY_ID           WAJIB. Numeric Property ID GA4 (contoh: 123456789).
                               Bukan Measurement ID (G-8VKQNHLM92).
     GA4_SERVICE_ACCOUNT_JSON  WAJIB. Isi file JSON key Service Account Google Cloud.
     ADMIN_PIN                 opsional, default 'funstuff2026' (samakan dengan index.html).

   Jika env var belum diisi, endpoint TIDAK error 500: membalas
   { configured: false, reason: '...' } agar dashboard admin tetap berjalan.
   ========================================================== */

const crypto = require('crypto');

const GA4_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';

function base64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function parseServiceAccount(raw) {
  if (!raw) return null;
  let str = String(raw).trim();
  if (!str.startsWith('{')) {
    try {
      str = Buffer.from(str, 'base64').toString('utf8').trim();
    } catch (e) {
      return null;
    }
  }
  try {
    const obj = JSON.parse(str);
    if (obj && obj.private_key) {
      obj.private_key = String(obj.private_key).replace(/\\n/g, '\n');
    }
    return obj;
  } catch (e) {
    return null;
  }
}

async function getAccessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64url(JSON.stringify({
    iss: sa.client_email,
    scope: GA4_SCOPE,
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  }));

  const unsigned = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const signature = base64url(signer.sign(sa.private_key));
  const assertion = `${unsigned}.${signature}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    })
  });

  if (!res.ok) {
    throw new Error('OAuth Google gagal: ' + (await res.text()));
  }
  const data = await res.json();
  if (!data.access_token) throw new Error('Access token Google kosong');
  return data.access_token;
}

async function runGa4Report(propertyId, token, body) {
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(propertyId)}:runReport`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    throw new Error('GA4 Data API: ' + (await res.text()));
  }
  return res.json();
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const expectedPin = process.env.ADMIN_PIN || 'funstuff2026';
  const reqPin = req.headers['x-admin-pin'] || '';
  if (reqPin !== expectedPin) {
    return res.status(401).json({ error: 'PIN admin tidak valid' });
  }

  const propertyId = (process.env.GA4_PROPERTY_ID || '564226128').trim();
  const sa = parseServiceAccount(process.env.GA4_SERVICE_ACCOUNT_JSON);

  if (!propertyId || !sa || !sa.client_email || !sa.private_key) {
    return res.status(200).json({
      configured: false,
      reason: 'GA4_SERVICE_ACCOUNT_JSON belum dikonfigurasi di Environment Variables Vercel (Property ID: 564226128).'
    });
  }

  const rawDays = parseInt((req.query && req.query.days) || '7', 10);
  const days = rawDays === 30 ? 30 : 7;
  const dateRanges = [{ startDate: `${days}daysAgo`, endDate: 'today' }];

  try {
    const token = await getAccessToken(sa);

    const [summaryRaw, sourcesRaw] = await Promise.all([
      runGa4Report(propertyId, token, {
        dateRanges,
        metrics: [
          { name: 'activeUsers' },
          { name: 'sessions' },
          { name: 'screenPageViews' },
          { name: 'ecommercePurchases' }
        ]
      }),
      runGa4Report(propertyId, token, {
        dateRanges,
        dimensions: [{ name: 'sessionSource' }, { name: 'sessionMedium' }],
        metrics: [{ name: 'sessions' }, { name: 'activeUsers' }, { name: 'screenPageViews' }],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        limit: 10
      })
    ]);

    const vals = (summaryRaw.rows && summaryRaw.rows[0] && summaryRaw.rows[0].metricValues) || [];
    const num = idx => Number((vals[idx] && vals[idx].value) || 0);

    const sources = (sourcesRaw.rows || []).map(row => ({
      source: (row.dimensionValues && row.dimensionValues[0] && row.dimensionValues[0].value) || '(direct)',
      medium: (row.dimensionValues && row.dimensionValues[1] && row.dimensionValues[1].value) || '(none)',
      sessions: Number((row.metricValues && row.metricValues[0] && row.metricValues[0].value) || 0),
      activeUsers: Number((row.metricValues && row.metricValues[1] && row.metricValues[1].value) || 0),
      pageViews: Number((row.metricValues && row.metricValues[2] && row.metricValues[2].value) || 0)
    }));

    return res.status(200).json({
      configured: true,
      days,
      summary: {
        activeUsers: num(0),
        sessions: num(1),
        pageViews: num(2),
        purchases: num(3)
      },
      sources
    });
  } catch (e) {
    console.error('ga4-report error:', e);
    return res.status(500).json({ error: String(e.message || e).slice(0, 220) });
  }
};
