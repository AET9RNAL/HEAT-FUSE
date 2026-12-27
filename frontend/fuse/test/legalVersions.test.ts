import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { LEGAL_VERSIONS, formatEffectiveDate, type LegalDocKind } from "../src/components/dialogs/legal/versions.ts";

// The text that each version covers. When a text changes, this test fails until someone decides:
// - A material change: set a new date in versions.ts and here, and the new hash. Users accept again.
// - A minor change, such as a typo: set only the new hash. Users do not accept again.
const REVIEWED: Record<LegalDocKind, { file: string; version: string; sha256: string }> = {
  license: { file: "LicenseTerms.vue", version: "2026-12-26", sha256: "4d30c9bc89d1c694aecfa0bc23773084cebd9fde31acd82c7cf459faa7e07bd9" },
  tos: { file: "TermsOfService.vue", version: "2026-12-26", sha256: "a58071de17a2c04cf5fd592560ff1ac5ea249558b6beaa42f946c330410fc778" },
  privacy: { file: "PrivacyPolicy.vue", version: "2026-12-26", sha256: "309c62ccd7f847a5b75e6a2774706c12bd6f5e56e52972b6238e7cc3a39d0bfa" },
};

// Only the words count, so a change to the line wrap or the indentation does not trip the test.
function textHash(file: string): string {
  const source = readFileSync(new URL(`../src/components/dialogs/legal/${file}`, import.meta.url), "utf8");
  const template = /<template>([\s\S]*)<\/template>/.exec(source)?.[1];
  assert.ok(template, `${file} has no <template>`);
  return createHash("sha256").update(template.replace(/\s+/g, " ").trim()).digest("hex");
}

for (const [doc, reviewed] of Object.entries(REVIEWED) as [LegalDocKind, (typeof REVIEWED)[LegalDocKind]][]) {
  test(`the ${doc} text matches its reviewed version`, () => {
    assert.equal(LEGAL_VERSIONS[doc], reviewed.version, `versions.ts gives ${doc} a new date. Set the same date in REVIEWED.`);
    const hash = textHash(reviewed.file);
    assert.equal(
      hash,
      reviewed.sha256,
      `${reviewed.file} changed (sha256 ${hash}). Set a new date for a material change, or only the new hash for a minor one.`,
    );
  });
}

test("the README terms show the Terms & Conditions date", () => {
  const readme = readFileSync(new URL("../../../README.md", import.meta.url), "utf8");
  assert.ok(readme.includes(`Effective date: ${formatEffectiveDate(LEGAL_VERSIONS.license)}.`));
});

test("the effective date reads the same in every time zone", () => {
  assert.equal(formatEffectiveDate("2026-12-26"), "26 December 2026");
  assert.equal(formatEffectiveDate("2027-01-01"), "1 January 2027");
});
