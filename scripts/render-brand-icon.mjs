import { writeFile } from "node:fs/promises";
import { createCanvas, Path2D } from "@napi-rs/canvas";
import { lightSource, ribbonStops, ribbonTurns, ribbonWing } from "../src/renderer/components/brandArtwork.ts";

const size = 608;
const icon = createCanvas(size, size);
const context = icon.getContext("2d");
context.fillStyle = "#FFFFFF";
context.beginPath();
context.roundRect(0, 0, size, size, size * 0.23);
context.fill();

const scale = size * 0.74 / 160;
context.translate(size / 2, size / 2);
context.scale(scale, scale);
const wing = new Path2D(ribbonWing);
for (const turn of ribbonTurns) {
  context.save();
  context.rotate(turn * Math.PI / 180);
  context.translate(-80, -80);
  const gradient = context.createLinearGradient(80, 4, 151, 91);
  for (const { offset, light } of ribbonStops) gradient.addColorStop(offset, light);
  context.fillStyle = gradient;
  context.fill(wing);
  context.restore();
}

context.translate(-80, -80);
context.fill(new Path2D(lightSource));
await writeFile(new URL("../public/brand/illuminate.png", import.meta.url), icon.toBuffer("image/png"));
