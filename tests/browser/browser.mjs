import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { startServer } from "./server.mjs";

export const profileDir = fileURLToPath(
  new URL("../../.cache/webllm-profile", import.meta.url),
);

export const launchArgs = [
  "--enable-unsafe-webgpu",
  "--ignore-gpu-blocklist",
  "--enable-features=WebGPU",
  "--use-angle=metal",
];

export async function launchBrowser() {
  await mkdir(profileDir, { recursive: true });
  return chromium.launchPersistentContext(profileDir, {
    channel: "chrome",
    headless: process.env.HEADED !== "1",
    viewport: { width: 1280, height: 900 },
    args: launchArgs,
  });
}

export async function openApp(page, url = "http://127.0.0.1:8765") {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => Boolean(window.mockStudio), null, { timeout: 30000 });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await startServer();
  const context = await launchBrowser();
  const page = await context.newPage();
  try {
    await openApp(page, server.url);
    const gpu = await page.evaluate(async () => {
      const adapter = await navigator.gpu?.requestAdapter();
      return Boolean(adapter);
    });
    console.log(`WebGPU adapter: ${gpu}`);
  } finally {
    await context.close();
    await server.close();
  }
}
