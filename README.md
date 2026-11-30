# Pragmatias Blog

Blog technique bilingue (FR / EN) publié sous le pseudonyme **pragmatias** : data engineering (Databricks, Spark, Azure), outils de développement et auto-hébergement. Le site est généré avec [Hugo](https://gohugo.io/) et un thème maison (`themes/pragmatias`). Licence : [WTFPL](LICENSE).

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
content/{fr,en}/
  blog/<domaine>/                  Articles
  carnet/<sous-dossier>/           Notes personnelles (le Carnet)
  categories/<domaine>/_index.md   Une page par domaine (titre affiché sur les cartes et le menu)
  series/<série>/_index.md         Une page par série
  about.md                         Page « À propos » (entrée de menu déclarée dans son front matter)
  recherche.md                     Page de recherche
archetypes/blog.md                 Modèle de nouvel article
themes/pragmatias/
  layouts/                         Gabarits Hugo (partials/section-overview.html : page commune Blog / Articles / Carnet)
  assets/css/pragmatias.css        Styles et thèmes de couleur (variables CSS)
  assets/js/main.js                JavaScript du thème
  i18n/{fr,en}.toml                Libellés traduits
postcss.config.js                  PurgeCSS en production
.github/workflows/main.yml         Build et déploiement
```

## Écrire un contenu

Créer un fichier dans `content/fr/blog/<domaine>/` (article) ou `content/fr/carnet/<sous-dossier>/` (note), avec le même nom dans `content/en/` pour la version anglaise. Le modèle `archetypes/blog.md` donne le front matter :

```yaml
categories : ["Databricks"]   # le domaine ; une page content/<langue>/categories/<domaine>/_index.md doit exister
Tags : ["delta", "unity-catalog"]
series : ["Unity Catalog"]    # optionnel, avec series_order : 1, 2, 3...
tldr : ""                     # optionnel : résumé affiché dans les listes
date : 2026-01-01
lastmod : 2026-01-01          # sert au tri du menu de gauche et à l'avertissement « article de plus de 2 ans »
toc: true
```

Les articles de blog et les notes du Carnet partagent le même gabarit (type `blog`, `cascade` dans `content/<langue>/carnet/_index.md`). Les adresses des articles restent de la forme `/AAAA/MM/JJ/titre/`.

## Navigation du site

- Menu du haut : Blog (articles et notes), Articles, Carnet, Tags, Archives, À propos. L'entrée active est calculée depuis l'URL (`partials/header.html`).
- Menu de gauche (≥ 992 px) : contextuel (Articles, Carnet ou les deux), classé par domaine puis par date de dernière mise à jour décroissante.
- Cartes de domaines et de séries au-dessus de la liste ; cliquer sur un domaine ou une série filtre la page, cliquer sur la carte active revient en arrière.
- Archives : filtrées côté client via l'ancre de l'URL (`#c-<domaine>` ou `#s-<série>`).
- Recherche : Ctrl+K ou loupe.

## Points d'attention

- Fins de ligne CRLF dans `config.toml`, `i18n/*.toml`, `pragmatias.css` et `main.js` : les conserver à l'édition.
- PurgeCSS retire le CSS absent de `hugo_stats.json` : les classes ajoutées par JavaScript sont protégées dans `postcss.config.js` (préfixe `prag-` notamment).
- Séparateur d'affichage : « - » (jamais « · »).
- Ne sont pas versionnés : `public/`, `node_modules/`, `hugo_stats.json`, `static/pagefind/`.
- Le blog est sous pseudonyme : aucun nom, photo ni employeur dans le contenu ou la configuration. Contact : `contact@pragmatias.fr`, GitHub `pragmatias`.
