---
Categories : ["Databricks"]
Tags : ["Databricks"]
series : ["Databricks 2026"]
series_order : 2
title : "Databricks 2026 : The essentials - Module 01 - The foundation"
date : 2027-01-03
draft : false
toc: true
---

This article takes stock of the changes to the foundation of the [Databricks](https://www.databricks.com/) platform at the end of 2026: where compute runs, what serverless changes by default, what the Enterprise tier unlocks, and what each run actually cost.

<!--more-->
This module n°01 relies on a Premium workspace on AWS and offers Labs you can reproduce on your own.

_Note n°1: These articles do not aim to be exhaustive; they focus on what I find most interesting._
_Note n°2: The information reflects the state of the Databricks platform at the end of November 2026._


# Introduction

Databricks compute comes in two forms, which do not run in the same place and do not follow the same rules:
- **serverless** runs at Databricks and starts immediately
- **classic compute** runs in your cloud account, and you size it

Since 2025, several default behaviors have shifted toward serverless, without any action on your part.

The module follows this plan:
- [**Compute topology**](#compute-topology-and-models): where each workload runs, and what serverless removes
- [**Networking and encryption**](#networking-and-encryption-what-the-enterprise-tier-and-aws-access-unlock): what the Enterprise tier and access to the AWS account unlock, and what our Lab can only read
- [**Engines**](#engines-and-runtime-environments): Runtime, Photon, Spark Connect, and the default values that changed
- [**FinOps**](#cost-observability-finops): the system tables that show what the rest cost

At the end of the article, an [appendix](#appendix-commands-by-section) groups the commands, queries and code of the Labs so you can copy them more easily.

The essentials of the module (status at the end of November 2026, examples run in November 2026):
- The platform has three planes: the control plane, the serverless compute plane at Databricks, and the classic compute plane in your VPC. A new notebook attaches to serverless by default, and a job created in the UI selects serverless by default.
- Serverless removes levers: no RDD API, only six Spark properties allowed, and ANSI mode enabled by default. Code that worked on a classic cluster can therefore fail after migrating to serverless.
- Photon is enabled by default, including on classic compute. It does not support UDFs: as soon as a UDF appears, the operation falls back to the Spark engine, without any message.
- Spark Connect defers analysis: a missing column only raises an error at the time of the action, and a temporary view is re-read by its name.
- Network policies, Private Link and customer-managed keys require the Enterprise tier. On a Premium workspace without access to the AWS account, you can read what exists, but not configure it.
- Native FinOps relies on four system tables: `system.billing.usage` and `system.billing.list_prices` for amounts, `system.query.history` for queries and `system.access.audit` for actions. Billing data usually arrives within 12 hours, query history within 1 hour, and amounts are expressed at list price.

# Lab: module initialization

## The series SQL warehouse

_Required permissions: workspace admin, or a user allowed to create clusters without restriction._

The warehouse is serverless, size 2X-Small, and stops after 5 minutes of inactivity. 
Module 00's usage policy does not cover SQL warehouses, so tags are set on the resource itself. 
The `dbxlab-wh` warehouse serves until the end of the series.

The command to create the warehouse:
```bash
# 1. Create the warehouse
# - cluster_size 2X-Small: the smallest size; min/max 1: no horizontal scaling
# - auto_stop_mins 5: stops after 5 minutes of inactivity
# - enable_serverless_compute + PRO: serverless warehouse
# - tags: the usage policy does not cover SQL warehouses, so tags are set on the resource
databricks warehouses create -p dbxlab --json '{
  "name": "dbxlab-wh",
  "cluster_size": "2X-Small",
  "min_num_clusters": 1,
  "max_num_clusters": 1,
  "auto_stop_mins": 5,
  "enable_serverless_compute": true,
  "warehouse_type": "PRO",
  "tags": {"custom_tags": [
    {"key": "project", "value": "dbxlab"},
    {"key": "module",  "value": "m01"}
  ]}
}'
```

Output of command #1:
```console
$ databricks warehouses create -p dbxlab --json '{
>   "name": "dbxlab-wh",
>   "cluster_size": "2X-Small",
>   "min_num_clusters": 1,
>   "max_num_clusters": 1,
>   "auto_stop_mins": 5,
>   "enable_serverless_compute": true,
>   "warehouse_type": "PRO",
>   "tags": {"custom_tags": [
>     {"key": "project", "value": "dbxlab"},
>     {"key": "module",  "value": "m01"}
>   ]}
> }'
{
  "auto_stop_mins": 5,
  "cluster_size": "2X-Small",
  "creator_name": "lab.admin@dbxlab.fr",
  "enable_photon": true,
  "enable_serverless_compute": true,
  …
  "id": "a72d89bf1d8475d0",
  …
  "name": "dbxlab-wh",
  …
  "state": "RUNNING",
  "tags": {
    "custom_tags": [
      {
        "key": "project",
        "value": "dbxlab"
      },
      {
        "key": "module",
        "value": "m01"
      }
    ]
  },
  "warehouse_type": "PRO"
}
```

The command that displays the warehouse ID, name and state:
```bash
# 2. Show the warehouse ID, name and state (the ID is used for module cleanup)
databricks warehouses list -p dbxlab -o json | jq '.[] | select(.name == "dbxlab-wh") | {id, name, state}'
```

Output of command #2:
```console
$ databricks warehouses list -p dbxlab -o json | jq '.[] | select(.name == "dbxlab-wh") | {id, name, state}'
{
  "id": "a72d89bf1d8475d0",
  "name": "dbxlab-wh",
  "state": "STOPPED"
}
```

The warehouse starts on creation (`RUNNING`), then stops after 5 minutes without a query (`STOPPED`). 
Photon is enabled there (`enable_photon: true`) without having been requested.

## Creating the module schema

The SQL query:
```sql
-- 3. Create the module schema
CREATE SCHEMA IF NOT EXISTS dbxlab.m01
  COMMENT 'dbxlab - module m01';
```

## Creating the dataset

The dataset has four tables: `magasins` (40 rows), `produits` (500), `clients` (200,000) and `ventes` (100 million). 
Each module recreates them in its own schema.

The SQL queries:
```sql
-- 4. Create the dataset
-- Table magasins
CREATE OR REPLACE TABLE dbxlab.m01.magasins AS
SELECT CAST(id AS INT) AS magasin_id,
       concat('Ville-', lpad(CAST(id AS STRING), 2, '0')) AS ville,
       element_at(array('IDF', 'Nord', 'Est', 'Ouest', 'Sud'),
                  -- deterministic draw of the region
                  CAST(pmod(xxhash64(id, 'region'), 5) AS INT) + 1) AS region
FROM range(1, 41);

-- Table produits
CREATE OR REPLACE TABLE dbxlab.m01.produits AS
SELECT CAST(id AS INT) AS produit_id,
       concat('Produit-', lpad(CAST(id AS STRING), 3, '0')) AS libelle,
       element_at(array('Alimentaire', 'Boissons', 'Hygiène', 'Maison',
                        'Jardin', 'Textile', 'Jouets', 'High-tech'),
                  CAST(pmod(xxhash64(id, 'categorie'), 8) AS INT) + 1) AS categorie,
       -- prices from 5.00 to 199.99
       CAST(5 + pmod(xxhash64(id, 'prix'), 19500) / 100 AS DECIMAL(7,2)) AS prix_catalogue
FROM range(1, 501);

-- Table clients
CREATE OR REPLACE TABLE dbxlab.m01.clients AS
SELECT id AS client_id,
       -- 20% PRO customers
       IF(pmod(xxhash64(id, 'segment'), 10) < 2, 'PRO', 'PART') AS segment,
       date_add(DATE'2023-01-01', CAST(pmod(xxhash64(id, 'inscription'), 1400) AS INT)) AS date_inscription
FROM range(1, 200001);

-- Table ventes
CREATE OR REPLACE TABLE dbxlab.m01.ventes AS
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
  -- 100 million rows
  FROM range(100000000)
) v
JOIN dbxlab.m01.produits p ON v.produit_id = p.produit_id;

-- 5. Check the contents of the ventes table
SELECT COUNT(*) AS n, SUM(qte) AS qte, SUM(qte * prix_unit) AS brut,
       COUNT_IF(statut = 'VALIDEE') AS validees
FROM dbxlab.m01.ventes;
```

Output of query #5:

| n         | qte       | brut           | validees |
| --------- | --------- | -------------- | -------- |
| 100000000 | 300023861 | 30292916487.88 | 91997306 |

# Compute topology and models

## Overview



The Databricks account is the top level: it holds identities, workspaces, metastores and billing. 
Under the account, compute is split into **three planes**: ([official documentation](https://docs.databricks.com/aws/en/getting-started/high-level-architecture))
- the **control plane**, managed by Databricks, lives in the Databricks account
- the **serverless compute plane** also lives in the Databricks account, in the same region as the workspace
- the **classic compute plane** lives in the customer's virtual network, the VPC of its AWS account.

The place of execution determines the outbound IP address, and therefore what a firewall lets through.

**Serverless has become the default**:
- For notebooks, from the first run, if no other compute has been chosen ([official documentation](https://docs.databricks.com/aws/en/compute/serverless/notebooks)). 
- For jobs, the UI selects serverless at creation, for notebook, Python script, dbt, wheel and JAR tasks ([official documentation](https://docs.databricks.com/aws/en/jobs/run-serverless-jobs)).

These jobs run in *performance-optimized* mode by default, whatever the creation tool: UI, API, bundles, Terraform or SDK. 
The `performance_target` field sets this mode (`PERFORMANCE_OPTIMIZED` or `STANDARD`), and the run exposes the mode actually applied in `effective_performance_target`. 


**Classic compute has a default too**:
- The access mode is `Auto` by default. 
- Databricks recommends standard mode (multi-user, isolated by Lakeguard), unless a required function is not supported there. [`Auto` does not always choose Standard](https://docs.databricks.com/aws/en/compute/configure): "Auto defaults to Standard unless a machine learning runtime, a GPU instance type, or a Databricks Runtime lower than 14.3 is selected, in which case Dedicated is used". 
- [Since 2026-11-09](https://docs.databricks.com/aws/en/release-notes/product/2026/november), this is also the default for job compute created in the UI, previously `Dedicated` (existing jobs do not change).

**Use case**:
- **Description**: A data engineering team migrates thirty notebooks from a shared classic cluster to serverless.
- **Pros**: no cluster to size or start, Photon included, and a cost that follows actual usage.
- **Cons**, discovered on the first pass: two notebooks call `sparkContext.parallelize`, a third sets `spark.sql.autoBroadcastJoinThreshold`, and a margin calculation divides by zero on products without a price. That division used to return `NULL`; it now raises an error.
- **Recommendations**: 
    - A preliminary test on classic compute in standard mode, with Runtime 18, would have revealed the RDD calls and the division by zero, since ANSI is also active by default there. Only the rejected setting shows up exclusively on serverless.
    - Nightly jobs move to standard mode: a few extra minutes of startup, but fewer DBUs.


## Points of attention

**Serverless removes levers.** Only Spark Connect APIs are supported. Serverless therefore offers neither the RDD API, nor the Spark UI (the query profile replaces it), nor init scripts, nor libraries at the compute level.

Most Spark configurations are rejected, and notebooks accept neither Scala nor R. In streaming, `Trigger.ProcessingTime` and `Trigger.Continuous` are rejected. A serverless run is stopped after 7 days, without retry ([official documentation](https://docs.databricks.com/aws/en/compute/serverless/limitations)).

On the configuration side, only six Spark properties can be set on a serverless notebook or job ([official documentation](https://docs.databricks.com/aws/en/spark/conf)):
- `spark.sql.shuffle.partitions` 
- `spark.sql.session.timeZone` 
- `spark.sql.ansi.enabled` (true by default) 
- `spark.sql.legacy.timeParserPolicy` 
- `spark.sql.files.maxPartitionBytes` 
- `spark.databricks.execution.timeout` (9,000 seconds by default in notebooks; no limit in jobs unless one is set)

**The migration has its own pitfalls.** It requires a Unity Catalog workspace, and workloads that depend on R or Scala notebooks do not migrate. Above all, ANSI is enabled by default: an invalid cast, an integer overflow or a division by zero, which used to return `NULL`, now raises an error. Databricks recommends the `try_*` functions rather than disabling ANSI.

The migration agent, Genie Migrate for Serverless, is in Beta, and it "does not verify your workload's output". Databricks recommends testing first on classic compute in standard mode, Runtime 14.3 or later. This test reveals dependencies on the RDD API and init scripts before leaving classic compute ([official documentation](https://docs.databricks.com/aws/en/compute/serverless/migration)).

**Performance-optimized mode costs more.** This default mode favors fast startup. A nightly job without a constrained end time pays for that comfort without benefiting from it. Standard mode can only be set if the job has at least one serverless task ([official documentation](https://docs.databricks.com/aws/en/compute/serverless/performance-modes)).


## Lab

The examples in this Lab use a **module classic cluster**, `dbxlab-m01`, single-node, stopped after 10 minutes of inactivity. It is also used by the following Labs (Photon, Spark Classic) and is deleted during module cleanup.

### Preparing the cluster

The Runtime 18 LTS key and the smallest x86 instance types in the region are read with the CLI.

Runtime 18 and later versions (excluding ML, GPU, Photon, ARM and Beta):
```bash
# 1. List Runtime 18 and later versions (excluding ML, GPU, Photon, ARM and Beta)
databricks clusters spark-versions -p dbxlab -o json \
  | jq -r '[.versions[] | select((.name | test("^(1[89]|[2-9][0-9])(\\.[0-9]+)?\\b")) and (.name | test("ML|GPU|Photon|aarch64|Beta") | not))]
    | sort_by(.key) | reverse[]
    | "\(.key)  \(.name)"'
```

Output of command #1:
```console
$ databricks clusters spark-versions -p dbxlab -o json \
>   | jq -r '[.versions[] | select((.name | test("^(1[89]|[2-9][0-9])(\\.[0-9]+)?\\b")) and (.name | test("ML|GPU|Photon|aarch64|Beta") | not))]
>     | sort_by(.key) | reverse[]
>     | "\(.key)  \(.name)"'
19.x-scala2.13  19 (includes Apache Spark 4.2.0, Scala 2.13)
18.x-scala2.13  18 LTS (Scala 2.13, Spark 4.1.0)
```

The five smallest non-deprecated x86 instance types:
```bash
# 2. List the 5 smallest non-deprecated x86 instance types
databricks clusters list-node-types -p dbxlab -o json \
  | jq -r '[.node_types[] | select((.is_deprecated | not) and (.is_graviton | not))]
    | sort_by(.num_cores, .memory_mb)
    | .[0:5][]
    | "\(.category)  \(.node_type_id)  (\(.num_cores) vCPU, \(.memory_mb / 1024) Go RAM)"'
```

Output of command #2:
```console
$ databricks clusters list-node-types -p dbxlab -o json \
>   | jq -r '[.node_types[] | select((.is_deprecated | not) and (.is_graviton | not))]
>     | sort_by(.num_cores, .memory_mb)
>     | .[0:5][]
>     | "\(.category)  \(.node_type_id)  (\(.num_cores) vCPU, \(.memory_mb / 1024) Go RAM)"'
General Purpose  m4.large  (2 vCPU, 8 Go RAM)
General Purpose  m5.large  (2 vCPU, 8 Go RAM)
General Purpose  m5a.large  (2 vCPU, 8 Go RAM)
General Purpose  m5d.large  (2 vCPU, 8 Go RAM)
General Purpose  m5dn.large  (2 vCPU, 8 Go RAM)
```

Reading the result:
- the key `18.x-scala2.13` designates Runtime 18 LTS (Spark 4.1.0), which is used throughout the module
- the five types have the same size (2 vCPUs, 8 GB of RAM). The Lab uses `m5d.large`

### Auto gives Standard, then Dedicated with an ML Runtime

**Approach**: create a first cluster in `Auto` mode, then a second one, identical but with an ML Runtime. The second one is deleted right away to limit costs. The first one serves the following Labs.

#### First cluster, in `Auto` mode

The cluster configuration, its creation, then the check of its ID:
```bash
# 3. Create the configuration file for the first cluster
#    - kind CLASSIC_PREVIEW: required for is_single_node, use_ml_runtime and the AUTO access mode
#    - data_security_mode AUTO: Databricks chooses the access mode
#    - runtime_engine STANDARD: Photon disabled for now (the Lab "The same query, two engines" compares it)
#    - autotermination_minutes 10: the cluster stops after 10 minutes of inactivity
#    - custom_tags: classic compute is not covered by the usage policy, so tags are set on the cluster
cat > "dbxlab-m01.json" <<'EOF'
{
  "cluster_name": "dbxlab-m01",
  "spark_version": "18.x-scala2.13",
  "node_type_id": "m5d.large",
  "kind": "CLASSIC_PREVIEW",
  "is_single_node": true,
  "data_security_mode": "DATA_SECURITY_MODE_AUTO",
  "runtime_engine": "STANDARD",
  "autotermination_minutes": 10,
  "custom_tags": {"project": "dbxlab", "module": "m01"}
}
EOF

# 4. Create the cluster (the CLI waits for the RUNNING state)
export DBX_CLUSTER_1_ID=$(databricks clusters create --json @"dbxlab-m01.json" -p dbxlab -o json | jq -r '.cluster_id')

# 5. Check the variable
echo $DBX_CLUSTER_1_ID
```

Output of command #5:
```console
$ echo $DBX_CLUSTER_1_ID
1124-124656-qlfrajgt
```

The resolved access mode and the cluster configuration:
```bash
# 6. Display the resolved access mode and the cluster configuration
databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json \
  | jq '{cluster_name, state, data_security_mode, runtime_engine, spark_version, use_ml_runtime}'
```

Output of command #6:
```console
$ databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json \
>   | jq '{cluster_name, state, data_security_mode, runtime_engine, spark_version, use_ml_runtime}'
{
  "cluster_name": "dbxlab-m01",
  "state": "RUNNING",
  "data_security_mode": "USER_ISOLATION",
  "runtime_engine": "STANDARD",
  "spark_version": "18.x-scala2.13",
  "use_ml_runtime": null
}
```

Reading the result: `Auto` chose `USER_ISOLATION`, the former API name of Standard mode ([SDK documentation](https://databricks-sdk-py.readthedocs.io/en/latest/dbdataclasses/compute.html)).

#### Second cluster, with an ML Runtime

The ML Runtime configuration, creation of the second cluster, then the check of its ID:
```bash
# 7. Create the configuration file for the second cluster
#    use_ml_runtime true: same configuration with the ML Runtime (field reserved for kind CLASSIC_PREVIEW)
jq '.cluster_name = "dbxlab-m01-ml" | .use_ml_runtime = true' "dbxlab-m01.json" > "dbxlab-m01-ml.json"

# 8. Create the second cluster
export DBX_CLUSTER_2_ID=$(databricks clusters create --json @"dbxlab-m01-ml.json" -p dbxlab -o json | jq -r '.cluster_id')

# 9. Check the variable
echo $DBX_CLUSTER_2_ID
```

Output of command #9:
```console
$ echo $DBX_CLUSTER_2_ID
1124-125228-qr7or8jx
```

The resolved access mode, alone:
```bash
# 10. Display only the resolved access mode
databricks clusters get $DBX_CLUSTER_2_ID -p dbxlab -o json | jq '{cluster_name, data_security_mode}'
```

Output of command #10:
```console
$ databricks clusters get $DBX_CLUSTER_2_ID -p dbxlab -o json | jq '{cluster_name, data_security_mode}'
{
  "cluster_name": "dbxlab-m01-ml",
  "data_security_mode": "SINGLE_USER"
}
```

The full configuration of the second cluster:
```bash
# 11. Display the configuration of the second cluster (expected: SINGLE_USER, i.e. Dedicated)
databricks clusters get $DBX_CLUSTER_2_ID -p dbxlab -o json \
  | jq '{cluster_name, state, data_security_mode, runtime_engine, spark_version, use_ml_runtime}'
```

Output of command #11:
```console
$ databricks clusters get $DBX_CLUSTER_2_ID -p dbxlab -o json \
>   | jq '{cluster_name, state, data_security_mode, runtime_engine, spark_version, use_ml_runtime}'
{
  "cluster_name": "dbxlab-m01-ml",
  "state": "RUNNING",
  "data_security_mode": "SINGLE_USER",
  "runtime_engine": "STANDARD",
  "spark_version": "18.x-scala2.13",
  "use_ml_runtime": true
}
```

Deleting the second cluster and its variable:
```bash
# 12. Permanently delete the second cluster
databricks clusters permanent-delete $DBX_CLUSTER_2_ID -p dbxlab

# 13. Delete the variable
unset DBX_CLUSTER_2_ID
```

Reading the result:
- with the ML Runtime, `Auto` chooses `SINGLE_USER`, the former API name of Dedicated mode, as announced by the rule cited in the Overview
- `spark_version` remains `18.x-scala2.13`: it is `use_ml_runtime` that selects the ML variant (the effective version is exposed in `effective_spark_version`).
- command #12 returns nothing on success.

### What serverless rejects

**Approach**: the same Python cell runs on three computes:
- a new notebook with no compute chosen, which the first run attaches to serverless
- the cluster `dbxlab-m01` in Standard mode
- the same cluster in Dedicated mode

The Python code:
```python
# 14. RDD API: rejected on serverless
try:
    print(spark.sparkContext.parallelize([1, 2, 3]).count())
except Exception as e:
    print(type(e).__name__, str(e)[:300])

# 15. One of the six supported Spark properties
spark.conf.set("spark.sql.shuffle.partitions", "64")
print("shuffle.partitions =", spark.conf.get("spark.sql.shuffle.partitions"))

# 16. A common setting on classic clusters (rejected on serverless)
try:
    spark.conf.set("spark.sql.autoBroadcastJoinThreshold", "-1")
    print("autoBroadcastJoinThreshold =", spark.conf.get("spark.sql.autoBroadcastJoinThreshold"))
except Exception as e:
    print(type(e).__name__, str(e)[:300])

# 17. ANSI active by default: a division by zero raises an error instead of returning NULL
try:
    spark.sql("SELECT 1 / 0 AS r").show()
except Exception as e:
    print(type(e).__name__, str(e)[:300])
```

Result on serverless:
```text
# 14.
PySparkAttributeError [JVM_ATTRIBUTE_NOT_SUPPORTED] Attribute `sparkContext` is not available on Standard access mode or Serverless compute because it requires direct access to the Spark driver JVM. Switch to Dedicated access mode to use it.

# 15.
shuffle.partitions = 64

# 16.
AnalysisException [CONFIG_NOT_AVAILABLE.WITHOUT_SUGGESTION] Configuration spark.sql.autoBroadcastJoinThreshold is not available.  SQLSTATE: 42K0I
	
# 17.
ArithmeticException [DIVIDE_BY_ZERO] Division by zero. Use `try_divide` to tolerate divisor being 0 and return NULL instead. If necessary set "spark.sql.ansi.enabled" to "false" to bypass this error. SQLSTATE: 22012
```

Result on cluster `dbxlab-m01` in Standard mode (Spark Connect, too):
```text
# 14.
PySparkAttributeError [JVM_ATTRIBUTE_NOT_SUPPORTED] Attribute `sparkContext` is not available on Standard access mode or Serverless compute because it requires direct access to the Spark driver JVM. Switch to Dedicated access mode to use it.

# 15.
shuffle.partitions = 64

# 16.
autoBroadcastJoinThreshold = -1
	
# 17.
ArithmeticException [DIVIDE_BY_ZERO] Division by zero. Use `try_divide` to tolerate divisor being 0 and return NULL instead. If necessary set "spark.sql.ansi.enabled" to "false" to bypass this error. SQLSTATE: 22012
```

Result on cluster `dbxlab-m01` in Dedicated mode. This result was obtained after the cluster was switched to dedicated mode, as described in the Lab "The late error":
```text
Execution en dedicated

# 14.
3

# 15.
shuffle.partitions = 64

# 16.
autoBroadcastJoinThreshold = -1
	
# 17.
ArithmeticException [DIVIDE_BY_ZERO] Division by zero. Use `try_divide` to tolerate divisor being 0 and return NULL instead. If necessary set "spark.sql.ansi.enabled" to "false" to bypass this error. SQLSTATE: 22012
```

Reading the results:

| Test                                       | Serverless                              | Standard | Dedicated      |
| ------------------------------------------ | --------------------------------------- | -------- | -------------- |
| 14. API RDD                                | rejected (`JVM_ATTRIBUTE_NOT_SUPPORTED`) | rejected | accepted (`3`) |
| 15. `spark.sql.shuffle.partitions`         | accepted                                 | accepted | accepted       |
| 16. `spark.sql.autoBroadcastJoinThreshold` | rejected (`CONFIG_NOT_AVAILABLE`)        | accepted | accepted       |
| 17. `SELECT 1 / 0`                         | `DIVIDE_BY_ZERO` error                   | error    | error          |

The RDD API separates Spark Connect (serverless and Standard) from Spark Classic (Dedicated). The rejected setting is specific to serverless. The division by zero fails everywhere: ANSI is also active by default on the cluster's Runtime 18. The error message suggests `try_divide`.

### A serverless job created without specifying a mode

**Approach**: create and run a job that specifies neither compute nor a `performance_target` parameter.

Preparing the notebook, creating the job, then checking its ID:
```bash
# 18. Read the current user's name
ME=$(databricks current-user me -p dbxlab -o json | jq -r .userName)

# 19. Create the test directory and notebook locally
mkdir -p "m01" && printf '# Databricks notebook source\nprint(spark.range(1000).count())\n' > "m01/m01_job.py"

# 20. Create the dbxlab directory in the workspace user directory
databricks workspace mkdirs "/Users/$ME/dbxlab" -p dbxlab

# 21. Import the file "m01_job.py" into the workspace
databricks workspace import "/Users/$ME/dbxlab/m01_job" --file "m01/m01_job.py" \
  --format SOURCE --language PYTHON --overwrite -p dbxlab

# 22. Create the job from the notebook
#     - no compute specified: the task runs on serverless
#     - no performance_target: the default mode applies
JOB_ID=$(databricks jobs create -p dbxlab -o json --json "{
  \"name\": \"dbxlab-m01-defaut\",
  \"tags\": {\"project\": \"dbxlab\", \"module\": \"m01\"},
  \"tasks\": [{\"task_key\": \"t1\", \"notebook_task\": {\"notebook_path\": \"/Users/$ME/dbxlab/m01_job\"}}]
}" | jq -r '.job_id')

# 23. Check the JOB_ID variable
echo $JOB_ID
```

Output of command #23:
```console
$ echo $JOB_ID
281367610646614
```

Launching the job and checking the run ID:
```bash
# 24. Launch the job and get the run ID (the CLI waits for the run to finish)
RUN_ID=$(databricks jobs run-now $JOB_ID -p dbxlab -o json | jq -r '.run_id')

# 25. Check the RUN_ID variable
echo $RUN_ID
```

Output of command #25:
```console
$ echo $RUN_ID
513338654080011
```

The applied performance mode and the final state of the run:
```bash
# 26. Display the applied performance mode and the final state of the run
databricks jobs get-run $RUN_ID -p dbxlab -o json | jq '{effective_performance_target, state: .state.result_state}'
```

Output of command #26:
```console
$ databricks jobs get-run $RUN_ID -p dbxlab -o json | jq '{effective_performance_target, state: .state.result_state}'
{
  "effective_performance_target": "PERFORMANCE_OPTIMIZED",
  "state": "SUCCESS"
}
```

Reading the result: the run executed in `PERFORMANCE_OPTIMIZED` without being asked, which confirms the default mode. 
For a job with no end-time constraint, such as a nightly job, set `"performance_target": "STANDARD"` in the job definition.

# Networking and encryption: what the Enterprise tier and AWS access unlock

## Overview

Four features protect serverless networking and data. The Lab cannot configure any of them: three require the Enterprise tier, the fourth an IAM role. They are described here so you know what they do, and what the platform must have in place to use them.

| Feature                                                                  | Purpose                                                                                                                     | Requirements                                                                                                                                                                    |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Network policies** (serverless egress control)                          | in restricted mode, egress limited to the Unity Catalog external locations linked to the workspace, to the listed FQDNs and buckets | Enterprise tier ([documentation](https://docs.databricks.com/aws/en/security/network/serverless-network-security/manage-network-policies))                     |
| **Serverless private connectivity** (outbound Private Link, NCC rules)  | private endpoints to AWS resources                                                                                          | Enterprise tier ([documentation](https://docs.databricks.com/aws/en/security/network/concepts/privatelink-concepts))                   |
| **Customer-managed keys** (keys managed by the customer)                 | a customer KMS key for managed services, workspace storage and Unity Catalog                                               | Enterprise tier and a KMS key ([documentation](https://docs.databricks.com/aws/en/security/keys/customer-managed-keys))                                                        |
| **Service credentials**                                                  | Unity Catalog credential for an AWS service (Glue, Secrets Manager…), distinct from the storage credential                  | `CREATE SERVICE CREDENTIAL` privilege and a self-assumed IAM role ([documentation](https://docs.databricks.com/aws/en/connect/unity-catalog/cloud-services/service-credentials)) |

**The common object: the NCC.** A *network connectivity configuration* (NCC) is a regional account object that manages serverless private endpoints. 
It attaches to one or more workspaces in the same region, and its rules apply to all of them ([official documentation](https://docs.databricks.com/aws/en/security/network/serverless-network-security/)).

[Since 2026-11-23](https://docs.databricks.com/aws/en/release-notes/product/2026/november), serverless egress IPs are now published in [`ip-ranges.json`](https://www.databricks.com/networking/v1/ip-ranges.json).

**What every tier can do: get past a storage firewall.** A serverless notebook cannot read an S3 bucket protected by a firewall, because it runs outside the client's VPC. [The documentation](https://docs.databricks.com/aws/en/security/network/serverless-network-security/serverless-firewall) offers two solutions:
- for a bucket in the same region, an `aws:VpceOrgPaths` condition in the bucket policy, with Databricks' serverless OrgPath
- otherwise, an allowlist of egress IPs taken from `ip-ranges.json`, whose update must be automated.

[Classic compute is affected too](https://docs.databricks.com/aws/en/security/network/serverless-network-security/): "Creating a resource firewall also affects connectivity from the classic compute plane".

## Points of attention

**The workspace tier sets the limit.** Even with an AWS administrator, a Premium workspace has no network policy, no serverless Private Link, and no customer-managed key.

**The dry run has blind spots.** Denials and simulated denials are read in `system.access.outbound_network` (`access_type` = `DROP` or `DRY_RUN_DENIAL`), with a possible delay. A policy accepts at most 100 FQDNs and 100 storage destinations. Most changes propagate within ten minutes. However, changing the internet access mode or the dry run requires restarting the compute, and can take up to 24 hours for notebooks ([official documentation](https://docs.databricks.com/aws/en/security/network/serverless-network-security/manage-network-policies)).

**A customer-managed key does not encrypt everything the same way.** For a serverless workspace, only the managed services key is needed, and it also covers workspace storage. Encryption of remote EBS volumes does not apply to serverless, whose disks are destroyed when compute stops ([official documentation](https://docs.databricks.com/aws/en/security/keys/customer-managed-keys)).

# Engines and runtime environments

## Overview

**The Runtime.** Runtime 18 LTS (Spark 4.1.0) was released on 2026-06-10 and remains supported until 2029-06-10. Runtime 19 (Spark 4.3.0), released on 2026-07-23, is not LTS ([release notes](https://docs.databricks.com/aws/en/release-notes/runtime/)). 

> [!Note]
> Nevertheless, the Labs of this module show Spark 4.2.0 for Runtime 19: the versions page and the platform do not give the same number.

The support rule is three years after GA for an LTS version, and six months for a non-LTS version. The page, however, limits the six-month rule to "Databricks Runtime 18.x and earlier". Up to Runtime 18, Databricks published minor versions (18.0, 18.1, 18.2…); this is no longer the case from 19 ([lifecycle](https://docs.databricks.com/aws/en/release-notes/runtime/databricks-runtime-ver)).

Serverless is not selected by Runtime number: it has environment versions, and version 6 has been available since 2026-09-03 ([documentation](https://docs.databricks.com/aws/en/release-notes/serverless/environment-version/)).

**Photon.** It is Databricks' native vectorized engine. It is always active on serverless, SQL warehouses and serverless pipelines. It is also **enabled by default on classic compute** (all-purpose, jobs and classic pipelines). With the Clusters and Jobs APIs, however, you must set `runtime_engine = PHOTON` explicitly.

Photon supports neither UDFs, nor the RDD and Dataset APIs, nor stateful streaming. An unsupported operation falls back to Spark without an error. To know whether Photon was used ([official documentation](https://docs.databricks.com/aws/en/compute/photon)):
- on classic compute, its operators appear in orange in the Spark UI DAG
- on a SQL warehouse or on serverless, the query profile distinguishes Photon operators (in purple) from standard operators (in gray)

**Spark Connect.** The client builds unresolved plans, and the server analyzes and executes them at the action or when the schema is accessed. 
Spark Connect is used by: serverless, Databricks Connect, standard-mode compute (Scala from Runtime 13.3, Python from Runtime 14.3), and Lakeflow pipelines configured with an environment version.

Three differences from Spark Classic change how code behaves ([official documentation](https://docs.databricks.com/aws/en/spark/connect-vs-classic)):
- a nonexistent column only fails at the action or at `df.columns`, no longer at the transformation
- a temporary view is resolved by its name at execution time, so replacing it changes the DataFrame that reads it
- a Python UDF is serialized at execution time, so a variable captured and modified in the meantime changes the result

**The default values that changed.** Several defaults changed without any action on your part:

| Default                                                                       | Since                                                                                                                         | Scope                                    |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Serverless "performance-optimized" in the UI                                  | 2025-09-11 ([September 2025 notes](https://docs.databricks.com/aws/en/release-notes/product/2025/september))                  | serverless jobs and pipelines            |
| Zstd instead of Snappy                                                        | 2025-10-21 ([October 2025 notes](https://docs.databricks.com/aws/en/release-notes/product/2025/october))                      | new managed tables, Runtime 16.0+        |
| RocksDB state store, `input_file_name` removed, full Auto Loader listing      | Runtime 17.3 LTS, 2025-10-22 ([17.3 LTS notes](https://docs.databricks.com/aws/en/release-notes/runtime/17.3lts))             | on Runtime change                        |
| File events enabled                                                           | 2026-02-12 ([February 2026 notes](https://docs.databricks.com/aws/en/release-notes/product/2026/february))                    | new external locations                   |
| Row tracking and Checkpoint V2                                                | 2026-07-29, gradual rollout ([July 2026 notes](https://docs.databricks.com/aws/en/release-notes/product/2026/july))           | existing Unity Catalog managed tables    |

The codec change deserves a clarification. Databricks explicitly writes `delta.parquet.compression.codec = ZSTD` when a Delta table managed by Unity Catalog is created. Changing this setting does not rewrite existing files: `OPTIMIZE … FULL` is what recompresses them ([official documentation](https://docs.databricks.com/aws/en/tables/table-properties)).

## Points of attention

**Photon guarantees nothing on its own.** A query under 2 seconds gains nothing from it, and the DBU rate differs ([official documentation](https://docs.databricks.com/aws/en/compute/photon)). 
More insidious: a Python UDF in a query removes Photon from the affected operation, without an error. The gain therefore depends on the workload.

**Spark Connect moves errors.** Take a pipeline that validated its schema with a transformation, relying on an immediate `AnalysisException`. 
In Spark Connect (serverless or standard mode), this validation no longer checks anything: the error arrives at write time, after part of the work has been done. The workaround is to call `df.columns` or `df.schema` at checkpoints.

**A changed default is not a neutral default.** Zstd changes the on-disk format. Row tracking and Checkpoint V2 modify **existing** tables. Databricks only enables them after an observation period that confirms all clients of the table support them. 
An external engine that arrives later must therefore know how to read these features. This is the most insidious family of defaults when you want to expose your tables to other engines.

## Lab

### Which version is actually used

**Approach**: run the same query on three computes: the `dbxlab-wh` warehouse, a serverless notebook and the `dbxlab-m01` cluster.

The SQL query:
```sql
-- 1. Read the Runtime version (or Databricks SQL) and the Spark version
--    current_version(): dbr_version is set on a Runtime, dbsql_version on a SQL warehouse
--    version(): Apache Spark version
SELECT current_version() AS version,
       version()         AS spark;
```

Output of query #1 on the `dbxlab-wh` warehouse (excerpt):

| version                                            | spark |
| -------------------------------------------------- | ----- |
| {"dbr_version":null,"dbsql_version":"2026.46",...} | 4.2.0 |

Output of query #1 on a serverless notebook (excerpt):

| version                                                                     | spark |
| --------------------------------------------------------------------------- | ----- |
| {"dbr_version":"19.16.x-aarch64-photon-scala2.13","dbsql_version":null,...} | 4.2.0 |

Output of query #1 on the `dbxlab-m01` cluster (excerpt):

| version                                                   | spark |
| --------------------------------------------------------- | ----- |
| {"dbr_version":"18.x-scala2.13","dbsql_version":null,...} | 4.1.0 |

Output of query #1 on the `dbxlab-m01` cluster, with Photon (excerpt). This result was obtained after Photon was enabled, as described in the Lab "The same query, two engines":

| version                                                          | spark |
| ---------------------------------------------------------------- | ----- |
| {"dbr_version":"18.x-photon-scala2.13","dbsql_version":null,...} | 4.1.0 |

Reading the result:
- The classic cluster uses the chosen version: Runtime 18 LTS and Spark 4.1.0. Enabling Photon only adds `-photon` to the Runtime name; the Spark version does not change.
- The serverless notebook runs on a Runtime 19 base (`19.16.x`), with Photon, on ARM processors (`aarch64`), and with Spark 4.2.0. None of this was chosen.
- The warehouse returns no Runtime version (`dbr_version` is `null`). It returns a Databricks SQL version (`2026.46`) and also runs Spark 4.2.0.
- The same SQL therefore runs on two Spark versions depending on the compute. A test on an 18 LTS cluster does not guarantee behavior on serverless or on a warehouse, which already run a newer version.

### The same query, two engines

**Approach**: the same aggregation query, with two joins, is run twice in a row in a notebook attached to the `dbxlab-m01` cluster, first without Photon, then with Photon. The time of each run is displayed, then the physical plan.

#### First measurement, without Photon

The cluster was created with `runtime_engine` set to `STANDARD` (see the Lab "Auto gives Standard, then Dedicated with an ML Runtime").

The Python code to run in the notebook:
```python
import time

Q = """
SELECT m.region, p.categorie,
       SUM(v.qte * v.prix_unit * (1 - v.taux_remise)) AS ca_net,   -- net revenue
       COUNT(*) AS lignes
FROM dbxlab.m01.ventes v
JOIN dbxlab.m01.produits p ON v.produit_id = p.produit_id
JOIN dbxlab.m01.magasins m ON v.magasin_id = m.magasin_id
WHERE v.statut = 'VALIDEE'
GROUP BY m.region, p.categorie
"""

# Two runs of the same query, to see the effect of a second read
for run in (1, 2):
    t = time.time()
    spark.sql(Q).collect()
    print(f"run {run}: {time.time() - t:.1f} s")

# Physical plan of the query
spark.sql("EXPLAIN FORMATTED " + Q).show(truncate=False)
```

Output of the run on cluster `dbxlab-m01` without Photon (excerpt):
```text
run 1: 237.8 s
run 2: 251.7 s
18.x-scala2.13
```

#### Second measurement, with Photon

With the API, Photon is enabled by setting `runtime_engine` to `PHOTON`. A cluster modified while running restarts. A stopped cluster stays stopped, and the change applies at its next start.

Checking the variable `DBX_CLUSTER_1_ID`:
```bash
# 2. Check the variable DBX_CLUSTER_1_ID
echo $DBX_CLUSTER_1_ID
```

Output of command #2:
```console
$ echo $DBX_CLUSTER_1_ID
1124-124656-qlfrajgt
```

Switching the cluster to Photon, then checking its state and engine:
```bash
# 3. Create the configuration file: same specification, runtime_engine set to PHOTON
#    (the API requires the value to be set explicitly)
databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json \
  | jq '{cluster_id, cluster_name, spark_version, node_type_id, kind, is_single_node, data_security_mode,
         autotermination_minutes, custom_tags, runtime_engine: "PHOTON"}' > "dbxlab-m01-photon.json"

# 4. Update the cluster (it restarts, and the CLI waits for the RUNNING state)
databricks clusters edit --json @"dbxlab-m01-photon.json" -p dbxlab

# 5. Check the cluster state and the engine used
databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json | jq '{state, runtime_engine}'
```

Output of command #5:
```console
$ databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json | jq '{state, runtime_engine}'
{
  "state": "RUNNING",
  "runtime_engine": "PHOTON"
}
```

The restart clears the notebook state. You must therefore re-run the cell that imports `time` and defines `Q` before running the next code.

The Python code to run in the notebook:
```python
# Same query, same cluster, with Photon
for run in (1, 2):
    t = time.time()
    spark.sql(Q).collect()
    print(f"run {run}: {time.time() - t:.1f} s")

# Photon operators appear in the plan
spark.sql("EXPLAIN FORMATTED " + Q).show(truncate=False)
```

Output of the run on cluster `dbxlab-m01` with Photon:
```text
run 1: 88.2 s
run 2: 23.3 s
```

Physical plan with Photon (excerpt):
```text
== Physical Plan ==
AdaptiveSparkPlan (22)
+- == Initial Plan ==
   PhotonResultStage (21)
   +- PhotonColumnarToRow (20)
      +- PhotonGroupingAgg (19)
         +- PhotonShuffleExchangeSource (18)
            +- PhotonShuffleMapStage (17)
               +- PhotonShuffleExchangeSink (16)
                  +- PhotonGroupingAgg (15)
                     +- PhotonProject (14)
                        +- PhotonBroadcastHashJoin Inner (13)
                           :- PhotonProject (8)
                           :  +- PhotonBroadcastHashJoin Inner (7)
                           :     :- PhotonProject (2)
                           :     :  +- PhotonScan parquet dbxlab.m01.ventes (1)
                           :     +- PhotonShuffleExchangeSource (6)
                           :        +- PhotonShuffleMapStage (5)
                           :           +- PhotonShuffleExchangeSink (4)
                           :              +- PhotonScan parquet dbxlab.m01.magasins (3)
                           +- PhotonShuffleExchangeSource (12)
                              +- PhotonShuffleMapStage (11)
                                 +- PhotonShuffleExchangeSink (10)
                                    +- PhotonScan parquet dbxlab.m01.produits (9)

...

== Photon Explanation ==
The query is fully supported by Photon.
== Optimizer Statistics (table names per statistics state) ==
  missing = 
  partial = 
  full    = magasins, produits, ventes
```

Reading the result:
- Without Photon, the second run is no faster than the first (251.7 s versus 237.8 s).
- With Photon, the first run takes 88.2 s, roughly 2.7 times less than without Photon, and the second 23.3 s, roughly ten times less.
- All plan operators are prefixed with `Photon`, from the `PhotonScan` of the three tables to the `PhotonResultStage`. The `Photon Explanation` section confirms it: "The query is fully supported by Photon".
- These measurements were made on a single-node cluster, with only two runs. They only give an order of magnitude.

### Photon stepping back

**Approach**: the same aggregation is run, but the net amount is computed by a Python UDF. The code runs in the same notebook, on the cluster with Photon, and reuses `Q` and `time`.

The Python code to run in the notebook:
```python
from pyspark.sql.types import DoubleType

# Python UDF that computes the net amount
spark.udf.register("net_py", lambda q, p, r: float(q) * float(p) * (1 - float(r)), DoubleType())

# Same query, with the UDF in place of the SQL expression
Q_UDF = Q.replace("SUM(v.qte * v.prix_unit * (1 - v.taux_remise))",
                  "SUM(net_py(v.qte, v.prix_unit, v.taux_remise))")

t = time.time()
spark.sql(Q_UDF).collect()
print(f"with UDF: {time.time() - t:.1f} s")

# Find the operator in the plan that is no longer Photon
spark.sql("EXPLAIN FORMATTED " + Q_UDF).show(truncate=False)
```

Output of the run with the UDF:
```text
with UDF: 826.1 s
```

Physical plan with the UDF (excerpt):
```text
== Physical Plan ==
AdaptiveSparkPlan (22)
+- == Initial Plan ==
   HashAggregate (21)
   +- Exchange (20)
      +- HashAggregate (19)
         +- Project (18)
            +- BatchEvalPython (17)
               +- ColumnarToRow (16)
                  +- PhotonResultStage (15)
                     +- PhotonProject (14)
                        +- PhotonBroadcastHashJoin Inner (13)
                           :- PhotonProject (8)
                           :  +- PhotonBroadcastHashJoin Inner (7)
                           :     :- PhotonProject (2)
                           :     :  +- PhotonScan parquet dbxlab.m01.ventes (1)
                           :     +- PhotonShuffleExchangeSource (6)
                           :        +- PhotonShuffleMapStage (5)
                           :           +- PhotonShuffleExchangeSink (4)
                           :              +- PhotonScan parquet dbxlab.m01.magasins (3)
                           +- PhotonShuffleExchangeSource (12)
                              +- PhotonShuffleMapStage (11)
                                 +- PhotonShuffleExchangeSink (10)
                                    +- PhotonScan parquet dbxlab.m01.produits (9)

...

== Photon Explanation ==
Photon does not fully support the query because:
\t\tUnsupported node: BatchEvalPython [net_py(qte#864, prix_unit#865, taux_remise#866)#875], [pythonUDF0#919].

Reference node:
\tBatchEvalPython [net_py(qte#864, prix_unit#865, taux_remise#866)#875], [pythonUDF0#919]

== Optimizer Statistics (table names per statistics state) ==
  missing = 
  partial = 
  full    = magasins, produits, ventes
```

Reading the result:
- The query does not fail, and no warning appears at runtime. Photon's withdrawal only shows in the plan: "Photon does not fully support the query", with `BatchEvalPython` as the unsupported node.
- Photon does not withdraw from the whole query. Reading the three tables and the joins stay in Photon (`PhotonScan`, `PhotonBroadcastHashJoin`). After the UDF, the aggregation and the exchange fall back to Spark (`HashAggregate`, `Exchange`), after a `ColumnarToRow` conversion.
- The run takes 826.1 s, versus 88.2 s for the first run with Photon and 237.8 s without Photon. The UDF therefore makes the query slower than it is without Photon at all.

### The late error

**Approach**: the cluster `dbxlab-m01` is in standard mode, so it uses Spark Connect, like serverless. To observe Spark Classic, the cluster switches to dedicated mode. The configuration file starts from the previous step's, so Photon stays active. The same code is then run on the cluster and on a serverless notebook.

Checking the variable `DBX_CLUSTER_1_ID`:
```bash
# 6. Check the variable DBX_CLUSTER_1_ID
echo $DBX_CLUSTER_1_ID
```

Output of command #6:
```console
$ echo $DBX_CLUSTER_1_ID
1124-124656-qlfrajgt
```

Switching the cluster to dedicated mode, then checking its state, engine and access mode:
```bash
# 7. Create the configuration file: dedicated mode, assigned to the Lab user
#    (dedicated mode runs Spark Classic)
jq --arg user "$DBXLAB_USER_MAIL" \
  '.data_security_mode = "DATA_SECURITY_MODE_DEDICATED" | .single_user_name = $user' \
  "dbxlab-m01-photon.json" > "dbxlab-m01-dedicated.json"

# 8. Update the cluster (it restarts, and the CLI waits for the RUNNING state)
databricks clusters edit --json @"dbxlab-m01-dedicated.json" -p dbxlab

# 9. Check the cluster state, the engine and the access mode
databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json | jq '{state, runtime_engine, data_security_mode}'
```

Output of command #9:
```console
$ databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json | jq '{state, runtime_engine, data_security_mode}'
{
  "state": "RUNNING",
  "runtime_engine": "PHOTON",
  "data_security_mode": "SINGLE_USER"
}
```

The Python code to run in the notebook:
```python
# 10. A nonexistent column: at what point does the error arise?
try:
    df = spark.table("dbxlab.m01.ventes").select("colonne_absente")
    print("select: no error yet")
    # In Spark Connect, schema access triggers analysis
    df.columns
except Exception as e:
    print(type(e).__name__, str(e)[:200])

# 11. A temporary view resolved by its name at execution time
spark.range(3).createOrReplaceTempView("v_m01")
df = spark.table("v_m01")
# Replace the view after building df
spark.range(10).createOrReplaceTempView("v_m01")
# Spark Connect: 10; Spark Classic: 3
print("count =", df.count())
```

Output of the run on cluster `dbxlab-m01` (dedicated, Spark Classic):
```text
# 10.
AnalysisException [UNRESOLVED_COLUMN.WITH_SUGGESTION] A column, variable, or function parameter with name `colonne_absente` cannot be resolved. Did you mean one of the following? [`date_vente`, `client_id`, `prix_unit`...

# 11.
count = 3
```

Output of the run on a serverless notebook:
```text
# 10.
select: no error yet
AnalysisException [UNRESOLVED_COLUMN.WITH_SUGGESTION] A column, variable, or function parameter with name `colonne_absente` cannot be resolved. Did you mean one of the following? [`date_vente`, `client_id`, `prix_unit`

# 11.
count = 10
```

Reading the result:
- The cluster did switch to dedicated mode: the API returns `SINGLE_USER`, the historical alias of `DATA_SECURITY_MODE_DEDICATED`.
- **Nonexistent column**: in Spark Classic, the error arises right at the `select`. On serverless, the `select` passes ("select: no error yet") and the error only arises at `df.columns`.
- **Temporary view**: in Spark Classic, `df` keeps the 3-row view that existed when it was built. On serverless, `df` reads the view by its name at execution time and counts the 10 rows of the replacement view.
- The same code therefore gives two behaviors depending on the access mode. Code validated on a dedicated cluster must be retested before moving to serverless or standard mode.

### Zstd by default

**Approach**: a managed table is created without specifying a codec, then its compression property is read. The codec then switches to Snappy, and the table's history shows when the files are rewritten.

Creating the table without specifying a codec, and reading its compression property:
```sql
-- 12. Create the codec_demo table without specifying a codec
CREATE OR REPLACE TABLE dbxlab.m01.codec_demo AS SELECT * FROM dbxlab.m01.magasins;

-- 13. Read the delta.parquet.compression.codec property (zstd expected)
SHOW TBLPROPERTIES dbxlab.m01.codec_demo ('delta.parquet.compression.codec');
```

Output of query #13:

| key                             | value |
| ------------------------------- | ----- |
| delta.parquet.compression.codec | zstd  |

Switching to Snappy, then reading the history:
```sql
-- 14. Set the codec to SNAPPY
ALTER TABLE dbxlab.m01.codec_demo SET TBLPROPERTIES ('delta.parquet.compression.codec' = 'SNAPPY');

-- 15. Read the history: SET TBLPROPERTIES alone rewrites no file
DESCRIBE HISTORY dbxlab.m01.codec_demo;
```

Output of query #15 (excerpt):

| version | operation                         | operationParameters                                                                      | operationMetrics                                                                                                                          |
| ------- | --------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | SET TBLPROPERTIES                 | {"properties":"{\"delta.parquet.compression.codec\":\"SNAPPY\"}"}                        | {}                                                                                                                                        |
| 0       | CREATE OR REPLACE TABLE AS SELECT | {...,"isManaged":"true","properties":"{\"delta.parquet.compression.codec\":\"zstd\",...} | {"numFiles":"1","numRemovedFiles":"0","numRemovedBytes":"0","numDeletionVectorsRemoved":"0","numOutputRows":"40","numOutputBytes":"1567"} |

Rewriting the files with the new codec:
```sql
-- 16. Rewrite the files with the new codec
OPTIMIZE dbxlab.m01.codec_demo FULL;
```

Output of query #16 (excerpt):

| path                                                                                 | metrics                                |
| ------------------------------------------------------------------------------------ | -------------------------------------- |
| .../26dfc7f6-9e40-4d85-9d12-fd52e180179e/tables/410690b9-52c3-4c8f-a5f3-e2be50fe72c8 | ...,"recompressionCodec":null, ...     |
| .../26dfc7f6-9e40-4d85-9d12-fd52e180179e/tables/410690b9-52c3-4c8f-a5f3-e2be50fe72c8 | ...,"recompressionCodec":"SNAPPY", ... |

The history after the rewrite:
```sql
-- 17. Read the history again after the rewrite
DESCRIBE HISTORY dbxlab.m01.codec_demo;
```

Output of query #17 (excerpt):

| version | operation                         | operationParameters                                                                      | isolationLevel    | operationMetrics                                                                                                                                                                                                                     |
| ------- | --------------------------------- | ---------------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2       | RECOMPRESSION                     | {"predicate":"[]","batchId":"0"}                                                         | SnapshotIsolation | {"numRemovedFiles":"1","numRemovedBytes":"1567","p25FileSize":"2400","numDeletionVectorsRemoved":"0","minFileSize":"2400","p75FileSize":"2400","p50FileSize":"2400","numAddedBytes":"2400","numAddedFiles":"1","maxFileSize":"2400"} |
| 1       | SET TBLPROPERTIES                 | {"properties":"{\"delta.parquet.compression.codec\":\"SNAPPY\"}"}                        | WriteSerializable | {}                                                                                                                                                                                                                                   |
| 0       | CREATE OR REPLACE TABLE AS SELECT | {...,"isManaged":"true","properties":"{\"delta.parquet.compression.codec\":\"zstd\",...} | WriteSerializable | {"numFiles":"1","numRemovedFiles":"0","numRemovedBytes":"0","numDeletionVectorsRemoved":"0","numOutputRows":"40","numOutputBytes":"1567"}                                                                                            |

Reading the result:
- The table, created without options, is `zstd`. The property is written explicitly at creation: it is found in the `properties` of version 0 of the history.
- The switch to Snappy (version 1, `SET TBLPROPERTIES`) has no metrics: no file is rewritten, and the existing data stays in Zstd.
- `OPTIMIZE … FULL` appears in the history under the name `RECOMPRESSION` (version 2). It replaces the single 1,567-byte file with a 2,400-byte file.
- The result of `OPTIMIZE … FULL` contains two rows for the same path, with `recompressionCodec` set to `null` and then to `SNAPPY`, whereas the history counts only one.

# Cost observability (FinOps)

## Overview

Four system tables let you track the platform's spending and activity.

**`system.billing.usage`** contains one row per consumption. The useful columns here:
- `usage_quantity` and `sku_name`: the quantity consumed and the product billed;
- `custom_tags`: the tags of the resource, and those of the usage policy;
- `usage_metadata`: the objects concerned (`cluster_id`, `job_id`, `warehouse_id`, `usage_policy_id`…);
- `identity_metadata`: the identity that launched the workload (`run_as`);
- `billing_origin_product`: the product behind the consumption (`JOBS`, `SQL`, `ALL_PURPOSE`…).

Records usually arrive within **12 hours** ([official documentation](https://docs.databricks.com/aws/en/admin/system-tables/billing)).

**`system.billing.list_prices`** gives the price of each SKU per validity period (`price_start_time`, `price_end_time`). The `pricing` column contains the prices "at the published list price rate", and `pricing.default` a single price for estimates ([official documentation](https://docs.databricks.com/aws/en/admin/system-tables/pricing)). The amounts calculated in this module are therefore **at list price**: they do not account for the discounts or commitments that apply to your invoice.

**`system.query.history`** covers SQL warehouses, serverless notebooks and jobs, and Lakeflow pipelines (serverless or classic). It notably contains `executed_by`, `total_duration_ms`, `query_source`, `query_tags` and `compute.warehouse_id`, filled in only for a warehouse. Records usually arrive within **one hour**. The `statement_text` column returns `<REDACTED>` by default: only account admins and members of the `databricks_pii_access` group can read the full text ([official documentation](https://docs.databricks.com/aws/en/admin/system-tables/query-history)).

**`system.access.audit`** logs actions, for example those of Unity Catalog (`service_name = 'unityCatalog'`, `action_name`, `request_params`, `user_identity.email`) ([official documentation](https://docs.databricks.com/aws/en/admin/system-tables/audit-logs)).

**The usage policy** (serverless usage policy) applies its tags to the billing records of the serverless activity of the users assigned to it. This covers notebooks, jobs, Lakeflow pipelines, apps, model serving endpoints and Lakebase Autoscaling projects. It does not apply to classic compute ([official documentation](https://docs.databricks.com/aws/en/admin/usage/budget-policies)).

## Points of attention

**Latency is the first lesson.** Count on about 12 hours for billing and one hour for query history, and longer for a recent workspace. A FinOps Lab should therefore be rerun the day after the Labs it measures.

**Cost allocation by tags is only valid if everything is tagged.** The usage policy covers neither the SQL warehouse nor classic compute: in this series, they are tagged by hand. A forgotten resource drops out of the breakdown by module, but it stays on the invoice. 
A user assigned to several policies must choose one at each creation. If they do not choose, the first one in alphabetical order applies.

**The shared warehouse blurs cost allocation.** A warehouse's tags apply to all of its queries. For fine-grained allocation, you need one warehouse per usage to track. You can also split its cost using `system.query.history` (duration, `query_tags`), but the result remains an estimate.

**A budget only raises alerts.** An alert can arrive up to 24 hours after the spend. The only exception is the budget on Unity Gateway (pay-per-token, batch `ai_query`, external models): its `Block usage` option blocks new requests once the threshold is reached ([official documentation](https://docs.databricks.com/aws/en/admin/account-settings/budgets)). The rest of the FinOps tooling analyzes what happened, without preventing anything.

## Lab

### What the module cost, at list price

**Approach**: the consumption tagged `project=dbxlab` is valued at list price, per day, module and product. This Lab runs at least one day after the others, since billing usually arrives within 12 hours. The join with `list_prices` is done on the SKU, the cloud, the unit and the price's validity period.

The SQL query:
```sql
-- 1. Cost at list price per day, module and product, over the last four days
SELECT coalesce(u.custom_tags['project'], '(sans tag project)') AS project,
       u.usage_date,
       -- spend with no module tag remains visible
       coalesce(u.custom_tags['module'], '(sans tag module)') AS module,
       u.billing_origin_product,
       u.sku_name,
       u.usage_metadata.cluster_id   AS cluster_id,
       u.usage_metadata.warehouse_id AS warehouse_id,
       round(sum(u.usage_quantity), 3)                         AS quantite,
       any_value(u.usage_unit)                                 AS unite,
       round(sum(u.usage_quantity * p.pricing.default), 2)     AS montant_catalogue,
       any_value(p.currency_code)                              AS devise,
       to_json(u.custom_tags)                                  AS custom_tags
FROM system.billing.usage u
LEFT JOIN system.billing.list_prices p
  ON  u.sku_name   = p.sku_name
  AND u.cloud      = p.cloud
  AND u.usage_unit = p.usage_unit
  -- price in effect at the time of consumption
  AND u.usage_end_time >= p.price_start_time
  AND (p.price_end_time IS NULL OR u.usage_end_time < p.price_end_time)
WHERE u.usage_date >= current_date() - INTERVAL 3 DAYS
  AND u.custom_tags['project'] = 'dbxlab'
GROUP BY ALL
ORDER BY u.usage_date DESC, montant_catalogue DESC;
```

Output of query #1, run at the end of all the modules:

| project | usage_date | module            | billing_origin_product  | sku_name                                              | cluster_id               | warehouse_id     | quantite | unite | montant_catalogue | devise | custom_tags                                                                                                                                                                                                                                                                           |
| ------- | ---------- | ----------------- | ----------------------- | ----------------------------------------------------- | ------------------------ | ---------------- | -------- | ----- | ----------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| dbxlab  | 2026-11-28 | (sans tag module) | INTERACTIVE             | PREMIUM_ALL_PURPOSE_SERVERLESS_COMPUTE_EUROPE_IRELAND | null                     | null             | 0.934    | DBU   | 0.74              | USD    | {"project":"dbxlab"}                                                                                                                                                                                                                                                                  |
| dbxlab  | 2026-11-27 | m06               | SQL                     | PREMIUM_SERVERLESS_SQL_COMPUTE_EUROPE_IRELAND         | null                     | a72d89bf1d8475d0 | 5.090    | DBU   | 4.63              | USD    | {"module":"m06","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-27 | m05               | SQL                     | PREMIUM_SERVERLESS_SQL_COMPUTE_EUROPE_IRELAND         | null                     | a72d89bf1d8475d0 | 3.429    | DBU   | 3.12              | USD    | {"module":"m05","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-27 | (sans tag module) | INTERACTIVE             | PREMIUM_ALL_PURPOSE_SERVERLESS_COMPUTE_EUROPE_IRELAND | null                     | null             | 2.201    | DBU   | 1.74              | USD    | {"project":"dbxlab"}                                                                                                                                                                                                                                                                  |
| dbxlab  | 2026-11-27 | (sans tag module) | APPS                    | PREMIUM_ALL_PURPOSE_SERVERLESS_COMPUTE_EUROPE_IRELAND | null                     | null             | 0.068    | DBU   | 0.05              | USD    | {"project":"dbxlab"}                                                                                                                                                                                                                                                                  |
| dbxlab  | 2026-11-27 | m06               | AI_FUNCTIONS            | PREMIUM_SERVERLESS_REAL_TIME_INFERENCE_EUROPE_IRELAND | 1127-142204-mlo0xm42-v2n | a72d89bf1d8475d0 | 0.059    | DBU   | 0.00              | USD    | {"module":"m06","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-27 | m06               | MODEL_SERVING           | PREMIUM_GEMINI_MODEL_SERVING                          | 1127-142204-mlo0xm42-v2n | a72d89bf1d8475d0 | 0.002    | DBU   | 0.00              | USD    | {"module":"m06","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-26 | m04               | SQL                     | PREMIUM_SERVERLESS_SQL_COMPUTE_EUROPE_IRELAND         | null                     | a72d89bf1d8475d0 | 16.834   | DBU   | 15.32             | USD    | {"module":"m04","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-26 | m05               | SQL                     | PREMIUM_SERVERLESS_SQL_COMPUTE_EUROPE_IRELAND         | null                     | a72d89bf1d8475d0 | 4.977    | DBU   | 4.53              | USD    | {"module":"m05","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-26 | (sans tag module) | DATA_QUALITY_MONITORING | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND        | null                     | null             | 0.277    | DBU   | 0.11              | USD    | {"DatabricksScgwWorkloadType":"Jobs","LakehouseMonitoring":"true","LakehouseMonitoringMetastoreId":"f1111111-xxxx-xxxx-xxxx-111111111111","LakehouseMonitoringTableId":"18d0d6a0-c94c-4186-a964-d41a0b7def47","LakehouseMonitoringWorkspaceId":"9999999999999999","project":"dbxlab"} |
| dbxlab  | 2026-11-26 | m04               | JOBS                    | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND        | null                     | null             | 0.142    | DBU   | 0.06              | USD    | {"DatabricksScgwWorkloadType":"Jobs","module":"m04","project":"dbxlab"}                                                                                                                                                                                                               |
| dbxlab  | 2026-11-25 | m02               | SQL                     | PREMIUM_SERVERLESS_SQL_COMPUTE_EUROPE_IRELAND         | null                     | a72d89bf1d8475d0 | 4.084    | DBU   | 3.72              | USD    | {"module":"m02","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-25 | (sans tag module) | INTERACTIVE             | PREMIUM_ALL_PURPOSE_SERVERLESS_COMPUTE_EUROPE_IRELAND | null                     | null             | 2.410    | DBU   | 1.90              | USD    | {"project":"dbxlab"}                                                                                                                                                                                                                                                                  |
| dbxlab  | 2026-11-25 | (sans tag module) | DLT                     | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND        | null                     | null             | 3.453    | DBU   | 1.35              | USD    | {"project":"dbxlab"}                                                                                                                                                                                                                                                                  |
| dbxlab  | 2026-11-25 | m02               | SQL                     | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND        | null                     | null             | 0.280    | DBU   | 0.11              | USD    | {"module":"m02","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-25 | m03               | ALL_PURPOSE             | PREMIUM_ALL_PURPOSE_COMPUTE                           | 1125-175542-bcfmearx     | null             | 0.091    | DBU   | 0.05              | USD    | {"module":"m03","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-25 | m03               | ALL_PURPOSE             | PREMIUM_ALL_PURPOSE_COMPUTE                           | 1125-173842-85mv9q8d     | null             | 0.070    | DBU   | 0.04              | USD    | {"module":"m03","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-25 | (sans tag module) | JOBS                    | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND        | null                     | null             | 0.056    | DBU   | 0.02              | USD    | {"DatabricksScgwWorkloadType":"Jobs","project":"dbxlab"}                                                                                                                                                                                                                              |
| dbxlab  | 2026-11-25 | m03               | JOBS                    | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND        | null                     | null             | 0.002    | DBU   | 0.00              | USD    | {"DatabricksScgwWorkloadType":"Jobs","module":"m03","project":"dbxlab"}                                                                                                                                                                                                               |

Reading the result:
- The four-day window covers 2026-11-25 to 2026-11-28, so modules 02 to 06. The Module 01 Labs, which are older (2026-11-22), do not appear. 
- Over these four days, spend reaches 37.49 USD at list price. The `dbxlab-wh` warehouse (`a72d89bf1d8475d0`) accounts for 31.32 USD, or 84%.
- The same warehouse appears under `m02`, `m04`, `m05` and `m06`, because its tags are changed at the start of each module (`databricks warehouses edit`). The breakdown therefore depends on when the tag changes.
- The "(sans tag module)" lines, i.e. 5.91 USD, come from serverless covered by the usage policy: notebooks (`INTERACTIVE`), pipelines (`DLT`), apps (`APPS`), quality monitoring (`DATA_QUALITY_MONITORING`) and part of the jobs. The policy sets `project=dbxlab`, but no `module` tag: these costs are attached to the series, not to a module.

### Who ran what, on which compute

**Approach**: reading the current user's queries over the last two days, sorted from longest to shortest. The query is run with an account admin's account, which makes it possible to see the text of the queries.

The SQL query:
```sql
-- 2. The 20 longest queries of the current user over two days
SELECT start_time,
       compute.warehouse_id                  AS warehouse_id,
       query_source,
       round(total_duration_ms / 1000, 1)    AS duree_s,
       -- <REDACTED> unless you are an account admin or a member of databricks_pii_access
       left(statement_text, 80)              AS debut_requete,
       query_tags
FROM system.query.history
WHERE executed_by = current_user()
  AND start_time >= current_timestamp() - INTERVAL 2 DAYS
ORDER BY total_duration_ms DESC
LIMIT 20;
```

Output of query #2 (excerpt):

| start_time               | warehouse_id     | query_source                                                                                                                                                                                                 | duree_s | debut_requete                                                                    | query_tags |
| ------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- | -------------------------------------------------------------------------------- | ---------- |
| 2026-11-23T11:03:10.569Z | null             | {...,"notebook_id":"8176617944992","sql_query_id":null,...}                                                                                                                                                  | 5606.4  | q = (spark.readStream.format("cloudFiles").option("cloudFiles.format", "j        | null       |
| 2026-11-23T10:54:43.265Z | null             | {...,"notebook_id":null,"sql_query_id":null,...,"pipeline_info":{"pipeline_id":"6c65a355-e115-4315-847a-5aecff53278b","update_id":"7b69538f-4239-46f1-9464-2bf728353450"}}                                   | 49.7    | REFRESH STREAMING TABLE dbxlab.m03.xref_p59 /* FLOW dbxlab.m03.dbxlab_m03_xref_p | null       |
| 2026-11-23T14:31:07.419Z | a72d89bf1d8475d0 | {...,"notebook_id":null,"sql_query_id":"17835b14-0193-4250-9af4-00bb6d641397",...}                                                                                                                           | 41.4    | REFRESH STREAMING TABLE dbxlab.m03.orders_st                                     | null       |
| 2026-11-23T11:14:07.974Z | null             | {...,"notebook_id":"8176617944992","sql_query_id":null,...}                                                                                                                                                  | 22      | q = (spark.readStream.format("cloudFiles").option("cloudFiles.format", "j        | null       |
| 2026-11-23T14:31:28.514Z | null             | {...,"notebook_id":null,"sql_query_id":"17835b14-0193-4250-9af4-00bb6d641397",...,"pipeline_info":{"pipeline_id":"fed26535-9958-4aea-ab5a-6c7fff59581a","update_id":"71a7861b-51fe-4e3f-a26f-bd0258a4a3dc"}} | 16.7    | REFRESH STREAMING TABLE dbxlab.m03.orders_st                                     | null       |
| 2026-11-23T14:56:25.663Z | null             | {...,"notebook_id":"8176617944992","sql_query_id":null,...}                                                                                                                                                  | 14.7    | display(inputDF, realTime="5 minutes", outputMode="update")                      | null       |
| 2026-11-23T14:09:29.975Z | null             | {...,"notebook_id":null,"sql_query_id":null,...,"pipeline_info":{"pipeline_id":"f0bfb00c-6b63-4f4c-9ab9-2e9fe6cd5cf9","update_id":"2fe8d77d-f818-4cd0-8334-81787e729bbb"}}                                   | 14.5    | REFRESH STREAMING TABLE dbxlab.m03.customers_scd2 /* FLOW dbxlab.m03.apply_cdc_2 | null       |
| 2026-11-23T08:56:27.577Z | a72d89bf1d8475d0 | {...,"notebook_id":null,"sql_query_id":"17835b14-0193-4250-9af4-00bb6d641397",...}                                                                                                                           | 13.9    | CREATE TABLE dbxlab.m02.ventes_dv TBLPROPERTIES ('delta.enableDeletionVectors' = | null       |
| 2026-11-23T11:20:37.140Z | a72d89bf1d8475d0 | {...,"notebook_id":null,"sql_query_id":"17835b14-0193-4250-9af4-00bb6d641397",...}                                                                                                                           | 12.4    | SELECT * FROM read_files('/Volumes/dbxlab/m03/landing/xml/', format => 'xml', ro | null       |
| 2026-11-23T14:09:34.118Z | null             | {...,"notebook_id":null,"sql_query_id":null,...,"pipeline_info":{"pipeline_id":"f0bfb00c-6b63-4f4c-9ab9-2e9fe6cd5cf9","update_id":"2fe8d77d-f818-4cd0-8334-81787e729bbb"}}                                   | 11.6    | REFRESH STREAMING TABLE dbxlab.m03.customers_scd1 /* FLOW dbxlab.m03.apply_cdc_1 | null       |
| 2026-11-23T15:26:36.529Z | a72d89bf1d8475d0 | {...,"notebook_id":null,"sql_query_id":"17835b14-0193-4250-9af4-00bb6d641397",...}                                                                                                                           | 8.9     | INSERT INTO dbxlab.m03.orders_xml (id, amount) VALUES (4, 9)                     | null       |
| 2026-11-24T09:44:02.788Z | a72d89bf1d8475d0 | {...,"notebook_id":null,"sql_query_id":"17835b14-0193-4250-9af4-00bb6d641397",...}                                                                                                                           | 8.4     | SELECT coalesce(custom_tags['project'], '(sans tag project)') AS project,        | null       |
| 2026-11-23T14:28:43.932Z | null             | {...,"notebook_id":null,"sql_query_id":"17835b14-0193-4250-9af4-00bb6d641397",...,"pipeline_info":{"pipeline_id":"fed26535-9958-4aea-ab5a-6c7fff59581a","update_id":"37d93d66-db2a-46fb-b3d0-cf887e5dc5c8"}} | 8.2     | REFRESH STREAMING TABLE dbxlab.m03.orders_st                                     | null       |
| 2026-11-23T08:57:40.678Z | a72d89bf1d8475d0 | {...,"notebook_id":null,"sql_query_id":"81ed25d4-83e7-4942-8246-b8a9e3a47344",...}                                                                                                                           | 8       | SELECT u.usage_date, coalesce(u.custom_tags['module'], '(sans tag module)        | null       |

Reading the result:
- The two-day window covers 2026-11-23 and 2026-11-24: the queries listed mainly come from modules 02 and 03.
- Three origins appear. Serverless notebooks have a `notebook_id` and no `warehouse_id`. Lakeflow pipelines have a `pipeline_info`. Warehouse queries have a `warehouse_id` of `a72d89bf1d8475d0`.
- The Python cells of serverless notebooks are traced too, with their code in `statement_text` (`q = (spark.readStream…`).
- The longest query (5,606.4 s, that is, more than an hour and a half) is an Auto Loader streaming read in a notebook: a streaming query counts as a single statement, which lasts as long as the stream runs.
- A `REFRESH STREAMING TABLE` run from the SQL editor appears twice: on the warehouse (`orders_st`, 41.4 s), then in the pipeline that executes it (16.7 s, with `pipeline_info`).

### Finding your own traces

**Approach**: reading the current user's last ten Unity Catalog actions on a `dbxlab` object, over seven days. The query assumes no action name: it shows the ones the platform records.

The SQL query:
```sql
-- 3. The last ten Unity Catalog actions of the current user on dbxlab objects
SELECT event_time, action_name,
       request_params,
       response.status_code AS statut
FROM system.access.audit
WHERE user_identity.email = current_user()
  AND service_name = 'unityCatalog'
  AND event_date >= current_date() - INTERVAL 7 DAYS
  AND to_json(request_params) LIKE '%dbxlab%'
ORDER BY event_time DESC
LIMIT 10;
```

Output of query #3:

| event_time               | action_name           | request_params                                                                                                                                                                                                                                                 | statut |
| ------------------------ | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 2026-11-22T09:55:56.338Z | authzEval             | {"actions":"{\"dbxlab.m01.ventes\":{\"action_name\":\"GetTableMetadataExcludingBrowseOnSchema\",\"arguments\":{\"table\":{\"name\":\"dbxlab.m01.ventes\"}}}}","workspace_id":"9999999999999999","metastore_id":"f1111111-xxxx-xxxx-xxxx-111111111111"}         | 200    |
| 2026-11-22T09:55:56.316Z | authzEval             | {"actions":"{\"dbxlab.m01.codec_demo\":{\"action_name\":\"GetTableMetadataExcludingBrowseOnSchema\",\"arguments\":{\"table\":{\"name\":\"dbxlab.m01.codec_demo\"}}}}","workspace_id":"9999999999999999","metastore_id":"f1111111-xxxx-xxxx-xxxx-111111111111"} | 200    |
| 2026-11-22T09:55:56.313Z | authzEval             | {"actions":"{\"dbxlab.m01.magasins\":{\"action_name\":\"GetTableMetadataExcludingBrowseOnSchema\",\"arguments\":{\"table\":{\"name\":\"dbxlab.m01.magasins\"}}}}","workspace_id":"9999999999999999","metastore_id":"f1111111-xxxx-xxxx-xxxx-111111111111"}     | 200    |
| 2026-11-22T09:55:56.313Z | authzEval             | {"actions":"{\"dbxlab.m01.codec_demo\":{\"action_name\":\"GetTableMetadataExcludingBrowseOnSchema\",\"arguments\":{\"table\":{\"name\":\"dbxlab.m01.codec_demo\"}}}}","workspace_id":"9999999999999999","metastore_id":"f1111111-xxxx-xxxx-xxxx-111111111111"} | 200    |
| 2026-11-22T09:55:56.297Z | authzEval             | {"actions":"{\"dbxlab.m01.magasins\":{\"action_name\":\"GetTableMetadataExcludingBrowseOnSchema\",\"arguments\":{\"table\":{\"name\":\"dbxlab.m01.magasins\"}}}}","workspace_id":"9999999999999999","metastore_id":"f1111111-xxxx-xxxx-xxxx-111111111111"}     | 200    |
| 2026-11-22T09:55:56.294Z | getTable              | {"full_name_arg":"dbxlab.m01.magasins","include_browse":"true","workspace_id":"9999999999999999","metastore_id":"f1111111-xxxx-xxxx-xxxx-111111111111"}                                                                                                        | 200    |
| 2026-11-22T09:55:56.279Z | getTable              | {"full_name_arg":"dbxlab.m01.codec_demo","include_browse":"true","workspace_id":"9999999999999999","metastore_id":"f1111111-xxxx-xxxx-xxxx-111111111111"}                                                                                                      | 200    |
| 2026-11-22T09:55:08.986Z | listAgentServices     | {"parent":"schemas/dbxlab.m01"}                                                                                                                                                                                                                                | 200    |
| 2026-11-22T09:55:08.975Z | listSecrets           | {"catalog_name":"dbxlab","schema_name":"m01","page_size":"20"}                                                                                                                                                                                                 | 200    |
| 2026-11-22T09:55:08.970Z | listSoftwareArtifacts | {"parent":"schemas/dbxlab.m01"}                                                                                                                                                                                                                                | 200    |

Reading the result:
- The ten events date from 2026-11-22 and span less than a minute. They are all reads: `getTable`, `authzEval` (permission evaluation before reading the metadata), and lists on the `dbxlab.m01` schema (`listAgentServices`, `listSecrets`, `listSoftwareArtifacts`).
- A simple table read produces several events: one `getTable`, then one or more `authzEval`. With `LIMIT 10`, the creations of the earlier modules, such as that of the `dbxlab` catalog, are buried under the reads.
- To find a creation, filter on `action_name`, for example `createCatalog` for the creation of a catalog.

# Module cleanup

The cleanup removes what the module created: the `dbxlab.m01` schema, the cluster, the job, the workspace notebook and the local files. 
The `dbxlab-wh` warehouse is only stopped, because it serves the whole series.

The SQL query, to run first on the `dbxlab-wh` warehouse:
```sql
-- 1. Drop the m01 schema and all its tables
DROP SCHEMA IF EXISTS dbxlab.m01 CASCADE;
```

The commands:
```bash
# 2. Permanently delete the module's clusters (names starting with dbxlab-m01)
databricks clusters list -o json -p dbxlab \
  | jq -r '.[] | select(.cluster_name // "" | startswith("dbxlab-m01")) | .cluster_id' \
  | while read -r id; do databricks clusters permanent-delete "$id" -p dbxlab; done

# 3. Delete the module's jobs
databricks jobs list -o json -p dbxlab \
  | jq -r '.[] | select(.settings.name | startswith("dbxlab-m01")) | .job_id' \
  | while read -r id; do databricks jobs delete "$id" -p dbxlab; done

# 4. Read the current user's name
ME=$(databricks current-user me -p dbxlab -o json | jq -r .userName)

# 5. Delete the dbxlab directory from the workspace, job notebook included
databricks workspace delete "/Users/$ME/dbxlab" --recursive -p dbxlab

# 6. Get the SQL warehouse ID
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 7. Stop the SQL warehouse (it is kept for the following modules)
databricks warehouses stop "$WH_ID" -p dbxlab

# 8. Delete the module's local files and directory
rm -f dbxlab-m01.json dbxlab-m01-ml.json dbxlab-m01-photon.json dbxlab-m01-dedicated.json
rm -rf m01

# 9. Delete the module's environment variables
unset DBX_CLUSTER_1_ID DBX_CLUSTER_2_ID JOB_ID RUN_ID ME WH_ID
```

# Summary

## What we did

In this module, we:
- created a classic cluster in `Auto` access mode, which chose Standard with Runtime 18 LTS, then Dedicated (`SINGLE_USER`) with an ML Runtime
- ran the same cell on serverless, in Standard mode and in Dedicated mode: the RDD API is only accepted in Dedicated, a Spark setting is only rejected on serverless, and division by zero fails everywhere because ANSI is active
- created a job without compute or `performance_target`, which ran on serverless in `PERFORMANCE_OPTIMIZED` 
- reviewed what the Enterprise tier and access to the AWS account unlock for networking and encryption, without being able to configure it on a Premium workspace 
- read the versions actually used: Runtime 18 LTS and Spark 4.1.0 on the cluster, Spark 4.2.0 on serverless and on the warehouse
- measured the same query without Photon and then with Photon, roughly 2.7 times faster on the first run and ten times on the second, then saw a Python UDF remove Photon from part of the plan
- compared Spark Classic and Spark Connect on a missing column and on a temporary view
- verified that Zstd is written when a managed table is created, and that only `OPTIMIZE … FULL` recompresses existing files
- calculated the series' spend at list price, then read the query history and the Unity Catalog audit log

## My point of view

This module mainly shows that default values decide for us. 
Here is what I take away:
- **Serverless by default also affects cost** 
    - A notebook or job created without care goes to serverless, and the job runs in performance-optimized mode. 
    - For workloads without a constrained end time, use `performance_target = STANDARD` in the job definition, and fix this choice in the IaC rather than relying on each developer.
- **Migrating to serverless is tested before deciding** 
    - RDD, rejected Spark settings, Scala and R, ANSI active: each point breaks code that worked. 
    - A preliminary pass on classic compute in standard mode reveals most of it.
- **The compute fixes the Spark version** 
    - The 18 LTS cluster runs Spark 4.1.0, while serverless and the warehouse already run Spark 4.2.0. 
- **Photon accelerates, but a UDF can cancel it all.** 
    - For an expensive query, read the plan or query profile, and prefer native SQL functions over UDFs.
- **Spark Connect requires explicit checks.** 
    - A schema error arrives at the action, after part of the work is done. 
    - A pipeline that validates its schema must call `df.columns` or `df.schema` at checkpoints.
- **Network security is decided when choosing the tier.** 
    - Network policies, serverless Private Link and customer-managed keys require the Enterprise tier. 
    - If these requirements exist, they must be addressed as early as the platform design.
- **Native FinOps observes, it does not steer.** 
    - Amounts arrive within 12 hours, at list price, and a shared warehouse blurs the breakdown by module. 
    - In this series, no query is labeled (`query_tags` empty): labeling from the start, with one warehouse per tracked usage, makes the allocation usable.

# Glossary

- **DBU (Databricks Unit)**: A normalized unit of compute power, which serves as the basis for Databricks billing.
- **Infrastructure as Code (IaC)**: Describing infrastructure in code files, applied by a tool such as Terraform.
- **LTS (Long Term Support)**: A version supported over a long period.
- **Row tracking**: A feature that assigns each row a stable identifier and a commit version, to track its changes.
- **Runtime (Databricks Runtime)**: The set of software components, including Apache Spark, that run on compute managed by Databricks.
- **SKU**: A billing reference for a product, to which a price corresponds.

# Appendix: commands by section

Each block repeats the commands, queries or code of a Lab, without their results, in the order they appear in the article. Read the section before running it, and proceed step by step to compare your results with those of the article. If a command waits for input, the lines pasted after it may not run as expected.

> [!Note]
> The commands in the [Module cleanup](#module-cleanup) section are deliberately absent from this appendix, because they delete objects. However, the deletions that are part of a Lab are included, with a warning.

## Module initialization

Back to the [Lab: module initialization](#lab-module-initialization) section.

- Permissions required to create the warehouse: workspace admin, or a user allowed to create clusters without restriction.
- Dataset creation covers several tables, including one of 100 million rows: wait for the query to finish before checking.

The commands:
```bash
# 1. Create the warehouse
# - cluster_size 2X-Small: the smallest size; min/max 1: no horizontal scaling
# - auto_stop_mins 5: stops after 5 minutes of inactivity
# - enable_serverless_compute + PRO: serverless warehouse
# - tags: the usage policy does not cover SQL warehouses, so tags are set on the resource
databricks warehouses create -p dbxlab --json '{
  "name": "dbxlab-wh",
  "cluster_size": "2X-Small",
  "min_num_clusters": 1,
  "max_num_clusters": 1,
  "auto_stop_mins": 5,
  "enable_serverless_compute": true,
  "warehouse_type": "PRO",
  "tags": {"custom_tags": [
    {"key": "project", "value": "dbxlab"},
    {"key": "module",  "value": "m01"}
  ]}
}'

# 2. Show the warehouse ID, name and state (the ID is used for module cleanup)
databricks warehouses list -p dbxlab -o json | jq '.[] | select(.name == "dbxlab-wh") | {id, name, state}'
```

The SQL query:
```sql
-- 3. Create the module schema
CREATE SCHEMA IF NOT EXISTS dbxlab.m01
  COMMENT 'dbxlab - module m01';
```

The SQL queries:
```sql
-- 4. Create the dataset
-- Table magasins
CREATE OR REPLACE TABLE dbxlab.m01.magasins AS
SELECT CAST(id AS INT) AS magasin_id,
       concat('Ville-', lpad(CAST(id AS STRING), 2, '0')) AS ville,
       element_at(array('IDF', 'Nord', 'Est', 'Ouest', 'Sud'),
                  -- deterministic draw of the region
                  CAST(pmod(xxhash64(id, 'region'), 5) AS INT) + 1) AS region
FROM range(1, 41);

-- Table produits
CREATE OR REPLACE TABLE dbxlab.m01.produits AS
SELECT CAST(id AS INT) AS produit_id,
       concat('Produit-', lpad(CAST(id AS STRING), 3, '0')) AS libelle,
       element_at(array('Alimentaire', 'Boissons', 'Hygiène', 'Maison',
                        'Jardin', 'Textile', 'Jouets', 'High-tech'),
                  CAST(pmod(xxhash64(id, 'categorie'), 8) AS INT) + 1) AS categorie,
       -- prices from 5.00 to 199.99
       CAST(5 + pmod(xxhash64(id, 'prix'), 19500) / 100 AS DECIMAL(7,2)) AS prix_catalogue
FROM range(1, 501);

-- Table clients
CREATE OR REPLACE TABLE dbxlab.m01.clients AS
SELECT id AS client_id,
       -- 20% PRO customers
       IF(pmod(xxhash64(id, 'segment'), 10) < 2, 'PRO', 'PART') AS segment,
       date_add(DATE'2023-01-01', CAST(pmod(xxhash64(id, 'inscription'), 1400) AS INT)) AS date_inscription
FROM range(1, 200001);

-- Table ventes
CREATE OR REPLACE TABLE dbxlab.m01.ventes AS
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
  -- 100 million rows
  FROM range(100000000)
) v
JOIN dbxlab.m01.produits p ON v.produit_id = p.produit_id;

-- 5. Check the contents of the ventes table
SELECT COUNT(*) AS n, SUM(qte) AS qte, SUM(qte * prix_unit) AS brut,
       COUNT_IF(statut = 'VALIDEE') AS validees
FROM dbxlab.m01.ventes;
```

## Compute: preparing the cluster

Back to the [Preparing the cluster](#preparing-the-cluster) section.

- Choose the Runtime key and instance type from the results: the following blocks use `18.x-scala2.13` and `m5d.large`.

The commands:
```bash
# 1. List Runtime 18 and later versions (excluding ML, GPU, Photon, ARM and Beta)
databricks clusters spark-versions -p dbxlab -o json \
  | jq -r '[.versions[] | select((.name | test("^(1[89]|[2-9][0-9])(\\.[0-9]+)?\\b")) and (.name | test("ML|GPU|Photon|aarch64|Beta") | not))]
    | sort_by(.key) | reverse[]
    | "\(.key)  \(.name)"'

# 2. List the 5 smallest non-deprecated x86 instance types
databricks clusters list-node-types -p dbxlab -o json \
  | jq -r '[.node_types[] | select((.is_deprecated | not) and (.is_graviton | not))]
    | sort_by(.num_cores, .memory_mb)
    | .[0:5][]
    | "\(.category)  \(.node_type_id)  (\(.num_cores) vCPU, \(.memory_mb / 1024) Go RAM)"'
```

## Compute: Auto mode and ML Runtime

Back to the [Auto gives Standard, then Dedicated with an ML Runtime](#auto-gives-standard-then-dedicated-with-an-ml-runtime) section.

- The CLI waits for each cluster to reach the `RUNNING` state.
- Command #12 permanently deletes the second cluster: run it once you have noted its results.

The commands:
```bash
# 3. Create the configuration file for the first cluster
#    - kind CLASSIC_PREVIEW: required for is_single_node, use_ml_runtime and the AUTO access mode
#    - data_security_mode AUTO: Databricks chooses the access mode
#    - runtime_engine STANDARD: Photon disabled for now (the Lab "The same query, two engines" compares it)
#    - autotermination_minutes 10: the cluster stops after 10 minutes of inactivity
#    - custom_tags: classic compute is not covered by the usage policy, so tags are set on the cluster
cat > "dbxlab-m01.json" <<'EOF'
{
  "cluster_name": "dbxlab-m01",
  "spark_version": "18.x-scala2.13",
  "node_type_id": "m5d.large",
  "kind": "CLASSIC_PREVIEW",
  "is_single_node": true,
  "data_security_mode": "DATA_SECURITY_MODE_AUTO",
  "runtime_engine": "STANDARD",
  "autotermination_minutes": 10,
  "custom_tags": {"project": "dbxlab", "module": "m01"}
}
EOF

# 4. Create the cluster (the CLI waits for the RUNNING state)
export DBX_CLUSTER_1_ID=$(databricks clusters create --json @"dbxlab-m01.json" -p dbxlab -o json | jq -r '.cluster_id')

# 5. Check the variable
echo $DBX_CLUSTER_1_ID

# 6. Display the resolved access mode and the cluster configuration
databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json \
  | jq '{cluster_name, state, data_security_mode, runtime_engine, spark_version, use_ml_runtime}'
```

The commands:
```bash
# 7. Create the configuration file for the second cluster
#    use_ml_runtime true: same configuration with the ML Runtime (field reserved for kind CLASSIC_PREVIEW)
jq '.cluster_name = "dbxlab-m01-ml" | .use_ml_runtime = true' "dbxlab-m01.json" > "dbxlab-m01-ml.json"

# 8. Create the second cluster
export DBX_CLUSTER_2_ID=$(databricks clusters create --json @"dbxlab-m01-ml.json" -p dbxlab -o json | jq -r '.cluster_id')

# 9. Check the variable
echo $DBX_CLUSTER_2_ID

# 10. Display only the resolved access mode
databricks clusters get $DBX_CLUSTER_2_ID -p dbxlab -o json | jq '{cluster_name, data_security_mode}'

# 11. Display the configuration of the second cluster (expected: SINGLE_USER, i.e. Dedicated)
databricks clusters get $DBX_CLUSTER_2_ID -p dbxlab -o json \
  | jq '{cluster_name, state, data_security_mode, runtime_engine, spark_version, use_ml_runtime}'

# 12. Permanently delete the second cluster
databricks clusters permanent-delete $DBX_CLUSTER_2_ID -p dbxlab

# 13. Delete the variable
unset DBX_CLUSTER_2_ID
```

## Compute: test the serverless rejections

Back to the [What serverless rejects](#what-serverless-rejects) section.

- The same cell runs on three computes: serverless notebook, cluster in Standard mode, then in Dedicated mode.
- The switch to Dedicated mode is done in the Lab "The late error".

The Python code:
```python
# 14. RDD API: rejected on serverless
try:
    print(spark.sparkContext.parallelize([1, 2, 3]).count())
except Exception as e:
    print(type(e).__name__, str(e)[:300])

# 15. One of the six supported Spark properties
spark.conf.set("spark.sql.shuffle.partitions", "64")
print("shuffle.partitions =", spark.conf.get("spark.sql.shuffle.partitions"))

# 16. A common setting on classic clusters (rejected on serverless)
try:
    spark.conf.set("spark.sql.autoBroadcastJoinThreshold", "-1")
    print("autoBroadcastJoinThreshold =", spark.conf.get("spark.sql.autoBroadcastJoinThreshold"))
except Exception as e:
    print(type(e).__name__, str(e)[:300])

# 17. ANSI active by default: a division by zero raises an error instead of returning NULL
try:
    spark.sql("SELECT 1 / 0 AS r").show()
except Exception as e:
    print(type(e).__name__, str(e)[:300])
```

## Compute: serverless job

Back to the [A serverless job created without specifying a mode](#a-serverless-job-created-without-specifying-a-mode) section.

- The CLI waits for the run to finish.

The commands:
```bash
# 18. Read the current user's name
ME=$(databricks current-user me -p dbxlab -o json | jq -r .userName)

# 19. Create the test directory and notebook locally
mkdir -p "m01" && printf '# Databricks notebook source\nprint(spark.range(1000).count())\n' > "m01/m01_job.py"

# 20. Create the dbxlab directory in the workspace user directory
databricks workspace mkdirs "/Users/$ME/dbxlab" -p dbxlab

# 21. Import the file "m01_job.py" into the workspace
databricks workspace import "/Users/$ME/dbxlab/m01_job" --file "m01/m01_job.py" \
  --format SOURCE --language PYTHON --overwrite -p dbxlab

# 22. Create the job from the notebook
#     - no compute specified: the task runs on serverless
#     - no performance_target: the default mode applies
JOB_ID=$(databricks jobs create -p dbxlab -o json --json "{
  \"name\": \"dbxlab-m01-defaut\",
  \"tags\": {\"project\": \"dbxlab\", \"module\": \"m01\"},
  \"tasks\": [{\"task_key\": \"t1\", \"notebook_task\": {\"notebook_path\": \"/Users/$ME/dbxlab/m01_job\"}}]
}" | jq -r '.job_id')

# 23. Check the JOB_ID variable
echo $JOB_ID

# 24. Launch the job and get the run ID (the CLI waits for the run to finish)
RUN_ID=$(databricks jobs run-now $JOB_ID -p dbxlab -o json | jq -r '.run_id')

# 25. Check the RUN_ID variable
echo $RUN_ID

# 26. Display the applied performance mode and the final state of the run
databricks jobs get-run $RUN_ID -p dbxlab -o json | jq '{effective_performance_target, state: .state.result_state}'
```

## Engines: version used

Back to the [Which version is actually used](#which-version-is-actually-used) section.

- The same query runs on several computes: the `dbxlab-wh` warehouse, a serverless notebook and the `dbxlab-m01` cluster, without and then with Photon.

The SQL query:
```sql
-- 1. Read the Runtime version (or Databricks SQL) and the Spark version
--    current_version(): dbr_version is set on a Runtime, dbsql_version on a SQL warehouse
--    version(): Apache Spark version
SELECT current_version() AS version,
       version()         AS spark;
```

## Engines: without and with Photon

Back to the [The same query, two engines](#the-same-query-two-engines) section.

- Run the three blocks in order: measurement without Photon, switch of the cluster to Photon, then measurement with Photon.
- Restarting the cluster clears the notebook state: re-run the cell that imports `time` and defines `Q` before the second measurement.

The Python code to run in the notebook:
```python
import time

Q = """
SELECT m.region, p.categorie,
       SUM(v.qte * v.prix_unit * (1 - v.taux_remise)) AS ca_net,   -- net revenue
       COUNT(*) AS lignes
FROM dbxlab.m01.ventes v
JOIN dbxlab.m01.produits p ON v.produit_id = p.produit_id
JOIN dbxlab.m01.magasins m ON v.magasin_id = m.magasin_id
WHERE v.statut = 'VALIDEE'
GROUP BY m.region, p.categorie
"""

# Two runs of the same query, to see the effect of a second read
for run in (1, 2):
    t = time.time()
    spark.sql(Q).collect()
    print(f"run {run}: {time.time() - t:.1f} s")

# Physical plan of the query
spark.sql("EXPLAIN FORMATTED " + Q).show(truncate=False)
```

The commands:
```bash
# 2. Check the variable DBX_CLUSTER_1_ID
echo $DBX_CLUSTER_1_ID

# 3. Create the configuration file: same specification, runtime_engine set to PHOTON
#    (the API requires the value to be set explicitly)
databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json \
  | jq '{cluster_id, cluster_name, spark_version, node_type_id, kind, is_single_node, data_security_mode,
         autotermination_minutes, custom_tags, runtime_engine: "PHOTON"}' > "dbxlab-m01-photon.json"

# 4. Update the cluster (it restarts, and the CLI waits for the RUNNING state)
databricks clusters edit --json @"dbxlab-m01-photon.json" -p dbxlab

# 5. Check the cluster state and the engine used
databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json | jq '{state, runtime_engine}'
```

The Python code to run in the notebook:
```python
# Same query, same cluster, with Photon
for run in (1, 2):
    t = time.time()
    spark.sql(Q).collect()
    print(f"run {run}: {time.time() - t:.1f} s")

# Photon operators appear in the plan
spark.sql("EXPLAIN FORMATTED " + Q).show(truncate=False)
```

## Engines: Photon stepping back

Back to the [Photon stepping back](#photon-stepping-back).

The Python code to run in the notebook:
```python
from pyspark.sql.types import DoubleType

# Python UDF that computes the net amount
spark.udf.register("net_py", lambda q, p, r: float(q) * float(p) * (1 - float(r)), DoubleType())

# Same query, with the UDF in place of the SQL expression
Q_UDF = Q.replace("SUM(v.qte * v.prix_unit * (1 - v.taux_remise))",
                  "SUM(net_py(v.qte, v.prix_unit, v.taux_remise))")

t = time.time()
spark.sql(Q_UDF).collect()
print(f"with UDF: {time.time() - t:.1f} s")

# Find the operator in the plan that is no longer Photon
spark.sql("EXPLAIN FORMATTED " + Q_UDF).show(truncate=False)
```

## Engines: the late error

Back to the [The late error](#the-late-error).

- The bash commands switch the cluster to dedicated mode; it restarts.
- The Python code then runs on this cluster, then on a serverless notebook.

The commands:
```bash
# 6. Check the variable DBX_CLUSTER_1_ID
echo $DBX_CLUSTER_1_ID

# 7. Create the configuration file: dedicated mode, assigned to the Lab user
#    (dedicated mode runs Spark Classic)
jq --arg user "$DBXLAB_USER_MAIL" \
  '.data_security_mode = "DATA_SECURITY_MODE_DEDICATED" | .single_user_name = $user' \
  "dbxlab-m01-photon.json" > "dbxlab-m01-dedicated.json"

# 8. Update the cluster (it restarts, and the CLI waits for the RUNNING state)
databricks clusters edit --json @"dbxlab-m01-dedicated.json" -p dbxlab

# 9. Check the cluster state, the engine and the access mode
databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json | jq '{state, runtime_engine, data_security_mode}'
```

The Python code to run in the notebook:
```python
# 10. A nonexistent column: at what point does the error arise?
try:
    df = spark.table("dbxlab.m01.ventes").select("colonne_absente")
    print("select: no error yet")
    # In Spark Connect, schema access triggers analysis
    df.columns
except Exception as e:
    print(type(e).__name__, str(e)[:200])

# 11. A temporary view resolved by its name at execution time
spark.range(3).createOrReplaceTempView("v_m01")
df = spark.table("v_m01")
# Replace the view after building df
spark.range(10).createOrReplaceTempView("v_m01")
# Spark Connect: 10; Spark Classic: 3
print("count =", df.count())
```

## Engines: Zstd codec

Back to the [Zstd by default](#zstd-by-default).

- Run the queries one by one to see each history.

The SQL queries:
```sql
-- 12. Create the codec_demo table without specifying a codec
CREATE OR REPLACE TABLE dbxlab.m01.codec_demo AS SELECT * FROM dbxlab.m01.magasins;

-- 13. Read the delta.parquet.compression.codec property (zstd expected)
SHOW TBLPROPERTIES dbxlab.m01.codec_demo ('delta.parquet.compression.codec');

-- 14. Set the codec to SNAPPY
ALTER TABLE dbxlab.m01.codec_demo SET TBLPROPERTIES ('delta.parquet.compression.codec' = 'SNAPPY');

-- 15. Read the history: SET TBLPROPERTIES alone rewrites no file
DESCRIBE HISTORY dbxlab.m01.codec_demo;

-- 16. Rewrite the files with the new codec
OPTIMIZE dbxlab.m01.codec_demo FULL;

-- 17. Read the history again after the rewrite
DESCRIBE HISTORY dbxlab.m01.codec_demo;
```

## FinOps: module cost

Back to the [What the module cost, at list price](#what-the-module-cost-at-list-price).

- Run the query at least one day after the other Labs, since billing usually arrives within 12 hours.

The SQL query:
```sql
-- 1. Cost at list price per day, module and product, over the last four days
SELECT coalesce(u.custom_tags['project'], '(sans tag project)') AS project,
       u.usage_date,
       -- spend with no module tag remains visible
       coalesce(u.custom_tags['module'], '(sans tag module)') AS module,
       u.billing_origin_product,
       u.sku_name,
       u.usage_metadata.cluster_id   AS cluster_id,
       u.usage_metadata.warehouse_id AS warehouse_id,
       round(sum(u.usage_quantity), 3)                         AS quantite,
       any_value(u.usage_unit)                                 AS unite,
       round(sum(u.usage_quantity * p.pricing.default), 2)     AS montant_catalogue,
       any_value(p.currency_code)                              AS devise,
       to_json(u.custom_tags)                                  AS custom_tags
FROM system.billing.usage u
LEFT JOIN system.billing.list_prices p
  ON  u.sku_name   = p.sku_name
  AND u.cloud      = p.cloud
  AND u.usage_unit = p.usage_unit
  -- price in effect at the time of consumption
  AND u.usage_end_time >= p.price_start_time
  AND (p.price_end_time IS NULL OR u.usage_end_time < p.price_end_time)
WHERE u.usage_date >= current_date() - INTERVAL 3 DAYS
  AND u.custom_tags['project'] = 'dbxlab'
GROUP BY ALL
ORDER BY u.usage_date DESC, montant_catalogue DESC;
```

## FinOps: queries and compute

Back to the [Who ran what, on which compute](#who-ran-what-on-which-compute).

The SQL query:
```sql
-- 2. The 20 longest queries of the current user over two days
SELECT start_time,
       compute.warehouse_id                  AS warehouse_id,
       query_source,
       round(total_duration_ms / 1000, 1)    AS duree_s,
       -- <REDACTED> unless you are an account admin or a member of databricks_pii_access
       left(statement_text, 80)              AS debut_requete,
       query_tags
FROM system.query.history
WHERE executed_by = current_user()
  AND start_time >= current_timestamp() - INTERVAL 2 DAYS
ORDER BY total_duration_ms DESC
LIMIT 20;
```

## FinOps: finding your traces

Back to the [Finding your own traces](#finding-your-own-traces).

The SQL query:
```sql
-- 3. The last ten Unity Catalog actions of the current user on dbxlab objects
SELECT event_time, action_name,
       request_params,
       response.status_code AS statut
FROM system.access.audit
WHERE user_identity.email = current_user()
  AND service_name = 'unityCatalog'
  AND event_date >= current_date() - INTERVAL 7 DAYS
  AND to_json(request_params) LIKE '%dbxlab%'
ORDER BY event_time DESC
LIMIT 10;
```
