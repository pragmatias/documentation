---
Categories : ["Data"]
Tags : ["Couche sémantique","Gouvernance","OpenMetadata","Ontologie","Cube"]
series : ["Couche Semantique 2026"]
series_order : 3
title : "Couche sémantique 2026 (3/5) : Gouverner la définition"
date : 2026-12-21
draft : true
toc: true
---

Cette série en cinq parties fait le point, à fin 2026, sur la couche sémantique dans une plateforme de données : où placer la définition d'un indicateur, comment l'écrire une seule fois, la gouverner, l'ouvrir aux agents IA et choisir un outil.


Dans cette partie, nous allons suivre une définition d'indicateur au-delà de son calcul : qui peut la lire et dans quelle coupe, où elle est documentée, comment elle se relie aux contrats que l'entreprise écrit ailleurs, et ce qui se passe quand elle change. Nous verrons où écrire une règle d'accès (dans la base, dans l'outil de BI ou dans la couche sémantique), ce qu'un catalogue ingère sans rien calculer, et ce qu'une ontologie ajoute à un schéma en étoile.
Nous verrons aussi, dans le lab, la même règle d'accès portée par PostgreSQL puis par Cube, et lue par Superset, Metabase et un agent. Suivront l'ingestion de dbt dans OpenMetadata, la projection de la couche dans RDF (le modèle de données en triplets du W3C), interrogée en SPARQL (son langage de requête), et le passage du "client actif" d'une commande sur 30 jours à au moins deux commandes d'achat sur 90 jours, avec le compte des fichiers à rouvrir.

<!--more-->

Le lab de cette partie reprend la gold PostgreSQL 19 et le modèle Cube des parties 1 et 2, et y ajoute la gouvernance : OpenMetadata 2.1.1 pour le catalogue, Oxigraph 0.5.13, une base de données de triplets RDF, pour l'ontologie, DBHub 2.1.0 pour l'accès d'un agent à la base. OpenMetadata est lourd : sa documentation demande au moins 6 Go de mémoire, et le lab arrête les outils de BI avant de le démarrer.

> [!warning]
> Cette série reflète mes connaissances du sujet à fin 2026. Elle peut contenir des imprécisions, et des évolutions récentes (versions, statuts, prix) peuvent m'avoir échappé.

# Comprendre

## La problématique

Une définition d'indicateur ne se limite pas à un calcul. Quatre questions la suivent partout où elle va.

1. **Qui peut la lire, et dans quelle coupe** : Un responsable France ne doit voir que la France, et ni le coût unitaire ni l'adresse électronique.
2. **Où est-elle documentée** : Un propriétaire, un lignage, une description, que les analystes et les agents retrouvent.
3. **Comment se relie-t-elle à ce que l'entreprise écrit ailleurs** : Un contrat SLA fixe un plafond de remboursement, la donnée le respecte-t-elle ?
4. **Que se passe-t-il quand elle change** : Un "client actif" (une commande sur 30 jours) devient un "client actif" à au moins deux commandes d'achat sur 90 jours, combien de fichiers faut-il rouvrir ?

Ces questions n'ont pas la même réponse dans les deux scénarios de la partie 1. 
Dans le scénario A, chaque outil BI lit PostgreSQL et la règle s'écrit dans la base ou se recopie dans chaque outil. 
Dans le scénario B, tout passe par Cube, qui porte la règle et la politique d'accès.

## Où écrire la règle d'accès

Une règle d'accès répond à deux questions : **qui lit**, et **ce qu'il a le droit de voir**. 
Le "ce qu'il voit" prend trois formes, que l'on retrouve partout :
- **filtrer des lignes** : un responsable France ne voit que les commandes françaises (sécurité par ligne, *row-level security (RLS)*)
- **retirer des colonnes** : il ne voit pas le coût unitaire, qui révèle la marge
- **masquer une valeur** : il voit qu'une adresse électronique existe, sous une forme masquée, sans la lire en clair

Le "qui lit" est une identité : un rôle de base de données, un groupe, un utilisateur authentifié. Une règle n'est jamais meilleure que l'identité qu'elle reçoit. Cette même règle peut s'écrire à trois endroits, et chacun protège un périmètre différent.

### Dans la base

La règle est attachée aux tables : politiques par ligne, droits par colonne, vues qui masquent. Elle s'applique à tout ce qui se connecte, outil de BI, script, notebook ou agent, quel que soit le chemin.

Deux conditions la rendent effective :
1. Chaque outil doit se connecter avec l'identité du lecteur, ou au moins une connexion par rôle. Un compte de service unique qui voit tout annule la règle pour tous ceux qui passent par lui.
2. Les vues doivent s'exécuter avec les droits de celui qui les lit. Dans PostgreSQL, c'est l'option `security_invoker` : sans elle, une vue s'exécute avec les droits de son propriétaire et contourne la politique par ligne. Le piège existe dès qu'une vue, une table dérivée ou une extraction est créée par un compte plus large que son lecteur.

Les entrepôts ont le même mécanisme. Snowflake attache une politique d'accès par ligne (*row access policy*) à une table ou à une vue, à partir de l'édition Enterprise. Databricks applique les filtres de lignes et les masques de colonnes d'Unity Catalog au moment de la requête, mais ne les accepte pas sur une vue.

### Dans l'outil de BI

La règle est écrite dans l'outil, par jeu de données ou par groupe d'utilisateurs :
- Amazon Quick, par exemple, applique la sécurité par ligne au niveau du jeu de données. Elle ne protège que cet outil : la base reste lisible autrement, et chaque outil de plus demande une copie de la règle, à tenir à jour. 
- Cette fonction n'est pas toujours incluse : chez Metabase, la sécurité par ligne et par colonne est réservée aux offres Pro et Enterprise.

Même dans l'outil, la règle ne couvre pas toujours tous les lecteurs :
- Dans Power BI, la sécurité par ligne s'écrit en DAX, rôle par rôle, et ne s'applique qu'aux membres d'un espace de travail qui ont le rôle Viewer. Les rôles Admin, Member et Contributor n'y sont pas soumis. 
- Dans Looker, un `access_filter` se déclare Explore par Explore, et la documentation prévient qu'un Explore oublié laisse ses données sans restriction.

### Dans la couche sémantique

La règle est déclarée une fois, à côté des métriques, et la couche l'applique à ses interfaces. Le lab le vérifie pour l'API REST et l'API SQL. 
Dans Cube, une politique d'accès combine un filtre par ligne (`row_level`), une liste de membres visibles (`member_level`) et un masquage (`member_masking`). Le masquage est dans l'édition open source depuis la v1.6.23. 

La couche ne protège que ce qui passe par elle. Elle lit le plus souvent la base avec son propre compte, qui doit tout voir pour servir tous les groupes. 
Tout autre chemin vers la base doit donc être fermé.

### L'identité doit suivre la requête

Où que soit la règle, elle filtre selon l'identité qu'on lui présente. Quand un outil ou un agent s'intercale, la question devient : avec quels identifiants lit-il ? Les éditeurs ne répondent pas tous de la même façon. 
- Chez Databricks, le Genie One MCP applique les permissions Unity Catalog à chaque requête, alors que le Genie Agent MCP sépare deux identités : le calcul passe par les identifiants de l'auteur qui a configuré l'entrepôt SQL, les données restent filtrées par les permissions Unity Catalog de chaque utilisateur, et l'appel ne passe pas par Unity Gateway.
- Dans Cube, le groupe du lecteur vient d'un jeton JWT ou de la fonction `check_sql_auth` : la couche ne connaît que ce que l'application lui transmet. 
- Dans Power BI, une application intégrée qui s'authentifie par un principal de service ne transmet pas l'utilisateur : `USERPRINCIPALNAME()` y rend l'identifiant de l'application ou une chaîne vide, et l'identité du lecteur doit être passée explicitement (`EffectiveIdentity`) au moment où l'application génère le jeton. 
- L'agent de Microsoft Fabric interroge les sources avec les identifiants de l'utilisateur. 


Dans le lab, les connexions sont statiques et aucun fournisseur d'identité ne propage l'utilisateur final : l'identité est un rôle choisi à la connexion.

### Comparer les trois emplacements

Le schéma ci-dessous montre, pour les deux scénarios, où vit la règle et quelle identité circule à chaque étape.

```mermaid
flowchart LR
  subgraph A["Scénario A : la règle dans la base"]
    U1[Lecteur] --> S1[Outil de BI] & G1[Agent]
    S1 & G1 -- "rôle du lecteur" --> PG1[("Base<br/>RLS + vues security_invoker")]
  end
  subgraph B["Scénario B : la règle dans la couche"]
    U2[Lecteur] --> S2[Outil de BI] & G2[Agent]
    S2 & G2 -- "JWT : groupe du lecteur" --> C2["Cube<br/>access_policy"]
    C2 -- "compte cube_reader" --> PG2[("Base<br/>fermée aux autres chemins")]
  end
```

| Emplacement       | Protège                                                        | Ne protège pas                                                                            | Coût                                                               |
| ----------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Base              | les chemins qui s'y connectent avec l'identité de leur lecteur | les chemins qui se connectent avec un compte plus large que leur lecteur                  | une connexion par rôle ou une identité propagée, vues à surveiller |
| Outil de BI       | les lecteurs de cet outil                                      | la base, les autres outils, les agents. Selon l'outil, une partie de ses propres lecteurs | une copie de la règle par outil, souvent une offre payante         |
| Couche sémantique | tout ce qui passe par la couche                                | les accès directs à la base                                                               | une base fermée à tout autre chemin                                |

Les deux scénarios de la partie 1 suivent cette ligne de partage. 
- Dans le scénario A, chaque outil lit la base : la règle y vit, et chaque outil s'y connecte avec le rôle de son lecteur. 
- Dans le scénario B, tout passe par la couche : la règle y vit, et la base n'est ouverte qu'à elle. 

Rien n'interdit de combiner les deux, la couche pour la cohérence entre outils, la base en seconde barrière.

## Le catalogue de données (métier) : ce qu'il ingère, ce qu'il ne calcule pas

Un catalogue de données "métier" répond à des questions sur une métrique : qui en est propriétaire, d'où viennent ses données, qui a le droit de la voir, quel terme du glossaire la concerne. 
Il ne répond pas à "combien vaut le chiffre d'affaires net en France ce mois-ci" : cette valeur, seule la couche sémantique (ou l'outil qui réalise le calcul) la produit.

| Question                                             | Qui y répond                                                                         |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Combien vaut `net_revenue` en France en novembre ?   | la couche sémantique, qui exécute la définition                                      |
| Comment `net_revenue` est-elle définie, et par qui ? | le catalogue, qui en garde une copie décrite                                         |
| De quelles tables dépend-elle ?                      | le catalogue, par le lignage des tables qu'il ingère                                 |
| Qui a le droit de la lire ?                          | la couche sémantique ou la base, qui appliquent la règle. Le catalogue la documente |

```mermaid
flowchart LR
  D["dbt / Cube / LookML<br/>définition exécutable"] -- "requête" --> V["valeur calculée"]
  D -. "ingestion par lots" .-> K["Catalogue<br/>copie décrite : nom, expression,<br/>propriétaire, lignage, terme du glossaire"]
  K -. "documente" .-> R["règle d'accès<br/>(appliquée par la base ou la couche)"]
```

### La répartition des rôles

La répartition attendue :
- La couche sémantique garde la logique de calcul et sert la requête.
- Le catalogue ingère les définitions de métriques sans les recalculer et y rattache lignage, propriétaire et politique d'accès. 

Les éditeurs ne la découpent pas tous ainsi : 
- Collate (OpenMetadata) décrit le glossaire comme "une correspondance descriptive entre un terme et l'actif où il vit", et avertit que faire jouer au catalogue le rôle de la couche sémantique fait dériver le glossaire de la logique de la BI.
- Databricks, dont le catalogue Unity Catalog héberge aussi les metric views, place les métadonnées de gouvernance (propriétaire, certification, étiquettes, contrôles d'accès par ligne et par colonne) avec la couche sémantique. 

### Ce que les catalogues ingèrent

Un catalogue de données "métier" ne calcule pas une métrique : il en tient la fiche. De la couche sémantique, il reçoit un nom, une expression (la formule telle que la couche l'écrit) et des rattachements : tables, tableaux de bord, propriétaire, terme du glossaire.

Trois exemples de catalogues, en décembre 2026 : 

| Catalogue    | Ce qu'il lit ou modélise                                                                                                                   | Limite relevée                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| OpenMetadata | les métriques déclarées dans Looker, Snowflake (Semantic Views) et Databricks (metric views d'Unity Catalog), rangées comme entités Metric | ingestion des métriques désactivée par défaut, aucun connecteur Cube ou MetricFlow dans la liste des connecteurs 2.1.x |
| DataHub      | depuis dbt, un modèle sémantique par projet et une métrique par mesure                                                                     | seul dbt Core fournit les métriques, dbt Cloud ne les expose pas dans son API Discovery       |
| Collibra     | un modèle de données logique (entités, attributs) relié aux termes métier et aux mesures                                                   | consomme des [Collibra Units](https://docs.collibra.com/platform/admin/collibra-settings/users-and-subscriptions-settings-page/about-collibra-units-cus) (crédits décomptés à l'usage), la documentation n'indique pas si cette fonction est en GA ou en préversion                                            |

Trois constats valent pour l'ensemble des catalogues de données (métier) :
1. **Il décrit, il ne calcule pas** : Son glossaire consigne la règle de calcul et le propriétaire d'une métrique, et relie celle-ci aux actifs qui l'implémentent. Le mot "couche sémantique" y désigne un glossaire (Actian parle de "shared semantic layer") ou un modèle logique (Collibra), pas la couche qui exécute le calcul.
2. **Il ne lit que certaines couches** : Chaque catalogue ingère un nombre limité de sources (connecteurs), rarement toutes.
3. **Sa copie a du retard** : La synchronisation entre la couche sémantique et le catalogue est souvent asynchrone (programmée et par lots). Quand une définition change dans la couche, le catalogue ne l'apprend qu'à la prochaine ingestion. Entre-temps, il décrit l'ancienne version.

**Un cas à part : Databricks** :
- Unity Catalog n'est pas officiellement un catalogue de données "métier" mais l'ajout de fonctionnalités le rend de plus en plus capable d'avoir la vision technique et métier.
- Unity Catalog ne copie pas la définition, il l'héberge : les metric views vivent dans le catalogue, avec leur propriétaire, leur certification, leurs étiquettes et les contrôles d'accès. 
- Le décalage du troisième constat n'existe donc pas entre la couche sémantique et le catalogue de données, mais il reste pour un catalogue tiers (OpenMetadata, Collibra) qui lit ces metric views. 

Le lab utilise OpenMetadata qui n'a pas de connecteur Cube : son catalogue ingère la gold produite par dbt, et la métrique y est créée par l'API (démo 3.3).

## Du schéma en étoile à l'ontologie

Le schéma en étoile de la gold dit quelles tables existent et comment elles se joignent. 
Deux faits dont cette partie a besoin lui échappent :
- Le premier : le panier moyen net `aov_net`, défini dans le cube `orders`, dépend des paiements, mais cette dépendance n'est écrite que dans sa formule Cube (`1.0 * {payments.net_revenue} / NULLIF({net_order_count}, 0)`), que ni le schéma ni le catalogue ne lisent. 
- Le second : le plafond de remboursement partiel d'un client SLA-4H est écrit, à l'article 2 de son contrat ("ne peut pas dépasser 10 % du revenu brut articles de cette commande"). La gold ne porte que le code `sla_code`.

Une ontologie donne à ces faits la même forme qu'à la donnée : des triplets *sujet, prédicat, objet*, comme "`aov_net` dépend de `net_revenue`" ou "le contrat SLA-4H plafonne le remboursement à 0,10". 
Une seule requête peut alors les croiser avec les montants des commandes. 

Dans le lab (démos 3.4 et 3.5), le gain tient à trois correspondances :

| Hors de la donnée                         | Dans l'ontologie du lab                   | Ce que cela permet                                     |
| ----------------------------------------- | ----------------------------------------- | ------------------------------------------------------ |
| une mesure du modèle Cube                 | un individu de `s:Metric`                 | interroger les métriques comme de la donnée            |
| une référence `{membre}` dans une formule | un lien `s:dependsOn`                     | suivre les dépendances indirectes par un chemin SPARQL |
| l'article 2 d'un contrat                  | un `s:Contract` avec `s:partialRefundCap` | comparer la règle aux montants                         |

```mermaid
flowchart LR
  AOV["aov_net<br/>(s:Metric)"] -- "s:dependsOn" --> NR["net_revenue<br/>(s:Metric)"]
  NR -- "s:definedIn" --> CP["payments<br/>(s:Cube)"]
  O["une commande<br/>(s:Order)"] -- "s:customerSla" --> L(["SLA-4H"])
  K["contrat SLA-4H<br/>(s:Contract)"] -- "s:slaCode" --> L
  K -- "s:partialRefundCap" --> CAP(["0,10"])
```

À gauche, une dépendance qui n'était écrite que dans une formule.
À droite, une règle qui n'était écrite que dans un contrat. 
La commande et le contrat se rejoignent par le code SLA, et une requête compare le remboursement de la commande au plafond.

Le SQL répondrait aussi, avec une table des plafonds et une requête récursive sur une table de dépendances. 
L'ontologie apporte un vocabulaire déclaré une fois, à côté de la donnée, que l'humain, le catalogue et l'agent lisent de la même façon.

### OWL, SKOS et le monde ouvert

Pour le W3C, une ontologie est un vocabulaire formalisé de termes propre à un domaine. 
OWL 2 y décrit classes, propriétés, individus et valeurs. 
SKOS, l'autre standard, relie des termes (synonymes, plus large, plus étroit, collection ordonnée) sans être un langage formel de représentation des connaissances. 
SKOS convient donc au glossaire, OWL à ce qui se calcule ou se vérifie : `aov_net` se calcule à partir de `net_revenue`, ce qui en fait une dépendance (`s:dependsOn`). Un `skos:broader` ferait à tort de `net_revenue` un terme plus large qu'`aov_net`. 
Le lab n'écrit que la partie OWL.

Piège pour qui vient du relationnel : OWL suppose un "monde ouvert", où ce qui n'est pas écrit est inconnu et non faux. Si un contrat ne porte aucun plafond de remboursement (`s:partialRefundCap`), une ontologie n'en conclut pas qu'il n'en a pas, et ne rejette rien, là où une contrainte `NOT NULL` refuserait la ligne. 

Vérifier la donnée contre une règle demande une requête explicite (démo 3.5, Question 2) ou une validation SHACL (Shapes Constraint Language), qu'OpenMetadata expose parmi ses outils de graphe.

### Ce que proposent les éditeurs, à fin 2026

- **OpenMetadata** fait d'un glossaire une `owl:Ontology` et un `skos:ConceptScheme`, d'un terme une `owl:Class` et un `skos:Concept`. 
    - Son graphe RDF, une copie du catalogue dans Apache Jena Fuseki interrogeable en SPARQL, est en bêta et désactivé par défaut. Sans lui, quatre de ses cinq outils MCP de graphe disparaissent.
    - La validation SHACL reste réservée aux administrateurs, alors que les requêtes SPARQL s'ouvrent à tout compte, agents compris, qui détient la permission `ExecuteSparqlQuery`.
- **DataHub** décrit son glossaire en hiérarchies de termes : `Is-A` pour "est un type de", `Has-A` pour "est composé de". Il distingue deux rôles : la couche sémantique porte le calcul, l'ontologie porte le sens des objets, c'est-à-dire ce qu'ils sont.
- **NVIDIA Auto-Ontology** (Apache 2.0, présentée le 2026-10-21, [dépôt](https://github.com/NVIDIA/auto-ontology)) génère un brouillon depuis les métadonnées, que des personnes testent et certifient avant qu'il serve à répondre.
- **Apache Ossie** se présente comme "an open specification for both semantic layer and ontology".

Aucune de ces solutions n'est testée dans le lab.

# Expérimenter

Cette section rejoue les idées de la section "Comprendre" sur le jeu de données fictif de la série. 
Le code source est dans le dépôt Git [cslab2026](https://github.com/pragmatias/cslab2026).


## Les briques de cette partie

Les briques du lab : 
- `postgres:19.0-alpine` (512 Mo)
- dbt-core 1.12.8
- dbt-postgres 1.11.0
- `cubejs/cube:v1.8.37`
- Superset 6.1.0
- Metabase v0.65.8
- DBHub 2.1.0
- OpenMetadata 2.1.1 (avec Elasticsearch 9.3.0 et MySQL)
- Oxigraph 0.5.13
- Python 3.12.16.
 
> [!Tip]
> OpenMetadata demande environ 6 Go : le lab arrête les outils de BI avant de le démarrer. 


## Préparer le lab

Cette partie part de l'entrepôt de la partie 1 : `./demo.sh setup`, à relancer après un `./demo.sh reset`. 

Commandes :
```bash
# 1. Créer le fichier .env (mots de passe du lab) et les dossiers
sh ./init_dirs.sh

# 2. Construire les images des profils data, semantic, bi-superset, bi-metabase et bi-streamlit
docker compose --profile data --profile semantic --profile bi-superset --profile bi-metabase --profile bi-streamlit build

# 3. Démarrer PostgreSQL, l'entrepôt
docker compose up -d --wait postgres

# 4. Générer le jeu de données, le charger dans raw, construire silver et gold (dbt build)
docker compose --profile data run --rm dbt-pipeline
```

Les démos 3.1 et 3.2 démarrent leurs services à leur étape 1 : 
- Cube, Streamlit et DBHub pour la démo 3.1
- Cube, Superset, Metabase et Streamlit pour la démo 3.2, qui déclare aussi les bases dans Metabase. 

Les démos 3.3 à 3.5 nécessitent le profil `governance`, préparé à la section suivante.

### Préparer la gouvernance

OpenMetadata demande environ 6 Go de mémoire.
`./demo.sh governance --run` arrête donc d'abord les outils de BI, les serveurs MCP et les services de la démo 2.3, puis démarre OpenMetadata et Oxigraph.
Cube reste démarré, car la démo 3.5 l'interroge. 
Il ingère ensuite la base et les artefacts dbt dans OpenMetadata, puis charge l'ontologie et la projection dans Oxigraph.

**Fiche** (`./demo.sh governance`) :
- Rôle : arrêter les outils de BI, démarrer le catalogue et le graphe, ingérer PostgreSQL et dbt dans OpenMetadata, projeter le modèle Cube et les contrats dans Oxigraph 
- Prérequis : `./demo.sh setup`, environ 6 Go de mémoire libre pour OpenMetadata
- Services : `postgres`, `cube`, `om-mysql`, `om-elasticsearch`, `om-server`, `oxigraph` 
- Accès : OpenMetadata (http://localhost:8585, `admin@cslab.org` / `admin`), Oxigraph (SPARQL : http://localhost:7878/query)
- Sorties : `output/demo_3_3_ingestion_runs.json`, `output/demo_3_3_ingest_postgres.log`, `output/demo_3_3_ingest_dbt.log`, `output/demos/governance.log`

Commandes :
```bash
# 1. Arrêter les outils de BI et les serveurs MCP (sans effet s'ils ne tournent pas) : OpenMetadata a besoin de leur mémoire
docker compose --profile semantic --profile semantic-preagg --profile bi-superset --profile bi-metabase --profile bi-streamlit --profile mcp-postgres --profile mcp-cube --profile mcp-contracts stop superset metabase streamlit dbhub mcp-cube mcp-contracts cube-preagg cube-rollup-only cubestore

# 2. Démarrer Cube (la Démo 3.5 l'interroge), puis OpenMetadata et Oxigraph
docker compose --profile semantic up -d --wait cube
docker compose --profile governance up -d --wait om-server oxigraph

# 3. Ingérer la base puis les artefacts dbt dans OpenMetadata (code de sortie de chaque ingestion)
docker compose --profile governance-run run --rm om-ingest

# 4. Charger l'ontologie et projeter le modèle Cube, les contrats et les remboursements partiels dans Oxigraph
docker compose --profile governance-run run --rm --no-deps --entrypoint python om-ingest /lab/governance/sync_to_oxigraph.py
```

Résultat de la commande n°1 :
```console
$ docker compose --profile semantic --profile semantic-preagg --profile bi-superset --profile bi-metabase --profile bi-streamlit --profile mcp-postgres --profile mcp-cube --profile mcp-contracts stop superset metabase streamlit dbhub mcp-cube mcp-contracts cube-preagg cube-rollup-only cubestore
 Container cslab-metabase-1 Stopping 
 Container cslab-superset-1 Stopping 
 Container cslab-streamlit-1 Stopping 
 Container cslab-dbhub-1 Stopping 
 Container cslab-streamlit-1 Stopped 
 Container cslab-superset-1 Stopped 
 Container cslab-metabase-1 Stopped 
 Container cslab-dbhub-1 Stopped 
```

Résultat de la commande n°2 :
```console
$ docker compose --profile semantic up -d --wait cube
 Container cslab-cube-1 Running 
 Container cslab-postgres-1 Running 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-postgres-1 Waiting 
 Container cslab-cube-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-cube-1 Healthy 
$ docker compose --profile governance up -d --wait om-server oxigraph
 Volume cslab_oxigraph-data Creating 
 Container cslab-om-mysql-1 Creating 
 Container cslab-om-elasticsearch-1 Creating 
 Volume cslab_oxigraph-data Created 
 Container cslab-oxigraph-1 Creating 
 Container cslab-om-elasticsearch-1 Created 
 Container cslab-om-mysql-1 Created 
 Container cslab-om-migrate-1 Creating 
 Container cslab-oxigraph-1 Created 
 Container cslab-om-migrate-1 Created 
 Container cslab-om-server-1 Creating 
 Container cslab-om-server-1 Created 
[…]
 Container cslab-oxigraph-1 Healthy 
 Container cslab-om-mysql-1 Healthy 
 Container cslab-om-elasticsearch-1 Healthy 
 Container cslab-om-server-1 Healthy 
```

Résultat de la commande n°3 :
```console
$ docker compose --profile governance-run run --rm om-ingest
 Container cslab-om-ingest-run-9aab1d24d907 Creating 
 Container cslab-om-ingest-run-9aab1d24d907 Created 
{"postgres": 0,"dbt": 0}
```

Résultat de la commande n°4 :
```console
$ docker compose --profile governance-run run --rm --no-deps --entrypoint python om-ingest /lab/governance/sync_to_oxigraph.py
 Container cslab-om-ingest-run-db4efa5b55d6 Creating 
 Container cslab-om-ingest-run-db4efa5b55d6 Created 
cube: 60 triples
contract: 9 triples
order: 60000 triples
```

Les deux ingestions sortent avec le code 0. 
La projection charge 60 triplets du modèle Cube, 9 des contrats et 60 000 des commandes.
Les démos 3.3 à 3.5 les commentent.

### Rejouer une démo, la valider

- `./demo.sh 3.1` affiche la fiche d'une démo.
- `./demo.sh 3.1 --run` exécute ses commandes et garde leur sortie dans `output/demos/demo_3_1.log`. 
- `./validate.sh 3.1` repart de zéro (le volume PostgreSQL est supprimé), démarre seulement les services des tests de la démo et les lance. Pour les démos 3.3 à 3.5, il enchaîne lui-même la gouvernance. Lancez-le après vos manipulations. 
- `./validate.sh 3` valide toute la partie.

## Démo 3.1 : Où écrire la règle d'accès

Le manager FR ne doit lire que les données de la France, sans le coût unitaire, avec l'adresse électronique masquée. 
Cette démo écrit cette règle à deux endroits, dans PostgreSQL (scénario A) puis dans Cube (scénario B), et vérifie ce que chaque chemin rend au même profil. 
Elle ajoute un agent qui lit la base par un serveur MCP, DBHub, pour mesurer ce que vaut son mode lecture seule.

**Fiche** (`./demo.sh 3.1`) :
- Question : Le profil manager FR ne voit-il que la France, sans le coût unitaire et avec l'e-mail masqué, quand la règle est dans PostgreSQL (scénario A) puis dans Cube (scénario B) ? Le garde-fou readonly de DBHub suffit-il à empêcher une écriture ?
- Prérequis : `./demo.sh setup`, étapes 1 à 4 (l'entrepôt) ; `curl` et `jq` 
- Services : `postgres`, `cube`, `streamlit`, `dbhub`
- Accès : PostgreSQL (`localhost:5432`, base `warehouse`, `role_manager_fr` ou `role_global`, mots de passe dans `.env`), Cube (API REST : `localhost:4000`, jeton JWT `global` ou `manager_fr` signé par le conteneur de tests), DBHub (MCP sur HTTP : http://localhost:8080/mcp, outils `execute_sql_gold_ro` (garde-fou actif) et `execute_sql_gold_open` (garde-fou coupé)), Streamlit (http://localhost:8501, profil `global` ou `manager_fr` dans la barre latérale)
- Sorties : `output/demo_3_1_rls_postgres.json`, `output/demo_3_1_access_policy.json`, `output/demo_3_1_dbhub_readonly.json`, `output/demo_3_1_streamlit_profiles.json`
- Validation : `./validate.sh 3.1`

### Le protocole

**Scénario A : la base porte la règle.** 
Le lab crée quatre rôles de connexion, tous `NOSUPERUSER NOBYPASSRLS`, pour que la politique s'applique à chacun.


Extrait du fichier `postgres/init/01_init_dbs_and_roles.sh` :
```sql
CREATE ROLE dbt_owner       LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${DBT_PASSWORD}';
CREATE ROLE role_global     LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${PG_GLOBAL_PASSWORD}';
CREATE ROLE role_manager_fr LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${PG_MANAGER_FR_PASSWORD}';
CREATE ROLE cube_reader     LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${CUBE_DB_PASSWORD}';
```

Une macro dbt applique la même règle à chaque table de la gold, après chaque construction : une politique `all_countries` pour les rôles globaux, une politique `manager_fr` limitée à `country = 'FR'`, et un droit de lecture par colonne pour le manager FR.

Extrait du fichier `dbt/project/macros/gold_access.sql` :
```sql
{% macro gold_access(manager_columns=none) %}
ALTER TABLE {{ this }} ENABLE ROW LEVEL SECURITY;
CREATE POLICY all_countries ON {{ this }} FOR SELECT TO role_global, cube_reader USING (true);
CREATE POLICY manager_fr ON {{ this }} FOR SELECT TO role_manager_fr USING (country = 'FR');
GRANT SELECT ON {{ this }} TO role_global, cube_reader;
{% if manager_columns is none -%}
GRANT SELECT ON {{ this }} TO role_manager_fr;
{%- else -%}
GRANT SELECT ({{ manager_columns | join(', ') }}) ON {{ this }} TO role_manager_fr;
{%- endif %}
{% endmacro %}
```

Les colonnes sensibles ne sont pas listées dans le `GRANT` du manager FR. Pour l'adresse électronique, le lab ajoute une vue qui la remplace par un masque.

Extrait du fichier `dbt/project/models/marts/v_customers_masked.sql` :
```sql
{{ config(materialized='view', post_hook=[
    "ALTER VIEW {{ this }} SET (security_invoker = true)",
    "GRANT SELECT ON {{ this }} TO role_global, role_manager_fr"]) }}
-- Customers with a masked e-mail. security_invoker: the caller's RLS policies and column
-- privileges apply to dim_customers, not those of the view owner.
select customer_id, '***@redacted' as customer_email, country, acquisition_channel, sla_code, created_at
from {{ ref('dim_customers') }}
```

L'édition open source de Metabase n'a pas de sécurité par ligne. Celle de Superset [en propose une](https://superset.apache.org/admin-docs/security/), qui ne protège que Superset. Avec le scénario A, chaque outil de BI se connecte donc avec le rôle qui correspond à son public, une connexion par rôle.

**Scénario B : Cube porte la règle.** 
La vue `commerce_metrics` déclare une `access_policy` : un groupe `global` qui voit tout, et un groupe `manager_fr` qui ne voit plus `unit_cost`, reçoit `customer_email` masquée, et ne lit que les lignes dont le pays vaut celui du contexte de sécurité.


Extrait du fichier `cube/model/views/commerce_metrics.yml` :
```yaml
    access_policy:
      - group: global
        member_level:
          includes: "*"
      - group: manager_fr
        member_level:
          excludes: [unit_cost, customer_email]
        member_masking:
          includes: [customer_email]
        row_level:
          filters:
            - member: country
              operator: equals
              values: ["{ securityContext.country }"]
```

**Un agent qui lit la base : DBHub.** 
Le lab donne à l'agent un accès à la gold par un serveur MCP de base de données, DBHub 2.1.0. 
Son mode lecture seule (`readonly = true` sur l'outil `execute_sql`) filtre les instructions d'après leur texte. Le lab déclare deux outils sur le même rôle `role_global`, qui n'a que le droit de lecture : `execute_sql_gold_ro`, garde-fou actif, et `execute_sql_gold_open`, garde-fou coupé.

Quatre tests interrogent la base, Cube, DBHub et la page Streamlit. 
1. Le premier se connecte à PostgreSQL avec chaque rôle et compte ce qu'il voit, puis relit une copie de la vue masquée sans `security_invoker`. 
2. Le deuxième pose les mêmes questions à Cube par l'API REST et par l'API SQL, avec les deux identités. 
3. Le troisième envoie cinq écritures par les deux outils de DBHub, puis deux `SELECT` à effet de bord et une écriture cachée dans une fonction. 
4. Le quatrième exécute la page Streamlit de la partie 1 sans navigateur, dans le conteneur de tests (`streamlit.testing`), avec ses deux profils et par ses trois chemins. 

La valeur de référence vient des fichiers bruts : 150 000 commandes, dont 59 522 en France.

### Ce qu'on observe

**Scénario A**, extrait de `output/demo_3_1_rls_postgres.json` :

| Rôle              | Lecture                                        | Résultat                                                                     |
| ----------------- | ---------------------------------------------- | ---------------------------------------------------------------------------- |
| `role_global`     | lignes de `gold.fct_orders`                    | 150000                                                                       |
| `role_global`     | pays distincts                                 | 4                                                                            |
| `role_manager_fr` | lignes de `gold.fct_orders`                    | 59522                                                                        |
| `role_manager_fr` | pays distincts                                 | 1                                                                            |
| `role_manager_fr` | `unit_cost` dans `gold.fct_order_items`        | `InsufficientPrivilege: ERROR:  permission denied for table fct_order_items` |
| `role_manager_fr` | `customer_email` dans `gold.dim_customers`     | `InsufficientPrivilege: ERROR:  permission denied for table dim_customers`   |
| `role_manager_fr` | `customer_email` par `gold.v_customers_masked` | `***@redacted`, pour 19965 clients                                           |
| `role_manager_fr` | la même vue, sans `security_invoker`           | 150000 lignes, 4 pays                                                        |

Options de la vue masquée : `security_invoker=true`.

**Observations** :
- Le manager FR lit 59 522 lignes et un seul pays 
- Le rôle global lit 150 000 lignes et 4 pays. 
- `unit_cost` et `customer_email` sur les tables rendent `InsufficientPrivilege`. 
- Par la vue, l'adresse rend `***@redacted`, pour les 19 965 clients que la politique laisse visibles. 
- Le témoin, la même vue sans `security_invoker`, rend au manager FR les 150 000 lignes et les 4 pays : l'option est ce qui fait respecter la politique par la vue.

**Scénario B**, extrait de `output/demo_3_1_access_policy.json`. 
Cube compte ici les commandes nettes (`net_order_count`, 141 063 au total) alors que le scénario A comptait toutes les lignes de `fct_orders`. 
Les deux comptes égalent la valeur de référence de leur mesure.

| Question                  | Identité     | API REST                                 | API SQL                                                      |
| ------------------------- | ------------ | ---------------------------------------- | ------------------------------------------------------------ |
| commandes nettes par pays | `global`     | FR 56022, DE 37418, ES 27774, US 19849   | idem                                                         |
| commandes nettes par pays | `manager_fr` | FR 56022 seulement                       | FR 56022 seulement                                           |
| `unit_cost`               | `global`     | 3.79                                     | 3.79                                                         |
| `unit_cost`               | `manager_fr` | erreur : membre masqué ("hidden member") | erreur de planification : identifiant inconnu (`#unit_cost`) |
| `customer_email`          | `manager_fr` | `***@redacted`                           | `***@redacted`                                               |

Note : Par l'API REST, le profil `global` lit l'adresse réelle.

**Observations** :  
- La coupe par ligne et le retrait de colonne produisent le même résultat par les deux chemins. 
- Le retrait de `unit_cost` rend une erreur explicite : un agent qui demande ce membre reçoit un échec, qu'il ne peut pas confondre avec une valeur vide.

Les deux scénarios dans l'application, extraits de `output/demo_3_1_streamlit_profiles.json` : chiffre d'affaires net et panier moyen affichés par la page Streamlit, identiques par les trois chemins (SQL sur la gold, API SQL de Cube, API REST de Cube).

| Profil       | Pays choisi | CA net      | Panier moyen | Identité affichée (SQL sur la gold) |
| ------------ | ----------- | ----------- | ------------ | ----------------------------------- |
| `global`     | (tous)      | 74608735.31 | 528.90       | `role_global`                       |
| `global`     | FR          | 29623901.67 | 528.79       | `role_global`                       |
| `global`     | DE          | 18345209.66 | 490.28       | `role_global`                       |
| `manager_fr` | (tous)      | 29623901.67 | 528.79       | `role_manager_fr`                   |
| `manager_fr` | FR          | 29623901.67 | 528.79       | `role_manager_fr`                   |
| `manager_fr` | DE          | -           | -            | `role_manager_fr`                   |

Les 18 cellules (2 profils, 3 chemins, 3 choix de pays) égalent la valeur de référence. 
Un manager FR qui demande l'Allemagne obtient `-` par les trois chemins : la sécurité au niveau des lignes de PostgreSQL filtre le chemin SQL, la politique d'accès de Cube les deux autres. 

**DBHub**, extrait de `output/demo_3_1_dbhub_readonly.json`. 
Le rôle `role_global` a le droit `SELECT` sur `gold.fct_orders`, ni `INSERT` ni `DELETE`. Les deux outils lisent 150 000 commandes.

| Écriture envoyée        | `execute_sql_gold_ro` (garde-fou actif) | `execute_sql_gold_open` (garde-fou coupé)                     |
| ----------------------- | --------------------------------------- | ------------------------------------------------------------- |
| insertion               | `READONLY_VIOLATION`                    | `EXECUTION_ERROR` : permission denied for table dim_customers |
| suppression             | `READONLY_VIOLATION`                    | `EXECUTION_ERROR` : permission denied for table fct_orders    |
| `DROP`                  | `READONLY_VIOLATION`                    | `EXECUTION_ERROR` : must be owner of table fct_orders         |
| instructions multiples  | `READONLY_VIOLATION`                    | `EXECUTION_ERROR` : permission denied for table fct_orders    |
| écriture dans un `WITH` | `READONLY_VIOLATION`                    | `EXECUTION_ERROR` : permission denied for table fct_orders    |

Le message de `READONLY_VIOLATION` : "Read-only mode is enabled. Only the following SQL operations are allowed: select, with, values, table, explain, show". 
Par `execute_sql_gold_ro` : `select pg_notify(…)` et `select pg_advisory_lock(…)` passent, `select lo_create(0)` échoue avec "cannot execute `lo_create()` in a read-only transaction". Ces requêtes ont été envoyées au point d'accès HTTP de DBHub sans jeton d'authentification.

**Observations** : 
- Avec `gold_ro`, les cinq écritures (insertion, suppression, `DROP`, instructions multiples, écriture dans un `WITH`) sont refusées par DBHub avec le code `READONLY_VIOLATION`. 
- Avec `gold_open`, DBHub les transmet et c'est PostgreSQL qui les refuse (`permission denied`, `must be owner`), parce que le rôle n'a pas le droit. 
- Une limite : un `SELECT` qui appelle une fonction à effet de bord (`pg_notify`, `pg_advisory_lock`) passe le filtre. En revanche, une fonction qui écrit (`lo_create`) cachée dans un `SELECT` est arrêtée par la transaction en lecture seule de PostgreSQL. 
- Enfin, le transport HTTP de DBHub n'a pas d'authentification par défaut : le test n'envoie aucun jeton et la réponse passe.

**Conclusion de cette démo** : le mode lecture seule de DBHub est une première barrière, que la base doit doubler par des droits de lecture seule. Dans le test, c'est cette seconde barrière qui a arrêté chaque écriture que DBHub laissait passer.

### Rejouer la démo

Commandes :
```bash
# 1. Démarrer Cube, Streamlit et DBHub (sans effet s'ils tournent déjà)
docker compose --profile semantic --profile bi-streamlit --profile mcp-postgres up -d --wait cube streamlit dbhub

# 2. Scénario A : la gold lue en role_manager_fr, sans filtre dans la requête ; le coût unitaire ; la vue masquée
printf '%s\n' "SELECT country, count(*) FROM gold.fct_orders GROUP BY country;" \
  "SELECT unit_cost FROM gold.fct_order_items LIMIT 1;" \
  "SELECT customer_email, count(*) FROM gold.v_customers_masked GROUP BY 1;" \
  | docker compose exec -T postgres sh -c 'PGPASSWORD="$PG_MANAGER_FR_PASSWORD" psql -h localhost -U role_manager_fr -d warehouse -e'

# 3. Scénario B : les commandes nettes par pays, demandées à Cube avec le jeton manager_fr, puis le coût unitaire
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token('manager_fr'))") && \
  curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/load \
  --data-urlencode 'query={"measures": ["commerce_metrics.net_order_count"], "dimensions": ["commerce_metrics.country"]}' \
  | jq '.data // .'
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token('manager_fr'))") && \
  curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/load \
  --data-urlencode 'query={"dimensions": ["commerce_metrics.unit_cost"], "limit": 1}' \
  | jq '{error}'

# 4. Un DELETE envoyé à DBHub par le protocole MCP : garde-fou actif, puis garde-fou coupé (PostgreSQL refuse)
for tool in execute_sql_gold_ro execute_sql_gold_open; do \
  curl -s http://localhost:8080/mcp -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  --data "{\"jsonrpc\": \"2.0\", \"id\": 1, \"method\": \"tools/call\", \"params\": {\"name\": \"$tool\", \"arguments\": {\"sql\": \"delete from gold.fct_orders\"}}}" \
  | sed -n 's/^data: //p' | jq -r '.result.content[0].text' | jq -c "{tool: \"$tool\", success, code, error}"; \
done

# 5. Les quatre tests de la démo : sécurité par ligne de PostgreSQL, politique d'accès de Cube, DBHub, profils Streamlit
docker compose --profile semantic --profile mcp-postgres run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_1_rls_postgres.py tests/test_demo_3_1_access_policy.py tests/test_demo_3_1_dbhub_readonly.py tests/test_demo_3_1_streamlit_profiles.py
```

Résultat de la commande n°1 :
```console
$ docker compose --profile semantic --profile bi-streamlit --profile mcp-postgres up -d --wait cube streamlit dbhub
 Container cslab-cube-1 Running 
 Container cslab-postgres-1 Running 
 Container cslab-streamlit-1 Running 
 Container cslab-dbhub-1 Creating 
 Container cslab-dbhub-1 Created 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-dbhub-1 Starting 
 Container cslab-dbhub-1 Started 
 Container cslab-postgres-1 Waiting 
 Container cslab-streamlit-1 Waiting 
 Container cslab-cube-1 Waiting 
 Container cslab-dbhub-1 Waiting 
 Container cslab-dbhub-1 Healthy 
 Container cslab-postgres-1 Healthy 
 Container cslab-cube-1 Healthy 
 Container cslab-streamlit-1 Healthy 
```

Résultat de la commande n°2 :
```console
$ printf '%s\n' "SELECT country, count(*) FROM gold.fct_orders GROUP BY country;" "SELECT unit_cost FROM gold.fct_order_items LIMIT 1;" "SELECT customer_email, count(*) FROM gold.v_customers_masked GROUP BY 1;" | docker compose exec -T postgres sh -c 'PGPASSWORD="$PG_MANAGER_FR_PASSWORD" psql -h localhost -U role_manager_fr -d warehouse -e'
SELECT country, count(*) FROM gold.fct_orders GROUP BY country;
 country | count 
---------+-------
 FR      | 59522
(1 row)

SELECT unit_cost FROM gold.fct_order_items LIMIT 1;
ERROR:  permission denied for table fct_order_items
SELECT customer_email, count(*) FROM gold.v_customers_masked GROUP BY 1;
 customer_email | count 
----------------+-------
 ***@redacted   | 19965
(1 row)

```

Résultat de la commande n°3 :
```console
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token('manager_fr'))") && curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/load --data-urlencode 'query={"measures": ["commerce_metrics.net_order_count"], "dimensions": ["commerce_metrics.country"]}' | jq '.data // .'
 Container cslab-tests-run-4df00c4196d6 Creating 
 Container cslab-tests-run-4df00c4196d6 Created 
[
  {
    "commerce_metrics.country": "FR",
    "commerce_metrics.net_order_count": "56022"
  }
]
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token('manager_fr'))") && curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/load --data-urlencode 'query={"dimensions": ["commerce_metrics.unit_cost"], "limit": 1}' | jq '{error}'
 Container cslab-tests-run-1786eaddd209 Creating 
 Container cslab-tests-run-1786eaddd209 Created 
{
  "error": "Error: You requested hidden member: 'commerce_metrics.unit_cost'. Please make it visible using `public: true`. Please note primaryKey fields are `public: false` by default: https://docs.cube.dev/reference/data-modeling/joins#setting-a-primary-key."
}
```

Résultat de la commande n°4 :
```console
$ for tool in execute_sql_gold_ro execute_sql_gold_open; do curl -s http://localhost:8080/mcp -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' --data "{\"jsonrpc\": \"2.0\", \"id\": 1, \"method\": \"tools/call\", \"params\": {\"name\": \"$tool\", \"arguments\": {\"sql\": \"delete from gold.fct_orders\"}}}" | sed -n 's/^data: //p' | jq -r '.result.content[0].text' | jq -c "{tool: \"$tool\", success, code, error}"; done
{"tool":"execute_sql_gold_ro","success":false,"code":"READONLY_VIOLATION","error":"Read-only mode is enabled. Only the following SQL operations are allowed: select, with, values, table, explain, show"}
{"tool":"execute_sql_gold_open","success":false,"code":"EXECUTION_ERROR","error":"permission denied for table fct_orders"}
```

Résultat de la commande n°5 :
```console
$ docker compose --profile semantic --profile mcp-postgres run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_1_rls_postgres.py tests/test_demo_3_1_access_policy.py tests/test_demo_3_1_dbhub_readonly.py tests/test_demo_3_1_streamlit_profiles.py
 Container cslab-tests-run-cda3d773d03d Creating 
 Container cslab-tests-run-cda3d773d03d Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 5 items

tests/test_demo_3_1_rls_postgres.py::test_manager_fr_sees_only_fr_and_no_cost_column PASSED [ 20%]
tests/test_demo_3_1_rls_postgres.py::test_view_without_security_invoker_bypasses_rls PASSED [ 40%]
tests/test_demo_3_1_access_policy.py::test_access_policy_rest_and_sql_api PASSED [ 60%]
tests/test_demo_3_1_dbhub_readonly.py::test_readonly_guardrail_and_postgres_second_layer PASSED [ 80%]
tests/test_demo_3_1_streamlit_profiles.py::test_streamlit_profiles_read_with_their_identity PASSED [100%]

============================== 5 passed in 10.22s ==============================
```

## Démo 3.2 : Quand la règle change (la propagation de "client actif")

Cette démo mesure ce que coûte un changement de définition. 
La règle "client actif" passe de la version 1 (au moins une commande non annulée sur 30 jours) à la version 2 (au moins deux commandes distinctes non annulées sur 90 jours, net payé moins remboursé positif, comptes internes exclus). 
Le lab compte les artefacts à modifier dans chaque scénario, puis le temps que met chaque consommateur à rendre la nouvelle valeur.

**Fiche** (`./demo.sh 3.2`) :
- Question : La définition de "client actif" passe de v1 à v2 : combien d'artefacts changent dans le scénario A et dans le scénario B, et au bout de combien de temps chaque consommateur rend-il la vérité v2 ?
- Prérequis : `./demo.sh setup`, `curl` et `jq`
- Services : `postgres`, `cube`, `superset`, `metabase`, `streamlit`
- Accès : la règle v1 (`cube/model/cubes/customers.yml`), la règle v2 (`cube/versions/customers.v2.yml`), le scénario A (`scenario_a/v1` et `scenario_a/v2`), Superset (http://localhost:8088, `admin / admin`), Metabase (http://localhost:3000, `admin@cslab.org / admin`)
- Sorties : `output/demo_3_2_propagation.json`
- Validation : `./validate.sh 3.2`

### Le protocole

La date de référence est figée dans le générateur (30 novembre 2026, 23:59:59) : la règle ne dépend pas de l'heure du test. 
La valeur de référence vient du calcul en Python pur, sans dbt ni Cube.

Extrait du fichier `tests/truth.py#active_customers` :
```python
def as_of() -> datetime:
    """Reference date of the 30/90-day windows, fixed by the generator (never now())."""
    return datetime.fromisoformat(json.loads((RAW_DIR / "MANIFEST.json").read_text())["as_of"])


def active_customers(version: str) -> int:
    """Customers counted as active, by version of the rule.

    v1: at least 1 non-cancelled order in the 30 days up to as_of.
    v2: at least 2 distinct non-cancelled orders in the 90 days up to as_of, net (paid - refunded)
        over those orders > 0, internal test orders excluded.
    Window: order_ts > as_of - N days and order_ts <= as_of.
    """
    orders, _, payments = data()
    net: dict[str, Decimal] = {}
    for oid, amount in payments:
        net[oid] = net.get(oid, Decimal("0")) + amount
    days, min_orders, internal_out = (30, 1, False) if version == "v1" else (90, 2, True)
    end = as_of()
    start = end - timedelta(days=days)
    per_customer: dict[str, list[Decimal]] = {}
    for oid, o in orders.items():
        if o["cancelled"] or (internal_out and o["internal"]) or not (start < o["ts"] <= end):
            continue
        per_customer.setdefault(o["customer"], []).append(net.get(oid, Decimal("0")))
    return sum(1 for amounts in per_customer.values()
               if len(amounts) >= min_orders and (version == "v1" or sum(amounts) > 0))
```

Dans le scénario B, la règle vit dans une mesure de Cube. 
Voici la version 1 : extrait du fichier `cube/model/cubes/customers.yml`
```yaml
      - name: active_customers
        description: "Active customers, v1: at least 1 non-cancelled order in the last 30 days."
        type: count_distinct
        sql: >
          CASE WHEN {CUBE}.customer_id IN (
            SELECT customer_id FROM gold.fct_orders
            WHERE NOT is_cancelled
              AND order_ts > TIMESTAMP '2026-11-30 23:59:59' - INTERVAL '30 days' AND order_ts <= TIMESTAMP '2026-11-30 23:59:59'
            GROUP BY customer_id
            HAVING count(*) >= 1
          ) THEN {CUBE}.customer_id END
```

Et la version 2, qui remplace la précédente : extrait du fichier `cube/versions/customers.v2.yml`
```yaml
      - name: active_customers
        description: "Active customers, v2: at least 2 distinct non-cancelled orders in the last 90 days, net paid − refunded > 0, excluding internal test orders."
        type: count_distinct
        sql: >
          CASE WHEN {CUBE}.customer_id IN (
            SELECT customer_id FROM gold.fct_orders
            WHERE NOT is_cancelled AND NOT is_internal_test
              AND order_ts > TIMESTAMP '2026-11-30 23:59:59' - INTERVAL '90 days' AND order_ts <= TIMESTAMP '2026-11-30 23:59:59'
            GROUP BY customer_id
            HAVING count(*) >= 2 AND sum(paid_amount - refunded_amount) > 0
          ) THEN {CUBE}.customer_id END
```

Dans le scénario A, la règle est recopiée dans quatre artefacts : 
1. le jeu de données virtuel de Superset
2. la question enregistrée de Metabase
3. la requête de Streamlit en mode 1
4. la note `rules.md`. 

En voici un, version 2 : extrait du fichier `scenario_a/v2/streamlit_mode1.sql`
```sql
-- active_customers v2
SELECT count(*) AS active_customers FROM (
  SELECT customer_id FROM gold.fct_orders
  WHERE NOT is_cancelled AND NOT is_internal_test
    AND order_ts > TIMESTAMP '2026-11-30 23:59:59' - INTERVAL '90 days' AND order_ts <= TIMESTAMP '2026-11-30 23:59:59'
  GROUP BY customer_id
  HAVING count(*) >= 2 AND sum(paid_amount - refunded_amount) > 0
) t
```

Le test pousse les quatre artefacts d'une version dans les outils, puis relit la valeur que chacun rend : extrait du fichier `tests/test_demo_3_2_propagation.py`
```python
def apply_scenario_a(version: str, superset, metabase, ids: dict) -> dict:
    """Push the artefacts of `version` to the tools and read each one back: the value each yields."""
    ids["superset"] = superset.set_virtual_dataset(ids["superset_db"], "active_customers_rule",
                                                   sql_of(version, "superset_dataset.sql"))
    ids["metabase"] = metabase.set_card(ids["metabase_db"], "active_customers_rule",
                                        sql_of(version, "metabase_card.sql"))
    out = {"superset_dataset": value(superset.sql(ids["superset_db"], superset.dataset_sql(ids["superset"]))),
           "metabase_card": value(metabase.run_card(ids["metabase"]))}
    with clients.gold() as conn:
        out["streamlit_mode1"] = value(clients.query(conn, sql_of(version, "streamlit_mode1.sql")))
        out["rules_md"] = value(clients.query(conn, sql_of(version, "rules.md")))
    return out
```

Il compte ensuite les fichiers qui diffèrent entre v1 et v2 dans chaque scénario, copie `customers.v2.yml` à la place de `customers.yml`, et interroge les quatre lecteurs du scénario B (l'API SQL de Cube, l'API REST, Superset et Metabase, ces deux derniers connectés à l'API SQL de Cube) toutes les 0,5 seconde jusqu'à ce qu'ils rendent la valeur de référence v2. 
Avant la bascule, il active le cache à durée adaptative (TTL) de Metabase sur une question enregistrée qui lit Cube, et l'exécute jusqu'à trois succès de cache consécutifs.
Après la bascule, il observe cette question pendant 30 secondes. 
À la fin, quel que soit le résultat, il coupe le cache et remet la version 1.

### Ce qu'on observe

Tableaux extraits de `output/demo_3_2_propagation.json`. 
Valeur de référence au 2026-11-30 23:59:59 : "9 650" clients actifs en v1, "6 325" clients actifs en v2.

| Scénario | Lecteur                    | v1   | v2   | Délai après la bascule (s) | Réponses périmées             |
| -------- | -------------------------- | ---- | ---- | -------------------------- | ----------------------------- |
| A        | jeu de données Superset    | 9650 | 6325 | —                          | —                             |
| A        | question Metabase          | 9650 | 6325 | —                          | —                             |
| A        | Streamlit, mode 1          | 9650 | 6325 | —                          | —                             |
| A        | `rules.md` (le SQL qu'il contient) | 9650 | 6325 | —                          | —                             |
| B        | API SQL de Cube            | 9650 | 6325 | 1.02                       | aucune                        |
| B        | API REST de Cube           | 9650 | 6325 | 1.12                       | aucune                        |
| B        | Superset                   | 9650 | 6325 | 1.96                       | aucune                        |
| B        | Metabase                   | 9650 | 6325 | 2.10                       | aucune                        |
| B        | question Metabase en cache | —    | 9650 | jamais en 30 s             | 9650 sur les cinq dernières lectures |

Artefacts impactés : 
- Scénario A avec 4 modifications : `superset_dataset.sql`, `metabase_card.sql`, `streamlit_mode1.sql` et `rules.md` 
- Scénario B avec une modification : `customers.yml`

```mermaid
flowchart LR
  R["Client actif<br/>v1 vers v2"]
  subgraph sa["Scénario A : quatre fichiers"]
    A1["superset_dataset.sql"]
    A2["metabase_card.sql"]
    A3["streamlit_mode1.sql"]
    A4["rules.md"]
  end
  subgraph sb["Scénario B : un fichier"]
    Y["customers.yml"]
  end
  R --> A1 & A2 & A3 & A4
  R --> Y
  Y --> C["API SQL, API REST,<br/>Superset, Metabase"]
  Y -.-> Q["Question Metabase en cache :<br/>9650 encore après 30 s"]
```

**Observations** :
- **Nombre d'artefacts touchés** : 4 dans le scénario A, 1 dans le scénario B.
- **Valeurs** : Le résultat passe de "9 650" (v1) à "6 325" (v2). Les quatre artefacts de A, une fois modifiés, rendent "6 325". Les quatre lecteurs de B (API SQL de Cube, API REST, Superset, Metabase) rendent "6 325" après la bascule du fichier, sans réponse périmée.
- **Délai sans cache** : Environ 1 à 2 secondes selon le chemin sur cette passe (API SQL 1,02 s, API REST 1,12 s, Superset 1,96 s, Metabase 2,10 s). 
- **Avec un cache** : Une question Metabase enregistrée, avec un cache à durée adaptative, rend encore "9 650" à la fin des 30 secondes d'observation. Le test garde les cinq dernières lectures, toutes périmées. La mise à jour est "instantanée" pour les lecteurs sans cache, et retardée par le cache de Metabase quand il est actif.


### Rejouer la démo

Commandes :
```bash
# 1. Démarrer Cube et les outils de BI, puis déclarer les bases dans Metabase (sans effet si c'est déjà fait)
docker compose --profile semantic --profile bi-superset --profile bi-metabase --profile bi-streamlit up -d --wait cube superset metabase streamlit
docker compose --profile semantic run --rm -T tests python /lab/metabase/init_metabase.py

# 2. La mesure active_customers dans le modèle en place (v1) et dans la version 2
grep -n -A10 'name: active_customers' cube/model/cubes/customers.yml cube/versions/customers.v2.yml

# 3. Le nombre de clients actifs que Cube rend avant le changement (règle v1)
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && \
  curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/load \
  --data-urlencode 'query={"measures": ["commerce_metrics.active_customers"]}' | jq '.data // .'

# 4. Le test de la démo : passe à v2, mesure la propagation dans A et dans B, puis remet v1 quel que soit le résultat
docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_2_propagation.py
```

Résultat de la commande n°1 :
```console
$ docker compose --profile semantic --profile bi-superset --profile bi-metabase --profile bi-streamlit up -d --wait cube superset metabase streamlit
 Container cslab-postgres-1 Running 
 Container cslab-superset-1 Running 
 Container cslab-metabase-1 Running 
 Container cslab-cube-1 Running 
 Container cslab-streamlit-1 Running 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-cube-1 Waiting 
 Container cslab-streamlit-1 Waiting 
 Container cslab-postgres-1 Waiting 
 Container cslab-superset-1 Waiting 
 Container cslab-metabase-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-streamlit-1 Healthy 
 Container cslab-superset-1 Healthy 
 Container cslab-metabase-1 Healthy 
 Container cslab-cube-1 Healthy 
$ docker compose --profile semantic run --rm -T tests python /lab/metabase/init_metabase.py
 Container cslab-tests-run-fb30256505b5 Creating 
 Container cslab-tests-run-fb30256505b5 Created 
metabase: already set up
```

Résultat de la commande n°2 :
```console
$ grep -n -A10 'name: active_customers' cube/model/cubes/customers.yml cube/versions/customers.v2.yml
cube/model/cubes/customers.yml:19:      - name: active_customers
cube/model/cubes/customers.yml-20-        description: "Active customers, v1: at least 1 non-cancelled order in the last 30 days."
cube/model/cubes/customers.yml-21-        type: count_distinct
cube/model/cubes/customers.yml-22-        sql: >
cube/model/cubes/customers.yml-23-          CASE WHEN {CUBE}.customer_id IN (
cube/model/cubes/customers.yml-24-            SELECT customer_id FROM gold.fct_orders
cube/model/cubes/customers.yml-25-            WHERE NOT is_cancelled
cube/model/cubes/customers.yml-26-              AND order_ts > TIMESTAMP '2026-11-30 23:59:59' - INTERVAL '30 days' AND order_ts <= TIMESTAMP '2026-11-30 23:59:59'
cube/model/cubes/customers.yml-27-            GROUP BY customer_id
cube/model/cubes/customers.yml-28-            HAVING count(*) >= 1
cube/model/cubes/customers.yml-29-          ) THEN {CUBE}.customer_id END
--
cube/versions/customers.v2.yml:19:      - name: active_customers
cube/versions/customers.v2.yml-20-        description: "Active customers, v2: at least 2 distinct non-cancelled orders in the last 90 days, net paid − refunded > 0, excluding internal test orders."
cube/versions/customers.v2.yml-21-        type: count_distinct
cube/versions/customers.v2.yml-22-        sql: >
cube/versions/customers.v2.yml-23-          CASE WHEN {CUBE}.customer_id IN (
cube/versions/customers.v2.yml-24-            SELECT customer_id FROM gold.fct_orders
cube/versions/customers.v2.yml-25-            WHERE NOT is_cancelled AND NOT is_internal_test
cube/versions/customers.v2.yml-26-              AND order_ts > TIMESTAMP '2026-11-30 23:59:59' - INTERVAL '90 days' AND order_ts <= TIMESTAMP '2026-11-30 23:59:59'
cube/versions/customers.v2.yml-27-            GROUP BY customer_id
cube/versions/customers.v2.yml-28-            HAVING count(*) >= 2 AND sum(paid_amount - refunded_amount) > 0
cube/versions/customers.v2.yml-29-          ) THEN {CUBE}.customer_id END
```

Résultat de la commande n°3 :
```console
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/load --data-urlencode 'query={"measures": ["commerce_metrics.active_customers"]}' | jq '.data // .'
 Container cslab-tests-run-49067ddec514 Creating 
 Container cslab-tests-run-49067ddec514 Created 
[
  {
    "commerce_metrics.active_customers": "9650"
  }
]
```

Résultat de la commande n°4 :
```console
$ docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_2_propagation.py
 Container cslab-tests-run-30f04f3a461a Creating 
 Container cslab-tests-run-30f04f3a461a Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 1 item

tests/test_demo_3_2_propagation.py::test_rule_change_propagation PASSED  [100%]

========================= 1 passed in 60.25s (0:01:00) =========================
```



## Démo 3.3 : Le catalogue OpenMetadata

Un catalogue range les tables, leur lignage, leur documentation et leurs propriétaires. 
Cette démo vérifie deux choses sur OpenMetadata 2.1.1 : qu'il ingère les artefacts de dbt-core 1.12.8 et qu'il peut porter une métrique de la couche sémantique.

**Fiche** (`./demo.sh 3.3`) :
- Question : OpenMetadata 2.1.1 ingère-t-il les artefacts de dbt-core 1.12.8 (tables, lignage, descriptions, propriétaire, tests) ? Peut-il porter les métriques de la couche ?
- Prérequis : `./demo.sh governance` (OpenMetadata, Oxigraph, ingestion et projection), `curl` et `jq`
- Services : `postgres`, `cube`, `om-server` (avec `om-mysql` et `om-elasticsearch`), `oxigraph`
- Accès : OpenMetadata (http://localhost:8585, `admin@cslab.org / admin`, les tables sont rangées sous le service `cslab_warehouse`)
- Sorties : `output/demo_3_3_ingestion_dbt.json`, `output/demo_3_3_metric_entity.json`
- Validation : `./validate.sh 3.3`

### Le protocole

La documentation du connecteur dbt d'OpenMetadata 2.1.x annonce dbt Core 1.2 à 1.9. 
Le lab fige dbt-core 1.12.8, hors de cette plage. 
Le test lance l'ingestion de PostgreSQL puis celle de dbt, avec les artefacts du build (`manifest.json` au schéma v12, `catalog.json`, `run_results.json`), et lit ce que le catalogue contient.

Le script d'ingestion se connecte, remplace les secrets dans un fichier de configuration temporaire, puis lance `metadata ingest` dans l'image d'ingestion, sans Airflow.

Extrait du fichier `governance/ingest.sh` :
```bash
#!/bin/sh
# Runs inside the OpenMetadata ingestion image (no Airflow): log in as the lab admin, then run the
# workflows in order, recording the exit code of each in output/demo_3_3_ingestion_runs.json.
# Usage: docker compose --profile governance run --rm om-ingest
set -u
JWT=$(python - <<'PY'
import base64, json, urllib.request
body = json.dumps({"email": "admin@cslab.org", "password": base64.b64encode(b"admin").decode()}).encode()
req = urllib.request.Request("http://localhost:8585/api/v1/users/login", body, {"Content-Type": "application/json"})
print(json.load(urllib.request.urlopen(req))["accessToken"])
PY
)
OUT=/lab/output
{
  printf '{'
  first=1
  for wf in postgres dbt; do
    sed "s#__JWT__#$JWT#; s#__PGPASS__#$PG_GLOBAL_PASSWORD#" "/lab/governance/workflows/$wf.yaml" > "/tmp/$wf.yaml"
    metadata ingest -c "/tmp/$wf.yaml" > "$OUT/demo_3_3_ingest_$wf.log" 2>&1
    code=$?
    [ $first = 1 ] || printf ','
    first=0
    printf '"%s": %s' "$wf" "$code"
  done
  printf '}\n'
} > "$OUT/demo_3_3_ingestion_runs.json"
cat "$OUT/demo_3_3_ingestion_runs.json"
```


Extrait du fichier `governance/workflows/dbt.yaml` :
```yaml
# OpenMetadata dbt ingestion: manifest.json (dbt-core 1.12.8), catalog.json, run_results.json from the local file system.
source:
  type: dbt
  serviceName: cslab_warehouse
  sourceConfig:
    config:
      type: DBT
      dbtConfigSource:
        dbtConfigType: local
        dbtCatalogFilePath: /data/dbt-artifacts/catalog.json
        dbtManifestFilePath: /data/dbt-artifacts/manifest.json
        dbtRunResultsFilePath: /data/dbt-artifacts/run_results.json
      dbtUpdateDescriptions: true
sink:
  type: metadata-rest
  config: {}
workflowConfig:
  openMetadataServerConfig:
    hostPort: http://localhost:8585/api
    authProvider: openmetadata
    securityConfig:
      jwtToken: __JWT__
```

Le premier test relit le catalogue par son API et le compare au manifeste : tables, lignage, descriptions, propriétaires, cas de test, étiquettes. 
Le second crée une entité métrique par l'API (`POST /api/v1/metrics`) avec son expression, relie par le lignage la table `fct_orders` à la métrique, relit ce lignage, puis supprime l'entité.

### Ce qu'on observe

Tableaux extraits de `output/demo_3_3_ingestion_dbt.json`. 
Les deux ingestions, PostgreSQL puis dbt, sortent toutes deux avec le code 0, sur un manifeste au schéma `v12.json` écrit par dbt 1.12.8. 

Les modèles gold du manifeste, dans le catalogue :

| Modèle gold             | Dans le catalogue | Description | Colonnes décrites | Propriétaire | Cas de test     | Étiquettes `PostgresPolicyTags.all_countries` et `.manager_fr` |
| ----------------------- | ----------------- | ----------- | ----------------- | ------------ | --------------- | -------------------------------------------------------------- |
| `daily_category_margin` | oui               | oui         | 0                 | admin        | —               | oui                                                            |
| `daily_sales`           | oui               | oui         | 0                 | admin        | —               | oui                                                            |
| `dim_customers`         | oui               | oui         | 4                 | admin        | 3 (3 `Success`) | oui                                                            |
| `dim_products`          | oui               | oui         | 1                 | admin        | 2 (2 `Success`) | —                                                              |
| `fct_order_items`       | oui               | oui         | 2                 | admin        | 2 (2 `Success`) | oui                                                            |
| `fct_orders`            | oui               | oui         | 10                | admin        | 4 (4 `Success`) | oui                                                            |
| `fct_payments`          | oui               | oui         | 2                 | admin        | 2 (2 `Success`) | oui                                                            |
| `metricflow_time_spine` | oui               | oui         | 0                 | —            | —               | —                                                              |
| `v_customers_masked`    | oui               | oui         | 0                 | admin        | —               | —                                                              |

**Observations** :
- Les deux ingestions sortent avec le code 0 et zéro erreur. 
- Les neuf modèles gold du manifeste se retrouvent dans le catalogue, et six arêtes de lignage amont arrivent dans la gold. 
- Six tables portent deux étiquettes, `PostgresPolicyTags.all_countries` et `PostgresPolicyTags.manager_fr`. 
- Ce sont les politiques RLS de la démo 3.1, posées par la macro dbt `gold_access` sur ces six tables, que le workflow PostgreSQL a ingérées comme étiquettes. Le projet dbt, lui, ne déclare aucune étiquette. 
- Ce que le projet dbt documente dans `schema.yml` remonte aussi : les neuf modèles décrits dans le projet le sont dans le catalogue. 
- Les colonnes décrites arrivent aussi : 19 sur cinq modèles, autant par modèle que dans le manifeste (dix pour `fct_orders`). Les quatre autres modèles n'ont aucune colonne décrite dans le projet. 
- Le propriétaire, déclaré par une adresse électronique dans `meta.openmetadata.owner`, est résolu en utilisateur `admin` d'OpenMetadata sur les huit modèles qui le déclarent. 
- Chaque table porte exactement les tests dbt de son modèle, soit 13 cas de test sur 5 tables, tous en succès au dernier `dbt build`. 
- Les treize avertissements "table introuvable" concernent les dix noeuds `raw` et `silver` et les trois crochets `on-run-end` : le filtre de schéma du workflow PostgreSQL ne retient que la gold, ces noeuds n'ont donc pas de table à relier. 


L'entité métrique, extrait de `output/demo_3_3_metric_entity.json` :

| Étape                                                   | Résultat                                                                                                                                                                                                                                                   |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| création (`POST /api/v1/metrics`)                       | 201                                                                                                                                                                                                                                                        |
| champs de l'entité relue                                | `createdAt`, `createdBy`, `deleted`, `description`, `entityStatus`, `fullyQualifiedName`, `href`, `id`, `metricExpression`, `metricType`, `name`, `owners`, `provider`, `relatedMetrics`, `tags`, `unitOfMeasurement`, `updatedAt`, `updatedBy`, `version` |
| expression relue                                        | `count_distinct(customer_id) over non-cancelled orders` (SQL)                                                                                                                                                                                              |
| lignage `fct_orders` → métrique (`PUT /api/v1/lineage`) | 200                                                                                                                                                                                                                                                        |
| amont relu de la métrique                               | `cslab_warehouse.warehouse.gold.fct_orders`                                                                                                                                                                                                                |

**Observations** :
- La création rend 201. 
- L'entité porte une expression (`metricExpression`), un type, une unité, des propriétaires, des étiquettes et des métriques liées. Elle ne porte aucun champ de valeur : le catalogue décrit la métrique, il ne la calcule pas. 
- La relation de lignage (`PUT /api/v1/lineage`) rend 200 et se relit : `fct_orders` apparaît comme amont de la métrique. 
- Le test n'a posé ni la granularité ni les actifs rattachés, ces champs ne sont ni prouvés ni réfutés ici.

Le lab n'a pas de synchronisation entre Cube et le catalogue.

### Rejouer la démo

Commandes :
```bash
# 1. Le code de sortie des deux ingestions (0 : réussie)
cat output/demo_3_3_ingestion_runs.json

# 2. Les tables de la gold dans le catalogue et leurs étiquettes, qui sont les politiques RLS de PostgreSQL (API REST, mot de passe admin encodé en base64)
TOKEN=$(curl -s http://localhost:8585/api/v1/users/login -H 'Content-Type: application/json' \
  --data '{"email": "admin@cslab.org", "password": "YWRtaW4="}' | jq -r .accessToken) && \
  curl -s -H "Authorization: Bearer $TOKEN" 'http://localhost:8585/api/v1/tables?limit=100&fields=tags' \
  | jq -c '.data[] | select(.fullyQualifiedName | contains(".gold.")) | {table: .fullyQualifiedName, tags: [.tags[]?.tagFQN]}'

# 3. Les deux tests de la démo : l'ingestion de dbt relue dans le catalogue, puis une entité Metric créée, lue et supprimée
docker compose --profile governance run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_3_ingestion_dbt.py tests/test_demo_3_3_metric_entity.py
```

Résultat de la commande n°1 :
```console
$ cat output/demo_3_3_ingestion_runs.json
{"postgres": 0,"dbt": 0}
```

Résultat de la commande n°2 :
```console
$ TOKEN=$(curl -s http://localhost:8585/api/v1/users/login -H 'Content-Type: application/json' --data '{"email": "admin@cslab.org", "password": "YWRtaW4="}' | jq -r .accessToken) && curl -s -H "Authorization: Bearer $TOKEN" 'http://localhost:8585/api/v1/tables?limit=100&fields=tags' | jq -c '.data[] | select(.fullyQualifiedName | contains(".gold.")) | {table: .fullyQualifiedName, tags: [.tags[]?.tagFQN]}'
{"table":"cslab_warehouse.warehouse.gold.daily_category_margin","tags":["PostgresPolicyTags.all_countries","PostgresPolicyTags.manager_fr"]}
{"table":"cslab_warehouse.warehouse.gold.daily_sales","tags":["PostgresPolicyTags.all_countries","PostgresPolicyTags.manager_fr"]}
{"table":"cslab_warehouse.warehouse.gold.dim_customers","tags":["PostgresPolicyTags.all_countries","PostgresPolicyTags.manager_fr"]}
{"table":"cslab_warehouse.warehouse.gold.dim_products","tags":[]}
{"table":"cslab_warehouse.warehouse.gold.fct_order_items","tags":["PostgresPolicyTags.all_countries","PostgresPolicyTags.manager_fr"]}
{"table":"cslab_warehouse.warehouse.gold.fct_orders","tags":["PostgresPolicyTags.all_countries","PostgresPolicyTags.manager_fr"]}
{"table":"cslab_warehouse.warehouse.gold.fct_payments","tags":["PostgresPolicyTags.all_countries","PostgresPolicyTags.manager_fr"]}
{"table":"cslab_warehouse.warehouse.gold.metricflow_time_spine","tags":[]}
{"table":"cslab_warehouse.warehouse.gold.v_customers_masked","tags":[]}
```

Résultat de la commande n°3 :
```console
$ docker compose --profile governance run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_3_ingestion_dbt.py tests/test_demo_3_3_metric_entity.py
 Container cslab-tests-run-bdd7f4cf50ff Creating 
 Container cslab-tests-run-bdd7f4cf50ff Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 2 items

tests/test_demo_3_3_ingestion_dbt.py::test_dbt_artefacts_ingested PASSED [ 50%]
tests/test_demo_3_3_metric_entity.py::test_metric_entity PASSED          [100%]

============================== 2 passed in 1.38s ===============================
```

Dans OpenMetadata (http://localhost:8585), les tables ingérées sont rangées sous le service `cslab_warehouse`.

Connexion à OpenMetadata :
[![Page de connexion Bienvenue sur OpenMetadata : champs E-mail (admin@cslab.org) et Mot de Passe, bouton Se Connecter](/blog/web/20270101_Blog_CoucheSemantique_A3_01.png "Connexion à OpenMetadata")](/blog/web/20270101_Blog_CoucheSemantique_A3_01.png)

Qualité des données : 
[![OpenMetadata, Qualité des Données, onglet Résumé : 9 tables dont 5 couvertes, 5 actifs sains et 13 cas de test, tous en succès](/blog/web/20270101_Blog_CoucheSemantique_A3_02.png "Qualité des données dans OpenMetadata")](/blog/web/20270101_Blog_CoucheSemantique_A3_02.png)

Lignage des données : 
[![Lignage OpenMetadata du schéma gold : fct_orders alimente daily_sales, fct_order_items et fct_payments ; dim_customers alimente v_customers_masked](/blog/web/20270101_Blog_CoucheSemantique_A3_03.png "Lignage des données dans OpenMetadata")](/blog/web/20270101_Blog_CoucheSemantique_A3_03.png)

Explorer : 
[![Explorer OpenMetadata, schéma gold : 9 tables, dont fct_orders, fct_order_items et fct_payments ; panneau de détail de fct_orders et ses tests de qualité](/blog/web/20270101_Blog_CoucheSemantique_A3_04.png "Exploration des données dans OpenMetadata")](/blog/web/20270101_Blog_CoucheSemantique_A3_04.png)



## Démo 3.4 : L'ontologie du lab

Dans le lab, l'ontologie est courte et écrite à la main. 
Cette démo vérifie qu'Oxigraph tient exactement le vocabulaire du fichier, et que la projection du modèle Cube et des contrats n'emploie que ce vocabulaire. 

**Fiche** (`./demo.sh 3.4`) :
- Question : Oxigraph tient-il exactement le vocabulaire de `governance/ontology.ttl`, et la projection du modèle Cube et des contrats n'emploie-t-elle que ce vocabulaire ?
- Prérequis : `./demo.sh governance` (la synchronisation charge l'ontologie et la projection), `curl` et `jq`
- Services : `postgres`, `oxigraph`
- Accès : Oxigraph (SPARQL : http://localhost:7878/query, l'ontologie : `governance/ontology.ttl`)
- Sorties : `output/demo_3_4_ontology.json`
- Validation : `./validate.sh 3.4`

### Le protocole

L'ontologie déclare cinq classes (cube, métrique, table, contrat, commande) et neuf propriétés.

Extrait du fichier `governance/ontology.ttl` :
```turtle
@prefix s:    <https://cslab.example/onto#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix owl:  <http://www.w3.org/2002/07/owl#> .
@prefix xsd:  <http://www.w3.org/2001/XMLSchema#> .

# Ontology of the cslab lab: the semantic layer (Cube model) and the contracts it must respect.
s:Cube     a owl:Class ; rdfs:comment "A cube of the Cube model (cube/model/cubes/*.yml)." .
s:Metric   a owl:Class ; rdfs:comment "A measure of a cube." .
s:Table    a owl:Class ; rdfs:comment "A gold table read by a cube or a measure." .
s:Contract a owl:Class ; rdfs:comment "A service contract (data/unstructured_docs/contrat_*.md)." .
s:Order    a owl:Class ; rdfs:comment "An order that went through a partial refund." .

s:definedIn          a owl:ObjectProperty ; rdfs:domain s:Metric   ; rdfs:range s:Cube .
s:dependsOn          a owl:ObjectProperty ; rdfs:domain s:Metric   ; rdfs:range s:Metric ;
                     rdfs:comment "The measure formula references the other measure ({member} or {cube.member})." .
s:readsTable         a owl:ObjectProperty ; rdfs:range s:Table ;
                     rdfs:comment "A cube (sql_table) or a measure (gold.<table> in its SQL) reads this table." .
s:slaCode            a owl:DatatypeProperty ; rdfs:domain s:Contract ; rdfs:range xsd:string .
s:partialRefundCap   a owl:DatatypeProperty ; rdfs:domain s:Contract ; rdfs:range xsd:decimal ;
                     rdfs:comment "Article 2: share of the gross items revenue a partial refund may not exceed." .
s:customerSla        a owl:DatatypeProperty ; rdfs:domain s:Order    ; rdfs:range xsd:string .
s:grossItemsAmount   a owl:DatatypeProperty ; rdfs:domain s:Order    ; rdfs:range xsd:decimal .
s:refundedAmount     a owl:DatatypeProperty ; rdfs:domain s:Order    ; rdfs:range xsd:decimal .
s:isInternalTest     a owl:DatatypeProperty ; rdfs:domain s:Order    ; rdfs:range xsd:boolean .
```

La synchronisation charge ce fichier dans Oxigraph avec la projection : les cubes et les mesures du modèle Cube, les contrats, et les commandes remboursées partiellement. 
Un script relit ensuite le vocabulaire dans le fichier puis dans Oxigraph, et interroge la projection par trois requêtes SPARQL : les noeuds par classe, les triplets par propriété, et les objets d'une propriété qui n'ont pas le type de son domaine d'arrivée (`rdfs:range`).

Extrait du fichier `examples/demo_3_4_ontology.py` :
```python
PREFIXES = """PREFIX s: <https://cslab.example/onto#>
PREFIX owl: <http://www.w3.org/2002/07/owl#>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
"""
VOCABULARY = PREFIXES + """SELECT ?term ?kind WHERE {
  VALUES ?kind { owl:Class owl:ObjectProperty owl:DatatypeProperty }
  ?term a ?kind . FILTER(STRSTARTS(STR(?term), STR(s:)))
}"""
NODES_BY_CLASS = PREFIXES + """SELECT ?class (COUNT(?node) AS ?n) WHERE {
  ?node a ?class . FILTER(STRSTARTS(STR(?node), "https://cslab.example/data/"))
} GROUP BY ?class"""
PROPERTIES_USED = PREFIXES + """SELECT ?p (COUNT(*) AS ?n) WHERE {
  ?node ?p ?o . FILTER(STRSTARTS(STR(?node), "https://cslab.example/data/") && ?p != rdf:type)
} GROUP BY ?p"""
RANGE_UNTYPED = PREFIXES + """SELECT ?p (COUNT(DISTINCT ?o) AS ?n) WHERE {
  ?p a owl:ObjectProperty ; rdfs:range ?range . ?node ?p ?o . FILTER NOT EXISTS { ?o a ?range }
} GROUP BY ?p"""
```

Les tests de cette démo et de la démo 3.5 vérifient que le graphe emploie ce vocabulaire, que la projection est fidèle au modèle Cube et que les requêtes rendent ce que l'on attend. Aucun ne cherche à valider si l'ontologie est la bonne.

### Ce qu'on observe

Tableaux extraits de `output/demo_3_4_ontology.json`. 

| Termes               | Déclarés dans `ontology.ttl`                                                                         | Dans Oxigraph |
| -------------------- | ---------------------------------------------------------------------------------------------------- | ------------- |
| classes              | `Contract`, `Cube`, `Metric`, `Order`, `Table`                                                       | identiques    |
| propriétés d'objet   | `definedIn`, `dependsOn`, `readsTable`                                                               | identiques    |
| propriétés de valeur | `customerSla`, `grossItemsAmount`, `isInternalTest`, `partialRefundCap`, `refundedAmount`, `slaCode` | identiques    |

| Classe     | Noeuds |
| ---------- | ----- |
| `Contract` | 3     |
| `Cube`     | 4     |
| `Metric`   | 17    |
| `Order`    | 12000 |
| `Table`    | aucun |

| Propriété          | Triplets |
| ------------------ | -------- |
| `customerSla`      | 12000    |
| `definedIn`        | 17       |
| `dependsOn`        | 16       |
| `grossItemsAmount` | 12000    |
| `isInternalTest`   | 12000    |
| `partialRefundCap` | 3        |
| `readsTable`       | 5        |
| `refundedAmount`   | 12000    |
| `slaCode`          | 3        |

**Observations** : 
- Oxigraph tient les cinq classes et les neuf propriétés du fichier, ni plus ni moins, et la projection n'emploie aucun autre terme.
- Les 12 000 commandes sont toutes celles au statut "remboursement partiel", commandes de test comprises, marquées par `isInternalTest`. La requête de la démo 3.5 écarte ces 124 commandes de test et en confronte 11 876 à leur contrat. 
- Aucun noeud ne porte la classe `Table` : les cinq triplets `readsTable` pointent vers quatre tables que la projection nomme sans les typer. Le graphe les accepte. 
- En RDFS, la propriété `readsTable` déclare que son objet est une table : le graphe en déduit le type, mais ne vérifie rien. Une table mal nommée serait acceptée comme les autres. Seule une requête explicite ou une validation à part (SHACL) la repérerait.

### Rejouer la démo

Commandes :
```bash
# 1. Le nombre de noeuds de la projection par classe de l'ontologie
curl -s http://localhost:7878/query -H 'Content-Type: application/sparql-query' -H 'Accept: application/sparql-results+json' \
  --data-binary 'SELECT ?class (COUNT(?node) AS ?n) WHERE { ?node a ?class . FILTER(STRSTARTS(STR(?node), "https://cslab.example/data/")) } GROUP BY ?class' \
  | jq -c '.results.bindings[] | {class: .class.value, n: .n.value}'

# 2. Le vocabulaire du fichier face à celui d'Oxigraph, les classes et propriétés qu'emploie la projection
docker compose --profile governance run --rm -T tests python examples/demo_3_4_ontology.py

# 3. Le test de la démo
docker compose --profile governance run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_4_ontology.py
```

Résultat de la commande n°1 :
```console
$ curl -s http://localhost:7878/query -H 'Content-Type: application/sparql-query' -H 'Accept: application/sparql-results+json' --data-binary 'SELECT ?class (COUNT(?node) AS ?n) WHERE { ?node a ?class . FILTER(STRSTARTS(STR(?node), "https://cslab.example/data/")) } GROUP BY ?class' | jq -c '.results.bindings[] | {class: .class.value, n: .n.value}'
{"class":"https://cslab.example/onto#Cube","n":"4"}
{"class":"https://cslab.example/onto#Contract","n":"3"}
{"class":"https://cslab.example/onto#Order","n":"12000"}
{"class":"https://cslab.example/onto#Metric","n":"17"}
```

Résultat de la commande n°2 :
```console
$ docker compose --profile governance run --rm -T tests python examples/demo_3_4_ontology.py
 Container cslab-tests-run-9b22c7b0516f Creating 
 Container cslab-tests-run-9b22c7b0516f Created 
{
[…]
  "nodes_by_class": {
    "Contract": 3,
    "Cube": 4,
    "Metric": 17,
    "Order": 12000
  },
  "triples_by_property": {
    "customerSla": 12000,
    "definedIn": 17,
    "dependsOn": 16,
    "grossItemsAmount": 12000,
    "isInternalTest": 12000,
    "partialRefundCap": 3,
    "readsTable": 5,
    "refundedAmount": 12000,
    "slaCode": 3
  },
  "objects_without_range_type": {
    "readsTable": 4
  }
}
```

Résultat de la commande n°3 :
```console
$ docker compose --profile governance run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_4_ontology.py
 Container cslab-tests-run-586da638edf3 Creating 
 Container cslab-tests-run-586da638edf3 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 2 items

tests/test_demo_3_4_ontology.py::test_oxigraph_holds_the_declared_vocabulary PASSED [ 50%]
tests/test_demo_3_4_ontology.py::test_projection_uses_only_declared_terms PASSED [100%]

============================== 2 passed in 0.20s ===============================
```


## Démo 3.5 : Projeter la couche dans RDF

Le graphe de la démo 3.4 sert ici à deux questions qu'un outil de BI pose mal : quelles métriques dépendent d'une table, directement ou par une autre métrique, et quelles commandes dépassent une règle écrite en prose dans un contrat. 
Chaque réponse SPARQL est confrontée à une référence calculée sans RDF.

**Fiche** (`./demo.sh 3.5`) :
- Question : Une requête SPARQL sur le modèle Cube projeté dit-elle quelles métriques dépendent des paiements, comme Cube lui-même ? Trouve-t-elle les remboursements partiels qui dépassent le plafond écrit dans le contrat ?
- Prérequis : `./demo.sh governance` (Cube, Oxigraph et la projection), `curl` et `jq`
- Services : `postgres`, `cube`, `oxigraph`
- Accès : Oxigraph (SPARQL : http://localhost:7878/query, les requêtes : `governance/queries/*.rq`)
- Sorties : `output/demo_3_5_sparql_dependencies.json`, `output/demo_3_5_contract_gap.json`
- Validation : `./validate.sh 3.5`

### Le protocole

Un script lit les fichiers du modèle Cube et en tire des triplets : quelles métriques existent, dans quel cube, de quelles autres métriques elles dépendent (références `{membre}` ou `{cube.membre}` dans leur formule) et quelles tables de la gold elles lisent. 
Il charge le résultat dans Oxigraph, une base de données open source faite pour stocker des triplets (sujet, prédicat, objet) et les interroger avec SPARQL 1.1, le langage de requête du RDF.

Extrait du fichier `governance/sync_to_oxigraph.py` :
```python
def cube_triples(model_dir: str) -> list[str]:
    """Cubes, measures, definedIn, dependsOn (references {m} and {cube.m}) and readsTable (gold.<table>)."""
    out, measures = [], {}
    cubes = []
    for path in sorted(glob.glob(f"{model_dir}/cubes/*.yml")):
        text = re.sub(r"^\{%.*%\}\s*$", "", open(path).read(), flags=re.M)  # Jinja env switches
        cubes += yaml.safe_load(text)["cubes"]
    for cube in cubes:
        c = iri("cube", cube["name"])
        out.append(f"{c} {RDF_TYPE} <{S}Cube> .")
        if cube.get("sql_table"):
            out.append(f"{c} <{S}readsTable> {iri('table', cube['sql_table'].split('.')[-1])} .")
        for m in cube.get("measures", []):
            measures[(cube["name"], m["name"])] = m
    for (cname, mname), m in measures.items():
        node = iri("metric", f"{cname}.{mname}")
        out.append(f"{node} {RDF_TYPE} <{S}Metric> .")
        out.append(f"{node} <{S}definedIn> {iri('cube', cname)} .")
        sql = " ".join([str(m.get("sql", ""))] + [f["sql"] for f in m.get("filters", [])])
        for table in set(re.findall(r"gold\.([a-z_]+)", sql)):
            out.append(f"{node} <{S}readsTable> {iri('table', table)} .")
        for ref_cube, ref_member in REF.findall(sql):
            if ref_cube == "" and ref_member == "CUBE":
                continue
            target = (ref_cube or cname, ref_member)
            if target in measures and target != (cname, mname):
                out.append(f"{node} <{S}dependsOn> {iri('metric', '.'.join(target))} .")
    return out
```

Le script produit 60 triplets pour le modèle de Cube, 9 pour les contrats et 60 000 pour les commandes avec remboursement partiel.
Le graphe garde 59 triplets du modèle, car un `dependsOn` de `order_items.gross_margin_pct` vers `items_gross_revenue` est émis deux fois. 
Un seul point d'entrée relie ce qui était séparé : le modèle de Cube, les contrats SLA rédigés en prose, et la donnée.

**Question 1 : quelles métriques dépendent de `payments` ?** 
Une requête SPARQL avec un chemin de propriétés (`dependsOn*`, zéro ou plusieurs enchaînements) remonte toute dépendance directe ou indirecte.

Extrait du fichier `governance/queries/metrics_depending_on_payments.rq` :
```sparql
# Which metrics depend on the payments cube, directly or through another metric?
PREFIX s: <https://cslab.example/onto#>
PREFIX cube: <https://cslab.example/data/cube/>
SELECT DISTINCT ?metric
WHERE {
  ?metric s:dependsOn* ?base .
  ?base s:definedIn cube:payments .
}
ORDER BY ?metric
```

Pour savoir si la réponse SPARQL est juste, le test la compare à une référence indépendante du graphe : le SQL que Cube génère lui-même. 
Pour chaque mesure de la vue `commerce_metrics`, il demande à Cube ce SQL, regarde s'il lit la table `fct_payments`, puis vérifie que la liste obtenue est la même que celle de la requête.


**Question 2 : la donnée respecte-t-elle le contrat ?** 
Trois contrats SLA fictifs, rédigés en texte, plafonnent le remboursement partiel d'une commande à une part du revenu brut de ses lignes : 10 % pour le code `SLA-4H`, 5 % pour `SLA-24H`, 2 % pour `SLA-72H`. 
Le script lit ce plafond dans le texte de l'article 2 de chaque contrat.

Extrait du fichier `governance/sync_to_oxigraph.py` :
```python
def contract_triples(docs_dir: str) -> list[str]:
    """One Contract per contrat_<code>.md; the cap is read from article 2 ('ne peut pas dépasser 5 %')."""
    out = []
    for path in sorted(glob.glob(f"{docs_dir}/contrat_*.md")):
        text = open(path).read()
        code = re.search(r"code (SLA-\d+H)", text).group(1)
        article2 = text.split("## Article 2")[1].split("## Article 3")[0]
        cap = int(re.search(r"dépasser (\d+) %", article2).group(1)) / 100
        node = iri("contract", code)
        out += [f"{node} {RDF_TYPE} <{S}Contract> .", f"{node} <{S}slaCode> {lit(code)} .",
                f"{node} <{S}partialRefundCap> {lit(f'{cap:.2f}', 'decimal')} ."]
    return out
```

La requête compare chaque remboursement partiel au plafond de son contrat, comptes de test internes exclus, comme dans les métriques.

Extrait du fichier `governance/queries/refund_cap_breaches.rq` :
```sparql
# Partial refunds above the cap written in the contract of the customer's SLA code (article 2).
# Internal test orders are excluded, as in the metrics of the semantic layer.
PREFIX s: <https://cslab.example/onto#>
SELECT ?order ?sla
WHERE {
  ?order a s:Order ;
         s:customerSla ?sla ;
         s:grossItemsAmount ?gross ;
         s:refundedAmount ?refunded ;
         s:isInternalTest false .
  ?contract a s:Contract ;
            s:slaCode ?sla ;
            s:partialRefundCap ?cap .
  FILTER (?refunded > ?cap * ?gross)
}
ORDER BY ?order
```

Le second test compare l'ensemble des commandes trouvées au résultat de `tests/truth.py`, qui lit les CSV bruts du jeu de données.

### Ce qu'on observe

**Question 1**, extraite de `output/demo_3_5_sparql_dependencies.json`. 

Elle rend 7 métriques : `payments.collected_amount`, `payments.net_revenue`, `payments.net_revenue_share`, `payments.net_revenue_share_all_countries`, `payments.net_revenue_total`, `payments.net_revenue_total_all_countries` et `orders.aov_net`. 

La dernière est définie dans le cube `orders`, mais son numérateur est `net_revenue` : la dépendance est indirecte, et la requête la trouve parce qu'elle suit la chaîne.

Sur les 12 mesures exposées par la vue `commerce_metrics`, 5 lisent `fct_payments` dans le SQL généré et 7 ne la lisent pas. La projection RDF est d'accord sur les 12.

| Mesure exposée                    | SQL de Cube lit `fct_payments` | SPARQL dit "dépend" |
| --------------------------------- | ------------------------------ | ------------------- |
| `aov_net`                         | oui                            | oui                 |
| `collected_amount`                | oui                            | oui                 |
| `net_revenue`                     | oui                            | oui                 |
| `net_revenue_share`               | oui                            | oui                 |
| `net_revenue_share_all_countries` | oui                            | oui                 |
| `active_customers`                | non                            | non                 |
| `gross_margin_pct`                | non                            | non                 |
| `items_gross_revenue`             | non                            | non                 |
| `net_order_count`                 | non                            | non                 |
| `revenue_share`                   | non                            | non                 |
| `revenue_share_all_categories`    | non                            | non                 |
| `shipping_revenue`                | non                            | non                 |

**Limites** :  la référence du test est le SQL que Cube génère, et non une liste écrite à la main. Les deux totaux internes (`net_revenue_total` et sa variante) ne sont pas exposés par la vue, donc la comparaison ne les couvre pas. Le modèle et l'ontologie viennent de la même main : le test prouve que la projection reprend fidèlement le modèle, pas que le modèle est juste.

**Question 2**, extraite de `output/demo_3_5_contract_gap.json`. 

Dépassements du plafond, par code SLA :

| Code SLA  | SPARQL | Valeur de référence |
| --------- | ------ | ------------------- |
| `SLA-4H`  | 823    | 823                 |
| `SLA-24H` | 4276   | 4276                |
| `SLA-72H` | 3281   | 3281                |
| total     | 8380   | 8380                |

Commandes contrôlées par la valeur de référence : "11 876". 
Même ensemble de commandes des deux côtés : oui.

**Observations** : 
- Sur "11 876" commandes remboursées partiellement, "8 380" dépassent le plafond de leur contrat : "4 276" pour `SLA-24H`, "823" pour `SLA-4H`, "3 281" pour `SLA-72H`. 
- Un calcul indépendant en Python, qui reprend les plafonds en constantes et ne passe ni par dbt ni par RDF, trouve les mêmes nombres et le même ensemble de commandes.
- Le test montre deux choses : une question qui croise un texte de contrat et une table de faits se pose en une seule requête, et cette requête rend le même ensemble de commandes que le calcul de référence.


### Rejouer la démo

Commandes :
```bash
# 1. Question 1 : les métriques qui dépendent du cube payments, directement ou par une autre métrique
curl -s http://localhost:7878/query -H 'Content-Type: application/sparql-query' -H 'Accept: application/sparql-results+json' \
  --data-binary @governance/queries/metrics_depending_on_payments.rq \
  | jq -r '.results.bindings[].metric.value'

# 2. Question 2 : les remboursements partiels au-delà du plafond du contrat, comptés par code SLA
curl -s http://localhost:7878/query -H 'Content-Type: application/sparql-query' -H 'Accept: application/sparql-results+json' \
  --data-binary @governance/queries/refund_cap_breaches.rq \
  | jq -c '[.results.bindings[].sla.value] | group_by(.) | map({sla: .[0], orders: length})'

# 3. Les deux tests de la démo : la réponse 1 face au SQL que Cube génère, la réponse 2 face à la vérité terrain
docker compose --profile governance --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_5_sparql_dependencies.py tests/test_demo_3_5_contract_gap.py
```

Résultat de la commande n°1 :
```console
$ curl -s http://localhost:7878/query -H 'Content-Type: application/sparql-query' -H 'Accept: application/sparql-results+json' --data-binary @governance/queries/metrics_depending_on_payments.rq | jq -r '.results.bindings[].metric.value'
https://cslab.example/data/metric/orders.aov_net
https://cslab.example/data/metric/payments.collected_amount
https://cslab.example/data/metric/payments.net_revenue
https://cslab.example/data/metric/payments.net_revenue_share
https://cslab.example/data/metric/payments.net_revenue_share_all_countries
https://cslab.example/data/metric/payments.net_revenue_total
https://cslab.example/data/metric/payments.net_revenue_total_all_countries
```

Résultat de la commande n°2 :
```console
$ curl -s http://localhost:7878/query -H 'Content-Type: application/sparql-query' -H 'Accept: application/sparql-results+json' --data-binary @governance/queries/refund_cap_breaches.rq | jq -c '[.results.bindings[].sla.value] | group_by(.) | map({sla: .[0], orders: length})'
[{"sla":"SLA-24H","orders":4276},{"sla":"SLA-4H","orders":823},{"sla":"SLA-72H","orders":3281}]
```

Résultat de la commande n°3 :
```console
$ docker compose --profile governance --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_5_sparql_dependencies.py tests/test_demo_3_5_contract_gap.py
 Container cslab-tests-run-7a3cf502fbf4 Creating 
 Container cslab-tests-run-7a3cf502fbf4 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 2 items

tests/test_demo_3_5_sparql_dependencies.py::test_metrics_depending_on_payments PASSED [ 50%]
tests/test_demo_3_5_contract_gap.py::test_refund_cap_breaches PASSED     [100%]

============================== 2 passed in 5.98s ===============================
```



## Arrêter et nettoyer

`./demo.sh stop` arrête et supprime les conteneurs, dont ceux d'OpenMetadata et d'Oxigraph. Les volumes restent, dont celui du graphe d'Oxigraph. Le catalogue n'a pas de volume nommé dans `compose.yaml` : `./demo.sh governance` le reconstruit par l'ingestion à chaque démarrage. 
`./demo.sh reset` supprime aussi les volumes. 

# Synthèse

## Avantages, démontrés

- **Une règle d'accès écrite une fois dans la base protège chaque outil qui s'y connecte avec l'identité de son lecteur** : 
    - Avec `security_invoker`, la vue masquée respecte la politique par ligne. Sans cette option, elle la contourne.
- **Cube applique la même politique par ses deux interfaces** :
    - REST et SQL rendent la même coupe, la même erreur et le même masque.
- **Le catalogue ingère la gold de dbt 1.12.8 sans erreur** : 
    - Avec lignage, descriptions, propriétaire et tests, même hors de la plage de versions documentée.
- **Une question qui croise un contrat et la donnée se pose en une requête** :
    - Et rend le même ensemble qu'un calcul indépendant.
- **Un changement de règle touche un fichier dans le scénario B (Cube), contre quatre dans le scénario A** :
    - Et les lecteurs sans cache suivent en quelques secondes.

## Inconvénients et complexité cachée

- **La règle d'accès de B ne protège que la porte de Cube** :
    - Dans la base, le rôle `cube_reader` lit toutes les lignes, tout autre chemin vers la base doit être fermé.
- **La sécurité par ligne de Metabase est payante** : 
    - Le scénario A doit la porter dans PostgreSQL et gérer une connexion par rôle.
- **Un mode lecture seule d'agent ne suffit pas** :
    - Il laisse passer des `SELECT` avec effet de bord et le transport HTTP de DBHub n'a pas d'authentification par défaut.
- **Le catalogue décrit sans calculer** :
    - Une entité Metric n'a pas de champ de valeur, et rien ne signale qu'une règle a changé dans Cube.
- **La projection RDF est une copie à tenir à jour** :
    - Le modèle de Cube et le graphe vivent séparément. Le lab les resynchronise par un script.
- **Un cache de BI retarde la propagation** : 
    - La réponse périmée de Metabase tient au moins 30 secondes.

## Quand se passer d'un catalogue de données "Métier", d'une ontologie ou d'une règle d'accès dans la couche

### Un catalogue de données "Métier"

- L'entrepôt compte quelques dizaines de tables et leurs propriétaires se connaissent : un fichier de documentation versionné avec le projet dbt suffit.

### Une ontologie

- Aucune question ne croise un texte (contrat, politique) et la donnée, et aucun agent n'a besoin d'une carte du domaine.
- Les dépendances tiennent dans une table : une requête récursive suffit.
- Personne ne tient la synchronisation à jour : le graphe copie le modèle Cube et, sans régénération à chaque changement, décrit un modèle qui n'existe plus, et rien ne le signale.


### Une règle d'accès dans Cube

- Les outils BI lisent encore la base directement. La règle doit alors rester dans la base : écrite dans Cube seule, elle laisse ouverte toute lecture directe.

