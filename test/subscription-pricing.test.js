import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { plans, catalogQuote, migrateSubscriptionPricing, quotaFor, newSubscriptionQuotesAllowed } from "../subscription-pricing.mjs";

test("public prepaid price matrix and establishment limits are exact", () => {
  for (const [plan, spaces, expected] of [
    ["essencial", 1, [26700, 50730, 96120]],
    ["profissional", 3, [63900, 121410, 230040]],
    ["multiespacos", 8, [128700, 244530, 463320]],
  ]) {
    for (const [position, cycle] of ["trimestral", "semestral", "anual"].entries())
      assert.deepEqual(catalogQuote(plan, cycle), { total: expected[position], spaces });
  }
});

test("pricing migration is repeatable and retains paid terms and outstanding legacy quotes", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE subscriptions (
        user INTEGER PRIMARY KEY, plan TEXT, billing_cycle TEXT, ends_at INTEGER,
        request_id TEXT, requested_plan TEXT, requested_cycle TEXT
      );
      INSERT INTO subscriptions VALUES (1,'profissional','anual',2000,'pending-fixture','multiespacos','semestral');
    `);
    const column = (table, name, type) => {
      if (!db.prepare("PRAGMA table_info(" + table + ")").all().some((c) => c.name === name))
        db.exec("ALTER TABLE " + table + " ADD COLUMN " + name + " " + type);
    };
    migrateSubscriptionPricing(db, column);
    const read = () => db.prepare("SELECT * FROM subscriptions WHERE user=1").get();
    const old = read();
    assert.equal(old.request_id, "pending-fixture");
    assert.equal(old.requested_total, 143970);
    assert.equal(old.requested_space_limit, 10);
    assert.equal(old.contract_total, 179940);
    assert.equal(old.ends_at, 2000);
    assert.equal(quotaFor(old, 1999), 5);
    assert.equal(quotaFor(old, 2000), 3);
    db.prepare("UPDATE subscriptions SET requested_total=?,requested_space_limit=? WHERE user=1").run(244530, 8);
    migrateSubscriptionPricing(db, column);
    assert.equal(read().requested_total, 244530);
    assert.equal(read().requested_space_limit, 8);
    assert.equal(read().contract_total, 179940);
  } finally { db.close(); }
});

test("a confirmed new term can retain higher paid quota until the exact prior expiry", () => {
  const row = { plan: "profissional", space_limit: 3, ends_at: 3000, previous_space_limit: 5, previous_space_limit_until: 2000 };
  assert.equal(quotaFor(row, 1999), 5);
  assert.equal(quotaFor(row, 2000), 3);
});

test("older clients read a numeric catalogue-only quarterly monthly equivalent", () => {
  assert.deepEqual(Object.values(plans).map((plan) => plan.price), [8900, 21300, 42900]);
  assert.equal(catalogQuote("essencial", "semestral").total, 50730);
  assert.equal(catalogQuote("essencial", "trimestral", true).total, 23985);
});

test("explicit operational switch pauses new quotes; default remains enabled", () => {
  assert.equal(newSubscriptionQuotesAllowed({}), true);
  assert.equal(newSubscriptionQuotesAllowed({ MENU_DISABLE_NEW_QUOTES: "false" }), true);
  assert.equal(newSubscriptionQuotesAllowed({ MENU_DISABLE_NEW_QUOTES: "true" }), false);
});
