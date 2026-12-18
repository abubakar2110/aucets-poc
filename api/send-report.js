// POST /api/send-report        {passcode}  -> runs every clip's analytics and emails the HTML report through Resend
// GET  /api/send-report?preview=1          -> returns the same report as a web page, nothing is sent
//
// Environment variables (Vercel project settings):
//   RESEND_API_KEY   Resend API key (re_...)                          required to send
//   REPORT_FROM      sender, e.g. "AUCETS Reports <reports@your-domain.com>" (domain verified in Resend)
//   REPORT_TO        recipients, comma separated
//   REPORT_PASSCODE  passcode asked for by the dashboard button      recommended: the site is public
const { buildReport } = require('./_report');

module.exports = async (req, res) => {
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const base = `${proto}://${host}`;
  const opts = { dashboardUrl: `${base}/dashboard/index.v2.html`, logoUrl: `${base}/dashboard/Convsys%20Logo.jpeg` };
  try {
    if (req.method === 'GET') {
      const r = await buildReport(base, opts);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).send(r.html);
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST to send, GET to preview.' });

    const { RESEND_API_KEY, REPORT_FROM, REPORT_TO, REPORT_PASSCODE } = process.env;
    const missing = ['RESEND_API_KEY', 'REPORT_FROM', 'REPORT_TO'].filter(k => !process.env[k]);
    if (missing.length) return res.status(500).json({ error: `Not set up: add ${missing.join(', ')} in the Vercel project settings.` });
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    if (REPORT_PASSCODE && body.passcode !== REPORT_PASSCODE) return res.status(401).json({ error: 'Wrong passcode.' });

    const r = await buildReport(base, opts);
    const to = REPORT_TO.split(',').map(s => s.trim()).filter(Boolean);
    const sent = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: REPORT_FROM, to, subject: r.subject, html: r.html, text: r.text }),
    });
    const out = await sent.json().catch(() => ({}));
    if (!sent.ok) return res.status(502).json({ error: `Resend refused the email: ${out.message || sent.status}` });
    return res.status(200).json({ ok: true, id: out.id, to: to.length, clips: r.clips, flags: r.flags });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
