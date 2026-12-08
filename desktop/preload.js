'use strict';
/**
 * Preload — pont sécurisé entre l'interface (renderer) et le processus
 * principal. contextIsolation est activé, nodeIntegration désactivé :
 * la page n'a accès qu'à l'API explicite `window.k8sDesktop` ci-dessous,
 * jamais à Node, au système de fichiers ou au shell.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('k8sDesktop', {
  /** Infos kubeconfig + disponibilité de kubectl. */
  getInfo: () => ipcRenderer.invoke('k8s:get-info'),
  /** Liste des contextes du kubeconfig. */
  listContexts: () => ipcRenderer.invoke('k8s:list-contexts'),
  /** Ressources réelles d'un contexte (pods, workloads, services, nœuds, événements, namespaces). */
  getResources: (context) => ipcRenderer.invoke('k8s:get-resources', context),
  /** kubectl scale — { context, kind, name, namespace, replicas }. */
  scale: (args) => ipcRenderer.invoke('k8s:scale', args),
  /** kubectl logs — { context, namespace, pod, container?, tailLines? }. */
  getLogs: (args) => ipcRenderer.invoke('k8s:get-logs', args),
  /** kubectl rollout restart — { context, kind, name, namespace }. */
  restart: (args) => ipcRenderer.invoke('k8s:restart', args),
});
