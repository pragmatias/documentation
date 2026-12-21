---
Categories : ["Databricks"]
Tags : ["Databricks"]
series : ["Databricks 2026"]
series_order : 6
title : "Databricks 2026 : The essentials - Module 05 - Analytics, BI and Apps"
date : 2027-01-18
draft : false
toc: true
---

We will review the changes in analytics, BI, and applications on the [Databricks](https://www.databricks.com/) platform at the end of 2026. This module covers SQL warehouses and the SQL language, dashboards and Genie Agents, and Databricks Apps.

<!--more-->
This module n°05 relies on a Premium workspace on AWS and offers Labs you can reproduce on your own.

_Note n°1: These articles do not aim to be exhaustive; they focus on what I find most interesting._
_Note n°2: The information reflects the state of the Databricks platform at the end of November 2026._

# Introduction

A few names changed in 2026, without the features changing:
- Databricks One, the simplified interface for business users, became Genie, then Genie One
- Genie Spaces became Genie Agents.

The module follows this plan:
- [**SQL engines**](#sql-engines-warehouses-editor-and-alerts-lakehousert-sql-language): SQL warehouses, editor and alerts, Lakehouse//RT, SQL language
- [**Conversational analytics and BI**](#conversational-analytics-and-bi-dashboards-genie-agents-genie-one-genie-ontology): AI/BI dashboards, Genie Agents, Genie One and Genie Ontology
- [**Operational applications**](#operational-applications-databricks-apps): Databricks Apps

At the end of the article, an [appendix](#appendix-commands-by-section) groups the commands, queries, and code of the Labs, so you can copy them more easily.

The essentials of this module (statuses at the end of November 2026, examples run in November 2026):
- Query tags and the `system.query.history` system table are GA. The cost of a shared warehouse is charged to teams, with a delay: rows usually arrive within the hour.
- Lakehouse//RT, the low-latency SQL warehouse, is in Beta. It runs only `SELECT` and CTAS statements, and supports neither Genie nor job tasks.
- A dashboard is a JSON document, which can be read and copied through the API. Once published, it runs its readers' queries by default with the data permissions of its editor.
- Chatting with a Genie Agent requires two permissions: `CAN VIEW` or `CAN RUN` on the agent, and `SELECT` on the data. No permission on the warehouse is required.
- Genie One is GA for chat, documents, memory, and file uploads, but web search, code execution, and artifacts remain in Beta. Genie Ontology is GA and enabled by default.
- The Lab asks 8 fixed questions, 3 times each, to two agents: one on the raw tables, the other with a metric view, comments, and an instruction. The first gives 13 correct answers out of 24. The second gives 24 out of 24.
- A Databricks App creates no resources: it uses the ones you declare for it, with the permissions granted to its service principal.

# Lab: module initialization

## The series SQL warehouse

_Required permissions: user allowed to modify the warehouse._

The module reuses the `dbxlab-wh` warehouse. Only its `module` tag changes: it becomes `m05`, so that the warehouse's consumption is charged to this module. 
The `project` tag is kept.

The commands:
```bash
# 1. Define the tag to set
TAG_KEY="module"
TAG_VALUE="m05"

# 2. Get the warehouse ID
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 3. Build the tag list: existing tags, without the old value of the key, then the new value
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
CREATE SCHEMA IF NOT EXISTS dbxlab.m05 COMMENT 'dbxlab - module m05';
```

## Creating the dataset

The dataset has four tables: `magasins` (40 rows), `produits` (500), `clients` (200,000) and `ventes` (10 million). 

The SQL queries:
```sql
-- 8. Create the dataset
-- Table magasins
CREATE OR REPLACE TABLE dbxlab.m05.magasins AS
SELECT CAST(id AS INT) AS magasin_id,
       concat('Ville-', lpad(CAST(id AS STRING), 2, '0')) AS ville,
       element_at(array('IDF', 'Nord', 'Est', 'Ouest', 'Sud'),
                  -- deterministic draw of the region
                  CAST(pmod(xxhash64(id, 'region'), 5) AS INT) + 1) AS region
FROM range(1, 41);

-- Table produits
CREATE OR REPLACE TABLE dbxlab.m05.produits AS
SELECT CAST(id AS INT) AS produit_id,
       concat('Produit-', lpad(CAST(id AS STRING), 3, '0')) AS libelle,
       element_at(array('Alimentaire', 'Boissons', 'Hygiène', 'Maison',
                        'Jardin', 'Textile', 'Jouets', 'High-tech'),
                  CAST(pmod(xxhash64(id, 'categorie'), 8) AS INT) + 1) AS categorie,
       -- price from 5.00 to 199.99
       CAST(5 + pmod(xxhash64(id, 'prix'), 19500) / 100 AS DECIMAL(7,2)) AS prix_catalogue
FROM range(1, 501);

-- Table clients
CREATE OR REPLACE TABLE dbxlab.m05.clients AS
SELECT id AS client_id,
       -- 20% PRO customers
       IF(pmod(xxhash64(id, 'segment'), 10) < 2, 'PRO', 'PART') AS segment,
       date_add(DATE'2023-01-01', CAST(pmod(xxhash64(id, 'inscription'), 1400) AS INT)) AS date_inscription
FROM range(1, 200001);

-- Table ventes
CREATE OR REPLACE TABLE dbxlab.m05.ventes AS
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
JOIN dbxlab.m05.produits p ON v.produit_id = p.produit_id;
```

## Copies without comments, made before any comment

A column comment is visible to any agent that reads the table. The module's two agents therefore cannot read the same tables: the "raw" agent reads copies, made **before** commenting the original tables.

The SQL queries:
```sql
-- 9. Create the raw copies of the four tables, before any comment
CREATE TABLE dbxlab.m05.brut_ventes   AS SELECT * FROM dbxlab.m05.ventes;
CREATE TABLE dbxlab.m05.brut_clients  AS SELECT * FROM dbxlab.m05.clients;
CREATE TABLE dbxlab.m05.brut_magasins AS SELECT * FROM dbxlab.m05.magasins;
CREATE TABLE dbxlab.m05.brut_produits AS SELECT * FROM dbxlab.m05.produits;
```

## Business definitions

The same definitions appear in the column comments, in the metric view, and in the semantic agent's instruction:
- the **net revenue** is the sum of `qte × prix_unit × (1 − taux_remise)` over `VALIDEE` sales
- the **average basket** is this net revenue divided by the number of `VALIDEE` sales
- the **active customers** are the distinct customers who have at least one `VALIDEE` sale over the period

Nothing in the name of the `statut` column says that a returned sale is removed from net revenue. That is the knowledge the semantic layer provides.

The SQL queries:
```sql
-- 10. Comment the statut column of the ventes table
ALTER TABLE dbxlab.m05.ventes ALTER COLUMN statut COMMENT
  'VALIDEE : vente conservée. RETOURNEE : article rendu et remboursé. ANNULEE : vente annulée avant encaissement. Seules les ventes VALIDEE entrent dans le chiffre d''affaires.';

-- 11. Comment the taux_remise column of the ventes table
ALTER TABLE dbxlab.m05.ventes ALTER COLUMN taux_remise COMMENT 'Taux de remise appliqué à la vente, entre 0 et 0,20 (0,10 = 10 %).';

-- 12. Comment the prix_unit column of the ventes table
ALTER TABLE dbxlab.m05.ventes ALTER COLUMN prix_unit COMMENT 'Prix unitaire avant remise, en euros.';

-- 13. Comment the qte column of the ventes table
ALTER TABLE dbxlab.m05.ventes ALTER COLUMN qte COMMENT 'Quantité vendue.';

-- 14. Comment the segment column of the clients table
ALTER TABLE dbxlab.m05.clients ALTER COLUMN segment COMMENT 'PART : particulier. PRO : professionnel.';

-- 15. Comment the region column of the magasins table
ALTER TABLE dbxlab.m05.magasins ALTER COLUMN region COMMENT 'Région commerciale du magasin.';

-- 16. Describe the ventes table (expected: the comments are present)
DESCRIBE TABLE dbxlab.m05.ventes;
```

Output of query #16:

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

The description of the `brut_ventes` table:
```sql
-- 17. Describe the brut_ventes table (expected: no comments)
DESCRIBE TABLE dbxlab.m05.brut_ventes;
```

Output of query #17:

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

Reading the result:
- **The comments are set**: the four commented columns of `ventes` show their definition, including the rule on `statut`.
- **The copy inherited nothing**: `brut_ventes` was created before the `ALTER TABLE` statements, and all its columns have a `null` comment.

## The semantic agent's metric view

The metric view `ventes_mv` expresses the business definitions as measures:
- it follows the `version: 1.1` specification and joins `ventes` to `magasins` and `produits`, in a star schema;
- the measures `ca_net`, `nb_ventes` and `clients_actifs` keep only `VALIDEE` sales, through the `FILTER (WHERE …)` clause;
- the average basket reuses the first two measures through `MEASURE()`.

The SQL queries:
```sql
-- 18. Create the metric view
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

-- 19. Read the net revenue and the average basket for the first three months
SELECT mois, MEASURE(ca_net) AS ca_net, MEASURE(panier_moyen) AS panier_moyen
FROM dbxlab.m05.ventes_mv GROUP BY ALL ORDER BY mois LIMIT 3;
```

Output of query #19:

| mois                     | ca_net         | panier_moyen  |
| ------------------------ | -------------- | ------------- |
| 2025-01-01T00:00:00.000Z | 124722264.2070 | 292.242234720 |
| 2025-02-01T00:00:00.000Z | 112155535.4145 | 291.325186019 |
| 2025-03-01T00:00:00.000Z | 124251449.5295 | 292.127461376 |


## The module folders and variables

The following variables are used by the next Labs:
- `DBXLAB_WORKSPACE_URL`, for the reader's calls to the REST APIs
- `DBXLAB_WORKSPACE_ID`, for the address of the Genie One MCP server
- `DBXLAB_ACCOUNT_ID`, for granting permissions on the service principal
- `DBXLAB_WAREHOUSE_ID`, to designate the warehouse in the reader's queries.

The commands:
```bash
# 20. Create the local module folder and move into it
mkdir -p m05 && cd m05

# 21. Create the module folder in the shared workspace
databricks workspace mkdirs /Workspace/Shared/dbxlab/m05 -p dbxlab

# 22. Get the workspace URL and ID, then the account ID
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
export DBXLAB_WORKSPACE_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.workspace_id.value')
export DBXLAB_ACCOUNT_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.account_id.value')

# 23. Get the ID of the dbxlab-wh warehouse
export DBXLAB_WAREHOUSE_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')
```

## The module reader

The reader is the service principal `dbxlab-m05-sp`. It receives an OAuth secret valid for 5 days and the `CAN_USE` permission on `dbxlab-wh`. The administrator also grants themselves the Manager and User roles on this service principal.

Two shell functions serve the whole module:
- `reader_token` gets a one-hour token for the reader;
- `reader_sql` runs a query on behalf of the reader and displays only the state, the rows, and the error.

The token is valid for one hour only: rerun `reader_token` when a `reader_sql` call is refused because the token has expired.

Creating the service principal:
```bash
# 24. Create the service principal dbxlab-m05-sp
# (id: internal identifier of the service principal, applicationId: OAuth client identifier)
databricks service-principals create --display-name dbxlab-m05-sp -p dbxlab -o json \
  | jq '{id, applicationId, displayName}'
```

Output of command #24:
```console
$ databricks service-principals create --display-name dbxlab-m05-sp -p dbxlab -o json \
>   | jq '{id, applicationId, displayName}'
{
  "id": "75339554673567",
  "applicationId": "b212b324-c3bc-4068-a7b8-2b7e75450234",
  "displayName": "dbxlab-m05-sp"
}
```

Retrieving and checking the `applicationId`:
```bash
# 25. Get the OAuth client identifier (applicationId)
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m05-sp'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 26. Check the variable (a length of 4 signals a null value)
echo "length: ${#SP_CLIENT_APP_ID}"
```

Output of command #26:
```console
$ echo "length: ${#SP_CLIENT_APP_ID}"
length: 36
```

Retrieving and checking the internal identifier:
```bash
# 27. Get the internal identifier of the service principal (id)
export SP_CLIENT_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m05-sp'" \
  -o json -p dbxlab | jq -r '.[0] | .id')

# 28. Check the variable (a length of 4 signals a null value)
echo "length: ${#SP_CLIENT_ID}"
```

Output of command #28:
```console
$ echo "length: ${#SP_CLIENT_ID}"
length: 14
```

Creating the secret, kept in `SP_CLIENT_SECRET`, then checking it:
```bash
# 29. Create an OAuth secret valid for 5 days and retrieve it
export SP_CLIENT_SECRET=$(databricks service-principal-secrets-proxy create "$SP_CLIENT_ID" \
  --lifetime "432000s" -o json --profile dbxlab | jq -r '.secret')

# 30. Check the variable (a length of 4 signals a null value)
echo "length: ${#SP_CLIENT_SECRET}"
```

Output of command #30:
```console
$ echo "length: ${#SP_CLIENT_SECRET}"
length: 36
```

Preparing the current user's roles, then applying them:
```bash
# 31. Prepare the current user's roles on the service principal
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

# 32. Apply the roles to the service principal
databricks api put /api/2.0/preview/accounts/access-control/rule-sets --json @rs.json -p dbxlab
```

Output of command #32:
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

Starting the warehouse, then granting the `CAN_USE` permission to the service principal:
```bash
# 33. Start the warehouse (it must be running for the permission update to work)
databricks warehouses start $DBXLAB_WAREHOUSE_ID -p dbxlab

# 34. Grant the service principal the permission to use the warehouse
databricks permissions update warehouses "$DBXLAB_WAREHOUSE_ID" -p dbxlab --json \
  '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'
```

Output of command #34:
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

Stopping the warehouse, defining the two functions, and the reader's first query:
```bash
# 35. Stop the warehouse
databricks warehouses stop $DBXLAB_WAREHOUSE_ID -p dbxlab

# 36. Define the function that gets a one-hour M2M token, kept in the shell
reader_token() {
  export SP_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
    -d grant_type=client_credentials -d scope=all-apis | jq -r .access_token)
}

# 37. Define the function that runs a SQL query on behalf of the reader
reader_sql() {
  jq -n --arg wh "$DBXLAB_WAREHOUSE_ID" --arg s "$1" '{warehouse_id: $wh, statement: $s, wait_timeout: "30s"}' \
  | curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
      -H "Content-Type: application/json" -d @- \
  | jq '{state: .status.state, rows: .result.data_array, error: .status.error.message}'
}

# 38. Get a token, then run a query on behalf of the reader (expected: the applicationId, not the administrator's address)
reader_token && reader_sql "SELECT current_user()"
```

Output of command #38:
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

Reading the result:
- **Two identifiers for one identity**: the `id` (14 characters) identifies the service principal in the workspace, and the `applicationId` (36 characters) serves as the OAuth client identifier and as the name in permissions.
- **The reader is indeed the service principal**: `current_user()` returns its `applicationId`, not the administrator's address.

# SQL engines: warehouses, editor and alerts, Lakehouse//RT, SQL language

## Overview

**The SQL warehouse is the analyst's compute**:
- In 2026, its changes focus mainly on observability, cost attribution, and protecting a shared warehouse. 
- The following table gives the status of some features at the end of November 2026:

| Feature                                                         | Status at the end of November 2026 |
| --------------------------------------------------------------- | -------------------------- |
| Databricks SQL alerts                                           | GA                         |
| warehouse activity details                                      | GA                         |
| system table `system.query.history`                             | GA                         |
| query tags                                                      | GA                         |
| warehouse-level timeout                                         | GA                         |
| 5X-Large size (512 workers)                                     | Public Preview             |
| Lakehouse//RT                                                   | Beta                       |
| row filters, column masks, and ABAC policies on Lakehouse//RT   | Beta                       |

**A tag set on the session**:
- `SET QUERY_TAGS['team'] = 'marketing'` tags the session's following queries, until the tag is changed or removed. 
- The tags appear in the `query_tags` column of `system.query.history`. 
- They are filled in for SQL warehouses, Lakehouse//RT, and serverless compute for notebooks and jobs, and for no other type of compute. 
- A query carries at most 20 tags, and a session at most 10 KB of tags ([official documentation](https://docs.databricks.com/aws/en/sql/user/queries/query-tags)). 
- History rows usually arrive within the hour.

**A time limit at three levels.** 
- The `STATEMENT_TIMEOUT` parameter is set to 172,800 seconds by default, or 2 days. 
- It can be set at the session, warehouse, and workspace levels, and the first value defined in that order applies ([official documentation](https://docs.databricks.com/aws/en/sql/language-manual/parameters/statement_timeout)). 
- The warehouse-level setting goes through the `statement_timeout` field of the API, the SDKs, Terraform, or bundles. Changing it restarts the warehouse.

**Lakehouse//RT, a warehouse for low latency:** (This module does not test it)
- It is a serverless SQL warehouse type, for low-latency, high-concurrency reads on Unity Catalog tables. 
- It is in Beta and is enabled in two steps: the Databricks account team opens it on the account, then a workspace admin enables it on the `Previews` page. 
- Its main limits are the following ([official documentation](https://docs.databricks.com/aws/en/compute/sql-warehouse/real-time)):
    - **Queries**: it runs only `SELECT` and `CREATE TABLE AS SELECT` (CTAS) statements, in ANSI mode, which cannot be turned off
    - **Tools**: it does not support Genie, including Genie Agents, or job tasks
    - **Tables**: it rejects tables on default storage, external tables, Hive, federated, shared, or temporary tables, and file tables (CSV, JSON, Parquet…). System tables are supported
    - **Permissions**: since November 2026, it reads tables protected by row filters, column masks, or ABAC policies, in Beta, but it neither creates nor modifies any policy
    - **Duration**: a query is limited to 2 minutes, and its timeout is 1 minute by default
    - **Connection**: it accepts only the Statement Execution API. The JDBC driver must be version 3.4.5 or later, and only the Databricks open source ODBC driver is supported.

**The SQL language gains functions**:
- The following functions are GA at the end of November 2026:
    - Unity Catalog Scala and Java UDFs
    - Unity Catalog Python UDTFs, on Runtime 18
    - Unity Catalog scalar and batch Python UDFs, on all supported compute types
        - A Unity Catalog Python UDF runs on a serverless or pro SQL warehouse, or on a cluster on Runtime 13.3 LTS or later.
    - The function `time_bucket(bucketSize, ts [, origin])` returns the start of the fixed-width interval that contains a timestamp. 
        - It is used to aggregate a time series into slices, for example of 15 minutes. 
        - It is available in Databricks SQL and on Runtime 19 or later ([official documentation](https://docs.databricks.com/aws/en/sql/language-manual/functions/time_bucket)).
    - Recursive CTEs, pipe syntax, SQL scripting, and stored procedures.

**Use case n°1**: Three teams (marketing, finance, and supply chain) share the same serverless warehouse. Each one sets its query tag in its connections, and a monthly query on `system.query.history` charges query duration to each team. A warehouse-level timeout protects the warehouse from a Cartesian join.
- **Pros**: a single warehouse to size and monitor, and per-team cost attribution without a dedicated warehouse.
- **Cons**: a client that forgets the tag makes the attribution incomplete, history arrives with a delay of about one hour, and changing the warehouse timeout restarts the warehouse.

**Use case n°2**: A dashboard is viewed by a thousand people at 9 a.m. The need, short reads and high concurrency, matches Lakehouse//RT.
- **Pros**: a warehouse designed for low latency and concurrency, which accepts dashboards.
- **Cons**: the product is in Beta, is enabled by the account team, and limits queries to 2 minutes and to certain table types. A well-sized classic serverless warehouse remains the reference at the end of November 2026.

## Points of attention

**Attribution depends on client discipline**: A query tag is set in the session: a BI tool or a script that does not set it remains anonymous. The history table arrives with a delay of about one hour: it is used to attribute costs after the fact.

**Changing the timeout restarts the warehouse**: The setting is GA, but it only goes through the API, the SDKs, Terraform, or bundles. The warehouse restarts automatically after each change: plan the change like any other restart.

**A Python UDF ties the query to the warehouse type**: A view that calls a Python UDF stops working for a reader who goes through a classic SQL warehouse.

## Lab

### Finding your queries by tag

**Procedure**: two query tags are set on the SQL editor session, then three queries read the `ventes_mv` metric view. An hour later, `system.query.history` is filtered on the `team` tag, to find these queries and their duration.

Required permissions: only admins can access `system.query.history`. The text of queries (`statement_text`) is readable in full only by an account admin or a member of the `databricks_pii_access` group. For others, it displays `<REDACTED>`.

Setting the query tags on the session:
```sql
-- 1. Set the team and module query tags on the current session
SET QUERY_TAGS['team'] = 'dbxlab', QUERY_TAGS['module'] = 'm05';
```

Output of query #1:

| key    | value  |
| ------ | ------ |
| team   | dbxlab |
| module | m05    |

Reading the net revenue by region:
```sql
-- 2. Read the net revenue by region from the metric view
SELECT region, MEASURE(ca_net) FROM dbxlab.m05.ventes_mv GROUP BY ALL;
```

Output of query #2:

| region | measure(ca_net) |
| ------ | --------------- |
| Nord   | 402967148.1975  |
| Sud    | 669555299.6595  |
| IDF    | 469617791.0500  |
| Ouest  | 804870607.7290  |
| Est    | 335340764.6045  |

Reading the average basket by category:
```sql
-- 3. Read the average basket by category from the metric view
SELECT categorie, MEASURE(panier_moyen) FROM dbxlab.m05.ventes_mv GROUP BY ALL;
```

Output of query #3:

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

Reading the number of active customers:
```sql
-- 4. Read the number of active customers from the metric view
SELECT MEASURE(clients_actifs) FROM dbxlab.m05.ventes_mv;
```

Output of query #4:

| measure(clients_actifs) |
| ----------------------- |
| 200000                  |


An hour later, the list of queries that carry the tag `team = dbxlab`:
```sql
-- 5. List the history queries that carry the tag team = dbxlab (expected: queries #2 to #4)
SELECT statement_id, execution_status, total_duration_ms, query_tags, statement_text
FROM system.query.history
WHERE query_tags['team'] = 'dbxlab' ORDER BY start_time;
```

Output of query #5:

|statement_id|execution_status|total_duration_ms|query_tags|statement_text|
|---|---|---|---|---|
|01f1e9ca-ee58-1fcd-a97f-c08e84bc4623|FINISHED|6858|{"module":"m05","team":"dbxlab"}|SELECT region, MEASURE(ca_net) FROM dbxlab.m05.ventes_mv GROUP BY ALL|
|01f1e9ca-ee58-1fce-beaf-47beebb5b8c5|FINISHED|1646|{"module":"m05","team":"dbxlab"}|SELECT categorie, MEASURE(panier_moyen) FROM dbxlab.m05.ventes_mv GROUP BY ALL|
|01f1e9ca-ee58-1fce-a181-ffbb2018398c|FINISHED|1010|{"module":"m05","team":"dbxlab"}|SELECT MEASURE(clients_actifs) FROM dbxlab.m05.ventes_mv|

Counting these queries:
```sql
-- 6. Count the history queries that carry the tag team = dbxlab
SELECT COUNT(*) FROM system.query.history
WHERE MAP_CONTAINS_KEY(query_tags, 'team') AND query_tags['team'] = 'dbxlab';
```

Output of query #6:

|count(1)|
|---|
|3|

Reading the result:
- **The tags are set on the session**: query #1 returns the two key-value pairs. They apply to the following queries in the session.
- **The three queries are found by their tag**: query #5 returns queries #2 to #4, with their two tags in the `query_tags` column, their duration, and their text. Query #6 counts 3 of them.
- **The `SET` is not counted**: query #1, which sets the tags, does not appear in the result.
- **Duration is attributed per team**: summing `total_duration_ms` by value of `query_tags['team']` gives each team's share of the usage of a shared SQL warehouse.

### Cutting off a query that runs too long

**Approach**: the time limit is set on the session, at 5 seconds, so as not to restart the shared SQL warehouse. A self-join on `samples.tpch.lineitem` exceeds this limit, then the session goes back to the system default value.

The 5-second limit on the session, then the query that exceeds it:
```sql
-- 7. Limit the duration of queries in the current session to 5 seconds
SET STATEMENT_TIMEOUT = 5;

-- 8. Run a query that takes more than 5 seconds
SELECT COUNT(*) FROM samples.tpch.lineitem a
JOIN samples.tpch.lineitem b ON a.l_partkey = b.l_partkey;
```

Output of query #8:
```text
Statement has timed out after 5 seconds.
```

Resetting the session to the system default value:
```sql
-- 9. Reset the session limit to the system default value (172,800 seconds)
SET STATEMENT_TIMEOUT = 172800;
```

Reading the result:
- **The query is cut off at the session limit**: the message cites the 5-second duration. The setting applies only to this session, without touching the shared SQL warehouse.
- **The session value takes precedence**: as long as it is set, it overrides those of the SQL warehouse and the workspace. 

> [!Note]
> The cut-off query is recorded in `system.query.history`, usually within the hour. The `execution_status` column takes one of the values `FINISHED`, `FAILED`, or `CANCELED`.

### A Python UDF governed like a table

**Approach**: a Unity Catalog Python UDF is created, then called on the SQL warehouse `dbxlab-wh`. The reader receives `USE CATALOG` and `USE SCHEMA`, then calls the function, first without the `EXECUTE` privilege, then with it.

Creating the Python function, then its first call:
```sql
-- 10. Create the Python function
CREATE FUNCTION dbxlab.m05.calculate_bmi(weight_kg DOUBLE, height_m DOUBLE)
RETURNS DOUBLE
LANGUAGE PYTHON
AS $$
return weight_kg / (height_m ** 2)
$$;

-- 11. Call the Python function
SELECT h, w, dbxlab.m05.calculate_bmi(w, h) AS bmi
FROM VALUES (1.75, 70.0), (1.62, 55.0) AS t(h, w);
```

Output of query #11:

| h    | w    | bmi                |
| ---- | ---- | ------------------ |
| 1.75 | 70.0 | 22.857142857142858 |
| 1.62 | 55.0 | 20.957171162932475 |

The reader's `USE CATALOG` and `USE SCHEMA` privileges (replace `<application-id>` with the value of the `SP_CLIENT_APP_ID` variable):
```sql
-- 12. Grant the service principal the USE CATALOG privilege on the catalog
GRANT USE CATALOG ON CATALOG dbxlab TO `<application-id>`;

-- 13. Grant the service principal the USE SCHEMA privilege on the schema
GRANT USE SCHEMA ON SCHEMA dbxlab.m05 TO `<application-id>`;
```

The command:
```bash
# 14. Call the function as the reader (expected: a refusal, for lack of privilege on the function)
reader_sql "SELECT dbxlab.m05.calculate_bmi(70.0, 1.75)"
```

Output of command #14:
```console
$ reader_sql "SELECT dbxlab.m05.calculate_bmi(70.0, 1.75)"
{
  "state": "FAILED",
  "rows": null,
  "error": "[INSUFFICIENT_PERMISSIONS] Insufficient privileges:\nPrincipal 'dbxlab-m05-sp' does not have EXECUTE on Routine or Model 'dbxlab.m05.calculate_bmi'. SQLSTATE: 42501; line 1 pos 7"
}
```

The SQL query:
```sql
-- 15. Grant the service principal the EXECUTE privilege on the function
GRANT EXECUTE ON FUNCTION dbxlab.m05.calculate_bmi TO `<application-id>`;
```

The command:
```bash
# 16. Call the function again as the reader (expected: about 22.86)
reader_sql "SELECT dbxlab.m05.calculate_bmi(70.0, 1.75)"
```

Output of command #16:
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

Reading the result:
- **The function is governed like a table**: `USE CATALOG` and `USE SCHEMA` are not enough. Without `EXECUTE`, the call fails with `INSUFFICIENT_PERMISSIONS`, and the message names the missing privilege and the function.
- **A single `GRANT` unblocks the call**: after query #15, the reader gets the same value as the administrator in query #11. The Statement Execution API returns it as a string.

### Aggregating by 15-minute bucket

**Approach**: `time_bucket` is applied to a single timestamp, then to six timestamps chosen at the boundaries of the 15-minute buckets, to see which bucket each boundary falls into.

The bucket of a single timestamp:
```sql
-- 17. Compute the 15-minute bucket of a timestamp
SELECT time_bucket(INTERVAL '15' MINUTE, TIMESTAMP '2024-01-01 11:27:00') AS bucket;
```

Output of query #17:

| bucket                   |
| ------------------------ |
| 2024-01-01T11:15:00.000Z |

Counting the six timestamps per bucket:
```sql
-- 18. Count six timestamps per 15-minute bucket
SELECT time_bucket(INTERVAL '15' MINUTE, ts) AS bucket, COUNT(*) AS n
FROM VALUES (TIMESTAMP '2024-01-01 11:02:00'), (TIMESTAMP '2024-01-01 11:14:59'),
            (TIMESTAMP '2024-01-01 11:15:00'), (TIMESTAMP '2024-01-01 11:27:00'),
            (TIMESTAMP '2024-01-01 11:29:59'), (TIMESTAMP '2024-01-01 11:30:00') AS t(ts)
GROUP BY ALL ORDER BY bucket;
```

Output of query #18:

| bucket                   | n   |
| ------------------------ | --- |
| 2024-01-01T11:00:00.000Z | 2   |
| 2024-01-01T11:15:00.000Z | 3   |
| 2024-01-01T11:30:00.000Z | 1   |

Reading the result:
- **The function returns the start of the bucket**: 11:27 falls in the bucket that starts at 11:15.
- **The start boundary belongs to its bucket, the end boundary to the next one**: 11:14:59 stays in the 11:00 bucket, while 11:15:00 and 11:30:00 each open a new bucket.
- **The buckets are aligned on an origin**: without a third argument, the origin is `1970-01-01 00:00:00`, so the 15-minute buckets start at :00, :15, :30, and :45.

# Conversational analytics and BI: dashboards, Genie Agents, Genie One, Genie Ontology

## Overview

**Two layers for Genie**: 
- Genie Agents are spaces organized by domain, configured by the data team: data, metrics, business rules, and verified answers. They feed Genie One, the interface for business users ([official documentation](https://docs.databricks.com/aws/en/genie/)). 
- The data team builds the agent, and business users converse with Genie One or directly with the agent.

The following table gives the status of some Genie features at the end of November 2026:

| Feature                                              | Status at the end of November 2026 |
| ---------------------------------------------------- | ---------------------------------- |
| Genie One chat                                       | GA                                 |
| Agent mode for Genie Agents                          | GA                                 |
| Agent mode API                                       | GA                                 |
| Genie One MCP server (`system.ai.genie_one_mcp`)     | GA                                 |
| MCP connectors provided by Databricks                | GA                                 |
| Memory                                               | GA                                 |
| File upload in an agent                              | GA                                 |
| Voice                                                | GA                                 |
| Desktop application (macOS and Windows)              | GA                                 |
| MCP App                                              | Beta                               |
| Code execution                                       | Beta                               |
| Web search                                           | Beta                               |
| Artifacts and slides                                 | Beta                               |
| Mobile application                                   | Public Preview                     |
| Genie Ontology                                       | GA, enabled by default             |
| Integration with Slack and Teams                     | GA                                 |

**A Genie answer is SQL**: A question can be asked of an agent in three ways:
- **API**: `start-conversation`, GA, returns a message to follow. With a direct call, you must poll the status every 1 to 5 seconds, with a delay capped at 1 minute, and give up after 10 minutes ([official documentation](https://docs.databricks.com/aws/en/genie/conversation-api));
- **CLI**: `databricks genie start-conversation` waits for the `COMPLETED` state for up to 20 minutes by default (`--timeout` option), or returns control right away with `--no-wait` ([official documentation](https://docs.databricks.com/aws/en/dev-tools/cli/reference/genie-commands));
- **UI**: Genie One or the agent's page.

> [!Note]
> The answer carries an attachment, whose SQL and result are read through `get-message` and `…/query-result`. This is what makes Genie verifiable: the generated SQL can be reviewed and compared against a reference.

**Two sets of permissions for conversing**: Permissions are split as follows:
- **Conversing with an agent**: at least `CAN VIEW` on the agent, and `SELECT` on the data;
- **Managing an agent**: the Databricks SQL entitlement, `CAN USE` on a pro or serverless SQL warehouse, `SELECT` on the data, and `CAN EDIT` on the agent.

> [!Note]
> Genie governance is therefore that of Unity Catalog, plus the sharing of a workspace object.

**An agent can also be created through the API**:
- `POST /api/2.0/genie/spaces` takes a `warehouse_id` and the agent configuration, as a JSON string, in `serialized_space` ([official documentation](https://docs.databricks.com/api/genie/v1/create-space)). 
- This configuration includes at least one source (table, metric view…), and can add column descriptions, a text instruction, SQL examples, and benchmark questions. 
- Only one text instruction is allowed per agent ([official documentation](https://docs.databricks.com/aws/en/genie/conversation-api)). An agent thus becomes a versionable file, and a test can be replayed with the same files.

**Genie One opens up to third-party tools through MCP**:
- The MCP server is `system.ai.genie_one_mcp`, a Unity Catalog object of type `mcp_service`. It uses the Genie One chat ([official documentation](https://docs.databricks.com/aws/en/agents/mcp/genie-mcp)). 
- Its access requires:
    - `EXECUTE` on the service, granted by `databricks grants update mcp_service`, after the metastore admin has granted themselves `MANAGE` on `system.ai`
    - `USE CATALOG` on `system` and `USE SCHEMA` on `system.ai`

> [!Warning]
> The former Beta endpoint `/api/2.0/mcp/genie` is deprecated.

**Genie Ontology learns from the workspace**: ([official documentation](https://docs.databricks.com/aws/en/genie/genie-ontology/))
- It draws snippets (pieces of knowledge) from the workspace's assets and their usage: metric definitions, reference sources, and business rules. 
- A learned snippet cannot be edited directly: you must fix the source or model the concept. 
- Snippets are filtered by Unity Catalog privileges, and the page does not document any way to disable them. 
- External knowledge sources are in Beta.

**The dashboard is a document**:
- An AI/BI dashboard is read and recreated through the Lakeview API, via the `serialized_dashboard` field. 
- Publishing embeds the publisher's credentials by default (`embed_credentials` is `true`). 
- - A dataset taken directly from a metric view includes all its dimensions and measures, without any filter or column exclusion.

The following table gives the status of the new dashboard features at the end of November 2026 ([AI/BI 2026 release notes](https://docs.databricks.com/aws/en/ai-bi/release-notes/2026)):

| Feature                           | Status at the end of November 2026 |
| --------------------------------- | -------------------------- |
| Ask Genie in a dashboard          | GA                         |
| Local metric views                | GA                         |
| Numeric window measures           | GA                         |
| Relationships between datasets    | GA                         |
| Materialization of SQL datasets   | Beta                       |
| Insights                          | Beta                       |

**Relationships link two datasets**: ([official documentation](https://docs.databricks.com/aws/en/dashboards/manage/data-modeling/dashboard-relationships/create-relationships))
- A relationship joins two datasets on a single equality, as `Many-to-One` or `One-to-Many`, with at most one semantic model per dashboard. 
- A filter applied to a dimension propagates to the facts. 

**Use case n°1**: Regional managers query their sales. Rather than request a new dashboard, they ask their questions of a Genie Agent connected to a metric view.
- **Pros**: a short response time, and the same definition of measures as in the dashboards, since both read `ventes_mv`.
- **Cons**: non-deterministic answers, permissions to grant on both the agent and the data, and a Genie Ontology enabled by default, without having chosen it.

**Use case n°2**: A regional dashboard is shared with the whole company. Published with the publisher's credentials, it displays for everyone, without privileges on the tables.
- **Pros**: no `GRANT` to manage.
- **Cons**: everyone sees everything the publisher sees. For row filters to apply to each reader, you must publish without the publisher's credentials, and grant the privileges.

## Points of attention

**Non-determinism can be measured**: 
- The same question asked twice can produce two different SQL queries. 
- An agent's quality is assessed by asking the same questions several times and comparing each SQL query against a reference.

**Permission on the agent does not replace permission on the data, and vice versa**: 
- Sharing an agent with a group without giving it `SELECT` produces a useless agent. 
- Granting `SELECT` without sharing the agent leaves the group with direct SQL. 
- Publishing a dashboard with the publisher's credentials does the opposite: the reader sees what the publisher sees, without their own privileges on the tables.

## Lab

**Preparing the two agents.** The Labs in this section compare two Genie Agents built on the same sales data:

| Agent                       | Data                                                                  | Instruction      |
| --------------------------- | --------------------------------------------------------------------- | ---------------- |
| `dbxlab-m05-brut` (A)       | `brut_ventes`, `brut_clients`, `brut_magasins`, `brut_produits`       | none             |
| `dbxlab-m05-semantique` (B) | `ventes`, `clients`, `magasins`, `produits` (commented), `ventes_mv`  | see below        |

The text instruction of agent B, the only one allowed per agent ([official documentation](https://docs.databricks.com/aws/en/genie/conversation-api)), is as follows: "Le chiffre d'affaires s'entend toujours net : ventes au statut VALIDEE, quantité × prix unitaire × (1 − taux de remise). Pour le chiffre d'affaires, le panier moyen et les clients actifs, utiliser la metric view dbxlab.m05.ventes_mv. Les périodes portent sur date_vente."

Agent B receives neither SQL examples nor benchmark questions: they would give it the answers to the test.

**Approach**: both agents are created through the `POST /api/2.0/genie/spaces` API, from a JSON file. Their identifiers are then recorded, and the full configuration of each agent is exported, so the test can be replayed with the same files.

The commands to create agent A:
```bash
# 1. Write the configuration of agent A to payload_a.json (four raw tables, no instruction)
cat > payload_a.json <<EOF
{
    "title": "dbxlab-m05-brut",
    "warehouse_id": "${DBXLAB_WAREHOUSE_ID}",
    "parent_path": "/Workspace/Shared/dbxlab/m05",
    "serialized_space": "{\"version\":1,\"data_sources\":{\"tables\":[{\"identifier\":\"dbxlab.m05.brut_clients\"},{\"identifier\":\"dbxlab.m05.brut_magasins\"},{\"identifier\":\"dbxlab.m05.brut_produits\"},{\"identifier\":\"dbxlab.m05.brut_ventes\"}]}}"
}
EOF

# 2. Create agent A
databricks api post /api/2.0/genie/spaces -p dbxlab --json @payload_a.json
```

Output of command #2:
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

The commands to create agent B:
```bash
# 3. Write the configuration of agent B to payload_b.json (four commented tables, the metric view, and the text instruction)
cat > payload_b.json <<EOF
{
    "title": "dbxlab-m05-semantique",
    "warehouse_id": "${DBXLAB_WAREHOUSE_ID}",
    "parent_path": "/Workspace/Shared/dbxlab/m05",
    "serialized_space": "{\"version\":1,\"data_sources\":{\"tables\":[{\"identifier\":\"dbxlab.m05.clients\"},{\"identifier\":\"dbxlab.m05.magasins\"},{\"identifier\":\"dbxlab.m05.produits\"},{\"identifier\":\"dbxlab.m05.ventes\"},{\"identifier\":\"dbxlab.m05.ventes_mv\"}]},\"instructions\":{\"text_instructions\":[{\"id\":\"7f3c9a2e4b1d4e8f9a0c5d6e7f8a9b0c\",\"content\":[\"Le chiffre d'affaires s'entend toujours net : ventes au statut VALIDEE, quantité × prix unitaire × (1 − taux de remise). Pour le chiffre d'affaires, le panier moyen et les clients actifs, utiliser la metric view dbxlab.m05.ventes_mv. Les périodes portent sur date_vente.\"]}]}}"
}
EOF

# 4. Create agent B
databricks api post /api/2.0/genie/spaces -p dbxlab --json @payload_b.json
```

Output of command #4:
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

The list of the module's agents:
```bash
# 5. List the module's agents
databricks genie list-spaces -p dbxlab -o json | jq '.spaces[] | select(.title | startswith("dbxlab-m05")) | {space_id, title}'
```

Output of command #5:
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

Retrieving the identifiers of the two agents, then exporting their configuration:
```bash
# 6. Get the identifier of agent A
export SPACE_A=$(databricks genie list-spaces -p dbxlab -o json | jq -r '.spaces[] | select(.title == "dbxlab-m05-brut") | .space_id')

# 7. Get the identifier of agent B
export SPACE_B=$(databricks genie list-spaces -p dbxlab -o json | jq -r '.spaces[] | select(.title == "dbxlab-m05-semantique") | .space_id')

# 8. Export the full configuration of each agent, then display its top-level keys
for s in A B; do
  id=$([ "$s" = A ] && echo "$SPACE_A" || echo "$SPACE_B")
  databricks api get "/api/2.0/genie/spaces/$id?include_serialized_space=true" -p dbxlab \
    > "agent_$s.json"
  jq -r '.serialized_space | fromjson | keys' "agent_$s.json"
done
```

Output of command #8:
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

Reading the result:
- **The server normalizes the configuration**: the files declare `"version":1`, and each agent created returns `"version": 2` in `serialized_space`. The documentation requires version 2 for a new agent.
- **Agent B carries its instruction**: its exported configuration contains the `instructions` key, which is absent from that of agent A.
- **Both identifiers serve the following Labs**: they are kept in the variables `SPACE_A` and `SPACE_B`, and the files `agent_A.json` and `agent_B.json` allow the agents to be recreated identically.

### A dashboard is a JSON document

**Approach**: a dashboard is created in the UI, on the metric view. Its JSON is read through the Lakeview API, then a second dashboard is created from that JSON alone. The first one is then published without specifying `embed_credentials`, to see the default value, then unpublished.

Required permissions: `CAN MANAGE` on the folder to create a dashboard in it, `CAN EDIT` on the dashboard to publish it, and `CAN USE` on the SQL warehouse.

In the UI, create a dashboard `dbxlab-m05-dash` in `/Workspace/Shared/dbxlab/m05`, with:
- a dataset on `dbxlab.m05.ventes_mv`;
- a chart of `ca_net` by `mois`.

View of the dashboard created:
[![Dashboard dbxlab-m05-dash, Home page: area chart of ca_net by month from January 2025 to October 2026, between 110 M and 125 M](/blog/web/20270111_Blog_Databricks2026_M05_01.png "Dashboard - ca_net by month chart")](/blog/web/20270111_Blog_Databricks2026_M05_01.png) 

Then, reading the dashboard through the Lakeview API ([official documentation](https://docs.databricks.com/aws/en/dashboards/tutorials/dashboard-crud-api)):
```bash
# 9. Get the identifier of the dashboard dbxlab-m05-dash
export DASH_ID=$(databricks api get /api/2.0/lakeview/dashboards -p dbxlab | jq -r '.dashboards[] | select(.display_name == "dbxlab-m05-dash") | .dashboard_id')

# 10. Save the definition of the dashboard to dbxlab-m05-dash.json
databricks api get "/api/2.0/lakeview/dashboards/$DASH_ID" -p dbxlab > dbxlab-m05-dash.json

# 11. Display the pages and datasets of the dashboard
jq -r '.serialized_dashboard | fromjson | {pages: [.pages[]?.displayName], datasets: [.datasets[]?.displayName]}' dbxlab-m05-dash.json
```

Output of command #11:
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

Creating the copy from the JSON file:
```bash
# 12. Create the dashboard dbxlab-m05-dash-copy from dbxlab-m05-dash.json
databricks api post /api/2.0/lakeview/dashboards -p dbxlab \
  --json "$(jq -c '{display_name: "dbxlab-m05-dash-copy", warehouse_id, parent_path, serialized_dashboard}' dbxlab-m05-dash.json)" \
  | jq '{dashboard_id, display_name}'
```

Output of command #12:
```console
$ databricks api post /api/2.0/lakeview/dashboards -p dbxlab \
>   --json "$(jq -c '{display_name: "dbxlab-m05-dash-copy", warehouse_id, parent_path, serialized_dashboard}' dbxlab-m05-dash.json)" \
>   | jq '{dashboard_id, display_name}'
{
  "dashboard_id": "01f1e9d7cf3e1251ae8823bc69fcef03",
  "display_name": "dbxlab-m05-dash-copy"
}
```

Retrieving the identifier of the copy, then publishing the first dashboard:
```bash
# 13. Get the identifier of the dashboard dbxlab-m05-dash-copy
export DASH_COPY_ID=$(databricks api get /api/2.0/lakeview/dashboards -p dbxlab | jq -r '.dashboards[] | select(.display_name == "dbxlab-m05-dash-copy") | .dashboard_id')

# 14. Publish the dashboard dbxlab-m05-dash without specifying embed_credentials, and display the default value
databricks api post "/api/2.0/lakeview/dashboards/$DASH_ID/published" -p dbxlab \
  --json "{\"warehouse_id\": \"$DBXLAB_WAREHOUSE_ID\"}" | jq '{embed_credentials, warehouse_id}'
```

Output of command #14:
```console
$ databricks api post "/api/2.0/lakeview/dashboards/$DASH_ID/published" -p dbxlab \
>   --json "{\"warehouse_id\": \"$DBXLAB_WAREHOUSE_ID\"}" | jq '{embed_credentials, warehouse_id}'
{
  "embed_credentials": true,
  "warehouse_id": "a72d89bf1d8475d0"
}
```

Unpublishing this dashboard:
```bash
# 15. Unpublish the dashboard dbxlab-m05-dash
databricks api delete "/api/2.0/lakeview/dashboards/$DASH_ID/published" -p dbxlab
```

Output of command #15:
```console
$ databricks api delete "/api/2.0/lakeview/dashboards/$DASH_ID/published" -p dbxlab
{}
```

Reading the result:
- **The JSON describes the dashboard**: the `serialized_dashboard` field contains the pages and datasets, here the `Home` page and the `ventes_mv` dataset.
- **The JSON is enough to recreate the dashboard**: command #12 creates `dbxlab-m05-dash-copy` with only the fields of the exported file. A dashboard can therefore be versioned like a file.
- **Publishing embeds the publisher's credentials by default**: query #14 does not specify `embed_credentials`, and the response returns `true`. Readers then see the data with the publisher's privileges.
- **Unpublishing removes the published version**: command #15 returns an empty object. The dashboard is not moved to the trash, which would require a `DELETE` on `/api/2.0/lakeview/dashboards/{id}`.

### A filter that crosses two datasets

**Approach**: two datasets are added to the dashboard `dbxlab-m05-dash`, then linked by a Many-to-One relationship. A filter applied to the region, a column of the dimension, must then restrict a chart built on the facts.

Required permissions: `CAN EDIT` on the dashboard and `CAN USE` on a SQL warehouse.

In the UI, in edit mode for `dbxlab-m05-dash`:
- add two datasets, on `dbxlab.m05.ventes` and on `dbxlab.m05.magasins`
- in the `Data` tab, click `Get started with Relationships`, then declare a Many-to-One relationship from `ventes.magasin_id` to `magasins.magasin_id`
- add a chart of the number of sales per month, on the `ventes` dataset
- add a filter on the `region` column of the `magasins` dataset

View of the dashboard with the filter on the IDF region:
[![Dashboard Relation page, global filter region = IDF: histogram of the number of sales per month, around 80 k](/blog/web/20270111_Blog_Databricks2026_M05_02.png "Dashboard filtered on the IDF region")](/blog/web/20270111_Blog_Databricks2026_M05_02.png) 

Reading the result:
- **The filter crosses the relationship**: the filter, applied to the `magasins` dataset, restricts the chart built on the `ventes` dataset. The documentation puts it this way: "Filters on dimension tables propagate to related fact tables".
- **No join is written**: the SQL of the `ventes` dataset contains neither a join nor a subquery to `magasins`. The relationship in the semantic model is enough.

### A question through the CLI, and the SQL of the answer

**Approach**: a question about 2025 net revenue is asked of agent B through the CLI. The generated SQL is read from an attachment of the answer, then the result of that SQL is retrieved.

Required permissions: at least `CAN VIEW` on agent B, and `SELECT` on the data.

The question asked of agent B, then a summary of its answer:
```bash
# 16. Ask agent B the question, wait for the COMPLETED state, and save the answer to e9.json
databricks genie start-conversation "$SPACE_B" "Quel est le chiffre d'affaires net de 2025 ?" -p dbxlab -o json > e9.json

# 17. Display a summary of the answer: identifiers, status, text, and SQL of each attachment
jq '{conversation_id, message_id: (.message_id // .id), status, attachments: [.attachments[]? | {attachment_id, text: .text.content, sql: .query.query}]}' e9.json
```

Output of command #17:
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

Retrieving the identifiers, then the status of the message:
```bash
# 18. Get the identifiers of the conversation, of the message, and of the attachment that carries the SQL
export CONV_ID=$(jq -r .conversation_id e9.json)
export MSG_ID=$(jq -r '.message_id // .id' e9.json)
export ATT_ID=$(jq -r '[.attachments[]? | select(.query) | .attachment_id][0]' e9.json)

# 19. Check the status of the message
databricks genie get-message "$SPACE_B" "$CONV_ID" "$MSG_ID" -p dbxlab -o json | jq '.status'
```

Output of command #19:
```console
$ databricks genie get-message "$SPACE_B" "$CONV_ID" "$MSG_ID" -p dbxlab -o json | jq '.status'
"COMPLETED"
```

The result of the attachment's SQL query:
```bash
# 20. Get the result of the attachment's SQL query
databricks genie get-message-attachment-query-result "$SPACE_B" "$CONV_ID" "$MSG_ID" "$ATT_ID" -p dbxlab -o json \
| jq '.statement_response.result.data_array // .'
```

Output of command #20:
```console
$ databricks genie get-message-attachment-query-result "$SPACE_B" "$CONV_ID" "$MSG_ID" "$ATT_ID" -p dbxlab -o json \
> | jq '.statement_response.result.data_array // .'
[
  [
    "1463420128.7110"
  ]
]
```

Reading the result:
- **The response contains reviewable SQL**: the first attachment carries the generated query. Agent B reads `MEASURE(ca_net)` in `ventes_mv` and filters `date_vente` on the year 2025, as its instruction requires.
- **The text and the data match**: the French summary announces `1 463 420 128,7110`, the value that command #20 returns, as a string.


### Seeing the agent is not enough

**Approach**: agent B is shared with the service principal `dbxlab-m05-sp` as `CAN VIEW`, without `SELECT` on the data. A question is asked on behalf of the service principal through the Genie REST API. Then `SELECT` is granted on the schema, and the same question is asked again.

> [!Note]
> The service principal already has `USE CATALOG` and `USE SCHEMA`. The interface's `CAN VIEW` level is written `CAN_READ` in the permissions API.

Sharing agent B with the service principal:
```bash
# 21. Grant the service principal the CAN_READ permission on agent B
databricks api patch "/api/2.0/permissions/genie/${SPACE_B}" -p dbxlab --json "{
  \"access_control_list\": [
    {
      \"service_principal_name\": \"${SP_CLIENT_APP_ID}\",
      \"permission_level\": \"CAN_READ\"
    }
  ]
}"
```

Output of command #21:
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

Checking the granted permission:
```bash
# 22. Check the service principal's permission on agent B
databricks api get "/api/2.0/permissions/genie/${SPACE_B}" -p dbxlab \
  | jq '.access_control_list[] | select(.service_principal_name != null and .display_name == "dbxlab-m05-sp")'
```

Output of command #22:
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

The commands for asking a question on behalf of the service principal ([Conversation API](https://docs.databricks.com/aws/en/genie/conversation-api)):
```bash
# 23. Define the function that asks agent B a question on behalf of the service principal
sp_genie() {
  reader_token
  local r cid mid st i
  r=$(jq -n --arg c "$1" '{content: $c}' \
      | curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/genie/spaces/$SPACE_B/start-conversation" \
          -H "Authorization: Bearer $SP_TOKEN" -H "Content-Type: application/json" -d @-)
  cid=$(echo "$r" | jq -r '.conversation_id // empty'); mid=$(echo "$r" | jq -r '.message_id // empty')
  # Show the error if the conversation is rejected right away
  [ -z "$mid" ] && { echo "$r" | jq '{error_code, message}'; return; }
  # Poll the status every 5 seconds, and give up after 10 minutes
  for i in $(seq 1 120); do
    sleep 5
    r=$(curl -s "$DBXLAB_WORKSPACE_URL/api/2.0/genie/spaces/$SPACE_B/conversations/$cid/messages/$mid" \
          -H "Authorization: Bearer $SP_TOKEN")
    st=$(echo "$r" | jq -r .status)
    case "$st" in COMPLETED|FAILED|CANCELLED) break;; esac
  done
  echo "$r" | jq '{status, error, attachments: [.attachments[]? | {text: .text.content, sql: .query.query}]}'
}

# 24. Ask agent B the question on behalf of the service principal (expected: a failure, for lack of SELECT on the data)
sp_genie "Quel est le chiffre d'affaires net de 2025 ?"
```

Output of command #24:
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

The SQL query (replace `<application-id>` with the value of the `SP_CLIENT_APP_ID` variable):
```sql
-- 25. Grant the service principal SELECT on the schema dbxlab.m05
GRANT SELECT ON SCHEMA dbxlab.m05 TO `<application-id>`;
```

The command:
```bash
# 26. Ask the question again on behalf of the service principal (expected: COMPLETED status, with SQL)
sp_genie "Quel est le chiffre d'affaires net de 2025 ?"
```

Output of command #26:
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

Reading the result:
- **Sharing the agent does not grant data access**: with `CAN_READ` alone, the conversation starts, but the message fails with `TABLES_MISSING_EXCEPTION`. The message names the agent's five sources and restates the required privileges: `SELECT` on each source, `USE CATALOG` and `USE SCHEMA`.
- **A single `GRANT` unlocks the answer**: after query #25, the service principal gets the same net revenue as the administrator in the previous Lab.
- **The SQL changes from one question to the next**: here the date is written as a string (`'2025-01-01'`), not as `DATE '2025-01-01'` as in command #17. The result is the same, but the generated SQL is not deterministic.
- **The agent inherits the permissions of its folder**: the `users` group has `CAN_MANAGE` on agent B, inherited from a parent folder of the agent, placed under `/Workspace/Shared`. Any workspace user can therefore modify or share it.

### Genie One from a local MCP client

**Approach**: a local Python script connects to the Genie One MCP server, using the administrator's `dbxlab` OAuth profile. It reads the tool schemas to get the argument names, instead of assuming them. It then asks a question, and polls the status of the response until processing ends.

Required privileges: `EXECUTE` on the MCP service `system.ai.genie_one_mcp`, `USE CATALOG` on `system`, `USE SCHEMA` on `system.ai`, and the workspace assignment.

Contents of the file **genie_one_mcp.py**:
```python
# genie_one_mcp.py: ask Genie One a question through its GA MCP server
import asyncio, json, os, sys
import httpx
from databricks.sdk import WorkspaceClient
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

# With the --sp option, authenticate as the dbxlab-m05-sp service principal;
# otherwise, use the user's dbxlab OAuth profile
AS_SP = "--sp" in sys.argv
w = (WorkspaceClient(host=os.environ["DBXLAB_WORKSPACE_URL"], client_id=os.environ["SP_CLIENT_APP_ID"],
                     client_secret=os.environ["SP_CLIENT_SECRET"]) if AS_SP
     else WorkspaceClient(profile="dbxlab"))
# URL of the Genie One GA MCP server
URL = (f"{w.config.host}/ai-gateway/mcp-services/system.ai.genie_one_mcp"
       f"?o={os.environ['DBXLAB_WORKSPACE_ID']}")
QUESTION = "Quel est le chiffre d'affaires net par région en 2025 ?"

async def main():
    # Authorization header, never printed
    headers = w.config.authenticate()
    async with httpx.AsyncClient(headers=headers) as http_client:
        async with streamable_http_client(URL, http_client=http_client) as (read, write):
            async with ClientSession(read, write) as s:
                await s.initialize()
                tools = {t.name: t for t in (await s.list_tools()).tools}
                # Print each tool's name and the schema of its arguments
                for t in tools.values():
                    print(t.name, json.dumps(t.input_schema.get("properties", {}), ensure_ascii=False))
                ask = tools["genie_ask"].input_schema
                # Take the first required argument of genie_ask
                arg = ask.get("required", list(ask["properties"]))[0]
                r = await s.call_tool("genie_ask", {arg: QUESTION})
                text = r.content[0].text
                print("ask:", text[:800])
                state = json.loads(text)
                poll = tools["genie_poll_response"].input_schema.get("required", [])
                # Poll the status every 5 seconds, for 5 minutes at most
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

The versions of the `mcp` and `databricks-sdk` packages:
```bash
# 27. Print the versions of the mcp and databricks-sdk packages
uv run --with mcp --with databricks-sdk python -c "import importlib.metadata as m; print(m.version('mcp'), m.version('databricks-sdk'))"
```

Output of command #27:
```console
$ uv run --with mcp --with databricks-sdk python -c "import importlib.metadata as m; print(m.version('mcp'), m.version('databricks-sdk'))"
Installed 37 packages in 19ms
2.3.0 0.171.0
```

Running the script with the user's profile:
```bash
# 28. Run the script genie_one_mcp.py with the user's profile
uv run --with mcp --with httpx --with databricks-sdk python genie_one_mcp.py
```

Output of command #28:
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

Reading the result:
- **The server exposes four tools**: `genie_ask`, `genie_poll_response`, `genie_get_query_result` and `genie_cancel_response`. The script reads their schema: `genie_ask` expects `question`, and accepts `conversation_id` as an option to continue a conversation.
- **The question is asynchronous**: `genie_ask` immediately returns the `in_progress` status, with a `response_id`. The script then calls `genie_poll_response` until the status is `completed`.
- **Genie One chooses the agent itself**: its reasoning goes through the accessible assets, including a dashboard and the agent `dbxlab-m05-semantique`, then it keeps the agent, judged "highly relevant".
- **The answer goes through the metric view**: Genie One states that it used `MEASURE(ca_net)` from `ventes_mv`, and it restates the definition from the instruction of agent B.
- **The answer is also addressed to the MCP client**: the text contains HTML comments meant for the agent that calls it, such as the link to reuse or the identifiers for the rest of the conversation. A client that displays the raw answer must filter them out.

To replay the Lab, the commands that delete the conversations of agent B and of Genie One (check the list of identifiers before running command #30):
```bash
# 29. Delete the conversations of agent B
for id in $(databricks genie list-conversations "$SPACE_B" -p dbxlab -o json | jq -r '.conversations[]?.conversation_id // .[]?.id'); do
  databricks genie delete-conversation "$SPACE_B" "$id" -p dbxlab
done

# 30. Delete the conversations of Genie One
for id in $(databricks api get /api/2.0/genie/one/conversations -p dbxlab | jq -r '.conversations[]?.conversation_id // .conversations[]?.id'); do
  databricks api delete "/api/2.0/genie/one/conversations/${id}" -p dbxlab
done
```

### The MCP server is a Unity Catalog object

**Approach**: the metastore admin grants itself `MANAGE` on the schema `system.ai`, then gives the service principal `USE CATALOG` on `system`, `USE SCHEMA` on `system.ai` and `EXECUTE` on the MCP service. The script from the previous Lab is then run on behalf of the service principal, with the `--sp` option.

Retrieving the administrator's name, then granting them `MANAGE` on `system.ai`:
```bash
# 31. Retrieve the administrator's username
ME=$(databricks current-user me -p dbxlab | jq -r .userName)

# 32. Grant the administrator the MANAGE privilege on the system.ai schema
databricks grants update schema system.ai -p dbxlab \
  --json '{"changes": [{"principal": "'"$ME"'", "add": ["MANAGE"]}]}'
```

Output of command #32:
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

The `USE_CATALOG` privilege of the service principal on `system`:
```bash
# 33. Grant the service principal the USE_CATALOG privilege on the system catalog
databricks grants update catalog system -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "add": ["USE_CATALOG"]}]}'
```

Output of command #33:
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

The `USE_SCHEMA` privilege of the service principal on `system.ai`:
```bash
# 34. Grant the service principal the USE_SCHEMA privilege on the system.ai schema
databricks grants update schema system.ai -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "add": ["USE_SCHEMA"]}]}'
```

Output of command #34:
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

The `EXECUTE` privilege of the service principal on the MCP service:
```bash
# 35. Grant the service principal the EXECUTE privilege on the MCP service system.ai.genie_one_mcp
databricks grants update mcp_service system.ai.genie_one_mcp -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "add": ["EXECUTE"]}]}'
```

Output of command #35:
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

Running the script on behalf of the service principal:
```bash
# 36. Run the script genie_one_mcp.py on behalf of the service principal
uv run --with mcp --with httpx --with databricks-sdk python genie_one_mcp.py --sp
```

Output of command #36:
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

Reading the result:
- **The MCP service is governed by `GRANT`s**: `databricks grants update mcp_service` grants `EXECUTE` as it would on a table or a function. Output #35 lists only the service principal.
- **`MANAGE` on `system.ai` is a prerequisite**: the metastore admin grants itself this privilege in command #32, before giving access to the service.
- **`USE CATALOG` and `USE SCHEMA` were already granted to `account users`**: outputs #33 and #34 show these privileges for the `account users` group on `system` and on `system.ai`. Commands #33 and #34 make them explicit for the service principal.
- **The call succeeds, but without the data**: the service principal reaches the MCP server and gets the `completed` status. Yet Genie One only finds the `samples` catalog, even though the service principal has `SELECT` on `dbxlab.m05` (query #25) and `CAN_READ` on agent B (command #21). The output does not give the cause.
- **Genie One reuses its past conversations**: it finds a recent conversation of the service principal on the same question, takes up its conclusion, then runs the search again to verify it.

### The snippets behind an answer

**Approach**: a question is asked in Genie One, then the Genie Ontology snippets used for the answer are opened from the answer itself.

In Genie One, ask the question "Pour dbxlab, quel est le chiffre d'affaires net de 2024 et de 2025 ?". Under the answer, click `Genie Ontology`, or a citation icon, then a snippet. The snippet detail shows its description, the source asset, the author, the domains and the lineage ([official documentation](https://docs.databricks.com/aws/en/genie/genie-ontology/)).

Visualization of the Genie One answer:
[![Genie One answer on net revenue: 1,463.4 M€ in 2025 and 1,218.9 M€ in 2026, chart, SQL code and Genie Ontology snippet](/blog/web/20270111_Blog_Databricks2026_M05_03.png "Genie One answer with Genie Ontology")](/blog/web/20270111_Blog_Databricks2026_M05_03.png) 

> [!Note]
> On an almost empty test workspace, Genie Ontology may have learned nothing. That is also a result.

### Does the semantic layer help Genie?

**Approach**: both agents receive the same questions, asked through the CLI. Agent A reads the raw tables, with no instruction. Agent B reads the commented tables, the metric view `ventes_mv` and an instruction. Each answer is compared to a reference value, computed in SQL before the test.

Required permissions: `CAN VIEW` on both agents and `SELECT` on the schema `dbxlab.m05`.

**The protocol.** It was frozen on 2026-11-20, before any run: two agents, 8 questions, each asked 3 times in a new conversation, for 48 answers in all. Six questions cover business terms covered by `ventes_mv`. The other two require several joins outside the metric view, to give the hypothesis a chance to fail.

The questions:

| #   | Question | Covered by `ventes_mv` |
| --- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Q1  | What is the net revenue for 2025? | yes |
| Q2  | What is the net revenue by region in the third quarter of 2026? | yes |
| Q3  | What was the average basket in September 2026? | yes |
| Q4  | How many active customers were there in October 2026? | yes |
| Q5  | Which product category had the highest net revenue in 2026? | yes |
| Q6  | Which store has the highest average basket in 2025? | yes |
| Q7  | How many business customers registered in 2025 bought in all regions in 2026? | no: customers missing, aggregate per customer |
| Q8  | What are the three best-selling products by quantity in 2026 among customers who returned at least one item in 2025? | no: subquery on `RETOURNEE` |

**The scoring rule, frozen with the questions**:
- an answer is correct if its result equals that of the reference SQL: amounts to the euro, exact counts, and all five regions correct for Q2
- for rankings (Q5, Q6 and Q8), the same first element is required, or the same three products for Q8. The reference `LIMIT` returns one extra element, to reveal ties
- Q7 and Q8 test the joins only: the reading "all sales, whatever the status" is also accepted, with its own reference value
- refusals and clarification questions are counted separately, as neither correct nor wrong

**Step 1, the reference answers.** They are computed before the test, on the SQL warehouse. No value is assumed in advance.

The reference for Q1:
```sql
-- 37. Compute the reference for Q1: the net revenue for 2025
SELECT ROUND(SUM(qte * prix_unit * (1 - taux_remise)), 2) AS ca_net
FROM dbxlab.m05.ventes
WHERE statut = 'VALIDEE' AND date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31';
```

Output of query #37 (Q1):

| ca_net        |
| ------------- |
| 1463420128.71 |

The reference for Q2:
```sql
-- 38. Compute the reference for Q2: the net revenue by region in the third quarter of 2026
SELECT m.region, ROUND(SUM(v.qte * v.prix_unit * (1 - v.taux_remise)), 2) AS ca_net
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
WHERE v.statut = 'VALIDEE' AND v.date_vente BETWEEN DATE'2026-07-01' AND DATE'2026-09-30'
GROUP BY m.region ORDER BY m.region;
```

Output of query #38 (Q2):

| region | ca_net       |
| ------ | ------------ |
| Est    | 46067562.14  |
| IDF    | 64699061.49  |
| Nord   | 55295852.79  |
| Ouest  | 110488841.64 |
| Sud    | 91937691.75  |

The reference for Q3:
```sql
-- 39. Compute the reference for Q3: the average basket in September 2026
SELECT ROUND(SUM(qte * prix_unit * (1 - taux_remise)) / COUNT(*), 2) AS panier_moyen
FROM dbxlab.m05.ventes
WHERE statut = 'VALIDEE' AND date_vente BETWEEN DATE'2026-09-01' AND DATE'2026-09-30';
```

Output of query #39 (Q3):

| panier_moyen |
| ------------ |
| 292.08       |

The reference for Q4:
```sql
-- 40. Compute the reference for Q4: the active customers in October 2026
SELECT COUNT(DISTINCT client_id) AS clients_actifs
FROM dbxlab.m05.ventes
WHERE statut = 'VALIDEE' AND date_vente BETWEEN DATE'2026-10-01' AND DATE'2026-10-31';
```

Output of query #40 (Q4):

| clients_actifs |
| -------------- |
| 176206         |

The reference for Q5:
```sql
-- 41. Compute the reference for Q5: the top two categories by net revenue in 2026
SELECT p.categorie, ROUND(SUM(v.qte * v.prix_unit * (1 - v.taux_remise)), 2) AS ca_net
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.produits p ON v.produit_id = p.produit_id
WHERE v.statut = 'VALIDEE' AND v.date_vente >= DATE'2026-01-01'
GROUP BY p.categorie ORDER BY ca_net DESC LIMIT 2;
```

Output of query #41 (Q5):

| categorie | ca_net       |
| --------- | ------------ |
| Jouets    | 186655329.28 |
| Hygiène   | 178632125.52 |

The reference for Q6:
```sql
-- 42. Compute the reference for Q6: the top two stores (one per city) by average basket in 2025
SELECT m.ville, ROUND(SUM(v.qte * v.prix_unit * (1 - v.taux_remise)) / COUNT(*), 2) AS panier_moyen
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
WHERE v.statut = 'VALIDEE' AND v.date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
GROUP BY m.ville ORDER BY panier_moyen DESC LIMIT 2;
```

Output of query #42 (Q6):

| ville    | panier_moyen |
| -------- | ------------ |
| Ville-06 | 292.90       |
| Ville-03 | 292.68       |

The reference for Q7:
```sql
-- 43. Compute the reference for Q7: the business customers registered in 2025 who bought in all regions in 2026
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

Output of query #43 (Q7):

| nb_clients |
| ---------- |
| 8999       |

The reference for Q8:
```sql
-- 44. Compute the reference for Q8: the top four products by quantity in 2026, among customers who returned an item in 2025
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

Output of query #44 (Q8):

| libelle     | quantite |
| ----------- | -------- |
| Produit-426 | 19419    |
| Produit-218 | 19367    |
| Produit-263 | 19348    |
| Produit-112 | 19309    |

**Step 2, the control values.** Two sets of queries complete the references:
- **the second reading of Q7 and Q8**: the same queries, without the `statut = 'VALIDEE'` filter on the 2026 sales;
- **the discrimination check**: for Q1 to Q6, the naive SQL, without status filter or discount. If the naive SQL gives the same result as the reference, the question does not tell the agents apart, and the final table says so. This can happen for a ranking on uniform data (Q5, Q6).

The second reading of Q7:
```sql
-- 45. Compute Q7 under the second reading: all 2026 sales, whatever their status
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

Output of query #45 (Q7, second reading):

| nb_clients |
| ---------- |
| 9306       |

The second reading of Q8:
```sql
-- 46. Compute Q8 under the second reading: all 2026 sales, whatever their status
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

Output of query #46 (Q8, second reading):

| libelle     | quantite |
| ----------- | -------- |
| Produit-218 | 21116    |
| Produit-014 | 21005    |
| Produit-179 | 21000    |
| Produit-351 | 20981    |

The naive SQL for Q1, Q3 and Q4:
```sql
-- 47. Compute the naive SQL for Q1, Q3 and Q4: without status filter or discount
SELECT 'Q1' AS q, CAST(ROUND(SUM(qte * prix_unit), 2) AS STRING) AS naive
FROM dbxlab.m05.ventes WHERE date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
UNION ALL
SELECT 'Q3', CAST(ROUND(SUM(qte * prix_unit) / COUNT(*), 2) AS STRING)
FROM dbxlab.m05.ventes WHERE date_vente BETWEEN DATE'2026-09-01' AND DATE'2026-09-30'
UNION ALL
SELECT 'Q4', CAST(COUNT(DISTINCT client_id) AS STRING)
FROM dbxlab.m05.ventes WHERE date_vente BETWEEN DATE'2026-10-01' AND DATE'2026-10-31';
```

Output of query #47 (Q1, Q3 and Q4, naive SQL):

| q   | naive         |
| --- | ------------- |
| Q1  | 1652999334.49 |
| Q3  | 303.29        |
| Q4  | 180135        |

The naive SQL for Q2:
```sql
-- 48. Compute the naive SQL for Q2: without status filter or discount
SELECT m.region, ROUND(SUM(v.qte * v.prix_unit), 2) AS naive_q2
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
WHERE v.date_vente BETWEEN DATE'2026-07-01' AND DATE'2026-09-30'
GROUP BY m.region ORDER BY m.region;
```

Output of query #48 (Q2, naive SQL):

| region | naive_q2     |
| ------ | ------------ |
| Est    | 52080878.52  |
| IDF    | 73131050.96  |
| Nord   | 62411716.34  |
| Ouest  | 124734683.24 |
| Sud    | 103864541.48 |

The naive SQL for Q5:
```sql
-- 49. Compute the naive SQL for Q5: without status filter or discount
SELECT p.categorie, ROUND(SUM(v.qte * v.prix_unit), 2) AS naive_q5
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.produits p ON v.produit_id = p.produit_id
WHERE v.date_vente >= DATE'2026-01-01'
GROUP BY p.categorie ORDER BY naive_q5 DESC LIMIT 2;
```

Output of query #49 (Q5, naive SQL):

| categorie | naive_q5     |
| --------- | ------------ |
| Jouets    | 210793508.91 |
| Hygiène   | 201601281.15 |

The naive SQL for Q6:
```sql
-- 50. Compute the naive SQL for Q6: without status filter or discount
SELECT m.ville, ROUND(SUM(v.qte * v.prix_unit) / COUNT(*), 2) AS naive_q6
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
WHERE v.date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
GROUP BY m.ville ORDER BY naive_q6 DESC LIMIT 2;
```

Output of query #50 (Q6, naive SQL):

| ville    | naive_q6 |
| -------- | -------- |
| Ville-06 | 304.09   |
| Ville-09 | 303.91   |

Reading the result:
- **The naive SQL changes every value**: from Q1 to Q6, no naive amount or count equals the reference. For example, 1,652,999,334.49 against 1,463,420,128.71 for Q1, and 180,135 customers against 176,206 for Q4.
- **Naive rankings keep the same top spot**: for Q5, `Jouets` stays first, and for Q6, `Ville-06`.
- **The second reading changes Q7 and Q8**: 9,306 customers instead of 8,999 for Q7. For Q8, `Produit-218` moves to the top, and `Produit-014` and `Produit-179` replace `Produit-426` and `Produit-263`.

**Step 3, the 48 questions.** Each trial opens a new conversation. The `databricks` command reads its standard input: the redirection `< /dev/null` prevents it from consuming the list of questions. Allow about 25 minutes if each answer takes half a minute.

The commands:
```bash
# 51. Create the results directory
mkdir -p results

# 52. Create the questions file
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

# 53. Ask each question three times to each agent (A and B)
for agent in A B; do
  space=$([ "$agent" = A ] && echo "$SPACE_A" || echo "$SPACE_B")
  q=0
  while IFS= read -r question; do
    q=$((q + 1))
    # Open three new conversations per question
    for run in 1 2 3; do
      databricks genie start-conversation "$space" "$question" -p dbxlab -o json \
        < /dev/null > "results/${agent}_Q${q}_run${run}.json" 2> "results/${agent}_Q${q}_run${run}.err"
    done
  done < questions.txt
done

# 54. Count the answer files in the results directory (expected: 48)
ls results/*.json | wc -l
```

Output of command #54:
```console
$ ls results/*.json | wc -l
48
```

**Step 4, the SQL and rows of each answer.** For each file, command #55 extracts the status, the start of the generated SQL and the first five rows of the result. The paths `query.query` and `statement_response.result.data_array` are those of outputs #17 and #20, in the Lab "One question through the CLI, and the SQL of the answer".

The commands:
```bash
# 55. Extract the status, the SQL and the first rows of each answer into the file results/summary.tsv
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

# 56. Display the file results/summary.tsv
cat results/summary.tsv
```

Output of command #56:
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

**Step 5, scoring.** Each row of output #56 is compared to the references from steps 1 and 2.

The scoring, according to the rule frozen with the questions:

| #     | Discriminating (naive ≠ reference) | A: correct / 3        | B: correct / 3               |
| ----- | ----------------------------------- | --------------------- | ---------------------------- |
| Q1    | Yes                                 | 0                     | 3                            |
| Q2    | Yes                                 | 0                     | 3                            |
| Q3    | Yes                                 | 3                     | 3                            |
| Q4    | Yes                                 | 0                     | 3                            |
| Q5    | No: same top of the ranking         | 3                     | 3                            |
| Q6    | No: same top of the ranking         | 3                     | 3                            |
| Q7    | Not applicable                      | 1, on the second reading | 3                          |
| Q8    | Not applicable                      | 3, on the second reading | 3, including 1 on the second reading |
| Total | -                                   | 13/24                 | 24/24                        |

Reading the result:
- **On the questions that tell the agents apart, the gap is clear**: from Q1 to Q4, A gives 3 correct answers out of 12, all at Q3, to the euro. B gives 12 out of 12. A's wrong answers are closer to the naive SQL than to the reference. At Q4, A gives exactly the naive value, 180,135 customers.
- **Q5 and Q6 do not tell the agents apart**: both agents find the right top of the ranking, as the naive SQL does. A's amount is still wrong: 202,886,339.82 against 186,655,329.28 for Q5.
- **Outside the metric view, B keeps the reference definition**: at Q7 and Q8, B gives 6 correct answers out of 6, 5 of them with the reference definition. A gives 4 out of 6, all on the second reading. Its two other answers to Q7 are worth 0.
- **The semantic layer changes the answer**: on this set of 8 questions, the metric view, the comments and the instruction move the agent from 13 to 24 correct answers out of 24.

# Operational applications: Databricks Apps

## Overview

**An app is an interface hosted alongside the data**: ([official documentation](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/))
- Databricks Apps are data and AI applications, hosted on the serverless platform. 
- They are written in Python (Streamlit, Dash, Gradio) or in Node.js (React, Angular, Svelte, Express). 
- They rely on Unity Catalog for data governance and on OAuth for authentication. 
- They are billed "per hour of compute time while running, based on provisioned capacity".

The following table gives the status of the year's changes as of the end of November 2026:

| Feature                                                   | Status as of end of November 2026 |
| --------------------------------------------------------- | ------------------------------- |
| choice of compute size (Medium or Large)                  | GA                              |
| deployment from a Git repository                          | GA                              |
| OpenTelemetry telemetry to Unity Catalog tables           | GA                              |
| horizontal scaling (several instances behind a URL)       | GA                              |
| Python and npm package repositories defined for the workspace | GA                              |
| app and Unity Catalog table resources                         | available, no status stated     |
| Genie App Builder, in an App Space                            | Beta                            |

**An app sees only what it declares**:
- Each app has its own service principal. 
- It relies on existing resources, declared in its configuration: a SQL warehouse, a Unity Catalog table, a Lakebase database, a Genie agent, a secret or a volume, for example. 
- Each resource must exist before it is declared, and the user who declares it must have `Can manage` on the resource and on the app. 
- The `app.yaml` file sets the startup command.

**The runtime environment is narrow, and that is intended**: ([best practices](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/best-practices))
- The official best practices put it this way: "App compute is optimized for UI rendering". 
- Heavy processing goes to Databricks SQL, Lakeflow Jobs or Model Serving. 
- The app runs under an unprivileged user and cannot install system packages. 
- It listens on `0.0.0.0`, on the port given by the `DATABRICKS_APP_PORT` variable. 
- It must stop within 15 seconds after a `SIGTERM`, otherwise it receives a `SIGKILL`.

**Use case**: A store manager corrects a stock level from an internal web page. The app reads the data with its own service principal, and only accesses the warehouse and the table entrusted to it. Operational writes can go to Lakebase.
- **Pros**: a custom interface next to the data, with no infrastructure to manage, and access limited to the declared resources.
- **Cons**: hourly billing while the app runs, and one more app to maintain alongside the dashboards. With horizontal scaling, session affinity remains "best-effort": state that must last goes into a Unity Catalog table. If the need is limited to reading figures, a dashboard is enough.

## Points of attention

**One hundred apps per workspace, no exceptions**:
- The number of apps is capped at 100 per workspace on [AWS](https://docs.databricks.com/aws/en/resources/limits) and [Azure](https://learn.microsoft.com/en-us/azure/databricks/resources/limits), and at 50 on [GCP](https://docs.databricks.com/gcp/en/resources/limits). 
- This limit is fixed: the account team cannot raise it. 
- One app per team and per environment uses up this quota quickly: plan for shared apps, or for several workspaces.

**An app that runs costs money, even without visitors**: Billing follows compute time while the app runs, based on the provisioned capacity. With horizontal scaling, the cost grows with the number of instances.

**Compute built for display**: An app that aggregates ten million rows in Python, in its own process, goes against best practices. It should delegate the query to the warehouse and display only the result.

**Resources are created elsewhere**: An app relies on resources that already exist. The table and the warehouse are created and authorized before deployment, for example with Terraform or Declarative Automation Bundles.

## Lab

### A one-page app, and its port

**Approach**: write a one-page app in Python, using only the standard library, then deploy it from a workspace directory. Then redeploy it listening on `127.0.0.1` instead of `0.0.0.0`, and compare what the page displays.

**Step 1, the app and its deployment.** The app fits in two files and has no dependencies. The `app.yaml` file sets the startup command. The `app.py` script listens on the address given by the `APP_HOST` variable (`0.0.0.0` by default), on the port the platform provides in `DATABRICKS_APP_PORT`.

Creating the app files and importing them into the workspace:
```bash
# 1. Create the app directory
mkdir -p app

# 2. Create the app.yaml file, which sets the startup command
cat > app/app.yaml <<'EOF'
command: ['python', 'app.py']
EOF

# 3. Create the Python script app.py
cat > app/app.py <<'EOF'
# app.py: a one-page app, using only the standard library
import os
from http.server import BaseHTTPRequestHandler, HTTPServer

# Listen address: 0.0.0.0 by default, 127.0.0.1 for the variant
HOST = os.environ.get("APP_HOST", "0.0.0.0")
# Port provided by the platform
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

# 4. Import the app directory into the workspace shared directory
databricks workspace import-dir app /Workspace/Shared/dbxlab/m05/app --overwrite -p dbxlab
```

Output of command #4:
```console
$ databricks workspace import-dir app /Workspace/Shared/dbxlab/m05/app --overwrite -p dbxlab
Importing files from app
app.py -> /Workspace/Shared/dbxlab/m05/app/app.py
app.yaml -> /Workspace/Shared/dbxlab/m05/app/app.yaml
Import complete
```

Creating the app:
```bash
# 5. Create the app
databricks apps create dbxlab-m05-app -p dbxlab
```

Output of command #5:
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

Deploying the app:
```bash
# 6. Deploy the app from the imported directory
databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app -p dbxlab
```

Output of command #6:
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

The app URL and status:
```bash
# 7. Display the app URL and status
databricks apps get dbxlab-m05-app -p dbxlab -o json | jq '{url, app_status, compute_status}'
```

Output of command #7:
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

Reading the output:
- **Creation prepares the identity and the compute**: before any deployment, the app already has a dedicated service principal (`app-2ppiwm dbxlab-m05-app`), a `MEDIUM` size and an `ACTIVE` compute. Its status remains `UNAVAILABLE` as long as no code is deployed.
- **The deployment works on a copy**: in `SNAPSHOT` mode, the code is copied under `/Workspace/Users/<service principal ID>/src/<deployment_id>`.
- **The app runs**: after deployment, its status changes to `RUNNING`.

**Step 2, the page.** The URL from command #7 opens in a browser, with the account used for the Lab.

Page text:

```text
ok - listening on 0.0.0.0:8000
```

The page shows port 8000, provided by the platform in `DATABRICKS_APP_PORT`.

**Step 3, the `127.0.0.1` variant.** The best practices call for listening on `0.0.0.0`. The variant sets `APP_HOST` to `127.0.0.1` in the `env` section of the `app.yaml` file, then redeploys the app.

Rewriting the `app.yaml` file, then importing the directory again:
```bash
# 8. Rewrite the app.yaml file for the variant
cat > app/app.yaml <<'EOF'
command: ['python', 'app.py']
env:
  # Variant: listen on the loopback interface only
  - name: APP_HOST
    value: '127.0.0.1'
EOF

# 9. Import the app directory into the workspace again
databricks workspace import-dir app /Workspace/Shared/dbxlab/m05/app --overwrite -p dbxlab
```

Output of command #9:
```console
$ databricks workspace import-dir app /Workspace/Shared/dbxlab/m05/app --overwrite -p dbxlab
Importing files from app
app.py -> /Workspace/Shared/dbxlab/m05/app/app.py
app.yaml -> /Workspace/Shared/dbxlab/m05/app/app.yaml
Import complete
```

Redeploying the app:
```bash
# 10. Redeploy the app
databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app -p dbxlab
```

Output of command #10:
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

The last 20 lines of the app logs:
```bash
# 11. Display the last 20 lines of the app logs
databricks apps logs dbxlab-m05-app -p dbxlab | tail -20
```

Output of command #11:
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

Reading the output:
- **Nothing to install**: without a dependencies file, the platform skips the installation (`No dependencies file found`).
- **Two logs for one visit**: the `[HTTP]` lines show the browser request, received by the platform. The `[APP]` lines are written by the Python server: for it, the same request comes from `127.0.0.1`.

Page text after redeployment:

```text
ok - listening on 127.0.0.1:8000
```

Reading the output:
- **The page also responds when listening on `127.0.0.1`**: on this workspace, the variant did not make the app unreachable. The best practices guidance remains to listen on `0.0.0.0`.

**Step 4, stopping.** An app is billed as long as it runs: command #12 stops it.

The commands:
```bash
# 12. Stop the app, which is billed while it runs
databricks apps stop dbxlab-m05-app -p dbxlab
```

Output of command #12:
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

Reading the output:
- **Compute stops**: `compute_status` changes to `STOPPED` and the app status to `UNAVAILABLE`. The app, its service principal and its URL remain in place.

### An app reads only what it was given

**Approach**: deploy a page in the same app that reads `dbxlab.m05.magasins` with the Databricks SDK. 
First declare the warehouse alone as a resource, and observe the error. 
Then declare the table, and observe the read succeed. 

**Step 1, the app and the warehouse.** Command #14 pins the SDK to the latest version published on PyPI on the day of execution. The `app.yaml` file exposes the `sql-warehouse` resource in the `DATABRICKS_WAREHOUSE_ID` variable, through the `valueFrom` field. The script creates a `WorkspaceClient()` without parameters. The platform provides the app with `DATABRICKS_HOST`, `DATABRICKS_CLIENT_ID` and `DATABRICKS_CLIENT_SECRET`, which identify its service principal. Command #18 declares the module's warehouse, with the `CAN_USE` permission.

Creating the `app2` directory and the `requirements.txt` file:
```bash
# 13. Create the app2 directory
mkdir app2

# 14. Create the requirements.txt file with the latest SDK version published on PyPI
SDK=$(curl -s https://pypi.org/pypi/databricks-sdk/json | jq -r .info.version) && echo "databricks-sdk==$SDK" > app2/requirements.txt

# 15. Display the requirements.txt file
cat app2/requirements.txt
```

Output of command #15:
```console
$ cat app2/requirements.txt
databricks-sdk==0.171.0
```

Creating the `app.yaml` and `app.py` files, then declaring the warehouse:
```bash
# 16. Create the app.yaml file, which exposes the warehouse identifier
cat > app2/app.yaml <<EOF
command: ['python', 'app.py']
env:
  - name: DATABRICKS_WAREHOUSE_ID
    valueFrom: sql-warehouse
EOF

# 17. Create the Python script app.py
cat > app2/app.py <<'EOF'
# app.py: reads a table with the app's service principal
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from databricks.sdk import WorkspaceClient

# Identifiers injected by the platform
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
            # Display the error as is, without a stack trace
            body = f"error: {e}"
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.end_headers()
        self.wfile.write(body.encode())

HTTPServer(("0.0.0.0", int(os.environ["DATABRICKS_APP_PORT"])), Handler).serve_forever()
EOF

# 18. Declare the warehouse as a resource of the app
databricks apps create-update dbxlab-m05-app -p dbxlab --json '{"update_mask": "resources", "app": {"resources": [
  {"name": "sql-warehouse", "sql_warehouse": {"id": "'"$DBXLAB_WAREHOUSE_ID"'", "permission": "CAN_USE"}}]}}'
```

Output of command #18:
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

Importing the `app2` directory into the workspace:
```bash
# 19. Import the app2 directory into the workspace shared directory
databricks workspace import-dir app2 /Workspace/Shared/dbxlab/m05/app2 --overwrite -p dbxlab
```

Output of command #19:
```console
$ databricks workspace import-dir app2 /Workspace/Shared/dbxlab/m05/app2 --overwrite -p dbxlab
Importing files from app2
app.py -> /Workspace/Shared/dbxlab/m05/app2/app.py
app.yaml -> /Workspace/Shared/dbxlab/m05/app2/app.yaml
requirements.txt -> /Workspace/Shared/dbxlab/m05/app2/requirements.txt
Import complete
```

Starting the app:
```bash
# 20. Start the app
databricks apps start dbxlab-m05-app -p dbxlab
```

Output of command #20:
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

Deploying from the `app2` directory:
```bash
# 21. Deploy the app from the app2 directory
databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app2 -p dbxlab
```

Output of command #21:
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

Reading the output:
- **The SDK is pinned**: the `requirements.txt` file sets `databricks-sdk==0.171.0`.
- **Starting re-runs the last deployment**: after `apps start`, the active deployment is still the one from the `app` directory, the previous Lab's. The `app2` directory is served only after command #21.

**Step 2, the page with the warehouse alone.** The app URL opens in a browser.

Page text:

```text
user=88939840-9805-46fd-8ad0-019715a9f922
state=StatementState.FAILED
ServiceError(error_code=<ServiceErrorCode.BAD_REQUEST: 'BAD_REQUEST'>, message="[INSUFFICIENT_PERMISSIONS] Insufficient privileges:\nPrincipal 'app-2ppiwm dbxlab-m05-app' does not have USE CATALOG on Catalog 'dbxlab'. SQLSTATE: 42501")
```

Reading the output:
- **The app acts under its own service principal**: `user` is `88939840-9805-46fd-8ad0-019715a9f922`, the `service_principal_client_id` from output #20, and not the account that opens the page.
- **The warehouse alone is not enough**: the query fails with `INSUFFICIENT_PERMISSIONS`, because the principal `app-2ppiwm dbxlab-m05-app` does not have `USE CATALOG` on the `dbxlab` catalog.
- **The error comes from the API**: the SDK does not raise an exception. The state is `FAILED`, and the page displays the error returned in `r.status.error`.

**Step 3, the table.** Command #22 returns the full list of resources: the warehouse, plus the table `dbxlab.m05.magasins` with the `SELECT` permission. Command #23 redeploys the app.

Declaring the warehouse and the `magasins` table:
```bash
# 22. Declare the warehouse and the magasins table as resources of the app
databricks apps create-update dbxlab-m05-app -p dbxlab --json '{"update_mask": "resources", "app": {"resources": [
  {"name": "sql-warehouse", "sql_warehouse": {"id": "'"$DBXLAB_WAREHOUSE_ID"'", "permission": "CAN_USE"}},
  {"name": "table", "uc_securable": {"securable_full_name": "dbxlab.m05.magasins",
                                     "securable_type": "TABLE", "permission": "SELECT"}}]}}'
```

Output of command #22:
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

Redeploying the app:
```bash
# 23. Redeploy the app
databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app2 -p dbxlab
```

Output of command #23:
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

Reading the output:
- **Both resources are declared**: the response lists the warehouse and the table, and specifies the table type (`securable_kind`: `TABLE_DELTA`).

Page text after redeployment:

```text
user=88939840-9805-46fd-8ad0-019715a9f922
state=StatementState.SUCCEEDED
[['Est', '5'], ['IDF', '7'], ['Nord', '6'], ['Ouest', '12'], ['Sud', '10']]
```

Reading the output:
- **The query succeeds**: the state is `SUCCEEDED`. The 5 regions total 40 stores, which is the number of rows in the `magasins` table.
- **Declaring the table is enough**: the error concerned `USE CATALOG`, and the Lab runs no `GRANT`. The read succeeds as soon as the table is declared as a resource. The documentation explains it: on declaration, Databricks itself grants the app's service principal `USE CATALOG`, `USE SCHEMA` and `SELECT`. This requires that the person declaring the resource has `MANAGE` on each object, or that all account users already hold this permission. 

**Step 4, stopping.** Command #24 stops the app, which is billed while it runs.

The commands:
```bash
# 24. Stop the app, which is billed while it runs
databricks apps stop dbxlab-m05-app -p dbxlab
```

Output of command #24:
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

Reading the output:
- **The app keeps its configuration**: compute changes to `STOPPED`. Both resources remain declared, and `default_source_code_path` now points to `app2`.

# Module cleanup

The cleanup removes what the module created:
- the app `dbxlab-m05-app`; deleting it also deletes its dedicated service principal 
- the two dashboards and the two Genie Agents, `dbxlab-m05-brut` and `dbxlab-m05-semantique`, moved to the trash
- the permissions granted to the service principal `dbxlab-m05-sp` on the `dbxlab` catalog, on the `system` catalog, on the `system.ai` schema and on the MCP server `system.ai.genie_one_mcp`. This also covers the `MANAGE` permission granted to the administrator on `system.ai`
- the service principal `dbxlab-m05-sp`, at the account level
- the shared folder `/Workspace/Shared/dbxlab/m05`, with the sources of both apps
- the `dbxlab.m05` schema, with its tables, its metric view, its `calculate_bmi` function and the permissions on them
- the local machine directory, as well as the module's environment variables and shell functions

The `dbxlab-wh` warehouse is only stopped, because the whole series uses it.


The commands:
```bash
# 1. Delete the app dbxlab-m05-app, with its dedicated service principal
databricks apps delete dbxlab-m05-app -p dbxlab

# 2. Move the two dashboards to the trash
databricks api delete "/api/2.0/lakeview/dashboards/$DASH_ID" -p dbxlab
databricks api delete "/api/2.0/lakeview/dashboards/$DASH_COPY_ID" -p dbxlab

# 3. Move the two Genie Agents to the trash
for s in "$SPACE_A" "$SPACE_B"; do
  [ -n "$s" ] && databricks genie trash-space "$s" -p dbxlab
done

# 4. Revoke the permissions granted to the service principal dbxlab-m05-sp and to the administrator
databricks grants update mcp_service system.ai.genie_one_mcp -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "remove": ["EXECUTE"]}]}'

databricks grants update schema system.ai -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "remove": ["USE_SCHEMA"]}, {"principal": "'"$ME"'", "remove": ["MANAGE"]}]}'

databricks grants update catalog system -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "remove": ["USE_CATALOG"]}]}'

databricks grants update catalog dbxlab -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "remove": ["USE_CATALOG"]}]}'

# 5. Delete the service principal dbxlab-m05-sp, at the account level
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

# 6. Delete the module's shared folder (sources of both apps)
databricks workspace delete /Workspace/Shared/dbxlab/m05 --recursive -p dbxlab
```

The SQL query, to run on the `dbxlab-wh` warehouse before stopping it:
```sql
-- 7. Drop the m05 schema with its tables, its metric view and its function
DROP SCHEMA IF EXISTS dbxlab.m05 CASCADE;
```

The commands:
```bash
# 8. Get the SQL warehouse ID
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 9. Stop the SQL warehouse (it is kept for the following modules)
databricks warehouses stop "$WH_ID" -p dbxlab

# 10. Delete the module's local directory
cd ..
rm -rf m05

# 11. Delete the module's environment variables and shell functions
unset DBXLAB_WORKSPACE_URL DBXLAB_WORKSPACE_ID DBXLAB_ACCOUNT_ID DBXLAB_WAREHOUSE_ID
unset SP_CLIENT_APP_ID SP_CLIENT_ID SP_CLIENT_SECRET SP_TOKEN
unset TAG_KEY TAG_VALUE WH_ID PAYLOAD RS ETAG ME SDK
unset SPACE_A SPACE_B DASH_ID DASH_COPY_ID CONV_ID MSG_ID ATT_ID
unset -f reader_token reader_sql sp_genie
```

# Summary

## What we did

In this module, we:
- tagged queries with `SET QUERY_TAGS`, then found their text and duration in `system.query.history`, without the `SET` query itself
- cut a query off after 5 seconds with a session `STATEMENT_TIMEOUT`, without touching the shared warehouse
- saw a Python UDF refuse a service principal's call without `EXECUTE`, then accept it after a single `GRANT`
- grouped timestamps into 15-minute buckets with `time_bucket`, and saw each boundary open a new bucket
- exported a dashboard to JSON, recreated a copy from that file alone, and saw the publication embed the editor's credentials by default
- saw a filter set on the `magasins` dataset restrict a chart of the `ventes` dataset, without writing a join
- created two Genie Agents through the API, asked a question through the CLI and reviewed the generated SQL, which reads `MEASURE(ca_net)` from `ventes_mv`
- saw an agent shared with `CAN_READ` alone fail with `TABLES_MISSING_EXCEPTION`, then answer after a `GRANT SELECT` on the schema
- queried Genie One from a local MCP client, through its four tools, with a question handled asynchronously
- gave a service principal `EXECUTE` on the MCP server `system.ai.genie_one_mcp`, and saw the call succeed without finding the data in `dbxlab`
- opened, from a Genie One answer, the Genie Ontology snippets that produced it
- asked 8 questions, 3 times each, to two agents: 13 correct answers out of 24 without a semantic layer, and 24 out of 24 with one
- deployed a one-page app, saw the platform assign it a service principal and a port, then saw the `127.0.0.1` variant respond too
- saw an app fail for lack of `USE CATALOG` with the warehouse alone, then read the table once it was declared as a resource

## My point of view

This module shows that every way of serving data reads with an identity: that of the session, of the editor of a dashboard, of an agent or of an app. 

Here is what I take away:
- **The query tag relies on a convention**:
    - It attributes the cost of a shared warehouse to a team. But a client that does not set it stays anonymous, and the history arrives about an hour late. 
    - The tag must be enforced in the connections of BI tools and jobs, and reserved for chargebacks.
- **The warehouse timeout is not a ceiling**:
    - The session value takes precedence over those of the warehouse and the workspace: a session can extend the limit as much as shorten it. 
    - Changing the warehouse value restarts it. 
    - Set it outside peak hours, and monitor long-running queries in `system.query.history`.
- **Lakehouse//RT still needs evaluating**:
    - It is in Beta, is enabled by the account team, and is limited to `SELECT` and CTAS statements, to 2 minutes per query and to certain table types, with no Genie. 
    - For a heavily used dashboard, a well-sized serverless warehouse remains the best choice as of late November 2026.
- **Publishing a dashboard means lending your permissions**:
    - By default, readers see the data with the editor's permissions. 
    - For row filters to apply to each person, publish without the editor's credentials, and grant the permissions. 
    - The dashboard JSON can be versioned like code.
- **An agent needs two permissions, and inherits from its folder**:
    - Sharing the agent does not grant access to the data, and `SELECT` alone does not grant access to the agent. 
    - Agent B inherited `CAN_MANAGE` for the `users` group, from its folder under `/Workspace/Shared`. 
    - Agents should be placed in folders with controlled permissions, and both permissions granted to the same group.
- **The semantic layer changes Genie's answers**:
    - On this dataset, the agent connected to the raw tables gave 13 correct answers out of 24, including 3 of the 12 attempts on the questions that tell agents apart. The agent with the semantic layer gave 24 out of 24. 
    - The test remains limited: two agents, 8 questions and synthetic data. 
    - Do not connect an agent to raw tables. Give it a metric view, comments and an instruction, then measure its quality by asking the same questions again, because its SQL varies from one attempt to the next.
- **An app sees only what is declared to it, and costs money as long as it runs**:
    - It acts under its own service principal, and declaring the table as a resource was enough to read it. 
    - Declare resources with Terraform or bundles, stop apps when they are unused, and account for the limit of 100 apps per workspace. 
    - The `127.0.0.1` variant responded, but follow the `0.0.0.0` guidance: undocumented behavior can change.

# Glossary

- **Databricks Apps**: Data and AI applications hosted on the Databricks serverless platform.
- **Genie Agents**: Genie spaces by domain, which the data team configures with data, metrics, business rules and verified answers.
- **Genie Code**: The coding assistant of the Databricks platform.
- **Genie One**: Genie interface for business users, powered by Genie Agents.
- **Lakehouse//RT**: Serverless SQL warehouse type, intended for low-latency, high-concurrency reads.
- **MCP (Model Context Protocol)**: Protocol that lets an agent query data, search documents and call external services.
- **Model Serving**: Databricks service that hosts models so they can be called.
- **Query tag**: Key-value label set on SQL queries and found in their history, for example to attribute costs.
- **Snippet (Genie Ontology)**: Knowledge fragment that Genie Ontology draws from the workspace.
- **UDF (User-Defined Function)**: User-written function, called from a query or a process, returning a scalar value.
- **UDTF (User-Defined Table Function)**: User-written function, invoked in the `FROM` clause of a query and returning a full table.

# Appendix: commands by section

Each block repeats the commands, queries or code of a Lab, without their outputs, in the order they appear in the article. Read the section before running it, and proceed step by step to compare your results with those of the article. If a command waits for input, the lines pasted after it may not run as expected.

> [!Note]
> The commands in the [Module cleanup](#module-cleanup) section are deliberately absent from this appendix, because they delete objects. Commands #29 and #30 of the "Genie One from a local MCP client" Lab, which delete conversations to replay the Lab, are absent as well.

## Module initialization

Back to the section: [Lab: module initialization](#lab-module-initialization).

- Permissions required to change the warehouse tags: a user authorized to modify them.
- Command #20 creates the local `m05` directory and moves into it: run the following commands of the module from this directory.
- Keep the same terminal for the whole module: the Labs reuse its variables and shell functions.

The commands:
```bash
# 1. Define the tag to set
TAG_KEY="module"
TAG_VALUE="m05"

# 2. Get the warehouse ID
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
CREATE SCHEMA IF NOT EXISTS dbxlab.m05 COMMENT 'dbxlab - module m05';
```

The SQL queries:
```sql
-- 8. Create the dataset
-- Table magasins
CREATE OR REPLACE TABLE dbxlab.m05.magasins AS
SELECT CAST(id AS INT) AS magasin_id,
       concat('Ville-', lpad(CAST(id AS STRING), 2, '0')) AS ville,
       element_at(array('IDF', 'Nord', 'Est', 'Ouest', 'Sud'),
                  -- deterministic draw of the region
                  CAST(pmod(xxhash64(id, 'region'), 5) AS INT) + 1) AS region
FROM range(1, 41);

-- Table produits
CREATE OR REPLACE TABLE dbxlab.m05.produits AS
SELECT CAST(id AS INT) AS produit_id,
       concat('Produit-', lpad(CAST(id AS STRING), 3, '0')) AS libelle,
       element_at(array('Alimentaire', 'Boissons', 'Hygiène', 'Maison',
                        'Jardin', 'Textile', 'Jouets', 'High-tech'),
                  CAST(pmod(xxhash64(id, 'categorie'), 8) AS INT) + 1) AS categorie,
       -- price from 5.00 to 199.99
       CAST(5 + pmod(xxhash64(id, 'prix'), 19500) / 100 AS DECIMAL(7,2)) AS prix_catalogue
FROM range(1, 501);

-- Table clients
CREATE OR REPLACE TABLE dbxlab.m05.clients AS
SELECT id AS client_id,
       -- 20% PRO customers
       IF(pmod(xxhash64(id, 'segment'), 10) < 2, 'PRO', 'PART') AS segment,
       date_add(DATE'2023-01-01', CAST(pmod(xxhash64(id, 'inscription'), 1400) AS INT)) AS date_inscription
FROM range(1, 200001);

-- Table ventes
CREATE OR REPLACE TABLE dbxlab.m05.ventes AS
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
JOIN dbxlab.m05.produits p ON v.produit_id = p.produit_id;
```

The SQL queries:
```sql
-- 9. Create raw copies of the four tables, before adding any comments
CREATE TABLE dbxlab.m05.brut_ventes   AS SELECT * FROM dbxlab.m05.ventes;
CREATE TABLE dbxlab.m05.brut_clients  AS SELECT * FROM dbxlab.m05.clients;
CREATE TABLE dbxlab.m05.brut_magasins AS SELECT * FROM dbxlab.m05.magasins;
CREATE TABLE dbxlab.m05.brut_produits AS SELECT * FROM dbxlab.m05.produits;
```

The SQL queries:
```sql
-- 10. Add a comment to the statut column of the ventes table
ALTER TABLE dbxlab.m05.ventes ALTER COLUMN statut COMMENT
  'VALIDEE : vente conservée. RETOURNEE : article rendu et remboursé. ANNULEE : vente annulée avant encaissement. Seules les ventes VALIDEE entrent dans le chiffre d''affaires.';

-- 11. Add a comment to the taux_remise column of the ventes table
ALTER TABLE dbxlab.m05.ventes ALTER COLUMN taux_remise COMMENT 'Taux de remise appliqué à la vente, entre 0 et 0,20 (0,10 = 10 %).';

-- 12. Add a comment to the prix_unit column of the ventes table
ALTER TABLE dbxlab.m05.ventes ALTER COLUMN prix_unit COMMENT 'Prix unitaire avant remise, en euros.';

-- 13. Add a comment to the qte column of the ventes table
ALTER TABLE dbxlab.m05.ventes ALTER COLUMN qte COMMENT 'Quantité vendue.';

-- 14. Add a comment to the segment column of the clients table
ALTER TABLE dbxlab.m05.clients ALTER COLUMN segment COMMENT 'PART : particulier. PRO : professionnel.';

-- 15. Add a comment to the region column of the magasins table
ALTER TABLE dbxlab.m05.magasins ALTER COLUMN region COMMENT 'Région commerciale du magasin.';

-- 16. Describe the ventes table (expected: the comments are present)
DESCRIBE TABLE dbxlab.m05.ventes;

-- 17. Describe the brut_ventes table (expected: no comments)
DESCRIBE TABLE dbxlab.m05.brut_ventes;
```

The SQL queries:
```sql
-- 18. Create the metric view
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

-- 19. Read the net revenue and average order value for the first three months
SELECT mois, MEASURE(ca_net) AS ca_net, MEASURE(panier_moyen) AS panier_moyen
FROM dbxlab.m05.ventes_mv GROUP BY ALL ORDER BY mois LIMIT 3;
```

The commands:
```bash
# 20. Create the module's local folder and move into it
mkdir -p m05 && cd m05

# 21. Create the module folder in the shared workspace
databricks workspace mkdirs /Workspace/Shared/dbxlab/m05 -p dbxlab

# 22. Get the URL and identifier of the workspace, then the identifier of the account
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
export DBXLAB_WORKSPACE_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.workspace_id.value')
export DBXLAB_ACCOUNT_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.account_id.value')

# 23. Get the identifier of the warehouse dbxlab-wh
export DBXLAB_WAREHOUSE_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')
```

The commands:
```bash
# 24. Create the service principal dbxlab-m05-sp
# (id: internal identifier of the service principal, applicationId: OAuth client identifier)
databricks service-principals create --display-name dbxlab-m05-sp -p dbxlab -o json \
  | jq '{id, applicationId, displayName}'

# 25. Get the OAuth client identifier (applicationId)
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m05-sp'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 26. Check the variable (a length of 4 indicates a null value)
echo "length: ${#SP_CLIENT_APP_ID}"

# 27. Get the internal identifier of the service principal (id)
export SP_CLIENT_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m05-sp'" \
  -o json -p dbxlab | jq -r '.[0] | .id')

# 28. Check the variable (a length of 4 indicates a null value)
echo "length: ${#SP_CLIENT_ID}"

# 29. Create an OAuth secret valid for 5 days and retrieve it
export SP_CLIENT_SECRET=$(databricks service-principal-secrets-proxy create "$SP_CLIENT_ID" \
  --lifetime "432000s" -o json --profile dbxlab | jq -r '.secret')

# 30. Check the variable (a length of 4 indicates a null value)
echo "length: ${#SP_CLIENT_SECRET}"

# 31. Prepare the current user's roles on the service principal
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

# 32. Apply the roles to the service principal
databricks api put /api/2.0/preview/accounts/access-control/rule-sets --json @rs.json -p dbxlab

# 33. Start the warehouse (it must be running for the permission update to work)
databricks warehouses start $DBXLAB_WAREHOUSE_ID -p dbxlab

# 34. Grant the service principal permission to use the warehouse
databricks permissions update warehouses "$DBXLAB_WAREHOUSE_ID" -p dbxlab --json \
  '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'

# 35. Stop the warehouse
databricks warehouses stop $DBXLAB_WAREHOUSE_ID -p dbxlab

# 36. Define the function that gets a one-hour M2M token, kept in the shell
reader_token() {
  export SP_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
    -d grant_type=client_credentials -d scope=all-apis | jq -r .access_token)
}

# 37. Define the function that runs a SQL query on behalf of the reader
reader_sql() {
  jq -n --arg wh "$DBXLAB_WAREHOUSE_ID" --arg s "$1" '{warehouse_id: $wh, statement: $s, wait_timeout: "30s"}' \
  | curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
      -H "Content-Type: application/json" -d @- \
  | jq '{state: .status.state, rows: .result.data_array, error: .status.error.message}'
}

# 38. Get a token, then run a query on behalf of the reader (expected: the applicationId, not the administrator's address)
reader_token && reader_sql "SELECT current_user()"
```

## SQL engines: query tags

Back to the section: [Find your queries by tag](#finding-your-queries-by-tag).

- Run queries #1 to #4 in the same SQL editor session, because the tags are set on the session.
- Run queries #5 and #6 about an hour later.
- Only admins have access to `system.query.history`.

The SQL queries:
```sql
-- 1. Set the query tags team and module on the current session
SET QUERY_TAGS['team'] = 'dbxlab', QUERY_TAGS['module'] = 'm05';

-- 2. Read the net revenue by region from the metric view
SELECT region, MEASURE(ca_net) FROM dbxlab.m05.ventes_mv GROUP BY ALL;

-- 3. Read the average order value by category from the metric view
SELECT categorie, MEASURE(panier_moyen) FROM dbxlab.m05.ventes_mv GROUP BY ALL;

-- 4. Read the number of active customers from the metric view
SELECT MEASURE(clients_actifs) FROM dbxlab.m05.ventes_mv;
```

An hour later, the SQL queries:
```sql
-- 5. List the history queries tagged team = dbxlab (expected: queries #2 to 4)
SELECT statement_id, execution_status, total_duration_ms, query_tags, statement_text
FROM system.query.history
WHERE query_tags['team'] = 'dbxlab' ORDER BY start_time;

-- 6. Count the history queries tagged team = dbxlab
SELECT COUNT(*) FROM system.query.history
WHERE MAP_CONTAINS_KEY(query_tags, 'team') AND query_tags['team'] = 'dbxlab';
```

## SQL engines: timeout

Back to the section: [Stop a query that runs too long](#cutting-off-a-query-that-runs-too-long).

- Query #8 is stopped on purpose: run the queries one by one in the same session, then run #9 to restore the limit.

The SQL queries:
```sql
-- 7. Limit the duration of queries in the current session to 5 seconds
SET STATEMENT_TIMEOUT = 5;

-- 8. Run a query that takes more than 5 seconds
SELECT COUNT(*) FROM samples.tpch.lineitem a
JOIN samples.tpch.lineitem b ON a.l_partkey = b.l_partkey;

-- 9. Reset the session limit to the system default (172,800 seconds)
SET STATEMENT_TIMEOUT = 172800;
```

## SQL engines: Python UDF

Back to the section: [A Python UDF governed like a table](#a-python-udf-governed-like-a-table).

- In queries #12, #13, and #15, replace `<application-id>` with the value of the variable `SP_CLIENT_APP_ID`.
- Command #14 is rejected on purpose.
- The SQL queries run on the warehouse `dbxlab-wh`, and the Bash commands run on your workstation: follow the order of the blocks.
- If a call is rejected because the token has expired, rerun `reader_token`.

The SQL queries (replace `<application-id>` with the value of the variable `SP_CLIENT_APP_ID`):
```sql
-- 10. Create the Python function
CREATE FUNCTION dbxlab.m05.calculate_bmi(weight_kg DOUBLE, height_m DOUBLE)
RETURNS DOUBLE
LANGUAGE PYTHON
AS $$
return weight_kg / (height_m ** 2)
$$;

-- 11. Call the Python function
SELECT h, w, dbxlab.m05.calculate_bmi(w, h) AS bmi
FROM VALUES (1.75, 70.0), (1.62, 55.0) AS t(h, w);

-- 12. Grant the service principal the USE CATALOG privilege on the catalog
GRANT USE CATALOG ON CATALOG dbxlab TO `<application-id>`;

-- 13. Grant the service principal the USE SCHEMA privilege on the schema
GRANT USE SCHEMA ON SCHEMA dbxlab.m05 TO `<application-id>`;
```

The command:
```bash
# 14. Call the function on behalf of the reader (expected: a denial, since there is no privilege on the function)
reader_sql "SELECT dbxlab.m05.calculate_bmi(70.0, 1.75)"
```

The SQL query:
```sql
-- 15. Grant the service principal the EXECUTE privilege on the function
GRANT EXECUTE ON FUNCTION dbxlab.m05.calculate_bmi TO `<application-id>`;
```

The command:
```bash
# 16. Call the function again on behalf of the reader (expected: about 22.86)
reader_sql "SELECT dbxlab.m05.calculate_bmi(70.0, 1.75)"
```

## SQL engines: time_bucket

Back to the section: [Aggregate by 15-minute bucket](#aggregating-by-15-minute-bucket).

The SQL queries:
```sql
-- 17. Compute the 15-minute bucket of a timestamp
SELECT time_bucket(INTERVAL '15' MINUTE, TIMESTAMP '2024-01-01 11:27:00') AS bucket;

-- 18. Count six timestamps per 15-minute bucket
SELECT time_bucket(INTERVAL '15' MINUTE, ts) AS bucket, COUNT(*) AS n
FROM VALUES (TIMESTAMP '2024-01-01 11:02:00'), (TIMESTAMP '2024-01-01 11:14:59'),
            (TIMESTAMP '2024-01-01 11:15:00'), (TIMESTAMP '2024-01-01 11:27:00'),
            (TIMESTAMP '2024-01-01 11:29:59'), (TIMESTAMP '2024-01-01 11:30:00') AS t(ts)
GROUP BY ALL ORDER BY bucket;
```

## Genie: create the two agents

Back to the section: [Conversational analytics and BI: dashboards, Genie Agents, Genie One, Genie Ontology](#conversational-analytics-and-bi-dashboards-genie-agents-genie-one-genie-ontology).

- The commands use the variable `DBXLAB_WAREHOUSE_ID` from the initialization and write their files to the current directory.

The commands to create agent A:
```bash
# 1. Write the configuration of agent A to payload_a.json (four raw tables, no instruction)
cat > payload_a.json <<EOF
{
    "title": "dbxlab-m05-brut",
    "warehouse_id": "${DBXLAB_WAREHOUSE_ID}",
    "parent_path": "/Workspace/Shared/dbxlab/m05",
    "serialized_space": "{\"version\":1,\"data_sources\":{\"tables\":[{\"identifier\":\"dbxlab.m05.brut_clients\"},{\"identifier\":\"dbxlab.m05.brut_magasins\"},{\"identifier\":\"dbxlab.m05.brut_produits\"},{\"identifier\":\"dbxlab.m05.brut_ventes\"}]}}"
}
EOF

# 2. Create agent A
databricks api post /api/2.0/genie/spaces -p dbxlab --json @payload_a.json
```

The commands to create agent B:
```bash
# 3. Write the configuration of agent B to payload_b.json (four commented tables, the metric view, and the text instruction)
cat > payload_b.json <<EOF
{
    "title": "dbxlab-m05-semantique",
    "warehouse_id": "${DBXLAB_WAREHOUSE_ID}",
    "parent_path": "/Workspace/Shared/dbxlab/m05",
    "serialized_space": "{\"version\":1,\"data_sources\":{\"tables\":[{\"identifier\":\"dbxlab.m05.clients\"},{\"identifier\":\"dbxlab.m05.magasins\"},{\"identifier\":\"dbxlab.m05.produits\"},{\"identifier\":\"dbxlab.m05.ventes\"},{\"identifier\":\"dbxlab.m05.ventes_mv\"}]},\"instructions\":{\"text_instructions\":[{\"id\":\"7f3c9a2e4b1d4e8f9a0c5d6e7f8a9b0c\",\"content\":[\"Le chiffre d'affaires s'entend toujours net : ventes au statut VALIDEE, quantité × prix unitaire × (1 − taux de remise). Pour le chiffre d'affaires, le panier moyen et les clients actifs, utiliser la metric view dbxlab.m05.ventes_mv. Les périodes portent sur date_vente.\"]}]}}"
}
EOF

# 4. Create agent B
databricks api post /api/2.0/genie/spaces -p dbxlab --json @payload_b.json
```

The commands to list and export:
```bash
# 5. List the module's agents
databricks genie list-spaces -p dbxlab -o json | jq '.spaces[] | select(.title | startswith("dbxlab-m05")) | {space_id, title}'

# 6. Get the identifier of agent A
export SPACE_A=$(databricks genie list-spaces -p dbxlab -o json | jq -r '.spaces[] | select(.title == "dbxlab-m05-brut") | .space_id')

# 7. Get the identifier of agent B
export SPACE_B=$(databricks genie list-spaces -p dbxlab -o json | jq -r '.spaces[] | select(.title == "dbxlab-m05-semantique") | .space_id')

# 8. Export the full configuration of each agent, then display its top-level keys
for s in A B; do
  id=$([ "$s" = A ] && echo "$SPACE_A" || echo "$SPACE_B")
  databricks api get "/api/2.0/genie/spaces/$id?include_serialized_space=true" -p dbxlab \
    > "agent_$s.json"
  jq -r '.serialized_space | fromjson | keys' "agent_$s.json"
done
```

## BI: dashboard in JSON

Back to the section: [A dashboard is a JSON document](#a-dashboard-is-a-json-document).

- First create the dashboard `dbxlab-m05-dash` in the interface, as the Lab describes.
- Command #14 publishes the dashboard with the default publisher's credentials, and command #15 unpublishes it: run both.

Then, the Lakeview API commands ([official documentation](https://docs.databricks.com/aws/en/dashboards/tutorials/dashboard-crud-api)):
```bash
# 9. Get the identifier of the dashboard dbxlab-m05-dash
export DASH_ID=$(databricks api get /api/2.0/lakeview/dashboards -p dbxlab | jq -r '.dashboards[] | select(.display_name == "dbxlab-m05-dash") | .dashboard_id')

# 10. Save the dashboard definition to dbxlab-m05-dash.json
databricks api get "/api/2.0/lakeview/dashboards/$DASH_ID" -p dbxlab > dbxlab-m05-dash.json

# 11. Display the pages and datasets of the dashboard
jq -r '.serialized_dashboard | fromjson | {pages: [.pages[]?.displayName], datasets: [.datasets[]?.displayName]}' dbxlab-m05-dash.json

# 12. Create the dashboard dbxlab-m05-dash-copy from dbxlab-m05-dash.json
databricks api post /api/2.0/lakeview/dashboards -p dbxlab \
  --json "$(jq -c '{display_name: "dbxlab-m05-dash-copy", warehouse_id, parent_path, serialized_dashboard}' dbxlab-m05-dash.json)" \
  | jq '{dashboard_id, display_name}'

# 13. Get the identifier of the dashboard dbxlab-m05-dash-copy
export DASH_COPY_ID=$(databricks api get /api/2.0/lakeview/dashboards -p dbxlab | jq -r '.dashboards[] | select(.display_name == "dbxlab-m05-dash-copy") | .dashboard_id')

# 14. Publish the dashboard dbxlab-m05-dash without specifying embed_credentials, and display the default value
databricks api post "/api/2.0/lakeview/dashboards/$DASH_ID/published" -p dbxlab \
  --json "{\"warehouse_id\": \"$DBXLAB_WAREHOUSE_ID\"}" | jq '{embed_credentials, warehouse_id}'

# 15. Unpublish the dashboard dbxlab-m05-dash
databricks api delete "/api/2.0/lakeview/dashboards/$DASH_ID/published" -p dbxlab
```

## Genie: one question via the CLI

Back to the section: [One question via the CLI, and the SQL of the answer](#a-question-through-the-cli-and-the-sql-of-the-answer).

The commands:
```bash
# 16. Ask agent B the question, wait for the COMPLETED status, and save the answer to e9.json
databricks genie start-conversation "$SPACE_B" "Quel est le chiffre d'affaires net de 2025 ?" -p dbxlab -o json > e9.json

# 17. Display a summary of the answer: identifiers, status, text, and SQL of each attachment
jq '{conversation_id, message_id: (.message_id // .id), status, attachments: [.attachments[]? | {attachment_id, text: .text.content, sql: .query.query}]}' e9.json

# 18. Get the identifiers of the conversation, the message, and the attachment that carries the SQL
export CONV_ID=$(jq -r .conversation_id e9.json)
export MSG_ID=$(jq -r '.message_id // .id' e9.json)
export ATT_ID=$(jq -r '[.attachments[]? | select(.query) | .attachment_id][0]' e9.json)

# 19. Check the status of the message
databricks genie get-message "$SPACE_B" "$CONV_ID" "$MSG_ID" -p dbxlab -o json | jq '.status'

# 20. Get the result of the SQL query of the attachment
databricks genie get-message-attachment-query-result "$SPACE_B" "$CONV_ID" "$MSG_ID" "$ATT_ID" -p dbxlab -o json \
| jq '.statement_response.result.data_array // .'
```

## Genie: sharing with the service principal

Back to the section: [Seeing the agent is not enough](#seeing-the-agent-is-not-enough).

- The service principal must already have `USE CATALOG` and `USE SCHEMA`, granted by queries #12 and #13 of the Lab "A Python UDF governed like a table".
- Using Genie as a service principal is billed.
- The failure of command #24 is expected, since there is no `SELECT` on the data.
- In query #25, replace `<application-id>` with the value of the variable `SP_CLIENT_APP_ID`.

The sharing commands:
```bash
# 21. Grant the service principal the CAN_READ permission on agent B
databricks api patch "/api/2.0/permissions/genie/${SPACE_B}" -p dbxlab --json "{
  \"access_control_list\": [
    {
      \"service_principal_name\": \"${SP_CLIENT_APP_ID}\",
      \"permission_level\": \"CAN_READ\"
    }
  ]
}"

# 22. Check the service principal's permission on agent B
databricks api get "/api/2.0/permissions/genie/${SPACE_B}" -p dbxlab \
  | jq '.access_control_list[] | select(.service_principal_name != null and .display_name == "dbxlab-m05-sp")'
```

The commands to ask the question on behalf of the service principal ([Conversation API](https://docs.databricks.com/aws/en/genie/conversation-api)):
```bash
# 23. Define the function that asks agent B a question on behalf of the service principal
sp_genie() {
  reader_token
  local r cid mid st i
  r=$(jq -n --arg c "$1" '{content: $c}' \
      | curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/genie/spaces/$SPACE_B/start-conversation" \
          -H "Authorization: Bearer $SP_TOKEN" -H "Content-Type: application/json" -d @-)
  cid=$(echo "$r" | jq -r '.conversation_id // empty'); mid=$(echo "$r" | jq -r '.message_id // empty')
  # Display the error if the conversation is rejected right away
  [ -z "$mid" ] && { echo "$r" | jq '{error_code, message}'; return; }
  # Poll the status every 5 seconds, and give up after 10 minutes
  for i in $(seq 1 120); do
    sleep 5
    r=$(curl -s "$DBXLAB_WORKSPACE_URL/api/2.0/genie/spaces/$SPACE_B/conversations/$cid/messages/$mid" \
          -H "Authorization: Bearer $SP_TOKEN")
    st=$(echo "$r" | jq -r .status)
    case "$st" in COMPLETED|FAILED|CANCELLED) break;; esac
  done
  echo "$r" | jq '{status, error, attachments: [.attachments[]? | {text: .text.content, sql: .query.query}]}'
}

# 24. Ask agent B the question on behalf of the service principal (expected: a failure, since there is no SELECT on the data)
sp_genie "Quel est le chiffre d'affaires net de 2025 ?"
```

The SQL query (replace `<application-id>` with the value of the variable `SP_CLIENT_APP_ID`):
```sql
-- 25. Grant the service principal the SELECT privilege on the schema dbxlab.m05
GRANT SELECT ON SCHEMA dbxlab.m05 TO `<application-id>`;
```

The command:
```bash
# 26. Ask the question again on behalf of the service principal (expected: the COMPLETED status, with SQL)
sp_genie "Quel est le chiffre d'affaires net de 2025 ?"
```

## Genie One: local MCP client

Back to the section: [Genie One from a local MCP client](#genie-one-from-a-local-mcp-client).

- Save the Python code to the file `genie_one_mcp.py` before running command #28, from the same directory.
- Commands #29 and #30, which delete conversations to replay the Lab, are not repeated here.

Contents of the file **genie_one_mcp.py**:
```python
# genie_one_mcp.py: ask Genie One a question through its GA MCP server
import asyncio, json, os, sys
import httpx
from databricks.sdk import WorkspaceClient
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

# With the --sp option, authenticate as the service principal dbxlab-m05-sp;
# otherwise, use the user's dbxlab OAuth profile
AS_SP = "--sp" in sys.argv
w = (WorkspaceClient(host=os.environ["DBXLAB_WORKSPACE_URL"], client_id=os.environ["SP_CLIENT_APP_ID"],
                     client_secret=os.environ["SP_CLIENT_SECRET"]) if AS_SP
     else WorkspaceClient(profile="dbxlab"))
# URL of the GA MCP server of Genie One
URL = (f"{w.config.host}/ai-gateway/mcp-services/system.ai.genie_one_mcp"
       f"?o={os.environ['DBXLAB_WORKSPACE_ID']}")
QUESTION = "Quel est le chiffre d'affaires net par région en 2025 ?"

async def main():
    # Authorization header, never displayed
    headers = w.config.authenticate()
    async with httpx.AsyncClient(headers=headers) as http_client:
        async with streamable_http_client(URL, http_client=http_client) as (read, write):
            async with ClientSession(read, write) as s:
                await s.initialize()
                tools = {t.name: t for t in (await s.list_tools()).tools}
                # Display the name of each tool and the schema of its arguments
                for t in tools.values():
                    print(t.name, json.dumps(t.input_schema.get("properties", {}), ensure_ascii=False))
                ask = tools["genie_ask"].input_schema
                # Take the first required argument of genie_ask
                arg = ask.get("required", list(ask["properties"]))[0]
                r = await s.call_tool("genie_ask", {arg: QUESTION})
                text = r.content[0].text
                print("ask:", text[:800])
                state = json.loads(text)
                poll = tools["genie_poll_response"].input_schema.get("required", [])
                # Poll the status every 5 seconds, for at most 5 minutes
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

The commands:
```bash
# 27. Display the versions of the mcp and databricks-sdk packages
uv run --with mcp --with databricks-sdk python -c "import importlib.metadata as m; print(m.version('mcp'), m.version('databricks-sdk'))"

# 28. Run the genie_one_mcp.py script with the user's profile
uv run --with mcp --with httpx --with databricks-sdk python genie_one_mcp.py
```

## Genie One: permissions on the MCP server

Back to the section: [The MCP server is a Unity Catalog object](#the-mcp-server-is-a-unity-catalog-object).

- The commands are run by the metastore admin.
- Command #36 reuses the `genie_one_mcp.py` script from the previous Lab.

The commands:
```bash
# 31. Get the administrator's username
ME=$(databricks current-user me -p dbxlab | jq -r .userName)

# 32. Grant the administrator the MANAGE privilege on the system.ai schema
databricks grants update schema system.ai -p dbxlab \
  --json '{"changes": [{"principal": "'"$ME"'", "add": ["MANAGE"]}]}'

# 33. Grant the service principal the USE_CATALOG privilege on the system catalog
databricks grants update catalog system -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "add": ["USE_CATALOG"]}]}'

# 34. Grant the service principal the USE_SCHEMA privilege on the system.ai schema
databricks grants update schema system.ai -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "add": ["USE_SCHEMA"]}]}'

# 35. Grant the service principal the EXECUTE privilege on the MCP service system.ai.genie_one_mcp
databricks grants update mcp_service system.ai.genie_one_mcp -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "add": ["EXECUTE"]}]}'

# 36. Run the genie_one_mcp.py script on behalf of the service principal
uv run --with mcp --with httpx --with databricks-sdk python genie_one_mcp.py --sp
```

## Genie: semantic test

Back to the section: [Does the semantic layer help Genie?](#does-the-semantic-layer-help-genie).

- Compute the reference and control values (queries #37 to 50) on the warehouse.
- Command #53 asks 48 questions: allow about 25 minutes if each answer takes half a minute.
- Scoring is then done according to the rule described in the section.

The SQL queries:
```sql
-- 37. Compute the reference for Q1: net revenue for 2025
SELECT ROUND(SUM(qte * prix_unit * (1 - taux_remise)), 2) AS ca_net
FROM dbxlab.m05.ventes
WHERE statut = 'VALIDEE' AND date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31';

-- 38. Compute the reference for Q2: net revenue by region in the third quarter of 2026
SELECT m.region, ROUND(SUM(v.qte * v.prix_unit * (1 - v.taux_remise)), 2) AS ca_net
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
WHERE v.statut = 'VALIDEE' AND v.date_vente BETWEEN DATE'2026-07-01' AND DATE'2026-09-30'
GROUP BY m.region ORDER BY m.region;

-- 39. Compute the reference for Q3: average order value in September 2026
SELECT ROUND(SUM(qte * prix_unit * (1 - taux_remise)) / COUNT(*), 2) AS panier_moyen
FROM dbxlab.m05.ventes
WHERE statut = 'VALIDEE' AND date_vente BETWEEN DATE'2026-09-01' AND DATE'2026-09-30';

-- 40. Compute the reference for Q4: active customers in October 2026
SELECT COUNT(DISTINCT client_id) AS clients_actifs
FROM dbxlab.m05.ventes
WHERE statut = 'VALIDEE' AND date_vente BETWEEN DATE'2026-10-01' AND DATE'2026-10-31';

-- 41. Compute the reference for Q5: the top two categories by net revenue in 2026
SELECT p.categorie, ROUND(SUM(v.qte * v.prix_unit * (1 - v.taux_remise)), 2) AS ca_net
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.produits p ON v.produit_id = p.produit_id
WHERE v.statut = 'VALIDEE' AND v.date_vente >= DATE'2026-01-01'
GROUP BY p.categorie ORDER BY ca_net DESC LIMIT 2;

-- 42. Compute the reference for Q6: the top two stores (one per city) by average order value in 2025
SELECT m.ville, ROUND(SUM(v.qte * v.prix_unit * (1 - v.taux_remise)) / COUNT(*), 2) AS panier_moyen
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
WHERE v.statut = 'VALIDEE' AND v.date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
GROUP BY m.ville ORDER BY panier_moyen DESC LIMIT 2;

-- 43. Compute the reference for Q7: business customers registered in 2025 who bought in all regions in 2026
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

-- 44. Compute the reference for Q8: the top four products by quantity in 2026, among customers who returned an item in 2025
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

The SQL queries:
```sql
-- 45. Compute Q7 under an alternative reading: all sales in 2026, regardless of their status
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

-- 46. Compute Q8 under an alternative reading: all sales in 2026, regardless of their status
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

-- 47. Compute the naive SQL for Q1, Q3, and Q4: without status filter or discount
SELECT 'Q1' AS q, CAST(ROUND(SUM(qte * prix_unit), 2) AS STRING) AS naive
FROM dbxlab.m05.ventes WHERE date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
UNION ALL
SELECT 'Q3', CAST(ROUND(SUM(qte * prix_unit) / COUNT(*), 2) AS STRING)
FROM dbxlab.m05.ventes WHERE date_vente BETWEEN DATE'2026-09-01' AND DATE'2026-09-30'
UNION ALL
SELECT 'Q4', CAST(COUNT(DISTINCT client_id) AS STRING)
FROM dbxlab.m05.ventes WHERE date_vente BETWEEN DATE'2026-10-01' AND DATE'2026-10-31';

-- 48. Compute the naive SQL for Q2: without status filter or discount
SELECT m.region, ROUND(SUM(v.qte * v.prix_unit), 2) AS naive_q2
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
WHERE v.date_vente BETWEEN DATE'2026-07-01' AND DATE'2026-09-30'
GROUP BY m.region ORDER BY m.region;

-- 49. Compute the naive SQL for Q5: without status filter or discount
SELECT p.categorie, ROUND(SUM(v.qte * v.prix_unit), 2) AS naive_q5
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.produits p ON v.produit_id = p.produit_id
WHERE v.date_vente >= DATE'2026-01-01'
GROUP BY p.categorie ORDER BY naive_q5 DESC LIMIT 2;

-- 50. Compute the naive SQL for Q6: without status filter or discount
SELECT m.ville, ROUND(SUM(v.qte * v.prix_unit) / COUNT(*), 2) AS naive_q6
FROM dbxlab.m05.ventes v JOIN dbxlab.m05.magasins m ON v.magasin_id = m.magasin_id
WHERE v.date_vente BETWEEN DATE'2025-01-01' AND DATE'2025-12-31'
GROUP BY m.ville ORDER BY naive_q6 DESC LIMIT 2;
```

The commands:
```bash
# 51. Create the results directory
mkdir -p results

# 52. Create the questions file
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

# 53. Ask each question three times to each agent (A and B)
for agent in A B; do
  space=$([ "$agent" = A ] && echo "$SPACE_A" || echo "$SPACE_B")
  q=0
  while IFS= read -r question; do
    q=$((q + 1))
    # Open three new conversations for each question
    for run in 1 2 3; do
      databricks genie start-conversation "$space" "$question" -p dbxlab -o json \
        < /dev/null > "results/${agent}_Q${q}_run${run}.json" 2> "results/${agent}_Q${q}_run${run}.err"
    done
  done < questions.txt
done

# 54. Count the answer files in the results directory (expected: 48)
ls results/*.json | wc -l
```

The commands:
```bash
# 55. Extract the status, the SQL, and the first rows of each answer into the file results/summary.tsv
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

# 56. Display the file results/summary.tsv
cat results/summary.tsv
```

## Apps: one app and its port

Back to the section: [A one-page app and its port](#a-one-page-app-and-its-port).

- After command #7, open the app's URL in a browser before moving on to the variant.
- After the redeployment (command #10), reload the app's page to see its new text.
- An app is billed as long as it runs: finish with command #12, which stops it.

The commands:
```bash
# 1. Create the app directory
mkdir -p app

# 2. Create the app.yaml file, which sets the startup command
cat > app/app.yaml <<'EOF'
command: ['python', 'app.py']
EOF

# 3. Create the Python script app.py
cat > app/app.py <<'EOF'
# app.py: a one-page app, using only the standard library
import os
from http.server import BaseHTTPRequestHandler, HTTPServer

# Listen address: 0.0.0.0 by default, 127.0.0.1 for the variant
HOST = os.environ.get("APP_HOST", "0.0.0.0")
# Port provided by the platform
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

# 4. Import the app directory into the shared directory of the workspace
databricks workspace import-dir app /Workspace/Shared/dbxlab/m05/app --overwrite -p dbxlab

# 5. Create the app
databricks apps create dbxlab-m05-app -p dbxlab

# 6. Deploy the app from the imported directory
databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app -p dbxlab

# 7. Display the app's URL and status
databricks apps get dbxlab-m05-app -p dbxlab -o json | jq '{url, app_status, compute_status}'
```

The commands:
```bash
# 8. Rewrite the app.yaml file for the variant
cat > app/app.yaml <<'EOF'
command: ['python', 'app.py']
env:
  # Variant: listen on the loopback interface only
  - name: APP_HOST
    value: '127.0.0.1'
EOF

# 9. Import the app directory into the workspace again
databricks workspace import-dir app /Workspace/Shared/dbxlab/m05/app --overwrite -p dbxlab

# 10. Redeploy the app
databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app -p dbxlab

# 11. Display the last 20 lines of the app's logs
databricks apps logs dbxlab-m05-app -p dbxlab | tail -20
```

The commands:
```bash
# 12. Stop the app, which is billed as long as it runs
databricks apps stop dbxlab-m05-app -p dbxlab
```

## Apps: declared resources

Back to the section: [An app only reads what it has been given](#an-app-reads-only-what-it-was-given).

- The Lab reuses the app `dbxlab-m05-app` from the previous Lab.
- Command #14 pins the latest SDK version published on PyPI on the day you run it: it may differ from the one in the article.
- After command #21, open the app's URL: a permissions error is expected. Then continue with command #22, and reload the page after command #23.
- Finish with command #24, which stops the app.

The commands:
```bash
# 13. Create the app2 directory
mkdir app2

# 14. Create the requirements.txt file with the latest SDK version published on PyPI
SDK=$(curl -s https://pypi.org/pypi/databricks-sdk/json | jq -r .info.version) && echo "databricks-sdk==$SDK" > app2/requirements.txt

# 15. Display the requirements.txt file
cat app2/requirements.txt

# 16. Create the app.yaml file, which exposes the warehouse identifier
cat > app2/app.yaml <<EOF
command: ['python', 'app.py']
env:
  - name: DATABRICKS_WAREHOUSE_ID
    valueFrom: sql-warehouse
EOF

# 17. Create the Python script app.py
cat > app2/app.py <<'EOF'
# app.py: reads a table with the app's service principal
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from databricks.sdk import WorkspaceClient

# Identifiers injected by the platform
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
            # Display the error as is, without a call stack
            body = f"error: {e}"
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.end_headers()
        self.wfile.write(body.encode())

HTTPServer(("0.0.0.0", int(os.environ["DATABRICKS_APP_PORT"])), Handler).serve_forever()
EOF

# 18. Declare the warehouse as a resource of the app
databricks apps create-update dbxlab-m05-app -p dbxlab --json '{"update_mask": "resources", "app": {"resources": [
  {"name": "sql-warehouse", "sql_warehouse": {"id": "'"$DBXLAB_WAREHOUSE_ID"'", "permission": "CAN_USE"}}]}}'

# 19. Import the app2 directory into the shared directory of the workspace
databricks workspace import-dir app2 /Workspace/Shared/dbxlab/m05/app2 --overwrite -p dbxlab

# 20. Start the app
databricks apps start dbxlab-m05-app -p dbxlab

# 21. Deploy the app from the app2 directory
databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app2 -p dbxlab
```

The commands:
```bash
# 22. Declare the warehouse and the magasins table as resources of the app
databricks apps create-update dbxlab-m05-app -p dbxlab --json '{"update_mask": "resources", "app": {"resources": [
  {"name": "sql-warehouse", "sql_warehouse": {"id": "'"$DBXLAB_WAREHOUSE_ID"'", "permission": "CAN_USE"}},
  {"name": "table", "uc_securable": {"securable_full_name": "dbxlab.m05.magasins",
                                     "securable_type": "TABLE", "permission": "SELECT"}}]}}'

# 23. Redeploy the app
databricks apps deploy dbxlab-m05-app --source-code-path /Workspace/Shared/dbxlab/m05/app2 -p dbxlab
```

The commands:
```bash
# 24. Stop the app, which is billed as long as it runs
databricks apps stop dbxlab-m05-app -p dbxlab
```
