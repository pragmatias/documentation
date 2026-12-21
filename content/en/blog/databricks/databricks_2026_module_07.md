---
Categories : ["Databricks"]
Tags : ["Databricks"]
series : ["Databricks 2026"]
series_order : 8
title : "Databricks 2026 : The essentials - Module 07 - DevOps and Migration"
date : 2027-01-24
draft : false
toc: true
---

In this module, we will review the changes in industrialization, local development and migration on the [Databricks](https://www.databricks.com/) platform as of late 2026. 
The module covers Infrastructure as Code with Terraform, Declarative Automation Bundles and the CLI, local development with Databricks Connect and Genie Code, and technical migration with Lakebridge and Genie Migrate.

<!--more-->
This module n°07, the last one in the series, relies on a Premium workspace on AWS and offers Labs you can reproduce on your own.

_Note n°1: These articles do not aim to be exhaustive; they focus on what I find most interesting._
_Note n°2: The information reflects the state of the Databricks platform at the end of November 2026._

# Introduction

Two names have changed, without the features changing ([renaming table](https://docs.databricks.com/aws/en/resources/product-name-changes)):
- Databricks Asset Bundles became Declarative Automation Bundles
- Databricks Assistant became Genie Code.

The module follows this outline:
- [**Infrastructure as Code**](#infrastructure-as-code-terraform-declarative-automation-bundles-cli): Terraform, Declarative Automation Bundles and CLI
- [**Local development**](#local-development-databricks-connect-ide-genie-code): Databricks Connect, the IDE extension and Genie Code
- [**Technical migration**](#technical-migration-genie-migrate-and-lakebridge): Genie Migrate and Lakebridge

At the end of the article, an [appendix](#appendix-commands-by-section) groups the commands, queries and code of the Labs so you can copy them more easily.

The essentials of the module (status as of late November 2026, examples run in November 2026):
- The [best practices page](https://docs.databricks.com/aws/en/developers/best-practices) recommends Terraform for cloud and external resources, as well as for admin-only actions, such as creating a workspace or configuring cloud networking. It recommends bundles for all other Databricks resources.
- A bundle also declares catalogs, schemas, their privileges and warehouses ([bundle resources page](https://docs.databricks.com/aws/en/dev-tools/bundles/resources)). The boundary between the two tools therefore follows two criteria: what lies outside Databricks, and the privilege level.
- With the direct bundle engine, a field removed from the configuration reverts to its default value on the next deployment.
- The Terraform resource `databricks_grants` is the authority over an object's privileges: a privilege added by hand disappears at the next `apply`.
- Databricks Connect runs on serverless the DataFrame and SQL code written on your local machine. It supports neither `display()`, nor `SparkContext`, nor RDDs.
- Genie Code's agentic capabilities require enabling partner-powered AI features, which Databricks is in the process of removing: each workspace keeps its current value ([partner-powered AI features page](https://docs.databricks.com/aws/en/databricks-ai/partner-powered)). 
- Genie Migrate is GA for SQL conversion, and its notebook and pipeline targets remain in Beta ([Genie Migrate documentation](https://docs.databricks.com/aws/en/migration/genie-migrate/)). Lakebridge is a Databricks Labs project, provided "AS-IS" with no SLA ([Lakebridge repository](https://github.com/databrickslabs/lakebridge)).

# Lab: module initialization

## The local folder

The `m07` folder groups the files for the Terraform and bundle Labs. The workspace URL is used by the "Require the vault for the token" Lab, which creates a second profile.

The commands:
```bash
# 1. Create the module's local folder and move into it
mkdir -p m07/terraform m07/bundle && cd m07

# 2. Retrieve the workspace URL from the dbxlab profile
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
```

## Terraform, pinned version

HashiCorp publishes package repositories for Ubuntu, Debian, RHEL, Fedora, Amazon Linux and Homebrew, but not for openSUSE ([Terraform installation page](https://developer.hashicorp.com/terraform/install)). On openSUSE, the Lab therefore downloads the binary, checks its SHA-256 fingerprint, then copies it to `~/.local/bin`.

The pinned version, the archive download and the checksum check:
```bash
# 3. Pin the Terraform version
export TF_VERSION=1.17.2

# 4. Download the Terraform archive for this version
curl -fsSLO "https://releases.hashicorp.com/terraform/${TF_VERSION}/terraform_${TF_VERSION}_linux_amd64.zip"

# 5. Download the SHA-256 checksum file for this version
curl -fsSLO "https://releases.hashicorp.com/terraform/${TF_VERSION}/terraform_${TF_VERSION}_SHA256SUMS"

# 6. Check the archive's checksum (expected result: OK)
grep "linux_amd64.zip" "terraform_${TF_VERSION}_SHA256SUMS" | sha256sum -c -
```

Output of command #6:
```console
$ grep "linux_amd64.zip" "terraform_${TF_VERSION}_SHA256SUMS" | sha256sum -c -
terraform_1.17.2_linux_amd64.zip: OK
```

Extracting the binary and checking the installed version:
```bash
# 7. Extract the binary to ~/.local/bin, which is in the PATH
unzip -o "terraform_${TF_VERSION}_linux_amd64.zip" terraform -d ~/.local/bin

# 8. Check the installed version
terraform version
```

Output of command #8:
```console
$ terraform version
Terraform v1.17.2
on linux_amd64
```

# Infrastructure as Code: Terraform, Declarative Automation Bundles, CLI

## Overview

**Terraform describes a desired state, then compares it with reality**:
- An HCL file declares resources. `terraform plan` computes the gap between this declaration, the state file and what the API returns, then `terraform apply` closes that gap. 
- The `databricks/databricks` provider translates resources into calls to the Databricks API, and authenticates with a profile from `~/.databrickscfg`.

**A bundle describes a Databricks project in YAML**:
- With Declarative Automation Bundles (DAB), the CLI validates, deploys and runs a project described in `databricks.yml`: jobs, pipelines, dashboards, with one target per environment. 
- In the workspace's bundle editor, a change to a job or pipeline made in the UI is carried back into the bundle's YAML. As of late November 2026, this feature is in Public Preview, and it does not cover resources defined in Python.

**Bundles have changed engine**:
- Up to CLI 1.19, a bundle could be translated into Terraform to be deployed. 
- CLI 1.20.0 removes the Terraform engine: `engine: terraform` returns an error, and the documentation points to CLI 1.19 to keep using it ([direct engine documentation](https://docs.databricks.com/aws/en/dev-tools/bundles/direct)). 
- The behavior changes as well. When a field is removed from `databricks.yml`, the Terraform engine left the value in place, whereas the direct engine "reverts the value to the resource's default".

**The boundary between Terraform and bundles**:
- The [best practices page](https://docs.databricks.com/aws/en/developers/best-practices) reserves Terraform for cloud and external resources, as well as for "Admin actions that non-privileged users should not perform". 
- For everything else, it says: "Use Declarative Automation Bundles for all other Databricks resources". 
- The same page recommends:
    - small, focused bundles, with everything a team owns in one bundle
    - two workspaces, one for development and one for production, for a team of fewer than five data engineers, and a third staging workspace beyond that
    - service principals for any automation outside development, and Workload Identity Federation (OIDC) for CI/CD in regulated industries.

**A bundle declares much more than jobs**:
- The [bundle resources page](https://docs.databricks.com/aws/en/dev-tools/bundles/resources) lists in particular `catalog` (with its `grants`), `schema`, `volume`, `secret_scope`, `external_location`, `sql_warehouse`, `app`, `dashboard` and `model_service`. 
- The boundary with Terraform therefore follows two criteria: what lies outside Databricks, and the privilege level. 
- For each resource, the useful question becomes: who has the right to change it? If it is the platform team, the resource goes in Terraform. If it is the team that owns the project, it goes in the bundle.

The following table applies these two criteria:

| Resource                          | Who changes it   | Recommended tool         | Why                                       |
| --------------------------------- | ----------------- | ------------------------ | ----------------------------------------- |
| IAM role, bucket, network         | cloud team       | Terraform (AWS provider) | outside Databricks                        |
| Catalog, shared schema, grants    | platform team    | Terraform                | administration action                     |
| Schema specific to a project      | project team    | bundle or Terraform      | depends on whether its creation is restricted |
| Job, pipeline, dashboard          | project team     | bundle                   | ordinary Databricks resource              |

**Use case**: A platform team and two data teams work on a development workspace and a production workspace. The platform repository, in Terraform, holds the catalogs, shared schemas, grants, the network connectivity configuration (NCC) and the budgets. It is deployed by an admin service principal and reviewed by the platform team. Each data team has its own bundle (jobs, pipelines, dashboards), deployed by its CI with OIDC.
- **Pros**: privileges are reviewed separately, a mistake by one team only affects its own resources, and bundles stay small.
- **Cons**: two tools, two states and two CI pipelines, name-based references across the boundary, CLI version upgrades to watch, and a written rule stating who owns the schemas, since both tools know how to create them.

## Points of attention

**Two tools, two states, no link between them**: This is the strongest argument against the split
- A bundle keeps its own state, separate from Terraform's. 
- A bundle's job refers to the schema created by Terraform by its name, a plain string: no dependency graph crosses the boundary. 
- A `terraform destroy` therefore does not see the job that still depends on the schema, and the error only appears when the job runs. 
- For a small team without a dedicated platform, a single bundle is enough, as long as nobody needs to restrict schema creation.

**A CLI version upgrade is not always neutral**:
- The move to the direct engine showed it: a field removed from the YAML no longer keeps its value. 
- It is best to pin the CLI version in the bundle (`bundle.databricks_cli_version`) and in CI, run `databricks bundle plan` after each upgrade, and explicitly declare the values to keep.

**`databricks_grants` replaces privileges, it does not add to them**:
- The resource is the authority over an object's privileges: "Configuring this resource for a securable will OVERWRITE any existing grants", and "changes made outside of Terraform will be reset" ([`databricks_grants` documentation](https://registry.terraform.io/providers/databricks/databricks/latest/docs/resources/grants)). 
- A privilege granted by hand in an emergency disappears at the next `apply`. This is intended when Terraform is the source of truth, and it is a trap when two teams grant privileges on the same schema through two different paths. 


## Lab

### Terraform owns the module schema

**Approach**: Terraform creates the schema `dbxlab.m07` and grants `USE_SCHEMA` to the `account users` group. The CLI then reads the schema and its privileges, and we list the files Terraform left in the folder.

The Terraform configuration and the initialization of the `terraform` folder:
```bash
# 1. Move into the terraform folder
cd terraform

# 2. Write the Terraform configuration to the main.tf file
cat > main.tf <<'EOF'
terraform {
  # Require the installed binary at initialization
  required_version = "= 1.17.2"
  required_providers {
    databricks = {
      # Use the official provider
      source  = "databricks/databricks"
      # Pin the version, recorded in .terraform.lock.hcl
      version = "= 1.145.0"
    }
  }
}

provider "databricks" {
  # Use the workspace profile from ~/.databrickscfg, without account_id
  profile = "dbxlab"
}

resource "databricks_schema" "m07" {
  catalog_name  = "dbxlab"
  name          = "m07"
  comment       = "Module 7 - managed by Terraform"
  properties    = { project = "dbxlab", module = "m07" }
  # Delete the schema even if the bundle left objects in it
  force_destroy = true
}

resource "databricks_grants" "m07" {
  # Be the authority: the resource owns all privileges on the schema
  schema = databricks_schema.m07.id
  grant {
    # Target the built-in group that contains all account users
    principal  = "account users"
    privileges = ["USE_SCHEMA"]
  }
}
EOF

# 3. Initialize the folder: download the provider and write the lock file
terraform init
```

Output of command #3:
```console
$ terraform init
Initializing the backend...

Initializing provider plugins...
- Finding databricks/databricks versions matching "1.145.0"...
- Installing databricks/databricks v1.145.0...
- Installed databricks/databricks v1.145.0 (self-signed, key ID 92A95A66446BCE3F)
Partner and community providers are signed by their developers.
If you'd like to know more about provider signing, you can read about it here:
https://developer.hashicorp.com/terraform/cli/plugins/signing

Terraform has created a lock file .terraform.lock.hcl to record the provider
selections it made above. Include this file in your version control repository
so that Terraform can guarantee to make the same selections by default when
you run "terraform init" in the future.

Terraform has been successfully initialized!

You may now begin working with Terraform. Try running "terraform plan" to see
any changes that are required for your infrastructure. All Terraform commands
should now work.

If you ever set or change modules or backend configuration for Terraform,
rerun this command to reinitialize your working directory. If you forget, other
commands will detect it and remind you to do so if necessary.
```

Computing the plan and saving it to `tfplan`:
```bash
# 4. Compute the plan and save it (expected result: 2 resources to add)
terraform plan -out tfplan
```

Output of command #4:
```console
$ terraform plan -out tfplan

Terraform used the selected providers to generate the following execution plan. Resource actions
are indicated with the following symbols:
  + create

Terraform will perform the following actions:

  # databricks_grants.m07 will be created
  + resource "databricks_grants" "m07" {
      + id     = (known after apply)
      + schema = (known after apply)

      + grant {
          + principal  = "account users"
          + privileges = [
              + "USE_SCHEMA",
            ]
        }

      + provider_config (known after apply)
    }

  # databricks_schema.m07 will be created
  + resource "databricks_schema" "m07" {
      + catalog_name                   = "dbxlab"
      + comment                        = "Module 7 - managed by Terraform"
      + enable_predictive_optimization = (known after apply)
      + force_destroy                  = true
      + id                             = (known after apply)
      + metastore_id                   = (known after apply)
      + name                           = "m07"
      + owner                          = (known after apply)
      + properties                     = {
          + "module"  = "m07"
          + "project" = "dbxlab"
        }
      + schema_id                      = (known after apply)

      + provider_config (known after apply)
    }

Plan: 2 to add, 0 to change, 0 to destroy.
```

Applying the saved plan:
```bash
# 5. Apply the saved plan
terraform apply tfplan
```

Output of command #5:
```console
$ terraform apply tfplan
databricks_schema.m07: Creating...
databricks_schema.m07: Creation complete after 2s [id=dbxlab.m07]
databricks_grants.m07: Creating...
databricks_grants.m07: Creation complete after 0s [id=schema/dbxlab.m07]

Apply complete! Resources: 2 added, 0 changed, 0 destroyed.
```

Reading the result:
- **The provider is signed by Databricks.** `terraform init` installs version 1.145.0, signed by its publisher ("self-signed"), and writes `.terraform.lock.hcl` to lock this choice.
- **The plan announces two creations.** The schema and its privileges give "2 to add". The schema's identifier is only known after it is created, and `databricks_grants` depends on it.
- **The apply respects this dependency.** The plan lists resources in alphabetical order, but the schema is created first (`id=dbxlab.m07`), then its privileges (`id=schema/dbxlab.m07`).

Reading the schema:
```bash
# 6. Read the full name, comment and properties of the schema
databricks schemas get dbxlab.m07 -p dbxlab | jq '{full_name, comment, properties}'
```

Output of command #6:
```console
$ databricks schemas get dbxlab.m07 -p dbxlab | jq '{full_name, comment, properties}'
{
  "full_name": "dbxlab.m07",
  "comment": "Module 7 - managed by Terraform",
  "properties": {
    "module": "m07",
    "project": "dbxlab"
  }
}
```

Reading the privileges on the schema:
```bash
# 7. Read the privileges on the schema (expected result: USE_SCHEMA for account users)
databricks grants get schema dbxlab.m07 -p dbxlab
```

Output of command #7:
```console
$ databricks grants get schema dbxlab.m07 -p dbxlab
{
  "privilege_assignments": [
    {
      "principal": "account users",
      "privileges": [
        "USE_SCHEMA"
      ]
    }
  ]
}
```

Listing the files in the folder:
```bash
# 8. List the files Terraform wrote to the folder (lock file and state are local)
ls -1a .
```

Output of command #8:
```console
$ ls -1a .
.
..
main.tf
.terraform
.terraform.lock.hcl
terraform.tfstate
tfplan
```

Reading the result:
- **The schema carries what the code declares**: the comment and the two properties.
- **The schema has only one privilege**: `USE_SCHEMA` for `account users`, the one that `databricks_grants` declares.
- **The state is a local file.** `terraform.tfstate` sits in the folder, with no sharing or locking. In a team, the state goes to a remote backend, with a lock.

### What Terraform reverts when you touch things by hand

**Approach**: the CLI makes two changes outside Terraform: it changes the schema comment and grants `SELECT` to `account users`. `terraform plan` should then propose restoring the comment and **removing** the added privilege.
The Lab continues in the `terraform` folder from the previous Lab.

Changing the comment, outside Terraform:
```bash
# 9. Change the schema comment outside Terraform
databricks schemas update dbxlab.m07 --comment "changed by hand" -p dbxlab
```

Output of command #9:
```console
$ databricks schemas update dbxlab.m07 --comment "changed by hand" -p dbxlab
{
  "browse_only": false,
  "catalog_name": "dbxlab",
  "catalog_type": "MANAGED_CATALOG",
  "comment": "changed by hand",
  "created_at": 1795877635354,
  "created_by": "lab.admin@dbxlab.fr",
  "effective_predictive_optimization_flag": {
    "inherited_from_name": "metastore_aws_eu_west_1",
    "inherited_from_type": "METASTORE",
    "value": "ENABLE"
  },
  "enable_predictive_optimization": "INHERIT",
  "full_name": "dbxlab.m07",
  "metastore_id": "f1111111-xxxx-xxxx-xxxx-111111111111",
  "name": "m07",
  "owner": "lab.admin@dbxlab.fr",
  "properties": {
    "module": "m07",
    "project": "dbxlab"
  },
  "schema_id": "6be166eb-358f-456e-8c53-ea1ce3027075",
  "updated_at": 1795877745426,
  "updated_by": "lab.admin@dbxlab.fr"
}
```

Adding the `SELECT` privilege, outside Terraform:
```bash
# 10. Grant SELECT to account users on the schema, outside Terraform
databricks grants update schema dbxlab.m07 -p dbxlab \
  --json '{"changes": [{"principal": "account users", "add": ["SELECT"]}]}'
```

Output of command #10:
```console
$ databricks grants update schema dbxlab.m07 -p dbxlab \
>   --json '{"changes": [{"principal": "account users", "add": ["SELECT"]}]}'
{
  "privilege_assignments": [
    {
      "principal": "account users",
      "privileges": [
        "SELECT",
        "USE_SCHEMA"
      ]
    }
  ]
}
```

Computing the plan:
```bash
# 11. Compute the plan (expected result: 2 resources to change, SELECT removed)
terraform plan
```

Output of command #11:
```console
$ terraform plan
databricks_schema.m07: Refreshing state... [id=dbxlab.m07]
databricks_grants.m07: Refreshing state... [id=schema/dbxlab.m07]

Terraform used the selected providers to generate the following execution plan. Resource actions
are indicated with the following symbols:
  ~ update in-place

Terraform will perform the following actions:

  # databricks_grants.m07 will be updated in-place
  ~ resource "databricks_grants" "m07" {
        id     = "schema/dbxlab.m07"
        # (1 unchanged attribute hidden)

      - grant {
          - principal  = "account users" -> null
          - privileges = [
              - "SELECT",
              - "USE_SCHEMA",
            ] -> null
        }
      + grant {
          + principal  = "account users"
          + privileges = [
              + "USE_SCHEMA",
            ]
        }

        # (1 unchanged block hidden)
    }

  # databricks_schema.m07 will be updated in-place
  ~ resource "databricks_schema" "m07" {
      ~ comment                        = "changed by hand" -> "Module 7 - managed by Terraform"
        id                             = "dbxlab.m07"
        name                           = "m07"
        # (7 unchanged attributes hidden)

        # (1 unchanged block hidden)
    }

Plan: 0 to add, 2 to change, 0 to destroy.
```

Applying without a confirmation prompt:
```bash
# 12. Apply the changes without a confirmation prompt
terraform apply -auto-approve
```

Output of command #12:
```console
$ terraform apply -auto-approve
databricks_schema.m07: Refreshing state... [id=dbxlab.m07]
databricks_grants.m07: Refreshing state... [id=schema/dbxlab.m07]
…
Plan: 0 to add, 2 to change, 0 to destroy.
databricks_schema.m07: Modifying... [id=dbxlab.m07]
databricks_schema.m07: Modifications complete after 1s [id=dbxlab.m07]
databricks_grants.m07: Modifying... [id=schema/dbxlab.m07]
databricks_grants.m07: Modifications complete after 0s [id=schema/dbxlab.m07]

Apply complete! Resources: 0 added, 2 changed, 0 destroyed.
```

Re-reading the privileges on the schema:
```bash
# 13. Re-read the privileges on the schema (expected result: USE_SCHEMA only)
databricks grants get schema dbxlab.m07 -p dbxlab
```

Output of command #13:
```console
$ databricks grants get schema dbxlab.m07 -p dbxlab
{
  "privilege_assignments": [
    {
      "principal": "account users",
      "privileges": [
        "USE_SCHEMA"
      ]
    }
  ]
}
```

Reading the result:
- **The plan sees both drifts.** The comment goes back to "Module 7 - managed by Terraform", and the `grant` block is replaced by a block without `SELECT`.
- **The privilege added by hand disappears.** After the apply, `account users` has only `USE_SCHEMA` left: `databricks_grants` is the authority over all privileges on the schema.


### The Terraform engine is gone

**Approach**: a minimal bundle declares a job whose task would write to `dbxlab.m07`, the schema created by Terraform. The bundle first asks for the Terraform engine (`engine: terraform`), then for the direct engine. The file contents stay in English, because output #21 quotes the changed line of `databricks.yml`.

Writing the notebook and the `databricks.yml` file with the Terraform engine, then the CLI version:
```bash
# 14. Move from the terraform folder to the bundle folder, and create the src folder there
cd ../bundle && mkdir -p src

# 15. Write the Python notebook heartbeat.py
cat > src/heartbeat.py <<'EOF'
# Databricks notebook source
spark.sql("CREATE TABLE IF NOT EXISTS dbxlab.m07.heartbeat (ts TIMESTAMP)")   # schema owned by Terraform
spark.sql("INSERT INTO dbxlab.m07.heartbeat VALUES (current_timestamp())")
EOF

# 16. Write the bundle's databricks.yml file, with the Terraform engine
cat > databricks.yml <<'EOF'
bundle:
  name: dbxlab-m07
  engine: terraform                # removed in CLI 1.20.0
targets:
  dev:
    mode: development              # prefixes the job name with the user and pauses schedules
    default: true
    workspace:
      profile: dbxlab              # same profile as Terraform
resources:
  jobs:
    dbxlab_m07_job:
      name: dbxlab_m07_job
      max_concurrent_runs: 3
      tags: {project: dbxlab, module: m07}
      tasks:
        - task_key: heartbeat
          notebook_task:
            notebook_path: ./src/heartbeat.py   # no cluster: serverless, never run here
EOF

# 17. Print the CLI version
databricks --version
```

Output of command #17:
```console
$ databricks --version
Databricks CLI v1.27.0
```

Validating the bundle:
```bash
# 18. Validate the bundle
databricks bundle validate -t dev
```

Output of command #18:
```console
$ databricks bundle validate -t dev
Error: the Terraform deployment engine has been removed in Databricks CLI v1.20.0
  in databricks.yml:3:11

Remove the "bundle.engine" setting (or set it to "direct") to deploy with the direct engine; existing Terraform state is migrated automatically. To keep using Terraform, revert to Databricks CLI v1.19.x.
See https://docs.databricks.com/dev-tools/bundles/direct for details

Name: dbxlab-m07
Target: dev

Found 1 error
```

Deploying the bundle:
```bash
# 19. Deploy the bundle (expected result: refusal, because of engine: terraform)
databricks bundle deploy -t dev
```

Output of command #19:
```console
$ databricks bundle deploy -t dev
Error: the Terraform deployment engine has been removed in Databricks CLI v1.20.0
  in databricks.yml:3:11

Remove the "bundle.engine" setting (or set it to "direct") to deploy with the direct engine; existing Terraform state is migrated automatically. To keep using Terraform, revert to Databricks CLI v1.19.x.
See https://docs.databricks.com/dev-tools/bundles/direct for details
```

Reading the result:
- **The refusal happens at validation.** `bundle validate` fails before any deployment, and points to line 3 of `databricks.yml`.
- **The message gives the two options**: remove `bundle.engine` or set it to `direct`, in which case the existing Terraform state is migrated automatically, or go back to CLI v1.19.x.

Switching to the direct engine and checking it:
```bash
# 20. Replace terraform with direct in databricks.yml
sed -i 's/engine: terraform                # removed in CLI 1.20.0/engine: direct                   # the only engine since CLI 1.20.0/' databricks.yml

# 21. Check the replacement
grep -n 'engine' databricks.yml
```

Output of command #21:
```console
$ grep -n 'engine' databricks.yml
3:  engine: direct                   # the only engine since CLI 1.20.0
```

Validating the bundle again:
```bash
# 22. Validate the bundle
databricks bundle validate -t dev
```

Output of command #22:
```console
$ databricks bundle validate -t dev
Name: dbxlab-m07
Target: dev
Workspace:
  User: lab.admin@dbxlab.fr
  Path: /Workspace/Users/lab.admin@dbxlab.fr/.bundle/dbxlab-m07/dev

Validation OK!
```

Deploying with the direct engine:
```bash
# 23. Deploy the bundle (expected result: success)
databricks bundle deploy -t dev
```

Output of command #23:
```console
$ databricks bundle deploy -t dev
Uploading bundle files to /Workspace/Users/lab.admin@dbxlab.fr/.bundle/dbxlab-m07/dev/files...
Created jobs.dbxlab_m07_job
Files: 2 uploaded, 0 deleted
Resources: 1 created, 0 changed, 0 deleted, 0 unchanged
```

Reading the result:
- **The direct engine deploys without Terraform.** The job is created ("Created jobs.dbxlab_m07_job"), and the bundle files are copied into the user's `.bundle` folder.
- **The job is not run.** So the `heartbeat` table is not created, and the `dbxlab.m07` schema stays empty.

### A removed field reverts to its default

**Approach**: the job sets `max_concurrent_runs: 3`. We remove that line from `databricks.yml`, read the plan, redeploy, then read the value back. The Lab continues in the `bundle` folder from the previous Lab.

The job identifier and the value of `max_concurrent_runs` before the change:
```bash
# 24. Retrieve the identifier of the job deployed by the bundle
JOB_ID=$(databricks bundle summary -t dev -o json | jq -r '.resources.jobs.dbxlab_m07_job.id')

# 25. Read max_concurrent_runs in the job configuration (expected result: 3)
databricks jobs get "$JOB_ID" -p dbxlab | jq .settings.max_concurrent_runs
```

Output of command #25:
```console
$ databricks jobs get "$JOB_ID" -p dbxlab | jq .settings.max_concurrent_runs
3
```

Removing the line, then the bundle plan:
```bash
# 26. Remove the max_concurrent_runs line from the databricks.yml file
sed -i '/max_concurrent_runs: 3/d' databricks.yml

# 27. Compute the bundle plan
databricks bundle plan -t dev
```

Output of command #27:
```console
$ databricks bundle plan -t dev
update jobs.dbxlab_m07_job

Plan: 0 to add, 1 to change, 0 to delete, 0 unchanged
```

Redeploying the bundle:
```bash
# 28. Redeploy the bundle
databricks bundle deploy -t dev
```

Output of command #28:
```console
$ databricks bundle deploy -t dev
Uploading bundle files to /Workspace/Users/lab.admin@dbxlab.fr/.bundle/dbxlab-m07/dev/files...
Updated jobs.dbxlab_m07_job
Files: 1 uploaded, 0 deleted
Resources: 0 created, 1 changed, 0 deleted, 0 unchanged
```

Reading the value back:
```bash
# 29. Read max_concurrent_runs again (expected result: the default value, no longer 3)
databricks jobs get "$JOB_ID" -p dbxlab | jq .settings.max_concurrent_runs
```

Output of command #29:
```console
$ databricks jobs get "$JOB_ID" -p dbxlab | jq .settings.max_concurrent_runs
4
```

Reading the result:
- **The plan announces a change** to the job ("1 to change"), without saying which field changes.
- **The value does not stay at 3.** With the direct engine, the removed field reverts to its default value. The Terraform engine would have left it at 3.
- **This default is the development mode's.** This mode enables concurrent runs for all jobs ([deployment modes documentation](https://docs.databricks.com/aws/en/dev-tools/bundles/deployment-modes)). The value read is therefore 4, not 1, the default for a job. The same `databricks.yml` gives a different value depending on the target.

### Require the vault for the token

**Approach**: first we read the token storage mode of the `dbxlab` profile. We then attempt a connection that requires the system vault, using a throwaway profile, `dbxlab-m07-secure`. The workspace URL comes from the `DBXLAB_WORKSPACE_URL` variable set at initialization.

The token storage mode of the `dbxlab` profile:
```bash
# 30. Read the token storage mode of the dbxlab profile
databricks auth describe -p dbxlab | grep -iE 'auth|storage|type'
```

Output of command #30:
```console
$ databricks auth describe -p dbxlab | grep -iE 'auth|storage|type'
Authenticated with: databricks-cli
Token storage: plaintext, ~/.databricks/token-cache.json (from auth_storage in [__settings__] section of /home/labuser/.databrickscfg)
  ✓ auth_type: databricks-cli (from /home/labuser/.databrickscfg config file)
  ✓ discovery_url: https://dbx-00000000-xxxx.cloud.databricks.com/oidc/.well-known/oauth-authorization-server
```

The storage setting in the `~/.databrickscfg` file:
```bash
# 31. Read the storage setting in the ~/.databrickscfg file
grep -A1 '__settings__' ~/.databrickscfg
```

Output of command #31:
```console
$ grep -A1 '__settings__' ~/.databrickscfg
[__settings__]
auth_storage    = plaintext
```

The connection attempt in `secure` mode:
```bash
# 32. Attempt a connection in secure mode (expected result: error)
DATABRICKS_AUTH_STORAGE=secure databricks auth login --profile dbxlab-m07-secure --host "$DBXLAB_WORKSPACE_URL"
```

Output of command #32:
```console
$ DATABRICKS_AUTH_STORAGE=secure databricks auth login --profile dbxlab-m07-secure --host "$DBXLAB_WORKSPACE_URL"
Error: secure storage was requested but the OS keyring is not reachable: write: The name is not activatable
```

Reading the result:
- **The token of the `dbxlab` profile is in plain text.** It is stored in `~/.databricks/token-cache.json`, and `auth describe` shows where this choice comes from: the `auth_storage` setting in the `[__settings__]` section.
- **This setting dates from module 00.** The profiles were created in `plaintext` mode there, and `~/.databrickscfg` already contained `auth_storage = plaintext`.
- **The `secure` mode refuses instead of falling back.** On the series' workstation, the system vault is not reachable: the connection fails with "secure storage was requested but the OS keyring is not reachable", instead of silently switching to plain text.

# Local development: Databricks Connect, IDE, Genie Code

## Overview

**Databricks Connect runs code written on your machine on Databricks**:
- The program runs locally, in the IDE, with its debugger and tests. 
- Each Spark operation goes through Spark Connect to a cluster or to serverless, which returns the result. 
- For a cluster, the version rule is simple: "The Databricks Runtime version of your compute must be greater than or equal to the Databricks Connect package version" ([Databricks Connect requirements](https://docs.databricks.com/aws/en/dev-tools/databricks-connect/requirements#workspace-requirements)). 
- Changes in each version are listed in the [Databricks Connect release notes](https://docs.databricks.com/aws/en/release-notes/dbconnect/).

**Genie Code is the platform's coding assistant**: ([Genie Code documentation](https://docs.databricks.com/aws/en/genie-code/))
- It works in notebooks, the SQL editor, the Lakeflow Pipelines Editor, AI/BI dashboards and MLflow. 
- In agent mode, it plans, retrieves the useful context, runs code, relies on cell outputs and fixes its own errors. 
- It is billed on usage, with a free monthly allowance per user.

**Agent mode depends on a setting**:
- Genie Code's agentic capabilities require enabling partner-powered AI features, at the account and workspace levels. 
- Without them, Genie Code remains available with a model hosted by Databricks, but without agentic capabilities.

## Points of attention

**Local code does not get everything the notebook has**: ([Databricks Connect for Python limitations](https://docs.databricks.com/aws/en/dev-tools/databricks-connect/python/limitations))
- Databricks Connect for Python supports neither `dataframe.display()`, nor the Spark Context, nor RDDs, nor the libraries that depend on them (GraphFrames, Great Expectations, ...), nor distributed ML training). A project built on these APIs stays in the notebook. 
- Local development serves the DataFrame and SQL code, which makes up most of a pipeline.

**A coding agent that acts on its own is reviewed by no one**:
- By default, Genie Code approves its own actions, including in interactive sessions: an AI classifier compares them with the request and blocks those that go beyond it. 
- This mode can be changed so that it asks for confirmation before running code. 
- Scheduled tasks do not have this choice: "Auto-approve is always on for scheduled runs", and "You cannot turn this off for a scheduled run" ([scheduled tasks documentation](https://docs.databricks.com/aws/en/genie-code/scheduled-tasks#how-scheduled-runs-work)). 
- A scheduled task cannot be shared, counts toward Genie Code usage, and acts with the Unity Catalog privileges of its author.
- It therefore has all of its author's privileges, with no human review. It is best reserved for read-only work, or for a user whose privileges are limited to the scope of the task.

## Lab

### Local code running on serverless

**Approach**: a `uv` project on Python 3.12 installs Databricks Connect 19.3. A local script then reads a sample table on serverless, and prints the Spark version and the serverless Runtime version. 

Creating the uv project and adding Databricks Connect:
```bash
# 1. Go back up from the bundle folder to the m07 folder (if needed)
cd ..

# 2. Create the uv project dbxlab-m07-connect in Python 3.12
uv init --python 3.12 dbxlab-m07-connect

# 3. Move into the project
cd dbxlab-m07-connect

# 4. Add Databricks Connect, version 19.3
uv add "databricks-connect==19.3.*"
```

Output of command #4 (excerpt):
```console
$ uv add "databricks-connect==19.3.*"
Using CPython 3.12.16
Creating virtual environment at: .venv
Resolved 30 packages in 429ms
      Built dbxlab-m07-connect @ file:///home/labuser/m07/dbxlab-m07-connect                    Prepared 13 packages in 1.09s
Installed 30 packages in 63ms
...
 + databricks-connect==19.3.0
 + databricks-sdk==0.171.0
 + dbxlab-m07-connect==0.1.0 (from file:///home/labuser/m07/dbxlab-m07-connect)
...
```

Writing and running the `main.py` script:
```bash
# 5. Write the Python script main.py
cat > main.py <<'EOF'
from databricks.connect import DatabricksSession

# Open a serverless session, authenticated with the dbxlab profile from ~/.databrickscfg
spark = DatabricksSession.builder.serverless().profile("dbxlab").getOrCreate()
spark.read.table("samples.nyctaxi.trips").show(5)
print("spark version:", spark.version)
version_info = spark.sql("SELECT current_version()").first()[0]
print("serverless runtime (DBR):", version_info.dbr_version)
EOF

# 6. Run the script
uv run python main.py
```

Output of command #6:
```console
$ uv run python main.py
+--------------------+---------------------+-------------+-----------+----------+-----------+
|tpep_pickup_datetime|tpep_dropoff_datetime|trip_distance|fare_amount|pickup_zip|dropoff_zip|
+--------------------+---------------------+-------------+-----------+----------+-----------+
| 2016-02-13 21:47:53|  2016-02-13 21:57:15|          1.4|        8.0|     10103|      10110|
| 2016-02-13 18:29:09|  2016-02-13 18:37:23|         1.31|        7.5|     10023|      10023|
| 2016-02-06 19:40:58|  2016-02-06 19:52:32|          1.8|        9.5|     10001|      10018|
| 2016-02-12 19:06:43|  2016-02-12 19:20:54|          2.3|       11.5|     10044|      10111|
| 2016-02-23 10:27:56|  2016-02-23 10:58:33|          2.6|       18.5|     10199|      10022|
+--------------------+---------------------+-------------+-----------+----------+-----------+
only showing top 5 rows
spark version: 4.2.0
serverless runtime (DBR): 19.16.x-photon-scala2.13
```

Checking the installed version:
```bash
# 7. Check the installed version of databricks-connect
uv pip list | grep -i databricks-connect
```

Output of command #7:
```console
$ uv pip list | grep -i databricks-connect
databricks-connect       19.3.0
```

Reading the result:
- **The local code runs on serverless.** The table `samples.nyctaxi.trips` is read remotely, and `show(5)` prints its first five rows in the terminal.
- **Two versions coexist**: Spark 4.2.0, and the serverless Runtime, 19.16.x-photon-scala2.13.

### What stays in the notebook

**Approach**: a second script in the same project tries three APIs specific to the notebook or the driver: `SparkContext`, RDDs and `display()`. 
Each attempt prints the type and the beginning of the error. 
The script ends with a DataFrame operation, which serves as a control.

The commands:
```bash
# 8. Write the Python script limits.py
cat > limits.py <<'EOF'
from databricks.connect import DatabricksSession

spark = DatabricksSession.builder.serverless().profile("dbxlab").getOrCreate()

# Print, for each attempt, the exception type and the beginning of its message
for label, attempt in [
    ("sparkContext", lambda: spark.sparkContext),
    ("rdd.collect", lambda: spark.range(3).rdd.collect()),
    # Notebook-specific function
    ("display", lambda: display(spark.range(3))),
]:
    try:
        attempt()
        print(label, "-> accepted")
    except Exception as e:
        print(label, "->", type(e).__name__, str(e)[:200])

# DataFrame API: works locally
spark.range(3).show()
EOF

# 9. Run the script
uv run python limits.py
```

Output of command #9:
```console
$ uv run python limits.py
sparkContext -> PySparkAttributeError [JVM_ATTRIBUTE_NOT_SUPPORTED] Attribute `sparkContext` is not available on Standard access mode or Serverless compute because it requires direct access to the Spark driver JVM. Switch to Dedicated acc
rdd.collect -> PySparkNotImplementedError [RDD_NOT_SUPPORTED] Resilient Distributed Datasets (RDDs) are not available on Standard access mode or Serverless compute. Use the DataFrame API instead, or switch to Dedicated access mode.
display -> NameError name 'display' is not defined
+---+
| id|
+---+
|  0|
|  1|
|  2|
+---+
```

Reading the result:
- **`SparkContext` and RDDs are refused**, with two explicit errors: `JVM_ATTRIBUTE_NOT_SUPPORTED` and `RDD_NOT_SUPPORTED`. The first message is cut at 200 characters by the script.
- **`display()` does not exist locally.** It is a notebook function: Python raises a `NameError` before any call to Databricks.
- **The DataFrame API works.** `spark.range(3).show()` prints its three rows.


### The setting that governs agent mode

**Approach**: we read the workspace's `llm_proxy_partner_powered` setting with `databricks api get`, through the settings API. 
The response can contain two values: the one set at workspace level (`boolean_val`), and the effective value after applying the account rules and the defaults (`effective_boolean_val`).

The commands:
```bash
# 10. Read the workspace's llm_proxy_partner_powered setting
databricks api get /api/2.1/settings/llm_proxy_partner_powered -p dbxlab | jq .
```

Output of command #10:
```console
$ databricks api get /api/2.1/settings/llm_proxy_partner_powered -p dbxlab | jq .
{
  "name": "llm_proxy_partner_powered",
  "effective_boolean_val": {
    "value": true
  }
}
```

Reading the result:
- **The partner-powered AI features are enabled**: the effective value is `true`. Genie Code's agent mode is therefore available on this workspace.
- **No value is set at workspace level.** The response does not contain a `boolean_val`: the effective value comes from the account or from the default. By default, the setting is enabled for all workspaces.


### Genie Code fixes a cell, step by step

**Approach**: a cell in a serverless notebook calls `input_file_name()`, a function that Unity Catalog does not support. 
We then ask Genie Code to fix the cell, accept its fix, and run the cell again.

> [!Note]
> For this test, the `quick fix` option is disabled. It proposes a fix right after a cell fails, with the choice to accept it or not.

`input_file_name()` is not available on Unity Catalog. It is no longer supported in Databricks SQL either, nor in Databricks Runtime 17.3 LTS and later. It is recommended to replace it with `_metadata.file_name`.

The Python code to run in a notebook cell:
```python
# 11. Read the source file of each row with input_file_name() (expected result: error)
spark.sql("SELECT input_file_name() AS source_file, * FROM samples.nyctaxi.trips LIMIT 3").show()
```

Output of execution #11:
```text
[UC_COMMAND_NOT_SUPPORTED.WITH_RECOMMENDATION] The command(s): input_file_name are not supported in Unity Catalog. Please use _metadata.file_path instead. SQLSTATE: 0AKUC
```

The failing cell in the notebook:
[![Failed Python cell: spark.sql with input_file_name, UC_COMMAND_NOT_SUPPORTED error, Diagnose error and Debug buttons](/blog/web/20270118_Blog_Databricks2026_M07_01.png "Failed cell in the notebook")](/blog/web/20270118_Blog_Databricks2026_M07_01.png) 

Then open Genie Code in the notebook, and ask it: "Fix this cell."

The fix proposed by Genie Code:
[![Genie Code, Fix this cell: it says it needs the chat to run the cell; Retry in cell and Continue in chat buttons](/blog/web/20270118_Blog_Databricks2026_M07_02.png "Fix proposed by Genie Code")](/blog/web/20270118_Blog_Databricks2026_M07_02.png) 

Accept the fix, then run the cell.

The notebook fixed by Genie Code:
[![Fixed cell: input_file_name replaced by _metadata.file_path; run succeeded in 2 s and three rows displayed](/blog/web/20270118_Blog_Databricks2026_M07_03.png "Notebook fixed by Genie Code")](/blog/web/20270118_Blog_Databricks2026_M07_03.png) 


The code fixed by Genie Code:
```python
# 12. Read the source file of each row with _metadata.file_path
spark.sql("SELECT _metadata.file_path AS source_file, * FROM samples.nyctaxi.trips LIMIT 3").show()
```

Output of execution #12:
```text
+--------------------+--------------------+---------------------+-------------+-----------+----------+-----------+
|         source_file|tpep_pickup_datetime|tpep_dropoff_datetime|trip_distance|fare_amount|pickup_zip|dropoff_zip|
+--------------------+--------------------+---------------------+-------------+-----------+----------+-----------+
|s3://system-table...| 2016-02-13 21:47:53|  2016-02-13 21:57:15|          1.4|        8.0|     10103|      10110|
|s3://system-table...| 2016-02-13 18:29:09|  2016-02-13 18:37:23|         1.31|        7.5|     10023|      10023|
|s3://system-table...| 2016-02-06 19:40:58|  2016-02-06 19:52:32|          1.8|        9.5|     10001|      10018|
+--------------------+--------------------+---------------------+-------------+-----------+----------+-----------+

```

Reading the result:
- **The error message already points the way.** The error `UC_COMMAND_NOT_SUPPORTED.WITH_RECOMMENDATION` names the replacement: `_metadata.file_path`.
- **Genie Code applies this replacement.** It rewrites the query with `_metadata.file_path`, and the cell returns three rows, each with the S3 path of its source file.
- **This replacement is not the one in the documentation.** The function's page recommends `_metadata.file_name`, which only gives the file name. `_metadata.file_path`, which the error message and Genie Code both chose, gives the full path of the file.

# Technical migration: Genie Migrate and Lakebridge

## Overview

**Two migration tools that do not run in the same place**: Genie Migrate works in the workspace. Lakebridge works on the local machine.

**Genie Migrate converts code in the workspace**: ([Genie Migrate page](https://docs.databricks.com/aws/en/migration/genie-migrate/)).
- It is the former agentic code converter. 
- It relies on Genie Code, and organizes the work in a migration project. 
- It checks the converted code and fixes its errors before writing the result to a workspace folder.
- As of late November 2026, it is GA for the SQL target: it converts T-SQL, Snowflake, Redshift, Oracle, BigQuery and Teradata to Databricks SQL queries.
- The notebook and Lakeflow pipeline targets, project analysis and lineage, and the conversion of Informatica PowerCenter are in Beta.

**Lakebridge analyzes and transpiles on the local machine**: ([Lakebridge documentation](https://databrickslabs.github.io/lakebridge/))
- It is a Databricks Labs project, installed as a CLI extension.
- Two components serve in this module:
    - **The analyzer** produces an Excel workbook: the inventory of objects, the complexity of each program and the dependencies between them ([analyzer guide](https://databrickslabs.github.io/lakebridge/docs/assessment/analyzer/)).
    - **The transpiler** rewrites the source dialect into Databricks SQL. Lakebridge provides three transpilers: BladeBridge, Morpheus (deterministic) and Switch, which is based on an LLM and still experimental ([transpiler guide](https://databrickslabs.github.io/lakebridge/docs/transpile/)).

The two tools, as of late November 2026:

|                 | Lakebridge                                              | Genie Migrate                                                 |
| --------------- | ------------------------------------------------------- | ------------------------------------------------------------- |
| Where it runs   | local machine, CLI extension                            | workspace, migration project                                  |
| Status          | Databricks Labs project, latest version v0.16.0         | GA for the SQL target. Notebooks, pipelines and lineage in Beta |
| Support         | no SLA, provided "AS-IS"                                | Databricks product                                            |
| Cost            | no charge for the deterministic transpilers             | relies on Genie Code, billed on usage                         |
| What it adds    | Excel assessment report                                 | agentic conversion, project kept in the workspace             |

## Points of attention

**Lakebridge has no SLA**:
- Its repository says so: the project is "not formally supported by Databricks with Service Level Agreements (SLAs)", and it is provided "AS-IS".
- A migration tool without support places the risk on the migration project: fixing a blocking defect depends on the maintainers, or on a local patch.


## Lab

### Lakebridge: analyze and transpile T-SQL locally

**Approach**: we install Lakebridge and its transpilers on the local machine. We then write two T-SQL procedures that use SQL Server-specific constructs: `TOP`, `ISNULL`, `GETDATE()` and a temporary table `#t`. The analyzer produces an Excel report on these two files, then the Morpheus transpiler rewrites them into Databricks SQL.

The prerequisites are Java 21 or later for the Morpheus transpiler, and Python 3.10 to 3.14 ([Lakebridge installation](https://databrickslabs.github.io/lakebridge/docs/installation/)). 
On Tumbleweed, `zypper search openjdk` gives the exact name of the Java package.

Installing Java 21 and checking its version:
```bash
# 1. Install Java 21, required by the Morpheus transpiler
sudo zypper install -y java-21-openjdk

# 2. Check the Java version
java -version
```

Output of command #2:
```console
$ java -version
openjdk version "21.0.13.1" 2026-11-17
OpenJDK Runtime Environment (build 21.0.13.1+2-suse-01699-x8664)
OpenJDK 64-Bit Server VM (build 21.0.13.1+2-suse-01699-x8664, mixed mode, sharing)
```

Checking the Python version:
```bash
# 3. Check the Python version
python3 --version
```

Output of command #3:
```console
$ python3 --version
Python 3.13.18
```

Installing Lakebridge:
```bash
# 4. Install Lakebridge
databricks labs install lakebridge -p dbxlab
```

If command #4 returns the error "Error: python: failed to install dependencies of .", update pip in the Lakebridge environment, then run command #4 again:

```bash
# Update pip in the Lakebridge virtual environment
~/.databricks/labs/lakebridge/state/venv/bin/python3 -m pip install --upgrade pip
```

Output of command #4:
```console
$ databricks labs install lakebridge -p dbxlab
19:11:14     INFO [databricks.sdk] Using Databricks CLI authentication
19:11:14     INFO [d.l.lakebridge.install] Successfully Setup Lakebridge Components Locally
19:11:14     INFO [d.l.lakebridge.install] For more information, please visit https://databrickslabs.github.io/lakebridge/
```

Installing the transpilers:
```bash
# 5. Install the transpilers (interactive: choose mssql, then Morpheus, and keep the default values)
databricks labs lakebridge install-transpile -p dbxlab
```

Output of command #5 (excerpt):
```console
$ databricks labs lakebridge install-transpile -p dbxlab
19:12:12     INFO [databricks.sdk] Using Databricks CLI authentication
19:12:12     INFO [d.l.l.transpiler.installers] Installing Databricks bladebridge transpiler (v0.3.0)
Looking in links: /tmp/tmpmwxtk3o9
Processing /tmp/tmpmwxtk3o9/setuptools-67.7.2-py3-none-any.whl
Processing /tmp/tmpmwxtk3o9/pip-20.0.2-py3-none-any.whl
Installing collected packages: setuptools, pip
Successfully installed pip-20.0.2 setuptools-67.7.2
...
Installing collected packages: attrs, typing-extensions, exceptiongroup, cattrs, lsprotocol, pygls, pyyaml, psutil, idna, certifi, charset-normalizer, urllib3, requests, pycparser, cffi, cryptography, pyasn1, pyasn1-modules, google-auth, protobuf, databricks-sdk, databricks-labs-blueprint, databricks-bb-plugin
Successfully installed attrs-26.1.0 cattrs-26.2.1 certifi-2026.11.20 cffi-2.1.1 charset-normalizer-3.5.3 cryptography-50.0.2 databricks-bb-plugin-0.3.0 databricks-labs-blueprint-0.12.0 databricks-sdk-0.171.0 exceptiongroup-1.3.2 google-auth-2.63.1 idna-3.20 lsprotocol-2025.0.0 protobuf-7.36.2 psutil-7.2.2 pyasn1-0.6.5 pyasn1-modules-0.4.2 pycparser-3.11 pygls-2.1.1 pyyaml-6.0.4 requests-2.34.2 typing-extensions-4.16.0 urllib3-2.8.0
19:12:25     INFO [d.l.l.transpiler.installers] Successfully installed bladebridge transpiler (v0.3.0)
19:12:25     INFO [d.l.l.transpiler.installers] Installing Databricks databricks-morph-plugin transpiler (v0.10.0)
19:12:28     INFO [d.l.l.transpiler.installers] Successfully installed: com.databricks.labs:databricks-morph-plugin:0.10.0
19:12:28     INFO [d.l.l.transpiler.installers] Successfully installed databricks-morph-plugin transpiler (v0.10.0)
19:12:28     INFO [d.l.lakebridge.install] Configuring lakebridge `transpile`.
19:12:29     INFO [d.l.lakebridge.install] Couldn't find existing `transpile` installation
19:12:29     INFO [d.l.lakebridge.install] Please answer a few questions to configure lakebridge `transpile`
Select the source dialect:
[0] Set it later
[1] bigquery
[2] datastage
[3] informatica (desktop edition)
[4] informatica cloud
[5] mssql
[6] netezza
[7] oracle
[8] redshift
[9] snowflake
[10] ssis
[11] synapse
[12] teradata
Enter a number between 0 and 12: 5
Select the transpiler:
[0] Set it later
[1] Bladebridge
[2] Morpheus
Enter a number between 0 and 2: 2
Enter input SQL path (directory/file) (default: Set it later):
Enter output directory (default: transpiled):
Enter error file path (default: errors.log):
Would you like to validate the syntax and semantics of the transpiled queries? (default: no):
19:13:52     INFO [d.l.lakebridge.install] Saving configuration file config.yml
Open config file https://dbx-00000000-xxxx.cloud.databricks.com/#workspace/Users/lab.admin@dbxlab.fr/.lakebridge/config.yml in the browser? (default: no):
19:14:04     INFO [d.l.lakebridge.install] Finished configuring lakebridge `transpile`.
19:14:07     INFO [d.l.lakebridge.install] Installation completed successfully! Please refer to the documentation for the next steps.
```

Reading the result:
- **`install-transpile` installs two transpilers**: BladeBridge v0.3.0, a Python package, and Morpheus v0.10.0, a Java component.
- **The configuration is interactive.** It asks for the source dialect (`mssql`, choice #5), the transpiler (Morpheus, choice #2), then the paths. It is saved in a `config.yml` file, in the user's `.lakebridge` folder.

Preparing the folders and the two T-SQL procedures, then analyzing them:
```bash
# 6. Go back up from the dbxlab-m07-connect folder to the m07 folder
cd ..

# 7. Create the Lakebridge folders
mkdir -p lakebridge/tsql lakebridge/out

# 8. Move into the lakebridge folder
cd lakebridge

# 9. Write the T-SQL procedure top_customers.sql
cat > tsql/top_customers.sql <<'EOF'
CREATE PROCEDURE dbo.top_customers AS
BEGIN
    SELECT TOP 10 customer_id,
           ISNULL(segment, 'unknown') AS segment,
           SUM(amount) AS total
    FROM dbo.orders
    WHERE order_date >= DATEADD(day, -30, GETDATE())
    GROUP BY customer_id, segment
    ORDER BY total DESC;
END
EOF

# 10. Write the T-SQL procedure stale_orders.sql
cat > tsql/stale_orders.sql <<'EOF'
CREATE PROCEDURE dbo.stale_orders AS
BEGIN
    SELECT order_id, customer_id
    INTO #t
    FROM dbo.orders
    WHERE status = 'open' AND order_date < DATEADD(day, -90, GETDATE());
    UPDATE dbo.orders SET status = 'stale' WHERE order_id IN (SELECT order_id FROM #t);
    SELECT COUNT(*) AS stale_count FROM #t;
END
EOF

# 11. Analyze the files in the tsql folder (Excel report written to out/report)
databricks labs lakebridge analyze --source-directory tsql --report-file out/report \
  --source-tech "MS SQL Server" -p dbxlab
```

Output of command #11:
```console
$ databricks labs lakebridge analyze --source-directory tsql --report-file out/report \
>   --source-tech "MS SQL Server" -p dbxlab
19:18:30     INFO [databricks.sdk] Using Databricks CLI authentication
19:18:30  WARNING [d.l.l.analyzer.lakebridge_analyzer] Excel report will be written without .xlsx extension: /home/labuser/m07/lakebridge/out/report
…
CodeAnalyzer [5165]: 2026-11-28 19:18:31 Traversing folder /home/labuser/m07/lakebridge/tsql
CodeAnalyzer [5309]: 2026-11-28 19:18:31 File /home/labuser/m07/lakebridge/tsql/top_customers.sql - 20261128_191702
CodeAnalyzer [5309]: 2026-11-28 19:18:31 File /home/labuser/m07/lakebridge/tsql/stale_orders.sql - 20261128_191706
CodeAnalyzer [1171]: 2026-11-28 19:18:31 Total files found: 2
…
19:18:31     INFO [d.l.l.analyzer.lakebridge_analyzer] Analyzed MS SQL Server files in /home/labuser/m07/lakebridge/tsql; report saved to: /home/labuser/m07/lakebridge/out/report
```

Listing the contents of the `out` folder:
```bash
# 12. List the contents of the out folder
ls -l out/
```

Output of command #12:
```console
$ ls -l out/
total 16
-rw-r--r-- 1 labuser labuser 15896 Nov 28 19:18 report
```

Transpiling the two procedures:
```bash
# 13. Transpile the files in the tsql folder to the out folder
databricks labs lakebridge transpile --input-source "$(pwd)/tsql" --output-folder "$(pwd)/out" \
  --source-dialect mssql --skip-validation true -p dbxlab
```

Output of command #13:
```console
$ databricks labs lakebridge transpile --input-source "$(pwd)/tsql" --output-folder "$(pwd)/out" \
>   --source-dialect mssql --skip-validation true -p dbxlab
19:19:34     INFO [databricks.sdk] Using Databricks CLI authentication
19:19:37     INFO [d.l.l.transpiler.execute] Processed file: /home/labuser/m07/lakebridge/tsql/top_customers.sql (errors: 1)
19:19:37     INFO [d.l.l.transpiler.execute] Processed file: /home/labuser/m07/lakebridge/tsql/stale_orders.sql (errors: 1)
19:19:37     INFO [d.l.l.transpiler.execute] Done transpiling.
total_files_processed  total_queries_processed  analysis_error_count  parsing_error_count  validation_error_count  generation_error_count  error_log_file
2                      2                        0                     0                    0                       0                       /home/labuser/m07/dbxlab-m07-connect/errors.log
```

Displaying the transpiled files:
```bash
# 14. Display the transpiled files in the out folder
for f in out/*.sql; do echo "== $f"; cat "$f"; done
```

Output of command #14:
```console
$ for f in out/*.sql; do echo "== $f"; cat "$f"; done
== out/stale_orders.sql
CREATE
    PROCEDURE dbo.stale_orders()
    LANGUAGE SQL
    SQL SECURITY INVOKER
    AS
        BEGIN
            CREATE
                TEMPORARY TABLE `#t` AS
                SELECT order_id, customer_id
                FROM dbo.orders WHERE status = 'open' AND order_date < DATE_ADD(CURRENT_TIMESTAMP(), -90);
                -- FIXME: T-SQL CURRENT_TIMESTAMP/GETDATE returns datetime with approximately 3.33 ms resolution; Databricks CURRENT_TIMESTAMP() uses microsecond precision
            UPDATE dbo.orders SET status = 'stale' WHERE order_id IN (SELECT order_id FROM `#t`);
            SELECT COUNT(*) AS stale_count FROM `#t`;
        END;== out/top_customers.sql
CREATE
    PROCEDURE dbo.top_customers()
    LANGUAGE SQL
    SQL SECURITY INVOKER
    AS
        BEGIN
            SELECT customer_id, IFNULL(segment, 'unknown') AS segment, SUM(amount) AS total
            FROM dbo.orders WHERE order_date >= DATE_ADD(CURRENT_TIMESTAMP(), -30) GROUP BY customer_id, segment
            -- FIXME: T-SQL CURRENT_TIMESTAMP/GETDATE returns datetime with approximately 3.33 ms resolution; Databricks CURRENT_TIMESTAMP() uses microsecond precision
            ORDER BY total DESC
            LIMIT 10;
        END;
```

Reading the result:
- **The analyzer works locally.** It goes through the two files in the `tsql` folder and writes an Excel workbook. A warning notes that the file has no `.xlsx` extension: it is better to give one in `--report-file`.
- **The transpiler rewrites each SQL Server construct:**
  - `TOP 10` becomes `LIMIT 10`, and `ISNULL` becomes `IFNULL`
  - `DATEADD(day, -30, GETDATE())` becomes `DATE_ADD(CURRENT_TIMESTAMP(), -30)`
  - `SELECT … INTO #t` becomes `CREATE TEMPORARY TABLE … AS SELECT …`, and the name `#t` is kept
  - each procedure receives `LANGUAGE SQL` and `SQL SECURITY INVOKER`
- **Each file counts one error** ("errors: 1"), while the final table shows 0 in all its columns. The generated code carries a `FIXME` comment per file: `GETDATE()` has a precision of about 3.33 ms in T-SQL, versus microseconds for `CURRENT_TIMESTAMP()` in Databricks.
- **The error log is not in the current folder.** It points to `dbxlab-m07-connect/errors.log`, the folder from which command #5 configured the transpiler.

The Excel report `out/report` contains the following tabs:
- Summary
- SQL Programs
- SQL Script Categories
- UNKNOWN SQL Category
- SQL Special Patterns
- Functions
- Functions by Script
- Scripts Functions Xref
- Referenced Objects
- Program-Object Xref
- RAW_PROGRAM_OBJECT_XREF
- SQL Data Types

It describes the analyzed codebase: the programs, their categories, the functions used, the referenced objects and the data types.

The "Summary" tab of the report:
[![Summary tab of the analysis report: 2 SQL scripts, 2 procedures, 20 lines of code, complexity categories and worksheet index](/blog/web/20270118_Blog_Databricks2026_M07_04.png "Summary tab of the analysis report")](/blog/web/20270118_Blog_Databricks2026_M07_04.png) 

### Genie Migrate on the same batch

**Approach**: we import the two files from the `tsql` folder into the workspace. A Genie Migrate migration project analyzes them, then converts them to the SQL target. 
The Lab continues in the `lakebridge` folder from the previous Lab.

Creating the two workspace folders and importing the T-SQL files:
```bash
# 15. Create the source folder in the workspace's shared space
databricks workspace mkdirs /Workspace/Shared/dbxlab/m07/migrate/source -p dbxlab

# 16. Create the target folder in the workspace's shared space
databricks workspace mkdirs /Workspace/Shared/dbxlab/m07/migrate/target -p dbxlab

# 17. Import the contents of the tsql folder into the source folder
databricks workspace import-dir tsql /Workspace/Shared/dbxlab/m07/migrate/source -p dbxlab
```

Commands #15 and #16 return nothing on success.

Output of command #17:
```console
$ databricks workspace import-dir tsql /Workspace/Shared/dbxlab/m07/migrate/source -p dbxlab
Importing files from tsql
stale_orders.sql -> /Workspace/Shared/dbxlab/m07/migrate/source/stale_orders.sql
top_customers.sql -> /Workspace/Shared/dbxlab/m07/migrate/source/top_customers.sql
Import complete
```

Checking that the files are present:
```bash
# 18. Check that the T-SQL files are in the source folder
databricks workspace list /Workspace/Shared/dbxlab/m07/migrate/source -p dbxlab
```

Output of command #18:
```console
$ databricks workspace list /Workspace/Shared/dbxlab/m07/migrate/source -p dbxlab
ID                Type  Language  Path
3521037060075529  FILE            /Workspace/Shared/dbxlab/m07/migrate/source/stale_orders.sql
3521037060075530  FILE            /Workspace/Shared/dbxlab/m07/migrate/source/top_customers.sql
```

The Lab creates the migration project in the workspace interface, since there is no official CLI command to do so. 
The steps:
1. Open the workspace home page.
2. Click `Workspace > Home`.
3. Click the `Create` button, then choose `Migration Project`.
4. Fill in the form:
   - `Project name`: `dbxlab-m07-geniemigrate`
   - `Save project in`: `/Shared/dbxlab/m07/migrate`
   - `Source > Code type`: `T-SQL`
   - `Source > Files`: `/Shared/dbxlab/m07/migrate/source`
   - `Target > Code type`: `DBSQL`
   - `Target > Save converted code to`: `/Shared/dbxlab/m07/migrate/target`
5. Click the `Create project` button.

The project creation form:
[![New migration project form: name dbxlab-m07-geniemigrate, T-SQL source, DBSQL target, source and target folders in /Shared](/blog/web/20270118_Blog_Databricks2026_M07_05.png "Migration project creation form")](/blog/web/20270118_Blog_Databricks2026_M07_05.png) 

The project once created:
[![Project dbxlab-m07-geniemigrate, Files tab: stale_orders.sql and top_customers.sql, Not started status, Analyze all button](/blog/web/20270118_Blog_Databricks2026_M07_06.png "Migration project created")](/blog/web/20270118_Blog_Databricks2026_M07_06.png) 

Then run the analysis by clicking the `Analyze all` button.

The result of the analysis:
[![Analysis result: 0 of 2 files processed, one missing dependency for stale_orders.sql, Convert all button](/blog/web/20270118_Blog_Databricks2026_M07_07.png "Project analysis result")](/blog/web/20270118_Blog_Databricks2026_M07_07.png) 

> [!Note]
> The `1 missing dependency` error comes from the temporary table `#t` in the `stale_orders.sql` file. Genie Migrate expects its definition (DDL), whereas Lakebridge converted it without asking for it.

Finally, run the conversion by clicking the `Convert all` button.

The result of the conversion:
[![Conversion result: 2 of 2 files processed, Converted status and targets stale_orders.dbquery.ipynb and top_customers.dbquery.ipynb](/blog/web/20270118_Blog_Databricks2026_M07_08.png "Project conversion result")](/blog/web/20270118_Blog_Databricks2026_M07_08.png) 

The converted `top_customers.sql` file, in the `top_customers.dbquery.ipynb` file:
[![top_customers comparison: the T-SQL procedure (red) becomes a Databricks SQL procedure (green), ISNULL to COALESCE and TOP 10 to LIMIT 10](/blog/web/20270118_Blog_Databricks2026_M07_09.png "Conversion of top_customers.sql")](/blog/web/20270118_Blog_Databricks2026_M07_09.png) 

The converted `stale_orders.sql` file, in the `stale_orders.dbquery.ipynb` file:
[![stale_orders comparison: the T-SQL procedure (red) becomes a Databricks SQL procedure (green), with temporary table t_tmp instead of #t](/blog/web/20270118_Blog_Databricks2026_M07_10.png "Conversion of stale_orders.sql")](/blog/web/20270118_Blog_Databricks2026_M07_10.png) 

### Comparison between Lakebridge and Genie Migrate

**Approach**: for each file, we compare the original T-SQL procedure, the procedure produced by Lakebridge and the one produced by Genie Migrate.

#### For the `top_customers.sql` file

The original T-SQL procedure:
```sql
CREATE PROCEDURE dbo.top_customers AS
BEGIN
    SELECT TOP 10 customer_id,
           ISNULL(segment, 'unknown') AS segment,
           SUM(amount) AS total
    FROM dbo.orders
    WHERE order_date >= DATEADD(day, -30, GETDATE())
    GROUP BY customer_id, segment
    ORDER BY total DESC;
END
```

The procedure produced by Lakebridge:
```sql
CREATE
    PROCEDURE dbo.top_customers()
    LANGUAGE SQL
    SQL SECURITY INVOKER
    AS
        BEGIN
            SELECT customer_id, IFNULL(segment, 'unknown') AS segment, SUM(amount) AS total
            FROM dbo.orders WHERE order_date >= DATE_ADD(CURRENT_TIMESTAMP(), -30) GROUP BY customer_id, segment
            -- FIXME: T-SQL CURRENT_TIMESTAMP/GETDATE returns datetime with approximately 3.33 ms resolution; Databricks CURRENT_TIMESTAMP() uses microsecond precision
            ORDER BY total DESC
            LIMIT 10;
        END;
```

The procedure produced by Genie Migrate:
```sql
-- Converted T-SQL CREATE PROCEDURE to an unqualified Databricks SQL procedure.
-- NOTE: SQL SECURITY INVOKER runs with the caller's permissions; T-SQL ownership chaining does not apply.
-- Converted TOP 10 to a trailing LIMIT 10 while preserving ORDER BY.
-- Converted T-SQL ISNULL(expr, default) to COALESCE(expr, default).
-- Converted the source default-schema table name to default.orders.
-- Replaced GETDATE() with CURRENT_TIMESTAMP.
CREATE OR REPLACE PROCEDURE top_customers()
LANGUAGE SQL
SQL SECURITY INVOKER
AS BEGIN
    SELECT customer_id,
           COALESCE(segment, 'unknown') AS segment,
           SUM(amount) AS total
    FROM default.orders
    WHERE order_date >= DATEADD(day, -30, CURRENT_TIMESTAMP)
    GROUP BY customer_id, segment
    ORDER BY total DESC
    LIMIT 10;
END;
```

#### For the `stale_orders.sql` file

The original T-SQL procedure:
```sql
CREATE PROCEDURE dbo.stale_orders AS
BEGIN
    SELECT order_id, customer_id
    INTO #t
    FROM dbo.orders
    WHERE status = 'open' AND order_date < DATEADD(day, -90, GETDATE());
    UPDATE dbo.orders SET status = 'stale' WHERE order_id IN (SELECT order_id FROM #t);
    SELECT COUNT(*) AS stale_count FROM #t;
END
```

The procedure produced by Lakebridge:
```sql
CREATE
    PROCEDURE dbo.stale_orders()
    LANGUAGE SQL
    SQL SECURITY INVOKER
    AS
        BEGIN
            CREATE
                TEMPORARY TABLE `#t` AS
                SELECT order_id, customer_id
                FROM dbo.orders WHERE status = 'open' AND order_date < DATE_ADD(CURRENT_TIMESTAMP(), -90);
                -- FIXME: T-SQL CURRENT_TIMESTAMP/GETDATE returns datetime with approximately 3.33 ms resolution; Databricks CURRENT_TIMESTAMP() uses microsecond precision
            UPDATE dbo.orders SET status = 'stale' WHERE order_id IN (SELECT order_id FROM `#t`);
            SELECT COUNT(*) AS stale_count FROM `#t`;
        END;
```

The procedure produced by Genie Migrate:
```sql
-- NOTE: runs with the caller's permissions (SQL SECURITY INVOKER); T-SQL ownership chaining does not apply
-- Converted the T-SQL procedure declaration to a Databricks SQL procedure in the current catalog and schema.
CREATE OR REPLACE PROCEDURE stale_orders()
LANGUAGE SQL
SQL SECURITY INVOKER
AS BEGIN
    -- Added defensive cleanup for the session temporary table before recreating it.
    DROP TEMPORARY TABLE IF EXISTS t_tmp;

    -- NOTE: status = 'open' is case-sensitive in Databricks SQL; use COLLATE UTF8_LCASE if the source collation was case-insensitive
    -- Converted SELECT INTO #t to a materialized session temporary table, dbo.orders to default.orders, and GETDATE() to CURRENT_TIMESTAMP.
    CREATE TEMPORARY TABLE t_tmp AS
    SELECT order_id, customer_id
    FROM default.orders
    WHERE status = 'open' AND order_date < DATEADD(day, -90, CURRENT_TIMESTAMP);

    -- Converted dbo.orders to default.orders and the local temporary table reference to t_tmp.
    UPDATE default.orders
    SET status = 'stale'
    WHERE order_id IN (SELECT order_id FROM t_tmp);

    -- Converted the local temporary table reference from #t to t_tmp.
    SELECT COUNT(*) AS stale_count FROM t_tmp;

    -- Added procedure-exit cleanup to preserve T-SQL local temporary table lifetime.
    DROP TEMPORARY TABLE t_tmp;
END;
```

Reading the result:
- **Both tools handle SQL Server constructs.** `TOP 10` becomes `LIMIT 10`, and each procedure receives `SQL SECURITY INVOKER`. Lakebridge replaces `ISNULL` with `IFNULL`, and Genie Migrate with `COALESCE`.
- **The date bound does not mean the same thing.** Lakebridge writes `DATE_ADD(CURRENT_TIMESTAMP(), -30)`. In this form, `date_add` returns a DATE: the bound loses the time. Genie Migrate writes `DATEADD(day, -30, CURRENT_TIMESTAMP)`, which returns a TIMESTAMP, like the original `GETDATE()`.
- **Genie Migrate chooses a target schema.** It replaces `dbo.orders` with `default.orders`, and creates the procedures without qualifying them, so they land in the current catalog and schema. Lakebridge keeps `dbo`. In both cases, the target schema is still to be decided.
- **Genie Migrate handles the temporary table better.** Lakebridge keeps the name `#t`, set in backticks. Genie Migrate renames it `t_tmp`, drops it before recreating it, then drops it again at the end of the procedure, to reproduce the lifetime of a local temporary table in T-SQL.
- **Genie Migrate explains each conversion.** A comment precedes each change, and also flags a risk: the comparison `status = 'open'` is case-sensitive in Databricks SQL. Lakebridge only comments on the precision of `GETDATE()`, with a `FIXME`.

**Conclusion**: on these two procedures, Genie Migrate produces more faithful and better documented code than Lakebridge. This finding concerns two procedures written for the example: it is not enough to rank the two tools.

# Module cleanup

The cleanup removes everything the module created: the bundle's job, the `dbxlab.m07` schema and its privileges, Lakebridge, the workspace folders and the local folder. 
The `dbxlab-wh` warehouse is not affected, since the module did not use it. 
The commands start from the `m07/lakebridge` folder, where the Lakebridge Lab ends.

The commands:
```bash
# 1. Move from the lakebridge folder to the bundle folder
cd ../bundle

# 2. Delete the job and the files deployed by the bundle
databricks bundle destroy -t dev --auto-approve

# 3. Move to the terraform folder
cd ../terraform

# 4. Delete the resources created by Terraform: the privileges, then the schema (force_destroy = true)
terraform destroy -auto-approve

# 5. Check that the dbxlab.m07 schema no longer exists (expected result: error, schema not found)
databricks schemas get dbxlab.m07 -p dbxlab

# 6. Uninstall Lakebridge (interactive: answer yes to also uninstall it from the workspace)
databricks labs uninstall lakebridge -p dbxlab

# 7. Delete the m07 folder from the workspace's shared space
databricks workspace delete /Workspace/Shared/dbxlab/m07 --recursive -p dbxlab

# 8. Delete the local m07 folder
cd ../..
rm -rf m07

# 9. Delete the module's environment variables
unset DBXLAB_WORKSPACE_URL TF_VERSION JOB_ID
```

Additional steps:
1. The Genie Migrate migration project was saved in `/Shared/dbxlab/m07/migrate`, which command #7 deletes. If it still appears in the Genie Migrate interface, delete it from there.
2. If the `~/.databrickscfg` file contains a `[dbxlab-m07-secure]` section, remove it. The connection in the "Require the vault for the token" Lab failed, but this throwaway profile must not remain.

Terraform, Java 21 and the CLI remain installed on the machine: they cost nothing.

> [!Note]
> This module is the last of the series. The `dbxlab` catalog, the `dbxlab-wh` warehouse, the budget and the usage policy are removed by following the "Series cleanup" section of Module 00.

# Summary

## What we did

In this module, we:
- created the schema `dbxlab.m07` and its `USE_SCHEMA` privilege with Terraform, with the provider pinned to 1.145.0 in `.terraform.lock.hcl`
- changed the schema comment by hand and added a `SELECT` privilege, then saw `terraform apply` restore the comment and remove the privilege
- saw CLI 1.27.0 refuse `engine: terraform` as soon as `bundle validate` ran, then deployed the job with the direct engine
- removed `max_concurrent_runs: 3` from `databricks.yml`, and read 4 after redeployment: the default value of the development mode
- found that the token of the `dbxlab` profile was in plain text, then saw the `secure` mode refuse the connection, for lack of a reachable vault
- read `samples.nyctaxi.trips` from the local machine with Databricks Connect 19.3.0, on serverless with Spark 4.2.0 and Runtime 19.16
- saw Databricks Connect refuse `SparkContext` and RDDs, and `display()` missing outside the notebook
- read the `llm_proxy_partner_powered` setting: `true`, with no value set at workspace level
- saw Genie Code replace `input_file_name()` with `_metadata.file_path`, the replacement given by the error message
- analyzed two T-SQL procedures locally with Lakebridge, then transpiled them with Morpheus, which left one `FIXME` per file
- converted the same two procedures with Genie Migrate, which asked for the definition of the temporary table `#t`
- compared the two conversions: `IFNULL` versus `COALESCE`, a date bound as DATE versus a bound as TIMESTAMP, and a target schema still to be decided

## My point of view

This module shows that an automation or migration tool sticks to what you declare. 

Here is what I take away:
- **Each resource has a single owner**:
    - Terraform removed a privilege granted by hand, because `databricks_grants` is the authority over the schema's privileges. 
    - You must define who owns each object: the platform, through Terraform, or the project team, through the bundle. 
    - An emergency privilege then goes through the repository. 
    - No dependency graph links the two tools: before a `terraform destroy`, you have to search for the jobs that still reference the schema yourself.
- **State and plan are artifacts**:
    - The lab's state is a local file, with no lock, and `-auto-approve` applies a recomputed plan. 
    - In a team, the state must be stored in a remote backend with a lock, and CI applies the saved plan (`-out tfplan`), which must be reviewed.
- **A CLI upgrade must be tested**:
    - The direct engine replaced the Terraform engine, and a removed field reverted to a default that depends on the target's mode. 
    - You must pin the CLI version in the bundle and in CI, run `bundle plan` after each upgrade, and explicitly declare the values that matter.
- **Token storage must be verified**:
    - The series' token was in plain text, with no warning at login.
    - Enforce `secure` mode on a machine that has a vault. 
- **Databricks Connect serves DataFrame code**: 
    - `SparkContext`, RDDs and `display()` stay in the notebook. 
    - Pin the Connect version in the project, without exceeding the serverless Runtime's version, and update it when serverless changes.
- **A coding agent must be reviewed**:
    - By default, it approves its own actions, and a scheduled task has no other mode. 
    - Have it ask for confirmation before running code, and do not entrust it with a scheduled task on production data. 
- **A migration is proven by its results**:
    - Both tools produced a readable first draft, but Lakebridge's date bound lost the time, and neither chose the right target schema. 
    - Validate a migrated procedure by comparing its results with the source's, on the same data. 



# Glossary

- **Bundle (Declarative Automation Bundles)**: YAML description of a Databricks project (jobs, pipelines, dashboards...), which the CLI validates, deploys and runs.
- **Databricks Connect**: Library that lets you run a program on your machine whose Spark operations execute on Databricks.
- **Terraform state (state)**: File in which Terraform keeps track of what it manages. It compares it with the declaration and with reality to compute the changes.
- **Genie Code**: The Databricks platform's coding assistant.
- **Genie Migrate**: Workspace tool that converts code from another platform, formerly the agentic code converter.
- **Infrastructure as Code (IaC)**: Description of infrastructure in code files, applied by a tool such as Terraform.
- **Lakebridge**: Databricks Labs project, installed as a CLI extension, which analyzes existing code and translates it into Databricks SQL.
- **Terraform provider**: Component that translates the resources declared in Terraform into calls to the API of the target service, for example Databricks.
- **Spark Connect**: Apache Spark protocol, based on gRPC: the client builds the query plan, and the server analyzes and executes it.
- **Transpiler**: Tool that rewrites code from one SQL dialect into another.

# Appendix: commands by section

Each block repeats the commands, queries or code of a Lab, without their outputs, in the order they appear in the article. Read the section before running it, and proceed step by step to compare your results with those of the article. If a command waits for input, lines pasted after it may not run as expected.

> [!Note]
> The commands in the [Module cleanup](#module-cleanup) section are deliberately absent from this appendix, because they delete objects. The SQL procedures in the "Comparison between Lakebridge and Genie Migrate" section are absent too: they serve to compare the two conversions, and the Lab does not run them.

## Module initialization

Back to section: [Lab: module initialization](#lab-module-initialization).

- Command #1 creates the local `m07` folder and moves into it: run commands #2 to 8 from this folder.
- Keep the same terminal for the whole module: the Labs reuse its variables and move from one folder to another.
- Command #6 checks the archive's checksum: paste commands #7 and 8, placed in the same block, only after reading `OK`.

The commands:
```bash
# 1. Create the module's local folder and move into it
mkdir -p m07/terraform m07/bundle && cd m07

# 2. Retrieve the workspace URL from the dbxlab profile
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
```

The commands:
```bash
# 3. Pin the Terraform version
export TF_VERSION=1.17.2

# 4. Download the Terraform archive for this version
curl -fsSLO "https://releases.hashicorp.com/terraform/${TF_VERSION}/terraform_${TF_VERSION}_linux_amd64.zip"

# 5. Download the SHA-256 checksum file for this version
curl -fsSLO "https://releases.hashicorp.com/terraform/${TF_VERSION}/terraform_${TF_VERSION}_SHA256SUMS"

# 6. Check the archive's checksum (expected result: OK)
grep "linux_amd64.zip" "terraform_${TF_VERSION}_SHA256SUMS" | sha256sum -c -

# 7. Extract the binary to ~/.local/bin, which is in the PATH
unzip -o "terraform_${TF_VERSION}_linux_amd64.zip" terraform -d ~/.local/bin

# 8. Check the installed version
terraform version
```

## IaC: Terraform creates the schema

Back to section: [Terraform owns the module schema](#terraform-owns-the-module-schema).

- Command #1 starts from the `m07` folder.

The commands:
```bash
# 1. Move into the terraform folder
cd terraform

# 2. Write the Terraform configuration to the main.tf file
cat > main.tf <<'EOF'
terraform {
  # Require the installed binary at initialization
  required_version = "= 1.17.2"
  required_providers {
    databricks = {
      # Use the official provider
      source  = "databricks/databricks"
      # Pin the version, recorded in .terraform.lock.hcl
      version = "= 1.145.0"
    }
  }
}

provider "databricks" {
  # Use the workspace profile from ~/.databrickscfg, without account_id
  profile = "dbxlab"
}

resource "databricks_schema" "m07" {
  catalog_name  = "dbxlab"
  name          = "m07"
  comment       = "Module 7 - managed by Terraform"
  properties    = { project = "dbxlab", module = "m07" }
  # Delete the schema even if the bundle left objects in it
  force_destroy = true
}

resource "databricks_grants" "m07" {
  # Be the authority: the resource owns all privileges on the schema
  schema = databricks_schema.m07.id
  grant {
    # Target the built-in group that contains all account users
    principal  = "account users"
    privileges = ["USE_SCHEMA"]
  }
}
EOF

# 3. Initialize the folder: download the provider and write the lock file
terraform init

# 4. Compute the plan and save it (expected result: 2 resources to add)
terraform plan -out tfplan

# 5. Apply the saved plan
terraform apply tfplan
```

The commands:
```bash
# 6. Read the full name, comment and properties of the schema
databricks schemas get dbxlab.m07 -p dbxlab | jq '{full_name, comment, properties}'

# 7. Read the privileges on the schema (expected result: USE_SCHEMA for account users)
databricks grants get schema dbxlab.m07 -p dbxlab

# 8. List the files Terraform wrote to the folder (lock file and state are local)
ls -1a .
```

## IaC: manual change

Back to section: [What Terraform reverts when you touch things by hand](#what-terraform-reverts-when-you-touch-things-by-hand).

- The Lab continues in the `terraform` folder from the previous Lab.
- Command #12 applies the changes without a confirmation prompt: paste it only after reading the plan of command #11, placed in the same block.

The commands:
```bash
# 9. Change the schema comment outside Terraform
databricks schemas update dbxlab.m07 --comment "changed by hand" -p dbxlab

# 10. Grant SELECT to account users on the schema, outside Terraform
databricks grants update schema dbxlab.m07 -p dbxlab \
  --json '{"changes": [{"principal": "account users", "add": ["SELECT"]}]}'

# 11. Compute the plan (expected result: 2 resources to change, SELECT removed)
terraform plan

# 12. Apply the changes without a confirmation prompt
terraform apply -auto-approve

# 13. Re-read the privileges on the schema (expected result: USE_SCHEMA only)
databricks grants get schema dbxlab.m07 -p dbxlab
```

## IaC: bundle engine

Back to section: [The Terraform engine is gone](#the-terraform-engine-is-gone).

- Command #14 starts from the `terraform` folder.
- Commands #18 and #19 fail on purpose, because of `engine: terraform`.

The commands:
```bash
# 14. Move from the terraform folder to the bundle folder, and create the src folder there
cd ../bundle && mkdir -p src

# 15. Write the Python notebook heartbeat.py
cat > src/heartbeat.py <<'EOF'
# Databricks notebook source
spark.sql("CREATE TABLE IF NOT EXISTS dbxlab.m07.heartbeat (ts TIMESTAMP)")   # schema owned by Terraform
spark.sql("INSERT INTO dbxlab.m07.heartbeat VALUES (current_timestamp())")
EOF

# 16. Write the bundle's databricks.yml file, with the Terraform engine
cat > databricks.yml <<'EOF'
bundle:
  name: dbxlab-m07
  engine: terraform                # removed in CLI 1.20.0
targets:
  dev:
    mode: development              # prefixes the job name with the user and pauses schedules
    default: true
    workspace:
      profile: dbxlab              # same profile as Terraform
resources:
  jobs:
    dbxlab_m07_job:
      name: dbxlab_m07_job
      max_concurrent_runs: 3
      tags: {project: dbxlab, module: m07}
      tasks:
        - task_key: heartbeat
          notebook_task:
            notebook_path: ./src/heartbeat.py   # no cluster: serverless, never run here
EOF

# 17. Print the CLI version
databricks --version

# 18. Validate the bundle
databricks bundle validate -t dev

# 19. Deploy the bundle (expected result: refusal, because of engine: terraform)
databricks bundle deploy -t dev
```

The commands:
```bash
# 20. Replace terraform with direct in databricks.yml
sed -i 's/engine: terraform                # removed in CLI 1.20.0/engine: direct                   # the only engine since CLI 1.20.0/' databricks.yml

# 21. Check the replacement
grep -n 'engine' databricks.yml

# 22. Validate the bundle
databricks bundle validate -t dev

# 23. Deploy the bundle (expected result: success)
databricks bundle deploy -t dev
```

## IaC: removed field

Back to section: [A removed field reverts to its default](#a-removed-field-reverts-to-its-default).

- The Lab continues in the `bundle` folder from the previous Lab.

The commands:
```bash
# 24. Retrieve the identifier of the job deployed by the bundle
JOB_ID=$(databricks bundle summary -t dev -o json | jq -r '.resources.jobs.dbxlab_m07_job.id')

# 25. Read max_concurrent_runs in the job configuration (expected result: 3)
databricks jobs get "$JOB_ID" -p dbxlab | jq .settings.max_concurrent_runs

# 26. Remove the max_concurrent_runs line from the databricks.yml file
sed -i '/max_concurrent_runs: 3/d' databricks.yml

# 27. Compute the bundle plan
databricks bundle plan -t dev

# 28. Redeploy the bundle
databricks bundle deploy -t dev

# 29. Read max_concurrent_runs again (expected result: the default value, no longer 3)
databricks jobs get "$JOB_ID" -p dbxlab | jq .settings.max_concurrent_runs
```

## IaC: token storage

Back to section: [Require the vault for the token](#require-the-vault-for-the-token).

- Command #32 uses the `DBXLAB_WORKSPACE_URL` variable from initialization.
- On the series' workstation, command #32 fails, because no vault is reachable. If a `dbxlab-m07-secure` profile is then present in `~/.databrickscfg`, remove it.

The commands:
```bash
# 30. Read the token storage mode of the dbxlab profile
databricks auth describe -p dbxlab | grep -iE 'auth|storage|type'

# 31. Read the storage setting in the ~/.databrickscfg file
grep -A1 '__settings__' ~/.databrickscfg

# 32. Attempt a connection in secure mode (expected result: error)
DATABRICKS_AUTH_STORAGE=secure databricks auth login --profile dbxlab-m07-secure --host "$DBXLAB_WORKSPACE_URL"
```

## Connect: local code

Back to section: [Local code running on serverless](#local-code-running-on-serverless).

- Command #1 starts from the `bundle` folder.

The commands:
```bash
# 1. Go back up from the bundle folder to the m07 folder (if needed)
cd ..

# 2. Create the uv project dbxlab-m07-connect in Python 3.12
uv init --python 3.12 dbxlab-m07-connect

# 3. Move into the project
cd dbxlab-m07-connect

# 4. Add Databricks Connect, version 19.3
uv add "databricks-connect==19.3.*"

# 5. Write the Python script main.py
cat > main.py <<'EOF'
from databricks.connect import DatabricksSession

# Open a serverless session, authenticated with the dbxlab profile from ~/.databrickscfg
spark = DatabricksSession.builder.serverless().profile("dbxlab").getOrCreate()
spark.read.table("samples.nyctaxi.trips").show(5)
print("spark version:", spark.version)
version_info = spark.sql("SELECT current_version()").first()[0]
print("serverless runtime (DBR):", version_info.dbr_version)
EOF

# 6. Run the script
uv run python main.py

# 7. Check the installed version of databricks-connect
uv pip list | grep -i databricks-connect
```

## Connect: limits

Back to section: [What stays in the notebook](#what-stays-in-the-notebook).

- The script is written in the project from the previous Lab.

The commands:
```bash
# 8. Write the Python script limits.py
cat > limits.py <<'EOF'
from databricks.connect import DatabricksSession

spark = DatabricksSession.builder.serverless().profile("dbxlab").getOrCreate()

# Print, for each attempt, the exception type and the beginning of its message
for label, attempt in [
    ("sparkContext", lambda: spark.sparkContext),
    ("rdd.collect", lambda: spark.range(3).rdd.collect()),
    # Notebook-specific function
    ("display", lambda: display(spark.range(3))),
]:
    try:
        attempt()
        print(label, "-> accepted")
    except Exception as e:
        print(label, "->", type(e).__name__, str(e)[:200])

# DataFrame API: works locally
spark.range(3).show()
EOF

# 9. Run the script
uv run python limits.py
```

## Genie Code: setting

Back to section: [The setting that governs agent mode](#the-setting-that-governs-agent-mode).

The commands:
```bash
# 10. Read the workspace's llm_proxy_partner_powered setting
databricks api get /api/2.1/settings/llm_proxy_partner_powered -p dbxlab | jq .
```

## Genie Code: fixing a cell

Back to section: [Genie Code fixes a cell, step by step](#genie-code-fixes-a-cell-step-by-step).

- Both cells run in a serverless notebook.
- Cell #11 fails on purpose.
- Cell #12 uses the code fixed by Genie Code: ask it for the fix first, as the Lab describes.

The Python code to run in a notebook cell:
```python
# 11. Read the source file of each row with input_file_name() (expected result: error)
spark.sql("SELECT input_file_name() AS source_file, * FROM samples.nyctaxi.trips LIMIT 3").show()
```

The code fixed by Genie Code:
```python
# 12. Read the source file of each row with _metadata.file_path
spark.sql("SELECT _metadata.file_path AS source_file, * FROM samples.nyctaxi.trips LIMIT 3").show()
```

## Migration: Lakebridge

Back to section: [Lakebridge: analyze and transpile T-SQL locally](#lakebridge-analyze-and-transpile-t-sql-locally).

- Command #1 applies to openSUSE (`zypper`) and uses `sudo`: if it asks for a password, run it on its own.
- Command #5 is interactive: choose `mssql`, then Morpheus, and keep the default values.
- The pip update block is only needed if command #4 fails with the error quoted above this block.
- Command #6 starts from the `dbxlab-m07-connect` folder.

The commands:
```bash
# 1. Install Java 21, required by the Morpheus transpiler
sudo zypper install -y java-21-openjdk

# 2. Check the Java version
java -version

# 3. Check the Python version
python3 --version

# 4. Install Lakebridge
databricks labs install lakebridge -p dbxlab

# 5. Install the transpilers (interactive: choose mssql, then Morpheus, and keep the default values)
databricks labs lakebridge install-transpile -p dbxlab
```

If command #4 returns the error "Error: python: failed to install dependencies of .", update pip in the Lakebridge environment, then run command #4 again:
```bash
# Update pip in the Lakebridge virtual environment
~/.databricks/labs/lakebridge/state/venv/bin/python3 -m pip install --upgrade pip
```

The commands:
```bash
# 6. Go back up from the dbxlab-m07-connect folder to the m07 folder
cd ..

# 7. Create the Lakebridge folders
mkdir -p lakebridge/tsql lakebridge/out

# 8. Move into the lakebridge folder
cd lakebridge

# 9. Write the T-SQL procedure top_customers.sql
cat > tsql/top_customers.sql <<'EOF'
CREATE PROCEDURE dbo.top_customers AS
BEGIN
    SELECT TOP 10 customer_id,
           ISNULL(segment, 'unknown') AS segment,
           SUM(amount) AS total
    FROM dbo.orders
    WHERE order_date >= DATEADD(day, -30, GETDATE())
    GROUP BY customer_id, segment
    ORDER BY total DESC;
END
EOF

# 10. Write the T-SQL procedure stale_orders.sql
cat > tsql/stale_orders.sql <<'EOF'
CREATE PROCEDURE dbo.stale_orders AS
BEGIN
    SELECT order_id, customer_id
    INTO #t
    FROM dbo.orders
    WHERE status = 'open' AND order_date < DATEADD(day, -90, GETDATE());
    UPDATE dbo.orders SET status = 'stale' WHERE order_id IN (SELECT order_id FROM #t);
    SELECT COUNT(*) AS stale_count FROM #t;
END
EOF

# 11. Analyze the files in the tsql folder (Excel report written to out/report)
databricks labs lakebridge analyze --source-directory tsql --report-file out/report \
  --source-tech "MS SQL Server" -p dbxlab

# 12. List the contents of the out folder
ls -l out/

# 13. Transpile the files in the tsql folder to the out folder
databricks labs lakebridge transpile --input-source "$(pwd)/tsql" --output-folder "$(pwd)/out" \
  --source-dialect mssql --skip-validation true -p dbxlab

# 14. Display the transpiled files in the out folder
for f in out/*.sql; do echo "== $f"; cat "$f"; done
```

## Migration: Genie Migrate

Back to section: [Genie Migrate on the same batch](#genie-migrate-on-the-same-batch).

- The Lab continues in the `lakebridge` folder from the previous Lab.
- After command #18, the rest of the Lab takes place in the workspace interface.

The commands:
```bash
# 15. Create the source folder in the workspace's shared space
databricks workspace mkdirs /Workspace/Shared/dbxlab/m07/migrate/source -p dbxlab

# 16. Create the target folder in the workspace's shared space
databricks workspace mkdirs /Workspace/Shared/dbxlab/m07/migrate/target -p dbxlab

# 17. Import the contents of the tsql folder into the source folder
databricks workspace import-dir tsql /Workspace/Shared/dbxlab/m07/migrate/source -p dbxlab

# 18. Check that the T-SQL files are in the source folder
databricks workspace list /Workspace/Shared/dbxlab/m07/migrate/source -p dbxlab
```
