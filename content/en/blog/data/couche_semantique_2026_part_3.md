---
Categories : ["Data"]
Tags : ["Semantic Layer","Governance","OpenMetadata","Ontology","Cube"]
series : ["Couche Semantique 2026"]
series_order : 3
title : "Semantic Layer 2026 (3/5): Governing the definition"
date : 2026-12-21
draft : true
toc: true
---

This five-part series takes stock, as of late 2026, of the semantic layer in a data platform: where to put the definition of a metric, how to write it only once, govern it, open it to AI agents and choose a tool.


In this part, we are going to follow a metric definition beyond its computation: who can read it and under which breakdown, where it is documented, how it relates to the contracts the company writes elsewhere, and what happens when it changes. We will see where to write an access rule (in the database, in the BI tool or in the semantic layer), what a catalog ingests without computing anything, and what an ontology adds to a star schema.
In the lab, we will also see how PostgreSQL, then Cube, carry the same access rule, and how Superset, Metabase and an agent read it. Then come the ingestion of dbt into OpenMetadata, the projection of the layer into RDF (the W3C's triple-based data model), queried in SPARQL (its query language), and the change of the "active customer" definition from at least one order in the last 30 days to at least two orders in the last 90 days, with a count of the files to reopen.

<!--more-->

The lab for this part builds on the PostgreSQL 19 gold layer and the Cube model of parts 1 and 2, and adds governance to them: OpenMetadata 2.1.1 for the catalog, Oxigraph 0.5.13, an RDF triple database, for the ontology, DBHub 2.1.0 for an agent's access to the database. OpenMetadata is heavy: its documentation asks for at least 6 GB of memory, and the lab stops the BI tools before starting it.

> [!warning]
> This series reflects my knowledge of the subject as of late 2026. It may contain inaccuracies, and I may have missed recent changes (versions, statuses, prices).

# Understanding

## The problem

A metric definition is not just a computation. Four questions follow it everywhere it goes.

1. **Who can read it, and under which breakdown**: A France manager must only see France, and neither the unit cost nor the email address.
2. **Where is it documented**: An owner, a lineage, a description, which analysts and agents can find.
3. **How does it relate to what the company writes elsewhere**: An SLA contract sets a refund cap. Does the data comply with it?
4. **What happens when it changes**: If an "active customer" (at least one order in the last 30 days) becomes an "active customer" with at least two orders in the last 90 days, how many files have to be reopened?

These questions do not have the same answer in the two scenarios of part 1.
In scenario A, each BI tool reads PostgreSQL and the rule is written in the database or copied into each tool.
In scenario B, everything goes through Cube, which carries the rule and the access policy.

## Where to write the access rule

An access rule answers two questions: **who reads**, and **what they are allowed to see**.
What they see takes three forms, found everywhere:
- **filtering rows**: a France manager only sees French orders (*row-level security (RLS)*)
- **removing columns**: they do not see the unit cost, which reveals the margin
- **masking a value**: they see that an email address exists, in a masked form, without reading it in plain text

The "who reads" is an identity: a database role, a group, an authenticated user. A rule is never better than the identity it receives. This same rule can be written in three places, and each one protects a different perimeter.

### In the database

The rule is attached to the tables: row policies, column privileges, masking views. It applies to everything that connects, BI tool, script, notebook or agent, whatever the path.

Two conditions make it effective:
1. Each tool must connect with the reader's identity, or at least with one connection per role. A single service account that sees everything cancels the rule for all those who go through it.
2. Views must run with the privileges of whoever reads them. In PostgreSQL, this is the `security_invoker` option: without it, a view runs with the privileges of its owner and bypasses the row policy. The trap exists as soon as a view, a derived table or an extract is created by an account with wider access than its reader.

Data warehouses have the same mechanism. Snowflake attaches a row access policy to a table or a view, from the Enterprise edition. Databricks applies the row filters and column masks of Unity Catalog at query time, but does not accept them on a view.

### In the BI tool

The rule is written in the tool, per dataset or per user group:
- Amazon Quick, for example, applies row-level security at the dataset level. It only protects that tool: the database remains readable otherwise, and each additional tool requires a copy of the rule, to be kept up to date.
- This feature is not always included: in Metabase, row and column security is reserved for the Pro and Enterprise plans.

Even in the tool, the rule does not always cover all readers:
- In Power BI, row-level security is written in DAX, role by role, and only applies to the members of a workspace who have the Viewer role. The Admin, Member and Contributor roles are not subject to it.
- In Looker, an `access_filter` is declared Explore by Explore, and the documentation warns that a forgotten Explore leaves its data unrestricted.

### In the semantic layer

The rule is declared once, next to the metrics, and the layer applies it to its interfaces. The lab checks it for the REST API and the SQL API.
In Cube, an access policy combines a row filter (`row_level`), a list of visible members (`member_level`) and masking (`member_masking`). Masking has been in the open source edition since v1.6.23.

The layer only protects what goes through it. It most often reads the database with its own account, which must see everything to serve all groups.
Any other path to the database must therefore be closed.

### The identity must follow the query

Wherever the rule is, it filters according to the identity it is presented with. When a tool or an agent comes in between, the question becomes: with which credentials does it read? Vendors do not all answer the same way.
- At Databricks, the Genie One MCP applies Unity Catalog permissions to each query, whereas the Genie Agent MCP separates two identities: compute goes through the credentials of the author who configured the SQL warehouse, the data remains filtered by the Unity Catalog permissions of each user, and the call does not go through Unity Gateway.
- In Cube, the reader's group comes from a JWT token or from the `check_sql_auth` function: the layer only knows what the application passes to it.
- In Power BI, an embedded application that authenticates with a service principal does not pass the user on: `USERPRINCIPALNAME()` then returns the application identifier or an empty string, and the reader's identity has to be passed explicitly (`EffectiveIdentity`) when the application generates the token.
- The Microsoft Fabric agent queries sources with the user's credentials.


In the lab, the connections are static and no identity provider propagates the end user: the identity is a role chosen at connection time.

### Comparing the three locations

The diagram below shows, for both scenarios, where the rule lives and which identity flows at each step.

```mermaid
flowchart LR
  subgraph A["Scenario A: the rule in the database"]
    U1[Reader] --> S1[BI tool] & G1[Agent]
    S1 & G1 -- "reader's role" --> PG1[("Database<br/>RLS + security_invoker views")]
  end
  subgraph B["Scenario B: the rule in the layer"]
    U2[Reader] --> S2[BI tool] & G2[Agent]
    S2 & G2 -- "JWT: reader's group" --> C2["Cube<br/>access_policy"]
    C2 -- "cube_reader account" --> PG2[("Database<br/>closed to other paths")]
  end
```

| Location          | Protects                                                  | Does not protect                                                                    | Cost                                                                     |
| ----------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Database          | the paths that connect to it with their reader's identity | the paths that connect with an account wider than their reader                      | one connection per role or a propagated identity, views to keep an eye on |
| BI tool           | the readers of that tool                                  | the database, the other tools, the agents. Depending on the tool, some of its own readers | one copy of the rule per tool, often a paid plan                   |
| Semantic layer    | everything that goes through the layer                    | direct access to the database                                                       | a database closed to any other path                                      |

The two scenarios of part 1 follow this dividing line.
- In scenario A, each tool reads the database: the rule lives there, and each tool connects to it with its reader's role.
- In scenario B, everything goes through the layer: the rule lives there, and the database is only open to it.

Nothing prevents combining the two, the layer for consistency across tools, the database as a second barrier.

## The (business) data catalog: what it ingests, what it does not compute

A "business" data catalog answers questions about a metric: who owns it, where its data comes from, who is allowed to see it, which glossary term applies to it.
It does not answer "what is net revenue in France this month": only the semantic layer (or the tool that performs the computation) produces that value.

| Question                                        | Who answers it                                                             |
| ----------------------------------------------- | -------------------------------------------------------------------------- |
| What is `net_revenue` in France in November?    | the semantic layer, which executes the definition                          |
| How is `net_revenue` defined, and by whom?      | the catalog, which keeps a described copy of it                            |
| Which tables does it depend on?                 | the catalog, through the lineage of the tables it ingests                  |
| Who is allowed to read it?                      | the semantic layer or the database, which applies the rule. The catalog documents it |

```mermaid
flowchart LR
  D["dbt / Cube / LookML<br/>executable definition"] -- "query" --> V["computed value"]
  D -. "batch ingestion" .-> K["Catalog<br/>described copy: name, expression,<br/>owner, lineage, glossary term"]
  K -. "documents" .-> R["access rule<br/>(applied by the database or the layer)"]
```

### The division of roles

The expected division:
- The semantic layer keeps the computation logic and serves the query.
- The catalog ingests the metric definitions without recomputing them and attaches lineage, owner and access policy to them.

Not all vendors split it this way:
- Collate (OpenMetadata) describes the glossary as "a descriptive mapping of a term to the asset where it lives", and warns that having the catalog play the role of the semantic layer makes the glossary drift away from the BI logic.
- Databricks, whose Unity Catalog also hosts metric views, puts the governance metadata (owner, certification, tags, row and column access controls) with the semantic layer.

### What catalogs ingest

A "business" data catalog does not compute a metric: it keeps its record. From the semantic layer, it receives a name, an expression (the formula as the layer writes it) and attachments: tables, dashboards, owner, glossary term.

Three examples of catalogs, as of December 2026:

| Catalog      | What it reads or models                                                                                                                     | Limitation noted                                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| OpenMetadata | the metrics declared in Looker, Snowflake (Semantic Views) and Databricks (Unity Catalog metric views), stored as Metric entities           | metric ingestion disabled by default, no Cube or MetricFlow connector in the list of 2.1.x connectors |
| DataHub      | from dbt, one semantic model per project and one metric per measure                                                                         | only dbt Core provides the metrics, dbt Cloud does not expose them in its Discovery API        |
| Collibra     | a logical data model (entities, attributes) linked to business terms and measures                                                           | consumes [Collibra Units](https://docs.collibra.com/platform/admin/collibra-settings/users-and-subscriptions-settings-page/about-collibra-units-cus) (credits charged on usage), the documentation does not say whether this feature is GA or in preview                                             |

Three observations apply to all (business) data catalogs:
1. **It describes but does not compute**: Its glossary records the computation rule and the owner of a metric, and links the metric to the assets that implement it. The phrase "semantic layer" there refers to a glossary (Actian talks about a "shared semantic layer") or to a logical model (Collibra), not to the layer that executes the computation.
2. **It only reads some layers**: Each catalog ingests a limited number of sources (connectors), rarely all of them.
3. **Its copy lags behind**: Synchronization between the semantic layer and the catalog is often asynchronous (scheduled and in batches). When a definition changes in the layer, the catalog only learns of it at the next ingestion. In the meantime, it describes the old version.

**A special case: Databricks**:
- Unity Catalog is not officially a "business" data catalog, but the addition of features makes it more and more able to offer both the technical and the business view.
- Unity Catalog does not copy the definition, it hosts it: metric views live in the catalog, with their owner, their certification, their tags and the access controls.
- The lag of the third observation therefore does not exist between the semantic layer and the data catalog, but it remains for a third-party catalog (OpenMetadata, Collibra) that reads these metric views.

The lab uses OpenMetadata, which has no Cube connector: its catalog ingests the gold layer produced by dbt, and the metric is created there through the API (demo 3.3).

## From the star schema to the ontology

The star schema of the gold layer says which tables exist and how they join.
Two facts that this part needs are missing from it:
- The first: the net average order value `aov_net`, defined in the `orders` cube, depends on payments, but this dependency is only written in its Cube formula (`1.0 * {payments.net_revenue} / NULLIF({net_order_count}, 0)`), which neither the schema nor the catalog reads.
- The second: the partial refund cap of an SLA-4H customer is written in article 2 of their contract ("ne peut pas dépasser 10 % du revenu brut articles de cette commande", meaning it may not exceed 10% of the gross item revenue of the order). The gold layer only carries the `sla_code` code.

An ontology gives these facts the same shape as the data: *subject, predicate, object* triples, such as "`aov_net` depends on `net_revenue`" or "the SLA-4H contract caps the refund at 0.10".
A single query can then cross them with the order amounts.

In the lab (demos 3.4 and 3.5), the gain comes down to three mappings:

| Outside the data                          | In the lab's ontology                     | What it makes possible                                  |
| ----------------------------------------- | ----------------------------------------- | ------------------------------------------------------- |
| a measure of the Cube model               | an individual of `s:Metric`               | querying the metrics like data                          |
| a `{member}` reference in a formula       | an `s:dependsOn` link                     | following indirect dependencies through a SPARQL path   |
| article 2 of a contract                   | an `s:Contract` with `s:partialRefundCap` | comparing the rule with the amounts                     |

```mermaid
flowchart LR
  AOV["aov_net<br/>(s:Metric)"] -- "s:dependsOn" --> NR["net_revenue<br/>(s:Metric)"]
  NR -- "s:definedIn" --> CP["payments<br/>(s:Cube)"]
  O["an order<br/>(s:Order)"] -- "s:customerSla" --> L(["SLA-4H"])
  K["SLA-4H contract<br/>(s:Contract)"] -- "s:slaCode" --> L
  K -- "s:partialRefundCap" --> CAP(["0.10"])
```

On the left, a dependency that was only written in a formula.
On the right, a rule that was only written in a contract.
The order and the contract meet through the SLA code, and a query compares the refund of the order with the cap.

SQL would answer too, with a table of caps and a recursive query on a dependency table.
The ontology brings a vocabulary declared once, next to the data, which the human, the catalog and the agent read the same way.

### OWL, SKOS and the open world

For the W3C, an ontology is a formalized vocabulary of terms specific to a domain.
An OWL 2 ontology is made of classes, properties, individuals and values.
SKOS, the other standard, links terms (synonyms, broader, narrower, ordered collection) without being a formal knowledge representation language.
SKOS therefore suits the glossary, OWL what is computed or verified: `aov_net` is computed from `net_revenue`, which makes it a dependency (`s:dependsOn`). A `skos:broader` would wrongly make `net_revenue` a broader term than `aov_net`.
The lab only writes the OWL part.

A trap for anyone coming from the relational world: OWL assumes an "open world", where what is not written is unknown rather than false. If a contract carries no refund cap (`s:partialRefundCap`), an ontology does not conclude that it has none, and rejects nothing, whereas a `NOT NULL` constraint would refuse the row.

Checking the data against a rule requires an explicit query (demo 3.5, Question 2) or a SHACL (Shapes Constraint Language) validation, which OpenMetadata exposes among its graph tools.

### What vendors offer, as of late 2026

- **OpenMetadata** turns a glossary into an `owl:Ontology` and a `skos:ConceptScheme`, a term into an `owl:Class` and a `skos:Concept`.
    - Its RDF graph, a copy of the catalog in Apache Jena Fuseki that can be queried in SPARQL, is in beta and disabled by default. Without it, four of its five graph MCP tools disappear.
    - SHACL validation remains reserved for administrators, whereas SPARQL queries are open to any account, agents included, that holds the `ExecuteSparqlQuery` permission.
- **DataHub** describes its glossary as term hierarchies: `Is-A` for "is a type of", `Has-A` for "is made of". It distinguishes two roles: the semantic layer carries the computation, the ontology carries the meaning of objects, that is, what they are.
- **NVIDIA Auto-Ontology** (Apache 2.0, presented on 2026-10-21, [repository](https://github.com/NVIDIA/auto-ontology)) generates a draft from metadata, which people test and certify before it is used to answer.
- **Apache Ossie** presents itself as "an open specification for both semantic layer and ontology".

None of these solutions is tested in the lab.

# Experiment

This section puts the ideas of the "Understanding" section into practice on the series' fictitious dataset.
The source code is in the [cslab2026](https://github.com/pragmatias/cslab2026) Git repository.


## The building blocks of this part

The building blocks of the lab:
- `postgres:19.0-alpine` (512 MB)
- dbt-core 1.12.8
- dbt-postgres 1.11.0
- `cubejs/cube:v1.8.37`
- Superset 6.1.0
- Metabase v0.65.8
- DBHub 2.1.0
- OpenMetadata 2.1.1 (with Elasticsearch 9.3.0 and MySQL)
- Oxigraph 0.5.13
- Python 3.12.16.

> [!Tip]
> OpenMetadata asks for about 6 GB: the lab stops the BI tools before starting it.


## Preparing the lab

This part starts from the data warehouse of part 1: `./demo.sh setup`, to be run again after a `./demo.sh reset`.

Commands:
```bash
# 1. Create the .env file (lab passwords) and the folders
sh ./init_dirs.sh

# 2. Build the images of the data, semantic, bi-superset, bi-metabase and bi-streamlit profiles
docker compose --profile data --profile semantic --profile bi-superset --profile bi-metabase --profile bi-streamlit build

# 3. Start PostgreSQL, the data warehouse
docker compose up -d --wait postgres

# 4. Generate the dataset, load it into raw, build silver and gold (dbt build)
docker compose --profile data run --rm dbt-pipeline
```

Demos 3.1 and 3.2 start their services at their step 1:
- Cube, Streamlit and DBHub for demo 3.1
- Cube, Superset, Metabase and Streamlit for demo 3.2, which also declares the databases in Metabase.

Demos 3.3 to 3.5 require the `governance` profile, prepared in the next section.

### Preparing governance

OpenMetadata asks for about 6 GB of memory.
`./demo.sh governance --run` therefore first stops the BI tools, the MCP servers and the services of demo 2.3, then starts OpenMetadata and Oxigraph.
Cube stays up, because demo 3.5 queries it.
It then ingests the database and the dbt artifacts into OpenMetadata, then loads the ontology and the projection into Oxigraph.

**Demo card** (`./demo.sh governance`):
- Role: stop the BI tools, start the catalog and the graph, ingest PostgreSQL and dbt into OpenMetadata, project the Cube model and the contracts into Oxigraph
- Prerequisites: `./demo.sh setup`, about 6 GB of free memory for OpenMetadata
- Services: `postgres`, `cube`, `om-mysql`, `om-elasticsearch`, `om-server`, `oxigraph`
- Access: OpenMetadata (http://localhost:8585, `admin@cslab.org` / `admin`), Oxigraph (SPARQL: http://localhost:7878/query)
- Outputs: `output/demo_3_3_ingestion_runs.json`, `output/demo_3_3_ingest_postgres.log`, `output/demo_3_3_ingest_dbt.log`, `output/demos/governance.log`

Commands:
```bash
# 1. Stop the BI tools and the MCP servers (no effect if they are not running): OpenMetadata needs their memory
docker compose --profile semantic --profile semantic-preagg --profile bi-superset --profile bi-metabase --profile bi-streamlit --profile mcp-postgres --profile mcp-cube --profile mcp-contracts stop superset metabase streamlit dbhub mcp-cube mcp-contracts cube-preagg cube-rollup-only cubestore

# 2. Start Cube (Demo 3.5 queries it), then OpenMetadata and Oxigraph
docker compose --profile semantic up -d --wait cube
docker compose --profile governance up -d --wait om-server oxigraph

# 3. Ingest the database then the dbt artifacts into OpenMetadata (exit code of each ingestion)
docker compose --profile governance-run run --rm om-ingest

# 4. Load the ontology and project the Cube model, the contracts and the partial refunds into Oxigraph
docker compose --profile governance-run run --rm --no-deps --entrypoint python om-ingest /lab/governance/sync_to_oxigraph.py
```

Output of command #1:
```console
$ docker compose --profile semantic --profile semantic-preagg --profile bi-superset --profile bi-metabase --profile bi-streamlit --profile mcp-postgres --profile mcp-cube --profile mcp-contracts stop superset metabase streamlit dbhub mcp-cube mcp-contracts cube-preagg cube-rollup-only cubestore
 Container cslab-metabase-1 Stopping 
 Container cslab-superset-1 Stopping 
 Container cslab-streamlit-1 Stopping 
 Container cslab-dbhub-1 Stopping 
 Container cslab-streamlit-1 Stopped 
 Container cslab-superset-1 Stopped 
 Container cslab-metabase-1 Stopped 
 Container cslab-dbhub-1 Stopped 
```

Output of command #2:
```console
$ docker compose --profile semantic up -d --wait cube
 Container cslab-cube-1 Running 
 Container cslab-postgres-1 Running 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-postgres-1 Waiting 
 Container cslab-cube-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-cube-1 Healthy 
$ docker compose --profile governance up -d --wait om-server oxigraph
 Volume cslab_oxigraph-data Creating 
 Container cslab-om-mysql-1 Creating 
 Container cslab-om-elasticsearch-1 Creating 
 Volume cslab_oxigraph-data Created 
 Container cslab-oxigraph-1 Creating 
 Container cslab-om-elasticsearch-1 Created 
 Container cslab-om-mysql-1 Created 
 Container cslab-om-migrate-1 Creating 
 Container cslab-oxigraph-1 Created 
 Container cslab-om-migrate-1 Created 
 Container cslab-om-server-1 Creating 
 Container cslab-om-server-1 Created 
[…]
 Container cslab-oxigraph-1 Healthy 
 Container cslab-om-mysql-1 Healthy 
 Container cslab-om-elasticsearch-1 Healthy 
 Container cslab-om-server-1 Healthy 
```

Output of command #3:
```console
$ docker compose --profile governance-run run --rm om-ingest
 Container cslab-om-ingest-run-9aab1d24d907 Creating 
 Container cslab-om-ingest-run-9aab1d24d907 Created 
{"postgres": 0,"dbt": 0}
```

Output of command #4:
```console
$ docker compose --profile governance-run run --rm --no-deps --entrypoint python om-ingest /lab/governance/sync_to_oxigraph.py
 Container cslab-om-ingest-run-db4efa5b55d6 Creating 
 Container cslab-om-ingest-run-db4efa5b55d6 Created 
cube: 60 triples
contract: 9 triples
order: 60000 triples
```

Both ingestions exit with code 0.
The projection loads 60 triples from the Cube model, 9 from the contracts and 60,000 from the orders.
Demos 3.3 to 3.5 comment on them.

### Replaying a demo, validating it

- `./demo.sh 3.1` displays the card of a demo.
- `./demo.sh 3.1 --run` runs its commands and keeps their output in `output/demos/demo_3_1.log`.
- `./validate.sh 3.1` starts over from scratch (the PostgreSQL volume is deleted), starts only the services of the demo's tests and runs them. For demos 3.3 to 3.5, it runs the governance step itself. Run it after your own experiments.
- `./validate.sh 3` validates the whole part.

## Demo 3.1: Where to write the access rule

The FR manager must only read the data for France, without the unit cost, with the email address masked.
This demo writes this rule in two places, in PostgreSQL (scenario A) then in Cube (scenario B), and checks what each path returns to the same profile.
It adds an agent that reads the database through an MCP server, DBHub, to measure what its read-only mode is worth.

**Demo card** (`./demo.sh 3.1`):
- Question: Does the FR manager profile only see France, without the unit cost and with the email masked, when the rule is in PostgreSQL (scenario A) then in Cube (scenario B)? Is DBHub's readonly guardrail enough to prevent a write?
- Prerequisites: `./demo.sh setup`, steps 1 to 4 (the data warehouse); `curl` and `jq`
- Services: `postgres`, `cube`, `streamlit`, `dbhub`
- Access: PostgreSQL (`localhost:5432`, database `warehouse`, `role_manager_fr` or `role_global`, passwords in `.env`), Cube (REST API: `localhost:4000`, `global` or `manager_fr` JWT token signed by the test container), DBHub (MCP over HTTP: http://localhost:8080/mcp, tools `execute_sql_gold_ro` (guardrail on) and `execute_sql_gold_open` (guardrail off)), Streamlit (http://localhost:8501, `global` or `manager_fr` profile in the sidebar)
- Outputs: `output/demo_3_1_rls_postgres.json`, `output/demo_3_1_access_policy.json`, `output/demo_3_1_dbhub_readonly.json`, `output/demo_3_1_streamlit_profiles.json`
- Validation: `./validate.sh 3.1`

### The protocol

**Scenario A: the database carries the rule.**
The lab creates four login roles, all `NOSUPERUSER NOBYPASSRLS`, so that the policy applies to each of them.


Excerpt from the `postgres/init/01_init_dbs_and_roles.sh` file:
```sql
CREATE ROLE dbt_owner       LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${DBT_PASSWORD}';
CREATE ROLE role_global     LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${PG_GLOBAL_PASSWORD}';
CREATE ROLE role_manager_fr LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${PG_MANAGER_FR_PASSWORD}';
CREATE ROLE cube_reader     LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${CUBE_DB_PASSWORD}';
```

A dbt macro applies the same rule to each table of the gold layer, after each build: an `all_countries` policy for the global roles, a `manager_fr` policy limited to `country = 'FR'`, and a column-level read privilege for the FR manager.

Excerpt from the `dbt/project/macros/gold_access.sql` file:
```sql
{% macro gold_access(manager_columns=none) %}
ALTER TABLE {{ this }} ENABLE ROW LEVEL SECURITY;
CREATE POLICY all_countries ON {{ this }} FOR SELECT TO role_global, cube_reader USING (true);
CREATE POLICY manager_fr ON {{ this }} FOR SELECT TO role_manager_fr USING (country = 'FR');
GRANT SELECT ON {{ this }} TO role_global, cube_reader;
{% if manager_columns is none -%}
GRANT SELECT ON {{ this }} TO role_manager_fr;
{%- else -%}
GRANT SELECT ({{ manager_columns | join(', ') }}) ON {{ this }} TO role_manager_fr;
{%- endif %}
{% endmacro %}
```

The sensitive columns are not listed in the FR manager's `GRANT`. For the email address, the lab adds a view that replaces it with a mask.

Excerpt from the `dbt/project/models/marts/v_customers_masked.sql` file:
```sql
{{ config(materialized='view', post_hook=[
    "ALTER VIEW {{ this }} SET (security_invoker = true)",
    "GRANT SELECT ON {{ this }} TO role_global, role_manager_fr"]) }}
-- Customers with a masked e-mail. security_invoker: the caller's RLS policies and column
-- privileges apply to dim_customers, not those of the view owner.
select customer_id, '***@redacted' as customer_email, country, acquisition_channel, sla_code, created_at
from {{ ref('dim_customers') }}
```

The open source edition of Metabase has no row-level security. Superset [offers one](https://superset.apache.org/admin-docs/security/), which only protects Superset. With scenario A, each BI tool therefore connects with the role that matches its audience, one connection per role.

**Scenario B: Cube carries the rule.**
The `commerce_metrics` view declares an `access_policy`: a `global` group that sees everything, and a `manager_fr` group that no longer sees `unit_cost`, receives `customer_email` masked, and only reads the rows whose country equals that of the security context.


Excerpt from the `cube/model/views/commerce_metrics.yml` file:
```yaml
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
```

**An agent that reads the database: DBHub.**
The lab gives the agent access to the gold layer through a database MCP server, DBHub 2.1.0.
Its read-only mode (`readonly = true` on the `execute_sql` tool) filters statements based on their text. The lab declares two tools on the same `role_global` role, which only has read privilege: `execute_sql_gold_ro`, guardrail on, and `execute_sql_gold_open`, guardrail off.

Four tests query the database, Cube, DBHub and the Streamlit page.
1. The first connects to PostgreSQL with each role and counts what it sees, then reads a copy of the masked view without `security_invoker`.
2. The second asks Cube the same questions through the REST API and the SQL API, with both identities.
3. The third sends five writes through both DBHub tools, then two `SELECT` statements with side effects and a write hidden in a function.
4. The fourth runs the Streamlit page of part 1 without a browser, in the test container (`streamlit.testing`), with its two profiles and through its three paths.

The reference value comes from the raw files: 150,000 orders, 59,522 of them in France.

### What we observe

**Scenario A**, excerpt from `output/demo_3_1_rls_postgres.json`:

| Role              | Read                                           | Result                                                                       |
| ----------------- | ---------------------------------------------- | ---------------------------------------------------------------------------- |
| `role_global`     | rows of `gold.fct_orders`                      | 150000                                                                       |
| `role_global`     | distinct countries                             | 4                                                                            |
| `role_manager_fr` | rows of `gold.fct_orders`                      | 59522                                                                        |
| `role_manager_fr` | distinct countries                             | 1                                                                            |
| `role_manager_fr` | `unit_cost` in `gold.fct_order_items`          | `InsufficientPrivilege: ERROR:  permission denied for table fct_order_items` |
| `role_manager_fr` | `customer_email` in `gold.dim_customers`       | `InsufficientPrivilege: ERROR:  permission denied for table dim_customers`   |
| `role_manager_fr` | `customer_email` through `gold.v_customers_masked` | `***@redacted`, for 19965 customers                                      |
| `role_manager_fr` | the same view, without `security_invoker`      | 150000 rows, 4 countries                                                     |

Options of the masked view: `security_invoker=true`.

**Observations**:
- The FR manager reads 59,522 rows and a single country.
- The global role reads 150,000 rows and 4 countries.
- `unit_cost` and `customer_email` on the tables return `InsufficientPrivilege`.
- Through the view, the address comes back as `***@redacted`, for the 19,965 customers that the policy leaves visible.
- The control, the same view without `security_invoker`, returns the 150,000 rows and the 4 countries to the FR manager: the option is what enforces the policy through the view.

**Scenario B**, excerpt from `output/demo_3_1_access_policy.json`.
Cube counts net orders here (`net_order_count`, 141,063 in total) whereas scenario A counted all the rows of `fct_orders`.
Both counts equal the reference value of their measure.

| Question                  | Identity     | REST API                                 | SQL API                                          |
| ------------------------- | ------------ | ---------------------------------------- | ------------------------------------------------ |
| net orders by country     | `global`     | FR 56022, DE 37418, ES 27774, US 19849   | same                                             |
| net orders by country     | `manager_fr` | FR 56022 only                            | FR 56022 only                                    |
| `unit_cost`               | `global`     | 3.79                                     | 3.79                                             |
| `unit_cost`               | `manager_fr` | error: hidden member ("hidden member")   | planning error: unknown identifier (`#unit_cost`) |
| `customer_email`          | `manager_fr` | `***@redacted`                           | `***@redacted`                                   |

Note: Through the REST API, the `global` profile reads the real address.

**Observations**:
- The row slicing and the column removal produce the same result through both paths.
- Removing `unit_cost` returns an explicit error: an agent that asks for this member gets a failure, which it cannot mistake for an empty value.

Both scenarios in the application, excerpts from `output/demo_3_1_streamlit_profiles.json`: net revenue and average order value displayed by the Streamlit page, identical through the three paths (SQL on the gold layer, Cube SQL API, Cube REST API).

| Profile      | Chosen country | Net revenue | Average order value | Identity displayed (SQL on the gold layer) |
| ------------ | -------------- | ----------- | ------------------- | ------------------------------------------ |
| `global`     | "(tous)" (all) | 74608735.31 | 528.90              | `role_global`                              |
| `global`     | FR             | 29623901.67 | 528.79              | `role_global`                              |
| `global`     | DE             | 18345209.66 | 490.28              | `role_global`                              |
| `manager_fr` | "(tous)" (all) | 29623901.67 | 528.79              | `role_manager_fr`                          |
| `manager_fr` | FR             | 29623901.67 | 528.79              | `role_manager_fr`                          |
| `manager_fr` | DE             | -           | -                   | `role_manager_fr`                          |

The 18 cells (2 profiles, 3 paths, 3 country choices) equal the reference value.
An FR manager who asks for Germany gets `-` through all three paths: PostgreSQL row-level security filters the SQL path, Cube's access policy the other two.

**DBHub**, excerpt from `output/demo_3_1_dbhub_readonly.json`.
The `role_global` role has the `SELECT` privilege on `gold.fct_orders`, but neither `INSERT` nor `DELETE`. Both tools read 150,000 orders.

| Write sent              | `execute_sql_gold_ro` (guardrail on)    | `execute_sql_gold_open` (guardrail off)                       |
| ----------------------- | --------------------------------------- | ------------------------------------------------------------- |
| insert                  | `READONLY_VIOLATION`                    | `EXECUTION_ERROR` : permission denied for table dim_customers |
| delete                  | `READONLY_VIOLATION`                    | `EXECUTION_ERROR` : permission denied for table fct_orders    |
| `DROP`                  | `READONLY_VIOLATION`                    | `EXECUTION_ERROR` : must be owner of table fct_orders         |
| multiple statements     | `READONLY_VIOLATION`                    | `EXECUTION_ERROR` : permission denied for table fct_orders    |
| write inside a `WITH`   | `READONLY_VIOLATION`                    | `EXECUTION_ERROR` : permission denied for table fct_orders    |

The `READONLY_VIOLATION` message: "Read-only mode is enabled. Only the following SQL operations are allowed: select, with, values, table, explain, show".
Through `execute_sql_gold_ro`: `select pg_notify(…)` and `select pg_advisory_lock(…)` go through, `select lo_create(0)` fails with "cannot execute `lo_create()` in a read-only transaction". These queries were sent to DBHub's HTTP endpoint without an authentication token.

**Observations**:
- With `gold_ro`, the five writes (insert, delete, `DROP`, multiple statements, write inside a `WITH`) are refused by DBHub with the `READONLY_VIOLATION` code.
- With `gold_open`, DBHub passes them on and it is PostgreSQL that refuses them (`permission denied`, `must be owner`), because the role does not have the privilege.
- One limitation: a `SELECT` that calls a function with side effects (`pg_notify`, `pg_advisory_lock`) gets through the filter. On the other hand, a writing function (`lo_create`) hidden in a `SELECT` is stopped by PostgreSQL's read-only transaction.
- Finally, DBHub's HTTP transport has no authentication by default: the test sends no token and the response comes through.

**Conclusion of this demo**: DBHub's read-only mode is a first barrier, which the database must back up with read-only privileges. In the test, it is this second barrier that stopped every write that DBHub let through.

### Replaying the demo

Commands:
```bash
# 1. Start Cube, Streamlit and DBHub (no effect if they are already running)
docker compose --profile semantic --profile bi-streamlit --profile mcp-postgres up -d --wait cube streamlit dbhub

# 2. Scenario A: the gold layer read as role_manager_fr, without a filter in the query; the unit cost; the masked view
printf '%s\n' "SELECT country, count(*) FROM gold.fct_orders GROUP BY country;" \
  "SELECT unit_cost FROM gold.fct_order_items LIMIT 1;" \
  "SELECT customer_email, count(*) FROM gold.v_customers_masked GROUP BY 1;" \
  | docker compose exec -T postgres sh -c 'PGPASSWORD="$PG_MANAGER_FR_PASSWORD" psql -h localhost -U role_manager_fr -d warehouse -e'

# 3. Scenario B: net orders per country, requested from Cube with the manager_fr token, then the unit cost
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token('manager_fr'))") && \
  curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/load \
  --data-urlencode 'query={"measures": ["commerce_metrics.net_order_count"], "dimensions": ["commerce_metrics.country"]}' \
  | jq '.data // .'
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token('manager_fr'))") && \
  curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/load \
  --data-urlencode 'query={"dimensions": ["commerce_metrics.unit_cost"], "limit": 1}' \
  | jq '{error}'

# 4. A DELETE sent to DBHub over the MCP protocol: guardrail on, then guardrail off (PostgreSQL refuses)
for tool in execute_sql_gold_ro execute_sql_gold_open; do \
  curl -s http://localhost:8080/mcp -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  --data "{\"jsonrpc\": \"2.0\", \"id\": 1, \"method\": \"tools/call\", \"params\": {\"name\": \"$tool\", \"arguments\": {\"sql\": \"delete from gold.fct_orders\"}}}" \
  | sed -n 's/^data: //p' | jq -r '.result.content[0].text' | jq -c "{tool: \"$tool\", success, code, error}"; \
done

# 5. The four demo tests: PostgreSQL row-level security, Cube access policy, DBHub, Streamlit profiles
docker compose --profile semantic --profile mcp-postgres run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_1_rls_postgres.py tests/test_demo_3_1_access_policy.py tests/test_demo_3_1_dbhub_readonly.py tests/test_demo_3_1_streamlit_profiles.py
```

Output of command #1:
```console
$ docker compose --profile semantic --profile bi-streamlit --profile mcp-postgres up -d --wait cube streamlit dbhub
 Container cslab-cube-1 Running 
 Container cslab-postgres-1 Running 
 Container cslab-streamlit-1 Running 
 Container cslab-dbhub-1 Creating 
 Container cslab-dbhub-1 Created 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-dbhub-1 Starting 
 Container cslab-dbhub-1 Started 
 Container cslab-postgres-1 Waiting 
 Container cslab-streamlit-1 Waiting 
 Container cslab-cube-1 Waiting 
 Container cslab-dbhub-1 Waiting 
 Container cslab-dbhub-1 Healthy 
 Container cslab-postgres-1 Healthy 
 Container cslab-cube-1 Healthy 
 Container cslab-streamlit-1 Healthy 
```

Output of command #2:
```console
$ printf '%s\n' "SELECT country, count(*) FROM gold.fct_orders GROUP BY country;" "SELECT unit_cost FROM gold.fct_order_items LIMIT 1;" "SELECT customer_email, count(*) FROM gold.v_customers_masked GROUP BY 1;" | docker compose exec -T postgres sh -c 'PGPASSWORD="$PG_MANAGER_FR_PASSWORD" psql -h localhost -U role_manager_fr -d warehouse -e'
SELECT country, count(*) FROM gold.fct_orders GROUP BY country;
 country | count 
---------+-------
 FR      | 59522
(1 row)

SELECT unit_cost FROM gold.fct_order_items LIMIT 1;
ERROR:  permission denied for table fct_order_items
SELECT customer_email, count(*) FROM gold.v_customers_masked GROUP BY 1;
 customer_email | count 
----------------+-------
 ***@redacted   | 19965
(1 row)

```

Output of command #3:
```console
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token('manager_fr'))") && curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/load --data-urlencode 'query={"measures": ["commerce_metrics.net_order_count"], "dimensions": ["commerce_metrics.country"]}' | jq '.data // .'
 Container cslab-tests-run-4df00c4196d6 Creating 
 Container cslab-tests-run-4df00c4196d6 Created 
[
  {
    "commerce_metrics.country": "FR",
    "commerce_metrics.net_order_count": "56022"
  }
]
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token('manager_fr'))") && curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/load --data-urlencode 'query={"dimensions": ["commerce_metrics.unit_cost"], "limit": 1}' | jq '{error}'
 Container cslab-tests-run-1786eaddd209 Creating 
 Container cslab-tests-run-1786eaddd209 Created 
{
  "error": "Error: You requested hidden member: 'commerce_metrics.unit_cost'. Please make it visible using `public: true`. Please note primaryKey fields are `public: false` by default: https://docs.cube.dev/reference/data-modeling/joins#setting-a-primary-key."
}
```

Output of command #4:
```console
$ for tool in execute_sql_gold_ro execute_sql_gold_open; do curl -s http://localhost:8080/mcp -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' --data "{\"jsonrpc\": \"2.0\", \"id\": 1, \"method\": \"tools/call\", \"params\": {\"name\": \"$tool\", \"arguments\": {\"sql\": \"delete from gold.fct_orders\"}}}" | sed -n 's/^data: //p' | jq -r '.result.content[0].text' | jq -c "{tool: \"$tool\", success, code, error}"; done
{"tool":"execute_sql_gold_ro","success":false,"code":"READONLY_VIOLATION","error":"Read-only mode is enabled. Only the following SQL operations are allowed: select, with, values, table, explain, show"}
{"tool":"execute_sql_gold_open","success":false,"code":"EXECUTION_ERROR","error":"permission denied for table fct_orders"}
```

Output of command #5:
```console
$ docker compose --profile semantic --profile mcp-postgres run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_1_rls_postgres.py tests/test_demo_3_1_access_policy.py tests/test_demo_3_1_dbhub_readonly.py tests/test_demo_3_1_streamlit_profiles.py
 Container cslab-tests-run-cda3d773d03d Creating 
 Container cslab-tests-run-cda3d773d03d Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 5 items

tests/test_demo_3_1_rls_postgres.py::test_manager_fr_sees_only_fr_and_no_cost_column PASSED [ 20%]
tests/test_demo_3_1_rls_postgres.py::test_view_without_security_invoker_bypasses_rls PASSED [ 40%]
tests/test_demo_3_1_access_policy.py::test_access_policy_rest_and_sql_api PASSED [ 60%]
tests/test_demo_3_1_dbhub_readonly.py::test_readonly_guardrail_and_postgres_second_layer PASSED [ 80%]
tests/test_demo_3_1_streamlit_profiles.py::test_streamlit_profiles_read_with_their_identity PASSED [100%]

============================== 5 passed in 10.22s ==============================
```

## Demo 3.2: When the rule changes (the propagation of "active customer")

This demo measures what a definition change costs.
The "active customer" rule goes from version 1 (at least one non-cancelled order in the last 30 days) to version 2 (at least two distinct non-cancelled orders in the last 90 days, positive paid minus refunded net amount, internal accounts excluded).
The lab counts the artifacts to modify in each scenario, then the time each consumer takes to return the new value.

**Demo card** (`./demo.sh 3.2`):
- Question: The definition of "active customer" goes from v1 to v2: how many artifacts change in scenario A and in scenario B, and how long does it take each consumer to return the v2 reference value?
- Prerequisites: `./demo.sh setup`, `curl` and `jq`
- Services: `postgres`, `cube`, `superset`, `metabase`, `streamlit`
- Access: the v1 rule (`cube/model/cubes/customers.yml`), the v2 rule (`cube/versions/customers.v2.yml`), scenario A (`scenario_a/v1` and `scenario_a/v2`), Superset (http://localhost:8088, `admin / admin`), Metabase (http://localhost:3000, `admin@cslab.org / admin`)
- Outputs: `output/demo_3_2_propagation.json`
- Validation: `./validate.sh 3.2`

### The protocol

The reference date is frozen in the generator (30 November 2026, 23:59:59): the rule does not depend on the time of the test.
The reference value comes from the pure Python computation, without dbt or Cube.

Excerpt from the `tests/truth.py#active_customers` file:
```python
def as_of() -> datetime:
    """Reference date of the 30/90-day windows, fixed by the generator (never now())."""
    return datetime.fromisoformat(json.loads((RAW_DIR / "MANIFEST.json").read_text())["as_of"])


def active_customers(version: str) -> int:
    """Customers counted as active, by version of the rule.

    v1: at least 1 non-cancelled order in the 30 days up to as_of.
    v2: at least 2 distinct non-cancelled orders in the 90 days up to as_of, net (paid - refunded)
        over those orders > 0, internal test orders excluded.
    Window: order_ts > as_of - N days and order_ts <= as_of.
    """
    orders, _, payments = data()
    net: dict[str, Decimal] = {}
    for oid, amount in payments:
        net[oid] = net.get(oid, Decimal("0")) + amount
    days, min_orders, internal_out = (30, 1, False) if version == "v1" else (90, 2, True)
    end = as_of()
    start = end - timedelta(days=days)
    per_customer: dict[str, list[Decimal]] = {}
    for oid, o in orders.items():
        if o["cancelled"] or (internal_out and o["internal"]) or not (start < o["ts"] <= end):
            continue
        per_customer.setdefault(o["customer"], []).append(net.get(oid, Decimal("0")))
    return sum(1 for amounts in per_customer.values()
               if len(amounts) >= min_orders and (version == "v1" or sum(amounts) > 0))
```

In scenario B, the rule lives in a Cube measure.
Here is version 1: excerpt from the `cube/model/cubes/customers.yml` file
```yaml
      - name: active_customers
        description: "Active customers, v1: at least 1 non-cancelled order in the last 30 days."
        type: count_distinct
        sql: >
          CASE WHEN {CUBE}.customer_id IN (
            SELECT customer_id FROM gold.fct_orders
            WHERE NOT is_cancelled
              AND order_ts > TIMESTAMP '2026-11-30 23:59:59' - INTERVAL '30 days' AND order_ts <= TIMESTAMP '2026-11-30 23:59:59'
            GROUP BY customer_id
            HAVING count(*) >= 1
          ) THEN {CUBE}.customer_id END
```

And version 2, which replaces the previous one: excerpt from the `cube/versions/customers.v2.yml` file
```yaml
      - name: active_customers
        description: "Active customers, v2: at least 2 distinct non-cancelled orders in the last 90 days, net paid − refunded > 0, excluding internal test orders."
        type: count_distinct
        sql: >
          CASE WHEN {CUBE}.customer_id IN (
            SELECT customer_id FROM gold.fct_orders
            WHERE NOT is_cancelled AND NOT is_internal_test
              AND order_ts > TIMESTAMP '2026-11-30 23:59:59' - INTERVAL '90 days' AND order_ts <= TIMESTAMP '2026-11-30 23:59:59'
            GROUP BY customer_id
            HAVING count(*) >= 2 AND sum(paid_amount - refunded_amount) > 0
          ) THEN {CUBE}.customer_id END
```

In scenario A, the rule is copied into four artifacts:
1. Superset's virtual dataset
2. Metabase's saved question
3. Streamlit's mode 1 query
4. the `rules.md` note.

Here is one of them, version 2: excerpt from the `scenario_a/v2/streamlit_mode1.sql` file
```sql
-- active_customers v2
SELECT count(*) AS active_customers FROM (
  SELECT customer_id FROM gold.fct_orders
  WHERE NOT is_cancelled AND NOT is_internal_test
    AND order_ts > TIMESTAMP '2026-11-30 23:59:59' - INTERVAL '90 days' AND order_ts <= TIMESTAMP '2026-11-30 23:59:59'
  GROUP BY customer_id
  HAVING count(*) >= 2 AND sum(paid_amount - refunded_amount) > 0
) t
```

The test pushes the four artifacts of a version into the tools, then reads back the value each one returns: excerpt from the `tests/test_demo_3_2_propagation.py` file
```python
def apply_scenario_a(version: str, superset, metabase, ids: dict) -> dict:
    """Push the artefacts of `version` to the tools and read each one back: the value each yields."""
    ids["superset"] = superset.set_virtual_dataset(ids["superset_db"], "active_customers_rule",
                                                   sql_of(version, "superset_dataset.sql"))
    ids["metabase"] = metabase.set_card(ids["metabase_db"], "active_customers_rule",
                                        sql_of(version, "metabase_card.sql"))
    out = {"superset_dataset": value(superset.sql(ids["superset_db"], superset.dataset_sql(ids["superset"]))),
           "metabase_card": value(metabase.run_card(ids["metabase"]))}
    with clients.gold() as conn:
        out["streamlit_mode1"] = value(clients.query(conn, sql_of(version, "streamlit_mode1.sql")))
        out["rules_md"] = value(clients.query(conn, sql_of(version, "rules.md")))
    return out
```

It then counts the files that differ between v1 and v2 in each scenario, copies `customers.v2.yml` in place of `customers.yml`, and queries the four readers of scenario B (Cube's SQL API, the REST API, Superset and Metabase, the last two connected to Cube's SQL API) every 0.5 seconds until they return the v2 reference value.
Before the switch, it turns on Metabase's adaptive time-to-live (TTL) cache on a saved question that reads Cube, and runs it until three consecutive cache hits.
After the switch, it watches this question for 30 seconds.
At the end, whatever the result, it turns the cache off and restores version 1.

### What we observe

Tables taken from `output/demo_3_2_propagation.json`.
Reference value as of 2026-11-30 23:59:59: "9,650" active customers in v1, "6,325" active customers in v2.

| Scenario | Reader                     | v1   | v2   | Delay after the switch (s) | Stale responses               |
| -------- | -------------------------- | ---- | ---- | -------------------------- | ----------------------------- |
| A        | Superset dataset           | 9650 | 6325 | —                          | —                             |
| A        | Metabase question          | 9650 | 6325 | —                          | —                             |
| A        | Streamlit, mode 1          | 9650 | 6325 | —                          | —                             |
| A        | `rules.md` (the SQL it contains) | 9650 | 6325 | —                          | —                             |
| B        | Cube SQL API               | 9650 | 6325 | 1.02                       | none                          |
| B        | Cube REST API              | 9650 | 6325 | 1.12                       | none                          |
| B        | Superset                   | 9650 | 6325 | 1.96                       | none                          |
| B        | Metabase                   | 9650 | 6325 | 2.10                       | none                          |
| B        | cached Metabase question   | —    | 9650 | never within 30 s          | 9650 on the last five reads   |

Impacted artifacts:
- Scenario A has 4 changes: `superset_dataset.sql`, `metabase_card.sql`, `streamlit_mode1.sql` and `rules.md`
- Scenario B has one change: `customers.yml`

```mermaid
flowchart LR
  R["Active customer<br/>v1 to v2"]
  subgraph sa["Scenario A: four files"]
    A1["superset_dataset.sql"]
    A2["metabase_card.sql"]
    A3["streamlit_mode1.sql"]
    A4["rules.md"]
  end
  subgraph sb["Scenario B: one file"]
    Y["customers.yml"]
  end
  R --> A1 & A2 & A3 & A4
  R --> Y
  Y --> C["SQL API, REST API,<br/>Superset, Metabase"]
  Y -.-> Q["Cached Metabase question:<br/>still 9650 after 30 s"]
```

**Observations**:
- **Number of artifacts touched**: 4 in scenario A, 1 in scenario B.
- **Values**: The result goes from "9,650" (v1) to "6,325" (v2). The four artifacts of A, once modified, return "6,325". The four readers of B (Cube SQL API, REST API, Superset, Metabase) return "6,325" after the file switch, with no stale response.
- **Delay without cache**: About 1 to 2 seconds depending on the path on this run (SQL API 1.02 s, REST API 1.12 s, Superset 1.96 s, Metabase 2.10 s).
- **With a cache**: A saved Metabase question, with an adaptive time-to-live cache, still returns "9,650" at the end of the 30 seconds of observation. The test keeps the last five reads, all stale. The update is "instantaneous" for readers without a cache, and delayed by Metabase's cache when it is active.


### Replaying the demo

Commands:
```bash
# 1. Start Cube and the BI tools, then declare the databases in Metabase (no effect if already done)
docker compose --profile semantic --profile bi-superset --profile bi-metabase --profile bi-streamlit up -d --wait cube superset metabase streamlit
docker compose --profile semantic run --rm -T tests python /lab/metabase/init_metabase.py

# 2. The active_customers measure in the current model (v1) and in version 2
grep -n -A10 'name: active_customers' cube/model/cubes/customers.yml cube/versions/customers.v2.yml

# 3. The number of active customers that Cube returns before the change (rule v1)
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && \
  curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/load \
  --data-urlencode 'query={"measures": ["commerce_metrics.active_customers"]}' | jq '.data // .'

# 4. The demo test: switches to v2, measures the propagation in A and in B, then restores v1 whatever the result
docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_2_propagation.py
```

Output of command #1:
```console
$ docker compose --profile semantic --profile bi-superset --profile bi-metabase --profile bi-streamlit up -d --wait cube superset metabase streamlit
 Container cslab-postgres-1 Running 
 Container cslab-superset-1 Running 
 Container cslab-metabase-1 Running 
 Container cslab-cube-1 Running 
 Container cslab-streamlit-1 Running 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-cube-1 Waiting 
 Container cslab-streamlit-1 Waiting 
 Container cslab-postgres-1 Waiting 
 Container cslab-superset-1 Waiting 
 Container cslab-metabase-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-streamlit-1 Healthy 
 Container cslab-superset-1 Healthy 
 Container cslab-metabase-1 Healthy 
 Container cslab-cube-1 Healthy 
$ docker compose --profile semantic run --rm -T tests python /lab/metabase/init_metabase.py
 Container cslab-tests-run-fb30256505b5 Creating 
 Container cslab-tests-run-fb30256505b5 Created 
metabase: already set up
```

Output of command #2:
```console
$ grep -n -A10 'name: active_customers' cube/model/cubes/customers.yml cube/versions/customers.v2.yml
cube/model/cubes/customers.yml:19:      - name: active_customers
cube/model/cubes/customers.yml-20-        description: "Active customers, v1: at least 1 non-cancelled order in the last 30 days."
cube/model/cubes/customers.yml-21-        type: count_distinct
cube/model/cubes/customers.yml-22-        sql: >
cube/model/cubes/customers.yml-23-          CASE WHEN {CUBE}.customer_id IN (
cube/model/cubes/customers.yml-24-            SELECT customer_id FROM gold.fct_orders
cube/model/cubes/customers.yml-25-            WHERE NOT is_cancelled
cube/model/cubes/customers.yml-26-              AND order_ts > TIMESTAMP '2026-11-30 23:59:59' - INTERVAL '30 days' AND order_ts <= TIMESTAMP '2026-11-30 23:59:59'
cube/model/cubes/customers.yml-27-            GROUP BY customer_id
cube/model/cubes/customers.yml-28-            HAVING count(*) >= 1
cube/model/cubes/customers.yml-29-          ) THEN {CUBE}.customer_id END
--
cube/versions/customers.v2.yml:19:      - name: active_customers
cube/versions/customers.v2.yml-20-        description: "Active customers, v2: at least 2 distinct non-cancelled orders in the last 90 days, net paid − refunded > 0, excluding internal test orders."
cube/versions/customers.v2.yml-21-        type: count_distinct
cube/versions/customers.v2.yml-22-        sql: >
cube/versions/customers.v2.yml-23-          CASE WHEN {CUBE}.customer_id IN (
cube/versions/customers.v2.yml-24-            SELECT customer_id FROM gold.fct_orders
cube/versions/customers.v2.yml-25-            WHERE NOT is_cancelled AND NOT is_internal_test
cube/versions/customers.v2.yml-26-              AND order_ts > TIMESTAMP '2026-11-30 23:59:59' - INTERVAL '90 days' AND order_ts <= TIMESTAMP '2026-11-30 23:59:59'
cube/versions/customers.v2.yml-27-            GROUP BY customer_id
cube/versions/customers.v2.yml-28-            HAVING count(*) >= 2 AND sum(paid_amount - refunded_amount) > 0
cube/versions/customers.v2.yml-29-          ) THEN {CUBE}.customer_id END
```

Output of command #3:
```console
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/load --data-urlencode 'query={"measures": ["commerce_metrics.active_customers"]}' | jq '.data // .'
 Container cslab-tests-run-49067ddec514 Creating 
 Container cslab-tests-run-49067ddec514 Created 
[
  {
    "commerce_metrics.active_customers": "9650"
  }
]
```

Output of command #4:
```console
$ docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_2_propagation.py
 Container cslab-tests-run-30f04f3a461a Creating 
 Container cslab-tests-run-30f04f3a461a Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 1 item

tests/test_demo_3_2_propagation.py::test_rule_change_propagation PASSED  [100%]

========================= 1 passed in 60.25s (0:01:00) =========================
```



## Demo 3.3: The OpenMetadata catalog

A catalog organizes the tables, their lineage, their documentation and their owners.
This demo checks two things on OpenMetadata 2.1.1: that it ingests the artifacts of dbt-core 1.12.8 and that it can carry a metric of the semantic layer.

**Demo card** (`./demo.sh 3.3`):
- Question: Does OpenMetadata 2.1.1 ingest the artifacts of dbt-core 1.12.8 (tables, lineage, descriptions, owner, tests)? Can it carry the metrics of the layer?
- Prerequisites: `./demo.sh governance` (OpenMetadata, Oxigraph, ingestion and projection), `curl` and `jq`
- Services: `postgres`, `cube`, `om-server` (with `om-mysql` and `om-elasticsearch`), `oxigraph`
- Access: OpenMetadata (http://localhost:8585, `admin@cslab.org / admin`, the tables are filed under the `cslab_warehouse` service)
- Outputs: `output/demo_3_3_ingestion_dbt.json`, `output/demo_3_3_metric_entity.json`
- Validation: `./validate.sh 3.3`

### The protocol

The documentation of OpenMetadata 2.1.x's dbt connector announces dbt Core 1.2 to 1.9.
The lab pins dbt-core 1.12.8, outside this range.
The test runs the PostgreSQL ingestion then the dbt one, with the build artifacts (`manifest.json` in schema v12, `catalog.json`, `run_results.json`), and reads what the catalog contains.

The ingestion script connects, substitutes the secrets into a temporary configuration file, then runs `metadata ingest` in the ingestion image, without Airflow.

Excerpt from the `governance/ingest.sh` file:
```bash
#!/bin/sh
# Runs inside the OpenMetadata ingestion image (no Airflow): log in as the lab admin, then run the
# workflows in order, recording the exit code of each in output/demo_3_3_ingestion_runs.json.
# Usage: docker compose --profile governance run --rm om-ingest
set -u
JWT=$(python - <<'PY'
import base64, json, urllib.request
body = json.dumps({"email": "admin@cslab.org", "password": base64.b64encode(b"admin").decode()}).encode()
req = urllib.request.Request("http://localhost:8585/api/v1/users/login", body, {"Content-Type": "application/json"})
print(json.load(urllib.request.urlopen(req))["accessToken"])
PY
)
OUT=/lab/output
{
  printf '{'
  first=1
  for wf in postgres dbt; do
    sed "s#__JWT__#$JWT#; s#__PGPASS__#$PG_GLOBAL_PASSWORD#" "/lab/governance/workflows/$wf.yaml" > "/tmp/$wf.yaml"
    metadata ingest -c "/tmp/$wf.yaml" > "$OUT/demo_3_3_ingest_$wf.log" 2>&1
    code=$?
    [ $first = 1 ] || printf ','
    first=0
    printf '"%s": %s' "$wf" "$code"
  done
  printf '}\n'
} > "$OUT/demo_3_3_ingestion_runs.json"
cat "$OUT/demo_3_3_ingestion_runs.json"
```


Excerpt from the `governance/workflows/dbt.yaml` file:
```yaml
# OpenMetadata dbt ingestion: manifest.json (dbt-core 1.12.8), catalog.json, run_results.json from the local file system.
source:
  type: dbt
  serviceName: cslab_warehouse
  sourceConfig:
    config:
      type: DBT
      dbtConfigSource:
        dbtConfigType: local
        dbtCatalogFilePath: /data/dbt-artifacts/catalog.json
        dbtManifestFilePath: /data/dbt-artifacts/manifest.json
        dbtRunResultsFilePath: /data/dbt-artifacts/run_results.json
      dbtUpdateDescriptions: true
sink:
  type: metadata-rest
  config: {}
workflowConfig:
  openMetadataServerConfig:
    hostPort: http://localhost:8585/api
    authProvider: openmetadata
    securityConfig:
      jwtToken: __JWT__
```

The first test reads the catalog back through its API and compares it with the manifest: tables, lineage, descriptions, owners, test cases, tags.
The second creates a metric entity through the API (`POST /api/v1/metrics`) with its expression, links the `fct_orders` table to the metric through lineage, reads this lineage back, then deletes the entity.

### What we observe

Tables taken from `output/demo_3_3_ingestion_dbt.json`.
The two ingestions, PostgreSQL then dbt, both exit with code 0, on a manifest in schema `v12.json` written by dbt 1.12.8.

The gold models of the manifest, in the catalog:

| Gold model              | In the catalog    | Description | Described columns | Owner        | Test cases      | Tags `PostgresPolicyTags.all_countries` and `.manager_fr`      |
| ----------------------- | ----------------- | ----------- | ----------------- | ------------ | --------------- | -------------------------------------------------------------- |
| `daily_category_margin` | yes               | yes         | 0                 | admin        | —               | yes                                                            |
| `daily_sales`           | yes               | yes         | 0                 | admin        | —               | yes                                                            |
| `dim_customers`         | yes               | yes         | 4                 | admin        | 3 (3 `Success`) | yes                                                            |
| `dim_products`          | yes               | yes         | 1                 | admin        | 2 (2 `Success`) | —                                                              |
| `fct_order_items`       | yes               | yes         | 2                 | admin        | 2 (2 `Success`) | yes                                                            |
| `fct_orders`            | yes               | yes         | 10                | admin        | 4 (4 `Success`) | yes                                                            |
| `fct_payments`          | yes               | yes         | 2                 | admin        | 2 (2 `Success`) | yes                                                            |
| `metricflow_time_spine` | yes               | yes         | 0                 | —            | —               | —                                                              |
| `v_customers_masked`    | yes               | yes         | 0                 | admin        | —               | —                                                              |

**Observations**:
- Both ingestions exit with code 0 and zero errors.
- The nine gold models of the manifest appear in the catalog, and six upstream lineage edges point into the gold layer.
- Six tables carry two tags, `PostgresPolicyTags.all_countries` and `PostgresPolicyTags.manager_fr`.
- These are the RLS policies of demo 3.1, set by the dbt macro `gold_access` on these six tables, which the PostgreSQL workflow ingested as tags. The dbt project itself declares no tag.
- What the dbt project documents in `schema.yml` also comes through: the nine models described in the project are described in the catalog.
- The described columns arrive too: 19 across five models, as many per model as in the manifest (ten for `fct_orders`). The other four models have no described column in the project.
- The owner, declared by an email address in `meta.openmetadata.owner`, is resolved to the OpenMetadata `admin` user on the eight models that declare it.
- Each table carries exactly the dbt tests of its model, that is 13 test cases on 5 tables, all successful at the last `dbt build`.
- The thirteen "table not found" warnings concern the ten `raw` and `silver` nodes and the three `on-run-end` hooks: the schema filter of the PostgreSQL workflow only keeps the gold layer, so these nodes have no table to link.


The metric entity, excerpt from `output/demo_3_3_metric_entity.json`:

| Step                                                    | Result                                                                                                                                                                                                                                                     |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| creation (`POST /api/v1/metrics`)                       | 201                                                                                                                                                                                                                                                        |
| fields of the entity read back                          | `createdAt`, `createdBy`, `deleted`, `description`, `entityStatus`, `fullyQualifiedName`, `href`, `id`, `metricExpression`, `metricType`, `name`, `owners`, `provider`, `relatedMetrics`, `tags`, `unitOfMeasurement`, `updatedAt`, `updatedBy`, `version` |
| expression read back                                    | `count_distinct(customer_id) over non-cancelled orders` (SQL)                                                                                                                                                                                              |
| lineage `fct_orders` → metric (`PUT /api/v1/lineage`)   | 200                                                                                                                                                                                                                                                        |
| upstream of the metric, read back                       | `cslab_warehouse.warehouse.gold.fct_orders`                                                                                                                                                                                                                |

**Observations**:
- The creation returns 201.
- The entity carries an expression (`metricExpression`), a type, a unit, owners, tags and related metrics. It carries no value field: the catalog describes the metric but does not compute it.
- The lineage relationship (`PUT /api/v1/lineage`) returns 200 and can be read back: `fct_orders` appears as upstream of the metric.
- The test set neither the granularity nor the attached assets, so these fields are neither proven nor disproven here.

The lab has no synchronization between Cube and the catalog.

### Replaying the demo

Commands:
```bash
# 1. The exit code of the two ingestions (0: success)
cat output/demo_3_3_ingestion_runs.json

# 2. The gold tables in the catalog and their tags, which are the PostgreSQL RLS policies (REST API, admin password base64-encoded)
TOKEN=$(curl -s http://localhost:8585/api/v1/users/login -H 'Content-Type: application/json' \
  --data '{"email": "admin@cslab.org", "password": "YWRtaW4="}' | jq -r .accessToken) && \
  curl -s -H "Authorization: Bearer $TOKEN" 'http://localhost:8585/api/v1/tables?limit=100&fields=tags' \
  | jq -c '.data[] | select(.fullyQualifiedName | contains(".gold.")) | {table: .fullyQualifiedName, tags: [.tags[]?.tagFQN]}'

# 3. The two demo tests: the dbt ingestion read back from the catalog, then a Metric entity created, read and deleted
docker compose --profile governance run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_3_ingestion_dbt.py tests/test_demo_3_3_metric_entity.py
```

Output of command #1:
```console
$ cat output/demo_3_3_ingestion_runs.json
{"postgres": 0,"dbt": 0}
```

Output of command #2:
```console
$ TOKEN=$(curl -s http://localhost:8585/api/v1/users/login -H 'Content-Type: application/json' --data '{"email": "admin@cslab.org", "password": "YWRtaW4="}' | jq -r .accessToken) && curl -s -H "Authorization: Bearer $TOKEN" 'http://localhost:8585/api/v1/tables?limit=100&fields=tags' | jq -c '.data[] | select(.fullyQualifiedName | contains(".gold.")) | {table: .fullyQualifiedName, tags: [.tags[]?.tagFQN]}'
{"table":"cslab_warehouse.warehouse.gold.daily_category_margin","tags":["PostgresPolicyTags.all_countries","PostgresPolicyTags.manager_fr"]}
{"table":"cslab_warehouse.warehouse.gold.daily_sales","tags":["PostgresPolicyTags.all_countries","PostgresPolicyTags.manager_fr"]}
{"table":"cslab_warehouse.warehouse.gold.dim_customers","tags":["PostgresPolicyTags.all_countries","PostgresPolicyTags.manager_fr"]}
{"table":"cslab_warehouse.warehouse.gold.dim_products","tags":[]}
{"table":"cslab_warehouse.warehouse.gold.fct_order_items","tags":["PostgresPolicyTags.all_countries","PostgresPolicyTags.manager_fr"]}
{"table":"cslab_warehouse.warehouse.gold.fct_orders","tags":["PostgresPolicyTags.all_countries","PostgresPolicyTags.manager_fr"]}
{"table":"cslab_warehouse.warehouse.gold.fct_payments","tags":["PostgresPolicyTags.all_countries","PostgresPolicyTags.manager_fr"]}
{"table":"cslab_warehouse.warehouse.gold.metricflow_time_spine","tags":[]}
{"table":"cslab_warehouse.warehouse.gold.v_customers_masked","tags":[]}
```

Output of command #3:
```console
$ docker compose --profile governance run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_3_ingestion_dbt.py tests/test_demo_3_3_metric_entity.py
 Container cslab-tests-run-bdd7f4cf50ff Creating 
 Container cslab-tests-run-bdd7f4cf50ff Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 2 items

tests/test_demo_3_3_ingestion_dbt.py::test_dbt_artefacts_ingested PASSED [ 50%]
tests/test_demo_3_3_metric_entity.py::test_metric_entity PASSED          [100%]

============================== 2 passed in 1.38s ===============================
```

In OpenMetadata (http://localhost:8585), the ingested tables are filed under the `cslab_warehouse` service.

Logging in to OpenMetadata:
[![OpenMetadata welcome sign-in page: Email (admin@cslab.org) and Password fields, Sign in button](/blog/web/20270101_Blog_CoucheSemantique_A3_01.png "Logging in to OpenMetadata")](/blog/web/20270101_Blog_CoucheSemantique_A3_01.png)

Data quality:
[![OpenMetadata, Data Quality, Summary tab: 9 tables of which 5 covered, 5 healthy assets and 13 test cases, all passing](/blog/web/20270101_Blog_CoucheSemantique_A3_02.png "Data quality in OpenMetadata")](/blog/web/20270101_Blog_CoucheSemantique_A3_02.png)

Data lineage:
[![OpenMetadata lineage of the gold schema: fct_orders feeds daily_sales, fct_order_items and fct_payments; dim_customers feeds v_customers_masked](/blog/web/20270101_Blog_CoucheSemantique_A3_03.png "Data lineage in OpenMetadata")](/blog/web/20270101_Blog_CoucheSemantique_A3_03.png)

Explore:
[![OpenMetadata Explorer, gold schema: 9 tables, including fct_orders, fct_order_items and fct_payments; fct_orders detail panel and its quality tests](/blog/web/20270101_Blog_CoucheSemantique_A3_04.png "Exploring data in OpenMetadata")](/blog/web/20270101_Blog_CoucheSemantique_A3_04.png)



## Demo 3.4: The lab's ontology

In the lab, the ontology is short and written by hand.
This demo checks that Oxigraph holds exactly the vocabulary of the file, and that the projection of the Cube model and of the contracts only uses this vocabulary.

**Demo card** (`./demo.sh 3.4`):
- Question: Does Oxigraph hold exactly the vocabulary of `governance/ontology.ttl`, and does the projection of the Cube model and of the contracts use only this vocabulary?
- Prerequisites: `./demo.sh governance` (the synchronization loads the ontology and the projection), `curl` and `jq`
- Services: `postgres`, `oxigraph`
- Access: Oxigraph (SPARQL: http://localhost:7878/query, the ontology: `governance/ontology.ttl`)
- Outputs: `output/demo_3_4_ontology.json`
- Validation: `./validate.sh 3.4`

### The protocol

The ontology declares five classes (cube, metric, table, contract, order) and nine properties.

Excerpt from the `governance/ontology.ttl` file:
```turtle
@prefix s:    <https://cslab.example/onto#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix owl:  <http://www.w3.org/2002/07/owl#> .
@prefix xsd:  <http://www.w3.org/2001/XMLSchema#> .

# Ontology of the cslab lab: the semantic layer (Cube model) and the contracts it must respect.
s:Cube     a owl:Class ; rdfs:comment "A cube of the Cube model (cube/model/cubes/*.yml)." .
s:Metric   a owl:Class ; rdfs:comment "A measure of a cube." .
s:Table    a owl:Class ; rdfs:comment "A gold table read by a cube or a measure." .
s:Contract a owl:Class ; rdfs:comment "A service contract (data/unstructured_docs/contrat_*.md)." .
s:Order    a owl:Class ; rdfs:comment "An order that went through a partial refund." .

s:definedIn          a owl:ObjectProperty ; rdfs:domain s:Metric   ; rdfs:range s:Cube .
s:dependsOn          a owl:ObjectProperty ; rdfs:domain s:Metric   ; rdfs:range s:Metric ;
                     rdfs:comment "The measure formula references the other measure ({member} or {cube.member})." .
s:readsTable         a owl:ObjectProperty ; rdfs:range s:Table ;
                     rdfs:comment "A cube (sql_table) or a measure (gold.<table> in its SQL) reads this table." .
s:slaCode            a owl:DatatypeProperty ; rdfs:domain s:Contract ; rdfs:range xsd:string .
s:partialRefundCap   a owl:DatatypeProperty ; rdfs:domain s:Contract ; rdfs:range xsd:decimal ;
                     rdfs:comment "Article 2: share of the gross items revenue a partial refund may not exceed." .
s:customerSla        a owl:DatatypeProperty ; rdfs:domain s:Order    ; rdfs:range xsd:string .
s:grossItemsAmount   a owl:DatatypeProperty ; rdfs:domain s:Order    ; rdfs:range xsd:decimal .
s:refundedAmount     a owl:DatatypeProperty ; rdfs:domain s:Order    ; rdfs:range xsd:decimal .
s:isInternalTest     a owl:DatatypeProperty ; rdfs:domain s:Order    ; rdfs:range xsd:boolean .
```

The synchronization loads this file into Oxigraph with the projection: the cubes and measures of the Cube model, the contracts, and the partially refunded orders.
A script then reads the vocabulary back from the file then from Oxigraph, and queries the projection with three SPARQL queries: the nodes by class, the triples by property, and the objects of a property that do not have the type of its range (`rdfs:range`).

Excerpt from the `examples/demo_3_4_ontology.py` file:
```python
PREFIXES = """PREFIX s: <https://cslab.example/onto#>
PREFIX owl: <http://www.w3.org/2002/07/owl#>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
"""
VOCABULARY = PREFIXES + """SELECT ?term ?kind WHERE {
  VALUES ?kind { owl:Class owl:ObjectProperty owl:DatatypeProperty }
  ?term a ?kind . FILTER(STRSTARTS(STR(?term), STR(s:)))
}"""
NODES_BY_CLASS = PREFIXES + """SELECT ?class (COUNT(?node) AS ?n) WHERE {
  ?node a ?class . FILTER(STRSTARTS(STR(?node), "https://cslab.example/data/"))
} GROUP BY ?class"""
PROPERTIES_USED = PREFIXES + """SELECT ?p (COUNT(*) AS ?n) WHERE {
  ?node ?p ?o . FILTER(STRSTARTS(STR(?node), "https://cslab.example/data/") && ?p != rdf:type)
} GROUP BY ?p"""
RANGE_UNTYPED = PREFIXES + """SELECT ?p (COUNT(DISTINCT ?o) AS ?n) WHERE {
  ?p a owl:ObjectProperty ; rdfs:range ?range . ?node ?p ?o . FILTER NOT EXISTS { ?o a ?range }
} GROUP BY ?p"""
```

The tests of this demo and of demo 3.5 check that the graph uses this vocabulary, that the projection is faithful to the Cube model and that the queries return what is expected. None of them seeks to validate whether the ontology is the right one.

### What we observe

Tables taken from `output/demo_3_4_ontology.json`.

| Terms                | Declared in `ontology.ttl`                                                                           | In Oxigraph   |
| -------------------- | ---------------------------------------------------------------------------------------------------- | ------------- |
| classes              | `Contract`, `Cube`, `Metric`, `Order`, `Table`                                                       | identical     |
| object properties    | `definedIn`, `dependsOn`, `readsTable`                                                               | identical     |
| datatype properties  | `customerSla`, `grossItemsAmount`, `isInternalTest`, `partialRefundCap`, `refundedAmount`, `slaCode` | identical     |

| Class      | Nodes |
| ---------- | ----- |
| `Contract` | 3     |
| `Cube`     | 4     |
| `Metric`   | 17    |
| `Order`    | 12000 |
| `Table`    | none  |

| Property           | Triples  |
| ------------------ | -------- |
| `customerSla`      | 12000    |
| `definedIn`        | 17       |
| `dependsOn`        | 16       |
| `grossItemsAmount` | 12000    |
| `isInternalTest`   | 12000    |
| `partialRefundCap` | 3        |
| `readsTable`       | 5        |
| `refundedAmount`   | 12000    |
| `slaCode`          | 3        |

**Observations**:
- Oxigraph holds the five classes and nine properties of the file, no more and no less, and the projection uses no other term.
- The 12,000 orders are all those with the "partial refund" status, test orders included, flagged by `isInternalTest`. The query of demo 3.5 discards these 124 test orders and checks the remaining 11,876 against their contract.
- No node carries the `Table` class: the five `readsTable` triples point to four tables that the projection names without typing them. The graph accepts them.
- In RDFS, the `readsTable` property declares that its object is a table: the graph infers the type from it, but checks nothing. A misnamed table would be accepted like the others. Only an explicit query or a separate validation (SHACL) would spot it.

### Replaying the demo

Commands:
```bash
# 1. The number of nodes of the projection per class of the ontology
curl -s http://localhost:7878/query -H 'Content-Type: application/sparql-query' -H 'Accept: application/sparql-results+json' \
  --data-binary 'SELECT ?class (COUNT(?node) AS ?n) WHERE { ?node a ?class . FILTER(STRSTARTS(STR(?node), "https://cslab.example/data/")) } GROUP BY ?class' \
  | jq -c '.results.bindings[] | {class: .class.value, n: .n.value}'

# 2. The vocabulary of the file against that of Oxigraph, the classes and properties used by the projection
docker compose --profile governance run --rm -T tests python examples/demo_3_4_ontology.py

# 3. The demo test
docker compose --profile governance run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_4_ontology.py
```

Output of command #1:
```console
$ curl -s http://localhost:7878/query -H 'Content-Type: application/sparql-query' -H 'Accept: application/sparql-results+json' --data-binary 'SELECT ?class (COUNT(?node) AS ?n) WHERE { ?node a ?class . FILTER(STRSTARTS(STR(?node), "https://cslab.example/data/")) } GROUP BY ?class' | jq -c '.results.bindings[] | {class: .class.value, n: .n.value}'
{"class":"https://cslab.example/onto#Cube","n":"4"}
{"class":"https://cslab.example/onto#Contract","n":"3"}
{"class":"https://cslab.example/onto#Order","n":"12000"}
{"class":"https://cslab.example/onto#Metric","n":"17"}
```

Output of command #2:
```console
$ docker compose --profile governance run --rm -T tests python examples/demo_3_4_ontology.py
 Container cslab-tests-run-9b22c7b0516f Creating 
 Container cslab-tests-run-9b22c7b0516f Created 
{
[…]
  "nodes_by_class": {
    "Contract": 3,
    "Cube": 4,
    "Metric": 17,
    "Order": 12000
  },
  "triples_by_property": {
    "customerSla": 12000,
    "definedIn": 17,
    "dependsOn": 16,
    "grossItemsAmount": 12000,
    "isInternalTest": 12000,
    "partialRefundCap": 3,
    "readsTable": 5,
    "refundedAmount": 12000,
    "slaCode": 3
  },
  "objects_without_range_type": {
    "readsTable": 4
  }
}
```

Output of command #3:
```console
$ docker compose --profile governance run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_4_ontology.py
 Container cslab-tests-run-586da638edf3 Creating 
 Container cslab-tests-run-586da638edf3 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 2 items

tests/test_demo_3_4_ontology.py::test_oxigraph_holds_the_declared_vocabulary PASSED [ 50%]
tests/test_demo_3_4_ontology.py::test_projection_uses_only_declared_terms PASSED [100%]

============================== 2 passed in 0.20s ===============================
```


## Demo 3.5: Projecting the layer into RDF

The graph of demo 3.4 is used here for two questions that a BI tool handles poorly: which metrics depend on a table, directly or through another metric, and which orders break a rule written in prose in a contract.
Each SPARQL answer is compared with a reference computed without RDF.

**Demo card** (`./demo.sh 3.5`):
- Question: Does a SPARQL query on the projected Cube model say which metrics depend on payments, as Cube itself does? Does it find the partial refunds that exceed the cap written in the contract?
- Prerequisites: `./demo.sh governance` (Cube, Oxigraph and the projection), `curl` and `jq`
- Services: `postgres`, `cube`, `oxigraph`
- Access: Oxigraph (SPARQL: http://localhost:7878/query, the queries: `governance/queries/*.rq`)
- Outputs: `output/demo_3_5_sparql_dependencies.json`, `output/demo_3_5_contract_gap.json`
- Validation: `./validate.sh 3.5`

### The protocol

A script reads the files of the Cube model and derives triples from them: which metrics exist, in which cube, which other metrics they depend on (`{member}` or `{cube.member}` references in their formula) and which gold layer tables they read.
It loads the result into Oxigraph, an open source database made for storing triples (subject, predicate, object) and querying them with SPARQL 1.1, the RDF query language.

Excerpt from the `governance/sync_to_oxigraph.py` file:
```python
def cube_triples(model_dir: str) -> list[str]:
    """Cubes, measures, definedIn, dependsOn (references {m} and {cube.m}) and readsTable (gold.<table>)."""
    out, measures = [], {}
    cubes = []
    for path in sorted(glob.glob(f"{model_dir}/cubes/*.yml")):
        text = re.sub(r"^\{%.*%\}\s*$", "", open(path).read(), flags=re.M)  # Jinja env switches
        cubes += yaml.safe_load(text)["cubes"]
    for cube in cubes:
        c = iri("cube", cube["name"])
        out.append(f"{c} {RDF_TYPE} <{S}Cube> .")
        if cube.get("sql_table"):
            out.append(f"{c} <{S}readsTable> {iri('table', cube['sql_table'].split('.')[-1])} .")
        for m in cube.get("measures", []):
            measures[(cube["name"], m["name"])] = m
    for (cname, mname), m in measures.items():
        node = iri("metric", f"{cname}.{mname}")
        out.append(f"{node} {RDF_TYPE} <{S}Metric> .")
        out.append(f"{node} <{S}definedIn> {iri('cube', cname)} .")
        sql = " ".join([str(m.get("sql", ""))] + [f["sql"] for f in m.get("filters", [])])
        for table in set(re.findall(r"gold\.([a-z_]+)", sql)):
            out.append(f"{node} <{S}readsTable> {iri('table', table)} .")
        for ref_cube, ref_member in REF.findall(sql):
            if ref_cube == "" and ref_member == "CUBE":
                continue
            target = (ref_cube or cname, ref_member)
            if target in measures and target != (cname, mname):
                out.append(f"{node} <{S}dependsOn> {iri('metric', '.'.join(target))} .")
    return out
```

The script produces 60 triples for the Cube model, 9 for the contracts and 60,000 for the orders with a partial refund.
The graph keeps 59 triples of the model, because a `dependsOn` from `order_items.gross_margin_pct` to `items_gross_revenue` is emitted twice.
A single entry point links what was separated: the Cube model, the SLA contracts written in prose, and the data.

**Question 1: which metrics depend on `payments`?**
A SPARQL query with a property path (`dependsOn*`, zero or more hops) walks up any direct or indirect dependency.

Excerpt from the `governance/queries/metrics_depending_on_payments.rq` file:
```sparql
# Which metrics depend on the payments cube, directly or through another metric?
PREFIX s: <https://cslab.example/onto#>
PREFIX cube: <https://cslab.example/data/cube/>
SELECT DISTINCT ?metric
WHERE {
  ?metric s:dependsOn* ?base .
  ?base s:definedIn cube:payments .
}
ORDER BY ?metric
```

To know whether the SPARQL answer is right, the test compares it with a reference independent of the graph: the SQL that Cube itself generates.
For each measure of the `commerce_metrics` view, it asks Cube for this SQL, looks at whether it reads the `fct_payments` table, then checks that the list obtained is the same as that of the query.


**Question 2: does the data comply with the contract?**
Three fictitious SLA contracts, written as text, cap the partial refund of an order at a share of the gross revenue of its lines: 10% for the `SLA-4H` code, 5% for `SLA-24H`, 2% for `SLA-72H`.
The script reads this cap from the text of article 2 of each contract (the contracts are written in French).

Excerpt from the `governance/sync_to_oxigraph.py` file:
```python
def contract_triples(docs_dir: str) -> list[str]:
    """One Contract per contrat_<code>.md; the cap is read from article 2 ('ne peut pas dépasser 5 %')."""
    out = []
    for path in sorted(glob.glob(f"{docs_dir}/contrat_*.md")):
        text = open(path).read()
        code = re.search(r"code (SLA-\d+H)", text).group(1)
        article2 = text.split("## Article 2")[1].split("## Article 3")[0]
        cap = int(re.search(r"dépasser (\d+) %", article2).group(1)) / 100
        node = iri("contract", code)
        out += [f"{node} {RDF_TYPE} <{S}Contract> .", f"{node} <{S}slaCode> {lit(code)} .",
                f"{node} <{S}partialRefundCap> {lit(f'{cap:.2f}', 'decimal')} ."]
    return out
```

The query compares each partial refund with the cap of its contract, internal test accounts excluded, as in the metrics.

Excerpt from the `governance/queries/refund_cap_breaches.rq` file:
```sparql
# Partial refunds above the cap written in the contract of the customer's SLA code (article 2).
# Internal test orders are excluded, as in the metrics of the semantic layer.
PREFIX s: <https://cslab.example/onto#>
SELECT ?order ?sla
WHERE {
  ?order a s:Order ;
         s:customerSla ?sla ;
         s:grossItemsAmount ?gross ;
         s:refundedAmount ?refunded ;
         s:isInternalTest false .
  ?contract a s:Contract ;
            s:slaCode ?sla ;
            s:partialRefundCap ?cap .
  FILTER (?refunded > ?cap * ?gross)
}
ORDER BY ?order
```

The second test compares the set of orders found with the result of `tests/truth.py`, which reads the raw CSV files of the dataset.

### What we observe

**Question 1**, taken from `output/demo_3_5_sparql_dependencies.json`.

It returns 7 metrics: `payments.collected_amount`, `payments.net_revenue`, `payments.net_revenue_share`, `payments.net_revenue_share_all_countries`, `payments.net_revenue_total`, `payments.net_revenue_total_all_countries` and `orders.aov_net`.

The last one is defined in the `orders` cube, but its numerator is `net_revenue`: the dependency is indirect, and the query finds it because it follows the chain.

Of the 12 measures exposed by the `commerce_metrics` view, 5 read `fct_payments` in the generated SQL and 7 do not. The RDF projection agrees on all 12.

| Exposed measure                   | Cube's SQL reads `fct_payments` | SPARQL says "depends" |
| --------------------------------- | ------------------------------- | --------------------- |
| `aov_net`                         | yes                             | yes                   |
| `collected_amount`                | yes                             | yes                   |
| `net_revenue`                     | yes                             | yes                   |
| `net_revenue_share`               | yes                             | yes                   |
| `net_revenue_share_all_countries` | yes                             | yes                   |
| `active_customers`                | no                              | no                    |
| `gross_margin_pct`                | no                              | no                    |
| `items_gross_revenue`             | no                              | no                    |
| `net_order_count`                 | no                              | no                    |
| `revenue_share`                   | no                              | no                    |
| `revenue_share_all_categories`    | no                              | no                    |
| `shipping_revenue`                | no                              | no                    |

**Limitations**: the reference of the test is the SQL that Cube generates, and not a hand-written list. The two internal totals (`net_revenue_total` and its variant) are not exposed by the view, so the comparison does not cover them. The model and the ontology come from the same hand: the test proves that the projection faithfully reproduces the model, not that the model is right.

**Question 2**, taken from `output/demo_3_5_contract_gap.json`.

Cap breaches, by SLA code:

| SLA code  | SPARQL | Reference value     |
| --------- | ------ | ------------------- |
| `SLA-4H`  | 823    | 823                 |
| `SLA-24H` | 4276   | 4276                |
| `SLA-72H` | 3281   | 3281                |
| total     | 8380   | 8380                |

Orders checked by the reference value: "11,876".
Same set of orders on both sides: yes.

**Observations**:
- Out of "11,876" partially refunded orders, "8,380" exceed the cap of their contract: "4,276" for `SLA-24H`, "823" for `SLA-4H`, "3,281" for `SLA-72H`.
- An independent computation in Python, which takes the caps as constants and goes through neither dbt nor RDF, finds the same numbers and the same set of orders.
- The test shows two things: a question that crosses a contract text and a fact table is asked in a single query, and this query returns the same set of orders as the reference computation.


### Replaying the demo

Commands:
```bash
# 1. Question 1: the metrics that depend on the payments cube, directly or through another metric
curl -s http://localhost:7878/query -H 'Content-Type: application/sparql-query' -H 'Accept: application/sparql-results+json' \
  --data-binary @governance/queries/metrics_depending_on_payments.rq \
  | jq -r '.results.bindings[].metric.value'

# 2. Question 2: partial refunds above the contract cap, counted per SLA code
curl -s http://localhost:7878/query -H 'Content-Type: application/sparql-query' -H 'Accept: application/sparql-results+json' \
  --data-binary @governance/queries/refund_cap_breaches.rq \
  | jq -c '[.results.bindings[].sla.value] | group_by(.) | map({sla: .[0], orders: length})'

# 3. The two demo tests: answer 1 against the SQL that Cube generates, answer 2 against the reference value
docker compose --profile governance --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_5_sparql_dependencies.py tests/test_demo_3_5_contract_gap.py
```

Output of command #1:
```console
$ curl -s http://localhost:7878/query -H 'Content-Type: application/sparql-query' -H 'Accept: application/sparql-results+json' --data-binary @governance/queries/metrics_depending_on_payments.rq | jq -r '.results.bindings[].metric.value'
https://cslab.example/data/metric/orders.aov_net
https://cslab.example/data/metric/payments.collected_amount
https://cslab.example/data/metric/payments.net_revenue
https://cslab.example/data/metric/payments.net_revenue_share
https://cslab.example/data/metric/payments.net_revenue_share_all_countries
https://cslab.example/data/metric/payments.net_revenue_total
https://cslab.example/data/metric/payments.net_revenue_total_all_countries
```

Output of command #2:
```console
$ curl -s http://localhost:7878/query -H 'Content-Type: application/sparql-query' -H 'Accept: application/sparql-results+json' --data-binary @governance/queries/refund_cap_breaches.rq | jq -c '[.results.bindings[].sla.value] | group_by(.) | map({sla: .[0], orders: length})'
[{"sla":"SLA-24H","orders":4276},{"sla":"SLA-4H","orders":823},{"sla":"SLA-72H","orders":3281}]
```

Output of command #3:
```console
$ docker compose --profile governance --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_3_5_sparql_dependencies.py tests/test_demo_3_5_contract_gap.py
 Container cslab-tests-run-7a3cf502fbf4 Creating 
 Container cslab-tests-run-7a3cf502fbf4 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 2 items

tests/test_demo_3_5_sparql_dependencies.py::test_metrics_depending_on_payments PASSED [ 50%]
tests/test_demo_3_5_contract_gap.py::test_refund_cap_breaches PASSED     [100%]

============================== 2 passed in 5.98s ===============================
```



## Stopping and cleaning up

`./demo.sh stop` stops and removes the containers, including those of OpenMetadata and Oxigraph. The volumes remain, including that of the Oxigraph graph. The catalog has no named volume in `compose.yaml`: `./demo.sh governance` rebuilds it through ingestion at each startup.
`./demo.sh reset` also removes the volumes.

# Summary

## Benefits, demonstrated

- **An access rule written once in the database protects every tool that connects to it with its reader's identity**:
    - With `security_invoker`, the masked view respects the row policy. Without this option, it bypasses it.
- **Cube applies the same policy through both of its interfaces**:
    - REST and SQL return the same slice, the same error and the same mask.
- **The catalog ingests the dbt 1.12.8 gold layer without errors**:
    - With lineage, descriptions, owner and tests, even outside the documented version range.
- **A question that crosses a contract and the data is asked in one query**:
    - And returns the same set as an independent computation.
- **A rule change touches one file in scenario B (Cube), against four in scenario A**:
    - And readers without a cache follow within seconds.

## Drawbacks and hidden complexity

- **B's access rule only protects Cube's door**:
    - In the database, the `cube_reader` role reads all rows, so any other path to the database must be closed.
- **Metabase's row-level security is a paid feature**:
    - Scenario A must carry it in PostgreSQL and manage one connection per role.
- **An agent's read-only mode is not enough**:
    - It lets through `SELECT` statements with side effects, and DBHub's HTTP transport has no authentication by default.
- **The catalog describes without computing**:
    - A Metric entity has no value field, and nothing signals that a rule has changed in Cube.
- **The RDF projection is a copy to keep up to date**:
    - The Cube model and the graph live separately. The lab resynchronizes them with a script.
- **A BI cache delays propagation**:
    - Metabase's stale response holds for at least 30 seconds.

## When to do without a "business" data catalog, an ontology or an access rule in the layer

### A "business" data catalog

- The data warehouse has a few dozen tables and their owners know each other: a documentation file versioned with the dbt project is enough.

### An ontology

- No question crosses a text (contract, policy) with the data, and no agent needs a map of the domain.
- The dependencies fit in a table: a recursive query is enough.
- Nobody keeps the synchronization up to date: the graph copies the Cube model and, without regeneration at each change, describes a model that no longer exists, and nothing signals it.


### An access rule in Cube

- The BI tools still read the database directly. The rule must then stay in the database: written in Cube alone, it leaves every direct read open.

