import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { When, Then } from "@cucumber/cucumber";
import { parse } from "yaml";
import { renderWithLocalTemplates } from "../../support/home-assistant-template.mjs";

const net = "sensor.envoy_122333060519_consommation_nette_de_puissance_actuelle";
const stock = "sensor.mylight_systems_energie_stockee_en_batterie";
const battery = "sensor.puissance_batterie_virtuelle";

const sensors = parse(readFileSync(new URL("../../../config/packages/mylight_profitability.yaml", import.meta.url), "utf8"))
  .template.flatMap((entry) => entry.sensor ?? []);
const sensor = (uniqueId) => sensors.find(({ unique_id }) => unique_id === uniqueId);

function withStates(template, values) {
  return Object.entries(values).reduce(
    (text, [entity, value]) => text.replaceAll(`states('${entity}')`, `'${value}'`),
    template,
  );
}

async function evaluate(definition, values) {
  const available = await renderWithLocalTemplates(withStates(definition.availability, values));
  return available ? Number(await renderWithLocalTemplates(withStates(definition.state, values))) : "unavailable";
}

When("l’Envoy mesure {string} kW échangés avec le réseau et que MyLight donne un stock de {string}", async function (grid, kwh) {
  this.battery = await evaluate(sensor("mylight_virtual_battery_power"), { [net]: grid, [stock]: kwh });
  this.billed = await evaluate(sensor("mylight_billed_grid_power"), { [net]: grid, [battery]: this.battery });
});

Then("la batterie virtuelle affiche {string} kW et le réseau facturé {string} kW", function (battery, billed) {
  assert.deepEqual({ battery: this.battery, billed: this.billed }, { battery: Number(battery), billed: Number(billed) });
});
