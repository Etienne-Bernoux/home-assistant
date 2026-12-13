import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { When, Then } from "@cucumber/cucumber";

When("le suivi du compte rapproche les virements et le relevé du sous-compteur", function () {
  const fixture = fileURLToPath(new URL("../../support/annex_account_fixture.py", import.meta.url));
  this.account = JSON.parse(execFileSync("python3", ["-B", fixture], { encoding: "utf8" }));
});

Then("le virement déjà repris, les débits, les opérations en attente et les autres payeurs sont exclus du calcul", function () {
  assert.deepEqual(this.account.before.payments.map(row => row.amount), [200, 600]);
  assert.equal(this.account.before.total, 710);
});

Then("le surplus du nouveau virement diminue le prêt", function () {
  assert.equal(this.account.before.loan, 705);
  assert.equal(this.account.before.electricity, 5);
});

Then("la correction du sous-compteur ajuste une seule fois la dette d’électricité", function () {
  assert.equal(this.account.after.total, 709);
  assert.equal(this.account.after.loan, 705);
  assert.equal(this.account.after.electricity, 4);
  assert.equal(this.account.after.estimate, 0);
  assert.deepEqual(this.account.after, this.account.repeated);
});

Then("le tableau et la courbe retracent les soldes successifs sans compter deux fois le virement", function () {
  assert.deepEqual(this.account.after.history, [
    { month: "2026-11", date: "2026-11-06", total: 709, electricity: 4, loan: 705, paid: 800 },
  ]);
  assert.deepEqual(this.account.year.history.map(row => [row.month, row.total, row.paid]), [
    ["2026-11", 705, 800], ["2027-10", 710, 0],
  ]);
  assert.deepEqual(this.account.nextMonth.history.map(row => row.month), ["2027-11"]);
});

Then("les soldes archivés rejoignent le solde d’ouverture sans inventer de ventilation", function () {
  assert.deepEqual(this.account.archive.map(row => [row.month, row.total, row.paid, row.electricity]), [
    ["2026-09", 1472, 20, null], ["2026-10", 1494, 40, null],
  ]);
  assert.deepEqual(this.account.expired, []);
});
