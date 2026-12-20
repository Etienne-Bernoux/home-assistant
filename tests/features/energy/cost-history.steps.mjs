import assert from "node:assert/strict";
import { Given, When, Then } from "@cucumber/cucumber";
import { alignOnRow, hourlyIncrements, rebuildCostHistory } from "../../../scripts/cost-history.mjs";

const at = (hour) => Date.UTC(2026, 11, 1, hour);

Given("des coûts en direct à {int} h de {float} EUR chez EDF sans batterie, {float} EUR de facture MyLight et {float} EUR chez EDF sans installation, tous comptés à partir de 0", function (hour, edf, bill, withoutInstallation) {
  this.anchor = { start: at(hour), values: { edf, bill, withoutInstallation }, sums: { edf: 0, bill: 0, withoutInstallation: 0 } };
  this.hourly = new Map();
  this.rows = [];
});

Given("un gain de {float} EUR et une économie de {float} EUR à {int} h", function (gain, savings, hour) {
  this.rows.push({ start: at(hour), gain, savings });
});

Given("un historique journalier qui finit à {int} h sur un gain de {float} EUR et une économie de {float} EUR", function (hour, gain, savings) {
  this.rows.push({ start: at(hour), gain, savings });
});

Given("à {int} h un coût de {float} EUR chez EDF sans batterie, {float} EUR de facture et {float} EUR chez EDF sans installation", function (hour, edf, bill, withoutInstallation) {
  this.hourly.set(at(hour), { edf, bill, withoutInstallation });
});

Given("un coût EDF de {float} EUR à chaque heure de {int} h à {int} h", function (edf, from, to) {
  for (let hour = from; hour <= to; hour++) this.hourly.set(at(hour), { edf });
});

When("l’historique des coûts est reconstruit", function () {
  this.series = rebuildCostHistory(this.anchor, this.hourly, this.rows);
});

Then("à {int} h EDF sans batterie vaut {float} EUR, la facture {float} EUR et EDF sans installation {float} EUR", function (hour, edf, bill, withoutInstallation) {
  const state = (name) => this.series[name].find((row) => row.start === at(hour))?.state;
  assert.deepEqual({ edf: state("edf"), bill: state("bill"), withoutInstallation: state("withoutInstallation") }, { edf, bill, withoutInstallation });
});

Then("la somme d’EDF sans batterie vaut {float} EUR à {int} h, pour enchaîner avec les heures en direct", function (sum, hour) {
  assert.equal(this.series.edf.find((row) => row.start === at(hour)).sum, sum);
});

Given("un index de {float} kWh à {int} h, {float} kWh à {int} h et {float} kWh à {int} h", function (a, ha, b, hb, c, hc) {
  this.index = [{ start: at(ha), sum: a }, { start: at(hb), sum: b }, { start: at(hc), sum: c }];
});

When("le coût horaire est calculé à {float} EUR\\/kWh", function (rate) {
  this.perHour = hourlyIncrements(this.index, () => rate);
});

Then("il vaut {float} EUR à {int} h et {float} EUR à {int} h", function (a, ha, b, hb) {
  assert.equal(this.perHour.size, 2);
  assert.ok(Math.abs(this.perHour.get(at(ha)) - a) < 1e-9);
  assert.ok(Math.abs(this.perHour.get(at(hb)) - b) < 1e-9);
});

Given("un gain reconstruit de {float} EUR à {int} h, {float} EUR à {int} h et {float} EUR à {int} h", function (a, ha, b, hb, c, hc) {
  this.points = [{ start: at(ha), value: a }, { start: at(hb), value: b }, { start: at(hc), value: c }];
});

Given("à {int} h une ligne enregistrée de {float} EUR avec une somme de {float} EUR", function (hour, state, sum) {
  this.row = { start: at(hour), state, sum };
});

When("le gain reconstruit est recalé sur cette ligne", function () {
  this.aligned = alignOnRow(this.points, this.row);
});

Then("à {int} h le gain vaut {float} EUR avec une somme de {float} EUR", function (hour, state, sum) {
  assert.deepEqual(this.aligned.find((row) => row.start === at(hour)), { start: at(hour), state, sum });
});

Then("la ligne de {int} h n’est pas réécrite", function (hour) {
  assert.equal(this.aligned.some((row) => row.start === at(hour)), false);
});
