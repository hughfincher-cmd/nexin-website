// api/contact.js — Vercel serverless function (WS-H H4b rewrite; D-1471 intake fixes)
//
// Receives every website form submission. D-1471 rules:
//   * The CRM SHEET ROW IS THE RECORD OF TRUTH. Success (200) is returned only
//     when the sheet write is confirmed (or the sheet reports the submission id
//     as already recorded). The notification EMAIL is sent only AFTER the row
//     is saved; an email failure still returns 200 and is logged.
//   * If the sheet write fails the client gets 502 { retry: true } and shows a
//     retry. The notification email is still attempted, subject prefixed
//     "[NOT IN CRM]", so the lead is never only in a log.
//   * IDEMPOTENCY (best-effort): the browser sends `submission_id`
//     ("nx1_" + 32 hex), generated once per form instance and reused on that
//     form's retries. Any other value is treated as no id: it is not passed
//     on and nothing is de-duplicated. A valid id goes to the Apps Script,
//     whose guard (WS-K/intake_D-1471/apps_script_guard.gs) records it in the
//     `_submissions` tab under a script lock and answers { ok:true,
//     duplicate:true } for an id it has already written — no second row, no
//     second email. If recording the id fails AFTER the row is saved, the
//     save still counts (a later retry could then add a second row: a
//     duplicate is acceptable, a lost lead is not).
//   * LOGS carry only a fingerprint of the id (first 8 hex of its SHA-256),
//     sink statuses and an error category — never the raw id, a field value,
//     the lead object or a sink's response text.
//
// Two payload shapes are accepted:
//   NEW (contact-form.js): { submission_id, intent, source, first_name,
//        last_name, work_email, company, role, annual_revenue, industry,
//        message, _hp }
//   LEGACY (onboarding wizard, detected by `wizardState`): { submission_id,
//        type:'demo', name, email, company, role, message, wizardState } —
//        email (WIZARD STATE block intact) + a sheet write of { wizardState }
//        to Tab 2 (H4c).
//
// ENV (set in Vercel → Project → Settings → Environment Variables):
//   RESEND_API_KEY        Resend key (sending domain nexinsystems.ai verified)
//   NOTIFY_EMAIL          inbox; defaults to contact-us@nexinsystems.ai
//   NEXIN_SHEETS_URL      Apps Script web-app URL (doPost)
//   NEXIN_SHEETS_SECRET   shared secret — sent in the BODY (doPost cannot
//                         read custom headers)

import { createHash } from 'node:crypto';

const NOTIFY_FALLBACK = 'contact-us@nexinsystems.ai';
const SID_RE = /^nx1_[0-9a-f]{32}$/;   // the exact format contact-form.js / onboarding.html generate

// D-1510 L5: vercel.json gives this function maxDuration 90 s (Hobby, Fluid
// compute: plan limit 300 s). The Apps Script guard's longest path is a
// same-id 'busy' answer after ~20 s of waiting, or a write of up to ~60 s
// (a ~20 s same-id wait, then claim + the writer's own 20 s lock + mark,
// plus the write itself). Sheet 75 s + email 10 s = 85 s,
// inside the 90 s budget, so the visitor always gets an answer from us.
const SHEET_TIMEOUT_MS = 75000;
const EMAIL_TIMEOUT_MS = 10000;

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

  // Only the generated format is accepted. Anything else (an old cached
  // client, or arbitrary caller text) is "no id": not forwarded, not stored,
  // not de-duplicated, and never logged.
  const sid = typeof body.submission_id === 'string' && SID_RE.test(body.submission_id) ? body.submission_id : '';
  const fp = sid ? createHash('sha256').update(sid).digest('hex').slice(0, 8) : 'none';

  // ── LEGACY shape (onboarding wizard) — Tab 2 (H4c) ───────────────────────
  if (body.wizardState !== undefined) {
    const { type, _hp, submission_id, ...fields } = body;
    if (!fields.email) return res.status(400).json({ error: 'Email is required' });
    const isDemo = type === 'demo';
    const subject = isDemo
      ? `Deployment scoping — ${fields.company || fields.email}`   // H4c.1: matches the body's own heading + the form's 'scope' intent
      : `New Contact — ${fields.company || fields.email}`;
    const html = isDemo ? buildDemoEmail(fields) : buildLegacyContactEmail(fields);
    return deliver(res, {
      kind: 'wizard', fp,
      sheetPayload: sid ? { submission_id: sid, wizardState: fields.wizardState } : { wizardState: fields.wizardState },
      email: { subject, html, replyTo: fields.email },
    });
  }

  // ── NEW shape (contact-form.js) — Tab 1 ──────────────────────────────────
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
  return deliver(res, {
    kind: 'lead', fp,
    sheetPayload: sid ? { submission_id: sid, ...lead } : { ...lead },
    email: { subject: `${label} — ${who}`, html: buildLeadEmail(lead, label), replyTo: lead.work_email },
  });
}

// Sheet first (the record of truth), then the notification email.
async function deliver(res, { kind, fp, sheetPayload, email }) {
  const log = { evt: 'contact', kind, fp, sheet: '', email: '' };

  let sheet;
  try {
    sheet = await writeSheetRaw(sheetPayload);
  } catch (err) {
    sheet = { ok: false, cat: errCat(err) };
  }

  if (sheet.ok && sheet.duplicate) {
    // Already recorded by an earlier attempt with the same id: no second
    // row, no second notification. Still a success for the visitor.
    log.sheet = 'duplicate';
    log.email = 'skipped';
    logLine(log);
    return res.status(200).json({ success: true, duplicate: true });
  }

  if (sheet.ok) {
    log.sheet = 'ok';
    if (fp !== 'none' && !sheet.guarded) log.guard = 'absent';   // Apps Script guard not deployed: no server-side de-dup
    if (sheet.marker === 'fail') log.guard = 'marker_fail';      // row saved, id not recorded: a retry may duplicate
    try {
      await sendEmail(email);
      log.email = 'ok';
    } catch (err) {
      log.email = 'fail';
      log.err = errCat(err);
    }
    logLine(log);
    return res.status(200).json({ success: true });
  }

  // Sheet failed: not a success. Still notify the team so the lead is never
  // held only in a log; the visitor is told to retry (same id).
  log.sheet = 'fail';
  log.err = sheet.cat;
  try {
    await sendEmail({ ...email, subject: `[NOT IN CRM] ${email.subject}` });
    log.email = 'ok';
  } catch (err) {
    log.email = 'fail';
    log.email_err = errCat(err);
  }
  logLine(log);
  return res.status(502).json({ error: 'Not saved', retry: true });
}

// ── sinks ───────────────────────────────────────────────────────────────────

class SinkError extends Error {
  constructor(cat) { super(cat); this.cat = cat; }
}

async function sendEmail({ subject, html, replyTo }) {
  if (!process.env.RESEND_API_KEY) throw new SinkError('email_config');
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
    signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
  });
  if (!response.ok) throw new SinkError(`email_http_${response.status}`);
  return true;
}

// POST any payload to the Apps Script endpoint with the shared secret in the
// body. Prospects send the lead fields; the wizard sends { wizardState } and
// the script branches on that key (Tab 2). Returns { ok, duplicate, guarded, marker }.
async function writeSheetRaw(payload) {
  const url = process.env.NEXIN_SHEETS_URL;
  const secret = process.env.NEXIN_SHEETS_SECRET;
  if (!url || !secret) throw new SinkError('sheet_config');
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // secret in the BODY — Apps Script doPost() cannot read custom headers
    body: JSON.stringify({ secret, ...payload }),
    redirect: 'follow',   // Apps Script answers via a 302 to the script.googleusercontent host
    signal: AbortSignal.timeout(SHEET_TIMEOUT_MS),   // D-1510 L5
  });
  if (!response.ok) throw new SinkError(`sheet_http_${response.status}`);
  // CRITICAL: Apps Script always returns HTTP 200. Success is the `ok` field
  // in the JSON body, never the status code. The response text is never
  // logged (it could echo submitted values).
  const text = await response.text();
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new SinkError('sheet_non_json'); }
  if (!parsed || parsed.ok !== true) {
    // D-1510 L4: the guard's "same id still in flight" answer gets its own
    // category; the visitor's answer is unchanged (502, retry:true).
    throw new SinkError(parsed && parsed.error === 'busy' ? 'sheet_busy' : 'sheet_not_ok');
  }
  return { ok: true, duplicate: parsed.duplicate === true, guarded: parsed.guard === 'd1471', marker: parsed.marker === 'fail' ? 'fail' : 'ok' };
}

// Only a category ever reaches the log — never a message that could carry data.
function errCat(err) {
  if (err instanceof SinkError) return err.cat;
  if (err && (err.name === 'AbortError' || err.name === 'TimeoutError')) return 'timeout';
  if (err instanceof TypeError) return 'network';
  return 'unknown';
}

function logLine(o) {
  const line = JSON.stringify(o);
  if (o.sheet === 'fail' || o.email === 'fail' || o.guard) console.error(line);
  else console.log(line);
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

// LEGACY (onboarding wizard) — the H0 template, WIZARD STATE block intact.
// D-1471: heading matches the subject ("Deployment scoping").
function buildDemoEmail(f) {
  return `
    <div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;">
      <h2 style="color:#1D9E75;margin-bottom:4px;">Deployment scoping</h2>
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
