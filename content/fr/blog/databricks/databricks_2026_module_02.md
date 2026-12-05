---
Categories : ["Databricks"]
Tags : ["Databricks"]
series : ["Databricks 2026"]
series_order : 3
title : "Databricks 2026 : l'essentiel - Module n°02 - Le stockage"
date : 2027-01-04
draft : false
toc: true
---

Nous allons faire le point sur les évolutions concernant le stockage de la plateforme [Databricks](https://www.databricks.com/) à la fin de 2026 : ce que chaque format de table accepte des autres moteurs, la façon dont les données sont rangées et entretenues, le type `VARIANT`, les transactions multi-tables et la base opérationnelle Lakebase.

<!--more-->
Ce module n°02 s'appuie sur un workspace Premium sur AWS et propose des Labs à reproduire en autonomie.

_Note n°1 : Certains termes techniques resteront en anglais pour faciliter la compréhension._
_Note n°2 : Les articles ne visent pas l'exhaustivité, ils se concentrent sur ce que je trouve le plus intéressant._
_Note n°3 : Les informations se basent sur l'état de la plateforme Databricks à la fin du mois de novembre 2026._

# Introduction

Le fil conducteur de ce module est le **protocole** d'une table Delta : la liste des fonctions qu'un client doit prendre en charge pour lire ou écrire la table ([documentation officielle](https://docs.databricks.com/aws/en/delta/feature-compatibility)). Chaque fonction moderne (deletion vectors, column mapping, catalog commits, type widening, `VARIANT`) s'inscrit dans ce protocole. Un client qui ne prend pas en charge l'une d'elles ne lit plus la table. Activer une fonction est donc aussi une décision d'interopérabilité.

Le module suit le plan suivant :
- [**Formats ouverts**](#formats-ouverts--delta-iceberg-et-uniform) : Delta, Iceberg, UniForm et le catalogue REST Iceberg
- [**Disposition physique**](#disposition-physique--liquid-clustering-predictive-optimization-deletion-vectors) : liquid clustering, predictive optimization et deletion vectors
- [**Types modernes**](#types-modernes--variant) : le type `VARIANT` et son découpage en colonnes
- [**Transactions multi-tables**](#transactions-multi-tables) : plusieurs tables modifiées en une seule transaction
- [**Lakebase et LTAP**](#lakebase-et-ltap) : le Postgres géré par Databricks et ses synced tables

En fin d'article, une [annexe](#annexe--les-commandes-par-partie) regroupe les commandes, les requêtes et le code des Labs, pour pouvoir les copier plus facilement.

L'essentiel du module (statuts à fin novembre 2026, exemples exécutés en novembre 2026) :
- Le Runtime 18 LTS embarque Delta Lake 4.2.0, alors que Delta open source était déjà en 4.4.1.
- UniForm rend une table Delta lisible par les clients Iceberg, en lecture seule et avec un léger retard. En compatibilité Iceberg v2, la table renonce aux deletion vectors. Une table Iceberg managée accepte les écritures des moteurs externes, mais perd les contraintes et les colonnes générées.
- Le liquid clustering remplace le partitionnement et `ZORDER`. Predictive optimization, activée par défaut sur les tables managées, prend en charge leur maintenance, facturée sur le SKU serverless jobs.
- Les deletion vectors accélèrent `DELETE`, `UPDATE` et `MERGE`, mais "les clients qui ne les lisent pas perdent l'accès à la table".
- `VARIANT` stocke des données semi-structurées. Ses champs fréquents sont découpés en colonnes à l'écriture (shredding), sans action manuelle.
- Les transactions multi-tables sont GA. Elles exigent des tables avec catalog commits, n'acceptent ni DDL ni time travel, et ne détectent les conflits qu'au commit.
- LTAP désigne une architecture. Sur AWS, ce que l'on manipule reste une synced table, donc une copie, avec un retard.

# Lab : initialisation du module

## Le SQL warehouse du parcours

_Droits requis : utilisateur autorisé à modifier le warehouse._

Le module reprend le warehouse `dbxlab-wh`. Seul son tag `module` change : il devient `m02`, pour que la consommation du warehouse soit imputée à ce module. 
Le tag `project` est conservé.

Les commandes :
```bash
# 1. Définir le tag à poser
TAG_KEY="module"
TAG_VALUE="m02"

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
CREATE SCHEMA IF NOT EXISTS dbxlab.m02
  COMMENT 'dbxlab - module m02';
```

## Création du jeu de données

Le jeu de données compte quatre tables : `magasins` (40 lignes), `produits` (500), `clients` (200 000) et `ventes` (10 millions). 
Chaque module les recrée dans son propre schéma.

Les requêtes SQL :
```sql
-- 8. Créer le jeu de données
-- Table magasins
CREATE OR REPLACE TABLE dbxlab.m02.magasins AS
SELECT CAST(id AS INT) AS magasin_id,
       concat('Ville-', lpad(CAST(id AS STRING), 2, '0')) AS ville,
       element_at(array('IDF', 'Nord', 'Est', 'Ouest', 'Sud'),
                  -- tirage déterministe de la région
                  CAST(pmod(xxhash64(id, 'region'), 5) AS INT) + 1) AS region
FROM range(1, 41);

-- Table produits
CREATE OR REPLACE TABLE dbxlab.m02.produits AS
SELECT CAST(id AS INT) AS produit_id,
       concat('Produit-', lpad(CAST(id AS STRING), 3, '0')) AS libelle,
       element_at(array('Alimentaire', 'Boissons', 'Hygiène', 'Maison',
                        'Jardin', 'Textile', 'Jouets', 'High-tech'),
                  CAST(pmod(xxhash64(id, 'categorie'), 8) AS INT) + 1) AS categorie,
       -- prix de 5.00 à 199.99
       CAST(5 + pmod(xxhash64(id, 'prix'), 19500) / 100 AS DECIMAL(7,2)) AS prix_catalogue
FROM range(1, 501);

-- Table clients
CREATE OR REPLACE TABLE dbxlab.m02.clients AS
SELECT id AS client_id,
       -- 20 % de clients PRO
       IF(pmod(xxhash64(id, 'segment'), 10) < 2, 'PRO', 'PART') AS segment,
       date_add(DATE'2023-01-01', CAST(pmod(xxhash64(id, 'inscription'), 1400) AS INT)) AS date_inscription
FROM range(1, 200001);

-- Table ventes
CREATE OR REPLACE TABLE dbxlab.m02.ventes AS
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
JOIN dbxlab.m02.produits p ON v.produit_id = p.produit_id;

-- 9. Vérifier le contenu de la table ventes
SELECT COUNT(*) AS n, SUM(qte) AS qte, SUM(qte * prix_unit) AS brut,
       COUNT_IF(statut = 'VALIDEE') AS validees
FROM dbxlab.m02.ventes;
```

Résultat de la requête n°9 :

| n        | qte      | brut          | validees |
| -------- | -------- | ------------- | -------- |
| 10000000 | 30004662 | 3029895337.91 | 9197913  |


## Le client PyIceberg, sur le poste

Le Lab "Lire depuis le poste, comme un moteur externe" lit une table avec PyIceberg. Le client s'installe dans un projet uv dédié, avec des versions épinglées.

Les commandes :
```bash
# 10. Créer le répertoire du module et s'y placer
mkdir -p m02 && cd m02

# 11. Initialiser un projet uv minimal avec Python 3.12
uv init --bare --name dbxlab-m02 --python 3.12

# 12. Ajouter PyIceberg 0.10.0 avec PyArrow, puis pandas 3.1.1
uv add "pyiceberg[pyarrow]==0.10.0"
uv add "pandas==3.1.1"

# 13. Afficher la version de PyIceberg installée
uv run python -c "import pyiceberg; print(pyiceberg.__version__)"
```

Résultat de la commande n°13 :
```console
$ uv run python -c "import pyiceberg; print(pyiceberg.__version__)"
0.10.0
```

# Formats ouverts : Delta, Iceberg et UniForm

## Présentation

**Runtime LTS.** Le Runtime 18 LTS est "powered by Apache Spark 4.1.0" et embarque Delta Lake 4.2.0 ([notes de version du Runtime 18](https://docs.databricks.com/aws/en/release-notes/runtime/18)).

**Iceberg dans Unity Catalog.** Les tables Iceberg managées par Unity Catalog, les tables Iceberg étrangères et les fonctions Iceberg v3 sont GA depuis le 2026-05-21 ([notes de version de mai 2026](https://docs.databricks.com/aws/en/release-notes/product/2026/may)). 
Deux cas existent :
- une table Iceberg créée dans Unity Catalog est une table Iceberg managée (*managed Iceberg table*)
- une table étrangère (*foreign table*), déclarée dans AWS Glue, un metastore Hive ou Snowflake Horizon, est en lecture seule dans Databricks

Les tables managées s'ouvrent aux autres moteurs par l'**Iceberg REST Catalog API**, qui leur fournit des identifiants temporaires d'accès au stockage (*credential vending*) ([documentation officielle](https://docs.databricks.com/aws/en/iceberg/)).

**UniForm** fait l'inverse : il garde Delta comme format d'écriture et génère, à côté du journal Delta, des métadonnées Iceberg qui pointent vers les mêmes fichiers Parquet. 
Il s'active par trois propriétés de table :
- `delta.columnMapping.mode = 'id'`, recommandé "for compatibility purposes"
- `delta.enableIcebergCompatV2 = 'true'` 
- `delta.universalFormat.enabledFormats = 'iceberg'`

La génération est **asynchrone** : elle se déclenche après chaque commit Delta, sur le calcul qui a écrit. Les champs `converted_delta_version` et `converted_delta_timestamp`, dans la section `Delta Uniform Iceberg` de `DESCRIBE EXTENDED`, indiquent la dernière version Delta convertie ([documentation officielle](https://docs.databricks.com/aws/en/delta/uniform)).

**L'accès externe** passe par l'endpoint REST `/api/2.1/unity-catalog/iceberg-rest`, avec un jeton personnel ou OAuth. 
Deux conditions s'ajoutent : l'accès aux données externes (`External data access`) doit être activé sur le metastore, et le client doit avoir le privilège `EXTERNAL USE SCHEMA` sur le schéma. Un client externe peut écrire dans une table Iceberg managée, mais seulement lire une table Delta avec UniForm ([documentation officielle](https://docs.databricks.com/aws/en/external-access/iceberg)).

## Points d'attention

**UniForm se paie en fonctions.** Les clients Iceberg sont en lecture seule. La documentation précise : "You cannot enable deletion vectors on a table with Iceberg reads enabled". Une table UniForm en compatibilité v2 renonce donc aux deletion vectors, et avec eux aux `MERGE` rapides. La table doit être utilisée par son nom pour que les métadonnées Iceberg soient générées : évitez l'accès par chemin ([documentation officielle](https://docs.databricks.com/aws/en/delta/uniform)).

**UniForm a un temps de retard.** La génération étant asynchrone, une lecture Iceberg faite juste après un commit peut encore voir l'état précédent de la table. La documentation prévient que les versions Delta et Iceberg ne sont pas garanties alignées. 
Le Lab "UniForm : la version Iceberg suit la version Delta" compare la dernière version Delta et la dernière version convertie.

**Iceberg managé se paie en modèle.** Les fonctions Delta (colonnes générées, contraintes, collation) n'existent pas sur une table Iceberg managée. Le partitionnement par expression (`years()`, `bucket()`, etc.) n'est pas pris en charge. 
Enfin, une table Iceberg managée ne peut être créée que si predictive optimization est activée ([documentation officielle](https://docs.databricks.com/aws/en/iceberg/)).


## Lab

### UniForm : la version Iceberg suit la version Delta

**Démarche** : une table Delta est créée avec UniForm, à partir d'un million de ventes, et `DESCRIBE EXTENDED` montre la version Delta déjà convertie en Iceberg. 
Une insertion crée ensuite une nouvelle version Delta, que l'historique confirme. 
Un second `DESCRIBE EXTENDED` indique si la conversion a suivi. 
Les deletion vectors sont désactivés explicitement à la création, au cas où un réglage du workspace les activerait d'office.

La création de la table avec UniForm, puis sa description :
```sql
-- 1. Créer la table ventes_uniform avec UniForm
-- - columnMapping.mode id : recommandé pour la compatibilité
-- - enableIcebergCompatV2 : compatibilité Iceberg v2
-- - universalFormat.enabledFormats : génère les métadonnées Iceberg
-- - enableDeletionVectors false : incompatible avec les lectures Iceberg
CREATE TABLE dbxlab.m02.ventes_uniform
TBLPROPERTIES (
  'delta.columnMapping.mode' = 'id',
  'delta.enableIcebergCompatV2' = 'true',
  'delta.universalFormat.enabledFormats' = 'iceberg',
  'delta.enableDeletionVectors' = 'false'
) AS SELECT * FROM dbxlab.m02.ventes WHERE id < 1000000;

-- 2. Décrire la table (section Delta Uniform Iceberg : Converted delta version)
DESCRIBE EXTENDED dbxlab.m02.ventes_uniform;
```

Résultat de la requête n°2 :

| col_name                     | data_type                                                                                                                                                                              | comment |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| # Delta Uniform Iceberg      |                                                                                                                                                                                        |         |
| Metadata location            | s3://iac-999999999999-lab-socle-db-storage/unity-catalog/__unitystorage/catalogs/.../tables/.../metadata/00000-dd69fb0a-bf81-40f0-8fd4-9c871b667f48.metadata.json                      |         |
| Converted delta version      | 0                                                                                                                                                                                      |         |
| Converted delta timestamp    | 2026-11-24T15:05:14.825298880Z                                                                                                                                                         |         |
|                              |                                                                                                                                                                                        |         |
| # Detailed Table Information |                                                                                                                                                                                        |         |
| Catalog                      | dbxlab                                                                                                                                                                                 |         |
| Database                     | m02                                                                                                                                                                                    |         |
| Table                        | ventes_uniform                                                                                                                                                                         |         |
| Type                         | MANAGED                                                                                                                                                                                |         |
| Provider                     | delta                                                                                                                                                                                  |         |
| Is_managed_location          | true                                                                                                                                                                                   |         |
| Predictive Optimization      | ENABLE (inherited from METASTORE metastore_aws_eu_west_1)                                                                                                                              |         |
| Table Properties             | [...,delta.enableDeletionVectors=false,delta.enableIcebergCompatV2=true,delta.enableRowTracking=true,delta.feature.icebergCompatV2=supported,delta.parquet.compression.codec=zstd,...] |         |

L'insertion de 1 000 ventes :
```sql
-- 3. Insérer 1 000 ventes
INSERT INTO dbxlab.m02.ventes_uniform SELECT * FROM dbxlab.m02.ventes WHERE id BETWEEN 1000000 AND 1000999;
```

Résultat de la requête n°3 :

| num_affected_rows | num_inserted_rows |
| ----------------- | ----------------- |
| 1000              | 1000              |

L'historique après l'insertion :
```sql
-- 4. Lire l'historique : version Delta après l'insertion
DESCRIBE HISTORY dbxlab.m02.ventes_uniform;
```

Résultat de la requête n°4 :

| version | operation              | operationParameters                                                                                                                                                                                                                                                                                    | operationMetrics                                                      |
| ------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| 1       | WRITE                  | {"mode":"Append","statsOnLoad":"true","partitionBy":"[]"}                                                                                                                                                                                                                                              | {"numFiles":"1","numOutputRows":"1000","numOutputBytes":"17924"}      |
| 0       | CREATE TABLE AS SELECT | {...,"isManaged":"true","properties":"{\"delta.parquet.compression.codec\":\"zstd\",\"delta.enableIcebergCompatV2\":\"true\",\"databricks.internal.autoUpgrades.delta.enableRowTracking\":\"true\",\"delta.universalFormat.enabledFormats\":\"iceberg\",\"delta.enableDeletionVectors\":\"false\",...} | {"numFiles":"1","numOutputRows":"1000000","numOutputBytes":"9192422"} |

La seconde description de la table :
```sql
-- 5. Décrire à nouveau la table
DESCRIBE EXTENDED dbxlab.m02.ventes_uniform;
```

Résultat de la requête n°5 :

| col_name                     | data_type                                                                                                                                                                              | comment |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| # Delta Uniform Iceberg      |                                                                                                                                                                                        |         |
| Metadata location            | s3://iac-999999999999-lab-socle-db-storage/unity-catalog/__unitystorage/catalogs/.../tables/.../metadata/00001-954f51b0-a353-460b-bd5b-78ae6ec34373.metadata.json                      |         |
| Converted delta version      | 1                                                                                                                                                                                      |         |
| Converted delta timestamp    | 2026-11-24T15:10:11.290658470Z                                                                                                                                                         |         |
|                              |                                                                                                                                                                                        |         |
| # Detailed Table Information |                                                                                                                                                                                        |         |
| Catalog                      | dbxlab                                                                                                                                                                                 |         |
| Database                     | m02                                                                                                                                                                                    |         |
| Table                        | ventes_uniform                                                                                                                                                                         |         |
| Type                         | MANAGED                                                                                                                                                                                |         |
| Provider                     | delta                                                                                                                                                                                  |         |
| Is_managed_location          | true                                                                                                                                                                                   |         |
| Predictive Optimization      | ENABLE (inherited from METASTORE metastore_aws_eu_west_1)                                                                                                                              |         |
| Table Properties             | [...,delta.enableDeletionVectors=false,delta.enableIcebergCompatV2=true,delta.enableRowTracking=true,delta.feature.icebergCompatV2=supported,delta.parquet.compression.codec=zstd,...] |         |

Lecture du résultat :
- Juste après la création, la version Delta 0 est déjà convertie (`Converted delta version` à 0) et un premier fichier de métadonnées Iceberg existe (`00000-….metadata.json`).
- L'insertion crée la version Delta 1 (`WRITE`, 1 000 lignes). Au second `DESCRIBE EXTENDED`, la conversion l'a rattrapée : `Converted delta version` passe à 1, avec un nouveau fichier de métadonnées (`00001-….metadata.json`). Aucun retard n'est visible ici, car la description a été lue après la fin de la génération.
- `Converted delta timestamp` est l'horodatage du commit Delta converti, pas celui de la conversion : ce champ ne mesure donc pas le retard. Seule une comparaison entre `Converted delta version` et la dernière version de l'historique, lue juste après le commit, peut le montrer.
- Predictive optimization est active sur la table, héritée du metastore (`ENABLE (inherited from METASTORE …)`).

### Ce que chaque format refuse

**Démarche** : une table Iceberg managée est créée sans deletion vectors ni row tracking, et sa description confirme le format. Trois opérations sont ensuite tentées, et toutes sont refusées : une table Iceberg avec une colonne générée, une contrainte `CHECK` sur la table Iceberg, puis l'activation des deletion vectors sur cette même table.

La création de la table Iceberg managée, puis sa description :
```sql
-- 6. Créer la table Iceberg managée ventes_ice, clusterisée par date_vente
CREATE TABLE dbxlab.m02.ventes_ice USING ICEBERG CLUSTER BY (date_vente)
TBLPROPERTIES (
  'delta.enableDeletionVectors' = 'false',
  'delta.enableRowTracking' = 'false'
)
AS SELECT * FROM dbxlab.m02.ventes WHERE id < 1000000;

-- 7. Décrire la table ventes_ice (Provider : iceberg attendu)
DESCRIBE EXTENDED dbxlab.m02.ventes_ice;
```

Résultat de la requête n°7 :

| col_name                     | data_type                                                                                                                     | comment |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------- |
| # Clustering Information     |                                                                                                                               |         |
| # col_name                   | data_type                                                                                                                     | comment |
| date_vente                   | date                                                                                                                          | null    |
|                              |                                                                                                                               |         |
| # Detailed Table Information |                                                                                                                               |         |
| Catalog                      | dbxlab                                                                                                                        |         |
| Database                     | m02                                                                                                                           |         |
| Table                        | ventes_ice                                                                                                                    |         |
| Statistics                   | 9277728 bytes, 1000000 rows                                                                                                   |         |
| Type                         | MANAGED                                                                                                                       |         |
| Location                     | s3://iac-999999999999-lab-socle-db-storage/unity-catalog/__unitystorage/catalogs/.../tables/...                               |         |
| Provider                     | iceberg                                                                                                                       |         |
| Is_managed_location          | true                                                                                                                          |         |
| Predictive Optimization      | ENABLE (inherited from METASTORE metastore_aws_eu_west_1)                                                                     |         |
| Table Properties             | [clusteringColumns=[["date_vente"]],gc.enabled=false,iceberg.enableDeletionVectors=false,iceberg.enableRowTracking=false,...] |         |

La création d'une table Iceberg avec une colonne générée :
```sql
-- 8. Créer une table Iceberg avec une colonne générée (refus attendu)
CREATE TABLE dbxlab.m02.ice_genere (a INT, b INT GENERATED ALWAYS AS (a * 2)) USING ICEBERG;
```

Résultat de la requête n°8 :
```text
[DELTA_ICEBERG_WRITER_COMPAT_VIOLATION.INCOMPATIBLE_TABLE_FEATURE] The validation of IcebergWriterCompatV1 has failed. IcebergWriterCompatV1 is incompatible with feature generatedColumns.
```

L'ajout d'une contrainte `CHECK` :
```sql
-- 9. Ajouter une contrainte CHECK (refus attendu)
ALTER TABLE dbxlab.m02.ventes_ice ADD CONSTRAINT qte_positive CHECK (qte > 0);
```

Résultat de la requête n°9 :
```text
[DELTA_ICEBERG_WRITER_COMPAT_VIOLATION.INCOMPATIBLE_TABLE_FEATURE] The validation of IcebergWriterCompatV1 has failed. IcebergWriterCompatV1 is incompatible with feature checkConstraints.
```

L'activation des deletion vectors :
```sql
-- 10. Activer les deletion vectors (refus attendu)
ALTER TABLE dbxlab.m02.ventes_ice SET TBLPROPERTIES ('delta.enableDeletionVectors' = 'true');
```

Résultat de la requête n°10 :
```text
[DELTA_ICEBERG_COMPAT_VIOLATION.WRONG_REQUIRED_TABLE_PROPERTY] The validation of IcebergCompatV3 has failed. IcebergCompatV3 requires table property 'delta.enableRowTracking' to be set to 'true'. Current value: 'false'.
```

Lecture du résultat :
- La table est bien une table Iceberg managée (`Provider` à `iceberg`, `Type` à `MANAGED`), clusterisée par `date_vente`. Les propriétés `delta.*` passées à la création sont stockées sous les noms `iceberg.enableDeletionVectors=false` et `iceberg.enableRowTracking=false`. Predictive optimization est active, héritée du metastore, comme l'exige une table Iceberg managée.
- La colonne générée est refusée à la création : `IcebergWriterCompatV1 is incompatible with feature generatedColumns`.
- La contrainte `CHECK` est refusée pour la même raison que la colonne générée : `IcebergWriterCompatV1 is incompatible with feature checkConstraints`. Les contraintes sont une fonction Delta, absente d'Iceberg.
- L'activation des deletion vectors est refusée pour une raison inattendue. Le message indique que la validation d'`IcebergCompatV3` exige `delta.enableRowTracking = true`, alors que le row tracking a été désactivé à la création. Les deletion vectors passent donc par Iceberg v3, qui exige lui-même le row tracking. Le Lab suivant montre que la table est restée en `format-version 2`.

### Lire depuis le poste, comme un moteur externe

**Démarche** : l'accès aux données externes est d'abord activé sur le metastore. Sa valeur initiale est à noter : le nettoyage la remet à `false`, et une valeur initiale `true` est à rétablir à la main. 
Depuis le poste, un script PyIceberg liste ensuite les tables du schéma par le catalogue REST Iceberg, puis lit les tables `ventes_uniform` et `ventes_ice`. Le script est lancé une première fois sans le privilège `EXTERNAL USE SCHEMA`, puis une seconde fois après l'avoir accordé.

#### Activation de l'accès externe sur le metastore

L'option `External data access` est désactivée par défaut ([documentation officielle](https://docs.databricks.com/aws/en/external-access/admin)). Elle se lit et se modifie par le champ `external_access_enabled` du metastore.

La lecture de l'état de l'accès externe sur le metastore :
```bash
# 11. Lire l'état de l'accès externe sur le metastore
databricks metastores summary -p dbxlab -o json | jq '{metastore_id, region, external_access_enabled}'
```

Résultat de la commande n°11 :
```console
$ databricks metastores summary -p dbxlab -o json | jq '{metastore_id, region, external_access_enabled}'
{
  "metastore_id": "f1111111-xxxx-xxxx-xxxx-111111111111",
  "region": "eu-west-1",
  "external_access_enabled": false
}
```

La récupération de l'identifiant du metastore :
```bash
# 12. Récupérer l'identifiant du metastore
MTS_ID=$(databricks metastores summary -p dbxlab -o json | jq -r '.metastore_id')

# 13. Vérifier la variable
echo $MTS_ID
```

Résultat de la commande n°13 :
```console
$ echo $MTS_ID
f1111111-xxxx-xxxx-xxxx-111111111111
```

L'activation de l'accès externe :
```bash
# 14. Activer l'accès externe sur le metastore
databricks metastores update $MTS_ID -p dbxlab --json '{"external_access_enabled": true}'
```

Résultat de la commande n°14 :
```console
$ databricks metastores update $MTS_ID -p dbxlab --json '{"external_access_enabled": true}'
{
  "cloud": "aws",
  "created_at": 1768903288418,
  "created_by": "12222222-xxxx-xxxx-xxxx-222222222222",
  "delta_sharing_recipient_token_lifetime_in_seconds": 10000000,
  "delta_sharing_scope": "INTERNAL",
  "external_access_enabled": true,
  "global_metastore_id": "aws:eu-west-1:f1111111-xxxx-xxxx-xxxx-111111111111",
  "metastore_id": "f1111111-xxxx-xxxx-xxxx-111111111111",
  "name": "metastore_aws_eu_west_1",
  "owner": "admins",
  "privilege_model_version": "1.0",
  "region": "eu-west-1",
  "storage_root": "s3://iac-999999999999-global-db-metastore/unity-catalog/f1111111-xxxx-xxxx-xxxx-111111111111",
  "updated_at": 1795344109390,
  "updated_by": "lab.admin@dbxlab.fr"
}
```

L'accès externe était désactivé (`false`) ; il passe à `true`.

#### Lecture depuis le poste, sans le privilège

Le script utilise le projet uv créé à l'initialisation. 
L'hôte et un jeton OAuth viennent du profil de la CLI et restent dans des variables du shell. 
Le jeton expire au bout d'une heure : il faut relancer la commande n°16 au-delà.

Les commandes :
```bash
# 15. Se placer dans le répertoire m02 (depuis le répertoire parent)
cd m02

# 16. Récupérer l'hôte du workspace et un jeton OAuth (variables DBX_*)
export DBX_HOST=$(databricks auth env --profile dbxlab | jq -r .env.DATABRICKS_HOST)
export DBX_TOKEN=$(databricks auth token -p dbxlab | jq -r .access_token)

# 17. Créer le script Python read_iceberg.py
cat > read_iceberg.py <<'EOF'
import os
from pyiceberg.catalog.rest import RestCatalog

catalog = RestCatalog(
    "dbxlab",
    # endpoint REST Iceberg d'Unity Catalog
    uri=f"{os.environ['DBX_HOST']}/api/2.1/unity-catalog/iceberg-rest",
    # nom du catalogue Unity Catalog
    warehouse="dbxlab",
    # jeton OAuth issu du profil de la CLI
    token=os.environ["DBX_TOKEN"],
)
print(catalog.list_tables("m02"))
for name in ("m02.ventes_uniform", "m02.ventes_ice"):
    t = catalog.load_table(name)
    print(name, "format-version", t.metadata.format_version, "snapshot", t.current_snapshot().snapshot_id)
    try:
        # lecture S3 avec les identifiants temporaires fournis par le catalogue
        print(t.scan(limit=5).to_arrow().to_pandas())
    except Exception as e:
        # un refus d'accès au stockage est aussi un résultat
        print("read refused:", type(e).__name__, str(e)[:200])
EOF

# 18. Exécuter le script
uv run python read_iceberg.py
```

Résultat de la commande n°18 (sans le privilège `EXTERNAL USE SCHEMA`) :
```console
$ uv run python read_iceberg.py
[('m02', 'clients'), ('m02', 'magasins'), ('m02', 'produits'), ('m02', 'ventes'), ('m02', 'ventes_geo'), ('m02', 'ventes_ice'), ('m02', 'ventes_uniform')]
m02.ventes_uniform format-version 2 snapshot 7405676335181099274
read refused: OSError When reading information for key 'unity-catalog/__unitystorage/catalogs/26dfc7f6-9e40-4d85-9d12-fd52e180179e/tables/b30b4062-279d-4de2-8ab0-fa17eed41cc4/metadata/snap-7405676335181099274-1-673bb65b-0a
m02.ventes_ice format-version 2 snapshot 2984788285077827436
read refused: OSError When reading information for key 'unity-catalog/__unitystorage/catalogs/26dfc7f6-9e40-4d85-9d12-fd52e180179e/tables/ef179dfd-3e38-4353-85d4-c1b2415e282f/_iceberg/metadata/snap-2984788285077827436-1-5c

```

#### Lecture depuis le poste, avec le privilège

Le privilège `EXTERNAL USE SCHEMA` doit être accordé explicitement, même au propriétaire du schéma.

La requête SQL :
```sql
-- 19. Accorder le privilège EXTERNAL USE SCHEMA sur le schéma du module à l'utilisateur
GRANT EXTERNAL USE SCHEMA ON SCHEMA dbxlab.m02 TO `lab.admin@dbxlab.fr`;
```

La commande :
```bash
# 20. Relancer le script
uv run python read_iceberg.py
```

Résultat de la commande n°20 (avec le privilège `EXTERNAL USE SCHEMA`) :
```console
$ uv run python read_iceberg.py
[('m02', 'clients'), ('m02', 'magasins'), ('m02', 'produits'), ('m02', 'ventes'), ('m02', 'ventes_geo'), ('m02', 'ventes_ice'), ('m02', 'ventes_uniform')]
m02.ventes_uniform format-version 2 snapshot 7405676335181099274
        id  date_vente  client_id  produit_id  magasin_id  qte prix_unit taux_remise   statut
0  1000000  2025-07-06      37429         243           7    2    134.12        0.00  VALIDEE
1  1000001  2026-06-25      23872         153          23    4    111.89        0.00  VALIDEE
2  1000002  2026-01-22      61899         396          32    5     75.51        0.00  VALIDEE
3  1000003  2025-04-19      91123         153          31    3    111.89        0.00  VALIDEE
4  1000004  2025-02-28      42294         330          10    2     85.56        0.00  VALIDEE
m02.ventes_ice format-version 2 snapshot 2984788285077827436
     id  date_vente  client_id  produit_id  magasin_id  qte prix_unit taux_remise   statut
0  3314  2026-07-30      58252         425          26    3    172.57        0.00  VALIDEE
1  3377  2026-07-30      17775         258          21    4     33.32        0.00  VALIDEE
2  3553  2026-07-30     185100         357          12    5     50.17        0.00  VALIDEE
3  3599  2026-07-30      31616         261          27    3    105.20        0.00  VALIDEE
4  4320  2026-07-30      31912         390           9    2     70.46        0.00  VALIDEE
```

Lecture du résultat :
- Sans le privilège, le catalogue REST répond quand même : il liste les tables du schéma et renvoie la version de format et le snapshot courant de chaque table. La lecture des fichiers échoue ensuite (`OSError`) dès le premier fichier `snap-…` lu sur S3.
- Avec le privilège, les deux tables se lisent depuis le poste, sans calcul Databricks : la table Delta avec UniForm comme la table Iceberg managée.
- Les deux tables sont vues en `format-version 2` par PyIceberg. La table `ventes_ice`, créée sans row tracking, est donc bien restée en Iceberg v2.
- Les cinq premières lignes de `ventes_uniform` sont les ventes insérées par la requête n°3 (identifiants à partir de 1 000 000). Celles de `ventes_ice` partagent la même date, `2026-07-30`, ce qui est cohérent avec le clustering par `date_vente`.

### Le protocole de chaque table

**Démarche** : la version du moteur qui répond est d'abord relevée. `DESCRIBE DETAIL` montre ensuite, pour chacune des trois tables créées (`ventes`, `ventes_uniform`, `ventes_ice`), ce qu'un lecteur doit prendre en charge pour l'ouvrir : `minReaderVersion`, `minWriterVersion` et la liste `tableFeatures`.

La version du moteur qui répond :
```sql
-- 21. Lire la version du moteur qui répond (Runtime ou DBSQL)
SELECT current_version() AS v;
```

Résultat de la requête n°21 :

| v                                                  |
| -------------------------------------------------- |
| {"dbr_version":null,"dbsql_version":"2026.46",...} |

Le protocole de la table `ventes` :
```sql
-- 22. Lire le protocole de la table ventes (minReaderVersion, minWriterVersion, tableFeatures)
DESCRIBE DETAIL dbxlab.m02.ventes;
```

Résultat de la requête n°22 :

| format | id                                   | name              | description | location                                                                                        | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                   | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                | statistics                                                   | clusterByAuto |
| ------ | ------------------------------------ | ----------------- | ----------- | ----------------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------- |
| delta  | ca61f8f0-7897-48e7-8182-d7026d32e2bf | dbxlab.m02.ventes | null        | s3://iac-999999999999-lab-socle-db-storage/unity-catalog/__unitystorage/catalogs/.../tables/... | 2026-11-22T10:31:04.161Z | 2026-11-22T10:31:13.000Z | []               | []                | 8        | 898236093   | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"true","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","clustering","deletionVectors","domainMetadata","inCommitTimestamp","invariants","rowTracking","v2Checkpoint"] | {"numRowsDeletedByDeletionVectors":0,"numDeletionVectors":0} | true          |

Le protocole de la table `ventes_uniform` :
```sql
-- 23. Lire le protocole de la table ventes_uniform (columnMapping et icebergCompatV2 attendus)
DESCRIBE DETAIL dbxlab.m02.ventes_uniform;
```

Résultat de la requête n°23 :

| format | id                                   | name                      | description | location                                                                                        | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                                                                  | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                   | statistics | clusterByAuto |
| ------ | ------------------------------------ | ------------------------- | ----------- | ----------------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------- |
| delta  | 91bee845-a2f2-4112-ae94-748dda9d99c8 | dbxlab.m02.ventes_uniform | null        | s3://iac-999999999999-lab-socle-db-storage/unity-catalog/__unitystorage/catalogs/.../tables/... | 2026-11-24T15:12:45.327Z | 2026-11-24T15:13:10.000Z | []               | []                | 2        | 9210346     | {"delta.parquet.compression.codec":"zstd","delta.enableIcebergCompatV2":"true","delta.universalFormat.enabledFormats":"iceberg","delta.enableDeletionVectors":"false","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","columnMapping","domainMetadata","icebergCompatV2","inCommitTimestamp","invariants","rowTracking","v2Checkpoint"] | {}         | false         |

Le protocole de la table `ventes_ice` :
```sql
-- 24. Lire le protocole de la table ventes_ice
DESCRIBE DETAIL dbxlab.m02.ventes_ice;
```

Résultat de la requête n°24 :

| format  | id                                   | name                  | description | location                                                                                        | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                      | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                                                                                                                             | statistics | clusterByAuto |
| ------- | ------------------------------------ | --------------------- | ----------- | ----------------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------- |
| iceberg | 99115e4b-29d0-46b1-9dcb-62892d673b32 | dbxlab.m02.ventes_ice | null        | s3://iac-999999999999-lab-socle-db-storage/unity-catalog/__unitystorage/catalogs/.../tables/... | 2026-11-22T10:37:54.024Z | 2026-11-22T10:39:47.000Z | []               | ["date_vente"]    | 1        | 9277728     | {"write.parquet.compression-codec":"zstd","iceberg.enableDeletionVectors":"false","gc.enabled":"false","iceberg.enableRowTracking":"false",...} | 3                | 7                | ["appendOnly","catalogManaged","clustering","columnMapping","domainMetadata","icebergCompatV2","icebergWriterCompatV1","inCommitTimestamp","invariants","rowTracking","timestampNtz","typeWidening","v2Checkpoint","vacuumProtocolCheck"] | {}         | false         |

Lecture du résultat :
- Les requêtes ont été exécutées sur le SQL warehouse : `dbsql_version` vaut `2026.46`.
- C'est la liste `tableFeatures` qui dit ce qu'un client doit prendre en charge.
- `ventes`, créée à l'initialisation sans aucune option, porte déjà huit fonctions, dont `deletionVectors`, `rowTracking` et `v2Checkpoint`. Les deletion vectors y sont activés (`delta.enableDeletionVectors` à `true`) sans avoir été demandés. 
- `ventes_uniform` a aussi huit fonctions : `columnMapping` et `icebergCompatV2`, demandés à sa création, y remplacent `clustering` et `deletionVectors`.
- `ventes_ice` est déclarée au format `iceberg`, mais `DESCRIBE DETAIL` lui attribue aussi un protocole Delta, avec la liste la plus longue (14 fonctions), dont `catalogManaged`, `icebergCompatV2`, `icebergWriterCompatV1` et `typeWidening`. La fonction `rowTracking` y figure, alors que la propriété `iceberg.enableRowTracking` vaut `false` : la fonction est prise en charge par le protocole, sans être activée.

# Disposition physique : liquid clustering, predictive optimization, deletion vectors

## Présentation

**Liquid clustering.** Selon la documentation, le liquid clustering "replaces table partitioning and `ZORDER`". Il se déclare de trois façons :
- `CLUSTER BY (col)`, avec quatre clés au plus
- `CLUSTER BY AUTO`, qui laisse Databricks choisir les clés
- `CLUSTER BY NONE`, qui le désactive

Les données ne sont clusterisées à l'écriture qu'au-delà d'un seuil : 64 Mo pour une clé sur une table managée Unity Catalog, 256 Mo sur une autre table Delta. 
Le reste est clusterisé par `OPTIMIZE`, de façon incrémentale. Changer de clés ne réécrit pas les données existantes : il faut lancer `OPTIMIZE … FULL`. 
À partir du Runtime 18.1, une table partitionnée se convertit par `ALTER TABLE … REPLACE PARTITIONED BY WITH CLUSTER BY (…)`.

**Predictive optimization.** Elle lance d'elle-même `OPTIMIZE` (sans `ZORDER`), `VACUUM` (rétention de 7 jours par défaut), `ANALYZE`, et `REFRESH INDEX` pour les index de recherche plein texte. Elle est "enabled by default" dans les régions qui la prennent en charge, mais seulement pour les tables managées Unity Catalog, Delta ou Iceberg : ni les tables externes, ni les tables reçues par OpenSharing. 
Son état se lit par `DESCRIBE (CATALOG | SCHEMA | TABLE) EXTENDED`, et son historique dans la table système `system.storage.predictive_optimization_operations_history`. Ses opérations tournent sur du calcul serverless, facturé en **SKU serverless jobs** ([documentation officielle](https://docs.databricks.com/aws/en/optimizations/predictive-optimization)).

**Deletion vectors.** Un `DELETE`, un `UPDATE` ou un `MERGE` marque les lignes touchées dans les métadonnées, au lieu de réécrire le fichier Parquet. Les lectures appliquent ces marques. La réécriture physique vient plus tard, par `OPTIMIZE` ou `REORG TABLE … APPLY (PURGE)`. 
Sur une table Delta, ils s'activent par `delta.enableDeletionVectors`. Un réglage du workspace peut aussi les activer sur toutes les nouvelles tables, et la documentation précise : "Default settings vary by region". 
Toutes les tables Iceberg v3 les incluent par défaut. 


**Cas d'usage.** Une table de faits de trois ans est partitionnée par jour : des milliers de petites partitions, alors que les requêtes filtrent surtout par client.
- **Avantages** : le liquid clustering supprime le choix figé d'une clé de partition, et predictive optimization compacte la table sans job planifié. Les deletion vectors accélèrent les effacements RGPD, à raison d'un `DELETE` par client.
- **Inconvénients** : un lecteur Delta ancien, hors Databricks, perd l'accès dès que la version du protocole augmente (dépendant de la compatibilité). La maintenance devient une ligne de facture différée. Sur une petite table, `CLUSTER BY AUTO` peut ne choisir aucune clé.
- **Recommandations** : Un `DELETE` avec deletion vectors ne retire pas les données des fichiers. Pour un effacement RGPD, il faut aussi `REORG TABLE … APPLY (PURGE)`, puis un `VACUUM` qui supprime les anciens fichiers.

## Points d'attention

**La maintenance autonome déplace le coût.** Predictive optimization retire une tâche à l'ingénieur, mais ajoute une ligne serverless jobs à la facture. Le moment de ses passages n'est pas maîtrisé. `CLUSTER BY AUTO` "might not select keys", par exemple sur une table trop petite ou peu interrogée. 
À partir du Runtime 18 LTS, la raison d'une opération non exécutée se lit par `DESCRIBE TABLE EXTENDED … AS JSON` ou dans l'onglet `History` de Catalog Explorer, avec un délai qui peut atteindre 24 heures.

**Trop de clés ralentit.** Sur une table de moins de 10 To, multiplier les clés de clustering dégrade les filtres sur une seule colonne. Les clés doivent avoir des statistiques, calculées par défaut sur les 32 premières colonnes. Les types complexes (`STRUCT`, `MAP`, `ARRAY`) sont exclus, mais un champ de structure est accepté (`CLUSTER BY (struct_col.field)`) ([documentation officielle](https://docs.databricks.com/aws/en/delta/clustering)).

**Les fonctions de table relèvent le protocole.** Activer les deletion vectors ferme la table aux clients qui ne les lisent pas : en open source, il faut Delta 2.3.0 ou plus. Le retour arrière par `DROP FEATURE` est possible à partir du Runtime 16.4 LTS. 
Le type [widening](https://docs.databricks.com/aws/en/delta/type-widening) suit la même logique : passer une colonne `INT` en `BIGINT` "updates the table schema without rewriting the underlying data files". En contrepartie, les lecteurs doivent être en Runtime 15.4 LTS ou plus, et la table ne peut plus être partagée par OpenSharing avec un consommateur hors Databricks.

## Lab

### Du partitionnement au clustering

**Démarche** : une copie de la table `ventes` est partitionnée par jour. Une agrégation filtrée sur un client est exécutée une première fois. La table est ensuite convertie au liquid clustering, puis reclusterisée par `OPTIMIZE … FULL`. 
Sa description et son historique montrent la conversion, puis la même agrégation est relancée. Les lignes et les octets lus par chaque agrégation se lisent dans le profil de requête (*query profile*) de l'éditeur SQL.

La création de la table partitionnée, puis une première agrégation :
```sql
-- 1. Créer la table ventes_part, partitionnée par jour (669 jours, donc 669 partitions)
CREATE TABLE dbxlab.m02.ventes_part PARTITIONED BY (date_vente)
AS SELECT * FROM dbxlab.m02.ventes;

-- 2. Exécuter une agrégation filtrée sur un client
SELECT SUM(qte) FROM dbxlab.m02.ventes_part WHERE client_id = 4242;
```

Résultat de la requête n°2 :

| sum(qte) | 
| -------- |
| 158      |

Profil d'exécution de la requête n°2 :
- Rows read : 48
- Bytes read : 86.59 MB

Le passage au liquid clustering, puis le reclustering des données :
```sql
-- 3. Remplacer le partitionnement par le liquid clustering (Runtime 18.1 ou plus)
ALTER TABLE dbxlab.m02.ventes_part
  REPLACE PARTITIONED BY WITH CLUSTER BY (client_id, date_vente);

-- 4. Reclusteriser les données existantes
OPTIMIZE dbxlab.m02.ventes_part FULL;
```

Résultat de la requête n°4 :

| path                                                                                      | metrics                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| .../unity-catalog/__unitystorage/catalogs/.../tables/d0ef4269-f2a5-4df1-903d-99074c7c8c7b | {"numFilesAdded":2,"numFilesRemoved":669,"filesAdded":{"min":20877179,"max":58748673,"avg":39812926,"totalFiles":2,"totalSize":79625852},"filesRemoved":{"min":131456,"max":139354,"avg":135712.72944693573,"totalFiles":669,"totalSize":90791816},"partitionsOptimized":0,"zOrderStats":null,"clusteringStats":null,"numBins":0,"numBatches":1,"totalConsideredFiles":669,"totalFilesSkipped":0,"preserveInsertionOrder":false,"numFilesSkippedToReduceWriteAmplification":0,"numBytesSkippedToReduceWriteAmplification":0,"startTimeMs":1795965514501,"endTimeMs":1795965523283,"totalClusterParallelism":8,"totalScheduledTasks":2,"autoCompactParallelismStats":null,"deletionVectorStats":{"numDeletionVectorsRemoved":0,"numDeletionVectorRowsRemoved":0},"recompressionCodec":null,"numTableColumns":9,"numTableColumnsWithStats":9,"totalTaskExecutionTimeMs":2533,"skippedArchivedFiles":0,"clusteringMetrics":{"sizeOfTableInBytesBeforeLazyClustering":90791816,"isNewMetadataCreated":true,"isPOTriggered":false,"isFull":true,"approxClusteringQuality":0,"approxClusteringQualityPerColumn":[0,0],"approxClusteringCoverage":1,"compactionType":null,"numFilesSkippedWithoutStats":0,"numFilesClassifiedToIntermediateNodes":0,"sizeOfFilesClassifiedToIntermediateNodesInBytes":0,"logicalSizeOfFilesClassifiedToIntermediateNodesInBytes":0,"numFilesClassifiedToLeafNodes":669,"sizeOfFilesClassifiedToLeafNodesInBytes":90791816,"logicalSizeOfFilesClassifiedToLeafNodesInBytes":90791816,"numThreadsForClassifier":null,"clusterThresholdStrategy":"log","minFileSize":16777216,"maxFileSize":67108864,"nodeMinNumFilesToCompact":4,"numNullValuesEncounteredForTransforms":0,"numIdealFiles":0,"numIdealFilesWithTrimmedStringMaxValue":0,"numAddedFilesWithSameMinMaxOnClusteringColumns":[0,0],"numClusteringTasksPlanned":0,"numClusteringTasksNotPlannedDueToPO":0,"totalSizeOfDataToClusterInBytesNotPlannedDueToPO":0,"numCompactionTasksPlanned":2,"numCompactionTasksPlannedUndoneDueToPO":0,"numOptimizeBatchesPlanned":1,"numLeafNodesExpanded":0,"numLeafNodesClustered":0,"numGetFilesForNodeCalls":1,"numSamplingJobs":0,"numLeafNodesCompacted":1,"numLeafNodesCompactedUndoneDueToPO":0,"numIntermediateNodesCompacted":0,"numIntermediateNodesCompactedUndoneDueToPO":0,"totalSizeOfDataToCompactInBytes":90791816,"totalSizeOfDataToCompactInBytesUndoneDueToPO":0,"totalLogicalSizeOfDataToCompactInBytes":90791816,"totalLogicalSizeOfDataToCompactInBytesUndoneDueToPO":0,"numIntermediateNodesClustered":0,"numFilesSkippedAfterExpansion":0,"numSmallFilesSkippedAfterExpansion":0,"totalSizeOfFilesSkippedAfterExpansionInBytes":0,"totalSizeOfSmallFilesSkippedAfterExpansionInBytes":0,"totalLogicalSizeOfFilesSkippedAfterExpansionInBytes":0,"totalLogicalSizeOfSmallFilesSkippedAfterExpansionInBytes":0,"totalSizeOfDataToRewriteInBytes":90791816,"totalLogicalSizeOfDataToRewriteInBytes":90791816,"timeMetrics":{"classifierTimeMs":315,"optimizerTimeMs":792,"metadataLoadTimeMs":0,"totalGetFilesForNodeCallsTimeMs":636,"totalSamplingTimeMs":0,"parentIndexBuildTimeMs":0,"metadataCreationTimeMs":1380},"maxOptimizeBatchesInParallel":2,"currentIteration":1,"maxIterations":5,"clusteringStrategy":"sizeAware","splitStrategy":"hierarchicalSplitStrategy","numDowncastDimensions":null,"withPredicates":false,"numFilesSkippedByPredicates":0,"predicates":null,"isPipelinedOptimizer":false,"pipelinedTotalPlanningTimeMs":0,"pipelinedTotalBatchWaitTimeMs":0,"pipelinedPostFirstBatchWaitTimeMs":0,"coordinatorEventMetrics":null,"pipelinedOptimizerStatus":null,"pipelinedAssemblerMetrics":null,"compressionRatioFromSampling":-1,"compressionRatioSource":"n/a","compressionRatioNumSamples":0,"compressionRatioSamplingTimeMs":0,"compressionRatioTriggeredScaling":false,"compressionRatioFromPersistedEntry":false,"compressionRatioChosen":-1,"compressionRatioStalenessReason":"n/a"},"fileAgeHistogram":null,"numFilesSortedWithinFiles":0} |
| .../unity-catalog/__unitystorage/catalogs/.../tables/d0ef4269-f2a5-4df1-903d-99074c7c8c7b | {"numFilesAdded":0,"numFilesRemoved":0,"filesAdded":{"min":null,"max":null,"avg":0,"totalFiles":0,"totalSize":0},"filesRemoved":{"min":null,"max":null,"avg":0,"totalFiles":0,"totalSize":0},"partitionsOptimized":0,"zOrderStats":null,"clusteringStats":null,"numBins":0,"numBatches":0,"totalConsideredFiles":2,"totalFilesSkipped":0,"preserveInsertionOrder":false,"numFilesSkippedToReduceWriteAmplification":0,"numBytesSkippedToReduceWriteAmplification":0,"startTimeMs":1795965523323,"endTimeMs":1795965525737,"totalClusterParallelism":8,"totalScheduledTasks":0,"autoCompactParallelismStats":null,"deletionVectorStats":{"numDeletionVectorsRemoved":0,"numDeletionVectorRowsRemoved":0},"recompressionCodec":null,"numTableColumns":9,"numTableColumnsWithStats":9,"totalTaskExecutionTimeMs":0,"skippedArchivedFiles":0,"clusteringMetrics":{"sizeOfTableInBytesBeforeLazyClustering":79625852,"isNewMetadataCreated":false,"isPOTriggered":false,"isFull":true,"approxClusteringQuality":0,"approxClusteringQualityPerColumn":[0,0],"approxClusteringCoverage":1,"compactionType":null,"numFilesSkippedWithoutStats":0,"numFilesClassifiedToIntermediateNodes":0,"sizeOfFilesClassifiedToIntermediateNodesInBytes":0,"logicalSizeOfFilesClassifiedToIntermediateNodesInBytes":0,"numFilesClassifiedToLeafNodes":0,"sizeOfFilesClassifiedToLeafNodesInBytes":0,"logicalSizeOfFilesClassifiedToLeafNodesInBytes":0,"numThreadsForClassifier":null,"clusterThresholdStrategy":"log","minFileSize":16777216,"maxFileSize":67108864,"nodeMinNumFilesToCompact":4,"numNullValuesEncounteredForTransforms":0,"numIdealFiles":0,"numIdealFilesWithTrimmedStringMaxValue":0,"numAddedFilesWithSameMinMaxOnClusteringColumns":null,"numClusteringTasksPlanned":0,"numClusteringTasksNotPlannedDueToPO":0,"totalSizeOfDataToClusterInBytesNotPlannedDueToPO":0,"numCompactionTasksPlanned":0,"numCompactionTasksPlannedUndoneDueToPO":0,"numOptimizeBatchesPlanned":0,"numLeafNodesExpanded":0,"numLeafNodesClustered":0,"numGetFilesForNodeCalls":0,"numSamplingJobs":0,"numLeafNodesCompacted":0,"numLeafNodesCompactedUndoneDueToPO":0,"numIntermediateNodesCompacted":0,"numIntermediateNodesCompactedUndoneDueToPO":0,"totalSizeOfDataToCompactInBytes":0,"totalSizeOfDataToCompactInBytesUndoneDueToPO":0,"totalLogicalSizeOfDataToCompactInBytes":0,"totalLogicalSizeOfDataToCompactInBytesUndoneDueToPO":0,"numIntermediateNodesClustered":0,"numFilesSkippedAfterExpansion":0,"numSmallFilesSkippedAfterExpansion":0,"totalSizeOfFilesSkippedAfterExpansionInBytes":0,"totalSizeOfSmallFilesSkippedAfterExpansionInBytes":0,"totalLogicalSizeOfFilesSkippedAfterExpansionInBytes":0,"totalLogicalSizeOfSmallFilesSkippedAfterExpansionInBytes":0,"totalSizeOfDataToRewriteInBytes":0,"totalLogicalSizeOfDataToRewriteInBytes":0,"timeMetrics":{"classifierTimeMs":100,"optimizerTimeMs":8,"metadataLoadTimeMs":235,"totalGetFilesForNodeCallsTimeMs":0,"totalSamplingTimeMs":0,"parentIndexBuildTimeMs":0,"metadataCreationTimeMs":0},"maxOptimizeBatchesInParallel":2,"currentIteration":2,"maxIterations":5,"clusteringStrategy":"sizeAware","splitStrategy":null,"numDowncastDimensions":null,"withPredicates":false,"numFilesSkippedByPredicates":0,"predicates":null,"isPipelinedOptimizer":false,"pipelinedTotalPlanningTimeMs":0,"pipelinedTotalBatchWaitTimeMs":0,"pipelinedPostFirstBatchWaitTimeMs":0,"coordinatorEventMetrics":null,"pipelinedOptimizerStatus":null,"pipelinedAssemblerMetrics":null,"compressionRatioFromSampling":-1,"compressionRatioSource":"n/a","compressionRatioNumSamples":0,"compressionRatioSamplingTimeMs":0,"compressionRatioTriggeredScaling":false,"compressionRatioFromPersistedEntry":false,"compressionRatioChosen":-1,"compressionRatioStalenessReason":"n/a"},"fileAgeHistogram":null,"numFilesSortedWithinFiles":0}                                                                                                                                    |
| .../unity-catalog/__unitystorage/catalogs/.../tables/d0ef4269-f2a5-4df1-903d-99074c7c8c7b | {"numFilesAdded":0,"numFilesRemoved":0,"filesAdded":{"min":null,"max":null,"avg":0,"totalFiles":0,"totalSize":0},"filesRemoved":{"min":null,"max":null,"avg":0,"totalFiles":0,"totalSize":0},"partitionsOptimized":0,"zOrderStats":null,"clusteringStats":null,"numBins":0,"numBatches":0,"totalConsideredFiles":2,"totalFilesSkipped":0,"preserveInsertionOrder":true,"numFilesSkippedToReduceWriteAmplification":0,"numBytesSkippedToReduceWriteAmplification":0,"startTimeMs":1795965525798,"endTimeMs":1795965527520,"totalClusterParallelism":8,"totalScheduledTasks":0,"autoCompactParallelismStats":null,"deletionVectorStats":{"numDeletionVectorsRemoved":0,"numDeletionVectorRowsRemoved":0},"recompressionCodec":null,"numTableColumns":9,"numTableColumnsWithStats":9,"totalTaskExecutionTimeMs":0,"skippedArchivedFiles":0,"clusteringMetrics":{"sizeOfTableInBytesBeforeLazyClustering":79625852,"isNewMetadataCreated":false,"isPOTriggered":false,"isFull":false,"approxClusteringQuality":0,"approxClusteringQualityPerColumn":[0,0],"approxClusteringCoverage":1,"compactionType":"post-optimize-compaction","numFilesSkippedWithoutStats":0,"numFilesClassifiedToIntermediateNodes":0,"sizeOfFilesClassifiedToIntermediateNodesInBytes":0,"logicalSizeOfFilesClassifiedToIntermediateNodesInBytes":0,"numFilesClassifiedToLeafNodes":0,"sizeOfFilesClassifiedToLeafNodesInBytes":0,"logicalSizeOfFilesClassifiedToLeafNodesInBytes":0,"numThreadsForClassifier":null,"clusterThresholdStrategy":null,"minFileSize":33554432,"maxFileSize":67108864,"nodeMinNumFilesToCompact":0,"numNullValuesEncounteredForTransforms":0,"numIdealFiles":0,"numIdealFilesWithTrimmedStringMaxValue":0,"numAddedFilesWithSameMinMaxOnClusteringColumns":null,"numClusteringTasksPlanned":0,"numClusteringTasksNotPlannedDueToPO":0,"totalSizeOfDataToClusterInBytesNotPlannedDueToPO":0,"numCompactionTasksPlanned":0,"numCompactionTasksPlannedUndoneDueToPO":0,"numOptimizeBatchesPlanned":0,"numLeafNodesExpanded":0,"numLeafNodesClustered":0,"numGetFilesForNodeCalls":0,"numSamplingJobs":0,"numLeafNodesCompacted":0,"numLeafNodesCompactedUndoneDueToPO":0,"numIntermediateNodesCompacted":0,"numIntermediateNodesCompactedUndoneDueToPO":0,"totalSizeOfDataToCompactInBytes":0,"totalSizeOfDataToCompactInBytesUndoneDueToPO":0,"totalLogicalSizeOfDataToCompactInBytes":0,"totalLogicalSizeOfDataToCompactInBytesUndoneDueToPO":0,"numIntermediateNodesClustered":0,"numFilesSkippedAfterExpansion":0,"numSmallFilesSkippedAfterExpansion":0,"totalSizeOfFilesSkippedAfterExpansionInBytes":0,"totalSizeOfSmallFilesSkippedAfterExpansionInBytes":0,"totalLogicalSizeOfFilesSkippedAfterExpansionInBytes":0,"totalLogicalSizeOfSmallFilesSkippedAfterExpansionInBytes":0,"totalSizeOfDataToRewriteInBytes":0,"totalLogicalSizeOfDataToRewriteInBytes":0,"timeMetrics":{"classifierTimeMs":0,"optimizerTimeMs":0,"metadataLoadTimeMs":186,"totalGetFilesForNodeCallsTimeMs":0,"totalSamplingTimeMs":0,"parentIndexBuildTimeMs":0,"metadataCreationTimeMs":0},"maxOptimizeBatchesInParallel":15,"currentIteration":1,"maxIterations":1,"clusteringStrategy":null,"splitStrategy":null,"numDowncastDimensions":null,"withPredicates":false,"numFilesSkippedByPredicates":0,"predicates":null,"isPipelinedOptimizer":false,"pipelinedTotalPlanningTimeMs":0,"pipelinedTotalBatchWaitTimeMs":0,"pipelinedPostFirstBatchWaitTimeMs":0,"coordinatorEventMetrics":null,"pipelinedOptimizerStatus":null,"pipelinedAssemblerMetrics":null,"compressionRatioFromSampling":-1,"compressionRatioSource":"n/a","compressionRatioNumSamples":0,"compressionRatioSamplingTimeMs":0,"compressionRatioTriggeredScaling":false,"compressionRatioFromPersistedEntry":false,"compressionRatioChosen":-1,"compressionRatioStalenessReason":"n/a"},"fileAgeHistogram":null,"numFilesSortedWithinFiles":0}                                                                                                                       |
| .../unity-catalog/__unitystorage/catalogs/.../tables/d0ef4269-f2a5-4df1-903d-99074c7c8c7b | {"numFilesAdded":0,"numFilesRemoved":0,"filesAdded":{"min":null,"max":null,"avg":0,"totalFiles":0,"totalSize":0},"filesRemoved":{"min":null,"max":null,"avg":0,"totalFiles":0,"totalSize":0},"partitionsOptimized":0,"zOrderStats":null,"clusteringStats":null,"numBins":0,"numBatches":0,"totalConsideredFiles":2,"totalFilesSkipped":0,"preserveInsertionOrder":true,"numFilesSkippedToReduceWriteAmplification":0,"numBytesSkippedToReduceWriteAmplification":0,"startTimeMs":1795965527945,"endTimeMs":1795965528338,"totalClusterParallelism":8,"totalScheduledTasks":0,"autoCompactParallelismStats":null,"deletionVectorStats":{"numDeletionVectorsRemoved":0,"numDeletionVectorRowsRemoved":0},"recompressionCodec":"ZSTD","numTableColumns":9,"numTableColumnsWithStats":9,"totalTaskExecutionTimeMs":0,"skippedArchivedFiles":0,"clusteringMetrics":null,"fileAgeHistogram":null,"numFilesSortedWithinFiles":0}                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

La description de la table :
```sql
-- 5. Décrire la table (partitionColumns vide, clusteringColumns renseigné attendus)
DESCRIBE DETAIL dbxlab.m02.ventes_part;
```

Résultat de la requête n°5 :

| format | id                                   | name                   | description | location                                                                                  | createdAt                | lastModified             | partitionColumns | clusteringColumns          | numFiles | sizeInBytes | properties                                                                                                                                                                                                                                                          | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                | statistics                                                   | clusterByAuto |
| ------ | ------------------------------------ | ---------------------- | ----------- | ----------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | -------------------------- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------- |
| delta  | e346f851-3110-4d0f-9c7a-d6597a2239c4 | dbxlab.m02.ventes_part | null        | .../unity-catalog/__unitystorage/catalogs/.../tables/d0ef4269-f2a5-4df1-903d-99074c7c8c7b | 2026-11-29T15:17:46.211Z | 2026-11-29T15:18:44.000Z | []               | ["client_id","date_vente"] | 2        | 79625852    | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"true","delta.liquid.hierarchicalClusteringColumns":"date_vente","delta.checkpoint.writeStatsAsStruct":"true","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","clustering","deletionVectors","domainMetadata","inCommitTimestamp","invariants","rowTracking","v2Checkpoint"] | {"numRowsDeletedByDeletionVectors":0,"numDeletionVectors":0} | false         |

L'historique de la table :
```sql
-- 6. Lire l'historique (opérations de conversion attendues)
DESCRIBE HISTORY dbxlab.m02.ventes_part;
```

Résultat de la requête n°6 :

| version | timestamp                | userId         | userName            | operation                              | operationParameters                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | job                                                                                                                        | notebook | queryHistoryStatementId              | clusterId | readVersion | isolationLevel    | isBlindAppend | operationMetrics                                                                                                                                                                                                                                                                                  | userMetadata | engineInfo                                          |
| ------- | ------------------------ | -------------- | ------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------ | --------- | ----------- | ----------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | --------------------------------------------------- |
| 5       | 2026-11-29T15:18:42.653Z | 77777777777777 | lab.admin@dbxlab.fr | OPTIMIZE                               | {"clusterBy":"[\"client_id\",\"date_vente\"]","batchId":"0","clusterByAuto":"false","predicate":"[]","auto":"false","isFull":"true","zOrderBy":"[]"}                                                                                                                                                                                                                                                                                                                                                                                                       | {"jobId":"","jobName":null,"jobRunId":"","runId":"","jobOwnerId":null,"triggerType":null,"workspaceId":"9999999999999999"} | null     | 01f1ec08-245a-1a74-92d6-5331d75da606 | null      | 3           | SnapshotIsolation | false         | {"numRemovedFiles":"669","numRemovedBytes":"90791816","p25FileSize":"20877179","numDeletionVectorsRemoved":"0","conflictDetectionTimeMs":"66","minFileSize":"20877179","p75FileSize":"58748673","p50FileSize":"58748673","numAddedBytes":"79625852","numAddedFiles":"2","maxFileSize":"58748673"} | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 4       | 2026-11-29T15:18:38.168Z | 77777777777777 | lab.admin@dbxlab.fr | OPTIMIZE                               | {"clusterBy":"[\"client_id\",\"date_vente\"]","batchId":"-1","clusterByAuto":"false","predicate":"[]","auto":"false","isFull":"true","zOrderBy":"[]"}                                                                                                                                                                                                                                                                                                                                                                                                      | {"jobId":"","jobName":null,"jobRunId":"","runId":"","jobOwnerId":null,"triggerType":null,"workspaceId":"9999999999999999"} | null     | 01f1ec08-245a-1a74-92d6-5331d75da606 | null      | 3           | SnapshotIsolation | true          | {}                                                                                                                                                                                                                                                                                                | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 3       | 2026-11-29T15:18:19.705Z | 77777777777777 | lab.admin@dbxlab.fr | DROP FEATURE                           | {"featureName":"materializePartitionColumns","truncateHistory":"false"}                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | {"jobId":"","jobName":null,"jobRunId":"","runId":"","jobOwnerId":null,"triggerType":null,"workspaceId":"9999999999999999"} | null     | 01f1ec08-17ba-1d57-a865-cb2a4cc8bfa2 | null      | 2           | WriteSerializable | true          | {}                                                                                                                                                                                                                                                                                                | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 2       | 2026-11-29T15:18:19.268Z | 77777777777777 | lab.admin@dbxlab.fr | REPLACE PARTITIONED BY WITH CLUSTER BY | {"oldPartitioningColumns":"date_vente","newClusteringColumns":"client_id,date_vente","clusterByAuto":"false"}                                                                                                                                                                                                                                                                                                                                                                                                                                              | {"jobId":"","jobName":null,"jobRunId":"","runId":"","jobOwnerId":null,"triggerType":null,"workspaceId":"9999999999999999"} | null     | 01f1ec08-17ba-1d57-a865-cb2a4cc8bfa2 | null      | 1           | WriteSerializable | false         | {}                                                                                                                                                                                                                                                                                                | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 1       | 2026-11-29T15:18:13.139Z | 77777777777777 | lab.admin@dbxlab.fr | UPGRADE PROTOCOL                       | {"newProtocol":"{\"minReaderVersion\":3,\"minWriterVersion\":7,\"readerFeatures\":[\"deletionVectors\",\"v2Checkpoint\"],\"writerFeatures\":[\"deletionVectors\",\"materializePartitionColumns\",\"domainMetadata\",\"v2Checkpoint\",\"rowTracking\",\"invariants\",\"appendOnly\",\"inCommitTimestamp\"]}"}                                                                                                                                                                                                                                               | {"jobId":"","jobName":null,"jobRunId":"","runId":"","jobOwnerId":null,"triggerType":null,"workspaceId":"9999999999999999"} | null     | 01f1ec08-17ba-1d57-a865-cb2a4cc8bfa2 | null      | 0           | WriteSerializable | true          | {}                                                                                                                                                                                                                                                                                                | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 0       | 2026-11-29T15:18:01.069Z | 77777777777777 | lab.admin@dbxlab.fr | CREATE TABLE AS SELECT                 | {"partitionBy":"[\"date_vente\"]","clusterBy":"[]","description":null,"isManaged":"true","properties":"{\"delta.parquet.compression.codec\":\"zstd\",\"databricks.internal.autoUpgrades.delta.enableRowTracking\":\"true\",\"delta.enableDeletionVectors\":\"true\",\"delta.checkpoint.writeStatsAsStruct\":\"true\",\"databricks.internal.autoUpgrades.delta.checkpointPolicy\":\"v2\",\"databricks.internal.autoUpgrades.delta.parquet.format.version\":\"2.12.0\",\"delta.parquet.format.version\":\"2.12.0\",\"delta.enableRowTracking\":\"true\",...} | {"jobId":"","jobName":null,"jobRunId":"","runId":"","jobOwnerId":null,"triggerType":null,"workspaceId":"9999999999999999"} | null     | 01f1ec08-075a-16a8-a0a2-e4672c95df48 | null      | null        | WriteSerializable | true          | {"numFiles":"669","numOutputRows":"10000000","numOutputBytes":"90791816"}                                                                                                                                                                                                                         | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |

La même agrégation, exécutée de nouveau :
```sql
-- 7. Exécuter à nouveau la même agrégation
SELECT SUM(qte) FROM dbxlab.m02.ventes_part WHERE client_id = 4242;
```

Résultat de la requête n°7 :

| sum(qte) | 
| -------- |
| 158      |

Profil d'exécution de la requête n°7 :
- Rows read : 48
- Bytes read : 27.14 MB

Lecture du résultat :
- La table partitionnée compte 669 fichiers, un par jour, pour 10 millions de lignes et environ 90 Mo (version 0 de l'historique). Le filtre porte sur le client seul : aucune partition n'est écartée, et la première agrégation lit 86,59 Mo.
- `OPTIMIZE … FULL` remplace les 669 fichiers d'environ 136 Ko par 2 fichiers de 20,9 Mo et 58,7 Mo. Ses métriques indiquent 2 tâches de compaction et aucune tâche de clustering (`numClusteringTasksPlanned` à 0) : à ce volume, l'opération regroupe surtout les petits fichiers.
- **`OPTIMIZE … FULL` renvoie 4 lignes et crée 2 versions** : seule la première ligne traite des fichiers (669 retirés, 2 ajoutés), à l'itération 1 sur 5 au plus (`currentIteration`, `maxIterations`). Les trois suivantes examinent les 2 nouveaux fichiers et n'en réécrivent aucun. Dans l'historique, la version 4 (`batchId` -1) n'a aucune métrique, et la version 5 (`batchId` 0) porte la réécriture. Le résultat ne dit pas à quoi servent ces passes vides.
- `DESCRIBE DETAIL` confirme la conversion : `partitionColumns` est vide et `clusteringColumns` vaut `["client_id","date_vente"]`. La propriété `delta.liquid.hierarchicalClusteringColumns` vaut `date_vente` : comme l'indique la documentation, l'ancienne colonne de partition devient une clé de clustering hiérarchique.
- La même agrégation renvoie la même somme (158) et lit 27,14 Mo au lieu de 86,59 Mo, soit environ trois fois moins d'octets.

### La maintenance que l'on ne lance pas

**Démarche** : l'état de predictive optimization est d'abord relevé sur le schéma du module. Une table est ensuite créée avec `CLUSTER BY AUTO`, sans clé de clustering, puis décrite environ 25 heures plus tard, pour laisser à predictive optimization le temps de passer. L'historique des opérations montre enfin ce que predictive optimization a réellement fait sur le schéma, et à quel coût.

#### État de predictive optimization et choix automatique des clés

L'état de predictive optimization sur le schéma :
```sql
-- 8. Lire l'état de predictive optimization sur le schéma m02 (activé, hérité ou non)
DESCRIBE SCHEMA EXTENDED dbxlab.m02;
```

Résultat de la requête n°8 :

| database_description_item | database_description_value                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Catalog Name              | dbxlab                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Namespace Name            | m02                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Comment                   | dbxlab - module m02                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Collation                 | UTF8_BINARY                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Properties                | ((unity.catalog.managed.delta.defaults.defaultClusterByAuto,true), (unity.catalog.managed.delta.defaults.delta.checkpointPolicy,v2), (unity.catalog.managed.delta.defaults.delta.enableInCommitTimestamps,true), (unity.catalog.managed.delta.defaults.delta.enableRowTracking,true), (unity.catalog.managed.delta.defaults.delta.parquet.format.version,2.12.0), (unity.catalog.managed.iceberg.defaults.delta.feature.catalogManaged,supported)) |
| Predictive Optimization   | ENABLE (inherited from METASTORE metastore_aws_eu_west_1)                                                                                                                                                                                                                                                                                                                                                                                          |

La création de la table `ventes_auto`, puis sa description environ 25 heures plus tard :
```sql
-- 9. Créer la table ventes_auto, avec le choix automatique des clés de clustering
CREATE TABLE dbxlab.m02.ventes_auto CLUSTER BY AUTO
AS SELECT * FROM dbxlab.m02.ventes WHERE id < 2000000;

-- 10. Décrire la table ventes_auto, environ 25 heures après sa création (clusterByAuto et clés choisies)
DESCRIBE TABLE EXTENDED dbxlab.m02.ventes_auto;
```

Résultat de la requête n°10 :

| col_name                     | data_type                                                 |
| ---------------------------- | --------------------------------------------------------- |
| # Clustering Information     |                                                           |
| # col_name                   | data_type                                                 |
|                              |                                                           |
| # Detailed Table Information |                                                           |
| Catalog                      | dbxlab                                                    |
| Database                     | m02                                                       |
| Table                        | ventes_auto                                               |
| Type                         | MANAGED                                                   |
| Provider                     | delta                                                     |
| Is_managed_location          | true                                                      |
| Predictive Optimization      | ENABLE (inherited from METASTORE metastore_aws_eu_west_1) |
| Table Properties             | [clusterByAuto=true,clusteringColumns=...],...            |

#### Historique des opérations

La table système `system.storage.predictive_optimization_operations_history` liste les opérations exécutées, avec leur coût estimé en DBU (`usage_quantity`). Ses enregistrements arrivent en général sous 12 heures. Le coût facturé se retrouve dans `system.billing.usage`, avec `billing_origin_product` à `PREDICTIVE_OPTIMIZATION`, sous le SKU serverless jobs ([documentation officielle](https://docs.databricks.com/aws/en/admin/system-tables/predictive-optimization)).

La requête SQL :
```sql
-- 11. Lire les cinq dernières opérations de predictive optimization sur le schéma m02 (trois derniers jours)
SELECT *
FROM system.storage.predictive_optimization_operations_history
WHERE catalog_name = 'dbxlab'
  AND schema_name = 'm02'
  AND start_time >= current_timestamp() - INTERVAL 3 DAYS
ORDER BY start_time DESC
LIMIT 5;
```

Résultat de la requête n°11 :

| account_id                           | workspace_id     | start_time               | end_time                 | metastore_name          | metastore_id                         | catalog_name | schema_name | table_name     | table_id                             | operation_type | operation_id                         | operation_status | operation_metrics                                                                                                                       | usage_unit    | usage_quantity       |
| ------------------------------------ | ---------------- | ------------------------ | ------------------------ | ----------------------- | ------------------------------------ | ------------ | ----------- | -------------- | ------------------------------------ | -------------- | ------------------------------------ | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------- | -------------------- |
| f0000000-xxxx-xxxx-xxxx-000000000000 | 9999999999999999 | 2026-11-23T09:57:25.367Z | 2026-11-23T09:57:27.165Z | metastore_aws_eu_west_1 | f1111111-xxxx-xxxx-xxxx-111111111111 | dbxlab       | m02         | comptes        | 4e257af4-d5c7-4739-a990-ae9441d1a86e | ANALYZE        | 318a34c2-a6a0-43ac-b01b-4ca30622a1a2 | SUCCESSFUL       | {"amount_of_scanned_bytes":"3820","number_of_scanned_files":"2","staleness_percentage_reduced":"100"}                                   | ESTIMATED_DBU | 0.026990322039515048 |
| f0000000-xxxx-xxxx-xxxx-000000000000 | 9999999999999999 | 2026-11-23T09:57:15.326Z | 2026-11-23T09:57:22.365Z | metastore_aws_eu_west_1 | f1111111-xxxx-xxxx-xxxx-111111111111 | dbxlab       | m02         | evenements_str | 47578a06-493f-42e4-8d6f-9a25a94fc45f | ANALYZE        | 9b9cf529-c4bd-49a0-9a99-78e35e82b51e | SUCCESSFUL       | {"amount_of_scanned_bytes":"14694883","number_of_scanned_files":"1","staleness_percentage_reduced":"100"}                               | ESTIMATED_DBU | 0.105664558863262740 |
| f0000000-xxxx-xxxx-xxxx-000000000000 | 9999999999999999 | 2026-11-23T09:12:46.908Z | 2026-11-23T09:12:54.734Z | metastore_aws_eu_west_1 | f1111111-xxxx-xxxx-xxxx-111111111111 | dbxlab       | m02         | ventes_dv      | f1dbefdd-21b0-49c7-85b0-cfe63a6c3015 | ANALYZE        | 4452d232-4a93-4445-ae38-38a4107daf73 | SUCCESSFUL       | {"amount_of_scanned_bytes":"14870744","number_of_scanned_files":"1","staleness_percentage_reduced":"100"}                               | ESTIMATED_DBU | 0.138167556597222240 |
| f0000000-xxxx-xxxx-xxxx-000000000000 | 9999999999999999 | 2026-11-22T16:32:14.098Z | 2026-11-22T16:32:21.037Z | metastore_aws_eu_west_1 | f1111111-xxxx-xxxx-xxxx-111111111111 | dbxlab       | m02         | ventes         | 86b66691-e660-477c-99f9-0c038e41d791 | CLUSTERING     | 73c5e177-88a0-44bf-a1da-71f7d3442350 | SUCCESSFUL       | {"number_of_removed_files":"0","number_of_clustered_files":"0","amount_of_data_removed_bytes":"0","amount_of_clustered_data_bytes":"0"} | ESTIMATED_DBU | 0.191060338888888880 |
| f0000000-xxxx-xxxx-xxxx-000000000000 | 9999999999999999 | 2026-11-22T11:29:56.864Z | 2026-11-22T11:29:58.518Z | metastore_aws_eu_west_1 | f1111111-xxxx-xxxx-xxxx-111111111111 | dbxlab       | m02         | produits       | fd937a6e-ab90-4754-b296-b1f7ac230ca4 | ANALYZE        | 9f3ca2df-5829-428e-bb42-92aea6d3e81b | SUCCESSFUL       | {"amount_of_scanned_bytes":"17381","number_of_scanned_files":"8","staleness_percentage_reduced":"100"}                                  | ESTIMATED_DBU | 0.028656452691237427 |

Lecture du résultat :
- Predictive optimization est active sur le schéma, héritée du metastore.
- Le schéma porte des valeurs par défaut pour les nouvelles tables managées : `defaultClusterByAuto` à `true`, row tracking, in-commit timestamps, checkpoints v2 et format Parquet 2.12.0 pour les tables Delta, et `catalogManaged` pour les tables Iceberg. Elles expliquent pourquoi la table `ventes`, créée sans option, a `clusterByAuto` à `true`. Elles expliquent aussi les fonctions ajoutées d'office à `ventes_uniform`.
- La table `ventes_auto` a bien `clusterByAuto=true`, mais la section `# Clustering Information` ne liste aucune colonne : au moment de la lecture, aucune clé n'a été choisie. Avec 2 millions de lignes, la table est petite, ce qui correspond au cas où `CLUSTER BY AUTO` "might not select keys".
- Les cinq dernières opérations ne concernent pas `ventes_auto`. Quatre sont des `ANALYZE`, sur les tables `comptes`, `evenements_str`, `ventes_dv` et `produits`. La cinquième est un `CLUSTERING` sur `ventes`, conséquence de son `clusterByAuto` : il n'a clusterisé aucun fichier, mais a coûté environ 0,19 DBU estimé.
- Chaque opération coûte entre 0,03 et 0,19 DBU estimé. Ces montants sont faibles, mais ils arrivent sans qu'aucun job n'ait été lancé.

### Supprimer sans réécrire

**Démarche** : une copie de 2 millions de ventes est créée avec les deletion vectors activés. 1 % des lignes est ensuite supprimé. La description de la table et les métriques de l'historique montrent si des fichiers ont été réécrits. `REORG TABLE … APPLY (PURGE)` applique enfin physiquement la suppression.

La création de la table avec les deletion vectors, puis sa description :
```sql
-- 12. Créer la table ventes_dv, avec les deletion vectors activés sur cette seule table
CREATE TABLE dbxlab.m02.ventes_dv
TBLPROPERTIES ('delta.enableDeletionVectors' = 'true')
AS SELECT * FROM dbxlab.m02.ventes WHERE id < 2000000;

-- 13. Décrire la table avant la suppression (numFiles, sizeInBytes)
DESCRIBE DETAIL dbxlab.m02.ventes_dv;
```

Résultat de la requête n°13 :

| format | id                                   | name                 | description | location                                                                                  | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                   | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                | statistics                                                   | clusterByAuto |
| ------ | ------------------------------------ | -------------------- | ----------- | ----------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------- |
| delta  | ae4789d6-3a9a-4633-9fc7-21a44d949fdf | dbxlab.m02.ventes_dv | null        | .../unity-catalog/__unitystorage/catalogs/.../tables/60be8b28-e878-4b2a-805d-0402ec05e325 | 2026-11-24T16:01:56.143Z | 2026-11-24T16:01:58.000Z | []               | []                | 1        | 18136898    | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"true","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","clustering","deletionVectors","domainMetadata","inCommitTimestamp","invariants","rowTracking","v2Checkpoint"] | {"numRowsDeletedByDeletionVectors":0,"numDeletionVectors":0} | true          |

La suppression de 1 % des lignes :
```sql
-- 14. Supprimer 1 % des lignes
DELETE FROM dbxlab.m02.ventes_dv WHERE pmod(id, 100) = 0;
```

Résultat de la requête n°14 :

| num_affected_rows | 
| ----------------- |
| 20000             |

La description de la table après la suppression :
```sql
-- 15. Décrire la table après la suppression (fichiers inchangés si des deletion vectors ont été écrits)
DESCRIBE DETAIL dbxlab.m02.ventes_dv;
```

Résultat de la requête n°15 :

| format | id                                   | name                 | description | location                                                                                  | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                   | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                | statistics                                                       | clusterByAuto |
| ------ | ------------------------------------ | -------------------- | ----------- | ----------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------- |
| delta  | ae4789d6-3a9a-4633-9fc7-21a44d949fdf | dbxlab.m02.ventes_dv | null        | .../unity-catalog/__unitystorage/catalogs/.../tables/60be8b28-e878-4b2a-805d-0402ec05e325 | 2026-11-24T16:01:56.143Z | 2026-11-24T16:02:34.000Z | []               | []                | 1        | 18136898    | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"true","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","clustering","deletionVectors","domainMetadata","inCommitTimestamp","invariants","rowTracking","v2Checkpoint"] | {"numRowsDeletedByDeletionVectors":20000,"numDeletionVectors":1} | true          |

L'historique de la table :
```sql
-- 16. Lire l'historique (operationMetrics du DELETE)
DESCRIBE HISTORY dbxlab.m02.ventes_dv;
```

Résultat de la requête n°16 :

| version | timestamp                | userId         | userName            | operation              | operationParameters                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | job                                                                                                                        | notebook | queryHistoryStatementId              | clusterId | readVersion | isolationLevel    | isBlindAppend | operationMetrics                                                                                                                                                                                                                                                                                                              | userMetadata | engineInfo                                          |
| ------- | ------------------------ | -------------- | ------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------ | --------- | ----------- | ----------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | --------------------------------------------------- |
| 1       | 2026-11-24T16:02:33.488Z | 77777777777777 | lab.admin@dbxlab.fr | DELETE                 | {"predicate":"[\"(pmod(id#18678L, 100) = 0)\"]"}                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | {"jobId":"","jobName":null,"jobRunId":"","runId":"","jobOwnerId":null,"triggerType":null,"workspaceId":"9999999999999999"} | null     | 01f1e820-7435-1965-aa10-1a8d3b78587a | null      | 0           | WriteSerializable | false         | {"numRemovedFiles":"0","numRemovedBytes":"0","numCopiedRows":"0","numDeletionVectorsAdded":"1","executionTimeMs":"1884","numDeletionVectorsUpdated":"0","numAddedFiles":"0","numDeletionVectorsRemoved":"0","numAddedChangeFiles":"0","numDeletedRows":"20000","scanTimeMs":"1416","numAddedBytes":"0","rewriteTimeMs":"455"} | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 0       | 2026-11-24T16:01:57.523Z | 77777777777777 | lab.admin@dbxlab.fr | CREATE TABLE AS SELECT | {...,"isManaged":"true","properties":"{\"delta.parquet.compression.codec\":\"zstd\",\"databricks.internal.autoUpgrades.delta.enableRowTracking\":\"true\",\"delta.enableDeletionVectors\":\"true\",\"databricks.internal.autoUpgrades.delta.parquet.format.version\":\"2.12.0\",\"delta.parquet.format.version\":\"2.12.0\",\"delta.enableRowTracking\":\"true\",...}","statsOnLoad":"true","clusterByAuto":"true","clusteringOnWriteStatus":"Reason for skipping: Nonexistent clustering column, generally when replacing a Liquid table with a table without clustering columns"} | {"jobId":"","jobName":null,"jobRunId":"","runId":"","jobOwnerId":null,"triggerType":null,"workspaceId":"9999999999999999"} | null     | 01f1e820-5eb2-14c3-8a9e-2a6503509b0c | null      | null        | WriteSerializable | true          | {"numFiles":"1","numOutputRows":"2000000","numOutputBytes":"18136898"}                                                                                                                                                                                                                                                        | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |

L'application physique de la suppression :
```sql
-- 17. Appliquer physiquement la suppression (réécriture des fichiers)
REORG TABLE dbxlab.m02.ventes_dv APPLY (PURGE);
```

Résultat de la requête n°17 :

| path                                                                                      | metrics                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| .../unity-catalog/__unitystorage/catalogs/.../tables/60be8b28-e878-4b2a-805d-0402ec05e325 | {"numFilesAdded":1,"numFilesRemoved":1,"filesAdded":{"min":14870744,"max":14870744,"avg":14870744,"totalFiles":1,"totalSize":14870744},"filesRemoved":{"min":18136898,"max":18136898,"avg":18136898,"totalFiles":1,"totalSize":18136898},"partitionsOptimized":0,"zOrderStats":null,"clusteringStats":null,"numBins":0,"numBatches":1,"totalConsideredFiles":1,"totalFilesSkipped":0,"preserveInsertionOrder":true,"numFilesSkippedToReduceWriteAmplification":0,"numBytesSkippedToReduceWriteAmplification":0,"startTimeMs":1795536212158,"endTimeMs":1795536215101,"totalClusterParallelism":8,"totalScheduledTasks":1,"autoCompactParallelismStats":null,"deletionVectorStats":{"numDeletionVectorsRemoved":1,"numDeletionVectorRowsRemoved":20000},"recompressionCodec":null,"numTableColumns":9,"numTableColumnsWithStats":9,"totalTaskExecutionTimeMs":865,"skippedArchivedFiles":0,"clusteringMetrics":null,"fileAgeHistogram":null,"numFilesSortedWithinFiles":0} |
    
La description de la table après la réécriture :
```sql
-- 18. Décrire la table après la réécriture
DESCRIBE DETAIL dbxlab.m02.ventes_dv;
```

Résultat de la requête n°18 :

| format | id                                   | name                 | description | location                                                                                  | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                   | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                | statistics                                                   | clusterByAuto |
| ------ | ------------------------------------ | -------------------- | ----------- | ----------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------- |
| delta  | ae4789d6-3a9a-4633-9fc7-21a44d949fdf | dbxlab.m02.ventes_dv | null        | .../unity-catalog/__unitystorage/catalogs/.../tables/60be8b28-e878-4b2a-805d-0402ec05e325 | 2026-11-24T16:01:56.143Z | 2026-11-24T16:03:35.000Z | []               | []                | 1        | 14870744    | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"true","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","clustering","deletionVectors","domainMetadata","inCommitTimestamp","invariants","rowTracking","v2Checkpoint"] | {"numRowsDeletedByDeletionVectors":0,"numDeletionVectors":0} | true          |

Lecture du résultat :
- Avant la suppression, la table tient dans un seul fichier de 18,1 Mo, sans deletion vector (`numDeletionVectors` à 0).
- Le `DELETE` supprime 20 000 lignes, soit 1 % des 2 millions. Le fichier reste le même : `numFiles` et `sizeInBytes` ne changent pas. Seules les statistiques bougent : `numRowsDeletedByDeletionVectors` passe à 20 000 et `numDeletionVectors` à 1.
- L'historique le confirme : le `DELETE` n'a retiré ni ajouté aucun fichier (`numRemovedFiles` et `numAddedFiles` à 0), n'a recopié aucune ligne (`numCopiedRows` à 0), et a écrit un deletion vector (`numDeletionVectorsAdded` à 1).
- `REORG TABLE … APPLY (PURGE)` réécrit le fichier : il retire l'ancien fichier de 18,1 Mo, en ajoute un de 14,9 Mo et supprime le deletion vector et ses 20 000 lignes (`deletionVectorStats`). Après la réécriture, les statistiques repassent à 0.
- L'ancien fichier, qui contient encore les lignes supprimées, reste sur le stockage jusqu'au prochain `VACUUM` : c'est la dernière étape d'un effacement RGPD.

### Le prix de la compatibilité

**Démarche** : une petite table est créée sans deletion vectors, et son protocole est relevé. Les deletion vectors sont ensuite activés, puis le type widening, avant d'élargir une colonne de `INT` à `BIGINT`. Le protocole est relu après chaque fonction, et l'historique montre si l'élargissement a réécrit les fichiers.

La création de la table `proto`, puis sa description :
```sql
-- 19. Créer la table proto, sans deletion vectors
CREATE TABLE dbxlab.m02.proto (id INT, montant INT)
TBLPROPERTIES ('delta.enableDeletionVectors' = 'false');

-- 20. Décrire la table (protocole de départ)
DESCRIBE DETAIL dbxlab.m02.proto;
```

Résultat de la requête n°20 :

| format | id                                   | name             | description | location                                                                                  | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                    | minReaderVersion | minWriterVersion | tableFeatures                                                                                 | statistics | clusterByAuto |
| ------ | ------------------------------------ | ---------------- | ----------- | ----------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ---------------- | --------------------------------------------------------------------------------------------- | ---------- | ------------- |
| delta  | d2a415d6-00fa-4a46-8b8e-3b735f663b54 | dbxlab.m02.proto | null        | .../unity-catalog/__unitystorage/catalogs/.../tables/da2a5f51-6ffe-4a0a-b247-fa48bc2f9310 | 2026-11-29T15:22:56.907Z | 2026-11-29T15:22:58.000Z | []               | []                | 0        | 0           | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"false","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","domainMetadata","inCommitTimestamp","invariants","rowTracking","v2Checkpoint"] | {}         | false         |

L'activation des deletion vectors, puis la description de la table :
```sql
-- 21. Activer les deletion vectors
ALTER TABLE dbxlab.m02.proto SET TBLPROPERTIES ('delta.enableDeletionVectors' = 'true');

-- 22. Décrire la table (deletionVectors attendu dans tableFeatures)
DESCRIBE DETAIL dbxlab.m02.proto;
```

Résultat de la requête n°22 :

| format | id                                   | name             | description | location                                                                                  | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                   | minReaderVersion | minWriterVersion | tableFeatures                                                                                                   | statistics                                                   | clusterByAuto |
| ------ | ------------------------------------ | ---------------- | ----------- | ----------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | ---------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------- |
| delta  | d2a415d6-00fa-4a46-8b8e-3b735f663b54 | dbxlab.m02.proto | null        | .../unity-catalog/__unitystorage/catalogs/.../tables/da2a5f51-6ffe-4a0a-b247-fa48bc2f9310 | 2026-11-29T15:22:56.907Z | 2026-11-29T15:23:14.000Z | []               | []                | 0        | 0           | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"true","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","deletionVectors","domainMetadata","inCommitTimestamp","invariants","rowTracking","v2Checkpoint"] | {"numRowsDeletedByDeletionVectors":0,"numDeletionVectors":0} | false         |

L'activation du type widening, une insertion de deux lignes, l'élargissement de la colonne, puis la description de la table :
```sql
-- 23. Activer le type widening
ALTER TABLE dbxlab.m02.proto SET TBLPROPERTIES ('delta.enableTypeWidening' = 'true');

-- 24. Insérer deux lignes
INSERT INTO dbxlab.m02.proto VALUES (1, 10), (2, 20);

-- 25. Élargir la colonne montant de INT à BIGINT (sans réécriture des fichiers)
ALTER TABLE dbxlab.m02.proto ALTER COLUMN montant TYPE BIGINT;

-- 26. Décrire la table (typeWidening attendu dans tableFeatures)
DESCRIBE DETAIL dbxlab.m02.proto;
```

Résultat de la requête n°26 :

| format | id                                   | name             | description | location                                                                                  | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                                                     | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                  | statistics                                                   | clusterByAuto |
| ------ | ------------------------------------ | ---------------- | ----------- | ----------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ | ------------- |
| delta  | d2a415d6-00fa-4a46-8b8e-3b735f663b54 | dbxlab.m02.proto | null        | .../unity-catalog/__unitystorage/catalogs/.../tables/da2a5f51-6ffe-4a0a-b247-fa48bc2f9310 | 2026-11-29T15:22:56.907Z | 2026-11-29T15:23:49.000Z | []               | []                | 1        | 1148        | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"true","delta.enableTypeWidening":"true","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","deletionVectors","domainMetadata","inCommitTimestamp","invariants","rowTracking","typeWidening","v2Checkpoint"] | {"numRowsDeletedByDeletionVectors":0,"numDeletionVectors":0} | false         |

L'historique de la table :
```sql
-- 27. Lire l'historique (aucune métrique d'écriture attendue pour l'élargissement)
DESCRIBE HISTORY dbxlab.m02.proto;
```

Résultat de la requête n°27 :

| version | timestamp                | userId         | userName            | operation         | operationParameters                                                                                                                                                                                                                                                                                                                                                          | job                                               | notebook | queryHistoryStatementId              | clusterId | readVersion | isolationLevel    | isBlindAppend | operationMetrics                                             | userMetadata | engineInfo                                          |
| ------- | ------------------------ | -------------- | ------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | -------- | ------------------------------------ | --------- | ----------- | ----------------- | ------------- | ------------------------------------------------------------ | ------------ | --------------------------------------------------- |
| 4       | 2026-11-29T15:23:48.591Z | 77777777777777 | lab.admin@dbxlab.fr | CHANGE COLUMN     | {"column":"{\"name\":\"montant\",\"type\":\"long\",\"nullable\":true,\"metadata\":{}}"}                                                                                                                                                                                                                                                                                      | {"jobId":"",...,"workspaceId":"9999999999999999"} | null     | 01f1ec08-dfac-13e5-bb85-638e0440939b | null      | 3           | WriteSerializable | true          | {}                                                           | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 3       | 2026-11-29T15:23:43.475Z | 77777777777777 | lab.admin@dbxlab.fr | WRITE             | {"mode":"Append","statsOnLoad":"true","partitionBy":"[]"}                                                                                                                                                                                                                                                                                                                    | {"jobId":"",...,"workspaceId":"9999999999999999"} | null     | 01f1ec08-dc5d-107c-bef0-678da83df807 | null      | 2           | WriteSerializable | true          | {"numFiles":"1","numOutputRows":"2","numOutputBytes":"1148"} | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 2       | 2026-11-29T15:23:38.712Z | 77777777777777 | lab.admin@dbxlab.fr | SET TBLPROPERTIES | {"properties":"{\"delta.enableTypeWidening\":\"true\"}"}                                                                                                                                                                                                                                                                                                                     | {"jobId":"",...,"workspaceId":"9999999999999999"} | null     | 01f1ec08-d9db-166c-be22-9c8c8ca0f125 | null      | 1           | WriteSerializable | true          | {}                                                           | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 1       | 2026-11-29T15:23:13.783Z | 77777777777777 | lab.admin@dbxlab.fr | SET TBLPROPERTIES | {"properties":"{\"delta.enableDeletionVectors\":\"true\"}"}                                                                                                                                                                                                                                                                                                                  | {"jobId":"",...,"workspaceId":"9999999999999999"} | null     | 01f1ec08-caf3-1101-801a-361f48078737 | null      | 0           | WriteSerializable | true          | {}                                                           | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 0       | 2026-11-29T15:22:57.148Z | 77777777777777 | lab.admin@dbxlab.fr | CREATE TABLE      | {...,"isManaged":"true","properties":"{\"delta.parquet.compression.codec\":\"zstd\",\"databricks.internal.autoUpgrades.delta.enableRowTracking\":\"true\",\"delta.enableDeletionVectors\":\"false\",\"databricks.internal.autoUpgrades.delta.parquet.format.version\":\"2.12.0\",\"delta.parquet.format.version\":\"2.12.0\",\"delta.enableRowTracking\":\"true\",...}",...} | {"jobId":"",...,"workspaceId":"9999999999999999"} | null     | 01f1ec08-c0a4-1683-ad33-aec0abe91b77 | null      | null        | WriteSerializable | true          | {}                                                           | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |

Lecture du résultat :
- L'activation des deletion vectors ajoute `deletionVectors` à la liste. La compatibilité se lit dans la liste `tableFeatures`.
- L'élargissement de `montant` ajoute `typeWidening`. La liste compte désormais huit fonctions pour une table de deux lignes. Les deux ajoutées par ce Lab, `deletionVectors` et `typeWidening`, concernent aussi les lecteurs : un client qui ne les prend pas en charge ne peut plus ouvrir la table.
- L'historique confirme que les fichiers n'ont pas été réécrits. La table compte toujours ce seul fichier de 1 148 octets : l'élargissement n'a modifié que le schéma.

# Types modernes : VARIANT

## Présentation

**Le type `VARIANT`** stocke des données semi-structurées sous forme binaire, sans schéma figé. Il est disponible à partir du Runtime 15.4, et Databricks le recommande plutôt que des chaînes JSON. Un champ s'en extrait avec un type, par `variant_get`, `try_variant_get` ou un cast `::` ([documentation officielle](https://docs.databricks.com/aws/en/semi-structured/variant)).

**Le shredding** range les champs les plus fréquents dans des colonnes séparées du fichier Parquet, ce qui "reduces the I/O required to read fields and improves compression". 
Depuis le Runtime 17.3, il est **activé par défaut** quand une table qui contient une colonne `VARIANT` est créée par `CREATE TABLE`. 
La propriété correspondante est `delta.enableVariantShredding` pour une table Delta et `iceberg.enableVariantShredding` pour une table Iceberg. 
Le Runtime 17.3 ou plus est exigé en lecture comme en écriture, et le Runtime 18.1 est recommandé pour les statistiques et le data skipping sur `VARIANT`. 
Activer le shredding après coup ne convertit pas les données existantes : il faut les réécrire par `REORG TABLE … APPLY (SHRED VARIANT)` ([documentation officielle](https://docs.databricks.com/aws/en/delta/variant-shredding)).

## Points d'attention

**`VARIANT` ne se compare pas.** Une colonne `VARIANT` ne peut servir ni de clé de clustering, ni de partition, ni de clé `ZORDER`. 
Elle ne se compare pas, ne se regroupe pas, ne se trie pas, et n'entre dans aucune opération ensembliste. Il faut en extraire un champ typé avant de filtrer, de regrouper ou de trier.

**Le shredding a ses limites.** Il ajoute un surcoût à l'écriture. Il ne s'applique qu'aux colonnes `VARIANT` de premier niveau et aux champs `VARIANT` des structures, pas aux valeurs rangées dans des tableaux ou des maps.

## Lab

### Le shredding que l'on ne voit pas

**Démarche** : une table avec une colonne `VARIANT` est créée par `CREATE TABLE`, puis alimentée par 2 millions d'événements. Ses propriétés montrent si le shredding a été activé par défaut. Une table jumelle stocke les mêmes événements en chaîne JSON. Le même champ est ensuite additionné dans les deux tables, et les octets lus se comparent dans le profil de requête.

La création et l'alimentation de la table `VARIANT`, puis la lecture de ses propriétés :
```sql
-- 1. Créer la table evenements, avec une colonne VARIANT
CREATE TABLE dbxlab.m02.evenements (id BIGINT, raw VARIANT);

-- 2. Insérer 2 millions d'événements (champ options présent dans 10 % des cas)
INSERT INTO dbxlab.m02.evenements
SELECT id, parse_json(to_json(named_struct(
  'caisse', named_struct('id', pmod(xxhash64(id, 'caisse'), 300), 'version', '4.2'),
  'montant', qte * prix_unit,
  'options', IF(pmod(id, 10) = 0, named_struct('fidelite', true), NULL))))
FROM dbxlab.m02.ventes WHERE id < 2000000;

-- 3. Lire les propriétés de la table (shredding activé par défaut ?)
SHOW TBLPROPERTIES dbxlab.m02.evenements;
```

Résultat de la requête n°3 :

| key                            | value     |
| ------------------------------ | --------- |
| delta.enableVariantShredding   | true      |
| delta.feature.variantShredding | supported |
| delta.feature.variantType      | supported |
| delta.parquet.format.version   | 2.12.0    |

La création de la table jumelle en chaîne JSON, puis la somme sur la table `VARIANT` :
```sql
-- 4. Créer la table jumelle evenements_str, avec les mêmes événements en chaîne JSON
CREATE TABLE dbxlab.m02.evenements_str AS SELECT id, to_json(raw) AS raw FROM dbxlab.m02.evenements;

-- 5. Additionner le champ montant dans la table VARIANT (octets lus : voir le profil)
SELECT SUM(raw:montant::DOUBLE) FROM dbxlab.m02.evenements;
```

Résultat de la requête n°5 :

| sum(CAST(variant_get(raw, $.montant, 'VARIANT') AS montant AS DOUBLE)) | 
| ---------------------------------------------------------------------- |
| 605619009.8098147                                                      |

Profil d'exécution de la requête n°5 :
- Rows read : 2 000 000
- Bytes read : 3.12 MB

La même somme sur la table en chaîne JSON :
```sql
-- 6. Additionner le champ montant dans la table en chaîne JSON (octets lus : voir le profil)
SELECT SUM(get_json_object(raw, '$.montant')::DOUBLE) FROM dbxlab.m02.evenements_str;
```

Résultat de la requête n°6 :

| sum(CAST(get_json_object(raw, $.montant) AS DOUBLE)) |
| ---------------------------------------------------- |
| 605619009.8098147                                    | 

Profil d'exécution de la requête n°6 :
- Rows read : 2 000 000
- Bytes read : 12.29 MB

Lecture du résultat :
- Le shredding a bien été activé par défaut : `delta.enableVariantShredding` vaut `true`, et les fonctions `variantShredding` et `variantType` sont déclarées dans le protocole. Aucune option ne l'a demandé à la création.
- Les deux requêtes renvoient la même somme, `605 619 009,81`, et lisent toutes deux 2 millions de lignes.
- La table `VARIANT` lit 3,12 Mo, contre 12,29 Mo pour la chaîne JSON, soit environ quatre fois moins. Le champ `montant`, rangé à part par le shredding, se lit seul, alors que la chaîne JSON doit être lue en entier, puis analysée.

### Ce que `VARIANT` refuse

**Démarche** : deux opérations interdites sur une colonne `VARIANT` sont tentées : un regroupement, puis un clustering. La même question est ensuite posée sur un champ extrait et typé.

Le regroupement par la colonne `VARIANT` :
```sql
-- 7. Regrouper par la colonne VARIANT (refus attendu)
SELECT raw, COUNT(*) FROM dbxlab.m02.evenements GROUP BY raw;
```

Résultat de la requête n°7 :
```text
[GROUP_EXPRESSION_TYPE_IS_NOT_ORDERABLE] The expression "raw" cannot be used as a grouping expression because its data type "VARIANT" is not an orderable data type. SQLSTATE: 42822; line 1, pos 57
```

Le clustering par la colonne `VARIANT` :
```sql
-- 8. Clusteriser par la colonne VARIANT (refus attendu)
ALTER TABLE dbxlab.m02.evenements CLUSTER BY (raw);
```

Résultat de la requête n°8 :
```text
[DELTA_CLUSTERING_COLUMNS_DATATYPE_NOT_SUPPORTED] CLUSTER BY is not supported because the following column(s): raw : VARIANT don't support data skipping.
```

Le regroupement par un champ extrait et typé :
```sql
-- 9. Regrouper par un champ extrait et typé : les trois caisses les plus actives
SELECT raw:caisse.id::INT AS caisse, COUNT(*) FROM dbxlab.m02.evenements
GROUP BY ALL ORDER BY 2 DESC LIMIT 3;
```

Résultat de la requête n°9 :

| caisse | count(1) |
| ------ | -------- |
| 30     | 6967     |
| 33     | 6903     |
| 256    | 6866     |

Lecture du résultat :
- Le regroupement est refusé parce que `VARIANT` n'est pas un type ordonnable (`GROUP_EXPRESSION_TYPE_IS_NOT_ORDERABLE`).
- Le clustering est refusé parce que la colonne ne prend pas en charge le data skipping (`DELTA_CLUSTERING_COLUMNS_DATATYPE_NOT_SUPPORTED`) : une clé de clustering doit avoir des statistiques.
- Une fois le champ `caisse.id` extrait et typé en `INT`, le regroupement fonctionne.

# Transactions multi-tables

## Présentation

**Le statut.** Les transactions sont GA pour les tables Delta et Iceberg managés par Unity Catalog. 
Une transaction regroupe plusieurs instructions SQL, sur une ou plusieurs tables : les modifications réussissent ensemble ou sont annulées ensemble. 
Deux syntaxes existent : `BEGIN ATOMIC … END;` pour une transaction non interactive, et `BEGIN TRANSACTION; … COMMIT;` pour une transaction interactive ([documentation officielle](https://docs.databricks.com/aws/en/transactions/)).

**Le prérequis : les catalog commits.** Chaque table écrite doit être managée par Unity Catalog et utiliser les catalog commits : le catalogue coordonne alors les commits de la table.
À la création, ils s'activent par `TBLPROPERTIES ('delta.feature.catalogManaged' = 'supported')`, et `catalogManaged` apparaît dans `tableFeatures` ([documentation officielle](https://docs.databricks.com/aws/en/delta/catalog-commits)). 
Une table existante peut aussi être convertie par `ALTER TABLE`, à partir du Runtime 18.0. 

**Le modèle.** Une transaction non interactive tourne sur tout SQL warehouse, sur le serverless et sur le Runtime 18.0 ou plus. 
Si l'une de ses instructions échoue, "Databricks automatically rolls back all changes" ([documentation officielle](https://docs.databricks.com/aws/en/transactions/transaction-modes)).
Une transaction interactive, envoyée en plusieurs appels, ne tourne que sur un SQL warehouse. Une erreur l'interrompt, et elle attend alors un `ROLLBACK` explicite. 
Dans les deux modes, les lectures sont répétables : un instantané de chaque table est pris au premier accès. 
Le contrôle de concurrence est **optimiste** : un conflit se découvre au commit, et la transaction échoue.

## Points d'attention

**Ni DDL ni time travel.** Une transaction n'accepte ni `CREATE`, ni `ALTER`, ni `DROP`. Elle n'accepte pas non plus `SHOW TABLES`, la lecture des tables système ou le time travel (`VERSION AS OF`). 
Elle lit ou modifie au plus 100 tables au total, et lit au plus 100 vues. Une transaction interactive inactive depuis 10 minutes est annulée, comme toute transaction qui dure plus de 48 heures. Le lineage enregistré reste, même après un rollback.

**L'optimisme se paie côté appelant.** Le conflit se découvre au commit, et c'est à l'appelant de rejouer la transaction. 
En mode non interactif, les conflits se détectent au niveau de la ligne quand la row-level concurrency est activée sur les tables cibles. 
En mode interactif, ils se détectent au niveau de la table, sauf pour un `INSERT` qui ne lit pas la table cible. 
Deux sessions interactives qui modifient deux lignes différentes de la même table peuvent donc entrer en conflit.

**Les catalog commits impactent le protocole.** `catalogManaged` est une fonction de table : un client doit la prendre en charge pour lire ou écrire la table.  Sur Databricks, il faut le Runtime 16.4 ou plus. 
Les catalog commits sont aussi incompatibles avec l'accès externe aux streaming tables et aux materialized views. 
Avant de les activer sur une table déjà lue par d'autres moteurs, il faut vérifier que ces moteurs les prennent en charge ([documentation officielle](https://docs.databricks.com/aws/en/delta/catalog-commits)).


## Lab

### Création des tables

**Démarche** : trois tables sont créées. Les tables `comptes` et `journal` ont les catalog commits, la table `journal_sans_cc` ne les a pas et sert de témoin dans le Lab suivant. Deux comptes sont ensuite insérés, puis la description de la table `comptes` montre la fonction `catalogManaged`.

Les requêtes SQL :
```sql
-- 1. Créer la table comptes, avec catalog commits (obligatoires pour une transaction)
CREATE TABLE dbxlab.m02.comptes (id INT, solde DECIMAL(10,2))
TBLPROPERTIES ('delta.feature.catalogManaged' = 'supported');

-- 2. Créer la table journal, avec catalog commits
CREATE TABLE dbxlab.m02.journal (ts TIMESTAMP, de INT, vers INT, montant DECIMAL(10,2))
TBLPROPERTIES ('delta.feature.catalogManaged' = 'supported');

-- 3. Créer la table journal_sans_cc, sans catalog commits
CREATE TABLE dbxlab.m02.journal_sans_cc (ts TIMESTAMP, de INT, vers INT, montant DECIMAL(10,2));

-- 4. Insérer deux comptes
INSERT INTO dbxlab.m02.comptes VALUES (1, 100.00), (2, 50.00);

-- 5. Décrire la table comptes (catalogManaged attendu dans tableFeatures)
DESCRIBE DETAIL dbxlab.m02.comptes;
```

Résultat de la requête n°5 :

| format | id                                   | name               | description | location                                                                                  | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                   | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                                                       | statistics                                                   | clusterByAuto |
| ------ | ------------------------------------ | ------------------ | ----------- | ----------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------- |
| delta  | 5ad371fe-d2ed-4733-9d81-4e493438b86e | dbxlab.m02.comptes | null        | .../unity-catalog/__unitystorage/catalogs/.../tables/4e257af4-d5c7-4739-a990-ae9441d1a86e | 2026-11-23T09:23:20.686Z | 2026-11-23T09:23:31.000Z | []               | []                | 1        | 1175        | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"true","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","catalogManaged","clustering","deletionVectors","domainMetadata","inCommitTimestamp","invariants","rowTracking","v2Checkpoint","vacuumProtocolCheck"] | {"numRowsDeletedByDeletionVectors":0,"numDeletionVectors":0} | true          |

Lecture du résultat :
- `catalogManaged` figure dans `tableFeatures` : la table `comptes` peut être écrite dans une transaction.
- Après l'insertion des deux comptes, la table compte un fichier de 1 175 octets.

### Le virement qui réussit, puis celui qui échoue

**Démarche** : un virement de 30 du compte 1 vers le compte 2 est d'abord exécuté dans une transaction non interactive, avec son écriture au journal. Le même virement est ensuite rejoué, avec une division par zéro dans la dernière instruction. Une transaction tente enfin d'écrire dans la table sans catalog commits.

Le premier virement, puis la lecture des soldes :
```sql
-- 6. Virer 30 du compte 1 vers le compte 2, dans une transaction
BEGIN ATOMIC
  UPDATE dbxlab.m02.comptes SET solde = solde - 30 WHERE id = 1;
  UPDATE dbxlab.m02.comptes SET solde = solde + 30 WHERE id = 2;
  INSERT INTO dbxlab.m02.journal VALUES (current_timestamp(), 1, 2, 30);
END;

-- 7. Lire les soldes
SELECT * FROM dbxlab.m02.comptes ORDER BY id;
```

Résultat de la requête n°7 :

| id  | solde |
| --- | ----- |
| 1   | 70.00 |
| 2   | 80.00 |

Le même virement, avec une division par zéro :
```sql
-- 8. Rejouer le virement, avec une division par zéro dans l'INSERT (rollback automatique attendu)
BEGIN ATOMIC
  UPDATE dbxlab.m02.comptes SET solde = solde - 30 WHERE id = 1;
  UPDATE dbxlab.m02.comptes SET solde = solde + 30 WHERE id = 2;
  INSERT INTO dbxlab.m02.journal VALUES (current_timestamp(), 1, 2, 30 / 0);
END;
```

Résultat de la requête n°8 :
```text
[INVALID_INLINE_TABLE.FAILED_SQL_EXPRESSION_EVALUATION] Invalid inline table. Failed to evaluate the SQL expression "(30 / 0)". Please check your syntax and ensure all required tables and columns are available. SQLSTATE: 42000; line 4, pos 33
```

La relecture des soldes :
```sql
-- 9. Relire les soldes
SELECT * FROM dbxlab.m02.comptes ORDER BY id;
```

Résultat de la requête n°9 :

| id  | solde |
| --- | ----- |
| 1   | 70.00 |
| 2   | 80.00 |

L'écriture, dans une transaction, dans la table sans catalog commits :
```sql
-- 10. Écrire dans la table sans catalog commits, dans une transaction (refus attendu)
BEGIN ATOMIC
  INSERT INTO dbxlab.m02.journal_sans_cc VALUES (current_timestamp(), 1, 2, 1);
END;
```

Résultat de la requête n°10 :
```text
[TRANSACTION_NOT_SUPPORTED.WRITE_NON_CATALOG_MANAGED_TABLE] Failed to execute the statement. Table `dbxlab`.`m02`.`journal_sans_cc` does not have table feature 'catalogManaged' enabled. Only tables with this feature enabled can be written to in a transaction. Please enable this feature and then retry the transaction.
```

Lecture du résultat :
- Le premier virement est validé : le compte 1 passe de 100 à 70, et le compte 2 de 50 à 80.
- Le second échoue sur l'évaluation de `30 / 0`, dans l'`INSERT` du journal. Les soldes restent à 70 et 80 : aucune modification n'est conservée.
- L'écriture dans `journal_sans_cc` est refusée (`TRANSACTION_NOT_SUPPORTED.WRITE_NON_CATALOG_MANAGED_TABLE`) : sans la fonction `catalogManaged`, une table ne peut pas être écrite dans une transaction.

### Ce que la transaction refuse

**Démarche** : deux transactions interactives sont ouvertes sur le SQL warehouse. La première écrit dans le journal, puis tente de créer une table. La seconde tente une lecture par time travel. Les instructions s'exécutent une à une.

La lecture du journal, à exécuter sur un SQL warehouse :
```sql
-- 11. Lire la table journal
SELECT * FROM dbxlab.m02.journal;
```

Résultat de la requête n°11 :

| ts                       | de  | vers | montant |
| ------------------------ | --- | ---- | ------- |
| 2026-11-23T09:24:03.520Z | 1   | 2    | 30.00   |

La première transaction interactive, à exécuter instruction par instruction :
```sql
-- 12. Ouvrir une transaction interactive, écrire, puis tenter un DDL (refus attendu)
BEGIN TRANSACTION;
INSERT INTO dbxlab.m02.journal VALUES (current_timestamp(), 2, 1, 5);
SELECT * FROM dbxlab.m02.journal;
CREATE TABLE dbxlab.m02.interdit (a INT);
SELECT * FROM dbxlab.m02.journal;
ROLLBACK;
-- Relire le journal après le rollback
SELECT * FROM dbxlab.m02.journal;
```

Résultat du bloc n°12 :
```text
[TRANSACTION_NOT_SUPPORTED.COMMAND] Failed to execute the statement. Command CreateTable is not supported in a transaction. For the list of supported commands, see https://docs.databricks.com/transactions/index.html#supported-operations.

[TRANSACTION_ROLLBACK_REQUIRED_AFTER_ABORT.PREVIOUS_QUERY_FAILURE] The current transaction has been aborted. Please run `ROLLBACK TRANSACTION` before continuing. Abort reason: The previous query in the transaction failed.
```

Résultat de la lecture qui suit le `ROLLBACK` :

| ts                       | de  | vers | montant |
| ------------------------ | --- | ---- | ------- |
| 2026-11-23T09:24:03.520Z | 1   | 2    | 30.00   |

La seconde transaction interactive, avec une lecture par time travel :
```sql
-- 13. Ouvrir une transaction interactive, puis tenter un time travel (refus attendu)
BEGIN TRANSACTION;
SELECT * FROM dbxlab.m02.comptes VERSION AS OF 1;
ROLLBACK;
```

Résultat du bloc n°13 :
```text
[TRANSACTION_NOT_SUPPORTED.TIME_TRAVEL_QUERY] Failed to execute the statement. Time travel queries are not supported in a transaction. Please remove the temporal specification when referring to table `dbxlab`.`m02`.`comptes` and then retry the transaction.
```

Lecture du résultat :
- Le journal ne contient qu'une écriture : celle du premier virement, de 30,00. Le virement annulé du Lab précédent n'y a rien laissé.
- Le `CREATE TABLE` est refusé (`TRANSACTION_NOT_SUPPORTED.COMMAND`). La transaction est alors interrompue : l'instruction suivante est refusée à son tour (`TRANSACTION_ROLLBACK_REQUIRED_AFTER_ABORT`), et seul un `ROLLBACK` permet de continuer.
- Après le `ROLLBACK`, le journal ne contient toujours que l'écriture du premier virement : la ligne insérée dans la transaction est abandonnée.
- La lecture par time travel est refusée (`TRANSACTION_NOT_SUPPORTED.TIME_TRAVEL_QUERY`).


# Lakebase et LTAP

## Présentation

**Lakebase** est un Postgres serverless géré par Databricks, avec l'autoscaling et la mise en veille (scale to zero). 

**Lakebase Search** est le moteur de recherche vectorielle, plein texte (BM25) et hybride intégré nativement à Databricks Lakebase Postgres. Il permet d'exécuter des recherches sémantiques et par mots-clés directement dans la base opérationnelle PostgreSQL, en rejoignant les résultats avec vos tables transactionnelles dans une seule requête SQL


**Architecture de stockage**. Il gère le stockage des données *(stockage d'objets cloud géré par Databricks)* via une architecture distribuée qui sépare complètement le calcul (compute) du stockage, héritée de la technologie Neon intégrée à Databricks. Le moteur PostgreSQL qui exécute vos requêtes est sans état (stateless) et ne conserve aucune copie des données sur son disque local ([documentation officielle](https://docs.databricks.com/aws/fr/oltp/projects/storage-architecture))


**Un projet** regroupe des branches et des calculs qui se mettent en veille. 
[Ses limites](https://docs.databricks.com/aws/en/oltp/projects/limitations) : 20 calculs actifs en même temps (limite par défaut), 500 branches, et une fenêtre d'historique réglable de 2 à 30 jours, 7 par défaut. 
Un [calcul autoscalé](https://docs.databricks.com/aws/en/oltp/projects/manage-computes) va de 0,5 à 64 CU. 
La mise en veille intervient après une inactivité réglable de 60 secondes à 7 jours, 24 heures par défaut. Au réveil, les identifiants restent valides, mais le contexte de session est réinitialisé ([documentation officielle](https://docs.databricks.com/aws/en/oltp/projects/scale-to-zero)).

**Les synced tables** servent une table Unity Catalog dans Postgres : elles « create a managed copy of your Unity Catalog data in Lakebase », en lecture seule pour les applications. Elles ont trois modes ([documentation officielle](https://docs.databricks.com/aws/en/oltp/projects/sync-tables)) :

| Mode       | Fonctionnement                                                                  | Quand l'utiliser                                         | Coût                                             |
| ---------- | ------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------ |
| Snapshot   | copie complète à chaque synchronisation                                         | plus de 10 % des lignes changent par cycle               | dix fois plus efficace dans ce cas               |
| Triggered  | incrémental, à la demande ou à intervalle, par le change data feed de la source | les lignes changent à un rythme connu                    | bon compromis, mais cher sous 5 min d'intervalle |
| Continuous | flux continu, quelques secondes de latence, 15 s d'intervalle au minimum        | les changements doivent apparaître presque en temps réel | le plus élevé                                    |

Le mode Continuous exige lui aussi un change data feed sur la source. 

**LTAP Direct Writes** accélère le chargement des synced tables : il écrit directement dans le stockage de la branche, sans passer par le calcul Postgres. Le chargement initial en profite dans tous les modes, et chaque synchronisation en profite en Snapshot. 
Il est désactivé par défaut : il se coche à la création de chaque synced table, et ne s'ajoute pas à une synced table existante. Il exige un projet en Postgres 16, 17 ou 18 ([documentation officielle](https://docs.databricks.com/aws/en/oltp/projects/sync-tables)).

**Cas d'usage.** Une application de réservation lit un stock calculé dans le lakehouse et écrit des réservations.
- **Avantages** : la synced table sert la lecture à faible latence. L'écriture va dans une table Postgres native, renvoyée vers le lakehouse par le change data feed de Lakebase, ou lue depuis le lakehouse une fois la base enregistrée dans Unity Catalog. Une seule plateforme, une seule gouvernance.
- **Inconvénients** : l'application lit un stock qui a le retard du mode choisi, et la fraîcheur se paie. Le change data feed de Lakebase est encore en Public Preview ([documentation officielle](https://docs.databricks.com/aws/en/oltp/projects/ltap-overview)).

## Points d'attention

**"Une seule copie" reste une promesse.** La page LTAP annonce "a single copy of data" et "one logical copy", tout en précisant que chaque moteur garde son format physique : des pages Postgres pour Lakebase, du Parquet pour les moteurs analytiques ([documentation officielle](https://docs.databricks.com/aws/en/oltp/projects/ltap-overview)). 
La page des synced tables parle, elle, d'une "managed copy" des données Unity Catalog dans Lakebase ([documentation officielle](https://docs.databricks.com/aws/en/oltp/projects/sync-tables)). En novembre 2026, ce que l'on manipule est donc une synchronisation, avec sa latence, son débit plafonné et son coût par mode.

**Postgres géré n'est pas votre Postgres.** Lakebase n'accepte ni les tablespaces, ni l'accès aux journaux Postgres, ni la connexion en superuser : le rôle `databricks_superuser` le remplace. Toute fonction qui exige le superuser ou un accès direct au système de fichiers local est refusée. 

**La veille efface la session.** Tables temporaires, requêtes préparées, verrous consultatifs, `LISTEN/NOTIFY` : tout disparaît quand le calcul se met en veille ([documentation officielle](https://docs.databricks.com/aws/en/oltp/projects/compatibility)). 
Pour les garder, il faut désactiver la veille, et le calcul reste alors actif en permanence ([documentation officielle](https://docs.databricks.com/aws/en/oltp/projects/manage-computes)).

**Les synced tables ont des plafonds.** Une table source alimente au plus 20 synced tables. Au-delà de 1 To, Databricks déconseille les tables à rafraîchir. La clé primaire est figée à la création. 


## Lab

### Création d'un projet Lakebase

**Démarche** : le client `psql` est installé sous WSL2. Un projet Lakebase jetable, `dbxlab-m02`, est ensuite créé à la plus petite capacité et avec la veille la plus courte. 
Il est supprimé au nettoyage du module. 
Une première requête lit la version de Postgres.

L'installation de `psql`, puis la création du projet Lakebase :
```bash
# 1. Installer le client psql
sudo zypper install -y postgresql17

# 2. Chercher l'exécutable psql
find /usr/lib* -name psql -type f 2>/dev/null

# 3. Ajouter le répertoire de l'exécutable psql au PATH
export PATH="/usr/lib/postgresql17/bin:$PATH"

# 4. Créer le projet Lakebase
# pg_version 17 : dans la plage 16 à 18 exigée par LTAP Direct Writes
# 0,5 CU en minimum et en maximum : le plancher, sans autoscaling
# suspend_timeout_duration 60s : le délai de mise en veille le plus court
databricks postgres create-project dbxlab-m02 -p dbxlab --json '{
  "spec": {
    "display_name": "dbxlab-m02",
    "pg_version": 17,
    "default_endpoint_settings": {
      "autoscaling_limit_min_cu": 0.5,
      "autoscaling_limit_max_cu": 0.5,
      "suspend_timeout_duration": "60s"
    }
  }
}'
```

Résultat de la commande n°4 :
```console
$ databricks postgres create-project dbxlab-m02 -p dbxlab --json '{
>   "spec": {
>     "display_name": "dbxlab-m02",
>     "pg_version": 17,
>     "default_endpoint_settings": {
>       "autoscaling_limit_min_cu": 0.5,
>       "autoscaling_limit_max_cu": 0.5,
>       "suspend_timeout_duration": "60s"
>     }
>   }
> }'
{
  …
  "name": "projects/dbxlab-m02",
  "project_id": "dbxlab-m02",
  "spec": {
    "default_endpoint_settings": {
      "autoscaling_limit_max_cu": 0.5,
      "autoscaling_limit_min_cu": 0.5,
      "suspend_timeout_duration": "60s"
    },
    "display_name": "dbxlab-m02",
    "pg_version": 17
  },
  "status": {
    …
    "default_branch": "projects/dbxlab-m02/branches/production",
    …
    "history_retention_duration": "604800s",
  …
  },
…
}
```

La lecture de la version de Postgres :
```bash
# 5. Lire la version de Postgres du projet
databricks psql --project dbxlab-m02 -p dbxlab -- -c "SELECT version();"
```

Résultat de la commande n°5 :
```console
$ databricks psql --project dbxlab-m02 -p dbxlab -- -c "SELECT version();"
Project: dbxlab-m02
Branch: production
Endpoint: primary
Connecting to read-write endpoint (idle, waking up)...

                                                         version                                                       
--------------------------------------------------------------------------------------------------------------------------
 PostgreSQL 17.12 (4d8000a) on aarch64-unknown-linux-gnu, compiled by gcc (Ubuntu 13.3.0-6ubuntu2~24.04.1) 13.3.0, 64-bit
(1 row)

```

Lecture du résultat :
- Le projet est créé avec une branche par défaut, `production`, et les réglages demandés : 0,5 CU en minimum et en maximum, mise en veille après 60 secondes.
- `history_retention_duration` vaut `604800s`, soit 7 jours : c'est la fenêtre d'historique par défaut.
- Le calcul était déjà en veille au moment de la connexion : `databricks psql` le réveille ("idle, waking up") avant d'exécuter la requête.
- Le projet tourne en PostgreSQL 17.12, sur une architecture ARM (`aarch64`).

### Le réveil efface la session

**Démarche** : une session `psql` est ouverte sur le projet. Une table temporaire et une requête préparée y sont créées, puis la session reste inactive 120 secondes, soit plus que le délai de veille de 60 secondes. La table et la requête sont ensuite rappelées.

La commande de connexion au projet :
```bash
# 6. Se connecter au projet
databricks psql --project dbxlab-m02 -p dbxlab
```

Résultat de la commande n°6 :
```console
$ databricks psql --project dbxlab-m02 -p dbxlab
Project: dbxlab-m02
Branch: production
Endpoint: primary
Connecting to read-write endpoint...
psql (17.12)
SSL connection (protocol: TLSv1.3, cipher: TLS_AES_256_GCM_SHA384, compression: off, ALPN: none)
Type "help" for help.

databricks_postgres=>
```

Les requêtes à saisir dans la session `psql`, jusqu'à la lecture de la table temporaire :
```sql
-- 7. Créer une table temporaire
CREATE TEMP TABLE t AS SELECT 1 AS x;

-- 8. Préparer une requête
PREPARE q AS SELECT now();

-- 9. Attendre 120 secondes, pour que le calcul se mette en veille
\! sleep 120

-- 10. Lire la table temporaire (erreur attendue : relation inexistante)
SELECT * FROM t;
```

Résultat de la requête n°10 :
```text
databricks_postgres=> ERROR:  relation "t" does not exist
```

L'exécution de la requête préparée, dans la même session `psql` :
```sql
-- 11. Exécuter la requête préparée (erreur attendue : requête préparée inexistante)
EXECUTE q;
```

Résultat de la requête n°11 :
```text
databricks_postgres=> ERROR:  prepared statement "q" does not exist
```

Lecture du résultat :
- La table temporaire `t` et la requête préparée `q` n'existent plus : la mise en veille a réinitialisé le contexte de session.
- Les deux requêtes reçoivent pourtant une réponse du serveur : le calcul s'est réveillé, et seul l'état de la session a disparu.

### Ce que Postgres géré refuse

**Démarche** : dans la même session `psql`, trois gestes courants sur un Postgres que l'on administre soi-même sont tentés : créer un tablespace, vérifier que l'on est superuser, puis modifier un paramètre du serveur par `ALTER SYSTEM`.

La création d'un tablespace, à saisir dans la session `psql` :
```sql
-- 12. Créer un tablespace (refus attendu)
CREATE TABLESPACE ts LOCATION '/tmp';
```

Résultat de la requête n°12 :
```text
databricks_postgres=> ERROR:  CREATE TABLESPACE is not supported on Lakebase
```

La lecture du rôle de l'utilisateur courant :
```sql
-- 13. Lire le rôle de l'utilisateur courant (rolsuper attendu à false)
SELECT rolname, rolsuper FROM pg_roles WHERE rolname = current_user;
```

Résultat de la requête n°13 :
```text
databricks_postgres=> SELECT rolname, rolsuper FROM pg_roles WHERE rolname = current_user;
              rolname              | rolsuper
-----------------------------------+----------
 lab.admin@dbxlab.fr | f
(1 row)
```

La modification d'un paramètre du serveur :
```sql
-- 14. Modifier un paramètre du serveur (refus attendu)
ALTER SYSTEM SET work_mem = '64MB';
```

Résultat de la requête n°14 :
```text
databricks_postgres=> ERROR:  permission denied to set parameter "work_mem"
```

Lecture du résultat :
- `CREATE TABLESPACE` est refusé par un message propre à Lakebase ("not supported on Lakebase").
- L'utilisateur courant, pourtant propriétaire du projet, n'est pas superuser : `rolsuper` vaut `f`.
- `ALTER SYSTEM` est refusé faute de droit : un paramètre ne se règle pas au niveau du serveur.

### La latence d'une copie

**Démarche** : une table source, `stock_app`, est créée avec une clé primaire et le change data feed, exigé par le mode Triggered. Une synced table en est tirée dans le projet Lakebase, en mode Triggered avec LTAP Direct Writes. Une valeur est ensuite modifiée dans la source, puis relue dans Postgres avant et après une synchronisation. Enfin, la structure de la source change : une colonne est ajoutée, une autre renommée.

Les requêtes SQL, dans l'éditeur SQL :
```sql
-- 15. Créer la table stock_app : clé primaire pour la synced table, change data feed pour le mode Triggered
CREATE TABLE dbxlab.m02.stock_app (
  produit_id INT NOT NULL,
  qte_dispo  INT,
  CONSTRAINT stock_app_pk PRIMARY KEY (produit_id))
TBLPROPERTIES ('delta.enableChangeDataFeed' = 'true');

-- 16. Alimenter la table stock_app à partir de la table produits
INSERT INTO dbxlab.m02.stock_app
SELECT produit_id, CAST(pmod(xxhash64(produit_id, 'stock'), 100) AS INT) FROM dbxlab.m02.produits;
```

Pour créer la synced table dans Catalog Explorer :
1. Allez dans `Catalog > dbxlab > m02`.
2. Cliquez sur la table `stock_app`.
3. Cliquez sur le bouton `Create`.
4. Sélectionnez l'option `Synced table`.
5. Renseignez les informations suivantes :
    1. `Destination > Name` : `dbxlab.m02.stock_app_synced` ;
    2. `Destination > Database type` : `Autoscaling` ;
    3. `Destination > Project / Branch / Postgres database` : `dbxlab-m02 / production / databricks_postgres` ;
    4. `Synchronization settings` : l'option `LTAP Direct Writes` activée ;
    5. `Synchronization settings > sync mode` : `On-demand`, puis `Triggered` sous `Advanced settings` ;
    6. `Pipeline settings > pipeline` : `Create new` ;
    7. `Schema > Primary key` : `produit_id`, avec l'option `unique` activée.
6. Cliquez sur le bouton `Create`.

Pour synchroniser les données :
1. Allez dans `Catalog > dbxlab > m02 > stock_app_synced`.
2. Cliquez sur le bouton `sync now`.

La première lecture du produit 1, dans la session `psql` :
```sql
-- 17. Sur psql : lire le produit 1 dans la synced table
SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
```

Résultat de la requête n°17 :
```text
databricks_postgres=> SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
 produit_id | qte_dispo
------------+-----------
          1 |         1
(1 row)
```

La modification de la source dans l'éditeur SQL, puis la relecture dans `psql` :
```sql
-- 18. Dans l'éditeur SQL : modifier le stock du produit 1 dans la table source
UPDATE dbxlab.m02.stock_app SET qte_dispo = -1 WHERE produit_id = 1;

-- 19. Sur psql : relire le produit 1 (aucune synchronisation lancée : ancienne valeur attendue)
SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
```

Résultat de la requête n°19 :
```text
databricks_postgres=> SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
 produit_id | qte_dispo
------------+-----------
          1 |         1
(1 row)
```

La synchronisation depuis Catalog Explorer, puis la relecture dans `psql` :
```sql
-- 20. Dans Catalog Explorer : lancer une synchronisation (sync now) et attendre le statut Completed

-- 21. Sur psql : relire le produit 1 (nouvelle valeur attendue)
SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
```

Résultat de la requête n°21 :
```text
databricks_postgres=> SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
 produit_id | qte_dispo
------------+-----------
          1 |        -1
(1 row)
```

Les changements de schéma dans l'éditeur SQL, une synchronisation, puis la relecture dans `psql` :
```sql
-- 22. Dans l'éditeur SQL : ajouter une colonne à la table source (changement additif)
ALTER TABLE dbxlab.m02.stock_app ADD COLUMN entrepot STRING;

-- 23. Dans l'éditeur SQL : activer le column mapping, nécessaire au renommage
ALTER TABLE dbxlab.m02.stock_app SET TBLPROPERTIES ('delta.columnMapping.mode' = 'name');

-- 24. Dans l'éditeur SQL : renommer la colonne qte_dispo en qte (changement non additif)
ALTER TABLE dbxlab.m02.stock_app RENAME COLUMN qte_dispo TO qte;

-- 25. Dans Catalog Explorer : lancer une synchronisation (sync now) et attendre le statut Completed

-- 26. Sur psql : relire le produit 1 (nouvelle structure attendue)
SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
```

Résultat de la requête n°26 :
```text
databricks_postgres=> SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
 produit_id | qte | entrepot
------------+-----+----------
          1 |  -1 |
(1 row)
```

Lecture du résultat :
- Avant toute modification, le produit 1 a un stock de 1 dans Postgres.
- Après l'`UPDATE` de la source, Postgres renvoie toujours 1 : la synced table est une copie, qui ne change qu'à la synchronisation.
- Après la synchronisation, Postgres renvoie -1. En mode Triggered, la latence de la copie est celle du déclenchement : ici, le clic sur `sync now`.
- Après l'ajout de `entrepot` et le renommage de `qte_dispo`, la synchronisation suivante fait apparaître les deux changements dans Postgres. La documentation n'accepte pourtant que les changements de schéma additifs en Triggered et en Continuous, et demande de recréer la synced table pour les autres.

### Une recherche plein texte dans la base opérationnelle

**Démarche** : Lakebase Search est activé sur le projet. Une table de trois passages est ensuite indexée par l'index BM25 de l'extension `lakebase_text`. Une recherche du mot « database » classe enfin les passages par pertinence.

> [!Warning]
> L'activation de Lakebase Search redémarre tous les calculs du projet et coupe les connexions actives. Elle ne se désactive plus, et exige Postgres 16 ou plus ([documentation officielle](https://docs.databricks.com/aws/en/oltp/projects/lakebase-search)). Elle est sans conséquence ici, puisque le projet est supprimé au nettoyage du module.

Pour activer Lakebase Search :
1. Allez dans `Compute > Lakebase`.
2. Cliquez sur le bouton `Go to Lakebase Postgres`.
3. Cliquez sur `dbxlab-m02`.
4. Cliquez sur `Project > Settings`.
5. Cliquez sur le bouton `Lakebase Search > Enable Lakebase Search`.

Les requêtes SQL, à saisir dans la session `psql` :
```sql
-- 27. Créer l'extension lakebase_text
CREATE EXTENSION IF NOT EXISTS lakebase_text;

-- 28. Créer la table documents, avec un vecteur de recherche généré à partir du passage
CREATE TABLE documents (
  id SERIAL PRIMARY KEY,
  passage TEXT,
  vector TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', passage)) STORED
);

-- 29. Insérer trois passages
INSERT INTO documents (passage) VALUES
  ('PostgreSQL is a powerful open source database'),
  ('Lakebase runs managed Postgres on Databricks'),
  ('Delta tables live in the lakehouse');

-- 30. Créer l'index BM25 sur le vecteur de recherche
CREATE INDEX documents_passage_bm25 ON documents USING lakebase_bm25 (vector);

-- 31. Rechercher le mot « database » (plus le score est bas, plus le passage est pertinent)
SELECT id, passage,
       vector <@> to_bm25query(to_tsvector('english', 'database'), 'documents_passage_bm25') AS score
FROM documents ORDER BY score;
```

Résultat de la requête n°31 :
```text
databricks_postgres=> SELECT id, passage,
databricks_postgres->        vector <@> to_bm25query(to_tsvector('english', 'database'), 'documents_passage_bm25') AS score
databricks_postgres-> FROM documents ORDER BY score;
 id |                    passage                    |       score
----+-----------------------------------------------+--------------------
  1 | PostgreSQL is a powerful open source database | -0.952982365702245
  2 | Lakebase runs managed Postgres on Databricks  |                 -0
  3 | Delta tables live in the lakehouse            |                 -0
(3 rows)
```

Lecture du résultat :
- Seul le premier passage contient "database" : il obtient le score le plus bas, environ -0,95, et arrive en tête.
- Les deux autres passages ne contiennent pas le mot : leur score est nul (`-0`).
- La recherche s'exécute dans la base opérationnelle elle-même, sur une table Postgres native, sans copie vers un moteur de recherche externe.

# Nettoyage du module

Le nettoyage supprime ce que le module a créé : le projet Lakebase, le pipeline de la synced table, le schéma `dbxlab.m02` et les fichiers locaux. 
L'option `External data access` du metastore reprend sa valeur par défaut, `false`. 
Le warehouse `dbxlab-wh` est seulement arrêté, car il sert à tout le parcours.

Les commandes :
```bash
# 1. Supprimer la synced table, puis définitivement le projet Lakebase (sans --purge, il resterait récupérable 7 jours)
databricks postgres delete-synced-table synced_tables/dbxlab.m02.stock_app_synced -p dbxlab
databricks postgres delete-project projects/dbxlab-m02 --purge -p dbxlab

# 2. Supprimer les pipelines du module (noms contenant dbxlab et m02)
databricks pipelines list-pipelines -o json -p dbxlab \
  | jq -r '.[] | select((.name // "") | (contains("dbxlab") and contains("m02"))) | .pipeline_id' \
  | while read -r id; do databricks pipelines delete "$id" -p dbxlab; done

# 3. Récupérer l'identifiant du metastore
MTS_ID=$(databricks metastores summary -p dbxlab -o json | jq -r '.metastore_id')

# 4. Désactiver l'accès externe aux données sur le metastore
databricks metastores update "$MTS_ID" -p dbxlab --json '{"external_access_enabled": false}'
```

La requête SQL, à exécuter sur le warehouse `dbxlab-wh` avant son arrêt :
```sql
-- 5. Supprimer le schéma m02 avec ses tables, ses droits et son EXTERNAL USE SCHEMA
DROP SCHEMA IF EXISTS dbxlab.m02 CASCADE;
```

Les commandes :
```bash
# 6. Récupérer l'identifiant du SQL warehouse
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 7. Arrêter le SQL warehouse (il est conservé pour les modules suivants)
databricks warehouses stop "$WH_ID" -p dbxlab

# 8. Supprimer le répertoire local du module
cd ..
rm -rf m02

# 9. Supprimer les variables d'environnement du module
unset MTS_ID WH_ID PAYLOAD DBX_HOST DBX_TOKEN
```

# Synthèse

## Ce que nous avons fait

Dans ce module, nous avons :
- créé une table Delta avec UniForm et suivi sa conversion en Iceberg, puis vu une table Iceberg managée refuser une colonne générée et des deletion vectors sans row tracking
- lu ces deux tables depuis le poste avec PyIceberg, par le catalogue REST Iceberg, après avoir ouvert l'accès externe sur le metastore et accordé `EXTERNAL USE SCHEMA`
- comparé le protocole de trois tables 
- converti une table partitionnée en liquid clustering, et divisé par trois environ les octets lus par une même agrégation
- constaté que predictive optimization, héritée du metastore, a lancé des `ANALYZE` et un `CLUSTERING` sans qu'aucun job ne soit créé, et qu'elle n'a choisi aucune clé pour une petite table en `CLUSTER BY AUTO`
- supprimé 1 % des lignes d'une table sans réécrire son fichier, grâce à un deletion vector, puis purgé ces lignes par `REORG TABLE … APPLY (PURGE)`
- vu le shredding de `VARIANT` activé d'office, une lecture environ quatre fois plus légère que sur une chaîne JSON, et le refus de regrouper ou de clusteriser une colonne `VARIANT`
- exécuté un virement entre deux tables dans une transaction, vu la transaction échouer sans rien conserver, puis refuser une table sans catalog commits, une instruction DDL et le time travel
- créé un projet Lakebase jetable, vu sa mise en veille effacer une table temporaire et une requête préparée, puis Postgres géré refuser un tablespace et `ALTER SYSTEM`, et constaté que l'utilisateur n'y est pas superuser
- mesuré la latence d'une synced table en mode Triggered, qui ne change qu'à la synchronisation, et lancé une recherche plein texte BM25 dans la base opérationnelle

## Mon point de vue

Ce module montre que chaque fonction de stockage a un prix, et que ce prix se lit dans le protocole des tables. 

Voici ce que je retiens :
- **Les valeurs par défaut écrivent le protocole à notre place** 
    - Une table créée sans option porte déjà huit fonctions, dont les deletion vectors et le row tracking. 
    - Avant d'ouvrir une table à un moteur externe, il faut lire sa liste `tableFeatures` : le numéro de version de Delta ou du Runtime ne suffit pas.
- **UniForm et Iceberg managé ne répondent pas au même besoin** 
    - UniForm convient quand Databricks reste le seul à écrire et que les autres moteurs lisent, au prix des deletion vectors. 
    - Iceberg managé convient quand d'autres moteurs écrivent, au prix des contraintes et des colonnes générées. 
    - Le choix se fait selon qui écrit, table par table.
- **La maintenance autonome se surveille comme une dépense** 
    - Predictive optimization a consommé des DBU sur des tables que personne n'a demandé d'optimiser, et n'a rien clusterisé sur la plus petite. 
    - Il faut suivre ses opérations dans `system.storage.predictive_optimization_operations_history`, au même titre qu'un job.
- **Un effacement RGPD se fait en trois temps** 
    - Le `DELETE` masque les lignes, `REORG … APPLY (PURGE)` réécrit le fichier, et seul `VACUUM` retire l'ancien fichier du stockage. 
    - Une procédure d'effacement qui s'arrête au `DELETE` laisse les données lisibles sur le stockage.
- **Avec `VARIANT`, le modèle reste à définir** 
    - Le shredding allège la lecture sans effort, mais une colonne `VARIANT` ne se regroupe pas et ne sert pas de clé de clustering. 
    - Les champs utilisés pour filtrer ou regrouper doivent être extraits et typés, dans le pipeline ou dans une vue.
- **Une transaction multi-tables ne dispense pas de gérer les conflits** 
    - Le conflit se découvre au commit, et c'est à l'application de rejouer la transaction. Les tables concernées doivent avoir les catalog commits, ce qui relève leur protocole : il faut vérifier les lecteurs externes avant de les activer.
- **Lakebase reste une copie et un Postgres géré** 
    - La synced table a la latence de son mode de synchronisation, et la veille efface l'état de session. 
    - Une application qui s'appuie sur des tables temporaires, des requêtes préparées ou une fraîcheur à la seconde doit être conçue en conséquence. 
    - Les procédures d'exploitation d'un Postgres auto-géré ne se transposent pas.


# Glossaire

- **Branche (Lakebase)** : Copie isolée d'une base Lakebase, créée à partir d'une branche parente, à la manière d'une branche Git : ses changements n'affectent pas la parente.
- **Catalog commits** : Mode dans lequel le catalogue Unity Catalog coordonne les commits (validations d'écriture) d'une table.
- **Change data feed** : Fonction qui suit les changements, ligne par ligne, entre les versions d'une table.
- **DBU (Databricks Unit)** : Unité normalisée de puissance de calcul, qui sert de base à la facturation de Databricks.
- **Deletion vectors (vecteurs de suppression)** : Marques, dans les métadonnées d'une table, sur les lignes supprimées ou modifiées. Elles évitent de réécrire aussitôt le fichier Parquet.
- **LTAP (Lake Transactional/Analytical Processing)** : Architecture qui sert les charges transactionnelles et analytiques depuis une même couche de stockage, sous une même gouvernance.
- **Scale-to-zero (mise en veille)** : Réduction à zéro de la capacité d'un service inactif.
- **Shredding** : Rangement des champs les plus fréquents d'une colonne `VARIANT` dans des colonnes séparées du fichier Parquet.
- **SKU** : Référence de facturation d'un produit, à laquelle correspond un prix.
- **Synced table** : Copie gérée, dans Lakebase, d'une table Unity Catalog, que les applications lisent dans Postgres.
- **Time travel** : Interrogation d'une version antérieure d'une table, désignée par un numéro de version ou une date.

# Annexe : les commandes par partie

Chaque bloc reprend les commandes, les requêtes ou le code d'un Lab, sans leurs résultats, dans leur ordre d'apparition dans l'article. Lisez la partie avant de l'exécuter, et avancez pas à pas pour comparer vos résultats à ceux de l'article. Si une commande attend une saisie, les lignes collées à sa suite risquent de ne pas s'exécuter comme prévu.

> [!Note]
> Les commandes de la partie [Nettoyage du module](#nettoyage-du-module) sont volontairement absentes de cette annexe, car elles suppriment des objets.

## Initialisation du module

Retour à la partie : [Lab : initialisation du module](#lab--initialisation-du-module).

- Droits requis pour modifier les tags du warehouse : utilisateur autorisé à le modifier.

Les commandes :
```bash
# 1. Définir le tag à poser
TAG_KEY="module"
TAG_VALUE="m02"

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
CREATE SCHEMA IF NOT EXISTS dbxlab.m02
  COMMENT 'dbxlab - module m02';
```

Les requêtes SQL :
```sql
-- 8. Créer le jeu de données
-- Table magasins
CREATE OR REPLACE TABLE dbxlab.m02.magasins AS
SELECT CAST(id AS INT) AS magasin_id,
       concat('Ville-', lpad(CAST(id AS STRING), 2, '0')) AS ville,
       element_at(array('IDF', 'Nord', 'Est', 'Ouest', 'Sud'),
                  -- tirage déterministe de la région
                  CAST(pmod(xxhash64(id, 'region'), 5) AS INT) + 1) AS region
FROM range(1, 41);

-- Table produits
CREATE OR REPLACE TABLE dbxlab.m02.produits AS
SELECT CAST(id AS INT) AS produit_id,
       concat('Produit-', lpad(CAST(id AS STRING), 3, '0')) AS libelle,
       element_at(array('Alimentaire', 'Boissons', 'Hygiène', 'Maison',
                        'Jardin', 'Textile', 'Jouets', 'High-tech'),
                  CAST(pmod(xxhash64(id, 'categorie'), 8) AS INT) + 1) AS categorie,
       -- prix de 5.00 à 199.99
       CAST(5 + pmod(xxhash64(id, 'prix'), 19500) / 100 AS DECIMAL(7,2)) AS prix_catalogue
FROM range(1, 501);

-- Table clients
CREATE OR REPLACE TABLE dbxlab.m02.clients AS
SELECT id AS client_id,
       -- 20 % de clients PRO
       IF(pmod(xxhash64(id, 'segment'), 10) < 2, 'PRO', 'PART') AS segment,
       date_add(DATE'2023-01-01', CAST(pmod(xxhash64(id, 'inscription'), 1400) AS INT)) AS date_inscription
FROM range(1, 200001);

-- Table ventes
CREATE OR REPLACE TABLE dbxlab.m02.ventes AS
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
JOIN dbxlab.m02.produits p ON v.produit_id = p.produit_id;

-- 9. Vérifier le contenu de la table ventes
SELECT COUNT(*) AS n, SUM(qte) AS qte, SUM(qte * prix_unit) AS brut,
       COUNT_IF(statut = 'VALIDEE') AS validees
FROM dbxlab.m02.ventes;
```

Les commandes :
```bash
# 10. Créer le répertoire du module et s'y placer
mkdir -p m02 && cd m02

# 11. Initialiser un projet uv minimal avec Python 3.12
uv init --bare --name dbxlab-m02 --python 3.12

# 12. Ajouter PyIceberg 0.10.0 avec PyArrow, puis pandas 3.1.1
uv add "pyiceberg[pyarrow]==0.10.0"
uv add "pandas==3.1.1"

# 13. Afficher la version de PyIceberg installée
uv run python -c "import pyiceberg; print(pyiceberg.__version__)"
```

## Formats : UniForm

Retour à la partie : [UniForm : la version Iceberg suit la version Delta](#uniform--la-version-iceberg-suit-la-version-delta).

Les requêtes SQL :
```sql
-- 1. Créer la table ventes_uniform avec UniForm
-- - columnMapping.mode id : recommandé pour la compatibilité
-- - enableIcebergCompatV2 : compatibilité Iceberg v2
-- - universalFormat.enabledFormats : génère les métadonnées Iceberg
-- - enableDeletionVectors false : incompatible avec les lectures Iceberg
CREATE TABLE dbxlab.m02.ventes_uniform
TBLPROPERTIES (
  'delta.columnMapping.mode' = 'id',
  'delta.enableIcebergCompatV2' = 'true',
  'delta.universalFormat.enabledFormats' = 'iceberg',
  'delta.enableDeletionVectors' = 'false'
) AS SELECT * FROM dbxlab.m02.ventes WHERE id < 1000000;

-- 2. Décrire la table (section Delta Uniform Iceberg : Converted delta version)
DESCRIBE EXTENDED dbxlab.m02.ventes_uniform;

-- 3. Insérer 1 000 ventes
INSERT INTO dbxlab.m02.ventes_uniform SELECT * FROM dbxlab.m02.ventes WHERE id BETWEEN 1000000 AND 1000999;

-- 4. Lire l'historique : version Delta après l'insertion
DESCRIBE HISTORY dbxlab.m02.ventes_uniform;

-- 5. Décrire à nouveau la table
DESCRIBE EXTENDED dbxlab.m02.ventes_uniform;
```

## Formats : les refus

Retour à la partie : [Ce que chaque format refuse](#ce-que-chaque-format-refuse).

- Plusieurs requêtes sont refusées volontairement : exécutez-les une par une, car une exécution groupée peut s'arrêter à la première erreur.

Les requêtes SQL :
```sql
-- 6. Créer la table Iceberg managée ventes_ice, clusterisée par date_vente
CREATE TABLE dbxlab.m02.ventes_ice USING ICEBERG CLUSTER BY (date_vente)
TBLPROPERTIES (
  'delta.enableDeletionVectors' = 'false',
  'delta.enableRowTracking' = 'false'
)
AS SELECT * FROM dbxlab.m02.ventes WHERE id < 1000000;

-- 7. Décrire la table ventes_ice (Provider : iceberg attendu)
DESCRIBE EXTENDED dbxlab.m02.ventes_ice;

-- 8. Créer une table Iceberg avec une colonne générée (refus attendu)
CREATE TABLE dbxlab.m02.ice_genere (a INT, b INT GENERATED ALWAYS AS (a * 2)) USING ICEBERG;

-- 9. Ajouter une contrainte CHECK (refus attendu)
ALTER TABLE dbxlab.m02.ventes_ice ADD CONSTRAINT qte_positive CHECK (qte > 0);

-- 10. Activer les deletion vectors (refus attendu)
ALTER TABLE dbxlab.m02.ventes_ice SET TBLPROPERTIES ('delta.enableDeletionVectors' = 'true');
```

## Formats : lire depuis le poste

Retour à la partie : [Lire depuis le poste, comme un moteur externe](#lire-depuis-le-poste-comme-un-moteur-externe).

- Notez la valeur initiale de `external_access_enabled` avant de la modifier : le nettoyage la remet à `false`. Si elle était `true`, rétablissez-la à la main.
- La commande n°15 part du répertoire parent de `m02`.
- Le script est lancé une première fois sans le privilège `EXTERNAL USE SCHEMA`, puis relancé après la requête n°19.
- Adaptez l'adresse e-mail de la requête n°19.
- Le jeton expire au bout d'une heure : relancez la commande n°16 au-delà.

Les commandes :
```bash
# 11. Lire l'état de l'accès externe sur le metastore
databricks metastores summary -p dbxlab -o json | jq '{metastore_id, region, external_access_enabled}'

# 12. Récupérer l'identifiant du metastore
MTS_ID=$(databricks metastores summary -p dbxlab -o json | jq -r '.metastore_id')

# 13. Vérifier la variable
echo $MTS_ID

# 14. Activer l'accès externe sur le metastore
databricks metastores update $MTS_ID -p dbxlab --json '{"external_access_enabled": true}'
```

Les commandes :
```bash
# 15. Se placer dans le répertoire m02 (depuis le répertoire parent)
cd m02

# 16. Récupérer l'hôte du workspace et un jeton OAuth (variables DBX_*)
export DBX_HOST=$(databricks auth env --profile dbxlab | jq -r .env.DATABRICKS_HOST)
export DBX_TOKEN=$(databricks auth token -p dbxlab | jq -r .access_token)

# 17. Créer le script Python read_iceberg.py
cat > read_iceberg.py <<'EOF'
import os
from pyiceberg.catalog.rest import RestCatalog

catalog = RestCatalog(
    "dbxlab",
    # endpoint REST Iceberg d'Unity Catalog
    uri=f"{os.environ['DBX_HOST']}/api/2.1/unity-catalog/iceberg-rest",
    # nom du catalogue Unity Catalog
    warehouse="dbxlab",
    # jeton OAuth issu du profil de la CLI
    token=os.environ["DBX_TOKEN"],
)
print(catalog.list_tables("m02"))
for name in ("m02.ventes_uniform", "m02.ventes_ice"):
    t = catalog.load_table(name)
    print(name, "format-version", t.metadata.format_version, "snapshot", t.current_snapshot().snapshot_id)
    try:
        # lecture S3 avec les identifiants temporaires fournis par le catalogue
        print(t.scan(limit=5).to_arrow().to_pandas())
    except Exception as e:
        # un refus d'accès au stockage est aussi un résultat
        print("read refused:", type(e).__name__, str(e)[:200])
EOF

# 18. Exécuter le script
uv run python read_iceberg.py
```

La requête SQL :
```sql
-- 19. Accorder le privilège EXTERNAL USE SCHEMA sur le schéma du module à l'utilisateur
GRANT EXTERNAL USE SCHEMA ON SCHEMA dbxlab.m02 TO `lab.admin@dbxlab.fr`;
```

La commande :
```bash
# 20. Relancer le script
uv run python read_iceberg.py
```

## Formats : protocole des tables

Retour à la partie : [Le protocole de chaque table](#le-protocole-de-chaque-table).

Les requêtes SQL :
```sql
-- 21. Lire la version du moteur qui répond (Runtime ou DBSQL)
SELECT current_version() AS v;

-- 22. Lire le protocole de la table ventes (minReaderVersion, minWriterVersion, tableFeatures)
DESCRIBE DETAIL dbxlab.m02.ventes;

-- 23. Lire le protocole de la table ventes_uniform (columnMapping et icebergCompatV2 attendus)
DESCRIBE DETAIL dbxlab.m02.ventes_uniform;

-- 24. Lire le protocole de la table ventes_ice
DESCRIBE DETAIL dbxlab.m02.ventes_ice;
```

## Disposition : liquid clustering

Retour à la partie : [Du partitionnement au clustering](#du-partitionnement-au-clustering).

- Relevez le profil d'exécution des requêtes n°2 et n°7 pour comparer les octets lus.

Les requêtes SQL :
```sql
-- 1. Créer la table ventes_part, partitionnée par jour (669 jours, donc 669 partitions)
CREATE TABLE dbxlab.m02.ventes_part PARTITIONED BY (date_vente)
AS SELECT * FROM dbxlab.m02.ventes;

-- 2. Exécuter une agrégation filtrée sur un client
SELECT SUM(qte) FROM dbxlab.m02.ventes_part WHERE client_id = 4242;

-- 3. Remplacer le partitionnement par le liquid clustering (Runtime 18.1 ou plus)
ALTER TABLE dbxlab.m02.ventes_part
  REPLACE PARTITIONED BY WITH CLUSTER BY (client_id, date_vente);

-- 4. Reclusteriser les données existantes
OPTIMIZE dbxlab.m02.ventes_part FULL;

-- 5. Décrire la table (partitionColumns vide, clusteringColumns renseigné attendus)
DESCRIBE DETAIL dbxlab.m02.ventes_part;

-- 6. Lire l'historique (opérations de conversion attendues)
DESCRIBE HISTORY dbxlab.m02.ventes_part;

-- 7. Exécuter à nouveau la même agrégation
SELECT SUM(qte) FROM dbxlab.m02.ventes_part WHERE client_id = 4242;
```

## Disposition : maintenance

Retour à la partie : [La maintenance que l'on ne lance pas](#la-maintenance-que-lon-ne-lance-pas).

- La requête n°10 se lance environ 25 heures après la n°9.
- Les enregistrements de la table système lue par la requête n°11 arrivent en général sous 12 heures.

Les requêtes SQL :
```sql
-- 8. Lire l'état de predictive optimization sur le schéma m02 (activé, hérité ou non)
DESCRIBE SCHEMA EXTENDED dbxlab.m02;

-- 9. Créer la table ventes_auto, avec le choix automatique des clés de clustering
CREATE TABLE dbxlab.m02.ventes_auto CLUSTER BY AUTO
AS SELECT * FROM dbxlab.m02.ventes WHERE id < 2000000;

-- 10. Décrire la table ventes_auto, environ 25 heures après sa création (clusterByAuto et clés choisies)
DESCRIBE TABLE EXTENDED dbxlab.m02.ventes_auto;
```

La requête SQL :
```sql
-- 11. Lire les cinq dernières opérations de predictive optimization sur le schéma m02 (trois derniers jours)
SELECT *
FROM system.storage.predictive_optimization_operations_history
WHERE catalog_name = 'dbxlab'
  AND schema_name = 'm02'
  AND start_time >= current_timestamp() - INTERVAL 3 DAYS
ORDER BY start_time DESC
LIMIT 5;
```

## Disposition : deletion vectors

Retour à la partie : [Supprimer sans réécrire](#supprimer-sans-réécrire).

Les requêtes SQL :
```sql
-- 12. Créer la table ventes_dv, avec les deletion vectors activés sur cette seule table
CREATE TABLE dbxlab.m02.ventes_dv
TBLPROPERTIES ('delta.enableDeletionVectors' = 'true')
AS SELECT * FROM dbxlab.m02.ventes WHERE id < 2000000;

-- 13. Décrire la table avant la suppression (numFiles, sizeInBytes)
DESCRIBE DETAIL dbxlab.m02.ventes_dv;

-- 14. Supprimer 1 % des lignes
DELETE FROM dbxlab.m02.ventes_dv WHERE pmod(id, 100) = 0;

-- 15. Décrire la table après la suppression (fichiers inchangés si des deletion vectors ont été écrits)
DESCRIBE DETAIL dbxlab.m02.ventes_dv;

-- 16. Lire l'historique (operationMetrics du DELETE)
DESCRIBE HISTORY dbxlab.m02.ventes_dv;

-- 17. Appliquer physiquement la suppression (réécriture des fichiers)
REORG TABLE dbxlab.m02.ventes_dv APPLY (PURGE);

-- 18. Décrire la table après la réécriture
DESCRIBE DETAIL dbxlab.m02.ventes_dv;
```

## Disposition : compatibilité

Retour à la partie : [Le prix de la compatibilité](#le-prix-de-la-compatibilité).

Les requêtes SQL :
```sql
-- 19. Créer la table proto, sans deletion vectors
CREATE TABLE dbxlab.m02.proto (id INT, montant INT)
TBLPROPERTIES ('delta.enableDeletionVectors' = 'false');

-- 20. Décrire la table (protocole de départ)
DESCRIBE DETAIL dbxlab.m02.proto;

-- 21. Activer les deletion vectors
ALTER TABLE dbxlab.m02.proto SET TBLPROPERTIES ('delta.enableDeletionVectors' = 'true');

-- 22. Décrire la table (deletionVectors attendu dans tableFeatures)
DESCRIBE DETAIL dbxlab.m02.proto;

-- 23. Activer le type widening
ALTER TABLE dbxlab.m02.proto SET TBLPROPERTIES ('delta.enableTypeWidening' = 'true');

-- 24. Insérer deux lignes
INSERT INTO dbxlab.m02.proto VALUES (1, 10), (2, 20);

-- 25. Élargir la colonne montant de INT à BIGINT (sans réécriture des fichiers)
ALTER TABLE dbxlab.m02.proto ALTER COLUMN montant TYPE BIGINT;

-- 26. Décrire la table (typeWidening attendu dans tableFeatures)
DESCRIBE DETAIL dbxlab.m02.proto;

-- 27. Lire l'historique (aucune métrique d'écriture attendue pour l'élargissement)
DESCRIBE HISTORY dbxlab.m02.proto;
```

## VARIANT : shredding

Retour à la partie : [Le shredding que l'on ne voit pas](#le-shredding-que-lon-ne-voit-pas).

- Relevez le profil d'exécution des requêtes n°5 et n°6 pour comparer les octets lus.

Les requêtes SQL :
```sql
-- 1. Créer la table evenements, avec une colonne VARIANT
CREATE TABLE dbxlab.m02.evenements (id BIGINT, raw VARIANT);

-- 2. Insérer 2 millions d'événements (champ options présent dans 10 % des cas)
INSERT INTO dbxlab.m02.evenements
SELECT id, parse_json(to_json(named_struct(
  'caisse', named_struct('id', pmod(xxhash64(id, 'caisse'), 300), 'version', '4.2'),
  'montant', qte * prix_unit,
  'options', IF(pmod(id, 10) = 0, named_struct('fidelite', true), NULL))))
FROM dbxlab.m02.ventes WHERE id < 2000000;

-- 3. Lire les propriétés de la table (shredding activé par défaut ?)
SHOW TBLPROPERTIES dbxlab.m02.evenements;

-- 4. Créer la table jumelle evenements_str, avec les mêmes événements en chaîne JSON
CREATE TABLE dbxlab.m02.evenements_str AS SELECT id, to_json(raw) AS raw FROM dbxlab.m02.evenements;

-- 5. Additionner le champ montant dans la table VARIANT (octets lus : voir le profil)
SELECT SUM(raw:montant::DOUBLE) FROM dbxlab.m02.evenements;

-- 6. Additionner le champ montant dans la table en chaîne JSON (octets lus : voir le profil)
SELECT SUM(get_json_object(raw, '$.montant')::DOUBLE) FROM dbxlab.m02.evenements_str;
```

## VARIANT : les refus

Retour à la partie : [Ce que VARIANT refuse](#ce-que-variant-refuse).

- Plusieurs requêtes sont refusées volontairement : exécutez-les une par une, car une exécution groupée peut s'arrêter à la première erreur.

Les requêtes SQL :
```sql
-- 7. Regrouper par la colonne VARIANT (refus attendu)
SELECT raw, COUNT(*) FROM dbxlab.m02.evenements GROUP BY raw;

-- 8. Clusteriser par la colonne VARIANT (refus attendu)
ALTER TABLE dbxlab.m02.evenements CLUSTER BY (raw);

-- 9. Regrouper par un champ extrait et typé : les trois caisses les plus actives
SELECT raw:caisse.id::INT AS caisse, COUNT(*) FROM dbxlab.m02.evenements
GROUP BY ALL ORDER BY 2 DESC LIMIT 3;
```

## Transactions : les tables

Retour à la partie : [Création des tables](#création-des-tables).

Les requêtes SQL :
```sql
-- 1. Créer la table comptes, avec catalog commits (obligatoires pour une transaction)
CREATE TABLE dbxlab.m02.comptes (id INT, solde DECIMAL(10,2))
TBLPROPERTIES ('delta.feature.catalogManaged' = 'supported');

-- 2. Créer la table journal, avec catalog commits
CREATE TABLE dbxlab.m02.journal (ts TIMESTAMP, de INT, vers INT, montant DECIMAL(10,2))
TBLPROPERTIES ('delta.feature.catalogManaged' = 'supported');

-- 3. Créer la table journal_sans_cc, sans catalog commits
CREATE TABLE dbxlab.m02.journal_sans_cc (ts TIMESTAMP, de INT, vers INT, montant DECIMAL(10,2));

-- 4. Insérer deux comptes
INSERT INTO dbxlab.m02.comptes VALUES (1, 100.00), (2, 50.00);

-- 5. Décrire la table comptes (catalogManaged attendu dans tableFeatures)
DESCRIBE DETAIL dbxlab.m02.comptes;
```

## Transactions : les virements

Retour à la partie : [Le virement qui réussit, puis celui qui échoue](#le-virement-qui-réussit-puis-celui-qui-échoue).

- Plusieurs requêtes sont refusées volontairement : exécutez-les une par une, car une exécution groupée peut s'arrêter à la première erreur.

Les requêtes SQL :
```sql
-- 6. Virer 30 du compte 1 vers le compte 2, dans une transaction
BEGIN ATOMIC
  UPDATE dbxlab.m02.comptes SET solde = solde - 30 WHERE id = 1;
  UPDATE dbxlab.m02.comptes SET solde = solde + 30 WHERE id = 2;
  INSERT INTO dbxlab.m02.journal VALUES (current_timestamp(), 1, 2, 30);
END;

-- 7. Lire les soldes
SELECT * FROM dbxlab.m02.comptes ORDER BY id;

-- 8. Rejouer le virement, avec une division par zéro dans l'INSERT (rollback automatique attendu)
BEGIN ATOMIC
  UPDATE dbxlab.m02.comptes SET solde = solde - 30 WHERE id = 1;
  UPDATE dbxlab.m02.comptes SET solde = solde + 30 WHERE id = 2;
  INSERT INTO dbxlab.m02.journal VALUES (current_timestamp(), 1, 2, 30 / 0);
END;

-- 9. Relire les soldes
SELECT * FROM dbxlab.m02.comptes ORDER BY id;

-- 10. Écrire dans la table sans catalog commits, dans une transaction (refus attendu)
BEGIN ATOMIC
  INSERT INTO dbxlab.m02.journal_sans_cc VALUES (current_timestamp(), 1, 2, 1);
END;
```

## Transactions : les refus

Retour à la partie : [Ce que la transaction refuse](#ce-que-la-transaction-refuse).

- Exécutez les instructions une à une sur un SQL warehouse.
- Après le refus du `CREATE TABLE`, la transaction est interrompue : seul un `ROLLBACK` permet de continuer.

Les requêtes SQL, à exécuter une à une sur un SQL warehouse :
```sql
-- 11. Lire la table journal
SELECT * FROM dbxlab.m02.journal;

-- 12. Ouvrir une transaction interactive, écrire, puis tenter un DDL (refus attendu)
BEGIN TRANSACTION;
INSERT INTO dbxlab.m02.journal VALUES (current_timestamp(), 2, 1, 5);
SELECT * FROM dbxlab.m02.journal;
CREATE TABLE dbxlab.m02.interdit (a INT);
SELECT * FROM dbxlab.m02.journal;
ROLLBACK;
-- Relire le journal après le rollback
SELECT * FROM dbxlab.m02.journal;

-- 13. Ouvrir une transaction interactive, puis tenter un time travel (refus attendu)
BEGIN TRANSACTION;
SELECT * FROM dbxlab.m02.comptes VERSION AS OF 1;
ROLLBACK;
```

## Lakebase : le projet

Retour à la partie : [Création d'un projet Lakebase](#création-dun-projet-lakebase).

- La commande n°1 utilise `sudo` et peut demander un mot de passe : lancez-la seule.

Les commandes :
```bash
# 1. Installer le client psql
sudo zypper install -y postgresql17

# 2. Chercher l'exécutable psql
find /usr/lib* -name psql -type f 2>/dev/null

# 3. Ajouter le répertoire de l'exécutable psql au PATH
export PATH="/usr/lib/postgresql17/bin:$PATH"

# 4. Créer le projet Lakebase
# pg_version 17 : dans la plage 16 à 18 exigée par LTAP Direct Writes
# 0,5 CU en minimum et en maximum : le plancher, sans autoscaling
# suspend_timeout_duration 60s : le délai de mise en veille le plus court
databricks postgres create-project dbxlab-m02 -p dbxlab --json '{
  "spec": {
    "display_name": "dbxlab-m02",
    "pg_version": 17,
    "default_endpoint_settings": {
      "autoscaling_limit_min_cu": 0.5,
      "autoscaling_limit_max_cu": 0.5,
      "suspend_timeout_duration": "60s"
    }
  }
}'

# 5. Lire la version de Postgres du projet
databricks psql --project dbxlab-m02 -p dbxlab -- -c "SELECT version();"
```

## Lakebase : réveil et session

Retour à la partie : [Le réveil efface la session](#le-réveil-efface-la-session).

- Saisissez les requêtes dans la session `psql` ouverte par la commande n°6.
- Attendez 120 secondes avant la requête n°10, pour que le calcul se mette en veille.

La commande de connexion au projet :
```bash
# 6. Se connecter au projet
databricks psql --project dbxlab-m02 -p dbxlab
```

Les requêtes SQL, à saisir dans la session `psql` :
```sql
-- 7. Créer une table temporaire
CREATE TEMP TABLE t AS SELECT 1 AS x;

-- 8. Préparer une requête
PREPARE q AS SELECT now();

-- 9. Attendre 120 secondes, pour que le calcul se mette en veille
\! sleep 120

-- 10. Lire la table temporaire (erreur attendue : relation inexistante)
SELECT * FROM t;

-- 11. Exécuter la requête préparée (erreur attendue : requête préparée inexistante)
EXECUTE q;
```

## Lakebase : les refus

Retour à la partie : [Ce que Postgres géré refuse](#ce-que-postgres-géré-refuse).

- Les trois requêtes se saisissent dans la session `psql` ; la première et la dernière sont refusées volontairement.

Les requêtes SQL, à saisir dans la session `psql` :
```sql
-- 12. Créer un tablespace (refus attendu)
CREATE TABLESPACE ts LOCATION '/tmp';

-- 13. Lire le rôle de l'utilisateur courant (rolsuper attendu à false)
SELECT rolname, rolsuper FROM pg_roles WHERE rolname = current_user;

-- 14. Modifier un paramètre du serveur (refus attendu)
ALTER SYSTEM SET work_mem = '64MB';
```

## Lakebase : synced table

Retour à la partie : [La latence d'une copie](#la-latence-dune-copie).

- Entre les deux blocs, créez la synced table dans Catalog Explorer, puis synchronisez-la, comme le décrit le Lab.
- Ne collez pas le second bloc d'un seul coup : il alterne entre la session `psql`, l'éditeur SQL et Catalog Explorer.

Les requêtes SQL, dans l'éditeur SQL :
```sql
-- 15. Créer la table stock_app : clé primaire pour la synced table, change data feed pour le mode Triggered
CREATE TABLE dbxlab.m02.stock_app (
  produit_id INT NOT NULL,
  qte_dispo  INT,
  CONSTRAINT stock_app_pk PRIMARY KEY (produit_id))
TBLPROPERTIES ('delta.enableChangeDataFeed' = 'true');

-- 16. Alimenter la table stock_app à partir de la table produits
INSERT INTO dbxlab.m02.stock_app
SELECT produit_id, CAST(pmod(xxhash64(produit_id, 'stock'), 100) AS INT) FROM dbxlab.m02.produits;
```

Les requêtes SQL, réparties entre la session `psql` et l'éditeur SQL :
```sql
-- 17. Sur psql : lire le produit 1 dans la synced table
SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;

-- 18. Dans l'éditeur SQL : modifier le stock du produit 1 dans la table source
UPDATE dbxlab.m02.stock_app SET qte_dispo = -1 WHERE produit_id = 1;

-- 19. Sur psql : relire le produit 1 (aucune synchronisation lancée : ancienne valeur attendue)
SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;

-- 20. Dans Catalog Explorer : lancer une synchronisation (sync now) et attendre le statut Completed

-- 21. Sur psql : relire le produit 1 (nouvelle valeur attendue)
SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;

-- 22. Dans l'éditeur SQL : ajouter une colonne à la table source (changement additif)
ALTER TABLE dbxlab.m02.stock_app ADD COLUMN entrepot STRING;

-- 23. Dans l'éditeur SQL : activer le column mapping, nécessaire au renommage
ALTER TABLE dbxlab.m02.stock_app SET TBLPROPERTIES ('delta.columnMapping.mode' = 'name');

-- 24. Dans l'éditeur SQL : renommer la colonne qte_dispo en qte (changement non additif)
ALTER TABLE dbxlab.m02.stock_app RENAME COLUMN qte_dispo TO qte;

-- 25. Dans Catalog Explorer : lancer une synchronisation (sync now) et attendre le statut Completed

-- 26. Sur psql : relire le produit 1 (nouvelle structure attendue)
SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
```

## Lakebase : recherche plein texte

Retour à la partie : [Une recherche plein texte dans la base opérationnelle](#une-recherche-plein-texte-dans-la-base-opérationnelle).

- Activez d'abord Lakebase Search dans l'interface. L'activation redémarre tous les calculs du projet, coupe les connexions actives et ne se désactive plus.

Les requêtes SQL, à saisir dans la session `psql` :
```sql
-- 27. Créer l'extension lakebase_text
CREATE EXTENSION IF NOT EXISTS lakebase_text;

-- 28. Créer la table documents, avec un vecteur de recherche généré à partir du passage
CREATE TABLE documents (
  id SERIAL PRIMARY KEY,
  passage TEXT,
  vector TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', passage)) STORED
);

-- 29. Insérer trois passages
INSERT INTO documents (passage) VALUES
  ('PostgreSQL is a powerful open source database'),
  ('Lakebase runs managed Postgres on Databricks'),
  ('Delta tables live in the lakehouse');

-- 30. Créer l'index BM25 sur le vecteur de recherche
CREATE INDEX documents_passage_bm25 ON documents USING lakebase_bm25 (vector);

-- 31. Rechercher le mot « database » (plus le score est bas, plus le passage est pertinent)
SELECT id, passage,
       vector <@> to_bm25query(to_tsvector('english', 'database'), 'documents_passage_bm25') AS score
FROM documents ORDER BY score;
```
