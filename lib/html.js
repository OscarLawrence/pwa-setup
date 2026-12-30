import { parse } from "parse5";

const markers = {
  head: [" pwa-setup:head:start ", " pwa-setup:head:end "],
  body: [" pwa-setup:body:start ", " pwa-setup:body:end "],
};

function* walk(node) {
  yield node;
  for (const child of node.childNodes ?? []) yield* walk(child);
}

const attribute = (node, name) => node.attrs?.find((item) => item.name === name)?.value;

function block(parent, labels) {
  const comments = parent.childNodes.filter((node) => node.nodeName === "#comment");
  const starts = comments.filter((node) => node.data === labels[0]);
  const ends = comments.filter((node) => node.data === labels[1]);
  if (!starts.length && !ends.length) return;
  if (starts.length !== 1 || ends.length !== 1 ||
      starts[0].sourceCodeLocation.startOffset >= ends[0].sourceCodeLocation.startOffset) {
    throw new Error("Invalid PWA Setup HTML markers. Repair the generated block before rerunning.");
  }
  return {
    start: starts[0].sourceCodeLocation.startOffset,
    end: ends[0].sourceCodeLocation.endOffset,
  };
}

function replacement(range, position, labels, lines) {
  if (!range && !lines.length) return;
  const content = lines.length
    ? [`<!--${labels[0]}-->`, ...lines, `<!--${labels[1]}-->`].join("\n")
    : "";
  if (range) return { ...range, content };
  return { start: position, end: position, content: `\n${content}\n` };
}

export function integrateHtml(html, options) {
  // parse5 treats a byte order mark as body text, so keep it out of the parsed source.
  if (html.startsWith("\uFEFF")) return `\uFEFF${integrateHtml(html.slice(1), options)}`;
  const { color, manualButton } = options;
  const document = parse(html, { sourceCodeLocationInfo: true });
  const nodes = [...walk(document)];
  const head = nodes.find((node) => node.tagName === "head");
  const body = nodes.find((node) => node.tagName === "body");
  const headEnd = head.sourceCodeLocation?.endTag?.startOffset;
  const bodyStart = body.sourceCodeLocation?.startTag?.endOffset;
  if (headEnd === undefined || bodyStart === undefined) {
    throw new Error("index.html needs an explicit </head> and <body>.");
  }

  const managedHead = block(head, markers.head);
  const managedBody = block(body, markers.body);
  const authored = nodes.filter((node) => {
    const offset = node.sourceCodeLocation?.startOffset;
    return ![managedHead, managedBody].some((range) => (
      range && offset >= range.start && offset < range.end
    ));
  });
  const hasLink = (rel) => authored.some((node) => (
    node.tagName === "link" && attribute(node, "rel")?.toLowerCase().split(/\s+/).includes(rel)
  ));
  const hasMeta = (name) => authored.some((node) => (
    node.tagName === "meta" && attribute(node, "name")?.toLowerCase() === name
  ));
  if (authored.some((node) => node.tagName === "base" && attribute(node, "href") !== undefined)) {
    throw new Error("Remove <base href> before setup. Use URLs relative to the deployment folder.");
  }
  if (hasLink("manifest")) throw new Error("index.html already links a manifest.");
  if (authored.some((node) => node.tagName === "script" && (
    /\bserviceWorker\s*\.\s*register\s*\(/.test(node.childNodes?.[0]?.value ?? "") ||
    /(?:^|\/)registerSW\.js(?:[?#]|$)/i.test(attribute(node, "src") ?? "")
  ))) {
    throw new Error("index.html already registers a service worker.");
  }

  const headLines = ['<link rel="manifest" href="./_pwa/manifest.webmanifest">'];
  if (!hasMeta("viewport")) headLines.push('<meta name="viewport" content="width=device-width, initial-scale=1">');
  if (!hasMeta("theme-color")) headLines.push(`<meta name="theme-color" content="${color}">`);
  if (!hasLink("icon")) headLines.push('<link rel="icon" href="./_pwa/icon-192.png">');
  if (!hasLink("apple-touch-icon")) headLines.push('<link rel="apple-touch-icon" href="./_pwa/apple-touch-icon.png">');
  headLines.push('<link rel="stylesheet" href="./_pwa/install.css">');
  headLines.push('<script type="module" src="./_pwa/register.js"></script>');

  const autoButton = !manualButton && !authored.some((node) => node.tagName === "app-install");
  const changes = [
    replacement(managedHead, headEnd, markers.head, headLines),
    replacement(managedBody, bodyStart, markers.body, autoButton ? ["<app-install></app-install>"] : []),
  ].filter(Boolean).sort((a, b) => b.start - a.start);
  for (const { start, end, content } of changes) html = html.slice(0, start) + content + html.slice(end);
  return html;
}
