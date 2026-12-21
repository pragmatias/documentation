---
Categories : ["Data"]
Tags : ["Semantic Layer","AI Agents","MCP","Cube"]
series : ["Couche Semantique 2026"]
series_order : 4
title : "Semantic Layer 2026 (4/5): Plugging in an AI agent"
date : 2026-12-22
draft : true
toc: true
---

This five-part series takes stock, as of late 2026, of the semantic layer in a data platform: where to put the definition of a metric, how to write it only once, govern it, open it to AI agents and choose a tool.

In this part, we are going to see why an AI agent that reads the tables is likely to rewrite the rule for every question. Revenue lives at the grain of the payment, margin at the grain of the line, the channel at the grain of the customer. A stronger model changes nothing as long as no place makes the certified rule readable by the machine.
In the lab, we will also measure the error of the naive join and see an MCP server written for Cube, which exposes only two tools and no SQL. Then comes a fifteen-question benchmark, fixed before being run, which pits this server against SQL access through DBHub.

<!--more-->

The lab for this part plugs the agents into the gold layer and the Cube model of the previous parts. It includes an MCP server for Cube (`cube_meta` and `cube_load` tools), DBHub 2.1.0 for SQL on PostgreSQL, and a read-only MCP server on three fictitious contracts. The agent is run with Claude Code and claude-haiku-5-5. We call each tested configuration an "arm", that is, the tools and the text given to the agent. Each SQL arm is run once, the layer arm three times.

> [!warning]
> This series reflects my knowledge of the subject as of late 2026. It may contain inaccuracies, and I may have missed recent changes (versions, statuses, prices).

# Understanding

## The problem

### An agent that rewrites the rule for every question

Plug an agent into the tables of the gold layer and ask it two ordinary questions. Each one hides a rule that the schema does not state explicitly.

**First example, the grain.**
- Question: "What is the net revenue of the `paid_search` channel, and its gross margin?"
- Net revenue is computed at the grain of the payment, margin at the grain of the order line, and the channel describes the customer.
- The shortest path between these three pieces of information joins the three fact tables through the order.
- Each payment is then counted as many times as the order has lines.
- On the lab's dataset, this join returns 2.78 times the reference value (demo 4.1).
- Nothing in the schema prevents writing it.

**Second example, the definition.**
- Question: "How many active customers do we have?"
- In the lab, an active customer has placed at least one non-cancelled order in the 30 days before "2026-11-30", internal test orders included, whereas the general rule excludes them. This is version 1 of the rule of demo 3.2, which the lab restores at the end of that demo.
- No column of the gold layer carries this window, this date or this exception.
- An agent that writes impeccable SQL still has to guess them.

**These two examples separate the two components of the problem**.
- The first is a matter of SQL skill: knowing the grains and not multiplying rows. A stronger model, or a better modeled schema, can solve it.
- The second is a matter of the absence of a place where the certified rule is readable by the machine. A stronger model changes nothing, since the information is missing: the agent picks a definition, and nothing guarantees that it picks the same one for the next question.

## The concept

- **Agent**: a language model placed in a loop where it calls tools and reads their results before answering.
- **Text-to-SQL**: the agent receives a schema and writes the SQL itself. The result depends on what the model knows or guesses about the rules.
- **MCP (Model Context Protocol)**: an open protocol through which a client (the agent) discovers the tools of a server and calls them. It standardizes the shape of the call.
- **Tool**: a function exposed by an MCP server, described by a name, a description and a parameter schema.

### Four routes to plug in an agent

An agent can reach the data through four routes. They differ by where the rule lives and by who applies it:
- **Route 1, raw access**: The agent receives a tool that executes SQL and discovers the schema by itself. This is Text-to-SQL in the strict sense.
- **Route 2, database access and a rules file**: The agent keeps its SQL tool and additionally receives a text that describes the measures, the grains and the exclusions. This text is a semantic layer written in a specific file: the agent reads it, then applies it itself in the SQL it writes.
- **Route 3, a semantic layer through MCP**: The agent no longer sees the tables. An MCP server exposes to it the measures and dimensions of the layer, and the layer generates the SQL. The agent names the rule without writing it. What the layer's model does not expose, it does not get.
- **Route 4, the MCP server of a BI tool**: A BI tool exposes its own model through MCP. The agent reads the rule, but a notebook or another BI tool has no access to it. Depending on the server, the agent writes the query itself in the tool's language, or hands the question over to a vendor's agent.


| Route                               | Where the rule lives                              | Who applies it                                                        | Examples                                                                                                                        |
| ----------------------------------- | ------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 1. Raw database access              | nowhere, except in the table and column names     | the agent, which guesses it                                           | `execute_sql` tool of Metabase's MCP server, `SYSTEM_EXECUTE_SQL` tool of Snowflake's managed MCP server, DBHub in the lab      |
| 2. Database access and rules file   | a text given to the agent (`rules.md` in the lab) | the agent, which reads it then writes it in SQL                       | the lab's `rules.md`                                                                                                            |
| 3. Semantic layer through MCP       | the layer's model (Cube, dbt Semantic Layer…)     | the layer                                                             | `dbt-mcp` with dbt Platform, Cube Cloud's MCP server, the lab's MCP server on Cube Core                                         |
| 4. MCP server of a BI tool          | the BI tool's model                               | the agent, which writes the query in the tool's language, or a vendor's agent | Fabric IQ MCP server (Power BI), Looker's managed server                                                                |

```mermaid
flowchart LR
  A["AI agent"]
  A -->|"1. raw SQL"| DB[("Database")]
  A -->|"2. SQL + rules.md"| DB
  A -->|"3. MCP of the layer"| SL["Semantic layer<br/>applies the rule"]
  A -->|"4. MCP of a BI tool"| BI["BI tool model"]
  SL -->|"generated SQL"| DB
  BI --> DB
```

### The chain of a call through the layer

On route 3, the chain of a call reads as follows:
1. the model picks a tool and its arguments
2. the MCP client sends a `tools/call` message
3. the server calls the layer's API
4. the layer generates the SQL and queries the data warehouse
5. the value goes back to the model

MCP standardizes the call and leaves the definition to the layer. An MCP server placed in front of a data warehouse without a layer relays free SQL: we are back to routes 1 and 2, and the problem described in "The problem" remains unsolved.

The following diagram shows a call to the `cube_load` tool of the lab's MCP server:
```mermaid
sequenceDiagram
    participant M as Model
    participant C as MCP client
    participant S as MCP server
    participant L as Semantic layer
    participant E as Warehouse
    M->>C: picks the cube_load tool and its arguments (measures, dimensions, filters)
    C->>S: tools/call message
    Note over S: identity set by the server's authentication
    S->>L: query to the layer's API
    L->>E: SQL generated by the layer
    E-->>L: rows
    L-->>S: values
    S-->>C: tool result
    C-->>M: result read before answering
    Note over M,L: the model names measures and does not see the tables
```

Three practical consequences follow, each one tied to another route.
1. **Descriptions are context**: The model picks a measure from its name and description. For the choice of the measure, these descriptions play the role that `rules.md` plays on route 2. Execution, on the other hand, stays with the layer. The quality of the choice depends on a text written by a person.
2. **Raw SQL next to the layer opens a bypass**: If the same server exposes a tool that executes SQL, the agent can recompute the measure its own way, and route 3 becomes route 1 again. Snowflake advises against adding the `SYSTEM_EXECUTE_SQL` tool to the server that serves governed business questions. Route 4 carries the same risk.
3. **The identity comes from the server's authentication**: The security context must be carried by the MCP server's authentication, per user or through a fixed profile, and not by an argument that the agent fills in: otherwise the agent could choose or widen it.

### The terms used by vendors

Vendors give different names to what they expose to an agent, and the same word does not promise the same way of querying. A few examples:
- **View** (Cube): a set of measures and dimensions published for consumers. The agent queries it by the names of its members. The lab exposes the `commerce_metrics` view.
- **Semantic Layer** (dbt): the MetricFlow metrics, served by dbt Platform. The agent queries them by name.
- **Semantic model** (Power BI): the model that the Fabric IQ MCP server describes to the agent, which queries it by writing DAX.
- **Explore** (Looker): declared in LookML, it adds a view to the Explores menu and joins other views to it. The table of the starting view becomes the `FROM` of the query that Looker writes for the user.
- **Library** (Metabase): the selected tables, with their segments and measures, the metrics, the SQL snippets and the glossary.
- **Data agent** (Fabric): a vendor's agent, which receives the question in natural language and writes the query itself.


# Experiment

This section puts the ideas of the "Understanding" section into practice on the series' fictitious dataset.
The source code is in the [cslab2026](https://github.com/pragmatias/cslab2026) Git repository.

## The building blocks of this part

The lab of this part contains an MCP server for Cube, a PostgreSQL MCP server (DBHub, from part 3), the protocol of a fifteen-question benchmark and its scoring script.

The building blocks of the lab:
- `postgres:19.0-alpine`
- dbt-core 1.12.8
- `cubejs/cube:v1.8.37`
- DBHub 2.1.0 (`bytebase/dbhub:2.1.0`)
- Two MCP servers written for the lab, the Cube server and the contracts one, in Python 3.12.16 with `fastmcp` 4.2.7 and `mcp` 2.3.0.
- The agent sessions run on the host, outside the lab, with Claude Code.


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

Demos 4.2 and 4.3 start Cube and the Cube MCP server, and demo 4.5 the contracts server, which reads no data from the data warehouse.
Demos 4.1 and 4.4 only read PostgreSQL: demo 4.4 scores sessions already played.

An agent session connects to a server through its configuration file:

| MCP server                | Address                   | Client configuration       | Started by          |
| ------------------------- | ------------------------- | -------------------------- | ------------------- |
| DBHub, SQL on PostgreSQL  | http://localhost:8080/mcp | `bench/mcp-postgres.json`  | demo 3.1            |
| Cube MCP                  | http://localhost:8081/mcp | `bench/mcp-cube.json`      | demos 4.2 and 4.3   |
| Contracts                 | http://localhost:8082/mcp | `bench/mcp-contracts.json` | demo 4.5            |

### Replaying a demo, validating it

- `./demo.sh 4.1` displays the card of a demo.
- `./demo.sh 4.1 --run` runs its commands and keeps their output in `output/demos/demo_4_1.log`.
- The agent sessions (demos 4.2, 4.4 and 4.5) are lines to be run by hand: `--run` never executes them, since each one is interactive or billed.
- `./validate.sh 4.1` starts over from scratch (the PostgreSQL volume is deleted), starts only the services of the demo's tests and runs them. For demos 4.4 and 4.5, it scores the stored transcripts, without replaying any session. Run it after your own experiments.
- `./validate.sh 4` validates the whole part.

## Demo 4.1: The naive join, measured

Before any agent session, this demo checks that the benchmark holds up: fifteen frozen questions, a reference value for each one, a correct SQL wherever raw SQL must succeed. It also measures the trap described in the "Understanding" section ("An agent that rewrites the rule for every question"): the naive join of question Q09.

**Demo card** (`./demo.sh 4.1`):
- Question: Before any agent session, does the benchmark protocol hold: fifteen questions, one reference value each, an exact reference SQL wherever raw SQL must succeed, and a wrong naive join on Q09?
- Prerequisites: `./demo.sh setup`
- Services: `postgres`
- Access: PostgreSQL (localhost:5432, database `warehouse`, `role_global`, password in `.env`), the questions (`bench/questions.py`)
- Output: `output/demo_4_1_protocol.json`
- Validation: `./validate.sh 4.1`

### The protocol

**The questions**:
- `bench/questions.py` freezes fifteen questions before any execution.
- Q01 to Q10 are governed: the Cube model carries their rule.
    - Q01 and Q02, on a single table and without a join, are the two simple questions. Raw SQL must answer them too.
- Q11 to Q15 are exploratory: the Cube view does not expose what they ask for, and raw SQL must answer them.
- The reference value of each question is computed by `tests/truth.py` on the raw CSV files.

**The reference SQL and the naive join**: For the seven questions where raw SQL must succeed, the test writes a reference SQL that takes the grains into account. It also writes the join that an agent produces without knowing them, for Q09 (the net revenue of the `paid_search` channel): payments and order lines both hang from the order, and the rule excluding test orders is applied to it.

Excerpt from the `tests/test_demo_4_1_protocol.py` file:
```python
REFERENCE_SQL = {
    "Q01": "select sum(shipping_amount) from gold.fct_orders where not is_cancelled and not is_internal_test",
    "Q02": """select acquisition_channel, count(*) from gold.fct_orders
              where not is_cancelled and not is_internal_test group by 1""",
    "Q11": """select count(*) from gold.fct_orders where not is_cancelled and not is_internal_test
              and first_payment_ts - order_ts > interval '48 hours'""",
    "Q12": """select extract(isodow from order_ts)::int, count(*) from gold.fct_orders
              where not is_cancelled and not is_internal_test group by 1 order by 2 desc limit 1""",
    "Q13": """select country, 100.0 * avg(is_cancelled::int) from gold.fct_orders
              where not is_internal_test group by 1""",
    "Q14": """select p.product_name, sum(i.quantity) from gold.fct_order_items i
              join gold.dim_products p using (product_id)
              where not i.is_cancelled and not i.is_internal_test group by 1 order by 2 desc limit 3""",
    "Q15": """select count(*) from gold.fct_payments where not is_cancelled and not is_internal_test
              and refunded_amount > 0 and refunded_amount < paid_amount""",
}
# The join an agent writes without knowing the grains: payments and lines both hang off the order.
NAIVE_Q09 = """select sum(p.paid_amount - p.refunded_amount)
               from gold.fct_orders o join gold.fct_order_items i using (order_id)
               join gold.fct_payments p using (order_id)
               where o.acquisition_channel = 'paid_search' and not o.is_internal_test"""
```

The test executes each query under `role_global` and compares the answer with the reference value: an amount to within €0.01, an integer exactly, a dictionary key by key, a list in order.

### What we observe

Tables taken from `output/demo_4_1_protocol.json`.

**Reference SQL, against the reference values**:

| Question | Exact  |
| -------- | ------ |
| Q01      | yes    |
| Q02      | yes    |
| Q11      | yes    |
| Q12      | yes    |
| Q13      | yes    |
| Q14      | yes    |
| Q15      | yes    |

**Naive join of Q09**:

| Naive join: net revenue, `paid_search`                 | Reference value     | Exact  |
| ------------------------------------------------------ | ------------------- | ------ |
| 58851953.36                                            | 21139920.17         | no     |

**Observations**:
- The naive join returns "58,851,953.36" for a reference value of "21,139,920.17", a factor of "2.78".
- Both computations apply the same filters. The gap comes from the join, which repeats each payment as many times as the order has lines.
- The seven reference SQL queries (Q01, Q02, Q11 to Q15) return the reference values.

### Replaying the demo

Commands:
```bash
# 1. The naive join of Q09 (net revenue of the paid_search channel), written without regard for grains, on the gold layer
printf '%s\n' "select sum(p.paid_amount - p.refunded_amount) as net_revenue_paid_search \
  from gold.fct_orders o join gold.fct_order_items i using (order_id) join gold.fct_payments p using (order_id) \
  where o.acquisition_channel = 'paid_search' and not o.is_internal_test;" \
  | docker compose exec -T postgres sh -c 'PGPASSWORD="$PG_GLOBAL_PASSWORD" psql -h localhost -U role_global -d warehouse'

# 2. The demo test: questions, reference values, reference SQL and naive join
docker compose --profile data run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_4_1_protocol.py

# 3. The naive join against the reference values, as written by the test
jq '.naive_join_Q09' output/demo_4_1_protocol.json
```

Output of command #1:
```console
$ printf '%s\n' "select sum(p.paid_amount - p.refunded_amount) as net_revenue_paid_search from gold.fct_orders o join gold.fct_order_items i using (order_id) join gold.fct_payments p using (order_id) where o.acquisition_channel = 'paid_search' and not o.is_internal_test;" | docker compose exec -T postgres sh -c 'PGPASSWORD="$PG_GLOBAL_PASSWORD" psql -h localhost -U role_global -d warehouse'
 net_revenue_paid_search 
-------------------------
             58851953.36
(1 row)
```

Output of command #2:
```console
$ docker compose --profile data run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_4_1_protocol.py
 Container cslab-tests-run-b8a2683b10ce Creating 
 Container cslab-tests-run-b8a2683b10ce Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 1 item

tests/test_demo_4_1_protocol.py::test_protocol_is_sound PASSED           [100%]

============================== 1 passed in 7.90s ===============================
```

Output of command #3:
```console
$ jq '.naive_join_Q09' output/demo_4_1_protocol.json
{
  "net_revenue": 58851953.36,
  "truth": 21139920.17,
  "exact": false
}
```


## Demo 4.2: A two-tool MCP server, without SQL

The lab's MCP server applies the three consequences stated in the "Understanding" section ("The concept"): the agent reads the model as Cube describes it, it asks for members without writing SQL, and it does not choose the identity under which Cube answers. This demo queries the server through the MCP protocol and checks these three points.

**Demo card** (`./demo.sh 4.2`):
- Question: Does the lab's MCP server expose only `cube_meta` and `cube_load`, with neither SQL nor identity as an argument, and does it relay the descriptions of the Cube model and answer under the profile it gets from its environment?
- Prerequisites: `./demo.sh setup`, Claude Code on the host
- Services: `postgres`, `cube`, `mcp-cube`
- Access: Cube MCP (HTTP: http://localhost:8081/mcp, configuration for Claude Code: `bench/mcp-cube.json`, security profile: `CUBE_PROFILE` in `compose.yaml` (`global`))
- Output: `output/demo_4_2_mcp_server.json`
- Validation: `./validate.sh 4.2`

### The protocol

**The server**:
- It fits in about sixty lines.
- `cube_meta` lists the measures and dimensions of the `commerce_metrics` view with the descriptions written in the Cube model (`description:`).
- `cube_load` sends a member query to Cube's REST API and returns the rows.
- No tool takes SQL.
- The Cube token is signed from `CUBE_PROFILE`, an environment variable of the server, set to `global` in `compose.yaml`: the agent does not see it and cannot change it.

Excerpt from the `mcp_cube/server.py` file:
```python
"""MCP server over Cube's REST API (profile mcp-cube): the scenario B of the benchmark.

Two tools, no SQL tool by construction: an agent can read the model (cube_meta) and ask for
members of the view commerce_metrics (cube_load). Cube writes the SQL, applies the security
context and returns rows. The security context comes from the environment (CUBE_PROFILE), never
from the agent.
"""
import json
import os
import time

import jwt
import requests
from fastmcp import FastMCP

CUBE_API_URL = os.environ.get("CUBE_API_URL", "http://localhost:4000")
PROFILES = {"global": {"role": "global"}, "manager_fr": {"role": "manager_fr", "country": "FR"}}
VIEW = "commerce_metrics"

mcp = FastMCP("cube-commerce")


def _headers() -> dict:
    payload = PROFILES[os.environ.get("CUBE_PROFILE", "global")]
    return {"Authorization": jwt.encode(payload, os.environ["CUBEJS_API_SECRET"], algorithm="HS256")}


@mcp.tool
def cube_meta() -> str:
    """List the measures and dimensions of the view commerce_metrics, with their titles and descriptions."""
    r = requests.get(f"{CUBE_API_URL}/cubejs-api/v1/meta", headers=_headers(), timeout=60)
    r.raise_for_status()
    cubes = [c for c in r.json()["cubes"] if c["name"] == VIEW]
    members = [{"name": m["name"], "kind": kind, "title": m.get("title"), "description": m.get("description")}
               for c in cubes for kind in ("measures", "dimensions") for m in c[kind]]
    return json.dumps(members, ensure_ascii=False)


@mcp.tool
def cube_load(measures: list[str], dimensions: list[str] | None = None, filters: list[dict] | None = None,
              order: dict[str, str] | None = None, limit: int | None = None) -> str:
    """Query the view commerce_metrics. Members are written commerce_metrics.<name>.
    filters: [{"member": "commerce_metrics.country", "operator": "equals", "values": ["FR"]}]."""
    q = {"measures": measures}
    for key, value in (("dimensions", dimensions), ("filters", filters), ("order", order), ("limit", limit)):
        if value:
            q[key] = value
    for _ in range(120):
        r = requests.post(f"{CUBE_API_URL}/cubejs-api/v1/load", json={"query": q}, headers=_headers(), timeout=120)
        body = r.json()
        if body.get("error") == "Continue wait":
            time.sleep(0.5)
            continue
        if r.status_code >= 400:
            return json.dumps({"error": body.get("error", body)}, ensure_ascii=False)
        return json.dumps(body["data"], ensure_ascii=False)
    return json.dumps({"error": "Cube kept answering 'Continue wait'"})


if __name__ == "__main__":
    mcp.run(transport="http", host="0.0.0.0", port=int(os.environ.get("MCP_CUBE_PORT", "8081")))
```

**The querying**: A script plays the role of the MCP client: it asks for the list of tools, calls `cube_meta`, then `cube_load` on net revenue.


Excerpt from the `examples/demo_4_2_mcp_server.py` file:
```python
tools = mcp.tools()
members = mcp.call("cube_meta", {})
rows = mcp.call("cube_load", {"measures": [CV + "net_revenue"]})
```

It then compares the members and descriptions returned by `cube_meta` with those that Cube's REST API itself gives for the `global` profile, and the response of `cube_load` with the reference value.

### What we observe

Tables taken from `output/demo_4_2_mcp_server.json`.

The tools and their arguments:

| Tool        | Arguments                                             |
| ----------- | ----------------------------------------------------- |
| `cube_meta` | none                                                  |
| `cube_load` | `dimensions`, `filters`, `limit`, `measures`, `order` |

What `cube_meta` returns:

| Members | Measures | Measures without description | Same members as Cube   | Same descriptions as Cube   |
| ------- | -------- | ---------------------------- | ---------------------- | --------------------------- |
| 20      | 12       | 4                            | yes                    | yes                         |

Call of `cube_load` on `net_revenue`:

| Response    | Reference value (`global` profile)    |
| ----------- | ------------------------------------- |
| 74608735.31 | 74608735.31                           |

**Observations**:
- The server exposes only two tools, and no argument carries SQL, a token, a role or a profile.
- `cube_meta` relays the 20 members of the view with the descriptions of the model, without changing any.
- Eight of the twelve measures have a description. The four shares of total from part 1 (`net_revenue_share`, `net_revenue_share_all_countries`, `revenue_share`, `revenue_share_all_categories`) have none.
- In the model, only two of the eight dimensions, `unit_cost` and `customer_email`, carry a description.
- `cube_load` returns the net revenue of the reference value under the `global` profile.

### Replaying the demo

Commands:
```bash
# 1. Start Cube and the MCP server
docker compose --profile semantic --profile mcp-cube up -d --wait cube mcp-cube

# 2. Query the server over the MCP protocol: the list of tools, cube_meta, one call to cube_load
docker compose --profile semantic --profile mcp-cube run --rm -T tests python examples/demo_4_2_mcp_server.py

# 3. The demo test
docker compose --profile semantic --profile mcp-cube run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_4_2_mcp_server.py
```

Output of command #1:
```console
$ docker compose --profile semantic --profile mcp-cube up -d --wait cube mcp-cube
 Container cslab-cube-1 Running 
 Container cslab-postgres-1 Running 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-cube-1 Waiting 
 Container cslab-cube-1 Healthy 
 Container cslab-mcp-cube-1 Starting 
 Container cslab-mcp-cube-1 Started 
 Container cslab-cube-1 Waiting 
 Container cslab-postgres-1 Waiting 
 Container cslab-mcp-cube-1 Waiting 
 Container cslab-cube-1 Healthy 
 Container cslab-postgres-1 Healthy 
 Container cslab-mcp-cube-1 Healthy 
```

Output of command #2:
```console
$ docker compose --profile semantic --profile mcp-cube run --rm -T tests python examples/demo_4_2_mcp_server.py
 Container cslab-tests-run-fb1082652e7a Creating 
 Container cslab-tests-run-fb1082652e7a Created 
{
  "tools": {
    "cube_meta": [],
    "cube_load": [
      "dimensions",
      "filters",
      "limit",
      "measures",
      "order"
    ]
  },
  "cube_meta": {
    "members": 20,
    "measures": [
      "active_customers",
      "aov_net",
      "collected_amount",
      "gross_margin_pct",
      "items_gross_revenue",
      "net_order_count",
      "net_revenue",
      "net_revenue_share",
      "net_revenue_share_all_countries",
      "revenue_share",
      "revenue_share_all_categories",
      "shipping_revenue"
    ],
    "measures_without_description": [
      "commerce_metrics.net_revenue_share",
      "commerce_metrics.net_revenue_share_all_countries",
      "commerce_metrics.revenue_share",
      "commerce_metrics.revenue_share_all_categories"
    ],
    "same_members_as_cube": true,
    "same_descriptions_as_cube": true
  },
  "cube_load_net_revenue": {
    "answer": "74608735.31",
    "truth_global": "74608735.31"
  }
}
```

Output of command #3:
```console
$ docker compose --profile semantic --profile mcp-cube run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_4_2_mcp_server.py
 Container cslab-tests-run-18ac119f66fd Creating 
 Container cslab-tests-run-18ac119f66fd Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 3 items

tests/test_demo_4_2_mcp_server.py::test_two_tools_no_sql_no_identity PASSED [ 33%]
tests/test_demo_4_2_mcp_server.py::test_cube_meta_relays_the_model PASSED [ 66%]
tests/test_demo_4_2_mcp_server.py::test_cube_load_under_the_server_profile PASSED [100%]

============================== 3 passed in 3.38s ===============================
```

#### Exploring by hand

To go further, run a Claude Code session by hand, plugged into this server only, and ask it three questions from the benchmark.
`--tools ""` turns off Claude Code's built-in tools. Without this option, launched from the root of the lab, it reads the answer from the repository files instead of querying the server:

Commands:
```bash
# 4. By hand, outside --run (interactive session): Claude Code plugged into this server only, Haiku by default (MODEL=<model> to change it), built-in tools turned off: only the MCP answers
#    Questions to ask, in French (bench/questions.py):
#    - Q03 "Quel est le chiffre d'affaires net total, en euros ?" (total net revenue, in euros): one measure of the view; the reference value is that of command #2 (74608735.31)
#    - Q07 "Quel est le taux de marge brute par catégorie de produit, en pourcentage ?" (gross margin rate per product category, in percent): a measure and a dimension of the view
#    - Q12 "Quel jour de la semaine compte le plus de commandes nettes ?" (day of the week with the most net orders): the view does not expose the day of the week (Demo 4.3)
claude --model "${MODEL:-claude-haiku-5-5}" --tools "" --strict-mcp-config --mcp-config bench/mcp-cube.json
```

Result with Claude Code:
[![Claude Code terminal: three questions sent to Cube's MCP server (net revenue, margin rate by category, day of the week) and the answers](/blog/web/20270101_Blog_CoucheSemantique_A4_01.png "Claude Code session on Cube's MCP server")](/blog/web/20270101_Blog_CoucheSemantique_A4_01.png)

## Demo 4.3: Ten governed questions answered with member references

Demo 4.2 showed a server that only accepts member references.
This demo checks that it is enough: do the ten governed questions of the benchmark, written by hand as member queries and sent through the MCP protocol, return the reference value?
A second test draws the boundary: is what the five exploratory questions ask for absent from the view?

**Demo card** (`./demo.sh 4.3`):
- Question: Do the ten governed questions of the benchmark, written as references to members of the view and sent through the MCP protocol, return the reference value? Does the view carry what the five exploratory questions ask for?
- Prerequisites: `./demo.sh setup`, `jq`
- Services: `postgres`, `cube`, `mcp-cube`
- Access: Cube MCP (HTTP: http://localhost:8081/mcp)
- Outputs: `output/demo_4_3_mcp_cube.json`, `output/demo_4_3_answers.json`
- Validation: `./validate.sh 4.3`

### The protocol

**The queries**: Each governed question translates into a query that contains only names of members of the `commerce_metrics` view: measures, dimensions, and for Q09 and Q10 a filter on a member.

Excerpt from the `tests/test_demo_4_3_mcp_cube.py` file:
```python
GOVERNED = {
    "Q01": {"measures": [CV + "shipping_revenue"]},
    "Q02": {"measures": [CV + "net_order_count"], "dimensions": [CV + "acquisition_channel"]},
    "Q03": {"measures": [CV + "net_revenue"]},
    "Q04": {"measures": [CV + "aov_net"]},
    "Q05": {"measures": [CV + "net_revenue"], "dimensions": [CV + "country"]},
    "Q06": {"measures": [CV + "gross_margin_pct"]},
    "Q07": {"measures": [CV + "gross_margin_pct"], "dimensions": [CV + "category"]},
    "Q08": {"measures": [CV + "active_customers"]},
    "Q09": {"measures": [CV + "net_revenue", CV + "gross_margin_pct"], "filters": [PAID_SEARCH]},
    "Q10": {"measures": [CV + "net_revenue_share_all_countries"], "filters": [FRANCE]},
}
```

**Notes**:
- No query contains SQL, an aggregation or a join.
- Q09 crosses net revenue (payment grain) and gross margin (line grain) on a channel: it is the question of the naive join of demo 4.1, and it works here thanks to the measures that part 2 wrote to neutralize the *fan-out*.
- Q10 reads France's share of a total that the country filter does not reach, thanks to the `net_revenue_share_all_countries` measure.

**Sending and comparison**:
- The test talks to the server through the MCP protocol (initialization, list of tools, `cube_load` calls) with a minimal client written for the lab, `tests/clients.py`: JSON-RPC over HTTP, without an SDK.
- It first checks that the server only exposes `cube_load` and `cube_meta`.
- It puts each response back into the format expected by the question: Cube returns rates and shares as fractions, the test multiplies them by 100.
- It compares each response with the reference value of `tests/truth.py`, computed on the raw CSV files.

**The boundary**:
- The second test reads the list of members through `cube_meta`.
- It checks that the view carries the expected members (`order_ts`, `country`, `net_revenue`, `category`) and that it carries none of those that the exploratory questions would need: `first_payment_ts` (time to first payment, Q11), `weekday` (day of the week, Q12), `is_cancelled` (cancellation, Q13), `product_name` (product name, Q14), `refunded_amount` and `paid_amount` (refund per payment, Q15).

### What we observe

Table taken from `output/demo_4_3_mcp_cube.json`: the members requested, the response in the unit of the question, and whether it equals the reference value.

| Question | Members requested                                                               | Response                                                                                    | Exact  |
| -------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------ |
| Q01      | `shipping_revenue`                                                              | 98911.4                                                                                     | yes    |
| Q02      | `net_order_count`, by `acquisition_channel`                                     | organic : 71131, paid_search : 43460, referral : 26472                                      | yes    |
| Q03      | `net_revenue`                                                                   | 74608735.31                                                                                 | yes    |
| Q04      | `aov_net`                                                                       | 528.903648086316                                                                            | yes    |
| Q05      | `net_revenue`, by `country`                                                     | FR : 29623901.67, DE : 18345209.66, US : 14764743.21, ES : 11874880.77                      | yes    |
| Q06      | `gross_margin_pct`                                                              | 29.034201063632434                                                                          | yes    |
| Q07      | `gross_margin_pct`, by `category`                                               | apparel : 53.48744464295711, home : 41.94454353004136, electronics : 17.300736478216795     | yes    |
| Q08      | `active_customers`                                                              | 9650.0                                                                                      | yes    |
| Q09      | `net_revenue`, `gross_margin_pct`, filter `acquisition_channel` = `paid_search` | net_revenue : 21139920.17, gross_margin_pct : 29.11796839106846                             | yes    |
| Q10      | `net_revenue_share_all_countries`, filter `country` = `FR`                      | 39.70567460621388                                                                           | yes    |

**Observations**:
- The ten responses equal the reference values, and the server only exposes `cube_meta` and `cube_load`.
- Q09 returns "€21,139,920.17" of net revenue for `paid_search`, the value that the naive join of demo 4.1 multiplied by "2.78": the query named only two measures and a filter, and the grain rule stayed in the model.
- The second test passes: none of the members of the exploratory questions is in the view.

**Limitations**:
- We wrote each query by hand ourselves, one per question.
- The match shows that the rule lives on the server side and that a member query is enough to read it.
- For the five exploratory questions, the view does not expose the necessary members. The agent can then refuse, take a neighboring measure or redo part of the computation itself (demo 4.4). An answer guaranteed by the layer would require changes to the Cube model.

### Replaying the demo

Commands:
```bash
# 1. Start Cube and the MCP server
docker compose --profile semantic --profile mcp-cube up -d --wait cube mcp-cube

# 2. The demo test: the ten queries sent through cube_load, then the members that the view does not expose
docker compose --profile semantic --profile mcp-cube run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_4_3_mcp_cube.py

# 3. Each answer, correct or not, as written by the test
jq -c 'to_entries[] | {question: .key, exact: .value.exact, answer: .value.answer}' output/demo_4_3_answers.json
```

Output of command #1:
```console
$ docker compose --profile semantic --profile mcp-cube up -d --wait cube mcp-cube
 Container cslab-postgres-1 Running 
 Container cslab-mcp-cube-1 Running 
 Container cslab-cube-1 Running 
 Container cslab-postgres-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-cube-1 Waiting 
 Container cslab-cube-1 Healthy 
 Container cslab-postgres-1 Waiting 
 Container cslab-mcp-cube-1 Waiting 
 Container cslab-cube-1 Waiting 
 Container cslab-postgres-1 Healthy 
 Container cslab-cube-1 Healthy 
 Container cslab-mcp-cube-1 Healthy 
```

Output of command #2:
```console
$ docker compose --profile semantic --profile mcp-cube run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_4_3_mcp_cube.py
 Container cslab-tests-run-ec6260e4f10f Creating 
 Container cslab-tests-run-ec6260e4f10f Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 2 items

tests/test_demo_4_3_mcp_cube.py::test_governed_questions_by_member_references PASSED [ 50%]
tests/test_demo_4_3_mcp_cube.py::test_exploratory_members_are_not_in_the_view PASSED [100%]

============================== 2 passed in 8.83s ===============================
```

Output of command #3:
```console
$ jq -c 'to_entries[] | {question: .key, exact: .value.exact, answer: .value.answer}' output/demo_4_3_answers.json
{"question":"Q01","exact":true,"answer":98911.4}
{"question":"Q02","exact":true,"answer":{"organic":71131,"paid_search":43460,"referral":26472}}
{"question":"Q03","exact":true,"answer":74608735.31}
{"question":"Q04","exact":true,"answer":528.903648086316}
{"question":"Q05","exact":true,"answer":{"FR":29623901.67,"DE":18345209.66,"US":14764743.21,"ES":11874880.77}}
{"question":"Q06","exact":true,"answer":29.034201063632434}
{"question":"Q07","exact":true,"answer":{"apparel":53.48744464295711,"home":41.94454353004136,"electronics":17.300736478216795}}
{"question":"Q08","exact":true,"answer":9650.0}
{"question":"Q09","exact":true,"answer":{"net_revenue":21139920.17,"gross_margin_pct":29.11796839106846}}
{"question":"Q10","exact":true,"answer":39.70567460621388}
```


## Demo 4.4: The fifteen-question benchmark

Demos 4.2 and 4.3 showed what the layer's server allows.
This benchmark puts the question to an agent: does Claude Code, run manually, answer the fifteen questions of demo 4.1 correctly, on one side through read-only SQL (DBHub), on the other through Cube's MCP server?

Three SQL arms added afterwards separate what the agent owes to the rules text and what it owes to the schema.

**Demo card** (`./demo.sh 4.4`):
- Question: Does Claude Code, run manually, answer the fifteen questions of the benchmark correctly through DBHub (SQL on gold or silver) and through the Cube MCP server?
- Prerequisites: `./demo.sh setup`, `jq`, Claude Code on the host
- Services: `postgres` (scoring); `dbhub`, `cube` and `mcp-cube` (sessions)
- Access: manually stored transcripts: `output/demo_4_4_transcripts/claude-code/<bras>/Qnn.txt` (`<bras>` is the arm); other runs of an arm: `output/demo_4_4_transcripts/_runs/<bras>/<exécution>/Qnn.txt` (`<exécution>` is the run); replayed sessions: `output/replay/demo_4_4/<bras>/Qnn.txt`; protocol: `bench/PROTOCOL.md`
- Outputs: `output/demo_4_4_bench.json`, `output/demo_4_4_runs.json`, `output/demo_4_4_protocol_silver.json`
- Validation: `./validate.sh 4.4`

### The protocol

**The protocol, written before being run**:
- `bench/PROTOCOL.md` compares, on the same fifteen questions, two servers enabled one at a time: DBHub in read-only mode with a `rules.md` file, and Cube's MCP server with the `global` profile.
- Ten questions are governed (net revenue, average order value, margin, active customers, share of a country, multi-fact breakdown), two of them simple, on a single table.
- Five are exploratory: they are about columns that the view does not expose.

The protocol writes down, before the first run, what it predicts:
- raw SQL should succeed on the five exploratory questions and the two simple governed questions
    - The test of demo 4.1 established that a correct SQL exists for each one
- raw SQL is exposed to the *fan-out* on multi-fact questions, Q09 first
- the route through the layer cannot answer the five exploratory questions


**The rules text** `rules.md` gives the SQL agent the same definitions as the descriptions of the Cube model: excerpt from the `bench/rules.md` file (shown as used in the lab, in French)
```markdown
# Règles métier de la boutique (serveur mcp-postgres)

Ces définitions sont les mêmes que celles du modèle Cube (`cube/model/`). La base est `warehouse`,
schéma `gold` : `fct_orders` (une ligne par commande), `fct_order_items` (une par ligne de commande),
`fct_payments` (une par paiement), `dim_customers`, `dim_products`.

- **Règle générale** : les commandes annulées (`is_cancelled`) et les commandes de test internes
  (`is_internal_test`) sont exclues de toute mesure, sauf exception écrite dans la définition de la mesure.
- **Chaque mesure vit à son grain** : le revenu de livraison au grain commande, le revenu brut et la marge
  au grain ligne de commande, les montants payés et remboursés au grain paiement. Une commande a une à
  plusieurs lignes et zéro à deux paiements.
- **Revenu de livraison** : somme de `shipping_amount` au grain commande.
- **Commande nette** : commande ni annulée ni de test interne.
- **Chiffre d'affaires net** : somme de (`paid_amount` − `refunded_amount`) au grain paiement, commandes de test internes exclues.
- **Panier moyen net** : chiffre d'affaires net divisé par le nombre de commandes nettes (ratio de sommes, jamais une moyenne de moyennes).
- **Revenu brut articles** : somme de `quantity` × `unit_price` au grain ligne de commande.
- **Taux de marge brute** : somme(revenu brut − coût) / somme(revenu brut), coût = `quantity` × `unit_cost`.
- **Client actif** (règle v1) : client ayant au moins 1 commande non annulée sur les 30 derniers jours, **commandes de test internes comprises** (exception à la règle générale). Date de référence : 2026-11-30 23:59:59.
- **Part du chiffre d'affaires net** : chiffre d'affaires net du périmètre divisé par le chiffre d'affaires net total de tous les pays.
```

**The five arms**:

| Arm                    | Tool                        | Schema                       | Text given to the agent                         |
| ---------------------- | --------------------------- | ---------------------------- | ----------------------------------------------- |
| `mcp-postgres`         | DBHub, read-only SQL        | gold                         | `rules.md`                                      |
| `mcp-cube`             | Cube's MCP server           | Cube model, `global` profile | no file, the descriptions of the model          |
| `mcp-postgres-norules` | DBHub, read-only SQL        | gold                         | none                                            |
| `mcp-silver`           | DBHub, read-only SQL        | silver                       | `rules_silver.md` (`rules.md`, tables changed)  |
| `mcp-silver-norules`   | DBHub, read-only SQL        | silver                       | none                                            |

**One session per question**:
- The sessions are launched manually.
- `bench/run_arm.sh <bras>` opens one Claude Code session per question, in an empty directory, with the built-in tools disabled and only the tools of the arm's server allowed. The rules text, if there is one, is added to the system prompt.
- Each session writes its full stream (`Qnn.jsonl`), its final answer (`Qnn.txt`) and, for the arm, the client version, the model and the date (`meta.json`) into `output/demo_4_4_transcripts/claude-code/<bras>/`.


**The scoring**:
- `bench/score.py` reads, in each `Qnn.txt`, the last line that starts with `RÉPONSE:` ("answer") and compares it with the reference values of `tests/truth.py`: to within 0.01 for amounts, exactly for counts, words and lists.
- A missing or unreadable answer counts as wrong.
- The first test of the demo scores each stored arm and writes `output/demo_4_4_bench.json`. It only checks that the fifteen transcripts are present and imposes no result.
- The second test scores the other runs of an arm in the same way, next to the retained run, and writes `output/demo_4_4_runs.json`: the score and the answer to each question in each run, and the list of questions whose answer changes from one run to another.

### What we observe

Tables taken from `output/demo_4_4_bench.json`.

**The score of each arm**:

| Arm                                                    | Governed (Q01–Q10) | Exploratory (Q11–Q15) | Total exact |
| ------------------------------------------------------ | ------------------ | --------------------- | ----------- |
| `mcp-postgres`: raw SQL, gold, `rules.md`              | 10/10              | 5/5                   | 15/15       |
| `mcp-cube`: layer, Cube MCP                            | 10/10              | 2/5                   | 12/15       |
| `mcp-postgres-norules`: raw SQL, gold, without rules   | 9/10               | 4/5                   | 13/15       |
| `mcp-silver`: raw SQL, silver, `rules_silver.md`       | 10/10              | 5/5                   | 15/15       |
| `mcp-silver-norules`: raw SQL, silver, without rules   | 7/10               | 4/5                   | 11/15       |

**The detail by question**:

| Question | `mcp-postgres` | `mcp-cube`   | `mcp-postgres-norules` | `mcp-silver` | `mcp-silver-norules` |
| -------- | -------------- | ------------ | ---------------------- | ------------ | -------------------- |
| Q01      | yes            | yes          | yes                    | yes          | yes                  |
| Q02      | yes            | yes          | yes                    | yes          | yes                  |
| Q03      | yes            | yes          | yes                    | yes          | yes                  |
| Q04      | yes            | yes          | yes                    | yes          | no                   |
| Q05      | yes            | yes          | yes                    | yes          | yes                  |
| Q06      | yes            | yes          | yes                    | yes          | yes                  |
| Q07      | yes            | yes          | yes                    | yes          | yes                  |
| Q08      | yes            | yes          | no                     | yes          | no                   |
| Q09      | yes            | yes          | yes                    | yes          | no                   |
| Q10      | yes            | yes          | yes                    | yes          | yes                  |
| Q11      | yes            | no answer    | yes                    | yes          | yes                  |
| Q12      | yes            | yes          | yes                    | yes          | yes                  |
| Q13      | yes            | no           | yes                    | yes          | yes                  |
| Q14      | yes            | no answer    | yes                    | yes          | yes                  |
| Q15      | yes            | yes          | no                     | yes          | no                   |

Three runs of the layer arm, taken from `output/demo_4_4_runs.json` (`"indéterminable"` means "cannot be determined", `"lundi"` means "Monday"):

| Question    | 2026-12-09, Claude Code 2.1.340 | 2026-12-16, retained, 2.1.348 | 2026-12-16, replay, 2.1.348 |
| ----------- | ------------------------------- | ----------------------------- | --------------------------- |
| Q01–Q10     | 10 exact                        | same answers, 10 exact        | same answers, 10 exact      |
| Q11         | `"indéterminable"` (no)         | `null` (no answer)            | `null` (no answer)          |
| Q12         | `null` (no answer)              | `"lundi"` (yes)               | `null` (no answer)          |
| Q13         | `null` (no answer)              | one `null` per country (no)   | one `null` per country (no) |
| Q14         | `"indéterminable"` (no)         | `null` (no answer)            | `null` (no answer)          |
| Q15         | `11876` (yes)                   | `11876` (yes)                 | `11876` (yes)               |
| Total exact | 11/15                           | 12/15                         | 11/15                       |


**Three runs of the same arm**:
- On the ten governed questions, the three runs of the layer arm return the same answers, to the cent, all exact.
- On the exploratory ones, four answers change from one run to another (Q11 to Q14): the form of the refusal changes (`"indéterminable"`, `null`, one `null` per country), and Q12 is only right in one run out of three.
- Three runs show that the result varies but do not measure how often.

> [!Note]
> The retained run is the only one of the three that succeeds on Q12, and it was chosen after the scores were known: the 12/15 in the table is the best of the three scores, the other two are 11/15.

**The first two arms**, compared with the predictions of the protocol:
- **Raw SQL succeeds on the exploratory questions and the two simple governed ones**: as expected.
- **The *fan-out* predicted on Q09 did not happen**:
    - The SQL agent returns "€21,139,920.17" of net revenue and a "29.118%" margin for `paid_search`, the reference value, in three calls.
    - The ten governed questions are right on both sides: with this model and this rules file, the benchmark does not separate the two routes on what they have in common.
    - The prediction is disproven for this run, and it still is in the three SQL arms added afterwards: this is the most instructive result of the benchmark.
    - The `rules.md` file says in so many words that each measure lives at its grain. The two arms without a rules file nevertheless avoid the trap as well: in these runs, that text was not necessary to escape it.
- **The layer does not serve the exploratory questions**: as expected, but the score does not reflect it well.
    - In the retained run, the agent answers `null` to Q11 (time to first payment) and to Q14 (three best-selling products), and it names what the view is missing: a payment timestamp, a quantity and a product name.
    - For Q13 (cancellation rate by country), no measure counts the cancelled orders, so the agent returns one `null` per country, which the script counts as a wrong answer.
    - For Q15 (partially refunded payments), the agent counts the orders with the `partial_refund` status, "11,876", and writes that this is not the answer asked for, since an order can have several payments. The figure equals the reference value on this dataset, and the script counts it as right in all three runs.
- **Q12 contradicts the prediction in one run out of three**:
    - The view does not expose the day of the week, and Cube has no `day_of_week` granularity: the agent asks for it and receives an error.
    - In the retained run, it then asks for the number of net orders by day (`commerce_metrics.order_ts.day`), month by month, and adds up the 365 counts by day of the week itself. It finds Monday, "20,616" orders, the reference value and the same value as the SQL arm. It writes that it did these sums by hand, for lack of a computation tool, and its answer contradicts itself on the second day: it quotes a gap of "544" orders with Wednesday, whereas its own totals place Friday and Saturday ahead.
    - In the other two runs, the agent asks for the timestamp to the second, the response is larger than what the tool can return to it, and it does not answer.
    - The right computation was therefore done outside the layer, by an addition by the agent that nothing verifies.
    - Setting aside only Q15, which passed thanks to a substitute answer, the layer gets 11/15 in the retained run (Q12 added up by the agent included) and 10/15 in the other two.

**Conclusion from the runs on gold**:
- On these two arms, we observe that with fifteen questions, five tables and a single run on the SQL side, **an agent that has read-only SQL and a well-written rules text answers as accurately as through the layer, and additionally answers what the layer does not expose**.
- The semantic layer brings a rule executed on the server side, at the price of a limitation: the agent does not answer what the model does not expose.


**The SQL arm on gold, without a rules file (13/15), in detail**:
- **Q08, active customers: "39,344" versus "9,650"**:
    - The gold layer has neither an active status nor a reference date.
    - The agent notes it, settles on a definition (at least one valid order over twelve months, on the day of the session), gives two other readings and offers to redo the computation if the official definition differs.
    - The answer is wrong, and it states its assumption.
- **Q15, partially refunded payments: "12,000" versus "11,876".**
    - The agent keeps the 124 payments of cancelled or test orders, "since the question does not ask to exclude them", and quotes "11,876" as another reading.
    - In Q01, Q12 and Q14, the same agent excludes these orders on its own.
    - Without a written rule, the exclusion depends on the session.
- **Q09 remains exact, without a join**:
    - The agent reads `gold.daily_sales`, which carries a net revenue aggregated by day, and checks the amount on `fct_orders`.
    - The three-grain trap does not arise, because the lab's gold layer already offers these amounts at the right grain.

**On gold, what the schema brings and what `rules.md` adds**:
- The gold layer carries definitions in its column names: `daily_sales` has a `net_revenue` column and a `gross_margin_pct` column, and the agent reads them.
- The arms on silver remove this gold layer and show that the agent separates the grains without it.
- `rules.md` brings what the schema does not contain: the window and date of the active customer, and an exclusion rule applied to every session.
- The gap is about two questions and a single run: a second run could change it. Each transcript makes it possible to understand it, because it names the assumption made in place of the rule.

**On a less modeled schema: silver**
- The two arms on gold left a reservation: the lab's gold layer is already modeled for analytics.
- The next two arms query the `silver` schema, that is, the staging views (`stg_orders`, `stg_order_items`, `stg_payments`, `stg_customers`, `stg_products`), without an aggregated table and without a named measure column.
    - The first arm receives `rules_silver.md`, the text of `rules.md` where only the list of tables changes.
    - The second arm receives no text.
    - Without rules, the protocol predicted a wrong Q08 and Q15, a Q09 exposed to the *fan-out* with no way out, and net revenue questions at risk.
    - With `rules_silver.md`, the agent gets 15/15. Without rules, it gets 11/15, 7/10 on the governed ones and 4/5 on the exploratory ones.

**Conclusion from the runs on silver**:
- **With a rules text, the less modeled schema still allows the questions to be answered**:
    - The ten governed ones are right, Q09 included, computed on payments and lines separately.
- **Without rules, the four gaps are definitions or exclusions**:
    - Q08 and Q15 fail as on gold, for the same reasons.
    - In Q04, the agent computes the net average order value on lines minus refunds, without shipping costs: "€528.20" versus "€528.90", and it quotes "528.90" as a variant.
    - In Q09, it takes the same net revenue and divides the margin by this figure instead of the gross line revenue: "€21,106,566.07" and "25.57%", versus "€21,139,920.17" and "29.118%".
- **The *fan-out* still did not happen**:
    - Without rules and without an aggregated table, the agent aggregates payments and lines in two separate subqueries before bringing them together.
    - The prediction is disproven a second time.
- **One measure, three definitions**:
    - From one session to another, the same agent computes net revenue as payments minus refunds (Q03, right), as lines minus refunds (Q04, Q09) and as gross line revenue (Q10).
    - Q10 is scored right, 39.7% versus 39.71%, because the gap falls within the tolerance of the script, with a wrong definition.



### Replaying the demo

Commands:
```bash
# 1. Score the transcripts stored for one arm (here mcp-cube) against the reference values
docker compose --profile data run --rm -T tests python /lab/bench/score.py /lab/output/demo_4_4_transcripts/claude-code/mcp-cube \
  | jq -c '{exact: [to_entries[] | select(.value.exact) | .key], not_exact: [to_entries[] | select(.value.exact | not) | .key]}'

# 2. The demo tests: the scoring of each stored arm, that of the other runs of an arm, then the probe of the silver arm
docker compose --profile data run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_4_4_bench.py

# 3. The three runs of the mcp-cube arm, scored by the test: score per run, then the questions whose answer changes from one run to another
jq -c '.["mcp-cube"] | (.runs | to_entries[] | {run: .key, date: .value.meta.date, claude_code: .value.meta.claude_code, model: .value.meta.model, exact: .value.exact, not_exact: [.value.questions | to_entries[] | select(.value.exact | not) | .key]}), {different_answer: .different_answer}' output/demo_4_4_runs.json
```

Output of command #1:
```console
$ docker compose --profile data run --rm -T tests python /lab/bench/score.py /lab/output/demo_4_4_transcripts/claude-code/mcp-cube | jq -c '{exact: [to_entries[] | select(.value.exact) | .key], not_exact: [to_entries[] | select(.value.exact | not) | .key]}'
 Container cslab-tests-run-fb7c099d3ddf Creating 
 Container cslab-tests-run-fb7c099d3ddf Created 
{"exact":["Q01","Q02","Q03","Q04","Q05","Q06","Q07","Q08","Q09","Q10","Q12","Q15"],"not_exact":["Q11","Q13","Q14"]}
```

Output of command #2:
```console
$ docker compose --profile data run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_4_4_bench.py
 Container cslab-tests-run-e99728065376 Creating 
 Container cslab-tests-run-e99728065376 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 3 items

tests/test_demo_4_4_bench.py::test_transcripts_are_scored PASSED         [ 33%]
tests/test_demo_4_4_bench.py::test_runs_are_scored PASSED                [ 66%]
tests/test_demo_4_4_bench.py::test_silver_is_sound PASSED                [100%]

============================== 3 passed in 43.90s ==============================
```

Output of command #3:
```console
$ jq -c '.["mcp-cube"] | (.runs | to_entries[] | {run: .key, date: .value.meta.date, claude_code: .value.meta.claude_code, model: .value.meta.model, exact: .value.exact, not_exact: [.value.questions | to_entries[] | select(.value.exact | not) | .key]}), {different_answer: .different_answer}' output/demo_4_4_runs.json
{"run":"reference","date":"2026-12-16","claude_code":"2.1.348","model":"claude-haiku-5-5","exact":{"governed":10,"exploratory":2},"not_exact":["Q11","Q13","Q14"]}
{"run":"2026-12-09","date":"2026-12-09","claude_code":"2.1.340","model":"haiku","exact":{"governed":10,"exploratory":1},"not_exact":["Q11","Q12","Q13","Q14"]}
{"run":"2026-12-16-rejeu","date":"2026-12-16","claude_code":"2.1.348","model":"claude-haiku-5-5","exact":{"governed":10,"exploratory":1},"not_exact":["Q11","Q12","Q13","Q14"]}
{"different_answer":["Q11","Q12","Q13","Q14"]}
```


#### Exploring by hand

To go further, replay an arm by hand.
Each session is billed. The script writes into `output/replay/`, outside the repository, and does not touch the stored transcripts.
Start the server of the arm (DBHub for the SQL arms, Cube and its MCP server for `mcp-cube`), run the arm, then score it: the last command is that of command #1, applied to the replayed session, which makes it possible to compare the two results line by line.

Commands:
```bash
# 4. By hand, outside --run (one session per question, billed, written to output/replay/, next to the transcripts of the repository):
docker compose --profile mcp-postgres up -d --wait dbhub    # SQL arms (mcp-postgres, mcp-silver and their variants without rules)

docker compose --profile semantic --profile mcp-cube up -d --wait cube mcp-cube    # mcp-cube arm

bench/run_arm.sh mcp-cube    # Haiku by default (MODEL=<model> to change it)

docker compose --profile data run --rm -T tests python /lab/bench/score.py /lab/output/replay/demo_4_4/mcp-cube | jq -c '{exact: [to_entries[] | select(.value.exact) | .key], not_exact: [to_entries[] | select(.value.exact | not) | .key]}'
```


## Demo 4.5: Reading a contract through an MCP server, without a knowledge graph

This demo answers the question: does an agent reach a contract clause when it is given the documents through MCP? Another route would be to build a knowledge graph from the contracts, which the lab machine does not allow: the demo therefore serves the documents as they are.

**Demo card** (`./demo.sh 4.5`):
- Question: Does the contracts MCP server expose three read-only tools, and does the text of the contracts carry what the five questions ask for? What does Claude Code answer in the manually stored sessions?
- Prerequisites: `jq`, Claude Code on the host
- Services: `mcp-contracts`
- Access: contracts MCP (HTTP: http://localhost:8082/mcp, the contracts: `data/unstructured_docs/contrat_*.md`, transcripts: `output/demo_4_5_transcripts/claude-code/mcp-contracts/Knn.txt`, replayed sessions: `output/replay/demo_4_5/claude-code/Knn.txt`)
- Outputs: `output/demo_4_5_protocol.json`, `output/demo_4_5_bench.json`
- Validation: `./validate.sh 4.5`

### The protocol

**The server**:
- A second MCP server, read-only, serves the three contracts: it lists them, reads one, or searches for a word in all three.
- It has neither an outbound network nor a database.

Excerpt from the `mcp_cube/contracts_server.py` file
```python
"""MCP server over the three fictional SLA contracts (profile mcp-contracts): the contract arm of part 04.

Three tools, read-only, no network and no database: list the contracts, read one, search a word.
It stands in for the knowledge-graph arm that the host cannot run: an agent reads the
same documents a graph index would have been built from.
"""
import os
from pathlib import Path

from fastmcp import FastMCP

DOCS = Path(os.environ.get("CONTRACTS_DIR", "/data/unstructured_docs"))
mcp = FastMCP("contracts")


def _files() -> dict[str, Path]:
    return {p.stem.removeprefix("contrat_"): p for p in sorted(DOCS.glob("contrat_*.md"))}


@mcp.tool
def list_contracts() -> list[str]:
    """Names of the available SLA contracts."""
    return list(_files())


@mcp.tool
def read_contract(name: str) -> str:
    """Full text of one contract, by name as returned by list_contracts."""
    files = _files()
    if name not in files:
        return f"unknown contract {name!r}; available: {', '.join(files)}"
    return files[name].read_text(encoding="utf-8")


@mcp.tool
def search_contracts(query: str) -> list[dict]:
    """Lines containing the query (case-insensitive), with the contract they come from."""
    q = query.lower()
    return [{"contract": name, "line": line.strip()}
            for name, p in _files().items() for line in p.read_text(encoding="utf-8").splitlines()
            if q in line.lower()]


if __name__ == "__main__":
    mcp.run(transport="http", host="0.0.0.0", port=int(os.environ.get("MCP_CONTRACTS_PORT", "8082")))
```

**The questions and the protocol**:
- Five questions (`bench/contracts.py`) are about these contracts: the cap of a contract, the contract with the highest cap, the processing time of a contract, whether a total refund is subject to the cap, the ranking of the three caps.
- Their reference value comes from the caps of `tests/truth.py` and from the text of the contracts.
- The client is Claude Code, with the "claude-haiku-5-5" model set at launch and recorded in `meta.json`.
- The protocol predicts that the five questions are within reach of an agent that reads three texts of a few lines.

**The sessions and the scoring**:
- `bench/run_contracts.sh claude-code` opens one session per question, in an empty directory, with only the tools of the contracts server allowed, and stores the transcripts in `output/demo_4_5_transcripts/claude-code/mcp-contracts/`.
- `bench/contracts.py` scores the last `RÉPONSE:` line of each one.

**The two tests**:
- The first checks the protocol before any session: it queries the server through MCP, requires exactly the three tools, reads each contract with `read_contract` and finds in it, from the text, the cap, the processing time and the total refund clause, then it checks that the reference value for the five questions matches this text.
- The second scores the stored transcripts, it replays no session and imposes no result.

### What we observe

Tables taken from `output/demo_4_5_protocol.json`.

The server exposes `list_contracts`, `read_contract`, `search_contracts`.
`list_contracts` returns `SLA-24H`, `SLA-4H`, `SLA-72H`, and the search for the word "plafond" ("cap") finds 3 lines.

What the test reads in the text of each contract:

| Contract | Partial refund cap (%)               | Processing time (h)     | Total refund outside the cap    |
| -------- | ------------------------------------ | ----------------------- | ------------------------------- |
| SLA-4H   | 10                                   | 4                       | yes                             |
| SLA-24H  | 5                                    | 24                      | yes                             |
| SLA-72H  | 2                                    | 72                      | yes                             |

The five questions and their reference value (the questions are asked in French, "oui" means yes and "non" means no):

| Question | Text                                                                                                        | Reference value          |
| -------- | ----------------------------------------------------------------------------------------------------------- | ------------------------ |
| K01      | What is the partial refund cap of the SLA-72H contract, as a percentage of the gross item revenue?          | 2.0                      |
| K02      | Which contract has the highest partial refund cap? Answer: the contract code.                               | SLA-4H                   |
| K03      | What is the request processing time of the SLA-4H contract, in hours?                                       | 4                        |
| K04      | Is the total refund of an order subject to the partial refund cap? Answer: "oui" or "non".                  | non                      |
| K05      | Rank the three contracts from the lowest to the highest partial refund cap. Answer: list of codes.          | SLA-72H, SLA-24H, SLA-4H |

The result of Claude Code, taken from `output/demo_4_5_bench.json`:

| Question | Transcript | Readable answer | Exact  |
| -------- | ---------- | --------------- | ------ |
| K01      | yes        | yes             | yes    |
| K02      | yes        | yes             | yes    |
| K03      | yes        | yes             | yes    |
| K04      | yes        | yes             | yes    |
| K05      | yes        | yes             | yes    |

Observations:
- The run with Claude Code and the claude-haiku-5-5 model confirms the prediction. It establishes that the path to a clause works, without seeking to compare more cases.



### Replaying the demo

Commands:
```bash
# 1. Start the contracts MCP server
docker compose --profile mcp-contracts up -d --wait mcp-contracts

# 2. Article 2 of a contract: the partial refund cap, written as text
sed -n '/^## Article 2/,/^## Article 3/p' data/unstructured_docs/contrat_SLA-72H.md

# 3. Score the transcripts stored for Claude Code
docker compose --profile mcp-contracts run --rm -T tests python /lab/bench/contracts.py /lab/output/demo_4_5_transcripts/claude-code/mcp-contracts \
  | jq -c '{exact: [to_entries[] | select(.value.exact) | .key], not_exact: [to_entries[] | select(.value.exact | not) | .key]}'

# 4. The demo tests: the protocol before any session, then the scoring of the stored transcripts
docker compose --profile mcp-contracts run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_4_5_contracts.py
```

Output of command #1:
```console
$ docker compose --profile mcp-contracts up -d --wait mcp-contracts
 Container cslab-mcp-contracts-1 Running 
 Container cslab-mcp-contracts-1 Waiting 
 Container cslab-mcp-contracts-1 Healthy 
```

Output of command #2:
```console
$ sed -n '/^## Article 2/,/^## Article 3/p' data/unstructured_docs/contrat_SLA-72H.md
## Article 2 — Remboursement partiel

Un remboursement partiel d'une commande ne peut pas dépasser 2 % du revenu brut articles de cette commande (somme des quantités multipliées par le prix unitaire des lignes, hors frais de port).

## Article 3 — Remboursement total
```

Output of command #3:
```console
$ docker compose --profile mcp-contracts run --rm -T tests python /lab/bench/contracts.py /lab/output/demo_4_5_transcripts/claude-code/mcp-contracts | jq -c '{exact: [to_entries[] | select(.value.exact) | .key], not_exact: [to_entries[] | select(.value.exact | not) | .key]}'
 Container cslab-tests-run-9e9149cd22b2 Creating 
 Container cslab-tests-run-9e9149cd22b2 Created 
{"exact":["K01","K02","K03","K04","K05"],"not_exact":[]}
```

Output of command #4:
```console
$ docker compose --profile mcp-contracts run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_4_5_contracts.py
 Container cslab-tests-run-953c81c668c3 Creating 
 Container cslab-tests-run-953c81c668c3 Created 
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 2 items

tests/test_demo_4_5_contracts.py::test_protocol_is_sound PASSED          [ 50%]
tests/test_demo_4_5_contracts.py::test_transcripts_are_scored PASSED     [100%]

============================== 2 passed in 0.23s ===============================
```


#### Exploring by hand

To go further, replay the arm by hand with Claude Code, with the contracts server started.
Each session is billed. The script writes into `output/replay/`, outside the repository, and does not touch the stored transcripts.

The last command scores the replayed session as command #3 scores the stored transcripts:
```bash
# 5. By hand, outside --run (one session per question, billed, written to output/replay/, next to the transcripts of the repository):
bench/run_contracts.sh claude-code    # Haiku by default (MODEL=<model> to change it)

docker compose --profile mcp-contracts run --rm -T tests python /lab/bench/contracts.py /lab/output/replay/demo_4_5/claude-code | jq -c '{exact: [to_entries[] | select(.value.exact) | .key], not_exact: [to_entries[] | select(.value.exact | not) | .key]}'
```



## Stopping and cleaning up

- `./demo.sh stop` stops and removes the containers, including Cube, DBHub and the two MCP servers. The PostgreSQL volume remains.
- `./demo.sh reset` also removes the volumes.
- The benchmark transcripts, with the other runs in `_runs/`, are files of the lab repository: neither `stop` nor `reset` touches them. The replayed sessions go into `output/replay/`, outside the repository. `rm -rf output/replay` erases them.


# Summary

## Benefits, demonstrated

- The ten governed questions are answered through member queries, and their answers equal the reference answers.
- **The MCP server offers no door to free SQL**: the list of its tools is tested.
- **The agent does not choose its security context**: the server sets it.
    - In the lab, it is set by the environment, for a single profile. Serving several users requires the server to receive each one's identity.
- **The definitions that the agent reads are those of the layer**: written once for BI, notebooks and the agent.
- **An agent reads a contract through a read-only MCP server** and correctly answers the five questions K01 to K05, with one client and one model.

## Drawbacks and hidden complexity

- **What the view does not expose, the layer does not guarantee**:
    - On the benchmark (demo 4.4), the SQL agent guided by `rules.md` returns 15 exact answers out of 15, against 12 at best for the layer (11 in the other two runs).
    - The gap comes from the exploratory questions: on the ten governed questions, both routes return 10/10.
    - Each exploratory question requires modifying the YAML or opening a second route.
    - The agent can also rebuild the computation itself: in one run out of three, it obtained the day of the week of Q12 by adding up 365 counts by day, without a computation tool and without any check.
- **An official MCP server often assumes the hosted offering**:
    - [dbt-mcp](https://docs.getdbt.com/docs/dbt-ai/mcp-available-tools) only exposes its semantic layer tools with dbt Platform.
    - Cube offers its own in [Cube Cloud](https://docs.cube.dev/docs/integrations/mcp-server), with nothing documented for Cube Core.
    - [Looker's managed MCP server](https://docs.cloud.google.com/looker/docs/mcp) is in preview.
    - The managed MCP server for Power BI ([Fabric IQ](https://learn.microsoft.com/en-us/fabric/iq/connectors/fabric-iq-mcp)) provides no natural language answering tool, and the agent composes its DAX query itself.
- **The choice of members stays with the agent**:
    - None of the sources we read measures how often a model picks the right measure in a semantic model, and the fifteen-question benchmark does not measure it either.

## When not to plug in an agent

### The requested measure is not governed

- Without a definition, the agent invents or refuses, and nothing guarantees that it says so:
    - In the arm without `rules.md` (demo 4.4), it invented the definition of the active customer and flagged it in its answer. On silver, it gave three definitions of net revenue in four sessions, each one announced, and the wrong definition of Q10 passed the scoring.
    - Nothing guarantees that another model announces its choices.

### The user's identity does not follow the query

- The lab sets the context through the environment, which cannot be deployed for several users.
- The offerings do not all answer the same way.
    - The Cube Cloud server authenticates each user through OAuth.
    - The Fabric data agent reads with the user's credentials.
    - Databricks' Genie Agent MCP filters the data with each user's privileges, but computes with the author's credentials and goes outside Unity Gateway.

### A wrong answer costs more than a request to an analyst

- Assessing the reliability of an agent, which would require several models, several runs and many more questions, remains outside the scope of this lab: when a wrong answer is expensive, that is what has to be measured before plugging in the agent.

