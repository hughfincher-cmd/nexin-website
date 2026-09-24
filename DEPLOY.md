# Nexin Systems website — deployment and operations

Static site plus one serverless function (`api/contact.js`), deployed by
Vercel from this repository's `main` branch to **https://nexinsystems.ai**.

> **This repository is PUBLIC (D-84).** Nothing secret is ever committed.
> Credentials live only in Vercel's environment variables. `git add .` is safe
> only because `.gitignore` excludes `.env`, `.env.*`, `.vercel/`,
> `node_modules/` and editor/OS litter (D-163). **A push to `main` deploys the
> live site.**

## Environment variables (Vercel → Project → Settings → Environment Variables)

`api/contact.js` reads four names (`api/contact.js:16-21` documents them):

| Name | Read at | What it is for | Intended Vercel type | Current type in Vercel |
|---|---|---|---|---|
| `RESEND_API_KEY` | `api/contact.js:115` | Resend API key for the notification email (sending domain `nexinsystems.ai` verified in Resend) | **Secret** (write-only): a credential | Stored as **Config**; due to be recreated as Secret (CEO console item, H6.5) |
| `NOTIFY_EMAIL` | `api/contact.js:120` | Inbox the notification goes to; optional, defaults to `contact-us@nexinsystems.ai` (`api/contact.js:23`, D-80 single inbox) | **Config**: not a credential | CEO to confirm in Vercel |
| `NEXIN_SHEETS_URL` | `api/contact.js:140` | The Google Apps Script web-app URL (`doPost`) that writes the leads sheet | **Config**: not a credential; the secret travels in the POST body, not the URL | Stored as **Secret**; due to be recreated as Config (CEO console item, H6.5) |
| `NEXIN_SHEETS_SECRET` | `api/contact.js:141` | Shared secret the Apps Script checks; sent in the request BODY because `doPost` cannot read custom headers (`api/contact.js:146-147`) | **Secret** (write-only): a credential | CEO to confirm in Vercel |

Both sinks run in parallel for every submission. Either succeeding returns
200; both failing returns 502 and logs the full payload so the lead is
recoverable (`api/contact.js:1-7`, `:98-106`). The sheet sink refuses to run
if `NEXIN_SHEETS_URL` or `NEXIN_SHEETS_SECRET` is unset (`api/contact.js:142`).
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
