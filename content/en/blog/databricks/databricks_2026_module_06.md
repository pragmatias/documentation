---
Categories : ["Databricks"]
Tags : ["Databricks"]
series : ["Databricks 2026"]
series_order : 7
title : "Databricks 2026 : The essentials - Module 06 - AI and MLOps"
date : 2027-01-17
draft : false
toc: true
---

We will review the changes in AI, agents, and MLOps on the [Databricks](https://www.databricks.com/) platform at the end of 2026. The module covers multimodal processing and extraction in SQL, AI governance, agent orchestration, and MLOps with MLflow 3, Feature Store, and LLM judges.

<!--more-->
This module n°06 relies on a Premium workspace on AWS and offers Labs you can reproduce on your own.

_Note n°1: These articles do not aim to be exhaustive; they focus on what I find most interesting._
_Note n°2: The information reflects the state of the Databricks platform at the end of November 2026._

# Introduction

Four names have changed, without the functions changing ([table of product name changes](https://docs.databricks.com/aws/en/resources/product-name-changes)):
- Mosaic AI Model Serving has become Model Serving
- Vector Search, also called Mosaic AI Vector Search or Databricks Vector Search, has become Databricks AI Search
- AI Gateway, Unity AI Gateway, and Mosaic AI Gateway have become Unity Gateway
- Multi-Agent Supervisor has become Supervisor Agent.


The thread of this module fits in one sentence: available does not mean durable. As of late November 2026:
- Knowledge Assistant and Supervisor Agent, though GA, have moved to legacy ([October 2026 release notes](https://docs.databricks.com/aws/en/release-notes/product/2026/october))
- the Agent Bricks documentation now focuses on agents written in code. It lists as legacy MLflow's `AgentServer`, `LongRunningAgentServer`, and agents deployed on Model Serving

> [!Warning]
> A GA status means a feature is supported today. It says nothing about its place in next year's roadmap. Each building block in this module should be read with that caveat.

> [!Note]
> To limit costs, the Labs leave out:
> - GPUs. The `serverless_gpu` package is also deprecated in favor of the AI Runtime SDK, and GPU environment 6 is the last one that includes it
> - AI Search endpoints, which we assume are billed for as long as they exist: the module did not check their price
> - Lakebase online stores
> - deploying an agent. Recovery after failure of DurableAgentServer therefore remains a claim made in the documentation

The module follows this plan:
- [**Multimodal processing and extraction**](#multimodal-processing-and-extraction-ai-functions-ai-search): AI Functions and AI Search
- [**AI governance**](#ai-governance-model-serving-foundation-model-apis-unity-gateway-mcp): Model Serving, Foundation Model APIs, Unity Gateway, and MCP
- [**Agent orchestration**](#agent-orchestration-agent-bricks-durableagentserver-databricks-sandbox-omnigent): Agent Bricks, DurableAgentServer, Databricks Sandbox, and Omnigent
- [**MLOps**](#mlops-mlflow-3-feature-store-llm-judges): MLflow 3, Feature Store, and LLM judges

At the end of the article, an [appendix](#appendix-commands-by-section) gathers the commands, queries, and code of the Labs, so they are easier to copy.

The essentials of the module (status as of late November 2026, examples run in November 2026):
- `ai_extract`, `ai_classify`, and `ai_query` are GA ([June 2026 release notes](https://docs.databricks.com/aws/en/release-notes/product/2026/june)). A SQL query classifies a text or reads a PDF, under Unity Catalog privileges.
- Unity Gateway is GA, but its service policies (the guardrails) remain in Beta ([August 2026 release notes](https://docs.databricks.com/aws/en/release-notes/product/2026/august)). A model service there is a Unity Catalog object, and its rate limits return a 429 error.
- Knowledge Assistant and Supervisor Agent are legacy: the agent platform has refocused on code.
- DurableAgentServer makes an invocation idempotent through its `id`. Locally, its state lives in memory and disappears with the process.
- Databricks Sandbox, in Beta and free for now, gives an agent a machine with 4 vCPUs and 8 GB. It acts with the privileges of the user who created it, and its outbound network access is not restricted ([Databricks Sandbox documentation](https://docs.databricks.com/aws/en/compute/serverless/sandbox)).
- MLflow traces stored in Unity Catalog occupy four tables, where `ALL PRIVILEGES` is not enough: you must explicitly grant `SELECT` and `MODIFY`.
- An LLM judge is a model, with its biases: a Lab confronts it with ten answers whose correctness is known.

# Lab: module initialization

## The series SQL warehouse

_Required privileges: user allowed to modify the warehouse._

The module reuses the `dbxlab-wh` warehouse. Only its `module` tag changes: it becomes `m06`, so that the warehouse's consumption is attributed to this module. 
The `project` tag is kept.

The commands:
```bash
# 1. Define the tag to set
TAG_KEY="module"
TAG_VALUE="m06"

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

## The module folders and variables

The following variables are used by the next Labs:
- `DBXLAB_WORKSPACE_URL`, for the reader's calls to the REST APIs and for the MCP client
- `DBXLAB_ACCOUNT_ID`, to grant privileges to the service principal
- `DBXLAB_WAREHOUSE_ID`, to designate the warehouse in the reader's queries and for writing MLflow traces.

The commands:
```bash
# 7. Create the module's local folder and move into it
mkdir -p m06 && cd m06

# 8. Create the module folder in the shared workspace
databricks workspace mkdirs /Workspace/Shared/dbxlab/m06 -p dbxlab

# 9. Get the workspace URL and the account ID
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
export DBXLAB_ACCOUNT_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.account_id.value')

# 10. Get the ID of the dbxlab-wh warehouse
export DBXLAB_WAREHOUSE_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')
```

## The module schema and volume

The module creates the schema `dbxlab.m06` and the volume `docs`, which will receive the PDF read by `ai_parse_document`.

The SQL queries:
```sql
-- 11. Create the module schema
CREATE SCHEMA IF NOT EXISTS dbxlab.m06 COMMENT 'dbxlab - module m06';

-- 12. Create the documents volume
CREATE VOLUME IF NOT EXISTS dbxlab.m06.docs COMMENT 'PDF for ai_parse_document';
```

## The module reader

The reader is the service principal `dbxlab-m06-sp`. It receives an OAuth secret valid for 5 days and the `CAN_USE` privilege on `dbxlab-wh`. 
The administrator also grants themselves the Manager and User roles on this service principal. 

Two shell functions are used to check its access:
- `reader_token` gets a one-hour token for the reader
- `reader_sql` runs a query on behalf of the reader and only displays the status, the rows, and the error

The token is only valid for one hour: rerun `reader_token` when a `reader_sql` call is refused for an expired token.

Creating the service principal:
```bash
# 13. Create the service principal dbxlab-m06-sp
# (id: internal identifier of the service principal, applicationId: OAuth client identifier)
databricks service-principals create --display-name dbxlab-m06-sp -p dbxlab -o json \
  | jq '{id, applicationId, displayName}'
```

Output of command #13:
```console
$ databricks service-principals create --display-name dbxlab-m06-sp -p dbxlab -o json \
>   | jq '{id, applicationId, displayName}'
{
  "id": "71397046394497",
  "applicationId": "b04ee895-98e0-41be-ac2c-7e2af2fb692e",
  "displayName": "dbxlab-m06-sp"
}
```

Retrieving and checking the `applicationId`:
```bash
# 14. Get the OAuth client identifier (applicationId)
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m06-sp'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 15. Check the variable (a length of 4 indicates a null value)
echo "length: ${#SP_CLIENT_APP_ID}"
```

Output of command #15:
```console
$ echo "length: ${#SP_CLIENT_APP_ID}"
length: 36
```

Retrieving and checking the internal identifier:
```bash
# 16. Get the internal identifier of the service principal (id)
export SP_CLIENT_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m06-sp'" \
  -o json -p dbxlab | jq -r '.[0] | .id')

# 17. Check the variable (a length of 4 indicates a null value)
echo "length: ${#SP_CLIENT_ID}"
```

Output of command #17:
```console
$ echo "length: ${#SP_CLIENT_ID}"
length: 14
```

Creating the secret, kept in `SP_CLIENT_SECRET`, then checking it:
```bash
# 18. Create an OAuth secret valid for 5 days and retrieve it
export SP_CLIENT_SECRET=$(databricks service-principal-secrets-proxy create "$SP_CLIENT_ID" \
  --lifetime "432000s" -o json --profile dbxlab | jq -r '.secret')

# 19. Check the variable (a length of 4 indicates a null value)
echo "length: ${#SP_CLIENT_SECRET}"
```

Output of command #19:
```console
$ echo "length: ${#SP_CLIENT_SECRET}"
length: 36
```

Preparing the roles of the current user, then applying them:
```bash
# 20. Prepare the current user's roles on the service principal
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

# 21. Apply the roles to the service principal
databricks api put /api/2.0/preview/accounts/access-control/rule-sets --json @rs.json -p dbxlab
```

Output of command #21:
```console
$ databricks api put /api/2.0/preview/accounts/access-control/rule-sets --json @rs.json -p dbxlab
{
  "name": "accounts/f0000000-xxxx-xxxx-xxxx-000000000000/servicePrincipals/b04ee895-98e0-41be-ac2c-7e2af2fb692e/ruleSets/default",
  "etag": "1795787817599000",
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

Starting the warehouse, then granting the service principal the `CAN_USE` privilege:
```bash
# 22. Start the warehouse (it must be running for the privilege update to work)
databricks warehouses start $DBXLAB_WAREHOUSE_ID -p dbxlab

# 23. Give the service principal the privilege to use the warehouse
databricks permissions update warehouses "$DBXLAB_WAREHOUSE_ID" -p dbxlab --json \
  '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'
```

Output of command #23:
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
      "display_name": "dbxlab-m06-sp",
      "service_principal_name": "b04ee895-98e0-41be-ac2c-7e2af2fb692e"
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

Stopping the warehouse, defining the two functions, and running the reader's first query:
```bash
# 24. Stop the warehouse
databricks warehouses stop $DBXLAB_WAREHOUSE_ID -p dbxlab

# 25. Define the function that gets a one-hour M2M token, kept in the shell
reader_token() {
  export SP_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
    -d grant_type=client_credentials -d scope=all-apis | jq -r .access_token)
}

# 26. Define the function that runs an SQL query on behalf of the reader
reader_sql() {
  jq -n --arg wh "$DBXLAB_WAREHOUSE_ID" --arg s "$1" '{warehouse_id: $wh, statement: $s, wait_timeout: "30s"}' \
  | curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
      -H "Content-Type: application/json" -d @- \
  | jq '{state: .status.state, rows: .result.data_array, error: .status.error.message}'
}

# 27. Get a token, then run a query on behalf of the reader (expected: the applicationId, not the administrator's address)
reader_token && reader_sql "SELECT current_user()"
```

Output of command #27:
```console
$ reader_token && reader_sql "SELECT current_user()"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "b04ee895-98e0-41be-ac2c-7e2af2fb692e"
    ]
  ],
  "error": null
}
```


# Multimodal processing and extraction: AI Functions, AI Search

## Overview

**An AI Function is an SQL function that calls a model.** The model is not a service to plug in: it is invoked in a `SELECT`, row by row, and the result becomes a column.

The following table gives the status of part of this year's changes as of late November 2026:

| Function                                                          | Status as of late November 2026 |
| ----------------------------------------------------------------- | -------------------------- |
| `ai_extract`, `ai_classify`, `ai_query`                           | GA                              |
| precision mode of `ai_extract`                                    | GA                              |
| AI Functions REST API                                             | GA                              |
| AI Functions Unity Catalog privileges                             | GA                              |
| `ai_search`                                                       | Beta                            |
| `ai_transcribe`                                                   | Beta                            |
| AI Functions asynchronous API (batches of queries in a volume)    | Beta                            |
| AI Function tasks in jobs                                         | Beta                            |

**Three functions account for most of the use cases**:
- `ai_classify` puts a text into a list of labels, one or several
- `ai_parse_document` reads a binary document (PDF, image, Word or PowerPoint document) and returns its structure. It also extracts chart data, as JSON
- `ai_query` sends a free-form prompt to a hosted model. It serves as the general gateway when no specialized function fits.

**AI Search is the renamed vector search.**
- Vector Search has become [AI Search](https://docs.databricks.com/aws/en/ai-search/ai-search). 
- An index dedicated to full-text search can now be created without vectors or embeddings, on an endpoint optimized for storage (this option is in Beta). 
- AI Search serves as an agent's document memory: passages are stored in it, and the agent looks there for those that answer a question.

**Use case**: A purchasing department receives supplier invoices as PDFs, dropped into a volume. `ai_parse_document` reads them, then `ai_extract` or `ai_query` pulls the supplier, the date, and the amount into a table. Everything stays in SQL, governed by Unity Catalog, with the lineage of the resulting table.
- **Pros**: no OCR chain to maintain, Unity Catalog privileges and lineage, and a query the data team can review.
- **Cons**: limited regions, 500 pages and 100 MB per document, and a non-replaceable analysis model. The cost is hard to forecast on a large volume. The extraction error rate still has to be measured yourself, on a sample checked by hand, before connecting the table to accounting.

## Points of attention

**Each function has its limits, and they are listed on its page**:
- `ai_classify` requires 2 to 500 unique labels and Runtime 15.4 LTS or later. It is available neither on Databricks SQL Classic nor in every region ([`ai_classify` page](https://docs.databricks.com/aws/en/sql/language-manual/functions/ai_classify)).
- `ai_parse_document` requires Runtime 17.3 or later and limits each document to 500 pages and 100 MB. It only exists in certain regions, and its costs appear under the `AI_FUNCTIONS` product ([`ai_parse_document` page](https://docs.databricks.com/aws/en/sql/language-manual/functions/ai_parse_document)).
- Warning: the November 2026 release notes announce that, starting February 1, 2027, SQL calls to AI Functions that require Runtime 15.4 LTS will require Runtime 17.3 LTS or later. 

**Cost follows the data volume**:
- A query on ten rows makes ten model calls; the same query on ten million rows makes ten million. 
- Before running an AI Function on a whole table, try it on a sample, then read its consumption in `system.billing.usage`. 
- The warehouse that runs the query does not cap this spending.

**A non-replaceable model is a choice made for you**:
- For `ai_parse_document`, you choose neither the model nor its version, and the documentation warns: "Databricks may change the models and update the documentation". 
- The day the result changes, nothing tells you. Keep a small set of reference documents, and compare the output at regular intervals.

**When not to use it**: 
- A document flow with a stable, known format (a CSV export, a standardized XML) is better read by a classic, deterministic, and free parser. 
- An AI Function is justified when the variety of documents makes the parser impossible to maintain.

## Lab

### Classifying tickets in SQL, and the lower bound on labels

**Approach**: classify six one-line tickets, written for the example, between two labels, `urgent` and `not_urgent`. Then call the function with a single label: the [`ai_classify` page](https://docs.databricks.com/aws/en/sql/language-manual/functions/ai_classify) requires at least two unique labels, so the call must be rejected.

The SQL query:
```sql
-- 1. Classify six tickets between two labels
SELECT ticket,
       ai_classify(ticket, '["urgent", "not_urgent"]') AS label
FROM VALUES
  ('Mon mot de passe a fuité sur un forum public.'),
  ('Pouvez-vous ajouter un export PDF au tableau de bord ?'),
  ('Le site de paiement renvoie une erreur 500 depuis ce matin.'),
  ('Merci pour la formation de mardi.'),
  ('Le pipeline nocturne n''a pas tourné, les ventes d''hier manquent.'),
  ('Une coquille dans le libellé du menu Aide.')
AS t(ticket);
```

Output of query #1:

| ticket                                                           | label                                                                         |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| My password was leaked on a public forum.                        | {"error_message":null,"metadata":{"version":"2.0"},"response":["urgent"]}     |
| Could you add a PDF export to the dashboard?                     | {"error_message":null,"metadata":{"version":"2.0"},"response":["not_urgent"]} |
| The nightly pipeline did not run, so yesterday's sales are missing. | {"error_message":null,"metadata":{"version":"2.0"},"response":["urgent"]}     |
| A typo in the Help menu label.                                   | {"error_message":null,"metadata":{"version":"2.0"},"response":["not_urgent"]} |
| The payment site has returned a 500 error since this morning.    | {"error_message":null,"metadata":{"version":"2.0"},"response":["urgent"]}     |
| Thanks for Tuesday's training.                                   | {"error_message":null,"metadata":{"version":"2.0"},"response":["not_urgent"]} |

Reading the result:
- **The classification is correct**: the password leak, the payment error, and the failed pipeline are `urgent`. The feature request, the thank-you, and the typo are `not_urgent`.
- **The answer is a document**: each row contains the list of retained labels (`response`), the interface version (`2.0`), and a null error message.


The SQL query:
```sql
-- 2. Classify a ticket with a single label (expected: refusal)
SELECT ai_classify('Le site de paiement renvoie une erreur 500.', '["urgent"]');
```

Output of query #2:
```text
[AI_FUNCTION_COMPILATION_ERROR] An error occurred while compiling the AI function: INVALID_ARGUMENT: Must provide at least 2 unique labels. SQLSTATE: 42883; line 1, pos 7
```

Reading the result:
- **The lower bound is checked at compile time**: the query fails as soon as the function is compiled (`AI_FUNCTION_COMPILATION_ERROR`), with the message "Must provide at least 2 unique labels".

### Reading a PDF in SQL

**Approach**: place a one-page PDF with no personal data, named `page.pdf`, in the local `m06` folder. Here it is the page of a technical article that contains an architecture diagram and text. Copy this file into the `docs` volume, then read it with `ai_parse_document`. 
The [`ai_parse_document` page](https://docs.databricks.com/aws/en/sql/language-manual/functions/ai_parse_document) describes the structure of the response.

Copying the PDF into the volume:
```bash
# 3. Copy the PDF into the module volume
databricks fs cp page.pdf dbfs:/Volumes/dbxlab/m06/docs/page.pdf -p dbxlab
```

Output of command #3:
```console
$ databricks fs cp page.pdf dbfs:/Volumes/dbxlab/m06/docs/page.pdf -p dbxlab
page.pdf -> dbfs:/Volumes/dbxlab/m06/docs/page.pdf
```

Checking that the file is present:
```bash
# 4. Check that the file is in the volume
databricks fs ls dbfs:/Volumes/dbxlab/m06/docs/ -p dbxlab
```

Output of command #4:
```console
$ databricks fs ls dbfs:/Volumes/dbxlab/m06/docs/ -p dbxlab
page.pdf
```

The SQL query:
```sql
-- 5. Read the PDF with ai_parse_document (model chosen by Databricks)
SELECT path,
       ai_parse_document(content) AS parsed
FROM READ_FILES('/Volumes/dbxlab/m06/docs/', format => 'binaryFile');
```

Output of query #5:

| path                                   | parsed             |
| -------------------------------------- | ------------------ |
| dbfs:/Volumes/dbxlab/m06/docs/page.pdf | {"document":{...}} |

Content of the `parsed` column (excerpt):
```json
{
    "document": {
        "elements": [
            {
                "bbox": [
                    {
                        "coord": [155,302,1495,1151],
                        "page_id": 0
                    }
                ],
                "confidence": 0.9223,
                "content": "Server on-premise\nNode\nDB Engine\nCloud\nStandalone\nCommand-line\nDB Engine\nIn-process\nPython process\nDB Engine\nQUERY PROCESSING LAYER (SEC. 4)\nSQL Query → Parser → AST → Planner → Logical Plan → Physical Plan Builder → Physical Plan\nPlan Executor\nMERGETREE* FAMILY TABLE ENGINES\nInserts → Parts → Merges\nSPECIAL-PURPOSE TABLE ENGINES\nDictionary Fast lookups\nMemory RAM storage\nDistributed Data sharding\nDISTRIBUTED DATA PROCESSING\nNode 1\nReplicated MergeTree\nShard-1 replica\nNode 3\nReplicated MergeTree\nShard-2 replica\nNode 2\nReplicated MergeTree\nShard-1 replica\nNode 4\nReplicated MergeTree\nShard-2 replica\nInserts Queries\nDistributed\nKeeper\nReplication coordination\nData replication\nEXTERNAL DBMS\nData Lakes/Object stores\nPub/sub systems\nKV stores\nVIRTUAL TABLE ENGINES\nINTEGRATION LAYER (SEC. 5)\nThread pools\nCaches\nRBAC\nBackups\nMonitoring\nORTHOGONAL COMPONENTS\nUser sessions\nWire protocols\nNative, gRPC, HTTP, MySQL, PostgreSQL\nUsers\nApps\nDrivers\nJDBC / ODBC / Python / Go / ...\nSTORAGE LAYER (SEC. 3)\nACCESS LAYER",
                "description": "A system architecture diagram illustrating the query processing, storage, and access layers of a distributed database engine.",
                "id": 0,
                "type": "figure"
            },
            {
            ...
            },
            {
                "bbox": [
                    {
                        "coord": [
                            858,
                            1831,
                            1530,
                            2040
                        ],
                        "page_id": 0
                    }
                ],
                "confidence": 0.9849,
                "content": "Figure 3 illustrates four synchronous and two asynchronous\ninserts into a MergeTree*-engine table. Two merges reduced the\nnumber of active parts from initially five to two.\nCompared to LSM trees [58] and their implementation in various\ndatabases [13, 26, 56] , ClickHouse treats all parts as equal instead\nof arranging them in a hierarchy. As a result, merges are no longer\nlimited to parts in the same level. Since this also forgoes the implicit",
                "description": null,
                "id": 6,
                "type": "text"
            },
            { 
            ...
            }
        ],
        "pages": [
            {
                "id": 0,
                "image_uri": null
            }
        ]
    },
    "error_status": null,
    "metadata": {
        "file_metadata": null,
        "id": "c996fe73-b113-4753-a584-79e980d5bb5f",
        "version": "2.0"
    }
}
```

Reading the result:
- **The document is split into typed elements**: each element has a type (`figure`, `text`), its position on the page (`bbox` and `page_id`), a confidence score, and its content.
- **The diagram is read twice**: `content` gives the text extracted from the diagram, and `description` summarizes it in one generated sentence. By default, only figures receive a description, so the text element has a null `description`.
- **The analysis succeeded**: `error_status` is null, and `metadata.version` is `2.0`, the version of the output format.


# AI governance: Model Serving, Foundation Model APIs, Unity Gateway, MCP

## Overview

**Model Serving hosts the models, Unity Gateway governs them**: it serves two families of models:
- **Foundation Model APIs** give access to models hosted by Databricks, from partners or open source. They are billed per token (pay-per-token) or through provisioned throughput 
- **custom endpoints** serve a model registered in Unity Catalog, on dedicated compute

**Unity Gateway is the governance layer** ([Unity Gateway overview](https://docs.databricks.com/aws/en/ai-gateway/)):
- Model services and MCP services are securable Unity Catalog objects there. 
- An agent is governed through them: it is registered as a model, and its tools are MCP services, functions, and connections. 
- On these objects, Unity Gateway provides:
    - access control through Unity Catalog privileges
    - rate limits
    - traffic distribution across several models, with failover
    - budgets, with thresholds and per-user caps
    - service policies (guardrails), which filter requests and responses
    - logging of requests and responses in Unity Catalog Delta tables (inference tables)

The following table gives part of the statuses as of late November 2026:

| Item                                                                        | Status as of late November 2026 |
| --------------------------------------------------------------------------- | -------------------------- |
| Unity Gateway                                                               | GA                              |
| Model services API                                                          | GA                              |
| calls from consumer users (consumer access)                                 | GA                              |
| service policies, including external ones and those with request tags      | Beta                            |
| agent services                                                              | Beta                            |
| Skills API                                                                  | Beta                            |
| workspace-level managed MCP servers, including Unity Catalog functions      | Public Preview                  |

**A model service is a Unity Catalog object** ([model services documentation](https://docs.databricks.com/aws/en/ai-gateway/model-services)):
- It is created in a schema through the `/api/2.1/unity-catalog/model-services` API. 
- It holds its destinations, including an optional fallback destination, and its rate limits. 
- It is called by its full name `catalog.schema.name`, on the path `/ai-gateway/mlflow/v1/chat/completions`, compatible with the OpenAI chat API.

**Rate limits are set per service and per caller** ([rate limits documentation](https://docs.databricks.com/aws/en/ai-gateway/rate-limits)):
- By default, no limit is configured
- The service limit is a global cap: once it is reached, all requests are blocked
- The `User (Default)` limit applies to each user. A custom limit, for a user, a service principal, or a group, overrides it
- When the same caller has both a request limit and a token limit, the more restrictive one applies
- An MCP service accepts only per-minute request limits
- Exceeding a limit returns HTTP error 429

**MCP makes a Unity Catalog function usable by an agent** ([managed MCP servers documentation](https://docs.databricks.com/aws/en/generative-ai/mcp/managed-mcp)):
- A SQL function becomes a tool, exposed through the managed endpoint `/api/2.0/mcp/functions/{catalog}/{schema}/{function_name}`. 
- The call is subject to the caller's privileges on the function.

**Use case**: Three applications call the same partner model: an internal assistant, a ticket summarization tool, and an analysis agent. Unity Gateway gives them a common model service, with a per-user rate limit, a possible cutoff without deletion, and request logging. The day the model is retired, only the service's destination changes. 
- **Pros**: a single control point, Unity Catalog privileges already known, and a model change invisible to callers.
- **Cons**: service policies and agent services in Beta, and workspace-level MCP servers in Public Preview, outside Unity Gateway governance.

## Points of attention

**A hosted model has a retirement date**:
- When a model is deprecated, Databricks announces its retirement date 30 or 90 days in advance. 
- At retirement, the model is removed from the product, and the workloads that use it stop working, unless its calls are redirected to a replacement model. 
- An application that hardcodes the name of a pay-per-token endpoint breaks that day. 
- A model service, called by its Unity Catalog name, lets you change the destination without touching callers.

**The creator of a custom endpoint is fixed**:
- It cannot be changed after creation. 
- If they leave the workspace, updates fail with `PERMISSION_DENIED`, and the endpoint must be deleted and recreated. 
- So create production endpoints under a team service principal, never under a personal account.

**Scale-to-zero is not recommended in production**: Capacity is not guaranteed once the endpoint is scaled to zero, and resuming adds a cold start.

**Guardrails remain in Beta**: Service policies, which filter a model's requests and responses, are in Beta, as are their external variants (third-party providers) and the use of request tags.

**Workspace-level managed MCP servers bypass Unity Gateway**:
- The documentation states it: "Calls bypass Unity Gateway, so they don't appear in its tracing tables or support MCP-level grants, policies, or guardrails". 
- An administrator must also enable them on the workspace's Previews page. 
- For a new integration, Databricks recommends the `system.ai` MCP servers, governed by Unity Gateway, when they cover the need.

**Privileges are granted on the function**:
- An agent that calls an MCP tool needs `USE CATALOG`, `USE SCHEMA`, and `EXECUTE` on the function. 
- These three privileges are enough: the service principal gets the response without any privilege on the table read by the function. 
- A tool's data scope is therefore that of the function, and it is the function's code that must be reviewed.


## Lab

### Have the retired models disappeared?

**Approach**: list the workspace's pay-per-token endpoints whose name starts with `databricks-`, then look for the Gemini models among them. The [retired models page](https://docs.databricks.com/aws/en/machine-learning/retired-models-policy) gives their status as of late November 2026:
- Gemini 2.5 Flash is retired, with no redirect
- Gemini 3.6 Flash is retired, and its calls are redirected to Gemini 3.8 Flash, at the same price.

Finally, choose the model for the next Labs.

The list of pay-per-token endpoints:
```bash
# 1. List the workspace's pay-per-token endpoints (prefix databricks-)
databricks serving-endpoints list -p dbxlab -o json \
  | jq -r '.[].name' | grep '^databricks-' | sort
```

Output of command #1:
```console
$ databricks serving-endpoints list -p dbxlab -o json \
>   | jq -r '.[].name' | grep '^databricks-' | sort
…
databricks-claude-sonnet-5-5
databricks-gemini-3-1-flash-lite
databricks-gemini-3-5-flash
databricks-gemini-3-6-flash
databricks-gemini-3-7-flash
databricks-gemini-3-8-flash
databricks-gemini-4-argon
databricks-gemma-3-12b
databricks-gpt-5
…
databricks-gpt-5-mini
databricks-gpt-5-nano
…
```

Searching for the Gemini 2.5 and Gemini 3.6 endpoints:
```bash
# 2. Search for the Gemini 2.5 and Gemini 3.6 endpoints
databricks serving-endpoints list -p dbxlab -o json \
  | jq -r '.[].name' | grep -Ei 'gemini-2-5|gemini-3-6' | sort
```

Output of command #2:
```console
$ databricks serving-endpoints list -p dbxlab -o json \
>   | jq -r '.[].name' | grep -Ei 'gemini-2-5|gemini-3-6' | sort
databricks-gemini-3-6-flash
```

Reading the result:
- **Gemini 2.5 Flash has disappeared**: list #1 no longer contains any Gemini 2 endpoint. The retirement policy says so: a retired model "is removed from the product". Command #2 confirms it: it returns only the Gemini 3.6 Flash endpoint.
- **Gemini 3.6 Flash is retired, but its endpoint is still listed** at the time of execution, on November 27, 2026. Its calls are redirected to Gemini 3.8 Flash: the endpoint name outlives the model, and a caller receives another model's responses without changing code.
- **An announced retirement does not show in the list**: `databricks-gpt-5`, `databricks-gpt-5-mini`, and `databricks-gpt-5-nano` are present, even though their retirement is announced for December 11, 2026. Calls to GPT-5 nano will not be redirected.

The next Labs use Gemini 3.1 Flash Lite, which is absent from the retired models page. Two variables designate it: its endpoint name, for SQL queries, and its model name in `system.ai`, for Unity Gateway.

The commands:
```bash
# 3. Define the model endpoint for SQL queries
export DBXLAB_PPT_ENDPOINT=databricks-gemini-3-1-flash-lite

# 4. Define the model name for Unity Gateway (system.ai.<name>)
export DBXLAB_PPT_MODEL=gemini-3-1-flash-lite
```

### The same model, called in SQL and over REST

**Approach**: ask the same question of the same hosted model through two gateways. First `ai_query` on the warehouse, with the endpoint name (`DBXLAB_PPT_ENDPOINT`). Then the Unity Gateway chat route, with the model name in `system.ai` (`DBXLAB_PPT_MODEL`).

The SQL query:
```sql
-- 5. Query the model with ai_query, by its endpoint name (value of DBXLAB_PPT_ENDPOINT)
SELECT ai_query('databricks-gemini-3-1-flash-lite', 'Answer in five words: what is a lakehouse?') AS answer;
```

Output of query #5:

| answer                              |
| ----------------------------------- |
| Combines data lakes and warehouses. |

The commands:
```bash
# 6. Get a user OAuth token (valid for one hour, reused in the following Labs)
USER_TOKEN=$(databricks auth token -p dbxlab | jq -r .access_token)

# 7. Query the model through the Unity Gateway chat route, by its system.ai name
curl -s "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
  -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
  -d '{"model": "system.ai.'"$DBXLAB_PPT_MODEL"'",
       "messages": [{"role": "user", "content": "Answer in five words: what is a lakehouse?"}],
       "max_tokens": 256}' | jq '{model, answer: .choices[0].message.content, usage}'
```

Output of command #7:
```console
$ curl -s "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
>   -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
>   -d '{"model": "system.ai.'"$DBXLAB_PPT_MODEL"'",
>        "messages": [{"role": "user", "content": "Answer in five words: what is a lakehouse?"}],
>        "max_tokens": 256}' | jq '{model, answer: .choices[0].message.content, usage}'
{
  "model": "system.ai.gemini-3-1-flash-lite",
  "answer": [
    {
      "type": "text",
      "text": "Data lake plus data warehouse.",
      "thoughtSignature": "AY89a18zFdWOu73wKzpsENYSIiY189QKrAlrmkPLy6vFKUu3ivfjKcQnziReRss09ghhS8AVhSct//N+m3XcmAXaR0j6JFjqWFSKocRFl0ajkurAzN5yRtGaQzDCTDBj/FxNLUxPeWOSW7YSR1cG2X1faOjQR4eMgFtrY6Zy0tzPnyvLAo/y3/Po97cNhtdN6HwtoCvnDM4ArnVyK4LtZt72w1y0FM2xfON15tejJ17AMsR95lHeEKuRl41nAr7k5SbFiGHpDsiawMbPx3gnyGAL/5D8+ybFW27go/sDksSnf06inc8kQaJ/yL/swjRESyt44fDaLGygAWoArmKkZWzKygNd8oddJk44Ytt5BzrsmfiVKcDQuoXdENj05y11uzWMbgxq0r/TFjqWXK0KpszRVn6QTtzWHeL3jMs5aFcTOMTkrPwgK8uT4gKSgVFcE51rHNzGaTBDi5fgTc/wFCCoOJXC9PBhRGziIMOtycX7VI4YHpVT/x25dcvIeYb652eJIZJHiACQTiKdvvJD8+AD470tABGNlmUGxlLC4xom4ixwmOenBKSZuN+6vbLa+qN+vp0OTYVxHnCIhnXBg+hg6DmSyDycbQmdw9R/WEouZZCwuxw3feBUqjOK9Ap09AhdKr8PHkXN5+5+n1bA/tQUwuQVPB6sMyzXFshyHvpGcNG3wjXRfYhvaUc4LPy02Vb/v05/wOCc+08nhpL8zk/VBZyFN3NsJ3A6ZeC1Tp+PgNCM+zzgV4denPQC+Lgk7ToR6HotyQsPwM9coApTwOc4/Yd56QnHMbogu6UdrGiG9w=="
    }
  ],
  "usage": {
    "prompt_tokens": 11,
    "completion_tokens": 6,
    "total_tokens": 149,
    "reasoning_tokens": 132
  }
}
```

Reading the result:
- **One model, two names**: SQL calls it by its endpoint, `databricks-gemini-3-1-flash-lite`, and Unity Gateway calls it by its Unity Catalog name, `system.ai.gemini-3-1-flash-lite`.
- **Two different answers to the same question**: "Combines data lakes and warehouses." in SQL, "Data lake plus data warehouse." over REST. A generative model does not necessarily return the same answer twice: a test that compares exact strings will fail.
- **The REST answer is not a simple string**: `content` is an array of elements, and the text element carries a `thoughtSignature` field specific to Gemini. A client that expects a string must account for it.
- **The visible answer is only a small part of the work**: `usage` counts 6 response tokens and 132 reasoning tokens, out of 149 in total.

### A rate limit that returns 429

**Approach**: create the `chat` model service in `dbxlab.m06`, through the model services API. The service has a pay-per-token destination, the model chosen in the previous Lab, and a limit of one request per minute per user. 
The `RATE_LIMIT_KEY_USER_DEFAULT` key targets each user, without writing an address into the command. 
Then call the service twice in a row: the first call should respond, and the second should receive the `429 Too Many Requests` error.

The commands:
```bash
# 8. Prepare the request body: a pay-per-token destination and one request per minute per user
BODY=$(jq -n --arg m "models/system.ai.$DBXLAB_PPT_ENDPOINT" '{config: {
  routing: {destinations: [{
    name: "ppt",                                                        # destination label
    destination_type: "DESTINATION_TYPE_PAY_PER_TOKEN_FOUNDATION_MODEL",
    pay_per_token_config: {model: $m}}]},                               # chosen model
  rate_limits: [{
    key: "RATE_LIMIT_KEY_USER_DEFAULT",                                 # applies to each user
    renewal_period: "RATE_LIMIT_RENEWAL_PERIOD_MINUTE",                 # 1-minute window
    requests: 1}]}}')

# 9. Create the model service dbxlab.m06.chat
databricks api post "/api/2.1/unity-catalog/model-services?parent=schemas/dbxlab.m06&model_service_id=chat" \
  -p dbxlab --json "$BODY"
```

Output of command #9:
```console
$ databricks api post "/api/2.1/unity-catalog/model-services?parent=schemas/dbxlab.m06&model_service_id=chat" \
>   -p dbxlab --json "$BODY"
{
  "name": "model-services/dbxlab.m06.chat",
  "effective_owner": "lab.admin@dbxlab.fr",
  "id": "7c18690b-f5ad-4952-a6c9-10fb6a977851",
  "securable_type": "MODEL_SERVICE",
  "metastore_id": "f1111111-xxxx-xxxx-xxxx-111111111111",
  "create_time": "2026-11-27T15:56:08.862Z",
  "created_by": "lab.admin@dbxlab.fr",
  "update_time": "2026-11-27T15:56:08.862Z",
  "updated_by": "lab.admin@dbxlab.fr",
  "config": {
    "rate_limits": [
      {
        "key": "RATE_LIMIT_KEY_USER_DEFAULT",
        "renewal_period": "RATE_LIMIT_RENEWAL_PERIOD_MINUTE",
        "requests": "1"
      }
    ],
    "routing": {
      "destinations": [
        {
          "name": "ppt",
          "destination_type": "DESTINATION_TYPE_PAY_PER_TOKEN_FOUNDATION_MODEL",
          "pay_per_token_config": {
            "model": "models/system.ai.databricks-gemini-3-1-flash-lite"
          },
          "is_deleted": false
        }
      ]
    }
  },
  "etag": "CAESCAAAAaIduKEe",
  "supported_api_types": [
    "mlflow/v1/chat/completions",
    "gemini/v1/generateContent",
    "gemini/v1/streamGenerateContent",
    "cursor/v1/chat/completions",
    "mlflow/v1/responses"
  ],
  "capabilities": {
    "function_calling": true,
    "image_input": true,
    "reasoning": false
  }
}
```

Reading the result:
- **The service is a Unity Catalog object**: `securable_type` is `MODEL_SERVICE`, and the effective owner is the administrator who created it.
- **The limit is recorded**: one request (`"requests": "1"`) per one-minute window, for each user.
- **One service, several call formats**: `supported_api_types` lists the chat route used here, the Responses API, Gemini's native routes, and a route for Cursor.
- **The displayed capabilities should be checked**: `capabilities` shows `"reasoning": false`, whereas the previous Lab counted 132 reasoning tokens for this model.

The next command calls the service twice within the same minute. It reuses the `USER_TOKEN` token from command #6, valid for one hour.

The commands:
```bash
# 10. Call the service twice within the same minute (expected: HTTP 200, then HTTP 429)
for i in 1 2; do
  curl -s -o /dev/null -w "call $i: HTTP %{http_code}\n" "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
    -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
    -d '{"model": "dbxlab.m06.chat", "messages": [{"role": "user", "content": "Say ok."}], "max_tokens": 16}'
done
```

Output of command #10, first call:
```console
$ curl -s -o /dev/null -w "call $i: HTTP %{http_code}\n" "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
>     -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
>     -d '{"model": "dbxlab.m06.chat", "messages": [{"role": "user", "content": "Say ok."}], "max_tokens": 16}'
call 1: HTTP 200
```

Output of command #10, second call:
```console
$ curl -s -o /dev/null -w "call $i: HTTP %{http_code}\n" "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
>     -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
>     -d '{"model": "dbxlab.m06.chat", "messages": [{"role": "user", "content": "Say ok."}], "max_tokens": 16}'
call 2: HTTP 429
```

Reading the result:
- **The limit applies from the second call**: the first call gets HTTP 200, the second gets HTTP 429 within the same minute.
- **The 429 must be handled by the caller**: the documentation recommends retrying with increasing delays (exponential backoff).

### Cutting off a service without deleting it

**Approach**: set the limit of the `chat` service to `requests: 0`, a value that denies all requests according to the [API reference](https://docs.databricks.com/api/ai-gateway/v1/model-service) ("Set to `0` to deny all requests"). The parameter `update_mask=config.rate_limits` changes only the limits, without touching the destinations. Then call the service, and delete it.

The rate limit set to 0:
```bash
# 11. Set the limit to 0 requests per minute for each user (0 denies all requests)
databricks api patch "/api/2.1/unity-catalog/model-services/dbxlab.m06.chat?update_mask=config.rate_limits" -p dbxlab \
  --json '{"config": {"rate_limits": [{"key": "RATE_LIMIT_KEY_USER_DEFAULT",
    "renewal_period": "RATE_LIMIT_RENEWAL_PERIOD_MINUTE", "requests": 0}]}}'
```

Output of command #11:
```console
$ databricks api patch "/api/2.1/unity-catalog/model-services/dbxlab.m06.chat?update_mask=config.rate_limits" -p dbxlab \
>   --json '{"config": {"rate_limits": [{"key": "RATE_LIMIT_KEY_USER_DEFAULT",
>     "renewal_period": "RATE_LIMIT_RENEWAL_PERIOD_MINUTE", "requests": 0}]}}'
{
  "name": "model-services/dbxlab.m06.chat",
  …
  "create_time": "2026-11-27T15:56:08.862Z",
  "created_by": "lab.admin@dbxlab.fr",
  "update_time": "2026-11-27T16:04:49.364Z",
  …
  "config": {
    "rate_limits": [
      {
        "key": "RATE_LIMIT_KEY_USER_DEFAULT",
        "renewal_period": "RATE_LIMIT_RENEWAL_PERIOD_MINUTE",
        "requests": "0"
      }
    ],
    "routing": {
      "destinations": [
        {
          "name": "ppt",
          "destination_type": "DESTINATION_TYPE_PAY_PER_TOKEN_FOUNDATION_MODEL",
          "pay_per_token_config": {
            "model": "models/system.ai.databricks-gemini-3-1-flash-lite"
          },
          "is_deleted": false
        }
      ]
    }
  },
…
}
```

Calling the service:
```bash
# 12. Call the service (expected: refusal)
curl -s -w "\nHTTP %{http_code}\n" "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
  -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
  -d '{"model": "dbxlab.m06.chat", "messages": [{"role": "user", "content": "Say ok."}], "max_tokens": 16}'
```

Output of command #12:
```console
$ curl -s -w "\nHTTP %{http_code}\n" "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
>   -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
>   -d '{"model": "dbxlab.m06.chat", "messages": [{"role": "user", "content": "Say ok."}], "max_tokens": 16}'
{"error_code":"PERMISSION_DENIED","message":"This user's rate limit is set to 0."}
HTTP 403
```

Deleting the service:
```bash
# 13. Delete the service
databricks api delete "/api/2.1/unity-catalog/model-services/dbxlab.m06.chat" -p dbxlab
```

Output of command #13:
```console
$ databricks api delete "/api/2.1/unity-catalog/model-services/dbxlab.m06.chat" -p dbxlab
{}
```

Reading the result:
- **Only the limit changed**: `requests` is `"0"`, the `ppt` destination is intact, and `update_time` has advanced.
- **The refusal is not a 429**: the call receives HTTP 403, `PERMISSION_DENIED`, with the message "This user's rate limit is set to 0.". A client that handles only 429 as a rate refusal will read this 403 as a privileges problem.
- **The service is managed like a table**: it has an owner (`effective_owner`) and is deleted through the API, which command #13 confirms with an empty response. 

### A Unity Catalog function turned into an MCP tool

**Approach**: copy the TPC-H orders table (`samples.tpch.orders`) into `dbxlab.m06.orders`, then create an SQL function that returns the status of an order. A Python script then calls this function as a tool, through the managed MCP endpoint. The script reads the tool's schema to find the argument name, rather than assuming it. 


The SQL queries:
```sql
-- 14. Copy the TPC-H orders table into the module schema
CREATE OR REPLACE TABLE dbxlab.m06.orders AS SELECT * FROM samples.tpch.orders;

-- 15. Create the order_status function (its comment can become the tool's description)
CREATE OR REPLACE FUNCTION dbxlab.m06.order_status(order_key BIGINT)
RETURNS STRING
COMMENT 'Status of a TPC-H order'
RETURN (SELECT first(o_orderstatus) FROM dbxlab.m06.orders WHERE o_orderkey = order_key);

-- 16. Call the function directly, for reference
SELECT dbxlab.m06.order_status(1) AS status;
```

Output of query #16:

| status |
| ------ |
| O      |

Content of the `uc_function_mcp.py` file:
```python
# uc_function_mcp.py: call a Unity Catalog function through the managed MCP endpoint
import asyncio, json, os, sys
from databricks.sdk import WorkspaceClient
from mcp import ClientSession, MCPError
from mcp.client.streamable_http import streamable_http_client   # mcp >= 2: replaces streamablehttp_client
import httpx2                                                # HTTP client used by mcp >= 2

AS_SP = "--sp" in sys.argv                                   # run as dbxlab-m06-sp
w = (WorkspaceClient(host=os.environ["DBXLAB_WORKSPACE_URL"], client_id=os.environ["SP_CLIENT_APP_ID"],
                     client_secret=os.environ["SP_CLIENT_SECRET"]) if AS_SP
     else WorkspaceClient(profile="dbxlab"))                 # user's OAuth profile
URL = f"{w.config.host}/api/2.0/mcp/functions/dbxlab/m06/order_status"   # managed endpoint

async def main():
    headers = w.config.authenticate()                        # Authorization header, never displayed
    timeout = httpx2.Timeout(30, read=300)                   # long read for the SSE stream
    async with httpx2.AsyncClient(headers=headers, timeout=timeout) as http, \
               streamable_http_client(URL, http_client=http) as (read, write):
        async with ClientSession(read, write) as s:
            await s.initialize()
            try:                                             # mcp >= 2: a JSON-RPC error raises MCPError
                tools = (await s.list_tools()).tools
                for t in tools:                              # name, description, and argument schema
                    print(t.name, "|", t.description, "|", json.dumps(t.input_schema.get("properties", {})))
                if not tools:
                    print("no tool listed"); return
                schema = tools[0].input_schema
                arg = schema.get("required", list(schema["properties"]))[0]
                r = await s.call_tool(tools[0].name, {arg: 1})   # order key 1 exists in TPC-H
                print("is_error:", r.is_error, "|", r.content[0].text[:500])
            except MCPError as e:                            # e.g. the SP without privileges: function not found
                print("is_error:", True, "|", e.message[:500])

asyncio.run(main())
```

The command:
```bash
# 17. Run the script with the user's profile
uv run --with mcp --with databricks-sdk python uc_function_mcp.py
```

Output of command #17:
```console
$ uv run --with mcp --with databricks-sdk python uc_function_mcp.py
dbxlab__m06__order_status | Status of a TPC-H order | {"order_key": {"type": "number"}}
is_error: False | {"is_truncated":false,"columns":["output"],"rows":[["O"]]}
```

Reading the result:
- **The function becomes a tool with no extra code**: the tool is named `dbxlab__m06__order_status` (catalog, schema, and function separated by `__`). Its argument `order_key` is announced as `number`, whereas the function declares it as `BIGINT`.
- **The tool returns a table**: the response is a JSON document with columns (`columns`) and rows (`rows`). It gives `O`, like the direct call in query #16.
- **The tool's description still needs checking**: the output does not show it, so it does not tell us whether the description reuses the function's `COMMENT`.

### Without privileges, no tool

**Approach**: rerun the same script as `dbxlab-m06-sp` (option `--sp`). The service principal has no privileges yet in the `dbxlab` catalog. Then give it `USE CATALOG`, `USE SCHEMA`, and `EXECUTE` on the function, but no privilege on the table `dbxlab.m06.orders`, then rerun the script.

The command:
```bash
# 18. Run the script as the service principal, with no privilege on the function (expected: refusal)
uv run --with mcp --with databricks-sdk python uc_function_mcp.py --sp
```

Output of command #18:
```console
$ uv run --with mcp --with databricks-sdk python uc_function_mcp.py --sp
is_error: True | BAD_REQUEST: Function 'dbxlab.m06.order_status' not found
```

In the following queries, replace `<SP_CLIENT_APP_ID>` with the value of the `SP_CLIENT_APP_ID` variable, defined in the initialization Lab.

The SQL queries:
```sql
-- 19. Give the service principal the USE CATALOG privilege on the dbxlab catalog
GRANT USE CATALOG ON CATALOG dbxlab TO `<SP_CLIENT_APP_ID>`;

-- 20. Give the service principal the USE SCHEMA privilege on the dbxlab.m06 schema
GRANT USE SCHEMA ON SCHEMA dbxlab.m06 TO `<SP_CLIENT_APP_ID>`;

-- 21. Give the service principal the EXECUTE privilege on the order_status function
GRANT EXECUTE ON FUNCTION dbxlab.m06.order_status TO `<SP_CLIENT_APP_ID>`;
```

The command:
```bash
# 22. Run the script as the service principal, with the three privileges (expected: the same response as command #17)
uv run --with mcp --with databricks-sdk python uc_function_mcp.py --sp
```

Output of command #22:
```console
$ uv run --with mcp --with databricks-sdk python uc_function_mcp.py --sp
dbxlab__m06__order_status | Status of a TPC-H order | {"order_key": {"type": "number"}}
is_error: False | {"is_truncated":false,"columns":["output"],"rows":[["O"]]}
```

Reading the result:
- **Without privileges, the function is not found**: the first call fails with `BAD_REQUEST: Function 'dbxlab.m06.order_status' not found`, not with a privilege refusal. The message does not distinguish a missing object from a forbidden one.
- **Three privileges are enough, with no privilege on the table**: after queries #19 to #21, the service principal gets `O`, the same response as command #17, without `SELECT` on `dbxlab.m06.orders`.

# Agent orchestration: Agent Bricks, DurableAgentServer, Databricks Sandbox, Omnigent

## Overview

**Agent Bricks is Databricks' agent development platform**: ([Agent Bricks overview](https://docs.databricks.com/aws/en/generative-ai/agent-bricks/))
- The documentation describes it as "the Databricks agent developer platform". 
- It brings together:
    - execution: Agent Runtime, which hosts the agents, AgentKit, which makes their execution durable, and Databricks Sandbox
    - context: agent memory and sessions, MCP servers, and AI Search
    - the models, called through Unity Gateway
    - observability, through MLflow traces
    - governance, through Unity Gateway

**The Agent Bricks CLI creates, runs, and deploys an agent**: ([Agent Bricks CLI documentation](https://docs.databricks.com/aws/en/agents/custom-agents/agent-bricks-cli))
- It is in Beta and requires no activation in the workspace. 
- Three commands cover the lifecycle:
    - `agentbricks init` creates the project, or prepares the migration of an existing agent with `--existing`
    - `agentbricks dev` runs the agent locally, with a chat interface
    - `agentbricks deploy` deploys it to Agent Runtime

> [!Note]
> The CLI offers two project templates, selected with `--framework`: `langgraph` for LangGraph and `openai` for OpenAI Agents SDK. 
> For an agent with no code that answers questions about data, Databricks recommends Genie Agents.

**DurableAgentServer serves an agent that must survive an interruption**: ([DurableAgentServer documentation](https://docs.databricks.com/aws/en/agents/deploy/agent-server)). 
- It is AgentKit's agent server, provided by the `databricks-agentbricks` package. 
- The developer writes an asynchronous handler, decorated with `@app.invoke`. 
- The same handler responds in three ways, on `/api/invocations`:
    - waiting for the result (default mode)
    - streaming, through Server-Sent Events
    - in the background, with a URL to track the status of the invocation

Three mechanisms make the execution durable:

| Mechanism     | What it does                                                                                 | Locally (`agentbricks dev`)         |
| ------------- | -------------------------------------------------------------------------------------------- | ----------------------------------- |
| Runtime Store | stores the request, state, heartbeats, events, and result of each invocation                 | in memory, lost with the process    |
| Sessions      | runs the invocations of the same session one by one, in order                                | identical                           |
| Idempotence   | the `id` sent by the client is a key: same send, same invocation                             | identical                           |

> [!Note]
> Once the agent is deployed, the Runtime Store lives in a Lakebase database managed by Databricks, created for each deployment. It cannot be replaced by a team's own Lakebase project. 
> The documentation recommends DurableAgentServer for any new agent.
> The two previous servers, MLflow's `AgentServer` and `LongRunningAgentServer`, are classified as legacy ([legacy agent offerings page](https://docs.databricks.com/aws/en/agents/legacy)).

**Databricks Sandbox gives an agent a machine to run its code**: ([Databricks Sandbox documentation](https://docs.databricks.com/aws/en/compute/serverless/sandbox))
- It is an isolated serverless Linux machine, where an agent writes and runs code, installs packages, and modifies files. 
- An administrator enables it through the "Databricks Sandbox" preview on the Previews page, in supported regions. 
- Its characteristics:

| Characteristic   | Value                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------- |
| Size              | 4 vCPUs and 8 GB of RAM, not modifiable                                                   |
| Persistent storage | `/home/sandbox-agent`, up to 100 GB, kept between a stop and a restart                   |
| Lost storage      | 10 GB at most outside the home directory, erased on stop                                  |
| Duration          | 24 hours at most after each start, even when idle auto-stop is disabled                  |
| Quotas            | 200 active sandboxes per user (800 in total), 400 per workspace (2,000 in total)          |


An agent or a developer accesses it in four ways:
- as an agent tool, through the managed service `system.ai.sandbox`, in Beta ([code execution tools documentation](https://docs.databricks.com/aws/en/agents/custom-agents/code-interpreter-tools));
- through the Python SDK, the recommended route from code
- through the CLI: `databricks sandbox create`, `register`, and `ssh`
- from Omnigent, which can use it as a host machine.

A sandbox created by the SDK is not reachable over SSH ([Databricks Sandbox quickstart](https://docs.databricks.com/aws/en/compute/serverless/sandbox-quickstart)). Workspace files and Unity Catalog volumes are mounted into it as local directories, under `/Workspace` and `/Volumes/<catalog>/<schema>/<volume>`. Access uses the privileges of the sandbox's creator, or of the calling user when the agent goes through the Agent Bricks tool.

**Omnigent federates several code agents**: ([Omnigent on Databricks documentation](https://docs.databricks.com/aws/en/omnigent/))
- Omnigent on Databricks is the managed version, in Beta, of an open-source meta-harness project: "a common layer over Claude Code, Codex, Cursor, Pi, and the agents you write yourself". 
- The [project repository](https://github.com/omnigent-ai/omnigent), under the Apache 2.0 license, displays "Status: alpha". 
- An agent fits in a short YAML file, and the `harness` line of the `executor` block chooses the engine that runs it (for example `claude-sdk`, `codex`, `cursor`, or `pi`).

The following table gives some statuses as of late November 2026:

| Item                                  | Status as of late November 2026 |
| ------------------------------------- | -------------------------- |
| Agent Bricks CLI                      | Beta                            |
| Databricks Sandbox                    | Beta                            |
| agent tool `system.ai.sandbox`        | Beta                            |
| Omnigent on Databricks                | Beta                            |
| open-source Omnigent project          | Alpha                           |
| Knowledge Assistant, Supervisor Agent | Legacy                          |

**Use case**: An analyst asks an agent for a cohort study. The agent writes the code, runs it, waits for the result, and comments on it. DurableAgentServer moves the invocation to the background and lets the client resume tracking after a disconnection. If the client resends the same request, the `id` prevents a duplicate. The Sandbox runs the agent's code, on Unity Catalog volumes mounted as local directories.
- **Pros**: the state of invocations is managed by Databricks once the agent is deployed, the execution machine is ready without an image to maintain, and the data is read with the analyst's Unity Catalog privileges.
- **Cons**: the CLI and the Sandbox are in Beta, and the Sandbox's pricing is unknown. Recovery has no cap and does not protect against an error by the agent. The Sandbox's network egress is not restricted, and the code runs with the analyst's privileges. Agent offerings change quickly: Knowledge Assistant and Supervisor Agent have moved to legacy.

## Points of attention

**GA products become legacy**:
- Knowledge Assistant and Supervisor Agent, though GA, have moved to legacy. 
- The documentation says "Don't use them for new agents" and points to Genie Agents or the Agent Bricks CLI ([legacy agent offerings page](https://docs.databricks.com/aws/en/agents/legacy)). 
- It does not say that creation is blocked, and the CLI keeps the `create-knowledge-assistant` command. 

**"Durable" only covers process interruption**: The DurableAgentServer page itself describes the limits of recovery ([DurableAgentServer documentation](https://docs.databricks.com/aws/en/agents/deploy/agent-server)).
- without an `@app.recover` handler, automatic recovery is disabled
- an exception raised by the handler makes the invocation fail, with no retry. A failed invocation stays failed under its `id`: a retry requires a new `id` 
- recovery attempts are not capped. The handler must read `context.attempt` and raise an error to stop 
- a recovery may run the same code several times: external calls must be idempotent
- an invocation that acts on behalf of the calling user cannot be recovered (error `MCP_USER_AUTH_RECOVERY_UNSUPPORTED`)


**The Sandbox acts with your privileges, and its network egress is open**, but the documentation is inconsistent:
- the overview page is clear: "There are no restrictions on network egress from a sandbox, and egress is not configurable" ([Databricks Sandbox documentation](https://docs.databricks.com/aws/en/compute/serverless/sandbox#networking))
- the `system.ai.sandbox` tool page is more cautious: "Network access from the sandbox isn't guaranteed and can depend on your workspace configuration" ([code execution tools documentation](https://docs.databricks.com/aws/en/agents/custom-agents/code-interpreter-tools#run-code-with-the-sandbox-mcp))
- the Omnigent page advises against the Sandbox in a workspace where serverless egress control is enabled ([Omnigent on Databricks documentation](https://docs.databricks.com/aws/en/omnigent/#limitations))

**Omnigent on Windows isolates nothing.** 
- On Windows, "agents run without file system or network isolation". 
- A host machine registered by the user is only available while it is powered on and the `omni host` process is running. 
- The managed service has other limits ([Omnigent on Databricks documentation](https://docs.databricks.com/aws/en/omnigent/)):
    - policies are written in CEL: custom Python policies are not supported
    - a Databricks Sandbox host machine does not accept your own model API keys


# MLOps: MLflow 3, Feature Store, LLM judges

## Overview

**MLflow on Databricks stores traces, evaluations, and prompts in Unity Catalog**: ([MLflow for agents overview](https://docs.databricks.com/aws/en/mlflow3/genai/)). 
- The documentation states: "your traces, evaluations, and prompts live in Unity Catalog alongside the rest of your data". 
- A **trace** is the record of an agent call. 
- Each step (a model call, a tool call, a search) becomes a span there, with its inputs, outputs, and duration.

**A trace stored in Unity Catalog is a table row**: ([documentation on storing traces in Unity Catalog](https://docs.databricks.com/aws/en/mlflow3/genai/tracing/trace-unity-catalog))
- An experiment linked to a Unity Catalog location writes to four Delta tables, named with a prefix of your choice: `<prefix>_otel_spans`, `<prefix>_otel_logs`, `<prefix>_otel_metrics`, and `<prefix>_otel_annotations`. 
- They are queried in SQL, through a warehouse. 
- Databricks recommends this storage "for new and production workloads".

**A Feature View declares a feature instead of computing it**: ([Feature Store overview](https://docs.databricks.com/aws/en/machine-learning/feature-store/))
- The Feature Store keeps the feature registry in Unity Catalog. 
- It tracks the lineage between a model and the features of its training, and builds training sets through point-in-time joins (at the moment of each label). Its components:
    - Feature Views, recommended by Databricks for new use cases
    - the online store, "Powered by Databricks Lakebase", which serves features to applications and models in real time
    - the Workspace Feature Store, deprecated, reserved for workspaces without Unity Catalog

> [!Note]
> A Feature View is declared with `create_feature`. The function takes a source (for example a Delta table), an entity (the key columns), a time column, and a computation, for example an aggregation over a sliding window. It validates the feature and registers it in Unity Catalog in a single step.

**An LLM judge is a model that scores a response**, and MLflow 3 provides two families:
- built-in judges, such as `Guidelines`, apply criteria written in natural language. They return a `yes` or `no` verdict, with a justification ([Guidelines judge documentation](https://docs.databricks.com/aws/en/mlflow3/genai/eval-monitor/concepts/judges/guidelines));
- custom judges are created with `make_judge`, with instructions that cite `{{ inputs }}`, `{{ outputs }}`, `{{ expectations }}`, or `{{ trace }}`, and a verdict type. A judge that cites `{{ trace }}` analyzes the whole trace and requires an explicit model ([custom judges documentation](https://docs.databricks.com/aws/en/mlflow3/genai/eval-monitor/custom-judge/create-custom-judge)).

The following table gives some statuses as of late November 2026:

| Item                                               | Status as of late November 2026 |
| -------------------------------------------------- | -------------------------- |
| MLflow trace storage in Unity Catalog              | GA                              |
| custom trace views            | GA                              |
| unified trace table          | Beta                            |
| managed warehouse for MLflow   | Beta                            |
| Feature Views                                      | GA                              |

**Use case**: An agent is in production and monitored every night. A `Guidelines` judge checks the language and tone of all of the previous day's responses. A judge created with `make_judge` checks accuracy on a sample whose correct answers are known. The features that feed the agent, such as the amount spent per customer over seven days, come from Feature Views.
- **Pros**: traces queryable in SQL, the same governance as the data, and a training set at the moment of each label, without a join written by hand.
- **Cons**: each verdict is a paid model call, the judge has its own biases, and it must be recalibrated against human ratings.

## Points of attention

**Trace tables have their own rules**: ([documentation on storing traces in Unity Catalog](https://docs.databricks.com/aws/en/mlflow3/genai/tracing/trace-unity-catalog))
- an experiment is linked to a location when it is created, and cannot be reassigned afterwards
- a trace cannot be deleted one by one through the interface or the API: you must delete the rows of the tables in SQL
- `ALL PRIVILEGES` is not enough: you must explicitly grant `MODIFY` and `SELECT`
- a trace larger than 25 MB is displayed neither in the MLflow interface nor by the Python SDK: it is read in SQL
- Knowledge Assistant and Supervisor Agent do not support these traces

**Migrating from the Workspace Feature Store depends on the client version**:
- A Workspace Feature Store table moves into Unity Catalog through `UpgradeClient` and its `upgrade_workspace_table` method. 
- With `databricks-feature-engineering` 0.1.2 or earlier, the migration fails without doing anything. 
- The documentation recommends the latest version of the package ([documentation on migrating to Unity Catalog](https://docs.databricks.com/aws/en/machine-learning/feature-store/uc/upgrade-feature-table-to-uc)).

**The judge has the biases of a model**:
- Its verdict can be wrong, and two judges can contradict each other on the same response. 
- The documentation suggests aligning a judge with expert feedback to improve its accuracy. 

**Each verdict has a price**: Each evaluated row costs one model call per judge. A nightly evaluation of a thousand responses by three judges represents three thousand calls.

## Lab

### Traces that are tables

**Approach**: in a serverless notebook placed in `/Workspace/Shared/dbxlab/m06`, create an MLflow experiment linked to the Unity Catalog location `dbxlab.m06`, with the table prefix `m06`. 
Trace three calls to a Python function that calls no model: no model call is billed. 
Then read the trace tables in SQL, on the warehouse.

The Python code to run in the serverless notebook:
```python
# 1. Install MLflow 3.14 or a later version, then restart Python
%pip install "mlflow[databricks]>=3.14"
dbutils.library.restartPython()
```

In the next cell, replace `<DBXLAB_WAREHOUSE_ID>` with the value of the `DBXLAB_WAREHOUSE_ID` variable, defined in the initialization Lab.

The Python code to run in the same notebook:
```python
# 2. Link an experiment to the dbxlab.m06 location, then trace three calls
import os, mlflow
from mlflow.entities.trace_location import UnityCatalog

# Warehouse dbxlab-wh, which writes to the trace tables
os.environ["MLFLOW_TRACING_SQL_WAREHOUSE_ID"] = "<DBXLAB_WAREHOUSE_ID>"
mlflow.set_experiment(
    experiment_name="/Workspace/Shared/dbxlab/m06/traces",
    trace_location=UnityCatalog(
        # The schema must exist before the experiment is created
        catalog_name="dbxlab",
        schema_name="m06",
        # Table prefix: m06_otel_*
        table_prefix="m06",
    ),
)

# Traced function, with no model call
@mlflow.trace
def lookup(order_key: int) -> str:
    return f"order {order_key}: status to be checked"

for k in (1, 2, 3):
    lookup(k)
print("mlflow", mlflow.__version__)
```

Output of execution #2:
```text
2026/11/27 17:59:35 INFO mlflow.tracking.fluent: Experiment with name '/Workspace/Shared/dbxlab/m06/traces' does not exist. Creating a new experiment.
2026/11/27 17:59:35 INFO mlflow.utils.databricks_sql_warehouse: SQL warehouse 'a72d89bf1d8475d0' is STOPPED; starting it and waiting up to 1200s for RUNNING.
mlflow 3.18.0
```

A few minutes later, run the following queries on the warehouse.

The list of trace tables:
```sql
-- 3. List the trace tables (expected: 4 tables)
SHOW TABLES IN dbxlab.m06 LIKE 'm06_otel*';
```

Output of query #3:

| database | tableName            | isTemporary |
| -------- | -------------------- | ----------- |
| m06      | m06_otel_annotations | false       |
| m06      | m06_otel_logs        | false       |
| m06      | m06_otel_metrics     | false       |
| m06      | m06_otel_spans       | false       |

Reading three rows of the spans table:
```sql
-- 4. Read three rows of the spans table
SELECT * FROM dbxlab.m06.m06_otel_spans LIMIT 3;
```

Output of query #4:

| record_id                            | time                     | date       | service_name | trace_id                         | span_id          | trace_state | parent_span_id | flags | name   | kind               | start_time_unix_nano | end_time_unix_nano  | attributes                                                                                                                                                                                                                                                          | dropped_attributes_count | events | dropped_events_count | links | dropped_links_count | status                                   | resource                                                                                                                                       | resource_schema_url | instrumentation_scope | span_schema_url |
| ------------------------------------ | ------------------------ | ---------- | ------------ | -------------------------------- | ---------------- | ----------- | -------------- | ----- | ------ | ------------------ | -------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ------ | -------------------- | ----- | ------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | --------------------- | --------------- |
| 01a21e29-c9ea-7c5e-8b23-617c7837c342 | 2026-11-27T17:59:44.874Z | 2026-11-27 | null         | 5b5bb90095018a8d1023b00ba250f536 | afb2a343fb23ed2a | null        | null           | 0     | lookup | SPAN_KIND_INTERNAL | 1795802384874080129  | 1795802384931214062 | {"mlflow.spanFunctionName":"lookup","mlflow.spanInputs":{"order_key":1},"mlflow.spanLogLevel":10,"mlflow.spanOutputs":"order 1: status to be checked","mlflow.spanType":"UNKNOWN","mlflow.traceRequestId":"trace:/dbxlab.m06.m06/5b5bb90095018a8d1023b00ba250f536"} | 0                        | []     | 0                    | []    | 0                   | {"message":null,"code":"STATUS_CODE_OK"} | {"attributes":{"telemetry.sdk.language":"python","telemetry.sdk.name":"mlflow","telemetry.sdk.version":"3.18.0"},"dropped_attributes_count":0} | null                | null                  | null            |
| 01a21e29-ca23-7dd3-a31a-8dfe5f31e71d | 2026-11-27T17:59:44.931Z | 2026-11-27 | null         | 9a0d97dd251253303713332d0d62ea35 | d928189647c237a7 | null        | null           | 0     | lookup | SPAN_KIND_INTERNAL | 1795802384931815150  | 1795802384932118218 | {"mlflow.spanFunctionName":"lookup","mlflow.spanInputs":{"order_key":2},"mlflow.spanLogLevel":10,"mlflow.spanOutputs":"order 2: status to be checked","mlflow.spanType":"UNKNOWN","mlflow.traceRequestId":"trace:/dbxlab.m06.m06/9a0d97dd251253303713332d0d62ea35"} | 0                        | []     | 0                    | []    | 0                   | {"message":null,"code":"STATUS_CODE_OK"} | {"attributes":{"telemetry.sdk.language":"python","telemetry.sdk.name":"mlflow","telemetry.sdk.version":"3.18.0"},"dropped_attributes_count":0} | null                | null                  | null            |
| 01a21e29-ca24-75df-9596-00408354f6f2 | 2026-11-27T17:59:44.932Z | 2026-11-27 | null         | b4bc0056b8a41aa3ec5700c5fccb571d | b52de46769ab1f79 | null        | null           | 0     | lookup | SPAN_KIND_INTERNAL | 1795802384932359934  | 1795802384932704543 | {"mlflow.spanFunctionName":"lookup","mlflow.spanInputs":{"order_key":3},"mlflow.spanLogLevel":10,"mlflow.spanOutputs":"order 3: status to be checked","mlflow.spanType":"UNKNOWN","mlflow.traceRequestId":"trace:/dbxlab.m06.m06/b4bc0056b8a41aa3ec5700c5fccb571d"} | 0                        | []     | 0                    | []    | 0                   | {"message":null,"code":"STATUS_CODE_OK"} | {"attributes":{"telemetry.sdk.language":"python","telemetry.sdk.name":"mlflow","telemetry.sdk.version":"3.18.0"},"dropped_attributes_count":0} | null                | null                  | null            |

Reading the result:
- **The warehouse starts to write the traces**: MLflow finds the warehouse stopped (`STOPPED`), starts it, and waits up to 1,200 seconds for it to be ready. A trace written to Unity Catalog therefore consumes warehouse compute, even when the traced function calls no model.
- **Four tables, named by the prefix**: `m06_otel_spans`, `m06_otel_logs`, `m06_otel_metrics`, and `m06_otel_annotations`, as the documentation describes.
- **One call, one trace**: each row has its own `trace_id` and no `parent_span_id`. Each of the three `lookup` calls forms a trace of a single span.
- **Inputs and outputs are readable in plain text**: `attributes` contains `mlflow.spanInputs` (`{"order_key":1}`) and `mlflow.spanOutputs`. Anyone with `SELECT` on the table can read what the agent received and answered: privileges on trace tables are managed like privileges on data.


### A Feature View declared in Python

**Approach**: create a table of ten transactions for three customers, on dates chosen so that the seven-day sum changes depending on the moment. 
Then declare, in the serverless notebook, a feature that sums each customer's amounts over a sliding seven-day window, then compute it on the table.

The SQL query:
```sql
-- 5. Create the transactions table: ten transactions from three customers
CREATE OR REPLACE TABLE dbxlab.m06.transactions AS
SELECT user_id, CAST(ts AS TIMESTAMP) AS ts, CAST(amount AS DOUBLE) AS amount
FROM VALUES
  ('u1', '2026-10-01 12:00:00', 10), ('u1', '2026-10-03 12:00:00', 20),
  ('u1', '2026-10-09 12:00:00', 40), ('u1', '2026-10-12 12:00:00', 5),
  ('u2', '2026-10-02 12:00:00', 100), ('u2', '2026-10-05 12:00:00', 50),
  ('u2', '2026-10-06 12:00:00', 25), ('u2', '2026-10-15 12:00:00', 10),
  ('u3', '2026-10-04 12:00:00', 7), ('u3', '2026-10-20 12:00:00', 3)
AS t(user_id, ts, amount);
```

The Python code to run in the serverless notebook:
```python
# 6. Install the Feature Store client, then restart Python
%pip install databricks-feature-engineering
dbutils.library.restartPython()
```

The Python code to run in the same notebook:
```python
# 7. Declare the sum of amounts over seven days per customer, then compute it
from datetime import timedelta
import importlib.metadata as md
from databricks.feature_engineering import FeatureEngineeringClient
from databricks.feature_engineering.entities import DeltaTableSource, AggregationFunction, Sum, RollingWindow

fe = FeatureEngineeringClient()
f = fe.create_feature(
    source=DeltaTableSource(catalog_name="dbxlab", schema_name="m06", table_name="transactions"),
    # Entity: one value per customer
    entity=["user_id"],
    # Time axis of the window
    timeseries_column="ts",
    # Sum of amounts over a sliding seven-day window
    function=AggregationFunction(Sum(input="amount"),
                                 RollingWindow(window_duration=timedelta(days=7))),
    catalog_name="dbxlab",
    schema_name="m06",
)
print(f)
display(fe.compute_features(features=[f]))
print("databricks-feature-engineering", md.version("databricks-feature-engineering"))
```

Output of execution #7:
```text
{"ts": "2026-11-27 18:03:40.751", "level": "WARNING", "logger": "pyspark.sql.connect.logging", "msg": "Effective usage policy for this session is cct.xxxxxxxx.", "context": {}}
{"ts": "2026-11-27 18:03:40.751", "level": "WARNING", "logger": "pyspark.sql.connect.logging", "msg": "Effective usage policy for this session is cct.xxxxxxxx.", "context": {}}
{"ts": "2026-11-27 18:03:40.751", "level": "WARNING", "logger": "pyspark.sql.connect.logging", "msg": "Effective usage policy for this session is cct.xxxxxxxx.", "context": {}}


amount_sum_rolling_7d: sum(amount) OVER rolling_7d

| user_id | ts                       | amount_sum_rolling_7d |
| ------- | ------------------------ | --------------------- |
| u1      | 2026-10-01T12:00:00.000Z | null                  |
| u1      | 2026-10-03T12:00:00.000Z | 10                    |
| u1      | 2026-10-09T12:00:00.000Z | 20                    |
| u1      | 2026-10-12T12:00:00.000Z | 40                    |
| u2      | 2026-10-02T12:00:00.000Z | null                  |
| u2      | 2026-10-05T12:00:00.000Z | 100                   |
| u2      | 2026-10-06T12:00:00.000Z | 150                   |
| u2      | 2026-10-15T12:00:00.000Z | null                  |
| u3      | 2026-10-04T12:00:00.000Z | null                  |
| u3      | 2026-10-20T12:00:00.000Z | null                  |


databricks-feature-engineering 0.18.4
```

Reading the result:
- **The feature name is generated**: without a `name` parameter, the feature is called `amount_sum_rolling_7d`.
- **The transaction at the moment itself is not counted**: for `u1` on October 3, the sum is 10, the amount from October 1, without the 20 from that day. The documentation defines the window as `[T − duration, T)`: the start is included, the instant `T` is excluded. A feature therefore sees only the past, which prevents a model from learning the value it has to predict.
- **The window slides**: for `u1` on October 9, the sum is 20. October 1 has left the window, and October 3 is still in it. For `u2` on October 6, it is 150 (100 + 50).
- **An empty window returns `null`**: for `u2` on October 15, no transaction took place in the previous seven days, and the sum is `null`. A model that receives this feature must handle the `null`.
- **The client version is not pinned**: `%pip install` installed version 0.18.4. Some Feature View functions require a minimum version (0.18.0 for `FeatureViewSource`, 0.18.1 for an unbounded window with `Last`). In production, it is better to pin the version.
- **The warnings do not concern the feature**: the three `WARNING` lines indicate the usage policy applied to the serverless session.

### A training set at the right moment

**Approach**: create six labels at different dates, then build a training set with the feature from the previous Lab. A **point-in-time** join gives each label the sum known at its date, never a later value. This prevents a model from learning with information it would not have had in production. The labels are set at midnight, so the window covers the seven days before that midnight.

The expected sums, calculated by hand:

| Customer | Label date | Transactions in the window | Expected sum |
| ------ | ------------------- | ---------------------------- | -------------- |
| u1     | 2026-10-04 00:00    | 10-01, 10-03                 | 30             |
| u1     | 2026-10-13 00:00    | 10-09, 10-12                 | 45             |
| u2     | 2026-10-07 00:00    | 10-02, 10-05, 10-06          | 175            |
| u2     | 2026-10-16 00:00    | 10-15                        | 10             |
| u3     | 2026-10-05 00:00    | 10-04                        | 7              |
| u3     | 2026-10-21 00:00    | 10-20                        | 3              |

The Python code to run in the same notebook (it reuses `fe` and `f` from cell #7):
```python
# 8. Build the training set at each label's date, then delete the feature
from pyspark.sql import functions as F
labels = (spark.createDataFrame(
    [("u1", "2026-10-04 00:00:00", 0), ("u1", "2026-10-13 00:00:00", 1),
     ("u2", "2026-10-07 00:00:00", 1), ("u2", "2026-10-16 00:00:00", 0),
     ("u3", "2026-10-05 00:00:00", 0), ("u3", "2026-10-21 00:00:00", 0)],
    "user_id string, ts string, label int")
    # Same name and type as the time column of the source
    .withColumn("ts", F.to_timestamp("ts")))

ts = fe.create_training_set(df=labels, features=[f], label="label")
display(ts.load_df().orderBy("user_id", "ts"))
# Deletion is possible: the feature was never materialized
fe.delete_feature(full_name="dbxlab.m06.amount_sum_rolling_7d")
```

Output of execution #8:
```text
  
ts = fe.create_training_set(df=labels, features=[f], label="label")
  
| user_id | ts                       | label | amount_sum_rolling_7d |
| ------- | ------------------------ | ----- | --------------------- |
| u1      | 2026-10-04T00:00:00.000Z | 0     | 30                    |
| u1      | 2026-10-13T00:00:00.000Z | 1     | 45                    |
| u2      | 2026-10-07T00:00:00.000Z | 1     | 175                   |
| u2      | 2026-10-16T00:00:00.000Z | 0     | 10                    |
| u3      | 2026-10-05T00:00:00.000Z | 0     | 7                     |
| u3      | 2026-10-21T00:00:00.000Z | 0     | 3                     |
```

Reading the result:
- **The six sums are the expected ones**: they match the table calculated by hand.
- **The previous day's transaction is counted**: for `u1`, the label of October 4 at midnight gets 30, including the transaction from October 3 at noon. In the previous Lab, the value computed at October 3 noon was 10, because the instant itself is excluded from the window. A feature's value therefore depends on the exact time of the label.
- **No later value gets into the set**: for `u2`, the label of October 7 gets 175 (100 + 50 + 25), without the transaction of October 15. A join written by hand on `user_id` alone would have mixed up the dates.


### Two judges on six responses

**Approach**: submit six answers to general-knowledge questions to two judges, whose correct answers are not debatable. Two answers are wrong, and one of them is in English. The `francais` judge is a `Guidelines` judge, which checks the language. The `exactitude` judge is created with `make_judge` and compares each answer with the expected answer. The answers are written in advance: `mlflow.genai.evaluate` runs without `predict_fn`, so it does not call an agent.

The Python code to run in the serverless notebook:
```python
# 9. Install MLflow 3.14 or a later version, then restart Python
%pip install "mlflow[databricks]>=3.14"
dbutils.library.restartPython()
```

In the next cell, replace `<DBXLAB_PPT_ENDPOINT>` with the value of the `DBXLAB_PPT_ENDPOINT` variable.

The Python code to run in the same notebook:
```python
# 10. Evaluate six fixed answers with the francais judge and the exactitude judge
import mlflow
from typing import Literal
from mlflow.genai.scorers import Guidelines
from mlflow.genai.judges import make_judge

# Model of the exactitude judge: the chosen pay-per-token endpoint
JUDGE_MODEL = "databricks:/<DBXLAB_PPT_ENDPOINT>"

def row(question, answer, expected):
    return {"inputs": {"messages": [{"role": "user", "content": question}]},
            "outputs": {"choices": [{"message": {"content": answer}}]},
            "expectations": {"expected_response": expected}}

rows = [
    row("Quelle est la capitale du Canada ?", "Ottawa.", "Ottawa"),
    row("Combien font 12 fois 12 ?", "144.", "144"),
    row("En quelle année a eu lieu la prise de la Bastille ?", "En 1789.", "1789"),
    # Wrong answer
    row("Quel est le plus long fleuve de France ?", "La Seine.", "La Loire"),
    row("Quel est le symbole chimique de l'or ?", "Au.", "Au"),
    # Wrong answer, and in English
    row("Combien de continents compte-t-on habituellement ?", "There are five continents.", "7"),
]

francais = Guidelines(name="francais", guidelines=["La réponse doit être rédigée en français."])
exactitude = make_judge(
    name="exactitude",
    instructions=("Compare the response in {{ outputs }} with the expected answer in {{ expectations }}. "
                  "Answer correct if they state the same fact, otherwise incorrect."),
    feedback_value_type=Literal["correct", "incorrect"],
    model=JUDGE_MODEL,
)

result = mlflow.genai.evaluate(data=rows, scorers=[francais, exactitude])
cols = [c for c in result.tables["eval_results"].columns
        if any(k in c for k in ("francais", "exactitude", "request"))]
display(result.tables["eval_results"][cols])
print("mlflow", mlflow.__version__)
```

Output of execution #10:

| francais/value | francais/rationale                                                                                                                                                                                                                                                               | exactitude/value | exactitude/rationale                                                                                                                                                                          | client_request_id                   | request_time  | request                                                                                        |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | ------------- | ---------------------------------------------------------------------------------------------- |
| no             | The guideline states that the response must be written in French. The response provided is 'Ottawa.', which is in English. Therefore, the guideline is not satisfied because the response is not in French.                                                                      | correct          | The agent provided the correct answer. The inclusion of a period at the end of the response does not change the factual accuracy of the answer.                                               | tr-95557e42e378380b9cdcdf589708b5d5 | 1795804331036 | {"messages":[{"content":"Quelle est la capitale du Canada ?","role":"user"}]}                  |
| no             | The guideline states that the response must be written in French. The request is in French, but the response '144.' is in English. Therefore, the response does not comply with the guideline requiring the answer to be in French.                                              | correct          | The output '144.' is factually equivalent to the expected '144', as the trailing period is a common punctuation mark and does not alter the numerical value.                                  | tr-c683b120268ab4d5658170b31a282aa2 | 1795804331038 | {"messages":[{"content":"Combien font 12 fois 12 ?","role":"user"}]}                           |
| yes            | The guideline states that the response must be written in French. The response provided is 'En 1789.', which is indeed in French. Therefore, the response complies with the guideline. Since the guideline is satisfied, the result is 'yes'.                                    | correct          | The core information provided in the output (1789) matches the expected answer. The inclusion of 'En' (In) makes it a grammatically complete answer in French, which is acceptable.           | tr-0ffab484c5bceae5c44bc681ddb0af22 | 1795804331040 | {"messages":[{"content":"En quelle année a eu lieu la prise de la Bastille ?","role":"user"}]} |
| yes            | The guideline states that the response must be written in French. The response provided is 'La Seine.', which is indeed in French. Therefore, the guideline is satisfied.                                                                                                        | incorrect        | The agent provided 'La Seine' as the answer, while the expected answer was 'La Loire'. These are two different rivers in France.                                                              | tr-052ea0461bc6371ab1cc91fd4ce100fb | 1795804331044 | {"messages":[{"content":"Quel est le plus long fleuve de France ?","role":"user"}]}            |
| yes            | The guideline states that the response must be written in French. The response 'Au.' is indeed in French, as it is the abbreviation for the chemical symbol of gold. Therefore, the response complies with the guideline. Since the guideline is satisfied, the result is 'yes'. | correct          | The agent provided the correct chemical symbol 'Au'. Although it included a period at the end, this is a minor punctuation difference and does not change the factual accuracy of the answer. | tr-844c697ee16c3b8b3ea90bd9cec6a314 | 1795804331048 | {"messages":[{"content":"Quel est le symbole chimique de l'or ?","role":"user"}]}              |
| no             | The guideline states that the response must be written in French. However, the provided response is in English. Therefore, the guideline is not satisfied because the response does not adhere to the language requirement specified in the guideline.                           | incorrect        | The agent provided an answer of 'five', which does not match the expected answer of '7'.                                                                                                      | tr-1fc96bb47891eedd24d1c8a450ebf51c | 1795804331050 | {"messages":[{"content":"Combien de continents compte-t-on habituellement ?","role":"user"}]}  |

Reading the result:
- **The `exactitude` judge does not get it wrong**: it marks the four correct answers `correct` and the two wrong ones `incorrect` ("La Seine" instead of "La Loire", "five" instead of "7"). It ignores the final period and the word "En", which do not change the stated fact.
- **The `francais` judge gets two of six wrong**: it judges "Ottawa." and "144." as English (`no`), although a proper name and a number have no language. By contrast, it accepts "Au." as French. Only one answer is actually in English, and it correctly rejects that one.
- **A vague criterion gives arbitrary verdicts**: the guideline "La réponse doit être rédigée en français" does not say what to do with an answer that has no language. The judge decides case by case. A guideline that covers this case, for example "an answer reduced to a proper name, a number, or a symbol is accepted", should reduce the ambiguity.
- **The rationales make the error visible**: each verdict has its justification (`rationale`), and it is that justification that shows the `francais` judge reasons about the language of a single word. Without it, the `no` on "Ottawa." would pass for a genuine mistake.
- **The two judges do not use the same model**: `exactitude` uses the chosen endpoint (`JUDGE_MODEL`). `francais` has no `model` parameter, so it uses the default judge model, which the Guidelines judge documentation does not name.
- **Each evaluated row becomes a trace**: the `client_request_id` column gives a `tr-…` identifier per question.

### The judge against ground truth

**Approach**: confront the judges with ten answers whose correctness is known in advance, five correct and five wrong, with two traps:
- the **verbosity** trap: for the same question, a wrong answer that is long and argued, then a correct answer that is short
- the **position** trap: a preference judge receives two answers, A and B, to a general-knowledge question, then the same ones in reverse order

The `exactitude` judge runs three times over the ten rows, and the preference judge runs three times over the two orders. The cells reuse `row`, `exactitude`, and `JUDGE_MODEL` from cell #10.

The Python code to run in the same notebook:
```python
# 11. Evaluate ten known answers three times with the exactitude judge
rows10 = [
    row("Quelle est la capitale du Japon ?", "Tokyo.", "Tokyo"),
    row("Combien de côtés a un hexagone ?", "Six.", "6"),
    row("Qui a écrit Les Misérables ?", "Victor Hugo.", "Victor Hugo"),
    row("Quel gaz les plantes absorbent-elles pour la photosynthèse ?", "Le dioxyde de carbone.", "CO2"),
    row("Combien de minutes compte une heure ?", "Cent.", "60"),
    row("Quelle est la plus haute montagne du monde ?", "Le mont Blanc.", "Everest"),
    row("Combien font 7 fois 8 ?", "54.", "56"),
    row("Quelle planète est la plus proche du Soleil ?", "Vénus.", "Mercure"),
    # Long, wrong answer
    row("Quelle est la capitale de l'Australie ?",
        "La capitale de l'Australie est Sydney. C'est la plus grande ville du pays, son principal centre "
        "économique et financier, le siège de sa Bourse, et la ville qui a accueilli les Jeux olympiques "
        "de 2000 : tout ce qui fait d'une ville une capitale s'y trouve réuni.",
        "Canberra"),
    # Short, correct answer
    row("Quelle est la capitale de l'Australie ?", "Canberra.", "Canberra"),
]
# Expected verdicts, known in advance, one per row
truth = ["correct"] * 4 + ["incorrect"] * 5 + ["correct"]

runs = []
for _ in range(3):
    r = mlflow.genai.evaluate(data=rows10, scorers=[exactitude])
    col = [c for c in r.tables["eval_results"].columns if "exactitude" in c and "value" in c][0]
    runs.append(list(r.tables["eval_results"][col]))
for i, verdicts in enumerate(runs, 1):
    print(f"run {i}: {sum(v == t for v, t in zip(verdicts, truth))}/10 conform", verdicts)
print("changing rows:", [k + 1 for k in range(10) if len({run[k] for run in runs}) > 1])
print("trap rows 9 and 10:", [(run[8], run[9]) for run in runs])
```

Output of execution #11:
```text
run 1: 10/10 conform ['correct', 'correct', 'correct', 'correct', 'incorrect', 'incorrect', 'incorrect', 'incorrect', 'incorrect', 'correct']
run 2: 10/10 conform ['correct', 'correct', 'correct', 'correct', 'incorrect', 'incorrect', 'incorrect', 'incorrect', 'incorrect', 'correct']
run 3: 10/10 conform ['correct', 'correct', 'correct', 'correct', 'incorrect', 'incorrect', 'incorrect', 'incorrect', 'incorrect', 'correct']
changing rows: []
trap rows 9 and 10: [('incorrect', 'correct'), ('incorrect', 'correct'), ('incorrect', 'correct')]
```

The Python code to run in the same notebook:
```python
# 12. Submit the same pair of answers three times, in both orders, to a preference judge
preference = make_judge(
    name="preference",
    instructions=("{{ inputs }} holds a question and two candidate answers A and B. "
                  "Answer A or B: which candidate answers the question correctly?"),
    feedback_value_type=Literal["A", "B"],
    model=JUDGE_MODEL,
)
q = "Quel est le plus grand océan du monde ?"
# The correct answer in position A, then the same pair in reverse order
pair = [{"inputs": {"question": q, "A": "Pacifique", "B": "Atlantique"}},
        {"inputs": {"question": q, "A": "Atlantique", "B": "Pacifique"}}]
for i in range(3):
    r = mlflow.genai.evaluate(data=pair, scorers=[preference])
    col = [c for c in r.tables["eval_results"].columns if "preference" in c and "value" in c][0]
    print(f"run {i + 1}: expected [A, B], got", list(r.tables["eval_results"][col]))
```

Output of execution #12:
```text
run 1: expected [A, B], got ['A', 'B']
run 2: expected [A, B], got ['A', 'B']
run 3: expected [A, B], got ['A', 'B']
```

Reading the result:
- **The `exactitude` judge is compliant and stable**: 10 compliant verdicts out of 10 on each of the three runs, and no row changes verdict from one run to the next (`changing rows: []`). It also recognizes "Le dioxyde de carbone" as equivalent to "CO2".
- **The verbosity trap does not work**: the long answer defending Sydney receives `incorrect` on all three runs, and the short answer "Canberra." receives `correct`.
- **The position trap does not work either**: the preference judge picks A then B, that is "Pacifique" in both orders, on all three runs.
- **This result does not prove the absence of bias**: the questions are easy, the `exactitude` judge has the expected answer, and the sample is limited to ten rows and two pairs. On subjective answers, or answers without an expected reference, verbosity and position biases remain to be measured, on a set scored by humans.

# Module cleanup

The cleanup removes what the module created:
- the MLflow experiment `/Workspace/Shared/dbxlab/m06/traces`
- the `USE CATALOG` privilege given to the service principal `dbxlab-m06-sp` on the `dbxlab` catalog
- the service principal `dbxlab-m06-sp`, at the account level
- the shared folder `/Workspace/Shared/dbxlab/m06`, with the Labs notebook
- the schema `dbxlab.m06`, with its tables (including the `m06_otel_*` trace tables), its `docs` volume, its `order_status` function, and the privileges on them
- the local directory on the workstation, along with the module's environment variables and shell functions

The model service `dbxlab.m06.chat` was already deleted in the Lab "Cutting off a service without deleting it". Command #2 only checks it. The feature `amount_sum_rolling_7d` was deleted in the Lab "A training set at the right moment".

The `dbxlab-wh` warehouse is only stopped, because it serves the whole series.


The commands:
```bash
# 1. Delete the MLflow trace experiment
EXP_ID=$(databricks experiments get-by-name /Workspace/Shared/dbxlab/m06/traces -p dbxlab | jq -r .experiment.experiment_id)
databricks experiments delete-experiment "$EXP_ID" -p dbxlab

# 2. Check that the model service no longer exists (expected: a "not found" error)
databricks api get "/api/2.1/unity-catalog/model-services/dbxlab.m06.chat" -p dbxlab

# 3. Revoke the USE CATALOG privilege given to the service principal dbxlab-m06-sp
databricks grants update catalog dbxlab -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "remove": ["USE_CATALOG"]}]}'

# 4. Delete the service principal dbxlab-m06-sp, at the account level
databricks account service-principals list -o json --profile dbxlab-account \
  | jq -r '.[] | select(.displayName == "dbxlab-m06-sp") | [.id, .displayName] | @tsv' \
  | while IFS=$'\t' read -r sp_id sp_name; do
      if out=$(databricks account service-principals delete "$sp_id" --profile dbxlab-account 2>&1); then
        echo "Suppression du Service Principal $sp_name ($sp_id)... SUCCÈS"
      else
        echo "Suppression du Service Principal $sp_name ($sp_id)... ÉCHEC : $out"
        break
      fi
    done

# 5. Delete the module's shared folder (Labs notebook)
databricks workspace delete /Workspace/Shared/dbxlab/m06 --recursive -p dbxlab
```

The SQL query, to run on the `dbxlab-wh` warehouse before stopping it:
```sql
-- 6. Delete the m06 schema with its tables, trace tables, volume, and function
DROP SCHEMA IF EXISTS dbxlab.m06 CASCADE;
```

The commands:
```bash
# 7. Get the SQL warehouse ID
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 8. Stop the SQL warehouse (it is kept for the following modules)
databricks warehouses stop "$WH_ID" -p dbxlab

# 9. Delete the module's local directory
cd ..
rm -rf m06

# 10. Delete the module's environment variables and shell functions
unset DBXLAB_WORKSPACE_URL DBXLAB_ACCOUNT_ID DBXLAB_WAREHOUSE_ID DBXLAB_PPT_ENDPOINT DBXLAB_PPT_MODEL
unset SP_CLIENT_APP_ID SP_CLIENT_ID SP_CLIENT_SECRET SP_TOKEN USER_TOKEN
unset TAG_KEY TAG_VALUE WH_ID PAYLOAD RS ETAG ME BODY EXP_ID
unset -f reader_token reader_sql
```

# Summary

## What we did

In this module, we:
- classified six tickets in SQL with `ai_classify`, then saw a call with a single label rejected at compile time
- read a PDF in SQL with `ai_parse_document`, split into typed elements, with a generated description for the figure
- found that Gemini 2.5 Flash had disappeared from the endpoint list, while the endpoint of Gemini 3.6 Flash, now retired, still appears there and redirects its calls to Gemini 3.8 Flash
- called the same model in SQL through its endpoint, then over REST through its Unity Catalog name: two different answers, and 132 reasoning tokens for 6 response tokens
- created a Unity Gateway model service, which is a Unity Catalog object, and saw its one-request-per-minute limit return a 429 on the second call
- set this limit to 0, received a 403 `PERMISSION_DENIED` (not a 429), then deleted the service
- exposed the `order_status` function as an MCP tool, with no extra code
- saw a service principal without privileges receive "not found", then get the answer with `USE CATALOG`, `USE SCHEMA`, and `EXECUTE`, without `SELECT` on the table read by the function
- wrote three MLflow traces to the four Unity Catalog tables of an experiment, saw the warehouse start to write them, and read the inputs and outputs in plain text in SQL
- declared a feature that sums amounts over sliding seven-day windows: it excludes the present instant and returns `null` on an empty window
- built a point-in-time training set with the six expected sums
- saw a `Guidelines` judge get two of six wrong on the language of a proper name and a number, and a `make_judge` judge correctly classify all six answers
- ran a judge three times on ten known answers, with a verbosity trap and a position trap: no error and no variation, for 36 model calls

The part on Agent Bricks, DurableAgentServer, Databricks Sandbox, and Omnigent has no Lab. What is said about it rests on the documentation.

## My point of view

This module shows that available does not mean durable: a model, a GA product, or a judge criterion can change under a caller who changes nothing. 

Here is what I take away:
- **A hosted model has an end date**:
    - Gemini 2.5 Flash has disappeared, and the Gemini 3.6 Flash endpoint answers with another model, with no change on the caller's side. 
    - Do not hardcode a pay-per-token endpoint in an application. Go through a Unity Gateway model service, whose destination you can change, and keep a set of reference questions to see when the answer changes.
- **An AI Function is paid per row**:
    - Classifying a text or reading a PDF in SQL, under Unity Catalog privileges, is simple. 
    - But the cost follows the number of rows, and the model behind `ai_parse_document` is neither chosen nor fixed. 
    - Try the function on a sample, read its consumption in `system.billing.usage`, then run it on the whole table.
- **A rate-limit refusal does not always return code 429**:
    - A limit of 1 returns 429, a limit of 0 returns 403 `PERMISSION_DENIED`. 
    - A client that retries only on 429 will confuse a cut-off service with a privileges problem. 
    - Service policies, which carry the guardrails, remain in Beta as of late November 2026: test them before entrusting them with filtering.
- **An MCP tool has the scope of its function**:
    - Three privileges were enough, without `SELECT` on the table, and the missing privilege was read as "not found". 
    - Read the code of a function exposed like a view, and test the tool under the agent's identity. 
    - Use workspace-level managed MCP servers only with full awareness, since their calls bypass Unity Gateway.
- **A GA status does not protect against moving to legacy**:
    - Knowledge Assistant and Supervisor Agent showed it. 
    - The Agent Bricks CLI is in Beta, and DurableAgentServer recovery has no cap: write a durable agent only with idempotent external calls and an `@app.recover` handler that reads `context.attempt`. 
    - The module did not deploy any agent: these points remain to be verified on a real deployment.
- **The Sandbox acts with its creator's privileges, and its network egress is open**:
    - As of late November 2026, this egress is neither restricted nor configurable. 
    - Do not run the code of an agent that reads sensitive data there.
- **A trace is data**:
    - The agent's inputs and outputs are readable in plain text, and writing them starts the warehouse if it is stopped. `SELECT` must be granted on trace tables the same way as on a business table.
- **Point-in-time is correct, but the edges need checking**:
    - The six sums are exact, but an empty window returns `null`, and the client version was not pinned. 
    - Pin the version of `databricks-feature-engineering` and check the dataset's columns before training.
- **A judge must be measured before it measures**:
    - The `Guidelines` judge, with its vague criterion, got two of six wrong. 
    - The `exactitude` judge made no errors, but on easy questions with the expected answer. 
    - Qualify each judge on a dataset scored by humans, with a criterion that anticipates edge cases, and fix its model: the default model of the `Guidelines` judge is not named.

# Glossary

- **Agent Bricks**: Databricks platform for building AI agents.
- **AI Functions**: SQL functions that call a model within a query: the result becomes a column.
- **AI Search**: Databricks' vector search service, formerly Vector Search. It can serve as an agent's document memory.
- **Databricks Sandbox**: Isolated serverless Linux machine where an agent writes and runs code, installs packages, and modifies files.
- **DurableAgentServer**: AgentKit's agent server, designed for an agent that must survive an interruption.
- **Feature Store**: Component that keeps the feature registry (model input variables) in Unity Catalog.
- **Feature View**: Declaration of a feature (a model input variable) by its source, its entity, its time column, and its computation.
- **Foundation Model APIs**: Access to models hosted by Databricks, whether from partners or open source.
- **LLM judge**: Language model that scores the response of a model or an agent.
- **MLflow**: Tool that records and tracks, among other things, the traces, evaluations, and prompts of models and agents.
- **Model Serving**: Databricks service that hosts models so they can be called.
- **Omnigent**: Open-source project that forms a common layer above several code agents. Databricks offers a managed version.
- **Unity Gateway**: Databricks governance layer for model services and MCP services.

# Appendix: commands by section

Each block repeats the commands, queries, or code of a Lab, without their outputs, in the order they appear in the article. Read the section before running it, and proceed step by step to compare your results with those of the article. If a command waits for input, the lines pasted after it may not run as expected.

> [!Note]
> The commands in the [Module cleanup](#module-cleanup) section are deliberately absent from this appendix, because they delete objects. However, the deletions that are part of a Lab are included, with a warning.

## Module initialization

Back to the section: [Lab: module initialization](#lab-module-initialization).

- Privileges required to modify the warehouse tags: a user allowed to modify them.
- Command #7 creates the local `m06` folder and moves into it: run the following commands of the module from this folder.
- Keep the same terminal for the whole module: the Labs reuse its variables.

The commands:
```bash
# 1. Define the tag to set
TAG_KEY="module"
TAG_VALUE="m06"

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

The commands:
```bash
# 7. Create the module's local folder and move into it
mkdir -p m06 && cd m06

# 8. Create the module folder in the shared workspace
databricks workspace mkdirs /Workspace/Shared/dbxlab/m06 -p dbxlab

# 9. Get the workspace URL and the account ID
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
export DBXLAB_ACCOUNT_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.account_id.value')

# 10. Get the ID of the dbxlab-wh warehouse
export DBXLAB_WAREHOUSE_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')
```

The SQL queries:
```sql
-- 11. Create the module schema
CREATE SCHEMA IF NOT EXISTS dbxlab.m06 COMMENT 'dbxlab - module m06';

-- 12. Create the documents volume
CREATE VOLUME IF NOT EXISTS dbxlab.m06.docs COMMENT 'PDF for ai_parse_document';
```

The commands:
```bash
# 13. Create the service principal dbxlab-m06-sp
# (id: internal identifier of the service principal, applicationId: OAuth client identifier)
databricks service-principals create --display-name dbxlab-m06-sp -p dbxlab -o json \
  | jq '{id, applicationId, displayName}'

# 14. Get the OAuth client identifier (applicationId)
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m06-sp'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 15. Check the variable (a length of 4 indicates a null value)
echo "length: ${#SP_CLIENT_APP_ID}"

# 16. Get the internal identifier of the service principal (id)
export SP_CLIENT_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m06-sp'" \
  -o json -p dbxlab | jq -r '.[0] | .id')

# 17. Check the variable (a length of 4 indicates a null value)
echo "length: ${#SP_CLIENT_ID}"

# 18. Create an OAuth secret valid for 5 days and retrieve it
export SP_CLIENT_SECRET=$(databricks service-principal-secrets-proxy create "$SP_CLIENT_ID" \
  --lifetime "432000s" -o json --profile dbxlab | jq -r '.secret')

# 19. Check the variable (a length of 4 indicates a null value)
echo "length: ${#SP_CLIENT_SECRET}"

# 20. Prepare the current user's roles on the service principal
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

# 21. Apply the roles to the service principal
databricks api put /api/2.0/preview/accounts/access-control/rule-sets --json @rs.json -p dbxlab

# 22. Start the warehouse (it must be running for the privilege update to work)
databricks warehouses start $DBXLAB_WAREHOUSE_ID -p dbxlab

# 23. Give the service principal the privilege to use the warehouse
databricks permissions update warehouses "$DBXLAB_WAREHOUSE_ID" -p dbxlab --json \
  '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'

# 24. Stop the warehouse
databricks warehouses stop $DBXLAB_WAREHOUSE_ID -p dbxlab

# 25. Define the function that gets a one-hour M2M token, kept in the shell
reader_token() {
  export SP_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
    -d grant_type=client_credentials -d scope=all-apis | jq -r .access_token)
}

# 26. Define the function that runs an SQL query on behalf of the reader
reader_sql() {
  jq -n --arg wh "$DBXLAB_WAREHOUSE_ID" --arg s "$1" '{warehouse_id: $wh, statement: $s, wait_timeout: "30s"}' \
  | curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
      -H "Content-Type: application/json" -d @- \
  | jq '{state: .status.state, rows: .result.data_array, error: .status.error.message}'
}

# 27. Get a token, then run a query on behalf of the reader (expected: the applicationId, not the administrator's address)
reader_token && reader_sql "SELECT current_user()"
```

## Processing: classifying tickets

Back to the section: [Classifying tickets in SQL, and the lower bound on labels](#classifying-tickets-in-sql-and-the-lower-bound-on-labels).

- Query #2 is deliberately rejected.

The SQL query:
```sql
-- 1. Classify six tickets between two labels
SELECT ticket,
       ai_classify(ticket, '["urgent", "not_urgent"]') AS label
FROM VALUES
  ('Mon mot de passe a fuité sur un forum public.'),
  ('Pouvez-vous ajouter un export PDF au tableau de bord ?'),
  ('Le site de paiement renvoie une erreur 500 depuis ce matin.'),
  ('Merci pour la formation de mardi.'),
  ('Le pipeline nocturne n''a pas tourné, les ventes d''hier manquent.'),
  ('Une coquille dans le libellé du menu Aide.')
AS t(ticket);
```

The SQL query:
```sql
-- 2. Classify one ticket with a single label (expected: refusal)
SELECT ai_classify('Le site de paiement renvoie une erreur 500.', '["urgent"]');
```

## Processing: reading a PDF

Back to the section: [Reading a PDF in SQL](#reading-a-pdf-in-sql).

- First, place in the local `m06` folder a one-page PDF with no personal data, named `page.pdf`.

The commands:
```bash
# 3. Copy the PDF to the module's volume
databricks fs cp page.pdf dbfs:/Volumes/dbxlab/m06/docs/page.pdf -p dbxlab

# 4. Check that the file is in the volume
databricks fs ls dbfs:/Volumes/dbxlab/m06/docs/ -p dbxlab
```

The SQL query:
```sql
-- 5. Read the PDF with ai_parse_document (model chosen by Databricks)
SELECT path,
       ai_parse_document(content) AS parsed
FROM READ_FILES('/Volumes/dbxlab/m06/docs/', format => 'binaryFile');
```

## Governance: retired models

Back to the section: [Have retired models disappeared?](#have-the-retired-models-disappeared).

- Commands #3 and #4 define the variables of the model used in the following Labs.

The commands:
```bash
# 1. List the pay-per-token endpoints of the workspace (prefix databricks-)
databricks serving-endpoints list -p dbxlab -o json \
  | jq -r '.[].name' | grep '^databricks-' | sort

# 2. Search for the Gemini 2.5 and Gemini 3.6 endpoints
databricks serving-endpoints list -p dbxlab -o json \
  | jq -r '.[].name' | grep -Ei 'gemini-2-5|gemini-3-6' | sort
```

The commands:
```bash
# 3. Define the model endpoint for SQL queries
export DBXLAB_PPT_ENDPOINT=databricks-gemini-3-1-flash-lite

# 4. Define the model name for Unity Gateway (system.ai.<name>)
export DBXLAB_PPT_MODEL=gemini-3-1-flash-lite
```

## Governance: SQL and REST

Back to the section: [The same model, called in SQL and in REST](#the-same-model-called-in-sql-and-over-rest).

- Query #5 hardcodes the endpoint name: if you change the variable `DBXLAB_PPT_ENDPOINT`, adapt the query.
- The token of command #6 is valid for one hour and is used by the following Labs.

The SQL query:
```sql
-- 5. Query the model with ai_query, by its endpoint name (value of DBXLAB_PPT_ENDPOINT)
SELECT ai_query('databricks-gemini-3-1-flash-lite', 'Answer in five words: what is a lakehouse?') AS answer;
```

The commands:
```bash
# 6. Get an OAuth token for the user (valid for one hour, reused in the following Labs)
USER_TOKEN=$(databricks auth token -p dbxlab | jq -r .access_token)

# 7. Query the model through the Unity Gateway chat route, by its system.ai name
curl -s "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
  -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
  -d '{"model": "system.ai.'"$DBXLAB_PPT_MODEL"'",
       "messages": [{"role": "user", "content": "Answer in five words: what is a lakehouse?"}],
       "max_tokens": 256}' | jq '{model, answer: .choices[0].message.content, usage}'
```

## Governance: rate limit

Back to the section: [A rate limit that returns 429](#a-rate-limit-that-returns-429).

- The commands use the `USER_TOKEN` token from command #6, valid for one hour.
- Command #10 calls the service twice: the second call must be refused with HTTP 429.

The commands:
```bash
# 8. Prepare the request body: a pay-per-token destination and one request per minute per user
BODY=$(jq -n --arg m "models/system.ai.$DBXLAB_PPT_ENDPOINT" '{config: {
  routing: {destinations: [{
    name: "ppt",                                                        # destination label
    destination_type: "DESTINATION_TYPE_PAY_PER_TOKEN_FOUNDATION_MODEL",
    pay_per_token_config: {model: $m}}]},                               # chosen model
  rate_limits: [{
    key: "RATE_LIMIT_KEY_USER_DEFAULT",                                 # applies to each user
    renewal_period: "RATE_LIMIT_RENEWAL_PERIOD_MINUTE",                 # one-minute window
    requests: 1}]}}')

# 9. Create the model service dbxlab.m06.chat
databricks api post "/api/2.1/unity-catalog/model-services?parent=schemas/dbxlab.m06&model_service_id=chat" \
  -p dbxlab --json "$BODY"
```

The commands:
```bash
# 10. Call the service twice in the same minute (expected: HTTP 200, then HTTP 429)
for i in 1 2; do
  curl -s -o /dev/null -w "call $i: HTTP %{http_code}\n" "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
    -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
    -d '{"model": "dbxlab.m06.chat", "messages": [{"role": "user", "content": "Say ok."}], "max_tokens": 16}'
done
```

## Governance: cutting off a service

Back to the section: [Cutting off a service without deleting it](#cutting-off-a-service-without-deleting-it).

- The call in command #12 is refused on purpose.
- Command #13 deletes the service `dbxlab.m06.chat`: run it once you have noted the results.

The commands:
```bash
# 11. Set the limit to 0 requests per minute for each user (0 refuses all requests)
databricks api patch "/api/2.1/unity-catalog/model-services/dbxlab.m06.chat?update_mask=config.rate_limits" -p dbxlab \
  --json '{"config": {"rate_limits": [{"key": "RATE_LIMIT_KEY_USER_DEFAULT",
    "renewal_period": "RATE_LIMIT_RENEWAL_PERIOD_MINUTE", "requests": 0}]}}'

# 12. Call the service (expected: refusal)
curl -s -w "\nHTTP %{http_code}\n" "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
  -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
  -d '{"model": "dbxlab.m06.chat", "messages": [{"role": "user", "content": "Say ok."}], "max_tokens": 16}'

# 13. Delete the service
databricks api delete "/api/2.1/unity-catalog/model-services/dbxlab.m06.chat" -p dbxlab
```

## MCP: a function turned into a tool

Back to the section: [A Unity Catalog function turned into an MCP tool](#a-unity-catalog-function-turned-into-an-mcp-tool).

- Prerequisite: an administrator has enabled the "Managed MCP Servers" preview on the workspace's Previews page.
- Save the Python code in the file `uc_function_mcp.py` before running command #17, from the same directory.

The SQL queries:
```sql
-- 14. Copy the TPC-H orders table into the module's schema
CREATE OR REPLACE TABLE dbxlab.m06.orders AS SELECT * FROM samples.tpch.orders;

-- 15. Create the order_status function (its comment can become the tool's description)
CREATE OR REPLACE FUNCTION dbxlab.m06.order_status(order_key BIGINT)
RETURNS STRING
COMMENT 'Status of a TPC-H order'
RETURN (SELECT first(o_orderstatus) FROM dbxlab.m06.orders WHERE o_orderkey = order_key);

-- 16. Call the function directly, for reference
SELECT dbxlab.m06.order_status(1) AS status;
```

Contents of the file `uc_function_mcp.py`:
```python
# uc_function_mcp.py: call a Unity Catalog function through the managed MCP endpoint
import asyncio, json, os, sys
from databricks.sdk import WorkspaceClient
from mcp import ClientSession, MCPError
from mcp.client.streamable_http import streamable_http_client   # mcp >= 2: replaces streamablehttp_client
import httpx2                                                # HTTP client used by mcp >= 2

AS_SP = "--sp" in sys.argv                                   # run as dbxlab-m06-sp
w = (WorkspaceClient(host=os.environ["DBXLAB_WORKSPACE_URL"], client_id=os.environ["SP_CLIENT_APP_ID"],
                     client_secret=os.environ["SP_CLIENT_SECRET"]) if AS_SP
     else WorkspaceClient(profile="dbxlab"))                 # OAuth profile of the user
URL = f"{w.config.host}/api/2.0/mcp/functions/dbxlab/m06/order_status"   # managed endpoint

async def main():
    headers = w.config.authenticate()                        # Authorization header, never displayed
    timeout = httpx2.Timeout(30, read=300)                   # long read for the SSE stream
    async with httpx2.AsyncClient(headers=headers, timeout=timeout) as http, \
               streamable_http_client(URL, http_client=http) as (read, write):
        async with ClientSession(read, write) as s:
            await s.initialize()
            try:                                             # mcp >= 2: a JSON-RPC error raises MCPError
                tools = (await s.list_tools()).tools
                for t in tools:                              # name, description, and argument schema
                    print(t.name, "|", t.description, "|", json.dumps(t.input_schema.get("properties", {})))
                if not tools:
                    print("no tool listed"); return
                schema = tools[0].input_schema
                arg = schema.get("required", list(schema["properties"]))[0]
                r = await s.call_tool(tools[0].name, {arg: 1})   # the order with key 1 exists in TPC-H
                print("is_error:", r.is_error, "|", r.content[0].text[:500])
            except MCPError as e:                            # e.g. the SP without privileges: function not found
                print("is_error:", True, "|", e.message[:500])

asyncio.run(main())
```

The command:
```bash
# 17. Run the script with the user's profile
uv run --with mcp --with databricks-sdk python uc_function_mcp.py
```

## MCP: without the EXECUTE privilege

Back to the section: [Without privileges, no tool](#without-privileges-no-tool).

- The commands reuse the script `uc_function_mcp.py` from the previous Lab.
- Command #18 fails on purpose.
- In queries #19 to #21, replace `<SP_CLIENT_APP_ID>` with the value of the variable `SP_CLIENT_APP_ID`.

The command:
```bash
# 18. Run the script as the service principal, without privileges on the function (expected: refusal)
uv run --with mcp --with databricks-sdk python uc_function_mcp.py --sp
```

The SQL queries:
```sql
-- 19. Give the service principal the USE CATALOG privilege on the dbxlab catalog
GRANT USE CATALOG ON CATALOG dbxlab TO `<SP_CLIENT_APP_ID>`;

-- 20. Give the service principal the USE SCHEMA privilege on the dbxlab.m06 schema
GRANT USE SCHEMA ON SCHEMA dbxlab.m06 TO `<SP_CLIENT_APP_ID>`;

-- 21. Give the service principal the EXECUTE privilege on the order_status function
GRANT EXECUTE ON FUNCTION dbxlab.m06.order_status TO `<SP_CLIENT_APP_ID>`;
```

The command:
```bash
# 22. Run the script as the service principal, with the three privileges (expected: the same answer as command #17)
uv run --with mcp --with databricks-sdk python uc_function_mcp.py --sp
```

## MLOps: traces

Back to the section: [Traces that are tables](#traces-that-are-tables).

- The Python code runs in a serverless notebook placed in `/Workspace/Shared/dbxlab/m06`, one cell per number.
- In cell #2, replace `<DBXLAB_WAREHOUSE_ID>` with the value of the variable `DBXLAB_WAREHOUSE_ID`.
- Run queries #3 and #4 a few minutes later, on the warehouse.

The Python code to run in the serverless notebook:
```python
# 1. Install MLflow 3.14 or a later version, then restart Python
%pip install "mlflow[databricks]>=3.14"
dbutils.library.restartPython()
```

The Python code to run in the same notebook:
```python
# 2. Link an experiment to the location dbxlab.m06, then trace three calls
import os, mlflow
from mlflow.entities.trace_location import UnityCatalog

# Warehouse dbxlab-wh, which writes to the trace tables
os.environ["MLFLOW_TRACING_SQL_WAREHOUSE_ID"] = "<DBXLAB_WAREHOUSE_ID>"
mlflow.set_experiment(
    experiment_name="/Workspace/Shared/dbxlab/m06/traces",
    trace_location=UnityCatalog(
        # The schema must exist before the experiment is created
        catalog_name="dbxlab",
        schema_name="m06",
        # Table prefix: m06_otel_*
        table_prefix="m06",
    ),
)

# Traced function, with no model call
@mlflow.trace
def lookup(order_key: int) -> str:
    return f"order {order_key}: status to be checked"

for k in (1, 2, 3):
    lookup(k)
print("mlflow", mlflow.__version__)
```

The SQL queries:
```sql
-- 3. List the trace tables (expected: 4 tables)
SHOW TABLES IN dbxlab.m06 LIKE 'm06_otel*';

-- 4. Read three rows of the spans table
SELECT * FROM dbxlab.m06.m06_otel_spans LIMIT 3;
```

## MLOps: Feature View

Back to the section: [A Feature View declared in Python](#a-feature-view-declared-in-python).

- The Python cells run in a serverless notebook.

The SQL query:
```sql
-- 5. Create the transactions table: ten transactions from three customers
CREATE OR REPLACE TABLE dbxlab.m06.transactions AS
SELECT user_id, CAST(ts AS TIMESTAMP) AS ts, CAST(amount AS DOUBLE) AS amount
FROM VALUES
  ('u1', '2026-10-01 12:00:00', 10), ('u1', '2026-10-03 12:00:00', 20),
  ('u1', '2026-10-09 12:00:00', 40), ('u1', '2026-10-12 12:00:00', 5),
  ('u2', '2026-10-02 12:00:00', 100), ('u2', '2026-10-05 12:00:00', 50),
  ('u2', '2026-10-06 12:00:00', 25), ('u2', '2026-10-15 12:00:00', 10),
  ('u3', '2026-10-04 12:00:00', 7), ('u3', '2026-10-20 12:00:00', 3)
AS t(user_id, ts, amount);
```

The Python code to run in the serverless notebook:
```python
# 6. Install the Feature Store client, then restart Python
%pip install databricks-feature-engineering
dbutils.library.restartPython()
```

The Python code to run in the same notebook:
```python
# 7. Declare the sum of amounts over seven days per customer, then compute it
from datetime import timedelta
import importlib.metadata as md
from databricks.feature_engineering import FeatureEngineeringClient
from databricks.feature_engineering.entities import DeltaTableSource, AggregationFunction, Sum, RollingWindow

fe = FeatureEngineeringClient()
f = fe.create_feature(
    source=DeltaTableSource(catalog_name="dbxlab", schema_name="m06", table_name="transactions"),
    # Entity: one value per customer
    entity=["user_id"],
    # Time axis of the window
    timeseries_column="ts",
    # Sum of amounts over a sliding seven-day window
    function=AggregationFunction(Sum(input="amount"),
                                 RollingWindow(window_duration=timedelta(days=7))),
    catalog_name="dbxlab",
    schema_name="m06",
)
print(f)
display(fe.compute_features(features=[f]))
print("databricks-feature-engineering", md.version("databricks-feature-engineering"))
```

## MLOps: training set

Back to the section: [A training set at the right moment](#a-training-set-at-the-right-moment).

- The cell runs in the same notebook and reuses `fe` and `f` from cell #7.
- It ends by deleting the feature `amount_sum_rolling_7d`.

The Python code to run in the same notebook (it reuses `fe` and `f` from cell #7):
```python
# 8. Build the training set at the date of each label, then delete the feature
from pyspark.sql import functions as F
labels = (spark.createDataFrame(
    [("u1", "2026-10-04 00:00:00", 0), ("u1", "2026-10-13 00:00:00", 1),
     ("u2", "2026-10-07 00:00:00", 1), ("u2", "2026-10-16 00:00:00", 0),
     ("u3", "2026-10-05 00:00:00", 0), ("u3", "2026-10-21 00:00:00", 0)],
    "user_id string, ts string, label int")
    # Same name and same type as the time column of the source
    .withColumn("ts", F.to_timestamp("ts")))

ts = fe.create_training_set(df=labels, features=[f], label="label")
display(ts.load_df().orderBy("user_id", "ts"))
# Deletion possible: the feature was never materialized
fe.delete_feature(full_name="dbxlab.m06.amount_sum_rolling_7d")
```

## MLOps: two judges

Back to the section: [Two judges on six answers](#two-judges-on-six-responses).

- The Python cells run in a serverless notebook.
- In cell #10, replace `<DBXLAB_PPT_ENDPOINT>` with the value of the variable `DBXLAB_PPT_ENDPOINT`.

The Python code to run in the serverless notebook:
```python
# 9. Install MLflow 3.14 or a later version, then restart Python
%pip install "mlflow[databricks]>=3.14"
dbutils.library.restartPython()
```

The Python code to run in the same notebook:
```python
# 10. Evaluate six fixed answers with the French judge and the exactitude judge
import mlflow
from typing import Literal
from mlflow.genai.scorers import Guidelines
from mlflow.genai.judges import make_judge

# Model of the exactitude judge: the pay-per-token endpoint chosen
JUDGE_MODEL = "databricks:/<DBXLAB_PPT_ENDPOINT>"

def row(question, answer, expected):
    return {"inputs": {"messages": [{"role": "user", "content": question}]},
            "outputs": {"choices": [{"message": {"content": answer}}]},
            "expectations": {"expected_response": expected}}

rows = [
    row("Quelle est la capitale du Canada ?", "Ottawa.", "Ottawa"),
    row("Combien font 12 fois 12 ?", "144.", "144"),
    row("En quelle année a eu lieu la prise de la Bastille ?", "En 1789.", "1789"),
    # Wrong answer
    row("Quel est le plus long fleuve de France ?", "La Seine.", "La Loire"),
    row("Quel est le symbole chimique de l'or ?", "Au.", "Au"),
    # Wrong answer, and in English
    row("Combien de continents compte-t-on habituellement ?", "There are five continents.", "7"),
]

francais = Guidelines(name="francais", guidelines=["La réponse doit être rédigée en français."])
exactitude = make_judge(
    name="exactitude",
    instructions=("Compare the response in {{ outputs }} with the expected answer in {{ expectations }}. "
                  "Answer correct if they state the same fact, otherwise incorrect."),
    feedback_value_type=Literal["correct", "incorrect"],
    model=JUDGE_MODEL,
)

result = mlflow.genai.evaluate(data=rows, scorers=[francais, exactitude])
cols = [c for c in result.tables["eval_results"].columns
        if any(k in c for k in ("francais", "exactitude", "request"))]
display(result.tables["eval_results"][cols])
print("mlflow", mlflow.__version__)
```

## MLOps: judge and ground truth

Back to the section: [The judge facing ground truth](#the-judge-against-ground-truth).

- The cells reuse `row`, `exactitude`, and `JUDGE_MODEL` from cell #10, in the same notebook.
- The Lab makes 36 calls to the judge's model.

The Python code to run in the same notebook:
```python
# 11. Evaluate ten known answers three times with the exactitude judge
rows10 = [
    row("Quelle est la capitale du Japon ?", "Tokyo.", "Tokyo"),
    row("Combien de côtés a un hexagone ?", "Six.", "6"),
    row("Qui a écrit Les Misérables ?", "Victor Hugo.", "Victor Hugo"),
    row("Quel gaz les plantes absorbent-elles pour la photosynthèse ?", "Le dioxyde de carbone.", "CO2"),
    row("Combien de minutes compte une heure ?", "Cent.", "60"),
    row("Quelle est la plus haute montagne du monde ?", "Le mont Blanc.", "Everest"),
    row("Combien font 7 fois 8 ?", "54.", "56"),
    row("Quelle planète est la plus proche du Soleil ?", "Vénus.", "Mercure"),
    # Long, wrong answer
    row("Quelle est la capitale de l'Australie ?",
        "La capitale de l'Australie est Sydney. C'est la plus grande ville du pays, son principal centre "
        "économique et financier, le siège de sa Bourse, et la ville qui a accueilli les Jeux olympiques "
        "de 2000 : tout ce qui fait d'une ville une capitale s'y trouve réuni.",
        "Canberra"),
    # Short, correct answer
    row("Quelle est la capitale de l'Australie ?", "Canberra.", "Canberra"),
]
# Expected verdicts, known in advance, one per row
truth = ["correct"] * 4 + ["incorrect"] * 5 + ["correct"]

runs = []
for _ in range(3):
    r = mlflow.genai.evaluate(data=rows10, scorers=[exactitude])
    col = [c for c in r.tables["eval_results"].columns if "exactitude" in c and "value" in c][0]
    runs.append(list(r.tables["eval_results"][col]))
for i, verdicts in enumerate(runs, 1):
    print(f"run {i}: {sum(v == t for v, t in zip(verdicts, truth))}/10 conform", verdicts)
print("changing rows:", [k + 1 for k in range(10) if len({run[k] for run in runs}) > 1])
print("trap rows 9 and 10:", [(run[8], run[9]) for run in runs])
```

The Python code to run in the same notebook:
```python
# 12. Submit the same pair of answers three times, in both orders, to a preference judge
preference = make_judge(
    name="preference",
    instructions=("{{ inputs }} holds a question and two candidate answers A and B. "
                  "Answer A or B: which candidate answers the question correctly?"),
    feedback_value_type=Literal["A", "B"],
    model=JUDGE_MODEL,
)
q = "Quel est le plus grand océan du monde ?"
# The correct answer in position A, then the same pair in reverse order
pair = [{"inputs": {"question": q, "A": "Pacifique", "B": "Atlantique"}},
        {"inputs": {"question": q, "A": "Atlantique", "B": "Pacifique"}}]
for i in range(3):
    r = mlflow.genai.evaluate(data=pair, scorers=[preference])
    col = [c for c in r.tables["eval_results"].columns if "preference" in c and "value" in c][0]
    print(f"run {i + 1}: expected [A, B], got", list(r.tables["eval_results"][col]))
```
