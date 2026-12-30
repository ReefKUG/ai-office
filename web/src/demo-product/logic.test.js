import test from "node:test";
import assert from "node:assert/strict";
import { balancesOf, checkExpense, checkName, isInvolved, parseAmount, settle } from "./logic.js";

const all = ["A", "B", "C"];

test("an amount must be above 0, with at most 2 decimals", () => {
  assert.equal(parseAmount("42.50"), 4250);
  assert.equal(parseAmount("0"), null);
  assert.equal(parseAmount("abc"), null);
  assert.equal(parseAmount("1.234"), null);
});

test("100 split by 3 loses no cents", () => {
  const balances = balancesOf(all, [{ cents: 10000, paidBy: "A", sharedBy: all }]);
  assert.equal(balances.A + balances.B + balances.C, 0);
  assert.equal(balances.A, 6666);
});

test("payments bring everyone to zero", () => {
  const balances = balancesOf(all, [
    { cents: 9000, paidBy: "A", sharedBy: all },
    { cents: 3000, paidBy: "B", sharedBy: ["B", "C"] },
  ]);
  const after = { ...balances };
  for (const { from, to, cents } of settle(balances)) {
    after[from] += cents;
    after[to] -= cents;
  }
  assert.deepEqual(after, { A: 0, B: 0, C: 0 });
});

test("the same person can't join twice", () => {
  assert.match(checkName("tom", ["Tom"]), /already/);
  assert.equal(checkName("Noa", ["Tom"]), "");
});

test("an expense needs someone to share it", () => {
  assert.notEqual(checkExpense({ what: "x", cents: 100, paidBy: "A", sharedBy: [] }), "");
});

test("a person in an expense can't be removed", () => {
  assert.equal(isInvolved("B", [{ paidBy: "A", sharedBy: ["B"] }]), true);
});
