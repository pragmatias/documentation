---
Categories : ["Databricks"]
Tags : ["Databricks"]
series : ["Databricks 2026"]
series_order : 5
title : "Databricks 2026 : l'essentiel - Module n°04 - Gouvernance"
date : 2027-01-17
draft : false
toc: true
---

Nous allons faire le point sur les évolutions de la gouvernance de la plateforme [Databricks](https://www.databricks.com/), portée par Unity Catalog, à la fin de 2026. Le module couvre les identités et les droits, le contrôle d'accès par attributs (ABAC) et les tags gouvernés, les metric views, ainsi que la fédération et le partage des données.

<!--more-->
Ce module n°04 s'appuie sur un workspace Premium sur AWS et propose des Labs à reproduire en autonomie.

_Note n°1 : Certains termes techniques resteront en anglais pour faciliter la compréhension._
_Note n°2 : Les articles ne visent pas l'exhaustivité, ils se concentrent sur ce que je trouve le plus intéressant._
_Note n°3 : Les informations se basent sur l'état de la plateforme Databricks à la fin du mois de novembre 2026._


# Introduction

Unity Catalog se présente comme "the unified governance layer for data and AI built into Databricks", avec un espace de noms à trois niveaux : catalogue, schéma et objet ([documentation officielle](https://docs.databricks.com/aws/en/data-governance/unity-catalog/)). Il porte les droits, les politiques par attributs, les définitions de mesures, la fédération et le partage. Chaque mécanisme promet de poser une règle une fois et de la voir suivre la donnée. 


Le module suit le plan suivant :
- [**Architecture et identités**](#architecture-et-identités--privilèges-volumes-service-principal-groupe-de-compte) : privilèges, volumes, service principal et groupe de compte
- [**Contrôle d'accès dynamique**](#contrôle-daccès-dynamique--abac-et-tags-gouvernés) : ABAC, tags gouvernés, et leur comparaison avec le filtre posé table par table
- [**Couche sémantique**](#couche-sémantique--les-metric-views) : les metric views
- [**Fédération et partage**](#circulation-des-données--fédération-lineage-découverte-qualité-et-partage) : fédération, lineage, Discover et domaines, qualité des données, OpenSharing, Marketplace et Clean Rooms.
    - Cette partie est la plus longue : ses sept fonctions ont le même objet, faire circuler la donnée hors de sa table sans perdre sa règle

En fin d'article, une [annexe](#annexe--les-commandes-par-partie) regroupe les commandes, les requêtes et le code des Labs, pour les copier plus facilement.

Une règle de gouvernance se prouve par ce qu'un **autre** principal voit ou ne voit pas. L'administrateur qui exécute les exemples voit tout, et ne montre donc rien. 
Le module crée donc un lecteur, le service principal `dbxlab-m04-reader`, membre du groupe `dbxlab-m04-analystes`. Les politiques visent ce groupe. 
Le lecteur interroge le warehouse par l'API Statement Execution, sans notebook ni calcul propre.

L'essentiel du module (statuts à fin novembre 2026, exemples exécutés en novembre 2026) :
- Un droit sur une table ne suffit pas : il faut aussi `USE CATALOG` et `USE SCHEMA`. Un `SELECT` accordé sur un schéma vaut aussi pour les tables créées plus tard.
- ABAC est GA pour les row filters et les column masks. Les politiques DENY, le niveau metastore et les vues restent en Beta : il faut savoir quelle fonctionnalité on vise avant de considérer le service comme "GA".
- Une politique ABAC suit le tag : une colonne taguée plus tard est masquée sans nouvelle politique. Supprimer le tag cité par une politique fait échouer les requêtes.
- Le filtre posé table par table interdit le time travel, les clones et le partage par OpenSharing. Sur une même table, un filtre manuel et une politique ABAC ne coexistent que s'ils appliquent la même fonction.
- Une metric view fixe la mesure une fois et la recalcule au grain demandé. Microsoft a retiré le mode de compatibilité BI du connecteur Databricks de Power BI.
- La fédération lit une base externe sans la copier, en lecture seule. OpenSharing partage sans copier, mais, pour un destinataire hors Databricks, une vue partagée est matérialisée chez le fournisseur, qui en paie le calcul.
- Le lineage se capture seul, jusqu'à la colonne, mais il est perdu quand on renomme un objet.

# Lab : initialisation du module

## Le SQL warehouse du parcours

_Droits requis : utilisateur autorisé à modifier le warehouse._

Le module reprend le warehouse `dbxlab-wh`. Seul son tag `module` change : il devient `m04`, pour que la consommation du warehouse soit imputée à ce module. 
Le tag `project` est conservé.

Les commandes :
```bash
# 1. Définir le tag à poser
TAG_KEY="module"
TAG_VALUE="m04"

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

## Création du schéma du module

La requête SQL :
```sql
-- 7. Créer le schéma du module
CREATE SCHEMA IF NOT EXISTS dbxlab.m04 COMMENT 'dbxlab - module m04';
```

## Création du jeu de données

Le jeu de données compte quatre tables : `magasins` (40 lignes), `produits` (500), `clients` (200 000) et `ventes` (10 millions). Le script est celui du module n°02, avec deux colonnes de plus dans `ventes`, utilisées par les politiques ABAC :
- `region`, la région du magasin, reprise de la table `magasins` ;
- `email_client`, une adresse fictive construite à partir de l'identifiant du client.

La création du jeu de données, puis la vérification de la table `ventes` :
```sql
-- 8. Créer le jeu de données
-- Table magasins
CREATE OR REPLACE TABLE dbxlab.m04.magasins AS
SELECT CAST(id AS INT) AS magasin_id,
       concat('Ville-', lpad(CAST(id AS STRING), 2, '0')) AS ville,
       element_at(array('IDF', 'Nord', 'Est', 'Ouest', 'Sud'),
                  -- tirage déterministe de la région
                  CAST(pmod(xxhash64(id, 'region'), 5) AS INT) + 1) AS region
FROM range(1, 41);

-- Table produits
CREATE OR REPLACE TABLE dbxlab.m04.produits AS
SELECT CAST(id AS INT) AS produit_id,
       concat('Produit-', lpad(CAST(id AS STRING), 3, '0')) AS libelle,
       element_at(array('Alimentaire', 'Boissons', 'Hygiène', 'Maison',
                        'Jardin', 'Textile', 'Jouets', 'High-tech'),
                  CAST(pmod(xxhash64(id, 'categorie'), 8) AS INT) + 1) AS categorie,
       -- prix de 5.00 à 199.99
       CAST(5 + pmod(xxhash64(id, 'prix'), 19500) / 100 AS DECIMAL(7,2)) AS prix_catalogue
FROM range(1, 501);

-- Table clients
CREATE OR REPLACE TABLE dbxlab.m04.clients AS
SELECT id AS client_id,
       -- 20 % de clients PRO
       IF(pmod(xxhash64(id, 'segment'), 10) < 2, 'PRO', 'PART') AS segment,
       date_add(DATE'2023-01-01', CAST(pmod(xxhash64(id, 'inscription'), 1400) AS INT)) AS date_inscription
FROM range(1, 200001);

-- Table ventes (avec la région du magasin et une adresse fictive du client)
CREATE OR REPLACE TABLE dbxlab.m04.ventes AS
SELECT v.id, v.date_vente, v.client_id, v.produit_id, v.magasin_id, v.qte,
       p.prix_catalogue AS prix_unit, v.taux_remise, v.statut,
       -- région du magasin
       m.region,
       -- adresse fictive
       concat('client', CAST(v.client_id AS STRING), '@example.com') AS email_client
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
  -- 10 millions de lignes
  FROM range(10000000)
) v
JOIN dbxlab.m04.produits p ON v.produit_id = p.produit_id
JOIN dbxlab.m04.magasins m ON v.magasin_id = m.magasin_id;

-- 9. Vérifier le contenu de la table ventes
SELECT COUNT(*) AS n, SUM(qte) AS qte, SUM(qte * prix_unit) AS brut,
       COUNT_IF(statut = 'VALIDEE') AS validees
FROM dbxlab.m04.ventes;
```

Résultat de la requête n°9 :

| n        | qte      | brut          | validees |
| -------- | -------- | ------------- | -------- |
| 10000000 | 30004662 | 3029895337.91 | 9197913  |

Le comptage des ventes par région :
```sql
-- 10. Compter les ventes par région
SELECT region, COUNT(*) AS n
FROM dbxlab.m04.ventes
GROUP BY region
ORDER BY region;
```

Résultat de la requête n°10 :

| region | n       |
| ------ | ------- |
| Est    | 1251071 |
| IDF    | 1749763 |
| Nord   | 1502226 |
| Ouest  | 3000124 |
| Sud    | 2496816 |


## Les dossiers et les variables du module

Les variables suivantes servent aux Labs suivants :
- `DBXLAB_WORKSPACE_URL`, pour les appels du lecteur à l'API Statement Execution
- `DBXLAB_WORKSPACE_ID`, pour assigner le groupe de compte au workspace
- `DBXLAB_ACCOUNT_ID`, pour donner des droits sur le service principal
- `DBXLAB_WAREHOUSE_ID`, pour désigner le warehouse dans les requêtes du lecteur

Les commandes :
```bash
# 11. Créer le dossier local du module et s'y placer
mkdir -p m04 && cd m04

# 12. Créer le dossier du module dans le workspace partagé
databricks workspace mkdirs /Workspace/Shared/dbxlab/m04 -p dbxlab

# 13. Récupérer l'URL et l'identifiant du workspace, puis l'identifiant du compte
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
export DBXLAB_WORKSPACE_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.workspace_id.value')
export DBXLAB_ACCOUNT_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.account_id.value')

# 14. Récupérer l'identifiant du warehouse dbxlab-wh
export DBXLAB_WAREHOUSE_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')
```

# Architecture et identités : privilèges, volumes, service principal, groupe de compte

## Présentation

**Les privilèges se lisent de haut en bas.** Pour lire une table, un principal a besoin de `SELECT` sur la table, mais aussi de `USE CATALOG` sur son catalogue et de `USE SCHEMA` sur son schéma. 
Un droit posé sur un conteneur s'hérite vers le bas : un `SELECT` accordé sur un schéma vaut pour "all current and future tables and views in the schema" ([documentation officielle](https://docs.databricks.com/aws/en/data-governance/unity-catalog/manage-privileges/privileges)).

**Un volume gouverne des fichiers.** C'est un objet Unity Catalog qui range des fichiers de tout format, managé ou externe, sous le chemin `/Volumes/<catalogue>/<schéma>/<volume>/…`. 
Un volume managé supprimé est conservé 7 jours. Un volume externe supprimé laisse les fichiers dans le stockage cloud ([documentation officielle](https://docs.databricks.com/aws/en/volumes/)). 
À fin novembre 2026, l'édition de fichiers dans les volumes est GA, et un volume supprimé se récupère dans les 7 jours par `UNDROP VOLUME`, en Runtime 19 ou plus.

**Les identités vivent au niveau du compte.** Utilisateurs, groupes et services principaux se gèrent dans le compte, puis s'affectent aux workspaces. 
La fédération d'identité est activée par défaut sur les nouveaux workspaces et ne se désactive pas. 
Pour synchroniser un fournisseur d'identité (IdP), Databricks recommande la gestion automatique des identités, et SCIM sert de repli ([documentation officielle](https://docs.databricks.com/aws/en/admin/users-groups/)).

**Le service principal** est l'identité des jobs, des scripts, des apps et de la CI/CD. Son jeton OAuth M2M est valable une heure. Son secret vaut jusqu'à 730 jours, et il est supprimé après 90 jours sans usage ([documentation officielle](https://docs.databricks.com/aws/en/dev-tools/auth/oauth-m2m)).

**SCIM et gestion automatique des identités.** Sur AWS, Databricks recommande le provisionnement SCIM au niveau du compte. Au niveau du workspace, c'est une configuration héritée, en Public Preview. Les API SCIM s'appellent aussi sans fournisseur d'identité, et ce module le fait. 
Les limites sont de 10 000 utilisateurs et services principaux, et de 5 000 groupes, par compte comme par workspace ([documentation officielle](https://docs.databricks.com/aws/en/admin/users-groups/scim/)).

La gestion automatique des identités ajoute utilisateurs et groupes depuis Microsoft Entra ID ou Okta, sans connecteur SCIM. Les groupes imbriqués et les services principaux ne suivent qu'avec Entra ID : "Okta does not support service principal or nested group sync". Elle exige des workspaces fédérés ([documentation officielle](https://docs.databricks.com/aws/en/admin/users-groups/automatic-identity-management)).

**Cas d'usage n°1** : Une équipe de 200 analystes est gérée dans Entra ID.
- **Avantages** : avec SCIM au niveau du compte, les groupes arrivent dans Databricks, et un départ désactive l'accès partout. Avec la gestion automatique, les groupes imbriqués et les services principaux Entra suivent aussi. Les droits Unity Catalog se posent sur des groupes, jamais sur des personnes, et un `GRANT SELECT ON SCHEMA` couvre les tables publiées plus tard.
- **Inconvénients** : un droit modifié à la main est écrasé à la synchronisation suivante, Okta ne suit pas les groupes imbriqués, et l'affectation au workspace reste à faire. L'héritage au schéma ouvre aussi ce qu'on aurait voulu garder fermé.

**Cas d'usage n°2** : Des partenaires déposent des fichiers CSV dans un volume managé, et Auto Loader les reprend.
- **Avantages** : le volume porte les droits de Unity Catalog. Il dit qui peut écrire et qui peut lire.
- **Inconvénients** : un traitement de fichiers écrit en UDF ne lit pas le volume : il passe par `read_files`.

## Points d'attention

**Le fournisseur d'identité a toujours raison.** Avec SCIM, les attributs venus de l'IdP écrasent, à la synchronisation suivante, ce qu'un administrateur a changé dans Databricks. Retirer un utilisateur du connecteur du compte le désactive dans le compte et dans tous ses workspaces. C'est voulu, mais c'est un piège pour qui corrige un droit à la main dans l'urgence.

**L'affectation au workspace reste un geste séparé.** Un groupe de compte n'entre pas seul dans un workspace : il faut l'y affecter, avec une permission. La gestion automatique des identités n'y change rien : "workspace assignment is a separate manual step" ([documentation officielle](https://docs.databricks.com/aws/en/admin/users-groups/automatic-identity-management)).

**Accorder au schéma, c'est accorder pour demain.** L'héritage de `SELECT` sur les tables futures évite d'oublier une table. Mais il ouvre aussi toute table ajoutée au schéma, y compris une table de travail qui n'aurait pas dû être lue. Le schéma devient l'unité de confidentialité : une table sensible n'a pas sa place dans un schéma ouvert en lecture.

**Un volume ne passe pas par une UDF.** Les UDF Unity Catalog n'accèdent pas aux chemins de fichiers des volumes. Une UDF qui traite des fichiers reçoit donc leur contenu, lu par `read_files`, jamais leur chemin. 
Deux autres limites s'ajoutent : pas de commande `dbutils.fs` distribuée aux exécuteurs, et pas d'accès depuis les RDD ([documentation officielle](https://docs.databricks.com/aws/en/volumes/)).

**Un job tourne avec les droits de son "Run as".** Par défaut, un admin du workspace peut choisir n'importe quel utilisateur ou service principal comme "Run as". 
Un non-admin doit avoir `CAN MANAGE` ou `IS OWNER` sur le job, et le rôle Service Principal User sur le service principal choisi ([documentation officielle](https://docs.databricks.com/aws/en/jobs/privileges)). Un job de production qui tourne sous un compte personnel perd ses droits au départ de la personne. Sous un service principal, il garde des droits que personne ne relit, si personne n'en est chargé.

## Lab

### Une identité machine et son jeton d'une heure

**Démarche** : le service principal `dbxlab-m04-reader` est créé, puis il reçoit un secret OAuth valable 5 jours. L'administrateur se donne ensuite, sur ce service principal, les rôles nécessaires pour lancer un job à son nom au dernier Lab de cette partie. Le service principal reçoit enfin le droit d'utiliser le warehouse. 

Deux fonctions shell servent tout le module :
- `reader_token` obtient un jeton d'une heure pour le lecteur
- `reader_sql` lance une requête au nom du lecteur et n'affiche que l'état, les lignes et l'erreur

Le jeton n'est valable qu'une heure : il faut relancer `reader_token` quand un appel de `reader_sql` est refusé pour jeton expiré.

La création du service principal :
```bash
# 1. Créer le service principal dbxlab-m04-reader
# (id : identifiant interne du service principal, applicationId : identifiant de client OAuth)
databricks service-principals create --display-name dbxlab-m04-reader -p dbxlab -o json \
  | jq '{id, applicationId, displayName}'
```

Résultat de la commande n°1 :
```console
$ databricks service-principals create --display-name dbxlab-m04-reader -p dbxlab -o json \
>   | jq '{id, applicationId, displayName}'
{
  "id": "72600088313278",
  "applicationId": "817d2cc2-9cd6-488f-bb72-12d137d771b7",
  "displayName": "dbxlab-m04-reader"
}
```

La récupération et la vérification de l'`applicationId` :
```bash
# 2. Récupérer l'identifiant de client OAuth (applicationId)
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m04-reader'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 3. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_APP_ID}"
```

Résultat de la commande n°3 :
```console
$ echo "length: ${#SP_CLIENT_APP_ID}"
length: 36
```

La récupération et la vérification de l'identifiant interne du service principal :
```bash
# 4. Récupérer l'identifiant interne du service principal (id)
export SP_CLIENT_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m04-reader'" \
  -o json -p dbxlab | jq -r '.[0] | .id')

# 5. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_ID}"
```

Résultat de la commande n°5 :
```console
$ echo "length: ${#SP_CLIENT_ID}"
length: 14
```

La création du secret, gardé dans `SP_CLIENT_SECRET` :
```bash
# 6. Créer un secret OAuth valable 5 jours et le récupérer
export SP_CLIENT_SECRET=$(databricks service-principal-secrets-proxy create "$SP_CLIENT_ID" \
  --lifetime "432000s" -o json --profile dbxlab | jq -r '.secret')

# 7. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_SECRET}"
```

Résultat de la commande n°7 :
```console
$ echo "length: ${#SP_CLIENT_SECRET}"
length: 36
```

La préparation, puis l'application des rôles sur le service principal :
```bash
# 8. Préparer les rôles de l'utilisateur courant sur le service principal
# (nécessaires pour lancer un job sous le service principal)
RS="accounts/$DBXLAB_ACCOUNT_ID/servicePrincipals/$SP_CLIENT_APP_ID/ruleSets/default"
ETAG=$(databricks api get "/api/2.0/preview/accounts/access-control/rule-sets?name=$RS&etag=" \
  -p dbxlab | jq -r '.etag')
ME=$(databricks current-user me -p dbxlab | jq -r '.userName')
cat > rs.json <<EOF
{
  "name": "$RS",
  "rule_set": {
    "name": "$RS",
    "etag": "$ETAG",
    "grant_rules": [
      {
        "principals": ["users/$ME"],
        "role": "roles/servicePrincipal.manager"
      },
      {
        "principals": ["users/$ME"],
        "role": "roles/servicePrincipal.user"
      }
    ]
  }
}
EOF

# 9. Appliquer les rôles sur le service principal
databricks api put /api/2.0/preview/accounts/access-control/rule-sets --json @rs.json -p dbxlab
```

Résultat de la commande n°9 :
```console
$ databricks api put /api/2.0/preview/accounts/access-control/rule-sets --json @rs.json -p dbxlab
{
  "name": "accounts/f0000000-xxxx-xxxx-xxxx-000000000000/servicePrincipals/817d2cc2-9cd6-488f-bb72-12d137d771b7/ruleSets/default",
  "etag": "1795686155233000",
  "grant_rules": [
    {
      "principals": [
        "users/lab.admin@dbxlab.fr"
      ],
      "role": "roles/servicePrincipal.manager"
    },
    {
      "principals": [
        "users/lab.admin@dbxlab.fr"
      ],
      "role": "roles/servicePrincipal.user"
    }
  ]
}
```

Le démarrage du warehouse, puis le droit `CAN_USE` donné au service principal :
```bash
# 10. Démarrer le warehouse (il doit être allumé pour que la mise à jour des droits fonctionne)
databricks warehouses start $DBXLAB_WAREHOUSE_ID -p dbxlab

# 11. Donner au service principal le droit d'utiliser le warehouse
databricks permissions update warehouses "$DBXLAB_WAREHOUSE_ID" -p dbxlab --json \
  '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'
```

Résultat de la commande n°11 :
```console
$ databricks permissions update warehouses "$DBXLAB_WAREHOUSE_ID" -p dbxlab --json \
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
      "display_name": "dbxlab-m04-reader",
      "service_principal_name": "817d2cc2-9cd6-488f-bb72-12d137d771b7"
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

L'arrêt du warehouse, la définition des fonctions `reader_token` et `reader_sql`, puis l'obtention d'un jeton :
```bash
# 12. Arrêter le warehouse
databricks warehouses stop $DBXLAB_WAREHOUSE_ID -p dbxlab

# 13. Définir la fonction qui obtient un jeton M2M d'une heure, gardé dans le shell
reader_token() {
  export SP_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
    -d grant_type=client_credentials -d scope=all-apis | jq -r .access_token)
}

# 14. Définir la fonction qui exécute une requête SQL au nom du lecteur
reader_sql() {
  jq -n --arg wh "$DBXLAB_WAREHOUSE_ID" --arg s "$1" '{warehouse_id: $wh, statement: $s, wait_timeout: "30s"}' \
  | curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
      -H "Content-Type: application/json" -d @- \
  | jq '{state: .status.state, rows: .result.data_array, error: .status.error.message}'
}

# 15. Obtenir un jeton pour le lecteur
reader_token

# 16. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_TOKEN}"
```

Résultat de la commande n°16 :
```console
$ echo "length: ${#SP_TOKEN}"
length: 991
```

La première requête au nom du lecteur :
```bash
# 17. Exécuter une requête au nom du lecteur (attendu : l'applicationId, pas l'adresse de l'administrateur)
reader_sql "SELECT current_user()"
```

Résultat de la commande n°17 :
```console
$ reader_sql "SELECT current_user()"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "817d2cc2-9cd6-488f-bb72-12d137d771b7"
    ]
  ],
  "error": null
}
```

Lecture du résultat :
- **Deux identifiants pour un même principal** : `id` (14 chiffres) désigne le service principal dans les API de gestion, par exemple pour créer son secret. `applicationId` est son identifiant de client OAuth, et c'est aussi le nom qui apparaît dans les droits.
- **Les rôles sur le service principal** : l'administrateur détient `servicePrincipal.manager` et `servicePrincipal.user`. Le second lui permet de choisir ce service principal comme "Run as" d'un job.
- **Le warehouse** : le service principal reçoit `CAN_USE`, à côté du propriétaire (`IS_OWNER`) et du groupe `admins`, qui hérite de `CAN_MANAGE`.
- **L'identité du lecteur** : `current_user()` renvoie l'`applicationId`. Les requêtes passées par `reader_sql` s'exécutent bien sous l'identité du service principal, et pas sous celle de l'administrateur.

### Un groupe de compte par l'API SCIM, sans fournisseur d'identité

**Démarche** : le groupe de compte `dbxlab-m04-analystes` est créé avec le profil du compte (`dbxlab-account`). 
Le service principal du Lab précédent y est ajouté par un message SCIM `PatchOp`, puis le groupe est affecté au workspace. 
Une dernière commande relit le groupe et ses membres.


La création du groupe de compte :
```bash
# 18. Créer le groupe de compte dbxlab-m04-analystes
databricks account groups create --display-name dbxlab-m04-analystes -p dbxlab-account -o json | jq '{id, displayName}'
```

Résultat de la commande n°18 :
```console
$ databricks account groups create --display-name dbxlab-m04-analystes -p dbxlab-account -o json | jq '{id, displayName}'
{
  "id": "80021155027045",
  "displayName": "dbxlab-m04-analystes"
}
```

La récupération et la vérification de l'identifiant du groupe :
```bash
# 19. Récupérer l'identifiant du groupe
GROUP_ID=$(databricks account groups list --filter 'displayName eq "dbxlab-m04-analystes"' -p dbxlab-account -o json | jq -r '.[0].id')

# 20. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#GROUP_ID}"
```

Résultat de la commande n°20 :
```console
$ echo "length: ${#GROUP_ID}"
length: 14
```

L'ajout du service principal au groupe, puis l'affectation du groupe au workspace :
```bash
# 21. Créer le fichier add-member.json, qui ajoute le service principal au groupe
cat > add-member.json <<EOF
{"schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
 "Operations": [{"op": "add", "path": "members", "value": [{"value": "$SP_CLIENT_ID"}]}]}
EOF

# 22. Ajouter le service principal au groupe
databricks account groups patch "$GROUP_ID" --json @add-member.json -p dbxlab-account

# 23. Affecter le groupe au workspace
databricks account workspace-assignment update "$DBXLAB_WORKSPACE_ID" "$GROUP_ID" \
  --json '{"permissions": ["USER"]}' -p dbxlab-account
```

La commande n°22 ne renvoie rien en cas de succès.

Résultat de la commande n°23 :
```console
$ databricks account workspace-assignment update "$DBXLAB_WORKSPACE_ID" "$GROUP_ID" \
>   --json '{"permissions": ["USER"]}' -p dbxlab-account
{
  "permissions": [
    "USER"
  ],
  "principal": {
    "display_name": "dbxlab-m04-analystes",
    "group_name": "dbxlab-m04-analystes",
    "principal_id": 80021155027045
  }
}
```

La relecture du groupe et de ses membres :
```bash
# 24. Relire le groupe et ses membres
databricks account groups get "$GROUP_ID" -p dbxlab-account -o json | jq '{displayName, members}'
```

Résultat de la commande n°24 :
```console
$ databricks account groups get "$GROUP_ID" -p dbxlab-account -o json | jq '{displayName, members}'
{
  "displayName": "dbxlab-m04-analystes",
  "members": [
    {
      "$ref": "ServicePrincipals/72600088313278",
      "display": "dbxlab-m04-reader",
      "value": "72600088313278"
    }
  ]
}
```

Lecture du résultat :
- **Un groupe sans fournisseur d'identité** : le groupe est créé et alimenté par les seules API SCIM du compte. Aucun IdP n'intervient.
- **Le membre est désigné par son identifiant interne** : la valeur `72600088313278` est l'`id` du service principal, et non son `applicationId`.
- **L'affectation au workspace** : le `principal_id` renvoyé est l'identifiant du groupe. Le groupe entre dans le workspace avec la permission `USER`.
- **Les membres se lisent groupe par groupe** : ils sont relus par `get`, car la liste des groupes du compte ne les renvoie pas.

> [!Note]
> La gestion automatique des identités n'est pas testée ici, car elle exige un tenant Entra ID ou Okta relié au compte.

### Le droit sur la table ne suffit pas

**Démarche** : le groupe reçoit d'abord le seul droit `SELECT` sur la table `magasins`, et le lecteur tente de la lire. Le groupe reçoit ensuite `USE CATALOG` sur le catalogue et `USE SCHEMA` sur le schéma, puis le lecteur relit la table.

La requête SQL :
```sql
-- 25. Donner au groupe le droit de lire la table magasins, et seulement ce droit
GRANT SELECT ON TABLE dbxlab.m04.magasins TO `dbxlab-m04-analystes`;
```

La commande :
```bash
# 26. Lire la table au nom du lecteur (attendu : un refus, faute de USE sur le catalogue et le schéma)
reader_sql "SELECT count(*) FROM dbxlab.m04.magasins"
```

Résultat de la commande n°26 :
```console
$ reader_sql "SELECT count(*) FROM dbxlab.m04.magasins"
{
  "state": "FAILED",
  "rows": null,
  "error": "[INSUFFICIENT_PERMISSIONS] Insufficient privileges:\nPrincipal 'dbxlab-m04-reader' does not have USE CATALOG on Catalog 'dbxlab'. SQLSTATE: 42501"
}
```

Les requêtes SQL :
```sql
-- 27. Donner au groupe le droit USE CATALOG sur le catalogue
GRANT USE CATALOG ON CATALOG dbxlab TO `dbxlab-m04-analystes`;

-- 28. Donner au groupe le droit USE SCHEMA sur le schéma
GRANT USE SCHEMA ON SCHEMA dbxlab.m04 TO `dbxlab-m04-analystes`;

-- 29. Lister les droits du groupe, du catalogue à la table
SELECT
  'CATALOG' AS niveau_objet,
  catalog_name AS objet,
  privilege_type
FROM dbxlab.information_schema.catalog_privileges
WHERE grantee = 'dbxlab-m04-analystes'
UNION ALL
SELECT
  'SCHEMA' AS niveau_objet,
  CONCAT(catalog_name, '.', schema_name) AS objet,
  privilege_type
FROM dbxlab.information_schema.schema_privileges
WHERE grantee = 'dbxlab-m04-analystes'
UNION ALL
SELECT
  'TABLE' AS niveau_objet,
  CONCAT(table_catalog, '.', table_schema, '.', table_name) AS objet,
  privilege_type
FROM dbxlab.information_schema.table_privileges
WHERE grantee = 'dbxlab-m04-analystes'
ORDER BY niveau_objet, objet;
```

Résultat de la requête n°29 :

| niveau_objet | objet               | privilege_type |
| ------------ | ------------------- | -------------- |
| CATALOG      | dbxlab              | USE_CATALOG    |
| SCHEMA       | dbxlab.m04          | USE_SCHEMA     |
| TABLE        | dbxlab.m04.magasins | SELECT         |

La commande :
```bash
# 30. Relire la table au nom du lecteur (attendu : 40)
reader_sql "SELECT count(*) FROM dbxlab.m04.magasins"
```

Résultat de la commande n°30 :
```console
$ reader_sql "SELECT count(*) FROM dbxlab.m04.magasins"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "40"
    ]
  ],
  "error": null
}
```

Lecture du résultat :
- **Un refus qui ne nomme qu'un droit** : le message ne cite que `USE CATALOG` sur `dbxlab`. Il ne dit rien du `USE SCHEMA`, qui manquait aussi.
- **Trois niveaux, trois droits** : les vues `information_schema` montrent un droit par niveau. Avec les deux `USE`, la même requête renvoie les 40 magasins.

### Un droit sur le schéma couvre les tables à venir

**Démarche** : le droit sur la table `magasins` est retiré, et `SELECT` est accordé sur le schéma. Une table est créée **ensuite** seulement, puis le lecteur la lit sans nouveau `GRANT`. 

Les requêtes SQL :
```sql
-- 31. Retirer au groupe le droit de lire la table magasins
REVOKE SELECT ON TABLE dbxlab.m04.magasins FROM `dbxlab-m04-analystes`;

-- 32. Donner au groupe le droit de lire le schéma m04
GRANT SELECT ON SCHEMA dbxlab.m04 TO `dbxlab-m04-analystes`;

-- 33. Créer la table magasins_nord après le GRANT
CREATE TABLE dbxlab.m04.magasins_nord AS
SELECT * FROM dbxlab.m04.magasins WHERE region = 'Nord';

-- 34. Lister les droits sur la nouvelle table
SHOW GRANTS ON TABLE dbxlab.m04.magasins_nord;
```

Résultat de la requête n°34 :

| Principal            | ActionType | ObjectType | ObjectKey  |
| -------------------- | ---------- | ---------- | ---------- |
| dbxlab-m04-analystes | SELECT     | SCHEMA     | dbxlab.m04 |

La commande :
```bash
# 35. Lire la nouvelle table au nom du lecteur (attendu : une lecture sans nouveau GRANT)
reader_sql "SELECT count(*) FROM dbxlab.m04.magasins_nord"
```

Résultat de la commande n°35 :
```console
$ reader_sql "SELECT count(*) FROM dbxlab.m04.magasins_nord"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "6"
    ]
  ],
  "error": null
}
```

Lecture du résultat :
- **Un droit hérité** : `SHOW GRANTS` sur la nouvelle table affiche le `SELECT` avec `ObjectType` à `SCHEMA`. La table n'a reçu aucun droit propre : elle hérite de celui du schéma.
- **Une lecture sans nouveau `GRANT`** : le lecteur compte les 6 magasins de la région Nord. Les `USE` du Lab précédent sont toujours en place.

### Déposer, lister, lire un fichier de volume

**Démarche** : un volume managé `landing` est créé dans le schéma du module. Un petit fichier CSV, créé sur le poste, y est copié par la CLI. Le volume est ensuite listé, et le fichier est lu en SQL par `read_files`.

La requête SQL :
```sql
-- 36. Créer le volume managé landing dans le schéma m04
CREATE VOLUME IF NOT EXISTS dbxlab.m04.landing COMMENT 'dbxlab - module m04 (files)';
```

Les commandes :
```bash
# 37. Créer le fichier retours.csv (un en-tête et 3 lignes)
printf 'vente_id,motif\n12,taille\n57,defaut\n91,retard\n' > retours.csv

# 38. Copier le fichier retours.csv dans le volume landing
databricks fs cp retours.csv dbfs:/Volumes/dbxlab/m04/landing/retours.csv -p dbxlab
```

Le contenu du volume `landing` :
```sql
-- 39. Lister le contenu du volume landing
LIST '/Volumes/dbxlab/m04/landing';
```

Résultat de la requête n°39 :

| path                                    | name        | size | modification_time |
| --------------------------------------- | ----------- | ---- | ----------------- |
| /Volumes/dbxlab/m04/landing/retours.csv | retours.csv | 45   | 1795683898000     |

La lecture du fichier `retours.csv` depuis le volume :
```sql
-- 40. Lire le fichier retours.csv depuis le volume landing
SELECT * FROM read_files('/Volumes/dbxlab/m04/landing/retours.csv', format => 'csv', header => true);
```

Résultat de la requête n°40 :

| vente_id | motif  | _rescued_data |
| -------- | ------ | ------------- |
| 12       | taille | null          |
| 57       | defaut | null          |
| 91       | retard | null          |

Lecture du résultat :
- **Le fichier tel qu'il a été déposé** : 45 octets, soit l'en-tête et les trois lignes. La date de modification est en millisecondes depuis 1970 : `1795683898000` correspond au 2026-11-26 à 09:04:58 UTC.
- **Une lecture sans table** : `read_files` infère le schéma depuis l'en-tête et ajoute la colonne `_rescued_data`, vide ici, qui recevrait les valeurs non conformes.

### Une UDF Unity Catalog ne lit pas un volume

**Démarche** : une UDF Python reçoit le chemin du fichier `retours.csv` du Lab précédent et tente d'en lire les 20 premiers caractères avec `open()`.

Les requêtes SQL :
```sql
-- 41. Créer une UDF Python qui renvoie les 20 premiers caractères du fichier passé en paramètre
CREATE OR REPLACE FUNCTION dbxlab.m04.head_of(p STRING) RETURNS STRING
LANGUAGE PYTHON AS $$ return open(p).read()[:20] $$;

-- 42. Appeler l'UDF sur le fichier retours.csv du volume landing (attendu : un échec)
SELECT dbxlab.m04.head_of('/Volumes/dbxlab/m04/landing/retours.csv');
```

Résultat de la requête n°42 :
```text
[UDF_USER_CODE_ERROR.GENERIC] Execution of function dbxlab.m04.head_of failed.
== Error ==
FileNotFoundError: [Errno 2] No such file or directory: '/Volumes/dbxlab/m04/landing/retours.csv'
== Stacktrace ==
  File "<udfbody>", line 1, in main
    return open(p).read()[:20] SQLSTATE: 39000
```

Lecture du résultat :
- **Le chemin n'existe pas pour l'UDF** : l'UDF reçoit un `FileNotFoundError` car son environnement isolé n'a pas de chemin `/Volumes`. C'est la limite décrite par la documentation des volumes.
- **Le contournement** : le fichier est lu par `read_files`, comme au Lab précédent, et l'UDF reçoit son contenu, pas son chemin.

### Un job qui tourne sous le service principal

**Démarche** : un notebook d'une ligne renvoie `current_user()`. Il est importé dans le workspace partagé, puis un job est créé avec le service principal `dbxlab-m04-reader` comme "Run as". 
Le job ne précise pas de calcul : il tourne en serverless. L'administrateur peut choisir ce "Run as" grâce au rôle `servicePrincipal.user` reçu au premier Lab. La sortie du notebook dit sous quelle identité il a tourné.

Les commandes :
```bash
# 43. Créer le notebook whoami.py
cat > whoami.py <<'EOF'
# Databricks notebook source
dbutils.notebook.exit(spark.sql("SELECT current_user()").first()[0])
EOF

# 44. Importer le notebook dans le workspace partagé
databricks workspace import /Workspace/Shared/dbxlab/m04/whoami --file whoami.py --format SOURCE --language PYTHON -p dbxlab

# 45. Créer le job qui exécute le notebook sous le service principal
JOB_ID=$(databricks jobs create -p dbxlab -o json --json '{
  "name": "dbxlab-m04-whoami",
  "tags": {"project": "dbxlab", "module": "m04"},
  "tasks": [{"task_key": "whoami", "notebook_task": {"notebook_path": "/Workspace/Shared/dbxlab/m04/whoami"}}],
  "run_as": {"service_principal_name": "'"$SP_CLIENT_APP_ID"'"}}' | jq -r '.job_id')

# 46. Lancer le job, attendre la fin et récupérer l'identifiant de l'exécution de la tâche
TASK_RUN_ID=$(databricks jobs run-now $JOB_ID -p dbxlab -o json | jq -r '.tasks[0].run_id')

# 47. Lire la sortie de la tâche
databricks jobs get-run-output $TASK_RUN_ID -p dbxlab -o json \
    | jq '{tasks: .metadata.tasks[0].notebook_task.notebook_path , result: .notebook_output.result, state: .metadata.tasks[0].state.result_state}'
```

Résultat de la commande n°47 :
```console
$ databricks jobs get-run-output $TASK_RUN_ID -p dbxlab -o json \
>     | jq '{tasks: .metadata.tasks[0].notebook_task.notebook_path , result: .notebook_output.result, state: .metadata.tasks[0].state.result_state}'
{
  "tasks": "/Workspace/Shared/dbxlab/m04/whoami",
  "result": "817d2cc2-9cd6-488f-bb72-12d137d771b7",
  "state": "SUCCESS"
}
```

Lecture du résultat :
- **Le job tourne sous le service principal** : le notebook renvoie l'`applicationId` de `dbxlab-m04-reader`, et non l'adresse de l'administrateur qui a créé et lancé le job.
- **Les droits du job sont ceux du lecteur** : le job lit ce que le groupe `dbxlab-m04-analystes` peut lire. Le créateur du job ne lui prête pas ses propres droits.

# Contrôle d'accès dynamique : ABAC et tags gouvernés

## Présentation

**Un droit dit qui peut lire, une politique dit ce qu'il voit** :
- Un **row filter** (filtre de lignes) est une fonction qui rend vrai ou faux pour chaque ligne. 
- Un **column mask** (masque de colonne) est une fonction qui remplace la valeur d'une colonne. 
- Unity Catalog les applique de deux façons :
    - **Table par table** : une UDF est attachée par `ALTER TABLE … SET ROW FILTER` ou `ALTER COLUMN … SET MASK`, et le propriétaire de la table la gère.
    - **Par attributs (ABAC, contrôle d'accès par attributs)** : une politique posée sur un catalogue, un schéma ou une table vise les colonnes qui portent un tag gouverné. Elle s'applique aux principaux nommés dans `TO`, sauf à ceux de `EXCEPT`.

**ABAC est GA, mais pas toutes ses extensions** :
- Le socle est GA : row filters et column masks sur les tables, vues matérialisées et streaming tables, attachés au catalogue, au schéma ou à la table. 
- Les extensions ont chacune leur statut (à fin novembre 2026) :

| Extension                                                          | Statut à fin novembre 2026 |
| ------------------------------------------------------------------ | -------------------------- |
| Accès ABAC multi-moteurs (moteurs externes)                        | GA                         |
| Politiques GRANT pour modèles, services de modèles et services MCP | GA                         |
| Politiques DENY                                                    | Beta                       |
| Politiques au niveau du metastore                                  | Beta                       |
| ABAC sur les vues (Runtime 19)                                     | Beta                       |

La page ABAC marque elle-même en Beta les politiques au niveau du metastore, les vues et les politiques DENY ([documentation officielle](https://docs.databricks.com/aws/en/data-governance/unity-catalog/abac/)).

**Un tag gouverné est un attribut à valeurs imposées** :
- Il se définit au niveau du compte, avec une liste de valeurs, par `CREATE GOVERNED TAG nom VALUES (…)`. 
- Les politiques ABAC s'appuient sur ces tags pour savoir quelle donnée protéger. Affecter un tag gouverné exige la permission `ASSIGN` sur ce tag, en plus des droits habituels. 
- Lors de l'évaluation ABAC, un tag posé sur un catalogue ou un schéma vaut pour les objets en dessous, mais "tags don't inherit to the column level" ([documentation officielle](https://docs.databricks.com/aws/en/database-objects/tags)). 
- Créer un tag gouverné rend gouvernées les affectations existantes de même clé ([documentation officielle](https://docs.databricks.com/aws/en/admin/governed-tags/manage-governed-tags)). 
- Un compte peut en avoir 1 000 au plus, avec 500 valeurs par tag. Ils ne s'appliquent ni aux SQL warehouses ni aux jobs, qui ont leur propre mécanisme de tags ([documentation officielle](https://docs.databricks.com/aws/en/admin/governed-tags/)).

**La politique suit le tag** :
- Une politique de column mask posée sur un schéma s'applique à toute colonne qui porte le tag visé (`MATCH COLUMNS has_tag_value(…)`), dans toute table du schéma. 
- La poser exige `MANAGE` sur l'objet, ou d'en être propriétaire, et `EXECUTE` sur la fonction ([documentation officielle](https://docs.databricks.com/aws/en/data-governance/unity-catalog/abac/policies)). 

**Les deux mécanismes, côte à côte**, d'après la [comparaison officielle](https://docs.databricks.com/aws/en/data-governance/unity-catalog/abac/abac-vs-rls-cm) :

|                            | ABAC                                                           | Filtre ou masque par table                        |
| -------------------------- | -------------------------------------------------------------- | ------------------------------------------------- |
| Portée                     | catalogue, schéma ou table, nouvelles tables taguées comprises | une seule table                                   |
| Désignation des principaux | `TO` / `EXCEPT`, en plus des fonctions d'identité dans l'UDF   | fonctions d'identité dans l'UDF seulement         |
| Qui peut le retirer        | pas le propriétaire de la table                                | le propriétaire de la table                       |
| Audit                      | `SHOW POLICIES`, `DESCRIBE POLICY`                             | `INFORMATION_SCHEMA.ROW_FILTERS` / `COLUMN_MASKS` |

**Cas d'usage** : Une colonne `email_client` apparaît dans une trentaine de tables d'un même catalogue, et seule l'équipe support doit la voir en clair.
- **Avantages** : un tag gouverné sur chaque colonne et une seule politique de column mask sur le catalogue suffisent. Une nouvelle table dont la colonne est taguée est protégée dès sa création. Le propriétaire d'une table ne peut pas retirer la politique.
- **Inconvénients** : la règle vit loin de la table, un tag supprimé casse les requêtes, et un calcul en Runtime inférieur à 16.4 n'accède plus du tout aux tables. Chaque colonne doit être taguée, puisque le tag ne descend pas jusqu'à la colonne.

**Cas d'usage** : Une seule table de référence porte une règle métier propre, qui ne se généralise pas.
- **Avantages** : le filtre par table reste simple, lisible dans la définition de la table, et géré par son propriétaire. La comparaison officielle le réserve à "a small, stable set of tables".
- **Inconvénients** : la table filtrée ne se partage pas par OpenSharing, ne se clone pas et n'offre pas de time travel. La même règle, répétée sur plusieurs tables, se maintient table par table.

## Points d'attention

**La GA d'ABAC a changé un comportement.** À travers une vue ou une fonction, les row filters et column masks sont désormais évalués avec l'identité de l'utilisateur qui lance la requête, et non plus avec celle du propriétaire de la vue ou de la fonction. 
Une vue "de service" qui contournait un filtre au profit de son propriétaire ne le contourne plus.

**Le calcul compte.** Il faut du serverless, du calcul standard en Runtime 16.4 ou plus, ou du calcul dédié en Runtime 16.4 ou plus avec le filtrage fin activé. 
En dessous de 16.4, les tables protégées par ABAC sont **inaccessibles** ([documentation officielle](https://docs.databricks.com/aws/en/data-governance/unity-catalog/abac/requirements)).

**Un seul filtre par table et par utilisateur.** Un seul row filter distinct peut se résoudre par table et par utilisateur, et un seul column mask par colonne. 
Plusieurs politiques ne cohabitent que si elles aboutissent à la même UDF avec les mêmes arguments, sinon la requête échoue. 
La règle vaut aussi entre un filtre posé à la main et une politique : la même fonction passe, deux fonctions différentes bloquent l'accès, même si elles rendent le même résultat. 
Passer d'un filtre par table à ABAC demande donc de retirer le filtre manuel avant de poser la politique, ou de garder la même fonction pendant la bascule.

**La gouvernance s'arrête aux objets dérivés.** Une table protégée par ABAC ne peut être clonée, en `DEEP` ou en `SHALLOW`, que par un principal exempté de la politique, qui la lit sans filtre ni masque. 
Les index AI Search créés depuis une table protégée n'appliquent pas ses politiques : une donnée filtrée dans la table ne l'est plus dans l'index qui en dérive. 
Une table protégée ne se partage par OpenSharing que si le propriétaire du partage est exempté de la politique. 
Les vues matérialisées et les streaming tables évaluent les politiques avec l'identité de leur propriétaire ou de leur "Run as", qui doit donc figurer dans `EXCEPT`.

**Les quotas sont larges** : À fin novembre 2026, la documentation donne les quotas suivants ([documentation officielle](https://docs.databricks.com/aws/en/data-governance/unity-catalog/abac/requirements)) :
- **Par conteneur** : 10 000 politiques par metastore, 100 par catalogue, 100 par schéma et 50 par table.
- **Par politique** : 20 principaux (`TO` et `EXCEPT` réunis).
- **Par clause `MATCH COLUMNS`** : 6 conditions de colonnes pour un row filter, 3 pour un column mask.

**Le filtre par table ferme trois portes** :
- Une table filtrée à la main ne se partage pas par OpenSharing. 
- Le time travel n'y est pas pris en charge, alors qu'il est en Beta sous ABAC. 
- Les clones `DEEP` et `SHALLOW` y sont refusés, alors que sous ABAC les principaux de `EXCEPT` peuvent cloner et partager. 


**Un tag gouverné est un contrat.** Supprimer un tag cité par une politique fait échouer toutes les requêtes de son périmètre. Il faut modifier ou supprimer les politiques avant le tag. 
Créer un tag gouverné ne nettoie pas non plus les affectations existantes hors liste : elles restent en place. 
Enfin, la règle vit loin de la table : un propriétaire dont la requête échoue ne voit pas pourquoi tant qu'il ne lit pas les politiques effectives.

## Lab

Les tags gouvernés vivent au niveau du compte. Leurs noms portent le préfixe `dbxlab_m04_` pour ne rien croiser d'existant, et ils sont supprimés au nettoyage. 
Toutes les politiques visent le groupe `dbxlab-m04-analystes`. 
Vous, administrateur, n'en êtes pas membre : vous êtes hors de `TO`, donc aucune politique ne s'applique à vous.

### Un masque déclenché par le tag

**Démarche** : un tag gouverné `dbxlab_m04_pii` est créé, puis posé sur la colonne `email_client` de la table `ventes`. Une politique de column mask, attachée au schéma, masque toute colonne qui porte ce tag pour le groupe `dbxlab-m04-analystes`. La colonne est lue par l'administrateur, puis par le lecteur. Dans un deuxième temps, une nouvelle table est créée, avec une colonne d'un autre nom qui porte le même tag, sans nouvelle politique.

Les droits nécessaires pour ce Lab :
- **Le tag** : le droit `CREATE` sur les tags gouvernés du compte, que les admins du compte et du workspace ont par défaut
- **La politique** : `MANAGE` sur le schéma, ou en être propriétaire, et `EXECUTE` sur la fonction de masquage

Les requêtes SQL :
```sql
-- 1. Créer le tag gouverné, au niveau du compte
CREATE GOVERNED TAG dbxlab_m04_pii VALUES ('email');

-- 2. Poser le tag sur la colonne ventes.email_client
SET TAG ON COLUMN dbxlab.m04.ventes.email_client dbxlab_m04_pii = email;

-- 3. Créer la fonction de masquage email_domain (ne garde que le domaine)
CREATE OR REPLACE FUNCTION dbxlab.m04.email_domain(e STRING) RETURNS STRING
RETURN concat('***@', split_part(e, '@', 2));

-- 4. Créer la politique de masquage pour le groupe dbxlab-m04-analystes
CREATE POLICY mask_email ON SCHEMA dbxlab.m04
COLUMN MASK dbxlab.m04.email_domain
TO `dbxlab-m04-analystes`
FOR TABLES MATCH COLUMNS has_tag_value('dbxlab_m04_pii', 'email') AS e ON COLUMN e;

-- 5. Lire la colonne en tant qu'administrateur (attendu : valeurs en clair, l'administrateur est hors de TO)
SELECT email_client FROM dbxlab.m04.ventes LIMIT 3;
```

Résultat de la requête n°5 :

| email_client            |
| ----------------------- |
| client85384@example.com |
| client108@example.com   |
| client73077@example.com |

Les commandes :
```bash
# 6. Rafraîchir le jeton du lecteur
reader_token

# 7. Lire la colonne email_client au nom du lecteur (attendu : valeurs masquées)
reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
```

Résultat de la commande n°7 :
```console
$ reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "***@example.com"
    ],
    [
      "***@example.com"
    ],
    [
      "***@example.com"
    ]
  ],
  "error": null
}
```

Deuxième temps : une nouvelle table, une colonne d'un autre nom, le même tag, et aucune nouvelle politique.

Les requêtes SQL :
```sql
-- 8. Créer la table clients_contact, avec une colonne courriel
CREATE TABLE dbxlab.m04.clients_contact AS
SELECT client_id, concat('client', CAST(client_id AS STRING), '@example.com') AS courriel
FROM dbxlab.m04.clients LIMIT 1000;

-- 9. Poser le tag sur la colonne courriel de la nouvelle table
SET TAG ON COLUMN dbxlab.m04.clients_contact.courriel dbxlab_m04_pii = email;
```

Les commandes :
```bash
# 10. Rafraîchir le jeton du lecteur
reader_token

# 11. Lire la colonne courriel au nom du lecteur (attendu : valeurs masquées)
reader_sql "SELECT courriel FROM dbxlab.m04.clients_contact LIMIT 3"
```

Résultat de la commande n°11 :
```console
$ reader_sql "SELECT courriel FROM dbxlab.m04.clients_contact LIMIT 3"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "***@example.com"
    ],
    [
      "***@example.com"
    ],
    [
      "***@example.com"
    ]
  ],
  "error": null
}
```

Lecture du résultat :
- **Le masque suit le principal** : l'administrateur, hors de `TO`, lit les adresses en clair. Le lecteur, membre de `dbxlab-m04-analystes`, ne voit que le domaine.
- **Le masque suit le tag** : la table `clients_contact` n'existait pas quand la politique a été créée, et sa colonne porte un autre nom. Le tag a suffi : la politique du schéma s'applique dès qu'il est posé.
- **La lecture reste permise** : le lecteur lit la nouvelle table grâce au `SELECT` accordé sur le schéma. La politique ne retire pas la ligne, elle ne change que la valeur retournée.

### Un row filter par tag, puis la limite d'un seul filtre

**Démarche** : un tag gouverné `dbxlab_m04_geo` est posé sur la colonne `region` de la table `ventes`. Une politique de row filter, attachée au schéma, ne laisse voir au groupe `dbxlab-m04-analystes` que les lignes de la région `IDF` : la fonction de filtre rend vrai pour les lignes visibles. 
Une seconde politique atteint ensuite la même table pour le même groupe, avec une autre fonction. La requête du lecteur doit alors échouer, puisqu'un seul row filter peut se résoudre par table et par utilisateur.

Les requêtes SQL :
```sql
-- 12. Créer le tag gouverné dbxlab_m04_geo
CREATE GOVERNED TAG dbxlab_m04_geo VALUES ('region');

-- 13. Poser le tag sur la colonne region de la table ventes
SET TAG ON COLUMN dbxlab.m04.ventes.region dbxlab_m04_geo = region;

-- 14. Créer la fonction de filtre qui ne garde que la région IDF
CREATE OR REPLACE FUNCTION dbxlab.m04.region_idf(r STRING) RETURNS BOOLEAN RETURN r = 'IDF';

-- 15. Créer la politique qui applique ce filtre aux colonnes taguées, pour le groupe dbxlab-m04-analystes
CREATE POLICY idf_only ON SCHEMA dbxlab.m04
ROW FILTER dbxlab.m04.region_idf
TO `dbxlab-m04-analystes`
FOR TABLES MATCH COLUMNS has_tag_value('dbxlab_m04_geo', 'region') AS r USING COLUMNS (r);
```

Les commandes :
```bash
# 16. Rafraîchir le jeton du lecteur
reader_token

# 17. Compter les ventes par région au nom du lecteur (attendu : IDF seulement)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
```

Résultat de la commande n°17 :
```console
$ reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "IDF",
      "1749763"
    ]
  ],
  "error": null
}
```

Les requêtes SQL :
```sql
-- 18. Créer une seconde fonction de filtre, qui ne garde que la région Nord
CREATE OR REPLACE FUNCTION dbxlab.m04.region_nord(r STRING) RETURNS BOOLEAN RETURN r = 'Nord';

-- 19. Créer une seconde politique sur les mêmes colonnes taguées, pour le même groupe
CREATE POLICY nord_only ON SCHEMA dbxlab.m04
ROW FILTER dbxlab.m04.region_nord
TO `dbxlab-m04-analystes`
FOR TABLES MATCH COLUMNS has_tag_value('dbxlab_m04_geo', 'region') AS r USING COLUMNS (r);
```

Les commandes :
```bash
# 20. Rafraîchir le jeton du lecteur
reader_token

# 21. Relancer la même requête au nom du lecteur (attendu : une erreur, deux filtres)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
```

Résultat de la commande n°21 :
```console
$ reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
{
  "state": "FAILED",
  "rows": null,
  "error": "[ErrorClass=INVALID_PARAMETER_VALUE.UC_ABAC_MULTIPLE_ROW_FILTERS] Evaluation of ABAC policies on 'dbxlab.m04.ventes' resulted in multiple row filters. The following policies each apply a row filter: idf_only(ID: ABAC_POLICY/53397215-b8dc-459f-b6c4-29ee2d844dc5), nord_only(ID: ABAC_POLICY/9ceae64e-409c-4071-9828-0fbc14ba49fc). At most one row filter is allowed."
}
```

La requête SQL :
```sql
-- 22. Supprimer la politique nord_only (retour à un seul filtre, sur IDF)
DROP POLICY nord_only ON SCHEMA dbxlab.m04;
```

La requête n°22 ne renvoie rien en cas de succès.

Lecture du résultat :
- **Le filtre agit avant l'agrégat** : le lecteur ne voit qu'une région : le compte égale exactement l'effectif `IDF` de la requête n°10 du Lab d'initialisation. Les autres lignes n'existent pas pour lui : la requête ne signale rien.
- **Deux filtres, aucune ligne** : la seconde politique ne s'ajoute pas à la première, ni par union ni par intersection. La requête échoue, et le message nomme les deux politiques en conflit avec leur identifiant.
- **Une erreur à la lecture** : `CREATE POLICY nord_only` a réussi. Le conflit n'apparaît qu'à la requête du lecteur, sur une table que son propriétaire n'a pas modifiée.

### La liste de valeurs s'impose, sauf au passé

**Démarche** : un tag ordinaire `dbxlab_m04_owner` est posé sur la table `magasins` **avant** que sa clé devienne gouvernée. Un tag gouverné de même nom est ensuite créé, avec une liste de deux valeurs. Deux affectations sont tentées, l'une avec une valeur de la liste, l'autre hors liste. La vue `information_schema.table_tags` montre enfin ce qui reste posé.

Les requêtes SQL :
```sql
-- 23. Poser un tag ordinaire dbxlab_m04_owner sur la table magasins
SET TAG ON TABLE dbxlab.m04.magasins dbxlab_m04_owner = marketing;

-- 24. Créer un tag gouverné de même nom, limité à deux valeurs
CREATE GOVERNED TAG dbxlab_m04_owner VALUES ('finance', 'sales');

-- 25. Poser le tag gouverné sur la table produits, avec une valeur de la liste
SET TAG ON TABLE dbxlab.m04.produits dbxlab_m04_owner = finance;

-- 26. Poser le tag gouverné sur la table clients, avec une valeur hors liste (attendu : un refus)
SET TAG ON TABLE dbxlab.m04.clients dbxlab_m04_owner = hr;
```

Résultat de la requête n°26 :
```text
[RequestId=4fb610a2-0c90-4872-83b8-fdea82c1f41f ErrorClass=INVALID_PARAMETER_VALUE.UC_TAG_POLICY_VALUE_NOT_ALLOWED] Tag value hr is not an allowed value for tag policy key dbxlab_m04_owner. Allowed values: [finance, sales].
```

La requête SQL :
```sql
-- 27. Lister les tables du schéma qui portent le tag dbxlab_m04_owner
SELECT table_name, tag_name, tag_value
FROM dbxlab.information_schema.table_tags
WHERE schema_name = 'm04' AND tag_name = 'dbxlab_m04_owner';
```

Résultat de la requête n°27 :

| table_name | tag_name         | tag_value |
| ---------- | ---------------- | --------- |
| magasins   | dbxlab_m04_owner | marketing |
| produits   | dbxlab_m04_owner | finance   |

Lecture du résultat :
- **La liste s'impose à toute nouvelle affectation** : la valeur `hr` est refusée, et le message rappelle les valeurs permises. La valeur `finance` est acceptée.
- **Le passé n'est pas nettoyé** : la valeur `marketing`, posée avant la création du tag gouverné, reste sur `magasins`. L'affectation est devenue gouvernée sans être corrigée. La documentation précise que cette valeur hors liste ne pourrait plus être posée à nouveau.
- **Un inventaire à faire avant de gouverner une clé** : créer un tag gouverné sur une clé déjà utilisée ne corrige pas les valeurs hors liste. Il faut les chercher soi-même, par exemple dans `information_schema.table_tags`.

### La même règle, par politique puis à la main

**Démarche** : le Lab se déroule en trois temps.
- **Une table neuve** : la table `ventes_2026` est créée par CTAS depuis `ventes`. On regarde si elle hérite des tags de colonne, puis on tague sa colonne `region`, sans créer de nouvelle politique.
- **Un filtre manuel identique** : un row filter manuel est posé sur `ventes` avec **la même fonction** que la politique `idf_only`.
- **Un filtre manuel différent** : le filtre manuel est remplacé par une fonction **différente**, `region_nord`.

Les requêtes SQL :
```sql
-- 28. Créer la table ventes_2026 à partir de ventes
CREATE TABLE dbxlab.m04.ventes_2026 AS
SELECT * FROM dbxlab.m04.ventes WHERE date_vente >= DATE'2026-01-01';

-- 29. Lister les tags de colonne de ventes et de ventes_2026 (la nouvelle table a-t-elle hérité des tags ?)
SELECT table_name, tag_name, tag_value
FROM dbxlab.information_schema.column_tags
WHERE schema_name = 'm04' and table_name in ('ventes','ventes_2026');
```

Résultat de la requête n°29 :

| table_name | tag_name       | tag_value |
| ---------- | -------------- | --------- |
| ventes     | dbxlab_m04_pii | email     |
| ventes     | dbxlab_m04_geo | region    |

La requête SQL :
```sql
-- 30. Poser le tag dbxlab_m04_geo sur la colonne region de ventes_2026 (la politique du schéma la couvre, sans nouvelle politique)
SET TAG ON COLUMN dbxlab.m04.ventes_2026.region dbxlab_m04_geo = region;
```

Les commandes :
```bash
# 31. Rafraîchir le jeton du lecteur
reader_token

# 32. Compter les ventes de ventes_2026 par région au nom du lecteur (attendu : IDF seulement)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes_2026 GROUP BY region"
```

Résultat de la commande n°32 :
```console
$ reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes_2026 GROUP BY region"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "IDF",
      "794841"
    ]
  ],
  "error": null
}
```

Les requêtes SQL :
```sql
-- 33. Poser un row filter manuel (sans ABAC) avec la fonction region_idf, celle de la politique idf_only
ALTER TABLE dbxlab.m04.ventes SET ROW FILTER dbxlab.m04.region_idf ON (region);

-- 34. Compter les ventes par région en tant qu'administrateur (le filtre manuel s'applique-t-il au propriétaire ?)
SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region;
```

Résultat de la requête n°34 :

| region | count(1) |
| ------ | -------- |
| IDF    | 1749763  |

Les commandes :
```bash
# 35. Rafraîchir le jeton du lecteur
reader_token

# 36. Compter les ventes par région au nom du lecteur (attendu : IDF seulement, sans erreur)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
```

Résultat de la commande n°36 :
```console
$ reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "IDF",
      "1749763"
    ]
  ],
  "error": null
}
```

Les requêtes SQL :
```sql
-- 37. Remplacer le row filter manuel par la fonction region_nord, différente de celle de la politique
ALTER TABLE dbxlab.m04.ventes SET ROW FILTER dbxlab.m04.region_nord ON (region);

-- 38. Compter les ventes par région en tant qu'administrateur
SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region;
```

Résultat de la requête n°38 :

| region | count(1) |
| ------ | -------- |
| Nord   | 1502226  |

Les commandes :
```bash
# 39. Rafraîchir le jeton du lecteur
reader_token

# 40. Compter les ventes par région au nom du lecteur (attendu : une erreur, deux filtres différents)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
```

Résultat de la commande n°40 :
```console
$ reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
{
  "state": "FAILED",
  "rows": null,
  "error": "[ErrorClass=INVALID_PARAMETER_VALUE.UC_ABAC_AND_NATIVE_ROW_FILTERS] Evaluation of ABAC policies on 'dbxlab.m04.ventes' resulted in multiple row filters. The native row filter 'dbxlab.m04.region_nord' and the following ABAC policies each apply a row filter: idf_only(ID: ABAC_POLICY/53397215-b8dc-459f-b6c4-29ee2d844dc5). At most one row filter is allowed."
}
```

Lecture du résultat :
- **Le CTAS ne copie pas les tags** : la requête n°29 ne montre des tags que sur `ventes`. La colonne `region` de `ventes_2026` doit être taguée à la main. Sa colonne `email_client` n'est pas taguée non plus : la politique `mask_email` ne la couvre donc pas.
- **Un tag suffit, sans nouvelle politique** : une fois `region` taguée, la politique `idf_only` du schéma s'applique à `ventes_2026`. Le lecteur ne voit que les ventes de l'IDF en 2026.
- **Le filtre manuel s'applique à tous** : la fonction ne teste pas l'identité. L'administrateur, que la politique laisse hors de `TO`, ne voit plus que l'IDF à la requête n°34, puis que le Nord à la requête n°38.
- **Même fonction, pas de conflit** : avec `region_idf` des deux côtés, la requête du lecteur réussit. Avec `region_nord`, elle échoue, avec le code `UC_ABAC_AND_NATIVE_ROW_FILTERS`, qui nomme le filtre manuel et la politique en conflit. C'est la règle de la [comparaison officielle](https://docs.databricks.com/aws/en/data-governance/unity-catalog/abac/abac-vs-rls-cm) : deux fonctions différentes bloquent l'accès.

### Ce que le filtre manuel interdit

**Démarche** : le filtre manuel `region_nord` est encore posé sur `ventes`. Trois opérations sont tentées : le time travel, un shallow clone et l'ajout à un partage OpenSharing. Toutes les trois doivent être refusées. 
Le filtre manuel est ensuite retiré : `ventes` n'est plus gouvernée que par ABAC, et vous êtes hors de `TO` pour chacune de ses politiques. Les mêmes opérations sont tentées à nouveau.

La lecture de la version 0 de la table `ventes` :
```sql
-- 41. Lire la table ventes dans sa version 0 (attendu : un refus)
SELECT count(*) FROM dbxlab.m04.ventes VERSION AS OF 0;
```

Résultat de la requête n°41 :
```text
[ROW_LEVEL_SECURITY_FEATURE_NOT_SUPPORTED.TIME_TRAVEL] Row level security policies for `dbxlab`.`m04`.`ventes` are not supported: Time travel for table with row level security policy SQLSTATE: 0A000
```

La création d'un shallow clone :
```sql
-- 42. Créer un shallow clone de la table ventes (attendu : un refus)
CREATE TABLE dbxlab.m04.ventes_clone SHALLOW CLONE dbxlab.m04.ventes;
```

Résultat de la requête n°42 :
```text
[ROW_LEVEL_SECURITY_TABLE_CLONE_SOURCE_NOT_SUPPORTED] SHALLOW clone from table `dbxlab`.`m04`.`ventes` with row level security policy is not supported. SQLSTATE: 0A000
```

La création du partage, puis l'ajout de la table `ventes` :
```sql
-- 43. Créer le partage dbxlab_m04_share
CREATE SHARE IF NOT EXISTS dbxlab_m04_share COMMENT 'dbxlab - module m04';

-- 44. Ajouter la table ventes au partage (attendu : un refus)
ALTER SHARE dbxlab_m04_share ADD TABLE dbxlab.m04.ventes;
```

Résultat de la requête n°44 :
```text
[RequestId=f8b5ee06-f884-4968-90cf-52809286cf0a ErrorClass=INVALID_PARAMETER_VALUE] Table ventes has row level security or column masks, which is not supported by Delta Sharing.
```

Le retrait du row filter manuel, puis une nouvelle lecture de la version 0 :
```sql
-- 45. Retirer le row filter manuel de la table ventes (seules les politiques ABAC restent)
ALTER TABLE dbxlab.m04.ventes DROP ROW FILTER;

-- 46. Lire la table ventes dans sa version 0 (attendu : un succès, time travel en Beta sous ABAC)
SELECT count(*) FROM dbxlab.m04.ventes VERSION AS OF 0;
```

Résultat de la requête n°46 :

| count(1) |
| -------- |
| 10000000 |

La création du clone et l'ajout de la table au partage, puis le retrait de la table et la suppression du clone :
```sql
-- 47. Créer un shallow clone de la table ventes (attendu : un succès, l'administrateur est hors de TO)
CREATE TABLE dbxlab.m04.ventes_clone SHALLOW CLONE dbxlab.m04.ventes;

-- 48. Ajouter la table ventes au partage (attendu : un succès, le propriétaire du partage n'est pas visé)
ALTER SHARE dbxlab_m04_share ADD TABLE dbxlab.m04.ventes;

-- 49. Retirer la table ventes du partage (pour réutiliser le partage plus loin)
ALTER SHARE dbxlab_m04_share REMOVE TABLE dbxlab.m04.ventes;

-- 50. Supprimer le shallow clone
DROP TABLE dbxlab.m04.ventes_clone;
```

Lecture du résultat :
- **Trois refus, trois codes** : le time travel et le clone sont refusés par Unity Catalog, avec un code `ROW_LEVEL_SECURITY_…` et le `SQLSTATE` `0A000` (fonctionnalité non prise en charge). Le partage est refusé par OpenSharing, dont le message garde l'ancien nom, Delta Sharing.
- **Le filtre manuel vaut pour tout le monde** : ces refus touchent l'administrateur, propriétaire de la table. Le filtre par table n'a pas de clause `EXCEPT` : personne n'y échappe.
- **Sous ABAC, les principaux non visés passent** : une fois le filtre manuel retiré, la version 0 se lit (10 millions de lignes), le clone se crée et la table entre dans le partage. L'administrateur n'est pas dans `TO`, donc aucune politique ne s'applique à lui.

### Supprimer un tag cité par une politique casse les requêtes

**Démarche** : la politique `mask_email`, créée au premier Lab de cette section, cite le tag gouverné `dbxlab_m04_pii`. Le tag est supprimé sans toucher à la politique. La colonne est lue par l'administrateur, puis par le lecteur. La politique est ensuite supprimée, et le lecteur relit la colonne.

Les requêtes SQL :
```sql
-- 51. Supprimer le tag gouverné dbxlab_m04_pii, sans supprimer la politique qui le cite
DROP GOVERNED TAG dbxlab_m04_pii;

-- 52. Lire la colonne email_client en tant qu'administrateur
SELECT email_client FROM dbxlab.m04.ventes LIMIT 3;
```

Résultat de la requête n°52 :

| email_client            |
| ----------------------- |
| client85384@example.com |
| client108@example.com   |
| client73077@example.com |

Les commandes :
```bash
# 53. Rafraîchir le jeton du lecteur
reader_token

# 54. Lire la colonne email_client au nom du lecteur (attendu : une erreur)
reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
```

Résultat de la commande n°54 :
```console
$ reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
{
  "state": "FAILED",
  "rows": null,
  "error": "[ErrorClass=INVALID_PARAMETER_VALUE.UC_ABAC_INVALID_TAG_POLICY_VALUE] Error evaluating ABAC policies on 'dbxlab.m04.ventes'. Policy 'ABAC_POLICY/8c330eac-f5ec-49f1-954b-cf75a5102c2d' references invalid tag value `email` for key `dbxlab_m04_pii`. Ensure the governed tag value is valid."
}
```

La requête SQL :
```sql
-- 55. Supprimer la politique mask_email
DROP POLICY mask_email ON SCHEMA dbxlab.m04;
```

Les commandes :
```bash
# 56. Rafraîchir le jeton du lecteur
reader_token

# 57. Relire la colonne email_client au nom du lecteur (attendu : un succès, valeurs en clair)
reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
```

Résultat de la commande n°57 :
```console
$ reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "client112076@example.com"
    ],
    [
      "client181704@example.com"
    ],
    [
      "client77735@example.com"
    ]
  ],
  "error": null
}
```

Lecture du résultat :
- **La suppression du tag est acceptée** : `DROP GOVERNED TAG` réussit alors qu'une politique cite le tag. Rien ne prévient au moment de la suppression.
- **Seuls les principaux visés sont touchés** : l'administrateur, hors de `TO`, lit toujours la colonne. Pour le lecteur, visé par la politique, la requête échoue au lieu de renvoyer des valeurs masquées.
- **Un code différent de celui de la documentation** : la documentation annonce `UC_ABAC_UNKNOWN_TAG_POLICY` mais le Lab obtient `UC_ABAC_INVALID_TAG_POLICY_VALUE`. La documentation explique que la clé et ses valeurs restent posées sur les objets, mais ne sont plus gouvernées : la politique retrouve la clé, et c'est la valeur `email` qu'elle juge invalide.
- **Supprimer la politique rouvre l'accès, sans masque** : après `DROP POLICY`, le lecteur lit les adresses en clair. L'ordre à suivre est donc de modifier ou de supprimer la politique d'abord, puis le tag. 

# Couche sémantique : les metric views

## Présentation

**Une mesure définie une fois.** Une metric view est "the core implementation of Unity Catalog semantics in Unity Catalog". Elle déclare des champs (les axes, *fields*) et des mesures (les agrégats, *measures*) ([documentation officielle](https://docs.databricks.com/aws/en/metric-views/)). 
L'agrégation se calcule **à la requête**, au grain demandé, alors qu'une vue standard fige son `GROUP BY` à la création. 
Une metric view se modélise en étoile ou en flocon, avec des jointures sur plusieurs niveaux. 
Elle accepte des mesures de fenêtre, une matérialisation rafraîchie de façon incrémentale, que le moteur utilise en réécrivant les requêtes, et des métadonnées pour les agents (synonymes, noms d'affichage, formats). 

**La définition est un document YAML.** La spécification, par exemple `version: 1.1`, déclare notamment `source`, `joins`, `fields` et `measures`. Le mot-clé `dimensions` reste accepté comme synonyme de `fields` "for backward compatibility". Une mesure peut réutiliser une mesure définie avant elle par `MEASURE(nom)`, sans répéter l'agrégat. 
La metric view se crée par `CREATE VIEW … WITH METRICS LANGUAGE YAML AS $$ … $$` et se lit par `MEASURE()` avec un `GROUP BY`.

**Les fonctions dépendent du Runtime.** Le tableau suivant donne le Runtime minimal de chaque fonction, et son statut à fin novembre 2026 quand il est publié ([disponibilité des fonctions](https://docs.databricks.com/aws/en/uc-semantics/metric-views/feature-availability)) :

| Runtime minimal | Fonction                                                 | Statut à fin novembre 2026 |
| --------------- | -------------------------------------------------------- | -------------------------- |
| 17.3            | flocon, matérialisation, métadonnées pour agents         | non précisé                |
| 18.0            | mode de compatibilité BI                                 | Beta                       |
| 18.1            | jointures un-à-plusieurs, mesures de fenêtre             | mesures de fenêtre GA      |
| 18.2            | paramètres                                               | GA                         |
| 19              | relations entre metric views                             | Beta                       |

**Cas d'usage** : Trois tableaux de bord affichent un chiffre d'affaires et un panier moyen. L'un compte les retours, l'autre non, et le troisième fait la moyenne des paniers moyens mensuels.
- **Avantages** : la metric view fixe la mesure une fois, avec son filtre, et la sert à toutes les mailles, ratios compris. Les tableaux de bord, Genie et les outils BI lisent la même définition.
- **Inconvénients** : chaque consommateur doit tourner sur un Runtime assez récent pour les fonctions employées. Hors de Databricks, la lecture passe par le mode de compatibilité BI, en Beta et absent du connecteur Power BI.

## Points d'attention

**Le contrat dépend du Runtime de chaque consommateur.** Une définition qui emploie des relations entre metric views (Runtime 19) ne se lit pas sur un cluster en 18 LTS. Une définition à paramètres demande au moins le Runtime 18.2 pour être interrogée.

**Le mode de compatibilité BI a ses limites.** Ce mode permet d'interroger les metric views depuis des outils BI externes. 
À fin novembre 2026, il est en Beta, et demande un SQL warehouse ou un Runtime 18.0 ou plus. Plusieurs limites s'appliquent ([documentation officielle](https://docs.databricks.com/aws/en/partners/bi/bi-metric-view)) :
- **Power BI** : le mode n'est pas disponible dans le connecteur Databricks pour Power BI. La publication des metric views comme modèles sémantiques Power BI est en Private Preview.
- **Jointures** : la réécriture automatique des requêtes ne fonctionne pas sur une jointure, au moment de la requête, entre une metric view et une autre table. Les requêtes qui appellent `MEASURE()` directement acceptent ces jointures.
- **Totaux** : certains outils BI calculent les totaux côté client. Pour une mesure non additive, un ratio ou un comptage distinct, ces totaux "might display incorrect values".
- **Session** : le mode se règle par session (`SET metric_view_bi_compatibility_mode = true;` sur un SQL warehouse). Il faut le régler à nouveau à chaque connexion.

## Lab

### Une mesure, plusieurs axes

**Démarche** : la metric view `orders_mv` est créée sur la table d'exemple `samples.tpch.orders`. Elle déclare trois champs (mois, année et statut de la commande) et trois mesures. La mesure `avg_order_value` réutilise les deux autres, `total_revenue` et `order_count`, par `MEASURE()`. La mesure `total_revenue` est ensuite lue sur deux axes différents, sans modifier la vue.

La création de la metric view, puis le chiffre d'affaires par mois :
```sql
-- 1. Créer la metric view orders_mv
CREATE OR REPLACE VIEW dbxlab.m04.orders_mv
WITH METRICS LANGUAGE YAML AS $$
version: 1.1
source: samples.tpch.orders
fields:
  - name: order_month
    expr: DATE_TRUNC('MONTH', o_orderdate)
  - name: order_year
    expr: DATE_TRUNC('YEAR', o_orderdate)
  - name: order_status
    expr: o_orderstatus
measures:
  - name: order_count
    expr: COUNT(1)
  - name: total_revenue
    expr: SUM(o_totalprice)
  - name: avg_order_value
    expr: MEASURE(total_revenue) / MEASURE(order_count)
$$;

-- 2. Lire le chiffre d'affaires par mois, pour les 6 premiers mois
SELECT order_month, MEASURE(total_revenue) AS revenue
FROM dbxlab.m04.orders_mv GROUP BY ALL ORDER BY order_month
LIMIT 6;
```

Résultat de la requête n°2 :

| order_month              | revenue        |
| ------------------------ | -------------- |
| 1992-01-01T00:00:00.000Z | 14632465461.03 |
| 1992-02-01T00:00:00.000Z | 13702881250.25 |
| 1992-03-01T00:00:00.000Z | 14471982842.46 |
| 1992-04-01T00:00:00.000Z | 14154839483.68 |
| 1992-05-01T00:00:00.000Z | 14488605743.39 |
| 1992-06-01T00:00:00.000Z | 14141698293.18 |

Le chiffre d'affaires par statut de commande :
```sql
-- 3. Lire le chiffre d'affaires par statut de commande
SELECT order_status, MEASURE(total_revenue) AS revenue
FROM dbxlab.m04.orders_mv GROUP BY ALL;
```

Résultat de la requête n°3 :

| order_status | revenue         |
| ------------ | --------------- |
| P            | 35333603011.43  |
| F            | 549181919365.27 |
| O            | 548923692869.55 |

Lecture du résultat :
- **Une définition, deux mailles** : la même mesure `total_revenue` se lit par mois puis par statut. La vue ne contient aucun `GROUP BY` : c'est la requête qui choisit l'axe, et le moteur calcule l'agrégat à ce grain.
- **La mesure se lit par `MEASURE()`** : une metric view ne se lit pas comme une table. Une mesure s'appelle par `MEASURE(nom)`, et le `GROUP BY ALL` regroupe sur les champs sélectionnés.

### Un ratio juste à toutes les mailles

**Démarche** : le panier moyen annuel (mesure `avg_order_value`) est lu dans la metric view. Il est ensuite recalculé par une requête ordinaire sur la table source, qui doit écrire la règle en entier : somme des montants divisée par le nombre de commandes, pour chaque année.

Le panier moyen par année, lu dans la metric view :
```sql
-- 4. Lire le panier moyen par année dans la metric view (le moteur recalcule le ratio pour chaque année)
SELECT order_year, MEASURE(avg_order_value) AS aov_metric_view
FROM dbxlab.m04.orders_mv GROUP BY ALL ORDER BY order_year;
```

Résultat de la requête n°4 :

| order_year               | aov_metric_view     |
| ------------------------ | ------------------- |
| 1992-01-01T00:00:00.000Z | 151049.904222645856 |
| 1993-01-01T00:00:00.000Z | 151225.713363511761 |
| 1994-01-01T00:00:00.000Z | 151219.734538421926 |
| 1995-01-01T00:00:00.000Z | 151044.147995261848 |
| 1996-01-01T00:00:00.000Z | 151202.033742243044 |
| 1997-01-01T00:00:00.000Z | 151110.176582753391 |
| 1998-01-01T00:00:00.000Z | 150953.774456451944 |

Le même calcul, écrit en entier sur la table source :
```sql
-- 5. Recalculer le panier moyen par année sur la table source (la règle de calcul est écrite en entier)
SELECT
  DATE_TRUNC('YEAR', o_orderdate) AS order_year,
  SUM(o_totalprice) / COUNT(1) AS aov_metric_view
FROM samples.tpch.orders
GROUP BY ALL
ORDER BY order_year;
```

Résultat de la requête n°5 :

| order_year               | aov_metric_view     |
| ------------------------ | ------------------- |
| 1992-01-01T00:00:00.000Z | 151049.904222645856 |
| 1993-01-01T00:00:00.000Z | 151225.713363511761 |
| 1994-01-01T00:00:00.000Z | 151219.734538421926 |
| 1995-01-01T00:00:00.000Z | 151044.147995261848 |
| 1996-01-01T00:00:00.000Z | 151202.033742243044 |
| 1997-01-01T00:00:00.000Z | 151110.176582753391 |
| 1998-01-01T00:00:00.000Z | 150953.774456451944 |

Lecture du résultat :
- **Le même ratio, à la décimale près** : les deux requêtes donnent les mêmes valeurs pour les sept années. La metric view ne fait pas la moyenne de ratios déjà calculés : elle recalcule `SUM(o_totalprice) / COUNT(1)` au grain demandé.
- **La règle n'est écrite qu'une fois** : la requête n°4 ne dit rien du calcul, la requête n°5 doit le réécrire. Une moyenne des paniers moyens mensuels donnerait en général un autre résultat, puisque les mois ne comptent pas tous le même nombre de commandes. C'est l'erreur que la mesure partagée évite.

# Circulation des données : fédération, lineage, découverte, qualité et partage

## Présentation

**Sept fonctions, une même question.** La donnée sort de sa table : vers un lecteur, un graphe de dépendances, un catalogue ou un partenaire. 

**La fédération lit sans copier** : Lakehouse Federation propose deux approches, toutes deux en lecture seule ([documentation officielle](https://docs.databricks.com/aws/en/query-federation/)) :
- **Fédération de requêtes** : les requêtes partent en JDBC vers la base externe, et le calcul se partage entre la source et Databricks. 
    - Les sources sont MySQL, PostgreSQL, Teradata, Oracle, Redshift, Salesforce Data 360, Snowflake, SQL Server, Azure Synapse, BigQuery et Databricks.
- **Fédération de catalogue** : Databricks lit directement le stockage objet d'un catalogue étranger, avec son seul calcul. 
    - Les sources sont notamment le metastore Hive, AWS Glue, Snowflake, Palantir Foundry, Salesforce Data 360 et Workday Data Connect.

> [!Note]
> Pour [PostgreSQL](https://docs.databricks.com/aws/en/query-federation/postgresql), les filtres, projections, agrégats et limites sont poussés vers la source. Il faut un Runtime 13.3 LTS ou plus, ou un SQL warehouse pro ou serverless. À fin novembre 2026, les connexions JDBC Unity Catalog, un type de connexion générique, sont GA sur le calcul serverless, en Runtime 19 ou plus et sur les SQL warehouses 2025.40 ou plus ([notes de version d'octobre 2026](https://docs.databricks.com/aws/en/release-notes/product/2026/october)).

**Le lineage se capture seul** : 
- Unity Catalog capture le lineage automatiquement, jusqu'à la colonne, pour les requêtes exécutées sur Databricks, en SQL ou par DataFrames Spark ([documentation officielle](https://docs.databricks.com/aws/en/data-governance/unity-catalog/data-lineage)). 
- Le **lineage externe** est GA à fin novembre 2026. 
- Il déclare des actifs hors de Databricks, comme une base source ou un rapport BI, pour obtenir un seul graphe ([documentation officielle](https://docs.databricks.com/aws/en/data-governance/unity-catalog/external-lineage)). 
    - Ces objets se déclarent dans Catalog Explorer, par SDK ou par API. Ils n'entrent pas dans les tables système de lineage. Un metastore en accepte au plus 10 000, avec 100 000 relations.

**Discover et les domaines aident à trouver** :
- À fin novembre 2026, la page Discover et les domaines sont GA ([notes de version d'octobre 2026](https://docs.databricks.com/aws/en/release-notes/product/2026/october)). 
- La recherche porte sur les noms et les commentaires des tables et des colonnes. Elle ne montre que ce que l'utilisateur a le droit de voir ([documentation officielle](https://docs.databricks.com/aws/en/discover/)). 
- Un **domaine** repose sur un tag gouverné du même nom. Il naît en brouillon, visible des seuls curateurs. Un objet entre dans le domaine en recevant le tag, et un catalogue ou un schéma tagué y fait entrer son contenu ([documentation officielle](https://docs.databricks.com/aws/en/uc-semantics/domains)). 
- Genie peut proposer des domaines, à relire avant publication ([documentation officielle](https://docs.databricks.com/aws/en/discover/discover-page)). 
- Au niveau du compte, **Governance Hub** donne une vue d'ensemble de la gouvernance. Lui et sa page Tags sont en Beta à fin novembre 2026 ([documentation officielle](https://docs.databricks.com/aws/en/admin/governance-hub/)).

**Data Quality Monitoring surveille les tables** : Il réunit deux fonctions, qui tournent en serverless et sont facturées sous le produit `DATA_QUALITY_MONITORING` ([documentation officielle](https://docs.databricks.com/aws/en/data-quality-monitoring/)) :
- **Détection d'anomalies** : activée par schéma, elle suit la fraîcheur et la complétude de chaque table, d'après son historique. Elle ne prend en charge ni les vues ni les tables étrangères ([documentation officielle](https://docs.databricks.com/aws/en/data-governance/unity-catalog/data-quality-monitoring/anomaly-detection/)). À fin novembre 2026, elle est GA, et ses résultats sont rassemblés dans la table système `system.data_quality_monitoring.table_results` ([notes de version d'octobre 2026](https://docs.databricks.com/aws/en/release-notes/product/2026/october)).
- **Data profiling** (profilage, ancien Lakehouse Monitoring) : un moniteur posé sur une table écrit ses métriques dans deux tables du schéma de sortie choisi. Leurs noms reprennent celui de la table, suffixé `_profile_metrics` (statistiques descriptives) ou `_drift_metrics` (dérive des données) ([documentation officielle](https://docs.databricks.com/aws/en/data-quality-monitoring/data-profiling/)).

> [!Note]
> Pour un moniteur de profiling, l'API exige un schéma de sortie (`output_schema_id`) et exactement un type de profil parmi `inference_log`, `time_series` et `snapshot`.
> La CLI `data-quality` crée les deux sortes de moniteurs : de schéma pour les anomalies, de table pour le profiling.

**OpenSharing partage sans copier** : 
- Delta Sharing s'appelle désormais OpenSharing. 
- Le projet est hébergé par la LF AI & Data Foundation (Linux Foundation), au stade *sandbox*, l'étape d'entrée avant l'incubation. 
- Les clients et intégrations Delta Sharing existants restent compatibles. 
- À fin novembre 2026, deux fonctions sont GA  :
    - **SecureConnect** : le partage depuis un stockage derrière un pare-feu ou un point de terminaison privé, sans ouvrir le réseau à chaque destinataire
    - **le partage de metric views** : réservé aux destinataires Databricks

> [!Note]
> Un destinataire hors de Databricks (destinataire ouvert) se crée par `CREATE RECIPIENT`. Son lien d'activation se lit par `DESCRIBE RECIPIENT`, et le fichier d'identifiants ne se télécharge qu'une fois. La durée de vie du jeton reprend, par défaut, celle fixée sur le metastore, et ne dépasse pas un an.

**La Marketplace distribue par OpenSharing** : 
- Une annonce propose des tables, des volumes, des modèles, des notebooks, des metric views, des serveurs MCP et des agent skills.
- Seules les tables sont ouvertes à tous les consommateurs, y compris sur d'autres plateformes. Les autres actifs sont réservés aux consommateurs Databricks. 
- À fin novembre 2026, le partage des agent skills est GA ([notes de version de novembre 2026](https://docs.databricks.com/aws/en/release-notes/product/2026/november)). 
- Des apps tierces s'installent et tournent dans le workspace du consommateur. 

**Les Clean Rooms font collaborer sans montrer** :
- Une clean room est un environnement où chaque partie apporte ses données sans accéder directement à celles des autres. 
- Elle repose sur OpenSharing et le calcul serverless, et accueille dix collaborateurs au plus ([documentation officielle](https://docs.databricks.com/aws/en/clean-rooms/)). 
- À fin novembre 2026, les clean rooms packagées, les traitements JAR, les sorties partagées, la création avec un fournisseur de résolution d'identité et les GPU serverless sont GA. 


**Cas d'usage n°1** : Un partenaire lit chaque jour un extrait des ventes.
- **Avantages** : OpenSharing ouvert évite la copie. Le partenaire n'a pas besoin de compte Databricks et lit le partage avec le client open source.
- **Inconvénients** : le calcul d'une vue partagée est à la charge du fournisseur, et une table qui porte un row filter ou un column mask ne se partage pas. Un partenaire dans une autre région ou un autre cloud génère des frais de sortie de données, à chiffrer avant d'ouvrir.

**Cas d'usage n°2** : Lire une base PostgreSQL externe sans la copier.
- **Avantages** : la fédération interroge la base en place. Elle convient à une lecture ponctuelle et filtrée, qui accepte la latence de la source.
- **Inconvénients** : pour une table lue cent fois par jour, une ingestion coûte moins cher à la source comme au lecteur.

**Cas d'usage n°3** : Un annonceur et un média mesurent le recouvrement de leurs audiences, sans se montrer leurs données.
- **Avantages** : la clean room exécute l'analyse sans qu'aucune partie ne voie les données brutes de l'autre.
- **Inconvénients** : chaque notebook attend l'approbation des autres collaborateurs. Si les données brutes peuvent circuler, un simple partage suffit.

**Cas d'usage n°4** : Une colonne de production doit être renommée.
- **Avantages** : le lineage de colonne dit quelles tables et quels tableaux de bord la lisent. Discover et les domaines aident ensuite un analyste à trouver la nouvelle table.
- **Inconvénients** : le lineage se lit avant le renommage, puisque le renommage le coupe. Sans commentaires, Discover ne peut chercher la table que sur son nom et ceux de ses colonnes.

## Points d'attention

Le tableau suivant résume, pour chaque fonction, la limite ou le coût principal :

| Fonction    | Limite ou coût                                                                                               | Source                                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Fédération  | lecture seule, performance liée à la base distante                                                           | [documentation officielle](https://docs.databricks.com/aws/en/query-federation/)                                                        |
| Lineage     | perdu au renommage d'un catalogue, d'un schéma, d'une table, d'une vue ou d'une colonne                      | [documentation officielle](https://docs.databricks.com/aws/en/data-governance/unity-catalog/data-lineage)                               |
| Discover    | un actif non enregistré dans Unity Catalog peut rester introuvable                                           | [documentation officielle](https://docs.databricks.com/aws/en/discover/)                                                                |
| Domaines    | GA dans l'interface, API en Beta                                                                             | [référence de l'API](https://docs.databricks.com/api/domains/v1/domain)                                                                 |
| Qualité     | une table neuve reste en apprentissage, désactiver la détection d'anomalies supprime ses tables              | [documentation officielle](https://docs.databricks.com/aws/en/data-governance/unity-catalog/data-quality-monitoring/anomaly-detection/) |
| OpenSharing | frais de sortie entre régions ou clouds, calcul des vues partagées, pas de table à row filter ou column mask | [documentation officielle](https://docs.databricks.com/aws/en/opensharing/create-share)                                                 |
| Marketplace | relation commerciale gérée hors de la place de marché                                                        | [documentation officielle](https://docs.databricks.com/aws/en/marketplace/create-listing)                                               |
| Clean Rooms | chaque notebook approuvé par les autres collaborateurs                                                       | [documentation officielle](https://docs.databricks.com/aws/en/clean-rooms/)                                                             |

**Le lineage casse au renommage** :
- "Lineage is not preserved for renamed catalogs, schemas, tables, views, or columns" ([documentation officielle](https://docs.databricks.com/aws/en/data-governance/unity-catalog/data-lineage)). 
- L'analyse d'impact se fait donc **avant** de renommer. Après, le graphe ne relie plus l'ancien nom au nouveau.

**La détection d'anomalies a besoin d'historique** :
- Une table nouvellement surveillée reste à l'état "Training" tant que le modèle manque de données. 
- L'analyse intelligente (*smart scanning*) peut aussi retarder jusqu'à deux semaines les indicateurs de certaines tables. 
- La suppression n'a pas le même effet selon la fonction :
    - **Détection d'anomalies** : la désactiver supprime le job et toutes ses tables et informations, sans retour possible.
    - **Profiling** : supprimer un moniteur laisse en place ses tables de métriques et son dashboard.

**Le partage a un coût chez le fournisseur** :
- **Sortie de données** : "your cloud vendor might charge data egress fees when you share data across clouds or regions". Un partage dans la même région n'en génère pas. Les parades sont la réplication locale dans la région des destinataires, ou un stockage Cloudflare R2, sans frais de sortie, sauf pour le partage de vues.
- **Vues partagées** : la vue est interrogée et matérialisée temporairement. Si le destinataire n'a pas d'accès direct aux données, "LIMIT clauses and predicate pushdown aren't supported", et le résultat est matérialisé en entier avant d'être rendu. 
    - La table `system.sharing.materialization_history`, en Public Preview, trace ces matérialisations, et `system.billing.usage` leur coût.
- **Filtres et masques** : "Providers can't share tables with row filters or column masks". Une vue dynamique fondée sur les propriétés du destinataire peut les remplacer.


**La confiance a un coût d'usage** : Plusieurs contraintes s'appliquent dans une clean room ([documentation officielle](https://docs.databricks.com/aws/en/clean-rooms/))
- **Approbation** : un notebook, même déposé pour soi-même, doit être approuvé par les autres collaborateurs avant de tourner.
- **Pare-feu** : une donnée derrière un pare-feu de stockage n'est pas accessible par défaut. Il faut le stockage par défaut de Databricks, une règle qui autorise le calcul serverless, ou SecureConnect.
- **Tables de sortie** : elles sont temporaires, en lecture seule, et limitées en nombre par notebook. Elles expirent 30 jours après la fin de l'exécution ([documentation officielle](https://docs.databricks.com/aws/en/clean-rooms/output-tables)).

## Lab

### Fédération

#### Une vraie base PostgreSQL publique, sans copie

**Démarche** : RNAcentral publie une base PostgreSQL publique, `pfmegrnargs`. Son hôte, son port, son utilisateur et son mot de passe sont donnés sur sa [page de documentation](https://docs.rnacentral.org/database). Une connexion Unity Catalog et un catalogue étranger la rendent lisible depuis Databricks, sans copie. Les schémas de la base sont listés, puis dix lignes de la table `rnacen.xref` sont lues.

La connexion, le catalogue étranger et la liste de ses schémas (valeurs à reprendre de la page RNAcentral) :
```sql
-- 1. Créer la connexion PostgreSQL (valeurs à reprendre de la page RNAcentral)
CREATE CONNECTION dbxlab_m04_rnacentral TYPE postgresql
OPTIONS (host '<hôte>', port '5432', user '<utilisateur>', password '<mot de passe>');

-- 2. Créer le catalogue étranger sur la base pfmegrnargs
CREATE FOREIGN CATALOG dbxlab_m04_rnacentral USING CONNECTION dbxlab_m04_rnacentral
OPTIONS (database 'pfmegrnargs');

-- 3. Lister les schémas de la base
SHOW SCHEMAS IN dbxlab_m04_rnacentral;
```

Les requêtes n°1 et n°2 ne renvoient rien en cas de succès.

Résultat de la requête n°3 :

| databaseName       |
| ------------------ |
| database           |
| information_schema |
| pg_catalog         |
| public             |
| release            |
| rnacen             |

La lecture de 10 lignes de la table `rnacen.xref` :
```sql
-- 4. Lire 10 lignes de la table rnacen.xref, filtrées sur l'espèce humaine (taxid 9606)
SELECT urs, taxid, ac FROM dbxlab_m04_rnacentral.rnacen.xref
WHERE taxid = 9606 LIMIT 10;
```

Résultat de la requête n°4 :

| urs           | taxid | ac                                    |
| ------------- | ----- | ------------------------------------- |
| URS0000200C14 | 9606  | MG660527.1:5656..5728:tRNA            |
| URS0000200C14 | 9606  | MH807322.1:5656..5728:tRNA            |
| URS0000200C14 | 9606  | MH807351.1:5656..5728:tRNA            |
| URS0000DBAAB2 | 9606  | CM034959.1:16181346..16387890:ncRNA   |
| URS000258AC81 | 9606  | CM021573.2:124632409..124637884:ncRNA |
| URS00003B0FCC | 9606  | DQ579710.1:1..31:ncRNA                |
| URS0002245BF4 | 9606  | OA988255.1:1..2352:ncRNA              |
| URS0000119CE6 | 9606  | DQ304929.1:1670..3227:rRNA            |
| URS00025A94A3 | 9606  | CM034958.1:125941614..125950710:ncRNA |
| URS0000EF6936 | 9606  | CM034951.1:95416829..95421096:ncRNA   |

Lecture du résultat :
- **La base distante apparaît comme un catalogue** : ses schémas PostgreSQL deviennent des schémas Unity Catalog, et sa table se lit par un nom en trois parties. Aucune donnée n'est copiée dans Databricks.
- **Le filtre et la limite comptent** : la table `xref` recense des références croisées vers d'autres bases, et elle est volumineuse. Sans `WHERE` ni `LIMIT`, la requête la rapatrierait en entier. Le Lab suivant montre qu'ils sont bien poussés vers PostgreSQL.

#### Lecture seule, et ce qui part vers PostgreSQL

**Démarche** : une insertion dans la table étrangère est tentée, puis le plan d'exécution de la lecture précédente est affiché.

La tentative d'écriture dans la table étrangère :
```sql
-- 5. Insérer une ligne dans la table rnacen.xref (attendu : un refus)
INSERT INTO dbxlab_m04_rnacentral.rnacen.xref (urs, taxid, ac) VALUES ('x', 0, 'x');
```

Résultat de la requête n°5 :
```text
PERMISSION_DENIED: Only READ credentials can be retrieved for foreign tables.
```

Le plan d'exécution de la lecture :
```sql
-- 6. Afficher le plan d'exécution de la lecture de la table rnacen.xref
EXPLAIN FORMATTED
SELECT urs, taxid, ac FROM dbxlab_m04_rnacentral.rnacen.xref WHERE taxid = 9606 LIMIT 10;
```

Résultat de la requête n°6 :
```text
== Physical Plan ==
PhotonResultStage (5)
+- PhotonColumnarToRow (4)
   +- PhotonProject (3)
      +- PhotonRowToColumnar (2)
         +- * Scan JDBC v1 Relation from v2 scan dbxlab_m04_rnacentral.rnacen.xref (1)


(1) Scan JDBC v1 Relation from v2 scan dbxlab_m04_rnacentral.rnacen.xref [codegen id : 1]
Output [3]: [urs#13714, ac#13719, taxid#13721L]
Arguments: [urs#13714, ac#13719, taxid#13721L], [StructField(urs,StringType,true), StructField(ac,StringType,true), StructField(taxid,LongType,true)], PushedDownOperators(None,None,Some(10),None,List(),ArraySeq(taxid IS NOT NULL, taxid = 9606),List(),Some(dbxlab_m04_rnacentral.rnacen.xref)), JDBCRDD[685] at $anonfun$lazySparkPlan$3 at PlanEvolutionManifestCapturing.scala:171, JDBC v1 Relation from v2 scan, `dbxlab_m04_rnacentral`.`rnacen`.`xref`, Statistics(sizeInBytes=8.0 EiB, ColumnStat: N/A)
External engine query: SELECT "urs","ac","taxid" FROM "rnacen"."xref"  WHERE ("taxid" IS NOT NULL) AND ("taxid" = 9606)   LIMIT 10 

(2) PhotonRowToColumnar
Input [3]: [urs#13714, ac#13719, taxid#13721L]

(3) PhotonProject
Input [3]: [urs#13714, ac#13719, taxid#13721L]
Arguments: [urs#13714, taxid#13721L, ac#13719]

(4) PhotonColumnarToRow
Input [3]: [urs#13714, taxid#13721L, ac#13719]

(5) PhotonResultStage
Input [3]: [urs#13714, taxid#13721L, ac#13719]


== Photon Explanation ==
The query is fully supported by Photon.
```

Lecture du résultat :
- **L'écriture est refusée** : Unity Catalog ne délivre que des identifiants de lecture pour une table étrangère. La fédération est en lecture seule, comme l'annonce la documentation.
- **Le filtre et la limite partent vers la source** : `PushedDownOperators` porte la limite (`Some(10)`) et les filtres (`taxid IS NOT NULL, taxid = 9606`). La ligne `External engine query` montre la requête réellement envoyée à PostgreSQL, colonnes, `WHERE` et `LIMIT` compris. Databricks ne reçoit que les dix lignes.
- **Databricks ignore la taille de la table** : `Statistics(sizeInBytes=8.0 EiB)` reprend la valeur par défaut de Spark (`spark.sql.defaultSizeInBytes`), faute de statistiques sur la table distante.

### Lineage

#### Le lineage capturé sans rien déclarer

**Démarche** : la table `prix_par_categorie` est dérivée de la table `produits` par un `CREATE TABLE … AS SELECT`. Aucun lineage n'est déclaré. Les tables système `system.access.table_lineage` et `system.access.column_lineage` sont ensuite lues.

> [!Note]
> Dans ce Lab, le lineage a mis plus de 5 minutes à apparaître dans les tables système. Il faut attendre entre la requête n°1 et la requête n°2.

La création de la table dérivée, puis le lineage de niveau table :
```sql
-- 1. Créer la table prix_par_categorie à partir de la table produits
CREATE TABLE dbxlab.m04.prix_par_categorie AS
SELECT categorie, AVG(prix_catalogue) AS prix_moyen
FROM dbxlab.m04.produits GROUP BY categorie;

-- 2. Lire le lineage de niveau table dans system.access.table_lineage
SELECT DISTINCT source_table_full_name FROM system.access.table_lineage
WHERE target_table_full_name = 'dbxlab.m04.prix_par_categorie';
```

La requête n°1 ne renvoie rien en cas de succès.

Résultat de la requête n°2 :

| source_table_full_name |
| ---------------------- |
| dbxlab.m04.produits    |

Le lineage de niveau colonne :
```sql
-- 3. Lire le lineage de niveau colonne dans system.access.column_lineage
SELECT DISTINCT source_column_name, target_column_name FROM system.access.column_lineage
WHERE target_table_full_name = 'dbxlab.m04.prix_par_categorie';
```

Résultat de la requête n°3 :

| source_column_name | target_column_name |
| ------------------ | ------------------ |
| prix_catalogue     | prix_moyen         |
| categorie          | categorie          |

Lecture du résultat :
- **Rien n'a été déclaré** : la simple exécution de la requête n°1 suffit. Unity Catalog relie la table créée à sa source.
- **La colonne calculée garde sa source** : `prix_moyen` est rattachée à `prix_catalogue`, à travers l'agrégat `AVG`. C'est ce niveau de détail qui permet de mesurer l'impact du changement d'une colonne.

#### Renommer coupe le lineage

**Démarche** : la table `prix_par_categorie` est renommée en `prix_par_categorie_v2`. Le lineage est lu sous le nouveau nom, puis sous l'ancien. Le lineage est capturé à l'exécution des requêtes, et le renommage ne le met pas à jour : aucune ligne n'est attendue sous le nouveau nom.

> [!Note]
> Comme au Lab précédent, il faut attendre quelques minutes entre la requête n°4 et la requête n°5.

Le renommage de la table, puis le lineage sous le nouveau nom :
```sql
-- 4. Renommer la table prix_par_categorie en prix_par_categorie_v2
ALTER TABLE dbxlab.m04.prix_par_categorie RENAME TO dbxlab.m04.prix_par_categorie_v2;

-- 5. Lire le lineage sous le nouveau nom (attendu : aucune ligne)
SELECT DISTINCT source_table_full_name FROM system.access.table_lineage
WHERE target_table_full_name = 'dbxlab.m04.prix_par_categorie_v2';
```

La requête n°4 ne renvoie rien en cas de succès.

Résultat de la requête n°5 :
```text
0 row(s)
```

Le lineage sous l'ancien nom :
```sql
-- 6. Lire le lineage sous l'ancien nom (attendu : les lignes déjà capturées)
SELECT DISTINCT source_table_full_name FROM system.access.table_lineage
WHERE target_table_full_name = 'dbxlab.m04.prix_par_categorie';
```

Résultat de la requête n°6 :

| source_table_full_name |
| ---------------------- |
| dbxlab.m04.produits    |

Lecture du résultat :
- **Le nouveau nom n'a pas d'historique** : la requête n°5 ne renvoie aucune ligne. Le renommage ne réécrit pas le lineage déjà capturé, comme l'annonce la documentation : "Lineage is not preserved for renamed catalogs, schemas, tables, views, or columns".
- **L'ancien nom garde le sien** : la requête n°6 renvoie toujours la source, sous un nom de table qui n'existe plus. Une recherche de lineage sur `prix_par_categorie_v2` ne trouve donc pas sa source.

### Discover et domaines

#### Un domaine, c'est un tag gouverné

**Démarche** : le tag gouverné `dbxlab_m04_marketing` est créé, puis le domaine du même nom, en brouillon. La gestion des domaines demande le privilège `MANAGE DISCOVER` au niveau du compte, ou `MANAGE DOMAIN` sur le domaine. Les administrateurs du compte et des workspaces ont `MANAGE DISCOVER` par défaut. Le domaine se crée par l'API (en Beta), appelée par `databricks api`.

La requête SQL :
```sql
-- 1. Créer le tag gouverné dbxlab_m04_marketing
CREATE GOVERNED TAG dbxlab_m04_marketing VALUES ('dbxlab_m04_marketing');
```

La requête n°1 ne renvoie rien en cas de succès.

La création du domaine en brouillon :
```bash
# 2. Créer le domaine en brouillon, associé au tag dbxlab_m04_marketing
databricks api post /api/2.0/domains -p dbxlab \
  --json '{"tag_key": "dbxlab_m04_marketing", "draft": true, "subtitle": "dbxlab module m04"}'
```

Résultat de la commande n°2 :
```console
$ databricks api post /api/2.0/domains -p dbxlab \
>   --json '{"tag_key": "dbxlab_m04_marketing", "draft": true, "subtitle": "dbxlab module m04"}'
{
  "domain_id": "5b47d719-dd58-4eb1-a2d4-41fa44e7e6e2",
  "tag_key": "dbxlab_m04_marketing",
  "effective_draft": true,
  "subtitle": "dbxlab module m04",
  "create_time": "2026-11-26T13:25:20.570Z",
  "name": "domains/5b47d719-dd58-4eb1-a2d4-41fa44e7e6e2",
  "update_time": "2026-11-26T13:25:20.570Z"
}
```

La lecture du domaine dans la liste des domaines :
```bash
# 3. Lire le domaine dans la liste des domaines
databricks api get /api/2.0/domains -p dbxlab | jq '.. | objects | select(.tag_key? == "dbxlab_m04_marketing")'
```

Résultat de la commande n°3 :
```console
$ databricks api get /api/2.0/domains -p dbxlab | jq '.. | objects | select(.tag_key? == "dbxlab_m04_marketing")'
{
  "domain_id": "5b47d719-dd58-4eb1-a2d4-41fa44e7e6e2",
  "tag_key": "dbxlab_m04_marketing",
  "effective_draft": true,
  "subtitle": "dbxlab module m04",
  "create_time": "2026-11-26T13:25:20.570Z",
  "name": "domains/5b47d719-dd58-4eb1-a2d4-41fa44e7e6e2",
  "update_time": "2026-11-26T13:25:20.570Z"
}
```

Le domaine dans la page Discover :
[![Page Discover, filtre Domains : le domaine dbxlab_m04_marketing, en brouillon (Draft), à côté du domaine General](/blog/web/20270110_Blog_Databricks2026_M04_01.png "Domaine dbxlab_m04_marketing dans Discover")](/blog/web/20270110_Blog_Databricks2026_M04_01.png) 

Lecture du résultat :
- **Le domaine se résume à un tag** : la création ne demande que la clé du tag (`tag_key`). Le domaine ne porte pas de liste d'objets : ce sont les objets tagués qui le remplissent.
- **Il naît en brouillon** : `effective_draft` vaut `true`. Un domaine en brouillon n'est visible que des curateurs. Il se publie depuis sa page, et les consommateurs peuvent alors s'en servir comme filtre de recherche.

#### Une table entre dans le domaine par son tag

**Démarche** : le tag gouverné `dbxlab_m04_marketing` est posé sur la table `prix_par_categorie_v2`, créée au Lab sur le lineage. La page du domaine est ensuite rouverte dans Discover.

La requête SQL :
```sql
-- 4. Poser le tag dbxlab_m04_marketing sur la table prix_par_categorie_v2
SET TAG ON TABLE dbxlab.m04.prix_par_categorie_v2 dbxlab_m04_marketing = dbxlab_m04_marketing;
```

La requête n°4 ne renvoie rien en cas de succès.

La table dans le domaine, dans la page Discover :
[![Page du domaine dbxlab_m04_marketing : la table prix_par_categorie_v2 du schéma dbxlab.m04 apparaît dans Tables et dans la liste des assets](/blog/web/20270110_Blog_Databricks2026_M04_02.png "Table prix_par_categorie_v2 dans le domaine")](/blog/web/20270110_Blog_Databricks2026_M04_02.png) 

Lecture du résultat :
- **Le tag suffit** : aucun appel à l'API des domaines n'est nécessaire. La table apparaît dans le domaine dès qu'elle porte le tag.
- **Un tag posé plus haut couvre tout le contenu** : posé sur un catalogue ou un schéma, le tag est hérité par ses tables, qui entrent toutes dans le domaine. Ce tag hérité ne se retire pas d'une table isolée : il faut le modifier sur le parent.

### Qualité des données

#### La détection d'anomalies sur un schéma

**Démarche** : la détection d'anomalies est activée sur le schéma `dbxlab.m04` par un monitor de type `schema`. Sa configuration est relue, puis ses résultats sont lus dans la table système `system.data_quality_monitoring.table_results`. Les tables du schéma ont été créées dans les heures précédentes : aucun verdict n'est attendu, seulement l'état `Training`. 
Le monitor est supprimé en fin de Lab, car ses analyses sont facturées en DBU serverless, sous le produit `DATA_QUALITY_MONITORING`.

La récupération de l'identifiant du schéma, puis la création du monitor :
```bash
# 1. Récupérer l'identifiant du schéma dbxlab.m04
export SCHEMA_ID=$(databricks schemas get dbxlab.m04 -p dbxlab -o json | jq -r .schema_id)

# 2. Créer un monitor de détection d'anomalies sur le schéma dbxlab.m04
databricks data-quality create-monitor --json "{ \"object_type\": \"schema\", \"object_id\": \"$SCHEMA_ID\", \"anomaly_detection_config\": {} }" -p dbxlab
```

La commande n°1 ne renvoie rien en cas de succès.

Résultat de la commande n°2 :
```console
$ databricks data-quality create-monitor --json "{ \"object_type\": \"schema\", \"object_id\": \"$SCHEMA_ID\", \"anomaly_detection_config\": {} }" -p dbxlab
{
  "anomaly_detection_config": {},
  "object_id": "a6c1a22c-a421-4f41-83fc-a49b8f2f0a37",
  "object_type": "schema"
}
```

La lecture de la configuration du monitor :
```bash
# 3. Lire la configuration du monitor
databricks data-quality get-monitor schema "$SCHEMA_ID" -p dbxlab -o json
```

Résultat de la commande n°3 :
```console
$ databricks data-quality get-monitor schema "$SCHEMA_ID" -p dbxlab -o json
{
  "anomaly_detection_config": {},
  "object_id": "a6c1a22c-a421-4f41-83fc-a49b8f2f0a37",
  "object_type": "schema"
}
```

> [!Note]
> La table système `system.data_quality_monitoring.table_results` met plusieurs minutes à recevoir les premières lignes du monitor. Il faut attendre entre la commande n°2 et la requête n°4.

La requête SQL :
```sql
-- 4. Lire les résultats du monitor pour les tables du schéma dbxlab.m04 (attendu : l'état Training, ou aucune ligne)
SELECT * FROM system.data_quality_monitoring.table_results
WHERE catalog_name = 'dbxlab' AND schema_name = 'm04';
```

Résultat de la requête n°4 :

| event_time               | catalog_name | schema_name | table_name            | catalog_id | schema_id                            | table_id                             | status   | freshness                                                                                                                             | completeness                                                                                                                                                                                                                                                                                                       | downstream_impact | root_cause_analysis | _internal_debug_info                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------ | ------------ | ----------- | --------------------- | ---------- | ------------------------------------ | ------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-11-26T13:51:28.655Z | dbxlab       | m04         | produits              | ...        | a6c1a22c-a421-4f41-83fc-a49b8f2f0a37 | 5a0c04d7-b856-4a18-b5bd-8e1d74d7cb38 | Training | {"status":"Unknown","commit_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"predicted_value":null}} | {"status":"Unknown","total_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null},"daily_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null}} | null              | null                | {"event_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_event_value":null,"predicted_event_value":null,"last_event_latency_seconds":null,"predicted_event_latency_seconds":null,"event_column":null},"unhealthy_groups":[],"status_since":"2026-11-26T13:51:28.655Z","is_static":false,"completeness":{"historical_row_count":[{"timestamp":"2026-11-26T13:00:00.000Z","row_count":500,"predicted_value":null,"predicted_upper_bound":null,"predicted_lower_bound":null}]},"commit_freshness":{"commit_history":[{"version":"0","timestamp":"2026-11-26T08:26:55.680Z","operation":"CREATE OR REPLACE TABLE AS SELECT","operation_metrics":{"numFiles":"8","numRemovedFiles":"0","numRemovedBytes":"0","numDeletionVectorsRemoved":"0","numOutputRows":"500","numOutputBytes":"17381"}}]},"custom_sql":[],"rca":null,"run_cost":{"pct_of_total_duration":0.013746149289001594},"scans_in_last_week_count":null,"became_healthy_time":null,"last_healthy_time":null}               |
| 2026-11-26T13:51:28.653Z | dbxlab       | m04         | clients               | ...        | a6c1a22c-a421-4f41-83fc-a49b8f2f0a37 | 97809eab-7d69-46a9-a673-d50238b85353 | Training | {"status":"Unknown","commit_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"predicted_value":null}} | {"status":"Unknown","total_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null},"daily_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null}} | null              | null                | {"event_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_event_value":null,"predicted_event_value":null,"last_event_latency_seconds":null,"predicted_event_latency_seconds":null,"event_column":null},"unhealthy_groups":[],"status_since":"2026-11-26T13:51:28.653Z","is_static":false,"completeness":{"historical_row_count":[{"timestamp":"2026-11-26T13:00:00.000Z","row_count":200000,"predicted_value":null,"predicted_upper_bound":null,"predicted_lower_bound":null}]},"commit_freshness":{"commit_history":[{"version":"0","timestamp":"2026-11-26T08:26:58.603Z","operation":"CREATE OR REPLACE TABLE AS SELECT","operation_metrics":{"numFiles":"8","numRemovedFiles":"0","numRemovedBytes":"0","numDeletionVectorsRemoved":"0","numOutputRows":"200000","numOutputBytes":"547968"}}]},"custom_sql":[],"rca":null,"run_cost":{"pct_of_total_duration":0.013792647346756186},"scans_in_last_week_count":null,"became_healthy_time":null,"last_healthy_time":null}        |
| 2026-11-26T13:51:28.655Z | dbxlab       | m04         | magasins_nord         | ...        | a6c1a22c-a421-4f41-83fc-a49b8f2f0a37 | a6bff6da-29c2-4a22-9bbf-9f8349d809e7 | Training | {"status":"Unknown","commit_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"predicted_value":null}} | {"status":"Unknown","total_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null},"daily_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null}} | null              | null                | {"event_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_event_value":null,"predicted_event_value":null,"last_event_latency_seconds":null,"predicted_event_latency_seconds":null,"event_column":null},"unhealthy_groups":[],"status_since":"2026-11-26T13:51:28.655Z","is_static":false,"completeness":{"historical_row_count":[{"timestamp":"2026-11-26T13:00:00.000Z","row_count":6,"predicted_value":null,"predicted_upper_bound":null,"predicted_lower_bound":null}]},"commit_freshness":{"commit_history":[{"version":"0","timestamp":"2026-11-26T09:00:34.224Z","operation":"CREATE TABLE AS SELECT","operation_metrics":{"numFiles":"1","numOutputRows":"6","numOutputBytes":"1393"}}]},"custom_sql":[],"rca":null,"run_cost":{"pct_of_total_duration":0.013806468181096489},"scans_in_last_week_count":null,"became_healthy_time":null,"last_healthy_time":null}                                                                                                           |
| 2026-11-26T13:51:28.655Z | dbxlab       | m04         | prix_par_categorie_v2 | ...        | a6c1a22c-a421-4f41-83fc-a49b8f2f0a37 | 66927546-78e5-4aea-af00-787693195aa2 | Training | {"status":"Unknown","commit_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"predicted_value":null}} | {"status":"Unknown","total_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null},"daily_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null}} | null              | null                | {"event_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_event_value":null,"predicted_event_value":null,"last_event_latency_seconds":null,"predicted_event_latency_seconds":null,"event_column":null},"unhealthy_groups":[],"status_since":"2026-11-26T13:51:28.655Z","is_static":false,"completeness":{"historical_row_count":[]},"commit_freshness":{"commit_history":[{"version":"0","timestamp":"2026-11-26T13:12:59.924Z","operation":"CREATE TABLE AS SELECT","operation_metrics":{"numFiles":"1","numOutputRows":"8","numOutputBytes":"1302"}}]},"custom_sql":[],"rca":null,"run_cost":{"pct_of_total_duration":0.013736553527361946},"scans_in_last_week_count":null,"became_healthy_time":null,"last_healthy_time":null}                                                                                                                                                                                                                                                  |
| 2026-11-26T13:51:28.656Z | dbxlab       | m04         | ventes_2026           | ...        | a6c1a22c-a421-4f41-83fc-a49b8f2f0a37 | 7ddc4000-2cf7-4a31-90b4-feb1ee5c0a2f | Training | {"status":"Unknown","commit_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"predicted_value":null}} | {"status":"Unknown","total_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null},"daily_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null}} | null              | null                | {"event_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_event_value":null,"predicted_event_value":null,"last_event_latency_seconds":null,"predicted_event_latency_seconds":null,"event_column":null},"unhealthy_groups":[],"status_since":"2026-11-26T13:51:28.656Z","is_static":false,"completeness":{"historical_row_count":[{"timestamp":"2026-11-26T13:00:00.000Z","row_count":4544135,"predicted_value":null,"predicted_upper_bound":null,"predicted_lower_bound":null}]},"commit_freshness":{"commit_history":[{"version":"0","timestamp":"2026-11-26T10:29:04.450Z","operation":"CREATE TABLE AS SELECT","operation_metrics":{"numFiles":"3","numOutputRows":"4544135","numOutputBytes":"61625028"}}]},"custom_sql":[],"rca":null,"run_cost":{"pct_of_total_duration":0.013618088728082256},"scans_in_last_week_count":null,"became_healthy_time":null,"last_healthy_time":null}                                                                                           |
| 2026-11-26T13:51:28.654Z | dbxlab       | m04         | clients_contact       | ...        | a6c1a22c-a421-4f41-83fc-a49b8f2f0a37 | 049f5037-7e4a-433d-bb6b-51504f755a35 | Training | {"status":"Unknown","commit_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"predicted_value":null}} | {"status":"Unknown","total_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null},"daily_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null}} | null              | null                | {"event_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_event_value":null,"predicted_event_value":null,"last_event_latency_seconds":null,"predicted_event_latency_seconds":null,"event_column":null},"unhealthy_groups":[],"status_since":"2026-11-26T13:51:28.654Z","is_static":false,"completeness":{"historical_row_count":[{"timestamp":"2026-11-26T13:00:00.000Z","row_count":1000,"predicted_value":null,"predicted_upper_bound":null,"predicted_lower_bound":null}]},"commit_freshness":{"commit_history":[{"version":"0","timestamp":"2026-11-26T10:05:51.448Z","operation":"CREATE TABLE AS SELECT","operation_metrics":{"numFiles":"1","numOutputRows":"1000","numOutputBytes":"2809"}}]},"custom_sql":[],"rca":null,"run_cost":{"pct_of_total_duration":0.013678706232007006},"scans_in_last_week_count":null,"became_healthy_time":null,"last_healthy_time":null}                                                                                                     |
| 2026-11-26T13:51:28.654Z | dbxlab       | m04         | magasins              | ...        | a6c1a22c-a421-4f41-83fc-a49b8f2f0a37 | 18d0d6a0-c94c-4186-a964-d41a0b7def47 | Training | {"status":"Unknown","commit_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"predicted_value":null}} | {"status":"Unknown","total_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null},"daily_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null}} | null              | null                | {"event_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_event_value":null,"predicted_event_value":null,"last_event_latency_seconds":null,"predicted_event_latency_seconds":null,"event_column":null},"unhealthy_groups":[],"status_since":"2026-11-26T13:51:28.654Z","is_static":false,"completeness":{"historical_row_count":[{"timestamp":"2026-11-26T13:00:00.000Z","row_count":40,"predicted_value":null,"predicted_upper_bound":null,"predicted_lower_bound":null}]},"commit_freshness":{"commit_history":[{"version":"0","timestamp":"2026-11-26T08:26:52.041Z","operation":"CREATE OR REPLACE TABLE AS SELECT","operation_metrics":{"numFiles":"8","numRemovedFiles":"0","numRemovedBytes":"0","numDeletionVectorsRemoved":"0","numOutputRows":"40","numOutputBytes":"11062"}}]},"custom_sql":[],"rca":null,"run_cost":{"pct_of_total_duration":0.013882132406240493},"scans_in_last_week_count":null,"became_healthy_time":null,"last_healthy_time":null}                 |
| 2026-11-26T13:51:28.656Z | dbxlab       | m04         | ventes                | ...        | a6c1a22c-a421-4f41-83fc-a49b8f2f0a37 | 53e58d41-0f0a-4525-b950-c27cbf79781a | Training | {"status":"Unknown","commit_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"predicted_value":null}} | {"status":"Unknown","total_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null},"daily_row_count":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_value":null,"min_predicted_value":null,"max_predicted_value":null}} | null              | null                | {"event_freshness":{"status":"Unknown","error_code":"RECENTLY_CREATED","last_event_value":null,"predicted_event_value":null,"last_event_latency_seconds":null,"predicted_event_latency_seconds":null,"event_column":null},"unhealthy_groups":[],"status_since":"2026-11-26T13:51:28.656Z","is_static":false,"completeness":{"historical_row_count":[{"timestamp":"2026-11-26T13:00:00.000Z","row_count":10000000,"predicted_value":null,"predicted_upper_bound":null,"predicted_lower_bound":null}]},"commit_freshness":{"commit_history":[{"version":"0","timestamp":"2026-11-26T08:27:03.738Z","operation":"CREATE OR REPLACE TABLE AS SELECT","operation_metrics":{"numFiles":"8","numRemovedFiles":"0","numRemovedBytes":"0","numDeletionVectorsRemoved":"0","numOutputRows":"10000000","numOutputBytes":"137006184"}}]},"custom_sql":[],"rca":null,"run_cost":{"pct_of_total_duration":0.013398476025581129},"scans_in_last_week_count":null,"became_healthy_time":null,"last_healthy_time":null} |

Les tables du schéma dans l'interface Catalog Explorer :
[![Data Quality Monitoring, catalogue dbxlab, schéma m04 : qualité 100 % saine, 8 tables surveillées, toutes au statut Training](/blog/web/20270110_Blog_Databricks2026_M04_03.png "Qualité des données du schéma m04")](/blog/web/20270110_Blog_Databricks2026_M04_03.png) 

Lecture du résultat :
- **Une ligne par table, sans rien déclarer table par table** : le monitor posé sur le schéma couvre ses huit tables, y compris `prix_par_categorie_v2`, créée au Lab sur le lineage.
- **Pas encore de verdict** : toutes les tables sont à l'état `Training`. Les indicateurs `freshness` et `completeness` valent `Unknown`, avec le code `RECENTLY_CREATED`. Le modèle attend d'avoir assez d'historique, et la documentation ne donne pas de délai.
- **Les entrées du modèle sont déjà relevées** : la colonne `_internal_debug_info` contient le nombre de lignes relevé à 13:00 (`historical_row_count`) et les commits Delta de chaque table (`commit_history`). La table `prix_par_categorie_v2`, créée à 13:12, après ce relevé, n'a pas encore de comptage.

La commande :
```bash
# 5. Supprimer le monitor du schéma dbxlab.m04 (pour éviter des coûts inutiles)
databricks data-quality delete-monitor schema "$SCHEMA_ID" -p dbxlab
```

La commande n°5 ne renvoie rien en cas de succès.

> [!Note]
> Dans ce Lab, les lignes déjà écrites restaient dans la table système `system.data_quality_monitoring.table_results` après la suppression du monitor. La documentation annonce que la désactivation supprime, de façon définitive, le job et toutes les tables et informations de la détection d'anomalies. Elle ne précise pas le sort de cette table système.

#### Le profil d'une petite table

**Démarche** : un profil de type `snapshot` est créé sur la table `magasins` (40 lignes). Ce type de profil recalcule les métriques sur tout le contenu de la table, dans la limite de 4 To. Ses tables de métriques sont écrites dans le schéma `dbxlab.m04`, et son tableau de bord dans le dossier `/Workspace/Shared/dbxlab/m04/magasins`. 
Aucune planification n'est déclarée : le rafraîchissement des métriques est lancé à la main.

> [!Note]
> Dans ce Lab, le rafraîchissement a duré environ 14 minutes. Il faut attendre sa fin entre la commande n°9 et la commande n°10.

La récupération de l'identifiant de la table, puis la création du profil :
```bash
# 6. Récupérer l'identifiant de la table magasins
export TABLE_ID=$(databricks tables get dbxlab.m04.magasins -p dbxlab -o json | jq -r .table_id)

# 7. Créer le profil snapshot sur la table magasins (sortie dans le schéma dbxlab.m04)
databricks data-quality create-monitor -p dbxlab --json '{
  "object_type": "table",
  "object_id": "'$TABLE_ID'",
  "data_profiling_config": {
      "output_schema_id": "'$SCHEMA_ID'",
      "assets_dir" : "/Workspace/Shared/dbxlab/m04/magasins",
      "snapshot": {}
  }
}' -p dbxlab
```

Résultat de la commande n°7 :
```console
$ databricks data-quality create-monitor -p dbxlab --json '{
>   "object_type": "table",
>   "object_id": "'$TABLE_ID'",
>   "data_profiling_config": {
>       "output_schema_id": "'$SCHEMA_ID'",
>       "assets_dir" : "/Workspace/Shared/dbxlab/m04/magasins",
>       "snapshot": {}
>   }
> }' -p dbxlab
{
  "data_profiling_config": {
    "assets_dir": "/Workspace/Shared/dbxlab/m04/magasins",
    "drift_metrics_table_name": "dbxlab.m04.magasins_drift_metrics",
    "monitor_version": 0,
    "monitored_table_name": "dbxlab.m04.magasins",
    "output_schema_id": "a6c1a22c-a421-4f41-83fc-a49b8f2f0a37",
    "profile_metrics_table_name": "dbxlab.m04.magasins_profile_metrics",
    "snapshot": {},
    "status": "DATA_PROFILING_STATUS_PENDING"
  },
  "object_id": "18d0d6a0-c94c-4186-a964-d41a0b7def47",
  "object_type": "table"
}
```

Le lancement d'un rafraîchissement, puis la lecture de son état :
```bash
# 8. Lancer un rafraîchissement des métriques de la table magasins
REFRESH_ID=$(databricks data-quality create-refresh table "$TABLE_ID" -o json -p dbxlab | jq -r '.refresh_id')

# 9. Lire l'état du rafraîchissement (attendu en fin de calcul : MONITOR_REFRESH_STATE_SUCCESS)
databricks data-quality get-refresh table "$TABLE_ID" "$REFRESH_ID" -o json -p dbxlab | jq '{refresh_id, trigger, state, start_time_ms, end_time_ms, message}'
```

Les commandes n°6 et n°8 ne renvoient rien en cas de succès : elles rangent les identifiants dans `TABLE_ID` et `REFRESH_ID`.

Résultat de la commande n°9 :
```console
$ databricks data-quality get-refresh table "$TABLE_ID" "$REFRESH_ID" -o json -p dbxlab | jq '{refresh_id, trigger, state, start_time_ms, end_time_ms, message}'
{
  "refresh_id": 601925354930791,
  "trigger": "MONITOR_REFRESH_TRIGGER_MANUAL",
  "state": "MONITOR_REFRESH_STATE_SUCCESS",
  "start_time_ms": 1795705800503,
  "end_time_ms": 1795706616578,
  "message": null
}
```

La configuration du profil, à lire une fois le rafraîchissement terminé :
```bash
# 10. Lire la configuration du profil, une fois le rafraîchissement terminé
databricks data-quality get-monitor table "$TABLE_ID" -p dbxlab -o json
```

Résultat de la commande n°10 :
```console
$ databricks data-quality get-monitor table "$TABLE_ID" -p dbxlab -o json
{
  "data_profiling_config": {
    "assets_dir": "/Workspace/Shared/dbxlab/m04/magasins",
    "dashboard_id": "01f1e9ab5d801f9db1041dac4850e8b1",
    "drift_metrics_table_name": "dbxlab.m04.magasins_drift_metrics",
    "monitor_version": 0,
    "monitored_table_name": "dbxlab.m04.magasins",
    "output_schema_id": "a6c1a22c-a421-4f41-83fc-a49b8f2f0a37",
    "profile_metrics_table_name": "dbxlab.m04.magasins_profile_metrics",
    "snapshot": {},
    "status": "DATA_PROFILING_STATUS_ACTIVE"
  },
  "object_id": "18d0d6a0-c94c-4186-a964-d41a0b7def47",
  "object_type": "table"
}
```

Lecture du résultat :
- **Les tables de sortie sont nommées dès la création** : la commande n°7 annonce `magasins_profile_metrics` et `magasins_drift_metrics` dans le schéma de sortie, avec l'état `DATA_PROFILING_STATUS_PENDING`.
- **Le rafraîchissement est manuel et lent** : `trigger` vaut `MONITOR_REFRESH_TRIGGER_MANUAL`. Entre `start_time_ms` et `end_time_ms`, le calcul a pris environ 14 minutes pour une table de 40 lignes. Le profil convient au suivi dans le temps.
- **Le tableau de bord arrive avec le premier calcul** : après le rafraîchissement, l'état passe à `DATA_PROFILING_STATUS_ACTIVE`, et un `dashboard_id` apparaît. Il était absent à la création.

La liste des tables dont le nom commence par `magasins` :
```sql
-- 11. Lister les tables dont le nom commence par magasins
SHOW TABLES IN dbxlab.m04 LIKE 'magasins*';
```

Résultat de la requête n°11 :

| database | tableName                | isTemporary |
| -------- | ------------------------ | ----------- |
| m04      | magasins                 | false       |
| m04      | magasins_drift_metrics   | false       |
| m04      | magasins_profile_metrics | false       |

La lecture de la table de dérive :
```sql
-- 12. Lire la table magasins_drift_metrics (alimentée par le profil)
SELECT * FROM dbxlab.m04.magasins_drift_metrics LIMIT 10;
```

Résultat de la requête n°12 :

| window                                                                | granularity | monitor_version | slice_key | slice_value | column_name | data_type | window_cmp                                                            | drift_type  | count_delta | avg_delta | percent_null_delta | percent_zeros_delta | percent_distinct_delta | non_null_columns_delta  | js_distance | ks_test                    | wasserstein_distance | population_stability_index | chi_squared_test           | tv_distance | l_infinity_distance |
| --------------------------------------------------------------------- | ----------- | --------------- | --------- | ----------- | ----------- | --------- | --------------------------------------------------------------------- | ----------- | ----------- | --------- | ------------------ | ------------------- | ---------------------- | ----------------------- | ----------- | -------------------------- | -------------------- | -------------------------- | -------------------------- | ----------- | ------------------- |
| {"start":"2026-11-26T15:23:00.864Z","end":"2026-11-26T15:23:00.864Z"} | exact       | 0               | null      | null        | :table      | null      | {"start":"2026-11-26T15:15:59.629Z","end":"2026-11-26T15:15:59.629Z"} | CONSECUTIVE | 0           | null      | null               | null                | null                   | {"added":0,"missing":0} | null        | null                       | null                 | null                       | null                       | null        | null                |
| {"start":"2026-11-26T15:23:00.864Z","end":"2026-11-26T15:23:00.864Z"} | exact       | 0               | null      | null        | magasin_id  | int       | {"start":"2026-11-26T15:15:59.629Z","end":"2026-11-26T15:15:59.629Z"} | CONSECUTIVE | 0           | 0         | 0                  | 0                   | 0                      | null                    | null        | {"statistic":0,"pvalue":1} | 0                    | 0                          | null                       | null        | null                |
| {"start":"2026-11-26T15:23:00.864Z","end":"2026-11-26T15:23:00.864Z"} | exact       | 0               | null      | null        | ville       | string    | {"start":"2026-11-26T15:15:59.629Z","end":"2026-11-26T15:15:59.629Z"} | CONSECUTIVE | 0           | null      | 0                  | null                | 0                      | null                    | 0           | null                       | null                 | null                       | {"statistic":0,"pvalue":1} | 0           | 0                   |
| {"start":"2026-11-26T15:23:00.864Z","end":"2026-11-26T15:23:00.864Z"} | exact       | 0               | null      | null        | region      | string    | {"start":"2026-11-26T15:15:59.629Z","end":"2026-11-26T15:15:59.629Z"} | CONSECUTIVE | 0           | null      | 0                  | null                | 0                      | null                    | 0           | null                       | null                 | null                       | {"statistic":0,"pvalue":1} | 0           | 0                   |

La lecture de la table de profil :
```sql
-- 13. Lire la table magasins_profile_metrics (alimentée par le profil)
SELECT * FROM dbxlab.m04.magasins_profile_metrics LIMIT 10;
```

Résultat de la requête n°13 :

| window                                                                | log_type | logging_table_commit_version | monitor_version | granularity | slice_key | slice_value | column_name | count | data_type | num_nulls | avg  | quantiles           | min  | max  | stddev            | num_zeros | num_nan | min_length | max_length | avg_length | non_null_columns                | frequent_items                                                    | median | distinct_count | percent_nan | percent_null | percent_zeros | percent_distinct |
| --------------------------------------------------------------------- | -------- | ---------------------------- | --------------- | ----------- | --------- | ----------- | ----------- | ----- | --------- | --------- | ---- | ------------------- | ---- | ---- | ----------------- | --------- | ------- | ---------- | ---------- | ---------- | ------------------------------- | ----------------------------------------------------------------- | ------ | -------------- | ----------- | ------------ | ------------- | ---------------- |
| {"start":"2026-11-26T15:23:00.864Z","end":"2026-11-26T15:23:00.864Z"} | INPUT    | 0                            | 0               | exact       | null      | null        | :table      | 40    | null      | null      | null | null                | null | null | null              | null      | null    | null       | null       | null       | ["magasin_id","ville","region"] | null                                                              | null   | null           | null        | null         | null          | null             |
| {"start":"2026-11-26T15:23:00.864Z","end":"2026-11-26T15:23:00.864Z"} | INPUT    | 0                            | 0               | exact       | null      | null        | magasin_id  | 40    | int       | 0         | 20.5 | [1,1,...,...,40,40] | 1    | 40   | 11.69045194450012 | 0         | 0       | null       | null       | null       | null                            | null                                                              | 20     | 40             | 0           | 0            | 0             | 100              |
| {"start":"2026-11-26T15:23:00.864Z","end":"2026-11-26T15:23:00.864Z"} | INPUT    | 0                            | 0               | exact       | null      | null        | ville       | 40    | string    | 0         | null | null                | null | null | null              | null      | null    | 8          | 8          | 8          | null                            | [{"item":"Ville-23","count":1},...,{"item":"Ville-25","count":1}] | null   | 39             | null        | 0            | null          | 97.5             |
| {"start":"2026-11-26T15:23:00.864Z","end":"2026-11-26T15:23:00.864Z"} | INPUT    | 0                            | 0               | exact       | null      | null        | region      | 40    | string    | 0         | null | null                | null | null | null              | null      | null    | 3          | 5          | 3.75       | null                            | [{"item":"Ouest","count":12},...,{"item":"Est","count":5}]        | null   | 5              | null        | 0            | null          | 12.5             |
| {"start":"2026-11-26T15:15:59.629Z","end":"2026-11-26T15:15:59.629Z"} | INPUT    | 0                            | 0               | exact       | null      | null        | :table      | 40    | null      | null      | null | null                | null | null | null              | null      | null    | null       | null       | null       | ["magasin_id","ville","region"] | null                                                              | null   | null           | null        | null         | null          | null             |
| {"start":"2026-11-26T15:15:59.629Z","end":"2026-11-26T15:15:59.629Z"} | INPUT    | 0                            | 0               | exact       | null      | null        | magasin_id  | 40    | int       | 0         | 20.5 | [1,1,...,...,40,40] | 1    | 40   | 11.69045194450012 | 0         | 0       | null       | null       | null       | null                            | null                                                              | 20     | 40             | 0           | 0            | 0             | 100              |
| {"start":"2026-11-26T15:15:59.629Z","end":"2026-11-26T15:15:59.629Z"} | INPUT    | 0                            | 0               | exact       | null      | null        | ville       | 40    | string    | 0         | null | null                | null | null | null              | null      | null    | 8          | 8          | 8          | null                            | [{"item":"Ville-23","count":1},...,{"item":"Ville-25","count":1}] | null   | 39             | null        | 0            | null          | 97.5             |
| {"start":"2026-11-26T15:15:59.629Z","end":"2026-11-26T15:15:59.629Z"} | INPUT    | 0                            | 0               | exact       | null      | null        | region      | 40    | string    | 0         | null | null                | null | null | null              | null      | null    | 3          | 5          | 3.75       | null                            | [{"item":"Ouest","count":12},...,{"item":"Est","count":5}]        | null   | 5              | null        | 0            | null          | 12.5             |

Le tableau de bord généré par le profil :
[![Tableau de bord magasins Monitoring : volume de données (40 lignes), courbe du nombre de lignes, pourcentage de NULL et de zéros](/blog/web/20270110_Blog_Databricks2026_M04_04.png "Tableau de bord de profil de la table magasins")](/blog/web/20270110_Blog_Databricks2026_M04_04.png) 

Lecture du résultat :
- **Des tables ordinaires du schéma** : `magasins_profile_metrics` et `magasins_drift_metrics` se lisent en SQL comme les autres tables, et se joignent à elles.
- **Une ligne par colonne et par calcul** : pour chaque fenêtre, la table de profil donne une ligne pour la table entière (`:table`, 40 lignes), puis une par colonne : valeurs nulles, valeurs distinctes, quantiles, valeurs fréquentes. Par exemple, `region` compte 5 valeurs distinctes, dont `Ouest` 12 fois.
- **Deux calculs, aucune dérive** : la table de profil contient deux fenêtres, à 15:15:59 et à 15:23:00. La table de dérive compare ces deux calculs consécutifs (`drift_type` vaut `CONSECUTIVE`). Tous les écarts valent 0, puisque la table n'a pas changé entre les deux.

La commande :
```bash
# 14. Supprimer le profil de la table magasins (pour éviter des coûts inutiles)
databricks data-quality delete-monitor table "$TABLE_ID" -p dbxlab
```

La commande n°14 ne renvoie rien en cas de succès.

> [!Note]
> La suppression du profil ne supprime ni les tables de métriques ni le tableau de bord. Ils disparaissent au nettoyage du module, avec le dossier `/Workspace/Shared/dbxlab/m04` et le schéma `dbxlab.m04`.

### OpenSharing

**Démarche** : pour partager avec un destinataire extérieur à Databricks, le metastore doit autoriser le partage externe (`delta_sharing_scope` à `INTERNAL_AND_EXTERNAL`). Il fixe aussi la durée de vie des jetons des destinataires, ici 432 000 secondes. 
Les valeurs actuelles sont gardées dans des variables, pour être remises au nettoyage du module. La modification du metastore est réservée à son administrateur. 
Les Labs suivants demandent les privilèges `CREATE SHARE` et `CREATE RECIPIENT`.

Les commandes :
```bash
# 1. Récupérer l'identifiant du metastore du workspace
export METASTORE_ID=$(databricks metastores summary -o json -p dbxlab | jq -r '.metastore_id')

# 2. Garder la portée du partage et la durée de vie des jetons actuelles, pour les remettre au nettoyage
export METASTORE_OLD_DS_SCOPE=$(databricks metastores get "$METASTORE_ID" -o json -p dbxlab | jq -r '.delta_sharing_scope')
export METASTORE_OLD_DS_TOKEN=$(databricks metastores get "$METASTORE_ID" -o json -p dbxlab | jq -r '.delta_sharing_recipient_token_lifetime_in_seconds')

# 3. Autoriser le partage externe et fixer la durée de vie des jetons à 5 jours
databricks metastores update "$METASTORE_ID" \
  --delta-sharing-scope INTERNAL_AND_EXTERNAL \
  --delta-sharing-recipient-token-lifetime-in-seconds 432000 \
  -p dbxlab
```

Les commandes n°1 et n°2 ne renvoient rien en cas de succès.

Résultat de la commande n°3 :
```console
$ databricks metastores update "$METASTORE_ID" \
>   --delta-sharing-scope INTERNAL_AND_EXTERNAL \
>   --delta-sharing-recipient-token-lifetime-in-seconds 432000 \
>   -p dbxlab
{
  "cloud": "aws",
  "created_at": 1768903288418,
  "created_by": "12222222-xxxx-xxxx-xxxx-222222222222",
  "delta_sharing_recipient_token_lifetime_in_seconds": 432000,
  "delta_sharing_scope": "INTERNAL_AND_EXTERNAL",
  "external_access_enabled": false,
  "global_metastore_id": "aws:eu-west-1:f1111111-xxxx-xxxx-xxxx-111111111111",
  "metastore_id": "f1111111-xxxx-xxxx-xxxx-111111111111",
  "name": "metastore_aws_eu_west_1",
  "owner": "admins",
  "privilege_model_version": "1.0",
  "region": "eu-west-1",
  "storage_root": "s3://iac-999999999999-global-db-metastore/unity-catalog/f1111111-xxxx-xxxx-xxxx-111111111111",
  "updated_at": 1795708654914,
  "updated_by": "lab.admin@dbxlab.fr"
}
```

Lecture du résultat :
- **Le partage externe est ouvert** : `delta_sharing_scope` vaut `INTERNAL_AND_EXTERNAL`, et les jetons des destinataires vivent 432 000 secondes, soit 5 jours.
- **L'API garde l'ancien nom** : les options et les champs s'appellent toujours `delta_sharing_*`. Le renommage en OpenSharing ne touche pas l'API.

#### Un destinataire ouvert, lu par le client open source

**Démarche** : la table `magasins` est ajoutée au partage `dbxlab_m04_share`. Un destinataire ouvert, qui s'authentifie par jeton, reçoit le droit de lecture sur le partage. La table est ensuite lue depuis le poste avec le client Python open source `delta-sharing`, à partir du seul fichier d'identifiants.

Les requêtes SQL :
```sql
-- 4. Ajouter la table magasins au partage dbxlab_m04_share
ALTER SHARE dbxlab_m04_share ADD TABLE dbxlab.m04.magasins;

-- 5. Créer le destinataire ouvert dbxlab_m04_open
CREATE RECIPIENT dbxlab_m04_open COMMENT 'dbxlab - module m04';

-- 6. Donner au destinataire le droit de lecture sur le partage
GRANT SELECT ON SHARE dbxlab_m04_share TO RECIPIENT dbxlab_m04_open;

-- 7. Lire la description du destinataire, avec son lien d'activation
DESCRIBE RECIPIENT dbxlab_m04_open;
```

Les requêtes n°4 à n°6 ne renvoient rien en cas de succès.

Résultat de la requête n°7 :

| info_name               | info_value                                                                                                                                                                                                                                                                                            |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| recipient_name          | dbxlab_m04_open                                                                                                                                                                                                                                                                                       |
| recipient_id            | 498a5f1a-f4f6-48ec-bbfa-3228bbdcf66a                                                                                                                                                                                                                                                                  |
| authentication_type     | TOKEN                                                                                                                                                                                                                                                                                                 |
| owner                   | lab.admin@dbxlab.fr                                                                                                                                                                                                                                                                     |
| created_by              | lab.admin@dbxlab.fr                                                                                                                                                                                                                                                                     |
| created_at              | 2026-11-26 16:00:38.178                                                                                                                                                                                                                                                                               |
| updated_by              | lab.admin@dbxlab.fr                                                                                                                                                                                                                                                                     |
| updated_at              | 2026-11-26 16:00:38.178                                                                                                                                                                                                                                                                               |
| properties              | {"databricks.name":"dbxlab_m04_open"}                                                                                                                                                                                                                                                                 |
| comment                 | dbxlab - module m04                                                                                                                                                                                                                                                                                   |
| active_token_id         | 9a7bbf90-ac8e-49e1-8475-072e7eaad302                                                                                                                                                                                                                                                                  |
| active_token_expiration | 2026-12-01 16:00:38.191                                                                                                                                                                                                                                                                               |
| activation_link         | https://... |

Le lien `activation_link` s'ouvre dans un navigateur. Il permet de télécharger le fichier d'identifiants, rangé ici dans `~/dbxlab/m04/config.share`. Ce fichier ne se télécharge qu'une fois, et il donne accès au partage à quiconque le détient. La commande suivante est lancée depuis le dossier `~/dbxlab/m04`.

La commande :
```bash
# 8. Lire la table magasins partagée avec le client delta-sharing (lancé par uv), à partir du seul fichier config.share
uv run --with delta-sharing python -c "
import importlib.metadata, delta_sharing as ds
p = 'config.share'                                       # fichier d'identifiants, hors du vault
print(importlib.metadata.version('delta-sharing'))       # version du client, pour le constat
print(ds.SharingClient(p).list_all_tables())
print(ds.load_as_pandas(p + '#dbxlab_m04_share.m04.magasins').head())"
```

Résultat de la commande n°8 :
```console
$ uv run --with delta-sharing python -c "
> import importlib.metadata, delta_sharing as ds
> p = 'config.share'                                       # fichier d'identifiants, hors du vault
> print(importlib.metadata.version('delta-sharing'))       # version du client, pour le constat
> print(ds.SharingClient(p).list_all_tables())
> print(ds.load_as_pandas(p + '#dbxlab_m04_share.m04.magasins').head())"
Installed 26 packages in 80ms
1.5.0
[Table(name='magasins', share='dbxlab_m04_share', schema='m04')]
   magasin_id     ville region
0           1  Ville-01  Ouest
1           2  Ville-02    Sud
2           3  Ville-03    Sud
3           4  Ville-04    Sud
4           5  Ville-05  Ouest
```

Lecture du résultat :
- **Aucun compte Databricks côté destinataire** : le client open source (version 1.5.0) liste le partage et lit la table avec le seul fichier `config.share`.
- **L'adresse de la table suit le partage** : elle s'écrit `<fichier>#<partage>.<schéma>.<table>`. Le schéma (`m04`) est celui déclaré dans le partage, et `list_all_tables()` en donne la forme exacte.

#### Partager une vue, c'est payer son calcul

**Démarche** : une vue filtrée sur la région `Sud` est ajoutée au partage, puis lue par le destinataire ouvert. Ce destinataire n'a pas d'accès direct aux fichiers : la vue est calculée et matérialisée temporairement chez le fournisseur, et le fournisseur paie ce calcul. 
La table système `system.sharing.materialization_history` garde la trace de chaque matérialisation.

Les requêtes SQL :
```sql
-- 9. Créer la vue magasins_sud_v, limitée à la région Sud
CREATE VIEW dbxlab.m04.magasins_sud_v AS
SELECT * FROM dbxlab.m04.magasins WHERE region = 'Sud';

-- 10. Ajouter la vue au partage dbxlab_m04_share
ALTER SHARE dbxlab_m04_share ADD VIEW dbxlab.m04.magasins_sud_v;
```

La requête n°9 ne renvoie rien en cas de succès.

Résultat de la requête n°10 :
```text
Warning: Shared views for Databricks-to-Databricks Delta Sharing only supports<br> a subset of built-in functions. See: https://docs.databricks.com/en/delta-sharing/<br>shared-view-functions-data-databricks.html
```

La commande :
```bash
# 11. Lire la vue magasins_sud_v partagée, à partir du seul fichier config.share
uv run --with delta-sharing python -c "
import delta_sharing as ds
print(ds.load_as_pandas('config.share#dbxlab_m04_share.m04.magasins_sud_v'))"
```

Résultat de la commande n°11 :
```console
$ uv run --with delta-sharing python -c "
> import delta_sharing as ds
> print(ds.load_as_pandas('config.share#dbxlab_m04_share.m04.magasins_sud_v'))"
   magasin_id     ville region
0           2  Ville-02    Sud
1           3  Ville-03    Sud
2           4  Ville-04    Sud
3          13  Ville-13    Sud
4          18  Ville-18    Sud
5          21  Ville-21    Sud
6          23  Ville-23    Sud
7          25  Ville-25    Sud
8          34  Ville-34    Sud
9          38  Ville-38    Sud
```

> [!Note]
> Dans ce Lab, il a fallu attendre au moins une heure avant que les requêtes suivantes renvoient des lignes. La documentation annonce que les lignes de `system.sharing.materialization_history` arrivent en général dans l'heure.

Les matérialisations créées pour le partage :
```sql
-- 12. Lire les matérialisations créées pour le partage dbxlab_m04_share
SELECT recipient_name, share_name, table_name, created_at
FROM system.sharing.materialization_history
WHERE share_name = 'dbxlab_m04_share';
```

Résultat de la requête n°12 :

| recipient_name  | share_name       | table_name     | created_at               |
| --------------- | ---------------- | -------------- | ------------------------ |
| dbxlab_m04_open | dbxlab_m04_share | magasins_sud_v | 2026-11-26T16:08:38.042Z |

La consommation facturée au produit `DATA_SHARING` sur les 5 derniers jours :
```sql
-- 13. Lire la consommation facturée au produit DATA_SHARING sur les 5 derniers jours
SELECT usage_date, sku_name, SUM(usage_quantity) AS qty , min(usage_start_time) as min_usage_st, max(usage_end_time) as max_usage_st
FROM system.billing.usage
WHERE billing_origin_product = 'DATA_SHARING' AND usage_date >= current_date() - 5
GROUP BY ALL;
```

Résultat de la requête n°13 :

| usage_date | sku_name                                       | qty                  | min_usage_st             | max_usage_st             |
| ---------- | ---------------------------------------------- | -------------------- | ------------------------ | ------------------------ |
| 2026-11-26 | PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND | 0.032662788888888900 | 2026-11-26T16:00:00.000Z | 2026-11-26T16:10:00.000Z |

Lecture du résultat :
- **L'avertissement ne vise pas ce destinataire** : il porte sur le partage Databricks-to-Databricks, et il apparaît à l'ajout de la vue, quel que soit le destinataire.
- **Une matérialisation rattachée au destinataire** : la requête n°12 renvoie une ligne pour la vue `magasins_sud_v` et le destinataire `dbxlab_m04_open`, celui qui a lu la vue.
- **Le fournisseur paie** : la consommation du produit `DATA_SHARING` est facturée sur une SKU de calcul serverless (`PREMIUM_JOBS_SERVERLESS_COMPUTE_EUROPE_IRELAND`), dans le compte du fournisseur. Le montant est faible ici (0,033 DBU pour 10 lignes), mais il croît avec la vue : sans accès direct, la vue est matérialisée en entier avant d'être renvoyée, quels que soient les filtres de la requête. Ni `LIMIT` ni prédicat ne sont poussés vers la source.
- **La requête n°13 ne relie pas le coût au partage** : elle additionne toute la consommation `DATA_SHARING` du compte. La documentation relie les deux tables par `usage_metadata.sharing_materialization_id`, pour attribuer le coût à un partage ou à un destinataire.

### Marketplace

#### Ce que propose la place de marché, en ligne de commande

**Démarche** : les annonces gratuites de la Marketplace sont listées depuis la CLI, puis une recherche par mot-clé cible les serveurs MCP. Pour chaque réponse, seules les cinq premières annonces sont gardées, avec leur identifiant, leur nom et le type de leurs actifs. Aucune annonce n'est installée.

La liste des annonces gratuites :
```bash
# 1. Lister les annonces gratuites de la Marketplace (5 premières : identifiant, nom, types d'actifs)
databricks consumer-listings list --is-free --page-size 20 -p dbxlab -o json \
  | jq -r '.[0:5][] | {
      id: .id,
      name: .summary.name,
      assets: [.detail.assets[]? // empty]
    }'
```

Résultat de la commande n°1 :
```console
$ databricks consumer-listings list --is-free --page-size 20 -p dbxlab -o json \
>   | jq -r '.[0:5][] | {
>       id: .id,
>       name: .summary.name,
>       assets: [.detail.assets[]? // empty]
>     }'
{
  "id": "845e6990-5ddf-4862-9fa4-aaddb30e6239",
  "name": "StreamNative MCP Server",
  "assets": [
    "ASSET_TYPE_MCP"
  ]
}
{
  "id": "d5c4e7d2-59e5-4b05-87bc-fee2038a0f66",
  "name": "Adverse Drug And Product Reaction",
  "assets": [
    "ASSET_TYPE_DATA_TABLE"
  ]
}
…
```

La recherche des annonces gratuites sur le mot-clé "MCP" :
```bash
# 2. Rechercher les annonces gratuites qui répondent au mot-clé MCP (5 premières)
databricks consumer-listings search "MCP" --is-free -p dbxlab -o json | jq '.[0:5][] | {
      id: .id,
      name: .summary.name,
      assets: [.detail.assets[]? // empty]
    }'
```

Résultat de la commande n°2 :
```console
$ databricks consumer-listings search "MCP" --is-free -p dbxlab -o json | jq '.[0:5][] | {
>       id: .id,
>       name: .summary.name,
>       assets: [.detail.assets[]? // empty]
>     }'
{
  "id": "34618d53-a32c-44d0-8839-eadf3212d0e7",
  "name": "Atlassian MCP Server",
  "assets": [
    "ASSET_TYPE_MCP"
  ]
}
{
  "id": "6d83d4e0-5279-47b7-831c-3cb90a82ecb3",
  "name": "dbt MCP",
  "assets": [
    "ASSET_TYPE_MCP"
  ]
}
{
  "id": "b8b9e87e-de27-4b7c-a151-21e249cde987",
  "name": "Gitlab MCP Server",
  "assets": [
    "ASSET_TYPE_MCP"
  ]
}
{
  "id": "3709f418-1ed3-42a8-a753-38d06ce281c7",
  "name": "Tavily MCP Server",
  "assets": [
    "ASSET_TYPE_MCP"
  ]
}
{
  "id": "0a21e26d-b325-4bf5-abc0-8fdfc08f3dc1",
  "name": "Box MCP Server",
  "assets": [
    "ASSET_TYPE_MCP"
  ]
}
```

Lecture du résultat :
- **Une annonce n'est plus seulement une table** : la liste mêle des jeux de données (`ASSET_TYPE_DATA_TABLE`) et un serveur MCP (`ASSET_TYPE_MCP`). Le type d'actif se lit dans le détail de l'annonce, avant toute installation.
- **Les serveurs MCP d'éditeurs sont déjà là** : la recherche "MCP" renvoie cinq serveurs MCP gratuits d'éditeurs connus. Ces actifs sont réservés aux consommateurs Databricks : seules les tables s'ouvrent aux autres plateformes.
- **La CLI suffit pour explorer** : `consumer-listings list` et `consumer-listings search` couvrent la recherche, avec le filtre `--is-free`. Leur sortie JSON se filtre ensuite avec `jq`.

# Nettoyage du module

Le nettoyage supprime ce que le module a créé :
- le domaine associé au tag `dbxlab_m04_marketing`, puis les tags gouvernés `dbxlab_m04_geo`, `dbxlab_m04_owner` et `dbxlab_m04_marketing`. Le tag `dbxlab_m04_pii` a déjà été supprimé au Lab "Supprimer un tag cité par une politique casse les requêtes"
- la politique `idf_only`. Les politiques `nord_only` et `mask_email` ont déjà été supprimées pendant les Labs
- le job `dbxlab-m04-whoami` et le dossier partagé `/Workspace/Shared/dbxlab/m04`, avec le notebook du job et le tableau de bord du profil de qualité
- le groupe de compte `dbxlab-m04-analystes` et le service principal `dbxlab-m04-reader`
- le destinataire `dbxlab_m04_open` et le partage `dbxlab_m04_share`
- le catalogue étranger et la connexion `dbxlab_m04_rnacentral`
- le schéma `dbxlab.m04`, avec ses tables, ses vues, ses fonctions, son volume et les tables de métriques du profil
- le répertoire du poste, dont le fichier d'identifiants `config.share`, et les variables d'environnement

La configuration de partage du metastore reprend ses valeurs d'origine, une fois le destinataire ouvert supprimé. Le warehouse `dbxlab-wh` est seulement arrêté, car il sert à tout le parcours.


Les commandes :
```bash
# 1. Récupérer l'identifiant du domaine associé au tag dbxlab_m04_marketing
DOMAIN_ID=$(databricks api get /api/2.0/domains -p dbxlab | jq -r '.. | objects | select(.tag_key? == "dbxlab_m04_marketing") | .domain_id')

# 2. Supprimer le domaine (avant la suppression du tag dbxlab_m04_marketing, requête n°12)
databricks api delete /api/2.0/domains/$DOMAIN_ID -p dbxlab

# 3. Supprimer les jobs du module (dont dbxlab-m04-whoami)
databricks jobs list -o json -p dbxlab \
  | jq -r '.[] | select((.settings.name // "") | startswith("dbxlab-m04")) | [.job_id, .settings.name] | @tsv' \
  | while IFS=$'\t' read -r id name; do
      if out=$(databricks jobs delete "$id" -p dbxlab 2>&1); then
        echo "Suppression du job $name ($id)... SUCCÈS"
      else
        echo "Suppression du job $name ($id)... ÉCHEC : $out"
        break
      fi
    done

# 4. Supprimer le dossier partagé du module (notebook du job, tableau de bord du profil)
databricks workspace delete /Workspace/Shared/dbxlab/m04 --recursive -p dbxlab

# 5. Récupérer l'identifiant du groupe de compte dbxlab-m04-analystes
GROUP_ID=$(databricks account groups list --filter 'displayName eq "dbxlab-m04-analystes"' -p dbxlab-account -o json | jq -r '.[0].id')

# 6. Retirer le groupe du workspace
databricks account workspace-assignment delete "$DBXLAB_WORKSPACE_ID" "$GROUP_ID" -p dbxlab-account

# 7. Supprimer le groupe de compte
databricks account groups delete "$GROUP_ID" -p dbxlab-account

# 8. Supprimer le service principal du module, au niveau du compte
databricks account service-principals list -o json --profile dbxlab-account \
  | jq -r '.[] | select(.displayName == "dbxlab-m04-reader") | [.id, .displayName] | @tsv' \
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
-- 9. Supprimer la politique idf_only (nord_only et mask_email ont déjà été supprimées)
DROP POLICY IF EXISTS idf_only ON SCHEMA dbxlab.m04;

-- 10. Supprimer le tag gouverné dbxlab_m04_geo
DROP GOVERNED TAG dbxlab_m04_geo;

-- 11. Supprimer le tag gouverné dbxlab_m04_owner
DROP GOVERNED TAG dbxlab_m04_owner;

-- 12. Supprimer le tag gouverné dbxlab_m04_marketing (après la suppression du domaine, commande n°2)
DROP GOVERNED TAG dbxlab_m04_marketing;

-- 13. Supprimer le destinataire ouvert (le fichier config.share ne donne plus accès à rien)
DROP RECIPIENT IF EXISTS dbxlab_m04_open;

-- 14. Supprimer le partage
DROP SHARE IF EXISTS dbxlab_m04_share;

-- 15. Supprimer le catalogue étranger (aucune donnée n'y a été copiée)
DROP CATALOG IF EXISTS dbxlab_m04_rnacentral CASCADE;

-- 16. Supprimer la connexion à la base externe
DROP CONNECTION IF EXISTS dbxlab_m04_rnacentral;

-- 17. Supprimer le schéma m04 avec ses tables, ses vues, ses fonctions, son volume et les tables de métriques
DROP SCHEMA IF EXISTS dbxlab.m04 CASCADE;
```

Les commandes :
```bash
# 18. Remettre la configuration de partage du metastore (valeurs gardées au Lab OpenSharing, commande n°2)
databricks metastores update "$METASTORE_ID" \
  --delta-sharing-scope $METASTORE_OLD_DS_SCOPE \
  --delta-sharing-recipient-token-lifetime-in-seconds $METASTORE_OLD_DS_TOKEN \
  -p dbxlab

# 19. Récupérer l'identifiant du SQL warehouse
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 20. Arrêter le SQL warehouse (il est conservé pour les modules suivants)
databricks warehouses stop "$WH_ID" -p dbxlab

# 21. Supprimer le répertoire local du module, dont le fichier config.share
cd ..
rm -rf m04

# 22. Supprimer les variables d'environnement du module
unset DBXLAB_WORKSPACE_URL DBXLAB_WORKSPACE_ID DBXLAB_ACCOUNT_ID DBXLAB_WAREHOUSE_ID
unset METASTORE_ID METASTORE_OLD_DS_SCOPE METASTORE_OLD_DS_TOKEN
unset SP_CLIENT_APP_ID SP_CLIENT_ID SP_CLIENT_SECRET SP_TOKEN
unset TAG_KEY TAG_VALUE WH_ID PAYLOAD RS ETAG ME GROUP_ID JOB_ID TASK_RUN_ID
unset SCHEMA_ID TABLE_ID REFRESH_ID DOMAIN_ID
```

# Synthèse

## Ce que nous avons fait

Dans ce module, nous avons :
- créé un service principal, obtenu son jeton OAuth d'une heure et vérifié que `current_user()` renvoie son `applicationId`
- créé un groupe de compte par les seules API SCIM, sans fournisseur d'identité, puis affecté ce groupe au workspace
- vu une lecture refusée malgré le `SELECT` sur la table, faute de `USE CATALOG` et de `USE SCHEMA`, puis vu un `SELECT` accordé sur le schéma couvrir une table créée après lui
- déposé un fichier dans un volume et lu son contenu par `read_files`, puis vu une UDF Unity Catalog échouer sur le même chemin, avec un `FileNotFoundError`
- lancé un job sous le service principal, qui a lu avec les droits du groupe et non avec ceux de son créateur
- masqué des adresses par une politique ABAC déclenchée par un tag gouverné, y compris sur une table créée après la politique
- filtré les ventes sur l'IDF par une politique (1 749 763 lignes pour le lecteur), puis vu deux politiques de filtre sur la même table faire échouer la requête au lieu de se combiner
- vu la liste de valeurs d'un tag gouverné refuser une nouvelle valeur, tout en laissant en place une valeur posée avant sa création
- vu un CTAS ne pas copier les tags, puis un filtre manuel cohabiter avec la politique quand il utilise la même fonction, et faire échouer la requête sinon
- vu le filtre manuel interdire le time travel, le clone et le partage, administrateur compris, alors que la politique ABAC laisse passer les principaux qu'elle ne vise pas
- supprimé sans avertissement un tag cité par une politique, et vu les requêtes du lecteur échouer jusqu'à la suppression de la politique
- lu une même mesure de metric view par mois puis par statut, et obtenu un panier moyen identique au calcul direct sur sept années
- lu une base PostgreSQL publique sans copie, vu l'écriture refusée, et lu dans le plan le filtre et la limite poussés vers la source
- vu le lineage capturé sans rien déclarer, jusqu'à la colonne, puis perdu au renommage de la table
- créé un domaine à partir d'un tag gouverné, et vu une table y entrer par ce seul tag
- activé la détection d'anomalies sur un schéma, dont les huit tables sont restées à l'état `Training`, puis profilé une table de 40 lignes en environ 14 minutes
- ouvert le partage externe du metastore, lu une table partagée avec le client open source et un seul fichier d'identifiants, puis vu la lecture d'une vue partagée facturée au fournisseur
- listé depuis la CLI les annonces gratuites de la Marketplace, parmi lesquelles des serveurs MCP d'éditeurs.

## Mon point de vue

Ce module montre que la gouvernance d'Unity Catalog se déclare de plus en plus par tags et par attributs, mais que beaucoup d'erreurs de configuration n'apparaissent qu'à la lecture.

Voici ce que je retiens :
- **Un accès se donne niveau par niveau, et de préférence sur le schéma** :
    - Le `SELECT` sur une table ne sert à rien sans `USE CATALOG` et `USE SCHEMA`, et le message d'erreur ne cite que `USE CATALOG`. 
    - Il faut accorder les droits à des groupes de compte, sur le schéma, pour que les tables à venir soient couvertes sans nouveau `GRANT`.
- **Une identité machine par usage automatisé** : 
    - Un job tourne avec les droits de son "Run as", et pas avec ceux de son créateur. 
    - Un service principal par application ou par chaîne de traitement rend ces droits lisibles et révocables.
- **Avec ABAC, c'est le tag qu'il faut gouverner** :
    - La politique suit le tag : le poser suffit à protéger une colonne, l'oublier la laisse ouverte, comme sur la table créée par CTAS. 
    - Supprimer un tag cité par une politique casse les requêtes sans avertissement. 
    - Il faut traiter les tags gouvernés comme du code : liste de valeurs revue, inventaire des valeurs existantes avant de gouverner une clé, et suppression de la politique avant celle du tag.
- **Un seul filtre de lignes par table, et une erreur qui n'arrive qu'à la lecture** :
    - Deux politiques de filtre, ou une politique et un filtre manuel différent, font échouer la requête du lecteur, alors que leur création a réussi. 
    - Il faut garder une seule politique de filtre par périmètre, dont la fonction porte toutes les règles, et tester chaque nouvelle politique sous l'identité d'un lecteur visé.
- **Le filtre manuel n'a plus d'avantage sur une table neuve** :
    - Il s'applique à tous, administrateur compris, et interdit time travel, clone et partage. 
    - ABAC laisse passer les principaux qu'il ne vise pas. Pour une nouvelle table, il faut choisir ABAC.
- **Une mesure se définit une fois** :
    - La metric view recalcule un ratio au grain demandé, ce qui évite la moyenne de moyennes. 
    - Elle reste à tester avec chaque outil BI : le mode de compatibilité n'est pas disponible dans le connecteur Power BI, et les totaux calculés côté client peuvent être faux pour une mesure non additive.
- **La fédération sert à lire et à explorer** :
    - Elle est en lecture seule, et seuls les opérateurs poussés vers la source limitent le volume rapatrié. 
    - Il faut lire le plan d'une requête fédérée avant de la mettre en production.
- **Le lineage se consulte avant un renommage** :
    - Le renommage le coupe, sans retour. 
    - Il faut faire l'analyse d'impact sur l'ancien nom, et noter le lien entre les deux noms dans la description du changement.
- **La qualité des données se suit dans le temps** :
    - La détection d'anomalies ne rend pas de verdict immédiat, et le profil d'une table de 40 lignes a pris environ 14 minutes. 
    - Ces outils servent à la supervision. Le contrôle bloquant d'un pipeline reste le rôle des expectations.
- **Partager une vue, c'est payer son calcul** :
    - Sans accès direct, la vue est matérialisée en entier chez le fournisseur, quels que soient les filtres du destinataire. 
    - Il faut partager des tables quand c'est possible, et suivre le coût par `system.sharing.materialization_history`, jointe à `system.billing.usage`.

# Glossaire

- **ABAC (contrôle d'accès par attributs)** : Contrôle d'accès où une politique, posée sur un catalogue, un schéma ou une table, s'applique aux données selon leurs tags gouvernés.
- **Clean Rooms** : Environnement où plusieurs parties travaillent sur leurs données sans accéder directement à celles des autres.
- **Column mask (masque de colonne)** : Fonction qui remplace la valeur d'une colonne, selon la règle de gouvernance appliquée.
- **Data profiling (profilage)** : Fonction de Data Quality Monitoring qui écrit, pour une table surveillée, des statistiques descriptives et des mesures de dérive des données.
- **Data Quality Monitoring** : Fonction de surveillance de la qualité des tables, qui réunit la détection d'anomalies et le profilage.
- **DBU (Databricks Unit)** : Unité normalisée de puissance de calcul, qui sert de base à la facturation de Databricks.
- **Expectation** : Règle de qualité déclarée dans un pipeline et appliquée par le moteur.
- **Lineage (lignage)** : Graphe qui relie les données à leurs sources et à leurs usages. Unity Catalog le capture jusqu'au niveau de la colonne.
- **Marketplace** : Service de Databricks qui distribue des données et d'autres actifs au moyen d'OpenSharing.
- **MCP (Model Context Protocol)** : Protocole qui permet à un agent d'interroger des données, de chercher dans des documents et d'appeler des services externes.
- **Metric view (vue de métriques)** : Objet Unity Catalog qui définit des champs et des mesures une seule fois. L'agrégation est calculée à la requête, au niveau de détail demandé.
- **Pushdown** : Délégation à la source d'une partie de la requête (filtres, agrégats…), pour ne rapatrier que les données utiles.
- **Row filter (filtre de lignes)** : Fonction qui rend vrai ou faux pour chaque ligne et décide ainsi si elle est visible.
- **SecureConnect** : Fonction d'OpenSharing pour partager des données d'un stockage protégé (pare-feu ou point de terminaison privé) sans ouvrir le réseau à chaque destinataire.
- **SKU** : Référence de facturation d'un produit, à laquelle correspond un prix.
- **Tag gouverné** : Tag défini au niveau du compte avec une liste de valeurs autorisées. Les politiques ABAC s'appuient sur ces tags.

# Annexe : les commandes par partie

Chaque bloc reprend les commandes, les requêtes ou le code d'un Lab, sans leurs résultats, dans leur ordre d'apparition dans l'article. Lisez la partie avant de l'exécuter, et avancez pas à pas pour comparer vos résultats à ceux de l'article. Si une commande attend une saisie, les lignes collées à sa suite risquent de ne pas s'exécuter comme prévu.

> [!Note]
> Les commandes de la partie [Nettoyage du module](#nettoyage-du-module) sont volontairement absentes de cette annexe, car elles suppriment des objets. En revanche, les suppressions qui font partie d'un Lab y figurent, avec un avertissement.

## Initialisation du module

Retour à la partie : [Lab : initialisation du module](#lab--initialisation-du-module).

- Droits requis pour modifier les tags du warehouse : utilisateur autorisé à le modifier.
- La création du jeu de données porte sur quatre tables, dont une de 10 millions de lignes : attendez sa fin avant les vérifications.

Les commandes :
```bash
# 1. Définir le tag à poser
TAG_KEY="module"
TAG_VALUE="m04"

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

La requête SQL :
```sql
-- 7. Créer le schéma du module
CREATE SCHEMA IF NOT EXISTS dbxlab.m04 COMMENT 'dbxlab - module m04';
```

Les requêtes SQL :
```sql
-- 8. Créer le jeu de données
-- Table magasins
CREATE OR REPLACE TABLE dbxlab.m04.magasins AS
SELECT CAST(id AS INT) AS magasin_id,
       concat('Ville-', lpad(CAST(id AS STRING), 2, '0')) AS ville,
       element_at(array('IDF', 'Nord', 'Est', 'Ouest', 'Sud'),
                  -- tirage déterministe de la région
                  CAST(pmod(xxhash64(id, 'region'), 5) AS INT) + 1) AS region
FROM range(1, 41);

-- Table produits
CREATE OR REPLACE TABLE dbxlab.m04.produits AS
SELECT CAST(id AS INT) AS produit_id,
       concat('Produit-', lpad(CAST(id AS STRING), 3, '0')) AS libelle,
       element_at(array('Alimentaire', 'Boissons', 'Hygiène', 'Maison',
                        'Jardin', 'Textile', 'Jouets', 'High-tech'),
                  CAST(pmod(xxhash64(id, 'categorie'), 8) AS INT) + 1) AS categorie,
       -- prix de 5.00 à 199.99
       CAST(5 + pmod(xxhash64(id, 'prix'), 19500) / 100 AS DECIMAL(7,2)) AS prix_catalogue
FROM range(1, 501);

-- Table clients
CREATE OR REPLACE TABLE dbxlab.m04.clients AS
SELECT id AS client_id,
       -- 20 % de clients PRO
       IF(pmod(xxhash64(id, 'segment'), 10) < 2, 'PRO', 'PART') AS segment,
       date_add(DATE'2023-01-01', CAST(pmod(xxhash64(id, 'inscription'), 1400) AS INT)) AS date_inscription
FROM range(1, 200001);

-- Table ventes (avec la région du magasin et une adresse fictive du client)
CREATE OR REPLACE TABLE dbxlab.m04.ventes AS
SELECT v.id, v.date_vente, v.client_id, v.produit_id, v.magasin_id, v.qte,
       p.prix_catalogue AS prix_unit, v.taux_remise, v.statut,
       -- région du magasin
       m.region,
       -- adresse fictive
       concat('client', CAST(v.client_id AS STRING), '@example.com') AS email_client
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
  -- 10 millions de lignes
  FROM range(10000000)
) v
JOIN dbxlab.m04.produits p ON v.produit_id = p.produit_id
JOIN dbxlab.m04.magasins m ON v.magasin_id = m.magasin_id;

-- 9. Vérifier le contenu de la table ventes
SELECT COUNT(*) AS n, SUM(qte) AS qte, SUM(qte * prix_unit) AS brut,
       COUNT_IF(statut = 'VALIDEE') AS validees
FROM dbxlab.m04.ventes;

-- 10. Compter les ventes par région
SELECT region, COUNT(*) AS n
FROM dbxlab.m04.ventes
GROUP BY region
ORDER BY region;
```

Les commandes :
```bash
# 11. Créer le dossier local du module et s'y placer
mkdir -p m04 && cd m04

# 12. Créer le dossier du module dans le workspace partagé
databricks workspace mkdirs /Workspace/Shared/dbxlab/m04 -p dbxlab

# 13. Récupérer l'URL et l'identifiant du workspace, puis l'identifiant du compte
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
export DBXLAB_WORKSPACE_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.workspace_id.value')
export DBXLAB_ACCOUNT_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.account_id.value')

# 14. Récupérer l'identifiant du warehouse dbxlab-wh
export DBXLAB_WAREHOUSE_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')
```

## Identités : service principal

Retour à la partie : [Une identité machine et son jeton d'une heure](#une-identité-machine-et-son-jeton-dune-heure).

- Les commandes utilisent les variables `DBXLAB_*` de l'initialisation.
- Le secret est valable 5 jours et le jeton une heure : relancez `reader_token` quand le jeton a expiré.

Les commandes :
```bash
# 1. Créer le service principal dbxlab-m04-reader
# (id : identifiant interne du service principal, applicationId : identifiant de client OAuth)
databricks service-principals create --display-name dbxlab-m04-reader -p dbxlab -o json \
  | jq '{id, applicationId, displayName}'

# 2. Récupérer l'identifiant de client OAuth (applicationId)
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m04-reader'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 3. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_APP_ID}"

# 4. Récupérer l'identifiant interne du service principal (id)
export SP_CLIENT_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m04-reader'" \
  -o json -p dbxlab | jq -r '.[0] | .id')

# 5. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_ID}"

# 6. Créer un secret OAuth valable 5 jours et le récupérer
export SP_CLIENT_SECRET=$(databricks service-principal-secrets-proxy create "$SP_CLIENT_ID" \
  --lifetime "432000s" -o json --profile dbxlab | jq -r '.secret')

# 7. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_SECRET}"

# 8. Préparer les rôles de l'utilisateur courant sur le service principal
# (nécessaires pour lancer un job sous le service principal)
RS="accounts/$DBXLAB_ACCOUNT_ID/servicePrincipals/$SP_CLIENT_APP_ID/ruleSets/default"
ETAG=$(databricks api get "/api/2.0/preview/accounts/access-control/rule-sets?name=$RS&etag=" \
  -p dbxlab | jq -r '.etag')
ME=$(databricks current-user me -p dbxlab | jq -r '.userName')
cat > rs.json <<EOF
{
  "name": "$RS",
  "rule_set": {
    "name": "$RS",
    "etag": "$ETAG",
    "grant_rules": [
      {
        "principals": ["users/$ME"],
        "role": "roles/servicePrincipal.manager"
      },
      {
        "principals": ["users/$ME"],
        "role": "roles/servicePrincipal.user"
      }
    ]
  }
}
EOF

# 9. Appliquer les rôles sur le service principal
databricks api put /api/2.0/preview/accounts/access-control/rule-sets --json @rs.json -p dbxlab

# 10. Démarrer le warehouse (il doit être allumé pour que la mise à jour des droits fonctionne)
databricks warehouses start $DBXLAB_WAREHOUSE_ID -p dbxlab

# 11. Donner au service principal le droit d'utiliser le warehouse
databricks permissions update warehouses "$DBXLAB_WAREHOUSE_ID" -p dbxlab --json \
  '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'

# 12. Arrêter le warehouse
databricks warehouses stop $DBXLAB_WAREHOUSE_ID -p dbxlab

# 13. Définir la fonction qui obtient un jeton M2M d'une heure, gardé dans le shell
reader_token() {
  export SP_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
    -d grant_type=client_credentials -d scope=all-apis | jq -r .access_token)
}

# 14. Définir la fonction qui exécute une requête SQL au nom du lecteur
reader_sql() {
  jq -n --arg wh "$DBXLAB_WAREHOUSE_ID" --arg s "$1" '{warehouse_id: $wh, statement: $s, wait_timeout: "30s"}' \
  | curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
      -H "Content-Type: application/json" -d @- \
  | jq '{state: .status.state, rows: .result.data_array, error: .status.error.message}'
}

# 15. Obtenir un jeton pour le lecteur
reader_token

# 16. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_TOKEN}"

# 17. Exécuter une requête au nom du lecteur (attendu : l'applicationId, pas l'adresse de l'administrateur)
reader_sql "SELECT current_user()"
```

## Identités : groupe de compte

Retour à la partie : [Un groupe de compte par l'API SCIM, sans fournisseur d'identité](#un-groupe-de-compte-par-lapi-scim-sans-fournisseur-didentité).

- Les commandes utilisent le profil du compte (`dbxlab-account`), ainsi que les variables `SP_CLIENT_ID` et `DBXLAB_WORKSPACE_ID`.

Les commandes :
```bash
# 18. Créer le groupe de compte dbxlab-m04-analystes
databricks account groups create --display-name dbxlab-m04-analystes -p dbxlab-account -o json | jq '{id, displayName}'

# 19. Récupérer l'identifiant du groupe
GROUP_ID=$(databricks account groups list --filter 'displayName eq "dbxlab-m04-analystes"' -p dbxlab-account -o json | jq -r '.[0].id')

# 20. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#GROUP_ID}"

# 21. Créer le fichier add-member.json, qui ajoute le service principal au groupe
cat > add-member.json <<EOF
{"schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
 "Operations": [{"op": "add", "path": "members", "value": [{"value": "$SP_CLIENT_ID"}]}]}
EOF

# 22. Ajouter le service principal au groupe
databricks account groups patch "$GROUP_ID" --json @add-member.json -p dbxlab-account

# 23. Affecter le groupe au workspace
databricks account workspace-assignment update "$DBXLAB_WORKSPACE_ID" "$GROUP_ID" \
  --json '{"permissions": ["USER"]}' -p dbxlab-account

# 24. Relire le groupe et ses membres
databricks account groups get "$GROUP_ID" -p dbxlab-account -o json | jq '{displayName, members}'
```

## Droits : la table

Retour à la partie : [Le droit sur la table ne suffit pas](#le-droit-sur-la-table-ne-suffit-pas).

- La commande n°26 est refusée volontairement.
- Le Lab alterne entre le warehouse et le poste : exécutez les blocs un par un, dans l'ordre.
- Les commandes `reader_token` et `reader_sql` sont les fonctions définies au Lab "Une identité machine et son jeton d'une heure", dans le même shell.

La requête SQL :
```sql
-- 25. Donner au groupe le droit de lire la table magasins, et seulement ce droit
GRANT SELECT ON TABLE dbxlab.m04.magasins TO `dbxlab-m04-analystes`;
```

La commande :
```bash
# 26. Lire la table au nom du lecteur (attendu : un refus, faute de USE sur le catalogue et le schéma)
reader_sql "SELECT count(*) FROM dbxlab.m04.magasins"
```

Les requêtes SQL :
```sql
-- 27. Donner au groupe le droit USE CATALOG sur le catalogue
GRANT USE CATALOG ON CATALOG dbxlab TO `dbxlab-m04-analystes`;

-- 28. Donner au groupe le droit USE SCHEMA sur le schéma
GRANT USE SCHEMA ON SCHEMA dbxlab.m04 TO `dbxlab-m04-analystes`;

-- 29. Lister les droits du groupe, du catalogue à la table
SELECT
  'CATALOG' AS niveau_objet,
  catalog_name AS objet,
  privilege_type
FROM dbxlab.information_schema.catalog_privileges
WHERE grantee = 'dbxlab-m04-analystes'
UNION ALL
SELECT
  'SCHEMA' AS niveau_objet,
  CONCAT(catalog_name, '.', schema_name) AS objet,
  privilege_type
FROM dbxlab.information_schema.schema_privileges
WHERE grantee = 'dbxlab-m04-analystes'
UNION ALL
SELECT
  'TABLE' AS niveau_objet,
  CONCAT(table_catalog, '.', table_schema, '.', table_name) AS objet,
  privilege_type
FROM dbxlab.information_schema.table_privileges
WHERE grantee = 'dbxlab-m04-analystes'
ORDER BY niveau_objet, objet;
```

La commande :
```bash
# 30. Relire la table au nom du lecteur (attendu : 40)
reader_sql "SELECT count(*) FROM dbxlab.m04.magasins"
```

## Droits : le schéma

Retour à la partie : [Un droit sur le schéma couvre les tables à venir](#un-droit-sur-le-schéma-couvre-les-tables-à-venir).

- Le droit accordé sur le schéma reste en place pour la suite du module.
- Le Lab alterne entre le warehouse et le poste : exécutez les blocs un par un, dans l'ordre.

Les requêtes SQL :
```sql
-- 31. Retirer au groupe le droit de lire la table magasins
REVOKE SELECT ON TABLE dbxlab.m04.magasins FROM `dbxlab-m04-analystes`;

-- 32. Donner au groupe le droit de lire le schéma m04
GRANT SELECT ON SCHEMA dbxlab.m04 TO `dbxlab-m04-analystes`;

-- 33. Créer la table magasins_nord après le GRANT
CREATE TABLE dbxlab.m04.magasins_nord AS
SELECT * FROM dbxlab.m04.magasins WHERE region = 'Nord';

-- 34. Lister les droits sur la nouvelle table
SHOW GRANTS ON TABLE dbxlab.m04.magasins_nord;
```

La commande :
```bash
# 35. Lire la nouvelle table au nom du lecteur (attendu : une lecture sans nouveau GRANT)
reader_sql "SELECT count(*) FROM dbxlab.m04.magasins_nord"
```

## Volumes : déposer et lire

Retour à la partie : [Déposer, lister, lire un fichier de volume](#déposer-lister-lire-un-fichier-de-volume).

- Les commandes Bash créent et copient le fichier depuis le poste. Les requêtes s'exécutent ensuite sur le warehouse.

La requête SQL :
```sql
-- 36. Créer le volume managé landing dans le schéma m04
CREATE VOLUME IF NOT EXISTS dbxlab.m04.landing COMMENT 'dbxlab - module m04 (files)';
```

Les commandes :
```bash
# 37. Créer le fichier retours.csv (un en-tête et 3 lignes)
printf 'vente_id,motif\n12,taille\n57,defaut\n91,retard\n' > retours.csv

# 38. Copier le fichier retours.csv dans le volume landing
databricks fs cp retours.csv dbfs:/Volumes/dbxlab/m04/landing/retours.csv -p dbxlab
```

Les requêtes SQL :
```sql
-- 39. Lister le contenu du volume landing
LIST '/Volumes/dbxlab/m04/landing';

-- 40. Lire le fichier retours.csv depuis le volume landing
SELECT * FROM read_files('/Volumes/dbxlab/m04/landing/retours.csv', format => 'csv', header => true);
```

## Volumes : UDF

Retour à la partie : [Une UDF Unity Catalog ne lit pas un volume](#une-udf-unity-catalog-ne-lit-pas-un-volume).

- L'échec de l'appel de l'UDF (requête n°42) est attendu.

Les requêtes SQL :
```sql
-- 41. Créer une UDF Python qui renvoie les 20 premiers caractères du fichier passé en paramètre
CREATE OR REPLACE FUNCTION dbxlab.m04.head_of(p STRING) RETURNS STRING
LANGUAGE PYTHON AS $$ return open(p).read()[:20] $$;

-- 42. Appeler l'UDF sur le fichier retours.csv du volume landing (attendu : un échec)
SELECT dbxlab.m04.head_of('/Volumes/dbxlab/m04/landing/retours.csv');
```

## Identités : job

Retour à la partie : [Un job qui tourne sous le service principal](#un-job-qui-tourne-sous-le-service-principal).

- Le choix du "Run as" demande le rôle `servicePrincipal.user`, reçu au premier Lab de la partie.

Les commandes :
```bash
# 43. Créer le notebook whoami.py
cat > whoami.py <<'EOF'
# Databricks notebook source
dbutils.notebook.exit(spark.sql("SELECT current_user()").first()[0])
EOF

# 44. Importer le notebook dans le workspace partagé
databricks workspace import /Workspace/Shared/dbxlab/m04/whoami --file whoami.py --format SOURCE --language PYTHON -p dbxlab

# 45. Créer le job qui exécute le notebook sous le service principal
JOB_ID=$(databricks jobs create -p dbxlab -o json --json '{
  "name": "dbxlab-m04-whoami",
  "tags": {"project": "dbxlab", "module": "m04"},
  "tasks": [{"task_key": "whoami", "notebook_task": {"notebook_path": "/Workspace/Shared/dbxlab/m04/whoami"}}],
  "run_as": {"service_principal_name": "'"$SP_CLIENT_APP_ID"'"}}' | jq -r '.job_id')

# 46. Lancer le job, attendre la fin et récupérer l'identifiant de l'exécution de la tâche
TASK_RUN_ID=$(databricks jobs run-now $JOB_ID -p dbxlab -o json | jq -r '.tasks[0].run_id')

# 47. Lire la sortie de la tâche
databricks jobs get-run-output $TASK_RUN_ID -p dbxlab -o json \
    | jq '{tasks: .metadata.tasks[0].notebook_task.notebook_path , result: .notebook_output.result, state: .metadata.tasks[0].state.result_state}'
```

## ABAC : masque par tag

Retour à la partie : [Un masque déclenché par le tag](#un-masque-déclenché-par-le-tag).

- Droits requis : `CREATE` sur les tags gouvernés du compte ; `MANAGE` sur le schéma, ou en être propriétaire, et `EXECUTE` sur la fonction de masquage.
- Le Lab alterne entre le warehouse et le poste : exécutez les blocs un par un, dans l'ordre.
- Les commandes `reader_token` et `reader_sql` sont les fonctions définies au Lab "Une identité machine et son jeton d'une heure", dans le même shell.

Les requêtes SQL :
```sql
-- 1. Créer le tag gouverné, au niveau du compte
CREATE GOVERNED TAG dbxlab_m04_pii VALUES ('email');

-- 2. Poser le tag sur la colonne ventes.email_client
SET TAG ON COLUMN dbxlab.m04.ventes.email_client dbxlab_m04_pii = email;

-- 3. Créer la fonction de masquage email_domain (ne garde que le domaine)
CREATE OR REPLACE FUNCTION dbxlab.m04.email_domain(e STRING) RETURNS STRING
RETURN concat('***@', split_part(e, '@', 2));

-- 4. Créer la politique de masquage pour le groupe dbxlab-m04-analystes
CREATE POLICY mask_email ON SCHEMA dbxlab.m04
COLUMN MASK dbxlab.m04.email_domain
TO `dbxlab-m04-analystes`
FOR TABLES MATCH COLUMNS has_tag_value('dbxlab_m04_pii', 'email') AS e ON COLUMN e;

-- 5. Lire la colonne en tant qu'administrateur (attendu : valeurs en clair, l'administrateur est hors de TO)
SELECT email_client FROM dbxlab.m04.ventes LIMIT 3;
```

Les commandes :
```bash
# 6. Rafraîchir le jeton du lecteur
reader_token

# 7. Lire la colonne email_client au nom du lecteur (attendu : valeurs masquées)
reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
```

Les requêtes SQL :
```sql
-- 8. Créer la table clients_contact, avec une colonne courriel
CREATE TABLE dbxlab.m04.clients_contact AS
SELECT client_id, concat('client', CAST(client_id AS STRING), '@example.com') AS courriel
FROM dbxlab.m04.clients LIMIT 1000;

-- 9. Poser le tag sur la colonne courriel de la nouvelle table
SET TAG ON COLUMN dbxlab.m04.clients_contact.courriel dbxlab_m04_pii = email;
```

Les commandes :
```bash
# 10. Rafraîchir le jeton du lecteur
reader_token

# 11. Lire la colonne courriel au nom du lecteur (attendu : valeurs masquées)
reader_sql "SELECT courriel FROM dbxlab.m04.clients_contact LIMIT 3"
```

## ABAC : row filter par tag

Retour à la partie : [Un row filter par tag, puis la limite d'un seul filtre](#un-row-filter-par-tag-puis-la-limite-dun-seul-filtre).

- L'erreur de la commande n°21 est attendue.
- La requête n°22 supprime la politique `nord_only`, créée par ce Lab : lancez-la après avoir relevé l'erreur.
- Le Lab alterne entre le warehouse et le poste : exécutez les blocs un par un, dans l'ordre.

Les requêtes SQL :
```sql
-- 12. Créer le tag gouverné dbxlab_m04_geo
CREATE GOVERNED TAG dbxlab_m04_geo VALUES ('region');

-- 13. Poser le tag sur la colonne region de la table ventes
SET TAG ON COLUMN dbxlab.m04.ventes.region dbxlab_m04_geo = region;

-- 14. Créer la fonction de filtre qui ne garde que la région IDF
CREATE OR REPLACE FUNCTION dbxlab.m04.region_idf(r STRING) RETURNS BOOLEAN RETURN r = 'IDF';

-- 15. Créer la politique qui applique ce filtre aux colonnes taguées, pour le groupe dbxlab-m04-analystes
CREATE POLICY idf_only ON SCHEMA dbxlab.m04
ROW FILTER dbxlab.m04.region_idf
TO `dbxlab-m04-analystes`
FOR TABLES MATCH COLUMNS has_tag_value('dbxlab_m04_geo', 'region') AS r USING COLUMNS (r);
```

Les commandes :
```bash
# 16. Rafraîchir le jeton du lecteur
reader_token

# 17. Compter les ventes par région au nom du lecteur (attendu : IDF seulement)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
```

Les requêtes SQL :
```sql
-- 18. Créer une seconde fonction de filtre, qui ne garde que la région Nord
CREATE OR REPLACE FUNCTION dbxlab.m04.region_nord(r STRING) RETURNS BOOLEAN RETURN r = 'Nord';

-- 19. Créer une seconde politique sur les mêmes colonnes taguées, pour le même groupe
CREATE POLICY nord_only ON SCHEMA dbxlab.m04
ROW FILTER dbxlab.m04.region_nord
TO `dbxlab-m04-analystes`
FOR TABLES MATCH COLUMNS has_tag_value('dbxlab_m04_geo', 'region') AS r USING COLUMNS (r);
```

Les commandes :
```bash
# 20. Rafraîchir le jeton du lecteur
reader_token

# 21. Relancer la même requête au nom du lecteur (attendu : une erreur, deux filtres)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
```

La requête SQL :
```sql
-- 22. Supprimer la politique nord_only (retour à un seul filtre, sur IDF)
DROP POLICY nord_only ON SCHEMA dbxlab.m04;
```

## ABAC : liste de valeurs

Retour à la partie : [La liste de valeurs s'impose, sauf au passé](#la-liste-de-valeurs-simpose-sauf-au-passé).

- Un refus est attendu : exécutez les requêtes une par une, car une exécution groupée peut s'arrêter à la première erreur.

Les requêtes SQL :
```sql
-- 23. Poser un tag ordinaire dbxlab_m04_owner sur la table magasins
SET TAG ON TABLE dbxlab.m04.magasins dbxlab_m04_owner = marketing;

-- 24. Créer un tag gouverné de même nom, limité à deux valeurs
CREATE GOVERNED TAG dbxlab_m04_owner VALUES ('finance', 'sales');

-- 25. Poser le tag gouverné sur la table produits, avec une valeur de la liste
SET TAG ON TABLE dbxlab.m04.produits dbxlab_m04_owner = finance;

-- 26. Poser le tag gouverné sur la table clients, avec une valeur hors liste (attendu : un refus)
SET TAG ON TABLE dbxlab.m04.clients dbxlab_m04_owner = hr;
```

La requête SQL :
```sql
-- 27. Lister les tables du schéma qui portent le tag dbxlab_m04_owner
SELECT table_name, tag_name, tag_value
FROM dbxlab.information_schema.table_tags
WHERE schema_name = 'm04' AND tag_name = 'dbxlab_m04_owner';
```

## ABAC : filtre manuel et politique

Retour à la partie : [La même règle, par politique puis à la main](#la-même-règle-par-politique-puis-à-la-main).

- L'erreur de la commande n°40 est attendue.
- Le Lab alterne entre le warehouse et le poste : exécutez les blocs un par un, dans l'ordre.

Les requêtes SQL :
```sql
-- 28. Créer la table ventes_2026 à partir de ventes
CREATE TABLE dbxlab.m04.ventes_2026 AS
SELECT * FROM dbxlab.m04.ventes WHERE date_vente >= DATE'2026-01-01';

-- 29. Lister les tags de colonne de ventes et de ventes_2026 (la nouvelle table a-t-elle hérité des tags ?)
SELECT table_name, tag_name, tag_value
FROM dbxlab.information_schema.column_tags
WHERE schema_name = 'm04' and table_name in ('ventes','ventes_2026');
```

La requête SQL :
```sql
-- 30. Poser le tag dbxlab_m04_geo sur la colonne region de ventes_2026 (la politique du schéma la couvre, sans nouvelle politique)
SET TAG ON COLUMN dbxlab.m04.ventes_2026.region dbxlab_m04_geo = region;
```

Les commandes :
```bash
# 31. Rafraîchir le jeton du lecteur
reader_token

# 32. Compter les ventes de ventes_2026 par région au nom du lecteur (attendu : IDF seulement)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes_2026 GROUP BY region"
```

Les requêtes SQL :
```sql
-- 33. Poser un row filter manuel (sans ABAC) avec la fonction region_idf, celle de la politique idf_only
ALTER TABLE dbxlab.m04.ventes SET ROW FILTER dbxlab.m04.region_idf ON (region);

-- 34. Compter les ventes par région en tant qu'administrateur (le filtre manuel s'applique-t-il au propriétaire ?)
SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region;
```

Les commandes :
```bash
# 35. Rafraîchir le jeton du lecteur
reader_token

# 36. Compter les ventes par région au nom du lecteur (attendu : IDF seulement, sans erreur)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
```

Les requêtes SQL :
```sql
-- 37. Remplacer le row filter manuel par la fonction region_nord, différente de celle de la politique
ALTER TABLE dbxlab.m04.ventes SET ROW FILTER dbxlab.m04.region_nord ON (region);

-- 38. Compter les ventes par région en tant qu'administrateur
SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region;
```

Les commandes :
```bash
# 39. Rafraîchir le jeton du lecteur
reader_token

# 40. Compter les ventes par région au nom du lecteur (attendu : une erreur, deux filtres différents)
reader_sql "SELECT region, count(*) FROM dbxlab.m04.ventes GROUP BY region"
```

## ABAC : refus du filtre manuel

Retour à la partie : [Ce que le filtre manuel interdit](#ce-que-le-filtre-manuel-interdit).

- Les requêtes n°41, n°42 et n°44 sont refusées volontairement : exécutez les requêtes une par une.
- La requête n°45 retire le row filter manuel. Les requêtes n°49 et n°50 retirent la table `ventes` du partage et suppriment le shallow clone créé par le Lab.
- Le partage créé ici sert de nouveau dans les Labs OpenSharing.

Les requêtes SQL :
```sql
-- 41. Lire la table ventes dans sa version 0 (attendu : un refus)
SELECT count(*) FROM dbxlab.m04.ventes VERSION AS OF 0;

-- 42. Créer un shallow clone de la table ventes (attendu : un refus)
CREATE TABLE dbxlab.m04.ventes_clone SHALLOW CLONE dbxlab.m04.ventes;

-- 43. Créer le partage dbxlab_m04_share
CREATE SHARE IF NOT EXISTS dbxlab_m04_share COMMENT 'dbxlab - module m04';

-- 44. Ajouter la table ventes au partage (attendu : un refus)
ALTER SHARE dbxlab_m04_share ADD TABLE dbxlab.m04.ventes;
```

Les requêtes SQL :
```sql
-- 45. Retirer le row filter manuel de la table ventes (seules les politiques ABAC restent)
ALTER TABLE dbxlab.m04.ventes DROP ROW FILTER;

-- 46. Lire la table ventes dans sa version 0 (attendu : un succès, time travel en Beta sous ABAC)
SELECT count(*) FROM dbxlab.m04.ventes VERSION AS OF 0;

-- 47. Créer un shallow clone de la table ventes (attendu : un succès, l'administrateur est hors de TO)
CREATE TABLE dbxlab.m04.ventes_clone SHALLOW CLONE dbxlab.m04.ventes;

-- 48. Ajouter la table ventes au partage (attendu : un succès, le propriétaire du partage n'est pas visé)
ALTER SHARE dbxlab_m04_share ADD TABLE dbxlab.m04.ventes;

-- 49. Retirer la table ventes du partage (pour réutiliser le partage plus loin)
ALTER SHARE dbxlab_m04_share REMOVE TABLE dbxlab.m04.ventes;

-- 50. Supprimer le shallow clone
DROP TABLE dbxlab.m04.ventes_clone;
```

## ABAC : tag supprimé

Retour à la partie : [Supprimer un tag cité par une politique casse les requêtes](#supprimer-un-tag-cité-par-une-politique-casse-les-requêtes).

- La requête n°51 supprime le tag gouverné `dbxlab_m04_pii` : les lectures au nom du lecteur échouent alors volontairement.
- La requête n°55 supprime la politique `mask_email`. Après elle, le lecteur lit les adresses en clair.
- Le Lab alterne entre le warehouse et le poste : exécutez les blocs un par un, dans l'ordre.

Les requêtes SQL :
```sql
-- 51. Supprimer le tag gouverné dbxlab_m04_pii, sans supprimer la politique qui le cite
DROP GOVERNED TAG dbxlab_m04_pii;

-- 52. Lire la colonne email_client en tant qu'administrateur
SELECT email_client FROM dbxlab.m04.ventes LIMIT 3;
```

Les commandes :
```bash
# 53. Rafraîchir le jeton du lecteur
reader_token

# 54. Lire la colonne email_client au nom du lecteur (attendu : une erreur)
reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
```

La requête SQL :
```sql
-- 55. Supprimer la politique mask_email
DROP POLICY mask_email ON SCHEMA dbxlab.m04;
```

Les commandes :
```bash
# 56. Rafraîchir le jeton du lecteur
reader_token

# 57. Relire la colonne email_client au nom du lecteur (attendu : un succès, valeurs en clair)
reader_sql "SELECT email_client FROM dbxlab.m04.ventes LIMIT 3"
```

## Metric views : mesure

Retour à la partie : [Une mesure, plusieurs axes](#une-mesure-plusieurs-axes).

Les requêtes SQL :
```sql
-- 1. Créer la metric view orders_mv
CREATE OR REPLACE VIEW dbxlab.m04.orders_mv
WITH METRICS LANGUAGE YAML AS $$
version: 1.1
source: samples.tpch.orders
fields:
  - name: order_month
    expr: DATE_TRUNC('MONTH', o_orderdate)
  - name: order_year
    expr: DATE_TRUNC('YEAR', o_orderdate)
  - name: order_status
    expr: o_orderstatus
measures:
  - name: order_count
    expr: COUNT(1)
  - name: total_revenue
    expr: SUM(o_totalprice)
  - name: avg_order_value
    expr: MEASURE(total_revenue) / MEASURE(order_count)
$$;

-- 2. Lire le chiffre d'affaires par mois, pour les 6 premiers mois
SELECT order_month, MEASURE(total_revenue) AS revenue
FROM dbxlab.m04.orders_mv GROUP BY ALL ORDER BY order_month
LIMIT 6;

-- 3. Lire le chiffre d'affaires par statut de commande
SELECT order_status, MEASURE(total_revenue) AS revenue
FROM dbxlab.m04.orders_mv GROUP BY ALL;
```

## Metric views : ratio

Retour à la partie : [Un ratio juste à toutes les mailles](#un-ratio-juste-à-toutes-les-mailles).

Les requêtes SQL :
```sql
-- 4. Lire le panier moyen par année dans la metric view (le moteur recalcule le ratio pour chaque année)
SELECT order_year, MEASURE(avg_order_value) AS aov_metric_view
FROM dbxlab.m04.orders_mv GROUP BY ALL ORDER BY order_year;

-- 5. Recalculer le panier moyen par année sur la table source (la règle de calcul est écrite en entier)
SELECT
  DATE_TRUNC('YEAR', o_orderdate) AS order_year,
  SUM(o_totalprice) / COUNT(1) AS aov_metric_view
FROM samples.tpch.orders
GROUP BY ALL
ORDER BY order_year;
```

## Fédération : base PostgreSQL

Retour à la partie : [Une vraie base PostgreSQL publique, sans copie](#une-vraie-base-postgresql-publique-sans-copie).

- Remplacez `<hôte>`, `<utilisateur>` et `<mot de passe>` par les valeurs de la page RNAcentral, donnée dans le Lab.

Les requêtes SQL :
```sql
-- 1. Créer la connexion PostgreSQL (valeurs à reprendre de la page RNAcentral)
CREATE CONNECTION dbxlab_m04_rnacentral TYPE postgresql
OPTIONS (host '<hôte>', port '5432', user '<utilisateur>', password '<mot de passe>');

-- 2. Créer le catalogue étranger sur la base pfmegrnargs
CREATE FOREIGN CATALOG dbxlab_m04_rnacentral USING CONNECTION dbxlab_m04_rnacentral
OPTIONS (database 'pfmegrnargs');

-- 3. Lister les schémas de la base
SHOW SCHEMAS IN dbxlab_m04_rnacentral;

-- 4. Lire 10 lignes de la table rnacen.xref, filtrées sur l'espèce humaine (taxid 9606)
SELECT urs, taxid, ac FROM dbxlab_m04_rnacentral.rnacen.xref
WHERE taxid = 9606 LIMIT 10;
```

## Fédération : lecture seule

Retour à la partie : [Lecture seule, et ce qui part vers PostgreSQL](#lecture-seule-et-ce-qui-part-vers-postgresql).

- Un refus est attendu : exécutez les requêtes une par une, car une exécution groupée peut s'arrêter à la première erreur.

Les requêtes SQL :
```sql
-- 5. Insérer une ligne dans la table rnacen.xref (attendu : un refus)
INSERT INTO dbxlab_m04_rnacentral.rnacen.xref (urs, taxid, ac) VALUES ('x', 0, 'x');

-- 6. Afficher le plan d'exécution de la lecture de la table rnacen.xref
EXPLAIN FORMATTED
SELECT urs, taxid, ac FROM dbxlab_m04_rnacentral.rnacen.xref WHERE taxid = 9606 LIMIT 10;
```

## Lineage : capture

Retour à la partie : [Le lineage capturé sans rien déclarer](#le-lineage-capturé-sans-rien-déclarer).

- Attendez entre la requête n°1 et la requête n°2 : dans le Lab, le lineage a mis plus de 5 minutes à apparaître.

Les requêtes SQL :
```sql
-- 1. Créer la table prix_par_categorie à partir de la table produits
CREATE TABLE dbxlab.m04.prix_par_categorie AS
SELECT categorie, AVG(prix_catalogue) AS prix_moyen
FROM dbxlab.m04.produits GROUP BY categorie;

-- 2. Lire le lineage de niveau table dans system.access.table_lineage
SELECT DISTINCT source_table_full_name FROM system.access.table_lineage
WHERE target_table_full_name = 'dbxlab.m04.prix_par_categorie';

-- 3. Lire le lineage de niveau colonne dans system.access.column_lineage
SELECT DISTINCT source_column_name, target_column_name FROM system.access.column_lineage
WHERE target_table_full_name = 'dbxlab.m04.prix_par_categorie';
```

## Lineage : renommage

Retour à la partie : [Renommer coupe le lineage](#renommer-coupe-le-lineage).

- Attendez quelques minutes entre la requête n°4 et la requête n°5.

Les requêtes SQL :
```sql
-- 4. Renommer la table prix_par_categorie en prix_par_categorie_v2
ALTER TABLE dbxlab.m04.prix_par_categorie RENAME TO dbxlab.m04.prix_par_categorie_v2;

-- 5. Lire le lineage sous le nouveau nom (attendu : aucune ligne)
SELECT DISTINCT source_table_full_name FROM system.access.table_lineage
WHERE target_table_full_name = 'dbxlab.m04.prix_par_categorie_v2';

-- 6. Lire le lineage sous l'ancien nom (attendu : les lignes déjà capturées)
SELECT DISTINCT source_table_full_name FROM system.access.table_lineage
WHERE target_table_full_name = 'dbxlab.m04.prix_par_categorie';
```

## Domaines : création

Retour à la partie : [Un domaine, c'est un tag gouverné](#un-domaine-cest-un-tag-gouverné).

- Droits requis : `MANAGE DISCOVER` au niveau du compte, ou `MANAGE DOMAIN` sur le domaine.
- Exécutez la requête n°1 sur le warehouse, puis les commandes sur le poste.

La requête SQL :
```sql
-- 1. Créer le tag gouverné dbxlab_m04_marketing
CREATE GOVERNED TAG dbxlab_m04_marketing VALUES ('dbxlab_m04_marketing');
```

Les commandes :
```bash
# 2. Créer le domaine en brouillon, associé au tag dbxlab_m04_marketing
databricks api post /api/2.0/domains -p dbxlab \
  --json '{"tag_key": "dbxlab_m04_marketing", "draft": true, "subtitle": "dbxlab module m04"}'

# 3. Lire le domaine dans la liste des domaines
databricks api get /api/2.0/domains -p dbxlab | jq '.. | objects | select(.tag_key? == "dbxlab_m04_marketing")'
```

## Domaines : table

Retour à la partie : [Une table entre dans le domaine par son tag](#une-table-entre-dans-le-domaine-par-son-tag).

- Ouvrez ensuite la page du domaine dans Discover, comme le décrit le Lab.

La requête SQL :
```sql
-- 4. Poser le tag dbxlab_m04_marketing sur la table prix_par_categorie_v2
SET TAG ON TABLE dbxlab.m04.prix_par_categorie_v2 dbxlab_m04_marketing = dbxlab_m04_marketing;
```

## Qualité : détection d'anomalies

Retour à la partie : [La détection d'anomalies sur un schéma](#la-détection-danomalies-sur-un-schéma).

- Attendez plusieurs minutes entre la commande n°2 et la requête n°4.
- La commande n°5 supprime le monitor, pour éviter des coûts inutiles : lancez-la une fois le résultat relevé.
- Gardez le même shell : le Lab suivant réutilise la variable `SCHEMA_ID`.

Les commandes :
```bash
# 1. Récupérer l'identifiant du schéma dbxlab.m04
export SCHEMA_ID=$(databricks schemas get dbxlab.m04 -p dbxlab -o json | jq -r .schema_id)

# 2. Créer un monitor de détection d'anomalies sur le schéma dbxlab.m04
databricks data-quality create-monitor --json "{ \"object_type\": \"schema\", \"object_id\": \"$SCHEMA_ID\", \"anomaly_detection_config\": {} }" -p dbxlab

# 3. Lire la configuration du monitor
databricks data-quality get-monitor schema "$SCHEMA_ID" -p dbxlab -o json
```

La requête SQL :
```sql
-- 4. Lire les résultats du monitor pour les tables du schéma dbxlab.m04 (attendu : l'état Training, ou aucune ligne)
SELECT * FROM system.data_quality_monitoring.table_results
WHERE catalog_name = 'dbxlab' AND schema_name = 'm04';
```

La commande :
```bash
# 5. Supprimer le monitor du schéma dbxlab.m04 (pour éviter des coûts inutiles)
databricks data-quality delete-monitor schema "$SCHEMA_ID" -p dbxlab
```

## Qualité : profil de table

Retour à la partie : [Le profil d'une petite table](#le-profil-dune-petite-table).

- Les commandes utilisent la variable `SCHEMA_ID` du Lab précédent.
- Relancez la commande n°9 jusqu'à la fin du rafraîchissement avant la commande n°10 : dans le Lab, il a duré environ 14 minutes.
- La commande n°14 supprime le profil, pour éviter des coûts inutiles : lancez-la une fois les résultats relevés.

Les commandes :
```bash
# 6. Récupérer l'identifiant de la table magasins
export TABLE_ID=$(databricks tables get dbxlab.m04.magasins -p dbxlab -o json | jq -r .table_id)

# 7. Créer le profil snapshot sur la table magasins (sortie dans le schéma dbxlab.m04)
databricks data-quality create-monitor -p dbxlab --json '{
  "object_type": "table",
  "object_id": "'$TABLE_ID'",
  "data_profiling_config": {
      "output_schema_id": "'$SCHEMA_ID'",
      "assets_dir" : "/Workspace/Shared/dbxlab/m04/magasins",
      "snapshot": {}
  }
}' -p dbxlab

# 8. Lancer un rafraîchissement des métriques de la table magasins
REFRESH_ID=$(databricks data-quality create-refresh table "$TABLE_ID" -o json -p dbxlab | jq -r '.refresh_id')

# 9. Lire l'état du rafraîchissement (attendu en fin de calcul : MONITOR_REFRESH_STATE_SUCCESS)
databricks data-quality get-refresh table "$TABLE_ID" "$REFRESH_ID" -o json -p dbxlab | jq '{refresh_id, trigger, state, start_time_ms, end_time_ms, message}'

# 10. Lire la configuration du profil, une fois le rafraîchissement terminé
databricks data-quality get-monitor table "$TABLE_ID" -p dbxlab -o json
```

Les requêtes SQL :
```sql
-- 11. Lister les tables dont le nom commence par magasins
SHOW TABLES IN dbxlab.m04 LIKE 'magasins*';

-- 12. Lire la table magasins_drift_metrics (alimentée par le profil)
SELECT * FROM dbxlab.m04.magasins_drift_metrics LIMIT 10;

-- 13. Lire la table magasins_profile_metrics (alimentée par le profil)
SELECT * FROM dbxlab.m04.magasins_profile_metrics LIMIT 10;
```

La commande :
```bash
# 14. Supprimer le profil de la table magasins (pour éviter des coûts inutiles)
databricks data-quality delete-monitor table "$TABLE_ID" -p dbxlab
```

## OpenSharing : partage externe

Retour à la partie : [OpenSharing](#opensharing).

- La modification du metastore est réservée à son administrateur.
- La commande n°2 garde les valeurs d'origine pour le nettoyage. Ne la relancez pas après la commande n°3 : elle les remplacerait par les nouvelles valeurs.
- Gardez le même shell jusqu'au nettoyage.

Les commandes :
```bash
# 1. Récupérer l'identifiant du metastore du workspace
export METASTORE_ID=$(databricks metastores summary -o json -p dbxlab | jq -r '.metastore_id')

# 2. Garder la portée du partage et la durée de vie des jetons actuelles, pour les remettre au nettoyage
export METASTORE_OLD_DS_SCOPE=$(databricks metastores get "$METASTORE_ID" -o json -p dbxlab | jq -r '.delta_sharing_scope')
export METASTORE_OLD_DS_TOKEN=$(databricks metastores get "$METASTORE_ID" -o json -p dbxlab | jq -r '.delta_sharing_recipient_token_lifetime_in_seconds')

# 3. Autoriser le partage externe et fixer la durée de vie des jetons à 5 jours
databricks metastores update "$METASTORE_ID" \
  --delta-sharing-scope INTERNAL_AND_EXTERNAL \
  --delta-sharing-recipient-token-lifetime-in-seconds 432000 \
  -p dbxlab
```

## OpenSharing : destinataire ouvert

Retour à la partie : [Un destinataire ouvert, lu par le client open source](#un-destinataire-ouvert-lu-par-le-client-open-source).

- Droits requis : `CREATE SHARE` et `CREATE RECIPIENT`.
- Entre les deux blocs, téléchargez le fichier `config.share` par le lien `activation_link`, comme le décrit le Lab. Il ne se télécharge qu'une fois et donne accès au partage à quiconque le détient.
- Lancez la commande n°8 depuis le dossier `~/dbxlab/m04`.

Les requêtes SQL :
```sql
-- 4. Ajouter la table magasins au partage dbxlab_m04_share
ALTER SHARE dbxlab_m04_share ADD TABLE dbxlab.m04.magasins;

-- 5. Créer le destinataire ouvert dbxlab_m04_open
CREATE RECIPIENT dbxlab_m04_open COMMENT 'dbxlab - module m04';

-- 6. Donner au destinataire le droit de lecture sur le partage
GRANT SELECT ON SHARE dbxlab_m04_share TO RECIPIENT dbxlab_m04_open;

-- 7. Lire la description du destinataire, avec son lien d'activation
DESCRIBE RECIPIENT dbxlab_m04_open;
```

La commande :
```bash
# 8. Lire la table magasins partagée avec le client delta-sharing (lancé par uv), à partir du seul fichier config.share
uv run --with delta-sharing python -c "
import importlib.metadata, delta_sharing as ds
p = 'config.share'                                       # fichier d'identifiants, hors du vault
print(importlib.metadata.version('delta-sharing'))       # version du client, pour le constat
print(ds.SharingClient(p).list_all_tables())
print(ds.load_as_pandas(p + '#dbxlab_m04_share.m04.magasins').head())"
```

## OpenSharing : vue partagée

Retour à la partie : [Partager une vue, c'est payer son calcul](#partager-une-vue-cest-payer-son-calcul).

- La table `system.sharing.materialization_history` est en Public Preview : un administrateur du compte doit l'activer.
- Attendez au moins une heure avant les requêtes n°12 et n°13.

Les requêtes SQL :
```sql
-- 9. Créer la vue magasins_sud_v, limitée à la région Sud
CREATE VIEW dbxlab.m04.magasins_sud_v AS
SELECT * FROM dbxlab.m04.magasins WHERE region = 'Sud';

-- 10. Ajouter la vue au partage dbxlab_m04_share
ALTER SHARE dbxlab_m04_share ADD VIEW dbxlab.m04.magasins_sud_v;
```

La commande :
```bash
# 11. Lire la vue magasins_sud_v partagée, à partir du seul fichier config.share
uv run --with delta-sharing python -c "
import delta_sharing as ds
print(ds.load_as_pandas('config.share#dbxlab_m04_share.m04.magasins_sud_v'))"
```

Les requêtes SQL :
```sql
-- 12. Lire les matérialisations créées pour le partage dbxlab_m04_share
SELECT recipient_name, share_name, table_name, created_at
FROM system.sharing.materialization_history
WHERE share_name = 'dbxlab_m04_share';

-- 13. Lire la consommation facturée au produit DATA_SHARING sur les 5 derniers jours
SELECT usage_date, sku_name, SUM(usage_quantity) AS qty , min(usage_start_time) as min_usage_st, max(usage_end_time) as max_usage_st
FROM system.billing.usage
WHERE billing_origin_product = 'DATA_SHARING' AND usage_date >= current_date() - 5
GROUP BY ALL;
```

## Marketplace : annonces

Retour à la partie : [Ce que propose la place de marché, en ligne de commande](#ce-que-propose-la-place-de-marché-en-ligne-de-commande).

Les commandes :
```bash
# 1. Lister les annonces gratuites de la Marketplace (5 premières : identifiant, nom, types d'actifs)
databricks consumer-listings list --is-free --page-size 20 -p dbxlab -o json \
  | jq -r '.[0:5][] | {
      id: .id,
      name: .summary.name,
      assets: [.detail.assets[]? // empty]
    }'

# 2. Rechercher les annonces gratuites qui répondent au mot-clé MCP (5 premières)
databricks consumer-listings search "MCP" --is-free -p dbxlab -o json | jq '.[0:5][] | {
      id: .id,
      name: .summary.name,
      assets: [.detail.assets[]? // empty]
    }'
```
