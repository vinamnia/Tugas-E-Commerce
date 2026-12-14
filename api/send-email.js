/* ==========================================================
   FUNSTUFF - Notifikasi email via Brevo (Vercel Serverless Function)
   Lokasi file: /api/send-email.js (sejajar dengan index.html)

   ENV VARIABLES (Vercel > Project > Settings > Environment Variables):
     BREVO_API_KEY       WAJIB. API key dari Brevo (SMTP & API > API Keys). Tanpa ini email dilewati.
     BREVO_SENDER_EMAIL  opsional, default funstuff.funmerch@gmail.com (harus terverifikasi di Brevo)
     BREVO_SENDER_NAME   opsional, default Funstuff
     SHOPEE_LINK         opsional, default https://id.shp.ee/mf7bSr7F (hanya dipakai di Email 2)
     SUPABASE_URL        (opsional, default sama dengan index.html)
     SUPABASE_KEY        (opsional, default sama dengan index.html)

   Jika BREVO_API_KEY belum diisi, fungsi TIDAK error: hanya membalas
   { skipped: true }, sehingga checkout dan admin tetap berjalan.

   Keamanan: email dibangun dari data order di Supabase, bukan dari
   body request. Browser hanya mengirim type dan orderId.
   ========================================================== */

const CFG = {
  /* API key HANYA dari Environment Variables, jangan ditulis di file ini */
  brevoKey: process.env.BREVO_API_KEY || '',
  /* Nilai non-rahasia: pakai env bila ada, kalau tidak pakai default di bawah */
  senderEmail: process.env.BREVO_SENDER_EMAIL || 'funstuff.funmerch@gmail.com',
  senderName: process.env.BREVO_SENDER_NAME || 'Funstuff',
  shopeeLink: process.env.SHOPEE_LINK || 'https://id.shp.ee/mf7bSr7F',
  supabaseUrl: process.env.SUPABASE_URL || 'https://erefqopwvqsmjemhcqko.supabase.co',
  supabaseKey: process.env.SUPABASE_KEY || 'sb_publishable_ktc7tmkX4TDs1MN72R6fkg_tMPZJNnj'
};

const STATUS_PAID = 'LUNAS / DIPROSES';

/* ---------- 1. Akses data order (Supabase REST) ---------- */
const sbHeaders = () => ({
  apikey: CFG.supabaseKey,
  Authorization: 'Bearer ' + CFG.supabaseKey,
  'Content-Type': 'application/json'
});

async function getOrder(id) {
  const res = await fetch(`${CFG.supabaseUrl}/rest/v1/orders?select=*&id=eq.${encodeURIComponent(id)}`, { headers: sbHeaders() });
  if (!res.ok) throw new Error('Supabase: ' + (await res.text()));
  const rows = await res.json();
  return rows[0] || null;
}

async function markSent(id, column) {
  const res = await fetch(`${CFG.supabaseUrl}/rest/v1/orders?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { ...sbHeaders(), Prefer: 'return=minimal' },
    body: JSON.stringify({ [column]: new Date().toISOString() })
  });
  if (!res.ok) throw new Error('Supabase: ' + (await res.text()));
}

/* ---------- 2. Template email ---------- */
const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const rp = n => 'Rp' + Number(n || 0).toLocaleString('id-ID');

function itemsHtml(items) {
  return (items || []).map(i =>
    `<tr><td style="padding:6px 0">${esc(i.name)} x${i.qty}</td><td style="padding:6px 0;text-align:right">${rp(i.price * i.qty)}</td></tr>`
  ).join('');
}

function layout(title, bodyHtml) {
  return `<!doctype html><html><body style="margin:0;background:#fbf6f1;font-family:Arial,sans-serif;color:#2b1719">
  <div style="max-width:560px;margin:0 auto;padding:24px">
    <div style="background:#7a1014;color:#fff;padding:18px 24px;border-radius:14px 14px 0 0;font-weight:bold;font-size:18px">FUNSTUFF</div>
    <div style="background:#fff;padding:24px;border-radius:0 0 14px 14px">
      <h2 style="margin:0 0 12px;color:#7a1014">${esc(title)}</h2>
      ${bodyHtml}
      <p style="font-size:12px;color:#888;margin-top:24px">Email ini dikirim otomatis. Balas lewat WhatsApp CS jika ada pertanyaan.</p>
    </div></div></body></html>`;
}

function orderSummary(o) {
  return `<p style="margin:12px 0 4px">No. pesanan: <strong>#${esc(o.id)}</strong></p>
  <table style="width:100%;border-collapse:collapse;font-size:14px">${itemsHtml(o.items)}
    <tr><td style="padding-top:10px;border-top:1px solid #eee"><strong>Total transfer</strong></td>
    <td style="padding-top:10px;border-top:1px solid #eee;text-align:right"><strong>${rp(o.total)}</strong> <span style="color:#888">(termasuk kode unik ${esc(o.unique_code)})</span></td></tr>
  </table>`;
}

const TEMPLATES = {
  /* Email 1: pesanan diterima. TIDAK ADA link Shopee di sini. */
  order_received: o => ({
    subject: `Pesanan #${o.id} diterima, menunggu konfirmasi`,
    html: layout('Pesanan kamu sudah kami terima', `
      <p>Halo ${esc(o.customer_name)}, terima kasih sudah belanja di Funstuff.</p>
      <p>Status pesanan saat ini: <strong>Menunggu Konfirmasi Admin</strong>.</p>
      <p>Semua produk berstatus <strong>Pre-Order 14 hari</strong>. Pengiriman dilakukan melalui <strong>Shopee</strong>, dan link Shopee akan kami kirimkan ke email ini setelah pembayaran kamu dikonfirmasi admin.</p>
      ${orderSummary(o)}`),
    text: `Halo ${o.customer_name}, pesananmu #${o.id} sudah kami terima. Status: Menunggu Konfirmasi Admin. Produk Pre-Order 14 hari, pengiriman via Shopee. Link Shopee akan dikirim setelah pembayaran dikonfirmasi admin. Total transfer: ${rp(o.total)}.`
  }),

  /* Email 2: pembayaran dikonfirmasi. Link Shopee disertakan. */
  po_confirmed: o => {
    const link = CFG.shopeeLink
      ? `<p style="margin:20px 0"><a href="${esc(CFG.shopeeLink)}" style="background:#b5121b;color:#fff;text-decoration:none;padding:12px 20px;border-radius:999px;font-weight:bold;display:inline-block">Buka Toko Shopee Funstuff</a></p>`
      : `<p>Link Shopee akan kami kirimkan segera.</p>`;
    return {
      subject: `Pembayaran #${o.id} dikonfirmasi, pesanan masuk proses PO`,
      html: layout('Pembayaran kamu sudah dikonfirmasi', `
        <p>Halo ${esc(o.customer_name)}, pembayaranmu sudah kami verifikasi.</p>
        <p>Pesanan masuk proses <strong>Pre-Order 14 hari</strong>. Proses pengiriman dilakukan di Shopee melalui link berikut:</p>
        ${link}
        ${orderSummary(o)}`),
      text: `Halo ${o.customer_name}, pembayaranmu untuk pesanan #${o.id} sudah dikonfirmasi. Pesanan masuk proses Pre-Order 14 hari. Pengiriman dilakukan di Shopee: ${CFG.shopeeLink || '(link akan menyusul)'}`
    };
  }
};

/* ---------- 3. Pengiriman via Brevo ---------- */
async function sendBrevo({ to, name, subject, html, text }) {
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': CFG.brevoKey, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: CFG.senderName, email: CFG.senderEmail },
      to: [{ email: to, name: name || to }],
      subject, htmlContent: html, textContent: text
    })
  });
  if (!res.ok) throw new Error('Brevo: ' + (await res.text()));
  return res.json();
}

/* ---------- 4. Handler utama ---------- */
module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const { type, orderId } = body;
  if (!TEMPLATES[type] || !orderId) return res.status(400).json({ error: 'type atau orderId tidak valid' });

  try {
    const order = await getOrder(orderId);
    if (!order) return res.status(404).json({ error: 'Pesanan tidak ditemukan' });
    if (!order.customer_email) return res.status(200).json({ skipped: true, reason: 'email customer kosong' });

    const flag = type === 'order_received' ? 'email_received_sent_at' : 'email_po_sent_at';
    if (order[flag]) return res.status(200).json({ skipped: true, reason: 'sudah pernah dikirim' });
    if (type === 'po_confirmed' && order.status !== STATUS_PAID) {
      return res.status(200).json({ skipped: true, reason: 'status belum lunas' });
    }
    if (!CFG.brevoKey || !CFG.senderEmail) {
      return res.status(200).json({ skipped: true, reason: 'Brevo belum disetup (BREVO_API_KEY / BREVO_SENDER_EMAIL kosong)' });
    }

    const mail = TEMPLATES[type](order);
    await sendBrevo({ to: order.customer_email, name: order.customer_name, ...mail });
    await markSent(orderId, flag);
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('send-email error:', e);
    return res.status(500).json({ error: String(e.message || e).slice(0, 200) });
  }
};
