# language: fr
Fonctionnalité: Reconstruction de l’historique des coûts en euros

  Contexte:
    Étant donné des coûts en direct à 12 h de 100 EUR chez EDF sans batterie, 60 EUR de facture MyLight et 150 EUR chez EDF sans installation, tous comptés à partir de 0

  Scénario: Après l’historique journalier, chaque heure retire son propre coût
    Étant donné un historique journalier qui finit à 10 h sur un gain de 36 EUR et une économie de 88 EUR
    Et à 11 h un coût de 3 EUR chez EDF sans batterie, 2 EUR de facture et 4 EUR chez EDF sans installation
    Et à 12 h un coût de 2 EUR chez EDF sans batterie, 1 EUR de facture et 3 EUR chez EDF sans installation
    Quand l’historique des coûts est reconstruit
    Alors à 11 h EDF sans batterie vaut 98 EUR, la facture 59 EUR et EDF sans installation 147 EUR
    Et à 10 h EDF sans batterie vaut 95 EUR, la facture 57 EUR et EDF sans installation 143 EUR
    Et la somme d’EDF sans batterie vaut -5 EUR à 10 h, pour enchaîner avec les heures en direct

  Scénario: Dans l’historique journalier, la facture se déduit du coût EDF et du gain
    Étant donné un gain de 30 EUR et une économie de 85 EUR à 2 h
    Et un historique journalier qui finit à 11 h sur un gain de 40 EUR et une économie de 90 EUR
    Et à 12 h un coût de 1 EUR chez EDF sans batterie, 1 EUR de facture et 1 EUR chez EDF sans installation
    Et un coût EDF de 1 EUR à chaque heure de 3 h à 11 h
    Quand l’historique des coûts est reconstruit
    Alors à 11 h EDF sans batterie vaut 99 EUR, la facture 59 EUR et EDF sans installation 149 EUR
    Et à 2 h EDF sans batterie vaut 90 EUR, la facture 60 EUR et EDF sans installation 145 EUR

  Scénario: Le coût horaire vient de l’index d’énergie et du tarif de l’heure
    Étant donné un index de 10 kWh à 1 h, 12 kWh à 2 h et 17 kWh à 3 h
    Quand le coût horaire est calculé à 0.2 EUR/kWh
    Alors il vaut 0.4 EUR à 2 h et 1 EUR à 3 h

  Scénario: Le gain réécrit rejoint la ligne juste qui suit la panne
    Étant donné un gain reconstruit de 5 EUR à 8 h, 7 EUR à 9 h et 10 EUR à 10 h
    Et à 10 h une ligne enregistrée de 40 EUR avec une somme de 25 EUR
    Quand le gain reconstruit est recalé sur cette ligne
    Alors à 8 h le gain vaut 35 EUR avec une somme de 20 EUR
    Et à 9 h le gain vaut 37 EUR avec une somme de 22 EUR
    Et la ligne de 10 h n’est pas réécrite
