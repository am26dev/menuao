import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
const base = "http://127.0.0.1:3102";
test("Launch: robots, sitemap, security.txt and 404 page", async () => {
  const root = path.resolve("test-data");
  mkdirSync(root, { recursive: true });
  const data = mkdtempSync(path.join(root, "launch-"));
  const server = spawn(process.execPath, ["server.js"], {
    env: {
      ...process.env,
      PORT: "3102",
      DATA_DIR: data,
      PUBLIC_URL: base,
      NODE_ENV: "test",
      TRUST_PROXY_HOPS: "0",
    },
    stdio: "pipe",
  });
  try {
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(base + "/api/health")).ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    const robots = await fetch(base + "/robots.txt");
    assert.equal(robots.status, 200);
    const rt = await robots.text();
    assert.match(rt, /Disallow: \/gestao/);
    assert.match(rt, /Sitemap: http:\/\/127\.0\.0\.1:3102\/sitemap\.xml/);
    const sm = await fetch(base + "/sitemap.xml");
    assert.equal(sm.status, 200);
    assert.match(sm.headers.get("content-type"), /xml/);
    assert.match(
      await sm.text(),
      /<loc>http:\/\/127\.0\.0\.1:3102\/espacos-de-alimentacao<\/loc>/,
    );
    const sec = await fetch(base + "/.well-known/security.txt");
    assert.equal(sec.status, 200);
    assert.match(await sec.text(), /^Contact: mailto:/m);
    const nf = await fetch(base + "/nao-existe");
    assert.equal(nf.status, 404);
    const body = await nf.text();
    assert.match(body, /Página não encontrada/);
    assert.doesNotMatch(body, /Cannot GET/);
    const api = await fetch(base + "/api/nao-existe");
    assert.equal(api.status, 404);
    assert.match(api.headers.get("content-type"), /json/);
  } finally {
    server.kill();
    rmSync(data, { recursive: true, force: true });
  }
});
