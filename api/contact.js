// api/contact.js — Vercel serverless function (WS-H H4b rewrite)
//
// Receives every website form submission and fans it out to TWO sinks in
// PARALLEL: the notification email (Resend) and the leads sheet (a Google
// Apps Script web app). Either succeeding = 200. Both failing = 502 with the
// full payload in the logs, so a lost lead is at least recoverable. Before
// H4b a failed send left no record of the enquiry anywhere; that ends here.
//
// Two payload shapes are accepted:
//   NEW (contact-form.js): { intent, source, first_name, last_name, work_email,
//        company, role, annual_revenue, industry, message, _hp }
//   LEGACY (onboarding wizard, detected by `wizardState`): { type:'demo', name,
//        email, company, role, message, wizardState } — email (WIZARD STATE block
//        intact) + a sheet write of { wizardState } to Tab 2 (H4c).
//
// ENV (set in Vercel → Project → Settings → Environment Variables):
//   RESEND_API_KEY        Resend key (sending domain nexinsystems.ai verified)
//   NOTIFY_EMAIL          inbox; defaults to contact-us@nexinsystems.ai
//   NEXIN_SHEETS_URL      Apps Script web-app URL (doPost)
//   NEXIN_SHEETS_SECRET   shared secret — sent in the BODY (doPost cannot
//                         read custom headers)

const NOTIFY_FALLBACK = 'contact-us@nexinsystems.ai';

const INTENT_LABEL = {
  'demo': 'Demo request',
  'design-partner': 'Design partner application',
  'portal-access': 'Portal access request',
  'scope': 'Deployment scoping',
  'general': 'General enquiry',
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = req.body || {};

  // Honeypot: a hidden field humans never fill. Bots get a fake success —
  // no signal they were caught, nothing sent, nothing recorded.
  if (body._hp) {
    return res.status(200).json({ success: true });
  }

  // ── LEGACY shape (onboarding wizard) — email unchanged + sheet (H4c) ─────
  if (body.wizardState !== undefined) {
    const { type, _hp, ...fields } = body;
    if (!fields.email) return res.status(400).json({ error: 'Email is required' });
    const isDemo = type === 'demo';
    const subject = isDemo
      ? `Deployment scoping — ${fields.company || fields.email}`   // H4c.1: matches the body's own heading + the form's 'scope' intent
      : `New Contact — ${fields.company || fields.email}`;
    const html = isDemo ? buildDemoEmail(fields) : buildLegacyContactEmail(fields);
    // H4c: the wizard now ALSO writes to the CRM (Tab 2) — same parallel
    // pattern as the prospect path. The email is byte-identical to before;
    // only the sheet call is new. The script branches on `wizardState`.
    const [mail, sheet] = await Promise.allSettled([
      sendEmail({ subject, html, replyTo: fields.email }),
      writeSheetRaw({ wizardState: fields.wizardState }),
    ]);
    const mailOk = mail.status === 'fulfilled';
    const sheetOk = sheet.status === 'fulfilled';
    if (!mailOk) console.error('contact: wizard email failed', mail.reason && String(mail.reason));
    if (!sheetOk) console.error('contact: wizard sheet write failed', sheet.reason && String(sheet.reason));
    if (mailOk || sheetOk) {
      return res.status(200).json({ success: true, email: mailOk, sheet: sheetOk });
    }
    console.error('contact: WIZARD LOST — both sinks failed', JSON.stringify(fields));
    return res.status(502).json({ error: 'Delivery failed' });
  }

  // ── NEW shape (contact-form.js) ───────────────────────────────────────────
  const lead = {
    intent: str(body.intent), source: str(body.source),
    first_name: str(body.first_name), last_name: str(body.last_name),
    work_email: str(body.work_email), company: str(body.company),
    role: str(body.role), annual_revenue: str(body.annual_revenue),
    industry: str(body.industry), message: str(body.message),
  };
  if (!lead.work_email) {
    return res.status(400).json({ error: 'Email is required' });
  }

  const label = INTENT_LABEL[lead.intent] || 'Website enquiry';
  const who = lead.company || lead.work_email;
  const subject = `${label} — ${who}`;

  // PARALLEL, not sequential: the sheet write must never be downstream of
  // the email. Promise.allSettled so one failure cannot mask the other.
  const [mail, sheet] = await Promise.allSettled([
    sendEmail({ subject, html: buildLeadEmail(lead, label), replyTo: lead.work_email }),
    writeSheet(lead),
  ]);

  const mailOk = mail.status === 'fulfilled';
  const sheetOk = sheet.status === 'fulfilled';
  if (!mailOk) console.error('contact: email failed', mail.reason && String(mail.reason));
  if (!sheetOk) console.error('contact: sheet write failed', sheet.reason && String(sheet.reason));

  if (mailOk || sheetOk) {
    return res.status(200).json({ success: true, email: mailOk, sheet: sheetOk });
  }
  // Both sinks failed — log the FULL payload so the lead is recoverable.
  console.error('contact: LEAD LOST — both sinks failed', JSON.stringify(lead));
  return res.status(502).json({ error: 'Delivery failed' });
}

// ── sinks ───────────────────────────────────────────────────────────────────

async function sendEmail({ subject, html, replyTo }) {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: 'Nexin Systems Website <noreply@nexinsystems.ai>',
      to: [process.env.NOTIFY_EMAIL || NOTIFY_FALLBACK],   // D-80: single inbox
      reply_to: replyTo,
      subject,
      html,
    }),
  });
  if (!response.ok) {
    throw new Error(`Resend ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
  return true;
}

async function writeSheet(lead) {
  return writeSheetRaw(lead);
}

// POST any payload to the Apps Script endpoint with the shared secret in the
// body. Prospects send the lead fields; the wizard sends { wizardState } and
// the script branches on that key (Tab 2).
async function writeSheetRaw(payload) {
  const url = process.env.NEXIN_SHEETS_URL;
  const secret = process.env.NEXIN_SHEETS_SECRET;
  if (!url || !secret) throw new Error('sheet sink not configured (NEXIN_SHEETS_URL / NEXIN_SHEETS_SECRET)');
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // secret in the BODY — Apps Script doPost() cannot read custom headers
    body: JSON.stringify({ secret, ...payload }),
    redirect: 'follow',   // Apps Script answers via a 302 to the script.googleusercontent host
  });
  // CRITICAL: Apps Script always returns HTTP 200. Success is the `ok` field
  // in the JSON body, never the status code.
  const text = await response.text();
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new Error(`sheet: non-JSON response: ${text.slice(0, 200)}`); }
  if (!parsed || parsed.ok !== true) {
    throw new Error(`sheet: ok!=true: ${text.slice(0, 200)}`);
  }
  return true;
}

// ── helpers ─────────────────────────────────────────────────────────────────

function str(v) {
  return v == null ? '' : String(v);
}

// HTML-escape every user-supplied value before template interpolation.
function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function row(label, value) {
  return `<tr><td style="padding:8px 0;color:#888;font-size:13px;width:160px;vertical-align:top;">${esc(label)}</td>
            <td style="padding:8px 0;font-size:14px;">${esc(value) || '—'}</td></tr>`;
}

// ── templates ───────────────────────────────────────────────────────────────

function buildLeadEmail(f, label) {
  return `
    <div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;">
      <h2 style="color:#49AD8E;margin-bottom:4px;">${esc(label)}</h2>
      <p style="color:#888;margin-bottom:24px;font-size:14px;">via nexinsystems.ai · source: ${esc(f.source) || '—'}</p>
      <table style="width:100%;border-collapse:collapse;">
        ${row('Name', [f.first_name, f.last_name].filter(Boolean).join(' '))}
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Email</td>
            <td style="padding:8px 0;font-size:14px;"><a href="mailto:${esc(f.work_email)}">${esc(f.work_email)}</a></td></tr>
        ${row('Company', f.company)}
        ${row('Role', f.role)}
        ${row('Annual revenue', f.annual_revenue)}
        ${row('Industry', f.industry)}
        ${row('Intent', f.intent)}
      </table>
      ${f.message ? `
      <div style="margin-top:16px;padding:16px;background:#f5f5f5;border-radius:6px;">
        <p style="color:#888;font-size:12px;margin-bottom:8px;">WHAT THEY'RE TRYING TO SOLVE</p>
        <p style="font-size:14px;margin:0;">${esc(f.message)}</p>
      </div>` : ''}
    </div>`;
}

// LEGACY (onboarding wizard) — byte-for-byte the H0 template, WIZARD STATE
// block intact.
function buildDemoEmail(f) {
  return `
    <div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;">
      <h2 style="color:#1D9E75;margin-bottom:4px;">Request Demo</h2>
      <p style="color:#888;margin-bottom:24px;font-size:14px;">via nexinsystems.ai</p>
      <table style="width:100%;border-collapse:collapse;">
        <tr><td style="padding:8px 0;color:#888;font-size:13px;width:140px;">Name</td>
            <td style="padding:8px 0;font-size:14px;">${esc(f.name) || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Email</td>
            <td style="padding:8px 0;font-size:14px;"><a href="mailto:${esc(f.email)}">${esc(f.email)}</a></td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Company</td>
            <td style="padding:8px 0;font-size:14px;">${esc(f.company) || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Role</td>
            <td style="padding:8px 0;font-size:14px;">${esc(f.role) || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Message</td>
            <td style="padding:8px 0;font-size:14px;">${esc(f.message) || '—'}</td></tr>
      </table>
      ${f.wizardState ? `
      <div style="margin-top:20px;padding:12px;background:#f5f5f5;border-radius:6px;border-top:2px solid #1D9E75;">
        <p style="color:#888;font-size:11px;letter-spacing:0.5px;margin:0 0 8px;">WIZARD STATE (JSON — for _config scaffolding; the summary above is the readable copy)</p>
        <pre style="font-size:11px;line-height:1.45;color:#555;white-space:pre-wrap;word-break:break-word;margin:0;">${esc(JSON.stringify(f.wizardState, null, 2))}</pre>
      </div>` : ''}
    </div>`;
}

// LEGACY non-demo shape (kept for completeness — no current sender).
function buildLegacyContactEmail(f) {
  return `
    <div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;">
      <h2 style="color:#1D9E75;margin-bottom:4px;">New Contact Form Submission</h2>
      <p style="color:#888;margin-bottom:24px;font-size:14px;">via nexinsystems.ai/contact</p>
      <table style="width:100%;border-collapse:collapse;">
        ${row('First name', f.firstName)}
        ${row('Last name', f.lastName)}
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Email</td>
            <td style="padding:8px 0;font-size:14px;"><a href="mailto:${esc(f.email)}">${esc(f.email)}</a></td></tr>
        ${row('Company', f.company)}
        ${row('Role', f.role)}
        ${row('Annual revenue', f.revenue)}
        ${row('Industry', f.industry)}
        ${row('Design partner', f.designPartner ? 'Yes' : 'No')}
      </table>
      ${f.message ? `
      <div style="margin-top:16px;padding:16px;background:#f5f5f5;border-radius:6px;">
        <p style="color:#888;font-size:12px;margin-bottom:8px;">WHAT THEY'RE TRYING TO SOLVE</p>
        <p style="font-size:14px;margin:0;">${esc(f.message)}</p>
      </div>` : ''}
    </div>`;
}
