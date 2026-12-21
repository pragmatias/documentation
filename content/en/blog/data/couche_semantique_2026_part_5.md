---
Categories : ["Data"]
Tags : ["Semantic Layer","Cube","dbt","Snowflake","Databricks","BigQuery"]
series : ["Couche Semantique 2026"]
series_order : 5
title : "Semantic Layer 2026 (5/5): Evaluation and state of the art"
date : 2026-12-23
draft : true
toc: true
---

This five-part series takes stock, as of late 2026, of the semantic layer in a data platform: where to put the definition of a metric, how to write it only once, govern it, open it to AI agents and choose a tool.

In this part, we place nine solutions on a grid of six criteria, whether they live in the BI tool, in the data warehouse or in an external layer, and review their statuses as of December 2026, each one dated and sourced.
We will also present two decision guides, one for BI, the other for agents.

<!--more-->

This part runs nothing new. It builds on the previous parts and on vendor documentation.

> [!warning]
> This series reflects my knowledge of the subject as of late 2026. It may contain inaccuracies, and I may have missed recent changes (versions, statuses, prices).

# Understanding


## Evaluation grid

**The series evaluates the solutions on the following six criteria**:
1. Model portability: can the definition leave the tool, for example in the Ossie format?
2. AI agent access without rewriting: can an agent use the existing definition, through an MCP server or an API, without writing it a second time?
3. BI and AI agent consistency: do the dashboard and the agent rely on the same definition?
4. Data warehouse dependency: which sources can the solution read, a single platform or several?
5. Entry cost: what do you have to pay to start (license, plan, compute)?
6. Operability: who runs the service, and what does the documentation say about its availability?


**Inclusion rule**: nine solutions spread over three locations.
The location says who carries the definition.
- In the BI tool: Looker (LookML), Power BI (semantic model), Strategy Mosaic
- In the data warehouse: Snowflake Semantic Views, Databricks Metric Views, BigQuery measures
- In an external layer: dbt Semantic Layer, Cube Core, AtScale


### Summary matrix

| Solution                     | Model portability                                     | AI agent access without rewriting                             | BI and AI agent consistency       | Data warehouse dependency                                             | Entry cost                                      | Operability                             |
| ---------------------------- | ----------------------------------------------------- | ------------------------------------------------------------- | --------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------- | --------------------------------------- |
| Looker (LookML)              | Ossie: import only, in development                    | Vendor MCP, preview                                           | Same model for BI and the agent   | SQL pushed to the warehouse, open interfaces on BigQuery only         | Quote-based or commercial                       | Managed service, SLA                    |
| Power BI (semantic model)    | Ossie: import and export, in development              | Vendor MCP, GA                                                | Same model for BI and the agent   | Multiple sources, Fabric for Direct Lake mode                         | Public price                                    | Managed service, stated availability    |
| Strategy Mosaic              | Ossie: import and export, with limitations            | Vendor MCP, status not found                                  | Two modes with documented gaps    | Two modes (live or in-memory)                                         | No information                                  | No information                          |
| Snowflake Semantic Views     | Ossie: import and export, preview                     | Vendor MCP, status not found                                  | Same model for BI and the agent   | Single platform                                                       | Cortex Analyst messages + warehouse compute     | No service to deploy                    |
| Databricks Metric Views      | Ossie: import and export, in development              | Vendor MCP, GA (Genie One), preview (Genie Agent)             | Same model for BI and the agent   | Single platform                                                       | No additional cost                              | No service to deploy                    |
| BigQuery measures            | Ossie: export only, in development                    | Vendor MCP, GA                                                | Not established by the documentation | Single platform                                                    | Warehouse compute                               | Managed service, SLA                    |
| dbt Semantic Layer           | Ossie: import and export, with limitations            | MCP reserved for the paid plan                                | Same model for BI and the agent   | SQL pushed to the warehouse                                           | MetricFlow: open source; Platform: paid         | Platform: managed service, no SLA noted |
| Cube Core                    | Ossie: import and export, preview                     | Core: REST and SQL APIs, Cloud: MCP on all plans              | Same model for BI and the agent   | SQL pushed to the warehouse                                           | Core: open source, you run it yourself          | Core: to be operated                    |
| AtScale                      | Ossie: no converter found, open SML format            | Vendor MCP, status not found                                  | Same model for BI and the agent   | Listed warehouses                                                     | Quote-based or commercial                       | No information                          |


### Access, portability, dependency

#### In the BI tool

| Criterion                         | Looker (LookML)                                                                                                                                                                                                   | Power BI (semantic model)                                                                                                                                                                                                                                          | Strategy Mosaic                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Model portability                 | [LookML](https://docs.cloud.google.com/looker/docs/what-is-lookml), Ossie: one-way [converter from Ossie to LookML](https://github.com/apache/ossie-converters/tree/main/bigquery) in development                | [Power BI semantic model](https://learn.microsoft.com/en-us/fabric/data-warehouse/semantic-models), Ossie: two-way [project converter](https://github.com/apache/ossie-converters/tree/main/microsoft) on a specification in development                        | [Strategy schema objects](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/attributes_in_model.htm), Ossie: [import and export](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/mosaic_osi_import.htm) in the product since 2026-07 ([release notes](https://www2.strategy.com/producthelp/current/readme/en-us/content/whats_new.htm))        |
| AI agent access without rewriting | [Managed MCP](https://docs.cloud.google.com/looker/docs/mcp) in preview, conversation through [MCP Toolbox](https://mcp-toolbox.dev/integrations/looker/tools/looker-conversational-analytics/)                  | [Fabric IQ MCP](https://learn.microsoft.com/en-us/fabric/iq/connectors/fabric-iq-mcp): GA, read-only, the agent composes DAX                                                                                                                                      | [Strategy MCP server](https://www2.strategy.com/producthelp/Current/NextGenAI/en-us/Content/agent_MCPServerIntegration.htm), Mosaic endpoint built in since Strategy One of March 2026                                                                                                                                                                                                        |
| Data warehouse dependency         | SQL generated to the warehouse, [JDBC](https://docs.cloud.google.com/looker/docs/sql-interface) and [Tableau connector](https://docs.cloud.google.com/looker/docs/tableau-connector) on BigQuery                 | Multiple sources in Import or DirectQuery ([data sources](https://learn.microsoft.com/en-us/power-bi/connect-data/desktop-data-sources)), Fabric for [Direct Lake](https://learn.microsoft.com/en-us/fabric/data-warehouse/semantic-models) mode                   | Two query modes, [Live or In-Memory](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/mosaic_studio_limitations.htm)                                                                                                                                                                                                                                                         |

#### In the data warehouse

| Criterion | Snowflake Semantic Views | Databricks Metric Views | BigQuery measures |
|---|---|---|---|
| Model portability | [Schema object](https://docs.snowflake.com/en/user-guide/views-semantic/overview), Ossie: [export](https://docs.snowflake.com/en/sql-reference/functions/system_read_ossie_yaml_from_semantic_view) and [import](https://docs.snowflake.com/en/sql-reference/stored-procedures/system_create_semantic_view_from_ossie_yaml) in preview | Definition in [versioned YAML](https://docs.databricks.com/aws/en/metric-views/data-modeling/syntax), two-way [Ossie converter](https://github.com/apache/ossie-converters/tree/main/databricks) in development | Definition in SQL on a property graph ([Google post](https://cloud.google.com/blog/products/data-analytics/bigquery-measures-ga-unifying-bi-metrics-and-knowledge-graphs)), Ossie: [export only](https://github.com/apache/ossie-converters/blob/main/interop/README.md) in development |
| AI agent access without rewriting | [Managed MCP](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-mcp): Cortex agent recommended | [Genie One MCP](https://docs.databricks.com/aws/en/agents/mcp-tools/genie-mcp) in GA, [Genie Agent MCP](https://docs.databricks.com/aws/en/agents/mcp-tools/genie-agent) in Public Preview | [Remote MCP server of the Conversational Analytics API](https://docs.cloud.google.com/gemini/data-agents/conversational-analytics-api/release-notes) in GA, [BigQuery MCP server](https://docs.cloud.google.com/bigquery/docs/use-bigquery-mcp): metadata and SQL, without a conversation tool, [MCP Toolbox](https://mcp-toolbox.dev/integrations/bigquery/tools/bigquery-conversational-analytics/) to be hosted |
| Data warehouse dependency | [Snowflake data only](https://docs.snowflake.com/en/user-guide/views-semantic/overview) | Unity Catalog | BigQuery warehouse |

#### In an external layer

| Criterion | dbt Semantic Layer | Cube Core | AtScale |
|---|---|---|---|
| Model portability | Ossie: [reading and writing documents](https://docs.getdbt.com/docs/build/ossie-semantic-models) with limitations | Ossie: [import and export](https://docs.cube.dev/docs/integrations/apache-ossie) in preview, [CLI and open converter](https://cube.dev/blog/introducing-apache-ossie-integration) | [SML](https://www.atscale.com/press/atscale-announces-the-open-source-release-of-semantic-modeling-language/): open YAML under Apache 2.0, [converters](https://github.com/semanticdatalayer/sml-converters) from dbt and Power BI to SML, and from SML to Cortex Analyst. No Ossie converter found |
| AI agent access without rewriting | [MCP](https://docs.getdbt.com/docs/dbt-ai/mcp-available-tools) with dbt Platform only | REST API, [hosted MCP](https://docs.cube.dev/docs/integrations/mcp-server) in Cube Cloud only | [AtScale MCP server](https://documentation.atscale.com/container/connect-integrate/connecting-with-ai): metric requested by name, warehouse SQL retrievable, SML model writing tools also exposed ([vendor post](https://www.atscale.com/blog/connect-ai-agent-semantic-layer-mcp/)) |
| Data warehouse dependency | SQL compiled to the warehouse | [Pushdown](https://cube.dev/docs/product/caching) to the warehouse | On the fly, without copy. Supported warehouses: Databricks SQL, BigQuery, Snowflake, Redshift, PostgreSQL 14 ([documentation](https://documentation.atscale.com/container/product-requirements/supported-tools-and-platforms)) |


### Entry cost, operations, consistency

#### In the BI tool

| Criterion | Looker (LookML) | Power BI (semantic model) | Strategy Mosaic |
|---|---|---|---|
| Entry cost | [Quote-based](https://cloud.google.com/looker/pricing) | [Pro $14 and Premium Per User $24](https://www.microsoft.com/en-us/power-platform/products/power-bi/pricing), Fabric capacity at variable price | No information |
| Operability | Service managed by Google: [SLA](https://cloud.google.com/terms/looker-core/sla) of 99.5% (Standard) and 99.9% (Enterprise, Embed) | SaaS: [99.9% availability stated](https://learn.microsoft.com/en-us/azure/well-architected/microsoft-fabric/reliability) by the reliability guide | No information |
| BI and AI agent consistency | The same LookML models serve the [Open SQL Interface](https://docs.cloud.google.com/looker/docs/sql-interface) and the [managed MCP](https://docs.cloud.google.com/looker/docs/mcp) | The [MCP](https://learn.microsoft.com/en-us/fabric/iq/connectors/fabric-iq-mcp) runs DAX on one semantic model per call | Two query modes: the [limitations page](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/mosaic_studio_limitations.htm) warns of "Differences between Live and In-Memory answers for the same view" |

#### In the data warehouse

| Criterion                   | Snowflake Semantic Views                                                                                                                                                 | Databricks Metric Views                                                                                                                                                                                                   | BigQuery measures                                                                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entry cost                  | Based on the cost of Snowflake compute                                                                                                                                   | Based on the cost of Databricks compute                                                                                                                                                                                   | Based on the cost of BigQuery compute                                                                                                                      |
| Operability                 | Schema object, no service to deploy                                                                                                                                      | Unity Catalog object; [materialization](https://docs.databricks.com/aws/en/uc-semantics/metric-views/manage), serverless compute required                                                                                 | [BigQuery SLA](https://cloud.google.com/bigquery/sla) of 99.99% outside the Standard edition, measures available with the Enterprise and Enterprise Plus editions or on-demand pricing, not in the Standard edition |
| BI and AI agent consistency | The same object is queried with `SELECT` and plugs into Cortex Analyst and agents ([documentation](https://docs.snowflake.com/en/user-guide/views-semantic/querying)) | [Genie](https://docs.databricks.com/aws/en/genie-agents/concepts) accepts Metric Views, [dashboards](https://docs.databricks.com/aws/en/dashboards/manage/data-modeling/datasets) read them with `MEASURE` | The [overview](https://docs.cloud.google.com/bigquery/docs/graph-overview) says that agents can use measures, without saying through which access |

#### In an external layer

| Criterion                   | dbt Semantic Layer                                                                                                                                                                  | Cube Core                                                                                                                                                                                                                                                             | AtScale                                                                                                                                                   |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entry cost                  | MetricFlow Apache 2.0 ([dbt Labs post](https://www.getdbt.com/blog/open-source-metricflow-governed-metrics)), [paid serving API](https://docs.getdbt.com/docs/dbt-apis/sl-jdbc)    | [production stack](https://docs.cube.dev/admin/deployment/core#production-checklist) to operate, Cube Cloud Enterprise                                                                                                                                                | Commercial                                                                                                                                                |
| Operability                 | [Paid service](https://docs.getdbt.com/docs/dbt-apis/sl-jdbc), [querying](https://docs.getdbt.com/docs/use-dbt-semantic-layer/setup-sl) in a deployment environment only | [Production](https://docs.cube.dev/admin/deployment/core#production-checklist): at least 2 API instances, a refresh worker, a router, 2 Cube Store workers. [High availability](https://docs.cube.dev/cube-core/running-in-production): at least 2 independent clusters | Installer and Container versions                                                                                                                           |
| BI and AI agent consistency | Metric "refreshed everywhere it's invoked" according to the [documentation](https://docs.getdbt.com/docs/use-dbt-semantic-layer/dbt-sl), agents through the dbt MCP              | Use of the SQL API or the REST API                                                                                                                                                                                                                                    | [C2026.3.0](https://documentation.atscale.com/container/release-notes/C2026.3/new-features-and-improvements): JDBC strings "consistent for all BI tools" |




## State of the art - December 2026

The diagram follows the path of a piece of data, from the data warehouse to the consumer, and places the nine solutions of the grid at their location, according to the vendor that carries the definition.
The solid arrows go from the data to the consumer. The query travels the opposite way.
An exchange format links the three locations without executing queries, and a catalog documents the definitions without computing them.

```mermaid
flowchart LR
    TAB[("Data warehouse<br/>tables/views")]
    subgraph BI["Semantic layer in the BI tool"]
        LK["Looker (LookML)"]
        PBI["Power BI / Fabric"]
        MOS["Strategy Mosaic"]
    end
    subgraph DW["Semantic layer in the data warehouse"]
        SV["Snowflake Semantic Views"]
        MV["Databricks Metric Views"]
        BQ["BigQuery measures"]
    end
    subgraph EXT["External semantic layer"]
        DBT["dbt Semantic Layer"]
        CUBE["Cube"]
        ATS["AtScale"]
    end
    TOOL["Third-party BI tool"]
    subgraph CONS["Consumers"]
        HUM["Analysts<br/>dashboards, exploration"]
        AG["AI agents"]
    end
    OSSIE[["Apache Ossie"]]
    CAT[("Catalog")]
    TAB -->|"objects read by the definition"| DW
    TAB -->|"computation run in the warehouse"| EXT
    TAB -->|"objects read by the definition"| BI
    DW -->|"values served in SQL"| TOOL
    EXT -->|"values served by the connector"| TOOL
    BI -.->|"open interfaces<br/>depending on the plan"| TOOL
    TOOL --> HUM
    BI -->|"values served by the tool"| HUM
    DW -.->|"access depending on the tool"| AG
    EXT -.->|"access depending on the tool"| AG
    BI -.->|"access depending on the tool"| AG
    OSSIE -.->|"exchange format"| DW
    OSSIE -.->|"exchange format"| EXT
    OSSIE -.->|"exchange format"| BI
    DW -.->|"definitions ingested<br/>depending on the catalog"| CAT
    EXT -.->|"definitions ingested<br/>depending on the catalog"| CAT
    BI -.->|"definitions ingested<br/>depending on the catalog"| CAT
    CAT -.->|"access to the documentation"| CONS
```

Three paths coexist:
1. In the BI tool, the same definition is read by the tool's dashboards and opened to third-party tools through interfaces specific to each offering.
2. In the data warehouse, the definition is a warehouse object that the BI tool queries in SQL.
3. In the external layer, a service sits between the warehouse and the BI tool, and pushes the computation down to the warehouse.

For agents, access goes through the vendor's MCP server or API, when it exists.

### In the BI tool

Tableau and Qlik, presented at the end of the section, are not part of the nine solutions evaluated on the grid.

- **Looker**
    - [LookML](https://docs.cloud.google.com/looker/docs/what-is-lookml) is a declarative language that Looker's SQL generator translates before execution on the data warehouse.
    - Looker opens its models to third-party tools in three ways (the definition remains LookML, the third-party tool queries the model without receiving it):
        - The *[Open SQL Interface](https://docs.cloud.google.com/looker/docs/sql-interface)* serves any JDBC application, on BigQuery projects only.
        - The [Tableau connector](https://docs.cloud.google.com/looker/docs/tableau-connector) also requires a BigQuery model and does not join two Explores.
        - The [Power BI connector](https://docs.cloud.google.com/looker/docs/powerbi-connector) seems rather limited.
- **Power BI and Fabric**:
    - In Fabric, the semantic layer is the [Power BI semantic model](https://learn.microsoft.com/en-us/fabric/data-warehouse/semantic-models), an independent Fabric item. Since 2025-09-05, it is no longer created automatically with a warehouse, a lakehouse or a mirrored item. A new model created on a Fabric warehouse is in Direct Lake mode.
    - [Fabric IQ](https://learn.microsoft.com/en-us/fabric/iq/overview), in preview, adds an ontology that takes the DAX measures as metrics.
        - The definition lives in the Power BI model, in DAX, and not in the data warehouse.
    - On the agent side, [Fabric IQ MCP](https://learn.microsoft.com/en-us/fabric/iq/connectors/fabric-iq-mcp) gives read-only access where the agent composes its DAX.
- **Strategy Mosaic**:
    - "Universal" layer offered by Strategy
    - Attributes and metrics are [schema objects created in Mosaic Studio](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/attributes_in_model.htm), accessible through [JDBC, XMLA, REST and Python](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/mosaic_connector.htm).
    - [Tableau](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/usl_tableau.htm) goes through the Trino JDBC driver to connect to Strategy.
    - Access with Power BI through DAX queries is a "[Preview Feature](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/mosaic_powerbi_dax.htm)"
    - [Ossie import and export](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/mosaic_osi_import.htm) seem to be available but not yet mature (with certain limitations on both export and import).
- **Tableau (Salesforce)**:
    - Tableau's semantic layer is a [semantic model](https://help.tableau.com/current/tableau-next/en-us/tableau_next_overview.htm): a data model and business definitions (field names, aggregations, calculations), created in Data 360 or in Tableau Next, on which metrics are built.
    - Tableau Desktop (since 2025.2) and Tableau Cloud read it through the [Tableau Semantics connector](https://help.tableau.com/current/pro/desktop/en-us/examples_tableau_semantics.htm).
    - For Ossie, Salesforce and Tableau say they have [contributed the Tableau semantic translator](https://www.salesforce.com/blog/alliance-to-apache-next-chapter-for-open-semantics/) and the [converters repository](https://github.com/apache/ossie-converters) contains `salesforce` and `tableau` folders.
- **Qlik**:
    - [Semantic models](https://help.qlik.com/en-us/cloud-services/Subsystems/Hub/Content/Sense_Hub/DataIntegration/DataProducts/semantic-models-in-data-products.htm) live in data products: tables, relationships, dimensions and measures, which appear as master items in applications. Dimensions and measures can be linked to glossary terms, and access follows the rules of the data product.
    - The [known limitations](https://help.qlik.com/en-US/cloud-services/Subsystems/Hub/Content/Sense_Hub/DataIntegration/DataProducts/semantic-models-known-issues.htm): no export of the model to a file, no import from another tenant.
    - The [Qlik MCP server](https://help.qlik.com/en-US/cloud-services/Subsystems/Hub/Content/Sense_Hub/QlikMCP/Qlik-MCP-server.htm) offers [tools](https://help.qlik.com/en-US/cloud-services/Subsystems/Hub/Content/Sense_Hub/QlikMCP/Qlik-MCP-server-tools.htm) that read, create, modify and delete the semantic model of a data product.


### In the data warehouse

- **Snowflake Semantic Views**:
    - [Native schema object](https://docs.snowflake.com/en/user-guide/views-semantic/overview), consumed by Cortex Analyst and queryable in SQL.
    - It only sees the data of the Snowflake warehouse.
    - It suits teams whose data is already in Snowflake.
- **Databricks Unity Catalog Metric Views**:
    - Metric views define metrics in SQL, governed by Unity Catalog.
    - The GA of "Unity Catalog Business Semantics" dates from [2026-04-02](https://www.databricks.com/blog/redefining-semantics-data-layer-future-bi-and-ai), and sub-features (window measures, OpenSharing sharing) reached GA separately on [2026-10-06](https://docs.databricks.com/aws/en/release-notes/product/2026/october).
    - The [Genie One](https://docs.databricks.com/aws/en/agents/mcp-tools/genie-mcp) assistant relies on them.
- **BigQuery measures**:
    - A `MEASURE(...)` declared in a BigQuery property graph, locked on a key to avoid double counting, queried with `GRAPH_EXPAND` and `AGG`.
    - BigQuery Graph in GA on 2026-08-31, measures in GA on 2026-11-10 ([GCP blog](https://cloud.google.com/blog/products/data-analytics/bigquery-measures-ga-unifying-bi-metrics-and-knowledge-graphs)).
- **Redshift and Azure Synapse**:
    - No service seems to manage objects that could be considered part of a semantic layer.



### External layer

- **dbt Semantic Layer and MetricFlow**:
    - MetricFlow moved to Apache 2.0 on 2025-10-14 ([dbt Labs post](https://www.getdbt.com/blog/open-source-metricflow-governed-metrics)).
    - The hosted service that exposes the metrics through JDBC, GraphQL and SDK remains [paid](https://docs.getdbt.com/docs/dbt-apis/sl-jdbc) (dbt Platform).
- **Cube**:
    - Cube Core is under the [Apache 2.0 license](https://cube.dev/docs/product/administration/distribution) and [pushes the computation down to the designated warehouse](https://cube.dev/docs/product/caching).
    - Its [production stack](https://docs.cube.dev/admin/deployment/core#production-checklist) includes at least two API instances, a refresh worker, a Cube Store router and at least two Cube Store workers.
    - The [DAX API](https://docs.cube.dev/reference/core-data-apis/dax-api), which gives native access to Power BI, is a Cube Cloud feature, Enterprise plan.
- **AtScale**:
    - Commercial "universal semantic layer" ([vendor website](https://www.atscale.com)): it queries cloud warehouses on the fly without copy and accelerates with aggregates built in the warehouse.

### Ossie, the exchange axis

- Apache Ossie is an open specification for semantic layer and ontology. Its goal is that a model written in one tool can eventually be read by the others. [The ASF statement carried by the project](https://github.com/apache/ossie/blob/main/DISCLAIMER) specifies that "incubation status is not necessarily a reflection of the completeness or stability of the code".
- Two limits of scope:
    - A format describes definitions: execution remains with the engines.
    - An exchange can cover less than the original model. For example:
        - [Mosaic](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/mosaic_osi_import.htm)'s export loses security filters, ACLs and hierarchies.
        - The part 2 lab made it possible to try the export of [dbt Core 1.12.8](https://docs.getdbt.com/docs/build/ossie-semantic-models): on the four single-dataset metrics, the exported expression wraps the written aggregate in a second aggregate and PostgreSQL refuses it ("aggregate function calls cannot be nested"), whereas the written expression returns the expected value. The export also adds a relationship and breaks `aov_net` down into numerator and denominator.



### Catalogs and agents

Catalogs carry the meaning that the semantic layer does not carry: term definitions, relationships, owners, lineage. Parts 1 and 3 positioned catalogs in relation to the semantic layer.
The five catalogs below expose context through an MCP server.
We do not have enough information to assess the maturity and status of the MCP servers of the five solutions.

The catalogs:
- OpenMetadata: [MCP documentation](https://docs.open-metadata.org/v2.1.x/how-to-guides/mcp/reference)
- DataHub: [MCP documentation](https://docs.datahub.com/docs/features/feature-guides/mcp)
- Collibra: [product page](https://www.collibra.com/products/mcp-server)
- Actian, formerly Zeenea: [product page](https://www.actian.com/mcp-server/)
- DataGalaxy: [product page](https://www.datagalaxy.com/en/product/mcp-server/)

> [!Tip]
> Catalogs can answer "what does this term mean, where does it live, who is responsible for it, where does it come from".
> To get a figure, the agent goes through a tool on a semantic layer, a BI tool or the data warehouse.

### Agents: who offers what

Each vendor sets a different condition for an agent's access to the layer:

| Tool       | MCP server giving access to the layer                                                                                                                                        | Condition or status                                                                             | Identity                                                                                                                             |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| dbt        | [`dbt-mcp`](https://docs.getdbt.com/docs/dbt-ai/setup-local-mcp): `list_metrics`, `get_dimensions`, `query_metrics`…                                                         | [Semantic Layer tools](https://docs.getdbt.com/docs/dbt-ai/mcp-available-tools): dbt Platform  | Service token                                                                                                                        |
| Cube       | [Hosted server](https://docs.cube.dev/docs/integrations/mcp-server), [more than thirty tools](https://docs.cube.dev/docs/integrations/mcp-server/tools)                      | Cube Cloud                                                                                      | OAuth PKCE, each tool runs as the user                                                                                               |
| Snowflake  | [Managed server](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-mcp): `CORTEX_AGENT_RUN` (recommended) or `CORTEX_ANALYST_MESSAGE`                  | `CORTEX_ANALYST_MESSAGE`: Semantic Views only. MCP server: 50 tools at most                     | Snowflake or external OAuth                                                                                                          |
| Databricks | [Genie One MCP](https://docs.databricks.com/aws/en/agents/mcp-tools/genie-mcp), [Genie Agent MCP](https://docs.databricks.com/aws/en/agents/mcp-tools/genie-agent)           | Genie One MCP: GA, Genie Agent MCP: Public Preview                                              | Data: the user's Unity Catalog permissions, Genie Agent MCP: compute with the author's credentials, outside Unity Gateway            |
| Looker     | [Managed server](https://docs.cloud.google.com/looker/docs/mcp), [MCP Toolbox](https://mcp-toolbox.dev/integrations/looker/prebuilt-configs/looker/) for other instances     | Preview, Looker-hosted instances, tools disabled by default                                     | OAuth 2.1                                                                                                                            |
| Power BI   | [Fabric IQ MCP](https://learn.microsoft.com/en-us/fabric/iq/connectors/fabric-iq-mcp): `GetSemanticModelSchema`, `ExecuteQuery` (DAX)                                        | GA, read-only, supports neither Fabric ontologies nor data agents                               | Delegated Entra ID                                                                                                                   |
| Superset   | [Built-in MCP](https://superset.apache.org/admin-docs/configuration/mcp-server/): `list_metrics`, `query_dataset`, `get_compatible_dimensions`, `execute_sql`…               | Authentication disabled by default                                                              | JWT if authentication is enabled, RBAC enabled by default                                                                            |
| Metabase   | [Built-in MCP](https://www.metabase.com/docs/latest/ai/mcp), [23 tools](https://www.metabase.com/docs/latest/ai/mcp-tools) including `execute_query`, `glossary`, `execute_sql` | All plans                                                                                    | OAuth 2.0; the user's privileges cap the agent                                                                                       |


**Platform assistants**:

| Platform     | Assistant                                                                                                                          | Relies on                                                              | MCP exposure                                                                                                                                                 |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Databricks   | Genie One                                                                                                                          | Metric Views, Unity Ontology (presented below)                         | Genie One MCP                                                                                                                                                |
| Snowflake    | [CoWork](https://docs.snowflake.com/en/user-guide/snowflake-cortex/snowflake-cowork) (formerly Snowflake Intelligence), Cortex Agents | Semantic Views, semantic models, Cortex Search                     | Managed MCP server exposing a Cortex Agent                                                                                                                   |
| Google Cloud | [Conversational Analytics API](https://docs.cloud.google.com/gemini/data-agents/conversational-analytics-api/integration-patterns) | BigQuery and Looker sources                                            | Remote MCP server of the API (`list_data_agents`, `get_data_agent`, `chat`), MCP Toolbox for Databases remains a tool to be hosted                           |
| Microsoft    | [Fabric data agent](https://learn.microsoft.com/en-us/fabric/data-science/concept-data-agent)                                      | Lakehouse, warehouse, Power BI model, KQL, ontology, Microsoft Graph   | [Single-tool MCP server](https://learn.microsoft.com/en-us/fabric/data-science/data-agent-mcp-server)                                                        |


**[MCP Toolbox for Databases](https://github.com/googleapis/mcp-toolbox)** is an open source MCP server under the Apache 2.0 license, to be hosted.
It works with prebuilt configurations or with tools declared in `tools.yaml`, and covers many sources, both Google Cloud and others (PostgreSQL, MySQL, SQL Server, Snowflake, Trino, ClickHouse, etc.).


### Vendor ontologies

The semantic layer says how a metric is computed, the ontology says what the business objects are and how they are related (part 3).
Writing it by hand takes a long time: three offerings produce a first draft from what already exists.

| Offering | Starts from | What is produced | What the human does | Status |
|---|---|---|---|---|
| [Fabric IQ](https://learn.microsoft.com/en-us/fabric/iq/ontology/overview) (Microsoft) | Power BI semantic models, connected Fabric sources | Entity types and relationships, DAX measures become metrics | Reviews the changes proposed by the ontology agent before applying them | Preview |
| [Unity Ontology](https://docs.databricks.com/aws/en/genie/genie-ontology) (Databricks, formerly Genie Ontology) | Metric views, dashboards, SQL queries, external BI tools | Snippets: metric definitions, reference sources, business rules, each with an authority score | Does not modify a snippet: fixes the source, or declares the definition (metric view for example) | GA |
| [Auto-Ontology](https://github.com/NVIDIA/auto-ontology) (NVIDIA, Apache 2.0) | Metadata (tables, keys, views, query history) and value profiling | Business terms and their SQL attributes, read by agents through MCP | Tests with real questions, corrects then certifies | No release published |

**"Generated" does not mean "validated"**:
- Fabric IQ and Auto-Ontology put a human review in the process.
- Unity Ontology builds and maintains the learned context on its own: its documentation describes no validation step.
    - An old dashboard that forgets to exclude test orders can therefore feed this context. The countermeasure: declare the measure in a metric view, which the ontology ranks higher.

> [!Warning]
> In Unity Ontology, snippets drawn from external sources (a BI tool, for example) are visible to all users of the account, whatever their privileges in the original tool.

None of these three offerings is tested in the lab.


# Experiment

## Replaying the whole series

The source code of the whole series is in the [cslab2026](https://github.com/pragmatias/cslab2026) Git repository.
A single script, `validate.sh`, replays the demos of parts 1 to 4 from the root of the lab. It starts from scratch every time and only succeeds if all tests pass.

Commands:
```bash
# 1. List the demos and the tests each one runs
./validate.sh --list
# 2. Rebuild everything from scratch and run all the tests; the services stop at the end
./validate.sh
```

Output of command #1:
```console
$ ./validate.sh --list
1.1    tests/test_demo_1_1_divergence.py::test_every_naive_query_drifts
1.2    tests/test_demo_1_2_rule_once.py
1.3    tests/test_demo_1_3_average_of_averages.py::test_runs tests/test_demo_1_3_ratio_cube.py
1.4    tests/test_demo_1_4_share_of_total.py
1.5    tests/test_demo_1_5_bi_sql_api.py
1.6    tests/test_demo_1_6_concordance.py
1      (part 1 only) tests/test_part_1_dataset.py
2.1    tests/test_demo_2_1_cube_model.py
2.2    tests/test_demo_2_2_fan_out.py
2.3    tests/test_demo_2_3_pre_aggregation.py tests/test_demo_2_3_latency.py
2.4    tests/test_demo_2_4_export_ossie.py
3.1    tests/test_demo_3_1_rls_postgres.py tests/test_demo_3_1_access_policy.py tests/test_demo_3_1_dbhub_readonly.py tests/test_demo_3_1_streamlit_profiles.py
3.2    tests/test_demo_3_2_propagation.py
3.3    tests/test_demo_3_3_ingestion_dbt.py tests/test_demo_3_3_metric_entity.py
3.4    tests/test_demo_3_4_ontology.py
3.5    tests/test_demo_3_5_sparql_dependencies.py tests/test_demo_3_5_contract_gap.py
4.1    tests/test_demo_4_1_protocol.py
4.2    tests/test_demo_4_2_mcp_server.py
4.3    tests/test_demo_4_3_mcp_cube.py
4.4    tests/test_demo_4_4_bench.py
4.5    tests/test_demo_4_5_contracts.py
```

Output of command #2, reduced to the steps, the dbt summary, the tests and the exit code:
```console
$ ./validate.sh
== reset
[…]
== data: generate, load raw, dbt build
[…]
12:35:02  Done. PASS=30 WARN=0 ERROR=0 SKIP=0 NO-OP=0 REUSED=0 TOTAL=30
[…]
== services: cube cubestore cube-preagg cube-rollup-only superset metabase streamlit dbhub mcp-cube mcp-contracts
[…]
metabase: admin created
== tests (outside governance)
[…]
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 34 items

tests/test_demo_1_1_divergence.py::test_every_naive_query_drifts PASSED  [  2%]
tests/test_demo_1_2_rule_once.py::test_one_query_two_users_ground_truth PASSED [  5%]
tests/test_demo_1_2_rule_once.py::test_view_exposes_only_its_includes PASSED [  8%]
tests/test_demo_1_3_average_of_averages.py::test_runs PASSED             [ 11%]
tests/test_demo_1_3_ratio_cube.py::test_cube_returns_global_ratio_and_average_of_rows_drifts PASSED [ 14%]
tests/test_demo_1_4_share_of_total.py::test_net_revenue_share_by_country_with_and_without_filter PASSED [ 17%]
tests/test_demo_1_4_share_of_total.py::test_share_of_total_with_and_without_filter PASSED [ 20%]
tests/test_demo_1_5_bi_sql_api.py::test_superset_and_metabase_read_the_truth_through_the_sql_api PASSED [ 23%]
tests/test_demo_1_6_concordance.py::test_eight_paths_equal_ground_truth PASSED [ 26%]
tests/test_demo_2_1_cube_model.py::test_members_by_name_give_the_ground_truth PASSED [ 29%]
tests/test_demo_2_1_cube_model.py::test_each_measure_carries_its_own_filter PASSED [ 32%]
tests/test_demo_2_2_fan_out.py::test_naive_sql_is_wrong_and_cube_returns_the_truth_per_grain PASSED [ 35%]
tests/test_demo_2_3_latency.py::test_indicative_latency PASSED           [ 38%]
tests/test_demo_2_3_pre_aggregation.py::test_rollup_covers_and_rollup_only_mode PASSED [ 41%]
tests/test_demo_2_4_export_ossie.py::test_dbt_reads_osi_and_writes_osi_document PASSED [ 44%]
tests/test_demo_3_1_access_policy.py::test_access_policy_rest_and_sql_api PASSED [ 47%]
tests/test_demo_3_1_dbhub_readonly.py::test_readonly_guardrail_and_postgres_second_layer PASSED [ 50%]
tests/test_demo_3_1_rls_postgres.py::test_manager_fr_sees_only_fr_and_no_cost_column PASSED [ 52%]
tests/test_demo_3_1_rls_postgres.py::test_view_without_security_invoker_bypasses_rls PASSED [ 55%]
tests/test_demo_3_1_streamlit_profiles.py::test_streamlit_profiles_read_with_their_identity PASSED [ 58%]
tests/test_demo_3_2_propagation.py::test_rule_change_propagation PASSED  [ 61%]
tests/test_demo_4_1_protocol.py::test_protocol_is_sound PASSED           [ 64%]
tests/test_demo_4_2_mcp_server.py::test_two_tools_no_sql_no_identity PASSED [ 67%]
tests/test_demo_4_2_mcp_server.py::test_cube_meta_relays_the_model PASSED [ 70%]
tests/test_demo_4_2_mcp_server.py::test_cube_load_under_the_server_profile PASSED [ 73%]
tests/test_demo_4_3_mcp_cube.py::test_governed_questions_by_member_references PASSED [ 76%]
tests/test_demo_4_3_mcp_cube.py::test_exploratory_members_are_not_in_the_view PASSED [ 79%]
tests/test_demo_4_4_bench.py::test_transcripts_are_scored PASSED         [ 82%]
tests/test_demo_4_4_bench.py::test_runs_are_scored PASSED                [ 85%]
tests/test_demo_4_4_bench.py::test_silver_is_sound PASSED                [ 88%]
tests/test_demo_4_5_contracts.py::test_protocol_is_sound PASSED          [ 91%]
tests/test_demo_4_5_contracts.py::test_transcripts_are_scored PASSED     [ 94%]
tests/test_part_1_dataset.py::test_manifest_matches_files PASSED         [ 97%]
tests/test_part_1_dataset.py::test_group_sizes PASSED                    [100%]

======================== 34 passed in 138.22s (0:02:18) ========================
== governance: OpenMetadata needs about 6 GiB, so the BI services stop first (Cube stays for demo 3.5)
[…]
{"postgres": 0,"dbt": 0}
[…]
cube: 60 triples
contract: 9 triples
order: 60000 triples
[…]
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 6 items

tests/test_demo_3_3_ingestion_dbt.py::test_dbt_artefacts_ingested PASSED [ 16%]
tests/test_demo_3_3_metric_entity.py::test_metric_entity PASSED          [ 33%]
tests/test_demo_3_4_ontology.py::test_oxigraph_holds_the_declared_vocabulary PASSED [ 50%]
tests/test_demo_3_4_ontology.py::test_projection_uses_only_declared_terms PASSED [ 66%]
tests/test_demo_3_5_sparql_dependencies.py::test_metrics_depending_on_payments PASSED [ 83%]
tests/test_demo_3_5_contract_gap.py::test_refund_cap_breaches PASSED     [100%]

============================== 6 passed in 7.72s ===============================
== down
[…]
validate.sh: exit 0
```


# Summary


## Key takeaways

1. **A definition written once avoids diverging figures**: In the lab, four plausible queries each deviate from the reference on net revenue, average order value or both. Six reads plugged into the common definition match it to the cent.
2. **The layer guarantees what it models, and nothing else**: It answers the governed questions and leaves aside part of the exploratory questions.
3. **The choice depends first on your consumers**:
    1. A single tool: keep its model.
    2. Several tools or an agent: put the definition where all of them can read it.
4. **The location sets the trade-off**: The BI tool ties you to the tool, the data warehouse ties you to the warehouse, the external layer adds a service to operate.
5. **Without a written definition, an agent chooses its own**: In the lab, without a rules file, the agent gave three definitions of net revenue in four sessions.
6. **A catalog describes, the layer computes**: One says what a term means and who answers for it, the other returns the figure.


## Our recommendations

### Before choosing a tool

1. **Name who decides on each metric** (governance).
2. **Spell out the exclusions**: write in the definition what the metric leaves out, for example cancelled orders and test orders.
3. **Start with the metric that is disputed** and compare each consumer with a reference value, in an automated test.
4. **List the consumers**: BI tools, notebooks, agents, current and planned within a year.
5. **List the expected questions**: Separate governed questions from exploratory questions.
6. **Locate your data**: One data warehouse or several.

To choose where to put the definition, as a simplified version of the tables that follow:

```mermaid
flowchart TD
  A{"Does each metric<br/>have an owner?"}
  A -->|no| N["Name an owner first"]
  A -->|yes| B{"A single BI tool,<br/>no agent?"}
  B -->|yes| T["The tool's model"]
  B -->|no| C{"Only Snowflake, Databricks or BigQuery,<br/>readable by all consumers?"}
  C -->|yes| W["Layer in the data warehouse"]
  C -->|no| E["External layer"]
```


### On the BI side

| Your situation                                                       | Our advice                                                                    | It changes if                                                   |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------- |
| A finance team on Power BI only                                      | The Power BI semantic model, shared across reports                            | A second tool or an agent arrives                               |
| Your data is in Snowflake, read by dashboards and an agent           | Semantic Views: no service to operate                                         | A second source or an incompatible consumer                     |
| You are on Databricks                                                | Metric Views                                                                  | A second source or an incompatible consumer                     |
| You are on BigQuery                                                  | BigQuery measures. If Looker is already there: LookML with the Open SQL Interface | A consumer incompatible with Looker                         |
| Redshift or several warehouses, a team able to operate               | Cube Core                                                                     | Need for high availability or native Power BI: Cube Cloud       |
| dbt is at the center, with a platform budget                         | dbt Semantic Layer with dbt Platform                                          | The cost per user exceeds the value brought                     |
| Definitions are numerous and impossible to find                      | A catalog next to the chosen option: it documents and governs                 | Nobody maintains governance: settle that point first            |

### On the AI agent side

| Your situation                                      | Our advice                                                                                                                                     |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| The layer lives in the data warehouse or the BI tool | The vendor's MCP server, nothing to build: Snowflake, Genie One MCP, Fabric IQ MCP                                                            |
| External layer                                      | dbt Platform or Cube Cloud (hosted offerings). With Cube Core, a server to build, as in part 4                                                 |
| No layer yet                                        | A business rules file and a read-only role.                                                                                                    |
| Many exploratory questions                          | Two separate routes: the layer for official figures, a distinct SQL agent for exploring, its answers announced as ungoverned                    |

Three habits:
- prefer structured tools, with no `execute_sql` next to the layer
- propagate the user's identity all the way to the data
- discover the tools at runtime, by asking the MCP server for the list of its tools (`tools/list` request)

## Points of attention

| Trap                                       | Example                                                                                                                                       | Countermeasure                                        |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| A join inflates the amounts                | Orders, lines and payments joined: +178% on the amount collected                                                                              | Declare keys and relationships in the layer           |
| The access rule only guards one door       | A view without `security_invoker` returns all rows, Cube's policy only acts through Cube                                                      | Close the other paths                                 |
| "Read-only" is not enough                  | DBHub lets through `SELECT` statements with side effects                                                                                      | Limited privileges in the database, authenticated transport |
| The identity gets lost on the way          | Genie Agent MCP filters the data with your privileges and computes with the author's. `dbt-mcp` uses a service token                          | Check with two different profiles                     |
| A cache serves the old rule                | "Active customer" changes (9,650 → 6,325): Cube follows within seconds, a cached Metabase question still shows 9,650 after 30 seconds         | Include caches in the change procedure                |
| Production underestimated                  | Cube Core: two API instances, refresh worker, router, two workers. Cube Store without replication in open source                              | Cost the operations before choosing                   |
| Pre-aggregating too early                  | On 150,000 orders, the rollup does not always beat SQL alone                                                                                  | Measure first                                         |
| Cost and lock-in discovered late           | Native Power BI: Cube Cloud Enterprise, paid dbt API, a Semantic View only sees Snowflake                                                     | Look for the limitations of the solutions before the POC |
| Portability overestimated                  | dbt's Ossie export fails as is on PostgreSQL, Mosaic's loses the security filters                                                          | Test export and import from the POC                   |



## When to do without a semantic layer

When not to build a dedicated semantic layer:

| Your situation                                                   | What is enough                                                                                                    | To reconsider when                                                                                            |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| A single BI tool, no agent                                       | The tool's model, provided analysts share it                                                                      | A second tool or an agent arrives                                                                             |
| Few metrics, stable, maintained by one team                      | A tested dbt gold layer                                                                                           | A ratio or a distinct count is requested at several levels of detail, or a second tool recomputes it          |
| Mostly exploratory questions                                     | SQL guided by a rules file: 15/15 on the lab benchmark, against 12 at best for the layer                          | Official figures have to be shared between teams or tools                                                     |
| An agent able to write correct SQL from the warehouse alone      | Metadata and comments that write the definitions and exclusions on the tables and columns                         | Answers change from one session to another, or other tools must apply the same definitions                    |
| A data model that changes every week                             | Stabilize the tables first: each change can break the layer                                                       | The tables no longer change every week                                                                        |
| Nobody to settle a definition                                    | Name an owner first: the layer would freeze a disagreement                                                        | Each metric has its owner                                                                                     |


