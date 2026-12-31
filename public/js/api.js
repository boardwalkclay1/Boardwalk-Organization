// Shared helpers for the join, login, dashboard and admin pages
window.BCO = {
  token: () => sessionStorage.getItem("bcoToken"),

  async api(endpoint, method = "GET", body) {
    const headers = { "Content-Type": "application/json" };
    if (this.token()) headers.Authorization = `Bearer ${this.token()}`;

    let res;
    try {
      res = await fetch(window.BCO_CONFIG.API_BASE + endpoint, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined
      });
    } catch {
      throw new Error("Can't reach the server. Please try again shortly.");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = new Error(data.error || "Something went wrong");
      error.status = res.status;
      throw error;
    }
    return data;
  },

  // textContent only, so user-submitted text is never treated as HTML
  el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  },

  async logout() {
    await this.api("/api/logout", "POST").catch(() => {});
    sessionStorage.removeItem("bcoToken");
    location.href = "/pages/login.html";
  },

  eventLine(event) {
    return [event.date, event.time, event.title, event.location].filter(Boolean).join(" · ");
  },

  // Month grid plus a list of that month's events
  calendar(container, events, onDelete) {
    const shown = new Date();
    shown.setDate(1);

    const draw = () => {
      const year = shown.getFullYear();
      const month = shown.getMonth();
      const prefix = `${year}-${String(month + 1).padStart(2, "0")}`;
      const inMonth = events
        .filter(e => String(e.date).startsWith(prefix))
        .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));

      const bar = this.el("div", undefined, "cal-bar");
      const prev = this.el("button", "‹");
      const next = this.el("button", "›");
      prev.type = next.type = "button";
      prev.onclick = () => { shown.setMonth(month - 1); draw(); };
      next.onclick = () => { shown.setMonth(month + 1); draw(); };
      bar.append(prev, this.el("strong", shown.toLocaleDateString("en-US", { month: "long", year: "numeric" })), next);

      const grid = this.el("div", undefined, "cal-grid");
      ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].forEach(d => grid.append(this.el("div", d, "cal-head")));
      for (let i = 0; i < shown.getDay(); i++) grid.append(this.el("div"));
      for (let day = 1; day <= new Date(year, month + 1, 0).getDate(); day++) {
        const date = `${prefix}-${String(day).padStart(2, "0")}`;
        const cell = this.el("div", String(day), "cal-day");
        inMonth.filter(e => e.date === date).forEach(e => cell.append(this.el("span", e.title, "cal-event")));
        grid.append(cell);
      }

      const list = this.el("ul");
      inMonth.forEach(event => {
        const item = this.el("li", this.eventLine(event));
        if (event.description) item.append(this.el("div", event.description));
        if (onDelete) {
          item.append(this.el("em", ` (${event.audience || "public"}) `));
          const remove = this.el("button", "Delete", "small");
          remove.onclick = () => onDelete(event);
          item.append(remove);
        }
        list.append(item);
      });
      if (!inMonth.length) list.append(this.el("li", "No events this month."));

      container.replaceChildren(bar, grid, list);
    };
    draw();
  }
};
