# language: fr
Fonctionnalité: Suivi du chauffe-eau piloté par MyLight150

  @jinja
  Plan du scénario: La chauffe se déduit de la hausse de l'énergie journalière
    Quand l'énergie du chauffe-eau passe de "<avant>" à "<après>" kWh
    Alors le chauffe-eau est "<état>"

    Exemples:
      | avant       | après       | état        |
      | 1.2         | 1.4         | en chauffe  |
      | 1.4         | 1.4         | à l'arrêt   |
      | 3.1         | 0           | à l'arrêt   |
      | unavailable | 0.2         | à l'arrêt   |
      | 0.2         | unavailable | à l'arrêt   |
      | aucun       | 0.2         | à l'arrêt   |

  @jinja
  Plan du scénario: L'alerte part après 24 heures sans chauffe, au contrôle de 7 h 30
    Quand le contrôle "<déclencheur>" s'exécute avec une dernière chauffe "<dernière chauffe>"
    Alors l'alerte « pas chauffé » est "<alerte>"
    Et la dernière chauffe retenue est "<retenue>"

    Exemples:
      | déclencheur | dernière chauffe | alerte  | retenue    |
      | check       | il y a 25 h      | levée   | inchangée  |
      | check       | il y a 23 h      | absente | inchangée  |
      | check       | aucune           | absente | maintenant |
      | heating     | il y a 30 h      | absente | maintenant |
