/* ============================================================================
 * ClusterManager — adaptateur bureau macOS (Electron).
 *
 * Ce fichier ne s'exécute que dans l'application de bureau : il détecte
 * `window.k8sDesktop` (exposé par preload.js) et, le cas échéant :
 *  - lit les contextes du kubeconfig via le processus principal (pas de
 *    pont HTTP, pas de jeton à coller, pas de proxy manuel) ;
 *  - ajoute chaque contexte kubeconfig comme un vrai cluster ;
 *  - remplace la lecture des ressources, le scale, les logs et le restart
 *    par des appels `kubectl --context ...` via le processus principal ;
 *  - masque les étapes « pont local » de l'assistant GKE, devenues inutiles.
 *
 * Hors Electron (page ouverte dans un navigateur), ce fichier ne fait rien :
 * l'application reste en mode démo / pont local comme avant.
 * ========================================================================== */
(function () {
  if (typeof window === 'undefined' || !window.k8sDesktop) return;
  var desktop = window.k8sDesktop;
  var desktopStatus = 'demo'; // 'ok' | 'error' | 'demo'
  var desktopError = '';
  var kubeconfigLabel = '';

  /* ---------- Pas de clusters de démo en version bureau ---------- */
  // La version bureau ne montre que les clusters du kubeconfig : les 3
  // clusters de démonstration (prod, staging, kind local) sont retirés de
  // la liste dès le chargement. Si aucun contexte n'est utilisable, un
  // emplacement vide est affiché à la place (voir emptyClusterStub).
  function removeDemoClusters() {
    for (var i = CLUSTERS.length - 1; i >= 0; i--) {
      if (!CLUSTERS[i].real) CLUSTERS.splice(i, 1);
    }
  }
  function emptyClusterStub() {
    return {
      id: 'desktop-none', name: 'Aucun cluster', originalName: '', displayName: 'Aucun cluster',
      provider: 'Kubernetes', providerKey: 'k8s', version: '—', status: 'err',
      statusLabel: 'Aucun cluster', nodes: 0, cpu: 0, mem: 0, namespaces: [],
      workloads: [], pods: [], services: [], nodesList: [], events: [],
      real: true, context: '', hidden: false,
      auth: { status: 'error', real: 'error', account: 'kubeconfig local', expires: '',
        reason: 'Aucun contexte dans le kubeconfig', lastChecked: '', flowStep: -1, flowLog: [] }
    };
  }
  removeDemoClusters();

  /* ---------- Bannière bureau, en haut de la page ---------- */
  var banner = document.createElement('div');
  banner.id = 'desktopBanner';
  banner.style.cssText = 'padding:10px 16px;font-size:13px;border-bottom:1px solid var(--line);background:rgba(124,188,84,.08);color:var(--text)';
  banner.textContent = 'Application de bureau macOS — lecture du kubeconfig en cours…';
  // Dans la zone principale, juste au-dessus de la barre d'outils (le
  // premier enfant de <body> serait masqué par la mise en page .shell).
  var mainEl = document.querySelector('.main');
  if (mainEl) mainEl.insertBefore(banner, mainEl.firstChild);
  else document.body.insertBefore(banner, document.body.firstChild);
  function paintBanner() {
    if (desktopStatus === 'ok') {
      banner.style.background = 'rgba(124,188,84,.08)';
      banner.textContent = 'Application de bureau macOS · kubeconfig : ' + kubeconfigLabel +
        ' · mode réel actif — les clusters ci-dessous viennent de votre kubeconfig.';
    } else if (desktopStatus === 'error') {
      banner.style.background = 'rgba(232,93,106,.10)';
      banner.textContent = 'Application de bureau macOS · ' + desktopError +
        ' — aucun cluster affiché. Corrigez puis relancez l\u2019application.';
    } else {
      banner.style.background = 'rgba(255,255,255,.03)';
      banner.textContent = 'Application de bureau macOS · kubeconfig : ' + kubeconfigLabel +
        ' · aucun contexte utilisable — aucun cluster affiché.';
    }
  }

  /* ---------- Import des contextes kubeconfig en vrais clusters ---------- */
  function importDesktopContexts(contexts) {
    var added = 0;
    contexts.forEach(function (ctx) {
      var name = ctx.name;
      if (CLUSTERS.some(function (c) { return c.context === name; })) return;
      var short = name;
      if (name.indexOf('gke_') === 0) short = name.split('_').slice(3).join('_') || name;
      var isGke = name.indexOf('gke_') === 0;
      CLUSTERS.push({
        id: 'desktop-' + hashStr(name),
        name: short, originalName: name, displayName: short,
        provider: isGke ? 'Google Cloud · GKE' : 'Kubernetes',
        providerKey: isGke ? 'gcp' : detectProviderKey({ name: name, provider: 'Kubernetes' }),
        version: '—', status: 'ok', statusLabel: 'Connecté (kubeconfig local)',
        nodes: 0, cpu: 0, mem: 0, namespaces: ['default'],
        workloads: [], pods: [], services: [], nodesList: [], events: [],
        real: true, context: name, hidden: false,
        auth: { status: 'connected', real: 'connected', account: 'kubeconfig local · ' + name,
          expires: 'session gérée par kubectl / gcloud', reason: '',
          lastChecked: 'via kubeconfig local', flowStep: -1, flowLog: [] }
      });
      added++;
    });
    return added;
  }

  /* ---------- Lecture des ressources réelles via kubectl (IPC) ---------- */
  var _origFetchReal = fetchRealResources;
  fetchRealResources = function (cluster) {
    if (!cluster || !cluster.context) return _origFetchReal(cluster);
    toast('Lecture des ressources réelles de « ' + clusterDisplayName(cluster) + ' » via kubectl…');
    desktop.getResources(cluster.context).then(function (res) {
      if (!res || !res.ok) {
        if (typeof console !== 'undefined' && console.error) console.error('[ClusterManager] getResources a échoué pour « ' + cluster.context + ' » :', (res && res.error) || 'erreur inconnue');
        toast('Échec de lecture via kubectl : ' + ((res && res.error) || 'erreur inconnue'));
        return;
      }
      var podItems = (res.pods && res.pods.items) || [];
      cluster.pods = podItems.map(function (p) {
        var md = p.metadata || {}, sp = p.spec || {}, st = p.status || {};
        var cs = (st.containerStatuses || []), ics = (st.initContainerStatuses || []);
        var real = {
          containers: (sp.containers || []).map(function (c) { return mapContainer(c, cs.find(function (x) { return x.name === c.name; }), false); }),
          initContainers: (sp.initContainers || []).map(function (c) { return mapContainer(c, ics.find(function (x) { return x.name === c.name; }), true); })
        };
        var owner = (md.ownerReferences && md.ownerReferences[0]) || {};
        var waiting = (cs[0] && cs[0].state && cs[0].state.waiting && cs[0].state.waiting.reason) || '';
        var label = waiting || st.phase || '—';
        return { name: md.name, ns: md.namespace, node: sp.nodeName || '—',
          status: label === 'Running' ? 'ok' : (label === 'Succeeded' ? 'warn' : 'err'),
          statusLabel: label,
          restarts: cs.reduce(function (a, x) { return a + (x.restartCount || 0); }, 0),
          age: ageFromTs(md.creationTimestamp), ip: st.podIP || '—',
          owner: owner.name ? ((owner.kind === 'CronJob' ? 'CronJob/' : '') + owner.name) : '—',
          realContainers: real };
      });
      var mapWl = function (items, kind) {
        return (items || []).map(function (it) {
          var md = it.metadata || {}, sp = it.spec || {}, st = it.status || {};
          var tpl = (sp.template && sp.template.spec && sp.template.spec.containers) || [];
          var c0 = tpl[0] || {}; var rq = reqOf(c0);
          var desired = kind === 'DaemonSet' ? (st.desiredNumberScheduled || 0) : (sp.replicas == null ? 1 : sp.replicas);
          var ready = st.readyReplicas || (kind === 'DaemonSet' ? (st.numberReady || 0) : 0);
          var ports = (c0.ports || []).map(function (x) { return x.containerPort + '/TCP'; }).join(', ') || '—';
          var labels = (sp.template && sp.template.metadata && sp.template.metadata.labels) || md.labels || {};
          return { kind: kind, name: md.name, ns: md.namespace, ready: ready, desired: desired,
            age: ageFromTs(md.creationTimestamp), image: c0.image || '—',
            status: ready >= desired ? 'ok' : 'warn', cpu: rq.cpu, mem: rq.mem, labels: labels, ports: ports };
        });
      };
      cluster.workloads = mapWl(res.deployments && res.deployments.items, 'Deployment')
        .concat(mapWl(res.statefulsets && res.statefulsets.items, 'StatefulSet'))
        .concat(mapWl(res.daemonsets && res.daemonsets.items, 'DaemonSet'));
      cluster.services = ((res.services && res.services.items) || []).map(function (sv) {
        var md = sv.metadata || {}, sp = sv.spec || {};
        return { name: md.name, ns: md.namespace, type: sp.type || 'ClusterIP', clusterIP: sp.clusterIP || '—',
          ports: (sp.ports || []).map(function (x) { return x.port + (x.nodePort ? ':' + x.nodePort : '') + '/' + (x.protocol || 'TCP'); }).join(', ') || '—',
          age: ageFromTs(md.creationTimestamp),
          selector: sp.selector ? Object.keys(sp.selector).map(function (k) { return k + '=' + sp.selector[k]; }).join(',') : '—',
          external: (sv.status && sv.status.loadBalancer && sv.status.loadBalancer.ingress && sv.status.loadBalancer.ingress[0] && (sv.status.loadBalancer.ingress[0].ip || sv.status.loadBalancer.ingress[0].hostname)) || '' };
      });
      cluster.nodesList = ((res.nodes && res.nodes.items) || []).map(function (n) {
        var md = n.metadata || {}, st = n.status || {};
        var ready = (st.conditions || []).find(function (x) { return x.type === 'Ready'; });
        var cnt = podItems.filter(function (p) { return p.spec && p.spec.nodeName === md.name; }).length;
        return { name: md.name, role: ((md.labels || {})['kubernetes.io/role'] || 'worker'),
          status: ready && ready.status === 'True' ? 'Ready' : 'NotReady',
          cpu: 0, mem: 0, pods: cnt,
          version: (st.nodeInfo && st.nodeInfo.kubeletVersion) || '—',
          age: ageFromTs(md.creationTimestamp) };
      });
      cluster.nodes = cluster.nodesList.length;
      if (cluster.nodesList[0]) cluster.version = cluster.nodesList[0].version;
      cluster.events = ((res.events && res.events.items) || []).slice(-40).reverse().map(function (e) {
        var reg = e.regarding || e.involvedObject || {};
        return { type: (e.type || 'Normal').toLowerCase() === 'warning' ? 'warn' : 'normal',
          reason: e.reason || '—', obj: (reg.kind || '') + '/' + (reg.name || ''),
          msg: e.note || e.message || '', count: e.series ? (e.series.count || 1) : (e.count || 1),
          age: ageFromTs(e.eventTime || e.lastTimestamp || e.firstTimestamp || (e.metadata || {}).creationTimestamp),
          ns: reg.namespace || '—' };
      });
      var nss = ((res.namespaces && res.namespaces.items) || []).map(function (x) { return x.metadata.name; });
      if (!nss.length) {
        var seen = {};
        cluster.pods.concat(cluster.workloads).forEach(function (x) { seen[x.ns] = 1; });
        nss = Object.keys(seen);
      }
      cluster.namespaces = nss;
      cluster.auth.lastChecked = 'via kubeconfig local à ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      if (res.partialErrors && res.partialErrors.length >= 8) {
        state.ns = 'all'; render();
        toast('Échec de lecture via kubectl : ' + res.partialErrors.join(' ; '));
        return;
      }
      if (res.partialErrors && res.partialErrors.length) toast('Ressources partielles : ' + res.partialErrors.join(' ; '));
      state.ns = 'all'; render();
      toast('Ressources réelles chargées : ' + cluster.pods.length + ' pods, ' + cluster.workloads.length + ' workloads, ' + cluster.nodesList.length + ' nœuds');
    }).catch(function (e) {
      if (typeof console !== 'undefined' && console.error) console.error('[ClusterManager] getResources a échoué pour « ' + cluster.context + ' » :', e);
      toast('Échec de lecture via kubectl : ' + String(e && e.message || e));
    });
  };

  /* ---------- Chargement des ressources au changement de cluster ---------- */
  // Sans cela, cliquer sur un autre cluster réel dans la barre latérale ne
  // faisait que changer l'affichage : ses listes (pods, workloads, …)
  // restaient vides, car seul le contexte courant est chargé au démarrage.
  var _origSelectCluster = selectCluster;
  selectCluster = function (id) {
    _origSelectCluster(id);
    if (state.cluster && state.cluster.real && state.cluster.context) {
      fetchRealResources(state.cluster);
    }
  };

  /* ---------- Scale réel via kubectl ---------- */
  applyScale = function (w, newDesired) {
    if (state.cluster && state.cluster.real && state.cluster.context) {
      newDesired = Math.max(0, Math.min(50, newDesired));
      desktop.scale({ context: state.cluster.context, kind: w.kind, name: w.name, namespace: w.ns, replicas: newDesired })
        .then(function (j) {
          if (j && j.ok) {
            toast('Scale réel : ' + w.name + ' → ' + newDesired + ' (kubectl scale)');
            setTimeout(function () { fetchRealResources(state.cluster); }, 1200);
          } else toast('Scale refusé par kubectl : ' + ((j && j.error) || 'erreur'));
        }).catch(function (e) { toast('Scale via kubectl impossible : ' + String(e && e.message || e)); });
      return;
    }
    toast('Scale disponible uniquement sur un cluster réel (kubeconfig).');
  };

  /* ---------- Restart réel (rollout restart) ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('#actRestart') : null;
    if (!t) return;
    if (!(state.cluster && state.cluster.real && state.cluster.context)) return;
    if (!selected || selected.type !== 'workload') return;
    e.stopPropagation();
    var r = selected.ref;
    desktop.restart({ context: state.cluster.context, kind: r.kind, name: r.name, namespace: r.ns })
      .then(function (j) {
        if (j && j.ok) { toast('Rollout restart déclenché pour ' + r.name + ' (kubectl)'); setTimeout(function () { fetchRealResources(state.cluster); }, 1500); }
        else toast('Restart refusé par kubectl : ' + ((j && j.error) || 'erreur'));
      }).catch(function (err) { toast('Restart via kubectl impossible : ' + String(err && err.message || err)); });
  }, true);

  /* ---------- Logs réels via kubectl logs ---------- */
  var _origRenderLogsTab = renderLogsTab;
  function findPodForLogOwner(owner) {
    if (!state.cluster || !state.cluster.pods) return null;
    return state.cluster.pods.find(function (p) { return p.name === owner; }) ||
      state.cluster.pods.find(function (p) { return p.owner === owner; }) || null;
  }
  function parseLogLines(text, owner) {
    return (text || '').split('\n').filter(function (l) { return l.trim() !== ''; }).map(function (line) {
      var lvl = /error|err\b|failed|panic/i.test(line) ? 'ERROR' : (/warn/i.test(line) ? 'WARN' : 'INFO');
      return { t: '', lvl: lvl, msg: line, app: owner };
    });
  }
  renderLogsTab = function (owner) {
    var pod = (state.cluster && state.cluster.real && state.cluster.context) ? findPodForLogOwner(owner) : null;
    if (!pod) return _origRenderLogsTab(owner);
    var body = $('drawerBody');
    body.innerHTML = '<div class="log-tools"><label class="field"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="15"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="logSearch" type="search" placeholder="Rechercher dans les logs… (ex. ERROR, orders)"/></label>'
      + '<label class="switch"><input type="checkbox" id="logFollow" ' + (logFollow ? 'checked' : '') + '/> Suivi en direct (rafraîchi toutes les 5 s)</label>'
      + '<button type="button" class="btn small" id="logClear">Effacer</button><button type="button" class="btn small" id="logDl">Télécharger</button></div>'
      + '<div class="logview" id="logView"></div><p class="hint mono" id="logCount" style="margin-top:8px">Logs réels via kubectl logs — ' + esc(pod.ns) + '/' + esc(pod.name) + '</p>';
    var load = function () {
      desktop.getLogs({ context: state.cluster.context, namespace: pod.ns, pod: pod.name, tailLines: 200 })
        .then(function (j) {
          if (!j || !j.ok) { toast('Logs indisponibles : ' + ((j && j.error) || 'erreur')); return; }
          logLines = parseLogLines(j.logs, owner);
          paintLogs(owner);
        }).catch(function (e) { toast('Logs via kubectl impossibles : ' + String(e && e.message || e)); });
    };
    load();
    stopFollow();
    if (logFollow) logTimer = setInterval(load, 5000);
    $('logSearch').addEventListener('input', function () { paintLogs(owner); });
    $('logFollow').addEventListener('change', function () {
      logFollow = this.checked;
      stopFollow();
      if (logFollow) { logTimer = setInterval(load, 5000); toast('Suivi des logs activé (rafraîchissement toutes les 5 s)'); }
      else toast('Suivi des logs en pause');
    });
    $('logClear').addEventListener('click', function () { logLines = []; paintLogs(owner); });
    $('logDl').addEventListener('click', function () {
      var txt = logLines.map(function (l) { return l.t + ' ' + l.lvl + ' [' + owner + '] ' + l.msg; }).join('\n');
      var blob = new Blob([txt], { type: 'text/plain' }); var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = owner + '.log'; a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    });
  };

  /* ---------- Badge de mode + assistant GKE adaptés au bureau ---------- */
  updateModeBadge = function () {
    var b = $('modeBadge'); if (!b) return;
    if (desktopStatus === 'ok') { b.textContent = 'Mode bureau · kubeconfig local'; b.className = 'mode-badge real'; }
    else if (desktopStatus === 'error') { b.textContent = 'Aucun cluster · kubectl / kubeconfig indisponible'; b.className = 'mode-badge error'; }
    else { b.textContent = 'Aucun cluster'; b.className = 'mode-badge demo'; }
  };

  var _origOpenGke = openGke;
  openGke = function () {
    _origOpenGke();
    try {
      // Les étapes « pont local » sont inutiles en bureau : le kubeconfig
      // est lu directement. On les masque, on garde les étapes gcloud.
      document.querySelectorAll('.gke-step').forEach(function (el) {
        var txt = el.textContent || '';
        if (txt.indexOf('Lancer le pont local') > -1) el.style.display = 'none';
      });
      document.querySelectorAll('label').forEach(function (el) {
        var txt = el.textContent || '';
        if (txt.indexOf('URL du pont') > -1 || txt.indexOf('Jeton de session') > -1) el.style.display = 'none';
      });
      var dl = $('gkeDownloadBridge'); if (dl) dl.style.display = 'none';
      var chk = $('gkeCheck'); if (chk) chk.textContent = 'Tester la connexion kubeconfig';
      var note = document.createElement('div');
      note.className = 'bridge-status ok';
      note.innerHTML = '<span>✓</span><div><b>Mode bureau macOS</b> — pas de pont à lancer : l\u2019application lit directement votre kubeconfig et utilise kubectl (dont le plugin gcloud pour GKE). Ajoutez un cluster GKE avec <span class="mono">gcloud container clusters get-credentials …</span>, puis cliquez « Tester la connexion kubeconfig ».</div>';
      var modal = document.querySelector('#gkeModalScrim .modal, #gkeModalScrim');
      if (modal && !document.querySelector('#desktopGkeNote')) {
        note.id = 'desktopGkeNote';
        modal.insertBefore(note, modal.firstChild);
      }
    } catch (e) { /* l'assistant reste utilisable tel quel en cas d'échec */ }
  };

  checkBridge = function () {
    gke.status = 'checking'; gke.error = ''; renderGke(); updateModeBadge();
    desktop.listContexts().then(function (r) {
      if (!r || !r.ok) throw new Error((r && r.error) || 'kubeconfig illisible');
      gke.contexts = (r.contexts || []).map(function (c) { return c.name; });
      gke.currentContext = r.currentContext || '';
      var added = importDesktopContexts(r.contexts || []);
      removeDemoClusters();
      gke.status = 'ok'; desktopStatus = 'ok'; renderGke(); render(); updateModeBadge(); paintBanner();
      toast('Kubeconfig connecté — ' + added + ' contexte(s) ajouté(s)');
      var cur = CLUSTERS.find(function (c) { return c.context === gke.currentContext; });
      if (cur) { state.cluster = cur; fetchRealResources(cur); }
      else if (added) { var first = CLUSTERS.find(function (c) { return c.real; }); if (first) { state.cluster = first; fetchRealResources(first); } }
    }).catch(function (e) {
      gke.status = 'error'; gke.error = String(e && e.message || e);
      desktopStatus = 'error'; desktopError = gke.error;
      renderGke(); updateModeBadge(); paintBanner();
    });
  };

  /* ---------- Démarrage : lire le kubeconfig, importer les contextes ---------- */
  desktop.getInfo().then(function (info) {
    kubeconfigLabel = (info.kubeconfigFound && info.kubeconfigFound.length ? info.kubeconfigFound.join(', ') : (info.kubeconfigPaths || []).join(', '));
    if (!info.kubectlAvailable) {
      desktopStatus = 'error';
      desktopError = 'kubectl introuvable. ' + (info.kubectlHint || 'Installez-le : brew install kubectl');
      paintBanner(); updateModeBadge();
      var stubKubectl = emptyClusterStub();
      CLUSTERS.push(stubKubectl); state.cluster = stubKubectl; render();
      toast('kubectl introuvable — installez-le : brew install kubectl');
      return;
    }
    if (info.kubeconfigError && !(info.contexts && info.contexts.length)) {
      desktopStatus = 'error'; desktopError = info.kubeconfigError;
      paintBanner(); updateModeBadge();
      var stubKc = emptyClusterStub();
      CLUSTERS.push(stubKc); state.cluster = stubKc; render();
      toast(info.kubeconfigError);
      return;
    }
    var added = importDesktopContexts(info.contexts || []);
    removeDemoClusters();
    if (!added && !(info.contexts && info.contexts.length)) {
      desktopStatus = 'demo'; paintBanner(); updateModeBadge();
      var stub = emptyClusterStub();
      CLUSTERS.push(stub); state.cluster = stub; render();
      toast('Aucun contexte dans le kubeconfig — ajoutez un cluster GKE : gcloud container clusters get-credentials …');
      return;
    }
    desktopStatus = 'ok';
    gke.contexts = (info.contexts || []).map(function (c) { return c.name; });
    gke.currentContext = info.currentContext || '';
    gke.status = 'ok';
    paintBanner(); render(); updateModeBadge();
    var cur = CLUSTERS.find(function (c) { return c.context === info.currentContext; });
    if (cur) { state.cluster = cur; fetchRealResources(cur); }
    else { var first = CLUSTERS.find(function (c) { return c.real; }); if (first) { state.cluster = first; fetchRealResources(first); } }
  }).catch(function (e) {
    desktopStatus = 'error'; desktopError = String(e && e.message || e);
    paintBanner(); updateModeBadge();
    var stubErr = emptyClusterStub();
    CLUSTERS.push(stubErr); state.cluster = stubErr; render();
  });
})();
