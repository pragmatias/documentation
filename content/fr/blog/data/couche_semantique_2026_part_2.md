---
Categories : ["Data"]
Tags : ["Couche sémantique","Cube","dbt","Ossie"]
series : ["Couche Semantique 2026"]
series_order : 2
title : "Couche sémantique 2026 (2/5) : Écrire la règle une fois"
date : 2026-12-18
draft : true
toc: true
---

Cette série en cinq parties fait le point, à fin 2026, sur la couche sémantique dans une plateforme de données : où placer la définition d'un indicateur, comment l'écrire une seule fois, la gouverner, l'ouvrir aux agents IA et choisir un outil.

Dans cette partie, nous allons écrire la définition des indicateurs une seule fois, en cubes et en vues YAML dans Cube, sur la gold construite par dbt. Nous verrons pourquoi une question de BI ordinaire, qui croise des faits à trois grains (la commande, la ligne, le paiement), rend un chiffre faux sans aucune alerte quand on l'écrit en une jointure SQL, et ce que les pré-agrégations de Cube Store changent à la latence.
Nous verrons aussi, dans le lab, la jointure naïve confrontée à la valeur de référence, une requête couverte et une requête non couverte par une pré-agrégation, puis l'export de la définition au format Apache Ossie avec dbt 1.12, et ce que cet export produit sur PostgreSQL.

<!--more-->

Le lab de cette partie reprend celui de la partie 1 (même jeu de données fictif, même gold PostgreSQL 19 construite par dbt 1.12) et ajoute Cube Store v1.8.37 aux côtés de Cube Core. Le service `cube` y tourne en une seule instance, avec le cache en mémoire, et la démo 2.3 ajoute deux instances qui lisent Cube Store. 

> [!warning]
> Cette série reflète mes connaissances du sujet à fin 2026. Elle peut contenir des imprécisions, et des évolutions récentes (versions, statuts, prix) peuvent m'avoir échappé.


# Comprendre

## La problématique

### Trois grains dans une commande

Une commande produit des faits à trois grains :
1. Les frais de port se lisent une fois par commande.
2. Le revenu des articles se lit sur chaque ligne de commande.
3. L'encaissé se lit sur chaque paiement, et une commande en compte un ou deux (aucun si elle est annulée).

> [!note]
> Le grain d'une table, défini en partie 1, c'est ce que représente une de ses lignes : une commande, une ligne de commande, un paiement.

Une question de BI ordinaire croise ces trois grains : revenu des articles, frais de port et encaissé, par catégorie de produit et par méthode de paiement. 
En SQL, la réponse tient en une jointure à trois tables et un `GROUP BY`.

### Une commande, quatre lignes

Un exemple, inventé, rend l'arithmétique visible. Une commande porte 5 € de frais de port, deux lignes (un livre à 30 €, un jeu à 20 €) et deux paiements (40 € par carte, 15 € par bon d'achat).

```mermaid
flowchart LR
  O["Commande<br/>port 5 €"] --> L1["Ligne : livre 30 €"]
  O --> L2["Ligne : jeu 20 €"]
  O --> P1["Paiement : carte 40 €"]
  O --> P2["Paiement : bon d'achat 15 €"]
  L1 & L2 & P1 & P2 --> J["Jointure<br/>2 lignes × 2 paiements = 4 lignes"]
```

La jointure des trois tables sur l'identifiant de commande associe chaque ligne à chaque paiement, et produit quatre lignes :

| Ligne | Catégorie | Revenu de la ligne | Frais de port | Méthode     | Montant payé |
| ----- | --------- | ------------------ | ------------- | ----------- | ------------ |
| 1     | Livres    | 30 €               | 5 €           | Carte       | 40 €         |
| 1     | Livres    | 30 €               | 5 €           | Bon d'achat | 15 €         |
| 2     | Jeux      | 20 €               | 5 €           | Carte       | 40 €         |
| 2     | Jeux      | 20 €               | 5 €           | Bon d'achat | 15 €         |

Sommées sans dimension, ces quatre lignes donnent :

| Montant             | Somme sur la jointure | Valeur juste | Facteur |
| ------------------- | --------------------- | ------------ | ------- |
| Revenu des articles | 100 €                 | 50 €         | x 2     |
| Frais de port       | 20 €                  | 5 €          | x 4     |
| Encaissé            | 110 €                 | 55 €         | x 2     |

Groupées par méthode de paiement, les mêmes lignes déplacent l'erreur. La cellule "Carte" rend 50 € de revenu des articles, ce qui est juste, mais 10 € de frais de port et 80 € d'encaissé, pour 5 € et 40 € attendus.

L'erreur ne lève aucune alerte : le SQL est valide, le résultat a la bonne forme, seul le chiffre est faux. Et comme le facteur change avec la coupe, un contrôle qui ne vérifie qu'une coupe peut passer à côté.

## Le concept

### Fan trap et chasm trap

Les deux multiplications de l'exemple ont un nom, que la [documentation de Cube](https://docs.cube.dev/reference/data-modeling/joins) reprend :
- **Fan trap** : un montant lu au niveau du parent traverse une jointure vers une table plus détaillée, et se répète autant de fois que le parent a d'enfants. Les frais de port, lus une fois par commande, se répètent sur chaque ligne de commande.
- **Chasm trap** : deux tables enfants sans lien entre elles sont jointes par leur parent commun, et chaque ligne de l'une se répète pour chaque ligne de l'autre. Les lignes de commande et les paiements ne se connaissent pas : le revenu de chaque ligne est compté une fois par paiement, et chaque paiement une fois par ligne.

Les frais de port de l'exemple subissent les deux répétitions : x2 parce que la commande a deux lignes (fan trap), puis x2 parce que chaque ligne se répète pour chacun des deux paiements (chasm trap), d'où le x4.

Les autres outils emploient d'autres mots pour les mêmes pièges. [dbt](https://docs.getdbt.com/docs/build/join-logic) parle de *fan-out joins* (une ligne jointe à plusieurs lignes d'une autre table) et de *chasm joins* (deux tables reliées en plusieurs-à-plusieurs par une table intermédiaire), Looker de *fanout*, [Databricks](https://docs.databricks.com/aws/en/uc-semantics/metric-views/joins) de *fan-out*. 

### Ce que la couche sait et que la jointure ignore

Une jointure SQL ne connaît ni le grain des tables qu'elle assemble, ni le sens de leurs relations. 
Une couche sémantique les déclare :
- chaque entité a une **clé primaire**, qui dit ce que représente une de ses lignes : une commande, une ligne de commande, un paiement
- chaque **relation** a un sens : une commande a plusieurs lignes (`one_to_many`), chaque ligne appartient à une commande (`many_to_one`)

Avec ces deux informations, la couche repère la jointure qui multiplie les lignes et peut compter chaque montant une seule fois, à son grain.

### Une cellule croisée est une définition

Avant d'écrire la requête, il faut fixer ce que "par catégorie et par méthode" veut dire pour des montants qui n'ont pas le même grain. 

Définition retenue dans cette partie :
- une cellule (catégorie c, méthode m) contient les commandes qui ont au moins une ligne de catégorie c et au moins un paiement de méthode m
- chaque montant y est sommé une fois, à son propre grain : les frais de port de la commande, les lignes de catégorie c, les paiements de méthode m

Dans l'exemple, la commande figure dans quatre cellules (Livres ou Jeux, par carte ou par bon d'achat), avec ses 5 € de frais de port entiers dans chacune. La somme des cellules (20 €) dépasse donc le total (5 €), et c'est voulu.

Répartir les frais de port entre les catégories, au prorata ou autrement, serait une autre définition, tout aussi défendable. 
Comme pour la part du total en partie 1, la couche ne choisit pas à votre place : elle rend le choix explicite, et l'écrit une fois.

### Pré-agrégation et table agrégée

La partie 1 ("Pourquoi une vue SQL ne suffit pas") écarte la table agrégée : elle fige un grain, et ne sait pas recalculer une métrique non additive. Or une pré-agrégation stocke, elle aussi, le résultat d'une requête agrégée. 

Une pré-agrégation diffère pourtant d'une table agrégée sur trois points :
- **La définition reste unique** :
    - La pré-agrégation se déclare dans le modèle de la couche, à partir des mesures et des dimensions qui y existent déjà, sans règle propre. 
    - Elle change le chemin de la requête et laisse son résultat intact, au rafraîchissement près.
- **La couche choisit le chemin** :
    - Le consommateur pose la même question, qu'une pré-agrégation existe ou non : il n'a pas à la connaître et ne la nomme jamais dans sa requête. 
    - Si une pré-agrégation couvre la question, la couche la lit, sinon elle interroge la source, ou refuse la requête si on le lui demande (mode *rollup-only* de Cube).
- **La limite de la partie 1 est prise en charge, et elle reste visible** :
    - Pour répondre à une question moins détaillée que la pré-agrégation (moins de dimensions, ou une granularité moins fine), la couche doit regrouper à nouveau les lignes stockées. 
    - Le résultat n'est juste que pour des mesures additives : une somme ou un comptage se re-somment, une moyenne ou un comptage distinct exact ne se re-somment pas. Un ratio se recalcule à partir de ses composantes, à condition de les stocker. 
    - C'est exactement la réponse de la partie 1 : stocker les composantes et la division, et recalculer le ratio à chaque question.

Dans Cube, le chemin d'une requête se décide ainsi :

```mermaid
flowchart TD
  Q["Requête du consommateur"] --> C{"Une pré-agrégation<br/>couvre la requête ?"}
  C -->|oui| R["Réponse lue dans Cube Store"]
  C -->|non| M{"Mode rollup-only ?"}
  M -->|non| S["Réponse calculée sur la source"]
  M -->|oui| E["Erreur, la source<br/>n'est pas interrogée"]
```

### Le même principe ailleurs

Focus sur cinq outils, chacun avec son vocabulaire. Cube est le seul que le lab exécute (démo 2.3).

| Outil                                                                                        | Nom de la fonction                                                                                                                                                                 | Qui redirige la requête                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Cube](https://docs.cube.dev/docs/pre-aggregations/matching-pre-aggregations)                | pré-agrégation `rollup`, déclarée dans le cube et stockée dans Cube Store, le stockage dédié de Cube                                                                               | Cube sert le rollup qui contient tous les membres de la requête, la réponse de l'API REST le nomme (`usedPreAggregations`)                                                                                     |
| [Looker](https://docs.cloud.google.com/looker/docs/aggregate_awareness)                      | *aggregate awareness* : tables déclarées par `aggregate_table` dans un `explore`, persistées dans la base                                                                          | Looker réécrit la clause `FROM` vers la plus petite table agrégée qui répond                                                                                                                                   |
| [Power BI](https://learn.microsoft.com/en-us/power-bi/transform-model/aggregations-advanced) | *aggregations* : une table agrégée, cachée aux utilisateurs, déclarée devant une table de détail en DirectQuery                                                                    | le moteur redirige en interne la requête adressée à la table de détail                                                                                                                                         |
| [dbt Semantic Layer](https://docs.getdbt.com/docs/use-dbt-semantic-layer/sl-cache)           | *declarative caching* : une table de cache construite dans l'entrepôt à partir d'une *saved query* qui déclare des *exports* (plans Enterprise et Enterprise+), absent de dbt Core | le Semantic Layer sert le cache aux requêtes qui correspondent aux entrées de la *saved query*, filtres sur ses dimensions compris                                                                             |
| [Databricks](https://docs.databricks.com/aws/en/uc-semantics/metric-views/materialization)   | *materialization for metric views* : vues matérialisées déclarées dans le YAML de la metric view, construites et rafraîchies par un pipeline Lakeflow géré                         | l'optimiseur réécrit la requête vers la meilleure matérialisation : correspondance exacte, puis regroupement (*rollup match*), puis matérialisation non agrégée (`EXPLAIN EXTENDED` montre la source utilisée) |

Les mêmes limites reviennent :
- **L'additivité** :
    - Cube ne regroupe les lignes d'un rollup que pour des mesures additives (`count`, `sum`, `min`, `max`, `count_distinct_approx`). Une mesure `avg` ou `count_distinct` n'est servie que si la requête groupe par toutes les dimensions du rollup, et un ratio comme `{revenue} / {count}` se recalcule à partir de ses composantes stockées.
    - Power BI sert une moyenne (`AVERAGE`) en la repliant en `SUM` divisée par `COUNT`. 
    - Looker sert depuis une table agrégée les mesures `sum`, `count`, `min`, `max` et `average`, la moyenne reconstituée à partir d'une somme et d'un comptage, ainsi que les comptages distincts approchés. 
    - Databricks ne regroupe une matérialisation que pour des mesures additives écrites avec une seule fonction d'agrégation (`SUM`, `COUNT`, `MIN`, `MAX`…) ; un `COUNT(DISTINCT)` demande une correspondance exacte.
- **La multiplication de lignes** :
    - Cube ne regroupe pas une mesure multipliée par une jointure `one_to_many`, même stockée dans un rollup. 
        - Transposé à l'exemple : un rollup qui stockerait le nombre de commandes par méthode de paiement ne servirait pas le nombre total de commandes, puisqu'une commande payée de deux façons y compte deux fois. 
    - Looker, pour éviter la multiplication, transforme une somme, un comptage ou une moyenne en version `DISTINCT` (ses agrégats symétriques) quand la mesure vient du côté "un" d'une jointure, ce qui peut l'empêcher d'utiliser la table agrégée. 
    - Databricks renonce à tout regroupement dès que la metric view déclare une jointure `one_to_many` : seule la correspondance exacte reste possible.
- **La fraîcheur** :
    - Une requête servie par une table agrégée lit son dernier rafraîchissement, une requête qui retombe sur la source lit les données du moment. 
        - Databricks conseille de caler le rafraîchissement sur le pipeline source, ou d'utiliser une matérialisation non agrégée pour que toutes les requêtes lisent le même instantané. 
    - Chaque outil traite l'écart à sa façon. 
        - Le rollup de la démo 2.3 se rafraîchit toutes les heures (`refresh_key`) : ses montants égalent ceux de la source parce que les données du lab ne bougent pas entre deux rafraîchissements. 
        - Power BI prévient qu'une agrégation qui mélange les modes DirectQuery, Import et Dual peut rendre des données différentes si le cache en mémoire n'est pas synchronisé avec la source.
        - Looker peut compléter une table agrégée filtrée sur le temps par une requête sur les données les plus récentes. 
        - dbt invalide son cache quand il détecte des données nouvelles dans les modèles en amont, et le reconstruit à la prochaine exécution de la *saved query*.


Les cinq outils demandent de décrire les clés ou les relations entre tables, et chacun a un mécanisme différent :

| Outil                                                                                                   | Ce qu'il exige                                                                                                      | Ce qu'il fait d'une jointure qui multiplie les lignes                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Cube](https://docs.cube.dev/reference/data-modeling/joins)                                             | une clé primaire sur chaque cube joint                                                                              | il la détecte d'après les relations `many_to_one` et `one_to_many`, puis génère une requête dédupliquée sur les clés primaires distinctes                                                                                                                                                |
| [dbt (MetricFlow)](https://docs.getdbt.com/docs/build/join-logic)                                       | un type pour chaque entité (primary, unique, foreign)                                                               | il choisit le type de jointure d'après les types d'entités, et classe les jointures qui multiplient les lignes parmi celles qui ne sont pas autorisées                                                                                                                                   |
| [Looker](https://docs.cloud.google.com/looker/docs/working-with-joins)                                  | une clé primaire unique et non nulle dans chaque vue jointe                                                         | ses agrégats symétriques calculent sommes et moyennes correctement malgré la multiplication, si le dialecte SQL les prend en charge                                                                                                                                                      |
| [Power BI](https://learn.microsoft.com/en-us/power-bi/transform-model/desktop-relationships-understand) | une cardinalité et un sens de filtrage pour chaque relation ; des valeurs uniques du côté "un"                      | il n'étend une table que vers le côté "un" de ses relations, sans dupliquer ses lignes, les filtres partent du côté "un", et Microsoft [recommande de limiter](https://learn.microsoft.com/en-us/power-bi/guidance/relationships-bidirectional-filtering) le filtrage dans les deux sens |
| [Databricks (metric views)](https://docs.databricks.com/aws/en/uc-semantics/metric-views/joins)         | une cardinalité par jointure : `many_to_one` par défaut, `one_to_many` à déclarer (Databricks Runtime 18.1 ou plus) | une jointure `one_to_many` agrège chaque table de faits à part, au grain de la source, puis assemble les résultats : deux jointures `one_to_many` soeurs ne se multiplient jamais. Si une jointure `many_to_one` trouve plusieurs lignes, le moteur prend la première                    |

Dédupliquer, refuser, corriger l'agrégat, n'étendre que vers le côté "un", agréger chaque fait à part : les cinq mécanismes ne sont pas équivalents, et le lab n'expérimente que Cube. 

# Expérimenter

Cette section rejoue les idées de la section "Comprendre" sur le jeu de données fictif de la série. 
Le code source est dans le dépôt Git [cslab2026](https://github.com/pragmatias/cslab2026).

## Les briques de cette partie

Les briques du lab : 
- `postgres:19.0-alpine` (512 Mo)
- dbt-core 1.12.8
- dbt-postgres 1.11.0
- `cubejs/cube:v1.8.37` et `cubejs/cubestore:v1.8.37`
- Python 3.12.16. 

Les deux scripts du lab et le principe des versions figées sont décrits en partie 1 ("Versions et validation").

Le service `cube` du lab tourne avec `CUBEJS_DEV_MODE=false`, en une seule instance, avec le cache en mémoire.

## Préparer le lab

Cette partie part de l'entrepôt de la partie 1 : les étapes 1 à 4 de `./demo.sh setup`, à relancer après un `./demo.sh reset`.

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

Chaque démo démarre ensuite ses services à son étape 1 : Cube pour les démos 2.1 et 2.2 ; Cube, Cube Store et les deux instances qui le lisent pour la démo 2.3 ; rien de plus que PostgreSQL pour la démo 2.4. Les démos 2.1 à 2.3 appellent l'API REST de Cube avec `curl` et `jq`, la démo 2.4 lit deux fichiers JSON avec `jq` : les deux outils doivent être installés sur l'hôte.

### Rejouer une démo, la valider

- `./demo.sh 2.1` affiche la fiche d'une démo.
- `./demo.sh 2.1 --run` exécute ses commandes et garde leur sortie dans `output/demos/demo_2_1.log`. 
- `./validate.sh 2.1` repart de zéro (le volume PostgreSQL est supprimé), démarre seulement les services des tests de la démo et les lance. 
- `./validate.sh 2` valide toute la partie.


## Démo 2.1 : Cubes et vues YAML sur la gold dbt

Le lab écrit ses cubes à la main, sans les générer depuis le manifeste dbt. 
La gold porte les colonnes booléennes `is_cancelled` et `is_internal_test`, la règle qui s'en sert (exclure les commandes annulées et les commandes de test interne) est écrite dans le YAML de Cube. 
C'est la seule copie que lisent les consommateurs du scénario B (la gold derrière Cube Core), à la différence du scénario A de la partie 1 (la gold interrogée directement).
Les tables agrégées du scénario A (`daily_sales`, `daily_category_margin`) gardent la leur, pour la comparaison de la partie 1.

Un cube décrit une table à un grain. Le cube `orders` est celui des commandes : il déclare sa clé primaire, ses deux relations `one_to_many` vers `payments` et `order_items` et sa relation `many_to_one` vers `customers`, ses dimensions et ses mesures, dont les frais de port et le panier moyen net, et sa pré-agrégation, que la démo 2.3 explique.

**Fiche** (`./demo.sh 2.1`) :
- Question : Les membres de la vue `commerce_metrics`, demandés par leur nom, rendent-ils la valeur de référence, chaque mesure avec le filtre de son grain ?
- Prérequis : `./demo.sh setup`, `curl` et `jq` 
- Services : `postgres`, `cube`
- Accès : Cube (API REST : `localhost:4000`, jeton JWT signé avec `CUBEJS_API_SECRET`)
- Sortie : `output/demo_2_1_cube_model.json`
- Validation : `./validate.sh 2.1`

### Le protocole

Extrait du fichier `cube/model/cubes/orders.yml` :
```yaml
# Grain: one row per order (gold.fct_orders). Every rule on orders is written here, once.
cubes:
  - name: orders
    sql_table: gold.fct_orders

    joins:
      - name: customers
        sql: "{CUBE}.customer_id = {customers.customer_id}"
        relationship: many_to_one
      - name: payments
        sql: "{CUBE}.order_id = {payments.order_id}"
        relationship: one_to_many
      - name: order_items
        sql: "{CUBE}.order_id = {order_items.order_id}"
        relationship: one_to_many

    dimensions:
      - name: order_id
        sql: order_id
        type: string
        primary_key: true
      - name: country
        sql: country
        type: string
      - name: acquisition_channel
        sql: acquisition_channel
        type: string
      - name: status
        sql: status
        type: string
      - name: order_ts
        sql: order_ts
        type: time

    measures:
      # region: shipping_revenue
      - name: shipping_revenue
        description: Shipping charged, summed at the order grain; cancelled and internal test orders excluded.
        type: sum
        sql: shipping_amount
        filters:
          - sql: "NOT {CUBE}.is_cancelled AND NOT {CUBE}.is_internal_test"
      # endregion: shipping_revenue
      # region: net_order_count
      - name: net_order_count
        description: Orders neither cancelled nor internal tests.
        type: count
        filters:
          - sql: "NOT {CUBE}.is_cancelled AND NOT {CUBE}.is_internal_test"
      # endregion: net_order_count
      # region: aov_net
      - name: aov_net
        description: Net average order value = net revenue / net orders (ratio of sums, never an average of averages).
        type: number
        sql: "1.0 * {payments.net_revenue} / NULLIF({net_order_count}, 0)"
      # endregion: aov_net

{% if env_var('CSLAB_PREAGG', 'off') == 'on' %}
    # region: pre_aggregation
    # Only with the semantic-preagg profile (CSLAB_PREAGG=on): the same model, plus one rollup.
    pre_aggregations:
      - name: net_by_month_country
        measures: [net_order_count, shipping_revenue, payments.net_revenue]
        dimensions: [country]
        time_dimension: order_ts
        granularity: month
        refresh_key:
          every: 1 hour
    # endregion: pre_aggregation
{% endif %}
```

Chaque mesure porte son filtre :
- `shipping_revenue` exclut les commandes annulées et les tests internes
- `collected_amount` exclut les tests internes seulement : un paiement d'une commande annulée a bien été encaissé.

Extrait du fichier `cube/model/cubes/payments.yml` :
```yaml
      - name: collected_amount
        description: Amount paid, before refunds, summed at the payment grain; internal test orders excluded.
        type: sum
        sql: paid_amount
        filters:
          - sql: "NOT {CUBE}.is_internal_test"
```

La vue `commerce_metrics` est l'unique point d'entrée des consommateurs de Cube (BI, Streamlit en modes 2 et 3, agents du serveur MCP Cube) : elle liste les membres qu'ils peuvent utiliser et les chemins de jointure qui les portent.

Extrait du fichier `cube/model/views/commerce_metrics.yml` :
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

La vue porte aussi, en fin de fichier, la politique d'accès du profil manager FR, que la démo 3.1 détaille.

Le script demande ces membres par leur nom, compare chaque valeur à `tests/truth.py` et relève, dans le SQL que Cube génère pour chaque mesure, les filtres qu'il applique.

Extrait du fichier `examples/demo_2_1_cube_model.py` :
```python
BY_COUNTRY = {"measures": [CV + "net_revenue"], "dimensions": [CV + "country"]}

MEASURES = {  # member -> (grain, reference values)
    "shipping_revenue": ("orders", truth.shipping_revenue),
    "net_order_count": ("orders", truth.net_order_count),
    "collected_amount": ("payments", truth.collected_amount),
    "net_revenue": ("payments", truth.net_revenue),
}
```

### Ce qu'on observe

Tableaux extraits de `output/demo_2_1_cube_model.json`, les montants sont en euros. 

Le chiffre d'affaires net par pays :

| Pays | Cube        | Valeur de référence |
| ---- | ----------- | ------------------- |
| DE   | 18345209.66 | 18345209.66         |
| ES   | 11874880.77 | 11874880.77         |
| FR   | 29623901.67 | 29623901.67         |
| US   | 14764743.21 | 14764743.21         |

Quatre mesures de deux grains, sans dimension :

| Mesure             | Grain    | Cube        | Valeur de référence | `is_cancelled` dans le SQL | `is_internal_test` dans le SQL |
| ------------------ | -------- | ----------- | ------------------- | -------------------------- | ------------------------------ |
| `shipping_revenue` | commande | 98911.40    | 98911.40            | oui                        | oui                            |
| `net_order_count`  | commande | 141063      | 141063              | oui                        | oui                            |
| `collected_amount` | paiement | 78443259.95 | 78443259.95         | non                        | oui                            |
| `net_revenue`      | paiement | 74608735.31 | 74608735.31         | non                        | oui                            |

Cube rend la valeur de référence au centime près sur les huit valeurs, et chacune se demande par son nom, sans une ligne de SQL. 

Deux chiffres sont déjà connus :
- `collected_amount` est le montant de la requête "refunds ignored" de la démo 1.1 : la même somme, nommée cette fois pour ce qu'elle est, l'encaissé avant remboursement.
- Le montant de la France est le total que voyait `cube_manager_fr` dans la démo 1.2.

Le SQL généré porte le filtre de chaque grain : les mesures des commandes excluent les commandes annulées et les tests internes, celles des paiements les tests internes seulement. 
Sur ce jeu de données, la différence ne se voit pas dans les chiffres : le générateur ne crée aucun paiement pour une commande annulée. Le test vérifie donc la règle écrite, et il le fait simplement, en cherchant le nom de la colonne dans le SQL.

La liste des membres montre une autre limite : dix membres sur vingt n'ont pas de description, les quatre parts et six des huit dimensions. Un analyste ou un agent qui lit `/meta` n'a pour eux que le nom.

### Rejouer la démo

Commandes :
```bash
# 1. Démarrer Cube (sans effet s'il tourne déjà)
docker compose --profile semantic up -d --wait cube

# 2. Lister les membres de la vue commerce_metrics et leur description (API REST, /meta)
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && \
  curl -s -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/meta \
  | jq -c '.cubes[] | select(.name == "commerce_metrics") | (.measures + .dimensions)[] | {name, description}'

# 3. Demander par leur nom le CA net par pays et quatre mesures de deux grains, face à la vérité terrain
docker compose --profile semantic run --rm -T tests python examples/demo_2_1_cube_model.py

# 4. Le SQL que Cube écrit pour shipping_revenue (grain commande) : le filtre de la mesure y figure
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && \
  curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/sql \
  --data-urlencode 'query={"measures": ["commerce_metrics.shipping_revenue"]}' | jq -r '.sql.sql[0]'

# 5. Le test de la démo
docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_2_1_cube_model.py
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
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && curl -s -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/meta | jq -c '.cubes[] | select(.name == "commerce_metrics") | (.measures + .dimensions)[] | {name, description}'
 Container cslab-tests-run-61053a2b3eec Creating 
 Container cslab-tests-run-61053a2b3eec Created 
{"name":"commerce_metrics.net_order_count","description":"Orders neither cancelled nor internal tests."}
{"name":"commerce_metrics.aov_net","description":"Net average order value = net revenue / net orders (ratio of sums, never an average of averages)."}
{"name":"commerce_metrics.shipping_revenue","description":"Shipping charged, summed at the order grain; cancelled and internal test orders excluded."}
{"name":"commerce_metrics.collected_amount","description":"Amount paid, before refunds, summed at the payment grain; internal test orders excluded."}
{"name":"commerce_metrics.net_revenue","description":"Amount paid minus amount refunded, internal test orders excluded."}
{"name":"commerce_metrics.net_revenue_share","description":null}
{"name":"commerce_metrics.net_revenue_share_all_countries","description":null}
{"name":"commerce_metrics.items_gross_revenue","description":"Quantity x unit price, cancelled and internal test orders excluded."}
{"name":"commerce_metrics.gross_margin_pct","description":"Weighted gross margin = sum(revenue - cost) / sum(revenue)."}
{"name":"commerce_metrics.revenue_share","description":null}
{"name":"commerce_metrics.revenue_share_all_categories","description":null}
{"name":"commerce_metrics.active_customers","description":"Active customers, v1: at least 1 non-cancelled order in the last 30 days."}
{"name":"commerce_metrics.order_ts","description":null}
{"name":"commerce_metrics.country","description":null}
{"name":"commerce_metrics.acquisition_channel","description":null}
{"name":"commerce_metrics.status","description":null}
{"name":"commerce_metrics.payment_method","description":null}
{"name":"commerce_metrics.category","description":null}
{"name":"commerce_metrics.unit_cost","description":"Cost price of one unit; hidden from the manager_fr group by the access policy of the view."}
{"name":"commerce_metrics.customer_email","description":"E-mail address; masked for the manager_fr group by the access policy of the view."}
```

Résultat de la commande n°3 :
```console
$ docker compose --profile semantic run --rm -T tests python examples/demo_2_1_cube_model.py
 Container cslab-tests-run-d9826c2ff094 Creating 
 Container cslab-tests-run-d9826c2ff094 Created 
{
  "by_country": {
    "query": {
      "measures": [
        "commerce_metrics.net_revenue"
      ],
      "dimensions": [
        "commerce_metrics.country"
      ]
    },
    "cube": {
      "DE": "18345209.66",
      "ES": "11874880.77",
      "FR": "29623901.67",
      "US": "14764743.21"
    },
    "truth": {
      "DE": "18345209.66",
      "ES": "11874880.77",
      "FR": "29623901.67",
      "US": "14764743.21"
    }
  },
[…]
}
```

Résultat de la commande n°4 :
```console
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/sql --data-urlencode 'query={"measures": ["commerce_metrics.shipping_revenue"]}' | jq -r '.sql.sql[0]'
 Container cslab-tests-run-faa3ea9d33d6 Creating 
 Container cslab-tests-run-faa3ea9d33d6 Created 
SELECT sum(CASE WHEN (NOT "orders".is_cancelled AND NOT "orders".is_internal_test) THEN "orders".shipping_amount END) "commerce_metrics__shipping_revenue" 
FROM  gold.fct_orders  AS "orders"
LIMIT 10000
```

Résultat de la commande n°5 :
```console
$ docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_2_1_cube_model.py
 Container cslab-tests-run-76daba922fe5 Creating 
 Container cslab-tests-run-76daba922fe5 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 2 items

tests/test_demo_2_1_cube_model.py::test_members_by_name_give_the_ground_truth PASSED [ 50%]
tests/test_demo_2_1_cube_model.py::test_each_measure_carries_its_own_filter PASSED [100%]

============================== 2 passed in 4.75s ===============================
```


## Démo 2.2 : Pièges de jointure (trois grains, une question)

Le volume de chaque table dans le lab :

| Table gold             | Une ligne représente  | Lignes  |
| ---------------------- | --------------------- | ------- |
| `gold.fct_orders`      | une commande          | 150 000 |
| `gold.fct_order_items` | une ligne de commande | 340 000 |
| `gold.fct_payments`    | un paiement           | 195 000 |

Le lab génère 35 % de commandes à plusieurs lignes et plusieurs paiements, par hypothèse du générateur. L'ampleur des écarts qui suivent vient de ce choix.

**Fiche** (`./demo.sh 2.2`) :
- Question : Trois montants de trois grains (lignes, commandes, paiements), croisés par catégorie et moyen de paiement : la jointure naïve et Cube rendent-ils la valeur de référence ?
- Prérequis : `./demo.sh setup`, `curl` et `jq`
- Services : `postgres`, `cube`
- Accès : PostgreSQL (`localhost:5432`, base `warehouse`, `role_global` (mot de passe dans `.env`)), Cube (API REST : `localhost:4000`, jeton JWT signé par le conteneur de tests)
- Sortie : `output/demo_2_2_fan_out.json`
- Validation : `./validate.sh 2.2`

### Le protocole

Le lab retient la convention de la section "Comprendre" ("Une cellule croisée est une définition"), écrite en Python pur, sans dbt ni Cube :

Extrait du fichier `tests/truth.py` :
```python
def three_grains_by_category_method() -> dict[tuple[str, str], dict[str, Decimal]]:
    """items_gross_revenue, shipping_revenue and collected_amount by (category, payment_method).

    One cell (c, m) holds the orders with at least one line of category c AND at least one payment
    of method m. Inside a cell each measure is summed once, at its own grain: lines of category c,
    the shipping of the order, the payments of method m. An order with two categories or two
    methods therefore sits in several cells, and the cells add up to more than the total.
    Exclusions are those of the measures: lines and shipping skip cancelled and internal test
    orders; collected_amount skips internal test orders only.
    """
    orders, lines, _ = data()
    shipping = {o["order_id"]: Decimal(o["shipping_amount"]) for o in _read("orders")}
    payments = [(p["order_id"], p["payment_method"], Decimal(p["paid_amount"])) for p in _read("payments")]
    methods: dict[str, set[str]] = {}
    for oid, method, _ in payments:
        methods.setdefault(oid, set()).add(method)
    cells: dict[tuple[str, str], dict[str, Decimal]] = {}

    def cell(c: str, m: str) -> dict[str, Decimal]:
        return cells.setdefault((c, m), {"items_gross_revenue": Decimal("0"), "shipping_revenue": Decimal("0"),
                                         "collected_amount": Decimal("0")})

    for oid, c, gross, _cost in lines:
        o = orders[oid]
        if not o["cancelled"] and not o["internal"]:
            for m in methods.get(oid, ()):
                cell(c, m)["items_gross_revenue"] += gross
    for oid, o in orders.items():
        if not o["cancelled"] and not o["internal"]:
            for c in o["categories"]:
                for m in methods.get(oid, ()):
                    cell(c, m)["shipping_revenue"] += shipping[oid]
    for oid, method, paid in payments:
        o = orders[oid]
        if not o["internal"]:
            for c in o["categories"]:
                cell(c, method)["collected_amount"] += paid
    return cells
```

Trois catégories et quatre moyens de paiement donnent 12 cellules.

La requête que beaucoup d'équipes écrivent d'abord filtre chaque montant comme la mesure gouvernée le fait, puis somme après les trois jointures.

Extrait du fichier `tests/test_demo_2_2_fan_out.py` :
```sql
NAIVE_SQL = """
SELECT i.category, p.payment_method,
       sum(i.line_gross_amount) FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test),
       sum(o.shipping_amount)   FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test),
       sum(p.paid_amount)       FILTER (WHERE NOT o.is_internal_test)
FROM gold.fct_orders o
JOIN gold.fct_order_items i ON i.order_id = o.order_id
JOIN gold.fct_payments p ON p.order_id = o.order_id
GROUP BY 1, 2
"""
```

Le test la rejoue avec la même jointure et sans dimension, pour le total, puis interroge Cube sur la vue `commerce_metrics` et compare chaque cellule à la valeur de référence.

Extrait du fichier `tests/test_demo_2_2_fan_out.py` :
```sql
NAIVE_TOTAL_SQL = """
SELECT sum(i.line_gross_amount) FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test),
       sum(o.shipping_amount)   FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test),
       sum(p.paid_amount)       FILTER (WHERE NOT o.is_internal_test)
FROM gold.fct_orders o
JOIN gold.fct_order_items i ON i.order_id = o.order_id
JOIN gold.fct_payments p ON p.order_id = o.order_id
"""
```

### Ce qu'on observe

Tableaux extraits de `output/demo_2_2_fan_out.json`, les montants sont en euros. 
Cellules fausses, sur 12 :

| Montant               | SQL naïf | Cube |
| --------------------- | -------- | ---- |
| `items_gross_revenue` | 0        | 0    |
| `shipping_revenue`    | 12       | 0    |
| `collected_amount`    | 12       | 0    |

Total sans dimension :

| Montant               | Valeur de référence | Cube        | SQL naïf     | écart du SQL naïf |
| --------------------- | ------------------- | ----------- | ------------ | ----------------- |
| `items_gross_revenue` | 78344348.55         | 78344348.55 | 115000264.67 | 46.79 %           |
| `shipping_revenue`    | 98911.40            | 98911.40    | 130753.30    | 32.19 %           |
| `collected_amount`    | 78443259.95         | 78443259.95 | 218332045.40 | 178.33 %          |

Somme des 12 cellules :

| Montant               | Valeur de référence | Cube         | SQL naïf     | écart du SQL naïf |
| --------------------- | ------------------- | ------------ | ------------ | ----------------- |
| `items_gross_revenue` | 115000264.67        | 115000264.67 | 115000264.67 | 0.00 %            |
| `shipping_revenue`    | 119753.40           | 119753.40    | 130753.30    | 9.19 %            |
| `collected_amount`    | 151907794.50        | 151907794.50 | 218332045.40 | 43.73 %           |

On fait trois constats :
1. **Le total sans dimension est faux sur les trois montants** :
    * Le revenu des articles passe de "78 344 348,55" à "115 000 264,67", parce que chaque ligne est répétée autant de fois que sa commande a de paiements. 
    * L'encaissé est le plus touché : chaque paiement est répété autant de fois que sa commande a de lignes. 
    * Les frais de port, répétés lignes x paiements, bougent moins, parce que le générateur offre le port dès 100 € d'articles, un seuil que dépassent le plus souvent les commandes à plusieurs lignes.
2. **Avec le moyen de paiement en dimension, le revenu des articles redevient juste** :
    * Dans ce jeu de données, une commande n'a jamais deux paiements du même moyen : une commande payée deux fois règle un bon d'achat, puis le reste par carte, PayPal ou paiement fractionné. Dans une cellule, ses lignes ne sont donc plus répétées. 
    * Les frais de port et l'encaissé restent faux dans les 12 cellules, car ils sont répétés par les lignes de la catégorie. 
    * Une équipe qui contrôle seulement le revenu des articles par moyen de paiement conclut que sa jointure est saine.
3. **Cube est égal aux valeurs de référence sur les 12 cellules et sur les trois totaux** : 
    * Le modèle de la démo 2.1 déclare les relations `one_to_many` et les clés primaires. Cube s'en sert pour éviter la multiplication.

La somme des 12 cellules dépasse le total de référence pour les frais de port et l'encaissé, ce qui est attendu avec des cellules qui se recoupent. 


### Rejouer la démo

Commandes :
```bash
# 1. Démarrer Cube (sans effet s'il tourne déjà)
docker compose --profile semantic up -d --wait cube

# 2. Les trois totaux par la jointure naïve, sur la gold (role_global)
printf '%s\n' "SELECT sum(i.line_gross_amount) FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test) AS items_gross_revenue, \
         sum(o.shipping_amount)   FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test) AS shipping_revenue, \
         sum(p.paid_amount)       FILTER (WHERE NOT o.is_internal_test) AS collected_amount \
  FROM gold.fct_orders o \
  JOIN gold.fct_order_items i ON i.order_id = o.order_id \
  JOIN gold.fct_payments p ON p.order_id = o.order_id;" \
  | docker compose exec -T postgres sh -c 'PGPASSWORD="$PG_GLOBAL_PASSWORD" psql -h localhost -U role_global -d warehouse'

# 3. Les mêmes trois totaux demandés à Cube par le nom des mesures
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && \
  curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/load \
  --data-urlencode 'query={"measures": ["commerce_metrics.items_gross_revenue", "commerce_metrics.shipping_revenue", "commerce_metrics.collected_amount"]}' \
  | jq '.data // .'

# 4. Le test de la démo : les douze cellules et les trois totaux, naïf et Cube, face à la vérité terrain
docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_2_2_fan_out.py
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
 Container cslab-cube-1 Healthy 
 Container cslab-postgres-1 Healthy 
```

Résultat de la commande n°2 :
```console
$ printf '%s\n' "SELECT sum(i.line_gross_amount) FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test) AS items_gross_revenue, sum(o.shipping_amount)   FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test) AS shipping_revenue, sum(p.paid_amount)       FILTER (WHERE NOT o.is_internal_test) AS collected_amount FROM gold.fct_orders o JOIN gold.fct_order_items i ON i.order_id = o.order_id JOIN gold.fct_payments p ON p.order_id = o.order_id;" | docker compose exec -T postgres sh -c 'PGPASSWORD="$PG_GLOBAL_PASSWORD" psql -h localhost -U role_global -d warehouse'
 items_gross_revenue | shipping_revenue | collected_amount 
---------------------+------------------+------------------
        115000264.67 |        130753.30 |     218332045.40
(1 row)
```

Résultat de la commande n°3 :
```console
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/load --data-urlencode 'query={"measures": ["commerce_metrics.items_gross_revenue", "commerce_metrics.shipping_revenue", "commerce_metrics.collected_amount"]}' | jq '.data // .'
 Container cslab-tests-run-f1aaeea72647 Creating 
 Container cslab-tests-run-f1aaeea72647 Created 
[
  {
    "commerce_metrics.items_gross_revenue": "78344348.55",
    "commerce_metrics.shipping_revenue": "98911.40",
    "commerce_metrics.collected_amount": "78443259.95"
  }
]
```

Résultat de la commande n°4 :
```console
$ docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_2_2_fan_out.py
 Container cslab-tests-run-df34e4688c9b Creating 
 Container cslab-tests-run-df34e4688c9b Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 1 item

tests/test_demo_2_2_fan_out.py::test_naive_sql_is_wrong_and_cube_returns_the_truth_per_grain PASSED [100%]

============================== 1 passed in 10.80s ==============================
```


## Démo 2.3 : Pré-agrégations et Cube Store

Une pré-agrégation garde un résultat déjà agrégé, que Cube sert à la place de l'entrepôt ("Pré-agrégation et table agrégée"). Cette démo vérifie qu'une requête couverte par un rollup est servie par lui, avec les chiffres de la valeur de référence, qu'une instance qui ne lit que Cube Store refuse une requête non couverte, et mesure à titre indicatif ce que coûte chaque chemin.

**Fiche** (`./demo.sh 2.3`) :
- Question : Une requête couverte par un rollup est-elle servie par lui, avec les chiffres de la valeur de référence ? Le mode rollup-only refuse-t-il une requête non couverte ? Combien coûte chaque chemin, à titre indicatif ?
- Prérequis : `./demo.sh setup`, `curl` et `jq`
- Services : `postgres`, `cube`, `cubestore`, `cube-preagg`, `cube-rollup-only`
- Accès : Cube sans pré-agrégation (`localhost:4000`), `cube-preagg` (construit les rollups, `localhost:4001`), `cube-rollup-only` (Cube Store seul, `localhost:4002`)
- Sorties : `output/demo_2_3_pre_aggregation.json`, `output/demo_2_3_latency.json`
- Validation : `./validate.sh 2.3`

### Le protocole

Le lab met Cube Store dans un profil séparé, `semantic-preagg`, pour que le profil `semantic` de la partie 1 reste identique.

Le modèle ajoute le rollup seulement quand la variable `CSLAB_PREAGG` vaut `on` : la condition Jinja sort du YAML la même définition que celle de la démo 2.1, sans rollup.

Extrait du fichier `cube/model/cubes/orders.yml` :
```yaml
    # Only with the semantic-preagg profile (CSLAB_PREAGG=on): the same model, plus one rollup.
    pre_aggregations:
      - name: net_by_month_country
        measures: [net_order_count, shipping_revenue, payments.net_revenue]
        dimensions: [country]
        time_dimension: order_ts
        granularity: month
        refresh_key:
          every: 1 hour
```

Le rollup groupe par mois et par pays, et porte trois mesures, dont `net_revenue` qui vit dans le cube `payments`. 
Déclaré dans le cube `orders`, il inclut cette mesure d'un cube joint sans réécriture du modèle.

Le profil démarre trois services :
- `cubestore` est le stockage, en noeud unique. 
- `cube-preagg` (port 4001) sert l'API et exécute le refresh worker qui construit les rollups. Une requête non couverte retombe sur PostgreSQL. 
- `cube-rollup-only` (port 4002) tourne avec `CUBEJS_ROLLUP_ONLY=true` et ne lit jamais PostgreSQL.

La requête couverte demande `net_revenue` par pays et par mois sur toute la période. La requête non couverte demande `net_revenue` par canal d'acquisition, une dimension absente du rollup.

Extrait du fichier `tests/test_demo_2_3_pre_aggregation.py` :
```python
COVERED = {"measures": [V + "net_revenue"], "dimensions": [V + "country"],
           "timeDimensions": [{"dimension": V + "order_ts", "granularity": "month",
                               "dateRange": ["2020-01-01", "2030-12-31"]}]}

UNCOVERED = {"measures": [V + "net_revenue"], "dimensions": [V + "acquisition_channel"]}
```

Les deux requêtes sont envoyées aux deux instances, et le test compare les montants de la requête couverte, pays par pays, à `truth.py`.

Un second test, `tests/test_demo_2_3_latency.py`, envoie la même question (`net_revenue` par pays et par mois, sur une plage de mois variable) par trois chemins : 
- le SQL équivalent exécuté seul sur la gold PostgreSQL
- le service `cube` sans pré-agrégation
- `cube-rollup-only` servi par Cube Store

Chaque requête chronométrée a sa propre plage de mois, pour qu'aucun chemin ne réponde depuis un résultat qu'il a mis en cache lors d'une itération précédente. 
Un échauffement par chemin est exclu. Le test vérifie que les trois chemins rendent les mêmes montants, plage par plage, et que seul le chemin rollup est servi par une pré-agrégation.

Extrait du fichier `tests/test_demo_2_3_latency.py` :
```sql
SQL = """
SELECT o.country, date_trunc('month', o.order_ts) AS month, sum(p.paid_amount - p.refunded_amount)
FROM gold.fct_orders o JOIN gold.fct_payments p ON p.order_id = o.order_id
WHERE NOT p.is_internal_test AND o.order_ts >= %s AND o.order_ts < %s
GROUP BY 1, 2
"""
```

### Ce qu'on observe

Tableau extrait de `output/demo_2_3_pre_aggregation.json` :

| Requête      | Instance           | Statut     | Lignes | Pré-agrégation utilisée                             | Égale la valeur de référence par pays |
| ------------ | ------------------ | ---------- | ------ | --------------------------------------------------- | ------------------------------------- |
| couverte     | `cube-preagg`      | ok         | 48     | `prod_pre_aggregations.orders_net_by_month_country` | oui                                   |
| couverte     | `cube-rollup-only` | ok         | 48     | `prod_pre_aggregations.orders_net_by_month_country` | oui                                   |
| non couverte | `cube-preagg`      | ok         | 3      | aucune                                              | —                                     |
| non couverte | `cube-rollup-only` | erreur 400 | —      | —                                                   | —                                     |

On relève quatre points : 
- Les deux instances servent la requête couverte depuis `orders.net_by_month_country`, et ses chiffres égalent la valeur de référence par pays.
- L'instance de rafraîchissement exécute la requête non couverte sur PostgreSQL : `usedPreAggregations` reste vide et elle rend 3 lignes, une par canal.
- L'instance rollup-only refuse cette même requête avec une erreur 400.
- Le message de cette erreur ("No pre-aggregation table has been built for this query yet. Please check your refresh worker configuration if it persists.") décrit une table non construite. 
    - Le lab ne sait pas le distinguer d'une requête non couverte : un opérateur qui lit ce message cherche son refresh worker, alors que la cause peut être le modèle de la requête.

Latences en millisecondes, tirées de `output/demo_2_3_latency.json` : 150 000 commandes, 195 000 paiements, période du 2025-12-01 au 2026-11-30, 20 itérations par chemin, 16 CPU sous WSL2.

Tableau extrait de `output/demo_2_3_latency.json` :

| Chemin                        | médiane | min  | p95  | max   |
| ----------------------------- | ------- | ---- | ---- | ----- |
| SQL seul sur la gold          | 37.6    | 18.3 | 54.5 | 60.4  |
| Cube sans pré-agrégation      | 73.3    | 45.9 | 96.0 | 101.4 |
| Cube avec rollup (Cube Store) | 36.0    | 33.1 | 61.2 | 73.9  |

Ce qu'il faut en retenir, et ce qu'il ne faut pas en tirer :
- Le rollup répond plus vite que Cube sans pré-agrégation.
- Le SQL de la gold répond déjà en quelques dizaines de millisecondes. Une pré-agrégation protège l'entrepôt d'une volumétrie que ce lab n'a pas. Aucune requête n'y est assez lente pour qu'elle apporte un gain notable.

### Rejouer la démo

Commandes :
```bash
# 1. Démarrer Cube, Cube Store et les deux instances qui le lisent
docker compose --profile semantic --profile semantic-preagg up -d --wait cube cubestore cube-preagg cube-rollup-only

# 2. La requête couverte (CA net par pays et par mois) sur cube-preagg, qui construit le rollup dans Cube Store ("Continue wait" pendant la construction) puis le sert
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && \
  for i in $(seq 60); do \
    R=$(curl -s -G -H "Authorization: $TOKEN" http://localhost:4001/cubejs-api/v1/load --data-urlencode 'query={"measures": ["commerce_metrics.net_revenue"], "dimensions": ["commerce_metrics.country"], "timeDimensions": [{"dimension": "commerce_metrics.order_ts", "granularity": "month", "dateRange": ["2020-01-01", "2030-12-31"]}]}'); \
    [ "$(printf '%s' "$R" | jq -r '.error // empty')" = "Continue wait" ] || break; sleep 2; \
  done; \
  printf '%s' "$R" \
  | jq '{usedPreAggregations: ((.usedPreAggregations // {}) | keys), rows: (.data | length), error}'

# 3. La même requête sur cube-rollup-only, qui ne construit rien et n'interroge jamais PostgreSQL : servie par Cube Store
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && \
  curl -s -G -H "Authorization: $TOKEN" http://localhost:4002/cubejs-api/v1/load \
  --data-urlencode 'query={"measures": ["commerce_metrics.net_revenue"], "dimensions": ["commerce_metrics.country"], "timeDimensions": [{"dimension": "commerce_metrics.order_ts", "granularity": "month", "dateRange": ["2020-01-01", "2030-12-31"]}]}' \
  | jq '{usedPreAggregations: ((.usedPreAggregations // {}) | keys), rows: (.data | length), error}'

# 4. La requête non couverte (CA net par canal d'acquisition) sur cube-rollup-only : refusée
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && \
  curl -s -G -H "Authorization: $TOKEN" http://localhost:4002/cubejs-api/v1/load \
  --data-urlencode 'query={"measures": ["commerce_metrics.net_revenue"], "dimensions": ["commerce_metrics.acquisition_channel"]}' \
  | jq '{error}'

# 5. Les tests de la démo : rollup et mode rollup-only, puis latence indicative des trois chemins
docker compose --profile semantic-preagg run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_2_3_pre_aggregation.py tests/test_demo_2_3_latency.py
```

Résultat de la commande n°1 :
```console
$ docker compose --profile semantic --profile semantic-preagg up -d --wait cube cubestore cube-preagg cube-rollup-only
 Container cslab-postgres-1 Running 
 Container cslab-cube-1 Running 
 Volume cslab_cubestore-data Creating 
 Volume cslab_cubestore-data Created 
 Container cslab-cubestore-1 Creating 
 Container cslab-cubestore-1 Created 
 Container cslab-cube-preagg-1 Creating 
 Container cslab-cube-preagg-1 Created 
 Container cslab-cube-rollup-only-1 Creating 
 Container cslab-cube-rollup-only-1 Created 
 Container cslab-cubestore-1 Starting 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-cubestore-1 Started 
 Container cslab-cube-preagg-1 Starting 
 Container cslab-cube-preagg-1 Started 
 Container cslab-cube-preagg-1 Waiting 
 Container cslab-cube-preagg-1 Healthy 
 Container cslab-cube-rollup-only-1 Starting 
 Container cslab-cube-rollup-only-1 Started 
 Container cslab-cube-preagg-1 Waiting 
 Container cslab-postgres-1 Waiting 
 Container cslab-cube-1 Waiting 
 Container cslab-cubestore-1 Waiting 
 Container cslab-cube-rollup-only-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-cubestore-1 Healthy 
 Container cslab-cube-1 Healthy 
 Container cslab-cube-preagg-1 Healthy 
 Container cslab-cube-rollup-only-1 Healthy 
```

Résultat de la commande n°2 :
```console
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && for i in $(seq 60); do R=$(curl -s -G -H "Authorization: $TOKEN" http://localhost:4001/cubejs-api/v1/load --data-urlencode 'query={"measures": ["commerce_metrics.net_revenue"], "dimensions": ["commerce_metrics.country"], "timeDimensions": [{"dimension": "commerce_metrics.order_ts", "granularity": "month", "dateRange": ["2020-01-01", "2030-12-31"]}]}'); [ "$(printf '%s' "$R" | jq -r '.error // empty')" = "Continue wait" ] || break; sleep 2; done; printf '%s' "$R" | jq '{usedPreAggregations: ((.usedPreAggregations // {}) | keys), rows: (.data | length), error}'
 Container cslab-tests-run-8a8f35d33408 Creating 
 Container cslab-tests-run-8a8f35d33408 Created 
{
  "usedPreAggregations": [
    "prod_pre_aggregations.orders_net_by_month_country"
  ],
  "rows": 48,
  "error": null
}
```

Résultat de la commande n°3 :
```console
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && curl -s -G -H "Authorization: $TOKEN" http://localhost:4002/cubejs-api/v1/load --data-urlencode 'query={"measures": ["commerce_metrics.net_revenue"], "dimensions": ["commerce_metrics.country"], "timeDimensions": [{"dimension": "commerce_metrics.order_ts", "granularity": "month", "dateRange": ["2020-01-01", "2030-12-31"]}]}' | jq '{usedPreAggregations: ((.usedPreAggregations // {}) | keys), rows: (.data | length), error}'
 Container cslab-tests-run-934dace2f6a7 Creating 
 Container cslab-tests-run-934dace2f6a7 Created 
{
  "usedPreAggregations": [
    "prod_pre_aggregations.orders_net_by_month_country"
  ],
  "rows": 48,
  "error": null
}
```

Résultat de la commande n°4 :
```console
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && curl -s -G -H "Authorization: $TOKEN" http://localhost:4002/cubejs-api/v1/load --data-urlencode 'query={"measures": ["commerce_metrics.net_revenue"], "dimensions": ["commerce_metrics.acquisition_channel"]}' | jq '{error}'
 Container cslab-tests-run-6561ee0228f0 Creating 
 Container cslab-tests-run-6561ee0228f0 Created 
{
  "error": "Error: No pre-aggregation table has been built for this query yet. Please check your refresh worker configuration if it persists."
}
```

Résultat de la commande n°5 :
```console
$ docker compose --profile semantic-preagg run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_2_3_pre_aggregation.py tests/test_demo_2_3_latency.py
 Container cslab-tests-run-8f19c99b7bf1 Creating 
 Container cslab-tests-run-8f19c99b7bf1 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 2 items

tests/test_demo_2_3_pre_aggregation.py::test_rollup_covers_and_rollup_only_mode PASSED [ 50%]
tests/test_demo_2_3_latency.py::test_indicative_latency PASSED           [100%]

============================== 2 passed in 7.97s ===============================
```


## Démo 2.4 : Ossie - exporter la définition

Ossie veut rendre une couche sémantique lisible par d'autres outils.
Cette démo vérifie ce que dbt fait d'un document Ossie écrit à la main : il le relit, l'exporte, et le lab exécute sur la gold chaque expression de métrique, écrite puis exportée.

**Fiche** (`./demo.sh 2.4`) :
- Question : dbt-core 1.12.8 relit-il un document Ossie écrit à la main et l'exporte-t-il ? Les expressions écrites et exportées s'exécutent-elles sur la gold ?
- Prérequis : `./demo.sh setup` (l'entrepôt : le pipeline dbt écrit l'export dans `data/dbt-artifacts/`), `jq`
- Services : `postgres`
- Accès : document écrit `dbt/project/osi/cslab_commerce.json`, document exporté par dbt `data/dbt-artifacts/osi_document.json`
- Sorties : `output/demo_2_4_export_ossie.json`, `output/demo_2_4_osi_document.json`
- Validation : `./validate.sh 2.4`

### Le protocole

Le lab écrit à la main un document Ossie v0.1.1 qui décrit les trois datasets (`orders`, `order_items`, `payments`), leurs deux relations, et cinq métriques sous forme d'expressions SQL : `items_gross_revenue`, `shipping_revenue`, `collected_amount`, `net_revenue` et `aov_net`. Les filtres de Cube y deviennent des `CASE WHEN` dans un `SUM`.

Trois contraintes sont apparues à la construction : 
- dbt exige un modèle `metricflow_time_spine` pour lire un document Ossie. Sans lui, `dbt build` échoue avec "semantic layer requires a time spine model".
- Un dénominateur de ratio écrit comme `CASE WHEN … orders.is_cancelled …` est refusé par `dbt build` : "depends on 'semantic_model…' which is not in the graph". 
    - Le lab déclare à la place un champ `net_order_flag` dans le dataset `orders`, que le dénominateur somme.
- La version écrite est la v0.1.1, l'une des deux que dbt 1.12 accepte. À l'export, dbt garde le bloc racine `semantic_model`, mais renomme le modèle (`commerce` devient `semantic_model`), retire sa description et ajoute une clé `dialects`.

Le test relit l'artefact écrit par dbt, le compare au document écrit, puis exécute chaque expression de métrique, écrite et exportée, telle quelle sur la gold PostgreSQL.

Extrait du fichier `tests/test_demo_2_4_export_ossie.py` :
```python
def run_expression(conn, dataset: str, table: str, expression: str):
    """Run an Ossie expression verbatim on the gold table aliased with its dataset name."""
    try:
        return "ok", clients.query(conn, f"SELECT {expression} FROM gold.{table} AS {dataset}")[0][0]
    except psycopg2.Error as exc:
        conn.rollback()
        return "error", exc.pgerror.strip().splitlines()[0]
```

### Ce qu'on observe

Tableaux extraits de `output/demo_2_4_export_ossie.json`. 
Les deux documents :

|           | Document écrit                | Document exporté par dbt                             |
| --------- | ----------------------------- | ---------------------------------------------------- |
| Version   | 0.1.1                         | 0.1.1                                                |
| Datasets  | orders, order_items, payments | orders, order_items, payments                        |
| Relations | 2                             | 3                                                    |
| Métriques | 5                             | 7, dont `aov_net_numerator` et `aov_net_denominator` |

Les expressions des quatre métriques à un seul dataset, exécutées telles quelles sur la gold :

| Métrique              | Écrite : exécution | Écrite : valeur | Égale la valeur de référence | Exportée : exécution | Message de PostgreSQL                     |
| --------------------- | ------------------ | --------------- | ---------------------------- | -------------------- | ----------------------------------------- |
| `items_gross_revenue` | ok                 | 78344348.55     | oui                          | erreur               | aggregate function calls cannot be nested |
| `shipping_revenue`    | ok                 | 98911.40        | oui                          | erreur               | aggregate function calls cannot be nested |
| `collected_amount`    | ok                 | 78443259.95     | oui                          | erreur               | aggregate function calls cannot be nested |
| `net_revenue`         | ok                 | 74608735.31     | oui                          | erreur               | aggregate function calls cannot be nested |

Pour `net_revenue` : 
- l'expression écrite est `SUM(CASE WHEN NOT payments.is_internal_test THEN payments.paid_amount - payments.refunded_amount ELSE 0 END)` 
- l'expression exportée est `SUM(SUM(CASE WHEN NOT payments.is_internal_test THEN payments.paid_amount - payments.refunded_amount ELSE 0 END))`

Le constat tient en quatre points :
1. **Les trois datasets et la version survivent à l'export** : `0.1.1` en entrée, `0.1.1` en sortie.
2. **Aucune expression n'est identique après l'export** : `aov_net` est décomposé en `aov_net_numerator`, `aov_net_denominator` et `aov_net`, et une troisième relation, `order_items__payments__order_id`, apparaît sans que le document l'ait écrite. Elle relie deux tables qui ont chacune plusieurs lignes par commande : c'est la jointure qui multiplie les montants dans la démo 2.2.
3. **Les expressions écrites s'exécutent sur la gold et rendent la valeur de référence** : pour les quatre métriques qui n'ont qu'un dataset.
4. **Les quatre expressions exportées que le lab exécute échouent sur PostgreSQL** avec "aggregate function calls cannot be nested" : l'export a enveloppé `SUM(CASE …)` dans un second `SUM(…)`. Les trois autres métriques exportées ne sont pas exécutées : à la lecture, `aov_net_numerator` et `aov_net` contiennent le même `SUM(SUM(…))`, et seul `aov_net_denominator`, `SUM(orders.net_order_flag)`, garde un seul agrégat.

L'aller-retour en un schéma :

```mermaid
flowchart LR
  E["Document écrit à la main<br/>5 métriques"] -->|lecture| D["dbt 1.12"]
  D -->|export| X["Document exporté<br/>7 métriques"]
  E -->|4 expressions sur la gold| OK["Valeurs de référence"]
  X -->|4 expressions sur la gold| KO["Erreur PostgreSQL<br/>SUM(SUM(…)) refusé"]
```

Un document Ossie écrit à la main reste lisible par dbt, et ses expressions s'exécutent sur la gold. L'artefact que dbt exporte se transporte comme description (datasets, relations, noms de métriques), et ses expressions ne s'exécutent pas telles quelles sur PostgreSQL. 

La partie 5 compare les solutions sur une grille de choix, dont le critère "Portabilité du modèle" reste ouvert ici : le format existe, et l'aller-retour testé, de dbt 1.12 vers PostgreSQL, ne s'exécute pas tel quel.

### Rejouer la démo

Commandes :
```bash
# 1. La version, les datasets et l'expression de net_revenue du document écrit
jq '{version, datasets: [.semantic_model[0].datasets[].name], net_revenue: (.semantic_model[0].metrics[] | select(.name == "net_revenue") | .expression.dialects[0].expression)}' dbt/project/osi/cslab_commerce.json

# 2. Les mêmes champs dans le document que dbt a exporté
jq '{version, datasets: [.semantic_model[0].datasets[].name], net_revenue: (.semantic_model[0].metrics[] | select(.name == "net_revenue") | .expression.dialects[0].expression)}' data/dbt-artifacts/osi_document.json

# 3. Le test de la démo : chaque expression, écrite puis exportée, exécutée telle quelle sur la gold
docker compose --profile data run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_2_4_export_ossie.py
```

Résultat de la commande n°1 :
```console
$ jq '{version, datasets: [.semantic_model[0].datasets[].name], net_revenue: (.semantic_model[0].metrics[] | select(.name == "net_revenue") | .expression.dialects[0].expression)}' dbt/project/osi/cslab_commerce.json
{
  "version": "0.1.1",
  "datasets": [
    "orders",
    "order_items",
    "payments"
  ],
  "net_revenue": "SUM(CASE WHEN NOT payments.is_internal_test THEN payments.paid_amount - payments.refunded_amount ELSE 0 END)"
}
```

Résultat de la commande n°2 :
```console
$ jq '{version, datasets: [.semantic_model[0].datasets[].name], net_revenue: (.semantic_model[0].metrics[] | select(.name == "net_revenue") | .expression.dialects[0].expression)}' data/dbt-artifacts/osi_document.json
{
  "version": "0.1.1",
  "datasets": [
    "orders",
    "order_items",
    "payments"
  ],
  "net_revenue": "SUM(SUM(CASE WHEN NOT payments.is_internal_test THEN payments.paid_amount - payments.refunded_amount ELSE 0 END))"
}
```

Résultat de la commande n°3 :
```console
$ docker compose --profile data run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_2_4_export_ossie.py
 Container cslab-tests-run-7f5e035b0d80 Creating 
 Container cslab-tests-run-7f5e035b0d80 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 1 item

tests/test_demo_2_4_export_ossie.py::test_dbt_reads_osi_and_writes_osi_document PASSED [100%]

============================== 1 passed in 4.64s ===============================
```


## Arrêter et nettoyer

`./demo.sh stop` arrête et supprime les conteneurs, dont Cube Store et les deux instances de la démo 2.3. Les volumes restent. 
`./demo.sh reset` supprime aussi les volumes, dont celui de Cube Store. 
Les commandes et leurs sorties sont en partie 1 ("Arrêter et nettoyer").

# Synthèse

## Avantages, démontrés

- **Une règle de jointure écrite une fois, des chiffres justes sous toutes les coupes testées** :
    - Cube égale les valeurs de référence sur les trois totaux et sur les 12 cellules. 
    - La jointure SQL naïve gonfle les totaux de 32 à 178 % selon le montant, et se trompe dans les 12 cellules sur les frais de port et l'encaissé.
- **Un gain de latence mesuré, avec ses limites** :
    - Le rollup rend les mêmes montants que Cube sans rollup, plus vite, mais pas toujours plus vite que le SQL seul sur la gold. La volumétrie du lab ne permet pas de démontrer le gain de latence réel.
- **Une pré-agrégation se vérifie dans la réponse** :
    - `usedPreAggregations` dit quelle table a servi la requête, et le mode rollup-only transforme une requête non couverte en erreur au lieu d'un retour silencieux à la source.
- **Un moteur ouvert** :
    - Cube Core est sous licence Apache 2.0.

## Inconvénients et complexité cachée

- **Une production plus lourde que le lab** :
    - La documentation de Cube Core demande au moins deux instances d'API, un refresh worker, un routeur et au moins deux workers Cube Store. 
    - Cube Store n'a pas de réplication en open source : si un noeud tombe, le cluster entier est indisponible, et la haute disponibilité demande au moins deux clusters indépendants derrière un répartiteur de charge, chacun avec son stockage, ou Cube Cloud.
- **Le message d'erreur du mode rollup-only prête à confusion** :
    - Il décrit une table non construite pour une requête qui n'est simplement pas couverte.
- **L'export Ossie de dbt ne s'exécute pas tel quel** :
    - Sur PostgreSQL, les quatre expressions exportées que le lab exécute sont refusées, chacune est à réécrire avant usage.

## Quand se passer de la couche ou de la pré-agrégation

Les deux décisions se prennent séparément : renoncer à la pré-agrégation se décide même quand on garde la couche, et laisse en place les clés, les relations et la définition unique.

### Quand la jointure naïve suffit

- **Une seule table de faits, jointe à ses dimensions** :
    - Chaque jointure va de plusieurs lignes vers une seule (`many_to_one`) : aucune ligne ne se répète, et la jointure naïve est juste. 
    - Dans l'exemple de la section "Comprendre", grouper les lignes par mois de commande et par catégorie donne bien 30 € de Livres et 20 € de Jeux. La jointure naïve ne suffit plus dès qu'une question croise deux tables de faits : même sans la table des paiements, la commande fait déjà deux lignes, et ses frais de port doublent.
- **Des tables de faits qui ne se croisent jamais dans une même question** :
    - Chaque montant se lit à son niveau, sans jointure entre faits : les frais de port par mois d'un côté, les paiements par méthode de l'autre. La situation change le jour où quelqu'un demande les frais de port par méthode de paiement, comme la cellule croisée de la section "Comprendre".
- **Un seul outil BI, qui traite déjà la multiplication** :
    - Looker corrige ses sommes et ses moyennes par des agrégats symétriques, si le dialecte SQL les prend en charge. 
    - Power BI n'étend une table que vers le côté "un" de ses relations. 
    - Quand l'un de ces outils est le seul consommateur, son mécanisme couvre déjà la multiplication. 
        - Pour Power BI, la cellule croisée de "Comprendre" demande en plus un filtre qui parte aussi du côté "plusieurs", et Microsoft recommande de limiter ce filtrage dans les deux sens.
    - Ce mécanisme ne suffit plus avec un deuxième consommateur, un autre outil BI ou un agent : chacun refait ses jointures, et la partie 1 a montré où mène une règle écrite deux fois.

Dans ces trois cas, la couche garde l'intérêt montré en partie 1 : une définition unique pour plusieurs consommateurs.

### Quand une pré-agrégation coûte plus qu'elle ne rapporte

- **Une gold qui répond déjà en quelques dizaines de millisecondes** :
    - Sur les 150 000 commandes du lab, le rollup ne bat pas toujours le SQL exécuté seul sur la gold (démo 2.3). 
    - Une pré-agrégation se justifie par un temps de réponse ou un coût de requête constaté, mesuré avant de l'ajouter.
- **Une agrégation qui existe déjà ailleurs** :
    - Snowflake et BigQuery réécrivent eux-mêmes une requête vers une vue matérialisée et la gardent à jour : Snowflake complète une vue en retard par la table de base, BigQuery fusionne les résultats précalculés avec les changements récents. 
    - Côté BI, l'*aggregate awareness* de Looker et les agrégations de Power BI redirigent déjà les requêtes vers une table agrégée.
    - Côté plateforme, Databricks fait de même avec la matérialisation de ses metric views. 
    - Si l'un de ces mécanismes tourne déjà, une pré-agrégation dans la couche ajoute un second étage, avec son propre rafraîchissement. 
- **Des questions imprévisibles** :
    - Une pré-agrégation ne sert que les requêtes dont elle contient tous les membres. 
    - Dans la démo 2.3, la requête par canal d'acquisition, absente du rollup, repart sur PostgreSQL, et l'instance *rollup-only* la refuse. 
    - Des analyses exploratoires, sur des dimensions chaque fois différentes, retombent pour la plupart sur la source : la pré-agrégation est rafraîchie et stockée sans servir.
- **Des mesures non additives, sur des coupes variées** :
    - Un rollup ne sert un `count_distinct` ou un `avg` qu'aux dimensions exactes qu'il stocke. 
    - Looker exclut de même le comptage distinct exact de ses tables agrégées, sauf correspondance exacte. 
    - Databricks de même : un `COUNT(DISTINCT)` n'est servi qu'en correspondance exacte. 
    - Un nombre de clients distincts demandé par mois, puis par trimestre, puis par pays, demande un rollup par coupe, sauf à accepter une approximation : `count_distinct_approx` est additive.
- **Un besoin de fraîcheur plus court que le rafraîchissement** :
    - Le rollup de la démo 2.3 se rafraîchit toutes les heures (`refresh_key`). 
    - Entre deux rafraîchissements, une requête servie par la table agrégée et une requête qui retombe sur la source peuvent rendre deux chiffres pour la même question. Power BI l'écrit pour ses agrégations qui mélangent DirectQuery et le mode Import.
    - dbt reconstruit son cache à la prochaine exécution de la *saved query* : le délai dépend de l'ordonnancement de ce job. 
    - Databricks conseille de caler le rafraîchissement de ses matérialisations sur le pipeline source.
- **Un stockage de plus à exploiter** :
    - Chaque pré-agrégation vit quelque part, et cet endroit s'exploite. 
    - Cube Core la range dans Cube Store, dont la pile de production et l'absence de réplication sont détaillées dans "Inconvénients et complexité cachée". 
    - Looker persiste ses tables agrégées dans la base. 
    - Databricks facture le rafraîchissement de ses matérialisations en pipelines Lakeflow. 
    - Le cache du dbt Semantic Layer demande dbt Platform en plan Enterprise. 
    - Si personne ne peut exploiter cet étage, la pré-agrégation coûte plus qu'elle ne rapporte.

