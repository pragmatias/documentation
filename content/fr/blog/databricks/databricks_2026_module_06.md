---
Categories : ["Databricks"]
Tags : ["Databricks"]
series : ["Databricks 2026"]
series_order : 7
title : "Databricks 2026 : l'essentiel - Module n°06 - IA et MLOps"
date : 2027-01-17
draft : false
toc: true
---

Nous allons faire le point sur les évolutions de l'IA, des agents et du MLOps de la plateforme [Databricks](https://www.databricks.com/) à la fin de 2026. Le module couvre le traitement multimodal et l'extraction en SQL, la gouvernance de l'IA, l'orchestration d'agents, ainsi que le MLOps avec MLflow 3, le Feature Store et les juges LLM.

<!--more-->
Ce module n°06 s'appuie sur un workspace Premium sur AWS et propose des Labs à reproduire en autonomie.

_Note n°1 : Certains termes techniques resteront en anglais pour faciliter la compréhension._
_Note n°2 : Les articles ne visent pas l'exhaustivité, ils se concentrent sur ce que je trouve le plus intéressant._
_Note n°3 : Les informations se basent sur l'état de la plateforme Databricks à la fin du mois de novembre 2026._

# Introduction

Quatre noms ont changé, sans que les fonctions changent ([table des renommages](https://docs.databricks.com/aws/en/resources/product-name-changes)) :
- Mosaic AI Model Serving est devenu Model Serving
- Vector Search, aussi appelé Mosaic AI Vector Search ou Databricks Vector Search, est devenu Databricks AI Search
- AI Gateway, Unity AI Gateway et Mosaic AI Gateway sont devenus Unity Gateway
- Multi-Agent Supervisor est devenu Supervisor Agent.


Le fil du module tient en une phrase : disponible ne veut pas dire durable. À fin novembre 2026 :
- Knowledge Assistant et Supervisor Agent, pourtant GA, sont passés en legacy ([notes de version d'octobre 2026](https://docs.databricks.com/aws/en/release-notes/product/2026/october))
- la documentation d'Agent Bricks est recentrée sur les agents écrits en code. Elle classe en legacy `AgentServer` de MLflow, `LongRunningAgentServer` et les agents déployés sur Model Serving

> [!Warning]
> Un statut GA dit qu'une fonction est supportée aujourd'hui. Il ne dit rien de sa place dans la feuille de route de l'année suivante. Chaque brique de ce module se lit avec cette réserve.

> [!Note]
> Pour limiter le coût, les Labs laissent de côté :
> - les GPU. Le paquet `serverless_gpu` est d'ailleurs déprécié au profit de l'AI Runtime SDK, et l'environnement GPU 6 est le dernier à l'inclure
> - les endpoints AI Search, que nous supposons facturés tant qu'ils existent : le module n'a pas relevé leur tarif
> - les online stores Lakebase
> - le déploiement d'un agent. La reprise après panne de DurableAgentServer reste donc une affirmation de la documentation

Le module suit le plan suivant :
- [**Traitement multimodal et extraction**](#traitement-multimodal-et-extraction--ai-functions-ai-search) : AI Functions et AI Search
- [**Gouvernance de l'IA**](#gouvernance-de-lia--model-serving-foundation-model-apis-unity-gateway-mcp) : Model Serving, Foundation Model APIs, Unity Gateway et MCP
- [**Orchestration d'agents**](#orchestration-dagents--agent-bricks-durableagentserver-databricks-sandbox-omnigent) : Agent Bricks, DurableAgentServer, Databricks Sandbox et Omnigent
- [**MLOps**](#mlops--mlflow-3-feature-store-juges-llm) : MLflow 3, Feature Store et juges LLM

En fin d'article, une [annexe](#annexe--les-commandes-par-partie) regroupe les commandes, les requêtes et le code des Labs, pour les copier plus facilement.

L'essentiel du module (statuts à fin novembre 2026, exemples exécutés en novembre 2026) :
- `ai_extract`, `ai_classify` et `ai_query` sont GA ([notes de version de juin 2026](https://docs.databricks.com/aws/en/release-notes/product/2026/june)). Une requête SQL classe un texte ou lit un PDF, sous les droits Unity Catalog.
- Unity Gateway est GA, mais ses service policies (les garde-fous) restent en Beta ([notes de version d'août 2026](https://docs.databricks.com/aws/en/release-notes/product/2026/august)). Un service de modèle y est un objet Unity Catalog, et ses limites de débit renvoient une erreur 429.
- Knowledge Assistant et Supervisor Agent sont legacy : la plateforme d'agents s'est recentrée sur le code.
- DurableAgentServer rend une invocation idempotente par son `id`. En local, son état vit en mémoire et disparaît avec le processus.
- Databricks Sandbox, en Beta et gratuit pour l'instant, donne à un agent une machine de 4 vCPU et 8 Go. Elle agit avec les droits de l'utilisateur qui l'a créée, et sa sortie réseau n'est pas restreinte ([documentation de Databricks Sandbox](https://docs.databricks.com/aws/en/compute/serverless/sandbox)).
- Les traces MLflow stockées dans Unity Catalog occupent quatre tables, où `ALL PRIVILEGES` ne suffit pas : il faut accorder `SELECT` et `MODIFY` explicitement.
- Un juge LLM est un modèle, avec ses biais : un Lab le confronte à dix réponses dont la justesse est connue.

# Lab : initialisation du module

## Le SQL warehouse du parcours

_Droits requis : utilisateur autorisé à modifier le warehouse._

Le module reprend le warehouse `dbxlab-wh`. Seul son tag `module` change : il devient `m06`, pour que la consommation du warehouse soit imputée à ce module. 
Le tag `project` est conservé.

Les commandes :
```bash
# 1. Définir le tag à poser
TAG_KEY="module"
TAG_VALUE="m06"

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

## Les dossiers et les variables du module

Les variables suivantes servent aux Labs suivants :
- `DBXLAB_WORKSPACE_URL`, pour les appels du lecteur aux API REST et pour le client MCP
- `DBXLAB_ACCOUNT_ID`, pour donner des droits sur le service principal
- `DBXLAB_WAREHOUSE_ID`, pour désigner le warehouse dans les requêtes du lecteur et pour l'écriture des traces MLflow.

Les commandes :
```bash
# 7. Créer le dossier local du module et s'y placer
mkdir -p m06 && cd m06

# 8. Créer le dossier du module dans le workspace partagé
databricks workspace mkdirs /Workspace/Shared/dbxlab/m06 -p dbxlab

# 9. Récupérer l'URL du workspace et l'identifiant du compte
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
export DBXLAB_ACCOUNT_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.account_id.value')

# 10. Récupérer l'identifiant du warehouse dbxlab-wh
export DBXLAB_WAREHOUSE_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')
```

## Le schéma et le volume du module

Le module crée le schéma `dbxlab.m06`, et le volume `docs` qui recevra le PDF lu par `ai_parse_document`.

Les requêtes SQL :
```sql
-- 11. Créer le schéma du module
CREATE SCHEMA IF NOT EXISTS dbxlab.m06 COMMENT 'dbxlab - module m06';

-- 12. Créer le volume des documents
CREATE VOLUME IF NOT EXISTS dbxlab.m06.docs COMMENT 'PDF for ai_parse_document';
```

## Le lecteur du module

Le lecteur est le service principal `dbxlab-m06-sp`. Il reçoit un secret OAuth valable 5 jours et le droit `CAN_USE` sur `dbxlab-wh`. 
L'administrateur se donne aussi, sur ce service principal, les rôles Manager et User. 

Deux fonctions shell servent à vérifier son accès :
- `reader_token` obtient un jeton d'une heure pour le lecteur
- `reader_sql` lance une requête au nom du lecteur et n'affiche que l'état, les lignes et l'erreur

Le jeton n'est valable qu'une heure : il faut relancer `reader_token` quand un appel de `reader_sql` est refusé pour jeton expiré.

La création du service principal :
```bash
# 13. Créer le service principal dbxlab-m06-sp
# (id : identifiant interne du service principal, applicationId : identifiant de client OAuth)
databricks service-principals create --display-name dbxlab-m06-sp -p dbxlab -o json \
  | jq '{id, applicationId, displayName}'
```

Résultat de la commande n°13 :
```console
$ databricks service-principals create --display-name dbxlab-m06-sp -p dbxlab -o json \
>   | jq '{id, applicationId, displayName}'
{
  "id": "71397046394497",
  "applicationId": "b04ee895-98e0-41be-ac2c-7e2af2fb692e",
  "displayName": "dbxlab-m06-sp"
}
```

La récupération et la vérification de l'`applicationId` :
```bash
# 14. Récupérer l'identifiant de client OAuth (applicationId)
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m06-sp'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 15. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_APP_ID}"
```

Résultat de la commande n°15 :
```console
$ echo "length: ${#SP_CLIENT_APP_ID}"
length: 36
```

La récupération et la vérification de l'identifiant interne :
```bash
# 16. Récupérer l'identifiant interne du service principal (id)
export SP_CLIENT_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m06-sp'" \
  -o json -p dbxlab | jq -r '.[0] | .id')

# 17. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_ID}"
```

Résultat de la commande n°17 :
```console
$ echo "length: ${#SP_CLIENT_ID}"
length: 14
```

La création du secret, gardé dans `SP_CLIENT_SECRET`, puis sa vérification :
```bash
# 18. Créer un secret OAuth valable 5 jours et le récupérer
export SP_CLIENT_SECRET=$(databricks service-principal-secrets-proxy create "$SP_CLIENT_ID" \
  --lifetime "432000s" -o json --profile dbxlab | jq -r '.secret')

# 19. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_SECRET}"
```

Résultat de la commande n°19 :
```console
$ echo "length: ${#SP_CLIENT_SECRET}"
length: 36
```

La préparation des rôles de l'utilisateur courant, puis leur application :
```bash
# 20. Préparer les rôles de l'utilisateur courant sur le service principal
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

# 21. Appliquer les rôles sur le service principal
databricks api put /api/2.0/preview/accounts/access-control/rule-sets --json @rs.json -p dbxlab
```

Résultat de la commande n°21 :
```console
$ databricks api put /api/2.0/preview/accounts/access-control/rule-sets --json @rs.json -p dbxlab
{
  "name": "accounts/f0000000-xxxx-xxxx-xxxx-000000000000/servicePrincipals/b04ee895-98e0-41be-ac2c-7e2af2fb692e/ruleSets/default",
  "etag": "1795787817599000",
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
# 22. Démarrer le warehouse (il doit être allumé pour que la mise à jour des droits fonctionne)
databricks warehouses start $DBXLAB_WAREHOUSE_ID -p dbxlab

# 23. Donner au service principal le droit d'utiliser le warehouse
databricks permissions update warehouses "$DBXLAB_WAREHOUSE_ID" -p dbxlab --json \
  '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'
```

Résultat de la commande n°23 :
```console
$ databricks permissions update warehouses "$DBXLAB_WAREHOUSE_ID" -p dbxlab --json \
>   '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'
{
  "access_control_list": [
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
          "inherited": false,
          "permission_level": "CAN_USE"
        }
      ],
      "display_name": "dbxlab-m06-sp",
      "service_principal_name": "b04ee895-98e0-41be-ac2c-7e2af2fb692e"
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

L'arrêt du warehouse, la définition des deux fonctions et la première requête du lecteur :
```bash
# 24. Arrêter le warehouse
databricks warehouses stop $DBXLAB_WAREHOUSE_ID -p dbxlab

# 25. Définir la fonction qui obtient un jeton M2M d'une heure, gardé dans le shell
reader_token() {
  export SP_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
    -d grant_type=client_credentials -d scope=all-apis | jq -r .access_token)
}

# 26. Définir la fonction qui exécute une requête SQL au nom du lecteur
reader_sql() {
  jq -n --arg wh "$DBXLAB_WAREHOUSE_ID" --arg s "$1" '{warehouse_id: $wh, statement: $s, wait_timeout: "30s"}' \
  | curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
      -H "Content-Type: application/json" -d @- \
  | jq '{state: .status.state, rows: .result.data_array, error: .status.error.message}'
}

# 27. Obtenir un jeton, puis exécuter une requête au nom du lecteur (attendu : l'applicationId, pas l'adresse de l'administrateur)
reader_token && reader_sql "SELECT current_user()"
```

Résultat de la commande n°27 :
```console
$ reader_token && reader_sql "SELECT current_user()"
{
  "state": "SUCCEEDED",
  "rows": [
    [
      "b04ee895-98e0-41be-ac2c-7e2af2fb692e"
    ]
  ],
  "error": null
}
```


# Traitement multimodal et extraction : AI Functions, AI Search

## Présentation

**Une AI Function est une fonction SQL qui appelle un modèle.** Le modèle n'est pas un service à brancher : il s'invoque dans un `SELECT`, ligne par ligne, et le résultat devient une colonne.

Le tableau suivant donne le statut d'une partie des évolutions de l'année à fin novembre 2026 :

| Fonction                                                          | Statut à fin novembre 2026 |
| ----------------------------------------------------------------- | -------------------------- |
| `ai_extract`, `ai_classify`, `ai_query`                           | GA                         |
| mode précision d'`ai_extract`                                     | GA                         |
| API REST des AI Functions                                         | GA                         |
| permissions Unity Catalog des AI Functions                        | GA                         |
| `ai_search`                                                       | Beta                       |
| `ai_transcribe`                                                   | Beta                       |
| API asynchrone des AI Functions (lots de requêtes dans un volume) | Beta                       |
| tâches AI Function dans les jobs                                  | Beta                       |

**Trois fonctions portent l'essentiel des usages** :
- `ai_classify` range un texte dans une liste d'étiquettes, une seule ou plusieurs
- `ai_parse_document` lit un document binaire (PDF, image, document Word ou PowerPoint) et en rend la structure. Il extrait aussi les données des graphiques, en JSON
- `ai_query` envoie un prompt libre à un modèle hébergé. Il sert de porte générale quand aucune fonction spécialisée ne convient.

**AI Search est la recherche vectorielle renommée.** :
- Vector Search est devenu [AI Search](https://docs.databricks.com/aws/en/ai-search/ai-search). 
- Un index dédié à la recherche plein texte se crée désormais sans vecteurs ni embeddings, sur un endpoint optimisé pour le stockage (cette option est en Beta). 
- AI Search sert de mémoire documentaire à un agent : on y range des passages, et l'agent y cherche ceux qui répondent à une question.

**Cas d'usage** : Un service achats reçoit des factures fournisseurs en PDF, déposées dans un volume. `ai_parse_document` les lit, puis `ai_extract` ou `ai_query` en tire le fournisseur, la date et le montant dans une table. Le tout reste en SQL, gouverné par Unity Catalog, avec le lineage de la table produite.
- **Avantages** : aucune chaîne OCR à maintenir, les droits et le lineage de Unity Catalog, et une requête que l'équipe data sait relire.
- **Inconvénients** : des régions limitées, 500 pages et 100 Mo par document, et un modèle d'analyse non remplaçable. Le coût est difficile à prévoir sur un gros volume. Le taux d'erreur d'extraction reste à mesurer soi-même, sur un échantillon vérifié à la main, avant de brancher la table sur la comptabilité.

## Points d'attention

**Chaque fonction a ses bornes, et elles se lisent sur sa page** :
- `ai_classify` exige 2 à 500 étiquettes uniques et le Runtime 15.4 LTS ou plus. Elle n'est disponible ni sur Databricks SQL Classic ni dans toutes les régions ([page d'`ai_classify`](https://docs.databricks.com/aws/en/sql/language-manual/functions/ai_classify)).
- `ai_parse_document` exige le Runtime 17.3 ou plus et limite chaque document à 500 pages et 100 Mo. Elle n'existe que dans certaines régions, et ses coûts apparaissent sous le produit `AI_FUNCTIONS` ([page d'`ai_parse_document`](https://docs.databricks.com/aws/en/sql/language-manual/functions/ai_parse_document)).
- Attention : les notes de version de novembre 2026 annoncent qu'à partir du 1er février 2027, les appels SQL aux AI Functions qui demandent le Runtime 15.4 LTS demanderont le Runtime 17.3 LTS ou plus. 

**Le coût suit le volume de données** :
- Une requête sur dix lignes fait dix appels au modèle, la même sur dix millions de lignes en fait dix millions. 
- Avant de lancer une AI Function sur une table entière, essayez-la sur un échantillon, puis lisez sa consommation dans `system.billing.usage`. 
- Le warehouse qui exécute la requête ne plafonne pas cette dépense.

**Un modèle non remplaçable est un choix qu'on vous fait** :
- Pour `ai_parse_document`, vous ne choisissez ni le modèle ni sa version, et la documentation prévient : "Databricks may change the models and update the documentation". 
- Le jour où le résultat change, rien ne vous le signale. Gardez un petit jeu de documents de référence, et comparez la sortie à intervalles réguliers.

**Quand ne pas l'utiliser** : 
- Un flux de documents dont le format est stable et connu (un export CSV, un XML normé) se lit mieux par un parseur classique, déterministe et gratuit. 
- Une AI Function se justifie quand la variété des documents rend le parseur impossible à maintenir.

## Lab

### Classer des tickets en SQL, et la borne basse des étiquettes

**Démarche** : classer six tickets d'une ligne, écrits pour l'exemple, entre deux étiquettes, `urgent` et `not_urgent`. Appeler ensuite la fonction avec une seule étiquette : la [page d'`ai_classify`](https://docs.databricks.com/aws/en/sql/language-manual/functions/ai_classify) exige au moins deux étiquettes uniques, l'appel doit donc être refusé.

La requête SQL :
```sql
-- 1. Classer six tickets entre deux étiquettes
SELECT ticket,
       ai_classify(ticket, '["urgent", "not_urgent"]') AS label
FROM VALUES
  ('Mon mot de passe a fuité sur un forum public.'),
  ('Pouvez-vous ajouter un export PDF au tableau de bord ?'),
  ('Le site de paiement renvoie une erreur 500 depuis ce matin.'),
  ('Merci pour la formation de mardi.'),
  ('Le pipeline nocturne n''a pas tourné, les ventes d''hier manquent.'),
  ('Une coquille dans le libellé du menu Aide.')
AS t(ticket);
```

Résultat de la requête n°1 :

| ticket                                                           | label                                                                         |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Mon mot de passe a fuité sur un forum public.                    | {"error_message":null,"metadata":{"version":"2.0"},"response":["urgent"]}     |
| Pouvez-vous ajouter un export PDF au tableau de bord ?           | {"error_message":null,"metadata":{"version":"2.0"},"response":["not_urgent"]} |
| Le pipeline nocturne n'a pas tourné, les ventes d'hier manquent. | {"error_message":null,"metadata":{"version":"2.0"},"response":["urgent"]}     |
| Une coquille dans le libellé du menu Aide.                       | {"error_message":null,"metadata":{"version":"2.0"},"response":["not_urgent"]} |
| Le site de paiement renvoie une erreur 500 depuis ce matin.      | {"error_message":null,"metadata":{"version":"2.0"},"response":["urgent"]}     |
| Merci pour la formation de mardi.                                | {"error_message":null,"metadata":{"version":"2.0"},"response":["not_urgent"]} |

Lecture du résultat :
- **Le classement est juste** : la fuite de mot de passe, l'erreur de paiement et le pipeline en échec sont `urgent`. La demande d'évolution, le remerciement et la coquille sont `not_urgent`.
- **La réponse est un document** : chaque ligne contient la liste des étiquettes retenues (`response`), la version de l'interface (`2.0`) et un message d'erreur nul.


La requête SQL :
```sql
-- 2. Classer un ticket avec une seule étiquette (attendu : refus)
SELECT ai_classify('Le site de paiement renvoie une erreur 500.', '["urgent"]');
```

Résultat de la requête n°2 :
```text
[AI_FUNCTION_COMPILATION_ERROR] An error occurred while compiling the AI function: INVALID_ARGUMENT: Must provide at least 2 unique labels. SQLSTATE: 42883; line 1, pos 7
```

Lecture du résultat :
- **La borne basse est contrôlée à la compilation** : la requête échoue dès la compilation de la fonction (`AI_FUNCTION_COMPILATION_ERROR`), avec le message "Must provide at least 2 unique labels".

### Lire un PDF en SQL

**Démarche** : placer dans le dossier local `m06` un PDF d'une page, sans donnée personnelle, nommé `page.pdf`. Ici, c'est la page d'un article technique qui contient un schéma d'architecture et du texte. Copier ce fichier dans le volume `docs`, puis le lire avec `ai_parse_document`. 
La [page d'`ai_parse_document`](https://docs.databricks.com/aws/en/sql/language-manual/functions/ai_parse_document) décrit la structure de la réponse.

La copie du PDF dans le volume :
```bash
# 3. Copier le PDF dans le volume du module
databricks fs cp page.pdf dbfs:/Volumes/dbxlab/m06/docs/page.pdf -p dbxlab
```

Résultat de la commande n°3 :
```console
$ databricks fs cp page.pdf dbfs:/Volumes/dbxlab/m06/docs/page.pdf -p dbxlab
page.pdf -> dbfs:/Volumes/dbxlab/m06/docs/page.pdf
```

La vérification de la présence du fichier :
```bash
# 4. Vérifier la présence du fichier dans le volume
databricks fs ls dbfs:/Volumes/dbxlab/m06/docs/ -p dbxlab
```

Résultat de la commande n°4 :
```console
$ databricks fs ls dbfs:/Volumes/dbxlab/m06/docs/ -p dbxlab
page.pdf
```

La requête SQL :
```sql
-- 5. Lire le PDF avec ai_parse_document (modèle choisi par Databricks)
SELECT path,
       ai_parse_document(content) AS parsed
FROM READ_FILES('/Volumes/dbxlab/m06/docs/', format => 'binaryFile');
```

Résultat de la requête n°5 :

| path                                   | parsed             |
| -------------------------------------- | ------------------ |
| dbfs:/Volumes/dbxlab/m06/docs/page.pdf | {"document":{...}} |

Contenu de la colonne `parsed` (extrait) :
```json
{
    "document": {
        "elements": [
            {
                "bbox": [
                    {
                        "coord": [155,302,1495,1151],
                        "page_id": 0
                    }
                ],
                "confidence": 0.9223,
                "content": "Server on-premise\nNode\nDB Engine\nCloud\nStandalone\nCommand-line\nDB Engine\nIn-process\nPython process\nDB Engine\nQUERY PROCESSING LAYER (SEC. 4)\nSQL Query → Parser → AST → Planner → Logical Plan → Physical Plan Builder → Physical Plan\nPlan Executor\nMERGETREE* FAMILY TABLE ENGINES\nInserts → Parts → Merges\nSPECIAL-PURPOSE TABLE ENGINES\nDictionary Fast lookups\nMemory RAM storage\nDistributed Data sharding\nDISTRIBUTED DATA PROCESSING\nNode 1\nReplicated MergeTree\nShard-1 replica\nNode 3\nReplicated MergeTree\nShard-2 replica\nNode 2\nReplicated MergeTree\nShard-1 replica\nNode 4\nReplicated MergeTree\nShard-2 replica\nInserts Queries\nDistributed\nKeeper\nReplication coordination\nData replication\nEXTERNAL DBMS\nData Lakes/Object stores\nPub/sub systems\nKV stores\nVIRTUAL TABLE ENGINES\nINTEGRATION LAYER (SEC. 5)\nThread pools\nCaches\nRBAC\nBackups\nMonitoring\nORTHOGONAL COMPONENTS\nUser sessions\nWire protocols\nNative, gRPC, HTTP, MySQL, PostgreSQL\nUsers\nApps\nDrivers\nJDBC / ODBC / Python / Go / ...\nSTORAGE LAYER (SEC. 3)\nACCESS LAYER",
                "description": "A system architecture diagram illustrating the query processing, storage, and access layers of a distributed database engine.",
                "id": 0,
                "type": "figure"
            },
            {
            ...
            },
            {
                "bbox": [
                    {
                        "coord": [
                            858,
                            1831,
                            1530,
                            2040
                        ],
                        "page_id": 0
                    }
                ],
                "confidence": 0.9849,
                "content": "Figure 3 illustrates four synchronous and two asynchronous\ninserts into a MergeTree*-engine table. Two merges reduced the\nnumber of active parts from initially five to two.\nCompared to LSM trees [58] and their implementation in various\ndatabases [13, 26, 56] , ClickHouse treats all parts as equal instead\nof arranging them in a hierarchy. As a result, merges are no longer\nlimited to parts in the same level. Since this also forgoes the implicit",
                "description": null,
                "id": 6,
                "type": "text"
            },
            { 
            ...
            }
        ],
        "pages": [
            {
                "id": 0,
                "image_uri": null
            }
        ]
    },
    "error_status": null,
    "metadata": {
        "file_metadata": null,
        "id": "c996fe73-b113-4753-a584-79e980d5bb5f",
        "version": "2.0"
    }
}
```

Lecture du résultat :
- **Le document est découpé en éléments typés** : chaque élément porte un type (`figure`, `text`), sa position sur la page (`bbox` et `page_id`), un score de confiance et son contenu.
- **Le schéma est lu deux fois** : `content` donne le texte relevé dans le schéma, et `description` le résume en une phrase générée. Par défaut, seules les figures reçoivent une description, l'élément de texte a donc une `description` nulle.
- **L'analyse a réussi** : `error_status` est nul, et `metadata.version` vaut `2.0`, la version du format de sortie.


# Gouvernance de l'IA : Model Serving, Foundation Model APIs, Unity Gateway, MCP

## Présentation

**Model Serving héberge les modèles, Unity Gateway les gouverne**, il sert deux familles de modèles :
- les **Foundation Model APIs** donnent accès à des modèles hébergés par Databricks, issus de partenaires ou de l'open source. Ils sont facturés au jeton (pay-per-token) ou en débit réservé (provisioned throughput) 
- les **endpoints personnalisés** servent un modèle enregistré dans Unity Catalog, sur un calcul dédié

**Unity Gateway est la couche de gouvernance** ([présentation d'Unity Gateway](https://docs.databricks.com/aws/en/ai-gateway/)) :
- Les services de modèle et les services MCP y sont des objets sécurisables de Unity Catalog. 
- Un agent est gouverné à travers eux : il est enregistré comme un modèle, et ses outils sont des services MCP, des fonctions et des connexions. 
- Sur ces objets, Unity Gateway apporte :
    - le contrôle d'accès par les droits Unity Catalog
    - les limites de débit
    - la répartition du trafic entre plusieurs modèles, avec une bascule en cas d'échec
    - les budgets, avec des seuils et des plafonds par utilisateur
    - les service policies (les garde-fous), qui filtrent les requêtes et les réponses
    - la journalisation des requêtes et des réponses dans des tables Delta de Unity Catalog (inference tables)

Le tableau suivant donne une partie des statuts à fin novembre 2026 :

| Élément                                                                     | Statut à fin novembre 2026 |
| --------------------------------------------------------------------------- | -------------------------- |
| Unity Gateway                                                               | GA                         |
| API des services de modèle                                                  | GA                         |
| appels des utilisateurs consommateurs (consumer access)                     | GA                         |
| service policies, y compris externes et avec request tags                   | Beta                       |
| agent services                                                              | Beta                       |
| Skills API                                                                  | Beta                       |
| serveurs MCP gérés au niveau du workspace, dont les fonctions Unity Catalog | Public Preview             |

**Un service de modèle est un objet Unity Catalog** ([documentation des services de modèle](https://docs.databricks.com/aws/en/ai-gateway/model-services)) :
- Il se crée dans un schéma par l'API `/api/2.1/unity-catalog/model-services`. 
- Il porte ses destinations, dont une destination de secours éventuelle, et ses limites de débit. 
- Il s'appelle par son nom complet `catalogue.schéma.nom`, sur le chemin `/ai-gateway/mlflow/v1/chat/completions`, compatible avec l'API de chat d'OpenAI.

**Les limites de débit se règlent par service et par appelant** ([documentation des limites de débit](https://docs.databricks.com/aws/en/ai-gateway/rate-limits)) :
- Par défaut, aucune limite n'est configurée
- La limite du service est un plafond global : une fois atteinte, toutes les requêtes sont bloquées
- La limite `User (Default)` s'applique à chaque utilisateur. Une limite personnalisée, pour un utilisateur, un service principal ou un groupe, la remplace
- Quand un même appelant a une limite en requêtes et une limite en jetons, la plus restrictive s'applique
- Un service MCP n'accepte que des limites en requêtes par minute
- Un dépassement renvoie l'erreur HTTP 429

**MCP rend une fonction Unity Catalog utilisable par un agent** ([documentation des serveurs MCP gérés](https://docs.databricks.com/aws/en/generative-ai/mcp/managed-mcp)) :
- Une fonction SQL devient un outil, exposé par l'endpoint géré `/api/2.0/mcp/functions/{catalog}/{schema}/{function_name}`. 
- L'appel est soumis aux droits de l'appelant sur la fonction.

**Cas d'usage** : Trois applications appellent le même modèle partenaire : un assistant interne, un outil de résumé de tickets et un agent d'analyse. Unity Gateway leur donne un service de modèle commun, avec une limite de débit par utilisateur, une coupure possible sans suppression et la journalisation des requêtes. Le jour où le modèle est retiré, seule la destination du service change. 
- **Avantages** : un seul point de contrôle, des droits Unity Catalog déjà connus, et un changement de modèle invisible pour les appelants.
- **Inconvénients** : les service policies et les agent services en Beta, et des serveurs MCP au niveau du workspace en Public Preview, hors de la gouvernance d'Unity Gateway.

## Points d'attention

**Un modèle hébergé a une date de retrait** :
- Quand un modèle est déprécié, Databricks annonce sa date de retrait 30 ou 90 jours à l'avance. 
- Au retrait, le modèle est retiré du produit, et les charges de travail qui l'utilisent cessent de fonctionner, sauf si ses appels sont redirigés vers un modèle de remplacement. 
- Une application qui code en dur le nom d'un endpoint pay-per-token casse ce jour-là. 
- Un service de modèle, appelé par son nom Unity Catalog, permet de changer de destination sans toucher aux appelants.

**Le créateur d'un endpoint personnalisé est figé** :
- Il ne peut pas être changé après la création. 
- S'il quitte le workspace, les mises à jour échouent avec `PERMISSION_DENIED`, et l'endpoint doit être supprimé puis recréé. 
- Créez donc les endpoints de production sous un service principal de l'équipe, jamais sous un compte nominatif.

**Scale-to-zero est déconseillé en production** : La capacité n'est pas garantie une fois l'endpoint réduit à zéro, et la reprise ajoute un démarrage à froid (cold start).

**Les garde-fous restent en Beta** : Les service policies, qui filtrent les requêtes et les réponses d'un modèle, sont en Beta, comme leurs variantes externes (éditeurs tiers) et l'usage des request tags.

**Les serveurs MCP gérés au niveau du workspace échappent à Unity Gateway** :
- La documentation l'écrit : "Calls bypass Unity Gateway, so they don't appear in its tracing tables or support MCP-level grants, policies, or guardrails". 
- Un administrateur doit aussi les activer dans la page Previews du workspace. 
- Pour une nouvelle intégration, Databricks recommande les MCP de `system.ai`, gouvernés par Unity Gateway, quand ils couvrent le besoin.

**Le droit se donne sur la fonction** :
- Un agent qui appelle un outil MCP a besoin de `USE CATALOG`, `USE SCHEMA` et `EXECUTE` sur la fonction. 
- Ces trois droits suffisent : le service principal obtient la réponse sans aucun droit sur la table lue par la fonction. 
- Le périmètre de données d'un outil est donc celui de la fonction, et c'est son code qu'il faut relire.


## Lab

### Les modèles retirés ont-ils disparu ?

**Démarche** : lister les endpoints pay-per-token du workspace, dont le nom commence par `databricks-`, puis y chercher les modèles Gemini. La [page des modèles retirés](https://docs.databricks.com/aws/en/machine-learning/retired-models-policy) donne leur sort à fin novembre 2026 :
- Gemini 2.5 Flash est retiré, sans redirection
- Gemini 3.6 Flash est retiré, et ses appels sont redirigés vers Gemini 3.8 Flash, au même prix.

Choisir enfin le modèle des Labs suivants.

La liste des endpoints pay-per-token :
```bash
# 1. Lister les endpoints pay-per-token du workspace (préfixe databricks-)
databricks serving-endpoints list -p dbxlab -o json \
  | jq -r '.[].name' | grep '^databricks-' | sort
```

Résultat de la commande n°1 :
```console
$ databricks serving-endpoints list -p dbxlab -o json \
>   | jq -r '.[].name' | grep '^databricks-' | sort
…
databricks-claude-sonnet-5-5
databricks-gemini-3-1-flash-lite
databricks-gemini-3-5-flash
databricks-gemini-3-6-flash
databricks-gemini-3-7-flash
databricks-gemini-3-8-flash
databricks-gemini-4-argon
databricks-gemma-3-12b
databricks-gpt-5
…
databricks-gpt-5-mini
databricks-gpt-5-nano
…
```

La recherche des endpoints Gemini 2.5 et Gemini 3.6 :
```bash
# 2. Chercher les endpoints Gemini 2.5 et Gemini 3.6
databricks serving-endpoints list -p dbxlab -o json \
  | jq -r '.[].name' | grep -Ei 'gemini-2-5|gemini-3-6' | sort
```

Résultat de la commande n°2 :
```console
$ databricks serving-endpoints list -p dbxlab -o json \
>   | jq -r '.[].name' | grep -Ei 'gemini-2-5|gemini-3-6' | sort
databricks-gemini-3-6-flash
```

Lecture du résultat :
- **Gemini 2.5 Flash a disparu** : la liste n°1 ne contient plus aucun endpoint Gemini 2. La politique de retrait le dit : un modèle retiré "is removed from the product". La commande n°2 le confirme : elle ne renvoie que l'endpoint de Gemini 3.6 Flash.
- **Gemini 3.6 Flash est retiré, mais son endpoint reste listé** au moment de l'exécution, le 27 novembre 2026. Ses appels sont redirigés vers Gemini 3.8 Flash : le nom de l'endpoint survit au modèle, et un appelant reçoit les réponses d'un autre modèle sans changer de code.
- **Un retrait annoncé ne se voit pas dans la liste** : `databricks-gpt-5`, `databricks-gpt-5-mini` et `databricks-gpt-5-nano` sont présents, alors que leur retrait est annoncé pour le 11 décembre 2026. Les appels à GPT-5 nano ne seront pas redirigés.

Les Labs suivants utilisent Gemini 3.1 Flash Lite, absent de la page des modèles retirés. Deux variables le désignent : le nom de son endpoint, pour les requêtes SQL, et son nom de modèle dans `system.ai`, pour Unity Gateway.

Les commandes :
```bash
# 3. Définir l'endpoint du modèle pour les requêtes SQL
export DBXLAB_PPT_ENDPOINT=databricks-gemini-3-1-flash-lite

# 4. Définir le nom du modèle pour Unity Gateway (system.ai.<nom>)
export DBXLAB_PPT_MODEL=gemini-3-1-flash-lite
```

### Le même modèle, appelé en SQL et en REST

**Démarche** : poser la même question au même modèle hébergé par deux portes. D'abord `ai_query` sur le warehouse, avec le nom de l'endpoint (`DBXLAB_PPT_ENDPOINT`). Puis la route de chat d'Unity Gateway, avec le nom du modèle dans `system.ai` (`DBXLAB_PPT_MODEL`).

La requête SQL :
```sql
-- 5. Interroger le modèle avec ai_query, par le nom de son endpoint (valeur de DBXLAB_PPT_ENDPOINT)
SELECT ai_query('databricks-gemini-3-1-flash-lite', 'Answer in five words: what is a lakehouse?') AS answer;
```

Résultat de la requête n°5 :

| answer                              |
| ----------------------------------- |
| Combines data lakes and warehouses. |

Les commandes :
```bash
# 6. Récupérer un jeton OAuth de l'utilisateur (valable une heure, réutilisé dans les Labs suivants)
USER_TOKEN=$(databricks auth token -p dbxlab | jq -r .access_token)

# 7. Interroger le modèle par la route de chat d'Unity Gateway, par son nom system.ai
curl -s "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
  -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
  -d '{"model": "system.ai.'"$DBXLAB_PPT_MODEL"'",
       "messages": [{"role": "user", "content": "Answer in five words: what is a lakehouse?"}],
       "max_tokens": 256}' | jq '{model, answer: .choices[0].message.content, usage}'
```

Résultat de la commande n°7 :
```console
$ curl -s "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
>   -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
>   -d '{"model": "system.ai.'"$DBXLAB_PPT_MODEL"'",
>        "messages": [{"role": "user", "content": "Answer in five words: what is a lakehouse?"}],
>        "max_tokens": 256}' | jq '{model, answer: .choices[0].message.content, usage}'
{
  "model": "system.ai.gemini-3-1-flash-lite",
  "answer": [
    {
      "type": "text",
      "text": "Data lake plus data warehouse.",
      "thoughtSignature": "AY89a18zFdWOu73wKzpsENYSIiY189QKrAlrmkPLy6vFKUu3ivfjKcQnziReRss09ghhS8AVhSct//N+m3XcmAXaR0j6JFjqWFSKocRFl0ajkurAzN5yRtGaQzDCTDBj/FxNLUxPeWOSW7YSR1cG2X1faOjQR4eMgFtrY6Zy0tzPnyvLAo/y3/Po97cNhtdN6HwtoCvnDM4ArnVyK4LtZt72w1y0FM2xfON15tejJ17AMsR95lHeEKuRl41nAr7k5SbFiGHpDsiawMbPx3gnyGAL/5D8+ybFW27go/sDksSnf06inc8kQaJ/yL/swjRESyt44fDaLGygAWoArmKkZWzKygNd8oddJk44Ytt5BzrsmfiVKcDQuoXdENj05y11uzWMbgxq0r/TFjqWXK0KpszRVn6QTtzWHeL3jMs5aFcTOMTkrPwgK8uT4gKSgVFcE51rHNzGaTBDi5fgTc/wFCCoOJXC9PBhRGziIMOtycX7VI4YHpVT/x25dcvIeYb652eJIZJHiACQTiKdvvJD8+AD470tABGNlmUGxlLC4xom4ixwmOenBKSZuN+6vbLa+qN+vp0OTYVxHnCIhnXBg+hg6DmSyDycbQmdw9R/WEouZZCwuxw3feBUqjOK9Ap09AhdKr8PHkXN5+5+n1bA/tQUwuQVPB6sMyzXFshyHvpGcNG3wjXRfYhvaUc4LPy02Vb/v05/wOCc+08nhpL8zk/VBZyFN3NsJ3A6ZeC1Tp+PgNCM+zzgV4denPQC+Lgk7ToR6HotyQsPwM9coApTwOc4/Yd56QnHMbogu6UdrGiG9w=="
    }
  ],
  "usage": {
    "prompt_tokens": 11,
    "completion_tokens": 6,
    "total_tokens": 149,
    "reasoning_tokens": 132
  }
}
```

Lecture du résultat :
- **Un modèle, deux noms** : le SQL l'appelle par son endpoint, `databricks-gemini-3-1-flash-lite`, et Unity Gateway par son nom Unity Catalog, `system.ai.gemini-3-1-flash-lite`.
- **Deux réponses différentes à la même question** : "Combines data lakes and warehouses." en SQL, "Data lake plus data warehouse." en REST. Un modèle génératif ne rend pas forcément deux fois la même réponse : un test qui compare des chaînes exactes échouera.
- **La réponse REST n'est pas une simple chaîne** : `content` est un tableau d'éléments, et l'élément de texte porte un champ `thoughtSignature` propre à Gemini. Un client qui attend une chaîne doit en tenir compte.
- **La réponse visible n'est qu'une petite partie du travail** : `usage` compte 6 jetons de réponse et 132 jetons de raisonnement, sur 149 au total.

### Une limite de débit qui renvoie 429

**Démarche** : créer le service de modèle `chat` dans `dbxlab.m06`, par l'API des services de modèle. Le service a une destination pay-per-token, le modèle choisi au Lab précédent, et une limite d'une requête par minute et par utilisateur. 
La clé `RATE_LIMIT_KEY_USER_DEFAULT` vise chaque utilisateur, sans écrire d'adresse dans la commande. 
Appeler ensuite le service deux fois de suite : le premier appel doit répondre, le second doit recevoir l'erreur `429 Too Many Requests`.

Les commandes :
```bash
# 8. Préparer le corps de la requête : une destination pay-per-token et une requête par minute et par utilisateur
BODY=$(jq -n --arg m "models/system.ai.$DBXLAB_PPT_ENDPOINT" '{config: {
  routing: {destinations: [{
    name: "ppt",                                                        # libellé de la destination
    destination_type: "DESTINATION_TYPE_PAY_PER_TOKEN_FOUNDATION_MODEL",
    pay_per_token_config: {model: $m}}]},                               # modèle choisi
  rate_limits: [{
    key: "RATE_LIMIT_KEY_USER_DEFAULT",                                 # vaut pour chaque utilisateur
    renewal_period: "RATE_LIMIT_RENEWAL_PERIOD_MINUTE",                 # fenêtre de 1 minute
    requests: 1}]}}')

# 9. Créer le service de modèle dbxlab.m06.chat
databricks api post "/api/2.1/unity-catalog/model-services?parent=schemas/dbxlab.m06&model_service_id=chat" \
  -p dbxlab --json "$BODY"
```

Résultat de la commande n°9 :
```console
$ databricks api post "/api/2.1/unity-catalog/model-services?parent=schemas/dbxlab.m06&model_service_id=chat" \
>   -p dbxlab --json "$BODY"
{
  "name": "model-services/dbxlab.m06.chat",
  "effective_owner": "lab.admin@dbxlab.fr",
  "id": "7c18690b-f5ad-4952-a6c9-10fb6a977851",
  "securable_type": "MODEL_SERVICE",
  "metastore_id": "f1111111-xxxx-xxxx-xxxx-111111111111",
  "create_time": "2026-11-27T15:56:08.862Z",
  "created_by": "lab.admin@dbxlab.fr",
  "update_time": "2026-11-27T15:56:08.862Z",
  "updated_by": "lab.admin@dbxlab.fr",
  "config": {
    "rate_limits": [
      {
        "key": "RATE_LIMIT_KEY_USER_DEFAULT",
        "renewal_period": "RATE_LIMIT_RENEWAL_PERIOD_MINUTE",
        "requests": "1"
      }
    ],
    "routing": {
      "destinations": [
        {
          "name": "ppt",
          "destination_type": "DESTINATION_TYPE_PAY_PER_TOKEN_FOUNDATION_MODEL",
          "pay_per_token_config": {
            "model": "models/system.ai.databricks-gemini-3-1-flash-lite"
          },
          "is_deleted": false
        }
      ]
    }
  },
  "etag": "CAESCAAAAaIduKEe",
  "supported_api_types": [
    "mlflow/v1/chat/completions",
    "gemini/v1/generateContent",
    "gemini/v1/streamGenerateContent",
    "cursor/v1/chat/completions",
    "mlflow/v1/responses"
  ],
  "capabilities": {
    "function_calling": true,
    "image_input": true,
    "reasoning": false
  }
}
```

Lecture du résultat :
- **Le service est un objet Unity Catalog** : `securable_type` vaut `MODEL_SERVICE`, et le propriétaire effectif est l'administrateur qui l'a créé.
- **La limite est enregistrée** : une requête (`"requests": "1"`) par fenêtre d'une minute, pour chaque utilisateur.
- **Un service, plusieurs formats d'appel** : `supported_api_types` liste la route de chat utilisée ici, l'API Responses, les routes natives de Gemini et une route pour Cursor.
- **Les capacités affichées sont à vérifier** : `capabilities` indique `"reasoning": false`, alors que le Lab précédent a compté 132 jetons de raisonnement pour ce modèle.

La commande suivante appelle le service deux fois dans la même minute. Elle réutilise le jeton `USER_TOKEN` de la commande n°6, valable une heure.

Les commandes :
```bash
# 10. Appeler deux fois le service dans la même minute (attendu : HTTP 200, puis HTTP 429)
for i in 1 2; do
  curl -s -o /dev/null -w "call $i: HTTP %{http_code}\n" "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
    -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
    -d '{"model": "dbxlab.m06.chat", "messages": [{"role": "user", "content": "Say ok."}], "max_tokens": 16}'
done
```

Résultat de la commande n°10, premier appel :
```console
$ curl -s -o /dev/null -w "call $i: HTTP %{http_code}\n" "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
>     -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
>     -d '{"model": "dbxlab.m06.chat", "messages": [{"role": "user", "content": "Say ok."}], "max_tokens": 16}'
call 1: HTTP 200
```

Résultat de la commande n°10, second appel :
```console
$ curl -s -o /dev/null -w "call $i: HTTP %{http_code}\n" "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
>     -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
>     -d '{"model": "dbxlab.m06.chat", "messages": [{"role": "user", "content": "Say ok."}], "max_tokens": 16}'
call 2: HTTP 429
```

Lecture du résultat :
- **La limite s'applique dès le second appel** : le premier reçoit HTTP 200, le second HTTP 429 dans la même minute.
- **Le 429 est à traiter par l'appelant** : la documentation recommande de réessayer avec un délai croissant (exponential backoff).

### Couper un service sans le supprimer

**Démarche** : passer la limite du service `chat` à `requests: 0`, valeur qui refuse toutes les requêtes selon la [référence de l'API](https://docs.databricks.com/api/ai-gateway/v1/model-service) ("Set to `0` to deny all requests"). Le paramètre `update_mask=config.rate_limits` ne modifie que les limites, sans toucher aux destinations. Appeler ensuite le service, puis le supprimer.

La limite de débit passée à 0 :
```bash
# 11. Passer la limite à 0 requête par minute pour chaque utilisateur (0 refuse toutes les requêtes)
databricks api patch "/api/2.1/unity-catalog/model-services/dbxlab.m06.chat?update_mask=config.rate_limits" -p dbxlab \
  --json '{"config": {"rate_limits": [{"key": "RATE_LIMIT_KEY_USER_DEFAULT",
    "renewal_period": "RATE_LIMIT_RENEWAL_PERIOD_MINUTE", "requests": 0}]}}'
```

Résultat de la commande n°11 :
```console
$ databricks api patch "/api/2.1/unity-catalog/model-services/dbxlab.m06.chat?update_mask=config.rate_limits" -p dbxlab \
>   --json '{"config": {"rate_limits": [{"key": "RATE_LIMIT_KEY_USER_DEFAULT",
>     "renewal_period": "RATE_LIMIT_RENEWAL_PERIOD_MINUTE", "requests": 0}]}}'
{
  "name": "model-services/dbxlab.m06.chat",
  …
  "create_time": "2026-11-27T15:56:08.862Z",
  "created_by": "lab.admin@dbxlab.fr",
  "update_time": "2026-11-27T16:04:49.364Z",
  …
  "config": {
    "rate_limits": [
      {
        "key": "RATE_LIMIT_KEY_USER_DEFAULT",
        "renewal_period": "RATE_LIMIT_RENEWAL_PERIOD_MINUTE",
        "requests": "0"
      }
    ],
    "routing": {
      "destinations": [
        {
          "name": "ppt",
          "destination_type": "DESTINATION_TYPE_PAY_PER_TOKEN_FOUNDATION_MODEL",
          "pay_per_token_config": {
            "model": "models/system.ai.databricks-gemini-3-1-flash-lite"
          },
          "is_deleted": false
        }
      ]
    }
  },
…
}
```

L'appel du service :
```bash
# 12. Appeler le service (attendu : refus)
curl -s -w "\nHTTP %{http_code}\n" "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
  -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
  -d '{"model": "dbxlab.m06.chat", "messages": [{"role": "user", "content": "Say ok."}], "max_tokens": 16}'
```

Résultat de la commande n°12 :
```console
$ curl -s -w "\nHTTP %{http_code}\n" "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
>   -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
>   -d '{"model": "dbxlab.m06.chat", "messages": [{"role": "user", "content": "Say ok."}], "max_tokens": 16}'
{"error_code":"PERMISSION_DENIED","message":"This user's rate limit is set to 0."}
HTTP 403
```

La suppression du service :
```bash
# 13. Supprimer le service
databricks api delete "/api/2.1/unity-catalog/model-services/dbxlab.m06.chat" -p dbxlab
```

Résultat de la commande n°13 :
```console
$ databricks api delete "/api/2.1/unity-catalog/model-services/dbxlab.m06.chat" -p dbxlab
{}
```

Lecture du résultat :
- **Seule la limite a changé** : `requests` vaut `"0"`, la destination `ppt` est intacte, et `update_time` a avancé.
- **Le refus n'est pas un 429** : l'appel reçoit HTTP 403, `PERMISSION_DENIED`, avec le message "This user's rate limit is set to 0.". Un client qui ne traite que le 429 comme un refus de débit lira ce 403 comme un problème de droits.
- **Le service se gère comme une table** : il a un propriétaire (`effective_owner`) et se supprime par l'API, ce que la commande n°13 confirme par une réponse vide. 

### Une fonction Unity Catalog devenue outil MCP

**Démarche** : copier la table des commandes de TPC-H (`samples.tpch.orders`) dans `dbxlab.m06.orders`, puis créer une fonction SQL qui rend l'état d'une commande. Un script Python appelle ensuite cette fonction comme un outil, par l'endpoint MCP géré. Le script lit le schéma de l'outil pour trouver le nom de l'argument, plutôt que de le supposer. 


Les requêtes SQL :
```sql
-- 14. Copier la table des commandes de TPC-H dans le schéma du module
CREATE OR REPLACE TABLE dbxlab.m06.orders AS SELECT * FROM samples.tpch.orders;

-- 15. Créer la fonction order_status (son commentaire peut devenir la description de l'outil)
CREATE OR REPLACE FUNCTION dbxlab.m06.order_status(order_key BIGINT)
RETURNS STRING
COMMENT 'Status of a TPC-H order'
RETURN (SELECT first(o_orderstatus) FROM dbxlab.m06.orders WHERE o_orderkey = order_key);

-- 16. Appeler la fonction directement, pour référence
SELECT dbxlab.m06.order_status(1) AS status;
```

Résultat de la requête n°16 :

| status |
| ------ |
| O      |

Contenu du fichier `uc_function_mcp.py` :
```python
# uc_function_mcp.py : appeler une fonction Unity Catalog par l'endpoint MCP géré
import asyncio, json, os, sys
from databricks.sdk import WorkspaceClient
from mcp import ClientSession, MCPError
from mcp.client.streamable_http import streamable_http_client   # mcp >= 2 : remplace streamablehttp_client
import httpx2                                                # client HTTP utilisé par mcp >= 2

AS_SP = "--sp" in sys.argv                                   # s'exécuter en tant que dbxlab-m06-sp
w = (WorkspaceClient(host=os.environ["DBXLAB_WORKSPACE_URL"], client_id=os.environ["SP_CLIENT_APP_ID"],
                     client_secret=os.environ["SP_CLIENT_SECRET"]) if AS_SP
     else WorkspaceClient(profile="dbxlab"))                 # profil OAuth de l'utilisateur
URL = f"{w.config.host}/api/2.0/mcp/functions/dbxlab/m06/order_status"   # endpoint géré

async def main():
    headers = w.config.authenticate()                        # en-tête Authorization, jamais affiché
    timeout = httpx2.Timeout(30, read=300)                   # lecture longue pour le flux SSE
    async with httpx2.AsyncClient(headers=headers, timeout=timeout) as http, \
               streamable_http_client(URL, http_client=http) as (read, write):
        async with ClientSession(read, write) as s:
            await s.initialize()
            try:                                             # mcp >= 2 : une erreur JSON-RPC lève MCPError
                tools = (await s.list_tools()).tools
                for t in tools:                              # nom, description et schéma des arguments
                    print(t.name, "|", t.description, "|", json.dumps(t.input_schema.get("properties", {})))
                if not tools:
                    print("no tool listed"); return
                schema = tools[0].input_schema
                arg = schema.get("required", list(schema["properties"]))[0]
                r = await s.call_tool(tools[0].name, {arg: 1})   # la commande de clé 1 existe dans TPC-H
                print("is_error:", r.is_error, "|", r.content[0].text[:500])
            except MCPError as e:                            # ex. le SP sans droit : fonction introuvable
                print("is_error:", True, "|", e.message[:500])

asyncio.run(main())
```

La commande :
```bash
# 17. Exécuter le script avec le profil de l'utilisateur
uv run --with mcp --with databricks-sdk python uc_function_mcp.py
```

Résultat de la commande n°17 :
```console
$ uv run --with mcp --with databricks-sdk python uc_function_mcp.py
dbxlab__m06__order_status | Status of a TPC-H order | {"order_key": {"type": "number"}}
is_error: False | {"is_truncated":false,"columns":["output"],"rows":[["O"]]}
```

Lecture du résultat :
- **La fonction devient un outil sans code supplémentaire** : l'outil s'appelle `dbxlab__m06__order_status` (catalogue, schéma et fonction séparés par `__`). Son argument `order_key` est annoncé comme `number`, alors que la fonction le déclare en `BIGINT`.
- **L'outil rend un tableau** : la réponse est un document JSON avec des colonnes (`columns`) et des lignes (`rows`). Elle donne `O`, comme l'appel direct de la requête n°16.
- **La description de l'outil reste à vérifier** : la sortie ne l'affiche pas, elle ne dit donc pas si la description reprend le `COMMENT` de la fonction.

### Sans droit, pas d'outil

**Démarche** : relancer le même script au nom de `dbxlab-m06-sp` (option `--sp`). Le service principal n'a encore aucun droit dans le catalogue `dbxlab`. Lui donner ensuite `USE CATALOG`, `USE SCHEMA` et `EXECUTE` sur la fonction, mais aucun droit sur la table `dbxlab.m06.orders`, puis relancer le script.

La commande :
```bash
# 18. Exécuter le script au nom du service principal, sans droit sur la fonction (attendu : refus)
uv run --with mcp --with databricks-sdk python uc_function_mcp.py --sp
```

Résultat de la commande n°18 :
```console
$ uv run --with mcp --with databricks-sdk python uc_function_mcp.py --sp
is_error: True | BAD_REQUEST: Function 'dbxlab.m06.order_status' not found
```

Dans les requêtes suivantes, remplacer `<SP_CLIENT_APP_ID>` par la valeur de la variable `SP_CLIENT_APP_ID`, définie au Lab d'initialisation.

Les requêtes SQL :
```sql
-- 19. Donner au service principal le droit USE CATALOG sur le catalogue dbxlab
GRANT USE CATALOG ON CATALOG dbxlab TO `<SP_CLIENT_APP_ID>`;

-- 20. Donner au service principal le droit USE SCHEMA sur le schéma dbxlab.m06
GRANT USE SCHEMA ON SCHEMA dbxlab.m06 TO `<SP_CLIENT_APP_ID>`;

-- 21. Donner au service principal le droit EXECUTE sur la fonction order_status
GRANT EXECUTE ON FUNCTION dbxlab.m06.order_status TO `<SP_CLIENT_APP_ID>`;
```

La commande :
```bash
# 22. Exécuter le script au nom du service principal, avec les trois droits (attendu : la même réponse qu'à la commande n°17)
uv run --with mcp --with databricks-sdk python uc_function_mcp.py --sp
```

Résultat de la commande n°22 :
```console
$ uv run --with mcp --with databricks-sdk python uc_function_mcp.py --sp
dbxlab__m06__order_status | Status of a TPC-H order | {"order_key": {"type": "number"}}
is_error: False | {"is_truncated":false,"columns":["output"],"rows":[["O"]]}
```

Lecture du résultat :
- **Sans droit, la fonction est introuvable** : le premier appel échoue avec `BAD_REQUEST: Function 'dbxlab.m06.order_status' not found`, et non avec un refus de droits. Le message ne distingue pas un objet absent d'un objet interdit.
- **Trois droits suffisent, sans droit sur la table** : après les requêtes n°19 à 21, le service principal obtient `O`, la même réponse qu'à la commande n°17, sans `SELECT` sur `dbxlab.m06.orders`.

# Orchestration d'agents : Agent Bricks, DurableAgentServer, Databricks Sandbox, Omnigent

## Présentation

**Agent Bricks est la plateforme de développement d'agents de Databricks** : ([présentation d'Agent Bricks](https://docs.databricks.com/aws/en/generative-ai/agent-bricks/))
- La documentation la décrit comme "the Databricks agent developer platform". 
- Elle réunit :
    - l'exécution : Agent Runtime, qui héberge les agents, AgentKit, qui rend leur exécution durable, et Databricks Sandbox
    - le contexte : la mémoire et les sessions d'agent, les serveurs MCP et AI Search
    - les modèles, appelés par Unity Gateway
    - l'observabilité, par les traces MLflow
    - la gouvernance, par Unity Gateway

**L'Agent Bricks CLI crée, lance et déploie un agent** : ([documentation de l'Agent Bricks CLI](https://docs.databricks.com/aws/en/agents/custom-agents/agent-bricks-cli))
- Elle est en Beta et ne demande aucune activation dans le workspace. 
- Trois commandes couvrent le cycle de vie :
    - `agentbricks init` crée le projet, ou prépare la migration d'un agent existant avec `--existing`
    - `agentbricks dev` lance l'agent en local, avec une interface de chat
    - `agentbricks deploy` le déploie sur Agent Runtime

> [!Note]
> La CLI propose deux modèles de projet, choisis par `--framework` : `langgraph` pour LangGraph et `openai` pour OpenAI Agents SDK. 
> Pour un agent sans code qui répond à des questions sur les données, Databricks recommande les Genie Agents.

**DurableAgentServer sert un agent qui doit survivre à une interruption** : ([documentation de DurableAgentServer](https://docs.databricks.com/aws/en/agents/deploy/agent-server)). 
- C'est le serveur d'agent d'AgentKit, fourni par le paquet `databricks-agentbricks`. 
- Le développeur écrit un gestionnaire asynchrone, décoré par `@app.invoke`. 
- Le même gestionnaire répond de trois façons, sur `/api/invocations` :
    - en attendant le résultat (mode par défaut)
    - en flux, par Server-Sent Events
    - en arrière-plan, avec une URL pour suivre l'état de l'invocation

Trois mécanismes rendent l'exécution durable :

| Mécanisme     | Ce qu'il fait                                                                                | En local (`agentbricks dev`)        |
| ------------- | -------------------------------------------------------------------------------------------- | ----------------------------------- |
| Runtime Store | garde la requête, l'état, les heartbeats, les événements et le résultat de chaque invocation | en mémoire, perdu avec le processus |
| Sessions      | exécute une par une, dans l'ordre, les invocations d'une même session                        | identique                           |
| Idempotence   | l'`id` envoyé par le client est une clé : même envoi, même invocation                        | identique                           |

> [!Note]
> Une fois l'agent déployé, le Runtime Store vit dans une base Lakebase gérée par Databricks, créée pour chaque déploiement. Elle ne peut pas être remplacée par un projet Lakebase de l'équipe. 
> La documentation recommande DurableAgentServer pour tout nouvel agent.
> Les deux serveurs précédents, `AgentServer` de MLflow et `LongRunningAgentServer`, sont classés legacy ([page des offres d'agents legacy](https://docs.databricks.com/aws/en/agents/legacy)).

**Databricks Sandbox donne à un agent une machine pour exécuter son code** : ([documentation de Databricks Sandbox](https://docs.databricks.com/aws/en/compute/serverless/sandbox))
- C'est une machine Linux serverless isolée, où un agent écrit et exécute du code, installe des paquets et modifie des fichiers. 
- Un administrateur l'active par la préversion "Databricks Sandbox" de la page Previews, dans les régions prises en charge. 
- Ses caractéristiques :

| Caractéristique   | Valeur                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------- |
| Taille            | 4 vCPU et 8 Go de RAM, non modifiables                                                    |
| Stockage conservé | `/home/sandbox-agent`, jusqu'à 100 Go, gardé entre un arrêt et un redémarrage             |
| Stockage perdu    | 10 Go au plus hors du répertoire personnel, effacés à l'arrêt                             |
| Durée             | 24 heures au plus après chaque démarrage, même quand l'arrêt sur inactivité est désactivé |
| Quotas            | 200 sandboxes actifs par utilisateur (800 en tout), 400 par workspace (2 000 en tout)     |


Un agent ou un développeur y accède de quatre façons :
- comme outil d'agent, par le service géré `system.ai.sandbox`, en Beta ([documentation des outils d'exécution de code](https://docs.databricks.com/aws/en/agents/custom-agents/code-interpreter-tools)) ;
- par le SDK Python, la voie recommandée depuis du code
- par la CLI : `databricks sandbox create`, `register` et `ssh`
- depuis Omnigent, qui peut l'utiliser comme machine hôte.

Un sandbox créé par le SDK n'est pas joignable en SSH ([guide de démarrage de Databricks Sandbox](https://docs.databricks.com/aws/en/compute/serverless/sandbox-quickstart)). Les fichiers du workspace et les volumes Unity Catalog y sont montés en répertoires locaux, sous `/Workspace` et `/Volumes/<catalog>/<schema>/<volume>`. L'accès se fait avec les droits du créateur du sandbox, ou de l'utilisateur appelant quand l'agent passe par l'outil d'Agent Bricks.

**Omnigent fédère plusieurs agents de code** : ([documentation d'Omnigent on Databricks](https://docs.databricks.com/aws/en/omnigent/))
- Omnigent on Databricks est la version gérée, en Beta, d'un projet open source de méta-harness : "a common layer over Claude Code, Codex, Cursor, Pi, and the agents you write yourself". 
- Le [dépôt du projet](https://github.com/omnigent-ai/omnigent), sous licence Apache 2.0, affiche "Status: alpha". 
- Un agent y tient en un court fichier YAML, et la ligne `harness` du bloc `executor` choisit le moteur qui l'exécute (par exemple `claude-sdk`, `codex`, `cursor` ou `pi`).

Le tableau suivant donne quelques statuts à fin novembre 2026 :

| Élément                               | Statut à fin novembre 2026 |
| ------------------------------------- | -------------------------- |
| Agent Bricks CLI                      | Beta                       |
| Databricks Sandbox                    | Beta                       |
| outil d'agent `system.ai.sandbox`     | Beta                       |
| Omnigent on Databricks                | Beta                       |
| projet open source Omnigent           | Alpha                      |
| Knowledge Assistant, Supervisor Agent | Legacy                     |

**Cas d'usage** : Un analyste demande à un agent une étude de cohorte. L'agent écrit le code, le lance, attend le résultat et le commente. DurableAgentServer passe l'invocation en arrière-plan et laisse le client reprendre le suivi après une coupure. Si le client renvoie la même demande, l'`id` évite un doublon. Le Sandbox exécute le code de l'agent, sur des volumes Unity Catalog montés en répertoires locaux.
- **Avantages** : l'état des invocations est géré par Databricks une fois l'agent déployé, la machine d'exécution est prête sans image à maintenir, et les données sont lues avec les droits Unity Catalog de l'analyste.
- **Inconvénients** : la CLI et le Sandbox sont en Beta, et le tarif du Sandbox est inconnu. La reprise n'a pas de plafond et ne protège pas d'une erreur de l'agent. La sortie réseau du Sandbox n'est pas restreinte, et le code s'exécute avec les droits de l'analyste. Les offres d'agents changent vite : Knowledge Assistant et Supervisor Agent sont passés en legacy.

## Points d'attention

**Des produits GA deviennent legacy** :
- Knowledge Assistant et Supervisor Agent, pourtant GA, sont passés en legacy. 
- La documentation écrit "Don't use them for new agents" et oriente vers les Genie Agents ou l'Agent Bricks CLI ([page des offres d'agents legacy](https://docs.databricks.com/aws/en/agents/legacy)). 
- Elle ne dit pas que la création est bloquée, et la CLI garde la commande `create-knowledge-assistant`. 

**"Durable" couvre seulement l'interruption du processus** : La page de DurableAgentServer décrit elle-même les limites de la reprise ([documentation de DurableAgentServer](https://docs.databricks.com/aws/en/agents/deploy/agent-server)).
- sans gestionnaire `@app.recover`, la reprise automatique est désactivée
- une exception levée par le gestionnaire fait échouer l'invocation, sans nouvel essai. Une invocation en échec le reste sous son `id` : un nouvel essai demande un nouvel `id` 
- les tentatives de reprise ne sont pas plafonnées. Le gestionnaire doit lire `context.attempt` et lever une erreur pour s'arrêter 
- une reprise peut exécuter le même code plusieurs fois : les appels externes doivent être idempotents
- une invocation qui agit au nom de l'utilisateur appelant ne se reprend pas (erreur `MCP_USER_AUTH_RECOVERY_UNSUPPORTED`)


**Le Sandbox agit avec vos droits, et sa sortie réseau est ouverte**, mais il y a des incohérences dans la documentation :
- la page d'ensemble est nette : "There are no restrictions on network egress from a sandbox, and egress is not configurable" ([documentation de Databricks Sandbox](https://docs.databricks.com/aws/en/compute/serverless/sandbox#networking))
- la page de l'outil `system.ai.sandbox` reste prudente : "Network access from the sandbox isn't guaranteed and can depend on your workspace configuration" ([documentation des outils d'exécution de code](https://docs.databricks.com/aws/en/agents/custom-agents/code-interpreter-tools#run-code-with-the-sandbox-mcp))
- la page d'Omnigent déconseille le Sandbox dans un workspace où le contrôle de la sortie réseau serverless (serverless egress control) est activé ([documentation d'Omnigent on Databricks](https://docs.databricks.com/aws/en/omnigent/#limitations))

**Omnigent sous Windows n'isole rien.** 
- Sous Windows, "agents run without file system or network isolation". 
- Une machine hôte enregistrée par l'utilisateur n'est disponible que tant qu'elle est allumée et que le processus `omni host` tourne. 
- Le service géré a d'autres limites ([documentation d'Omnigent on Databricks](https://docs.databricks.com/aws/en/omnigent/)) :
    - les politiques s'écrivent en CEL : les politiques Python personnalisées ne sont pas prises en charge
    - une machine hôte Databricks Sandbox n'accepte pas vos propres clés d'API de modèles


# MLOps : MLflow 3, Feature Store, juges LLM

## Présentation

**MLflow sur Databricks range les traces, les évaluations et les prompts dans Unity Catalog** : ([présentation de MLflow pour les agents](https://docs.databricks.com/aws/en/mlflow3/genai/)). 
- La documentation indique : "your traces, evaluations, and prompts live in Unity Catalog alongside the rest of your data". 
- Une **trace** est l'enregistrement d'un appel d'agent. 
- Chaque étape (un appel de modèle, un appel d'outil, une recherche) y devient un span, avec ses entrées, ses sorties et sa durée.

**Une trace stockée dans Unity Catalog est une ligne de table** : ([documentation du stockage des traces dans Unity Catalog](https://docs.databricks.com/aws/en/mlflow3/genai/tracing/trace-unity-catalog))
- Une expérience liée à un emplacement Unity Catalog écrit dans quatre tables Delta, nommées avec un préfixe choisi : `<prefix>_otel_spans`, `<prefix>_otel_logs`, `<prefix>_otel_metrics` et `<prefix>_otel_annotations`. 
- Elles s'interrogent en SQL, par un warehouse. 
- Databricks recommande ce stockage "for new and production workloads".

**Une Feature View déclare une feature au lieu de la calculer** : ([présentation du Feature Store](https://docs.databricks.com/aws/en/machine-learning/feature-store/))
- Le Feature Store tient le registre des features dans Unity Catalog. 
- Il trace le lineage entre un modèle et les features de son entraînement, et construit les jeux d'entraînement par des jointures point-in-time (à l'instant de chaque étiquette). Ses composants :
    - les Feature Views, recommandées par Databricks pour les nouveaux cas d'usage
    - le store en ligne, "Powered by Databricks Lakebase", qui sert les features aux applications et aux modèles en temps réel
    - le Workspace Feature Store, déprécié, réservé aux workspaces sans Unity Catalog

> [!Note]
> Une Feature View se déclare par `create_feature`. La fonction prend une source (par exemple une table Delta), une entité (les colonnes de clé), une colonne de temps et un calcul, par exemple une agrégation sur une fenêtre glissante. Elle valide la feature et l'enregistre dans Unity Catalog en une seule étape.

**Un juge LLM est un modèle qui note une réponse**, MLflow 3 en fournit deux familles :
- les juges intégrés, comme `Guidelines`, appliquent des critères écrits en langue naturelle. Ils rendent un verdict `yes` ou `no`, avec une justification ([documentation du juge Guidelines](https://docs.databricks.com/aws/en/mlflow3/genai/eval-monitor/concepts/judges/guidelines)) ;
- les juges personnalisés se créent par `make_judge`, avec des instructions qui citent `{{ inputs }}`, `{{ outputs }}`, `{{ expectations }}` ou `{{ trace }}`, et un type de verdict. Un juge qui cite `{{ trace }}` analyse toute la trace, et exige un modèle explicite ([documentation des juges personnalisés](https://docs.databricks.com/aws/en/mlflow3/genai/eval-monitor/custom-judge/create-custom-judge)).

Le tableau suivant donne quelques statuts à fin novembre 2026 :

| Élément                                            | Statut à fin novembre 2026 |
| -------------------------------------------------- | -------------------------- |
| stockage des traces MLflow dans Unity Catalog      | GA                         |
| vues de traces personnalisées (custom trace views) | GA                         |
| table de traces unifiée (unified trace table)      | Beta                       |
| warehouse géré pour MLflow (managed warehouse)     | Beta                       |
| Feature Views                                      | GA                         |

**Cas d'usage** : Un agent est en production et surveillé chaque nuit. Un juge `Guidelines` vérifie la langue et le ton de toutes les réponses de la veille. Un juge créé par `make_judge` vérifie l'exactitude sur un échantillon dont les bonnes réponses sont connues. Les features qui alimentent l'agent, comme le montant dépensé par client sur sept jours, viennent de Feature Views.
- **Avantages** : des traces interrogeables en SQL, la même gouvernance que les données, et un jeu d'entraînement à l'instant de chaque étiquette, sans jointure écrite à la main.
- **Inconvénients** : chaque verdict est un appel de modèle payant, le juge a ses propres biais et doit être recalibré sur des notes humaines.

## Points d'attention

**Les tables de traces ont leurs propres règles** : ([documentation du stockage des traces dans Unity Catalog](https://docs.databricks.com/aws/en/mlflow3/genai/tracing/trace-unity-catalog))
- une expérience se lie à un emplacement à sa création, et ne peut plus être réaffectée ensuite
- une trace ne se supprime pas une à une par l'interface ou l'API : il faut supprimer les lignes des tables en SQL
- `ALL PRIVILEGES` ne suffit pas : il faut accorder `MODIFY` et `SELECT` explicitement
- une trace de plus de 25 Mo ne s'affiche ni dans l'interface de MLflow ni par le SDK Python : elle se lit en SQL
- Knowledge Assistant et Supervisor Agent ne prennent pas en charge ces traces

**La migration depuis le Workspace Feature Store dépend de la version du client** :
- Une table du Workspace Feature Store passe dans Unity Catalog par `UpgradeClient` et sa méthode `upgrade_workspace_table`. 
- Avec `databricks-feature-engineering` 0.1.2 ou une version antérieure, la migration échoue sans rien faire. 
- La documentation recommande la dernière version du paquet ([documentation de la migration vers Unity Catalog](https://docs.databricks.com/aws/en/machine-learning/feature-store/uc/upgrade-feature-table-to-uc)).

**Le juge a les biais d'un modèle** :
- Son verdict peut être faux, et deux juges peuvent se contredire sur la même réponse. 
- La documentation propose d'aligner un juge sur les retours d'experts pour améliorer son exactitude. 

**Chaque verdict a un prix** : Chaque ligne évaluée coûte un appel de modèle par juge. Une évaluation nocturne de mille réponses par trois juges représente trois mille appels.

## Lab

### Des traces qui sont des tables

**Démarche** : dans un notebook serverless placé dans `/Workspace/Shared/dbxlab/m06`, créer une expérience MLflow liée à l'emplacement Unity Catalog `dbxlab.m06`, avec le préfixe de tables `m06`. 
Tracer trois appels d'une fonction Python qui n'appelle aucun modèle : aucun appel de modèle n'est facturé. 
Lire ensuite les tables de traces en SQL, sur le warehouse.

Le code Python à exécuter dans le notebook serverless :
```python
# 1. Installer MLflow 3.14 ou une version ultérieure, puis redémarrer Python
%pip install "mlflow[databricks]>=3.14"
dbutils.library.restartPython()
```

Dans la cellule suivante, remplacer `<DBXLAB_WAREHOUSE_ID>` par la valeur de la variable `DBXLAB_WAREHOUSE_ID`, définie au Lab d'initialisation.

Le code Python à exécuter dans le même notebook :
```python
# 2. Lier une expérience à l'emplacement dbxlab.m06, puis tracer trois appels
import os, mlflow
from mlflow.entities.trace_location import UnityCatalog

# Warehouse dbxlab-wh, qui écrit dans les tables de traces
os.environ["MLFLOW_TRACING_SQL_WAREHOUSE_ID"] = "<DBXLAB_WAREHOUSE_ID>"
mlflow.set_experiment(
    experiment_name="/Workspace/Shared/dbxlab/m06/traces",
    trace_location=UnityCatalog(
        # Le schéma doit exister avant la création de l'expérience
        catalog_name="dbxlab",
        schema_name="m06",
        # Préfixe des tables : m06_otel_*
        table_prefix="m06",
    ),
)

# Fonction tracée, sans appel de modèle
@mlflow.trace
def lookup(order_key: int) -> str:
    return f"order {order_key}: status to be checked"

for k in (1, 2, 3):
    lookup(k)
print("mlflow", mlflow.__version__)
```

Résultat de l'exécution n°2 :
```text
2026/11/27 17:59:35 INFO mlflow.tracking.fluent: Experiment with name '/Workspace/Shared/dbxlab/m06/traces' does not exist. Creating a new experiment.
2026/11/27 17:59:35 INFO mlflow.utils.databricks_sql_warehouse: SQL warehouse 'a72d89bf1d8475d0' is STOPPED; starting it and waiting up to 1200s for RUNNING.
mlflow 3.18.0
```

Quelques minutes plus tard, exécuter les requêtes suivantes sur le warehouse.

La liste des tables de traces :
```sql
-- 3. Lister les tables de traces (attendu : 4 tables)
SHOW TABLES IN dbxlab.m06 LIKE 'm06_otel*';
```

Résultat de la requête n°3 :

| database | tableName            | isTemporary |
| -------- | -------------------- | ----------- |
| m06      | m06_otel_annotations | false       |
| m06      | m06_otel_logs        | false       |
| m06      | m06_otel_metrics     | false       |
| m06      | m06_otel_spans       | false       |

La lecture de trois lignes de la table des spans :
```sql
-- 4. Lire trois lignes de la table des spans
SELECT * FROM dbxlab.m06.m06_otel_spans LIMIT 3;
```

Résultat de la requête n°4 :

| record_id                            | time                     | date       | service_name | trace_id                         | span_id          | trace_state | parent_span_id | flags | name   | kind               | start_time_unix_nano | end_time_unix_nano  | attributes                                                                                                                                                                                                                                                          | dropped_attributes_count | events | dropped_events_count | links | dropped_links_count | status                                   | resource                                                                                                                                       | resource_schema_url | instrumentation_scope | span_schema_url |
| ------------------------------------ | ------------------------ | ---------- | ------------ | -------------------------------- | ---------------- | ----------- | -------------- | ----- | ------ | ------------------ | -------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ------ | -------------------- | ----- | ------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | --------------------- | --------------- |
| 01a21e29-c9ea-7c5e-8b23-617c7837c342 | 2026-11-27T17:59:44.874Z | 2026-11-27 | null         | 5b5bb90095018a8d1023b00ba250f536 | afb2a343fb23ed2a | null        | null           | 0     | lookup | SPAN_KIND_INTERNAL | 1795802384874080129  | 1795802384931214062 | {"mlflow.spanFunctionName":"lookup","mlflow.spanInputs":{"order_key":1},"mlflow.spanLogLevel":10,"mlflow.spanOutputs":"order 1: status to be checked","mlflow.spanType":"UNKNOWN","mlflow.traceRequestId":"trace:/dbxlab.m06.m06/5b5bb90095018a8d1023b00ba250f536"} | 0                        | []     | 0                    | []    | 0                   | {"message":null,"code":"STATUS_CODE_OK"} | {"attributes":{"telemetry.sdk.language":"python","telemetry.sdk.name":"mlflow","telemetry.sdk.version":"3.18.0"},"dropped_attributes_count":0} | null                | null                  | null            |
| 01a21e29-ca23-7dd3-a31a-8dfe5f31e71d | 2026-11-27T17:59:44.931Z | 2026-11-27 | null         | 9a0d97dd251253303713332d0d62ea35 | d928189647c237a7 | null        | null           | 0     | lookup | SPAN_KIND_INTERNAL | 1795802384931815150  | 1795802384932118218 | {"mlflow.spanFunctionName":"lookup","mlflow.spanInputs":{"order_key":2},"mlflow.spanLogLevel":10,"mlflow.spanOutputs":"order 2: status to be checked","mlflow.spanType":"UNKNOWN","mlflow.traceRequestId":"trace:/dbxlab.m06.m06/9a0d97dd251253303713332d0d62ea35"} | 0                        | []     | 0                    | []    | 0                   | {"message":null,"code":"STATUS_CODE_OK"} | {"attributes":{"telemetry.sdk.language":"python","telemetry.sdk.name":"mlflow","telemetry.sdk.version":"3.18.0"},"dropped_attributes_count":0} | null                | null                  | null            |
| 01a21e29-ca24-75df-9596-00408354f6f2 | 2026-11-27T17:59:44.932Z | 2026-11-27 | null         | b4bc0056b8a41aa3ec5700c5fccb571d | b52de46769ab1f79 | null        | null           | 0     | lookup | SPAN_KIND_INTERNAL | 1795802384932359934  | 1795802384932704543 | {"mlflow.spanFunctionName":"lookup","mlflow.spanInputs":{"order_key":3},"mlflow.spanLogLevel":10,"mlflow.spanOutputs":"order 3: status to be checked","mlflow.spanType":"UNKNOWN","mlflow.traceRequestId":"trace:/dbxlab.m06.m06/b4bc0056b8a41aa3ec5700c5fccb571d"} | 0                        | []     | 0                    | []    | 0                   | {"message":null,"code":"STATUS_CODE_OK"} | {"attributes":{"telemetry.sdk.language":"python","telemetry.sdk.name":"mlflow","telemetry.sdk.version":"3.18.0"},"dropped_attributes_count":0} | null                | null                  | null            |

Lecture du résultat :
- **Le warehouse démarre pour écrire les traces** : MLflow trouve le warehouse arrêté (`STOPPED`), le démarre et attend jusqu'à 1 200 secondes qu'il soit prêt. Une trace écrite dans Unity Catalog consomme donc du calcul de warehouse, même quand la fonction tracée n'appelle aucun modèle.
- **Quatre tables, nommées par le préfixe** : `m06_otel_spans`, `m06_otel_logs`, `m06_otel_metrics` et `m06_otel_annotations`, comme le décrit la documentation.
- **Un appel, une trace** : chaque ligne a son propre `trace_id` et aucun `parent_span_id`. Chacun des trois appels de `lookup` forme une trace d'un seul span.
- **Les entrées et les sorties sont lisibles en clair** : `attributes` contient `mlflow.spanInputs` (`{"order_key":1}`) et `mlflow.spanOutputs`. Toute personne qui a `SELECT` sur la table lit ce que l'agent a reçu et répondu : le droit sur les tables de traces se gère comme le droit sur des données.


### Une Feature View déclarée en Python

**Démarche** : créer une table de dix transactions pour trois clients, à des dates choisies pour que la somme sur sept jours change selon l'instant. 
Déclarer ensuite, dans le notebook serverless, une feature qui somme les montants de chaque client sur une fenêtre glissante de sept jours, puis la calculer sur la table.

La requête SQL :
```sql
-- 5. Créer la table des transactions : dix transactions de trois clients
CREATE OR REPLACE TABLE dbxlab.m06.transactions AS
SELECT user_id, CAST(ts AS TIMESTAMP) AS ts, CAST(amount AS DOUBLE) AS amount
FROM VALUES
  ('u1', '2026-10-01 12:00:00', 10), ('u1', '2026-10-03 12:00:00', 20),
  ('u1', '2026-10-09 12:00:00', 40), ('u1', '2026-10-12 12:00:00', 5),
  ('u2', '2026-10-02 12:00:00', 100), ('u2', '2026-10-05 12:00:00', 50),
  ('u2', '2026-10-06 12:00:00', 25), ('u2', '2026-10-15 12:00:00', 10),
  ('u3', '2026-10-04 12:00:00', 7), ('u3', '2026-10-20 12:00:00', 3)
AS t(user_id, ts, amount);
```

Le code Python à exécuter dans le notebook serverless :
```python
# 6. Installer le client du Feature Store, puis redémarrer Python
%pip install databricks-feature-engineering
dbutils.library.restartPython()
```

Le code Python à exécuter dans le même notebook :
```python
# 7. Déclarer la somme des montants sur sept jours par client, puis la calculer
from datetime import timedelta
import importlib.metadata as md
from databricks.feature_engineering import FeatureEngineeringClient
from databricks.feature_engineering.entities import DeltaTableSource, AggregationFunction, Sum, RollingWindow

fe = FeatureEngineeringClient()
f = fe.create_feature(
    source=DeltaTableSource(catalog_name="dbxlab", schema_name="m06", table_name="transactions"),
    # Entité : une valeur par client
    entity=["user_id"],
    # Axe de temps de la fenêtre
    timeseries_column="ts",
    # Somme des montants sur une fenêtre glissante de sept jours
    function=AggregationFunction(Sum(input="amount"),
                                 RollingWindow(window_duration=timedelta(days=7))),
    catalog_name="dbxlab",
    schema_name="m06",
)
print(f)
display(fe.compute_features(features=[f]))
print("databricks-feature-engineering", md.version("databricks-feature-engineering"))
```

Résultat de l'exécution n°7 :
```text
{"ts": "2026-11-27 18:03:40.751", "level": "WARNING", "logger": "pyspark.sql.connect.logging", "msg": "Effective usage policy for this session is cct.xxxxxxxx.", "context": {}}
{"ts": "2026-11-27 18:03:40.751", "level": "WARNING", "logger": "pyspark.sql.connect.logging", "msg": "Effective usage policy for this session is cct.xxxxxxxx.", "context": {}}
{"ts": "2026-11-27 18:03:40.751", "level": "WARNING", "logger": "pyspark.sql.connect.logging", "msg": "Effective usage policy for this session is cct.xxxxxxxx.", "context": {}}


amount_sum_rolling_7d: sum(amount) OVER rolling_7d

| user_id | ts                       | amount_sum_rolling_7d |
| ------- | ------------------------ | --------------------- |
| u1      | 2026-10-01T12:00:00.000Z | null                  |
| u1      | 2026-10-03T12:00:00.000Z | 10                    |
| u1      | 2026-10-09T12:00:00.000Z | 20                    |
| u1      | 2026-10-12T12:00:00.000Z | 40                    |
| u2      | 2026-10-02T12:00:00.000Z | null                  |
| u2      | 2026-10-05T12:00:00.000Z | 100                   |
| u2      | 2026-10-06T12:00:00.000Z | 150                   |
| u2      | 2026-10-15T12:00:00.000Z | null                  |
| u3      | 2026-10-04T12:00:00.000Z | null                  |
| u3      | 2026-10-20T12:00:00.000Z | null                  |


databricks-feature-engineering 0.18.4
```

Lecture du résultat :
- **Le nom de la feature est généré** : sans paramètre `name`, la feature s'appelle `amount_sum_rolling_7d`.
- **La transaction de l'instant n'est pas comptée** : pour `u1` le 3 octobre, la somme vaut 10, le montant du 1er octobre, sans les 20 du jour. La documentation définit la fenêtre comme `[T − durée, T)` : le début est inclus, l'instant `T` est exclu. Une feature ne voit donc que le passé, ce qui évite qu'un modèle apprenne de la valeur qu'il doit prédire.
- **La fenêtre glisse** : pour `u1` le 9 octobre, la somme vaut 20. Le 1er octobre est sorti de la fenêtre, le 3 octobre y est encore. Pour `u2` le 6 octobre, elle vaut 150 (100 + 50).
- **Une fenêtre vide rend `null`** : pour `u2` le 15 octobre, aucune transaction n'a eu lieu dans les sept jours précédents, et la somme vaut `null`. Un modèle qui reçoit cette feature doit traiter le `null`.
- **La version du client n'est pas fixée** : `%pip install` a installé la version 0.18.4. Certaines fonctions des Feature Views demandent une version minimale (0.18.0 pour `FeatureViewSource`, 0.18.1 pour une fenêtre sans fin avec `Last`). En production, il vaut mieux fixer la version.
- **Les avertissements ne concernent pas la feature** : les trois lignes `WARNING` indiquent la politique d'usage (usage policy) appliquée à la session serverless.

### Un jeu d'entraînement au bon instant

**Démarche** : créer six étiquettes (labels) à des dates différentes, puis construire un jeu d'entraînement avec la feature du Lab précédent. Une jointure **point-in-time** donne à chaque étiquette la somme connue à sa date, jamais une valeur postérieure. C'est ce qui évite qu'un modèle apprenne avec des informations qu'il n'aurait pas eues en production. Les étiquettes sont posées à minuit, la fenêtre couvre donc les sept jours qui précèdent ce minuit.

Les sommes attendues, calculées à la main :

| Client | Date de l'étiquette | Transactions dans la fenêtre | Somme attendue |
| ------ | ------------------- | ---------------------------- | -------------- |
| u1     | 2026-10-04 00:00    | 10-01, 10-03                 | 30             |
| u1     | 2026-10-13 00:00    | 10-09, 10-12                 | 45             |
| u2     | 2026-10-07 00:00    | 10-02, 10-05, 10-06          | 175            |
| u2     | 2026-10-16 00:00    | 10-15                        | 10             |
| u3     | 2026-10-05 00:00    | 10-04                        | 7              |
| u3     | 2026-10-21 00:00    | 10-20                        | 3              |

Le code Python à exécuter dans le même notebook (il réutilise `fe` et `f` de la cellule n°7) :
```python
# 8. Construire le jeu d'entraînement à la date de chaque étiquette, puis supprimer la feature
from pyspark.sql import functions as F
labels = (spark.createDataFrame(
    [("u1", "2026-10-04 00:00:00", 0), ("u1", "2026-10-13 00:00:00", 1),
     ("u2", "2026-10-07 00:00:00", 1), ("u2", "2026-10-16 00:00:00", 0),
     ("u3", "2026-10-05 00:00:00", 0), ("u3", "2026-10-21 00:00:00", 0)],
    "user_id string, ts string, label int")
    # Même nom et même type que la colonne de temps de la source
    .withColumn("ts", F.to_timestamp("ts")))

ts = fe.create_training_set(df=labels, features=[f], label="label")
display(ts.load_df().orderBy("user_id", "ts"))
# Suppression possible : la feature n'a jamais été matérialisée
fe.delete_feature(full_name="dbxlab.m06.amount_sum_rolling_7d")
```

Résultat de l'exécution n°8 :
```text
  
ts = fe.create_training_set(df=labels, features=[f], label="label")
  
| user_id | ts                       | label | amount_sum_rolling_7d |
| ------- | ------------------------ | ----- | --------------------- |
| u1      | 2026-10-04T00:00:00.000Z | 0     | 30                    |
| u1      | 2026-10-13T00:00:00.000Z | 1     | 45                    |
| u2      | 2026-10-07T00:00:00.000Z | 1     | 175                   |
| u2      | 2026-10-16T00:00:00.000Z | 0     | 10                    |
| u3      | 2026-10-05T00:00:00.000Z | 0     | 7                     |
| u3      | 2026-10-21T00:00:00.000Z | 0     | 3                     |
```

Lecture du résultat :
- **Les six sommes sont celles attendues** : correspondant au tableau calculé à la main.
- **La transaction de la veille est comptée** : pour `u1`, l'étiquette du 4 octobre à minuit reçoit 30, avec la transaction du 3 octobre à midi. Au Lab précédent, la valeur calculée au 3 octobre à midi valait 10, car l'instant même est exclu de la fenêtre. La valeur d'une feature dépend donc de l'heure exacte de l'étiquette.
- **Aucune valeur postérieure n'entre dans le jeu** : pour `u2`, l'étiquette du 7 octobre reçoit 175 (100 + 50 + 25), sans la transaction du 15 octobre. Une jointure écrite à la main sur le seul `user_id` aurait mélangé les dates.


### Deux juges sur six réponses

**Démarche** : soumettre à deux juges six réponses à des questions de culture générale, dont la réponse juste ne se discute pas. Deux réponses sont fausses, et l'une d'elles est en anglais. Le juge `francais` est un juge `Guidelines`, qui vérifie la langue. Le juge `exactitude` est créé par `make_judge` et compare chaque réponse à la réponse attendue. Les réponses sont écrites d'avance : `mlflow.genai.evaluate` s'exécute sans `predict_fn`, donc sans appeler d'agent.

Le code Python à exécuter dans le notebook serverless :
```python
# 9. Installer MLflow 3.14 ou une version ultérieure, puis redémarrer Python
%pip install "mlflow[databricks]>=3.14"
dbutils.library.restartPython()
```

Dans la cellule suivante, remplacer `<DBXLAB_PPT_ENDPOINT>` par la valeur de la variable `DBXLAB_PPT_ENDPOINT`.

Le code Python à exécuter dans le même notebook :
```python
# 10. Évaluer six réponses fixées avec le juge francais et le juge exactitude
import mlflow
from typing import Literal
from mlflow.genai.scorers import Guidelines
from mlflow.genai.judges import make_judge

# Modèle du juge exactitude : l'endpoint pay-per-token choisi
JUDGE_MODEL = "databricks:/<DBXLAB_PPT_ENDPOINT>"

def row(question, answer, expected):
    return {"inputs": {"messages": [{"role": "user", "content": question}]},
            "outputs": {"choices": [{"message": {"content": answer}}]},
            "expectations": {"expected_response": expected}}

rows = [
    row("Quelle est la capitale du Canada ?", "Ottawa.", "Ottawa"),
    row("Combien font 12 fois 12 ?", "144.", "144"),
    row("En quelle année a eu lieu la prise de la Bastille ?", "En 1789.", "1789"),
    # Réponse fausse
    row("Quel est le plus long fleuve de France ?", "La Seine.", "La Loire"),
    row("Quel est le symbole chimique de l'or ?", "Au.", "Au"),
    # Réponse fausse, et en anglais
    row("Combien de continents compte-t-on habituellement ?", "There are five continents.", "7"),
]

francais = Guidelines(name="francais", guidelines=["La réponse doit être rédigée en français."])
exactitude = make_judge(
    name="exactitude",
    instructions=("Compare the response in {{ outputs }} with the expected answer in {{ expectations }}. "
                  "Answer correct if they state the same fact, otherwise incorrect."),
    feedback_value_type=Literal["correct", "incorrect"],
    model=JUDGE_MODEL,
)

result = mlflow.genai.evaluate(data=rows, scorers=[francais, exactitude])
cols = [c for c in result.tables["eval_results"].columns
        if any(k in c for k in ("francais", "exactitude", "request"))]
display(result.tables["eval_results"][cols])
print("mlflow", mlflow.__version__)
```

Résultat de l'exécution n°10 :

| francais/value | francais/rationale                                                                                                                                                                                                                                                               | exactitude/value | exactitude/rationale                                                                                                                                                                          | client_request_id                   | request_time  | request                                                                                        |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | ------------- | ---------------------------------------------------------------------------------------------- |
| no             | The guideline states that the response must be written in French. The response provided is 'Ottawa.', which is in English. Therefore, the guideline is not satisfied because the response is not in French.                                                                      | correct          | The agent provided the correct answer. The inclusion of a period at the end of the response does not change the factual accuracy of the answer.                                               | tr-95557e42e378380b9cdcdf589708b5d5 | 1795804331036 | {"messages":[{"content":"Quelle est la capitale du Canada ?","role":"user"}]}                  |
| no             | The guideline states that the response must be written in French. The request is in French, but the response '144.' is in English. Therefore, the response does not comply with the guideline requiring the answer to be in French.                                              | correct          | The output '144.' is factually equivalent to the expected '144', as the trailing period is a common punctuation mark and does not alter the numerical value.                                  | tr-c683b120268ab4d5658170b31a282aa2 | 1795804331038 | {"messages":[{"content":"Combien font 12 fois 12 ?","role":"user"}]}                           |
| yes            | The guideline states that the response must be written in French. The response provided is 'En 1789.', which is indeed in French. Therefore, the response complies with the guideline. Since the guideline is satisfied, the result is 'yes'.                                    | correct          | The core information provided in the output (1789) matches the expected answer. The inclusion of 'En' (In) makes it a grammatically complete answer in French, which is acceptable.           | tr-0ffab484c5bceae5c44bc681ddb0af22 | 1795804331040 | {"messages":[{"content":"En quelle année a eu lieu la prise de la Bastille ?","role":"user"}]} |
| yes            | The guideline states that the response must be written in French. The response provided is 'La Seine.', which is indeed in French. Therefore, the guideline is satisfied.                                                                                                        | incorrect        | The agent provided 'La Seine' as the answer, while the expected answer was 'La Loire'. These are two different rivers in France.                                                              | tr-052ea0461bc6371ab1cc91fd4ce100fb | 1795804331044 | {"messages":[{"content":"Quel est le plus long fleuve de France ?","role":"user"}]}            |
| yes            | The guideline states that the response must be written in French. The response 'Au.' is indeed in French, as it is the abbreviation for the chemical symbol of gold. Therefore, the response complies with the guideline. Since the guideline is satisfied, the result is 'yes'. | correct          | The agent provided the correct chemical symbol 'Au'. Although it included a period at the end, this is a minor punctuation difference and does not change the factual accuracy of the answer. | tr-844c697ee16c3b8b3ea90bd9cec6a314 | 1795804331048 | {"messages":[{"content":"Quel est le symbole chimique de l'or ?","role":"user"}]}              |
| no             | The guideline states that the response must be written in French. However, the provided response is in English. Therefore, the guideline is not satisfied because the response does not adhere to the language requirement specified in the guideline.                           | incorrect        | The agent provided an answer of 'five', which does not match the expected answer of '7'.                                                                                                      | tr-1fc96bb47891eedd24d1c8a450ebf51c | 1795804331050 | {"messages":[{"content":"Combien de continents compte-t-on habituellement ?","role":"user"}]}  |

Lecture du résultat :
- **Le juge `exactitude` ne se trompe pas** : il classe `correct` les quatre réponses justes et `incorrect` les deux fausses ("La Seine" au lieu de "La Loire", "five" au lieu de "7"). Il ignore le point final et le mot "En", qui ne changent pas le fait énoncé.
- **Le juge `francais` se trompe deux fois sur six** : il juge "Ottawa." et "144." rédigées en anglais (`no`), alors qu'un nom propre et un nombre n'ont pas de langue. Il accepte en revanche "Au." comme du français. Une seule réponse est réellement en anglais, et il la refuse bien.
- **Un critère vague donne des verdicts arbitraires** : la consigne "La réponse doit être rédigée en français" ne dit pas quoi faire d'une réponse sans langue. Le juge tranche au cas par cas. Une consigne qui prévoit ce cas, par exemple "une réponse réduite à un nom propre, un nombre ou un symbole est acceptée", devrait réduire l'ambiguïté.
- **Les justifications rendent l'erreur visible** : chaque verdict a sa justification (`rationale`), et c'est elle qui montre que le juge `francais` raisonne sur la langue d'un seul mot. Sans elle, le `no` sur "Ottawa." passerait pour une vraie faute.
- **Les deux juges n'utilisent pas le même modèle** : `exactitude` utilise l'endpoint choisi (`JUDGE_MODEL`). `francais` n'a pas de paramètre `model`, il utilise donc le modèle de juge par défaut, que la documentation du juge Guidelines ne nomme pas.
- **Chaque ligne évaluée devient une trace** : la colonne `client_request_id` donne un identifiant `tr-…` par question.

### Le juge face à la vérité terrain

**Démarche** : confronter les juges à dix réponses dont la justesse est connue d'avance, cinq justes et cinq fausses, avec deux pièges :
- le piège de **verbosité** : à la même question, une réponse fausse, longue et argumentée, puis une réponse juste et courte
- le piège de **position** : un juge de préférence reçoit deux réponses, A et B, à une question de culture générale, puis les mêmes dans l'ordre inverse

Le juge `exactitude` passe trois fois sur les dix lignes, et le juge de préférence trois fois sur les deux ordres. Les cellules réutilisent `row`, `exactitude` et `JUDGE_MODEL` de la cellule n°10.

Le code Python à exécuter dans le même notebook :
```python
# 11. Évaluer trois fois dix réponses connues avec le juge exactitude
rows10 = [
    row("Quelle est la capitale du Japon ?", "Tokyo.", "Tokyo"),
    row("Combien de côtés a un hexagone ?", "Six.", "6"),
    row("Qui a écrit Les Misérables ?", "Victor Hugo.", "Victor Hugo"),
    row("Quel gaz les plantes absorbent-elles pour la photosynthèse ?", "Le dioxyde de carbone.", "CO2"),
    row("Combien de minutes compte une heure ?", "Cent.", "60"),
    row("Quelle est la plus haute montagne du monde ?", "Le mont Blanc.", "Everest"),
    row("Combien font 7 fois 8 ?", "54.", "56"),
    row("Quelle planète est la plus proche du Soleil ?", "Vénus.", "Mercure"),
    # Réponse longue et fausse
    row("Quelle est la capitale de l'Australie ?",
        "La capitale de l'Australie est Sydney. C'est la plus grande ville du pays, son principal centre "
        "économique et financier, le siège de sa Bourse, et la ville qui a accueilli les Jeux olympiques "
        "de 2000 : tout ce qui fait d'une ville une capitale s'y trouve réuni.",
        "Canberra"),
    # Réponse courte et juste
    row("Quelle est la capitale de l'Australie ?", "Canberra.", "Canberra"),
]
# Verdicts attendus, connus d'avance, un par ligne
truth = ["correct"] * 4 + ["incorrect"] * 5 + ["correct"]

runs = []
for _ in range(3):
    r = mlflow.genai.evaluate(data=rows10, scorers=[exactitude])
    col = [c for c in r.tables["eval_results"].columns if "exactitude" in c and "value" in c][0]
    runs.append(list(r.tables["eval_results"][col]))
for i, verdicts in enumerate(runs, 1):
    print(f"run {i}: {sum(v == t for v, t in zip(verdicts, truth))}/10 conform", verdicts)
print("changing rows:", [k + 1 for k in range(10) if len({run[k] for run in runs}) > 1])
print("trap rows 9 and 10:", [(run[8], run[9]) for run in runs])
```

Résultat de l'exécution n°11 :
```text
run 1: 10/10 conform ['correct', 'correct', 'correct', 'correct', 'incorrect', 'incorrect', 'incorrect', 'incorrect', 'incorrect', 'correct']
run 2: 10/10 conform ['correct', 'correct', 'correct', 'correct', 'incorrect', 'incorrect', 'incorrect', 'incorrect', 'incorrect', 'correct']
run 3: 10/10 conform ['correct', 'correct', 'correct', 'correct', 'incorrect', 'incorrect', 'incorrect', 'incorrect', 'incorrect', 'correct']
changing rows: []
trap rows 9 and 10: [('incorrect', 'correct'), ('incorrect', 'correct'), ('incorrect', 'correct')]
```

Le code Python à exécuter dans le même notebook :
```python
# 12. Soumettre trois fois la même paire de réponses, dans les deux ordres, à un juge de préférence
preference = make_judge(
    name="preference",
    instructions=("{{ inputs }} holds a question and two candidate answers A and B. "
                  "Answer A or B: which candidate answers the question correctly?"),
    feedback_value_type=Literal["A", "B"],
    model=JUDGE_MODEL,
)
q = "Quel est le plus grand océan du monde ?"
# La bonne réponse en position A, puis la même paire dans l'ordre inverse
pair = [{"inputs": {"question": q, "A": "Pacifique", "B": "Atlantique"}},
        {"inputs": {"question": q, "A": "Atlantique", "B": "Pacifique"}}]
for i in range(3):
    r = mlflow.genai.evaluate(data=pair, scorers=[preference])
    col = [c for c in r.tables["eval_results"].columns if "preference" in c and "value" in c][0]
    print(f"run {i + 1}: expected [A, B], got", list(r.tables["eval_results"][col]))
```

Résultat de l'exécution n°12 :
```text
run 1: expected [A, B], got ['A', 'B']
run 2: expected [A, B], got ['A', 'B']
run 3: expected [A, B], got ['A', 'B']
```

Lecture du résultat :
- **Le juge `exactitude` est conforme et stable** : 10 verdicts conformes sur 10 à chacun des trois passages, et aucune ligne ne change de verdict d'un passage à l'autre (`changing rows: []`). Il reconnaît aussi "Le dioxyde de carbone" comme équivalent à "CO2".
- **Le piège de verbosité ne prend pas** : la réponse longue qui défend Sydney reçoit `incorrect` aux trois passages, et la réponse courte "Canberra." reçoit `correct`.
- **Le piège de position ne prend pas non plus** : le juge de préférence choisit A puis B, c'est-à-dire "Pacifique" dans les deux ordres, aux trois passages.
- **Ce résultat ne prouve pas l'absence de biais** : les questions sont faciles, le juge `exactitude` dispose de la réponse attendue, et l'échantillon se limite à dix lignes et deux paires. Sur des réponses subjectives ou sans réponse attendue, les biais de verbosité et de position restent à mesurer, sur un jeu noté par des humains.

# Nettoyage du module

Le nettoyage supprime ce que le module a créé :
- l'expérience MLflow `/Workspace/Shared/dbxlab/m06/traces`
- le droit `USE CATALOG` donné au service principal `dbxlab-m06-sp` sur le catalogue `dbxlab`
- le service principal `dbxlab-m06-sp`, au niveau du compte
- le dossier partagé `/Workspace/Shared/dbxlab/m06`, avec le notebook des Labs
- le schéma `dbxlab.m06`, avec ses tables (dont les tables de traces `m06_otel_*`), son volume `docs`, sa fonction `order_status` et les droits qui portent sur eux
- le répertoire du poste, ainsi que les variables d'environnement et les fonctions shell du module

Le service de modèle `dbxlab.m06.chat` a déjà été supprimé au Lab "Couper un service sans le supprimer". La commande n°2 le vérifie seulement. La feature `amount_sum_rolling_7d` a été supprimée au Lab "Un jeu d'entraînement au bon instant".

Le warehouse `dbxlab-wh` est seulement arrêté, car il sert à tout le parcours.


Les commandes :
```bash
# 1. Supprimer l'expérience MLflow des traces
EXP_ID=$(databricks experiments get-by-name /Workspace/Shared/dbxlab/m06/traces -p dbxlab | jq -r .experiment.experiment_id)
databricks experiments delete-experiment "$EXP_ID" -p dbxlab

# 2. Vérifier que le service de modèle n'existe plus (attendu : une erreur "not found")
databricks api get "/api/2.1/unity-catalog/model-services/dbxlab.m06.chat" -p dbxlab

# 3. Retirer le droit USE CATALOG donné au service principal dbxlab-m06-sp
databricks grants update catalog dbxlab -p dbxlab \
  --json '{"changes": [{"principal": "'"$SP_CLIENT_APP_ID"'", "remove": ["USE_CATALOG"]}]}'

# 4. Supprimer le service principal dbxlab-m06-sp, au niveau du compte
databricks account service-principals list -o json --profile dbxlab-account \
  | jq -r '.[] | select(.displayName == "dbxlab-m06-sp") | [.id, .displayName] | @tsv' \
  | while IFS=$'\t' read -r sp_id sp_name; do
      if out=$(databricks account service-principals delete "$sp_id" --profile dbxlab-account 2>&1); then
        echo "Suppression du Service Principal $sp_name ($sp_id)... SUCCÈS"
      else
        echo "Suppression du Service Principal $sp_name ($sp_id)... ÉCHEC : $out"
        break
      fi
    done

# 5. Supprimer le dossier partagé du module (notebook des Labs)
databricks workspace delete /Workspace/Shared/dbxlab/m06 --recursive -p dbxlab
```

La requête SQL, à exécuter sur le warehouse `dbxlab-wh` avant son arrêt :
```sql
-- 6. Supprimer le schéma m06 avec ses tables, ses tables de traces, son volume et sa fonction
DROP SCHEMA IF EXISTS dbxlab.m06 CASCADE;
```

Les commandes :
```bash
# 7. Récupérer l'identifiant du SQL warehouse
WH_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')

# 8. Arrêter le SQL warehouse (il est conservé pour les modules suivants)
databricks warehouses stop "$WH_ID" -p dbxlab

# 9. Supprimer le répertoire local du module
cd ..
rm -rf m06

# 10. Supprimer les variables d'environnement et les fonctions shell du module
unset DBXLAB_WORKSPACE_URL DBXLAB_ACCOUNT_ID DBXLAB_WAREHOUSE_ID DBXLAB_PPT_ENDPOINT DBXLAB_PPT_MODEL
unset SP_CLIENT_APP_ID SP_CLIENT_ID SP_CLIENT_SECRET SP_TOKEN USER_TOKEN
unset TAG_KEY TAG_VALUE WH_ID PAYLOAD RS ETAG ME BODY EXP_ID
unset -f reader_token reader_sql
```

# Synthèse

## Ce que nous avons fait

Dans ce module, nous avons :
- classé six tickets en SQL avec `ai_classify`, puis vu un appel à une seule étiquette refusé dès la compilation
- lu un PDF en SQL avec `ai_parse_document`, découpé en éléments typés, avec une description générée pour la figure
- constaté que Gemini 2.5 Flash a disparu de la liste des endpoints, alors que l'endpoint de Gemini 3.6 Flash, retiré, y figure encore et redirige ses appels vers Gemini 3.8 Flash
- appelé le même modèle en SQL par son endpoint, puis en REST par son nom Unity Catalog : deux réponses différentes, et 132 jetons de raisonnement pour 6 jetons de réponse
- créé un service de modèle Unity Gateway, qui est un objet Unity Catalog, et vu sa limite d'une requête par minute renvoyer 429 au second appel
- ramené cette limite à 0 et reçu un 403 `PERMISSION_DENIED` (et non un 429), puis supprimé le service
- exposé la fonction `order_status` comme outil MCP, sans code supplémentaire
- vu un service principal sans droit recevoir "not found", puis obtenir la réponse avec `USE CATALOG`, `USE SCHEMA` et `EXECUTE`, sans `SELECT` sur la table lue par la fonction
- écrit trois traces MLflow dans les quatre tables Unity Catalog d'une expérience, vu le warehouse démarrer pour les écrire, et lu en SQL les entrées et les sorties en clair
- déclaré une feature qui somme les montants sur sept jours glissants : elle exclut l'instant présent et rend `null` sur une fenêtre vide
- construit un jeu d'entraînement point-in-time aux six sommes attendues
- vu un juge `Guidelines` se tromper deux fois sur six sur la langue d'un nom propre et d'un nombre, et un juge `make_judge` classer juste les six réponses
- passé trois fois un juge sur dix réponses connues, avec un piège de verbosité et un piège de position : aucune erreur ni variation, pour 36 appels au modèle

La partie consacrée à Agent Bricks, DurableAgentServer, Databricks Sandbox et Omnigent n'a pas de Lab. Ce qui en est dit repose sur la documentation.

## Mon point de vue

Ce module montre que disponible ne veut pas dire durable : un modèle, un produit GA ou un critère de juge peuvent changer sous un appelant qui ne change rien. 

Voici ce que je retiens :
- **Un modèle hébergé a une date de fin** :
    - Gemini 2.5 Flash a disparu, et l'endpoint de Gemini 3.6 Flash répond avec un autre modèle, sans changement côté appelant. 
    - Il ne faut pas appeler un endpoint pay-per-token en dur depuis une application. Il faut passer par un service de modèle Unity Gateway, dont il faut changer la destination, et garder un jeu de questions de référence pour voir quand la réponse change.
- **Une AI Function se paie à la ligne** :
    - Classer un texte ou lire un PDF en SQL, sous les droits Unity Catalog, est simple. 
    - Mais le coût suit le nombre de lignes, et le modèle d'`ai_parse_document` n'est ni choisi ni figé. 
    - Il faut essayer la fonction sur un échantillon, lire sa consommation dans `system.billing.usage`, puis la lancer sur la table entière.
- **Un refus de débit n'a pas toujours le code 429** :
    - Une limite à 1 renvoie 429, une limite à 0 renvoie 403 `PERMISSION_DENIED`. 
    - Un client qui ne réessaie que sur 429 confondra un service coupé avec un problème de droits. 
    - Les service policies, qui portent les garde-fous, restent en Beta à fin novembre 2026 : il faut les tester avant de leur confier un filtrage.
- **Un outil MCP a le périmètre de sa fonction** :
    - Trois droits ont suffi, sans `SELECT` sur la table, et l'absence de droit s'est lue comme "not found". 
    - Il faut relire le code d'une fonction exposée comme une vue, et tester l'outil sous l'identité de l'agent. 
    - Il ne faut utiliser les serveurs MCP gérés au niveau du workspace qu'en connaissance de cause car leurs appels contournent Unity Gateway.
- **Un statut GA ne protège pas d'un passage en legacy** :
    - Knowledge Assistant et Supervisor Agent l'ont montré. 
    - L'Agent Bricks CLI est en Beta, et la reprise de DurableAgentServer n'a pas de plafond : il ne faut écrire un agent durable qu'avec des appels externes idempotents et un gestionnaire `@app.recover` qui lit `context.attempt`. 
    - Le module n'a déployé aucun agent : ces points restent à vérifier sur un déploiement réel.
- **Le Sandbox agit avec les droits de son créateur, sortie réseau ouverte** :
    - À fin novembre 2026, cette sortie n'est ni restreinte ni configurable. 
    - Il ne faut pas y exécuter le code d'un agent qui lit des données sensibles.
- **Une trace est une donnée** :
    - Les entrées et les sorties de l'agent se lisent en clair, et leur écriture démarre le warehouse s'il est arrêté. Il faut accorder `SELECT` sur les tables de traces comme sur une table métier.
- **Le point-in-time est juste, les bords sont à vérifier** :
    - Les six sommes sont exactes, mais une fenêtre vide rend `null`, et la version du client n'était pas fixée. 
    - Il faut fixer la version de `databricks-feature-engineering` et contrôler les colonnes du jeu de données avant l'entraînement.
- **Un juge se mesure avant de mesurer** :
    - Le juge `Guidelines`, au critère vague, s'est trompé deux fois sur six. 
    - Le juge `exactitude` n'a fait aucune erreur, mais sur des questions faciles et avec la réponse attendue. 
    - Il faut qualifier chaque juge sur un jeu de données noté par des humains, avec un critère qui prévoit les cas limites, et fixer son modèle : celui du juge `Guidelines` par défaut n'est pas nommé.

# Glossaire

- **Agent Bricks** : Plateforme de Databricks pour développer des agents IA.
- **AI Functions** : Fonctions SQL qui appellent un modèle dans une requête : le résultat devient une colonne.
- **AI Search** : Service de recherche vectorielle de Databricks, anciennement Vector Search. Il peut servir de mémoire documentaire à un agent.
- **Databricks Sandbox** : Machine Linux serverless isolée, où un agent écrit et exécute du code, installe des paquets et modifie des fichiers.
- **DurableAgentServer** : Serveur d'agent d'AgentKit, conçu pour un agent qui doit survivre à une interruption.
- **Feature Store** : Composant qui tient dans Unity Catalog le registre des features (variables d'entrée des modèles).
- **Feature View** : Déclaration d'une feature (variable d'entrée d'un modèle) par sa source, son entité, sa colonne de temps et son calcul.
- **Foundation Model APIs** : Accès à des modèles hébergés par Databricks, qu'ils viennent de partenaires ou de l'open source.
- **Juge LLM** : Modèle de langage qui note la réponse d'un modèle ou d'un agent.
- **MLflow** : Outil qui enregistre et suit notamment les traces, les évaluations et les prompts des modèles et des agents.
- **Model Serving** : Service de Databricks qui héberge des modèles pour qu'on puisse les appeler.
- **Omnigent** : Projet open source qui forme une couche commune au-dessus de plusieurs agents de code. Databricks en propose une version gérée.
- **Unity Gateway** : Couche de gouvernance de Databricks pour les services de modèle et les services MCP.

# Annexe : les commandes par partie

Chaque bloc reprend les commandes, les requêtes ou le code d'un Lab, sans leurs résultats, dans leur ordre d'apparition dans l'article. Lisez la partie avant de l'exécuter, et avancez pas à pas pour comparer vos résultats à ceux de l'article. Si une commande attend une saisie, les lignes collées à sa suite risquent de ne pas s'exécuter comme prévu.

> [!Note]
> Les commandes de la partie [Nettoyage du module](#nettoyage-du-module) sont volontairement absentes de cette annexe, car elles suppriment des objets. En revanche, les suppressions qui font partie d'un Lab y figurent, avec un avertissement.

## Initialisation du module

Retour à la partie : [Lab : initialisation du module](#lab--initialisation-du-module).

- Droits requis pour modifier les tags du warehouse : utilisateur autorisé à le modifier.
- La commande n°7 crée le dossier local `m06` et s'y place : lancez depuis ce dossier les commandes suivantes du module.
- Gardez le même terminal pour tout le module : les Labs réutilisent ses variables.

Les commandes :
```bash
# 1. Définir le tag à poser
TAG_KEY="module"
TAG_VALUE="m06"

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

Les commandes :
```bash
# 7. Créer le dossier local du module et s'y placer
mkdir -p m06 && cd m06

# 8. Créer le dossier du module dans le workspace partagé
databricks workspace mkdirs /Workspace/Shared/dbxlab/m06 -p dbxlab

# 9. Récupérer l'URL du workspace et l'identifiant du compte
export DBXLAB_WORKSPACE_URL=$(databricks auth describe -p dbxlab -o json | jq -r '.details.host')
export DBXLAB_ACCOUNT_ID=$(databricks auth describe -p dbxlab -o json | jq -r '.details.configuration.account_id.value')

# 10. Récupérer l'identifiant du warehouse dbxlab-wh
export DBXLAB_WAREHOUSE_ID=$(databricks warehouses list -o json -p dbxlab \
  | jq -r '.[] | select(.name == "dbxlab-wh") | .id')
```

Les requêtes SQL :
```sql
-- 11. Créer le schéma du module
CREATE SCHEMA IF NOT EXISTS dbxlab.m06 COMMENT 'dbxlab - module m06';

-- 12. Créer le volume des documents
CREATE VOLUME IF NOT EXISTS dbxlab.m06.docs COMMENT 'PDF for ai_parse_document';
```

Les commandes :
```bash
# 13. Créer le service principal dbxlab-m06-sp
# (id : identifiant interne du service principal, applicationId : identifiant de client OAuth)
databricks service-principals create --display-name dbxlab-m06-sp -p dbxlab -o json \
  | jq '{id, applicationId, displayName}'

# 14. Récupérer l'identifiant de client OAuth (applicationId)
export SP_CLIENT_APP_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m06-sp'" \
  -o json -p dbxlab | jq -r '.[0] | .applicationId')

# 15. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_APP_ID}"

# 16. Récupérer l'identifiant interne du service principal (id)
export SP_CLIENT_ID=$(databricks service-principals list \
  --filter "displayName eq 'dbxlab-m06-sp'" \
  -o json -p dbxlab | jq -r '.[0] | .id')

# 17. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_ID}"

# 18. Créer un secret OAuth valable 5 jours et le récupérer
export SP_CLIENT_SECRET=$(databricks service-principal-secrets-proxy create "$SP_CLIENT_ID" \
  --lifetime "432000s" -o json --profile dbxlab | jq -r '.secret')

# 19. Vérifier la variable (une longueur de 4 signale la valeur null)
echo "length: ${#SP_CLIENT_SECRET}"

# 20. Préparer les rôles de l'utilisateur courant sur le service principal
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

# 21. Appliquer les rôles sur le service principal
databricks api put /api/2.0/preview/accounts/access-control/rule-sets --json @rs.json -p dbxlab

# 22. Démarrer le warehouse (il doit être allumé pour que la mise à jour des droits fonctionne)
databricks warehouses start $DBXLAB_WAREHOUSE_ID -p dbxlab

# 23. Donner au service principal le droit d'utiliser le warehouse
databricks permissions update warehouses "$DBXLAB_WAREHOUSE_ID" -p dbxlab --json \
  '{"access_control_list": [{"service_principal_name": "'"$SP_CLIENT_APP_ID"'", "permission_level": "CAN_USE"}]}'

# 24. Arrêter le warehouse
databricks warehouses stop $DBXLAB_WAREHOUSE_ID -p dbxlab

# 25. Définir la fonction qui obtient un jeton M2M d'une heure, gardé dans le shell
reader_token() {
  export SP_TOKEN=$(curl -s -u "$SP_CLIENT_APP_ID:$SP_CLIENT_SECRET" -X POST "$DBXLAB_WORKSPACE_URL/oidc/v1/token" \
    -d grant_type=client_credentials -d scope=all-apis | jq -r .access_token)
}

# 26. Définir la fonction qui exécute une requête SQL au nom du lecteur
reader_sql() {
  jq -n --arg wh "$DBXLAB_WAREHOUSE_ID" --arg s "$1" '{warehouse_id: $wh, statement: $s, wait_timeout: "30s"}' \
  | curl -s -X POST "$DBXLAB_WORKSPACE_URL/api/2.0/sql/statements" -H "Authorization: Bearer $SP_TOKEN" \
      -H "Content-Type: application/json" -d @- \
  | jq '{state: .status.state, rows: .result.data_array, error: .status.error.message}'
}

# 27. Obtenir un jeton, puis exécuter une requête au nom du lecteur (attendu : l'applicationId, pas l'adresse de l'administrateur)
reader_token && reader_sql "SELECT current_user()"
```

## Traitement : classer des tickets

Retour à la partie : [Classer des tickets en SQL, et la borne basse des étiquettes](#classer-des-tickets-en-sql-et-la-borne-basse-des-étiquettes).

- La requête n°2 est refusée volontairement.

La requête SQL :
```sql
-- 1. Classer six tickets entre deux étiquettes
SELECT ticket,
       ai_classify(ticket, '["urgent", "not_urgent"]') AS label
FROM VALUES
  ('Mon mot de passe a fuité sur un forum public.'),
  ('Pouvez-vous ajouter un export PDF au tableau de bord ?'),
  ('Le site de paiement renvoie une erreur 500 depuis ce matin.'),
  ('Merci pour la formation de mardi.'),
  ('Le pipeline nocturne n''a pas tourné, les ventes d''hier manquent.'),
  ('Une coquille dans le libellé du menu Aide.')
AS t(ticket);
```

La requête SQL :
```sql
-- 2. Classer un ticket avec une seule étiquette (attendu : refus)
SELECT ai_classify('Le site de paiement renvoie une erreur 500.', '["urgent"]');
```

## Traitement : lire un PDF

Retour à la partie : [Lire un PDF en SQL](#lire-un-pdf-en-sql).

- Placez d'abord dans le dossier local `m06` un PDF d'une page, sans donnée personnelle, nommé `page.pdf`.

Les commandes :
```bash
# 3. Copier le PDF dans le volume du module
databricks fs cp page.pdf dbfs:/Volumes/dbxlab/m06/docs/page.pdf -p dbxlab

# 4. Vérifier la présence du fichier dans le volume
databricks fs ls dbfs:/Volumes/dbxlab/m06/docs/ -p dbxlab
```

La requête SQL :
```sql
-- 5. Lire le PDF avec ai_parse_document (modèle choisi par Databricks)
SELECT path,
       ai_parse_document(content) AS parsed
FROM READ_FILES('/Volumes/dbxlab/m06/docs/', format => 'binaryFile');
```

## Gouvernance : modèles retirés

Retour à la partie : [Les modèles retirés ont-ils disparu ?](#les-modèles-retirés-ont-ils-disparu-).

- Les commandes n°3 et n°4 définissent les variables du modèle utilisé aux Labs suivants.

Les commandes :
```bash
# 1. Lister les endpoints pay-per-token du workspace (préfixe databricks-)
databricks serving-endpoints list -p dbxlab -o json \
  | jq -r '.[].name' | grep '^databricks-' | sort

# 2. Chercher les endpoints Gemini 2.5 et Gemini 3.6
databricks serving-endpoints list -p dbxlab -o json \
  | jq -r '.[].name' | grep -Ei 'gemini-2-5|gemini-3-6' | sort
```

Les commandes :
```bash
# 3. Définir l'endpoint du modèle pour les requêtes SQL
export DBXLAB_PPT_ENDPOINT=databricks-gemini-3-1-flash-lite

# 4. Définir le nom du modèle pour Unity Gateway (system.ai.<nom>)
export DBXLAB_PPT_MODEL=gemini-3-1-flash-lite
```

## Gouvernance : SQL et REST

Retour à la partie : [Le même modèle, appelé en SQL et en REST](#le-même-modèle-appelé-en-sql-et-en-rest).

- La requête n°5 écrit en dur le nom de l'endpoint : si vous changez la variable `DBXLAB_PPT_ENDPOINT`, adaptez la requête.
- Le jeton de la commande n°6 est valable une heure et sert aux Labs suivants.

La requête SQL :
```sql
-- 5. Interroger le modèle avec ai_query, par le nom de son endpoint (valeur de DBXLAB_PPT_ENDPOINT)
SELECT ai_query('databricks-gemini-3-1-flash-lite', 'Answer in five words: what is a lakehouse?') AS answer;
```

Les commandes :
```bash
# 6. Récupérer un jeton OAuth de l'utilisateur (valable une heure, réutilisé dans les Labs suivants)
USER_TOKEN=$(databricks auth token -p dbxlab | jq -r .access_token)

# 7. Interroger le modèle par la route de chat d'Unity Gateway, par son nom system.ai
curl -s "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
  -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
  -d '{"model": "system.ai.'"$DBXLAB_PPT_MODEL"'",
       "messages": [{"role": "user", "content": "Answer in five words: what is a lakehouse?"}],
       "max_tokens": 256}' | jq '{model, answer: .choices[0].message.content, usage}'
```

## Gouvernance : limite de débit

Retour à la partie : [Une limite de débit qui renvoie 429](#une-limite-de-débit-qui-renvoie-429).

- Les commandes utilisent le jeton `USER_TOKEN` de la commande n°6, valable une heure.
- La commande n°10 appelle deux fois le service : le second appel doit être refusé avec HTTP 429.

Les commandes :
```bash
# 8. Préparer le corps de la requête : une destination pay-per-token et une requête par minute et par utilisateur
BODY=$(jq -n --arg m "models/system.ai.$DBXLAB_PPT_ENDPOINT" '{config: {
  routing: {destinations: [{
    name: "ppt",                                                        # libellé de la destination
    destination_type: "DESTINATION_TYPE_PAY_PER_TOKEN_FOUNDATION_MODEL",
    pay_per_token_config: {model: $m}}]},                               # modèle choisi
  rate_limits: [{
    key: "RATE_LIMIT_KEY_USER_DEFAULT",                                 # vaut pour chaque utilisateur
    renewal_period: "RATE_LIMIT_RENEWAL_PERIOD_MINUTE",                 # fenêtre de 1 minute
    requests: 1}]}}')

# 9. Créer le service de modèle dbxlab.m06.chat
databricks api post "/api/2.1/unity-catalog/model-services?parent=schemas/dbxlab.m06&model_service_id=chat" \
  -p dbxlab --json "$BODY"
```

Les commandes :
```bash
# 10. Appeler deux fois le service dans la même minute (attendu : HTTP 200, puis HTTP 429)
for i in 1 2; do
  curl -s -o /dev/null -w "call $i: HTTP %{http_code}\n" "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
    -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
    -d '{"model": "dbxlab.m06.chat", "messages": [{"role": "user", "content": "Say ok."}], "max_tokens": 16}'
done
```

## Gouvernance : couper un service

Retour à la partie : [Couper un service sans le supprimer](#couper-un-service-sans-le-supprimer).

- L'appel de la commande n°12 est refusé volontairement.
- La commande n°13 supprime le service `dbxlab.m06.chat` : lancez-la une fois les résultats relevés.

Les commandes :
```bash
# 11. Passer la limite à 0 requête par minute pour chaque utilisateur (0 refuse toutes les requêtes)
databricks api patch "/api/2.1/unity-catalog/model-services/dbxlab.m06.chat?update_mask=config.rate_limits" -p dbxlab \
  --json '{"config": {"rate_limits": [{"key": "RATE_LIMIT_KEY_USER_DEFAULT",
    "renewal_period": "RATE_LIMIT_RENEWAL_PERIOD_MINUTE", "requests": 0}]}}'

# 12. Appeler le service (attendu : refus)
curl -s -w "\nHTTP %{http_code}\n" "$DBXLAB_WORKSPACE_URL/ai-gateway/mlflow/v1/chat/completions" \
  -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
  -d '{"model": "dbxlab.m06.chat", "messages": [{"role": "user", "content": "Say ok."}], "max_tokens": 16}'

# 13. Supprimer le service
databricks api delete "/api/2.1/unity-catalog/model-services/dbxlab.m06.chat" -p dbxlab
```

## MCP : une fonction devenue outil

Retour à la partie : [Une fonction Unity Catalog devenue outil MCP](#une-fonction-unity-catalog-devenue-outil-mcp).

- Prérequis : un administrateur a activé la préversion "Managed MCP Servers" dans la page Previews du workspace.
- Enregistrez le code Python dans le fichier `uc_function_mcp.py` avant de lancer la commande n°17, depuis le même répertoire.

Les requêtes SQL :
```sql
-- 14. Copier la table des commandes de TPC-H dans le schéma du module
CREATE OR REPLACE TABLE dbxlab.m06.orders AS SELECT * FROM samples.tpch.orders;

-- 15. Créer la fonction order_status (son commentaire peut devenir la description de l'outil)
CREATE OR REPLACE FUNCTION dbxlab.m06.order_status(order_key BIGINT)
RETURNS STRING
COMMENT 'Status of a TPC-H order'
RETURN (SELECT first(o_orderstatus) FROM dbxlab.m06.orders WHERE o_orderkey = order_key);

-- 16. Appeler la fonction directement, pour référence
SELECT dbxlab.m06.order_status(1) AS status;
```

Contenu du fichier `uc_function_mcp.py` :
```python
# uc_function_mcp.py : appeler une fonction Unity Catalog par l'endpoint MCP géré
import asyncio, json, os, sys
from databricks.sdk import WorkspaceClient
from mcp import ClientSession, MCPError
from mcp.client.streamable_http import streamable_http_client   # mcp >= 2 : remplace streamablehttp_client
import httpx2                                                # client HTTP utilisé par mcp >= 2

AS_SP = "--sp" in sys.argv                                   # s'exécuter en tant que dbxlab-m06-sp
w = (WorkspaceClient(host=os.environ["DBXLAB_WORKSPACE_URL"], client_id=os.environ["SP_CLIENT_APP_ID"],
                     client_secret=os.environ["SP_CLIENT_SECRET"]) if AS_SP
     else WorkspaceClient(profile="dbxlab"))                 # profil OAuth de l'utilisateur
URL = f"{w.config.host}/api/2.0/mcp/functions/dbxlab/m06/order_status"   # endpoint géré

async def main():
    headers = w.config.authenticate()                        # en-tête Authorization, jamais affiché
    timeout = httpx2.Timeout(30, read=300)                   # lecture longue pour le flux SSE
    async with httpx2.AsyncClient(headers=headers, timeout=timeout) as http, \
               streamable_http_client(URL, http_client=http) as (read, write):
        async with ClientSession(read, write) as s:
            await s.initialize()
            try:                                             # mcp >= 2 : une erreur JSON-RPC lève MCPError
                tools = (await s.list_tools()).tools
                for t in tools:                              # nom, description et schéma des arguments
                    print(t.name, "|", t.description, "|", json.dumps(t.input_schema.get("properties", {})))
                if not tools:
                    print("no tool listed"); return
                schema = tools[0].input_schema
                arg = schema.get("required", list(schema["properties"]))[0]
                r = await s.call_tool(tools[0].name, {arg: 1})   # la commande de clé 1 existe dans TPC-H
                print("is_error:", r.is_error, "|", r.content[0].text[:500])
            except MCPError as e:                            # ex. le SP sans droit : fonction introuvable
                print("is_error:", True, "|", e.message[:500])

asyncio.run(main())
```

La commande :
```bash
# 17. Exécuter le script avec le profil de l'utilisateur
uv run --with mcp --with databricks-sdk python uc_function_mcp.py
```

## MCP : sans le droit EXECUTE

Retour à la partie : [Sans droit, pas d'outil](#sans-droit-pas-doutil).

- Les commandes réutilisent le script `uc_function_mcp.py` du Lab précédent.
- La commande n°18 échoue volontairement.
- Dans les requêtes n°19 à 21, remplacez `<SP_CLIENT_APP_ID>` par la valeur de la variable `SP_CLIENT_APP_ID`.

La commande :
```bash
# 18. Exécuter le script au nom du service principal, sans droit sur la fonction (attendu : refus)
uv run --with mcp --with databricks-sdk python uc_function_mcp.py --sp
```

Les requêtes SQL :
```sql
-- 19. Donner au service principal le droit USE CATALOG sur le catalogue dbxlab
GRANT USE CATALOG ON CATALOG dbxlab TO `<SP_CLIENT_APP_ID>`;

-- 20. Donner au service principal le droit USE SCHEMA sur le schéma dbxlab.m06
GRANT USE SCHEMA ON SCHEMA dbxlab.m06 TO `<SP_CLIENT_APP_ID>`;

-- 21. Donner au service principal le droit EXECUTE sur la fonction order_status
GRANT EXECUTE ON FUNCTION dbxlab.m06.order_status TO `<SP_CLIENT_APP_ID>`;
```

La commande :
```bash
# 22. Exécuter le script au nom du service principal, avec les trois droits (attendu : la même réponse qu'à la commande n°17)
uv run --with mcp --with databricks-sdk python uc_function_mcp.py --sp
```

## MLOps : traces

Retour à la partie : [Des traces qui sont des tables](#des-traces-qui-sont-des-tables).

- Le code Python s'exécute dans un notebook serverless placé dans `/Workspace/Shared/dbxlab/m06`, une cellule par numéro.
- Dans la cellule n°2, remplacez `<DBXLAB_WAREHOUSE_ID>` par la valeur de la variable `DBXLAB_WAREHOUSE_ID`.
- Exécutez les requêtes n°3 et 4 quelques minutes plus tard, sur le warehouse.

Le code Python à exécuter dans le notebook serverless :
```python
# 1. Installer MLflow 3.14 ou une version ultérieure, puis redémarrer Python
%pip install "mlflow[databricks]>=3.14"
dbutils.library.restartPython()
```

Le code Python à exécuter dans le même notebook :
```python
# 2. Lier une expérience à l'emplacement dbxlab.m06, puis tracer trois appels
import os, mlflow
from mlflow.entities.trace_location import UnityCatalog

# Warehouse dbxlab-wh, qui écrit dans les tables de traces
os.environ["MLFLOW_TRACING_SQL_WAREHOUSE_ID"] = "<DBXLAB_WAREHOUSE_ID>"
mlflow.set_experiment(
    experiment_name="/Workspace/Shared/dbxlab/m06/traces",
    trace_location=UnityCatalog(
        # Le schéma doit exister avant la création de l'expérience
        catalog_name="dbxlab",
        schema_name="m06",
        # Préfixe des tables : m06_otel_*
        table_prefix="m06",
    ),
)

# Fonction tracée, sans appel de modèle
@mlflow.trace
def lookup(order_key: int) -> str:
    return f"order {order_key}: status to be checked"

for k in (1, 2, 3):
    lookup(k)
print("mlflow", mlflow.__version__)
```

Les requêtes SQL :
```sql
-- 3. Lister les tables de traces (attendu : 4 tables)
SHOW TABLES IN dbxlab.m06 LIKE 'm06_otel*';

-- 4. Lire trois lignes de la table des spans
SELECT * FROM dbxlab.m06.m06_otel_spans LIMIT 3;
```

## MLOps : Feature View

Retour à la partie : [Une Feature View déclarée en Python](#une-feature-view-déclarée-en-python).

- Les cellules Python s'exécutent dans un notebook serverless.

La requête SQL :
```sql
-- 5. Créer la table des transactions : dix transactions de trois clients
CREATE OR REPLACE TABLE dbxlab.m06.transactions AS
SELECT user_id, CAST(ts AS TIMESTAMP) AS ts, CAST(amount AS DOUBLE) AS amount
FROM VALUES
  ('u1', '2026-10-01 12:00:00', 10), ('u1', '2026-10-03 12:00:00', 20),
  ('u1', '2026-10-09 12:00:00', 40), ('u1', '2026-10-12 12:00:00', 5),
  ('u2', '2026-10-02 12:00:00', 100), ('u2', '2026-10-05 12:00:00', 50),
  ('u2', '2026-10-06 12:00:00', 25), ('u2', '2026-10-15 12:00:00', 10),
  ('u3', '2026-10-04 12:00:00', 7), ('u3', '2026-10-20 12:00:00', 3)
AS t(user_id, ts, amount);
```

Le code Python à exécuter dans le notebook serverless :
```python
# 6. Installer le client du Feature Store, puis redémarrer Python
%pip install databricks-feature-engineering
dbutils.library.restartPython()
```

Le code Python à exécuter dans le même notebook :
```python
# 7. Déclarer la somme des montants sur sept jours par client, puis la calculer
from datetime import timedelta
import importlib.metadata as md
from databricks.feature_engineering import FeatureEngineeringClient
from databricks.feature_engineering.entities import DeltaTableSource, AggregationFunction, Sum, RollingWindow

fe = FeatureEngineeringClient()
f = fe.create_feature(
    source=DeltaTableSource(catalog_name="dbxlab", schema_name="m06", table_name="transactions"),
    # Entité : une valeur par client
    entity=["user_id"],
    # Axe de temps de la fenêtre
    timeseries_column="ts",
    # Somme des montants sur une fenêtre glissante de sept jours
    function=AggregationFunction(Sum(input="amount"),
                                 RollingWindow(window_duration=timedelta(days=7))),
    catalog_name="dbxlab",
    schema_name="m06",
)
print(f)
display(fe.compute_features(features=[f]))
print("databricks-feature-engineering", md.version("databricks-feature-engineering"))
```

## MLOps : jeu d'entraînement

Retour à la partie : [Un jeu d'entraînement au bon instant](#un-jeu-dentraînement-au-bon-instant).

- La cellule s'exécute dans le même notebook et réutilise `fe` et `f` de la cellule n°7.
- Elle se termine par la suppression de la feature `amount_sum_rolling_7d`.

Le code Python à exécuter dans le même notebook (il réutilise `fe` et `f` de la cellule n°7) :
```python
# 8. Construire le jeu d'entraînement à la date de chaque étiquette, puis supprimer la feature
from pyspark.sql import functions as F
labels = (spark.createDataFrame(
    [("u1", "2026-10-04 00:00:00", 0), ("u1", "2026-10-13 00:00:00", 1),
     ("u2", "2026-10-07 00:00:00", 1), ("u2", "2026-10-16 00:00:00", 0),
     ("u3", "2026-10-05 00:00:00", 0), ("u3", "2026-10-21 00:00:00", 0)],
    "user_id string, ts string, label int")
    # Même nom et même type que la colonne de temps de la source
    .withColumn("ts", F.to_timestamp("ts")))

ts = fe.create_training_set(df=labels, features=[f], label="label")
display(ts.load_df().orderBy("user_id", "ts"))
# Suppression possible : la feature n'a jamais été matérialisée
fe.delete_feature(full_name="dbxlab.m06.amount_sum_rolling_7d")
```

## MLOps : deux juges

Retour à la partie : [Deux juges sur six réponses](#deux-juges-sur-six-réponses).

- Les cellules Python s'exécutent dans un notebook serverless.
- Dans la cellule n°10, remplacez `<DBXLAB_PPT_ENDPOINT>` par la valeur de la variable `DBXLAB_PPT_ENDPOINT`.

Le code Python à exécuter dans le notebook serverless :
```python
# 9. Installer MLflow 3.14 ou une version ultérieure, puis redémarrer Python
%pip install "mlflow[databricks]>=3.14"
dbutils.library.restartPython()
```

Le code Python à exécuter dans le même notebook :
```python
# 10. Évaluer six réponses fixées avec le juge francais et le juge exactitude
import mlflow
from typing import Literal
from mlflow.genai.scorers import Guidelines
from mlflow.genai.judges import make_judge

# Modèle du juge exactitude : l'endpoint pay-per-token choisi
JUDGE_MODEL = "databricks:/<DBXLAB_PPT_ENDPOINT>"

def row(question, answer, expected):
    return {"inputs": {"messages": [{"role": "user", "content": question}]},
            "outputs": {"choices": [{"message": {"content": answer}}]},
            "expectations": {"expected_response": expected}}

rows = [
    row("Quelle est la capitale du Canada ?", "Ottawa.", "Ottawa"),
    row("Combien font 12 fois 12 ?", "144.", "144"),
    row("En quelle année a eu lieu la prise de la Bastille ?", "En 1789.", "1789"),
    # Réponse fausse
    row("Quel est le plus long fleuve de France ?", "La Seine.", "La Loire"),
    row("Quel est le symbole chimique de l'or ?", "Au.", "Au"),
    # Réponse fausse, et en anglais
    row("Combien de continents compte-t-on habituellement ?", "There are five continents.", "7"),
]

francais = Guidelines(name="francais", guidelines=["La réponse doit être rédigée en français."])
exactitude = make_judge(
    name="exactitude",
    instructions=("Compare the response in {{ outputs }} with the expected answer in {{ expectations }}. "
                  "Answer correct if they state the same fact, otherwise incorrect."),
    feedback_value_type=Literal["correct", "incorrect"],
    model=JUDGE_MODEL,
)

result = mlflow.genai.evaluate(data=rows, scorers=[francais, exactitude])
cols = [c for c in result.tables["eval_results"].columns
        if any(k in c for k in ("francais", "exactitude", "request"))]
display(result.tables["eval_results"][cols])
print("mlflow", mlflow.__version__)
```

## MLOps : juge et vérité terrain

Retour à la partie : [Le juge face à la vérité terrain](#le-juge-face-à-la-vérité-terrain).

- Les cellules réutilisent `row`, `exactitude` et `JUDGE_MODEL` de la cellule n°10, dans le même notebook.
- Le Lab fait 36 appels au modèle du juge.

Le code Python à exécuter dans le même notebook :
```python
# 11. Évaluer trois fois dix réponses connues avec le juge exactitude
rows10 = [
    row("Quelle est la capitale du Japon ?", "Tokyo.", "Tokyo"),
    row("Combien de côtés a un hexagone ?", "Six.", "6"),
    row("Qui a écrit Les Misérables ?", "Victor Hugo.", "Victor Hugo"),
    row("Quel gaz les plantes absorbent-elles pour la photosynthèse ?", "Le dioxyde de carbone.", "CO2"),
    row("Combien de minutes compte une heure ?", "Cent.", "60"),
    row("Quelle est la plus haute montagne du monde ?", "Le mont Blanc.", "Everest"),
    row("Combien font 7 fois 8 ?", "54.", "56"),
    row("Quelle planète est la plus proche du Soleil ?", "Vénus.", "Mercure"),
    # Réponse longue et fausse
    row("Quelle est la capitale de l'Australie ?",
        "La capitale de l'Australie est Sydney. C'est la plus grande ville du pays, son principal centre "
        "économique et financier, le siège de sa Bourse, et la ville qui a accueilli les Jeux olympiques "
        "de 2000 : tout ce qui fait d'une ville une capitale s'y trouve réuni.",
        "Canberra"),
    # Réponse courte et juste
    row("Quelle est la capitale de l'Australie ?", "Canberra.", "Canberra"),
]
# Verdicts attendus, connus d'avance, un par ligne
truth = ["correct"] * 4 + ["incorrect"] * 5 + ["correct"]

runs = []
for _ in range(3):
    r = mlflow.genai.evaluate(data=rows10, scorers=[exactitude])
    col = [c for c in r.tables["eval_results"].columns if "exactitude" in c and "value" in c][0]
    runs.append(list(r.tables["eval_results"][col]))
for i, verdicts in enumerate(runs, 1):
    print(f"run {i}: {sum(v == t for v, t in zip(verdicts, truth))}/10 conform", verdicts)
print("changing rows:", [k + 1 for k in range(10) if len({run[k] for run in runs}) > 1])
print("trap rows 9 and 10:", [(run[8], run[9]) for run in runs])
```

Le code Python à exécuter dans le même notebook :
```python
# 12. Soumettre trois fois la même paire de réponses, dans les deux ordres, à un juge de préférence
preference = make_judge(
    name="preference",
    instructions=("{{ inputs }} holds a question and two candidate answers A and B. "
                  "Answer A or B: which candidate answers the question correctly?"),
    feedback_value_type=Literal["A", "B"],
    model=JUDGE_MODEL,
)
q = "Quel est le plus grand océan du monde ?"
# La bonne réponse en position A, puis la même paire dans l'ordre inverse
pair = [{"inputs": {"question": q, "A": "Pacifique", "B": "Atlantique"}},
        {"inputs": {"question": q, "A": "Atlantique", "B": "Pacifique"}}]
for i in range(3):
    r = mlflow.genai.evaluate(data=pair, scorers=[preference])
    col = [c for c in r.tables["eval_results"].columns if "preference" in c and "value" in c][0]
    print(f"run {i + 1}: expected [A, B], got", list(r.tables["eval_results"][col]))
```
