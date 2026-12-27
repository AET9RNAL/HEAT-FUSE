import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { splitLegalLinks } from "../src/utils/legalLinks.ts";

const localesDir = new URL("../src/locales/", import.meta.url);
const catalogs = readdirSync(localesDir)
  .filter((file) => file.endsWith(".json"))
  .map((file) => ({ file, strings: JSON.parse(readFileSync(new URL(file, localesDir), "utf8")) }));

test("a sentence splits into text and links, with the words after the last link", () => {
  assert.deepEqual(splitLegalLinks("Sie stimmen unseren\n<tos>AGB</tos> und <privacy>Regeln</privacy> zu."), [
    { text: "Sie stimmen unseren\n" },
    { text: "AGB", link: "tos" },
    { text: " und " },
    { text: "Regeln", link: "privacy" },
    { text: " zu." },
  ]);
});

test("each catalog has both legal links in both sentences", () => {
  for (const { file, strings } of catalogs) {
    for (const key of ["legalSignIn", "legalSignUp"]) {
      const parts = splitLegalLinks(strings.appauth[key]);
      const links = parts.flatMap((part) => part.link ?? []);
      assert.deepEqual(links.sort(), ["privacy", "tos"], `${file} ${key}`);
      assert.ok(parts.every((part) => !/[<>]/.test(part.text)), `${file} ${key} has a broken tag`);
    }
  }
});

test("each catalog names the brand once in the telemetry consent, for the highlight", () => {
  for (const { file, strings } of catalogs) {
    assert.equal(strings.appauth.telemetryConsent.split(strings.common.brandName).length, 2, file);
  }
});
