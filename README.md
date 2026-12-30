# PWA Setup

[![CI](https://github.com/OscarLawrence/pwa-setup/actions/workflows/ci.yml/badge.svg)](https://github.com/OscarLawrence/pwa-setup/actions/workflows/ci.yml)

Turn a static web build into an installable, offline-capable app. PWA Setup generates icons
and a web manifest, integrates a reusable install button into the HTML, and precaches
the deployed files with a service worker. It runs locally on Node.js 22 or later.

## Set up an app

Install it from GitHub in your project, then run the CLI:

```sh
npm install --save-dev github:OscarLawrence/pwa-setup
npx pwa-setup setup \
  --dir dist --name "Field notes" --short-name "Notes" \
  --icon artwork/mark.svg --color '#143d44'
```

- **Plain HTML.** Point `--dir` at the deploy folder containing `index.html`. The
  [example](examples/plain/) has a page and source icon to try.
- **Vite.** Build first, then run setup on the output folder on every build. Use
  `base: "./"` or the deployment path in the Vite config so the output URLs work under
  that path. Add setup after `vite build` in your build script.
- **Preview.** Serve the resulting folder over HTTPS or at `localhost`. Try the
  **Install app** button, then reload after taking the browser offline.
- **Repeat.** The CLI refreshes its own HTML blocks and generated files. Use `--dry-run`
  to check the plan and cache size. It refuses to overwrite an existing manifest or
  common worker integration, and checks its inventory before replacing generated files.
  Keep the deploy directory separate from source, credentials and other private files.

The icon source can be SVG, PNG, JPEG or still WebP. Generated icons include 192 and
512 px PNGs, a padded 512 px maskable icon, and a 180 px Apple touch icon. The generator
preserves existing favicon, Apple touch icon, viewport and theme color declarations.

## Reuse the install component

A generated page loads the component automatically. To choose the position yourself,
use `--manual-button` and render this in your UI:

```html
<app-install></app-install>
```

To use only the component in a bundler project, install this repository as a dependency
and load it before the browser offers installation:

```js
import "pwa-setup/install";
import "pwa-setup/install.css";
```

For plain HTML, copy `browser/install-button.js` and `browser/install.css` to your own
site and link them with an external module script and stylesheet. The component has
no browser dependencies. Supply your own manifest, icons and worker when using it alone.
The button opens the native prompt when the browser offers one, otherwise it gives
platform-specific steps in English or German. A user can close the guide and continue
in the browser. The button hides when the component detects that the app is installed
in the current session or running in its own window.

## Offline and updates

The worker precaches the deployed static files, including the generated HTML, icons,
and scripts. It checks the bytes against the build’s integrity digests before taking
control. Deploy the build together and serve the files unchanged. Byte-changing HTML
or CSS post-processing must happen before setup. Use `--exclude <relative-path>`
for large or optional assets. Hidden files, source maps, `node_modules`, and common
root hosting configuration such as `_headers` and `_redirects` are skipped.
The offline shell is limited to 64 MiB.

A complete update waits for the browser to close all tabs using the previous version.
The worker never asks an open page to reload. It serves the cached entry at the
deployment folder URL and cached static files by their exact URL. Other requests use
the network, including APIs, form submissions, and deep links with no corresponding
cached file. The CLI integrates one root `index.html`; Vite apps should use the root
entry or hash routing for offline navigation. Existing custom workers, server-rendered
apps, and apps needing offline API data require their own integration.

## Hosting

- Every precached file must be reachable at its path. A missing or altered file stops the
  worker from installing, and the page keeps working online. Exclude files your host
  does not serve. Same-origin redirects to clean URLs, such as `/about.html` to `/about`,
  are supported.
- Serve `pwa-sw.js` and `index.html` with `Cache-Control: no-cache`. Avoid host features
  that rewrite files, such as HTML minification or script injection.
- For GitHub Pages published from a branch, add an empty `.nojekyll` file to the published
  root. Jekyll otherwise leaves out the `_pwa` folder.
- With a Content Security Policy, allow `'self'` for scripts, styles, images, the manifest,
  workers and connections. No inline code is added.
- If setup is interrupted, rebuild the deploy folder and run it again.
- To retire the worker, keep serving a `pwa-sw.js` that calls
  `self.registration.unregister()`. Browsers can keep using the old worker if
  you only delete the file.

## Development

```sh
npm ci
npm test
npx playwright install --no-shell chromium
npm run test:browser
```

The Chromium test serves a generated app from a subfolder, checks installability, opens
the install guide, reloads offline, rejects a partially deployed build, and verifies that
a complete update waits while the old tab stays open. Browser-specific native installation needs manual device testing.

## References

The setup steps take inspiration from PWABuilder. The offline build step follows the
same general precache approach as Workbox and Vite PWA. The CLI uses parse5 to find
HTML insertion points and sharp to render icons locally. The initial install component
comes from App Kit under the MIT license.

- [PWABuilder manifest, icons and service worker tools](https://github.com/pwa-builder/PWABuilder/blob/main/docs/builder/using-pwabuilder-features.md)
- [PWABuilder Starter](https://github.com/pwa-builder/pwa-starter)
- [Workbox build modes](https://developer.chrome.com/docs/workbox/modules/workbox-build)
- [Vite PWA service worker strategies and behaviors](https://vite-pwa-org.netlify.app/guide/service-worker-strategies-and-behaviors)
- [PWA Asset Generator](https://github.com/elegantapp/pwa-asset-generator)
- [parse5 source locations](https://parse5.js.org/interfaces/parse5.ParserOptions.html)
- [sharp image resizing](https://sharp.pixelplumbing.com/api-resize/)
