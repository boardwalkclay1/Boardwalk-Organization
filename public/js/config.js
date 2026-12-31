// Site settings. Paste your Givebutter campaign link between the quotes below.
window.BCO_CONFIG = {
  GIVEBUTTER_URL: "",

  // Backend address. Local testing uses the same server that serves the page.
  API_BASE: ["localhost", "127.0.0.1"].includes(location.hostname)
    ? ""
    : "https://boardwalk-organization-production.up.railway.app"
};
