import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { authErrorKey } from "../src/utils/authError.ts";

const localesDir = new URL("../src/locales/", import.meta.url);
const catalogs = readdirSync(localesDir)
  .filter((file) => file.endsWith(".json"))
  .map((file) => ({ file, strings: JSON.parse(readFileSync(new URL(file, localesDir), "utf8")) }));

const lookUp = (strings: unknown, key: string) =>
  key.split(".").reduce<any>((node, part) => node?.[part], strings);

interface ScopeText {
  label: string;
  description: string;
}

/** Read as text, because permissions.ts imports ../log.js, which exists only after the runtime build. */
function runtimeScopes(): Record<string, ScopeText> {
  const source = readFileSync(new URL("../../../runtime/src/host/permissions.ts", import.meta.url), "utf8");
  const start = source.indexOf("{", source.indexOf("export const SCOPES"));
  const end = source.indexOf("\n};", start);
  assert.ok(start > 0 && end > start, "SCOPES is not where this test looks for it");
  return new Function(`return ${source.slice(start, end + 2)}`)();
}

test("the English catalog has the text of each runtime permission", () => {
  const { strings } = catalogs.find(({ file }) => file === "en.json")!;
  const expected = Object.fromEntries(
    Object.entries(runtimeScopes()).map(([id, { label, description }]) => [id, { label, description }]),
  );
  assert.deepEqual(strings.permissionscopes, expected);
});

test("a known auth error maps to a key that each catalog has", () => {
  const errors = [
    ...[
      "invalid_credentials",
      "email_not_confirmed",
      "user_already_exists",
      "email_exists",
      "email_address_invalid",
      "weak_password",
      "same_password",
      "otp_expired",
      "over_email_send_rate_limit",
      "over_request_rate_limit",
    ].map((code) => ({ code })),
    { name: "AuthRetryableFetchError" },
    { name: "FunctionsFetchError" },
  ];
  for (const error of errors) {
    const key = authErrorKey(error);
    assert.ok(key, JSON.stringify(error));
    for (const { file, strings } of catalogs) assert.equal(typeof lookUp(strings, key), "string", `${file} ${key}`);
  }
});

test("an unknown auth error has no key", () => {
  for (const error of [null, undefined, "failed", {}, { code: "unexpected_failure" }, new Error("failed")]) {
    assert.equal(authErrorKey(error), null);
  }
});
