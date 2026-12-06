function compact(value) {
  return typeof value === "string" ? value.replace(/\s+/g, "").toUpperCase() : "";
}

export function configuredBaiTransfer(env) {
  if (env.BAI_TRANSFER_ENABLED !== "true") return null;
  const holder = env.BAI_TRANSFER_HOLDER?.trim() || "";
  const iban = compact(env.BAI_TRANSFER_IBAN);
  const account = compact(env.BAI_TRANSFER_ACCOUNT);
  const nba = compact(env.BAI_TRANSFER_NBA);
  const swift = compact(env.BAI_TRANSFER_SWIFT);

  // Reject incomplete/invalid settings; never fall back to another beneficiary.
  if (!holder || holder.length > 200 || /[\u0000-\u001f\u007f]/.test(holder))
    return null;
  if (!/^AO\d{2}0040\d{17}$/.test(iban)) return null;
  const shifted = iban.slice(4) + "1024" + iban.slice(2, 4);
  if (BigInt(shifted) % 97n !== 1n) return null;
  if (account && !/^\d{8,21}$/.test(account)) return null;
  if (nba && nba !== iban.slice(4)) return null;
  if (swift && !/^BAIPAOLU(?:[A-Z0-9]{3})?$/.test(swift)) return null;

  return {
    holder,
    bank: "BAI",
    iban: iban.match(/.{1,4}/g).join(" "),
    account: account || null,
    nba: nba ? nba.match(/.{1,4}/g).join(" ") : null,
    swift: swift || null,
    currency: "Kz",
  };
}
