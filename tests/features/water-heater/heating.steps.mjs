import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { When, Then } from "@cucumber/cucumber";
import { parse } from "yaml";
import { render } from "../../support/home-assistant-template.mjs";

const config = new URL("../../../config/packages/water_heater.yaml", import.meta.url);

function sensor(uniqueId) {
  const { template } = parse(readFileSync(config, "utf8"));
  return template.flatMap(({ binary_sensor = [] }) => binary_sensor).find(({ unique_id }) => unique_id === uniqueId);
}

function renderText(template) {
  return render(`{% set result %}${template}{% endset %}{{ result | trim | to_json }}`);
}

function heatingTime(label) {
  const hours = label.match(/^il y a (\d+) h$/);
  return hours ? new Date(Date.now() - Number(hours[1]) * 3_600_000).toISOString() : null;
}

When("l'énergie du chauffe-eau passe de {string} à {string} kWh", async function (before, after) {
  const fromState = before === "aucun" ? "none" : `{'state': ${JSON.stringify(before)}}`;
  const trigger = `{% set trigger = {'from_state': ${fromState}, 'to_state': {'state': ${JSON.stringify(after)}}} %}`;
  this.heating = await renderText(`${trigger}${sensor("water_heater_heating").state}`);
});

Then("le chauffe-eau est {string}", function (expected) {
  assert.equal(this.heating, expected === "en chauffe" ? "True" : "False");
});

When("le contrôle {string} s'exécute avec une dernière chauffe {string}", async function (triggerId, label) {
  const { state, attributes } = sensor("water_heater_missed_heating");
  this.previous = heatingTime(label);
  const context = `{% set trigger = {'id': ${JSON.stringify(triggerId)}} %}`
    + `{% set this = {'attributes': ${this.previous ? `{'last_heating': ${JSON.stringify(this.previous)}}` : "{}"}} %}`;
  this.missed = await renderText(`${context}${state}`);
  this.lastHeating = await renderText(`${context}${attributes.last_heating}`);
});

Then("l'alerte « pas chauffé » est {string}", function (expected) {
  assert.equal(this.missed, expected === "levée" ? "True" : "False");
});

Then("la dernière chauffe retenue est {string}", function (expected) {
  if (expected === "inchangée") {
    assert.equal(this.lastHeating, this.previous);
    return;
  }
  const age = Date.now() - new Date(this.lastHeating).getTime();
  assert.ok(age >= 0 && age < 60_000, `last_heating ${this.lastHeating} is not now`);
});
