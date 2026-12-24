/**
 * Orquestador principal de Repo Metropolis.
 * Conecta las instantáneas reales (`data/showcase.json`), la API REST pública de GitHub
 * (sin token requerido), el planificador urbano Squarified Treemap, el visor 3D Three.js,
 * la línea del tiempo de commits, el tour de bienvenida y el inspector lateral.
 */

import { LANGUAGES, parseRepoInput, fetchGitHubRepo, RepoError } from './github.js';
import { buildCityPlan } from './layout.js';
import { City3DViewport } from './city3d.js';
import { createTranslator } from './i18n.js';

const TOUR_STORAGE_KEY = 'repo_metropolis_tour_v1';

function escapeHtml(s) {
  return String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function readUrlParams() {
  const params = new URLSearchParams(location.search);
  const hash = (location.hash || '').replace(/^#/, '');
  if (hash.includes('=')) {
    const hashParams = new URLSearchParams(hash);
    for (const [k, v] of hashParams.entries()) {
      if (!params.has(k)) params.set(k, v);
    }
  }
  return params;
}

class RepoMetropolisApp {
  constructor() {
    this.params = readUrlParams();
    this.i18n = createTranslator(this.params.get('lang') === 'en' ? 'en' : 'es');
    this._bootReady = false;
    this._status = { key: 'loading', vars: {} };
    this._alertState = null;
    this._shareTimer = null;
    this._shareCopiedActive = false;
    this._remoteCache = new Map();
    this._lastHover = null;

    this.tourStep = 0;
    this.theme = 'light';
    this.viewMode = 'guided';
    this.activeLesson = 0;
    this.lessonsDone = new Set();
    this.lessonsVisible = true;
    this.showcase = null;
    this.snapshot = null;
    this.plan = null;
    this.currentSlug = '';
    this.fallbackSlug = '';
    this.commitIdx = 0;
    this.isPlaying = false;
    this._playTimer = null;

    this._cacheDom();
    this.viewport = new City3DViewport(this.el.viewportHost, {
      onHover: (building, x, y) => this._showTooltip(building, x, y),
      onHoverMove: (x, y) => this._moveTooltip(x, y),
      onSelect: (building) => this._renderInspector(building),
      onAutoOrbitChange: (on) => this.el.btnCamOrbit.classList.toggle('is-active', on),
      formatDistrictName: (name) => this._districtLabel(name),
    });

    this._bindEvents();
    this.setLanguage(this.i18n.lang);
    this.setView(this.params.get('view') === 'lab' ? 'lab' : 'guided');

    const initColor = this.params.get('color');
    if (initColor && ['lang', 'churn', 'degree'].includes(initColor)) {
      this.el.colorModeSelect.value = initColor;
      this.viewport.setColorMode(initColor);
    }

    const tourN = Number(this.params.get('tour'));
    this._selectLesson(tourN >= 1 && tourN <= 4 ? tourN - 1 : 0);

    this._bootstrap();
    this._maybeStartTour();
  }

  _districtLabel(name) {
    return name === 'raíz' ? this.i18n.t('rootDistrict') : name;
  }

  _langLabel(id) {
    if (id === 'css') return this.i18n.t('langcss');
    if (id === 'other') return this.i18n.t('langother');
    return (LANGUAGES[id] || LANGUAGES.other).label;
  }

  _renderStatus() {
    if (!this._status) return;
    if (this._status.raw != null) {
      this.el.mStatus.textContent = this._status.raw;
    } else if (this._status.err) {
      const msg = this._errText(this._status.err);
      this.el.mStatus.textContent = this._status.withFallback
        ? `${msg} ${this.i18n.t('fallbackNote')}`
        : msg;
    } else if (this._status.key) {
      this.el.mStatus.textContent = this.i18n.t(this._status.key, this._status.vars);
    }
  }

  _setStatus(key, vars, raw) {
    this._status = raw != null ? { raw } : { key, vars };
    this._renderStatus();
  }

  _setErrorStatus(err, withFallback = false) {
    this._status = { err, withFallback };
    this._renderStatus();
  }

  _errText(err) {
    if (err instanceof RepoError) {
      const v = { ...err.vars };
      if (err.code === 'errRate' || err.code === 'errRateToken') {
        const locale = this.i18n.lang === 'en' ? 'en-US' : 'es-ES';
        v.when = v.reset
          ? this.i18n.t('errRateWhen', {
              time: v.reset.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }),
            })
          : '';
      }
      return this.i18n.t(err.code, v);
    }
    return this.i18n.t('errNetwork', { msg: err?.message || String(err) });
  }

  _showAlert(err) {
    this._alertState = { err };
    this._renderAlert();
  }

  _hideAlert() {
    this._alertState = null;
    this.el.repoAlert.hidden = true;
  }

  _renderAlert() {
    if (!this._alertState) {
      this.el.repoAlert.hidden = true;
      return;
    }
    const { err } = this._alertState;
    this.el.repoAlertMsg.textContent = this._errText(err);
    const isRate = err instanceof RepoError && (err.code === 'errRate' || err.code === 'errRateToken');
    this.el.btnAlertLab.hidden = !isRate || this.viewMode === 'lab';
    this.el.repoAlert.hidden = false;
  }

  _syncUrl() {
    if (!this._bootReady) return;
    const q = new URLSearchParams();
    if (this.viewMode === 'lab') q.set('view', 'lab');
    if (this.i18n.lang === 'en') q.set('lang', 'en');
    q.set('tour', String(this.activeLesson + 1));
    if (this.viewport?.cameraPreset && this.viewport.cameraPreset !== 'iso') {
      q.set('cam', this.viewport.cameraPreset);
    }
    if (this.el.colorModeSelect.value && this.el.colorModeSelect.value !== 'lang') {
      q.set('color', this.el.colorModeSelect.value);
    }
    const slug = this.currentSlug || this.el.repoInput.value.trim();
    if (slug) q.set('repo', slug);
    const url = `${location.pathname}?${q.toString()}`;
    try {
      history.replaceState(null, '', url);
    } catch (_) {
      /* file:// o sandbox */
    }
  }

  _showShareFeedback() {
    this._shareCopiedActive = true;
    this.el.btnShare.classList.add('is-copied');
    this.el.btnShare.textContent = `✓ ${this.i18n.t('shareCopied')}`;
    this.el.shareToast.textContent = this.i18n.t('shareToast');
    this.el.shareToast.hidden = false;

    if (this._shareTimer) clearTimeout(this._shareTimer);
    this._shareTimer = setTimeout(() => {
      this._shareCopiedActive = false;
      this.el.btnShare.classList.remove('is-copied');
      this.el.btnShare.textContent = this.i18n.t('btnShare');
      this.el.shareToast.hidden = true;
    }, 2200);
  }

  _maybeStartTour() {
    let seen = false;
    try {
      seen = localStorage.getItem(TOUR_STORAGE_KEY) === '1';
    } catch (_) {
      /* ignore */
    }
    if (seen) return;
    this.tourStep = 0;
    this.el.tour.hidden = false;
    this._renderTour();
  }

  _renderTour() {
    const n = this.tourStep + 1;
    this.el.tourStep.textContent = this.i18n.t('tourStep', { n, total: 3 });
    this.el.tourKicker.textContent = this.i18n.t(`tour${n}Kicker`);
    this.el.tourTitle.textContent = this.i18n.t(`tour${n}Title`);
    this.el.tourBody.textContent = this.i18n.t(`tour${n}Body`);
    this.el.tourBack.hidden = this.tourStep === 0;
    this.el.tourNext.textContent = this.i18n.t(n === 3 ? 'tourDone' : 'tourNext');
    document.querySelectorAll('[data-tour-dot]').forEach((dot) => {
      dot.classList.toggle('is-active', Number(dot.dataset.tourDot) === this.tourStep);
    });
    this.el.tourNext.focus();
  }

  _closeTour() {
    this.el.tour.hidden = true;
    try {
      localStorage.setItem(TOUR_STORAGE_KEY, '1');
    } catch (_) {
      /* ignore */
    }
    this.el.repoInput.focus();
  }

  _cacheDom() {
    const id = (x) => document.getElementById(x);
    this.el = {
      btnViewGuided: id('btn-view-guided'),
      btnViewLab: id('btn-view-lab'),
      btnOpenLab: id('btn-open-lab'),

      lessonStrip: id('lesson-strip'),
      lessonBody: id('lesson-body'),
      btnToggleLessons: id('btn-toggle-lessons'),
      lessonTitle: id('lesson-title'),
      lessonDesc: id('lesson-desc'),
      btnLessonTry: id('btn-lesson-try'),
      btnLessonNext: id('btn-lesson-next'),

      repoForm: id('repo-form'),
      repoInput: id('repo-input'),
      tokenInput: id('token-input'),
      btnLoadRepo: id('btn-load-repo'),
      repoAlert: id('repo-alert'),
      repoAlertMsg: id('repo-alert-msg'),
      btnFallbackExample: id('btn-fallback-example'),
      btnAlertLab: id('btn-alert-lab'),
      btnAlertClose: id('btn-alert-close'),

      showcaseSelect: id('showcase-select'),
      btnLang: id('btn-lang'),
      btnTheme: id('btn-theme'),
      btnShare: id('btn-share'),
      shareToast: id('share-toast'),

      tour: id('tour'),
      tourStep: id('tour-step'),
      tourKicker: id('tour-kicker'),
      tourTitle: id('tour-title'),
      tourBody: id('tour-body'),
      tourClose: id('tour-close'),
      tourBack: id('tour-back'),
      tourNext: id('tour-next'),
      tourSkip: id('tour-skip'),

      mDistricts: id('metric-districts'),
      mBuildings: id('metric-buildings'),
      mLoc: id('metric-loc'),
      mBridges: id('metric-bridges'),
      mStatus: id('metric-status'),

      colorModeSelect: id('color-mode-select'),
      btnCamIso: id('btn-cam-iso'),
      btnCamTop: id('btn-cam-top'),
      btnCamStreet: id('btn-cam-street'),
      btnCamOrbit: id('btn-cam-orbit'),
      chkBridges: id('chk-bridges'),
      chkLabels: id('chk-labels'),
      searchInput: id('search-input'),

      viewportHost: id('city-viewport'),
      cityLegend: id('city-visual-legend'),
      tooltip: id('city-tooltip'),

      btnTimePrev: id('btn-time-prev'),
      btnTimePlay: id('btn-time-play'),
      btnTimeNext: id('btn-time-next'),
      timelineSlider: id('timeline-slider'),
      commitSha: id('commit-sha'),
      commitMeta: id('commit-meta'),
      commitMsg: id('commit-msg'),

      inspectorBody: id('inspector-body'),
      langBar: id('lang-breakdown-bar'),
      langLegend: id('lang-breakdown-legend'),
      districtsList: id('districts-list'),
    };
  }

  _findShowcaseSlug(raw) {
    if (!this.showcase?.repos) return null;
    if (this.showcase.repos[raw]) return raw;
    const parsed = parseRepoInput(raw);
    const target = parsed ? `${parsed.owner}/${parsed.repo}`.toLowerCase() : String(raw || '').trim().toLowerCase();
    for (const slug of Object.keys(this.showcase.repos)) {
      if (slug.toLowerCase() === target) return slug;
    }
    return null;
  }

  _updateActiveChip() {
    const activeLower = (this.currentSlug || '').toLowerCase();
    document.querySelectorAll('.repo-chip[data-repo]').forEach((chip) => {
      const match = (chip.dataset.repo || '').toLowerCase() === activeLower;
      chip.classList.toggle('is-active', match);
      chip.setAttribute('aria-pressed', match ? 'true' : 'false');
    });
  }

  setView(mode) {
    this.viewMode = mode === 'lab' ? 'lab' : 'guided';
    document.body.setAttribute('data-view', this.viewMode);
    this.el.btnViewGuided.classList.toggle('is-active', this.viewMode === 'guided');
    this.el.btnViewLab.classList.toggle('is-active', this.viewMode === 'lab');
    this.el.btnViewGuided.setAttribute('aria-pressed', this.viewMode === 'guided' ? 'true' : 'false');
    this.el.btnViewLab.setAttribute('aria-pressed', this.viewMode === 'lab' ? 'true' : 'false');
    if (this._alertState) this._renderAlert();
    this.viewport.resize();
    this._syncUrl();
  }

  _selectLesson(idx) {
    this.activeLesson = Math.max(0, Math.min(3, idx));
    const n = this.activeLesson + 1;
    this.el.lessonTitle.textContent = this.i18n.t(`l${n}Title`);
    this.el.lessonDesc.textContent = this.i18n.t(`l${n}Body`);
    this.el.btnLessonTry.textContent = this.i18n.t(`l${n}Action`);
    document.querySelectorAll('.lesson-tab').forEach((tab) => {
      const ti = Number(tab.dataset.lesson);
      const isAct = ti === this.activeLesson;
      tab.classList.toggle('is-active', isAct);
      tab.setAttribute('aria-selected', isAct ? 'true' : 'false');
      tab.classList.toggle('is-done', this.lessonsDone.has(ti));
    });
    this._syncUrl();
  }

  _runLesson(idx) {
    if (!this.plan?.buildings?.length) return;
    this.lessonsDone.add(idx);

    if (idx === 0) {
      this.el.colorModeSelect.value = 'lang';
      this.viewport.setColorMode('lang');
      const tallest = [...this.plan.buildings].sort((a, b) => b.loc - a.loc)[0];
      if (tallest) this.viewport.selectBuilding(tallest.path, true);
      this._renderVisualLegend();
    } else if (idx === 1) {
      this.el.colorModeSelect.value = 'churn';
      this.viewport.setColorMode('churn');
      const hottest = [...this.plan.buildings].sort((a, b) => b.churn - a.churn)[0];
      if (hottest) this.viewport.selectBuilding(hottest.path, true);
      this._renderVisualLegend();
    } else if (idx === 2) {
      this.el.colorModeSelect.value = 'degree';
      this.viewport.setColorMode('degree');
      this.el.chkBridges.checked = true;
      this.viewport.setShowBridges(true);
      const hub = [...this.plan.buildings].sort((a, b) => b.degree - a.degree)[0];
      if (hub) this.viewport.selectBuilding(hub.path, true);
      this._renderVisualLegend();
    } else if (idx === 3) {
      this.viewport.setCameraPreset('iso');
      this.setCommitIndex(0);
      this.playTimeline();
    }
    this._selectLesson(idx);
  }

  _bindEvents() {
    this.el.btnViewGuided.addEventListener('click', () => this.setView('guided'));
    this.el.btnViewLab.addEventListener('click', () => this.setView('lab'));
    this.el.btnOpenLab.addEventListener('click', () => this.setView('lab'));

    this.el.btnToggleLessons.addEventListener('click', () => {
      this.lessonsVisible = !this.lessonsVisible;
      this.el.lessonBody.hidden = !this.lessonsVisible;
      this.el.btnToggleLessons.textContent = this.lessonsVisible
        ? this.i18n.t('btnHideLessons')
        : this.i18n.t('btnShowLessons');
    });

    document.querySelectorAll('.lesson-tab').forEach((tab) => {
      tab.addEventListener('click', () => this._selectLesson(Number(tab.dataset.lesson)));
    });
    this.el.btnLessonTry.addEventListener('click', () => this._runLesson(this.activeLesson));
    this.el.btnLessonNext.addEventListener('click', () => this._selectLesson((this.activeLesson + 1) % 4));

    document.querySelectorAll('.btn-help[data-help]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = document.getElementById(btn.dataset.help);
        if (!target) return;
        const open = target.hidden;
        target.hidden = !open;
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
    });

    this.el.repoForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const raw = this.el.repoInput.value.trim();
      if (!raw) return;
      this._hideAlert();
      const bundled = this._findShowcaseSlug(raw);
      if (bundled) {
        this._loadShowcase(bundled);
        return;
      }
      await this._loadRemote(raw);
    });

    document.querySelectorAll('.repo-chip[data-repo]').forEach((chip) => {
      chip.addEventListener('click', async () => {
        const slug = chip.dataset.repo;
        if (!slug) return;
        this._hideAlert();
        this.el.repoInput.value = slug;
        const bundled = this._findShowcaseSlug(slug);
        if (bundled) {
          this._loadShowcase(bundled);
        } else {
          await this._loadRemote(slug);
        }
      });
    });

    this.el.btnFallbackExample.addEventListener('click', () => {
      this._hideAlert();
      if (this.fallbackSlug && this.showcase?.repos?.[this.fallbackSlug]) {
        this._loadShowcase(this.fallbackSlug);
      }
    });

    this.el.btnAlertLab.addEventListener('click', () => {
      this.setView('lab');
      this.el.tokenInput.focus();
    });

    this.el.btnAlertClose.addEventListener('click', () => this._hideAlert());

    this.el.showcaseSelect.addEventListener('change', () => {
      const slug = this.el.showcaseSelect.value;
      if (this.showcase?.repos?.[slug]) {
        this._hideAlert();
        this._loadShowcase(slug);
      }
    });

    // Tour de bienvenida (3 pasos)
    this.el.tourNext.addEventListener('click', () => {
      if (this.tourStep >= 2) this._closeTour();
      else {
        this.tourStep += 1;
        this._renderTour();
      }
    });
    this.el.tourBack.addEventListener('click', () => {
      if (this.tourStep > 0) {
        this.tourStep -= 1;
        this._renderTour();
      }
    });
    this.el.tourSkip.addEventListener('click', () => this._closeTour());
    this.el.tourClose.addEventListener('click', () => this._closeTour());
    this.el.tour.addEventListener('click', (ev) => {
      if (ev.target === this.el.tour) this._closeTour();
    });
    document.addEventListener('keydown', (ev) => {
      if (this.el.tour.hidden) return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        this._closeTour();
        return;
      }
      if (ev.key === 'Tab') {
        const focusables = [this.el.tourClose, this.el.tourSkip, this.el.tourBack, this.el.tourNext].filter(
          (el) => el && !el.hidden
        );
        const i = focusables.indexOf(document.activeElement);
        ev.preventDefault();
        focusables[(i + (ev.shiftKey ? -1 : 1) + focusables.length) % focusables.length].focus();
      }
    });

    this.el.btnShare.addEventListener('click', async () => {
      this._syncUrl();
      const text = location.href;
      let copied = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          copied = true;
        }
      } catch (_) {
        copied = false;
      }
      if (!copied) {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        } catch (_) {
          /* ignore */
        }
      }
      this._showShareFeedback();
    });

    this.el.btnLang.addEventListener('click', () => this.setLanguage(this.i18n.lang === 'es' ? 'en' : 'es'));
    this.el.btnTheme.addEventListener('click', () => this.setTheme(this.theme === 'light' ? 'dark' : 'light'));

    this.el.colorModeSelect.addEventListener('change', () => {
      this.viewport.setColorMode(this.el.colorModeSelect.value);
      this._renderVisualLegend();
      this._syncUrl();
    });
    this.el.btnCamIso.addEventListener('click', () => {
      this.viewport.setCameraPreset('iso');
      this._syncUrl();
    });
    this.el.btnCamTop.addEventListener('click', () => {
      this.viewport.setCameraPreset('top');
      this._syncUrl();
    });
    this.el.btnCamStreet.addEventListener('click', () => {
      this.viewport.setCameraPreset('street');
      this._syncUrl();
    });
    this.el.btnCamOrbit.addEventListener('click', () => {
      this.viewport.setCameraPreset(this.viewport.autoOrbit ? 'iso' : 'orbit');
      this._syncUrl();
    });
    this.el.chkBridges.addEventListener('change', () => this.viewport.setShowBridges(this.el.chkBridges.checked));
    this.el.chkLabels.addEventListener('change', () => this.viewport.setShowLabels(this.el.chkLabels.checked));
    this.el.searchInput.addEventListener('input', () => this.viewport.setSearchQuery(this.el.searchInput.value));

    // Línea del tiempo
    this.el.timelineSlider.addEventListener('input', () => {
      this.stopTimeline();
      this.setCommitIndex(Number(this.el.timelineSlider.value));
    });
    this.el.btnTimePrev.addEventListener('click', () => {
      this.stopTimeline();
      this.setCommitIndex(Math.max(0, this.commitIdx - 1));
    });
    this.el.btnTimeNext.addEventListener('click', () => {
      this.stopTimeline();
      const maxIdx = Math.max(0, (this.snapshot?.commits?.length || 1) - 1);
      this.setCommitIndex(Math.min(maxIdx, this.commitIdx + 1));
    });
    this.el.btnTimePlay.addEventListener('click', () => {
      if (this.isPlaying) this.stopTimeline();
      else this.playTimeline();
    });
  }

  async _bootstrap() {
    try {
      const res = await fetch('data/showcase.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.showcase = await res.json();
      const slugs = Object.keys(this.showcase.repos);
      this.el.showcaseSelect.innerHTML = '';
      slugs.forEach((slug) => {
        const opt = document.createElement('option');
        opt.value = slug;
        opt.textContent = slug;
        this.el.showcaseSelect.appendChild(opt);
      });
      this.fallbackSlug = this.showcase.repos['Andres-DLT/carreteras-neuronales']
        ? 'Andres-DLT/carreteras-neuronales'
        : slugs[0];

      const wanted = (this.params.get('repo') || '').trim();
      const matchedBundled = wanted ? this._findShowcaseSlug(wanted) : null;
      this._bootReady = true;

      if (wanted && !matchedBundled) {
        this.el.repoInput.value = wanted;
        await this._loadRemote(wanted);
      } else {
        this._loadShowcase(matchedBundled || this.fallbackSlug);
      }

      const initCam = this.params.get('cam');
      if (initCam && ['iso', 'top', 'street', 'orbit'].includes(initCam)) {
        this.viewport.setCameraPreset(initCam);
        this._syncUrl();
      }
    } catch (err) {
      this._bootReady = true;
      this._setStatus('errBoot', { msg: err.message });
    }
  }

  _loadShowcase(slug) {
    this.el.showcaseSelect.value = slug;
    this.el.repoInput.value = slug;
    this.currentSlug = slug;
    this._updateActiveChip();
    this.loadSnapshot(this.showcase.repos[slug]);
  }

  async _loadRemote(raw) {
    this.stopTimeline();
    const parsed = parseRepoInput(raw);
    const cacheKey = parsed ? `${parsed.owner}/${parsed.repo}`.toLowerCase() : null;
    if (cacheKey && this._remoteCache.has(cacheKey)) {
      const cached = this._remoteCache.get(cacheKey);
      this.currentSlug = cached.id;
      this.el.repoInput.value = cached.id;
      this._updateActiveChip();
      this.loadSnapshot(cached);
      return;
    }

    this.el.btnLoadRepo.disabled = true;
    try {
      const snap = await fetchGitHubRepo(raw, {
        token: this.el.tokenInput.value,
        onProgress: (key, vars) => this._setStatus(key, vars),
      });
      this._hideAlert();
      const canonical = snap.owner && snap.repo ? `${snap.owner}/${snap.repo}` : raw;
      this._remoteCache.set(canonical.toLowerCase(), snap);
      this.currentSlug = canonical;
      this.el.repoInput.value = canonical;
      this._updateActiveChip();
      this.loadSnapshot(snap);
    } catch (err) {
      this._showAlert(err);
      if (!this.snapshot && this.showcase && this.fallbackSlug) {
        this._loadShowcase(this.fallbackSlug);
        this._setErrorStatus(err, true);
      } else {
        this._setErrorStatus(err, false);
      }
    } finally {
      this.el.btnLoadRepo.disabled = false;
    }
  }

  loadSnapshot(snapshot) {
    this.stopTimeline();
    this.snapshot = snapshot;
    this.plan = buildCityPlan(snapshot, { citySize: 68 });
    this.viewport.setCity(snapshot, this.plan);

    const commits = snapshot.commits || [];
    this.el.timelineSlider.max = String(Math.max(0, commits.length - 1));
    this.setCommitIndex(Math.max(0, commits.length - 1));

    this.el.mDistricts.textContent = String(this.plan.districts.length);
    this.el.mBuildings.textContent = String(this.plan.buildings.length);
    this.el.mBridges.textContent = String(this.plan.bridges.length);
    this._renderMetrics();
    this._setStatus(null, null, `${snapshot.id} (${snapshot.branch})`);
    this._syncUrl();

    this._renderBreakdown();
    this._renderDistrictsList();
    this._renderVisualLegend();
    this._renderInspector(null);
  }

  _renderMetrics() {
    if (this.plan) {
      this.el.mLoc.textContent = this.plan.totalLoc.toLocaleString(
        this.i18n.lang === 'en' ? 'en-US' : 'es-ES'
      );
    }
  }

  _renderCommit() {
    const commits = this.snapshot?.commits || [];
    const c = commits[this.commitIdx];
    if (!c) return;
    this.el.commitSha.textContent = `${this.commitIdx + 1}/${commits.length} · ${c.sha}`;
    this.el.commitMeta.textContent = `${c.date} · ${c.author} · ${c.files?.length || 0} ${this.i18n.t('commitFiles')}`;
    this.el.commitMsg.textContent = c.messageKey ? this.i18n.t(c.messageKey) : c.message;
  }

  setCommitIndex(idx) {
    if (!this.snapshot) return;
    const commits = this.snapshot.commits || [];
    const clamped = Math.max(0, Math.min(idx, Math.max(0, commits.length - 1)));
    this.commitIdx = clamped;
    this.el.timelineSlider.value = String(clamped);
    this.viewport.applyCommitTimeline(clamped);

    this._renderCommit();
  }

  playTimeline() {
    if (!this.snapshot?.commits?.length) return;
    this.isPlaying = true;
    this.el.btnTimePlay.textContent = this.i18n.t('btnPause');
    if (this.commitIdx >= this.snapshot.commits.length - 1) this.setCommitIndex(0);

    const step = () => {
      if (!this.isPlaying) return;
      if (this.commitIdx >= this.snapshot.commits.length - 1) {
        this.stopTimeline();
        return;
      }
      this.setCommitIndex(this.commitIdx + 1);
      this._playTimer = setTimeout(step, 650);
    };
    this._playTimer = setTimeout(step, 550);
  }

  stopTimeline() {
    this.isPlaying = false;
    if (this._playTimer) clearTimeout(this._playTimer);
    this._playTimer = null;
    this.el.btnTimePlay.textContent = this.i18n.t('btnPlay');
  }

  _showTooltip(building, x, y) {
    this._lastHover = building ? { building, x, y } : null;
    if (!building) {
      this.el.tooltip.classList.add('hidden');
      return;
    }
    const t = (k) => this.i18n.t(k);
    this.el.tooltip.innerHTML = `<strong>${escapeHtml(building.path)}</strong><br><span class="mono">${escapeHtml(this._langLabel(building.lang))} · ~${building.loc} ${t('tipLoc')} · ${t('tipChurn')} ${building.churn} · ${building.degree} ${t('tipBridges')}</span>`;
    this.el.tooltip.classList.remove('hidden');
    this._moveTooltip(x, y);
  }

  _moveTooltip(x, y) {
    if (this._lastHover) {
      this._lastHover.x = x;
      this._lastHover.y = y;
    }
    this.el.tooltip.style.left = `${Math.min(x + 14, (this.el.viewportHost.clientWidth || 700) - 240)}px`;
    this.el.tooltip.style.top = `${Math.max(10, y - 14)}px`;
  }

  _renderInspector(building) {
    if (!building) {
      this.el.inspectorBody.innerHTML = `<p class="muted-note">${escapeHtml(this.i18n.t('inspectorEmpty'))}</p>`;
      return;
    }
    const t = (k) => this.i18n.t(k);
    const ghUrl = `${this.snapshot.url}/blob/${encodeURIComponent(this.snapshot.branch)}/${building.path}`;

    const mkLinks = (arr) =>
      arr.length
        ? arr
            .map(
              (p) =>
                `<button type="button" class="dep-chip mono" data-jump="${escapeHtml(p)}">${escapeHtml(p.split('/').pop())}</button>`
            )
            .join('')
        : '<span class="muted-note">—</span>';

    this.el.inspectorBody.innerHTML = `
      <div class="insp-title mono">${escapeHtml(building.path)}</div>
      <div class="insp-kv mono">
        <div><span>${escapeHtml(t('inspDistrict'))}</span><strong>${escapeHtml(this._districtLabel(building.district))}</strong></div>
        <div><span>${escapeHtml(t('inspLang'))}</span><strong>${escapeHtml(this._langLabel(building.lang))}</strong></div>
        <div><span>${escapeHtml(t('inspLoc'))}</span><strong>${building.loc}</strong></div>
        <div><span>${escapeHtml(t('inspChurn'))}</span><strong>${building.churn} ${escapeHtml(t('inspCommits'))}</strong></div>
      </div>
      <div class="insp-section">
        <span class="field-caption">${escapeHtml(t('inspImports'))} (${building.imports.length})</span>
        <div class="dep-chips">${mkLinks(building.imports)}</div>
      </div>
      <div class="insp-section">
        <span class="field-caption">${escapeHtml(t('inspImportedBy'))} (${building.dependents.length})</span>
        <div class="dep-chips">${mkLinks(building.dependents)}</div>
      </div>
      <a class="btn btn-secondary insp-gh-btn" href="${ghUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(t('openOnGithub'))}</a>
    `;

    this.el.inspectorBody.querySelectorAll('[data-jump]').forEach((btn) => {
      btn.addEventListener('click', () => this.viewport.selectBuilding(btn.dataset.jump, true));
    });
  }

  _renderBreakdown() {
    const entries = Object.entries(this.plan.langTotals).sort((a, b) => b[1] - a[1]);
    const total = Math.max(1, this.plan.totalLoc);
    this.el.langBar.innerHTML = '';
    this.el.langLegend.innerHTML = '';

    entries.forEach(([langId, loc]) => {
      const lang = LANGUAGES[langId] || LANGUAGES.other;
      const pct = (loc / total) * 100;
      const seg = document.createElement('span');
      seg.className = 'lang-seg';
      seg.style.width = `${Math.max(1.5, pct).toFixed(1)}%`;
      seg.style.backgroundColor = this.theme === 'dark' ? lang.darkColor : lang.color;
      this.el.langBar.appendChild(seg);

      const li = document.createElement('span');
      li.className = 'lang-item mono';
      li.innerHTML = `<i style="background:${this.theme === 'dark' ? lang.darkColor : lang.color}"></i>${escapeHtml(this._langLabel(langId))} ${pct.toFixed(0)}%`;
      this.el.langLegend.appendChild(li);
    });
  }

  _renderDistrictsList() {
    const sorted = [...this.plan.districts].sort((a, b) => b.totalLoc - a.totalLoc).slice(0, 8);
    this.el.districtsList.innerHTML = '';
    sorted.forEach((d) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'district-row mono';
      btn.innerHTML = `<span>${escapeHtml(this._districtLabel(d.name))}</span><span>${d.fileCount} ${escapeHtml(this.i18n.t('filesAbbr'))} · ${d.totalLoc} ${escapeHtml(this.i18n.t('tipLoc'))}</span>`;
      btn.addEventListener('click', () => {
        this.viewport.desiredTarget = { x: d.cx, y: 2.5, z: d.cz };
        this.viewport.desiredSpherical.radius = 38;
      });
      this.el.districtsList.appendChild(btn);
    });
  }

  _renderVisualLegend() {
    if (!this.el.cityLegend) return;
    const t = (k) => this.i18n.t(k);
    const mode = this.el.colorModeSelect.value;
    const grad = (cls, lo, hi, meta) =>
      `<span class="leg-item"><span>${escapeHtml(t(lo))}</span><i class="leg-grad ${cls}"></i><span>${escapeHtml(t(hi))}</span></span><span class="leg-meta">${escapeHtml(t(meta))}</span>`;
    if (mode === 'churn') {
      this.el.cityLegend.innerHTML = grad('grad-churn', 'legStable', 'legHeavy', 'legHeightChurn');
      return;
    }
    if (mode === 'degree') {
      this.el.cityLegend.innerHTML = grad('grad-degree', 'legIsolated', 'legConnected', 'legBridges');
      return;
    }
    if (!this.plan) {
      this.el.cityLegend.innerHTML = `<span class="leg-meta">${escapeHtml(t('legBase'))}</span>`;
      return;
    }
    const entries = Object.entries(this.plan.langTotals).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const chips = entries
      .map(([langId]) => {
        const lang = LANGUAGES[langId] || LANGUAGES.other;
        const c = this.theme === 'dark' ? lang.darkColor : lang.color;
        return `<span class="leg-item"><i class="leg-sw" style="background:${c}"></i><span>${escapeHtml(this._langLabel(langId))}</span></span>`;
      })
      .join('');
    this.el.cityLegend.innerHTML = `${chips}<span class="leg-meta">${escapeHtml(t('legHeightChurn'))}</span>`;
  }

  setLanguage(lang) {
    this.i18n.setLang(lang);
    document.documentElement.lang = lang;
    this.el.btnLang.textContent = lang === 'es' ? 'ES / en' : 'es / EN';
    document.title = this.i18n.t('docTitle');
    document.querySelectorAll('[data-i18n-aria]').forEach((n) => {
      n.setAttribute('aria-label', this.i18n.t(n.getAttribute('data-i18n-aria')));
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((n) => {
      n.setAttribute('placeholder', this.i18n.t(n.getAttribute('data-i18n-placeholder')));
    });
    document.querySelectorAll('[data-i18n]').forEach((n) => {
      const k = n.getAttribute('data-i18n');
      if (k === 'themeDark' || k === 'themeLight' || k === 'loading') return;
      n.textContent = this.i18n.t(k);
    });

    this.el.btnTheme.textContent = this.theme === 'light' ? this.i18n.t('themeDark') : this.i18n.t('themeLight');
    this.el.btnTimePlay.textContent = this.isPlaying ? this.i18n.t('btnPause') : this.i18n.t('btnPlay');
    this.el.btnToggleLessons.textContent = this.lessonsVisible
      ? this.i18n.t('btnHideLessons')
      : this.i18n.t('btnShowLessons');

    if (this._shareCopiedActive) {
      this.el.btnShare.textContent = `✓ ${this.i18n.t('shareCopied')}`;
      this.el.shareToast.textContent = this.i18n.t('shareToast');
    }

    this._selectLesson(this.activeLesson);
    this._renderVisualLegend();
    this._renderStatus();
    this._renderAlert();
    this._renderMetrics();
    this._renderCommit();
    if (this._lastHover) {
      this._showTooltip(this._lastHover.building, this._lastHover.x, this._lastHover.y);
    }
    if (!this.el.tour.hidden) this._renderTour();
    if (this.plan) {
      this._renderBreakdown();
      this._renderDistrictsList();
      this.viewport.refreshDistrictLabels();
      const sel = this.viewport.selectedPath ? this.plan.buildingByPath.get(this.viewport.selectedPath) : null;
      this._renderInspector(sel);
    } else {
      this._renderInspector(null);
    }
    this._syncUrl();
  }

  setTheme(theme) {
    this.theme = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', this.theme);
    this.el.btnTheme.textContent = this.theme === 'light' ? this.i18n.t('themeDark') : this.i18n.t('themeLight');
    this.viewport.applyTheme(this.theme === 'dark');
    this._renderVisualLegend();
    if (this.plan) this._renderBreakdown();
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__repoMetropolis = new RepoMetropolisApp();
});
