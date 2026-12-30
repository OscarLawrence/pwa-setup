import sharp from "sharp";

const INPUT_LIMIT = 25_000_000;

export async function makeIcons(file, background) {
  const source = sharp(file, { limitInputPixels: INPUT_LIMIT, failOn: "warning" });
  const { format, pages } = await source.metadata();
  if (!["svg", "png", "jpeg", "webp"].includes(format) || (pages ?? 1) > 1) {
    throw new Error("Provide one SVG, PNG, JPEG, or still WebP image.");
  }
  const specs = [
    ["icon-192.png", 192, 192, true],
    ["icon-512.png", 512, 512, true],
    ["icon-maskable.png", 512, 288, false],
    ["apple-touch-icon.png", 180, 144, false],
  ];

  return Promise.all(specs.map(async ([name, size, content, alpha]) => {
    const artwork = await source.clone().autoOrient()
      .resize(content, content, { fit: "contain", background: "#00000000" })
      .png().toBuffer();
    if (alpha) return [name, artwork];
    const png = await sharp({ create: { width: size, height: size, channels: 3, background } })
      .composite([{ input: artwork, gravity: "centre" }])
      .removeAlpha().png().toBuffer();
    return [name, png];
  }));
}
