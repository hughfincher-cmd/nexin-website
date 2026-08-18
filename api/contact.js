// api/contact.js — Vercel serverless function
// Handles contact form submissions and Request Demo requests
// Sends email notification to team@nexinsystems.ai via Resend (free tier: 3k emails/month)
//
// SETUP (one-time):
// 1. Sign up at resend.com (free) — get your API key
// 2. In Vercel dashboard → your project → Settings → Environment Variables
//    Add: RESEND_API_KEY = your key from Resend
//    Add: NOTIFY_EMAIL = team@nexinsystems.ai
// 3. In Resend: verify nexinsystems.ai as a sending domain (add DNS records in GoDaddy)

export default async function handler(req, res) {
  // Only allow POST
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { type, ...fields } = req.body;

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
        to: [process.env.NOTIFY_EMAIL || 'team@nexinsystems.ai'],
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

function buildDemoEmail(f) {
  return `
    <div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;">
      <h2 style="color:#1D9E75;margin-bottom:4px;">Request Demo</h2>
      <p style="color:#888;margin-bottom:24px;font-size:14px;">via nexin-systems.com</p>
      <table style="width:100%;border-collapse:collapse;">
        <tr><td style="padding:8px 0;color:#888;font-size:13px;width:140px;">Name</td>
            <td style="padding:8px 0;font-size:14px;">${f.name || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Email</td>
            <td style="padding:8px 0;font-size:14px;"><a href="mailto:${f.email}">${f.email}</a></td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Company</td>
            <td style="padding:8px 0;font-size:14px;">${f.company || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Role</td>
            <td style="padding:8px 0;font-size:14px;">${f.role || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Message</td>
            <td style="padding:8px 0;font-size:14px;">${f.message || '—'}</td></tr>
      </table>
    </div>`;
}

function buildContactEmail(f) {
  return `
    <div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;">
      <h2 style="color:#1D9E75;margin-bottom:4px;">New Contact Form Submission</h2>
      <p style="color:#888;margin-bottom:24px;font-size:14px;">via nexin-systems.com/contact</p>
      <table style="width:100%;border-collapse:collapse;">
        <tr><td style="padding:8px 0;color:#888;font-size:13px;width:160px;">First name</td>
            <td style="padding:8px 0;font-size:14px;">${f.firstName || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Last name</td>
            <td style="padding:8px 0;font-size:14px;">${f.lastName || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Email</td>
            <td style="padding:8px 0;font-size:14px;"><a href="mailto:${f.email}">${f.email}</a></td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Company</td>
            <td style="padding:8px 0;font-size:14px;">${f.company || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Role</td>
            <td style="padding:8px 0;font-size:14px;">${f.role || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Annual revenue</td>
            <td style="padding:8px 0;font-size:14px;">${f.revenue || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Industry</td>
            <td style="padding:8px 0;font-size:14px;">${f.industry || '—'}</td></tr>
        <tr><td style="padding:8px 0;color:#888;font-size:13px;">Design partner</td>
            <td style="padding:8px 0;font-size:14px;">${f.designPartner ? '✅ Yes' : 'No'}</td></tr>
      </table>
      ${f.message ? `
      <div style="margin-top:16px;padding:16px;background:#f5f5f5;border-radius:6px;">
        <p style="color:#888;font-size:12px;margin-bottom:8px;">WHAT THEY'RE TRYING TO SOLVE</p>
        <p style="font-size:14px;margin:0;">${f.message}</p>
      </div>` : ''}
    </div>`;
}
