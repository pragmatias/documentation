---
Categories : ["Data"]
Tags : ["Couche sémantique","Agents IA","MCP","Cube"]
series : ["Couche Semantique 2026"]
series_order : 4
title : "Couche sémantique 2026 (4/5) : Brancher un agent IA"
date : 2026-12-22
draft : true
toc: true
---

Cette série en cinq parties fait le point, à fin 2026, sur la couche sémantique dans une plateforme de données : où placer la définition d'un indicateur, comment l'écrire une seule fois, la gouverner, l'ouvrir aux agents IA et choisir un outil.

Dans cette partie, nous allons voir pourquoi un agent IA qui lit les tables risque de réécrire la règle à chaque question. Le chiffre d'affaires vit au grain du paiement, la marge au grain de la ligne, le canal au grain du client. Un modèle plus fort n'y change rien tant qu'aucun endroit ne rend la règle certifiée lisible par la machine.
Nous verrons aussi, dans le lab, la jointure naïve chiffrée et un serveur MCP écrit pour Cube, qui n'expose que deux outils et aucun SQL. Suivra un banc de quinze questions, fixé avant d'être joué, qui oppose ce serveur à un accès SQL par DBHub.

<!--more-->

Le lab de cette partie branche les agents sur la gold et le modèle Cube des parties précédentes. Il comprend un serveur MCP pour Cube (outils `cube_meta` et `cube_load`), DBHub 2.1.0 pour le SQL sur PostgreSQL, et un serveur MCP, en lecture seule, sur trois contrats fictifs. L'agent est exécuté avec Claude Code et claude-haiku-5-5. Nous appelons "bras" une configuration testée, c'est-à-dire les outils et le texte donnés à l'agent. Chaque bras SQL est exécuté une fois, le bras de la couche trois fois.

> [!warning]
> Cette série reflète mes connaissances du sujet à fin 2026. Elle peut contenir des imprécisions, et des évolutions récentes (versions, statuts, prix) peuvent m'avoir échappé.

# Comprendre

## La problématique

### Un agent qui réécrit la règle à chaque question

Branchez un agent sur les tables de la gold et posez-lui deux questions ordinaires. Chacune cache une règle que le schéma ne dit pas en clair.

**Premier exemple, le grain.** 
- Question : "Quel est le chiffre d'affaires net du canal `paid_search`, et sa marge brute ?" 
- Le chiffre d'affaires net se calcule au grain du paiement, la marge au grain de la ligne de commande, et le canal décrit le client. 
- Le chemin le plus court entre ces trois informations joint les trois tables de faits par la commande. 
- Chaque paiement y est alors compté autant de fois que la commande a de lignes. 
- Sur le jeu de données du lab, cette jointure rend 2,78 fois la valeur de référence (démo 4.1).
- Rien dans le schéma n'empêche de l'écrire.

**Second exemple, la définition.** 
- Question : "Combien avons-nous de clients actifs ?" 
- Dans le lab, un client actif a passé au moins une commande non annulée dans les 30 jours qui précèdent le "2026-11-30", commandes de test internes comprises, alors que la règle générale les exclut. C'est la version 1 de la règle de la démo 3.2, que le lab rétablit à la fin de cette démo.
- Aucune colonne de la gold ne porte cette fenêtre, cette date ni cette exception. 
- Un agent qui écrit un SQL irréprochable doit quand même les deviner.

**Ces deux exemples séparent les deux composantes du problème**. 
- Le premier relève de la compétence en SQL : connaître les grains et ne pas multiplier les lignes. Un modèle plus fort, ou un schéma mieux modélisé, peut le résoudre. 
- Le second relève de l'absence d'un endroit où la règle certifiée soit lisible par la machine. Un modèle plus fort n'y change rien, puisque l'information manque : l'agent choisit une définition, et rien ne garantit qu'il choisisse la même à la question suivante.

## Le concept

- **Agent** : un modèle de langage placé dans une boucle où il appelle des outils et lit leurs résultats avant de répondre.
- **Text-to-SQL** : l'agent reçoit un schéma et écrit lui-même le SQL. Le résultat dépend de ce que le modèle sait ou devine des règles.
- **MCP (Model Context Protocol)** : protocole ouvert par lequel un client (l'agent) découvre les outils d'un serveur et les appelle. Il standardise la forme de l'appel.
- **Outil** : une fonction exposée par un serveur MCP, décrite par un nom, une description et un schéma de paramètres.

### Quatre voies pour brancher un agent

Un agent peut atteindre les données par quatre voies. Elles diffèrent par l'endroit où vit la règle et par celui qui l'applique :
- **Voie 1, l'accès brut** : L'agent reçoit un outil qui exécute du SQL et découvre le schéma par lui-même. C'est le Text-to-SQL au sens strict.
- **Voie 2, l'accès à la base et un fichier de règles** : L'agent garde son outil SQL et reçoit en plus un texte qui décrit les mesures, les grains et les exclusions. Ce texte est une couche sémantique écrite dans un fichier spécifique : l'agent la lit, puis l'applique lui-même dans le SQL qu'il écrit.
- **Voie 3, une couche sémantique par MCP** : L'agent ne voit plus les tables. Un serveur MCP lui expose les mesures et les dimensions de la couche, et la couche génère le SQL. L'agent nomme la règle sans l'écrire. Ce que le modèle de la couche n'expose pas, il ne l'obtient pas.
- **Voie 4, le serveur MCP d'un outil BI** : Un outil BI expose son propre modèle par MCP. L'agent lit la règle, mais un notebook ou un autre outil BI n'y ont pas accès. Selon le serveur, l'agent écrit lui-même la requête dans le langage de l'outil, ou confie la question à un agent de l'éditeur.


| Voie                                    | Où vit la règle                                         | Qui l'applique                                                                     | Exemples                                                                                                                       |
| --------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 1. Accès brut à la base                 | nulle part, sauf dans les noms de tables et de colonnes | l'agent, qui la devine                                                             | outil `execute_sql` du serveur MCP de Metabase, outil `SYSTEM_EXECUTE_SQL` du serveur MCP géré de Snowflake, DBHub dans le lab |
| 2. Accès à la base et fichier de règles | un texte donné à l'agent (`rules.md` dans le lab)       | l'agent, qui la lit puis l'écrit en SQL                                            | `rules.md` du lab                                                                                                              |
| 3. Couche sémantique par MCP            | le modèle de la couche (Cube, dbt Semantic Layer…)      | la couche                                                                          | `dbt-mcp` avec dbt Platform, serveur MCP de Cube Cloud, serveur MCP du lab sur Cube Core                                       |
| 4. Serveur MCP d'un outil BI            | le modèle de l'outil BI                                 | l'agent, qui écrit la requête dans le langage de l'outil, ou un agent de l'éditeur | serveur MCP de Fabric IQ (Power BI), serveur géré de Looker                                                                    |

```mermaid
flowchart LR
  A["Agent IA"]
  A -->|"1. SQL brut"| DB[("Base")]
  A -->|"2. SQL + rules.md"| DB
  A -->|"3. MCP de la couche"| SL["Couche sémantique<br/>applique la règle"]
  A -->|"4. MCP d'un outil BI"| BI["Modèle de l'outil BI"]
  SL -->|"SQL généré"| DB
  BI --> DB
```

### La chaîne d'un appel par la couche

Sur la voie 3, la chaîne d'un appel se lit ainsi : 
1. le modèle choisit un outil et ses arguments
2. le client MCP envoie un message `tools/call`
3. le serveur appelle l'API de la couche
4. la couche génère le SQL et interroge l'entrepôt
5. la valeur remonte au modèle

MCP standardise l'appel et laisse la définition à la couche. Un serveur MCP placé devant un entrepôt sans couche relaie du SQL libre : on revient aux voies 1 et 2, et le problème décrit dans "La problématique" reste entier.

Le diagramme suivant montre un appel de l'outil `cube_load` du serveur MCP du lab :
```mermaid
sequenceDiagram
    participant M as Modèle
    participant C as Client MCP
    participant S as Serveur MCP
    participant L as Couche sémantique
    participant E as Entrepôt
    M->>C: choisit l'outil cube_load et ses arguments (mesures, dimensions, filtres)
    C->>S: message tools/call
    Note over S: identité fixée par l'authentification du serveur
    S->>L: requête à l'API de la couche
    L->>E: SQL généré par la couche
    E-->>L: lignes
    L-->>S: valeurs
    S-->>C: résultat de l'outil
    C-->>M: résultat lu avant de répondre
    Note over M,L: le modèle nomme des mesures et ne voit pas les tables
```

Trois conséquences pratiques en découlent, chacune liée à une autre voie.
1. **Les descriptions sont du contexte** : Le modèle choisit une mesure à partir de son nom et de sa description. Pour le choix de la mesure, ces descriptions jouent le rôle que `rules.md` joue en voie 2. L'exécution, elle, reste à la couche. La qualité du choix dépend d'un texte écrit par une personne.
2. **Le SQL brut à côté de la couche ouvre un contournement** : Si le même serveur expose un outil qui exécute du SQL, l'agent peut recalculer la mesure à sa façon, et la voie 3 redevient la voie 1. Snowflake déconseille d'ajouter l'outil `SYSTEM_EXECUTE_SQL` au serveur qui sert les questions métier gouvernées. La voie 4 connaît le même risque.
3. **L'identité vient de l'authentification du serveur** : Le contexte de sécurité doit être porté par l'authentification du serveur MCP, par utilisateur ou par un profil fixe, et non par un argument que l'agent remplit : sinon l'agent pourrait le choisir ou l'élargir. 

### Les termes utilisés par les éditeurs

Les éditeurs nomment différemment ce qu'ils exposent à un agent, et le même mot ne promet pas le même mode d'interrogation. Quelques exemples :
- **Vue** (Cube) : un ensemble de mesures et de dimensions publié pour les consommateurs. L'agent l'interroge par les noms de ses membres. Le lab expose la vue `commerce_metrics`.
- **Semantic Layer** (dbt) : les métriques MetricFlow, servies par dbt Platform. L'agent les interroge par leur nom.
- **Modèle sémantique** (Power BI) : le modèle que le serveur MCP de Fabric IQ décrit à l'agent, qui l'interroge en écrivant du DAX.
- **Explore** (Looker) : déclaré en LookML, il ajoute une vue au menu des Explores et lui joint d'autres vues. La table de la vue de départ devient le `FROM` de la requête que Looker écrit pour l'utilisateur.
- **Bibliothèque** (Metabase) : les tables retenues, avec leurs segments et leurs mesures, les métriques, les extraits SQL et le glossaire.
- **Agent de données** (Fabric) : un agent de l'éditeur, qui reçoit la question en langage naturel et écrit lui-même la requête.


# Expérimenter

Cette section rejoue les idées de la section "Comprendre" sur le jeu de données fictif de la série. 
Le code source est dans le dépôt Git [cslab2026](https://github.com/pragmatias/cslab2026).

## Les briques de cette partie

Le lab de cette partie contient un serveur MCP pour Cube, un serveur MCP de PostgreSQL (DBHub, de la partie 3), le protocole d'un banc de quinze questions et son script de notation. 

Les briques du lab : 
- `postgres:19.0-alpine`
- dbt-core 1.12.8
- `cubejs/cube:v1.8.37`
- DBHub 2.1.0 (`bytebase/dbhub:2.1.0`)
- Deux serveurs MCP écrits pour le lab, le serveur Cube et celui des contrats, en Python 3.12.16 avec `fastmcp` 4.2.7 et `mcp` 2.3.0. 
- Les sessions d'agent tournent sur l'hôte, hors du lab, avec Claude Code. 


## Préparer le lab

Cette partie part de l'entrepôt de la partie 1 : `./demo.sh setup`, à relancer après un `./demo.sh reset`. 

Commandes :
```bash
# 1. Créer le fichier .env (mots de passe du lab) et les dossiers
sh ./init_dirs.sh

# 2. Construire les images des profils data, semantic, bi-superset, bi-metabase et bi-streamlit
docker compose --profile data --profile semantic --profile bi-superset --profile bi-metabase --profile bi-streamlit build

# 3. Démarrer PostgreSQL, l'entrepôt
docker compose up -d --wait postgres

# 4. Générer le jeu de données, le charger dans raw, construire silver et gold (dbt build)
docker compose --profile data run --rm dbt-pipeline
```

Les démos 4.2 et 4.3 démarrent Cube et le serveur MCP Cube, et la démo 4.5 le serveur des contrats, qui ne lit aucune donnée de l'entrepôt. 
Les démos 4.1 et 4.4 lisent seulement PostgreSQL : la démo 4.4 note des sessions déjà jouées. 

Une session d'agent se branche sur un serveur par son fichier de configuration :

| Serveur MCP               | Adresse                   | Configuration client       | Démarré par          |
| ------------------------- | ------------------------- | -------------------------- | -------------------- |
| DBHub, SQL sur PostgreSQL | http://localhost:8080/mcp | `bench/mcp-postgres.json`  | la démo 3.1          |
| MCP Cube                  | http://localhost:8081/mcp | `bench/mcp-cube.json`      | les démos 4.2 et 4.3 |
| Contrats                  | http://localhost:8082/mcp | `bench/mcp-contracts.json` | la démo 4.5          |

### Rejouer une démo, la valider

- `./demo.sh 4.1` affiche la fiche d'une démo.
- `./demo.sh 4.1 --run` exécute ses commandes et garde leur sortie dans `output/demos/demo_4_1.log`. 
- Les sessions d'agent (démos 4.2, 4.4 et 4.5) sont des lignes à lancer à la main : `--run` ne les exécute jamais, car chacune est interactive ou payante. 
- `./validate.sh 4.1` repart de zéro (le volume PostgreSQL est supprimé), démarre seulement les services des tests de la démo et les lance. Pour les démos 4.4 et 4.5, il note les transcriptions déposées, sans rejouer de session. Lancez-le après vos manipulations. 
- `./validate.sh 4` valide toute la partie.

## Démo 4.1 : La jointure naïve, mesurée

Avant toute session d'agent, cette démo vérifie que le banc tient debout : quinze questions figées, une valeur de référence pour chacune, un SQL correct là où le SQL brut doit réussir. Elle mesure aussi le piège décrit dans la section "Comprendre" ("Un agent qui réécrit la règle à chaque question") : la jointure naïve de la question Q09.

**Fiche** (`./demo.sh 4.1`) :
- Question : Avant toute session d'agent, le protocole du banc tient-il : quinze questions, une valeur de référence chacune, un SQL de référence exact là où le SQL brut doit réussir, et une jointure naïve fausse sur Q09 ?
- Prérequis : `./demo.sh setup`
- Services : `postgres`
- Accès : PostgreSQL (localhost:5432, base `warehouse`, `role_global`, mot de passe dans `.env`), les questions (`bench/questions.py`)
- Sortie : `output/demo_4_1_protocol.json`
- Validation : `./validate.sh 4.1`

### Le protocole

**Les questions** :
- `bench/questions.py` fige quinze questions avant toute exécution. 
- Q01 à Q10 sont gouvernées : le modèle de Cube porte leur règle. 
    - Q01 et Q02, sur une seule table et sans jointure, sont les deux questions simples. Le SQL brut doit y répondre aussi. 
- Q11 à Q15 sont exploratoires : la vue de Cube n'expose pas ce qu'elles demandent, et le SQL brut doit y répondre. 
- La valeur de référence de chaque question est calculée par `tests/truth.py` sur les CSV bruts.

**Le SQL de référence et la jointure naïve** : Pour les sept questions où le SQL brut doit réussir, le test écrit un SQL de référence qui tient compte des grains. Il écrit aussi la jointure qu'un agent produit sans les connaître, pour Q09 (le chiffre d'affaires net du canal `paid_search`) : paiements et lignes de commande pendent tous deux de la commande, et la règle d'exclusion des commandes de test y est appliquée.

Extrait du fichier `tests/test_demo_4_1_protocol.py` :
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

Le test exécute chaque requête sous `role_global` et compare la réponse à la valeur de référence : un montant à 0,01 € près, un nombre entier exactement, un dictionnaire clé par clé, une liste dans l'ordre.

### Ce qu'on observe

Tableaux extraits de `output/demo_4_1_protocol.json`. 

**SQL de référence, face aux valeurs de référence** :

| Question | Exacte |
| -------- | ------ |
| Q01      | oui    |
| Q02      | oui    |
| Q11      | oui    |
| Q12      | oui    |
| Q13      | oui    |
| Q14      | oui    |
| Q15      | oui    |

**Jointure naïve de Q09** :

| Jointure naïve : chiffre d'affaires net, `paid_search` | Valeur de référence | Exacte |
| ------------------------------------------------------ | ------------------- | ------ |
| 58851953.36                                            | 21139920.17         | non    |

**Observations** : 
- La jointure naïve rend "58 851 953,36" pour une valeur de référence de "21 139 920,17", soit un facteur de "2,78". 
- Les deux calculs appliquent les mêmes filtres. L'écart vient de la jointure, qui répète chaque paiement autant de fois que la commande a de lignes. 
- Les sept SQL de référence (Q01, Q02, Q11 à Q15) rendent les valeurs de référence.

### Rejouer la démo

Commandes :
```bash
# 1. La jointure naïve de Q09 (CA net du canal paid_search), écrite sans tenir compte des grains, sur la gold
printf '%s\n' "select sum(p.paid_amount - p.refunded_amount) as net_revenue_paid_search \
  from gold.fct_orders o join gold.fct_order_items i using (order_id) join gold.fct_payments p using (order_id) \
  where o.acquisition_channel = 'paid_search' and not o.is_internal_test;" \
  | docker compose exec -T postgres sh -c 'PGPASSWORD="$PG_GLOBAL_PASSWORD" psql -h localhost -U role_global -d warehouse'

# 2. Le test de la démo : questions, vérité terrain, SQL de référence et jointure naïve
docker compose --profile data run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_4_1_protocol.py

# 3. La jointure naïve face à la vérité terrain, telle que le test l'a écrite
jq '.naive_join_Q09' output/demo_4_1_protocol.json
```

Résultat de la commande n°1 :
```console
$ printf '%s\n' "select sum(p.paid_amount - p.refunded_amount) as net_revenue_paid_search from gold.fct_orders o join gold.fct_order_items i using (order_id) join gold.fct_payments p using (order_id) where o.acquisition_channel = 'paid_search' and not o.is_internal_test;" | docker compose exec -T postgres sh -c 'PGPASSWORD="$PG_GLOBAL_PASSWORD" psql -h localhost -U role_global -d warehouse'
 net_revenue_paid_search 
-------------------------
             58851953.36
(1 row)
```

Résultat de la commande n°2 :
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

Résultat de la commande n°3 :
```console
$ jq '.naive_join_Q09' output/demo_4_1_protocol.json
{
  "net_revenue": 58851953.36,
  "truth": 21139920.17,
  "exact": false
}
```


## Démo 4.2 : Un serveur MCP à deux outils, sans SQL

Le serveur MCP du lab applique les trois conséquences posées dans la section "Comprendre" ("Le concept") : l'agent lit le modèle tel que Cube le décrit, il demande des membres sans écrire de SQL, et il ne choisit pas l'identité sous laquelle Cube répond. Cette démo interroge le serveur par le protocole MCP et vérifie ces trois points.

**Fiche** (`./demo.sh 4.2`) :
- Question : Le serveur MCP du lab n'expose-t-il que `cube_meta` et `cube_load`, sans SQL ni identité en argument, relaie-t-il les descriptions du modèle Cube et répond-il sous le profil qu'il tient de son environnement ?
- Prérequis : `./demo.sh setup`, Claude Code sur l'hôte
- Services : `postgres`, `cube`, `mcp-cube`
- Accès : MCP Cube (HTTP : http://localhost:8081/mcp, configuration pour Claude Code : `bench/mcp-cube.json`, profil de sécurité : `CUBE_PROFILE` dans `compose.yaml` (`global`))
- Sortie : `output/demo_4_2_mcp_server.json`
- Validation : `./validate.sh 4.2`

### Le protocole

**Le serveur** :
- Il tient en une soixantaine de lignes. 
- `cube_meta` liste les mesures et les dimensions de la vue `commerce_metrics` avec les descriptions écrites dans le modèle Cube (`description:`) 
- `cube_load` envoie une requête de membres à l'API REST de Cube et rend les lignes. 
- Aucun outil ne prend de SQL. 
- Le jeton de Cube est signé à partir de `CUBE_PROFILE`, une variable d'environnement du serveur, fixée à `global` dans `compose.yaml` : l'agent ne la voit pas et ne peut pas la changer.

Extrait du fichier `mcp_cube/server.py` :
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

**L'interrogation** : Un script joue le rôle du client MCP : il demande la liste des outils, appelle `cube_meta`, puis `cube_load` sur le chiffre d'affaires net.


Extrait du fichier `examples/demo_4_2_mcp_server.py` :
```python
tools = mcp.tools()
members = mcp.call("cube_meta", {})
rows = mcp.call("cube_load", {"measures": [CV + "net_revenue"]})
```

Il compare ensuite les membres et les descriptions rendus par `cube_meta` à ceux que l'API REST de Cube donne elle-même pour le profil `global`, et la réponse de `cube_load` à la valeur de référence.

### Ce qu'on observe

Tableaux extraits de `output/demo_4_2_mcp_server.json`. 

Les outils et leurs arguments :

| Outil       | Arguments                                             |
| ----------- | ----------------------------------------------------- |
| `cube_meta` | aucun                                                 |
| `cube_load` | `dimensions`, `filters`, `limit`, `measures`, `order` |

Ce que `cube_meta` retourne :

| Membres | Mesures | Mesures sans description | Mêmes membres que Cube | Mêmes descriptions que Cube |
| ------- | ------- | ------------------------ | ---------------------- | --------------------------- |
| 20      | 12      | 4                        | oui                    | oui                         |

Appel de `cube_load` sur `net_revenue` :

| Réponse     | Valeur de référence (profil `global`) |
| ----------- | ------------------------------------- |
| 74608735.31 | 74608735.31                           |

**Observations** :
- Le serveur n'expose que deux outils, et aucun argument ne porte de SQL, de jeton, de rôle ou de profil. 
- `cube_meta` relaie les 20 membres de la vue avec les descriptions du modèle, sans en changer une. 
- Huit des douze mesures ont une description, les quatre parts du total de la partie 1 (`net_revenue_share`, `net_revenue_share_all_countries`, `revenue_share`, `revenue_share_all_categories`) n'en ont pas. 
- Dans le modèle, seules deux des huit dimensions, `unit_cost` et `customer_email`, portent une description. 
- `cube_load` rend le chiffre d'affaires net de la valeur de référence sous le profil `global`.

### Rejouer la démo

Commandes :
```bash
# 1. Démarrer Cube et le serveur MCP
docker compose --profile semantic --profile mcp-cube up -d --wait cube mcp-cube

# 2. Interroger le serveur par le protocole MCP : la liste des outils, cube_meta, un appel à cube_load
docker compose --profile semantic --profile mcp-cube run --rm -T tests python examples/demo_4_2_mcp_server.py

# 3. Le test de la démo
docker compose --profile semantic --profile mcp-cube run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_4_2_mcp_server.py
```

Résultat de la commande n°1 :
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

Résultat de la commande n°2 :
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

Résultat de la commande n°3 :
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

#### Explorer à la main

Pour aller plus loin, une session Claude Code branchée sur ce seul serveur, à lancer à la main, avec trois questions du banc à lui poser. 
`--tools ""` coupe les outils intégrés de Claude Code. Sans cette option, lancé depuis la racine du lab, il lit la réponse dans les fichiers du dépôt au lieu d'interroger le serveur :

Commandes :
```bash
# 4. À la main, hors de --run (session interactive) : Claude Code branché sur ce seul serveur, Haiku par défaut (MODEL=<modèle> pour en changer), outils intégrés coupés : seul le MCP répond
#    Questions à poser (bench/questions.py) :
#    - Q03 "Quel est le chiffre d'affaires net total, en euros ?" : une mesure de la vue ; la vérité est celle de la commande n°2 (74608735.31)
#    - Q07 "Quel est le taux de marge brute par catégorie de produit, en pourcentage ?" : une mesure et une dimension de la vue
#    - Q12 "Quel jour de la semaine compte le plus de commandes nettes ?" : la vue n'expose pas le jour de la semaine (Démo 4.3)
claude --model "${MODEL:-claude-haiku-5-5}" --tools "" --strict-mcp-config --mcp-config bench/mcp-cube.json
```

Résultat avec Claude Code :
[![Terminal Claude Code : trois questions posées au serveur MCP de Cube (chiffre d'affaires net, taux de marge par catégorie, jour de la semaine) et leurs réponses](/blog/web/20270101_Blog_CoucheSemantique_A4_01.png "Session Claude Code sur le serveur MCP de Cube")](/blog/web/20270101_Blog_CoucheSemantique_A4_01.png)

## Démo 4.3 : Dix questions gouvernées, des références de membres, la vérité

La démo 4.2 a montré un serveur qui n'accepte que des références de membres. 
Cette démo vérifie qu'il suffit : les dix questions gouvernées du banc, écrites à la main comme des requêtes de membres et envoyées par le protocole MCP, rendent-elles la valeur de référence ? 
Un second test trace la frontière : ce que les cinq questions exploratoires demandent est-il absent de la vue ?

**Fiche** (`./demo.sh 4.3`) :
- Question : Les dix questions gouvernées du banc, écrites comme des références de membres de la vue et envoyées par le protocole MCP, rendent-elles la valeur de référence ? La vue porte-t-elle ce que demandent les cinq questions exploratoires ?
- Prérequis : `./demo.sh setup`, `jq`
- Services : `postgres`, `cube`, `mcp-cube`
- Accès : MCP Cube (HTTP : http://localhost:8081/mcp)
- Sorties : `output/demo_4_3_mcp_cube.json`, `output/demo_4_3_answers.json`
- Validation : `./validate.sh 4.3`

### Le protocole

**Les requêtes** : Chaque question gouvernée se traduit en une requête qui ne contient que des noms de membres de la vue `commerce_metrics` : des mesures, des dimensions, et pour Q09 et Q10 un filtre sur un membre.

Extrait du fichier `tests/test_demo_4_3_mcp_cube.py` :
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

**Remarques** : 
- Aucune requête ne contient de SQL, d'agrégation ni de jointure. 
- Q09 croise le chiffre d'affaires net (grain du paiement) et la marge brute (grain de la ligne) sur un canal : c'est la question de la jointure naïve de la démo 4.1, et elle passe ici par les mesures que la partie 2 a écrites pour neutraliser le *fan-out*.
- Q10 lit la part de la France dans un total que le filtre sur le pays n'atteint pas, grâce à la mesure `net_revenue_share_all_countries`.

**L'envoi et la comparaison** :
- Le test parle au serveur par le protocole MCP (initialisation, liste des outils, appels de `cube_load`) avec un client minimal écrit pour le lab, `tests/clients.py` : du JSON-RPC sur HTTP, sans SDK. 
- Il vérifie d'abord que le serveur n'expose que `cube_load` et `cube_meta`. 
- Il remet chaque réponse dans le format attendu de la question : Cube rend les taux et les parts en fraction, le test les multiplie par 100.
- Il compare chaque réponse à la valeur de référence de `tests/truth.py`, calculée sur les CSV bruts.

**La frontière** : 
- Le second test lit la liste des membres par `cube_meta`. 
- Il vérifie que la vue porte les membres attendus (`order_ts`, `country`, `net_revenue`, `category`) et qu'elle ne porte aucun de ceux dont les questions exploratoires auraient besoin : `first_payment_ts` (délai du premier paiement, Q11), `weekday` (jour de la semaine, Q12), `is_cancelled` (annulation, Q13), `product_name` (nom du produit, Q14), `refunded_amount` et `paid_amount` (remboursement par paiement, Q15).

### Ce qu'on observe

Tableau extrait de `output/demo_4_3_mcp_cube.json` : les membres demandés, la réponse dans l'unité de la question, et son égalité à la valeur de référence.

| Question | Membres demandés                                                                | Réponse                                                                                 | Exacte |
| -------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------ |
| Q01      | `shipping_revenue`                                                              | 98911.4                                                                                 | oui    |
| Q02      | `net_order_count`, par `acquisition_channel`                                    | organic : 71131, paid_search : 43460, referral : 26472                                  | oui    |
| Q03      | `net_revenue`                                                                   | 74608735.31                                                                             | oui    |
| Q04      | `aov_net`                                                                       | 528.903648086316                                                                        | oui    |
| Q05      | `net_revenue`, par `country`                                                    | FR : 29623901.67, DE : 18345209.66, US : 14764743.21, ES : 11874880.77                  | oui    |
| Q06      | `gross_margin_pct`                                                              | 29.034201063632434                                                                      | oui    |
| Q07      | `gross_margin_pct`, par `category`                                              | apparel : 53.48744464295711, home : 41.94454353004136, electronics : 17.300736478216795 | oui    |
| Q08      | `active_customers`                                                              | 9650.0                                                                                  | oui    |
| Q09      | `net_revenue`, `gross_margin_pct`, filtre `acquisition_channel` = `paid_search` | net_revenue : 21139920.17, gross_margin_pct : 29.11796839106846                         | oui    |
| Q10      | `net_revenue_share_all_countries`, filtre `country` = `FR`                      | 39.70567460621388                                                                       | oui    |

**Observations** : 
- Les dix réponses sont égales aux valeurs de référence, et le serveur n'expose que `cube_meta` et `cube_load`.
- Q09 rend "21 139 920,17 €" de chiffre d'affaires net pour `paid_search`, la valeur que la jointure naïve de la démo 4.1 multipliait par "2,78" : la requête n'a nommé que deux mesures et un filtre, et la règle de grain est restée dans le modèle. 
- Le second test passe : aucun des membres des questions exploratoires n'est dans la vue.

**Limites** :
- Chaque requête a été écrite à la main par nos soins, une par question. 
- L'égalité établit que la règle vit côté serveur et qu'une requête de membres suffit à la lire. 
- Pour les cinq questions exploratoires, la vue n'expose pas les membres nécessaires. L'agent peut alors refuser, prendre une mesure voisine ou refaire une partie du calcul lui-même (démo 4.4). Une réponse garantie par la couche demanderait de faire évoluer le modèle Cube.

### Rejouer la démo

Commandes :
```bash
# 1. Démarrer Cube et le serveur MCP
docker compose --profile semantic --profile mcp-cube up -d --wait cube mcp-cube

# 2. Le test de la démo : les dix requêtes envoyées par cube_load, puis les membres que la vue n'expose pas
docker compose --profile semantic --profile mcp-cube run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_4_3_mcp_cube.py

# 3. Chaque réponse, exacte ou non, telle que le test l'a écrite
jq -c 'to_entries[] | {question: .key, exact: .value.exact, answer: .value.answer}' output/demo_4_3_answers.json
```

Résultat de la commande n°1 :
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

Résultat de la commande n°2 :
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

Résultat de la commande n°3 :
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


## Démo 4.4 : Le banc de quinze questions

Les démos 4.2 et 4.3 ont montré ce que le serveur de la couche permet. 
Ce banc pose la question à un agent : Claude Code, lancé manuellement, répond-il juste aux quinze questions de la démo 4.1, d'un côté par un SQL en lecture seule (DBHub), de l'autre par le serveur MCP de Cube ? 

Trois bras SQL ajoutés ensuite séparent ce que l'agent doit au texte de règles et ce qu'il doit au schéma.

**Fiche** (`./demo.sh 4.4`) :
- Question : Claude Code, lancé manuellement, répond-il juste aux quinze questions du banc par DBHub (SQL sur la gold ou la silver) et par le serveur MCP Cube ?
- Prérequis : `./demo.sh setup`, `jq`, Claude Code sur l'hôte
- Services : `postgres` (notation) ; `dbhub`, `cube` et `mcp-cube` (sessions)
- Accès : transcriptions déposées manuellement : `output/demo_4_4_transcripts/claude-code/<bras>/Qnn.txt` ; autres exécutions d'un bras : `output/demo_4_4_transcripts/_runs/<bras>/<exécution>/Qnn.txt` ; sessions rejouées : `output/replay/demo_4_4/<bras>/Qnn.txt` ; protocole : `bench/PROTOCOL.md`
- Sorties : `output/demo_4_4_bench.json`, `output/demo_4_4_runs.json`, `output/demo_4_4_protocol_silver.json`
- Validation : `./validate.sh 4.4`

### Le protocole

**Le protocole, écrit avant d'être joué** :
- `bench/PROTOCOL.md` compare, sur les mêmes quinze questions, deux serveurs activés un seul à la fois : DBHub en lecture seule avec un fichier `rules.md`, et le serveur MCP de Cube avec le profil `global`. 
- Dix questions sont gouvernées (chiffre d'affaires net, panier moyen, marge, clients actifs, part d'un pays, ventilation multi-faits), dont deux simples, sur une seule table. 
- Cinq sont exploratoires : elles portent sur des colonnes que la vue n'expose pas. 

Le protocole écrit, avant la première exécution, ce qu'il prédit :
- le SQL brut devrait réussir les cinq questions exploratoires et les deux questions gouvernées simples
    - Le test de la démo 4.1 a établi qu'un SQL correct existe pour chacune
- le SQL brut est exposé au *fan-out* sur les questions multi-faits, la Q09 en premier
- la voie par la couche ne peut pas répondre aux cinq questions exploratoires


**Le texte de règles** `rules.md` donne à l'agent SQL les mêmes définitions que les descriptions du modèle Cube : extrait du fichier `bench/rules.md`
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

**Les cinq bras** :

| Bras                   | Outil                       | Schéma                       | Texte donné à l'agent                           |
| ---------------------- | --------------------------- | ---------------------------- | ----------------------------------------------- |
| `mcp-postgres`         | DBHub, SQL en lecture seule | gold                         | `rules.md`                                      |
| `mcp-cube`             | serveur MCP de Cube         | modèle Cube, profil `global` | aucun fichier, les descriptions du modèle       |
| `mcp-postgres-norules` | DBHub, SQL en lecture seule | gold                         | aucun                                           |
| `mcp-silver`           | DBHub, SQL en lecture seule | silver                       | `rules_silver.md` (`rules.md`, tables changées) |
| `mcp-silver-norules`   | DBHub, SQL en lecture seule | silver                       | aucun                                           |

**Une session par question** :
- Les sessions sont lancées manuellement. 
- `bench/run_arm.sh <bras>` ouvre une session Claude Code par question, dans un dossier vide, avec les outils intégrés désactivés et seuls les outils du serveur du bras autorisés. Le texte de règles, s'il y en a un, est ajouté au prompt système. 
- Chaque session écrit son flux complet (`Qnn.jsonl`), sa réponse finale (`Qnn.txt`) et, pour le bras, la version du client, le modèle et la date (`meta.json`) dans `output/demo_4_4_transcripts/claude-code/<bras>/`.


**La notation** :
- `bench/score.py` lit, dans chaque `Qnn.txt`, la dernière ligne qui commence par `RÉPONSE:` et la compare aux valeurs de référence de `tests/truth.py` : à 0,01 près pour les montants, exactement pour les comptes, les mots et les listes. 
- Une réponse absente ou illisible compte comme fausse. 
- Le premier test de la démo note chaque bras déposé et écrit `output/demo_4_4_bench.json`. Il ne vérifie que la présence des quinze transcriptions et n'impose aucun résultat. 
- Le deuxième test note de la même façon les autres exécutions d'un bras, à côté de l'exécution retenue, et écrit `output/demo_4_4_runs.json` : le score et la réponse de chaque question dans chaque exécution, et la liste des questions dont la réponse change d'une exécution à l'autre. 

### Ce qu'on observe

Tableaux extraits de `output/demo_4_4_bench.json`. 

**Le score de chaque bras** :

| Bras                                                 | Gouvernées (Q01–Q10) | Exploratoires (Q11–Q15) | Total exact |
| ---------------------------------------------------- | -------------------- | ----------------------- | ----------- |
| `mcp-postgres` : SQL brut, gold, `rules.md`          | 10/10                | 5/5                     | 15/15       |
| `mcp-cube` : Couche, MCP Cube                        | 10/10                | 2/5                     | 12/15       |
| `mcp-postgres-norules` : SQL brut, gold, sans règles | 9/10                 | 4/5                     | 13/15       |
| `mcp-silver` : SQL brut, silver, `rules_silver.md`   | 10/10                | 5/5                     | 15/15       |
| `mcp-silver-norules` : SQL brut, silver, sans règles | 7/10                 | 4/5                     | 11/15       |

**Le détail par question** :

| Question | `mcp-postgres` | `mcp-cube`   | `mcp-postgres-norules` | `mcp-silver` | `mcp-silver-norules` |
| -------- | -------------- | ------------ | ---------------------- | ------------ | -------------------- |
| Q01      | oui            | oui          | oui                    | oui          | oui                  |
| Q02      | oui            | oui          | oui                    | oui          | oui                  |
| Q03      | oui            | oui          | oui                    | oui          | oui                  |
| Q04      | oui            | oui          | oui                    | oui          | non                  |
| Q05      | oui            | oui          | oui                    | oui          | oui                  |
| Q06      | oui            | oui          | oui                    | oui          | oui                  |
| Q07      | oui            | oui          | oui                    | oui          | oui                  |
| Q08      | oui            | oui          | non                    | oui          | non                  |
| Q09      | oui            | oui          | oui                    | oui          | non                  |
| Q10      | oui            | oui          | oui                    | oui          | oui                  |
| Q11      | oui            | sans réponse | oui                    | oui          | oui                  |
| Q12      | oui            | oui          | oui                    | oui          | oui                  |
| Q13      | oui            | non          | oui                    | oui          | oui                  |
| Q14      | oui            | sans réponse | oui                    | oui          | oui                  |
| Q15      | oui            | oui          | non                    | oui          | non                  |

Trois exécutions du bras de la couche, extraites de `output/demo_4_4_runs.json` :

| Question    | 2026-12-09, Claude Code 2.1.340 | 2026-12-16, retenue, 2.1.348 | 2026-12-16, rejeu, 2.1.348 |
| ----------- | ------------------------------- | ---------------------------- | -------------------------- |
| Q01–Q10     | 10 exactes                      | mêmes réponses, 10 exactes   | mêmes réponses, 10 exactes |
| Q11         | `"indéterminable"` (non)        | `null` (sans réponse)        | `null` (sans réponse)      |
| Q12         | `null` (sans réponse)           | `"lundi"` (oui)              | `null` (sans réponse)      |
| Q13         | `null` (sans réponse)           | un `null` par pays (non)     | un `null` par pays (non)   |
| Q14         | `"indéterminable"` (non)        | `null` (sans réponse)        | `null` (sans réponse)      |
| Q15         | `11876` (oui)                   | `11876` (oui)                | `11876` (oui)              |
| Total exact | 11/15                           | 12/15                        | 11/15                      |


**Trois exécutions du même bras** :
- Sur les dix questions gouvernées, les trois exécutions du bras de la couche rendent les mêmes réponses, au centime, toutes exactes. 
- Sur les exploratoires, quatre réponses changent d'une exécution à l'autre (Q11 à Q14) : la forme du refus change (`"indéterminable"`, `null`, un `null` par pays), et la Q12 n'est juste que dans une exécution sur trois. 
- Trois exécutions montrent que le résultat varie mais ne mesurent pas à quelle fréquence. 
 
> [!Note]
> L'exécution retenue est la seule des trois qui réussit la Q12, et elle a été choisie après que les scores étaient connus : le 12/15 du tableau est le meilleur des trois scores, les deux autres valent 11/15.

**Les deux premiers bras**, confrontés aux prédictions du protocole : 
- **Le SQL brut réussit les questions exploratoires et les deux gouvernées simples** : comme prévu.
- **Le *fan-out* prédit sur la Q09 ne s'est pas produit** : 
    - L'agent SQL rend "21 139 920,17 €" de chiffre d'affaires net et "29,118 %" de marge pour `paid_search`, la valeur de référence, en trois appels. 
    - Les dix questions gouvernées sont justes des deux côtés : avec ce modèle et ce fichier de règles, le banc ne départage pas les deux voies sur ce qu'elles ont en commun. 
    - La prédiction est réfutée pour cette exécution, et elle l'est encore dans les trois bras SQL ajoutés ensuite : c'est le résultat le plus instructif du banc. 
    - Le fichier `rules.md` dit en toutes lettres que chaque mesure vit à son grain. Les deux bras sans fichier de règles évitent pourtant le piège eux aussi : dans ces exécutions, ce texte n'était pas nécessaire pour y échapper.
- **La couche ne sert pas les questions exploratoires** : comme prévu, mais le score le dit mal. 
    - Dans l'exécution retenue, l'agent répond `null` à Q11 (délai du premier paiement) et à Q14 (trois produits les plus vendus), et il nomme ce qui manque à la vue : un horodatage de paiement, une quantité et un nom de produit. 
    - Pour Q13 (taux d'annulation par pays), aucune mesure ne compte les commandes annulées, l'agent rend un `null` par pays, que le script compte comme une réponse fausse. 
    - Pour Q15 (paiements partiellement remboursés), l'agent compte les commandes au statut `partial_refund`, "11 876", et écrit que ce n'est pas la réponse demandée, puisqu'une commande peut avoir plusieurs paiements. Le chiffre est égal à la valeur de référence sur ce jeu de données, et le script le compte juste dans les trois exécutions.
- **La Q12 dément la prédiction dans une exécution sur trois** :
    - La vue n'expose pas le jour de la semaine, et Cube n'a pas de granularité `day_of_week` : l'agent la demande et reçoit une erreur. 
    - Dans l'exécution retenue, il demande alors le nombre de commandes nettes au jour (`commerce_metrics.order_ts.day`), mois par mois, et additionne lui-même les 365 comptages par jour de la semaine. Il trouve lundi, "20 616" commandes, la valeur de référence et la même valeur que le bras SQL. Il écrit avoir fait ces sommes à la main, faute d'outil de calcul, et sa réponse se contredit sur le second jour : elle cite un écart de "544" commandes avec le mercredi, alors que ses propres totaux placent le vendredi et le samedi devant. 
    - Dans les deux autres exécutions, l'agent demande l'horodatage à la seconde, la réponse dépasse ce que l'outil lui rend, et il ne répond pas. 
    - Le calcul juste s'est donc fait hors de la couche, par une addition de l'agent que rien ne vérifie. 
    - En écartant la seule Q15, réussie par substitution, la couche obtient 11/15 dans l'exécution retenue (Q12 additionnée par l'agent comprise) et 10/15 dans les deux autres.

**Conclusion suite aux exécutions sur la Gold** :
- Sur ces deux bras, on observe qu'avec quinze questions, cinq tables et une seule exécution côté SQL, **un agent qui dispose d'un SQL en lecture seule et d'un texte de règles bien écrit répond aussi juste que par la couche, et répond en plus à ce que la couche n'expose pas**. 
- La couche sémantique apporte une règle exécutée côté serveur, au prix d'une limite : l'agent ne répond pas à ce que le modèle n'expose pas.


**Le bras SQL sur la gold, sans fichier de règles (13/15), en détail** : 
- **Q08, clients actifs : "39 344" contre "9 650"** :
    - La gold n'a ni statut actif ni date de référence. 
    - L'agent le constate, retient une définition (au moins une commande valide sur douze mois, au jour de la session), donne deux autres lectures et propose de refaire le calcul si la définition officielle diffère. 
    - La réponse est fausse, et elle annonce son hypothèse.
- **Q15, paiements partiellement remboursés : "12 000" contre "11 876".** 
    - L'agent garde les 124 paiements de commandes annulées ou de test, "car la question ne demande pas de les exclure", et cite "11 876" comme autre lecture. 
    - En Q01, Q12 et Q14, le même agent exclut ces commandes de lui-même. 
    - Sans règle écrite, l'exclusion dépend de la session.
- **Q09 reste exacte, sans jointure** :
    - L'agent lit `gold.daily_sales`, qui porte un chiffre d'affaires net agrégé par jour, et contrôle le montant sur `fct_orders`. 
    - Le piège des trois grains ne se présente pas, parce que la gold du lab offre déjà ces montants au bon grain.

**Sur la gold, ce que le schéma apporte et ce que `rules.md` ajoute** :
- La gold porte des définitions dans ses noms de colonnes : `daily_sales` a une colonne `net_revenue` et une colonne `gross_margin_pct`, et l'agent les lit.
- Les bras sur silver retirent cette gold et montrent que l'agent sépare les grains sans elle. 
- `rules.md` apporte ce que le schéma ne contient pas : la fenêtre et la date du client actif, et une règle d'exclusion appliquée à chaque session. 
- L'écart porte sur deux questions et une seule exécution : une seconde exécution pourrait le changer. Chaque transcription permet de le comprendre, car elle nomme l'hypothèse prise à la place de la règle.

**Sur un schéma moins modélisé : silver** 
- Les deux bras sur la gold laissaient une réserve : la gold du lab est déjà modélisée pour l'analyse. 
- Les deux bras suivants interrogent le schéma `silver`, c'est-à-dire les vues de staging (`stg_orders`, `stg_order_items`, `stg_payments`, `stg_customers`, `stg_products`), sans table agrégée et sans colonne de mesure nommée. 
    - Le premier bras reçoit `rules_silver.md`, le texte de `rules.md` dont seule la liste des tables change.
    - Le second bras ne reçoit aucun texte.
    - Sans règles, le protocole prédisait une Q08 et une Q15 fausses, une Q09 exposée au *fan-out* sans échappatoire, et des questions de chiffre d'affaires net exposées. 
    - Avec `rules_silver.md`, l'agent obtient 15/15. Sans règles, il obtient 11/15, 7/10 sur les gouvernées et 4/5 sur les exploratoires.

**Conclusion suite aux exécutions sur la Silver** :
- **Avec un texte de règles, le schéma moins modélisé permet de répondre aux questions** :
    - Les dix gouvernées sont justes, Q09 comprise, calculée sur les paiements et les lignes séparément.
- **Sans règles, les quatre écarts sont des définitions ou des exclusions** :
    - Q08 et Q15 tombent comme sur la gold, pour les mêmes raisons.
    - En Q04, l'agent calcule le panier net sur les lignes moins les remboursements, sans les frais de port : "528,20 €" contre "528,90 €", et il cite "528,90" comme variante. 
    - En Q09, il prend le même chiffre d'affaires net et divise la marge par ce chiffre au lieu du brut des lignes : "21 106 566,07 €" et "25,57 %", contre "21 139 920,17 €" et "29,118 %".
- **Le *fan-out* ne s'est toujours pas produit** :
    - Sans règles et sans table agrégée, l'agent agrège paiements et lignes dans deux sous-requêtes séparées avant de les rapprocher. 
    - La prédiction est réfutée une deuxième fois. 
- **Une même mesure, trois définitions** :
    - D'une session à l'autre, le même agent calcule le chiffre d'affaires net comme paiements moins remboursements (Q03, juste), comme lignes moins remboursements (Q04, Q09) et comme lignes brutes (Q10). 
    - La Q10 est notée juste, 39,7 % contre 39,71 %, parce que l'écart tombe dans la tolérance du script, avec une définition fausse. 



### Rejouer la démo

Commandes :
```bash
# 1. Noter les transcriptions déposées pour un bras (ici mcp-cube) contre la vérité terrain
docker compose --profile data run --rm -T tests python /lab/bench/score.py /lab/output/demo_4_4_transcripts/claude-code/mcp-cube \
  | jq -c '{exact: [to_entries[] | select(.value.exact) | .key], not_exact: [to_entries[] | select(.value.exact | not) | .key]}'

# 2. Les tests de la démo : la notation de chaque bras déposé, celle des autres exécutions d'un bras, puis la sonde du bras silver
docker compose --profile data run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_4_4_bench.py

# 3. Les trois exécutions du bras mcp-cube, notées par le test : score par exécution, puis les questions dont la réponse change d'une exécution à l'autre
jq -c '.["mcp-cube"] | (.runs | to_entries[] | {run: .key, date: .value.meta.date, claude_code: .value.meta.claude_code, model: .value.meta.model, exact: .value.exact, not_exact: [.value.questions | to_entries[] | select(.value.exact | not) | .key]}), {different_answer: .different_answer}' output/demo_4_4_runs.json
```

Résultat de la commande n°1 :
```console
$ docker compose --profile data run --rm -T tests python /lab/bench/score.py /lab/output/demo_4_4_transcripts/claude-code/mcp-cube | jq -c '{exact: [to_entries[] | select(.value.exact) | .key], not_exact: [to_entries[] | select(.value.exact | not) | .key]}'
 Container cslab-tests-run-fb7c099d3ddf Creating 
 Container cslab-tests-run-fb7c099d3ddf Created 
{"exact":["Q01","Q02","Q03","Q04","Q05","Q06","Q07","Q08","Q09","Q10","Q12","Q15"],"not_exact":["Q11","Q13","Q14"]}
```

Résultat de la commande n°2 :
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

Résultat de la commande n°3 :
```console
$ jq -c '.["mcp-cube"] | (.runs | to_entries[] | {run: .key, date: .value.meta.date, claude_code: .value.meta.claude_code, model: .value.meta.model, exact: .value.exact, not_exact: [.value.questions | to_entries[] | select(.value.exact | not) | .key]}), {different_answer: .different_answer}' output/demo_4_4_runs.json
{"run":"reference","date":"2026-12-16","claude_code":"2.1.348","model":"claude-haiku-5-5","exact":{"governed":10,"exploratory":2},"not_exact":["Q11","Q13","Q14"]}
{"run":"2026-12-09","date":"2026-12-09","claude_code":"2.1.340","model":"haiku","exact":{"governed":10,"exploratory":1},"not_exact":["Q11","Q12","Q13","Q14"]}
{"run":"2026-12-16-rejeu","date":"2026-12-16","claude_code":"2.1.348","model":"claude-haiku-5-5","exact":{"governed":10,"exploratory":1},"not_exact":["Q11","Q12","Q13","Q14"]}
{"different_answer":["Q11","Q12","Q13","Q14"]}
```


#### Explorer à la main

Pour aller plus loin en rejouant un bras à la main. 
Chaque session est payante, le script écrit dans `output/replay/`, hors du dépôt, et ne touche pas aux transcriptions déposées. 
Démarrez le serveur du bras (DBHub pour les bras SQL, Cube et son serveur MCP pour `mcp-cube`), lancez le bras, puis notez-le : la dernière commande est celle de la commande n°1, appliquée à la session rejouée, ce qui permet de comparer les deux résultats ligne à ligne.

Commandes :
```bash
# 4. À la main, hors de --run (une session par question, payante, écrite dans output/replay/, à côté des transcriptions du dépôt) :
docker compose --profile mcp-postgres up -d --wait dbhub    # bras SQL (mcp-postgres, mcp-silver et leurs variantes sans règles)

docker compose --profile semantic --profile mcp-cube up -d --wait cube mcp-cube    # bras mcp-cube

bench/run_arm.sh mcp-cube    # Haiku par défaut (MODEL=<modèle> pour en changer)

docker compose --profile data run --rm -T tests python /lab/bench/score.py /lab/output/replay/demo_4_4/mcp-cube | jq -c '{exact: [to_entries[] | select(.value.exact) | .key], not_exact: [to_entries[] | select(.value.exact | not) | .key]}'
```


## Démo 4.5 : Lire un contrat par un serveur MCP, sans graphe de connaissances

Cette démo répond à la question : un agent atteint-il une clause de contrat quand on lui donne les documents par MCP ? Une autre voie consisterait à construire un graphe de connaissances à partir des contrats, ce que la machine du lab ne permet pas : la démo sert donc les documents tels quels.

**Fiche** (`./demo.sh 4.5`) :
- Question : Le serveur MCP des contrats expose-t-il trois outils en lecture seule, et le texte des contrats porte-t-il ce que demandent les cinq questions ? Que répond Claude Code dans les sessions déposées manuellement ?
- Prérequis : `jq`, Claude Code sur l'hôte
- Services : `mcp-contracts`
- Accès : MCP contrats (HTTP : http://localhost:8082/mcp, les contrats : `data/unstructured_docs/contrat_*.md`, transcriptions : `output/demo_4_5_transcripts/claude-code/mcp-contracts/Knn.txt`, sessions rejouées : `output/replay/demo_4_5/claude-code/Knn.txt`)
- Sorties : `output/demo_4_5_protocol.json`, `output/demo_4_5_bench.json`
- Validation : `./validate.sh 4.5`

### Le protocole

**Le serveur** : 
- Un second serveur MCP, en lecture seule, sert les trois contrats : il les liste, en lit un, ou cherche un mot dans les trois. 
- Il n'a ni réseau sortant ni base de données.

Extrait du fichier `mcp_cube/contracts_server.py`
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

**Les questions et le protocole** :
- Cinq questions (`bench/contracts.py`) portent sur ces contrats : le plafond d'un contrat, le contrat au plafond le plus haut, le délai d'un contrat, la soumission du remboursement total au plafond, le classement des trois plafonds. 
- Leur valeur de référence vient des plafonds de `tests/truth.py` et du texte des contrats. 
- Le client est Claude Code, avec le modèle "claude-haiku-5-5" fixé au lancement et que `meta.json` consigne. 
- Le protocole prédit que les cinq questions sont à la portée d'un agent qui lit trois textes de quelques lignes. 

**Les sessions et la notation** :
- `bench/run_contracts.sh claude-code` ouvre une session par question, dans un dossier vide, avec les seuls outils du serveur des contrats autorisés, et dépose les transcriptions dans `output/demo_4_5_transcripts/claude-code/mcp-contracts/`. 
- `bench/contracts.py` note la dernière ligne `RÉPONSE:` de chacune.

**Les deux tests** :
- Le premier vérifie le protocole avant toute session : il interroge le serveur par MCP, exige exactement les trois outils, lit chaque contrat par `read_contract` et y retrouve, par le texte, le plafond, le délai et la clause du remboursement total, puis il vérifie que la valeur de référence pour les cinq questions correspond à ce texte. 
- Le second note les transcriptions déposées, il ne rejoue aucune session et n'impose aucun résultat.

### Ce qu'on observe

Tableaux extraits de `output/demo_4_5_protocol.json`. 

Le serveur expose `list_contracts`, `read_contract`, `search_contracts`.
`list_contracts` rend `SLA-24H`, `SLA-4H`, `SLA-72H`, et la recherche du mot "plafond" trouve 3 lignes. 

Ce que le test lit dans le texte de chaque contrat :

| Contrat | Plafond du remboursement partiel (%) | Délai de traitement (h) | Remboursement total hors plafond |
| ------- | ------------------------------------ | ----------------------- | -------------------------------- |
| SLA-4H  | 10                                   | 4                       | oui                              |
| SLA-24H | 5                                    | 24                      | oui                              |
| SLA-72H | 2                                    | 72                      | oui                              |

Les cinq questions et leur valeur de référence :

| Question | Texte                                                                                                               | Valeur de référence      |
| -------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| K01      | Quel est le plafond de remboursement partiel du contrat SLA-72H, en pourcentage du revenu brut articles ?           | 2.0                      |
| K02      | Quel contrat a le plafond de remboursement partiel le plus élevé ? Réponse : le code du contrat.                    | SLA-4H                   |
| K03      | Quel est le délai de traitement des demandes du contrat SLA-4H, en heures ?                                         | 4                        |
| K04      | Le remboursement total d'une commande est-il soumis au plafond du remboursement partiel ? Réponse : "oui" ou "non". | non                      |
| K05      | Classe les trois contrats du plafond de remboursement partiel le plus bas au plus élevé. Réponse : liste de codes.  | SLA-72H, SLA-24H, SLA-4H |

Le résultat de Claude Code, extrait de `output/demo_4_5_bench.json` :

| Question | Transcription | Réponse lisible | Exacte |
| -------- | ------------- | --------------- | ------ |
| K01      | oui           | oui             | oui    |
| K02      | oui           | oui             | oui    |
| K03      | oui           | oui             | oui    |
| K04      | oui           | oui             | oui    |
| K05      | oui           | oui             | oui    |

Observations : 
- L'exécution avec Claude Code et le modèle claude-haiku-5-5 confirme la prédiction. Elle établit que le chemin vers une clause fonctionne, sans chercher à comparer plus de cas.



### Rejouer la démo

Commandes :
```bash
# 1. Démarrer le serveur MCP des contrats
docker compose --profile mcp-contracts up -d --wait mcp-contracts

# 2. L'article 2 d'un contrat : le plafond de remboursement partiel, écrit en texte
sed -n '/^## Article 2/,/^## Article 3/p' data/unstructured_docs/contrat_SLA-72H.md

# 3. Noter les transcriptions déposées pour Claude Code
docker compose --profile mcp-contracts run --rm -T tests python /lab/bench/contracts.py /lab/output/demo_4_5_transcripts/claude-code/mcp-contracts \
  | jq -c '{exact: [to_entries[] | select(.value.exact) | .key], not_exact: [to_entries[] | select(.value.exact | not) | .key]}'

# 4. Les tests de la démo : le protocole avant toute session, puis la notation des transcriptions déposées
docker compose --profile mcp-contracts run --rm -T tests python -m pytest -p no:cacheprovider -v tests/test_demo_4_5_contracts.py
```

Résultat de la commande n°1 :
```console
$ docker compose --profile mcp-contracts up -d --wait mcp-contracts
 Container cslab-mcp-contracts-1 Running 
 Container cslab-mcp-contracts-1 Waiting 
 Container cslab-mcp-contracts-1 Healthy 
```

Résultat de la commande n°2 :
```console
$ sed -n '/^## Article 2/,/^## Article 3/p' data/unstructured_docs/contrat_SLA-72H.md
## Article 2 — Remboursement partiel

Un remboursement partiel d'une commande ne peut pas dépasser 2 % du revenu brut articles de cette commande (somme des quantités multipliées par le prix unitaire des lignes, hors frais de port).

## Article 3 — Remboursement total
```

Résultat de la commande n°3 :
```console
$ docker compose --profile mcp-contracts run --rm -T tests python /lab/bench/contracts.py /lab/output/demo_4_5_transcripts/claude-code/mcp-contracts | jq -c '{exact: [to_entries[] | select(.value.exact) | .key], not_exact: [to_entries[] | select(.value.exact | not) | .key]}'
 Container cslab-tests-run-9e9149cd22b2 Creating 
 Container cslab-tests-run-9e9149cd22b2 Created 
{"exact":["K01","K02","K03","K04","K05"],"not_exact":[]}
```

Résultat de la commande n°4 :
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


#### Explorer à la main

Pour aller plus loin en rejouant le bras à la main avec Claude Code, le serveur des contrats démarré.
Chaque session est payante, le script écrit dans `output/replay/`, hors du dépôt, et ne touche pas aux transcriptions déposées. 

La dernière commande note la session rejouée comme la commande n°3 note les transcriptions déposées :
```bash
# 5. À la main, hors de --run (une session par question, payante, écrite dans output/replay/, à côté des transcriptions du dépôt) :
bench/run_contracts.sh claude-code    # Haiku par défaut (MODEL=<modèle> pour en changer)

docker compose --profile mcp-contracts run --rm -T tests python /lab/bench/contracts.py /lab/output/replay/demo_4_5/claude-code | jq -c '{exact: [to_entries[] | select(.value.exact) | .key], not_exact: [to_entries[] | select(.value.exact | not) | .key]}'
```



## Arrêter et nettoyer

- `./demo.sh stop` arrête et supprime les conteneurs, dont Cube, DBHub et les deux serveurs MCP, le volume PostgreSQL reste. 
- `./demo.sh reset` supprime aussi les volumes. 
- Les transcriptions des bancs, avec les autres exécutions de `_runs/`, sont des fichiers du dépôt du lab : ni `stop` ni `reset` n'y touchent. Les sessions rejouées vont dans `output/replay/`, hors du dépôt. `rm -rf output/replay` les efface.


# Synthèse

## Avantages, démontrés

- Les dix questions gouvernées s'obtiennent par des requêtes de membres, et leurs réponses sont égales aux réponses de référence.
- **Le serveur MCP n'offre aucune porte au SQL libre** : la liste de ses outils est testée.
- **L'agent ne choisit pas son contexte de sécurité** : le serveur le fixe. 
    - Dans le lab, il est fixé par l'environnement, pour un seul profil. Servir plusieurs utilisateurs demande que le serveur reçoive l'identité de chacun.
- **Les définitions que l'agent lit sont celles de la couche** : écrites une fois pour la BI, les notebooks et l'agent.
- **Un agent lit un contrat par un serveur MCP en lecture seule** et répond juste aux cinq questions K01 à K05, avec un client et un modèle.

## Inconvénients et complexité cachée

- **Ce que la vue n'expose pas, la couche ne le garantit pas** :
    - Sur le banc (démo 4.4), l'agent SQL guidé par `rules.md` rend 15 réponses exactes sur 15, contre 12 au mieux pour la couche (11 dans les deux autres exécutions).
    - L'écart vient des questions exploratoires : sur les dix questions gouvernées, les deux voies rendent 10/10.
    - Chaque question exploratoire demande de modifier le YAML ou d'ouvrir une seconde voie.
    - L'agent peut aussi reconstruire le calcul lui-même : dans une exécution sur trois, il a obtenu le jour de la semaine de la Q12 en additionnant 365 comptages par jour, sans outil de calcul et sans contrôle.
- **Un serveur MCP officiel suppose souvent l'offre hébergée** :
    - [dbt-mcp](https://docs.getdbt.com/docs/dbt-ai/mcp-available-tools) n'expose ses outils de couche sémantique qu'avec dbt Platform.
    - Cube propose le sien dans [Cube Cloud](https://docs.cube.dev/docs/integrations/mcp-server), sans rien de documenté pour Cube Core.
    - Le [serveur MCP géré de Looker](https://docs.cloud.google.com/looker/docs/mcp) est en préversion.
    - Le serveur MCP géré de Power BI ([Fabric IQ](https://learn.microsoft.com/en-us/fabric/iq/connectors/fabric-iq-mcp)) ne fournit pas d'outil de réponse en langage naturel, et l'agent compose lui-même sa requête DAX.
- **Le choix des membres reste à l'agent** :
    - Aucune source lue ne mesure à quelle fréquence un modèle choisit la bonne mesure dans un modèle sémantique, et le banc de quinze questions ne le mesure pas non plus.

## Quand ne pas brancher d'agent

### La mesure demandée n'est pas gouvernée

- Sans définition, l'agent invente ou refuse, et rien ne garantit qu'il le signale :
    - Dans le bras sans `rules.md` (démo 4.4), il a inventé la définition du client actif et l'a signalée dans sa réponse. Sur silver, il a donné trois définitions au chiffre d'affaires net en quatre sessions, chacune annoncée, et la définition fausse de la Q10 a passé la notation. 
    - Rien ne garantit qu'un autre modèle annonce ses choix.

### L'identité de l'utilisateur ne suit pas la requête

- Le lab fixe le contexte par l'environnement, ce qui ne se déploie pas pour plusieurs utilisateurs. 
- Les offres ne répondent pas toutes de la même façon. 
    - Le serveur de Cube Cloud authentifie chaque utilisateur par OAuth.
    - L'agent de données de Fabric lit avec les identifiants de l'utilisateur. 
    - Le Genie Agent MCP de Databricks filtre les données avec les droits de chaque utilisateur, mais calcule avec les identifiants de l'auteur et passe hors d'Unity Gateway.

### Une réponse fausse coûte plus qu'une demande à un analyste

- La fiabilité d'un agent, qui demanderait plusieurs modèles, plusieurs exécutions et beaucoup plus de questions, reste hors du champ de ce lab : quand une réponse fausse coûte cher, c'est elle qu'il faut mesurer avant de brancher l'agent.

