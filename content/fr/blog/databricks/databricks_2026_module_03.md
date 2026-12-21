---
Categories : ["Databricks"]
Tags : ["Databricks"]
series : ["Databricks 2026"]
series_order : 4
title : "Databricks 2026 : l'essentiel - Module n°03 - Lakeflow"
date : 2027-01-16
draft : false
toc: true
---

Nous allons faire le point sur les évolutions de Lakeflow, l'offre d'ingestion, de transformation et d'orchestration de la plateforme [Databricks](https://www.databricks.com/), à la fin de 2026. Le module couvre les connecteurs managés et l'ingestion de fichiers, les pipelines déclaratifs, le Real-Time mode, ainsi que l'orchestration des jobs et leur observabilité.

<!--more-->
Ce module n°03 s'appuie sur un workspace Premium sur AWS et propose des Labs à reproduire en autonomie.

_Note n°1 : Certains termes techniques resteront en anglais pour faciliter la compréhension._
_Note n°2 : Les articles ne visent pas l'exhaustivité, ils se concentrent sur ce que je trouve le plus intéressant._
_Note n°3 : Les informations se basent sur l'état de la plateforme Databricks à la fin du mois de novembre 2026._


# Introduction

Lakeflow regroupe l'ingestion, la transformation et l'orchestration. La page [produit](https://www.databricks.com/product/data-engineering) cite Lakeflow Connect, Spark Declarative Pipelines, Lakeflow Jobs et Lakeflow Designer, ainsi que Genie Code et Genie ZeroOps. 

Trois noms ont changé ([documentation officielle](https://docs.databricks.com/aws/en/resources/product-name-changes)) :
- "Delta Live Tables" (DLT) est devenu "Lakeflow pipeline"
- `APPLY CHANGES` est devenu `AUTO CDC`
- "Databricks Workflows" est devenu "Lakeflow Jobs"

**Pour rappel** : Spark Declarative Pipelines (SDP) provient directement de Delta Live Tables (DLT), le framework ETL déclaratif initialement développé par Databricks comme produit propriétaire, dont le cœur a été contribué au projet open source Apache Spark en 2025.
Il y a donc une certaine interopérabilité entre les pipelines Lakeflow et Apache Spark Declarative Pipelines ([documentation officielle](https://docs.databricks.com/aws/en/ldp/)) mais elle est très loin d'être complète *(à l'avantage de Lakeflow)*.

Le module suit le plan suivant :
- [**Ingestion**](#ingestion--lakeflow-connect-auto-loader-zerobus) : connecteurs managés, Auto Loader et `COPY INTO`, Zerobus
- [**Pipelines déclaratifs**](#pipelines-déclaratifs--auto-cdc-vues-matérialisées-streaming-tables-designer) : AUTO CDC, vues matérialisées et streaming tables, Lakeflow Designer
- [**Real-Time mode**](#traitement-temps-réel--le-real-time-mode) : le traitement en continu, dans Structured Streaming et dans les pipelines
- [**Orchestration et observabilité**](#orchestration-et-observabilité--lakeflow-jobs-event-log-tables-système) : Lakeflow Jobs, event log et tables système

En fin d'article, une [annexe](#annexe--les-commandes-par-partie) regroupe les commandes, les requêtes et le code des Labs, pour les copier plus facilement.

L'essentiel du module (statuts à fin novembre 2026, exemples exécutés en novembre 2026) :
- Lakeflow Connect compte de nombreux connecteurs en Beta, et chacun passe en GA à son rythme. On vérifie donc le statut de sa propre source.
- Zerobus écrit dans une table Delta sans bus de messages. La livraison est "at-least-once", avec des doublons possibles, et le schéma de la table n'évolue jamais seul.
- Avec AUTO CDC, l'ordre des changements vient de `SEQUENCE BY`. Une colonne de séquence mal choisie produit un état faux, sans erreur.
- `import dlt` fonctionne encore. Le vrai chantier de migration est le mode de publication legacy (schéma virtuel `LIVE`), car on ne peut pas y revenir après l'avoir quitté.
- Le Real-Time mode de Structured Streaming exige du calcul classique, et Delta n'y est ni source ni sortie. En serverless, il n'existe que dans les pipelines Lakeflow.
- Par défaut, seul l'utilisateur d'exécution (run-as) d'un pipeline peut lire son event log. Les tables système `system.lakeflow` sont en général à jour sous une heure.

# Lab : initialisation du module

## Le SQL warehouse du parcours

_Droits requis : utilisateur autorisé à modifier le warehouse._

Le module reprend le warehouse `dbxlab-wh`. Seul son tag `module` change : il devient `m03`, pour que la consommation du warehouse soit imputée à ce module. 
Le tag `project` est conservé.

Les commandes :
```bash
# 1. Définir le tag à poser
TAG_KEY="module"
TAG_VALUE="m03"

# 2. Récupérer l'identifiant du warehouse
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 3. Construire la liste des tags : les tags existants, sans l'ancienne valeur de la clé, puis la nouvelle valeur
PAYLOAD=$(databricks warehouses get "$WH_ID" -o json -p dbxlab \
  | jq -c --arg k "$TAG_KEY" --arg v "$TAG_VALUE" '{
      tags: {
        custom_tags: (
          ((.tags.custom_tags // []) | map(select(.key != $k)))
          + [{key: $k, value: $v}]
        )
      }
    }')

# 4. Démarrer le warehouse (il doit être allumé pour que la mise à jour des tags fonctionne)
databricks warehouses start "$WH_ID" -p dbxlab

# 5. Mettre à jour les tags du warehouse
databricks warehouses edit "$WH_ID" -p dbxlab --json "$PAYLOAD"

# 6. Arrêter le warehouse
databricks warehouses stop "$WH_ID" -p dbxlab
```

## Le schéma, le volume de dépôt et les dossiers du module

Les fichiers de données sont déposés dans un volume par `databricks fs cp`, qui exige un chemin de la forme `dbfs:/Volumes/…`. 
Ce module n'utilise pas le jeu de données des modules précédents : il observe des comportements d'ingestion, et quelques lignes écrites à la main les montrent mieux que 10 millions.

Les requêtes SQL :
```sql
-- 7. Créer le schéma du module
CREATE SCHEMA IF NOT EXISTS dbxlab.m03 COMMENT 'dbxlab - module m03';

-- 8. Créer le volume de dépôt des fichiers
CREATE VOLUME IF NOT EXISTS dbxlab.m03.landing COMMENT 'dbxlab - module m03 (landing files)';
```

Les commandes :
```bash
# 9. Créer le dossier du module dans le workspace partagé
databricks workspace mkdirs /Workspace/Shared/dbxlab/m03 -p dbxlab

# 10. Créer le dossier local du module et s'y placer
mkdir m03 && cd m03
```

## Le service principal qui écrit avec Zerobus

_Droits requis : admin du workspace._

Le Lab Zerobus écrit avec un service principal, `dbxlab-m03-writer`. On le crée ici avec un secret OAuth valable 5 jours. Deux identifiants le désignent :
- `applicationId` sert d'identifiant client OAuth, dans la variable `SP_CLIENT_APP_ID` ;
- `id` est son identifiant dans le workspace, dans la variable `SP_CLIENT_ID`, utilisé pour créer le secret.

Les droits sur la table cible sont donnés dans le Lab Zerobus. Les variables `DBXLAB_*` y servent à construire l'adresse du jeton et celle du point d'accès.

La récupération des informations du workspace, puis la création du service principal :
```bash
# 11. Récupérer l'URL, l'identifiant et la région du workspace (utilisés par le Lab Zerobus)
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
export DBXLAB_WORKSPACE_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.workspace_id.value')
export DBXLAB_REGION=$(databricks metastores summary -p dbxlab -o json | jq -r '.region')

# 12. Créer le service principal dbxlab-m03-writer et vérifier ses entitlements
databricks service-principals create --display-name dbxlab-m03-writer -p dbxlab -o json \
  | jq '{id, applicationId, displayName, entitlements}'
```

Résultat de la commande n°12 :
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
> Si l'entitlement `workspace-access` n'apparaît pas dans la sortie, ajoutez-le dans la page du service principal, car Zerobus l'exige.

La récupération et la vérification de l'`applicationId` :
```bash
# 13. Récupérer l'applicationId (identifiant client OAuth)
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m03-writer'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 14. Vérifier l'applicationId
echo $SP_CLIENT_APP_ID
```

Résultat de la commande n°14 :
```console
$ echo $SP_CLIENT_APP_ID
bf1de7b6-7d62-469c-bb63-49c5cb465bb8
```

La récupération et la vérification de l'identifiant dans le workspace :
```bash
# 15. Récupérer l'identifiant du service principal dans le workspace
export SP_CLIENT_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m03-writer'" \
  -o json -p dbxlab | jq -r '.[0] | .id')

# 16. Vérifier l'identifiant
echo $SP_CLIENT_ID
```

Résultat de la commande n°16 :
```console
$ echo $SP_CLIENT_ID
75577981574575
```

La création du secret, gardé dans `SP_CLIENT_SECRET` :
```bash
# 17. Créer un secret valable 5 jours (432 000 secondes) et le garder dans SP_CLIENT_SECRET
export SP_CLIENT_SECRET=$(databricks service-principal-secrets-proxy create "$SP_CLIENT_ID" --lifetime "432000s" -o json --profile dbxlab | jq -r '.secret')
```

## Générer le secret depuis l'interface

_Droits requis : admin du compte._

La commande n°17 peut être remplacée par l'interface. Les étapes :
1. Allez dans `Account > User management > Service principals`.
2. Cliquez sur `dbxlab-m03-writer`.
3. Cliquez sur l'onglet `Credentials & secrets`.
4. Cliquez sur le bouton `Generate secret`.
5. Renseignez les champs suivants :
    1. `Lifetime (days)` : `5` ;
    2. `Scope` : `Other APIs` ;
    3. `Add scope` : `all-apis`, avec `Read + Write`.
6. Copiez le secret généré (de la forme `dose...7`) dans la variable `SP_CLIENT_SECRET`.

# Ingestion : Lakeflow Connect, Auto Loader, Zerobus

## Présentation

**Lakeflow Connect** regroupe plusieurs familles de connecteurs, présentées dans le tableau ci-dessous. La page de la [documentation officielle](https://docs.databricks.com/aws/en/ingestion/lakeflow-connect/) ne donne aucun statut par connecteur : "Lakeflow Connect connectors are in various release states". Elle prévient aussi que Databricks "may discontinue or cease maintaining" un connecteur.

| Famille                       | Exemples                            | Ce qui s'exécute                                                                             |
| ----------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------- |
| Bases en CDC                  | MySQL, PostgreSQL, SQL Server       | un pipeline et, selon le connecteur, une passerelle en continu                               |
| Query-based                   | toute base jointe par une connexion | un pipeline serverless par défaut, qui interroge une colonne curseur, sans CDC ni passerelle |
| SaaS                          | Salesforce, HubSpot, Workday, Jira… | un pipeline serverless qui appelle les API de l'éditeur                                      |
| Fichiers                      | SharePoint, Google Drive            | un pipeline                                                                                  |
| Streaming                     | RabbitMQ                            | un pipeline serverless                                                                       |
| Communautaires, personnalisés | sources sans connecteur managé      | selon le connecteur                                                                          |


**Un connecteur query-based** suit une seule colonne curseur, qui doit croître de façon monotone. Après chaque exécution réussie, il garde la valeur maximale du curseur et lit ensuite les lignes dont le curseur la dépasse. Les lignes dont le curseur est NULL ne sont pas ingérées. 
Il existe trois modes d'historique : `SCD_TYPE_1` (par défaut), `SCD_TYPE_2` et `APPEND_ONLY` ([documentation officielle](https://docs.databricks.com/aws/en/ingestion/lakeflow-connect/query-based-overview)).

**Auto Loader** est la source Structured Streaming `cloudFiles`. Il traite chaque fichier une seule fois. Il liste le répertoire par défaut, mais Databricks recommande le mode file notification, avec les file events, pour la plupart des charges. 
Il ne garantit aucun ordre de découverte ni de traitement des fichiers ([documentation officielle](https://docs.databricks.com/aws/en/ingestion/cloud-object-storage/auto-loader/)). 
`COPY INTO` reste la voie SQL idempotente : un fichier déjà chargé n'est pas rechargé.

**Zerobus Ingest** (intégré à Databricks Lakeflow Connect) est un service d'ingestion streaming serverless et basé sur le modèle push qui permet à des applications productrices d'écrire des événements directement dans des tables Delta managées de Unity Catalog ([documentation officielle](https://docs.databricks.com/aws/en/ingestion/zerobus-overview)). Il supprime le besoin de déployer un bus de messagerie intermédiaire (comme Apache Kafka ou AWS Kinesis), une zone de stockage temporaire (landing zone) ou un job de streaming dédié pour récupérer les fichiers. 

La table cible doit exister avant l'envoi. L'écriture se fait par un service principal avec l'entitlement `workspace-access`, `USE CATALOG`, `USE SCHEMA`, ainsi que `MODIFY` et `SELECT` sur la table. Il présente un jeton OAuth valable une heure, restreint à l'opération `zerobuswrite` sur cette table ([documentation officielle](https://docs.databricks.com/aws/en/ingestion/zerobus-ingest)).

Un enregistrement est durable en environ 150 ms et visible dans la table en environ 5 s. La livraison est "at-least-once" (au moins une fois), si le protocole renvoie un acquittement de durabilité et si le client renvoie ce qui n'a pas été acquitté. Les quotas par défaut sont de 100 Mo/s par flux gRPC, mesurés avec des messages de 1 Ko, et de 10 Go/s par table ([documentation officielle](https://docs.databricks.com/aws/en/ingestion/zerobus-limits)).

**Cas d'usage.** Une enseigne charge chaque nuit son CRM. Elle reçoit aussi des fichiers de partenaires et des mesures de capteurs en magasin.
- **Avantages** : le connecteur SaaS évite le code d'ingestion du CRM, Auto Loader absorbe les fichiers, et Zerobus reçoit les mesures des capteurs sans cluster Kafka. Tout reste sous la même gouvernance et sur la même facture.
- **Inconvénients** : un connecteur en Beta peut disparaître, et un connecteur de base de données peut demander une passerelle à surveiller. Zerobus impose la déduplication et une région prise en charge. La promesse "pas de code d'ingestion" tient pour la mise en place. Le coût d'exécution et les rafraîchissements complets n'apparaissent qu'à l'usage.

## Points d'attention

**La passerelle déplace le coût.** Pour SQL Server, le pipeline d'ingestion est serverless, mais la passerelle s'exécute sur du calcul classique. 
Elle tourne en continu, et chaque pipeline a la sienne. Un changement de type ou un renommage de colonne impose un rafraîchissement complet de la table ([documentation officielle](https://docs.databricks.com/aws/en/ingestion/lakeflow-connect/sql-server-limits)).


**Le SaaS déplace la complexité vers l'exploitation.** Par défaut, le connecteur Salesforce relit les champs formule en instantané complet. Il tronque les champs NUMBER et CURRENCY à 15 chiffres avant la virgule, contre 18 chez Salesforce. Il manque aussi une suppression si l'enregistrement est purgé de la corbeille avant le passage suivant, et seul un rafraîchissement complet la rattrape ([documentation officielle](https://docs.databricks.com/aws/en/ingestion/lakeflow-connect/salesforce-limits)).

**Zerobus impose la déduplication.** At-least-once veut dire doublons possibles à chaque nouvel envoi du client. La table cible porte donc une clé de déduplication, traitée en aval. "Pas de bus de messages" veut aussi dire pas de relecture par offset : pour rejouer une heure de messages, il faut relire la table Delta. Les données que le service n'a pas pu écrire dans la table sont supprimées au bout de 28 jours, sans recours ([documentation officielle](https://docs.databricks.com/aws/en/ingestion/zerobus-limits)). 


## Lab

### Un connecteur query-based sur une base externe

**Démarche** : une connexion PostgreSQL et un foreign catalog exposent une base publique externe. Un pipeline query-based, créé dans l'interface, copie ensuite une de ses tables dans `dbxlab.m03`, avec la colonne `timestamp` comme curseur. Deux comptages comparent la source et la copie.

RNAcentral (EMBL-EBI) publie une base PostgreSQL publique, `pfmegrnargs`, avec un compte de lecture partagé. L'hôte et les identifiants sont sur sa page ([base PostgreSQL de RNAcentral](https://docs.rnacentral.org/database)).

La connexion, le foreign catalog et la liste de ses schémas (remplacez `<host>`, `<user>` et `<password>` par les valeurs de la page RNAcentral) :
```sql
-- 1. Créer la connexion vers RNAcentral
CREATE CONNECTION dbxlab_m03_rnacentral TYPE postgresql
OPTIONS (host '<host>', port '5432', user '<user>', password '<password>');

-- 2. Créer le foreign catalog sur la base pfmegrnargs
CREATE FOREIGN CATALOG dbxlab_m03_rnacentral USING CONNECTION dbxlab_m03_rnacentral
OPTIONS (database 'pfmegrnargs');

-- 3. Lister les schémas du foreign catalog
SHOW SCHEMAS IN dbxlab_m03_rnacentral;
```

Résultat de la requête n°3 :

| databaseName       |
| ------------------ |
| database           |
| expunge            |
| information_schema |
| pg_catalog         |
| public             |
| rnacen             |

La liste des tables du schéma `rnacen` :
```sql
-- 4. Lister les tables du schéma rnacen
SHOW TABLES IN dbxlab_m03_rnacentral.rnacen;
```

Résultat de la requête n°4 :

| database | tableName                            | isTemporary |
| -------- | ------------------------------------ | ----------- |
| rnacen   | ontology_terms                       | false       |
| rnacen   | xref_p59                             | false       |
| rnacen   | xref_p59_deleted                     | false       |

La description de la table `xref_p59` :
```sql
-- 5. Décrire la table xref_p59
DESCRIBE TABLE dbxlab_m03_rnacentral.rnacen.xref_p59;
```

Résultat de la requête n°5 :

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

Le comptage des lignes de la table `xref_p59` :
```sql
-- 6. Compter les lignes de la table xref_p59
SELECT count(*) FROM dbxlab_m03_rnacentral.rnacen.xref_p59;
```

Résultat de la requête n°6 :

| count(1) |
| -------- |
| 2800521  |

#### Création du pipeline query-based dans l'interface

Les étapes :
1. Allez sur la page d'accueil du workspace.
2. Cliquez sur le menu `Data Ingestion`.
3. Cliquez sur `Databricks connectors > Foreign Catalog (Databricks)`.
4. `Connection` : sélectionnez `dbxlab_m03_rnacentral`, puis cliquez sur `Next`.
5. Dans `Ingestion setup`, renseignez les champs suivants, puis cliquez sur `Create pipeline and continue` :
    1. `Query based capture` ;
    2. `Pipeline name` : `dbxlab_m03_rnacentral_pipeline` ;
    3. `Event log location` : `dbxlab.m03` ;
    4. `Compute type` : `serverless`.
6. Dans `Source`, sélectionnez `dbxlab_m03_rnacentral > rnacen > xref_p59`, renseignez les champs suivants, puis cliquez sur `Next` :
    1. `Settings > Cursor column` : `timestamp` ;
    2. `Settings > Primary key(s)` : `id`.
7. `Destination > Destination table name` : `dbxlab.m03.xref_p59`, puis cliquez sur `Next`.
8. Dans `Schedules and notifications`, renseignez les champs suivants :
    1. `Schedules` : `Every 6 hours` ;
    2. `Notifications > Email recipient` : votre adresse, avec `Fatal failure` coché.
9. Cliquez sur `Save and run pipeline`.

#### Vérification de l'ingestion

Après l'exécution du pipeline, la source et la destination sont comparées. La source compte aussi ses lignes dont le curseur est NULL, car le connecteur ne les ingère pas.

Le comptage des lignes de la source, avec celles dont le curseur est NULL :
```sql
-- 7. Compter les lignes de la table source rnacen.xref_p59, et celles dont le curseur est NULL
SELECT count(*) AS source_total, count_if(timestamp IS NULL) AS source_curseur_null
FROM dbxlab_m03_rnacentral.rnacen.xref_p59;
```

Résultat de la requête n°7 :

| source_total | source_curseur_null |
| ------------ | ------------------- |
| 2800521      | 0                   |

Le comptage des lignes de la table de destination :
```sql
-- 8. Compter les lignes de la table de destination m03.xref_p59
SELECT count(*) AS destination_total FROM dbxlab.m03.xref_p59;
```

Résultat de la requête n°8 :

| destination_total |
| ----------------- |
| 2800521           |

Lecture du résultat :
- **La copie est complète** : la source et la destination comptent chacune 2 800 521 lignes.
- **Aucune ligne écartée** : aucune ligne de la source n'a de curseur NULL, le connecteur n'avait donc rien à ignorer.
- **La source n'a pas bougé** : le total est le même avant (n°6) et après (n°7) l'exécution du pipeline.

### Deux passages, chaque fichier lu une fois

**Démarche** : deux fichiers JSON (trois lignes) sont déposés dans le volume, et un flux Auto Loader déclenché en `availableNow` les charge dans une table. Un troisième fichier, avec un champ nouveau, est ensuite déposé : le même flux, relancé, ne lit que ce fichier. Le mode `rescue` fige le schéma : le champ nouveau doit aller dans la colonne `_rescued_data`. Enfin, le même flux avec un trigger `processingTime` est refusé par le notebook serverless.

#### Les fichiers de dépôt

Ils servent aussi aux Labs suivants. Ils sont écrits à la main, avec des cas limites voulus : un montant négatif, une valeur non numérique et une balise imprévue.

Les commandes :
```bash
# 9. Se placer dans le dossier local du module (inutile si vous y êtes déjà)
cd m03

# 10. Créer les fichiers de test (events-3.json apporte un nouveau champ, humidity)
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

# 11. Créer les sous-dossiers du volume et y copier les fichiers
databricks fs mkdir dbfs:/Volumes/dbxlab/m03/landing/orders -p dbxlab
databricks fs cp orders-1.csv dbfs:/Volumes/dbxlab/m03/landing/orders/orders-1.csv -p dbxlab
databricks fs mkdir dbfs:/Volumes/dbxlab/m03/landing/events -p dbxlab
databricks fs cp events-1.json dbfs:/Volumes/dbxlab/m03/landing/events/events-1.json -p dbxlab
databricks fs cp events-2.json dbfs:/Volumes/dbxlab/m03/landing/events/events-2.json -p dbxlab
databricks fs mkdir dbfs:/Volumes/dbxlab/m03/landing/xml -p dbxlab
databricks fs cp orders.xml dbfs:/Volumes/dbxlab/m03/landing/xml/orders.xml -p dbxlab

# 12. Lister le contenu du volume
databricks fs ls dbfs:/Volumes/dbxlab/m03/landing/ -l -p dbxlab
```

Résultat de la commande n°12 :
```console
$ databricks fs ls dbfs:/Volumes/dbxlab/m03/landing/ -l -p dbxlab
DIRECTORY 0 1970-01-01T01:00:00Z events
DIRECTORY 0 1970-01-01T01:00:00Z orders
DIRECTORY 0 1970-01-01T01:00:00Z xml
```

En cas de problème, les sous-dossiers se suppriment avant de relancer les commandes n°11 et n°12.

Les commandes :
```bash
# 13. Supprimer les sous-dossiers du volume (seulement pour repartir de zéro)
databricks fs rm dbfs:/Volumes/dbxlab/m03/landing/orders --recursive -p dbxlab
databricks fs rm dbfs:/Volumes/dbxlab/m03/landing/events --recursive -p dbxlab
databricks fs rm dbfs:/Volumes/dbxlab/m03/landing/xml --recursive -p dbxlab
```

#### Deux passages du même flux

Le code Python à exécuter dans un notebook serverless :
```python
# 14. Charger les fichiers JSON du dossier events avec Auto Loader, puis lire la table
q = (spark.readStream.format("cloudFiles")
      # Format des fichiers source
      .option("cloudFiles.format", "json")
      # Emplacement du schéma inféré
      .option("cloudFiles.schemaLocation", "/Volumes/dbxlab/m03/landing/_schema/events")
      # Ne jamais faire évoluer le schéma : les champs nouveaux vont dans _rescued_data
      .option("cloudFiles.schemaEvolutionMode", "rescue")
      .load("/Volumes/dbxlab/m03/landing/events/")
      .writeStream
      # Emplacement du checkpoint, qui garde la liste des fichiers déjà lus
      .option("checkpointLocation", "/Volumes/dbxlab/m03/landing/_checkpoint/events")
      # Traiter les fichiers présents, puis s'arrêter
      .trigger(availableNow=True)
      .toTable("dbxlab.m03.events_al"))
q.awaitTermination()

display(spark.sql("SELECT * FROM dbxlab.m03.events_al"))
```

Résultat de l'exécution (premier passage) :

| device | temp | _rescued_data |
| ------ | ---- | ------------- |
| d1     | 21.5 | null          |
| d2     | 19.0 | null          |
| d1     | 22.0 | null          |

Déposez ensuite `events-3.json`, puis relancez la cellule n°14.

La commande :
```bash
# 15. Déposer le fichier events-3.json
databricks fs cp events-3.json dbfs:/Volumes/dbxlab/m03/landing/events/events-3.json -p dbxlab
```

Résultat de l'exécution (second passage) :

| device | temp | _rescued_data                                                                   |
| ------ | ---- | ------------------------------------------------------------------------------- |
| d3     | 18.5 | {"humidity":40,"_file_path":"/Volumes/dbxlab/m03/landing/events/events-3.json"} |
| d1     | 21.5 | null                                                                            |
| d2     | 19.0 | null                                                                            |
| d1     | 22.0 | null                                                                            |

#### Le trigger refusé par le serverless

Le code Python à exécuter dans le même notebook :
```python
# 16. Le même flux, avec un trigger processingTime (refus attendu en serverless)
(spark.readStream.format("cloudFiles")
  .option("cloudFiles.format", "json")
  .option("cloudFiles.schemaLocation", "/Volumes/dbxlab/m03/landing/_schema/events_pt")
  .load("/Volumes/dbxlab/m03/landing/events/")
  .writeStream
  .option("checkpointLocation", "/Volumes/dbxlab/m03/landing/_checkpoint/events_pt")
  .trigger(processingTime="10 seconds")
  .toTable("dbxlab.m03.events_pt"))
```

Résultat de l'exécution :
```text
[INFINITE_STREAMING_TRIGGER_NOT_SUPPORTED] Trigger type ProcessingTime is not supported for this cluster type.
Use a different trigger type e.g. AvailableNow, Once. SQLSTATE: 0A000
```

Lecture du résultat :
- **Chaque fichier lu une fois** : la table passe de 3 à 4 lignes. Le second passage n'a lu que `events-3.json` : les lignes du premier passage ne sont pas en double, car le checkpoint garde la liste des fichiers déjà traités.
- **Le nouveau champ** : en mode `rescue`, le schéma ne change pas et le flux ne s'arrête pas. Le champ `humidity` est rangé dans `_rescued_data`, sous forme de JSON, avec le chemin du fichier d'origine.
- **Le trigger refusé** : "In serverless notebooks and jobs, only `Trigger.AvailableNow()` and `Trigger.Once()` are supported".

### XML sans bibliothèque, et `COPY INTO` idempotent

**Démarche** : le fichier `orders.xml`, déposé au Lab précédent, est lu par `read_files` avec le format XML natif, avec puis sans l'option `rowTag`. Il est ensuite chargé deux fois de suite par `COPY INTO` dans une table créée sans colonnes.

La lecture du fichier XML avec l'option `rowTag` :
```sql
-- 17. Lire le fichier XML avec l'option rowTag (une ligne par balise order)
SELECT * FROM read_files('/Volumes/dbxlab/m03/landing/xml/', format => 'xml', rowTag => 'order');
```

Résultat de la requête n°17 :

| amount | extra      | id  | _rescued_data |
| ------ | ---------- | --- | ------------- |
| 40     | null       | 1   | null          |
| abc    | null       | 2   | null          |
| 12     | unexpected | 3   | null          |

La même lecture, sans l'option `rowTag` :
```sql
-- 18. Lire le fichier XML sans l'option rowTag (refus attendu)
SELECT * FROM read_files('/Volumes/dbxlab/m03/landing/xml/', format => 'xml');
```

Résultat de la requête n°18 :
```text
[XML_ROW_TAG_MISSING] `rowTag` option is required for reading/writing files in XML format. SQLSTATE: 42KDF
```

La création de la table sans colonnes, puis son premier chargement :
```sql
-- 19. Créer la table orders_xml sans colonnes : son schéma viendra du chargement
CREATE TABLE IF NOT EXISTS dbxlab.m03.orders_xml;

-- 20. Charger le fichier XML dans la table orders_xml, en faisant évoluer son schéma
COPY INTO dbxlab.m03.orders_xml
FROM '/Volumes/dbxlab/m03/landing/xml/'
FILEFORMAT = XML
FORMAT_OPTIONS ('rowTag' = 'order', 'mergeSchema' = 'true')
COPY_OPTIONS ('mergeSchema' = 'true');
```

Résultat de la requête n°20 :

| num_affected_rows | num_inserted_rows | num_skipped_corrupt_files |
| ----------------- | ----------------- | ------------------------- |
| 3                 | 3                 | 0                         |

Le second chargement :
```sql
-- 21. Relancer le même chargement (rien n'est chargé)
COPY INTO dbxlab.m03.orders_xml
FROM '/Volumes/dbxlab/m03/landing/xml/'
FILEFORMAT = XML
FORMAT_OPTIONS ('rowTag' = 'order', 'mergeSchema' = 'true')
COPY_OPTIONS ('mergeSchema' = 'true');
```

Résultat de la requête n°21 :

| num_affected_rows | num_inserted_rows | num_skipped_corrupt_files |
| ----------------- | ----------------- | ------------------------- |
| 0                 | 0                 | 0                         |

Le comptage des lignes de la table :
```sql
-- 22. Compter les lignes après les deux chargements
SELECT count(*) FROM dbxlab.m03.orders_xml;
```

Résultat de la requête n°22 :

| count(1) | 
| -------- |
| 3        |

Lecture du résultat :
- **XML sans bibliothèque** : `read_files` lit le fichier sans bibliothèque externe. Chaque balise `order` devient une ligne, et la balise imprévue `extra` devient une colonne. La valeur `abc` est lue telle quelle : `amount` ne contient pas que des nombres, et `_rescued_data` reste vide.
- **`rowTag` obligatoire** : sans cette option, la lecture est refusée (`XML_ROW_TAG_MISSING`).
- **`COPY INTO` idempotent** : le premier chargement insère 3 lignes, le second 0, et la table en compte toujours 3. Un fichier déjà chargé est ignoré lors des exécutions suivantes.
- **Table sans colonnes** : une table créée sans schéma sert de réceptacle, et `COPY INTO` infère son schéma au chargement grâce à `mergeSchema`.

### Pousser deux mesures en HTTP

**Démarche** : la table cible est créée d'abord, car Zerobus ne la crée pas. Le service principal `dbxlab-m03-writer`, créé à l'initialisation du module, reçoit les droits nécessaires. Il demande ensuite un jeton restreint à l'écriture Zerobus, puis envoie deux mesures par l'API REST. Une requête SQL vérifie enfin leur arrivée dans la table.

Le jeton est demandé avec trois autorisations :
- `USE CATALOG` sur le catalogue
- `USE SCHEMA` sur le schéma
- `SELECT` et `MODIFY` sur la table, avec l'opération `zerobuswrite`

Les commandes (si la variable `SP_CLIENT_APP_ID` n'est plus définie dans votre terminal) :
```bash
# 23. Récupérer l'applicationId du service principal
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m03-writer'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 24. Vérifier l'applicationId
echo $SP_CLIENT_APP_ID
```

Les requêtes SQL (remplacez `<application-id>` par la valeur de la variable `SP_CLIENT_APP_ID`) :
```sql
-- 25. Créer la table sensor
CREATE TABLE dbxlab.m03.sensor (device STRING, temp DOUBLE, ts BIGINT);

-- 26. Donner au service principal le droit d'utiliser le catalogue
GRANT USE CATALOG ON CATALOG dbxlab TO `<application-id>`;

-- 27. Donner au service principal le droit d'utiliser le schéma
GRANT USE SCHEMA ON SCHEMA dbxlab.m03 TO `<application-id>`;

-- 28. Donner au service principal la lecture et l'écriture sur la table
GRANT SELECT, MODIFY ON TABLE dbxlab.m03.sensor TO `<application-id>`;
```

La demande du jeton restreint à Zerobus, puis la vérification de sa longueur :
```bash
# 29. Se placer dans le dossier local du module (inutile si vous y êtes déjà)
cd m03

# 30. Décrire les autorisations demandées pour l'écriture Zerobus
AUTHZ='[
 {"type":"unity_catalog_privileges","privileges":["USE CATALOG"],"object_type":"CATALOG","object_full_path":"dbxlab"},
 {"type":"unity_catalog_privileges","privileges":["USE SCHEMA"],"object_type":"SCHEMA","object_full_path":"dbxlab.m03"},
 {"type":"unity_catalog_privileges","privileges":["SELECT","MODIFY"],"object_type":"TABLE",
  "object_full_path":"dbxlab.m03.sensor","operations":["zerobuswrite"]}
]'

# 31. Demander le jeton du service principal (valable une heure, jamais affiché)
export ZB_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
  -d grant_type=client_credentials \
  -d scope=all-apis \
  -d resource="api://databricks/workspaces/$DBXLAB_WORKSPACE_ID/zerobusDirectWriteApi" \
  --data-urlencode authorization_details="$AUTHZ" | jq -r .access_token)

# 32. Vérifier que le jeton n'est pas vide (un échec donne null, soit 4 caractères)
echo "token length: ${#ZB_TOKEN}"
```

Résultat de la commande n°32 :
```console
$ echo "token length: ${#ZB_TOKEN}"
token length: 3451
```

La construction de l'adresse du point d'accès, puis le relevé de l'heure d'envoi :
```bash
# 33. Construire l'adresse du point d'accès Zerobus
export ZEROBUS_ENDPOINT="https://$DBXLAB_WORKSPACE_ID.zerobus.$DBXLAB_REGION.cloud.databricks.com"

# 34. Noter l'heure d'envoi, en millisecondes
NOW=$(date -u +%s%3N); echo "sent at $NOW"
```

Résultat de la commande n°34 :
```console
$ NOW=$(date -u +%s%3N); echo "sent at $NOW"
sent at 1795598084147
```

L'envoi des deux mesures :
```bash
# 35. Envoyer deux mesures au point d'accès Zerobus (réponse attendue : {} et HTTP 200)
curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
  -d "[{\"device\":\"d1\",\"temp\":21.5,\"ts\":$NOW},{\"device\":\"d2\",\"temp\":19.0,\"ts\":$NOW}]"
```

Résultat de la commande n°35 :
```console
$ curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
>   -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
>   -d "[{\"device\":\"d1\",\"temp\":21.5,\"ts\":$NOW},{\"device\":\"d2\",\"temp\":19.0,\"ts\":$NOW}]"
{}
HTTP 200
```

La requête SQL :
```sql
-- 36. Compter les lignes reçues, et comparer l'heure d'envoi à l'heure de la requête
SELECT count(*) AS n, max(ts) AS last_ts, unix_millis(current_timestamp()) AS now_ms FROM dbxlab.m03.sensor;
```

Résultat de la requête n°36 :

| n   | last_ts       | now_ms        |
| --- | ------------- | ------------- |
| 2   | 1795598084147 | 1795598177023 |

Lecture du résultat :
- **L'envoi** : le point d'accès répond par un JSON vide et le code HTTP 200, comme la documentation l'annonce.
- **L'arrivée** : les deux mesures sont dans la table, sans cluster ni pipeline.
- **Le délai** : la requête a été lancée environ 93 s après l'envoi (`now_ms` − `last_ts`). Ce chiffre donne seulement un plafond au délai de visibilité, que la documentation estime à environ 5 s.

### Le schéma ne bouge pas

**Démarche** : deux enregistrements non conformes sont envoyés à la table `sensor`. Le premier porte un champ `humidity` absent de la table, le second une valeur non numérique dans la colonne `temp`.

Par défaut, Zerobus "rejects records with fields that don't match the target table's schema". Une colonne de secours (rescue column) peut recueillir ces champs au lieu de les perdre. Zerobus ne fait jamais évoluer le schéma de la table.

L'envoi d'une mesure avec un champ absent de la table :
```bash
# 37. Envoyer une mesure avec un champ absent de la table (refus attendu)
curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
  -d '[{"device":"d3","temp":20.0,"ts":1,"humidity":40}]'
```

Résultat de la commande n°37 :
```console
$ curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
>   -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
>   -d '[{"device":"d3","temp":20.0,"ts":1,"humidity":40}]'
{"error_code":"INVALID_PARAMETER_VALUE","message":"Record decoder/encoder error: unrecognized field name 'humidity' at line 1 column 44. Error Code: 4044, Error State: 3."}
HTTP 400
```

L'envoi d'une mesure avec une valeur non numérique :
```bash
# 38. Envoyer une mesure avec une valeur non numérique dans la colonne temp (noter la réponse)
curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
  -d '[{"device":"d4","temp":"chaud","ts":2}]'
```

Résultat de la commande n°38 :
```console
$ curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
>   -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
>   -d '[{"device":"d4","temp":"chaud","ts":2}]'
{"error_code":"INVALID_PARAMETER_VALUE","message":"Record decoder/encoder error: invalid float literal at line 1 column 29. Error Code: 4044, Error State: 3."}
HTTP 400
```

Lecture du résultat :
- **Le champ inconnu** : l'envoi est refusé (HTTP 400, `INVALID_PARAMETER_VALUE`), et le message nomme le champ `humidity`.
- **Le mauvais type** : l'envoi est refusé de la même façon. Le message indique que la valeur n'est pas un nombre décimal valide (`invalid float literal`).
- **La table** : `SELECT count(*) FROM dbxlab.m03.sensor` renvoie toujours 2. Aucune des deux mesures n'a été écrite.
- **Faire évoluer le schéma** : la table doit être modifiée avant les producteurs. La colonne est ajoutée par un `ALTER TABLE`, puis les producteurs envoient le nouveau champ.

# Pipelines déclaratifs : AUTO CDC, vues matérialisées, streaming tables, Designer

## Présentation

**Déclarer plutôt qu'ordonner.** Un pipeline déclaratif décrit des tables et les flux qui les alimentent. Le moteur déduit l'ordre d'exécution, gère les checkpoints (points de reprise) et les reprises, et applique les règles de qualité (expectations). 
Deux objets portent l'essentiel :
- la **streaming table** ne traite que ce qui est arrivé depuis le dernier passage
- la **vue matérialisée** stocke le résultat d'une requête et le rafraîchit, en incrémental quand c'est possible

**AUTO CDC** applique un flux de changements à une table cible, sans `MERGE` écrit à la main. `SEQUENCE BY` fixe l'ordre des changements, quel que soit l'ordre d'arrivée. 
En SCD 1, une mise à jour qui arrive après une mise à jour plus récente de la même clé est ignorée. 
En SCD 2, chaque version porte les colonnes `__START_AT` et `__END_AT`, et `__END_AT` vaut NULL pour la version courante.

**Une streaming table autonome**, créée en Databricks SQL hors de tout pipeline, repose sur un pipeline serverless créé et géré pour elle. Son rafraîchissement "only evaluates new rows that have arrived after the last update" ([documentation officielle](https://docs.databricks.com/aws/en/ldp/dbsql/streaming)). Elle admet des expectations, mais l'onglet `Data quality` du pipeline n'est pas disponible : leurs métriques se lisent dans l'event log (journal d'événements) ([documentation officielle](https://docs.databricks.com/aws/en/ldp/expectations)).

**Savoir avant de créer.** `EXPLAIN CREATE MATERIALIZED VIEW` indique, avant de créer la vue, si son rafraîchissement peut être incrémental : c'est la section `Incremental Update Eligibility`. Un `LIMIT` le rend impossible (`OPERATOR_NOT_INCREMENTALIZABLE`). 
La commande demande le Runtime 17.3 ou plus. Une vue éligible n'est pas pour autant rafraîchie en incrémental : avec la politique `AUTO`, celle par défaut, le modèle de coût peut choisir un recalcul complet.

**Lakeflow Designer** est un outil de préparation de données visuelle, sans code, "backed by production-ready code and fully governed by Unity Catalog". Le code généré est visible. La mise en production passe par Git, les jobs et les Declarative Automation Bundles ([documentation officielle](https://docs.databricks.com/aws/en/designer/)).

## Points d'attention

**Une table, un pipeline.** Un dataset ne se définit qu'une fois : une seule opération, tous pipelines confondus, peut l'alimenter. 
Seule une streaming table alimentée par des append flows (flux en ajout) reçoit plusieurs sources. 
Un pipeline compte au plus 1 000 datasets, mais une mise à jour peut manquer de mémoire avant cette limite. 
`pivot()` n'est pas pris en charge, et le time travel ne vaut que pour les streaming tables. 
Si l'identité d'exécution (run-as) est un groupe, ce doit être un groupe de compte assigné au workspace : ni un groupe local, ni `admins`, `users` ou `account users` ([documentation officielle](https://docs.databricks.com/aws/en/ldp/limitations)).

**Les suppressions ont une durée de vie.** Avec AUTO CDC, une ligne supprimée reste deux jours par défaut dans la table, sous forme de tombstone (marqueur de suppression). Réglez la propriété `pipelines.cdc.tombstoneGCThresholdInSeconds` de la table cible au-delà du retard maximal attendu entre l'arrivée d'un événement et l'exécution du pipeline. C'est surtout vrai avec Auto Loader, qui ne garantit pas l'ordre des fichiers ([documentation d'Auto Loader](https://docs.databricks.com/aws/en/ingestion/cloud-object-storage/auto-loader/)).

**Le renommage de DLT est sans effet sur le code existant.** Selon Databricks, le passage de DLT à Lakeflow pipelines ne demande aucune migration : le code existant fonctionne, et les API Python nommées `dlt` restent utilisables. Databricks recommande toutefois les nouveaux noms, par exemple `from pyspark import pipelines as dp` à la place de `import dlt`. Les SKU classiques commencent toujours par `DLT` ([documentation officielle](https://docs.databricks.com/aws/en/ldp/where-is-dlt)).

Le vrai chantier de migration concerne le schéma virtuel `LIVE`. Ce schéma, propre au mode de publication legacy, est déprécié, et son support est "planned for removal in a future version".
Le passage au mode de publication par défaut est irréversible, et il ne se fait pas par les Declarative Automation Bundles. Il change aussi la résolution des noms : `LIVE` est ignoré, et un nom partiel comme `table1` se résout dans le catalogue et le schéma par défaut du pipeline ([guide de migration](https://docs.databricks.com/aws/en/ldp/migrate-to-dpm)).

**Designer part sans garde-fou documenté.** La documentation de Lakeflow Designer ne donne ni prérequis, ni limites, ni API, ni CLI, et aucune de ses pages n'est consacrée aux limites ([documentation officielle](https://docs.databricks.com/aws/en/designer/)). Le code généré devient du code de l'équipe data, à relire comme tel.

## Lab

**Le mode opératoire des pipelines.** Le code d'un pipeline s'importe comme notebook. Le pipeline se crée avec le champ `schema`, qui remplace `target` (déprécié), et avec `serverless: true`. Il se lance par `databricks pipelines start-update` et se suit par `databricks pipelines get`.

### La source des changements

La table `cdc_src` contient trois changements sur deux clés. Elle sert aux Labs suivants.

Les requêtes SQL :
```sql
-- 1. Créer la table cdc_src
CREATE TABLE dbxlab.m03.cdc_src (id INT, name STRING, city STRING, operation STRING, seq INT);

-- 2. Alimenter la table cdc_src
INSERT INTO dbxlab.m03.cdc_src VALUES
  (1, 'Ana', 'Lyon',   'INSERT', 1),
  (2, 'Bo',  'Nantes', 'INSERT', 2),
  (1, 'Ana', 'Paris',  'UPDATE', 6);
```

### Une mise à jour en retard ne réécrit pas le présent

**Démarche** : un pipeline serverless applique les changements de la table `cdc_src` à deux cibles avec AUTO CDC, l'une en SCD 1, l'autre en SCD 2. Après un premier passage, un changement plus ancien et une suppression sont insérés dans la source, puis le pipeline est relancé. Les deux cibles montrent comment chaque mode traite le retard.

#### Création et premier passage du pipeline

La création du fichier `cdc.sql`, son import et la création du pipeline :
```bash
# 3. Se placer dans le dossier local du module (inutile si vous y êtes déjà)
cd m03

# 4. Créer le fichier cdc.sql, avec deux cibles : SCD 1 et SCD 2
cat > cdc.sql <<'EOF'
CREATE OR REFRESH STREAMING TABLE customers_scd1;
CREATE FLOW apply_cdc_1 AS AUTO CDC INTO customers_scd1
FROM stream(dbxlab.m03.cdc_src)
KEYS (id)
APPLY AS DELETE WHEN operation = 'DELETE'
-- Cette colonne fixe l'ordre des changements, quel que soit l'ordre d'arrivée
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
-- Garder l'historique, avec les colonnes __START_AT et __END_AT
STORED AS SCD TYPE 2;
EOF

# 5. Importer le fichier cdc.sql dans le workspace, comme notebook
databricks workspace import /Workspace/Shared/dbxlab/m03/cdc --file cdc.sql --format SOURCE --language SQL -p dbxlab

# 6. Créer le pipeline dbxlab-m03-cdc (schema remplace target, déprécié ; serverless est la valeur recommandée)
PIP_ID=$(databricks pipelines create -p dbxlab -o json --json '{
  "name": "dbxlab-m03-cdc",
  "catalog": "dbxlab",
  "schema": "m03",
  "serverless": true,
  "development": true,
  "libraries": [{"notebook": {"path": "/Workspace/Shared/dbxlab/m03/cdc"}}],
  "tags": {"project": "dbxlab", "module": "m03"}
}' | jq -r '.pipeline_id')

# 7. Vérifier que l'identifiant n'est pas vide (un échec donne null, soit 4 caractères)
echo "length: ${#PIP_ID}"
```

Résultat de la commande n°7 :
```console
$ echo "length: ${#PIP_ID}"
length: 36
```

Le lancement d'une mise à jour du pipeline :
```bash
# 8. Lancer une mise à jour du pipeline
databricks pipelines start-update $PIP_ID -p dbxlab
```

Résultat de la commande n°8 :
```console
$ databricks pipelines start-update $PIP_ID -p dbxlab
{
  "update_id": "4205e8c8-e84d-47ea-9db9-b50ad4c320f9"
}
```

Le suivi de l'état du pipeline :
```bash
# 9. Suivre l'état du pipeline et de sa dernière mise à jour (attendre COMPLETED)
databricks pipelines get $PIP_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
```

Résultat de la commande n°9 :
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

La lecture de la table `customers_scd1` :
```sql
-- 10. Lire la table customers_scd1
SELECT * FROM dbxlab.m03.customers_scd1 ORDER BY id;
```

Résultat de la requête n°10 :

| id  | name | city   |
| --- | ---- | ------ |
| 1   | Ana  | Paris  |
| 2   | Bo   | Nantes |

La lecture de la table `customers_scd2`, version par version :
```sql
-- 11. Lire la table customers_scd2, version par version
SELECT * FROM dbxlab.m03.customers_scd2 ORDER BY id, __START_AT;
```

Résultat de la requête n°11 :

| id  | name | city   | __START_AT | __END_AT |
| --- | ---- | ------ | ---------- | -------- |
| 1   | Ana  | Lyon   | 1          | 6        |
| 1   | Ana  | Paris  | 6          | null     |
| 2   | Bo   | Nantes | 2          | null     |

#### Un changement en retard et une suppression

Un changement plus ancien que le dernier connu pour Ana (`seq` 5, contre 6) et une suppression de Bo (`seq` 7) sont insérés après coup dans la source. Le pipeline est ensuite relancé.

La requête SQL :
```sql
-- 12. Insérer un changement en retard pour Ana et une suppression de Bo
INSERT INTO dbxlab.m03.cdc_src VALUES (1, 'Ana', 'Lille', 'UPDATE', 5), (2, NULL, NULL, 'DELETE', 7);
```

Les commandes :
```bash
# 13. Relancer une mise à jour du pipeline
databricks pipelines start-update $PIP_ID -p dbxlab

# 14. Suivre l'état du pipeline et de sa dernière mise à jour (attendre COMPLETED)
databricks pipelines get $PIP_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
```

La lecture de la table `customers_scd1` après la mise à jour :
```sql
-- 15. Lire la table customers_scd1 après la mise à jour
SELECT * FROM dbxlab.m03.customers_scd1 ORDER BY id;
```

Résultat de la requête n°15 :

| id  | name | city  |
| --- | ---- | ----- |
| 1   | Ana  | Paris |

La lecture de la table `customers_scd2` après la mise à jour :
```sql
-- 16. Lire la table customers_scd2 après la mise à jour
SELECT * FROM dbxlab.m03.customers_scd2 ORDER BY id, __START_AT;
```

Résultat de la requête n°16 :

| id  | name | city   | __START_AT | __END_AT |
| --- | ---- | ------ | ---------- | -------- |
| 1   | Ana  | Lyon   | 1          | 5        |
| 1   | Ana  | Lille  | 5          | 6        |
| 1   | Ana  | Paris  | 6          | null     |
| 2   | Bo   | Nantes | 2          | 7        |

Lecture du résultat :
- **Le premier passage** : `customers_scd1` garde la dernière valeur de chaque clé, Ana à Paris (`seq` 6). `customers_scd2` garde les deux versions d'Ana. Les colonnes `__START_AT` et `__END_AT` prennent les valeurs de `seq`, la colonne de `SEQUENCE BY`, et `__END_AT` vaut NULL pour la version courante.
- **Le retard en SCD 1** : Ana reste à Paris. Le changement Lille (`seq` 5) est plus ancien que Paris (`seq` 6) : il est ignoré, même s'il est arrivé après.
- **Le retard en SCD 2** : le changement Lille s'insère dans l'historique, à sa place. La version Lyon se termine désormais à 5, Lille couvre l'intervalle de 5 à 6, et Paris reste la version courante.
- **La suppression** : en SCD 1, la ligne de Bo disparaît. En SCD 2, sa version est fermée (`__END_AT` à 7) : l'historique est conservé, mais Bo n'a plus de version courante.

### Une table n'a qu'un pipeline

**Démarche** : un second pipeline, `dbxlab-m03-cdc-bis`, est créé sur le même notebook que le Lab précédent. Il déclare donc les mêmes tables, `customers_scd1` et `customers_scd2`, déjà gérées par le premier pipeline. Le refus est attendu : un dataset ne se définit qu'une fois, tous pipelines confondus ([documentation officielle](https://docs.databricks.com/aws/en/ldp/limitations)).

La création du second pipeline, puis la vérification de son identifiant :
```bash
# 17. Créer le pipeline dbxlab-m03-cdc-bis, sur le même notebook
PIP_BIS_ID=$(databricks pipelines create -p dbxlab -o json --json '{
  "name": "dbxlab-m03-cdc-bis",
  "catalog": "dbxlab",
  "schema": "m03",
  "serverless": true,
  "development": true,
  "libraries": [{"notebook": {"path": "/Workspace/Shared/dbxlab/m03/cdc"}}],
  "tags": {"project": "dbxlab", "module": "m03"}
}' | jq -r '.pipeline_id')

# 18. Vérifier que l'identifiant n'est pas vide (un échec donne null, soit 4 caractères)
echo "length: ${#PIP_BIS_ID}"
```

Résultat de la commande n°18 :
```console
$ echo "length: ${#PIP_BIS_ID}"
length: 36
```

Le lancement d'une mise à jour du second pipeline :
```bash
# 19. Lancer une mise à jour du pipeline (échec attendu)
databricks pipelines start-update $PIP_BIS_ID -p dbxlab
```

Résultat de la commande n°19 :
```console
$ databricks pipelines start-update $PIP_BIS_ID -p dbxlab
{
  "update_id": "512ed9b1-9aa5-473e-bc36-560efadd18f5"
}
```

Le suivi de l'état du second pipeline :
```bash
# 20. Suivre l'état du pipeline et de sa dernière mise à jour
databricks pipelines get $PIP_BIS_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
```

Résultat de la commande n°20 :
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

Le message d'erreur de la mise à jour, relevé dans les journaux du pipeline :

```text
Category: Error
Message: Table `dbxlab`.`m03`.`customers_scd2` is already managed by pipeline .... A table can be managed by only one pipeline at a time. If the pipeline was deleted recently, the table may still be associated with the original pipeline during the pipeline's restoration period.
To manage the table from this pipeline and keep its data, move it to this pipeline by running `ALTER [MATERIALIZED VIEW | STREAMING TABLE] `dbxlab`.`m03`.`customers_scd2` SET TBLPROPERTIES('pipelines.pipelineId' = '...')`, then start an update. See https://docs.databricks.com/aws/en/ldp/move-table for requirements.
Otherwise, use a different table name in this pipeline, or drop `dbxlab`.`m03`.`customers_scd2` if you no longer need its data.
Error class: _LEGACY_ERROR_TEMP_40_TABLE_ALREADY_MANAGED_BY_OTHER_PIPELINE
SQL state: 42P07
```

Lecture du résultat :
- **La création passe, la mise à jour échoue** : la création ne vérifie pas le conflit, et le pipeline obtient un identifiant de 36 caractères. Le conflit n'apparaît qu'à l'exécution, avec une mise à jour à l'état `FAILED`.
- **Un pipeline supprimé garde ses tables un temps** : d'après le message, une table peut rester associée à un pipeline supprimé récemment, pendant sa période de restauration.

### `import dlt` fonctionne toujours

**Démarche** : le même pipeline est écrit deux fois, avec `from pyspark import pipelines as dp`, puis avec `import dlt`. Les deux versions sont importées, créées et lancées en boucle, puis leurs tables sont lues.

La page de référence Python indique : "The `dlt` module has been replaced by the `pyspark.pipelines` module" et "You may still use `dlt`, but Databricks recommends using pipelines" ([documentation officielle](https://docs.databricks.com/aws/en/ldp/developer/python-ref)).

La création des deux fichiers, leur import et la création des deux pipelines :
```bash
# 21. Se placer dans le dossier local du module (inutile si vous y êtes déjà)
cd m03

# 22. Créer le fichier city_dp.py, avec le nouveau module pyspark.pipelines
cat > city_dp.py <<'EOF'
from pyspark import pipelines as dp

@dp.table(comment="Customers per city, new module name")
def city_count_dp():
    return spark.read.table("dbxlab.m03.customers_scd1").groupBy("city").count()
EOF

# 23. Créer le fichier city_dlt.py, avec l'ancien module dlt
cat > city_dlt.py <<'EOF'
import dlt

@dlt.table(comment="Customers per city, legacy module name")
def city_count_dlt():
    return spark.read.table("dbxlab.m03.customers_scd1").groupBy("city").count()
EOF

# 24. Importer les deux fichiers comme notebooks et créer un pipeline pour chacun
for v in dp dlt; do
    databricks workspace import /Workspace/Shared/dbxlab/m03/city_$v --file city_$v.py --format SOURCE --language PYTHON --overwrite -p dbxlab
    PIP_V_ID=$(databricks pipelines create -p dbxlab -o json --json "{
        \"name\": \"dbxlab-m03-city-$v\", \"catalog\": \"dbxlab\", \"schema\": \"m03\", \"serverless\": true, \"development\": true,
        \"tags\": {\"project\": \"dbxlab\", \"module\": \"m03\"},
        \"libraries\": [{\"notebook\": {\"path\": \"/Workspace/Shared/dbxlab/m03/city_$v\"}}]}" | jq -r '.pipeline_id')
    echo "Création du pipeline dbxlab-m03-city-$v ($PIP_V_ID) ..."
done
```

Résultat de la commande n°24 :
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

Le lancement d'une mise à jour des deux pipelines :
```bash
# 25. Lancer une mise à jour des deux pipelines
for v in dp dlt; do
    PIP_V_ID=$(databricks pipelines list-pipelines -p dbxlab -o json \
        | jq -r '.[] | select(.name == "dbxlab-m03-city-'$v'") | .pipeline_id')
    echo "Exécution du pipeline dbxlab-m03-city-$v ($PIP_V_ID)..."
    databricks pipelines start-update $PIP_V_ID -p dbxlab
done
```

Résultat de la commande n°25 :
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

Le suivi de l'état des deux pipelines :
```bash
# 26. Suivre l'état des deux pipelines et de leur dernière mise à jour (attendre COMPLETED)
for v in dp dlt; do
    PIP_V_ID=$(databricks pipelines list-pipelines -p dbxlab -o json \
        | jq -r '.[] | select(.name == "dbxlab-m03-city-'$v'") | .pipeline_id')
    echo "Etat du pipeline dbxlab-m03-city-$v ($PIP_V_ID)..."
    databricks pipelines get $PIP_V_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
done
```

Résultat de la commande n°26 :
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

La lecture de la table `city_count_dp` :
```sql
-- 27. Lire la table city_count_dp
SELECT * FROM dbxlab.m03.city_count_dp;
```

Résultat de la requête n°27 :

| city  | count |
| ----- | ----- |
| Paris | 1     |

La lecture de la table `city_count_dlt` :
```sql
-- 28. Lire la table city_count_dlt
SELECT * FROM dbxlab.m03.city_count_dlt;
```

Résultat de la requête n°28 :

| city  | count |
| ----- | ----- |
| Paris | 1     |

Lecture du résultat :
- **Les deux imports fonctionnent** : les deux pipelines se terminent à l'état `COMPLETED`. Le code écrit avec `import dlt` s'exécute sans modification.
- **Le même résultat** : les deux tables contiennent la même ligne, Paris avec 1 client. Depuis la suppression de Bo, au Lab "Une mise à jour en retard ne réécrit pas le présent", `customers_scd1` ne contient plus qu'Ana, à Paris.
- **Le décorateur** : le Lab garde `@table` dans les deux versions, pour comparer un code identique. Pour une lecture batch comme celle-ci, la table de correspondance de la documentation associe toutefois `@dp.materialized_view`, et réserve `@dp.table` aux streaming tables.

### Savoir avant de créer si le rafraîchissement sera incrémental

**Démarche** : `EXPLAIN CREATE MATERIALIZED VIEW` est lancé deux fois sur la même agrégation de `cdc_src` : d'abord telle quelle, puis terminée par `LIMIT 1`. La sortie dit, pour chacune, si la vue pourrait être rafraîchie en incrémental. Elle dirait aussi si la source devait porter une fonction absente, comme le row tracking.

L'évaluation de la vue sans `LIMIT` :
```sql
-- 29. Évaluer la vue sans LIMIT (rafraîchissement incrémental attendu)
EXPLAIN CREATE MATERIALIZED VIEW dbxlab.m03.mv_city AS
SELECT city, count(*) AS n FROM dbxlab.m03.cdc_src GROUP BY city;
```

Résultat de la requête n°29 :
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

L'évaluation de la même vue avec `LIMIT 1` :
```sql
-- 30. Évaluer la même vue avec LIMIT 1 (OPERATOR_NOT_INCREMENTALIZABLE attendu)
EXPLAIN CREATE MATERIALIZED VIEW dbxlab.m03.mv_city AS
SELECT city, count(*) AS n FROM dbxlab.m03.cdc_src GROUP BY city LIMIT 1;
```

Résultat de la requête n°30 :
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

Lecture du résultat :
- **Sans `LIMIT`** : la vue "can be incrementally refreshed", et la section `Detailed Incrementalization Info` ne signale rien ("No issues detected"). Aucune fonction n'est réclamée sur la source, row tracking compris.
- **Avec `LIMIT 1`** : la vue "cannot be incrementally refreshed". Le motif est `OPERATOR_NOT_INCREMENTALIZABLE` : les opérateurs `GlobalLimit` et `LocalLimit` ne se maintiennent pas en incrémental, et le message conseille de réécrire la requête.


### Une streaming table autonome ne relit que le nouveau

**Démarche** : une streaming table est créée en Databricks SQL sur le dossier `orders` du volume. Ce dossier contient déjà `orders-1.csv`, déposé au Lab "Deux passages, chaque fichier lu une fois". Une expectation écarte les montants négatifs ou nuls. Le fichier `orders-2.csv` est ensuite déposé, puis la table est rafraîchie : seules ses deux lignes doivent s'ajouter.

#### Création de la streaming table

La création de la streaming table, puis sa lecture :
```sql
-- 31. Créer la streaming table orders_st, avec une règle de qualité sur le montant
CREATE OR REFRESH STREAMING TABLE dbxlab.m03.orders_st (
  CONSTRAINT valid_amount EXPECT (amount > 0) ON VIOLATION DROP ROW
) AS SELECT * FROM STREAM read_files(
  '/Volumes/dbxlab/m03/landing/orders/', format => 'csv', header => true);

-- 32. Lire la table orders_st
SELECT * FROM dbxlab.m03.orders_st;
```

Résultat de la requête n°32 :

|order_id|city|amount|_rescued_data|
|---|---|---|---|
|1|Lyon|40|null|
|3|Paris|12|null|

La description de la streaming table :
```sql
-- 33. Décrire la table orders_st (type déduit pour amount)
DESCRIBE TABLE dbxlab.m03.orders_st;
```

Résultat de la requête n°33 :

| col_name      | data_type | comment |
| ------------- | --------- | ------- |
| order_id      | int       | null    |
| city          | string    | null    |
| amount        | int       | null    |
| _rescued_data | string    | null    |

#### Un nouveau fichier, puis un rafraîchissement

Les commandes :
```bash
# 34. Se placer dans le dossier local du module (inutile si vous y êtes déjà)
cd m03

# 35. Déposer le fichier orders-2.csv dans le volume
databricks fs cp orders-2.csv dbfs:/Volumes/dbxlab/m03/landing/orders/orders-2.csv -p dbxlab
```

Les requêtes SQL :
```sql
-- 36. Rafraîchir la streaming table orders_st
REFRESH STREAMING TABLE dbxlab.m03.orders_st;

-- 37. Lire la table orders_st après le rafraîchissement
SELECT * FROM dbxlab.m03.orders_st;
```

Résultat de la requête n°37 :

| order_id | city  | amount | _rescued_data |
| -------- | ----- | ------ | ------------- |
| 4        | Lille | 7      | null          |
| 5        | Lyon  | 30     | null          |
| 1        | Lyon  | 40     | null          |
| 3        | Paris | 12     | null          |

Lecture du résultat :
- **La règle de qualité** : la ligne de Nantes, au montant de -5, est écartée par l'expectation `valid_amount`. Les deux autres lignes de `orders-1.csv` sont chargées.
- **Les types déduits** : pour un CSV, `read_files` déduit par défaut le type des colonnes, d'où `amount` en `int`. Il ajoute aussi par défaut la colonne `_rescued_data`, qui recueille les données non conformes au schéma.
- **Le rafraîchissement n'ajoute que le nouveau** : après le dépôt de `orders-2.csv`, la table compte 4 lignes. Les deux lignes du nouveau fichier s'ajoutent, et celles de `orders-1.csv` ne sont pas chargées une seconde fois.
- **Les lignes écartées ne laissent pas de trace dans la table** : leur nombre se lit dans l'event log du pipeline qui porte la table.

### Une préparation visuelle et son code

**Démarche** : une préparation visuelle est créée dans Lakeflow Designer sur `dbxlab.m03.customers_scd1`, avec un filtre et une agrégation par ville. Le fichier exporté montre ce que Designer enregistre pour chaque étape. La préparation est ensuite programmée comme un job, dont la tâche est lue par la CLI.

#### Création de la préparation dans l'interface

Les étapes, depuis la page d'accueil du workspace :
1. Cliquez sur le menu `Analytics > Visual Data Prep`.
2. Cliquez sur `New > New visual data prep`.
3. Renommez l'onglet en `dbxlab-m03-designer`.
4. Ajoutez les opérations suivantes, en validant chacune par le bouton `Apply` :
    1. la lecture de la table `dbxlab.m03.customers_scd1` ;
    2. un filtre : `city IS NOT NULL` ;
    3. une agrégation sur les données filtrées : `count by city`.
5. Cliquez sur le bouton `Option`, à gauche du bouton `Run all`.
6. Sélectionnez `File > Export` pour télécharger le fichier.
7. Ouvrez le fichier téléchargé, `dbxlab-m03-designer.designer.ipynb`, dans votre éditeur de code.

Le code généré de chaque opération s'affiche aussi dans l'interface, par `view generated code`.

La préparation après l'étape 4 :
[![Visual Data Prep, projet dbxlab-m03-designer : customers_scd1 vers filter_City_notnull puis agg_by_city, qui regroupe par ville et compte les lignes](/blog/web/20270109_Blog_Databricks2026_M03_01.png "Préparation visuelle des données après l'étape 4")](/blog/web/20270109_Blog_Databricks2026_M03_01.png) 

Extraits du fichier téléchargé, une opération par bloc :
```python
# Partie concernant l'item "customers_scd1"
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

# Génération de 1190 lignes python (imports, variables, fonctions, ...) pour Visual Data Prep
```

```python
# Partie concernant l'item "filter_City_notnull"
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

# Génération de 176 lignes python (imports, variables, fonctions, ...) pour Visual Data Prep
```

```python
# Partie concernant l'item "agg_by_city"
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

# Génération de 174 lignes python (imports, variables, fonctions, ...) pour Visual Data Prep
```

#### La même préparation mise en production

Les étapes, depuis l'éditeur de la préparation :
1. Cliquez sur `Run all` pour une exécution de test.
2. Cliquez sur `Schedule`, puis renseignez les champs suivants :
    1. `Job name` : `dbxlab-m03-designer`, et `Simple` ;
    2. `Schedule` : `Every 1 Day` ;
    3. `Compute` : `Serverless` ;
    4. `Performance optimized` : `false`.
3. Cliquez sur `Create`.
4. Cliquez sur `Run now` pour lancer une première exécution.

La récupération et la vérification de l'identifiant du job :
```bash
# 38. Récupérer l'identifiant du job dbxlab-m03-designer
JOB_ID=$(databricks jobs list --name dbxlab-m03-designer -p dbxlab -o json | jq -r '.[] | .job_id')

# 39. Vérifier que l'identifiant n'est pas vide
echo "length: ${#JOB_ID}"
```

Résultat de la commande n°39 :
```console
$ echo "length: ${#JOB_ID}"
length: 15
```

La lecture de la tâche du job :
```bash
# 40. Lire la tâche du job, sans ses paramètres
databricks jobs get $JOB_ID -p dbxlab -o json | jq '.settings.tasks[] | del(.notebook_task.base_parameters)'
```

Résultat de la commande n°40 :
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

Lecture du résultat :
- **Le fichier est un notebook** : chaque préparation est enregistrée dans un fichier `*.designer.ipynb`. Chaque opération y est décrite par un bloc de configuration (identifiant, modèle, réglages, entrée), suivi du code Python généré : 1 190 lignes pour la lecture de la table, 176 pour le filtre et 174 pour l'agrégation.
- **Les opérations sont chaînées** : le filtre lit la sortie `data` de la source, et l'agrégation lit la sortie `filtered_data` du filtre.
- **Le job est une tâche notebook** : la tâche est un `notebook_task` qui pointe vers le fichier `*.designer.ipynb`. L'interface des jobs l'affiche pourtant comme une tâche `Visual data prep`, et un bundle la déclare aussi par `notebook_task`.
- **Aucun calcul déclaré dans la tâche** : ni `existing_cluster_id` ni `new_cluster`, conformément au choix `Serverless`.
- **Un fichier personnel** : le fichier reste dans le dossier de son auteur. Pour la mise en production, la documentation passe par Git, les jobs et les Declarative Automation Bundles.

# Traitement temps réel : le Real-Time mode

## Présentation

**Deux produits sous un nom.** À fin novembre 2026, le Real-Time mode est GA à deux endroits :
- dans Structured Streaming, sur calcul classique, en mode d'accès dédié ou standard (Python seulement en standard), avec le Runtime 16.4 LTS ou plus ([notes de version de mars 2026](https://docs.databricks.com/aws/en/release-notes/product/2026/march))
- dans les pipelines Lakeflow, sur calcul classique et serverless ([notes de version d'octobre 2026](https://docs.databricks.com/aws/en/release-notes/product/2026/october)).
    - de plus, plusieurs flux temps réel dans un même pipeline serverless restent en Beta


**Ce qu'il change.** Le micro-batch traite les données par lots successifs : la latence est celle du lot. 
Le Real-Time mode exécute des batchs longs, de cinq minutes par défaut, et traite les données dès leur arrivée. 
Toutes les étapes de la requête sont planifiées en même temps, et les données passent de l'une à l'autre par un shuffle (redistribution) en flux. 
La documentation annonce un mode "up to 100x faster than micro-batch mode" ([documentation officielle](https://docs.databricks.com/aws/en/structured-streaming/real-time)).

**Ce qu'il exige.** Sur calcul classique, la configuration est la suivante ([documentation officielle](https://docs.databricks.com/aws/en/structured-streaming/real-time/setup)) :
- le Runtime 16.4 LTS ou plus
- le mode d'accès dédié, ou standard pour Python seulement 
- ni autoscaling, ni Photon, ni instances spot
- `spark.databricks.streaming.realTimeMode.enabled` à `true` 
- le mode de sortie `update`

## Points d'attention

**Delta n'y est ni source ni sortie.** En requête Structured Streaming directe, les sources sont Kafka, Event Hubs, Kinesis et MSK. 
Les sorties sont Kafka, Event Hubs et toute cible écrite par `forEachWriter`. 
Delta n'est accepté ni en source ni en sortie, et ni `forEachBatch` ni les fenêtres de session ne sont pris en charge. 
La faible latence vaut donc pour un flux de Kafka vers Kafka, ou vers un `forEachWriter`. Elle ne vaut pas pour une table Delta lue par un tableau de bord.

**Pas de serverless hors des pipelines.** "Real-time mode in Structured Streaming requires classic compute" : les notebooks et les jobs serverless ne l'acceptent pas. En serverless, le Real-Time mode n'existe que dans les pipelines Lakeflow.

**Les chiffres viennent de l'éditeur.** Le billet d'annonce avance des latences sous 100 ms, une réduction de plus de 80 % chez Coinbase et un moteur "up to 92% faster" que Flink ([annonce](https://www.databricks.com/blog/announcing-general-availability-real-time-mode-apache-spark-structured-streaming-databricks)).

**Le calcul dédié tourne en permanence.** Le Real-Time mode demande des ressources de calcul dédiées. Le nombre d'emplacements de tâches disponibles doit être au moins égal au nombre de tâches de toutes les étapes d'un batch. Sans autoscaling, un flux permanent coûte un cluster allumé en continu.

## Lab

### Le Real-Time mode sur une fausse source temps réel

**Démarche** : un cluster classique est créé pour le Real-Time mode : nœud unique, mode d'accès dédié, Runtime 18 LTS, Photon désactivé, arrêt après 10 minutes. Dans un notebook rattaché à ce cluster, une source `rate`, qui génère des lignes sans système externe, est lue en Real-Time mode. La progression d'un batch est ensuite relevée.

#### Création du cluster

Les commandes :
```bash
# 1. Se placer dans le dossier local du module (inutile si vous y êtes déjà)
cd m03

# 2. Récupérer l'utilisateur courant
ME=$(databricks current-user me -p dbxlab -o json | jq -r .userName)

# 3. Créer le fichier dbxlab-m03-rtm.json, qui décrit le cluster
#    - DEDICATED : un seul utilisateur ; runtime_engine STANDARD : Photon désactivé
#    - spark_conf : active le Real-Time mode ; nœud unique : pas d'autoscaling
#    - m5d.large : 2 vCPU, soit 2 emplacements de tâches pour les 2 partitions de la source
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

# 4. Créer le cluster
databricks clusters create --json @"dbxlab-m03-rtm.json" -p dbxlab -o json | jq '{cluster_id}'
```

Résultat de la commande n°4 :
```console
$ databricks clusters create --json @"dbxlab-m03-rtm.json" -p dbxlab -o json | jq '{cluster_id}'
{
  "cluster_id": "1123-145522-6qs99fld"
}
```

#### Le flux en Real-Time mode

Le code Python à exécuter dans un notebook rattaché au cluster `dbxlab-m03-rtm` :
```python
# 5. Lire une source rate sur deux partitions et l'afficher en Real-Time mode
inputDF = (spark.readStream.format("rate")
           # Deux partitions, donc deux tâches en parallèle
           .option("numPartitions", 2)
           # Une ligne générée par seconde
           .option("rowsPerSecond", 1)
           .load())

display(inputDF.writeStream
    .format("console")
    # Le Real-Time mode n'accepte que le mode update
    .outputMode("update")
    # Trigger temps réel, avec des batchs de 5 secondes
    .trigger(realTime="5 seconds")
    .start())
```

Arrêtez la cellule après une minute.

> [!Warning]
> Sans `outputMode`, `writeStream` utilise le mode `append`. Le Real-Time mode n'accepte que le mode `update` ([documentation officielle](https://docs.databricks.com/aws/en/structured-streaming/real-time/reference)).

Résultat de l'exécution (progression d'un batch, vue "Raw data" du flux) :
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

Lecture du résultat :
- **Des batchs de 5 secondes** : le batch n°8 dure 5 161 ms (`batchDuration`), pour un trigger `realTime="5 seconds"`. Il traite 5 lignes, soit une par seconde.
- **Une latence de l'ordre de la milliseconde** : la section `latencies` donne un P99 de 1 ms, pour le traitement comme de bout en bout, et une attente nulle dans la source.

### Le Real-Time mode refusé en serverless

**Démarche** : la même source `rate` est lue dans un notebook serverless. Le réglage qui active le Real-Time mode est d'abord forcé dans la session, puis le flux est lancé avec le même trigger temps réel. Deux refus sont attendus.

Le code Python à exécuter dans un notebook serverless, une cellule par numéro :
```python
# 6. Lire la même source rate, sur deux partitions
inputDF = (spark.readStream.format("rate")
           .option("numPartitions", 2)
           .option("rowsPerSecond", 1)
           .load())

# 7. Activer le Real-Time mode dans la session (refus attendu)
spark.conf.set("spark.databricks.streaming.realTimeMode.enabled", "true")

# 8. Lancer le flux avec un trigger temps réel (refus attendu)
display(inputDF.writeStream # expected: refused on serverless
    .format("console")
    .outputMode("update")
    .trigger(realTime="5 seconds") # C'est ici que Serverless bloque
    .start())
```

Résultat de l'exécution n°7 :
```text
spark.conf.set("spark.databricks.streaming.realTimeMode.enabled", "true")
[CONFIG_NOT_AVAILABLE.WITHOUT_SUGGESTION] Configuration spark.databricks.streaming.realTimeMode.enabled is not available. SQLSTATE: 42K0I
```

Résultat de l'exécution n°8 :
```text
display(inputDF.writeStream # expected: refused on serverless
    .format("console")
    .outputMode("update")
    .trigger(realTime="5 seconds") # C'est ici que Serverless bloque
    .start())
[UC_COMMAND_NOT_SUPPORTED_IN_SHARED_ACCESS_MODE] The command(s): Real Time Mode (RealTimeTrigger) are not supported for Unity Catalog clusters in shared access mode. Use single user access mode instead. SQLSTATE: 0AKUC
```

Lecture du résultat :
- **Le réglage refusé** : `spark.databricks.streaming.realTimeMode.enabled` n'est pas disponible en serverless (`CONFIG_NOT_AVAILABLE`). Le Real-Time mode ne s'active donc pas depuis la session.
- **Le trigger refusé** : `.trigger(realTime=...)` échoue avec `UC_COMMAND_NOT_SUPPORTED_IN_SHARED_ACCESS_MODE`.


# Orchestration et observabilité : Lakeflow Jobs, event log, tables système

## Présentation

**Lakeflow Jobs** orchestre des tâches organisées en graphe, lancées par un déclencheur temporel ou événementiel. 
Un workspace accepte jusqu'à 2 000 exécutions de tâches simultanées, et un job jusqu'à 1 000 tâches ([documentation officielle](https://docs.databricks.com/aws/en/jobs/)). 

**Désactiver une tâche sans la supprimer.** Une tâche désactivée est sautée à l'exécution. Sa configuration et son historique sont conservés, ce qui permet de la réactiver sans la recréer.

**Désactiver une tâche touche l'aval.** Une tâche désactivée se termine avec le code `Disabled`. Chaque tâche aval est alors évaluée selon sa condition `Run if` ([documentation officielle](https://docs.databricks.com/aws/en/jobs/disabled-tasks)) :
- en `ALL_SUCCESS`, la condition par défaut, la tâche aval ne s'exécute pas : elle est désactivée à son tour pour cette exécution ;
- en `ALL_DONE`, la tâche aval s'exécute : la tâche désactivée compte comme terminée ;
- une tâche `If/else` ou `For each` échoue si la tâche qui lui fournit sa condition ou ses valeurs d'entrée est désactivée.

**Déclencher sur une donnée.** Un déclencheur `table_update` surveille jusqu'à 25 tables. Il accepte les tables managées Delta et Iceberg, les tables externes Delta, les vues matérialisées, les streaming tables, ainsi que les vues et les metric views qui ne reposent que sur des tables prises en charge. 
Le principal "Run as" (l'identité qui exécute le job) doit avoir `SELECT` sur chaque table. Sinon, le déclencheur ne peut pas être évalué et le job ne part pas.

**Deux sources d'observabilité** :
- L'**event log** (journal d'événements) d'un pipeline se lit avec `event_log({ TABLE(nom) | pipeline_id })`. Les métriques d'expectations figurent dans les événements `flow_progress`. La fonction ne peut être appelée que par le propriétaire de la streaming table ou de la vue matérialisée ([documentation de la fonction](https://docs.databricks.com/aws/en/sql/language-manual/functions/event_log), [suivi de l'event log](https://docs.databricks.com/aws/en/ldp/monitor-event-logs)).
- Les **tables système** de `system.lakeflow` sont au nombre de six : `jobs`, `job_tasks`, `job_run_timeline`, `job_task_run_timeline`, `pipelines` et `pipeline_update_timeline`. Les enregistrements arrivent "typically within one hour" (en général dans l'heure). La rétention est de 395 jours par défaut, sauf pour `pipelines`, conservée sans limite. 
À fin novembre 2026, les tables système des pipelines sont GA et la table système des événements de pipeline, `system.lakeflow_pipeline_events_preview.pipeline_events`, est en Beta.

## Points d'attention

**Le propriétaire seul voit la qualité.** Pour suivre la qualité des données au-delà du propriétaire d'un pipeline, il faut passer par la table système `pipeline_events`, en Beta, ou par une copie de l'event log. Dans `pipeline_events`, le champ `details` peut être raccourci pour les tables de plus de 2 500 colonnes ou les flux de plus de 1 000 expectations.

**L'heure de latence compte.** Une alerte construite sur `system.lakeflow` peut arriver avec environ une heure de retard. Pour réagir à un échec, la notification du job reste la voie directe.

## Lab

### Une tâche désactivée et ce qu'elle entraîne

**Démarche** : un job de trois tâches est créé. La tâche `a` est désactivée. Les tâches `b` et `c` dépendent de `a` : `b` avec la condition par défaut `ALL_SUCCESS`, `c` avec `ALL_DONE`. Le job est lancé une fois, puis l'état de chaque tâche est relevé.

La création du notebook et du job, puis la vérification de son identifiant :
```bash
# 1. Se placer dans le dossier local du module (inutile si vous y êtes déjà)
cd m03

# 2. Créer un notebook minimal, réduit à son en-tête
echo "# Databricks notebook source" > noop.py

# 3. Importer le notebook dans le dossier partagé du module
databricks workspace import /Workspace/Shared/dbxlab/m03/noop --file noop.py --format SOURCE --language PYTHON --overwrite -p dbxlab

# 4. Créer le fichier job-disabled.json, qui décrit le job
#    - a : désactivée
#    - b : condition par défaut ALL_SUCCESS
#    - c : condition ALL_DONE, une tâche désactivée compte comme terminée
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

# 5. Créer le job et garder son identifiant
JOB_ID=$(databricks jobs create --json @job-disabled.json -p dbxlab -o json | jq -r '.job_id')

# 6. Vérifier que l'identifiant n'est pas vide
echo "length: ${#JOB_ID}"
```

Résultat de la commande n°6 :
```console
$ echo "length: ${#JOB_ID}"
length: 15
```

Le lancement du job :
```bash
# 7. Lancer le job et attendre la fin de l'exécution
databricks jobs run-now $JOB_ID -p dbxlab -o json | jq '{run_id, state}'
```

Résultat de la commande n°7 :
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

La lecture de l'état de chaque tâche de la dernière exécution :
```bash
# 8. Récupérer l'identifiant de l'exécution, la plus récente du job
RUN_ID=$(databricks jobs list-runs --job-id $JOB_ID -p dbxlab -o json | jq -r '.[0].run_id')

# 9. Lire l'état de chaque tâche de l'exécution
databricks jobs get-run $RUN_ID -p dbxlab -o json | jq '.tasks[] | {task_key, state}'
```

Résultat de la commande n°9 :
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

Lecture du résultat :
- **La tâche désactivée est sautée** : `a` passe en `SKIPPED`, avec le résultat `DISABLED` et le message "The task was disabled.". Elle reste dans le graphe du job.
- **`b` est désactivée par propagation** : en `ALL_SUCCESS`, une tâche désactivée ne compte pas comme réussie. `b` prend le même état `SKIPPED`/`DISABLED`, et son message conseille une condition comme "All done".
- **`c` s'exécute** : en `ALL_DONE`, la tâche désactivée compte comme terminée. `c` se termine en `SUCCESS`.
- **Le job réussit quand même** : l'exécution se termine en `SUCCESS`, alors que deux tâches sur trois n'ont pas tourné. Un suivi limité à l'état du job ne voit pas ce qui a été sauté.

### Un job lancé par la mise à jour d'une table

**Démarche** : un job est créé avec un déclencheur `table_update` sur la table `dbxlab.m03.orders_xml`. Sa seule tâche est une condition toujours vraie, qui ne demande aucun calcul. L'heure est relevée, une ligne est insérée dans la table, puis les exécutions du job sont listées.

#### Création du job

Les commandes :
```bash
# 10. Se placer dans le dossier local du module (inutile si vous y êtes déjà)
cd m03

# 11. Créer le fichier job-trigger.json, qui décrit le job
#    - table_update : lancer le job quand les données de la table changent
#    - min_time_between_triggers_seconds : attendre 60 secondes au moins après la fin de l'exécution précédente
cat > job-trigger.json <<'EOF'
{"name": "dbxlab-m03-on-update",
 "tags": {"project": "dbxlab", "module": "m03"},
 "trigger": {"pause_status": "UNPAUSED",
             "table_update": {"table_names": ["dbxlab.m03.orders_xml"],
                              "condition": "ANY_UPDATED",
                              "min_time_between_triggers_seconds": 60}},
 "tasks": [{"task_key": "noop", "condition_task": {"op": "EQUAL_TO", "left": "1", "right": "1"}}]}
EOF

# 12. Créer le job et garder son identifiant
JOB_ID=$(databricks jobs create --json @job-trigger.json -p dbxlab -o json | jq -r '.job_id')

# 13. Relever l'heure UTC avant de modifier la table
date -u +%T
```

Résultat de la commande n°13 :
```console
$ date -u +%T
15:47:43
```

#### Mise à jour de la table

La requête SQL :
```sql
-- 14. Insérer une ligne dans la table surveillée
INSERT INTO dbxlab.m03.orders_xml (id, amount) VALUES (4, 9);
```

Résultat de la requête n°14 :

| num_affected_rows | num_inserted_rows |
| ----------------- | ----------------- |
| 1                 | 1                 |

#### Exécution déclenchée

La commande, à relancer jusqu'à ce qu'une exécution apparaisse :
```bash
# 15. Lister les exécutions du job
databricks jobs list-runs --job-id $JOB_ID -p dbxlab -o json | jq '.[] | {run_id, start_time, trigger}'
```

Résultat de la commande n°15 :
```console
$ databricks jobs list-runs --job-id $JOB_ID -p dbxlab -o json | jq '.[] | {run_id, start_time, trigger}'
{
  "run_id": 3324022881914,
  "start_time": 1795448897073,
  "trigger": "TABLE"
}
```

Lecture du résultat :
- **Un lancement par la table** : `trigger` vaut `TABLE`. L'exécution vient du déclencheur `table_update`, et non d'un lancement manuel.
- **Une demi-minute de délai** : l'heure relevée avant l'insertion est 15:47:43 UTC. Le `start_time`, en millisecondes depuis le 1970-01-01, correspond à 15:48:17 UTC. Le job est donc parti moins de 34 secondes après l'insertion.

> [!Note]
> Le déclencheur surveille les changements de données. Une mise à jour, un `MERGE` ou une suppression lance aussi le job, comme l'insertion de ce Lab ([documentation officielle](https://docs.databricks.com/aws/en/jobs/trigger-table-update)).

### L'event log compte les lignes écartées, pour son seul propriétaire

**Démarche** : l'event log de la streaming table `orders_st` est d'abord lu par son propriétaire, sur le warehouse `dbxlab-wh`. 
Le service principal `dbxlab-m03-writer` reçoit ensuite le droit de lire la table et celui d'utiliser le warehouse. 
Il lance deux requêtes par l'API Statement Execution : la lecture de la table, puis celle de son event log. Le refus de la seconde est attendu.

#### En tant que propriétaire

La lecture des métriques des expectations, à exécuter sur `dbxlab-wh` :
```sql
-- 16. Lire les métriques des expectations dans l'event log de orders_st
SELECT timestamp, details:flow_progress:data_quality:expectations
FROM event_log(TABLE(dbxlab.m03.orders_st))
WHERE event_type = 'flow_progress';
```

Résultat de la requête n°16 :

| timestamp                | expectations                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------ |
| 2026-11-23T14:31:28.309Z | null                                                                                             |
| 2026-11-23T14:31:29.390Z | null                                                                                             |
| 2026-11-23T14:31:45.140Z | [{"name":"valid_amount","dataset":"dbxlab.m03.orders_st","passed_records":2,"failed_records":0}] |
| 2026-11-23T14:31:45.235Z | null                                                                                             |
| 2026-11-23T14:28:45.057Z | null                                                                                             |
| 2026-11-23T14:28:51.997Z | [{"name":"valid_amount","dataset":"dbxlab.m03.orders_st","passed_records":2,"failed_records":1}] |
| 2026-11-23T14:28:52.088Z | null                                                                                             |

Le droit de lecture sur la table, donné au service principal sur `dbxlab-wh` (remplacez `<application-id>` par la valeur de la variable `SP_CLIENT_APP_ID`) :
```sql
-- 17. Donner au service principal le droit de lire la table orders_st
GRANT SELECT ON TABLE dbxlab.m03.orders_st TO `<application-id>`;
```

#### En tant que service principal

Les commandes utilisent les variables `DBXLAB_WORKSPACE_URL`, `SP_CLIENT_APP_ID` et `SP_CLIENT_SECRET` du Lab d'initialisation. Si elles ne sont plus définies, reprenez les commandes n°11, n°13, n°15 et n°17 de ce Lab, sans la n°12, qui recréerait le service principal.

Le droit `CAN_USE` sur le warehouse, donné au service principal :
```bash
# 18. Récupérer l'identifiant du warehouse dbxlab-wh
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 19. Donner au service principal le droit CAN_USE sur le warehouse
databricks permissions update warehouses $WH_ID -p dbxlab --json \
  '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'
```

Résultat de la commande n°19 :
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

La demande du jeton du service principal, puis le comptage des lignes de `orders_st` :
```bash
# 20. Obtenir un jeton d'accès OAuth pour le service principal, sans l'afficher
export SP_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
  -d grant_type=client_credentials -d scope=all-apis | jq -r .access_token)

# 21. Compter les lignes de orders_st en tant que service principal (accès attendu)
curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
  -H "Content-Type: application/json" -d '{
    "warehouse_id": "'$WH_ID'",
    "statement": "SELECT count(*) FROM dbxlab.m03.orders_st",
    "wait_timeout": "30s"}' | jq '{state: .status.state, result: .result.data_array}'
```

Résultat de la commande n°21 :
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

La lecture de l'event log par le service principal :
```bash
# 22. Lire l'event log de orders_st en tant que service principal (refus attendu)
curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
  -H "Content-Type: application/json" -d '{
    "warehouse_id": "'$WH_ID'",
    "statement": "SELECT count(*) FROM event_log(TABLE(dbxlab.m03.orders_st))",
    "wait_timeout": "30s"}' | jq '{state: .status.state, error: .status.error}'
```

Résultat de la commande n°22 :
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

Lecture du résultat :
- **Un bilan par rafraîchissement** : à 14:28:51, l'expectation `valid_amount` laisse passer 2 lignes et en écarte 1, le montant de -5 vu dans le Lab de la streaming table autonome. À 14:31:45, 2 lignes passent et aucune n'est écartée. Les autres événements `flow_progress` n'ont pas de bilan de qualité (`null`). Les lignes ne sont pas triées, car la requête n'a pas d'`ORDER BY`.
- **Le service principal lit la table** : il a `SELECT` sur la table, `USE CATALOG` et `USE SCHEMA` (donnés dans le Lab "Pousser deux mesures en HTTP") et `CAN_USE` sur le warehouse. Le comptage aboutit : 4 lignes, soit les 2 + 2 lignes gardées.
- **Mais pas son event log** : la même identité reçoit `PERMISSION_DENIED`. La fonction `event_log()` "can be called only by the owner of a streaming table or materialized view". Le droit `SELECT` sur la table ne suffit pas.

### Ce que les tables système retiennent

**Démarche** : les tables système de `system.lakeflow` sont interrogées pour retrouver la dernière mise à jour du pipeline `dbxlab-m03-cdc`, celle qui a intégré le changement en retard, et l'exécution du job `dbxlab-m03-disabled`. Les enregistrements arrivent en général dans l'heure : lancées trop tôt, les requêtes renvoient un résultat vide ou incomplet.

La dernière mise à jour du pipeline, à lire sur `dbxlab-wh` (remplacez `<pipeline_id>` par l'identifiant du pipeline `dbxlab-m03-cdc`, la variable `PIP_ID` de son Lab) :
```sql
-- 23. Lire la dernière mise à jour du pipeline dbxlab-m03-cdc
SELECT update_id, update_type, trigger_type, result_state, period_start_time, period_end_time
FROM system.lakeflow.pipeline_update_timeline
WHERE pipeline_id = '<pipeline_id>'
ORDER BY period_start_time DESC
LIMIT 1;
```

Résultat de la requête n°23 :

| update_id                            | update_type | trigger_type | result_state | period_start_time        | period_end_time          |
| ------------------------------------ | ----------- | ------------ | ------------ | ------------------------ | ------------------------ |
| 110106b6-4a54-4a6d-83c4-a07c02777043 | REFRESH     | API_CALL     | COMPLETED    | 2026-11-25T10:45:36.521Z | 2026-11-25T10:46:10.543Z |

Les tâches du job, à lire sur `dbxlab-wh` (remplacez `<job_id>` par l'identifiant du job `dbxlab-m03-disabled`, affiché dans la page du job) :
```sql
-- 24. Lister les tâches exécutées par le job dbxlab-m03-disabled
SELECT job_run_id, task_key, result_state, termination_code, period_start_time
FROM system.lakeflow.job_task_run_timeline
WHERE job_id = '<job_id>'
ORDER BY period_start_time, task_key;
```

Résultat de la requête n°24 :

| job_run_id      | task_key | result_state | termination_code | period_start_time        |
| --------------- | -------- | ------------ | ---------------- | ------------------------ |
| 151710977909114 | a        | SKIPPED      | DISABLED         | 2026-11-25T18:06:12.793Z |
| 151710977909114 | b        | SKIPPED      | DISABLED         | 2026-11-25T18:06:12.795Z |
| 151710977909114 | c        | SUCCEEDED    | SUCCESS          | 2026-11-25T18:06:12.796Z |

Lecture du résultat :
- **La mise à jour du pipeline** : la table garde son type (`REFRESH`), son origine (`API_CALL`, la commande `start-update`), son état final et sa durée, ici 34 secondes. La commande `pipelines get` du Lab ne donnait que l'état et l'heure de création.
- **L'exécution du job** : le `job_run_id` est celui renvoyé par `run-now` au Lab "Une tâche désactivée et ce qu'elle entraîne". On y retrouve les états de `get-run` : `a` et `b` sautées avec le code `DISABLED`, `c` réussie.
- **Un horodatage par tâche** : les trois tâches démarrent à 3 millisecondes d'écart. `a` et `b` sont sautées sans s'exécuter, et `c` démarre aussitôt, sans attendre.
- **Une trace qui ne dépend pas de l'objet** : ces lignes se lisent par identifiant, sans appel à l'API du job ou du pipeline. Elles restent lisibles après le nettoyage du module, qui supprime le job et le pipeline : une suppression s'enregistre comme une nouvelle ligne, et ces tables gardent 395 jours d'historique par défaut.

# Nettoyage du module

Le nettoyage supprime ce que le module a créé :
- les pipelines, dont celui du connecteur, `dbxlab_m03_rnacentral_pipeline`
- les jobs `dbxlab-m03-designer`, `dbxlab-m03-disabled` et `dbxlab-m03-on-update`
- le cluster `dbxlab-m03-rtm`
- les notebooks du dossier partagé et le fichier de la préparation visuelle
- le service principal `dbxlab-m03-writer`
- le schéma `dbxlab.m03`, le catalogue étranger et la connexion `dbxlab_m03_rnacentral`
- le répertoire et les variables d'environnement du poste.

Le warehouse `dbxlab-wh` est seulement arrêté, car il sert à tout le parcours.

Les commandes :
```bash
# 1. Supprimer les pipelines du module (noms contenant dbxlab et m03, dont dbxlab_m03_rnacentral_pipeline)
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

# 2. Supprimer les jobs du module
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

# 3. Supprimer définitivement le cluster classique du module, s'il existe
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

# 4. Supprimer le dossier partagé du module et ses notebooks
databricks workspace delete /Workspace/Shared/dbxlab/m03 --recursive -p dbxlab

# 5. Récupérer l'utilisateur courant
ME=$(databricks current-user me -p dbxlab -o json | jq -r .userName)

# 6. Supprimer le fichier de la préparation visuelle, enregistré dans le dossier personnel
databricks workspace delete "/Users/$ME/dbxlab-m03-designer.designer.ipynb" -p dbxlab

# 7. Supprimer le service principal du module, au niveau du compte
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

Les requêtes SQL, à exécuter sur le warehouse `dbxlab-wh` avant son arrêt :
```sql
-- 8. Supprimer le schéma m03 avec ses tables, son volume et ses fichiers
DROP SCHEMA IF EXISTS dbxlab.m03 CASCADE;

-- 9. Supprimer le catalogue étranger (aucune donnée n'y a été copiée)
DROP CATALOG IF EXISTS dbxlab_m03_rnacentral CASCADE;

-- 10. Supprimer la connexion à la base externe
DROP CONNECTION IF EXISTS dbxlab_m03_rnacentral;
```

Les commandes :
```bash
# 11. Récupérer l'identifiant du SQL warehouse
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 12. Arrêter le SQL warehouse (il est conservé pour les modules suivants)
databricks warehouses stop "$WH_ID" -p dbxlab

# 13. Supprimer le répertoire local du module
cd ..
rm -rf m03

# 14. Supprimer les variables d'environnement du module
unset DBXLAB_WORKSPACE_URL DBXLAB_WORKSPACE_ID DBXLAB_REGION ZEROBUS_ENDPOINT
unset SP_CLIENT_APP_ID SP_CLIENT_ID SP_CLIENT_SECRET SP_TOKEN ZB_TOKEN
unset WH_ID PAYLOAD NOW ME PIP_ID PIP_BIS_ID PIP_V_ID JOB_ID RUN_ID
```

# Synthèse

## Ce que nous avons fait

Dans ce module, nous avons :
- copié une table PostgreSQL externe avec un connecteur query-based, sans ligne écartée, car aucun curseur n'était NULL
- chargé des fichiers JSON en deux passages par Auto Loader, chaque fichier n'étant lu qu'une fois, vu un champ nouveau rangé dans `_rescued_data` en mode `rescue`, et vu un notebook serverless refuser un trigger continu
- lu un fichier XML avec `read_files`, sans bibliothèque, puis chargé ce fichier deux fois par `COPY INTO` sans créer de doublon
- poussé deux mesures en HTTP dans une table par Zerobus, avec un service principal en OAuth M2M, puis vu un champ inconnu et un mauvais type refusés sans que rien soit écrit 
- écrit un flux AUTO CDC en SCD 1 et en SCD 2, et vu un changement en retard ignoré en SCD 1, mais inséré à sa place dans l'historique en SCD 2
- créé sans erreur un second pipeline sur les mêmes tables, puis vu sa mise à jour échouer, car une table n'est gérée que par un seul pipeline
- exécuté le même pipeline avec `from pyspark import pipelines as dp` et avec `import dlt`, pour le même résultat
- su, par `EXPLAIN CREATE MATERIALIZED VIEW`, qu'une vue serait rafraîchie en incrémental sans `LIMIT`, et qu'elle ne le serait plus avec
- créé une streaming table autonome en SQL, qui n'a ajouté que les lignes du nouveau fichier et a écarté un montant négatif par une expectation
- construit une préparation visuelle dans Lakeflow Designer, puis lu son fichier `.designer.ipynb` et la tâche notebook de son job
- lancé un flux en Real-Time mode sur un cluster classique, avec une latence P99 de 1 ms sur une source `rate`, puis vu le serverless le refuser
- désactivé une tâche, et vu l'aval sauté en `ALL_SUCCESS` et exécuté en `ALL_DONE`, alors que le job se termine en `SUCCESS`
- lancé un job par l'insertion d'une ligne dans une table, moins de 34 secondes après l'insertion
- lu dans l'event log les lignes écartées par une expectation, puis vu un service principal, qui lit pourtant la table, se voir refuser l'event log
- interrogé les tables système de `system.lakeflow` sur les mises à jour d'un pipeline et sur les tâches d'un job

## Mon point de vue

Ce module montre que Lakeflow couvre la chaîne de l'ingestion à l'orchestration, mais que plusieurs de ses limites n'apparaissent qu'à l'exécution. 

Voici ce que je retiens :
- **Une source se chiffre après la lecture de la page de limites du connecteur**
    - Le statut varie d'un connecteur à l'autre, et un connecteur query-based n'ingère pas les lignes dont le curseur est NULL. 
    - Avant de promettre une copie complète, il faut vérifier le statut du connecteur et compter les curseurs NULL à la source.
- **Le schéma d'une table ne change pas à notre insu**
    - Zerobus refuse tout champ inconnu, et Auto Loader en mode `rescue` range les champs nouveaux à part. 
    - Faire évoluer le schéma reste une décision explicite, prise sur la table avant que les producteurs n'envoient le nouveau champ.
- **`SEQUENCE BY` fixe l'ordre des changements** 
    - Un changement en retard est ignoré en SCD 1 et réinséré dans l'historique en SCD 2. 
    - La colonne de séquence doit refléter l'ordre réel des changements à la source : son choix est une décision de conception.
- **Ce qui peut se vérifier avant doit l'être** 
    - Un second pipeline sur une table déjà gérée se crée sans erreur et n'échoue qu'à sa première mise à jour. 
    - À l'inverse, `EXPLAIN CREATE MATERIALIZED VIEW` dit avant la création si le rafraîchissement sera incrémental : il faut l'ajouter à la revue du code.
- **Le Real-Time mode se paie en calcul dédié**
    - Il demande un cluster classique, sans autoscaling, sans Photon et sans instances spot, et le serverless le refuse en notebook. 
    - Il faut le réserver aux flux dont la latence sous la seconde a une valeur métier, avec Kafka ou Kinesis en source. Le micro-batch suffit pour le reste.
- **Un job en succès ne dit pas ce qui a tourné** 
    - Le job du Lab se termine en `SUCCESS` alors que deux tâches sur trois ont été sautées. 
    - La supervision doit lire l'état des tâches en plus de celui du job.
- **La qualité des données ne se voit que par le propriétaire.** 
    - Un service principal qui lit la table ne lit pas son event log. 
    - Pour une supervision partagée, il faut prévoir l'utilisation de la table système `pipeline_events` (en Beta) ou d'une copie de l'event log.
    - Il faut tenir compte aussi de la latence des tables système : pour réagir à un échec, la notification du job reste la voie à privilégier.

# Glossaire

- **AUTO CDC** : Fonction des pipelines qui applique un flux de changements à une table cible, sans `MERGE` écrit à la main.
- **Connecteur query-based** : Connecteur d'ingestion qui interroge la source et lit les lignes dont la colonne curseur dépasse la dernière valeur retenue.
- **Expectation** : Règle de qualité déclarée dans un pipeline et appliquée par le moteur.
- **Idempotent** : Se dit d'une opération qu'on peut relancer sans modifier le résultat déjà obtenu.
- **SCD (Slowly Changing Dimension)** : Gestion des changements d'une dimension. En SCD 1, la nouvelle valeur remplace l'ancienne ; en SCD 2, chaque version est conservée avec sa période de validité.
- **Zerobus Ingest** : API d'ingestion à l'initiative du producteur, qui écrit directement dans une table Delta de Unity Catalog.

# Annexe : les commandes par partie

Chaque bloc reprend les commandes, les requêtes ou le code d'un Lab, sans leurs résultats, dans leur ordre d'apparition dans l'article. Lisez la partie avant de l'exécuter, et avancez pas à pas pour comparer vos résultats à ceux de l'article. Si une commande attend une saisie, les lignes collées à sa suite risquent de ne pas s'exécuter comme prévu.

> [!Note]
> Les commandes de la partie [Nettoyage du module](#nettoyage-du-module) sont volontairement absentes de cette annexe, car elles suppriment des objets.

## Initialisation du module

Retour à la partie : [Lab : initialisation du module](#lab--initialisation-du-module).

- Droits requis : utilisateur autorisé à modifier le warehouse pour ses tags, et admin du workspace pour le service principal.
- Si l'entitlement `workspace-access` n'apparaît pas à la commande n°12, ajoutez-le avant de continuer, car Zerobus l'exige.
- La commande n°17 peut être remplacée par l'interface (admin du compte), comme le décrit la partie.

Les commandes :
```bash
# 1. Définir le tag à poser
TAG_KEY="module"
TAG_VALUE="m03"

# 2. Récupérer l'identifiant du warehouse
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 3. Construire la liste des tags : les tags existants, sans l'ancienne valeur de la clé, puis la nouvelle valeur
PAYLOAD=$(databricks warehouses get "$WH_ID" -o json -p dbxlab \
  | jq -c --arg k "$TAG_KEY" --arg v "$TAG_VALUE" '{
      tags: {
        custom_tags: (
          ((.tags.custom_tags // []) | map(select(.key != $k)))
          + [{key: $k, value: $v}]
        )
      }
    }')

# 4. Démarrer le warehouse (il doit être allumé pour que la mise à jour des tags fonctionne)
databricks warehouses start "$WH_ID" -p dbxlab

# 5. Mettre à jour les tags du warehouse
databricks warehouses edit "$WH_ID" -p dbxlab --json "$PAYLOAD"

# 6. Arrêter le warehouse
databricks warehouses stop "$WH_ID" -p dbxlab
```

Les requêtes SQL :
```sql
-- 7. Créer le schéma du module
CREATE SCHEMA IF NOT EXISTS dbxlab.m03 COMMENT 'dbxlab - module m03';

-- 8. Créer le volume de dépôt des fichiers
CREATE VOLUME IF NOT EXISTS dbxlab.m03.landing COMMENT 'dbxlab - module m03 (landing files)';
```

Les commandes :
```bash
# 9. Créer le dossier du module dans le workspace partagé
databricks workspace mkdirs /Workspace/Shared/dbxlab/m03 -p dbxlab

# 10. Créer le dossier local du module et s'y placer
mkdir m03 && cd m03
```

Les commandes :
```bash
# 11. Récupérer l'URL, l'identifiant et la région du workspace (utilisés par le Lab Zerobus)
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
export DBXLAB_WORKSPACE_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.workspace_id.value')
export DBXLAB_REGION=$(databricks metastores summary -p dbxlab -o json | jq -r '.region')

# 12. Créer le service principal dbxlab-m03-writer et vérifier ses entitlements
databricks service-principals create --display-name dbxlab-m03-writer -p dbxlab -o json \
  | jq '{id, applicationId, displayName, entitlements}'

# 13. Récupérer l'applicationId (identifiant client OAuth)
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m03-writer'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 14. Vérifier l'applicationId
echo $SP_CLIENT_APP_ID

# 15. Récupérer l'identifiant du service principal dans le workspace
export SP_CLIENT_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m03-writer'" \
  -o json -p dbxlab | jq -r '.[0] | .id')

# 16. Vérifier l'identifiant
echo $SP_CLIENT_ID

# 17. Créer un secret valable 5 jours (432 000 secondes) et le garder dans SP_CLIENT_SECRET
export SP_CLIENT_SECRET=$(databricks service-principal-secrets-proxy create "$SP_CLIENT_ID" --lifetime "432000s" -o json --profile dbxlab | jq -r '.secret')
```

## Ingestion : connecteur query-based

Retour à la partie : [Un connecteur query-based sur une base externe](#un-connecteur-query-based-sur-une-base-externe).

- Entre les deux blocs, créez le pipeline dans l'interface et attendez la fin de son exécution, comme le décrit le Lab.

Les requêtes SQL (remplacez `<host>`, `<user>` et `<password>` par les valeurs de la page RNAcentral) :
```sql
-- 1. Créer la connexion vers RNAcentral
CREATE CONNECTION dbxlab_m03_rnacentral TYPE postgresql
OPTIONS (host '<host>', port '5432', user '<user>', password '<password>');

-- 2. Créer le foreign catalog sur la base pfmegrnargs
CREATE FOREIGN CATALOG dbxlab_m03_rnacentral USING CONNECTION dbxlab_m03_rnacentral
OPTIONS (database 'pfmegrnargs');

-- 3. Lister les schémas du foreign catalog
SHOW SCHEMAS IN dbxlab_m03_rnacentral;

-- 4. Lister les tables du schéma rnacen
SHOW TABLES IN dbxlab_m03_rnacentral.rnacen;

-- 5. Décrire la table xref_p59
DESCRIBE TABLE dbxlab_m03_rnacentral.rnacen.xref_p59;

-- 6. Compter les lignes de la table xref_p59
SELECT count(*) FROM dbxlab_m03_rnacentral.rnacen.xref_p59;
```

Les requêtes SQL :
```sql
-- 7. Compter les lignes de la table source rnacen.xref_p59, et celles dont le curseur est NULL
SELECT count(*) AS source_total, count_if(timestamp IS NULL) AS source_curseur_null
FROM dbxlab_m03_rnacentral.rnacen.xref_p59;

-- 8. Compter les lignes de la table de destination m03.xref_p59
SELECT count(*) AS destination_total FROM dbxlab.m03.xref_p59;
```

## Ingestion : Auto Loader

Retour à la partie : [Deux passages, chaque fichier lu une fois](#deux-passages-chaque-fichier-lu-une-fois).

- Le code Python s'exécute dans un notebook serverless. Les commandes Bash s'exécutent sur le poste.
- Exécutez la cellule n°14, puis la commande n°15, puis de nouveau la cellule n°14.
- La cellule n°16 est refusée volontairement.

Les commandes :
```bash
# 9. Se placer dans le dossier local du module (inutile si vous y êtes déjà)
cd m03

# 10. Créer les fichiers de test (events-3.json apporte un nouveau champ, humidity)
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

# 11. Créer les sous-dossiers du volume et y copier les fichiers
databricks fs mkdir dbfs:/Volumes/dbxlab/m03/landing/orders -p dbxlab
databricks fs cp orders-1.csv dbfs:/Volumes/dbxlab/m03/landing/orders/orders-1.csv -p dbxlab
databricks fs mkdir dbfs:/Volumes/dbxlab/m03/landing/events -p dbxlab
databricks fs cp events-1.json dbfs:/Volumes/dbxlab/m03/landing/events/events-1.json -p dbxlab
databricks fs cp events-2.json dbfs:/Volumes/dbxlab/m03/landing/events/events-2.json -p dbxlab
databricks fs mkdir dbfs:/Volumes/dbxlab/m03/landing/xml -p dbxlab
databricks fs cp orders.xml dbfs:/Volumes/dbxlab/m03/landing/xml/orders.xml -p dbxlab

# 12. Lister le contenu du volume
databricks fs ls dbfs:/Volumes/dbxlab/m03/landing/ -l -p dbxlab
```

En cas de problème, les sous-dossiers se suppriment avant de relancer les commandes n°11 et n°12.

Les commandes :
```bash
# 13. Supprimer les sous-dossiers du volume (seulement pour repartir de zéro)
databricks fs rm dbfs:/Volumes/dbxlab/m03/landing/orders --recursive -p dbxlab
databricks fs rm dbfs:/Volumes/dbxlab/m03/landing/events --recursive -p dbxlab
databricks fs rm dbfs:/Volumes/dbxlab/m03/landing/xml --recursive -p dbxlab
```


Le code Python à exécuter dans un notebook serverless :
```python
# 14. Charger les fichiers JSON du dossier events avec Auto Loader, puis lire la table
q = (spark.readStream.format("cloudFiles")
      # Format des fichiers source
      .option("cloudFiles.format", "json")
      # Emplacement du schéma inféré
      .option("cloudFiles.schemaLocation", "/Volumes/dbxlab/m03/landing/_schema/events")
      # Ne jamais faire évoluer le schéma : les champs nouveaux vont dans _rescued_data
      .option("cloudFiles.schemaEvolutionMode", "rescue")
      .load("/Volumes/dbxlab/m03/landing/events/")
      .writeStream
      # Emplacement du checkpoint, qui garde la liste des fichiers déjà lus
      .option("checkpointLocation", "/Volumes/dbxlab/m03/landing/_checkpoint/events")
      # Traiter les fichiers présents, puis s'arrêter
      .trigger(availableNow=True)
      .toTable("dbxlab.m03.events_al"))
q.awaitTermination()

display(spark.sql("SELECT * FROM dbxlab.m03.events_al"))
```

La commande :
```bash
# 15. Déposer le fichier events-3.json
databricks fs cp events-3.json dbfs:/Volumes/dbxlab/m03/landing/events/events-3.json -p dbxlab
```

Le code Python à exécuter dans le même notebook :
```python
# 16. Le même flux, avec un trigger processingTime (refus attendu en serverless)
(spark.readStream.format("cloudFiles")
  .option("cloudFiles.format", "json")
  .option("cloudFiles.schemaLocation", "/Volumes/dbxlab/m03/landing/_schema/events_pt")
  .load("/Volumes/dbxlab/m03/landing/events/")
  .writeStream
  .option("checkpointLocation", "/Volumes/dbxlab/m03/landing/_checkpoint/events_pt")
  .trigger(processingTime="10 seconds")
  .toTable("dbxlab.m03.events_pt"))
```

## Ingestion : XML et COPY INTO

Retour à la partie : [XML sans bibliothèque, et COPY INTO idempotent](#xml-sans-bibliothèque-et-copy-into-idempotent).

- La requête n°18 est refusée volontairement : exécutez les requêtes une par une.

Les requêtes SQL :
```sql
-- 17. Lire le fichier XML avec l'option rowTag (une ligne par balise order)
SELECT * FROM read_files('/Volumes/dbxlab/m03/landing/xml/', format => 'xml', rowTag => 'order');

-- 18. Lire le fichier XML sans l'option rowTag (refus attendu)
SELECT * FROM read_files('/Volumes/dbxlab/m03/landing/xml/', format => 'xml');

-- 19. Créer la table orders_xml sans colonnes : son schéma viendra du chargement
CREATE TABLE IF NOT EXISTS dbxlab.m03.orders_xml;

-- 20. Charger le fichier XML dans la table orders_xml, en faisant évoluer son schéma
COPY INTO dbxlab.m03.orders_xml
FROM '/Volumes/dbxlab/m03/landing/xml/'
FILEFORMAT = XML
FORMAT_OPTIONS ('rowTag' = 'order', 'mergeSchema' = 'true')
COPY_OPTIONS ('mergeSchema' = 'true');

-- 21. Relancer le même chargement (rien n'est chargé)
COPY INTO dbxlab.m03.orders_xml
FROM '/Volumes/dbxlab/m03/landing/xml/'
FILEFORMAT = XML
FORMAT_OPTIONS ('rowTag' = 'order', 'mergeSchema' = 'true')
COPY_OPTIONS ('mergeSchema' = 'true');

-- 22. Compter les lignes après les deux chargements
SELECT count(*) FROM dbxlab.m03.orders_xml;
```

## Ingestion : Zerobus

Retour à la partie : [Pousser deux mesures en HTTP](#pousser-deux-mesures-en-http).

- Les commandes n°23 et n°24 ne servent que si la variable `SP_CLIENT_APP_ID` n'est plus définie.
- Les commandes utilisent aussi `SP_CLIENT_SECRET` et les variables `DBXLAB_*` de l'initialisation.
- Le jeton est valable une heure.

Les commandes (si la variable `SP_CLIENT_APP_ID` n'est plus définie dans votre terminal) :
```bash
# 23. Récupérer l'applicationId du service principal
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m03-writer'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 24. Vérifier l'applicationId
echo $SP_CLIENT_APP_ID
```

Les requêtes SQL (remplacez `<application-id>` par la valeur de la variable `SP_CLIENT_APP_ID`) :
```sql
-- 25. Créer la table sensor
CREATE TABLE dbxlab.m03.sensor (device STRING, temp DOUBLE, ts BIGINT);

-- 26. Donner au service principal le droit d'utiliser le catalogue
GRANT USE CATALOG ON CATALOG dbxlab TO `<application-id>`;

-- 27. Donner au service principal le droit d'utiliser le schéma
GRANT USE SCHEMA ON SCHEMA dbxlab.m03 TO `<application-id>`;

-- 28. Donner au service principal la lecture et l'écriture sur la table
GRANT SELECT, MODIFY ON TABLE dbxlab.m03.sensor TO `<application-id>`;
```

Les commandes :
```bash
# 29. Se placer dans le dossier local du module (inutile si vous y êtes déjà)
cd m03

# 30. Décrire les autorisations demandées pour l'écriture Zerobus
AUTHZ='[
 {"type":"unity_catalog_privileges","privileges":["USE CATALOG"],"object_type":"CATALOG","object_full_path":"dbxlab"},
 {"type":"unity_catalog_privileges","privileges":["USE SCHEMA"],"object_type":"SCHEMA","object_full_path":"dbxlab.m03"},
 {"type":"unity_catalog_privileges","privileges":["SELECT","MODIFY"],"object_type":"TABLE",
  "object_full_path":"dbxlab.m03.sensor","operations":["zerobuswrite"]}
]'

# 31. Demander le jeton du service principal (valable une heure, jamais affiché)
export ZB_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
  -d grant_type=client_credentials \
  -d scope=all-apis \
  -d resource="api://databricks/workspaces/$DBXLAB_WORKSPACE_ID/zerobusDirectWriteApi" \
  --data-urlencode authorization_details="$AUTHZ" | jq -r .access_token)

# 32. Vérifier que le jeton n'est pas vide (un échec donne null, soit 4 caractères)
echo "token length: ${#ZB_TOKEN}"

# 33. Construire l'adresse du point d'accès Zerobus
export ZEROBUS_ENDPOINT="https://$DBXLAB_WORKSPACE_ID.zerobus.$DBXLAB_REGION.cloud.databricks.com"

# 34. Noter l'heure d'envoi, en millisecondes
NOW=$(date -u +%s%3N); echo "sent at $NOW"

# 35. Envoyer deux mesures au point d'accès Zerobus (réponse attendue : {} et HTTP 200)
curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
  -d "[{\"device\":\"d1\",\"temp\":21.5,\"ts\":$NOW},{\"device\":\"d2\",\"temp\":19.0,\"ts\":$NOW}]"
```

La requête SQL :
```sql
-- 36. Compter les lignes reçues, et comparer l'heure d'envoi à l'heure de la requête
SELECT count(*) AS n, max(ts) AS last_ts, unix_millis(current_timestamp()) AS now_ms FROM dbxlab.m03.sensor;
```

## Ingestion : refus de schéma

Retour à la partie : [Le schéma ne bouge pas](#le-schéma-ne-bouge-pas).

- Les deux envois sont refusés volontairement. Ils utilisent le jeton du Lab précédent.

Les commandes :
```bash
# 37. Envoyer une mesure avec un champ absent de la table (refus attendu)
curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
  -d '[{"device":"d3","temp":20.0,"ts":1,"humidity":40}]'

# 38. Envoyer une mesure avec une valeur non numérique dans la colonne temp (noter la réponse)
curl -s -w '\nHTTP %{http_code}\n' -X POST "$ZEROBUS_ENDPOINT/zerobus/v1/tables/dbxlab.m03.sensor/insert" \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ZB_TOKEN" \
  -d '[{"device":"d4","temp":"chaud","ts":2}]'
```

## Pipelines : source des changements

Retour à la partie : [Pipelines déclaratifs : AUTO CDC, vues matérialisées, streaming tables, Designer](#pipelines-déclaratifs--auto-cdc-vues-matérialisées-streaming-tables-designer).

Les requêtes SQL :
```sql
-- 1. Créer la table cdc_src
CREATE TABLE dbxlab.m03.cdc_src (id INT, name STRING, city STRING, operation STRING, seq INT);

-- 2. Alimenter la table cdc_src
INSERT INTO dbxlab.m03.cdc_src VALUES
  (1, 'Ana', 'Lyon',   'INSERT', 1),
  (2, 'Bo',  'Nantes', 'INSERT', 2),
  (1, 'Ana', 'Paris',  'UPDATE', 6);
```

## Pipelines : AUTO CDC

Retour à la partie : [Une mise à jour en retard ne réécrit pas le présent](#une-mise-à-jour-en-retard-ne-réécrit-pas-le-présent).

- Attendez l'état `COMPLETED` (commandes n°9 et n°14) avant de lire les tables, en relançant la commande de suivi au besoin.

Les commandes :
```bash
# 3. Se placer dans le dossier local du module (inutile si vous y êtes déjà)
cd m03

# 4. Créer le fichier cdc.sql, avec deux cibles : SCD 1 et SCD 2
cat > cdc.sql <<'EOF'
CREATE OR REFRESH STREAMING TABLE customers_scd1;
CREATE FLOW apply_cdc_1 AS AUTO CDC INTO customers_scd1
FROM stream(dbxlab.m03.cdc_src)
KEYS (id)
APPLY AS DELETE WHEN operation = 'DELETE'
-- Cette colonne fixe l'ordre des changements, quel que soit l'ordre d'arrivée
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
-- Garder l'historique, avec les colonnes __START_AT et __END_AT
STORED AS SCD TYPE 2;
EOF

# 5. Importer le fichier cdc.sql dans le workspace, comme notebook
databricks workspace import /Workspace/Shared/dbxlab/m03/cdc --file cdc.sql --format SOURCE --language SQL -p dbxlab

# 6. Créer le pipeline dbxlab-m03-cdc (schema remplace target, déprécié ; serverless est la valeur recommandée)
PIP_ID=$(databricks pipelines create -p dbxlab -o json --json '{
  "name": "dbxlab-m03-cdc",
  "catalog": "dbxlab",
  "schema": "m03",
  "serverless": true,
  "development": true,
  "libraries": [{"notebook": {"path": "/Workspace/Shared/dbxlab/m03/cdc"}}],
  "tags": {"project": "dbxlab", "module": "m03"}
}' | jq -r '.pipeline_id')

# 7. Vérifier que l'identifiant n'est pas vide (un échec donne null, soit 4 caractères)
echo "length: ${#PIP_ID}"

# 8. Lancer une mise à jour du pipeline
databricks pipelines start-update $PIP_ID -p dbxlab

# 9. Suivre l'état du pipeline et de sa dernière mise à jour (attendre COMPLETED)
databricks pipelines get $PIP_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
```

Les requêtes SQL :
```sql
-- 10. Lire la table customers_scd1
SELECT * FROM dbxlab.m03.customers_scd1 ORDER BY id;

-- 11. Lire la table customers_scd2, version par version
SELECT * FROM dbxlab.m03.customers_scd2 ORDER BY id, __START_AT;
```

La requête SQL :
```sql
-- 12. Insérer un changement en retard pour Ana et une suppression de Bo
INSERT INTO dbxlab.m03.cdc_src VALUES (1, 'Ana', 'Lille', 'UPDATE', 5), (2, NULL, NULL, 'DELETE', 7);
```

Les commandes :
```bash
# 13. Relancer une mise à jour du pipeline
databricks pipelines start-update $PIP_ID -p dbxlab

# 14. Suivre l'état du pipeline et de sa dernière mise à jour (attendre COMPLETED)
databricks pipelines get $PIP_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
```

Les requêtes SQL :
```sql
-- 15. Lire la table customers_scd1 après la mise à jour
SELECT * FROM dbxlab.m03.customers_scd1 ORDER BY id;

-- 16. Lire la table customers_scd2 après la mise à jour
SELECT * FROM dbxlab.m03.customers_scd2 ORDER BY id, __START_AT;
```

## Pipelines : une table, un pipeline

Retour à la partie : [Une table n'a qu'un pipeline](#une-table-na-quun-pipeline).

- L'échec de la mise à jour du second pipeline est attendu.

Les commandes :
```bash
# 17. Créer le pipeline dbxlab-m03-cdc-bis, sur le même notebook
PIP_BIS_ID=$(databricks pipelines create -p dbxlab -o json --json '{
  "name": "dbxlab-m03-cdc-bis",
  "catalog": "dbxlab",
  "schema": "m03",
  "serverless": true,
  "development": true,
  "libraries": [{"notebook": {"path": "/Workspace/Shared/dbxlab/m03/cdc"}}],
  "tags": {"project": "dbxlab", "module": "m03"}
}' | jq -r '.pipeline_id')

# 18. Vérifier que l'identifiant n'est pas vide (un échec donne null, soit 4 caractères)
echo "length: ${#PIP_BIS_ID}"

# 19. Lancer une mise à jour du pipeline (échec attendu)
databricks pipelines start-update $PIP_BIS_ID -p dbxlab

# 20. Suivre l'état du pipeline et de sa dernière mise à jour
databricks pipelines get $PIP_BIS_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
```

## Pipelines : import dlt

Retour à la partie : [import dlt fonctionne toujours](#import-dlt-fonctionne-toujours).

- Attendez l'état `COMPLETED` des deux pipelines avant de lire les tables.

Les commandes :
```bash
# 21. Se placer dans le dossier local du module (inutile si vous y êtes déjà)
cd m03

# 22. Créer le fichier city_dp.py, avec le nouveau module pyspark.pipelines
cat > city_dp.py <<'EOF'
from pyspark import pipelines as dp

@dp.table(comment="Customers per city, new module name")
def city_count_dp():
    return spark.read.table("dbxlab.m03.customers_scd1").groupBy("city").count()
EOF

# 23. Créer le fichier city_dlt.py, avec l'ancien module dlt
cat > city_dlt.py <<'EOF'
import dlt

@dlt.table(comment="Customers per city, legacy module name")
def city_count_dlt():
    return spark.read.table("dbxlab.m03.customers_scd1").groupBy("city").count()
EOF

# 24. Importer les deux fichiers comme notebooks et créer un pipeline pour chacun
for v in dp dlt; do
    databricks workspace import /Workspace/Shared/dbxlab/m03/city_$v --file city_$v.py --format SOURCE --language PYTHON --overwrite -p dbxlab
    PIP_V_ID=$(databricks pipelines create -p dbxlab -o json --json "{
        \"name\": \"dbxlab-m03-city-$v\", \"catalog\": \"dbxlab\", \"schema\": \"m03\", \"serverless\": true, \"development\": true,
        \"tags\": {\"project\": \"dbxlab\", \"module\": \"m03\"},
        \"libraries\": [{\"notebook\": {\"path\": \"/Workspace/Shared/dbxlab/m03/city_$v\"}}]}" | jq -r '.pipeline_id')
    echo "Création du pipeline dbxlab-m03-city-$v ($PIP_V_ID) ..."
done

# 25. Lancer une mise à jour des deux pipelines
for v in dp dlt; do
    PIP_V_ID=$(databricks pipelines list-pipelines -p dbxlab -o json \
        | jq -r '.[] | select(.name == "dbxlab-m03-city-'$v'") | .pipeline_id')
    echo "Exécution du pipeline dbxlab-m03-city-$v ($PIP_V_ID)..."
    databricks pipelines start-update $PIP_V_ID -p dbxlab
done

# 26. Suivre l'état des deux pipelines et de leur dernière mise à jour (attendre COMPLETED)
for v in dp dlt; do
    PIP_V_ID=$(databricks pipelines list-pipelines -p dbxlab -o json \
        | jq -r '.[] | select(.name == "dbxlab-m03-city-'$v'") | .pipeline_id')
    echo "Etat du pipeline dbxlab-m03-city-$v ($PIP_V_ID)..."
    databricks pipelines get $PIP_V_ID -p dbxlab -o json | jq '{state, latest_updates: [.latest_updates[0] | {state, creation_time}]}'
done
```

Les requêtes SQL :
```sql
-- 27. Lire la table city_count_dp
SELECT * FROM dbxlab.m03.city_count_dp;

-- 28. Lire la table city_count_dlt
SELECT * FROM dbxlab.m03.city_count_dlt;
```

## Pipelines : rafraîchissement incrémental

Retour à la partie : [Savoir avant de créer si le rafraîchissement sera incrémental](#savoir-avant-de-créer-si-le-rafraîchissement-sera-incrémental).

Les requêtes SQL :
```sql
-- 29. Évaluer la vue sans LIMIT (rafraîchissement incrémental attendu)
EXPLAIN CREATE MATERIALIZED VIEW dbxlab.m03.mv_city AS
SELECT city, count(*) AS n FROM dbxlab.m03.cdc_src GROUP BY city;

-- 30. Évaluer la même vue avec LIMIT 1 (OPERATOR_NOT_INCREMENTALIZABLE attendu)
EXPLAIN CREATE MATERIALIZED VIEW dbxlab.m03.mv_city AS
SELECT city, count(*) AS n FROM dbxlab.m03.cdc_src GROUP BY city LIMIT 1;
```

## Pipelines : streaming table

Retour à la partie : [Une streaming table autonome ne relit que le nouveau](#une-streaming-table-autonome-ne-relit-que-le-nouveau).

Les requêtes SQL :
```sql
-- 31. Créer la streaming table orders_st, avec une règle de qualité sur le montant
CREATE OR REFRESH STREAMING TABLE dbxlab.m03.orders_st (
  CONSTRAINT valid_amount EXPECT (amount > 0) ON VIOLATION DROP ROW
) AS SELECT * FROM STREAM read_files(
  '/Volumes/dbxlab/m03/landing/orders/', format => 'csv', header => true);

-- 32. Lire la table orders_st
SELECT * FROM dbxlab.m03.orders_st;

-- 33. Décrire la table orders_st (type déduit pour amount)
DESCRIBE TABLE dbxlab.m03.orders_st;
```

Les commandes :
```bash
# 34. Se placer dans le dossier local du module (inutile si vous y êtes déjà)
cd m03

# 35. Déposer le fichier orders-2.csv dans le volume
databricks fs cp orders-2.csv dbfs:/Volumes/dbxlab/m03/landing/orders/orders-2.csv -p dbxlab
```

Les requêtes SQL :
```sql
-- 36. Rafraîchir la streaming table orders_st
REFRESH STREAMING TABLE dbxlab.m03.orders_st;

-- 37. Lire la table orders_st après le rafraîchissement
SELECT * FROM dbxlab.m03.orders_st;
```

## Pipelines : Lakeflow Designer

Retour à la partie : [Une préparation visuelle et son code](#une-préparation-visuelle-et-son-code).

- Créez d'abord la préparation et planifiez-la depuis l'interface : ces commandes lisent le job ainsi créé.
- Les extraits du code généré par Designer, à lire et non à exécuter, ne sont pas repris ici.

Les commandes :
```bash
# 38. Récupérer l'identifiant du job dbxlab-m03-designer
JOB_ID=$(databricks jobs list --name dbxlab-m03-designer -p dbxlab -o json | jq -r '.[] | .job_id')

# 39. Vérifier que l'identifiant n'est pas vide
echo "length: ${#JOB_ID}"

# 40. Lire la tâche du job, sans ses paramètres
databricks jobs get $JOB_ID -p dbxlab -o json | jq '.settings.tasks[] | del(.notebook_task.base_parameters)'
```

## Temps réel : fausse source

Retour à la partie : [Le Real-Time mode sur une fausse source temps réel](#le-real-time-mode-sur-une-fausse-source-temps-réel).

- Le code Python s'exécute dans un notebook rattaché au cluster `dbxlab-m03-rtm`. Arrêtez la cellule après une minute.

Les commandes :
```bash
# 1. Se placer dans le dossier local du module (inutile si vous y êtes déjà)
cd m03

# 2. Récupérer l'utilisateur courant
ME=$(databricks current-user me -p dbxlab -o json | jq -r .userName)

# 3. Créer le fichier dbxlab-m03-rtm.json, qui décrit le cluster
#    - DEDICATED : un seul utilisateur ; runtime_engine STANDARD : Photon désactivé
#    - spark_conf : active le Real-Time mode ; nœud unique : pas d'autoscaling
#    - m5d.large : 2 vCPU, soit 2 emplacements de tâches pour les 2 partitions de la source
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

# 4. Créer le cluster
databricks clusters create --json @"dbxlab-m03-rtm.json" -p dbxlab -o json | jq '{cluster_id}'
```

Le code Python à exécuter dans un notebook rattaché au cluster `dbxlab-m03-rtm` :
```python
# 5. Lire une source rate sur deux partitions et l'afficher en Real-Time mode
inputDF = (spark.readStream.format("rate")
           # Deux partitions, donc deux tâches en parallèle
           .option("numPartitions", 2)
           # Une ligne générée par seconde
           .option("rowsPerSecond", 1)
           .load())

display(inputDF.writeStream
    .format("console")
    # Le Real-Time mode n'accepte que le mode update
    .outputMode("update")
    # Trigger temps réel, avec des batchs de 5 secondes
    .trigger(realTime="5 seconds")
    .start())
```

## Temps réel : refus en serverless

Retour à la partie : [Le Real-Time mode refusé en serverless](#le-real-time-mode-refusé-en-serverless).

- Dans un notebook serverless, exécutez une cellule par numéro : les n°7 et n°8 sont refusées volontairement.

Le code Python à exécuter dans un notebook serverless, une cellule par numéro :
```python
# 6. Lire la même source rate, sur deux partitions
inputDF = (spark.readStream.format("rate")
           .option("numPartitions", 2)
           .option("rowsPerSecond", 1)
           .load())

# 7. Activer le Real-Time mode dans la session (refus attendu)
spark.conf.set("spark.databricks.streaming.realTimeMode.enabled", "true")

# 8. Lancer le flux avec un trigger temps réel (refus attendu)
display(inputDF.writeStream # expected: refused on serverless
    .format("console")
    .outputMode("update")
    .trigger(realTime="5 seconds") # C'est ici que Serverless bloque
    .start())
```

## Orchestration : tâche désactivée

Retour à la partie : [Une tâche désactivée et ce qu'elle entraîne](#une-tâche-désactivée-et-ce-quelle-entraîne).

Les commandes :
```bash
# 1. Se placer dans le dossier local du module (inutile si vous y êtes déjà)
cd m03

# 2. Créer un notebook minimal, réduit à son en-tête
echo "# Databricks notebook source" > noop.py

# 3. Importer le notebook dans le dossier partagé du module
databricks workspace import /Workspace/Shared/dbxlab/m03/noop --file noop.py --format SOURCE --language PYTHON --overwrite -p dbxlab

# 4. Créer le fichier job-disabled.json, qui décrit le job
#    - a : désactivée
#    - b : condition par défaut ALL_SUCCESS
#    - c : condition ALL_DONE, une tâche désactivée compte comme terminée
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

# 5. Créer le job et garder son identifiant
JOB_ID=$(databricks jobs create --json @job-disabled.json -p dbxlab -o json | jq -r '.job_id')

# 6. Vérifier que l'identifiant n'est pas vide
echo "length: ${#JOB_ID}"

# 7. Lancer le job et attendre la fin de l'exécution
databricks jobs run-now $JOB_ID -p dbxlab -o json | jq '{run_id, state}'

# 8. Récupérer l'identifiant de l'exécution, la plus récente du job
RUN_ID=$(databricks jobs list-runs --job-id $JOB_ID -p dbxlab -o json | jq -r '.[0].run_id')

# 9. Lire l'état de chaque tâche de l'exécution
databricks jobs get-run $RUN_ID -p dbxlab -o json | jq '.tasks[] | {task_key, state}'
```

## Orchestration : déclencheur sur table

Retour à la partie : [Un job lancé par la mise à jour d'une table](#un-job-lancé-par-la-mise-à-jour-dune-table).

- Relancez la commande n°15 jusqu'à ce qu'une exécution apparaisse.

Les commandes :
```bash
# 10. Se placer dans le dossier local du module (inutile si vous y êtes déjà)
cd m03

# 11. Créer le fichier job-trigger.json, qui décrit le job
#    - table_update : lancer le job quand les données de la table changent
#    - min_time_between_triggers_seconds : attendre 60 secondes au moins après la fin de l'exécution précédente
cat > job-trigger.json <<'EOF'
{"name": "dbxlab-m03-on-update",
 "tags": {"project": "dbxlab", "module": "m03"},
 "trigger": {"pause_status": "UNPAUSED",
             "table_update": {"table_names": ["dbxlab.m03.orders_xml"],
                              "condition": "ANY_UPDATED",
                              "min_time_between_triggers_seconds": 60}},
 "tasks": [{"task_key": "noop", "condition_task": {"op": "EQUAL_TO", "left": "1", "right": "1"}}]}
EOF

# 12. Créer le job et garder son identifiant
JOB_ID=$(databricks jobs create --json @job-trigger.json -p dbxlab -o json | jq -r '.job_id')

# 13. Relever l'heure UTC avant de modifier la table
date -u +%T
```

La requête SQL :
```sql
-- 14. Insérer une ligne dans la table surveillée
INSERT INTO dbxlab.m03.orders_xml (id, amount) VALUES (4, 9);
```

La commande, à relancer jusqu'à ce qu'une exécution apparaisse :
```bash
# 15. Lister les exécutions du job
databricks jobs list-runs --job-id $JOB_ID -p dbxlab -o json | jq '.[] | {run_id, start_time, trigger}'
```

## Observabilité : event log

Retour à la partie : [L'event log compte les lignes écartées, pour son seul propriétaire](#levent-log-compte-les-lignes-écartées-pour-son-seul-propriétaire).

- Dans la requête n°17, remplacez `<application-id>` par la valeur de la variable `SP_CLIENT_APP_ID`.
- Les commandes utilisent les variables `DBXLAB_WORKSPACE_URL`, `SP_CLIENT_APP_ID` et `SP_CLIENT_SECRET` de l'initialisation. Le Lab indique comment les redéfinir.
- La commande n°22 est refusée volontairement.

Les requêtes SQL, à exécuter sur `dbxlab-wh` (remplacez `<application-id>` par la valeur de la variable `SP_CLIENT_APP_ID`) :
```sql
-- 16. Lire les métriques des expectations dans l'event log de orders_st
SELECT timestamp, details:flow_progress:data_quality:expectations
FROM event_log(TABLE(dbxlab.m03.orders_st))
WHERE event_type = 'flow_progress';

-- 17. Donner au service principal le droit de lire la table orders_st
GRANT SELECT ON TABLE dbxlab.m03.orders_st TO `<application-id>`;
```

Les commandes :
```bash
# 18. Récupérer l'identifiant du warehouse dbxlab-wh
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 19. Donner au service principal le droit CAN_USE sur le warehouse
databricks permissions update warehouses $WH_ID -p dbxlab --json \
  '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'

# 20. Obtenir un jeton d'accès OAuth pour le service principal, sans l'afficher
export SP_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
  -d grant_type=client_credentials -d scope=all-apis | jq -r .access_token)

# 21. Compter les lignes de orders_st en tant que service principal (accès attendu)
curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
  -H "Content-Type: application/json" -d '{
    "warehouse_id": "'$WH_ID'",
    "statement": "SELECT count(*) FROM dbxlab.m03.orders_st",
    "wait_timeout": "30s"}' | jq '{state: .status.state, result: .result.data_array}'

# 22. Lire l'event log de orders_st en tant que service principal (refus attendu)
curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
  -H "Content-Type: application/json" -d '{
    "warehouse_id": "'$WH_ID'",
    "statement": "SELECT count(*) FROM event_log(TABLE(dbxlab.m03.orders_st))",
    "wait_timeout": "30s"}' | jq '{state: .status.state, error: .status.error}'
```

## Observabilité : tables système

Retour à la partie : [Ce que les tables système retiennent](#ce-que-les-tables-système-retiennent).

- Remplacez `<pipeline_id>` et `<job_id>` avant d'exécuter les requêtes.
- Les tables `system.lakeflow` sont en général à jour sous une heure.

Les requêtes SQL, à exécuter sur `dbxlab-wh` (remplacez `<pipeline_id>` par l'identifiant du pipeline `dbxlab-m03-cdc`, la variable `PIP_ID` de son Lab, et `<job_id>` par celui du job `dbxlab-m03-disabled`, affiché dans la page du job) :
```sql
-- 23. Lire la dernière mise à jour du pipeline dbxlab-m03-cdc
SELECT update_id, update_type, trigger_type, result_state, period_start_time, period_end_time
FROM system.lakeflow.pipeline_update_timeline
WHERE pipeline_id = '<pipeline_id>'
ORDER BY period_start_time DESC
LIMIT 1;

-- 24. Lister les tâches exécutées par le job dbxlab-m03-disabled
SELECT job_run_id, task_key, result_state, termination_code, period_start_time
FROM system.lakeflow.job_task_run_timeline
WHERE job_id = '<job_id>'
ORDER BY period_start_time, task_key;
```
