# Nexin Systems website — deployment and operations

Static site plus one serverless function (`api/contact.js`), deployed by
Vercel from this repository's `main` branch to **https://nexinsystems.ai**.

> **This repository is PUBLIC (D-84).** Nothing secret is ever committed.
> Credentials live only in Vercel's environment variables. `git add .` is safe
> only because `.gitignore` excludes `.env`, `.env.*`, `.vercel/`,
> `node_modules/` and editor/OS litter (D-163). **A push to `main` deploys the
> live site.**

## Environment variables (Vercel → Project → Settings → Environment Variables)

`api/contact.js` reads four names (`api/contact.js:34-39` documents them):

| Name | Read at | What it is for | Intended Vercel type | Current type in Vercel |
|---|---|---|---|---|
| `RESEND_API_KEY` | `api/contact.js:179` | Resend API key for the notification email (sending domain `nexinsystems.ai` verified in Resend) | **Secret** (write-only): a credential | Stored as **Config**; due to be recreated as Secret (CEO console item, H6.5) |
| `NOTIFY_EMAIL` | `api/contact.js:184` | Inbox the notification goes to; optional, defaults to `contact-us@nexinsystems.ai` (`api/contact.js:43`, D-80 single inbox) | **Config**: not a credential | CEO to confirm in Vercel |
| `NEXIN_SHEETS_URL` | `api/contact.js:199` | The Google Apps Script web-app URL (`doPost`) that writes the leads sheet | **Config**: not a credential; the secret travels in the POST body, not the URL | Stored as **Secret**; due to be recreated as Config (CEO console item, H6.5) |
| `NEXIN_SHEETS_SECRET` | `api/contact.js:200` | Shared secret the Apps Script checks; sent in the request BODY because `doPost` cannot read custom headers (`api/contact.js:205-206`) | **Secret** (write-only): a credential | CEO to confirm in Vercel |

**The sheet row is the record of truth (D-1471).** The sheet is written
first; the form shows success only when that write is confirmed. The
notification email is sent after it; an email failure still returns 200 and
is logged. If the sheet fails, the visitor gets a clear "Not sent — please
try again" with a retry, and the team still gets the email with the subject
prefixed `[NOT IN CRM]` so the lead can be keyed in by hand
(`api/contact.js:1-39`, `deliver()`). The sheet sink refuses to run if
`NEXIN_SHEETS_URL` or `NEXIN_SHEETS_SECRET` is unset (`api/contact.js:201`),
so in a Preview deployment without those variables every submit fails by
design.

**Duplicates: best-effort protection (D-1471, D-1487).** Each rendered form
(each modal open, each inline mount, each wizard fill) gets one
`submission_id` of the form `nx1_` + 32 hex, reused only for that form's
retries. The server accepts nothing else: any other value is treated as no
id (not forwarded, not stored, not de-duplicated). The Apps Script guard
(`apps_script_guard.gs`, kept with the WS-K records, wraps `doPost`) records
a valid id in the hidden `_submissions` tab (id column, below the header)
and answers `duplicate:true` for an id it has already written: no second row
and no second email. This is **best-effort, not a guarantee**: the CRM row
and the id marker are two writes. If the marker write fails after the row is
saved, the submission still succeeds (logged `"guard":"marker_fail"`), and a
later retry of that id could add a second row. A duplicate is acceptable; a
lost lead is not. Until the guard is deployed, the function logs
`"guard":"absent"` on every saved submission that carries an id.

**Logs carry no prospect data (D-1471, D-1487).** One JSON line per
submission: `fp` (the first 8 hex of the SHA-256 of the id, or `none`; never
the raw id), `kind`, `sheet` (`ok` / `duplicate` / `fail`), `email` (`ok` /
`fail` / `skipped`), `guard` when relevant, and an error category such as
`sheet_config`, `sheet_not_ok`, `sheet_busy` (the guard's "same id still in
flight" answer, D-1510), `email_http_500`, `network`, `timeout`. Never a field
value or a sink's response text.

**Time limits (D-1510).** `vercel.json` sets `maxDuration` 90 s for
`api/contact.js` (Hobby plan with Fluid compute: 300 s default and maximum;
measured 14 Dec, no project override). The sheet call times out at 75 s and
the email at 10 s, so a slow Apps Script still ends in an answer from the
function: 502 "please try again" with the `[NOT IN CRM]` email, logged
`"err":"timeout"`.
After changing a variable, redeploy (Vercel → Deployments → … → Redeploy).

## Operational rules

- **Rate limit (D-125).** A Vercel WAF rule on `/api/contact` allows
  5 requests per 600 seconds per IP and answers 429 beyond that. It is the
  single rule a Hobby project gets. A tester sending more than five
  submissions in 10 minutes will hit it.
- **Apps Script redeploys.** Saving the editor does NOT change the live URL.
  Redeploy with Deploy → Manage deployments → the **existing** deployment →
  Version → **New version**. Never use "New deployment": it creates a second
  public URL. Afterwards, confirm the deployment ID matches the one in
  `NEXIN_SHEETS_URL`. An `ok:true` response does not prove the new code ran.
- **Old domain redirect (D-118).** `nexin-systems.com` → `nexinsystems.ai` is a
  GoDaddy permanent (301) redirect. Verify with a cache-busted GET:

  ```bash
  curl -s -o /dev/null -D - "https://nexin-systems.com/?cb=$(date +%s)"
  ```

  `curl -I` returns 405 against GoDaddy forwarding, so it proves nothing.
- **Regression check (D-115).** For this repository the website check
  replaces the S&S gate: the eight routes render (`/`, `/platform`,
  `/how-we-work`, `/pricing`, `/about`, `/contact`, `/onboarding`, `/login`),
  there are no console errors, and one live end-to-end form submission
  arrives in both the inbox and the leads sheet. A change that cannot alter
  site behaviour may waive the submission leg on the record.

## Domain

`nexinsystems.ai` is attached in Vercel (Project → Settings → Domains), with
the DNS records Vercel specifies added at GoDaddy.
