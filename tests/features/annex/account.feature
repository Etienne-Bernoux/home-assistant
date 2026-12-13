# language: fr
Fonctionnalité: Solde du compte de l’annexe

  Scénario: Un virement rembourse l’électricité avant le prêt et le relevé corrige l’estimation
    Quand le suivi du compte rapproche les virements et le relevé du sous-compteur
    Alors le virement déjà repris, les débits, les opérations en attente et les autres payeurs sont exclus du calcul
    Et le surplus du nouveau virement diminue le prêt
    Et la correction du sous-compteur ajuste une seule fois la dette d’électricité
    Et le tableau et la courbe retracent les soldes successifs sans compter deux fois le virement
    Et les soldes archivés rejoignent le solde d’ouverture sans inventer de ventilation
