import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { When, Then } from "@cucumber/cucumber";
import { parse } from "yaml";
import { renderWithLocalTemplates } from "../../support/home-assistant-template.mjs";

const configDirectory = new URL("../../../config/", import.meta.url);
const entities = {
  bought: "sensor.mylight_systems_consommation_reseau_sans_batterie_virtuelle",
  returned: "sensor.mylight_systems_decharge_batterie",
  green: "sensor.mylight_systems_energie_verte_solaire_direct",
  reinjected: "sensor.mylight_systems_energie_reinjectee_au_reseau",
};
const first = [1, 0.5, 0.5, 0.2];
const later = [3, 0.9, 2, 0.7];
const reset = [1, 0.4, 0.5, 0.2];
const scenarios = {
  "consommation en heures pleines": { previous: first, current: later, price: 0.2 },
  "consommation en heures creuses": { previous: first, current: later, price: 0.15, offPeak: true },
  "révision légère à la baisse": { previous: first, current: [0.9, 0.45, 0.45, 0.18], price: 0.2 },
  "remise à zéro du compteur": { previous: later, current: reset, price: 0.2 },
  "nouveau jour sans nouvelle énergie": { previous: later, current: later, price: 0.2, now: "2026-11-22T00:15:00+01:00" },
  "compteurs indisponibles": { previous: first, current: Array(4).fill("unavailable"), price: 0.2 },
};
const costs = ["ml_energy_eur", "edf_panels_eur", "no_panels_eur"];

When("le compteur de rentabilité traite {string}", async function (situation) {
  const { previous, current, price, offPeak = false, now = "2026-11-21T14:00:00+01:00" } = scenarios[situation];
  const config = parse(readFileSync(new URL("packages/mylight_profitability.yaml", configDirectory), "utf8"));
  const engine = config.template.flatMap((entry) => entry.sensor ?? [])
    .find(({ unique_id }) => unique_id === "mylight_profitability_engine");
  const mockStates = Object.fromEntries(Object.values(entities).map((id, index) => [id, current[index]]));
  mockStates["sensor.prix_electricite"] = price;
  const attributes = Object.fromEntries(Object.keys(entities).map((name, index) => [`last_${name}`, previous[index]]));
  Object.assign(attributes, Object.fromEntries(costs.map((name) => [name, 0])));
  const context = `
{% set test_now = as_datetime('${now}') %}
{% set this = {'attributes': ${JSON.stringify(attributes)}} %}
{% set test_states = ${JSON.stringify(mockStates)} %}
{% macro mock_state(entity, returns) %}{%- do returns(test_states[entity]) -%}{% endmacro %}
{% macro mock_off_peak(entity, state, returns) %}{%- do returns(${offPeak ? "true" : "false"}) -%}{% endmacro %}
{% set states = mock_state | as_function %}
{% set is_state = mock_off_peak | as_function %}
`;
  this.costs = await Promise.all(costs.map((name) => {
    const template = engine.attributes[name]
      .replaceAll("now()", "test_now");
    return renderWithLocalTemplates(context + template);
  }));
});

Then("les coûts MyLight, EDF avec panneaux et sans panneaux valent {float}, {float} et {float} euros",
  function (mylight, edf, withoutPanels) {
    assert.deepEqual(this.costs, [mylight, edf, withoutPanels]);
  });
