import "./install-button.js";

async function register() {
  const script = new URL("../pwa-sw.js", import.meta.url);
  const scope = new URL("./", script).href;
  const registrations = await navigator.serviceWorker.getRegistrations();
  const existing = registrations.find((registration) => registration.scope === scope);
  if ([existing?.active, existing?.waiting, existing?.installing].some(
    (worker) => worker && worker.scriptURL !== script.href,
  )) {
    throw new Error("A different service worker already owns this scope.");
  }
  await navigator.serviceWorker.register(script, { updateViaCache: "none" });
}

if (window.isSecureContext && "serviceWorker" in navigator) {
  register().catch((error) => console.warn("PWA service worker:", error));
}
