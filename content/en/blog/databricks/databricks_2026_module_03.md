---
Categories : ["Databricks"]
Tags : ["Databricks"]
series : ["Databricks 2026"]
series_order : 4
title : "Databricks 2026 : The essentials - Module 03 - Lakeflow"
date : 2027-01-16
draft : false
toc: true
---

We review the changes to Lakeflow, the [Databricks](https://www.databricks.com/) platform's offering for ingestion, transformation and orchestration, at the end of 2026. The module covers managed connectors and file ingestion, declarative pipelines, the Real-Time mode, and the orchestration of jobs and their observability.

<!--more-->
This module n°03 relies on a Premium workspace on AWS and offers Labs you can reproduce on your own.

_Note n°1: These articles do not aim to be exhaustive; they focus on what I find most interesting._
_Note n°2: The information reflects the state of the Databricks platform at the end of November 2026._


# Introduction

Lakeflow brings together ingestion, transformation and orchestration. The [product page](https://www.databricks.com/product/data-engineering) lists Lakeflow Connect, Spark Declarative Pipelines, Lakeflow Jobs and Lakeflow Designer, along with Genie Code and Genie ZeroOps. 

Three names have changed ([official documentation](https://docs.databricks.com/aws/en/resources/product-name-changes)):
- "Delta Live Tables" (DLT) is now "Lakeflow pipeline"
- `APPLY CHANGES` is now `AUTO CDC`
- "Databricks Workflows" is now "Lakeflow Jobs"

**As a reminder**: Spark Declarative Pipelines (SDP) comes directly from Delta Live Tables (DLT), the declarative ETL framework that Databricks first developed as a proprietary product, whose core was contributed to the open source Apache Spark project in 2025.
There is therefore some interoperability between Lakeflow pipelines and Apache Spark Declarative Pipelines ([official documentation](https://docs.databricks.com/aws/en/ldp/)), but it is far from complete *(to Lakeflow's advantage)*.

The module follows this plan:
- [**Ingestion**](#ingestion-lakeflow-connect-auto-loader-zerobus): managed connectors, Auto Loader and `COPY INTO`, Zerobus
- [**Declarative pipelines**](#declarative-pipelines-auto-cdc-materialized-views-streaming-tables-designer): AUTO CDC, materialized views and streaming tables, Lakeflow Designer
- [**Real-Time mode**](#real-time-processing-real-time-mode): stream processing, in Structured Streaming and in pipelines
- [**Orchestration and observability**](#orchestration-and-observability-lakeflow-jobs-event-log-system-tables): Lakeflow Jobs, event log and system tables

At the end of the article, an [appendix](#appendix-commands-by-section) gathers the Lab commands, queries and code, so they are easier to copy.

The key points of the module (status at the end of November 2026, examples run in November 2026):
- Lakeflow Connect has many connectors in Beta, and each moves to GA at its own pace. So check the status of your own source.
- Zerobus writes into a Delta table without a message bus. Delivery is "at-least-once", with possible duplicates, and the table schema never evolves on its own.
- With AUTO CDC, the order of changes comes from `SEQUENCE BY`. A badly chosen sequence column produces a wrong state, without any error.
- `import dlt` still works. The real migration task is the legacy publishing mode (virtual `LIVE` schema), because you cannot go back once you have left it.
- The Real-Time mode of Structured Streaming requires classic compute, and Delta is neither a source nor a sink there. On serverless, it only exists in Lakeflow pipelines.
- By default, only the run-as user of a pipeline can read its event log. The `system.lakeflow` system tables are usually up to date within an hour.

# Lab: module initialization

## The series SQL warehouse

_Required permissions: user allowed to modify the warehouse._

The module reuses the `dbxlab-wh` warehouse. Only its `module` tag changes: it becomes `m03`, so that the warehouse consumption is charged to this module. 
The `project` tag is kept.

Commands:
```bash
# 1. Define the tag to set
TAG_KEY="module"
TAG_VALUE="m03"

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

# 5. Update the warehouse tags
databricks warehouses edit "$WH_ID" -p dbxlab --json "$PAYLOAD"

# 6. Stop the warehouse
databricks warehouses stop "$WH_ID" -p dbxlab
```

## The module schema, landing volume and folders

Data files are dropped into a volume with `databricks fs cp`, which requires a path of the form `dbfs:/Volumes/…`. 
This module does not use the dataset from the previous modules: it looks at ingestion behaviors, and a few hand-written rows show them better than 10 million would.

SQL queries:
```sql
-- 7. Create the module schema
CREATE SCHEMA IF NOT EXISTS dbxlab.m03 COMMENT 'dbxlab - module m03';

-- 8. Create the landing volume for the files
CREATE VOLUME IF NOT EXISTS dbxlab.m03.landing COMMENT 'dbxlab - module m03 (landing files)';
```

Commands:
```bash
# 9. Create the module folder in the shared workspace
databricks workspace mkdirs /Workspace/Shared/dbxlab/m03 -p dbxlab

# 10. Create the local module folder and move into it
mkdir m03 && cd m03
```

## The service principal that writes with Zerobus

_Required permissions: workspace admin._

The Zerobus Lab writes with a service principal, `dbxlab-m03-writer`. We create it here with an OAuth secret valid for 5 days. Two identifiers refer to it:
- `applicationId` serves as the OAuth client ID, in the `SP_CLIENT_APP_ID` variable;
- `id` is its ID in the workspace, in the `SP_CLIENT_ID` variable, used to create the secret.

The permissions on the target table are granted in the Zerobus Lab. The `DBXLAB_*` variables are used there to build the token address and the access point address.

Retrieving the workspace information, then creating the service principal:
```bash
# 11. Get the workspace URL, ID and region (used by the Zerobus Lab)
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
export DBXLAB_WORKSPACE_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.workspace_id.value')
export DBXLAB_REGION=$(databricks metastores summary -p dbxlab -o json | jq -r '.region')

# 12. Create the dbxlab-m03-writer service principal and check its entitlements
databricks service-principals create --display-name dbxlab-m03-writer -p dbxlab -o json \
  | jq '{id, applicationId, displayName, entitlements}'
```

Output of command #12:
```console
$ databricks service-principals create --display-name dbxlab-m03-writer -p dbxlab -o json \
>   | jq '{id, applicationId, displayName, entitlements}'
{
  "id": "75577981574575",
  "applicationId": "bf1de7b6-7d62-469c-bb63-49c5cb465bb8",
  "displayName": "dbxlab-m03-writer",
  "entitlements": [
    {
      "value": "workspace-access"
    },
    {
      "value": "databricks-sql-access"
    }
  ]
}
```

> [!Note]
> If the `workspace-access` entitlement does not appear in the output, add it on the service principal's page, because Zerobus requires it.

Retrieving and checking the `applicationId`:
```bash
# 13. Get the applicationId (OAuth client ID)
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m03-writer'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 14. Check the applicationId
echo $SP_CLIENT_APP_ID
```

Output of command #14:
```console
$ echo $SP_CLIENT_APP_ID
bf1de7b6-7d62-469c-bb63-49c5cb465bb8
```

Retrieving and checking the ID in the workspace:
```bash
# 15. Get the service principal ID in the workspace
export SP_CLIENT_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m03-writer'" \
  -o json -p dbxlab | jq -r '.[0] | .id')

# 16. Check the ID
echo $SP_CLIENT_ID
```

Output of command #16:
```console
$ echo $SP_CLIENT_ID
75577981574575
```

Creating the secret, kept in `SP_CLIENT_SECRET`:
```bash
# 17. Create a secret valid for 5 days (432,000 seconds) and keep it in SP_CLIENT_SECRET
export SP_CLIENT_SECRET=$(databricks service-principal-secrets-proxy create "$SP_CLIENT_ID" --lifetime "432000s" -o json --profile dbxlab | jq -r '.secret')
```

## Generating the secret from the interface

_Required permissions: account admin._

Command #17 can be replaced by the interface. Steps:
1. Go to `Account > User management > Service principals`.
2. Click `dbxlab-m03-writer`.
3. Click the `Credentials & secrets` tab.
4. Click the `Generate secret` button.
5. Fill in the following fields:
    1. `Lifetime (days)`: `5`;
    2. `Scope`: `Other APIs`;
    3. `Add scope`: `all-apis`, with `Read + Write`.
6. Copy the generated secret (of the form `dose...7`) into the `SP_CLIENT_SECRET` variable.

# Ingestion: Lakeflow Connect, Auto Loader, Zerobus

## Overview

**Lakeflow Connect** groups several families of connectors, presented in the table below. The [official documentation](https://docs.databricks.com/aws/en/ingestion/lakeflow-connect/) gives no status per connector: "Lakeflow Connect connectors are in various release states". It also warns that Databricks "may discontinue or cease maintaining" a connector.

| Family | Examples | What runs |
| ----------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------- |
| CDC databases | MySQL, PostgreSQL, SQL Server | one pipeline and, depending on the connector, a continuous gateway |
| Query-based | any database reached through a connection | a serverless pipeline by default, which queries a cursor column, without CDC or gateway |
| SaaS | Salesforce, HubSpot, Workday, Jira… | a serverless pipeline that calls the vendor's APIs |
| Files | SharePoint, Google Drive | a pipeline |
| Streaming | RabbitMQ | a serverless pipeline |
| Community, custom | sources without a managed connector | depends on the connector |


**A query-based connector** follows a single cursor column, which must increase monotonically. After each successful run, it keeps the maximum cursor value and then reads the rows whose cursor exceeds it. Rows whose cursor is NULL are not ingested. 
There are three history modes: `SCD_TYPE_1` (default), `SCD_TYPE_2` and `APPEND_ONLY` ([official documentation](https://docs.databricks.com/aws/en/ingestion/lakeflow-connect/query-based-overview)).

**Auto Loader** is the `cloudFiles` Structured Streaming source. It processes each file only once. It lists the directory by default, but Databricks recommends file notification mode, with file events, for most workloads. 
It does not guarantee any order of file discovery or processing ([official documentation](https://docs.databricks.com/aws/en/ingestion/cloud-object-storage/auto-loader/)). 
`COPY INTO` remains the idempotent SQL route: a file that has already been loaded is not reloaded.

**Zerobus Ingest** (integrated into Databricks Lakeflow Connect) is a serverless, push-based streaming ingestion service that lets producer applications write events directly into Unity Catalog managed Delta tables ([official documentation](https://docs.databricks.com/aws/en/ingestion/zerobus-overview)). It removes the need to deploy an intermediate messaging bus (such as Apache Kafka or AWS Kinesis), a temporary storage area (landing zone) or a dedicated streaming job to retrieve files. 

The target table must exist before sending. Writing is done by a service principal with the `workspace-access` entitlement, `USE CATALOG`, `USE SCHEMA`, plus `MODIFY` and `SELECT` on the table. It works with an OAuth token valid for one hour, restricted to the `zerobuswrite` operation on this table ([official documentation](https://docs.databricks.com/aws/en/ingestion/zerobus-ingest)).

A record is durable in about 150 ms and visible in the table in about 5 s. Delivery is "at-least-once" (at least once), provided the protocol returns a durability acknowledgment and the client resends what was not acknowledged. The default quotas are 100 MB/s per gRPC stream, measured with 1 KB messages, and 10 GB/s per table ([official documentation](https://docs.databricks.com/aws/en/ingestion/zerobus-limits)).

**Use case.** A retailer loads its CRM every night. It also receives files from partners and in-store sensor readings.
- **Pros**: the SaaS connector avoids writing CRM ingestion code, Auto Loader absorbs the files, and Zerobus receives the sensor readings without a Kafka cluster. Everything stays under the same governance and on the same bill.
- **Cons**: a connector in Beta can disappear, and a database connector may require a gateway to monitor. Zerobus requires deduplication and a supported region. The "no ingestion code" promise holds for the setup phase. Execution cost and full refreshes only show up in use.

## Points of attention

**The gateway shifts the cost.** For SQL Server, the ingestion pipeline is serverless, but the gateway runs on classic compute. 
It runs continuously, and each pipeline has its own. A type change or a column rename forces a full refresh of the table ([official documentation](https://docs.databricks.com/aws/en/ingestion/lakeflow-connect/sql-server-limits)).


**SaaS shifts the complexity to operations.** By default, the Salesforce connector re-reads formula fields as a full snapshot. It truncates NUMBER and CURRENCY fields to 15 digits before the decimal point, versus 18 in Salesforce. It also misses a deletion if the record is purged from the recycle bin before the next run, and only a full refresh catches it up ([official documentation](https://docs.databricks.com/aws/en/ingestion/lakeflow-connect/salesforce-limits)).

**Zerobus requires deduplication.** At-least-once means duplicates are possible with each resend by the client. The target table therefore carries a deduplication key, handled downstream. "No message bus" also means no replay by offset: to replay an hour of messages, you must re-read the Delta table. Data that the service could not write to the table is deleted after 28 days, with no recourse ([official documentation](https://docs.databricks.com/aws/en/ingestion/zerobus-limits)). 


## Lab

### A query-based connector on an external database

**Approach**: a PostgreSQL connection and a foreign catalog expose a public external database. A query-based pipeline, created in the interface, then copies one of its tables into `dbxlab.m03`, using the `timestamp` column as the cursor. Two counts compare the source and the copy.

RNAcentral (EMBL-EBI) publishes a public PostgreSQL database, `pfmegrnargs`, with a shared read-only account. The host and credentials are on its page ([RNAcentral PostgreSQL database](https://docs.rnacentral.org/database)).

The connection, the foreign catalog and the list of its schemas (replace `<host>`, `<user>` and `<password>` with the values from the RNAcentral page):
```sql
-- 1. Create the connection to RNAcentral
CREATE CONNECTION dbxlab_m03_rnacentral TYPE postgresql
OPTIONS (host '<host>', port '5432', user '<user>', password '<password>');

-- 2. Create the foreign catalog on the pfmegrnargs database
CREATE FOREIGN CATALOG dbxlab_m03_rnacentral USING CONNECTION dbxlab_m03_rnacentral
OPTIONS (database 'pfmegrnargs');

-- 3. List the schemas of the foreign catalog
SHOW SCHEMAS IN dbxlab_m03_rnacentral;
```

Output of query #3:

| databaseName       |
| ------------------ |
| database           |
| expunge            |
| information_schema |
| pg_catalog         |
| public             |
| rnacen             |

The list of tables in the `rnacen` schema:
```sql
-- 4. List the tables in the rnacen schema
SHOW TABLES IN dbxlab_m03_rnacentral.rnacen;
```

Output of query #4:

| database | tableName                            | isTemporary |
| -------- | ------------------------------------ | ----------- |
| rnacen   | ontology_terms                       | false       |
| rnacen   | xref_p59                             | false       |
| rnacen   | xref_p59_deleted                     | false       |

The description of the `xref_p59` table:
```sql
-- 5. Describe the xref_p59 table
DESCRIBE TABLE dbxlab_m03_rnacentral.rnacen.xref_p59;
```

Output of query #5:

| col_name  | data_type    | comment |
| --------- | ------------ | ------- |
| dbid      | smallint     | null    |
| created   | int          | null    |
| last      | int          | null    |
| urs       | varchar(26)  | null    |
| version_i | int          | null    |
| deleted   | char(1)      | null    |
| timestamp | timestamp    | null    |
| userstamp | varchar(20)  | null    |
| ac        | varchar(300) | null    |
| version   | int          | null    |
| taxid     | bigint       | null    |
| id        | bigint       | null    |
| urs_taxid | string       | null    |

Counting the rows of the `xref_p59` table:
```sql
-- 6. Count the rows of the xref_p59 table
SELECT count(*) FROM dbxlab_m03_rnacentral.rnacen.xref_p59;
```

Output of query #6:

| count(1) |
| -------- |
| 2800521  |

#### Creating the query-based pipeline in the interface

Steps:
1. Go to the workspace home page.
2. Click the `Data Ingestion` menu.
3. Click `Databricks connectors > Foreign Catalog (Databricks)`.
4. `Connection`: select `dbxlab_m03_rnacentral`, then click `Next`.
5. In `Ingestion setup`, fill in the following fields, then click `Create pipeline and continue`:
    1. `Query based capture`;
    2. `Pipeline name`: `dbxlab_m03_rnacentral_pipeline`;
    3. `Event log location`: `dbxlab.m03`;
    4. `Compute type`: `serverless`.
6. In `Source`, select `dbxlab_m03_rnacentral > rnacen > xref_p59`, fill in the following fields, then click `Next`:
    1. `Settings > Cursor column`: `timestamp`;
    2. `Settings > Primary key(s)`: `id`.
7. `Destination > Destination table name`: `dbxlab.m03.xref_p59`, then click `Next`.
8. In `Schedules and notifications`, fill in the following fields:
    1. `Schedules`: `Every 6 hours`;
    2. `Notifications > Email recipient`: your email address, with `Fatal failure` checked.
9. Click `Save and run pipeline`.

#### Checking the ingestion

After the pipeline runs, the source and the destination are compared. The source also counts its rows whose cursor is NULL, since the connector does not ingest them.

Counting the source rows, including those whose cursor is NULL:
```sql
-- 7. Count the rows of the source table rnacen.xref_p59, and those whose cursor is NULL
SELECT count(*) AS source_total, count_if(timestamp IS NULL) AS source_curseur_null
FROM dbxlab_m03_rnacentral.rnacen.xref_p59;
```

Output of query #7:

| source_total | source_curseur_null |
| ------------ | ------------------- |
| 2800521      | 0                   |

Counting the rows of the destination table:
```sql
-- 8. Count the rows of the destination table m03.xref_p59
SELECT count(*) AS destination_total FROM dbxlab.m03.xref_p59;
```

Output of query #8:

| destination_total |
| ----------------- |
| 2800521           |

Reading the result:
- **The copy is complete**: the source and the destination each count 2,800,521 rows.
- **No rows discarded**: no row in the source has a NULL cursor, so the connector had nothing to skip.
- **The source did not change**: the total is the same before (#6) and after (#7) the pipeline run.

### Two passes, each file read once

**Approach**: two JSON files (three rows) are dropped into the volume, and an Auto Loader stream triggered with `availableNow` loads them into a table. A third file, with a new field, is then dropped: the same stream, restarted, reads only that file. The `rescue` mode freezes the schema: the new field must go into the `_rescued_data` column. Finally, the same stream with a `processingTime` trigger is rejected by the serverless notebook.

#### The landing files

They are also used by the following Labs. They are written by hand, with deliberate edge cases: a negative amount, a non-numeric value and an unexpected tag.

Commands:
```bash
# 9. Move into the local module folder (not needed if you are already there)
cd m03

# 10. Create the test files (events-3.json adds a new field, humidity)
printf 'order_id,city,amount\n1,Lyon,40\n2,Nantes,-5\n3,Paris,12\n' > orders-1.csv
printf 'order_id,city,amount\n4,Lille,7\n5,Lyon,30\n' > orders-2.csv
printf '{"device":"d1","temp":21.5}\n{"device":"d2","temp":19.0}\n' > events-1.json
printf '{"device":"d1","temp":22.0}\n' > events-2.json
printf '{"device":"d3","temp":18.5,"humidity":40}\n' > events-3.json
cat > orders.xml <<'EOF'
<orders>
  <order><id>1</id><amount>40</amount></order>
  <order><id>2</id><amount>abc</amount></order>
  <order><id>3</id><amount>12</amount><extra>unexpected</extra></order>
</orders>
EOF

# 11. Create the volume subfolders and copy the files into them
databricks fs mkdir dbfs:/Volumes/dbxlab/m03/landing/orders -p dbxlab
databricks fs cp orders-1.csv dbfs:/Volumes/dbxlab/m03/landing/orders/orders-1.csv -p dbxlab
databricks fs mkdir dbfs:/Volumes/dbxlab/m03/landing/events -p dbxlab
databricks fs cp events-1.json dbfs:/Volumes/dbxlab/m03/landing/events/events-1.json -p dbxlab
databricks fs cp events-2.json dbfs:/Volumes/dbxlab/m03/landing/events/events-2.json -p dbxlab
databricks fs mkdir dbfs:/Volumes/dbxlab/m03/landing/xml -p dbxlab
databricks fs cp orders.xml dbfs:/Volumes/dbxlab/m03/landing/xml/orders.xml -p dbxlab

# 12. List the contents of the volume
databricks fs ls dbfs:/Volumes/dbxlab/m03/landing/ -l -p dbxlab
```

Output of command #12:
```console
$ databricks fs ls dbfs:/Volumes/dbxlab/m03/landing/ -l -p dbxlab
DIRECTORY 0 1970-01-01T01:00:00Z events
DIRECTORY 0 1970-01-01T01:00:00Z orders
DIRECTORY 0 1970-01-01T01:00:00Z xml
```

If something goes wrong, delete the subfolders before rerunning commands #11 and #12.

Commands:
```bash
# 13. Delete the volume subfolders (only to start over)
databricks fs rm dbfs:/Volumes/dbxlab/m03/landing/orders --recursive -p dbxlab
databricks fs rm dbfs:/Volumes/dbxlab/m03/landing/events --recursive -p dbxlab
databricks fs rm dbfs:/Volumes/dbxlab/m03/landing/xml --recursive -p dbxlab
```

#### Two passes of the same stream

The Python code to run in a serverless notebook:
```python
# 14. Load the JSON files from the events folder with Auto Loader, then read the table
q = (spark.readStream.format("cloudFiles")
      # Source file format
      .option("cloudFiles.format", "json")
      # Location of the inferred schema
      .option("cloudFiles.schemaLocation", "/Volumes/dbxlab/m03/landing/_schema/events")
      # Never evolve the schema: new fields go into _rescued_data
      .option("cloudFiles.schemaEvolutionMode", "rescue")
      .load("/Volumes/dbxlab/m03/landing/events/")
      .writeStream
      # Checkpoint location, which keeps the list of files already read
      .option("checkpointLocation", "/Volumes/dbxlab/m03/landing/_checkpoint/events")
      # Process the files present, then stop
      .trigger(availableNow=True)
      .toTable("dbxlab.m03.events_al"))
q.awaitTermination()

display(spark.sql("SELECT * FROM dbxlab.m03.events_al"))
```

Output of the run (first pass):

| device | temp | _rescued_data |
| ------ | ---- | ------------- |
| d1     | 21.5 | null          |
| d2     | 19.0 | null          |
| d1     | 22.0 | null          |

Then drop `events-3.json`, then rerun cell #14.

The command:
```bash
# 15. Drop the events-3.json file
databricks fs cp events-3.json dbfs:/Volumes/dbxlab/m03/landing/events/events-3.json -p dbxlab
```

Output of the run (second pass):

| device | temp | _rescued_data                                                                   |
| ------ | ---- | ------------------------------------------------------------------------------- |
| d3     | 18.5 | {"humidity":40,"_file_path":"/Volumes/dbxlab/m03/landing/events/events-3.json"} |
| d1     | 21.5 | null                                                                            |
| d2     | 19.0 | null                                                                            |
| d1     | 22.0 | null                                                                            |

#### The trigger rejected by serverless

The Python code to run in the same notebook:
```python
# 16. The same stream, with a processingTime trigger (rejection expected on serverless)
(spark.readStream.format("cloudFiles")
  .option("cloudFiles.format", "json")
  .option("cloudFiles.schemaLocation", "/Volumes/dbxlab/m03/landing/_schema/events_pt")
  .load("/Volumes/dbxlab/m03/landing/events/")
  .writeStream
  .option("checkpointLocation", "/Volumes/dbxlab/m03/landing/_checkpoint/events_pt")
  .trigger(processingTime="10 seconds")
  .toTable("dbxlab.m03.events_pt"))
```

Output of the run:
```text
[INFINITE_STREAMING_TRIGGER_NOT_SUPPORTED] Trigger type ProcessingTime is not supported for this cluster type.
Use a different trigger type e.g. AvailableNow, Once. SQLSTATE: 0A000
```

Reading the result:
- **Each file read once**: the table goes from 3 to 4 rows. The second pass only read `events-3.json`: the rows from the first pass are not duplicated, because the checkpoint keeps the list of files already processed.
- **The new field**: in `rescue` mode, the schema does not change and the stream does not stop. The `humidity` field is stored in `_rescued_data`, as JSON, along with the path of the original file.
- **The rejected trigger**: "In serverless notebooks and jobs, only `Trigger.AvailableNow()` and `Trigger.Once()` are supported".

### XML without a library, and idempotent `COPY INTO`

**Approach**: the `orders.xml` file, dropped in the previous Lab, is read by `read_files` with the native XML format, first with and then without the `rowTag` option. It is then loaded twice in a row by `COPY INTO` into a table created without columns.

Reading the XML file with the `rowTag` option:
```sql
-- 17. Read the XML file with the rowTag option (one row per order tag)
SELECT * FROM read_files('/Volumes/dbxlab/m03/landing/xml/', format => 'xml', rowTag => 'order');
```

Output of query #17:

| amount | extra      | id  | _rescued_data |
| ------ | ---------- | --- | ------------- |
| 40     | null       | 1   | null          |
| abc    | null       | 2   | null          |
| 12     | unexpected | 3   | null          |

The same read, without the `rowTag` option:
```sql
-- 18. Read the XML file without the rowTag option (rejection expected)
SELECT * FROM read_files('/Volumes/dbxlab/m03/landing/xml/', format => 'xml');
```

Output of query #18:
```text
[XML_ROW_TAG_MISSING] `rowTag` option is required for reading/writing files in XML format. SQLSTATE: 42KDF
```

Creating the table without columns, then its first load:
```sql
-- 19. Create the orders_xml table without columns: its schema will come from the load
CREATE TABLE IF NOT EXISTS dbxlab.m03.orders_xml;

-- 20. Load the XML file into the orders_xml table, letting its schema evolve
COPY INTO dbxlab.m03.orders_xml
FROM '/Volumes/dbxlab/m03/landing/xml/'
FILEFORMAT = XML
FORMAT_OPTIONS ('rowTag' = 'order', 'mergeSchema' = 'true')
COPY_OPTIONS ('mergeSchema' = 'true');
```

Output of query #20:

| num_affected_rows | num_inserted_rows | num_skipped_corrupt_files |
| ----------------- | ----------------- | ------------------------- |
| 3                 | 3                 | 0                         |

The second load:
```sql
-- 21. Rerun the same load (nothing is loaded)
COPY INTO dbxlab.m03.orders_xml
FROM '/Volumes/dbxlab/m03/landing/xml/'
FILEFORMAT = XML
FORMAT_OPTIONS ('rowTag' = 'order', 'mergeSchema' = 'true')
COPY_OPTIONS ('mergeSchema' = 'true');
```

Output of query #21:

| num_affected_rows | num_inserted_rows | num_skipped_corrupt_files |
| ----------------- | ----------------- | ------------------------- |
| 0                 | 0                 | 0                         |

Counting the rows of the table:
```sql
-- 22. Count the rows after both loads
SELECT count(*) FROM dbxlab.m03.orders_xml;
```

Output of query #22:

| count(1) | 
| -------- |
| 3        |

Reading the result:
- **XML without a library**: `read_files` reads the file without an external library. Each `order` tag becomes a row, and the unexpected `extra` tag becomes a column. The value `abc` is read as is: `amount` does not contain only numbers, and `_rescued_data` stays empty.
- **`rowTag` required**: without this option, the read is rejected (`XML_ROW_TAG_MISSING`).
- **Idempotent `COPY INTO`**: the first load inserts 3 rows, the second 0, and the table still counts 3. A file already loaded is skipped in subsequent runs.
- **Table without columns**: a table created without a schema serves as a receptacle, and `COPY INTO` infers its schema at load time thanks to `mergeSchema`.

### Pushing two measurements over HTTP

**Approach**: the target table is created first, because Zerobus does not create it. The `dbxlab-m03-writer` service principal, created during module initialization, receives the required permissions. It then requests a token restricted to Zerobus writes, then sends two measurements through the REST API. Finally, a SQL query checks that they arrived in the table.

The token is requested with three permissions:
- `USE CATALOG` on the catalog
- `USE SCHEMA` on the schema
- `SELECT` and `MODIFY` on the table, with the `zerobuswrite` operation

Commands (if the `SP_CLIENT_APP_ID` variable is no longer set in your terminal):
```bash
# 23. Get the service principal's applicationId
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m03-writer'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 24. Check the applicationId
echo $SP_CLIENT_APP_ID
```

SQL queries (replace `<application-id>` with the value of the `SP_CLIENT_APP_ID` variable):
```sql
-- 25. Create the sensor table
CREATE TABLE dbxlab.m03.sensor (device STRING, temp DOUBLE, ts BIGINT);

-- 26. Grant the service principal the permission to use the catalog
GRANT USE CATALOG ON CATALOG dbxlab TO `<application-id>`;

-- 27. Grant the service principal the permission to use the schema
GRANT USE SCHEMA ON SCHEMA dbxlab.m03 TO `<application-id>`;

-- 28. Grant the service principal read and write access on the table
GRANT SELECT, MODIFY ON TABLE dbxlab.m03.sensor TO `<application-id>`;
```

Requesting the token restricted to Zerobus, then checking its length:
```bash
# 29. Move into the local module folder (not needed if you are already there)
cd m03

# 30. Describe the permissions requested for Zerobus writes
AUTHZ='[
 {"type":"unity_catalog_privileges","privileges":["USE CATALOG"],"object_type":"CATALOG","object_full_path":"dbxlab"},
 {"type":"unity_catalog_privileges","privileges":["USE SCHEMA"],"object_type":"SCHEMA","object_full_path":"dbxlab.m03"},
 {"type":"unity_catalog_privileges","privileges":["SELECT","MODIFY"],"object_type":"TABLE",
  "object_full_path":"dbxlab.m03.sensor","operations":["zerobuswrite"]}
]'

# 31. Request the service principal's token (valid for one hour, never displayed)
export ZB_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
  -d grant_type=client_credentials \
  -d scope=all-apis \
  -d resource="api://databricks/workspaces/$DBXLAB_WORKSPACE_ID/zerobusDirectWriteApi" \
  --data-urlencode authorization_details="$AUTHZ" | jq -r .access_token)

# 32. Check that the token is not empty (a failure gives null, that is 4 characters)
echo "token length: ${#ZB_TOKEN}"
```

Output of command #32:
```console
$ echo "token length: ${#ZB_TOKEN}"
token length: 3451
```

Building the access point address, then recording the send time:
```bash
# 33. Build the Zerobus access point address
export ZEROBUS_ENDPOINT="https://$DBXLAB_WORKSPACE_ID.zerobus.$DBXLAB_REGION.cloud.databricks.com"

# 34. Note the send time, in milliseconds
NOW=$(date -u +%s%3N); echo "sent at $NOW"
```

Output of command #34:
```console
$ NOW=$(date -u +%s%3N); echo "sent at $NOW"
sent at 1795598084147
```

Sending the two measurements:
```bash
# 35. Send two measurements to the Zerobus access point (expected response: {} and HTTP 200)
curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
  -d "[{\"device\":\"d1\",\"temp\":21.5,\"ts\":$NOW},{\"device\":\"d2\",\"temp\":19.0,\"ts\":$NOW}]"
```

Output of command #35:
```console
$ curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
>   -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
>   -d "[{\"device\":\"d1\",\"temp\":21.5,\"ts\":$NOW},{\"device\":\"d2\",\"temp\":19.0,\"ts\":$NOW}]"
{}
HTTP 200
```

The SQL query:
```sql
-- 36. Count the rows received, and compare the send time with the query time
SELECT count(*) AS n, max(ts) AS last_ts, unix_millis(current_timestamp()) AS now_ms FROM dbxlab.m03.sensor;
```

Output of query #36:

| n   | last_ts       | now_ms        |
| --- | ------------- | ------------- |
| 2   | 1795598084147 | 1795598177023 |

Reading the result:
- **The send**: the access point answers with an empty JSON and HTTP code 200, as the documentation announces.
- **The arrival**: both measurements are in the table, without a cluster or pipeline.
- **The delay**: the query ran about 93 s after the send (`now_ms` − `last_ts`). This figure only gives an upper bound on the visibility delay, which the documentation estimates at about 5 s.

### The schema does not change

**Approach**: two non-compliant records are sent to the `sensor` table. The first carries a `humidity` field absent from the table, the second a non-numeric value in the `temp` column.

By default, Zerobus "rejects records with fields that don't match the target table's schema". A rescue column can collect these fields instead of losing them. Zerobus never changes the table's schema.

Sending a measurement with a field absent from the table:
```bash
# 37. Send a measurement with a field absent from the table (rejection expected)
curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
  -d '[{"device":"d3","temp":20.0,"ts":1,"humidity":40}]'
```

Output of command #37:
```console
$ curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
>   -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
>   -d '[{"device":"d3","temp":20.0,"ts":1,"humidity":40}]'
{"error_code":"INVALID_PARAMETER_VALUE","message":"Record decoder/encoder error: unrecognized field name 'humidity' at line 1 column 44. Error Code: 4044, Error State: 3."}
HTTP 400
```

Sending a measurement with a non-numeric value:
```bash
# 38. Send a measurement with a non-numeric value in the temp column (note the response)
curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
  -d '[{"device":"d4","temp":"chaud","ts":2}]'
```

Output of command #38:
```console
$ curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
>   -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
>   -d '[{"device":"d4","temp":"chaud","ts":2}]'
{"error_code":"INVALID_PARAMETER_VALUE","message":"Record decoder/encoder error: invalid float literal at line 1 column 29. Error Code: 4044, Error State: 3."}
HTTP 400
```

Reading the result:
- **The unknown field**: the send is rejected (HTTP 400, `INVALID_PARAMETER_VALUE`), and the message names the `humidity` field.
- **The wrong type**: the send is rejected in the same way. The message states that the value is not a valid decimal number (`invalid float literal`).
- **The table**: `SELECT count(*) FROM dbxlab.m03.sensor` still returns 2. Neither of the two measurements was written.
- **Evolving the schema**: the table must be modified before the producers. The column is added with an `ALTER TABLE`, then the producers send the new field.

# Declarative pipelines: AUTO CDC, materialized views, streaming tables, Designer

## Overview

**Declare rather than orchestrate.** A declarative pipeline describes tables and the flows that feed them. The engine infers the execution order, manages checkpoints (recovery points) and restarts, and applies data quality rules (expectations). 
Two objects carry most of the weight:
- the **streaming table** only processes what has arrived since the last run
- the **materialized view** stores the result of a query and refreshes it, incrementally when possible

**AUTO CDC** applies a stream of changes to a target table, without a hand-written `MERGE`. `SEQUENCE BY` sets the order of changes, whatever the order of arrival. 
In SCD 1, an update that arrives after a more recent update to the same key is ignored. 
In SCD 2, each version carries the `__START_AT` and `__END_AT` columns, and `__END_AT` is NULL for the current version.

**A standalone streaming table**, created in Databricks SQL outside any pipeline, relies on a serverless pipeline created and managed for it. Its refresh "only evaluates new rows that have arrived after the last update" ([official documentation](https://docs.databricks.com/aws/en/ldp/dbsql/streaming)). It accepts expectations, but the `Data quality` tab of the pipeline is not available: their metrics are read in the event log ([official documentation](https://docs.databricks.com/aws/en/ldp/expectations)).

**Check before you create.** `EXPLAIN CREATE MATERIALIZED VIEW` shows, before the view is created, whether its refresh can be incremental: this is the `Incremental Update Eligibility` section. A `LIMIT` makes it impossible (`OPERATOR_NOT_INCREMENTALIZABLE`). 
The command requires Runtime 17.3 or later. An eligible view is not refreshed incrementally for all that: with the `AUTO` policy, the default, the cost model may choose a full recompute.

**Lakeflow Designer** is a no-code, visual data preparation tool, "backed by production-ready code and fully governed by Unity Catalog". The generated code is visible. Moving to production goes through Git, jobs and Declarative Automation Bundles ([official documentation](https://docs.databricks.com/aws/en/designer/)).

## Points of attention

**One table, one pipeline.** A dataset can only be defined once: a single operation, across all pipelines, can feed it. 
Only a streaming table fed by append flows receives multiple sources. 
A pipeline has at most 1,000 datasets, but an update can run out of memory before reaching that limit. 
`pivot()` is not supported, and time travel only applies to streaming tables. 
If the run-as identity is a group, it must be an account group assigned to the workspace: neither a workspace-local group, nor `admins`, `users` or `account users` ([official documentation](https://docs.databricks.com/aws/en/ldp/limitations)).

**Deletions have a lifespan.** With AUTO CDC, a deleted row stays in the table for two days by default, as a tombstone (deletion marker). Set the `pipelines.cdc.tombstoneGCThresholdInSeconds` property of the target table above the maximum expected delay between an event's arrival and the pipeline run. This matters most with Auto Loader, which does not guarantee file order ([Auto Loader documentation](https://docs.databricks.com/aws/en/ingestion/cloud-object-storage/auto-loader/)).

**Renaming DLT has no effect on existing code.** According to Databricks, moving from DLT to Lakeflow pipelines requires no migration: existing code works, and the Python APIs named `dlt` remain usable. Databricks nevertheless recommends the new names, for example `from pyspark import pipelines as dp` instead of `import dlt`. Classic SKUs still always start with `DLT` ([official documentation](https://docs.databricks.com/aws/en/ldp/where-is-dlt)).

The real migration task concerns the virtual `LIVE` schema. This schema, specific to the legacy publishing mode, is deprecated, and its support is "planned for removal in a future version".
Switching to the default publishing mode is irreversible, and it cannot be done through Declarative Automation Bundles. It also changes name resolution: `LIVE` is ignored, and a partial name such as `table1` resolves to the pipeline's default catalog and schema ([migration guide](https://docs.databricks.com/aws/en/ldp/migrate-to-dpm)).

**Designer ships without documented guardrails.** The Lakeflow Designer documentation gives no prerequisites, limits, API or CLI, and none of its pages is dedicated to limits ([official documentation](https://docs.databricks.com/aws/en/designer/)). The generated code becomes the data team's code, to be reviewed as such.

## Lab

**How the pipelines work.** A pipeline's code is imported as a notebook. The pipeline is created with the `schema` field, which replaces `target` (deprecated), and with `serverless: true`. It is started with `databricks pipelines start-update` and monitored with `databricks pipelines get`.

### The source of the changes

The `cdc_src` table contains three changes on two keys. It is used by the following Labs.

SQL queries:
```sql
-- 1. Create the cdc_src table
CREATE TABLE dbxlab.m03.cdc_src (id INT, name STRING, city STRING, operation STRING, seq INT);

-- 2. Load data into the cdc_src table
INSERT INTO dbxlab.m03.cdc_src VALUES
  (1, 'Ana', 'Lyon',   'INSERT', 1),
  (2, 'Bo',  'Nantes', 'INSERT', 2),
  (1, 'Ana', 'Paris',  'UPDATE', 6);
```

### A late update does not rewrite the present

**Approach**: a serverless pipeline applies the changes from the `cdc_src` table to two targets with AUTO CDC, one in SCD 1 and the other in SCD 2. After a first run, an older change and a deletion are inserted into the source, then the pipeline is rerun. The two targets show how each mode handles late data.

#### Creating the pipeline and its first run

Creating the `cdc.sql` file, importing it and creating the pipeline:
```bash
# 3. Move into the local module folder (not needed if you are already there)
cd m03

# 4. Create the cdc.sql file, with two targets: SCD 1 and SCD 2
cat > cdc.sql <<'EOF'
CREATE OR REFRESH STREAMING TABLE customers_scd1;
CREATE FLOW apply_cdc_1 AS AUTO CDC INTO customers_scd1
FROM stream(dbxlab.m03.cdc_src)
KEYS (id)
APPLY AS DELETE WHEN operation = 'DELETE'
-- This column sets the order of changes, whatever the order of arrival
SEQUENCE BY seq
COLUMNS * EXCEPT (operation, seq)
STORED AS SCD TYPE 1;

CREATE OR REFRESH STREAMING TABLE customers_scd2;
CREATE FLOW apply_cdc_2 AS AUTO CDC INTO customers_scd2
FROM stream(dbxlab.m03.cdc_src)
KEYS (id)
APPLY AS DELETE WHEN operation = 'DELETE'
SEQUENCE BY seq
COLUMNS * EXCEPT (operation, seq)
-- Keep the history, with the __START_AT and __END_AT columns
STORED AS SCD TYPE 2;
EOF

# 5. Import the cdc.sql file into the workspace, as a notebook
databricks workspace import /Workspace/Shared/dbxlab/m03/cdc --file cdc.sql --format SOURCE --language SQL -p dbxlab

# 6. Create the dbxlab-m03-cdc pipeline (schema replaces target, which is deprecated; serverless is the recommended value)
PIP_ID=$(databricks pipelines create -p dbxlab -o json --json '{
  "name": "dbxlab-m03-cdc",
  "catalog": "dbxlab",
  "schema": "m03",
  "serverless": true,
  "development": true,
  "libraries": [{"notebook": {"path": "/Workspace/Shared/dbxlab/m03/cdc"}}],
  "tags": {"project": "dbxlab", "module": "m03"}
}' | jq -r '.pipeline_id')

# 7. Check that the ID is not empty (a failure gives null, that is 4 characters)
echo "length: ${#PIP_ID}"
```

Output of command #7:
```console
$ echo "length: ${#PIP_ID}"
length: 36
```

Starting an update of the pipeline:
```bash
# 8. Start an update of the pipeline
databricks pipelines start-update $PIP_ID -p dbxlab
```

Output of command #8:
```console
$ databricks pipelines start-update $PIP_ID -p dbxlab
{
  "update_id": "4205e8c8-e84d-47ea-9db9-b50ad4c320f9"
}
```

Checking the status of the pipeline:
```bash
# 9. Check the status of the pipeline and its latest update (wait for COMPLETED)
databricks pipelines get $PIP_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
```

Output of command #9:
```console
$ databricks pipelines get $PIP_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
{
  "state": "IDLE",
  "latest_updates": [
    {
      "state": "COMPLETED",
      "creation_time": "2026-11-25T09:39:48.253Z"
    }
  ]
}
```

Reading the `customers_scd1` table:
```sql
-- 10. Read the customers_scd1 table
SELECT * FROM dbxlab.m03.customers_scd1 ORDER BY id;
```

Output of query #10:

| id  | name | city   |
| --- | ---- | ------ |
| 1   | Ana  | Paris  |
| 2   | Bo   | Nantes |

Reading the `customers_scd2` table, version by version:
```sql
-- 11. Read the customers_scd2 table, version by version
SELECT * FROM dbxlab.m03.customers_scd2 ORDER BY id, __START_AT;
```

Output of query #11:

| id  | name | city   | __START_AT | __END_AT |
| --- | ---- | ------ | ---------- | -------- |
| 1   | Ana  | Lyon   | 1          | 6        |
| 1   | Ana  | Paris  | 6          | null     |
| 2   | Bo   | Nantes | 2          | null     |

#### A late change and a deletion

An older change than the latest known one for Ana (`seq` 5, versus 6) and a deletion of Bo (`seq` 7) are inserted into the source afterward. The pipeline is then rerun.

SQL query:
```sql
-- 12. Insert a late change for Ana and a deletion for Bo
INSERT INTO dbxlab.m03.cdc_src VALUES (1, 'Ana', 'Lille', 'UPDATE', 5), (2, NULL, NULL, 'DELETE', 7);
```

Commands:
```bash
# 13. Rerun an update of the pipeline
databricks pipelines start-update $PIP_ID -p dbxlab

# 14. Check the status of the pipeline and its latest update (wait for COMPLETED)
databricks pipelines get $PIP_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
```

Reading the `customers_scd1` table after the update:
```sql
-- 15. Read the customers_scd1 table after the update
SELECT * FROM dbxlab.m03.customers_scd1 ORDER BY id;
```

Output of query #15:

| id  | name | city  |
| --- | ---- | ----- |
| 1   | Ana  | Paris |

Reading the `customers_scd2` table after the update:
```sql
-- 16. Read the customers_scd2 table after the update
SELECT * FROM dbxlab.m03.customers_scd2 ORDER BY id, __START_AT;
```

Output of query #16:

| id  | name | city   | __START_AT | __END_AT |
| --- | ---- | ------ | ---------- | -------- |
| 1   | Ana  | Lyon   | 1          | 5        |
| 1   | Ana  | Lille  | 5          | 6        |
| 1   | Ana  | Paris  | 6          | null     |
| 2   | Bo   | Nantes | 2          | 7        |

Reading the result:
- **The first pass**: `customers_scd1` keeps the latest value of each key, Ana in Paris (`seq` 6). `customers_scd2` keeps both of Ana's versions. The `__START_AT` and `__END_AT` columns take the values of `seq`, the `SEQUENCE BY` column, and `__END_AT` is NULL for the current version.
- **Late data in SCD 1**: Ana stays in Paris. The Lille change (`seq` 5) is older than Paris (`seq` 6): it is ignored, even though it arrived later.
- **Late data in SCD 2**: the Lille change is inserted into the history, in its place. The Lyon version now ends at 5, Lille covers the interval from 5 to 6, and Paris remains the current version.
- **The deletion**: in SCD 1, Bo's row disappears. In SCD 2, Bo's version is closed (`__END_AT` at 7): the history is kept, but Bo no longer has a current version.

### A table has only one pipeline

**Approach**: a second pipeline, `dbxlab-m03-cdc-bis`, is created on the same notebook as the previous Lab. It therefore declares the same tables, `customers_scd1` and `customers_scd2`, already managed by the first pipeline. The rejection is expected: a dataset can only be defined once, across all pipelines ([official documentation](https://docs.databricks.com/aws/en/ldp/limitations)).

The creation of the second pipeline, then the check of its ID:
```bash
# 17. Create the dbxlab-m03-cdc-bis pipeline, on the same notebook
PIP_BIS_ID=$(databricks pipelines create -p dbxlab -o json --json '{
  "name": "dbxlab-m03-cdc-bis",
  "catalog": "dbxlab",
  "schema": "m03",
  "serverless": true,
  "development": true,
  "libraries": [{"notebook": {"path": "/Workspace/Shared/dbxlab/m03/cdc"}}],
  "tags": {"project": "dbxlab", "module": "m03"}
}' | jq -r '.pipeline_id')

# 18. Check that the ID is not empty (a failure gives null, that is 4 characters)
echo "length: ${#PIP_BIS_ID}"
```

Output of command #18:
```console
$ echo "length: ${#PIP_BIS_ID}"
length: 36
```

Starting an update of the second pipeline:
```bash
# 19. Start a pipeline update (failure expected)
databricks pipelines start-update $PIP_BIS_ID -p dbxlab
```

Output of command #19:
```console
$ databricks pipelines start-update $PIP_BIS_ID -p dbxlab
{
  "update_id": "512ed9b1-9aa5-473e-bc36-560efadd18f5"
}
```

Checking the status of the second pipeline:
```bash
# 20. Check the status of the pipeline and its latest update
databricks pipelines get $PIP_BIS_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
```

Output of command #20:
```console
$ databricks pipelines get $PIP_BIS_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
{
  "state": "IDLE",
  "latest_updates": [
    {
      "state": "FAILED",
      "creation_time": "2026-11-25T10:09:12.694Z"
    }
  ]
}
```

The error message from the update, taken from the pipeline logs:

```text
Category: Error
Message: Table `dbxlab`.`m03`.`customers_scd2` is already managed by pipeline .... A table can be managed by only one pipeline at a time. If the pipeline was deleted recently, the table may still be associated with the original pipeline during the pipeline's restoration period.
To manage the table from this pipeline and keep its data, move it to this pipeline by running `ALTER [MATERIALIZED VIEW | STREAMING TABLE] `dbxlab`.`m03`.`customers_scd2` SET TBLPROPERTIES('pipelines.pipelineId' = '...')`, then start an update. See https://docs.databricks.com/aws/en/ldp/move-table for requirements.
Otherwise, use a different table name in this pipeline, or drop `dbxlab`.`m03`.`customers_scd2` if you no longer need its data.
Error class: _LEGACY_ERROR_TEMP_40_TABLE_ALREADY_MANAGED_BY_OTHER_PIPELINE
SQL state: 42P07
```

Reading the result:
- **Creation succeeds, the update fails**: creation does not check the conflict, and the pipeline gets a 36-character ID. The conflict only surfaces at run time, with an update in the `FAILED` state.
- **A deleted pipeline keeps its tables for a while**: according to the message, a table can remain associated with a recently deleted pipeline, during its restoration period.

### `import dlt` still works

**Approach**: the same pipeline is written twice, once with `from pyspark import pipelines as dp` and once with `import dlt`. Both versions are imported, created and run in turn, then their tables are read.

The Python reference page states: "The `dlt` module has been replaced by the `pyspark.pipelines` module" and "You may still use `dlt`, but Databricks recommends using pipelines" ([official documentation](https://docs.databricks.com/aws/en/ldp/developer/python-ref)).

Creating the two files, importing them and creating the two pipelines:
```bash
# 21. Move into the local module folder (not needed if you are already there)
cd m03

# 22. Create the city_dp.py file, with the new pyspark.pipelines module
cat > city_dp.py <<'EOF'
from pyspark import pipelines as dp

@dp.table(comment="Customers per city, new module name")
def city_count_dp():
    return spark.read.table("dbxlab.m03.customers_scd1").groupBy("city").count()
EOF

# 23. Create the city_dlt.py file, with the legacy dlt module
cat > city_dlt.py <<'EOF'
import dlt

@dlt.table(comment="Customers per city, legacy module name")
def city_count_dlt():
    return spark.read.table("dbxlab.m03.customers_scd1").groupBy("city").count()
EOF

# 24. Import the two files as notebooks and create one pipeline for each
for v in dp dlt; do
    databricks workspace import /Workspace/Shared/dbxlab/m03/city_$v --file city_$v.py --format SOURCE --language PYTHON --overwrite -p dbxlab
    PIP_V_ID=$(databricks pipelines create -p dbxlab -o json --json "{
        \"name\": \"dbxlab-m03-city-$v\", \"catalog\": \"dbxlab\", \"schema\": \"m03\", \"serverless\": true, \"development\": true,
        \"tags\": {\"project\": \"dbxlab\", \"module\": \"m03\"},
        \"libraries\": [{\"notebook\": {\"path\": \"/Workspace/Shared/dbxlab/m03/city_$v\"}}]}" | jq -r '.pipeline_id')
    echo "Création du pipeline dbxlab-m03-city-$v ($PIP_V_ID) ..."
done
```

Output of command #24:
```console
$ for v in dp dlt; do
>     databricks workspace import /Workspace/Shared/dbxlab/m03/city_$v --file city_$v.py --format SOURCE --language PYTHON --overwrite -p dbxlab
>     PIP_V_ID=$(databricks pipelines create -p dbxlab -o json --json "{
>         \"name\": \"dbxlab-m03-city-$v\", \"catalog\": \"dbxlab\", \"schema\": \"m03\", \"serverless\": true, \"development\": true,
>         \"tags\": {\"project\": \"dbxlab\", \"module\": \"m03\"},
>         \"libraries\": [{\"notebook\": {\"path\": \"/Workspace/Shared/dbxlab/m03/city_$v\"}}]}" | jq -r '.pipeline_id')
>     echo "Création du pipeline dbxlab-m03-city-$v ($PIP_V_ID) ..."
> done
Création du pipeline dbxlab-m03-city-dp (e7f968f1-248a-4d20-a824-13ee2a277770) ...
Création du pipeline dbxlab-m03-city-dlt (a7daeace-7035-4823-8a77-44f33ae5d718) ...
```

Starting an update of both pipelines:
```bash
# 25. Start an update of both pipelines
for v in dp dlt; do
    PIP_V_ID=$(databricks pipelines list-pipelines -p dbxlab -o json \
        | jq -r '.[] | select(.name == "dbxlab-m03-city-'$v'") | .pipeline_id')
    echo "Exécution du pipeline dbxlab-m03-city-$v ($PIP_V_ID)..."
    databricks pipelines start-update $PIP_V_ID -p dbxlab
done
```

Output of command #25:
```console
$ for v in dp dlt; do
>     PIP_V_ID=$(databricks pipelines list-pipelines -p dbxlab -o json \
>         | jq -r '.[] | select(.name == "dbxlab-m03-city-'$v'") | .pipeline_id')
>     echo "Exécution du pipeline dbxlab-m03-city-$v ($PIP_V_ID)..."
>     databricks pipelines start-update $PIP_V_ID -p dbxlab
> done
Exécution du pipeline dbxlab-m03-city-dp (e7f968f1-248a-4d20-a824-13ee2a277770)...
{
  "update_id": "143a8d3e-9d92-4cfd-9c85-a47ecca2507b"
}
Exécution du pipeline dbxlab-m03-city-dlt (a7daeace-7035-4823-8a77-44f33ae5d718)...
{
  "update_id": "f263d46c-0feb-4211-a9b6-59540ee16cc6"
}
```

Checking the status of both pipelines:
```bash
# 26. Check the status of both pipelines and their latest update (wait for COMPLETED)
for v in dp dlt; do
    PIP_V_ID=$(databricks pipelines list-pipelines -p dbxlab -o json \
        | jq -r '.[] | select(.name == "dbxlab-m03-city-'$v'") | .pipeline_id')
    echo "Etat du pipeline dbxlab-m03-city-$v ($PIP_V_ID)..."
    databricks pipelines get $PIP_V_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
done
```

Output of command #26:
```console
$ for v in dp dlt; do
>     PIP_V_ID=$(databricks pipelines list-pipelines -p dbxlab -o json \
>         | jq -r '.[] | select(.name == "dbxlab-m03-city-'$v'") | .pipeline_id')
>     echo "Etat du pipeline dbxlab-m03-city-$v ($PIP_V_ID)..."
>     databricks pipelines get $PIP_V_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
> done
Etat du pipeline dbxlab-m03-city-dp (e7f968f1-248a-4d20-a824-13ee2a277770)...
{
  "state": "IDLE",
  "latest_updates": [
    {
      "state": "COMPLETED",
      "creation_time": "2026-11-25T10:33:17.086Z"
    }
  ]
}
Etat du pipeline dbxlab-m03-city-dlt (a7daeace-7035-4823-8a77-44f33ae5d718)...
{
  "state": "IDLE",
  "latest_updates": [
    {
      "state": "COMPLETED",
      "creation_time": "2026-11-25T10:33:18.084Z"
    }
  ]
}
```

Reading the `city_count_dp` table:
```sql
-- 27. Read the city_count_dp table
SELECT * FROM dbxlab.m03.city_count_dp;
```

Output of query #27:

| city  | count |
| ----- | ----- |
| Paris | 1     |

Reading the `city_count_dlt` table:
```sql
-- 28. Read the city_count_dlt table
SELECT * FROM dbxlab.m03.city_count_dlt;
```

Output of query #28:

| city  | count |
| ----- | ----- |
| Paris | 1     |

Reading the result:
- **Both imports work**: both pipelines end in the `COMPLETED` state. The code written with `import dlt` runs without modification.
- **The same result**: both tables contain the same row, Paris with 1 customer. Since the deletion of Bo in the Lab "A late update does not rewrite the present", `customers_scd1` contains only Ana, in Paris.
- **The decorator**: the Lab keeps `@table` in both versions, to compare identical code. For a batch read like this one, the documentation's mapping table nevertheless associates `@dp.materialized_view`, and reserves `@dp.table` for streaming tables.

### Checking before creating whether the refresh will be incremental

**Approach**: `EXPLAIN CREATE MATERIALIZED VIEW` is run twice on the same aggregation of `cdc_src`: first as is, then ending with `LIMIT 1`. For each, the output says whether the view could be refreshed incrementally. It would also say whether the source must carry a missing feature, such as row tracking.

Evaluating the view without `LIMIT`:
```sql
-- 29. Evaluate the view without LIMIT (incremental refresh expected)
EXPLAIN CREATE MATERIALIZED VIEW dbxlab.m03.mv_city AS
SELECT city, count(*) AS n FROM dbxlab.m03.cdc_src GROUP BY city;
```

Output of query #29:
```text
== Incremental Update Eligibility ==
The Materialized View can be incrementally refreshed.

== Detailed Incrementalization Info ==
No issues detected.

== Physical Plan ==
Execute CreateMaterializedViewCommand
   +- CreateMaterializedViewCommand `dbxlab`.`m03`.`mv_city`, SELECT city, count(*) AS n FROM dbxlab.m03.cdc_src GROUP BY city, Aggregate [city#13931], [city#13931, count(1) AS n#13917L], false, false, PersistedView, true, false, false, CREATE MATERIALIZED VIEW dbxlab.m03.mv_city AS
SELECT city, count(*) AS n FROM dbxlab.m03.cdc_src GROUP BY city


== Photon Explanation ==
Commands are not directly photonized. They must be run to determine if they can be Photon-ized. If this message appears on an executed command, please check the next Job to ascertain if the resulting plan was Photon-ized.
```

Evaluating the same view with `LIMIT 1`:
```sql
-- 30. Evaluate the same view with LIMIT 1 (OPERATOR_NOT_INCREMENTALIZABLE expected)
EXPLAIN CREATE MATERIALIZED VIEW dbxlab.m03.mv_city AS
SELECT city, count(*) AS n FROM dbxlab.m03.cdc_src GROUP BY city LIMIT 1;
```

Output of query #30:
```text
== Incremental Update Eligibility ==
The Materialized View cannot be incrementally refreshed. See Detailed Incrementalization Info.

== Detailed Incrementalization Info ==
- OPERATOR_NOT_INCREMENTALIZABLE: Operators GlobalLimit,LocalLimit are not incrementalizable. Consider rewriting the query to avoid using them.

== Physical Plan ==
Execute CreateMaterializedViewCommand
   +- CreateMaterializedViewCommand `dbxlab`.`m03`.`mv_city`, SELECT city, count(*) AS n FROM dbxlab.m03.cdc_src GROUP BY city LIMIT 1, GlobalLimit 1, false, false, PersistedView, true, false, false, CREATE MATERIALIZED VIEW dbxlab.m03.mv_city AS
SELECT city, count(*) AS n FROM dbxlab.m03.cdc_src GROUP BY city LIMIT 1


== Photon Explanation ==
Commands are not directly photonized. They must be run to determine if they can be Photon-ized. If this message appears on an executed command, please check the next Job to ascertain if the resulting plan was Photon-ized.
```

Reading the result:
- **Without `LIMIT`**: the view "can be incrementally refreshed", and the `Detailed Incrementalization Info` section reports nothing ("No issues detected"). No feature is required of the source, row tracking included.
- **With `LIMIT 1`**: the view "cannot be incrementally refreshed". The reason is `OPERATOR_NOT_INCREMENTALIZABLE`: the `GlobalLimit` and `LocalLimit` operators cannot be maintained incrementally, and the message advises rewriting the query.


### A standalone streaming table only reads what is new

**Approach**: a streaming table is created in Databricks SQL on the `orders` folder of the volume. This folder already contains `orders-1.csv`, dropped in the Lab "Two passes, each file read once". An expectation drops negative or zero amounts. The `orders-2.csv` file is then dropped, and the table is refreshed: only its two rows should be added.

#### Creating the streaming table

Creating the streaming table, then reading it:
```sql
-- 31. Create the orders_st streaming table, with a data quality rule on the amount
CREATE OR REFRESH STREAMING TABLE dbxlab.m03.orders_st (
  CONSTRAINT valid_amount EXPECT (amount > 0) ON VIOLATION DROP ROW
) AS SELECT * FROM STREAM read_files(
  '/Volumes/dbxlab/m03/landing/orders/', format => 'csv', header => true);

-- 32. Read the orders_st table
SELECT * FROM dbxlab.m03.orders_st;
```

Output of query #32:

|order_id|city|amount|_rescued_data|
|---|---|---|---|
|1|Lyon|40|null|
|3|Paris|12|null|

Describing the streaming table:
```sql
-- 33. Describe the orders_st table (type inferred for amount)
DESCRIBE TABLE dbxlab.m03.orders_st;
```

Output of query #33:

| col_name      | data_type | comment |
| ------------- | --------- | ------- |
| order_id      | int       | null    |
| city          | string    | null    |
| amount        | int       | null    |
| _rescued_data | string    | null    |

#### A new file, then a refresh

Commands:
```bash
# 34. Move into the local module folder (not needed if you are already there)
cd m03

# 35. Drop the orders-2.csv file into the volume
databricks fs cp orders-2.csv dbfs:/Volumes/dbxlab/m03/landing/orders/orders-2.csv -p dbxlab
```

SQL queries:
```sql
-- 36. Refresh the orders_st streaming table
REFRESH STREAMING TABLE dbxlab.m03.orders_st;

-- 37. Read the orders_st table after the refresh
SELECT * FROM dbxlab.m03.orders_st;
```

Output of query #37:

| order_id | city  | amount | _rescued_data |
| -------- | ----- | ------ | ------------- |
| 4        | Lille | 7      | null          |
| 5        | Lyon  | 30     | null          |
| 1        | Lyon  | 40     | null          |
| 3        | Paris | 12     | null          |

Reading the result:
- **The quality rule**: the Nantes row, with an amount of -5, is dropped by the `valid_amount` expectation. The other two rows of `orders-1.csv` are loaded.
- **The inferred types**: for a CSV, `read_files` infers column types by default, hence `amount` as `int`. It also adds the `_rescued_data` column by default, which collects data that does not match the schema.
- **The refresh only adds what is new**: after `orders-2.csv` is dropped, the table counts 4 rows. The two rows from the new file are added, and those from `orders-1.csv` are not loaded a second time.
- **Dropped rows leave no trace in the table**: their count is read from the event log of the pipeline that hosts the table.

### A visual data prep and its code

**Approach**: a visual data prep is created in Lakeflow Designer on `dbxlab.m03.customers_scd1`, with a filter and an aggregation by city. The exported file shows what Designer records for each step. The prep is then scheduled as a job, whose task is read by the CLI.

#### Creating the prep in the interface

Steps, starting from the workspace home page:
1. Click the `Analytics > Visual Data Prep` menu.
2. Click `New > New visual data prep`.
3. Rename the tab to `dbxlab-m03-designer`.
4. Add the following operations, confirming each with the `Apply` button:
    1. Read the table `dbxlab.m03.customers_scd1`;
    2. A filter: `city IS NOT NULL`;
    3. An aggregation on the filtered data: `count by city`.
5. Click the `Option` button, to the left of the `Run all` button.
6. Select `File > Export` to download the file.
7. Open the downloaded file, `dbxlab-m03-designer.designer.ipynb`, in your code editor.

The generated code for each operation is also shown in the interface, through `view generated code`.

The prep after step 4:
[![Visual Data Prep, project dbxlab-m03-designer: customers_scd1 to filter_City_notnull then agg_by_city, which groups by city and counts rows](/blog/web/20270109_Blog_Databricks2026_M03_01.png "Visual data preparation after step 4")](/blog/web/20270109_Blog_Databricks2026_M03_01.png) 

Excerpts from the downloaded file, one operation per block:
```python
# Section for the "customers_scd1" item
"""
id: source_0
template: source
templateVersion: 3.0.0
name: customers_scd1
position:
  x: 0
  y: 0
description:
  text: Read from the customers_scd1 table.
  hash: 8228d18e
previewCodeHash: e64eeae748f95300
codegenHash: 020d0fa22e5fc62c
updatedAt: 1795444508498
config:
  table_source:
    tableName: dbxlab.m03.customers_scd1
checkpoint:
  mode: auto
input: []
"""

# Generated 1,190 lines of Python (imports, variables, functions, ...) for Visual Data Prep
```

```python
# Section for the "filter_City_notnull" item
"""
id: filter_1
template: filter
templateVersion: 3.0.0
name: filter_City_notnull
position:
  x: 272.22222222222223
  y: -0.6944444444444446
description:
  text: "Split data into two groups based on a city condition: those with a city and those without."
  hash: ce6beadf
previewCodeHash: 8e7738072213e206
codegenHash: 0b765c6e217e4035
updatedAt: 1795444720330
config:
  condition: city IS NOT NULL
  condition_model:
    operator: AND
    groups:
      - id: g_vjPlYXyD
        operator: OR
        conditions:
          - id: c_zh4wWgUv
            type: structured
            expression: city IS NOT NULL
checkpoint:
  mode: auto
input:
  - node: source_0
    input_port: data
    output_port: data
"""

# Generated 176 lines of Python (imports, variables, functions, ...) for Visual Data Prep
```

```python
# Section for the "agg_by_city" item
"""
id: aggregate_2
template: aggregate
templateVersion: 2.0.0
name: agg_by_city
position:
  x: 600
  y: 0
description:
  text: Group data by city and count all rows.
  hash: 6e2b986a
previewCodeHash: 9c924607947bf70d
codegenHash: 39e07f1e5701539d
updatedAt: 1795444738116
config:
  group_bys:
    - expr: city
      type: column
  aggregations:
    - columnExpr:
        expr: "*"
        type: expr
      fn: COUNT
checkpoint:
  mode: auto
input:
  - node: filter_1
    input_port: data
    output_port: filtered_data
"""

# Generated 174 lines of Python (imports, variables, functions, ...) for Visual Data Prep
```

#### The same prep in production

Steps, from the prep editor:
1. Click `Run all` for a test run.
2. Click `Schedule`, then fill in the following fields:
    1. `Job name`: `dbxlab-m03-designer`, and `Simple`;
    2. `Schedule`: `Every 1 Day`;
    3. `Compute`: `Serverless`;
    4. `Performance optimized`: `false`.
3. Click `Create`.
4. Click `Run now` to start a first run.

Getting and checking the job ID:
```bash
# 38. Get the ID of the dbxlab-m03-designer job
JOB_ID=$(databricks jobs list --name dbxlab-m03-designer -p dbxlab -o json | jq -r '.[] | .job_id')

# 39. Check that the ID is not empty
echo "length: ${#JOB_ID}"
```

Output of command #39:
```console
$ echo "length: ${#JOB_ID}"
length: 15
```

Reading the job's task:
```bash
# 40. Read the job's task, without its parameters
databricks jobs get $JOB_ID -p dbxlab -o json | jq '.settings.tasks[] | del(.notebook_task.base_parameters)'
```

Output of command #40:
```console
$ databricks jobs get $JOB_ID -p dbxlab -o json | jq '.settings.tasks[] | del(.notebook_task.base_parameters)'
{
  "disabled": false,
  "email_notifications": {},
  "notebook_task": {
    "notebook_path": "/Users/lab.admin@dbxlab.fr/dbxlab-m03-designer.designer.ipynb",
    "source": "WORKSPACE"
  },
  "run_if": "ALL_SUCCESS",
  "task_key": "dbxlab-m03-designer",
  "timeout_seconds": 0
}
```

Reading the result:
- **The file is a notebook**: each prep is saved in a `*.designer.ipynb` file. Each operation is described there by a configuration block (identifier, model, settings, input), followed by the generated Python code: 1,190 lines for reading the table, 176 for the filter and 174 for the aggregation.
- **The operations are chained**: the filter reads the `data` output of the source, and the aggregation reads the `filtered_data` output of the filter.
- **The job is a notebook task**: the task is a `notebook_task` that points to the `*.designer.ipynb` file. The jobs interface nevertheless displays it as a `Visual data prep` task, and a bundle also declares it with `notebook_task`.
- **No compute declared in the task**: neither `existing_cluster_id` nor `new_cluster`, consistent with the `Serverless` choice.
- **A personal file**: the file stays in its author's folder. For production, the documentation goes through Git, jobs and Declarative Automation Bundles.

# Real-time processing: Real-Time mode

## Overview

**Two products under one name.** At the end of November 2026, the Real-Time mode is GA in two places:
- in Structured Streaming, on classic compute, in dedicated or standard access mode (Python only in standard), with Runtime 16.4 LTS or later ([release notes for March 2026](https://docs.databricks.com/aws/en/release-notes/product/2026/march))
- in Lakeflow pipelines, on classic and serverless compute ([release notes for October 2026](https://docs.databricks.com/aws/en/release-notes/product/2026/october)).
    - in addition, multiple real-time flows in the same serverless pipeline remain in Beta


**What it changes.** Micro-batch processing handles data in successive batches: the latency is that of the batch. 
Real-Time mode runs long batches, five minutes by default, and processes data as soon as it arrives. 
All the stages of the query are scheduled at the same time, and data passes from one to the next through a streaming shuffle (redistribution). 
The documentation claims a mode "up to 100x faster than micro-batch mode" ([official documentation](https://docs.databricks.com/aws/en/structured-streaming/real-time)).

**What it requires.** On classic compute, the configuration is as follows ([official documentation](https://docs.databricks.com/aws/en/structured-streaming/real-time/setup)):
- Runtime 16.4 LTS or later
- dedicated access mode, or standard for Python only 
- no autoscaling, no Photon, no spot instances
- `spark.databricks.streaming.realTimeMode.enabled` set to `true` 
- the `update` output mode

## Points of attention

**Delta is neither a source nor a sink there.** In a direct Structured Streaming query, the sources are Kafka, Event Hubs, Kinesis and MSK. 
The sinks are Kafka, Event Hubs and any target written by `forEachWriter`. 
Delta is accepted neither as a source nor as a sink, and neither `forEachBatch` nor session windows are supported. 
Low latency therefore applies to a flow from Kafka to Kafka, or to a `forEachWriter`. It does not apply to a Delta table read by a dashboard.

**No serverless outside pipelines.** "Real-time mode in Structured Streaming requires classic compute": serverless notebooks and jobs do not accept it. On serverless, Real-Time mode only exists in Lakeflow pipelines.

**The figures come from the vendor.** The announcement post claims latencies under 100 ms, a reduction of more than 80% at Coinbase, and an engine "up to 92% faster" than Flink ([announcement](https://www.databricks.com/blog/announcing-general-availability-real-time-mode-apache-spark-structured-streaming-databricks)).

**Dedicated compute runs all the time.** Real-Time mode requires dedicated compute resources. The number of available task slots must be at least equal to the number of tasks across all the stages of a batch. Without autoscaling, a permanent stream costs a cluster that stays on continuously.

## Lab

### Real-Time mode on a fake real-time source

**Approach**: a classic cluster is created for Real-Time mode: single node, dedicated access mode, Runtime 18 LTS, Photon disabled, termination after 10 minutes. In a notebook attached to this cluster, a `rate` source, which generates rows without any external system, is read in Real-Time mode. The progress of a batch is then recorded.

#### Creating the cluster

Commands:
```bash
# 1. Move into the local module folder (not needed if you are already there)
cd m03

# 2. Get the current user
ME=$(databricks current-user me -p dbxlab -o json | jq -r .userName)

# 3. Create the dbxlab-m03-rtm.json file, which describes the cluster
#    - DEDICATED: a single user; runtime_engine STANDARD: Photon disabled
#    - spark_conf: enables Real-Time mode; single node: no autoscaling
#    - m5d.large: 2 vCPUs, that is 2 task slots for the source's 2 partitions
cat > "dbxlab-m03-rtm.json" <<EOF
{
  "cluster_name": "dbxlab-m03-rtm",
  "spark_version": "18.x-scala2.13",
  "node_type_id": "m5d.large",
  "kind": "CLASSIC_PREVIEW",
  "is_single_node": true,
  "data_security_mode": "DATA_SECURITY_MODE_DEDICATED",
  "single_user_name": "$ME",
  "runtime_engine": "STANDARD",
  "spark_conf": {"spark.databricks.streaming.realTimeMode.enabled": "true"},
  "autotermination_minutes": 10,
  "custom_tags": {"project": "dbxlab", "module": "m03"}
}
EOF

# 4. Create the cluster
databricks clusters create --json @"dbxlab-m03-rtm.json" -p dbxlab -o json | jq '{cluster_id}'
```

Output of command #4:
```console
$ databricks clusters create --json @"dbxlab-m03-rtm.json" -p dbxlab -o json | jq '{cluster_id}'
{
  "cluster_id": "1123-145522-6qs99fld"
}
```

#### The stream in Real-Time mode

The Python code to run in a notebook attached to the `dbxlab-m03-rtm` cluster:
```python
# 5. Read a rate source on two partitions and display it in Real-Time mode
inputDF = (spark.readStream.format("rate")
           # Two partitions, so two tasks in parallel
           .option("numPartitions", 2)
           # One row generated per second
           .option("rowsPerSecond", 1)
           .load())

display(inputDF.writeStream
    .format("console")
    # Real-Time mode only accepts the update mode
    .outputMode("update")
    # Real-time trigger, with 5-second batches
    .trigger(realTime="5 seconds")
    .start())
```

Stop the cell after one minute.

> [!Warning]
> Without `outputMode`, `writeStream` uses the `append` mode. Real-Time mode only accepts the `update` mode ([official documentation](https://docs.databricks.com/aws/en/structured-streaming/real-time/reference)).

Output of the run (progress of a batch, "Raw data" view of the stream):
```text
{
  …
  "batchId" : 8,
  "batchDuration" : 5161,
  "numInputRows" : 5,
  …
  "sources" : [ {
    "description" : "RateStreamV2[rowsPerSecond=1, numPartitions=2]",
  …
  } ],
  "sink" : {
    "description" : "org.apache.spark.sql.execution.streaming.ConsoleTable$@1210231e",
    "numOutputRows" : 5
  },
  "latencies" : {
    "processingLatencyMs" : {
      "P0" : 0.0,
      "P50" : 1.0,
      "P90" : 1.0,
      "P95" : 1.0,
      "P99" : 1.0
    },
    "sourceQueuingLatencyMs" : {
      "P0" : 0.0,
      "P50" : 0.0,
      "P90" : 0.0,
      "P95" : 0.0,
      "P99" : 0.0
    },
    "e2eLatencyMs" : {
      "P0" : 0.0,
      "P50" : 1.0,
      "P90" : 1.0,
      "P95" : 1.0,
      "P99" : 1.0
    }
  }
}
```

Reading the result:
- **5-second batches**: batch #8 lasts 5,161 ms (`batchDuration`), for a `realTime="5 seconds"` trigger. It processes 5 rows, that is one per second.
- **A latency on the order of a millisecond**: the `latencies` section gives a P99 of 1 ms, for processing as well as end to end, and zero wait in the source.

### Real-Time mode rejected on serverless

**Approach**: the same `rate` source is read in a serverless notebook. The setting that enables Real-Time mode is first forced in the session, then the stream is started with the same real-time trigger. Two rejections are expected.

The Python code to run in a serverless notebook, one cell per number:
```python
# 6. Read the same rate source, on two partitions
inputDF = (spark.readStream.format("rate")
           .option("numPartitions", 2)
           .option("rowsPerSecond", 1)
           .load())

# 7. Enable Real-Time mode in the session (rejection expected)
spark.conf.set("spark.databricks.streaming.realTimeMode.enabled", "true")

# 8. Start the stream with a real-time trigger (rejection expected)
display(inputDF.writeStream # expected: refused on serverless
    .format("console")
    .outputMode("update")
    .trigger(realTime="5 seconds") # This is where serverless blocks
    .start())
```

Output of run #7:
```text
spark.conf.set("spark.databricks.streaming.realTimeMode.enabled", "true")
[CONFIG_NOT_AVAILABLE.WITHOUT_SUGGESTION] Configuration spark.databricks.streaming.realTimeMode.enabled is not available. SQLSTATE: 42K0I
```

Output of run #8:
```text
display(inputDF.writeStream # expected: refused on serverless
    .format("console")
    .outputMode("update")
    .trigger(realTime="5 seconds") # C'est ici que Serverless bloque
    .start())
[UC_COMMAND_NOT_SUPPORTED_IN_SHARED_ACCESS_MODE] The command(s): Real Time Mode (RealTimeTrigger) are not supported for Unity Catalog clusters in shared access mode. Use single user access mode instead. SQLSTATE: 0AKUC
```

Reading the result:
- **The rejected setting**: `spark.databricks.streaming.realTimeMode.enabled` is not available on serverless (`CONFIG_NOT_AVAILABLE`). Real-Time mode therefore cannot be enabled from the session.
- **The rejected trigger**: `.trigger(realTime=...)` fails with `UC_COMMAND_NOT_SUPPORTED_IN_SHARED_ACCESS_MODE`.


# Orchestration and observability: Lakeflow Jobs, event log, system tables

## Overview

**Lakeflow Jobs** orchestrates tasks organized as a graph, started by a time-based or event-based trigger. 
A workspace accepts up to 2,000 concurrent task runs, and a job up to 1,000 tasks ([official documentation](https://docs.databricks.com/aws/en/jobs/)). 

**Disabling a task without deleting it.** A disabled task is skipped at run time. Its configuration and history are kept, which makes it possible to re-enable it without recreating it.

**Disabling a task affects downstream tasks.** A disabled task ends with the `Disabled` code. Each downstream task is then evaluated according to its `Run if` condition ([official documentation](https://docs.databricks.com/aws/en/jobs/disabled-tasks)):
- with `ALL_SUCCESS`, the default condition, the downstream task does not run: it is disabled in turn for this run;
- with `ALL_DONE`, the downstream task runs: the disabled task counts as completed;
- an `If/else` or `For each` task fails if the task that provides its condition or input values is disabled.

**Triggering on data.** A `table_update` trigger watches up to 25 tables. It accepts managed Delta and Iceberg tables, external Delta tables, materialized views, streaming tables, as well as views and metric views that rely only on supported tables. 
The "Run as" principal (the identity that runs the job) must have `SELECT` on each table. Otherwise, the trigger cannot be evaluated and the job does not start.

**Two observability sources**:
- A pipeline's **event log** is read with `event_log({ TABLE(name) | pipeline_id })`. Expectation metrics appear in the `flow_progress` events. The function can only be called by the owner of the streaming table or materialized view ([function documentation](https://docs.databricks.com/aws/en/sql/language-manual/functions/event_log), [event log monitoring](https://docs.databricks.com/aws/en/ldp/monitor-event-logs)).
- The **system tables** in `system.lakeflow` number six: `jobs`, `job_tasks`, `job_run_timeline`, `job_task_run_timeline`, `pipelines` and `pipeline_update_timeline`. Records arrive "typically within one hour". Retention is 395 days by default, except for `pipelines`, which is kept without limit. 
At the end of November 2026, the pipeline system tables are GA, and the pipeline event system table, `system.lakeflow_pipeline_events_preview.pipeline_events`, is in Beta.

## Points of attention

**Only the owner sees quality.** To track data quality beyond the owner of a pipeline, you must use the `pipeline_events` system table, in Beta, or a copy of the event log. In `pipeline_events`, the `details` field may be truncated for tables with more than 2,500 columns or flows with more than 1,000 expectations.

**Latency matters.** An alert built on `system.lakeflow` can arrive about an hour late. To react to a failure, the job notification remains the direct route.

## Lab

### A disabled task and what it causes

**Approach**: a job with three tasks is created. Task `a` is disabled. Tasks `b` and `c` depend on `a`: `b` with the default `ALL_SUCCESS` condition, `c` with `ALL_DONE`. The job is run once, then the status of each task is recorded.

Creating the notebook and the job, then checking its ID:
```bash
# 1. Move into the local module folder (not needed if you are already there)
cd m03

# 2. Create a minimal notebook, reduced to its header
echo "# Databricks notebook source" > noop.py

# 3. Import the notebook into the shared module folder
databricks workspace import /Workspace/Shared/dbxlab/m03/noop --file noop.py --format SOURCE --language PYTHON --overwrite -p dbxlab

# 4. Create the job-disabled.json file, which describes the job
#    - a: disabled
#    - b: default condition ALL_SUCCESS
#    - c: condition ALL_DONE, a disabled task counts as completed
cat > job-disabled.json <<'EOF'
{
  "name": "dbxlab-m03-disabled",
  "tags": {"project": "dbxlab", "module": "m03"},
  "tasks": [
    {
      "task_key": "a",
      "disabled": true,
      "notebook_task": {
        "notebook_path": "/Workspace/Shared/dbxlab/m03/noop"
      }
    },
    {
      "task_key": "b",
      "depends_on": [
        {
          "task_key": "a"
        }
      ],
      "run_if": "ALL_SUCCESS",
      "notebook_task": {
        "notebook_path": "/Workspace/Shared/dbxlab/m03/noop"
      }
    },
    {
      "task_key": "c",
      "depends_on": [
        {
          "task_key": "a"
        }
      ],
      "run_if": "ALL_DONE",
      "notebook_task": {
        "notebook_path": "/Workspace/Shared/dbxlab/m03/noop"
      }
    }
  ]
}
EOF

# 5. Create the job and keep its ID
JOB_ID=$(databricks jobs create --json @job-disabled.json -p dbxlab -o json | jq -r '.job_id')

# 6. Check that the ID is not empty
echo "length: ${#JOB_ID}"
```

Output of command #6:
```console
$ echo "length: ${#JOB_ID}"
length: 15
```

Starting the job:
```bash
# 7. Start the job and wait for the run to finish
databricks jobs run-now $JOB_ID -p dbxlab -o json | jq '{run_id, state}'
```

Output of command #7:
```console
$ databricks jobs run-now $JOB_ID -p dbxlab -o json | jq '{run_id, state}'
{
  "run_id": 151710977909114,
  "state": {
    "life_cycle_state": "TERMINATED",
    "result_state": "SUCCESS",
    "state_message": "",
    "user_cancelled_or_timedout": false
  }
}
```

Reading the status of each task in the latest run:
```bash
# 8. Get the ID of the job's most recent run
RUN_ID=$(databricks jobs list-runs --job-id $JOB_ID -p dbxlab -o json | jq -r '.[0].run_id')

# 9. Read the status of each task in the run
databricks jobs get-run $RUN_ID -p dbxlab -o json | jq '.tasks[] | {task_key, state}'
```

Output of command #9:
```console
$ databricks jobs get-run $RUN_ID -p dbxlab -o json | jq '.tasks[] | {task_key, state}'
{
  "task_key": "c",
  "state": {
    "life_cycle_state": "TERMINATED",
    "result_state": "SUCCESS",
    "state_message": "",
    "user_cancelled_or_timedout": false
  }
}
{
  "task_key": "a",
  "state": {
    "life_cycle_state": "SKIPPED",
    "result_state": "DISABLED",
    "state_message": "The task was disabled.",
    "user_cancelled_or_timedout": false
  }
}
{
  "task_key": "b",
  "state": {
    "life_cycle_state": "SKIPPED",
    "result_state": "DISABLED",
    "state_message": "This task was disabled because it is downstream of a disabled task. Use a different run-if condition such as 'All done' to ensure this task runs next time.",
    "user_cancelled_or_timedout": false
  }
}
```

Reading the result:
- **The disabled task is skipped**: `a` moves to `SKIPPED`, with the result `DISABLED` and the message "The task was disabled.". It stays in the job's graph.
- **`b` is disabled by propagation**: with `ALL_SUCCESS`, a disabled task does not count as successful. `b` takes the same `SKIPPED`/`DISABLED` state, and its message suggests a condition such as "All done".
- **`c` runs**: with `ALL_DONE`, the disabled task counts as completed. `c` ends with `SUCCESS`.
- **The job succeeds anyway**: the run ends with `SUCCESS`, although two of the three tasks did not run. Monitoring limited to the job's status does not see what was skipped.

### A job started by a table update

**Approach**: a job is created with a `table_update` trigger on the `dbxlab.m03.orders_xml` table. Its only task is an always-true condition, which requires no compute. The time is recorded, a row is inserted into the table, then the job's runs are listed.

#### Creating the job

Commands:
```bash
# 10. Move into the local module folder (not needed if you are already there)
cd m03

# 11. Create the job-trigger.json file, which describes the job
#    - table_update: start the job when the table's data changes
#    - min_time_between_triggers_seconds: wait at least 60 seconds after the end of the previous run
cat > job-trigger.json <<'EOF'
{"name": "dbxlab-m03-on-update",
 "tags": {"project": "dbxlab", "module": "m03"},
 "trigger": {"pause_status": "UNPAUSED",
             "table_update": {"table_names": ["dbxlab.m03.orders_xml"],
                              "condition": "ANY_UPDATED",
                              "min_time_between_triggers_seconds": 60}},
 "tasks": [{"task_key": "noop", "condition_task": {"op": "EQUAL_TO", "left": "1", "right": "1"}}]}
EOF

# 12. Create the job and keep its ID
JOB_ID=$(databricks jobs create --json @job-trigger.json -p dbxlab -o json | jq -r '.job_id')

# 13. Record the UTC time before changing the table
date -u +%T
```

Output of command #13:
```console
$ date -u +%T
15:47:43
```

#### Updating the table

SQL query:
```sql
-- 14. Insert a row into the watched table
INSERT INTO dbxlab.m03.orders_xml (id, amount) VALUES (4, 9);
```

Output of query #14:

| num_affected_rows | num_inserted_rows |
| ----------------- | ----------------- |
| 1                 | 1                 |

#### Triggered run

The command, to rerun until a run appears:
```bash
# 15. List the job's runs
databricks jobs list-runs --job-id $JOB_ID -p dbxlab -o json | jq '.[] | {run_id, start_time, trigger}'
```

Output of command #15:
```console
$ databricks jobs list-runs --job-id $JOB_ID -p dbxlab -o json | jq '.[] | {run_id, start_time, trigger}'
{
  "run_id": 3324022881914,
  "start_time": 1795448897073,
  "trigger": "TABLE"
}
```

Reading the result:
- **A start by the table**: `trigger` is `TABLE`. The run comes from the `table_update` trigger, not from a manual start.
- **Half a minute of delay**: the time recorded before the insertion is 15:47:43 UTC. The `start_time`, in milliseconds since 1970-01-01, corresponds to 15:48:17 UTC. The job therefore started less than 34 seconds after the insertion.

> [!Note]
> The trigger watches for data changes. An update, a `MERGE` or a deletion also starts the job, like the insertion in this Lab ([official documentation](https://docs.databricks.com/aws/en/jobs/trigger-table-update)).

### The event log counts dropped rows, for its owner only

**Approach**: the event log of the `orders_st` streaming table is first read by its owner, on the `dbxlab-wh` warehouse. 
The `dbxlab-m03-writer` service principal then receives the permission to read the table and the permission to use the warehouse. 
It runs two queries through the Statement Execution API: reading the table, then reading its event log. The rejection of the second is expected.

#### As the owner

Reading the expectation metrics, to run on `dbxlab-wh`:
```sql
-- 16. Read the expectation metrics from the orders_st event log
SELECT timestamp, details:flow_progress:data_quality:expectations
FROM event_log(TABLE(dbxlab.m03.orders_st))
WHERE event_type = 'flow_progress';
```

Output of query #16:

| timestamp                | expectations                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------ |
| 2026-11-23T14:31:28.309Z | null                                                                                             |
| 2026-11-23T14:31:29.390Z | null                                                                                             |
| 2026-11-23T14:31:45.140Z | [{"name":"valid_amount","dataset":"dbxlab.m03.orders_st","passed_records":2,"failed_records":0}] |
| 2026-11-23T14:31:45.235Z | null                                                                                             |
| 2026-11-23T14:28:45.057Z | null                                                                                             |
| 2026-11-23T14:28:51.997Z | [{"name":"valid_amount","dataset":"dbxlab.m03.orders_st","passed_records":2,"failed_records":1}] |
| 2026-11-23T14:28:52.088Z | null                                                                                             |

The read permission on the table, granted to the service principal on `dbxlab-wh` (replace `<application-id>` with the value of the `SP_CLIENT_APP_ID` variable):
```sql
-- 17. Grant the service principal permission to read the orders_st table
GRANT SELECT ON TABLE dbxlab.m03.orders_st TO `<application-id>`;
```

#### As the service principal

The commands use the `DBXLAB_WORKSPACE_URL`, `SP_CLIENT_APP_ID` and `SP_CLIENT_SECRET` variables from the initialization Lab. If they are no longer set, rerun commands #11, #13, #15 and #17 from that Lab, but not #12, which would recreate the service principal.

The `CAN_USE` permission on the warehouse, granted to the service principal:
```bash
# 18. Get the ID of the dbxlab-wh warehouse
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 19. Grant the service principal CAN_USE on the warehouse
databricks permissions update warehouses $WH_ID -p dbxlab --json \
  '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'
```

Output of command #19:
```console
$ databricks permissions update warehouses $WH_ID -p dbxlab --json \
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
      "display_name": "dbxlab-m03-writer",
      "service_principal_name": "bf1de7b6-7d62-469c-bb63-49c5cb465bb8"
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

Requesting the service principal's token, then counting the rows of `orders_st`:
```bash
# 20. Get an OAuth access token for the service principal, without displaying it
export SP_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
  -d grant_type=client_credentials -d scope=all-apis | jq -r .access_token)

# 21. Count the rows of orders_st as the service principal (access expected)
curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
  -H "Content-Type: application/json" -d '{
    "warehouse_id": "'$WH_ID'",
    "statement": "SELECT count(*) FROM dbxlab.m03.orders_st",
    "wait_timeout": "30s"}' | jq '{state: .status.state, result: .result.data_array}'
```

Output of command #21:
```console
$ curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
>   -H "Content-Type: application/json" -d '{
>     "warehouse_id": "'$WH_ID'",
>     "statement": "SELECT count(*) FROM dbxlab.m03.orders_st",
>     "wait_timeout": "30s"}' | jq '{state: .status.state, result: .result.data_array}'
{
  "state": "SUCCEEDED",
  "result": [
    [
      "4"
    ]
  ]
}
```

Reading the event log as the service principal:
```bash
# 22. Read the orders_st event log as the service principal (rejection expected)
curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
  -H "Content-Type: application/json" -d '{
    "warehouse_id": "'$WH_ID'",
    "statement": "SELECT count(*) FROM event_log(TABLE(dbxlab.m03.orders_st))",
    "wait_timeout": "30s"}' | jq '{state: .status.state, error: .status.error}'
```

Output of command #22:
```console
$ curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
>   -H "Content-Type: application/json" -d '{
>     "warehouse_id": "'$WH_ID'",
>     "statement": "SELECT count(*) FROM event_log(TABLE(dbxlab.m03.orders_st))",
>     "wait_timeout": "30s"}' | jq '{state: .status.state, error: .status.error}'
{
  "state": "FAILED",
  "error": {
    "error_code": "BAD_REQUEST",
    "message": "PERMISSION_DENIED: User does not have permission to access event logs of `dbxlab`.`m03`.`orders_st`"
  }
}
```

Reading the result:
- **A summary per refresh**: at 14:28:51, the `valid_amount` expectation lets 2 rows through and drops 1, the -5 amount seen in the Lab on the standalone streaming table. At 14:31:45, 2 rows pass and none is dropped. The other `flow_progress` events have no quality summary (`null`). The rows are not sorted, because the query has no `ORDER BY`.
- **The service principal reads the table**: it has `SELECT` on the table, `USE CATALOG` and `USE SCHEMA` (granted in the Lab "Pushing two measurements over HTTP") and `CAN_USE` on the warehouse. The count succeeds: 4 rows, that is the 2 + 2 rows kept.
- **But not its event log**: the same identity gets `PERMISSION_DENIED`. The `event_log()` function "can be called only by the owner of a streaming table or materialized view". The `SELECT` permission on the table is not enough.

### What the system tables retain

**Approach**: the `system.lakeflow` system tables are queried to find the latest update of the `dbxlab-m03-cdc` pipeline, the one that included the late change, and the run of the `dbxlab-m03-disabled` job. Records generally arrive within the hour: if run too early, the queries return an empty or incomplete result.

The latest pipeline update, to read on `dbxlab-wh` (replace `<pipeline_id>` with the ID of the `dbxlab-m03-cdc` pipeline, the `PIP_ID` variable from its Lab):
```sql
-- 23. Read the latest update of the dbxlab-m03-cdc pipeline
SELECT update_id, update_type, trigger_type, result_state, period_start_time, period_end_time
FROM system.lakeflow.pipeline_update_timeline
WHERE pipeline_id = '<pipeline_id>'
ORDER BY period_start_time DESC
LIMIT 1;
```

Output of query #23:

| update_id                            | update_type | trigger_type | result_state | period_start_time        | period_end_time          |
| ------------------------------------ | ----------- | ------------ | ------------ | ------------------------ | ------------------------ |
| 110106b6-4a54-4a6d-83c4-a07c02777043 | REFRESH     | API_CALL     | COMPLETED    | 2026-11-25T10:45:36.521Z | 2026-11-25T10:46:10.543Z |

The job's tasks, to read on `dbxlab-wh` (replace `<job_id>` with the ID of the `dbxlab-m03-disabled` job, shown on the job's page):
```sql
-- 24. List the tasks run by the dbxlab-m03-disabled job
SELECT job_run_id, task_key, result_state, termination_code, period_start_time
FROM system.lakeflow.job_task_run_timeline
WHERE job_id = '<job_id>'
ORDER BY period_start_time, task_key;
```

Output of query #24:

| job_run_id      | task_key | result_state | termination_code | period_start_time        |
| --------------- | -------- | ------------ | ---------------- | ------------------------ |
| 151710977909114 | a        | SKIPPED      | DISABLED         | 2026-11-25T18:06:12.793Z |
| 151710977909114 | b        | SKIPPED      | DISABLED         | 2026-11-25T18:06:12.795Z |
| 151710977909114 | c        | SUCCEEDED    | SUCCESS          | 2026-11-25T18:06:12.796Z |

Reading the result:
- **The pipeline update**: the table keeps its type (`REFRESH`), its origin (`API_CALL`, the `start-update` command), its final state and its duration, here 34 seconds. The `pipelines get` command in the Lab only gave the state and the creation time.
- **The job run**: the `job_run_id` is the one returned by `run-now` in the Lab "A disabled task and what it causes". It shows the states from `get-run`: `a` and `b` skipped with the `DISABLED` code, `c` succeeded.
- **A timestamp per task**: the three tasks start 3 milliseconds apart. `a` and `b` are skipped without running, and `c` starts right away, without waiting.
- **A trace that does not depend on the object**: these rows are read by identifier, without a call to the job or pipeline API. They remain readable after the module is cleaned up, which deletes the job and the pipeline: a deletion is recorded as a new row, and these tables keep 395 days of history by default.

# Module cleanup

The cleanup deletes what the module created:
- the pipelines, including the connector's pipeline, `dbxlab_m03_rnacentral_pipeline`
- the jobs `dbxlab-m03-designer`, `dbxlab-m03-disabled` and `dbxlab-m03-on-update`
- the `dbxlab-m03-rtm` cluster
- the notebooks in the shared folder and the visual data prep file
- the `dbxlab-m03-writer` service principal
- the `dbxlab.m03` schema, the foreign catalog and the `dbxlab_m03_rnacentral` connection
- the local folder and the environment variables of the workstation.

The `dbxlab-wh` warehouse is only stopped, because the whole series uses it.

Commands:
```bash
# 1. Delete the module's pipelines (names containing dbxlab and m03, including dbxlab_m03_rnacentral_pipeline)
databricks pipelines list-pipelines -p dbxlab -o json \
  | jq -r '.[] | select((.name // "") | (contains("dbxlab") and contains("m03"))) | [.pipeline_id, .name] | @tsv' \
  | while IFS=$'\t' read -r id name; do
      if out=$(databricks pipelines delete "$id" -p dbxlab 2>&1); then
        echo "Suppression du pipeline $name ($id)... SUCCÈS"
      else
        echo "Suppression du pipeline $name ($id)... ÉCHEC : $out"
        break
      fi
    done

# 2. Delete the module's jobs
databricks jobs list -o json -p dbxlab \
  | jq -r '.[] | select((.settings.name // "") | (contains("dbxlab") and contains("m03"))) | [.job_id, .settings.name] | @tsv' \
  | while IFS=$'\t' read -r id name; do
      if out=$(databricks jobs delete "$id" -p dbxlab 2>&1); then
        echo "Suppression du job $name ($id)... SUCCÈS"
      else
        echo "Suppression du job $name ($id)... ÉCHEC : $out"
        break
      fi
    done

# 3. Permanently delete the module's classic cluster, if it exists
databricks clusters list -o json -p dbxlab \
  | jq -r '.[] | select((.cluster_name // "") | startswith("dbxlab-m03")) | [.cluster_id, .cluster_name] | @tsv' \
  | while IFS=$'\t' read -r id name; do
      if out=$(databricks clusters permanent-delete "$id" -p dbxlab 2>&1); then
        echo "Suppression du cluster $name ($id)... SUCCÈS"
      else
        echo "Suppression du cluster $name ($id)... ÉCHEC : $out"
        break
      fi
    done

# 4. Delete the module's shared folder and its notebooks
databricks workspace delete /Workspace/Shared/dbxlab/m03 --recursive -p dbxlab

# 5. Get the current user
ME=$(databricks current-user me -p dbxlab -o json | jq -r .userName)

# 6. Delete the visual data prep file, saved in the personal folder
databricks workspace delete "/Users/$ME/dbxlab-m03-designer.designer.ipynb" -p dbxlab

# 7. Delete the module's service principal, at the account level
databricks account service-principals list -o json --profile dbxlab-account \
  | jq -r '.[] | select(.displayName == "dbxlab-m03-writer") | [.id, .displayName] | @tsv' \
  | while IFS=$'\t' read -r sp_id sp_name; do
      if out=$(databricks account service-principals delete "$sp_id" --profile dbxlab-account 2>&1); then
        echo "Suppression du service principal $sp_name ($sp_id)... SUCCÈS"
      else
        echo "Suppression du service principal $sp_name ($sp_id)... ÉCHEC : $out"
        break
      fi
    done
```

SQL queries, to run on the `dbxlab-wh` warehouse before stopping it:
```sql
-- 8. Delete the m03 schema with its tables, volume and files
DROP SCHEMA IF EXISTS dbxlab.m03 CASCADE;

-- 9. Delete the foreign catalog (no data was copied into it)
DROP CATALOG IF EXISTS dbxlab_m03_rnacentral CASCADE;

-- 10. Delete the connection to the external database
DROP CONNECTION IF EXISTS dbxlab_m03_rnacentral;
```

Commands:
```bash
# 11. Get the SQL warehouse ID
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 12. Stop the SQL warehouse (it is kept for the following modules)
databricks warehouses stop "$WH_ID" -p dbxlab

# 13. Delete the module's local folder
cd ..
rm -rf m03

# 14. Delete the module's environment variables
unset DBXLAB_WORKSPACE_URL DBXLAB_WORKSPACE_ID DBXLAB_REGION ZEROBUS_ENDPOINT
unset SP_CLIENT_APP_ID SP_CLIENT_ID SP_CLIENT_SECRET SP_TOKEN ZB_TOKEN
unset WH_ID PAYLOAD NOW ME PIP_ID PIP_BIS_ID PIP_V_ID JOB_ID RUN_ID
```

# Summary

## What we did

In this module, we:
- copied an external PostgreSQL table with a query-based connector, with no rows dropped, because no cursor was NULL
- loaded JSON files in two passes with Auto Loader, each file being read only once, saw a new field stored in `_rescued_data` in `rescue` mode, and saw a serverless notebook reject a continuous trigger
- read an XML file with `read_files`, without a library, then loaded that file twice with `COPY INTO` without creating a duplicate
- pushed two measurements over HTTP into a table with Zerobus, using a service principal with OAuth M2M, then saw an unknown field and a wrong type rejected without anything being written 
- wrote an AUTO CDC flow in SCD 1 and SCD 2, and saw a late change ignored in SCD 1 but inserted in its place in the history in SCD 2
- created a second pipeline on the same tables without error, then saw its update fail, because a table is managed by only one pipeline
- ran the same pipeline with `from pyspark import pipelines as dp` and with `import dlt`, with the same result
- learned, through `EXPLAIN CREATE MATERIALIZED VIEW`, that a view would be refreshed incrementally without `LIMIT`, and that it would no longer be with one
- created a standalone streaming table in SQL, which only added the rows from the new file and dropped a negative amount through an expectation
- built a visual data prep in Lakeflow Designer, then read its `.designer.ipynb` file and the notebook task of its job
- ran a stream in Real-Time mode on a classic cluster, with a P99 latency of 1 ms on a `rate` source, then saw serverless reject it
- disabled a task, and saw the downstream task skipped with `ALL_SUCCESS` and run with `ALL_DONE`, even though the job ends with `SUCCESS`
- started a job by inserting a row into a table, less than 34 seconds after the insertion
- read the rows dropped by an expectation in the event log, then saw a service principal, which nevertheless reads the table, be denied access to the event log
- queried the `system.lakeflow` system tables for a pipeline's updates and a job's tasks

## My point of view

This module shows that Lakeflow covers the chain from ingestion to orchestration, but that several of its limits only appear at run time. 

Here is what I take away:
- **A source is only assessed after reading the connector's limits page**
    - Status varies from one connector to another, and a query-based connector does not ingest rows whose cursor is NULL. 
    - Before promising a complete copy, check the connector's status and count the NULL cursors at the source.
- **A table's schema does not change without our knowledge**
    - Zerobus rejects any unknown field, and Auto Loader in `rescue` mode sets new fields aside. 
    - Evolving the schema remains an explicit decision, made on the table before producers send the new field.
- **`SEQUENCE BY` sets the order of changes** 
    - A late change is ignored in SCD 1 and reinserted into the history in SCD 2. 
    - The sequence column must reflect the actual order of changes at the source: choosing it is a design decision.
- **What can be checked beforehand should be** 
    - A second pipeline on an already managed table is created without error and only fails at its first update. 
    - By contrast, `EXPLAIN CREATE MATERIALIZED VIEW` tells you before creation whether the refresh will be incremental: add it to the code review.
- **Real-Time mode is paid for in dedicated compute**
    - It requires a classic cluster, without autoscaling, Photon or spot instances, and serverless rejects it in notebooks. 
    - Reserve it for flows where sub-second latency has business value, with Kafka or Kinesis as the source. Micro-batch is enough for the rest.
- **A successful job does not say what ran** 
    - The Lab job ends with `SUCCESS` although two of its three tasks were skipped. 
    - Monitoring must read the status of the tasks in addition to that of the job.
- **Data quality is visible only to the owner.** 
    - A service principal that reads the table does not read its event log. 
    - For shared monitoring, plan to use the `pipeline_events` system table (in Beta) or a copy of the event log.
    - System table latency also has to be taken into account: to react to a failure, the job notification remains the preferred route.

# Glossary

- **AUTO CDC**: Pipeline feature that applies a stream of changes to a target table, without a hand-written `MERGE`.
- **Query-based connector**: Ingestion connector that queries the source and reads the rows whose cursor column exceeds the last value retained.
- **Expectation**: Data quality rule declared in a pipeline and enforced by the engine.
- **Idempotent**: Describes an operation that can be rerun without changing the result already obtained.
- **SCD (Slowly Changing Dimension)**: Management of changes in a dimension. In SCD 1, the new value replaces the old one; in SCD 2, each version is kept with its validity period.
- **Zerobus Ingest**: Producer-initiated ingestion API that writes directly to a Unity Catalog Delta table.

# Appendix: commands by section

Each block repeats the commands, queries or code of a Lab, without their results, in the order they appear in the article. Read the section before running it, and go step by step to compare your results with those in the article. If a command waits for input, the lines pasted after it may not run as expected.

> [!Note]
> The commands in the [Module cleanup](#module-cleanup) section are intentionally absent from this appendix, because they delete objects.

## Module initialization

Back to the section: [Lab: module initialization](#lab-module-initialization).

- Required permissions: user allowed to modify the warehouse for its tags, and workspace admin for the service principal.
- If the `workspace-access` entitlement does not appear at command #12, add it before continuing, because Zerobus requires it.
- Command #17 can be replaced by the interface (account admin), as described in the section.

Commands:
```bash
# 1. Define the tag to set
TAG_KEY="module"
TAG_VALUE="m03"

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

# 5. Update the warehouse tags
databricks warehouses edit "$WH_ID" -p dbxlab --json "$PAYLOAD"

# 6. Stop the warehouse
databricks warehouses stop "$WH_ID" -p dbxlab
```

SQL queries:
```sql
-- 7. Create the module schema
CREATE SCHEMA IF NOT EXISTS dbxlab.m03 COMMENT 'dbxlab - module m03';

-- 8. Create the file drop volume
CREATE VOLUME IF NOT EXISTS dbxlab.m03.landing COMMENT 'dbxlab - module m03 (landing files)';
```

Commands:
```bash
# 9. Create the module folder in the shared workspace
databricks workspace mkdirs /Workspace/Shared/dbxlab/m03 -p dbxlab

# 10. Create the module's local folder and move into it
mkdir m03 && cd m03
```

Commands:
```bash
# 11. Get the workspace URL, ID and region (used by the Zerobus Lab)
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
export DBXLAB_WORKSPACE_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.workspace_id.value')
export DBXLAB_REGION=$(databricks metastores summary -p dbxlab -o json | jq -r '.region')

# 12. Create the dbxlab-m03-writer service principal and check its entitlements
databricks service-principals create --display-name dbxlab-m03-writer -p dbxlab -o json \
  | jq '{id, applicationId, displayName, entitlements}'

# 13. Get the applicationId (OAuth client ID)
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m03-writer'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 14. Check the applicationId
echo $SP_CLIENT_APP_ID

# 15. Get the service principal's ID in the workspace
export SP_CLIENT_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m03-writer'" \
  -o json -p dbxlab | jq -r '.[0] | .id')

# 16. Check the ID
echo $SP_CLIENT_ID

# 17. Create a secret valid for 5 days (432,000 seconds) and keep it in SP_CLIENT_SECRET
export SP_CLIENT_SECRET=$(databricks service-principal-secrets-proxy create "$SP_CLIENT_ID" --lifetime "432000s" -o json --profile dbxlab | jq -r '.secret')
```

## Ingestion: query-based connector

Back to the section: [A query-based connector on an external database](#a-query-based-connector-on-an-external-database).

- Between the two blocks, create the pipeline in the interface and wait for its run to finish, as the Lab describes.

SQL queries (replace `<host>`, `<user>` and `<password>` with the values from the RNAcentral page):
```sql
-- 1. Create the connection to RNAcentral
CREATE CONNECTION dbxlab_m03_rnacentral TYPE postgresql
OPTIONS (host '<host>', port '5432', user '<user>', password '<password>');

-- 2. Create the foreign catalog on the pfmegrnargs database
CREATE FOREIGN CATALOG dbxlab_m03_rnacentral USING CONNECTION dbxlab_m03_rnacentral
OPTIONS (database 'pfmegrnargs');

-- 3. List the schemas of the foreign catalog
SHOW SCHEMAS IN dbxlab_m03_rnacentral;

-- 4. List the tables of the rnacen schema
SHOW TABLES IN dbxlab_m03_rnacentral.rnacen;

-- 5. Describe the xref_p59 table
DESCRIBE TABLE dbxlab_m03_rnacentral.rnacen.xref_p59;

-- 6. Count the rows of the xref_p59 table
SELECT count(*) FROM dbxlab_m03_rnacentral.rnacen.xref_p59;
```

SQL queries:
```sql
-- 7. Count the rows of the source table rnacen.xref_p59, and those whose cursor is NULL
SELECT count(*) AS source_total, count_if(timestamp IS NULL) AS source_curseur_null
FROM dbxlab_m03_rnacentral.rnacen.xref_p59;

-- 8. Count the rows of the destination table m03.xref_p59
SELECT count(*) AS destination_total FROM dbxlab.m03.xref_p59;
```

## Ingestion: Auto Loader

Back to the section: [Two passes, each file read once](#two-passes-each-file-read-once).

- The Python code runs in a serverless notebook. The Bash commands run on the workstation.
- Run cell #14, then command #15, then cell #14 again.
- Cell #16 is rejected on purpose.

Commands:
```bash
# 9. Move into the local module folder (not needed if you are already there)
cd m03

# 10. Create the test files (events-3.json adds a new field, humidity)
printf 'order_id,city,amount\n1,Lyon,40\n2,Nantes,-5\n3,Paris,12\n' > orders-1.csv
printf 'order_id,city,amount\n4,Lille,7\n5,Lyon,30\n' > orders-2.csv
printf '{"device":"d1","temp":21.5}\n{"device":"d2","temp":19.0}\n' > events-1.json
printf '{"device":"d1","temp":22.0}\n' > events-2.json
printf '{"device":"d3","temp":18.5,"humidity":40}\n' > events-3.json
cat > orders.xml <<'EOF'
<orders>
  <order><id>1</id><amount>40</amount></order>
  <order><id>2</id><amount>abc</amount></order>
  <order><id>3</id><amount>12</amount><extra>unexpected</extra></order>
</orders>
EOF

# 11. Create the volume subfolders and copy the files into them
databricks fs mkdir dbfs:/Volumes/dbxlab/m03/landing/orders -p dbxlab
databricks fs cp orders-1.csv dbfs:/Volumes/dbxlab/m03/landing/orders/orders-1.csv -p dbxlab
databricks fs mkdir dbfs:/Volumes/dbxlab/m03/landing/events -p dbxlab
databricks fs cp events-1.json dbfs:/Volumes/dbxlab/m03/landing/events/events-1.json -p dbxlab
databricks fs cp events-2.json dbfs:/Volumes/dbxlab/m03/landing/events/events-2.json -p dbxlab
databricks fs mkdir dbfs:/Volumes/dbxlab/m03/landing/xml -p dbxlab
databricks fs cp orders.xml dbfs:/Volumes/dbxlab/m03/landing/xml/orders.xml -p dbxlab

# 12. List the contents of the volume
databricks fs ls dbfs:/Volumes/dbxlab/m03/landing/ -l -p dbxlab
```

If there is a problem, delete the subfolders before rerunning commands #11 and #12.

Commands:
```bash
# 13. Delete the volume subfolders (only to start over)
databricks fs rm dbfs:/Volumes/dbxlab/m03/landing/orders --recursive -p dbxlab
databricks fs rm dbfs:/Volumes/dbxlab/m03/landing/events --recursive -p dbxlab
databricks fs rm dbfs:/Volumes/dbxlab/m03/landing/xml --recursive -p dbxlab
```


The Python code to run in a serverless notebook:
```python
# 14. Load the JSON files from the events folder with Auto Loader, then read the table
q = (spark.readStream.format("cloudFiles")
      # Source file format
      .option("cloudFiles.format", "json")
      # Location of the inferred schema
      .option("cloudFiles.schemaLocation", "/Volumes/dbxlab/m03/landing/_schema/events")
      # Never evolve the schema: new fields go into _rescued_data
      .option("cloudFiles.schemaEvolutionMode", "rescue")
      .load("/Volumes/dbxlab/m03/landing/events/")
      .writeStream
      # Checkpoint location, which keeps the list of files already read
      .option("checkpointLocation", "/Volumes/dbxlab/m03/landing/_checkpoint/events")
      # Process the files present, then stop
      .trigger(availableNow=True)
      .toTable("dbxlab.m03.events_al"))
q.awaitTermination()

display(spark.sql("SELECT * FROM dbxlab.m03.events_al"))
```

The command:
```bash
# 15. Drop the events-3.json file
databricks fs cp events-3.json dbfs:/Volumes/dbxlab/m03/landing/events/events-3.json -p dbxlab
```

The Python code to run in the same notebook:
```python
# 16. The same stream, with a processingTime trigger (rejection expected on serverless)
(spark.readStream.format("cloudFiles")
  .option("cloudFiles.format", "json")
  .option("cloudFiles.schemaLocation", "/Volumes/dbxlab/m03/landing/_schema/events_pt")
  .load("/Volumes/dbxlab/m03/landing/events/")
  .writeStream
  .option("checkpointLocation", "/Volumes/dbxlab/m03/landing/_checkpoint/events_pt")
  .trigger(processingTime="10 seconds")
  .toTable("dbxlab.m03.events_pt"))
```

## Ingestion: XML and COPY INTO

Back to the section: [XML without a library, and idempotent COPY INTO](#xml-without-a-library-and-idempotent-copy-into).

- Query 18 is rejected on purpose: run the queries one at a time.

SQL queries:
```sql
-- 17. Read the XML file with the rowTag option (one row per order tag)
SELECT * FROM read_files('/Volumes/dbxlab/m03/landing/xml/', format => 'xml', rowTag => 'order');

-- 18. Read the XML file without the rowTag option (rejection expected)
SELECT * FROM read_files('/Volumes/dbxlab/m03/landing/xml/', format => 'xml');

-- 19. Create the orders_xml table without columns: its schema will come from the load
CREATE TABLE IF NOT EXISTS dbxlab.m03.orders_xml;

-- 20. Load the XML file into the orders_xml table, letting its schema evolve
COPY INTO dbxlab.m03.orders_xml
FROM '/Volumes/dbxlab/m03/landing/xml/'
FILEFORMAT = XML
FORMAT_OPTIONS ('rowTag' = 'order', 'mergeSchema' = 'true')
COPY_OPTIONS ('mergeSchema' = 'true');

-- 21. Rerun the same load (nothing is loaded)
COPY INTO dbxlab.m03.orders_xml
FROM '/Volumes/dbxlab/m03/landing/xml/'
FILEFORMAT = XML
FORMAT_OPTIONS ('rowTag' = 'order', 'mergeSchema' = 'true')
COPY_OPTIONS ('mergeSchema' = 'true');

-- 22. Count the rows after both loads
SELECT count(*) FROM dbxlab.m03.orders_xml;
```

## Ingestion: Zerobus

Back to the section: [Pushing two measurements over HTTP](#pushing-two-measurements-over-http).

- Commands #23 and #24 are only needed if the `SP_CLIENT_APP_ID` variable is no longer set.
- The commands also use `SP_CLIENT_SECRET` and the `DBXLAB_*` variables from the initialization.
- The token is valid for one hour.

Commands (if the `SP_CLIENT_APP_ID` variable is no longer set in your terminal):
```bash
# 23. Get the service principal's applicationId
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m03-writer'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 24. Check the applicationId
echo $SP_CLIENT_APP_ID
```

SQL queries (replace `<application-id>` with the value of the `SP_CLIENT_APP_ID` variable):
```sql
-- 25. Create the sensor table
CREATE TABLE dbxlab.m03.sensor (device STRING, temp DOUBLE, ts BIGINT);

-- 26. Grant the service principal permission to use the catalog
GRANT USE CATALOG ON CATALOG dbxlab TO `<application-id>`;

-- 27. Grant the service principal permission to use the schema
GRANT USE SCHEMA ON SCHEMA dbxlab.m03 TO `<application-id>`;

-- 28. Grant the service principal read and write access on the table
GRANT SELECT, MODIFY ON TABLE dbxlab.m03.sensor TO `<application-id>`;
```

Commands:
```bash
# 29. Move into the local module folder (not needed if you are already there)
cd m03

# 30. Describe the permissions requested for Zerobus writes
AUTHZ='[
 {"type":"unity_catalog_privileges","privileges":["USE CATALOG"],"object_type":"CATALOG","object_full_path":"dbxlab"},
 {"type":"unity_catalog_privileges","privileges":["USE SCHEMA"],"object_type":"SCHEMA","object_full_path":"dbxlab.m03"},
 {"type":"unity_catalog_privileges","privileges":["SELECT","MODIFY"],"object_type":"TABLE",
  "object_full_path":"dbxlab.m03.sensor","operations":["zerobuswrite"]}
]'

# 31. Request the service principal's token (valid for one hour, never displayed)
export ZB_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
  -d grant_type=client_credentials \
  -d scope=all-apis \
  -d resource="api://databricks/workspaces/$DBXLAB_WORKSPACE_ID/zerobusDirectWriteApi" \
  --data-urlencode authorization_details="$AUTHZ" | jq -r .access_token)

# 32. Check that the token is not empty (a failure gives null, that is 4 characters)
echo "token length: ${#ZB_TOKEN}"

# 33. Build the Zerobus access point address
export ZEROBUS_ENDPOINT="https://$DBXLAB_WORKSPACE_ID.zerobus.$DBXLAB_REGION.cloud.databricks.com"

# 34. Note the send time, in milliseconds
NOW=$(date -u +%s%3N); echo "sent at $NOW"

# 35. Send two measurements to the Zerobus access point (expected response: {} and HTTP 200)
curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
  -d "[{\"device\":\"d1\",\"temp\":21.5,\"ts\":$NOW},{\"device\":\"d2\",\"temp\":19.0,\"ts\":$NOW}]"
```

The SQL query:
```sql
-- 36. Count the rows received, and compare the send time with the query time
SELECT count(*) AS n, max(ts) AS last_ts, unix_millis(current_timestamp()) AS now_ms FROM dbxlab.m03.sensor;
```

## Ingestion: schema rejection

Back to the section: [The schema does not change](#the-schema-does-not-change).

- Both sends are rejected on purpose. They use the token from the previous Lab.

Commands:
```bash
# 37. Send a measurement with a field absent from the table (rejection expected)
curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
  -d '[{"device":"d3","temp":20.0,"ts":1,"humidity":40}]'

# 38. Send a measurement with a non-numeric value in the temp column (note the response)
curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
  -d '[{"device":"d4","temp":"chaud","ts":2}]'
```

## Pipelines: source of the changes

Back to the section: [Declarative pipelines: AUTO CDC, materialized views, streaming tables, Designer](#declarative-pipelines-auto-cdc-materialized-views-streaming-tables-designer).

SQL queries:
```sql
-- 1. Create the cdc_src table
CREATE TABLE dbxlab.m03.cdc_src (id INT, name STRING, city STRING, operation STRING, seq INT);

-- 2. Load data into the cdc_src table
INSERT INTO dbxlab.m03.cdc_src VALUES
  (1, 'Ana', 'Lyon',   'INSERT', 1),
  (2, 'Bo',  'Nantes', 'INSERT', 2),
  (1, 'Ana', 'Paris',  'UPDATE', 6);
```

## Pipelines: AUTO CDC

Back to the section: [A late update does not rewrite the present](#a-late-update-does-not-rewrite-the-present).

- Wait for the `COMPLETED` state (commands #9 and #14) before reading the tables, rerunning the status command if needed.

Commands:
```bash
# 3. Move into the local module folder (not needed if you are already there)
cd m03

# 4. Create the cdc.sql file, with two targets: SCD 1 and SCD 2
cat > cdc.sql <<'EOF'
CREATE OR REFRESH STREAMING TABLE customers_scd1;
CREATE FLOW apply_cdc_1 AS AUTO CDC INTO customers_scd1
FROM stream(dbxlab.m03.cdc_src)
KEYS (id)
APPLY AS DELETE WHEN operation = 'DELETE'
-- This column sets the order of changes, whatever the order of arrival
SEQUENCE BY seq
COLUMNS * EXCEPT (operation, seq)
STORED AS SCD TYPE 1;

CREATE OR REFRESH STREAMING TABLE customers_scd2;
CREATE FLOW apply_cdc_2 AS AUTO CDC INTO customers_scd2
FROM stream(dbxlab.m03.cdc_src)
KEYS (id)
APPLY AS DELETE WHEN operation = 'DELETE'
SEQUENCE BY seq
COLUMNS * EXCEPT (operation, seq)
-- Keep the history, with the __START_AT and __END_AT columns
STORED AS SCD TYPE 2;
EOF

# 5. Import the cdc.sql file into the workspace, as a notebook
databricks workspace import /Workspace/Shared/dbxlab/m03/cdc --file cdc.sql --format SOURCE --language SQL -p dbxlab

# 6. Create the dbxlab-m03-cdc pipeline (schema replaces target, which is deprecated; serverless is the recommended value)
PIP_ID=$(databricks pipelines create -p dbxlab -o json --json '{
  "name": "dbxlab-m03-cdc",
  "catalog": "dbxlab",
  "schema": "m03",
  "serverless": true,
  "development": true,
  "libraries": [{"notebook": {"path": "/Workspace/Shared/dbxlab/m03/cdc"}}],
  "tags": {"project": "dbxlab", "module": "m03"}
}' | jq -r '.pipeline_id')

# 7. Check that the ID is not empty (a failure gives null, that is 4 characters)
echo "length: ${#PIP_ID}"

# 8. Start an update of the pipeline
databricks pipelines start-update $PIP_ID -p dbxlab

# 9. Check the status of the pipeline and its latest update (wait for COMPLETED)
databricks pipelines get $PIP_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
```

SQL queries:
```sql
-- 10. Read the customers_scd1 table
SELECT * FROM dbxlab.m03.customers_scd1 ORDER BY id;

-- 11. Read the customers_scd2 table, version by version
SELECT * FROM dbxlab.m03.customers_scd2 ORDER BY id, __START_AT;
```

SQL query:
```sql
-- 12. Insert a late change for Ana and a deletion for Bo
INSERT INTO dbxlab.m03.cdc_src VALUES (1, 'Ana', 'Lille', 'UPDATE', 5), (2, NULL, NULL, 'DELETE', 7);
```

Commands:
```bash
# 13. Rerun an update of the pipeline
databricks pipelines start-update $PIP_ID -p dbxlab

# 14. Check the status of the pipeline and its latest update (wait for COMPLETED)
databricks pipelines get $PIP_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
```

SQL queries:
```sql
-- 15. Read the customers_scd1 table after the update
SELECT * FROM dbxlab.m03.customers_scd1 ORDER BY id;

-- 16. Read the customers_scd2 table after the update
SELECT * FROM dbxlab.m03.customers_scd2 ORDER BY id, __START_AT;
```

## Pipelines: one table, one pipeline

Back to the section: [A table has only one pipeline](#a-table-has-only-one-pipeline).

- The failure of the second pipeline's update is expected.

Commands:
```bash
# 17. Create the dbxlab-m03-cdc-bis pipeline, on the same notebook
PIP_BIS_ID=$(databricks pipelines create -p dbxlab -o json --json '{
  "name": "dbxlab-m03-cdc-bis",
  "catalog": "dbxlab",
  "schema": "m03",
  "serverless": true,
  "development": true,
  "libraries": [{"notebook": {"path": "/Workspace/Shared/dbxlab/m03/cdc"}}],
  "tags": {"project": "dbxlab", "module": "m03"}
}' | jq -r '.pipeline_id')

# 18. Check that the ID is not empty (a failure gives null, that is 4 characters)
echo "length: ${#PIP_BIS_ID}"

# 19. Start a pipeline update (failure expected)
databricks pipelines start-update $PIP_BIS_ID -p dbxlab

# 20. Check the status of the pipeline and its latest update
databricks pipelines get $PIP_BIS_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
```

## Pipelines: import dlt

Back to the section: [import dlt still works](#import-dlt-still-works).

- Wait for the `COMPLETED` state of both pipelines before reading the tables.

Commands:
```bash
# 21. Move into the local module folder (not needed if you are already there)
cd m03

# 22. Create the city_dp.py file, with the new pyspark.pipelines module
cat > city_dp.py <<'EOF'
from pyspark import pipelines as dp

@dp.table(comment="Customers per city, new module name")
def city_count_dp():
    return spark.read.table("dbxlab.m03.customers_scd1").groupBy("city").count()
EOF

# 23. Create the city_dlt.py file, with the legacy dlt module
cat > city_dlt.py <<'EOF'
import dlt

@dlt.table(comment="Customers per city, legacy module name")
def city_count_dlt():
    return spark.read.table("dbxlab.m03.customers_scd1").groupBy("city").count()
EOF

# 24. Import the two files as notebooks and create one pipeline for each
for v in dp dlt; do
    databricks workspace import /Workspace/Shared/dbxlab/m03/city_$v --file city_$v.py --format SOURCE --language PYTHON --overwrite -p dbxlab
    PIP_V_ID=$(databricks pipelines create -p dbxlab -o json --json "{
        \"name\": \"dbxlab-m03-city-$v\", \"catalog\": \"dbxlab\", \"schema\": \"m03\", \"serverless\": true, \"development\": true,
        \"tags\": {\"project\": \"dbxlab\", \"module\": \"m03\"},
        \"libraries\": [{\"notebook\": {\"path\": \"/Workspace/Shared/dbxlab/m03/city_$v\"}}]}" | jq -r '.pipeline_id')
    echo "Création du pipeline dbxlab-m03-city-$v ($PIP_V_ID) ..."
done

# 25. Start an update of both pipelines
for v in dp dlt; do
    PIP_V_ID=$(databricks pipelines list-pipelines -p dbxlab -o json \
        | jq -r '.[] | select(.name == "dbxlab-m03-city-'$v'") | .pipeline_id')
    echo "Exécution du pipeline dbxlab-m03-city-$v ($PIP_V_ID)..."
    databricks pipelines start-update $PIP_V_ID -p dbxlab
done

# 26. Check the status of both pipelines and their latest update (wait for COMPLETED)
for v in dp dlt; do
    PIP_V_ID=$(databricks pipelines list-pipelines -p dbxlab -o json \
        | jq -r '.[] | select(.name == "dbxlab-m03-city-'$v'") | .pipeline_id')
    echo "Etat du pipeline dbxlab-m03-city-$v ($PIP_V_ID)..."
    databricks pipelines get $PIP_V_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
done
```

SQL queries:
```sql
-- 27. Read the city_count_dp table
SELECT * FROM dbxlab.m03.city_count_dp;

-- 28. Read the city_count_dlt table
SELECT * FROM dbxlab.m03.city_count_dlt;
```

## Pipelines: incremental refresh

Back to the section: [Checking before creating whether the refresh will be incremental](#checking-before-creating-whether-the-refresh-will-be-incremental).

SQL queries:
```sql
-- 29. Evaluate the view without LIMIT (incremental refresh expected)
EXPLAIN CREATE MATERIALIZED VIEW dbxlab.m03.mv_city AS
SELECT city, count(*) AS n FROM dbxlab.m03.cdc_src GROUP BY city;

-- 30. Evaluate the same view with LIMIT 1 (OPERATOR_NOT_INCREMENTALIZABLE expected)
EXPLAIN CREATE MATERIALIZED VIEW dbxlab.m03.mv_city AS
SELECT city, count(*) AS n FROM dbxlab.m03.cdc_src GROUP BY city LIMIT 1;
```

## Pipelines: streaming table

Back to the section: [A standalone streaming table only reads what is new](#a-standalone-streaming-table-only-reads-what-is-new).

SQL queries:
```sql
-- 31. Create the orders_st streaming table, with a data quality rule on the amount
CREATE OR REFRESH STREAMING TABLE dbxlab.m03.orders_st (
  CONSTRAINT valid_amount EXPECT (amount > 0) ON VIOLATION DROP ROW
) AS SELECT * FROM STREAM read_files(
  '/Volumes/dbxlab/m03/landing/orders/', format => 'csv', header => true);

-- 32. Read the orders_st table
SELECT * FROM dbxlab.m03.orders_st;

-- 33. Describe the orders_st table (type inferred for amount)
DESCRIBE TABLE dbxlab.m03.orders_st;
```

Commands:
```bash
# 34. Move into the local module folder (not needed if you are already there)
cd m03

# 35. Drop the orders-2.csv file into the volume
databricks fs cp orders-2.csv dbfs:/Volumes/dbxlab/m03/landing/orders/orders-2.csv -p dbxlab
```

SQL queries:
```sql
-- 36. Refresh the orders_st streaming table
REFRESH STREAMING TABLE dbxlab.m03.orders_st;

-- 37. Read the orders_st table after the refresh
SELECT * FROM dbxlab.m03.orders_st;
```

## Pipelines: Lakeflow Designer

Back to the section: [A visual data prep and its code](#a-visual-data-prep-and-its-code).

- Create the prep first and schedule it from the interface: these commands read the job created that way.
- The excerpts of the code generated by Designer, to be read rather than run, are not repeated here.

Commands:
```bash
# 38. Get the ID of the dbxlab-m03-designer job
JOB_ID=$(databricks jobs list --name dbxlab-m03-designer -p dbxlab -o json | jq -r '.[] | .job_id')

# 39. Check that the ID is not empty
echo "length: ${#JOB_ID}"

# 40. Read the job's task, without its parameters
databricks jobs get $JOB_ID -p dbxlab -o json | jq '.settings.tasks[] | del(.notebook_task.base_parameters)'
```

## Real-time: fake real-time source

Back to the section: [Real-Time mode on a fake real-time source](#real-time-mode-on-a-fake-real-time-source).

- The Python code runs in a notebook attached to the `dbxlab-m03-rtm` cluster. Stop the cell after one minute.

Commands:
```bash
# 1. Move into the local module folder (not needed if you are already there)
cd m03

# 2. Get the current user
ME=$(databricks current-user me -p dbxlab -o json | jq -r .userName)

# 3. Create the dbxlab-m03-rtm.json file, which describes the cluster
#    - DEDICATED: a single user; runtime_engine STANDARD: Photon disabled
#    - spark_conf: enables Real-Time mode; single node: no autoscaling
#    - m5d.large: 2 vCPUs, that is 2 task slots for the source's 2 partitions
cat > "dbxlab-m03-rtm.json" <<EOF
{
  "cluster_name": "dbxlab-m03-rtm",
  "spark_version": "18.x-scala2.13",
  "node_type_id": "m5d.large",
  "kind": "CLASSIC_PREVIEW",
  "is_single_node": true,
  "data_security_mode": "DATA_SECURITY_MODE_DEDICATED",
  "single_user_name": "$ME",
  "runtime_engine": "STANDARD",
  "spark_conf": {"spark.databricks.streaming.realTimeMode.enabled": "true"},
  "autotermination_minutes": 10,
  "custom_tags": {"project": "dbxlab", "module": "m03"}
}
EOF

# 4. Create the cluster
databricks clusters create --json @"dbxlab-m03-rtm.json" -p dbxlab -o json | jq '{cluster_id}'
```

The Python code to run in a notebook attached to the `dbxlab-m03-rtm` cluster:
```python
# 5. Read a rate source on two partitions and display it in Real-Time mode
inputDF = (spark.readStream.format("rate")
           # Two partitions, so two tasks in parallel
           .option("numPartitions", 2)
           # One row generated per second
           .option("rowsPerSecond", 1)
           .load())

display(inputDF.writeStream
    .format("console")
    # Real-Time mode only accepts the update mode
    .outputMode("update")
    # Real-time trigger, with 5-second batches
    .trigger(realTime="5 seconds")
    .start())
```

## Real-time: rejected on serverless

Back to the section: [Real-Time mode rejected on serverless](#real-time-mode-rejected-on-serverless).

- In a serverless notebook, run one cell per number: cells #7 and #8 are rejected on purpose.

The Python code to run in a serverless notebook, one cell per number:
```python
# 6. Read the same rate source, on two partitions
inputDF = (spark.readStream.format("rate")
           .option("numPartitions", 2)
           .option("rowsPerSecond", 1)
           .load())

# 7. Enable Real-Time mode in the session (rejection expected)
spark.conf.set("spark.databricks.streaming.realTimeMode.enabled", "true")

# 8. Start the stream with a real-time trigger (rejection expected)
display(inputDF.writeStream # expected: refused on serverless
    .format("console")
    .outputMode("update")
    .trigger(realTime="5 seconds") # This is where serverless blocks
    .start())
```

## Orchestration: disabled task

Back to the section: [A disabled task and what it causes](#a-disabled-task-and-what-it-causes).

Commands:
```bash
# 1. Move into the local module folder (not needed if you are already there)
cd m03

# 2. Create a minimal notebook, reduced to its header
echo "# Databricks notebook source" > noop.py

# 3. Import the notebook into the shared module folder
databricks workspace import /Workspace/Shared/dbxlab/m03/noop --file noop.py --format SOURCE --language PYTHON --overwrite -p dbxlab

# 4. Create the job-disabled.json file, which describes the job
#    - a: disabled
#    - b: default condition ALL_SUCCESS
#    - c: condition ALL_DONE, a disabled task counts as completed
cat > job-disabled.json <<'EOF'
{
  "name": "dbxlab-m03-disabled",
  "tags": {"project": "dbxlab", "module": "m03"},
  "tasks": [
    {
      "task_key": "a",
      "disabled": true,
      "notebook_task": {
        "notebook_path": "/Workspace/Shared/dbxlab/m03/noop"
      }
    },
    {
      "task_key": "b",
      "depends_on": [
        {
          "task_key": "a"
        }
      ],
      "run_if": "ALL_SUCCESS",
      "notebook_task": {
        "notebook_path": "/Workspace/Shared/dbxlab/m03/noop"
      }
    },
    {
      "task_key": "c",
      "depends_on": [
        {
          "task_key": "a"
        }
      ],
      "run_if": "ALL_DONE",
      "notebook_task": {
        "notebook_path": "/Workspace/Shared/dbxlab/m03/noop"
      }
    }
  ]
}
EOF

# 5. Create the job and keep its ID
JOB_ID=$(databricks jobs create --json @job-disabled.json -p dbxlab -o json | jq -r '.job_id')

# 6. Check that the ID is not empty
echo "length: ${#JOB_ID}"

# 7. Start the job and wait for the run to finish
databricks jobs run-now $JOB_ID -p dbxlab -o json | jq '{run_id, state}'

# 8. Get the ID of the job's most recent run
RUN_ID=$(databricks jobs list-runs --job-id $JOB_ID -p dbxlab -o json | jq -r '.[0].run_id')

# 9. Read the status of each task in the run
databricks jobs get-run $RUN_ID -p dbxlab -o json | jq '.tasks[] | {task_key, state}'
```

## Orchestration: table trigger

Back to the section: [A job started by a table update](#a-job-started-by-a-table-update).

- Rerun command #15 until a run appears.

Commands:
```bash
# 10. Move into the local module folder (not needed if you are already there)
cd m03

# 11. Create the job-trigger.json file, which describes the job
#    - table_update: start the job when the table's data changes
#    - min_time_between_triggers_seconds: wait at least 60 seconds after the end of the previous run
cat > job-trigger.json <<'EOF'
{"name": "dbxlab-m03-on-update",
 "tags": {"project": "dbxlab", "module": "m03"},
 "trigger": {"pause_status": "UNPAUSED",
             "table_update": {"table_names": ["dbxlab.m03.orders_xml"],
                              "condition": "ANY_UPDATED",
                              "min_time_between_triggers_seconds": 60}},
 "tasks": [{"task_key": "noop", "condition_task": {"op": "EQUAL_TO", "left": "1", "right": "1"}}]}
EOF

# 12. Create the job and keep its ID
JOB_ID=$(databricks jobs create --json @job-trigger.json -p dbxlab -o json | jq -r '.job_id')

# 13. Record the UTC time before changing the table
date -u +%T
```

SQL query:
```sql
-- 14. Insert a row into the watched table
INSERT INTO dbxlab.m03.orders_xml (id, amount) VALUES (4, 9);
```

The command, to rerun until a run appears:
```bash
# 15. List the job's runs
databricks jobs list-runs --job-id $JOB_ID -p dbxlab -o json | jq '.[] | {run_id, start_time, trigger}'
```

## Observability: event log

Back to the section: [The event log counts dropped rows, for its owner only](#the-event-log-counts-dropped-rows-for-its-owner-only).

- In query #17, replace `<application-id>` with the value of the `SP_CLIENT_APP_ID` variable.
- The commands use the `DBXLAB_WORKSPACE_URL`, `SP_CLIENT_APP_ID` and `SP_CLIENT_SECRET` variables from the initialization. The Lab explains how to set them again.
- Command #22 is rejected on purpose.

SQL queries, to run on `dbxlab-wh` (replace `<application-id>` with the value of the `SP_CLIENT_APP_ID` variable):
```sql
-- 16. Read the expectation metrics from the orders_st event log
SELECT timestamp, details:flow_progress:data_quality:expectations
FROM event_log(TABLE(dbxlab.m03.orders_st))
WHERE event_type = 'flow_progress';

-- 17. Grant the service principal permission to read the orders_st table
GRANT SELECT ON TABLE dbxlab.m03.orders_st TO `<application-id>`;
```

Commands:
```bash
# 18. Get the ID of the dbxlab-wh warehouse
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 19. Grant the service principal CAN_USE on the warehouse
databricks permissions update warehouses $WH_ID -p dbxlab --json \
  '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'

# 20. Get an OAuth access token for the service principal, without displaying it
export SP_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
  -d grant_type=client_credentials -d scope=all-apis | jq -r .access_token)

# 21. Count the rows of orders_st as the service principal (access expected)
curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
  -H "Content-Type: application/json" -d '{
    "warehouse_id": "'$WH_ID'",
    "statement": "SELECT count(*) FROM dbxlab.m03.orders_st",
    "wait_timeout": "30s"}' | jq '{state: .status.state, result: .result.data_array}'

# 22. Read the orders_st event log as the service principal (rejection expected)
curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
  -H "Content-Type: application/json" -d '{
    "warehouse_id": "'$WH_ID'",
    "statement": "SELECT count(*) FROM event_log(TABLE(dbxlab.m03.orders_st))",
    "wait_timeout": "30s"}' | jq '{state: .status.state, error: .status.error}'
```

## Observability: system tables

Back to the section: [What the system tables retain](#what-the-system-tables-retain).

- Replace `<pipeline_id>` and `<job_id>` before running the queries.
- The `system.lakeflow` tables are generally up to date within an hour.

SQL queries, to run on `dbxlab-wh` (replace `<pipeline_id>` with the ID of the `dbxlab-m03-cdc` pipeline, the `PIP_ID` variable from its Lab, and `<job_id>` with that of the `dbxlab-m03-disabled` job, shown on the job's page):
```sql
-- 23. Read the latest update of the dbxlab-m03-cdc pipeline
SELECT update_id, update_type, trigger_type, result_state, period_start_time, period_end_time
FROM system.lakeflow.pipeline_update_timeline
WHERE pipeline_id = '<pipeline_id>'
ORDER BY period_start_time DESC
LIMIT 1;

-- 24. List the tasks run by the dbxlab-m03-disabled job
SELECT job_run_id, task_key, result_state, termination_code, period_start_time
FROM system.lakeflow.job_task_run_timeline
WHERE job_id = '<job_id>'
ORDER BY period_start_time, task_key;
```
