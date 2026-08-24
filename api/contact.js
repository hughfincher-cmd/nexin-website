// api/contact.js — Vercel serverless function
// Handles contact form submissions and Request Demo requests
// Sends email notification to contact-us@nexinsystems.ai via Resend (free tier: 3k emails/month)
//
// SETUP (one-time):
// 1. Sign up at resend.com (free) — get your API key
// 2. In Vercel dashboard → your project → Settings → Environment Variables
//    Add: RESEND_API_KEY = your key from Resend
//    Add: NOTIFY_EMAIL = contact-us@nexinsystems.ai
// 3. In Resend: verify nexinsystems.ai as a sending domain (add DNS records in GoDaddy)

export default async function handler(req, res) {
  // Only allow POST
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { type, ...fields } = req.body;

  // Honeypot (H0.4): a hidden field humans never fill. Bots that do get a
  // fake success — no signal they were caught, nothing sent.
  if (fields._hp) {
    return res.status(200).json({ success: true });
  }
  delete fields._hp;

  // Validate required fields
  if (!fields.email) {
    return res.status(400).json({ error: 'Email is required' });
  }

  // Build email content based on submission type
  const isDemo = type === 'demo';
  const subject = isDemo
    ? `Request Demo — ${fields.company || fields.email}`
    : `New Contact — ${fields.company || fields.email}`;

  const html = isDemo
    ? buildDemoEmail(fields)
    : buildContactEmail(fields);

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'Nexin Systems Website <noreply@nexinsystems.ai>',
        to: [process.env.NOTIFY_EMAIL || 'contact-us@nexinsystems.ai'],   // D-80: single inbox
        reply_to: fields.email,
        subject,
        html,
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      console.error('Resend error:', error);
      return res.status(500).json({ error: 'Failed to send email' });
    }

    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('Handler error:', err);
    return res.status(500).json({ error: 'Server error' });
  }
}

// H0.9: HTML-escape every user-supplied value before template interpolation.
// The templates are HTML emails; unescaped input was an injection surface,
// widened materially by the H0.3 wizardState block.
function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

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

function buildContactEmail(f) {
  return `
    <div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;">
      <h2 style="color:#1D9E75;margin-bottom:4px;">New Contact Form Submission</h2>
      <p style="color:#888;margin-bottom:24px;font-size:14px;">via nexinsystems.ai/contact</p>
      <table style="width:100%;border-collapse:collapse;">
        <tr><td style="padding:8px 0;color:#888;font-size:13px;width:160px;">First name</td>
            <td style="padding:8px 0;font-size:14px;">${esc(f.firstName) || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Last name</td>
            <td style="padding:8px 0;font-size:14px;">${esc(f.lastName) || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Email</td>
            <td style="padding:8px 0;font-size:14px;"><a href="mailto:${esc(f.email)}">${esc(f.email)}</a></td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Company</td>
            <td style="padding:8px 0;font-size:14px;">${esc(f.company) || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Role</td>
            <td style="padding:8px 0;font-size:14px;">${esc(f.role) || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Annual revenue</td>
            <td style="padding:8px 0;font-size:14px;">${esc(f.revenue) || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Industry</td>
            <td style="padding:8px 0;font-size:14px;">${esc(f.industry) || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Design partner</td>
            <td style="padding:8px 0;font-size:14px;">${f.designPartner ? '✅ Yes' : 'No'}</td></tr>
      </table>
      ${f.message ? `
      <div style="margin-top:16px;padding:16px;background:#f5f5f5;border-radius:6px;">
        <p style="color:#888;font-size:12px;margin-bottom:8px;">WHAT THEY'RE TRYING TO SOLVE</p>
        <p style="font-size:14px;margin:0;">${esc(f.message)}</p>
      </div>` : ''}
    </div>`;
}
