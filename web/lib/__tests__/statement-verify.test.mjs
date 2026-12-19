import test from "node:test";
import assert from "node:assert/strict";
import {
  VERIFY_PATH,
  buildVerifyUrl,
  buildVerifyUrlWithRange,
  parseVerifyQuery,
  rangeFromQuery,
} from "../statement-verify.ts";

const ORIGIN = "https://payloop.example";
const ADDR = "GABC2345678901234567890123456789012345678901234567890123";

test("buildVerifyUrl is a short, single-segment link to the read-only list", () => {
  const url = buildVerifyUrl(ORIGIN, ADDR);
  assert.equal(url, `${ORIGIN}${VERIFY_PATH}${ADDR}`);
  assert.equal(url.includes("statement"), false);
  assert.ok(url.length < 120);
});

test("buildVerifyUrl tolerates a trailing slash on the origin", () => {
  assert.equal(buildVerifyUrl(`${ORIGIN}/`, ADDR), `${ORIGIN}${VERIFY_PATH}${ADDR}`);
  assert.equal(
    buildVerifyUrl(`${ORIGIN}///`, ADDR),
    `${ORIGIN}${VERIFY_PATH}${ADDR}`,
  );
});

test("buildVerifyUrlWithRange attaches the statement dates", () => {
  const url = new URL(buildVerifyUrlWithRange(ORIGIN, ADDR, "2026-01-01", "2026-12-19"));
  assert.equal(url.pathname, `${VERIFY_PATH}${ADDR}`);
  assert.equal(url.searchParams.get("from"), "2026-01-01");
  assert.equal(url.searchParams.get("to"), "2026-12-19");
});

test("parseVerifyQuery reads the address and range from a search string", () => {
  const parsed = parseVerifyQuery(`?addr=${ADDR}&from=2026-01-01&to=2026-12-19`);
  assert.equal(parsed.address, ADDR);
  assert.equal(parsed.from, "2026-01-01");
  assert.equal(parsed.to, "2026-12-19");
});

test("parseVerifyQuery accepts a bare search string and missing range", () => {
  const parsed = parseVerifyQuery(`addr=${ADDR}`);
  assert.equal(parsed.address, ADDR);
  assert.equal(parsed.from, null);
  assert.equal(parsed.to, null);
});

test("parseVerifyQuery returns null without an address", () => {
  assert.equal(parseVerifyQuery("?from=2026-01-01"), null);
  assert.equal(parseVerifyQuery(""), null);
});

test("rangeFromQuery falls back to the current year to date", () => {
  const range = rangeFromQuery({ from: null, to: null }, "2026-12-19");
  assert.equal(range.from, "2026-01-01");
  assert.equal(range.to, "2026-12-19");

  const explicit = rangeFromQuery(
    { from: "2026-03-01", to: "2026-03-31" },
    "2026-12-19",
  );
  assert.equal(explicit.from, "2026-03-01");
  assert.equal(explicit.to, "2026-03-31");
});
