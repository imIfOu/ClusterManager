# ClusterManager

An Kubernetes cluster manager, as a mobile and desktop web app.

## What it does

- Overview of 3 demo clusters (prod OVHcloud, staging Scaleway, kind local)
- Filter by namespace
- Workloads: Deployments, StatefulSets, DaemonSets, Pods, Services, Nodes
- Scale a workload (+/-, slider, Apply)
- Generated YAML manifest, with copy and download
- Pod logs with live follow, search and download
- Filterable events
- Pod detail: all containers and init containers, with each container's image and version highlighted
- Cluster management: provider shown as text next to the cluster name (GCP, AWS, Azure, OVHcloud, Scaleway, and more), rename a cluster in the app only, hide/show clusters, reorder clusters
- Connection status detection, with an optional automatic provider login command (e.g. `gcloud auth login` for GCP) in Settings, disabled by default
- CPU/RAM consumption charts (60 minutes) for clusters, workloads, pods with per-container detail, and nodes
- Mobile-friendly pod cards in the Overview / Pods section
- Real GCP/GKE mode: "My GKE clusters" wizard (gcloud auth login, project, get-credentials, local bridge, connect) with a downloadable local Python bridge that uses your kubeconfig via kubectl to read real resources and scale workloads. Without the bridge running, the app stays in demo mode.

## Usage

Open `index.html` in a browser, or serve the folder with a static server. No installation needed.

## Data

The data is a simulated demo: no real cluster is connected.
