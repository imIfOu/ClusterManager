'use strict';
/**
 * ClusterManager — application de bureau macOS (Electron).
 *
 * Principe : l'application lit directement le kubeconfig de l'utilisateur
 * (~/.kube/config, ou les fichiers de la variable KUBECONFIG) et appelle
 * `kubectl --context <nom> ...` pour lire les ressources réelles.
 * L'authentification (certificats, tokens, plugin gcloud pour GKE) est donc
 * gérée par kubectl / kubeconfig, comme en ligne de commande : pas de pont
 * local, pas de jeton à copier-coller, pas de serveur distant. Tout reste
 * sur le poste : aucun identifiant n'est envoyé ailleurs que vers l'API
 * server du cluster choisi.
 *
 * Sécurité : le renderer n'a pas accès à Node (contextIsolation, pas de
 * nodeIntegration). Chaque appel kubectl passe par execFile (sans shell),
 * avec le contexte validé contre la liste du kubeconfig, le kind limité à
 * une liste blanche, et les noms validés par une expression régulière.
 */
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');
const yaml = require('js-yaml');

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,253}$/;
const WORKLOAD_KINDS = ['Deployment', 'StatefulSet', 'DaemonSet'];
const KUBECTL_TIMEOUT_MS = 30000;

function augmentedEnv() {
  // Une app macOS lancée depuis le Finder n'a pas le PATH du shell :
  // on ajoute les emplacements usuels de kubectl / gcloud (Homebrew...).
  const extra = ['/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin',
    '/opt/homebrew/share/google-cloud-sdk/bin',
    '/opt/homebrew/Caskroom/google-cloud-sdk/latest/google-cloud-sdk/bin',
    path.join(os.homedir(), 'google-cloud-sdk', 'bin'),
    path.join(os.homedir(), '.local', 'bin')];
  const current = process.env.PATH || '';
  const parts = current.split(':').filter(Boolean);
  for (const p of extra) if (!parts.includes(p)) parts.push(p);
  return Object.assign({}, process.env, { PATH: parts.join(':') });
}

function kubeconfigPaths() {
  const fromEnv = (process.env.KUBECONFIG || '').split(':')
    .map((p) => p.trim()).filter(Boolean);
  if (fromEnv.length) return fromEnv;
  return [path.join(os.homedir(), '.kube', 'config')];
}

/** Lit et fusionne les fichiers kubeconfig (les fichiers suivants écrasent les doublons). */
function loadKubeconfig() {
  const paths = kubeconfigPaths();
  const found = paths.filter((p) => { try { return fs.statSync(p).isFile(); } catch (_) { return false; } });
  if (!found.length) {
    return { paths, found, contexts: [], currentContext: '', error:
      'Fichier kubeconfig introuvable : ' + paths.join(', ') };
  }
  const contextsByName = new Map();
  const clustersByName = new Map();
  let currentContext = '';
  let parseError = '';
  for (const file of found) {
    try {
      const doc = yaml.load(fs.readFileSync(file, 'utf8')) || {};
      if (doc['current-context']) currentContext = doc['current-context'];
      for (const c of (doc.contexts || [])) {
        if (c && c.name && c.context) contextsByName.set(c.name, c.context);
      }
      for (const c of (doc.clusters || [])) {
        if (c && c.name && c.cluster) clustersByName.set(c.name, c.cluster);
      }
    } catch (e) {
      parseError = 'Impossible de lire ' + file + ' : ' + e.message;
    }
  }
  const contexts = [...contextsByName.entries()].map(([name, ctx]) => {
    const cluster = clustersByName.get(ctx.cluster) || {};
    return {
      name,
      cluster: ctx.cluster || '',
      namespace: ctx.namespace || 'default',
      server: (cluster.server || ''),
      user: ctx.user || '',
    };
  });
  return { paths, found, contexts, currentContext, error: parseError || '' };
}

function kubectlNotFoundHint() {
  return 'kubectl est introuvable sur ce poste. Sur macOS, installez-le avec Homebrew :\n' +
    '  brew install kubectl\n' +
    'Puis ajoutez votre cluster GKE au kubeconfig :\n' +
    '  gcloud auth login\n' +
    '  gcloud container clusters get-credentials <nom-du-cluster> --region <region> --project <votre-projet-gcp>\n' +
    'Ensuite, relancez ClusterManager.';
}

function runKubectl(args) {
  return new Promise((resolve) => {
    execFile('kubectl', args, { env: augmentedEnv(), timeout: KUBECTL_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err && err.code === 'ENOENT') {
          return resolve({ ok: false, code: 'KUBECTL_NOT_FOUND', error: 'kubectl introuvable (ENOENT)', hint: kubectlNotFoundHint() });
        }
        if (err) {
          return resolve({ ok: false, code: 'KUBECTL_ERROR', error: (stderr || err.message || String(err)).trim().slice(0, 500) });
        }
        resolve({ ok: true, stdout: stdout || '' });
      });
  });
}

async function checkKubectl() {
  const r = await runKubectl(['version', '--client', '-o', 'json']);
  if (!r.ok) return { available: false, error: r.error, hint: r.hint || '' };
  try {
    const v = JSON.parse(r.stdout);
    return { available: true, version: (v.clientVersion && v.clientVersion.gitVersion) || '' };
  } catch (_) {
    return { available: true, version: '' };
  }
}

function validateContext(name) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) {
    return { ok: false, error: 'Nom de contexte invalide : ' + String(name) };
  }
  const known = loadKubeconfig().contexts.some((c) => c.name === name);
  if (!known) return { ok: false, error: 'Contexte inconnu (absent du kubeconfig) : ' + name };
  return { ok: true };
}

function validateName(value, label) {
  if (typeof value !== 'string' || !NAME_RE.test(value)) {
    return { ok: false, error: label + ' invalide : ' + String(value) };
  }
  return { ok: true };
}

async function kubectlGetJson(context, resource) {
  const r = await runKubectl(['--context', context, 'get', resource, '--all-namespaces', '-o', 'json']);
  if (!r.ok) return { ok: false, error: r.error, hint: r.hint || '' };
  try {
    return { ok: true, data: JSON.parse(r.stdout) };
  } catch (e) {
    return { ok: false, error: 'Réponse kubectl illisible pour ' + resource + ' : ' + e.message };
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'ClusterManager',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.loadFile(path.join(__dirname, 'app', 'renderer', 'index.html'));
  return win;
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ---------------------------------------------------------------- IPC ----

ipcMain.handle('k8s:get-info', async () => {
  const kc = loadKubeconfig();
  const kb = await checkKubectl();
  return {
    ok: true,
    kubeconfigPaths: kc.paths,
    kubeconfigFound: kc.found,
    contexts: kc.contexts,
    currentContext: kc.currentContext,
    kubeconfigError: kc.error,
    kubectlAvailable: kb.available,
    kubectlVersion: kb.version || '',
    kubectlError: kb.error || '',
    kubectlHint: kb.hint || '',
  };
});

ipcMain.handle('k8s:list-contexts', async () => {
  const kc = loadKubeconfig();
  if (kc.error && !kc.contexts.length) return { ok: false, error: kc.error };
  return { ok: true, contexts: kc.contexts, currentContext: kc.currentContext, error: kc.error };
});

ipcMain.handle('k8s:get-resources', async (_event, context) => {
  const v = validateContext(context);
  if (!v.ok) return { ok: false, error: v.error };
  const kinds = ['pods', 'deployments', 'statefulsets', 'daemonsets', 'services', 'nodes', 'events', 'namespaces'];
  const settled = await Promise.all(kinds.map((k) => kubectlGetJson(context, k)));
  const out = { ok: true, context };
  const keys = ['pods', 'deployments', 'statefulsets', 'daemonsets', 'services', 'nodes', 'events', 'namespaces'];
  const errors = [];
  settled.forEach((r, i) => {
    if (r.ok) out[keys[i]] = r.data;
    else { out[keys[i]] = { items: [] }; errors.push(keys[i] + ' : ' + r.error); }
  });
  if (errors.length) out.partialErrors = errors;
  return out;
});

ipcMain.handle('k8s:scale', async (_event, args) => {
  const a = args || {};
  const v = validateContext(a.context);
  if (!v.ok) return { ok: false, error: v.error };
  if (!WORKLOAD_KINDS.includes(a.kind)) return { ok: false, error: 'Kind non autorisé pour le scale : ' + String(a.kind) };
  const nv = validateName(a.name, 'Nom du workload');
  if (!nv.ok) return { ok: false, error: nv.error };
  const nsv = validateName(a.namespace, 'Namespace');
  if (!nsv.ok) return { ok: false, error: nsv.error };
  const replicas = Number(a.replicas);
  if (!Number.isInteger(replicas) || replicas < 0 || replicas > 50) {
    return { ok: false, error: 'Nombre de réplicas invalide (0 à 50) : ' + String(a.replicas) };
  }
  const r = await runKubectl(['--context', a.context, 'scale', a.kind.toLowerCase() + '/' + a.name,
    '-n', a.namespace, '--replicas=' + replicas]);
  if (!r.ok) return { ok: false, error: r.error, hint: r.hint || '' };
  return { ok: true, output: (r.stdout || '').trim() };
});

ipcMain.handle('k8s:get-logs', async (_event, args) => {
  const a = args || {};
  const v = validateContext(a.context);
  if (!v.ok) return { ok: false, error: v.error };
  const pv = validateName(a.pod, 'Nom du pod');
  if (!pv.ok) return { ok: false, error: pv.error };
  const nsv = validateName(a.namespace, 'Namespace');
  if (!nsv.ok) return { ok: false, error: nsv.error };
  const tail = Math.max(10, Math.min(1000, Number(a.tailLines) || 200));
  const cmd = ['--context', a.context, 'logs', a.pod, '-n', a.namespace, '--tail=' + tail];
  if (a.container) {
    const cv = validateName(a.container, 'Nom du conteneur');
    if (!cv.ok) return { ok: false, error: cv.error };
    cmd.push('--container', a.container);
  }
  const r = await runKubectl(cmd);
  if (!r.ok) return { ok: false, error: r.error, hint: r.hint || '' };
  return { ok: true, logs: r.stdout || '' };
});

ipcMain.handle('k8s:restart', async (_event, args) => {
  const a = args || {};
  const v = validateContext(a.context);
  if (!v.ok) return { ok: false, error: v.error };
  if (!WORKLOAD_KINDS.includes(a.kind)) return { ok: false, error: 'Kind non autorisé pour le restart : ' + String(a.kind) };
  const nv = validateName(a.name, 'Nom du workload');
  if (!nv.ok) return { ok: false, error: nv.error };
  const nsv = validateName(a.namespace, 'Namespace');
  if (!nsv.ok) return { ok: false, error: nsv.error };
  const r = await runKubectl(['--context', a.context, 'rollout', 'restart',
    a.kind.toLowerCase() + '/' + a.name, '-n', a.namespace]);
  if (!r.ok) return { ok: false, error: r.error, hint: r.hint || '' };
  return { ok: true, output: (r.stdout || '').trim() };
});

// Exporté uniquement pour les tests automatisés (sans effet sous Electron).
module.exports = { loadKubeconfig, validateContext, validateName, kubeconfigPaths, checkKubectl };
