import test from "node:test";
import assert from "node:assert/strict";
import { configuredBaiTransfer } from "../bai-transfer.mjs";

// Fixture synthetic; generate only to exercise the mathematical checksum.
const nba = "0040" + "0".repeat(17);
const check = String(98n - BigInt(nba + "102400") % 97n).padStart(2, "0");
const iban = "AO" + check + nba;
const cfg = {
  BAI_TRANSFER_ENABLED: "true",
  BAI_TRANSFER_HOLDER: "Titular fictício de testes",
  BAI_TRANSFER_IBAN: iban,
};
test("manual transfer remains unavailable unless explicitly enabled and valid", () => {
  assert.equal(configuredBaiTransfer({}), null);
  assert.equal(configuredBaiTransfer({ ...cfg, BAI_TRANSFER_ENABLED: "false" }), null);
  assert.equal(configuredBaiTransfer({ ...cfg, BAI_TRANSFER_IBAN: "" }), null);
  assert.equal(configuredBaiTransfer({ ...cfg, BAI_TRANSFER_IBAN: iban.slice(0, -1) + "1" }), null);
  assert.equal(configuredBaiTransfer({ ...cfg, BAI_TRANSFER_NBA: "123" }), null);
  assert.equal(configuredBaiTransfer({ ...cfg, BAI_TRANSFER_HOLDER: "" }), null);
});
test("manual transfer returns only configured beneficiary and public transfer fields", () => {
  const valid = configuredBaiTransfer({ ...cfg, SMTP_PASSWORD: "synthetic-not-for-response" });
  assert.equal(valid.holder, cfg.BAI_TRANSFER_HOLDER);
  assert.equal(valid.iban.replaceAll(" ", ""), iban);
  assert.equal(valid.currency, "Kz");
  assert.equal(valid.account, null);
  assert.equal(Object.keys(valid).length, 7);
  assert.equal(JSON.stringify(valid).includes("synthetic-not-for-response"), false);
});
