---
Categories : ["Databricks"]
Tags : ["Databricks"]
series : ["Databricks 2026"]
series_order : 3
title : "Databricks 2026 : The essentials - Module 02 - Storage"
date : 2027-01-04
draft : false
toc: true
---

We will take stock of the storage changes on the [Databricks](https://www.databricks.com/) platform at the end of 2026: what each table format accepts from other engines, how data is laid out and maintained, the `VARIANT` type, multi-table transactions, and the Lakebase operational database.

<!--more-->
This module n°02 relies on a Premium workspace on AWS and offers Labs you can reproduce on your own.

_Note n°1: These articles do not aim to be exhaustive; they focus on what I find most interesting._
_Note n°2: The information reflects the state of the Databricks platform at the end of November 2026._

# Introduction

The thread running through this module is the **protocol** of a Delta table: the list of features a client must support to read or write the table ([official documentation](https://docs.databricks.com/aws/en/delta/feature-compatibility)). Every modern feature (deletion vectors, column mapping, catalog commits, type widening, `VARIANT`) fits within this protocol. A client that does not support one of them can no longer read the table. Enabling a feature is therefore also an interoperability decision.

The module follows this plan:
- [**Open formats**](#open-formats-delta-iceberg-and-uniform): Delta, Iceberg, UniForm and the Iceberg REST catalog
- [**Physical layout**](#physical-layout-liquid-clustering-predictive-optimization-deletion-vectors): liquid clustering, predictive optimization and deletion vectors
- [**Modern types**](#modern-types-variant): the `VARIANT` type and its split into columns
- [**Multi-table transactions**](#multi-table-transactions): several tables modified in a single transaction
- [**Lakebase and LTAP**](#lakebase-and-ltap): the Postgres database managed by Databricks and its synced tables

At the end of the article, an [appendix](#appendix-commands-by-section) groups the commands, queries and code of the Labs together, so you can copy them more easily.

The key points of this module (statuses at the end of November 2026, examples run in November 2026):
- The Runtime 18 LTS ships with Delta Lake 4.2.0, while open source Delta was already at 4.4.1.
- UniForm makes a Delta table readable by Iceberg clients, read-only and with a slight lag. Under Iceberg v2 compatibility, the table gives up deletion vectors. A managed Iceberg table accepts writes from external engines, but loses constraints and generated columns.
- Liquid clustering replaces partitioning and `ZORDER`. Predictive optimization, enabled by default on managed tables, takes care of their maintenance, billed under the serverless jobs SKU.
- Deletion vectors speed up `DELETE`, `UPDATE` and `MERGE`, but "clients that do not read them lose access to the table".
- `VARIANT` stores semi-structured data. Its frequently used fields are split into columns at write time (shredding), with no manual action.
- Multi-table transactions are GA. They require tables with catalog commits, accept neither DDL nor time travel, and detect conflicts only at commit time.
- LTAP is the name of an architecture. On AWS, what you work with is still a synced table, hence a copy, with a lag.

# Lab: module initialization

## The series SQL warehouse

_Required permissions: user authorized to modify the warehouse._

The module reuses the `dbxlab-wh` warehouse. Only its `module` tag changes: it becomes `m02`, so that the warehouse's consumption is charged to this module. 
The `project` tag is kept.

The commands:
```bash
# 1. Define the tag to set
TAG_KEY="module"
TAG_VALUE="m02"

# 2. Retrieve the warehouse identifier
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 3. Build the tag list: the existing tags, without the old value of the key, then the new value
PAYLOAD=$(databricks warehouses get "$WH_ID" -o json -p dbxlab \
  | jq -c --arg k "$TAG_KEY" --arg v "$TAG_VALUE" '{
      tags: {
        custom_tags: (
          ((.tags.custom_tags // []) | map(select(.key != $k)))
          + [{key: $k, value: $v}]
        )
      }
    }')

# 4. Start the warehouse (it must be running for the tag update to work)
databricks warehouses start "$WH_ID" -p dbxlab

# 5. Update the warehouse tags
databricks warehouses edit "$WH_ID" -p dbxlab --json "$PAYLOAD"

# 6. Stop the warehouse
databricks warehouses stop "$WH_ID" -p dbxlab
```

## Creating the module schema

The SQL query:
```sql
-- 7. Create the module schema
CREATE SCHEMA IF NOT EXISTS dbxlab.m02
  COMMENT 'dbxlab - module m02';
```

## Creating the dataset

The dataset has four tables: `magasins` (40 rows), `produits` (500), `clients` (200,000) and `ventes` (10 million). 
Each module recreates them in its own schema.

The SQL queries:
```sql
-- 8. Create the dataset
-- Table magasins
CREATE OR REPLACE TABLE dbxlab.m02.magasins AS
SELECT CAST(id AS INT) AS magasin_id,
       concat('Ville-', lpad(CAST(id AS STRING), 2, '0')) AS ville,
       element_at(array('IDF', 'Nord', 'Est', 'Ouest', 'Sud'),
                  -- deterministic draw of the region
                  CAST(pmod(xxhash64(id, 'region'), 5) AS INT) + 1) AS region
FROM range(1, 41);

-- Table produits
CREATE OR REPLACE TABLE dbxlab.m02.produits AS
SELECT CAST(id AS INT) AS produit_id,
       concat('Produit-', lpad(CAST(id AS STRING), 3, '0')) AS libelle,
       element_at(array('Alimentaire', 'Boissons', 'Hygiène', 'Maison',
                        'Jardin', 'Textile', 'Jouets', 'High-tech'),
                  CAST(pmod(xxhash64(id, 'categorie'), 8) AS INT) + 1) AS categorie,
       -- price from 5.00 to 199.99
       CAST(5 + pmod(xxhash64(id, 'prix'), 19500) / 100 AS DECIMAL(7,2)) AS prix_catalogue
FROM range(1, 501);

-- Table clients
CREATE OR REPLACE TABLE dbxlab.m02.clients AS
SELECT id AS client_id,
       -- 20% of clients are PRO
       IF(pmod(xxhash64(id, 'segment'), 10) < 2, 'PRO', 'PART') AS segment,
       date_add(DATE'2023-01-01', CAST(pmod(xxhash64(id, 'inscription'), 1400) AS INT)) AS date_inscription
FROM range(1, 200001);

-- Table ventes
CREATE OR REPLACE TABLE dbxlab.m02.ventes AS
SELECT v.id, v.date_vente, v.client_id, v.produit_id, v.magasin_id, v.qte,
       p.prix_catalogue AS prix_unit, v.taux_remise, v.statut
FROM (
  SELECT id,
         -- dates from 2025-01-01 to 2026-10-31
         date_add(DATE'2025-01-01', CAST(pmod(xxhash64(id, 'date'), 669) AS INT)) AS date_vente,
         pmod(xxhash64(id, 'client'), 200000) + 1 AS client_id,
         CAST(pmod(xxhash64(id, 'produit'), 500) AS INT) + 1 AS produit_id,
         CAST(pmod(xxhash64(id, 'magasin'), 40) AS INT) + 1 AS magasin_id,
         -- quantity from 1 to 5
         CAST(pmod(xxhash64(id, 'qte'), 5) AS INT) + 1 AS qte,
         -- 70% of sales without a discount
         CAST(CASE WHEN pmod(xxhash64(id, 'remise'), 10) < 7 THEN 0
                   ELSE 0.05 * (pmod(xxhash64(id, 'taux'), 4) + 1) END AS DECIMAL(3,2)) AS taux_remise,
         CASE WHEN pmod(xxhash64(id, 'statut'), 100) < 92 THEN 'VALIDEE'
              WHEN pmod(xxhash64(id, 'statut'), 100) < 97 THEN 'RETOURNEE'
              ELSE 'ANNULEE' END AS statut
  -- 10 million rows
  FROM range(10000000)
) v
JOIN dbxlab.m02.produits p ON v.produit_id = p.produit_id;

-- 9. Check the contents of the ventes table
SELECT COUNT(*) AS n, SUM(qte) AS qte, SUM(qte * prix_unit) AS brut,
       COUNT_IF(statut = 'VALIDEE') AS validees
FROM dbxlab.m02.ventes;
```

Output of query #9:

| n        | qte      | brut          | validees |
| -------- | -------- | ------------- | -------- |
| 10000000 | 30004662 | 3029895337.91 | 9197913  |


## The PyIceberg client, on the workstation

The Lab "Read from the workstation, like an external engine" reads a table with PyIceberg. The client is installed in a dedicated uv project, with pinned versions.

The commands:
```bash
# 10. Create the module directory and move into it
mkdir -p m02 && cd m02

# 11. Initialize a minimal uv project with Python 3.12
uv init --bare --name dbxlab-m02 --python 3.12

# 12. Add PyIceberg 0.10.0 with PyArrow, then pandas 3.1.1
uv add "pyiceberg[pyarrow]==0.10.0"
uv add "pandas==3.1.1"

# 13. Display the installed PyIceberg version
uv run python -c "import pyiceberg; print(pyiceberg.__version__)"
```

Output of command #13:
```console
$ uv run python -c "import pyiceberg; print(pyiceberg.__version__)"
0.10.0
```

# Open formats: Delta, Iceberg and UniForm

## Overview

**LTS runtime.** Runtime 18 LTS is "powered by Apache Spark 4.1.0" and ships with Delta Lake 4.2.0 ([Runtime 18 release notes](https://docs.databricks.com/aws/en/release-notes/runtime/18)).

**Iceberg in Unity Catalog.** Iceberg tables managed by Unity Catalog, foreign Iceberg tables and Iceberg v3 features have been GA since 2026-05-21 ([May 2026 release notes](https://docs.databricks.com/aws/en/release-notes/product/2026/may)). 
Two cases exist:
- an Iceberg table created in Unity Catalog is a managed Iceberg table (*managed Iceberg table*)
- a foreign table (*foreign table*), declared in AWS Glue, a Hive metastore or Snowflake Horizon, is read-only in Databricks

Managed tables are opened to other engines through the **Iceberg REST Catalog API**, which provides them with temporary credentials to access storage (*credential vending*) ([official documentation](https://docs.databricks.com/aws/en/iceberg/)).

**UniForm** does the opposite: it keeps Delta as the write format and generates, alongside the Delta log, Iceberg metadata that points to the same Parquet files. 
It is enabled through three table properties:
- `delta.columnMapping.mode = 'id'`, recommended "for compatibility purposes"
- `delta.enableIcebergCompatV2 = 'true'` 
- `delta.universalFormat.enabledFormats = 'iceberg'`

Generation is **asynchronous**: it is triggered after each Delta commit, on the compute that wrote it. The `converted_delta_version` and `converted_delta_timestamp` fields, in the `Delta Uniform Iceberg` section of `DESCRIBE EXTENDED`, indicate the last converted Delta version ([official documentation](https://docs.databricks.com/aws/en/delta/uniform)).

**External access** goes through the REST endpoint `/api/2.1/unity-catalog/iceberg-rest`, with a personal access token or OAuth. 
Two conditions apply: external data access (`External data access`) must be enabled on the metastore, and the client must hold the `EXTERNAL USE SCHEMA` privilege on the schema. An external client can write to a managed Iceberg table, but can only read a Delta table with UniForm ([official documentation](https://docs.databricks.com/aws/en/external-access/iceberg)).

## Points of attention

**UniForm comes at a cost in features.** Iceberg clients are read-only. The documentation states: "You cannot enable deletion vectors on a table with Iceberg reads enabled". A UniForm table in v2 compatibility therefore gives up deletion vectors and, with them, fast `MERGE`s. The table must be used by its name for the Iceberg metadata to be generated: avoid access by path ([official documentation](https://docs.databricks.com/aws/en/delta/uniform)).

**UniForm has a lag.** Since generation is asynchronous, an Iceberg read made right after a commit may still see the previous state of the table. The documentation warns that the Delta and Iceberg versions are not guaranteed to be aligned. 
The Lab "UniForm: the Iceberg version follows the Delta version" compares the latest Delta version with the latest converted version.

**Managed Iceberg comes at a cost in data modeling.** Delta features (generated columns, constraints, collation) do not exist on a managed Iceberg table. Partitioning by expression (`years()`, `bucket()`, etc.) is not supported. 
Finally, a managed Iceberg table can only be created if predictive optimization is enabled ([official documentation](https://docs.databricks.com/aws/en/iceberg/)).


## Lab

### UniForm: the Iceberg version follows the Delta version

**Approach**: a Delta table is created with UniForm, from one million sales, and `DESCRIBE EXTENDED` shows the Delta version already converted to Iceberg. 
A new insert then creates a new Delta version, which the history confirms. 
A second `DESCRIBE EXTENDED` shows whether the conversion has caught up. 
Deletion vectors are explicitly disabled at creation, in case a workspace setting would enable them by default.

Creating the table with UniForm, then describing it:
```sql
-- 1. Create the ventes_uniform table with UniForm
-- - columnMapping.mode id: recommended for compatibility
-- - enableIcebergCompatV2: Iceberg v2 compatibility
-- - universalFormat.enabledFormats: generates the Iceberg metadata
-- - enableDeletionVectors false: incompatible with Iceberg reads
CREATE TABLE dbxlab.m02.ventes_uniform
TBLPROPERTIES (
  'delta.columnMapping.mode' = 'id',
  'delta.enableIcebergCompatV2' = 'true',
  'delta.universalFormat.enabledFormats' = 'iceberg',
  'delta.enableDeletionVectors' = 'false'
) AS SELECT * FROM dbxlab.m02.ventes WHERE id < 1000000;

-- 2. Describe the table (Delta Uniform Iceberg section: Converted delta version)
DESCRIBE EXTENDED dbxlab.m02.ventes_uniform;
```

Output of query #2:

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

Inserting 1,000 sales:
```sql
-- 3. Insert 1,000 sales
INSERT INTO dbxlab.m02.ventes_uniform SELECT * FROM dbxlab.m02.ventes WHERE id BETWEEN 1000000 AND 1000999;
```

Output of query #3:

| num_affected_rows | num_inserted_rows |
| ----------------- | ----------------- |
| 1000              | 1000              |

History after the insertion:
```sql
-- 4. Read the history: Delta version after the insertion
DESCRIBE HISTORY dbxlab.m02.ventes_uniform;
```

Output of query #4:

| version | operation              | operationParameters                                                                                                                                                                                                                                                                                    | operationMetrics                                                      |
| ------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| 1       | WRITE                  | {"mode":"Append","statsOnLoad":"true","partitionBy":"[]"}                                                                                                                                                                                                                                              | {"numFiles":"1","numOutputRows":"1000","numOutputBytes":"17924"}      |
| 0       | CREATE TABLE AS SELECT | {...,"isManaged":"true","properties":"{\"delta.parquet.compression.codec\":\"zstd\",\"delta.enableIcebergCompatV2\":\"true\",\"databricks.internal.autoUpgrades.delta.enableRowTracking\":\"true\",\"delta.universalFormat.enabledFormats\":\"iceberg\",\"delta.enableDeletionVectors\":\"false\",...} | {"numFiles":"1","numOutputRows":"1000000","numOutputBytes":"9192422"} |

The second table description:
```sql
-- 5. Describe the table again
DESCRIBE EXTENDED dbxlab.m02.ventes_uniform;
```

Output of query #5:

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

Reading the result:
- Right after creation, Delta version 0 is already converted (`Converted delta version` at 0), and a first Iceberg metadata file exists (`00000-….metadata.json`).
- The insert creates Delta version 1 (`WRITE`, 1,000 rows). In the second `DESCRIBE EXTENDED`, the conversion has caught up: `Converted delta version` moves to 1, with a new metadata file (`00001-….metadata.json`). No lag is visible here, because the description was read after generation had finished.
- `Converted delta timestamp` is the timestamp of the converted Delta commit, not of the conversion itself: this field therefore does not measure the lag. Only a comparison between `Converted delta version` and the latest version in the history, read right after the commit, can show it.
- Predictive optimization is active on the table, inherited from the metastore (`ENABLE (inherited from METASTORE …)`).

### What each format refuses

**Approach**: a managed Iceberg table is created without deletion vectors or row tracking, and its description confirms the format. Three operations are then attempted, and all are refused: an Iceberg table with a generated column, a `CHECK` constraint on the Iceberg table, then enabling deletion vectors on that same table.

Creating the managed Iceberg table, then describing it:
```sql
-- 6. Create the managed Iceberg table ventes_ice, clustered by date_vente
CREATE TABLE dbxlab.m02.ventes_ice USING ICEBERG CLUSTER BY (date_vente)
TBLPROPERTIES (
  'delta.enableDeletionVectors' = 'false',
  'delta.enableRowTracking' = 'false'
)
AS SELECT * FROM dbxlab.m02.ventes WHERE id < 1000000;

-- 7. Describe the ventes_ice table (Provider: iceberg expected)
DESCRIBE EXTENDED dbxlab.m02.ventes_ice;
```

Output of query #7:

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

The creation of an Iceberg table with a generated column:
```sql
-- 8. Create an Iceberg table with a generated column (refusal expected)
CREATE TABLE dbxlab.m02.ice_genere (a INT, b INT GENERATED ALWAYS AS (a * 2)) USING ICEBERG;
```

Output of query #8:
```text
[DELTA_ICEBERG_WRITER_COMPAT_VIOLATION.INCOMPATIBLE_TABLE_FEATURE] The validation of IcebergWriterCompatV1 has failed. IcebergWriterCompatV1 is incompatible with feature generatedColumns.
```

The addition of a `CHECK` constraint:
```sql
-- 9. Add a CHECK constraint (refusal expected)
ALTER TABLE dbxlab.m02.ventes_ice ADD CONSTRAINT qte_positive CHECK (qte > 0);
```

Output of query #9:
```text
[DELTA_ICEBERG_WRITER_COMPAT_VIOLATION.INCOMPATIBLE_TABLE_FEATURE] The validation of IcebergWriterCompatV1 has failed. IcebergWriterCompatV1 is incompatible with feature checkConstraints.
```

Enabling deletion vectors:
```sql
-- 10. Enable deletion vectors (refusal expected)
ALTER TABLE dbxlab.m02.ventes_ice SET TBLPROPERTIES ('delta.enableDeletionVectors' = 'true');
```

Output of query #10:
```text
[DELTA_ICEBERG_COMPAT_VIOLATION.WRONG_REQUIRED_TABLE_PROPERTY] The validation of IcebergCompatV3 has failed. IcebergCompatV3 requires table property 'delta.enableRowTracking' to be set to 'true'. Current value: 'false'.
```

Reading the result:
- The table is indeed a managed Iceberg table (`Provider` at `iceberg`, `Type` at `MANAGED`), clustered by `date_vente`. The `delta.*` properties passed at creation are stored under the names `iceberg.enableDeletionVectors=false` and `iceberg.enableRowTracking=false`. Predictive optimization is active, inherited from the metastore, as a managed Iceberg table requires.
- The generated column is refused at creation: `IcebergWriterCompatV1 is incompatible with feature generatedColumns`.
- The `CHECK` constraint is refused for the same reason as the generated column: `IcebergWriterCompatV1 is incompatible with feature checkConstraints`. Constraints are a Delta feature, absent from Iceberg.
- Enabling deletion vectors is refused for an unexpected reason. The message says that the validation of `IcebergCompatV3` requires `delta.enableRowTracking = true`, whereas row tracking was disabled at creation. Deletion vectors therefore go through Iceberg v3, which itself requires row tracking. The next Lab shows that the table stayed at `format-version 2`.

### Reading from the workstation, like an external engine

**Approach**: external data access is first enabled on the metastore. Its initial value should be noted: the cleanup sets it to `false`, and an initial value of `true` must be restored by hand. 
From the workstation, a PyIceberg script then lists the tables of the schema through the Iceberg REST catalog, then reads the `ventes_uniform` and `ventes_ice` tables. The script is run a first time without the `EXTERNAL USE SCHEMA` privilege, then a second time after it has been granted.

#### Enabling external access on the metastore

The `External data access` option is disabled by default ([official documentation](https://docs.databricks.com/aws/en/external-access/admin)). It is read and modified through the `external_access_enabled` field of the metastore.

Reading the external access state on the metastore:
```bash
# 11. Read the external access state on the metastore
databricks metastores summary -p dbxlab -o json | jq '{metastore_id, region, external_access_enabled}'
```

Output of command #11:
```console
$ databricks metastores summary -p dbxlab -o json | jq '{metastore_id, region, external_access_enabled}'
{
  "metastore_id": "f1111111-xxxx-xxxx-xxxx-111111111111",
  "region": "eu-west-1",
  "external_access_enabled": false
}
```

Retrieving the metastore identifier:
```bash
# 12. Retrieve the metastore identifier
MTS_ID=$(databricks metastores summary -p dbxlab -o json | jq -r '.metastore_id')

# 13. Check the variable
echo $MTS_ID
```

Output of command #13:
```console
$ echo $MTS_ID
f1111111-xxxx-xxxx-xxxx-111111111111
```

Enabling external access:
```bash
# 14. Enable external access on the metastore
databricks metastores update $MTS_ID -p dbxlab --json '{"external_access_enabled": true}'
```

Output of command #14:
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

External access was disabled (`false`); it switches to `true`.

#### Reading from the workstation, without the privilege

The script uses the uv project created at initialization. 
The host and an OAuth token come from the CLI profile and stay in shell variables. 
The token expires after one hour: beyond that, rerun command #16.

The commands:
```bash
# 15. Move into the m02 directory (from the parent directory)
cd m02

# 16. Retrieve the workspace host and an OAuth token (DBX_* variables)
export DBX_HOST=$(databricks auth env --profile dbxlab | jq -r .env.DATABRICKS_HOST)
export DBX_TOKEN=$(databricks auth token -p dbxlab | jq -r .access_token)

# 17. Create the Python script read_iceberg.py
cat > read_iceberg.py <<'EOF'
import os
from pyiceberg.catalog.rest import RestCatalog

catalog = RestCatalog(
    "dbxlab",
    # Unity Catalog's Iceberg REST endpoint
    uri=f"{os.environ['DBX_HOST']}/api/2.1/unity-catalog/iceberg-rest",
    # Unity Catalog catalog name
    warehouse="dbxlab",
    # OAuth token from the CLI profile
    token=os.environ["DBX_TOKEN"],
)
print(catalog.list_tables("m02"))
for name in ("m02.ventes_uniform", "m02.ventes_ice"):
    t = catalog.load_table(name)
    print(name, "format-version", t.metadata.format_version, "snapshot", t.current_snapshot().snapshot_id)
    try:
        # S3 read with the temporary credentials provided by the catalog
        print(t.scan(limit=5).to_arrow().to_pandas())
    except Exception as e:
        # an access refusal to storage is also a result
        print("read refused:", type(e).__name__, str(e)[:200])
EOF

# 18. Run the script
uv run python read_iceberg.py
```

Output of command #18 (without the `EXTERNAL USE SCHEMA` privilege):
```console
$ uv run python read_iceberg.py
[('m02', 'clients'), ('m02', 'magasins'), ('m02', 'produits'), ('m02', 'ventes'), ('m02', 'ventes_geo'), ('m02', 'ventes_ice'), ('m02', 'ventes_uniform')]
m02.ventes_uniform format-version 2 snapshot 7405676335181099274
read refused: OSError When reading information for key 'unity-catalog/__unitystorage/catalogs/26dfc7f6-9e40-4d85-9d12-fd52e180179e/tables/b30b4062-279d-4de2-8ab0-fa17eed41cc4/metadata/snap-7405676335181099274-1-673bb65b-0a
m02.ventes_ice format-version 2 snapshot 2984788285077827436
read refused: OSError When reading information for key 'unity-catalog/__unitystorage/catalogs/26dfc7f6-9e40-4d85-9d12-fd52e180179e/tables/ef179dfd-3e38-4353-85d4-c1b2415e282f/_iceberg/metadata/snap-2984788285077827436-1-5c

```

#### Reading from the workstation, with the privilege

The `EXTERNAL USE SCHEMA` privilege must be explicitly granted, even to the schema owner.

The SQL query:
```sql
-- 19. Grant the EXTERNAL USE SCHEMA privilege on the module schema to the user
GRANT EXTERNAL USE SCHEMA ON SCHEMA dbxlab.m02 TO `lab.admin@dbxlab.fr`;
```

The command:
```bash
# 20. Run the script again
uv run python read_iceberg.py
```

Output of command #20 (with the `EXTERNAL USE SCHEMA` privilege):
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

Reading the result:
- Without the privilege, the REST catalog still responds: it lists the tables of the schema and returns the format version and current snapshot of each table. Reading the files then fails (`OSError`) at the first `snap-…` file read from S3.
- With the privilege, both tables can be read from the workstation, without Databricks compute: the Delta table with UniForm as well as the managed Iceberg table.
- PyIceberg sees both tables as `format-version 2`. The `ventes_ice` table, created without row tracking, therefore did stay in Iceberg v2.
- The first five rows of `ventes_uniform` are the sales inserted by query #3 (IDs from 1,000,000 onward). Those of `ventes_ice` share the same date, `2026-07-30`, which is consistent with clustering by `date_vente`.

### The protocol of each table

**Approach**: the version of the engine that responds is checked first. `DESCRIBE DETAIL` then shows, for each of the three tables created (`ventes`, `ventes_uniform`, `ventes_ice`), what a reader must support to open it: `minReaderVersion`, `minWriterVersion` and the `tableFeatures` list.

The version of the engine that responds:
```sql
-- 21. Read the version of the responding engine (Runtime or DBSQL)
SELECT current_version() AS v;
```

Output of query #21:

| v                                                  |
| -------------------------------------------------- |
| {"dbr_version":null,"dbsql_version":"2026.46",...} |

The protocol of the `ventes` table:
```sql
-- 22. Read the protocol of the ventes table (minReaderVersion, minWriterVersion, tableFeatures)
DESCRIBE DETAIL dbxlab.m02.ventes;
```

Output of query #22:

| format | id                                   | name              | description | location                                                                                        | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                   | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                | statistics                                                   | clusterByAuto |
| ------ | ------------------------------------ | ----------------- | ----------- | ----------------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------- |
| delta  | ca61f8f0-7897-48e7-8182-d7026d32e2bf | dbxlab.m02.ventes | null        | s3://iac-999999999999-lab-socle-db-storage/unity-catalog/__unitystorage/catalogs/.../tables/... | 2026-11-22T10:31:04.161Z | 2026-11-22T10:31:13.000Z | []               | []                | 8        | 898236093   | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"true","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","clustering","deletionVectors","domainMetadata","inCommitTimestamp","invariants","rowTracking","v2Checkpoint"] | {"numRowsDeletedByDeletionVectors":0,"numDeletionVectors":0} | true          |

The protocol of the `ventes_uniform` table:
```sql
-- 23. Read the protocol of the ventes_uniform table (columnMapping and icebergCompatV2 expected)
DESCRIBE DETAIL dbxlab.m02.ventes_uniform;
```

Output of query #23:

| format | id                                   | name                      | description | location                                                                                        | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                                                                  | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                   | statistics | clusterByAuto |
| ------ | ------------------------------------ | ------------------------- | ----------- | ----------------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------- |
| delta  | 91bee845-a2f2-4112-ae94-748dda9d99c8 | dbxlab.m02.ventes_uniform | null        | s3://iac-999999999999-lab-socle-db-storage/unity-catalog/__unitystorage/catalogs/.../tables/... | 2026-11-24T15:12:45.327Z | 2026-11-24T15:13:10.000Z | []               | []                | 2        | 9210346     | {"delta.parquet.compression.codec":"zstd","delta.enableIcebergCompatV2":"true","delta.universalFormat.enabledFormats":"iceberg","delta.enableDeletionVectors":"false","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","columnMapping","domainMetadata","icebergCompatV2","inCommitTimestamp","invariants","rowTracking","v2Checkpoint"] | {}         | false         |

The protocol of the `ventes_ice` table:
```sql
-- 24. Read the protocol of the ventes_ice table
DESCRIBE DETAIL dbxlab.m02.ventes_ice;
```

Output of query #24:

| format  | id                                   | name                  | description | location                                                                                        | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                      | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                                                                                                                             | statistics | clusterByAuto |
| ------- | ------------------------------------ | --------------------- | ----------- | ----------------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------- |
| iceberg | 99115e4b-29d0-46b1-9dcb-62892d673b32 | dbxlab.m02.ventes_ice | null        | s3://iac-999999999999-lab-socle-db-storage/unity-catalog/__unitystorage/catalogs/.../tables/... | 2026-11-22T10:37:54.024Z | 2026-11-22T10:39:47.000Z | []               | ["date_vente"]    | 1        | 9277728     | {"write.parquet.compression-codec":"zstd","iceberg.enableDeletionVectors":"false","gc.enabled":"false","iceberg.enableRowTracking":"false",...} | 3                | 7                | ["appendOnly","catalogManaged","clustering","columnMapping","domainMetadata","icebergCompatV2","icebergWriterCompatV1","inCommitTimestamp","invariants","rowTracking","timestampNtz","typeWidening","v2Checkpoint","vacuumProtocolCheck"] | {}         | false         |

Reading the result:
- The queries ran on the SQL warehouse: `dbsql_version` is `2026.46`.
- The `tableFeatures` list is what tells a client what it must support.
- `ventes`, created at initialization without any option, already carries eight features, including `deletionVectors`, `rowTracking` and `v2Checkpoint`. Deletion vectors are enabled there (`delta.enableDeletionVectors` set to `true`) without having been requested. 
- `ventes_uniform` also has eight features: `columnMapping` and `icebergCompatV2`, requested at its creation, replace `clustering` and `deletionVectors` there.
- `ventes_ice` is declared in `iceberg` format, but `DESCRIBE DETAIL` also gives it a Delta protocol, with the longest list (14 features), including `catalogManaged`, `icebergCompatV2`, `icebergWriterCompatV1` and `typeWidening`. The `rowTracking` feature is there, although the `iceberg.enableRowTracking` property is `false`: the feature is supported by the protocol without being enabled.

# Physical layout: liquid clustering, predictive optimization, deletion vectors

## Overview

**Liquid clustering.** According to the documentation, liquid clustering "replaces table partitioning and `ZORDER`". It is declared in three ways:
- `CLUSTER BY (col)`, with up to four keys
- `CLUSTER BY AUTO`, which lets Databricks choose the keys
- `CLUSTER BY NONE`, which disables it

Data is clustered at write time only beyond a threshold: 64 MB for a key on a Unity Catalog managed table, 256 MB on another Delta table. 
The rest is clustered incrementally by `OPTIMIZE`. Changing keys does not rewrite existing data: you must run `OPTIMIZE … FULL`. 
From Runtime 18.1, a partitioned table is converted with `ALTER TABLE … REPLACE PARTITIONED BY WITH CLUSTER BY (…)`.

**Predictive optimization.** On its own, it runs `OPTIMIZE` (without `ZORDER`), `VACUUM` (7-day retention by default), `ANALYZE`, and `REFRESH INDEX` for full-text search indexes. It is "enabled by default" in regions that support it, but only for managed Unity Catalog tables, Delta or Iceberg: neither external tables nor tables received through OpenSharing. 
Its state can be read with `DESCRIBE (CATALOG | SCHEMA | TABLE) EXTENDED`, and its history in the system table `system.storage.predictive_optimization_operations_history`. Its operations run on serverless compute, billed under the **serverless jobs SKU** ([official documentation](https://docs.databricks.com/aws/en/optimizations/predictive-optimization)).

**Deletion vectors.** A `DELETE`, an `UPDATE` or a `MERGE` marks the affected rows in the metadata, instead of rewriting the Parquet file. Reads apply these marks. The physical rewrite comes later, through `OPTIMIZE` or `REORG TABLE … APPLY (PURGE)`. 
On a Delta table, they are enabled through `delta.enableDeletionVectors`. A workspace setting can also enable them on all new tables, and the documentation specifies: "Default settings vary by region". 
All Iceberg v3 tables include them by default. 


**Use case.** A three-year fact table is partitioned by day: thousands of small partitions, whereas queries mostly filter by customer.
- **Pros**: liquid clustering removes the fixed choice of a partition key, and predictive optimization compacts the table without a scheduled job. Deletion vectors speed up GDPR erasures, at one `DELETE` per customer.
- **Cons**: an older Delta reader outside Databricks loses access as soon as the protocol version increases (depending on compatibility). Maintenance becomes a deferred line on the bill. On a small table, `CLUSTER BY AUTO` may choose no key.
- **Recommendations**: a `DELETE` with deletion vectors does not remove the data from the files. For a GDPR erasure, you must also run `REORG TABLE … APPLY (PURGE)`, then a `VACUUM` that deletes the old files.

## Points of attention

**Autonomous maintenance shifts the cost.** Predictive optimization removes a task from the engineer, but adds a serverless jobs line to the bill. The timing of its runs is not under control. `CLUSTER BY AUTO` "might not select keys", for example on a table that is too small or rarely queried. 
From Runtime 18 LTS, the reason an operation was not run can be read with `DESCRIBE TABLE EXTENDED … AS JSON` or in the `History` tab of Catalog Explorer, with a delay that can reach 24 hours.

**Too many keys slow things down.** On a table smaller than 10 TB, multiplying clustering keys degrades filters on a single column. Keys need statistics, which are computed by default on the first 32 columns. Complex types (`STRUCT`, `MAP`, `ARRAY`) are excluded, but a struct field is accepted (`CLUSTER BY (struct_col.field)`) ([official documentation](https://docs.databricks.com/aws/en/delta/clustering)).

**Table features raise the protocol.** Enabling deletion vectors closes the table to clients that do not read them: in open source, Delta 2.3.0 or later is required. Rolling back with `DROP FEATURE` is possible from Runtime 16.4 LTS. 
Type [widening](https://docs.databricks.com/aws/en/delta/type-widening) follows the same logic: changing an `INT` column to `BIGINT` "updates the table schema without rewriting the underlying data files". In return, readers must be on Runtime 15.4 LTS or later, and the table can no longer be shared through OpenSharing with a consumer outside Databricks.

## Lab

### From partitioning to clustering

**Approach**: a copy of the `ventes` table is partitioned by day. An aggregation filtered on a customer is run once. The table is then converted to liquid clustering, then reclustered with `OPTIMIZE … FULL`. 
Its description and history show the conversion, then the same aggregation is run again. The rows and bytes read by each aggregation are visible in the query profile (*query profile*) of the SQL editor.

The creation of the partitioned table, then a first aggregation:
```sql
-- 1. Create the ventes_part table, partitioned by day (669 days, hence 669 partitions)
CREATE TABLE dbxlab.m02.ventes_part PARTITIONED BY (date_vente)
AS SELECT * FROM dbxlab.m02.ventes;

-- 2. Run an aggregation filtered on a customer
SELECT SUM(qte) FROM dbxlab.m02.ventes_part WHERE client_id = 4242;
```

Output of query #2:

| sum(qte) | 
| -------- |
| 158      |

Execution profile of query #2:
- Rows read: 48
- Bytes read: 86.59 MB

Switching to liquid clustering, then reclustering the data:
```sql
-- 3. Replace partitioning with liquid clustering (Runtime 18.1 or later)
ALTER TABLE dbxlab.m02.ventes_part
  REPLACE PARTITIONED BY WITH CLUSTER BY (client_id, date_vente);

-- 4. Recluster the existing data
OPTIMIZE dbxlab.m02.ventes_part FULL;
```

Output of query #4:

| path | metrics |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| .../unity-catalog/__unitystorage/catalogs/.../tables/d0ef4269-f2a5-4df1-903d-99074c7c8c7b | {"numFilesAdded":2,"numFilesRemoved":669,"filesAdded":{"min":20877179,"max":58748673,"avg":39812926,"totalFiles":2,"totalSize":79625852},"filesRemoved":{"min":131456,"max":139354,"avg":135712.72944693573,"totalFiles":669,"totalSize":90791816},"partitionsOptimized":0,"zOrderStats":null,"clusteringStats":null,"numBins":0,"numBatches":1,"totalConsideredFiles":669,"totalFilesSkipped":0,"preserveInsertionOrder":false,"numFilesSkippedToReduceWriteAmplification":0,"numBytesSkippedToReduceWriteAmplification":0,"startTimeMs":1795965514501,"endTimeMs":1795965523283,"totalClusterParallelism":8,"totalScheduledTasks":2,"autoCompactParallelismStats":null,"deletionVectorStats":{"numDeletionVectorsRemoved":0,"numDeletionVectorRowsRemoved":0},"recompressionCodec":null,"numTableColumns":9,"numTableColumnsWithStats":9,"totalTaskExecutionTimeMs":2533,"skippedArchivedFiles":0,"clusteringMetrics":{"sizeOfTableInBytesBeforeLazyClustering":90791816,"isNewMetadataCreated":true,"isPOTriggered":false,"isFull":true,"approxClusteringQuality":0,"approxClusteringQualityPerColumn":[0,0],"approxClusteringCoverage":1,"compactionType":null,"numFilesSkippedWithoutStats":0,"numFilesClassifiedToIntermediateNodes":0,"sizeOfFilesClassifiedToIntermediateNodesInBytes":0,"logicalSizeOfFilesClassifiedToIntermediateNodesInBytes":0,"numFilesClassifiedToLeafNodes":669,"sizeOfFilesClassifiedToLeafNodesInBytes":90791816,"logicalSizeOfFilesClassifiedToLeafNodesInBytes":90791816,"numThreadsForClassifier":null,"clusterThresholdStrategy":"log","minFileSize":16777216,"maxFileSize":67108864,"nodeMinNumFilesToCompact":4,"numNullValuesEncounteredForTransforms":0,"numIdealFiles":0,"numIdealFilesWithTrimmedStringMaxValue":0,"numAddedFilesWithSameMinMaxOnClusteringColumns":[0,0],"numClusteringTasksPlanned":0,"numClusteringTasksNotPlannedDueToPO":0,"totalSizeOfDataToClusterInBytesNotPlannedDueToPO":0,"numCompactionTasksPlanned":2,"numCompactionTasksPlannedUndoneDueToPO":0,"numOptimizeBatchesPlanned":1,"numLeafNodesExpanded":0,"numLeafNodesClustered":0,"numGetFilesForNodeCalls":1,"numSamplingJobs":0,"numLeafNodesCompacted":1,"numLeafNodesCompactedUndoneDueToPO":0,"numIntermediateNodesCompacted":0,"numIntermediateNodesCompactedUndoneDueToPO":0,"totalSizeOfDataToCompactInBytes":90791816,"totalSizeOfDataToCompactInBytesUndoneDueToPO":0,"totalLogicalSizeOfDataToCompactInBytes":90791816,"totalLogicalSizeOfDataToCompactInBytesUndoneDueToPO":0,"numIntermediateNodesClustered":0,"numFilesSkippedAfterExpansion":0,"numSmallFilesSkippedAfterExpansion":0,"totalSizeOfFilesSkippedAfterExpansionInBytes":0,"totalSizeOfSmallFilesSkippedAfterExpansionInBytes":0,"totalLogicalSizeOfFilesSkippedAfterExpansionInBytes":0,"totalLogicalSizeOfSmallFilesSkippedAfterExpansionInBytes":0,"totalSizeOfDataToRewriteInBytes":90791816,"totalLogicalSizeOfDataToRewriteInBytes":90791816,"timeMetrics":{"classifierTimeMs":315,"optimizerTimeMs":792,"metadataLoadTimeMs":0,"totalGetFilesForNodeCallsTimeMs":636,"totalSamplingTimeMs":0,"parentIndexBuildTimeMs":0,"metadataCreationTimeMs":1380},"maxOptimizeBatchesInParallel":2,"currentIteration":1,"maxIterations":5,"clusteringStrategy":"sizeAware","splitStrategy":"hierarchicalSplitStrategy","numDowncastDimensions":null,"withPredicates":false,"numFilesSkippedByPredicates":0,"predicates":null,"isPipelinedOptimizer":false,"pipelinedTotalPlanningTimeMs":0,"pipelinedTotalBatchWaitTimeMs":0,"pipelinedPostFirstBatchWaitTimeMs":0,"coordinatorEventMetrics":null,"pipelinedOptimizerStatus":null,"pipelinedAssemblerMetrics":null,"compressionRatioFromSampling":-1,"compressionRatioSource":"n/a","compressionRatioNumSamples":0,"compressionRatioSamplingTimeMs":0,"compressionRatioTriggeredScaling":false,"compressionRatioFromPersistedEntry":false,"compressionRatioChosen":-1,"compressionRatioStalenessReason":"n/a"},"fileAgeHistogram":null,"numFilesSortedWithinFiles":0} |
| .../unity-catalog/__unitystorage/catalogs/.../tables/d0ef4269-f2a5-4df1-903d-99074c7c8c7b | {"numFilesAdded":0,"numFilesRemoved":0,"filesAdded":{"min":null,"max":null,"avg":0,"totalFiles":0,"totalSize":0},"filesRemoved":{"min":null,"max":null,"avg":0,"totalFiles":0,"totalSize":0},"partitionsOptimized":0,"zOrderStats":null,"clusteringStats":null,"numBins":0,"numBatches":0,"totalConsideredFiles":2,"totalFilesSkipped":0,"preserveInsertionOrder":false,"numFilesSkippedToReduceWriteAmplification":0,"numBytesSkippedToReduceWriteAmplification":0,"startTimeMs":1795965523323,"endTimeMs":1795965525737,"totalClusterParallelism":8,"totalScheduledTasks":0,"autoCompactParallelismStats":null,"deletionVectorStats":{"numDeletionVectorsRemoved":0,"numDeletionVectorRowsRemoved":0},"recompressionCodec":null,"numTableColumns":9,"numTableColumnsWithStats":9,"totalTaskExecutionTimeMs":0,"skippedArchivedFiles":0,"clusteringMetrics":{"sizeOfTableInBytesBeforeLazyClustering":79625852,"isNewMetadataCreated":false,"isPOTriggered":false,"isFull":true,"approxClusteringQuality":0,"approxClusteringQualityPerColumn":[0,0],"approxClusteringCoverage":1,"compactionType":null,"numFilesSkippedWithoutStats":0,"numFilesClassifiedToIntermediateNodes":0,"sizeOfFilesClassifiedToIntermediateNodesInBytes":0,"logicalSizeOfFilesClassifiedToIntermediateNodesInBytes":0,"numFilesClassifiedToLeafNodes":0,"sizeOfFilesClassifiedToLeafNodesInBytes":0,"logicalSizeOfFilesClassifiedToLeafNodesInBytes":0,"numThreadsForClassifier":null,"clusterThresholdStrategy":"log","minFileSize":16777216,"maxFileSize":67108864,"nodeMinNumFilesToCompact":4,"numNullValuesEncounteredForTransforms":0,"numIdealFiles":0,"numIdealFilesWithTrimmedStringMaxValue":0,"numAddedFilesWithSameMinMaxOnClusteringColumns":null,"numClusteringTasksPlanned":0,"numClusteringTasksNotPlannedDueToPO":0,"totalSizeOfDataToClusterInBytesNotPlannedDueToPO":0,"numCompactionTasksPlanned":0,"numCompactionTasksPlannedUndoneDueToPO":0,"numOptimizeBatchesPlanned":0,"numLeafNodesExpanded":0,"numLeafNodesClustered":0,"numGetFilesForNodeCalls":0,"numSamplingJobs":0,"numLeafNodesCompacted":0,"numLeafNodesCompactedUndoneDueToPO":0,"numIntermediateNodesCompacted":0,"numIntermediateNodesCompactedUndoneDueToPO":0,"totalSizeOfDataToCompactInBytes":0,"totalSizeOfDataToCompactInBytesUndoneDueToPO":0,"totalLogicalSizeOfDataToCompactInBytes":0,"totalLogicalSizeOfDataToCompactInBytesUndoneDueToPO":0,"numIntermediateNodesClustered":0,"numFilesSkippedAfterExpansion":0,"numSmallFilesSkippedAfterExpansion":0,"totalSizeOfFilesSkippedAfterExpansionInBytes":0,"totalSizeOfSmallFilesSkippedAfterExpansionInBytes":0,"totalLogicalSizeOfFilesSkippedAfterExpansionInBytes":0,"totalLogicalSizeOfSmallFilesSkippedAfterExpansionInBytes":0,"totalSizeOfDataToRewriteInBytes":0,"totalLogicalSizeOfDataToRewriteInBytes":0,"timeMetrics":{"classifierTimeMs":100,"optimizerTimeMs":8,"metadataLoadTimeMs":235,"totalGetFilesForNodeCallsTimeMs":0,"totalSamplingTimeMs":0,"parentIndexBuildTimeMs":0,"metadataCreationTimeMs":0},"maxOptimizeBatchesInParallel":2,"currentIteration":2,"maxIterations":5,"clusteringStrategy":"sizeAware","splitStrategy":null,"numDowncastDimensions":null,"withPredicates":false,"numFilesSkippedByPredicates":0,"predicates":null,"isPipelinedOptimizer":false,"pipelinedTotalPlanningTimeMs":0,"pipelinedTotalBatchWaitTimeMs":0,"pipelinedPostFirstBatchWaitTimeMs":0,"coordinatorEventMetrics":null,"pipelinedOptimizerStatus":null,"pipelinedAssemblerMetrics":null,"compressionRatioFromSampling":-1,"compressionRatioSource":"n/a","compressionRatioNumSamples":0,"compressionRatioSamplingTimeMs":0,"compressionRatioTriggeredScaling":false,"compressionRatioFromPersistedEntry":false,"compressionRatioChosen":-1,"compressionRatioStalenessReason":"n/a"},"fileAgeHistogram":null,"numFilesSortedWithinFiles":0} |
| .../unity-catalog/__unitystorage/catalogs/.../tables/d0ef4269-f2a5-4df1-903d-99074c7c8c7b | {"numFilesAdded":0,"numFilesRemoved":0,"filesAdded":{"min":null,"max":null,"avg":0,"totalFiles":0,"totalSize":0},"filesRemoved":{"min":null,"max":null,"avg":0,"totalFiles":0,"totalSize":0},"partitionsOptimized":0,"zOrderStats":null,"clusteringStats":null,"numBins":0,"numBatches":0,"totalConsideredFiles":2,"totalFilesSkipped":0,"preserveInsertionOrder":true,"numFilesSkippedToReduceWriteAmplification":0,"numBytesSkippedToReduceWriteAmplification":0,"startTimeMs":1795965525798,"endTimeMs":1795965527520,"totalClusterParallelism":8,"totalScheduledTasks":0,"autoCompactParallelismStats":null,"deletionVectorStats":{"numDeletionVectorsRemoved":0,"numDeletionVectorRowsRemoved":0},"recompressionCodec":null,"numTableColumns":9,"numTableColumnsWithStats":9,"totalTaskExecutionTimeMs":0,"skippedArchivedFiles":0,"clusteringMetrics":{"sizeOfTableInBytesBeforeLazyClustering":79625852,"isNewMetadataCreated":false,"isPOTriggered":false,"isFull":false,"approxClusteringQuality":0,"approxClusteringQualityPerColumn":[0,0],"approxClusteringCoverage":1,"compactionType":"post-optimize-compaction","numFilesSkippedWithoutStats":0,"numFilesClassifiedToIntermediateNodes":0,"sizeOfFilesClassifiedToIntermediateNodesInBytes":0,"logicalSizeOfFilesClassifiedToIntermediateNodesInBytes":0,"numFilesClassifiedToLeafNodes":0,"sizeOfFilesClassifiedToLeafNodesInBytes":0,"logicalSizeOfFilesClassifiedToLeafNodesInBytes":0,"numThreadsForClassifier":null,"clusterThresholdStrategy":null,"minFileSize":33554432,"maxFileSize":67108864,"nodeMinNumFilesToCompact":0,"numNullValuesEncounteredForTransforms":0,"numIdealFiles":0,"numIdealFilesWithTrimmedStringMaxValue":0,"numAddedFilesWithSameMinMaxOnClusteringColumns":null,"numClusteringTasksPlanned":0,"numClusteringTasksNotPlannedDueToPO":0,"totalSizeOfDataToClusterInBytesNotPlannedDueToPO":0,"numCompactionTasksPlanned":0,"numCompactionTasksPlannedUndoneDueToPO":0,"numOptimizeBatchesPlanned":0,"numLeafNodesExpanded":0,"numLeafNodesClustered":0,"numGetFilesForNodeCalls":0,"numSamplingJobs":0,"numLeafNodesCompacted":0,"numLeafNodesCompactedUndoneDueToPO":0,"numIntermediateNodesCompacted":0,"numIntermediateNodesCompactedUndoneDueToPO":0,"totalSizeOfDataToCompactInBytes":0,"totalSizeOfDataToCompactInBytesUndoneDueToPO":0,"totalLogicalSizeOfDataToCompactInBytes":0,"totalLogicalSizeOfDataToCompactInBytesUndoneDueToPO":0,"numIntermediateNodesClustered":0,"numFilesSkippedAfterExpansion":0,"numSmallFilesSkippedAfterExpansion":0,"totalSizeOfFilesSkippedAfterExpansionInBytes":0,"totalSizeOfSmallFilesSkippedAfterExpansionInBytes":0,"totalLogicalSizeOfFilesSkippedAfterExpansionInBytes":0,"totalLogicalSizeOfSmallFilesSkippedAfterExpansionInBytes":0,"totalSizeOfDataToRewriteInBytes":0,"totalLogicalSizeOfDataToRewriteInBytes":0,"timeMetrics":{"classifierTimeMs":0,"optimizerTimeMs":0,"metadataLoadTimeMs":186,"totalGetFilesForNodeCallsTimeMs":0,"totalSamplingTimeMs":0,"parentIndexBuildTimeMs":0,"metadataCreationTimeMs":0},"maxOptimizeBatchesInParallel":15,"currentIteration":1,"maxIterations":1,"clusteringStrategy":null,"splitStrategy":null,"numDowncastDimensions":null,"withPredicates":false,"numFilesSkippedByPredicates":0,"predicates":null,"isPipelinedOptimizer":false,"pipelinedTotalPlanningTimeMs":0,"pipelinedTotalBatchWaitTimeMs":0,"pipelinedPostFirstBatchWaitTimeMs":0,"coordinatorEventMetrics":null,"pipelinedOptimizerStatus":null,"pipelinedAssemblerMetrics":null,"compressionRatioFromSampling":-1,"compressionRatioSource":"n/a","compressionRatioNumSamples":0,"compressionRatioSamplingTimeMs":0,"compressionRatioTriggeredScaling":false,"compressionRatioFromPersistedEntry":false,"compressionRatioChosen":-1,"compressionRatioStalenessReason":"n/a"},"fileAgeHistogram":null,"numFilesSortedWithinFiles":0} |
| .../unity-catalog/__unitystorage/catalogs/.../tables/d0ef4269-f2a5-4df1-903d-99074c7c8c7b | {"numFilesAdded":0,"numFilesRemoved":0,"filesAdded":{"min":null,"max":null,"avg":0,"totalFiles":0,"totalSize":0},"filesRemoved":{"min":null,"max":null,"avg":0,"totalFiles":0,"totalSize":0},"partitionsOptimized":0,"zOrderStats":null,"clusteringStats":null,"numBins":0,"numBatches":0,"totalConsideredFiles":2,"totalFilesSkipped":0,"preserveInsertionOrder":true,"numFilesSkippedToReduceWriteAmplification":0,"numBytesSkippedToReduceWriteAmplification":0,"startTimeMs":1795965527945,"endTimeMs":1795965528338,"totalClusterParallelism":8,"totalScheduledTasks":0,"autoCompactParallelismStats":null,"deletionVectorStats":{"numDeletionVectorsRemoved":0,"numDeletionVectorRowsRemoved":0},"recompressionCodec":"ZSTD","numTableColumns":9,"numTableColumnsWithStats":9,"totalTaskExecutionTimeMs":0,"skippedArchivedFiles":0,"clusteringMetrics":null,"fileAgeHistogram":null,"numFilesSortedWithinFiles":0} |

The table description:
```sql
-- 5. Describe the table (partitionColumns empty, clusteringColumns filled in expected)
DESCRIBE DETAIL dbxlab.m02.ventes_part;
```

Output of query #5:

| format | id                                   | name                   | description | location                                                                                  | createdAt                | lastModified             | partitionColumns | clusteringColumns          | numFiles | sizeInBytes | properties                                                                                                                                                                                                                                                          | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                | statistics                                                   | clusterByAuto |
| ------ | ------------------------------------ | ---------------------- | ----------- | ----------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | -------------------------- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------- |
| delta  | e346f851-3110-4d0f-9c7a-d6597a2239c4 | dbxlab.m02.ventes_part | null        | .../unity-catalog/__unitystorage/catalogs/.../tables/d0ef4269-f2a5-4df1-903d-99074c7c8c7b | 2026-11-29T15:17:46.211Z | 2026-11-29T15:18:44.000Z | []               | ["client_id","date_vente"] | 2        | 79625852    | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"true","delta.liquid.hierarchicalClusteringColumns":"date_vente","delta.checkpoint.writeStatsAsStruct":"true","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","clustering","deletionVectors","domainMetadata","inCommitTimestamp","invariants","rowTracking","v2Checkpoint"] | {"numRowsDeletedByDeletionVectors":0,"numDeletionVectors":0} | false         |

The history of the table:
```sql
-- 6. Read the history (conversion operations expected)
DESCRIBE HISTORY dbxlab.m02.ventes_part;
```

Output of query #6:

| version | timestamp                | userId         | userName            | operation                              | operationParameters                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | job                                                                                                                        | notebook | queryHistoryStatementId              | clusterId | readVersion | isolationLevel    | isBlindAppend | operationMetrics                                                                                                                                                                                                                                                                                  | userMetadata | engineInfo                                          |
| ------- | ------------------------ | -------------- | ------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------ | --------- | ----------- | ----------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | --------------------------------------------------- |
| 5       | 2026-11-29T15:18:42.653Z | 77777777777777 | lab.admin@dbxlab.fr | OPTIMIZE                               | {"clusterBy":"[\"client_id\",\"date_vente\"]","batchId":"0","clusterByAuto":"false","predicate":"[]","auto":"false","isFull":"true","zOrderBy":"[]"}                                                                                                                                                                                                                                                                                                                                                                                                       | {"jobId":"","jobName":null,"jobRunId":"","runId":"","jobOwnerId":null,"triggerType":null,"workspaceId":"9999999999999999"} | null     | 01f1ec08-245a-1a74-92d6-5331d75da606 | null      | 3           | SnapshotIsolation | false         | {"numRemovedFiles":"669","numRemovedBytes":"90791816","p25FileSize":"20877179","numDeletionVectorsRemoved":"0","conflictDetectionTimeMs":"66","minFileSize":"20877179","p75FileSize":"58748673","p50FileSize":"58748673","numAddedBytes":"79625852","numAddedFiles":"2","maxFileSize":"58748673"} | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 4       | 2026-11-29T15:18:38.168Z | 77777777777777 | lab.admin@dbxlab.fr | OPTIMIZE                               | {"clusterBy":"[\"client_id\",\"date_vente\"]","batchId":"-1","clusterByAuto":"false","predicate":"[]","auto":"false","isFull":"true","zOrderBy":"[]"}                                                                                                                                                                                                                                                                                                                                                                                                      | {"jobId":"","jobName":null,"jobRunId":"","runId":"","jobOwnerId":null,"triggerType":null,"workspaceId":"9999999999999999"} | null     | 01f1ec08-245a-1a74-92d6-5331d75da606 | null      | 3           | SnapshotIsolation | true          | {}                                                                                                                                                                                                                                                                                                | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 3       | 2026-11-29T15:18:19.705Z | 77777777777777 | lab.admin@dbxlab.fr | DROP FEATURE                           | {"featureName":"materializePartitionColumns","truncateHistory":"false"}                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | {"jobId":"","jobName":null,"jobRunId":"","runId":"","jobOwnerId":null,"triggerType":null,"workspaceId":"9999999999999999"} | null     | 01f1ec08-17ba-1d57-a865-cb2a4cc8bfa2 | null      | 2           | WriteSerializable | true          | {}                                                                                                                                                                                                                                                                                                | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 2       | 2026-11-29T15:18:19.268Z | 77777777777777 | lab.admin@dbxlab.fr | REPLACE PARTITIONED BY WITH CLUSTER BY | {"oldPartitioningColumns":"date_vente","newClusteringColumns":"client_id,date_vente","clusterByAuto":"false"}                                                                                                                                                                                                                                                                                                                                                                                                                                              | {"jobId":"","jobName":null,"jobRunId":"","runId":"","jobOwnerId":null,"triggerType":null,"workspaceId":"9999999999999999"} | null     | 01f1ec08-17ba-1d57-a865-cb2a4cc8bfa2 | null      | 1           | WriteSerializable | false         | {}                                                                                                                                                                                                                                                                                                | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 1       | 2026-11-29T15:18:13.139Z | 77777777777777 | lab.admin@dbxlab.fr | UPGRADE PROTOCOL                       | {"newProtocol":"{\"minReaderVersion\":3,\"minWriterVersion\":7,\"readerFeatures\":[\"deletionVectors\",\"v2Checkpoint\"],\"writerFeatures\":[\"deletionVectors\",\"materializePartitionColumns\",\"domainMetadata\",\"v2Checkpoint\",\"rowTracking\",\"invariants\",\"appendOnly\",\"inCommitTimestamp\"]}"}                                                                                                                                                                                                                                               | {"jobId":"","jobName":null,"jobRunId":"","runId":"","jobOwnerId":null,"triggerType":null,"workspaceId":"9999999999999999"} | null     | 01f1ec08-17ba-1d57-a865-cb2a4cc8bfa2 | null      | 0           | WriteSerializable | true          | {}                                                                                                                                                                                                                                                                                                | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 0       | 2026-11-29T15:18:01.069Z | 77777777777777 | lab.admin@dbxlab.fr | CREATE TABLE AS SELECT                 | {"partitionBy":"[\"date_vente\"]","clusterBy":"[]","description":null,"isManaged":"true","properties":"{\"delta.parquet.compression.codec\":\"zstd\",\"databricks.internal.autoUpgrades.delta.enableRowTracking\":\"true\",\"delta.enableDeletionVectors\":\"true\",\"delta.checkpoint.writeStatsAsStruct\":\"true\",\"databricks.internal.autoUpgrades.delta.checkpointPolicy\":\"v2\",\"databricks.internal.autoUpgrades.delta.parquet.format.version\":\"2.12.0\",\"delta.parquet.format.version\":\"2.12.0\",\"delta.enableRowTracking\":\"true\",...} | {"jobId":"","jobName":null,"jobRunId":"","runId":"","jobOwnerId":null,"triggerType":null,"workspaceId":"9999999999999999"} | null     | 01f1ec08-075a-16a8-a0a2-e4672c95df48 | null      | null        | WriteSerializable | true          | {"numFiles":"669","numOutputRows":"10000000","numOutputBytes":"90791816"}                                                                                                                                                                                                                         | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |

The same aggregation, run again:
```sql
-- 7. Run the same aggregation again
SELECT SUM(qte) FROM dbxlab.m02.ventes_part WHERE client_id = 4242;
```

Output of query #7:

| sum(qte) | 
| -------- |
| 158      |

Execution profile of query #7:
- Rows read: 48
- Bytes read: 27.14 MB

Reading the result:
- The partitioned table has 669 files, one per day, for 10 million rows and about 90 MB (version 0 of the history). The filter is on the customer only: no partition is skipped, and the first aggregation read 86.59 MB.
- `OPTIMIZE … FULL` replaces the 669 files of about 136 KB with 2 files of 20.9 MB and 58.7 MB. Its metrics show 2 compaction tasks and no clustering task (`numClusteringTasksPlanned` at 0): at this volume, the operation mostly groups the small files.
- **`OPTIMIZE … FULL` returns 4 rows and creates 2 versions**: only the first row processes files (669 removed, 2 added), at iteration 1 of 5 at most (`currentIteration`, `maxIterations`). The following three examine the 2 new files and rewrite none. In the history, version 4 (`batchId` -1) has no metrics, and version 5 (`batchId` 0) carries the rewrite. The result does not say what these empty passes are for.
- `DESCRIBE DETAIL` confirms the conversion: `partitionColumns` is empty and `clusteringColumns` is `["client_id","date_vente"]`. The `delta.liquid.hierarchicalClusteringColumns` property is `date_vente`: as the documentation indicates, the former partition column becomes a hierarchical clustering key.
- The same aggregation returns the same sum (158) and reads 27.14 MB instead of 86.59 MB, that is about three times fewer bytes.

### The maintenance you do not trigger

**Approach**: the state of predictive optimization is first checked on the module schema. A table is then created with `CLUSTER BY AUTO`, without a clustering key, then described about 25 hours later, to give predictive optimization time to run. The operation history finally shows what predictive optimization actually did on the schema, and at what cost.

#### State of predictive optimization and automatic choice of keys

The state of predictive optimization on the schema:
```sql
-- 8. Read the state of predictive optimization on the m02 schema (enabled, inherited or not)
DESCRIBE SCHEMA EXTENDED dbxlab.m02;
```

Output of query #8:

| database_description_item | database_description_value                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Catalog Name              | dbxlab                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Namespace Name            | m02                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Comment                   | dbxlab - module m02                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Collation                 | UTF8_BINARY                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Properties                | ((unity.catalog.managed.delta.defaults.defaultClusterByAuto,true), (unity.catalog.managed.delta.defaults.delta.checkpointPolicy,v2), (unity.catalog.managed.delta.defaults.delta.enableInCommitTimestamps,true), (unity.catalog.managed.delta.defaults.delta.enableRowTracking,true), (unity.catalog.managed.delta.defaults.delta.parquet.format.version,2.12.0), (unity.catalog.managed.iceberg.defaults.delta.feature.catalogManaged,supported)) |
| Predictive Optimization   | ENABLE (inherited from METASTORE metastore_aws_eu_west_1)                                                                                                                                                                                                                                                                                                                                                                                          |

The creation of the `ventes_auto` table, then its description about 25 hours later:
```sql
-- 9. Create the ventes_auto table, with automatic choice of clustering keys
CREATE TABLE dbxlab.m02.ventes_auto CLUSTER BY AUTO
AS SELECT * FROM dbxlab.m02.ventes WHERE id < 2000000;

-- 10. Describe the ventes_auto table, about 25 hours after its creation (clusterByAuto and chosen keys)
DESCRIBE TABLE EXTENDED dbxlab.m02.ventes_auto;
```

Output of query #10:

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

#### Operation history

The system table `system.storage.predictive_optimization_operations_history` lists the operations run, with their estimated cost in DBUs (`usage_quantity`). Its records usually arrive within 12 hours. The billed cost appears in `system.billing.usage`, with `billing_origin_product` set to `PREDICTIVE_OPTIMIZATION`, under the serverless jobs SKU ([official documentation](https://docs.databricks.com/aws/en/admin/system-tables/predictive-optimization)).

The SQL query:
```sql
-- 11. Read the last five predictive optimization operations on the m02 schema (last three days)
SELECT *
FROM system.storage.predictive_optimization_operations_history
WHERE catalog_name = 'dbxlab'
  AND schema_name = 'm02'
  AND start_time >= current_timestamp() - INTERVAL 3 DAYS
ORDER BY start_time DESC
LIMIT 5;
```

Output of query #11:

| account_id                           | workspace_id     | start_time               | end_time                 | metastore_name          | metastore_id                         | catalog_name | schema_name | table_name     | table_id                             | operation_type | operation_id                         | operation_status | operation_metrics                                                                                                                       | usage_unit    | usage_quantity       |
| ------------------------------------ | ---------------- | ------------------------ | ------------------------ | ----------------------- | ------------------------------------ | ------------ | ----------- | -------------- | ------------------------------------ | -------------- | ------------------------------------ | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------- | -------------------- |
| f0000000-xxxx-xxxx-xxxx-000000000000 | 9999999999999999 | 2026-11-23T09:57:25.367Z | 2026-11-23T09:57:27.165Z | metastore_aws_eu_west_1 | f1111111-xxxx-xxxx-xxxx-111111111111 | dbxlab       | m02         | comptes        | 4e257af4-d5c7-4739-a990-ae9441d1a86e | ANALYZE        | 318a34c2-a6a0-43ac-b01b-4ca30622a1a2 | SUCCESSFUL       | {"amount_of_scanned_bytes":"3820","number_of_scanned_files":"2","staleness_percentage_reduced":"100"}                                   | ESTIMATED_DBU | 0.026990322039515048 |
| f0000000-xxxx-xxxx-xxxx-000000000000 | 9999999999999999 | 2026-11-23T09:57:15.326Z | 2026-11-23T09:57:22.365Z | metastore_aws_eu_west_1 | f1111111-xxxx-xxxx-xxxx-111111111111 | dbxlab       | m02         | evenements_str | 47578a06-493f-42e4-8d6f-9a25a94fc45f | ANALYZE        | 9b9cf529-c4bd-49a0-9a99-78e35e82b51e | SUCCESSFUL       | {"amount_of_scanned_bytes":"14694883","number_of_scanned_files":"1","staleness_percentage_reduced":"100"}                               | ESTIMATED_DBU | 0.105664558863262740 |
| f0000000-xxxx-xxxx-xxxx-000000000000 | 9999999999999999 | 2026-11-23T09:12:46.908Z | 2026-11-23T09:12:54.734Z | metastore_aws_eu_west_1 | f1111111-xxxx-xxxx-xxxx-111111111111 | dbxlab       | m02         | ventes_dv      | f1dbefdd-21b0-49c7-85b0-cfe63a6c3015 | ANALYZE        | 4452d232-4a93-4445-ae38-38a4107daf73 | SUCCESSFUL       | {"amount_of_scanned_bytes":"14870744","number_of_scanned_files":"1","staleness_percentage_reduced":"100"}                               | ESTIMATED_DBU | 0.138167556597222240 |
| f0000000-xxxx-xxxx-xxxx-000000000000 | 9999999999999999 | 2026-11-22T16:32:14.098Z | 2026-11-22T16:32:21.037Z | metastore_aws_eu_west_1 | f1111111-xxxx-xxxx-xxxx-111111111111 | dbxlab       | m02         | ventes         | 86b66691-e660-477c-99f9-0c038e41d791 | CLUSTERING     | 73c5e177-88a0-44bf-a1da-71f7d3442350 | SUCCESSFUL       | {"number_of_removed_files":"0","number_of_clustered_files":"0","amount_of_data_removed_bytes":"0","amount_of_clustered_data_bytes":"0"} | ESTIMATED_DBU | 0.191060338888888880 |
| f0000000-xxxx-xxxx-xxxx-000000000000 | 9999999999999999 | 2026-11-22T11:29:56.864Z | 2026-11-22T11:29:58.518Z | metastore_aws_eu_west_1 | f1111111-xxxx-xxxx-xxxx-111111111111 | dbxlab       | m02         | produits       | fd937a6e-ab90-4754-b296-b1f7ac230ca4 | ANALYZE        | 9f3ca2df-5829-428e-bb42-92aea6d3e81b | SUCCESSFUL       | {"amount_of_scanned_bytes":"17381","number_of_scanned_files":"8","staleness_percentage_reduced":"100"}                                  | ESTIMATED_DBU | 0.028656452691237427 |

Reading the result:
- Predictive optimization is active on the schema, inherited from the metastore.
- The schema carries default values for new managed tables: `defaultClusterByAuto` set to `true`, row tracking, in-commit timestamps, v2 checkpoints and Parquet format 2.12.0 for Delta tables, and `catalogManaged` for Iceberg tables. They explain why the `ventes` table, created without any option, has `clusterByAuto` set to `true`. They also explain the features added automatically to `ventes_uniform`.
- The `ventes_auto` table does have `clusterByAuto=true`, but the `# Clustering Information` section lists no column: at the time of reading, no key has been chosen. With 2 million rows, the table is small, which matches the case where `CLUSTER BY AUTO` "might not select keys".
- The last five operations do not concern `ventes_auto`. Four are `ANALYZE` operations, on the `comptes`, `evenements_str`, `ventes_dv` and `produits` tables. The fifth is a `CLUSTERING` on `ventes`, a consequence of its `clusterByAuto`: it clustered no file, but cost an estimated 0.19 DBU.
- Each operation costs between 0.03 and 0.19 estimated DBU. These amounts are small, but they arrive without any job having been launched.

### Deleting without rewriting

**Approach**: a copy of 2 million sales is created with deletion vectors enabled. 1% of the rows are then deleted. The table description and the history metrics show whether files were rewritten. `REORG TABLE … APPLY (PURGE)` finally applies the deletion physically.

The creation of the table with deletion vectors, then its description:
```sql
-- 12. Create the ventes_dv table, with deletion vectors enabled on this table only
CREATE TABLE dbxlab.m02.ventes_dv
TBLPROPERTIES ('delta.enableDeletionVectors' = 'true')
AS SELECT * FROM dbxlab.m02.ventes WHERE id < 2000000;

-- 13. Describe the table before deletion (numFiles, sizeInBytes)
DESCRIBE DETAIL dbxlab.m02.ventes_dv;
```

Output of query #13:

| format | id                                   | name                 | description | location                                                                                  | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                   | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                | statistics                                                   | clusterByAuto |
| ------ | ------------------------------------ | -------------------- | ----------- | ----------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------- |
| delta  | ae4789d6-3a9a-4633-9fc7-21a44d949fdf | dbxlab.m02.ventes_dv | null        | .../unity-catalog/__unitystorage/catalogs/.../tables/60be8b28-e878-4b2a-805d-0402ec05e325 | 2026-11-24T16:01:56.143Z | 2026-11-24T16:01:58.000Z | []               | []                | 1        | 18136898    | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"true","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","clustering","deletionVectors","domainMetadata","inCommitTimestamp","invariants","rowTracking","v2Checkpoint"] | {"numRowsDeletedByDeletionVectors":0,"numDeletionVectors":0} | true          |

Deleting 1% of the rows:
```sql
-- 14. Delete 1% of the rows
DELETE FROM dbxlab.m02.ventes_dv WHERE pmod(id, 100) = 0;
```

Output of query #14:

| num_affected_rows | 
| ----------------- |
| 20000             |

The table description after the deletion:
```sql
-- 15. Describe the table after the deletion (files unchanged if deletion vectors were written)
DESCRIBE DETAIL dbxlab.m02.ventes_dv;
```

Output of query #15:

| format | id                                   | name                 | description | location                                                                                  | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                   | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                | statistics                                                       | clusterByAuto |
| ------ | ------------------------------------ | -------------------- | ----------- | ----------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------- |
| delta  | ae4789d6-3a9a-4633-9fc7-21a44d949fdf | dbxlab.m02.ventes_dv | null        | .../unity-catalog/__unitystorage/catalogs/.../tables/60be8b28-e878-4b2a-805d-0402ec05e325 | 2026-11-24T16:01:56.143Z | 2026-11-24T16:02:34.000Z | []               | []                | 1        | 18136898    | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"true","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","clustering","deletionVectors","domainMetadata","inCommitTimestamp","invariants","rowTracking","v2Checkpoint"] | {"numRowsDeletedByDeletionVectors":20000,"numDeletionVectors":1} | true          |

The table's history:
```sql
-- 16. Read the history (operationMetrics of the DELETE)
DESCRIBE HISTORY dbxlab.m02.ventes_dv;
```

Output of query #16:

| version | timestamp                | userId         | userName            | operation              | operationParameters                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | job                                                                                                                        | notebook | queryHistoryStatementId              | clusterId | readVersion | isolationLevel    | isBlindAppend | operationMetrics                                                                                                                                                                                                                                                                                                              | userMetadata | engineInfo                                          |
| ------- | ------------------------ | -------------- | ------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------ | --------- | ----------- | ----------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | --------------------------------------------------- |
| 1       | 2026-11-24T16:02:33.488Z | 77777777777777 | lab.admin@dbxlab.fr | DELETE                 | {"predicate":"[\"(pmod(id#18678L, 100) = 0)\"]"}                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | {"jobId":"","jobName":null,"jobRunId":"","runId":"","jobOwnerId":null,"triggerType":null,"workspaceId":"9999999999999999"} | null     | 01f1e820-7435-1965-aa10-1a8d3b78587a | null      | 0           | WriteSerializable | false         | {"numRemovedFiles":"0","numRemovedBytes":"0","numCopiedRows":"0","numDeletionVectorsAdded":"1","executionTimeMs":"1884","numDeletionVectorsUpdated":"0","numAddedFiles":"0","numDeletionVectorsRemoved":"0","numAddedChangeFiles":"0","numDeletedRows":"20000","scanTimeMs":"1416","numAddedBytes":"0","rewriteTimeMs":"455"} | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 0       | 2026-11-24T16:01:57.523Z | 77777777777777 | lab.admin@dbxlab.fr | CREATE TABLE AS SELECT | {...,"isManaged":"true","properties":"{\"delta.parquet.compression.codec\":\"zstd\",\"databricks.internal.autoUpgrades.delta.enableRowTracking\":\"true\",\"delta.enableDeletionVectors\":\"true\",\"databricks.internal.autoUpgrades.delta.parquet.format.version\":\"2.12.0\",\"delta.parquet.format.version\":\"2.12.0\",\"delta.enableRowTracking\":\"true\",...}","statsOnLoad":"true","clusterByAuto":"true","clusteringOnWriteStatus":"Reason for skipping: Nonexistent clustering column, generally when replacing a Liquid table with a table without clustering columns"} | {"jobId":"","jobName":null,"jobRunId":"","runId":"","jobOwnerId":null,"triggerType":null,"workspaceId":"9999999999999999"} | null     | 01f1e820-5eb2-14c3-8a9e-2a6503509b0c | null      | null        | WriteSerializable | true          | {"numFiles":"1","numOutputRows":"2000000","numOutputBytes":"18136898"}                                                                                                                                                                                                                                                        | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |

The physical application of the deletion:
```sql
-- 17. Physically apply the deletion (files rewritten)
REORG TABLE dbxlab.m02.ventes_dv APPLY (PURGE);
```

Output of query #17:

| path | metrics |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| .../unity-catalog/__unitystorage/catalogs/.../tables/60be8b28-e878-4b2a-805d-0402ec05e325 | {"numFilesAdded":1,"numFilesRemoved":1,"filesAdded":{"min":14870744,"max":14870744,"avg":14870744,"totalFiles":1,"totalSize":14870744},"filesRemoved":{"min":18136898,"max":18136898,"avg":18136898,"totalFiles":1,"totalSize":18136898},"partitionsOptimized":0,"zOrderStats":null,"clusteringStats":null,"numBins":0,"numBatches":1,"totalConsideredFiles":1,"totalFilesSkipped":0,"preserveInsertionOrder":true,"numFilesSkippedToReduceWriteAmplification":0,"numBytesSkippedToReduceWriteAmplification":0,"startTimeMs":1795536212158,"endTimeMs":1795536215101,"totalClusterParallelism":8,"totalScheduledTasks":1,"autoCompactParallelismStats":null,"deletionVectorStats":{"numDeletionVectorsRemoved":1,"numDeletionVectorRowsRemoved":20000},"recompressionCodec":null,"numTableColumns":9,"numTableColumnsWithStats":9,"totalTaskExecutionTimeMs":865,"skippedArchivedFiles":0,"clusteringMetrics":null,"fileAgeHistogram":null,"numFilesSortedWithinFiles":0} |
    
The table description after the rewrite:
```sql
-- 18. Describe the table after the rewrite
DESCRIBE DETAIL dbxlab.m02.ventes_dv;
```

Output of query #18:

| format | id                                   | name                 | description | location                                                                                  | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                   | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                | statistics                                                   | clusterByAuto |
| ------ | ------------------------------------ | -------------------- | ----------- | ----------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------- |
| delta  | ae4789d6-3a9a-4633-9fc7-21a44d949fdf | dbxlab.m02.ventes_dv | null        | .../unity-catalog/__unitystorage/catalogs/.../tables/60be8b28-e878-4b2a-805d-0402ec05e325 | 2026-11-24T16:01:56.143Z | 2026-11-24T16:03:35.000Z | []               | []                | 1        | 14870744    | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"true","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","clustering","deletionVectors","domainMetadata","inCommitTimestamp","invariants","rowTracking","v2Checkpoint"] | {"numRowsDeletedByDeletionVectors":0,"numDeletionVectors":0} | true          |

Reading the result:
- Before the deletion, the table fits in a single 18.1 MB file, with no deletion vector (`numDeletionVectors` at 0).
- The `DELETE` removes 20,000 rows, that is 1% of the 2 million. The file stays the same: `numFiles` and `sizeInBytes` do not change. Only the statistics move: `numRowsDeletedByDeletionVectors` goes to 20,000 and `numDeletionVectors` to 1.
- The history confirms it: the `DELETE` removed or added no file (`numRemovedFiles` and `numAddedFiles` at 0), copied no row (`numCopiedRows` at 0), and wrote one deletion vector (`numDeletionVectorsAdded` at 1).
- `REORG TABLE … APPLY (PURGE)` rewrites the file: it removes the old 18.1 MB file, adds a 14.9 MB one, and removes the deletion vector and its 20,000 rows (`deletionVectorStats`). After the rewrite, the statistics go back to 0.
- The old file, which still contains the deleted rows, stays in storage until the next `VACUUM`: this is the last step of a GDPR erasure.

### The price of compatibility

**Approach**: a small table is created without deletion vectors, and its protocol is checked. Deletion vectors are then enabled, then type widening, before a column is widened from `INT` to `BIGINT`. The protocol is reread after each feature, and the history shows whether the widening rewrote the files.

The creation of the `proto` table, then its description:
```sql
-- 19. Create the proto table, without deletion vectors
CREATE TABLE dbxlab.m02.proto (id INT, montant INT)
TBLPROPERTIES ('delta.enableDeletionVectors' = 'false');

-- 20. Describe the table (starting protocol)
DESCRIBE DETAIL dbxlab.m02.proto;
```

Output of query #20:

| format | id                                   | name             | description | location                                                                                  | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                    | minReaderVersion | minWriterVersion | tableFeatures                                                                                 | statistics | clusterByAuto |
| ------ | ------------------------------------ | ---------------- | ----------- | ----------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ---------------- | --------------------------------------------------------------------------------------------- | ---------- | ------------- |
| delta  | d2a415d6-00fa-4a46-8b8e-3b735f663b54 | dbxlab.m02.proto | null        | .../unity-catalog/__unitystorage/catalogs/.../tables/da2a5f51-6ffe-4a0a-b247-fa48bc2f9310 | 2026-11-29T15:22:56.907Z | 2026-11-29T15:22:58.000Z | []               | []                | 0        | 0           | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"false","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","domainMetadata","inCommitTimestamp","invariants","rowTracking","v2Checkpoint"] | {}         | false         |

Enabling deletion vectors, then describing the table:
```sql
-- 21. Enable deletion vectors
ALTER TABLE dbxlab.m02.proto SET TBLPROPERTIES ('delta.enableDeletionVectors' = 'true');

-- 22. Describe the table (deletionVectors expected in tableFeatures)
DESCRIBE DETAIL dbxlab.m02.proto;
```

Output of query #22:

| format | id                                   | name             | description | location                                                                                  | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                   | minReaderVersion | minWriterVersion | tableFeatures                                                                                                   | statistics                                                   | clusterByAuto |
| ------ | ------------------------------------ | ---------------- | ----------- | ----------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | ---------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------- |
| delta  | d2a415d6-00fa-4a46-8b8e-3b735f663b54 | dbxlab.m02.proto | null        | .../unity-catalog/__unitystorage/catalogs/.../tables/da2a5f51-6ffe-4a0a-b247-fa48bc2f9310 | 2026-11-29T15:22:56.907Z | 2026-11-29T15:23:14.000Z | []               | []                | 0        | 0           | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"true","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","deletionVectors","domainMetadata","inCommitTimestamp","invariants","rowTracking","v2Checkpoint"] | {"numRowsDeletedByDeletionVectors":0,"numDeletionVectors":0} | false         |

Enabling type widening, inserting two rows, widening the column, then describing the table:
```sql
-- 23. Enable type widening
ALTER TABLE dbxlab.m02.proto SET TBLPROPERTIES ('delta.enableTypeWidening' = 'true');

-- 24. Insert two rows
INSERT INTO dbxlab.m02.proto VALUES (1, 10), (2, 20);

-- 25. Widen the montant column from INT to BIGINT (without rewriting the files)
ALTER TABLE dbxlab.m02.proto ALTER COLUMN montant TYPE BIGINT;

-- 26. Describe the table (typeWidening expected in tableFeatures)
DESCRIBE DETAIL dbxlab.m02.proto;
```

Output of query #26:

| format | id                                   | name             | description | location                                                                                  | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                                                     | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                  | statistics                                                   | clusterByAuto |
| ------ | ------------------------------------ | ---------------- | ----------- | ----------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ | ------------- |
| delta  | d2a415d6-00fa-4a46-8b8e-3b735f663b54 | dbxlab.m02.proto | null        | .../unity-catalog/__unitystorage/catalogs/.../tables/da2a5f51-6ffe-4a0a-b247-fa48bc2f9310 | 2026-11-29T15:22:56.907Z | 2026-11-29T15:23:49.000Z | []               | []                | 1        | 1148        | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"true","delta.enableTypeWidening":"true","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","deletionVectors","domainMetadata","inCommitTimestamp","invariants","rowTracking","typeWidening","v2Checkpoint"] | {"numRowsDeletedByDeletionVectors":0,"numDeletionVectors":0} | false         |

The table's history:
```sql
-- 27. Read the history (no write metrics expected for the widening)
DESCRIBE HISTORY dbxlab.m02.proto;
```

Output of query #27:

| version | timestamp                | userId         | userName            | operation         | operationParameters                                                                                                                                                                                                                                                                                                                                                          | job                                               | notebook | queryHistoryStatementId              | clusterId | readVersion | isolationLevel    | isBlindAppend | operationMetrics                                             | userMetadata | engineInfo                                          |
| ------- | ------------------------ | -------------- | ------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | -------- | ------------------------------------ | --------- | ----------- | ----------------- | ------------- | ------------------------------------------------------------ | ------------ | --------------------------------------------------- |
| 4       | 2026-11-29T15:23:48.591Z | 77777777777777 | lab.admin@dbxlab.fr | CHANGE COLUMN     | {"column":"{\"name\":\"montant\",\"type\":\"long\",\"nullable\":true,\"metadata\":{}}"}                                                                                                                                                                                                                                                                                      | {"jobId":"",...,"workspaceId":"9999999999999999"} | null     | 01f1ec08-dfac-13e5-bb85-638e0440939b | null      | 3           | WriteSerializable | true          | {}                                                           | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 3       | 2026-11-29T15:23:43.475Z | 77777777777777 | lab.admin@dbxlab.fr | WRITE             | {"mode":"Append","statsOnLoad":"true","partitionBy":"[]"}                                                                                                                                                                                                                                                                                                                    | {"jobId":"",...,"workspaceId":"9999999999999999"} | null     | 01f1ec08-dc5d-107c-bef0-678da83df807 | null      | 2           | WriteSerializable | true          | {"numFiles":"1","numOutputRows":"2","numOutputBytes":"1148"} | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 2       | 2026-11-29T15:23:38.712Z | 77777777777777 | lab.admin@dbxlab.fr | SET TBLPROPERTIES | {"properties":"{\"delta.enableTypeWidening\":\"true\"}"}                                                                                                                                                                                                                                                                                                                     | {"jobId":"",...,"workspaceId":"9999999999999999"} | null     | 01f1ec08-d9db-166c-be22-9c8c8ca0f125 | null      | 1           | WriteSerializable | true          | {}                                                           | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 1       | 2026-11-29T15:23:13.783Z | 77777777777777 | lab.admin@dbxlab.fr | SET TBLPROPERTIES | {"properties":"{\"delta.enableDeletionVectors\":\"true\"}"}                                                                                                                                                                                                                                                                                                                  | {"jobId":"",...,"workspaceId":"9999999999999999"} | null     | 01f1ec08-caf3-1101-801a-361f48078737 | null      | 0           | WriteSerializable | true          | {}                                                           | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |
| 0       | 2026-11-29T15:22:57.148Z | 77777777777777 | lab.admin@dbxlab.fr | CREATE TABLE      | {...,"isManaged":"true","properties":"{\"delta.parquet.compression.codec\":\"zstd\",\"databricks.internal.autoUpgrades.delta.enableRowTracking\":\"true\",\"delta.enableDeletionVectors\":\"false\",\"databricks.internal.autoUpgrades.delta.parquet.format.version\":\"2.12.0\",\"delta.parquet.format.version\":\"2.12.0\",\"delta.enableRowTracking\":\"true\",...}",...} | {"jobId":"",...,"workspaceId":"9999999999999999"} | null     | 01f1ec08-c0a4-1683-ad33-aec0abe91b77 | null      | null        | WriteSerializable | true          | {}                                                           | null         | Databricks-Runtime/19.15.x-aarch64-photon-scala2.13 |

Reading the result:
- Enabling deletion vectors adds `deletionVectors` to the list. The compatibility shows in the `tableFeatures` list.
- Widening `montant` adds `typeWidening`. The list now counts eight features for a two-row table. The two added by this Lab, `deletionVectors` and `typeWidening`, also concern readers: a client that does not support them can no longer open the table.
- The history confirms that the files were not rewritten. The table still has this single file of 1,148 bytes: the widening changed only the schema.

# Modern types: VARIANT

## Overview

**The `VARIANT` type** stores semi-structured data in binary form, without a fixed schema. It has been available since Runtime 15.4, and Databricks recommends it over JSON strings. A field is extracted with a type, using `variant_get`, `try_variant_get` or a `::` cast ([official documentation](https://docs.databricks.com/aws/en/semi-structured/variant)).

**Shredding** moves the most frequent fields into separate columns of the Parquet file, which "reduces the I/O required to read fields and improves compression". 
Since Runtime 17.3, it is **enabled by default** when a table containing a `VARIANT` column is created with `CREATE TABLE`. 
The corresponding property is `delta.enableVariantShredding` for a Delta table and `iceberg.enableVariantShredding` for an Iceberg table. 
Runtime 17.3 or later is required for both reading and writing, and Runtime 18.1 is recommended for statistics and data skipping on `VARIANT`. 
Enabling shredding afterwards does not convert existing data: it must be rewritten with `REORG TABLE … APPLY (SHRED VARIANT)` ([official documentation](https://docs.databricks.com/aws/en/delta/variant-shredding)).

## Points of attention

**`VARIANT` cannot be compared.** A `VARIANT` column cannot serve as a clustering key, a partition key or a `ZORDER` key. 
It cannot be compared, grouped, sorted, or used in any set operation. A typed field must be extracted before filtering, grouping or sorting.

**Shredding has its limits.** It adds an overhead at write time. It applies only to top-level `VARIANT` columns and to `VARIANT` fields within structures, not to values stored in arrays or maps.

## Lab

### Shredding you do not see

**Approach**: a table with a `VARIANT` column is created with `CREATE TABLE`, then loaded with 2 million events. Its properties show whether shredding was enabled by default. A twin table stores the same events as a JSON string. The same field is then summed in both tables, and the bytes read are compared in the query profile.

The creation and loading of the `VARIANT` table, then reading its properties:
```sql
-- 1. Create the evenements table, with a VARIANT column
CREATE TABLE dbxlab.m02.evenements (id BIGINT, raw VARIANT);

-- 2. Insert 2 million events (options field present in 10% of cases)
INSERT INTO dbxlab.m02.evenements
SELECT id, parse_json(to_json(named_struct(
  'caisse', named_struct('id', pmod(xxhash64(id, 'caisse'), 300), 'version', '4.2'),
  'montant', qte * prix_unit,
  'options', IF(pmod(id, 10) = 0, named_struct('fidelite', true), NULL))))
FROM dbxlab.m02.ventes WHERE id < 2000000;

-- 3. Read the table properties (shredding enabled by default?)
SHOW TBLPROPERTIES dbxlab.m02.evenements;
```

Output of query #3:

| key                            | value     |
| ------------------------------ | --------- |
| delta.enableVariantShredding   | true      |
| delta.feature.variantShredding | supported |
| delta.feature.variantType      | supported |
| delta.parquet.format.version   | 2.12.0    |

The creation of the JSON-string twin table, then the sum on the `VARIANT` table:
```sql
-- 4. Create the evenements_str twin table, with the same events as a JSON string
CREATE TABLE dbxlab.m02.evenements_str AS SELECT id, to_json(raw) AS raw FROM dbxlab.m02.evenements;

-- 5. Sum the montant field in the VARIANT table (bytes read: see the profile)
SELECT SUM(raw:montant::DOUBLE) FROM dbxlab.m02.evenements;
```

Output of query #5:

| sum(CAST(variant_get(raw, $.montant, 'VARIANT') AS montant AS DOUBLE)) | 
| ---------------------------------------------------------------------- |
| 605619009.8098147                                                      |

Execution profile of query #5:
- Rows read: 2,000,000
- Bytes read: 3.12 MB

The same sum on the JSON-string table:
```sql
-- 6. Sum the montant field in the JSON-string table (bytes read: see the profile)
SELECT SUM(get_json_object(raw, '$.montant')::DOUBLE) FROM dbxlab.m02.evenements_str;
```

Output of query #6:

| sum(CAST(get_json_object(raw, $.montant) AS DOUBLE)) |
| ---------------------------------------------------- |
| 605619009.8098147                                    | 

Execution profile of query #6:
- Rows read: 2,000,000
- Bytes read: 12.29 MB

Reading the result:
- Shredding was indeed enabled by default: `delta.enableVariantShredding` is `true`, and the `variantShredding` and `variantType` features are declared in the protocol. No option requested it at creation.
- Both queries return the same sum, `605 619 009,81`, and both read 2 million rows.
- The `VARIANT` table reads 3.12 MB, against 12.29 MB for the JSON string, that is about four times fewer. The `montant` field, stored separately by shredding, is read on its own, whereas the JSON string must be read in full and then parsed.

### What `VARIANT` refuses

**Approach**: two forbidden operations on a `VARIANT` column are attempted: a grouping, then a clustering. The same question is then asked on an extracted, typed field.

Grouping by the `VARIANT` column:
```sql
-- 7. Group by the VARIANT column (refusal expected)
SELECT raw, COUNT(*) FROM dbxlab.m02.evenements GROUP BY raw;
```

Output of query #7:
```text
[GROUP_EXPRESSION_TYPE_IS_NOT_ORDERABLE] The expression "raw" cannot be used as a grouping expression because its data type "VARIANT" is not an orderable data type. SQLSTATE: 42822; line 1, pos 57
```

Clustering by the `VARIANT` column:
```sql
-- 8. Cluster by the VARIANT column (refusal expected)
ALTER TABLE dbxlab.m02.evenements CLUSTER BY (raw);
```

Output of query #8:
```text
[DELTA_CLUSTERING_COLUMNS_DATATYPE_NOT_SUPPORTED] CLUSTER BY is not supported because the following column(s): raw : VARIANT don't support data skipping.
```

Grouping by an extracted, typed field:
```sql
-- 9. Group by an extracted, typed field: the three most active tills
SELECT raw:caisse.id::INT AS caisse, COUNT(*) FROM dbxlab.m02.evenements
GROUP BY ALL ORDER BY 2 DESC LIMIT 3;
```

Output of query #9:

| caisse | count(1) |
| ------ | -------- |
| 30     | 6967     |
| 33     | 6903     |
| 256    | 6866     |

Reading the result:
- The grouping is refused because `VARIANT` is not an orderable type (`GROUP_EXPRESSION_TYPE_IS_NOT_ORDERABLE`).
- The clustering is refused because the column does not support data skipping (`DELTA_CLUSTERING_COLUMNS_DATATYPE_NOT_SUPPORTED`): a clustering key must have statistics.
- Once the field `caisse.id` is extracted and typed as `INT`, the grouping works.

# Multi-table transactions

## Overview

**The status.** Transactions are GA for Delta and Iceberg tables managed by Unity Catalog. 
A transaction groups several SQL statements, on one or more tables: the changes either all succeed or are all rolled back together. 
Two syntaxes exist: `BEGIN ATOMIC … END;` for a non-interactive transaction, and `BEGIN TRANSACTION; … COMMIT;` for an interactive transaction ([official documentation](https://docs.databricks.com/aws/en/transactions/)).

**The prerequisite: catalog commits.** Each written table must be managed by Unity Catalog and use catalog commits: the catalog then coordinates the table's commits.
At creation, they are enabled with `TBLPROPERTIES ('delta.feature.catalogManaged' = 'supported')`, and `catalogManaged` appears in `tableFeatures` ([official documentation](https://docs.databricks.com/aws/en/delta/catalog-commits)). 
An existing table can also be converted with `ALTER TABLE`, starting from Runtime 18.0. 

**The model.** A non-interactive transaction runs on any SQL warehouse, on serverless compute, and on Runtime 18.0 or later. 
If one of its statements fails, "Databricks automatically rolls back all changes" ([official documentation](https://docs.databricks.com/aws/en/transactions/transaction-modes)).
An interactive transaction, sent over several calls, runs only on a SQL warehouse. An error interrupts it, and it then waits for an explicit `ROLLBACK`. 
In both modes, reads are repeatable: a snapshot of each table is taken at first access. 
Concurrency control is **optimistic**: a conflict is detected at commit time, and the transaction fails.

## Points of attention

**No DDL, no time travel.** A transaction accepts neither `CREATE`, `ALTER` nor `DROP`. It does not accept `SHOW TABLES` either, nor reading system tables, nor time travel (`VERSION AS OF`). 
It reads or modifies at most 100 tables combined, and reads at most 100 views. An interactive transaction idle for 10 minutes is cancelled, as is any transaction running longer than 48 hours. The recorded lineage remains, even after a rollback.

**Optimism has a cost for the caller.** The conflict is detected at commit time, and it is up to the caller to replay the transaction. 
In non-interactive mode, conflicts are detected at the row level when row-level concurrency is enabled on the target tables. 
In interactive mode, they are detected at the table level, except for an `INSERT` that does not read the target table. 
Two interactive sessions that modify two different rows of the same table can therefore conflict.

**Catalog commits affect the protocol.** `catalogManaged` is a table feature: a client must support it to read or write the table. On Databricks, Runtime 16.4 or later is required. 
Catalog commits are also incompatible with external access to streaming tables and materialized views. 
Before enabling them on a table already read by other engines, check that those engines support them ([official documentation](https://docs.databricks.com/aws/en/delta/catalog-commits)).


## Lab

### Creating the tables

**Approach**: three tables are created. The `comptes` and `journal` tables have catalog commits; the `journal_sans_cc` table does not, and serves as a control in the next Lab. Two accounts are then inserted, and the description of the `comptes` table shows the `catalogManaged` feature.

The SQL queries:
```sql
-- 1. Create the comptes table, with catalog commits (required for a transaction)
CREATE TABLE dbxlab.m02.comptes (id INT, solde DECIMAL(10,2))
TBLPROPERTIES ('delta.feature.catalogManaged' = 'supported');

-- 2. Create the journal table, with catalog commits
CREATE TABLE dbxlab.m02.journal (ts TIMESTAMP, de INT, vers INT, montant DECIMAL(10,2))
TBLPROPERTIES ('delta.feature.catalogManaged' = 'supported');

-- 3. Create the journal_sans_cc table, without catalog commits
CREATE TABLE dbxlab.m02.journal_sans_cc (ts TIMESTAMP, de INT, vers INT, montant DECIMAL(10,2));

-- 4. Insert two accounts
INSERT INTO dbxlab.m02.comptes VALUES (1, 100.00), (2, 50.00);

-- 5. Describe the comptes table (catalogManaged expected in tableFeatures)
DESCRIBE DETAIL dbxlab.m02.comptes;
```

Output of query #5:

| format | id                                   | name               | description | location                                                                                  | createdAt                | lastModified             | partitionColumns | clusteringColumns | numFiles | sizeInBytes | properties                                                                                                                                                   | minReaderVersion | minWriterVersion | tableFeatures                                                                                                                                                       | statistics                                                   | clusterByAuto |
| ------ | ------------------------------------ | ------------------ | ----------- | ----------------------------------------------------------------------------------------- | ------------------------ | ------------------------ | ---------------- | ----------------- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------- |
| delta  | 5ad371fe-d2ed-4733-9d81-4e493438b86e | dbxlab.m02.comptes | null        | .../unity-catalog/__unitystorage/catalogs/.../tables/4e257af4-d5c7-4739-a990-ae9441d1a86e | 2026-11-23T09:23:20.686Z | 2026-11-23T09:23:31.000Z | []               | []                | 1        | 1175        | {"delta.parquet.compression.codec":"zstd","delta.enableDeletionVectors":"true","delta.parquet.format.version":"2.12.0","delta.enableRowTracking":"true",...} | 3                | 7                | ["appendOnly","catalogManaged","clustering","deletionVectors","domainMetadata","inCommitTimestamp","invariants","rowTracking","v2Checkpoint","vacuumProtocolCheck"] | {"numRowsDeletedByDeletionVectors":0,"numDeletionVectors":0} | true          |

Reading the result:
- `catalogManaged` appears in `tableFeatures`: the `comptes` table can be written in a transaction.
- After inserting the two accounts, the table holds a 1,175-byte file.

### The transfer that succeeds, then the one that fails

**Approach**: a transfer of 30 from account 1 to account 2 is first run in a non-interactive transaction, with its entry written to the journal. The same transfer is then replayed, with a division by zero in the last statement. Finally, a transaction attempts to write to the table without catalog commits.

The first transfer, then reading the balances:
```sql
-- 6. Transfer 30 from account 1 to account 2, in a transaction
BEGIN ATOMIC
  UPDATE dbxlab.m02.comptes SET solde = solde - 30 WHERE id = 1;
  UPDATE dbxlab.m02.comptes SET solde = solde + 30 WHERE id = 2;
  INSERT INTO dbxlab.m02.journal VALUES (current_timestamp(), 1, 2, 30);
END;

-- 7. Read the balances
SELECT * FROM dbxlab.m02.comptes ORDER BY id;
```

Output of query #7:

| id  | solde |
| --- | ----- |
| 1   | 70.00 |
| 2   | 80.00 |

The same transfer, with a division by zero:
```sql
-- 8. Replay the transfer, with a division by zero in the INSERT (automatic rollback expected)
BEGIN ATOMIC
  UPDATE dbxlab.m02.comptes SET solde = solde - 30 WHERE id = 1;
  UPDATE dbxlab.m02.comptes SET solde = solde + 30 WHERE id = 2;
  INSERT INTO dbxlab.m02.journal VALUES (current_timestamp(), 1, 2, 30 / 0);
END;
```

Output of query #8:
```text
[INVALID_INLINE_TABLE.FAILED_SQL_EXPRESSION_EVALUATION] Invalid inline table. Failed to evaluate the SQL expression "(30 / 0)". Please check your syntax and ensure all required tables and columns are available. SQLSTATE: 42000; line 4, pos 33
```

Reading the balances again:
```sql
-- 9. Read the balances again
SELECT * FROM dbxlab.m02.comptes ORDER BY id;
```

Output of query #9:

| id  | solde |
| --- | ----- |
| 1   | 70.00 |
| 2   | 80.00 |

Writing, in a transaction, to the table without catalog commits:
```sql
-- 10. Write to the table without catalog commits, in a transaction (refusal expected)
BEGIN ATOMIC
  INSERT INTO dbxlab.m02.journal_sans_cc VALUES (current_timestamp(), 1, 2, 1);
END;
```

Output of query #10:
```text
[TRANSACTION_NOT_SUPPORTED.WRITE_NON_CATALOG_MANAGED_TABLE] Failed to execute the statement. Table `dbxlab`.`m02`.`journal_sans_cc` does not have table feature 'catalogManaged' enabled. Only tables with this feature enabled can be written to in a transaction. Please enable this feature and then retry the transaction.
```

Reading the result:
- The first transfer is committed: account 1 goes from 100 to 70, and account 2 from 50 to 80.
- The second one fails on the evaluation of `30 / 0`, in the `INSERT` into the journal. The balances stay at 70 and 80: no change is kept.
- The write to `journal_sans_cc` is refused (`TRANSACTION_NOT_SUPPORTED.WRITE_NON_CATALOG_MANAGED_TABLE`): without the `catalogManaged` feature, a table cannot be written in a transaction.

### What the transaction refuses

**Approach**: two interactive transactions are opened on the SQL warehouse. The first writes to the journal, then tries to create a table. The second attempts a read with time travel. The statements are run one by one.

The reading of the journal, to run on a SQL warehouse:
```sql
-- 11. Read the journal table
SELECT * FROM dbxlab.m02.journal;
```

Output of query #11:

| ts                       | de  | vers | montant |
| ------------------------ | --- | ---- | ------- |
| 2026-11-23T09:24:03.520Z | 1   | 2    | 30.00   |

The first interactive transaction, to run statement by statement:
```sql
-- 12. Open an interactive transaction, write, then attempt a DDL (refusal expected)
BEGIN TRANSACTION;
INSERT INTO dbxlab.m02.journal VALUES (current_timestamp(), 2, 1, 5);
SELECT * FROM dbxlab.m02.journal;
CREATE TABLE dbxlab.m02.interdit (a INT);
SELECT * FROM dbxlab.m02.journal;
ROLLBACK;
-- Read the journal again after the rollback
SELECT * FROM dbxlab.m02.journal;
```

Output of block #12:
```text
[TRANSACTION_NOT_SUPPORTED.COMMAND] Failed to execute the statement. Command CreateTable is not supported in a transaction. For the list of supported commands, see https://docs.databricks.com/transactions/index.html#supported-operations.

[TRANSACTION_ROLLBACK_REQUIRED_AFTER_ABORT.PREVIOUS_QUERY_FAILURE] The current transaction has been aborted. Please run `ROLLBACK TRANSACTION` before continuing. Abort reason: The previous query in the transaction failed.
```

Output of the read that follows the `ROLLBACK`:

| ts                       | de  | vers | montant |
| ------------------------ | --- | ---- | ------- |
| 2026-11-23T09:24:03.520Z | 1   | 2    | 30.00   |

The second interactive transaction, with a read through time travel:
```sql
-- 13. Open an interactive transaction, then attempt time travel (refusal expected)
BEGIN TRANSACTION;
SELECT * FROM dbxlab.m02.comptes VERSION AS OF 1;
ROLLBACK;
```

Output of block #13:
```text
[TRANSACTION_NOT_SUPPORTED.TIME_TRAVEL_QUERY] Failed to execute the statement. Time travel queries are not supported in a transaction. Please remove the temporal specification when referring to table `dbxlab`.`m02`.`comptes` and then retry the transaction.
```

Reading the result:
- The journal contains only one write: that of the first transfer, of 30.00. The transfer cancelled in the previous Lab left nothing there.
- The `CREATE TABLE` is refused (`TRANSACTION_NOT_SUPPORTED.COMMAND`). The transaction is then aborted: the next statement is refused in turn (`TRANSACTION_ROLLBACK_REQUIRED_AFTER_ABORT`), and only a `ROLLBACK` allows it to continue.
- After the `ROLLBACK`, the journal still contains only the write of the first transfer: the row inserted in the transaction is discarded.
- The read through time travel is refused (`TRANSACTION_NOT_SUPPORTED.TIME_TRAVEL_QUERY`).


# Lakebase and LTAP

## Overview

**Lakebase** is a serverless Postgres managed by Databricks, with autoscaling and scale to zero. 

**Lakebase Search** is the vector, full-text (BM25) and hybrid search engine built natively into Databricks Lakebase Postgres. It runs semantic and keyword searches directly in the operational PostgreSQL database, joining the results with your transactional tables in a single SQL query


**Storage architecture**. It manages data storage *(cloud object storage managed by Databricks)* through a distributed architecture that fully separates compute from storage, inherited from the Neon technology integrated into Databricks. The PostgreSQL engine that runs your queries is stateless and keeps no copy of the data on its local disk ([official documentation](https://docs.databricks.com/aws/fr/oltp/projects/storage-architecture))


**A project** groups branches and computes that suspend. 
[Its limits](https://docs.databricks.com/aws/en/oltp/projects/limitations): 20 active computes at the same time (default limit), 500 branches, and an adjustable history window of 2 to 30 days, 7 by default. 
An [autoscaled compute](https://docs.databricks.com/aws/en/oltp/projects/manage-computes) ranges from 0.5 to 64 CU. 
Suspension occurs after an adjustable inactivity period of 60 seconds to 7 days, 24 hours by default. On wake-up, the credentials remain valid, but the session context is reset ([official documentation](https://docs.databricks.com/aws/en/oltp/projects/scale-to-zero)).

**Synced tables** serve a Unity Catalog table in Postgres: they "create a managed copy of your Unity Catalog data in Lakebase", read-only for applications. They have three modes ([official documentation](https://docs.databricks.com/aws/en/oltp/projects/sync-tables)):

| Mode       | How it works                                                                    | When to use it                                           | Cost                                             |
| ---------- | ------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------ |
| Snapshot   | full copy at each sync                                                          | more than 10% of rows change per cycle                   | ten times more efficient in that case            |
| Triggered  | incremental, on demand or at an interval, through the source's change data feed | rows change at a known rate                              | good trade-off, but expensive under a 5 min interval |
| Continuous | continuous stream, a few seconds of latency, 15 s minimum interval              | changes must appear almost in real time                  | the highest                                      |

The Continuous mode also requires a change data feed on the source. 

**LTAP Direct Writes** speeds up loading of synced tables: it writes directly into the branch's storage, without going through the Postgres compute. Initial loading benefits in all modes, and each sync benefits in Snapshot mode. 
It is disabled by default: it is ticked when each synced table is created, and it cannot be added to an existing synced table. It requires a project on Postgres 16, 17 or 18 ([official documentation](https://docs.databricks.com/aws/en/oltp/projects/sync-tables)).

**Use case.** A booking application reads a stock computed in the lakehouse and writes bookings.
- **Advantages**: the synced table serves low-latency reads. The write goes into a native Postgres table, sent back to the lakehouse through Lakebase's change data feed, or read from the lakehouse once the database is registered in Unity Catalog. One platform, one governance.
- **Drawbacks**: the application reads a stock that lags by the delay of the chosen mode, and freshness has a price. Lakebase's change data feed is still in Public Preview ([official documentation](https://docs.databricks.com/aws/en/oltp/projects/ltap-overview)).

## Points of attention

**"One copy" remains a promise.** The LTAP page announces "a single copy of data" and "one logical copy", while specifying that each engine keeps its physical format: Postgres pages for Lakebase, Parquet for analytical engines ([official documentation](https://docs.databricks.com/aws/en/oltp/projects/ltap-overview)). 
The synced tables page, for its part, speaks of a "managed copy" of Unity Catalog data in Lakebase ([official documentation](https://docs.databricks.com/aws/en/oltp/projects/sync-tables)). As of November 2026, what you handle is therefore a synchronization, with its latency, capped throughput and cost per mode.

**Managed Postgres is not your Postgres.** Lakebase accepts neither tablespaces, nor access to the Postgres logs, nor a superuser connection: the `databricks_superuser` role replaces it. Any function that requires the superuser or direct access to the local filesystem is refused. 

**Suspension erases the session.** Temporary tables, prepared statements, advisory locks, `LISTEN/NOTIFY`: all of them disappear when the compute suspends ([official documentation](https://docs.databricks.com/aws/en/oltp/projects/compatibility)). 
To keep them, suspension must be disabled, and the compute then stays active permanently ([official documentation](https://docs.databricks.com/aws/en/oltp/projects/manage-computes)).

**Synced tables have caps.** A source table feeds at most 20 synced tables. Beyond 1 TB, Databricks advises against refreshing tables. The primary key is fixed at creation. 


## Lab

### Creating a Lakebase project

**Approach**: the `psql` client is installed under WSL2. A disposable Lakebase project, `dbxlab-m02`, is then created at the smallest capacity and with the shortest suspension delay. 
It is deleted when the module is cleaned up. 
A first query reads the Postgres version.

Installing `psql`, then creating the Lakebase project:
```bash
# 1. Install the psql client
sudo zypper install -y postgresql17

# 2. Find the psql executable
find /usr/lib* -name psql -type f 2>/dev/null

# 3. Add the psql executable's directory to PATH
export PATH="/usr/lib/postgresql17/bin:$PATH"

# 4. Create the Lakebase project
# pg_version 17: within the 16 to 18 range required by LTAP Direct Writes
# 0.5 CU as minimum and maximum: the floor, without autoscaling
# suspend_timeout_duration 60s: the shortest suspension delay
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

Output of command #4:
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

Reading the Postgres version:
```bash
# 5. Read the project's Postgres version
databricks psql --project dbxlab-m02 -p dbxlab -- -c "SELECT version();"
```

Output of command #5:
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

Reading the result:
- The project is created with a default branch, `production`, and the requested settings: 0.5 CU as minimum and maximum, suspension after 60 seconds.
- `history_retention_duration` is `604800s`, that is 7 days: this is the default history window.
- The compute was already suspended when the connection was made: `databricks psql` wakes it up ("idle, waking up") before running the query.
- The project runs PostgreSQL 17.12, on an ARM architecture (`aarch64`).

### Waking up erases the session

**Approach**: a `psql` session is opened on the project. A temporary table and a prepared statement are created there, then the session stays idle for 120 seconds, more than the 60-second suspension delay. The table and the statement are then recalled.

The command to connect to the project:
```bash
# 6. Connect to the project
databricks psql --project dbxlab-m02 -p dbxlab
```

Output of command #6:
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

The queries to type into the `psql` session, up to reading the temporary table:
```sql
-- 7. Create a temporary table
CREATE TEMP TABLE t AS SELECT 1 AS x;

-- 8. Prepare a query
PREPARE q AS SELECT now();

-- 9. Wait 120 seconds, so that the compute suspends
\! sleep 120

-- 10. Read the temporary table (error expected: relation does not exist)
SELECT * FROM t;
```

Output of query #10:
```text
databricks_postgres=> ERROR:  relation "t" does not exist
```

Running the prepared statement, in the same `psql` session:
```sql
-- 11. Execute the prepared statement (error expected: prepared statement does not exist)
EXECUTE q;
```

Output of query #11:
```text
databricks_postgres=> ERROR:  prepared statement "q" does not exist
```

Reading the result:
- The temporary table `t` and the prepared statement `q` no longer exist: suspension reset the session context.
- Both queries nevertheless get a response from the server: the compute woke up, and only the session state disappeared.

### What managed Postgres refuses

**Approach**: in the same `psql` session, three common operations on a Postgres that one administers oneself are attempted: creating a tablespace, checking whether one is a superuser, then changing a server parameter with `ALTER SYSTEM`.

Creating a tablespace, to type into the `psql` session:
```sql
-- 12. Create a tablespace (refusal expected)
CREATE TABLESPACE ts LOCATION '/tmp';
```

Output of query #12:
```text
databricks_postgres=> ERROR:  CREATE TABLESPACE is not supported on Lakebase
```

Reading the current user's role:
```sql
-- 13. Read the current user's role (rolsuper expected to be false)
SELECT rolname, rolsuper FROM pg_roles WHERE rolname = current_user;
```

Output of query #13:
```text
databricks_postgres=> SELECT rolname, rolsuper FROM pg_roles WHERE rolname = current_user;
              rolname              | rolsuper
-----------------------------------+----------
 lab.admin@dbxlab.fr | f
(1 row)
```

Changing a server parameter:
```sql
-- 14. Change a server parameter (refusal expected)
ALTER SYSTEM SET work_mem = '64MB';
```

Output of query #14:
```text
databricks_postgres=> ERROR:  permission denied to set parameter "work_mem"
```

Reading the result:
- `CREATE TABLESPACE` is refused with a message specific to Lakebase ("not supported on Lakebase").
- The current user, although the owner of the project, is not a superuser: `rolsuper` is `f`.
- `ALTER SYSTEM` is refused for lack of privilege: a parameter cannot be set at the server level.

### The latency of a copy

**Approach**: a source table, `stock_app`, is created with a primary key and the change data feed required by the Triggered mode. A synced table is derived from it in the Lakebase project, in Triggered mode with LTAP Direct Writes. A value is then changed in the source, then read back in Postgres before and after a sync. Finally, the structure of the source changes: one column is added, another renamed.

The SQL queries, in the SQL editor:
```sql
-- 15. Create the stock_app table: primary key for the synced table, change data feed for the Triggered mode
CREATE TABLE dbxlab.m02.stock_app (
  produit_id INT NOT NULL,
  qte_dispo  INT,
  CONSTRAINT stock_app_pk PRIMARY KEY (produit_id))
TBLPROPERTIES ('delta.enableChangeDataFeed' = 'true');

-- 16. Populate the stock_app table from the produits table
INSERT INTO dbxlab.m02.stock_app
SELECT produit_id, CAST(pmod(xxhash64(produit_id, 'stock'), 100) AS INT) FROM dbxlab.m02.produits;
```

To create the synced table in Catalog Explorer:
1. Go to `Catalog > dbxlab > m02`.
2. Click the `stock_app` table.
3. Click the `Create` button.
4. Select the `Synced table` option.
5. Fill in the following information:
    1. `Destination > Name`: `dbxlab.m02.stock_app_synced`;
    2. `Destination > Database type`: `Autoscaling`;
    3. `Destination > Project / Branch / Postgres database`: `dbxlab-m02 / production / databricks_postgres`;
    4. `Synchronization settings`: the `LTAP Direct Writes` option enabled;
    5. `Synchronization settings > sync mode`: `On-demand`, then `Triggered` under `Advanced settings`;
    6. `Pipeline settings > pipeline`: `Create new`;
    7. `Schema > Primary key`: `produit_id`, with the `unique` option enabled.
6. Click the `Create` button.

To synchronize the data:
1. Go to `Catalog > dbxlab > m02 > stock_app_synced`.
2. Click the `sync now` button.

The first read of product 1, in the `psql` session:
```sql
-- 17. In psql: read product 1 from the synced table
SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
```

Output of query #17:
```text
databricks_postgres=> SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
 produit_id | qte_dispo
------------+-----------
          1 |         1
(1 row)
```

Changing the source in the SQL editor, then reading back in `psql`:
```sql
-- 18. In the SQL editor: change the stock of product 1 in the source table
UPDATE dbxlab.m02.stock_app SET qte_dispo = -1 WHERE produit_id = 1;

-- 19. In psql: read product 1 again (no sync run: old value expected)
SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
```

Output of query #19:
```text
databricks_postgres=> SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
 produit_id | qte_dispo
------------+-----------
          1 |         1
(1 row)
```

Synchronizing from Catalog Explorer, then reading back in `psql`:
```sql
-- 20. In Catalog Explorer: run a sync (sync now) and wait for the Completed status

-- 21. In psql: read product 1 again (new value expected)
SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
```

Output of query #21:
```text
databricks_postgres=> SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
 produit_id | qte_dispo
------------+-----------
          1 |        -1
(1 row)
```

Schema changes in the SQL editor, a sync, then reading back in `psql`:
```sql
-- 22. In the SQL editor: add a column to the source table (additive change)
ALTER TABLE dbxlab.m02.stock_app ADD COLUMN entrepot STRING;

-- 23. In the SQL editor: enable column mapping, required for renaming
ALTER TABLE dbxlab.m02.stock_app SET TBLPROPERTIES ('delta.columnMapping.mode' = 'name');

-- 24. In the SQL editor: rename the column qte_dispo to qte (non-additive change)
ALTER TABLE dbxlab.m02.stock_app RENAME COLUMN qte_dispo TO qte;

-- 25. In Catalog Explorer: run a sync (sync now) and wait for the Completed status

-- 26. In psql: read product 1 again (new structure expected)
SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
```

Output of query #26:
```text
databricks_postgres=> SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
 produit_id | qte | entrepot
------------+-----+----------
          1 |  -1 |
(1 row)
```

Reading the result:
- Before any change, product 1 has a stock of 1 in Postgres.
- After the `UPDATE` of the source, Postgres still returns 1: the synced table is a copy, which changes only at sync time.
- After the sync, Postgres returns -1. In Triggered mode, the copy's latency is that of the trigger: here, the click on `sync now`.
- After adding `entrepot` and renaming `qte_dispo`, the next sync shows both changes in Postgres. The documentation nevertheless accepts only additive schema changes in Triggered and Continuous modes, and asks for the synced table to be recreated for the others.

### A full-text search in the operational database

**Approach**: Lakebase Search is enabled on the project. A table of three passages is then indexed with the BM25 index of the `lakebase_text` extension. A search for the word "database" finally ranks the passages by relevance.

> [!Warning]
> Enabling Lakebase Search restarts all the project's computes and cuts active connections. It can no longer be disabled, and it requires Postgres 16 or later ([official documentation](https://docs.databricks.com/aws/en/oltp/projects/lakebase-search)). It has no consequence here, since the project is deleted when the module is cleaned up.

To enable Lakebase Search:
1. Go to `Compute > Lakebase`.
2. Click the `Go to Lakebase Postgres` button.
3. Click `dbxlab-m02`.
4. Click `Project > Settings`.
5. Click the `Lakebase Search > Enable Lakebase Search` button.

The SQL queries, to type into the `psql` session:
```sql
-- 27. Create the lakebase_text extension
CREATE EXTENSION IF NOT EXISTS lakebase_text;

-- 28. Create the documents table, with a search vector generated from the passage
CREATE TABLE documents (
  id SERIAL PRIMARY KEY,
  passage TEXT,
  vector TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', passage)) STORED
);

-- 29. Insert three passages
INSERT INTO documents (passage) VALUES
  ('PostgreSQL is a powerful open source database'),
  ('Lakebase runs managed Postgres on Databricks'),
  ('Delta tables live in the lakehouse');

-- 30. Create the BM25 index on the search vector
CREATE INDEX documents_passage_bm25 ON documents USING lakebase_bm25 (vector);

-- 31. Search for the word "database" (the lower the score, the more relevant the passage)
SELECT id, passage,
       vector <@> to_bm25query(to_tsvector('english', 'database'), 'documents_passage_bm25') AS score
FROM documents ORDER BY score;
```

Output of query #31:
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

Reading the result:
- Only the first passage contains "database": it gets the lowest score, about -0.95, and comes first.
- The other two passages do not contain the word: their score is zero (`-0`).
- The search runs in the operational database itself, on a native Postgres table, with no copy to an external search engine.

# Module cleanup

The cleanup removes what the module created: the Lakebase project, the synced table's pipeline, the `dbxlab.m02` schema and the local files. 
The metastore's `External data access` option is reset to its default value, `false`. 
The `dbxlab-wh` warehouse is only stopped, because it serves the whole series.

The commands:
```bash
# 1. Delete the synced table, then permanently delete the Lakebase project (without --purge, it would remain recoverable for 7 days)
databricks postgres delete-synced-table synced_tables/dbxlab.m02.stock_app_synced -p dbxlab
databricks postgres delete-project projects/dbxlab-m02 --purge -p dbxlab

# 2. Delete the module's pipelines (names containing dbxlab and m02)
databricks pipelines list-pipelines -o json -p dbxlab \
  | jq -r '.[] | select((.name // "") | (contains("dbxlab") and contains("m02"))) | .pipeline_id' \
  | while read -r id; do databricks pipelines delete "$id" -p dbxlab; done

# 3. Get the metastore identifier
MTS_ID=$(databricks metastores summary -p dbxlab -o json | jq -r '.metastore_id')

# 4. Disable external data access on the metastore
databricks metastores update "$MTS_ID" -p dbxlab --json '{"external_access_enabled": false}'
```

The SQL query, to run on the `dbxlab-wh` warehouse before stopping it:
```sql
-- 5. Drop the m02 schema with its tables, its grants and its EXTERNAL USE SCHEMA
DROP SCHEMA IF EXISTS dbxlab.m02 CASCADE;
```

The commands:
```bash
# 6. Get the SQL warehouse identifier
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 7. Stop the SQL warehouse (it is kept for the following modules)
databricks warehouses stop "$WH_ID" -p dbxlab

# 8. Delete the module's local directory
cd ..
rm -rf m02

# 9. Delete the module's environment variables
unset MTS_ID WH_ID PAYLOAD DBX_HOST DBX_TOKEN
```

# Summary

## What we did

In this module, we:
- created a Delta table with UniForm and followed its conversion to Iceberg, then saw a managed Iceberg table refuse a generated column and deletion vectors without row tracking
- read these two tables from the workstation with PyIceberg, through the Iceberg REST catalog, after opening external access on the metastore and granting `EXTERNAL USE SCHEMA`
- compared the protocol of three tables 
- converted a partitioned table to liquid clustering, and cut the bytes read by the same aggregation by about three times
- found that predictive optimization, inherited from the metastore, ran `ANALYZE` and `CLUSTERING` operations without any job being created, and that it chose no key for a small table with `CLUSTER BY AUTO`
- deleted 1% of the rows of a table without rewriting its file, thanks to a deletion vector, then purged those rows with `REORG TABLE … APPLY (PURGE)`
- saw `VARIANT` shredding enabled by default, a read about four times lighter than on a JSON string, and the refusal to group or cluster a `VARIANT` column
- ran a transfer between two tables in a transaction, saw the transaction fail without keeping anything, then saw a table without catalog commits, a DDL statement and time travel refused
- created a disposable Lakebase project, saw its suspension erase a temporary table and a prepared statement, then saw managed Postgres refuse a tablespace and `ALTER SYSTEM`, and found that the user is not a superuser there
- measured the latency of a synced table in Triggered mode, which changes only at sync time, and ran a BM25 full-text search in the operational database

## My point of view

This module shows that each storage feature has a price, and that this price is read in the protocol of the tables. 

Here is what I take away:
- **Default values write the protocol for us** 
    - A table created without any option already carries eight features, including deletion vectors and row tracking. 
    - Before opening a table to an external engine, read its `tableFeatures` list: the Delta or Runtime version number is not enough.
- **UniForm and managed Iceberg do not meet the same need** 
    - UniForm suits the case where Databricks remains the only writer and other engines read, at the cost of deletion vectors. 
    - Managed Iceberg suits the case where other engines write, at the cost of constraints and generated columns. 
    - The choice depends on who writes, table by table.
- **Autonomous maintenance must be monitored like an expense** 
    - Predictive optimization consumed DBUs on tables nobody asked it to optimize, and clustered nothing on the smallest one. 
    - Its operations must be tracked in `system.storage.predictive_optimization_operations_history`, just like a job.
- **A GDPR erasure happens in three steps** 
    - `DELETE` masks the rows, `REORG … APPLY (PURGE)` rewrites the file, and only `VACUUM` removes the old file from storage. 
    - An erasure procedure that stops at `DELETE` leaves the data readable on storage.
- **With `VARIANT`, the model still has to be defined** 
    - Shredding lightens reads without effort, but a `VARIANT` column cannot be grouped and cannot serve as a clustering key. 
    - Fields used to filter or group must be extracted and typed, in the pipeline or in a view.
- **A multi-table transaction does not spare you from handling conflicts** 
    - The conflict is discovered at commit, and it is up to the application to replay the transaction. The tables concerned must have catalog commits, which raises their protocol: external readers must be checked before enabling them.
- **Lakebase remains a copy and a managed Postgres** 
    - The synced table has the latency of its sync mode, and suspension erases the session state. 
    - An application that relies on temporary tables, prepared statements or second-level freshness must be designed accordingly. 
    - The operating procedures of a self-managed Postgres do not carry over.


# Glossary

- **Branch (Lakebase)**: An isolated copy of a Lakebase database, created from a parent branch, like a Git branch: its changes do not affect the parent.
- **Catalog commits**: A mode in which Unity Catalog coordinates the commits (write validations) of a table.
- **Change data feed**: A feature that tracks changes, row by row, between the versions of a table.
- **DBU (Databricks Unit)**: A normalized unit of compute power, used as the basis for Databricks billing.
- **Deletion vectors**: Markers, in a table's metadata, on the deleted or modified rows. They avoid rewriting the Parquet file right away.
- **LTAP (Lake Transactional/Analytical Processing)**: An architecture that serves transactional and analytical workloads from the same storage layer, under the same governance.
- **Scale-to-zero**: Reduction of an idle service's capacity to zero.
- **Shredding**: Storage of the most frequent fields of a `VARIANT` column in separate columns of the Parquet file.
- **SKU**: A billing reference for a product, to which a price corresponds.
- **Synced table**: A managed copy, in Lakebase, of a Unity Catalog table, which applications read in Postgres.
- **Time travel**: Querying an earlier version of a table, designated by a version number or a date.

# Appendix: commands by section

Each block repeats the commands, queries or code of a Lab, without their results, in the order they appear in the article. Read the section before running it, and proceed step by step to compare your results with those of the article. If a command waits for input, the lines pasted after it may not run as expected.

> [!Note]
> The commands of the [Module cleanup](#module-cleanup) section are deliberately absent from this appendix, because they delete objects.

## Module initialization

Back to the section: [Lab: module initialization](#lab-module-initialization).

- Rights required to modify the warehouse's tags: a user authorized to modify them.

The commands:
```bash
# 1. Define the tag to set
TAG_KEY="module"
TAG_VALUE="m02"

# 2. Get the warehouse identifier
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 3. Build the tag list: the existing tags, without the old value of the key, then the new value
PAYLOAD=$(databricks warehouses get "$WH_ID" -o json -p dbxlab \
  | jq -c --arg k "$TAG_KEY" --arg v "$TAG_VALUE" '{
      tags: {
        custom_tags: (
          ((.tags.custom_tags // []) | map(select(.key != $k)))
          + [{key: $k, value: $v}]
        )
      }
    }')

# 4. Start the warehouse (it must be running for the tag update to work)
databricks warehouses start "$WH_ID" -p dbxlab

# 5. Update the warehouse tags
databricks warehouses edit "$WH_ID" -p dbxlab --json "$PAYLOAD"

# 6. Stop the warehouse
databricks warehouses stop "$WH_ID" -p dbxlab
```

The SQL query:
```sql
-- 7. Create the module schema
CREATE SCHEMA IF NOT EXISTS dbxlab.m02
  COMMENT 'dbxlab - module m02';
```

The SQL queries:
```sql
-- 8. Create the dataset
-- Table magasins
CREATE OR REPLACE TABLE dbxlab.m02.magasins AS
SELECT CAST(id AS INT) AS magasin_id,
       concat('Ville-', lpad(CAST(id AS STRING), 2, '0')) AS ville,
       element_at(array('IDF', 'Nord', 'Est', 'Ouest', 'Sud'),
                  -- deterministic draw of the region
                  CAST(pmod(xxhash64(id, 'region'), 5) AS INT) + 1) AS region
FROM range(1, 41);

-- Table produits
CREATE OR REPLACE TABLE dbxlab.m02.produits AS
SELECT CAST(id AS INT) AS produit_id,
       concat('Produit-', lpad(CAST(id AS STRING), 3, '0')) AS libelle,
       element_at(array('Alimentaire', 'Boissons', 'Hygiène', 'Maison',
                        'Jardin', 'Textile', 'Jouets', 'High-tech'),
                  CAST(pmod(xxhash64(id, 'categorie'), 8) AS INT) + 1) AS categorie,
       -- price from 5.00 to 199.99
       CAST(5 + pmod(xxhash64(id, 'prix'), 19500) / 100 AS DECIMAL(7,2)) AS prix_catalogue
FROM range(1, 501);

-- Table clients
CREATE OR REPLACE TABLE dbxlab.m02.clients AS
SELECT id AS client_id,
       -- 20% of PRO customers
       IF(pmod(xxhash64(id, 'segment'), 10) < 2, 'PRO', 'PART') AS segment,
       date_add(DATE'2023-01-01', CAST(pmod(xxhash64(id, 'inscription'), 1400) AS INT)) AS date_inscription
FROM range(1, 200001);

-- Table ventes
CREATE OR REPLACE TABLE dbxlab.m02.ventes AS
SELECT v.id, v.date_vente, v.client_id, v.produit_id, v.magasin_id, v.qte,
       p.prix_catalogue AS prix_unit, v.taux_remise, v.statut
FROM (
  SELECT id,
         -- dates from 2025-01-01 to 2026-10-31
         date_add(DATE'2025-01-01', CAST(pmod(xxhash64(id, 'date'), 669) AS INT)) AS date_vente,
         pmod(xxhash64(id, 'client'), 200000) + 1 AS client_id,
         CAST(pmod(xxhash64(id, 'produit'), 500) AS INT) + 1 AS produit_id,
         CAST(pmod(xxhash64(id, 'magasin'), 40) AS INT) + 1 AS magasin_id,
         -- quantity from 1 to 5
         CAST(pmod(xxhash64(id, 'qte'), 5) AS INT) + 1 AS qte,
         -- 70% of sales without discount
         CAST(CASE WHEN pmod(xxhash64(id, 'remise'), 10) < 7 THEN 0
                   ELSE 0.05 * (pmod(xxhash64(id, 'taux'), 4) + 1) END AS DECIMAL(3,2)) AS taux_remise,
         CASE WHEN pmod(xxhash64(id, 'statut'), 100) < 92 THEN 'VALIDEE'
              WHEN pmod(xxhash64(id, 'statut'), 100) < 97 THEN 'RETOURNEE'
              ELSE 'ANNULEE' END AS statut
  -- 10 million rows
  FROM range(10000000)
) v
JOIN dbxlab.m02.produits p ON v.produit_id = p.produit_id;

-- 9. Check the content of the ventes table
SELECT COUNT(*) AS n, SUM(qte) AS qte, SUM(qte * prix_unit) AS brut,
       COUNT_IF(statut = 'VALIDEE') AS validees
FROM dbxlab.m02.ventes;
```

The commands:
```bash
# 10. Create the module directory and move into it
mkdir -p m02 && cd m02

# 11. Initialize a minimal uv project with Python 3.12
uv init --bare --name dbxlab-m02 --python 3.12

# 12. Add PyIceberg 0.10.0 with PyArrow, then pandas 3.1.1
uv add "pyiceberg[pyarrow]==0.10.0"
uv add "pandas==3.1.1"

# 13. Display the installed PyIceberg version
uv run python -c "import pyiceberg; print(pyiceberg.__version__)"
```

## Formats: UniForm

Back to the section: [UniForm: the Iceberg version follows the Delta version](#uniform-the-iceberg-version-follows-the-delta-version).

The SQL queries:
```sql
-- 1. Create the ventes_uniform table with UniForm
-- - columnMapping.mode id: recommended for compatibility
-- - enableIcebergCompatV2: Iceberg v2 compatibility
-- - universalFormat.enabledFormats: generates the Iceberg metadata
-- - enableDeletionVectors false: incompatible with Iceberg reads
CREATE TABLE dbxlab.m02.ventes_uniform
TBLPROPERTIES (
  'delta.columnMapping.mode' = 'id',
  'delta.enableIcebergCompatV2' = 'true',
  'delta.universalFormat.enabledFormats' = 'iceberg',
  'delta.enableDeletionVectors' = 'false'
) AS SELECT * FROM dbxlab.m02.ventes WHERE id < 1000000;

-- 2. Describe the table (Delta Uniform Iceberg section: Converted delta version)
DESCRIBE EXTENDED dbxlab.m02.ventes_uniform;

-- 3. Insert 1,000 sales
INSERT INTO dbxlab.m02.ventes_uniform SELECT * FROM dbxlab.m02.ventes WHERE id BETWEEN 1000000 AND 1000999;

-- 4. Read the history: Delta version after the insertion
DESCRIBE HISTORY dbxlab.m02.ventes_uniform;

-- 5. Describe the table again
DESCRIBE EXTENDED dbxlab.m02.ventes_uniform;
```

## Formats: the refusals

Back to the section: [What each format refuses](#what-each-format-refuses).

- Several queries are refused on purpose: run them one by one, because a grouped run may stop at the first error.

The SQL queries:
```sql
-- 6. Create the managed Iceberg table ventes_ice, clustered by date_vente
CREATE TABLE dbxlab.m02.ventes_ice USING ICEBERG CLUSTER BY (date_vente)
TBLPROPERTIES (
  'delta.enableDeletionVectors' = 'false',
  'delta.enableRowTracking' = 'false'
)
AS SELECT * FROM dbxlab.m02.ventes WHERE id < 1000000;

-- 7. Describe the ventes_ice table (Provider: iceberg expected)
DESCRIBE EXTENDED dbxlab.m02.ventes_ice;

-- 8. Create an Iceberg table with a generated column (refusal expected)
CREATE TABLE dbxlab.m02.ice_genere (a INT, b INT GENERATED ALWAYS AS (a * 2)) USING ICEBERG;

-- 9. Add a CHECK constraint (refusal expected)
ALTER TABLE dbxlab.m02.ventes_ice ADD CONSTRAINT qte_positive CHECK (qte > 0);

-- 10. Enable deletion vectors (refusal expected)
ALTER TABLE dbxlab.m02.ventes_ice SET TBLPROPERTIES ('delta.enableDeletionVectors' = 'true');
```

## Formats: reading from the workstation

Back to the section: [Reading from the workstation, as an external engine](#reading-from-the-workstation-like-an-external-engine).

- Note the initial value of `external_access_enabled` before changing it: the cleanup sets it to `false`. If it was `true`, restore it by hand.
- Command #15 starts from the parent directory of `m02`.
- The script is run a first time without the `EXTERNAL USE SCHEMA` privilege, then run again after query #19.
- Adapt the e-mail address in query #19.
- The token expires after one hour: run command #16 again after that.

The commands:
```bash
# 11. Read the state of external access on the metastore
databricks metastores summary -p dbxlab -o json | jq '{metastore_id, region, external_access_enabled}'

# 12. Get the metastore identifier
MTS_ID=$(databricks metastores summary -p dbxlab -o json | jq -r '.metastore_id')

# 13. Check the variable
echo $MTS_ID

# 14. Enable external access on the metastore
databricks metastores update $MTS_ID -p dbxlab --json '{"external_access_enabled": true}'
```

The commands:
```bash
# 15. Change into the m02 directory (from the parent directory)
cd m02

# 16. Get the workspace host and an OAuth token (DBX_* variables)
export DBX_HOST=$(databricks auth env --profile dbxlab | jq -r .env.DATABRICKS_HOST)
export DBX_TOKEN=$(databricks auth token -p dbxlab | jq -r .access_token)

# 17. Create the Python script read_iceberg.py
cat > read_iceberg.py <<'EOF'
import os
from pyiceberg.catalog.rest import RestCatalog

catalog = RestCatalog(
    "dbxlab",
    # Unity Catalog's Iceberg REST endpoint
    uri=f"{os.environ['DBX_HOST']}/api/2.1/unity-catalog/iceberg-rest",
    # Unity Catalog catalog name
    warehouse="dbxlab",
    # OAuth token from the CLI profile
    token=os.environ["DBX_TOKEN"],
)
print(catalog.list_tables("m02"))
for name in ("m02.ventes_uniform", "m02.ventes_ice"):
    t = catalog.load_table(name)
    print(name, "format-version", t.metadata.format_version, "snapshot", t.current_snapshot().snapshot_id)
    try:
        # S3 read with the temporary credentials provided by the catalog
        print(t.scan(limit=5).to_arrow().to_pandas())
    except Exception as e:
        # an access refusal on the storage is also a result
        print("read refused:", type(e).__name__, str(e)[:200])
EOF

# 18. Run the script
uv run python read_iceberg.py
```

The SQL query:
```sql
-- 19. Grant the EXTERNAL USE SCHEMA privilege on the module schema to the user
GRANT EXTERNAL USE SCHEMA ON SCHEMA dbxlab.m02 TO `lab.admin@dbxlab.fr`;
```

The command:
```bash
# 20. Run the script again
uv run python read_iceberg.py
```

## Formats: table protocol

Back to the section: [The protocol of each table](#the-protocol-of-each-table).

The SQL queries:
```sql
-- 21. Read the version of the engine that responds (Runtime or DBSQL)
SELECT current_version() AS v;

-- 22. Read the protocol of the ventes table (minReaderVersion, minWriterVersion, tableFeatures)
DESCRIBE DETAIL dbxlab.m02.ventes;

-- 23. Read the protocol of the ventes_uniform table (columnMapping and icebergCompatV2 expected)
DESCRIBE DETAIL dbxlab.m02.ventes_uniform;

-- 24. Read the protocol of the ventes_ice table
DESCRIBE DETAIL dbxlab.m02.ventes_ice;
```

## Physical layout: liquid clustering

Back to the section: [From partitioning to clustering](#from-partitioning-to-clustering).

- Note the execution profile of queries #2 and #7 to compare the bytes read.

The SQL queries:
```sql
-- 1. Create the ventes_part table, partitioned by day (669 days, so 669 partitions)
CREATE TABLE dbxlab.m02.ventes_part PARTITIONED BY (date_vente)
AS SELECT * FROM dbxlab.m02.ventes;

-- 2. Run a filtered aggregation on a customer
SELECT SUM(qte) FROM dbxlab.m02.ventes_part WHERE client_id = 4242;

-- 3. Replace the partitioning with liquid clustering (Runtime 18.1 or later)
ALTER TABLE dbxlab.m02.ventes_part
  REPLACE PARTITIONED BY WITH CLUSTER BY (client_id, date_vente);

-- 4. Recluster the existing data
OPTIMIZE dbxlab.m02.ventes_part FULL;

-- 5. Describe the table (partitionColumns empty, clusteringColumns filled expected)
DESCRIBE DETAIL dbxlab.m02.ventes_part;

-- 6. Read the history (conversion operations expected)
DESCRIBE HISTORY dbxlab.m02.ventes_part;

-- 7. Run the same aggregation again
SELECT SUM(qte) FROM dbxlab.m02.ventes_part WHERE client_id = 4242;
```

## Physical layout: maintenance

Back to the section: [The maintenance you do not trigger](#the-maintenance-you-do-not-trigger).

- Query #10 runs about 25 hours after #9.
- The records of the system table read by query #11 generally arrive within 12 hours.

The SQL queries:
```sql
-- 8. Read the state of predictive optimization on the m02 schema (enabled, inherited or not)
DESCRIBE SCHEMA EXTENDED dbxlab.m02;

-- 9. Create the ventes_auto table, with automatic choice of clustering keys
CREATE TABLE dbxlab.m02.ventes_auto CLUSTER BY AUTO
AS SELECT * FROM dbxlab.m02.ventes WHERE id < 2000000;

-- 10. Describe the ventes_auto table, about 25 hours after its creation (clusterByAuto and chosen keys)
DESCRIBE TABLE EXTENDED dbxlab.m02.ventes_auto;
```

The SQL query:
```sql
-- 11. Read the last five predictive optimization operations on the m02 schema (last three days)
SELECT *
FROM system.storage.predictive_optimization_operations_history
WHERE catalog_name = 'dbxlab'
  AND schema_name = 'm02'
  AND start_time >= current_timestamp() - INTERVAL 3 DAYS
ORDER BY start_time DESC
LIMIT 5;
```

## Physical layout: deletion vectors

Back to the section: [Deleting without rewriting](#deleting-without-rewriting).

The SQL queries:
```sql
-- 12. Create the ventes_dv table, with deletion vectors enabled on this table only
CREATE TABLE dbxlab.m02.ventes_dv
TBLPROPERTIES ('delta.enableDeletionVectors' = 'true')
AS SELECT * FROM dbxlab.m02.ventes WHERE id < 2000000;

-- 13. Describe the table before deletion (numFiles, sizeInBytes)
DESCRIBE DETAIL dbxlab.m02.ventes_dv;

-- 14. Delete 1% of the rows
DELETE FROM dbxlab.m02.ventes_dv WHERE pmod(id, 100) = 0;

-- 15. Describe the table after deletion (files unchanged if deletion vectors were written)
DESCRIBE DETAIL dbxlab.m02.ventes_dv;

-- 16. Read the history (operationMetrics of the DELETE)
DESCRIBE HISTORY dbxlab.m02.ventes_dv;

-- 17. Physically apply the deletion (files rewritten)
REORG TABLE dbxlab.m02.ventes_dv APPLY (PURGE);

-- 18. Describe the table after the rewrite
DESCRIBE DETAIL dbxlab.m02.ventes_dv;
```

## Physical layout: compatibility

Back to the section: [The price of compatibility](#the-price-of-compatibility).

The SQL queries:
```sql
-- 19. Create the proto table, without deletion vectors
CREATE TABLE dbxlab.m02.proto (id INT, montant INT)
TBLPROPERTIES ('delta.enableDeletionVectors' = 'false');

-- 20. Describe the table (starting protocol)
DESCRIBE DETAIL dbxlab.m02.proto;

-- 21. Enable deletion vectors
ALTER TABLE dbxlab.m02.proto SET TBLPROPERTIES ('delta.enableDeletionVectors' = 'true');

-- 22. Describe the table (deletionVectors expected in tableFeatures)
DESCRIBE DETAIL dbxlab.m02.proto;

-- 23. Enable type widening
ALTER TABLE dbxlab.m02.proto SET TBLPROPERTIES ('delta.enableTypeWidening' = 'true');

-- 24. Insert two rows
INSERT INTO dbxlab.m02.proto VALUES (1, 10), (2, 20);

-- 25. Widen the montant column from INT to BIGINT (no file rewrite)
ALTER TABLE dbxlab.m02.proto ALTER COLUMN montant TYPE BIGINT;

-- 26. Describe the table (typeWidening expected in tableFeatures)
DESCRIBE DETAIL dbxlab.m02.proto;

-- 27. Read the history (no write metric expected for the widening)
DESCRIBE HISTORY dbxlab.m02.proto;
```

## VARIANT: shredding

Back to the section: [The shredding you do not see](#shredding-you-do-not-see).

- Note the execution profile of queries #5 and #6 to compare the bytes read.

The SQL queries:
```sql
-- 1. Create the evenements table, with a VARIANT column
CREATE TABLE dbxlab.m02.evenements (id BIGINT, raw VARIANT);

-- 2. Insert 2 million events (options field present in 10% of cases)
INSERT INTO dbxlab.m02.evenements
SELECT id, parse_json(to_json(named_struct(
  'caisse', named_struct('id', pmod(xxhash64(id, 'caisse'), 300), 'version', '4.2'),
  'montant', qte * prix_unit,
  'options', IF(pmod(id, 10) = 0, named_struct('fidelite', true), NULL))))
FROM dbxlab.m02.ventes WHERE id < 2000000;

-- 3. Read the table properties (shredding enabled by default?)
SHOW TBLPROPERTIES dbxlab.m02.evenements;

-- 4. Create the twin table evenements_str, with the same events as a JSON string
CREATE TABLE dbxlab.m02.evenements_str AS SELECT id, to_json(raw) AS raw FROM dbxlab.m02.evenements;

-- 5. Sum the montant field in the VARIANT table (bytes read: see the profile)
SELECT SUM(raw:montant::DOUBLE) FROM dbxlab.m02.evenements;

-- 6. Sum the montant field in the JSON-string table (bytes read: see the profile)
SELECT SUM(get_json_object(raw, '$.montant')::DOUBLE) FROM dbxlab.m02.evenements_str;
```

## VARIANT: the refusals

Back to the section: [What VARIANT refuses](#what-variant-refuses).

- Several queries are refused on purpose: run them one by one, because a grouped run may stop at the first error.

The SQL queries:
```sql
-- 7. Group by the VARIANT column (refusal expected)
SELECT raw, COUNT(*) FROM dbxlab.m02.evenements GROUP BY raw;

-- 8. Cluster by the VARIANT column (refusal expected)
ALTER TABLE dbxlab.m02.evenements CLUSTER BY (raw);

-- 9. Group by an extracted, typed field: the three most active tills
SELECT raw:caisse.id::INT AS caisse, COUNT(*) FROM dbxlab.m02.evenements
GROUP BY ALL ORDER BY 2 DESC LIMIT 3;
```

## Transactions: the tables

Back to the section: [Creating the tables](#creating-the-tables).

The SQL queries:
```sql
-- 1. Create the comptes table, with catalog commits (required for a transaction)
CREATE TABLE dbxlab.m02.comptes (id INT, solde DECIMAL(10,2))
TBLPROPERTIES ('delta.feature.catalogManaged' = 'supported');

-- 2. Create the journal table, with catalog commits
CREATE TABLE dbxlab.m02.journal (ts TIMESTAMP, de INT, vers INT, montant DECIMAL(10,2))
TBLPROPERTIES ('delta.feature.catalogManaged' = 'supported');

-- 3. Create the journal_sans_cc table, without catalog commits
CREATE TABLE dbxlab.m02.journal_sans_cc (ts TIMESTAMP, de INT, vers INT, montant DECIMAL(10,2));

-- 4. Insert two accounts
INSERT INTO dbxlab.m02.comptes VALUES (1, 100.00), (2, 50.00);

-- 5. Describe the comptes table (catalogManaged expected in tableFeatures)
DESCRIBE DETAIL dbxlab.m02.comptes;
```

## Transactions: the transfers

Back to the section: [The transfer that succeeds, then the one that fails](#the-transfer-that-succeeds-then-the-one-that-fails).

- Several queries are refused on purpose: run them one by one, because a grouped run may stop at the first error.

The SQL queries:
```sql
-- 6. Transfer 30 from account 1 to account 2, in a transaction
BEGIN ATOMIC
  UPDATE dbxlab.m02.comptes SET solde = solde - 30 WHERE id = 1;
  UPDATE dbxlab.m02.comptes SET solde = solde + 30 WHERE id = 2;
  INSERT INTO dbxlab.m02.journal VALUES (current_timestamp(), 1, 2, 30);
END;

-- 7. Read the balances
SELECT * FROM dbxlab.m02.comptes ORDER BY id;

-- 8. Replay the transfer, with a division by zero in the INSERT (automatic rollback expected)
BEGIN ATOMIC
  UPDATE dbxlab.m02.comptes SET solde = solde - 30 WHERE id = 1;
  UPDATE dbxlab.m02.comptes SET solde = solde + 30 WHERE id = 2;
  INSERT INTO dbxlab.m02.journal VALUES (current_timestamp(), 1, 2, 30 / 0);
END;

-- 9. Read the balances again
SELECT * FROM dbxlab.m02.comptes ORDER BY id;

-- 10. Write to the table without catalog commits, in a transaction (refusal expected)
BEGIN ATOMIC
  INSERT INTO dbxlab.m02.journal_sans_cc VALUES (current_timestamp(), 1, 2, 1);
END;
```

## Transactions: the refusals

Back to the section: [What the transaction refuses](#what-the-transaction-refuses).

- Run the statements one by one on a SQL warehouse.
- After the `CREATE TABLE` is refused, the transaction is aborted: only a `ROLLBACK` allows it to continue.

The SQL queries, to run one by one on a SQL warehouse:
```sql
-- 11. Read the journal table
SELECT * FROM dbxlab.m02.journal;

-- 12. Open an interactive transaction, write, then attempt a DDL (refusal expected)
BEGIN TRANSACTION;
INSERT INTO dbxlab.m02.journal VALUES (current_timestamp(), 2, 1, 5);
SELECT * FROM dbxlab.m02.journal;
CREATE TABLE dbxlab.m02.interdit (a INT);
SELECT * FROM dbxlab.m02.journal;
ROLLBACK;
-- Read the journal again after the rollback
SELECT * FROM dbxlab.m02.journal;

-- 13. Open an interactive transaction, then attempt time travel (refusal expected)
BEGIN TRANSACTION;
SELECT * FROM dbxlab.m02.comptes VERSION AS OF 1;
ROLLBACK;
```

## Lakebase: the project

Back to the section: [Creating a Lakebase project](#creating-a-lakebase-project).

- Command #1 uses `sudo` and may ask for a password: run it alone.

The commands:
```bash
# 1. Install the psql client
sudo zypper install -y postgresql17

# 2. Find the psql executable
find /usr/lib* -name psql -type f 2>/dev/null

# 3. Add the psql executable's directory to PATH
export PATH="/usr/lib/postgresql17/bin:$PATH"

# 4. Create the Lakebase project
# pg_version 17: within the 16 to 18 range required by LTAP Direct Writes
# 0.5 CU as minimum and maximum: the floor, without autoscaling
# suspend_timeout_duration 60s: the shortest suspension delay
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

# 5. Read the project's Postgres version
databricks psql --project dbxlab-m02 -p dbxlab -- -c "SELECT version();"
```

## Lakebase: waking up and the session

Back to the section: [The waking up erases the session](#waking-up-erases-the-session).

- Enter the queries in the `psql` session opened by command #6.
- Wait 120 seconds before query #10, so that the compute suspends.

The command to connect to the project:
```bash
# 6. Connect to the project
databricks psql --project dbxlab-m02 -p dbxlab
```

The SQL queries, to type into the `psql` session:
```sql
-- 7. Create a temporary table
CREATE TEMP TABLE t AS SELECT 1 AS x;

-- 8. Prepare a query
PREPARE q AS SELECT now();

-- 9. Wait 120 seconds, so that the compute suspends
\! sleep 120

-- 10. Read the temporary table (error expected: relation does not exist)
SELECT * FROM t;

-- 11. Execute the prepared statement (error expected: prepared statement does not exist)
EXECUTE q;
```

## Lakebase: the refusals

Back to the section: [What managed Postgres refuses](#what-managed-postgres-refuses).

- The three queries are typed into the `psql` session; the first and the last are refused on purpose.

The SQL queries, to type into the `psql` session:
```sql
-- 12. Create a tablespace (refusal expected)
CREATE TABLESPACE ts LOCATION '/tmp';

-- 13. Read the current user's role (rolsuper expected to be false)
SELECT rolname, rolsuper FROM pg_roles WHERE rolname = current_user;

-- 14. Change a server parameter (refusal expected)
ALTER SYSTEM SET work_mem = '64MB';
```

## Lakebase: synced table

Back to the section: [The latency of a copy](#the-latency-of-a-copy).

- Between the two blocks, create the synced table in Catalog Explorer, then synchronize it, as the Lab describes.
- Do not paste the second block all at once: it alternates between the `psql` session, the SQL editor and Catalog Explorer.

The SQL queries, in the SQL editor:
```sql
-- 15. Create the stock_app table: primary key for the synced table, change data feed for the Triggered mode
CREATE TABLE dbxlab.m02.stock_app (
  produit_id INT NOT NULL,
  qte_dispo  INT,
  CONSTRAINT stock_app_pk PRIMARY KEY (produit_id))
TBLPROPERTIES ('delta.enableChangeDataFeed' = 'true');

-- 16. Populate the stock_app table from the produits table
INSERT INTO dbxlab.m02.stock_app
SELECT produit_id, CAST(pmod(xxhash64(produit_id, 'stock'), 100) AS INT) FROM dbxlab.m02.produits;
```

The SQL queries, split between the `psql` session and the SQL editor:
```sql
-- 17. In psql: read product 1 from the synced table
SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;

-- 18. In the SQL editor: change the stock of product 1 in the source table
UPDATE dbxlab.m02.stock_app SET qte_dispo = -1 WHERE produit_id = 1;

-- 19. In psql: read product 1 again (no sync run: old value expected)
SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;

-- 20. In Catalog Explorer: run a sync (sync now) and wait for the Completed status

-- 21. In psql: read product 1 again (new value expected)
SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;

-- 22. In the SQL editor: add a column to the source table (additive change)
ALTER TABLE dbxlab.m02.stock_app ADD COLUMN entrepot STRING;

-- 23. In the SQL editor: enable column mapping, required for renaming
ALTER TABLE dbxlab.m02.stock_app SET TBLPROPERTIES ('delta.columnMapping.mode' = 'name');

-- 24. In the SQL editor: rename the column qte_dispo to qte (non-additive change)
ALTER TABLE dbxlab.m02.stock_app RENAME COLUMN qte_dispo TO qte;

-- 25. In Catalog Explorer: run a sync (sync now) and wait for the Completed status

-- 26. In psql: read product 1 again (new structure expected)
SELECT * FROM m02.stock_app_synced WHERE produit_id = 1;
```

## Lakebase: full-text search

Back to the section: [A full-text search in the operational database](#a-full-text-search-in-the-operational-database).

- First enable Lakebase Search in the interface. Enabling it restarts all the project's computes, cuts active connections, and can no longer be disabled.

The SQL queries, to type into the `psql` session:
```sql
-- 27. Create the lakebase_text extension
CREATE EXTENSION IF NOT EXISTS lakebase_text;

-- 28. Create the documents table, with a search vector generated from the passage
CREATE TABLE documents (
  id SERIAL PRIMARY KEY,
  passage TEXT,
  vector TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', passage)) STORED
);

-- 29. Insert three passages
INSERT INTO documents (passage) VALUES
  ('PostgreSQL is a powerful open source database'),
  ('Lakebase runs managed Postgres on Databricks'),
  ('Delta tables live in the lakehouse');

-- 30. Create the BM25 index on the search vector
CREATE INDEX documents_passage_bm25 ON documents USING lakebase_bm25 (vector);

-- 31. Search for the word "database" (the lower the score, the more relevant the passage)
SELECT id, passage,
       vector <@> to_bm25query(to_tsvector('english', 'database'), 'documents_passage_bm25') AS score
FROM documents ORDER BY score;
```
