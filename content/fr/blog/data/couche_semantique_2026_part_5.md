---
Categories : ["Data"]
Tags : ["Couche sémantique","Cube","dbt","Snowflake","Databricks","BigQuery"]
series : ["Couche Semantique 2026"]
series_order : 5
title : "Couche sémantique 2026 (5/5) : Évaluation et état de l'art"
date : 2027-01-01
draft : true
toc: true
---

Cette série en cinq parties fait le point, à fin 2026, sur la couche sémantique dans une plateforme de données : où placer la définition d'un indicateur, comment l'écrire une seule fois, la gouverner, l'ouvrir aux agents IA et choisir un outil.

Dans cette partie, nous situons neuf solutions sur une grille de six critères, qu'elles vivent dans l'outil de BI, dans l'entrepôt ou dans une couche externe, et lisons leurs statuts à la date de décembre 2026, chacun daté et sourcé.
Nous présenterons aussi deux guides de décision, l'un pour la BI, l'autre pour les agents.

<!--more-->

Cette partie n'exécute rien de nouveau. Elle s'appuie sur les parties précédentes et sur la documentation des éditeurs. 

> [!warning]
> Cette série reflète mes connaissances du sujet à fin 2026. Elle peut contenir des imprécisions, et des évolutions récentes (versions, statuts, prix) peuvent m'avoir échappé.

# Comprendre


## Grille d'évaluation

**La série évalue les solutions sur les six critères suivants** : 
1. Portabilité du modèle : la définition peut-elle sortir de l'outil, par exemple au format Ossie ?
2. Accès agent IA sans réécriture : un agent peut-il utiliser la définition existante, par un serveur MCP ou une API, sans l'écrire une seconde fois ?
3. Cohérence BI et agent IA : le tableau de bord et l'agent s'appuient-ils sur la même définition ?
4. Dépendance à l'entrepôt : quelles sources la solution peut-elle lire, une seule plateforme ou plusieurs ?
5. Coût d'entrée : que faut-il payer pour commencer (licence, offre, calcul) ?
6. Capacité d'exploitation : qui fait tourner le service, et que dit la documentation de sa disponibilité ?


**Règle d'inclusion** : neuf solutions réparties dans trois emplacements. 
L'emplacement dit qui porte la définition. 
- Dans l'outil BI : Looker (LookML), Power BI (modèle sémantique), Strategy Mosaic
- Dans l'entrepôt : Snowflake Semantic Views, Databricks Metric Views, BigQuery measures
- Dans une couche externe : dbt Semantic Layer, Cube Core, AtScale


### Matrice de synthèse

| Solution                     | Portabilité du modèle                                 | Accès agent IA sans réécriture                                | Cohérence BI et agent IA          | Dépendance à l'entrepôt                                               | Coût d'entrée                                   | Capacité d'exploitation                 |
| ---------------------------- | ----------------------------------------------------- | ------------------------------------------------------------- | --------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------- | --------------------------------------- |
| Looker (LookML)              | Ossie : import seul, en développement                 | MCP éditeur, préversion                                       | Même modèle pour la BI et l'agent | SQL poussé vers l'entrepôt, interfaces ouvertes sur BigQuery seulement | Sur devis ou commercial                         | Service géré, SLA                       |
| Power BI (modèle sémantique) | Ossie : import et export, en développement            | MCP éditeur, GA                                               | Même modèle pour la BI et l'agent | Sources multiples, Fabric pour le mode Direct Lake                    | Prix public                                     | Service géré, disponibilité annoncée    |
| Strategy Mosaic              | Ossie : import et export, avec limites                | MCP éditeur, statut non trouvé                                | Deux modes aux écarts documentés  | Deux modes (direct ou en mémoire)                                     | Aucune information                              | Aucune information                      |
| Snowflake Semantic Views     | Ossie : import et export, préversion                  | MCP éditeur, statut non trouvé                                | Même modèle pour la BI et l'agent | Plateforme unique                                                     | Messages Cortex Analyst + compute de l'entrepôt | Aucun service à déployer                |
| Databricks Metric Views      | Ossie : import et export, en développement            | MCP éditeur, GA (Genie One), préversion (Genie Agent)         | Même modèle pour la BI et l'agent | Plateforme unique                                                     | Aucun coût supplémentaire                       | Aucun service à déployer                |
| BigQuery measures            | Ossie : export seul, en développement                 | MCP éditeur, GA                                               | Non établi par la documentation   | Plateforme unique                                                     | Compute de l'entrepôt                           | Service géré, SLA                       |
| dbt Semantic Layer           | Ossie : import et export, avec limites                | MCP réservé à l'offre payante                                 | Même modèle pour la BI et l'agent | SQL poussé vers l'entrepôt                                            | MetricFlow : open source ; Platform : payant    | Platform : service géré, SLA non relevé |
| Cube Core                    | Ossie : import et export, préversion                  | Core : API REST et SQL, Cloud : MCP sur toutes les offres     | Même modèle pour la BI et l'agent | SQL poussé vers l'entrepôt                                            | Core : open source, exploitation à votre charge | Core : à opérer                         |
| AtScale                      | Ossie : aucun convertisseur trouvé, format ouvert SML | MCP éditeur, statut non trouvé                                | Même modèle pour la BI et l'agent | Entrepôts listés                                                      | Sur devis ou commercial                         | Aucune information                      |


### Accès, portabilité, dépendance

#### Dans l'outil de BI

| Critère                        | Looker (LookML)                                                                                                                                                                                                   | Power BI (modèle sémantique)                                                                                                                                                                                                                                       | Strategy Mosaic                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Portabilité du modèle          | [LookML](https://docs.cloud.google.com/looker/docs/what-is-lookml), Ossie : [convertisseur d'Ossie vers LookML](https://github.com/apache/ossie-converters/tree/main/bigquery) dans un seul sens en développement | [Modèle sémantique Power BI](https://learn.microsoft.com/en-us/fabric/data-warehouse/semantic-models), Ossie : [convertisseur du projet](https://github.com/apache/ossie-converters/tree/main/microsoft) dans les deux sens sur une spécification en développement | [Objets de schéma Strategy](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/attributes_in_model.htm), Ossie : [import et export](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/mosaic_osi_import.htm) dans le produit depuis 2026-07 ([notes de version](https://www2.strategy.com/producthelp/current/readme/en-us/content/whats_new.htm)) |
| Accès agent IA sans réécriture | [MCP géré](https://docs.cloud.google.com/looker/docs/mcp) en préversion, conversation par [MCP Toolbox](https://mcp-toolbox.dev/integrations/looker/tools/looker-conversational-analytics/)                       | [Fabric IQ MCP](https://learn.microsoft.com/en-us/fabric/iq/connectors/fabric-iq-mcp) : GA, lecture seule, l'agent compose du DAX                                                                                                                                  | [Serveur MCP de Strategy](https://www2.strategy.com/producthelp/Current/NextGenAI/en-us/Content/agent_MCPServerIntegration.htm), point d'accès Mosaic intégré depuis Strategy One de mars 2026                                                                                                                                                                                                 |
| Dépendance à l'entrepôt        | SQL généré vers l'entrepôt, [JDBC](https://docs.cloud.google.com/looker/docs/sql-interface) et [connecteur Tableau](https://docs.cloud.google.com/looker/docs/tableau-connector) sur BigQuery                     | Sources multiples en Import ou DirectQuery ([sources de données](https://learn.microsoft.com/en-us/power-bi/connect-data/desktop-data-sources)), Fabric pour le mode [Direct Lake](https://learn.microsoft.com/en-us/fabric/data-warehouse/semantic-models)                                                                                                        | Deux modes de requête, [Live ou In-Memory](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/mosaic_studio_limitations.htm)                                                                                                                                                                                                                                                   |

#### Dans l'entrepôt

| Critère | Snowflake Semantic Views | Databricks Metric Views | BigQuery measures |
|---|---|---|---|
| Portabilité du modèle | [Objet de schéma](https://docs.snowflake.com/en/user-guide/views-semantic/overview), Ossie : [export](https://docs.snowflake.com/en/sql-reference/functions/system_read_ossie_yaml_from_semantic_view) et [import](https://docs.snowflake.com/en/sql-reference/stored-procedures/system_create_semantic_view_from_ossie_yaml) en préversion | Définition en [YAML versionné](https://docs.databricks.com/aws/en/metric-views/data-modeling/syntax), [convertisseur Ossie](https://github.com/apache/ossie-converters/tree/main/databricks) dans les deux sens en développement | Définition en SQL sur un property graph ([billet Google](https://cloud.google.com/blog/products/data-analytics/bigquery-measures-ga-unifying-bi-metrics-and-knowledge-graphs)), Ossie : [export seulement](https://github.com/apache/ossie-converters/blob/main/interop/README.md) en développement |
| Accès agent IA sans réécriture | [MCP géré](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-mcp) : agent Cortex recommandé | [Genie One MCP](https://docs.databricks.com/aws/en/agents/mcp-tools/genie-mcp) en GA, [Genie Agent MCP](https://docs.databricks.com/aws/en/agents/mcp-tools/genie-agent) en Public Preview | [Serveur MCP distant de la Conversational Analytics API](https://docs.cloud.google.com/gemini/data-agents/conversational-analytics-api/release-notes) en GA, [serveur MCP BigQuery](https://docs.cloud.google.com/bigquery/docs/use-bigquery-mcp) : métadonnées et SQL, sans outil de conversation, [MCP Toolbox](https://mcp-toolbox.dev/integrations/bigquery/tools/bigquery-conversational-analytics/) à héberger |
| Dépendance à l'entrepôt | [Données Snowflake seulement](https://docs.snowflake.com/en/user-guide/views-semantic/overview) | Unity Catalog | Entrepôt BigQuery |

#### Dans une couche externe

| Critère | dbt Semantic Layer | Cube Core | AtScale |
|---|---|---|---|
| Portabilité du modèle | Ossie : [lecture et écriture de documents](https://docs.getdbt.com/docs/build/ossie-semantic-models) avec des limitations | Ossie : [import et export](https://docs.cube.dev/docs/integrations/apache-ossie) en préversion, [CLI et convertisseur ouvert](https://cube.dev/blog/introducing-apache-ossie-integration) | [SML](https://www.atscale.com/press/atscale-announces-the-open-source-release-of-semantic-modeling-language/) : YAML ouvert sous Apache 2.0, [convertisseurs](https://github.com/semanticdatalayer/sml-converters) de dbt et de Power BI vers SML, et de SML vers Cortex Analyst. Aucun convertisseur Ossie trouvé |
| Accès agent IA sans réécriture | [MCP](https://docs.getdbt.com/docs/dbt-ai/mcp-available-tools) avec dbt Platform seulement | API REST, [MCP hébergé](https://docs.cube.dev/docs/integrations/mcp-server) dans Cube Cloud seulement | [Serveur MCP d'AtScale](https://documentation.atscale.com/container/connect-integrate/connecting-with-ai) : métrique demandée par son nom, SQL d'entrepôt récupérable, outils d'écriture de modèles SML aussi exposés ([billet de l'éditeur](https://www.atscale.com/blog/connect-ai-agent-semantic-layer-mcp/)) |
| Dépendance à l'entrepôt | SQL compilé vers l'entrepôt | [Pushdown](https://cube.dev/docs/product/caching) vers l'entrepôt | À la volée, sans copie. Entrepôts pris en charge : Databricks SQL, BigQuery, Snowflake, Redshift, PostgreSQL 14 ([documentation](https://documentation.atscale.com/container/product-requirements/supported-tools-and-platforms)) |


### Coût d'entrée, exploitation, cohérence

#### Dans l'outil de BI

| Critère | Looker (LookML) | Power BI (modèle sémantique) | Strategy Mosaic |
|---|---|---|---|
| Coût d'entrée | [Sur devis](https://cloud.google.com/looker/pricing) | [Pro 14 $ et Premium par utilisateur 24 $](https://www.microsoft.com/en-us/power-platform/products/power-bi/pricing), capacité Fabric à prix variable | Aucune information |
| Capacité d'exploitation | Service géré par Google : [SLA](https://cloud.google.com/terms/looker-core/sla) de 99,5 % (Standard) et 99,9 % (Enterprise, Embed) | SaaS : [99,9 % de disponibilité annoncé](https://learn.microsoft.com/en-us/azure/well-architected/microsoft-fabric/reliability) par le guide de fiabilité | Aucune information |
| Cohérence BI et agent IA | Les mêmes modèles LookML servent l'[Open SQL Interface](https://docs.cloud.google.com/looker/docs/sql-interface) et le [MCP géré](https://docs.cloud.google.com/looker/docs/mcp) | Le [MCP](https://learn.microsoft.com/en-us/fabric/iq/connectors/fabric-iq-mcp) exécute du DAX sur un modèle sémantique par appel | Deux modes de requête : la [page des limites](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/mosaic_studio_limitations.htm) prévient de "Differences between Live and In-Memory answers for the same view" |

#### Dans l'entrepôt

| Critère                  | Snowflake Semantic Views                                                                                                                                                  | Databricks Metric Views                                                                                                                                                                                                    | BigQuery measures                                                                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Coût d'entrée            | Basé sur le coût du compute Snowflake                                                                                                                                     | Basé sur le coût du compute Databricks                                                                                                                                                                                     | Basé sur le coût du compute BigQuery                                                                                                                       |
| Capacité d'exploitation  | Objet de schéma, aucun service à déployer                                                                                                                                 | Objet Unity Catalog ; [matérialisation](https://docs.databricks.com/aws/en/uc-semantics/metric-views/manage), calcul serverless requis                                                                                     | [SLA de BigQuery](https://cloud.google.com/bigquery/sla) de 99,99 % hors édition Standard, measures disponibles avec les éditions Enterprise et Enterprise Plus ou à la tarification à la demande, pas en édition Standard   |
| Cohérence BI et agent IA | Un même objet s'interroge par `SELECT` et se branche sur Cortex Analyst et les agents ([documentation](https://docs.snowflake.com/en/user-guide/views-semantic/querying)) | [Genie](https://docs.databricks.com/aws/en/genie-agents/concepts) accepte les Metric Views, les [tableaux de bord](https://docs.databricks.com/aws/en/dashboards/manage/data-modeling/datasets) les lisent par `MEASURE` | La [vue d'ensemble](https://docs.cloud.google.com/bigquery/docs/graph-overview) dit que des agents peuvent utiliser les measures, sans dire par quel accès |

#### Dans une couche externe

| Critère                  | dbt Semantic Layer                                                                                                                                                                       | Cube Core                                                                                                                                                                                                                                                             | AtScale                                                                                                                                                   |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Coût d'entrée            | MetricFlow Apache 2.0 ([billet dbt Labs](https://www.getdbt.com/blog/open-source-metricflow-governed-metrics)), [API de service payante](https://docs.getdbt.com/docs/dbt-apis/sl-jdbc)  | [pile de production](https://docs.cube.dev/admin/deployment/core#production-checklist) à opérer, Cube Cloud Enterprise                                                                                                                                                | Commercial                                                                                                                                                |
| Capacité d'exploitation  | [Service payant](https://docs.getdbt.com/docs/dbt-apis/sl-jdbc), [interrogation](https://docs.getdbt.com/docs/use-dbt-semantic-layer/setup-sl) en environnement de déploiement seulement | [Production](https://docs.cube.dev/admin/deployment/core#production-checklist) : au moins 2 API, un refresh worker, un routeur, 2 workers Cube Store. [Haute disponibilité](https://docs.cube.dev/cube-core/running-in-production) : au moins 2 clusters indépendants | Versions Installer et Container                                                                                                                           |
| Cohérence BI et agent IA | Métrique "refreshed everywhere it's invoked" d'après la [documentation](https://docs.getdbt.com/docs/use-dbt-semantic-layer/dbt-sl), agents par le MCP dbt                               | Utilisation de la SQL API ou de la REST API                                                                                                                                                                                                                           | [C2026.3.0](https://documentation.atscale.com/container/release-notes/C2026.3/new-features-and-improvements) : chaînes JDBC "consistent for all BI tools" |




## État de l'art - décembre 2026

Le schéma suit le trajet d'une donnée, de l'entrepôt jusqu'au consommateur, et place les neuf solutions de la grille à leur emplacement, selon l'éditeur qui porte la définition. 
Les flèches pleines vont de la donnée vers le consommateur, la requête fait le chemin inverse. 
Un format d'échange relie les trois emplacements sans exécuter de requête, et un catalogue documente les définitions sans les calculer.

```mermaid
flowchart LR
    TAB[("Entrepôt de données<br/>tables/vues")]
    subgraph BI["Couche sémantique dans l'outil de BI"]
        LK["Looker (LookML)"]
        PBI["Power BI / Fabric"]
        MOS["Strategy Mosaic"]
    end
    subgraph DW["Couche sémantique dans l'entrepôt"]
        SV["Snowflake Semantic Views"]
        MV["Databricks Metric Views"]
        BQ["BigQuery measures"]
    end
    subgraph EXT["Couche sémantique externe"]
        DBT["dbt Semantic Layer"]
        CUBE["Cube"]
        ATS["AtScale"]
    end
    TOOL["Outil de BI tiers"]
    subgraph CONS["Consommateurs"]
        HUM["Analystes<br/>tableaux de bord, exploration"]
        AG["Agents IA"]
    end
    OSSIE[["Apache Ossie"]]
    CAT[("Catalogue")]
    TAB -->|"objets lus par la définition"| DW
    TAB -->|"calcul exécuté dans l'entrepôt"| EXT
    TAB -->|"objets lus par la définition"| BI
    DW -->|"valeurs servies en SQL"| TOOL
    EXT -->|"valeurs servies par le connecteur"| TOOL
    BI -.->|"interfaces ouvertes<br/>selon l'offre"| TOOL
    TOOL --> HUM
    BI -->|"valeurs servies par l'outil"| HUM
    DW -.->|"accès selon l'outil"| AG
    EXT -.->|"accès selon l'outil"| AG
    BI -.->|"accès selon l'outil"| AG
    OSSIE -.->|"format d'échange"| DW
    OSSIE -.->|"format d'échange"| EXT
    OSSIE -.->|"format d'échange"| BI
    DW -.->|"définitions ingérées<br/>selon le catalogue"| CAT
    EXT -.->|"définitions ingérées<br/>selon le catalogue"| CAT
    BI -.->|"définitions ingérées<br/>selon le catalogue"| CAT
    CAT -.->|"accès à la documentation"| CONS
```

Trois trajets coexistent :
1. Dans l'outil de BI, la même définition est lue par les tableaux de bord de l'outil et ouverte aux outils tiers par des interfaces propres à chaque offre. 
2. Dans l'entrepôt, la définition est un objet de l'entrepôt que l'outil de BI interroge en SQL. 
3. Dans la couche externe, un service s'intercale entre l'entrepôt et l'outil de BI, et pousse le calcul vers l'entrepôt. 

Pour les agents, l'accès passe par le serveur MCP ou l'API de l'éditeur, quand il existe. 

### Dans l'outil BI

Tableau et Qlik, présentés en fin de section, ne font pas partie des neuf solutions évaluées sur la grille.

- **Looker**
    - [LookML](https://docs.cloud.google.com/looker/docs/what-is-lookml) est un langage déclaratif que le générateur SQL de Looker traduit avant exécution sur l'entrepôt. 
    - Looker ouvre ses modèles à des outils tiers de trois façons (la définition reste du LookML, l'outil tiers interroge le modèle sans le recevoir) :
        - L'*[Open SQL Interface](https://docs.cloud.google.com/looker/docs/sql-interface)* sert toute application JDBC, uniquement sur des projets BigQuery. 
        - Le [connecteur Tableau](https://docs.cloud.google.com/looker/docs/tableau-connector) exige aussi un modèle BigQuery et ne joint pas deux Explores.
        - Le [connecteur Power BI](https://docs.cloud.google.com/looker/docs/powerbi-connector) semble assez limité.
- **Power BI et Fabric** :
    - Dans Fabric, la couche sémantique est le [modèle sémantique Power BI](https://learn.microsoft.com/en-us/fabric/data-warehouse/semantic-models), élément Fabric indépendant. Depuis le 2025-09-05, il n'est plus créé automatiquement avec un entrepôt, un lakehouse ou un élément miroir. Un nouveau modèle créé sur un entrepôt Fabric est en mode Direct Lake.
    - [Fabric IQ](https://learn.microsoft.com/en-us/fabric/iq/overview), en préversion, ajoute une ontologie qui reprend les mesures DAX comme métriques. 
        - La définition vit dans le modèle Power BI, en DAX, et non dans l'entrepôt.
    - Côté agents, [Fabric IQ MCP](https://learn.microsoft.com/en-us/fabric/iq/connectors/fabric-iq-mcp) donne un accès en lecture seule où l'agent compose son DAX.
- **Strategy Mosaic** :
    - Couche "universelle" proposée par Strategy
    - Les attributs et métriques sont des [objets de schéma créés dans Mosaic Studio](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/attributes_in_model.htm), accessibles par [JDBC, XMLA, REST et Python](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/mosaic_connector.htm). 
    - [Tableau](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/usl_tableau.htm) passe par le pilote JDBC Trino pour se connecter à Strategy. 
    - L'accès avec Power BI par requête DAX est une "[Preview Feature](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/mosaic_powerbi_dax.htm)"
    - L'[import et l'export Ossie](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/mosaic_osi_import.htm) semblent être disponibles mais pas encore matures (avec certaines limitations à l'export comme à l'import).
- **Tableau (Salesforce)** :
    - La couche sémantique de Tableau est un [modèle sémantique](https://help.tableau.com/current/tableau-next/en-us/tableau_next_overview.htm) : un modèle de données et des définitions métier (noms de champs, agrégations, calculs), créé dans Data 360 ou dans Tableau Next, les métriques se construisent dessus. 
    - Tableau Desktop (depuis la 2025.2) et Tableau Cloud le lisent par le [connecteur Tableau Semantics](https://help.tableau.com/current/pro/desktop/en-us/examples_tableau_semantics.htm).
    - Pour Ossie, Salesforce et Tableau disent avoir [contribué le traducteur sémantique Tableau](https://www.salesforce.com/blog/alliance-to-apache-next-chapter-for-open-semantics/) et le [dépôt des convertisseurs](https://github.com/apache/ossie-converters) contient des dossiers `salesforce` et `tableau`.
- **Qlik** :
    - Les [modèles sémantiques](https://help.qlik.com/en-us/cloud-services/Subsystems/Hub/Content/Sense_Hub/DataIntegration/DataProducts/semantic-models-in-data-products.htm) vivent dans les data products : tables, relations, dimensions et mesures, qui apparaissent comme objets maîtres (*master items*) dans les applications. Dimensions et mesures peuvent être liées à des termes du glossaire, et l'accès suit les règles du data product. 
    - Les [limites connues](https://help.qlik.com/en-US/cloud-services/Subsystems/Hub/Content/Sense_Hub/DataIntegration/DataProducts/semantic-models-known-issues.htm) : pas d'export du modèle vers un fichier, pas d'import depuis un autre tenant.
    - Le [serveur MCP de Qlik](https://help.qlik.com/en-US/cloud-services/Subsystems/Hub/Content/Sense_Hub/QlikMCP/Qlik-MCP-server.htm) propose des [outils](https://help.qlik.com/en-US/cloud-services/Subsystems/Hub/Content/Sense_Hub/QlikMCP/Qlik-MCP-server-tools.htm) qui lisent, créent, modifient et suppriment le modèle sémantique d'un data product.


### Dans l'entrepôt 

- **Snowflake Semantic Views** :
    - [Objet natif de schéma](https://docs.snowflake.com/en/user-guide/views-semantic/overview), consommé par Cortex Analyst et interrogeable en SQL. 
    - Il ne voit que les données de l'entrepôt Snowflake. 
    - Il convient aux équipes dont les données sont déjà dans Snowflake.
- **Databricks Unity Catalog Metric Views** :
    - Les metric views définissent des métriques en SQL, gouvernées par Unity Catalog. 
    - La GA "Unity Catalog Business Semantics" date du [2026-04-02](https://www.databricks.com/blog/redefining-semantics-data-layer-future-bi-and-ai), et des sous-fonctionnalités (window measures, partage OpenSharing) sont passées en GA séparément le [2026-10-06](https://docs.databricks.com/aws/en/release-notes/product/2026/october). 
    - L'assistant [Genie One](https://docs.databricks.com/aws/en/agents/mcp-tools/genie-mcp) s'appuie sur elles. 
- **BigQuery measures** :
    - Une `MEASURE(...)` déclarée dans un *property graph* BigQuery, verrouillée sur une clé pour éviter le double comptage, interrogée par `GRAPH_EXPAND` et `AGG`. 
    - BigQuery Graph en GA le 2026-08-31, measures en GA le 2026-11-10 ([Blog GCP](https://cloud.google.com/blog/products/data-analytics/bigquery-measures-ga-unifying-bi-metrics-and-knowledge-graphs)). 
- **Redshift et Azure Synapse** :
    - Aucun service ne semble gérer des objets pouvant être considérés comme faisant partie d'une couche sémantique.



### Couche externe 

- **dbt Semantic Layer et MetricFlow** :
    - MetricFlow est passé en Apache 2.0 le 2025-10-14 ([billet dbt Labs](https://www.getdbt.com/blog/open-source-metricflow-governed-metrics)). 
    - Le service hébergé qui expose les métriques par JDBC, GraphQL et SDK reste [payant](https://docs.getdbt.com/docs/dbt-apis/sl-jdbc) (dbt Platform).
- **Cube** :
    - Cube Core est sous [licence Apache 2.0](https://cube.dev/docs/product/administration/distribution) et [pousse le calcul vers l'entrepôt désigné](https://cube.dev/docs/product/caching).
    - Sa [pile de production](https://docs.cube.dev/admin/deployment/core#production-checklist) comprend au moins deux instances d'API, un refresh worker, un routeur Cube Store et au moins deux workers Cube Store.
    - L'[API DAX](https://docs.cube.dev/reference/core-data-apis/dax-api), qui donne un accès natif à Power BI, est une fonction de Cube Cloud, plan Enterprise. 
- **AtScale** :
    - "Universal semantic layer" commercial ([site de l'éditeur](https://www.atscale.com)) : il interroge les entrepôts cloud à la volée sans copie et accélère par des agrégats construits dans l'entrepôt. 

### Ossie, l'axe d'échange

- Apache Ossie est une spécification ouverte de couche sémantique et d'ontologie, son but est qu'à terme un modèle écrit dans un outil soit lu par les autres. [La mention de l'ASF reprise par le projet](https://github.com/apache/ossie/blob/main/DISCLAIMER) précise que "le statut d'incubation ne reflète pas nécessairement l'exhaustivité ou la stabilité du code". 
- Deux limites de portée :
    - Un format décrit des définitions : l'exécution reste aux moteurs. 
    - Un échange peut couvrir moins que le modèle d'origine. Par exemple :
        - l'export de [Mosaic](https://www2.strategy.com/producthelp/Current/Mosaic/en-us/Content/mosaic_osi_import.htm) perd filtres de sécurité, ACL et hiérarchies.
        - Le lab de la partie 2 a permis d'expérimenter l'export de [dbt Core 1.12.8](https://docs.getdbt.com/docs/build/ossie-semantic-models) : sur les quatre métriques mono-dataset, l'expression exportée enveloppe l'agrégat écrit dans un second agrégat et PostgreSQL la refuse ("aggregate function calls cannot be nested"), alors que l'expression écrite rend la valeur attendue. L'export ajoute aussi une relation et décompose `aov_net` en numérateur et dénominateur. 



### Catalogues et agents

Les catalogues portent le sens que la couche sémantique ne porte pas : définitions de termes, relations, propriétaires, lignage. Les parties 1 et 3 ont situé les catalogues par rapport à la couche sémantique. 
Les cinq catalogues ci-dessous exposent le contexte par un serveur MCP.
Nous n'avons pas assez d'information pour définir la maturité et le statut des serveurs MCP pour les cinq solutions. 

Les catalogues : 
- OpenMetadata : [documentation MCP](https://docs.open-metadata.org/v2.1.x/how-to-guides/mcp/reference)
- DataHub : [documentation MCP](https://docs.datahub.com/docs/features/feature-guides/mcp)
- Collibra : [page produit](https://www.collibra.com/products/mcp-server)
- Actian, ex-Zeenea : [page produit](https://www.actian.com/mcp-server/)
- DataGalaxy : [page produit](https://www.datagalaxy.com/en/product/mcp-server/)

> [!Tip]
> Les catalogues peuvent répondre à "que veut dire ce terme, où vit-il, qui en est responsable, d'où vient-il". 
> Pour avoir un chiffre, l'agent passe par un outil sur une couche sémantique, un outil BI ou l'entrepôt. 

### Agents : qui propose quoi

Chaque éditeur pose une condition différente pour l'accès d'un agent à la couche :

| Outil      | Serveur MCP donnant accès à la couche                                                                                                                                        | Condition ou statut                                                                             | Identité                                                                                                                             |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| dbt        | [`dbt-mcp`](https://docs.getdbt.com/docs/dbt-ai/setup-local-mcp) : `list_metrics`, `get_dimensions`, `query_metrics`…                                                        | [Outils Semantic Layer](https://docs.getdbt.com/docs/dbt-ai/mcp-available-tools) : dbt Platform | Jeton de service                                                                                                                     |
| Cube       | [Serveur hébergé](https://docs.cube.dev/docs/integrations/mcp-server), [plus de trente outils](https://docs.cube.dev/docs/integrations/mcp-server/tools)                     | Cube Cloud                                                                                      | OAuth PKCE, chaque outil s'exécute comme l'utilisateur                                                                               |
| Snowflake  | [Serveur géré](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-mcp) : `CORTEX_AGENT_RUN` (recommandé) ou `CORTEX_ANALYST_MESSAGE`                    | `CORTEX_ANALYST_MESSAGE` : Semantic Views seulement. Serveur MCP : 50 outils au plus                          | OAuth Snowflake ou externe                                                                                                           |
| Databricks | [Genie One MCP](https://docs.databricks.com/aws/en/agents/mcp-tools/genie-mcp), [Genie Agent MCP](https://docs.databricks.com/aws/en/agents/mcp-tools/genie-agent)           | Genie One MCP : GA, Genie Agent MCP : Public Preview                                            | Données : permissions Unity Catalog de l'utilisateur, Genie Agent MCP : calcul avec les identifiants de l'auteur, hors Unity Gateway |
| Looker     | [Serveur géré](https://docs.cloud.google.com/looker/docs/mcp), [MCP Toolbox](https://mcp-toolbox.dev/integrations/looker/prebuilt-configs/looker/) pour les autres instances | Préversion, instances hébergées par Looker, outils désactivés par défaut                        | OAuth 2.1                                                                                                                            |
| Power BI   | [Fabric IQ MCP](https://learn.microsoft.com/en-us/fabric/iq/connectors/fabric-iq-mcp) : `GetSemanticModelSchema`, `ExecuteQuery` (DAX)                                       | GA, lecture seule, ne prend en charge ni les ontologies Fabric ni les data agents               | Entra ID délégué                                                                                                                     |
| Superset   | [MCP intégré](https://superset.apache.org/admin-docs/configuration/mcp-server/) : `list_metrics`, `query_dataset`, `get_compatible_dimensions`, `execute_sql`…               | Authentification désactivée par défaut                                                          | JWT si l'authentification est activée, RBAC activé par défaut                                                                        |
| Metabase   | [MCP intégré](https://www.metabase.com/docs/latest/ai/mcp), [23 outils](https://www.metabase.com/docs/latest/ai/mcp-tools) dont `execute_query`, `glossary`, `execute_sql`   | Tous plans                                                                                      | OAuth 2.0 ; les droits de l'utilisateur plafonnent l'agent                                                                           |


**Les assistants des plateformes** : 

| Plateforme   | Assistant                                                                                                                          | S'appuie sur                                                          | Exposition MCP                                                                                                                                               |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Databricks   | Genie One                                                                                                                          | Metric Views, Unity Ontology (présentée plus bas)                     | Genie One MCP                                                                                                                                                |
| Snowflake    | [CoWork](https://docs.snowflake.com/en/user-guide/snowflake-cortex/snowflake-cowork) (ex-Snowflake Intelligence), Cortex Agents    | Semantic Views, modèles sémantiques, Cortex Search                    | Serveur MCP géré exposant un Cortex Agent                                                                                                                    |
| Google Cloud | [Conversational Analytics API](https://docs.cloud.google.com/gemini/data-agents/conversational-analytics-api/integration-patterns) | Sources BigQuery et Looker                                            | Serveur MCP distant de l'API (`list_data_agents`, `get_data_agent`, `chat`), MCP Toolbox for Databases reste un outil à héberger                             |
| Microsoft    | [Agent de données Fabric](https://learn.microsoft.com/en-us/fabric/data-science/concept-data-agent)                                | Lakehouse, entrepôt, modèle Power BI, KQL, ontologie, Microsoft Graph | [Serveur MCP à outil unique](https://learn.microsoft.com/en-us/fabric/data-science/data-agent-mcp-server)                                                    |


**[MCP Toolbox for Databases](https://github.com/googleapis/mcp-toolbox)** est un serveur MCP open source sous licence Apache 2.0, à héberger. 
Il fonctionne en configuration préconstruite ou avec des outils déclarés dans `tools.yaml`, et couvre de nombreuses sources, aussi bien Google Cloud que d'autres (PostgreSQL, MySQL, SQL Server, Snowflake, Trino, ClickHouse, etc.).


### Ontologies d'éditeurs

La couche sémantique dit comment un indicateur se calcule, l'ontologie dit ce que sont les objets métier et comment ils sont reliés (partie 3).
L'écrire à la main est long : trois offres en produisent un premier jet à partir de l'existant.

| Offre | Part de quoi | Ce qui est produit | Ce que fait l'humain | Statut |
|---|---|---|---|---|
| [Fabric IQ](https://learn.microsoft.com/en-us/fabric/iq/ontology/overview) (Microsoft) | Modèles sémantiques Power BI, sources Fabric connectées | Types d'entités et relations, les mesures DAX deviennent des métriques | Relit les changements proposés par l'agent d'ontologie avant de les appliquer | Préversion |
| [Unity Ontology](https://docs.databricks.com/aws/en/genie/genie-ontology) (Databricks, ex-Genie Ontology) | Metric views, tableaux de bord, requêtes SQL, outils de BI externes | Des extraits (*snippets*) : définitions de métriques, sources de référence, règles métier, chacun avec un score d'autorité | Ne modifie pas un extrait : corrige la source, ou déclare la définition (metric view par exemple) | GA |
| [Auto-Ontology](https://github.com/NVIDIA/auto-ontology) (NVIDIA, Apache 2.0) | Métadonnées (tables, clés, vues, historique de requêtes) et profilage des valeurs | Des termes métier et leurs attributs SQL, lus par les agents via MCP | Teste avec de vraies questions, corrige puis certifie | Aucune release publiée |

**"Généré" ne veut pas dire "validé"** :
- Fabric IQ et Auto-Ontology placent une relecture humaine dans le parcours.
- Unity Ontology construit et entretient le contexte appris tout seul : sa documentation ne décrit pas d'étape de validation.
    - Un vieux tableau de bord qui oublie d'exclure les commandes de test peut donc nourrir ce contexte. La parade : déclarer la mesure dans une metric view, que l'ontologie classe au-dessus.

> [!Warning]
> Dans Unity Ontology, les extraits tirés de sources externes (un outil de BI, par exemple) sont visibles de tous les utilisateurs du compte, quels que soient leurs droits dans l'outil d'origine.

Aucune de ces trois offres n'est testée dans le lab.


# Expérimenter

## Rejouer toute la série

Le code source de toute la série est dans le dépôt Git [cslab2026](https://github.com/pragmatias/cslab2026).
Un seul script, `validate.sh`, rejoue les démos des parties 1 à 4 depuis la racine du lab. Il repart de zéro à chaque fois et ne réussit que si tous les tests passent.

Commandes :
```bash
# 1. Lister les démos et les tests que chacune lance
./validate.sh --list
# 2. Tout reconstruire de zéro et lancer tous les tests ; les services s'arrêtent à la fin
./validate.sh
```

Résultat de la commande n°1 :
```console
$ ./validate.sh --list
1.1    tests/test_demo_1_1_divergence.py::test_every_naive_query_drifts
1.2    tests/test_demo_1_2_rule_once.py
1.3    tests/test_demo_1_3_average_of_averages.py::test_runs tests/test_demo_1_3_ratio_cube.py
1.4    tests/test_demo_1_4_share_of_total.py
1.5    tests/test_demo_1_5_bi_sql_api.py
1.6    tests/test_demo_1_6_concordance.py
1      (part 1 only) tests/test_part_1_dataset.py
2.1    tests/test_demo_2_1_cube_model.py
2.2    tests/test_demo_2_2_fan_out.py
2.3    tests/test_demo_2_3_pre_aggregation.py tests/test_demo_2_3_latency.py
2.4    tests/test_demo_2_4_export_ossie.py
3.1    tests/test_demo_3_1_rls_postgres.py tests/test_demo_3_1_access_policy.py tests/test_demo_3_1_dbhub_readonly.py tests/test_demo_3_1_streamlit_profiles.py
3.2    tests/test_demo_3_2_propagation.py
3.3    tests/test_demo_3_3_ingestion_dbt.py tests/test_demo_3_3_metric_entity.py
3.4    tests/test_demo_3_4_ontology.py
3.5    tests/test_demo_3_5_sparql_dependencies.py tests/test_demo_3_5_contract_gap.py
4.1    tests/test_demo_4_1_protocol.py
4.2    tests/test_demo_4_2_mcp_server.py
4.3    tests/test_demo_4_3_mcp_cube.py
4.4    tests/test_demo_4_4_bench.py
4.5    tests/test_demo_4_5_contracts.py
```

Résultat de la commande n°2, réduit aux étapes, au bilan de dbt, aux tests et au code de sortie :
```console
$ ./validate.sh
== reset
[…]
== data: generate, load raw, dbt build
[…]
12:35:02  Done. PASS=30 WARN=0 ERROR=0 SKIP=0 NO-OP=0 REUSED=0 TOTAL=30
[…]
== services: cube cubestore cube-preagg cube-rollup-only superset metabase streamlit dbhub mcp-cube mcp-contracts
[…]
metabase: admin created
== tests (outside governance)
[…]
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 34 items

tests/test_demo_1_1_divergence.py::test_every_naive_query_drifts PASSED  [  2%]
tests/test_demo_1_2_rule_once.py::test_one_query_two_users_ground_truth PASSED [  5%]
tests/test_demo_1_2_rule_once.py::test_view_exposes_only_its_includes PASSED [  8%]
tests/test_demo_1_3_average_of_averages.py::test_runs PASSED             [ 11%]
tests/test_demo_1_3_ratio_cube.py::test_cube_returns_global_ratio_and_average_of_rows_drifts PASSED [ 14%]
tests/test_demo_1_4_share_of_total.py::test_net_revenue_share_by_country_with_and_without_filter PASSED [ 17%]
tests/test_demo_1_4_share_of_total.py::test_share_of_total_with_and_without_filter PASSED [ 20%]
tests/test_demo_1_5_bi_sql_api.py::test_superset_and_metabase_read_the_truth_through_the_sql_api PASSED [ 23%]
tests/test_demo_1_6_concordance.py::test_eight_paths_equal_ground_truth PASSED [ 26%]
tests/test_demo_2_1_cube_model.py::test_members_by_name_give_the_ground_truth PASSED [ 29%]
tests/test_demo_2_1_cube_model.py::test_each_measure_carries_its_own_filter PASSED [ 32%]
tests/test_demo_2_2_fan_out.py::test_naive_sql_is_wrong_and_cube_returns_the_truth_per_grain PASSED [ 35%]
tests/test_demo_2_3_latency.py::test_indicative_latency PASSED           [ 38%]
tests/test_demo_2_3_pre_aggregation.py::test_rollup_covers_and_rollup_only_mode PASSED [ 41%]
tests/test_demo_2_4_export_ossie.py::test_dbt_reads_osi_and_writes_osi_document PASSED [ 44%]
tests/test_demo_3_1_access_policy.py::test_access_policy_rest_and_sql_api PASSED [ 47%]
tests/test_demo_3_1_dbhub_readonly.py::test_readonly_guardrail_and_postgres_second_layer PASSED [ 50%]
tests/test_demo_3_1_rls_postgres.py::test_manager_fr_sees_only_fr_and_no_cost_column PASSED [ 52%]
tests/test_demo_3_1_rls_postgres.py::test_view_without_security_invoker_bypasses_rls PASSED [ 55%]
tests/test_demo_3_1_streamlit_profiles.py::test_streamlit_profiles_read_with_their_identity PASSED [ 58%]
tests/test_demo_3_2_propagation.py::test_rule_change_propagation PASSED  [ 61%]
tests/test_demo_4_1_protocol.py::test_protocol_is_sound PASSED           [ 64%]
tests/test_demo_4_2_mcp_server.py::test_two_tools_no_sql_no_identity PASSED [ 67%]
tests/test_demo_4_2_mcp_server.py::test_cube_meta_relays_the_model PASSED [ 70%]
tests/test_demo_4_2_mcp_server.py::test_cube_load_under_the_server_profile PASSED [ 73%]
tests/test_demo_4_3_mcp_cube.py::test_governed_questions_by_member_references PASSED [ 76%]
tests/test_demo_4_3_mcp_cube.py::test_exploratory_members_are_not_in_the_view PASSED [ 79%]
tests/test_demo_4_4_bench.py::test_transcripts_are_scored PASSED         [ 82%]
tests/test_demo_4_4_bench.py::test_runs_are_scored PASSED                [ 85%]
tests/test_demo_4_4_bench.py::test_silver_is_sound PASSED                [ 88%]
tests/test_demo_4_5_contracts.py::test_protocol_is_sound PASSED          [ 91%]
tests/test_demo_4_5_contracts.py::test_transcripts_are_scored PASSED     [ 94%]
tests/test_part_1_dataset.py::test_manifest_matches_files PASSED         [ 97%]
tests/test_part_1_dataset.py::test_group_sizes PASSED                    [100%]

======================== 34 passed in 138.22s (0:02:18) ========================
== governance: OpenMetadata needs about 6 GiB, so the BI services stop first (Cube stays for demo 3.5)
[…]
{"postgres": 0,"dbt": 0}
[…]
cube: 60 triples
contract: 9 triples
order: 60000 triples
[…]
============================= test session starts ==============================
platform linux -- Python 3.12.16, pytest-9.2.0, pluggy-1.7.0 -- /usr/local/bin/python
rootdir: /lab
plugins: anyio-4.16.0
collecting ... collected 6 items

tests/test_demo_3_3_ingestion_dbt.py::test_dbt_artefacts_ingested PASSED [ 16%]
tests/test_demo_3_3_metric_entity.py::test_metric_entity PASSED          [ 33%]
tests/test_demo_3_4_ontology.py::test_oxigraph_holds_the_declared_vocabulary PASSED [ 50%]
tests/test_demo_3_4_ontology.py::test_projection_uses_only_declared_terms PASSED [ 66%]
tests/test_demo_3_5_sparql_dependencies.py::test_metrics_depending_on_payments PASSED [ 83%]
tests/test_demo_3_5_contract_gap.py::test_refund_cap_breaches PASSED     [100%]

============================== 6 passed in 7.72s ===============================
== down
[…]
validate.sh: exit 0
```


# Synthèse


## À retenir

1. **Une définition écrite une fois évite des chiffres divergents** : Dans le lab, quatre requêtes plausibles s'écartent chacune de la référence sur le chiffre d'affaires net, le panier moyen ou les deux. Six lectures branchées sur la définition commune la retrouvent au centime près.
2. **La couche garantit ce qu'elle modélise, et rien d'autre** : Elle répond aux questions gouvernées et laisse de côté une partie des questions exploratoires.
3. **Le choix dépend d'abord de vos consommateurs** : 
    1. Un seul outil : gardez son modèle. 
    2. Plusieurs outils ou un agent : placez la définition là où tous peuvent la lire.
4. **L'emplacement fixe la contrepartie** : L'outil de BI lie à l'outil, l'entrepôt lie à l'entrepôt, la couche externe ajoute un service à exploiter.
5. **Sans définition écrite, un agent choisit la sienne** : Dans le lab, sans fichier de règles, l'agent a donné trois définitions du chiffre d'affaires net en quatre sessions.
6. **Un catalogue décrit, la couche calcule** : L'un dit ce que veut dire un terme et qui en répond, l'autre retourne le chiffre.


## Nos recommandations

### Avant de choisir un outil

1. **Nommez qui arbitre chaque métrique** (gouvernance).
2. **Explicitez les exclusions** : écrivez dans la définition ce que la métrique écarte, par exemple les commandes annulées et les commandes de test.
3. **Commencez par la métrique qui fait débat** et comparez chaque consommateur à une valeur de référence, dans un test automatique.
4. **Listez les consommateurs** : Outils de BI, notebooks, agents, actuels et prévus à un an.
5. **Listez les questions attendues** : Séparez les questions gouvernées des questions exploratoires.
6. **Situez vos données** : Un entrepôt ou plusieurs.

Pour choisir l'emplacement de la définition, en simplifiant les tableaux qui suivent :

```mermaid
flowchart TD
  A{"Chaque métrique<br/>a son arbitre ?"}
  A -->|non| N["Nommer un responsable d'abord"]
  A -->|oui| B{"Un seul outil de BI,<br/>aucun agent ?"}
  B -->|oui| T["Le modèle de l'outil"]
  B -->|non| C{"Snowflake, Databricks ou BigQuery seul,<br/>lisible par tous les consommateurs ?"}
  C -->|oui| W["Couche dans l'entrepôt"]
  C -->|non| E["Couche externe"]
```


### Côté BI

| Votre situation                                                      | Notre conseil                                                                 | On change si                                                    |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Une équipe finance sur Power BI seul                                 | Le modèle sémantique Power BI, partagé entre les rapports                     | Un deuxième outil ou un agent arrive                            |
| Vos données sont dans Snowflake, lues par des dashboards et un agent | Semantic Views : aucun service à opérer                                       | Une seconde source ou un consommateur incompatible              |
| Vous êtes sur Databricks                                             | Metric Views                                                                  | Une seconde source ou un consommateur incompatible              |
| Vous êtes sur BigQuery                                               | BigQuery measures. Si Looker est déjà là : LookML avec l'Open SQL Interface | Un consommateur incompatible avec Looker                        |
| Redshift ou plusieurs entrepôts, une équipe capable d'exploiter      | Cube Core                                                                     | Besoin de haute disponibilité ou de Power BI natif : Cube Cloud |
| dbt est au centre, avec un budget plateforme                         | dbt Semantic Layer avec dbt Platform                                          | Le coût par utilisateur dépasse la valeur apportée              |
| Les définitions sont nombreuses et introuvables                      | Un catalogue à côté de l'option retenue : il documente et gouverne            | Personne ne tient la gouvernance : réglez ce point d'abord      |

### Côté agents IA

| Votre situation                             | Notre conseil                                                                                                                                 |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| La couche vit dans l'entrepôt ou l'outil BI | Le serveur MCP de l'éditeur, rien à construire : Snowflake, Genie One MCP, Fabric IQ MCP                                                    |
| Couche externe                              | dbt Platform ou Cube Cloud (offres hébergées). Avec Cube Core, un serveur à construire, comme en partie 4                                     |
| Pas encore de couche                        | Un fichier de règles métier et un rôle en lecture seule.                                                                                      |
| Beaucoup de questions exploratoires         | Deux voies séparées : la couche pour les chiffres officiels, un agent SQL distinct pour explorer, ses réponses annoncées comme non gouvernées |

Trois réflexes :
- préférer des outils structurés, sans `execute_sql` à côté de la couche
- propager l'identité de l'utilisateur jusqu'aux données
- découvrir les outils à l'exécution, en demandant au serveur MCP la liste de ses outils (requête `tools/list`)

## Points d'attention

| Piège                                  | Exemple                                                                                                                                       | Parade                                                |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Une jointure gonfle les montants       | Commandes, lignes et paiements joints : +178 % sur l'encaissé                                                                                 | Déclarer clés et relations dans la couche             |
| La règle d'accès ne garde qu'une porte | Une vue sans `security_invoker` rend toutes les lignes, la politique de Cube n'agit que par Cube                                              | Fermer les autres chemins                             |
| "Lecture seule" ne suffit pas          | DBHub laisse passer des `SELECT` à effet de bord                                                                                              | Droits limités dans la base, transport authentifié    |
| L'identité se perd en route            | Genie Agent MCP filtre les données avec vos droits et calcule avec ceux de l'auteur. `dbt-mcp` emploie un jeton de service                    | Vérifier avec deux profils différents                 |
| Un cache sert l'ancienne règle         | "Client actif" change (9 650 → 6 325) : Cube suit en quelques secondes, une question Metabase en cache affiche encore 9 650 après 30 secondes | Inclure les caches dans la procédure de changement    |
| Production sous-estimée                | Cube Core : deux API, refresh worker, routeur, deux workers. Cube Store sans réplication en open source                                                      | Chiffrer l'exploitation avant de choisir              |
| Pré-agréger trop tôt                   | Sur 150 000 commandes, le rollup ne bat pas toujours le SQL seul                                                                              | Mesurer d'abord                                       |
| Coût et dépendance découverts tard     | Power BI natif : Cube Cloud Enterprise, API dbt payante, une Semantic View ne voit que Snowflake                                              | Rechercher les limitations des solutions avant le POC |
| Portabilité surestimée                 | L'export Ossie de dbt échoue tel quel sur PostgreSQL, celui de Mosaic perd les filtres de sécurité                                            | Tester l'export et l'import dès le POC                |



## Quand se passer d'une couche sémantique

Quand ne pas construire de couche sémantique dédiée :

| Votre situation                                                  | Ce qui suffit                                                                                                     | À reconsidérer quand                                                                                          |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Un seul outil BI, aucun agent                                    | Le modèle de l'outil, à condition que les analystes le partagent                                                  | Un deuxième outil ou un agent arrive                                                                          |
| Peu de métriques, stables, tenues par une équipe                 | Une gold dbt testée                                                                                               | Un ratio ou un comptage distinct est demandé à plusieurs niveaux de détail, ou un deuxième outil le recalcule |
| Surtout des questions exploratoires                              | Du SQL guidé par un fichier de règles : 15/15 sur le banc du lab, contre 12 au mieux pour la couche               | Des chiffres officiels doivent être partagés entre équipes ou outils                                          |
| Un agent capable d'écrire le SQL juste à partir du seul entrepôt | Les métadonnées et des commentaires qui écrivent les définitions et les exclusions sur les tables et les colonnes | Les réponses changent d'une session à l'autre, ou d'autres outils doivent appliquer les mêmes définitions     |
| Un modèle de données qui change chaque semaine                   | Stabiliser les tables d'abord : chaque changement peut casser la couche                                           | Les tables ne changent plus chaque semaine                                                                    |
| Personne pour arbitrer une définition                            | Nommer un responsable d'abord : la couche figerait un désaccord                                                   | Chaque métrique a son arbitre                                                                                 |


