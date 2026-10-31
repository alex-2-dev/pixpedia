import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/**
 * Pages légales (spec §21.1) : mentions légales, politique de confidentialité, CGU.
 * Éditeurs repris du site alex2.fr ; le GIE « Alex 2 Dev » est en cours de constitution.
 * Texte de travail, à faire relire avant toute fonction payante.
 */
const UPDATED = '14 octobre 2026';
const CONTACT = 'contact@alex2.fr';

function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="panel legal">
      <h1>{title}</h1>
      <p className="muted small">Dernière mise à jour : {UPDATED}</p>
      {children}
      <p className="muted small">
        Voir aussi : <Link to="/mentions-legales">mentions légales</Link> ·{' '}
        <Link to="/confidentialite">confidentialité</Link> · <Link to="/cgu">CGU</Link>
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
        Pixpedia est un projet non commercial coédité par Alexis Rodrigues Dos Reis et Alexandre
        Bouvy (Alex²), qui constitueront le GIE <strong>Alex 2 Dev</strong> (en cours de
        constitution).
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
      <h2>Projet non officiel</h2>
      <p>
        Pixpedia n’a aucun lien avec les éditeurs, studios et constructeurs cités. Les noms de jeux,
        marques et jaquettes appartiennent à leurs titulaires. Données des jeux fournies par{' '}
        <a href="https://www.igdb.com" target="_blank" rel="noreferrer">
          IGDB.com
        </a>
        . Tout ayant droit peut demander le retrait d’un contenu à <Mail /> ; la demande est traitée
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
      </ul>
      <h2>Finalités et base légale</h2>
      <p>
        Faire fonctionner ton compte et le jeu (exécution des CGU), protéger le service contre la
        triche et les abus (intérêt légitime), améliorer le jeu grâce à tes retours (intérêt
        légitime). Aucune publicité, aucune revente, aucun profilage.
      </p>
      <h2>Durée de conservation</h2>
      <p>
        Tant que ton compte existe. Quand tu le supprimes, tes données sont effacées immédiatement ;
        les sauvegardes qui les contiennent encore disparaissent au bout de 14 jours. Journaux
        techniques : 30 jours au plus.
      </p>
      <h2>Destinataires et sous-traitants</h2>
      <p>
        Les éditeurs seuls. Hébergement : serveur d’Alexandre Bouvy, en France. Envoi des emails :
        le serveur de messagerie de l’éditeur, qui reçoit seulement ton adresse et le message.
        Transit : Cloudflare (États-Unis, encadré par les clauses contractuelles types de la
        Commission européenne). IGDB ne reçoit aucune donnée te concernant. Discord reçoit ton
        pseudo, le nom de la carte et ton identifiant Discord (si tu l’as lié) quand un Hall of Fame
        est annoncé sur notre serveur, sauf si tu masques ton activité.
      </p>
      <h2>Cookies</h2>
      <p>
        Un seul cookie, indispensable : ta session de connexion. Quelques préférences d’affichage
        sont gardées dans ton navigateur. Aucun traceur publicitaire ni statistique, donc pas de
        bandeau.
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
        vidéo. Le jeu est en <strong>bêta fermée</strong> : il peut changer, être interrompu, et les
        collections peuvent être réinitialisées avant l’ouverture publique.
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
        <li>Aucun achat en argent réel n’existe pendant la bêta.</li>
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
        modérateur. Noms, marques et jaquettes appartiennent à leurs titulaires ; Pixpedia est un
        projet non officiel.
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
