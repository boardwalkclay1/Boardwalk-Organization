const byId = id => document.getElementById(id);
const partnerSelect = byId("partner");
const messageForm = byId("message-form");
let me;
let lastThread = "";

function showError(err) {
  if (err.status === 401) return BCO.logout();
  byId("status").textContent = err.message;
}

async function loadThread() {
  const partnerId = partnerSelect.value;
  if (!partnerId) return;
  const messages = await BCO.api(`/api/messages/${partnerId}`);
  const key = partnerId + messages.length;
  if (partnerId !== partnerSelect.value || key === lastThread) return;
  lastThread = key;

  const partnerName = partnerSelect.selectedOptions[0].textContent;
  const thread = byId("thread");
  thread.replaceChildren(...messages.map(m => {
    const mine = m.fromId === me.user.id;
    const bubble = BCO.el("div", undefined, mine ? "bubble mine" : "bubble");
    bubble.append(
      BCO.el("small", `${mine ? "You" : partnerName} · ${new Date(m.createdAt).toLocaleString()}`),
      BCO.el("div", m.body)
    );
    return bubble;
  }));
  if (!messages.length) thread.append(BCO.el("p", "No messages yet."));
  thread.scrollTop = thread.scrollHeight;
}

async function load() {
  if (!BCO.token()) return location.replace("/pages/login.html");
  me = await BCO.api("/api/me");
  byId("welcome").textContent = `Welcome, ${me.user.name} (${me.user.role})`;
  byId("status").textContent = "";
  byId("password-panel").hidden = !me.user.mustChangePassword;
  byId("content").hidden = me.user.mustChangePassword;
  if (me.user.mustChangePassword) return;

  partnerSelect.replaceChildren(...me.partners.map(p => new Option(p.name, p.id)));
  if (!me.partners.length) {
    byId("thread").textContent = `You'll be able to chat once you're matched with a ${me.user.role === "mentor" ? "mentee" : "mentor"}.`;
    messageForm.querySelector("button").disabled = true;
  }

  BCO.calendar(byId("calendar"), await BCO.api("/api/me/events"));
  await loadThread();
  setInterval(() => loadThread().catch(showError), 15000);
}

byId("logout").addEventListener("click", () => BCO.logout());
partnerSelect.addEventListener("change", () => loadThread().catch(showError));

byId("password-form").addEventListener("submit", async e => {
  e.preventDefault();
  try {
    await BCO.api("/api/me/password", "POST", Object.fromEntries(new FormData(e.target)));
    await load();
  } catch (err) {
    showError(err);
  }
});

messageForm.addEventListener("submit", async e => {
  e.preventDefault();
  const field = messageForm.elements.body;
  try {
    await BCO.api(`/api/messages/${partnerSelect.value}`, "POST", { body: field.value });
    field.value = "";
    await loadThread();
  } catch (err) {
    showError(err);
  }
});

load().catch(showError);
