import express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import cors from "cors";
import bodyParser from "body-parser";
import { fileURLToPath } from "url";

const app = express();
app.set("trust proxy", 1);
app.use(cors());
app.use(bodyParser.json());

const HERE = path.dirname(fileURLToPath(import.meta.url));
// On Railway this must point at a volume, or data is lost on every deploy
const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(HERE, "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const BOARD_KEY = process.env.BOARD_KEY || "";
const SESSION_MS = 12 * 60 * 60 * 1000;
const AUDIENCES = ["public", "all", "mentor", "mentee"];

// -----------------------------------------------------
// HELPERS
// -----------------------------------------------------
function readJSON(file) {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
}

function writeJSON(file, data) {
  const target = path.join(DATA_DIR, file);
  fs.writeFileSync(target + ".tmp", JSON.stringify(data, null, 2));
  fs.renameSync(target + ".tmp", target);
}

function addRecord(file, fields) {
  const list = readJSON(file);
  const record = { ...fields, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
  list.push(record);
  writeJSON(file, list);
  return record;
}

function removeRecord(file, id) {
  writeJSON(file, readJSON(file).filter(r => r.id !== id));
}

const text = (value, max = 200) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const isEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const fail = (res, status, error) => res.status(status).json({ error });

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  return { salt, passwordHash: crypto.scryptSync(password, salt, 64).toString("hex") };
}

function sameSecret(a, b) {
  const digest = v => crypto.createHash("sha256").update(v).digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
}

function rateLimit(max, windowMs) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const entry = hits.get(req.ip);
    if (!entry || entry.reset < now) hits.set(req.ip, { count: 1, reset: now + windowMs });
    else if (++entry.count > max) return fail(res, 429, "Too many attempts. Please try again later.");
    next();
  };
}

const publicUser = ({ passwordHash, salt, ...user }) => user;

// -----------------------------------------------------
// SESSIONS
// -----------------------------------------------------
const sessions = new Map();

function startSession(userId, role) {
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, { userId, role, expires: Date.now() + SESSION_MS });
  return token;
}

function endSessions(userId) {
  for (const [token, s] of sessions) if (s.userId === userId) sessions.delete(token);
}

function sessionFor(req) {
  const token = (req.headers.authorization || "").replace(/^Bearer /, "");
  const session = sessions.get(token);
  if (session && session.expires > Date.now()) return session;
  sessions.delete(token);
  return null;
}

function requireAdmin(req, res, next) {
  if (sessionFor(req)?.role !== "admin") return fail(res, 401, "Admin login required");
  next();
}

function requireMember(req, res, next) {
  const session = sessionFor(req);
  const user = session && readJSON("users.json").find(u => u.id === session.userId && u.active);
  if (!user) return fail(res, 401, "Please log in");
  req.user = user;
  next();
}

function requirePasswordSet(req, res, next) {
  if (req.user.mustChangePassword) return fail(res, 403, "Change your temporary password first");
  next();
}

app.post("/api/login", rateLimit(10, 15 * 60 * 1000), (req, res) => {
  const email = text(req.body.email).toLowerCase();
  const password = typeof req.body.password === "string" ? req.body.password.slice(0, 200) : "";

  if (ADMIN_EMAIL && ADMIN_PASSWORD.length >= 10 && email === ADMIN_EMAIL && sameSecret(password, ADMIN_PASSWORD)) {
    return res.json({ token: startSession("admin", "admin"), role: "admin" });
  }

  const user = readJSON("users.json").find(u => u.email === email && u.active);
  if (!user || !sameSecret(hashPassword(password, user.salt).passwordHash, user.passwordHash)) {
    return fail(res, 401, "Wrong email or password");
  }
  res.json({ token: startSession(user.id, user.role), role: user.role });
});

app.post("/api/logout", (req, res) => {
  sessions.delete((req.headers.authorization || "").replace(/^Bearer /, ""));
  res.json({ ok: true });
});

app.post("/api/me/password", requireMember, (req, res) => {
  const password = typeof req.body.password === "string" ? req.body.password : "";
  if (password.length < 10 || password.length > 200) return fail(res, 400, "Use at least 10 characters");

  const users = readJSON("users.json");
  const user = users.find(u => u.id === req.user.id);
  Object.assign(user, hashPassword(password), { mustChangePassword: false });
  writeJSON("users.json", users);
  res.json({ ok: true });
});

// -----------------------------------------------------
// PUBLIC: VOLUNTEER / MENTOR / MENTEE SIGN-UPS
// -----------------------------------------------------
app.post("/api/signups", rateLimit(5, 60 * 60 * 1000), (req, res) => {
  const body = req.body;
  if (body.website) return res.json({ ok: true }); // honeypot field, only bots fill it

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

  if (!["volunteer", "mentor", "mentee"].includes(signup.type)) return fail(res, 400, "Unknown sign-up type");
  if (!signup.name || !isEmail(signup.email)) return fail(res, 400, "Name and a valid email are required");
  if (signup.type === "mentor" && !(signup.age >= 18)) return fail(res, 400, "Mentors must be 18 or older");
  if (signup.type !== "mentor" && !signup.age) return fail(res, 400, "Age is required");
  if (signup.age && signup.age < 18 && !(signup.guardianName && isEmail(signup.guardianEmail) && signup.guardianConsent)) {
    return fail(res, 400, "Under 18: a parent or guardian name, email and consent are required");
  }

  addRecord("signups.json", signup);
  res.json({ ok: true });
});

// -----------------------------------------------------
// EVENTS / CALENDAR
// -----------------------------------------------------
app.get("/api/events", (req, res) => {
  res.json(readJSON("events.json").filter(e => !e.audience || e.audience === "public"));
});

app.get("/api/admin/events", requireAdmin, (req, res) => res.json(readJSON("events.json")));

app.post("/api/admin/events", requireAdmin, (req, res) => {
  const event = {
    title: text(req.body.title),
    date: text(req.body.date, 10),
    time: text(req.body.time, 40),
    location: text(req.body.location),
    description: text(req.body.description, 2000),
    audience: text(req.body.audience)
  };
  if (!event.title || !/^\d{4}-\d{2}-\d{2}$/.test(event.date)) return fail(res, 400, "Title and date are required");
  if (!AUDIENCES.includes(event.audience)) return fail(res, 400, "Choose who can see this event");
  res.json({ ok: true, event: addRecord("events.json", event) });
});

app.delete("/api/admin/events/:id", requireAdmin, (req, res) => {
  removeRecord("events.json", req.params.id);
  res.json({ ok: true });
});

// -----------------------------------------------------
// ADMIN: SIGN-UPS, ACCOUNTS, MESSAGES
// -----------------------------------------------------
app.get("/api/admin/signups", requireAdmin, (req, res) => res.json(readJSON("signups.json")));

app.delete("/api/admin/signups/:id", requireAdmin, (req, res) => {
  removeRecord("signups.json", req.params.id);
  res.json({ ok: true });
});

app.get("/api/admin/users", requireAdmin, (req, res) => res.json(readJSON("users.json").map(publicUser)));

app.post("/api/admin/users", requireAdmin, (req, res) => {
  const role = text(req.body.role);
  const name = text(req.body.name);
  const email = text(req.body.email).toLowerCase();
  if (!["mentor", "mentee"].includes(role) || !name || !isEmail(email)) {
    return fail(res, 400, "Role, name and a valid email are required");
  }
  if (email === ADMIN_EMAIL || readJSON("users.json").some(u => u.email === email)) {
    return fail(res, 409, "That email already has an account");
  }

  const temporaryPassword = crypto.randomBytes(9).toString("base64url");
  const user = addRecord("users.json", {
    role, name, email, active: true, mentorId: null, mustChangePassword: true,
    ...hashPassword(temporaryPassword)
  });
  res.json({ ok: true, user: publicUser(user), temporaryPassword });
});

app.patch("/api/admin/users/:id", requireAdmin, (req, res) => {
  const users = readJSON("users.json");
  const user = users.find(u => u.id === req.params.id);
  if (!user) return fail(res, 404, "Account not found");

  if ("mentorId" in req.body) {
    const mentorId = req.body.mentorId || null;
    if (user.role !== "mentee" || (mentorId && !users.some(u => u.id === mentorId && u.role === "mentor"))) {
      return fail(res, 400, "Only a mentee can be assigned to a mentor");
    }
    user.mentorId = mentorId;
  }
  if (typeof req.body.active === "boolean") {
    user.active = req.body.active;
    if (!user.active) endSessions(user.id);
  }

  let temporaryPassword;
  if (req.body.resetPassword === true) {
    temporaryPassword = crypto.randomBytes(9).toString("base64url");
    Object.assign(user, hashPassword(temporaryPassword), { mustChangePassword: true });
    endSessions(user.id);
  }

  writeJSON("users.json", users);
  res.json({ ok: true, user: publicUser(user), temporaryPassword });
});

app.get("/api/admin/messages", requireAdmin, (req, res) => res.json(readJSON("messages.json")));

// -----------------------------------------------------
// MENTOR / MENTEE DASHBOARD
// -----------------------------------------------------
function partnersOf(user) {
  const users = readJSON("users.json").filter(u => u.active);
  return user.role === "mentor"
    ? users.filter(u => u.role === "mentee" && u.mentorId === user.id)
    : users.filter(u => u.role === "mentor" && u.id === user.mentorId);
}

function threadFor(user, partner) {
  return user.role === "mentor"
    ? { mentorId: user.id, menteeId: partner.id }
    : { mentorId: partner.id, menteeId: user.id };
}

function requirePartner(req, res, next) {
  const partner = partnersOf(req.user).find(p => p.id === req.params.partnerId);
  if (!partner) return fail(res, 403, "You are not paired with this person");
  req.thread = threadFor(req.user, partner);
  next();
}

app.get("/api/me", requireMember, (req, res) => {
  res.json({
    user: publicUser(req.user),
    partners: partnersOf(req.user).map(({ id, name, role }) => ({ id, name, role }))
  });
});

app.get("/api/me/events", requireMember, requirePasswordSet, (req, res) => {
  const visible = ["public", "all", req.user.role];
  res.json(readJSON("events.json").filter(e => visible.includes(e.audience || "public")));
});

app.get("/api/messages/:partnerId", requireMember, requirePasswordSet, requirePartner, (req, res) => {
  const { mentorId, menteeId } = req.thread;
  res.json(readJSON("messages.json").filter(m => m.mentorId === mentorId && m.menteeId === menteeId));
});

app.post("/api/messages/:partnerId", requireMember, requirePasswordSet, requirePartner, (req, res) => {
  const body = text(req.body.body, 2000);
  if (!body) return fail(res, 400, "Message is empty");
  res.json({ ok: true, message: addRecord("messages.json", { ...req.thread, fromId: req.user.id, body }) });
});

// -----------------------------------------------------
// BOARD + ADMIN TASKS
// -----------------------------------------------------
function requireBoard(req, res, next) {
  if (!BOARD_KEY || !sameSecret(String(req.headers["x-api-key"] || ""), BOARD_KEY)) return fail(res, 401, "nope");
  next();
}

app.get("/api/board/tasks", requireBoard, (req, res) => res.json(readJSON("tasks.json")));

app.post("/api/board/tasks", requireBoard, (req, res) => {
  res.json({ ok: true, task: addRecord("tasks.json", req.body) });
});

app.get("/api/admin/tasks", requireAdmin, (req, res) => res.json(readJSON("tasks.json")));

app.post("/api/admin/tasks", requireAdmin, (req, res) => {
  res.json({ ok: true, task: addRecord("tasks.json", req.body) });
});

// -----------------------------------------------------
// DONATIONS + SPONSORS (manual records; Givebutter handles payments)
// -----------------------------------------------------
app.get("/api/admin/donations", requireAdmin, (req, res) => res.json(readJSON("donations.json")));

app.post("/api/donations", requireAdmin, (req, res) => {
  const donation = addRecord("donations.json", {
    amount: req.body.amount,
    currency: req.body.currency || "USD",
    donorName: req.body.donorName || null,
    donorEmail: req.body.donorEmail || null,
    source: req.body.source || "unknown",
    type: req.body.type || "donation",
    meta: req.body.meta || {}
  });
  res.json({ ok: true, donation });
});

app.get("/api/admin/sponsors", requireAdmin, (req, res) => res.json(readJSON("sponsors.json")));

app.post(["/api/sponsors", "/api/admin/sponsors"], requireAdmin, (req, res) => {
  res.json({ ok: true, sponsor: addRecord("sponsors.json", req.body) });
});

app.get("/api/donate-success-meta", (req, res) => {
  const source = req.query.source || "unknown";
  res.json({
    ok: true,
    source,
    message: `Thank you for supporting Boardwalk Clay via ${source}.`
  });
});

// Serves the website too when the public folder ships with the backend
app.use(express.static(path.join(HERE, "..", "public")));

// -----------------------------------------------------
// START SERVER
// -----------------------------------------------------
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("Boardwalk backend running on port " + PORT));
