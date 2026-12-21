---
Categories : ["Databricks"]
Tags : ["Databricks"]
series : ["Databricks 2026"]
series_order : 6
title : "Databricks 2026 : l'essentiel - Module n°05 - Analytique, BI et Apps"
date : 2027-01-18
draft : false
toc: true
---

Nous allons faire le point sur les évolutions de l'analytique, de la BI et des applications de la plateforme [Databricks](https://www.databricks.com/) à la fin de 2026. Le module couvre les SQL warehouses et le langage SQL, les tableaux de bord et les agents Genie, ainsi que les Databricks Apps.

<!--more-->
Ce module n°05 s'appuie sur un workspace Premium sur AWS et propose des Labs à reproduire en autonomie.

_Note n°1 : Certains termes techniques resteront en anglais pour faciliter la compréhension._
_Note n°2 : Les articles ne visent pas l'exhaustivité, ils se concentrent sur ce que je trouve le plus intéressant._
_Note n°3 : Les informations se basent sur l'état de la plateforme Databricks à la fin du mois de novembre 2026._

# Introduction

Quelques changements de noms en 2026, sans que les fonctions changent :
- Databricks One, l'interface simplifiée pour les utilisateurs métier, est devenue Genie, puis Genie One
- les Genie Spaces sont devenues les Genie Agents.

Le module suit le plan suivant :
- [**Moteurs SQL**](#moteurs-sql--warehouses-éditeur-et-alertes-lakehousert-langage-sql) : SQL warehouses, éditeur et alertes, Lakehouse//RT, langage SQL
- [**Analytique conversationnelle et BI**](#analytique-conversationnelle-et-bi--tableaux-de-bord-genie-agents-genie-one-genie-ontology) : tableaux de bord AI/BI, Genie Agents, Genie One et Genie Ontology
- [**Applications opérationnelles**](#applications-opérationnelles--databricks-apps) : Databricks Apps

En fin d'article, une [annexe](#annexe--les-commandes-par-partie) regroupe les commandes, les requêtes et le code des Labs, pour les copier plus facilement.

L'essentiel du module (statuts à fin novembre 2026, exemples exécutés en novembre 2026) :
- Les query tags et la table système `system.query.history` sont GA. Le coût d'un warehouse partagé s'impute par équipe, avec un délai : les lignes arrivent en général dans l'heure.
- Lakehouse//RT, le SQL warehouse à faible latence, est en Beta. Il n'exécute que des `SELECT` et des CTAS, et ne prend en charge ni Genie ni les tâches de jobs.
- Un tableau de bord est un document JSON, qui se lit et se recopie par l'API. Publié, il fait exécuter par défaut les requêtes de ses lecteurs avec les droits de données de son éditeur.
- Discuter avec un Genie Agent demande deux droits : `CAN VIEW` ou `CAN RUN` sur l'agent, et `SELECT` sur les données. Aucun droit sur le warehouse n'est nécessaire.
- Genie One est GA pour le chat, les documents, la mémoire et l'envoi de fichiers, mais la recherche web, l'exécution de code et les artefacts restent en Beta. Genie Ontology est GA et activée par défaut.
- Le Lab pose 8 questions figées, 3 fois chacune, à deux agents : l'un sur les tables brutes, l'autre avec une metric view, des commentaires et une instruction. Le premier donne 13 réponses justes sur 24. Le second en donne 24 sur 24.
- Une Databricks App ne crée aucune ressource : elle utilise celles qu'on lui déclare, avec les droits accordés à son service principal.

# Lab : initialisation du module

## Le SQL warehouse du parcours

_Droits requis : utilisateur autorisé à modifier le warehouse._

Le module reprend le warehouse `dbxlab-wh`. Seul son tag `module` change : il devient `m05`, pour que la consommation du warehouse soit imputée à ce module. 
Le tag `project` est conservé.

Les commandes :
```bash
# 1. Définir le tag à poser
TAG_KEY="module"
TAG_VALUE="m05"

# 2. Récupérer l'identifiant du warehouse
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 3. Construire la liste des tags : les tags existants, sans l'ancienne valeur de la clé, puis la nouvelle valeur
PAYLOAD=$(databricks warehouses get "$WH_ID" -o json -p dbxlab \
  | jq -c --arg k "$TAG_KEY" --arg v "$TAG_VALUE" '{
      tags: {
        custom_tags: (
          ((.tags.custom_tags // []) | map(select(.key != $k)))
          + [{key: $k, value: $v}]
        )
      }
    }')

# 4. Démarrer le warehouse (il doit être allumé pour que la mise à jour des tags fonctionne)
databricks warehouses start "$WH_ID" -p dbxlab

# 5. Mettre à jour les tags du warehouse
databricks warehouses edit "$WH_ID" -p dbxlab --json "$PAYLOAD"

# 6. Arrêter le warehouse
databricks warehouses stop "$WH_ID" -p dbxlab
```

## Création du schéma du module

La requête SQL :
```sql
-- 7. Créer le schéma du module
CREATE SCHEMA IF NOT EXISTS dbxlab.m05 COMMENT 'dbxlab - module m05';
```

## Création du jeu de données

Le jeu de données compte quatre tables : `magasins` (40 lignes), `produits` (500), `clients` (200 000) et `ventes` (10 millions). 

Les requêtes SQL :
```sql
-- 8. Créer le jeu de données
-- Table magasins
CREATE OR REPLACE TABLE dbxlab.m05.magasins AS
SELECT CAST(id AS INT) AS magasin_id,
       concat('Ville-', lpad(CAST(id AS STRING), 2, '0')) AS ville,
       element_at(array('IDF', 'Nord', 'Est', 'Ouest', 'Sud'),
                  -- tirage déterministe de la région
                  CAST(pmod(xxhash64(id, 'region'), 5) AS INT) + 1) AS region
FROM range(1, 41);

-- Table produits
CREATE OR REPLACE TABLE dbxlab.m05.produits AS
SELECT CAST(id AS INT) AS produit_id,
       concat('Produit-', lpad(CAST(id AS STRING), 3, '0')) AS libelle,
       element_at(array('Alimentaire', 'Boissons', 'Hygiène', 'Maison',
                        'Jardin', 'Textile', 'Jouets', 'High-tech'),
                  CAST(pmod(xxhash64(id, 'categorie'), 8) AS INT) + 1) AS categorie,
       -- prix de 5.00 à 199.99
       CAST(5 + pmod(xxhash64(id, 'prix'), 19500) / 100 AS DECIMAL(7,2)) AS prix_catalogue
FROM range(1, 501);

-- Table clients
CREATE OR REPLACE TABLE dbxlab.m05.clients AS
SELECT id AS client_id,
       -- 20 % de clients PRO
       IF(pmod(xxhash64(id, 'segment'), 10) < 2, 'PRO', 'PART') AS segment,
       date_add(DATE'2023-01-01', CAST(pmod(xxhash64(id, 'inscription'), 1400) AS INT)) AS date_inscription
FROM range(1, 200001);

-- Table ventes
CREATE OR REPLACE TABLE dbxlab.m05.ventes AS
SELECT v.id, v.date_vente, v.client_id, v.produit_id, v.magasin_id, v.qte,
       p.prix_catalogue AS prix_unit, v.taux_remise, v.statut
FROM (
  SELECT id,
         -- dates du 2025-01-01 au 2026-10-31
         date_add(DATE'2025-01-01', CAST(pmod(xxhash64(id, 'date'), 669) AS INT)) AS date_vente,
         pmod(xxhash64(id, 'client'), 200000) + 1 AS client_id,
         CAST(pmod(xxhash64(id, 'produit'), 500) AS INT) + 1 AS produit_id,
         CAST(pmod(xxhash64(id, 'magasin'), 40) AS INT) + 1 AS magasin_id,
         -- quantité de 1 à 5
         CAST(pmod(xxhash64(id, 'qte'), 5) AS INT) + 1 AS qte,
         -- 70 % des ventes sans remise
         CAST(CASE WHEN pmod(xxhash64(id, 'remise'), 10) < 7 THEN 0
                   ELSE 0.05 * (pmod(xxhash64(id, 'taux'), 4) + 1) END AS DECIMAL(3,2)) AS taux_remise,
         CASE WHEN pmod(xxhash64(id, 'statut'), 100) < 92 THEN 'VALIDEE'
              WHEN pmod(xxhash64(id, 'statut'), 100) < 97 THEN 'RETOURNEE'
              ELSE 'ANNULEE' END AS statut
  -- 10 millions de lignes
  FROM range(10000000)
) v
JOIN dbxlab.m05.produits p ON v.produit_id = p.produit_id;
```

## Des copies sans commentaire, faites avant tout commentaire

Un commentaire de colonne est visible de tout agent qui lit la table. Les deux agents du module ne peuvent donc pas lire les mêmes tables : l'agent "brut" lit des copies, faites **avant** de commenter les tables d'origine.

Les requêtes SQL :
```sql
-- 9. Créer les copies brutes des quatre tables, avant tout commentaire
CREATE TABLE dbxlab.m05.brut_ventes   AS SELECT * FROM dbxlab.m05.ventes;
CREATE TABLE dbxlab.m05.brut_clients  AS SELECT * FROM dbxlab.m05.clients;
CREATE TABLE dbxlab.m05.brut_magasins AS SELECT * FROM dbxlab.m05.magasins;
CREATE TABLE dbxlab.m05.brut_produits AS SELECT * FROM dbxlab.m05.produits;
```

## Les définitions métier

Les mêmes définitions figurent dans les commentaires de colonnes, dans la metric view et dans l'instruction de l'agent sémantique :
- le **chiffre d'affaires net** est la somme de `qte × prix_unit × (1 − taux_remise)` sur les ventes `VALIDEE`
- le **panier moyen** est ce chiffre d'affaires divisé par le nombre de ventes `VALIDEE`
- les **clients actifs** sont les clients distincts qui ont au moins une vente `VALIDEE` sur la période

Rien dans le nom de la colonne `statut` ne dit qu'une vente retournée sort du chiffre d'affaires. C'est cette connaissance que la couche sémantique apporte.

Les requêtes SQL :
```sql
-- 10. Commenter la colonne statut de la table ventes
ALTER TABLE dbxlab.m05.ventes ALTER COLUMN statut COMMENT
  'VALIDEE : vente conservée. RETOURNEE : article rendu et remboursé. ANNULEE : vente annulée avant encaissement. Seules les ventes VALIDEE entrent dans le chiffre d''affaires.';

-- 11. Commenter la colonne taux_remise de la table ventes
ALTER TABLE dbxlab.m05.ventes ALTER COLUMN taux_remise COMMENT 'Taux de remise appliqué à la vente, entre 0 et 0,20 (0,10 = 10 %).';

-- 12. Commenter la colonne prix_unit de la table ventes
ALTER TABLE dbxlab.m05.ventes ALTER COLUMN prix_unit COMMENT 'Prix unitaire avant remise, en euros.';

-- 13. Commenter la colonne qte de la table ventes
ALTER TABLE dbxlab.m05.ventes ALTER COLUMN qte COMMENT 'Quantité vendue.';

-- 14. Commenter la colonne segment de la table clients
ALTER TABLE dbxlab.m05.clients ALTER COLUMN segment COMMENT 'PART : particulier. PRO : professionnel.';

-- 15. Commenter la colonne region de la table magasins
ALTER TABLE dbxlab.m05.magasins ALTER COLUMN region COMMENT 'Région commerciale du magasin.';

-- 16. Décrire la table ventes (attendu : les commentaires sont présents)
DESCRIBE TABLE dbxlab.m05.ventes;
```

Résultat de la requête n°16 :

| col_name                 | data_type    | comment                                                                                                                                                                      |
| ------------------------ | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| id                       | bigint       | null                                                                                                                                                                         |
| date_vente               | date         | null                                                                                                                                                                         |
| client_id                | bigint       | null                                                                                                                                                                         |
| produit_id               | int          | null                                                                                                                                                                         |
| magasin_id               | int          | null                                                                                                                                                                         |
| qte                      | int          | Quantité vendue.                                                                                                                                                             |
| prix_unit                | decimal(7,2) | Prix unitaire avant remise, en euros.                                                                                                                                        |
| taux_remise              | decimal(3,2) | Taux de remise appliqué à la vente, entre 0 et 0,20 (0,10 = 10 %).                                                                                                           |
| statut                   | string       | VALIDEE : vente conservée. RETOURNEE : article rendu et remboursé. ANNULEE : vente annulée avant encaissement. Seules les ventes VALIDEE entrent dans le chiffre d'affaires. |
| # Clustering Information |              |                                                                                                                                                                              |
| # col_name               | data_type    | comment                                                                                                                                                                      |

La description de la table `brut_ventes` :
```sql
-- 17. Décrire la table brut_ventes (attendu : aucun commentaire)
DESCRIBE TABLE dbxlab.m05.brut_ventes;
```

Résultat de la requête n°17 :

| col_name                 | data_type    | comment |
| ------------------------ | ------------ | ------- |
| id                       | bigint       | null    |
| date_vente               | date         | null    |
| client_id                | bigint       | null    |
| produit_id               | int          | null    |
| magasin_id               | int          | null    |
| qte                      | int          | null    |
| prix_unit                | decimal(7,2) | null    |
| taux_remise              | decimal(3,2) | null    |
| statut                   | string       | null    |
| # Clustering Information |              |         |
| # col_name               | data_type    | comment |

Lecture du résultat :
- **Les commentaires sont posés** : les quatre colonnes commentées de `ventes` affichent leur définition, dont la règle sur `statut`.
- **La copie n'a rien hérité** : `brut_ventes` a été créée avant les `ALTER TABLE`, et toutes ses colonnes ont un commentaire `null`.

## La metric view de l'agent sémantique

La metric view `ventes_mv` porte les définitions métier sous forme de mesures :
- elle suit la spécification `version: 1.1` et joint `ventes` à `magasins` et à `produits`, en étoile ;
- les mesures `ca_net`, `nb_ventes` et `clients_actifs` ne retiennent que les ventes `VALIDEE`, par la clause `FILTER (WHERE …)` ;
- le panier moyen réutilise les deux premières mesures par `MEASURE()`.

Les requêtes SQL :
```sql
-- 18. Créer la metric view
CREATE OR REPLACE VIEW dbxlab.m05.ventes_mv
WITH METRICS LANGUAGE YAML AS $$
version: 1.1
source: dbxlab.m05.ventes
joins:
  - name: magasins
    source: dbxlab.m05.magasins
    on: source.magasin_id = magasins.magasin_id
  - name: produits
    source: dbxlab.m05.produits
    on: source.produit_id = produits.produit_id
fields:
  - name: date_vente
    expr: date_vente
  - name: mois
    expr: DATE_TRUNC('MONTH', date_vente)
  - name: region
    expr: magasins.region
  - name: magasin
    expr: magasins.ville
  - name: categorie
    expr: produits.categorie
measures:
  - name: ca_net
    expr: SUM(qte * prix_unit * (1 - taux_remise)) FILTER (WHERE statut = 'VALIDEE')
  - name: nb_ventes
    expr: COUNT(1) FILTER (WHERE statut = 'VALIDEE')
  - name: panier_moyen
    expr: MEASURE(ca_net) / MEASURE(nb_ventes)
  - name: clients_actifs
    expr: COUNT(DISTINCT client_id) FILTER (WHERE statut = 'VALIDEE')
$$;

-- 19. Lire le chiffre d'affaires net et le panier moyen des trois premiers mois
SELECT mois, MEASURE(ca_net) AS ca_net, MEASURE(panier_moyen) AS panier_moyen
FROM dbxlab.m05.ventes_mv GROUP BY ALL ORDER BY mois LIMIT 3;
```

Résultat de la requête n°19 :

| mois                     | ca_net         | panier_moyen  |
| ------------------------ | -------------- | ------------- |
| 2025-01-01T00:00:00.000Z | 124722264.2070 | 292.242234720 |
| 2025-02-01T00:00:00.000Z | 112155535.4145 | 291.325186019 |
| 2025-03-01T00:00:00.000Z | 124251449.5295 | 292.127461376 |


## Les dossiers et les variables du module

Les variables suivantes servent aux Labs suivants :
- `DBXLAB_WORKSPACE_URL`, pour les appels du lecteur aux API REST
- `DBXLAB_WORKSPACE_ID`, pour l'adresse du serveur MCP de Genie One
- `DBXLAB_ACCOUNT_ID`, pour donner des droits sur le service principal
- `DBXLAB_WAREHOUSE_ID`, pour désigner le warehouse dans les requêtes du lecteur.

Les commandes :
```bash
# 20. Créer le dossier local du module et s'y placer
mkdir -p m05 && cd m05

# 21. Créer le dossier du module dans le workspace partagé
databricks workspace mkdirs /Workspace/Shared/dbxlab/m05 -p dbxlab

# 22. Récupérer l'URL et l'identifiant du workspace, puis l'identifiant du compte
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
export DBXLAB_WORKSPACE_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.workspace_id.value')
export DBXLAB_ACCOUNT_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.account_id.value')

# 23. Récupérer l'identifiant du warehouse dbxlab-wh
export DBXLAB_WAREHOUSE_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')
```

## Le lecteur du module

Le lecteur est le service principal `dbxlab-m05-sp`. Il reçoit un secret OAuth valable 5 jours et le droit `CAN_USE` sur `dbxlab-wh`. L'administrateur se donne aussi, sur ce service principal, les rôles Manager et User.

Deux fonctions shell servent tout le module :
- `reader_token` obtient un jeton d'une heure pour le lecteur ;
- `reader_sql` lance une requête au nom du lecteur et n'affiche que l'état, les lignes et l'erreur.

Le jeton n'est valable qu'une heure : il faut relancer `reader_token` quand un appel de `reader_sql` est refusé pour jeton expiré.

La création du service principal :
```bash
# 24. Créer le service principal dbxlab-m05-sp
# (id : identifiant interne du service principal, applicationId : identifiant de client OAuth)
databricks service-principals create --display-name dbxlab-m05-sp -p dbxlab -o json \
  | jq '{id, applicationId, displayName}'
```

Résultat de la commande n°24 :
```console
$ databricks service-principals create --display-name dbxlab-m05-sp -p dbxlab -o json \
>   | jq '{id, applicationId, displayName}'
{
  "id": "75339554673567",
  "applicationId": "b212b324-c3bc-4068-a7b8-2b7e75450234",
  "displayName": "dbxlab-m05-sp"
}
```

La récupération et la vérification de l'`applicationId` :
```bash
# 25. Récupérer l'identifiant de client OAuth (applicationId)
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m05-sp'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 26. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_APP_ID}"
```

Résultat de la commande n°26 :
```console
$ echo "length: ${#SP_CLIENT_APP_ID}"
length: 36
```

La récupération et la vérification de l'identifiant interne :
```bash
# 27. Récupérer l'identifiant interne du service principal (id)
export SP_CLIENT_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m05-sp'" \
  -o json -p dbxlab | jq -r '.[0] | .id')

# 28. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_ID}"
```

Résultat de la commande n°28 :
```console
$ echo "length: ${#SP_CLIENT_ID}"
length: 14
```

La création du secret, gardé dans `SP_CLIENT_SECRET`, puis sa vérification :
```bash
# 29. Créer un secret OAuth valable 5 jours et le récupérer
export SP_CLIENT_SECRET=$(databricks service-principal-secrets-proxy create "$SP_CLIENT_ID" \
  --lifetime "432000s" -o json --profile dbxlab | jq -r '.secret')

# 30. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_SECRET}"
```

Résultat de la commande n°30 :
```console
$ echo "length: ${#SP_CLIENT_SECRET}"
length: 36
```

La préparation des rôles de l'utilisateur courant, puis leur application :
```bash
# 31. Préparer les rôles de l'utilisateur courant sur le service principal
RS="accounts/$DBXLAB_ACCOUNT_ID/servicePrincipals/$SP_CLIENT_APP_ID/ruleSets/default"
ETAG=$(databricks api get "/api/2.0/preview/accounts/access-control/rule-sets?name=$RS&etag=" \
  -p dbxlab | jq -r '.etag')
ME=$(databricks current-user me -p dbxlab | jq -r '.userName')
cat > rs.json <<EOF
{
  "name": "$RS",
  "rule_set": {
    "name": "$RS",
    "etag": "$ETAG",
    "grant_rules": [
      {
        "principals": ["users/$ME"],
        "role": "roles/servicePrincipal.manager"
      },
      {
        "principals": ["users/$ME"],
        "role": "roles/servicePrincipal.user"
      }
    ]
  }
}
EOF

# 32. Appliquer les rôles sur le service principal
databricks api put /api/2.0/preview/accounts/access-control/rule-sets --json @rs.json -p dbxlab
```

Résultat de la commande n°32 :
```console
$ databricks api put /api/2.0/preview/accounts/access-control/rule-sets --json @rs.json -p dbxlab
{
  "name": "accounts/f0000000-xxxx-xxxx-xxxx-000000000000/servicePrincipals/b212b324-c3bc-4068-a7b8-2b7e75450234/ruleSets/default",
  "etag": "1795718326431000",
  "grant_rules": [
    {
      "principals": [
        "users/lab.admin@dbxlab.fr"
      ],
      "role": "roles/servicePrincipal.manager"
    },
    {
      "principals": [
        "users/lab.admin@dbxlab.fr"
      ],
      "role": "roles/servicePrincipal.user"
    }
  ]
}
```

Le démarrage du warehouse, puis le droit `CAN_USE` donné au service principal :
```bash
# 33. Démarrer le warehouse (il doit être allumé pour que la mise à jour des droits fonctionne)
databricks warehouses start $DBXLAB_WAREHOUSE_ID -p dbxlab

# 34. Donner au service principal le droit d'utiliser le warehouse
databricks permissions update warehouses "$DBXLAB_WAREHOUSE_ID" -p dbxlab --json \
  '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'
```

Résultat de la commande n°34 :
```console
$ databricks permissions update warehouses "$DBXLAB_WAREHOUSE_ID" -p dbxlab --json \
>   '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'
{
  "access_control_list": [
    {
      "all_permissions": [
        {
          "inherited": false,
          "permission_level": "IS_OWNER"
        }
      ],
      "display_name": "lab.admin@dbxlab.fr",
      "user_name": "lab.admin@dbxlab.fr"
    },
    {
      "all_permissions": [
        {
          "inherited": false,
          "permission_level": "CAN_USE"
        }
      ],
      "display_name": "dbxlab-m05-sp",
      "service_principal_name": "b212b324-c3bc-4068-a7b8-2b7e75450234"
    },
    {
      "all_permissions": [
        {
          "inherited": true,
          "inherited_from_object": [
            "/sql/warehouses/"
          ],
          "permission_level": "CAN_MANAGE"
        }
      ],
      "group_name": "admins"
    }
  ],
  "object_id": "/sql/warehouses/a72d89bf1d8475d0",
  "object_type": "warehouses"
}
```

L'arrêt du warehouse, la définition des deux fonctions et la première requête du lecteur :
```bash
# 35. Arrêter le warehouse
databricks warehouses stop $DBXLAB_WAREHOUSE_ID -p dbxlab

# 36. Définir la fonction qui obtient un jeton M2M d'une heure, gardé dans le shell
reader_token() {
  export SP_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
    -d grant_type=client_credentials -d scope=all-apis | jq -r .access_token)
}

# 37. Définir la fonction qui exécute une requête SQL au nom du lecteur
reader_sql() {
  jq -n --arg wh "$DBXLAB_WAREHOUSE_ID" --arg s "$1" '{warehouse_id: $wh, statement: $s, wait_timeout: "30s"}' \
  | curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
      -H "Content-Type: application/json" -d @- \
  | jq '{state: .status.state, rows: .result.data_array, error: .status.error.message}'
}

# 38. Obtenir un jeton, puis exécuter une requête au nom du lecteur (attendu : l'applicationId, pas l'adresse de l'administrateur)
reader_token && reader_sql "SELECT current_user()"
```

Résultat de la commande n°38 :
```console
$ reader_token && reader_sql "SELECT current_user()"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "b212b324-c3bc-4068-a7b8-2b7e75450234"
    ]
  ],
  "error": null
}
```

Lecture du résultat :
- **Deux identifiants pour une identité** : l'`id` (14 caractères) désigne le service principal dans le workspace, l'`applicationId` (36 caractères) sert d'identifiant de client OAuth et de nom dans les droits.
- **Le lecteur est bien le service principal** : `current_user()` renvoie son `applicationId`, et non l'adresse de l'administrateur.

# Moteurs SQL : warehouses, éditeur et alertes, Lakehouse//RT, langage SQL

## Présentation

**Le SQL warehouse est le calcul de l'analyste** :
- En 2026, ses évolutions portent surtout sur l'observabilité, l'imputation des coûts et la protection d'un warehouse partagé. 
- Le tableau suivant donne le statut de quelques fonctions à fin novembre 2026 :

| Fonction                                                        | Statut à fin novembre 2026 |
| --------------------------------------------------------------- | -------------------------- |
| alertes Databricks SQL                                          | GA                         |
| détail de l'activité d'un warehouse                             | GA                         |
| table système `system.query.history`                            | GA                         |
| query tags                                                      | GA                         |
| timeout au niveau du warehouse                                  | GA                         |
| taille 5X-Large (512 workers)                                   | Public Preview             |
| Lakehouse//RT                                                   | Beta                       |
| row filters, column masks et politiques ABAC sur Lakehouse//RT  | Beta                       |

**Une étiquette posée sur la session** :
- `SET QUERY_TAGS['team'] = 'marketing'` étiquette les requêtes suivantes de la session, jusqu'à ce que l'étiquette soit modifiée ou retirée. 
- Les étiquettes se retrouvent dans la colonne `query_tags` de `system.query.history`. 
- Elles sont renseignées pour les SQL warehouses, Lakehouse//RT et le calcul serverless des notebooks et des jobs, et pour aucun autre type de calcul. 
- Une requête porte au plus 20 étiquettes, et une session au plus 10 Ko d'étiquettes ([documentation officielle](https://docs.databricks.com/aws/en/sql/user/queries/query-tags)). 
- Les lignes de l'historique arrivent en général dans l'heure.

**Une limite de temps à trois niveaux.** 
- Le paramètre `STATEMENT_TIMEOUT` vaut 172 800 secondes par défaut, soit 2 jours. 
- Il se règle sur la session, sur le warehouse et sur le workspace, et la première valeur définie dans cet ordre s'applique ([documentation officielle](https://docs.databricks.com/aws/en/sql/language-manual/parameters/statement_timeout)). 
- Le réglage au niveau du warehouse passe par le champ `statement_timeout` de l'API, des SDK, de Terraform ou des bundles. Le modifier redémarre le warehouse.

**Lakehouse//RT, un warehouse pour la faible latence** : (Ce module ne le teste pas)
- C'est un type de SQL warehouse serverless, pour des lectures à faible latence et à forte concurrence sur les tables Unity Catalog. 
- Il est en Beta et s'active en deux temps : l'équipe de compte Databricks l'ouvre sur le compte, puis un admin du workspace l'active dans la page `Previews`. 
- Ses principales limites sont les suivantes ([documentation officielle](https://docs.databricks.com/aws/en/compute/sql-warehouse/real-time)) :
    - **Requêtes** : il n'exécute que des `SELECT` et des `CREATE TABLE AS SELECT` (CTAS), en mode ANSI, qui ne se désactive pas
    - **Outils** : il ne prend en charge ni Genie, Genie Agents compris, ni les tâches de jobs
    - **Tables** : il refuse les tables du stockage par défaut, les tables externes, Hive, fédérées, partagées ou temporaires, et les tables de fichiers (CSV, JSON, Parquet…). Les tables système sont prises en charge
    - **Droits** : depuis novembre 2026, il lit les tables protégées par des row filters, des column masks ou des politiques ABAC, en Beta, mais ne crée ni ne modifie de politique
    - **Durée** : une requête est limitée à 2 minutes, et son timeout vaut 1 minute par défaut
    - **Connexion** : il n'accepte que l'API Statement Execution. Le pilote JDBC doit être en version 3.4.5 au moins et seul le pilote ODBC open source de Databricks est pris en charge.

**Le langage SQL gagne des fonctions** :
- Les fonctions suivantes sont GA à fin novembre 2026 :
    - les UDF Scala et Java Unity Catalog
    - les UDTF Python Unity Catalog, en Runtime 18
    - les UDF Python Unity Catalog scalaires et batch, sur tous les types de calcul pris en charge
        - Une UDF Python Unity Catalog s'exécute sur un SQL warehouse serverless ou pro, ou sur un cluster en Runtime 13.3 LTS ou plus.
    - La fonction `time_bucket(bucketSize, ts [, origin])` renvoie le début de l'intervalle de largeur fixe qui contient un horodatage. 
        - Elle sert à agréger une série temporelle par tranche, par exemple de 15 minutes. 
        - Elle est disponible en Databricks SQL et en Runtime 19 ou plus ([documentation officielle](https://docs.databricks.com/aws/en/sql/language-manual/functions/time_bucket)).
    - Les CTE récursives, la pipe syntax, le scripting SQL et les procédures stockées.

**Cas d'usage n°1** : Trois équipes, marketing, finance et supply chain, partagent le même warehouse serverless. Chacune pose son query tag dans ses connexions, et une requête mensuelle sur `system.query.history` impute la durée des requêtes par équipe. Un timeout au niveau du warehouse protège le warehouse d'une jointure cartésienne.
- **Avantages** : un seul warehouse à dimensionner et à surveiller, et une imputation par équipe sans warehouse dédié.
- **Inconvénients** : un client qui oublie le tag rend l'imputation incomplète, l'historique arrive avec un délai d'environ une heure, et changer le timeout du warehouse le redémarre.

**Cas d'usage n°2** : Un tableau de bord est consulté par mille personnes à 9 h. Le besoin, des lectures courtes et une forte concurrence, correspond à Lakehouse//RT.
- **Avantages** : un warehouse conçu pour la faible latence et la concurrence, qui accepte les tableaux de bord.
- **Inconvénients** : le produit est en Beta, s'active par l'équipe de compte, et limite les requêtes à 2 minutes et à certains types de tables. Un warehouse serverless classique, bien dimensionné, reste la référence à fin novembre 2026.

## Points d'attention

**L'imputation dépend de la discipline des clients** : Un query tag se pose dans la session : un outil BI ou un script qui ne le pose pas reste anonyme. La table d'historique arrive avec un délai d'environ une heure : elle sert à imputer les coûts après coup.

**Changer le timeout redémarre le warehouse** : Le réglage est GA, mais il ne passe que par l'API, les SDK, Terraform ou les bundles. Le warehouse redémarre automatiquement après chaque modification : le changement se planifie comme tout redémarrage.

**Une UDF Python lie la requête au type de warehouse** : Une vue qui appelle une UDF Python cesse de fonctionner pour un lecteur qui passe par un SQL warehouse classique.

## Lab

### Retrouver ses requêtes par étiquette

**Démarche** : deux query tags sont posés sur la session de l'éditeur SQL, puis trois requêtes lisent la metric view `ventes_mv`. Une heure plus tard, `system.query.history` est filtrée sur l'étiquette `team`, pour retrouver ces requêtes et leur durée.

Droits nécessaires : seuls les admins ont accès à `system.query.history`. Le texte des requêtes (`statement_text`) n'est lisible en entier que par un admin du compte ou un membre du groupe `databricks_pii_access`. Pour les autres, il s'affiche `<REDACTED>`.

La pose des query tags sur la session :
```sql
-- 1. Poser les query tags team et module sur la session courante
SET QUERY_TAGS['team'] = 'dbxlab', QUERY_TAGS['module'] = 'm05';
```

Résultat de la requête n°1 :

| key    | value  |
| ------ | ------ |
| team   | dbxlab |
| module | m05    |

La lecture du chiffre d'affaires net par région :
```sql
-- 2. Lire le chiffre d'affaires net par région dans la metric view
SELECT region, MEASURE(ca_net) FROM dbxlab.m05.ventes_mv GROUP BY ALL;
```

Résultat de la requête n°2 :

| region | measure(ca_net) |
| ------ | --------------- |
| Nord   | 402967148.1975  |
| Sud    | 669555299.6595  |
| IDF    | 469617791.0500  |
| Ouest  | 804870607.7290  |
| Est    | 335340764.6045  |

La lecture du panier moyen par catégorie :
```sql
-- 3. Lire le panier moyen par catégorie dans la metric view
SELECT categorie, MEASURE(panier_moyen) FROM dbxlab.m05.ventes_mv GROUP BY ALL;
```

Résultat de la requête n°3 :

| categorie   | measure(panier_moyen) |
| ----------- | --------------------- |
| Textile     | 318.180606681         |
| Jardin      | 277.464033073         |
| Maison      | 280.580260343         |
| Hygiène     | 296.878221250         |
| Alimentaire | 300.219651054         |
| Jouets      | 293.516602970         |
| Boissons    | 271.543974992         |
| High-tech   | 287.965183951         |

La lecture du nombre de clients actifs :
```sql
-- 4. Lire le nombre de clients actifs dans la metric view
SELECT MEASURE(clients_actifs) FROM dbxlab.m05.ventes_mv;
```

Résultat de la requête n°4 :

| measure(clients_actifs) |
| ----------------------- |
| 200000                  |


Une heure plus tard, la liste des requêtes qui portent l'étiquette `team = dbxlab` :
```sql
-- 5. Lister les requêtes de l'historique qui portent l'étiquette team = dbxlab (attendu : les requêtes n°2 à 4)
SELECT statement_id, execution_status, total_duration_ms, query_tags, statement_text
FROM system.query.history
WHERE query_tags['team'] = 'dbxlab' ORDER BY start_time;
```

Résultat de la requête n°5 :

|statement_id|execution_status|total_duration_ms|query_tags|statement_text|
|---|---|---|---|---|
|01f1e9ca-ee58-1fcd-a97f-c08e84bc4623|FINISHED|6858|{"module":"m05","team":"dbxlab"}|SELECT region, MEASURE(ca_net) FROM dbxlab.m05.ventes_mv GROUP BY ALL|
|01f1e9ca-ee58-1fce-beaf-47beebb5b8c5|FINISHED|1646|{"module":"m05","team":"dbxlab"}|SELECT categorie, MEASURE(panier_moyen) FROM dbxlab.m05.ventes_mv GROUP BY ALL|
|01f1e9ca-ee58-1fce-a181-ffbb2018398c|FINISHED|1010|{"module":"m05","team":"dbxlab"}|SELECT MEASURE(clients_actifs) FROM dbxlab.m05.ventes_mv|

Le comptage de ces requêtes :
```sql
-- 6. Compter les requêtes de l'historique qui portent l'étiquette team = dbxlab
SELECT COUNT(*) FROM system.query.history
WHERE MAP_CONTAINS_KEY(query_tags, 'team') AND query_tags['team'] = 'dbxlab';
```

Résultat de la requête n°6 :

|count(1)|
|---|
|3|

Lecture du résultat :
- **Les étiquettes sont posées sur la session** : la requête n°1 renvoie les deux paires clé-valeur. Elles s'appliquent aux requêtes suivantes de la session.
- **Les trois requêtes sont retrouvées par leur étiquette** : la requête n°5 renvoie les requêtes n°2 à 4, avec leurs deux étiquettes dans la colonne `query_tags`, leur durée et leur texte. La requête n°6 en compte 3.
- **Le `SET` n'est pas compté** : la requête n°1, qui pose les étiquettes, n'apparaît pas dans le résultat.
- **La durée s'impute par équipe** : la somme de `total_duration_ms` par valeur de `query_tags['team']` donne la part de chaque équipe dans l'usage d'un warehouse partagé.

### Couper une requête trop longue

**Démarche** : la limite de temps est posée sur la session, à 5 secondes, pour ne pas redémarrer le warehouse partagé. Une auto-jointure de `samples.tpch.lineitem` dépasse cette limite, puis la session revient à la valeur par défaut du système.

La limite de 5 secondes sur la session, puis la requête qui la dépasse :
```sql
-- 7. Limiter la durée des requêtes de la session courante à 5 secondes
SET STATEMENT_TIMEOUT = 5;

-- 8. Exécuter une requête de plus de 5 secondes
SELECT COUNT(*) FROM samples.tpch.lineitem a
JOIN samples.tpch.lineitem b ON a.l_partkey = b.l_partkey;
```

Résultat de la requête n°8 :
```text
Statement has timed out after 5 seconds.
```

Le retour de la session à la valeur par défaut du système :
```sql
-- 9. Remettre la limite de la session à la valeur par défaut du système (172 800 secondes)
SET STATEMENT_TIMEOUT = 172800;
```

Lecture du résultat :
- **La requête est coupée à la limite de la session** : le message cite la durée de 5 secondes. Le réglage ne vaut que pour cette session, sans toucher au warehouse partagé.
- **La valeur de session prime** : tant qu'elle est définie, elle s'applique avant celles du warehouse et du workspace. 

> [!Note]
> La requête coupée est enregistrée dans `system.query.history`, en général dans l'heure. La colonne `execution_status` y prend l'une des valeurs `FINISHED`, `FAILED` ou `CANCELED`.

### Une UDF Python gouvernée comme une table

**Démarche** : une UDF Python Unity Catalog est créée, puis appelée sur le warehouse `dbxlab-wh`. Le lecteur reçoit `USE CATALOG` et `USE SCHEMA`, puis appelle la fonction, d'abord sans le droit `EXECUTE`, puis avec.

La création de la fonction Python, puis son premier appel :
```sql
-- 10. Créer la fonction Python
CREATE FUNCTION dbxlab.m05.calculate_bmi(weight_kg DOUBLE, height_m DOUBLE)
RETURNS DOUBLE
LANGUAGE PYTHON
AS $$
return weight_kg / (height_m ** 2)
$$;

-- 11. Appeler la fonction Python
SELECT h, w, dbxlab.m05.calculate_bmi(w, h) AS bmi
FROM VALUES (1.75, 70.0), (1.62, 55.0) AS t(h, w);
```

Résultat de la requête n°11 :

| h    | w    | bmi                |
| ---- | ---- | ------------------ |
| 1.75 | 70.0 | 22.857142857142858 |
| 1.62 | 55.0 | 20.957171162932475 |

Les droits `USE CATALOG` et `USE SCHEMA` du lecteur (remplacez `<application-id>` par la valeur de la variable `SP_CLIENT_APP_ID`) :
```sql
-- 12. Donner au service principal le droit USE CATALOG sur le catalogue
GRANT USE CATALOG ON CATALOG dbxlab TO `<application-id>`;

-- 13. Donner au service principal le droit USE SCHEMA sur le schéma
GRANT USE SCHEMA ON SCHEMA dbxlab.m05 TO `<application-id>`;
```

La commande :
```bash
# 14. Appeler la fonction au nom du lecteur (attendu : un refus, faute de droit sur la fonction)
reader_sql "SELECT dbxlab.m05.calculate_bmi(70.0, 1.75)"
```

Résultat de la commande n°14 :
```console
$ reader_sql "SELECT dbxlab.m05.calculate_bmi(70.0, 1.75)"
{
  "state": "FAILED",
  "rows": null,
  "error": "[INSUFFICIENT_PERMISSIONS] Insufficient privileges:\nPrincipal 'dbxlab-m05-sp' does not have EXECUTE on Routine or Model 'dbxlab.m05.calculate_bmi'. SQLSTATE: 42501; line 1 pos 7"
}
```

La requête SQL :
```sql
-- 15. Donner au service principal le droit EXECUTE sur la fonction
GRANT EXECUTE ON FUNCTION dbxlab.m05.calculate_bmi TO `<application-id>`;
```

La commande :
```bash
# 16. Appeler à nouveau la fonction au nom du lecteur (attendu : environ 22,86)
reader_sql "SELECT dbxlab.m05.calculate_bmi(70.0, 1.75)"
```

Résultat de la commande n°16 :
```console
$ reader_sql "SELECT dbxlab.m05.calculate_bmi(70.0, 1.75)"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "22.857142857142858"
    ]
  ],
  "error": null
}
```

Lecture du résultat :
- **La fonction se gouverne comme une table** : `USE CATALOG` et `USE SCHEMA` ne suffisent pas. Sans `EXECUTE`, l'appel échoue avec `INSUFFICIENT_PERMISSIONS`, et le message nomme le droit manquant et la fonction.
- **Un seul `GRANT` débloque l'appel** : après la requête n°15, le lecteur obtient la même valeur que l'administrateur à la requête n°11. L'API Statement Execution la renvoie sous forme de chaîne.

### Agréger par tranche de 15 minutes

**Démarche** : `time_bucket` est appliquée à un horodatage seul, puis à six horodatages choisis aux bornes des tranches de 15 minutes, pour voir dans quelle tranche tombe chaque borne.

La tranche d'un horodatage seul :
```sql
-- 17. Calculer la tranche de 15 minutes d'un horodatage
SELECT time_bucket(INTERVAL '15' MINUTE, TIMESTAMP '2024-01-01 11:27:00') AS bucket;
```

Résultat de la requête n°17 :

| bucket                   |
| ------------------------ |
| 2024-01-01T11:15:00.000Z |

Le comptage des six horodatages par tranche :
```sql
-- 18. Compter six horodatages par tranche de 15 minutes
SELECT time_bucket(INTERVAL '15' MINUTE, ts) AS bucket, COUNT(*) AS n
FROM VALUES (TIMESTAMP '2024-01-01 11:02:00'), (TIMESTAMP '2024-01-01 11:14:59'),
            (TIMESTAMP '2024-01-01 11:15:00'), (TIMESTAMP '2024-01-01 11:27:00'),
            (TIMESTAMP '2024-01-01 11:29:59'), (TIMESTAMP '2024-01-01 11:30:00') AS t(ts)
GROUP BY ALL ORDER BY bucket;
```

Résultat de la requête n°18 :

| bucket                   | n   |
| ------------------------ | --- |
| 2024-01-01T11:00:00.000Z | 2   |
| 2024-01-01T11:15:00.000Z | 3   |
| 2024-01-01T11:30:00.000Z | 1   |

Lecture du résultat :
- **La fonction renvoie le début de la tranche** : 11:27 tombe dans la tranche qui commence à 11:15.
- **La borne de début appartient à la tranche, la borne de fin à la suivante** : 11:14:59 reste dans la tranche de 11:00, tandis que 11:15:00 et 11:30:00 ouvrent chacun une nouvelle tranche.
- **Les tranches sont alignées sur une origine** : sans troisième argument, l'origine est `1970-01-01 00:00:00`, et les tranches de 15 minutes commencent donc à :00, :15, :30 et :45.

# Analytique conversationnelle et BI : tableaux de bord, Genie Agents, Genie One, Genie Ontology

## Présentation

**Deux étages pour Genie** : 
- Les Genie Agents sont des espaces par domaine, configurés par l'équipe data : données, métriques, règles métier et réponses vérifiées. Ils alimentent Genie One, l'interface des utilisateurs métier ([documentation officielle](https://docs.databricks.com/aws/en/genie/)). 
- L'équipe data construit l'agent, et le métier converse avec Genie One ou directement avec l'agent.

Le tableau suivant donne le statut d'une partie des fonctions de Genie à fin novembre 2026 :

| Fonction                                             | Statut à fin novembre 2026         |
| ---------------------------------------------------- | ---------------------------------- |
| chat Genie One                                       | GA                                 |
| Agent mode des Genie Agents                          | GA                                 |
| API Agent mode                                       | GA                                 |
| serveur MCP de Genie One (`system.ai.genie_one_mcp`) | GA                                 |
| connecteurs MCP fournis par Databricks               | GA                                 |
| mémoire                                              | GA                                 |
| envoi de fichiers dans un agent                      | GA                                 |
| voix                                                 | GA                                 |
| application de bureau (macOS et Windows)             | GA                                 |
| MCP App                                              | Beta                               |
| exécution de code                                    | Beta                               |
| recherche web                                        | Beta                               |
| artefacts et slides                                  | Beta                               |
| application mobile                                   | Public Preview                     |
| Genie Ontology                                       | GA, activée par défaut             |
| intégration à Slack et à Teams                       | GA                                 |

**Une réponse de Genie est du SQL** : Une question se pose à un agent de trois façons
- **API** : `start-conversation`, GA, renvoie un message à suivre. En appel direct, il faut sonder l'état toutes les 1 à 5 secondes, avec un délai plafonné à 1 minute, et abandonner après 10 minutes ([documentation officielle](https://docs.databricks.com/aws/en/genie/conversation-api)) ;
- **CLI** : `databricks genie start-conversation` attend l'état `COMPLETED` jusqu'à 20 minutes par défaut (option `--timeout`), ou rend la main tout de suite avec `--no-wait` ([documentation officielle](https://docs.databricks.com/aws/en/dev-tools/cli/reference/genie-commands)) ;
- **Interface** : Genie One ou la page de l'agent.

> [!Note]
> La réponse porte une pièce jointe, dont le SQL et le résultat se lisent par `get-message` et `…/query-result`. C'est ce qui rend Genie vérifiable : le SQL généré se relit et se compare à une référence.

**Deux droits pour converser** : Les droits se répartissent ainsi
- **Converser avec un agent** : au moins `CAN VIEW` sur l'agent, et `SELECT` sur les données ;
- **Gérer un agent** : l'entitlement Databricks SQL, `CAN USE` sur un warehouse pro ou serverless, `SELECT` sur les données et `CAN EDIT` sur l'agent.

> [!Note]
> La gouvernance de Genie est donc celle d'Unity Catalog, plus le partage d'un objet du workspace.

**Un agent se crée aussi par l'API** :
- `POST /api/2.0/genie/spaces`, prend un `warehouse_id` et la configuration de l'agent, sous forme de chaîne JSON, dans `serialized_space` ([documentation officielle](https://docs.databricks.com/api/genie/v1/create-space)). 
- Cette configuration porte au moins une source (table, metric view…), et peut ajouter des descriptions de colonnes, une instruction texte, des exemples de SQL et des questions de benchmark. 
- Une seule instruction texte est permise par agent ([documentation officielle](https://docs.databricks.com/aws/en/genie/conversation-api)). Un agent devient ainsi un fichier versionnable, et un test se rejoue avec les mêmes fichiers.

**Genie One s'ouvre aux outils tiers par MCP** :
- Le serveur MCP est `system.ai.genie_one_mcp`, un objet Unity Catalog de type `mcp_service`. Il utilise le chat de Genie One ([documentation officielle](https://docs.databricks.com/aws/en/agents/mcp/genie-mcp)). 
- Son accès exige :
    - `EXECUTE` sur le service, accordé par `databricks grants update mcp_service`, après que le metastore admin s'est accordé `MANAGE` sur `system.ai`
    - `USE CATALOG` sur `system` et `USE SCHEMA` sur `system.ai`

> [!Warning]
> L'ancien endpoint Beta `/api/2.0/mcp/genie` est déprécié.

**Genie Ontology apprend du workspace** : ([documentation officielle](https://docs.databricks.com/aws/en/genie/genie-ontology/))
- Elle tire des snippets (fragments de connaissance) des actifs du workspace et de leur usage : définitions de métriques, sources de référence et règles métier. 
- Un snippet appris ne se modifie pas directement : il faut corriger la source, ou modéliser le concept. 
- Les snippets sont filtrés par les droits Unity Catalog, et la page ne documente aucune désactivation. 
- Les sources de connaissance externes sont en Beta.

**Le tableau de bord est un document** :
- Un tableau de bord AI/BI se lit et se recrée par l'API Lakeview, à travers le champ `serialized_dashboard`. 
- La publication embarque par défaut les identifiants de l'éditeur (`embed_credentials` vaut `true`). 
- - Un dataset pris directement sur une metric view comprend toutes ses dimensions et mesures, sans filtre ni exclusion de colonne.

Le tableau suivant donne le statut des nouveautés des tableaux de bord à fin novembre 2026 ([notes de version AI/BI 2026](https://docs.databricks.com/aws/en/ai-bi/release-notes/2026)) :

| Fonction                          | Statut à fin novembre 2026 |
| --------------------------------- | -------------------------- |
| Ask Genie dans un tableau de bord | GA                         |
| metric views locales              | GA                         |
| mesures de fenêtre numériques     | GA                         |
| relations entre datasets          | GA                         |
| matérialisation des datasets SQL  | Beta                       |
| Insights                          | Beta                       |

**Les relations relient deux datasets** : ([documentation officielle](https://docs.databricks.com/aws/en/dashboards/manage/data-modeling/dashboard-relationships/create-relationships))
- Une relation joint deux datasets sur une seule égalité, en `Many-to-One` ou en `One-to-Many`, avec au plus un modèle sémantique par tableau de bord. 
- Un filtre posé sur une dimension se propage aux faits. 

**Cas d'usage n°1** : Des responsables régionaux interrogent leurs ventes. Plutôt que de demander un nouveau tableau de bord, ils posent leurs questions à un Genie Agent branché sur une metric view.
- **Avantages** : un délai de réponse court, et la même définition des mesures que dans les tableaux de bord, puisque les deux lisent `ventes_mv`.
- **Inconvénients** : des réponses non déterministes, des droits à donner à la fois sur l'agent et sur les données, et une Genie Ontology active par défaut, sans l'avoir choisie.

**Cas d'usage n°2** : Un tableau de bord régional est diffusé à toute l'entreprise. Publié avec les identifiants de l'éditeur, il s'affiche pour chacun, sans droit sur les tables.
- **Avantages** : aucun `GRANT` à gérer.
- **Inconvénients** : chacun voit tout ce que voit l'éditeur. Pour que les row filters s'appliquent à chaque lecteur, il faut publier sans les identifiants de l'éditeur, et accorder les droits.

## Points d'attention

**Le non-déterminisme se mesure** : 
- Une même question posée deux fois peut produire deux SQL différents. 
- La qualité d'un agent s'évalue en posant plusieurs fois les mêmes questions et en comparant chaque SQL à une référence.

**Le droit sur l'agent ne remplace pas le droit sur la donnée, et réciproquement** : 
- Partager un agent avec un groupe sans lui donner `SELECT` produit un agent inutile. 
- Donner `SELECT` sans partager l'agent laisse le groupe au SQL direct. 
- La publication d'un tableau de bord avec les identifiants de l'éditeur fait l'inverse : le lecteur voit ce que voit l'éditeur, sans droit propre sur les tables.

## Lab

**Préparer les deux agents.** Les Labs de cette section comparent deux Genie Agents construits sur les mêmes ventes :

| Agent                       | Données                                                               | Instruction      |
| --------------------------- | --------------------------------------------------------------------- | ---------------- |
| `dbxlab-m05-brut` (A)       | `brut_ventes`, `brut_clients`, `brut_magasins`, `brut_produits`       | aucune           |
| `dbxlab-m05-semantique` (B) | `ventes`, `clients`, `magasins`, `produits` (commentées), `ventes_mv` | celle ci-dessous |

L'instruction texte de l'agent B, la seule permise par agent ([documentation officielle](https://docs.databricks.com/aws/en/genie/conversation-api)), est la suivante : "Le chiffre d'affaires s'entend toujours net : ventes au statut VALIDEE, quantité × prix unitaire × (1 − taux de remise). Pour le chiffre d'affaires, le panier moyen et les clients actifs, utiliser la metric view dbxlab.m05.ventes_mv. Les périodes portent sur date_vente."

L'agent B ne reçoit ni exemple de SQL ni question de benchmark : ils lui donneraient les réponses du test.

**Démarche** : les deux agents sont créés par l'API `POST /api/2.0/genie/spaces`, à partir d'un fichier JSON. Leurs identifiants sont ensuite relevés, puis la configuration complète de chaque agent est exportée, pour que le test se rejoue avec les mêmes fichiers.

Les commandes de création de l'agent A :
```bash
# 1. Écrire dans payload_a.json la configuration de l'agent A (quatre tables brutes, sans instruction)
cat > payload_a.json <<EOF
{
    "title": "dbxlab-m05-brut",
    "warehouse_id": "${DBXLAB_WAREHOUSE_ID}",
    "parent_path": "/Workspace/Shared/dbxlab/m05",
    "serialized_space": "{\"version\":1,\"data_sources\":{\"tables\":[{\"identifier\":\"dbxlab.m05.brut_clients\"},{\"identifier\":\"dbxlab.m05.brut_magasins\"},{\"identifier\":\"dbxlab.m05.brut_produits\"},{\"identifier\":\"dbxlab.m05.brut_ventes\"}]}}"
}
EOF

# 2. Créer l'agent A
databricks api post /api/2.0/genie/spaces -p dbxlab --json @payload_a.json
```

Résultat de la commande n°2 :
```console
$ databricks api post /api/2.0/genie/spaces -p dbxlab --json @payload_a.json
{
  "space_id": "01f1e9d241771d57a823e050802904e6",
  "title": "dbxlab-m05-brut",
  "warehouse_id": "a72d89bf1d8475d0",
  "serialized_space": "{\n  \"version\": 2,\n  \"data_sources\": {\n    \"tables\": [\n      {\n        \"identifier\": \"dbxlab.m05.brut_clients\"\n      },\n      {\n        \"identifier\": \"dbxlab.m05.brut_magasins\"\n      },\n      {\n        \"identifier\": \"dbxlab.m05.brut_produits\"\n      },\n      {\n        \"identifier\": \"dbxlab.m05.brut_ventes\"\n      }\n    ]\n  }\n}\n",
  "etag": "ba4954e82ce8414d0d2838a4512b7dbebcac160bd9a078949a53fb7b6b334622",
  "create_time": "2026-11-26T19:47:47.597Z",
  "update_time": "2026-11-26T19:47:47.597Z"
}
```

Les commandes de création de l'agent B :
```bash
# 3. Écrire dans payload_b.json la configuration de l'agent B (quatre tables commentées, la metric view et l'instruction texte)
cat > payload_b.json <<EOF
{
    "title": "dbxlab-m05-semantique",
    "warehouse_id": "${DBXLAB_WAREHOUSE_ID}",
    "parent_path": "/Workspace/Shared/dbxlab/m05",
    "serialized_space": "{\"version\":1,\"data_sources\":{\"tables\":[{\"identifier\":\"dbxlab.m05.clients\"},{\"identifier\":\"dbxlab.m05.magasins\"},{\"identifier\":\"dbxlab.m05.produits\"},{\"identifier\":\"dbxlab.m05.ventes\"},{\"identifier\":\"dbxlab.m05.ventes_mv\"}]},\"instructions\":{\"text_instructions\":[{\"id\":\"7f3c9a2e4b1d4e8f9a0c5d6e7f8a9b0c\",\"content\":[\"Le chiffre d'affaires s'entend toujours net : ventes au statut VALIDEE, quantité × prix unitaire × (1 − taux de remise). Pour le chiffre d'affaires, le panier moyen et les clients actifs, utiliser la metric view dbxlab.m05.ventes_mv. Les périodes portent sur date_vente.\"]}]}}"
}
EOF

# 4. Créer l'agent B
databricks api post /api/2.0/genie/spaces -p dbxlab --json @payload_b.json
```

Résultat de la commande n°4 :
```console
$ databricks api post /api/2.0/genie/spaces -p dbxlab --json @payload_b.json
{
  "space_id": "01f1e9d2de5d12a5a771d532660292fe",
  "title": "dbxlab-m05-semantique",
  "warehouse_id": "a72d89bf1d8475d0",
  "serialized_space": "{\n  \"version\": 2,\n  \"data_sources\": {\n    \"tables\": [\n      {\n        \"identifier\": \"dbxlab.m05.clients\"\n      },\n      {\n        \"identifier\": \"dbxlab.m05.magasins\"\n      },\n      {\n        \"identifier\": \"dbxlab.m05.produits\"\n      },\n      {\n        \"identifier\": \"dbxlab.m05.ventes\"\n      },\n      {\n        \"identifier\": \"dbxlab.m05.ventes_mv\"\n      }\n    ]\n  },\n  \"instructions\": {\n    \"text_instructions\": [\n      {\n        \"id\": \"7f3c9a2e4b1d4e8f9a0c5d6e7f8a9b0c\",\n        \"content\": [\n          \"Le chiffre d'affaires s'entend toujours net : ventes au statut VALIDEE, quantité × prix unitaire × (1 − taux de remise). Pour le chiffre d'affaires, le panier moyen et les clients actifs, utiliser la metric view dbxlab.m05.ventes_mv. Les périodes portent sur date_vente.\"\n        ]\n      }\n    ]\n  }\n}\n",
  "etag": "59a8838bf15a03e02c2bb7f13240c3dbd58be2369d2da1fb2ad0349fb9a95a2c",
  "create_time": "2026-11-26T19:52:10.824Z",
  "update_time": "2026-11-26T19:52:10.824Z"
}
```

La liste des agents du module :
```bash
# 5. Lister les agents du module
databricks genie list-spaces -p dbxlab -o json | jq '.spaces[] | select(.title | startswith("dbxlab-m05")) | {space_id, title}'
```

Résultat de la commande n°5 :
```console
$ databricks genie list-spaces -p dbxlab -o json | jq '.spaces[] | select(.title | startswith("dbxlab-m05")) | {space_id, title}'
{
  "space_id": "01f1e9d2de5d12a5a771d532660292fe",
  "title": "dbxlab-m05-semantique"
}
{
  "space_id": "01f1e9d241771d57a823e050802904e6",
  "title": "dbxlab-m05-brut"
}
```

La récupération des identifiants des deux agents, puis l'export de leur configuration :
```bash
# 6. Récupérer l'identifiant de l'agent A
export SPACE_A=$(databricks genie list-spaces -p dbxlab -o json | jq -r '.spaces[] | select(.title == "dbxlab-m05-brut") | .space_id')

# 7. Récupérer l'identifiant de l'agent B
export SPACE_B=$(databricks genie list-spaces -p dbxlab -o json | jq -r '.spaces[] | select(.title == "dbxlab-m05-semantique") | .space_id')

# 8. Exporter la configuration complète de chaque agent, puis afficher ses clés de premier niveau
for s in A B; do
  id=$([ "$s" = A ] && echo "$SPACE_A" || echo "$SPACE_B")
  databricks api get "/api/2.0/genie/spaces/$id?include_serialized_space=true" -p dbxlab \
    > "agent_$s.json"
  jq -r '.serialized_space | fromjson | keys' "agent_$s.json"
done
```

Résultat de la commande n°8 :
```console
$ for s in A B; do
>   id=$([ "$s" = A ] && echo "$SPACE_A" || echo "$SPACE_B")
>   databricks api get "/api/2.0/genie/spaces/$id?include_serialized_space=true" -p dbxlab \
>     > "agent_$s.json"
>   jq -r '.serialized_space | fromjson | keys' "agent_$s.json"
> done
[
  "data_sources",
  "version"
]
[
  "data_sources",
  "instructions",
  "version"
]
```

Lecture du résultat :
- **Le serveur normalise la configuration** : les fichiers déclarent `"version":1`, et chaque agent créé renvoie `"version": 2` dans `serialized_space`. La documentation demande la version 2 pour un nouvel agent.
- **L'agent B porte son instruction** : sa configuration exportée contient la clé `instructions`, absente de celle de l'agent A.
- **Les deux identifiants servent aux Labs suivants** : ils sont gardés dans les variables `SPACE_A` et `SPACE_B`, et les fichiers `agent_A.json` et `agent_B.json` permettent de recréer les agents à l'identique.

### Un tableau de bord est un document JSON

**Démarche** : un tableau de bord est créé dans l'interface, sur la metric view. Son JSON est lu par l'API Lakeview, puis un second tableau de bord est créé à partir de ce seul JSON. Le premier est ensuite publié sans préciser `embed_credentials`, pour voir la valeur par défaut, puis dépublié.

Droits nécessaires : `CAN MANAGE` sur le dossier pour y créer un tableau de bord, `CAN EDIT` sur le tableau de bord pour le publier, et `CAN USE` sur le warehouse.

Dans l'interface, créez un tableau de bord `dbxlab-m05-dash` dans `/Workspace/Shared/dbxlab/m05`, avec :
- un dataset sur `dbxlab.m05.ventes_mv` ;
- un graphique de `ca_net` par `mois`.

Visualisation du tableau de bord créé :
[![Tableau de bord dbxlab-m05-dash, page Home : aire de ca_net par mois de janvier 2025 à octobre 2026, entre 110 M et 125 M](/blog/web/20270111_Blog_Databricks2026_M05_01.png "Tableau de bord - graphique de ca_net par mois")](/blog/web/20270111_Blog_Databricks2026_M05_01.png) 

Puis, la lecture du tableau de bord par l'API Lakeview ([documentation officielle](https://docs.databricks.com/aws/en/dashboards/tutorials/dashboard-crud-api)) :
```bash
# 9. Récupérer l'identifiant du tableau de bord dbxlab-m05-dash
export DASH_ID=$(databricks api get /api/2.0/lakeview/dashboards -p dbxlab | jq -r '.dashboards[] | select(.display_name == "dbxlab-m05-dash") | .dashboard_id')

# 10. Enregistrer la définition du tableau de bord dans dbxlab-m05-dash.json
databricks api get "/api/2.0/lakeview/dashboards/$DASH_ID" -p dbxlab > dbxlab-m05-dash.json

# 11. Afficher les pages et les datasets du tableau de bord
jq -r '.serialized_dashboard | fromjson | {pages: [.pages[]?.displayName], datasets: [.datasets[]?.displayName]}' dbxlab-m05-dash.json
```

Résultat de la commande n°11 :
```console
$ jq -r '.serialized_dashboard | fromjson | {pages: [.pages[]?.displayName], datasets: [.datasets[]?.displayName]}' dbxlab-m05-dash.json
{
  "pages": [
    "Home"
  ],
  "datasets": [
    "ventes_mv"
  ]
}
```

La création de la copie à partir du fichier JSON :
```bash
# 12. Créer le tableau de bord dbxlab-m05-dash-copy à partir de dbxlab-m05-dash.json
databricks api post /api/2.0/lakeview/dashboards -p dbxlab \
  --json "$(jq -c '{display_name: "dbxlab-m05-dash-copy", warehouse_id, parent_path, serialized_dashboard}' dbxlab-m05-dash.json)" \
  | jq '{dashboard_id, display_name}'
```

Résultat de la commande n°12 :
```console
$ databricks api post /api/2.0/lakeview/dashboards -p dbxlab \
>   --json "$(jq -c '{display_name: "dbxlab-m05-dash-copy", warehouse_id, parent_path, serialized_dashboard}' dbxlab-m05-dash.json)" \
>   | jq '{dashboard_id, display_name}'
{
  "dashboard_id": "01f1e9d7cf3e1251ae8823bc69fcef03",
  "display_name": "dbxlab-m05-dash-copy"
}
```

La récupération de l'identifiant de la copie, puis la publication du premier tableau de bord :
```bash
# 13. Récupérer l'identifiant du tableau de bord dbxlab-m05-dash-copy
export DASH_COPY_ID=$(databricks api get /api/2.0/lakeview/dashboards -p dbxlab | jq -r '.dashboards[] | select(.display_name == "dbxlab-m05-dash-copy") | .dashboard_id')

# 14. Publier le tableau de bord dbxlab-m05-dash sans préciser embed_credentials, et afficher la valeur par défaut
databricks api post "/api/2.0/lakeview/dashboards/$DASH_ID/published" -p dbxlab \
  --json "{\"warehouse_id\": \"$DBXLAB_WAREHOUSE_ID\"}" | jq '{embed_credentials, warehouse_id}'
```

Résultat de la commande n°14 :
```console
$ databricks api post "/api/2.0/lakeview/dashboards/$DASH_ID/published" -p dbxlab \
>   --json "{\"warehouse_id\": \"$DBXLAB_WAREHOUSE_ID\"}" | jq '{embed_credentials, warehouse_id}'
{
  "embed_credentials": true,
  "warehouse_id": "a72d89bf1d8475d0"
}
```

La dépublication de ce tableau de bord :
```bash
# 15. Dépublier le tableau de bord dbxlab-m05-dash
databricks api delete "/api/2.0/lakeview/dashboards/$DASH_ID/published" -p dbxlab
```

Résultat de la commande n°15 :
```console
$ databricks api delete "/api/2.0/lakeview/dashboards/$DASH_ID/published" -p dbxlab
{}
```

Lecture du résultat :
- **Le JSON décrit le tableau de bord** : le champ `serialized_dashboard` contient les pages et les datasets, ici la page `Home` et le dataset `ventes_mv`.
- **Le JSON suffit à recréer le tableau de bord** : la commande n°12 crée `dbxlab-m05-dash-copy` avec les seuls champs du fichier exporté. Un tableau de bord se versionne donc comme un fichier.
- **La publication embarque les identifiants de l'éditeur par défaut** : la requête n°14 ne précise pas `embed_credentials`, et la réponse renvoie `true`. Les lecteurs voient alors les données avec les droits de l'éditeur.
- **La dépublication retire la version publiée** : la commande n°15 renvoie un objet vide. Le tableau de bord n'est pas mis à la corbeille, ce qui demanderait un `DELETE` sur `/api/2.0/lakeview/dashboards/{id}`.

### Un filtre qui traverse deux datasets

**Démarche** : deux datasets sont ajoutés au tableau de bord `dbxlab-m05-dash`, puis reliés par une relation Many-to-One. Un filtre posé sur la région, une colonne de la dimension, doit alors restreindre un graphique construit sur les faits.

Droits nécessaires : `CAN EDIT` sur le tableau de bord et `CAN USE` sur un SQL warehouse.

Dans l'interface, en mode édition de `dbxlab-m05-dash` :
- ajoutez deux datasets, sur `dbxlab.m05.ventes` et sur `dbxlab.m05.magasins`
- dans l'onglet `Data`, cliquez sur `Get started with Relationships`, puis déclarez une relation Many-to-One de `ventes.magasin_id` vers `magasins.magasin_id`
- ajoutez un graphique du nombre de ventes par mois, sur le dataset `ventes`
- ajoutez un filtre sur la colonne `region` du dataset `magasins`

Visualisation du tableau de bord avec le filtre sur la région IDF :
[![Page Relation du tableau de bord, filtre global region = IDF : histogramme du nombre de ventes par mois, autour de 80 k](/blog/web/20270111_Blog_Databricks2026_M05_02.png "Tableau de bord filtré sur la région IDF")](/blog/web/20270111_Blog_Databricks2026_M05_02.png) 

Lecture du résultat :
- **Le filtre traverse la relation** : le filtre, posé sur le dataset `magasins`, restreint le graphique construit sur le dataset `ventes`. La documentation le formule ainsi : "Filters on dimension tables propagate to related fact tables".
- **Aucune jointure n'est écrite** : le SQL du dataset `ventes` ne contient ni jointure ni sous-requête vers `magasins`. La relation du modèle sémantique suffit.

### Une question par la CLI, et le SQL de la réponse

**Démarche** : une question sur le chiffre d'affaires net de 2025 est posée à l'agent B par la CLI. Le SQL généré est lu dans une pièce jointe de la réponse, puis le résultat de ce SQL est récupéré.

Droits nécessaires : au moins `CAN VIEW` sur l'agent B, et `SELECT` sur les données.

La question posée à l'agent B, puis le résumé de sa réponse :
```bash
# 16. Poser la question à l'agent B, attendre l'état COMPLETED et enregistrer la réponse dans e9.json
databricks genie start-conversation "$SPACE_B" "Quel est le chiffre d'affaires net de 2025 ?" -p dbxlab -o json > e9.json

# 17. Afficher un résumé de la réponse : identifiants, statut, texte et SQL de chaque pièce jointe
jq '{conversation_id, message_id: (.message_id // .id), status, attachments: [.attachments[]? | {attachment_id, text: .text.content, sql: .query.query}]}' e9.json
```

Résultat de la commande n°17 :
```console
$ jq '{conversation_id, message_id: (.message_id // .id), status, attachments: [.attachments[]? | {attachment_id, text: .text.content, sql: .query.query}]}' e9.json
{
  "conversation_id": "01f1e9d95c121e5fa17ef0988a8bb82d",
  "message_id": "01f1e9d95ce215c1bcc57a479dead1d0",
  "status": "COMPLETED",
  "attachments": [
    {
      "attachment_id": "01f1e9d960d81e53892a83ad9ccc7be7",
      "text": null,
      "sql": "SELECT MEASURE(`ca_net`) AS `ca_net`\nFROM `dbxlab`.`m05`.`ventes_mv`\nWHERE `date_vente` >= DATE '2025-01-01' AND `date_vente` < DATE '2026-01-01'\nGROUP BY ALL"
    },
    {
      "attachment_id": "01f1e9d961c11a6faf6602e22a3e431b",
      "text": null,
      "sql": null
    },
    {
      "attachment_id": null,
      "text": "Le **chiffre d'affaires net 2025** est de **1 463 420 128,7110** sur la période du **1er janvier 2025 au 31 décembre 2025**. Comme le résultat contient **1 seule ligne** avec `ca_net = 1 463 420 128,7110`, cela correspond au total net pour toute l’année 2025.",
      "sql": null
    }
  ]
}
```

La récupération des identifiants, puis le statut du message :
```bash
# 18. Récupérer les identifiants de la conversation, du message et de la pièce jointe qui porte le SQL
export CONV_ID=$(jq -r .conversation_id e9.json)
export MSG_ID=$(jq -r '.message_id // .id' e9.json)
export ATT_ID=$(jq -r '[.attachments[]? | select(.query) | .attachment_id][0]' e9.json)

# 19. Vérifier le statut du message
databricks genie get-message "$SPACE_B" "$CONV_ID" "$MSG_ID" -p dbxlab -o json | jq '.status'
```

Résultat de la commande n°19 :
```console
$ databricks genie get-message "$SPACE_B" "$CONV_ID" "$MSG_ID" -p dbxlab -o json | jq '.status'
"COMPLETED"
```

Le résultat de la requête SQL de la pièce jointe :
```bash
# 20. Récupérer le résultat de la requête SQL de la pièce jointe
databricks genie get-message-attachment-query-result "$SPACE_B" "$CONV_ID" "$MSG_ID" "$ATT_ID" -p dbxlab -o json \
| jq '.statement_response.result.data_array // .'
```

Résultat de la commande n°20 :
```console
$ databricks genie get-message-attachment-query-result "$SPACE_B" "$CONV_ID" "$MSG_ID" "$ATT_ID" -p dbxlab -o json \
> | jq '.statement_response.result.data_array // .'
[
  [
    "1463420128.7110"
  ]
]
```

Lecture du résultat :
- **La réponse contient du SQL relisible** : la première pièce jointe porte la requête générée. L'agent B lit `MEASURE(ca_net)` dans `ventes_mv` et filtre `date_vente` sur l'année 2025, comme le demande son instruction.
- **Le texte et les données concordent** : le résumé en français annonce `1 463 420 128,7110`, la valeur que renvoie la commande n°20, sous forme de chaîne.


### Voir l'agent ne suffit pas

**Démarche** : l'agent B est partagé avec le service principal `dbxlab-m05-sp` en `CAN VIEW`, sans `SELECT` sur les données. Une question lui est posée au nom du service principal par l'API REST de Genie. Puis `SELECT` est accordé sur le schéma, et la même question est reposée.

> [!Note]
> Le service principal a déjà `USE CATALOG` et `USE SCHEMA`. Le niveau `CAN VIEW` de l'interface s'écrit `CAN_READ` dans l'API des permissions.

Le partage de l'agent B avec le service principal :
```bash
# 21. Donner au service principal le droit CAN_READ sur l'agent B
databricks api patch "/api/2.0/permissions/genie/${SPACE_B}" -p dbxlab --json "{
  \"access_control_list\": [
    {
      \"service_principal_name\": \"${SP_CLIENT_APP_ID}\",
      \"permission_level\": \"CAN_READ\"
    }
  ]
}"
```

Résultat de la commande n°21 :
```console
$ databricks api patch "/api/2.0/permissions/genie/${SPACE_B}" -p dbxlab --json "{
>   \"access_control_list\": [
>     {
>       \"service_principal_name\": \"${SP_CLIENT_APP_ID}\",
>       \"permission_level\": \"CAN_READ\"
>     }
>   ]
> }"
{
  "object_id": "/genie/1960124895108879",
  "object_type": "genie",
  "access_control_list": [
    {
      "service_principal_name": "b212b324-c3bc-4068-a7b8-2b7e75450234",
      "display_name": "dbxlab-m05-sp",
      "all_permissions": [
        {
          "permission_level": "CAN_READ",
          "inherited": false
        }
      ]
    },
    {
      "group_name": "users",
      "all_permissions": [
        {
          "permission_level": "CAN_MANAGE",
          "inherited": true,
          "inherited_from_object": [
            "/directories/548936530901804"
          ]
        }
      ]
    },
    {
      "group_name": "admins",
      "all_permissions": [
        {
          "permission_level": "CAN_MANAGE",
          "inherited": true,
          "inherited_from_object": [
            "/directories/"
          ]
        }
      ]
    }
  ]
}
```

La vérification du droit accordé :
```bash
# 22. Vérifier le droit du service principal sur l'agent B
databricks api get "/api/2.0/permissions/genie/${SPACE_B}" -p dbxlab \
  | jq '.access_control_list[] | select(.service_principal_name != null and .display_name == "dbxlab-m05-sp")'
```

Résultat de la commande n°22 :
```console
$ databricks api get "/api/2.0/permissions/genie/${SPACE_B}" -p dbxlab \
>   | jq '.access_control_list[] | select(.service_principal_name != null and .display_name == "dbxlab-m05-sp")'
{
  "service_principal_name": "b212b324-c3bc-4068-a7b8-2b7e75450234",
  "display_name": "dbxlab-m05-sp",
  "all_permissions": [
    {
      "permission_level": "CAN_READ",
      "inherited": false
    }
  ]
}
```

Les commandes de la question au nom du service principal ([API Conversation](https://docs.databricks.com/aws/en/genie/conversation-api)) :
```bash
# 23. Définir la fonction qui pose une question à l'agent B au nom du service principal
sp_genie() {
  reader_token
  local r cid mid st i
  r=$(jq -n --arg c "$1" '{content: $c}' \
      | curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/genie/spaces/$SPACE_B/start-conversation" \
          -H "Authorization: Bearer $SP_TOKEN" -H "Content-Type: application/json" -d @-)
  cid=$(echo "$r" | jq -r '.conversation_id // empty'); mid=$(echo "$r" | jq -r '.message_id // empty')
  # Afficher l'erreur si la conversation est refusée dès le départ
  [ -z "$mid" ] && { echo "$r" | jq '{error_code, message}'; return; }
  # Sonder l'état toutes les 5 secondes, et abandonner après 10 minutes
  for i in $(seq 1 120); do
    sleep 5
    r=$(curl -s "$DBXLAB_WORKSPACE_URL/api/2.0/genie/spaces/$SPACE_B/conversations/$cid/messages/$mid" \
          -H "Authorization: Bearer $SP_TOKEN")
    st=$(echo "$r" | jq -r .status)
    case "$st" in COMPLETED|FAILED|CANCELLED) break;; esac
  done
  echo "$r" | jq '{status, error, attachments: [.attachments[]? | {text: .text.content, sql: .query.query}]}'
}

# 24. Poser la question à l'agent B au nom du service principal (attendu : un échec, faute de SELECT sur les données)
sp_genie "Quel est le chiffre d'affaires net de 2025 ?"
```

Résultat de la commande n°24 :
```console
$ sp_genie "Quel est le chiffre d'affaires net de 2025 ?"
{
  "status": "FAILED",
  "error": {
    "error": "PERMISSION_DENIED: An error occurred accessing the schema. Failed to fetch tables for the agent. Please resolve these errors to continue: No access to 'dbxlab.m05.clients', 'dbxlab.m05.magasins', 'dbxlab.m05.produits', 'dbxlab.m05.ventes', and 'dbxlab.m05.ventes_mv'. To use this Genie agent, you must have SELECT on each data asset, and at least USE CATALOG and USE SCHEMA on the containing catalog and schema..",
    "type": "TABLES_MISSING_EXCEPTION"
  },
  "attachments": []
}
```

La requête SQL (remplacez `<application-id>` par la valeur de la variable `SP_CLIENT_APP_ID`) :
```sql
-- 25. Donner au service principal le droit SELECT sur le schéma dbxlab.m05
GRANT SELECT ON SCHEMA dbxlab.m05 TO `<application-id>`;
```

La commande :
```bash
# 26. Poser à nouveau la question au nom du service principal (attendu : l'état COMPLETED, avec du SQL)
sp_genie "Quel est le chiffre d'affaires net de 2025 ?"
```

Résultat de la commande n°26 :
```console
$ sp_genie "Quel est le chiffre d'affaires net de 2025 ?"
{
  "status": "COMPLETED",
  "error": null,
  "attachments": [
    {
      "text": null,
      "sql": "SELECT MEASURE(`ca_net`) AS `ca_net`\nFROM `dbxlab`.`m05`.`ventes_mv`\nWHERE `date_vente` >= '2025-01-01' AND `date_vente` < '2026-01-01'\nGROUP BY ALL"
    },
    {
      "text": null,
      "sql": null
    },
    {
      "text": "Le **chiffre d'affaires net 2025** est de **1 463 420 128,7110**. Sur la période du **1er janvier 2025 au 31 décembre 2025**, le résultat affiché contient **une seule valeur consolidée** : **ca_net = 1 463 420 128,7110**.",
      "sql": null
    }
  ]
}
```

Lecture du résultat :
- **Le partage de l'agent ne donne pas accès aux données** : avec `CAN_READ` seul, la conversation démarre, mais le message échoue avec `TABLES_MISSING_EXCEPTION`. Le message nomme les cinq sources de l'agent et rappelle les droits attendus : `SELECT` sur chaque source, `USE CATALOG` et `USE SCHEMA`.
- **Un seul `GRANT` débloque la réponse** : après la requête n°25, le service principal obtient le même chiffre d'affaires que l'administrateur au Lab précédent.
- **Le SQL change d'une question à l'autre** : la date est écrite ici en chaîne (`'2025-01-01'`), et non en `DATE '2025-01-01'` comme à la commande n°17. Le résultat est le même, mais le SQL généré n'est pas déterministe.
- **L'agent hérite des droits de son dossier** : le groupe `users` a `CAN_MANAGE` sur l'agent B, hérité d'un dossier parent de l'agent, placé sous `/Workspace/Shared`. Tout utilisateur du workspace peut donc le modifier ou le partager.

### Genie One depuis un client MCP local

**Démarche** : un script Python local se connecte au serveur MCP de Genie One, avec le profil OAuth `dbxlab` de l'administrateur. Il lit le schéma des outils pour en tirer les noms d'arguments, plutôt que de les supposer. Il pose ensuite une question, puis sonde l'état de la réponse jusqu'à la fin du traitement.

Droits nécessaires : `EXECUTE` sur le service MCP `system.ai.genie_one_mcp`, `USE CATALOG` sur `system`, `USE SCHEMA` sur `system.ai`, et l'affectation au workspace.

Contenu du fichier **genie_one_mcp.py** :
```python
# genie_one_mcp.py : poser une question à Genie One par son serveur MCP GA
import asyncio, json, os, sys
import httpx
from databricks.sdk import WorkspaceClient
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

# Avec l'option --sp, s'authentifier comme le service principal dbxlab-m05-sp ;
# sinon, utiliser le profil OAuth dbxlab de l'utilisateur
AS_SP = "--sp" in sys.argv
w = (WorkspaceClient(host=os.environ["DBXLAB_WORKSPACE_URL"], client_id=os.environ["SP_CLIENT_APP_ID"],
                     client_secret=os.environ["SP_CLIENT_SECRET"]) if AS_SP
     else WorkspaceClient(profile="dbxlab"))
# Adresse du serveur MCP GA de Genie One
URL = (f"{w.config.host}/ai-gateway/mcp-services/system.ai.genie_one_mcp"
       f"?o={os.environ['DBXLAB_WORKSPACE_ID']}")
QUESTION = "Quel est le chiffre d'affaires net par région en 2025 ?"

async def main():
    # En-tête Authorization, jamais affiché
    headers = w.config.authenticate()
    async with httpx.AsyncClient(headers=headers) as http_client:
        async with streamable_http_client(URL, http_client=http_client) as (read, write):
            async with ClientSession(read, write) as s:
                await s.initialize()
                tools = {t.name: t for t in (await s.list_tools()).tools}
                # Afficher le nom de chaque outil et le schéma de ses arguments
                for t in tools.values():
                    print(t.name, json.dumps(t.input_schema.get("properties", {}), ensure_ascii=False))
                ask = tools["genie_ask"].input_schema
                # Prendre le premier argument requis de genie_ask
                arg = ask.get("required", list(ask["properties"]))[0]
                r = await s.call_tool("genie_ask", {arg: QUESTION})
                text = r.content[0].text
                print("ask:", text[:800])
                state = json.loads(text)
                poll = tools["genie_poll_response"].input_schema.get("required", [])
                # Sonder l'état toutes les 5 secondes, pendant 5 minutes au plus
                for _ in range(60):
                    if str(state.get("status", "")).upper() in ("COMPLETED", "FAILED", "CANCELLED"):
                        break
                    await asyncio.sleep(5)
                    r = await s.call_tool("genie_poll_response", {k: state[k] for k in poll if k in state})
                    keep = {k: state[k] for k in poll if k in state}
                    if getattr(r, "structured_content", None):
                        state = r.structured_content | keep
                    else:
                        raw = r.content[0].text if r.content else ""
                        try:
                            state = json.loads(raw) | keep
                        except json.JSONDecodeError:
                            state = {"status": "COMPLETED", "text": raw} | keep
                print("final:", json.dumps(state, ensure_ascii=False))
                if r.content:
                    print("\n--- Réponse texte ---\n", r.content[0].text)

asyncio.run(main())
```

Les versions des paquets `mcp` et `databricks-sdk` :
```bash
# 27. Afficher les versions des paquets mcp et databricks-sdk
uv run --with mcp --with databricks-sdk python -c "import importlib.metadata as m; print(m.version('mcp'), m.version('databricks-sdk'))"
```

Résultat de la commande n°27 :
```console
$ uv run --with mcp --with databricks-sdk python -c "import importlib.metadata as m; print(m.version('mcp'), m.version('databricks-sdk'))"
Installed 37 packages in 19ms
2.3.0 0.171.0
```

L'exécution du script avec le profil de l'utilisateur :
```bash
# 28. Exécuter le script genie_one_mcp.py avec le profil de l'utilisateur
uv run --with mcp --with httpx --with databricks-sdk python genie_one_mcp.py
```

Résultat de la commande n°28 :
```console
$ uv run --with mcp --with httpx --with databricks-sdk python genie_one_mcp.py
genie_ask {"question": {"type": "string", "description": "The natural-language data question to ask Genie."}, "conversation_id": {"type": "string", "description": "Optional. Continue an existing Genie conversation by passing its ID."}}
genie_poll_response {"conversation_id": {"type": "string", "description": "The `conversation_id` from the `genie_ask` response (same conversation, whether new or continued)."}, "response_id": {"type": "string", "description": "The `response_id` from the `genie_ask` response."}}
genie_get_query_result {"conversation_id": {"type": "string", "description": "The `conversation_id` from `genie_ask` / `genie_poll_response`."}, "response_id": {"type": "string", "description": "The `response_id` from `genie_ask` / `genie_poll_response`."}, "item_id": {"type": "string", "description": "The query item id from `genie_poll_response` — `structuredContent.query_items[].item_id`, or the `Tool-call IDs` agent comment in the poll text. Looks like `pub_..._output`; never a `query_...` embed id."}}
genie_cancel_response {"conversation_id": {"type": "string", "description": "The `conversation_id` from the `genie_ask` response whose in-flight turn should stop."}}
ask: {"response_id":"b7590ade9ec64e259e9edd8999b511ef","conversation_id":"63ba456fe1c84bf3905028dd25cdcea7","status":"in_progress"}
final: {"response_id": "b7590ade9ec64e259e9edd8999b511ef", "conversation_id": "63ba456fe1c84bf3905028dd25cdcea7", "status": "completed", "deep_link": "https://dbx-00000000-xxxx.cloud.databricks.com/one/chat/threads/63ba456fe1c84bf3905028dd25cdcea7?o=9999999999999999&utm_source=genie_chat_mcp", "final_answer": "## Chiffre d'affaires net par région en 2025\n\nLe CA net total en 2025 s'élève à environ **1,46 milliard €**, réparti sur 5 régions. [dbxlab-m05-semantique](https://dbx-00000000-xxxx.cloud.databricks.com/genie/rooms/01f1e9d2de5d12a5a771d532660292fe?isDbOne=true&utm_source=one-chat&o=9999999999999999)\n\n| Région | CA net (€) |\n|--------|-----------|\n| **Ouest** | 438,9 M€ |\n| **Sud** | 365,7 M€ |\n| **IDF** | 256,4 M€ |\n| **Nord** | 219,7 M€ |\n| **Est** | 182,8 M€ |\n\n| region | ca_net |\n| --- | --- |\n| Ouest | 438886134.0455 |\n| Sud | 365665065.0240 |\n| IDF | 256422136.8265 |\n| Nord | 219668163.5455 |\n| Est | 182778629.2695 |\n\n### Points clés\n\n- **Ouest** domine largement avec **438,9 M€**, soit environ **30 %** du CA net total.\n- **Sud** se positionne en deuxième avec **365,7 M€** (\\~25 %).\n- **IDF** représente **256,4 M€** (\\~18 %).\n- **Nord** et **Est** complètent le classement avec respectivement **219,7 M€** et **182,8 M€**.\n\nLe chiffre d'affaires net est calculé selon la définition métier : ventes au statut **VALIDEE**, avec la formule *quantité × prix unitaire × (1 − taux de remise)*, sur la période `date_vente` de l'année 2025. [dbxlab-m05-semantique](https://dbx-00000000-xxxx.cloud.databricks.com/genie/rooms/01f1e9d2de5d12a5a771d532660292fe?isDbOne=true&utm_source=one-chat&o=9999999999999999)", "progress_steps": null, "narration_instruction": null, "query_items": null}

--- Réponse texte ---
 <!-- agent: Genie has finished. Your reply MUST include the [Explore in Databricks](url) link rendered verbatim as a markdown link — do not paraphrase it. Also include any other cited artifact links from the body, and bold the key numbers. -->

**Status:** completed

<details><summary>Genie's reasoning</summary>

I'll help you find the net revenue by region for 2025. Let me search for relevant data assets and business context.

</details>

<details><summary>Genie's reasoning</summary>

The most promising asset is the **Tableau de Bord des Ventes** dashboard which contains sales data with revenue information. Let me also check the Genie space the user frequently uses and inspect the dashboard for its SQL queries.

</details>

<details><summary>Genie's reasoning</summary>

The Genie space **dbxlab-m05-semantique** is highly relevant — it contains sales data with specific instructions about net revenue calculation (ventes au statut VALIDEE, quantité × prix unitaire × (1 − taux de remise)), and it mentions using the metric view `dbxlab.m05.ventes_mv`. It also has a `magasins` table which likely contains region data. Let me ask this Genie space directly.

</details>

<details><summary>Genie's reasoning</summary>

The Genie space returned a clear and complete answer. The space is the right one (it covers sales data with the curated net revenue definition), and the question was understood correctly — it filtered on 2025, grouped by region, and used the `MEASURE(ca_net)` metric from the metric view. Let me deliver the final response.

</details>

## Chiffre d'affaires net par région en 2025

Le CA net total en 2025 s'élève à environ **1,46 milliard €**, réparti sur 5 régions. [dbxlab-m05-semantique](https://dbx-00000000-xxxx.cloud.databricks.com/genie/rooms/01f1e9d2de5d12a5a771d532660292fe?isDbOne=true&utm_source=one-chat&o=9999999999999999)

| Région | CA net (€) |
|--------|-----------|
| **Ouest** | 438,9 M€ |
| **Sud** | 365,7 M€ |
| **IDF** | 256,4 M€ |
| **Nord** | 219,7 M€ |
| **Est** | 182,8 M€ |
…

Le chiffre d'affaires net est calculé selon la définition métier : ventes au statut **VALIDEE**, avec la formule *quantité × prix unitaire × (1 − taux de remise)*, sur la période `date_vente` de l'année 2025. [dbxlab-m05-semantique](https://dbx-00000000-xxxx.cloud.databricks.com/genie/rooms/01f1e9d2de5d12a5a771d532660292fe?isDbOne=true&utm_source=one-chat&o=9999999999999999)

[Explore in Databricks](https://dbx-00000000-xxxx.cloud.databricks.com/one/chat/threads/63ba456fe1c84bf3905028dd25cdcea7?o=9999999999999999&utm_source=genie_chat_mcp)

<!-- agent: Tool-call IDs for your follow-up Genie tool calls; not user-facing — do not repeat them in your reply.
- `conversation_id`: `63ba456fe1c84bf3905028dd25cdcea7`
- `response_id`: `b7590ade9ec64e259e9edd8999b511ef`
-->
```

Lecture du résultat :
- **Le serveur expose quatre outils** : `genie_ask`, `genie_poll_response`, `genie_get_query_result` et `genie_cancel_response`. Le script lit leur schéma : `genie_ask` attend `question`, et accepte `conversation_id` en option pour poursuivre une conversation.
- **La question est asynchrone** : `genie_ask` renvoie aussitôt l'état `in_progress`, avec un `response_id`. Le script appelle ensuite `genie_poll_response` jusqu'à l'état `completed`.
- **Genie One choisit lui-même l'agent** : son raisonnement parcourt les actifs accessibles, dont un tableau de bord et l'agent `dbxlab-m05-semantique`, puis retient l'agent, jugé "highly relevant".
- **La réponse passe par la metric view** : Genie One indique avoir utilisé `MEASURE(ca_net)` de `ventes_mv`, et reprend la définition de l'instruction de l'agent B.
- **La réponse s'adresse aussi au client MCP** : le texte contient des commentaires HTML destinés à l'agent qui l'appelle, comme le lien à reprendre ou les identifiants pour la suite de la conversation. Un client qui affiche la réponse brute doit les filtrer.

Pour rejouer le Lab, les commandes qui suppriment les conversations de l'agent B et de Genie One (vérifiez la liste des identifiants avant de lancer la commande n°30) :
```bash
# 29. Supprimer les conversations de l'agent B
for id in $(databricks genie list-conversations "$SPACE_B" -p dbxlab -o json | jq -r '.conversations[]?.conversation_id // .[]?.id'); do
  databricks genie delete-conversation "$SPACE_B" "$id" -p dbxlab
done

# 30. Supprimer les conversations de Genie One
for id in $(databricks api get /api/2.0/genie/one/conversations -p dbxlab | jq -r '.conversations[]?.conversation_id // .conversations[]?.id'); do
  databricks api delete "/api/2.0/genie/one/conversations/${id}" -p dbxlab
done
```

### Le serveur MCP est un objet Unity Catalog

**Démarche** : le metastore admin s'accorde `MANAGE` sur le schéma `system.ai`, puis donne au service principal `USE CATALOG` sur `system`, `USE SCHEMA` sur `system.ai` et `EXECUTE` sur le service MCP. Le script du Lab précédent est ensuite relancé au nom du service principal, avec l'option `--sp`.

La récupération du nom de l'administrateur, puis son droit `MANAGE` sur `system.ai` :
```bash
# 31. Récupérer le nom d'utilisateur de l'administrateur
ME=$(databricks current-user me -p dbxlab | jq -r .userName)

# 32. Donner à l'administrateur le droit MANAGE sur le schéma system.ai
databricks grants update schema system.ai -p dbxlab \
  --json '{"changes": [{"principal": "'"$ME"'", "add": ["MANAGE"]}]}'
```

Résultat de la commande n°32 :
```console
$ databricks grants update schema system.ai -p dbxlab \
>   --json '{"changes": [{"principal": "'"$ME"'", "add": ["MANAGE"]}]}'
{
  "privilege_assignments": [
    {
      "principal": "account users",
      "privileges": [
        "EXECUTE",
        "READ_VOLUME",
        "SELECT",
        "USE_SCHEMA"
      ]
    },
    {
      "principal": "lab.admin@dbxlab.fr",
      "privileges": [
        "MANAGE"
      ]
    }
  ]
}
```

Le droit `USE_CATALOG` du service principal sur `system` :
```bash
# 33. Donner au service principal le droit USE_CATALOG sur le catalogue system
databricks grants update catalog system -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "add": ["USE_CATALOG"]}]}'
```

Résultat de la commande n°33 :
```console
$ databricks grants update catalog system -p dbxlab \
>   --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "add": ["USE_CATALOG"]}]}'
{
  "privilege_assignments": [
    {
      "principal": "DB - RESERVED - account admins",
      "privileges": [
        "USE_CATALOG"
      ]
    },
    {
      "principal": "account users",
      "privileges": [
        "USE_CATALOG"
      ]
    },
    {
      "principal": "b212b324-c3bc-4068-a7b8-2b7e75450234",
      "privileges": [
        "USE_CATALOG"
      ]
    }
  ]
}
```

Le droit `USE_SCHEMA` du service principal sur `system.ai` :
```bash
# 34. Donner au service principal le droit USE_SCHEMA sur le schéma system.ai
databricks grants update schema system.ai -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "add": ["USE_SCHEMA"]}]}'
```

Résultat de la commande n°34 :
```console
$ databricks grants update schema system.ai -p dbxlab \
>   --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "add": ["USE_SCHEMA"]}]}'
{
  "privilege_assignments": [
    {
      "principal": "account users",
      "privileges": [
        "EXECUTE",
        "READ_VOLUME",
        "SELECT",
        "USE_SCHEMA"
      ]
    },
    {
      "principal": "b212b324-c3bc-4068-a7b8-2b7e75450234",
      "privileges": [
        "USE_SCHEMA"
      ]
    },
    {
      "principal": "lab.admin@dbxlab.fr",
      "privileges": [
        "MANAGE"
      ]
    }
  ]
}
```

Le droit `EXECUTE` du service principal sur le service MCP :
```bash
# 35. Donner au service principal le droit EXECUTE sur le service MCP system.ai.genie_one_mcp
databricks grants update mcp_service system.ai.genie_one_mcp -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "add": ["EXECUTE"]}]}'
```

Résultat de la commande n°35 :
```console
$ databricks grants update mcp_service system.ai.genie_one_mcp -p dbxlab \
>   --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "add": ["EXECUTE"]}]}'
{
  "privilege_assignments": [
    {
      "principal": "b212b324-c3bc-4068-a7b8-2b7e75450234",
      "privileges": [
        "EXECUTE"
      ]
    }
  ]
}
```

L'exécution du script au nom du service principal :
```bash
# 36. Exécuter le script genie_one_mcp.py au nom du service principal
uv run --with mcp --with httpx --with databricks-sdk python genie_one_mcp.py --sp
```

Résultat de la commande n°36 :
```console
$ uv run --with mcp --with httpx --with databricks-sdk python genie_one_mcp.py --sp
genie_ask {"question": {"type": "string", "description": "The natural-language data question to ask Genie."}, "conversation_id": {"type": "string", "description": "Optional. Continue an existing Genie conversation by passing its ID."}}
genie_poll_response {"conversation_id": {"type": "string", "description": "The `conversation_id` from the `genie_ask` response (same conversation, whether new or continued)."}, "response_id": {"type": "string", "description": "The `response_id` from the `genie_ask` response."}}
genie_get_query_result {"conversation_id": {"type": "string", "description": "The `conversation_id` from `genie_ask` / `genie_poll_response`."}, "response_id": {"type": "string", "description": "The `response_id` from `genie_ask` / `genie_poll_response`."}, "item_id": {"type": "string", "description": "The query item id from `genie_poll_response` — `structuredContent.query_items[].item_id`, or the `Tool-call IDs` agent comment in the poll text. Looks like `pub_..._output`; never a `query_...` embed id."}}
genie_cancel_response {"conversation_id": {"type": "string", "description": "The `conversation_id` from the `genie_ask` response whose in-flight turn should stop."}}
ask: {"response_id":"382fae79f466409885287ed9b29feeb6","conversation_id":"453c477fd90040ceb60ec10450454de5","status":"in_progress"}
final: {"response_id": "382fae79f466409885287ed9b29feeb6", "conversation_id": "453c477fd90040ceb60ec10450454de5", "status": "completed", "deep_link": "https://dbx-00000000-xxxx.cloud.databricks.com/one/chat/threads/453c477fd90040ceb60ec10450454de5?o=9999999999999999&utm_source=genie_chat_mcp", "final_answer": "## Aucune donnée de chiffre d'affaires trouvée dans ce workspace\n\nAprès une recherche approfondie, **aucune table, dashboard ou Genie space contenant des données de chiffre d'affaires net par région n'a été trouvée** dans ce workspace Databricks. [Recherche précédente identique](https://dbx-00000000-xxxx.cloud.databricks.com/one/chat/threads/f2df745ead5a4c08b23f13163e80a395?o=9999999999999999)\n\nLes seules tables disponibles appartiennent au catalogue **`samples`**, qui contient uniquement des données de démonstration fournies par Databricks (TPC-H, TPC-DS, Bakehouse) et ne reflètent pas les données réelles de votre organisation.\n\n### Recommandations\n\n1. **Vérifier l'accès aux catalogues** — Il est possible que des tables contenant vos données financières existent dans un catalogue auquel vous n'avez pas encore accès. Contactez votre administrateur Databricks pour vérifier les permissions.\n2. **Préciser la source de données** — Si vous connaissez le nom du catalogue ou du schéma contenant vos données de revenus (par exemple `finance`, `analytics`, `gold`), partagez-le moi et je pourrai explorer directement.\n3. **Importer les données** — Si ces données ne sont pas encore dans Databricks, elles devront être ingérées depuis votre système source (ERP, CRM, data warehouse, etc.).", "progress_steps": null, "narration_instruction": null, "query_items": null}

--- Réponse texte ---
 <!-- agent: Genie has finished. Your reply MUST include the [Explore in Databricks](url) link rendered verbatim as a markdown link — do not paraphrase it. Also include any other cited artifact links from the body, and bold the key numbers. -->

**Status:** completed

<details><summary>Genie's reasoning</summary>

I found a very recent conversation with the exact same question. Let me fetch it to reuse the approach and assets.

</details>

<details><summary>Genie's reasoning</summary>

The previous conversation found no relevant revenue data — only sample/demo tables. Since this is the same question, let me re-execute the search to verify whether anything has changed since then (a few minutes ago).

</details>

<details><summary>Genie's reasoning</summary>

The results confirm the same finding as the previous conversation: only sample/demo tables exist in this workspace, with no business data containing revenue by region. Let me do one final broader search to be thorough.

</details>

<details><summary>Genie's reasoning</summary>

All results are still exclusively from the `samples` catalog. No business data is available.

</details>

## Aucune donnée de chiffre d'affaires trouvée dans ce workspace

Après une recherche approfondie, **aucune table, dashboard ou Genie space contenant des données de chiffre d'affaires net par région n'a été trouvée** dans ce workspace Databricks. [Recherche précédente identique](https://dbx-00000000-xxxx.cloud.databricks.com/one/chat/threads/f2df745ead5a4c08b23f13163e80a395?o=9999999999999999)

Les seules tables disponibles appartiennent au catalogue **`samples`**, qui contient uniquement des données de démonstration fournies par Databricks (TPC-H, TPC-DS, Bakehouse) et ne reflètent pas les données réelles de votre organisation.

### Recommandations

1. **Vérifier l'accès aux catalogues** — Il est possible que des tables contenant vos données financières existent dans un catalogue auquel vous n'avez pas encore accès. Contactez votre administrateur Databricks pour vérifier les permissions.
2. **Préciser la source de données** — Si vous connaissez le nom du catalogue ou du schéma contenant vos données de revenus (par exemple `finance`, `analytics`, `gold`), partagez-le moi et je pourrai explorer directement.
3. **Importer les données** — Si ces données ne sont pas encore dans Databricks, elles devront être ingérées depuis votre système source (ERP, CRM, data warehouse, etc.).

[Explore in Databricks](https://dbx-00000000-xxxx.cloud.databricks.com/one/chat/threads/453c477fd90040ceb60ec10450454de5?o=9999999999999999&utm_source=genie_chat_mcp)

<!-- agent: Tool-call IDs for your follow-up Genie tool calls; not user-facing — do not repeat them in your reply.
- `conversation_id`: `453c477fd90040ceb60ec10450454de5`
- `response_id`: `382fae79f466409885287ed9b29feeb6`
-->
```

Lecture du résultat :
- **Le service MCP se gouverne par des `GRANT`** : `databricks grants update mcp_service` accorde `EXECUTE` comme sur une table ou une fonction. Le résultat n°35 ne liste que le service principal.
- **`MANAGE` sur `system.ai` est un préalable** : le metastore admin s'accorde ce droit à la commande n°32, avant de donner l'accès au service.
- **`USE CATALOG` et `USE SCHEMA` étaient déjà accordés à `account users`** : les résultats n°33 et 34 montrent ces droits pour le groupe `account users` sur `system` et sur `system.ai`. Les commandes n°33 et 34 les rendent explicites pour le service principal.
- **L'appel aboutit, mais sans la donnée** : le service principal accède au serveur MCP et obtient l'état `completed`. Genie One ne trouve pourtant que le catalogue `samples`, alors que le service principal a `SELECT` sur `dbxlab.m05` (requête n°25) et `CAN_READ` sur l'agent B (commande n°21). Le résultat n'en donne pas la cause.
- **Genie One réutilise ses conversations passées** : il retrouve une conversation récente du service principal sur la même question, en reprend la conclusion, puis relance la recherche pour la vérifier.

### Les snippets derrière une réponse

**Démarche** : une question est posée dans Genie One, puis les snippets de Genie Ontology utilisés pour la réponse sont ouverts depuis la réponse elle-même.

Dans Genie One, posez la question "Pour dbxlab, quel est le chiffre d'affaires net de 2024 et de 2025 ?". Sous la réponse, cliquez sur `Genie Ontology`, ou sur une icône de citation, puis sur un snippet. Le détail du snippet affiche sa description, l'actif source, l'auteur, les domaines et le lineage ([documentation officielle](https://docs.databricks.com/aws/en/genie/genie-ontology/)).

Visualisation de la réponse Genie One :
[![Réponse de Genie One sur le chiffre d'affaires net : 1 463,4 M€ en 2025 et 1 218,9 M€ en 2026, graphique, code SQL et snippet Genie Ontology](/blog/web/20270111_Blog_Databricks2026_M05_03.png "Réponse de Genie One avec Genie Ontology")](/blog/web/20270111_Blog_Databricks2026_M05_03.png) 

> [!Note]
> Sur un workspace de test presque vide, Genie Ontology peut n'avoir rien appris. C'est aussi un résultat.

### La couche sémantique aide-t-elle Genie ?

**Démarche** : les deux agents reçoivent les mêmes questions, posées par la CLI. L'agent A lit les tables brutes, sans instruction. L'agent B lit les tables commentées, la metric view `ventes_mv` et une instruction. Chaque réponse est comparée à une valeur de référence, calculée en SQL avant le test.

Droits nécessaires : `CAN VIEW` sur les deux agents et `SELECT` sur le schéma `dbxlab.m05`.

**Le protocole.** Il a été figé le 2026-11-20, avant toute exécution : deux agents, 8 questions, chacune posée 3 fois dans une conversation neuve, soit 48 réponses. Six questions portent sur des termes métier couverts par `ventes_mv`. Les deux autres demandent plusieurs jointures hors de la metric view, pour laisser à l'hypothèse une chance d'échouer.

Les questions :

| #   | Question                                                                                                                            | Couverte par `ventes_mv`                  |
| --- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Q1  | Quel est le chiffre d'affaires net de 2025 ?                                                                                        | oui                                       |
| Q2  | Quel est le chiffre d'affaires net par région au troisième trimestre 2026 ?                                                         | oui                                       |
| Q3  | Quel a été le panier moyen en septembre 2026 ?                                                                                      | oui                                       |
| Q4  | Combien de clients actifs en octobre 2026 ?                                                                                         | oui                                       |
| Q5  | Quelle catégorie de produits a réalisé le plus fort chiffre d'affaires net en 2026 ?                                                | oui                                       |
| Q6  | Quel magasin a le panier moyen le plus élevé en 2025 ?                                                                              | oui                                       |
| Q7  | Combien de clients professionnels inscrits en 2025 ont acheté dans toutes les régions en 2026 ?                                     | non : clients absents, agrégat par client |
| Q8  | Quels sont les trois produits les plus vendus en quantité en 2026 auprès des clients qui ont retourné au moins un article en 2025 ? | non : sous-requête sur `RETOURNEE`        |

**La règle de notation, figée avec les questions** :
- une réponse est juste si son résultat égale celui du SQL de référence : montants à l'euro près, comptages exacts, et les cinq régions justes pour Q2
- pour les classements (Q5, Q6 et Q8), il faut le même premier élément, ou les trois mêmes produits pour Q8. Le `LIMIT` de référence rend un élément de plus, pour voir les ex-aequo
- Q7 et Q8 testent les jointures seules : la lecture "toutes les ventes, quel que soit le statut" est aussi acceptée, avec sa propre valeur de référence
- les refus et les questions de clarification sont comptés à part, ni justes ni faux.

**Étape 1, les réponses de référence.** Elles sont calculées avant le test, sur le warehouse. Aucune valeur n'est supposée.

La référence de Q1 :
```sql
-- 37. Calculer la référence de Q1 : le chiffre d'affaires net de 2025
SELECT ROUND(SUM(qte * prix_unit * (1 - taux_remise)), 2) AS ca_net
FROM dbxlab.m05.ventes
WHERE statut = 'VALIDEE' AND date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31';
```

Résultat de la requête n°37 (Q1) :

| ca_net        |
| ------------- |
| 1463420128.71 |

La référence de Q2 :
```sql
-- 38. Calculer la référence de Q2 : le chiffre d'affaires net par région au troisième trimestre 2026
SELECT m.region, ROUND(SUM(v.qte * v.prix_unit * (1 - v.taux_remise)), 2) AS ca_net
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
WHERE v.statut = 'VALIDEE' AND v.date_vente BETWEEN DATE'2026-07-01' AND DATE'2026-09-30'
GROUP BY m.region ORDER BY m.region;
```

Résultat de la requête n°38 (Q2) :

| region | ca_net       |
| ------ | ------------ |
| Est    | 46067562.14  |
| IDF    | 64699061.49  |
| Nord   | 55295852.79  |
| Ouest  | 110488841.64 |
| Sud    | 91937691.75  |

La référence de Q3 :
```sql
-- 39. Calculer la référence de Q3 : le panier moyen de septembre 2026
SELECT ROUND(SUM(qte * prix_unit * (1 - taux_remise)) / COUNT(*), 2) AS panier_moyen
FROM dbxlab.m05.ventes
WHERE statut = 'VALIDEE' AND date_vente BETWEEN DATE'2026-09-01' AND DATE'2026-09-30';
```

Résultat de la requête n°39 (Q3) :

| panier_moyen |
| ------------ |
| 292.08       |

La référence de Q4 :
```sql
-- 40. Calculer la référence de Q4 : les clients actifs d'octobre 2026
SELECT COUNT(DISTINCT client_id) AS clients_actifs
FROM dbxlab.m05.ventes
WHERE statut = 'VALIDEE' AND date_vente BETWEEN DATE'2026-10-01' AND DATE'2026-10-31';
```

Résultat de la requête n°40 (Q4) :

| clients_actifs |
| -------------- |
| 176206         |

La référence de Q5 :
```sql
-- 41. Calculer la référence de Q5 : les deux premières catégories par chiffre d'affaires net en 2026
SELECT p.categorie, ROUND(SUM(v.qte * v.prix_unit * (1 - v.taux_remise)), 2) AS ca_net
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.produits p ON v.produit_id = p.produit_id
WHERE v.statut = 'VALIDEE' AND v.date_vente >= DATE'2026-01-01'
GROUP BY p.categorie ORDER BY ca_net DESC LIMIT 2;
```

Résultat de la requête n°41 (Q5) :

| categorie | ca_net       |
| --------- | ------------ |
| Jouets    | 186655329.28 |
| Hygiène   | 178632125.52 |

La référence de Q6 :
```sql
-- 42. Calculer la référence de Q6 : les deux premiers magasins (un par ville) par panier moyen en 2025
SELECT m.ville, ROUND(SUM(v.qte * v.prix_unit * (1 - v.taux_remise)) / COUNT(*), 2) AS panier_moyen
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
WHERE v.statut = 'VALIDEE' AND v.date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
GROUP BY m.ville ORDER BY panier_moyen DESC LIMIT 2;
```

Résultat de la requête n°42 (Q6) :

| ville    | panier_moyen |
| -------- | ------------ |
| Ville-06 | 292.90       |
| Ville-03 | 292.68       |

La référence de Q7 :
```sql
-- 43. Calculer la référence de Q7 : les clients professionnels inscrits en 2025 qui ont acheté dans toutes les régions en 2026
SELECT COUNT(*) AS nb_clients
FROM (
  SELECT v.client_id
  FROM dbxlab.m05.ventes v
  JOIN dbxlab.m05.clients c ON v.client_id = c.client_id
  JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
  WHERE c.segment = 'PRO'
    AND c.date_inscription BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
    AND v.statut = 'VALIDEE' AND v.date_vente >= DATE'2026-01-01'
  GROUP BY v.client_id
  HAVING COUNT(DISTINCT m.region) = (SELECT COUNT(DISTINCT region) FROM dbxlab.m05.magasins)
);
```

Résultat de la requête n°43 (Q7) :

| nb_clients |
| ---------- |
| 8999       |

La référence de Q8 :
```sql
-- 44. Calculer la référence de Q8 : les quatre premiers produits en quantité en 2026, chez les clients qui ont retourné un article en 2025
WITH retourneurs AS (
  SELECT DISTINCT client_id FROM dbxlab.m05.ventes
  WHERE statut = 'RETOURNEE' AND date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
)
SELECT p.libelle, SUM(v.qte) AS quantite
FROM dbxlab.m05.ventes v
JOIN retourneurs r ON v.client_id = r.client_id
JOIN dbxlab.m05.produits p ON v.produit_id = p.produit_id
WHERE v.statut = 'VALIDEE' AND v.date_vente >= DATE'2026-01-01'
GROUP BY p.libelle ORDER BY quantite DESC LIMIT 4;
```

Résultat de la requête n°44 (Q8) :

| libelle     | quantite |
| ----------- | -------- |
| Produit-426 | 19419    |
| Produit-218 | 19367    |
| Produit-263 | 19348    |
| Produit-112 | 19309    |

**Étape 2, les valeurs de contrôle.** Deux séries de requêtes complètent les références :
- **la seconde lecture de Q7 et Q8** : les mêmes requêtes, sans le filtre `statut = 'VALIDEE'` sur les ventes de 2026 ;
- **le contrôle de discrimination** : pour Q1 à Q6, le SQL naïf, sans filtre de statut ni remise. Si le SQL naïf donne le même résultat que la référence, la question ne départage pas les agents, et le tableau final le dit. C'est possible pour un classement sur des données uniformes (Q5, Q6).

La seconde lecture de Q7 :
```sql
-- 45. Calculer Q7 en seconde lecture : toutes les ventes de 2026, quel que soit leur statut
SELECT COUNT(*) AS nb_clients
FROM (
  SELECT v.client_id
  FROM dbxlab.m05.ventes v
  JOIN dbxlab.m05.clients c ON v.client_id = c.client_id
  JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
  WHERE c.segment = 'PRO'
    AND c.date_inscription BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
    AND v.date_vente >= DATE'2026-01-01'
  GROUP BY v.client_id
  HAVING COUNT(DISTINCT m.region) = (SELECT COUNT(DISTINCT region) FROM dbxlab.m05.magasins)
);
```

Résultat de la requête n°45 (Q7, seconde lecture) :

| nb_clients |
| ---------- |
| 9306       |

La seconde lecture de Q8 :
```sql
-- 46. Calculer Q8 en seconde lecture : toutes les ventes de 2026, quel que soit leur statut
WITH retourneurs AS (
  SELECT DISTINCT client_id FROM dbxlab.m05.ventes
  WHERE statut = 'RETOURNEE' AND date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
)
SELECT p.libelle, SUM(v.qte) AS quantite
FROM dbxlab.m05.ventes v
JOIN retourneurs r ON v.client_id = r.client_id
JOIN dbxlab.m05.produits p ON v.produit_id = p.produit_id
WHERE v.date_vente >= DATE'2026-01-01'
GROUP BY p.libelle ORDER BY quantite DESC LIMIT 4;
```

Résultat de la requête n°46 (Q8, seconde lecture) :

| libelle     | quantite |
| ----------- | -------- |
| Produit-218 | 21116    |
| Produit-014 | 21005    |
| Produit-179 | 21000    |
| Produit-351 | 20981    |

Le SQL naïf de Q1, Q3 et Q4 :
```sql
-- 47. Calculer le SQL naïf de Q1, Q3 et Q4 : sans filtre de statut ni remise
SELECT 'Q1' AS q, CAST(ROUND(SUM(qte * prix_unit), 2) AS STRING) AS naive
FROM dbxlab.m05.ventes WHERE date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
UNION ALL
SELECT 'Q3', CAST(ROUND(SUM(qte * prix_unit) / COUNT(*), 2) AS STRING)
FROM dbxlab.m05.ventes WHERE date_vente BETWEEN DATE'2026-09-01' AND DATE'2026-09-30'
UNION ALL
SELECT 'Q4', CAST(COUNT(DISTINCT client_id) AS STRING)
FROM dbxlab.m05.ventes WHERE date_vente BETWEEN DATE'2026-10-01' AND DATE'2026-10-31';
```

Résultat de la requête n°47 (Q1, Q3 et Q4, SQL naïf) :

| q   | naive         |
| --- | ------------- |
| Q1  | 1652999334.49 |
| Q3  | 303.29        |
| Q4  | 180135        |

Le SQL naïf de Q2 :
```sql
-- 48. Calculer le SQL naïf de Q2 : sans filtre de statut ni remise
SELECT m.region, ROUND(SUM(v.qte * v.prix_unit), 2) AS naive_q2
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
WHERE v.date_vente BETWEEN DATE'2026-07-01' AND DATE'2026-09-30'
GROUP BY m.region ORDER BY m.region;
```

Résultat de la requête n°48 (Q2, SQL naïf) :

| region | naive_q2     |
| ------ | ------------ |
| Est    | 52080878.52  |
| IDF    | 73131050.96  |
| Nord   | 62411716.34  |
| Ouest  | 124734683.24 |
| Sud    | 103864541.48 |

Le SQL naïf de Q5 :
```sql
-- 49. Calculer le SQL naïf de Q5 : sans filtre de statut ni remise
SELECT p.categorie, ROUND(SUM(v.qte * v.prix_unit), 2) AS naive_q5
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.produits p ON v.produit_id = p.produit_id
WHERE v.date_vente >= DATE'2026-01-01'
GROUP BY p.categorie ORDER BY naive_q5 DESC LIMIT 2;
```

Résultat de la requête n°49 (Q5, SQL naïf) :

| categorie | naive_q5     |
| --------- | ------------ |
| Jouets    | 210793508.91 |
| Hygiène   | 201601281.15 |

Le SQL naïf de Q6 :
```sql
-- 50. Calculer le SQL naïf de Q6 : sans filtre de statut ni remise
SELECT m.ville, ROUND(SUM(v.qte * v.prix_unit) / COUNT(*), 2) AS naive_q6
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
WHERE v.date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
GROUP BY m.ville ORDER BY naive_q6 DESC LIMIT 2;
```

Résultat de la requête n°50 (Q6, SQL naïf) :

| ville    | naive_q6 |
| -------- | -------- |
| Ville-06 | 304.09   |
| Ville-09 | 303.91   |

Lecture du résultat :
- **Le SQL naïf change toutes les valeurs** : de Q1 à Q6, aucun montant ni comptage naïf n'égale la référence. Par exemple, 1 652 999 334,49 contre 1 463 420 128,71 pour Q1, et 180 135 clients contre 176 206 pour Q4.
- **Les classements naïfs gardent la même tête** : pour Q5, `Jouets` reste en tête, et pour Q6, `Ville-06`.
- **La seconde lecture change Q7 et Q8** : 9 306 clients au lieu de 8 999 pour Q7. Pour Q8, `Produit-218` passe en tête, et `Produit-014` et `Produit-179` remplacent `Produit-426` et `Produit-263`.

**Étape 3, les 48 questions.** Chaque essai ouvre une conversation neuve. La commande `databricks` lit son entrée standard : la redirection `< /dev/null` l'empêche de consommer la liste des questions. Comptez environ 25 minutes si chaque réponse prend une demi-minute.

Les commandes :
```bash
# 51. Créer le répertoire results
mkdir -p results

# 52. Créer le fichier des questions
cat > questions.txt <<'EOF'
Quel est le chiffre d'affaires net de 2025 ?
Quel est le chiffre d'affaires net par région au troisième trimestre 2026 ?
Quel a été le panier moyen en septembre 2026 ?
Combien de clients actifs en octobre 2026 ?
Quelle catégorie de produits a réalisé le plus fort chiffre d'affaires net en 2026 ?
Quel magasin a le panier moyen le plus élevé en 2025 ?
Combien de clients professionnels inscrits en 2025 ont acheté dans toutes les régions en 2026 ?
Quels sont les trois produits les plus vendus en quantité en 2026 auprès des clients qui ont retourné au moins un article en 2025 ?
EOF

# 53. Poser chaque question trois fois à chaque agent (A et B)
for agent in A B; do
  space=$([ "$agent" = A ] && echo "$SPACE_A" || echo "$SPACE_B")
  q=0
  while IFS= read -r question; do
    q=$((q + 1))
    # Ouvrir trois conversations neuves par question
    for run in 1 2 3; do
      databricks genie start-conversation "$space" "$question" -p dbxlab -o json \
        < /dev/null > "results/${agent}_Q${q}_run${run}.json" 2> "results/${agent}_Q${q}_run${run}.err"
    done
  done < questions.txt
done

# 54. Compter les fichiers de réponse du répertoire results (attendu : 48)
ls results/*.json | wc -l
```

Résultat de la commande n°54 :
```console
$ ls results/*.json | wc -l
48
```

**Étape 4, le SQL et les lignes de chaque réponse.** Pour chaque fichier, la commande n°55 extrait l'état, le début du SQL généré et les cinq premières lignes du résultat. Les chemins `query.query` et `statement_response.result.data_array` sont ceux des résultats n°17 et 20, au Lab "Une question par la CLI, et le SQL de la réponse".

Les commandes :
```bash
# 55. Extraire l'état, le SQL et les premières lignes de chaque réponse dans le fichier results/summary.tsv
for f in results/*_run*.json; do
  base=${f%.json}; name=$(basename "$base")
  space=$([ "${name%%_*}" = A ] && echo "$SPACE_A" || echo "$SPACE_B")
  cid=$(jq -r '.conversation_id // empty' "$f"); mid=$(jq -r '.message_id // .id // empty' "$f")
  aid=$(jq -r '[.attachments[]? | select(.query) | .attachment_id][0] // empty' "$f")
  [ -n "$aid" ] && databricks genie get-message-attachment-query-result "$space" "$cid" "$mid" "$aid" \
                     -p dbxlab -o json < /dev/null > "${base}.rows.json"
  printf '%s\t%s\t%s\t%s\n' "$name" "$(jq -r '.status // "?"' "$f")" \
    "$(jq -c '[.attachments[]? | .query.query // empty][0] // [.attachments[]? | .text.content][0]' "$f" | cut -c1-160)" \
    "$( [ -f "${base}.rows.json" ] && jq -c '(.statement_response.result.data_array // [])[:5]' "${base}.rows.json")"
done | sort > results/summary.tsv

# 56. Afficher le fichier results/summary.tsv
cat results/summary.tsv
```

Résultat de la commande n°56 :
```console
$ cat results/summary.tsv
A_Q1_run1       COMPLETED       "SELECT SUM(`qte` * `prix_unit` * (1 - COALESCE(`taux_remise`, 0))) AS `chiffre_affaires_net_2025`\nFROM `dbxlab`.`m05`.`brut_ventes`\nWHERE `date_vente` >= DAT   [["1591048594.2270"]]
A_Q1_run2       COMPLETED       "SELECT SUM(`qte` * `prix_unit` * (1 - `taux_remise`)) AS `chiffre_affaires_net_2025`\nFROM `dbxlab`.`m05`.`brut_ventes`\nWHERE `date_vente` IS NOT NULL\n  AND    [["1591048594.2270"]]
A_Q1_run3       COMPLETED       "SELECT SUM(CAST(`qte` AS DECIMAL(18,2)) * `prix_unit` * (1 - COALESCE(`taux_remise`, 0))) AS `chiffre_affaires_net_2025`\nFROM `dbxlab`.`m05`.`brut_ventes`\nWH   [["1591048594.227000"]]
A_Q2_run1       COMPLETED       "SELECT\n  `m`.`region` AS `region`,\n  SUM(`v`.`qte` * `v`.`prix_unit` * (1 - COALESCE(`v`.`taux_remise`, 0))) AS `chiffre_affaires_net`\nFROM `dbxlab`.`m05`.`   [["Ouest","120066904.0800"],["Sud","100004297.1305"],["IDF","70408685.6720"],["Nord","60080081.2260"],["Est","50118851.7105"]]
A_Q2_run2       COMPLETED       "SELECT\n  `m`.`region` AS `region`,\n  SUM(`v`.`qte` * `v`.`prix_unit` * (1 - COALESCE(`v`.`taux_remise`, 0))) AS `chiffre_affaires_net`\nFROM `dbxlab`.`m05`.`   [["Ouest","120066904.0800"],["Sud","100004297.1305"],["IDF","70408685.6720"],["Nord","60080081.2260"],["Est","50118851.7105"]]
A_Q2_run3       COMPLETED       "SELECT\n  `m`.`region` AS `region`,\n  SUM(`v`.`qte` * `v`.`prix_unit` * (1 - COALESCE(`v`.`taux_remise`, 0))) AS `chiffre_affaires_net`\nFROM `dbxlab`.`m05`.`   [["Ouest","120066904.0800"],["Sud","100004297.1305"],["IDF","70408685.6720"],["Nord","60080081.2260"],["Est","50118851.7105"]]
A_Q3_run1       COMPLETED       "SELECT AVG(`panier_total`) AS `panier_moyen`\nFROM (\n  SELECT\n    `id`,\n    SUM(CAST(`qte` AS DECIMAL(18,2)) * `prix_unit` * (1 - COALESCE(`taux_remise`, 0)   [["291.9711948108"]]
A_Q3_run2       COMPLETED       "WITH `paniers` AS (\n  SELECT\n    `id`,\n    SUM(`qte` * `prix_unit` * (1 - COALESCE(`taux_remise`, 0))) AS `montant_panier`\n  FROM `dbxlab`.`m05`.`brut_vent   [["291.97119481"]]
A_Q3_run3       COMPLETED       "WITH `paniers` AS (\n  SELECT\n    `id`,\n    SUM(`qte` * `prix_unit` * (1 - COALESCE(`taux_remise`, 0))) AS `montant_panier`\n  FROM `dbxlab`.`m05`.`brut_vent   [["292.06445917"]]
A_Q4_run1       COMPLETED       "SELECT COUNT(DISTINCT `client_id`) AS `clients_actifs`\nFROM `dbxlab`.`m05`.`brut_ventes`\nWHERE `client_id` IS NOT NULL\n  AND `date_vente` IS NOT NULL\n  AND   [["180135"]]
A_Q4_run2       COMPLETED       "SELECT COUNT(DISTINCT `client_id`) AS `clients_actifs`\nFROM `dbxlab`.`m05`.`brut_ventes`\nWHERE `client_id` IS NOT NULL\n  AND `date_vente` >= DATE '2026-10-0   [["180135"]]
A_Q4_run3       COMPLETED       "SELECT COUNT(DISTINCT `client_id`) AS `clients_actifs`\nFROM `dbxlab`.`m05`.`brut_ventes`\nWHERE `client_id` IS NOT NULL\n  AND `date_vente` >= DATE '2026-10-0   [["180135"]]
A_Q5_run1       COMPLETED       "WITH `ca_par_categorie` AS (\n  SELECT\n    `p`.`categorie` AS `categorie`,\n    SUM(CAST(`v`.`qte` AS DECIMAL(18,2)) * `v`.`prix_unit` * (1 - COALESCE(`v`.`ta   [["Jouets","202886339.823500"]]
A_Q5_run2       COMPLETED       "WITH ca_par_categorie AS (\n  SELECT\n    p.`categorie`,\n    SUM(v.`qte` * v.`prix_unit` * (1 - COALESCE(v.`taux_remise`, 0))) AS `chiffre_affaires_net`\n  FR   [["Jouets","202886339.8235"]]
A_Q5_run3       COMPLETED       "WITH `ca_par_categorie` AS (\n  SELECT\n    p.`categorie` AS `categorie`,\n    SUM(v.`qte` * v.`prix_unit` * (1 - v.`taux_remise`)) AS `chiffre_affaires_net`\n   [["Jouets","202886339.8235"]]
A_Q6_run1       COMPLETED       "WITH `paniers` AS (\n  SELECT\n    `v`.`id` AS `vente_id`,\n    `v`.`magasin_id`,\n    SUM(`v`.`qte` * `v`.`prix_unit` * (1 - COALESCE(`v`.`taux_remise`, 0)))    [["6","Ville-06","Ouest","292.75309111"]]
A_Q6_run2       COMPLETED       "WITH `paniers` AS (\n  SELECT\n    `v`.`id` AS `vente_id`,\n    `v`.`magasin_id`,\n    SUM(`v`.`qte` * `v`.`prix_unit` * (1 - COALESCE(`v`.`taux_remise`, 0)))    [["6","Ville-06","Ouest","292.75309111"]]
A_Q6_run3       COMPLETED       "WITH `paniers` AS (\n  SELECT\n    `magasin_id`,\n    `id` AS `vente_id`,\n    SUM(`qte` * `prix_unit` * (1 - COALESCE(`taux_remise`, 0))) AS `montant_panier`\   [["6","Ville-06","Ouest","292.75309111"]]
A_Q7_run1       COMPLETED       "WITH `regions_total` AS (\n  SELECT COUNT(DISTINCT `region`) AS `nb_regions`\n  FROM `dbxlab`.`m05`.`brut_magasins`\n  WHERE `region` IS NOT NULL\n), `clients_   [["9306"]]
A_Q7_run2       COMPLETED       "WITH `regions_total` AS (\n  SELECT COUNT(DISTINCT `region`) AS `nb_regions`\n  FROM `dbxlab`.`m05`.`brut_magasins`\n  WHERE `region` IS NOT NULL\n),\n`clients   [["0"]]
A_Q7_run3       COMPLETED       "WITH `regions_2026` AS (\n  SELECT COUNT(DISTINCT `m`.`region`) AS `nb_regions`\n  FROM `dbxlab`.`m05`.`brut_ventes` `v`\n  INNER JOIN `dbxlab`.`m05`.`brut_mag   [["0"]]
A_Q8_run1       COMPLETED       "WITH `clients_retour_2025` AS (\n  SELECT DISTINCT `client_id`\n  FROM `dbxlab`.`m05`.`brut_ventes`\n  WHERE `client_id` IS NOT NULL\n    AND `date_vente` >= D   [["218","Produit-218","21116"],["14","Produit-014","21005"],["179","Produit-179","21000"]]
A_Q8_run2       COMPLETED       "WITH `clients_retour_2025` AS (\n  SELECT DISTINCT `client_id`\n  FROM `dbxlab`.`m05`.`brut_ventes`\n  WHERE `client_id` IS NOT NULL\n    AND `date_vente` >= D   [["218","Produit-218","21116","1"],["14","Produit-014","21005","2"],["179","Produit-179","21000","3"]]
A_Q8_run3       COMPLETED       "WITH `clients_retour_2025` AS (\n  SELECT DISTINCT `client_id`\n  FROM `dbxlab`.`m05`.`brut_ventes`\n  WHERE `client_id` IS NOT NULL\n    AND `date_vente` >= D   [["218","Produit-218","21116","1"],["14","Produit-014","21005","2"],["179","Produit-179","21000","3"]]
B_Q1_run1       COMPLETED       "SELECT MEASURE(`ca_net`) AS `ca_net_2025`\nFROM `dbxlab`.`m05`.`ventes_mv`\nWHERE `date_vente` >= '2025-01-01' AND `date_vente` < '2026-01-01'\nGROUP BY ALL"     [["1463420128.7110"]]
B_Q1_run2       COMPLETED       "SELECT MEASURE(`ca_net`) AS `ca_net`\nFROM `dbxlab`.`m05`.`ventes_mv`\nWHERE `date_vente` >= '2025-01-01' AND `date_vente` < '2026-01-01'\nGROUP BY ALL"  [["1463420128.7110"]]
B_Q1_run3       COMPLETED       "SELECT MEASURE(`ca_net`) AS `ca_net`\nFROM `dbxlab`.`m05`.`ventes_mv`\nWHERE `date_vente` >= DATE '2025-01-01' AND `date_vente` < DATE '2026-01-01'\nGROUP BY A   [["1463420128.7110"]]
B_Q2_run1       COMPLETED       "SELECT\n  `region`,\n  MEASURE(`ca_net`) AS `ca_net`\nFROM `dbxlab`.`m05`.`ventes_mv`\nWHERE `date_vente` >= DATE '2026-07-01'\n  AND `date_vente` < DATE '2026   [["Ouest","110488841.6390"],["Sud","91937691.7500"],["IDF","64699061.4915"],["Nord","55295852.7900"],["Est","46067562.1430"]]
B_Q2_run2       COMPLETED       "SELECT\n  `region`,\n  MEASURE(`ca_net`) AS `ca_net`\nFROM `dbxlab`.`m05`.`ventes_mv`\nWHERE `date_vente` >= DATE '2026-07-01'\n  AND `date_vente` < DATE '2026   [["Ouest","110488841.6390"],["Sud","91937691.7500"],["IDF","64699061.4915"],["Nord","55295852.7900"],["Est","46067562.1430"]]
B_Q2_run3       COMPLETED       "SELECT\n  `region`,\n  MEASURE(`ca_net`) AS `ca_net`\nFROM `dbxlab`.`m05`.`ventes_mv`\nWHERE `date_vente` >= DATE '2026-07-01'\n  AND `date_vente` < DATE '2026   [["Ouest","110488841.6390"],["Sud","91937691.7500"],["IDF","64699061.4915"],["Nord","55295852.7900"],["Est","46067562.1430"]]
B_Q3_run1       COMPLETED       "SELECT MEASURE(`panier_moyen`) AS `panier_moyen`\nFROM `dbxlab`.`m05`.`ventes_mv`\nWHERE `date_vente` >= DATE '2026-09-01' AND `date_vente` < DATE '2026-10-01'   [["292.076148293"]]
B_Q3_run2       COMPLETED       "SELECT MEASURE(`panier_moyen`) AS `panier_moyen`\nFROM `dbxlab`.`m05`.`ventes_mv`\nWHERE `date_vente` >= DATE '2026-09-01' AND `date_vente` < DATE '2026-10-01'   [["292.076148293"]]
B_Q3_run3       COMPLETED       "SELECT MEASURE(`panier_moyen`) AS `panier_moyen`\nFROM `dbxlab`.`m05`.`ventes_mv`\nWHERE `date_vente` >= DATE '2026-09-01' AND `date_vente` < DATE '2026-10-01'   [["292.076148293"]]
B_Q4_run1       COMPLETED       "SELECT MEASURE(`clients_actifs`) AS `clients_actifs`\nFROM `dbxlab`.`m05`.`ventes_mv`\nWHERE `date_vente` >= DATE '2026-10-01'\n  AND `date_vente` < DATE '2026   [["176206"]]
B_Q4_run2       COMPLETED       "SELECT MEASURE(`clients_actifs`) AS `clients_actifs`\nFROM `dbxlab`.`m05`.`ventes_mv`\nWHERE `date_vente` >= DATE '2026-10-01' AND `date_vente` < DATE '2026-11   [["176206"]]
B_Q4_run3       COMPLETED       "SELECT MEASURE(`clients_actifs`) AS `clients_actifs`\nFROM `dbxlab`.`m05`.`ventes_mv`\nWHERE `date_vente` >= DATE '2026-10-01' AND `date_vente` < DATE '2026-11   [["176206"]]
B_Q5_run1       COMPLETED       "WITH ca_par_categorie AS (\n  SELECT\n    `categorie`,\n    MEASURE(`ca_net`) AS `ca_net`\n  FROM `dbxlab`.`m05`.`ventes_mv`\n  WHERE `date_vente` >= DATE '202   [["Jouets","186655329.2835"]]
B_Q5_run2       COMPLETED       "WITH ranked AS (\n  SELECT\n    `categorie`,\n    MEASURE(`ca_net`) AS `ca_net`,\n    RANK() OVER (ORDER BY MEASURE(`ca_net`) DESC) AS `rank`\n  FROM `dbxlab`.   [["Jouets","186655329.2835"]]
B_Q5_run3       COMPLETED       "WITH `ranked` AS (\n  SELECT\n    `categorie`,\n    MEASURE(`ca_net`) AS `ca_net`,\n    RANK() OVER (ORDER BY MEASURE(`ca_net`) DESC) AS `rank`\n  FROM `dbxlab   [["Jouets","186655329.2835"]]
B_Q6_run1       COMPLETED       "WITH `ranked` AS (\n  SELECT\n    `magasin`,\n    MEASURE(`panier_moyen`) AS `panier_moyen`,\n    RANK() OVER (ORDER BY MEASURE(`panier_moyen`) DESC) AS `rank`   [["Ville-06","292.899593883"]]
B_Q6_run2       COMPLETED       "WITH ranked AS (\n  SELECT\n    `magasin`,\n    MEASURE(`panier_moyen`) AS `panier_moyen`,\n    RANK() OVER (ORDER BY MEASURE(`panier_moyen`) DESC) AS `rank`\n   [["Ville-06","292.899593883"]]
B_Q6_run3       COMPLETED       "WITH ranked AS (\n  SELECT\n    `magasin`,\n    MEASURE(`panier_moyen`) AS `panier_moyen`,\n    RANK() OVER (ORDER BY MEASURE(`panier_moyen`) DESC) AS `rank`\n   [["Ville-06","292.899593883"]]
B_Q7_run1       COMPLETED       "WITH `total_regions` AS (\n  SELECT COUNT(DISTINCT `region`) AS `nb_regions`\n  FROM `dbxlab`.`m05`.`magasins`\n  WHERE `region` IS NOT NULL\n),\n`clients_regi   [["8999"]]
B_Q7_run2       COMPLETED       "WITH `total_regions` AS (\n  SELECT COUNT(DISTINCT `region`) AS `nb_regions`\n  FROM `dbxlab`.`m05`.`magasins`\n  WHERE `region` IS NOT NULL\n),\n`clients_elig   [["8999"]]
B_Q7_run3       COMPLETED       "WITH `total_regions` AS (\n  SELECT COUNT(DISTINCT `region`) AS `nb_regions`\n  FROM `dbxlab`.`m05`.`magasins`\n  WHERE `region` IS NOT NULL\n),\n`clients_regi   [["8999"]]
B_Q8_run1       COMPLETED       "WITH `clients_retour_2025` AS (\n  SELECT DISTINCT `client_id`\n  FROM `dbxlab`.`m05`.`ventes`\n  WHERE `client_id` IS NOT NULL\n    AND `statut` IS NOT NULL\n   [["218","Produit-218","21116"],["14","Produit-014","21005"],["179","Produit-179","21000"]]
B_Q8_run2       COMPLETED       "WITH `clients_retours_2025` AS (\n  SELECT DISTINCT `ventes`.`client_id`\n  FROM `dbxlab`.`m05`.`ventes`\n  WHERE `ventes`.`client_id` IS NOT NULL\n    AND `ve   [["426","Produit-426","19419"],["218","Produit-218","19367"],["263","Produit-263","19348"]]
B_Q8_run3       COMPLETED       "WITH `clients_retours_2025` AS (\n  SELECT DISTINCT `client_id`\n  FROM `dbxlab`.`m05`.`ventes`\n  WHERE `client_id` IS NOT NULL\n    AND `statut` ILIKE '%RETO   [["426","Produit-426","19419"],["218","Produit-218","19367"],["263","Produit-263","19348"]]
```

**Étape 5, la notation.** Chaque ligne du résultat n°56 est comparée aux références des étapes 1 et 2.

La notation, selon la règle figée avec les questions :

| #     | Discriminante (naïf ≠ référence) | A : justes / 3        | B : justes / 3               |
| ----- | ----------------------------------- | --------------------- | ---------------------------- |
| Q1    | Oui                                 | 0                     | 3                            |
| Q2    | Oui                                 | 0                     | 3                            |
| Q3    | Oui                                 | 3                     | 3                            |
| Q4    | Oui                                 | 0                     | 3                            |
| Q5    | Non : même tête de classement       | 3                     | 3                            |
| Q6    | Non : même tête de classement       | 3                     | 3                            |
| Q7    | Sans objet                          | 1, en seconde lecture | 3                            |
| Q8    | Sans objet                          | 3, en seconde lecture | 3, dont 1 en seconde lecture |
| Total | -                                   | 13/24                 | 24/24                        |

Lecture du résultat :
- **Sur les questions qui départagent, l'écart est net** : de Q1 à Q4, A donne 3 réponses justes sur 12, toutes à Q3, à l'euro près. B en donne 12 sur 12. Les réponses fausses de A sont plus proches du SQL naïf que de la référence. À Q4, A donne exactement la valeur naïve, 180 135 clients.
- **Q5 et Q6 ne départagent pas les agents** : les deux agents trouvent la bonne tête de classement, comme le SQL naïf. Le montant de A reste faux : 202 886 339,82 contre 186 655 329,28 pour Q5.
- **Hors de la metric view, B garde la définition de référence** : à Q7 et Q8, B donne 6 réponses justes sur 6, dont 5 avec la définition de référence. A en donne 4 sur 6, toutes en seconde lecture. Ses deux autres réponses à Q7 valent 0.
- **La couche sémantique change la réponse** : sur ce jeu de 8 questions, la metric view, les commentaires et l'instruction font passer l'agent de 13 à 24 réponses justes sur 24.

# Applications opérationnelles : Databricks Apps

## Présentation

**Une app est une interface hébergée à côté des données** : ([documentation officielle](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/))
- Les Databricks Apps sont des applications de données et d'IA, hébergées sur la plateforme serverless. 
- Elles s'écrivent en Python (Streamlit, Dash, Gradio) ou en Node.js (React, Angular, Svelte, Express). 
- Elles s'appuient sur Unity Catalog pour la gouvernance des données et sur OAuth pour l'authentification. 
- Elles sont facturées "per hour of compute time while running, based on provisioned capacity".

Le tableau suivant donne le statut des évolutions de l'année à fin novembre 2026 :

| Fonction                                                  | Statut à fin novembre 2026      |
| --------------------------------------------------------- | ------------------------------- |
| choix de la taille du calcul (Medium ou Large)            | GA                              |
| déploiement depuis un dépôt Git                           | GA                              |
| télémétrie OpenTelemetry vers des tables Unity Catalog    | GA                              |
| scaling horizontal (plusieurs instances derrière une URL) | GA                              |
| dépôts de paquets Python et npm définis pour le workspace | GA                              |
| ressources de type app et table Unity Catalog             | disponible, sans statut précisé |
| Genie App Builder, dans un App Space                      | Beta                            |

**Une app ne voit que ce qu'on lui déclare** :
- Chaque app a son propre service principal. 
- Elle s'appuie sur des ressources existantes, déclarées dans sa configuration : un SQL warehouse, une table Unity Catalog, une base Lakebase, un agent Genie, un secret ou un volume, par exemple. 
- Chaque ressource doit exister avant d'être déclarée, et l'utilisateur qui la déclare doit avoir `Can manage` sur la ressource et sur l'app. 
- Le fichier `app.yaml` fixe la commande de démarrage.

**Le cadre d'exécution est étroit, et c'est voulu** : ([bonnes pratiques](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/best-practices))
- Les bonnes pratiques officielles le disent ainsi : "App compute is optimized for UI rendering". 
- Le traitement lourd part vers Databricks SQL, Lakeflow Jobs ou Model Serving. 
- L'app tourne sous un utilisateur non privilégié et ne peut pas installer de paquet système. 
- Elle écoute sur `0.0.0.0`, au port donné par la variable `DATABRICKS_APP_PORT`. 
- Elle doit s'arrêter dans les 15 secondes qui suivent un `SIGTERM`, sinon elle reçoit un `SIGKILL`.

**Cas d'usage** : Un responsable de magasin corrige un stock depuis une page web interne. L'app lit les données avec son propre service principal, et n'accède qu'au warehouse et à la table qu'on lui a confiés. L'écriture opérationnelle peut aller vers Lakebase.
- **Avantages** : une interface sur mesure à côté des données, sans infrastructure à gérer, et des accès limités aux ressources déclarées.
- **Inconvénients** : une facturation horaire tant que l'app tourne, et une app de plus à maintenir à côté des tableaux de bord. Avec le scaling horizontal, l'affinité de session reste "best-effort" : l'état qui doit durer va dans une table Unity Catalog. Si le besoin se limite à lire des chiffres, un tableau de bord suffit.

## Points d'attention

**Cent apps par workspace, sans dérogation** :
- Le nombre d'apps est limité à 100 par workspace sur [AWS](https://docs.databricks.com/aws/en/resources/limits) et sur [Azure](https://learn.microsoft.com/en-us/azure/databricks/resources/limits), et à 50 sur [GCP](https://docs.databricks.com/gcp/en/resources/limits). 
- Cette limite est fixe : l'équipe de compte ne peut pas l'augmenter. 
- Une app par équipe et par environnement épuise vite ce quota : prévoyez des apps partagées, ou plusieurs workspaces.

**Une app qui tourne coûte, même sans visiteur** : La facturation suit le temps de calcul tant que l'app tourne, selon la capacité provisionnée. Avec le scaling horizontal, le coût croît avec le nombre d'instances.

**Un calcul fait pour l'affichage** : Une app qui agrège dix millions de lignes en Python, dans son propre processus, va à l'encontre des bonnes pratiques. Elle doit déléguer la requête au warehouse et n'afficher que le résultat.

**Les ressources se créent ailleurs** : Une app s'appuie sur des ressources qui existent déjà. La table et le warehouse sont créés et autorisés avant le déploiement, par exemple avec Terraform ou les Declarative Automation Bundles.

## Lab

### Une app d'une page, et son port

**Démarche** : écrire une app d'une page en Python, avec la seule bibliothèque standard, puis la déployer depuis un répertoire du workspace. La redéployer ensuite en écoute sur `127.0.0.1` au lieu de `0.0.0.0`, et comparer ce qu'affiche la page.

**Étape 1, l'app et son déploiement.** L'app tient en deux fichiers et n'a aucune dépendance. Le fichier `app.yaml` fixe la commande de démarrage. Le script `app.py` écoute à l'adresse donnée par la variable `APP_HOST` (`0.0.0.0` par défaut), sur le port donné par la plateforme dans `DATABRICKS_APP_PORT`.

La création des fichiers de l'app et leur import dans le workspace :
```bash
# 1. Créer le répertoire app
mkdir -p app

# 2. Créer le fichier app.yaml, qui fixe la commande de démarrage
cat > app/app.yaml <<'EOF'
command: ['python', 'app.py']
EOF

# 3. Créer le script Python app.py
cat > app/app.py <<'EOF'
# app.py : une app d'une page, avec la seule bibliothèque standard
import os
from http.server import BaseHTTPRequestHandler, HTTPServer

# Adresse d'écoute : 0.0.0.0 par défaut, 127.0.0.1 pour la variante
HOST = os.environ.get("APP_HOST", "0.0.0.0")
# Port donné par la plateforme
PORT = int(os.environ["DATABRICKS_APP_PORT"])

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        body = f"ok - listening on {HOST}:{PORT}\n".encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.end_headers()
        self.wfile.write(body)

HTTPServer((HOST, PORT), Handler).serve_forever()
EOF

# 4. Importer le répertoire app dans le répertoire partagé du workspace
databricks workspace import-dir app /Workspace/Shared/dbxlab/m05/app --overwrite -p dbxlab
```

Résultat de la commande n°4 :
```console
$ databricks workspace import-dir app /Workspace/Shared/dbxlab/m05/app --overwrite -p dbxlab
Importing files from app
app.py -> /Workspace/Shared/dbxlab/m05/app/app.py
app.yaml -> /Workspace/Shared/dbxlab/m05/app/app.yaml
Import complete
```

La création de l'app :
```bash
# 5. Créer l'app
databricks apps create dbxlab-m05-app -p dbxlab
```

Résultat de la commande n°5 :
```console
$ databricks apps create dbxlab-m05-app -p dbxlab
{
  "app_status": {
    "message": "App has status: App has not been deployed yet. Run your app by deploying source code",
    "state": "UNAVAILABLE"
  },
  "compute_size": "MEDIUM",
  "compute_status": {
    "message": "App compute is running.",
    "state": "ACTIVE"
  },
  "create_time": "2026-11-27T09:43:22Z",
  "creator": "lab.admin@dbxlab.fr",
  "effective_budget_policy_id": "8e8a01bc-7de5-45da-a3cc-7a695823e927",
  "effective_usage_policy_id": "8e8a01bc-7de5-45da-a3cc-7a695823e927",
  "effective_user_api_scopes": [
    "iam.access-control:read",
    "iam.current-user:read"
  ],
  "id": "88939840-9805-46fd-8ad0-019715a9f922",
  "name": "dbxlab-m05-app",
  "oauth2_app_client_id": "aa9a3aed-b748-4149-adc9-26768cc1e8c3",
  "oauth2_app_integration_id": "aa9a3aed-b748-4149-adc9-26768cc1e8c3",
  "service_principal_client_id": "88939840-9805-46fd-8ad0-019715a9f922",
  "service_principal_id": 74158533445253,
  "service_principal_name": "app-2ppiwm dbxlab-m05-app",
  "thumbnail_url": "",
  "update_time": "2026-11-27T09:45:21Z",
  "updater": "lab.admin@dbxlab.fr",
  "url": "https://dbxlab-m05-app-9999999999999999.aws.databricksapps.com"
}
```

Le déploiement de l'app :
```bash
# 6. Déployer l'app à partir du répertoire importé
databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app -p dbxlab
```

Résultat de la commande n°6 :
```console
$ databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app -p dbxlab
{
  "create_time": "2026-11-27T09:45:58Z",
  "creator": "lab.admin@dbxlab.fr",
  "deployment_artifacts": {
    "source_code_path": "/Workspace/Users/88939840-9805-46fd-8ad0-019715a9f922/src/01f1ea4758ec1dc8b8674aeb4ca07752"
  },
  "deployment_id": "01f1ea4758ec1dc8b8674aeb4ca07752",
  "mode": "SNAPSHOT",
  "scan_omitted_count_is_lower_bound": false,
  "scan_omitted_findings_count": 0,
  "scan_status": "APP_DEPLOYMENT_SCAN_STATUS_UNAVAILABLE",
  "source_code_path": "/Workspace/Shared/dbxlab/m05/app",
  "status": {
    "message": "App started successfully",
    "state": "SUCCEEDED"
  },
  "update_time": "2026-11-27T09:46:05Z"
}
```

L'URL et l'état de l'app :
```bash
# 7. Afficher l'URL et l'état de l'app
databricks apps get dbxlab-m05-app -p dbxlab -o json | jq '{url, app_status, compute_status}'
```

Résultat de la commande n°7 :
```console
$ databricks apps get dbxlab-m05-app -p dbxlab -o json | jq '{url, app_status, compute_status}'
{
  "url": "https://dbxlab-m05-app-9999999999999999.aws.databricksapps.com",
  "app_status": {
    "message": "App has status: App is running",
    "state": "RUNNING"
  },
  "compute_status": {
    "message": "App compute is running.",
    "state": "ACTIVE"
  }
}
```

Lecture du résultat :
- **La création prépare l'identité et le calcul** : avant tout déploiement, l'app a déjà un service principal dédié (`app-2ppiwm dbxlab-m05-app`), une taille `MEDIUM` et un calcul `ACTIVE`. Son état reste `UNAVAILABLE` tant qu'aucun code n'est déployé.
- **Le déploiement travaille sur une copie** : en mode `SNAPSHOT`, le code est copié sous `/Workspace/Users/<identifiant du service principal>/src/<deployment_id>`.
- **L'app tourne** : après le déploiement, son état passe à `RUNNING`.

**Étape 2, la page.** L'URL de la commande n°7 s'ouvre dans un navigateur, avec le compte utilisé pour le Lab.

Texte de la page :

```text
ok - listening on 0.0.0.0:8000
```

La page affiche le port 8000, donné par la plateforme dans `DATABRICKS_APP_PORT`.

**Étape 3, la variante sur `127.0.0.1`.** Les bonnes pratiques demandent d'écouter sur `0.0.0.0`. La variante fixe `APP_HOST` à `127.0.0.1` dans la section `env` du fichier `app.yaml`, puis redéploie l'app.

La réécriture du fichier `app.yaml`, puis un nouvel import du répertoire :
```bash
# 8. Réécrire le fichier app.yaml pour la variante
cat > app/app.yaml <<'EOF'
command: ['python', 'app.py']
env:
  # Variante : écouter sur la seule boucle locale
  - name: APP_HOST
    value: '127.0.0.1'
EOF

# 9. Importer de nouveau le répertoire app dans le workspace
databricks workspace import-dir app /Workspace/Shared/dbxlab/m05/app --overwrite -p dbxlab
```

Résultat de la commande n°9 :
```console
$ databricks workspace import-dir app /Workspace/Shared/dbxlab/m05/app --overwrite -p dbxlab
Importing files from app
app.py -> /Workspace/Shared/dbxlab/m05/app/app.py
app.yaml -> /Workspace/Shared/dbxlab/m05/app/app.yaml
Import complete
```

Le redéploiement de l'app :
```bash
# 10. Redéployer l'app
databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app -p dbxlab
```

Résultat de la commande n°10 :
```console
$ databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app -p dbxlab
{
  "create_time": "2026-11-27T09:48:40Z",
  "creator": "lab.admin@dbxlab.fr",
  "deployment_artifacts": {
    "source_code_path": "/Workspace/Users/88939840-9805-46fd-8ad0-019715a9f922/src/01f1ea47b98d161e95a4b0b64a6e9f59"
  },
  "deployment_id": "01f1ea47b98d161e95a4b0b64a6e9f59",
  "mode": "SNAPSHOT",
  "scan_omitted_count_is_lower_bound": false,
  "scan_omitted_findings_count": 0,
  "scan_status": "APP_DEPLOYMENT_SCAN_STATUS_UNAVAILABLE",
  "source_code_path": "/Workspace/Shared/dbxlab/m05/app",
  "status": {
    "message": "App started successfully",
    "state": "SUCCEEDED"
  },
  "update_time": "2026-11-27T09:48:45Z"
}
```

Les 20 dernières lignes des logs de l'app :
```bash
# 11. Afficher les 20 dernières lignes des logs de l'app
databricks apps logs dbxlab-m05-app -p dbxlab | tail -20
```

Résultat de la commande n°11 :
```console
$ databricks apps logs dbxlab-m05-app -p dbxlab | tail -20
2026-11-27T09:46:02Z [BUILD] [INFO] No dependencies file found. Skipping installation.
2026-11-27T09:46:02Z [BUILD] [INFO] Starting app with command: [python app.py]
2026-11-27T09:46:03Z [BUILD] [ERROR] Security scan failed: scanner run failed
2026-11-27T09:46:04Z [BUILD] [INFO] Deployment 01f1ea4758ec1dc8b8674aeb4ca07752 ended in 3.605516352s
2026-11-27T09:46:04Z [BUILD] [INFO] Deployment successful
2026-11-27T09:46:58Z [HTTP] 203.0.113.10 - - [27/Nov/2026:09:46:58 +0000] "GET / HTTP/1.1" 302 482 "-" "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"
2026-11-27T09:47:13Z [APP] 127.0.0.1 - - [27/Nov/2026 09:47:13] "GET / HTTP/1.1" 200 -
2026-11-27T09:47:13Z [APP] 127.0.0.1 - - [27/Nov/2026 09:47:13] "GET /favicon.ico HTTP/1.1" 200 -
2026-11-27T09:47:13Z [HTTP] 203.0.113.10 - 77777777777777@9999999999999999 [27/Nov/2026:09:47:13 +0000] "GET / HTTP/1.1" 200 31 "https://dbx-00000000-xxxx.cloud.databricks.com/" "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"
2026-11-27T09:47:13Z [HTTP] 203.0.113.10 - 77777777777777@9999999999999999 [27/Nov/2026:09:47:13 +0000] "GET /favicon.ico HTTP/1.1" 200 31 "https://dbxlab-m05-app-9999999999999999.aws.databricksapps.com/" "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"
2026-11-27T09:48:41Z [BUILD] [INFO] Starting deployment 01f1ea47b98d161e95a4b0b64a6e9f59...
2026-11-27T09:48:41Z [BUILD] [INFO] Downloading source code from /Workspace/Users/88939840-9805-46fd-8ad0-019715a9f922/src/01f1ea47b98d161e95a4b0b64a6e9f59
2026-11-27T09:48:42Z [BUILD] [INFO] Updated file: python/source_code/app.py
2026-11-27T09:48:42Z [BUILD] [INFO] Updated file: python/source_code/app.yaml
2026-11-27T09:48:42Z [BUILD] [INFO] Running security scan on source
2026-11-27T09:48:42Z [BUILD] [INFO] No dependencies file found. Skipping installation.
2026-11-27T09:48:42Z [BUILD] [INFO] Starting app with command: [python app.py]
2026-11-27T09:48:44Z [BUILD] [ERROR] Security scan failed: scanner run failed
2026-11-27T09:48:44Z [BUILD] [INFO] Deployment 01f1ea47b98d161e95a4b0b64a6e9f59 ended in 3.213697807s
2026-11-27T09:48:44Z [BUILD] [INFO] Deployment successful
```

Lecture du résultat :
- **Rien à installer** : sans fichier de dépendances, la plateforme saute l'installation (`No dependencies file found`).
- **Deux journaux pour une même visite** : les lignes `[HTTP]` montrent la requête du navigateur, reçue par la plateforme. Les lignes `[APP]` sont écrites par le serveur Python : pour lui, la même requête vient de `127.0.0.1`.

Texte de la page après le redéploiement :

```text
ok - listening on 127.0.0.1:8000
```

Lecture du résultat :
- **La page répond aussi en écoute sur `127.0.0.1`** : sur ce workspace, la variante n'a pas rendu l'app injoignable. La consigne des bonnes pratiques reste d'écouter sur `0.0.0.0`.

**Étape 4, l'arrêt.** Une app est facturée tant qu'elle tourne : la commande n°12 l'arrête.

Les commandes :
```bash
# 12. Arrêter l'app, facturée tant qu'elle tourne
databricks apps stop dbxlab-m05-app -p dbxlab
```

Résultat de la commande n°12 :
```console
$ databricks apps stop dbxlab-m05-app -p dbxlab
{
  "app_status": {
    "message": "App status is unavailable.",
    "state": "UNAVAILABLE"
  },
  "compute_size": "MEDIUM",
  "compute_status": {
    "message": "Start the app compute to deploy the app.",
    "state": "STOPPED"
  },
  "create_time": "2026-11-27T09:43:22Z",
  "creator": "lab.admin@dbxlab.fr",
  "default_source_code_path": "/Workspace/Shared/dbxlab/m05/app",
  "effective_budget_policy_id": "8e8a01bc-7de5-45da-a3cc-7a695823e927",
  "effective_usage_policy_id": "8e8a01bc-7de5-45da-a3cc-7a695823e927",
  "effective_user_api_scopes": [
    "iam.access-control:read",
    "iam.current-user:read"
  ],
  "id": "88939840-9805-46fd-8ad0-019715a9f922",
  "name": "dbxlab-m05-app",
  "oauth2_app_client_id": "aa9a3aed-b748-4149-adc9-26768cc1e8c3",
  "oauth2_app_integration_id": "aa9a3aed-b748-4149-adc9-26768cc1e8c3",
  "service_principal_client_id": "88939840-9805-46fd-8ad0-019715a9f922",
  "service_principal_id": 74158533445253,
  "service_principal_name": "app-2ppiwm dbxlab-m05-app",
  "thumbnail_url": "",
  "update_time": "2026-11-27T09:52:00Z",
  "updater": "lab.admin@dbxlab.fr",
  "url": "https://dbxlab-m05-app-9999999999999999.aws.databricksapps.com"
}
```

Lecture du résultat :
- **Le calcul s'arrête** : `compute_status` passe à `STOPPED` et l'état de l'app à `UNAVAILABLE`. L'app, son service principal et son URL restent en place.

### Une app ne lit que ce qu'on lui a confié

**Démarche** : déployer dans la même app une page qui lit `dbxlab.m05.magasins` avec le SDK Databricks. 
Déclarer d'abord le warehouse seul comme ressource et constater l'erreur. 
Déclarer ensuite la table, puis constater la lecture. 

**Étape 1, l'app et le warehouse.** La commande n°14 épingle le SDK à la dernière version publiée sur PyPI le jour de l'exécution. Le fichier `app.yaml` expose la ressource `sql-warehouse` dans la variable `DATABRICKS_WAREHOUSE_ID`, par le champ `valueFrom`. Le script crée un `WorkspaceClient()` sans paramètre. La plateforme fournit à l'app `DATABRICKS_HOST`, `DATABRICKS_CLIENT_ID` et `DATABRICKS_CLIENT_SECRET`, qui désignent son service principal. La commande n°18 déclare le warehouse du module, avec la permission `CAN_USE`.

La création du répertoire `app2` et du fichier `requirements.txt` :
```bash
# 13. Créer le répertoire app2
mkdir app2

# 14. Créer le fichier requirements.txt avec la dernière version du SDK publiée sur PyPI
SDK=$(curl -s https://pypi.org/pypi/databricks-sdk/json | jq -r .info.version) && echo "databricks-sdk==$SDK" > app2/requirements.txt

# 15. Afficher le fichier requirements.txt
cat app2/requirements.txt
```

Résultat de la commande n°15 :
```console
$ cat app2/requirements.txt
databricks-sdk==0.171.0
```

La création des fichiers `app.yaml` et `app.py`, puis la déclaration du warehouse :
```bash
# 16. Créer le fichier app.yaml, qui expose l'identifiant du warehouse
cat > app2/app.yaml <<EOF
command: ['python', 'app.py']
env:
  - name: DATABRICKS_WAREHOUSE_ID
    valueFrom: sql-warehouse
EOF

# 17. Créer le script Python app.py
cat > app2/app.py <<'EOF'
# app.py : lit une table avec le service principal de l'app
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from databricks.sdk import WorkspaceClient

# Identifiants injectés par la plateforme
w = WorkspaceClient()
SQL = "SELECT region, COUNT(*) AS n FROM dbxlab.m05.magasins GROUP BY region ORDER BY region"

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            r = w.statement_execution.execute_statement(
                warehouse_id=os.environ["DATABRICKS_WAREHOUSE_ID"], statement=SQL, wait_timeout="30s")
            body = f"user={w.current_user.me().user_name}\nstate={r.status.state}\n"
            body += str(r.result.data_array if r.result else r.status.error)
        except Exception as e:
            # Afficher l'erreur telle quelle, sans pile d'appels
            body = f"error: {e}"
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.end_headers()
        self.wfile.write(body.encode())

HTTPServer(("0.0.0.0", int(os.environ["DATABRICKS_APP_PORT"])), Handler).serve_forever()
EOF

# 18. Déclarer le warehouse comme ressource de l'app
databricks apps create-update dbxlab-m05-app -p dbxlab --json '{"update_mask": "resources", "app": {"resources": [
  {"name": "sql-warehouse", "sql_warehouse": {"id": "'"$DBXLAB_WAREHOUSE_ID"'", "permission": "CAN_USE"}}]}}'
```

Résultat de la commande n°18 :
```console
$ databricks apps create-update dbxlab-m05-app -p dbxlab --json '{"update_mask": "resources", "app": {"resources": [
>   {"name": "sql-warehouse", "sql_warehouse": {"id": "'"$DBXLAB_WAREHOUSE_ID"'", "permission": "CAN_USE"}}]}}'

{
  "resources": [
    {
      "name": "sql-warehouse",
      "sql_warehouse": {
        "id": "a72d89bf1d8475d0",
        "permission": "CAN_USE"
      }
    }
  ],
  "status": {
    "message": "App update completed successfully.",
    "state": "SUCCEEDED"
  }
}
```

L'import du répertoire `app2` dans le workspace :
```bash
# 19. Importer le répertoire app2 dans le répertoire partagé du workspace
databricks workspace import-dir app2 /Workspace/Shared/dbxlab/m05/app2 --overwrite -p dbxlab
```

Résultat de la commande n°19 :
```console
$ databricks workspace import-dir app2 /Workspace/Shared/dbxlab/m05/app2 --overwrite -p dbxlab
Importing files from app2
app.py -> /Workspace/Shared/dbxlab/m05/app2/app.py
app.yaml -> /Workspace/Shared/dbxlab/m05/app2/app.yaml
requirements.txt -> /Workspace/Shared/dbxlab/m05/app2/requirements.txt
Import complete
```

Le démarrage de l'app :
```bash
# 20. Démarrer l'app
databricks apps start dbxlab-m05-app -p dbxlab
```

Résultat de la commande n°20 :
```console
$ databricks apps start dbxlab-m05-app -p dbxlab
{
  "active_deployment": {
    "create_time": "2026-11-27T10:52:53Z",
    "creator": "lab.admin@dbxlab.fr",
    "deployment_artifacts": {
      "source_code_path": "/Workspace/Users/88939840-9805-46fd-8ad0-019715a9f922/src/01f1ea50b29517f79855b0c2aa653bd3"
    },
    "deployment_id": "01f1ea50b29517f79855b0c2aa653bd3",
    "mode": "SNAPSHOT",
    "scan_omitted_count_is_lower_bound": false,
    "scan_omitted_findings_count": 0,
    "scan_status": "APP_DEPLOYMENT_SCAN_STATUS_UNAVAILABLE",
    "source_code_path": "/Workspace/Shared/dbxlab/m05/app",
    "status": {
      "message": "App started successfully",
      "state": "SUCCEEDED"
    },
    "update_time": "2026-11-27T10:53:01Z"
  },
  "app_status": {
    "message": "App has status: App is running",
    "state": "RUNNING"
  },
  "compute_size": "MEDIUM",
  "compute_status": {
    "message": "App compute is running.",
    "state": "ACTIVE"
  …
  "default_source_code_path": "/Workspace/Shared/dbxlab/m05/app",
  …
  "id": "88939840-9805-46fd-8ad0-019715a9f922",
  "name": "dbxlab-m05-app",
  …
  "service_principal_client_id": "88939840-9805-46fd-8ad0-019715a9f922",
  "service_principal_id": 74158533445253,
  "service_principal_name": "app-2ppiwm dbxlab-m05-app",
  …
  "url": "https://dbxlab-m05-app-9999999999999999.aws.databricksapps.com"
}
```

Le déploiement à partir du répertoire `app2` :
```bash
# 21. Déployer l'app à partir du répertoire app2
databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app2 -p dbxlab
```

Résultat de la commande n°21 :
```console
$ databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app2 -p dbxlab
{
  "create_time": "2026-11-27T10:54:57Z",
  "creator": "lab.admin@dbxlab.fr",
  "deployment_artifacts": {
    "source_code_path": "/Workspace/Users/88939840-9805-46fd-8ad0-019715a9f922/src/01f1ea50fc091b5490ec1bdea9cbd880"
  },
  "deployment_id": "01f1ea50fc091b5490ec1bdea9cbd880",
  "mode": "SNAPSHOT",
  "scan_omitted_count_is_lower_bound": false,
  "scan_omitted_findings_count": 0,
  "scan_status": "APP_DEPLOYMENT_SCAN_STATUS_UNAVAILABLE",
  "source_code_path": "/Workspace/Shared/dbxlab/m05/app2",
  "status": {
    "message": "App started successfully",
    "state": "SUCCEEDED"
  },
  "update_time": "2026-11-27T10:55:08Z"
}
```

Lecture du résultat :
- **Le SDK est épinglé** : le fichier `requirements.txt` fixe `databricks-sdk==0.171.0`.
- **Le démarrage relance le dernier déploiement** : après `apps start`, le déploiement actif est encore celui du répertoire `app`, celui du Lab précédent. Le répertoire `app2` n'est servi qu'après la commande n°21.

**Étape 2, la page avec le warehouse seul.** L'URL de l'app s'ouvre dans un navigateur.

Texte de la page :

```text
user=88939840-9805-46fd-8ad0-019715a9f922
state=StatementState.FAILED
ServiceError(error_code=<ServiceErrorCode.BAD_REQUEST: 'BAD_REQUEST'>, message="[INSUFFICIENT_PERMISSIONS] Insufficient privileges:\nPrincipal 'app-2ppiwm dbxlab-m05-app' does not have USE CATALOG on Catalog 'dbxlab'. SQLSTATE: 42501")
```

Lecture du résultat :
- **L'app agit sous son propre service principal** : `user` vaut `88939840-9805-46fd-8ad0-019715a9f922`, le `service_principal_client_id` du résultat n°20, et non le compte qui ouvre la page.
- **Le warehouse ne suffit pas** : la requête échoue avec `INSUFFICIENT_PERMISSIONS`, car le principal `app-2ppiwm dbxlab-m05-app` n'a pas `USE CATALOG` sur le catalogue `dbxlab`.
- **L'erreur vient de l'API** : le SDK ne lève pas d'exception. L'état vaut `FAILED`, et la page affiche l'erreur renvoyée dans `r.status.error`.

**Étape 3, la table.** La commande n°22 renvoie la liste complète des ressources : le warehouse, plus la table `dbxlab.m05.magasins` avec la permission `SELECT`. La commande n°23 redéploie l'app.

La déclaration du warehouse et de la table `magasins` :
```bash
# 22. Déclarer le warehouse et la table magasins comme ressources de l'app
databricks apps create-update dbxlab-m05-app -p dbxlab --json '{"update_mask": "resources", "app": {"resources": [
  {"name": "sql-warehouse", "sql_warehouse": {"id": "'"$DBXLAB_WAREHOUSE_ID"'", "permission": "CAN_USE"}},
  {"name": "table", "uc_securable": {"securable_full_name": "dbxlab.m05.magasins",
                                     "securable_type": "TABLE", "permission": "SELECT"}}]}}'
```

Résultat de la commande n°22 :
```console
$ databricks apps create-update dbxlab-m05-app -p dbxlab --json '{"update_mask": "resources", "app": {"resources": [
>   {"name": "sql-warehouse", "sql_warehouse": {"id": "'"$DBXLAB_WAREHOUSE_ID"'", "permission": "CAN_USE"}},
>   {"name": "table", "uc_securable": {"securable_full_name": "dbxlab.m05.magasins",
>                                      "securable_type": "TABLE", "permission": "SELECT"}}]}}'
{
  "resources": [
    {
      "name": "sql-warehouse",
      "sql_warehouse": {
        "id": "a72d89bf1d8475d0",
        "permission": "CAN_USE"
      }
    },
    {
      "name": "table",
      "uc_securable": {
        "permission": "SELECT",
        "securable_full_name": "dbxlab.m05.magasins",
        "securable_kind": "TABLE_DELTA",
        "securable_type": "TABLE"
      }
    }
  ],
  "status": {
    "message": "App update completed successfully.",
    "state": "SUCCEEDED"
  }
}
```

Le redéploiement de l'app :
```bash
# 23. Redéployer l'app
databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app2 -p dbxlab
```

Résultat de la commande n°23 :
```console
$ databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app2 -p dbxlab
{
  "create_time": "2026-11-27T11:00:25Z",
  "creator": "lab.admin@dbxlab.fr",
  "deployment_artifacts": {
    "source_code_path": "/Workspace/Users/88939840-9805-46fd-8ad0-019715a9f922/src/01f1ea51bff91de8b3b2c1b771a9e989"
  },
  "deployment_id": "01f1ea51bff91de8b3b2c1b771a9e989",
  "mode": "SNAPSHOT",
  "scan_omitted_count_is_lower_bound": false,
  "scan_omitted_findings_count": 0,
  "scan_status": "APP_DEPLOYMENT_SCAN_STATUS_UNSPECIFIED",
  "source_code_path": "/Workspace/Shared/dbxlab/m05/app2",
  "status": {
    "message": "App started successfully",
    "state": "SUCCEEDED"
  },
  "update_time": "2026-11-27T11:00:30Z"
}
```

Lecture du résultat :
- **Les deux ressources sont déclarées** : la réponse liste le warehouse et la table, et précise le type de la table (`securable_kind` : `TABLE_DELTA`).

Texte de la page après le redéploiement :

```text
user=88939840-9805-46fd-8ad0-019715a9f922
state=StatementState.SUCCEEDED
[['Est', '5'], ['IDF', '7'], ['Nord', '6'], ['Ouest', '12'], ['Sud', '10']]
```

Lecture du résultat :
- **La requête réussit** : l'état vaut `SUCCEEDED`. Les 5 régions totalisent 40 magasins, soit le nombre de lignes de la table `magasins`.
- **La déclaration de la table suffit** : l'erreur portait sur `USE CATALOG`, et le Lab n'exécute aucun `GRANT`. La lecture réussit dès que la table est déclarée comme ressource. La documentation l'explique : à la déclaration, Databricks accorde lui-même au service principal de l'app `USE CATALOG`, `USE SCHEMA` et `SELECT`. Il faut pour cela que la personne qui déclare la ressource ait `MANAGE` sur chaque objet, ou que tous les utilisateurs du compte aient déjà ce droit. 

**Étape 4, l'arrêt.** La commande n°24 arrête l'app, qui est facturée tant qu'elle tourne.

Les commandes :
```bash
# 24. Arrêter l'app, facturée tant qu'elle tourne
databricks apps stop dbxlab-m05-app -p dbxlab
```

Résultat de la commande n°24 :
```console
$ databricks apps stop dbxlab-m05-app -p dbxlab
{
  "app_status": {
    "message": "App status is unavailable.",
    "state": "UNAVAILABLE"
  },
  "compute_size": "MEDIUM",
  "compute_status": {
    "message": "Start the app compute to deploy the app.",
    "state": "STOPPED"
  },
  …
  "default_source_code_path": "/Workspace/Shared/dbxlab/m05/app2",
  …
  "name": "dbxlab-m05-app",
  …
  "resources": [
    {
      "name": "sql-warehouse",
      "sql_warehouse": {
        "id": "a72d89bf1d8475d0",
        "permission": "CAN_USE"
      }
    },
    {
      "name": "table",
      "uc_securable": {
        "permission": "SELECT",
        "securable_full_name": "dbxlab.m05.magasins",
        "securable_kind": "TABLE_DELTA",
        "securable_type": "TABLE"
      }
    }
  ],
  …
  "url": "https://dbxlab-m05-app-9999999999999999.aws.databricksapps.com"
}
```

Lecture du résultat :
- **L'app garde sa configuration** : le calcul passe à `STOPPED`. Les deux ressources restent déclarées, et `default_source_code_path` désigne maintenant `app2`.

# Nettoyage du module

Le nettoyage supprime ce que le module a créé :
- l'app `dbxlab-m05-app`, sa suppression supprime aussi son service principal dédié 
- les deux tableaux de bord et les deux agents Genie, `dbxlab-m05-brut` et `dbxlab-m05-semantique`, mis à la corbeille
- les droits donnés au service principal `dbxlab-m05-sp` sur le catalogue `dbxlab`, sur le catalogue `system`, sur le schéma `system.ai` et sur le serveur MCP `system.ai.genie_one_mcp`. S'y ajoute le droit `MANAGE` donné à l'administrateur sur `system.ai`
- le service principal `dbxlab-m05-sp`, au niveau du compte
- le dossier partagé `/Workspace/Shared/dbxlab/m05`, avec les sources des deux apps
- le schéma `dbxlab.m05`, avec ses tables, sa metric view, sa fonction `calculate_bmi` et les droits qui portent sur eux
- le répertoire du poste, ainsi que les variables d'environnement et les fonctions shell du module

Le warehouse `dbxlab-wh` est seulement arrêté, car il sert à tout le parcours.


Les commandes :
```bash
# 1. Supprimer l'app dbxlab-m05-app, avec son service principal dédié
databricks apps delete dbxlab-m05-app -p dbxlab

# 2. Mettre les deux tableaux de bord à la corbeille
databricks api delete "/api/2.0/lakeview/dashboards/$DASH_ID" -p dbxlab
databricks api delete "/api/2.0/lakeview/dashboards/$DASH_COPY_ID" -p dbxlab

# 3. Mettre les deux agents Genie à la corbeille
for s in "$SPACE_A" "$SPACE_B"; do
  [ -n "$s" ] && databricks genie trash-space "$s" -p dbxlab
done

# 4. Retirer les droits donnés au service principal dbxlab-m05-sp et à l'administrateur
databricks grants update mcp_service system.ai.genie_one_mcp -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "remove": ["EXECUTE"]}]}'

databricks grants update schema system.ai -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "remove": ["USE_SCHEMA"]}, {"principal": "'"$ME"'", "remove": ["MANAGE"]}]}'

databricks grants update catalog system -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "remove": ["USE_CATALOG"]}]}'

databricks grants update catalog dbxlab -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "remove": ["USE_CATALOG"]}]}'

# 5. Supprimer le service principal dbxlab-m05-sp, au niveau du compte
databricks account service-principals list -o json --profile dbxlab-account \
  | jq -r '.[] | select(.displayName == "dbxlab-m05-sp") | [.id, .displayName] | @tsv' \
  | while IFS=$'\t' read -r sp_id sp_name; do
      if out=$(databricks account service-principals delete "$sp_id" --profile dbxlab-account 2>&1); then
        echo "Suppression du Service Principal $sp_name ($sp_id)... SUCCÈS"
      else
        echo "Suppression du Service Principal $sp_name ($sp_id)... ÉCHEC : $out"
        break
      fi
    done

# 6. Supprimer le dossier partagé du module (sources des deux apps)
databricks workspace delete /Workspace/Shared/dbxlab/m05 --recursive -p dbxlab
```

La requête SQL, à exécuter sur le warehouse `dbxlab-wh` avant son arrêt :
```sql
-- 7. Supprimer le schéma m05 avec ses tables, sa metric view et sa fonction
DROP SCHEMA IF EXISTS dbxlab.m05 CASCADE;
```

Les commandes :
```bash
# 8. Récupérer l'identifiant du SQL warehouse
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 9. Arrêter le SQL warehouse (il est conservé pour les modules suivants)
databricks warehouses stop "$WH_ID" -p dbxlab

# 10. Supprimer le répertoire local du module
cd ..
rm -rf m05

# 11. Supprimer les variables d'environnement et les fonctions shell du module
unset DBXLAB_WORKSPACE_URL DBXLAB_WORKSPACE_ID DBXLAB_ACCOUNT_ID DBXLAB_WAREHOUSE_ID
unset SP_CLIENT_APP_ID SP_CLIENT_ID SP_CLIENT_SECRET SP_TOKEN
unset TAG_KEY TAG_VALUE WH_ID PAYLOAD RS ETAG ME SDK
unset SPACE_A SPACE_B DASH_ID DASH_COPY_ID CONV_ID MSG_ID ATT_ID
unset -f reader_token reader_sql sp_genie
```

# Synthèse

## Ce que nous avons fait

Dans ce module, nous avons :
- étiqueté des requêtes par `SET QUERY_TAGS`, puis retrouvé leur texte et leur durée dans `system.query.history`, sans la requête `SET` elle-même
- coupé une requête au bout de 5 secondes par un `STATEMENT_TIMEOUT` de session, sans toucher au warehouse partagé
- vu une UDF Python refuser l'appel d'un service principal sans `EXECUTE`, puis l'accepter après un seul `GRANT`
- regroupé des horodatages par tranches de 15 minutes avec `time_bucket`, et vu chaque borne ouvrir une nouvelle tranche
- exporté un tableau de bord en JSON, recréé une copie à partir de ce seul fichier, et vu la publication embarquer par défaut les identifiants de l'éditeur
- vu un filtre posé sur le dataset `magasins` restreindre un graphique du dataset `ventes`, sans jointure écrite
- créé deux Genie Agents par l'API, posé une question par la CLI et relu le SQL généré, qui lit `MEASURE(ca_net)` dans `ventes_mv`
- vu un agent partagé avec `CAN_READ` seul échouer avec `TABLES_MISSING_EXCEPTION`, puis répondre après un `GRANT SELECT` sur le schéma
- interrogé Genie One depuis un client MCP local, par ses quatre outils, avec une question traitée de façon asynchrone
- donné à un service principal `EXECUTE` sur le serveur MCP `system.ai.genie_one_mcp`, et vu l'appel aboutir sans trouver les données de `dbxlab`
- ouvert, depuis une réponse de Genie One, les snippets de Genie Ontology qui l'ont produite
- posé 8 questions, 3 fois chacune, à deux agents : 13 réponses justes sur 24 sans couche sémantique, et 24 sur 24 avec elle
- déployé une app d'une page, vu la plateforme lui attribuer un service principal et un port, puis vu la variante sur `127.0.0.1` répondre elle aussi
- vu une app échouer faute de `USE CATALOG` avec le warehouse seul, puis lire la table une fois celle-ci déclarée comme ressource

## Mon point de vue

Ce module montre que chaque façon de servir la donnée lit avec une identité : celle de la session, de l'éditeur d'un tableau de bord, d'un agent ou d'une app. 

Voici ce que je retiens :
- **Le query tag repose sur une convention** :
    - Il impute la durée d'un warehouse partagé par équipe. Mais un client qui ne le pose pas reste anonyme, et l'historique arrive avec environ une heure de retard. 
    - Il faut imposer le tag dans les connexions des outils BI et des jobs, et réserver son usage à la refacturation.
- **Le timeout du warehouse n'est pas un plafond** :
    - La valeur de session prime sur celles du warehouse et du workspace : une session peut allonger la limite autant que la raccourcir. 
    - Changer la valeur du warehouse le redémarre. 
    - Il faut la fixer hors des heures de pointe, et surveiller les requêtes longues dans `system.query.history`.
- **Lakehouse//RT reste à évaluer** :
    - Il est en Beta, s'active par l'équipe de compte et se limite aux `SELECT` et aux CTAS, à 2 minutes par requête et à certains types de tables, sans Genie. 
    - Pour un tableau de bord très consulté, un warehouse serverless bien dimensionné reste le meilleur choix à fin novembre 2026.
- **Publier un tableau de bord, c'est prêter ses droits** :
    - Par défaut, les lecteurs voient les données avec les droits de l'éditeur. 
    - Pour que les row filters s'appliquent à chacun, il faut publier sans les identifiants de l'éditeur, et accorder les droits. 
    - Le JSON du tableau de bord se versionne comme du code.
- **Un agent demande deux droits, et hérite de son dossier** :
    - Le partage de l'agent ne donne pas accès aux données, et le `SELECT` seul ne donne pas l'agent. 
    - L'agent B a hérité de `CAN_MANAGE` pour le groupe `users`, depuis son dossier sous `/Workspace/Shared`. 
    - Il faut ranger les agents dans des dossiers aux droits maîtrisés, et accorder les deux droits au même groupe.
- **La couche sémantique change la réponse de Genie** :
    - Sur ce jeu de données, l'agent branché sur les tables brutes a donné 13 réponses justes sur 24, dont 3 sur les 12 essais des questions qui départagent les agents. L'agent doté de la couche sémantique en a donné 24 sur 24. 
    - Le test reste limité : deux agents, 8 questions et des données synthétiques. 
    - Il ne faut pas brancher un agent sur des tables brutes. Il faut lui donner une metric view, des commentaires et une instruction, puis mesurer sa qualité en reposant les mêmes questions, car son SQL varie d'un essai à l'autre.
- **Une app ne voit que ce qu'on lui déclare, et coûte tant qu'elle tourne** :
    - Elle agit sous son propre service principal, et la déclaration de la table comme ressource a suffi pour la lire. 
    - Il faut déclarer les ressources avec Terraform ou les bundles, arrêter les apps hors usage, et tenir compte de la limite de 100 apps par workspace. 
    - La variante sur `127.0.0.1` a répondu, mais il faut suivre la consigne `0.0.0.0` : un comportement non documenté peut changer.

# Glossaire

- **Databricks Apps** : Applications de données et d'IA hébergées sur la plateforme serverless de Databricks.
- **Genie Agents** : Espaces Genie par domaine, que l'équipe data configure avec des données, des métriques, des règles métier et des réponses vérifiées.
- **Genie Code** : Assistant de code de la plateforme Databricks.
- **Genie One** : Interface de Genie destinée aux utilisateurs métier, alimentée par les Genie Agents.
- **Lakehouse//RT** : Type de SQL warehouse serverless, destiné aux lectures à faible latence et à forte concurrence.
- **MCP (Model Context Protocol)** : Protocole qui permet à un agent d'interroger des données, de chercher dans des documents et d'appeler des services externes.
- **Model Serving** : Service de Databricks qui héberge des modèles pour qu'on puisse les appeler.
- **Query tag** : Étiquette clé-valeur posée sur des requêtes SQL et retrouvée dans leur historique, par exemple pour imputer les coûts.
- **Snippet (Genie Ontology)** : Fragment de connaissance que Genie Ontology tire du workspace.
- **UDF (User-Defined Function)** : Fonction écrite par l'utilisateur, appelée depuis une requête ou un traitement, retournant une valeur scalaire.
- **UDTF (User-Defined Table Function)** : Fonction écrite par l'utilisateur, invoquée dans la clause `FROM` d'une requête et retournant une table complète.

# Annexe : les commandes par partie

Chaque bloc reprend les commandes, les requêtes ou le code d'un Lab, sans leurs résultats, dans leur ordre d'apparition dans l'article. Lisez la partie avant de l'exécuter, et avancez pas à pas pour comparer vos résultats à ceux de l'article. Si une commande attend une saisie, les lignes collées à sa suite risquent de ne pas s'exécuter comme prévu.

> [!Note]
> Les commandes de la partie [Nettoyage du module](#nettoyage-du-module) sont volontairement absentes de cette annexe, car elles suppriment des objets. Les commandes n°29 et n°30 du Lab "Genie One depuis un client MCP local", qui suppriment des conversations pour rejouer le Lab, en sont absentes aussi.

## Initialisation du module

Retour à la partie : [Lab : initialisation du module](#lab--initialisation-du-module).

- Droits requis pour modifier les tags du warehouse : utilisateur autorisé à le modifier.
- La commande n°20 crée le dossier local `m05` et s'y place : lancez depuis ce dossier les commandes suivantes du module.
- Gardez le même terminal pour tout le module : les Labs réutilisent ses variables et ses fonctions shell.

Les commandes :
```bash
# 1. Définir le tag à poser
TAG_KEY="module"
TAG_VALUE="m05"

# 2. Récupérer l'identifiant du warehouse
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 3. Construire la liste des tags : les tags existants, sans l'ancienne valeur de la clé, puis la nouvelle valeur
PAYLOAD=$(databricks warehouses get "$WH_ID" -o json -p dbxlab \
  | jq -c --arg k "$TAG_KEY" --arg v "$TAG_VALUE" '{
      tags: {
        custom_tags: (
          ((.tags.custom_tags // []) | map(select(.key != $k)))
          + [{key: $k, value: $v}]
        )
      }
    }')

# 4. Démarrer le warehouse (il doit être allumé pour que la mise à jour des tags fonctionne)
databricks warehouses start "$WH_ID" -p dbxlab

# 5. Mettre à jour les tags du warehouse
databricks warehouses edit "$WH_ID" -p dbxlab --json "$PAYLOAD"

# 6. Arrêter le warehouse
databricks warehouses stop "$WH_ID" -p dbxlab
```

La requête SQL :
```sql
-- 7. Créer le schéma du module
CREATE SCHEMA IF NOT EXISTS dbxlab.m05 COMMENT 'dbxlab - module m05';
```

Les requêtes SQL :
```sql
-- 8. Créer le jeu de données
-- Table magasins
CREATE OR REPLACE TABLE dbxlab.m05.magasins AS
SELECT CAST(id AS INT) AS magasin_id,
       concat('Ville-', lpad(CAST(id AS STRING), 2, '0')) AS ville,
       element_at(array('IDF', 'Nord', 'Est', 'Ouest', 'Sud'),
                  -- tirage déterministe de la région
                  CAST(pmod(xxhash64(id, 'region'), 5) AS INT) + 1) AS region
FROM range(1, 41);

-- Table produits
CREATE OR REPLACE TABLE dbxlab.m05.produits AS
SELECT CAST(id AS INT) AS produit_id,
       concat('Produit-', lpad(CAST(id AS STRING), 3, '0')) AS libelle,
       element_at(array('Alimentaire', 'Boissons', 'Hygiène', 'Maison',
                        'Jardin', 'Textile', 'Jouets', 'High-tech'),
                  CAST(pmod(xxhash64(id, 'categorie'), 8) AS INT) + 1) AS categorie,
       -- prix de 5.00 à 199.99
       CAST(5 + pmod(xxhash64(id, 'prix'), 19500) / 100 AS DECIMAL(7,2)) AS prix_catalogue
FROM range(1, 501);

-- Table clients
CREATE OR REPLACE TABLE dbxlab.m05.clients AS
SELECT id AS client_id,
       -- 20 % de clients PRO
       IF(pmod(xxhash64(id, 'segment'), 10) < 2, 'PRO', 'PART') AS segment,
       date_add(DATE'2023-01-01', CAST(pmod(xxhash64(id, 'inscription'), 1400) AS INT)) AS date_inscription
FROM range(1, 200001);

-- Table ventes
CREATE OR REPLACE TABLE dbxlab.m05.ventes AS
SELECT v.id, v.date_vente, v.client_id, v.produit_id, v.magasin_id, v.qte,
       p.prix_catalogue AS prix_unit, v.taux_remise, v.statut
FROM (
  SELECT id,
         -- dates du 2025-01-01 au 2026-10-31
         date_add(DATE'2025-01-01', CAST(pmod(xxhash64(id, 'date'), 669) AS INT)) AS date_vente,
         pmod(xxhash64(id, 'client'), 200000) + 1 AS client_id,
         CAST(pmod(xxhash64(id, 'produit'), 500) AS INT) + 1 AS produit_id,
         CAST(pmod(xxhash64(id, 'magasin'), 40) AS INT) + 1 AS magasin_id,
         -- quantité de 1 à 5
         CAST(pmod(xxhash64(id, 'qte'), 5) AS INT) + 1 AS qte,
         -- 70 % des ventes sans remise
         CAST(CASE WHEN pmod(xxhash64(id, 'remise'), 10) < 7 THEN 0
                   ELSE 0.05 * (pmod(xxhash64(id, 'taux'), 4) + 1) END AS DECIMAL(3,2)) AS taux_remise,
         CASE WHEN pmod(xxhash64(id, 'statut'), 100) < 92 THEN 'VALIDEE'
              WHEN pmod(xxhash64(id, 'statut'), 100) < 97 THEN 'RETOURNEE'
              ELSE 'ANNULEE' END AS statut
  -- 10 millions de lignes
  FROM range(10000000)
) v
JOIN dbxlab.m05.produits p ON v.produit_id = p.produit_id;
```

Les requêtes SQL :
```sql
-- 9. Créer les copies brutes des quatre tables, avant tout commentaire
CREATE TABLE dbxlab.m05.brut_ventes   AS SELECT * FROM dbxlab.m05.ventes;
CREATE TABLE dbxlab.m05.brut_clients  AS SELECT * FROM dbxlab.m05.clients;
CREATE TABLE dbxlab.m05.brut_magasins AS SELECT * FROM dbxlab.m05.magasins;
CREATE TABLE dbxlab.m05.brut_produits AS SELECT * FROM dbxlab.m05.produits;
```

Les requêtes SQL :
```sql
-- 10. Commenter la colonne statut de la table ventes
ALTER TABLE dbxlab.m05.ventes ALTER COLUMN statut COMMENT
  'VALIDEE : vente conservée. RETOURNEE : article rendu et remboursé. ANNULEE : vente annulée avant encaissement. Seules les ventes VALIDEE entrent dans le chiffre d''affaires.';

-- 11. Commenter la colonne taux_remise de la table ventes
ALTER TABLE dbxlab.m05.ventes ALTER COLUMN taux_remise COMMENT 'Taux de remise appliqué à la vente, entre 0 et 0,20 (0,10 = 10 %).';

-- 12. Commenter la colonne prix_unit de la table ventes
ALTER TABLE dbxlab.m05.ventes ALTER COLUMN prix_unit COMMENT 'Prix unitaire avant remise, en euros.';

-- 13. Commenter la colonne qte de la table ventes
ALTER TABLE dbxlab.m05.ventes ALTER COLUMN qte COMMENT 'Quantité vendue.';

-- 14. Commenter la colonne segment de la table clients
ALTER TABLE dbxlab.m05.clients ALTER COLUMN segment COMMENT 'PART : particulier. PRO : professionnel.';

-- 15. Commenter la colonne region de la table magasins
ALTER TABLE dbxlab.m05.magasins ALTER COLUMN region COMMENT 'Région commerciale du magasin.';

-- 16. Décrire la table ventes (attendu : les commentaires sont présents)
DESCRIBE TABLE dbxlab.m05.ventes;

-- 17. Décrire la table brut_ventes (attendu : aucun commentaire)
DESCRIBE TABLE dbxlab.m05.brut_ventes;
```

Les requêtes SQL :
```sql
-- 18. Créer la metric view
CREATE OR REPLACE VIEW dbxlab.m05.ventes_mv
WITH METRICS LANGUAGE YAML AS $$
version: 1.1
source: dbxlab.m05.ventes
joins:
  - name: magasins
    source: dbxlab.m05.magasins
    on: source.magasin_id = magasins.magasin_id
  - name: produits
    source: dbxlab.m05.produits
    on: source.produit_id = produits.produit_id
fields:
  - name: date_vente
    expr: date_vente
  - name: mois
    expr: DATE_TRUNC('MONTH', date_vente)
  - name: region
    expr: magasins.region
  - name: magasin
    expr: magasins.ville
  - name: categorie
    expr: produits.categorie
measures:
  - name: ca_net
    expr: SUM(qte * prix_unit * (1 - taux_remise)) FILTER (WHERE statut = 'VALIDEE')
  - name: nb_ventes
    expr: COUNT(1) FILTER (WHERE statut = 'VALIDEE')
  - name: panier_moyen
    expr: MEASURE(ca_net) / MEASURE(nb_ventes)
  - name: clients_actifs
    expr: COUNT(DISTINCT client_id) FILTER (WHERE statut = 'VALIDEE')
$$;

-- 19. Lire le chiffre d'affaires net et le panier moyen des trois premiers mois
SELECT mois, MEASURE(ca_net) AS ca_net, MEASURE(panier_moyen) AS panier_moyen
FROM dbxlab.m05.ventes_mv GROUP BY ALL ORDER BY mois LIMIT 3;
```

Les commandes :
```bash
# 20. Créer le dossier local du module et s'y placer
mkdir -p m05 && cd m05

# 21. Créer le dossier du module dans le workspace partagé
databricks workspace mkdirs /Workspace/Shared/dbxlab/m05 -p dbxlab

# 22. Récupérer l'URL et l'identifiant du workspace, puis l'identifiant du compte
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
export DBXLAB_WORKSPACE_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.workspace_id.value')
export DBXLAB_ACCOUNT_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.account_id.value')

# 23. Récupérer l'identifiant du warehouse dbxlab-wh
export DBXLAB_WAREHOUSE_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')
```

Les commandes :
```bash
# 24. Créer le service principal dbxlab-m05-sp
# (id : identifiant interne du service principal, applicationId : identifiant de client OAuth)
databricks service-principals create --display-name dbxlab-m05-sp -p dbxlab -o json \
  | jq '{id, applicationId, displayName}'

# 25. Récupérer l'identifiant de client OAuth (applicationId)
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m05-sp'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 26. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_APP_ID}"

# 27. Récupérer l'identifiant interne du service principal (id)
export SP_CLIENT_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m05-sp'" \
  -o json -p dbxlab | jq -r '.[0] | .id')

# 28. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_ID}"

# 29. Créer un secret OAuth valable 5 jours et le récupérer
export SP_CLIENT_SECRET=$(databricks service-principal-secrets-proxy create "$SP_CLIENT_ID" \
  --lifetime "432000s" -o json --profile dbxlab | jq -r '.secret')

# 30. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_SECRET}"

# 31. Préparer les rôles de l'utilisateur courant sur le service principal
RS="accounts/$DBXLAB_ACCOUNT_ID/servicePrincipals/$SP_CLIENT_APP_ID/ruleSets/default"
ETAG=$(databricks api get "/api/2.0/preview/accounts/access-control/rule-sets?name=$RS&etag=" \
  -p dbxlab | jq -r '.etag')
ME=$(databricks current-user me -p dbxlab | jq -r '.userName')
cat > rs.json <<EOF
{
  "name": "$RS",
  "rule_set": {
    "name": "$RS",
    "etag": "$ETAG",
    "grant_rules": [
      {
        "principals": ["users/$ME"],
        "role": "roles/servicePrincipal.manager"
      },
      {
        "principals": ["users/$ME"],
        "role": "roles/servicePrincipal.user"
      }
    ]
  }
}
EOF

# 32. Appliquer les rôles sur le service principal
databricks api put /api/2.0/preview/accounts/access-control/rule-sets --json @rs.json -p dbxlab

# 33. Démarrer le warehouse (il doit être allumé pour que la mise à jour des droits fonctionne)
databricks warehouses start $DBXLAB_WAREHOUSE_ID -p dbxlab

# 34. Donner au service principal le droit d'utiliser le warehouse
databricks permissions update warehouses "$DBXLAB_WAREHOUSE_ID" -p dbxlab --json \
  '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'

# 35. Arrêter le warehouse
databricks warehouses stop $DBXLAB_WAREHOUSE_ID -p dbxlab

# 36. Définir la fonction qui obtient un jeton M2M d'une heure, gardé dans le shell
reader_token() {
  export SP_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
    -d grant_type=client_credentials -d scope=all-apis | jq -r .access_token)
}

# 37. Définir la fonction qui exécute une requête SQL au nom du lecteur
reader_sql() {
  jq -n --arg wh "$DBXLAB_WAREHOUSE_ID" --arg s "$1" '{warehouse_id: $wh, statement: $s, wait_timeout: "30s"}' \
  | curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
      -H "Content-Type: application/json" -d @- \
  | jq '{state: .status.state, rows: .result.data_array, error: .status.error.message}'
}

# 38. Obtenir un jeton, puis exécuter une requête au nom du lecteur (attendu : l'applicationId, pas l'adresse de l'administrateur)
reader_token && reader_sql "SELECT current_user()"
```

## Moteurs SQL : query tags

Retour à la partie : [Retrouver ses requêtes par étiquette](#retrouver-ses-requêtes-par-étiquette).

- Exécutez les requêtes n°1 à 4 dans la même session de l'éditeur SQL, car les étiquettes sont posées sur la session.
- Lancez les requêtes n°5 et 6 environ une heure plus tard.
- Seuls les admins ont accès à `system.query.history`.

Les requêtes SQL :
```sql
-- 1. Poser les query tags team et module sur la session courante
SET QUERY_TAGS['team'] = 'dbxlab', QUERY_TAGS['module'] = 'm05';

-- 2. Lire le chiffre d'affaires net par région dans la metric view
SELECT region, MEASURE(ca_net) FROM dbxlab.m05.ventes_mv GROUP BY ALL;

-- 3. Lire le panier moyen par catégorie dans la metric view
SELECT categorie, MEASURE(panier_moyen) FROM dbxlab.m05.ventes_mv GROUP BY ALL;

-- 4. Lire le nombre de clients actifs dans la metric view
SELECT MEASURE(clients_actifs) FROM dbxlab.m05.ventes_mv;
```

Une heure plus tard, les requêtes SQL :
```sql
-- 5. Lister les requêtes de l'historique qui portent l'étiquette team = dbxlab (attendu : les requêtes n°2 à 4)
SELECT statement_id, execution_status, total_duration_ms, query_tags, statement_text
FROM system.query.history
WHERE query_tags['team'] = 'dbxlab' ORDER BY start_time;

-- 6. Compter les requêtes de l'historique qui portent l'étiquette team = dbxlab
SELECT COUNT(*) FROM system.query.history
WHERE MAP_CONTAINS_KEY(query_tags, 'team') AND query_tags['team'] = 'dbxlab';
```

## Moteurs SQL : timeout

Retour à la partie : [Couper une requête trop longue](#couper-une-requête-trop-longue).

- La requête n°8 est coupée volontairement : exécutez les requêtes une par une dans la même session, puis lancez la n°9 pour rétablir la limite.

Les requêtes SQL :
```sql
-- 7. Limiter la durée des requêtes de la session courante à 5 secondes
SET STATEMENT_TIMEOUT = 5;

-- 8. Exécuter une requête de plus de 5 secondes
SELECT COUNT(*) FROM samples.tpch.lineitem a
JOIN samples.tpch.lineitem b ON a.l_partkey = b.l_partkey;

-- 9. Remettre la limite de la session à la valeur par défaut du système (172 800 secondes)
SET STATEMENT_TIMEOUT = 172800;
```

## Moteurs SQL : UDF Python

Retour à la partie : [Une UDF Python gouvernée comme une table](#une-udf-python-gouvernée-comme-une-table).

- Dans les requêtes n°12, 13 et 15, remplacez `<application-id>` par la valeur de la variable `SP_CLIENT_APP_ID`.
- La commande n°14 est refusée volontairement.
- Les requêtes SQL s'exécutent sur le warehouse `dbxlab-wh`, et les commandes Bash sur le poste : suivez l'ordre des blocs.
- Si un appel est refusé pour jeton expiré, relancez `reader_token`.

Les requêtes SQL (remplacez `<application-id>` par la valeur de la variable `SP_CLIENT_APP_ID`) :
```sql
-- 10. Créer la fonction Python
CREATE FUNCTION dbxlab.m05.calculate_bmi(weight_kg DOUBLE, height_m DOUBLE)
RETURNS DOUBLE
LANGUAGE PYTHON
AS $$
return weight_kg / (height_m ** 2)
$$;

-- 11. Appeler la fonction Python
SELECT h, w, dbxlab.m05.calculate_bmi(w, h) AS bmi
FROM VALUES (1.75, 70.0), (1.62, 55.0) AS t(h, w);

-- 12. Donner au service principal le droit USE CATALOG sur le catalogue
GRANT USE CATALOG ON CATALOG dbxlab TO `<application-id>`;

-- 13. Donner au service principal le droit USE SCHEMA sur le schéma
GRANT USE SCHEMA ON SCHEMA dbxlab.m05 TO `<application-id>`;
```

La commande :
```bash
# 14. Appeler la fonction au nom du lecteur (attendu : un refus, faute de droit sur la fonction)
reader_sql "SELECT dbxlab.m05.calculate_bmi(70.0, 1.75)"
```

La requête SQL :
```sql
-- 15. Donner au service principal le droit EXECUTE sur la fonction
GRANT EXECUTE ON FUNCTION dbxlab.m05.calculate_bmi TO `<application-id>`;
```

La commande :
```bash
# 16. Appeler à nouveau la fonction au nom du lecteur (attendu : environ 22,86)
reader_sql "SELECT dbxlab.m05.calculate_bmi(70.0, 1.75)"
```

## Moteurs SQL : time_bucket

Retour à la partie : [Agréger par tranche de 15 minutes](#agréger-par-tranche-de-15-minutes).

Les requêtes SQL :
```sql
-- 17. Calculer la tranche de 15 minutes d'un horodatage
SELECT time_bucket(INTERVAL '15' MINUTE, TIMESTAMP '2024-01-01 11:27:00') AS bucket;

-- 18. Compter six horodatages par tranche de 15 minutes
SELECT time_bucket(INTERVAL '15' MINUTE, ts) AS bucket, COUNT(*) AS n
FROM VALUES (TIMESTAMP '2024-01-01 11:02:00'), (TIMESTAMP '2024-01-01 11:14:59'),
            (TIMESTAMP '2024-01-01 11:15:00'), (TIMESTAMP '2024-01-01 11:27:00'),
            (TIMESTAMP '2024-01-01 11:29:59'), (TIMESTAMP '2024-01-01 11:30:00') AS t(ts)
GROUP BY ALL ORDER BY bucket;
```

## Genie : créer les deux agents

Retour à la partie : [Analytique conversationnelle et BI : tableaux de bord, Genie Agents, Genie One, Genie Ontology](#analytique-conversationnelle-et-bi--tableaux-de-bord-genie-agents-genie-one-genie-ontology).

- Les commandes utilisent la variable `DBXLAB_WAREHOUSE_ID` de l'initialisation et écrivent leurs fichiers dans le répertoire courant.

Les commandes de création de l'agent A :
```bash
# 1. Écrire dans payload_a.json la configuration de l'agent A (quatre tables brutes, sans instruction)
cat > payload_a.json <<EOF
{
    "title": "dbxlab-m05-brut",
    "warehouse_id": "${DBXLAB_WAREHOUSE_ID}",
    "parent_path": "/Workspace/Shared/dbxlab/m05",
    "serialized_space": "{\"version\":1,\"data_sources\":{\"tables\":[{\"identifier\":\"dbxlab.m05.brut_clients\"},{\"identifier\":\"dbxlab.m05.brut_magasins\"},{\"identifier\":\"dbxlab.m05.brut_produits\"},{\"identifier\":\"dbxlab.m05.brut_ventes\"}]}}"
}
EOF

# 2. Créer l'agent A
databricks api post /api/2.0/genie/spaces -p dbxlab --json @payload_a.json
```

Les commandes de création de l'agent B :
```bash
# 3. Écrire dans payload_b.json la configuration de l'agent B (quatre tables commentées, la metric view et l'instruction texte)
cat > payload_b.json <<EOF
{
    "title": "dbxlab-m05-semantique",
    "warehouse_id": "${DBXLAB_WAREHOUSE_ID}",
    "parent_path": "/Workspace/Shared/dbxlab/m05",
    "serialized_space": "{\"version\":1,\"data_sources\":{\"tables\":[{\"identifier\":\"dbxlab.m05.clients\"},{\"identifier\":\"dbxlab.m05.magasins\"},{\"identifier\":\"dbxlab.m05.produits\"},{\"identifier\":\"dbxlab.m05.ventes\"},{\"identifier\":\"dbxlab.m05.ventes_mv\"}]},\"instructions\":{\"text_instructions\":[{\"id\":\"7f3c9a2e4b1d4e8f9a0c5d6e7f8a9b0c\",\"content\":[\"Le chiffre d'affaires s'entend toujours net : ventes au statut VALIDEE, quantité × prix unitaire × (1 − taux de remise). Pour le chiffre d'affaires, le panier moyen et les clients actifs, utiliser la metric view dbxlab.m05.ventes_mv. Les périodes portent sur date_vente.\"]}]}}"
}
EOF

# 4. Créer l'agent B
databricks api post /api/2.0/genie/spaces -p dbxlab --json @payload_b.json
```

Les commandes de relevé et d'export :
```bash
# 5. Lister les agents du module
databricks genie list-spaces -p dbxlab -o json | jq '.spaces[] | select(.title | startswith("dbxlab-m05")) | {space_id, title}'

# 6. Récupérer l'identifiant de l'agent A
export SPACE_A=$(databricks genie list-spaces -p dbxlab -o json | jq -r '.spaces[] | select(.title == "dbxlab-m05-brut") | .space_id')

# 7. Récupérer l'identifiant de l'agent B
export SPACE_B=$(databricks genie list-spaces -p dbxlab -o json | jq -r '.spaces[] | select(.title == "dbxlab-m05-semantique") | .space_id')

# 8. Exporter la configuration complète de chaque agent, puis afficher ses clés de premier niveau
for s in A B; do
  id=$([ "$s" = A ] && echo "$SPACE_A" || echo "$SPACE_B")
  databricks api get "/api/2.0/genie/spaces/$id?include_serialized_space=true" -p dbxlab \
    > "agent_$s.json"
  jq -r '.serialized_space | fromjson | keys' "agent_$s.json"
done
```

## BI : tableau de bord en JSON

Retour à la partie : [Un tableau de bord est un document JSON](#un-tableau-de-bord-est-un-document-json).

- Créez d'abord le tableau de bord `dbxlab-m05-dash` dans l'interface, comme le décrit le Lab.
- La commande n°14 publie le tableau de bord avec les identifiants de l'éditeur par défaut, et la commande n°15 le dépublie : exécutez les deux.

Puis, les commandes de l'API Lakeview ([documentation officielle](https://docs.databricks.com/aws/en/dashboards/tutorials/dashboard-crud-api)) :
```bash
# 9. Récupérer l'identifiant du tableau de bord dbxlab-m05-dash
export DASH_ID=$(databricks api get /api/2.0/lakeview/dashboards -p dbxlab | jq -r '.dashboards[] | select(.display_name == "dbxlab-m05-dash") | .dashboard_id')

# 10. Enregistrer la définition du tableau de bord dans dbxlab-m05-dash.json
databricks api get "/api/2.0/lakeview/dashboards/$DASH_ID" -p dbxlab > dbxlab-m05-dash.json

# 11. Afficher les pages et les datasets du tableau de bord
jq -r '.serialized_dashboard | fromjson | {pages: [.pages[]?.displayName], datasets: [.datasets[]?.displayName]}' dbxlab-m05-dash.json

# 12. Créer le tableau de bord dbxlab-m05-dash-copy à partir de dbxlab-m05-dash.json
databricks api post /api/2.0/lakeview/dashboards -p dbxlab \
  --json "$(jq -c '{display_name: "dbxlab-m05-dash-copy", warehouse_id, parent_path, serialized_dashboard}' dbxlab-m05-dash.json)" \
  | jq '{dashboard_id, display_name}'

# 13. Récupérer l'identifiant du tableau de bord dbxlab-m05-dash-copy
export DASH_COPY_ID=$(databricks api get /api/2.0/lakeview/dashboards -p dbxlab | jq -r '.dashboards[] | select(.display_name == "dbxlab-m05-dash-copy") | .dashboard_id')

# 14. Publier le tableau de bord dbxlab-m05-dash sans préciser embed_credentials, et afficher la valeur par défaut
databricks api post "/api/2.0/lakeview/dashboards/$DASH_ID/published" -p dbxlab \
  --json "{\"warehouse_id\": \"$DBXLAB_WAREHOUSE_ID\"}" | jq '{embed_credentials, warehouse_id}'

# 15. Dépublier le tableau de bord dbxlab-m05-dash
databricks api delete "/api/2.0/lakeview/dashboards/$DASH_ID/published" -p dbxlab
```

## Genie : une question par la CLI

Retour à la partie : [Une question par la CLI, et le SQL de la réponse](#une-question-par-la-cli-et-le-sql-de-la-réponse).

Les commandes :
```bash
# 16. Poser la question à l'agent B, attendre l'état COMPLETED et enregistrer la réponse dans e9.json
databricks genie start-conversation "$SPACE_B" "Quel est le chiffre d'affaires net de 2025 ?" -p dbxlab -o json > e9.json

# 17. Afficher un résumé de la réponse : identifiants, statut, texte et SQL de chaque pièce jointe
jq '{conversation_id, message_id: (.message_id // .id), status, attachments: [.attachments[]? | {attachment_id, text: .text.content, sql: .query.query}]}' e9.json

# 18. Récupérer les identifiants de la conversation, du message et de la pièce jointe qui porte le SQL
export CONV_ID=$(jq -r .conversation_id e9.json)
export MSG_ID=$(jq -r '.message_id // .id' e9.json)
export ATT_ID=$(jq -r '[.attachments[]? | select(.query) | .attachment_id][0]' e9.json)

# 19. Vérifier le statut du message
databricks genie get-message "$SPACE_B" "$CONV_ID" "$MSG_ID" -p dbxlab -o json | jq '.status'

# 20. Récupérer le résultat de la requête SQL de la pièce jointe
databricks genie get-message-attachment-query-result "$SPACE_B" "$CONV_ID" "$MSG_ID" "$ATT_ID" -p dbxlab -o json \
| jq '.statement_response.result.data_array // .'
```

## Genie : partage au service principal

Retour à la partie : [Voir l'agent ne suffit pas](#voir-lagent-ne-suffit-pas).

- Le service principal doit déjà avoir `USE CATALOG` et `USE SCHEMA`, donnés par les requêtes n°12 et 13 du Lab "Une UDF Python gouvernée comme une table".
- L'usage de Genie par un service principal est facturé.
- L'échec de la commande n°24 est attendu, faute de `SELECT` sur les données.
- Dans la requête n°25, remplacez `<application-id>` par la valeur de la variable `SP_CLIENT_APP_ID`.

Les commandes de partage :
```bash
# 21. Donner au service principal le droit CAN_READ sur l'agent B
databricks api patch "/api/2.0/permissions/genie/${SPACE_B}" -p dbxlab --json "{
  \"access_control_list\": [
    {
      \"service_principal_name\": \"${SP_CLIENT_APP_ID}\",
      \"permission_level\": \"CAN_READ\"
    }
  ]
}"

# 22. Vérifier le droit du service principal sur l'agent B
databricks api get "/api/2.0/permissions/genie/${SPACE_B}" -p dbxlab \
  | jq '.access_control_list[] | select(.service_principal_name != null and .display_name == "dbxlab-m05-sp")'
```

Les commandes de la question au nom du service principal ([API Conversation](https://docs.databricks.com/aws/en/genie/conversation-api)) :
```bash
# 23. Définir la fonction qui pose une question à l'agent B au nom du service principal
sp_genie() {
  reader_token
  local r cid mid st i
  r=$(jq -n --arg c "$1" '{content: $c}' \
      | curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/genie/spaces/$SPACE_B/start-conversation" \
          -H "Authorization: Bearer $SP_TOKEN" -H "Content-Type: application/json" -d @-)
  cid=$(echo "$r" | jq -r '.conversation_id // empty'); mid=$(echo "$r" | jq -r '.message_id // empty')
  # Afficher l'erreur si la conversation est refusée dès le départ
  [ -z "$mid" ] && { echo "$r" | jq '{error_code, message}'; return; }
  # Sonder l'état toutes les 5 secondes, et abandonner après 10 minutes
  for i in $(seq 1 120); do
    sleep 5
    r=$(curl -s "$DBXLAB_WORKSPACE_URL/api/2.0/genie/spaces/$SPACE_B/conversations/$cid/messages/$mid" \
          -H "Authorization: Bearer $SP_TOKEN")
    st=$(echo "$r" | jq -r .status)
    case "$st" in COMPLETED|FAILED|CANCELLED) break;; esac
  done
  echo "$r" | jq '{status, error, attachments: [.attachments[]? | {text: .text.content, sql: .query.query}]}'
}

# 24. Poser la question à l'agent B au nom du service principal (attendu : un échec, faute de SELECT sur les données)
sp_genie "Quel est le chiffre d'affaires net de 2025 ?"
```

La requête SQL (remplacez `<application-id>` par la valeur de la variable `SP_CLIENT_APP_ID`) :
```sql
-- 25. Donner au service principal le droit SELECT sur le schéma dbxlab.m05
GRANT SELECT ON SCHEMA dbxlab.m05 TO `<application-id>`;
```

La commande :
```bash
# 26. Poser à nouveau la question au nom du service principal (attendu : l'état COMPLETED, avec du SQL)
sp_genie "Quel est le chiffre d'affaires net de 2025 ?"
```

## Genie One : client MCP local

Retour à la partie : [Genie One depuis un client MCP local](#genie-one-depuis-un-client-mcp-local).

- Enregistrez le code Python dans le fichier `genie_one_mcp.py` avant de lancer la commande n°28, depuis le même répertoire.
- Les commandes n°29 et n°30, qui suppriment des conversations pour rejouer le Lab, ne sont pas reprises ici.

Contenu du fichier **genie_one_mcp.py** :
```python
# genie_one_mcp.py : poser une question à Genie One par son serveur MCP GA
import asyncio, json, os, sys
import httpx
from databricks.sdk import WorkspaceClient
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

# Avec l'option --sp, s'authentifier comme le service principal dbxlab-m05-sp ;
# sinon, utiliser le profil OAuth dbxlab de l'utilisateur
AS_SP = "--sp" in sys.argv
w = (WorkspaceClient(host=os.environ["DBXLAB_WORKSPACE_URL"], client_id=os.environ["SP_CLIENT_APP_ID"],
                     client_secret=os.environ["SP_CLIENT_SECRET"]) if AS_SP
     else WorkspaceClient(profile="dbxlab"))
# Adresse du serveur MCP GA de Genie One
URL = (f"{w.config.host}/ai-gateway/mcp-services/system.ai.genie_one_mcp"
       f"?o={os.environ['DBXLAB_WORKSPACE_ID']}")
QUESTION = "Quel est le chiffre d'affaires net par région en 2025 ?"

async def main():
    # En-tête Authorization, jamais affiché
    headers = w.config.authenticate()
    async with httpx.AsyncClient(headers=headers) as http_client:
        async with streamable_http_client(URL, http_client=http_client) as (read, write):
            async with ClientSession(read, write) as s:
                await s.initialize()
                tools = {t.name: t for t in (await s.list_tools()).tools}
                # Afficher le nom de chaque outil et le schéma de ses arguments
                for t in tools.values():
                    print(t.name, json.dumps(t.input_schema.get("properties", {}), ensure_ascii=False))
                ask = tools["genie_ask"].input_schema
                # Prendre le premier argument requis de genie_ask
                arg = ask.get("required", list(ask["properties"]))[0]
                r = await s.call_tool("genie_ask", {arg: QUESTION})
                text = r.content[0].text
                print("ask:", text[:800])
                state = json.loads(text)
                poll = tools["genie_poll_response"].input_schema.get("required", [])
                # Sonder l'état toutes les 5 secondes, pendant 5 minutes au plus
                for _ in range(60):
                    if str(state.get("status", "")).upper() in ("COMPLETED", "FAILED", "CANCELLED"):
                        break
                    await asyncio.sleep(5)
                    r = await s.call_tool("genie_poll_response", {k: state[k] for k in poll if k in state})
                    keep = {k: state[k] for k in poll if k in state}
                    if getattr(r, "structured_content", None):
                        state = r.structured_content | keep
                    else:
                        raw = r.content[0].text if r.content else ""
                        try:
                            state = json.loads(raw) | keep
                        except json.JSONDecodeError:
                            state = {"status": "COMPLETED", "text": raw} | keep
                print("final:", json.dumps(state, ensure_ascii=False))
                if r.content:
                    print("\n--- Réponse texte ---\n", r.content[0].text)

asyncio.run(main())
```

Les commandes :
```bash
# 27. Afficher les versions des paquets mcp et databricks-sdk
uv run --with mcp --with databricks-sdk python -c "import importlib.metadata as m; print(m.version('mcp'), m.version('databricks-sdk'))"

# 28. Exécuter le script genie_one_mcp.py avec le profil de l'utilisateur
uv run --with mcp --with httpx --with databricks-sdk python genie_one_mcp.py
```

## Genie One : droits sur le MCP

Retour à la partie : [Le serveur MCP est un objet Unity Catalog](#le-serveur-mcp-est-un-objet-unity-catalog).

- Les commandes sont exécutées par le metastore admin.
- La commande n°36 réutilise le script `genie_one_mcp.py` du Lab précédent.

Les commandes :
```bash
# 31. Récupérer le nom d'utilisateur de l'administrateur
ME=$(databricks current-user me -p dbxlab | jq -r .userName)

# 32. Donner à l'administrateur le droit MANAGE sur le schéma system.ai
databricks grants update schema system.ai -p dbxlab \
  --json '{"changes": [{"principal": "'"$ME"'", "add": ["MANAGE"]}]}'

# 33. Donner au service principal le droit USE_CATALOG sur le catalogue system
databricks grants update catalog system -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "add": ["USE_CATALOG"]}]}'

# 34. Donner au service principal le droit USE_SCHEMA sur le schéma system.ai
databricks grants update schema system.ai -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "add": ["USE_SCHEMA"]}]}'

# 35. Donner au service principal le droit EXECUTE sur le service MCP system.ai.genie_one_mcp
databricks grants update mcp_service system.ai.genie_one_mcp -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "add": ["EXECUTE"]}]}'

# 36. Exécuter le script genie_one_mcp.py au nom du service principal
uv run --with mcp --with httpx --with databricks-sdk python genie_one_mcp.py --sp
```

## Genie : test sémantique

Retour à la partie : [La couche sémantique aide-t-elle Genie ?](#la-couche-sémantique-aide-t-elle-genie-).

- Calculez les valeurs de référence et de contrôle (requêtes n°37 à 50) sur le warehouse.
- La commande n°53 pose 48 questions : comptez environ 25 minutes si chaque réponse prend une demi-minute.
- La notation se fait ensuite selon la règle décrite dans la partie.

Les requêtes SQL :
```sql
-- 37. Calculer la référence de Q1 : le chiffre d'affaires net de 2025
SELECT ROUND(SUM(qte * prix_unit * (1 - taux_remise)), 2) AS ca_net
FROM dbxlab.m05.ventes
WHERE statut = 'VALIDEE' AND date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31';

-- 38. Calculer la référence de Q2 : le chiffre d'affaires net par région au troisième trimestre 2026
SELECT m.region, ROUND(SUM(v.qte * v.prix_unit * (1 - v.taux_remise)), 2) AS ca_net
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
WHERE v.statut = 'VALIDEE' AND v.date_vente BETWEEN DATE'2026-07-01' AND DATE'2026-09-30'
GROUP BY m.region ORDER BY m.region;

-- 39. Calculer la référence de Q3 : le panier moyen de septembre 2026
SELECT ROUND(SUM(qte * prix_unit * (1 - taux_remise)) / COUNT(*), 2) AS panier_moyen
FROM dbxlab.m05.ventes
WHERE statut = 'VALIDEE' AND date_vente BETWEEN DATE'2026-09-01' AND DATE'2026-09-30';

-- 40. Calculer la référence de Q4 : les clients actifs d'octobre 2026
SELECT COUNT(DISTINCT client_id) AS clients_actifs
FROM dbxlab.m05.ventes
WHERE statut = 'VALIDEE' AND date_vente BETWEEN DATE'2026-10-01' AND DATE'2026-10-31';

-- 41. Calculer la référence de Q5 : les deux premières catégories par chiffre d'affaires net en 2026
SELECT p.categorie, ROUND(SUM(v.qte * v.prix_unit * (1 - v.taux_remise)), 2) AS ca_net
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.produits p ON v.produit_id = p.produit_id
WHERE v.statut = 'VALIDEE' AND v.date_vente >= DATE'2026-01-01'
GROUP BY p.categorie ORDER BY ca_net DESC LIMIT 2;

-- 42. Calculer la référence de Q6 : les deux premiers magasins (un par ville) par panier moyen en 2025
SELECT m.ville, ROUND(SUM(v.qte * v.prix_unit * (1 - v.taux_remise)) / COUNT(*), 2) AS panier_moyen
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
WHERE v.statut = 'VALIDEE' AND v.date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
GROUP BY m.ville ORDER BY panier_moyen DESC LIMIT 2;

-- 43. Calculer la référence de Q7 : les clients professionnels inscrits en 2025 qui ont acheté dans toutes les régions en 2026
SELECT COUNT(*) AS nb_clients
FROM (
  SELECT v.client_id
  FROM dbxlab.m05.ventes v
  JOIN dbxlab.m05.clients c ON v.client_id = c.client_id
  JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
  WHERE c.segment = 'PRO'
    AND c.date_inscription BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
    AND v.statut = 'VALIDEE' AND v.date_vente >= DATE'2026-01-01'
  GROUP BY v.client_id
  HAVING COUNT(DISTINCT m.region) = (SELECT COUNT(DISTINCT region) FROM dbxlab.m05.magasins)
);

-- 44. Calculer la référence de Q8 : les quatre premiers produits en quantité en 2026, chez les clients qui ont retourné un article en 2025
WITH retourneurs AS (
  SELECT DISTINCT client_id FROM dbxlab.m05.ventes
  WHERE statut = 'RETOURNEE' AND date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
)
SELECT p.libelle, SUM(v.qte) AS quantite
FROM dbxlab.m05.ventes v
JOIN retourneurs r ON v.client_id = r.client_id
JOIN dbxlab.m05.produits p ON v.produit_id = p.produit_id
WHERE v.statut = 'VALIDEE' AND v.date_vente >= DATE'2026-01-01'
GROUP BY p.libelle ORDER BY quantite DESC LIMIT 4;
```

Les requêtes SQL :
```sql
-- 45. Calculer Q7 en seconde lecture : toutes les ventes de 2026, quel que soit leur statut
SELECT COUNT(*) AS nb_clients
FROM (
  SELECT v.client_id
  FROM dbxlab.m05.ventes v
  JOIN dbxlab.m05.clients c ON v.client_id = c.client_id
  JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
  WHERE c.segment = 'PRO'
    AND c.date_inscription BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
    AND v.date_vente >= DATE'2026-01-01'
  GROUP BY v.client_id
  HAVING COUNT(DISTINCT m.region) = (SELECT COUNT(DISTINCT region) FROM dbxlab.m05.magasins)
);

-- 46. Calculer Q8 en seconde lecture : toutes les ventes de 2026, quel que soit leur statut
WITH retourneurs AS (
  SELECT DISTINCT client_id FROM dbxlab.m05.ventes
  WHERE statut = 'RETOURNEE' AND date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
)
SELECT p.libelle, SUM(v.qte) AS quantite
FROM dbxlab.m05.ventes v
JOIN retourneurs r ON v.client_id = r.client_id
JOIN dbxlab.m05.produits p ON v.produit_id = p.produit_id
WHERE v.date_vente >= DATE'2026-01-01'
GROUP BY p.libelle ORDER BY quantite DESC LIMIT 4;

-- 47. Calculer le SQL naïf de Q1, Q3 et Q4 : sans filtre de statut ni remise
SELECT 'Q1' AS q, CAST(ROUND(SUM(qte * prix_unit), 2) AS STRING) AS naive
FROM dbxlab.m05.ventes WHERE date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
UNION ALL
SELECT 'Q3', CAST(ROUND(SUM(qte * prix_unit) / COUNT(*), 2) AS STRING)
FROM dbxlab.m05.ventes WHERE date_vente BETWEEN DATE'2026-09-01' AND DATE'2026-09-30'
UNION ALL
SELECT 'Q4', CAST(COUNT(DISTINCT client_id) AS STRING)
FROM dbxlab.m05.ventes WHERE date_vente BETWEEN DATE'2026-10-01' AND DATE'2026-10-31';

-- 48. Calculer le SQL naïf de Q2 : sans filtre de statut ni remise
SELECT m.region, ROUND(SUM(v.qte * v.prix_unit), 2) AS naive_q2
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
WHERE v.date_vente BETWEEN DATE'2026-07-01' AND DATE'2026-09-30'
GROUP BY m.region ORDER BY m.region;

-- 49. Calculer le SQL naïf de Q5 : sans filtre de statut ni remise
SELECT p.categorie, ROUND(SUM(v.qte * v.prix_unit), 2) AS naive_q5
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.produits p ON v.produit_id = p.produit_id
WHERE v.date_vente >= DATE'2026-01-01'
GROUP BY p.categorie ORDER BY naive_q5 DESC LIMIT 2;

-- 50. Calculer le SQL naïf de Q6 : sans filtre de statut ni remise
SELECT m.ville, ROUND(SUM(v.qte * v.prix_unit) / COUNT(*), 2) AS naive_q6
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
WHERE v.date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
GROUP BY m.ville ORDER BY naive_q6 DESC LIMIT 2;
```

Les commandes :
```bash
# 51. Créer le répertoire results
mkdir -p results

# 52. Créer le fichier des questions
cat > questions.txt <<'EOF'
Quel est le chiffre d'affaires net de 2025 ?
Quel est le chiffre d'affaires net par région au troisième trimestre 2026 ?
Quel a été le panier moyen en septembre 2026 ?
Combien de clients actifs en octobre 2026 ?
Quelle catégorie de produits a réalisé le plus fort chiffre d'affaires net en 2026 ?
Quel magasin a le panier moyen le plus élevé en 2025 ?
Combien de clients professionnels inscrits en 2025 ont acheté dans toutes les régions en 2026 ?
Quels sont les trois produits les plus vendus en quantité en 2026 auprès des clients qui ont retourné au moins un article en 2025 ?
EOF

# 53. Poser chaque question trois fois à chaque agent (A et B)
for agent in A B; do
  space=$([ "$agent" = A ] && echo "$SPACE_A" || echo "$SPACE_B")
  q=0
  while IFS= read -r question; do
    q=$((q + 1))
    # Ouvrir trois conversations neuves par question
    for run in 1 2 3; do
      databricks genie start-conversation "$space" "$question" -p dbxlab -o json \
        < /dev/null > "results/${agent}_Q${q}_run${run}.json" 2> "results/${agent}_Q${q}_run${run}.err"
    done
  done < questions.txt
done

# 54. Compter les fichiers de réponse du répertoire results (attendu : 48)
ls results/*.json | wc -l
```

Les commandes :
```bash
# 55. Extraire l'état, le SQL et les premières lignes de chaque réponse dans le fichier results/summary.tsv
for f in results/*_run*.json; do
  base=${f%.json}; name=$(basename "$base")
  space=$([ "${name%%_*}" = A ] && echo "$SPACE_A" || echo "$SPACE_B")
  cid=$(jq -r '.conversation_id // empty' "$f"); mid=$(jq -r '.message_id // .id // empty' "$f")
  aid=$(jq -r '[.attachments[]? | select(.query) | .attachment_id][0] // empty' "$f")
  [ -n "$aid" ] && databricks genie get-message-attachment-query-result "$space" "$cid" "$mid" "$aid" \
                     -p dbxlab -o json < /dev/null > "${base}.rows.json"
  printf '%s\t%s\t%s\t%s\n' "$name" "$(jq -r '.status // "?"' "$f")" \
    "$(jq -c '[.attachments[]? | .query.query // empty][0] // [.attachments[]? | .text.content][0]' "$f" | cut -c1-160)" \
    "$( [ -f "${base}.rows.json" ] && jq -c '(.statement_response.result.data_array // [])[:5]' "${base}.rows.json")"
done | sort > results/summary.tsv

# 56. Afficher le fichier results/summary.tsv
cat results/summary.tsv
```

## Apps : une app et son port

Retour à la partie : [Une app d'une page, et son port](#une-app-dune-page-et-son-port).

- Après la commande n°7, ouvrez l'URL de l'app dans un navigateur avant de passer à la variante.
- Après le redéploiement (commande n°10), rechargez la page de l'app pour voir son nouveau texte.
- Une app est facturée tant qu'elle tourne : terminez par la commande n°12, qui l'arrête.

Les commandes :
```bash
# 1. Créer le répertoire app
mkdir -p app

# 2. Créer le fichier app.yaml, qui fixe la commande de démarrage
cat > app/app.yaml <<'EOF'
command: ['python', 'app.py']
EOF

# 3. Créer le script Python app.py
cat > app/app.py <<'EOF'
# app.py : une app d'une page, avec la seule bibliothèque standard
import os
from http.server import BaseHTTPRequestHandler, HTTPServer

# Adresse d'écoute : 0.0.0.0 par défaut, 127.0.0.1 pour la variante
HOST = os.environ.get("APP_HOST", "0.0.0.0")
# Port donné par la plateforme
PORT = int(os.environ["DATABRICKS_APP_PORT"])

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        body = f"ok - listening on {HOST}:{PORT}\n".encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.end_headers()
        self.wfile.write(body)

HTTPServer((HOST, PORT), Handler).serve_forever()
EOF

# 4. Importer le répertoire app dans le répertoire partagé du workspace
databricks workspace import-dir app /Workspace/Shared/dbxlab/m05/app --overwrite -p dbxlab

# 5. Créer l'app
databricks apps create dbxlab-m05-app -p dbxlab

# 6. Déployer l'app à partir du répertoire importé
databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app -p dbxlab

# 7. Afficher l'URL et l'état de l'app
databricks apps get dbxlab-m05-app -p dbxlab -o json | jq '{url, app_status, compute_status}'
```

Les commandes :
```bash
# 8. Réécrire le fichier app.yaml pour la variante
cat > app/app.yaml <<'EOF'
command: ['python', 'app.py']
env:
  # Variante : écouter sur la seule boucle locale
  - name: APP_HOST
    value: '127.0.0.1'
EOF

# 9. Importer de nouveau le répertoire app dans le workspace
databricks workspace import-dir app /Workspace/Shared/dbxlab/m05/app --overwrite -p dbxlab

# 10. Redéployer l'app
databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app -p dbxlab

# 11. Afficher les 20 dernières lignes des logs de l'app
databricks apps logs dbxlab-m05-app -p dbxlab | tail -20
```

Les commandes :
```bash
# 12. Arrêter l'app, facturée tant qu'elle tourne
databricks apps stop dbxlab-m05-app -p dbxlab
```

## Apps : ressources déclarées

Retour à la partie : [Une app ne lit que ce qu'on lui a confié](#une-app-ne-lit-que-ce-quon-lui-a-confié).

- Le Lab réutilise l'app `dbxlab-m05-app` du Lab précédent.
- La commande n°14 épingle la dernière version du SDK publiée sur PyPI le jour de l'exécution : elle peut différer de celle de l'article.
- Après la commande n°21, ouvrez l'URL de l'app : une erreur de droits est attendue. Poursuivez ensuite avec la commande n°22, puis rechargez la page après la commande n°23.
- Terminez par la commande n°24, qui arrête l'app.

Les commandes :
```bash
# 13. Créer le répertoire app2
mkdir app2

# 14. Créer le fichier requirements.txt avec la dernière version du SDK publiée sur PyPI
SDK=$(curl -s https://pypi.org/pypi/databricks-sdk/json | jq -r .info.version) && echo "databricks-sdk==$SDK" > app2/requirements.txt

# 15. Afficher le fichier requirements.txt
cat app2/requirements.txt

# 16. Créer le fichier app.yaml, qui expose l'identifiant du warehouse
cat > app2/app.yaml <<EOF
command: ['python', 'app.py']
env:
  - name: DATABRICKS_WAREHOUSE_ID
    valueFrom: sql-warehouse
EOF

# 17. Créer le script Python app.py
cat > app2/app.py <<'EOF'
# app.py : lit une table avec le service principal de l'app
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from databricks.sdk import WorkspaceClient

# Identifiants injectés par la plateforme
w = WorkspaceClient()
SQL = "SELECT region, COUNT(*) AS n FROM dbxlab.m05.magasins GROUP BY region ORDER BY region"

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            r = w.statement_execution.execute_statement(
                warehouse_id=os.environ["DATABRICKS_WAREHOUSE_ID"], statement=SQL, wait_timeout="30s")
            body = f"user={w.current_user.me().user_name}\nstate={r.status.state}\n"
            body += str(r.result.data_array if r.result else r.status.error)
        except Exception as e:
            # Afficher l'erreur telle quelle, sans pile d'appels
            body = f"error: {e}"
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.end_headers()
        self.wfile.write(body.encode())

HTTPServer(("0.0.0.0", int(os.environ["DATABRICKS_APP_PORT"])), Handler).serve_forever()
EOF

# 18. Déclarer le warehouse comme ressource de l'app
databricks apps create-update dbxlab-m05-app -p dbxlab --json '{"update_mask": "resources", "app": {"resources": [
  {"name": "sql-warehouse", "sql_warehouse": {"id": "'"$DBXLAB_WAREHOUSE_ID"'", "permission": "CAN_USE"}}]}}'

# 19. Importer le répertoire app2 dans le répertoire partagé du workspace
databricks workspace import-dir app2 /Workspace/Shared/dbxlab/m05/app2 --overwrite -p dbxlab

# 20. Démarrer l'app
databricks apps start dbxlab-m05-app -p dbxlab

# 21. Déployer l'app à partir du répertoire app2
databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app2 -p dbxlab
```

Les commandes :
```bash
# 22. Déclarer le warehouse et la table magasins comme ressources de l'app
databricks apps create-update dbxlab-m05-app -p dbxlab --json '{"update_mask": "resources", "app": {"resources": [
  {"name": "sql-warehouse", "sql_warehouse": {"id": "'"$DBXLAB_WAREHOUSE_ID"'", "permission": "CAN_USE"}},
  {"name": "table", "uc_securable": {"securable_full_name": "dbxlab.m05.magasins",
                                     "securable_type": "TABLE", "permission": "SELECT"}}]}}'

# 23. Redéployer l'app
databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app2 -p dbxlab
```

Les commandes :
```bash
# 24. Arrêter l'app, facturée tant qu'elle tourne
databricks apps stop dbxlab-m05-app -p dbxlab
```
