document.getElementById("login-form").addEventListener("submit", async e => {
  e.preventDefault();
  try {
    const { token, role } = await BCO.api("/api/login", "POST", Object.fromEntries(new FormData(e.target)));
    sessionStorage.setItem("bcoToken", token);
    location.href = role === "admin" ? "/admin/index.html" : "/pages/dashboard.html";
  } catch (err) {
    document.getElementById("status").textContent = err.message;
  }
});
