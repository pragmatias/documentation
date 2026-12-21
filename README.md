# Pragmatias Blog

Blog technique bilingue (FR / EN) publié sous le pseudonyme **pragmatias** : data architecture, data engineering, outils de développement et auto-hébergement. Le site est généré avec [Hugo](https://gohugo.io/) et un thème maison (`themes/pragmatias`). Licences : code sous [MIT](LICENSE), contenus de `content/` (articles, notes et leurs extraits de code) sous [CC0 1.0](content/LICENSE).

Adresse : <https://www.pragmatias.fr>

## Dépendances

### Pour construire le site

| Dépendance | Version | Rôle |
|---|---|---|
| Hugo (édition standard) | 0.170.1 (fixée dans le workflow) | Génère le site. L'édition Extended n'est pas nécessaire. |
| Node.js | 24 | Exécute PostCSS et Pagefind. |
| `postcss`, `postcss-cli` | ^8.5.6, ^11.0.1 | Appelés par Hugo en production pour traiter le CSS. |
| `@fullhuman/postcss-purgecss` | ^7.0.2 | Supprime le CSS inutilisé (voir `postcss.config.js`). |
| `pagefind` | ^1.3.0 | Construit l'index de recherche à partir du HTML généré. |

Les paquets npm sont déclarés dans `package.json` : `npm install` suffit.

### Embarquées dans le dépôt (rien à installer)

- Bootstrap 5 (CSS et JS) : `themes/pragmatias/assets/vendor/bootstrap`.
- Polices Open Sans et Hack : `themes/pragmatias/static/fonts` (aucun appel à Google Fonts).
- JavaScript du thème (sommaire, thème de couleur, blocs de code, recherche, rangées de cartes, filtre des archives) : `themes/pragmatias/assets/js/main.js`.
- L'interface de recherche Pagefind est servie depuis `/pagefind/` sur le même domaine.

Aucune ressource externe n'est chargée à la lecture des pages (ni CDN, ni police distante, ni traceur).

### Intégration continue et déploiement

Workflow : `.github/workflows/main.yml`, déclenché par un push ou une pull request sur `master`, ou manuellement.

- Actions GitHub : `actions/checkout@v4`, `peaceiris/actions-hugo@v3`, `actions/setup-node@v4`, `peaceiris/actions-gh-pages@v4`.
- Secret du dépôt : `PERSONAL_TOKEN` (pousse vers `pragmatias/pragmatias.github.io`).
- Domaine : `www.pragmatias.fr` (le fichier `CNAME` est écrit à la fin du build).

Étapes : installation de Hugo et Node, `npm install`, nettoyage de `public`, `hugo --minify --panicOnWarning`, `npx pagefind --site public`, écriture du `CNAME`, déploiement.

## Commandes

```bash
# Installer les outils CSS et la recherche
npm install

# Développement, sans recherche
hugo server -D

# Développement avec recherche : l'index Pagefind est généré dans static/pagefind (ignoré par Git)
hugo --environment development --cleanDestinationDir
npx pagefind --site public --output-path static/pagefind
hugo server

# Production (identique à la CI)
rm -rf public
hugo --minify --panicOnWarning
npx pagefind --site public
```

`--panicOnWarning` fait échouer le build au moindre avertissement Hugo : corriger l'avertissement plutôt que de retirer l'option.

## Structure du dépôt

```
config/_default/config.toml        Configuration Hugo (langues, menu principal, permaliens, taxonomies)
content/LICENSE                    Licence CC0 1.0 des contenus (hors des contentDir : non publiée)
content/{fr,en}/
  blog/<domaine>/                  Articles
  carnet/<sous-dossier>/           Notes personnelles (le Carnet)
  categories/<domaine>/_index.md   Une page par domaine (titre affiché sur les cartes et le menu)
  series/<série>/_index.md         Une page par série
  about.md                         Page « À propos » (liens dans le menu principal et le pied de page)
  projets.md                       Page « Projets » : titre et introduction (les projets sont dans data/projets.yaml)
  recherche.md                     Page de recherche
archetypes/blog.md                 Modèle de nouvel article
data/projets.yaml                  Liste fermée des dépôts affichés sur la page Projets
themes/pragmatias/
  layouts/                         Gabarits Hugo (partials/section-overview.html : page commune Blog / Articles / Carnet ;
                                   _default/projets.html : page Projets)
  assets/css/pragmatias.css        Styles et thèmes de couleur (variables CSS)
  assets/js/main.js                JavaScript du thème
  i18n/{fr,en}.toml                Libellés traduits
postcss.config.js                  PurgeCSS en production
.github/workflows/main.yml         Build et déploiement
```

## Écrire un contenu

Tout contenu existe en deux versions : `content/fr/...` et `content/en/...`, avec le même chemin et le même nom de fichier. Les liens de changement de langue en dépendent.

### Exclusion d'un contenu de l'indexaction

Pour exclure un contenu de l'indexation, il faut ajoutez ces lignes dans son front matter :
```yaml
noindex: true
sitemap:
  disable: true
```

### Ajouter un article

1. Créer le fichier `content/<langue>/blog/<domaine>/nom_article.md`, par exemple avec `./hugo new --kind blog content/fr/blog/spark/nom_article.md` (le modèle `archetypes/blog.md` pré-remplit le front matter).
2. Renseigner le front matter :

```yaml
title : "Titre de l'article"
categories : ["Databricks"]   # le domaine : une seule valeur, voir « Ajouter un domaine »
Tags : ["delta", "unity-catalog"]
series : ["Unity Catalog"]    # optionnel, voir « Ajouter une série »
series_order : 1              # obligatoire si series est renseigné : 1, 2, 3...
tldr : ""                     # optionnel : résumé affiché dans les listes
date : 2026-01-01
lastmod : 2026-01-01          # sert au tri du menu de gauche et à l'avertissement « article de plus de 2 ans »
draft : false                 # true : visible seulement avec ./hugo server -D
toc: true
```

3. Écrire une première phrase d'introduction, puis `<!--more-->` : tout ce qui précède sert de résumé dans les listes.
4. Créer la version anglaise au même chemin dans `content/en/`.

L'adresse de l'article est calculée depuis la date : `/AAAA/MM/JJ/titre/`.

### Ajouter une note du Carnet

Même démarche et même front matter, dans `content/<langue>/carnet/<sous-dossier>/nom_note.md`. Les sous-dossiers (`technique`, `web`, ...) ne sont qu'un rangement : un nouveau sous-dossier ne demande aucun autre fichier. Le Carnet utilise les mêmes gabarits que le blog (type `blog`, `cascade` dans `content/<langue>/carnet/_index.md`).

### Ajouter un domaine (catégorie)

1. Choisir le nom, par exemple « Data Quality ». Le dossier se nomme comme le nom en minuscules, espaces remplacés par `-` : `data-quality`.
2. Créer `content/fr/categories/data-quality/_index.md` et `content/en/categories/data-quality/_index.md` :

```yaml
---
title: "Data Quality"
description: "Phrase courte affichée sous le titre de la page du domaine."
---
```

3. Utiliser ce nom dans les articles : `categories : ["Data Quality"]`. Sans `_index.md`, la page du domaine existe quand même, mais avec le terme brut comme titre et sans description.
4. Ranger les articles dans `content/<langue>/blog/data-quality/` (facultatif, mais cohérent avec l'existant).

Le domaine apparaît dans les cartes et le menu de gauche dès qu'il a au moins un article (ou une note) dans la section affichée.

### Ajouter une série

1. Choisir le nom, par exemple « Spark 4 ». Le dossier : `spark-4`.
2. Créer `content/fr/series/spark-4/_index.md` et `content/en/series/spark-4/_index.md` :

```yaml
---
title: "Spark 4 : les nouveautés"
description: "Résumé de la série affiché sur la carte et sur la page de la série."
---
```

3. Dans chaque article de la série : `series : ["Spark 4"]` et `series_order : N` (1, 2, 3...), avec le même nom en FR et en EN.
4. L'encadré de navigation de la série (liste des parties, précédent / suivant) et la pastille « Série - N/total » sont générés automatiquement.

Un article appartient à un seul domaine et à une seule série. Les cartes de séries s'affichent dans la section Articles, sous les domaines.

### Ajouter un projet

La page Projets (`/projets/`, `/en/projets/`) présente une liste fermée de dépôts GitHub ou GitLab. Seuls les dépôts déclarés dans `data/projets.yaml` apparaissent. La page les range en deux sections, « En cours » puis « Archivés » (champ `archived`), chacune dans l'ordre du fichier. Chaque projet est une carte horizontale : nom et description à gauche, stack et lien vers le dépôt à droite (empilés sous 768 px). Les données sont saisies à la main : aucun appel aux API GitHub ou GitLab, le build reste hors ligne et reproductible.

Pour ajouter un projet, ajouter un bloc à `data/projets.yaml` (aucun gabarit à modifier) :

```yaml
- name: mon-projet                          # obligatoire : titre de la carte
  url: https://gitlab.com/pragmatias/mon-projet   # obligatoire
  description:                              # obligatoire : une phrase par langue
    fr: "Ce que fait le projet."
    en: "What the project does."
  stack: ["Python", "Spark"]                # optionnel : affiché « Python - Spark »
  archived: 2022                            # optionnel : section « Archivés », carte atténuée ; true, ou l'année d'archivage (affichée « Archivé en 2022 »)
  forge: gitlab                             # optionnel : github ou gitlab
```

- **Forge** : sans `forge`, elle est déduite de l'URL (un hôte qui contient `gitlab` donne GitLab, tout le reste donne GitHub). Renseigner `forge` pour une instance dont le nom ne contient pas `gitlab`.
- **Sections** : une section sans projet n'est pas affichée.
- **Contrôles au build** : un `name`, une `url` ou une description (`fr` ou `en`) manquant, ou une `forge` inconnue, fait échouer le build avec un message qui désigne le projet.
- Le texte d'introduction se modifie dans `content/{fr,en}/projets.md`. La page produit aussi des données structurées (`CollectionPage` de `SoftwareSourceCode`, voir `partials/schema-jsonld.html`).

### Remarques, astuces et avertissements

Une citation Markdown (`>`) devient un encadré typé quand sa première ligne indique le type, avec la syntaxe « alertes » (identique à GitHub) :

```markdown
> [!NOTE]
> Une remarque ou une information complémentaire.
```

| Type | Titre affiché (FR / EN) | Couleur | Usage |
|---|---|---|---|
| `[!NOTE]` | Note / Note | accent du thème | remarque, information |
| `[!TIP]` | Astuce / Tip | accent du thème | bonne pratique, astuce |
| `[!IMPORTANT]` | Important / Important | ambre | à ne pas manquer |
| `[!WARNING]` | Attention / Warning | ambre | risque de comportement inattendu |
| `[!CAUTION]` | Danger / Caution | rouge | perte de données, action irréversible |

Le titre est traduit selon la langue de la page. Un encadré peut contenir plusieurs paragraphes, des listes ou du code. Compatibilité avec les anciens articles : une citation qui commence par `Note :`, `Remarque :` (encadré Note) ou `Attention :`, `Avertissement :`, `Warning :` (encadré Attention), avec ou sans gras ou italique, est reconnue automatiquement, et ce libellé est remplacé par le titre de l'encadré. Une citation sans type reste un simple filet discret. Le gabarit est `themes/pragmatias/layouts/_default/_markup/render-blockquote.html`, les styles sont dans `pragmatias.css` (`.prag-callout`).

### Tags

Libres : aucune page à créer, il suffit de les écrire dans `Tags : [...]`. Garder la même casse et la même graphie d'un article à l'autre (`delta` et `Delta` seraient deux tags). La liste est sur la page `/tags/` (lien dans le pied de page).

### Avant de publier

- `draft : false`, `date` et `lastmod` renseignés.
- Les `_index.md` du domaine et de la série existent en FR et en EN.
- `./hugo --panicOnWarning` s'exécute sans avertissement.
- Contrôle visuel avec `./hugo server` (ajouter `-D` pour voir les brouillons) : carte du domaine, encadré de série, page du tag.

## Navigation du site

- Menu du haut : Blog (articles et notes), Articles, Carnet, Archives, Projets, À propos. Pied de page : Tags, À propos. L'entrée active est calculée depuis l'URL (`partials/header.html`).
- Menu de gauche (≥ 992 px) : contextuel (Articles, Carnet ou les deux), classé par domaine puis par date de dernière mise à jour décroissante.
- Cartes de domaines et de séries au-dessus de la liste ; cliquer sur un domaine ou une série filtre la page, cliquer sur la carte active revient en arrière.
- Archives : filtrées côté client via l'ancre de l'URL (`#c-<domaine>` ou `#s-<série>`).
- Recherche : Ctrl+K ou loupe.

## Points d'attention

- Données (`data/`) : utiliser `hugo.Data`, pas `site.Data` (obsolète depuis Hugo 0.156, l'avertissement fait échouer le build strict).
- PurgeCSS retire le CSS absent de `hugo_stats.json` : les classes ajoutées par JavaScript sont protégées dans `postcss.config.js` (préfixe `prag-` notamment).
- Tester le feedxml avec `https://validator.w3.org/feed/`
- Tester le HTML avec `https://validator.w3.org/nu/`
