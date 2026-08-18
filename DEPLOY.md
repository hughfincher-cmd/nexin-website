# Nexin Systems — Vercel Deployment

## One-time setup (30 minutes)

### Step 1 — Upload to GitHub
1. Go to github.com → New repository → name it `nexin-website` → Private → Create
2. Upload all these files (drag and drop in GitHub's web UI)
3. That's it — no code to write

### Step 2 — Connect to Vercel
1. Go to vercel.com → Dashboard → Add New Project
2. Import Git Repository → select `nexin-website`
3. Framework Preset: **Other** (leave as-is)
4. Root Directory: leave blank
5. Click **Deploy**
6. Your site is live at `nexin-website.vercel.app`

### Step 3 — Connect your domain (nexin-systems.com)
1. In Vercel: project → Settings → Domains → Add Domain
2. Type `nexin-systems.com` → Add
3. Vercel shows you two DNS records to add
4. Go to GoDaddy → DNS → add those records
5. Wait 5-30 minutes → site is live at nexin-systems.com

### Step 4 — Set up the contact form email (needs Resend)
1. Sign up at resend.com (free — 3,000 emails/month)
2. Add domain `nexinsystems.ai` and verify it (add DNS records in GoDaddy)
3. Create an API key in Resend
4. In Vercel: project → Settings → Environment Variables → Add:
   - `RESEND_API_KEY` = your key from Resend
   - `NOTIFY_EMAIL` = team@nexinsystems.ai
5. Redeploy (Vercel dashboard → Deployments → ... → Redeploy)
6. Test: fill in the contact form and check your inbox

## That's it. The site is live.
