---
Categories : ["Databricks"]
Tags : ["Databricks"]
series : ["Databricks 2026"]
series_order : 1
title : "Databricks 2026 : The essentials - Module 00 - Lab and naming"
date : 2027-01-09
draft : false
toc: true
---

This series of articles, split into modules, summarizes how the [Databricks](https://www.databricks.com/) platform evolved from 2025 to November 2026.

In this Module 00, we will prepare the Lab shared by all modules: workstation, authentication, privileges, catalog and cost tracking. We will also look at how to read the new product names and their release statuses.

<!--more-->
This module n°00 relies on a Databricks Premium workspace on AWS and offers Labs you can reproduce on your own.

_Note n°1: These articles do not aim to be exhaustive; they focus on what I find most interesting._
_Note n°2: The information reflects the state of the Databricks platform at the end of November 2026._


# Introduction

After several months working on other platforms, I wanted to get back up to speed on Databricks. 
This series takes stock, as of late November 2026, of the features and services I find interesting or relevant in my practice.

I set myself an additional constraint: to verify how certain elements work directly on a Databricks workspace hosted on AWS.

The series is built around the following modules:

| Module | Topic |
| ----------- | ---------------------------------------------------------------------------------------- |
| Module 00 | Lab and naming: setting up the Lab, renamings and product statuses |
| Module 01 | The foundation: compute, networking, engines and FinOps |
| Module 02 | Storage: formats, physical layout, types, transactions and Lakebase |
| Module 03 | Lakeflow: ingestion, declarative pipelines, real-time processing and orchestration |
| Module 04 | Governance: identities and privileges, ABAC, metric views, federation and sharing |
| Module 05 | Analytics, BI and Apps: SQL engines, dashboards, Genie, Databricks Apps |
| Module 06 | AI and MLOps: AI Functions, AI governance, agents and MLOps |
| Module 07 | DevOps and Migration: Infrastructure as Code, local development and technical migration |

Modules 01 to 07 are split by topic. 
Each topic contains an overview (how it works and its use cases), points of attention (limits) and, most often, a Lab to experiment with.

Module 00 prepares the environment shared by all Labs, in installation order: the workstation, authentication, privileges, the catalog and costs. 
The [Reading paths by profile](#reading-paths-by-profile) section indicates which modules and topics to read depending on your profile.
Its [Landmarks](#landmarks) section presents [the main renamings](#product-names-in-november-2026), so you can find the current products when you knew them under their 2025 names, then explains [how to read a product's status](#release-statuses). 
At the end of the article, an [appendix](#appendix-commands-by-section) groups the commands by section so they are easier to copy.

# Reading paths by profile

The first table shows which modules to read for your profile, and the second one specifies the topics to read in each module.

Module 00 is common to all profiles: it installs the workstation and the catalog used by all Labs.

## View by module

| Module                        | Data Architect | Data Engineer | DataOps | Data Analyst | Data Scientist |
| ----------------------------- |:--------------:|:-------------:|:-------:|:------------:|:--------------:|
| 00: Lab and naming            |       y        |       y       |    y    |      y       |       y        |
| 01: The foundation            |       y        |      (y)      |   (y)   |     (y)      |      (y)       |
| 02: Storage                   |       y        |       y       |         |              |                |
| 03: Lakeflow                  |       y        |       y       |   (y)   |              |                |
| 04: Governance                |       y        |      (y)      |   (y)   |     (y)      |      (y)       |
| 05: Analytics, BI and Apps    |       y        |               |         |      y       |                |
| 06: AI and MLOps              |       y        |               |         |              |       y        |
| 07: DevOps and Migration      |       y        |       y       |   (y)   |     (y)      |      (y)       |

> [!Tip]
> Legend:
> - y: all topics of the module. 
> - (y): only some topics, specified in the view by topic.

## View by topic

| Topic                                       | Data Architect | Data Engineer | DataOps | Data Analyst | Data Scientist |
| ------------------------------------------- |:--------------:|:-------------:|:-------:|:------------:|:--------------:|
| **01: The foundation**                      |                |               |         |              |                |
| Compute topology and models                 |       y        |       y       |    y    |              |       y        |
| Networking and encryption                   |       y        |               |    y    |              |                |
| Engines and runtime environments            |       y        |       y       |         |              |                |
| Cost observability (FinOps)                 |       y        |       y       |    y    |      y       |                |
| **02: Storage**                             |                |               |         |              |                |
| Open formats: Delta, Iceberg and UniForm    |       y        |       y       |         |              |                |
| Physical layout                             |       y        |       y       |         |              |                |
| Modern types: VARIANT                       |       y        |       y       |         |              |                |
| Multi-table transactions                    |       y        |       y       |         |              |                |
| Lakebase and LTAP                           |       y        |       y       |         |              |                |
| **03: Lakeflow**                            |                |               |         |              |                |
| Ingestion                                   |       y        |       y       |         |              |                |
| Declarative pipelines                       |       y        |       y       |         |              |                |
| Real-time processing                        |       y        |       y       |         |              |                |
| Orchestration and observability             |       y        |       y       |    y    |              |                |
| **04: Governance**                          |                |               |         |              |                |
| Architecture and identities                 |       y        |       y       |    y    |              |       y        |
| Dynamic access control: ABAC                |       y        |               |         |              |                |
| Semantic layer: metric views                |       y        |               |         |      y       |                |
| Data circulation                            |       y        |       y       |         |              |                |
| **05: Analytics, BI and Apps**              |                |               |         |              |                |
| SQL engines                                 |       y        |               |         |      y       |                |
| Conversational analytics and BI             |       y        |               |         |      y       |                |
| Databricks Apps                             |       y        |               |         |      y       |                |
| **06: AI and MLOps**                        |                |               |         |              |                |
| Multimodal processing and extraction        |       y        |               |         |              |       y        |
| AI governance                               |       y        |               |         |              |       y        |
| Agent orchestration                         |       y        |               |         |              |       y        |
| MLOps                                       |       y        |               |         |              |       y        |
| **07: DevOps and Migration**                |                |               |         |              |                |
| Infrastructure as Code                      |       y        |       y       |    y    |              |                |
| Local development                           |       y        |       y       |         |      y       |       y        |
| Technical migration                         |       y        |       y       |         |              |                |


# Lab: setup

This module sets up what is needed for the experiments in all modules. 
The project is named `dbxlab`.

The following table lists the objects common to the series, with their location, the section that creates them and when they are deleted:

| Object                                  | Where              | Created in                  | Deleted                                               |
| --------------------------------------- | ------------------ | --------------------------- | ----------------------------------------------------- |
| Databricks CLI 1.27.0, uv 0.13.9        | WSL2 workstation   | building block "The workstation" | never (workstation tools)                       |
| profiles `dbxlab`, `dbxlab-account`     | `~/.databrickscfg` | building block "Authentication"  | at the end of the series                        |
| catalog `dbxlab`, schema `dbxlab.mNN`   | metastore          | building block "The catalog"     | `mNN` at the end of the module, `dbxlab` at the end of the series |
| usage policy `dbxlab-policy`            | workspace          | building block "Costs"           | at the end of the series                        |
| budget `dbxlab-budget`                  | account            | building block "Costs"           | at the end of the series                        |
| SQL warehouse `dbxlab-wh`               | workspace          | Module 01, initialization        | at the end of the series                        |
| folder `/Workspace/Shared/dbxlab`       | workspace          | Module 03, initialization        | at the end of the series                        |

> [!Note]
> **Rule common to each module**:
> - each module creates its own schema, `dbxlab.mNN`, and deletes it at the end of the module;
> - other objects created by a module are prefixed with `dbxlab-mNN`, or `dbxlab_mNN` for SQL objects (a hyphen in a SQL identifier requires backticks), so they can be found easily and deleted at the end of the module.

## The workstation: WSL2, Tumbleweed, CLI and uv

All commands in the series run from WSL2, with the openSUSE Tumbleweed distribution. 
Only the installation of the distribution is done from PowerShell, on the Windows side.

**Installing the openSUSE Tumbleweed distribution** (PowerShell):
```powershell
# 1. Install the openSUSE Tumbleweed distribution
wsl --install -d openSUSE-Tumbleweed
```

**Installing the base tooling** (inside openSUSE Tumbleweed):
```bash
# 2. Install the base tools
sudo zypper --non-interactive in curl unzip jq git

# 3. Display the distribution name and the snapshot date
grep -E '^(NAME|VERSION_ID)=' /etc/os-release
```

Output of command #3:
```console
$ grep -E '^(NAME|VERSION_ID)=' /etc/os-release
NAME="openSUSE Tumbleweed"
VERSION_ID="20261119"
```

On Tumbleweed, `VERSION_ID` corresponds to the date of the installed snapshot.

**Installing the Databricks CLI, version 1.27.0**:
```bash
# 4. Install the Databricks CLI 1.27.0 (version pinned in the URL, sudo to write to /usr/local/bin)
curl -fsSL https://raw.githubusercontent.com/databricks/setup-cli/v1.27.0/install.sh | sudo sh

# 5. Check the installed version
databricks version
```

Output of command #5:
```console
$ databricks version
Databricks CLI v1.27.0
```

**Installing `uv`, version 0.13.9**:
```bash
# 6. Install uv 0.13.9 (version pinned in the URL)
curl -LsSf https://astral.sh/uv/0.13.9/install.sh | sh

# 7. Check the installed version
uv --version
```

Output of command #7:
```console
$ uv --version
uv 0.13.9 (x86_64-unknown-linux-gnu)
```

## Authentication: two OAuth profiles

The CLI connects with OAuth *user-to-machine* (U2M): the browser opens, you sign in, then the CLI receives an access token valid for one hour.

The series uses two profiles:
- **`dbxlab`**, for the workspace: SQL, catalogs and jobs, that is, almost all the examples;
- **`dbxlab-account`**, for the account: budgets, groups and workspace assignment, and service principal management.

The `~/.databrickscfg` file contains only the non-secret configuration: host, identifiers and authentication type. 
By default, the CLI stores tokens in the system's secret manager. With `DATABRICKS_AUTH_STORAGE=plaintext`, they are written to the `~/.databricks/token-cache.json` file ([official documentation](https://docs.databricks.com/aws/en/dev-tools/cli/authentication)).

> [!Warning]
> In `plaintext` mode, the `~/.databricks/token-cache.json` file contains the tokens in clear text. It must be neither shared nor versioned.

The Lab identifiers (workspace URL, account URL and ID, email address) are defined once as shell variables, then reused by the commands in the series.

The commands to export the variables:
```bash
# 1. Store the OAuth tokens in a plaintext file rather than in the secret manager
export DATABRICKS_AUTH_STORAGE=plaintext

# 2. Define the Lab identifiers
export DBXLAB_WORKSPACE_URL="https://dbx-00000000-xxxx.cloud.databricks.com/"
export DBXLAB_ACCOUNT_HOST="https://accounts.cloud.databricks.com/"
export DBXLAB_ACCOUNT_ID="f0000000-xxxx-xxxx-xxxx-000000000000"
export DBXLAB_USER_MAIL="lab.admin@dbxlab.fr"
```

The commands to log in and check the profiles:
```bash
# 3. Create the workspace profile: dbxlab
databricks auth login --host "$DBXLAB_WORKSPACE_URL" --profile dbxlab

# 4. Create the account profile: dbxlab-account
databricks auth login --host "$DBXLAB_ACCOUNT_HOST" \
  --account-id "$DBXLAB_ACCOUNT_ID" --profile dbxlab-account

# 5. List the profiles
databricks auth profiles -o text
```

Output of command #5:
```console
$ databricks auth profiles -o text
Name              Host                                            Valid
dbxlab (Default)  https://dbx-00000000-xxxx.cloud.databricks.com  YES
dbxlab-account    https://accounts.cloud.databricks.com           YES
```

The connection configuration, from the `~/.databrickscfg` file:

```bash
# 6. Display the configuration: host, account_id, auth_type, [__settings__] (no secret expected)
cat ~/.databrickscfg
```

Output of command #6:
```console
$ cat ~/.databrickscfg

; The profile defined in the DEFAULT section is to be used as a fallback when no profile is explicitly specified.
[DEFAULT]

[__settings__]
auth_storage    = plaintext
default_profile = dbxlab

[dbxlab]
host         = https://dbx-00000000-xxxx.cloud.databricks.com
account_id   = f0000000-xxxx-xxxx-xxxx-000000000000
workspace_id = 9999999999999999
auth_type    = databricks-cli

[dbxlab-account]
host       = https://accounts.cloud.databricks.com
account_id = f0000000-xxxx-xxxx-xxxx-000000000000
auth_type  = databricks-cli
```

The profile's authentication mode and where its token is stored:

```bash
# 7. Display the profile's authentication mode and where its token is stored
databricks auth describe --profile dbxlab
```

Output of command #7:
```console
$ databricks auth describe --profile dbxlab

Host: https://dbx-00000000-xxxx.cloud.databricks.com
User: lab.admin@dbxlab.fr
Authenticated with: databricks-cli
Token storage: plaintext, ~/.databricks/token-cache.json (from DATABRICKS_AUTH_STORAGE environment variable)
…
```

Token expiration:

```bash
# 8. Display only the token's expiration (never display the token itself)
databricks auth token --profile dbxlab | jq '{expiry}'
```

Output of command #8:
```console
$ databricks auth token --profile dbxlab | jq '{expiry}'
{
  "expiry": "2026-11-22T09:36:40.954802696+01:00"
} 
```

## Privileges: metastore admin and system tables

An example that fails for lack of a privilege looks like a wrong example. The series therefore checks privileges **before** using them. Two roles matter from this module onward:
- **account admin**: budgets, account groups, assignment of the metastore admin role
- **metastore admin**: creating catalogs and shares, managing privileges on metastore objects.

Only users who have **both** the account admin role and the metastore admin role access system tables by default. Others must receive `USE CATALOG` on the `system` catalog, as well as `USE SCHEMA` and `SELECT` on its schemas ([official documentation](https://docs.databricks.com/aws/en/admin/system-tables/)).

The metastore admin role is assigned from the account console: `Catalog › the metastore › Metastore Admin › Edit`. 
Databricks recommends designating a **group**. The change can take up to 30 seconds ([official documentation](https://docs.databricks.com/aws/en/data-governance/unity-catalog/manage-privileges/admin-privileges)).

> [!Warning]
> The metastore admin sees and governs the entire metastore, beyond `dbxlab`. On a shared production metastore, it is better to request targeted privileges rather than the role.

The current user and their groups:

```bash
# 1. Display the current user and their groups
databricks current-user me -p dbxlab -o json | jq '{userName, groups: [.groups[]?.display]}'
```

Output of command #1:
```console
$ databricks current-user me -p dbxlab -o json | jq '{userName, groups: [.groups[]?.display]}'

{
  "userName": "lab.admin@dbxlab.fr",
  "groups": [
    "users",
    "admins"
  ]
}
```

The metastore and workspace identifiers:

```bash
# 2. Display the metastore and workspace identifiers
databricks metastores current -p dbxlab -o json
```

Output of command #2:
```console
$ databricks metastores current -p dbxlab -o json

{
  "default_catalog_name": "lab_catalog",
  "metastore_id": "f1111111-xxxx-xxxx-xxxx-111111111111",
  "workspace_id": 9999999999999999
}
```

The metastore owner:

```bash
# 3. Display the metastore owner (owner = metastore admin)
databricks metastores summary -p dbxlab -o json | jq '{name, owner, cloud, region}'
```

Output of command #3:
```console
$ databricks metastores summary -p dbxlab -o json | jq '{name, owner, cloud, region}'       
    
{
  "name": "metastore_aws_eu_west_1",
  "owner": "admins",
  "cloud": "aws",
  "region": "eu-west-1"
}
```

Here, the metastore owner is the account group `admins`, of which the Lab user is a member. This account group is distinct from the workspace-local `admins` group, listed by command #1. If `owner` is neither you nor one of your groups, ask an account admin to assign you the metastore admin role, then rerun command #3.


The current metastore and user, from the workspace SQL editor:

```sql
-- 4. Display the current metastore (<cloud>:<region>:<uuid>) and the current user
SELECT current_metastore() AS metastore, current_user() AS me;
```

Output of query #4:

| metastore                                          | me                  |
| -------------------------------------------------- | ------------------- |
| aws:eu-west-1:f1111111-xxxx-xxxx-xxxx-111111111111 | lab.admin@dbxlab.fr |

Privileges set on the metastore:

```sql
-- 5. Display who holds which privilege on the metastore
SHOW GRANTS ON METASTORE;
```

Output of query #5:

| Principal     | ActionType             | ObjectType | ObjectKey                            |
| ------------- | ---------------------- | ---------- | ------------------------------------ |
| account users | USE MARKETPLACE ASSETS | METASTORE  | f1111111-xxxx-xxxx-xxxx-111111111111 |


The visible system schemas:

```sql
-- 6. List the visible system schemas (billing, access, query…)
SHOW SCHEMAS IN system;
```

Output of query #6:

| databaseName                     |
| -------------------------------- |
| access                           |
| …                                |
| billing                          |
| …                                |
| query                            |
| …                                |

Access to billing data:

```sql
-- 7. Count the billing rows for the last 7 days (non-zero on an active workspace)
SELECT count(*) AS lignes_7_jours
FROM system.billing.usage
WHERE usage_date >= current_date() - INTERVAL 7 DAYS;
```

Output of query #7:

| lignes_7_jours |
| -------------- |
| 42             |

## The series catalog: `dbxlab`

All objects of the series are stored in a catalog, `dbxlab`, with one schema per module: from `dbxlab.m00` to `dbxlab.m07`.

The catalog has its own `MANAGED LOCATION`: the S3 path of the external location already declared in Unity Catalog. Unity Catalog then stores the catalog's data in a dedicated subfolder, `__unitystorage/catalogs/<catalog ID>`, visible in the `Storage Location` row of the output of the `DESCRIBE CATALOG EXTENDED dbxlab` command.

By default, a catalog is accessible from all workspaces attached to the metastore (`OPEN` mode). To restrict it, switch it to `ISOLATED` mode, then bind it to a list of workspaces. A workspace missing from the list then gets an error, even for a user who has privileges on the catalog ([official documentation](https://docs.databricks.com/aws/en/catalogs/binding)).

> [!Warning]
> - **Visible to everyone, by default**: a catalog created for a lab appears in all workspaces of the metastore. Isolation (below) restricts it to the lab workspace. The day you want to read `dbxlab` from a second workspace, you will need to add the binding.
> - **A `DROP` does not free storage right away**: `UNDROP` recovers a deleted table for 7 days by default, and this period is set with `ALTER CATALOG` or `ALTER SCHEMA` ([official documentation](https://docs.databricks.com/aws/en/sql/language-manual/sql-ref-syntax-ddl-undrop-table)). A deleted table therefore stays recoverable for a week, and its files remain on S3 at least that long.

### Creation

The existing external location:

```sql
-- 1. Find the existing S3 location and its URL
SHOW EXTERNAL LOCATIONS;
```

Output of query #1:

| name                            | url                                                      | comment |
| ------------------------------- | -------------------------------------------------------- | ------- |
| iac-lab-socle-external_location | s3://iac-999999999999-lab-socle-db-storage/unity-catalog | null    |

Privileges on this location:

```sql
-- 2. Check the privileges on the location
SHOW GRANTS ON EXTERNAL LOCATION `iac-lab-socle-external_location`;
```

Output of query #2:

| Principal                            | ActionType            | ObjectType        | ObjectKey                       |
| ------------------------------------ | --------------------- | ----------------- | ------------------------------- |
| admins                               | CREATE EXTERNAL TABLE | EXTERNAL LOCATION | iac-lab-socle-external_location |
| admins                               | MANAGE                | EXTERNAL LOCATION | iac-lab-socle-external_location |
| admins                               | READ FILES            | EXTERNAL LOCATION | iac-lab-socle-external_location |

Creating the catalog, then displaying its storage location:

```sql
-- 3. Create the catalog, with the existing location as managed storage
CREATE CATALOG IF NOT EXISTS dbxlab
  MANAGED LOCATION 's3://iac-999999999999-lab-socle-db-storage/unity-catalog'
  COMMENT 'Databricks : etat des lieux - fin 2026 (lab)';

-- 4. Display the catalog's storage location
DESCRIBE CATALOG EXTENDED dbxlab;
```

Output of query #4:

| info_name               | info_value                                                                                                            |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Catalog Name            | dbxlab                                                                                                                |
| Comment                 | Databricks : etat des lieux - fin 2026 (lab)                                                                          |
| Owner                   | lab.admin@dbxlab.fr                                                                                                   |
| Catalog Type            | Regular                                                                                                               |
| Created By              | lab.admin@dbxlab.fr                                                                                                   |
| Created At              | 2026-11-22 AD at 08:34:11 UTC                                                                                         |
| Updated By              | lab.admin@dbxlab.fr                                                                                                   |
| Updated At              | 2026-11-22 AD at 08:34:52 UTC                                                                                         |
| Storage Root            | s3://iac-999999999999-lab-socle-db-storage/unity-catalog                                                              |
| Storage Location        | s3://iac-999999999999-lab-socle-db-storage/unity-catalog/__unitystorage/catalogs/26dfc7f6-9e40-4d85-9d12-fd52e180179e |
| Predictive Optimization | ENABLE (inherited from METASTORE metastore_aws_eu_west_1)                                                             |

Creating the module schema:

```sql
-- 5. Create the schema of Module 00
CREATE SCHEMA IF NOT EXISTS dbxlab.m00
  COMMENT 'dbxlab - module m00';
```

### Isolation

_Required privileges: metastore admin, catalog owner, or the `MANAGE` privilege on the catalog._

First, we check the default sharing (`OPEN`), then bind the catalog to the only workspace of the Lab. The workspace identifier is read from the configuration of the `dbxlab` profile. 

Reading the workspace identifier:

```bash
# 6. Read the workspace identifier from the profile configuration
export DBXLAB_WORKSPACE_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.workspace_id.value')
```

This command returns nothing: it sets the `DBXLAB_WORKSPACE_ID` variable.

The initial isolation mode:

```bash
# 7. Display the catalog's isolation mode (expected: OPEN)
databricks catalogs get dbxlab -p dbxlab -o json | jq '{name, isolation_mode}'
```

Output of command #7:
```console
$ databricks catalogs get dbxlab -p dbxlab -o json | jq '{name, isolation_mode}'
{
  "name": "dbxlab",
  "isolation_mode": "OPEN"
}
```

Switching to `ISOLATED` mode:

```bash
# 8. Switch the catalog to ISOLATED mode (access limited to bound workspaces)
databricks catalogs update dbxlab --isolation-mode ISOLATED -p dbxlab
```

Output of command #8:
```console
$ databricks catalogs update dbxlab --isolation-mode ISOLATED -p dbxlab
{
  …
  "isolation_mode": "ISOLATED",
  …
  "name": "dbxlab",
  "owner": "lab.admin@dbxlab.fr",
  …
}
```

Binding to the Lab workspace:

```bash
# 9. Bind the catalog to the Lab workspace
databricks workspace-bindings update-bindings catalog dbxlab -p dbxlab \
  --json '{"add": [{"workspace_id": '"$DBXLAB_WORKSPACE_ID"', "binding_type": "BINDING_TYPE_READ_WRITE"}]}'
```

Output of command #9:
```console
$ databricks workspace-bindings update-bindings catalog dbxlab -p dbxlab \
>   --json '{"add": [{"workspace_id": '"$DBXLAB_WORKSPACE_ID"', "binding_type": "BINDING_TYPE_READ_WRITE"}]}'
{
  "bindings": [
    {
      "binding_type": "BINDING_TYPE_READ_WRITE",
      "workspace_id": 9999999999999999
    }
  ]
}
```

The list of bound workspaces:

```bash
# 10. List the workspaces bound to the catalog (one binding expected)
databricks workspace-bindings get-bindings catalog dbxlab -p dbxlab
```

Output of command #10:
```console
$ databricks workspace-bindings get-bindings catalog dbxlab -p dbxlab
[
  {
    "binding_type": "BINDING_TYPE_READ_WRITE",
    "workspace_id": 9999999999999999
  }
]
```

The final isolation mode:

```bash
# 11. Display the catalog's isolation mode again (expected: ISOLATED)
databricks catalogs get dbxlab -p dbxlab -o json | jq '{name, isolation_mode}'
```

Output of command #11:
```console
$ databricks catalogs get dbxlab -p dbxlab -o json | jq '{name, isolation_mode}'
{
  "name": "dbxlab",
  "isolation_mode": "ISOLATED"
}
```

## Costs: usage policy, budget and tags

Three tools share the monitoring of costs: the serverless usage policy, the budget and the `system.billing.usage` table.

> [!Warning]
> **The real safeguard is cleanup.** A budget warns after the fact and cuts nothing. What actually protects the bill is:
> - the end-of-module cleanup
> - automatic shutdown: serverless warehouse stopped after 5 minutes, classic compute after 10 minutes, Lakebase suspended after 60 seconds, each set in the module that creates it.
>
> The budget is there to **see** what slipped past these two protections.

### Usage policy

**The serverless usage policy**, formerly the *budget policy*, applies tags to all serverless activity of the users assigned to it: notebooks, jobs, Lakeflow pipelines, apps, model serving and Lakebase Autoscaling projects. A user assigned to a single policy sees it applied automatically to their new resources. Creating it is up to the workspace admin ([official documentation](https://docs.databricks.com/aws/en/admin/usage/budget-policies)). The series creates **a single one**, tagged `project=dbxlab`.

**The policy does not cover everything.** The SQL warehouse and classic compute escape the usage policy: their `project` and `module` tags must be set by hand, on the resource itself. 

_Required privileges for creation and assignment: workspace admin._

The steps in the Databricks interface:
1. Sign in to the lab workspace.
2. Click your username (top right).
3. Click `Settings > Workspace admin > Compute`.
4. Click `Compute > Policies > Serverless usage policies`.
5. Click the `Create` button.
6. Fill in the following information:
    1. `General > Name`: `dbxlab-policy`
    2. `General > Workspace`: `workspace_lab`
    3. `Tags > Tag`: `project`
    4. `Tags > Value`: `dbxlab`
7. Click the `Create` button.
8. Click `dbxlab-policy` to see the details.
9. Click the `Permissions` tab.
10. Click the `Grant access` button.
11. Fill in the following information:
    1. `User, Group or Service Principal`: all the accounts this policy applies to
    2. `Permission`: `Serverless usage policy: User`

### Budget

**The budget** monitors spend filtered by workspace and by tags, and sends alerts. An alert can arrive up to 24 hours after consumption. Creating it is up to the account admin, or to the workspace admin for their scope ([official documentation](https://docs.databricks.com/aws/en/admin/account-settings/budgets)). A budget requires at least one alert configuration: the interface refuses a budget without an alert (`INVALID_PARAMETER_VALUE: Budget must have at least one alert`).

_Required privileges for this Lab: account admin._

The threshold is expressed in US dollars, at list price, and is written as a string. 

Creating the definition file, then the budget:

```bash
# 1. Create the file "dbxlab-budget.json"
#    - filter.tags: only spend tagged project=dbxlab is tracked
#    - time_period MONTH + CUMULATIVE_SPENDING_EXCEEDED: alert as soon as the month's total exceeds the threshold
#    - quantity_threshold: amount in US dollars at list price, as a string
cat > "dbxlab-budget.json" <<EOF
{
  "budget": {
    "display_name": "dbxlab-budget",
    "filter": {
      "tags": [
        {"key": "project", "value": {"operator": "IN", "values": ["dbxlab"]}}
      ]
    },
    "alert_configurations": [
      {
        "time_period": "MONTH",
        "trigger_type": "CUMULATIVE_SPENDING_EXCEEDED",
        "quantity_type": "LIST_PRICE_DOLLARS_USD",
        "quantity_threshold": "50",
        "action_configurations": [
          {"action_type": "EMAIL_NOTIFICATION", "target": "$DBXLAB_USER_MAIL"}
        ]
      }
    ]
  }
}
EOF

# 2. Create the budget
databricks account budgets create --json @"dbxlab-budget.json" -p dbxlab-account
```

Output of command #2:
```console
$ databricks account budgets create --json @"dbxlab-budget.json" -p dbxlab-account
{
  "budget": {
    …
    "alert_configurations": [
      {
        "action_configurations": [
          {
            …
            "action_type": "EMAIL_NOTIFICATION",
            "target": "lab.admin@dbxlab.fr"
          }
        ],
        …
        "quantity_threshold": "50.000000000000000000",
        "quantity_type": "LIST_PRICE_DOLLARS_USD",
        …
        "time_period": "MONTH",
        "trigger_type": "CUMULATIVE_SPENDING_EXCEEDED"
      }
    ],
    "budget_configuration_id": "c1536373-8498-4f47-a253-f0fe6e5e9458",
    …
    "display_name": "dbxlab-budget",
    "filter": {
      "tags": [
        {
          "key": "project",
          "value": {
            "operator": "IN",
            "values": [
              "dbxlab"
            ]
          }
        }
      ]
    },
    …
  }
}
```

Verification:

```bash
# 3. Check that the budget exists
databricks account budgets list -p dbxlab-account \
 | jq -r '.[] | select(.display_name == "dbxlab-budget") | {display_name, account_id}'
```

Output of command #3:
```console
$ databricks account budgets list -p dbxlab-account \
>  | jq -r '.[] | select(.display_name == "dbxlab-budget") | {display_name, account_id}'
{
  "display_name": "dbxlab-budget",
  "account_id": "f0000000-xxxx-xxxx-xxxx-000000000000"
}

```

### Spend tracking

**The `system.billing.usage` table** holds the tags (`custom_tags`), the usage policy identifier (`usage_metadata.usage_policy_id`) and the originating product (`billing_origin_product`). Its records are typically available within 12 hours ([official documentation](https://docs.databricks.com/aws/en/admin/system-tables/billing)).

**Cost allocation by tags is only reliable if everything is tagged.** A forgotten resource disappears from the breakdown by module, but it remains on the bill. During analysis, the rows "without module tag" make this gap visible.

_Required privileges: read access on `system.billing`._

The series spend, by module:

```sql
-- 4. Series spend over 30 days, by module, day, product and SKU
SELECT coalesce(custom_tags['project'], '(sans tag project)') AS project,
       usage_date,
       -- spend without a module tag stays visible
       coalesce(custom_tags['module'], '(sans tag module)') AS module,
       billing_origin_product,
       sku_name,
       round(sum(usage_quantity), 3) AS quantite,
       any_value(usage_unit) AS unite
FROM system.billing.usage
WHERE custom_tags['project'] = 'dbxlab'
  AND usage_date >= current_date() - INTERVAL 30 DAYS
GROUP BY ALL
ORDER BY project ASC, module ASC, usage_date DESC;
```

> [!Note]
> Right after the policy is created, this query returns no rows, because nothing has yet been consumed under the tag.

Output of query #4 (the day after running the Lab for Module 01):

| project | usage_date | module | billing_origin_product | sku_name                                       | quantite | unite |
| ------- | ---------- | ------ | ---------------------- | ---------------------------------------------- | -------- | ----- |
| dbxlab  | 2026-11-23 | m01    | SQL                    | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND | 0.212    | DBU   |
| dbxlab  | 2026-11-23 | m01    | SQL                    | PREMIUM_SERVERLESS_SQL_COMPUTE_EUROPE_IRELAND  | 13.725   | DBU   |
| dbxlab  | 2026-11-22 | m01    | JOBS                   | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND | 0.176    | DBU   |
| dbxlab  | 2026-11-22 | m01    | ALL_PURPOSE            | PREMIUM_ALL_PURPOSE_COMPUTE_(PHOTON)           | 0.295    | DBU   |
| dbxlab  | 2026-11-22 | m01    | SQL                    | PREMIUM_SERVERLESS_SQL_COMPUTE_EUROPE_IRELAND  | 3.933    | DBU   |
| dbxlab  | 2026-11-22 | m01    | ALL_PURPOSE            | PREMIUM_ALL_PURPOSE_COMPUTE                    | 0.319    | DBU   |

Budget view at the end of the series:
[![dbxlab-budget: month spend of $62.49, or 125% of budget, and a cumulative curve crossing the $50 alert threshold](/blog/web/20270102_Blog_Databricks2026_M00_01.png "dbxlab-budget tracking")](/blog/web/20270102_Blog_Databricks2026_M00_01.png) 

# Landmarks

## Product names in November 2026

In 2026, Databricks renamed some of its products. In 2025, people talked about Genie Spaces, Delta Sharing or DLT. The November 2026 documentation talks about Genie Agents, OpenSharing and Lakeflow pipelines.

The main renamings ([official documentation](https://docs.databricks.com/aws/en/resources/product-name-changes)):

| Name before 2026                                       | Name as of 2026-11-01          |
| ------------------------------------------------------ | ------------------------------ |
| Databricks Assistant                                   | Genie Code                     |
| Databricks One                                         | Genie One                      |
| Databricks Asset Bundles                               | Declarative Automation Bundles |
| Multi-Agent Supervisor                                 | Supervisor Agent               |
| Vector Search                                          | Databricks AI Search           |
| Delta Sharing                                          | OpenSharing                    |
| Genie Spaces                                           | Genie Agents                   |
| AI Gateway, Mosaic AI Gateway                          | Unity Gateway                  |
| Mosaic AI Model Serving                                | Model Serving                  |
| Mosaic AI Model Training                               | Databricks Model Training      |
| Databricks Workflows, Databricks Jobs                  | Lakeflow Jobs                  |
| Delta Live Tables, DLT, Lakeflow Declarative Pipelines | Lakeflow pipeline              |
| APPLY CHANGES                                          | AUTO CDC                       |
| Lakehouse Monitoring                                   | Data profiling                 |
| Serverless budget policy                               | Serverless usage policy        |

> [!Note]
> A name change does not necessarily imply a change in API or syntax. The documentation specifies that old names may still appear in code and APIs. For example, the Genie Agents API keeps the `/api/2.0/genie/spaces` paths, and an OpenSharing share is still created with `CREATE SHARE`, then `ALTER SHARE … ADD TABLE`.

### Example: OpenSharing in SQL

_Required privileges: metastore admin or the `CREATE SHARE` privilege._

A share is created, populated, read, then deleted, using the same syntax as before the renaming.

Creating a table, then the share:

```sql
-- 1. Create a two-row table (dummy data)
CREATE OR REPLACE TABLE dbxlab.m00.commandes AS
SELECT * FROM VALUES (1, 'Lyon', 120.50), (2, 'Lille', 89.90) AS t(commande_id, ville, montant);

-- 2. Create the share (same syntax as before the renaming)
CREATE SHARE IF NOT EXISTS dbxlab_m00_share COMMENT 'dbxlab - module m00';
```

Output of query #2:

| info_name  | info_value              |
| ---------- | ----------------------- |
| share_name | dbxlab_m00_share        |
| owner      | lab.admin@dbxlab.fr     |
| created_at | 2026-11-22 08:37:34.557 |
| created_by | lab.admin@dbxlab.fr     |
| updated_at | 2026-11-22 08:37:34.557 |
| updated_by | lab.admin@dbxlab.fr     |
| comment    | dbxlab - module m00     |

Adding the table and the share's contents:

```sql
-- 3. Add the table to the share
ALTER SHARE dbxlab_m00_share ADD TABLE dbxlab.m00.commandes;

-- 4. List the share's contents (the table appears)
SHOW ALL IN SHARE dbxlab_m00_share;
```

Output of query #4:

| name          | type  | shared_object        | added_at                 | added_by            | comment | partitions | history_sharing | cdf_shared | start_version |
| ------------- | ----- | -------------------- | ------------------------ | ------------------- | ------- | ---------- | --------------- | ---------- | ------------- |
| m00.commandes | TABLE | dbxlab.m00.commandes | 2026-11-22T08:37:56.148Z | lab.admin@dbxlab.fr | null    | null       | ENABLED         | false      | 0             |

Deleting the share:

```sql
-- 5. Delete the share
DROP SHARE dbxlab_m00_share;
```

## Release statuses

Databricks platform features go through four types of release ([official documentation](https://docs.databricks.com/aws/en/release-notes/release-types)):
- **Private Preview**: by invitation, for a small number of customers, not for production (disabled by default; an admin enables it in the workspace).
- **Beta**: open to most customers, documented, not for production (enabled by default on Premium, disabled by default on Enterprise; supported by the Databricks engineering team, with no SLA).
- **Public Preview**: open to everyone, usable in production (an admin can disable it in the workspace, supported by Databricks).
- **General Availability (GA)**: open to everyone, fully supported, ready for production.

Two labels appear in the modules: "announced" (a product presented but not yet delivered) and "legacy" (a product still available but no longer recommended). These labels call for careful reading, because the status of a **product** and that of a **feature** of this product differ: a GA product can keep some features in Beta.

Four questions apply to each status you read: **GA on which cloud? For which feature of the product? Since which date? Still recommended?**
The following table gives a few cases, with the statuses as of late November 2026:

| Question                   | Product                                    | Status and dates                                              | Sources                                                                                                                                                                                                                   |
| -------------------------- | ------------------------------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **On which cloud?**        | Lakebase                                   | GA: AWS 2026-01-22, Azure 2026-03-02, GCP 2026-10-30          | [AWS](https://docs.databricks.com/aws/en/release-notes/lakebase/), [Azure](https://learn.microsoft.com/en-us/azure/databricks/release-notes/lakebase/), [GCP](https://docs.databricks.com/gcp/en/release-notes/lakebase/) |
| **For which feature?**     | Unity Gateway                              | GA on 2026-08-04; service policies and agent services in Beta | [August notes](https://docs.databricks.com/aws/en/release-notes/product/2026/august)                                                                                                                                      |
| **Since when?**            | Multi-table transactions on managed Iceberg | Private Preview, then GA on 2026-10-14                        | [July](https://docs.databricks.com/aws/en/release-notes/product/2026/july), [October](https://docs.databricks.com/aws/en/release-notes/product/2026/october)                                                           |
| **Still recommended?**     | Supervisor Agent                           | GA on 2026-02-10 (select US regions), legacy since 2026-10-12 | [February](https://docs.databricks.com/aws/en/release-notes/product/2026/february), [October](https://docs.databricks.com/aws/en/release-notes/product/2026/october)                                                       |

Elsewhere in the series, a status is given as of late November 2026, without its dates. The dates serve here only to show that a status changes.

The status can also be read in your own workspace. The `settings-metadata` endpoint (CLI command `workspace-settings-v2 list-workspace-settings-metadata`) lists the accessible previews. Each one can then be read and modified through `/api/2.1/settings/<key-name>` ([official documentation](https://docs.databricks.com/aws/en/admin/workspace-settings/settings-api-manage)).

> [!Warning]
> A Beta can be active without you having requested it if you have a Premium workspace ([official documentation](https://docs.databricks.com/aws/en/release-notes/release-types)).

### Your workspace previews, read through the API

_Required privileges: workspace admin._

Retrieving the settings and previews, then counting them:

```bash
# 1. Retrieve the workspace's settings and previews (the CLI goes through all pages)
databricks workspace-settings-v2 list-workspace-settings-metadata -p dbxlab -o json > "previews.json"

# 2. Count the entries retrieved
jq 'length' "previews.json"
```

Output of command #2:
```console
$ jq 'length' "previews.json"
334
```

The list of features and their phase:

```bash
# 3. List the features and their current phase in the workspace
jq -r '
  ["DISPLAY NAME", "PREVIEW PHASE"],
  ["------------", "-------------"],
  (.[] | [.display_name, (.preview_phase // "-")])
  | @tsv
' previews.json | column -t -s $'\t'
```

Output of command #3 (excerpt):
```console
$ jq -r '
>   ["DISPLAY NAME", "PREVIEW PHASE"],
>   ["------------", "-------------"],
>   (.[] | [.display_name, (.preview_phase // "-")])
>   | @tsv
> ' previews.json | column -t -s $'\t'
DISPLAY NAME                                                                         PREVIEW PHASE
------------                                                                         -------------
ABAC on Views                                                                        BETA
…
Agent Framework: On-Behalf-Of-User Authorization                                     PUBLIC_PREVIEW
…
AI Classify                                                                          GA
AI Decide                                                                            BETA
…
AI/BI Dashboard Embedding Approved Domains                                           -
AI/BI Dashboard Materialization                                                      BETA
AI/BI Dashboard Relationships                                                        GA
…
```

Reading the output:
- without `preview_phase` (field absent from the JSON): a standard workspace setting (security, compute, governance…), which you will find on the `Settings` page of the interface
- with `preview_phase` set to `BETA` or `PUBLIC_PREVIEW`: a feature in preview, with its toggle in the `Previews` tab of the interface
- with `preview_phase` set to `GA`: a feature available to everyone. The API still lists it, but the `Previews` tab does not display it.



# Cleanup

## Module cleanup

Only the module's schema is deleted. 
The `dbxlab` catalog, the profiles, the usage policy and the budget remain for the following modules.

The SQL queries:
```sql
-- 1. Delete the m00 schema and its contents (managed table files kept for 7 days)
DROP SCHEMA IF EXISTS dbxlab.m00 CASCADE;

-- 2. List the schemas of the catalog (only default and information_schema remain)
SHOW SCHEMAS IN dbxlab;
```

Output of query #2:

| databaseName       |
| ------------------ |
| default            |
| information_schema |

The command, which deletes the files created on the workstation:
```bash
# 3. Delete the module's local files
rm -f dbxlab-budget.json previews.json
```

## Series cleanup

These steps should only be carried out once you have finished the modules that interest you. They delete the shared objects listed in the table in the [Lab: setup](#lab-setup) section.

The commands:
```bash
# 1. Delete the dbxlab folder from the workspace's shared space
databricks workspace delete /Workspace/Shared/dbxlab --recursive -p dbxlab

# 2. Retrieve the SQL warehouse ID
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 3. Stop the SQL warehouse
databricks warehouses stop "$WH_ID" -p dbxlab

# 4. Delete the SQL warehouse
databricks warehouses delete "$WH_ID" -p dbxlab

# 5. Delete the catalog and all its contents (--force deletes a non-empty catalog)
databricks catalogs delete dbxlab --force -p dbxlab

# 6. Retrieve the budget ID
BUDGET_ID=$(databricks account budgets list -p dbxlab-account \
  | jq -r '.[] | select(.display_name == "dbxlab-budget") | .budget_configuration_id')

# 7. Delete the budget
databricks account budgets delete "$BUDGET_ID" -p dbxlab-account

# 8. Delete the series environment variables
unset DATABRICKS_AUTH_STORAGE DBXLAB_WORKSPACE_URL DBXLAB_ACCOUNT_HOST DBXLAB_ACCOUNT_ID DBXLAB_WORKSPACE_ID DBXLAB_USER_MAIL WH_ID BUDGET_ID
```

The steps in the Databricks interface:
1. In `Settings > Workspace admin > Compute > Policies > Serverless usage policies`, open `dbxlab-policy`, then click `Delete`.
2. Remove the `[dbxlab]` and `[dbxlab-account]` sections from the `~/.databrickscfg` file.

> [!Note]
> The `~/.databricks/token-cache.json` file contains the tokens of all profiles. Delete it only if no other profile uses it.

# Summary

## What we did

In this module, we:
1. installed a WSL2 workstation (openSUSE Tumbleweed) with the Databricks CLI 1.27.0 and uv 0.13.9, at pinned versions
2. created two OAuth profiles, `dbxlab` for the workspace and `dbxlab-account` for the account, then checked where the token is stored and when it expires
3. checked the privileges the series needs: metastore admin, access to system tables, privileges on the S3 location
4. created the `dbxlab` catalog with its own managed storage, then restricted this catalog to the single Lab workspace
5. tagged serverless spend with the `dbxlab-policy` usage policy, set up the `dbxlab-budget` budget, then read spend by module in `system.billing.usage`
6. reviewed the 2026 renamings and created an OpenSharing share with the syntax from before the renaming
7. read release statuses using four questions, then listed the workspace previews through the API

## My point of view

This foundation is enough for an individual lab. It is not a model for a team platform. 
Here is what I take away:
- **The lab's privileges are too broad for production** 
    - The lab combines the account admin and metastore admin roles to move faster. 
    - In an organization, the metastore admin role goes to a small group, each catalog belongs to a group, and access to system tables is opened through explicit `GRANT`s.
- **The token in clear text is a lab convenience** 
    - `DATABRICKS_AUTH_STORAGE=plaintext` writes the tokens to a readable file. 
    - On a shared workstation, or for automated processing, you need a service principal with OAuth M2M and a secret manager.
- **Cost is observed after the fact, it is not blocked** 
    - The budget alerts with a delay of up to 24 hours, and billing data generally arrives within 12 hours. 
    - Only Unity Gateway budgets can block. 
    - The real protections remain automatic shutdown, cleanup and compute policies.
- **Tag-based cost allocation has gaps** 
    - The usage policy only covers serverless: SQL warehouses and classic compute must be tagged by hand. 
    - Without tags enforced by IaC or by compute policies, the breakdown by project remains partial.
- **Catalog isolation is a real architecture choice** 
    - A dedicated managed storage and a binding to the single Lab workspace cleanly separate the environments. 
    - In return, each new workspace must be bound explicitly, which should be planned in the IaC.
- **Names change faster than APIs**
    - The Genie Agents keep the `/api/2.0/genie/spaces` paths, and OpenSharing keeps `CREATE SHARE`. 
    - The documentation, code and internal materials therefore diverge. 
    - A project glossary and pinned CLI versions limit the confusion.
- **A status is verified, not assumed** 
    - On Premium, Betas are active by default, even though they are not meant for production. 
    - A regular inventory of previews, through the `settings-metadata` API, lets you explicitly decide which ones are allowed.

# Glossary

- **AUTO CDC**: Pipeline feature that applies a stream of changes to a target table, without a hand-written `MERGE`.
- **Bundle (Declarative Automation Bundles)**: YAML description of a Databricks project (jobs, pipelines, dashboards…), which the CLI validates, deploys and runs.
- **Data profiling**: Data Quality Monitoring feature that writes, for a monitored table, descriptive statistics and data drift measures.
- **Infrastructure as Code (IaC)**: Description of infrastructure in code files, applied by a tool such as Terraform.
- **Metastore (Unity Catalog)**: Unity Catalog registry, at the account level, that stores the metadata of data, AI objects and privileges.
- **Metric view**: Unity Catalog object that defines fields and measures once. The aggregation is computed at query time, at the requested level of detail.
- **OAuth**: Authorization standard based on tokens with a limited lifetime.
- **Service principal**: Non-human identity intended for jobs, scripts, apps and CI/CD.

# Appendix: commands by section

Each block groups, in order, the commands or queries of a section, without their outputs. Read the section before running it, and proceed step by step to compare your results with those of the article. If a command waits for input, the lines pasted after it may not run as expected.

> [!Note]
> The cleanup commands are deliberately absent from this appendix, because they delete objects. They are in the [Cleanup](#cleanup) section.

## The workstation

Back to section: [The workstation: WSL2, Tumbleweed, CLI and uv](#the-workstation-wsl2-tumbleweed-cli-and-uv).

- The PowerShell block runs on the Windows side, the Bash block in openSUSE Tumbleweed.
- `sudo` commands may ask for a password: run them one by one.

**PowerShell**:
```powershell
# 1. Install the openSUSE Tumbleweed distribution
wsl --install -d openSUSE-Tumbleweed
```

**Bash**:
```bash
# 2. Install the base tools
sudo zypper --non-interactive in curl unzip jq git

# 3. Display the distribution name and the snapshot date
grep -E '^(NAME|VERSION_ID)=' /etc/os-release

# 4. Install the Databricks CLI 1.27.0 (version pinned in the URL, sudo to write to /usr/local/bin)
curl -fsSL https://raw.githubusercontent.com/databricks/setup-cli/v1.27.0/install.sh | sudo sh

# 5. Check the installed version
databricks version

# 6. Install uv 0.13.9 (version pinned in the URL)
curl -LsSf https://astral.sh/uv/0.13.9/install.sh | sh

# 7. Check the installed version
uv --version
```

## Authentication

Back to section: [Authentication: two OAuth profiles](#authentication-two-oauth-profiles).

- Replace the values of the `export` variables with your own.
- `databricks auth login` opens the browser: complete each sign-in before running the next command.

**Bash**:
```bash
# 1. Store the OAuth tokens in a plaintext file rather than in the secret manager
export DATABRICKS_AUTH_STORAGE=plaintext

# 2. Define the Lab identifiers
export DBXLAB_WORKSPACE_URL="https://dbx-00000000-xxxx.cloud.databricks.com/"
export DBXLAB_ACCOUNT_HOST="https://accounts.cloud.databricks.com/"
export DBXLAB_ACCOUNT_ID="f0000000-xxxx-xxxx-xxxx-000000000000"
export DBXLAB_USER_MAIL="lab.admin@dbxlab.fr"

# 3. Create the workspace profile: dbxlab
databricks auth login --host "$DBXLAB_WORKSPACE_URL" --profile dbxlab

# 4. Create the account profile: dbxlab-account
databricks auth login --host "$DBXLAB_ACCOUNT_HOST" \
  --account-id "$DBXLAB_ACCOUNT_ID" --profile dbxlab-account

# 5. List the profiles
databricks auth profiles -o text

# 6. Display the configuration: host, account_id, auth_type, [__settings__] (no secret expected)
cat ~/.databrickscfg

# 7. Display the profile's authentication mode and where its token is stored
databricks auth describe --profile dbxlab

# 8. Display only the token's expiration (never display the token itself)
databricks auth token --profile dbxlab | jq '{expiry}'
```

## Privileges

Back to section: [Privileges: metastore admin and system tables](#privileges-metastore-admin-and-system-tables).

- Check your privileges against the outputs before moving on.

**Bash**:
```bash
# 1. Display the current user and their groups
databricks current-user me -p dbxlab -o json | jq '{userName, groups: [.groups[]?.display]}'

# 2. Display the metastore and workspace identifiers
databricks metastores current -p dbxlab -o json

# 3. Display the metastore owner (owner = metastore admin)
databricks metastores summary -p dbxlab -o json | jq '{name, owner, cloud, region}'
```

**SQL**:
```sql
-- 4. Display the current metastore (<cloud>:<region>:<uuid>) and the current user
SELECT current_metastore() AS metastore, current_user() AS me;

-- 5. Display who holds which privilege on the metastore
SHOW GRANTS ON METASTORE;

-- 6. List the visible system schemas (billing, access, query…)
SHOW SCHEMAS IN system;

-- 7. Count the billing rows for the last 7 days (non-zero on an active workspace)
SELECT count(*) AS lignes_7_jours
FROM system.billing.usage
WHERE usage_date >= current_date() - INTERVAL 7 DAYS;
```

## The catalog

Back to section: [The series catalog: dbxlab](#the-series-catalog-dbxlab).

- The SQL block (steps 1 to 5) comes before the Bash block (steps 6 to 11).
- Adapt the name of the external location and the S3 path to your environment.

**SQL**:
```sql
-- 1. Find the existing S3 location and its URL
SHOW EXTERNAL LOCATIONS;

-- 2. Check the privileges on the location
SHOW GRANTS ON EXTERNAL LOCATION `iac-lab-socle-external_location`;

-- 3. Create the catalog, with the existing location as managed storage
CREATE CATALOG IF NOT EXISTS dbxlab
  MANAGED LOCATION 's3://iac-999999999999-lab-socle-db-storage/unity-catalog'
  COMMENT 'Databricks : etat des lieux - fin 2026 (lab)';

-- 4. Display the catalog's storage location
DESCRIBE CATALOG EXTENDED dbxlab;

-- 5. Create the schema of Module 00
CREATE SCHEMA IF NOT EXISTS dbxlab.m00
  COMMENT 'dbxlab - module m00';
```

**Bash**:
```bash
# 6. Read the workspace identifier from the profile configuration
export DBXLAB_WORKSPACE_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.workspace_id.value')

# 7. Display the catalog's isolation mode (expected: OPEN)
databricks catalogs get dbxlab -p dbxlab -o json | jq '{name, isolation_mode}'

# 8. Switch the catalog to ISOLATED mode (access limited to bound workspaces)
databricks catalogs update dbxlab --isolation-mode ISOLATED -p dbxlab

# 9. Bind the catalog to the Lab workspace
databricks workspace-bindings update-bindings catalog dbxlab -p dbxlab \
  --json '{"add": [{"workspace_id": '"$DBXLAB_WORKSPACE_ID"', "binding_type": "BINDING_TYPE_READ_WRITE"}]}'

# 10. List the workspaces bound to the catalog (one binding expected)
databricks workspace-bindings get-bindings catalog dbxlab -p dbxlab

# 11. Display the catalog's isolation mode again (expected: ISOLATED)
databricks catalogs get dbxlab -p dbxlab -o json | jq '{name, isolation_mode}'
```

## Costs

Back to section: [Costs: usage policy, budget and tags](#costs-usage-policy-budget-and-tags).

- The usage policy is created in the interface: its steps are not listed here.
- The spend query only returns rows after consumption under the tag, with the billing delay.

**Bash**:
```bash
# 1. Create the file "dbxlab-budget.json"
#    - filter.tags: only spend tagged project=dbxlab is tracked
#    - time_period MONTH + CUMULATIVE_SPENDING_EXCEEDED: alert as soon as the month's total exceeds the threshold
#    - quantity_threshold: amount in US dollars at list price, as a string
cat > "dbxlab-budget.json" <<EOF
{
  "budget": {
    "display_name": "dbxlab-budget",
    "filter": {
      "tags": [
        {"key": "project", "value": {"operator": "IN", "values": ["dbxlab"]}}
      ]
    },
    "alert_configurations": [
      {
        "time_period": "MONTH",
        "trigger_type": "CUMULATIVE_SPENDING_EXCEEDED",
        "quantity_type": "LIST_PRICE_DOLLARS_USD",
        "quantity_threshold": "50",
        "action_configurations": [
          {"action_type": "EMAIL_NOTIFICATION", "target": "$DBXLAB_USER_MAIL"}
        ]
      }
    ]
  }
}
EOF

# 2. Create the budget
databricks account budgets create --json @"dbxlab-budget.json" -p dbxlab-account

# 3. Check that the budget exists
databricks account budgets list -p dbxlab-account \
 | jq -r '.[] | select(.display_name == "dbxlab-budget") | {display_name, account_id}'
```

**SQL**:
```sql
-- 4. Series spend over 30 days, by module, day, product and SKU
SELECT coalesce(custom_tags['project'], '(sans tag project)') AS project,
       usage_date,
       -- spend without a module tag stays visible
       coalesce(custom_tags['module'], '(sans tag module)') AS module,
       billing_origin_product,
       sku_name,
       round(sum(usage_quantity), 3) AS quantite,
       any_value(usage_unit) AS unite
FROM system.billing.usage
WHERE custom_tags['project'] = 'dbxlab'
  AND usage_date >= current_date() - INTERVAL 30 DAYS
GROUP BY ALL
ORDER BY project ASC, module ASC, usage_date DESC;
```

## The OpenSharing example

Back to section: [Example: OpenSharing in SQL](#example-opensharing-in-sql).

- The `dbxlab.m00` schema must exist.
- The last query deletes the share.

**SQL**:
```sql
-- 1. Create a two-row table (dummy data)
CREATE OR REPLACE TABLE dbxlab.m00.commandes AS
SELECT * FROM VALUES (1, 'Lyon', 120.50), (2, 'Lille', 89.90) AS t(commande_id, ville, montant);

-- 2. Create the share (same syntax as before the renaming)
CREATE SHARE IF NOT EXISTS dbxlab_m00_share COMMENT 'dbxlab - module m00';

-- 3. Add the table to the share
ALTER SHARE dbxlab_m00_share ADD TABLE dbxlab.m00.commandes;

-- 4. List the share's contents (the table appears)
SHOW ALL IN SHARE dbxlab_m00_share;

-- 5. Delete the share
DROP SHARE dbxlab_m00_share;
```

## Previews

Back to section: [Your workspace previews, read through the API](#your-workspace-previews-read-through-the-api).

- Required privileges: workspace admin.

**Bash**:
```bash
# 1. Retrieve the workspace's settings and previews (the CLI goes through all pages)
databricks workspace-settings-v2 list-workspace-settings-metadata -p dbxlab -o json > "previews.json"

# 2. Count the entries retrieved
jq 'length' "previews.json"

# 3. List the features and their current phase in the workspace
jq -r '
  ["DISPLAY NAME", "PREVIEW PHASE"],
  ["------------", "-------------"],
  (.[] | [.display_name, (.preview_phase // "-")])
  | @tsv
' previews.json | column -t -s $'\t'
```
