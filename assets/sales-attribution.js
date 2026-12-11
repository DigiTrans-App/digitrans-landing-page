// The sales choice is separate from the browser pixel and is never preselected.
export function setupSalesMeasurement(win, doc) {
  const form = doc.getElementById("digitrust-intake");
  const fields = doc.getElementById("sales-options");
  if (!form || !fields) return;
  const intent = form.elements.namedItem("intent").value;
  if (!["quickstart", "readiness-check"].includes(intent)) return;
  fields.hidden = false;
  fields.disabled = false;
  const review = doc.getElementById("sales-review");
  if (review && intent === "quickstart") { review.hidden = false; review.disabled = false; }
  const choice = form.elements.namedItem("sales_measurement_consent");
  const click = form.elements.namedItem("sales_click_ref");
  function allowed() {
    try {
      return ["www.digitranshq.com", "digitranshq.com"].includes(win.location.hostname)
        && win.navigator.globalPrivacyControl !== true && win.navigator.doNotTrack !== "1"
        && win.navigator.webdriver !== true && win.location.hash !== "#analytics=off"
        && win.localStorage.getItem("digitrust_measurement_excluded") !== "1";
    } catch { return false; }
  }
  choice.disabled = !allowed();
  form.addEventListener("submit", () => {
    click.value = "";
    if (!allowed() || !choice.checked) return;
    const url = new URL(win.location.href);
    const fromUrl = url.searchParams.getAll("oppref");
    const fromCookie = doc.cookie.split(";").map(s => s.trim()).filter(s => s.startsWith("__oppref="));
    const ref = fromUrl.length === 1 ? fromUrl[0] : fromUrl.length === 0 && fromCookie.length === 1
      ? fromCookie[0].slice("__oppref=".length) : "";
    if (/^[A-Za-z0-9_.~=-]{1,4096}$/.test(ref)) click.value = ref;
  });
}

if (typeof window !== "undefined") setupSalesMeasurement(window, document);
