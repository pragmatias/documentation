---
categories : ["Web"]
Tags : ["Web","Hugo"]
title : "Mise en place d'un site avec Hugo, Github et Travis"
date : 2019-04-28
draft : false
toc: true
---

Vous trouverez dans cet article, l'ensemble des éléments permettant de mettre en place un site web statique en se basant sur les outils suivants :

- [Hugo](https://gohugo.io) : Générateur de site web statique
- [Github](https://github.com) : Service web d'hébergement et de gestion des sources de développements (utilisant l'outil [Git](https://en.wikipedia.org/wiki/Git)) 
- [Travis CI](https://travis-ci.com) : Service web permettant de tester et déployer les développements
- [Gandi](https://www.gandi.net) : Fournisseur du nom de domaine

 <!--more-->

# Objectif

- Création d'un dépôt [Github](https://github.com) pour stocker les sources permettant de générer le site web statique (**documentation**)
- Création d'un dépôt [Github](https://github.com) pour stocker les éléments du site web statique (**pragmatias.github.io**)
- Configurer [Travis CI](https://travis-ci.com) pour déclencher la génération du site web statique dans le dépôt **pragmatias.github.io** lors d'un commit dans la branche **master** du dépôt **documentation**
- Gestion du nom de domaine personnel chez [Gandi](https://www.gandi.net/fr) pour afficher le site web statique avec l'adresse [pragmatias.fr](https://pragmatias.fr)


# Code source

L'ensemble du code source de ce site se trouve sur mon [dépôt github](https://github.com/pragmatias/documentation)


# Création des dépôts sur Github

## Création du dépôt documentation
*Pré-requis : avoir un compte sur [Github](https://github.com)*

1\. Sur la page listant vos dépôts, cliquez sur **New** 

[![Page GitHub listant les dépôts, avec le bouton New pour créer un dépôt](/blog/web/20190429_create_repository_step1.png "GitHub - créer un nouveau dépôt")](/blog/web/20190429_create_repository_step1.png)

2\. Renseignez le nom de votre dépôt qui contiendra les sources permettant de générer le site web et cliquez sur **Create repository**

[![Formulaire GitHub de création de dépôt : nom du dépôt, description et bouton Create repository](/blog/web/20190429_create_repository_step2.png "GitHub - nommer le dépôt")](/blog/web/20190429_create_repository_step2.png)

3\. Github vous affichera les étapes pour initialiser votre dépôt

[![Page d'un dépôt GitHub vide : adresse du dépôt et commandes git pour l'initialiser ou y pousser un dépôt existant](/blog/web/20190429_create_repository_step3.png "GitHub - instructions d'initialisation du dépôt")](/blog/web/20190429_create_repository_step3.png)

## Création du dépôt pragmatias.github.io

Il faut faire les mêmes étapes que pour la création du dépôt **documentation** mais cette fois avec le nom **pragmatias.github.io**.

Il faut créer au moins un fichier dans le dépôt **pragmatias.github.io** pour la suite de la configuration du dépôt.

Vous trouverez plus d'informations sur le système **Pages** de Github sur le [site officiel](https://pages.github.com).

Si vous voulez modifier la configuration par défaut :

1\. Allez dans la page **Settings** du dépôt **pragmatias.github.io**

[![Onglets d'un dépôt GitHub, avec l'onglet Settings à droite](/blog/web/20190429_create_repository_step4.png "GitHub - onglet Settings du dépôt")](/blog/web/20190429_create_repository_step4.png)

2\. Allez dans la section **GitHub Pages** pour configurer les informations nécessaires *(custom domain, enforces HTTPS, ...)*

[![Paramètres GitHub Pages : site publié sur pragmatias.fr depuis la branche master, domaine personnalisé et option Enforce HTTPS cochée](/blog/web/20190429_create_repository_step5.png "GitHub Pages - domaine personnalisé")](/blog/web/20190429_create_repository_step5.png)




# Lier Travis CI avec un dépôt Github

1\. Connectez-vous sur [Travis CI](https://travis-ci.com) avec votre compte [Github](https://github.com)

[![Page de connexion de Travis CI avec le compte GitHub](/blog/web/20190429_travis_step1.png "Travis CI - connexion avec GitHub")](/blog/web/20190429_travis_step1.png)

2\. Allez dans **Settings**, puis dans **Repositories** et cliquez sur **Manage repositories on Github**

[![Travis CI : menu du compte avec l'entrée Settings et bouton Manage repositories on GitHub](/blog/web/20190429_travis_step2.png "Travis CI - gérer les dépôts")](/blog/web/20190429_travis_step2.png)

3\. Sur Github, dans la section **Repository access**, ajoutez le dépôt **documentation** et cliquez sur **Approve and install**

[![Page GitHub Repository access : dépôt pragmatias/documentation sélectionné et bouton Approve and install](/blog/web/20190429_travis_step3.png "Travis CI - accès au dépôt")](/blog/web/20190429_travis_step3.png)


# Configuration des actions de Travis CI sur les dépôts Github

## Gestion d'un jeton Github
Il faut commencer par créer un jeton Github permettant de donner le droit à [Travis CI](https://travis-ci.com) de faire la mise à jour du dépôt cible.

1\. Connectez-vous sur votre compte [Github](https://github.com), allez dans **settings** et cliquez sur **Developer settings**

[![Menu des paramètres du compte GitHub, avec l'entrée Developer settings](/blog/web/20190429_github_token_step1.png "GitHub - Developer settings")](/blog/web/20190429_github_token_step1.png)

2\. Cliquez sur **Personal access tokens**, puis cliquez sur **Generate new token**

[![Page Personal access tokens de GitHub, avec le bouton Generate new token](/blog/web/20190429_github_token_step2.png "GitHub - Personal access tokens")](/blog/web/20190429_github_token_step2.png)

3\. Remplissez le champ **Token description**, puis sélectionnez les droits nécessaires *(repo et gist)* et cliquez sur **Generate token**

[![Formulaire New personal access token : description du jeton et droits repo et gist cochés](/blog/web/20190429_github_token_step3.png "GitHub - description et droits du jeton")](/blog/web/20190429_github_token_step3.png)


4\. Copiez le code indiqué après la génération du jeton *(il ne s'affichera qu'une seule fois)*

[![Page GitHub affichant le jeton d'accès personnel généré, à copier immédiatement](/blog/web/20190429_github_token_step4.png "GitHub - jeton généré")](/blog/web/20190429_github_token_step4.png)

5\. Allez sur [Travis CI](https://travis-ci.com) et ajoutez le jeton avec le nom **GITHUB_TOKEN** et la valeur notée lors de l'étape précédente.

[![Travis CI, Settings du dépôt documentation : options de build et variable d'environnement GITHUB_TOKEN masquée](/blog/web/20190429_github_token_step5.png "Travis CI - variable GITHUB_TOKEN")](/blog/web/20190429_github_token_step5.png)


## Création du fichier de configuration pour Travis CI

Pour pouvoir déployer automatiquement le site web à partir du dépôt **documentation** vers le dépôt **pragmatias.github.com**, il faut créer un fichier **.travis.yml** à la racine du dépôt **documentation**

```yaml
# https://docs.travis-ci.com/user/deployment/pages/
# https://docs.travis-ci.com/user/reference/trusty/
# https://docs.travis-ci.com/user/customizing-the-build/

dist: trusty

install:
  - wget -O /tmp/hugo.deb https://github.com/gohugoio/hugo/releases/download/v0.54.0/hugo_0.54.0_Linux-64bit.deb
  - sudo dpkg -i /tmp/hugo.deb

before_script:
    - rm -rf public 2> /dev/null

# script - run the build script
script:
    - hugo

deploy:
  provider: pages
  skip-cleanup: true
  github-token: $GITHUB_TOKEN
  verbose: true
  keep-history: true
  local-dir: public
  repo: pragmatias/pragmatias.github.io
  target_branch: master  # branch contains blog content
  on:
    branch: master  # branch contains Hugo generator code
``` 

Le contenu du fichier est le suivant :

- Utilisation de la distribution Ubuntu Trusty `dist: trusty`
- Récupération et installation de l'outil Hugo pour Linux `install: ...`
- Suppression du répertoire **public** qui est le répertoire par défaut de génération de l'outil Hugo `before_script: ...`
- Exécution de l'outil Hugo `script: ...`
- Pour la partie déploiement :
    - On définit que l'on souhaite déployer le contenu du répertoire **public** après exécution de la partie **script** dans le dépôt **pragmatias/pragmatias.github.io**
    - On définit que l'on souhaite utiliser la branche **master** pour les deux dépôts *(source et cible)*
    - On définit que la cible est **Github Pages** `provider: pages`
 


# Utilisation d'un domaine personnel avec Github Pages

*Note : J'utilise le nom de domaine* ***pragmatias.fr*** *chez [Gandi](https://www.gandi.net)*

1\. Dans les paramètres du dépôt **pragmatias.github.io**, renseignez la section **Custom domain**

[![Paramètres GitHub Pages : site publié sur pragmatias.fr depuis la branche master, domaine personnalisé et option Enforce HTTPS cochée](/blog/web/20190429_create_repository_step5.png "GitHub Pages - domaine personnalisé")](/blog/web/20190429_create_repository_step5.png)

> [!Tip] 
> pour forcer l'utilisation du **https**, sélectionnez l'option **Enforce HTTPS**

2\. Modifier la section **script** du fichier **.travis.yml**

```yaml
# script - run the build script
script:
    - hugo
    - echo "pragmatias.fr" > public/CNAME
```

3\. Configurez votre domaine pour rediriger les utilisateurs vers le contenu des **Pages** du dépôt **pragmatias.github.io**

3\.1\. Allez sur le site de Gandi, cliquez sur **Nom de domaine**, puis sur le nom de domaine souhaité

[![Liste des noms de domaine du compte Gandi, pour choisir le domaine à configurer](/blog/web/20190429_pages_github_domaine_gandi_p1.png "Gandi - choisir le nom de domaine")](/blog/web/20190429_pages_github_domaine_gandi_p1.png)


3\.2\. Allez dans **Enregistrement DNS** pour modifier les enregistrements

[![Gandi, onglets du domaine : Enregistrements DNS sélectionné, boutons Ajouter, Vue table et Vue texte](/blog/web/20190429_pages_github_domaine_gandi_p2.png "Gandi - enregistrements DNS")](/blog/web/20190429_pages_github_domaine_gandi_p2.png)

3\.3\. Ajouter les enregistrements DNS suivants *(pour faire la redirection entre le service Pages de Github et votre nom de domaine)*

```plaintext
@ 1800 IN A 185.199.108.153
@ 1800 IN A 185.199.109.153
@ 1800 IN A 185.199.110.153
@ 1800 IN A 185.199.111.153
www 10800 IN CNAME pragmatias.github.io
```

> [!Warning] 
> Attention à ne pas avoir d'autres lignes commençant par *@ 1800 IN A* ou par *www*

La modification des enregistrements peut mettre plusieurs heures à se propager pour être prise en compte.
