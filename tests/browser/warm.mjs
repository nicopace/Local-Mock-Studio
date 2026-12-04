import { launchBrowser, openApp } from "./browser.mjs";
import { startServer } from "./server.mjs";

const server = await startServer(8766);
const context = await launchBrowser();
const page = await context.newPage();

try {
  await openApp(page, server.url);
  const diagnostics = await page.evaluate(async () => {
    await window.mockStudio.loadModel();
    return window.mockStudio.diagnostics();
  });
  console.log(JSON.stringify(diagnostics, null, 2));
  if (!diagnostics.modelCached) {
    throw new Error("Model was loaded but is not reported as cached.");
  }
  console.log("Model warm-up complete. Future browser runs should load from cache.");
} finally {
  await context.close();
  await server.close();
}
