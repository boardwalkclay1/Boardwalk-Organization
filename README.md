# Boardwalk Clay Organization

- `public/`: the website
- `backend/`: sign-ups, accounts, messaging and calendar (deployed on Railway)

## Setup

1. **Donations:** paste your Givebutter link into `GIVEBUTTER_URL` in `public/js/config.js`.
2. **Railway volume:** attach a volume to the backend service. Without one, sign-ups, accounts and messages are erased on every deploy.
3. **Railway variables:**
   - `ADMIN_EMAIL`: your admin login
   - `ADMIN_PASSWORD`: at least 10 characters
   - `BOARD_KEY` (optional): enables `/api/board/tasks`
4. **Website hosting:** host `public/` as the site root. If the backend URL differs from the one in `public/js/config.js`, update it.

## Using it

- People sign up at `/pages/join.html`.
- You log in at `/pages/login.html` and approve sign-ups in the admin console. Send each person their temporary password.
- Assign every mentee to a mentor so they can message each other.
- Add events to the calendar and choose who sees them.

Mentees may be minors. Parent or guardian consent is required on the sign-up form, admins can read all messages, and you should screen mentors (including background checks) before approving them.

## Run locally

```sh
cd backend && npm install
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD=change-me-please npm start
```

Then open http://localhost:3000.
