# ClusterManager — application de bureau macOS

ClusterManager en application native macOS (Electron), avec la même interface
que la version web, mais **sans navigateur et sans pont local manuel** : l'app
lit directement votre fichier kubeconfig et appelle `kubectl` pour parler à
vos clusters, dont vos clusters GKE.

## Ce que fait l'app

- Les mêmes vues que la version web : clusters, namespaces, workloads
  (Deployments, StatefulSets, DaemonSets), pods avec leurs containers et
  init containers (image et version mises en avant), scale, manifests YAML,
  logs, événements, graphiques CPU / RAM (60 minutes), nœuds.
- **Mode réel par défaut** : au démarrage, l'app lit `~/.kube/config` (ou
  les fichiers de la variable d'environnement `KUBECONFIG`) et ajoute
  chaque contexte comme un cluster. Sélectionnez un contexte pour voir ses
  vraies ressources.
- Scale réel (`kubectl scale`), logs réels (`kubectl logs`, rafraîchis
  toutes les 5 secondes quand le suivi est activé) et restart réel
  (`kubectl rollout restart`).
- Si `kubectl` est absent ou si le kubeconfig est vide, l'app affiche une
  erreur claire avec la marche à suivre et reste en mode démo (les 3
  clusters de démonstration, données simulées).

## Prérequis

- macOS (Apple Silicon arm64 ou Intel x64)
- Node.js 20 ou plus (`node --version`) — nécessaire pour lancer et
  construire l'app
- `kubectl` — installé via Homebrew : `brew install kubectl`
- Pour GKE : la CLI Google Cloud (`gcloud`) — `brew install --cask google-cloud-sdk`

## Installer et lancer (développement)

```bash
cd cluster-manager-desktop
npm install
npm start
```

L'application s'ouvre dans sa propre fenêtre. Aucun serveur à lancer,
aucune URL à ouvrir dans un navigateur.

## Ajouter un cluster GKE

Dans un terminal :

```bash
gcloud auth login
gcloud config set project <votre-projet-gcp>
gcloud container clusters get-credentials <nom-du-cluster> --region <region> --project <votre-projet-gcp>
# ou --zone <zone> si le cluster est zonal
kubectl cluster-info   # vérification rapide
```

`get-credentials` écrit le contexte `gke_<projet>_<region>_<cluster>` dans
`~/.kube/config`, avec l'authentification gérée par le plugin `gcloud`.
Relancez ClusterManager (ou cliquez sur « Tester la connexion kubeconfig »
dans l'assistant « Mes clusters GKE ») : le cluster apparaît dans la liste.

Pour un cluster non-GKE, ajoutez son contexte dans le kubeconfig de la
façon habituelle (`kubectl config use-context …` ou l'outil de votre
fournisseur) : l'app le détectera au démarrage.

## Construire le .dmg

```bash
npm run build
```

Cela produit un fichier `.dmg` non signé dans `dist/` (arm64 + x64).
Attention : cette commande doit être lancée **sur macOS**. Sur Linux, elle
échoue avec `Cannot find module 'dmg-license'` : ce module ne s'installe
que sur macOS. Le packaging en `.app` (`npm run pack`), lui, fonctionne
aussi depuis Linux.
Au premier lancement du .dmg, macOS peut afficher un avertissement car
l'application n'est pas signée / notariée : faites un clic droit sur
l'app puis « Ouvrir », ou dans Réglages → Confidentialité et sécurité →
« Ouvrir quand même ». Pour une distribution à d'autres personnes, il
faudrait signer et notarier l'app avec un compte Apple Developer (non
inclus ici).

Pour tester sans créer de .dmg :

```bash
npm run pack
```

## Comment la connexion fonctionne

1. Le processus principal lit `~/.kube/config` (YAML) et en extrait les
   contextes, avec leur cluster et leur serveur.
2. Pour chaque lecture, il exécute `kubectl --context <nom> get <ressource>
   --all-namespaces -o json` (pods, deployments, statefulsets,
   daemonsets, services, nodes, events, namespaces).
3. Le scale, les logs et le restart passent par `kubectl scale`,
   `kubectl logs` et `kubectl rollout restart` avec le même contexte.
4. L'authentification est celle de votre kubeconfig : certificats,
   tokens, ou plugin d'authentification (par exemple `gcloud` pour GKE).
   L'app ne stocke ni ne transmet aucun identifiant.

## Sécurité

- Le kubeconfig et vos identifiants restent sur votre poste. L'app ne
  contacte aucun serveur tiers : elle ne parle qu'à l'API server du
  cluster que vous avez sélectionné, via `kubectl`.
- L'interface n'a pas accès à Node.js ni au système de fichiers
  (`contextIsolation` activé, `nodeIntegration` désactivé) : elle ne
  communique avec le processus principal que par une API explicite
  (`window.k8sDesktop`).
- Les appels `kubectl` sont exécutés sans shell, avec le nom de contexte
  validé contre la liste du kubeconfig, le kind limité aux workloads
  connus, et les noms validés avant exécution.
- Ne partagez pas votre kubeconfig et ne commitez jamais ce fichier
  dans un dépôt Git.

## Limites connues

- Les graphiques CPU / RAM restent des séries de démonstration
  (ils ne sont pas encore alimentés par `kubectl top` / metrics-server).
- Le YAML affiché dans le détail d'une ressource est généré par
  l'interface, ce n'est pas encore le manifeste exact renvoyé par
  l'API (`kubectl get -o yaml`).
- La connexion réelle à un cluster GKE n'a pas été testée sur la machine
  de développement (aucun cluster GKE disponible) : le chemin d'erreur
  est géré et affiché dans l'app.
- Le `.dmg` n'est pas signé ni notarié : macOS demandera une
  confirmation au premier lancement.
