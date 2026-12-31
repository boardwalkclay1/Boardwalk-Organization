const form = document.getElementById("join-form");
const guardian = document.getElementById("guardian");
const statusLine = document.getElementById("status");
const params = new URLSearchParams(location.search);

if (["volunteer", "mentor", "mentee"].includes(params.get("type"))) form.elements.type.value = params.get("type");
form.elements.message.value = params.get("interest") || "";

function updateGuardian() {
  const age = Number(form.elements.age.value);
  const minor = age > 0 && age < 18 && form.elements.type.value !== "mentor";
  guardian.hidden = guardian.disabled = !minor;
  form.elements.age.min = form.elements.type.value === "mentor" ? 18 : 5;
}
form.addEventListener("input", updateGuardian);
updateGuardian();

form.addEventListener("submit", async e => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  data.guardianConsent = data.guardianConsent === "on";
  const button = form.querySelector("button");
  button.disabled = true;
  try {
    await BCO.api("/api/signups", "POST", data);
    form.reset();
    updateGuardian();
    statusLine.textContent = "Thank you! We got your sign-up and will be in touch.";
  } catch (err) {
    statusLine.textContent = err.message;
  }
  button.disabled = false;
});
