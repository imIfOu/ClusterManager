# ClusterManager

Gestionnaire de clusters Kubernetes façon OpenLens, en application web mobile et desktop.

## Ce que ça fait

- Vue d'ensemble de 3 clusters de démonstration (prod OVHcloud, staging Scaleway, kind local)
- Filtrage par namespace
- Workloads : Deployments, StatefulSets, DaemonSets, Pods, Services, Nœuds
- Scaling d'un workload (+/-, curseur, Appliquer)
- Manifest YAML généré, avec copie et téléchargement
- Logs de pod avec suivi en direct, recherche et téléchargement
- Événements filtrables

## Utilisation

Ouvrez `index.html` dans un navigateur, ou servez le dossier avec un serveur statique. Aucune installation nécessaire.

## Données

Les données sont une démo simulée : aucun cluster réel n'est connecté.

## Origine

Application construite avec Muse, à partir d'une demande de gestionnaire de clusters Kubernetes façon OpenLens.
