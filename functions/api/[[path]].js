// Cloudflare Pages Function serving every /api/* route, backed by a D1 database bound as DB

const SESSION_MS = 12 * 60 * 60 * 1000;
const AUDIENCES = ["public", "all", "mentor", "mentee"];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => { throw new HttpError(status, message); };

// -----------------------------------------------------
// STORAGE
// -----------------------------------------------------
let schemaReady;

function ensureSchema(db) {
  schemaReady ||= db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS records (collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (collection, id))"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS user_email ON records (json_extract(data, '$.email')) WHERE collection = 'users'")
  ]).catch(err => {
    schemaReady = undefined;
    throw err;
  });
  return schemaReady;
}

async function list(db, collection) {
  const { results } = await db.prepare("SELECT data FROM records WHERE collection = ? ORDER BY rowid").bind(collection).all();
  return results.map(row => JSON.parse(row.data));
}

async function find(db, collection, id) {
  const row = await db.prepare("SELECT data FROM records WHERE collection = ? AND id = ?").bind(collection, id).first();
  return row && JSON.parse(row.data);
}

async function insert(db, collection, fields, id = crypto.randomUUID()) {
  const record = { ...fields, id, createdAt: new Date().toISOString() };
  await db.prepare("INSERT INTO records (collection, id, data) VALUES (?, ?, ?)")
    .bind(collection, id, JSON.stringify(record)).run();
  return record;
}

const save = (db, collection, record) =>
  db.prepare("UPDATE records SET data = ? WHERE collection = ? AND id = ?")
    .bind(JSON.stringify(record), collection, record.id).run();

const remove = (db, collection, id) =>
  db.prepare("DELETE FROM records WHERE collection = ? AND id = ?").bind(collection, id).run();

// -----------------------------------------------------
// HELPERS
// -----------------------------------------------------
const text = (value, max = 200) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const isEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const publicUser = ({ passwordHash, salt, ...user }) => user;

const toHex = buffer => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, "0")).join("");
const sha256 = async value => toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
const randomHex = bytes => toHex(crypto.getRandomValues(new Uint8Array(bytes)));
const temporaryPasswordValue = () => randomHex(8);

async function hashPassword(password, salt = randomHex(16)) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  // 100,000 is the most iterations Workers allows
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: encoder.encode(salt), iterations: 100000 }, key, 256
  );
  return { salt, passwordHash: toHex(bits) };
}

// Compares digests so timing doesn't reveal how much of a secret matched
async function sameSecret(a, b) {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

async function rateLimit({ db, request }, name, max, windowMs) {
  const now = Date.now();
  const id = `${name}:${request.headers.get("CF-Connecting-IP") || "local"}`;
  const row = await db.prepare(
    `INSERT INTO records (collection, id, data) VALUES ('hits', ?1, json_object('count', 1, 'reset', ?2))
     ON CONFLICT (collection, id) DO UPDATE SET data = CASE
       WHEN json_extract(data, '$.reset') < ?3 THEN excluded.data
       ELSE json_set(data, '$.count', json_extract(data, '$.count') + 1)
     END
     RETURNING json_extract(data, '$.count') AS count`
  ).bind(id, now + windowMs, now).first();
  if (row.count > max) fail(429, "Too many attempts. Please try again later.");
}

// -----------------------------------------------------
// SESSIONS
// -----------------------------------------------------
const bearer = request => (request.headers.get("Authorization") || "").replace(/^Bearer /, "");

async function startSession(db, userId, role) {
  const token = randomHex(32);
  await db.prepare("DELETE FROM records WHERE collection = 'sessions' AND json_extract(data, '$.expires') < ?")
    .bind(Date.now()).run();
  await insert(db, "sessions", { userId, role, expires: Date.now() + SESSION_MS }, await sha256(token));
  return token;
}

const endSessions = (db, userId) =>
  db.prepare("DELETE FROM records WHERE collection = 'sessions' AND json_extract(data, '$.userId') = ?").bind(userId).run();

async function sessionFor({ db, request }) {
  const session = await find(db, "sessions", await sha256(bearer(request)));
  return session && session.expires > Date.now() ? session : null;
}

async function requireAdmin(ctx) {
  if ((await sessionFor(ctx))?.role !== "admin") fail(401, "Admin login required");
}

async function requireMember(ctx) {
  const session = await sessionFor(ctx);
  const user = session && await find(ctx.db, "users", session.userId);
  if (!user?.active) fail(401, "Please log in");
  ctx.user = user;
}

async function requireActivated(ctx) {
  await requireMember(ctx);
  if (ctx.user.mustChangePassword) fail(403, "Change your temporary password first");
}

async function requireBoard({ env, request }) {
  if (!env.BOARD_KEY || !(await sameSecret(request.headers.get("x-api-key") || "", env.BOARD_KEY))) fail(401, "nope");
}

// -----------------------------------------------------
// ROUTES
// -----------------------------------------------------
const routes = [];
const route = (method, path, ...handlers) => routes.push({ method, parts: path.split("/"), handlers });

route("POST", "login", async ctx => {
  await rateLimit(ctx, "login", 10, 15 * 60 * 1000);
  const { db, env, body } = ctx;
  const email = text(body.email).toLowerCase();
  const password = typeof body.password === "string" ? body.password.slice(0, 200) : "";
  const adminEmail = (env.ADMIN_EMAIL || "").trim().toLowerCase();

  if (adminEmail && env.ADMIN_PASSWORD?.length >= 10 && email === adminEmail && await sameSecret(password, env.ADMIN_PASSWORD)) {
    return { token: await startSession(db, "admin", "admin"), role: "admin" };
  }

  const user = (await list(db, "users")).find(u => u.email === email && u.active);
  if (!user || !(await sameSecret((await hashPassword(password, user.salt)).passwordHash, user.passwordHash))) {
    fail(401, "Wrong email or password");
  }
  return { token: await startSession(db, user.id, user.role), role: user.role };
});

route("POST", "logout", async ({ db, request }) => {
  await remove(db, "sessions", await sha256(bearer(request)));
  return { ok: true };
});

route("POST", "me/password", requireMember, async ({ db, body, user }) => {
  const password = typeof body.password === "string" ? body.password : "";
  if (password.length < 10 || password.length > 200) fail(400, "Use at least 10 characters");
  await save(db, "users", { ...user, ...await hashPassword(password), mustChangePassword: false });
  return { ok: true };
});

// Public volunteer / mentor / mentee sign-ups
route("POST", "signups", async ctx => {
  await rateLimit(ctx, "signups", 5, 60 * 60 * 1000);
  const { db, body } = ctx;
  if (body.website) return { ok: true }; // honeypot field, only bots fill it

  const signup = {
    type: text(body.type),
    name: text(body.name),
    email: text(body.email).toLowerCase(),
    phone: text(body.phone, 40),
    age: Number(body.age) || null,
    availability: text(body.availability, 500),
    experience: text(body.experience, 2000),
    message: text(body.message, 2000),
    guardianName: text(body.guardianName),
    guardianEmail: text(body.guardianEmail).toLowerCase(),
    guardianConsent: body.guardianConsent === true
  };

  if (!["volunteer", "mentor", "mentee"].includes(signup.type)) fail(400, "Unknown sign-up type");
  if (!signup.name || !isEmail(signup.email)) fail(400, "Name and a valid email are required");
  if (signup.type === "mentor" && !(signup.age >= 18)) fail(400, "Mentors must be 18 or older");
  if (signup.type !== "mentor" && !signup.age) fail(400, "Age is required");
  if (signup.age && signup.age < 18 && !(signup.guardianName && isEmail(signup.guardianEmail) && signup.guardianConsent)) {
    fail(400, "Under 18: a parent or guardian name, email and consent are required");
  }

  await insert(db, "signups", signup);
  return { ok: true };
});

// Events / calendar
route("GET", "events", async ({ db }) =>
  (await list(db, "events")).filter(e => !e.audience || e.audience === "public"));

route("GET", "admin/events", requireAdmin, ({ db }) => list(db, "events"));

route("POST", "admin/events", requireAdmin, async ({ db, body }) => {
  const event = {
    title: text(body.title),
    date: text(body.date, 10),
    time: text(body.time, 40),
    location: text(body.location),
    description: text(body.description, 2000),
    audience: text(body.audience)
  };
  if (!event.title || !/^\d{4}-\d{2}-\d{2}$/.test(event.date)) fail(400, "Title and date are required");
  if (!AUDIENCES.includes(event.audience)) fail(400, "Choose who can see this event");
  return { ok: true, event: await insert(db, "events", event) };
});

route("DELETE", "admin/events/:id", requireAdmin, async ({ db, params }) => {
  await remove(db, "events", params.id);
  return { ok: true };
});

// Admin: sign-ups, accounts, messages
route("GET", "admin/signups", requireAdmin, ({ db }) => list(db, "signups"));

route("DELETE", "admin/signups/:id", requireAdmin, async ({ db, params }) => {
  await remove(db, "signups", params.id);
  return { ok: true };
});

route("GET", "admin/users", requireAdmin, async ({ db }) => (await list(db, "users")).map(publicUser));

route("POST", "admin/users", requireAdmin, async ({ db, env, body }) => {
  const role = text(body.role);
  const name = text(body.name);
  const email = text(body.email).toLowerCase();
  if (!["mentor", "mentee"].includes(role) || !name || !isEmail(email)) fail(400, "Role, name and a valid email are required");

  const taken = email === (env.ADMIN_EMAIL || "").trim().toLowerCase() || (await list(db, "users")).some(u => u.email === email);
  if (taken) fail(409, "That email already has an account");

  const temporaryPassword = temporaryPasswordValue();
  const user = await insert(db, "users", {
    role, name, email, active: true, mentorId: null, mustChangePassword: true,
    ...await hashPassword(temporaryPassword)
  });
  return { ok: true, user: publicUser(user), temporaryPassword };
});

route("PATCH", "admin/users/:id", requireAdmin, async ({ db, body, params }) => {
  const user = await find(db, "users", params.id);
  if (!user) fail(404, "Account not found");

  if ("mentorId" in body) {
    const mentorId = body.mentorId || null;
    if (user.role !== "mentee" || (mentorId && (await find(db, "users", String(mentorId)))?.role !== "mentor")) {
      fail(400, "Only a mentee can be assigned to a mentor");
    }
    user.mentorId = mentorId;
  }
  if (typeof body.active === "boolean") {
    user.active = body.active;
    if (!user.active) await endSessions(db, user.id);
  }

  let temporaryPassword;
  if (body.resetPassword === true) {
    temporaryPassword = temporaryPasswordValue();
    Object.assign(user, await hashPassword(temporaryPassword), { mustChangePassword: true });
    await endSessions(db, user.id);
  }

  await save(db, "users", user);
  return { ok: true, user: publicUser(user), temporaryPassword };
});

route("GET", "admin/messages", requireAdmin, ({ db }) => list(db, "messages"));

// Mentor / mentee dashboard
async function partnersOf(db, user) {
  const users = (await list(db, "users")).filter(u => u.active);
  return user.role === "mentor"
    ? users.filter(u => u.role === "mentee" && u.mentorId === user.id)
    : users.filter(u => u.role === "mentor" && u.id === user.mentorId);
}

async function requirePartner(ctx) {
  const { db, user, params } = ctx;
  const partner = (await partnersOf(db, user)).find(p => p.id === params.partnerId);
  if (!partner) fail(403, "You are not paired with this person");
  ctx.thread = user.role === "mentor"
    ? { mentorId: user.id, menteeId: partner.id }
    : { mentorId: partner.id, menteeId: user.id };
}

route("GET", "me", requireMember, async ({ db, user }) => ({
  user: publicUser(user),
  partners: (await partnersOf(db, user)).map(({ id, name, role }) => ({ id, name, role }))
}));

route("GET", "me/events", requireActivated, async ({ db, user }) => {
  const visible = ["public", "all", user.role];
  return (await list(db, "events")).filter(e => visible.includes(e.audience || "public"));
});

route("GET", "messages/:partnerId", requireActivated, requirePartner, async ({ db, thread }) =>
  (await list(db, "messages")).filter(m => m.mentorId === thread.mentorId && m.menteeId === thread.menteeId));

route("POST", "messages/:partnerId", requireActivated, requirePartner, async ({ db, body, user, thread }) => {
  const message = text(body.body, 2000);
  if (!message) fail(400, "Message is empty");
  return { ok: true, message: await insert(db, "messages", { ...thread, fromId: user.id, body: message }) };
});

// Board and admin tasks
route("GET", "board/tasks", requireBoard, ({ db }) => list(db, "tasks"));
route("POST", "board/tasks", requireBoard, async ({ db, body }) => ({ ok: true, task: await insert(db, "tasks", body) }));
route("GET", "admin/tasks", requireAdmin, ({ db }) => list(db, "tasks"));
route("POST", "admin/tasks", requireAdmin, async ({ db, body }) => ({ ok: true, task: await insert(db, "tasks", body) }));

// Donations and sponsors (manual records; Givebutter handles payments)
route("GET", "admin/donations", requireAdmin, ({ db }) => list(db, "donations"));

route("POST", "donations", requireAdmin, async ({ db, body }) => ({
  ok: true,
  donation: await insert(db, "donations", {
    amount: body.amount,
    currency: body.currency || "USD",
    donorName: body.donorName || null,
    donorEmail: body.donorEmail || null,
    source: body.source || "unknown",
    type: body.type || "donation",
    meta: body.meta || {}
  })
}));

route("GET", "admin/sponsors", requireAdmin, ({ db }) => list(db, "sponsors"));
for (const path of ["sponsors", "admin/sponsors"]) {
  route("POST", path, requireAdmin, async ({ db, body }) => ({ ok: true, sponsor: await insert(db, "sponsors", body) }));
}

route("GET", "donate-success-meta", ({ request }) => {
  const source = new URL(request.url).searchParams.get("source") || "unknown";
  return { ok: true, source, message: `Thank you for supporting Boardwalk Clay via ${source}.` };
});

// -----------------------------------------------------
// ENTRY POINT
// -----------------------------------------------------
function match(method, segments) {
  for (const r of routes) {
    if (r.method !== method || r.parts.length !== segments.length) continue;
    const params = {};
    if (r.parts.every((part, i) => part.startsWith(":") ? (params[part.slice(1)] = segments[i]) : part === segments[i])) {
      return { handlers: r.handlers, params };
    }
  }
  return null;
}

const reply = (data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

export async function onRequest({ request, env }) {
  const segments = new URL(request.url).pathname.replace(/^\/api\/|\/$/g, "").split("/");
  const found = match(request.method, segments);
  if (!found) return reply({ error: "Not found" }, 404);
  if (!env.DB) return reply({ error: "The database is not connected yet" }, 503);

  try {
    await ensureSchema(env.DB);
    const parsed = request.method === "GET" ? null : await request.json().catch(() => null);
    const body = parsed && typeof parsed === "object" ? parsed : {};
    const ctx = { request, env, db: env.DB, body, params: found.params };

    let result;
    for (const handler of found.handlers) result = await handler(ctx);
    return reply(result);
  } catch (err) {
    if (err instanceof HttpError) return reply({ error: err.message }, err.status);
    if (String(err.message).includes("UNIQUE constraint")) return reply({ error: "That record already exists" }, 409);
    console.error(err);
    return reply({ error: "Something went wrong" }, 500);
  }
}
