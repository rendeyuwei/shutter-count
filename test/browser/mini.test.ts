import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";

test(
  "static mini tool reads files locally, recovers from failures, and makes no API requests",
  { timeout: 60000 },
  async (t) => {
    const root = path.resolve("dist/mini-tool");
    for (const name of ["index.html", "app.js", "style.css"]) {
      const source = await readFile(path.join(root, name), "utf8");
      assert.doesNotMatch(
        source,
        /https?:|wss?:|\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|WebAssembly)\b|@import|url\(/i
      );
    }
    const server = createServer(async (req, res) => {
      const name = req.url === "/" ? "index.html" : (req.url || "").slice(1);
      if (!["index.html", "app.js", "style.css"].includes(name)) {
        res.writeHead(404).end();
        return;
      }
      res.setHeader(
        "Content-Type",
        name.endsWith("js")
          ? "text/javascript"
          : name.endsWith("css")
            ? "text/css"
            : "text/html"
      );
      res.end(await readFile(path.join(root, name)));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve)
    );
    t.after(
      () =>
        new Promise<void>((resolve, reject) =>
          server.close((err) => (err ? reject(err) : resolve()))
        )
    );
    const address = server.address();
    assert(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    const browser = await chromium.launch(
      process.env.CHROME_PATH
        ? { executablePath: process.env.CHROME_PATH }
        : { channel: "chrome" }
    );
    t.after(() => browser.close());
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    const requests: string[] = [];
    const unexpected: string[] = [];
    context.on("request", (req) => requests.push(req.url()));
    const errors: string[] = [];
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (
        url.origin !== origin ||
        !["/", "/app.js", "/style.css"].includes(url.pathname)
      ) {
        unexpected.push(url.href);
        await route.abort();
      } else await route.continue();
    });
    const page = await context.newPage();
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("websocket", (socket) => unexpected.push(socket.url()));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.addInitScript(() => {
      Object.assign(window, {
        xhs: {
          launchOptions: { miniToolEnv: { buildVersion: 9533000 } },
          miniTool: {
            rewardAuthor() {
              throw new Error("Reward disabled");
            },
          },
        },
      });
    });
    await page.goto(origin);
    // No network remains available after packaged resources have loaded.
    await context.setOffline(true);
    const input = page.locator("#photo");
    const result = page.locator("#result");
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByText("选择 JPEG 原图").click(),
    ]);
    await chooser.setFiles("test/fixtures/NikonD70.jpg");
    await page.waitForFunction(() =>
      document.querySelector("#result")!.textContent!.includes("526")
    );
    assert.equal(await input.inputValue(), "");
    await input.setInputFiles("test/fixtures/Canon.jpg");
    await page.waitForFunction(() =>
      document.querySelector("#result")!.textContent!.includes("未读取到")
    );
    await input.setInputFiles({
      name: "raw.nef",
      mimeType: "image/x-nikon-nef",
      buffer: Buffer.from([73, 73, 42, 0]),
    });
    await page.waitForFunction(() =>
      document.querySelector("#result")!.textContent!.includes("不支持 RAW")
    );
    await input.setInputFiles({
      name: "stripped.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from([255, 216, 255, 218, 0, 2]),
    });
    await page.waitForFunction(() =>
      document.querySelector("#result")!.textContent!.includes("没有找到 EXIF")
    );
    assert.match(await result.innerText(), /原始文件/);
    await input.setInputFiles({
      name: "broken.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from([255, 216, 255, 225, 0, 20]),
    });
    await page.waitForFunction(() =>
      document.querySelector("#result")!.textContent!.includes("文件不完整")
    );
    await input.setInputFiles({
      name: "large.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.alloc(25 * 1024 * 1024 + 1),
    });
    assert.match(await result.innerText(), /超过 25 MiB/);
    await input.setInputFiles("test/fixtures/NikonD2Hs.jpg");
    await page.waitForFunction(() =>
      document.querySelector("#result")!.textContent!.includes("计数 2 次")
    );
    assert.equal(await page.locator("#reward").isVisible(), false);
    assert.deepEqual(requests.sort(), [
      origin + "/",
      origin + "/app.js",
      origin + "/style.css",
    ]);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      ),
      true
    );
  }
);
