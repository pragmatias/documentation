---
Categories : ["Data"]
Tags : ["Semantic Layer","Cube","dbt","Ossie"]
series : ["Couche Semantique 2026"]
series_order : 2
title : "Semantic Layer 2026 (2/5): Writing the rule once"
date : 2026-12-18
draft : true
toc: true
---

This five-part series takes stock, as of late 2026, of the semantic layer in a data platform: where to put the definition of a metric, how to write it only once, govern it, open it to AI agents and choose a tool.

In this part, we are going to write the definition of the metrics only once, in YAML cubes and views in Cube, on the gold layer built by dbt. We will see why an ordinary BI question, which crosses facts at three grains (the order, the line, the payment), returns a wrong figure without any warning when written as a SQL join, and how Cube Store pre-aggregations affect latency.
In the lab, we will also check the naive join against the reference value, run one query covered by a pre-aggregation and one that is not, then export the definition to the Apache Ossie format with dbt 1.12 and see what this export produces on PostgreSQL.

<!--more-->

The lab for this part builds on the one from part 1 (same fictitious dataset, same PostgreSQL 19 gold layer built by dbt 1.12) and adds Cube Store v1.8.37 alongside Cube Core. The `cube` service runs there as a single instance, with the in-memory cache, and demo 2.3 adds two instances that read Cube Store.

> [!warning]
> This series reflects my knowledge of the subject as of late 2026. It may contain inaccuracies, and I may have missed recent changes (versions, statuses, prices).


# Understanding

## The problem

### Three grains in an order

An order produces facts at three grains:
1. Shipping costs are recorded once per order.
2. Item revenue is recorded on each order line.
3. The amount collected is recorded on each payment, and an order has one or two of them (none if it is cancelled).

> [!note]
> The grain of a table, defined in part 1, is what one of its rows represents: an order, an order line, a payment.

An ordinary BI question crosses these three grains: item revenue, shipping costs and amount collected, by product category and by payment method.
In SQL, the answer fits in a three-table join and a `GROUP BY`.

### One order, four rows

A made-up example makes the arithmetic visible. An order carries €5 of shipping costs, two lines (a book at €30, a game at €20) and two payments (€40 by card, €15 by voucher).

```mermaid
flowchart LR
  O["Order<br/>shipping €5"] --> L1["Line: book €30"]
  O --> L2["Line: game €20"]
  O --> P1["Payment: card €40"]
  O --> P2["Payment: voucher €15"]
  L1 & L2 & P1 & P2 --> J["Join<br/>2 lines × 2 payments = 4 rows"]
```

Joining the three tables on the order identifier associates each line with each payment, and produces four rows:

| Line  | Category  | Line revenue       | Shipping costs | Method      | Amount paid  |
| ----- | --------- | ------------------ | -------------- | ----------- | ------------ |
| 1     | Books     | €30                | €5             | Card        | €40          |
| 1     | Books     | €30                | €5             | Voucher     | €15          |
| 2     | Games     | €20                | €5             | Card        | €40          |
| 2     | Games     | €20                | €5             | Voucher     | €15          |

Summed without any dimension, these four rows give:

| Amount              | Sum over the join     | Correct value | Factor  |
| ------------------- | --------------------- | ------------- | ------- |
| Item revenue        | €100                  | €50           | x 2     |
| Shipping costs      | €20                   | €5            | x 4     |
| Amount collected    | €110                  | €55           | x 2     |

Grouped by payment method, the same rows move the error around. The "Card" cell returns €50 of item revenue, which is right, but €10 of shipping costs and €80 collected, against €5 and €40 expected.

The error raises no alert: the SQL is valid, the result has the right shape, only the figure is wrong. And since the factor changes with the breakdown, a check that verifies only one breakdown can miss it.

## The concept

### Fan trap and chasm trap

The two multiplications of the example have a name, which [Cube's documentation](https://docs.cube.dev/reference/data-modeling/joins) uses:
- **Fan trap**: an amount read at the parent level crosses a join to a more detailed table, and is repeated as many times as the parent has children. Shipping costs, recorded once per order, are repeated on each order line.
- **Chasm trap**: two child tables with no link between them are joined through their common parent, and each row of one is repeated for each row of the other. Order lines and payments do not know each other: the revenue of each line is counted once per payment, and each payment once per line.

The shipping costs of the example undergo both repetitions: x2 because the order has two lines (fan trap), then x2 because each line is repeated for each of the two payments (chasm trap), hence the x4.

Other tools use other words for the same traps. [dbt](https://docs.getdbt.com/docs/build/join-logic) talks about *fan-out joins* (one row joined to several rows of another table) and *chasm joins* (two tables linked many-to-many through an intermediate table), Looker about *fanout*, [Databricks](https://docs.databricks.com/aws/en/uc-semantics/metric-views/joins) about *fan-out*.

### What the layer knows and the join ignores

A SQL join knows neither the grain of the tables it assembles, nor the direction of their relationships.
A semantic layer declares them:
- each entity has a **primary key**, which says what one of its rows represents: an order, an order line, a payment
- each **relationship** has a direction: an order has several lines (`one_to_many`), each line belongs to one order (`many_to_one`)

With these two pieces of information, the layer spots the join that multiplies rows and can count each amount only once, at its grain.

### A crossed cell is a definition

Before writing the query, we must settle what "by category and by method" means for amounts that do not have the same grain.

Definition chosen in this part:
- a cell (category c, method m) contains the orders that have at least one line of category c and at least one payment with method m
- each amount is summed once in it, at its own grain: the shipping costs of the order, the lines of category c, the payments with method m

In the example, the order appears in four cells (Books or Games, by card or by voucher), with its €5 of shipping costs in full in each one. The sum of the cells (€20) therefore exceeds the total (€5), and this is intended.

Splitting the shipping costs between categories, pro rata or otherwise, would be another definition, just as defensible.
As with the share of total in part 1, the layer does not choose for you: it makes the choice explicit, and writes it once.

### Pre-aggregation and aggregated table

Part 1 ("Why a SQL view is not enough") rules out the aggregated table: it freezes a grain, and cannot recompute a non-additive metric. Yet a pre-aggregation also stores the result of an aggregated query.

A pre-aggregation nevertheless differs from an aggregated table on three points:
- **The definition remains unique**:
    - The pre-aggregation is declared in the model of the layer, from the measures and dimensions that already exist there, with no rule of its own.
    - It changes the path of the query and leaves its result intact, refresh aside.
- **The layer chooses the path**:
    - The consumer asks the same question, whether a pre-aggregation exists or not: they do not need to know about it and never name it in their query.
    - If a pre-aggregation covers the question, the layer reads it. Otherwise, it queries the source, or rejects the query if asked to (Cube's *rollup-only* mode).
- **The limitation of part 1 is handled, and it remains visible**:
    - To answer a question less detailed than the pre-aggregation (fewer dimensions, or a coarser granularity), the layer must group the stored rows again.
    - The result is only right for additive measures: a sum or a count can be summed again, an average or an exact distinct count cannot. A ratio is recomputed from its components, provided they are stored.
    - This is exactly the answer of part 1: store the components and the division, and recompute the ratio for every question.

In Cube, the path of a query is decided as follows:

```mermaid
flowchart TD
  Q["Consumer query"] --> C{"Does a pre-aggregation<br/>cover the query?"}
  C -->|yes| R["Answer read from Cube Store"]
  C -->|no| M{"Rollup-only mode?"}
  M -->|no| S["Answer computed on the source"]
  M -->|yes| E["Error, the source<br/>is not queried"]
```

### The same principle elsewhere

A look at five tools, each with its own vocabulary. Cube is the only one the lab runs (demo 2.3).

| Tool                                                                                         | Name of the feature                                                                                                                                                                | Who redirects the query                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Cube](https://docs.cube.dev/docs/pre-aggregations/matching-pre-aggregations)                | `rollup` pre-aggregation, declared in the cube and stored in Cube Store, Cube's dedicated storage                                                                                  | Cube serves the rollup that contains all the members of the query, and the REST API response names it (`usedPreAggregations`)                                                                                      |
| [Looker](https://docs.cloud.google.com/looker/docs/aggregate_awareness)                      | *aggregate awareness*: tables declared with `aggregate_table` in an `explore`, persisted in the database                                                                           | Looker rewrites the `FROM` clause to the smallest aggregated table that answers                                                                                                                                |
| [Power BI](https://learn.microsoft.com/en-us/power-bi/transform-model/aggregations-advanced) | *aggregations*: an aggregated table, hidden from users, declared in front of a detail table in DirectQuery                                                                         | the engine internally redirects the query addressed to the detail table                                                                                                                                        |
| [dbt Semantic Layer](https://docs.getdbt.com/docs/use-dbt-semantic-layer/sl-cache)           | *declarative caching*: a cache table built in the data warehouse from a *saved query* that declares *exports* (Enterprise and Enterprise+ plans), absent from dbt Core             | the Semantic Layer serves the cache to the queries that match the inputs of the *saved query*, filters on its dimensions included                                                                              |
| [Databricks](https://docs.databricks.com/aws/en/uc-semantics/metric-views/materialization)   | *materialization for metric views*: materialized views declared in the YAML of the metric view, built and refreshed by a managed Lakeflow pipeline                                 | the optimizer rewrites the query to the best materialization: exact match, then regrouping (*rollup match*), then non-aggregated materialization (`EXPLAIN EXTENDED` shows the source used)                    |

The same limitations come back:
- **Additivity**:
    - Cube only regroups the rows of a rollup for additive measures (`count`, `sum`, `min`, `max`, `count_distinct_approx`). An `avg` or `count_distinct` measure is only served if the query groups by all the dimensions of the rollup, and a ratio such as `{revenue} / {count}` is recomputed from its stored components.
    - Power BI serves an average (`AVERAGE`) by folding it into `SUM` divided by `COUNT`.
    - Looker serves from an aggregated table the `sum`, `count`, `min`, `max` and `average` measures, the average being rebuilt from a sum and a count, as well as approximate distinct counts.
    - Databricks only regroups a materialization for additive measures written with a single aggregate function (`SUM`, `COUNT`, `MIN`, `MAX`…); a `COUNT(DISTINCT)` requires an exact match.
- **Row multiplication**:
    - Cube does not regroup a measure multiplied by a `one_to_many` join, even when stored in a rollup.
        - Applied to the example: a rollup that would store the number of orders by payment method would not serve the total number of orders, since an order paid in two ways counts twice in it.
    - Looker, to avoid the multiplication, turns a sum, a count or an average into a `DISTINCT` version (its symmetric aggregates) when the measure comes from the "one" side of a join, which can prevent it from using the aggregated table.
    - Databricks gives up any regrouping as soon as the metric view declares a `one_to_many` join: only the exact match remains possible.
- **Freshness**:
    - A query served by an aggregated table reads its last refresh, while a query that falls back to the source reads the current data.
        - Databricks advises aligning the refresh with the source pipeline, or using a non-aggregated materialization so that all queries read the same snapshot.
    - Each tool handles the gap its own way.
        - The rollup of demo 2.3 refreshes every hour (`refresh_key`): its amounts equal those of the source because the lab's data does not change between two refreshes.
        - Power BI warns that an aggregation that mixes DirectQuery, Import and Dual modes can return different data if the in-memory cache is not synchronized with the source.
        - Looker can complement an aggregated table filtered on time with a query on the most recent data.
        - dbt invalidates its cache when it detects new data in the upstream models, and rebuilds it at the next execution of the *saved query*.


All five tools require describing the keys or the relationships between tables, and each one has a different mechanism:

| Tool                                                                                                    | What it requires                                                                                                    | What it does with a join that multiplies rows                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Cube](https://docs.cube.dev/reference/data-modeling/joins)                                             | a primary key on each joined cube                                                                                   | it detects it from the `many_to_one` and `one_to_many` relationships, then generates a query deduplicated on the distinct primary keys                                                                                                                                                   |
| [dbt (MetricFlow)](https://docs.getdbt.com/docs/build/join-logic)                                       | a type for each entity (primary, unique, foreign)                                                                   | it chooses the join type from the entity types, and classifies the joins that multiply rows among those that are not allowed                                                                                                                                                             |
| [Looker](https://docs.cloud.google.com/looker/docs/working-with-joins)                                  | a unique, non-null primary key in each joined view                                                                  | its symmetric aggregates compute sums and averages correctly despite the multiplication, if the SQL dialect supports them                                                                                                                                                                |
| [Power BI](https://learn.microsoft.com/en-us/power-bi/transform-model/desktop-relationships-understand) | a cardinality and a filter direction for each relationship; unique values on the "one" side                         | it only extends a table toward the "one" side of its relationships, without duplicating its rows, filters start from the "one" side, and Microsoft [recommends limiting](https://learn.microsoft.com/en-us/power-bi/guidance/relationships-bidirectional-filtering) filtering in both directions |
| [Databricks (metric views)](https://docs.databricks.com/aws/en/uc-semantics/metric-views/joins)         | a cardinality per join: `many_to_one` by default, `one_to_many` to be declared (Databricks Runtime 18.1 or later)   | a `one_to_many` join aggregates each fact table separately, at the grain of the source, then assembles the results: two sibling `one_to_many` joins never multiply each other. If a `many_to_one` join finds several rows, the engine takes the first one                                 |

Deduplicating, rejecting, correcting the aggregate, only extending toward the "one" side, aggregating each fact separately: the five mechanisms are not equivalent, and the lab only experiments with Cube.

# Experiment

This section puts the ideas of the "Understanding" section into practice on the series' fictitious dataset.
The source code is in the [cslab2026](https://github.com/pragmatias/cslab2026) Git repository.

## The building blocks of this part

The building blocks of the lab:
- `postgres:19.0-alpine` (512 MB)
- dbt-core 1.12.8
- dbt-postgres 1.11.0
- `cubejs/cube:v1.8.37` and `cubejs/cubestore:v1.8.37`
- Python 3.12.16.

The two lab scripts and the principle of pinned versions are described in part 1 ("Versions and validation").

The lab's `cube` service runs with `CUBEJS_DEV_MODE=false`, as a single instance, with the in-memory cache.

## Preparing the lab

This part starts from the data warehouse of part 1: steps 1 to 4 of `./demo.sh setup`, to be run again after a `./demo.sh reset`.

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

Each demo then starts its services at its step 1: Cube for demos 2.1 and 2.2; Cube, Cube Store and the two instances that read it for demo 2.3; nothing more than PostgreSQL for demo 2.4. Demos 2.1 to 2.3 call Cube's REST API with `curl` and `jq`, demo 2.4 reads two JSON files with `jq`: both tools must be installed on the host.

### Replaying a demo, validating it

- `./demo.sh 2.1` displays the card of a demo.
- `./demo.sh 2.1 --run` runs its commands and keeps their output in `output/demos/demo_2_1.log`.
- `./validate.sh 2.1` starts over from scratch (the PostgreSQL volume is deleted), starts only the services of the demo's tests and runs them.
- `./validate.sh 2` validates the whole part.


## Demo 2.1: YAML cubes and views on the dbt gold layer

The lab writes its cubes by hand, without generating them from the dbt manifest.
The gold layer carries the boolean columns `is_cancelled` and `is_internal_test`. The rule that uses them (excluding cancelled orders and internal test orders) is written in Cube's YAML.
This is the only copy read by the consumers of scenario B (the gold layer behind Cube Core), unlike scenario A of part 1 (the gold layer queried directly).
The aggregated tables of scenario A (`daily_sales`, `daily_category_margin`) keep their own, for the comparison of part 1.

A cube describes a table at a grain. The `orders` cube is the one for orders: it declares its primary key, its two `one_to_many` relationships to `payments` and `order_items` and its `many_to_one` relationship to `customers`, its dimensions and its measures, including shipping costs and the net average order value, and its pre-aggregation, which demo 2.3 explains.

**Demo card** (`./demo.sh 2.1`):
- Question: Do the members of the `commerce_metrics` view, requested by their name, return the reference value, each measure with the filter of its grain?
- Prerequisites: `./demo.sh setup`, `curl` and `jq`
- Services: `postgres`, `cube`
- Access: Cube (REST API: `localhost:4000`, JWT token signed with `CUBEJS_API_SECRET`)
- Output: `output/demo_2_1_cube_model.json`
- Validation: `./validate.sh 2.1`

### The protocol

Excerpt from the `cube/model/cubes/orders.yml` file:
```yaml
# Grain: one row per order (gold.fct_orders). Every rule on orders is written here, once.
cubes:
  - name: orders
    sql_table: gold.fct_orders

    joins:
      - name: customers
        sql: "{CUBE}.customer_id = {customers.customer_id}"
        relationship: many_to_one
      - name: payments
        sql: "{CUBE}.order_id = {payments.order_id}"
        relationship: one_to_many
      - name: order_items
        sql: "{CUBE}.order_id = {order_items.order_id}"
        relationship: one_to_many

    dimensions:
      - name: order_id
        sql: order_id
        type: string
        primary_key: true
      - name: country
        sql: country
        type: string
      - name: acquisition_channel
        sql: acquisition_channel
        type: string
      - name: status
        sql: status
        type: string
      - name: order_ts
        sql: order_ts
        type: time

    measures:
      # region: shipping_revenue
      - name: shipping_revenue
        description: Shipping charged, summed at the order grain; cancelled and internal test orders excluded.
        type: sum
        sql: shipping_amount
        filters:
          - sql: "NOT {CUBE}.is_cancelled AND NOT {CUBE}.is_internal_test"
      # endregion: shipping_revenue
      # region: net_order_count
      - name: net_order_count
        description: Orders neither cancelled nor internal tests.
        type: count
        filters:
          - sql: "NOT {CUBE}.is_cancelled AND NOT {CUBE}.is_internal_test"
      # endregion: net_order_count
      # region: aov_net
      - name: aov_net
        description: Net average order value = net revenue / net orders (ratio of sums, never an average of averages).
        type: number
        sql: "1.0 * {payments.net_revenue} / NULLIF({net_order_count}, 0)"
      # endregion: aov_net

{% if env_var('CSLAB_PREAGG', 'off') == 'on' %}
    # region: pre_aggregation
    # Only with the semantic-preagg profile (CSLAB_PREAGG=on): the same model, plus one rollup.
    pre_aggregations:
      - name: net_by_month_country
        measures: [net_order_count, shipping_revenue, payments.net_revenue]
        dimensions: [country]
        time_dimension: order_ts
        granularity: month
        refresh_key:
          every: 1 hour
    # endregion: pre_aggregation
{% endif %}
```

Each measure carries its filter:
- `shipping_revenue` excludes cancelled orders and internal tests
- `collected_amount` excludes internal tests only: a payment on a cancelled order was indeed collected.

Excerpt from the `cube/model/cubes/payments.yml` file:
```yaml
      - name: collected_amount
        description: Amount paid, before refunds, summed at the payment grain; internal test orders excluded.
        type: sum
        sql: paid_amount
        filters:
          - sql: "NOT {CUBE}.is_internal_test"
```

The `commerce_metrics` view is the single entry point of Cube's consumers (BI, Streamlit in modes 2 and 3, agents of the Cube MCP server): it lists the members they can use and the join paths that carry them.

Excerpt from the `cube/model/views/commerce_metrics.yml` file:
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

The view also carries, at the end of the file, the access policy of the FR manager profile, which demo 3.1 details.

The script requests these members by their name, compares each value with `tests/truth.py` and records, in the SQL that Cube generates for each measure, the filters it applies.

Excerpt from the `examples/demo_2_1_cube_model.py` file:
```python
BY_COUNTRY = {"measures": [CV + "net_revenue"], "dimensions": [CV + "country"]}

MEASURES = {  # member -> (grain, reference value)
    "shipping_revenue": ("orders", truth.shipping_revenue),
    "net_order_count": ("orders", truth.net_order_count),
    "collected_amount": ("payments", truth.collected_amount),
    "net_revenue": ("payments", truth.net_revenue),
}
```

### What we observe

Tables taken from `output/demo_2_1_cube_model.json`, amounts are in euros.

Net revenue by country:

| Country | Cube    | Reference value     |
| ---- | ----------- | ------------------- |
| DE   | 18345209.66 | 18345209.66         |
| ES   | 11874880.77 | 11874880.77         |
| FR   | 29623901.67 | 29623901.67         |
| US   | 14764743.21 | 14764743.21         |

Four measures of two grains, without dimension:

| Measure            | Grain    | Cube        | Reference value     | `is_cancelled` in the SQL  | `is_internal_test` in the SQL  |
| ------------------ | -------- | ----------- | ------------------- | -------------------------- | ------------------------------ |
| `shipping_revenue` | order    | 98911.40    | 98911.40            | yes                        | yes                            |
| `net_order_count`  | order    | 141063      | 141063              | yes                        | yes                            |
| `collected_amount` | payment  | 78443259.95 | 78443259.95         | no                         | yes                            |
| `net_revenue`      | payment  | 74608735.31 | 74608735.31         | no                         | yes                            |

Cube returns the reference value to the cent on all eight values, and each one is requested by its name, without a line of SQL.

Two figures are already known:
- `collected_amount` is the amount of the "refunds ignored" query of demo 1.1: the same sum, named this time for what it is, the amount collected before refunds.
- The amount for France is the total that `cube_manager_fr` saw in demo 1.2.

The generated SQL carries the filter of each grain: order measures exclude cancelled orders and internal tests, payment measures exclude internal tests only.
On this dataset, the difference does not show in the figures: the generator creates no payment for a cancelled order. The test therefore checks the written rule, and it does so simply, by looking for the column name in the SQL.

The list of members shows another limitation: ten members out of twenty have no description, the four shares and six of the eight dimensions. An analyst or an agent reading `/meta` only has their name.

### Replaying the demo

Commands:
```bash
# 1. Start Cube (no effect if it is already running)
docker compose --profile semantic up -d --wait cube

# 2. List the members of the commerce_metrics view and their description (REST API, /meta)
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && \
  curl -s -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/meta \
  | jq -c '.cubes[] | select(.name == "commerce_metrics") | (.measures + .dimensions)[] | {name, description}'

# 3. Request by name net revenue per country and four measures of two grains, against the reference values
docker compose --profile semantic run --rm -T tests python examples/demo_2_1_cube_model.py

# 4. The SQL that Cube writes for shipping_revenue (order grain): the measure's filter is in it
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && \
  curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/sql \
  --data-urlencode 'query={"measures": ["commerce_metrics.shipping_revenue"]}' | jq -r '.sql.sql[0]'

# 5. The demo test
docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_2_1_cube_model.py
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
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && curl -s -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/meta | jq -c '.cubes[] | select(.name == "commerce_metrics") | (.measures + .dimensions)[] | {name, description}'
 Container cslab-tests-run-61053a2b3eec Creating 
 Container cslab-tests-run-61053a2b3eec Created 
{"name":"commerce_metrics.net_order_count","description":"Orders neither cancelled nor internal tests."}
{"name":"commerce_metrics.aov_net","description":"Net average order value = net revenue / net orders (ratio of sums, never an average of averages)."}
{"name":"commerce_metrics.shipping_revenue","description":"Shipping charged, summed at the order grain; cancelled and internal test orders excluded."}
{"name":"commerce_metrics.collected_amount","description":"Amount paid, before refunds, summed at the payment grain; internal test orders excluded."}
{"name":"commerce_metrics.net_revenue","description":"Amount paid minus amount refunded, internal test orders excluded."}
{"name":"commerce_metrics.net_revenue_share","description":null}
{"name":"commerce_metrics.net_revenue_share_all_countries","description":null}
{"name":"commerce_metrics.items_gross_revenue","description":"Quantity x unit price, cancelled and internal test orders excluded."}
{"name":"commerce_metrics.gross_margin_pct","description":"Weighted gross margin = sum(revenue - cost) / sum(revenue)."}
{"name":"commerce_metrics.revenue_share","description":null}
{"name":"commerce_metrics.revenue_share_all_categories","description":null}
{"name":"commerce_metrics.active_customers","description":"Active customers, v1: at least 1 non-cancelled order in the last 30 days."}
{"name":"commerce_metrics.order_ts","description":null}
{"name":"commerce_metrics.country","description":null}
{"name":"commerce_metrics.acquisition_channel","description":null}
{"name":"commerce_metrics.status","description":null}
{"name":"commerce_metrics.payment_method","description":null}
{"name":"commerce_metrics.category","description":null}
{"name":"commerce_metrics.unit_cost","description":"Cost price of one unit; hidden from the manager_fr group by the access policy of the view."}
{"name":"commerce_metrics.customer_email","description":"E-mail address; masked for the manager_fr group by the access policy of the view."}
```

Output of command #3:
```console
$ docker compose --profile semantic run --rm -T tests python examples/demo_2_1_cube_model.py
 Container cslab-tests-run-d9826c2ff094 Creating 
 Container cslab-tests-run-d9826c2ff094 Created 
{
  "by_country": {
    "query": {
      "measures": [
        "commerce_metrics.net_revenue"
      ],
      "dimensions": [
        "commerce_metrics.country"
      ]
    },
    "cube": {
      "DE": "18345209.66",
      "ES": "11874880.77",
      "FR": "29623901.67",
      "US": "14764743.21"
    },
    "truth": {
      "DE": "18345209.66",
      "ES": "11874880.77",
      "FR": "29623901.67",
      "US": "14764743.21"
    }
  },
[…]
}
```

Output of command #4:
```console
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/sql --data-urlencode 'query={"measures": ["commerce_metrics.shipping_revenue"]}' | jq -r '.sql.sql[0]'
 Container cslab-tests-run-faa3ea9d33d6 Creating 
 Container cslab-tests-run-faa3ea9d33d6 Created 
SELECT sum(CASE WHEN (NOT "orders".is_cancelled AND NOT "orders".is_internal_test) THEN "orders".shipping_amount END) "commerce_metrics__shipping_revenue" 
FROM  gold.fct_orders  AS "orders"
LIMIT 10000
```

Output of command #5:
```console
$ docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_2_1_cube_model.py
 Container cslab-tests-run-76daba922fe5 Creating 
 Container cslab-tests-run-76daba922fe5 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 2 items

tests/test_demo_2_1_cube_model.py::test_members_by_name_give_the_ground_truth PASSED [ 50%]
tests/test_demo_2_1_cube_model.py::test_each_measure_carries_its_own_filter PASSED [100%]

============================== 2 passed in 4.75s ===============================
```


## Demo 2.2: Join traps (three grains, one question)

The volume of each table in the lab:

| Gold table             | One row represents    | Rows    |
| ---------------------- | --------------------- | ------- |
| `gold.fct_orders`      | an order              | 150,000 |
| `gold.fct_order_items` | an order line         | 340,000 |
| `gold.fct_payments`    | a payment             | 195,000 |

The lab generates 35% of orders with several lines and several payments, an assumption built into the generator. The magnitude of the gaps that follow comes from this choice.

**Demo card** (`./demo.sh 2.2`):
- Question: Three amounts of three grains (lines, orders, payments), crossed by category and payment method: do the naive join and Cube return the reference value?
- Prerequisites: `./demo.sh setup`, `curl` and `jq`
- Services: `postgres`, `cube`
- Access: PostgreSQL (`localhost:5432`, database `warehouse`, `role_global` (password in `.env`)), Cube (REST API: `localhost:4000`, JWT token signed by the test container)
- Output: `output/demo_2_2_fan_out.json`
- Validation: `./validate.sh 2.2`

### The protocol

The lab follows the convention of the "Understanding" section ("A crossed cell is a definition"), written in pure Python, without dbt or Cube:

Excerpt from the `tests/truth.py` file:
```python
def three_grains_by_category_method() -> dict[tuple[str, str], dict[str, Decimal]]:
    """items_gross_revenue, shipping_revenue and collected_amount by (category, payment_method).

    One cell (c, m) holds the orders with at least one line of category c AND at least one payment
    of method m. Inside a cell each measure is summed once, at its own grain: lines of category c,
    the shipping of the order, the payments of method m. An order with two categories or two
    methods therefore sits in several cells, and the cells add up to more than the total.
    Exclusions are those of the measures: lines and shipping skip cancelled and internal test
    orders; collected_amount skips internal test orders only.
    """
    orders, lines, _ = data()
    shipping = {o["order_id"]: Decimal(o["shipping_amount"]) for o in _read("orders")}
    payments = [(p["order_id"], p["payment_method"], Decimal(p["paid_amount"])) for p in _read("payments")]
    methods: dict[str, set[str]] = {}
    for oid, method, _ in payments:
        methods.setdefault(oid, set()).add(method)
    cells: dict[tuple[str, str], dict[str, Decimal]] = {}

    def cell(c: str, m: str) -> dict[str, Decimal]:
        return cells.setdefault((c, m), {"items_gross_revenue": Decimal("0"), "shipping_revenue": Decimal("0"),
                                         "collected_amount": Decimal("0")})

    for oid, c, gross, _cost in lines:
        o = orders[oid]
        if not o["cancelled"] and not o["internal"]:
            for m in methods.get(oid, ()):
                cell(c, m)["items_gross_revenue"] += gross
    for oid, o in orders.items():
        if not o["cancelled"] and not o["internal"]:
            for c in o["categories"]:
                for m in methods.get(oid, ()):
                    cell(c, m)["shipping_revenue"] += shipping[oid]
    for oid, method, paid in payments:
        o = orders[oid]
        if not o["internal"]:
            for c in o["categories"]:
                cell(c, method)["collected_amount"] += paid
    return cells
```

Three categories and four payment methods give 12 cells.

The query that many teams write first filters each amount as the governed measure does, then sums after the three joins.

Excerpt from the `tests/test_demo_2_2_fan_out.py` file:
```sql
NAIVE_SQL = """
SELECT i.category, p.payment_method,
       sum(i.line_gross_amount) FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test),
       sum(o.shipping_amount)   FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test),
       sum(p.paid_amount)       FILTER (WHERE NOT o.is_internal_test)
FROM gold.fct_orders o
JOIN gold.fct_order_items i ON i.order_id = o.order_id
JOIN gold.fct_payments p ON p.order_id = o.order_id
GROUP BY 1, 2
"""
```

The test replays it with the same join and without dimension, for the total, then queries Cube on the `commerce_metrics` view and compares each cell with the reference value.

Excerpt from the `tests/test_demo_2_2_fan_out.py` file:
```sql
NAIVE_TOTAL_SQL = """
SELECT sum(i.line_gross_amount) FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test),
       sum(o.shipping_amount)   FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test),
       sum(p.paid_amount)       FILTER (WHERE NOT o.is_internal_test)
FROM gold.fct_orders o
JOIN gold.fct_order_items i ON i.order_id = o.order_id
JOIN gold.fct_payments p ON p.order_id = o.order_id
"""
```

### What we observe

Tables taken from `output/demo_2_2_fan_out.json`, amounts are in euros.
Wrong cells, out of 12:

| Amount                | Naive SQL | Cube |
| --------------------- | --------- | ---- |
| `items_gross_revenue` | 0         | 0    |
| `shipping_revenue`    | 12        | 0    |
| `collected_amount`    | 12        | 0    |

Total without dimension:

| Amount                | Reference value     | Cube        | Naive SQL    | Naive SQL gap     |
| --------------------- | ------------------- | ----------- | ------------ | ----------------- |
| `items_gross_revenue` | 78344348.55         | 78344348.55 | 115000264.67 | 46.79%            |
| `shipping_revenue`    | 98911.40            | 98911.40    | 130753.30    | 32.19%            |
| `collected_amount`    | 78443259.95         | 78443259.95 | 218332045.40 | 178.33%           |

Sum of the 12 cells:

| Amount                | Reference value     | Cube         | Naive SQL    | Naive SQL gap     |
| --------------------- | ------------------- | ------------ | ------------ | ----------------- |
| `items_gross_revenue` | 115000264.67        | 115000264.67 | 115000264.67 | 0.00%             |
| `shipping_revenue`    | 119753.40           | 119753.40    | 130753.30    | 9.19%             |
| `collected_amount`    | 151907794.50        | 151907794.50 | 218332045.40 | 43.73%            |

We make three observations:
1. **The total without dimension is wrong on all three amounts**:
    * Item revenue goes from "78,344,348.55" to "115,000,264.67", because each line is repeated as many times as its order has payments.
    * The amount collected is the most affected: each payment is repeated as many times as its order has lines.
    * Shipping costs, repeated once for each combination of line and payment, are off by less, because the generator offers free shipping from €100 of items, a threshold that orders with several lines most often exceed.
2. **With the payment method as a dimension, item revenue becomes right again**:
    * In this dataset, an order never has two payments with the same method: in an order with two payments, a voucher comes first, then the rest is paid by card, PayPal or installments. Within a cell, its lines are therefore no longer repeated.
    * Shipping costs and amount collected remain wrong in all 12 cells, because they are repeated by the lines of the category.
    * A team that only checks item revenue by payment method concludes that its join is sound.
3. **Cube matches the reference values on all 12 cells and on the three totals**:
    * The model of demo 2.1 declares the `one_to_many` relationships and the primary keys. Cube uses them to avoid the multiplication.

The sum of the 12 cells exceeds the reference total for shipping costs and amount collected, which is expected with overlapping cells.


### Replaying the demo

Commands:
```bash
# 1. Start Cube (no effect if it is already running)
docker compose --profile semantic up -d --wait cube

# 2. The three totals through the naive join, on the gold layer (role_global)
printf '%s\n' "SELECT sum(i.line_gross_amount) FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test) AS items_gross_revenue, \
         sum(o.shipping_amount)   FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test) AS shipping_revenue, \
         sum(p.paid_amount)       FILTER (WHERE NOT o.is_internal_test) AS collected_amount \
  FROM gold.fct_orders o \
  JOIN gold.fct_order_items i ON i.order_id = o.order_id \
  JOIN gold.fct_payments p ON p.order_id = o.order_id;" \
  | docker compose exec -T postgres sh -c 'PGPASSWORD="$PG_GLOBAL_PASSWORD" psql -h localhost -U role_global -d warehouse'

# 3. The same three totals requested from Cube by measure name
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && \
  curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/load \
  --data-urlencode 'query={"measures": ["commerce_metrics.items_gross_revenue", "commerce_metrics.shipping_revenue", "commerce_metrics.collected_amount"]}' \
  | jq '.data // .'

# 4. The demo test: the twelve cells and the three totals, naive and Cube, against the reference values
docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_2_2_fan_out.py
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
 Container cslab-cube-1 Healthy 
 Container cslab-postgres-1 Healthy 
```

Output of command #2:
```console
$ printf '%s\n' "SELECT sum(i.line_gross_amount) FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test) AS items_gross_revenue, sum(o.shipping_amount)   FILTER (WHERE NOT o.is_cancelled AND NOT o.is_internal_test) AS shipping_revenue, sum(p.paid_amount)       FILTER (WHERE NOT o.is_internal_test) AS collected_amount FROM gold.fct_orders o JOIN gold.fct_order_items i ON i.order_id = o.order_id JOIN gold.fct_payments p ON p.order_id = o.order_id;" | docker compose exec -T postgres sh -c 'PGPASSWORD="$PG_GLOBAL_PASSWORD" psql -h localhost -U role_global -d warehouse'
 items_gross_revenue | shipping_revenue | collected_amount 
---------------------+------------------+------------------
        115000264.67 |        130753.30 |     218332045.40
(1 row)
```

Output of command #3:
```console
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && curl -s -G -H "Authorization: $TOKEN" http://localhost:4000/cubejs-api/v1/load --data-urlencode 'query={"measures": ["commerce_metrics.items_gross_revenue", "commerce_metrics.shipping_revenue", "commerce_metrics.collected_amount"]}' | jq '.data // .'
 Container cslab-tests-run-f1aaeea72647 Creating 
 Container cslab-tests-run-f1aaeea72647 Created 
[
  {
    "commerce_metrics.items_gross_revenue": "78344348.55",
    "commerce_metrics.shipping_revenue": "98911.40",
    "commerce_metrics.collected_amount": "78443259.95"
  }
]
```

Output of command #4:
```console
$ docker compose --profile semantic run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_2_2_fan_out.py
 Container cslab-tests-run-df34e4688c9b Creating 
 Container cslab-tests-run-df34e4688c9b Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 1 item

tests/test_demo_2_2_fan_out.py::test_naive_sql_is_wrong_and_cube_returns_the_truth_per_grain PASSED [100%]

============================== 1 passed in 10.80s ==============================
```


## Demo 2.3: Pre-aggregations and Cube Store

A pre-aggregation keeps an already aggregated result, which Cube serves in place of the data warehouse ("Pre-aggregation and aggregated table"). This demo checks that a query covered by a rollup is served by it, with the reference figures, that an instance that only reads Cube Store rejects a query that is not covered, and measures, as an indication, what each path costs.

**Demo card** (`./demo.sh 2.3`):
- Question: Is a query covered by a rollup served by it, with the reference figures? Does rollup-only mode reject a query that is not covered? How much does each path cost, as an indication?
- Prerequisites: `./demo.sh setup`, `curl` and `jq`
- Services: `postgres`, `cube`, `cubestore`, `cube-preagg`, `cube-rollup-only`
- Access: Cube without pre-aggregation (`localhost:4000`), `cube-preagg` (builds the rollups, `localhost:4001`), `cube-rollup-only` (Cube Store only, `localhost:4002`)
- Outputs: `output/demo_2_3_pre_aggregation.json`, `output/demo_2_3_latency.json`
- Validation: `./validate.sh 2.3`

### The protocol

The lab puts Cube Store in a separate profile, `semantic-preagg`, so that the `semantic` profile of part 1 stays identical.

The model adds the rollup only when the `CSLAB_PREAGG` variable is `on`: the Jinja condition produces from the YAML the same definition as in demo 2.1, without rollup.

Excerpt from the `cube/model/cubes/orders.yml` file:
```yaml
    # Only with the semantic-preagg profile (CSLAB_PREAGG=on): the same model, plus one rollup.
    pre_aggregations:
      - name: net_by_month_country
        measures: [net_order_count, shipping_revenue, payments.net_revenue]
        dimensions: [country]
        time_dimension: order_ts
        granularity: month
        refresh_key:
          every: 1 hour
```

The rollup groups by month and by country, and carries three measures, including `net_revenue` which lives in the `payments` cube.
Declared in the `orders` cube, it includes this measure from a joined cube without rewriting the model.

The profile starts three services:
- `cubestore` is the storage, as a single node.
- `cube-preagg` (port 4001) serves the API and runs the refresh worker that builds the rollups. A query that is not covered falls back to PostgreSQL.
- `cube-rollup-only` (port 4002) runs with `CUBEJS_ROLLUP_ONLY=true` and never reads PostgreSQL.

The covered query asks for `net_revenue` by country and by month over the whole period. The non-covered query asks for `net_revenue` by acquisition channel, a dimension absent from the rollup.

Excerpt from the `tests/test_demo_2_3_pre_aggregation.py` file:
```python
COVERED = {"measures": [V + "net_revenue"], "dimensions": [V + "country"],
           "timeDimensions": [{"dimension": V + "order_ts", "granularity": "month",
                               "dateRange": ["2020-01-01", "2030-12-31"]}]}

UNCOVERED = {"measures": [V + "net_revenue"], "dimensions": [V + "acquisition_channel"]}
```

Both queries are sent to both instances, and the test compares the amounts of the covered query, country by country, with `truth.py`.

A second test, `tests/test_demo_2_3_latency.py`, sends the same question (`net_revenue` by country and by month, over a variable range of months) through three paths:
- the equivalent SQL executed alone on the PostgreSQL gold layer
- the `cube` service without pre-aggregation
- `cube-rollup-only` served by Cube Store

Each timed query has its own range of months, so that no path answers from a result it cached during a previous iteration.
One warm-up per path is excluded. The test checks that the three paths return the same amounts, range by range, and that only the rollup path is served by a pre-aggregation.

Excerpt from the `tests/test_demo_2_3_latency.py` file:
```sql
SQL = """
SELECT o.country, date_trunc('month', o.order_ts) AS month, sum(p.paid_amount - p.refunded_amount)
FROM gold.fct_orders o JOIN gold.fct_payments p ON p.order_id = o.order_id
WHERE NOT p.is_internal_test AND o.order_ts >= %s AND o.order_ts < %s
GROUP BY 1, 2
"""
```

### What we observe

Table taken from `output/demo_2_3_pre_aggregation.json`:

| Query        | Instance           | Status     | Rows   | Pre-aggregation used                                | Equals the reference value by country |
| ------------ | ------------------ | ---------- | ------ | --------------------------------------------------- | ------------------------------------- |
| covered      | `cube-preagg`      | ok         | 48     | `prod_pre_aggregations.orders_net_by_month_country` | yes                                   |
| covered      | `cube-rollup-only` | ok         | 48     | `prod_pre_aggregations.orders_net_by_month_country` | yes                                   |
| not covered  | `cube-preagg`      | ok         | 3      | none                                                | —                                     |
| not covered  | `cube-rollup-only` | error 400  | —      | —                                                   | —                                     |

We note four points:
- Both instances serve the covered query from `orders.net_by_month_country`, and its figures equal the reference value by country.
- The refresh instance runs the non-covered query on PostgreSQL: `usedPreAggregations` remains empty and it returns 3 rows, one per channel.
- The rollup-only instance rejects this same query with a 400 error.
- The message of this error ("No pre-aggregation table has been built for this query yet. Please check your refresh worker configuration if it persists.") describes a table that has not been built.
    - The lab cannot tell it apart from a query that is not covered: an operator reading this message looks at their refresh worker, while the cause may be the shape of the query.

Latencies in milliseconds, taken from `output/demo_2_3_latency.json`: 150,000 orders, 195,000 payments, period from 2025-12-01 to 2026-11-30, 20 iterations per path, 16 CPUs on WSL2.

Table taken from `output/demo_2_3_latency.json`:

| Path                          | median  | min  | p95  | max   |
| ----------------------------- | ------- | ---- | ---- | ----- |
| SQL alone on the gold layer   | 37.6    | 18.3 | 54.5 | 60.4  |
| Cube without pre-aggregation  | 73.3    | 45.9 | 96.0 | 101.4 |
| Cube with rollup (Cube Store) | 36.0    | 33.1 | 61.2 | 73.9  |

What to take away from this, and what not to conclude:
- The rollup answers faster than Cube without pre-aggregation.
- The SQL on the gold layer already answers in a few tens of milliseconds. A pre-aggregation protects the data warehouse from a data volume that this lab does not have. No query here is slow enough for it to bring a noticeable gain.

### Replaying the demo

Commands:
```bash
# 1. Start Cube, Cube Store and the two instances that read it
docker compose --profile semantic --profile semantic-preagg up -d --wait cube cubestore cube-preagg cube-rollup-only

# 2. The covered query (net revenue per country and per month) on cube-preagg, which builds the rollup in Cube Store ("Continue wait" while building) then serves it
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && \
  for i in $(seq 60); do \
    R=$(curl -s -G -H "Authorization: $TOKEN" http://localhost:4001/cubejs-api/v1/load --data-urlencode 'query={"measures": ["commerce_metrics.net_revenue"], "dimensions": ["commerce_metrics.country"], "timeDimensions": [{"dimension": "commerce_metrics.order_ts", "granularity": "month", "dateRange": ["2020-01-01", "2030-12-31"]}]}'); \
    [ "$(printf '%s' "$R" | jq -r '.error // empty')" = "Continue wait" ] || break; sleep 2; \
  done; \
  printf '%s' "$R" \
  | jq '{usedPreAggregations: ((.usedPreAggregations // {}) | keys), rows: (.data | length), error}'

# 3. The same query on cube-rollup-only, which builds nothing and never queries PostgreSQL: served by Cube Store
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && \
  curl -s -G -H "Authorization: $TOKEN" http://localhost:4002/cubejs-api/v1/load \
  --data-urlencode 'query={"measures": ["commerce_metrics.net_revenue"], "dimensions": ["commerce_metrics.country"], "timeDimensions": [{"dimension": "commerce_metrics.order_ts", "granularity": "month", "dateRange": ["2020-01-01", "2030-12-31"]}]}' \
  | jq '{usedPreAggregations: ((.usedPreAggregations // {}) | keys), rows: (.data | length), error}'

# 4. The uncovered query (net revenue per acquisition channel) on cube-rollup-only: refused
TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && \
  curl -s -G -H "Authorization: $TOKEN" http://localhost:4002/cubejs-api/v1/load \
  --data-urlencode 'query={"measures": ["commerce_metrics.net_revenue"], "dimensions": ["commerce_metrics.acquisition_channel"]}' \
  | jq '{error}'

# 5. The demo tests: rollup and rollup-only mode, then indicative latency of the three paths
docker compose --profile semantic-preagg run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_2_3_pre_aggregation.py tests/test_demo_2_3_latency.py
```

Output of command #1:
```console
$ docker compose --profile semantic --profile semantic-preagg up -d --wait cube cubestore cube-preagg cube-rollup-only
 Container cslab-postgres-1 Running 
 Container cslab-cube-1 Running 
 Volume cslab_cubestore-data Creating 
 Volume cslab_cubestore-data Created 
 Container cslab-cubestore-1 Creating 
 Container cslab-cubestore-1 Created 
 Container cslab-cube-preagg-1 Creating 
 Container cslab-cube-preagg-1 Created 
 Container cslab-cube-rollup-only-1 Creating 
 Container cslab-cube-rollup-only-1 Created 
 Container cslab-cubestore-1 Starting 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-cubestore-1 Started 
 Container cslab-cube-preagg-1 Starting 
 Container cslab-cube-preagg-1 Started 
 Container cslab-cube-preagg-1 Waiting 
 Container cslab-cube-preagg-1 Healthy 
 Container cslab-cube-rollup-only-1 Starting 
 Container cslab-cube-rollup-only-1 Started 
 Container cslab-cube-preagg-1 Waiting 
 Container cslab-postgres-1 Waiting 
 Container cslab-cube-1 Waiting 
 Container cslab-cubestore-1 Waiting 
 Container cslab-cube-rollup-only-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-cubestore-1 Healthy 
 Container cslab-cube-1 Healthy 
 Container cslab-cube-preagg-1 Healthy 
 Container cslab-cube-rollup-only-1 Healthy 
```

Output of command #2:
```console
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && for i in $(seq 60); do R=$(curl -s -G -H "Authorization: $TOKEN" http://localhost:4001/cubejs-api/v1/load --data-urlencode 'query={"measures": ["commerce_metrics.net_revenue"], "dimensions": ["commerce_metrics.country"], "timeDimensions": [{"dimension": "commerce_metrics.order_ts", "granularity": "month", "dateRange": ["2020-01-01", "2030-12-31"]}]}'); [ "$(printf '%s' "$R" | jq -r '.error // empty')" = "Continue wait" ] || break; sleep 2; done; printf '%s' "$R" | jq '{usedPreAggregations: ((.usedPreAggregations // {}) | keys), rows: (.data | length), error}'
 Container cslab-tests-run-8a8f35d33408 Creating 
 Container cslab-tests-run-8a8f35d33408 Created 
{
  "usedPreAggregations": [
    "prod_pre_aggregations.orders_net_by_month_country"
  ],
  "rows": 48,
  "error": null
}
```

Output of command #3:
```console
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && curl -s -G -H "Authorization: $TOKEN" http://localhost:4002/cubejs-api/v1/load --data-urlencode 'query={"measures": ["commerce_metrics.net_revenue"], "dimensions": ["commerce_metrics.country"], "timeDimensions": [{"dimension": "commerce_metrics.order_ts", "granularity": "month", "dateRange": ["2020-01-01", "2030-12-31"]}]}' | jq '{usedPreAggregations: ((.usedPreAggregations // {}) | keys), rows: (.data | length), error}'
 Container cslab-tests-run-934dace2f6a7 Creating 
 Container cslab-tests-run-934dace2f6a7 Created 
{
  "usedPreAggregations": [
    "prod_pre_aggregations.orders_net_by_month_country"
  ],
  "rows": 48,
  "error": null
}
```

Output of command #4:
```console
$ TOKEN=$(docker compose --profile semantic run --rm -T tests python -c "import clients; print(clients.cube_token())") && curl -s -G -H "Authorization: $TOKEN" http://localhost:4002/cubejs-api/v1/load --data-urlencode 'query={"measures": ["commerce_metrics.net_revenue"], "dimensions": ["commerce_metrics.acquisition_channel"]}' | jq '{error}'
 Container cslab-tests-run-6561ee0228f0 Creating 
 Container cslab-tests-run-6561ee0228f0 Created 
{
  "error": "Error: No pre-aggregation table has been built for this query yet. Please check your refresh worker configuration if it persists."
}
```

Output of command #5:
```console
$ docker compose --profile semantic-preagg run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_2_3_pre_aggregation.py tests/test_demo_2_3_latency.py
 Container cslab-tests-run-8f19c99b7bf1 Creating 
 Container cslab-tests-run-8f19c99b7bf1 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 2 items

tests/test_demo_2_3_pre_aggregation.py::test_rollup_covers_and_rollup_only_mode PASSED [ 50%]
tests/test_demo_2_3_latency.py::test_indicative_latency PASSED           [100%]

============================== 2 passed in 7.97s ===============================
```


## Demo 2.4: Ossie - exporting the definition

Ossie aims to make a semantic layer readable by other tools.
This demo checks what dbt does with a hand-written Ossie document: it reads it back, exports it, and the lab executes each metric expression, both written and exported, on the gold layer.

**Demo card** (`./demo.sh 2.4`):
- Question: Does dbt-core 1.12.8 read back a hand-written Ossie document and export it? Do the written and exported expressions execute on the gold layer?
- Prerequisites: `./demo.sh setup` (the data warehouse: the dbt pipeline writes the export into `data/dbt-artifacts/`), `jq`
- Services: `postgres`
- Access: written document `dbt/project/osi/cslab_commerce.json`, document exported by dbt `data/dbt-artifacts/osi_document.json`
- Outputs: `output/demo_2_4_export_ossie.json`, `output/demo_2_4_osi_document.json`
- Validation: `./validate.sh 2.4`

### The protocol

The lab writes by hand an Ossie v0.1.1 document that describes the three datasets (`orders`, `order_items`, `payments`), their two relationships, and five metrics as SQL expressions: `items_gross_revenue`, `shipping_revenue`, `collected_amount`, `net_revenue` and `aov_net`. Cube's filters become `CASE WHEN` inside a `SUM`.

Three constraints appeared while building it:
- dbt requires a `metricflow_time_spine` model to read an Ossie document. Without it, `dbt build` fails with "semantic layer requires a time spine model".
- A ratio denominator written as `CASE WHEN … orders.is_cancelled …` is rejected by `dbt build`: "depends on 'semantic_model…' which is not in the graph".
    - Instead, the lab declares a `net_order_flag` field in the `orders` dataset, which the denominator sums.
- The written version is v0.1.1, one of the two that dbt 1.12 accepts. On export, dbt keeps the `semantic_model` root block, but renames the model (`commerce` becomes `semantic_model`), removes its description and adds a `dialects` key.

The test reads back the artifact written by dbt, compares it with the written document, then executes each metric expression, written and exported, unchanged on the PostgreSQL gold layer.

Excerpt from the `tests/test_demo_2_4_export_ossie.py` file:
```python
def run_expression(conn, dataset: str, table: str, expression: str):
    """Run an Ossie expression verbatim on the gold table aliased with its dataset name."""
    try:
        return "ok", clients.query(conn, f"SELECT {expression} FROM gold.{table} AS {dataset}")[0][0]
    except psycopg2.Error as exc:
        conn.rollback()
        return "error", exc.pgerror.strip().splitlines()[0]
```

### What we observe

Tables taken from `output/demo_2_4_export_ossie.json`.
The two documents:

|               | Written document              | Document exported by dbt                                 |
| ------------- | ----------------------------- | -------------------------------------------------------- |
| Version       | 0.1.1                         | 0.1.1                                                    |
| Datasets      | orders, order_items, payments | orders, order_items, payments                            |
| Relationships | 2                             | 3                                                        |
| Metrics       | 5                             | 7, including `aov_net_numerator` and `aov_net_denominator` |

The expressions of the four single-dataset metrics, executed as they are on the gold layer:

| Metric                | Written: execution | Written: value  | Equals the reference value   | Exported: execution  | PostgreSQL message                        |
| --------------------- | ------------------ | --------------- | ---------------------------- | -------------------- | ----------------------------------------- |
| `items_gross_revenue` | ok                 | 78344348.55     | yes                          | error                | aggregate function calls cannot be nested |
| `shipping_revenue`    | ok                 | 98911.40        | yes                          | error                | aggregate function calls cannot be nested |
| `collected_amount`    | ok                 | 78443259.95     | yes                          | error                | aggregate function calls cannot be nested |
| `net_revenue`         | ok                 | 74608735.31     | yes                          | error                | aggregate function calls cannot be nested |

For `net_revenue`:
- the written expression is `SUM(CASE WHEN NOT payments.is_internal_test THEN payments.paid_amount - payments.refunded_amount ELSE 0 END)`
- the exported expression is `SUM(SUM(CASE WHEN NOT payments.is_internal_test THEN payments.paid_amount - payments.refunded_amount ELSE 0 END))`

The observation comes down to four points:
1. **The three datasets and the version survive the export**: `0.1.1` in, `0.1.1` out.
2. **No expression is identical after the export**: `aov_net` is broken down into `aov_net_numerator`, `aov_net_denominator` and `aov_net`, and a third relationship, `order_items__payments__order_id`, appears without the document having written it. It links two tables that each have several rows per order: it is the join that multiplies the amounts in demo 2.2.
3. **The written expressions execute on the gold layer and return the reference value**: for the four metrics that have a single dataset.
4. **The four exported expressions that the lab executes fail on PostgreSQL** with "aggregate function calls cannot be nested": the export wrapped `SUM(CASE …)` in a second `SUM(…)`. The other three exported metrics are not executed: on reading them, `aov_net_numerator` and `aov_net` contain the same `SUM(SUM(…))`, and only `aov_net_denominator`, `SUM(orders.net_order_flag)`, keeps a single aggregate.

The round trip in one diagram:

```mermaid
flowchart LR
  E["Hand-written document<br/>5 metrics"] -->|read| D["dbt 1.12"]
  D -->|export| X["Exported document<br/>7 metrics"]
  E -->|4 expressions on the gold layer| OK["Reference values"]
  X -->|4 expressions on the gold layer| KO["PostgreSQL error<br/>SUM(SUM(…)) rejected"]
```

A hand-written Ossie document remains readable by dbt, and its expressions execute on the gold layer. The artifact that dbt exports carries over as a description (datasets, relationships, metric names), and its expressions do not run as is on PostgreSQL.

Part 5 compares the solutions on an evaluation grid, whose "Model portability" criterion remains open here: the format exists, and the tested round trip, from dbt 1.12 to PostgreSQL, does not run as is.

### Replaying the demo

Commands:
```bash
# 1. The version, the datasets and the net_revenue expression of the written document
jq '{version, datasets: [.semantic_model[0].datasets[].name], net_revenue: (.semantic_model[0].metrics[] | select(.name == "net_revenue") | .expression.dialects[0].expression)}' dbt/project/osi/cslab_commerce.json

# 2. The same fields in the document exported by dbt
jq '{version, datasets: [.semantic_model[0].datasets[].name], net_revenue: (.semantic_model[0].metrics[] | select(.name == "net_revenue") | .expression.dialects[0].expression)}' data/dbt-artifacts/osi_document.json

# 3. The demo test: each expression, written then exported, run as is on the gold layer
docker compose --profile data run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_2_4_export_ossie.py
```

Output of command #1:
```console
$ jq '{version, datasets: [.semantic_model[0].datasets[].name], net_revenue: (.semantic_model[0].metrics[] | select(.name == "net_revenue") | .expression.dialects[0].expression)}' dbt/project/osi/cslab_commerce.json
{
  "version": "0.1.1",
  "datasets": [
    "orders",
    "order_items",
    "payments"
  ],
  "net_revenue": "SUM(CASE WHEN NOT payments.is_internal_test THEN payments.paid_amount - payments.refunded_amount ELSE 0 END)"
}
```

Output of command #2:
```console
$ jq '{version, datasets: [.semantic_model[0].datasets[].name], net_revenue: (.semantic_model[0].metrics[] | select(.name == "net_revenue") | .expression.dialects[0].expression)}' data/dbt-artifacts/osi_document.json
{
  "version": "0.1.1",
  "datasets": [
    "orders",
    "order_items",
    "payments"
  ],
  "net_revenue": "SUM(SUM(CASE WHEN NOT payments.is_internal_test THEN payments.paid_amount - payments.refunded_amount ELSE 0 END))"
}
```

Output of command #3:
```console
$ docker compose --profile data run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_2_4_export_ossie.py
 Container cslab-tests-run-7f5e035b0d80 Creating 
 Container cslab-tests-run-7f5e035b0d80 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 1 item

tests/test_demo_2_4_export_ossie.py::test_dbt_reads_osi_and_writes_osi_document PASSED [100%]

============================== 1 passed in 4.64s ===============================
```


## Stopping and cleaning up

`./demo.sh stop` stops and removes the containers, including Cube Store and the two instances of demo 2.3. The volumes remain.
`./demo.sh reset` also removes the volumes, including the Cube Store one.
The commands and their outputs are in part 1 ("Stopping and cleaning up").

# Summary

## Benefits, demonstrated

- **A join rule written once, right figures under all the tested breakdowns**:
    - Cube matches the reference values on the three totals and on the 12 cells.
    - The naive SQL join inflates the totals by 32 to 178% depending on the amount, and is wrong in all 12 cells on shipping costs and amount collected.
- **A measured latency gain, with its limits**:
    - The rollup returns the same amounts as Cube without rollup, faster, but not always faster than SQL alone on the gold layer. The lab's data volume is too small to demonstrate the real latency gain.
- **A pre-aggregation is verified in the response**:
    - `usedPreAggregations` says which table served the query, and rollup-only mode turns a non-covered query into an error instead of a silent return to the source.
- **An open engine**:
    - Cube Core is licensed under Apache 2.0.

## Drawbacks and hidden complexity

- **A production setup heavier than the lab**:
    - Cube Core's documentation requires at least two API instances, a refresh worker, a router and at least two Cube Store workers.
    - Cube Store has no replication in open source: if a node goes down, the whole cluster is unavailable, and high availability requires at least two independent clusters behind a load balancer, each with its own storage, or Cube Cloud.
- **The error message of rollup-only mode is confusing**:
    - It describes a table that has not been built for a query that is simply not covered.
- **dbt's Ossie export does not run as is**:
    - On PostgreSQL, the four exported expressions that the lab executes are rejected. Each one has to be rewritten before use.

## When to do without the layer or the pre-aggregation

The two decisions are made separately: giving up pre-aggregation can be decided even when keeping the layer, and leaves in place the keys, the relationships and the single definition.

### When the naive join is enough

- **A single fact table, joined to its dimensions**:
    - Each join goes from several rows to a single one (`many_to_one`): no row is repeated, and the naive join is right.
    - In the example of the "Understanding" section, grouping the lines by order month and by category does give €30 of Books and €20 of Games. The naive join is no longer enough as soon as a question crosses two fact tables: even without the payments table, the order already makes two rows, and its shipping costs double.
- **Fact tables that never cross in the same question**:
    - Each amount is read at its level, without a join between facts: shipping costs by month on one side, payments by method on the other. The situation changes the day someone asks for shipping costs by payment method, like the crossed cell of the "Understanding" section.
- **A single BI tool, which already handles the multiplication**:
    - Looker corrects its sums and averages with symmetric aggregates, if the SQL dialect supports them.
    - Power BI only extends a table toward the "one" side of its relationships.
    - When one of these tools is the only consumer, its mechanism already covers the multiplication.
        - For Power BI, the crossed cell of "Understanding" additionally requires a filter that also starts from the "many" side, and Microsoft recommends limiting this filtering in both directions.
    - This mechanism is no longer enough with a second consumer, another BI tool or an agent: each one redoes its joins, and part 1 showed where a rule written twice leads.

In these three cases, the layer keeps the value shown in part 1: a single definition for several consumers.

### When a pre-aggregation costs more than it brings

- **A gold layer that already answers in a few tens of milliseconds**:
    - On the lab's 150,000 orders, the rollup does not always beat SQL executed alone on the gold layer (demo 2.3).
    - A pre-aggregation is justified by an observed response time or query cost, measured before adding it.
- **An aggregation that already exists elsewhere**:
    - Snowflake and BigQuery rewrite a query to a materialized view by themselves and keep it up to date: Snowflake complements a lagging view with the base table, BigQuery merges the precomputed results with the recent changes.
    - On the BI side, Looker's *aggregate awareness* and Power BI's aggregations already redirect queries to an aggregated table.
    - On the platform side, Databricks does the same with the materialization of its metric views.
    - If one of these mechanisms is already running, a pre-aggregation in the layer adds a second stage, with its own refresh.
- **Unpredictable questions**:
    - A pre-aggregation only serves the queries whose members it all contains.
    - In demo 2.3, the query by acquisition channel, absent from the rollup, goes back to PostgreSQL, and the *rollup-only* instance rejects it.
    - Exploratory analyses, on dimensions that differ every time, mostly fall back to the source: the pre-aggregation is refreshed and stored without being used.
- **Non-additive measures, on varied breakdowns**:
    - A rollup only serves a `count_distinct` or an `avg` at the exact dimensions it stores.
    - Looker likewise excludes the exact distinct count from its aggregated tables, except on an exact match.
    - Databricks likewise: a `COUNT(DISTINCT)` is only served on an exact match.
    - A number of distinct customers requested by month, then by quarter, then by country, requires one rollup per breakdown, unless an approximation is accepted: `count_distinct_approx` is additive.
- **A freshness need shorter than the refresh**:
    - The rollup of demo 2.3 refreshes every hour (`refresh_key`).
    - Between two refreshes, a query served by the aggregated table and a query that falls back to the source can return two figures for the same question. Power BI states it for its aggregations that mix DirectQuery and Import mode.
    - dbt rebuilds its cache at the next execution of the *saved query*: the delay depends on the scheduling of that job.
    - Databricks advises aligning the refresh of its materializations with the source pipeline.
- **One more storage to operate**:
    - Each pre-aggregation lives somewhere, and that place has to be operated.
    - Cube Core stores it in Cube Store, whose production stack and lack of replication are detailed in "Drawbacks and hidden complexity".
    - Looker persists its aggregated tables in the database.
    - Databricks bills the refresh of its materializations as Lakeflow pipelines.
    - The dbt Semantic Layer cache requires dbt Platform on an Enterprise plan.
    - If nobody can operate this stage, the pre-aggregation costs more than it brings.

