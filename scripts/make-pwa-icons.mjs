import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const pub = path.join(root, "public");
const icon = fs.readFileSync(path.join(pub, "icon.svg"));
const maskable = fs.readFileSync(path.join(pub, "icon-maskable.svg"));

await sharp(icon).resize(180, 180).png().toFile(path.join(pub, "apple-touch-icon.png"));
await sharp(icon).resize(192, 192).png().toFile(path.join(pub, "icon-192.png"));
await sharp(icon).resize(512, 512).png().toFile(path.join(pub, "icon-512.png"));
await sharp(maskable).resize(512, 512).png().toFile(path.join(pub, "icon-512-maskable.png"));

console.log("icons written");
