# Home Assistant

Configuration de la maison de Nyons, sur un Raspberry Pi 4 sous Home Assistant OS avec un disque USB. Elle couvre notamment le solaire Enphase, la batterie virtuelle MyLight150 et le suivi électrique de l’annexe.

| Chemin | Contenu |
|---|---|
| [config/configuration.yaml](config/configuration.yaml) | Chargement des packages et des tableaux de bord |
| [config/packages/](config/packages/) | Capteurs, helpers, automatisations et scripts. Voir le [catalogue généré](docs/automations.md). |
| [config/custom_templates/](config/custom_templates/) | Macros Jinja et exemple de catalogue tarifaire MyLight |
| [config/dashboards/](config/dashboards/) | Maison, Maison famille, Musique, Annexe et Rentabilité |
| [config/www/](config/www/) | Plans et carte de températures |
| [scripts/](scripts/) | Déploiement, import du stock MyLight et rattrapage des statistiques |
| [tests/](tests/) | Scénarios Cucumber, utilitaires et générateur du catalogue |

## Installer

1. Déclarer l’hôte SSH `ha` vers le module Terminal & SSH du Pi.
2. Installer MyLight150 (`Racailloux/mylight150_ha`) et ApexCharts Card (`RomRider/apexcharts-card`) depuis le Marketplace de Home Assistant. Redémarrer après l’installation de l’intégration.
3. Prendre [mylight.example.jinja](config/custom_templates/mylight.example.jinja) comme modèle et placer le catalogue réel dans `/config/custom_templates/mylight.jinja` sur le Pi.
4. Configurer Workday dans l’interface pour la France, du lundi au vendredi hors jours fériés, avec l’entité `binary_sensor.workday_sensor_fr` utilisée par le [chauffage du bureau](config/packages/temperature.yaml).
5. Après l’installation du package météo, régler les seuils dans l’onglet Températures. Les valeurs initiales utilisées à Nyons sont 28 °C pour la chaleur, 1 °C pour le gel et 0,5 mm pour la pluie.

## Déployer

Depuis un arbre Git propre, lancer `./scripts/deploy.sh`. Le script actualise `origin/main`, vérifie que `HEAD` figure dans son historique et copie sur le Pi les fichiers du commit. `./scripts/deploy.sh --branch` autorise explicitement un déploiement de test. Hors LAN, passer les options SSH indiquées dans `LOCAL.md` via `HA_SSH_OPTS`.

Avant la copie, le script compare `configuration.yaml`, `packages/`, `custom_templates/`, `dashboards/` et `www/` au commit indiqué dans `/config/.deployed-commit` et refuse les écarts. Au premier déploiement, le périmètre géré doit correspondre à `origin/main` ou être vide. `custom_templates/mylight.jinja` et `www/community/` restent gérés sur le Pi.

La version précédente est conservée dans `/config/.deploy-previous`. Le script la restaure si `ha core check` échoue et enregistre le nouveau SHA après validation. Recharger selon le changement via `automation.reload`, `template.reload` et `homeassistant.reload_custom_templates`. Une modification de `configuration.yaml` ou l’ajout d’un package demande un redémarrage.

## Tester

```bash
npm ci --prefix tests
npm test --prefix tests -- --tags "not @jinja and not @nyons"
```

Avec Docker, Node.js, npm, jq, curl et OpenSSL, lancer `bash tests/support/run-with-home-assistant.sh`. Comme [GitHub Actions](.github/workflows/tests.yml), ce script lance un Home Assistant isolé pour exécuter les scénarios hors ligne et les scénarios `@jinja` à partir du dépôt.

Après une mise à jour du Core sur le Pi, reporter dans `tests/support/home-assistant-version` la version renvoyée par `GET /api/config`. Le conteneur de CI lit ce fichier, et un scénario `@nyons` signale la version à y inscrire si elle diffère de celle du Pi.

Les scénarios `@nyons` vérifient aussi le calendrier et les données Énergie du Pi. Pour exécuter toute la suite depuis un poste qui peut le joindre, utiliser son URL et le jeton du trousseau macOS.

```bash
HA_URL=http://192.168.1.250 HA_TOKEN="$(security find-generic-password -s ha-nyons -w)" npm test --prefix tests
```

Décrire dans [tests/features/](tests/features/) des résultats observables et réutiliser les templates du dépôt dans les étapes. Après un changement d’alias, d’identifiant ou de package, régénérer le [catalogue](docs/automations.md) avec `node tests/generate-automation-catalog.mjs`.

## Historique du compte annexe

Dans les ressources Lovelace, enregistrer `/local/annex-account-history.js?v=1` comme module JavaScript. Dans **Annexe > Compte Alexandre**, faire glisser la courbe, déplacer le curseur ou utiliser les flèches pour parcourir les soldes mensuels par fenêtres de douze mois. Le tableau suit la sélection.

## Suivre les captures

Dans les ressources Lovelace, ajouter `/local/energy-capture-report.js?v=1` comme module JavaScript. L’onglet **Rentabilité > Bilan énergie** présente les sept journées terminées en heure de Paris. La consommation totale additionne les achats, la décharge virtuelle et le solaire consommé directement sur les heures où les trois sont disponibles. Chaque total porte le nombre d’heures avec une variation numérique. Une couverture incomplète donne un total partiel. Un compteur figé peut fournir 24 variations nulles.

La rubrique Décrochages utilise l’historique disponible de l’écart entre les index et le seuil de l’automatisation Enphase. La durée est limitée à la fenêtre observée. L’écart maximal mesure la distance entre les index en kWh.

Après un rattrapage vérifié, ajouter sa plage dans `reconstructed` de la carte, pour chaque source effectivement reprise (`solar`, `grid`, `charge`, `discharge`, `annex`, `heater`). Renseigner `from` inclus, `until` exclu avec fuseau et `label` avec l’origine des données. Le Recorder conserve les valeurs corrigées sans leur provenance.

Dans **Annexe > Contrôle du sous-compteur**, saisir l’index physique au moment du relevé et lancer le script. Il conserve le dernier couple d’index et calcule l’écart Shelly moins sous-compteur sur la consommation depuis le 22 novembre 2026 à 19 h 20. Un écart positif signifie que le Shelly a mesuré davantage.

## Rattraper une panne

Les achats au réseau et la réinjection viennent de la courbe horaire du Linky, importée par l’app [HA Linky](https://github.com/bokub/ha-linky) avec un jeton [Conso API](https://conso.boris.sh). Enedis la publie le lendemain, et la garde à l’heure sur sept jours. MyLight150 ne publie que des totaux journaliers : pour ses autres flux, ou si le Linky n’a pas toutes les heures, le script répartit chaque jour sur les heures à corriger selon la courbe de l’Envoy, après déduction de ce que le Recorder a déjà compté ce jour-là hors de la fenêtre. Attendre le lendemain de la dernière heure à corriger, après la synchronisation de 9 h 27 du Linky. Lancer [rebuild-energy-gap.mjs](scripts/rebuild-energy-gap.mjs) à blanc, puis retirer `--dry-run` pour appliquer la correction. Relancer à blanc pour vérifier que le script ne propose plus de reprise.

```bash
HA_URL=http://192.168.1.250 HA_TOKEN="$(security find-generic-password -s ha-nyons -w)" \
  SHELLY_ANNEX_URL=http://adresse-du-shelly node scripts/rebuild-energy-gap.mjs \
  --from=2026-12-17T15:00:00Z --to=2026-12-18T07:00:00Z --dry-run
```

Les bornes sont la première et la dernière heure UTC erronées. L’historique MyLight150 commence le 17 décembre 2026 à 15 h UTC. Renseigner `SHELLY_ANNEX_URL` pour reprendre l’annexe à partir de la mémoire du Shelly EM. Les données MyLight utilisent les identifiants du trousseau macOS (`mylight`).

Si le script annonce une correction de Rentabilité, l’appliquer une seule fois aux trois compteurs de `sensor.rentabilite_mylight_compteurs`. Elle vaut le coût des heures reconstituées moins ce que le moteur a compté sur la fenêtre.

Dans [mylight_profitability.yaml](config/packages/mylight_profitability.yaml), appliquer les montants sous condition d’un attribut drapeau absent, poser le drapeau à `true`, déployer puis recharger les templates. Vérifier les montants, retirer le correctif temporaire et redéployer.

## Reconstruire l’historique des coûts

Les trois coûts cumulés en euros (facture MyLight, EDF sans batterie, EDF sans installation) n’ont de statistiques que depuis leur création. [rebuild-cost-history.mjs](scripts/rebuild-cost-history.mjs) les reconstitue en remontant depuis leur dernière heure enregistrée. Après le 20 octobre 2026, chaque heure vient des kWh MyLight du Recorder au tarif de l’heure, forfait et contribution compris. Avant, l’historique est journalier : le coût EDF suit les kWh à 75 % en heures pleines, la facture et EDF sans installation s’en déduisent par le gain et l’économie enregistrés. Le script réécrit aussi le gain et l’économie du 21 octobre au 17 novembre 2026 à 10 h UTC, faussés jour par jour par le compteur figé (7cd13d0), comme écarts entre les coûts reconstruits. Lancer à blanc, puis sans `--dry-run`, entre 5 et 55 de l’heure. Relancer réécrit les mêmes valeurs.

```bash
HA_URL=http://192.168.1.250 HA_TOKEN="$(security find-generic-password -s ha-nyons -w)" \
  node scripts/rebuild-cost-history.mjs --dry-run
```

## Règles

- **MyLight**. Laisser les logs de l’intégration hors du niveau `debug`, qui journalise les réponses d’authentification. Ses capteurs reprennent les `entity_id` `sensor.mylight_systems_*` de l’ancienne intégration pour garder l’historique : renommer de la même façon après une réinstallation. Lire le changelog avant chaque mise à jour du Marketplace, puis redémarrer.
- **Rentabilité**. Ajouter les changements de tarifs et de forfaits à `mylight.jinja` avec leur date d’effet. Chaque automne, actualiser `reference_year` et recalculer `reference_kwh` sur la même période à partir des statistiques de `sensor.annexe_energie`, puis recharger les templates.
- **Contrôle de l’annexe**. Le dernier relevé de facturation date du 22 novembre 2026 à 19 h 20, au tarif de 0,254 €/kWh.
  Depuis ce relevé, le coût et la majoration reposent sur le Shelly EM. Pour contrôler la mesure, comparer l’écart du
  sous-compteur depuis 20 676,5 kWh à celui de `sensor.annexe_energie` depuis 69,918 kWh.
- **Shelly**. Régler `initial_state: on` sur les relais et détacher le bouton des six Plug M. Sur le 1PM de la pompe, détacher l’entrée et garder le seuil de courant de 16 A.
- **Tableau Énergie**. Utiliser la pince de consommation de l’Envoy pour les achats et l’injection physiques, et MyLight pour la batterie virtuelle. La batterie virtuelle est un crédit comptable déjà compris dans les échanges physiques : la consommation du tableau la compte deux fois, en connaissance de cause. Le bilan facturé reste dans le tableau Rentabilité, sur les compteurs MyLight. En direct, le réseau affiche la puissance facturée et la batterie virtuelle affiche la puissance de charge ou de décharge MyLight. La puissance nette de l’Envoy indique l’échange physique avec le réseau, avec une valeur négative en export. Utiliser la pince CT de l’Envoy pour la production solaire. Les statistiques antérieures au décrochage du compteur le 20 novembre 2026 ont été reprises dans la série CT.

## Ce qui reste hors du dépôt

- Accès et secrets locaux dans `LOCAL.md`, `secrets.yaml` et `custom_templates/mylight.jinja`.
- Extensions du Marketplace dans `custom_components/` et `www/community/`.
- Intégrations et réglages de l’interface dans `.storage/`. Cela comprend Workday, le tableau Énergie, les sauvegardes, les pièces, les entités renommées et les réglages de l’Envoy et des Shelly. Configurer la prise du frigo comme scanner Bluetooth actif et la production Enphase en kWh. Les sauvegardes quotidiennes chiffrées couvrent ces réglages sur le Pi et sur Google Drive.
- Ressource Lovelace `/local/plan-heatmap.js?v=N` déclarée dans l’interface. Incrémenter `N` après un changement de [plan-heatmap.js](config/www/plan-heatmap.js).
