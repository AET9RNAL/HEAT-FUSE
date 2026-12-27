import { test } from "node:test";
import assert from "node:assert/strict";
import { matchAppLanguage } from "../src/utils/systemLanguage.ts";

test("each system language gets its catalog", () => {
  const expected = {
    "en-GB": "en", "fr-CA": "fr", "de-AT": "de", "es-419": "es", "it-IT": "it", "pt-BR": "br", "pt-PT": "br",
    "pl-PL": "pl", ru: "ru", uk: "ua", "uk-UA": "ua", ja: "ja", "ja-JP": "ja",
  };
  for (const [tag, language] of Object.entries(expected)) assert.equal(matchAppLanguage([tag]), language, tag);
});

test("Chinese follows the script first, then the region", () => {
  const expected = {
    zh: "zh-cn", "zh-CN": "zh-cn", "zh-SG": "zh-cn", "zh-Hans-CN": "zh-cn", "zh-Hans-HK": "zh-cn",
    "zh-TW": "zh-tw", "zh-HK": "zh-tw", "zh-MO": "zh-tw", "zh-Hant-TW": "zh-tw", "zh-Hant": "zh-tw",
  };
  for (const [tag, language] of Object.entries(expected)) assert.equal(matchAppLanguage([tag]), language, tag);
});

test("the first system language with a catalog wins", () => {
  assert.equal(matchAppLanguage(["en-US", "en-001", "uk", "ru"]), "en");
  assert.equal(matchAppLanguage(["cs-CZ", "de-DE", "en-US"]), "de");
});

test("Breton is not Brazilian Portuguese", () => {
  assert.equal(matchAppLanguage(["br-FR", "fr-FR"]), "fr");
});

test("a list with no match gives English", () => {
  for (const list of [[], [""], ["cs-CZ", "sv-SE"]]) assert.equal(matchAppLanguage(list), "en");
});
