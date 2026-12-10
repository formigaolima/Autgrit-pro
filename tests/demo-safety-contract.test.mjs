import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const read = (file) => fs.readFileSync(path.join(process.cwd(), "src/components", file), "utf8");

test("payment split simulator cannot create a fake settled transaction", () => {
  const source = read("PaymentModule.tsx");
  assert.match(source, /DEMO_CALCULATION_ONLY_NOT_SETTLED/);
  assert.match(source, /SIMULATED — NOT CONNECTED/);
  assert.doesNotMatch(source, /mockTxHash/);
  assert.doesNotMatch(source, /SUCCESS_SPLIT_SETTLED/);
  assert.doesNotMatch(source, /setTransactions\(prev => \[newTx/);
});

test("identity verification demo does not transmit documents or claim verification", () => {
  const source = read("ComplianceVerifier.tsx");
  assert.match(source, /DEMO_NOT_VERIFIED/);
  assert.match(source, /never transmit identity documents or personal data/);
  assert.doesNotMatch(source, /witnessHash/);
  assert.doesNotMatch(source, /fetch\('\/api\/database\/update'/);
});

test("delivery module does not invent a fallback city or fleet", () => {
  const source = read("DeliveryModule.tsx");
  assert.match(source, /Do not substitute a fabricated city/);
  assert.match(source, /setUnits\(\[\]\)/);
  assert.doesNotMatch(source, /defaultCenter.*-23\.5505/);
});

test("marketplace sample profile is not presented as a verified vendor", () => {
  const source = read("MarketplaceModule.tsx");
  assert.match(source, /non verificato/);
  assert.match(source, /DEMO — NO CONTRACT/);
  assert.doesNotMatch(source, /Venditore Certificato/);
});
