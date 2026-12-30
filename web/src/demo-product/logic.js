// All amounts are whole cents, so nothing is lost to rounding.

export const parseAmount = (text) => {
  const clean = String(text).trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const cents = Math.round(Number(clean) * 100);
  return cents > 0 ? cents : null;
};

export const formatMoney = (cents) =>
  (Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const checkName = (name, people) => {
  const clean = name.trim();
  if (!clean) return "Type a name first.";
  if (people.some((p) => p.toLowerCase() === clean.toLowerCase())) return `${clean} is already on the trip.`;
  return "";
};

export const checkExpense = ({ what, cents, paidBy, sharedBy }) => {
  if (!what.trim()) return "Say what the money was for.";
  if (cents === null) return "The amount must be a number above 0, like 42.50.";
  if (!paidBy) return "Choose who paid.";
  if (!sharedBy.length) return "Choose at least one person to share it.";
  return "";
};

// Positive: gets money back. Negative: owes. Leftover cents go to the first people who share.
export const balancesOf = (people, expenses) => {
  const balances = Object.fromEntries(people.map((p) => [p, 0]));
  for (const { cents, paidBy, sharedBy } of expenses) {
    balances[paidBy] += cents;
    const share = Math.floor(cents / sharedBy.length);
    const extra = cents % sharedBy.length;
    sharedBy.forEach((p, i) => (balances[p] -= share + (i < extra ? 1 : 0)));
  }
  return balances;
};

// Largest debt pays the largest credit first, which keeps the number of payments low.
export const settle = (balances) => {
  const left = Object.entries(balances).map(([name, cents]) => ({ name, cents }));
  const payments = [];
  for (;;) {
    left.sort((a, b) => a.cents - b.cents);
    const from = left[0];
    const to = left.at(-1);
    if (!from || from.cents >= 0) return payments;
    const cents = Math.min(-from.cents, to.cents);
    payments.push({ from: from.name, to: to.name, cents });
    from.cents += cents;
    to.cents -= cents;
  }
};

export const isInvolved = (person, expenses) =>
  expenses.some((e) => e.paidBy === person || e.sharedBy.includes(person));
