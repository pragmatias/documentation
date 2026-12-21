---
Categories : ["Databricks"]
Tags : ["Databricks"]
series : ["Databricks 2026"]
series_order : 5
title : "Databricks 2026 : The essentials - Module 04 - Governance"
date : 2027-01-17
draft : false
toc: true
---

This module reviews the governance changes in the [Databricks](https://www.databricks.com/) platform, driven by Unity Catalog, at the end of 2026. It covers identities and privileges, attribute-based access control (ABAC) and governed tags, metric views, and federation and sharing of data.

<!--more-->
This module n°04 relies on a Premium workspace on AWS and offers Labs you can reproduce on your own.

_Note n°1: These articles do not aim to be exhaustive; they focus on what I find most interesting._
_Note n°2: The information reflects the state of the Databricks platform at the end of November 2026._


# Introduction

Unity Catalog presents itself as "the unified governance layer for data and AI built into Databricks", with a three-level namespace: catalog, schema and object ([official documentation](https://docs.databricks.com/aws/en/data-governance/unity-catalog/)). It carries permissions, attribute-based policies, metric definitions, federation and sharing. Each mechanism promises to set a rule once and see it follow the data. 


The module follows this outline:
- [**Architecture and identities**](#architecture-and-identities-privileges-volumes-service-principal-account-group): privileges, volumes, service principal and account group
- [**Dynamic access control**](#dynamic-access-control-abac-and-governed-tags): ABAC, governed tags, and their comparison with the filter set table by table
- [**Semantic layer**](#semantic-layer-metric-views): metric views
- [**Federation and sharing**](#data-circulation-federation-lineage-discovery-quality-and-sharing): federation, lineage, Discover and domains, data quality, OpenSharing, Marketplace and Clean Rooms.
    - This section is the longest: its seven functions share one purpose, moving data out of its table without losing its rule

At the end of the article, an [appendix](#appendix-commands-by-section) gathers the commands, queries and code of the Labs, to make them easier to copy.

A governance rule is proven by what **another** principal can or cannot see. The administrator who runs the examples sees everything, and therefore shows nothing. 
The module therefore creates a reader, the service principal `dbxlab-m04-reader`, a member of the group `dbxlab-m04-analystes`. The policies target this group. 
The reader queries the warehouse through the Statement Execution API, with no notebook and no compute of its own.

The key points of the module (statuses as of the end of November 2026, examples run in November 2026):
- A permission on a table is not enough: `USE CATALOG` and `USE SCHEMA` are also required. A `SELECT` granted on a schema also applies to tables created later.
- ABAC is GA for row filters and column masks. DENY policies, the metastore level and views remain in Beta: you need to know which feature you are targeting before considering the service "GA".
- An ABAC policy follows the tag: a column tagged later is masked without a new policy. Deleting a tag referenced by a policy makes queries fail.
- A filter set table by table blocks time travel, clones and sharing through OpenSharing. On the same table, a manual filter and an ABAC policy coexist only if they apply the same function.
- A metric view defines the measure once and recomputes it at the requested grain. Microsoft removed the BI compatibility mode from the Databricks connector for Power BI.
- Federation reads an external database without copying it, read-only. OpenSharing shares without copying, but for a recipient outside Databricks, a shared view is materialized at the provider, which pays for its compute.
- Lineage is captured automatically, down to the column, but it is lost when an object is renamed.

# Lab: module initialization

## The series SQL warehouse

_Required permissions: a user allowed to modify the warehouse._

The module reuses the warehouse `dbxlab-wh`. Only its `module` tag changes: it becomes `m04`, so that the warehouse's consumption is attributed to this module. 
The `project` tag is kept.

Commands:
```bash
# 1. Define the tag to set
TAG_KEY="module"
TAG_VALUE="m04"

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

## Creating the module schema

The SQL query:
```sql
-- 7. Create the module schema
CREATE SCHEMA IF NOT EXISTS dbxlab.m04 COMMENT 'dbxlab - module m04';
```

## Creating the dataset

The dataset has four tables: `magasins` (40 rows), `produits` (500), `clients` (200,000) and `ventes` (10 million). The script is the one from Module 02, with two extra columns in `ventes`, used by the ABAC policies:
- `region`, the store's region, taken from the `magasins` table;
- `email_client`, a fictitious address built from the customer ID.

Creating the dataset, then checking the `ventes` table:
```sql
-- 8. Create the dataset
-- Table magasins
CREATE OR REPLACE TABLE dbxlab.m04.magasins AS
SELECT CAST(id AS INT) AS magasin_id,
       concat('Ville-', lpad(CAST(id AS STRING), 2, '0')) AS ville,
       element_at(array('IDF', 'Nord', 'Est', 'Ouest', 'Sud'),
                  -- random but deterministic draw of the region
                  CAST(pmod(xxhash64(id, 'region'), 5) AS INT) + 1) AS region
FROM range(1, 41);

-- Table produits
CREATE OR REPLACE TABLE dbxlab.m04.produits AS
SELECT CAST(id AS INT) AS produit_id,
       concat('Produit-', lpad(CAST(id AS STRING), 3, '0')) AS libelle,
       element_at(array('Alimentaire', 'Boissons', 'Hygiène', 'Maison',
                        'Jardin', 'Textile', 'Jouets', 'High-tech'),
                  CAST(pmod(xxhash64(id, 'categorie'), 8) AS INT) + 1) AS categorie,
       -- price from 5.00 to 199.99
       CAST(5 + pmod(xxhash64(id, 'prix'), 19500) / 100 AS DECIMAL(7,2)) AS prix_catalogue
FROM range(1, 501);

-- Table clients
CREATE OR REPLACE TABLE dbxlab.m04.clients AS
SELECT id AS client_id,
       -- 20% of PRO customers
       IF(pmod(xxhash64(id, 'segment'), 10) < 2, 'PRO', 'PART') AS segment,
       date_add(DATE'2023-01-01', CAST(pmod(xxhash64(id, 'inscription'), 1400) AS INT)) AS date_inscription
FROM range(1, 200001);

-- Table ventes (with the store's region and a fictitious customer address)
CREATE OR REPLACE TABLE dbxlab.m04.ventes AS
SELECT v.id, v.date_vente, v.client_id, v.produit_id, v.magasin_id, v.qte,
       p.prix_catalogue AS prix_unit, v.taux_remise, v.statut,
       -- store region
       m.region,
       -- fictitious address
       concat('client', CAST(v.client_id AS STRING), '@example.com') AS email_client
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
JOIN dbxlab.m04.produits p ON v.produit_id = p.produit_id
JOIN dbxlab.m04.magasins m ON v.magasin_id = m.magasin_id;

-- 9. Check the contents of the ventes table
SELECT COUNT(*) AS n, SUM(qte) AS qte, SUM(qte * prix_unit) AS brut,
       COUNT_IF(statut = 'VALIDEE') AS validees
FROM dbxlab.m04.ventes;
```

Output of query #9:

| n        | qte      | brut          | validees |
| -------- | -------- | ------------- | -------- |
| 10000000 | 30004662 | 3029895337.91 | 9197913  |

Sales count by region:
```sql
-- 10. Count sales by region
SELECT region, COUNT(*) AS n
FROM dbxlab.m04.ventes
GROUP BY region
ORDER BY region;
```

Output of query #10:

| region | n       |
| ------ | ------- |
| Est    | 1251071 |
| IDF    | 1749763 |
| Nord   | 1502226 |
| Ouest  | 3000124 |
| Sud    | 2496816 |


## The module folders and variables

The following variables are used by the next Labs:
- `DBXLAB_WORKSPACE_URL`, for the reader's calls to the Statement Execution API
- `DBXLAB_WORKSPACE_ID`, to assign the account group to the workspace
- `DBXLAB_ACCOUNT_ID`, to grant permissions on the service principal
- `DBXLAB_WAREHOUSE_ID`, to designate the warehouse in the reader's queries

Commands:
```bash
# 11. Create the module's local folder and move into it
mkdir -p m04 && cd m04

# 12. Create the module folder in the shared workspace
databricks workspace mkdirs /Workspace/Shared/dbxlab/m04 -p dbxlab

# 13. Get the workspace URL and ID, then the account ID
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
export DBXLAB_WORKSPACE_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.workspace_id.value')
export DBXLAB_ACCOUNT_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.account_id.value')

# 14. Get the ID of the dbxlab-wh warehouse
export DBXLAB_WAREHOUSE_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')
```

# Architecture and identities: privileges, volumes, service principal, account group

## Overview

**Privileges read from top to bottom.** To read a table, a principal needs `SELECT` on the table, but also `USE CATALOG` on its catalog and `USE SCHEMA` on its schema. 
A privilege granted on a container is inherited downward: a `SELECT` granted on a schema applies to "all current and future tables and views in the schema" ([official documentation](https://docs.databricks.com/aws/en/data-governance/unity-catalog/manage-privileges/privileges)).

**A volume governs files.** It is a Unity Catalog object that stores files of any format, managed or external, under the path `/Volumes/<catalog>/<schema>/<volume>/…`. 
A deleted managed volume is kept for 7 days. A deleted external volume leaves its files in cloud storage ([official documentation](https://docs.databricks.com/aws/en/volumes/)). 
As of late November 2026, file editing in volumes is GA, and a deleted volume can be restored within 7 days with `UNDROP VOLUME`, on Runtime 19 or later.

**Identities live at the account level.** Users, groups and service principals are managed in the account, then assigned to workspaces. 
Identity federation is enabled by default on new workspaces and cannot be disabled. 
To sync an identity provider (IdP), Databricks recommends automatic identity management, with SCIM as a fallback ([official documentation](https://docs.databricks.com/aws/en/admin/users-groups/)).

**The service principal** is the identity of jobs, scripts, apps and CI/CD. Its OAuth M2M token is valid for one hour. Its secret is valid for up to 730 days, and it is deleted after 90 days without use ([official documentation](https://docs.databricks.com/aws/en/dev-tools/auth/oauth-m2m)).

**SCIM and automatic identity management.** On AWS, Databricks recommends SCIM provisioning at the account level. At the workspace level, it is a legacy configuration, in Public Preview. SCIM APIs can also be called without an identity provider, and this module does so. 
Limits are 10,000 users and service principals, and 5,000 groups, per account as well as per workspace ([official documentation](https://docs.databricks.com/aws/en/admin/users-groups/scim/)).

Automatic identity management adds users and groups from Microsoft Entra ID or Okta, without a SCIM connector. Nested groups and service principals only sync with Entra ID: "Okta does not support service principal or nested group sync". It requires federated workspaces ([official documentation](https://docs.databricks.com/aws/en/admin/users-groups/automatic-identity-management)).

**Use case n°1**: A team of 200 analysts is managed in Entra ID.
- **Pros**: with SCIM at the account level, groups reach Databricks, and removing someone disables access everywhere. With automatic management, nested Entra groups and service principals sync too. Unity Catalog permissions are set on groups, never on people, and a `GRANT SELECT ON SCHEMA` covers tables published later.
- **Cons**: a permission changed by hand is overwritten at the next sync, Okta does not sync nested groups, and the workspace assignment still has to be done. Inheritance from the schema also opens what you would have wanted to keep closed.

**Use case n°2**: Partners drop CSV files into a managed volume, and Auto Loader picks them up.
- **Pros**: the volume carries Unity Catalog's permissions. It shows who can write and who can read.
- **Cons**: a file-processing job written as a UDF cannot read the volume: it goes through `read_files`.

## Points of attention

**The identity provider is always right.** With SCIM, attributes coming from the IdP overwrite, at the next sync, whatever an administrator changed in Databricks. Removing a user from the account connector deactivates them in the account and in all its workspaces. This is intended, but it is a trap for anyone fixing a permission by hand in an emergency.

**Workspace assignment remains a separate step.** An account group does not enter a workspace on its own: it must be assigned to it, with a permission. Automatic identity management changes nothing here: "workspace assignment is a separate manual step" ([official documentation](https://docs.databricks.com/aws/en/admin/users-groups/automatic-identity-management)).

**Granting on the schema means granting for tomorrow.** Inheriting `SELECT` on future tables avoids forgetting a table. But it also opens any table added to the schema, including a working table that should not have been readable. The schema becomes the unit of confidentiality: a sensitive table has no place in a schema that is open for reading.

**A volume does not go through a UDF.** Unity Catalog UDFs cannot access volume file paths. A UDF that processes files therefore receives their content, read by `read_files`, never their path. 
Two other limits apply: no distributed `dbutils.fs` command on executors, and no access from RDDs ([official documentation](https://docs.databricks.com/aws/en/volumes/)).

**A job runs with the permissions of its "Run as" identity.** By default, a workspace admin can choose any user or service principal as "Run as". 
A non-admin must have `CAN MANAGE` or `IS OWNER` on the job, and the Service Principal User role on the chosen service principal ([official documentation](https://docs.databricks.com/aws/en/jobs/privileges)). A production job that runs under a personal account loses its access when the person leaves. Under a service principal, it keeps permissions that nobody reviews, if nobody is in charge of them.

## Lab

### A machine identity and its one-hour token

**Approach**: the service principal `dbxlab-m04-reader` is created, then it receives an OAuth secret valid for 5 days. The administrator then gives themselves, on this service principal, the roles needed to run a job under its name in the last Lab of this section. Finally, the service principal is granted the permission to use the warehouse. 

Two shell functions serve the whole module:
- `reader_token` gets a one-hour token for the reader
- `reader_sql` runs a query on the reader's behalf and only displays the status, rows and error

The token is valid for one hour only: rerun `reader_token` when a `reader_sql` call is refused for an expired token.

Creating the service principal:
```bash
# 1. Create the dbxlab-m04-reader service principal
# (id: internal ID of the service principal, applicationId: OAuth client ID)
databricks service-principals create --display-name dbxlab-m04-reader -p dbxlab -o json \
  | jq '{id, applicationId, displayName}'
```

Output of command #1:
```console
$ databricks service-principals create --display-name dbxlab-m04-reader -p dbxlab -o json \
>   | jq '{id, applicationId, displayName}'
{
  "id": "72600088313278",
  "applicationId": "817d2cc2-9cd6-488f-bb72-12d137d771b7",
  "displayName": "dbxlab-m04-reader"
}
```

Retrieving and checking the `applicationId`:
```bash
# 2. Get the OAuth client ID (applicationId)
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m04-reader'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 3. Check the variable (a length of 4 signals a null value)
echo "length: ${#SP_CLIENT_APP_ID}"
```

Output of command #3:
```console
$ echo "length: ${#SP_CLIENT_APP_ID}"
length: 36
```

Retrieving and checking the service principal's internal ID:
```bash
# 4. Get the service principal's internal ID (id)
export SP_CLIENT_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m04-reader'" \
  -o json -p dbxlab | jq -r '.[0] | .id')

# 5. Check the variable (a length of 4 signals a null value)
echo "length: ${#SP_CLIENT_ID}"
```

Output of command #5:
```console
$ echo "length: ${#SP_CLIENT_ID}"
length: 14
```

Creating the secret, stored in `SP_CLIENT_SECRET`:
```bash
# 6. Create an OAuth secret valid for 5 days and retrieve it
export SP_CLIENT_SECRET=$(databricks service-principal-secrets-proxy create "$SP_CLIENT_ID" \
  --lifetime "432000s" -o json --profile dbxlab | jq -r '.secret')

# 7. Check the variable (a length of 4 signals a null value)
echo "length: ${#SP_CLIENT_SECRET}"
```

Output of command #7:
```console
$ echo "length: ${#SP_CLIENT_SECRET}"
length: 36
```

Preparing, then applying the roles on the service principal:
```bash
# 8. Prepare the current user's roles on the service principal
# (required to run a job as the service principal)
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

# 9. Apply the roles to the service principal
databricks api put /api/2.0/preview/accounts/access-control/rule-sets --json @rs.json -p dbxlab
```

Output of command #9:
```console
$ databricks api put /api/2.0/preview/accounts/access-control/rule-sets --json @rs.json -p dbxlab
{
  "name": "accounts/f0000000-xxxx-xxxx-xxxx-000000000000/servicePrincipals/817d2cc2-9cd6-488f-bb72-12d137d771b7/ruleSets/default",
  "etag": "1795686155233000",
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

Starting the warehouse, then granting `CAN_USE` to the service principal:
```bash
# 10. Start the warehouse (it must be running for the permission update to work)
databricks warehouses start $DBXLAB_WAREHOUSE_ID -p dbxlab

# 11. Grant the service principal the permission to use the warehouse
databricks permissions update warehouses "$DBXLAB_WAREHOUSE_ID" -p dbxlab --json \
  '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'
```

Output of command #11:
```console
$ databricks permissions update warehouses "$DBXLAB_WAREHOUSE_ID" -p dbxlab --json \
>   '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'
{
  "access_control_list": [
    {
      "all_permissions": [
        {
          "inherited": false,
          "permission_level": "CAN_USE"
        }
      ],
      "display_name": "dbxlab-m04-reader",
      "service_principal_name": "817d2cc2-9cd6-488f-bb72-12d137d771b7"
    },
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

Stopping the warehouse, defining the functions `reader_token` and `reader_sql`, then getting a token:
```bash
# 12. Stop the warehouse
databricks warehouses stop $DBXLAB_WAREHOUSE_ID -p dbxlab

# 13. Define the function that gets a one-hour M2M token, kept in the shell
reader_token() {
  export SP_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
    -d grant_type=client_credentials -d scope=all-apis | jq -r .access_token)
}

# 14. Define the function that runs a SQL query on behalf of the reader
reader_sql() {
  jq -n --arg wh "$DBXLAB_WAREHOUSE_ID" --arg s "$1" '{warehouse_id: $wh, statement: $s, wait_timeout: "30s"}' \
  | curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
      -H "Content-Type: application/json" -d @- \
  | jq '{state: .status.state, rows: .result.data_array, error: .status.error.message}'
}

# 15. Get a token for the reader
reader_token

# 16. Check the variable (a length of 4 signals a null value)
echo "length: ${#SP_TOKEN}"
```

Output of command #16:
```console
$ echo "length: ${#SP_TOKEN}"
length: 991
```

The first query on behalf of the reader:
```bash
# 17. Run a query on behalf of the reader (expected: the applicationId, not the administrator's address)
reader_sql "SELECT current_user()"
```

Output of command #17:
```console
$ reader_sql "SELECT current_user()"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "817d2cc2-9cd6-488f-bb72-12d137d771b7"
    ]
  ],
  "error": null
}
```

Reading the result:
- **Two identifiers for the same principal**: `id` (14 digits) designates the service principal in management APIs, for example to create its secret. `applicationId` is its OAuth client ID, and it is also the name that appears in permissions.
- **Roles on the service principal**: the administrator holds `servicePrincipal.manager` and `servicePrincipal.user`. The second lets them choose this service principal as the "Run as" of a job.
- **The warehouse**: the service principal receives `CAN_USE`, alongside the owner (`IS_OWNER`) and the `admins` group, which inherits `CAN_MANAGE`.
- **The reader's identity**: `current_user()` returns the `applicationId`. Queries run through `reader_sql` do execute under the service principal's identity, and not under the administrator's.

### An account group via the SCIM API, without an identity provider

**Approach**: the account group `dbxlab-m04-analystes` is created with the account profile (`dbxlab-account`). 
The service principal from the previous Lab is added to it through a SCIM `PatchOp` message, then the group is assigned to the workspace. 
A final command reads back the group and its members.


Creating the account group:
```bash
# 18. Create the account group dbxlab-m04-analystes
databricks account groups create --display-name dbxlab-m04-analystes -p dbxlab-account -o json | jq '{id, displayName}'
```

Output of command #18:
```console
$ databricks account groups create --display-name dbxlab-m04-analystes -p dbxlab-account -o json | jq '{id, displayName}'
{
  "id": "80021155027045",
  "displayName": "dbxlab-m04-analystes"
}
```

Retrieving and checking the group ID:
```bash
# 19. Get the group ID
GROUP_ID=$(databricks account groups list --filter 'displayName eq "dbxlab-m04-analystes"' -p dbxlab-account -o json | jq -r '.[0].id')

# 20. Check the variable (a length of 4 signals a null value)
echo "length: ${#GROUP_ID}"
```

Output of command #20:
```console
$ echo "length: ${#GROUP_ID}"
length: 14
```

Adding the service principal to the group, then assigning the group to the workspace:
```bash
# 21. Create the add-member.json file, which adds the service principal to the group
cat > add-member.json <<EOF
{"schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
 "Operations": [{"op": "add", "path": "members", "value": [{"value": "$SP_CLIENT_ID"}]}]}
EOF

# 22. Add the service principal to the group
databricks account groups patch "$GROUP_ID" --json @add-member.json -p dbxlab-account

# 23. Assign the group to the workspace
databricks account workspace-assignment update "$DBXLAB_WORKSPACE_ID" "$GROUP_ID" \
  --json '{"permissions": ["USER"]}' -p dbxlab-account
```

Command #22 returns nothing on success.

Output of command #23:
```console
$ databricks account workspace-assignment update "$DBXLAB_WORKSPACE_ID" "$GROUP_ID" \
>   --json '{"permissions": ["USER"]}' -p dbxlab-account
{
  "permissions": [
    "USER"
  ],
  "principal": {
    "display_name": "dbxlab-m04-analystes",
    "group_name": "dbxlab-m04-analystes",
    "principal_id": 80021155027045
  }
}
```

Reading back the group and its members:
```bash
# 24. Read back the group and its members
databricks account groups get "$GROUP_ID" -p dbxlab-account -o json | jq '{displayName, members}'
```

Output of command #24:
```console
$ databricks account groups get "$GROUP_ID" -p dbxlab-account -o json | jq '{displayName, members}'
{
  "displayName": "dbxlab-m04-analystes",
  "members": [
    {
      "$ref": "ServicePrincipals/72600088313278",
      "display": "dbxlab-m04-reader",
      "value": "72600088313278"
    }
  ]
}
```

Reading the result:
- **A group without an identity provider**: the group is created and populated solely through the account's SCIM APIs. No IdP is involved.
- **The member is designated by its internal ID**: the value `72600088313278` is the service principal's `id`, not its `applicationId`.
- **Workspace assignment**: the returned `principal_id` is the group's ID. The group enters the workspace with the `USER` permission.
- **Members are read group by group**: they are read by `get`, because the account's group list does not return them.

> [!Note]
> Automatic identity management is not tested here, because it requires an Entra ID or Okta tenant connected to the account.

### A permission on the table is not enough

**Approach**: the group first receives only the `SELECT` permission on the `magasins` table, and the reader tries to read it. The group then receives `USE CATALOG` on the catalog and `USE SCHEMA` on the schema, then the reader reads the table again.

The SQL query:
```sql
-- 25. Grant the group the privilege to read the magasins table, and only that privilege
GRANT SELECT ON TABLE dbxlab.m04.magasins TO `dbxlab-m04-analystes`;
```

The command:
```bash
# 26. Read the table on behalf of the reader (expected: a refusal, for lack of USE on the catalog and schema)
reader_sql "SELECT count(*) FROM dbxlab.m04.magasins"
```

Output of command #26:
```console
$ reader_sql "SELECT count(*) FROM dbxlab.m04.magasins"
{
  "state": "FAILED",
  "rows": null,
  "error": "[INSUFFICIENT_PERMISSIONS] Insufficient privileges:\nPrincipal 'dbxlab-m04-reader' does not have USE CATALOG on Catalog 'dbxlab'. SQLSTATE: 42501"
}
```

The SQL queries:
```sql
-- 27. Grant the group the USE CATALOG permission on the catalog
GRANT USE CATALOG ON CATALOG dbxlab TO `dbxlab-m04-analystes`;

-- 28. Grant the group the USE SCHEMA permission on the schema
GRANT USE SCHEMA ON SCHEMA dbxlab.m04 TO `dbxlab-m04-analystes`;

-- 29. List the group's permissions, from the catalog down to the table
SELECT
  'CATALOG' AS niveau_objet,
  catalog_name AS objet,
  privilege_type
FROM dbxlab.information_schema.catalog_privileges
WHERE grantee = 'dbxlab-m04-analystes'
UNION ALL
SELECT
  'SCHEMA' AS niveau_objet,
  CONCAT(catalog_name, '.', schema_name) AS objet,
  privilege_type
FROM dbxlab.information_schema.schema_privileges
WHERE grantee = 'dbxlab-m04-analystes'
UNION ALL
SELECT
  'TABLE' AS niveau_objet,
  CONCAT(table_catalog, '.', table_schema, '.', table_name) AS objet,
  privilege_type
FROM dbxlab.information_schema.table_privileges
WHERE grantee = 'dbxlab-m04-analystes'
ORDER BY niveau_objet, objet;
```

Output of query #29:

| niveau_objet | objet               | privilege_type |
| ------------ | ------------------- | -------------- |
| CATALOG      | dbxlab              | USE_CATALOG    |
| SCHEMA       | dbxlab.m04          | USE_SCHEMA     |
| TABLE        | dbxlab.m04.magasins | SELECT         |

The command:
```bash
# 30. Read the table on behalf of the reader (expected: 40)
reader_sql "SELECT count(*) FROM dbxlab.m04.magasins"
```

Output of command #30:
```console
$ reader_sql "SELECT count(*) FROM dbxlab.m04.magasins"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "40"
    ]
  ],
  "error": null
}
```

Reading the result:
- **A refusal that names only one privilege**: the message only cites `USE CATALOG` on `dbxlab`. It says nothing about `USE SCHEMA`, which was also missing.
- **Three levels, three privileges**: the `information_schema` views show one privilege per level. With both `USE` grants, the same query returns the 40 stores.

### A permission on the schema covers future tables

**Approach**: the permission on the `magasins` table is revoked, and `SELECT` is granted on the schema. A table is created **afterwards** only, then the reader reads it without a new `GRANT`. 

The SQL queries:
```sql
-- 31. Revoke the group's privilege to read the magasins table
REVOKE SELECT ON TABLE dbxlab.m04.magasins FROM `dbxlab-m04-analystes`;

-- 32. Grant the group the privilege to read the m04 schema
GRANT SELECT ON SCHEMA dbxlab.m04 TO `dbxlab-m04-analystes`;

-- 33. Create the magasins_nord table after the GRANT
CREATE TABLE dbxlab.m04.magasins_nord AS
SELECT * FROM dbxlab.m04.magasins WHERE region = 'Nord';

-- 34. List the permissions on the new table
SHOW GRANTS ON TABLE dbxlab.m04.magasins_nord;
```

Output of query #34:

| Principal            | ActionType | ObjectType | ObjectKey  |
| -------------------- | ---------- | ---------- | ---------- |
| dbxlab-m04-analystes | SELECT     | SCHEMA     | dbxlab.m04 |

The command:
```bash
# 35. Read the new table on behalf of the reader (expected: a read without a new GRANT)
reader_sql "SELECT count(*) FROM dbxlab.m04.magasins_nord"
```

Output of command #35:
```console
$ reader_sql "SELECT count(*) FROM dbxlab.m04.magasins_nord"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "6"
    ]
  ],
  "error": null
}
```

Reading the result:
- **An inherited permission**: `SHOW GRANTS` on the new table displays the `SELECT` with `ObjectType` set to `SCHEMA`. The table received no permission of its own: it inherits the schema's.
- **A read without a new `GRANT`**: the reader counts the 6 stores in the Nord region. The `USE` grants from the previous Lab are still in place.

### Put, list and read a volume file

**Approach**: a managed volume `landing` is created in the module schema. A small CSV file, created on the workstation, is copied to it with the CLI. The volume is then listed, and the file is read in SQL with `read_files`.

The SQL query:
```sql
-- 36. Create the managed volume landing in the m04 schema
CREATE VOLUME IF NOT EXISTS dbxlab.m04.landing COMMENT 'dbxlab - module m04 (files)';
```

The commands:
```bash
# 37. Create the retours.csv file (a header and 3 rows)
printf 'vente_id,motif\n12,taille\n57,defaut\n91,retard\n' > retours.csv

# 38. Copy the retours.csv file to the landing volume
databricks fs cp retours.csv dbfs:/Volumes/dbxlab/m04/landing/retours.csv -p dbxlab
```

The contents of the `landing` volume:
```sql
-- 39. List the contents of the landing volume
LIST '/Volumes/dbxlab/m04/landing';
```

Output of query #39:

| path                                    | name        | size | modification_time |
| --------------------------------------- | ----------- | ---- | ----------------- |
| /Volumes/dbxlab/m04/landing/retours.csv | retours.csv | 45   | 1795683898000     |

Reading the `retours.csv` file from the volume:
```sql
-- 40. Read the retours.csv file from the landing volume
SELECT * FROM read_files('/Volumes/dbxlab/m04/landing/retours.csv', format => 'csv', header => true);
```

Output of query #40:

| vente_id | motif  | _rescued_data |
| -------- | ------ | ------------- |
| 12       | taille | null          |
| 57       | defaut | null          |
| 91       | retard | null          |

Reading the result:
- **The file as it was dropped**: 45 bytes, that is the header and the three rows. The modification time is in milliseconds since 1970: `1795683898000` corresponds to 2026-11-26 at 09:04:58 UTC.
- **A read without a table**: `read_files` infers the schema from the header and adds the `_rescued_data` column, empty here, which would receive non-conforming values.

### A Unity Catalog UDF does not read a volume

**Approach**: a Python UDF receives the path of the `retours.csv` file from the previous Lab and tries to read its first 20 characters with `open()`.

The SQL queries:
```sql
-- 41. Create a Python UDF that returns the first 20 characters of the file passed as a parameter
CREATE OR REPLACE FUNCTION dbxlab.m04.head_of(p STRING) RETURNS STRING
LANGUAGE PYTHON AS $$ return open(p).read()[:20] $$;

-- 42. Call the UDF on the retours.csv file in the landing volume (expected: a failure)
SELECT dbxlab.m04.head_of('/Volumes/dbxlab/m04/landing/retours.csv');
```

Output of query #42:
```text
[UDF_USER_CODE_ERROR.GENERIC] Execution of function dbxlab.m04.head_of failed.
== Error ==
FileNotFoundError: [Errno 2] No such file or directory: '/Volumes/dbxlab/m04/landing/retours.csv'
== Stacktrace ==
  File "<udfbody>", line 1, in main
    return open(p).read()[:20] SQLSTATE: 39000
```

Reading the result:
- **The path does not exist for the UDF**: the UDF receives a `FileNotFoundError` because its isolated environment has no `/Volumes` path. This is the limit described in the volumes documentation.
- **The workaround**: the file is read by `read_files`, as in the previous Lab, and the UDF receives its content, not its path.

### A job that runs under the service principal

**Approach**: a one-line notebook returns `current_user()`. It is imported into the shared workspace, then a job is created with the service principal `dbxlab-m04-reader` as "Run as". 
The job does not specify compute: it runs on serverless compute. The administrator can choose this "Run as" thanks to the `servicePrincipal.user` role received in the first Lab. The notebook output shows under which identity it ran.

The commands:
```bash
# 43. Create the whoami.py notebook
cat > whoami.py <<'EOF'
# Databricks notebook source
dbutils.notebook.exit(spark.sql("SELECT current_user()").first()[0])
EOF

# 44. Import the notebook into the shared workspace
databricks workspace import /Workspace/Shared/dbxlab/m04/whoami --file whoami.py --format SOURCE --language PYTHON -p dbxlab

# 45. Create the job that runs the notebook under the service principal
JOB_ID=$(databricks jobs create -p dbxlab -o json --json '{
  "name": "dbxlab-m04-whoami",
  "tags": {"project": "dbxlab", "module": "m04"},
  "tasks": [{"task_key": "whoami", "notebook_task": {"notebook_path": "/Workspace/Shared/dbxlab/m04/whoami"}}],
  "run_as": {"service_principal_name": "'"$SP_CLIENT_APP_ID"'"}}' | jq -r '.job_id')

# 46. Run the job, wait for completion and retrieve the task run ID
TASK_RUN_ID=$(databricks jobs run-now $JOB_ID -p dbxlab -o json | jq -r '.tasks[0].run_id')

# 47. Read the task output
databricks jobs get-run-output $TASK_RUN_ID -p dbxlab -o json \
    | jq '{tasks: .metadata.tasks[0].notebook_task.notebook_path , result: .notebook_output.result, state: .metadata.tasks[0].state.result_state}'
```

Output of command #47:
```console
$ databricks jobs get-run-output $TASK_RUN_ID -p dbxlab -o json \
>     | jq '{tasks: .metadata.tasks[0].notebook_task.notebook_path , result: .notebook_output.result, state: .metadata.tasks[0].state.result_state}'
{
  "tasks": "/Workspace/Shared/dbxlab/m04/whoami",
  "result": "817d2cc2-9cd6-488f-bb72-12d137d771b7",
  "state": "SUCCESS"
}
```

Reading the result:
- **The job runs under the service principal**: the notebook returns the `applicationId` of `dbxlab-m04-reader`, not the address of the administrator who created and ran the job.
- **The job's permissions are the reader's**: the job reads what the `dbxlab-m04-analystes` group can read. The job's creator does not lend it their own permissions.

# Dynamic access control: ABAC and governed tags

## Overview

**A permission says who can read, a policy says what they see**:
- A **row filter** is a function that returns true or false for each row. 
- A **column mask** is a function that replaces the value of a column. 
- Unity Catalog applies them in two ways:
    - **Table by table**: a UDF is attached with `ALTER TABLE … SET ROW FILTER` or `ALTER COLUMN … SET MASK`, and the table owner manages it.
    - **By attributes (ABAC, attribute-based access control)**: a policy set on a catalog, a schema or a table targets the columns that carry a governed tag. It applies to the principals named in `TO`, except those in `EXCEPT`.

**ABAC is GA, but not all of its extensions**:
- The core is GA: row filters and column masks on tables, materialized views and streaming tables, attached to the catalog, the schema or the table. 
- Each extension has its own status (as of late November 2026):

| Extension | Status as of late November 2026 |
| ------------------------------------------------------------------ | -------------------------- |
| ABAC access across multiple engines (external engines)              | GA                         |
| GRANT policies for models, model services and MCP services         | GA                         |
| DENY policies                                                      | Beta                       |
| Metastore-level policies                                           | Beta                       |
| ABAC on views (Runtime 19)                                         | Beta                       |

The ABAC page itself marks metastore-level policies, views and DENY policies as Beta ([official documentation](https://docs.databricks.com/aws/en/data-governance/unity-catalog/abac/)).

**A governed tag is an attribute with enforced values**:
- It is defined at the account level, with a list of values, using `CREATE GOVERNED TAG name VALUES (…)`. 
- ABAC policies rely on these tags to know which data to protect. Assigning a governed tag requires the `ASSIGN` permission on that tag, in addition to the usual permissions. 
- During ABAC evaluation, a tag set on a catalog or a schema applies to the objects below it, but "tags don't inherit to the column level" ([official documentation](https://docs.databricks.com/aws/en/database-objects/tags)). 
- Creating a governed tag makes existing assignments with the same key governed ([official documentation](https://docs.databricks.com/aws/en/admin/governed-tags/manage-governed-tags)). 
- An account can have 1,000 at most, with 500 values per tag. They apply neither to SQL warehouses nor to jobs, which have their own tagging mechanism ([official documentation](https://docs.databricks.com/aws/en/admin/governed-tags/)).

**The policy follows the tag**:
- A column mask policy set on a schema applies to any column that carries the targeted tag (`MATCH COLUMNS has_tag_value(…)`), in any table of the schema. 
- Setting it requires `MANAGE` on the object, or being its owner, and `EXECUTE` on the function ([official documentation](https://docs.databricks.com/aws/en/data-governance/unity-catalog/abac/policies)). 

**The two mechanisms, side by side**, according to the [official comparison](https://docs.databricks.com/aws/en/data-governance/unity-catalog/abac/abac-vs-rls-cm):

|                            | ABAC                                                           | Row filter or column mask per table               |
| -------------------------- | -------------------------------------------------------------- | ------------------------------------------------- |
| Scope                      | catalog, schema or table, including newly tagged tables        | a single table                                    |
| Principal designation      | `TO` / `EXCEPT`, in addition to the identity functions in the UDF | identity functions in the UDF only             |
| Who can remove it         | not the table owner                                            | the table owner                                   |
| Audit                      | `SHOW POLICIES`, `DESCRIBE POLICY`                             | `INFORMATION_SCHEMA.ROW_FILTERS` / `COLUMN_MASKS` |

**Use case**: An `email_client` column appears in about thirty tables of the same catalog, and only the support team should see it in clear text.
- **Pros**: one governed tag on each column and a single column mask policy on the catalog are enough. A new table whose column is tagged is protected from its creation. The owner of a table cannot remove the policy.
- **Cons**: the rule lives far from the table, a deleted tag breaks queries, and compute on a Runtime below 16.4 no longer accesses the tables at all. Every column must be tagged, since the tag does not descend down to the column.

**Use case**: A single reference table carries a specific business rule, which does not generalize.
- **Pros**: the per-table filter stays simple, readable in the table's definition, and managed by its owner. The official comparison reserves it for "a small, stable set of tables".
- **Cons**: the filtered table cannot be shared through OpenSharing, cloned or offer time travel. The same rule, repeated across several tables, must be maintained table by table.

## Points of attention

**The GA of ABAC changed one behavior.** Through a view or a function, row filters and column masks are now evaluated with the identity of the user running the query, and no longer with that of the owner of the view or function. 
A "service" view that bypassed a filter in favor of its owner no longer bypasses it.

**Compute matters.** You need serverless compute, standard compute on Runtime 16.4 or later, or dedicated compute on Runtime 16.4 or later with fine-grained filtering enabled. 
Below 16.4, tables protected by ABAC are **inaccessible** ([official documentation](https://docs.databricks.com/aws/en/data-governance/unity-catalog/abac/requirements)).

**One filter per table and per user.** Only one distinct row filter can resolve per table and per user, and only one column mask per column. 
Several policies coexist only if they resolve to the same UDF with the same arguments, otherwise the query fails. 
The rule also applies between a manually set filter and a policy: the same function passes, two different functions block access, even if they return the same result. 
Moving from a per-table filter to ABAC therefore requires removing the manual filter before setting the policy, or keeping the same function during the switch.

**Governance stops at derived objects.** A table protected by ABAC can only be cloned, `DEEP` or `SHALLOW`, by a principal exempted from the policy, who reads it unfiltered and unmasked. 
AI Search indexes created from a protected table do not apply its policies: data filtered in the table is no longer filtered in the index derived from it. 
A protected table can be shared through OpenSharing only if the share owner is exempted from the policy. 
Materialized views and streaming tables evaluate policies with the identity of their owner or their "Run as" identity, which must therefore appear in `EXCEPT`.

**The quotas are generous**: as of late November 2026, the documentation gives the following quotas ([official documentation](https://docs.databricks.com/aws/en/data-governance/unity-catalog/abac/requirements)):
- **Per container**: 10,000 policies per metastore, 100 per catalog, 100 per schema and 50 per table.
- **Per policy**: 20 principals (`TO` and `EXCEPT` combined).
- **Per `MATCH COLUMNS` clause**: 6 column conditions for a row filter, 3 for a column mask.

**The per-table filter closes three doors**:
- A manually filtered table cannot be shared through OpenSharing. 
- Time travel is not supported on it, whereas it is in Beta under ABAC. 
- Clones `DEEP` and `SHALLOW` are refused on it, whereas under ABAC the principals in `EXCEPT` can clone and share. 


**A governed tag is a contract.** Deleting a tag cited by a policy makes all queries in its scope fail. The policies must be modified or deleted before the tag. 
Creating a governed tag does not clean up existing assignments outside the list either: they stay in place. 
Finally, the rule lives far from the table: an owner whose query fails cannot see why, unless they read the effective policies.

## Lab

Governed tags live at the account level. Their names carry the prefix `dbxlab_m04_` so as not to clash with anything existing, and they are deleted during cleanup. 
All policies target the group `dbxlab-m04-analystes`. 
You, the administrator, are not a member: you are outside `TO`, so no policy applies to you.

### A mask triggered by the tag

**Approach**: a governed tag `dbxlab_m04_pii` is created, then set on the `email_client` column of the `ventes` table. A column mask policy, attached to the schema, masks any column that carries this tag for the group `dbxlab-m04-analystes`. The column is read by the administrator, then by the reader. Next, a new table is created, with a column of another name that carries the same tag, without a new policy.

The permissions needed for this Lab:
- **The tag**: the `CREATE` permission on the account's governed tags, which account and workspace admins have by default
- **The policy**: `MANAGE` on the schema, or being its owner, and `EXECUTE` on the masking function

The SQL queries:
```sql
-- 1. Create the governed tag, at the account level
CREATE GOVERNED TAG dbxlab_m04_pii VALUES ('email');

-- 2. Set the tag on the ventes.email_client column
SET TAG ON COLUMN dbxlab.m04.ventes.email_client dbxlab_m04_pii = email;

-- 3. Create the email_domain masking function (keeps only the domain)
CREATE OR REPLACE FUNCTION dbxlab.m04.email_domain(e STRING) RETURNS STRING
RETURN concat('***@', split_part(e, '@', 2));

-- 4. Create the masking policy for the group dbxlab-m04-analystes
CREATE POLICY mask_email ON SCHEMA dbxlab.m04
COLUMN MASK dbxlab.m04.email_domain
TO `dbxlab-m04-analystes`
FOR TABLES MATCH COLUMNS has_tag_value('dbxlab_m04_pii', 'email') AS e ON COLUMN e;

-- 5. Read the column as administrator (expected: values in clear text, the administrator is outside TO)
SELECT email_client FROM dbxlab.m04.ventes LIMIT 3;
```

Output of query #5:

| email_client            |
| ----------------------- |
| client85384@example.com |
| client108@example.com   |
| client73077@example.com |

The commands:
```bash
# 6. Refresh the reader's token
reader_token

# 7. Read the email_client column on behalf of the reader (expected: masked values)
reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
```

Output of command #7:
```console
$ reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "***@example.com"
    ],
    [
      "***@example.com"
    ],
    [
      "***@example.com"
    ]
  ],
  "error": null
}
```

Second step: a new table, a column with another name, the same tag, and no new policy.

The SQL queries:
```sql
-- 8. Create the clients_contact table, with an email column
CREATE TABLE dbxlab.m04.clients_contact AS
SELECT client_id, concat('client', CAST(client_id AS STRING), '@example.com') AS courriel
FROM dbxlab.m04.clients LIMIT 1000;

-- 9. Set the tag on the email column of the new table
SET TAG ON COLUMN dbxlab.m04.clients_contact.courriel dbxlab_m04_pii = email;
```

The commands:
```bash
# 10. Refresh the reader's token
reader_token

# 11. Read the email column on behalf of the reader (expected: masked values)
reader_sql "SELECT courriel FROM dbxlab.m04.clients_contact LIMIT 3"
```

Output of command #11:
```console
$ reader_sql "SELECT courriel FROM dbxlab.m04.clients_contact LIMIT 3"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "***@example.com"
    ],
    [
      "***@example.com"
    ],
    [
      "***@example.com"
    ]
  ],
  "error": null
}
```

Reading the result:
- **The mask follows the principal**: the administrator, outside `TO`, reads the addresses in clear text. The reader, a member of `dbxlab-m04-analystes`, only sees the domain.
- **The mask follows the tag**: the `clients_contact` table did not exist when the policy was created, and its column carries another name. The tag was enough: the schema's policy applies as soon as it is set.
- **Reading remains allowed**: the reader reads the new table thanks to the `SELECT` granted on the schema. The policy does not remove the row, it only changes the returned value.

### A row filter by tag, then the limit of a single filter

**Approach**: a governed tag `dbxlab_m04_geo` is set on the `region` column of the `ventes` table. A row filter policy, attached to the schema, only lets the group `dbxlab-m04-analystes` see the rows of the `IDF` region: the filter function returns true for visible rows. 
A second policy then targets the same table for the same group, with another function. The reader's query must then fail, since only one row filter can resolve per table and per user.

The SQL queries:
```sql
-- 12. Create the governed tag dbxlab_m04_geo
CREATE GOVERNED TAG dbxlab_m04_geo VALUES ('region');

-- 13. Set the tag on the region column of the ventes table
SET TAG ON COLUMN dbxlab.m04.ventes.region dbxlab_m04_geo = region;

-- 14. Create the filter function that keeps only the IDF region
CREATE OR REPLACE FUNCTION dbxlab.m04.region_idf(r STRING) RETURNS BOOLEAN RETURN r = 'IDF';

-- 15. Create the policy that applies this filter to tagged columns, for the group dbxlab-m04-analystes
CREATE POLICY idf_only ON SCHEMA dbxlab.m04
ROW FILTER dbxlab.m04.region_idf
TO `dbxlab-m04-analystes`
FOR TABLES MATCH COLUMNS has_tag_value('dbxlab_m04_geo', 'region') AS r USING COLUMNS (r);
```

The commands:
```bash
# 16. Refresh the reader's token
reader_token

# 17. Count sales by region on behalf of the reader (expected: IDF only)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
```

Output of command #17:
```console
$ reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "IDF",
      "1749763"
    ]
  ],
  "error": null
}
```

The SQL queries:
```sql
-- 18. Create a second filter function that keeps only the Nord region
CREATE OR REPLACE FUNCTION dbxlab.m04.region_nord(r STRING) RETURNS BOOLEAN RETURN r = 'Nord';

-- 19. Create a second policy on the same tagged columns, for the same group
CREATE POLICY nord_only ON SCHEMA dbxlab.m04
ROW FILTER dbxlab.m04.region_nord
TO `dbxlab-m04-analystes`
FOR TABLES MATCH COLUMNS has_tag_value('dbxlab_m04_geo', 'region') AS r USING COLUMNS (r);
```

The commands:
```bash
# 20. Refresh the reader's token
reader_token

# 21. Run the same query again on behalf of the reader (expected: an error, two filters)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
```

Output of command #21:
```console
$ reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
{
  "state": "FAILED",
  "rows": null,
  "error": "[ErrorClass=INVALID_PARAMETER_VALUE.UC_ABAC_MULTIPLE_ROW_FILTERS] Evaluation of ABAC policies on 'dbxlab.m04.ventes' resulted in multiple row filters. The following policies each apply a row filter: idf_only(ID: ABAC_POLICY/53397215-b8dc-459f-b6c4-29ee2d844dc5), nord_only(ID: ABAC_POLICY/9ceae64e-409c-4071-9828-0fbc14ba49fc). At most one row filter is allowed."
}
```

The SQL query:
```sql
-- 22. Delete the nord_only policy (back to a single filter, on IDF)
DROP POLICY nord_only ON SCHEMA dbxlab.m04;
```

Query #22 returns nothing on success.

Reading the result:
- **The filter acts before the aggregate**: the reader sees only one region, namely exactly the `IDF` count of query #10 from the initialization Lab. The other rows do not exist for them: the query reports nothing.
- **Two filters, no rows**: the second policy does not add to the first, neither by union nor by intersection. The query fails, and the message names the two conflicting policies with their identifier.
- **An error at read time**: `CREATE POLICY nord_only` succeeded. The conflict only appears in the reader's query, on a table its owner did not modify.

### The value list applies, except to the past

**Approach**: a plain tag `dbxlab_m04_owner` is set on the `magasins` table **before** its key becomes governed. A governed tag of the same name is then created, with a list of two values. Two assignments are attempted, one with a value from the list, the other outside it. The `information_schema.table_tags` view finally shows what remains set.

The SQL queries:
```sql
-- 23. Set a plain tag dbxlab_m04_owner on the magasins table
SET TAG ON TABLE dbxlab.m04.magasins dbxlab_m04_owner = marketing;

-- 24. Create a governed tag of the same name, limited to two values
CREATE GOVERNED TAG dbxlab_m04_owner VALUES ('finance', 'sales');

-- 25. Set the governed tag on the produits table, with a value from the list
SET TAG ON TABLE dbxlab.m04.produits dbxlab_m04_owner = finance;

-- 26. Set the governed tag on the clients table, with a value outside the list (expected: a refusal)
SET TAG ON TABLE dbxlab.m04.clients dbxlab_m04_owner = hr;
```

Output of query #26:
```text
[RequestId=4fb610a2-0c90-4872-83b8-fdea82c1f41f ErrorClass=INVALID_PARAMETER_VALUE.UC_TAG_POLICY_VALUE_NOT_ALLOWED] Tag value hr is not an allowed value for tag policy key dbxlab_m04_owner. Allowed values: [finance, sales].
```

The SQL query:
```sql
-- 27. List the tables of the schema that carry the dbxlab_m04_owner tag
SELECT table_name, tag_name, tag_value
FROM dbxlab.information_schema.table_tags
WHERE schema_name = 'm04' AND tag_name = 'dbxlab_m04_owner';
```

Output of query #27:

| table_name | tag_name         | tag_value |
| ---------- | ---------------- | --------- |
| magasins   | dbxlab_m04_owner | marketing |
| produits   | dbxlab_m04_owner | finance   |

Reading the result:
- **The list applies to every new assignment**: the value `hr` is refused, and the message recalls the permitted values. The value `finance` is accepted.
- **The past is not cleaned up**: the value `marketing`, set before the governed tag was created, remains on `magasins`. The assignment became governed without being corrected. The documentation specifies that this out-of-list value could not be set again.
- **An inventory to make before governing a key**: creating a governed tag on a key already in use does not fix out-of-list values. You must look for them yourself, for example in `information_schema.table_tags`.

### The same rule, by policy and then by hand

**Approach**: the Lab runs in three steps.
- **A new table**: the `ventes_2026` table is created by CTAS from `ventes`. We check whether it inherits column tags, then tag its `region` column, without creating a new policy.
- **An identical manual filter**: a manual row filter is set on `ventes` with **the same function** as the `idf_only` policy.
- **A different manual filter**: the manual filter is replaced by a **different** function, `region_nord`.

The SQL queries:
```sql
-- 28. Create the ventes_2026 table from ventes
CREATE TABLE dbxlab.m04.ventes_2026 AS
SELECT * FROM dbxlab.m04.ventes WHERE date_vente >= DATE'2026-01-01';

-- 29. List the column tags of ventes and ventes_2026 (did the new table inherit the tags?)
SELECT table_name, tag_name, tag_value
FROM dbxlab.information_schema.column_tags
WHERE schema_name = 'm04' and table_name in ('ventes','ventes_2026');
```

Output of query #29:

| table_name | tag_name       | tag_value |
| ---------- | -------------- | --------- |
| ventes     | dbxlab_m04_pii | email     |
| ventes     | dbxlab_m04_geo | region    |

The SQL query:
```sql
-- 30. Set the dbxlab_m04_geo tag on the region column of ventes_2026 (the schema's policy covers it, with no new policy)
SET TAG ON COLUMN dbxlab.m04.ventes_2026.region dbxlab_m04_geo = region;
```

The commands:
```bash
# 31. Refresh the reader's token
reader_token

# 32. Count the ventes_2026 sales by region on behalf of the reader (expected: IDF only)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes_2026 GROUP BY region"
```

Output of command #32:
```console
$ reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes_2026 GROUP BY region"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "IDF",
      "794841"
    ]
  ],
  "error": null
}
```

The SQL queries:
```sql
-- 33. Set a manual row filter (without ABAC) with the region_idf function, the one from the idf_only policy
ALTER TABLE dbxlab.m04.ventes SET ROW FILTER dbxlab.m04.region_idf ON (region);

-- 34. Count sales by region as administrator (does the manual filter apply to the owner?)
SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region;
```

Output of query #34:

| region | count(1) |
| ------ | -------- |
| IDF    | 1749763  |

The commands:
```bash
# 35. Refresh the reader's token
reader_token

# 36. Count sales by region on behalf of the reader (expected: IDF only, no error)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
```

Output of command #36:
```console
$ reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "IDF",
      "1749763"
    ]
  ],
  "error": null
}
```

The SQL queries:
```sql
-- 37. Replace the manual row filter with the region_nord function, different from the policy's
ALTER TABLE dbxlab.m04.ventes SET ROW FILTER dbxlab.m04.region_nord ON (region);

-- 38. Count sales by region as administrator
SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region;
```

Output of query #38:

| region | count(1) |
| ------ | -------- |
| Nord   | 1502226  |

The commands:
```bash
# 39. Refresh the reader's token
reader_token

# 40. Count sales by region on behalf of the reader (expected: an error, two different filters)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
```

Output of command #40:
```console
$ reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
{
  "state": "FAILED",
  "rows": null,
  "error": "[ErrorClass=INVALID_PARAMETER_VALUE.UC_ABAC_AND_NATIVE_ROW_FILTERS] Evaluation of ABAC policies on 'dbxlab.m04.ventes' resulted in multiple row filters. The native row filter 'dbxlab.m04.region_nord' and the following ABAC policies each apply a row filter: idf_only(ID: ABAC_POLICY/53397215-b8dc-459f-b6c4-29ee2d844dc5). At most one row filter is allowed."
}
```

Reading the result:
- **CTAS does not copy tags**: query #29 shows tags only on `ventes`. The `region` column of `ventes_2026` must be tagged by hand. Its `email_client` column is not tagged either: the `mask_email` policy therefore does not cover it.
- **One tag is enough, with no new policy**: once `region` is tagged, the schema's `idf_only` policy applies to `ventes_2026`. The reader sees only the 2026 sales in IDF.
- **The manual filter applies to everyone**: the function does not test the identity. The administrator, whom the policy leaves outside `TO`, now sees only IDF in query #34, then Nord in query #38.
- **Same function, no conflict**: with `region_idf` on both sides, the reader's query succeeds. With `region_nord`, it fails, with the code `UC_ABAC_AND_NATIVE_ROW_FILTERS`, which names the manual filter and the conflicting policy. This is the rule from the [official comparison](https://docs.databricks.com/aws/en/data-governance/unity-catalog/abac/abac-vs-rls-cm): two different functions block access.

### What the manual filter prohibits

**Approach**: the manual filter `region_nord` is still set on `ventes`. Three operations are attempted: time travel, a shallow clone and adding to an OpenSharing share. All three must be refused. 
The manual filter is then removed: `ventes` is now governed only by ABAC, and you are outside `TO` for each of its policies. The same operations are attempted again.

Reading version 0 of the `ventes` table:
```sql
-- 41. Read the ventes table at version 0 (expected: a refusal)
SELECT count(*) FROM dbxlab.m04.ventes VERSION AS OF 0;
```

Output of query #41:
```text
[ROW_LEVEL_SECURITY_FEATURE_NOT_SUPPORTED.TIME_TRAVEL] Row level security policies for `dbxlab`.`m04`.`ventes` are not supported: Time travel for table with row level security policy SQLSTATE: 0A000
```

Creating a shallow clone:
```sql
-- 42. Create a shallow clone of the ventes table (expected: a refusal)
CREATE TABLE dbxlab.m04.ventes_clone SHALLOW CLONE dbxlab.m04.ventes;
```

Output of query #42:
```text
[ROW_LEVEL_SECURITY_TABLE_CLONE_SOURCE_NOT_SUPPORTED] SHALLOW clone from table `dbxlab`.`m04`.`ventes` with row level security policy is not supported. SQLSTATE: 0A000
```

Creating the share, then adding the `ventes` table:
```sql
-- 43. Create the dbxlab_m04_share share
CREATE SHARE IF NOT EXISTS dbxlab_m04_share COMMENT 'dbxlab - module m04';

-- 44. Add the ventes table to the share (expected: a refusal)
ALTER SHARE dbxlab_m04_share ADD TABLE dbxlab.m04.ventes;
```

Output of query #44:
```text
[RequestId=f8b5ee06-f884-4968-90cf-52809286cf0a ErrorClass=INVALID_PARAMETER_VALUE] Table ventes has row level security or column masks, which is not supported by Delta Sharing.
```

Removing the manual row filter, then reading version 0 again:
```sql
-- 45. Remove the manual row filter from the ventes table (only the ABAC policies remain)
ALTER TABLE dbxlab.m04.ventes DROP ROW FILTER;

-- 46. Read the ventes table at version 0 (expected: success, time travel in Beta under ABAC)
SELECT count(*) FROM dbxlab.m04.ventes VERSION AS OF 0;
```

Output of query #46:

| count(1) |
| -------- |
| 10000000 |

Creating the clone and adding the table to the share, then removing the table and deleting the clone:
```sql
-- 47. Create a shallow clone of the ventes table (expected: success, the administrator is outside TO)
CREATE TABLE dbxlab.m04.ventes_clone SHALLOW CLONE dbxlab.m04.ventes;

-- 48. Add the ventes table to the share (expected: success, the share owner is not targeted)
ALTER SHARE dbxlab_m04_share ADD TABLE dbxlab.m04.ventes;

-- 49. Remove the ventes table from the share (to reuse the share later)
ALTER SHARE dbxlab_m04_share REMOVE TABLE dbxlab.m04.ventes;

-- 50. Delete the shallow clone
DROP TABLE dbxlab.m04.ventes_clone;
```

Reading the result:
- **Three refusals, three codes**: time travel and the clone are refused by Unity Catalog, with a `ROW_LEVEL_SECURITY_…` code and `SQLSTATE` `0A000` (feature not supported). The share is refused by OpenSharing, whose message keeps the old name, Delta Sharing.
- **The manual filter applies to everyone**: these refusals affect the administrator, the table owner. The per-table filter has no `EXCEPT` clause: nobody escapes it.
- **Under ABAC, non-targeted principals pass**: once the manual filter is removed, version 0 can be read (10 million rows), the clone is created and the table enters the share. The administrator is not in `TO`, so no policy applies to them.

### Deleting a tag cited by a policy breaks queries

**Approach**: the `mask_email` policy, created in the first Lab of this section, cites the governed tag `dbxlab_m04_pii`. The tag is deleted without touching the policy. The column is read by the administrator, then by the reader. The policy is then deleted, and the reader reads the column again.

The SQL queries:
```sql
-- 51. Delete the governed tag dbxlab_m04_pii, without deleting the policy that cites it
DROP GOVERNED TAG dbxlab_m04_pii;

-- 52. Read the email_client column as administrator
SELECT email_client FROM dbxlab.m04.ventes LIMIT 3;
```

Output of query #52:

| email_client            |
| ----------------------- |
| client85384@example.com |
| client108@example.com   |
| client73077@example.com |

The commands:
```bash
# 53. Refresh the reader's token
reader_token

# 54. Read the email_client column on behalf of the reader (expected: an error)
reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
```

Output of command #54:
```console
$ reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
{
  "state": "FAILED",
  "rows": null,
  "error": "[ErrorClass=INVALID_PARAMETER_VALUE.UC_ABAC_INVALID_TAG_POLICY_VALUE] Error evaluating ABAC policies on 'dbxlab.m04.ventes'. Policy 'ABAC_POLICY/8c330eac-f5ec-49f1-954b-cf75a5102c2d' references invalid tag value `email` for key `dbxlab_m04_pii`. Ensure the governed tag value is valid."
}
```

The SQL query:
```sql
-- 55. Delete the mask_email policy
DROP POLICY mask_email ON SCHEMA dbxlab.m04;
```

The commands:
```bash
# 56. Refresh the reader's token
reader_token

# 57. Read the email_client column again on behalf of the reader (expected: success, values in clear text)
reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
```

Output of command #57:
```console
$ reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "client112076@example.com"
    ],
    [
      "client181704@example.com"
    ],
    [
      "client77735@example.com"
    ]
  ],
  "error": null
}
```

Reading the result:
- **Deleting the tag is accepted**: `DROP GOVERNED TAG` succeeds although a policy cites the tag. Nothing warns at deletion time.
- **Only the targeted principals are affected**: the administrator, outside `TO`, still reads the column. For the reader, targeted by the policy, the query fails instead of returning masked values.
- **A different code from the documentation**: the documentation announces `UC_ABAC_UNKNOWN_TAG_POLICY`, but the Lab gets `UC_ABAC_INVALID_TAG_POLICY_VALUE`. The documentation explains that the key and its values remain set on the objects but are no longer governed: the policy finds the key, and it is the `email` value that it judges invalid.
- **Deleting the policy reopens access, without a mask**: after `DROP POLICY`, the reader reads the addresses in clear text. The order to follow is therefore to modify or delete the policy first, then the tag. 

# Semantic layer: metric views

## Overview

**A measure defined once.** A metric view is "the core implementation of Unity Catalog semantics in Unity Catalog". It declares fields (the axes, *fields*) and measures (the aggregates, *measures*) ([official documentation](https://docs.databricks.com/aws/en/metric-views/)). 
The aggregation is computed **at query time**, at the requested grain, whereas a standard view freezes its `GROUP BY` at creation. 
A metric view can be modeled as a star or a snowflake, with joins across several levels. 
It accepts window measures, an incrementally refreshed materialization that the engine uses by rewriting queries, and metadata for agents (synonyms, display names, formats). 

**The definition is a YAML document.** The specification, for example `version: 1.1`, declares among others `source`, `joins`, `fields` and `measures`. The keyword `dimensions` is still accepted as a synonym of `fields` "for backward compatibility". A measure can reuse a measure defined earlier by `MEASURE(name)`, without repeating the aggregate. 
The metric view is created with `CREATE VIEW … WITH METRICS LANGUAGE YAML AS $$ … $$` and read with `MEASURE()` and a `GROUP BY`.

**Functions depend on the Runtime.** The following table gives the minimum Runtime of each function, and its status as of late November 2026 when published ([feature availability](https://docs.databricks.com/aws/en/uc-semantics/metric-views/feature-availability)):

| Minimum Runtime | Function                                                 | Status as of late November 2026 |
| --------------- | -------------------------------------------------------- | -------------------------- |
| 17.3            | snowflake schema, materialization, metadata for agents   | not specified                   |
| 18.0            | BI compatibility mode                                    | Beta                            |
| 18.1            | one-to-many joins, window measures                       | window measures GA              |
| 18.2            | parameters                                               | GA                              |
| 19              | relations between metric views                           | Beta                            |

**Use case**: Three dashboards display a revenue figure and an average basket. One counts returns, the other does not, and the third averages the monthly average baskets.
- **Pros**: the metric view defines the measure once, with its filter, and serves it at every grain, ratios included. Dashboards, Genie and BI tools read the same definition.
- **Cons**: each consumer must run on a fairly recent Runtime for the functions used. Outside Databricks, reading goes through the BI compatibility mode, which is in Beta and absent from the Power BI connector.

## Points of attention

**The contract depends on each consumer's Runtime.** A definition that uses relations between metric views (Runtime 19) cannot be read on a cluster on 18 LTS. A definition with parameters requires at least Runtime 18.2 to be queried.

**The BI compatibility mode has its limits.** This mode lets external BI tools query metric views. 
As of late November 2026, it is in Beta, and requires a SQL warehouse or Runtime 18.0 or later. Several limits apply ([official documentation](https://docs.databricks.com/aws/en/partners/bi/bi-metric-view)):
- **Power BI**: the mode is not available in the Databricks connector for Power BI. Publishing metric views as Power BI semantic models is in Private Preview.
- **Joins**: automatic query rewriting does not work on a join, at query time, between a metric view and another table. Queries that call `MEASURE()` directly accept these joins.
- **Totals**: some BI tools compute totals on the client side. For a non-additive measure, a ratio or a distinct count, these totals "might display incorrect values".
- **Session**: the mode is set per session (`SET metric_view_bi_compatibility_mode = true;` on a SQL warehouse). It must be set again at each connection.

## Lab

### One measure, several axes

**Approach**: the metric view `orders_mv` is created on the sample table `samples.tpch.orders`. It declares three fields (order month, year and status) and three measures. The `avg_order_value` measure reuses the other two, `total_revenue` and `order_count`, through `MEASURE()`. The `total_revenue` measure is then read along two different axes, without modifying the view.

Creating the metric view, then the revenue by month:
```sql
-- 1. Create the orders_mv metric view
CREATE OR REPLACE VIEW dbxlab.m04.orders_mv
WITH METRICS LANGUAGE YAML AS $$
version: 1.1
source: samples.tpch.orders
fields:
  - name: order_month
    expr: DATE_TRUNC('MONTH', o_orderdate)
  - name: order_year
    expr: DATE_TRUNC('YEAR', o_orderdate)
  - name: order_status
    expr: o_orderstatus
measures:
  - name: order_count
    expr: COUNT(1)
  - name: total_revenue
    expr: SUM(o_totalprice)
  - name: avg_order_value
    expr: MEASURE(total_revenue) / MEASURE(order_count)
$$;

-- 2. Read the revenue by month, for the first 6 months
SELECT order_month, MEASURE(total_revenue) AS revenue
FROM dbxlab.m04.orders_mv GROUP BY ALL ORDER BY order_month
LIMIT 6;
```

Output of query #2:

| order_month              | revenue        |
| ------------------------ | -------------- |
| 1992-01-01T00:00:00.000Z | 14632465461.03 |
| 1992-02-01T00:00:00.000Z | 13702881250.25 |
| 1992-03-01T00:00:00.000Z | 14471982842.46 |
| 1992-04-01T00:00:00.000Z | 14154839483.68 |
| 1992-05-01T00:00:00.000Z | 14488605743.39 |
| 1992-06-01T00:00:00.000Z | 14141698293.18 |

Revenue by order status:
```sql
-- 3. Read the revenue by order status
SELECT order_status, MEASURE(total_revenue) AS revenue
FROM dbxlab.m04.orders_mv GROUP BY ALL;
```

Output of query #3:

| order_status | revenue         |
| ------------ | --------------- |
| P            | 35333603011.43  |
| F            | 549181919365.27 |
| O            | 548923692869.55 |

Reading the result:
- **One definition, two grains**: the same `total_revenue` measure is read by month, then by status. The view contains no `GROUP BY`: the query chooses the axis, and the engine computes the aggregate at that grain.
- **The measure is read through `MEASURE()`**: a metric view is not read like a table. A measure is called with `MEASURE(name)`, and `GROUP BY ALL` groups on the selected fields.

### A correct ratio at every grain

**Approach**: the annual average basket (`avg_order_value` measure) is read from the metric view. It is then recomputed by an ordinary query on the source table, which must write the full rule: sum of amounts divided by the number of orders, for each year.

The average basket per year, read from the metric view:
```sql
-- 4. Read the average basket per year in the metric view (the engine recomputes the ratio for each year)
SELECT order_year, MEASURE(avg_order_value) AS aov_metric_view
FROM dbxlab.m04.orders_mv GROUP BY ALL ORDER BY order_year;
```

Output of query #4:

| order_year               | aov_metric_view     |
| ------------------------ | ------------------- |
| 1992-01-01T00:00:00.000Z | 151049.904222645856 |
| 1993-01-01T00:00:00.000Z | 151225.713363511761 |
| 1994-01-01T00:00:00.000Z | 151219.734538421926 |
| 1995-01-01T00:00:00.000Z | 151044.147995261848 |
| 1996-01-01T00:00:00.000Z | 151202.033742243044 |
| 1997-01-01T00:00:00.000Z | 151110.176582753391 |
| 1998-01-01T00:00:00.000Z | 150953.774456451944 |

The same calculation, written out in full on the source table:
```sql
-- 5. Recompute the average basket per year on the source table (the calculation rule is written out in full)
SELECT
  DATE_TRUNC('YEAR', o_orderdate) AS order_year,
  SUM(o_totalprice) / COUNT(1) AS aov_metric_view
FROM samples.tpch.orders
GROUP BY ALL
ORDER BY order_year;
```

Output of query #5:

| order_year               | aov_metric_view     |
| ------------------------ | ------------------- |
| 1992-01-01T00:00:00.000Z | 151049.904222645856 |
| 1993-01-01T00:00:00.000Z | 151225.713363511761 |
| 1994-01-01T00:00:00.000Z | 151219.734538421926 |
| 1995-01-01T00:00:00.000Z | 151044.147995261848 |
| 1996-01-01T00:00:00.000Z | 151202.033742243044 |
| 1997-01-01T00:00:00.000Z | 151110.176582753391 |
| 1998-01-01T00:00:00.000Z | 150953.774456451944 |

Reading the result:
- **The same ratio, to the decimal**: both queries give the same values for the seven years. The metric view does not average ratios already computed: it recomputes `SUM(o_totalprice) / COUNT(1)` at the requested grain.
- **The rule is written only once**: query #4 says nothing about the calculation, while query #5 must rewrite it. An average of the monthly average baskets would generally give a different result, since months do not all have the same number of orders. This is the mistake the shared measure avoids.

# Data circulation: federation, lineage, discovery, quality and sharing

## Overview

**Seven functions, one question.** The data leaves its table: towards a reader, a dependency graph, a catalog or a partner. 

**Federation reads without copying**: Lakehouse Federation offers two approaches, both read-only ([official documentation](https://docs.databricks.com/aws/en/query-federation/)):
- **Query federation**: queries go out over JDBC to the external database, and the compute is shared between the source and Databricks. 
    - The sources are MySQL, PostgreSQL, Teradata, Oracle, Redshift, Salesforce Data 360, Snowflake, SQL Server, Azure Synapse, BigQuery and Databricks.
- **Catalog federation**: Databricks reads the object storage of a foreign catalog directly, with only its own compute. 
    - The sources include the Hive metastore, AWS Glue, Snowflake, Palantir Foundry, Salesforce Data 360 and Workday Data Connect.

> [!Note]
> For [PostgreSQL](https://docs.databricks.com/aws/en/query-federation/postgresql), filters, projections, aggregates and limits are pushed down to the source. It requires Runtime 13.3 LTS or later, or a pro or serverless SQL warehouse. As of late November 2026, Unity Catalog JDBC connections, a generic connection type, are GA on serverless compute, on Runtime 19 or later and on SQL warehouses 2025.40 or later ([October 2026 release notes](https://docs.databricks.com/aws/en/release-notes/product/2026/october)).

**Lineage is captured automatically**: 
- Unity Catalog captures lineage automatically, down to the column, for queries run on Databricks, in SQL or through Spark DataFrames ([official documentation](https://docs.databricks.com/aws/en/data-governance/unity-catalog/data-lineage)). 
- **External lineage** is GA as of late November 2026. 
- It declares assets outside Databricks, such as a source database or a BI report, to obtain a single graph ([official documentation](https://docs.databricks.com/aws/en/data-governance/unity-catalog/external-lineage)). 
    - These objects are declared in Catalog Explorer, through the SDK or the API. They do not enter the lineage system tables. A metastore accepts at most 10,000 of them, with 100,000 relationships.

**Discover and domains help you find things**:
- As of late November 2026, the Discover page and domains are GA ([October 2026 release notes](https://docs.databricks.com/aws/en/release-notes/product/2026/october)). 
- Search covers the names and comments of tables and columns. It only shows what the user is allowed to see ([official documentation](https://docs.databricks.com/aws/en/discover/)). 
- A **domain** relies on a governed tag of the same name. It starts as a draft, visible only to curators. An object enters the domain by receiving the tag, and a tagged catalog or schema brings its contents into it ([official documentation](https://docs.databricks.com/aws/en/uc-semantics/domains)). 
- Genie can suggest domains, to be reviewed before publication ([official documentation](https://docs.databricks.com/aws/en/discover/discover-page)). 
- At the account level, **Governance Hub** provides an overview of governance. It and its Tags page are in Beta as of late November 2026 ([official documentation](https://docs.databricks.com/aws/en/admin/governance-hub/)).

**Data Quality Monitoring monitors tables**: it brings together two functions, which run on serverless compute and are billed under the `DATA_QUALITY_MONITORING` product ([official documentation](https://docs.databricks.com/aws/en/data-quality-monitoring/)):
- **Anomaly detection**: enabled per schema, it tracks the freshness and completeness of each table, based on its history. It supports neither views nor foreign tables ([official documentation](https://docs.databricks.com/aws/en/data-governance/unity-catalog/data-quality-monitoring/anomaly-detection/)). As of late November 2026, it is GA, and its results are gathered in the system table `system.data_quality_monitoring.table_results` ([October 2026 release notes](https://docs.databricks.com/aws/en/release-notes/product/2026/october)).
- **Data profiling** (profiling, formerly Lakehouse Monitoring): a monitor set on a table writes its metrics to two tables in the chosen output schema. Their names reuse the table's name, suffixed `_profile_metrics` (descriptive statistics) or `_drift_metrics` (data drift) ([official documentation](https://docs.databricks.com/aws/en/data-quality-monitoring/data-profiling/)).

> [!Note]
> For a profiling monitor, the API requires an output schema (`output_schema_id`) and exactly one profile type among `inference_log`, `time_series` and `snapshot`.
> The `data-quality` CLI creates both kinds of monitors: schema-level for anomaly detection, table-level for profiling.

**OpenSharing shares without copying**: 
- Delta Sharing is now called OpenSharing. 
- The project is hosted by the LF AI & Data Foundation (Linux Foundation), at the *sandbox* stage, the entry step before incubation. 
- Existing Delta Sharing clients and integrations remain compatible. 
- As of late November 2026, two functions are GA:
    - **SecureConnect**: sharing from storage behind a firewall or a private endpoint, without opening the network to each recipient
    - **sharing of metric views**: reserved for Databricks recipients

> [!Note]
> A recipient outside Databricks (open recipient) is created with `CREATE RECIPIENT`. Its activation link is read with `DESCRIBE RECIPIENT`, and the credentials file can only be downloaded once. The token lifetime, by default, follows the one set on the metastore, and does not exceed one year.

**The Marketplace distributes through OpenSharing**: 
- A listing offers tables, volumes, models, notebooks, metric views, MCP servers and agent skills.
- Only tables are open to all consumers, including on other platforms. Other assets are reserved for Databricks consumers. 
- As of late November 2026, sharing of agent skills is GA ([November 2026 release notes](https://docs.databricks.com/aws/en/release-notes/product/2026/november)). 
- Third-party apps install and run in the consumer's workspace. 

**Clean Rooms let parties collaborate without showing their data**:
- A clean room is an environment where each party brings its data without directly accessing that of the others. 
- It relies on OpenSharing and serverless compute, and accommodates at most ten collaborators ([official documentation](https://docs.databricks.com/aws/en/clean-rooms/)). 
- As of late November 2026, packaged clean rooms, JAR processing, shared outputs, creation with an identity resolution provider and serverless GPUs are GA. 


**Use case n°1**: A partner reads an extract of the sales every day.
- **Pros**: open OpenSharing avoids copying. The partner does not need a Databricks account and reads the share with the open-source client.
- **Cons**: compute for a shared view is borne by the provider, and a table with a row filter or column mask cannot be shared. A partner in another region or another cloud generates data egress charges, to be costed before opening.

**Use case n°2**: Read an external PostgreSQL database without copying it.
- **Pros**: federation queries the database in place. It suits a one-off, filtered read that accepts the source's latency.
- **Cons**: for a table read a hundred times a day, ingestion costs less, both for the source and for the reader.

**Use case n°3**: An advertiser and a media company measure the overlap of their audiences without showing each other their data.
- **Pros**: the clean room runs the analysis without either party seeing the other's raw data.
- **Cons**: each notebook waits for approval from the other collaborators. If raw data can circulate, a simple share is enough.

**Use case n°4**: A production column must be renamed.
- **Pros**: column lineage shows which tables and which dashboards read it. Discover and domains then help an analyst find the new table.
- **Cons**: lineage must be read before the rename, since the rename cuts it. Without comments, Discover can only search the table by its name and its column names.

## Points of attention

The following table summarizes, for each function, the main limit or cost:

| Function    | Limit or cost                                                                                                | Source                                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Federation  | read-only, performance tied to the remote database                                                           | [official documentation](https://docs.databricks.com/aws/en/query-federation/)                                                          |
| Lineage     | lost when a catalog, schema, table, view or column is renamed                                                | [official documentation](https://docs.databricks.com/aws/en/data-governance/unity-catalog/data-lineage)                                 |
| Discover    | an asset not registered in Unity Catalog may remain undiscoverable                                           | [official documentation](https://docs.databricks.com/aws/en/discover/)                                                                  |
| Domains     | GA in the interface, API in Beta                                                                             | [API reference](https://docs.databricks.com/api/domains/v1/domain)                                                                      |
| Quality     | a new table stays in training, disabling anomaly detection deletes its tables                                | [official documentation](https://docs.databricks.com/aws/en/data-governance/unity-catalog/data-quality-monitoring/anomaly-detection/) |
| OpenSharing | egress fees between regions or clouds, compute for shared views, no table with a row filter or column mask   | [official documentation](https://docs.databricks.com/aws/en/opensharing/create-share)                                                   |
| Marketplace | commercial relationship managed outside the marketplace                                                      | [official documentation](https://docs.databricks.com/aws/en/marketplace/create-listing)                                                 |
| Clean Rooms | each notebook approved by the other collaborators                                                            | [official documentation](https://docs.databricks.com/aws/en/clean-rooms/)                                                               |

**Lineage breaks on rename**:
- "Lineage is not preserved for renamed catalogs, schemas, tables, views, or columns" ([official documentation](https://docs.databricks.com/aws/en/data-governance/unity-catalog/data-lineage)). 
- The impact analysis must therefore be done **before** renaming. Afterwards, the graph no longer links the old name to the new one.

**Anomaly detection needs history**:
- A newly monitored table stays in the "Training" state while the model lacks data. 
- Smart scanning can also delay the indicators of some tables by up to two weeks. 
- Deletion does not have the same effect depending on the function:
    - **Anomaly detection**: disabling it deletes the job and all its tables and information, with no way back.
    - **Profiling**: deleting a monitor leaves its metrics tables and its dashboard in place.

**Sharing has a cost at the provider**:
- **Data egress**: "your cloud vendor might charge data egress fees when you share data across clouds or regions". A share within the same region does not generate any. The workarounds are local replication in the recipients' region, or Cloudflare R2 storage, with no egress fees, except for sharing views.
- **Shared views**: the view is queried and temporarily materialized. If the recipient has no direct access to the data, "LIMIT clauses and predicate pushdown aren't supported", and the result is fully materialized before being returned. 
    - The `system.sharing.materialization_history` table, in Public Preview, tracks these materializations, and `system.billing.usage` tracks their cost.
- **Filters and masks**: "Providers can't share tables with row filters or column masks". A dynamic view based on the recipient's properties can replace them.


**Trust has a usage cost**: Several constraints apply in a clean room ([official documentation](https://docs.databricks.com/aws/en/clean-rooms/))
- **Approval**: a notebook, even one submitted for oneself, must be approved by the other collaborators before running.
- **Firewall**: data behind a storage firewall is not accessible by default. It requires Databricks default storage, a rule that allows serverless compute, or SecureConnect.
- **Output tables**: they are temporary, read-only, and limited in number per notebook. They expire 30 days after the run ends ([official documentation](https://docs.databricks.com/aws/en/clean-rooms/output-tables)).

## Lab

### Federation

#### A real public PostgreSQL database, without copying

**Approach**: RNAcentral publishes a public PostgreSQL database, `pfmegrnargs`. Its host, port, user and password are given on its [documentation page](https://docs.rnacentral.org/database). A Unity Catalog connection and a foreign catalog make it readable from Databricks, without copying. The database's schemas are listed, then ten rows of the `rnacen.xref` table are read.

The connection, the foreign catalog and the list of its schemas (values to copy from the RNAcentral page):
```sql
-- 1. Create the PostgreSQL connection (values to copy from the RNAcentral page)
CREATE CONNECTION dbxlab_m04_rnacentral TYPE postgresql
OPTIONS (host '<host>', port '5432', user '<user>', password '<password>');

-- 2. Create the foreign catalog on the pfmegrnargs database
CREATE FOREIGN CATALOG dbxlab_m04_rnacentral USING CONNECTION dbxlab_m04_rnacentral
OPTIONS (database 'pfmegrnargs');

-- 3. List the database's schemas
SHOW SCHEMAS IN dbxlab_m04_rnacentral;
```

Queries #1 and #2 return nothing on success.

Output of query #3:

| databaseName       |
| ------------------ |
| database           |
| information_schema |
| pg_catalog         |
| public             |
| release            |
| rnacen             |

Reading 10 rows of the `rnacen.xref` table:
```sql
-- 4. Read 10 rows of the rnacen.xref table, filtered for the human species (taxid 9606)
SELECT urs, taxid, ac FROM dbxlab_m04_rnacentral.rnacen.xref
WHERE taxid = 9606 LIMIT 10;
```

Output of query #4:

| urs           | taxid | ac                                    |
| ------------- | ----- | ------------------------------------- |
| URS0000200C14 | 9606  | MG660527.1:5656..5728:tRNA            |
| URS0000200C14 | 9606  | MH807322.1:5656..5728:tRNA            |
| URS0000200C14 | 9606  | MH807351.1:5656..5728:tRNA            |
| URS0000DBAAB2 | 9606  | CM034959.1:16181346..16387890:ncRNA   |
| URS000258AC81 | 9606  | CM021573.2:124632409..124637884:ncRNA |
| URS00003B0FCC | 9606  | DQ579710.1:1..31:ncRNA                |
| URS0002245BF4 | 9606  | OA988255.1:1..2352:ncRNA              |
| URS0000119CE6 | 9606  | DQ304929.1:1670..3227:rRNA            |
| URS00025A94A3 | 9606  | CM034958.1:125941614..125950710:ncRNA |
| URS0000EF6936 | 9606  | CM034951.1:95416829..95421096:ncRNA   |

Reading the result:
- **The remote database appears as a catalog**: its PostgreSQL schemas become Unity Catalog schemas, and its table is read by a three-part name. No data is copied into Databricks.
- **The filter and the limit matter**: the `xref` table lists cross-references to other databases, and it is large. Without a `WHERE` or a `LIMIT`, the query would pull it in full. The next Lab shows that they are indeed pushed down to PostgreSQL.

#### Read-only, and what goes to PostgreSQL

**Approach**: an insert into the foreign table is attempted, then the execution plan of the previous read is displayed.

The write attempt on the foreign table:
```sql
-- 5. Insert a row into the rnacen.xref table (expected: a refusal)
INSERT INTO dbxlab_m04_rnacentral.rnacen.xref (urs, taxid, ac) VALUES ('x', 0, 'x');
```

Output of query #5:
```text
PERMISSION_DENIED: Only READ credentials can be retrieved for foreign tables.
```

The read's execution plan:
```sql
-- 6. Display the execution plan of the read on the rnacen.xref table
EXPLAIN FORMATTED
SELECT urs, taxid, ac FROM dbxlab_m04_rnacentral.rnacen.xref WHERE taxid = 9606 LIMIT 10;
```

Output of query #6:
```text
== Physical Plan ==
PhotonResultStage (5)
+- PhotonColumnarToRow (4)
   +- PhotonProject (3)
      +- PhotonRowToColumnar (2)
         +- * Scan JDBC v1 Relation from v2 scan dbxlab_m04_rnacentral.rnacen.xref (1)


(1) Scan JDBC v1 Relation from v2 scan dbxlab_m04_rnacentral.rnacen.xref [codegen id : 1]
Output [3]: [urs#13714, ac#13719, taxid#13721L]
Arguments: [urs#13714, ac#13719, taxid#13721L], [StructField(urs,StringType,true), StructField(ac,StringType,true), StructField(taxid,LongType,true)], PushedDownOperators(None,None,Some(10),None,List(),ArraySeq(taxid IS NOT NULL, taxid = 9606),List(),Some(dbxlab_m04_rnacentral.rnacen.xref)), JDBCRDD[685] at $anonfun$lazySparkPlan$3 at PlanEvolutionManifestCapturing.scala:171, JDBC v1 Relation from v2 scan, `dbxlab_m04_rnacentral`.`rnacen`.`xref`, Statistics(sizeInBytes=8.0 EiB, ColumnStat: N/A)
External engine query: SELECT "urs","ac","taxid" FROM "rnacen"."xref"  WHERE ("taxid" IS NOT NULL) AND ("taxid" = 9606)   LIMIT 10 

(2) PhotonRowToColumnar
Input [3]: [urs#13714, ac#13719, taxid#13721L]

(3) PhotonProject
Input [3]: [urs#13714, ac#13719, taxid#13721L]
Arguments: [urs#13714, taxid#13721L, ac#13719]

(4) PhotonColumnarToRow
Input [3]: [urs#13714, taxid#13721L, ac#13719]

(5) PhotonResultStage
Input [3]: [urs#13714, taxid#13721L, ac#13719]


== Photon Explanation ==
The query is fully supported by Photon.
```

Reading the result:
- **The write is refused**: Unity Catalog only issues read credentials for a foreign table. Federation is read-only, as the documentation announces.
- **The filter and the limit go to the source**: `PushedDownOperators` carries the limit (`Some(10)`) and the filters (`taxid IS NOT NULL, taxid = 9606`). The `External engine query` line shows the query actually sent to PostgreSQL, columns, `WHERE` and `LIMIT` included. Databricks receives only the ten rows.
- **Databricks ignores the table size**: `Statistics(sizeInBytes=8.0 EiB)` reflects Spark's default value (`spark.sql.defaultSizeInBytes`), for lack of statistics on the remote table.

### Lineage

#### Lineage captured without declaring anything

**Approach**: the table `prix_par_categorie` is derived from the `produits` table by a `CREATE TABLE … AS SELECT`. No lineage is declared. The system tables `system.access.table_lineage` and `system.access.column_lineage` are then read.

> [!Note]
> In this Lab, lineage took more than 5 minutes to appear in the system tables. You must wait between query #1 and query #2.

Creating the derived table, then the table-level lineage:
```sql
-- 1. Create the prix_par_categorie table from the produits table
CREATE TABLE dbxlab.m04.prix_par_categorie AS
SELECT categorie, AVG(prix_catalogue) AS prix_moyen
FROM dbxlab.m04.produits GROUP BY categorie;

-- 2. Read the table-level lineage in system.access.table_lineage
SELECT DISTINCT source_table_full_name FROM system.access.table_lineage
WHERE target_table_full_name = 'dbxlab.m04.prix_par_categorie';
```

Query #1 returns nothing on success.

Output of query #2:

| source_table_full_name |
| ---------------------- |
| dbxlab.m04.produits    |

Column-level lineage:
```sql
-- 3. Read the column-level lineage in system.access.column_lineage
SELECT DISTINCT source_column_name, target_column_name FROM system.access.column_lineage
WHERE target_table_full_name = 'dbxlab.m04.prix_par_categorie';
```

Output of query #3:

| source_column_name | target_column_name |
| ------------------ | ------------------ |
| prix_catalogue     | prix_moyen         |
| categorie          | categorie          |

Reading the result:
- **Nothing was declared**: simply running query #1 is enough. Unity Catalog links the created table to its source.
- **The computed column keeps its source**: `prix_moyen` is linked to `prix_catalogue`, through the `AVG` aggregate. This level of detail is what makes it possible to measure the impact of changing a column.

#### Renaming cuts the lineage

**Approach**: the table `prix_par_categorie` is renamed to `prix_par_categorie_v2`. The lineage is read under the new name, then under the old one. Lineage is captured when queries run, and the rename does not update it: no row is expected under the new name.

> [!Note]
> As in the previous Lab, wait a few minutes between query #4 and query #5.

Renaming the table, then the lineage under the new name:
```sql
-- 4. Rename the prix_par_categorie table to prix_par_categorie_v2
ALTER TABLE dbxlab.m04.prix_par_categorie RENAME TO dbxlab.m04.prix_par_categorie_v2;

-- 5. Read the lineage under the new name (expected: no rows)
SELECT DISTINCT source_table_full_name FROM system.access.table_lineage
WHERE target_table_full_name = 'dbxlab.m04.prix_par_categorie_v2';
```

Query #4 returns nothing on success.

Output of query #5:
```text
0 row(s)
```

The lineage under the old name:
```sql
-- 6. Read the lineage under the old name (expected: the rows already captured)
SELECT DISTINCT source_table_full_name FROM system.access.table_lineage
WHERE target_table_full_name = 'dbxlab.m04.prix_par_categorie';
```

Output of query #6:

| source_table_full_name |
| ---------------------- |
| dbxlab.m04.produits    |

Reading the result:
- **The new name has no history**: query #5 returns no rows. The rename does not rewrite the lineage already captured, as the documentation announces: "Lineage is not preserved for renamed catalogs, schemas, tables, views, or columns".
- **The old name keeps its own**: query #6 still returns the source, under a table name that no longer exists. A lineage search on `prix_par_categorie_v2` therefore does not find its source.

### Discover and domains

#### A domain is a governed tag

**Approach**: the governed tag `dbxlab_m04_marketing` is created, then the domain of the same name, as a draft. Managing domains requires the `MANAGE DISCOVER` privilege at the account level, or `MANAGE DOMAIN` on the domain. Account and workspace admins have `MANAGE DISCOVER` by default. The domain is created through the API (in Beta), called with `databricks api`.

The SQL query:
```sql
-- 1. Create the governed tag dbxlab_m04_marketing
CREATE GOVERNED TAG dbxlab_m04_marketing VALUES ('dbxlab_m04_marketing');
```

Query #1 returns nothing on success.

Creating the draft domain:
```bash
# 2. Create the draft domain, associated with the dbxlab_m04_marketing tag
databricks api post /api/2.0/domains -p dbxlab \
  --json '{"tag_key": "dbxlab_m04_marketing", "draft": true, "subtitle": "dbxlab module m04"}'
```

Output of command #2:
```console
$ databricks api post /api/2.0/domains -p dbxlab \
>   --json '{"tag_key": "dbxlab_m04_marketing", "draft": true, "subtitle": "dbxlab module m04"}'
{
  "domain_id": "5b47d719-dd58-4eb1-a2d4-41fa44e7e6e2",
  "tag_key": "dbxlab_m04_marketing",
  "effective_draft": true,
  "subtitle": "dbxlab module m04",
  "create_time": "2026-11-26T13:25:20.570Z",
  "name": "domains/5b47d719-dd58-4eb1-a2d4-41fa44e7e6e2",
  "update_time": "2026-11-26T13:25:20.570Z"
}
```

Reading the domain in the list of domains:
```bash
# 3. Read the domain in the list of domains
databricks api get /api/2.0/domains -p dbxlab | jq '.. | objects | select(.tag_key? == "dbxlab_m04_marketing")'
```

Output of command #3:
```console
$ databricks api get /api/2.0/domains -p dbxlab | jq '.. | objects | select(.tag_key? == "dbxlab_m04_marketing")'
{
  "domain_id": "5b47d719-dd58-4eb1-a2d4-41fa44e7e6e2",
  "tag_key": "dbxlab_m04_marketing",
  "effective_draft": true,
  "subtitle": "dbxlab module m04",
  "create_time": "2026-11-26T13:25:20.570Z",
  "name": "domains/5b47d719-dd58-4eb1-a2d4-41fa44e7e6e2",
  "update_time": "2026-11-26T13:25:20.570Z"
}
```

The domain in the Discover page:
[![Discover page, Domains filter: domain dbxlab_m04_marketing, in Draft, next to the General domain](/blog/web/20270110_Blog_Databricks2026_M04_01.png "Domain dbxlab_m04_marketing in Discover")](/blog/web/20270110_Blog_Databricks2026_M04_01.png) 

Reading the result:
- **The domain is just a tag**: creation only requires the tag key (`tag_key`). The domain does not hold a list of objects: it is the tagged objects that fill it.
- **It starts as a draft**: `effective_draft` is `true`. A draft domain is only visible to curators. It is published from its page, and consumers can then use it as a search filter.

#### A table enters the domain through its tag

**Approach**: the governed tag `dbxlab_m04_marketing` is set on the `prix_par_categorie_v2` table, created in the lineage Lab. The domain page is then reopened in Discover.

The SQL query:
```sql
-- 4. Set the dbxlab_m04_marketing tag on the prix_par_categorie_v2 table
SET TAG ON TABLE dbxlab.m04.prix_par_categorie_v2 dbxlab_m04_marketing = dbxlab_m04_marketing;
```

Query #4 returns nothing on success.

The table in the domain, in the Discover page:
[![Page of domain dbxlab_m04_marketing: table prix_par_categorie_v2 of schema dbxlab.m04 appears under Tables and in the assets list](/blog/web/20270110_Blog_Databricks2026_M04_02.png "Table prix_par_categorie_v2 in the domain")](/blog/web/20270110_Blog_Databricks2026_M04_02.png) 

Reading the result:
- **The tag is enough**: no call to the domains API is needed. The table appears in the domain as soon as it carries the tag.
- **A tag set higher up covers all the content**: set on a catalog or a schema, the tag is inherited by its tables, which all enter the domain. This inherited tag cannot be removed from an isolated table: it must be changed on the parent.

### Data quality

#### Anomaly detection on a schema

**Approach**: anomaly detection is enabled on the `dbxlab.m04` schema through a monitor of type `schema`. Its configuration is read back, then its results are read from the system table `system.data_quality_monitoring.table_results`. The schema's tables were created in the previous hours: no verdict is expected, only the `Training` state. 
The monitor is deleted at the end of the Lab, because its analyses are billed in serverless DBUs, under the `DATA_QUALITY_MONITORING` product.

Retrieving the schema ID, then creating the monitor:
```bash
# 1. Retrieve the ID of the dbxlab.m04 schema
export SCHEMA_ID=$(databricks schemas get dbxlab.m04 -p dbxlab -o json | jq -r .schema_id)

# 2. Create an anomaly detection monitor on the dbxlab.m04 schema
databricks data-quality create-monitor --json "{ \"object_type\": \"schema\", \"object_id\": \"$SCHEMA_ID\", \"anomaly_detection_config\": {} }" -p dbxlab
```

Command #1 returns nothing on success.

Output of command #2:
```console
$ databricks data-quality create-monitor --json "{ \"object_type\": \"schema\", \"object_id\": \"$SCHEMA_ID\", \"anomaly_detection_config\": {} }" -p dbxlab
{
  "anomaly_detection_config": {},
  "object_id": "a6c1a22c-a421-4f41-83fc-a49b8f2f0a37",
  "object_type": "schema"
}
```

Reading the monitor configuration:
```bash
# 3. Read the monitor configuration
databricks data-quality get-monitor schema "$SCHEMA_ID" -p dbxlab -o json
```

Output of command #3:
```console
$ databricks data-quality get-monitor schema "$SCHEMA_ID" -p dbxlab -o json
{
  "anomaly_detection_config": {},
  "object_id": "a6c1a22c-a421-4f41-83fc-a49b8f2f0a37",
  "object_type": "schema"
}
```

> [!Note]
> The system table `system.data_quality_monitoring.table_results` takes several minutes to receive the first rows from the monitor. You must wait between command #2 and query #4.

The SQL query:
```sql
-- 4. Read the monitor results for the tables of the dbxlab.m04 schema (expected: the Training state, or no rows)
SELECT * FROM system.data_quality_monitoring.table_results
WHERE catalog_name = 'dbxlab' AND schema_name = 'm04';
```

Output of query #4:

| event_time               | catalog_name | schema_name | table_name            | catalog_id | schema_id                            | table_id                             | status   | freshness                                                                                                                             | completeness                                                                                                                                                                                                                                                                                                       | downstream_impact | root_cause_analysis | _internal_debug_info                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------ | ------------ | ----------- | --------------------- | ---------- | ------------------------------------ | ------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-11-26T13:51:28.655Z | dbxlab       | m04         | produits              | ...        | a6c1a22c-a421-4f41-83fc-a49b8f2f0a37 | 5a0c04d7-b856-4a18-b5bd-8e1d74d7cb38 | Training | {"status":"Unknown","commit_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"predicted_value":null}} | {"status":"Unknown","total_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null},"daily_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null}} | null              | null                | {"event_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_event_value":null,"predicted_event_value":null,"last_event_latency_seconds":null,"predicted_event_latency_seconds":null,"event_column":null},"unhealthy_groups":[],"status_since":"2026-11-26T13:51:28.655Z","is_static":false,"completeness":{"historical_row_count":[{"timestamp":"2026-11-26T13:00:00.000Z","row_count":500,"predicted_value":null,"predicted_upper_bound":null,"predicted_lower_bound":null}]},"commit_freshness":{"commit_history":[{"version":"0","timestamp":"2026-11-26T08:26:55.680Z","operation":"CREATE OR REPLACE TABLE AS SELECT","operation_metrics":{"numFiles":"8","numRemovedFiles":"0","numRemovedBytes":"0","numDeletionVectorsRemoved":"0","numOutputRows":"500","numOutputBytes":"17381"}}]},"custom_sql":[],"rca":null,"run_cost":{"pct_of_total_duration":0.013746149289001594},"scans_in_last_week_count":null,"became_healthy_time":null,"last_healthy_time":null}               |
| 2026-11-26T13:51:28.653Z | dbxlab       | m04         | clients               | ...        | a6c1a22c-a421-4f41-83fc-a49b8f2f0a37 | 97809eab-7d69-46a9-a673-d50238b85353 | Training | {"status":"Unknown","commit_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"predicted_value":null}} | {"status":"Unknown","total_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null},"daily_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null}} | null              | null                | {"event_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_event_value":null,"predicted_event_value":null,"last_event_latency_seconds":null,"predicted_event_latency_seconds":null,"event_column":null},"unhealthy_groups":[],"status_since":"2026-11-26T13:51:28.653Z","is_static":false,"completeness":{"historical_row_count":[{"timestamp":"2026-11-26T13:00:00.000Z","row_count":200000,"predicted_value":null,"predicted_upper_bound":null,"predicted_lower_bound":null}]},"commit_freshness":{"commit_history":[{"version":"0","timestamp":"2026-11-26T08:26:58.603Z","operation":"CREATE OR REPLACE TABLE AS SELECT","operation_metrics":{"numFiles":"8","numRemovedFiles":"0","numRemovedBytes":"0","numDeletionVectorsRemoved":"0","numOutputRows":"200000","numOutputBytes":"547968"}}]},"custom_sql":[],"rca":null,"run_cost":{"pct_of_total_duration":0.013792647346756186},"scans_in_last_week_count":null,"became_healthy_time":null,"last_healthy_time":null}        |
| 2026-11-26T13:51:28.655Z | dbxlab       | m04         | magasins_nord         | ...        | a6c1a22c-a421-4f41-83fc-a49b8f2f0a37 | a6bff6da-29c2-4a22-9bbf-9f8349d809e7 | Training | {"status":"Unknown","commit_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"predicted_value":null}} | {"status":"Unknown","total_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null},"daily_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null}} | null              | null                | {"event_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_event_value":null,"predicted_event_value":null,"last_event_latency_seconds":null,"predicted_event_latency_seconds":null,"event_column":null},"unhealthy_groups":[],"status_since":"2026-11-26T13:51:28.655Z","is_static":false,"completeness":{"historical_row_count":[{"timestamp":"2026-11-26T13:00:00.000Z","row_count":6,"predicted_value":null,"predicted_upper_bound":null,"predicted_lower_bound":null}]},"commit_freshness":{"commit_history":[{"version":"0","timestamp":"2026-11-26T09:00:34.224Z","operation":"CREATE TABLE AS SELECT","operation_metrics":{"numFiles":"1","numOutputRows":"6","numOutputBytes":"1393"}}]},"custom_sql":[],"rca":null,"run_cost":{"pct_of_total_duration":0.013806468181096489},"scans_in_last_week_count":null,"became_healthy_time":null,"last_healthy_time":null}                                                                                                           |
| 2026-11-26T13:51:28.655Z | dbxlab       | m04         | prix_par_categorie_v2 | ...        | a6c1a22c-a421-4f41-83fc-a49b8f2f0a37 | 66927546-78e5-4aea-af00-787693195aa2 | Training | {"status":"Unknown","commit_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"predicted_value":null}} | {"status":"Unknown","total_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null},"daily_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null}} | null              | null                | {"event_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_event_value":null,"predicted_event_value":null,"last_event_latency_seconds":null,"predicted_event_latency_seconds":null,"event_column":null},"unhealthy_groups":[],"status_since":"2026-11-26T13:51:28.655Z","is_static":false,"completeness":{"historical_row_count":[]},"commit_freshness":{"commit_history":[{"version":"0","timestamp":"2026-11-26T13:12:59.924Z","operation":"CREATE TABLE AS SELECT","operation_metrics":{"numFiles":"1","numOutputRows":"8","numOutputBytes":"1302"}}]},"custom_sql":[],"rca":null,"run_cost":{"pct_of_total_duration":0.013736553527361946},"scans_in_last_week_count":null,"became_healthy_time":null,"last_healthy_time":null}                                                                                                                                                                                                                                                  |
| 2026-11-26T13:51:28.656Z | dbxlab       | m04         | ventes_2026           | ...        | a6c1a22c-a421-4f41-83fc-a49b8f2f0a37 | 7ddc4000-2cf7-4a31-90b4-feb1ee5c0a2f | Training | {"status":"Unknown","commit_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"predicted_value":null}} | {"status":"Unknown","total_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null},"daily_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null}} | null              | null                | {"event_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_event_value":null,"predicted_event_value":null,"last_event_latency_seconds":null,"predicted_event_latency_seconds":null,"event_column":null},"unhealthy_groups":[],"status_since":"2026-11-26T13:51:28.656Z","is_static":false,"completeness":{"historical_row_count":[{"timestamp":"2026-11-26T13:00:00.000Z","row_count":4544135,"predicted_value":null,"predicted_upper_bound":null,"predicted_lower_bound":null}]},"commit_freshness":{"commit_history":[{"version":"0","timestamp":"2026-11-26T10:29:04.450Z","operation":"CREATE TABLE AS SELECT","operation_metrics":{"numFiles":"3","numOutputRows":"4544135","numOutputBytes":"61625028"}}]},"custom_sql":[],"rca":null,"run_cost":{"pct_of_total_duration":0.013618088728082256},"scans_in_last_week_count":null,"became_healthy_time":null,"last_healthy_time":null}                                                                                           |
| 2026-11-26T13:51:28.654Z | dbxlab       | m04         | clients_contact       | ...        | a6c1a22c-a421-4f41-83fc-a49b8f2f0a37 | 049f5037-7e4a-433d-bb6b-51504f755a35 | Training | {"status":"Unknown","commit_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"predicted_value":null}} | {"status":"Unknown","total_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null},"daily_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null}} | null              | null                | {"event_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_event_value":null,"predicted_event_value":null,"last_event_latency_seconds":null,"predicted_event_latency_seconds":null,"event_column":null},"unhealthy_groups":[],"status_since":"2026-11-26T13:51:28.654Z","is_static":false,"completeness":{"historical_row_count":[{"timestamp":"2026-11-26T13:00:00.000Z","row_count":1000,"predicted_value":null,"predicted_upper_bound":null,"predicted_lower_bound":null}]},"commit_freshness":{"commit_history":[{"version":"0","timestamp":"2026-11-26T10:05:51.448Z","operation":"CREATE TABLE AS SELECT","operation_metrics":{"numFiles":"1","numOutputRows":"1000","numOutputBytes":"2809"}}]},"custom_sql":[],"rca":null,"run_cost":{"pct_of_total_duration":0.013678706232007006},"scans_in_last_week_count":null,"became_healthy_time":null,"last_healthy_time":null}                                                                                                     |
| 2026-11-26T13:51:28.654Z | dbxlab       | m04         | magasins              | ...        | a6c1a22c-a421-4f41-83fc-a49b8f2f0a37 | 18d0d6a0-c94c-4186-a964-d41a0b7def47 | Training | {"status":"Unknown","commit_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"predicted_value":null}} | {"status":"Unknown","total_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null},"daily_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null}} | null              | null                | {"event_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_event_value":null,"predicted_event_value":null,"last_event_latency_seconds":null,"predicted_event_latency_seconds":null,"event_column":null},"unhealthy_groups":[],"status_since":"2026-11-26T13:51:28.654Z","is_static":false,"completeness":{"historical_row_count":[{"timestamp":"2026-11-26T13:00:00.000Z","row_count":40,"predicted_value":null,"predicted_upper_bound":null,"predicted_lower_bound":null}]},"commit_freshness":{"commit_history":[{"version":"0","timestamp":"2026-11-26T08:26:52.041Z","operation":"CREATE OR REPLACE TABLE AS SELECT","operation_metrics":{"numFiles":"8","numRemovedFiles":"0","numRemovedBytes":"0","numDeletionVectorsRemoved":"0","numOutputRows":"40","numOutputBytes":"11062"}}]},"custom_sql":[],"rca":null,"run_cost":{"pct_of_total_duration":0.013882132406240493},"scans_in_last_week_count":null,"became_healthy_time":null,"last_healthy_time":null}                 |
| 2026-11-26T13:51:28.656Z | dbxlab       | m04         | ventes                | ...        | a6c1a22c-a421-4f41-83fc-a49b8f2f0a37 | 53e58d41-0f0a-4525-b950-c27cbf79781a | Training | {"status":"Unknown","commit_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"predicted_value":null}} | {"status":"Unknown","total_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null},"daily_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null}} | null              | null                | {"event_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_event_value":null,"predicted_event_value":null,"last_event_latency_seconds":null,"predicted_event_latency_seconds":null,"event_column":null},"unhealthy_groups":[],"status_since":"2026-11-26T13:51:28.656Z","is_static":false,"completeness":{"historical_row_count":[{"timestamp":"2026-11-26T13:00:00.000Z","row_count":10000000,"predicted_value":null,"predicted_upper_bound":null,"predicted_lower_bound":null}]},"commit_freshness":{"commit_history":[{"version":"0","timestamp":"2026-11-26T08:27:03.738Z","operation":"CREATE OR REPLACE TABLE AS SELECT","operation_metrics":{"numFiles":"8","numRemovedFiles":"0","numRemovedBytes":"0","numDeletionVectorsRemoved":"0","numOutputRows":"10000000","numOutputBytes":"137006184"}}]},"custom_sql":[],"rca":null,"run_cost":{"pct_of_total_duration":0.013398476025581129},"scans_in_last_week_count":null,"became_healthy_time":null,"last_healthy_time":null} |

The tables of the schema in the Catalog Explorer interface:
[![Data Quality Monitoring, catalog dbxlab, schema m04: 100% healthy, 8 monitored tables, all with Training status](/blog/web/20270110_Blog_Databricks2026_M04_03.png "Data quality of schema m04")](/blog/web/20270110_Blog_Databricks2026_M04_03.png) 

Reading the result:
- **One row per table, without declaring anything table by table**: the monitor set on the schema covers its eight tables, including `prix_par_categorie_v2`, created in the lineage Lab.
- **No verdict yet**: all tables are in the `Training` state. The `freshness` and `completeness` indicators are `Unknown`, with the code `RECENTLY_CREATED`. The model is waiting to have enough history, and the documentation gives no delay.
- **The model's inputs are already collected**: the `_internal_debug_info` column contains the row count recorded at 13:00 (`historical_row_count`) and the Delta commits of each table (`commit_history`). The table `prix_par_categorie_v2`, created at 13:12, after that recording, does not have a count yet.

The command:
```bash
# 5. Delete the monitor on the dbxlab.m04 schema (to avoid unnecessary costs)
databricks data-quality delete-monitor schema "$SCHEMA_ID" -p dbxlab
```

Command #5 returns nothing on success.

> [!Note]
> In this Lab, the rows already written stayed in the system table `system.data_quality_monitoring.table_results` after the monitor was deleted. The documentation announces that disabling permanently deletes the job and all the tables and information of anomaly detection. It does not specify what happens to this system table.

#### The profile of a small table

**Approach**: a `snapshot` profile is created on the `magasins` table (40 rows). This type of profile recomputes the metrics over all the table's content, up to a limit of 4 TB. Its metrics tables are written to the `dbxlab.m04` schema, and its dashboard to the `/Workspace/Shared/dbxlab/m04/magasins` folder. 
No schedule is declared: the metrics refresh is started by hand.

> [!Note]
> In this Lab, the refresh took about 14 minutes. You must wait for it to finish between command #9 and command #10.

Retrieving the table ID, then creating the profile:
```bash
# 6. Retrieve the ID of the magasins table
export TABLE_ID=$(databricks tables get dbxlab.m04.magasins -p dbxlab -o json | jq -r .table_id)

# 7. Create the snapshot profile on the magasins table (output in the dbxlab.m04 schema)
databricks data-quality create-monitor -p dbxlab --json '{
  "object_type": "table",
  "object_id": "'$TABLE_ID'",
  "data_profiling_config": {
      "output_schema_id": "'$SCHEMA_ID'",
      "assets_dir" : "/Workspace/Shared/dbxlab/m04/magasins",
      "snapshot": {}
  }
}' -p dbxlab
```

Output of command #7:
```console
$ databricks data-quality create-monitor -p dbxlab --json '{
>   "object_type": "table",
>   "object_id": "'$TABLE_ID'",
>   "data_profiling_config": {
>       "output_schema_id": "'$SCHEMA_ID'",
>       "assets_dir" : "/Workspace/Shared/dbxlab/m04/magasins",
>       "snapshot": {}
>   }
> }' -p dbxlab
{
  "data_profiling_config": {
    "assets_dir": "/Workspace/Shared/dbxlab/m04/magasins",
    "drift_metrics_table_name": "dbxlab.m04.magasins_drift_metrics",
    "monitor_version": 0,
    "monitored_table_name": "dbxlab.m04.magasins",
    "output_schema_id": "a6c1a22c-a421-4f41-83fc-a49b8f2f0a37",
    "profile_metrics_table_name": "dbxlab.m04.magasins_profile_metrics",
    "snapshot": {},
    "status": "DATA_PROFILING_STATUS_PENDING"
  },
  "object_id": "18d0d6a0-c94c-4186-a964-d41a0b7def47",
  "object_type": "table"
}
```

Starting a refresh, then reading its state:
```bash
# 8. Start a metrics refresh of the magasins table
REFRESH_ID=$(databricks data-quality create-refresh table "$TABLE_ID" -o json -p dbxlab | jq -r '.refresh_id')

# 9. Read the refresh state (expected once the computation is finished: MONITOR_REFRESH_STATE_SUCCESS)
databricks data-quality get-refresh table "$TABLE_ID" "$REFRESH_ID" -o json -p dbxlab | jq '{refresh_id, trigger, state, start_time_ms, end_time_ms, message}'
```

Commands #6 and #8 return nothing on success: they store the IDs in `TABLE_ID` and `REFRESH_ID`.

Output of command #9:
```console
$ databricks data-quality get-refresh table "$TABLE_ID" "$REFRESH_ID" -o json -p dbxlab | jq '{refresh_id, trigger, state, start_time_ms, end_time_ms, message}'
{
  "refresh_id": 601925354930791,
  "trigger": "MONITOR_REFRESH_TRIGGER_MANUAL",
  "state": "MONITOR_REFRESH_STATE_SUCCESS",
  "start_time_ms": 1795705800503,
  "end_time_ms": 1795706616578,
  "message": null
}
```

The profile configuration, to be read once the refresh is finished:
```bash
# 10. Read the profile configuration, once the refresh is finished
databricks data-quality get-monitor table "$TABLE_ID" -p dbxlab -o json
```

Output of command #10:
```console
$ databricks data-quality get-monitor table "$TABLE_ID" -p dbxlab -o json
{
  "data_profiling_config": {
    "assets_dir": "/Workspace/Shared/dbxlab/m04/magasins",
    "dashboard_id": "01f1e9ab5d801f9db1041dac4850e8b1",
    "drift_metrics_table_name": "dbxlab.m04.magasins_drift_metrics",
    "monitor_version": 0,
    "monitored_table_name": "dbxlab.m04.magasins",
    "output_schema_id": "a6c1a22c-a421-4f41-83fc-a49b8f2f0a37",
    "profile_metrics_table_name": "dbxlab.m04.magasins_profile_metrics",
    "snapshot": {},
    "status": "DATA_PROFILING_STATUS_ACTIVE"
  },
  "object_id": "18d0d6a0-c94c-4186-a964-d41a0b7def47",
  "object_type": "table"
}
```

Reading the result:
- **The output tables are named as soon as they are created**: command #7 announces `magasins_profile_metrics` and `magasins_drift_metrics` in the output schema, with the `DATA_PROFILING_STATUS_PENDING` state.
- **The refresh is manual and slow**: `trigger` is `MONITOR_REFRESH_TRIGGER_MANUAL`. Between `start_time_ms` and `end_time_ms`, the computation took about 14 minutes for a 40-row table. The profile suits tracking over time.
- **The dashboard arrives with the first computation**: after the refresh, the state changes to `DATA_PROFILING_STATUS_ACTIVE`, and a `dashboard_id` appears. It was absent at creation.

The list of tables whose name starts with `magasins`:
```sql
-- 11. List the tables whose name starts with magasins
SHOW TABLES IN dbxlab.m04 LIKE 'magasins*';
```

Output of query #11:

| database | tableName                | isTemporary |
| -------- | ------------------------ | ----------- |
| m04      | magasins                 | false       |
| m04      | magasins_drift_metrics   | false       |
| m04      | magasins_profile_metrics | false       |

Reading the drift table:
```sql
-- 12. Read the magasins_drift_metrics table (fed by the profile)
SELECT * FROM dbxlab.m04.magasins_drift_metrics LIMIT 10;
```

Output of query #12:

| window                                                                | granularity | monitor_version | slice_key | slice_value | column_name | data_type | window_cmp                                                            | drift_type  | count_delta | avg_delta | percent_null_delta | percent_zeros_delta | percent_distinct_delta | non_null_columns_delta  | js_distance | ks_test                    | wasserstein_distance | population_stability_index | chi_squared_test           | tv_distance | l_infinity_distance |
| --------------------------------------------------------------------- | ----------- | --------------- | --------- | ----------- | ----------- | --------- | --------------------------------------------------------------------- | ----------- | ----------- | --------- | ------------------ | ------------------- | ---------------------- | ----------------------- | ----------- | -------------------------- | -------------------- | -------------------------- | -------------------------- | ----------- | ------------------- |
| {"start":"2026-11-26T15:23:00.864Z","end":"2026-11-26T15:23:00.864Z"} | exact       | 0               | null      | null        | :table      | null      | {"start":"2026-11-26T15:15:59.629Z","end":"2026-11-26T15:15:59.629Z"} | CONSECUTIVE | 0           | null      | null               | null                | null                   | {"added":0,"missing":0} | null        | null                       | null                 | null                       | null                       | null        | null                |
| {"start":"2026-11-26T15:23:00.864Z","end":"2026-11-26T15:23:00.864Z"} | exact       | 0               | null      | null        | magasin_id  | int       | {"start":"2026-11-26T15:15:59.629Z","end":"2026-11-26T15:15:59.629Z"} | CONSECUTIVE | 0           | 0         | 0                  | 0                   | 0                      | null                    | null        | {"statistic":0,"pvalue":1} | 0                    | 0                          | null                       | null        | null                |
| {"start":"2026-11-26T15:23:00.864Z","end":"2026-11-26T15:23:00.864Z"} | exact       | 0               | null      | null        | ville       | string    | {"start":"2026-11-26T15:15:59.629Z","end":"2026-11-26T15:15:59.629Z"} | CONSECUTIVE | 0           | null      | 0                  | null                | 0                      | null                    | 0           | null                       | null                 | null                       | {"statistic":0,"pvalue":1} | 0           | 0                   |
| {"start":"2026-11-26T15:23:00.864Z","end":"2026-11-26T15:23:00.864Z"} | exact       | 0               | null      | null        | region      | string    | {"start":"2026-11-26T15:15:59.629Z","end":"2026-11-26T15:15:59.629Z"} | CONSECUTIVE | 0           | null      | 0                  | null                | 0                      | null                    | 0           | null                       | null                 | null                       | {"statistic":0,"pvalue":1} | 0           | 0                   |

Reading the profile table:
```sql
-- 13. Read the magasins_profile_metrics table (fed by the profile)
SELECT * FROM dbxlab.m04.magasins_profile_metrics LIMIT 10;
```

Output of query #13:

| window                                                                | log_type | logging_table_commit_version | monitor_version | granularity | slice_key | slice_value | column_name | count | data_type | num_nulls | avg  | quantiles           | min  | max  | stddev            | num_zeros | num_nan | min_length | max_length | avg_length | non_null_columns                | frequent_items                                                    | median | distinct_count | percent_nan | percent_null | percent_zeros | percent_distinct |
| --------------------------------------------------------------------- | -------- | ---------------------------- | --------------- | ----------- | --------- | ----------- | ----------- | ----- | --------- | --------- | ---- | ------------------- | ---- | ---- | ----------------- | --------- | ------- | ---------- | ---------- | ---------- | ------------------------------- | ----------------------------------------------------------------- | ------ | -------------- | ----------- | ------------ | ------------- | ---------------- |
| {"start":"2026-11-26T15:23:00.864Z","end":"2026-11-26T15:23:00.864Z"} | INPUT    | 0                            | 0               | exact       | null      | null        | :table      | 40    | null      | null      | null | null                | null | null | null              | null      | null    | null       | null       | null       | ["magasin_id","ville","region"] | null                                                              | null   | null           | null        | null         | null          | null             |
| {"start":"2026-11-26T15:23:00.864Z","end":"2026-11-26T15:23:00.864Z"} | INPUT    | 0                            | 0               | exact       | null      | null        | magasin_id  | 40    | int       | 0         | 20.5 | [1,1,...,...,40,40] | 1    | 40   | 11.69045194450012 | 0         | 0       | null       | null       | null       | null                            | null                                                              | 20     | 40             | 0           | 0            | 0             | 100              |
| {"start":"2026-11-26T15:23:00.864Z","end":"2026-11-26T15:23:00.864Z"} | INPUT    | 0                            | 0               | exact       | null      | null        | ville       | 40    | string    | 0         | null | null                | null | null | null              | null      | null    | 8          | 8          | 8          | null                            | [{"item":"Ville-23","count":1},...,{"item":"Ville-25","count":1}] | null   | 39             | null        | 0            | null          | 97.5             |
| {"start":"2026-11-26T15:23:00.864Z","end":"2026-11-26T15:23:00.864Z"} | INPUT    | 0                            | 0               | exact       | null      | null        | region      | 40    | string    | 0         | null | null                | null | null | null              | null      | null    | 3          | 5          | 3.75       | null                            | [{"item":"Ouest","count":12},...,{"item":"Est","count":5}]        | null   | 5              | null        | 0            | null          | 12.5             |
| {"start":"2026-11-26T15:15:59.629Z","end":"2026-11-26T15:15:59.629Z"} | INPUT    | 0                            | 0               | exact       | null      | null        | :table      | 40    | null      | null      | null | null                | null | null | null              | null      | null    | null       | null       | null       | ["magasin_id","ville","region"] | null                                                              | null   | null           | null        | null         | null          | null             |
| {"start":"2026-11-26T15:15:59.629Z","end":"2026-11-26T15:15:59.629Z"} | INPUT    | 0                            | 0               | exact       | null      | null        | magasin_id  | 40    | int       | 0         | 20.5 | [1,1,...,...,40,40] | 1    | 40   | 11.69045194450012 | 0         | 0       | null       | null       | null       | null                            | null                                                              | 20     | 40             | 0           | 0            | 0             | 100              |
| {"start":"2026-11-26T15:15:59.629Z","end":"2026-11-26T15:15:59.629Z"} | INPUT    | 0                            | 0               | exact       | null      | null        | ville       | 40    | string    | 0         | null | null                | null | null | null              | null      | null    | 8          | 8          | 8          | null                            | [{"item":"Ville-23","count":1},...,{"item":"Ville-25","count":1}] | null   | 39             | null        | 0            | null          | 97.5             |
| {"start":"2026-11-26T15:15:59.629Z","end":"2026-11-26T15:15:59.629Z"} | INPUT    | 0                            | 0               | exact       | null      | null        | region      | 40    | string    | 0         | null | null                | null | null | null              | null      | null    | 3          | 5          | 3.75       | null                            | [{"item":"Ouest","count":12},...,{"item":"Est","count":5}]        | null   | 5              | null        | 0            | null          | 12.5             |

The dashboard generated by the profile:
[![magasins Monitoring dashboard: data volume (40 rows), row count over time, percentage of NULLs and zeros](/blog/web/20270110_Blog_Databricks2026_M04_04.png "Profile dashboard of the magasins table")](/blog/web/20270110_Blog_Databricks2026_M04_04.png) 

Reading the result:
- **Ordinary tables of the schema**: `magasins_profile_metrics` and `magasins_drift_metrics` are read in SQL like any other tables, and can be joined with them.
- **One row per column and per computation**: for each window, the profile table gives one row for the whole table (`:table`, 40 rows), then one per column: null values, distinct values, quantiles, frequent values. For example, `region` has 5 distinct values, including `Ouest` 12 times.
- **Two computations, no drift**: the profile table contains two windows, at 15:15:59 and at 15:23:00. The drift table compares these two consecutive computations (`drift_type` is `CONSECUTIVE`). All the differences are 0, since the table did not change between the two.

The command:
```bash
# 14. Delete the profile of the magasins table (to avoid unnecessary costs)
databricks data-quality delete-monitor table "$TABLE_ID" -p dbxlab
```

Command #14 returns nothing on success.

> [!Note]
> Deleting the profile removes neither the metrics tables nor the dashboard. They disappear at module cleanup, with the `/Workspace/Shared/dbxlab/m04` folder and the `dbxlab.m04` schema.

### OpenSharing

**Approach**: to share with a recipient outside Databricks, the metastore must allow external sharing (`delta_sharing_scope` set to `INTERNAL_AND_EXTERNAL`). It also sets the lifetime of recipients' tokens, here 432,000 seconds. 
The current values are kept in variables, to be restored at module cleanup. Changing the metastore is reserved for its administrator. 
The following Labs require the `CREATE SHARE` and `CREATE RECIPIENT` privileges.

The commands:
```bash
# 1. Get the ID of the workspace's metastore
export METASTORE_ID=$(databricks metastores summary -o json -p dbxlab | jq -r '.metastore_id')

# 2. Keep the current sharing scope and token lifetime, to restore them at cleanup
export METASTORE_OLD_DS_SCOPE=$(databricks metastores get "$METASTORE_ID" -o json -p dbxlab | jq -r '.delta_sharing_scope')
export METASTORE_OLD_DS_TOKEN=$(databricks metastores get "$METASTORE_ID" -o json -p dbxlab | jq -r '.delta_sharing_recipient_token_lifetime_in_seconds')

# 3. Allow external sharing and set the token lifetime to 5 days
databricks metastores update "$METASTORE_ID" \
  --delta-sharing-scope INTERNAL_AND_EXTERNAL \
  --delta-sharing-recipient-token-lifetime-in-seconds 432000 \
  -p dbxlab
```

Commands #1 and #2 return nothing on success.

Output of command #3:
```console
$ databricks metastores update "$METASTORE_ID" \
>   --delta-sharing-scope INTERNAL_AND_EXTERNAL \
>   --delta-sharing-recipient-token-lifetime-in-seconds 432000 \
>   -p dbxlab
{
  "cloud": "aws",
  "created_at": 1768903288418,
  "created_by": "12222222-xxxx-xxxx-xxxx-222222222222",
  "delta_sharing_recipient_token_lifetime_in_seconds": 432000,
  "delta_sharing_scope": "INTERNAL_AND_EXTERNAL",
  "external_access_enabled": false,
  "global_metastore_id": "aws:eu-west-1:f1111111-xxxx-xxxx-xxxx-111111111111",
  "metastore_id": "f1111111-xxxx-xxxx-xxxx-111111111111",
  "name": "metastore_aws_eu_west_1",
  "owner": "admins",
  "privilege_model_version": "1.0",
  "region": "eu-west-1",
  "storage_root": "s3://iac-999999999999-global-db-metastore/unity-catalog/f1111111-xxxx-xxxx-xxxx-111111111111",
  "updated_at": 1795708654914,
  "updated_by": "lab.admin@dbxlab.fr"
}
```

Reading the result:
- **External sharing is open**: `delta_sharing_scope` is `INTERNAL_AND_EXTERNAL`, and recipients' tokens last 432,000 seconds, that is 5 days.
- **The API keeps the old name**: the options and fields are still called `delta_sharing_*`. The rename to OpenSharing does not touch the API.

#### An open recipient, read by the open-source client

**Approach**: the `magasins` table is added to the `dbxlab_m04_share` share. An open recipient, which authenticates with a token, receives read permission on the share. The table is then read from the workstation with the open-source Python client `delta-sharing`, using only the credentials file.

The SQL queries:
```sql
-- 4. Add the magasins table to the dbxlab_m04_share share
ALTER SHARE dbxlab_m04_share ADD TABLE dbxlab.m04.magasins;

-- 5. Create the open recipient dbxlab_m04_open
CREATE RECIPIENT dbxlab_m04_open COMMENT 'dbxlab - module m04';

-- 6. Grant the recipient read permission on the share
GRANT SELECT ON SHARE dbxlab_m04_share TO RECIPIENT dbxlab_m04_open;

-- 7. Read the recipient's description, with its activation link
DESCRIBE RECIPIENT dbxlab_m04_open;
```

Queries #4 to #6 return nothing on success.

Output of query #7:

| info_name               | info_value                                                                                                                                                                                                                                                                                            |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| recipient_name          | dbxlab_m04_open                                                                                                                                                                                                                                                                                       |
| recipient_id            | 498a5f1a-f4f6-48ec-bbfa-3228bbdcf66a                                                                                                                                                                                                                                                                  |
| authentication_type     | TOKEN                                                                                                                                                                                                                                                                                                 |
| owner                   | lab.admin@dbxlab.fr                                                                                                                                                                                                                                                                     |
| created_by              | lab.admin@dbxlab.fr                                                                                                                                                                                                                                                                     |
| created_at              | 2026-11-26 16:00:38.178                                                                                                                                                                                                                                                                               |
| updated_by              | lab.admin@dbxlab.fr                                                                                                                                                                                                                                                                     |
| updated_at              | 2026-11-26 16:00:38.178                                                                                                                                                                                                                                                                               |
| properties              | {"databricks.name":"dbxlab_m04_open"}                                                                                                                                                                                                                                                                 |
| comment                 | dbxlab - module m04                                                                                                                                                                                                                                                                                   |
| active_token_id         | 9a7bbf90-ac8e-49e1-8475-072e7eaad302                                                                                                                                                                                                                                                                  |
| active_token_expiration | 2026-12-01 16:00:38.191                                                                                                                                                                                                                                                                               |
| activation_link         | https://... |

The `activation_link` opens in a browser. It lets you download the credentials file, stored here in `~/dbxlab/m04/config.share`. This file can only be downloaded once, and it grants access to the share to anyone who holds it. The following command is run from the `~/dbxlab/m04` folder.

The command:
```bash
# 8. Read the magasins table shared with the delta-sharing client (run by uv), using only the config.share file
uv run --with delta-sharing python -c "
import importlib.metadata, delta_sharing as ds
p = 'config.share'                                       # credentials file, outside the vault
print(importlib.metadata.version('delta-sharing'))       # client version, for the findings
print(ds.SharingClient(p).list_all_tables())
print(ds.load_as_pandas(p + '#dbxlab_m04_share.m04.magasins').head())"
```

Output of command #8:
```console
$ uv run --with delta-sharing python -c "
> import importlib.metadata, delta_sharing as ds
> p = 'config.share'                                       # credentials file, outside the vault
> print(importlib.metadata.version('delta-sharing'))       # client version, for the findings
> print(ds.SharingClient(p).list_all_tables())
> print(ds.load_as_pandas(p + '#dbxlab_m04_share.m04.magasins').head())"
Installed 26 packages in 80ms
1.5.0
[Table(name='magasins', share='dbxlab_m04_share', schema='m04')]
   magasin_id     ville region
0           1  Ville-01  Ouest
1           2  Ville-02    Sud
2           3  Ville-03    Sud
3           4  Ville-04    Sud
4           5  Ville-05  Ouest
```

Reading the result:
- **No Databricks account on the recipient's side**: the open-source client (version 1.5.0) lists the share and reads the table with only the `config.share` file.
- **The table's address follows the share**: it is written `<file>#<share>.<schema>.<table>`. The schema (`m04`) is the one declared in the share, and `list_all_tables()` gives its exact form.

#### Sharing a view means paying for its compute

**Approach**: a view filtered on the `Sud` region is added to the share, then read by the open recipient. This recipient has no direct access to the files: the view is computed and temporarily materialized at the provider, and the provider pays for this computation. 
The system table `system.sharing.materialization_history` keeps a trace of each materialization.

The SQL queries:
```sql
-- 9. Create the magasins_sud_v view, limited to the Sud region
CREATE VIEW dbxlab.m04.magasins_sud_v AS
SELECT * FROM dbxlab.m04.magasins WHERE region = 'Sud';

-- 10. Add the view to the dbxlab_m04_share share
ALTER SHARE dbxlab_m04_share ADD VIEW dbxlab.m04.magasins_sud_v;
```

Query #9 returns nothing on success.

Output of query #10:
```text
Warning: Shared views for Databricks-to-Databricks Delta Sharing only supports<br> a subset of built-in functions. See: https://docs.databricks.com/en/delta-sharing/<br>shared-view-functions-data-databricks.html
```

The command:
```bash
# 11. Read the shared magasins_sud_v view, using only the config.share file
uv run --with delta-sharing python -c "
import delta_sharing as ds
print(ds.load_as_pandas('config.share#dbxlab_m04_share.m04.magasins_sud_v'))"
```

Output of command #11:
```console
$ uv run --with delta-sharing python -c "
> import delta_sharing as ds
> print(ds.load_as_pandas('config.share#dbxlab_m04_share.m04.magasins_sud_v'))"
   magasin_id     ville region
0           2  Ville-02    Sud
1           3  Ville-03    Sud
2           4  Ville-04    Sud
3          13  Ville-13    Sud
4          18  Ville-18    Sud
5          21  Ville-21    Sud
6          23  Ville-23    Sud
7          25  Ville-25    Sud
8          34  Ville-34    Sud
9          38  Ville-38    Sud
```

> [!Note]
> In this Lab, it took at least an hour before the following queries returned rows. The documentation announces that rows in `system.sharing.materialization_history` generally arrive within the hour.

The materializations created for the share:
```sql
-- 12. Read the materializations created for the dbxlab_m04_share share
SELECT recipient_name, share_name, table_name, created_at
FROM system.sharing.materialization_history
WHERE share_name = 'dbxlab_m04_share';
```

Output of query #12:

| recipient_name  | share_name       | table_name     | created_at               |
| --------------- | ---------------- | -------------- | ------------------------ |
| dbxlab_m04_open | dbxlab_m04_share | magasins_sud_v | 2026-11-26T16:08:38.042Z |

Consumption billed to the `DATA_SHARING` product over the last 5 days:
```sql
-- 13. Read the consumption billed to the DATA_SHARING product over the last 5 days
SELECT usage_date, sku_name, SUM(usage_quantity) AS qty , min(usage_start_time) as min_usage_st, max(usage_end_time) as max_usage_st
FROM system.billing.usage
WHERE billing_origin_product = 'DATA_SHARING' AND usage_date >= current_date() - 5
GROUP BY ALL;
```

Output of query #13:

| usage_date | sku_name                                       | qty                  | min_usage_st             | max_usage_st             |
| ---------- | ---------------------------------------------- | -------------------- | ------------------------ | ------------------------ |
| 2026-11-26 | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND | 0.032662788888888900 | 2026-11-26T16:00:00.000Z | 2026-11-26T16:10:00.000Z |

Reading the result:
- **The warning does not target this recipient**: it concerns Databricks-to-Databricks sharing, and it appears when the view is added, whatever the recipient.
- **A materialization tied to the recipient**: query #12 returns one row for the `magasins_sud_v` view and the `dbxlab_m04_open` recipient, the one that read the view.
- **The provider pays**: consumption of the `DATA_SHARING` product is billed on a serverless compute SKU (`PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND`), in the provider's account. The amount is small here (0.033 DBU for 10 rows), but it grows with the view: without direct access, the view is materialized in full before being returned, whatever the query's filters. Neither `LIMIT` nor predicates are pushed down to the source.
- **Query #13 does not link the cost to the share**: it adds up all the account's `DATA_SHARING` consumption. The documentation links the two tables through `usage_metadata.sharing_materialization_id`, in order to attribute the cost to a share or to a recipient.

### Marketplace

#### What the marketplace offers, from the command line

**Approach**: the free Marketplace listings are listed from the CLI, then a keyword search targets MCP servers. For each response, only the first five listings are kept, with their ID, name and asset types. No listing is installed.

The list of free listings:
```bash
# 1. List the free Marketplace listings (first 5: ID, name, asset types)
databricks consumer-listings list --is-free --page-size 20 -p dbxlab -o json \
  | jq -r '.[0:5][] | {
      id: .id,
      name: .summary.name,
      assets: [.detail.assets[]? // empty]
    }'
```

Output of command #1:
```console
$ databricks consumer-listings list --is-free --page-size 20 -p dbxlab -o json \
>   | jq -r '.[0:5][] | {
>       id: .id,
>       name: .summary.name,
>       assets: [.detail.assets[]? // empty]
>     }'
{
  "id": "845e6990-5ddf-4862-9fa4-aaddb30e6239",
  "name": "StreamNative MCP Server",
  "assets": [
    "ASSET_TYPE_MCP"
  ]
}
{
  "id": "d5c4e7d2-59e5-4b05-87bc-fee2038a0f66",
  "name": "Adverse Drug And Product Reaction",
  "assets": [
    "ASSET_TYPE_DATA_TABLE"
  ]
}
…
```

The search for free listings on the keyword "MCP":
```bash
# 2. Search free listings matching the keyword MCP (first 5)
databricks consumer-listings search "MCP" --is-free -p dbxlab -o json | jq '.[0:5][] | {
      id: .id,
      name: .summary.name,
      assets: [.detail.assets[]? // empty]
    }'
```

Output of command #2:
```console
$ databricks consumer-listings search "MCP" --is-free -p dbxlab -o json | jq '.[0:5][] | {
>       id: .id,
>       name: .summary.name,
>       assets: [.detail.assets[]? // empty]
>     }'
{
  "id": "34618d53-a32c-44d0-8839-eadf3212d0e7",
  "name": "Atlassian MCP Server",
  "assets": [
    "ASSET_TYPE_MCP"
  ]
}
{
  "id": "6d83d4e0-5279-47b7-831c-3cb90a82ecb3",
  "name": "dbt MCP",
  "assets": [
    "ASSET_TYPE_MCP"
  ]
}
{
  "id": "b8b9e87e-de27-4b7c-a151-21e249cde987",
  "name": "Gitlab MCP Server",
  "assets": [
    "ASSET_TYPE_MCP"
  ]
}
{
  "id": "3709f418-1ed3-42a8-a753-38d06ce281c7",
  "name": "Tavily MCP Server",
  "assets": [
    "ASSET_TYPE_MCP"
  ]
}
{
  "id": "0a21e26d-b325-4bf5-abc0-8fdfc08f3dc1",
  "name": "Box MCP Server",
  "assets": [
    "ASSET_TYPE_MCP"
  ]
}
```

Reading the result:
- **A listing is no longer just a table**: the list mixes datasets (`ASSET_TYPE_DATA_TABLE`) and an MCP server (`ASSET_TYPE_MCP`). The asset type is read in the listing's details, before any installation.
- **Publishers' MCP servers are already there**: the "MCP" search returns five free MCP servers from known publishers. These assets are reserved for Databricks consumers: only tables open to other platforms.
- **The CLI is enough to explore**: `consumer-listings list` and `consumer-listings search` cover the search, with the `--is-free` filter. Their JSON output is then filtered with `jq`.

# Module cleanup

The cleanup deletes what the module created:
- the domain associated with the `dbxlab_m04_marketing` tag, then the governed tags `dbxlab_m04_geo`, `dbxlab_m04_owner` and `dbxlab_m04_marketing`. The `dbxlab_m04_pii` tag was already deleted in the Lab "Deleting a tag cited by a policy breaks queries"
- the `idf_only` policy. The `nord_only` and `mask_email` policies were already deleted during the Labs
- the `dbxlab-m04-whoami` job and the `/Workspace/Shared/dbxlab/m04` shared folder, with the job's notebook and the quality profile's dashboard
- the account group `dbxlab-m04-analystes` and the service principal `dbxlab-m04-reader`
- the recipient `dbxlab_m04_open` and the share `dbxlab_m04_share`
- the foreign catalog and the connection `dbxlab_m04_rnacentral`
- the schema `dbxlab.m04`, with its tables, views, functions, volume and the profile's metrics tables
- the folder on the workstation, including the `config.share` credentials file, and the environment variables

The metastore's sharing configuration goes back to its original values, once the open recipient is deleted. The `dbxlab-wh` warehouse is only stopped, since it is used throughout the series.


The commands:
```bash
# 1. Get the ID of the domain associated with the dbxlab_m04_marketing tag
DOMAIN_ID=$(databricks api get /api/2.0/domains -p dbxlab | jq -r '.. | objects | select(.tag_key? == "dbxlab_m04_marketing") | .domain_id')

# 2. Delete the domain (before deleting the dbxlab_m04_marketing tag, query #12)
databricks api delete /api/2.0/domains/$DOMAIN_ID -p dbxlab

# 3. Delete the module's jobs (including dbxlab-m04-whoami)
databricks jobs list -o json -p dbxlab \
  | jq -r '.[] | select((.settings.name // "") | startswith("dbxlab-m04")) | [.job_id, .settings.name] | @tsv' \
  | while IFS=$'\t' read -r id name; do
      if out=$(databricks jobs delete "$id" -p dbxlab 2>&1); then
        echo "Suppression du job $name ($id)... SUCCÈS"
      else
        echo "Suppression du job $name ($id)... ÉCHEC : $out"
        break
      fi
    done

# 4. Delete the module's shared folder (the job's notebook, the profile dashboard)
databricks workspace delete /Workspace/Shared/dbxlab/m04 --recursive -p dbxlab

# 5. Get the ID of the account group dbxlab-m04-analystes
GROUP_ID=$(databricks account groups list --filter 'displayName eq "dbxlab-m04-analystes"' -p dbxlab-account -o json | jq -r '.[0].id')

# 6. Remove the group from the workspace
databricks account workspace-assignment delete "$DBXLAB_WORKSPACE_ID" "$GROUP_ID" -p dbxlab-account

# 7. Delete the account group
databricks account groups delete "$GROUP_ID" -p dbxlab-account

# 8. Delete the module's service principal, at the account level
databricks account service-principals list -o json --profile dbxlab-account \
  | jq -r '.[] | select(.displayName == "dbxlab-m04-reader") | [.id, .displayName] | @tsv' \
  | while IFS=$'\t' read -r sp_id sp_name; do
      if out=$(databricks account service-principals delete "$sp_id" --profile dbxlab-account 2>&1); then
        echo "Suppression du service principal $sp_name ($sp_id)... SUCCÈS"
      else
        echo "Suppression du service principal $sp_name ($sp_id)... ÉCHEC : $out"
        break
      fi
    done
```

The SQL queries, to run on the `dbxlab-wh` warehouse before stopping it:
```sql
-- 9. Delete the idf_only policy (nord_only and mask_email were already deleted)
DROP POLICY IF EXISTS idf_only ON SCHEMA dbxlab.m04;

-- 10. Delete the governed tag dbxlab_m04_geo
DROP GOVERNED TAG dbxlab_m04_geo;

-- 11. Delete the governed tag dbxlab_m04_owner
DROP GOVERNED TAG dbxlab_m04_owner;

-- 12. Delete the governed tag dbxlab_m04_marketing (after deleting the domain, command #2)
DROP GOVERNED TAG dbxlab_m04_marketing;

-- 13. Delete the open recipient (the config.share file no longer gives access to anything)
DROP RECIPIENT IF EXISTS dbxlab_m04_open;

-- 14. Delete the share
DROP SHARE IF EXISTS dbxlab_m04_share;

-- 15. Delete the foreign catalog (no data was copied into it)
DROP CATALOG IF EXISTS dbxlab_m04_rnacentral CASCADE;

-- 16. Delete the connection to the external database
DROP CONNECTION IF EXISTS dbxlab_m04_rnacentral;

-- 17. Delete the m04 schema with its tables, views, functions, volume and metrics tables
DROP SCHEMA IF EXISTS dbxlab.m04 CASCADE;
```

The commands:
```bash
# 18. Restore the metastore's sharing configuration (values kept in the OpenSharing Lab, command #2)
databricks metastores update "$METASTORE_ID" \
  --delta-sharing-scope $METASTORE_OLD_DS_SCOPE \
  --delta-sharing-recipient-token-lifetime-in-seconds $METASTORE_OLD_DS_TOKEN \
  -p dbxlab

# 19. Get the SQL warehouse ID
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 20. Stop the SQL warehouse (it is kept for the following modules)
databricks warehouses stop "$WH_ID" -p dbxlab

# 21. Delete the module's local folder, including the config.share file
cd ..
rm -rf m04

# 22. Delete the module's environment variables
unset DBXLAB_WORKSPACE_URL DBXLAB_WORKSPACE_ID DBXLAB_ACCOUNT_ID DBXLAB_WAREHOUSE_ID
unset METASTORE_ID METASTORE_OLD_DS_SCOPE METASTORE_OLD_DS_TOKEN
unset SP_CLIENT_APP_ID SP_CLIENT_ID SP_CLIENT_SECRET SP_TOKEN
unset TAG_KEY TAG_VALUE WH_ID PAYLOAD RS ETAG ME GROUP_ID JOB_ID TASK_RUN_ID
unset SCHEMA_ID TABLE_ID REFRESH_ID DOMAIN_ID
```

# Summary

## What we did

In this module, we:
- created a service principal, obtained its one-hour OAuth token and checked that `current_user()` returns its `applicationId`
- created an account group through the SCIM APIs alone, without an identity provider, then assigned this group to the workspace
- saw a read refused despite the `SELECT` on the table, for lack of `USE CATALOG` and `USE SCHEMA`, then saw a `SELECT` granted on the schema cover a table created after it
- dropped a file into a volume and read its content with `read_files`, then saw a Unity Catalog UDF fail on the same path, with a `FileNotFoundError`
- ran a job as the service principal, which read with the group's privileges and not with those of its creator
- masked addresses with an ABAC policy triggered by a governed tag, including on a table created after the policy
- filtered sales to IDF through a policy (1,749,763 rows for the reader), then saw two row filter policies on the same table make the query fail instead of combining
- saw the value list of a governed tag refuse a new value, while leaving in place a value set before the tag was created
- saw a CTAS not copy the tags, then a manual filter coexist with the policy when it uses the same function, and make the query fail otherwise
- saw the manual filter forbid time travel, cloning and sharing, administrator included, whereas the ABAC policy lets through the principals it does not target
- deleted, without warning, a tag cited by a policy, and saw the reader's queries fail until the policy was deleted
- read the same metric view measure by month then by status, and obtained an average basket identical to the direct computation over seven years
- read a public PostgreSQL database without copying it, saw the write refused, and read in the plan the filter and the limit pushed down to the source
- saw lineage captured without declaring anything, down to the column, then lost when the table was renamed
- created a domain from a governed tag, and saw a table enter it through that tag alone
- enabled anomaly detection on a schema, whose eight tables stayed in the `Training` state, then profiled a 40-row table in about 14 minutes
- opened external sharing on the metastore, read a shared table with the open-source client and a single credentials file, then saw the reading of a shared view billed to the provider
- listed the free Marketplace listings from the CLI, among them MCP servers from publishers.

## My point of view

This module shows that Unity Catalog governance is increasingly declared through tags and attributes, but that many configuration errors only surface at read time.

Here is what I take away:
- **Access is granted level by level, preferably on the schema**:
    - A `SELECT` on a table is useless without `USE CATALOG` and `USE SCHEMA`, and the error message only names `USE CATALOG`. 
    - Grant privileges to account groups, on the schema, so that future tables are covered without a new `GRANT`.
- **One machine identity per automated use**: 
    - A job runs with the privileges of its "Run as" identity, not with those of its creator. 
    - One service principal per application or processing chain keeps these privileges readable and revocable.
- **With ABAC, the tag is what must be governed**:
    - The policy follows the tag: setting it is enough to protect a column, forgetting it leaves the column open, as on the table created by CTAS. 
    - Deleting a tag cited by a policy breaks queries without warning. 
    - Treat governed tags like code: review the value list, inventory the existing values before governing a key, and delete the policy before the tag.
- **One row filter per table, and an error that only occurs at read time**:
    - Two filter policies, or a policy and a different manual filter, make the reader's query fail, even though their creation succeeded. 
    - Keep a single filter policy per scope, whose function carries all the rules, and test each new policy under the identity of a targeted reader.
- **The manual filter has no advantage on a new table**:
    - It applies to everyone, administrator included, and forbids time travel, cloning and sharing. 
    - ABAC lets through the principals it does not target. For a new table, choose ABAC.
- **A measure is defined once**:
    - The metric view recomputes a ratio at the requested grain, which avoids the average of averages. 
    - It still has to be tested with each BI tool: the compatibility mode is not available in the Power BI connector, and client-side totals can be wrong for a non-additive measure.
- **Federation is for reading and exploring**:
    - It is read-only, and only the operators pushed down to the source limit the volume brought back. 
    - Read the plan of a federated query before putting it into production.
- **Check the lineage before a rename**:
    - A rename cuts it, with no way back. 
    - Run the impact analysis on the old name, and note the link between the two names in the change description.
- **Data quality is tracked over time**:
    - Anomaly detection gives no immediate verdict, and the profile of a 40-row table took about 14 minutes. 
    - These tools serve monitoring. The blocking control of a pipeline remains the role of expectations.
- **Sharing a view means paying for its compute**:
    - Without direct access, the view is materialized in full at the provider, whatever the recipient's filters. 
    - Share tables when possible, and track the cost through `system.sharing.materialization_history`, joined with `system.billing.usage`.

# Glossary

- **ABAC (attribute-based access control)**: Access control where a policy, set on a catalog, a schema or a table, applies to the data according to its governed tags.
- **Clean Rooms**: An environment where several parties work on their data without directly accessing each other's.
- **Column mask**: A function that replaces the value of a column, according to the governance rule applied.
- **Data profiling**: A Data Quality Monitoring feature that writes, for a monitored table, descriptive statistics and data drift measures.
- **Data Quality Monitoring**: A feature that monitors table quality, combining anomaly detection and profiling.
- **DBU (Databricks Unit)**: A normalized unit of compute power, used as the basis for Databricks billing.
- **Expectation**: A data quality rule declared in a pipeline and enforced by the engine.
- **Lineage**: A graph that links data to its sources and its uses. Unity Catalog captures it down to the column level.
- **Marketplace**: A Databricks service that distributes data and other assets through OpenSharing.
- **MCP (Model Context Protocol)**: A protocol that lets an agent query data, search documents and call external services.
- **Metric view**: A Unity Catalog object that defines fields and measures once. The aggregation is computed at query time, at the requested level of detail.
- **Pushdown**: Delegation to the source of part of the query (filters, aggregates...), so that only the useful data is brought back.
- **Row filter**: A function that returns true or false for each row, deciding whether it is visible.
- **SecureConnect**: An OpenSharing feature for sharing data from protected storage (firewall or private endpoint) without opening the network to each recipient.
- **SKU**: A billing reference for a product, to which a price corresponds.
- **Governed tag**: A tag defined at the account level with a list of allowed values. ABAC policies rely on these tags.

# Appendix: commands by section

Each block repeats the commands, queries or code of a Lab, without their results, in the order they appear in the article. Read the section before running it, and go step by step to compare your results with those of the article. If a command waits for input, the lines that follow it may not run as expected.

> [!Note]
> The commands of the section [Module cleanup](#module-cleanup) are deliberately left out of this appendix, because they delete objects. On the other hand, the deletions that are part of a Lab are included, with a warning.

## Module initialization

Back to the section: [Lab: module initialization](#lab-module-initialization).

- Privileges required to change the warehouse's tags: a user authorized to modify it.
- Creating the dataset covers four tables, one of which has 10 million rows: wait for it to finish before running the checks.

The commands:
```bash
# 1. Define the tag to set
TAG_KEY="module"
TAG_VALUE="m04"

# 2. Get the warehouse ID
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 3. Build the list of tags: the existing tags, without the old value of the key, then the new value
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

# 5. Update the warehouse's tags
databricks warehouses edit "$WH_ID" -p dbxlab --json "$PAYLOAD"

# 6. Stop the warehouse
databricks warehouses stop "$WH_ID" -p dbxlab
```

The SQL query:
```sql
-- 7. Create the module schema
CREATE SCHEMA IF NOT EXISTS dbxlab.m04 COMMENT 'dbxlab - module m04';
```

The SQL queries:
```sql
-- 8. Create the dataset
-- magasins table
CREATE OR REPLACE TABLE dbxlab.m04.magasins AS
SELECT CAST(id AS INT) AS magasin_id,
       concat('Ville-', lpad(CAST(id AS STRING), 2, '0')) AS ville,
       element_at(array('IDF', 'Nord', 'Est', 'Ouest', 'Sud'),
                  -- deterministic draw of the region
                  CAST(pmod(xxhash64(id, 'region'), 5) AS INT) + 1) AS region
FROM range(1, 41);

-- produits table
CREATE OR REPLACE TABLE dbxlab.m04.produits AS
SELECT CAST(id AS INT) AS produit_id,
       concat('Produit-', lpad(CAST(id AS STRING), 3, '0')) AS libelle,
       element_at(array('Alimentaire', 'Boissons', 'Hygiène', 'Maison',
                        'Jardin', 'Textile', 'Jouets', 'High-tech'),
                  CAST(pmod(xxhash64(id, 'categorie'), 8) AS INT) + 1) AS categorie,
       -- price from 5.00 to 199.99
       CAST(5 + pmod(xxhash64(id, 'prix'), 19500) / 100 AS DECIMAL(7,2)) AS prix_catalogue
FROM range(1, 501);

-- clients table
CREATE OR REPLACE TABLE dbxlab.m04.clients AS
SELECT id AS client_id,
       -- 20% of PRO customers
       IF(pmod(xxhash64(id, 'segment'), 10) < 2, 'PRO', 'PART') AS segment,
       date_add(DATE'2023-01-01', CAST(pmod(xxhash64(id, 'inscription'), 1400) AS INT)) AS date_inscription
FROM range(1, 200001);

-- ventes table (with the store's region and a fictitious customer address)
CREATE OR REPLACE TABLE dbxlab.m04.ventes AS
SELECT v.id, v.date_vente, v.client_id, v.produit_id, v.magasin_id, v.qte,
       p.prix_catalogue AS prix_unit, v.taux_remise, v.statut,
       -- store region
       m.region,
       -- fictitious address
       concat('client', CAST(v.client_id AS STRING), '@example.com') AS email_client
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
JOIN dbxlab.m04.produits p ON v.produit_id = p.produit_id
JOIN dbxlab.m04.magasins m ON v.magasin_id = m.magasin_id;

-- 9. Check the contents of the ventes table
SELECT COUNT(*) AS n, SUM(qte) AS qte, SUM(qte * prix_unit) AS brut,
       COUNT_IF(statut = 'VALIDEE') AS validees
FROM dbxlab.m04.ventes;

-- 10. Count the sales by region
SELECT region, COUNT(*) AS n
FROM dbxlab.m04.ventes
GROUP BY region
ORDER BY region;
```

The commands:
```bash
# 11. Create the module's local folder and move into it
mkdir -p m04 && cd m04

# 12. Create the module folder in the shared workspace
databricks workspace mkdirs /Workspace/Shared/dbxlab/m04 -p dbxlab

# 13. Get the workspace URL and ID, then the account ID
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
export DBXLAB_WORKSPACE_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.workspace_id.value')
export DBXLAB_ACCOUNT_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.account_id.value')

# 14. Get the ID of the dbxlab-wh warehouse
export DBXLAB_WAREHOUSE_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')
```

## Identities: service principal

Back to the section: [A machine identity and its one-hour token](#a-machine-identity-and-its-one-hour-token).

- The commands use the `DBXLAB_*` variables from the initialization.
- The secret is valid for 5 days and the token for one hour: rerun `reader_token` when the token has expired.

The commands:
```bash
# 1. Create the service principal dbxlab-m04-reader
# (id: internal ID of the service principal, applicationId: OAuth client ID)
databricks service-principals create --display-name dbxlab-m04-reader -p dbxlab -o json \
  | jq '{id, applicationId, displayName}'

# 2. Get the OAuth client ID (applicationId)
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m04-reader'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 3. Check the variable (a length of 4 means the value is null)
echo "length: ${#SP_CLIENT_APP_ID}"

# 4. Get the service principal's internal ID (id)
export SP_CLIENT_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m04-reader'" \
  -o json -p dbxlab | jq -r '.[0] | .id')

# 5. Check the variable (a length of 4 means the value is null)
echo "length: ${#SP_CLIENT_ID}"

# 6. Create an OAuth secret valid for 5 days and retrieve it
export SP_CLIENT_SECRET=$(databricks service-principal-secrets-proxy create "$SP_CLIENT_ID" \
  --lifetime "432000s" -o json --profile dbxlab | jq -r '.secret')

# 7. Check the variable (a length of 4 means the value is null)
echo "length: ${#SP_CLIENT_SECRET}"

# 8. Prepare the current user's roles on the service principal
# (needed to run a job as the service principal)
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

# 9. Apply the roles to the service principal
databricks api put /api/2.0/preview/accounts/access-control/rule-sets --json @rs.json -p dbxlab

# 10. Start the warehouse (it must be running for the permission update to work)
databricks warehouses start $DBXLAB_WAREHOUSE_ID -p dbxlab

# 11. Grant the service principal permission to use the warehouse
databricks permissions update warehouses "$DBXLAB_WAREHOUSE_ID" -p dbxlab --json \
  '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'

# 12. Stop the warehouse
databricks warehouses stop $DBXLAB_WAREHOUSE_ID -p dbxlab

# 13. Define the function that gets a one-hour M2M token, kept in the shell
reader_token() {
  export SP_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
    -d grant_type=client_credentials -d scope=all-apis | jq -r .access_token)
}

# 14. Define the function that runs a SQL query on behalf of the reader
reader_sql() {
  jq -n --arg wh "$DBXLAB_WAREHOUSE_ID" --arg s "$1" '{warehouse_id: $wh, statement: $s, wait_timeout: "30s"}' \
  | curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
      -H "Content-Type: application/json" -d @- \
  | jq '{state: .status.state, rows: .result.data_array, error: .status.error.message}'
}

# 15. Get a token for the reader
reader_token

# 16. Check the variable (a length of 4 means the value is null)
echo "length: ${#SP_TOKEN}"

# 17. Run a query on behalf of the reader (expected: the applicationId, not the administrator's address)
reader_sql "SELECT current_user()"
```

## Identities: account group

Back to the section: [An account group through the SCIM API, without an identity provider](#an-account-group-via-the-scim-api-without-an-identity-provider).

- The commands use the account profile (`dbxlab-account`), as well as the variables `SP_CLIENT_ID` and `DBXLAB_WORKSPACE_ID`.

The commands:
```bash
# 18. Create the account group dbxlab-m04-analystes
databricks account groups create --display-name dbxlab-m04-analystes -p dbxlab-account -o json | jq '{id, displayName}'

# 19. Get the group ID
GROUP_ID=$(databricks account groups list --filter 'displayName eq "dbxlab-m04-analystes"' -p dbxlab-account -o json | jq -r '.[0].id')

# 20. Check the variable (a length of 4 means the value is null)
echo "length: ${#GROUP_ID}"

# 21. Create the add-member.json file, which adds the service principal to the group
cat > add-member.json <<EOF
{"schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
 "Operations": [{"op": "add", "path": "members", "value": [{"value": "$SP_CLIENT_ID"}]}]}
EOF

# 22. Add the service principal to the group
databricks account groups patch "$GROUP_ID" --json @add-member.json -p dbxlab-account

# 23. Assign the group to the workspace
databricks account workspace-assignment update "$DBXLAB_WORKSPACE_ID" "$GROUP_ID" \
  --json '{"permissions": ["USER"]}' -p dbxlab-account

# 24. Reread the group and its members
databricks account groups get "$GROUP_ID" -p dbxlab-account -o json | jq '{displayName, members}'
```

## Privileges: the table

Back to the section: [The table privilege is not enough](#a-permission-on-the-table-is-not-enough).

- Command #26 is refused on purpose.
- The Lab alternates between the warehouse and the workstation: run the blocks one by one, in order.
- The `reader_token` and `reader_sql` commands are the functions defined in the Lab "A machine identity and its one-hour token", in the same shell.

The SQL query:
```sql
-- 25. Grant the group the privilege to read the magasins table, and only that privilege
GRANT SELECT ON TABLE dbxlab.m04.magasins TO `dbxlab-m04-analystes`;
```

The command:
```bash
# 26. Read the table on behalf of the reader (expected: a refusal, for lack of USE on the catalog and the schema)
reader_sql "SELECT count(*) FROM dbxlab.m04.magasins"
```

The SQL queries:
```sql
-- 27. Grant the group the USE CATALOG privilege on the catalog
GRANT USE CATALOG ON CATALOG dbxlab TO `dbxlab-m04-analystes`;

-- 28. Grant the group the USE SCHEMA privilege on the schema
GRANT USE SCHEMA ON SCHEMA dbxlab.m04 TO `dbxlab-m04-analystes`;

-- 29. List the group's privileges, from the catalog down to the table
SELECT
  'CATALOG' AS niveau_objet,
  catalog_name AS objet,
  privilege_type
FROM dbxlab.information_schema.catalog_privileges
WHERE grantee = 'dbxlab-m04-analystes'
UNION ALL
SELECT
  'SCHEMA' AS niveau_objet,
  CONCAT(catalog_name, '.', schema_name) AS objet,
  privilege_type
FROM dbxlab.information_schema.schema_privileges
WHERE grantee = 'dbxlab-m04-analystes'
UNION ALL
SELECT
  'TABLE' AS niveau_objet,
  CONCAT(table_catalog, '.', table_schema, '.', table_name) AS objet,
  privilege_type
FROM dbxlab.information_schema.table_privileges
WHERE grantee = 'dbxlab-m04-analystes'
ORDER BY niveau_objet, objet;
```

The command:
```bash
# 30. Reread the table on behalf of the reader (expected: 40)
reader_sql "SELECT count(*) FROM dbxlab.m04.magasins"
```

## Privileges: the schema

Back to the section: [A privilege on the schema covers future tables](#a-permission-on-the-schema-covers-future-tables).

- The privilege granted on the schema stays in place for the rest of the module.
- The Lab alternates between the warehouse and the workstation: run the blocks one by one, in order.

The SQL queries:
```sql
-- 31. Revoke the group's privilege to read the magasins table
REVOKE SELECT ON TABLE dbxlab.m04.magasins FROM `dbxlab-m04-analystes`;

-- 32. Grant the group the privilege to read the m04 schema
GRANT SELECT ON SCHEMA dbxlab.m04 TO `dbxlab-m04-analystes`;

-- 33. Create the magasins_nord table after the GRANT
CREATE TABLE dbxlab.m04.magasins_nord AS
SELECT * FROM dbxlab.m04.magasins WHERE region = 'Nord';

-- 34. List the privileges on the new table
SHOW GRANTS ON TABLE dbxlab.m04.magasins_nord;
```

The command:
```bash
# 35. Read the new table on behalf of the reader (expected: a read without a new GRANT)
reader_sql "SELECT count(*) FROM dbxlab.m04.magasins_nord"
```

## Volumes: drop and read

Back to the section: [Drop, list, read a volume file](#put-list-and-read-a-volume-file).

- The Bash commands create and copy the file from the workstation. The queries then run on the warehouse.

The SQL query:
```sql
-- 36. Create the managed volume landing in the m04 schema
CREATE VOLUME IF NOT EXISTS dbxlab.m04.landing COMMENT 'dbxlab - module m04 (files)';
```

The commands:
```bash
# 37. Create the file retours.csv (a header and 3 rows)
printf 'vente_id,motif\n12,taille\n57,defaut\n91,retard\n' > retours.csv

# 38. Copy the file retours.csv to the landing volume
databricks fs cp retours.csv dbfs:/Volumes/dbxlab/m04/landing/retours.csv -p dbxlab
```

The SQL queries:
```sql
-- 39. List the contents of the landing volume
LIST '/Volumes/dbxlab/m04/landing';

-- 40. Read the file retours.csv from the landing volume
SELECT * FROM read_files('/Volumes/dbxlab/m04/landing/retours.csv', format => 'csv', header => true);
```

## Volumes: UDF

Back to the section: [A Unity Catalog UDF cannot read a volume](#a-unity-catalog-udf-does-not-read-a-volume).

- The failure of the UDF call (query #42) is expected.

The SQL queries:
```sql
-- 41. Create a Python UDF that returns the first 20 characters of the file passed as a parameter
CREATE OR REPLACE FUNCTION dbxlab.m04.head_of(p STRING) RETURNS STRING
LANGUAGE PYTHON AS $$ return open(p).read()[:20] $$;

-- 42. Call the UDF on the retours.csv file of the landing volume (expected: a failure)
SELECT dbxlab.m04.head_of('/Volumes/dbxlab/m04/landing/retours.csv');
```

## Identities: job

Back to the section: [A job that runs as the service principal](#a-job-that-runs-under-the-service-principal).

- Choosing "Run as" requires the `servicePrincipal.user` role, received in the first Lab of the section.

The commands:
```bash
# 43. Create the whoami.py notebook
cat > whoami.py <<'EOF'
# Databricks notebook source
dbutils.notebook.exit(spark.sql("SELECT current_user()").first()[0])
EOF

# 44. Import the notebook into the shared workspace
databricks workspace import /Workspace/Shared/dbxlab/m04/whoami --file whoami.py --format SOURCE --language PYTHON -p dbxlab

# 45. Create the job that runs the notebook as the service principal
JOB_ID=$(databricks jobs create -p dbxlab -o json --json '{
  "name": "dbxlab-m04-whoami",
  "tags": {"project": "dbxlab", "module": "m04"},
  "tasks": [{"task_key": "whoami", "notebook_task": {"notebook_path": "/Workspace/Shared/dbxlab/m04/whoami"}}],
  "run_as": {"service_principal_name": "'"$SP_CLIENT_APP_ID"'"}}' | jq -r '.job_id')

# 46. Run the job, wait for it to finish and get the ID of the task run
TASK_RUN_ID=$(databricks jobs run-now $JOB_ID -p dbxlab -o json | jq -r '.tasks[0].run_id')

# 47. Read the task output
databricks jobs get-run-output $TASK_RUN_ID -p dbxlab -o json \
    | jq '{tasks: .metadata.tasks[0].notebook_task.notebook_path , result: .notebook_output.result, state: .metadata.tasks[0].state.result_state}'
```

## ABAC: mask by tag

Back to the section: [A mask triggered by the tag](#a-mask-triggered-by-the-tag).

- Required privileges: `CREATE` on the account's governed tags; `MANAGE` on the schema, or being its owner, and `EXECUTE` on the masking function.
- The Lab alternates between the warehouse and the workstation: run the blocks one by one, in order.
- The `reader_token` and `reader_sql` commands are the functions defined in the Lab "A machine identity and its one-hour token", in the same shell.

The SQL queries:
```sql
-- 1. Create the governed tag, at the account level
CREATE GOVERNED TAG dbxlab_m04_pii VALUES ('email');

-- 2. Set the tag on the ventes.email_client column
SET TAG ON COLUMN dbxlab.m04.ventes.email_client dbxlab_m04_pii = email;

-- 3. Create the email_domain masking function (keeps only the domain)
CREATE OR REPLACE FUNCTION dbxlab.m04.email_domain(e STRING) RETURNS STRING
RETURN concat('***@', split_part(e, '@', 2));

-- 4. Create the masking policy for the group dbxlab-m04-analystes
CREATE POLICY mask_email ON SCHEMA dbxlab.m04
COLUMN MASK dbxlab.m04.email_domain
TO `dbxlab-m04-analystes`
FOR TABLES MATCH COLUMNS has_tag_value('dbxlab_m04_pii', 'email') AS e ON COLUMN e;

-- 5. Read the column as administrator (expected: values in clear text, the administrator is outside TO)
SELECT email_client FROM dbxlab.m04.ventes LIMIT 3;
```

The commands:
```bash
# 6. Refresh the reader's token
reader_token

# 7. Read the email_client column on behalf of the reader (expected: masked values)
reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
```

The SQL queries:
```sql
-- 8. Create the clients_contact table, with an email column
CREATE TABLE dbxlab.m04.clients_contact AS
SELECT client_id, concat('client', CAST(client_id AS STRING), '@example.com') AS courriel
FROM dbxlab.m04.clients LIMIT 1000;

-- 9. Set the tag on the email column of the new table
SET TAG ON COLUMN dbxlab.m04.clients_contact.courriel dbxlab_m04_pii = email;
```

The commands:
```bash
# 10. Refresh the reader's token
reader_token

# 11. Read the email column on behalf of the reader (expected: masked values)
reader_sql "SELECT courriel FROM dbxlab.m04.clients_contact LIMIT 3"
```

## ABAC: row filter by tag

Back to the section: [A row filter by tag, then the limit of a single filter](#a-row-filter-by-tag-then-the-limit-of-a-single-filter).

- The error of command #21 is expected.
- Query #22 deletes the `nord_only` policy, created by this Lab: run it after noting the error.
- The Lab alternates between the warehouse and the workstation: run the blocks one by one, in order.

The SQL queries:
```sql
-- 12. Create the governed tag dbxlab_m04_geo
CREATE GOVERNED TAG dbxlab_m04_geo VALUES ('region');

-- 13. Set the tag on the region column of the ventes table
SET TAG ON COLUMN dbxlab.m04.ventes.region dbxlab_m04_geo = region;

-- 14. Create the filter function that keeps only the IDF region
CREATE OR REPLACE FUNCTION dbxlab.m04.region_idf(r STRING) RETURNS BOOLEAN RETURN r = 'IDF';

-- 15. Create the policy that applies this filter to tagged columns, for the group dbxlab-m04-analystes
CREATE POLICY idf_only ON SCHEMA dbxlab.m04
ROW FILTER dbxlab.m04.region_idf
TO `dbxlab-m04-analystes`
FOR TABLES MATCH COLUMNS has_tag_value('dbxlab_m04_geo', 'region') AS r USING COLUMNS (r);
```

The commands:
```bash
# 16. Refresh the reader's token
reader_token

# 17. Count sales by region on behalf of the reader (expected: IDF only)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
```

The SQL queries:
```sql
-- 18. Create a second filter function that keeps only the Nord region
CREATE OR REPLACE FUNCTION dbxlab.m04.region_nord(r STRING) RETURNS BOOLEAN RETURN r = 'Nord';

-- 19. Create a second policy on the same tagged columns, for the same group
CREATE POLICY nord_only ON SCHEMA dbxlab.m04
ROW FILTER dbxlab.m04.region_nord
TO `dbxlab-m04-analystes`
FOR TABLES MATCH COLUMNS has_tag_value('dbxlab_m04_geo', 'region') AS r USING COLUMNS (r);
```

The commands:
```bash
# 20. Refresh the reader's token
reader_token

# 21. Run the same query again on behalf of the reader (expected: an error, two filters)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
```

The SQL query:
```sql
-- 22. Delete the nord_only policy (back to a single filter, on IDF)
DROP POLICY nord_only ON SCHEMA dbxlab.m04;
```

## ABAC: value list

Back to the section: [The value list applies, except to the past](#the-value-list-applies-except-to-the-past).

- A refusal is expected: run the queries one by one, because a batch run may stop at the first error.

The SQL queries:
```sql
-- 23. Set a plain dbxlab_m04_owner tag on the magasins table
SET TAG ON TABLE dbxlab.m04.magasins dbxlab_m04_owner = marketing;

-- 24. Create a governed tag of the same name, limited to two values
CREATE GOVERNED TAG dbxlab_m04_owner VALUES ('finance', 'sales');

-- 25. Set the governed tag on the produits table, with a value from the list
SET TAG ON TABLE dbxlab.m04.produits dbxlab_m04_owner = finance;

-- 26. Set the governed tag on the clients table, with a value outside the list (expected: a refusal)
SET TAG ON TABLE dbxlab.m04.clients dbxlab_m04_owner = hr;
```

The SQL query:
```sql
-- 27. List the tables of the schema that carry the dbxlab_m04_owner tag
SELECT table_name, tag_name, tag_value
FROM dbxlab.information_schema.table_tags
WHERE schema_name = 'm04' AND tag_name = 'dbxlab_m04_owner';
```

## ABAC: manual filter and policy

Back to the section: [The same rule, by policy and then by hand](#the-same-rule-by-policy-and-then-by-hand).

- The error of command #40 is expected.
- The Lab alternates between the warehouse and the workstation: run the blocks one by one, in order.

The SQL queries:
```sql
-- 28. Create the ventes_2026 table from ventes
CREATE TABLE dbxlab.m04.ventes_2026 AS
SELECT * FROM dbxlab.m04.ventes WHERE date_vente >= DATE'2026-01-01';

-- 29. List the column tags of ventes and ventes_2026 (did the new table inherit the tags?)
SELECT table_name, tag_name, tag_value
FROM dbxlab.information_schema.column_tags
WHERE schema_name = 'm04' and table_name in ('ventes','ventes_2026');
```

The SQL query:
```sql
-- 30. Set the dbxlab_m04_geo tag on the region column of ventes_2026 (the schema's policy covers it, with no new policy)
SET TAG ON COLUMN dbxlab.m04.ventes_2026.region dbxlab_m04_geo = region;
```

The commands:
```bash
# 31. Refresh the reader's token
reader_token

# 32. Count the ventes_2026 sales by region on behalf of the reader (expected: IDF only)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes_2026 GROUP BY region"
```

The SQL queries:
```sql
-- 33. Set a manual row filter (without ABAC) with the region_idf function, the one from the idf_only policy
ALTER TABLE dbxlab.m04.ventes SET ROW FILTER dbxlab.m04.region_idf ON (region);

-- 34. Count sales by region as administrator (does the manual filter apply to the owner?)
SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region;
```

The commands:
```bash
# 35. Refresh the reader's token
reader_token

# 36. Count sales by region on behalf of the reader (expected: IDF only, no error)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
```

The SQL queries:
```sql
-- 37. Replace the manual row filter with the region_nord function, different from the policy's
ALTER TABLE dbxlab.m04.ventes SET ROW FILTER dbxlab.m04.region_nord ON (region);

-- 38. Count sales by region as administrator
SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region;
```

The commands:
```bash
# 39. Refresh the reader's token
reader_token

# 40. Count sales by region on behalf of the reader (expected: an error, two different filters)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
```

## ABAC: refusal of the manual filter

Back to the section: [What the manual filter prohibits](#what-the-manual-filter-prohibits).

- Queries #41, #42 and #44 are refused on purpose: run the queries one by one.
- Query #45 removes the manual row filter. Queries #49 and #50 remove the `ventes` table from the share and delete the shallow clone created by the Lab.
- The share created here is used again in the OpenSharing Labs.

The SQL queries:
```sql
-- 41. Read the ventes table at version 0 (expected: a refusal)
SELECT count(*) FROM dbxlab.m04.ventes VERSION AS OF 0;

-- 42. Create a shallow clone of the ventes table (expected: a refusal)
CREATE TABLE dbxlab.m04.ventes_clone SHALLOW CLONE dbxlab.m04.ventes;

-- 43. Create the dbxlab_m04_share share
CREATE SHARE IF NOT EXISTS dbxlab_m04_share COMMENT 'dbxlab - module m04';

-- 44. Add the ventes table to the share (expected: a refusal)
ALTER SHARE dbxlab_m04_share ADD TABLE dbxlab.m04.ventes;
```

The SQL queries:
```sql
-- 45. Remove the manual row filter from the ventes table (only the ABAC policies remain)
ALTER TABLE dbxlab.m04.ventes DROP ROW FILTER;

-- 46. Read the ventes table at version 0 (expected: success, time travel in Beta under ABAC)
SELECT count(*) FROM dbxlab.m04.ventes VERSION AS OF 0;

-- 47. Create a shallow clone of the ventes table (expected: success, the administrator is outside TO)
CREATE TABLE dbxlab.m04.ventes_clone SHALLOW CLONE dbxlab.m04.ventes;

-- 48. Add the ventes table to the share (expected: success, the share owner is not targeted)
ALTER SHARE dbxlab_m04_share ADD TABLE dbxlab.m04.ventes;

-- 49. Remove the ventes table from the share (to reuse the share later)
ALTER SHARE dbxlab_m04_share REMOVE TABLE dbxlab.m04.ventes;

-- 50. Delete the shallow clone
DROP TABLE dbxlab.m04.ventes_clone;
```

## ABAC: deleted tag

Back to the section: [Deleting a tag cited by a policy breaks queries](#deleting-a-tag-cited-by-a-policy-breaks-queries).

- Query #51 deletes the governed tag `dbxlab_m04_pii`: reads on behalf of the reader fail on purpose.
- Query #55 deletes the `mask_email` policy. After it, the reader reads the addresses in clear text.
- The Lab alternates between the warehouse and the workstation: run the blocks one by one, in order.

The SQL queries:
```sql
-- 51. Delete the governed tag dbxlab_m04_pii, without deleting the policy that cites it
DROP GOVERNED TAG dbxlab_m04_pii;

-- 52. Read the email_client column as administrator
SELECT email_client FROM dbxlab.m04.ventes LIMIT 3;
```

The commands:
```bash
# 53. Refresh the reader's token
reader_token

# 54. Read the email_client column on behalf of the reader (expected: an error)
reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
```

The SQL query:
```sql
-- 55. Delete the mask_email policy
DROP POLICY mask_email ON SCHEMA dbxlab.m04;
```

The commands:
```bash
# 56. Refresh the reader's token
reader_token

# 57. Read the email_client column again on behalf of the reader (expected: success, values in clear text)
reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
```

## Metric views: measure

Back to the section: [One measure, several axes](#one-measure-several-axes).

The SQL queries:
```sql
-- 1. Create the orders_mv metric view
CREATE OR REPLACE VIEW dbxlab.m04.orders_mv
WITH METRICS LANGUAGE YAML AS $$
version: 1.1
source: samples.tpch.orders
fields:
  - name: order_month
    expr: DATE_TRUNC('MONTH', o_orderdate)
  - name: order_year
    expr: DATE_TRUNC('YEAR', o_orderdate)
  - name: order_status
    expr: o_orderstatus
measures:
  - name: order_count
    expr: COUNT(1)
  - name: total_revenue
    expr: SUM(o_totalprice)
  - name: avg_order_value
    expr: MEASURE(total_revenue) / MEASURE(order_count)
$$;

-- 2. Read the revenue by month, for the first 6 months
SELECT order_month, MEASURE(total_revenue) AS revenue
FROM dbxlab.m04.orders_mv GROUP BY ALL ORDER BY order_month
LIMIT 6;

-- 3. Read the revenue by order status
SELECT order_status, MEASURE(total_revenue) AS revenue
FROM dbxlab.m04.orders_mv GROUP BY ALL;
```

## Metric views: ratio

Back to the section: [A correct ratio at every grain](#a-correct-ratio-at-every-grain).

The SQL queries:
```sql
-- 4. Read the average basket per year in the metric view (the engine recomputes the ratio for each year)
SELECT order_year, MEASURE(avg_order_value) AS aov_metric_view
FROM dbxlab.m04.orders_mv GROUP BY ALL ORDER BY order_year;

-- 5. Recompute the average basket per year on the source table (the calculation rule is written in full)
SELECT
  DATE_TRUNC('YEAR', o_orderdate) AS order_year,
  SUM(o_totalprice) / COUNT(1) AS aov_metric_view
FROM samples.tpch.orders
GROUP BY ALL
ORDER BY order_year;
```

## Federation: PostgreSQL database

Back to the section: [A real public PostgreSQL database, without a copy](#a-real-public-postgresql-database-without-copying).

- Replace `<host>`, `<user>` and `<password>` with the values from the RNAcentral page, given in the Lab.

The SQL queries:
```sql
-- 1. Create the PostgreSQL connection (values to take from the RNAcentral page)
CREATE CONNECTION dbxlab_m04_rnacentral TYPE postgresql
OPTIONS (host '<host>', port '5432', user '<user>', password '<password>');

-- 2. Create the foreign catalog on the pfmegrnargs database
CREATE FOREIGN CATALOG dbxlab_m04_rnacentral USING CONNECTION dbxlab_m04_rnacentral
OPTIONS (database 'pfmegrnargs');

-- 3. List the schemas of the database
SHOW SCHEMAS IN dbxlab_m04_rnacentral;

-- 4. Read 10 rows of the rnacen.xref table, filtered on the human species (taxid 9606)
SELECT urs, taxid, ac FROM dbxlab_m04_rnacentral.rnacen.xref
WHERE taxid = 9606 LIMIT 10;
```

## Federation: read-only

Back to the section: [Read-only, and what goes to PostgreSQL](#read-only-and-what-goes-to-postgresql).

- A refusal is expected: run the queries one by one, because a batch run may stop at the first error.

The SQL queries:
```sql
-- 5. Insert a row into the rnacen.xref table (expected: a refusal)
INSERT INTO dbxlab_m04_rnacentral.rnacen.xref (urs, taxid, ac) VALUES ('x', 0, 'x');

-- 6. Display the execution plan of the read of the rnacen.xref table
EXPLAIN FORMATTED
SELECT urs, taxid, ac FROM dbxlab_m04_rnacentral.rnacen.xref WHERE taxid = 9606 LIMIT 10;
```

## Lineage: capture

Back to the section: [Lineage captured without declaring anything](#lineage-captured-without-declaring-anything).

- Wait between query #1 and query #2: in the Lab, lineage took more than 5 minutes to appear.

The SQL queries:
```sql
-- 1. Create the prix_par_categorie table from the produits table
CREATE TABLE dbxlab.m04.prix_par_categorie AS
SELECT categorie, AVG(prix_catalogue) AS prix_moyen
FROM dbxlab.m04.produits GROUP BY categorie;

-- 2. Read the table-level lineage in system.access.table_lineage
SELECT DISTINCT source_table_full_name FROM system.access.table_lineage
WHERE target_table_full_name = 'dbxlab.m04.prix_par_categorie';

-- 3. Read the column-level lineage in system.access.column_lineage
SELECT DISTINCT source_column_name, target_column_name FROM system.access.column_lineage
WHERE target_table_full_name = 'dbxlab.m04.prix_par_categorie';
```

## Lineage: rename

Back to the section: [Renaming cuts the lineage](#renaming-cuts-the-lineage).

- Wait a few minutes between query #4 and query #5.

The SQL queries:
```sql
-- 4. Rename the prix_par_categorie table to prix_par_categorie_v2
ALTER TABLE dbxlab.m04.prix_par_categorie RENAME TO dbxlab.m04.prix_par_categorie_v2;

-- 5. Read the lineage under the new name (expected: no rows)
SELECT DISTINCT source_table_full_name FROM system.access.table_lineage
WHERE target_table_full_name = 'dbxlab.m04.prix_par_categorie_v2';

-- 6. Read the lineage under the old name (expected: the rows already captured)
SELECT DISTINCT source_table_full_name FROM system.access.table_lineage
WHERE target_table_full_name = 'dbxlab.m04.prix_par_categorie';
```

## Domains: creation

Back to the section: [A domain is a governed tag](#a-domain-is-a-governed-tag).

- Required privileges: `MANAGE DISCOVER` at the account level, or `MANAGE DOMAIN` on the domain.
- Run query #1 on the warehouse, then the commands on the workstation.

The SQL query:
```sql
-- 1. Create the governed tag dbxlab_m04_marketing
CREATE GOVERNED TAG dbxlab_m04_marketing VALUES ('dbxlab_m04_marketing');
```

The commands:
```bash
# 2. Create the draft domain, associated with the dbxlab_m04_marketing tag
databricks api post /api/2.0/domains -p dbxlab \
  --json '{"tag_key": "dbxlab_m04_marketing", "draft": true, "subtitle": "dbxlab module m04"}'

# 3. Read the domain in the list of domains
databricks api get /api/2.0/domains -p dbxlab | jq '.. | objects | select(.tag_key? == "dbxlab_m04_marketing")'
```

## Domains: table

Back to the section: [A table enters the domain through its tag](#a-table-enters-the-domain-through-its-tag).

- Then open the domain's page in Discover, as the Lab describes.

The SQL query:
```sql
-- 4. Set the dbxlab_m04_marketing tag on the prix_par_categorie_v2 table
SET TAG ON TABLE dbxlab.m04.prix_par_categorie_v2 dbxlab_m04_marketing = dbxlab_m04_marketing;
```

## Quality: anomaly detection

Back to the section: [Anomaly detection on a schema](#anomaly-detection-on-a-schema).

- Wait several minutes between command #2 and query #4.
- Command #5 deletes the monitor, to avoid unnecessary costs: run it once the result has been noted.
- Keep the same shell: the following Lab reuses the `SCHEMA_ID` variable.

The commands:
```bash
# 1. Get the ID of the dbxlab.m04 schema
export SCHEMA_ID=$(databricks schemas get dbxlab.m04 -p dbxlab -o json | jq -r .schema_id)

# 2. Create an anomaly detection monitor on the dbxlab.m04 schema
databricks data-quality create-monitor --json "{ \"object_type\": \"schema\", \"object_id\": \"$SCHEMA_ID\", \"anomaly_detection_config\": {} }" -p dbxlab

# 3. Read the monitor configuration
databricks data-quality get-monitor schema "$SCHEMA_ID" -p dbxlab -o json
```

The SQL query:
```sql
-- 4. Read the monitor results for the tables of the dbxlab.m04 schema (expected: the Training state, or no rows)
SELECT * FROM system.data_quality_monitoring.table_results
WHERE catalog_name = 'dbxlab' AND schema_name = 'm04';
```

The command:
```bash
# 5. Delete the monitor on the dbxlab.m04 schema (to avoid unnecessary costs)
databricks data-quality delete-monitor schema "$SCHEMA_ID" -p dbxlab
```

## Quality: table profile

Back to the section: [The profile of a small table](#the-profile-of-a-small-table).

- The commands use the `SCHEMA_ID` variable from the previous Lab.
- Rerun command #9 until the refresh has finished, before command #10: in the Lab, it took about 14 minutes.
- Command #14 deletes the profile, to avoid unnecessary costs: run it once the results have been noted.

The commands:
```bash
# 6. Get the ID of the magasins table
export TABLE_ID=$(databricks tables get dbxlab.m04.magasins -p dbxlab -o json | jq -r .table_id)

# 7. Create the snapshot profile on the magasins table (output in the dbxlab.m04 schema)
databricks data-quality create-monitor -p dbxlab --json '{
  "object_type": "table",
  "object_id": "'$TABLE_ID'",
  "data_profiling_config": {
      "output_schema_id": "'$SCHEMA_ID'",
      "assets_dir" : "/Workspace/Shared/dbxlab/m04/magasins",
      "snapshot": {}
  }
}' -p dbxlab

# 8. Start a metrics refresh of the magasins table
REFRESH_ID=$(databricks data-quality create-refresh table "$TABLE_ID" -o json -p dbxlab | jq -r '.refresh_id')

# 9. Read the refresh state (expected once the computation is finished: MONITOR_REFRESH_STATE_SUCCESS)
databricks data-quality get-refresh table "$TABLE_ID" "$REFRESH_ID" -o json -p dbxlab | jq '{refresh_id, trigger, state, start_time_ms, end_time_ms, message}'

# 10. Read the profile configuration, once the refresh is finished
databricks data-quality get-monitor table "$TABLE_ID" -p dbxlab -o json
```

The SQL queries:
```sql
-- 11. List the tables whose name starts with magasins
SHOW TABLES IN dbxlab.m04 LIKE 'magasins*';

-- 12. Read the magasins_drift_metrics table (fed by the profile)
SELECT * FROM dbxlab.m04.magasins_drift_metrics LIMIT 10;

-- 13. Read the magasins_profile_metrics table (fed by the profile)
SELECT * FROM dbxlab.m04.magasins_profile_metrics LIMIT 10;
```

The command:
```bash
# 14. Delete the profile of the magasins table (to avoid unnecessary costs)
databricks data-quality delete-monitor table "$TABLE_ID" -p dbxlab
```

## OpenSharing: external sharing

Back to the section: [OpenSharing](#opensharing).

- Changing the metastore is reserved for its administrator.
- Command #2 keeps the original values for the cleanup. Do not rerun it after command #3: it would replace them with the new values.
- Keep the same shell until the cleanup.

The commands:
```bash
# 1. Get the ID of the workspace's metastore
export METASTORE_ID=$(databricks metastores summary -o json -p dbxlab | jq -r '.metastore_id')

# 2. Keep the current sharing scope and token lifetime, to restore them at cleanup
export METASTORE_OLD_DS_SCOPE=$(databricks metastores get "$METASTORE_ID" -o json -p dbxlab | jq -r '.delta_sharing_scope')
export METASTORE_OLD_DS_TOKEN=$(databricks metastores get "$METASTORE_ID" -o json -p dbxlab | jq -r '.delta_sharing_recipient_token_lifetime_in_seconds')

# 3. Allow external sharing and set the token lifetime to 5 days
databricks metastores update "$METASTORE_ID" \
  --delta-sharing-scope INTERNAL_AND_EXTERNAL \
  --delta-sharing-recipient-token-lifetime-in-seconds 432000 \
  -p dbxlab
```

## OpenSharing: open recipient

Back to the section: [An open recipient, read by the open-source client](#an-open-recipient-read-by-the-open-source-client).

- Required privileges: `CREATE SHARE` and `CREATE RECIPIENT`.
- Between the two blocks, download the `config.share` file through the `activation_link`, as the Lab describes. It can only be downloaded once and gives access to the share to anyone who holds it.
- Run command #8 from the `~/dbxlab/m04` folder.

The SQL queries:
```sql
-- 4. Add the magasins table to the dbxlab_m04_share share
ALTER SHARE dbxlab_m04_share ADD TABLE dbxlab.m04.magasins;

-- 5. Create the open recipient dbxlab_m04_open
CREATE RECIPIENT dbxlab_m04_open COMMENT 'dbxlab - module m04';

-- 6. Grant the recipient read permission on the share
GRANT SELECT ON SHARE dbxlab_m04_share TO RECIPIENT dbxlab_m04_open;

-- 7. Read the recipient's description, with its activation link
DESCRIBE RECIPIENT dbxlab_m04_open;
```

The command:
```bash
# 8. Read the magasins table shared with the delta-sharing client (run by uv), using only the config.share file
uv run --with delta-sharing python -c "
import importlib.metadata, delta_sharing as ds
p = 'config.share'                                       # credentials file, outside the vault
print(importlib.metadata.version('delta-sharing'))       # client version, for the findings
print(ds.SharingClient(p).list_all_tables())
print(ds.load_as_pandas(p + '#dbxlab_m04_share.m04.magasins').head())"
```

## OpenSharing: shared view

Back to the section: [Sharing a view means paying for its compute](#sharing-a-view-means-paying-for-its-compute).

- The `system.sharing.materialization_history` table is in Public Preview: an account administrator must enable it.
- Wait at least an hour before queries #12 and #13.

The SQL queries:
```sql
-- 9. Create the magasins_sud_v view, limited to the Sud region
CREATE VIEW dbxlab.m04.magasins_sud_v AS
SELECT * FROM dbxlab.m04.magasins WHERE region = 'Sud';

-- 10. Add the view to the dbxlab_m04_share share
ALTER SHARE dbxlab_m04_share ADD VIEW dbxlab.m04.magasins_sud_v;
```

The command:
```bash
# 11. Read the shared magasins_sud_v view, using only the config.share file
uv run --with delta-sharing python -c "
import delta_sharing as ds
print(ds.load_as_pandas('config.share#dbxlab_m04_share.m04.magasins_sud_v'))"
```

The SQL queries:
```sql
-- 12. Read the materializations created for the dbxlab_m04_share share
SELECT recipient_name, share_name, table_name, created_at
FROM system.sharing.materialization_history
WHERE share_name = 'dbxlab_m04_share';

-- 13. Read the consumption billed to the DATA_SHARING product over the last 5 days
SELECT usage_date, sku_name, SUM(usage_quantity) AS qty , min(usage_start_time) as min_usage_st, max(usage_end_time) as max_usage_st
FROM system.billing.usage
WHERE billing_origin_product = 'DATA_SHARING' AND usage_date >= current_date() - 5
GROUP BY ALL;
```

## Marketplace: listings

Back to the section: [What the marketplace offers, from the command line](#what-the-marketplace-offers-from-the-command-line).

The commands:
```bash
# 1. List the free Marketplace listings (first 5: ID, name, asset types)
databricks consumer-listings list --is-free --page-size 20 -p dbxlab -o json \
  | jq -r '.[0:5][] | {
      id: .id,
      name: .summary.name,
      assets: [.detail.assets[]? // empty]
    }'

# 2. Search free listings matching the keyword MCP (first 5)
databricks consumer-listings search "MCP" --is-free -p dbxlab -o json | jq '.[0:5][] | {
      id: .id,
      name: .summary.name,
      assets: [.detail.assets[]? // empty]
    }'
```
