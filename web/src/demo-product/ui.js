import { balancesOf, checkExpense, checkName, formatMoney, isInvolved, parseAmount, settle } from "./logic.js";

const $ = (id) => document.getElementById(id);
const KEY = "trip-split";

const sample = {
  people: ["Maya", "Tom", "Noa"],
  expenses: [
    { id: 1, what: "Cabin, two nights", cents: 42000, paidBy: "Maya", sharedBy: ["Maya", "Tom", "Noa"] },
    { id: 2, what: "Groceries", cents: 8640, paidBy: "Tom", sharedBy: ["Maya", "Tom", "Noa"] },
  ],
};

const load = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY)) ?? sample;
  } catch {
    return sample;
  }
};

let state = load();
let editing = null;

const save = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // storage is blocked: the app still works until it is closed
  }
  draw();
};

const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const drawPeople = () => {
  $("people").replaceChildren(
    ...state.people.map((person) => {
      const busy = isInvolved(person, state.expenses);
      return make("li", {}, person, make("button", {
        type: "button",
        textContent: "Remove",
        ariaLabel: `Remove ${person}`,
        disabled: busy,
        title: busy ? `${person} is part of an expense` : "",
        onclick: () => {
          state.people = state.people.filter((p) => p !== person);
          save();
        },
      }));
    }),
  );
};

const drawForm = () => {
  const current = state.expenses.find((e) => e.id === editing);
  const paidBy = $("paid-by").value;
  $("paid-by").replaceChildren(...state.people.map((p) => make("option", { value: p, textContent: p })));
  $("paid-by").value = current?.paidBy ?? (state.people.includes(paidBy) ? paidBy : state.people[0] ?? "");
  $("shared-by").replaceChildren(
    ...state.people.map((p) =>
      make("label", {}, make("input", {
        type: "checkbox", value: p, checked: current ? current.sharedBy.includes(p) : true,
      }), p),
    ),
  );
  $("submit").textContent = current ? "Save changes" : "Add expense";
  $("cancel").hidden = !current;
};

const drawExpenses = () => {
  $("empty").hidden = state.expenses.length > 0;
  $("expenses").replaceChildren(
    ...state.expenses.map((e) =>
      make("li", {},
        make("div", {}, make("b", { textContent: e.what }),
          make("small", { textContent: `${e.paidBy} paid, shared by ${e.sharedBy.join(", ")}` })),
        make("span", { className: "money", textContent: formatMoney(e.cents) }),
        make("button", {
          type: "button", textContent: "Edit", ariaLabel: `Edit ${e.what}`,
          onclick: () => {
            editing = e.id;
            $("what").value = e.what;
            $("amount").value = (e.cents / 100).toFixed(2);
            drawForm();
            $("what").focus();
          },
        }),
        make("button", {
          type: "button", textContent: "Delete", ariaLabel: `Delete ${e.what}`,
          onclick: () => {
            state.expenses = state.expenses.filter((x) => x.id !== e.id);
            if (editing === e.id) resetForm();
            save();
          },
        }),
      ),
    ),
  );
};

const drawResult = () => {
  const payments = settle(balancesOf(state.people, state.expenses));
  const total = state.expenses.reduce((sum, e) => sum + e.cents, 0);
  $("total").textContent = formatMoney(total);
  $("payments").replaceChildren(
    ...payments.map((p) =>
      make("li", {}, make("span", {}, make("b", { textContent: p.from }), " pays ", make("b", { textContent: p.to })),
        make("span", { className: "money", textContent: formatMoney(p.cents) })),
    ),
  );
  $("even").hidden = payments.length > 0;
};

const draw = () => {
  drawPeople();
  drawForm();
  drawExpenses();
  drawResult();
};

const resetForm = () => {
  editing = null;
  $("expense-form").reset();
  $("expense-error").textContent = "";
};

$("person-form").onsubmit = (event) => {
  event.preventDefault();
  const problem = checkName($("name").value, state.people);
  $("person-error").textContent = problem;
  if (problem) return;
  state.people = [...state.people, $("name").value.trim()];
  $("name").value = "";
  save();
};

$("expense-form").onsubmit = (event) => {
  event.preventDefault();
  const expense = {
    what: $("what").value,
    cents: parseAmount($("amount").value),
    paidBy: $("paid-by").value,
    sharedBy: [...$("shared-by").querySelectorAll("input:checked")].map((i) => i.value),
  };
  const problem = checkExpense(expense);
  $("expense-error").textContent = problem;
  if (problem) return;
  const id = editing ?? Math.max(0, ...state.expenses.map((e) => e.id)) + 1;
  const saved = { ...expense, what: expense.what.trim(), id };
  state.expenses = editing
    ? state.expenses.map((e) => (e.id === editing ? saved : e))
    : [...state.expenses, saved];
  resetForm();
  save();
};

$("cancel").onclick = () => {
  resetForm();
  draw();
};

draw();
