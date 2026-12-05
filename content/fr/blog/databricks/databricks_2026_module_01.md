---
Categories : ["Databricks"]
Tags : ["Databricks"]
series : ["Databricks 2026"]
series_order : 2
title : "Databricks 2026 : l'essentiel - Module n°01 - Le socle"
date : 2027-01-03
draft : false
toc: true
---

Nous allons faire le point sur les évolutions concernant le socle de la plateforme [Databricks](https://www.databricks.com/) à la fin de 2026 : où s'exécute le calcul, ce que le serverless change par défaut, ce que débloque le tier Enterprise et ce qu'a réellement coûté chaque exécution.

<!--more-->
Ce module n°01 s'appuie sur un workspace Premium sur AWS et propose des Labs à reproduire en autonomie.

_Note n°1 : Certains termes techniques resteront en anglais pour faciliter la compréhension._
_Note n°2 : Les articles ne visent pas l'exhaustivité, ils se concentrent sur ce que je trouve le plus intéressant._
_Note n°3 : Les informations se basent sur l'état de la plateforme Databricks à la fin du mois de novembre 2026._


# Introduction

Le calcul Databricks existe sous deux formes, qui ne s'exécutent pas au même endroit et ne suivent pas les mêmes règles :
- le **serverless** s'exécute chez Databricks et démarre immédiatement
- le **calcul classique** s'exécute dans votre compte cloud, et vous le dimensionnez

Depuis 2025, plusieurs comportements par défaut ont évolué en faveur du serverless, sans action de votre part.

Le module suit le plan suivant :
- [**Topologie et calcul**](#topologie-et-modèles-de-calcul) : où s'exécute chaque charge de travail, et ce que le serverless retire
- [**Réseau et chiffrement**](#réseau-et-chiffrement--ce-que-le-tier-enterprise-et-laccès-aws-débloquent) : ce que débloquent le tier Enterprise et l'accès au compte AWS, et ce que notre Lab peut seulement lire
- [**Moteurs**](#moteurs-et-environnements-dexécution) : Runtime, Photon, Spark Connect, et les valeurs par défaut qui ont changé
- [**FinOps**](#observabilité-des-coûts-finops) : les tables système qui indiquent ce qu'a coûté le reste

En fin d'article, une [annexe](#annexe--les-commandes-par-partie) regroupe les commandes, les requêtes et le code des Labs, pour pouvoir les copier plus facilement.

L'essentiel du module (statuts à fin novembre 2026, exemples exécutés en novembre 2026) :
- La plateforme compte trois plans : le plan de contrôle, le plan de calcul serverless chez Databricks et le plan de calcul classique dans votre VPC. Un nouveau notebook s'attache par défaut au serverless, et un job créé dans l'interface sélectionne le serverless par défaut.
- Le serverless retire des leviers : pas d'API RDD, six propriétés Spark autorisées seulement, mode ANSI activé par défaut. Un code qui fonctionnait sur un cluster classique peut donc échouer après migration vers le serverless.
- Photon est activé par défaut, y compris sur le calcul classique. Il ne prend pas en charge les UDF : dès qu'une UDF apparaît, l'opération repasse sur le moteur Spark, sans message.
- Spark Connect diffère l'analyse : une colonne absente ne provoque une erreur qu'au moment de l'action, et une vue temporaire est relue par son nom.
- Les network policies, Private Link et les clés gérées par le client exigent le tier Enterprise. Sur un workspace Premium sans accès au compte AWS, on peut lire l'existant, mais pas le configurer.
- La FinOps native s'appuie sur quatre tables système : `system.billing.usage` et `system.billing.list_prices` pour les montants, `system.query.history` pour les requêtes et `system.access.audit` pour les actions. La facturation arrive généralement sous 12 h, l'historique des requêtes sous 1 h, et les montants s'entendent au prix catalogue.

# Lab : initialisation du module

## Le SQL warehouse du parcours

_Droits requis : admin du workspace, ou utilisateur autorisé à créer des clusters sans restriction._

Le warehouse est serverless, de taille 2X-Small, et s'arrête après 5 minutes d'inactivité. 
L'usage policy du module n°00 ne couvre pas les SQL warehouses : les tags se posent donc sur la ressource elle-même. 
Le warehouse `dbxlab-wh` sert jusqu'à la fin du parcours.

La commande de création du warehouse :
```bash
# 1. Créer le warehouse
# - cluster_size 2X-Small : la plus petite taille ; min/max 1 : pas de montée en charge horizontale
# - auto_stop_mins 5 : arrêt après 5 minutes d'inactivité
# - enable_serverless_compute + PRO : warehouse serverless
# - tags : l'usage policy ne couvre pas les SQL warehouses, les tags se posent sur la ressource
databricks warehouses create -p dbxlab --json '{
  "name": "dbxlab-wh",
  "cluster_size": "2X-Small",
  "min_num_clusters": 1,
  "max_num_clusters": 1,
  "auto_stop_mins": 5,
  "enable_serverless_compute": true,
  "warehouse_type": "PRO",
  "tags": {"custom_tags": [
    {"key": "project", "value": "dbxlab"},
    {"key": "module",  "value": "m01"}
  ]}
}'
```

Résultat de la commande n°1 :
```console
$ databricks warehouses create -p dbxlab --json '{
>   "name": "dbxlab-wh",
>   "cluster_size": "2X-Small",
>   "min_num_clusters": 1,
>   "max_num_clusters": 1,
>   "auto_stop_mins": 5,
>   "enable_serverless_compute": true,
>   "warehouse_type": "PRO",
>   "tags": {"custom_tags": [
>     {"key": "project", "value": "dbxlab"},
>     {"key": "module",  "value": "m01"}
>   ]}
> }'
{
  "auto_stop_mins": 5,
  "cluster_size": "2X-Small",
  "creator_name": "lab.admin@dbxlab.fr",
  "enable_photon": true,
  "enable_serverless_compute": true,
  …
  "id": "a72d89bf1d8475d0",
  …
  "name": "dbxlab-wh",
  …
  "state": "RUNNING",
  "tags": {
    "custom_tags": [
      {
        "key": "project",
        "value": "dbxlab"
      },
      {
        "key": "module",
        "value": "m01"
      }
    ]
  },
  "warehouse_type": "PRO"
}
```

La commande qui affiche l'identifiant, le nom et l'état du warehouse :
```bash
# 2. Afficher l'identifiant, le nom et l'état du warehouse (l'identifiant sert au nettoyage du module)
databricks warehouses list -p dbxlab -o json | jq '.[] | select(.name == "dbxlab-wh") | {id, name, state}'
```

Résultat de la commande n°2 :
```console
$ databricks warehouses list -p dbxlab -o json | jq '.[] | select(.name == "dbxlab-wh") | {id, name, state}'
{
  "id": "a72d89bf1d8475d0",
  "name": "dbxlab-wh",
  "state": "STOPPED"
}
```

Le warehouse démarre à sa création (`RUNNING`), puis s'arrête après 5 minutes sans requête (`STOPPED`). 
Photon y est activé (`enable_photon: true`) sans avoir été demandé.

## Création du schéma du module

La requête SQL :
```sql
-- 3. Créer le schéma du module
CREATE SCHEMA IF NOT EXISTS dbxlab.m01
  COMMENT 'dbxlab - module m01';
```

## Création du jeu de données

Le jeu de données compte quatre tables : `magasins` (40 lignes), `produits` (500), `clients` (200 000) et `ventes` (100 millions). 
Chaque module les recrée dans son propre schéma.

Les requêtes SQL :
```sql
-- 4. Créer le jeu de données
-- Table magasins
CREATE OR REPLACE TABLE dbxlab.m01.magasins AS
SELECT CAST(id AS INT) AS magasin_id,
       concat('Ville-', lpad(CAST(id AS STRING), 2, '0')) AS ville,
       element_at(array('IDF', 'Nord', 'Est', 'Ouest', 'Sud'),
                  -- tirage déterministe de la région
                  CAST(pmod(xxhash64(id, 'region'), 5) AS INT) + 1) AS region
FROM range(1, 41);

-- Table produits
CREATE OR REPLACE TABLE dbxlab.m01.produits AS
SELECT CAST(id AS INT) AS produit_id,
       concat('Produit-', lpad(CAST(id AS STRING), 3, '0')) AS libelle,
       element_at(array('Alimentaire', 'Boissons', 'Hygiène', 'Maison',
                        'Jardin', 'Textile', 'Jouets', 'High-tech'),
                  CAST(pmod(xxhash64(id, 'categorie'), 8) AS INT) + 1) AS categorie,
       -- prix de 5.00 à 199.99
       CAST(5 + pmod(xxhash64(id, 'prix'), 19500) / 100 AS DECIMAL(7,2)) AS prix_catalogue
FROM range(1, 501);

-- Table clients
CREATE OR REPLACE TABLE dbxlab.m01.clients AS
SELECT id AS client_id,
       -- 20 % de clients PRO
       IF(pmod(xxhash64(id, 'segment'), 10) < 2, 'PRO', 'PART') AS segment,
       date_add(DATE'2023-01-01', CAST(pmod(xxhash64(id, 'inscription'), 1400) AS INT)) AS date_inscription
FROM range(1, 200001);

-- Table ventes
CREATE OR REPLACE TABLE dbxlab.m01.ventes AS
SELECT v.id, v.date_vente, v.client_id, v.produit_id, v.magasin_id, v.qte,
       p.prix_catalogue AS prix_unit, v.taux_remise, v.statut
FROM (
  SELECT id,
         -- dates du 2025-01-01 au 2026-10-31
         date_add(DATE'2025-01-01', CAST(pmod(xxhash64(id, 'date'), 669) AS INT)) AS date_vente,
         pmod(xxhash64(id, 'client'), 200000) + 1 AS client_id,
         CAST(pmod(xxhash64(id, 'produit'), 500) AS INT) + 1 AS produit_id,
         CAST(pmod(xxhash64(id, 'magasin'), 40) AS INT) + 1 AS magasin_id,
         -- quantité de 1 à 5
         CAST(pmod(xxhash64(id, 'qte'), 5) AS INT) + 1 AS qte,
         -- 70 % des ventes sans remise
         CAST(CASE WHEN pmod(xxhash64(id, 'remise'), 10) < 7 THEN 0
                   ELSE 0.05 * (pmod(xxhash64(id, 'taux'), 4) + 1) END AS DECIMAL(3,2)) AS taux_remise,
         CASE WHEN pmod(xxhash64(id, 'statut'), 100) < 92 THEN 'VALIDEE'
              WHEN pmod(xxhash64(id, 'statut'), 100) < 97 THEN 'RETOURNEE'
              ELSE 'ANNULEE' END AS statut
  -- 100 millions de lignes
  FROM range(100000000)
) v
JOIN dbxlab.m01.produits p ON v.produit_id = p.produit_id;

-- 5. Vérifier le contenu de la table ventes
SELECT COUNT(*) AS n, SUM(qte) AS qte, SUM(qte * prix_unit) AS brut,
       COUNT_IF(statut = 'VALIDEE') AS validees
FROM dbxlab.m01.ventes;
```

Résultat de la requête n°5 :

| n         | qte       | brut           | validees |
| --------- | --------- | -------------- | -------- |
| 100000000 | 300023861 | 30292916487.88 | 91997306 |

# Topologie et modèles de calcul

## Présentation



Le compte Databricks est le niveau le plus haut : il porte les identités, les workspaces, les metastores et la facturation. 
Sous le compte, le calcul se répartit en **trois plans** : ([documentation officielle](https://docs.databricks.com/aws/en/getting-started/high-level-architecture))
- le **plan de contrôle**, géré par Databricks, se trouve dans le compte Databricks
- le **plan de calcul serverless** se trouve aussi dans le compte Databricks, dans la même région que le workspace
- le **plan de calcul classique** se trouve dans le réseau virtuel du client, le VPC de son compte AWS .

Le lieu d'exécution détermine l'adresse IP de sortie, donc ce qu'un pare-feu laisse passer.

**Le serverless est devenu le défaut**  :
- Pour les notebooks, dès la première exécution, si aucune autre ressource n'a été choisie ([documentation officielle](https://docs.databricks.com/aws/en/compute/serverless/notebooks)). 
- Pour les jobs, l'interface sélectionne le serverless à la création, pour les tâches notebook, script Python, dbt, wheel et JAR ([documentation officielle](https://docs.databricks.com/aws/en/jobs/run-serverless-jobs)).

Ces jobs s'exécutent en mode *performance-optimized* par défaut, quel que soit l'outil de création : interface, API, bundles, Terraform ou SDK. 
Le champ `performance_target` règle ce mode (`PERFORMANCE_OPTIMIZED` ou `STANDARD`), et le run expose le mode réellement appliqué dans `effective_performance_target`. 


**Le calcul classique a lui aussi un défaut** :
- Le mode d'accès vaut `Auto` par défaut. 
- Databricks recommande le mode standard (multi-utilisateur, isolé par Lakeguard), sauf si une fonction nécessaire n'y est pas prise en charge. [`Auto` ne choisit pas toujours Standard](https://docs.databricks.com/aws/en/compute/configure) : "Auto defaults to Standard unless a machine learning runtime, a GPU instance type, or a Databricks Runtime lower than 14.3 is selected, in which case Dedicated is used". 
- [Depuis le 2026-11-09](https://docs.databricks.com/aws/en/release-notes/product/2026/november), c'est aussi le défaut du calcul de job créé dans l'interface, auparavant en `Dedicated` (les jobs existants ne changent pas).

**Cas d'usage** :
- **Description** : Une équipe data engineering migre trente notebooks d'un cluster classique partagé vers le serverless.
- **Avantages** : plus de cluster à dimensionner ni à démarrer, Photon d'office, et un coût qui suit l'usage réel.
- **Inconvénients**, découverts au premier passage : deux notebooks appellent `sparkContext.parallelize`, un troisième règle `spark.sql.autoBroadcastJoinThreshold`, et un calcul de marge divise par zéro sur les produits sans prix. Cette division renvoyait `NULL`, elle lève désormais une erreur.
- **Recommandations** : 
    - Un test préalable sur un calcul classique en mode standard, avec un Runtime 18, aurait révélé les appels RDD et la division par zéro, car ANSI y est aussi actif par défaut. Seul le réglage refusé n'apparaît qu'en serverless.
    - Les jobs nocturnes passent en mode standard : quelques minutes de démarrage en plus, mais moins de DBU.


## Points d'attention

**Le serverless retire des leviers.** Seules les API Spark Connect sont prises en charge. Le serverless ne propose donc ni API RDD, ni Spark UI (le profil de requête la remplace), ni init scripts, ni bibliothèques au niveau du calcul.

La plupart des configurations Spark sont refusées, et les notebooks n'acceptent ni Scala ni R. En streaming, `Trigger.ProcessingTime` et `Trigger.Continuous` sont refusés. Un run serverless est arrêté au bout de 7 jours, sans nouvelle tentative ([documentation officielle](https://docs.databricks.com/aws/en/compute/serverless/limitations)).

Côté réglages, seules six propriétés Spark se posent sur un notebook ou un job serverless ([documentation officielle](https://docs.databricks.com/aws/en/spark/conf)) :
- `spark.sql.shuffle.partitions` 
- `spark.sql.session.timeZone` 
- `spark.sql.ansi.enabled` (vrai par défaut) 
- `spark.sql.legacy.timeParserPolicy` 
- `spark.sql.files.maxPartitionBytes` 
- `spark.databricks.execution.timeout` (9 000 secondes par défaut en notebook ; aucun délai en job tant qu'il n'est pas posé)

**La migration a ses propres pièges.** Il faut un workspace Unity Catalog, et les charges qui dépendent de notebooks R ou Scala ne migrent pas. Surtout, ANSI est activé par défaut : un cast invalide, un dépassement d'entier ou une division par zéro, qui donnaient `NULL`, lèvent désormais une erreur. Databricks recommande les fonctions `try_*` plutôt que la désactivation d'ANSI.

L'agent de migration, Genie Migrate for Serverless, est en Beta, et il "does not verify your workload's output". Databricks recommande de tester d'abord sur un calcul classique en mode standard, Runtime 14.3 ou plus récent. Ce test révèle les dépendances au RDD et aux init scripts avant de quitter le classique ([documentation officielle](https://docs.databricks.com/aws/en/compute/serverless/migration)).

**Le mode performance-optimized coûte plus.** Ce mode par défaut privilégie le démarrage rapide. Un job nocturne sans heure de fin contrainte paie ce confort sans en profiter. Le mode standard ne se règle que si le job a au moins une tâche serverless ([documentation officielle](https://docs.databricks.com/aws/en/compute/serverless/performance-modes)).


## Lab

Les exemples de ce lab utilisent un **cluster classique du module**, `dbxlab-m01`, à nœud unique, arrêté après 10 minutes d'inactivité. Il sert aussi aux labs suivants (Photon, Spark Classic) et il est supprimé au nettoyage du module.

### Préparer le cluster

La clé du Runtime 18 LTS et les plus petits types d'instance x86 de la région se lisent avec la CLI.

Les versions du Runtime 18 et suivantes (hors ML, GPU, Photon, ARM et Beta) :
```bash
# 1. Lister les versions du Runtime 18 et suivantes (hors ML, GPU, Photon, ARM et Beta)
databricks clusters spark-versions -p dbxlab -o json \
  | jq -r '[.versions[] | select((.name | test("^(1[89]|[2-9][0-9])(\\.[0-9]+)?\\b")) and (.name | test("ML|GPU|Photon|aarch64|Beta") | not))]
    | sort_by(.key) | reverse[]
    | "\(.key)  \(.name)"'
```

Résultat de la commande n°1 :
```console
$ databricks clusters spark-versions -p dbxlab -o json \
>   | jq -r '[.versions[] | select((.name | test("^(1[89]|[2-9][0-9])(\\.[0-9]+)?\\b")) and (.name | test("ML|GPU|Photon|aarch64|Beta") | not))]
>     | sort_by(.key) | reverse[]
>     | "\(.key)  \(.name)"'
19.x-scala2.13  19 (includes Apache Spark 4.2.0, Scala 2.13)
18.x-scala2.13  18 LTS (Scala 2.13, Spark 4.1.0)
```

Les cinq plus petits types d'instance x86 non dépréciés :
```bash
# 2. Lister les 5 plus petits types d'instance x86 non dépréciés
databricks clusters list-node-types -p dbxlab -o json \
  | jq -r '[.node_types[] | select((.is_deprecated | not) and (.is_graviton | not))]
    | sort_by(.num_cores, .memory_mb)
    | .[0:5][]
    | "\(.category)  \(.node_type_id)  (\(.num_cores) vCPU, \(.memory_mb / 1024) Go RAM)"'
```

Résultat de la commande n°2 :
```console
$ databricks clusters list-node-types -p dbxlab -o json \
>   | jq -r '[.node_types[] | select((.is_deprecated | not) and (.is_graviton | not))]
>     | sort_by(.num_cores, .memory_mb)
>     | .[0:5][]
>     | "\(.category)  \(.node_type_id)  (\(.num_cores) vCPU, \(.memory_mb / 1024) Go RAM)"'
General Purpose  m4.large  (2 vCPU, 8 Go RAM)
General Purpose  m5.large  (2 vCPU, 8 Go RAM)
General Purpose  m5a.large  (2 vCPU, 8 Go RAM)
General Purpose  m5d.large  (2 vCPU, 8 Go RAM)
General Purpose  m5dn.large  (2 vCPU, 8 Go RAM)
```

Lecture du résultat :
- la clé `18.x-scala2.13` désigne le Runtime 18 LTS (Spark 4.1.0), qui sert à tout le module
- les cinq types ont la même taille (2 vCPU, 8 Go de RAM). Le Lab retient `m5d.large`

### Auto donne Standard, puis Dedicated avec un Runtime ML

**Démarche** : création d'un premier cluster en mode `Auto`, puis d'un second, identique mais avec un Runtime ML. Le second est supprimé aussitôt pour limiter les coûts. Le premier sert aux Labs suivants.

#### Premier cluster, en mode `Auto`

La configuration du cluster, sa création, puis la vérification de son identifiant :
```bash
# 3. Créer le fichier de configuration du premier cluster
#    - kind CLASSIC_PREVIEW : nécessaire pour is_single_node, use_ml_runtime et le mode d'accès AUTO
#    - data_security_mode AUTO : Databricks choisit le mode d'accès
#    - runtime_engine STANDARD : Photon désactivé pour l'instant (le Lab « La même requête, deux moteurs » compare)
#    - autotermination_minutes 10 : le cluster s'arrête après 10 minutes d'inactivité
#    - custom_tags : le calcul classique n'est pas couvert par l'usage policy, les tags se posent sur le cluster
cat > "dbxlab-m01.json" <<'EOF'
{
  "cluster_name": "dbxlab-m01",
  "spark_version": "18.x-scala2.13",
  "node_type_id": "m5d.large",
  "kind": "CLASSIC_PREVIEW",
  "is_single_node": true,
  "data_security_mode": "DATA_SECURITY_MODE_AUTO",
  "runtime_engine": "STANDARD",
  "autotermination_minutes": 10,
  "custom_tags": {"project": "dbxlab", "module": "m01"}
}
EOF

# 4. Créer le cluster (la CLI attend l'état RUNNING)
export DBX_CLUSTER_1_ID=$(databricks clusters create --json @"dbxlab-m01.json" -p dbxlab -o json | jq -r '.cluster_id')

# 5. Vérifier la variable
echo $DBX_CLUSTER_1_ID
```

Résultat de la commande n°5 :
```console
$ echo $DBX_CLUSTER_1_ID
1124-124656-qlfrajgt
```

Le mode d'accès résolu et la configuration du cluster :
```bash
# 6. Afficher le mode d'accès résolu et la configuration du cluster
databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json \
  | jq '{cluster_name, state, data_security_mode, runtime_engine, spark_version, use_ml_runtime}'
```

Résultat de la commande n°6 :
```console
$ databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json \
>   | jq '{cluster_name, state, data_security_mode, runtime_engine, spark_version, use_ml_runtime}'
{
  "cluster_name": "dbxlab-m01",
  "state": "RUNNING",
  "data_security_mode": "USER_ISOLATION",
  "runtime_engine": "STANDARD",
  "spark_version": "18.x-scala2.13",
  "use_ml_runtime": null
}
```

Lecture du résultat : `Auto` a choisi `USER_ISOLATION`, l'ancien nom d'API du mode Standard ([documentation du SDK](https://databricks-sdk-py.readthedocs.io/en/latest/dbdataclasses/compute.html)).

#### Second cluster, avec un Runtime ML

La configuration avec le Runtime ML, la création du second cluster, puis la vérification de son identifiant :
```bash
# 7. Créer le fichier de configuration du second cluster
#    use_ml_runtime true : même configuration avec le Runtime ML (champ réservé à kind CLASSIC_PREVIEW)
jq '.cluster_name = "dbxlab-m01-ml" | .use_ml_runtime = true' "dbxlab-m01.json" > "dbxlab-m01-ml.json"

# 8. Créer le second cluster
export DBX_CLUSTER_2_ID=$(databricks clusters create --json @"dbxlab-m01-ml.json" -p dbxlab -o json | jq -r '.cluster_id')

# 9. Vérifier la variable
echo $DBX_CLUSTER_2_ID
```

Résultat de la commande n°9 :
```console
$ echo $DBX_CLUSTER_2_ID
1124-125228-qr7or8jx
```

Le mode d'accès résolu, seul :
```bash
# 10. Afficher uniquement le mode d'accès résolu
databricks clusters get $DBX_CLUSTER_2_ID -p dbxlab -o json | jq '{cluster_name, data_security_mode}'
```

Résultat de la commande n°10 :
```console
$ databricks clusters get $DBX_CLUSTER_2_ID -p dbxlab -o json | jq '{cluster_name, data_security_mode}'
{
  "cluster_name": "dbxlab-m01-ml",
  "data_security_mode": "SINGLE_USER"
}
```

La configuration complète du second cluster :
```bash
# 11. Afficher la configuration du second cluster (attendu : SINGLE_USER, c'est-à-dire Dedicated)
databricks clusters get $DBX_CLUSTER_2_ID -p dbxlab -o json \
  | jq '{cluster_name, state, data_security_mode, runtime_engine, spark_version, use_ml_runtime}'
```

Résultat de la commande n°11 :
```console
$ databricks clusters get $DBX_CLUSTER_2_ID -p dbxlab -o json \
>   | jq '{cluster_name, state, data_security_mode, runtime_engine, spark_version, use_ml_runtime}'
{
  "cluster_name": "dbxlab-m01-ml",
  "state": "RUNNING",
  "data_security_mode": "SINGLE_USER",
  "runtime_engine": "STANDARD",
  "spark_version": "18.x-scala2.13",
  "use_ml_runtime": true
}
```

La suppression du second cluster et de sa variable :
```bash
# 12. Supprimer définitivement le second cluster
databricks clusters permanent-delete $DBX_CLUSTER_2_ID -p dbxlab

# 13. Supprimer la variable
unset DBX_CLUSTER_2_ID
```

Lecture du résultat :
- avec le Runtime ML, `Auto` choisit `SINGLE_USER`, l'ancien nom d'API du mode Dedicated, comme l'annonce la règle citée dans la Présentation
- `spark_version` reste `18.x-scala2.13` : c'est `use_ml_runtime` qui sélectionne la variante ML (la version effective est exposée dans `effective_spark_version`) ;
- la commande n°12 ne renvoie rien en cas de succès.

### Ce que le serverless refuse

**Démarche** : la même cellule Python est exécutée sur trois calculs
- un nouveau notebook sans calcul choisi, que la première exécution attache au serverless
- le cluster `dbxlab-m01` en mode Standard
- le même cluster en mode Dedicated

Le code Python :
```python
# 14. API RDD : refusée en serverless
try:
    print(spark.sparkContext.parallelize([1, 2, 3]).count())
except Exception as e:
    print(type(e).__name__, str(e)[:300])

# 15. Une des six propriétés Spark prises en charge
spark.conf.set("spark.sql.shuffle.partitions", "64")
print("shuffle.partitions =", spark.conf.get("spark.sql.shuffle.partitions"))

# 16. Un réglage courant sur cluster classique (refusé en serverless)
try:
    spark.conf.set("spark.sql.autoBroadcastJoinThreshold", "-1")
    print("autoBroadcastJoinThreshold =", spark.conf.get("spark.sql.autoBroadcastJoinThreshold"))
except Exception as e:
    print(type(e).__name__, str(e)[:300])

# 17. ANSI actif par défaut : une division par zéro lève une erreur au lieu de renvoyer NULL
try:
    spark.sql("SELECT 1 / 0 AS r").show()
except Exception as e:
    print(type(e).__name__, str(e)[:300])
```

Résultat sur le serverless :
```text
# 14.
PySparkAttributeError [JVM_ATTRIBUTE_NOT_SUPPORTED] Attribute `sparkContext` is not available on Standard access mode or Serverless compute because it requires direct access to the Spark driver JVM. Switch to Dedicated access mode to use it.

# 15.
shuffle.partitions = 64

# 16.
AnalysisException [CONFIG_NOT_AVAILABLE.WITHOUT_SUGGESTION] Configuration spark.sql.autoBroadcastJoinThreshold is not available.  SQLSTATE: 42K0I
	
# 17.
ArithmeticException [DIVIDE_BY_ZERO] Division by zero. Use `try_divide` to tolerate divisor being 0 and return NULL instead. If necessary set "spark.sql.ansi.enabled" to "false" to bypass this error. SQLSTATE: 22012
```

Résultat sur le cluster `dbxlab-m01` en mode Standard (Spark Connect, lui aussi) :
```text
# 14.
PySparkAttributeError [JVM_ATTRIBUTE_NOT_SUPPORTED] Attribute `sparkContext` is not available on Standard access mode or Serverless compute because it requires direct access to the Spark driver JVM. Switch to Dedicated access mode to use it.

# 15.
shuffle.partitions = 64

# 16.
autoBroadcastJoinThreshold = -1
	
# 17.
ArithmeticException [DIVIDE_BY_ZERO] Division by zero. Use `try_divide` to tolerate divisor being 0 and return NULL instead. If necessary set "spark.sql.ansi.enabled" to "false" to bypass this error. SQLSTATE: 22012
```

Résultat sur le cluster `dbxlab-m01` en mode Dedicated. Ce résultat a été obtenu après le passage du cluster en mode dédié, décrit dans le Lab « L'erreur qui arrive tard » :
```text
Execution en dedicated

# 14.
3

# 15.
shuffle.partitions = 64

# 16.
autoBroadcastJoinThreshold = -1
	
# 17.
ArithmeticException [DIVIDE_BY_ZERO] Division by zero. Use `try_divide` to tolerate divisor being 0 and return NULL instead. If necessary set "spark.sql.ansi.enabled" to "false" to bypass this error. SQLSTATE: 22012
```

Lecture des résultats :

| Test                                       | Serverless                              | Standard | Dedicated      |
| ------------------------------------------ | --------------------------------------- | -------- | -------------- |
| 14. API RDD                                | refusée (`JVM_ATTRIBUTE_NOT_SUPPORTED`) | refusée  | acceptée (`3`) |
| 15. `spark.sql.shuffle.partitions`         | accepté                                 | accepté  | accepté        |
| 16. `spark.sql.autoBroadcastJoinThreshold` | refusé (`CONFIG_NOT_AVAILABLE`)         | accepté  | accepté        |
| 17. `SELECT 1 / 0`                         | erreur `DIVIDE_BY_ZERO`                 | erreur   | erreur         |

L'API RDD sépare Spark Connect (serverless et Standard) de Spark Classic (Dedicated). Le réglage refusé est propre au serverless. La division par zéro échoue partout : ANSI est aussi actif par défaut sur le Runtime 18 du cluster. Le message d'erreur propose `try_divide`.

### Un job serverless créé sans préciser de mode

**Démarche** : création et exécution d'un job qui ne précise ni calcul ni paramètre `performance_target`.

La préparation du notebook, la création du job, puis la vérification de son identifiant :
```bash
# 18. Lire le nom de l'utilisateur courant
ME=$(databricks current-user me -p dbxlab -o json | jq -r .userName)

# 19. Créer localement le répertoire et le notebook de test
mkdir -p "m01" && printf '# Databricks notebook source\nprint(spark.range(1000).count())\n' > "m01/m01_job.py"

# 20. Créer le répertoire dbxlab dans le répertoire utilisateur du workspace
databricks workspace mkdirs "/Users/$ME/dbxlab" -p dbxlab

# 21. Importer le fichier "m01_job.py" dans le workspace
databricks workspace import "/Users/$ME/dbxlab/m01_job" --file "m01/m01_job.py" \
  --format SOURCE --language PYTHON --overwrite -p dbxlab

# 22. Créer le job à partir du notebook
#     - aucun calcul précisé : la tâche s'exécute en serverless
#     - aucun performance_target : le mode par défaut s'applique
JOB_ID=$(databricks jobs create -p dbxlab -o json --json "{
  \"name\": \"dbxlab-m01-defaut\",
  \"tags\": {\"project\": \"dbxlab\", \"module\": \"m01\"},
  \"tasks\": [{\"task_key\": \"t1\", \"notebook_task\": {\"notebook_path\": \"/Users/$ME/dbxlab/m01_job\"}}]
}" | jq -r '.job_id')

# 23. Vérifier la variable JOB_ID
echo $JOB_ID
```

Résultat de la commande n°23 :
```console
$ echo $JOB_ID
281367610646614
```

Le lancement du job et la vérification de l'identifiant du run :
```bash
# 24. Lancer le job et récupérer l'identifiant du run (la CLI attend la fin du run)
RUN_ID=$(databricks jobs run-now $JOB_ID -p dbxlab -o json | jq -r '.run_id')

# 25. Vérifier la variable RUN_ID
echo $RUN_ID
```

Résultat de la commande n°25 :
```console
$ echo $RUN_ID
513338654080011
```

Le mode de performance appliqué et l'état final du run :
```bash
# 26. Afficher le mode de performance appliqué et l'état final du run
databricks jobs get-run $RUN_ID -p dbxlab -o json | jq '{effective_performance_target, state: .state.result_state}'
```

Résultat de la commande n°26 :
```console
$ databricks jobs get-run $RUN_ID -p dbxlab -o json | jq '{effective_performance_target, state: .state.result_state}'
{
  "effective_performance_target": "PERFORMANCE_OPTIMIZED",
  "state": "SUCCESS"
}
```

Lecture du résultat : le run s'est exécuté en `PERFORMANCE_OPTIMIZED` sans qu'on le demande, ce qui confirme le mode par défaut. 
Pour un job sans contrainte d'heure de fin, comme un job nocturne, il faut poser `"performance_target": "STANDARD"` dans la définition du job.

# Réseau et chiffrement : ce que le tier Enterprise et l'accès AWS débloquent

## Présentation

Quatre fonctions protègent le réseau et les données du serverless. Le Lab ne peut en configurer aucune : trois exigent le tier Enterprise, la quatrième un rôle IAM. Elles sont décrites ici pour savoir ce qu'elles font, et ce que la plateforme doit avoir pour s'en servir.

| Fonction                                                                 | Utilité                                                                                                                     | Exigences                                                                                                                                                                       |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Network policies** (contrôle des sorties serverless)                   | en mode restreint, sorties limitées aux external locations Unity Catalog liées au workspace, aux FQDN et aux buckets listés | tier Enterprise ([documentation](https://docs.databricks.com/aws/en/security/network/serverless-network-security/manage-network-policies))                     |
| **Connectivité privée serverless** (Private Link sortant, règles du NCC) | points de terminaison privés vers les ressources AWS                                                                        | tier Enterprise ([documentation](https://docs.databricks.com/aws/en/security/network/concepts/privatelink-concepts))                   |
| **Customer-managed keys** (clés gérées par le client)                    | une clé KMS du client pour les services managés, le stockage du workspace et Unity Catalog                                  | tier Enterprise et une clé KMS ([documentation](https://docs.databricks.com/aws/en/security/keys/customer-managed-keys))                                                        |
| **Service credentials**                                                  | identifiant Unity Catalog vers un service AWS (Glue, Secrets Manager…), distinct de la storage credential                   | privilège `CREATE SERVICE CREDENTIAL` et un rôle IAM auto-assumé ([documentation](https://docs.databricks.com/aws/en/connect/unity-catalog/cloud-services/service-credentials)) |

**L'objet commun : le NCC.** Une *network connectivity configuration* (NCC) est un objet régional du compte qui gère les points de terminaison privés du serverless. 
Elle s'attache à un ou plusieurs workspaces de la même région, et ses règles s'appliquent à tous ([documentation officielle](https://docs.databricks.com/aws/en/security/network/serverless-network-security/)).

[Depuis le 2026-11-23](https://docs.databricks.com/aws/en/release-notes/product/2026/november), Les IP de sortie du serverless sont désormais publiées dans [`ip-ranges.json`](https://www.databricks.com/networking/v1/ip-ranges.json).

**Ce que tout tier peut faire : franchir un pare-feu de stockage.** Un notebook serverless ne peut pas lire un bucket S3 protégé par un pare-feu, car il s'exécute hors du VPC du client. [La documentation](https://docs.databricks.com/aws/en/security/network/serverless-network-security/serverless-firewall) propose deux solutions :
- pour un bucket de la même région, une condition `aws:VpceOrgPaths` dans la politique du bucket, avec l'OrgPath serverless de Databricks
- sinon, une allowlist des IP de sortie tirées de `ip-ranges.json`, dont la mise à jour doit être automatisée.

[Le calcul classique est concerné lui aussi](https://docs.databricks.com/aws/en/security/network/serverless-network-security/) : "Creating a resource firewall also affects connectivity from the classic compute plane".

## Points d'attention

**Le tier du workspace fixe la limite.** Même avec un administrateur AWS, un workspace Premium n'a ni network policy, ni Private Link serverless, ni clé gérée par le client.

**Le dry run a ses angles morts.** Les refus et les simulations de refus se lisent dans `system.access.outbound_network` (`access_type` = `DROP` ou `DRY_RUN_DENIAL`), avec un délai possible. Une policy accepte au plus 100 FQDN et 100 destinations de stockage. La plupart des changements se propagent en dix minutes. En revanche, changer le mode d'accès à internet ou le dry run demande de redémarrer le calcul, et peut prendre jusqu'à 24 heures pour les notebooks ([documentation officielle](https://docs.databricks.com/aws/en/security/network/serverless-network-security/manage-network-policies)).

**Une clé gérée par le client ne chiffre pas tout de la même façon.** Pour un workspace serverless, seule la clé des services managés est nécessaire, et elle couvre aussi le stockage du workspace. Le chiffrement des volumes EBS distants ne s'applique pas au serverless, dont les disques sont détruits à l'arrêt du calcul ([documentation officielle](https://docs.databricks.com/aws/en/security/keys/customer-managed-keys)).

# Moteurs et environnements d'exécution

## Présentation

**Le Runtime.** Le Runtime 18 LTS (Spark 4.1.0) est sorti le 2026-06-10 et reste supporté jusqu'au 2029-06-10. Le Runtime 19 (Spark 4.3.0), sorti le 2026-07-23, n'est pas LTS ([notes de version](https://docs.databricks.com/aws/en/release-notes/runtime/)). 

> [!Note]
> Les Labs du module affichent pourtant Spark 4.2.0 pour le Runtime 19  : la page des versions et la plateforme ne donnent pas le même numéro.

La règle de support est de trois ans après la GA pour une version LTS, et de six mois pour une version non LTS. La page limite toutefois la règle des six mois à « Databricks Runtime 18.x and earlier ». Jusqu'au Runtime 18, Databricks publiait des versions mineures (18.0, 18.1, 18.2…), ce n'est plus le cas à partir du 19 ([cycle de vie](https://docs.databricks.com/aws/en/release-notes/runtime/databricks-runtime-ver)).

Le serverless ne se choisit pas par numéro de Runtime : il a des versions d'environnement, et la version 6 est disponible depuis le 2026-09-03 ([documentation](https://docs.databricks.com/aws/en/release-notes/serverless/environment-version/)).

**Photon.** C'est le moteur vectorisé natif de Databricks. Il est toujours actif sur le serverless, les SQL warehouses et les pipelines serverless. Il est aussi **activé par défaut sur le calcul classique** (all-purpose, jobs et pipelines classiques). Avec les API Clusters et Jobs, il faut en revanche poser `runtime_engine = PHOTON` explicitement.

Photon ne prend en charge ni les UDF, ni les API RDD et Dataset, ni le streaming avec état. Une opération non prise en charge repasse sur Spark sans erreur. Pour savoir si Photon a servi ([documentation officielle](https://docs.databricks.com/aws/en/compute/photon)) :
- sur le calcul classique, ses opérateurs apparaissent en orange dans le DAG de la Spark UI
- sur un SQL warehouse ou en serverless, le profil de requête distingue les opérateurs Photon (en violet) des opérateurs standard (en gris)

**Spark Connect.** Le client construit des plans non résolus, et le serveur les analyse et les exécute à l'action ou à l'accès au schéma. 
Spark Connect est utilisé par : le serverless, Databricks Connect, le calcul en mode standard (Scala dès le Runtime 13.3, Python dès le Runtime 14.3), les pipelines Lakeflow configurés avec une version d'environnement.

Trois différences avec Spark Classic changent le comportement du code ([documentation officielle](https://docs.databricks.com/aws/en/spark/connect-vs-classic)) :
- une colonne inexistante n'échoue qu'à l'action ou à `df.columns`, et non plus à la transformation
- une vue temporaire est résolue par son nom à l'exécution, donc la remplacer change le DataFrame qui la lit
- une UDF Python est sérialisée à l'exécution, donc une variable capturée puis modifiée entre-temps change le résultat

**Les valeurs par défaut qui ont bougé.** Plusieurs défauts ont changé sans action de votre part :

| Défaut                                                                        | Depuis                                                                                                                        | Portée                                   |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Serverless "performance-optimized" dans l'interface                           | 2025-09-11 ([notes de septembre 2025](https://docs.databricks.com/aws/en/release-notes/product/2025/september))               | jobs et pipelines serverless             |
| Zstd au lieu de Snappy                                                        | 2025-10-21 ([notes d'octobre 2025](https://docs.databricks.com/aws/en/release-notes/product/2025/october))                    | nouvelles tables managées, Runtime 16.0+ |
| State store RocksDB, `input_file_name` retirée, listing complet d'Auto Loader | Runtime 17.3 LTS, 2025-10-22 ([notes du 17.3 LTS](https://docs.databricks.com/aws/en/release-notes/runtime/17.3lts))          | au changement de Runtime                 |
| File events activés                                                           | 2026-02-12 ([notes de février 2026](https://docs.databricks.com/aws/en/release-notes/product/2026/february))                  | nouvelles external locations             |
| Row tracking et Checkpoint V2                                                 | 2026-07-29, déploiement graduel ([notes de juillet 2026](https://docs.databricks.com/aws/en/release-notes/product/2026/july)) | tables managées Unity Catalog existantes |

Le changement de codec mérite une précision. Databricks écrit explicitement `delta.parquet.compression.codec = ZSTD` à la création d'une table Delta managée par Unity Catalog. Changer ce réglage ne réécrit pas les fichiers existants : c'est `OPTIMIZE … FULL` qui les recompresse ([documentation officielle](https://docs.databricks.com/aws/en/tables/table-properties)).

## Points d'attention

**Photon ne garantit rien seul.** Une requête de moins de 2 secondes n'en tire pas de gain, et le tarif en DBU diffère ([documentation officielle](https://docs.databricks.com/aws/en/compute/photon)). 
Plus sournois : une UDF Python dans une requête retire Photon de l'opération concernée, sans erreur. Le gain dépend donc de la charge.

**Spark Connect déplace les erreurs.** Prenons un pipeline qui validait son schéma par une transformation, en comptant sur une `AnalysisException` immédiate. 
En Spark Connect (serverless ou mode standard), cette validation ne vérifie plus rien : l'erreur arrive à l'écriture, après une partie du travail. La parade est d'appeler `df.columns` ou `df.schema` aux points de contrôle.

**Un défaut changé n'est pas un défaut neutre.** Zstd change le format sur disque. Row tracking et Checkpoint V2 modifient des tables **existantes**. Databricks ne les active qu'après une période d'observation qui confirme que tous les clients de la table les prennent en charge. 
Un moteur externe qui arrive ensuite doit donc savoir lire ces fonctions. C'est la famille de défauts la plus sournoise lorsque l'on souhaite exposer ses tables à d'autres moteurs.

## Lab

### Quelle version est réellement utilisée

**Démarche** : exécution de la même requête sur trois calculs : le warehouse `dbxlab-wh`, un notebook serverless et le cluster `dbxlab-m01`.

La requête SQL :
```sql
-- 1. Lire la version du Runtime (ou de Databricks SQL) et celle de Spark
--    current_version() : dbr_version est renseigné sur un Runtime, dbsql_version sur un SQL warehouse
--    version() : version d'Apache Spark
SELECT current_version() AS version,
       version()         AS spark;
```

Résultat de la requête n°1 sur le warehouse `dbxlab-wh` (extrait) :

| version                                            | spark |
| -------------------------------------------------- | ----- |
| {"dbr_version":null,"dbsql_version":"2026.46",...} | 4.2.0 |

Résultat de la requête n°1 sur un notebook serverless (extrait) :

| version                                                                     | spark |
| --------------------------------------------------------------------------- | ----- |
| {"dbr_version":"19.16.x-aarch64-photon-scala2.13","dbsql_version":null,...} | 4.2.0 |

Résultat de la requête n°1 sur le cluster `dbxlab-m01` (extrait) :

| version                                                   | spark |
| --------------------------------------------------------- | ----- |
| {"dbr_version":"18.x-scala2.13","dbsql_version":null,...} | 4.1.0 |

Résultat de la requête n°1 sur le cluster `dbxlab-m01`, avec Photon (extrait). Ce résultat a été obtenu après l'activation de Photon, décrite dans le Lab « La même requête, deux moteurs » :

| version                                                          | spark |
| ---------------------------------------------------------------- | ----- |
| {"dbr_version":"18.x-photon-scala2.13","dbsql_version":null,...} | 4.1.0 |

Lecture du résultat :
- Le cluster classique utilise la version choisie : Runtime 18 LTS et Spark 4.1.0. Activer Photon ajoute seulement `-photon` au nom du Runtime, et la version de Spark ne change pas.
- Le notebook serverless tourne sur une base Runtime 19 (`19.16.x`), avec Photon, sur des processeurs ARM (`aarch64`), et avec Spark 4.2.0. Rien de tout cela n'a été choisi.
- Le warehouse ne renvoie pas de version de Runtime (`dbr_version` à `null`). Il renvoie une version de Databricks SQL (`2026.46`) et exécute lui aussi Spark 4.2.0.
- Le même SQL tourne donc sur deux versions de Spark selon le calcul. Un test sur un cluster 18 LTS ne garantit pas le comportement en serverless ou sur un warehouse, qui ont déjà une version plus récente.

### La même requête, deux moteurs

**Démarche** : la même requête d'agrégation, avec deux jointures, est exécutée deux fois de suite dans un notebook attaché au cluster `dbxlab-m01`, d'abord sans Photon, puis avec Photon. Le temps de chaque exécution est affiché, puis le plan physique.

#### Première mesure, sans Photon

Le cluster a été créé avec `runtime_engine` à `STANDARD` (voir le Lab "Auto donne Standard, puis Dedicated avec un Runtime ML").

Le code Python à exécuter dans le notebook :
```python
import time

Q = """
SELECT m.region, p.categorie,
       SUM(v.qte * v.prix_unit * (1 - v.taux_remise)) AS ca_net,   -- chiffre d'affaires net
       COUNT(*) AS lignes
FROM dbxlab.m01.ventes v
JOIN dbxlab.m01.produits p ON v.produit_id = p.produit_id
JOIN dbxlab.m01.magasins m ON v.magasin_id = m.magasin_id
WHERE v.statut = 'VALIDEE'
GROUP BY m.region, p.categorie
"""

# Deux exécutions de la même requête, pour voir l'effet d'une seconde lecture
for run in (1, 2):
    t = time.time()
    spark.sql(Q).collect()
    print(f"run {run}: {time.time() - t:.1f} s")

# Plan physique de la requête
spark.sql("EXPLAIN FORMATTED " + Q).show(truncate=False)
```

Résultat de l'exécution sur le cluster `dbxlab-m01` sans Photon (extrait) :
```text
run 1: 237.8 s
run 2: 251.7 s
18.x-scala2.13
```

#### Seconde mesure, avec Photon

Avec l'API, Photon s'active en passant `runtime_engine` à `PHOTON`. Un cluster modifié pendant qu'il tourne redémarre. Un cluster arrêté reste arrêté, et la modification s'appliquera à son prochain démarrage.

La vérification de la variable `DBX_CLUSTER_1_ID` :
```bash
# 2. Vérifier la variable DBX_CLUSTER_1_ID
echo $DBX_CLUSTER_1_ID
```

Résultat de la commande n°2 :
```console
$ echo $DBX_CLUSTER_1_ID
1124-124656-qlfrajgt
```

Le passage du cluster à Photon, puis la vérification de son état et de son moteur :
```bash
# 3. Créer le fichier de configuration : même spécification, runtime_engine à PHOTON
#    (l'API exige que la valeur soit posée explicitement)
databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json \
  | jq '{cluster_id, cluster_name, spark_version, node_type_id, kind, is_single_node, data_security_mode,
         autotermination_minutes, custom_tags, runtime_engine: "PHOTON"}' > "dbxlab-m01-photon.json"

# 4. Mettre à jour le cluster (il redémarre, et la CLI attend l'état RUNNING)
databricks clusters edit --json @"dbxlab-m01-photon.json" -p dbxlab

# 5. Vérifier l'état du cluster et le moteur utilisé
databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json | jq '{state, runtime_engine}'
```

Résultat de la commande n°5 :
```console
$ databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json | jq '{state, runtime_engine}'
{
  "state": "RUNNING",
  "runtime_engine": "PHOTON"
}
```

Le redémarrage efface l'état du notebook. Il faut donc réexécuter la cellule qui importe `time` et définit `Q` avant de lancer le code suivant.

Le code Python à exécuter dans le notebook :
```python
# Même requête, même cluster, avec Photon
for run in (1, 2):
    t = time.time()
    spark.sql(Q).collect()
    print(f"run {run}: {time.time() - t:.1f} s")

# Les opérateurs Photon apparaissent dans le plan
spark.sql("EXPLAIN FORMATTED " + Q).show(truncate=False)
```

Résultat de l'exécution sur le cluster `dbxlab-m01` avec Photon :
```text
run 1: 88.2 s
run 2: 23.3 s
```

Plan physique avec Photon (extrait) :
```text
== Physical Plan ==
AdaptiveSparkPlan (22)
+- == Initial Plan ==
   PhotonResultStage (21)
   +- PhotonColumnarToRow (20)
      +- PhotonGroupingAgg (19)
         +- PhotonShuffleExchangeSource (18)
            +- PhotonShuffleMapStage (17)
               +- PhotonShuffleExchangeSink (16)
                  +- PhotonGroupingAgg (15)
                     +- PhotonProject (14)
                        +- PhotonBroadcastHashJoin Inner (13)
                           :- PhotonProject (8)
                           :  +- PhotonBroadcastHashJoin Inner (7)
                           :     :- PhotonProject (2)
                           :     :  +- PhotonScan parquet dbxlab.m01.ventes (1)
                           :     +- PhotonShuffleExchangeSource (6)
                           :        +- PhotonShuffleMapStage (5)
                           :           +- PhotonShuffleExchangeSink (4)
                           :              +- PhotonScan parquet dbxlab.m01.magasins (3)
                           +- PhotonShuffleExchangeSource (12)
                              +- PhotonShuffleMapStage (11)
                                 +- PhotonShuffleExchangeSink (10)
                                    +- PhotonScan parquet dbxlab.m01.produits (9)

...

== Photon Explanation ==
The query is fully supported by Photon.
== Optimizer Statistics (table names per statistics state) ==
  missing = 
  partial = 
  full    = magasins, produits, ventes
```

Lecture du résultat :
- Sans Photon, la seconde exécution n'est pas plus rapide que la première (251,7 s contre 237,8 s).
- Avec Photon, la première exécution prend 88,2 s, soit environ 2,7 fois moins que sans Photon, et la seconde 23,3 s, soit environ dix fois moins.
- Tous les opérateurs du plan sont préfixés par `Photon`, du `PhotonScan` des trois tables jusqu'au `PhotonResultStage`. La section `Photon Explanation` confirme : "The query is fully supported by Photon".
- Ces mesures ont été faites sur un cluster à nœud unique, avec deux exécutions seulement. Elles donnent seulement un ordre de grandeur.

### Photon qui se retire

**Démarche** : la même agrégation est exécutée, mais la remise est calculée par une UDF Python. Le code s'exécute dans le même notebook, sur le cluster avec Photon, et réutilise `Q` et `time`.

Le code Python à exécuter dans le notebook :
```python
from pyspark.sql.types import DoubleType

# UDF Python qui calcule le montant net
spark.udf.register("net_py", lambda q, p, r: float(q) * float(p) * (1 - float(r)), DoubleType())

# Même requête, avec l'UDF à la place de l'expression SQL
Q_UDF = Q.replace("SUM(v.qte * v.prix_unit * (1 - v.taux_remise))",
                  "SUM(net_py(v.qte, v.prix_unit, v.taux_remise))")

t = time.time()
spark.sql(Q_UDF).collect()
print(f"with UDF: {time.time() - t:.1f} s")

# Chercher dans le plan l'opérateur qui n'est plus Photon
spark.sql("EXPLAIN FORMATTED " + Q_UDF).show(truncate=False)
```

Résultat de l'exécution avec l'UDF :
```text
with UDF: 826.1 s
```

Plan physique avec l'UDF (extrait) :
```text
== Physical Plan ==
AdaptiveSparkPlan (22)
+- == Initial Plan ==
   HashAggregate (21)
   +- Exchange (20)
      +- HashAggregate (19)
         +- Project (18)
            +- BatchEvalPython (17)
               +- ColumnarToRow (16)
                  +- PhotonResultStage (15)
                     +- PhotonProject (14)
                        +- PhotonBroadcastHashJoin Inner (13)
                           :- PhotonProject (8)
                           :  +- PhotonBroadcastHashJoin Inner (7)
                           :     :- PhotonProject (2)
                           :     :  +- PhotonScan parquet dbxlab.m01.ventes (1)
                           :     +- PhotonShuffleExchangeSource (6)
                           :        +- PhotonShuffleMapStage (5)
                           :           +- PhotonShuffleExchangeSink (4)
                           :              +- PhotonScan parquet dbxlab.m01.magasins (3)
                           +- PhotonShuffleExchangeSource (12)
                              +- PhotonShuffleMapStage (11)
                                 +- PhotonShuffleExchangeSink (10)
                                    +- PhotonScan parquet dbxlab.m01.produits (9)

...

== Photon Explanation ==
Photon does not fully support the query because:
\t\tUnsupported node: BatchEvalPython [net_py(qte#864, prix_unit#865, taux_remise#866)#875], [pythonUDF0#919].

Reference node:
\tBatchEvalPython [net_py(qte#864, prix_unit#865, taux_remise#866)#875], [pythonUDF0#919]

== Optimizer Statistics (table names per statistics state) ==
  missing = 
  partial = 
  full    = magasins, produits, ventes
```

Lecture du résultat :
- La requête n'échoue pas, et aucun avertissement n'apparaît à l'exécution. Le retrait de Photon ne se voit que dans le plan : "Photon does not fully support the query", avec `BatchEvalPython` comme nœud non pris en charge.
- Photon ne se retire pas de toute la requête. La lecture des trois tables et les jointures restent dans Photon (`PhotonScan`, `PhotonBroadcastHashJoin`). Après l'UDF, l'agrégation et l'échange repassent sur Spark (`HashAggregate`, `Exchange`), après une conversion `ColumnarToRow`.
- L'exécution prend 826,1 s, contre 88,2 s pour la première exécution avec Photon et 237,8 s sans Photon. L'UDF rend donc la requête plus lente que sans Photon du tout.

### L'erreur qui arrive tard

**Démarche** : le cluster `dbxlab-m01` est en mode standard, donc en Spark Connect, comme le serverless. Pour observer Spark Classic, le cluster passe en mode dédié. Le fichier de configuration part de celui de l'étape précédente, donc Photon reste actif. Le même code est ensuite exécuté sur le cluster et sur un notebook serverless.

La vérification de la variable `DBX_CLUSTER_1_ID` :
```bash
# 6. Vérifier la variable DBX_CLUSTER_1_ID
echo $DBX_CLUSTER_1_ID
```

Résultat de la commande n°6 :
```console
$ echo $DBX_CLUSTER_1_ID
1124-124656-qlfrajgt
```

Le passage du cluster en mode dédié, puis la vérification de son état, de son moteur et de son mode d'accès :
```bash
# 7. Créer le fichier de configuration : mode dédié, attribué à l'utilisateur du Lab
#    (le mode dédié exécute Spark Classic)
jq --arg user "$DBXLAB_USER_MAIL" \
  '.data_security_mode = "DATA_SECURITY_MODE_DEDICATED" | .single_user_name = $user' \
  "dbxlab-m01-photon.json" > "dbxlab-m01-dedicated.json"

# 8. Mettre à jour le cluster (il redémarre, et la CLI attend l'état RUNNING)
databricks clusters edit --json @"dbxlab-m01-dedicated.json" -p dbxlab

# 9. Vérifier l'état du cluster, le moteur et le mode d'accès
databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json | jq '{state, runtime_engine, data_security_mode}'
```

Résultat de la commande n°9 :
```console
$ databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json | jq '{state, runtime_engine, data_security_mode}'
{
  "state": "RUNNING",
  "runtime_engine": "PHOTON",
  "data_security_mode": "SINGLE_USER"
}
```

Le code Python à exécuter dans le notebook :
```python
# 10. Une colonne inexistante : à quel moment l'erreur arrive-t-elle ?
try:
    df = spark.table("dbxlab.m01.ventes").select("colonne_absente")
    print("select: no error yet")
    # En Spark Connect, l'accès au schéma déclenche l'analyse
    df.columns
except Exception as e:
    print(type(e).__name__, str(e)[:200])

# 11. Une vue temporaire résolue par son nom à l'exécution
spark.range(3).createOrReplaceTempView("v_m01")
df = spark.table("v_m01")
# Remplacer la vue après avoir construit df
spark.range(10).createOrReplaceTempView("v_m01")
# Spark Connect : 10 ; Spark Classic : 3
print("count =", df.count())
```

Résultat de l'exécution sur le cluster `dbxlab-m01` (dédié, Spark Classic) :
```text
# 10.
AnalysisException [UNRESOLVED_COLUMN.WITH_SUGGESTION] A column, variable, or function parameter with name `colonne_absente` cannot be resolved. Did you mean one of the following? [`date_vente`, `client_id`, `prix_unit`...

# 11.
count = 3
```

Résultat de l'exécution sur un notebook serverless :
```text
# 10.
select: no error yet
AnalysisException [UNRESOLVED_COLUMN.WITH_SUGGESTION] A column, variable, or function parameter with name `colonne_absente` cannot be resolved. Did you mean one of the following? [`date_vente`, `client_id`, `prix_unit`

# 11.
count = 10
```

Lecture du résultat :
- Le cluster est bien passé en mode dédié : l'API renvoie `SINGLE_USER`, l'alias historique de `DATA_SECURITY_MODE_DEDICATED`.
- **Colonne inexistante** : en Spark Classic, l'erreur arrive dès le `select`. En serverless, le `select` passe ("select: no error yet") et l'erreur n'arrive qu'à `df.columns`.
- **Vue temporaire** : en Spark Classic, `df` garde la vue de 3 lignes qui existait à sa construction. En serverless, `df` lit la vue par son nom à l'exécution et compte les 10 lignes de la vue de remplacement.
- Le même code donne donc deux comportements selon le mode d'accès. Un code validé sur un cluster dédié doit être retesté avant de passer en serverless ou en mode standard.

### Zstd par défaut

**Démarche** : une table managée est créée sans préciser de codec, puis sa propriété de compression est lue. Le codec passe ensuite à Snappy, et l'historique de la table montre quand les fichiers sont réécrits.

La création de la table, sans préciser de codec, et la lecture de sa propriété de compression :
```sql
-- 12. Créer la table codec_demo sans préciser de codec
CREATE OR REPLACE TABLE dbxlab.m01.codec_demo AS SELECT * FROM dbxlab.m01.magasins;

-- 13. Lire la propriété delta.parquet.compression.codec (zstd attendu)
SHOW TBLPROPERTIES dbxlab.m01.codec_demo ('delta.parquet.compression.codec');
```

Résultat de la requête n°13 :

| key                             | value |
| ------------------------------- | ----- |
| delta.parquet.compression.codec | zstd  |

Le passage à Snappy, puis la lecture de l'historique :
```sql
-- 14. Passer le codec à SNAPPY
ALTER TABLE dbxlab.m01.codec_demo SET TBLPROPERTIES ('delta.parquet.compression.codec' = 'SNAPPY');

-- 15. Lire l'historique : SET TBLPROPERTIES seul ne réécrit aucun fichier
DESCRIBE HISTORY dbxlab.m01.codec_demo;
```

Résultat de la requête n°15 (extrait) :

| version | operation                         | operationParameters                                                                      | operationMetrics                                                                                                                          |
| ------- | --------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | SET TBLPROPERTIES                 | {"properties":"{\"delta.parquet.compression.codec\":\"SNAPPY\"}"}                        | {}                                                                                                                                        |
| 0       | CREATE OR REPLACE TABLE AS SELECT | {...,"isManaged":"true","properties":"{\"delta.parquet.compression.codec\":\"zstd\",...} | {"numFiles":"1","numRemovedFiles":"0","numRemovedBytes":"0","numDeletionVectorsRemoved":"0","numOutputRows":"40","numOutputBytes":"1567"} |

La réécriture des fichiers avec le nouveau codec :
```sql
-- 16. Réécrire les fichiers avec le nouveau codec
OPTIMIZE dbxlab.m01.codec_demo FULL;
```

Résultat de la requête n°16 (extrait) :

| path                                                                                 | metrics                                |
| ------------------------------------------------------------------------------------ | -------------------------------------- |
| .../26dfc7f6-9e40-4d85-9d12-fd52e180179e/tables/410690b9-52c3-4c8f-a5f3-e2be50fe72c8 | ...,"recompressionCodec":null, ...     |
| .../26dfc7f6-9e40-4d85-9d12-fd52e180179e/tables/410690b9-52c3-4c8f-a5f3-e2be50fe72c8 | ...,"recompressionCodec":"SNAPPY", ... |

L'historique après la réécriture :
```sql
-- 17. Relire l'historique après la réécriture
DESCRIBE HISTORY dbxlab.m01.codec_demo;
```

Résultat de la requête n°17 (extrait) :

| version | operation                         | operationParameters                                                                      | isolationLevel    | operationMetrics                                                                                                                                                                                                                     |
| ------- | --------------------------------- | ---------------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2       | RECOMPRESSION                     | {"predicate":"[]","batchId":"0"}                                                         | SnapshotIsolation | {"numRemovedFiles":"1","numRemovedBytes":"1567","p25FileSize":"2400","numDeletionVectorsRemoved":"0","minFileSize":"2400","p75FileSize":"2400","p50FileSize":"2400","numAddedBytes":"2400","numAddedFiles":"1","maxFileSize":"2400"} |
| 1       | SET TBLPROPERTIES                 | {"properties":"{\"delta.parquet.compression.codec\":\"SNAPPY\"}"}                        | WriteSerializable | {}                                                                                                                                                                                                                                   |
| 0       | CREATE OR REPLACE TABLE AS SELECT | {...,"isManaged":"true","properties":"{\"delta.parquet.compression.codec\":\"zstd\",...} | WriteSerializable | {"numFiles":"1","numRemovedFiles":"0","numRemovedBytes":"0","numDeletionVectorsRemoved":"0","numOutputRows":"40","numOutputBytes":"1567"}                                                                                            |

Lecture du résultat :
- La table, créée sans option, est en `zstd`. La propriété est écrite explicitement à la création : on la retrouve dans les `properties` de la version 0 de l'historique.
- Le passage à Snappy (version 1, `SET TBLPROPERTIES`) n'a aucune métrique : aucun fichier n'est réécrit, et les données existantes restent en Zstd.
- `OPTIMIZE … FULL` apparaît dans l'historique sous le nom `RECOMPRESSION` (version 2). Il remplace le seul fichier de 1 567 octets par un fichier de 2 400 octets.
- Le résultat de `OPTIMIZE … FULL` contient deux lignes pour le même chemin, avec `recompressionCodec` à `null` puis à `SNAPPY`, alors que l'historique n'en compte qu'une.

# Observabilité des coûts (FinOps)

## Présentation

Quatre tables système permettent de suivre les dépenses et l'activité de la plateforme.

**`system.billing.usage`** contient une ligne par consommation. Les colonnes utiles ici :
- `usage_quantity` et `sku_name` : la quantité consommée et le produit facturé ;
- `custom_tags` : les tags de la ressource, et ceux de l'usage policy ;
- `usage_metadata` : les objets concernés (`cluster_id`, `job_id`, `warehouse_id`, `usage_policy_id`…) ;
- `identity_metadata` : l'identité qui a lancé la charge (`run_as`) ;
- `billing_origin_product` : le produit à l'origine de la consommation (`JOBS`, `SQL`, `ALL_PURPOSE`…).

Les enregistrements arrivent en général sous **12 heures** ([documentation officielle](https://docs.databricks.com/aws/en/admin/system-tables/billing)).

**`system.billing.list_prices`** donne le prix de chaque SKU par période de validité (`price_start_time`, `price_end_time`). La colonne `pricing` contient les prix "at the published list price rate", et `pricing.default` un prix unique pour les estimations ([documentation officielle](https://docs.databricks.com/aws/en/admin/system-tables/pricing)). Les montants calculés dans ce module sont donc **au prix catalogue** : ils ne tiennent pas compte des remises ni des engagements qui s'appliquent à votre facture.

**`system.query.history`** couvre les SQL warehouses, les notebooks et jobs serverless, et les pipelines Lakeflow (serverless ou classiques). Elle contient notamment `executed_by`, `total_duration_ms`, `query_source`, `query_tags` et `compute.warehouse_id`, renseigné seulement pour un warehouse. Les enregistrements arrivent en général sous **une heure**. La colonne `statement_text` renvoie `<REDACTED>` par défaut : seuls les admins du compte et les membres du groupe `databricks_pii_access` lisent le texte complet ([documentation officielle](https://docs.databricks.com/aws/en/admin/system-tables/query-history)).

**`system.access.audit`** journalise les actions, par exemple celles d'Unity Catalog (`service_name = 'unityCatalog'`, `action_name`, `request_params`, `user_identity.email`) ([documentation officielle](https://docs.databricks.com/aws/en/admin/system-tables/audit-logs)).

**L'usage policy** (serverless usage policy) pose ses tags sur les enregistrements de facturation de l'activité serverless des utilisateurs qui lui sont affectés. Cela concerne les notebooks, les jobs, les pipelines Lakeflow, les apps, les model serving endpoints et les projets Lakebase Autoscaling. Elle ne s'applique pas au calcul classique ([documentation officielle](https://docs.databricks.com/aws/en/admin/usage/budget-policies)).

## Points d'attention

**Le délai est la première leçon.** Il faut compter environ 12 heures pour la facturation et une heure pour l'historique des requêtes, et davantage pour un workspace récent. Un Lab FinOps se rejoue donc le lendemain des Labs qu'il mesure.

**Une imputation par tags ne vaut que si tout est tagué.** L'usage policy ne couvre ni le SQL warehouse ni le calcul classique : dans ce parcours, ils sont tagués à la main. Une ressource oubliée sort de la ventilation par module, mais elle reste dans la facture. 
Un utilisateur affecté à plusieurs policies doit en choisir une à chaque création. S'il ne choisit pas, la première par ordre alphabétique s'applique.

**Le warehouse partagé brouille l'imputation.** Les tags d'un warehouse s'appliquent à toutes ses requêtes. Pour une imputation fine, il faut un warehouse par usage à suivre. On peut aussi répartir son coût à partir de `system.query.history` (durée, `query_tags`), mais le résultat reste une estimation.

**Un budget se limite à alerter.** Une alerte peut arriver jusqu'à 24 heures après la dépense. La seule exception est le budget sur Unity Gateway (pay-per-token, `ai_query` en batch, modèles externes) : son option `Block usage` bloque les nouvelles requêtes une fois le seuil atteint ([documentation officielle](https://docs.databricks.com/aws/en/admin/account-settings/budgets)). Le reste de l'outillage FinOps analyse ce qui s'est passé, sans rien empêcher.

## Lab

### Ce qu'a coûté le module, au prix catalogue

**Démarche** : la consommation taguée `project=dbxlab` est valorisée au prix catalogue, par jour, module et produit. Ce Lab se lance au moins un jour après les autres, car la facturation arrive en général sous 12 heures. La jointure avec `list_prices` se fait sur le SKU, le cloud, l'unité et la période de validité du prix.

La requête SQL :
```sql
-- 1. Coût au prix catalogue par jour, module et produit, sur les quatre derniers jours
SELECT coalesce(u.custom_tags['project'], '(sans tag project)') AS project,
       u.usage_date,
       -- la dépense sans tag module reste visible
       coalesce(u.custom_tags['module'], '(sans tag module)') AS module,
       u.billing_origin_product,
       u.sku_name,
       u.usage_metadata.cluster_id   AS cluster_id,
       u.usage_metadata.warehouse_id AS warehouse_id,
       round(sum(u.usage_quantity), 3)                         AS quantite,
       any_value(u.usage_unit)                                 AS unite,
       round(sum(u.usage_quantity * p.pricing.default), 2)     AS montant_catalogue,
       any_value(p.currency_code)                              AS devise,
       to_json(u.custom_tags)                                  AS custom_tags
FROM system.billing.usage u
LEFT JOIN system.billing.list_prices p
  ON  u.sku_name   = p.sku_name
  AND u.cloud      = p.cloud
  AND u.usage_unit = p.usage_unit
  -- prix en vigueur au moment de la consommation
  AND u.usage_end_time >= p.price_start_time
  AND (p.price_end_time IS NULL OR u.usage_end_time < p.price_end_time)
WHERE u.usage_date >= current_date() - INTERVAL 3 DAYS
  AND u.custom_tags['project'] = 'dbxlab'
GROUP BY ALL
ORDER BY u.usage_date DESC, montant_catalogue DESC;
```

Résultat de la requête n°1, exécutée à la fin de l'ensemble des modules :

| project | usage_date | module            | billing_origin_product  | sku_name                                              | cluster_id               | warehouse_id     | quantite | unite | montant_catalogue | devise | custom_tags                                                                                                                                                                                                                                                                           |
| ------- | ---------- | ----------------- | ----------------------- | ----------------------------------------------------- | ------------------------ | ---------------- | -------- | ----- | ----------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| dbxlab  | 2026-11-28 | (sans tag module) | INTERACTIVE             | PREMIUM_ALL_PURPOSE_SERVERLESS_COMPUTE_EUROPE_IRELAND | null                     | null             | 0.934    | DBU   | 0.74              | USD    | {"project":"dbxlab"}                                                                                                                                                                                                                                                                  |
| dbxlab  | 2026-11-27 | m06               | SQL                     | PREMIUM_SERVERLESS_SQL_COMPUTE_EUROPE_IRELAND         | null                     | a72d89bf1d8475d0 | 5.090    | DBU   | 4.63              | USD    | {"module":"m06","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-27 | m05               | SQL                     | PREMIUM_SERVERLESS_SQL_COMPUTE_EUROPE_IRELAND         | null                     | a72d89bf1d8475d0 | 3.429    | DBU   | 3.12              | USD    | {"module":"m05","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-27 | (sans tag module) | INTERACTIVE             | PREMIUM_ALL_PURPOSE_SERVERLESS_COMPUTE_EUROPE_IRELAND | null                     | null             | 2.201    | DBU   | 1.74              | USD    | {"project":"dbxlab"}                                                                                                                                                                                                                                                                  |
| dbxlab  | 2026-11-27 | (sans tag module) | APPS                    | PREMIUM_ALL_PURPOSE_SERVERLESS_COMPUTE_EUROPE_IRELAND | null                     | null             | 0.068    | DBU   | 0.05              | USD    | {"project":"dbxlab"}                                                                                                                                                                                                                                                                  |
| dbxlab  | 2026-11-27 | m06               | AI_FUNCTIONS            | PREMIUM_SERVERLESS_REAL_TIME_INFERENCE_EUROPE_IRELAND | 1127-142204-mlo0xm42-v2n | a72d89bf1d8475d0 | 0.059    | DBU   | 0.00              | USD    | {"module":"m06","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-27 | m06               | MODEL_SERVING           | PREMIUM_GEMINI_MODEL_SERVING                          | 1127-142204-mlo0xm42-v2n | a72d89bf1d8475d0 | 0.002    | DBU   | 0.00              | USD    | {"module":"m06","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-26 | m04               | SQL                     | PREMIUM_SERVERLESS_SQL_COMPUTE_EUROPE_IRELAND         | null                     | a72d89bf1d8475d0 | 16.834   | DBU   | 15.32             | USD    | {"module":"m04","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-26 | m05               | SQL                     | PREMIUM_SERVERLESS_SQL_COMPUTE_EUROPE_IRELAND         | null                     | a72d89bf1d8475d0 | 4.977    | DBU   | 4.53              | USD    | {"module":"m05","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-26 | (sans tag module) | DATA_QUALITY_MONITORING | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND        | null                     | null             | 0.277    | DBU   | 0.11              | USD    | {"DatabricksScgwWorkloadType":"Jobs","LakehouseMonitoring":"true","LakehouseMonitoringMetastoreId":"f1111111-xxxx-xxxx-xxxx-111111111111","LakehouseMonitoringTableId":"18d0d6a0-c94c-4186-a964-d41a0b7def47","LakehouseMonitoringWorkspaceId":"9999999999999999","project":"dbxlab"} |
| dbxlab  | 2026-11-26 | m04               | JOBS                    | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND        | null                     | null             | 0.142    | DBU   | 0.06              | USD    | {"DatabricksScgwWorkloadType":"Jobs","module":"m04","project":"dbxlab"}                                                                                                                                                                                                               |
| dbxlab  | 2026-11-25 | m02               | SQL                     | PREMIUM_SERVERLESS_SQL_COMPUTE_EUROPE_IRELAND         | null                     | a72d89bf1d8475d0 | 4.084    | DBU   | 3.72              | USD    | {"module":"m02","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-25 | (sans tag module) | INTERACTIVE             | PREMIUM_ALL_PURPOSE_SERVERLESS_COMPUTE_EUROPE_IRELAND | null                     | null             | 2.410    | DBU   | 1.90              | USD    | {"project":"dbxlab"}                                                                                                                                                                                                                                                                  |
| dbxlab  | 2026-11-25 | (sans tag module) | DLT                     | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND        | null                     | null             | 3.453    | DBU   | 1.35              | USD    | {"project":"dbxlab"}                                                                                                                                                                                                                                                                  |
| dbxlab  | 2026-11-25 | m02               | SQL                     | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND        | null                     | null             | 0.280    | DBU   | 0.11              | USD    | {"module":"m02","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-25 | m03               | ALL_PURPOSE             | PREMIUM_ALL_PURPOSE_COMPUTE                           | 1125-175542-bcfmearx     | null             | 0.091    | DBU   | 0.05              | USD    | {"module":"m03","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-25 | m03               | ALL_PURPOSE             | PREMIUM_ALL_PURPOSE_COMPUTE                           | 1125-173842-85mv9q8d     | null             | 0.070    | DBU   | 0.04              | USD    | {"module":"m03","project":"dbxlab"}                                                                                                                                                                                                                                                   |
| dbxlab  | 2026-11-25 | (sans tag module) | JOBS                    | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND        | null                     | null             | 0.056    | DBU   | 0.02              | USD    | {"DatabricksScgwWorkloadType":"Jobs","project":"dbxlab"}                                                                                                                                                                                                                              |
| dbxlab  | 2026-11-25 | m03               | JOBS                    | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND        | null                     | null             | 0.002    | DBU   | 0.00              | USD    | {"DatabricksScgwWorkloadType":"Jobs","module":"m03","project":"dbxlab"}                                                                                                                                                                                                               |

Lecture du résultat :
- La fenêtre de quatre jours couvre du 2026-11-25 au 2026-11-28, donc les modules n°02 à n°06. Les Labs du module n°01, plus anciens (2026-11-22), n'y figurent pas. 
- Sur ces quatre jours, la dépense atteint 37,49 USD au prix catalogue. Le warehouse `dbxlab-wh` (`a72d89bf1d8475d0`) en représente 31,32 USD, soit 84 %.
- Le même warehouse apparaît sous `m02`, `m04`, `m05` et `m06`, car ses tags sont modifiés au début de chaque module (`databricks warehouses edit`). La ventilation dépend donc du moment où le tag change.
- Les lignes « (sans tag module) », soit 5,91 USD, viennent du serverless couvert par l'usage policy : notebooks (`INTERACTIVE`), pipelines (`DLT`), apps (`APPS`), monitoring de la qualité (`DATA_QUALITY_MONITORING`) et une partie des jobs. La policy pose `project=dbxlab`, mais pas de tag `module` : ces dépenses sont rattachées au parcours, pas à un module.

### Qui a lancé quoi, sur quel calcul

**Démarche** : lecture des requêtes de l'utilisateur courant sur les deux derniers jours, triées de la plus longue à la plus courte. La requête est lancée avec un compte admin du compte, ce qui permet de voir le texte des requêtes.

La requête SQL :
```sql
-- 2. Les 20 requêtes les plus longues de l'utilisateur courant sur deux jours
SELECT start_time,
       compute.warehouse_id                  AS warehouse_id,
       query_source,
       round(total_duration_ms / 1000, 1)    AS duree_s,
       -- <REDACTED> sauf pour un admin du compte ou un membre de databricks_pii_access
       left(statement_text, 80)              AS debut_requete,
       query_tags
FROM system.query.history
WHERE executed_by = current_user()
  AND start_time >= current_timestamp() - INTERVAL 2 DAYS
ORDER BY total_duration_ms DESC
LIMIT 20;
```

Résultat de la requête n°2 (extrait) :

| start_time               | warehouse_id     | query_source                                                                                                                                                                                                 | duree_s | debut_requete                                                                       | query_tags |
| ------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- | ----------------------------------------------------------------------------------- | ---------- |
| 2026-11-23T11:03:10.569Z | null             | {...,"notebook_id":"8176617944992","sql_query_id":null,...}                                                                                                                                                  | 5606.4  | q = (spark.readStream.format("cloudFiles").option("cloudFiles.format", "j | null       |
| 2026-11-23T10:54:43.265Z | null             | {...,"notebook_id":null,"sql_query_id":null,...,"pipeline_info":{"pipeline_id":"6c65a355-e115-4315-847a-5aecff53278b","update_id":"7b69538f-4239-46f1-9464-2bf728353450"}}                                   | 49.7    | REFRESH STREAMING TABLE dbxlab.m03.xref_p59 /* FLOW dbxlab.m03.dbxlab_m03_xref_p    | null       |
| 2026-11-23T14:31:07.419Z | a72d89bf1d8475d0 | {...,"notebook_id":null,"sql_query_id":"17835b14-0193-4250-9af4-00bb6d641397",...}                                                                                                                           | 41.4    | REFRESH STREAMING TABLE dbxlab.m03.orders_st                                        | null       |
| 2026-11-23T11:14:07.974Z | null             | {...,"notebook_id":"8176617944992","sql_query_id":null,...}                                                                                                                                                  | 22      | q = (spark.readStream.format("cloudFiles").option("cloudFiles.format", "j | null       |
| 2026-11-23T14:31:28.514Z | null             | {...,"notebook_id":null,"sql_query_id":"17835b14-0193-4250-9af4-00bb6d641397",...,"pipeline_info":{"pipeline_id":"fed26535-9958-4aea-ab5a-6c7fff59581a","update_id":"71a7861b-51fe-4e3f-a26f-bd0258a4a3dc"}} | 16.7    | REFRESH STREAMING TABLE dbxlab.m03.orders_st                                        | null       |
| 2026-11-23T14:56:25.663Z | null             | {...,"notebook_id":"8176617944992","sql_query_id":null,...}                                                                                                                                                  | 14.7    | display(inputDF, realTime="5 minutes", outputMode="update")                         | null       |
| 2026-11-23T14:09:29.975Z | null             | {...,"notebook_id":null,"sql_query_id":null,...,"pipeline_info":{"pipeline_id":"f0bfb00c-6b63-4f4c-9ab9-2e9fe6cd5cf9","update_id":"2fe8d77d-f818-4cd0-8334-81787e729bbb"}}                                   | 14.5    | REFRESH STREAMING TABLE dbxlab.m03.customers_scd2 /* FLOW dbxlab.m03.apply_cdc_2    | null       |
| 2026-11-23T08:56:27.577Z | a72d89bf1d8475d0 | {...,"notebook_id":null,"sql_query_id":"17835b14-0193-4250-9af4-00bb6d641397",...}                                                                                                                           | 13.9    | CREATE TABLE dbxlab.m02.ventes_dv TBLPROPERTIES ('delta.enableDeletionVectors' = | null       |
| 2026-11-23T11:20:37.140Z | a72d89bf1d8475d0 | {...,"notebook_id":null,"sql_query_id":"17835b14-0193-4250-9af4-00bb6d641397",...}                                                                                                                           | 12.4    | SELECT * FROM read_files('/Volumes/dbxlab/m03/landing/xml/', format => 'xml', ro    | null       |
| 2026-11-23T14:09:34.118Z | null             | {...,"notebook_id":null,"sql_query_id":null,...,"pipeline_info":{"pipeline_id":"f0bfb00c-6b63-4f4c-9ab9-2e9fe6cd5cf9","update_id":"2fe8d77d-f818-4cd0-8334-81787e729bbb"}}                                   | 11.6    | REFRESH STREAMING TABLE dbxlab.m03.customers_scd1 /* FLOW dbxlab.m03.apply_cdc_1    | null       |
| 2026-11-23T15:26:36.529Z | a72d89bf1d8475d0 | {...,"notebook_id":null,"sql_query_id":"17835b14-0193-4250-9af4-00bb6d641397",...}                                                                                                                           | 8.9     | INSERT INTO dbxlab.m03.orders_xml (id, amount) VALUES (4, 9)                        | null       |
| 2026-11-24T09:44:02.788Z | a72d89bf1d8475d0 | {...,"notebook_id":null,"sql_query_id":"17835b14-0193-4250-9af4-00bb6d641397",...}                                                                                                                           | 8.4     | SELECT coalesce(custom_tags['project'], '(sans tag project)') AS project,       | null       |
| 2026-11-23T14:28:43.932Z | null             | {...,"notebook_id":null,"sql_query_id":"17835b14-0193-4250-9af4-00bb6d641397",...,"pipeline_info":{"pipeline_id":"fed26535-9958-4aea-ab5a-6c7fff59581a","update_id":"37d93d66-db2a-46fb-b3d0-cf887e5dc5c8"}} | 8.2     | REFRESH STREAMING TABLE dbxlab.m03.orders_st                                        | null       |
| 2026-11-23T08:57:40.678Z | a72d89bf1d8475d0 | {...,"notebook_id":null,"sql_query_id":"81ed25d4-83e7-4942-8246-b8a9e3a47344",...}                                                                                                                           | 8       | SELECT u.usage_date, coalesce(u.custom_tags['module'], '(sans tag module) | null       |

Lecture du résultat :
- La fenêtre de deux jours couvre les 2026-11-23 et 2026-11-24 : les requêtes listées viennent surtout des modules n°02 et n°03.
- Trois origines apparaissent. Les notebooks serverless ont un `notebook_id` et pas de `warehouse_id`. Les pipelines Lakeflow ont un `pipeline_info`. Les requêtes du warehouse ont un `warehouse_id` à `a72d89bf1d8475d0`.
- Les cellules Python des notebooks serverless sont aussi tracées, avec leur code dans `statement_text` (`q = (spark.readStream…`).
- La requête la plus longue (5 606,4 s, soit plus d'une heure et demie) est une lecture en streaming Auto Loader dans un notebook : une requête de streaming compte comme une seule instruction, qui dure tant que le flux tourne.
- Un `REFRESH STREAMING TABLE` lancé depuis l'éditeur SQL apparaît deux fois : sur le warehouse (`orders_st`, 41,4 s), puis dans le pipeline qui l'exécute (16,7 s, avec `pipeline_info`).

### Retrouver ses propres traces

**Démarche** : lecture des dix dernières actions Unity Catalog de l'utilisateur courant qui concernent un objet `dbxlab`, sur sept jours. La requête ne présuppose aucun nom d'action : elle montre ceux que la plateforme enregistre.

La requête SQL :
```sql
-- 3. Les dix dernières actions Unity Catalog de l'utilisateur courant sur des objets dbxlab
SELECT event_time, action_name,
       request_params,
       response.status_code AS statut
FROM system.access.audit
WHERE user_identity.email = current_user()
  AND service_name = 'unityCatalog'
  AND event_date >= current_date() - INTERVAL 7 DAYS
  AND to_json(request_params) LIKE '%dbxlab%'
ORDER BY event_time DESC
LIMIT 10;
```

Résultat de la requête n°3 :

| event_time               | action_name           | request_params                                                                                                                                                                                                                                                 | statut |
| ------------------------ | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 2026-11-22T09:55:56.338Z | authzEval             | {"actions":"{\"dbxlab.m01.ventes\":{\"action_name\":\"GetTableMetadataExcludingBrowseOnSchema\",\"arguments\":{\"table\":{\"name\":\"dbxlab.m01.ventes\"}}}}","workspace_id":"9999999999999999","metastore_id":"f1111111-xxxx-xxxx-xxxx-111111111111"}         | 200    |
| 2026-11-22T09:55:56.316Z | authzEval             | {"actions":"{\"dbxlab.m01.codec_demo\":{\"action_name\":\"GetTableMetadataExcludingBrowseOnSchema\",\"arguments\":{\"table\":{\"name\":\"dbxlab.m01.codec_demo\"}}}}","workspace_id":"9999999999999999","metastore_id":"f1111111-xxxx-xxxx-xxxx-111111111111"} | 200    |
| 2026-11-22T09:55:56.313Z | authzEval             | {"actions":"{\"dbxlab.m01.magasins\":{\"action_name\":\"GetTableMetadataExcludingBrowseOnSchema\",\"arguments\":{\"table\":{\"name\":\"dbxlab.m01.magasins\"}}}}","workspace_id":"9999999999999999","metastore_id":"f1111111-xxxx-xxxx-xxxx-111111111111"}     | 200    |
| 2026-11-22T09:55:56.313Z | authzEval             | {"actions":"{\"dbxlab.m01.codec_demo\":{\"action_name\":\"GetTableMetadataExcludingBrowseOnSchema\",\"arguments\":{\"table\":{\"name\":\"dbxlab.m01.codec_demo\"}}}}","workspace_id":"9999999999999999","metastore_id":"f1111111-xxxx-xxxx-xxxx-111111111111"} | 200    |
| 2026-11-22T09:55:56.297Z | authzEval             | {"actions":"{\"dbxlab.m01.magasins\":{\"action_name\":\"GetTableMetadataExcludingBrowseOnSchema\",\"arguments\":{\"table\":{\"name\":\"dbxlab.m01.magasins\"}}}}","workspace_id":"9999999999999999","metastore_id":"f1111111-xxxx-xxxx-xxxx-111111111111"}     | 200    |
| 2026-11-22T09:55:56.294Z | getTable              | {"full_name_arg":"dbxlab.m01.magasins","include_browse":"true","workspace_id":"9999999999999999","metastore_id":"f1111111-xxxx-xxxx-xxxx-111111111111"}                                                                                                        | 200    |
| 2026-11-22T09:55:56.279Z | getTable              | {"full_name_arg":"dbxlab.m01.codec_demo","include_browse":"true","workspace_id":"9999999999999999","metastore_id":"f1111111-xxxx-xxxx-xxxx-111111111111"}                                                                                                      | 200    |
| 2026-11-22T09:55:08.986Z | listAgentServices     | {"parent":"schemas/dbxlab.m01"}                                                                                                                                                                                                                                | 200    |
| 2026-11-22T09:55:08.975Z | listSecrets           | {"catalog_name":"dbxlab","schema_name":"m01","page_size":"20"}                                                                                                                                                                                                 | 200    |
| 2026-11-22T09:55:08.970Z | listSoftwareArtifacts | {"parent":"schemas/dbxlab.m01"}                                                                                                                                                                                                                                | 200    |

Lecture du résultat :
- Les dix événements datent du 2026-11-22 et tiennent en moins d'une minute. Ce sont uniquement des lectures : `getTable`, `authzEval` (évaluation des droits avant la lecture des métadonnées) et des listes sur le schéma `dbxlab.m01` (`listAgentServices`, `listSecrets`, `listSoftwareArtifacts`).
- Une simple lecture de table produit plusieurs événements : un `getTable`, puis un ou plusieurs `authzEval`. Avec `LIMIT 10`, les créations des modules précédents, comme celle du catalogue `dbxlab`, sont noyées sous les lectures.
- Pour retrouver une création, il faut donc filtrer sur `action_name`, par exemple `createCatalog` pour la création d'un catalogue.

# Nettoyage du module

Le nettoyage supprime ce que le module a créé : le schéma `dbxlab.m01`, le cluster, le job, le notebook du workspace et les fichiers locaux. 
Le warehouse `dbxlab-wh` est seulement arrêté, car il sert à tout le parcours.

La requête SQL, à exécuter en premier sur le warehouse `dbxlab-wh` :
```sql
-- 1. Supprimer le schéma m01 et toutes ses tables
DROP SCHEMA IF EXISTS dbxlab.m01 CASCADE;
```

Les commandes :
```bash
# 2. Supprimer définitivement les clusters du module (noms commençant par dbxlab-m01)
databricks clusters list -o json -p dbxlab \
  | jq -r '.[] | select(.cluster_name // "" | startswith("dbxlab-m01")) | .cluster_id' \
  | while read -r id; do databricks clusters permanent-delete "$id" -p dbxlab; done

# 3. Supprimer les jobs du module
databricks jobs list -o json -p dbxlab \
  | jq -r '.[] | select(.settings.name | startswith("dbxlab-m01")) | .job_id' \
  | while read -r id; do databricks jobs delete "$id" -p dbxlab; done

# 4. Lire le nom de l'utilisateur courant
ME=$(databricks current-user me -p dbxlab -o json | jq -r .userName)

# 5. Supprimer le répertoire dbxlab du workspace, notebook du job compris
databricks workspace delete "/Users/$ME/dbxlab" --recursive -p dbxlab

# 6. Récupérer l'identifiant du SQL warehouse
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 7. Arrêter le SQL warehouse (il est conservé pour les modules suivants)
databricks warehouses stop "$WH_ID" -p dbxlab

# 8. Supprimer les fichiers et le répertoire locaux du module
rm -f dbxlab-m01.json dbxlab-m01-ml.json dbxlab-m01-photon.json dbxlab-m01-dedicated.json
rm -rf m01

# 9. Supprimer les variables d'environnement du module
unset DBX_CLUSTER_1_ID DBX_CLUSTER_2_ID JOB_ID RUN_ID ME WH_ID
```

# Synthèse

## Ce que nous avons fait

Dans ce module, nous avons :
- créé un cluster classique en mode d'accès `Auto`, qui a choisi Standard avec le Runtime 18 LTS, puis Dedicated (`SINGLE_USER`) avec un Runtime ML
- exécuté la même cellule sur le serverless, en mode Standard et en mode Dedicated : l'API RDD n'est acceptée qu'en Dedicated, un réglage Spark n'est refusé qu'en serverless, et la division par zéro échoue partout, car ANSI est actif
- créé un job sans calcul ni `performance_target`, qui s'est exécuté en serverless et en `PERFORMANCE_OPTIMIZED` 
- passé en revue ce que le tier Enterprise et l'accès au compte AWS débloquent pour le réseau et le chiffrement, sans pouvoir le configurer sur un workspace Premium 
- lu les versions réellement utilisées : Runtime 18 LTS et Spark 4.1.0 sur le cluster, Spark 4.2.0 sur le serverless et sur le warehouse
- mesuré la même requête sans Photon puis avec Photon, environ 2,7 fois plus rapide à la première exécution et dix fois à la seconde, puis vu une UDF Python retirer Photon d'une partie du plan
- comparé Spark Classic et Spark Connect sur une colonne absente et sur une vue temporaire
- vérifié que Zstd est écrit à la création d'une table managée, et que seul `OPTIMIZE … FULL` recompresse les fichiers existants
- chiffré la dépense du parcours au prix catalogue, puis lu l'historique des requêtes et le journal d'audit Unity Catalog

## Mon point de vue

Ce module montre surtout que les valeurs par défaut décident à notre place. 
Voici ce que je retiens :
- **Le serverless par défaut engage aussi le coût** 
    - Un notebook ou un job créé sans précaution part en serverless, et le job en mode performance-optimized. 
    - Pour les traitements sans heure de fin contrainte, il faut utiliser `performance_target = STANDARD` dans la définition du job, et fixer ce choix dans l'IaC plutôt que de compter sur chaque développeur.
- **Une migration vers le serverless se teste avant de se décider** 
    - RDD, réglages Spark refusés, Scala et R, ANSI actif : chaque point casse un code qui fonctionnait. 
    - Un passage préalable sur un calcul classique en mode standard révèle l'essentiel.
- **Le calcul fixe la version de Spark** 
    - Le cluster 18 LTS exécute Spark 4.1.0, alors que le serverless et le warehouse exécutent déjà Spark 4.2.0. 
- **Photon accélère, mais une UDF peut tout annuler.** 
    - Pour une requête coûteuse, il faut relire le plan ou le profil de requête, et préférer les fonctions SQL natives aux UDF.
- **Spark Connect impose des contrôles explicites.** 
    - Une erreur de schéma arrive à l'action, après une partie du travail. 
    - Un pipeline qui valide son schéma doit appeler `df.columns` ou `df.schema` aux points de contrôle.
- **La sécurité réseau se décide au choix du tier.** 
    - Network policies, Private Link serverless et clés gérées par le client exigent le tier Enterprise. 
    - Si ces exigences existent, elles se posent dès la conception de la plateforme.
- **La FinOps native constate, elle ne pilote pas.** 
    - Les montants arrivent sous 12 heures, au prix catalogue, et un warehouse partagé brouille la ventilation par module. 
    - Dans ce parcours, aucune requête n'est étiquetée (`query_tags` vide) : étiqueter dès le départ, avec un warehouse par usage suivi, rend l'imputation exploitable.

# Glossaire

- **DBU (Databricks Unit)** : Unité normalisée de puissance de calcul, qui sert de base à la facturation de Databricks.
- **Infrastructure as Code (IaC)** : Description de l'infrastructure dans des fichiers de code, appliqués par un outil comme Terraform.
- **LTS (Long Term Support)** : Version prise en charge sur une longue durée.
- **Row tracking** : Fonction qui attribue à chaque ligne un identifiant stable et une version de commit, pour suivre ses changements.
- **Runtime (Databricks Runtime)** : Ensemble des composants logiciels, dont Apache Spark, qui s'exécutent sur le calcul géré par Databricks.
- **SKU** : Référence de facturation d'un produit, à laquelle correspond un prix.

# Annexe : les commandes par partie

Chaque bloc reprend les commandes, les requêtes ou le code d'un Lab, sans leurs résultats, dans leur ordre d'apparition dans l'article. Lisez la partie avant de l'exécuter, et avancez pas à pas pour comparer vos résultats à ceux de l'article. Si une commande attend une saisie, les lignes collées à sa suite risquent de ne pas s'exécuter comme prévu.

> [!Note]
> Les commandes de la partie [Nettoyage du module](#nettoyage-du-module) sont volontairement absentes de cette annexe, car elles suppriment des objets. En revanche, les suppressions qui font partie d'un Lab y figurent, avec un avertissement.

## Initialisation du module

Retour à la partie [Lab : initialisation du module](#lab--initialisation-du-module).

- Droits requis pour créer le warehouse : admin du workspace, ou utilisateur autorisé à créer des clusters sans restriction.
- La création du jeu de données porte sur plusieurs tables, dont une de 100 millions de lignes : attendez la fin de la requête avant la vérification.

Les commandes :
```bash
# 1. Créer le warehouse
# - cluster_size 2X-Small : la plus petite taille ; min/max 1 : pas de montée en charge horizontale
# - auto_stop_mins 5 : arrêt après 5 minutes d'inactivité
# - enable_serverless_compute + PRO : warehouse serverless
# - tags : l'usage policy ne couvre pas les SQL warehouses, les tags se posent sur la ressource
databricks warehouses create -p dbxlab --json '{
  "name": "dbxlab-wh",
  "cluster_size": "2X-Small",
  "min_num_clusters": 1,
  "max_num_clusters": 1,
  "auto_stop_mins": 5,
  "enable_serverless_compute": true,
  "warehouse_type": "PRO",
  "tags": {"custom_tags": [
    {"key": "project", "value": "dbxlab"},
    {"key": "module",  "value": "m01"}
  ]}
}'

# 2. Afficher l'identifiant, le nom et l'état du warehouse (l'identifiant sert au nettoyage du module)
databricks warehouses list -p dbxlab -o json | jq '.[] | select(.name == "dbxlab-wh") | {id, name, state}'
```

La requête SQL :
```sql
-- 3. Créer le schéma du module
CREATE SCHEMA IF NOT EXISTS dbxlab.m01
  COMMENT 'dbxlab - module m01';
```

Les requêtes SQL :
```sql
-- 4. Créer le jeu de données
-- Table magasins
CREATE OR REPLACE TABLE dbxlab.m01.magasins AS
SELECT CAST(id AS INT) AS magasin_id,
       concat('Ville-', lpad(CAST(id AS STRING), 2, '0')) AS ville,
       element_at(array('IDF', 'Nord', 'Est', 'Ouest', 'Sud'),
                  -- tirage déterministe de la région
                  CAST(pmod(xxhash64(id, 'region'), 5) AS INT) + 1) AS region
FROM range(1, 41);

-- Table produits
CREATE OR REPLACE TABLE dbxlab.m01.produits AS
SELECT CAST(id AS INT) AS produit_id,
       concat('Produit-', lpad(CAST(id AS STRING), 3, '0')) AS libelle,
       element_at(array('Alimentaire', 'Boissons', 'Hygiène', 'Maison',
                        'Jardin', 'Textile', 'Jouets', 'High-tech'),
                  CAST(pmod(xxhash64(id, 'categorie'), 8) AS INT) + 1) AS categorie,
       -- prix de 5.00 à 199.99
       CAST(5 + pmod(xxhash64(id, 'prix'), 19500) / 100 AS DECIMAL(7,2)) AS prix_catalogue
FROM range(1, 501);

-- Table clients
CREATE OR REPLACE TABLE dbxlab.m01.clients AS
SELECT id AS client_id,
       -- 20 % de clients PRO
       IF(pmod(xxhash64(id, 'segment'), 10) < 2, 'PRO', 'PART') AS segment,
       date_add(DATE'2023-01-01', CAST(pmod(xxhash64(id, 'inscription'), 1400) AS INT)) AS date_inscription
FROM range(1, 200001);

-- Table ventes
CREATE OR REPLACE TABLE dbxlab.m01.ventes AS
SELECT v.id, v.date_vente, v.client_id, v.produit_id, v.magasin_id, v.qte,
       p.prix_catalogue AS prix_unit, v.taux_remise, v.statut
FROM (
  SELECT id,
         -- dates du 2025-01-01 au 2026-10-31
         date_add(DATE'2025-01-01', CAST(pmod(xxhash64(id, 'date'), 669) AS INT)) AS date_vente,
         pmod(xxhash64(id, 'client'), 200000) + 1 AS client_id,
         CAST(pmod(xxhash64(id, 'produit'), 500) AS INT) + 1 AS produit_id,
         CAST(pmod(xxhash64(id, 'magasin'), 40) AS INT) + 1 AS magasin_id,
         -- quantité de 1 à 5
         CAST(pmod(xxhash64(id, 'qte'), 5) AS INT) + 1 AS qte,
         -- 70 % des ventes sans remise
         CAST(CASE WHEN pmod(xxhash64(id, 'remise'), 10) < 7 THEN 0
                   ELSE 0.05 * (pmod(xxhash64(id, 'taux'), 4) + 1) END AS DECIMAL(3,2)) AS taux_remise,
         CASE WHEN pmod(xxhash64(id, 'statut'), 100) < 92 THEN 'VALIDEE'
              WHEN pmod(xxhash64(id, 'statut'), 100) < 97 THEN 'RETOURNEE'
              ELSE 'ANNULEE' END AS statut
  -- 100 millions de lignes
  FROM range(100000000)
) v
JOIN dbxlab.m01.produits p ON v.produit_id = p.produit_id;

-- 5. Vérifier le contenu de la table ventes
SELECT COUNT(*) AS n, SUM(qte) AS qte, SUM(qte * prix_unit) AS brut,
       COUNT_IF(statut = 'VALIDEE') AS validees
FROM dbxlab.m01.ventes;
```

## Calcul : préparer le cluster

Retour à la partie [Préparer le cluster](#préparer-le-cluster).

- Choisissez la clé du Runtime et le type d'instance à partir des résultats : les blocs suivants utilisent `18.x-scala2.13` et `m5d.large`.

Les commandes :
```bash
# 1. Lister les versions du Runtime 18 et suivantes (hors ML, GPU, Photon, ARM et Beta)
databricks clusters spark-versions -p dbxlab -o json \
  | jq -r '[.versions[] | select((.name | test("^(1[89]|[2-9][0-9])(\\.[0-9]+)?\\b")) and (.name | test("ML|GPU|Photon|aarch64|Beta") | not))]
    | sort_by(.key) | reverse[]
    | "\(.key)  \(.name)"'

# 2. Lister les 5 plus petits types d'instance x86 non dépréciés
databricks clusters list-node-types -p dbxlab -o json \
  | jq -r '[.node_types[] | select((.is_deprecated | not) and (.is_graviton | not))]
    | sort_by(.num_cores, .memory_mb)
    | .[0:5][]
    | "\(.category)  \(.node_type_id)  (\(.num_cores) vCPU, \(.memory_mb / 1024) Go RAM)"'
```

## Calcul : mode Auto et Runtime ML

Retour à la partie [Auto donne Standard, puis Dedicated avec un Runtime ML](#auto-donne-standard-puis-dedicated-avec-un-runtime-ml).

- La CLI attend que chaque cluster soit à l'état `RUNNING`.
- La commande n°12 supprime définitivement le second cluster : lancez-la une fois ses résultats relevés.

Les commandes :
```bash
# 3. Créer le fichier de configuration du premier cluster
#    - kind CLASSIC_PREVIEW : nécessaire pour is_single_node, use_ml_runtime et le mode d'accès AUTO
#    - data_security_mode AUTO : Databricks choisit le mode d'accès
#    - runtime_engine STANDARD : Photon désactivé pour l'instant (le Lab « La même requête, deux moteurs » compare)
#    - autotermination_minutes 10 : le cluster s'arrête après 10 minutes d'inactivité
#    - custom_tags : le calcul classique n'est pas couvert par l'usage policy, les tags se posent sur le cluster
cat > "dbxlab-m01.json" <<'EOF'
{
  "cluster_name": "dbxlab-m01",
  "spark_version": "18.x-scala2.13",
  "node_type_id": "m5d.large",
  "kind": "CLASSIC_PREVIEW",
  "is_single_node": true,
  "data_security_mode": "DATA_SECURITY_MODE_AUTO",
  "runtime_engine": "STANDARD",
  "autotermination_minutes": 10,
  "custom_tags": {"project": "dbxlab", "module": "m01"}
}
EOF

# 4. Créer le cluster (la CLI attend l'état RUNNING)
export DBX_CLUSTER_1_ID=$(databricks clusters create --json @"dbxlab-m01.json" -p dbxlab -o json | jq -r '.cluster_id')

# 5. Vérifier la variable
echo $DBX_CLUSTER_1_ID

# 6. Afficher le mode d'accès résolu et la configuration du cluster
databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json \
  | jq '{cluster_name, state, data_security_mode, runtime_engine, spark_version, use_ml_runtime}'
```

Les commandes :
```bash
# 7. Créer le fichier de configuration du second cluster
#    use_ml_runtime true : même configuration avec le Runtime ML (champ réservé à kind CLASSIC_PREVIEW)
jq '.cluster_name = "dbxlab-m01-ml" | .use_ml_runtime = true' "dbxlab-m01.json" > "dbxlab-m01-ml.json"

# 8. Créer le second cluster
export DBX_CLUSTER_2_ID=$(databricks clusters create --json @"dbxlab-m01-ml.json" -p dbxlab -o json | jq -r '.cluster_id')

# 9. Vérifier la variable
echo $DBX_CLUSTER_2_ID

# 10. Afficher uniquement le mode d'accès résolu
databricks clusters get $DBX_CLUSTER_2_ID -p dbxlab -o json | jq '{cluster_name, data_security_mode}'

# 11. Afficher la configuration du second cluster (attendu : SINGLE_USER, c'est-à-dire Dedicated)
databricks clusters get $DBX_CLUSTER_2_ID -p dbxlab -o json \
  | jq '{cluster_name, state, data_security_mode, runtime_engine, spark_version, use_ml_runtime}'

# 12. Supprimer définitivement le second cluster
databricks clusters permanent-delete $DBX_CLUSTER_2_ID -p dbxlab

# 13. Supprimer la variable
unset DBX_CLUSTER_2_ID
```

## Calcul : tester les refus du serverless

Retour à la partie [Ce que le serverless refuse](#ce-que-le-serverless-refuse).

- La même cellule s'exécute sur trois calculs : notebook serverless, cluster en mode Standard, puis en mode Dedicated.
- Le passage en mode Dedicated se fait dans le Lab « L'erreur qui arrive tard ».

Le code Python :
```python
# 14. API RDD : refusée en serverless
try:
    print(spark.sparkContext.parallelize([1, 2, 3]).count())
except Exception as e:
    print(type(e).__name__, str(e)[:300])

# 15. Une des six propriétés Spark prises en charge
spark.conf.set("spark.sql.shuffle.partitions", "64")
print("shuffle.partitions =", spark.conf.get("spark.sql.shuffle.partitions"))

# 16. Un réglage courant sur cluster classique (refusé en serverless)
try:
    spark.conf.set("spark.sql.autoBroadcastJoinThreshold", "-1")
    print("autoBroadcastJoinThreshold =", spark.conf.get("spark.sql.autoBroadcastJoinThreshold"))
except Exception as e:
    print(type(e).__name__, str(e)[:300])

# 17. ANSI actif par défaut : une division par zéro lève une erreur au lieu de renvoyer NULL
try:
    spark.sql("SELECT 1 / 0 AS r").show()
except Exception as e:
    print(type(e).__name__, str(e)[:300])
```

## Calcul : job serverless

Retour à la partie [Un job serverless créé sans préciser de mode](#un-job-serverless-créé-sans-préciser-de-mode).

- La CLI attend la fin du run.

Les commandes :
```bash
# 18. Lire le nom de l'utilisateur courant
ME=$(databricks current-user me -p dbxlab -o json | jq -r .userName)

# 19. Créer localement le répertoire et le notebook de test
mkdir -p "m01" && printf '# Databricks notebook source\nprint(spark.range(1000).count())\n' > "m01/m01_job.py"

# 20. Créer le répertoire dbxlab dans le répertoire utilisateur du workspace
databricks workspace mkdirs "/Users/$ME/dbxlab" -p dbxlab

# 21. Importer le fichier "m01_job.py" dans le workspace
databricks workspace import "/Users/$ME/dbxlab/m01_job" --file "m01/m01_job.py" \
  --format SOURCE --language PYTHON --overwrite -p dbxlab

# 22. Créer le job à partir du notebook
#     - aucun calcul précisé : la tâche s'exécute en serverless
#     - aucun performance_target : le mode par défaut s'applique
JOB_ID=$(databricks jobs create -p dbxlab -o json --json "{
  \"name\": \"dbxlab-m01-defaut\",
  \"tags\": {\"project\": \"dbxlab\", \"module\": \"m01\"},
  \"tasks\": [{\"task_key\": \"t1\", \"notebook_task\": {\"notebook_path\": \"/Users/$ME/dbxlab/m01_job\"}}]
}" | jq -r '.job_id')

# 23. Vérifier la variable JOB_ID
echo $JOB_ID

# 24. Lancer le job et récupérer l'identifiant du run (la CLI attend la fin du run)
RUN_ID=$(databricks jobs run-now $JOB_ID -p dbxlab -o json | jq -r '.run_id')

# 25. Vérifier la variable RUN_ID
echo $RUN_ID

# 26. Afficher le mode de performance appliqué et l'état final du run
databricks jobs get-run $RUN_ID -p dbxlab -o json | jq '{effective_performance_target, state: .state.result_state}'
```

## Moteurs : version utilisée

Retour à la partie [Quelle version est réellement utilisée](#quelle-version-est-réellement-utilisée).

- La même requête s'exécute sur plusieurs calculs : le warehouse `dbxlab-wh`, un notebook serverless et le cluster `dbxlab-m01`, sans puis avec Photon.

La requête SQL :
```sql
-- 1. Lire la version du Runtime (ou de Databricks SQL) et celle de Spark
--    current_version() : dbr_version est renseigné sur un Runtime, dbsql_version sur un SQL warehouse
--    version() : version d'Apache Spark
SELECT current_version() AS version,
       version()         AS spark;
```

## Moteurs : sans et avec Photon

Retour à la partie [La même requête, deux moteurs](#la-même-requête-deux-moteurs).

- Exécutez les trois blocs dans l'ordre : mesure sans Photon, passage du cluster à Photon, puis mesure avec Photon.
- Le redémarrage du cluster efface l'état du notebook : réexécutez la cellule qui importe `time` et définit `Q` avant la seconde mesure.

Le code Python à exécuter dans le notebook :
```python
import time

Q = """
SELECT m.region, p.categorie,
       SUM(v.qte * v.prix_unit * (1 - v.taux_remise)) AS ca_net,   -- chiffre d'affaires net
       COUNT(*) AS lignes
FROM dbxlab.m01.ventes v
JOIN dbxlab.m01.produits p ON v.produit_id = p.produit_id
JOIN dbxlab.m01.magasins m ON v.magasin_id = m.magasin_id
WHERE v.statut = 'VALIDEE'
GROUP BY m.region, p.categorie
"""

# Deux exécutions de la même requête, pour voir l'effet d'une seconde lecture
for run in (1, 2):
    t = time.time()
    spark.sql(Q).collect()
    print(f"run {run}: {time.time() - t:.1f} s")

# Plan physique de la requête
spark.sql("EXPLAIN FORMATTED " + Q).show(truncate=False)
```

Les commandes :
```bash
# 2. Vérifier la variable DBX_CLUSTER_1_ID
echo $DBX_CLUSTER_1_ID

# 3. Créer le fichier de configuration : même spécification, runtime_engine à PHOTON
#    (l'API exige que la valeur soit posée explicitement)
databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json \
  | jq '{cluster_id, cluster_name, spark_version, node_type_id, kind, is_single_node, data_security_mode,
         autotermination_minutes, custom_tags, runtime_engine: "PHOTON"}' > "dbxlab-m01-photon.json"

# 4. Mettre à jour le cluster (il redémarre, et la CLI attend l'état RUNNING)
databricks clusters edit --json @"dbxlab-m01-photon.json" -p dbxlab

# 5. Vérifier l'état du cluster et le moteur utilisé
databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json | jq '{state, runtime_engine}'
```

Le code Python à exécuter dans le notebook :
```python
# Même requête, même cluster, avec Photon
for run in (1, 2):
    t = time.time()
    spark.sql(Q).collect()
    print(f"run {run}: {time.time() - t:.1f} s")

# Les opérateurs Photon apparaissent dans le plan
spark.sql("EXPLAIN FORMATTED " + Q).show(truncate=False)
```

## Moteurs : Photon qui se retire

Retour à la partie [Photon qui se retire](#photon-qui-se-retire).

Le code Python à exécuter dans le notebook :
```python
from pyspark.sql.types import DoubleType

# UDF Python qui calcule le montant net
spark.udf.register("net_py", lambda q, p, r: float(q) * float(p) * (1 - float(r)), DoubleType())

# Même requête, avec l'UDF à la place de l'expression SQL
Q_UDF = Q.replace("SUM(v.qte * v.prix_unit * (1 - v.taux_remise))",
                  "SUM(net_py(v.qte, v.prix_unit, v.taux_remise))")

t = time.time()
spark.sql(Q_UDF).collect()
print(f"with UDF: {time.time() - t:.1f} s")

# Chercher dans le plan l'opérateur qui n'est plus Photon
spark.sql("EXPLAIN FORMATTED " + Q_UDF).show(truncate=False)
```

## Moteurs : l'erreur tardive

Retour à la partie [L'erreur qui arrive tard](#lerreur-qui-arrive-tard).

- Les commandes Bash passent le cluster en mode dédié ; il redémarre.
- Le code Python s'exécute ensuite sur ce cluster, puis sur un notebook serverless.

Les commandes :
```bash
# 6. Vérifier la variable DBX_CLUSTER_1_ID
echo $DBX_CLUSTER_1_ID

# 7. Créer le fichier de configuration : mode dédié, attribué à l'utilisateur du Lab
#    (le mode dédié exécute Spark Classic)
jq --arg user "$DBXLAB_USER_MAIL" \
  '.data_security_mode = "DATA_SECURITY_MODE_DEDICATED" | .single_user_name = $user' \
  "dbxlab-m01-photon.json" > "dbxlab-m01-dedicated.json"

# 8. Mettre à jour le cluster (il redémarre, et la CLI attend l'état RUNNING)
databricks clusters edit --json @"dbxlab-m01-dedicated.json" -p dbxlab

# 9. Vérifier l'état du cluster, le moteur et le mode d'accès
databricks clusters get $DBX_CLUSTER_1_ID -p dbxlab -o json | jq '{state, runtime_engine, data_security_mode}'
```

Le code Python à exécuter dans le notebook :
```python
# 10. Une colonne inexistante : à quel moment l'erreur arrive-t-elle ?
try:
    df = spark.table("dbxlab.m01.ventes").select("colonne_absente")
    print("select: no error yet")
    # En Spark Connect, l'accès au schéma déclenche l'analyse
    df.columns
except Exception as e:
    print(type(e).__name__, str(e)[:200])

# 11. Une vue temporaire résolue par son nom à l'exécution
spark.range(3).createOrReplaceTempView("v_m01")
df = spark.table("v_m01")
# Remplacer la vue après avoir construit df
spark.range(10).createOrReplaceTempView("v_m01")
# Spark Connect : 10 ; Spark Classic : 3
print("count =", df.count())
```

## Moteurs : codec Zstd

Retour à la partie [Zstd par défaut](#zstd-par-défaut).

- Exécutez les requêtes une par une pour voir chaque historique.

Les requêtes SQL :
```sql
-- 12. Créer la table codec_demo sans préciser de codec
CREATE OR REPLACE TABLE dbxlab.m01.codec_demo AS SELECT * FROM dbxlab.m01.magasins;

-- 13. Lire la propriété delta.parquet.compression.codec (zstd attendu)
SHOW TBLPROPERTIES dbxlab.m01.codec_demo ('delta.parquet.compression.codec');

-- 14. Passer le codec à SNAPPY
ALTER TABLE dbxlab.m01.codec_demo SET TBLPROPERTIES ('delta.parquet.compression.codec' = 'SNAPPY');

-- 15. Lire l'historique : SET TBLPROPERTIES seul ne réécrit aucun fichier
DESCRIBE HISTORY dbxlab.m01.codec_demo;

-- 16. Réécrire les fichiers avec le nouveau codec
OPTIMIZE dbxlab.m01.codec_demo FULL;

-- 17. Relire l'historique après la réécriture
DESCRIBE HISTORY dbxlab.m01.codec_demo;
```

## FinOps : coût du module

Retour à la partie [Ce qu'a coûté le module, au prix catalogue](#ce-qua-coûté-le-module-au-prix-catalogue).

- Lancez la requête au moins un jour après les autres Labs, car la facturation arrive en général sous 12 heures.

La requête SQL :
```sql
-- 1. Coût au prix catalogue par jour, module et produit, sur les quatre derniers jours
SELECT coalesce(u.custom_tags['project'], '(sans tag project)') AS project,
       u.usage_date,
       -- la dépense sans tag module reste visible
       coalesce(u.custom_tags['module'], '(sans tag module)') AS module,
       u.billing_origin_product,
       u.sku_name,
       u.usage_metadata.cluster_id   AS cluster_id,
       u.usage_metadata.warehouse_id AS warehouse_id,
       round(sum(u.usage_quantity), 3)                         AS quantite,
       any_value(u.usage_unit)                                 AS unite,
       round(sum(u.usage_quantity * p.pricing.default), 2)     AS montant_catalogue,
       any_value(p.currency_code)                              AS devise,
       to_json(u.custom_tags)                                  AS custom_tags
FROM system.billing.usage u
LEFT JOIN system.billing.list_prices p
  ON  u.sku_name   = p.sku_name
  AND u.cloud      = p.cloud
  AND u.usage_unit = p.usage_unit
  -- prix en vigueur au moment de la consommation
  AND u.usage_end_time >= p.price_start_time
  AND (p.price_end_time IS NULL OR u.usage_end_time < p.price_end_time)
WHERE u.usage_date >= current_date() - INTERVAL 3 DAYS
  AND u.custom_tags['project'] = 'dbxlab'
GROUP BY ALL
ORDER BY u.usage_date DESC, montant_catalogue DESC;
```

## FinOps : requêtes et calcul

Retour à la partie [Qui a lancé quoi, sur quel calcul](#qui-a-lancé-quoi-sur-quel-calcul).

La requête SQL :
```sql
-- 2. Les 20 requêtes les plus longues de l'utilisateur courant sur deux jours
SELECT start_time,
       compute.warehouse_id                  AS warehouse_id,
       query_source,
       round(total_duration_ms / 1000, 1)    AS duree_s,
       -- <REDACTED> sauf pour un admin du compte ou un membre de databricks_pii_access
       left(statement_text, 80)              AS debut_requete,
       query_tags
FROM system.query.history
WHERE executed_by = current_user()
  AND start_time >= current_timestamp() - INTERVAL 2 DAYS
ORDER BY total_duration_ms DESC
LIMIT 20;
```

## FinOps : retrouver ses traces

Retour à la partie [Retrouver ses propres traces](#retrouver-ses-propres-traces).

La requête SQL :
```sql
-- 3. Les dix dernières actions Unity Catalog de l'utilisateur courant sur des objets dbxlab
SELECT event_time, action_name,
       request_params,
       response.status_code AS statut
FROM system.access.audit
WHERE user_identity.email = current_user()
  AND service_name = 'unityCatalog'
  AND event_date >= current_date() - INTERVAL 7 DAYS
  AND to_json(request_params) LIKE '%dbxlab%'
ORDER BY event_time DESC
LIMIT 10;
```
