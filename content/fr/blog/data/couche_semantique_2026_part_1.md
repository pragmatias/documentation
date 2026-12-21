---
Categories : ["Data"]
Tags : ["Couche sémantique","Cube","dbt","PostgreSQL","Superset","Metabase"]
series : ["Couche Semantique 2026"]
series_order : 1
title : "Couche sémantique 2026 (1/5) : Pourquoi une couche sémantique"
date : 2026-12-17
draft : true
toc: true
---

Cette série en cinq parties fait le point, à fin 2026, sur la couche sémantique dans une plateforme de données : où placer la définition d'un indicateur, comment l'écrire une seule fois, la gouverner, l'ouvrir aux agents IA et choisir un outil.

Dans cette première partie, nous allons poser le problème qui justifie une couche sémantique : un même indicateur, le chiffre d'affaires net, défini différemment selon l'outil qui le calcule. Nous verrons ce que décrit une couche sémantique, pourquoi une vue SQL ne suffit pas et les trois emplacements de la couche sémantique : l'outil de BI, l'entrepôt ou une couche externe.
Nous verrons aussi, dans le lab, une gold interrogée directement face à la même gold servie par [Cube](https://cube.dev/use-cases/semantic-layer) : quatre requêtes plausibles qui oublient chacune une règle, puis une règle écrite une fois et lue par six chemins qui rendent la même valeur.

<!--more-->

Le lab de cette partie tourne en local, sous WSL2 avec Docker : un commerce en ligne fictif généré avec une graine fixe, un entrepôt PostgreSQL 19 construit par dbt 1.12, Cube Core v1.8.37, et trois consommateurs, Superset, Metabase et Streamlit. Les parties suivantes y ajoutent leurs propres éléments.

> [!warning]
> Cette série reflète mes connaissances du sujet à fin 2026. Elle peut contenir des imprécisions, et des évolutions récentes (versions, statuts, prix) peuvent m'avoir échappé.

# Comprendre

## La problématique

### Quatre outils, un agent, cinq définitions

Imaginez le scénario suivant :
- Quatre équipes d'analystes utilisent chacune leur outil :
    - équipe A : [SAP BusinessObjects](https://www.sap.com/france/products/data-cloud/bi-platform.html), pour le reporting financier
    - équipe B : [Strategy](https://software.strategy.com/), pour les tableaux de bord opérationnels
    - équipe C : [Looker](https://cloud.google.com/looker), pour explorer les données
    - équipe D : [Power BI](https://www.microsoft.com/fr-fr/microsoft-fabric/features/power-bi), imposé pour profiter de la licence Microsoft de l'entreprise
- Chacun porte sa définition du "chiffre d'affaires net" (4 versions) : on exclut ou non les remboursements, les commandes de test, les commandes annulées. 
- Chaque équipe considère que sa définition est la vérité (référence). 
- L'équipe D souhaite interroger ses données en langage naturel ("Talk-to-Data") avec un agent IA qui génère du SQL à partir du schéma brut : cela produit une cinquième définition.

```mermaid
flowchart LR
  A["Équipe A<br/>SAP BusinessObjects"] --> D1["CA net, définition 1"]
  B["Équipe B<br/>Strategy"] --> D2["CA net, définition 2"]
  C["Équipe C<br/>Looker"] --> D3["CA net, définition 3"]
  D["Équipe D<br/>Power BI"] --> D4["CA net, définition 4"]
  IA["Équipe D<br/>Agent IA sur le schéma brut"] --> D5["CA net, définition 5"]
```

### Pourquoi chaque outil a sa définition

**Une explication courante : la performance.** 
Interroger l'entrepôt à chaque interaction de l'utilisateur serait trop lent pour un tableau de bord interactif. Plusieurs outils copient donc les données dans leur propre moteur de calcul, en mémoire, et calculent les indicateurs sur cette copie. 
Power BI s'appuie sur VertiPaq, Qlik sur un moteur associatif couplé à un stockage en colonnes en mémoire, Tableau sur Hyper pour les extraits seulement (en connexion directe, il interroge la base), et Strategy stocke ses Intelligent Cubes dans la mémoire de son serveur. Chaque copie vient alors avec sa propre définition des indicateurs.

**Une cause fonctionnelle : l'outil a besoin de la définition pour écrire la requête.** 
Pour interroger une ou plusieurs sources, un outil de BI doit savoir ce que sont un indicateur, une mesure, une dimension et leurs jointures. C'est à partir de cette définition que son moteur génère les requêtes et les adapte à chaque source.
Deux exemples le montrent, sur des outils qui interrogent directement la source :
- **Looker** n'a pas de moteur en mémoire. [LookML](https://docs.cloud.google.com/looker/docs/what-is-lookml?hl=fr) est un langage déclaratif que son générateur traduit en SQL, exécuté sur l'entrepôt. Ses définitions restent pourtant propres à Looker.
- **Power BI**, en mode [DirectQuery](https://learn.microsoft.com/fr-fr/power-bi/connect-data/desktop-directquery-about), n'importe aucune donnée : chaque visuel interroge la source. Les mesures [DAX](https://learn.microsoft.com/fr-fr/dax/) restent pourtant écrites dans le modèle sémantique, publié sans données, avec son seul schéma et ses métadonnées. C'est à partir de ce modèle que Power BI écrit le SQL.

Certains outils s'ouvrent pourtant aux autres : Looker ouvre son modèle à des outils tiers par des connecteurs (l'Open SQL Interface, des connecteurs Tableau et Power BI), et l'outil tiers interroge le modèle sans en recevoir la définition. 
La définition reste enfermée dans l'outil qui sait l'exécuter.

**Une cause organisationnelle : personne ne possède la définition.** 
Chaque équipe a choisi son outil pour son besoin et défini son chiffre sans propriétaire commun de la définition. La divergence existerait même avec des outils interchangeables, tant que personne ne porte la responsabilité et la propriété de l'indicateur "le chiffre d'affaires net".

## Le concept

### Trois sens du mot "sémantique"

- La **couche de métriques**, objet de cette série : elle définit des indicateurs métier et exécute ces définitions. 
    - Exemple : "chiffre d'affaires net = somme des montants payés moins les remboursements, commandes de test exclues" (une requête, un nombre). 
- L'**ontologie** (ou graphe de connaissances) décrit des entités et leurs relations. 
    - Exemple : "un client est titulaire d'un contrat, un contrat porte sur un produit, un produit appartient à une gamme". La question "quels clients ont un produit de la gamme X ?" se pose en suivant des relations, sans calculer d'indicateur. 
- L'**embedding vectoriel** du RAG mesure une similarité entre textes. 
    - Exemple : une recherche sur "avoir" retrouve un document qui parle de "remboursement", parce que les deux textes sont proches dans l'espace vectoriel. Aucune définition n'est appliquée, aucun nombre n'est garanti. 
    - Exemple : avant d'appeler une métrique, un agent cherche la bonne page de documentation. L'embedding l'aide à la trouver, il ne remplace pas la définition.

**Notre axe de lecture est la gouvernance** : un indicateur certifié une fois, consommé ensuite par la BI, l'analytique (notebooks, SQL libre) et les agents. L'interface change selon le consommateur, la définition reste unique.

### Qu'est-ce qu'une couche sémantique

Une couche sémantique est un modèle déclaratif, en général des fichiers texte, qui décrit :
- les **entités** et leurs jointures : une commande appartient à un client, porte des lignes et des paiements
- les **dimensions** : pays, canal, catégorie, date de commande
- les **mesures** brutes (la somme des montants) et les **métriques** construites dessus : simples, ratios, dérivées, cumulées 
- le **grain** de chaque entité, c'est-à-dire ce que représente une ligne : une commande, une ligne de commande, un paiement.

Chaque outil nomme ces notions à sa façon :

| Outil                                                                                        | Entité et grain                                                                                           | Jointure                                 | Dimension                      | Mesure ou métrique                                                    |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------ | --------------------------------------------------------------------- |
| [Cube](https://cube.dev/)                                                                    | `cube` sur une table ou une requête SQL, `primary_key: true` désigne la valeur qui identifie chaque ligne | `joins`                                  | `dimensions`                   | `measures`                                                            |
| [dbt (MetricFlow)](https://docs.getdbt.com/docs/build/about-metricflow?version=1.12)         | modèle sémantique rattaché à un modèle dbt, entité `type: primary`                                        | entités, qui servent de clés de jointure | `dimensions`                   | métriques simples, puis métriques composées (ratio, dérivée, cumulée) |
| [Looker (LookML)](https://docs.cloud.google.com/looker/docs/what-is-lookml?hl=fr)            | `view` liée à une table, `primary_key: yes`                                                               | `join` dans un `explore`                 | `dimension`                    | `measure`                                                             |
| [Power BI](https://www.microsoft.com/fr-fr/microsoft-fabric/features/power-bi)               | table du modèle, colonne unique du côté "un" d'une relation                                               | relation, avec sa cardinalité            | colonne qui filtre et regroupe | mesure DAX                                                            |
| [Snowflake Semantic Views](https://docs.snowflake.com/en/user-guide/views-semantic/overview) | table logique (`TABLES`) avec `PRIMARY KEY`                                                               | `RELATIONSHIPS`                          | `DIMENSIONS`                   | `FACTS` au niveau de la ligne, `METRICS` agrégées                     |
| [Databricks Metric Views](https://docs.databricks.com/aws/en/uc-semantics/metric-views/)     | `source`, la table de faits                                                                               | `joins`, plusieurs-à-un par défaut       | `fields`                       | `measures`                                                            |

> [!warning]
> Les noms bougent avec les versions : dbt a remplacé ses *measures* par des métriques simples dans la spécification de la version 1.12, et Databricks accepte encore `dimensions` à la place de `fields`.

Le consommateur demande "la métrique `net_revenue`, par pays". La couche choisit les tables, écrit les jointures, applique les filtres de la définition, agrège au bon grain et envoie le SQL à l'entrepôt. Le consommateur n'a ni à écrire ni à connaître ce SQL, et la même définition est exposée par plusieurs interfaces : SQL, REST, GraphQL ou MCP (pour les agents IA). 

```mermaid
flowchart TD
  BI[Outil BI] -->|SQL| L
  NB[Notebook] -->|REST / GraphQL| L
  AG[Agent IA] -->|MCP| L
  L["Couche sémantique<br/>net_revenue par pays"] -->|"SQL généré : tables,<br/>jointures, filtres, grain"| W[(Entrepôt)]
```

### Pourquoi une vue SQL ne suffit pas

Une vue non agrégée ne fige aucun grain : elle laisse l'agrégation à chaque outil consommateur, qui la fait à sa façon, et la divergence revient. Une vue agrégée ou une table agrégée fige au contraire un grain (par exemple une ligne par jour, pays et canal). Une métrique additive, une somme, se re-somme sans souci. Une métrique non additive (ratio, moyenne, comptage distinct) doit être recalculée depuis les données détaillées pour chaque combinaison de dimensions, ce qu'une table qui stocke le résultat ne sait pas faire.

Un exemple qui rend l'arithmétique visible : 
- Un taux de conversion : 
    - en janvier, 100 visites et 10 achats (10 %) 
    - en février, 300 visites et 60 achats (20 %)
- La moyenne des deux taux donne 15 %
- Le taux sur la période donne 70 achats pour 400 visites, soit 17,5 %
- Une table qui stocke le taux mensuel ne sait pas répondre "et sur l'année ?" sans repartir des achats et des visites

La couche stocke la définition, achats divisés par visites, et recalcule les deux composantes au grain de chaque question avant de diviser. dbt l'écrit en toutes lettres : une métrique `type: ratio` nomme une métrique au numérateur et une autre au dénominateur. Quand elles viennent de deux modèles sémantiques, MetricFlow calcule chacune dans sa sous-requête, joint les résultats sur les dimensions communes, puis divise.


### La part du total, et le filtre qui la fausse

Un autre indicateur non additif revient dans tous les tableaux de bord : la part de chaque catégorie, ou de chaque pays, dans le total (*share of total*). Elle demande deux agrégations à deux grains dans la même requête : la valeur du groupe, et le total de tous les groupes.

Le piège : 
- Si le total se calcule sur le périmètre de la requête, un filtre sur la dimension découpée filtre aussi le total : les parts se calculent entre les seules valeurs gardées, et un filtre sur un seul pays donne 100 %. 
- Deux définitions sont alors légitimes : "quelle part du périmètre filtré ?" et "quelle part de l'ensemble ?". 
- Power BI donne une fonction à chacune : dans une mesure DAX, `ALLSELECTED` garde les filtres venus de l'extérieur du visuel, un segment par exemple, et donne le total visuel. `ALL` ignore tous les filtres et donne le total général. 
- Looker, avec le type de mesure `percent_of_total`, répond à la question sur le périmètre filtré : la part se calcule après le retour de la requête, sur le total des lignes rendues et non sur toutes les lignes possibles, et devient nulle si la requête dépasse la limite de lignes. 

**La couche ne choisit pas pour vous, elle rend le choix explicite et nommé.**


## Trois emplacements de la couche sémantique

### Où vit la définition, et qui l'exécute

| Emplacement     | Où vit la définition                                                    | Exemples                                                             |
| --------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Dans l'outil BI | Dans le langage de modélisation d'un éditeur de BI, même quand il l'ouvre à d'autres outils | Univers BusinessObjects, modèle Power BI (DAX), LookML, Strategy Mosaic |
| Dans l'entrepôt | Dans un objet natif de l'entrepôt                                       | Snowflake Semantic Views, Databricks Metric Views, BigQuery measures |
| Couche externe  | Dans un service ou un outil placé entre l'entrepôt et les outils consommateurs, quel que soit l'outil de BI retenu | dbt Semantic Layer (MetricFlow), Cube, AtScale |

```mermaid
flowchart TD
  subgraph A["Dans l'outil BI"]
    T1["Outil BI<br/>(définition)"] --> E1[(Entrepôt)]
  end
  subgraph B["Dans l'entrepôt"]
    T2[Outils BI, agents] --> E2[("Entrepôt<br/>(définition)")]
  end
  subgraph C["Couche externe"]
    T3[Outils BI, agents] --> L3["Couche<br/>(définition)"] --> E3[(Entrepôt)]
  end
```

> [!Note]
> Le catalogue de données (OpenMetadata, DataHub, Collibra et d'autres) se situe à part : il documente où chaque définition vit et qui la gouverne, il ne l'exécute pas.

## Apache Ossie : faire voyager la définition d'un outil à l'autre

Les trois emplacements disent où vit la définition et qui l'exécute. Ils laissent une question ouverte : la définition peut-elle sortir de l'outil qui l'a écrite ? La cause fonctionnelle vue plus haut aboutit à un constat : la définition reste enfermée dans l'outil qui sait l'exécuter. Apache Ossie s'attaque à ce point précis.

**Ce qu'est Ossie** :
[Apache Ossie](https://ossie.apache.org/) est une spécification ouverte, un **format d'échange** : un fichier texte qui décrit un modèle sémantique pour qu'un outil, quel que soit son emplacement, le lise ou l'écrive. 
Le projet est né sous le nom d'Open Semantic Interchange (OSI), lancé par Snowflake le 23 septembre 2025 avec 17 partenaires (dont Salesforce, dbt Labs et Cube). La première version de sa spécification a été publiée [le 27 janvier 2026](https://www.snowflake.com/fr/blog/open-semantic-interchanges-specs-finalized/). 
La communauté l'a renommé en préparant l'incubation, pour éviter la confusion avec d'autres projets qui portent le sigle OSI, et il est entré [en incubation à l'Apache Software Foundation le 22 juin 2026](https://incubator.apache.org/projects/ossie.html). Le [billet qui l'annonce](https://ossie.apache.org/updates/ossie-enters-apache-incubator/), publié le 10 juillet, compte plus de 50 organisations participantes.
Ossie est présenté comme "an open specification for both semantic layer and ontology" : il vise les deux premiers sens du mot "sémantique", la couche de métriques et l'ontologie.

**Comment Ossie fonctionne** :
Un document Ossie est un fichier texte, en YAML ou en JSON, qui se versionne dans Git comme le reste du code. Le lab écrit le sien en JSON.

| Bloc             | Ce qu'il décrit                                                                               | Dans le lab                                                                             |
| ---------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `semantic_model` | le modèle : un nom, une description, puis les trois blocs suivants                            | `commerce`                                                                              |
| `datasets`       | une table physique, sa clé primaire et ses champs (un champ peut être marqué comme dimension) | `orders` (table `warehouse.gold.fct_orders`, clé `order_id`), `order_items`, `payments` |
| `relationships`  | les jointures : dataset de départ, dataset d'arrivée, colonnes de jointure                    | `order_items_to_orders` et `payments_to_orders`, sur `order_id`                         |
| `metrics`        | un nom, une description, une expression                                                       | cinq métriques, dont `net_revenue` et le panier moyen `aov_net`                         |

Chaque champ et chaque métrique porte son expression en SQL, rangée dans une liste de dialectes. Le lab n'en écrit qu'un, `ANSI_SQL`. La métrique `net_revenue` y devient `SUM(CASE WHEN NOT payments.is_internal_test THEN payments.paid_amount - payments.refunded_amount ELSE 0 END)` : la règle du chiffre d'affaires net, commandes de test exclues, tient dans le fichier.

Le document décrit et n'exécute rien. L'échange suit trois temps : un outil exporte sa définition, un autre la lit et la traduit dans son propre modèle (directement ou par un convertisseur), puis le moteur de ce second outil génère le SQL et l'envoie à l'entrepôt.

```mermaid
flowchart LR
    A["Outil source<br/>dbt, Snowflake, Cube, Mosaic"] -->|export| D["Document Ossie<br/>versionné dans Git"]
    D -->|import ou convertisseur| B["Outil cible<br/>son propre modèle"]
    B -->|SQL généré| W[("Entrepôt")]
```

**Qui lit et écrit Ossie** : les statuts ci-dessous datent de fin décembre 2026 et évoluent rapidement.

| Outil           | Ce qui existe                                                                                                   | Fourni par                                                                                    | Limite documentée                                                                                                                                                                                          |
| --------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| dbt             | dbt Core 1.12 lit les documents Ossie du dossier `osi/` et en écrit un dans `target/`                           | dbt, dans le produit                                                                          | Les cinq métriques du lab en deviennent sept à l'export, `aov_net` étant accompagnée de son numérateur et de son dénominateur. Six des sept emboîtent deux agrégats, comme `SUM(SUM(…))`. PostgreSQL refuse les quatre que le lab exécute, celles qui ne lisent qu'un dataset (partie 2)                                                                     |
| Snowflake       | deux fonctions système : exporter une Semantic View en YAML Ossie, créer une Semantic View depuis un YAML Ossie | Snowflake, en préversion                                                                      | L'export abandonne sans prévenir les relations qui ne sont pas des égalités (ASOF, RANGE). L'import ne lit que la version 0.1.1 et saute les champs et métriques sans expression `SNOWFLAKE` ou `ANSI_SQL` |
| Databricks      | un convertisseur dans les deux sens entre Ossie et les Metric Views                                             | dépôt `ossie-converters` du projet                                                            | Ne se connecte pas à l'espace de travail : il écrit les définitions sans les exécuter. Metric Views en version 1.1 seulement                                                                               |
| Cube            | export d'un modèle ou d'une vue en Ossie, import d'un document Ossie en fichiers Cube                           | Cube Cloud, en préversion activée par le support, et dépôt `ossie-converters` du projet       | Pré-agrégations, segments, hiérarchies et règles d'accès sont rangés dans une extension propre à Cube, que les autres outils ignorent                                                                      |
| Power BI        | un convertisseur dans les deux sens entre un modèle sémantique Power BI ou Fabric et Ossie, hors connexion      | dépôt `ossie-converters` du projet                                                            | Les mesures gardent leur DAX à l'import (traduction vers SQL en option). À l'export, seuls quelques agrégats SQL sont traduits, le reste devient une mesure `BLANK()` annotée                              |
| Looker          | un convertisseur d'Ossie vers LookML, dans un seul sens                                                         | dépôt `ossie-converters` du projet                                                            | "under active development". Toutes les jointures deviennent `left_outer`.                                                                                                                                  |
| Strategy Mosaic | import et export                                                                                                | Strategy, dans le produit                                                                     | L'export perd les filtres de sécurité, les ACL, les hiérarchies d'attributs et les niveaux de métrique                                                                                                     |

Pour Databricks, Power BI et Looker, l'échange passe par un convertisseur du dépôt du projet, qui produit des fichiers à déployer ensuite.
dbt, Snowflake, Cube et Mosaic, eux, le font dans leur produit. 


**Pourquoi le suivre dès maintenant** : si l'adoption suit, trois éléments devraient changer :
- **Le coût de bascule baisse** :
    - C'est la promesse du projet, "Write Once, Query Anywhere" : une définition écrite une fois et lue par plusieurs moteurs permettrait de changer d'outil sans réécrire chaque métrique.
- **Les emplacements se parlent** :
    - Dans le scénario de départ avec les quatre équipes, chaque outil pourrait lire la même définition du chiffre d'affaires net au lieu de porter la sienne. 
- **La définition devient trouvable** :
    - Un catalogue qui range les modèles sémantiques, comme l'intégration prévue à Apache Polaris, un catalogue open source de tables Iceberg, donnerait aux agents IA un endroit connu où lire une définition certifiée, sans connaître chaque outil.

**Ce qu'il faut garder en tête** :
- Le projet est encore extrêmement récent, même s'il y a maintenant plus de 50 organisations participantes.
- L'incubation ne dit rien de la maturité : [la mention de l'ASF reprise par le projet](https://github.com/apache/ossie/blob/main/DISCLAIMER) précise "le statut d'incubation ne reflète pas nécessairement l'exhaustivité ou la stabilité du code".
- Le lab s'appuie sur la version 0.1.1 de la spécification. 

**Ossie traverse donc les trois emplacements comme un axe de portabilité.**


# Expérimenter

Cette section permet de mettre en évidence et en pratique les différentes idées de la section "Comprendre" sur un jeu de données fictif et un environnement local (basé principalement sur Docker). 

## Deux scénarios

L'entrepôt du lab est organisé en trois couches : `raw` (données brutes), `silver` (données nettoyées) et `gold` (les tables que les outils lisent). Le lab compare deux façons de servir la gold aux consommateurs :

- **Scénario A, une gold soignée interrogée directement** :
    - Les tables gold sont propres, documentées et protégées par la sécurité au niveau des lignes de PostgreSQL (*row-level security (RLS)*). Chaque consommateur (un graphique Superset, une question Metabase, une application Streamlit, demain un agent) écrit son propre SQL. La règle métier vit dans chacun de ces SQL.
- **Scénario B, la même gold derrière Cube Core** :
    - Les règles sont écrites une fois, dans les fichiers YAML de Cube. 
    - Les consommateurs demandent un indicateur par son nom, par la SQL API ou par l'API REST.

Le scénario A est le contrepoids honnête de la série : une gold bien tenue répond déjà à beaucoup de besoins, et la question est ce que la couche ajoute par-dessus.

Le lab met en pratique un seul produit de l'emplacement "couche externe", Cube, face à une gold sans couche. Nous avons choisi Cube car il s'exécute en local et se branche sur PostgreSQL, pas parce que ce serait la meilleure solution pour une plateforme de données.

| Démo | Question                                                                                                                              | Scénario |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1.1  | Quatre requêtes SQL plausibles sur la gold rendent-elles le chiffre d'affaires net et le panier moyen de la référence ?               | A        |
| 1.2  | Une même requête SQL, envoyée par deux utilisateurs de la SQL API, rend-elle la valeur de référence de son périmètre ?                | B        |
| 1.3  | La moyenne des paniers moyens d'une table agrégée rend-elle le panier moyen ? Et Cube, sous cinq filtres ?                            | A et B   |
| 1.4  | Que vaut la part d'une catégorie ou d'un pays quand on filtre sur cette catégorie ou ce pays ?                                        | B        |
| 1.5  | Superset et Metabase, branchés sur la SQL API de Cube, rendent-ils la valeur de référence ? Que répond Cube à une connexion refusée ? | B        |
| 1.6  | `net_revenue` et `aov_net`, lus par huit chemins, rendent-ils la valeur de référence ?                                                | A et B   |

## L'environnement local

Tout le code source de l'expérimentation est dans le dépôt Git [cslab2026](https://github.com/pragmatias/cslab2026) : le fichier Compose, le projet dbt, le modèle Cube, les démos et les tests.
Les chemins de fichiers et les commandes de la série s'entendent depuis la racine de ce dépôt.

```bash
git clone https://github.com/pragmatias/cslab2026.git
cd cslab2026
```

### Vue d'ensemble

Le schéma suit la donnée du générateur jusqu'aux consommateurs. 
Les flèches en pointillé correspondent au scénario A : le consommateur écrit son propre SQL sur la gold. 
Les flèches pleines correspondent au scénario B : le consommateur demande un indicateur à Cube. 
Dans cette partie, Superset et Metabase ne lisent la gold qu'à travers Cube. 
`truth.py` reste hors de la chaîne : il recalcule les valeurs de référence depuis les CSV, et chaque lecture lui est comparée.


```mermaid
flowchart TD
    GEN["Générateur Faker<br/>graine 42, 5 tables CSV"]
    TRUTH["truth.py<br/>valeur de référence, Python pur"]
    subgraph PG["PostgreSQL 19 - entrepôt"]
        RAW[("raw")] -->|dbt 1.12| SILVER[("silver")] -->|dbt 1.12| GOLD[("gold<br/>sécurité par ligne")]
    end
    subgraph CUBE["Cube Core v1.8.37"]
        MODEL["Modèle YAML<br/>cubes, vue commerce_metrics,<br/>politique d'accès"]
        SQLAPI["SQL API<br/>port 15432"]
        REST["API REST<br/>port 4000"]
        MODEL --> SQLAPI
        MODEL --> REST
    end
    GEN -->|chargement| RAW
    GEN -.-> TRUTH
    GOLD --> MODEL
    GOLD -. "A" .-> SQLM["Requête SQL<br/>écrite à la main"]
    GOLD -. "A" .-> ST1["Streamlit, mode 1"]
    SQLAPI == "B" ==> SUP["Superset 6.1.0<br/>SQL Lab"]
    SQLAPI == "B" ==> MET["Metabase v0.65.8<br/>question native"]
    SQLAPI == "B" ==> ST2["Streamlit, mode 2"]
    REST == "B" ==> ST3["Streamlit, mode 3"]
```

### Les briques et leur rôle

| Brique                 | Version                              | Rôle dans le lab                                                                                                                                      | Scénario                       |
| ---------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Faker (Python 3.12.16) | 40.69.0                              | Génère le commerce fictif avec une graine fixe : cinq tables CSV, chargées telles quelles dans `raw`                                                  | A et B                         |
| PostgreSQL             | `19.0-alpine`                        | L'entrepôt (`raw`, `silver`, `gold`), avec la sécurité par ligne sur la gold ; héberge aussi les métadonnées de Superset et de Metabase               | A et B                         |
| dbt-core, dbt-postgres | 1.12.8, 1.11.0                       | Construit `silver` (typage, nettoyage) et `gold` (`dbt build`)                                                                                        | A et B                         |
| Cube Core              | `v1.8.37`                            | Porte la règle une fois : cubes et vue `commerce_metrics` en YAML, politique d'accès. La sert par la SQL API (protocole PostgreSQL) et par l'API REST | B                              |
| Superset               | 6.1.0, avec `psycopg2-binary` 2.9.13 | Outil de BI branché sur la SQL API de Cube                                                                                                            | B                              |
| Metabase               | `v0.65.8`                            | Outil de BI branché sur la SQL API de Cube                                                                                                            | B                              |
| Streamlit              | 1.68.0                               | Une page, trois chemins : SQL sur la gold (mode 1), SQL API (mode 2), API REST (mode 3)                                                               | A (mode 1) et B (modes 2 et 3) |
| `truth.py`             | Python pur                           | Recalcule chaque indicateur depuis les CSV, sans SQL, sans dbt et sans Cube                                                                           | Référence                      |

### Un entrepôt, des profils

Le lab tient dans un fichier `compose.yaml`, découpé en profils Docker Compose. 
Compose active des services par profil, un service sans profil est toujours actif. 
PostgreSQL n'a pas de profil : il porte l'entrepôt (`raw`, `silver`, `gold`) et les bases de métadonnées de Superset et de Metabase.

| Profil                                       | Service                             | Rôle                                                                           |
| -------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------ |
| (aucun)                                      | `postgres`                          | entrepôt et métadonnées des deux BI                                            |
| `data`                                       | `dbt-pipeline`                      | génération Faker, chargement dans `raw`, `dbt build` (une tâche, qui s'arrête) |
| `semantic`                                   | `cube`                              | Cube Core : API REST (port 4000) et SQL API (port 15432)                       |
| `bi-superset`, `bi-metabase`, `bi-streamlit` | `superset`, `metabase`, `streamlit` | les consommateurs                                                              |

Les parties suivantes ajoutent leurs profils : `semantic-preagg` (Cube Store, partie 2), `governance` (catalogue et ontologie, partie 3), `mcp-postgres`, `mcp-cube` et `mcp-contracts` (partie 4). 
Ce découpage limite les besoins en mémoire. À elle seule, la brique OpenMetadata 2.1.x demande au moins 6 Go de mémoire et 4 vCPUs d'après sa documentation, pour un déploiement Docker de quatre conteneurs. 

> [!info]
> PostgreSQL, Cube, Superset et Metabase ont chacun un plafond (`mem_limit`) : 512 Mo, 1 Go, 2 Go et 2 Go. Streamlit et dbt n'en ont pas. 
> Durant les tests, `docker stats` affichait environ 6,2 Go de mémoire utilisée avec tous les profils activés, OpenMetadata compris. Les 6 Go que demande sa documentation sont un minimum à prévoir, supérieur à ce qu'il a consommé ici.

Tous les services partagent le réseau de l'hôte (`network_mode: host`) et se joignent par `localhost` au prix de ports distincts par service (5432, 4000, 15432, 8088 pour Superset, 3000 pour Metabase, 8501 pour Streamlit) qui doivent être libres sur la machine.

### Versions et validation

Les versions du tableau "Les briques et leur rôle" sont figées : images Docker à tag précis, dépendances Python épinglées par empreinte. 
Le lab se pilote par deux scripts, lancés depuis sa racine : 
- `demo.sh` présente et exécute les démos :
    - `./demo.sh` liste les démos
    - `./demo.sh 1.2` affiche la fiche d'une démo (question, services, accès, sortie, commandes, validation)
    - `./demo.sh 1.2 --run` exécute ses commandes et garde ce qu'elles affichent dans `output/demos/demo_1_2.log`. 
    - Une ligne qui commence par `#$` se tape à la main, sans ce préfixe : `--run` ne la lance jamais (session interactive, mot de passe demandé). 
- `validate.sh` vérifie les résultats :
    - `./validate.sh` est la seule commande de validation. Elle repart de zéro (volume PostgreSQL supprimé, jeu de données régénéré, gold reconstruite, outils démarrés, tests lancés) 
    - `./validate.sh 1` rejoue la partie 1
    - `./validate.sh 1.2` rejoue uniquement la démo 1.2


## Le jeu de données

Un commerce en ligne fictif, généré par Faker avec une graine fixe. 

Les cinq tables : 
- `customers` (pays, canal d'acquisition)
- `products` (trois catégories : `electronics`, `home`, `apparel`)
- `orders`
- `order_items` (les lignes de commande, avec prix et coût unitaires)
- `payments` (une commande peut être payée en deux fois, puis remboursée en tout ou en partie)

```mermaid
erDiagram
    customers ||--o{ orders : "passe"
    orders ||--|{ order_items : "contient"
    products ||--o{ order_items : "figure dans"
    orders ||--o{ payments : "est réglée par"
    customers {
        string customer_id PK
    }
    orders {
        string order_id PK
        string customer_id FK
    }
    order_items {
        string order_item_id PK
        string order_id FK
        string product_id FK
    }
    products {
        string product_id PK
    }
    payments {
        string payment_id PK
        string order_id FK
    }
```

Les volumes et les cas particuliers sont des constantes du générateur :

Extrait du fichier `dbt/scripts/generate_data.py#parameters` : 
```python
SEED = 42
AS_OF = datetime(2026, 11, 30, 23, 59, 59)  # reference date of the 30/90-day windows, never now()
START = datetime(2025, 12, 1)                # 365 days of orders, up to AS_OF
N_CUSTOMERS, N_PRODUCTS = 50_000, 300
N_ORDERS, N_ITEMS, N_PAYMENTS = 150_000, 340_000, 195_000
N_CANCELLED = 7_500        # 5 %: no payment
N_MULTI = 52_500           # 35 %: >= 2 lines and exactly 2 payments
N_LATE = 3_000             # 2 %: first payment > 48 h after the order
N_REFUNDED = 6_000         # 4 %: every payment fully refunded
N_PARTIAL = 12_000         # 8 %: one partial refund, 1 % to 15 % of the items' gross revenue
N_INTERNAL = 1_500         # 1 %: internal test orders
COUNTRIES = {"FR": 0.40, "DE": 0.25, "ES": 0.20, "US": 0.15}
CHANNELS = {"organic": 0.50, "paid_search": 0.30, "referral": 0.20}
SLA_CODES = {"SLA-4H": 0.20, "SLA-24H": 0.50, "SLA-72H": 0.30}  # independent of country
QTY_WEIGHTS = {  # P(quantity = 1, 2, 3) per country: baskets are larger in the US, smaller in ES
    "FR": [0.70, 0.20, 0.10], "DE": [0.78, 0.16, 0.06], "ES": [0.92, 0.07, 0.01], "US": [0.30, 0.30, 0.40],
}
PROMO_QTY_WEIGHTS = [0.90, 0.09, 0.01]  # from 20 November: many small impulse orders
SHIPPING = {"FR": "4.90", "DE": "5.90", "ES": "5.90", "US": "12.90"}  # free from 100.00 of items
```

Chaque ligne fixe un cas que les règles métier doivent traiter : 
- Les 7 500 commandes annulées n'ont aucun paiement
- Les 52 500 commandes "multi" ont au moins deux lignes et exactement deux paiements
- Les 1 500 commandes de test interne doivent sortir des chiffres
- La date `AS_OF` fige les fenêtres glissantes : aucun résultat ne dépend du jour où l'on rejoue le lab
- Les prix et les montants remboursés sont tirés de lois fixes, sans viser une valeur d'indicateur
- Les paniers, eux, ne sont pas homogènes, comme dans une vraie boutique : la quantité par ligne dépend du pays (paniers plus gros aux États-Unis, plus petits en Espagne), du canal d'acquisition (une fois sur quatre, un client "referral" ajoute une unité et un client "paid_search" n'en prend qu'une) et d'une promotion du 20 au 30 novembre (beaucoup de petits paniers, 1,6 fois plus de commandes).

Les données passent ensuite en trois couches dans PostgreSQL 19 : 
- `raw` : les CSV chargés tels quels
- `silver` : typage et nettoyage par dbt
- `gold` : les tables que les outils lisent. 

La table centrale de la gold, `gold.fct_orders`, porte une ligne par commande, avec les montants des lignes et des paiements déjà sommés à leur propre grain.

La définition de référence, fixée avant toute mesure, tient en quatre règles :
- `net_revenue` : somme de (`paid_amount` − `refunded_amount`) sur les paiements, commandes de test interne exclues
- `net_order_count` : nombre de commandes ni annulées ni de test
- `aov_net`, le panier moyen net (*average order value*) : `net_revenue` divisé par `net_order_count`, un ratio de deux sommes
- `gross_margin_pct`, la marge brute : somme de (revenu − coût) des lignes divisée par la somme du revenu des lignes, frais de port non compris ; commandes annulées et commandes de test interne exclues, remboursements non déduits

Un script Python (`tests/truth.py`) recalcule chaque indicateur depuis les CSV générés, à son propre grain, sans SQL, sans dbt et sans Cube : c'est la référence à laquelle chaque démo compare ses résultats.

## Préparer le lab

`./demo.sh setup` affiche les six commandes qui préparent le lab.
`./demo.sh setup --run` les lance l'une après l'autre et garde leur sortie dans `output/demos/setup.log`. 
Chaque commande se lance depuis la racine du lab.

### L'entrepôt

`init_dirs.sh` crée le fichier `.env` (les mots de passe du lab) et les dossiers nécessaires. 
Après la construction des images, PostgreSQL démarre, puis `dbt-pipeline` génère le jeu de données, le charge dans `raw` et construit `silver` et `gold`.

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

La commande n°1 n'affiche rien.

Résultat de la commande n°2 :
```console
$ docker compose --profile data --profile semantic --profile bi-superset --profile bi-metabase --profile bi-streamlit build
 Image cslab-app:1 Building 
 Image cslab-app:1 Building 
 Image cslab-superset:6.1.0 Building 
 Image cslab-dbt:1 Building 
[…]
 Image cslab-app:1 Built 
 Image cslab-superset:6.1.0 Built 
 Image cslab-app:1 Built 
 Image cslab-dbt:1 Built 
```

Résultat de la commande n°3 :
```console
$ docker compose up -d --wait postgres
 Container cslab-postgres-1 Creating 
 Container cslab-postgres-1 Created 
 Container cslab-postgres-1 Starting 
 Container cslab-postgres-1 Started 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
```

Résultat de la commande n°4 :
```console
$ docker compose --profile data run --rm dbt-pipeline
 Container cslab-postgres-1 Running 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-dbt-pipeline-run-7296f1a19fdc Creating 
 Container cslab-dbt-pipeline-run-7296f1a19fdc Created 
{"customers": 50000, "products": 300, "orders": 150000, "order_items": 340000, "payments": 195000}
raw.customers: 50000 rows
raw.products: 300 rows
raw.orders: 150000 rows
raw.order_items: 340000 rows
raw.payments: 195000 rows
10:57:39  Running with dbt=1.12.8
10:57:39  Registered adapter: postgres=1.11.0
10:57:39  Unable to do partial parsing because saved manifest not found. Starting full parse.
10:57:40  Found 14 models, 3 operations, 13 data tests, 5 sources, 7 metrics, 482 macros, 3 semantic models
10:57:40  
10:57:40  Concurrency: 4 threads (target='lab')
10:57:40  
10:57:40  1 of 27 START sql table model gold.metricflow_time_spine ....................... [RUN]
[…]
10:57:45  
10:57:45  Finished running 3 project hooks, 8 table models, 13 data tests, 6 view models in 0 hours 0 minutes and 4.49 seconds (4.49s).
10:57:45  
10:57:45  Completed successfully
10:57:45  
10:57:45  Done. PASS=30 WARN=0 ERROR=0 SKIP=0 NO-OP=0 REUSED=0 TOTAL=30
10:57:46  Running with dbt=1.12.8
10:57:46  Registered adapter: postgres=1.11.0
10:57:47  Building catalog
10:57:47  Catalog written to /tmp/dbt-target/catalog.json
```


### Cube et les outils de BI

Cube, Superset, Metabase et Streamlit démarrent ensemble.
`--wait` attend que chacun réponde à son contrôle de santé. 
La commande n°6 crée le compte administrateur de Metabase au premier démarrage.

Commandes :
```bash
# 5. Démarrer Cube, Superset, Metabase et Streamlit
docker compose --profile semantic --profile bi-superset --profile bi-metabase --profile bi-streamlit up -d --wait cube superset metabase streamlit

# 6. Créer le compte administrateur de Metabase (sans effet s'il existe déjà)
docker compose --profile semantic run --rm -T tests python /lab/metabase/init_metabase.py
```

Résultat de la commande n°5 :
```console
$ docker compose --profile semantic --profile bi-superset --profile bi-metabase --profile bi-streamlit up -d --wait cube superset metabase streamlit
 Container cslab-postgres-1 Running 
 Container cslab-superset-1 Creating 
 Container cslab-metabase-1 Creating 
 Container cslab-cube-1 Creating 
 Container cslab-streamlit-1 Creating 
 Container cslab-streamlit-1 Created 
 Container cslab-metabase-1 Created 
 Container cslab-cube-1 Created 
 Container cslab-superset-1 Created 
 Container cslab-postgres-1 Waiting 
[…]
 Container cslab-streamlit-1 Healthy 
 Container cslab-postgres-1 Healthy 
 Container cslab-cube-1 Healthy 
 Container cslab-superset-1 Healthy 
 Container cslab-metabase-1 Healthy 
```

Résultat de la commande n°6 :
```console
$ docker compose --profile semantic run --rm -T tests python /lab/metabase/init_metabase.py
 Container cslab-tests-run-60873872fdee Creating 
 Container cslab-tests-run-60873872fdee Created 
metabase: admin created
```

Le script crée le compte administrateur et affiche `metabase: admin created`. Le compte vit dans la base de métadonnées de Metabase : si `setup` est relancé sans que cette base ait été supprimée, le script trouve un utilisateur, affiche `metabase: already set up` et ne change rien.

| Outil         | Adresse                            | Connexion                                    |
| ------------- | ---------------------------------- | -------------------------------------------- |
| Superset      | http://localhost:8088              | `admin` / `admin`                            |
| Metabase      | http://localhost:3000              | `admin@cslab.org` / `admin`                  |
| Streamlit     | http://localhost:8501              | aucune                                       |
| Cube, SQL API | `localhost:15432`, base `cube`     | `cube_global` ou `cube_manager_fr` / `admin` |
| PostgreSQL    | `localhost:5432`, base `warehouse` | `role_global` ou `role_manager_fr` / `admin` |

### Rejouer une démo, la valider

Chaque démo a sa fiche (`./demo.sh 1.3`) et sa commande de validation (`./validate.sh 1.3`). 

Le script de validation repart de zéro comme pour tout le lab, démarre seulement les services dont les tests de la démo ont besoin, lance ces tests, puis arrête tout : 
- Avec `--keep` (`./validate.sh 1.3 --keep`), les services restent démarrés. 
- Comme il supprime le volume PostgreSQL, lancez-le après vos manipulations, pas pendant. 
- `./validate.sh 1` valide toute la partie, test du jeu de données compris.
- `./validate.sh --list` affiche les tests de chaque démo. 

Un test réécrit dans `output/` le fichier que la démo cite. 
`git diff output/` montre l'écart avec la passe publiée si vous utilisez Git.

## Démo 1.1 : Quatre requêtes plausibles, une règle oubliée chacune

Dans le scénario A, chaque consommateur réécrit la règle. Cette démo mesure ce que coûte une seule règle oubliée.

**Fiche** (`./demo.sh 1.1`) :
- Question : Quatre requêtes SQL plausibles sur la gold rendent-elles le chiffre d'affaires net et le panier moyen de la référence ?
- Prérequis : `./demo.sh setup`
- Services : `postgres`
- Accès : PostgreSQL : `localhost:5432`, base `warehouse`, `role_global` (mot de passe `admin`)
- Sortie : `output/demo_1_1_divergence.json`
- Validation : `./validate.sh 1.1`

### Le protocole

Nous avons écrit quatre requêtes SQL sur `gold.fct_orders`. Chacune calcule `net_revenue` et le dénominateur du panier moyen, et oublie une seule règle, pour que l'écart s'impute à cette seule omission. Le script les lance sur la gold sous `role_global` et compare chaque paire à la valeur de référence de `tests/truth.py`.

Extrait du fichier `examples/demo_1_1_divergence.py` :
```python
NAIVE = {
    "refunds ignored": """
        SELECT sum(paid_amount) FILTER (WHERE NOT is_internal_test),
               count(*) FILTER (WHERE NOT is_cancelled AND NOT is_internal_test)
        FROM gold.fct_orders""",
    "test orders included": """
        SELECT sum(paid_amount - refunded_amount),
               count(*) FILTER (WHERE NOT is_cancelled)
        FROM gold.fct_orders""",
    "cancelled orders counted": """
        SELECT sum(paid_amount - refunded_amount) FILTER (WHERE NOT is_internal_test),
               count(*) FILTER (WHERE NOT is_internal_test)
        FROM gold.fct_orders""",
    "joined to order lines": """
        SELECT sum(o.paid_amount - o.refunded_amount) FILTER (WHERE NOT o.is_internal_test),
               count(DISTINCT o.order_id) FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test)
        FROM gold.fct_orders o JOIN gold.fct_order_items i USING (order_id)""",
}
```

La dernière joint les lignes de commande pour pouvoir, plus tard, filtrer par catégorie : elle compte bien les commandes distinctes, mais somme les montants de la commande une fois par ligne.

### Ce qu'on observe

Tableau extrait de `output/demo_1_1_divergence.json`, montants en euros et écarts rapportés à la valeur de référence :

| Requête                  | `net_revenue` | écart    | `aov_net` | écart    |
| ------------------------ | ------------- | -------- | --------- | -------- |
| valeur de référence      | 74608735.31   | -        | 528.90    | -        |
| refunds ignored          | 78443259.95   | 5.14 %   | 556.09    | 5.14 %   |
| test orders included     | 75367071.42   | 1.02 %   | 528.89    | -0.00 %  |
| cancelled orders counted | 74608735.31   | 0.00 %   | 502.42    | -5.01 %  |
| joined to order lines    | 207767529.58  | 178.48 % | 1472.87   | 178.48 % |

Trois lectures : 
- Chaque requête paraît raisonnable à sa lecture, et aucune ne plante : elles rendent un nombre, bien formaté. 
- Une omission peut rester invisible sur un indicateur et fausser l'autre. 
    - Compter les commandes annulées ne change pas `net_revenue`, puisqu'elles n'ont aucun paiement, mais fait baisser le panier moyen de 5,01 %. 
    - Inclure les commandes de test fait monter `net_revenue` de 1,02 % et laisse le panier moyen à un centime près (528,89 contre 528,90), parce que le numérateur et le dénominateur gagnent à peu près la même proportion. 
    - Un contrôle qui ne regarderait que le panier moyen validerait la seconde requête.
    - Un contrôle sur le seul chiffre d'affaires validerait la troisième. 
- La jointure aux lignes de commande produit l'écart le plus fort : +178,48 %. 
    - La démo 2.2 nomme ce piège (*fan-out*, démultiplication des lignes par une jointure) et montre comment Cube l'évite.

Ces écarts ne se généralisent pas : ils viennent d'une variante par règle, choisie pour la lisibilité, sur un jeu synthétique. 


### Rejouer la démo

Commandes :
```bash
# 1. Lancer les quatre requêtes sur la gold (role_global) et les comparer à truth.py
docker compose --profile data run --rm -T tests python examples/demo_1_1_divergence.py

# 2. Le test de la démo : chaque requête s'écarte de la référence sur au moins un des deux indicateurs
docker compose --profile data run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_1_divergence.py::test_every_naive_query_drifts
```

Résultat de la commande n°1 :
```console
$ docker compose --profile data run --rm -T tests python examples/demo_1_1_divergence.py
 Container cslab-tests-run-f26bde6b978c Creating 
 Container cslab-tests-run-f26bde6b978c Created 
{
  "reference": {
    "net_revenue": "74608735.31",
    "aov_net": "528.90"
  },
  "queries": {
    "refunds ignored": {
      "net_revenue": "78443259.95",
      "net_revenue_gap_pct": "5.14",
      "aov_net": "556.09",
      "aov_net_gap_pct": "5.14"
    },
[…]
    }
  }
}
```

Résultat de la commande n°2 :
```console
$ docker compose --profile data run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_1_divergence.py::test_every_naive_query_drifts
 Container cslab-tests-run-ab334b10ba16 Creating 
 Container cslab-tests-run-ab334b10ba16 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 1 item

tests/test_demo_1_1_divergence.py::test_every_naive_query_drifts PASSED  [100%]

============================== 1 passed in 3.40s ===============================
```


#### Explorer à la main

La fiche propose une session `psql` sur la gold, sous `role_global`. Tapez la commande ci-dessous, entrez le mot de passe `PG_GLOBAL_PASSWORD` de `.env` (`admin`), puis collez une des quatre requêtes et corrigez-la. 
```bash
# 3. Pour aller plus loin, à la main, hors de --run (session interactive, mot de passe PG_GLOBAL_PASSWORD de .env) : la gold en role_global, pour y coller une requête de examples/demo_1_1_divergence.py et la corriger
docker compose exec postgres psql -h localhost -U role_global warehouse
```


## Démo 1.2 : La règle écrite une fois dans Cube

Dans le scénario B, la règle est écrite une fois, dans le YAML de Cube, et chaque consommateur la lit par une vue. Cette démo envoie la même requête SQL sous deux utilisateurs et vérifie que chacun lit la valeur de référence de son périmètre.

**Fiche** (`./demo.sh 1.2`) :
- Question : Une même requête SQL, envoyée par deux utilisateurs de la SQL API, rend-elle la valeur de référence de son périmètre ?
- Prérequis : `./demo.sh setup`
- Services : `postgres`, `cube`
- Accès : Cube, SQL API : `localhost:15432`, base `cube`, `cube_global` ou `cube_manager_fr` (mots de passe : `admin`)
- Sortie : `output/demo_1_2_rule_once.json`
- Validation : `./validate.sh 1.2`

### Le protocole

Le modèle est dans `cube/model/`. 
Chaque mesure est déclarée sur le cube de son grain.

`net_revenue` se base sur le cube `payments`, une ligne par paiement, et porte elle-même l'exclusion des commandes de test.

Extrait du fichier `cube/model/cubes/payments.yml` :
```yaml
      - name: net_revenue
        description: Amount paid minus amount refunded, internal test orders excluded.
        type: sum
        sql: "{CUBE}.paid_amount - {CUBE}.refunded_amount"
        filters:
          - sql: "NOT {CUBE}.is_internal_test"
```

Détail :
- `type: sum` dit comment agréger
- `sql` donne l'expression sommée, où `{CUBE}` désigne la table du cube (`gold.fct_payments`)
- `filters` ajoute une condition propre à la mesure, appliquée quelle que soit la question posée.

Le panier moyen combine deux mesures de deux cubes. Son dénominateur, `net_order_count`, se base sur le cube `orders`, une ligne par commande.

Extrait du fichier `cube/model/cubes/orders.yml` :
```yaml
      - name: net_order_count
        description: Orders neither cancelled nor internal tests.
        type: count
        filters:
          - sql: "NOT {CUBE}.is_cancelled AND NOT {CUBE}.is_internal_test"
```

Le ratio se déclare ensuite comme une mesure de type `number`, calculée à partir de mesures déjà agrégées.

Extrait du fichier `cube/model/cubes/orders.yml` :
```yaml
      - name: aov_net
        description: Net average order value = net revenue / net orders (ratio of sums, never an average of averages).
        type: number
        sql: "1.0 * {payments.net_revenue} / NULLIF({net_order_count}, 0)"
```

Les mesures `{payments.net_revenue}` et `{net_order_count}` sont agrégées d'abord, chacune à son grain, puis divisées : c'est le ratio de deux sommes, quel que soit le regroupement demandé. 
`NULLIF` évite la division par zéro sur un groupe vide, et `1.0 *` force une division décimale. 

Enfin, une vue choisit ce que voient les consommateurs, et par quel chemin de jointure.

Fichier `cube/model/views/commerce_metrics.yml` :
```yaml
# The one entry point of the consumers (BI, Streamlit, agents): the members they may use.
views:
  - name: commerce_metrics
    cubes:
      - join_path: orders
        includes: [order_ts, country, acquisition_channel, status, net_order_count, aov_net, shipping_revenue]
      - join_path: orders.payments
        includes: [payment_method, collected_amount, net_revenue, net_revenue_share, net_revenue_share_all_countries]
      - join_path: orders.order_items
        includes: [category, unit_cost, items_gross_revenue, gross_margin_pct, revenue_share, revenue_share_all_categories]
      - join_path: orders.customers
        includes: [customer_email, active_customers]

    # region: access_policy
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
    # endregion: access_policy
```

Les consommateurs branchés sur Cube (Superset, Metabase, Streamlit en modes 2 et 3 et, en partie 4, les agents du serveur MCP Cube) n'interrogent que `commerce_metrics` : ni les cubes, ni les membres que la vue ne liste pas. 
La politique d'accès en fin de fichier (`access_policy`) restreint en plus le groupe `manager_fr` : coût unitaire caché, adresse électronique masquée, lignes limitées à la France.

Le script envoie une requête à la SQL API, sous `cube_global` puis sous `cube_manager_fr`, compare chaque paire à `tests/truth.py`, puis lit la liste des membres de la vue dans l'API de métadonnées de Cube. Dans cette requête, `MEASURE()` demande à Cube la mesure agrégée.

Extrait du fichier `examples/demo_1_2_rule_once.py` :
```python
SQL = "SELECT MEASURE(net_revenue) AS net_revenue, MEASURE(aov_net) AS aov_net FROM commerce_metrics"
```

### Ce qu'on observe

Tableau extrait de `output/demo_1_2_rule_once.json` avec les montants en euros :

| Utilisateur     | `net_revenue` | valeur de référence | `aov_net` | valeur de référence |
| --------------- | ------------- | ------------------- | --------- | ------------------- |
| cube_global     | 74608735.31   | 74608735.31         | 528.90    | 528.90              |
| cube_manager_fr | 29623901.67   | 29623901.67         | 528.79    | 528.79              |

La requête est la même, au caractère près, et ne contient aucune règle : ni exclusion des tests, ni filtre sur le pays. 
Le filtre France vient de l'utilisateur, par la politique d'accès. 
Chaque utilisateur retrouve la valeur de référence de son périmètre. 
La vue expose 20 membres, exactement ceux que listent ses `includes`.


### Rejouer la démo

Commandes :
```bash
# 1. Démarrer Cube (sans effet s'il tourne déjà)
docker compose --profile semantic up -d --wait cube

# 2. Lire la vue commerce_metrics sous cube_global puis sous cube_manager_fr, et lister ses membres
docker compose --profile semantic run --rm -T tests python examples/demo_1_2_rule_once.py

# 3. Les tests de la démo : chaque utilisateur lit la vérité terrain de son périmètre
docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_2_rule_once.py
```

Résultat de la commande n°1 :
```console
$ docker compose --profile semantic up -d --wait cube
 Container cslab-postgres-1 Running 
 Container cslab-cube-1 Running 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-postgres-1 Waiting 
 Container cslab-cube-1 Waiting 
 Container cslab-cube-1 Healthy 
 Container cslab-postgres-1 Healthy 
```

Résultat de la commande n°2 :
```console
$ docker compose --profile semantic run --rm -T tests python examples/demo_1_2_rule_once.py
 Container cslab-tests-run-f6440e35d82c Creating 
 Container cslab-tests-run-f6440e35d82c Created 
{
  "query": "SELECT MEASURE(net_revenue) AS net_revenue, MEASURE(aov_net) AS aov_net FROM commerce_metrics",
  "users": {
    "cube_global": {
      "net_revenue": "74608735.31",
      "aov_net": "528.90",
      "truth": {
        "net_revenue": "74608735.31",
        "aov_net": "528.90"
      }
    },
    "cube_manager_fr": {
      "net_revenue": "29623901.67",
      "aov_net": "528.79",
      "truth": {
        "net_revenue": "29623901.67",
        "aov_net": "528.79"
      }
    }
  },
  "view_members": [
    "acquisition_channel",
    "active_customers",
    "aov_net",
[…]
    "unit_cost"
  ]
}
```

Résultat de la commande n°3 :
```console
$ docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_2_rule_once.py
 Container cslab-tests-run-5b59cfbe0331 Creating 
 Container cslab-tests-run-5b59cfbe0331 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 2 items

tests/test_demo_1_2_rule_once.py::test_one_query_two_users_ground_truth PASSED [ 50%]
tests/test_demo_1_2_rule_once.py::test_view_exposes_only_its_includes PASSED [100%]

============================== 2 passed in 3.76s ===============================
```


#### Explorer à la main

La fiche propose la même requête par `psql`, comme un outil de BI branché sur la SQL API. Tapez chaque commande ci-dessous, entrez le mot de passe de l'utilisateur, `admin` dans le lab (variables `CUBE_SQL_GLOBAL_PASSWORD`, puis `CUBE_SQL_MANAGER_FR_PASSWORD` du fichier `.env`), et comparez la sortie à sa ligne du tableau.
```bash
# 4. Pour aller plus loin, à la main, hors de --run (mots de passe CUBE_SQL_GLOBAL_PASSWORD puis CUBE_SQL_MANAGER_FR_PASSWORD de .env) : la même requête par psql, comme un outil de BI
docker compose exec postgres psql -h localhost -p 15432 -U cube_global cube -c "SELECT MEASURE(net_revenue) AS net_revenue, MEASURE(aov_net) AS aov_net FROM commerce_metrics"

docker compose exec postgres psql -h localhost -p 15432 -U cube_manager_fr cube -c "SELECT MEASURE(net_revenue) AS net_revenue, MEASURE(aov_net) AS aov_net FROM commerce_metrics"
```

## Démo 1.3 : Le ratio non additif

Dans le scénario A, une table agrégée stocke un ratio par ligne, et un tableau de bord en fait la moyenne. 
Cette démo mesure l'écart avec le ratio global, puis vérifie que Cube rend le ratio global sous cinq filtres.

**Fiche** (`./demo.sh 1.3`) :
- Question : La moyenne des paniers moyens d'une table agrégée rend-elle le panier moyen ? Et Cube, sous cinq filtres ?
- Prérequis : `./demo.sh setup`
- Services : `postgres`, `cube`
- Accès : PostgreSQL (`localhost:5432`, base `warehouse`, `role_global` (mot de passe `admin`)), Cube (SQL API : `localhost:15432`, base `cube`, `cube_global` (mot de passe `admin`))
- Sortie : `output/demo_1_3_average_of_averages.json`, `output/demo_1_3_ratio_cube.json`
- Validation : `./validate.sh 1.3`

### Le protocole

La démo construit une table agrégée dans le scénario A, `gold.daily_sales`, au grain jour x pays x canal d'acquisition. 
Chaque ligne porte ses sommes et ses deux ratios.

Extrait du fichier `dbt/project/models/marts/daily_sales.sql` :
```sql
-- Daily gold table, grain: day x country x acquisition channel. The ratios are computed per row:
-- they are right for that row, and wrong as soon as a tool averages them over several rows.
select order_date, country, acquisition_channel,
       count(*) filter (where not is_cancelled and not is_internal_test)            as net_orders,
       sum(paid_amount - refunded_amount) filter (where not is_internal_test)       as net_revenue,
       round(sum(paid_amount - refunded_amount) filter (where not is_internal_test)
             / nullif(count(*) filter (where not is_cancelled and not is_internal_test), 0), 2) as aov_net,
       sum(items_gross_amount) filter (where not is_cancelled and not is_internal_test)                      as items_gross_revenue,
       sum(items_cost_amount)  filter (where not is_cancelled and not is_internal_test)                      as items_cost,
       round((sum(items_gross_amount - items_cost_amount) filter (where not is_cancelled and not is_internal_test))
             / nullif(sum(items_gross_amount) filter (where not is_cancelled and not is_internal_test), 0), 4) as gross_margin_pct
from {{ ref('fct_orders') }}
group by order_date, country, acquisition_channel
```

Un tableau de bord qui affiche le panier moyen sur l'année, ou sur un pays, fait naturellement la moyenne de la colonne `aov_net`.

Extrait du fichier `examples/demo_1_3_average_of_averages.py` :
```python
AVG_OF_AVG = """
SELECT avg(aov_net) FROM gold.daily_sales WHERE net_orders > 0
"""
```

Pour la marge, la même moyenne porte sur `gold.daily_category_margin`, construite sur le même modèle au grain jour x pays x canal x catégorie.

Côté Cube, la marge est déclarée comme le panier moyen de la démo 1.2, ratio de deux sommes.

Extrait du fichier `cube/model/cubes/order_items.yml` :
```yaml
      - name: gross_margin_pct
        description: Weighted gross margin = sum(revenue - cost) / sum(revenue).
        type: number
        sql: "1.0 * ({items_gross_revenue} - {items_cost}) / NULLIF({items_gross_revenue}, 0)"
```

Le test répète la comparaison sous cinq filtres : la valeur de référence de `tests/truth.py`, la réponse de l'API REST de Cube et la moyenne des lignes de la gold.

### Ce qu'on observe

Sans filtre, sur les 4 380 lignes de `daily_sales` (`output/demo_1_3_average_of_averages.json`), la moyenne des paniers moyens donne 562,99 pour un ratio global de 528,90 : +6,44 %, un écart qu'un lecteur de tableau de bord ne remarquerait pas forcément, et qui se répercute sur chaque décision de prix ou de budget prise sur ce chiffre. 
La marge moyennée donne 37,56 % pour une marge réelle de 29,03 % : 8,52 points d'écart.

Tableau extrait de `output/demo_1_3_ratio_cube.json` :

| Filtre                          | `aov_net` : référence / Cube / moyenne des lignes | écart  | `gross_margin_pct` : référence / Cube / moyenne des lignes | écart     |
| ------------------------------- | ------------------------------------------------- | ------ | ---------------------------------------------------------- | --------- |
| none                            | 528.90 / 528.90 / 562.99                          | 6.44 % | 0.2903 / 0.2903 / 0.3756                                   | 8.52 pts  |
| country=FR                      | 528.79 / 528.79 / 543.94                          | 2.87 % | 0.2890 / 0.2890 / 0.3756                                   | 8.66 pts  |
| category=electronics            | 760.34 / 760.34 / non applicable                  | -      | 0.1730 / 0.1730 / 0.1729                                   | -0.01 pts |
| acquisition_channel=paid_search | 486.42 / 486.42 / 501.98                          | 3.20 % | 0.2912 / 0.2912 / 0.3755                                   | 8.43 pts  |
| period=2026-11                  | 483.01 / 483.01 / 518.35                          | 7.32 % | 0.2900 / 0.2900 / 0.3762                                   | 8.62 pts  |

Cube rend le ratio global sous les cinq filtres : au centime près pour le panier, à la quatrième décimale près pour la marge. 
La moyenne des lignes s'en écarte, pour le panier, de +2,87 % à +7,32 % selon le filtre, et pour la marge de +8,43 à +8,66 points, sauf pour la marge sous `category=electronics`, où toutes les lignes portent la même catégorie.

**Pourquoi ces écarts ?**
Une moyenne non pondérée donne le même poids à chaque ligne, quel que soit le nombre de commandes qu'elle résume. 
Pour le panier moyen, le mécanisme découle du générateur : les paniers américains sont plus gros et une cellule jour x pays x canal américaine pèse autant qu'une cellule française, qui contient bien plus de commandes (15 % des clients contre 40 %). La moyenne des lignes surpondère les gros paniers, d'où +6,44 %. Sous le filtre `country=FR`, cette cause disparaît et l'écart tombe à +2,87 %, ce qui laisse les effets du canal et de la promotion. Sous `period=2026-11`, il monte à +7,32 % : les jours de promotion cumulent beaucoup de commandes à petits paniers, et la moyenne des lignes leur donne le même poids qu'un jour calme. 

Pour la marge, les lignes par catégorie mélangent des marges très différentes : `electronics` a une marge de 17,30 % (ligne `category=electronics`) et pèse 60,3 % du revenu des lignes, donc les deux autres catégories ont des marges nettement plus hautes, puisque l'ensemble atteint 29,03 %. Or `electronics` ne compte qu'une ligne par jour, pays et canal, comme chacune des deux autres : la moyenne lui donne un tiers du poids au lieu de 60 %, et la marge monte de 8,5 points.

**La leçon tient en une phrase** : le signe et la taille de l'écart dépendent de l'hétérogénéité des lignes, et un écart faible sur un indicateur (ici le panier sous `country=FR`) ne garantit rien sur le suivant. Sur un autre jeu de données, l'écart pourrait être nul ou inverse.



### Rejouer la démo

Commandes :
```bash
# 1. Démarrer Cube (sans effet s'il tourne déjà)
docker compose --profile semantic up -d --wait cube

# 2. Moyenne des lignes de gold.daily_sales et gold.daily_category_margin, face au ratio global
docker compose --profile data run --rm -T tests python examples/demo_1_3_average_of_averages.py

# 3. Les mêmes ratios sous cinq filtres : vérité terrain, Cube, moyenne des lignes
docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_3_ratio_cube.py
```

Résultat de la commande n°1 :
```console
$ docker compose --profile semantic up -d --wait cube
 Container cslab-postgres-1 Running 
 Container cslab-cube-1 Running 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-postgres-1 Waiting 
 Container cslab-cube-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-cube-1 Healthy 
```

Résultat de la commande n°2 :
```console
$ docker compose --profile data run --rm -T tests python examples/demo_1_3_average_of_averages.py
 Container cslab-tests-run-b97228b5d7c5 Creating 
 Container cslab-tests-run-b97228b5d7c5 Created 
{
  "daily_sales_rows": 4380,
  "aov_net": {
    "ratio_global": "528.90",
    "average_of_rows": "562.99",
    "gap_pct": "6.44"
  },
  "gross_margin_pct": {
    "ratio_global": "0.2903",
    "average_of_rows": "0.3756",
    "gap_points": "8.52"
  }
}
```

Résultat de la commande n°3 :
```console
$ docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_3_ratio_cube.py
 Container cslab-tests-run-a8ee6dce3b92 Creating 
 Container cslab-tests-run-a8ee6dce3b92 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 1 item

tests/test_demo_1_3_ratio_cube.py::test_cube_returns_global_ratio_and_average_of_rows_drifts PASSED [100%]

============================== 1 passed in 4.45s ===============================
```


#### Explorer à la main

La fiche reprend le filtre `country=FR` à la main : la moyenne des lignes de la gold sous `role_global`, puis le ratio de Cube par la SQL API sous `cube_global`. 
Tapez chaque commande ci-dessous, entrez le mot de passe demandé (`PG_GLOBAL_PASSWORD`, puis `CUBE_SQL_GLOBAL_PASSWORD`) et comparez les deux sorties à la ligne `country=FR` du tableau.
```bash
# 4. Pour aller plus loin, à la main, hors de --run (mots de passe PG_GLOBAL_PASSWORD puis CUBE_SQL_GLOBAL_PASSWORD de .env) : le filtre country=FR, moyenne des lignes de la gold puis ratio de Cube
docker compose exec postgres psql -h localhost -U role_global warehouse -c "SELECT avg(aov_net) FROM gold.daily_sales WHERE net_orders > 0 AND country = 'FR'"

docker compose exec postgres psql -h localhost -p 15432 -U cube_global cube -c "SELECT MEASURE(aov_net) AS aov_net FROM commerce_metrics WHERE country = 'FR'"
```

## Démo 1.4 : La part du total sous filtre

Dans le scénario B, la part du total est une mesure de Cube. 
Cette démo vérifie ce qu'elle vaut quand on filtre sur la dimension qu'elle découpe.

**Fiche** (`./demo.sh 1.4`) :
- Question : Que vaut la part d'une catégorie ou d'un pays quand on filtre sur cette catégorie ou ce pays ?
- Prérequis : `./demo.sh setup`
- Services : `postgres`, `cube`
- Sortie : `output/demo_1_4_share_of_total.json`
- Validation : `./validate.sh 1.4`

### Le protocole

Pour la part du total, le modèle Cube déclare une mesure calculée en deux étapes (`multi_stage`). La première calcule le total sur tout le périmètre de la requête, sans le découper par dimension (`keep_only: []` dans son `grain`). La seconde divise chaque ligne par ce total.

Le lab écrit deux parts. La part d'une catégorie porte sur `items_gross_revenue`, le revenu brut des lignes, car un paiement n'a pas de catégorie.

Extrait du fichier `cube/model/cubes/order_items.yml` :
```yaml
      - name: items_gross_revenue_total
        description: Total of the query's scope, computed once (inner stage grouped by nothing).
        multi_stage: true
        type: sum
        sql: "{items_gross_revenue}"
        grain:
          keep_only: []
      - name: revenue_share
        multi_stage: true
        type: number
        sql: "1.0 * {items_gross_revenue} / NULLIF({items_gross_revenue_total}, 0)"
```

La part d'un pays porte sur `net_revenue`, la mesure de toute la série, qui se découpe par pays parce qu'une commande appartient à un pays.

La documentation de Cube prévient elle-même : un filtre sur la dimension filtre aussi le total, et la part vaut alors 100 %. Elle propose une variante dont le total exclut ce filtre.

Extrait du fichier `cube/model/cubes/order_items.yml` :
```yaml
      - name: items_gross_revenue_all_categories
        description: Same total, but a filter on category does not reach the inner stage.
        multi_stage: true
        type: sum
        sql: "{items_gross_revenue}"
        grain:
          keep_only: []
        filter:
          exclude:
            - category
      - name: revenue_share_all_categories
        multi_stage: true
        type: number
        sql: "1.0 * {items_gross_revenue} / NULLIF({items_gross_revenue_all_categories}, 0)"
```

Pour les pays, la démo écrit les deux variantes sur le cube `payments`, où la dimension à exclure est `orders.country` (le pays vit sur le cube des commandes).

Extrait du fichier `cube/model/cubes/payments.yml` :
```yaml
      - name: net_revenue_total
        description: Net revenue of the query's scope, computed once (inner stage grouped by nothing).
        multi_stage: true
        type: sum
        sql: "{net_revenue}"
        grain:
          keep_only: []
      - name: net_revenue_share
        multi_stage: true
        type: number
        sql: "1.0 * {net_revenue} / NULLIF({net_revenue_total}, 0)"
      - name: net_revenue_total_all_countries
        description: Same total, but a filter on country does not reach the inner stage.
        multi_stage: true
        type: sum
        sql: "{net_revenue}"
        grain:
          keep_only: []
        filter:
          exclude:
            - orders.country
      - name: net_revenue_share_all_countries
        multi_stage: true
        type: number
        sql: "1.0 * {net_revenue} / NULLIF({net_revenue_total_all_countries}, 0)"
```

Le script lit les deux variantes de chaque part par l'API REST de Cube (vue `commerce_metrics`, profil global), sans filtre puis sous un filtre sur la dimension découpée, et place à côté la valeur de référence de `tests/truth.py`. 
Une requête par part et par filtre.

Extrait du fichier `examples/demo_1_4_share_of_total.py` :
```python
CATEGORY_MEASURES = ["items_gross_revenue", "revenue_share", "revenue_share_all_categories"]
COUNTRY_MEASURES = ["net_revenue", "net_revenue_share", "net_revenue_share_all_countries"]


def shares(measures: list[str], dimension: str, f: Filter = Filter()) -> dict[str, dict]:
    """One Cube REST query on commerce_metrics: the measures, split by the dimension, under the filter."""
    rows = clients.cube_load(cube_query(measures, f, dimensions=[dimension]))
    return {r[f"commerce_metrics.{dimension}"]: {m: Decimal(str(r[f"commerce_metrics.{m}"])) for m in measures}
            for r in rows}
```

### Ce qu'on observe

La part des catégories, sans filtre puis sous `category = electronics` (tableau extrait de `output/demo_1_4_share_of_total.json`) :

| Filtre                 | Catégorie   | `items_gross_revenue` | `revenue_share`        | `revenue_share_all_categories` |
| ---------------------- | ----------- | --------------------- | ---------------------- | ------------------------------ |
| aucun                  | electronics | 47265399.31           | 0.60330323992463652951 | 0.60330323992463652951         |
| aucun                  | home        | 17793986.54           | 0.22712533666220650449 | 0.22712533666220650449         |
| aucun                  | apparel     | 13284962.70           | 0.16957142341315696600 | 0.16957142341315696600         |
| category = electronics | electronics | 47265399.31           | 1.00000000000000000000 | 0.60330323992463652951         |

La part des pays dans `net_revenue`, sans filtre puis sous `country = FR` (même fichier) :

| Filtre       | Pays | `net_revenue` | `net_revenue_share`    | `net_revenue_share_all_countries` |
| ------------ | ---- | ------------- | ---------------------- | --------------------------------- |
| aucun        | DE   | 18345209.66   | 0.24588554656201422750 | 0.24588554656201422750            |
| aucun        | ES   | 11874880.77   | 0.15916207024096787360 | 0.15916207024096787360            |
| aucun        | FR   | 29623901.67   | 0.39705674606213881955 | 0.39705674606213881955            |
| aucun        | US   | 14764743.21   | 0.19789563713487907935 | 0.19789563713487907935            |
| country = FR | FR   | 29623901.67   | 1.00000000000000000000 | 0.39705674606213881955            |


**Sans filtre**, les deux mesures donnent les mêmes parts : 60,3 % pour l'électronique, 22,7 % pour la maison, 17,0 % pour l'habillement. Elles somment à 100 % et égalent la valeur de référence.

**Sous filtre**, il ne reste que la ligne de la catégorie (ou du pays) gardée, et les deux mesures se séparent :
- `revenue_share` et `net_revenue_share` valent 100 %. Le filtre a aussi réduit le total : l'électronique est la seule catégorie restante, donc elle en fait la totalité.
- `revenue_share_all_categories` (0,6033) et `net_revenue_share_all_countries` (0,3971) gardent la part dans l'ensemble : 60,3 % pour l'électronique, 39,7 % pour la France.

Aucune des deux n'est fausse : chacune répond à une question différente, "quelle part du périmètre filtré ?" ou "quelle part de l'ensemble ?".
Le risque est de prendre l'une pour l'autre : un tableau de bord qui affiche la première sous un filtre de pays montre 100 % à un utilisateur qui voulait 39,7 %.


### Rejouer la démo

Commandes :
```bash
# 1. Démarrer Cube (sans effet s'il tourne déjà)
docker compose --profile semantic up -d --wait cube

# 2. Les parts des catégories et des pays, sans filtre puis sous filtre, face à truth.py
docker compose --profile semantic run --rm -T tests python examples/demo_1_4_share_of_total.py

# 3. Les tests de la démo : la part sous filtre, face à truth.py
docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_4_share_of_total.py
```

Résultat de la commande n°1 :
```console
$ docker compose --profile semantic up -d --wait cube
 Container cslab-postgres-1 Running 
 Container cslab-cube-1 Running 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-cube-1 Waiting 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-cube-1 Healthy 
```

Résultat de la commande n°2 (la valeur de référence des catégories, puis les deux filtres) :
```console
$ docker compose --profile semantic run --rm -T tests python examples/demo_1_4_share_of_total.py
 Container cslab-tests-run-7a35866d291d Creating 
 Container cslab-tests-run-7a35866d291d Created 
{
  "categories": {
    "truth": {
      "apparel": "0.1695714234131569659979003042",
      "electronics": "0.6033032399246365295100791287",
      "home": "0.2271253366622065044920205671"
    },
[…]
    "filter_category_electronics": {
      "electronics": {
        "items_gross_revenue": "47265399.31",
        "revenue_share": "1.00000000000000000000",
        "revenue_share_all_categories": "0.60330323992463652951"
      }
    }
[…]
    "filter_country_FR": {
      "FR": {
        "net_revenue": "29623901.67",
        "net_revenue_share": "1.00000000000000000000",
        "net_revenue_share_all_countries": "0.39705674606213881955"
      }
    }
  }
}
```

Résultat de la commande n°3 :
```console
$ docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_4_share_of_total.py
 Container cslab-tests-run-f9d1f373f77d Creating 
 Container cslab-tests-run-f9d1f373f77d Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 2 items

tests/test_demo_1_4_share_of_total.py::test_net_revenue_share_by_country_with_and_without_filter PASSED [ 50%]
tests/test_demo_1_4_share_of_total.py::test_share_of_total_with_and_without_filter PASSED [100%]

============================== 2 passed in 3.57s ===============================
```


## Démo 1.5 : Superset et Metabase lisent Cube comme une base

Dans le scénario B, les outils de BI lisent la règle de Cube sans la réécrire. 
Cette démo branche Superset et Metabase sur la SQL API de Cube, comme sur une base PostgreSQL, et vérifie ce qu'ils lisent et ce que Cube refuse.

**Fiche** (`./demo.sh 1.5`) :
- Question : Deux outils de BI branchés sur la SQL API de Cube, comme sur une base PostgreSQL, rendent-ils la valeur de référence ? Que répond Cube à une connexion refusée ?
- Prérequis : `./demo.sh setup` (entrepôt, Cube, Superset, Metabase)
- Services : `postgres`, `cube`, `superset`, `metabase`
- Accès : Superset (http://localhost:8088, `admin` / `admin`), Metabase (http://localhost:3000, `admin@cslab.org` / `admin`)
- Sortie : `output/demo_1_5_bi_sql_api.json`
- Validation : `./validate.sh 1.5`

### Le protocole

La SQL API de Cube utilise le protocole PostgreSQL. 
Dans Cube Core, elle est désactivée par défaut et s'active par un port (`CUBEJS_PG_SQL_PORT`). 
Les deux outils BI s'y connectent comme à une base PostgreSQL ordinaire. 
Les cubes et les vues y apparaissent comme des tables.

Chaque utilisateur de la SQL API reçoit un contexte de sécurité, celui que lit la politique d'accès.

Extrait du fichier `cube/cube.js` :
```javascript
const SQL_USERS = {
  cube_global:     { password: process.env.CUBE_SQL_GLOBAL_PASSWORD,     securityContext: { role: 'global' } },
  cube_manager_fr: { password: process.env.CUBE_SQL_MANAGER_FR_PASSWORD, securityContext: { role: 'manager_fr', country: 'FR' } },
};

const fs = require('fs');
const path = require('path');
// A version string that changes when a model file changes: Cube recompiles the model on the next
// request instead of at the next restart (used by the propagation test).
// region: schema_version
const modelVersion = () => {
  const dir = '/cube/conf/model';
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : [`${path.join(d, e.name)}:${fs.statSync(path.join(d, e.name)).mtimeMs}`]);
  return walk(dir).sort().join('|');
};
// endregion: schema_version

module.exports = {
  schemaVersion: () => modelVersion(),
  // Called on each new SQL API connection: Cube compares the returned password with the one sent.
  checkSqlAuth: (req, user) => {
    const entry = SQL_USERS[user];
    if (!entry) throw new Error(`Unknown SQL API user: ${user}`);
    return { password: entry.password, securityContext: entry.securityContext };
  },
  // Groups matched by `access_policy` entries.
  contextToGroups: ({ securityContext }) => (securityContext.role ? [securityContext.role] : []),
};
```

Superset 6.1.0 n'embarque aucun pilote PostgreSQL dans son image : le lab construit la sienne en ajoutant `psycopg2-binary` v2.9.13. L'image de Metabase n'a rien reçu de plus. 
Le test crée la connexion `cube-sql-api` dans chaque outil par son API REST (si elle n'existe pas), exécute `SELECT MEASURE(net_revenue) AS net_revenue FROM commerce_metrics`, puis tente deux connexions refusées : un mot de passe faux et un utilisateur inconnu.

Extrait du fichier `tests/test_demo_1_5_bi_sql_api.py` :
```python
def test_superset_and_metabase_read_the_truth_through_the_sql_api(output_dir):
    expected = clients.cents(truth.net_revenue())
    superset = clients.Superset()
    from_superset = clients.cents(superset.sql(superset.database_id("cube-sql-api"), SQL)[0]["net_revenue"])
    metabase = clients.Metabase()
    from_metabase = clients.cents(metabase.sql(metabase.database_id("cube-sql-api"), SQL)[0][0])
    rejected = {}
    for user, password in [("cube_global", "wrong-password"), ("unknown_user", "whatever")]:
        with pytest.raises(psycopg2.OperationalError) as err:
            clients.cube_sql(user, password)
        rejected[user] = str(err.value).strip().splitlines()[-1]
    (output_dir / "demo_1_5_bi_sql_api.json").write_text(json.dumps({
        "truth": str(expected), "superset": str(from_superset), "metabase": str(from_metabase),
        "rejected": rejected}, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    assert from_superset == expected
    assert from_metabase == expected
```

### Ce qu'on observe

Fichier `output/demo_1_5_bi_sql_api.json` :
```json
{
  "truth": "74608735.31",
  "superset": "74608735.31",
  "metabase": "74608735.31",
  "rejected": {
    "cube_global": "connection to server at \"localhost\" (127.0.0.1), port 15432 failed: FATAL:  password authentication failed for user \"cube_global\"",
    "unknown_user": "connection to server at \"localhost\" (127.0.0.1), port 15432 failed: FATAL:  password authentication failed for user \"unknown_user\""
  }
}
```

Superset et Metabase rendent "74 608 735,31", la valeur de la référence. 
Les deux connexions sont refusées avec le même message : le client ne distingue pas un utilisateur inconnu d'un mauvais mot de passe.


### Rejouer la démo

Commandes :
```bash
# 1. Démarrer Cube, Superset et Metabase, puis créer l'administrateur de Metabase (sans effet si c'est déjà fait)
docker compose --profile semantic --profile bi-superset --profile bi-metabase up -d --wait cube superset metabase
docker compose --profile semantic run --rm -T tests python /lab/metabase/init_metabase.py

# 2. Créer la connexion cube-sql-api dans chaque outil, lire net_revenue, tenter deux connexions refusées
docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_5_bi_sql_api.py
```

Résultat de la commande n°1 :
```console
$ docker compose --profile semantic --profile bi-superset --profile bi-metabase up -d --wait cube superset metabase
 Container cslab-metabase-1 Running 
 Container cslab-superset-1 Running 
 Container cslab-postgres-1 Running 
 Container cslab-cube-1 Running 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-metabase-1 Waiting 
 Container cslab-superset-1 Waiting 
 Container cslab-postgres-1 Waiting 
 Container cslab-cube-1 Waiting 
 Container cslab-cube-1 Healthy 
 Container cslab-metabase-1 Healthy 
 Container cslab-superset-1 Healthy 
 Container cslab-postgres-1 Healthy 
$ docker compose --profile semantic run --rm -T tests python /lab/metabase/init_metabase.py
 Container cslab-tests-run-d27ac9266114 Creating 
 Container cslab-tests-run-d27ac9266114 Created 
metabase: already set up
```

Résultat de la commande n°2 :
```console
$ docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_5_bi_sql_api.py
 Container cslab-tests-run-59e359335fc8 Creating 
 Container cslab-tests-run-59e359335fc8 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 1 item

tests/test_demo_1_5_bi_sql_api.py::test_superset_and_metabase_read_the_truth_through_the_sql_api PASSED [100%]

============================== 1 passed in 4.88s ===============================
```

Après le test, la connexion `cube-sql-api` reste dans les deux outils.

#### Explorer à la main

Ouvrez Superset (http://localhost:8088, `admin` / `admin`), puis SQL Lab, choisissez la base `cube-sql-api` et lancez la requête du test. Dans Metabase (http://localhost:3000), créez une question SQL native sur la même base. Comparez les deux chiffres à la référence, puis remplacez `net_revenue` par `aov_net`.

La requête attendue :
```sql
SELECT MEASURE(net_revenue) AS net_revenue FROM commerce_metrics;
```

Connexion à Superset :
[![Page de connexion de Superset, thème sombre : champs Username (admin) et Password, bouton Sign in](/blog/web/20270101_Blog_CoucheSemantique_A1_01.png "Connexion de Superset à Cube")](/blog/web/20270101_Blog_CoucheSemantique_A1_01.png)

Résultat avec Superset :
[![SQL Lab de Superset sur la base cube-sql-api : la requête SELECT MEASURE(net_revenue) FROM commerce_metrics renvoie une ligne, 74608735.31](/blog/web/20270101_Blog_CoucheSemantique_A1_02.png "Résultat de la requête dans Superset")](/blog/web/20270101_Blog_CoucheSemantique_A1_02.png)

Connexion à Metabase :
[![Page de connexion de Metabase : adresse e-mail admin@cslab.org, mot de passe masqué, case Se souvenir de moi, bouton Se connecter](/blog/web/20270101_Blog_CoucheSemantique_A1_03.png "Connexion de Metabase à Cube")](/blog/web/20270101_Blog_CoucheSemantique_A1_03.png)

Résultat avec Metabase :
[![Question Metabase Somme de Net Revenue sur cube-sql-api, Commerce Metrics : une seule valeur affichée, 74,608,735.31, en 182 ms](/blog/web/20270101_Blog_CoucheSemantique_A1_04.png "Résultat de la requête dans Metabase")](/blog/web/20270101_Blog_CoucheSemantique_A1_04.png)



## Démo 1.6 : Huit lectures, une valeur

Cette démo lit les deux indicateurs par tous les chemins du lab, scénarios A et B ensemble, et compare chacun à la valeur de référence.

**Fiche** (`./demo.sh 1.6`) :
- Question : `net_revenue` et `aov_net` lus par huit chemins (SQL sur la gold, SQL API et API REST de Cube, Superset, Metabase, trois modes de Streamlit) rendent-ils la valeur de référence ?
- Prérequis : `./demo.sh setup` (entrepôt, Cube et les outils de BI)
- Services : `postgres`, `cube`, `superset`, `metabase`, `streamlit`
- Accès : Streamlit (http://localhost:8501)
- Sortie : `output/demo_1_6_concordance.json`
- Validation : `./validate.sh 1.6`

### Le protocole

La démo lit `net_revenue` et `aov_net` par huit chemins et compare chacun à la valeur de référence. 
Le scénario A est représenté par une requête SQL écrite à la main sur la gold et par le mode 1 de l'application Streamlit. 
Le scénario B passe par la SQL API de Cube, par son API REST, par Superset (SQL Lab) et Metabase (question native), tous deux branchés sur la SQL API, et par les modes 2 et 3 de Streamlit. 
Côté SQL API, la requête est la même pour tous les consommateurs.

`MEASURE()` demande la mesure agrégée par Cube : fichier `tests/test_demo_1_6_concordance.py`
```python
SQL_API = "SELECT MEASURE(net_revenue) AS net_revenue, MEASURE(aov_net) AS aov_net FROM commerce_metrics"
```

L'application Streamlit propose les trois chemins sur une même page. 
Son mode 1 réécrit la règle en SQL, comme le ferait tout consommateur du scénario A : fichier `streamlit/app.py`
```python
GOLD_SQL = """
SELECT sum(paid_amount - refunded_amount) FILTER (WHERE NOT is_internal_test)            AS net_revenue,
       sum(paid_amount - refunded_amount) FILTER (WHERE NOT is_internal_test)
         / count(*) FILTER (WHERE NOT is_cancelled AND NOT is_internal_test)              AS aov_net
FROM gold.fct_orders
WHERE (%(country)s IS NULL OR country = %(country)s)
"""
```

Le test lance l'application sans navigateur (`streamlit.testing`), bascule les trois modes et relit les deux indicateurs affichés.

### Ce qu'on observe

Tableau tiré de `output/demo_1_6_concordance.json` :

| Chemin                        | `net_revenue` | `aov_net` | écart `net_revenue` / `aov_net` |
| ----------------------------- | ------------- | --------- | ------------------------------- |
| Référence                     | 74608735.31   | 528.90    | -                               |
| sql_gold                      | 74608735.31   | 528.90    | 0.00 / 0.00                     |
| cube_sql_api                  | 74608735.31   | 528.90    | 0.00 / 0.00                     |
| cube_rest                     | 74608735.31   | 528.90    | 0.00 / 0.00                     |
| superset                      | 74608735.31   | 528.90    | 0.00 / 0.00                     |
| metabase                      | 74608735.31   | 528.90    | 0.00 / 0.00                     |
| streamlit 1 - SQL sur la gold | 74608735.31   | 528.90    | 0.00 / 0.00                     |
| streamlit 2 - Cube SQL API    | 74608735.31   | 528.90    | 0.00 / 0.00                     |
| streamlit 3 - Cube REST       | 74608735.31   | 528.90    | 0.00 / 0.00                     |

Les huit lectures donnent les deux valeurs de référence, au centime. Là où quatre requêtes plausibles s'écartaient chacune de la référence sur le chiffre d'affaires net, le panier moyen ou les deux (démo 1.1), les consommateurs branchés par le lab la retrouvent tous.

### Rejouer la démo

Commandes :
```bash
# 1. Démarrer Cube, Superset, Metabase et Streamlit, puis créer l'administrateur de Metabase (sans effet si c'est déjà fait)
docker compose --profile semantic --profile bi-superset --profile bi-metabase --profile bi-streamlit up -d --wait cube superset metabase streamlit
docker compose --profile semantic run --rm -T tests python /lab/metabase/init_metabase.py

# 2. Les huit lectures, chacune comparée à truth.py
docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_6_concordance.py
```

Résultat de la commande n°1 :
```console
$ docker compose --profile semantic --profile bi-superset --profile bi-metabase --profile bi-streamlit up -d --wait cube superset metabase streamlit
 Container cslab-metabase-1 Running 
 Container cslab-streamlit-1 Running 
 Container cslab-cube-1 Running 
 Container cslab-superset-1 Running 
 Container cslab-postgres-1 Running 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-postgres-1 Waiting 
 Container cslab-metabase-1 Waiting 
 Container cslab-streamlit-1 Waiting 
 Container cslab-cube-1 Waiting 
 Container cslab-superset-1 Waiting 
 Container cslab-metabase-1 Healthy 
 Container cslab-superset-1 Healthy 
 Container cslab-cube-1 Healthy 
 Container cslab-postgres-1 Healthy 
 Container cslab-streamlit-1 Healthy 
$ docker compose --profile semantic run --rm -T tests python /lab/metabase/init_metabase.py
 Container cslab-tests-run-1a827b76c3aa Creating 
 Container cslab-tests-run-1a827b76c3aa Created 
metabase: already set up
```

Résultat de la commande n°2 :
```console
$ docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_6_concordance.py
 Container cslab-tests-run-e1a0074609ce Creating 
 Container cslab-tests-run-e1a0074609ce Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 1 item

tests/test_demo_1_6_concordance.py::test_eight_paths_equal_ground_truth PASSED [100%]

============================== 1 passed in 5.77s ===============================
```


#### Explorer à la main
Ouvrez Streamlit (http://localhost:8501), laissez le pays à "(tous)" et passez d'un chemin à l'autre avec le sélecteur "Chemin" de la page : les deux chiffres ne bougent pas. 
Sous les chiffres, la page affiche l'identité de connexion et la requête envoyée. Pour l'API REST, elle montre aussi le SQL que Cube génère.

Résultat `Chemin : 1 - SQL sur la gold`:
[![Application Streamlit, chemin 1 SQL sur la gold : net_revenue 74608735.31 et aov_net 528.90, lus dans le cache ; le SQL envoyé à PostgreSQL est affiché](/blog/web/20270101_Blog_CoucheSemantique_A1_05.png "Streamlit, chemin 1 : SQL sur la gold")](/blog/web/20270101_Blog_CoucheSemantique_A1_05.png)

Résultat `Chemin : 2 - Cube SQL API`:
[![Application Streamlit, chemin 2 Cube SQL API : mêmes valeurs, 74608735.31 et 528.90, calculées en 423 ms ; la requête MEASURE envoyée à Cube est affichée](/blog/web/20270101_Blog_CoucheSemantique_A1_06.png "Streamlit, chemin 2 : Cube SQL API")](/blog/web/20270101_Blog_CoucheSemantique_A1_06.png)

Résultat `Chemin : 3 - Cube REST`:
[![Application Streamlit, chemin 3 Cube REST : mêmes valeurs, calculées en 256 ms ; la requête JSON envoyée à /v1/load, avec ses mesures, est affichée](/blog/web/20270101_Blog_CoucheSemantique_A1_07.png "Streamlit, chemin 3 : Cube REST")](/blog/web/20270101_Blog_CoucheSemantique_A1_07.png)


## Arrêter et nettoyer

`./demo.sh stop` arrête et supprime les conteneurs de toutes les parties. Les volumes et leurs données restent.
`./demo.sh reset` supprime aussi les volumes (PostgreSQL, Cube Store, Oxigraph).

Commandes lancées par `./demo.sh stop` :
```bash
# 1. Arrêter et supprimer les conteneurs ; le volume PostgreSQL et ses données restent
docker compose --profile data --profile semantic --profile semantic-preagg --profile bi-superset --profile bi-metabase --profile bi-streamlit --profile mcp-postgres --profile mcp-cube --profile mcp-contracts --profile governance --profile governance-run down
```

Commandes lancées par `./demo.sh reset` :
```bash
# 2. Arrêter les services et supprimer les volumes
docker compose --profile data --profile semantic --profile semantic-preagg --profile bi-superset --profile bi-metabase --profile bi-streamlit --profile mcp-postgres --profile mcp-cube --profile mcp-contracts --profile governance --profile governance-run down -v
```

Résultat de la commande n°1 :
```console
$ docker compose --profile data --profile semantic --profile semantic-preagg --profile bi-superset --profile bi-metabase --profile bi-streamlit --profile mcp-postgres --profile mcp-cube --profile mcp-contracts --profile governance --profile governance-run down
 Container cslab-cube-1 Stopping 
 Container cslab-superset-1 Stopping 
 Container cslab-metabase-1 Stopping 
 Container cslab-streamlit-1 Stopping 
 Container cslab-cube-1 Stopped 
 Container cslab-cube-1 Removing 
 Container cslab-cube-1 Removed 
 Container cslab-streamlit-1 Stopped 
 Container cslab-streamlit-1 Removing 
 Container cslab-streamlit-1 Removed 
 Container cslab-superset-1 Stopped 
 Container cslab-superset-1 Removing 
 Container cslab-superset-1 Removed 
 Container cslab-metabase-1 Stopped 
 Container cslab-metabase-1 Removing 
 Container cslab-metabase-1 Removed 
 Container cslab-postgres-1 Stopping 
 Container cslab-postgres-1 Stopped 
 Container cslab-postgres-1 Removing 
 Container cslab-postgres-1 Removed 
```

Résultat de la commande n°2 :
```console
$ docker compose --profile data --profile semantic --profile semantic-preagg --profile bi-superset --profile bi-metabase --profile bi-streamlit --profile mcp-postgres --profile mcp-cube --profile mcp-contracts --profile governance --profile governance-run down -v
 Volume cslab_pgdata Removing 
 Volume cslab_cubestore-data Removing 
 Volume cslab_oxigraph-data Removing 
 Volume cslab_cubestore-data Removed 
 Volume cslab_pgdata Removed 
 Volume cslab_oxigraph-data Removed 
```

# Synthèse

## Avantages, démontrés

- **Une concordance vérifiable** :
    - Six lectures par Cube rendent la valeur de référence là où quatre requêtes plausibles s'en écartent chacune, sur le chiffre d'affaires net, le panier moyen ou les deux.
- **Un ratio qui reste juste à tout regroupement** :
    - Cube recalcule le panier moyen et la marge depuis leurs composantes sous chaque filtre, la moyenne des lignes d'une table journalière ne le fait pas.
- **Un choix de définition nommé** :
    - La part du total sous filtre existe en deux variantes explicites, au lieu d'un comportement implicite de chaque outil.
- **Plusieurs outils sur une seule définition** :
    - Superset et Metabase lisent Cube comme une base PostgreSQL, sans connecteur propre à Cube.

## Inconvénients et complexité cachée

- **Un composant de plus** :
    - Le modèle sémantique devient un composant à tester, à versionner et à exploiter, avec ses ressources et son authentification.
- **Le coût d'exploitation dépend de l'emplacement** :
    - En couche externe, Cube Core demande en production plusieurs composants à exploiter (deux instances d'API, un refresh worker, un routeur et deux workers Cube Store) et dbt réserve son API de service à un plan payant.
    - Un objet d'entrepôt évite ces coûts au prix de la dépendance à l'entrepôt.
- **Une couche ne répond que sur ce qu'elle modélise** :
    - Une dimension hors du modèle, ou non reliée à la métrique, demande de modéliser avant de répondre.
- **Les définitions restent des choix** :
    - La couche rend une règle unique, elle ne dit pas si la part du total doit ignorer le filtre, ni si une commande de test compte dans la marge. Quelqu'un doit prendre la décision et porter la responsabilité (gouvernance).

## Quand se passer d'une couche sémantique

- **Un seul outil BI et aucun agent** :
    - Le modèle de l'outil suffit, qu'il s'agisse d'un modèle sémantique Power BI ou du LookML de Looker. La couche ajoute alors un composant supplémentaire à gérer sans bénéfice, à condition que les analystes consomment ce modèle partagé : dans un même outil, deux classeurs peuvent redéfinir la même métrique.
- **Peu de métriques, stables, tenues par une équipe** :
    - Une gold dbt bien testée, le scénario A du lab, couvre le besoin tant qu'aucune métrique non additive n'est demandée à plusieurs grains. 
    - Une table peut stocker numérateur et dénominateur et laisser la BI faire la division : cela tient avec un seul outil BI. Avec deux outils BI, chacun écrit sa division, et la divergence revient.
- **Modèle de données instable** :
    - La couche fige des définitions sur des tables qui bougent chaque semaine : chaque changement de table la casse aussi, et son entretien peut coûter plus que la définition unique ne rapporte.
- **Aucune capacité d'exploitation pour un service de plus** :
    - La définition se place dans l'entrepôt ou dans l'outil BI : rien de plus à faire tourner, mais chaque emplacement a ses limites. Un objet d'entrepôt ne voit que les données de cet entrepôt, et un modèle d'outil BI reste propre à cet outil.
- **Aucun propriétaire des métriques** :
    - Avant de choisir un outil, nommez qui arbitre une définition (gouvernance).
