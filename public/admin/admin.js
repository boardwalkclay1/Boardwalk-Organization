const byId = id => document.getElementById(id);
const el = (...args) => BCO.el(...args);

function showError(err) {
  if (err.status === 401) return BCO.logout();
  byId("status").textContent = err.message;
  byId("status").scrollIntoView();
}

function button(label, action) {
  const node = el("button", label, "small");
  node.type = "button";
  node.onclick = () => Promise.resolve(action()).catch(showError);
  return node;
}

function showPassword(user, password) {
  const notice = byId("password-notice");
  notice.hidden = false;
  notice.textContent = `Temporary password for ${user.email}: ${password} — send it to them now; it is shown only once.`;
  notice.scrollIntoView({ block: "center" });
}

async function createUser(data) {
  const { user, temporaryPassword } = await BCO.api("/api/admin/users", "POST", data);
  await refresh();
  showPassword(user, temporaryPassword);
}

async function updateUser(id, change) {
  const { user, temporaryPassword } = await BCO.api(`/api/admin/users/${id}`, "PATCH", change);
  await refresh();
  if (temporaryPassword) showPassword(user, temporaryPassword);
}

function renderSignups(signups, users) {
  byId("signups").replaceChildren(...signups.map(s => {
    const card = el("div", undefined, "card");
    card.append(el("strong", `${s.type.toUpperCase()}: ${s.name}`));
    [
      ["Email", s.email], ["Phone", s.phone], ["Age", s.age], ["Availability", s.availability],
      ["Experience", s.experience], ["Message", s.message],
      ["Guardian", s.guardianName && `${s.guardianName} (${s.guardianEmail}), consent given`]
    ].forEach(([label, value]) => value && card.append(el("div", `${label}: ${value}`)));

    if (s.type !== "volunteer" && !users.some(u => u.email === s.email)) {
      card.append(button(`Approve as ${s.type}`, () => createUser({ role: s.type, name: s.name, email: s.email })));
    }
    card.append(button("Remove", async () => {
      if (!confirm(`Remove the sign-up from ${s.name}?`)) return;
      await BCO.api(`/api/admin/signups/${s.id}`, "DELETE");
      await refresh();
    }));
    return card;
  }));
  if (!signups.length) byId("signups").append(el("p", "No sign-ups yet."));
}

function renderUsers(users) {
  const mentors = users.filter(u => u.role === "mentor");
  byId("users").replaceChildren(...users.map(u => {
    const card = el("div", undefined, "card");
    card.append(el("strong", `${u.role.toUpperCase()}: ${u.name}`), el("div", u.email + (u.active ? "" : " (disabled)")));

    if (u.role === "mentee") {
      const select = el("select");
      select.append(new Option("No mentor assigned", ""), ...mentors.map(m => new Option(m.name, m.id)));
      select.value = u.mentorId || "";
      select.onchange = () => updateUser(u.id, { mentorId: select.value }).catch(showError);
      const label = el("label", "Mentor ");
      label.append(select);
      card.append(label);
    }
    card.append(
      button("Reset password", () => updateUser(u.id, { resetPassword: true })),
      button(u.active ? "Disable" : "Enable", () => updateUser(u.id, { active: !u.active }))
    );
    return card;
  }));
}

async function refresh() {
  const [signups, users, events, messages, tasks, sponsors] = await Promise.all(
    ["signups", "users", "events", "messages", "tasks", "sponsors"].map(name => BCO.api(`/api/admin/${name}`))
  );
  renderSignups(signups, users);
  renderUsers(users);

  BCO.calendar(byId("calendar"), events, async event => {
    if (!confirm(`Delete "${event.title}"?`)) return;
    await BCO.api(`/api/admin/events/${event.id}`, "DELETE").then(refresh).catch(showError);
  });

  const nameOf = id => users.find(u => u.id === id)?.name || "Unknown";
  byId("messages").replaceChildren(...messages.map(m => {
    const to = m.fromId === m.mentorId ? m.menteeId : m.mentorId;
    return el("p", `${new Date(m.createdAt).toLocaleString()} — ${nameOf(m.fromId)} → ${nameOf(to)}: ${m.body}`);
  }));

  byId("tasks").replaceChildren(...tasks.map(t => el("li", [t.title, t.desc].filter(Boolean).join(" — "))));
  byId("sponsors").replaceChildren(...sponsors.map(s => el("li", [s.name, s.email].filter(Boolean).join(" — "))));
}

function onSubmit(formId, action) {
  byId(formId).addEventListener("submit", async e => {
    e.preventDefault();
    byId("status").textContent = "";
    try {
      await action(Object.fromEntries(new FormData(e.target)));
      e.target.reset();
    } catch (err) {
      showError(err);
    }
  });
}

const save = endpoint => async data => {
  await BCO.api(endpoint, "POST", data);
  await refresh();
};

onSubmit("user-form", createUser);
onSubmit("event-form", save("/api/admin/events"));
onSubmit("task-form", save("/api/admin/tasks"));
onSubmit("sponsor-form", save("/api/admin/sponsors"));
byId("logout").addEventListener("click", () => BCO.logout());

if (BCO.token()) refresh().catch(showError);
else location.replace("/pages/login.html");
