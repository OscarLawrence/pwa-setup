// Load this module early in the page, before the browser offers installation.
const displayMode = matchMedia(
  "(display-mode: standalone), (display-mode: window-controls-overlay)",
);
const changes = new EventTarget();
let prompt;
let installed = false;

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  prompt = event;
  installed = false;
  changes.dispatchEvent(new Event("change"));
});

window.addEventListener("appinstalled", () => {
  prompt = undefined;
  installed = true;
  changes.dispatchEvent(new Event("change"));
});

displayMode.addEventListener("change", () => changes.dispatchEvent(new Event("change")));

const texts = {
  en: {
    install: "Install app",
    close: "Close",
    browser: "You can keep using this app in your browser.",
    ios: [
      "Open the browser’s Share menu.",
      "Choose Add to Home Screen. If you see Open as Web App, turn it on.",
      "Tap Add. If you can’t find Add to Home Screen, open this page in Safari.",
    ],
    android: [
      "Open your browser’s menu.",
      "Choose Install app or Add to Home screen, then confirm. Choose Install if offered.",
      "If you can’t find either option, try opening this page in Chrome.",
    ],
    safari: [
      "In Safari on macOS Sonoma or later, open the File menu.",
      "Choose Add to Dock and confirm.",
      "If you can’t find Add to Dock, try opening this page in Chrome or Edge.",
    ],
    desktop: [
      "Look for an install icon in the address bar or an Install app option in the browser menu.",
      "Select it and confirm. If you can’t find it, try opening this page in Chrome or Edge.",
    ],
  },
  de: {
    install: "App installieren",
    close: "Schließen",
    browser: "Du kannst die App auch im Browser weiter nutzen.",
    ios: [
      "Öffne im Browser das Teilen-Menü.",
      "Wähle „Zum Home-Bildschirm“. Falls „Als Web-App öffnen“ angezeigt wird, schalte es ein.",
      "Tippe auf „Hinzufügen“. Fehlt „Zum Home-Bildschirm“, öffne diese Seite in Safari.",
    ],
    android: [
      "Öffne das Browsermenü.",
      "Wähle „App installieren“ oder „Zum Startbildschirm hinzufügen“ und bestätige. Wähle „Installieren“, wenn du die Wahl hast.",
      "Fehlen beide Optionen, versuche es mit Chrome.",
    ],
    safari: [
      "Öffne in Safari ab macOS Sonoma das Menü „Ablage“.",
      "Wähle „Zum Dock hinzufügen“ und bestätige.",
      "Fehlt „Zum Dock hinzufügen“, versuche es mit Chrome oder Edge.",
    ],
    desktop: [
      "Suche in der Adressleiste nach einem Installationssymbol oder im Browsermenü nach „App installieren“.",
      "Wähle die Option aus und bestätige. Fehlt sie, versuche es mit Chrome oder Edge.",
    ],
  },
};

function platform() {
  const agent = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(agent) || (/Mac/.test(agent) && navigator.maxTouchPoints > 1))
    return "ios";
  if (/Android/.test(agent)) return "android";
  if (
    /Mac/.test(agent) &&
    /Version\/.*Safari/.test(agent) &&
    !/Chrome|Chromium|Edg|OPR/.test(agent)
  )
    return "safari";
  return "desktop";
}

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

class AppInstall extends HTMLElement {
  connectedCallback() {
    this.update();
    changes.addEventListener("change", this.update);
  }

  disconnectedCallback() {
    changes.removeEventListener("change", this.update);
    this.querySelector("dialog")?.close();
  }

  update = () => {
    this.hidden = installed || displayMode.matches || navigator.standalone === true;
    if (this.hidden) this.querySelector("dialog")?.close();
    if (this.childElementCount || this.hidden) return;

    const language = navigator.languages
      .map((tag) => tag.toLowerCase().split("-")[0])
      .find((tag) => tag === "en" || tag === "de");
    const text = texts[language ?? "en"];
    const button = element("button", text.install);
    button.type = "button";
    const dialog = document.createElement("dialog");
    dialog.setAttribute("aria-label", text.install);
    const heading = element("h2", text.install);
    heading.tabIndex = -1;
    const steps = document.createElement("ol");
    steps.append(...text[platform()].map((step) => element("li", step)));
    const close = element("button", text.close);
    close.type = "button";
    close.addEventListener("click", () => dialog.close());
    dialog.append(heading, steps, element("p", text.browser), close);

    button.addEventListener("click", async () => {
      if (button.getAttribute("aria-disabled") === "true") return;
      const current = prompt;
      if (current) {
        prompt = undefined;
        button.setAttribute("aria-disabled", "true");
        try {
          if ((await current.prompt()).outcome === "accepted") return;
        } catch {
          // Browser restrictions can prevent the prompt. Offer the menu steps.
        } finally {
          button.removeAttribute("aria-disabled");
        }
      }
      if (!this.isConnected || this.hidden) return;
      dialog.showModal();
      heading.focus();
    });
    this.append(button, dialog);
  };
}

// A page can bundle its own copy alongside the generated one.
if (!customElements.get("app-install")) customElements.define("app-install", AppInstall);
