BCO.api("/api/events")
  .then(events => BCO.calendar(document.getElementById("calendar"), events))
  .catch(err => { document.getElementById("calendar").textContent = err.message; });
