/**
 * Répliques de Pix (clés `pix.*`), en français. Ton : il tutoie, 2 phrases au plus par
 * bulle, enthousiaste sans en faire trop, parfois une référence au jeu vidéo. Variables :
 * `{nom}` remplacé par `t('pix.x', { nom: … })`.
 */
export const PIX_MESSAGES_FR = {
  'pix.next': 'Suivant',
  'pix.skip': 'Passer',
  'pix.close': 'Fermer',
  'pix.signup': 'Créer mon compte',
  'pix.name': 'Pix',

  // Présentation à la première arrivée.
  'pix.intro.1': 'Salut, moi c’est Pix ! Ici, chaque carte est un vrai jeu vidéo.',
  'pix.intro.2': 'Ouvre des packs, complète tes sets et vise les Hall of Fame.',
  'pix.intro.3': 'Affronte les autres en duel et grimpe dans la saison.',
  'pix.intro.4': 'Crée ton compte, ton premier pack t’attend !',

  // Premiers pas, juste après l'inscription.
  'pix.guide.pack': 'Ton premier pack est là. Touche-le pour l’ouvrir !',
  'pix.guide.codex': 'Tes cartes rejoignent ton classeur. Reviens-y pour admirer ta collection.',
  'pix.guide.season':
    'La saison, c’est 4 packs bonus par jour et un passe à gravir. Bonne chasse !',

  // 7 premiers jours : la mission découverte du jour.
  'pix.day.disc_set':
    'Jour {jour} : regarde un set, tu verras ce qu’il te manque. Mission bonus à la clé !',
  'pix.day.disc_shop':
    'Jour {jour} : passe à la boutique, chaque set y a son pack. Ta mission du jour t’y attend.',
  'pix.day.disc_recycle':
    'Jour {jour} : un doublon ? Transforme-le en éclats pour ta mission du jour.',
  'pix.day.disc_wish':
    'Jour {jour} : ajoute une carte à ta liste de souhaits, la forge pourra la fabriquer.',
  'pix.day.disc_forge':
    'Jour {jour} : la forge fabrique les cartes que tu as déjà vues. Essaie-la !',
  'pix.day.disc_boss': 'Jour {jour} : vise une carte Boss. Le 15ᵉ pack en garantit une, promis.',
  'pix.day.disc_open_20':
    'Jour {jour} : dernier jour de découverte ! Ouvre 20 packs pour finir en beauté.',

  // Tutoriel du duel (§23.0 bis).
  'pix.tuto.again': 'Content de te revoir ! On refait un tour d’entraînement ?',
  'pix.tuto.1':
    'Chaque carte est un vrai jeu : PV, ATK, DEF, VIT et son coût en haut. Touche une stat pour voir.',
  'pix.tuto.2': 'Pas de points de vie de joueur ici. Celui qui n’a plus de cartes perd !',
  'pix.tuto.3': 'Tu gagnes 2 d’énergie par tour. Pose Rock Band 3 (coût 2) en attaque.',
  'pix.tuto.4':
    'Rock Band 3 était plus rapide : il a frappé en premier. Attaque Metal Slug Advance !',
  'pix.tuto.5':
    'Une carte en défense prend moins de dégâts et ne riposte pas. À toi de te défendre.',
  'pix.tuto.6': 'Deux défenses : rien ne se passe. C’est tout l’art du bluff, reste en défense.',
  'pix.tuto.7': 'Rock Band 3 a tenu bon avec ses PV abîmés. Repasse-le en attaque !',
  'pix.tuto.8': 'Action fait +20 % de dégâts à Stratégie. Attaque L.A. Noire, tu verras le bonus.',
  'pix.tuto.9': 'Tu as gardé ton énergie : pose Super Mario World, ta carte Hall of Fame !',
  'pix.tuto.10':
    'Dès le tour 6, chacun défausse une carte par tour. Le bot pose sa dernière : achève-la !',
  'pix.tuto.destroyed': 'Bien joué ! Tu viens de battre {carte}.',
  'pix.tuto.win': 'Victoire ! Ton pack de combat t’attend, ouvre-le vite.',
  'pix.tuto.win_again': 'Victoire ! Tu maîtrises le duel comme un pro du speedrun.',
  'pix.tuto.lose': 'Aïe, Game Over… Garde ton énergie pour tes grosses cartes et retente !',

  // Demande à Pix.
  'pix.help.title': 'Demande à Pix',
  'pix.help.placeholder': 'Pose ta question (ex. c’est quoi un HoF ?)',
  'pix.help.context': 'Ici, on me demande souvent :',
  'pix.help.unknown': 'Je ne sais pas encore… Je note ta question pour apprendre la réponse.',
  'pix.help.useful': 'Ça m’a aidé ?',
  'pix.help.thanks': 'Merci, ça m’aide à progresser !',
  'pix.help.bug': 'Signaler un bug',
  'pix.help.discord': 'Demander sur Discord',
  'pix.help.button': 'Demande à Pix',

  // Ailleurs.
  'pix.loading': 'Je cherche… Astuce : {astuce}',
  'pix.notfound': 'Cette page est partie en Game Over.',
  'pix.notfound.home': 'Retour à l’accueil',
  'pix.maintenance': 'On répare la cartouche, on revient vite.',
  'pix.drop': 'Whoa, quelle carte !',
  'pix.celebrate.set': 'Set complet ! Ça mérite un écran de victoire.',
  'pix.celebrate.pass': 'Passe terminé ! Tu es allé jusqu’au boss final.',

  // Astuces (chargement).
  'pix.tip.1': 'le 15ᵉ pack garantit une carte Boss.',
  'pix.tip.2': 'tes doublons se recyclent en éclats.',
  'pix.tip.3': 'une carte plus rapide frappe la première en duel.',
  'pix.tip.4': 'la forge fabrique les cartes déjà découvertes.',
  'pix.tip.5': 'les packs de saison tombent 4 fois par jour.',
  'pix.tip.6': 'les quêtes de saison se débloquent chaque semaine.',
} as const;

export type PixKey = keyof typeof PIX_MESSAGES_FR;
