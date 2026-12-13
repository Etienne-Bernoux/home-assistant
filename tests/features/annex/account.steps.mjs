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
  assert.deepEqual(this.account.after.history.map(row => [row.date, row.total, row.paid]), [
    ["2026-11-03", 900, 0], ["2026-11-04", 902.5, 0],
    ["2026-11-05", 705, 200], ["2026-11-06", 709, 0],
  ]);
  assert.equal(this.account.after.history.at(-1).source, "Relevé");
  assert.equal(this.account.after.history.at(-1).electricity, this.account.after.electricity);
});
