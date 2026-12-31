# Boardwalk Clay Organization

- `public/`: the website
- `functions/`: sign-ups, accounts, messaging and calendar (Cloudflare Pages Functions + D1)

## Setup (Cloudflare dashboard, `boardwalk-organization` Pages project)

1. **Build settings:** build command empty, build output directory `public`, root directory empty (repository root).
2. **Database:** under Storage & Databases → D1, create a database (e.g. `boardwalk`). Then in the Pages project, Settings → Bindings → Add → D1 database, with variable name `DB`. Tables are created automatically.
3. **Variables and secrets** (Settings):
   - `ADMIN_EMAIL`: your admin login
   - `ADMIN_PASSWORD`: at least 10 characters, added as a secret
   - `BOARD_KEY` (optional): enables `/api/board/tasks`
4. **Redeploy** so the settings take effect.
5. **Donations:** paste your Givebutter link into `GIVEBUTTER_URL` in `public/js/config.js`.

Preview deployments have their own bindings and variables. Don't point them at the live database.

## Using it

- People sign up at `/pages/join.html`.
- You log in at `/pages/login.html` and approve sign-ups in the admin console. Send each person their temporary password.
- Assign every mentee to a mentor so they can message each other.
- Add events to the calendar and choose who sees them.

Mentees may be minors. Parent or guardian consent is required on the sign-up form, admins can read all messages, and you should screen mentors (including background checks) before approving them.

## Run locally

```sh
npx wrangler pages dev public --d1 DB -b ADMIN_EMAIL=you@example.com -b ADMIN_PASSWORD=change-me-please
```

Then open http://localhost:8788.
