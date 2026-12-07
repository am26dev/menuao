const priceCatalog = {
  "essencial": {
    "name": "Essencial",
    "spaces": 1,
    "totals": {
      "trimestral": 26700,
      "semestral": 50730,
      "anual": 96120
    }
  },
  "profissional": {
    "name": "Profissional",
    "spaces": 3,
    "totals": {
      "trimestral": 63900,
      "semestral": 121410,
      "anual": 230040
    }
  },
  "multiespacos": {
    "name": "Multiespaços",
    "spaces": 8,
    "totals": {
      "trimestral": 128700,
      "semestral": 244530,
      "anual": 463320
    }
  }
};
// Compatibility for older clients: quarterly catalogue equivalent per month.
// This is not a past quote, an amount payable, or a monthly billing option.
export const plans = Object.fromEntries(
  Object.entries(priceCatalog).map(([id, plan]) => [
    id,
    { ...plan, price: plan.totals.trimestral / 3 },
  ]),
);
export const billingCycles = {
  "trimestral": {
    "name": "Trimestral",
    "months": 3
  },
  "semestral": {
    "name": "Semestral",
    "months": 6
  },
  "anual": {
    "name": "Anual",
    "months": 12
  }
};
const legacy = { essencial: [7995, 2], profissional: [14995, 5], multiespacos: [23995, 10] };

export function catalogQuote(plan, cycle, old = false) {
  if (typeof plan !== "string" || typeof cycle !== "string" ||
      !Object.hasOwn(plans, plan) || !Object.hasOwn(billingCycles, cycle)) return null;
  return old
    ? { total: legacy[plan][0] * billingCycles[cycle].months, spaces: legacy[plan][1] }
    : { total: plans[plan].totals[cycle], spaces: plans[plan].spaces };
}

// The operation must be synchronous and must not send HTTP responses.
export function immediatePricingTransaction(db, operation) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function newSubscriptionQuotesAllowed(env) {
  return env.MENU_DISABLE_NEW_QUOTES !== "true";
}

export function quotaFor(subscription, now = Date.now()) {
  const minimum = catalogQuote(subscription.plan, "trimestral")?.spaces ?? 1;
  const term = subscription.ends_at;
  const base = !term || term > now ? (subscription.space_limit ?? minimum) : minimum;
  return subscription.previous_space_limit_until > now
    ? Math.max(base, subscription.previous_space_limit ?? 0)
    : base;
}

export function migrateSubscriptionPricing(db, column) {
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const field of ["space_limit", "contract_total", "requested_space_limit", "requested_total", "previous_space_limit", "previous_space_limit_until"])
      column("subscriptions", field, "INTEGER");
    const putTerm = db.prepare("UPDATE subscriptions SET space_limit=?,contract_total=? WHERE user=? AND space_limit IS NULL");
    const putRequest = db.prepare("UPDATE subscriptions SET requested_space_limit=?,requested_total=? WHERE user=? AND requested_total IS NULL");
    for (const row of db.prepare("SELECT * FROM subscriptions WHERE space_limit IS NULL OR (request_id IS NOT NULL AND requested_total IS NULL)").all()) {
      if (row.space_limit === null) {
        const old = catalogQuote(row.plan, row.billing_cycle || "trimestral", true);
        if (old) putTerm.run(old.spaces, row.ends_at ? old.total : null, row.user);
      }
      if (row.request_id && row.requested_total === null) {
        const old = catalogQuote(row.requested_plan, row.requested_cycle, true);
        if (old) putRequest.run(old.spaces, old.total, row.user);
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
