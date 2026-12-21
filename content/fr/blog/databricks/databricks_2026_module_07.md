---
Categories : ["Databricks"]
Tags : ["Databricks"]
series : ["Databricks 2026"]
series_order : 8
title : "Databricks 2026 : l'essentiel - Module n°07 - DevOps et Migration"
date : 2027-01-24
draft : false
toc: true
---

Nous allons faire le point sur les évolutions de l'industrialisation, du développement local et de la migration sur la plateforme [Databricks](https://www.databricks.com/) à la fin de 2026. 
Le module couvre l'Infrastructure as Code avec Terraform, les Declarative Automation Bundles et la CLI, le développement local avec Databricks Connect et Genie Code, ainsi que la migration technique avec Lakebridge et Genie Migrate.

<!--more-->
Ce module n°07, le dernier de la série, s'appuie sur un workspace Premium sur AWS et propose des Labs à reproduire en autonomie.

_Note n°1 : Certains termes techniques resteront en anglais pour faciliter la compréhension._
_Note n°2 : Les articles ne visent pas l'exhaustivité, ils se concentrent sur ce que je trouve le plus intéressant._
_Note n°3 : Les informations se basent sur l'état de la plateforme Databricks à la fin du mois de novembre 2026._

# Introduction

Deux noms ont changé, sans que les fonctions changent ([table des renommages](https://docs.databricks.com/aws/en/resources/product-name-changes)) :
- Databricks Asset Bundles est devenu Declarative Automation Bundles
- Databricks Assistant est devenu Genie Code.

Le module suit le plan suivant :
- [**Infrastructure as Code**](#infrastructure-as-code--terraform-declarative-automation-bundles-cli) : Terraform, Declarative Automation Bundles et CLI
- [**Développement local**](#développement-local--databricks-connect-ide-genie-code) : Databricks Connect, l'extension IDE et Genie Code
- [**Migration technique**](#migration-technique--genie-migrate-et-lakebridge) : Genie Migrate et Lakebridge

En fin d'article, une [annexe](#annexe--les-commandes-par-partie) regroupe les commandes, les requêtes et le code des Labs, pour les copier plus facilement.

L'essentiel du module (statuts à fin novembre 2026, exemples exécutés en novembre 2026) :
- La [page des bonnes pratiques](https://docs.databricks.com/aws/en/developers/best-practices) recommande Terraform pour les ressources du cloud et les ressources externes, ainsi que pour les actions réservées aux administrateurs, comme la création d'un workspace ou la configuration réseau du cloud. Elle recommande les bundles pour toutes les autres ressources Databricks.
- Un bundle déclare aussi des catalogues, des schémas, leurs droits et des warehouses ([page des ressources des bundles](https://docs.databricks.com/aws/en/dev-tools/bundles/resources)). La frontière entre les deux outils suit donc deux critères : ce qui sort de Databricks, et le niveau de privilège.
- Avec le moteur direct des bundles, un champ retiré de la configuration revient à sa valeur par défaut au déploiement suivant.
- La ressource Terraform `databricks_grants` fait autorité sur les droits d'un objet : un droit ajouté à la main disparaît au prochain `apply`.
- Databricks Connect exécute sur le serverless le code DataFrame et SQL écrit sur le poste. Il ne prend en charge ni `display()`, ni `SparkContext`, ni les RDD.
- Les capacités agentiques de Genie Code exigent le réglage des fonctions IA partenaires (partner-powered AI features), que Databricks est en train de retirer : chaque workspace garde sa valeur actuelle ([page des fonctions IA partenaires](https://docs.databricks.com/aws/en/databricks-ai/partner-powered)). 
- Genie Migrate est GA pour la conversion SQL, et ses cibles notebooks et pipelines restent en Beta ([documentation de Genie Migrate](https://docs.databricks.com/aws/en/migration/genie-migrate/)). Lakebridge est un projet Databricks Labs, fourni "AS-IS", sans SLA ([dépôt de Lakebridge](https://github.com/databrickslabs/lakebridge)).

# Lab : initialisation du module

## Le dossier local

Le dossier `m07` regroupe les fichiers des Labs Terraform et bundle. L'URL du workspace sert au Lab "Exiger le coffre pour le jeton", qui crée un second profil.

Les commandes :
```bash
# 1. Créer le dossier local du module et s'y placer
mkdir -p m07/terraform m07/bundle && cd m07

# 2. Récupérer l'URL du workspace depuis le profil dbxlab
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
```

## Terraform, en version fixée

HashiCorp publie des dépôts de paquets pour Ubuntu, Debian, RHEL, Fedora, Amazon Linux et Homebrew, mais pas pour openSUSE ([page d'installation de Terraform](https://developer.hashicorp.com/terraform/install)). Sur openSUSE, le Lab télécharge donc le binaire, contrôle son empreinte SHA-256, puis le copie dans `~/.local/bin`.

La version fixée, le téléchargement de l'archive et le contrôle de son empreinte :
```bash
# 3. Fixer la version de Terraform
export TF_VERSION=1.17.2

# 4. Télécharger l'archive de Terraform dans cette version
curl -fsSLO "https://releases.hashicorp.com/terraform/${TF_VERSION}/terraform_${TF_VERSION}_linux_amd64.zip"

# 5. Télécharger le fichier des empreintes SHA-256 de cette version
curl -fsSLO "https://releases.hashicorp.com/terraform/${TF_VERSION}/terraform_${TF_VERSION}_SHA256SUMS"

# 6. Contrôler l'empreinte de l'archive (résultat attendu : OK)
grep "linux_amd64.zip" "terraform_${TF_VERSION}_SHA256SUMS" | sha256sum -c -
```

Résultat de la commande n°6 :
```console
$ grep "linux_amd64.zip" "terraform_${TF_VERSION}_SHA256SUMS" | sha256sum -c -
terraform_1.17.2_linux_amd64.zip: OK
```

L'extraction du binaire et la vérification de la version installée :
```bash
# 7. Extraire le binaire dans ~/.local/bin, présent dans le PATH
unzip -o "terraform_${TF_VERSION}_linux_amd64.zip" terraform -d ~/.local/bin

# 8. Vérifier la version installée
terraform version
```

Résultat de la commande n°8 :
```console
$ terraform version
Terraform v1.17.2
on linux_amd64
```

# Infrastructure as Code : Terraform, Declarative Automation Bundles, CLI

## Présentation

**Terraform décrit un état voulu, puis le compare à la réalité** :
- Un fichier HCL déclare des ressources. `terraform plan` calcule l'écart entre cette déclaration, le fichier d'état et ce que renvoie l'API, puis `terraform apply` comble cet écart. 
- Le provider `databricks/databricks` traduit les ressources en appels à l'API Databricks, et s'authentifie par un profil de `~/.databrickscfg`.

**Un bundle décrit un projet Databricks en YAML** :
- Avec les Declarative Automation Bundles (DAB), la CLI valide, déploie et exécute un projet décrit dans `databricks.yml` : jobs, pipelines, tableaux de bord, avec une cible (target) par environnement. 
- Dans l'éditeur de bundles du workspace, une modification d'un job ou d'un pipeline faite dans l'interface est reportée dans le YAML du bundle. À fin novembre 2026, cette fonction est en Public Preview, et elle ne couvre pas les ressources définies en Python.

**Les bundles ont changé de moteur** :
- Jusqu'à la CLI 1.19, un bundle pouvait être traduit en Terraform pour être déployé. 
- La CLI 1.20.0 retire le moteur Terraform : `engine: terraform` y renvoie une erreur, et la documentation renvoie à la CLI 1.19 pour continuer à l'utiliser ([documentation du moteur direct](https://docs.databricks.com/aws/en/dev-tools/bundles/direct)). 
- Le comportement change aussi. Quand un champ est retiré du `databricks.yml`, le moteur Terraform laissait la valeur en place, alors que le moteur direct "reverts the value to the resource's default".

**La frontière entre Terraform et les bundles** :
- La [page des bonnes pratiques](https://docs.databricks.com/aws/en/developers/best-practices) réserve Terraform aux ressources du cloud et aux ressources externes, ainsi qu'aux "Admin actions that non-privileged users should not perform". 
- Pour le reste, elle écrit : "Use Declarative Automation Bundles for all other Databricks resources". 
- La même page recommande :
    - de petits bundles ciblés, avec dans un même bundle tout ce que possède une équipe
    - deux workspaces, un de développement et un de production, pour une équipe de moins de cinq data engineers, et un troisième workspace de recette au-delà
    - des service principals pour toute automatisation hors développement, et Workload Identity Federation (OIDC) pour la CI/CD dans les secteurs réglementés.

**Un bundle déclare bien plus que des jobs** :
- La [page des ressources des bundles](https://docs.databricks.com/aws/en/dev-tools/bundles/resources) liste notamment `catalog` (avec ses `grants`), `schema`, `volume`, `secret_scope`, `external_location`, `sql_warehouse`, `app`, `dashboard` et `model_service`. 
- La frontière avec Terraform suit donc deux critères : ce qui sort de Databricks, et le niveau de privilège. 
- Pour chaque ressource, la question utile devient : qui a le droit de la changer ? Si c'est l'équipe plateforme, la ressource va dans Terraform. Si c'est l'équipe qui possède le projet, elle va dans le bundle.

Le tableau suivant applique ces deux critères :

| Ressource                         | Qui la change     | Outil recommandé         | Pourquoi                                  |
| --------------------------------- | ----------------- | ------------------------ | ----------------------------------------- |
| Rôle IAM, bucket, réseau          | équipe cloud      | Terraform (provider AWS) | sort de Databricks                        |
| Catalogue, schéma partagé, grants | équipe plateforme | Terraform                | action d'administration                   |
| Schéma propre à un projet         | équipe projet     | bundle ou Terraform      | selon que sa création est réservée ou non |
| Job, pipeline, dashboard          | équipe projet     | bundle                   | ressource Databricks ordinaire            |

**Cas d'usage** : Une équipe plateforme et deux équipes data travaillent sur un workspace de développement et un de production. Le dépôt de la plateforme, en Terraform, porte les catalogues, les schémas partagés, les grants, la configuration de connectivité réseau (NCC) et les budgets. Il est déployé par un service principal administrateur et revu par l'équipe plateforme. Chaque équipe data a son bundle (jobs, pipelines, tableaux de bord), déployé par sa CI avec OIDC.
- **Avantages** : les droits se revoient à part, une erreur d'une équipe ne touche que ses ressources, et les bundles restent petits.
- **Inconvénients** : deux outils, deux états et deux CI, des références par nom à travers la frontière, des montées de version de la CLI à surveiller, et une règle écrite qui dit qui possède les schémas, puisque les deux outils savent les créer.

## Points d'attention

**Deux outils, deux états, aucun lien entre eux** : C'est l'argument le plus fort contre la séparation
- Un bundle garde son propre état, distinct de celui de Terraform. 
- Le job d'un bundle cite le schéma créé par Terraform par son nom, une simple chaîne de caractères : aucun graphe de dépendances ne traverse la frontière. 
- Un `terraform destroy` ne voit donc pas le job qui dépend encore du schéma, et l'erreur n'apparaît qu'à l'exécution du job. 
- Pour une petite équipe sans plateforme dédiée, un seul bundle suffit, tant que personne n'a besoin de restreindre la création des schémas.

**Une montée de version de la CLI n'est pas toujours neutre** :
- Le passage au moteur direct l'a montré : un champ retiré du YAML ne garde plus sa valeur. 
- Il vaut mieux fixer la version de la CLI dans le bundle (`bundle.databricks_cli_version`) et dans la CI, lancer `databricks bundle plan` après chaque montée de version, et déclarer explicitement les valeurs à conserver.

**`databricks_grants` remplace les droits, il ne les ajoute pas** :
- La ressource fait autorité sur les droits d'un objet : "Configuring this resource for a securable will OVERWRITE any existing grants", et "changes made outside of Terraform will be reset" ([documentation de `databricks_grants`](https://registry.terraform.io/providers/databricks/databricks/latest/docs/resources/grants)). 
- Un droit accordé à la main en urgence disparaît au prochain `apply`. C'est voulu quand Terraform fait foi, et c'est un piège quand deux équipes accordent des droits sur le même schéma par deux chemins. 


## Lab

### Terraform possède le schéma du module

**Démarche** : Terraform crée le schéma `dbxlab.m07` et donne `USE_SCHEMA` au groupe `account users`. La CLI lit ensuite le schéma et ses droits, puis on liste les fichiers que Terraform a laissés dans le dossier.

La configuration Terraform et l'initialisation du dossier `terraform` :
```bash
# 1. Se placer dans le dossier terraform
cd terraform

# 2. Écrire la configuration Terraform dans le fichier main.tf
cat > main.tf <<'EOF'
terraform {
  # Exiger le binaire installé à l'initialisation
  required_version = "= 1.17.2"
  required_providers {
    databricks = {
      # Utiliser le provider officiel
      source  = "databricks/databricks"
      # Fixer la version, enregistrée dans .terraform.lock.hcl
      version = "= 1.145.0"
    }
  }
}

provider "databricks" {
  # Utiliser le profil de workspace de ~/.databrickscfg, sans account_id
  profile = "dbxlab"
}

resource "databricks_schema" "m07" {
  catalog_name  = "dbxlab"
  name          = "m07"
  comment       = "Module 7 - managed by Terraform"
  properties    = { project = "dbxlab", module = "m07" }
  # Supprimer le schéma même si le bundle y a laissé des objets
  force_destroy = true
}

resource "databricks_grants" "m07" {
  # Faire autorité : la ressource possède tous les droits du schéma
  schema = databricks_schema.m07.id
  grant {
    # Cibler le groupe intégré qui contient tous les utilisateurs du compte
    principal  = "account users"
    privileges = ["USE_SCHEMA"]
  }
}
EOF

# 3. Initialiser le dossier : télécharger le provider et écrire le fichier de verrouillage
terraform init
```

Résultat de la commande n°3 :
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

Le calcul du plan, enregistré dans `tfplan` :
```bash
# 4. Calculer le plan et l'enregistrer (résultat attendu : 2 ressources à ajouter)
terraform plan -out tfplan
```

Résultat de la commande n°4 :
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

L'application du plan enregistré :
```bash
# 5. Appliquer le plan enregistré
terraform apply tfplan
```

Résultat de la commande n°5 :
```console
$ terraform apply tfplan
databricks_schema.m07: Creating...
databricks_schema.m07: Creation complete after 2s [id=dbxlab.m07]
databricks_grants.m07: Creating...
databricks_grants.m07: Creation complete after 0s [id=schema/dbxlab.m07]

Apply complete! Resources: 2 added, 0 changed, 0 destroyed.
```

Lecture du résultat :
- **Le provider est signé par Databricks.** `terraform init` installe la version 1.145.0, signée par son éditeur ("self-signed"), et écrit `.terraform.lock.hcl` pour figer ce choix.
- **Le plan annonce deux créations.** Le schéma et ses droits donnent "2 to add". L'identifiant du schéma n'est connu qu'après sa création, et `databricks_grants` en dépend.
- **L'apply respecte cette dépendance.** Le plan liste les ressources par ordre alphabétique, mais le schéma est créé d'abord (`id=dbxlab.m07`), puis ses droits (`id=schema/dbxlab.m07`).

La lecture du schéma :
```bash
# 6. Lire le nom complet, le commentaire et les propriétés du schéma
databricks schemas get dbxlab.m07 -p dbxlab | jq '{full_name, comment, properties}'
```

Résultat de la commande n°6 :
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

La lecture des droits sur le schéma :
```bash
# 7. Lire les droits sur le schéma (résultat attendu : USE_SCHEMA pour account users)
databricks grants get schema dbxlab.m07 -p dbxlab
```

Résultat de la commande n°7 :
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

La liste des fichiers du dossier :
```bash
# 8. Lister les fichiers que Terraform a écrits dans le dossier (verrouillage et état sont locaux)
ls -1a .
```

Résultat de la commande n°8 :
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

Lecture du résultat :
- **Le schéma porte ce que le code déclare** : le commentaire et les deux propriétés.
- **Le schéma n'a qu'un droit** : `USE_SCHEMA` pour `account users`, celui que déclare `databricks_grants`.
- **L'état est un fichier local.** `terraform.tfstate` est dans le dossier, sans partage ni verrou. En équipe, l'état va dans un backend distant, avec un verrou.

### Ce que Terraform reprend quand on touche à la main

**Démarche** : la CLI fait deux modifications hors de Terraform : elle change le commentaire du schéma et donne `SELECT` à `account users`. `terraform plan` doit alors proposer de remettre le commentaire et de **retirer** le droit ajouté.
Le Lab reprend dans le dossier `terraform` du Lab précédent.

La modification du commentaire, hors de Terraform :
```bash
# 9. Modifier le commentaire du schéma hors de Terraform
databricks schemas update dbxlab.m07 --comment "changed by hand" -p dbxlab
```

Résultat de la commande n°9 :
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

L'ajout du droit `SELECT`, hors de Terraform :
```bash
# 10. Donner SELECT à account users sur le schéma, hors de Terraform
databricks grants update schema dbxlab.m07 -p dbxlab \
  --json '{"changes": [{"principal": "account users", "add": ["SELECT"]}]}'
```

Résultat de la commande n°10 :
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

Le calcul du plan :
```bash
# 11. Calculer le plan (résultat attendu : 2 ressources à modifier, SELECT retiré)
terraform plan
```

Résultat de la commande n°11 :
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

L'application sans demande de confirmation :
```bash
# 12. Appliquer les changements sans demande de confirmation
terraform apply -auto-approve
```

Résultat de la commande n°12 :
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

La relecture des droits sur le schéma :
```bash
# 13. Relire les droits sur le schéma (résultat attendu : USE_SCHEMA seul)
databricks grants get schema dbxlab.m07 -p dbxlab
```

Résultat de la commande n°13 :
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

Lecture du résultat :
- **Le plan voit les deux écarts.** Le commentaire revient à "Module 7 - managed by Terraform", et le bloc `grant` est remplacé par un bloc sans `SELECT`.
- **Le droit ajouté à la main disparaît.** Après l'apply, `account users` n'a plus que `USE_SCHEMA` : `databricks_grants` fait autorité sur tous les droits du schéma.


### Le moteur Terraform n'est plus là

**Démarche** : un bundle minimal déclare un job dont la tâche écrirait dans `dbxlab.m07`, le schéma créé par Terraform. Le bundle demande d'abord le moteur Terraform (`engine: terraform`), puis le moteur direct. Le contenu des fichiers reste en anglais, parce que le résultat n°21 cite la ligne modifiée du `databricks.yml`.

L'écriture du notebook et du fichier `databricks.yml`, avec le moteur Terraform, puis la version de la CLI :
```bash
# 14. Passer du dossier terraform au dossier bundle, et y créer le dossier src
cd ../bundle && mkdir -p src

# 15. Écrire le notebook Python heartbeat.py
cat > src/heartbeat.py <<'EOF'
# Databricks notebook source
spark.sql("CREATE TABLE IF NOT EXISTS dbxlab.m07.heartbeat (ts TIMESTAMP)")   # schema owned by Terraform
spark.sql("INSERT INTO dbxlab.m07.heartbeat VALUES (current_timestamp())")
EOF

# 16. Écrire le fichier databricks.yml du bundle, avec le moteur Terraform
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

# 17. Afficher la version de la CLI
databricks --version
```

Résultat de la commande n°17 :
```console
$ databricks --version
Databricks CLI v1.27.0
```

La validation du bundle :
```bash
# 18. Valider le bundle
databricks bundle validate -t dev
```

Résultat de la commande n°18 :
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

Le déploiement du bundle :
```bash
# 19. Déployer le bundle (résultat attendu : refus, à cause de engine: terraform)
databricks bundle deploy -t dev
```

Résultat de la commande n°19 :
```console
$ databricks bundle deploy -t dev
Error: the Terraform deployment engine has been removed in Databricks CLI v1.20.0
  in databricks.yml:3:11

Remove the "bundle.engine" setting (or set it to "direct") to deploy with the direct engine; existing Terraform state is migrated automatically. To keep using Terraform, revert to Databricks CLI v1.19.x.
See https://docs.databricks.com/dev-tools/bundles/direct for details
```

Lecture du résultat :
- **Le refus arrive dès la validation.** `bundle validate` échoue avant tout déploiement, et désigne la ligne 3 du `databricks.yml`.
- **Le message donne les deux issues** : retirer `bundle.engine` ou le passer à `direct`, l'état Terraform existant étant alors migré automatiquement, ou revenir à la CLI v1.19.x.

Le passage au moteur direct et sa vérification :
```bash
# 20. Remplacer le moteur terraform par direct dans databricks.yml
sed -i 's/engine: terraform                # removed in CLI 1.20.0/engine: direct                   # the only engine since CLI 1.20.0/' databricks.yml

# 21. Vérifier le remplacement
grep -n 'engine' databricks.yml
```

Résultat de la commande n°21 :
```console
$ grep -n 'engine' databricks.yml
3:  engine: direct                   # the only engine since CLI 1.20.0
```

La nouvelle validation du bundle :
```bash
# 22. Valider le bundle
databricks bundle validate -t dev
```

Résultat de la commande n°22 :
```console
$ databricks bundle validate -t dev
Name: dbxlab-m07
Target: dev
Workspace:
  User: lab.admin@dbxlab.fr
  Path: /Workspace/Users/lab.admin@dbxlab.fr/.bundle/dbxlab-m07/dev

Validation OK!
```

Le déploiement avec le moteur direct :
```bash
# 23. Déployer le bundle (résultat attendu : succès)
databricks bundle deploy -t dev
```

Résultat de la commande n°23 :
```console
$ databricks bundle deploy -t dev
Uploading bundle files to /Workspace/Users/lab.admin@dbxlab.fr/.bundle/dbxlab-m07/dev/files...
Created jobs.dbxlab_m07_job
Files: 2 uploaded, 0 deleted
Resources: 1 created, 0 changed, 0 deleted, 0 unchanged
```

Lecture du résultat :
- **Le moteur direct déploie sans Terraform.** Le job est créé ("Created jobs.dbxlab_m07_job"), et les fichiers du bundle sont copiés dans le dossier `.bundle` de l'utilisateur.
- **Le job n'est pas lancé.** La table `heartbeat` n'est donc pas créée, et le schéma `dbxlab.m07` reste vide.

### Un champ retiré revient à son défaut

**Démarche** : le job porte `max_concurrent_runs: 3`. On retire cette ligne du `databricks.yml`, on lit le plan, on redéploie, puis on relit la valeur. Le Lab reprend dans le dossier `bundle` du Lab précédent.

L'identifiant du job et la valeur de `max_concurrent_runs` avant la modification :
```bash
# 24. Récupérer l'identifiant du job déployé par le bundle
JOB_ID=$(databricks bundle summary -t dev -o json | jq -r '.resources.jobs.dbxlab_m07_job.id')

# 25. Lire max_concurrent_runs dans la configuration du job (résultat attendu : 3)
databricks jobs get "$JOB_ID" -p dbxlab | jq .settings.max_concurrent_runs
```

Résultat de la commande n°25 :
```console
$ databricks jobs get "$JOB_ID" -p dbxlab | jq .settings.max_concurrent_runs
3
```

Le retrait de la ligne, puis le plan du bundle :
```bash
# 26. Retirer la ligne max_concurrent_runs du fichier databricks.yml
sed -i '/max_concurrent_runs: 3/d' databricks.yml

# 27. Calculer le plan du bundle
databricks bundle plan -t dev
```

Résultat de la commande n°27 :
```console
$ databricks bundle plan -t dev
update jobs.dbxlab_m07_job

Plan: 0 to add, 1 to change, 0 to delete, 0 unchanged
```

Le redéploiement du bundle :
```bash
# 28. Redéployer le bundle
databricks bundle deploy -t dev
```

Résultat de la commande n°28 :
```console
$ databricks bundle deploy -t dev
Uploading bundle files to /Workspace/Users/lab.admin@dbxlab.fr/.bundle/dbxlab-m07/dev/files...
Updated jobs.dbxlab_m07_job
Files: 1 uploaded, 0 deleted
Resources: 0 created, 1 changed, 0 deleted, 0 unchanged
```

La relecture de la valeur :
```bash
# 29. Relire max_concurrent_runs (résultat attendu : la valeur par défaut, et non plus 3)
databricks jobs get "$JOB_ID" -p dbxlab | jq .settings.max_concurrent_runs
```

Résultat de la commande n°29 :
```console
$ databricks jobs get "$JOB_ID" -p dbxlab | jq .settings.max_concurrent_runs
4
```

Lecture du résultat :
- **Le plan annonce une modification** du job ("1 to change"), sans dire quel champ change.
- **La valeur ne reste pas à 3.** Avec le moteur direct, le champ retiré revient à sa valeur par défaut. Le moteur Terraform l'aurait laissé à 3.
- **Cette valeur par défaut est celle du mode development.** Ce mode active les exécutions concurrentes de tous les jobs ([documentation des modes de déploiement](https://docs.databricks.com/aws/en/dev-tools/bundles/deployment-modes)). La valeur lue est donc 4, et non 1, la valeur par défaut d'un job. Le même `databricks.yml` ne donne pas la même valeur selon la cible.

### Exiger le coffre pour le jeton

**Démarche** : on lit d'abord le mode de stockage du jeton du profil `dbxlab`. On tente ensuite une connexion qui exige le coffre du système, sur un profil jetable, `dbxlab-m07-secure`. L'URL du workspace vient de la variable `DBXLAB_WORKSPACE_URL` définie à l'initialisation.

Le mode de stockage du jeton du profil `dbxlab` :
```bash
# 30. Lire le mode de stockage du jeton du profil dbxlab
databricks auth describe -p dbxlab | grep -iE 'auth|storage|type'
```

Résultat de la commande n°30 :
```console
$ databricks auth describe -p dbxlab | grep -iE 'auth|storage|type'
Authenticated with: databricks-cli
Token storage: plaintext, ~/.databricks/token-cache.json (from auth_storage in [__settings__] section of /home/labuser/.databrickscfg)
  ✓ auth_type: databricks-cli (from /home/labuser/.databrickscfg config file)
  ✓ discovery_url: https://dbx-00000000-xxxx.cloud.databricks.com/oidc/.well-known/oauth-authorization-server
```

Le réglage de stockage dans le fichier `~/.databrickscfg` :
```bash
# 31. Lire le réglage de stockage dans le fichier ~/.databrickscfg
grep -A1 '__settings__' ~/.databrickscfg
```

Résultat de la commande n°31 :
```console
$ grep -A1 '__settings__' ~/.databrickscfg
[__settings__]
auth_storage    = plaintext
```

La tentative de connexion en mode `secure` :
```bash
# 32. Tenter une connexion en mode secure (résultat attendu : erreur)
DATABRICKS_AUTH_STORAGE=secure databricks auth login --profile dbxlab-m07-secure --host "$DBXLAB_WORKSPACE_URL"
```

Résultat de la commande n°32 :
```console
$ DATABRICKS_AUTH_STORAGE=secure databricks auth login --profile dbxlab-m07-secure --host "$DBXLAB_WORKSPACE_URL"
Error: secure storage was requested but the OS keyring is not reachable: write: The name is not activatable
```

Lecture du résultat :
- **Le jeton du profil `dbxlab` est en clair.** Il est rangé dans `~/.databricks/token-cache.json`, et `auth describe` donne la source de ce choix : le réglage `auth_storage` de la section `[__settings__]`.
- **Ce réglage date du module n°00.** Les profils y ont été créés en mode `plaintext`, et `~/.databrickscfg` contenait déjà `auth_storage = plaintext`.
- **Le mode `secure` refuse au lieu de se replier.** Sur le poste du parcours, le coffre du système n'est pas joignable : la connexion échoue avec "secure storage was requested but the OS keyring is not reachable", au lieu de passer en silence en texte clair.

# Développement local : Databricks Connect, IDE, Genie Code

## Présentation

**Databricks Connect exécute sur Databricks du code écrit sur le poste** :
- Le programme tourne en local, dans l'IDE, avec son débogueur et ses tests. 
- Chaque opération Spark part par Spark Connect vers un cluster ou vers le serverless, qui renvoie le résultat. 
- Pour un cluster, la règle de version est simple : "The Databricks Runtime version of your compute must be greater than or equal to the Databricks Connect package version" ([prérequis de Databricks Connect](https://docs.databricks.com/aws/en/dev-tools/databricks-connect/requirements#workspace-requirements)). 
- Les évolutions de chaque version sont dans les [notes de version de Databricks Connect](https://docs.databricks.com/aws/en/release-notes/dbconnect/).

**Genie Code est l'assistant de code de la plateforme** : ([documentation de Genie Code](https://docs.databricks.com/aws/en/genie-code/))
- Il fonctionne dans les notebooks, l'éditeur SQL, le Lakeflow Pipelines Editor, les tableaux de bord AI/BI et MLflow. 
- En mode agent, il planifie, récupère le contexte utile, exécute du code, s'appuie sur les sorties des cellules et corrige seul ses erreurs. 
- Il est facturé à l'usage, avec une franchise mensuelle gratuite par utilisateur.

**Le mode agentique dépend d'un réglage** :
- Les capacités agentiques de Genie Code exigent l'activation des fonctions IA partenaires (partner-powered AI features), au niveau du compte et du workspace. 
- Sans elles, Genie Code reste disponible avec un modèle hébergé par Databricks, mais sans capacités agentiques.

## Points d'attention

**Le code local ne retrouve pas tout le notebook** : ([limites de Databricks Connect pour Python](https://docs.databricks.com/aws/en/dev-tools/databricks-connect/python/limitations))
- Databricks Connect pour Python ne prend en charge ni `dataframe.display()`, ni le Spark Context, ni les RDD, ni les bibliothèques qui en dépendent (GraphFrames, Great Expectations, ...), ni l'entraînement ML distribué). Un projet construit sur ces API reste dans le notebook. 
- Le développement local sert le code DataFrame et SQL, qui fait l'essentiel d'un pipeline.

**Un agent de code qui agit seul n'est relu par personne** :
- Par défaut, Genie Code approuve lui-même ses actions, y compris en session interactive : un classifieur IA les compare à la demande et bloque celles qui la dépassent. 
- On peut changer ce mode pour qu'il demande une confirmation avant d'exécuter du code. 
- Les tâches planifiées n'ont pas ce choix : "Auto-approve is always on for scheduled runs", et "You cannot turn this off for a scheduled run" ([documentation des tâches planifiées](https://docs.databricks.com/aws/en/genie-code/scheduled-tasks#how-scheduled-runs-work)). 
- Une tâche planifiée ne se partage pas, compte dans l'usage de Genie Code, et agit avec les droits Unity Catalog de son auteur.
- Elle a donc tous les droits de son auteur, sans relecture humaine. Il vaut mieux la réserver à la lecture seule, ou à un utilisateur dont les droits se limitent au périmètre de la tâche.

## Lab

### Du code local exécuté sur le serverless

**Démarche** : un projet `uv` en Python 3.12 installe Databricks Connect 19.3. Un script local lit ensuite une table d'exemple sur le serverless, puis affiche la version de Spark et celle du Runtime du serverless. 

La création du projet uv et l'ajout de Databricks Connect :
```bash
# 1. Remonter du dossier bundle au dossier m07 (si nécessaire)
cd ..

# 2. Créer le projet uv dbxlab-m07-connect en Python 3.12
uv init --python 3.12 dbxlab-m07-connect

# 3. Se placer dans le projet
cd dbxlab-m07-connect

# 4. Ajouter Databricks Connect en version 19.3
uv add "databricks-connect==19.3.*"
```

Résultat de la commande n°4 (extrait) :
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

L'écriture et l'exécution du script `main.py` :
```bash
# 5. Écrire le script Python main.py
cat > main.py <<'EOF'
from databricks.connect import DatabricksSession

# Ouvrir une session serverless, authentifiée par le profil dbxlab de ~/.databrickscfg
spark = DatabricksSession.builder.serverless().profile("dbxlab").getOrCreate()
spark.read.table("samples.nyctaxi.trips").show(5)
print("spark version:", spark.version)
version_info = spark.sql("SELECT current_version()").first()[0]
print("serverless runtime (DBR):", version_info.dbr_version)
EOF

# 6. Exécuter le script
uv run python main.py
```

Résultat de la commande n°6 :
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

La vérification de la version installée :
```bash
# 7. Vérifier la version de databricks-connect installée
uv pip list | grep -i databricks-connect
```

Résultat de la commande n°7 :
```console
$ uv pip list | grep -i databricks-connect
databricks-connect       19.3.0
```

Lecture du résultat :
- **Le code local s'exécute sur le serverless.** La table `samples.nyctaxi.trips` est lue à distance, et `show(5)` affiche ses cinq premières lignes dans le terminal.
- **Deux versions coexistent** : Spark 4.2.0, et le Runtime du serverless, 19.16.x-photon-scala2.13.

### Ce qui reste dans le notebook

**Démarche** : un second script du même projet essaie trois API propres au notebook ou au driver : `SparkContext`, les RDD et `display()`. 
Chaque tentative affiche le type et le début de l'erreur. 
Le script finit par une opération DataFrame, qui sert de témoin.

Les commandes :
```bash
# 8. Écrire le script Python limits.py
cat > limits.py <<'EOF'
from databricks.connect import DatabricksSession

spark = DatabricksSession.builder.serverless().profile("dbxlab").getOrCreate()

# Afficher, pour chaque tentative, le type de l'exception et le début de son message
for label, attempt in [
    ("sparkContext", lambda: spark.sparkContext),
    ("rdd.collect", lambda: spark.range(3).rdd.collect()),
    # Fonction propre au notebook
    ("display", lambda: display(spark.range(3))),
]:
    try:
        attempt()
        print(label, "-> accepted")
    except Exception as e:
        print(label, "->", type(e).__name__, str(e)[:200])

# API DataFrame : fonctionne en local
spark.range(3).show()
EOF

# 9. Exécuter le script
uv run python limits.py
```

Résultat de la commande n°9 :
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

Lecture du résultat :
- **`SparkContext` et les RDD sont refusés**, avec deux erreurs explicites : `JVM_ATTRIBUTE_NOT_SUPPORTED` et `RDD_NOT_SUPPORTED`. Le premier message est coupé à 200 caractères par le script.
- **`display()` n'existe pas en local.** C'est une fonction du notebook : Python lève un `NameError` avant tout appel à Databricks.
- **L'API DataFrame fonctionne.** `spark.range(3).show()` affiche ses trois lignes.


### Le réglage qui conditionne le mode agentique

**Démarche** : on lit le réglage `llm_proxy_partner_powered` du workspace avec `databricks api get`, par l'API des réglages. 
La réponse peut contenir deux valeurs : celle posée au niveau du workspace (`boolean_val`), et la valeur effective après application des règles du compte et des valeurs par défaut (`effective_boolean_val`).

Les commandes :
```bash
# 10. Lire le réglage llm_proxy_partner_powered du workspace
databricks api get /api/2.1/settings/llm_proxy_partner_powered -p dbxlab | jq .
```

Résultat de la commande n°10 :
```console
$ databricks api get /api/2.1/settings/llm_proxy_partner_powered -p dbxlab | jq .
{
  "name": "llm_proxy_partner_powered",
  "effective_boolean_val": {
    "value": true
  }
}
```

Lecture du résultat :
- **Les fonctions IA partenaires sont actives** : la valeur effective est `true`. Le mode agentique de Genie Code est donc disponible sur ce workspace.
- **Aucune valeur n'est posée au niveau du workspace.** La réponse ne contient pas de `boolean_val` : la valeur effective vient du compte ou de la valeur par défaut. Par défaut, le réglage est activé pour tous les workspaces.


### Genie Code corrige une cellule, action par action

**Démarche** : une cellule d'un notebook serverless appelle `input_file_name()`, une fonction que Unity Catalog ne prend pas en charge. 
On demande ensuite à Genie Code de corriger la cellule, on accepte sa correction, puis on exécute à nouveau la cellule.

> [!Note]
> Pour ce test, l'option `quick fix` est désactivée. Elle propose une correction juste après l'échec d'une cellule, avec le choix de l'accepter ou non.

`input_file_name()` n'est pas disponible sur Unity Catalog. Elle n'est plus prise en charge non plus en Databricks SQL, ni en Databricks Runtime 17.3 LTS et au-delà. Il est recommandé de la remplacer par `_metadata.file_name`.

Le code Python à exécuter dans une cellule du notebook :
```python
# 11. Lire le fichier source de chaque ligne avec input_file_name() (résultat attendu : erreur)
spark.sql("SELECT input_file_name() AS source_file, * FROM samples.nyctaxi.trips LIMIT 3").show()
```

Résultat de l'exécution n°11 :
```text
[UC_COMMAND_NOT_SUPPORTED.WITH_RECOMMENDATION] The command(s): input_file_name are not supported in Unity Catalog. Please use _metadata.file_path instead. SQLSTATE: 0AKUC
```

La cellule en échec dans le notebook :
[![Cellule Python en échec : spark.sql avec input_file_name, erreur UC_COMMAND_NOT_SUPPORTED, boutons Diagnose error et Debug](/blog/web/20270118_Blog_Databricks2026_M07_01.png "Cellule en échec dans le notebook")](/blog/web/20270118_Blog_Databricks2026_M07_01.png) 

Ouvrir ensuite Genie Code dans le notebook, et lui demander : "Fix this cell."

La correction proposée par Genie Code :
[![Genie Code, Fix this cell : il indique avoir besoin du chat pour exécuter la cellule ; boutons Retry in cell et Continue in chat](/blog/web/20270118_Blog_Databricks2026_M07_02.png "Correction proposée par Genie Code")](/blog/web/20270118_Blog_Databricks2026_M07_02.png) 

Accepter la correction, puis exécuter la cellule.

Le notebook corrigé par Genie Code :
[![Cellule corrigée : input_file_name remplacé par _metadata.file_path ; exécution réussie en 2 s et trois lignes affichées](/blog/web/20270118_Blog_Databricks2026_M07_03.png "Notebook corrigé par Genie Code")](/blog/web/20270118_Blog_Databricks2026_M07_03.png) 

Le code corrigé par Genie Code :
```python
# 12. Lire le fichier source de chaque ligne avec _metadata.file_path
spark.sql("SELECT _metadata.file_path AS source_file, * FROM samples.nyctaxi.trips LIMIT 3").show()
```

Résultat de l'exécution n°12 :
```text
+--------------------+--------------------+---------------------+-------------+-----------+----------+-----------+
|         source_file|tpep_pickup_datetime|tpep_dropoff_datetime|trip_distance|fare_amount|pickup_zip|dropoff_zip|
+--------------------+--------------------+---------------------+-------------+-----------+----------+-----------+
|s3://system-table...| 2016-02-13 21:47:53|  2016-02-13 21:57:15|          1.4|        8.0|     10103|      10110|
|s3://system-table...| 2016-02-13 18:29:09|  2016-02-13 18:37:23|         1.31|        7.5|     10023|      10023|
|s3://system-table...| 2016-02-06 19:40:58|  2016-02-06 19:52:32|          1.8|        9.5|     10001|      10018|
+--------------------+--------------------+---------------------+-------------+-----------+----------+-----------+

```

Lecture du résultat :
- **Le message d'erreur donne déjà la piste.** L'erreur `UC_COMMAND_NOT_SUPPORTED.WITH_RECOMMENDATION` cite le remplaçant : `_metadata.file_path`.
- **Genie Code applique ce remplaçant.** Il réécrit la requête avec `_metadata.file_path`, et la cellule renvoie trois lignes, chacune avec le chemin S3 de son fichier source.
- **Ce remplaçant n'est pas celui de la documentation.** La page de la fonction recommande `_metadata.file_name`, qui ne donne que le nom du fichier. `_metadata.file_path`, retenu par le message d'erreur et par Genie Code, donne le chemin complet du fichier.

# Migration technique : Genie Migrate et Lakebridge

## Présentation

**Deux outils de migration, qui ne tournent pas au même endroit** : Genie Migrate travaille dans le workspace. Lakebridge travaille sur le poste.

**Genie Migrate convertit du code dans le workspace** : ([page de Genie Migrate](https://docs.databricks.com/aws/en/migration/genie-migrate/)).
- C'est l'ancien convertisseur de code agentique (agentic code converter). 
- Il repose sur Genie Code, et organise le travail dans un projet de migration. 
- Il vérifie le code converti et corrige ses erreurs avant d'écrire le résultat dans un dossier du workspace.
- À fin novembre 2026, il est en GA pour la cible SQL : il convertit du T-SQL, du Snowflake, du Redshift, de l'Oracle, du BigQuery et du Teradata en requêtes Databricks SQL.
- Les cibles notebooks et Lakeflow pipelines, l'analyse de projet et le lignage, et la conversion d'Informatica PowerCenter sont en Beta.

**Lakebridge analyse et transpile sur le poste** : ([documentation de Lakebridge](https://databrickslabs.github.io/lakebridge/))
- C'est un projet Databricks Labs, qui s'installe comme une extension de la CLI.
- Deux composants servent dans ce module :
    - **L'analyseur** produit un classeur Excel : l'inventaire des objets, la complexité de chaque traitement et les dépendances entre eux ([guide de l'analyseur](https://databrickslabs.github.io/lakebridge/docs/assessment/analyzer/)).
    - **Le transpileur** réécrit le dialecte source en Databricks SQL. Lakebridge fournit trois transpileurs : BladeBridge, Morpheus (déterministes) et Switch, fondé sur un LLM et encore expérimental ([guide du transpileur](https://databrickslabs.github.io/lakebridge/docs/transpile/)).

Les deux outils, à fin novembre 2026 :

|                 | Lakebridge                                              | Genie Migrate                                                 |
| --------------- | ------------------------------------------------------- | ------------------------------------------------------------- |
| Où il tourne    | poste local, extension de la CLI                        | workspace, projet de migration                                |
| Statut          | projet Databricks Labs, dernière version v0.16.0        | GA pour la cible SQL. Notebooks, pipelines et lignage en Beta |
| Support         | aucun SLA, fourni "AS-IS"                               | produit Databricks                                            |
| Coût            | aucun appel facturé avec les transpileurs déterministes | repose sur Genie Code, facturé à l'usage                      |
| Ce qu'il ajoute | rapport d'analyse Excel                                 | conversion agentique, projet conservé dans le workspace       |

## Points d'attention

**Lakebridge n'a pas de SLA** :
- Son dépôt l'indique : le projet est "not formally supported by Databricks with Service Level Agreements (SLAs)", et il est fourni "AS-IS".
- Un outil de migration sans support fait porter son risque au projet de migration : la correction d'un défaut bloquant dépend des mainteneurs, ou d'un correctif local.


## Lab

### Lakebridge : analyser et transpiler du T-SQL en local

**Démarche** : on installe Lakebridge et ses transpileurs sur le poste. On écrit ensuite deux procédures T-SQL qui utilisent des tournures propres à SQL Server : `TOP`, `ISNULL`, `GETDATE()` et une table temporaire `#t`. L'analyseur produit un rapport Excel sur ces deux fichiers, puis le transpileur Morpheus les réécrit en Databricks SQL.

Les prérequis sont Java 21 ou une version ultérieure, pour le transpileur Morpheus, et Python 3.10 à 3.14 ([installation de Lakebridge](https://databrickslabs.github.io/lakebridge/docs/installation/)). 
Sous Tumbleweed, `zypper search openjdk` donne le nom exact du paquet Java.

L'installation de Java 21 et la vérification de sa version :
```bash
# 1. Installer Java 21, requis par le transpileur Morpheus
sudo zypper install -y java-21-openjdk

# 2. Vérifier la version de Java
java -version
```

Résultat de la commande n°2 :
```console
$ java -version
openjdk version "21.0.13.1" 2026-11-17
OpenJDK Runtime Environment (build 21.0.13.1+2-suse-01699-x8664)
OpenJDK 64-Bit Server VM (build 21.0.13.1+2-suse-01699-x8664, mixed mode, sharing)
```

La vérification de la version de Python :
```bash
# 3. Vérifier la version de Python
python3 --version
```

Résultat de la commande n°3 :
```console
$ python3 --version
Python 3.13.18
```

L'installation de Lakebridge :
```bash
# 4. Installer Lakebridge
databricks labs install lakebridge -p dbxlab
```

Si la commande n°4 renvoie l'erreur "Error: python: failed to install dependencies of .", mettre à jour pip dans l'environnement de Lakebridge, puis relancer la commande n°4 :

```bash
# Mettre à jour pip dans l'environnement virtuel de Lakebridge
~/.databricks/labs/lakebridge/state/venv/bin/python3 -m pip install --upgrade pip
```

Résultat de la commande n°4 :
```console
$ databricks labs install lakebridge -p dbxlab
19:11:14     INFO [databricks.sdk] Using Databricks CLI authentication
19:11:14     INFO [d.l.lakebridge.install] Successfully Setup Lakebridge Components Locally
19:11:14     INFO [d.l.lakebridge.install] For more information, please visit https://databrickslabs.github.io/lakebridge/
```

L'installation des transpileurs :
```bash
# 5. Installer les transpileurs (interactif : choisir mssql, puis Morpheus, et garder les valeurs par défaut)
databricks labs lakebridge install-transpile -p dbxlab
```

Résultat de la commande n°5 (extrait) :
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

Lecture du résultat :
- **`install-transpile` installe deux transpileurs** : BladeBridge v0.3.0, un paquet Python, et Morpheus v0.10.0, un composant Java.
- **La configuration est interactive.** Elle demande le dialecte source (`mssql`, choix n°5), le transpileur (Morpheus, choix n°2), puis les chemins. Elle est enregistrée dans un fichier `config.yml`, dans le dossier `.lakebridge` de l'utilisateur.

La préparation des dossiers et des deux procédures T-SQL, puis leur analyse :
```bash
# 6. Remonter du dossier dbxlab-m07-connect au dossier m07
cd ..

# 7. Créer les dossiers de Lakebridge
mkdir -p lakebridge/tsql lakebridge/out

# 8. Se placer dans le dossier lakebridge
cd lakebridge

# 9. Écrire la procédure T-SQL top_customers.sql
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

# 10. Écrire la procédure T-SQL stale_orders.sql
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

# 11. Analyser les fichiers du dossier tsql (rapport Excel écrit dans out/report)
databricks labs lakebridge analyze --source-directory tsql --report-file out/report \
  --source-tech "MS SQL Server" -p dbxlab
```

Résultat de la commande n°11 :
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

La liste du contenu du dossier `out` :
```bash
# 12. Lister le contenu du dossier out
ls -l out/
```

Résultat de la commande n°12 :
```console
$ ls -l out/
total 16
-rw-r--r-- 1 labuser labuser 15896 Nov 28 19:18 report
```

La transpilation des deux procédures :
```bash
# 13. Transpiler les fichiers du dossier tsql vers le dossier out
databricks labs lakebridge transpile --input-source "$(pwd)/tsql" --output-folder "$(pwd)/out" \
  --source-dialect mssql --skip-validation true -p dbxlab
```

Résultat de la commande n°13 :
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

L'affichage des fichiers transpilés :
```bash
# 14. Afficher les fichiers transpilés du dossier out
for f in out/*.sql; do echo "== $f"; cat "$f"; done
```

Résultat de la commande n°14 :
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

Lecture du résultat :
- **L'analyseur travaille en local.** Il parcourt les deux fichiers du dossier `tsql` et écrit un classeur Excel. Un avertissement signale que le fichier n'a pas d'extension `.xlsx` : il vaut mieux en donner une dans `--report-file`.
- **Le transpileur réécrit chaque tournure de SQL Server** :
  - `TOP 10` devient `LIMIT 10`, et `ISNULL` devient `IFNULL`
  - `DATEADD(day, -30, GETDATE())` devient `DATE_ADD(CURRENT_TIMESTAMP(), -30)`
  - `SELECT … INTO #t` devient `CREATE TEMPORARY TABLE … AS SELECT …`, et le nom `#t` est gardé
  - chaque procédure reçoit `LANGUAGE SQL` et `SQL SECURITY INVOKER`
- **Chaque fichier compte une erreur** ("errors: 1"), alors que le tableau final affiche 0 dans toutes ses colonnes. Le code généré porte un commentaire `FIXME` par fichier : `GETDATE()` a une précision d'environ 3,33 ms en T-SQL, contre la microseconde pour `CURRENT_TIMESTAMP()` en Databricks.
- **Le journal d'erreurs n'est pas dans le dossier courant.** Il pointe vers `dbxlab-m07-connect/errors.log`, le dossier depuis lequel la commande n°5 a configuré le transpileur.

Le rapport Excel `out/report` contient les onglets suivants :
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

Il décrit la base de code analysée : les programmes, leurs catégories, les fonctions utilisées, les objets référencés et les types de données.

L'onglet "Summary" du rapport :
[![Onglet Summary du rapport d'analyse : 2 scripts SQL, 2 procédures, 20 lignes de code, catégories de complexité et index des feuilles](/blog/web/20270118_Blog_Databricks2026_M07_04.png "Onglet Summary du rapport d'analyse")](/blog/web/20270118_Blog_Databricks2026_M07_04.png) 

### Genie Migrate sur le même lot

**Démarche** : on importe les deux fichiers du dossier `tsql` dans le workspace. Un projet de migration Genie Migrate les analyse, puis les convertit vers la cible SQL. 
Le Lab reprend dans le dossier `lakebridge` du Lab précédent.

La création des deux dossiers du workspace et l'import des fichiers T-SQL :
```bash
# 15. Créer le dossier source dans l'espace partagé du workspace
databricks workspace mkdirs /Workspace/Shared/dbxlab/m07/migrate/source -p dbxlab

# 16. Créer le dossier target dans l'espace partagé du workspace
databricks workspace mkdirs /Workspace/Shared/dbxlab/m07/migrate/target -p dbxlab

# 17. Importer le contenu du dossier tsql dans le dossier source
databricks workspace import-dir tsql /Workspace/Shared/dbxlab/m07/migrate/source -p dbxlab
```

Les commandes n°15 et 16 ne renvoient rien en cas de succès.

Résultat de la commande n°17 :
```console
$ databricks workspace import-dir tsql /Workspace/Shared/dbxlab/m07/migrate/source -p dbxlab
Importing files from tsql
stale_orders.sql -> /Workspace/Shared/dbxlab/m07/migrate/source/stale_orders.sql
top_customers.sql -> /Workspace/Shared/dbxlab/m07/migrate/source/top_customers.sql
Import complete
```

La vérification de la présence des fichiers :
```bash
# 18. Vérifier la présence des fichiers T-SQL dans le dossier source
databricks workspace list /Workspace/Shared/dbxlab/m07/migrate/source -p dbxlab
```

Résultat de la commande n°18 :
```console
$ databricks workspace list /Workspace/Shared/dbxlab/m07/migrate/source -p dbxlab
ID                Type  Language  Path
3521037060075529  FILE            /Workspace/Shared/dbxlab/m07/migrate/source/stale_orders.sql
3521037060075530  FILE            /Workspace/Shared/dbxlab/m07/migrate/source/top_customers.sql
```

Le Lab crée le projet de migration dans l'interface du workspace, faute de commande officielle de la CLI pour le faire. 
Les étapes :
1. Ouvrir la page d'accueil du workspace.
2. Cliquer sur `Workspace > Home`.
3. Cliquer sur le bouton `Create`, puis choisir `Migration Project`.
4. Renseigner le formulaire :
   - `Project name` : `dbxlab-m07-geniemigrate`
   - `Save project in` : `/Shared/dbxlab/m07/migrate`
   - `Source > Code type` : `T-SQL`
   - `Source > Files` : `/Shared/dbxlab/m07/migrate/source`
   - `Target > Code type` : `DBSQL`
   - `Target > Save converted code to` : `/Shared/dbxlab/m07/migrate/target`
5. Cliquer sur le bouton `Create project`.

Le formulaire de création du projet :
[![Formulaire New migration project : nom dbxlab-m07-geniemigrate, source T-SQL, cible DBSQL, dossiers source et target dans /Shared](/blog/web/20270118_Blog_Databricks2026_M07_05.png "Formulaire de création du projet de migration")](/blog/web/20270118_Blog_Databricks2026_M07_05.png) 

Le projet créé :
[![Projet dbxlab-m07-geniemigrate, onglet Files : stale_orders.sql et top_customers.sql, statut Not started, bouton Analyze all](/blog/web/20270118_Blog_Databricks2026_M07_06.png "Projet de migration créé")](/blog/web/20270118_Blog_Databricks2026_M07_06.png) 

Lancer ensuite l'analyse, en cliquant sur le bouton `Analyze all`.

Le résultat de l'analyse :
[![Résultat de l'analyse : 0 fichier sur 2 traité, une dépendance manquante pour stale_orders.sql, bouton Convert all](/blog/web/20270118_Blog_Databricks2026_M07_07.png "Résultat de l'analyse du projet")](/blog/web/20270118_Blog_Databricks2026_M07_07.png) 

> [!Note]
> L'erreur `1 missing dependency` vient de la table temporaire `#t` du fichier `stale_orders.sql`. Genie Migrate attend sa définition (DDL), alors que Lakebridge l'a convertie sans la demander.

Lancer enfin la conversion, en cliquant sur le bouton `Convert all`.

Le résultat de la conversion :
[![Résultat de la conversion : 2 fichiers sur 2 traités, statut Converted et cibles stale_orders.dbquery.ipynb et top_customers.dbquery.ipynb](/blog/web/20270118_Blog_Databricks2026_M07_08.png "Résultat de la conversion du projet")](/blog/web/20270118_Blog_Databricks2026_M07_08.png) 

Le fichier `top_customers.sql` converti, dans le fichier `top_customers.dbquery.ipynb` :
[![Comparaison de top_customers : la procédure T-SQL (rouge) devient une procédure Databricks SQL (vert), avec ISNULL en COALESCE et TOP 10 en LIMIT 10](/blog/web/20270118_Blog_Databricks2026_M07_09.png "Conversion de top_customers.sql")](/blog/web/20270118_Blog_Databricks2026_M07_09.png) 

Le fichier `stale_orders.sql` converti, dans le fichier `stale_orders.dbquery.ipynb` :
[![Comparaison de stale_orders : la procédure T-SQL (rouge) devient une procédure Databricks SQL (vert), avec table temporaire t_tmp à la place de #t](/blog/web/20270118_Blog_Databricks2026_M07_10.png "Conversion de stale_orders.sql")](/blog/web/20270118_Blog_Databricks2026_M07_10.png) 

### Comparaison entre Lakebridge et Genie Migrate

**Démarche** : pour chaque fichier, on compare la procédure T-SQL d'origine, la procédure produite par Lakebridge et celle produite par Genie Migrate.

#### Pour le fichier `top_customers.sql`

La procédure T-SQL d'origine :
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

La procédure produite par Lakebridge :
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

La procédure produite par Genie Migrate :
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

#### Pour le fichier `stale_orders.sql`

La procédure T-SQL d'origine :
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

La procédure produite par Lakebridge :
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

La procédure produite par Genie Migrate :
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

Lecture du résultat :
- **Les deux outils traitent les tournures de SQL Server.** `TOP 10` devient `LIMIT 10`, et chaque procédure reçoit `SQL SECURITY INVOKER`. Lakebridge remplace `ISNULL` par `IFNULL`, et Genie Migrate par `COALESCE`.
- **La borne de date n'a pas le même sens.** Lakebridge écrit `DATE_ADD(CURRENT_TIMESTAMP(), -30)`. Sous cette forme, `date_add` renvoie une DATE : la borne perd l'heure. Genie Migrate écrit `DATEADD(day, -30, CURRENT_TIMESTAMP)`, qui renvoie un TIMESTAMP, comme le `GETDATE()` d'origine.
- **Genie Migrate choisit un schéma cible.** Il remplace `dbo.orders` par `default.orders`, et crée les procédures sans les qualifier, donc dans le catalogue et le schéma courants. Lakebridge garde `dbo`. Dans les deux cas, le schéma cible reste à décider.
- **La table temporaire est mieux traitée par Genie Migrate.** Lakebridge garde le nom `#t` entre accents graves. Genie Migrate la renomme `t_tmp`, la supprime avant de la recréer, puis à la fin de la procédure, pour reproduire la durée de vie d'une table temporaire locale en T-SQL.
- **Genie Migrate explique chaque conversion.** Un commentaire précède chaque changement, et signale aussi un risque : la comparaison `status = 'open'` est sensible à la casse en Databricks SQL. Lakebridge ne commente que la précision de `GETDATE()`, par un `FIXME`.

**Conclusion** : sur ces deux procédures, Genie Migrate produit un code plus fidèle et mieux documenté que Lakebridge. Ce constat porte sur deux procédures écrites pour l'exemple : il ne suffit pas à classer les deux outils.

# Nettoyage du module

Le nettoyage supprime tout ce que le module a créé : le job du bundle, le schéma `dbxlab.m07` et ses droits, Lakebridge, les dossiers du workspace et le dossier local. 
Le warehouse `dbxlab-wh` n'est pas concerné, puisque le module ne l'a pas utilisé. 
Les commandes partent du dossier `m07/lakebridge`, où s'arrête le Lab Lakebridge.

Les commandes :
```bash
# 1. Passer du dossier lakebridge au dossier bundle
cd ../bundle

# 2. Supprimer le job et les fichiers déployés par le bundle
databricks bundle destroy -t dev --auto-approve

# 3. Passer au dossier terraform
cd ../terraform

# 4. Supprimer les ressources créées par Terraform : les droits, puis le schéma (force_destroy = true)
terraform destroy -auto-approve

# 5. Vérifier que le schéma dbxlab.m07 n'existe plus (résultat attendu : erreur, schéma introuvable)
databricks schemas get dbxlab.m07 -p dbxlab

# 6. Désinstaller Lakebridge (interactif : répondre yes pour le désinstaller aussi du workspace)
databricks labs uninstall lakebridge -p dbxlab

# 7. Supprimer le dossier m07 de l'espace partagé du workspace
databricks workspace delete /Workspace/Shared/dbxlab/m07 --recursive -p dbxlab

# 8. Supprimer le dossier local m07
cd ../..
rm -rf m07

# 9. Supprimer les variables d'environnement du module
unset DBXLAB_WORKSPACE_URL TF_VERSION JOB_ID
```

Les étapes complémentaires :
1. Le projet de migration Genie Migrate a été enregistré dans `/Shared/dbxlab/m07/migrate`, que la commande n°7 supprime. S'il apparaît encore dans l'interface de Genie Migrate, le supprimer depuis cette interface.
2. Si le fichier `~/.databrickscfg` contient une section `[dbxlab-m07-secure]`, la retirer. La connexion du Lab "Exiger le coffre pour le jeton" a échoué, mais ce profil jetable ne doit pas rester.

Terraform, Java 21 et la CLI restent installés sur le poste : ils ne coûtent rien.

> [!Note]
> Ce module est le dernier de la série. Le catalogue `dbxlab`, le warehouse `dbxlab-wh`, le budget et la usage policy se suppriment en suivant la section "Fin de parcours" du module n°00.

# Synthèse

## Ce que nous avons fait

Dans ce module, nous avons :
- créé le schéma `dbxlab.m07` et son droit `USE_SCHEMA` par Terraform, avec le provider 1.145.0 figé dans `.terraform.lock.hcl`
- modifié à la main le commentaire du schéma et ajouté un droit `SELECT`, puis vu `terraform apply` remettre le commentaire et retirer le droit
- vu la CLI 1.27.0 refuser `engine: terraform` dès `bundle validate`, puis déployé le job avec le moteur direct
- retiré `max_concurrent_runs: 3` du `databricks.yml`, et lu 4 après le redéploiement : la valeur par défaut du mode development
- constaté que le jeton du profil `dbxlab` était en clair, puis vu le mode `secure` refuser la connexion, faute de coffre joignable
- lu `samples.nyctaxi.trips` depuis le poste avec Databricks Connect 19.3.0, sur un serverless en Spark 4.2.0 et en Runtime 19.16
- vu Databricks Connect refuser `SparkContext` et les RDD, et `display()` manquer hors du notebook
- lu le réglage `llm_proxy_partner_powered` : `true`, sans valeur posée au niveau du workspace
- vu Genie Code remplacer `input_file_name()` par `_metadata.file_path`, le remplaçant donné par le message d'erreur
- analysé deux procédures T-SQL en local avec Lakebridge, puis transpilé ces procédures avec Morpheus, qui a laissé un `FIXME` par fichier
- converti les deux mêmes procédures avec Genie Migrate, qui a demandé la définition de la table temporaire `#t`
- comparé les deux conversions : `IFNULL` contre `COALESCE`, une borne de date en DATE contre une borne en TIMESTAMP, et un schéma cible qui reste à décider

## Mon point de vue

Ce module montre qu'un outil d'automatisation ou de migration s'en tient à ce qu'on lui déclare. 

Voici ce que je retiens :
- **Chaque ressource a un seul propriétaire** :
    - Terraform a retiré un droit accordé à la main, parce que `databricks_grants` fait autorité sur les droits du schéma. 
    - Il faut définir qui possède chaque objet : la plateforme par Terraform, l'équipe du projet par le bundle. 
    - Un droit d'urgence passe alors par le dépôt. 
    - Aucun graphe de dépendances ne relie les deux outils : avant un `terraform destroy`, il faut chercher soi-même les jobs qui citent encore le schéma.
- **L'état et le plan sont des artefacts** :
    - L'état du Lab est un fichier local, sans verrou, et `-auto-approve` applique un plan recalculé. 
    - En équipe, il faut stocker l'état dans un backend distant avec un verrou, et la CI applique le plan enregistré (`-out tfplan`) qui doit être relu.
- **Une montée de version de la CLI se teste** :
    - Le moteur direct a remplacé le moteur Terraform, et un champ retiré est revenu à un défaut qui dépend du mode de la cible. 
    - Il faut fixer la version de la CLI dans le bundle et dans la CI, lancer `bundle plan` après chaque montée de version, et déclarer explicitement les valeurs qui comptent.
- **Le stockage du jeton se vérifie** :
    - Le jeton du parcours était en clair, sans alerte à la connexion.
    - Il faut imposer le mode `secure` sur un poste qui dispose d'un coffre. 
- **Databricks Connect sert le code DataFrame** : 
    - `SparkContext`, les RDD et `display()` restent dans le notebook. 
    - Il faut épingler la version de Connect dans le projet, sans dépasser celle du Runtime du serverless, et l'adapter quand le serverless change.
- **Un agent de code se relit** :
    - Par défaut, il approuve lui-même ses actions, et une tâche planifiée n'a pas d'autre mode. 
    - Il faut lui faire demander une confirmation avant d'exécuter du code, et ne pas lui confier de tâche planifiée sur des données de production. 
- **Une migration se prouve par ses résultats** :
    - Les deux outils ont produit un premier jet lisible, mais la borne de date de Lakebridge a perdu l'heure, et aucun des deux n'a choisi le bon schéma cible. 
    - Il faut valider une procédure migrée en comparant ses résultats à ceux de la source, sur les mêmes données. 



# Glossaire

- **Bundle (Declarative Automation Bundles)** : Description en YAML d'un projet Databricks (jobs, pipelines, tableaux de bord…), que la CLI valide, déploie et exécute.
- **Databricks Connect** : Bibliothèque qui permet de lancer sur le poste un programme dont les opérations Spark s'exécutent sur Databricks.
- **État Terraform (state)** : Fichier dans lequel Terraform conserve ce qu'il gère. Il le compare à la déclaration et à la réalité pour calculer les changements.
- **Genie Code** : Assistant de code de la plateforme Databricks.
- **Genie Migrate** : Outil du workspace qui convertit le code d'une autre plateforme, anciennement agentic code converter.
- **Infrastructure as Code (IaC)** : Description de l'infrastructure dans des fichiers de code, appliqués par un outil comme Terraform.
- **Lakebridge** : Projet Databricks Labs, installé comme extension de la CLI, qui analyse du code existant et le traduit en Databricks SQL.
- **Provider Terraform** : Composant qui traduit les ressources déclarées dans Terraform en appels à l'API du service visé, par exemple Databricks.
- **Spark Connect** : Protocole d'Apache Spark, fondé sur gRPC : le client construit le plan de la requête, et le serveur l'analyse et l'exécute.
- **Transpileur** : Outil qui réécrit du code d'un dialecte SQL dans un autre.

# Annexe : les commandes par partie

Chaque bloc reprend les commandes, les requêtes ou le code d'un Lab, sans leurs résultats, dans leur ordre d'apparition dans l'article. Lisez la partie avant de l'exécuter, et avancez pas à pas pour comparer vos résultats à ceux de l'article. Si une commande attend une saisie, les lignes collées à sa suite risquent de ne pas s'exécuter comme prévu.

> [!Note]
> Les commandes de la partie [Nettoyage du module](#nettoyage-du-module) sont volontairement absentes de cette annexe, car elles suppriment des objets. Les procédures SQL de la partie "Comparaison entre Lakebridge et Genie Migrate" en sont absentes aussi : elles servent à comparer les deux conversions, et le Lab ne les exécute pas.

## Initialisation du module

Retour à la partie : [Lab : initialisation du module](#lab--initialisation-du-module).

- La commande n°1 crée le dossier local `m07` et s'y place : lancez depuis ce dossier les commandes n°2 à 8.
- Gardez le même terminal pour tout le module : les Labs réutilisent ses variables et passent d'un dossier à l'autre.
- La commande n°6 contrôle l'empreinte de l'archive : ne collez les commandes n°7 et 8, placées dans le même bloc, qu'après avoir lu `OK`.

Les commandes :
```bash
# 1. Créer le dossier local du module et s'y placer
mkdir -p m07/terraform m07/bundle && cd m07

# 2. Récupérer l'URL du workspace depuis le profil dbxlab
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
```

Les commandes :
```bash
# 3. Fixer la version de Terraform
export TF_VERSION=1.17.2

# 4. Télécharger l'archive de Terraform dans cette version
curl -fsSLO "https://releases.hashicorp.com/terraform/${TF_VERSION}/terraform_${TF_VERSION}_linux_amd64.zip"

# 5. Télécharger le fichier des empreintes SHA-256 de cette version
curl -fsSLO "https://releases.hashicorp.com/terraform/${TF_VERSION}/terraform_${TF_VERSION}_SHA256SUMS"

# 6. Contrôler l'empreinte de l'archive (résultat attendu : OK)
grep "linux_amd64.zip" "terraform_${TF_VERSION}_SHA256SUMS" | sha256sum -c -

# 7. Extraire le binaire dans ~/.local/bin, présent dans le PATH
unzip -o "terraform_${TF_VERSION}_linux_amd64.zip" terraform -d ~/.local/bin

# 8. Vérifier la version installée
terraform version
```

## IaC : Terraform crée le schéma

Retour à la partie : [Terraform possède le schéma du module](#terraform-possède-le-schéma-du-module).

- La commande n°1 part du dossier `m07`.

Les commandes :
```bash
# 1. Se placer dans le dossier terraform
cd terraform

# 2. Écrire la configuration Terraform dans le fichier main.tf
cat > main.tf <<'EOF'
terraform {
  # Exiger le binaire installé à l'initialisation
  required_version = "= 1.17.2"
  required_providers {
    databricks = {
      # Utiliser le provider officiel
      source  = "databricks/databricks"
      # Fixer la version, enregistrée dans .terraform.lock.hcl
      version = "= 1.145.0"
    }
  }
}

provider "databricks" {
  # Utiliser le profil de workspace de ~/.databrickscfg, sans account_id
  profile = "dbxlab"
}

resource "databricks_schema" "m07" {
  catalog_name  = "dbxlab"
  name          = "m07"
  comment       = "Module 7 - managed by Terraform"
  properties    = { project = "dbxlab", module = "m07" }
  # Supprimer le schéma même si le bundle y a laissé des objets
  force_destroy = true
}

resource "databricks_grants" "m07" {
  # Faire autorité : la ressource possède tous les droits du schéma
  schema = databricks_schema.m07.id
  grant {
    # Cibler le groupe intégré qui contient tous les utilisateurs du compte
    principal  = "account users"
    privileges = ["USE_SCHEMA"]
  }
}
EOF

# 3. Initialiser le dossier : télécharger le provider et écrire le fichier de verrouillage
terraform init

# 4. Calculer le plan et l'enregistrer (résultat attendu : 2 ressources à ajouter)
terraform plan -out tfplan

# 5. Appliquer le plan enregistré
terraform apply tfplan
```

Les commandes :
```bash
# 6. Lire le nom complet, le commentaire et les propriétés du schéma
databricks schemas get dbxlab.m07 -p dbxlab | jq '{full_name, comment, properties}'

# 7. Lire les droits sur le schéma (résultat attendu : USE_SCHEMA pour account users)
databricks grants get schema dbxlab.m07 -p dbxlab

# 8. Lister les fichiers que Terraform a écrits dans le dossier (verrouillage et état sont locaux)
ls -1a .
```

## IaC : modification à la main

Retour à la partie : [Ce que Terraform reprend quand on touche à la main](#ce-que-terraform-reprend-quand-on-touche-à-la-main).

- Le Lab reprend dans le dossier `terraform` du Lab précédent.
- La commande n°12 applique les changements sans demande de confirmation : collez-la seulement après avoir lu le plan de la commande n°11, placée dans le même bloc.

Les commandes :
```bash
# 9. Modifier le commentaire du schéma hors de Terraform
databricks schemas update dbxlab.m07 --comment "changed by hand" -p dbxlab

# 10. Donner SELECT à account users sur le schéma, hors de Terraform
databricks grants update schema dbxlab.m07 -p dbxlab \
  --json '{"changes": [{"principal": "account users", "add": ["SELECT"]}]}'

# 11. Calculer le plan (résultat attendu : 2 ressources à modifier, SELECT retiré)
terraform plan

# 12. Appliquer les changements sans demande de confirmation
terraform apply -auto-approve

# 13. Relire les droits sur le schéma (résultat attendu : USE_SCHEMA seul)
databricks grants get schema dbxlab.m07 -p dbxlab
```

## IaC : moteur des bundles

Retour à la partie : [Le moteur Terraform n'est plus là](#le-moteur-terraform-nest-plus-là).

- La commande n°14 part du dossier `terraform`.
- Les commandes n°18 et n°19 échouent volontairement, à cause de `engine: terraform`.

Les commandes :
```bash
# 14. Passer du dossier terraform au dossier bundle, et y créer le dossier src
cd ../bundle && mkdir -p src

# 15. Écrire le notebook Python heartbeat.py
cat > src/heartbeat.py <<'EOF'
# Databricks notebook source
spark.sql("CREATE TABLE IF NOT EXISTS dbxlab.m07.heartbeat (ts TIMESTAMP)")   # schema owned by Terraform
spark.sql("INSERT INTO dbxlab.m07.heartbeat VALUES (current_timestamp())")
EOF

# 16. Écrire le fichier databricks.yml du bundle, avec le moteur Terraform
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

# 17. Afficher la version de la CLI
databricks --version

# 18. Valider le bundle
databricks bundle validate -t dev

# 19. Déployer le bundle (résultat attendu : refus, à cause de engine: terraform)
databricks bundle deploy -t dev
```

Les commandes :
```bash
# 20. Remplacer le moteur terraform par direct dans databricks.yml
sed -i 's/engine: terraform                # removed in CLI 1.20.0/engine: direct                   # the only engine since CLI 1.20.0/' databricks.yml

# 21. Vérifier le remplacement
grep -n 'engine' databricks.yml

# 22. Valider le bundle
databricks bundle validate -t dev

# 23. Déployer le bundle (résultat attendu : succès)
databricks bundle deploy -t dev
```

## IaC : champ retiré

Retour à la partie : [Un champ retiré revient à son défaut](#un-champ-retiré-revient-à-son-défaut).

- Le Lab reprend dans le dossier `bundle` du Lab précédent.

Les commandes :
```bash
# 24. Récupérer l'identifiant du job déployé par le bundle
JOB_ID=$(databricks bundle summary -t dev -o json | jq -r '.resources.jobs.dbxlab_m07_job.id')

# 25. Lire max_concurrent_runs dans la configuration du job (résultat attendu : 3)
databricks jobs get "$JOB_ID" -p dbxlab | jq .settings.max_concurrent_runs

# 26. Retirer la ligne max_concurrent_runs du fichier databricks.yml
sed -i '/max_concurrent_runs: 3/d' databricks.yml

# 27. Calculer le plan du bundle
databricks bundle plan -t dev

# 28. Redéployer le bundle
databricks bundle deploy -t dev

# 29. Relire max_concurrent_runs (résultat attendu : la valeur par défaut, et non plus 3)
databricks jobs get "$JOB_ID" -p dbxlab | jq .settings.max_concurrent_runs
```

## IaC : stockage du jeton

Retour à la partie : [Exiger le coffre pour le jeton](#exiger-le-coffre-pour-le-jeton).

- La commande n°32 utilise la variable `DBXLAB_WORKSPACE_URL` de l'initialisation.
- Sur le poste du parcours, la commande n°32 échoue, faute de coffre joignable. Si un profil `dbxlab-m07-secure` figure ensuite dans `~/.databrickscfg`, retirez-le.

Les commandes :
```bash
# 30. Lire le mode de stockage du jeton du profil dbxlab
databricks auth describe -p dbxlab | grep -iE 'auth|storage|type'

# 31. Lire le réglage de stockage dans le fichier ~/.databrickscfg
grep -A1 '__settings__' ~/.databrickscfg

# 32. Tenter une connexion en mode secure (résultat attendu : erreur)
DATABRICKS_AUTH_STORAGE=secure databricks auth login --profile dbxlab-m07-secure --host "$DBXLAB_WORKSPACE_URL"
```

## Connect : code local

Retour à la partie : [Du code local exécuté sur le serverless](#du-code-local-exécuté-sur-le-serverless).

- La commande n°1 part du dossier `bundle`.

Les commandes :
```bash
# 1. Remonter du dossier bundle au dossier m07 (si nécessaire)
cd ..

# 2. Créer le projet uv dbxlab-m07-connect en Python 3.12
uv init --python 3.12 dbxlab-m07-connect

# 3. Se placer dans le projet
cd dbxlab-m07-connect

# 4. Ajouter Databricks Connect en version 19.3
uv add "databricks-connect==19.3.*"

# 5. Écrire le script Python main.py
cat > main.py <<'EOF'
from databricks.connect import DatabricksSession

# Ouvrir une session serverless, authentifiée par le profil dbxlab de ~/.databrickscfg
spark = DatabricksSession.builder.serverless().profile("dbxlab").getOrCreate()
spark.read.table("samples.nyctaxi.trips").show(5)
print("spark version:", spark.version)
version_info = spark.sql("SELECT current_version()").first()[0]
print("serverless runtime (DBR):", version_info.dbr_version)
EOF

# 6. Exécuter le script
uv run python main.py

# 7. Vérifier la version de databricks-connect installée
uv pip list | grep -i databricks-connect
```

## Connect : limites

Retour à la partie : [Ce qui reste dans le notebook](#ce-qui-reste-dans-le-notebook).

- Le script s'écrit dans le projet du Lab précédent.

Les commandes :
```bash
# 8. Écrire le script Python limits.py
cat > limits.py <<'EOF'
from databricks.connect import DatabricksSession

spark = DatabricksSession.builder.serverless().profile("dbxlab").getOrCreate()

# Afficher, pour chaque tentative, le type de l'exception et le début de son message
for label, attempt in [
    ("sparkContext", lambda: spark.sparkContext),
    ("rdd.collect", lambda: spark.range(3).rdd.collect()),
    # Fonction propre au notebook
    ("display", lambda: display(spark.range(3))),
]:
    try:
        attempt()
        print(label, "-> accepted")
    except Exception as e:
        print(label, "->", type(e).__name__, str(e)[:200])

# API DataFrame : fonctionne en local
spark.range(3).show()
EOF

# 9. Exécuter le script
uv run python limits.py
```

## Genie Code : réglage

Retour à la partie : [Le réglage qui conditionne le mode agentique](#le-réglage-qui-conditionne-le-mode-agentique).

Les commandes :
```bash
# 10. Lire le réglage llm_proxy_partner_powered du workspace
databricks api get /api/2.1/settings/llm_proxy_partner_powered -p dbxlab | jq .
```

## Genie Code : correction d'une cellule

Retour à la partie : [Genie Code corrige une cellule, action par action](#genie-code-corrige-une-cellule-action-par-action).

- Les deux cellules s'exécutent dans un notebook serverless.
- La cellule n°11 échoue volontairement.
- La cellule n°12 reprend le code corrigé par Genie Code : demandez-lui d'abord la correction, comme le décrit le Lab.

Le code Python à exécuter dans une cellule du notebook :
```python
# 11. Lire le fichier source de chaque ligne avec input_file_name() (résultat attendu : erreur)
spark.sql("SELECT input_file_name() AS source_file, * FROM samples.nyctaxi.trips LIMIT 3").show()
```

Le code corrigé par Genie Code :
```python
# 12. Lire le fichier source de chaque ligne avec _metadata.file_path
spark.sql("SELECT _metadata.file_path AS source_file, * FROM samples.nyctaxi.trips LIMIT 3").show()
```

## Migration : Lakebridge

Retour à la partie : [Lakebridge : analyser et transpiler du T-SQL en local](#lakebridge--analyser-et-transpiler-du-t-sql-en-local).

- La commande n°1 vaut pour openSUSE (`zypper`) et utilise `sudo` : si elle demande un mot de passe, lancez-la seule.
- La commande n°5 est interactive : choisissez `mssql`, puis Morpheus, et gardez les valeurs par défaut.
- Le bloc de mise à jour de pip ne sert que si la commande n°4 échoue avec l'erreur citée au-dessus de ce bloc.
- La commande n°6 part du dossier `dbxlab-m07-connect`.

Les commandes :
```bash
# 1. Installer Java 21, requis par le transpileur Morpheus
sudo zypper install -y java-21-openjdk

# 2. Vérifier la version de Java
java -version

# 3. Vérifier la version de Python
python3 --version

# 4. Installer Lakebridge
databricks labs install lakebridge -p dbxlab

# 5. Installer les transpileurs (interactif : choisir mssql, puis Morpheus, et garder les valeurs par défaut)
databricks labs lakebridge install-transpile -p dbxlab
```

Si la commande n°4 renvoie l'erreur "Error: python: failed to install dependencies of .", mettre à jour pip dans l'environnement de Lakebridge, puis relancer la commande n°4 :
```bash
# Mettre à jour pip dans l'environnement virtuel de Lakebridge
~/.databricks/labs/lakebridge/state/venv/bin/python3 -m pip install --upgrade pip
```

Les commandes :
```bash
# 6. Remonter du dossier dbxlab-m07-connect au dossier m07
cd ..

# 7. Créer les dossiers de Lakebridge
mkdir -p lakebridge/tsql lakebridge/out

# 8. Se placer dans le dossier lakebridge
cd lakebridge

# 9. Écrire la procédure T-SQL top_customers.sql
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

# 10. Écrire la procédure T-SQL stale_orders.sql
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

# 11. Analyser les fichiers du dossier tsql (rapport Excel écrit dans out/report)
databricks labs lakebridge analyze --source-directory tsql --report-file out/report \
  --source-tech "MS SQL Server" -p dbxlab

# 12. Lister le contenu du dossier out
ls -l out/

# 13. Transpiler les fichiers du dossier tsql vers le dossier out
databricks labs lakebridge transpile --input-source "$(pwd)/tsql" --output-folder "$(pwd)/out" \
  --source-dialect mssql --skip-validation true -p dbxlab

# 14. Afficher les fichiers transpilés du dossier out
for f in out/*.sql; do echo "== $f"; cat "$f"; done
```

## Migration : Genie Migrate

Retour à la partie : [Genie Migrate sur le même lot](#genie-migrate-sur-le-même-lot).

- Le Lab reprend dans le dossier `lakebridge` du Lab précédent.
- Après la commande n°18, la suite du Lab se fait dans l'interface du workspace.

Les commandes :
```bash
# 15. Créer le dossier source dans l'espace partagé du workspace
databricks workspace mkdirs /Workspace/Shared/dbxlab/m07/migrate/source -p dbxlab

# 16. Créer le dossier target dans l'espace partagé du workspace
databricks workspace mkdirs /Workspace/Shared/dbxlab/m07/migrate/target -p dbxlab

# 17. Importer le contenu du dossier tsql dans le dossier source
databricks workspace import-dir tsql /Workspace/Shared/dbxlab/m07/migrate/source -p dbxlab

# 18. Vérifier la présence des fichiers T-SQL dans le dossier source
databricks workspace list /Workspace/Shared/dbxlab/m07/migrate/source -p dbxlab
```
