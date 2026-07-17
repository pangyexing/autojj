import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

test("the static entry point connects the app and stylesheet", async () => {
  const html = await readFile(new URL("index.html", root), "utf8");

  assert.match(html, /<link rel="stylesheet" href="\/src\/styles\.css"/);
  assert.match(html, /<script type="module" src="\/src\/app\.js"><\/script>/);
  assert.match(html, /id="upload-view"/);
  assert.match(html, /id="analysis-view"/);
  assert.match(html, /id="editor-view"/);
  assert.match(html, /id="export-dialog"/);
});

test("every literal ID queried by the app exists in the document", async () => {
  const [html, app] = await Promise.all([
    readFile(new URL("index.html", root), "utf8"),
    readFile(new URL("src/app.js", root), "utf8"),
  ]);

  const documentIds = new Set([...html.matchAll(/\bid="([A-Za-z][\w:-]*)"/g)].map((match) => match[1]));
  const queriedIds = new Set([...app.matchAll(/\$\("#([A-Za-z][\w-]*)"\)/g)].map((match) => match[1]));
  const missing = [...queriedIds].filter((id) => !documentIds.has(id));

  assert.deepEqual(missing, []);
});

test("the app remains dependency-free and exposes its local workflow", async () => {
  const packageJson = JSON.parse(await readFile(new URL("package.json", root), "utf8"));

  assert.equal(packageJson.type, "module");
  assert.equal(packageJson.dependencies, undefined);
  assert.match(packageJson.scripts.dev, /scripts\/serve\.mjs/);
  assert.match(packageJson.scripts.test, /node --test/);
});
