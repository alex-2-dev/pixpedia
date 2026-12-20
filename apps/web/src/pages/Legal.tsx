import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/**
 * Pages légales (spec §21.1) : mentions légales, politique de confidentialité, CGU.
 * Éditeurs repris du site alex2.fr ; le GIE « Alex 2 Dev » est en cours de constitution.
 * Texte de travail, à faire relire avant toute fonction payante.
 */
const UPDATED = '20 décembre 2026';
const CONTACT = 'contact@alex2.fr';

function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="panel legal">
      <h1>{title}</h1>
      <p className="muted small">Dernière mise à jour : {UPDATED}</p>
      {children}
      <p className="muted small">
        Voir aussi : <Link to="/mentions-legales">mentions légales</Link> ·{' '}
        <Link to="/confidentialite">confidentialité</Link> · <Link to="/cgu">CGU</Link> ·{' '}
        <Link to="/cgv">CGV</Link>
      </p>
    </article>
  );
}

const Mail = () => <a href={`mailto:${CONTACT}`}>{CONTACT}</a>;

export function LegalNotice() {
  return (
    <LegalPage title="Mentions légales">
      <h2>Éditeurs</h2>
      <p>
        Pixpedia est un jeu gratuit coédité par Alexis Rodrigues Dos Reis et Alexandre Bouvy
        (Alex²), qui constitueront le GIE <strong>Alex 2 Dev</strong> (en cours de constitution).
      </p>
      <ul>
        <li>
          Alexis Rodrigues Dos Reis, auto-entrepreneur, SIRET 990 336 521 00010, 8 rue Charles
          Baudelaire, 65100 Lourdes, France,{' '}
          <a href="mailto:alexis.rodrigues@alex2.fr">alexis.rodrigues@alex2.fr</a>
        </li>
        <li>
          Alexandre Bouvy, auto-entrepreneur, SIRET 990 987 935 00014, 8 rue Georges Lassalle, 65000
          Tarbes, France, <a href="mailto:alexandre.bouvy@alex2.fr">alexandre.bouvy@alex2.fr</a>
        </li>
      </ul>
      <p>
        Téléphone : <a href="tel:+33768882766">07 68 88 27 66</a> ou{' '}
        <a href="tel:+33686825714">06 86 82 57 14</a>. Contact : <Mail />.
      </p>
      <h2>Directeurs de la publication</h2>
      <p>Alexis Rodrigues Dos Reis et Alexandre Bouvy.</p>
      <h2>Hébergement</h2>
      <p>
        Hébergé par Alexandre Bouvy, 8 rue Georges Lassalle, 65000 Tarbes, France (<Mail />, 07 68
        88 27 66). Le trafic transite par le réseau de Cloudflare, Inc., 101 Townsend St, San
        Francisco, CA 94107, États-Unis.
      </p>
      <h2>Marques et données des jeux</h2>
      <p>
        Pixpedia est un jeu indépendant : il n’est ni affilié ni approuvé par les éditeurs, studios
        et constructeurs des jeux cités. Les noms de jeux, marques et jaquettes appartiennent à
        leurs titulaires. Données des jeux fournies par{' '}
        <a href="https://www.igdb.com" target="_blank" rel="noreferrer">
          IGDB
        </a>
        , partenaire officiel de Pixpedia (voir <Link to="/partenaires">nos partenaires</Link>).
        Tout ayant droit peut demander le retrait d’un contenu à <Mail /> ; la demande est traitée
        rapidement.
      </p>
    </LegalPage>
  );
}

export function Privacy() {
  return (
    <LegalPage title="Politique de confidentialité">
      <h2>Responsables du traitement</h2>
      <p>
        Alexis Rodrigues Dos Reis et Alexandre Bouvy (voir les{' '}
        <Link to="/mentions-legales">mentions légales</Link>). Contact : <Mail />.
      </p>
      <h2>Données collectées</h2>
      <ul>
        <li>
          À l’inscription : pseudo, email, pays, mot de passe (stocké chiffré, jamais en clair),
          confirmation de l’âge et des CGU, code d’invitation éventuel. Ton email sert aussi à
          t’envoyer un lien de confirmation (valable 48 heures) ; on ne t’écrit pour rien d’autre
          sans ton accord.
        </li>
        <li>
          Liste d’attente de la bêta : ton email seulement, pour t’envoyer un code d’invitation. Il
          est effacé à la fin de la bêta.
        </li>
        <li>
          Pré-inscription : ton email, le pseudo réservé, ton consentement, la page d’où tu viens
          (Discord, Twitch, parrainage) et, si tu le lies, ton identifiant Discord. Seule finalité :
          t’envoyer ton invitation et te donner tes récompenses de pré-inscription. Désinscription
          en un clic dans chaque email ; effacement 30 jours après si tu ne confirmes pas, 6 mois
          après l’ouverture si tu ne crées pas de compte.
        </li>
        <li>
          En jouant : ta collection, tes ouvertures de packs, tes éclats, tes succès, tes pronostics
          et ta participation aux événements (cartes d’équipe, contribution aux objectifs),
          l’historique de tes échanges et de tes ventes et achats au marché (cartes, prix, joueur),
          ton solde de coins, tes réglages et préférences d’affichage (sons compris).
        </li>
        <li>
          Communauté : ton profil public (avatar, titre, vitrine, choisis dans des listes, et le
          réglage de qui peut le voir), tes amis et joueurs bloqués, ton clan, tes réactions et ton
          activité de jeu affichée dans le fil (tirages Boss final et Hall of Fame, sets terminés,
          rangs de duel). Tu peux rendre ton profil privé et masquer ton activité du fil global.
        </li>
        <li>
          Parrainage (facultatif) : ton parrain ou tes filleuls, leur avancement, et pour éviter
          qu’un joueur se parraine lui-même, une empreinte de ton appareil (calculée dans ton
          navigateur à partir de quelques réglages comme la taille de l’écran, puis brouillée avant
          l’envoi) et une empreinte brouillée de l’adresse IP d’inscription (jamais l’adresse
          elle-même).
        </li>
        <li>
          Si tu importes une photo de profil (facultatif) : l’image, réduite à 256 × 256 pixels et
          enregistrée sans ses métadonnées (lieu, appareil), vue par l’équipe avant d’être montrée
          aux autres joueurs. Elle est effacée avec ton compte.
        </li>
        <li>
          Si tu lies ton compte Discord ou Twitch (facultatif) : leur identifiant et ton pseudo chez
          eux, pour te connecter avec ce compte et, pour Discord, te mentionner quand ton Hall of
          Fame est annoncé sur notre serveur. Le jeton d’accès n’est jamais enregistré ; tu peux
          délier le compte à tout moment (Profil, « Mes comptes liés »).
        </li>
        <li>
          Si tu lies plusieurs comptes Pixpedia au même Discord : la liste de ces comptes, le compte
          principal, l’option de rappel en message privé et les dates de liaison et de déliaison
          (gardées 30 jours après une déliaison, pour appliquer le délai avant de relier ailleurs).
          Elles servent aux règles entre comptes liés (échanges, classement, sanctions). Notre bot
          Discord ne lit que ce qu’il affiche, et ses appels sont journalisés. Pour les quêtes, on
          note aussi la date de ta première commande /profil (jamais tes messages).
        </li>
        <li>
          Si tu actives les notifications sur un appareil (facultatif) : l’adresse d’envoi et les
          clés créées par ton navigateur, pour te prévenir quand un pack t’attend. Le message passe
          par le service de ton navigateur (Google, Apple, Mozilla ou Microsoft), chiffré. Effacées
          quand tu les coupes (Paramètres), quand tu te déconnectes ou avec ton compte.
        </li>
        <li>
          Les questions posées à Pix (« Demande à Pix ») : le texte, la page et ton avis 👍 / 👎,
          pour améliorer les fiches d’aide. Effacées après 30 jours.
        </li>
        <li>
          Tes connexions des 30 derniers jours : date, moyen (mot de passe, Discord, Twitch,
          changement de compte), navigateur abrégé (« Firefox · Android ») et une empreinte de ton
          adresse IP (jamais l’adresse elle-même). Elles servent à repérer un compte piraté ou
          partagé, puis sont effacées.
        </li>
        <li>
          Si tu nous écris : tes signalements et tes avis, avec la page concernée et le type de
          navigateur (pour reproduire un bug).
        </li>
        <li>
          Si tu écris dans les salons de retours de notre Discord (#bugs, #suggestions,
          #bêta-retours, #bêta-bugs) : le titre, le texte, les tags, tes captures d’écran (5 Mo au
          plus), les réponses de la conversation, ton pseudo et ton identifiant Discord, et ton
          compte Pixpedia s’il est lié. Ils servent seulement à améliorer le jeu ; tu peux en
          demander l’effacement.
        </li>
        <li>
          Journaux techniques du serveur (adresse IP, date, page demandée), pour la sécurité et la
          lutte contre les abus.
        </li>
        <li>
          Si tu achètes des Octets : ton mois et ton année de naissance (demandés une fois, pour les
          plafonds de dépense), la date de l’accord de tes parents si tu as moins de 18 ans, la date
          de ta renonciation au droit de rétractation, et pour chaque paiement le montant, le lot,
          le pays de facturation et le pays de la carte, les identifiants Stripe, le reçu et la
          facture. Tes données bancaires ne passent jamais par nos serveurs : elles sont saisies sur
          la page de Stripe.
        </li>
      </ul>
      <h2>Finalités et base légale</h2>
      <p>
        Faire fonctionner ton compte et le jeu (exécution des CGU), protéger le service contre la
        triche et les abus (intérêt légitime), améliorer le jeu grâce à tes retours (intérêt
        légitime). Achats d’Octets : exécution de la vente, protection des mineurs et obligations
        comptables (obligation légale). Publicité : ton consentement, demandé avant tout cookie
        publicitaire. Tes données ne sont jamais vendues.
      </p>
      <h2>Durée de conservation</h2>
      <p>
        Tant que ton compte existe. Quand tu le supprimes, tes données sont effacées immédiatement ;
        les sauvegardes qui les contiennent encore disparaissent au bout de 14 jours. Journaux
        techniques : 30 jours au plus. Paiements et factures : 10 ans (obligation comptable), même
        après la suppression du compte, sans lien avec lui.
      </p>
      <p>
        Version de test (beta.pixpedia.fr) : une copie de ton compte y sert aux essais des
        nouveautés, sur le même serveur, refaite chaque nuit depuis le jeu. Un compte supprimé en
        disparaît à la copie suivante, deux jours au plus après la suppression.
      </p>
      <h2>Destinataires et sous-traitants</h2>
      <p>
        Les éditeurs seuls. Hébergement : serveur d’Alexandre Bouvy, en France. Envoi des emails :
        le serveur de messagerie de l’éditeur, qui reçoit seulement ton adresse et le message.
        Transit : Cloudflare (États-Unis, encadré par les clauses contractuelles types de la
        Commission européenne). IGDB ne reçoit aucune donnée te concernant. Discord reçoit ton
        pseudo, le nom de la carte et ton identifiant Discord (si tu l’as lié) quand un Hall of Fame
        est annoncé sur notre serveur, sauf si tu masques ton activité. Paiements : Stripe Payments
        Europe (Irlande), qui traite tes données de paiement pour son propre compte et pour la lutte
        contre la fraude, et reçoit ton email pour le reçu et la facture.
      </p>
      <h2>Cookies et publicité</h2>
      <p>
        Un cookie indispensable : ta session de connexion. Quelques préférences d’affichage sont
        gardées dans ton navigateur.
      </p>
      <p>
        Le jeu peut afficher des publicités de Google (Ad Manager) sur quelques écrans (accueil,
        classeur, fin de duel, classements), jamais pendant l’ouverture d’un pack, un duel, le
        tutoriel, ni sur les pages d’achat. Aucun script ni cookie publicitaire n’est déposé avant
        ton choix dans la fenêtre de consentement (certifiée TCF v2.2), où « Tout refuser » est
        aussi simple que « Tout accepter ». Tu peux changer d’avis à tout moment avec le lien «
        Gérer mes cookies » en bas de page. Destinataire : Google Ireland Ltd.
      </p>
      <p>
        Avec ton accord, des fournisseurs tiers, dont Google, utilisent des cookies pour diffuser
        des annonces selon tes visites sur ce site ou sur d’autres sites. Tu peux désactiver la
        publicité personnalisée dans les{' '}
        <a href="https://adssettings.google.com" target="_blank" rel="noreferrer">
          paramètres des annonces de Google
        </a>{' '}
        et lire{' '}
        <a
          href="https://policies.google.com/technologies/partner-sites?hl=fr"
          target="_blank"
          rel="noreferrer"
        >
          comment Google utilise les données des sites partenaires
        </a>
        .
      </p>
      <p>
        Si tu as moins de 18 ans, ou si tu n’as pas déclaré ton mois de naissance, les publicités ne
        sont jamais personnalisées et Google est prévenu que tu es sous l’âge du consentement. Une
        pub récompensée (pack gratuit, mission remplacée, éclats de connexion doublés) note
        seulement son type, son jeton et l’heure, pour les plafonds du jour.
      </p>
      <h2>Tes droits</h2>
      <p>
        Accès, rectification, effacement, portabilité, opposition et limitation : écris à <Mail />.
        Tu peux supprimer ton compte toi-même depuis <Link to="/reglages">tes réglages</Link>. En
        cas de désaccord, tu peux saisir la CNIL (cnil.fr).
      </p>
    </LegalPage>
  );
}

export function Terms() {
  return (
    <LegalPage title="Conditions générales d’utilisation">
      <h2>1. Le service</h2>
      <p>
        Pixpedia est un jeu gratuit de cartes à collectionner : chaque carte représente un jeu
        vidéo. La bêta se termine avec l’ouverture de la saison 1, le 20 décembre 2026.
        L’inscription peut demander un code d’invitation. Le jeu évolue régulièrement : ses règles,
        ses réglages et ses saisons peuvent changer, et le service peut être interrompu pour
        maintenance.
      </p>
      <h2>2. Compte</h2>
      <p>
        Il faut avoir 15 ans ou plus. Un compte par personne. Ton pseudo ne doit être ni injurieux,
        ni discriminatoire, ni usurper l’identité de quelqu’un : un pseudo inadapté peut être
        modifié ou le compte suspendu. Tu es responsable de ton mot de passe.
      </p>
      <h2>3. Cartes, packs et éclats</h2>
      <ul>
        <li>
          Les packs gratuits se rechargent avec le temps. Les taux de drop sont publiés dans le jeu.
        </li>
        <li>
          Les éclats se gagnent en jouant (doublons transformés). Ils n’ont aucune valeur monétaire,
          ne s’achètent pas et ne s’échangent jamais contre de l’argent.
        </li>
        <li>
          Une carte « liée au compte » ne peut être ni échangée ni vendue ; transformée, elle donne
          des éclats liés, qui n’achètent aucun pack.
        </li>
        <li>
          On peut jouer sans rien acheter. Si des achats en argent réel sont proposés, ils suivent
          les <Link to="/cgv">conditions générales de vente</Link>.
        </li>
      </ul>
      <h2>4. Comportement</h2>
      <p>
        Triche, exploitation de bugs, automatisation, multi-comptes ou atteinte au service peuvent
        entraîner la suspension ou la suppression du compte. Merci de signaler les bugs avec «
        Donner mon avis ».
      </p>
      <h2>5. Contenu</h2>
      <p>
        Les jeux proviennent d’IGDB et sont filtrés (contenu sexuel exclu ou mis en quarantaine). Si
        une carte te semble inappropriée, utilise « Signaler ce jeu » : elle est revue par un
        modérateur. Noms, marques et jaquettes appartiennent à leurs titulaires, qui ne sont pas
        liés à Pixpedia.
      </p>
      <h2>6. Suppression</h2>
      <p>
        Tu peux supprimer ton compte à tout moment depuis <Link to="/reglages">tes réglages</Link>.
        La suppression est définitive.
      </p>
      <h2>7. Responsabilité et modifications</h2>
      <p>
        Le service est fourni tel quel, sans garantie de disponibilité. Ces conditions peuvent
        évoluer ; en cas de changement important, tu en seras informé dans le jeu. Droit français.
        Contact : <Mail />.
      </p>
    </LegalPage>
  );
}

/**
 * Conditions générales de vente des Octets (chantier B). Texte de travail : les points de
 * `docs/legal/monetisation.md` sont à faire valider avant toute vente réelle.
 */
export function Sales() {
  return (
    <LegalPage title="Conditions générales de vente (Octets)">
      <p className="muted small">
        Texte de travail, en cours de validation. Les ventes ne sont pas encore ouvertes.
      </p>
      <h2>1. Vendeur</h2>
      <p>
        Les éditeurs du jeu (voir les <Link to="/mentions-legales">mentions légales</Link>). Contact
        : <Mail />.
      </p>
      <h2>2. Ce qui est vendu</h2>
      <p>
        Des Octets, monnaie du jeu, en lots (contenu numérique fourni immédiatement). Les Octets
        servent uniquement à obtenir des objets <strong>fixes</strong> décrits avant l’achat (tenues
        de Pix hors saison, titres) : jamais un pack, jamais un objet tiré au hasard.
      </p>
      <p>
        Les Octets ne se remboursent pas en euros, ne se convertissent en rien d’autre (éclats,
        jetons, Pixels, coins), ne se donnent pas et ne se vendent pas à un autre joueur. Ils
        restent attachés au compte qui les a achetés, y compris entre comptes liés.
      </p>
      <p>
        L’abonnement <strong>Pixpedia+</strong> (4,99 € par mois au lancement, prix affiché avant de
        s’abonner) : des Octets chaque mois payé, aucune publicité, un badge sur le profil, une
        vitrine agrandie et, s’il est ouvert, jusqu’à 4 packs abonnés par jour (un toutes les 3
        heures au plus) dont les cartes sont <strong>toujours liées</strong> au compte (jamais
        vendues ni échangées). Il se renouvelle chaque mois à la même date jusqu’à sa résiliation.
      </p>
      <h2>3. Prix et paiement</h2>
      <p>
        Prix en euros, toutes taxes comprises, affichés avant l’achat. TVA non applicable, article
        293 B du Code général des impôts (tant que cette mention figure sur la facture). Paiement
        sur la page sécurisée de Stripe ; achats ouverts aux comptes, cartes et adresses de
        facturation situés en France. Un reçu et une facture numérotée sont envoyés par email et
        restent dans <Link to="/achats">Mes achats</Link>.
      </p>
      <h2>4. Livraison et droit de rétractation</h2>
      <p>
        Les Octets sont crédités dès la confirmation du paiement par Stripe. Avant de payer, tu
        demandes la livraison immédiate et tu renonces expressément à ton droit de rétractation de
        14 jours (article L221-28, 13° du Code de la consommation) ; cette renonciation est rappelée
        dans l’email de confirmation.
      </p>
      <p>
        Pixpedia+ : l’accès et les Octets du mois sont fournis dès le paiement, à chaque
        renouvellement. Avant de t’abonner, tu demandes cet accès immédiat et tu renonces à ton
        droit de rétractation pour le premier mois (même article).
      </p>
      <h2>5. Résiliation de Pixpedia+</h2>
      <p>
        Tu résilies à tout moment, en deux clics depuis la page{' '}
        <Link to="/abonnement">Pixpedia+</Link> (« Résilier », puis confirmer). Tu gardes les
        avantages jusqu’à la fin du mois déjà payé, puis plus rien n’est prélevé ; le mois en cours
        n’est pas remboursé. Tu peux reprendre l’abonnement tant que ce mois n’est pas fini. Un
        prélèvement refusé est retenté par Stripe ; sans paiement, les avantages s’arrêtent à la fin
        du mois payé. Les Octets, cartes et objets obtenus restent à toi.
      </p>
      <h2>6. Mineurs et plafonds</h2>
      <p>
        Le jeu est ouvert dès 15 ans. Avant le premier achat, tu indiques ton mois de naissance.
        Entre 15 et 17 ans, l’accord de tes parents (ou de ton représentant légal) est obligatoire
        et les dépenses sont plafonnées à 30 € par mois. Pour tous, le plafond est de 200 € par
        mois, avec un rappel à partir de 50 €. Les plafonds s’appliquent à l’ensemble des comptes
        liés au même Discord et comptent l’abonnement Pixpedia+.
      </p>
      <h2>7. Remboursements et contestations</h2>
      <p>
        En cas de remboursement ou de contestation d’un paiement, les Octets correspondants sont
        retirés. S’ils ont déjà été dépensés, le solde devient négatif et les achats sont bloqués
        jusqu’à régularisation ; les objets déjà obtenus sont conservés. Un mois de Pixpedia+
        remboursé en entier ou contesté arrête l’abonnement tout de suite.
      </p>
      <h2>8. Fin du service ou du compte</h2>
      <p>
        Si tu supprimes ton compte, les Octets non dépensés sont perdus. Si le jeu devait fermer,
        nous préviendrions au moins 30 jours à l’avance et arrêterions la vente d’Octets dès
        l’annonce.
      </p>
      <h2>9. Litiges</h2>
      <p>
        Écris-nous d’abord à <Mail />. Droit français. Médiation de la consommation : le nom du
        médiateur sera indiqué ici avant l’ouverture des ventes.
      </p>
    </LegalPage>
  );
}
