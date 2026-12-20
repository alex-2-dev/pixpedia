/**
 * Répliques de Pix (clés `pix.*`), en français. Ton : il tutoie, 2 phrases au plus par
 * bulle, enthousiaste sans en faire trop, parfois une référence au jeu vidéo. Variables :
 * `{nom}` remplacé par `t('pix.x', { nom: … })`.
 */
export const PIX_MESSAGES_FR = {
  'pix.next': 'Suivant',
  'pix.skip': 'Passer',
  'pix.close': 'Fermer',
  'pix.signup': 'Créer mon compte',
  'pix.name': 'Pix',

  // Présentation à la première arrivée.
  'pix.intro.1': 'Salut, moi c’est Pix\u00a0! Ici, chaque carte est un vrai jeu vidéo.',
  'pix.intro.2': 'Ouvre des packs, complète tes sets et vise les Hall of Fame.',
  'pix.intro.3': 'Affronte les autres en duel et grimpe dans la saison.',
  'pix.intro.4': 'Crée ton compte, ton premier pack t’attend\u00a0!',

  // Premiers pas, juste après l'inscription.
  'pix.guide.pack': 'Ton premier pack est là. Touche-le pour l’ouvrir\u00a0!',
  'pix.guide.codex': 'Tes cartes rejoignent ton classeur. Reviens-y pour admirer ta collection.',
  'pix.guide.season':
    'La saison, c’est des packs bonus tous les jours et un passe à gravir. Bonne chasse\u00a0!',

  // 7 premiers jours : la mission découverte du jour.
  'pix.day.disc_set':
    'Jour {jour}\u00a0: regarde un set, tu verras ce qu’il te manque. Mission bonus à la clé\u00a0!',
  'pix.day.disc_shop':
    'Jour {jour}\u00a0: passe à la boutique, chaque set y a son pack. Ta mission du jour t’y attend.',
  'pix.day.disc_recycle':
    'Jour {jour}\u00a0: un doublon\u00a0? Transforme-le en éclats pour ta mission du jour.',
  'pix.day.disc_wish':
    'Jour {jour}\u00a0: ajoute la carte de tes rêves à ta liste de souhaits, la forge pourra la fabriquer.',
  'pix.day.disc_forge':
    'Jour {jour}\u00a0: la forge fabrique la carte de ton choix contre des éclats. Essaie-la\u00a0!',
  'pix.day.disc_boss':
    'Jour {jour}\u00a0: vise une carte Boss. Le 11ᵉ pack en garantit une, promis.',
  'pix.day.disc_open_20':
    'Jour {jour}\u00a0: dernier jour de découverte\u00a0! Ouvre 20 packs pour finir en beauté.',

  // Tutoriel du duel (§23.0 bis).
  'pix.tuto.again': 'Content de te revoir\u00a0! On refait un tour d’entraînement\u00a0?',
  'pix.tuto.1':
    'Chaque carte est un vrai jeu. PV = sa vie, ATK = ses dégâts, DEF = sa parade, VIT = qui frappe en premier.',
  'pix.tuto.2':
    'Mets 4 cartes adverses KO pour gagner (5 en vrai duel). Tu gagnes 2 d’énergie par tour.',
  'pix.tuto.3':
    'Attaque bat Charge, Parade bat Attaque, Charge bat Parade. Pose Rock Band 3 en Attaque.',
  'pix.tuto.4':
    'Ton attaque a coupé sa charge, avec +30 % de famille\u00a0: KO\u00a0! Attaque encore.',
  'pix.tuto.5': 'Aïe, il a paré et riposté. Charge pour briser sa garde, ça coûte 1 énergie.',
  'pix.tuto.6':
    'Garde brisée, KO\u00a0! Rejouer la même posture l’affaiblit. Metal Slug arrive, très rapide\u00a0: pare\u00a0!',
  'pix.tuto.7':
    'Rock Band 3 est presque KO. Fais la relève\u00a0: James Bond le remplace, Rock Band revient en main.',
  'pix.tuto.8':
    'Pare encore pour le 4ᵉ KO\u00a0! En vrai duel, dès le tour 12, les dégâts montent à chaque tour.',
  'pix.tuto.destroyed': 'Bien joué\u00a0! Tu viens de battre {carte}.',
  'pix.tuto.win': 'Victoire\u00a0! Ton pack de combat t’attend, ouvre-le vite.',
  'pix.tuto.win_again': 'Victoire\u00a0! Tu maîtrises le duel comme un pro du speedrun.',
  'pix.tuto.lose': 'Aïe, Game Over… Lis bien les postures adverses et retente\u00a0!',

  // Demande à Pix.
  'pix.help.title': 'Demande à Pix',
  'pix.help.placeholder': 'Pose ta question (ex. c’est quoi un HoF\u00a0?)',
  'pix.help.context': 'Ici, on me demande souvent\u00a0:',
  'pix.help.unknown': 'Je ne sais pas encore… Je note ta question pour apprendre la réponse.',
  'pix.help.useful': 'Ça m’a aidé\u00a0?',
  'pix.help.thanks': 'Merci, ça m’aide à progresser\u00a0!',
  'pix.help.bug': 'Signaler un bug',
  'pix.help.discord': 'Demander sur Discord',
  'pix.help.button': 'Demande à Pix',

  // Ailleurs.
  'pix.loading': 'Je cherche… Astuce\u00a0: {astuce}',
  'pix.notfound': 'Cette page est partie en Game Over.',
  'pix.notfound.home': 'Retour à l’accueil',
  'pix.maintenance': 'On répare la cartouche, on revient vite.',
  'pix.drop': 'Whoa, quelle carte\u00a0!',
  'pix.celebrate.set': 'Set complet\u00a0! Ça mérite un écran de victoire.',
  'pix.celebrate.pass': 'Passe terminé\u00a0! Tu es allé jusqu’au boss final.',

  // Astuces (chargement).
  'pix.tip.1': 'après 10 packs sans Boss, le suivant en garantit une.',
  'pix.tip.2': 'tes doublons se recyclent en éclats.',
  'pix.tip.3': 'une carte plus rapide frappe la première en duel.',
  'pix.tip.4': 'la forge fabrique n’importe quelle carte, au double si tu ne l’as jamais tirée.',
  'pix.tip.5': 'les packs de saison tombent 4 fois par jour.',
  'pix.tip.6': 'les quêtes de saison se débloquent chaque semaine.',
  // Page d'accueil pixpedia.fr (15/12) : deux apparitions, chacune avec un rôle.
  'pix.landing.odds':
    'Un Hall of Fame, c’est {chance}. Les taux sont les mêmes pour tout le monde.',
  'pix.landing.cta': 'Ton premier pack est gratuit. Je t’attends de l’autre côté.',
} as const;

export type PixKey = keyof typeof PIX_MESSAGES_FR;
