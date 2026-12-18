# language: fr
@jinja
Fonctionnalité: Flux en direct du tableau Énergie

  Plan du scénario: Le direct reste affiché quand MyLight ne donne pas le stock de la batterie virtuelle
    Quand l’Envoy mesure "<réseau>" kW échangés avec le réseau et que MyLight donne un stock de "<stock>"
    Alors la batterie virtuelle affiche "<batterie>" kW et le réseau facturé "<facturé>" kW

    Exemples:
      | réseau | stock   | batterie | facturé |
      | 1.2    | 50      | 1.2      | 0.0     |
      | -0.8   | 50      | -0.8     | 0.0     |
      | 1.2    | 0       | 0        | 1.2     |
      | -0.8   | 100     | 0        | -0.8    |
      | 1.2    | unknown | 0        | 1.2     |
      | -0.8   | unknown | 0        | -0.8    |
