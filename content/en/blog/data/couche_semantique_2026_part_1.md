---
Categories : ["Data"]
Tags : ["Semantic Layer","Cube","dbt","PostgreSQL","Superset","Metabase"]
series : ["Couche Semantique 2026"]
series_order : 1
title : "Semantic Layer 2026 (1/5): Why a semantic layer"
date : 2026-12-17
draft : true
toc: true
---

This five-part series takes stock, as of late 2026, of the semantic layer in a data platform: where to put the definition of a metric, how to write it only once, govern it, open it to AI agents and choose a tool.

In this first part, we are going to lay out the problem that justifies a semantic layer: a single metric, net revenue, defined differently depending on the tool that computes it. We will see what a semantic layer describes, why a SQL view is not enough and the three places where the semantic layer can live: the BI tool, the data warehouse or an external layer.
In the lab, we will also compare a gold layer queried directly with the same gold layer served by [Cube](https://cube.dev/use-cases/semantic-layer): four plausible queries that each forget one rule, then a rule written once and read through six paths that return the same value.

<!--more-->

The lab for this part runs locally, on WSL2 with Docker: a fictitious online shop generated with a fixed seed, a PostgreSQL 19 data warehouse built by dbt 1.12, Cube Core v1.8.37, and three consumers, Superset, Metabase and Streamlit. The following parts add their own components to it.

> [!warning]
> This series reflects my knowledge of the subject as of late 2026. It may contain inaccuracies, and I may have missed recent changes (versions, statuses, prices).

# Understanding

## The problem

### Four tools, one agent, five definitions

Imagine the following scenario:
- Four teams of analysts each use their own tool:
    - team A: [SAP BusinessObjects](https://www.sap.com/products/data-cloud/bi-platform.html), for financial reporting
    - team B: [Strategy](https://software.strategy.com/), for operational dashboards
    - team C: [Looker](https://cloud.google.com/looker), to explore the data
    - team D: [Power BI](https://www.microsoft.com/en-us/microsoft-fabric/features/power-bi), mandated in order to benefit from the company's Microsoft license
- Each one carries its own definition of "net revenue" (4 versions): refunds, test orders and cancelled orders may or may not be excluded.
- Each team considers its definition to be the truth (the reference).
- Team D wants to query its data in natural language ("Talk-to-Data") with an AI agent that generates SQL from the raw schema: this produces a fifth definition.

```mermaid
flowchart LR
  A["Team A<br/>SAP BusinessObjects"] --> D1["Net revenue, definition 1"]
  B["Team B<br/>Strategy"] --> D2["Net revenue, definition 2"]
  C["Team C<br/>Looker"] --> D3["Net revenue, definition 3"]
  D["Team D<br/>Power BI"] --> D4["Net revenue, definition 4"]
  IA["Team D<br/>AI agent on the raw schema"] --> D5["Net revenue, definition 5"]
```

### Why each tool has its own definition

**A common explanation: performance.**
Querying the data warehouse at every user interaction would be too slow for an interactive dashboard. Several tools therefore copy the data into their own in-memory compute engine, and compute the metrics on that copy.
Power BI relies on VertiPaq, Qlik on an associative engine coupled with in-memory columnar storage, Tableau on Hyper for extracts only (with a live connection, it queries the database), and Strategy stores its Intelligent Cubes in the memory of its server. Each copy then comes with its own definition of the metrics.

**A functional cause: the tool needs the definition to write the query.**
To query one or more sources, a BI tool must know what a metric, a measure, a dimension and their joins are. Its engine generates the queries from this definition and adapts them to each source.
Two examples show it, with tools that query the source directly:
- **Looker** has no in-memory engine. [LookML](https://docs.cloud.google.com/looker/docs/what-is-lookml) is a declarative language that its generator translates into SQL, executed on the data warehouse. Its definitions nevertheless remain specific to Looker.
- **Power BI**, in [DirectQuery](https://learn.microsoft.com/en-us/power-bi/connect-data/desktop-directquery-about) mode, imports no data: each visual queries the source. The [DAX](https://learn.microsoft.com/en-us/dax/) measures are nevertheless still written in the semantic model, published without data, with only its schema and metadata. Power BI writes the SQL from this model.

Some tools do open up to others: Looker opens its model to third-party tools through connectors (the Open SQL Interface, Tableau and Power BI connectors), and the third-party tool queries the model without receiving its definition.
The definition stays locked inside the tool that knows how to execute it.

**An organizational cause: nobody owns the definition.**
Each team chose its tool for its own need and defined its figure without a common owner of the definition. The divergence would exist even with interchangeable tools, as long as nobody takes responsibility for and ownership of the "net revenue" metric.

## The concept

### Three meanings of the word "semantic"

- The **metrics layer**, the subject of this series: it defines business metrics and executes these definitions.
    - Example: "net revenue = sum of the amounts paid minus the refunds, test orders excluded" (one query, one number).
- The **ontology** (or knowledge graph) describes entities and their relationships.
    - Example: "a customer holds a contract, a contract covers a product, a product belongs to a range". The question "which customers have a product from range X?" is answered by following relationships, without computing any metric.
- The **vector embedding** used by RAG measures a similarity between texts.
    - Example: a search for "credit note" retrieves a document that talks about "refund", because the two texts are close in the vector space. No definition is applied, no number is guaranteed.
    - Example: before calling a metric, an agent looks for the right documentation page. The embedding helps it find it but does not replace the definition.

**Our angle is governance**: a metric certified once, then consumed by BI, analytics (notebooks, free-form SQL) and agents. The interface changes with the consumer, the definition stays the same.

### What a semantic layer is

A semantic layer is a declarative model, usually text files, that describes:
- the **entities** and their joins: an order belongs to a customer, carries lines and payments
- the **dimensions**: country, channel, category, order date
- the raw **measures** (the sum of the amounts) and the **metrics** built on top of them: simple, ratio, derived, cumulative
- the **grain** of each entity, that is, what one row represents: an order, an order line, a payment.

Each tool names these notions in its own way:

| Tool                                                                                         | Entity and grain                                                                                          | Join                                     | Dimension                      | Measure or metric                                                     |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------ | --------------------------------------------------------------------- |
| [Cube](https://cube.dev/)                                                                    | `cube` on a table or a SQL query, `primary_key: true` designates the value that identifies each row       | `joins`                                  | `dimensions`                   | `measures`                                                            |
| [dbt (MetricFlow)](https://docs.getdbt.com/docs/build/about-metricflow?version=1.12)         | semantic model attached to a dbt model, `type: primary` entity                                            | entities, which serve as join keys       | `dimensions`                   | simple metrics, then composed metrics (ratio, derived, cumulative)    |
| [Looker (LookML)](https://docs.cloud.google.com/looker/docs/what-is-lookml)                  | `view` bound to a table, `primary_key: yes`                                                               | `join` in an `explore`                   | `dimension`                    | `measure`                                                             |
| [Power BI](https://www.microsoft.com/en-us/microsoft-fabric/features/power-bi)               | table of the model, unique column on the "one" side of a relationship                                     | relationship, with its cardinality       | column that filters and groups | DAX measure                                                           |
| [Snowflake Semantic Views](https://docs.snowflake.com/en/user-guide/views-semantic/overview) | logical table (`TABLES`) with `PRIMARY KEY`                                                               | `RELATIONSHIPS`                          | `DIMENSIONS`                   | row-level `FACTS`, aggregated `METRICS`                               |
| [Databricks Metric Views](https://docs.databricks.com/aws/en/uc-semantics/metric-views/)     | `source`, the fact table                                                                                  | `joins`, many-to-one by default          | `fields`                       | `measures`                                                            |

> [!warning]
> Names change from one version to another: dbt replaced its *measures* with simple metrics in the specification of version 1.12, and Databricks still accepts `dimensions` instead of `fields`.

The consumer asks for "the `net_revenue` metric, by country". The layer picks the tables, writes the joins, applies the filters of the definition, aggregates at the right grain and sends the SQL to the data warehouse. The consumer does not need to write or even know this SQL, and the same definition is exposed through several interfaces: SQL, REST, GraphQL or MCP (for AI agents).

```mermaid
flowchart TD
  BI[BI tool] -->|SQL| L
  NB[Notebook] -->|REST / GraphQL| L
  AG[AI agent] -->|MCP| L
  L["Semantic layer<br/>net_revenue by country"] -->|"Generated SQL: tables,<br/>joins, filters, grain"| W[(Warehouse)]
```

### Why a SQL view is not enough

A non-aggregated view does not freeze any grain: it leaves the aggregation to each consuming tool, which does it its own way, and the divergence comes back. An aggregated view or an aggregated table, by contrast, freezes a grain (for example one row per day, country and channel). An additive metric, a sum, can safely be summed again. A non-additive metric (ratio, average, distinct count) must be recomputed from the detailed data for each combination of dimensions, which a table that stores the result cannot do.

An example that makes the arithmetic visible:
- A conversion rate:
    - in January, 100 visits and 10 purchases (10%)
    - in February, 300 visits and 60 purchases (20%)
- The average of the two rates gives 15%
- The rate over the period gives 70 purchases for 400 visits, that is 17.5%
- A table that stores the monthly rate cannot answer "and over the year?" without going back to the purchases and the visits

The layer stores the definition, purchases divided by visits, and recomputes both components at the grain of each question before dividing. dbt states it explicitly: a `type: ratio` metric names one metric as the numerator and another as the denominator. When they come from two semantic models, MetricFlow computes each one in its own subquery, joins the results on the common dimensions, then divides.


### The share of total, and the filter that distorts it

Another non-additive metric comes up in every dashboard: the share of each category, or of each country, in the total (*share of total*). It requires two aggregations at two grains in the same query: the value of the group, and the total of all groups.

The trap:
- If the total is computed over the scope of the query, a filter on the broken-down dimension also filters the total: the shares are computed among the kept values only, and a filter on a single country gives 100%.
- Two definitions are then legitimate: "what share of the filtered scope?" and "what share of the whole?".
- Power BI gives each one a function: in a DAX measure, `ALLSELECTED` keeps the filters coming from outside the visual, a slicer for example, and gives the visual total. `ALL` ignores all filters and gives the grand total.
- Looker, with the `percent_of_total` measure type, answers the question on the filtered scope: the share is computed after the query returns, on the total of the returned rows and not on all possible rows, and becomes null if the query exceeds the row limit.

**The layer does not choose for you. It makes the choice explicit and named.**


## Three places for the semantic layer

### Where the definition lives, and who executes it

| Location        | Where the definition lives                                              | Examples                                                             |
| --------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------- |
| In the BI tool  | In the modeling language of a BI vendor, even when it opens it up to other tools | BusinessObjects universes, Power BI model (DAX), LookML, Strategy Mosaic |
| In the warehouse | In a native object of the data warehouse                               | Snowflake Semantic Views, Databricks Metric Views, BigQuery measures |
| External layer  | In a service or a tool placed between the data warehouse and the consuming tools, whatever BI tool is chosen | dbt Semantic Layer (MetricFlow), Cube, AtScale |

```mermaid
flowchart TD
  subgraph A["In the BI tool"]
    T1["BI tool<br/>(definition)"] --> E1[(Warehouse)]
  end
  subgraph B["In the warehouse"]
    T2[BI tools, agents] --> E2[("Warehouse<br/>(definition)")]
  end
  subgraph C["External layer"]
    T3[BI tools, agents] --> L3["Layer<br/>(definition)"] --> E3[(Warehouse)]
  end
```

> [!Note]
> The data catalog (OpenMetadata, DataHub, Collibra and others) stands apart: it documents where each definition lives and who governs it. It does not execute it.

## Apache Ossie: moving the definition from one tool to another

The three locations say where the definition lives and who executes it. They leave one question open: can the definition leave the tool that wrote it? The functional cause seen above leads to an observation: the definition stays locked inside the tool that knows how to execute it. Apache Ossie tackles precisely this point.

**What Ossie is**:
[Apache Ossie](https://ossie.apache.org/) is an open specification, an **exchange format**: a text file that describes a semantic model so that a tool, wherever it sits, can read or write it.
The project was born under the name Open Semantic Interchange (OSI), launched by Snowflake on September 23, 2025 with 17 partners (including Salesforce, dbt Labs and Cube). The first version of its specification was published [on January 27, 2026](https://www.snowflake.com/en/blog/open-semantic-interchanges-specs-finalized/).
The community renamed it while preparing for incubation, to avoid confusion with other projects that use the OSI acronym, and it entered [incubation at the Apache Software Foundation on June 22, 2026](https://incubator.apache.org/projects/ossie.html). The [post announcing it](https://ossie.apache.org/updates/ossie-enters-apache-incubator/), published on July 10, counts more than 50 participating organizations.
Ossie is presented as "an open specification for both semantic layer and ontology": it targets the first two meanings of the word "semantic", the metrics layer and the ontology.

**How Ossie works**:
An Ossie document is a text file, in YAML or JSON, that is versioned in Git like the rest of the code. The lab writes its own in JSON.

| Block            | What it describes                                                                             | In the lab                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `semantic_model` | the model: a name, a description, then the three following blocks                             | `commerce`                                                                              |
| `datasets`       | a physical table, its primary key and its fields (a field can be marked as a dimension)       | `orders` (table `warehouse.gold.fct_orders`, key `order_id`), `order_items`, `payments` |
| `relationships`  | the joins: source dataset, target dataset, join columns                                       | `order_items_to_orders` and `payments_to_orders`, on `order_id`                         |
| `metrics`        | a name, a description, an expression                                                          | five metrics, including `net_revenue` and the average order value `aov_net`             |

Each field and each metric carries its expression in SQL, stored in a list of dialects. The lab writes only one, `ANSI_SQL`. The `net_revenue` metric becomes `SUM(CASE WHEN NOT payments.is_internal_test THEN payments.paid_amount - payments.refunded_amount ELSE 0 END)`: the net revenue rule, test orders excluded, fits in the file.

The document only describes: it executes nothing. The exchange takes three steps: a tool exports its definition, another one reads it and translates it into its own model (directly or through a converter), then the engine of this second tool generates the SQL and sends it to the data warehouse.

```mermaid
flowchart LR
    A["Source tool<br/>dbt, Snowflake, Cube, Mosaic"] -->|export| D["Ossie document<br/>versioned in Git"]
    D -->|import or converter| B["Target tool<br/>its own model"]
    B -->|generated SQL| W[("Warehouse")]
```

**Who reads and writes Ossie**: the statuses below date from late December 2026 and change quickly.

| Tool            | What exists                                                                                                     | Provided by                                                                                   | Documented limitation                                                                                                                                                                                      |
| --------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| dbt             | dbt Core 1.12 reads the Ossie documents in the `osi/` folder and writes one into `target/`                      | dbt, in the product                                                                           | The lab's five metrics become seven on export, `aov_net` coming with its numerator and its denominator. Six of the seven nest two aggregates, such as `SUM(SUM(…))`. PostgreSQL rejects the four that the lab executes, those that read a single dataset (part 2)                                                                     |
| Snowflake       | two system functions: export a Semantic View as Ossie YAML, create a Semantic View from an Ossie YAML           | Snowflake, in preview                                                                         | The export drops, without warning, the relationships that are not equalities (ASOF, RANGE). The import only reads version 0.1.1 and skips fields and metrics without a `SNOWFLAKE` or `ANSI_SQL` expression |
| Databricks      | a two-way converter between Ossie and Metric Views                                                              | `ossie-converters` repository of the project                                                  | Does not connect to the workspace: it writes the definitions without executing them. Metric Views version 1.1 only                                                                                         |
| Cube            | export of a model or a view to Ossie, import of an Ossie document into Cube files                               | Cube Cloud, in a preview enabled by support, and `ossie-converters` repository of the project | Pre-aggregations, segments, hierarchies and access rules are stored in a Cube-specific extension, which other tools ignore                                                                                |
| Power BI        | a two-way, offline converter between a Power BI or Fabric semantic model and Ossie                              | `ossie-converters` repository of the project                                                  | Measures keep their DAX on import (translation to SQL optional). On export, only a few SQL aggregates are translated, the rest becomes an annotated `BLANK()` measure                                     |
| Looker          | a converter from Ossie to LookML, one way only                                                                  | `ossie-converters` repository of the project                                                  | "under active development". All joins become `left_outer`.                                                                                                                                                 |
| Strategy Mosaic | import and export                                                                                               | Strategy, in the product                                                                      | The export loses security filters, ACLs, attribute hierarchies and metric levels                                                                                                                           |

For Databricks, Power BI and Looker, the exchange goes through a converter from the project repository, which produces files to be deployed afterwards.
dbt, Snowflake, Cube and Mosaic do it within their own product.


**Why follow it right now**: if adoption follows, three things should change:
- **The switching cost goes down**:
    - This is the promise of the project, "Write Once, Query Anywhere": a definition written once and read by several engines would make it possible to change tools without rewriting every metric.
- **The locations talk to each other**:
    - In the initial scenario with the four teams, each tool could read the same definition of net revenue instead of carrying its own.
- **The definition becomes findable**:
    - A catalog that stores semantic models, like the planned integration with Apache Polaris, an open source catalog of Iceberg tables, would give AI agents a known place to read a certified definition, without knowing each tool.

**What to keep in mind**:
- The project is still extremely young, even though there are now more than 50 participating organizations.
- Incubation says nothing about maturity: [the ASF notice carried by the project](https://github.com/apache/ossie/blob/main/DISCLAIMER) states that "incubation status is not necessarily a reflection of the completeness or stability of the code".
- The lab relies on version 0.1.1 of the specification.

**Ossie therefore cuts across the three locations as a portability axis.**


# Experiment

This section highlights and puts into practice the various ideas of the "Understanding" section on a fictitious dataset and a local environment (mainly based on Docker).

## Two scenarios

The lab's data warehouse is organized in three layers: `raw` (raw data), `silver` (cleaned data) and `gold` (the tables that the tools read). The lab compares two ways of serving the gold layer to consumers:

- **Scenario A, a well-kept gold layer queried directly**:
    - The gold tables are clean, documented and protected by PostgreSQL *row-level security (RLS)*. Each consumer (a Superset chart, a Metabase question, a Streamlit application, tomorrow an agent) writes its own SQL. The business rule lives in each of these SQL queries.
- **Scenario B, the same gold layer behind Cube Core**:
    - The rules are written once, in Cube's YAML files.
    - Consumers ask for a metric by its name, through the SQL API or the REST API.

Scenario A is the honest counterweight to the series: a well-maintained gold layer already covers many needs, and the question is what the layer adds on top.

The lab puts into practice a single product of the "external layer" location, Cube, against a gold layer without a semantic layer. We chose Cube because it runs locally and plugs into PostgreSQL, not because it is the best solution for a data platform.

| Demo | Question                                                                                                                              | Scenario |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1.1  | Do four plausible SQL queries on the gold layer return the reference net revenue and average order value?                             | A        |
| 1.2  | Does the same SQL query, sent by two users of the SQL API, return the reference value of their scope?                                 | B        |
| 1.3  | Does the average of the average order values of an aggregated table return the average order value? And Cube, under five filters?      | A and B  |
| 1.4  | What is the share of a category or a country worth when filtering on that category or that country?                                    | B        |
| 1.5  | Do Superset and Metabase, plugged into Cube's SQL API, return the reference value? What does Cube answer to a rejected connection?    | B        |
| 1.6  | Do `net_revenue` and `aov_net`, read through eight paths, return the reference value?                                                 | A and B  |

## The local environment

All the source code of the experiment is in the [cslab2026](https://github.com/pragmatias/cslab2026) Git repository: the Compose file, the dbt project, the Cube model, the demos and the tests.
File paths and commands in the series are relative to the root of this repository.

```bash
git clone https://github.com/pragmatias/cslab2026.git
cd cslab2026
```

### Overview

The diagram follows the data from the generator to the consumers.
Dotted arrows correspond to scenario A: the consumer writes its own SQL on the gold layer.
Solid arrows correspond to scenario B: the consumer asks Cube for a metric.
In this part, Superset and Metabase only read the gold layer through Cube.
`truth.py` stays outside the chain: it recomputes the reference values from the CSV files, and every read is compared with it.


```mermaid
flowchart TD
    GEN["Faker generator<br/>seed 42, 5 CSV tables"]
    TRUTH["truth.py<br/>reference value, pure Python"]
    subgraph PG["PostgreSQL 19 - warehouse"]
        RAW[("raw")] -->|dbt 1.12| SILVER[("silver")] -->|dbt 1.12| GOLD[("gold<br/>row-level security")]
    end
    subgraph CUBE["Cube Core v1.8.37"]
        MODEL["YAML model<br/>cubes, commerce_metrics view,<br/>access policy"]
        SQLAPI["SQL API<br/>port 15432"]
        REST["REST API<br/>port 4000"]
        MODEL --> SQLAPI
        MODEL --> REST
    end
    GEN -->|loading| RAW
    GEN -.-> TRUTH
    GOLD --> MODEL
    GOLD -. "A" .-> SQLM["SQL query<br/>written by hand"]
    GOLD -. "A" .-> ST1["Streamlit, mode 1"]
    SQLAPI == "B" ==> SUP["Superset 6.1.0<br/>SQL Lab"]
    SQLAPI == "B" ==> MET["Metabase v0.65.8<br/>native question"]
    SQLAPI == "B" ==> ST2["Streamlit, mode 2"]
    REST == "B" ==> ST3["Streamlit, mode 3"]
```

### The building blocks and their role

| Building block         | Version                              | Role in the lab                                                                                                                                       | Scenario                       |
| ---------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Faker (Python 3.12.16) | 40.69.0                              | Generates the fictitious shop with a fixed seed: five CSV tables, loaded as they are into `raw`                                                       | A and B                        |
| PostgreSQL             | `19.0-alpine`                        | The data warehouse (`raw`, `silver`, `gold`), with row-level security on the gold layer; also hosts the metadata of Superset and Metabase             | A and B                        |
| dbt-core, dbt-postgres | 1.12.8, 1.11.0                       | Builds `silver` (typing, cleaning) and `gold` (`dbt build`)                                                                                           | A and B                        |
| Cube Core              | `v1.8.37`                            | Carries the rule once: cubes and `commerce_metrics` view in YAML, access policy. Serves it through the SQL API (PostgreSQL protocol) and the REST API | B                              |
| Superset               | 6.1.0, with `psycopg2-binary` 2.9.13 | BI tool plugged into Cube's SQL API                                                                                                                   | B                              |
| Metabase               | `v0.65.8`                            | BI tool plugged into Cube's SQL API                                                                                                                   | B                              |
| Streamlit              | 1.68.0                               | One page, three paths: SQL on the gold layer (mode 1), SQL API (mode 2), REST API (mode 3)                                                            | A (mode 1) and B (modes 2 and 3) |
| `truth.py`             | pure Python                          | Recomputes each metric from the CSV files, without SQL, without dbt and without Cube                                                                  | Reference                      |

### One warehouse, several profiles

The lab fits in a `compose.yaml` file, split into Docker Compose profiles.
Compose enables services by profile. A service without a profile is always enabled.
PostgreSQL has no profile: it carries the data warehouse (`raw`, `silver`, `gold`) and the metadata databases of Superset and Metabase.

| Profile                                      | Service                             | Role                                                                           |
| -------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------ |
| (none)                                       | `postgres`                          | data warehouse and metadata of both BI tools                                   |
| `data`                                       | `dbt-pipeline`                      | Faker generation, loading into `raw`, `dbt build` (a task, which then stops)   |
| `semantic`                                   | `cube`                              | Cube Core: REST API (port 4000) and SQL API (port 15432)                       |
| `bi-superset`, `bi-metabase`, `bi-streamlit` | `superset`, `metabase`, `streamlit` | the consumers                                                                  |

The following parts add their own profiles: `semantic-preagg` (Cube Store, part 2), `governance` (catalog and ontology, part 3), `mcp-postgres`, `mcp-cube` and `mcp-contracts` (part 4).
This split limits memory requirements. On its own, the OpenMetadata 2.1.x building block requires at least 6 GB of memory and 4 vCPUs according to its documentation, for a Docker deployment of four containers.

> [!info]
> PostgreSQL, Cube, Superset and Metabase each have a cap (`mem_limit`): 512 MB, 1 GB, 2 GB and 2 GB. Streamlit and dbt have none.
> During the tests, `docker stats` showed about 6.2 GB of memory used with all profiles enabled, OpenMetadata included. The 6 GB required by its documentation is a minimum to plan for, higher than what it consumed here.

All services share the host network (`network_mode: host`) and reach each other through `localhost`, at the cost of distinct ports per service (5432, 4000, 15432, 8088 for Superset, 3000 for Metabase, 8501 for Streamlit) which must be free on the machine.

### Versions and validation

The versions in the "The building blocks and their role" table are pinned: Docker images with a precise tag, Python dependencies pinned by hash.
The lab is driven by two scripts, launched from its root:
- `demo.sh` presents and runs the demos:
    - `./demo.sh` lists the demos
    - `./demo.sh 1.2` displays the card of a demo (question, services, access, output, commands, validation)
    - `./demo.sh 1.2 --run` runs its commands and keeps what they display in `output/demos/demo_1_2.log`.
    - A line starting with `#$` is typed by hand, without this prefix: `--run` never launches it (interactive session, password prompt).
- `validate.sh` checks the results:
    - `./validate.sh` is the only validation command. It starts over from scratch (PostgreSQL volume deleted, dataset regenerated, gold layer rebuilt, tools started, tests run)
    - `./validate.sh 1` replays part 1
    - `./validate.sh 1.2` replays demo 1.2 only


## The dataset

A fictitious online shop, generated by Faker with a fixed seed.

The five tables:
- `customers` (country, acquisition channel)
- `products` (three categories: `electronics`, `home`, `apparel`)
- `orders`
- `order_items` (the order lines, with unit price and unit cost)
- `payments` (an order can be paid in two installments, then fully or partially refunded)

```mermaid
erDiagram
    customers ||--o{ orders : "places"
    orders ||--|{ order_items : "contains"
    products ||--o{ order_items : "appears in"
    orders ||--o{ payments : "is settled by"
    customers {
        string customer_id PK
    }
    orders {
        string order_id PK
        string customer_id FK
    }
    order_items {
        string order_item_id PK
        string order_id FK
        string product_id FK
    }
    products {
        string product_id PK
    }
    payments {
        string payment_id PK
        string order_id FK
    }
```

Volumes and special cases are constants of the generator:

Excerpt from the `dbt/scripts/generate_data.py#parameters` file:
```python
SEED = 42
AS_OF = datetime(2026, 11, 30, 23, 59, 59)  # reference date of the 30/90-day windows, never now()
START = datetime(2025, 12, 1)                # 365 days of orders, up to AS_OF
N_CUSTOMERS, N_PRODUCTS = 50_000, 300
N_ORDERS, N_ITEMS, N_PAYMENTS = 150_000, 340_000, 195_000
N_CANCELLED = 7_500        # 5 %: no payment
N_MULTI = 52_500           # 35 %: >= 2 lines and exactly 2 payments
N_LATE = 3_000             # 2 %: first payment > 48 h after the order
N_REFUNDED = 6_000         # 4 %: every payment fully refunded
N_PARTIAL = 12_000         # 8 %: one partial refund, 1 % to 15 % of the items' gross revenue
N_INTERNAL = 1_500         # 1 %: internal test orders
COUNTRIES = {"FR": 0.40, "DE": 0.25, "ES": 0.20, "US": 0.15}
CHANNELS = {"organic": 0.50, "paid_search": 0.30, "referral": 0.20}
SLA_CODES = {"SLA-4H": 0.20, "SLA-24H": 0.50, "SLA-72H": 0.30}  # independent of country
QTY_WEIGHTS = {  # P(quantity = 1, 2, 3) per country: baskets are larger in the US, smaller in ES
    "FR": [0.70, 0.20, 0.10], "DE": [0.78, 0.16, 0.06], "ES": [0.92, 0.07, 0.01], "US": [0.30, 0.30, 0.40],
}
PROMO_QTY_WEIGHTS = [0.90, 0.09, 0.01]  # from 20 November: many small impulse orders
SHIPPING = {"FR": "4.90", "DE": "5.90", "ES": "5.90", "US": "12.90"}  # free from 100.00 of items
```

Each line sets a case that the business rules must handle:
- The 7,500 cancelled orders have no payment
- The 52,500 "multi" orders have at least two lines and exactly two payments
- The 1,500 internal test orders must be taken out of the figures
- The `AS_OF` date freezes the rolling windows: no result depends on the day the lab is replayed
- Prices and refunded amounts are drawn from fixed distributions, without targeting any metric value
- Baskets, however, are not homogeneous, as in a real shop: the quantity per line depends on the country (bigger baskets in the United States, smaller ones in Spain), on the acquisition channel (one time out of four, a "referral" customer adds a unit and a "paid_search" customer only takes one) and on a promotion from November 20 to 30 (many small baskets, 1.6 times more orders).

The data then goes through three layers in PostgreSQL 19:
- `raw`: the CSV files loaded as they are
- `silver`: typing and cleaning by dbt
- `gold`: the tables that the tools read.

The central table of the gold layer, `gold.fct_orders`, carries one row per order, with the line and payment amounts already summed at their own grain.

The reference definition, set before any measurement, comes down to four rules:
- `net_revenue`: sum of (`paid_amount` − `refunded_amount`) over payments, internal test orders excluded
- `net_order_count`: number of orders that are neither cancelled nor test orders
- `aov_net`, the net *average order value*: `net_revenue` divided by `net_order_count`, a ratio of two sums
- `gross_margin_pct`, the gross margin: sum of (revenue − cost) of the lines divided by the sum of the line revenue, shipping costs not included; cancelled orders and internal test orders excluded, refunds not deducted

A Python script (`tests/truth.py`) recomputes each metric from the generated CSV files, at its own grain, without SQL, without dbt and without Cube: it is the reference against which each demo compares its results.

## Preparing the lab

`./demo.sh setup` displays the six commands that prepare the lab.
`./demo.sh setup --run` runs them one after the other and keeps their output in `output/demos/setup.log`.
Each command is run from the root of the lab.

### The data warehouse

`init_dirs.sh` creates the `.env` file (the lab's passwords) and the required folders.
After the images are built, PostgreSQL starts, then `dbt-pipeline` generates the dataset, loads it into `raw` and builds `silver` and `gold`.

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

Command #1 displays nothing.

Output of command #2:
```console
$ docker compose --profile data --profile semantic --profile bi-superset --profile bi-metabase --profile bi-streamlit build
 Image cslab-app:1 Building 
 Image cslab-app:1 Building 
 Image cslab-superset:6.1.0 Building 
 Image cslab-dbt:1 Building 
[…]
 Image cslab-app:1 Built 
 Image cslab-superset:6.1.0 Built 
 Image cslab-app:1 Built 
 Image cslab-dbt:1 Built 
```

Output of command #3:
```console
$ docker compose up -d --wait postgres
 Container cslab-postgres-1 Creating 
 Container cslab-postgres-1 Created 
 Container cslab-postgres-1 Starting 
 Container cslab-postgres-1 Started 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
```

Output of command #4:
```console
$ docker compose --profile data run --rm dbt-pipeline
 Container cslab-postgres-1 Running 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-dbt-pipeline-run-7296f1a19fdc Creating 
 Container cslab-dbt-pipeline-run-7296f1a19fdc Created 
{"customers": 50000, "products": 300, "orders": 150000, "order_items": 340000, "payments": 195000}
raw.customers: 50000 rows
raw.products: 300 rows
raw.orders: 150000 rows
raw.order_items: 340000 rows
raw.payments: 195000 rows
10:57:39  Running with dbt=1.12.8
10:57:39  Registered adapter: postgres=1.11.0
10:57:39  Unable to do partial parsing because saved manifest not found. Starting full parse.
10:57:40  Found 14 models, 3 operations, 13 data tests, 5 sources, 7 metrics, 482 macros, 3 semantic models
10:57:40  
10:57:40  Concurrency: 4 threads (target='lab')
10:57:40  
10:57:40  1 of 27 START sql table model gold.metricflow_time_spine ....................... [RUN]
[…]
10:57:45  
10:57:45  Finished running 3 project hooks, 8 table models, 13 data tests, 6 view models in 0 hours 0 minutes and 4.49 seconds (4.49s).
10:57:45  
10:57:45  Completed successfully
10:57:45  
10:57:45  Done. PASS=30 WARN=0 ERROR=0 SKIP=0 NO-OP=0 REUSED=0 TOTAL=30
10:57:46  Running with dbt=1.12.8
10:57:46  Registered adapter: postgres=1.11.0
10:57:47  Building catalog
10:57:47  Catalog written to /tmp/dbt-target/catalog.json
```


### Cube and the BI tools

Cube, Superset, Metabase and Streamlit start together.
`--wait` waits for each of them to answer its health check.
Command #6 creates the Metabase administrator account on first startup.

Commands:
```bash
# 5. Start Cube, Superset, Metabase and Streamlit
docker compose --profile semantic --profile bi-superset --profile bi-metabase --profile bi-streamlit up -d --wait cube superset metabase streamlit

# 6. Create the Metabase administrator account (no effect if it already exists)
docker compose --profile semantic run --rm -T tests python /lab/metabase/init_metabase.py
```

Output of command #5:
```console
$ docker compose --profile semantic --profile bi-superset --profile bi-metabase --profile bi-streamlit up -d --wait cube superset metabase streamlit
 Container cslab-postgres-1 Running 
 Container cslab-superset-1 Creating 
 Container cslab-metabase-1 Creating 
 Container cslab-cube-1 Creating 
 Container cslab-streamlit-1 Creating 
 Container cslab-streamlit-1 Created 
 Container cslab-metabase-1 Created 
 Container cslab-cube-1 Created 
 Container cslab-superset-1 Created 
 Container cslab-postgres-1 Waiting 
[…]
 Container cslab-streamlit-1 Healthy 
 Container cslab-postgres-1 Healthy 
 Container cslab-cube-1 Healthy 
 Container cslab-superset-1 Healthy 
 Container cslab-metabase-1 Healthy 
```

Output of command #6:
```console
$ docker compose --profile semantic run --rm -T tests python /lab/metabase/init_metabase.py
 Container cslab-tests-run-60873872fdee Creating 
 Container cslab-tests-run-60873872fdee Created 
metabase: admin created
```

The script creates the administrator account and displays `metabase: admin created`. The account lives in Metabase's metadata database: if `setup` is run again without that database having been deleted, the script finds a user, displays `metabase: already set up` and changes nothing.

| Tool          | Address                            | Login                                        |
| ------------- | ---------------------------------- | -------------------------------------------- |
| Superset      | http://localhost:8088              | `admin` / `admin`                            |
| Metabase      | http://localhost:3000              | `admin@cslab.org` / `admin`                  |
| Streamlit     | http://localhost:8501              | none                                         |
| Cube, SQL API | `localhost:15432`, database `cube` | `cube_global` or `cube_manager_fr` / `admin` |
| PostgreSQL    | `localhost:5432`, database `warehouse` | `role_global` or `role_manager_fr` / `admin` |

### Replaying a demo, validating it

Each demo has its demo card (`./demo.sh 1.3`) and its validation command (`./validate.sh 1.3`).

The validation script starts over from scratch as it does for the whole lab, starts only the services that the demo's tests need, runs these tests, then stops everything:
- With `--keep` (`./validate.sh 1.3 --keep`), the services stay up.
- Since it deletes the PostgreSQL volume, run it after your manual experiments, not during them.
- `./validate.sh 1` validates the whole part, dataset test included.
- `./validate.sh --list` displays the tests of each demo.

A test rewrites in `output/` the file that the demo quotes.
`git diff output/` shows the difference with the published run if you use Git.

## Demo 1.1: Four plausible queries, one forgotten rule each

In scenario A, each consumer rewrites the rule. This demo measures the cost of a single forgotten rule.

**Demo card** (`./demo.sh 1.1`):
- Question: Do four plausible SQL queries on the gold layer return the reference net revenue and average order value?
- Prerequisites: `./demo.sh setup`
- Services: `postgres`
- Access: PostgreSQL: `localhost:5432`, database `warehouse`, `role_global` (password `admin`)
- Output: `output/demo_1_1_divergence.json`
- Validation: `./validate.sh 1.1`

### The protocol

We wrote four SQL queries on `gold.fct_orders`. Each one computes `net_revenue` and the denominator of the average order value, and forgets a single rule, so that the gap can be attributed to that omission alone. The script runs them on the gold layer as `role_global` and compares each pair with the reference value of `tests/truth.py`.

Excerpt from the `examples/demo_1_1_divergence.py` file:
```python
NAIVE = {
    "refunds ignored": """
        SELECT sum(paid_amount) FILTER (WHERE NOT is_internal_test),
               count(*) FILTER (WHERE NOT is_cancelled AND NOT is_internal_test)
        FROM gold.fct_orders""",
    "test orders included": """
        SELECT sum(paid_amount - refunded_amount),
               count(*) FILTER (WHERE NOT is_cancelled)
        FROM gold.fct_orders""",
    "cancelled orders counted": """
        SELECT sum(paid_amount - refunded_amount) FILTER (WHERE NOT is_internal_test),
               count(*) FILTER (WHERE NOT is_internal_test)
        FROM gold.fct_orders""",
    "joined to order lines": """
        SELECT sum(o.paid_amount - o.refunded_amount) FILTER (WHERE NOT o.is_internal_test),
               count(DISTINCT o.order_id) FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test)
        FROM gold.fct_orders o JOIN gold.fct_order_items i USING (order_id)""",
}
```

The last one joins the order lines in order to be able, later, to filter by category: it does count distinct orders, but it sums the order amounts once per line.

### What we observe

Table taken from `output/demo_1_1_divergence.json`, amounts in euros and gaps relative to the reference value:

| Query                    | `net_revenue` | gap      | `aov_net` | gap      |
| ------------------------ | ------------- | -------- | --------- | -------- |
| reference value          | 74608735.31   | -        | 528.90    | -        |
| refunds ignored          | 78443259.95   | 5.14%    | 556.09    | 5.14%    |
| test orders included     | 75367071.42   | 1.02%    | 528.89    | -0.00%   |
| cancelled orders counted | 74608735.31   | 0.00%    | 502.42    | -5.01%   |
| joined to order lines    | 207767529.58  | 178.48%  | 1472.87   | 178.48%  |

Three readings:
- Each query looks reasonable when read, and none of them fails: they return a well-formatted number.
- An omission can remain invisible on one metric and distort the other.
    - Counting cancelled orders does not change `net_revenue`, since they have no payment, but it lowers the average order value by 5.01%.
    - Including test orders raises `net_revenue` by 1.02% and leaves the average order value within one cent (528.89 against 528.90), because the numerator and the denominator gain roughly the same proportion.
    - A check that only looked at the average order value would validate the second query.
    - A check on revenue alone would validate the third one.
- The join to the order lines produces the largest gap: +178.48%.
    - Demo 2.2 names this trap (*fan-out*, the multiplication of rows by a join) and shows how Cube avoids it.

These gaps do not generalize: they come from one variant per rule, chosen for readability, on a synthetic dataset.


### Replaying the demo

Commands:
```bash
# 1. Run the four queries on the gold layer (role_global) and compare them with truth.py
docker compose --profile data run --rm -T tests python examples/demo_1_1_divergence.py

# 2. The demo test: each query deviates from the reference on at least one of the two metrics
docker compose --profile data run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_1_divergence.py::test_every_naive_query_drifts
```

Output of command #1:
```console
$ docker compose --profile data run --rm -T tests python examples/demo_1_1_divergence.py
 Container cslab-tests-run-f26bde6b978c Creating 
 Container cslab-tests-run-f26bde6b978c Created 
{
  "reference": {
    "net_revenue": "74608735.31",
    "aov_net": "528.90"
  },
  "queries": {
    "refunds ignored": {
      "net_revenue": "78443259.95",
      "net_revenue_gap_pct": "5.14",
      "aov_net": "556.09",
      "aov_net_gap_pct": "5.14"
    },
[…]
    }
  }
}
```

Output of command #2:
```console
$ docker compose --profile data run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_1_divergence.py::test_every_naive_query_drifts
 Container cslab-tests-run-ab334b10ba16 Creating 
 Container cslab-tests-run-ab334b10ba16 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 1 item

tests/test_demo_1_1_divergence.py::test_every_naive_query_drifts PASSED  [100%]

============================== 1 passed in 3.40s ===============================
```


#### Exploring by hand

The demo card offers a `psql` session on the gold layer, as `role_global`. Type the command below, enter the `PG_GLOBAL_PASSWORD` password from `.env` (`admin`), then paste one of the four queries and fix it.
```bash
# 3. To go further, by hand, outside --run (interactive session, PG_GLOBAL_PASSWORD password from .env): the gold layer as role_global, to paste a query from examples/demo_1_1_divergence.py and fix it
docker compose exec postgres psql -h localhost -U role_global warehouse
```


## Demo 1.2: The rule written once in Cube

In scenario B, the rule is written once, in Cube's YAML, and each consumer reads it through a view. This demo sends the same SQL query as two users and checks that each one reads the reference value of their scope.

**Demo card** (`./demo.sh 1.2`):
- Question: Does the same SQL query, sent by two users of the SQL API, return the reference value of their scope?
- Prerequisites: `./demo.sh setup`
- Services: `postgres`, `cube`
- Access: Cube, SQL API: `localhost:15432`, database `cube`, `cube_global` or `cube_manager_fr` (passwords: `admin`)
- Output: `output/demo_1_2_rule_once.json`
- Validation: `./validate.sh 1.2`

### The protocol

The model is in `cube/model/`.
Each measure is declared on the cube of its grain.

`net_revenue` is based on the `payments` cube, one row per payment, and itself carries the exclusion of test orders.

Excerpt from the `cube/model/cubes/payments.yml` file:
```yaml
      - name: net_revenue
        description: Amount paid minus amount refunded, internal test orders excluded.
        type: sum
        sql: "{CUBE}.paid_amount - {CUBE}.refunded_amount"
        filters:
          - sql: "NOT {CUBE}.is_internal_test"
```

Details:
- `type: sum` says how to aggregate
- `sql` gives the summed expression, where `{CUBE}` designates the table of the cube (`gold.fct_payments`)
- `filters` adds a condition specific to the measure, applied whatever question is asked.

The average order value combines two measures from two cubes. Its denominator, `net_order_count`, is based on the `orders` cube, one row per order.

Excerpt from the `cube/model/cubes/orders.yml` file:
```yaml
      - name: net_order_count
        description: Orders neither cancelled nor internal tests.
        type: count
        filters:
          - sql: "NOT {CUBE}.is_cancelled AND NOT {CUBE}.is_internal_test"
```

The ratio is then declared as a measure of type `number`, computed from already aggregated measures.

Excerpt from the `cube/model/cubes/orders.yml` file:
```yaml
      - name: aov_net
        description: Net average order value = net revenue / net orders (ratio of sums, never an average of averages).
        type: number
        sql: "1.0 * {payments.net_revenue} / NULLIF({net_order_count}, 0)"
```

The `{payments.net_revenue}` and `{net_order_count}` measures are aggregated first, each at its own grain, then divided: it is the ratio of two sums, whatever grouping is requested.
`NULLIF` avoids the division by zero on an empty group, and `1.0 *` forces a decimal division.

Finally, a view chooses what consumers see, and through which join path.

`cube/model/views/commerce_metrics.yml` file:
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

The consumers plugged into Cube (Superset, Metabase, Streamlit in modes 2 and 3 and, in part 4, the agents of the Cube MCP server) only query `commerce_metrics`: they see neither the cubes nor the members that the view does not list.
The access policy at the end of the file (`access_policy`) further restricts the `manager_fr` group: unit cost hidden, email address masked, rows limited to France.

The script sends a query to the SQL API, as `cube_global` then as `cube_manager_fr`, compares each pair with `tests/truth.py`, then reads the list of the view's members from Cube's metadata API. In this query, `MEASURE()` asks Cube for the aggregated measure.

Excerpt from the `examples/demo_1_2_rule_once.py` file:
```python
SQL = "SELECT MEASURE(net_revenue) AS net_revenue, MEASURE(aov_net) AS aov_net FROM commerce_metrics"
```

### What we observe

Table taken from `output/demo_1_2_rule_once.json` with amounts in euros:

| User            | `net_revenue` | reference value     | `aov_net` | reference value     |
| --------------- | ------------- | ------------------- | --------- | ------------------- |
| cube_global     | 74608735.31   | 74608735.31         | 528.90    | 528.90              |
| cube_manager_fr | 29623901.67   | 29623901.67         | 528.79    | 528.79              |

The query is the same, to the character, and contains no rule: neither exclusion of tests, nor filter on the country.
The France filter comes from the user, through the access policy.
Each user gets the reference value of their scope.
The view exposes 20 members, exactly those listed by its `includes`.


### Replaying the demo

Commands:
```bash
# 1. Start Cube (no effect if it is already running)
docker compose --profile semantic up -d --wait cube

# 2. Read the commerce_metrics view as cube_global then as cube_manager_fr, and list its members
docker compose --profile semantic run --rm -T tests python examples/demo_1_2_rule_once.py

# 3. The demo tests: each user reads the reference value of their scope
docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_2_rule_once.py
```

Output of command #1:
```console
$ docker compose --profile semantic up -d --wait cube
 Container cslab-postgres-1 Running 
 Container cslab-cube-1 Running 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-postgres-1 Waiting 
 Container cslab-cube-1 Waiting 
 Container cslab-cube-1 Healthy 
 Container cslab-postgres-1 Healthy 
```

Output of command #2:
```console
$ docker compose --profile semantic run --rm -T tests python examples/demo_1_2_rule_once.py
 Container cslab-tests-run-f6440e35d82c Creating 
 Container cslab-tests-run-f6440e35d82c Created 
{
  "query": "SELECT MEASURE(net_revenue) AS net_revenue, MEASURE(aov_net) AS aov_net FROM commerce_metrics",
  "users": {
    "cube_global": {
      "net_revenue": "74608735.31",
      "aov_net": "528.90",
      "truth": {
        "net_revenue": "74608735.31",
        "aov_net": "528.90"
      }
    },
    "cube_manager_fr": {
      "net_revenue": "29623901.67",
      "aov_net": "528.79",
      "truth": {
        "net_revenue": "29623901.67",
        "aov_net": "528.79"
      }
    }
  },
  "view_members": [
    "acquisition_channel",
    "active_customers",
    "aov_net",
[…]
    "unit_cost"
  ]
}
```

Output of command #3:
```console
$ docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_2_rule_once.py
 Container cslab-tests-run-5b59cfbe0331 Creating 
 Container cslab-tests-run-5b59cfbe0331 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 2 items

tests/test_demo_1_2_rule_once.py::test_one_query_two_users_ground_truth PASSED [ 50%]
tests/test_demo_1_2_rule_once.py::test_view_exposes_only_its_includes PASSED [100%]

============================== 2 passed in 3.76s ===============================
```


#### Exploring by hand

The demo card offers the same query through `psql`, like a BI tool plugged into the SQL API. Type each command below, enter the user's password, `admin` in the lab (variables `CUBE_SQL_GLOBAL_PASSWORD`, then `CUBE_SQL_MANAGER_FR_PASSWORD` from the `.env` file), and compare the output with its row in the table.
```bash
# 4. To go further, by hand, outside --run (CUBE_SQL_GLOBAL_PASSWORD then CUBE_SQL_MANAGER_FR_PASSWORD passwords from .env): the same query through psql, as a BI tool would
docker compose exec postgres psql -h localhost -p 15432 -U cube_global cube -c "SELECT MEASURE(net_revenue) AS net_revenue, MEASURE(aov_net) AS aov_net FROM commerce_metrics"

docker compose exec postgres psql -h localhost -p 15432 -U cube_manager_fr cube -c "SELECT MEASURE(net_revenue) AS net_revenue, MEASURE(aov_net) AS aov_net FROM commerce_metrics"
```

## Demo 1.3: The non-additive ratio

In scenario A, an aggregated table stores one ratio per row, and a dashboard averages it.
This demo measures the gap with the overall ratio, then checks that Cube returns the overall ratio under five filters.

**Demo card** (`./demo.sh 1.3`):
- Question: Does the average of the average order values of an aggregated table return the average order value? And Cube, under five filters?
- Prerequisites: `./demo.sh setup`
- Services: `postgres`, `cube`
- Access: PostgreSQL (`localhost:5432`, database `warehouse`, `role_global` (password `admin`)), Cube (SQL API: `localhost:15432`, database `cube`, `cube_global` (password `admin`))
- Output: `output/demo_1_3_average_of_averages.json`, `output/demo_1_3_ratio_cube.json`
- Validation: `./validate.sh 1.3`

### The protocol

The demo builds an aggregated table in scenario A, `gold.daily_sales`, at the day x country x acquisition channel grain.
Each row carries its sums and its two ratios.

Excerpt from the `dbt/project/models/marts/daily_sales.sql` file:
```sql
-- Daily gold table, grain: day x country x acquisition channel. The ratios are computed per row:
-- they are right for that row, and wrong as soon as a tool averages them over several rows.
select order_date, country, acquisition_channel,
       count(*) filter (where not is_cancelled and not is_internal_test)            as net_orders,
       sum(paid_amount - refunded_amount) filter (where not is_internal_test)       as net_revenue,
       round(sum(paid_amount - refunded_amount) filter (where not is_internal_test)
             / nullif(count(*) filter (where not is_cancelled and not is_internal_test), 0), 2) as aov_net,
       sum(items_gross_amount) filter (where not is_cancelled and not is_internal_test)                      as items_gross_revenue,
       sum(items_cost_amount)  filter (where not is_cancelled and not is_internal_test)                      as items_cost,
       round((sum(items_gross_amount - items_cost_amount) filter (where not is_cancelled and not is_internal_test))
             / nullif(sum(items_gross_amount) filter (where not is_cancelled and not is_internal_test), 0), 4) as gross_margin_pct
from {{ ref('fct_orders') }}
group by order_date, country, acquisition_channel
```

A dashboard that displays the average order value over the year, or over a country, naturally averages the `aov_net` column.

Excerpt from the `examples/demo_1_3_average_of_averages.py` file:
```python
AVG_OF_AVG = """
SELECT avg(aov_net) FROM gold.daily_sales WHERE net_orders > 0
"""
```

For the margin, the same average applies to `gold.daily_category_margin`, built on the same model at the day x country x channel x category grain.

On the Cube side, the margin is declared like the average order value of demo 1.2, as a ratio of two sums.

Excerpt from the `cube/model/cubes/order_items.yml` file:
```yaml
      - name: gross_margin_pct
        description: Weighted gross margin = sum(revenue - cost) / sum(revenue).
        type: number
        sql: "1.0 * ({items_gross_revenue} - {items_cost}) / NULLIF({items_gross_revenue}, 0)"
```

The test repeats the comparison under five filters: the reference value of `tests/truth.py`, the answer of Cube's REST API and the average of the gold layer rows.

### What we observe

Without a filter, over the 4,380 rows of `daily_sales` (`output/demo_1_3_average_of_averages.json`), the average of the average order values gives 562.99 against an overall ratio of 528.90: +6.44%, a gap that a dashboard reader would not necessarily notice, and which carries over to every pricing or budget decision based on this figure.
The averaged margin gives 37.56% against a real margin of 29.03%: a gap of 8.52 points.

Table taken from `output/demo_1_3_ratio_cube.json`:

| Filter                          | `aov_net`: reference / Cube / average of rows     | gap    | `gross_margin_pct`: reference / Cube / average of rows     | gap       |
| ------------------------------- | ------------------------------------------------- | ------ | ---------------------------------------------------------- | --------- |
| none                            | 528.90 / 528.90 / 562.99                          | 6.44%  | 0.2903 / 0.2903 / 0.3756                                   | 8.52 pts  |
| country=FR                      | 528.79 / 528.79 / 543.94                          | 2.87%  | 0.2890 / 0.2890 / 0.3756                                   | 8.66 pts  |
| category=electronics            | 760.34 / 760.34 / not applicable                  | -      | 0.1730 / 0.1730 / 0.1729                                   | -0.01 pts |
| acquisition_channel=paid_search | 486.42 / 486.42 / 501.98                          | 3.20%  | 0.2912 / 0.2912 / 0.3755                                   | 8.43 pts  |
| period=2026-11                  | 483.01 / 483.01 / 518.35                          | 7.32%  | 0.2900 / 0.2900 / 0.3762                                   | 8.62 pts  |

Cube returns the overall ratio under all five filters: to the cent for the average order value, to the fourth decimal place for the margin.
The average of rows drifts away from it, for the average order value, by +2.87% to +7.32% depending on the filter, and for the margin by +8.43 to +8.66 points, except for the margin under `category=electronics`, where all rows carry the same category.

**Why these gaps?**
An unweighted average gives the same weight to every row, whatever the number of orders it summarizes.
For the average order value, the mechanism stems from the generator: American baskets are bigger and an American day x country x channel cell weighs as much as a French cell, which contains far more orders (15% of customers against 40%). The average of rows overweights the big baskets, hence +6.44%. Under the `country=FR` filter, this cause disappears and the gap drops to +2.87%, which leaves the effects of the channel and the promotion. Under `period=2026-11`, it rises to +7.32%: promotion days accumulate many small-basket orders, and the average of rows gives them the same weight as a quiet day.

For the margin, the rows by category mix very different margins: `electronics` has a margin of 17.30% (row `category=electronics`) and accounts for 60.3% of the line revenue, so the other two categories have significantly higher margins, since the total reaches 29.03%. Yet `electronics` only counts one row per day, country and channel, like each of the other two: the average gives it a third of the weight instead of 60%, and the margin rises by 8.5 points.

**The lesson fits in one sentence**: the sign and the size of the gap depend on the heterogeneity of the rows, and a small gap on one metric (here the average order value under `country=FR`) guarantees nothing about the next one. On another dataset, the gap could be zero or reversed.



### Replaying the demo

Commands:
```bash
# 1. Start Cube (no effect if it is already running)
docker compose --profile semantic up -d --wait cube

# 2. Average of the rows of gold.daily_sales and gold.daily_category_margin, against the overall ratio
docker compose --profile data run --rm -T tests python examples/demo_1_3_average_of_averages.py

# 3. The same ratios under five filters: reference value, Cube, average of the rows
docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_3_ratio_cube.py
```

Output of command #1:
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

Output of command #2:
```console
$ docker compose --profile data run --rm -T tests python examples/demo_1_3_average_of_averages.py
 Container cslab-tests-run-b97228b5d7c5 Creating 
 Container cslab-tests-run-b97228b5d7c5 Created 
{
  "daily_sales_rows": 4380,
  "aov_net": {
    "ratio_global": "528.90",
    "average_of_rows": "562.99",
    "gap_pct": "6.44"
  },
  "gross_margin_pct": {
    "ratio_global": "0.2903",
    "average_of_rows": "0.3756",
    "gap_points": "8.52"
  }
}
```

Output of command #3:
```console
$ docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_3_ratio_cube.py
 Container cslab-tests-run-a8ee6dce3b92 Creating 
 Container cslab-tests-run-a8ee6dce3b92 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 1 item

tests/test_demo_1_3_ratio_cube.py::test_cube_returns_global_ratio_and_average_of_rows_drifts PASSED [100%]

============================== 1 passed in 4.45s ===============================
```


#### Exploring by hand

The demo card goes over the `country=FR` filter by hand: the average of the gold layer rows as `role_global`, then Cube's ratio through the SQL API as `cube_global`.
Type each command below, enter the requested password (`PG_GLOBAL_PASSWORD`, then `CUBE_SQL_GLOBAL_PASSWORD`) and compare the two outputs with the `country=FR` row of the table.
```bash
# 4. To go further, by hand, outside --run (PG_GLOBAL_PASSWORD then CUBE_SQL_GLOBAL_PASSWORD passwords from .env): the country=FR filter, average of the gold rows then Cube's ratio
docker compose exec postgres psql -h localhost -U role_global warehouse -c "SELECT avg(aov_net) FROM gold.daily_sales WHERE net_orders > 0 AND country = 'FR'"

docker compose exec postgres psql -h localhost -p 15432 -U cube_global cube -c "SELECT MEASURE(aov_net) AS aov_net FROM commerce_metrics WHERE country = 'FR'"
```

## Demo 1.4: The share of total under a filter

In scenario B, the share of total is a Cube measure.
This demo checks what it is worth when filtering on the dimension it breaks down.

**Demo card** (`./demo.sh 1.4`):
- Question: What is the share of a category or a country worth when filtering on that category or that country?
- Prerequisites: `./demo.sh setup`
- Services: `postgres`, `cube`
- Output: `output/demo_1_4_share_of_total.json`
- Validation: `./validate.sh 1.4`

### The protocol

For the share of total, the Cube model declares a measure computed in two stages (`multi_stage`). The first one computes the total over the whole scope of the query, without breaking it down by dimension (`keep_only: []` in its `grain`). The second one divides each row by this total.

The lab writes two shares. The share of a category applies to `items_gross_revenue`, the gross revenue of the lines, because a payment has no category.

Excerpt from the `cube/model/cubes/order_items.yml` file:
```yaml
      - name: items_gross_revenue_total
        description: Total of the query's scope, computed once (inner stage grouped by nothing).
        multi_stage: true
        type: sum
        sql: "{items_gross_revenue}"
        grain:
          keep_only: []
      - name: revenue_share
        multi_stage: true
        type: number
        sql: "1.0 * {items_gross_revenue} / NULLIF({items_gross_revenue_total}, 0)"
```

The share of a country applies to `net_revenue`, the measure of the whole series, which can be broken down by country because an order belongs to a country.

Cube's documentation warns about it itself: a filter on the dimension also filters the total, and the share is then 100%. It offers a variant whose total excludes this filter.

Excerpt from the `cube/model/cubes/order_items.yml` file:
```yaml
      - name: items_gross_revenue_all_categories
        description: Same total, but a filter on category does not reach the inner stage.
        multi_stage: true
        type: sum
        sql: "{items_gross_revenue}"
        grain:
          keep_only: []
        filter:
          exclude:
            - category
      - name: revenue_share_all_categories
        multi_stage: true
        type: number
        sql: "1.0 * {items_gross_revenue} / NULLIF({items_gross_revenue_all_categories}, 0)"
```

For countries, the demo writes both variants on the `payments` cube, where the dimension to exclude is `orders.country` (the country lives on the orders cube).

Excerpt from the `cube/model/cubes/payments.yml` file:
```yaml
      - name: net_revenue_total
        description: Net revenue of the query's scope, computed once (inner stage grouped by nothing).
        multi_stage: true
        type: sum
        sql: "{net_revenue}"
        grain:
          keep_only: []
      - name: net_revenue_share
        multi_stage: true
        type: number
        sql: "1.0 * {net_revenue} / NULLIF({net_revenue_total}, 0)"
      - name: net_revenue_total_all_countries
        description: Same total, but a filter on country does not reach the inner stage.
        multi_stage: true
        type: sum
        sql: "{net_revenue}"
        grain:
          keep_only: []
        filter:
          exclude:
            - orders.country
      - name: net_revenue_share_all_countries
        multi_stage: true
        type: number
        sql: "1.0 * {net_revenue} / NULLIF({net_revenue_total_all_countries}, 0)"
```

The script reads both variants of each share through Cube's REST API (`commerce_metrics` view, global profile), without a filter then under a filter on the broken-down dimension, and places the reference value of `tests/truth.py` next to it.
One query per share and per filter.

Excerpt from the `examples/demo_1_4_share_of_total.py` file:
```python
CATEGORY_MEASURES = ["items_gross_revenue", "revenue_share", "revenue_share_all_categories"]
COUNTRY_MEASURES = ["net_revenue", "net_revenue_share", "net_revenue_share_all_countries"]


def shares(measures: list[str], dimension: str, f: Filter = Filter()) -> dict[str, dict]:
    """One Cube REST query on commerce_metrics: the measures, split by the dimension, under the filter."""
    rows = clients.cube_load(cube_query(measures, f, dimensions=[dimension]))
    return {r[f"commerce_metrics.{dimension}"]: {m: Decimal(str(r[f"commerce_metrics.{m}"])) for m in measures}
            for r in rows}
```

### What we observe

The share of the categories, without a filter then under `category = electronics` (table taken from `output/demo_1_4_share_of_total.json`):

| Filter                 | Category    | `items_gross_revenue` | `revenue_share`        | `revenue_share_all_categories` |
| ---------------------- | ----------- | --------------------- | ---------------------- | ------------------------------ |
| none                   | electronics | 47265399.31           | 0.60330323992463652951 | 0.60330323992463652951         |
| none                   | home        | 17793986.54           | 0.22712533666220650449 | 0.22712533666220650449         |
| none                   | apparel     | 13284962.70           | 0.16957142341315696600 | 0.16957142341315696600         |
| category = electronics | electronics | 47265399.31           | 1.00000000000000000000 | 0.60330323992463652951         |

The share of the countries in `net_revenue`, without a filter then under `country = FR` (same file):

| Filter       | Country | `net_revenue` | `net_revenue_share`    | `net_revenue_share_all_countries` |
| ------------ | ------- | ------------- | ---------------------- | --------------------------------- |
| none         | DE      | 18345209.66   | 0.24588554656201422750 | 0.24588554656201422750            |
| none         | ES      | 11874880.77   | 0.15916207024096787360 | 0.15916207024096787360            |
| none         | FR      | 29623901.67   | 0.39705674606213881955 | 0.39705674606213881955            |
| none         | US      | 14764743.21   | 0.19789563713487907935 | 0.19789563713487907935            |
| country = FR | FR      | 29623901.67   | 1.00000000000000000000 | 0.39705674606213881955            |


**Without a filter**, both measures give the same shares: 60.3% for electronics, 22.7% for home, 17.0% for apparel. They add up to 100% and match the reference value.

**Under a filter**, only the row of the kept category (or country) remains, and the two measures part ways:
- `revenue_share` and `net_revenue_share` are 100%. The filter has also reduced the total: electronics is the only remaining category, so it makes up all of it.
- `revenue_share_all_categories` (0.6033) and `net_revenue_share_all_countries` (0.3971) keep the share of the whole: 60.3% for electronics, 39.7% for France.

Neither of them is wrong: each one answers a different question, "what share of the filtered scope?" or "what share of the whole?".
The risk is to mistake one for the other: a dashboard that displays the first one under a country filter shows 100% to a user who wanted 39.7%.


### Replaying the demo

Commands:
```bash
# 1. Start Cube (no effect if it is already running)
docker compose --profile semantic up -d --wait cube

# 2. The shares of categories and countries, without then with a filter, against truth.py
docker compose --profile semantic run --rm -T tests python examples/demo_1_4_share_of_total.py

# 3. The demo tests: the share under a filter, against truth.py
docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_4_share_of_total.py
```

Output of command #1:
```console
$ docker compose --profile semantic up -d --wait cube
 Container cslab-postgres-1 Running 
 Container cslab-cube-1 Running 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-cube-1 Waiting 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-cube-1 Healthy 
```

Output of command #2 (the reference value of the categories, then the two filters):
```console
$ docker compose --profile semantic run --rm -T tests python examples/demo_1_4_share_of_total.py
 Container cslab-tests-run-7a35866d291d Creating 
 Container cslab-tests-run-7a35866d291d Created 
{
  "categories": {
    "truth": {
      "apparel": "0.1695714234131569659979003042",
      "electronics": "0.6033032399246365295100791287",
      "home": "0.2271253366622065044920205671"
    },
[…]
    "filter_category_electronics": {
      "electronics": {
        "items_gross_revenue": "47265399.31",
        "revenue_share": "1.00000000000000000000",
        "revenue_share_all_categories": "0.60330323992463652951"
      }
    }
[…]
    "filter_country_FR": {
      "FR": {
        "net_revenue": "29623901.67",
        "net_revenue_share": "1.00000000000000000000",
        "net_revenue_share_all_countries": "0.39705674606213881955"
      }
    }
  }
}
```

Output of command #3:
```console
$ docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_4_share_of_total.py
 Container cslab-tests-run-f9d1f373f77d Creating 
 Container cslab-tests-run-f9d1f373f77d Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 2 items

tests/test_demo_1_4_share_of_total.py::test_net_revenue_share_by_country_with_and_without_filter PASSED [ 50%]
tests/test_demo_1_4_share_of_total.py::test_share_of_total_with_and_without_filter PASSED [100%]

============================== 2 passed in 3.57s ===============================
```


## Demo 1.5: Superset and Metabase read Cube like a database

In scenario B, the BI tools read Cube's rule without rewriting it.
This demo plugs Superset and Metabase into Cube's SQL API, as into a PostgreSQL database, and checks what they read and what Cube rejects.

**Demo card** (`./demo.sh 1.5`):
- Question: Do two BI tools plugged into Cube's SQL API, as into a PostgreSQL database, return the reference value? What does Cube answer to a rejected connection?
- Prerequisites: `./demo.sh setup` (data warehouse, Cube, Superset, Metabase)
- Services: `postgres`, `cube`, `superset`, `metabase`
- Access: Superset (http://localhost:8088, `admin` / `admin`), Metabase (http://localhost:3000, `admin@cslab.org` / `admin`)
- Output: `output/demo_1_5_bi_sql_api.json`
- Validation: `./validate.sh 1.5`

### The protocol

Cube's SQL API uses the PostgreSQL protocol.
In Cube Core, it is disabled by default and is enabled through a port (`CUBEJS_PG_SQL_PORT`).
Both BI tools connect to it as to an ordinary PostgreSQL database.
Cubes and views appear there as tables.

Each user of the SQL API receives a security context, the one read by the access policy.

Excerpt from the `cube/cube.js` file:
```javascript
const SQL_USERS = {
  cube_global:     { password: process.env.CUBE_SQL_GLOBAL_PASSWORD,     securityContext: { role: 'global' } },
  cube_manager_fr: { password: process.env.CUBE_SQL_MANAGER_FR_PASSWORD, securityContext: { role: 'manager_fr', country: 'FR' } },
};

const fs = require('fs');
const path = require('path');
// A version string that changes when a model file changes: Cube recompiles the model on the next
// request instead of at the next restart (used by the propagation test).
// region: schema_version
const modelVersion = () => {
  const dir = '/cube/conf/model';
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : [`${path.join(d, e.name)}:${fs.statSync(path.join(d, e.name)).mtimeMs}`]);
  return walk(dir).sort().join('|');
};
// endregion: schema_version

module.exports = {
  schemaVersion: () => modelVersion(),
  // Called on each new SQL API connection: Cube compares the returned password with the one sent.
  checkSqlAuth: (req, user) => {
    const entry = SQL_USERS[user];
    if (!entry) throw new Error(`Unknown SQL API user: ${user}`);
    return { password: entry.password, securityContext: entry.securityContext };
  },
  // Groups matched by `access_policy` entries.
  contextToGroups: ({ securityContext }) => (securityContext.role ? [securityContext.role] : []),
};
```

Superset 6.1.0 ships no PostgreSQL driver in its image: the lab builds its own by adding `psycopg2-binary` v2.9.13. The Metabase image needed no addition.
The test creates the `cube-sql-api` connection in each tool through its REST API (if it does not exist), runs `SELECT MEASURE(net_revenue) AS net_revenue FROM commerce_metrics`, then attempts two connections that should be rejected: a wrong password and an unknown user.

Excerpt from the `tests/test_demo_1_5_bi_sql_api.py` file:
```python
def test_superset_and_metabase_read_the_truth_through_the_sql_api(output_dir):
    expected = clients.cents(truth.net_revenue())
    superset = clients.Superset()
    from_superset = clients.cents(superset.sql(superset.database_id("cube-sql-api"), SQL)[0]["net_revenue"])
    metabase = clients.Metabase()
    from_metabase = clients.cents(metabase.sql(metabase.database_id("cube-sql-api"), SQL)[0][0])
    rejected = {}
    for user, password in [("cube_global", "wrong-password"), ("unknown_user", "whatever")]:
        with pytest.raises(psycopg2.OperationalError) as err:
            clients.cube_sql(user, password)
        rejected[user] = str(err.value).strip().splitlines()[-1]
    (output_dir / "demo_1_5_bi_sql_api.json").write_text(json.dumps({
        "truth": str(expected), "superset": str(from_superset), "metabase": str(from_metabase),
        "rejected": rejected}, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    assert from_superset == expected
    assert from_metabase == expected
```

### What we observe

`output/demo_1_5_bi_sql_api.json` file:
```json
{
  "truth": "74608735.31",
  "superset": "74608735.31",
  "metabase": "74608735.31",
  "rejected": {
    "cube_global": "connection to server at \"localhost\" (127.0.0.1), port 15432 failed: FATAL:  password authentication failed for user \"cube_global\"",
    "unknown_user": "connection to server at \"localhost\" (127.0.0.1), port 15432 failed: FATAL:  password authentication failed for user \"unknown_user\""
  }
}
```

Superset and Metabase return "74,608,735.31", the reference value.
Both connections are rejected with the same message: the client does not distinguish an unknown user from a wrong password.


### Replaying the demo

Commands:
```bash
# 1. Start Cube, Superset and Metabase, then create the Metabase administrator (no effect if already done)
docker compose --profile semantic --profile bi-superset --profile bi-metabase up -d --wait cube superset metabase
docker compose --profile semantic run --rm -T tests python /lab/metabase/init_metabase.py

# 2. Create the cube-sql-api connection in each tool, read net_revenue, attempt two refused connections
docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_5_bi_sql_api.py
```

Output of command #1:
```console
$ docker compose --profile semantic --profile bi-superset --profile bi-metabase up -d --wait cube superset metabase
 Container cslab-metabase-1 Running 
 Container cslab-superset-1 Running 
 Container cslab-postgres-1 Running 
 Container cslab-cube-1 Running 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-metabase-1 Waiting 
 Container cslab-superset-1 Waiting 
 Container cslab-postgres-1 Waiting 
 Container cslab-cube-1 Waiting 
 Container cslab-cube-1 Healthy 
 Container cslab-metabase-1 Healthy 
 Container cslab-superset-1 Healthy 
 Container cslab-postgres-1 Healthy 
$ docker compose --profile semantic run --rm -T tests python /lab/metabase/init_metabase.py
 Container cslab-tests-run-d27ac9266114 Creating 
 Container cslab-tests-run-d27ac9266114 Created 
metabase: already set up
```

Output of command #2:
```console
$ docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_5_bi_sql_api.py
 Container cslab-tests-run-59e359335fc8 Creating 
 Container cslab-tests-run-59e359335fc8 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 1 item

tests/test_demo_1_5_bi_sql_api.py::test_superset_and_metabase_read_the_truth_through_the_sql_api PASSED [100%]

============================== 1 passed in 4.88s ===============================
```

After the test, the `cube-sql-api` connection remains in both tools.

#### Exploring by hand

Open Superset (http://localhost:8088, `admin` / `admin`), then SQL Lab, choose the `cube-sql-api` database and run the test query. In Metabase (http://localhost:3000), create a native SQL question on the same database. Compare both figures with the reference, then replace `net_revenue` with `aov_net`.

The expected query:
```sql
SELECT MEASURE(net_revenue) AS net_revenue FROM commerce_metrics;
```

Connection in Superset:
[![Superset sign-in page, dark theme: Username (admin) and Password fields, Sign in button](/blog/web/20270101_Blog_CoucheSemantique_A1_01.png "Superset connection to Cube")](/blog/web/20270101_Blog_CoucheSemantique_A1_01.png)

Result with Superset:
[![Superset SQL Lab on the cube-sql-api database: the query SELECT MEASURE(net_revenue) FROM commerce_metrics returns one row, 74608735.31](/blog/web/20270101_Blog_CoucheSemantique_A1_02.png "Query result in Superset")](/blog/web/20270101_Blog_CoucheSemantique_A1_02.png)

Connection in Metabase:
[![Metabase sign-in page: email address admin@cslab.org, masked password, Remember me box, Sign in button](/blog/web/20270101_Blog_CoucheSemantique_A1_03.png "Metabase connection to Cube")](/blog/web/20270101_Blog_CoucheSemantique_A1_03.png)

Result with Metabase:
[![Metabase question Sum of Net Revenue on cube-sql-api, Commerce Metrics: a single value, 74,608,735.31, in 182 ms](/blog/web/20270101_Blog_CoucheSemantique_A1_04.png "Query result in Metabase")](/blog/web/20270101_Blog_CoucheSemantique_A1_04.png)



## Demo 1.6: Eight reads, one value

This demo reads both metrics through all the paths of the lab, scenarios A and B together, and compares each one with the reference value.

**Demo card** (`./demo.sh 1.6`):
- Question: Do `net_revenue` and `aov_net` read through eight paths (SQL on the gold layer, Cube's SQL API and REST API, Superset, Metabase, three Streamlit modes) return the reference value?
- Prerequisites: `./demo.sh setup` (data warehouse, Cube and the BI tools)
- Services: `postgres`, `cube`, `superset`, `metabase`, `streamlit`
- Access: Streamlit (http://localhost:8501)
- Output: `output/demo_1_6_concordance.json`
- Validation: `./validate.sh 1.6`

### The protocol

The demo reads `net_revenue` and `aov_net` through eight paths and compares each one with the reference value.
Scenario A is represented by a SQL query written by hand on the gold layer and by mode 1 of the Streamlit application.
Scenario B goes through Cube's SQL API, its REST API, Superset (SQL Lab) and Metabase (native question), both plugged into the SQL API, and modes 2 and 3 of Streamlit.
On the SQL API side, the query is the same for all consumers.

`MEASURE()` asks for the measure aggregated by Cube: `tests/test_demo_1_6_concordance.py` file
```python
SQL_API = "SELECT MEASURE(net_revenue) AS net_revenue, MEASURE(aov_net) AS aov_net FROM commerce_metrics"
```

The Streamlit application offers the three paths on the same page.
Its mode 1 rewrites the rule in SQL, as any consumer of scenario A would: `streamlit/app.py` file
```python
GOLD_SQL = """
SELECT sum(paid_amount - refunded_amount) FILTER (WHERE NOT is_internal_test)            AS net_revenue,
       sum(paid_amount - refunded_amount) FILTER (WHERE NOT is_internal_test)
         / count(*) FILTER (WHERE NOT is_cancelled AND NOT is_internal_test)              AS aov_net
FROM gold.fct_orders
WHERE (%(country)s IS NULL OR country = %(country)s)
"""
```

The test runs the application without a browser (`streamlit.testing`), switches between the three modes and reads back the two displayed metrics.

### What we observe

Table taken from `output/demo_1_6_concordance.json`:

| Path                          | `net_revenue` | `aov_net` | gap `net_revenue` / `aov_net`   |
| ----------------------------- | ------------- | --------- | ------------------------------- |
| Reference                     | 74608735.31   | 528.90    | -                               |
| sql_gold                      | 74608735.31   | 528.90    | 0.00 / 0.00                     |
| cube_sql_api                  | 74608735.31   | 528.90    | 0.00 / 0.00                     |
| cube_rest                     | 74608735.31   | 528.90    | 0.00 / 0.00                     |
| superset                      | 74608735.31   | 528.90    | 0.00 / 0.00                     |
| metabase                      | 74608735.31   | 528.90    | 0.00 / 0.00                     |
| streamlit 1 - SQL sur la gold | 74608735.31   | 528.90    | 0.00 / 0.00                     |
| streamlit 2 - Cube SQL API    | 74608735.31   | 528.90    | 0.00 / 0.00                     |
| streamlit 3 - Cube REST       | 74608735.31   | 528.90    | 0.00 / 0.00                     |

All eight reads give both reference values, to the cent. Where four plausible queries each drifted from the reference on net revenue, on the average order value or on both (demo 1.1), all the consumers plugged in by the lab get it right.

### Replaying the demo

Commands:
```bash
# 1. Start Cube, Superset, Metabase and Streamlit, then create the Metabase administrator (no effect if already done)
docker compose --profile semantic --profile bi-superset --profile bi-metabase --profile bi-streamlit up -d --wait cube superset metabase streamlit
docker compose --profile semantic run --rm -T tests python /lab/metabase/init_metabase.py

# 2. The eight reads, each compared with truth.py
docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_6_concordance.py
```

Output of command #1:
```console
$ docker compose --profile semantic --profile bi-superset --profile bi-metabase --profile bi-streamlit up -d --wait cube superset metabase streamlit
 Container cslab-metabase-1 Running 
 Container cslab-streamlit-1 Running 
 Container cslab-cube-1 Running 
 Container cslab-superset-1 Running 
 Container cslab-postgres-1 Running 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-postgres-1 Waiting 
 Container cslab-metabase-1 Waiting 
 Container cslab-streamlit-1 Waiting 
 Container cslab-cube-1 Waiting 
 Container cslab-superset-1 Waiting 
 Container cslab-metabase-1 Healthy 
 Container cslab-superset-1 Healthy 
 Container cslab-cube-1 Healthy 
 Container cslab-postgres-1 Healthy 
 Container cslab-streamlit-1 Healthy 
$ docker compose --profile semantic run --rm -T tests python /lab/metabase/init_metabase.py
 Container cslab-tests-run-1a827b76c3aa Creating 
 Container cslab-tests-run-1a827b76c3aa Created 
metabase: already set up
```

Output of command #2:
```console
$ docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_1_6_concordance.py
 Container cslab-tests-run-e1a0074609ce Creating 
 Container cslab-tests-run-e1a0074609ce Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 1 item

tests/test_demo_1_6_concordance.py::test_eight_paths_equal_ground_truth PASSED [100%]

============================== 1 passed in 5.77s ===============================
```


#### Exploring by hand
Open Streamlit (http://localhost:8501), leave the country at "(tous)" (all) and switch from one path to another with the page's "Chemin" (path) selector: the two figures do not move.
Below the figures, the page displays the connection identity and the query sent. For the REST API, it also shows the SQL that Cube generates.

Result for `Chemin : 1 - SQL sur la gold`:
[![Streamlit app, path 1 SQL on the gold layer: net_revenue 74608735.31 and aov_net 528.90, read from cache; the SQL sent to PostgreSQL is shown](/blog/web/20270101_Blog_CoucheSemantique_A1_05.png "Streamlit, path 1: SQL on the gold layer")](/blog/web/20270101_Blog_CoucheSemantique_A1_05.png)

Result for `Chemin : 2 - Cube SQL API`:
[![Streamlit app, path 2 Cube SQL API: same values, 74608735.31 and 528.90, computed in 423 ms; the MEASURE query sent to Cube is shown](/blog/web/20270101_Blog_CoucheSemantique_A1_06.png "Streamlit, path 2: Cube SQL API")](/blog/web/20270101_Blog_CoucheSemantique_A1_06.png)

Result for `Chemin : 3 - Cube REST`:
[![Streamlit app, path 3 Cube REST: same values, computed in 256 ms; the JSON query sent to /v1/load, with its measures, is shown](/blog/web/20270101_Blog_CoucheSemantique_A1_07.png "Streamlit, path 3: Cube REST")](/blog/web/20270101_Blog_CoucheSemantique_A1_07.png)


## Stopping and cleaning up

`./demo.sh stop` stops and removes the containers of all parts. Volumes and their data remain.
`./demo.sh reset` also removes the volumes (PostgreSQL, Cube Store, Oxigraph).

Commands run by `./demo.sh stop`:
```bash
# 1. Stop and remove the containers; the PostgreSQL volume and its data remain
docker compose --profile data --profile semantic --profile semantic-preagg --profile bi-superset --profile bi-metabase --profile bi-streamlit --profile mcp-postgres --profile mcp-cube --profile mcp-contracts --profile governance --profile governance-run down
```

Commands run by `./demo.sh reset`:
```bash
# 2. Stop the services and remove the volumes
docker compose --profile data --profile semantic --profile semantic-preagg --profile bi-superset --profile bi-metabase --profile bi-streamlit --profile mcp-postgres --profile mcp-cube --profile mcp-contracts --profile governance --profile governance-run down -v
```

Output of command #1:
```console
$ docker compose --profile data --profile semantic --profile semantic-preagg --profile bi-superset --profile bi-metabase --profile bi-streamlit --profile mcp-postgres --profile mcp-cube --profile mcp-contracts --profile governance --profile governance-run down
 Container cslab-cube-1 Stopping 
 Container cslab-superset-1 Stopping 
 Container cslab-metabase-1 Stopping 
 Container cslab-streamlit-1 Stopping 
 Container cslab-cube-1 Stopped 
 Container cslab-cube-1 Removing 
 Container cslab-cube-1 Removed 
 Container cslab-streamlit-1 Stopped 
 Container cslab-streamlit-1 Removing 
 Container cslab-streamlit-1 Removed 
 Container cslab-superset-1 Stopped 
 Container cslab-superset-1 Removing 
 Container cslab-superset-1 Removed 
 Container cslab-metabase-1 Stopped 
 Container cslab-metabase-1 Removing 
 Container cslab-metabase-1 Removed 
 Container cslab-postgres-1 Stopping 
 Container cslab-postgres-1 Stopped 
 Container cslab-postgres-1 Removing 
 Container cslab-postgres-1 Removed 
```

Output of command #2:
```console
$ docker compose --profile data --profile semantic --profile semantic-preagg --profile bi-superset --profile bi-metabase --profile bi-streamlit --profile mcp-postgres --profile mcp-cube --profile mcp-contracts --profile governance --profile governance-run down -v
 Volume cslab_pgdata Removing 
 Volume cslab_cubestore-data Removing 
 Volume cslab_oxigraph-data Removing 
 Volume cslab_cubestore-data Removed 
 Volume cslab_pgdata Removed 
 Volume cslab_oxigraph-data Removed 
```

# Summary

## Benefits, demonstrated

- **A verifiable concordance**:
    - Six reads through Cube return the reference value where four plausible queries each drift from it, on net revenue, on the average order value or on both.
- **A ratio that stays right at any grouping**:
    - Cube recomputes the average order value and the margin from their components under each filter. The average of the rows of a daily table does not.
- **A named definition choice**:
    - The share of total under a filter exists in two explicit variants, instead of an implicit behavior of each tool.
- **Several tools on a single definition**:
    - Superset and Metabase read Cube like a PostgreSQL database, without any Cube-specific connector.

## Drawbacks and hidden complexity

- **One more component**:
    - The semantic model becomes a component to test, version and operate, with its resources and its authentication.
- **The operating cost depends on the location**:
    - As an external layer, Cube Core requires several components to operate in production (two API instances, a refresh worker, a router and two Cube Store workers) and dbt reserves its serving API for a paid plan.
    - A warehouse object avoids these costs, at the price of a dependency on the data warehouse.
- **A layer only answers about what it models**:
    - A dimension outside the model, or not linked to the metric, requires modeling before answering.
- **Definitions remain choices**:
    - The layer makes a rule unique. It does not say whether the share of total must ignore the filter, nor whether a test order counts in the margin. Someone has to make the decision and take responsibility for it (governance).

## When to do without a semantic layer

- **A single BI tool and no agent**:
    - The tool's model is enough, whether it is a Power BI semantic model or Looker's LookML. The layer then adds one more component to manage for no benefit, provided analysts consume this shared model: within the same tool, two workbooks can redefine the same metric.
- **Few, stable metrics, maintained by one team**:
    - A well-tested dbt gold layer, the lab's scenario A, covers the need as long as no non-additive metric is requested at several grains.
    - A table can store numerator and denominator and let BI do the division: this holds with a single BI tool. With two BI tools, each one writes its own division, and the divergence comes back.
- **Unstable data model**:
    - The layer freezes definitions on tables that change every week: each table change breaks it too, and maintaining it can cost more than the single definition brings.
- **No capacity to operate one more service**:
    - The definition goes into the data warehouse or into the BI tool: nothing more to run, but each location has its limits. A warehouse object only sees the data of that warehouse, and a BI tool model remains specific to that tool.
- **No owner for the metrics**:
    - Before choosing a tool, name who decides on a definition (governance).
