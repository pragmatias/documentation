---
Categories : ["Databricks"]
Tags : ["Databricks"]
series : ["Databricks 2026"]
series_order : 1
title : "Databricks 2026 : l'essentiel - Module n°00 - Lab et nommage"
date : 2027-01-09
draft : false
toc: true
---

Cette série d'articles, découpée en modules, synthétise les évolutions de la plateforme [Databricks](https://www.databricks.com/) de 2025 à fin 2026.

Dans ce module n°00, nous allons préparer le Lab commun à tous les modules : poste de travail, authentification, droits, catalogue et suivi des coûts. Nous verrons aussi comment lire les nouveaux noms des produits et leurs statuts de publication.

<!--more-->
Ce module s'appuie sur un workspace Databricks Premium sur AWS et propose des Labs à reproduire en autonomie.

_Note n°1 : Certains termes techniques resteront en anglais pour faciliter la compréhension._
_Note n°2 : Les articles ne visent pas l'exhaustivité, ils se concentrent sur ce que je trouve le plus intéressant._
_Note n°3 : Les informations se basent sur l'état de la plateforme Databricks à la fin du mois de novembre 2026._


# Introduction

Après plusieurs mois à travailler sur d'autres plateformes, j'ai voulu me remettre à niveau sur Databricks. 
Cette série dresse un état des lieux, à fin novembre 2026, des fonctionnalités et services que je trouve intéressants ou pertinents dans ma pratique.

Je me suis fixé une contrainte supplémentaire : vérifier le fonctionnement de certains éléments directement sur un workspace Databricks hébergé sur AWS.

Le parcours s'articule autour des modules suivants :

| Module      | Sujet                                                                                    |
| ----------- | ---------------------------------------------------------------------------------------- |
| Module n°00 | Lab et nommage : mise en place du Lab, renommages et statuts des produits                |
| Module n°01 | Le socle : calcul, réseau, moteurs et FinOps                                             |
| Module n°02 | Le stockage : formats, disposition physique, types, transactions et Lakebase             |
| Module n°03 | Lakeflow : ingestion, pipelines déclaratifs, temps réel et orchestration                 |
| Module n°04 | Gouvernance : identités et privilèges, ABAC, metric views, fédération et partage         |
| Module n°05 | Analytique, BI et Apps : moteurs SQL, tableaux de bord, Genie, Databricks Apps           |
| Module n°06 | IA et MLOps : AI Functions, gouvernance de l'IA, agents et MLOps                         |
| Module n°07 | DevOps et Migration : Infrastructure as Code, développement local et migration technique |

Les modules n°01 à n°07 sont découpés par thème. 
Chaque thème contient une présentation (fonctionnement et cas d'usage), des points d'attention (limites) et, le plus souvent, un Lab pour expérimenter.

Ce module n°00 prépare l'environnement commun à tous les Labs, dans l'ordre d'installation : le poste, l'authentification, les droits, le catalogue et les coûts. 
Le chapitre [Parcours par profil](#parcours-par-profil) indique les modules et les thèmes à lire selon votre profil.
Sa partie [Repères](#repères) présente [les principaux renommages](#les-noms-en-novembre-2026), pour retrouver les produits actuels quand on les connaissait sous leur nom de 2025, puis explique [comment lire le statut d'un produit](#les-statuts-de-publication). 
En fin d'article, une [annexe](#annexe--les-commandes-par-partie) regroupe les commandes par partie, pour pouvoir les copier plus facilement.

# Parcours par profil

Le premier tableau indique les modules à lire selon votre profil, et le second précise les thèmes à lire dans chaque module.

Le module n°00 est commun à tous les profils : il installe le poste et le catalogue utilisés par tous les Labs.

## Vue par module

| Module                        | Data Architect | Data Engineer | DataOps | Data Analyst | Data Scientist |
| ----------------------------- |:--------------:|:-------------:|:-------:|:------------:|:--------------:|
| n°00 : Lab et nommage         |       y        |       y       |    y    |      y       |       y        |
| n°01 : Le socle               |       y        |      (y)      |   (y)   |     (y)      |      (y)       |
| n°02 : Le stockage            |       y        |       y       |         |              |                |
| n°03 : Lakeflow               |       y        |       y       |   (y)   |              |                |
| n°04 : Gouvernance            |       y        |      (y)      |   (y)   |     (y)      |      (y)       |
| n°05 : Analytique, BI et Apps |       y        |               |         |      y       |                |
| n°06 : IA et MLOps            |       y        |               |         |              |       y        |
| n°07 : DevOps et Migration    |       y        |       y       |   (y)   |     (y)      |      (y)       |

> [!Tip]
> Légende :
> - y : tous les thèmes du module. 
> - (y) : certains thèmes seulement, précisés dans la vue par thème.

## Vue par thème

| Thème                                       | Data Architect | Data Engineer | DataOps | Data Analyst | Data Scientist |
| ------------------------------------------- |:--------------:|:-------------:|:-------:|:------------:|:--------------:|
| **n°01 : Le socle**                         |                |               |         |              |                |
| Topologie et modèles de calcul              |       y        |       y       |    y    |              |       y        |
| Réseau et chiffrement                       |       y        |               |    y    |              |                |
| Moteurs et environnements d'exécution       |       y        |       y       |         |              |                |
| Observabilité des coûts (FinOps)            |       y        |       y       |    y    |      y       |                |
| **n°02 : Le stockage**                      |                |               |         |              |                |
| Formats ouverts : Delta, Iceberg et UniForm |       y        |       y       |         |              |                |
| Disposition physique                        |       y        |       y       |         |              |                |
| Types modernes : VARIANT                    |       y        |       y       |         |              |                |
| Transactions multi-tables                   |       y        |       y       |         |              |                |
| Lakebase et LTAP                            |       y        |       y       |         |              |                |
| **n°03 : Lakeflow**                         |                |               |         |              |                |
| Ingestion                                   |       y        |       y       |         |              |                |
| Pipelines déclaratifs                       |       y        |       y       |         |              |                |
| Traitement temps réel                       |       y        |       y       |         |              |                |
| Orchestration et observabilité              |       y        |       y       |    y    |              |                |
| **n°04 : Gouvernance**                      |                |               |         |              |                |
| Architecture et identités                   |       y        |       y       |    y    |              |       y        |
| Contrôle d'accès dynamique : ABAC           |       y        |               |         |              |                |
| Couche sémantique : les metric views        |       y        |               |         |      y       |                |
| Circulation des données                     |       y        |       y       |         |              |                |
| **n°05 : Analytique, BI et Apps**           |                |               |         |              |                |
| Moteurs SQL                                 |       y        |               |         |      y       |                |
| Analytique conversationnelle et BI          |       y        |               |         |      y       |                |
| Databricks Apps                             |       y        |               |         |      y       |                |
| **n°06 : IA et MLOps**                      |                |               |         |              |                |
| Traitement multimodal et extraction         |       y        |               |         |              |       y        |
| Gouvernance de l'IA                         |       y        |               |         |              |       y        |
| Orchestration d'agents                      |       y        |               |         |              |       y        |
| MLOps                                       |       y        |               |         |              |       y        |
| **n°07 : DevOps et Migration**              |                |               |         |              |                |
| Infrastructure as Code                      |       y        |       y       |    y    |              |                |
| Développement local                         |       y        |       y       |         |      y       |       y        |
| Migration technique                         |       y        |       y       |         |              |                |


# Lab : Mise en place

Ce module met en place les éléments nécessaires aux expérimentations de l'ensemble des modules. 
Le projet se nomme `dbxlab`.

Le tableau suivant liste les objets communs au parcours, avec leur emplacement, la partie qui les crée et le moment de leur suppression :

| Objet                                   | Où                 | Créé dans                   | Supprimé                                              |
| --------------------------------------- | ------------------ | --------------------------- | ----------------------------------------------------- |
| CLI Databricks 1.27.0, uv 0.13.9        | poste WSL2         | brique "Le poste"           | jamais (outils du poste)                              |
| profils `dbxlab`, `dbxlab-account`      | `~/.databrickscfg` | brique "S'authentifier"     | à la fin du parcours                                  |
| catalogue `dbxlab`, schéma `dbxlab.mNN` | metastore          | brique "Le catalogue"       | `mNN` en fin de module, `dbxlab` à la fin du parcours |
| usage policy `dbxlab-policy`            | workspace          | brique "Les coûts"          | à la fin du parcours                                  |
| budget `dbxlab-budget`                  | compte             | brique "Les coûts"          | à la fin du parcours                                  |
| SQL warehouse `dbxlab-wh`               | workspace          | module n°01, initialisation | à la fin du parcours                                  |
| répertoire `/Workspace/Shared/dbxlab`   | workspace          | module n°03, initialisation | à la fin du parcours                                  |

> [!Note]
> **Règle commune à chaque module** :
> - chaque module crée son propre schéma, `dbxlab.mNN`, et le supprime à la fin du module ;
> - les autres objets créés par un module sont préfixés par `dbxlab-mNN`, ou `dbxlab_mNN` pour les objets SQL (un tiret dans un identifiant SQL impose des backticks), afin d'être retrouvés facilement et supprimés à la fin du module.

## Le poste : WSL2, Tumbleweed, CLI et uv

Toutes les commandes du parcours s'exécutent depuis WSL2, avec la distribution openSUSE Tumbleweed. 
Seule l'installation de la distribution se fait depuis PowerShell, côté Windows.

**Installation de la distribution openSUSE Tumbleweed** (PowerShell) :
```powershell
# 1. Installer la distribution openSUSE Tumbleweed
wsl --install -d openSUSE-Tumbleweed
```

**Installation de l'outillage de base** (dans openSUSE Tumbleweed) :
```bash
# 2. Installer les outils de base
sudo zypper --non-interactive in curl unzip jq git

# 3. Afficher le nom de la distribution et la date du snapshot
grep -E '^(NAME|VERSION_ID)=' /etc/os-release
```

Résultat de la commande n°3 :
```console
$ grep -E '^(NAME|VERSION_ID)=' /etc/os-release
NAME="openSUSE Tumbleweed"
VERSION_ID="20261119"
```

Sur Tumbleweed, `VERSION_ID` correspond à la date du snapshot installé.

**Installation de la CLI Databricks en version 1.27.0** :
```bash
# 4. Installer la CLI Databricks 1.27.0 (version fixée dans l'URL, sudo pour écrire dans /usr/local/bin)
curl -fsSL https://raw.githubusercontent.com/databricks/setup-cli/v1.27.0/install.sh | sudo sh

# 5. Vérifier la version installée
databricks version
```

Résultat de la commande n°5 :
```console
$ databricks version
Databricks CLI v1.27.0
```

**Installation de `uv` en version 0.13.9** :
```bash
# 6. Installer uv 0.13.9 (version fixée dans l'URL)
curl -LsSf https://astral.sh/uv/0.13.9/install.sh | sh

# 7. Vérifier la version installée
uv --version
```

Résultat de la commande n°7 :
```console
$ uv --version
uv 0.13.9 (x86_64-unknown-linux-gnu)
```

## S'authentifier : deux profils OAuth

La CLI se connecte en OAuth *user-to-machine* (U2M) : le navigateur s'ouvre, vous vous authentifiez, puis la CLI reçoit un jeton d'accès valable une heure.

Le parcours utilise deux profils :
- **`dbxlab`**, pour le workspace : SQL, catalogues, jobs, soit la quasi-totalité des exemples ;
- **`dbxlab-account`**, pour le compte : budgets, groupes et affectation au workspace, gestion des service principals.

Le fichier `~/.databrickscfg` ne contient que la configuration non secrète : hôte, identifiants, type d'authentification. 
Par défaut, la CLI range les jetons dans le gestionnaire de secrets du système. Avec `DATABRICKS_AUTH_STORAGE=plaintext`, ils sont écrits dans le fichier `~/.databricks/token-cache.json` ([documentation officielle](https://docs.databricks.com/aws/en/dev-tools/cli/authentication)).

> [!Warning]
> En mode `plaintext`, le fichier `~/.databricks/token-cache.json` contient les jetons en clair. Il ne doit être ni partagé, ni versionné.

Les identifiants du lab (URL du workspace, URL et identifiant du compte, adresse e-mail) sont définis une seule fois dans des variables du shell, puis réutilisés par les commandes du parcours.

Les commandes d'export des variables :
```bash
# 1. Stocker les jetons OAuth dans un fichier en clair plutôt que dans le gestionnaire de secrets
export DATABRICKS_AUTH_STORAGE=plaintext

# 2. Définir les identifiants du lab
export DBXLAB_WORKSPACE_URL="https://dbx-00000000-xxxx.cloud.databricks.com/"
export DBXLAB_ACCOUNT_HOST="https://accounts.cloud.databricks.com/"
export DBXLAB_ACCOUNT_ID="f0000000-xxxx-xxxx-xxxx-000000000000"
export DBXLAB_USER_MAIL="lab.admin@dbxlab.fr"
```

Les commandes de connexion et de vérification des profils :
```bash
# 3. Créer le profil du workspace : dbxlab
databricks auth login --host "$DBXLAB_WORKSPACE_URL" --profile dbxlab

# 4. Créer le profil du compte : dbxlab-account
databricks auth login --host "$DBXLAB_ACCOUNT_HOST" \
  --account-id "$DBXLAB_ACCOUNT_ID" --profile dbxlab-account

# 5. Lister les profils
databricks auth profiles -o text
```

Résultat de la commande n°5 :
```console
$ databricks auth profiles -o text
Name              Host                                            Valid
dbxlab (Default)  https://dbx-00000000-xxxx.cloud.databricks.com  YES
dbxlab-account    https://accounts.cloud.databricks.com           YES
```

La configuration de la connexion, à partir du fichier `~/.databrickscfg` :

```bash
# 6. Afficher la configuration : hôte, account_id, auth_type, [__settings__] (aucun secret attendu)
cat ~/.databrickscfg
```

Résultat de la commande n°6 :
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

Le mode d'authentification du profil et le stockage de son jeton :

```bash
# 7. Afficher le mode d'authentification du profil et le stockage de son jeton
databricks auth describe --profile dbxlab
```

Résultat de la commande n°7 :
```console
$ databricks auth describe --profile dbxlab

Host: https://dbx-00000000-xxxx.cloud.databricks.com
User: lab.admin@dbxlab.fr
Authenticated with: databricks-cli
Token storage: plaintext, ~/.databricks/token-cache.json (from DATABRICKS_AUTH_STORAGE environment variable)
…
```

L'expiration du jeton :

```bash
# 8. Afficher uniquement l'expiration du jeton (ne jamais afficher le jeton lui-même)
databricks auth token --profile dbxlab | jq '{expiry}'
```

Résultat de la commande n°8 :
```console
$ databricks auth token --profile dbxlab | jq '{expiry}'
{
  "expiry": "2026-11-22T09:36:40.954802696+01:00"
} 
```

## Les droits : metastore admin et tables système

Un exemple qui échoue faute de droit ressemble à un exemple faux. Le parcours vérifie donc les droits **avant** de s'en servir. Deux rôles comptent dès ce module :
- **admin du compte** : budgets, groupes du compte, attribution du rôle de metastore admin
- **metastore admin** : création de catalogues et de partages, gestion des droits sur les objets du metastore.

Seuls les utilisateurs qui ont **à la fois** le rôle d'admin du compte et celui de metastore admin accèdent par défaut aux tables système. Les autres doivent recevoir `USE CATALOG` sur le catalogue `system`, ainsi que `USE SCHEMA` et `SELECT` sur ses schémas ([documentation officielle](https://docs.databricks.com/aws/en/admin/system-tables/)).

Le rôle de metastore admin s'attribue depuis la console du compte : `Catalog › le metastore › Metastore Admin › Edit`. 
Databricks recommande de désigner un **groupe**. Le changement peut prendre jusqu'à 30 secondes ([documentation officielle](https://docs.databricks.com/aws/en/data-governance/unity-catalog/manage-privileges/admin-privileges)).

> [!Warning]
> Le metastore admin voit et gouverne tout le metastore, au-delà de `dbxlab`. Sur un metastore de production partagé, il vaut mieux demander des privilèges ciblés plutôt que le rôle.

L'utilisateur courant et ses groupes :

```bash
# 1. Afficher l'utilisateur courant et ses groupes
databricks current-user me -p dbxlab -o json | jq '{userName, groups: [.groups[]?.display]}'
```

Résultat de la commande n°1 :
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

Les identifiants du metastore et du workspace :

```bash
# 2. Afficher les identifiants du metastore et du workspace
databricks metastores current -p dbxlab -o json
```

Résultat de la commande n°2 :
```console
$ databricks metastores current -p dbxlab -o json

{
  "default_catalog_name": "lab_catalog",
  "metastore_id": "f1111111-xxxx-xxxx-xxxx-111111111111",
  "workspace_id": 9999999999999999
}
```

Le propriétaire du metastore :

```bash
# 3. Afficher le propriétaire du metastore (owner = metastore admin)
databricks metastores summary -p dbxlab -o json | jq '{name, owner, cloud, region}'
```

Résultat de la commande n°3 :
```console
$ databricks metastores summary -p dbxlab -o json | jq '{name, owner, cloud, region}'       
    
{
  "name": "metastore_aws_eu_west_1",
  "owner": "admins",
  "cloud": "aws",
  "region": "eu-west-1"
}
```

Ici, le propriétaire du metastore est le groupe de compte `admins`, dont l'utilisateur du lab est membre. Ce groupe de compte est distinct du groupe local `admins` du workspace, listé par la commande n°1. Si `owner` n'est ni vous ni un de vos groupes, demandez à un admin du compte de vous attribuer le rôle de metastore admin, puis relancez la commande n°3.


Le metastore et l'utilisateur courants, depuis l'éditeur SQL du workspace :

```sql
-- 4. Afficher le metastore courant (<cloud>:<region>:<uuid>) et l'utilisateur courant
SELECT current_metastore() AS metastore, current_user() AS me;
```

Résultat de la requête n°4 :

| metastore                                          | me                  |
| -------------------------------------------------- | ------------------- |
| aws:eu-west-1:f1111111-xxxx-xxxx-xxxx-111111111111 | lab.admin@dbxlab.fr |

Les privilèges posés sur le metastore :

```sql
-- 5. Afficher qui détient quel privilège sur le metastore
SHOW GRANTS ON METASTORE;
```

Résultat de la requête n°5 :

| Principal     | ActionType             | ObjectType | ObjectKey                            |
| ------------- | ---------------------- | ---------- | ------------------------------------ |
| account users | USE MARKETPLACE ASSETS | METASTORE  | f1111111-xxxx-xxxx-xxxx-111111111111 |


Les schémas système visibles :

```sql
-- 6. Lister les schémas système visibles (billing, access, query…)
SHOW SCHEMAS IN system;
```

Résultat de la requête n°6 :

| databaseName                     |
| -------------------------------- |
| access                           |
| …                                |
| billing                          |
| …                                |
| query                            |
| …                                |

L'accès aux données de facturation :

```sql
-- 7. Compter les lignes de facturation des 7 derniers jours (non nul sur un workspace actif)
SELECT count(*) AS lignes_7_jours
FROM system.billing.usage
WHERE usage_date >= current_date() - INTERVAL 7 DAYS;
```

Résultat de la requête n°7 :

| lignes_7_jours |
| -------------- |
| 42             |

## Le catalogue du parcours : `dbxlab`

Tous les objets du parcours sont rangés dans un catalogue, `dbxlab`, avec un schéma par module : de `dbxlab.m00` à `dbxlab.m07`.

Le catalogue a sa propre `MANAGED LOCATION` : le chemin S3 de la location externe déjà déclarée dans Unity Catalog. Unity Catalog range ensuite les données du catalogue dans un sous-dossier dédié, `__unitystorage/catalogs/<identifiant du catalogue>`, visible dans la ligne `Storage Location` du résultat de la commande `DESCRIBE CATALOG EXTENDED dbxlab`.

Par défaut, un catalogue est accessible depuis tous les workspaces attachés au metastore (mode `OPEN`). Pour le restreindre, on le passe en mode `ISOLATED`, puis on le lie à une liste de workspaces. Un workspace absent de la liste reçoit alors une erreur, même pour un utilisateur qui a des droits sur le catalogue ([documentation officielle](https://docs.databricks.com/aws/en/catalogs/binding)).

> [!Warning]
> - **Visible par tous, par défaut** : Un catalogue créé pour un lab apparaît dans tous les workspaces du metastore. L'isolation (ci-dessous) le restreint au workspace du lab. Le jour où vous voudrez lire `dbxlab` depuis un second workspace, il faudra ajouter la liaison.
> - **Un `DROP` ne libère pas le stockage tout de suite** : `UNDROP` récupère une table supprimée pendant 7 jours par défaut, et cette durée se règle par `ALTER CATALOG` ou `ALTER SCHEMA` ([documentation officielle](https://docs.databricks.com/aws/en/sql/language-manual/sql-ref-syntax-ddl-undrop-table)). Une table supprimée reste donc récupérable pendant une semaine, et ses fichiers restent sur S3 au moins ce temps-là.

### Création

La location externe existante :

```sql
-- 1. Trouver la location S3 existante et son URL
SHOW EXTERNAL LOCATIONS;
```

Résultat de la requête n°1 :

| name                            | url                                                      | comment |
| ------------------------------- | -------------------------------------------------------- | ------- |
| iac-lab-socle-external_location | s3://iac-999999999999-lab-socle-db-storage/unity-catalog | null    |

Les privilèges sur cette location :

```sql
-- 2. Vérifier les privilèges sur la location
SHOW GRANTS ON EXTERNAL LOCATION `iac-lab-socle-external_location`;
```

Résultat de la requête n°2 :

| Principal                            | ActionType            | ObjectType        | ObjectKey                       |
| ------------------------------------ | --------------------- | ----------------- | ------------------------------- |
| admins                               | CREATE EXTERNAL TABLE | EXTERNAL LOCATION | iac-lab-socle-external_location |
| admins                               | MANAGE                | EXTERNAL LOCATION | iac-lab-socle-external_location |
| admins                               | READ FILES            | EXTERNAL LOCATION | iac-lab-socle-external_location |

La création du catalogue, puis l'affichage de son emplacement de stockage :

```sql
-- 3. Créer le catalogue, avec la location existante comme stockage managé
CREATE CATALOG IF NOT EXISTS dbxlab
  MANAGED LOCATION 's3://iac-999999999999-lab-socle-db-storage/unity-catalog'
  COMMENT 'Databricks : etat des lieux - fin 2026 (lab)';

-- 4. Afficher l'emplacement de stockage du catalogue
DESCRIBE CATALOG EXTENDED dbxlab;
```

Résultat de la requête n°4 :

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

La création du schéma du module :

```sql
-- 5. Créer le schéma du module n°00
CREATE SCHEMA IF NOT EXISTS dbxlab.m00
  COMMENT 'dbxlab - module m00';
```

### Isolation

_Droits requis : metastore admin, propriétaire du catalogue ou privilège `MANAGE` sur le catalogue._

On constate d'abord le partage par défaut (`OPEN`), puis on lie le catalogue au seul workspace du lab. L'identifiant du workspace est lu dans la configuration du profil `dbxlab`. 

La lecture de l'identifiant du workspace :

```bash
# 6. Lire l'identifiant du workspace dans la configuration du profil
export DBXLAB_WORKSPACE_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.workspace_id.value')
```

Cette commande ne renvoie rien : elle définit la variable `DBXLAB_WORKSPACE_ID`.

Le mode d'isolation initial :

```bash
# 7. Afficher le mode d'isolation du catalogue (attendu : OPEN)
databricks catalogs get dbxlab -p dbxlab -o json | jq '{name, isolation_mode}'
```

Résultat de la commande n°7 :
```console
$ databricks catalogs get dbxlab -p dbxlab -o json | jq '{name, isolation_mode}'
{
  "name": "dbxlab",
  "isolation_mode": "OPEN"
}
```

Le passage en mode `ISOLATED` :

```bash
# 8. Passer le catalogue en mode ISOLATED (accès limité aux workspaces liés)
databricks catalogs update dbxlab --isolation-mode ISOLATED -p dbxlab
```

Résultat de la commande n°8 :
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

La liaison au workspace du lab :

```bash
# 9. Lier le catalogue au workspace du lab
databricks workspace-bindings update-bindings catalog dbxlab -p dbxlab \
  --json '{"add": [{"workspace_id": '"$DBXLAB_WORKSPACE_ID"', "binding_type": "BINDING_TYPE_READ_WRITE"}]}'
```

Résultat de la commande n°9 :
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

La liste des workspaces liés :

```bash
# 10. Lister les workspaces liés au catalogue (une seule liaison attendue)
databricks workspace-bindings get-bindings catalog dbxlab -p dbxlab
```

Résultat de la commande n°10 :
```console
$ databricks workspace-bindings get-bindings catalog dbxlab -p dbxlab
[
  {
    "binding_type": "BINDING_TYPE_READ_WRITE",
    "workspace_id": 9999999999999999
  }
]
```

Le mode d'isolation final :

```bash
# 11. Afficher de nouveau le mode d'isolation du catalogue (attendu : ISOLATED)
databricks catalogs get dbxlab -p dbxlab -o json | jq '{name, isolation_mode}'
```

Résultat de la commande n°11 :
```console
$ databricks catalogs get dbxlab -p dbxlab -o json | jq '{name, isolation_mode}'
{
  "name": "dbxlab",
  "isolation_mode": "ISOLATED"
}
```

## Les coûts : usage policy, budget et tags

Trois outils se répartissent la surveillance des coûts : l'usage policy serverless, le budget et la table `system.billing.usage`.

> [!Warning]
> **Le vrai garde-fou est le nettoyage.** Un budget prévient après coup et ne coupe rien. Ce qui protège réellement la facture, c'est :
> - le nettoyage de fin de module
> - l'arrêt automatique : warehouse serverless arrêté après 5 minutes, calcul classique après 10 minutes, mise en veille de Lakebase après 60 secondes, chacun réglé dans le module qui le crée.
>
> Le budget sert à **voir** ce qui a échappé à ces deux protections.

### Usage policy

**L'usage policy serverless**, ancienne *budget policy*, pose des tags sur toute l'activité serverless des utilisateurs qui lui sont affectés : notebooks, jobs, pipelines Lakeflow, apps, model serving, projets Lakebase Autoscaling. Un utilisateur affecté à une seule policy la voit appliquée d'office à ses nouvelles ressources. La création revient à l'admin du workspace ([documentation officielle](https://docs.databricks.com/aws/en/admin/usage/budget-policies)). Le parcours en crée **une seule**, taguée `project=dbxlab`.

**La policy ne couvre pas tout.** Le SQL warehouse et le calcul classique échappent à la usage policy : leurs tags `project` et `module` se posent à la main, sur la ressource elle-même. 

_Droits requis pour la création et l'affectation : admin du workspace._

Les étapes dans l'interface Databricks :
1. Connectez-vous au workspace du lab.
2. Cliquez sur votre nom d'utilisateur (en haut à droite).
3. Cliquez sur `Settings > Workspace admin > Compute`.
4. Cliquez sur `Compute > Policies > Serverless usage policies`.
5. Cliquez sur le bouton `Create`.
6. Renseignez les informations suivantes :
    1. `General > Name` : `dbxlab-policy`
    2. `General > Workspace` : `workspace_lab`
    3. `Tags > Tag` : `project`
    4. `Tags > Value` : `dbxlab`
7. Cliquez sur le bouton `Create`.
8. Cliquez sur `dbxlab-policy` pour voir le détail.
9. Cliquez sur l'onglet `Permissions`.
10. Cliquez sur le bouton `Grant access`.
11. Renseignez les informations suivantes :
    1. `User, Group or Service Principal` : tous les comptes concernés par cette policy
    2. `Permission` : `Serverless usage policy: User`

### Budget

**Le budget** surveille une dépense filtrée par workspace et par tags, et envoie des alertes. L'alerte peut arriver jusqu'à 24 h après la consommation. La création revient à l'admin du compte, ou à l'admin du workspace pour son périmètre ([documentation officielle](https://docs.databricks.com/aws/en/admin/account-settings/budgets)). Un budget exige au moins une configuration d'alerte : l'interface refuse un budget sans alerte (`INVALID_PARAMETER_VALUE: Budget must have at least one alert`).

_Droits requis pour ce Lab : admin du compte._

Le seuil est exprimé en dollars US, au prix catalogue, et s'écrit comme une chaîne. 

La création du fichier de définition, puis du budget :

```bash
# 1. Créer le fichier "dbxlab-budget.json"
#    - filter.tags : seule la dépense taguée project=dbxlab est suivie
#    - time_period MONTH + CUMULATIVE_SPENDING_EXCEEDED : alerte dès que le total du mois dépasse le seuil
#    - quantity_threshold : montant en dollars US au prix catalogue, sous forme de chaîne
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

# 2. Créer le budget
databricks account budgets create --json @"dbxlab-budget.json" -p dbxlab-account
```

Résultat de la commande n°2 :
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

La vérification :

```bash
# 3. Vérifier que le budget existe
databricks account budgets list -p dbxlab-account \
 | jq -r '.[] | select(.display_name == "dbxlab-budget") | {display_name, account_id}'
```

Résultat de la commande n°3 :
```console
$ databricks account budgets list -p dbxlab-account \
>  | jq -r '.[] | select(.display_name == "dbxlab-budget") | {display_name, account_id}'
{
  "display_name": "dbxlab-budget",
  "account_id": "f0000000-xxxx-xxxx-xxxx-000000000000"
}

```

### Suivi de la dépense

**La table `system.billing.usage`** porte les tags (`custom_tags`), l'identifiant de la usage policy (`usage_metadata.usage_policy_id`) et le produit d'origine (`billing_origin_product`). Ses enregistrements sont généralement disponibles sous 12 h ([documentation officielle](https://docs.databricks.com/aws/en/admin/system-tables/billing)).

**Une imputation par tags ne vaut que si tout est tagué.** Une ressource oubliée disparaît de la ventilation par module, mais elle reste dans la facture. Lors de l'analyse, les lignes "sans tag module" rendent ce manque visible.

_Droits requis : droits de lecture sur `system.billing`._

La dépense du parcours, par module :

```sql
-- 4. Dépense du parcours sur 30 jours, par module, jour, produit et SKU
SELECT coalesce(custom_tags['project'], '(sans tag project)') AS project,
       usage_date,
       -- la dépense sans tag module reste visible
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
> Juste après la création de la policy, cette requête ne renvoie aucune ligne, car rien n'a encore été consommé sous le tag.

Résultat de la requête n°4 (le lendemain de l'exécution du Lab du module n°01) :

| project | usage_date | module | billing_origin_product | sku_name                                       | quantite | unite |
| ------- | ---------- | ------ | ---------------------- | ---------------------------------------------- | -------- | ----- |
| dbxlab  | 2026-11-23 | m01    | SQL                    | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND | 0.212    | DBU   |
| dbxlab  | 2026-11-23 | m01    | SQL                    | PREMIUM_SERVERLESS_SQL_COMPUTE_EUROPE_IRELAND  | 13.725   | DBU   |
| dbxlab  | 2026-11-22 | m01    | JOBS                   | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND | 0.176    | DBU   |
| dbxlab  | 2026-11-22 | m01    | ALL_PURPOSE            | PREMIUM_ALL_PURPOSE_COMPUTE_(PHOTON)           | 0.295    | DBU   |
| dbxlab  | 2026-11-22 | m01    | SQL                    | PREMIUM_SERVERLESS_SQL_COMPUTE_EUROPE_IRELAND  | 3.933    | DBU   |
| dbxlab  | 2026-11-22 | m01    | ALL_PURPOSE            | PREMIUM_ALL_PURPOSE_COMPUTE                    | 0.319    | DBU   |

Visualisation du budget en fin de parcours :
[![Budget dbxlab-budget : dépense du mois de 62,49 $, soit 125 % du budget, et courbe cumulée qui dépasse le seuil d'alerte de 50 $](/blog/web/20270102_Blog_Databricks2026_M00_01.png "Suivi du budget dbxlab-budget")](/blog/web/20270102_Blog_Databricks2026_M00_01.png) 


# Repères

## Les noms en novembre 2026

En 2026, Databricks a renommé une partie de ses produits. En 2025, on parlait de Genie Spaces, de Delta Sharing ou de DLT. La documentation de novembre 2026 parle de Genie Agents, d'OpenSharing et de pipelines Lakeflow.

Les principaux renommages ([documentation officielle](https://docs.databricks.com/aws/en/resources/product-name-changes)) :

| Nom avant 2026                                         | Nom au 2026-11-01              |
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
> Un changement de nom n'implique pas forcément un changement d'API ou de syntaxe. La documentation précise que les anciens noms peuvent encore apparaître dans le code et les API. Par exemple, l'API des Genie Agents garde les chemins `/api/2.0/genie/spaces`, et un partage OpenSharing se crée toujours par `CREATE SHARE`, puis `ALTER SHARE … ADD TABLE`.

### Exemple : OpenSharing en SQL

_Droits requis : metastore admin ou privilège `CREATE SHARE`._

Un partage est créé, rempli, lu, puis supprimé, avec la même syntaxe qu'avant le renommage.

La création d'une table, puis du partage :

```sql
-- 1. Créer une table de deux lignes (données fictives)
CREATE OR REPLACE TABLE dbxlab.m00.commandes AS
SELECT * FROM VALUES (1, 'Lyon', 120.50), (2, 'Lille', 89.90) AS t(commande_id, ville, montant);

-- 2. Créer le partage (même syntaxe qu'avant le renommage)
CREATE SHARE IF NOT EXISTS dbxlab_m00_share COMMENT 'dbxlab - module m00';
```

Résultat de la requête n°2 :

| info_name  | info_value              |
| ---------- | ----------------------- |
| share_name | dbxlab_m00_share        |
| owner      | lab.admin@dbxlab.fr     |
| created_at | 2026-11-22 08:37:34.557 |
| created_by | lab.admin@dbxlab.fr     |
| updated_at | 2026-11-22 08:37:34.557 |
| updated_by | lab.admin@dbxlab.fr     |
| comment    | dbxlab - module m00     |

L'ajout de la table et le contenu du partage :

```sql
-- 3. Ajouter la table au partage
ALTER SHARE dbxlab_m00_share ADD TABLE dbxlab.m00.commandes;

-- 4. Lister le contenu du partage (la table apparaît)
SHOW ALL IN SHARE dbxlab_m00_share;
```

Résultat de la requête n°4 :

| name          | type  | shared_object        | added_at                 | added_by            | comment | partitions | history_sharing | cdf_shared | start_version |
| ------------- | ----- | -------------------- | ------------------------ | ------------------- | ------- | ---------- | --------------- | ---------- | ------------- |
| m00.commandes | TABLE | dbxlab.m00.commandes | 2026-11-22T08:37:56.148Z | lab.admin@dbxlab.fr | null    | null       | ENABLED         | false      | 0             |

La suppression du partage :

```sql
-- 5. Supprimer le partage
DROP SHARE dbxlab_m00_share;
```

## Les statuts de publication

Les fonctionnalités de la plateforme Databricks passent par quatre types de version ([documentation officielle](https://docs.databricks.com/aws/en/release-notes/release-types)) :
- **Private Preview** : sur invitation, pour un petit nombre de clients, pas pour la production (désactivée par défaut, un admin l'active dans le workspace).
- **Beta** : ouverte à la plupart des clients, documentée, pas pour la production (activée par défaut en Premium, désactivée par défaut en Enterprise ; support par l'équipe d'ingénierie de Databricks, sans SLA).
- **Public Preview** : ouverte à tous, utilisable en production (un admin peut la désactiver dans le workspace, support assuré par Databricks).
- **General Availability (GA)** : ouverte à tous, entièrement supportée, prête pour la production.

Deux mentions s'ajoutent dans les modules : "annoncé" (un produit présenté mais pas encore livré) et "legacy" (un produit toujours disponible mais plus recommandé). Ces mots demandent une lecture prudente, car le statut d'un **produit** et celui d'une **fonction** de ce produit diffèrent : un produit GA peut garder des fonctions en Beta.

Quatre questions s'appliquent à chaque statut lu : **GA sur quel cloud ? Pour quelle fonction du produit ? Depuis quelle date ? Encore recommandé ?**.
Le tableau suivant donne quelques cas avec les statuts à fin novembre 2026 :

| Question                   | Produit                                    | Statut et dates                                                      | Sources                                                                                                                                                                                                                   |
| -------------------------- | ------------------------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Sur quel cloud ?**       | Lakebase                                   | GA : AWS 2026-01-22, Azure 2026-03-02, GCP 2026-10-30                | [AWS](https://docs.databricks.com/aws/en/release-notes/lakebase/), [Azure](https://learn.microsoft.com/en-us/azure/databricks/release-notes/lakebase/), [GCP](https://docs.databricks.com/gcp/en/release-notes/lakebase/) |
| **Pour quelle fonction ?** | Unity Gateway                              | GA le 2026-08-04 ; service policies et agent services en Beta        | [notes d'août](https://docs.databricks.com/aws/en/release-notes/product/2026/august)                                                                                                                                      |
| **Depuis quelle date ?**   | Transactions multi-tables sur Iceberg géré | Private Preview, puis GA le 2026-10-14                               | [juillet](https://docs.databricks.com/aws/en/release-notes/product/2026/july), [octobre](https://docs.databricks.com/aws/en/release-notes/product/2026/october)                                                           |
| **Encore recommandé ?**    | Supervisor Agent                           | GA le 2026-02-10 (certaines régions US), legacy depuis le 2026-10-12 | [février](https://docs.databricks.com/aws/en/release-notes/product/2026/february), [octobre](https://docs.databricks.com/aws/en/release-notes/product/2026/october)                                                       |

Ailleurs dans la série, un statut est donné à fin novembre 2026, sans ses dates. Elles ne servent ici qu'à montrer qu'un statut change.

Le statut se lit aussi dans votre propre workspace. Le point d'accès `settings-metadata` (commande CLI `workspace-settings-v2 list-workspace-settings-metadata`) liste les préversions accessibles. Chacune se lit et se modifie ensuite par `/api/2.1/settings/<key-name>` ([documentation officielle](https://docs.databricks.com/aws/en/admin/workspace-settings/settings-api-manage)).

> [!Warning]
> Une Beta peut être active sans que vous l'ayez demandée si vous avez un workspace Premium ([documentation officielle](https://docs.databricks.com/aws/en/release-notes/release-types)).

### Les préversions de votre workspace, lues par l'API

_Droits requis : admin du workspace._

La récupération des paramètres et préversions, puis leur comptage :

```bash
# 1. Récupérer les paramètres et préversions du workspace (la CLI parcourt toutes les pages)
databricks workspace-settings-v2 list-workspace-settings-metadata -p dbxlab -o json > "previews.json"

# 2. Compter les entrées récupérées
jq 'length' "previews.json"
```

Résultat de la commande n°2 :
```console
$ jq 'length' "previews.json"
334
```

La liste des fonctionnalités et de leur phase :

```bash
# 3. Lister les fonctionnalités et leur phase actuelle dans le workspace
jq -r '
  ["DISPLAY NAME", "PREVIEW PHASE"],
  ["------------", "-------------"],
  (.[] | [.display_name, (.preview_phase // "-")])
  | @tsv
' previews.json | column -t -s $'\t'
```

Résultat de la commande n°3 (extrait) :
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

Lecture du résultat :
- sans `preview_phase` (champ absent du JSON) : un paramètre classique du workspace (sécurité, calcul, gouvernance…), qu'on retrouve dans la page `Settings` de l'interface
- avec `preview_phase` à `BETA` ou `PUBLIC_PREVIEW` : une fonctionnalité en préversion, avec sa bascule dans l'onglet `Previews` de l'interface
- avec `preview_phase` à `GA` : une fonctionnalité disponible pour tous. L'API la liste encore, mais l'onglet `Previews` ne l'affiche pas.



# Nettoyage

## Fin de module

Seul le schéma du module est supprimé. 
Le catalogue `dbxlab`, les profils, l'usage policy et le budget restent pour les modules suivants.

Les requêtes SQL :
```sql
-- 1. Supprimer le schéma m00 et son contenu (fichiers des tables managées conservés 7 jours)
DROP SCHEMA IF EXISTS dbxlab.m00 CASCADE;

-- 2. Lister les schémas du catalogue (seuls default et information_schema restent)
SHOW SCHEMAS IN dbxlab;
```

Résultat de la requête n°2 :

| databaseName       |
| ------------------ |
| default            |
| information_schema |

La commande, qui supprime les fichiers créés sur le poste :
```bash
# 3. Supprimer les fichiers locaux du module
rm -f dbxlab-budget.json previews.json
```

## Fin de parcours

Ces étapes ne sont à réaliser qu'après avoir terminé les modules qui vous intéressent. Elles suppriment les objets communs listés dans le tableau de la partie [Lab : Mise en place](#lab--mise-en-place).

Les commandes :
```bash
# 1. Supprimer le répertoire dbxlab de l'espace partagé du workspace
databricks workspace delete /Workspace/Shared/dbxlab --recursive -p dbxlab

# 2. Récupérer l'identifiant du SQL warehouse
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 3. Arrêter le SQL warehouse
databricks warehouses stop "$WH_ID" -p dbxlab

# 4. Supprimer le SQL warehouse
databricks warehouses delete "$WH_ID" -p dbxlab

# 5. Supprimer le catalogue et tout son contenu (--force supprime un catalogue non vide)
databricks catalogs delete dbxlab --force -p dbxlab

# 6. Récupérer l'identifiant du budget
BUDGET_ID=$(databricks account budgets list -p dbxlab-account \
  | jq -r '.[] | select(.display_name == "dbxlab-budget") | .budget_configuration_id')

# 7. Supprimer le budget
databricks account budgets delete "$BUDGET_ID" -p dbxlab-account

# 8. Supprimer les variables d'environnement du parcours
unset DATABRICKS_AUTH_STORAGE DBXLAB_WORKSPACE_URL DBXLAB_ACCOUNT_HOST DBXLAB_ACCOUNT_ID DBXLAB_WORKSPACE_ID DBXLAB_USER_MAIL WH_ID BUDGET_ID
```

Les étapes dans l'interface Databricks :
1. Dans `Settings > Workspace admin > Compute > Policies > Serverless usage policies`, ouvrez `dbxlab-policy`, puis cliquez sur `Delete`.
2. Retirez les sections `[dbxlab]` et `[dbxlab-account]` du fichier `~/.databrickscfg`.

> [!Note]
> Le fichier `~/.databricks/token-cache.json` contient les jetons de tous les profils. Ne le supprimez que si aucun autre profil ne l'utilise.

# Synthèse

## Ce que nous avons fait

Dans ce module, nous avons :
1. installé un poste WSL2 (openSUSE Tumbleweed) avec la CLI Databricks 1.27.0 et uv 0.13.9, en versions fixées
2. créé deux profils OAuth, `dbxlab` pour le workspace et `dbxlab-account` pour le compte, puis vérifié où le jeton est stocké et quand il expire
3. vérifié les droits nécessaires au parcours : metastore admin, accès aux tables système, droits sur la location S3
4. créé le catalogue `dbxlab` avec son propre stockage managé, puis restreint ce catalogue au seul workspace du lab
5. tagué la dépense serverless avec l'usage policy `dbxlab-policy`, posé le budget `dbxlab-budget`, puis lu la dépense par module dans `system.billing.usage`
6. relu les renommages de 2026 et créé un partage OpenSharing avec la syntaxe d'avant le renommage
7. lu des statuts de publication à l'aide de quatre questions, puis listé les préversions du workspace par l'API

## Mon point de vue

Ce socle suffit pour un lab individuel. Il ne constitue pas un modèle pour une plateforme d'équipe. 
Voici ce que je retiens :
- **Les droits du lab sont trop larges pour la production** 
    - Le lab cumule les rôles account admin et metastore admin pour aller vite. 
    - Dans une organisation, le rôle de metastore admin revient à un groupe restreint, chaque catalogue appartient à un groupe, et l'accès aux tables système s'ouvre par des `GRANT` explicites.
- **Le jeton en clair est une facilité de lab** 
    - `DATABRICKS_AUTH_STORAGE=plaintext` écrit les jetons dans un fichier lisible. 
    - Sur un poste partagé, ou pour un traitement automatisé, il faut un service principal en OAuth M2M et un gestionnaire de secrets.
- **Le coût se constate après coup, il ne se bloque pas** 
    - Le budget alerte avec un délai pouvant aller jusqu'à 24 h, et la facturation arrive généralement sous 12 h. 
    - Seuls les budgets Unity Gateway peuvent bloquer. 
    - Les vraies protections restent l'arrêt automatique, le nettoyage et les politiques de calcul.
- **L'imputation par tags a des trous** 
    - L'usage policy ne couvre que le serverless : le SQL warehouse et le calcul classique se taguent à la main. 
    - Sans tags imposés par l'IaC ou par des politiques de calcul, la ventilation par projet reste partielle.
- **L'isolation du catalogue est un vrai choix d'architecture** 
    - Un stockage managé dédié et une liaison au seul workspace du lab séparent proprement les environnements. 
    - En contrepartie, chaque nouveau workspace doit être lié explicitement, ce qui se prévoit dans l'IaC.
- **Les noms changent plus vite que les API**
    - Les Genie Agents gardent les chemins `/api/2.0/genie/spaces`, et OpenSharing garde `CREATE SHARE`. 
    - La documentation, le code et les supports internes divergent donc. 
    - Un glossaire projet et des versions de CLI fixées limitent la confusion.
- **Un statut se vérifie, il ne se suppose pas** 
    - En Premium, les Beta sont actives par défaut, alors qu'elles ne sont pas destinées à la production. 
    - Un inventaire régulier des préversions, par l'API `settings-metadata`, permet de décider explicitement lesquelles sont autorisées.

# Glossaire

- **AUTO CDC** : Fonction des pipelines qui applique un flux de changements à une table cible, sans `MERGE` écrit à la main.
- **Bundle (Declarative Automation Bundles)** : Description en YAML d'un projet Databricks (jobs, pipelines, tableaux de bord…), que la CLI valide, déploie et exécute.
- **Data profiling (profilage)** : Fonction de Data Quality Monitoring qui écrit, pour une table surveillée, des statistiques descriptives et des mesures de dérive des données.
- **Infrastructure as Code (IaC)** : Description de l'infrastructure dans des fichiers de code, appliqués par un outil comme Terraform.
- **Metastore (Unity Catalog)** : Registre de Unity Catalog, au niveau du compte, qui conserve les métadonnées des données, des objets d'IA et des droits.
- **Metric view (vue de métriques)** : Objet Unity Catalog qui définit des champs et des mesures une seule fois. L'agrégation est calculée à la requête, au niveau de détail demandé.
- **OAuth** : Standard d'autorisation fondé sur des jetons à durée de vie limitée.
- **Service principal** : Identité non humaine, destinée aux jobs, aux scripts, aux apps et à la CI/CD.

# Annexe : les commandes par partie

Chaque bloc regroupe, dans l'ordre, les commandes ou requêtes d'une partie, sans leurs résultats. Lisez la partie avant de l'exécuter, et avancez pas à pas pour comparer vos résultats à ceux de l'article. Si une commande attend une saisie, les lignes collées à sa suite risquent de ne pas s'exécuter comme prévu.

> [!Note]
> Les commandes de nettoyage sont volontairement absentes de cette annexe, car elles suppriment des objets. Elles se trouvent dans la partie [Nettoyage](#nettoyage).

## Le poste

Retour à la partie : [Le poste : WSL2, Tumbleweed, CLI et uv](#le-poste--wsl2-tumbleweed-cli-et-uv).

- Le bloc PowerShell s'exécute côté Windows, le bloc Bash dans openSUSE Tumbleweed.
- Les commandes `sudo` peuvent demander un mot de passe : exécutez-les une par une.

**PowerShell** :
```powershell
# 1. Installer la distribution openSUSE Tumbleweed
wsl --install -d openSUSE-Tumbleweed
```

**Bash** :
```bash
# 2. Installer les outils de base
sudo zypper --non-interactive in curl unzip jq git

# 3. Afficher le nom de la distribution et la date du snapshot
grep -E '^(NAME|VERSION_ID)=' /etc/os-release

# 4. Installer la CLI Databricks 1.27.0 (version fixée dans l'URL, sudo pour écrire dans /usr/local/bin)
curl -fsSL https://raw.githubusercontent.com/databricks/setup-cli/v1.27.0/install.sh | sudo sh

# 5. Vérifier la version installée
databricks version

# 6. Installer uv 0.13.9 (version fixée dans l'URL)
curl -LsSf https://astral.sh/uv/0.13.9/install.sh | sh

# 7. Vérifier la version installée
uv --version
```

## L'authentification

Retour à la partie : [S'authentifier : deux profils OAuth](#sauthentifier--deux-profils-oauth).

- Remplacez les valeurs des variables `export` par les vôtres.
- `databricks auth login` ouvre le navigateur : terminez chaque connexion avant de lancer la commande suivante.

**Bash** :
```bash
# 1. Stocker les jetons OAuth dans un fichier en clair plutôt que dans le gestionnaire de secrets
export DATABRICKS_AUTH_STORAGE=plaintext

# 2. Définir les identifiants du lab
export DBXLAB_WORKSPACE_URL="https://dbx-00000000-xxxx.cloud.databricks.com/"
export DBXLAB_ACCOUNT_HOST="https://accounts.cloud.databricks.com/"
export DBXLAB_ACCOUNT_ID="f0000000-xxxx-xxxx-xxxx-000000000000"
export DBXLAB_USER_MAIL="lab.admin@dbxlab.fr"

# 3. Créer le profil du workspace : dbxlab
databricks auth login --host "$DBXLAB_WORKSPACE_URL" --profile dbxlab

# 4. Créer le profil du compte : dbxlab-account
databricks auth login --host "$DBXLAB_ACCOUNT_HOST" \
  --account-id "$DBXLAB_ACCOUNT_ID" --profile dbxlab-account

# 5. Lister les profils
databricks auth profiles -o text

# 6. Afficher la configuration : hôte, account_id, auth_type, [__settings__] (aucun secret attendu)
cat ~/.databrickscfg

# 7. Afficher le mode d'authentification du profil et le stockage de son jeton
databricks auth describe --profile dbxlab

# 8. Afficher uniquement l'expiration du jeton (ne jamais afficher le jeton lui-même)
databricks auth token --profile dbxlab | jq '{expiry}'
```

## Les droits

Retour à la partie : [Les droits : metastore admin et tables système](#les-droits--metastore-admin-et-tables-système).

- Vérifiez vos droits à partir des résultats avant de passer à la suite.

**Bash** :
```bash
# 1. Afficher l'utilisateur courant et ses groupes
databricks current-user me -p dbxlab -o json | jq '{userName, groups: [.groups[]?.display]}'

# 2. Afficher les identifiants du metastore et du workspace
databricks metastores current -p dbxlab -o json

# 3. Afficher le propriétaire du metastore (owner = metastore admin)
databricks metastores summary -p dbxlab -o json | jq '{name, owner, cloud, region}'
```

**SQL** :
```sql
-- 4. Afficher le metastore courant (<cloud>:<region>:<uuid>) et l'utilisateur courant
SELECT current_metastore() AS metastore, current_user() AS me;

-- 5. Afficher qui détient quel privilège sur le metastore
SHOW GRANTS ON METASTORE;

-- 6. Lister les schémas système visibles (billing, access, query…)
SHOW SCHEMAS IN system;

-- 7. Compter les lignes de facturation des 7 derniers jours (non nul sur un workspace actif)
SELECT count(*) AS lignes_7_jours
FROM system.billing.usage
WHERE usage_date >= current_date() - INTERVAL 7 DAYS;
```

## Le catalogue

Retour à la partie : [Le catalogue du parcours : dbxlab](#le-catalogue-du-parcours--dbxlab).

- Le bloc SQL (étapes 1 à 5) précède le bloc Bash (étapes 6 à 11).
- Adaptez le nom de la location externe et le chemin S3 à votre environnement.

**SQL** :
```sql
-- 1. Trouver la location S3 existante et son URL
SHOW EXTERNAL LOCATIONS;

-- 2. Vérifier les privilèges sur la location
SHOW GRANTS ON EXTERNAL LOCATION `iac-lab-socle-external_location`;

-- 3. Créer le catalogue, avec la location existante comme stockage managé
CREATE CATALOG IF NOT EXISTS dbxlab
  MANAGED LOCATION 's3://iac-999999999999-lab-socle-db-storage/unity-catalog'
  COMMENT 'Databricks : etat des lieux - fin 2026 (lab)';

-- 4. Afficher l'emplacement de stockage du catalogue
DESCRIBE CATALOG EXTENDED dbxlab;

-- 5. Créer le schéma du module n°00
CREATE SCHEMA IF NOT EXISTS dbxlab.m00
  COMMENT 'dbxlab - module m00';
```

**Bash** :
```bash
# 6. Lire l'identifiant du workspace dans la configuration du profil
export DBXLAB_WORKSPACE_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.workspace_id.value')

# 7. Afficher le mode d'isolation du catalogue (attendu : OPEN)
databricks catalogs get dbxlab -p dbxlab -o json | jq '{name, isolation_mode}'

# 8. Passer le catalogue en mode ISOLATED (accès limité aux workspaces liés)
databricks catalogs update dbxlab --isolation-mode ISOLATED -p dbxlab

# 9. Lier le catalogue au workspace du lab
databricks workspace-bindings update-bindings catalog dbxlab -p dbxlab \
  --json '{"add": [{"workspace_id": '"$DBXLAB_WORKSPACE_ID"', "binding_type": "BINDING_TYPE_READ_WRITE"}]}'

# 10. Lister les workspaces liés au catalogue (une seule liaison attendue)
databricks workspace-bindings get-bindings catalog dbxlab -p dbxlab

# 11. Afficher de nouveau le mode d'isolation du catalogue (attendu : ISOLATED)
databricks catalogs get dbxlab -p dbxlab -o json | jq '{name, isolation_mode}'
```

## Les coûts

Retour à la partie : [Les coûts : usage policy, budget et tags](#les-coûts--usage-policy-budget-et-tags).

- La usage policy se crée dans l'interface : ses étapes ne figurent pas ici.
- La requête de dépense ne renvoie des lignes qu'après une consommation sous le tag, avec le délai de la facturation.

**Bash** :
```bash
# 1. Créer le fichier "dbxlab-budget.json"
#    - filter.tags : seule la dépense taguée project=dbxlab est suivie
#    - time_period MONTH + CUMULATIVE_SPENDING_EXCEEDED : alerte dès que le total du mois dépasse le seuil
#    - quantity_threshold : montant en dollars US au prix catalogue, sous forme de chaîne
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

# 2. Créer le budget
databricks account budgets create --json @"dbxlab-budget.json" -p dbxlab-account

# 3. Vérifier que le budget existe
databricks account budgets list -p dbxlab-account \
 | jq -r '.[] | select(.display_name == "dbxlab-budget") | {display_name, account_id}'
```

**SQL** :
```sql
-- 4. Dépense du parcours sur 30 jours, par module, jour, produit et SKU
SELECT coalesce(custom_tags['project'], '(sans tag project)') AS project,
       usage_date,
       -- la dépense sans tag module reste visible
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

## L'exemple OpenSharing

Retour à la partie : [Exemple : OpenSharing en SQL](#exemple--opensharing-en-sql).

- Le schéma `dbxlab.m00` doit exister.
- La dernière requête supprime le partage.

**SQL** :
```sql
-- 1. Créer une table de deux lignes (données fictives)
CREATE OR REPLACE TABLE dbxlab.m00.commandes AS
SELECT * FROM VALUES (1, 'Lyon', 120.50), (2, 'Lille', 89.90) AS t(commande_id, ville, montant);

-- 2. Créer le partage (même syntaxe qu'avant le renommage)
CREATE SHARE IF NOT EXISTS dbxlab_m00_share COMMENT 'dbxlab - module m00';

-- 3. Ajouter la table au partage
ALTER SHARE dbxlab_m00_share ADD TABLE dbxlab.m00.commandes;

-- 4. Lister le contenu du partage (la table apparaît)
SHOW ALL IN SHARE dbxlab_m00_share;

-- 5. Supprimer le partage
DROP SHARE dbxlab_m00_share;
```

## Les préversions

Retour à la partie : [Les préversions de votre workspace, lues par l'API](#les-préversions-de-votre-workspace-lues-par-lapi).

- Droits requis : admin du workspace.

**Bash** :
```bash
# 1. Récupérer les paramètres et préversions du workspace (la CLI parcourt toutes les pages)
databricks workspace-settings-v2 list-workspace-settings-metadata -p dbxlab -o json > "previews.json"

# 2. Compter les entrées récupérées
jq 'length' "previews.json"

# 3. Lister les fonctionnalités et leur phase actuelle dans le workspace
jq -r '
  ["DISPLAY NAME", "PREVIEW PHASE"],
  ["------------", "-------------"],
  (.[] | [.display_name, (.preview_phase // "-")])
  | @tsv
' previews.json | column -t -s $'\t'
```
