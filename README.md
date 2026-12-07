# ClusterManager

An OpenLens-style Kubernetes cluster manager, as a mobile and desktop web app.

## What it does

- Overview of 3 demo clusters (prod OVHcloud, staging Scaleway, kind local)
- Filter by namespace
- Workloads: Deployments, StatefulSets, DaemonSets, Pods, Services, Nodes
- Scale a workload (+/-, slider, Apply)
- Generated YAML manifest, with copy and download
- Pod logs with live follow, search and download
- Filterable events

## Usage

Open `index.html` in a browser, or serve the folder with a static server. No installation needed.

## Data

The data is a simulated demo: no real cluster is connected.

## Origin

App built with Muse, from a request for an OpenLens-style Kubernetes cluster manager.
