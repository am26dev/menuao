import test from "node:test";
import assert from "node:assert/strict";
import {
  isCatalogEntry,
  canReadPaymentProof,
  currentProofRequest,
} from "../security.mjs";

test("catalog accepts only registered string identifiers", () => {
  const plans = { essencial: { price: 7995 } };
  assert.equal(isCatalogEntry(plans, "essencial"), true);
  assert.equal(isCatalogEntry(plans, "descontinuado"), false);
  assert.equal(isCatalogEntry(plans, ["essencial"]), false);
});

test("receipt access follows ownership or staff MFA and permission", () => {
  const user = { id: 8, role: "owner", mfa_enabled: 0, permissions: [] };
  assert.equal(canReadPaymentProof(user, 8), true);
  assert.equal(canReadPaymentProof(user, 9), false);
  const admin = { ...user, role: "admin" };
  assert.equal(canReadPaymentProof(admin, 9), false);
  assert.equal(canReadPaymentProof({ ...admin, mfa_enabled: 1 }, 9), true);
  const manager = { ...user, role: "manager", mfa_enabled: 1 };
  assert.equal(canReadPaymentProof(manager, 9), false);
  assert.equal(canReadPaymentProof({
    ...manager, permissions: ["subscriptions.manage"],
  }, 9), true);
});

test("proof remains bound to the current request and applies the daily cap", () => {
  assert.equal(currentProofRequest("req-1", "req-1", 9), "ready");
  assert.equal(currentProofRequest("req-1", "req-1", 10), "daily-limit");
  assert.equal(currentProofRequest("req-1", "req-2", 0), "stale");
  assert.equal(currentProofRequest("req-1", null, 0), "stale");
});
