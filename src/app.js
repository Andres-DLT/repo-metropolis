/**
 * Orquestador principal de Repo Metropolis.
 * Conecta las instantáneas reales (`data/showcase.json`), la API REST de GitHub en vivo,
 * el planificador urbano Squarified Treemap, el visor 3D Three.js, la línea del tiempo
 * de commits y el inspector lateral de rascacielos y distritos.
 */

import { LANGUAGES, fetchGitHubRepo } from './github.js';
import { buildCityPlan } from './layout.js';
import { City3DViewport } from './city3d.js';
import { createTranslator } from './i18n.js';

function escapeHtml(s) {
  return String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

class RepoMetropolisApp {
  constructor() {
    this.i18n = createTranslator('es');
    this.theme = 'light';
    this.viewMode = 'guided';
    this.activeLesson = 0;
    this.lessonsDone = new Set();
    this.lessonsVisible = true;
    this.showcase = null;
    this.snapshot = null;
    this.plan = null;
    this.commitIdx = 0;
    this.isPlaying = false;
    this._playTimer = null;

    this._cacheDom();
    this.viewport = new City3DViewport(this.el.viewportHost, {
      onHover: (building, x, y) => this._showTooltip(building, x, y),
      onHoverMove: (x, y) => this._moveTooltip(x, y),
      onSelect: (building) => this._renderInspector(building),
      onAutoOrbitChange: (on) => this.el.btnCamOrbit.classList.toggle('is-active', on),
    });

    this._bindEvents();
    this.setLanguage('es');
    this.setView('guided');
    this._selectLesson(0);
    this._bootstrap();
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
      showcaseSelect: id('showcase-select'),
      btnLang: id('btn-lang'),
      btnTheme: id('btn-theme'),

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

  setView(mode) {
    this.viewMode = mode === 'lab' ? 'lab' : 'guided';
    document.body.setAttribute('data-view', this.viewMode);
    this.el.btnViewGuided.classList.toggle('is-active', this.viewMode === 'guided');
    this.el.btnViewLab.classList.toggle('is-active', this.viewMode === 'lab');
    this.viewport.resize();
  }

  _selectLesson(idx) {
    this.activeLesson = Math.max(0, Math.min(3, idx));
    const n = this.activeLesson + 1;
    this.el.lessonTitle.textContent = this.i18n.t(`l${n}Title`);
    this.el.lessonDesc.textContent = this.i18n.t(`l${n}Body`);
    this.el.btnLessonTry.textContent = this.i18n.t(`l${n}Action`);
    document.querySelectorAll('.lesson-tab').forEach((tab) => {
      const ti = Number(tab.dataset.lesson);
      tab.classList.toggle('is-active', ti === this.activeLesson);
      tab.classList.toggle('is-done', this.lessonsDone.has(ti));
    });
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
      if (this.showcase?.repos?.[raw]) {
        this.loadSnapshot(this.showcase.repos[raw]);
        return;
      }
      await this._loadRemote(raw);
    });

    this.el.showcaseSelect.addEventListener('change', () => {
      const slug = this.el.showcaseSelect.value;
      if (this.showcase?.repos?.[slug]) {
        this.el.repoInput.value = slug;
        this.loadSnapshot(this.showcase.repos[slug]);
      }
    });

    this.el.btnLang.addEventListener('click', () => this.setLanguage(this.i18n.lang === 'es' ? 'en' : 'es'));
    this.el.btnTheme.addEventListener('click', () => this.setTheme(this.theme === 'light' ? 'dark' : 'light'));

    this.el.colorModeSelect.addEventListener('change', () => {
      this.viewport.setColorMode(this.el.colorModeSelect.value);
      this._renderVisualLegend();
    });
    this.el.btnCamIso.addEventListener('click', () => this.viewport.setCameraPreset('iso'));
    this.el.btnCamTop.addEventListener('click', () => this.viewport.setCameraPreset('top'));
    this.el.btnCamStreet.addEventListener('click', () => this.viewport.setCameraPreset('street'));
    this.el.btnCamOrbit.addEventListener('click', () => {
      this.viewport.setCameraPreset(this.viewport.autoOrbit ? 'iso' : 'orbit');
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
      const first = this.showcase.repos['Andres-DLT/carreteras-neuronales']
        ? 'Andres-DLT/carreteras-neuronales'
        : slugs[0];
      this.el.showcaseSelect.value = first;
      this.el.repoInput.value = first;
      this.loadSnapshot(this.showcase.repos[first]);
    } catch (err) {
      this.el.mStatus.textContent = `Error: ${err.message}`;
    }
  }

  async _loadRemote(raw) {
    this.stopTimeline();
    this.el.btnLoadRepo.disabled = true;
    try {
      const snap = await fetchGitHubRepo(raw, {
        token: this.el.tokenInput.value,
        onProgress: (msg) => {
          this.el.mStatus.textContent = msg;
        },
      });
      this.loadSnapshot(snap);
    } catch (err) {
      this.el.mStatus.textContent = err.message;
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
    this.el.mLoc.textContent = this.plan.totalLoc.toLocaleString('es-ES');
    this.el.mBridges.textContent = String(this.plan.bridges.length);
    this.el.mStatus.textContent = `${snapshot.id} (${snapshot.branch})`;

    this._renderBreakdown();
    this._renderDistrictsList();
    this._renderVisualLegend();
    this._renderInspector(null);
  }

  setCommitIndex(idx) {
    if (!this.snapshot) return;
    const commits = this.snapshot.commits || [];
    const clamped = Math.max(0, Math.min(idx, Math.max(0, commits.length - 1)));
    this.commitIdx = clamped;
    this.el.timelineSlider.value = String(clamped);
    this.viewport.applyCommitTimeline(clamped);

    const c = commits[clamped];
    if (c) {
      this.el.commitSha.textContent = `${clamped + 1}/${commits.length} · ${c.sha}`;
      this.el.commitMeta.textContent = `${c.date} · ${c.author} · ${c.files?.length || 0} archivos`;
      this.el.commitMsg.textContent = c.message;
    }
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
    if (!building) {
      this.el.tooltip.classList.add('hidden');
      return;
    }
    const lang = LANGUAGES[building.lang] || LANGUAGES.other;
    this.el.tooltip.innerHTML = `<strong>${escapeHtml(building.path)}</strong><br><span class="mono">${lang.label} · ~${building.loc} LOC · churn ${building.churn} · ${building.degree} puentes</span>`;
    this.el.tooltip.classList.remove('hidden');
    this._moveTooltip(x, y);
  }

  _moveTooltip(x, y) {
    this.el.tooltip.style.left = `${Math.min(x + 14, (this.el.viewportHost.clientWidth || 700) - 240)}px`;
    this.el.tooltip.style.top = `${Math.max(10, y - 14)}px`;
  }

  _renderInspector(building) {
    if (!building) {
      this.el.inspectorBody.innerHTML = `<p class="muted-note">${escapeHtml(this.i18n.t('inspectorEmpty'))}</p>`;
      return;
    }
    const lang = LANGUAGES[building.lang] || LANGUAGES.other;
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
        <div><span>Distrito</span><strong>${escapeHtml(building.district)}</strong></div>
        <div><span>Lenguaje</span><strong>${escapeHtml(lang.label)}</strong></div>
        <div><span>LOC (est.)</span><strong>${building.loc}</strong></div>
        <div><span>Churn</span><strong>${building.churn} commits</strong></div>
      </div>
      <div class="insp-section">
        <span class="field-caption">Importa (${building.imports.length})</span>
        <div class="dep-chips">${mkLinks(building.imports)}</div>
      </div>
      <div class="insp-section">
        <span class="field-caption">Importado por (${building.dependents.length})</span>
        <div class="dep-chips">${mkLinks(building.dependents)}</div>
      </div>
      <a class="btn btn-secondary" href="${ghUrl}" target="_blank" rel="noopener noreferrer" style="margin-top:8px;">${escapeHtml(this.i18n.t('openOnGithub'))}</a>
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
      li.innerHTML = `<i style="background:${this.theme === 'dark' ? lang.darkColor : lang.color}"></i>${lang.label} ${pct.toFixed(0)}%`;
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
      btn.innerHTML = `<span>${escapeHtml(d.name)}</span><span>${d.fileCount} arch · ${d.totalLoc} LOC</span>`;
      btn.addEventListener('click', () => {
        this.viewport.desiredTarget = { x: d.cx, y: 2.5, z: d.cz };
        this.viewport.desiredSpherical.radius = 38;
      });
      this.el.districtsList.appendChild(btn);
    });
  }

  _renderVisualLegend() {
    if (!this.el.cityLegend) return;
    const en = this.i18n.lang === 'en';
    const mode = this.el.colorModeSelect.value;

    if (mode === 'churn') {
      this.el.cityLegend.innerHTML = en
        ? `<span class="leg-item"><span>Stable</span><i class="leg-grad grad-churn"></i><span>Heavy churn (active work)</span></span><span class="leg-meta">Height = lines of code · Arch = import</span>`
        : `<span class="leg-item"><span>Estable</span><i class="leg-grad grad-churn"></i><span>Muy modificado (zona en obra)</span></span><span class="leg-meta">Altura = líneas de código · Arco = import</span>`;
      return;
    }
    if (mode === 'degree') {
      this.el.cityLegend.innerHTML = en
        ? `<span class="leg-item"><span>Isolated</span><i class="leg-grad grad-degree"></i><span>Highly connected (critical hub)</span></span><span class="leg-meta">Bridges = real code imports</span>`
        : `<span class="leg-item"><span>Aislado</span><i class="leg-grad grad-degree"></i><span>Muy conectado (crítico)</span></span><span class="leg-meta">Puentes = imports reales</span>`;
      return;
    }
    if (!this.plan) {
      this.el.cityLegend.innerHTML = en
        ? `<span class="leg-meta">Height = lines of code · Base = folder · Arch = import</span>`
        : `<span class="leg-meta">Altura = líneas de código · Base = carpeta · Arco = import</span>`;
      return;
    }
    const entries = Object.entries(this.plan.langTotals).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const chips = entries
      .map(([langId]) => {
        const lang = LANGUAGES[langId] || LANGUAGES.other;
        const c = this.theme === 'dark' ? lang.darkColor : lang.color;
        return `<span class="leg-item"><i class="leg-sw" style="background:${c}"></i><span>${lang.label}</span></span>`;
      })
      .join('');
    const meta = en
      ? 'Height = lines of code · Arch = import'
      : 'Altura = líneas de código · Arco = import';
    this.el.cityLegend.innerHTML = `${chips}<span class="leg-meta">${meta}</span>`;
  }

  setLanguage(lang) {
    this.i18n.setLang(lang);
    document.documentElement.lang = lang;
    this.el.btnLang.textContent = lang === 'es' ? 'ES / en' : 'es / EN';
    document.querySelectorAll('[data-i18n]').forEach((n) => {
      const k = n.getAttribute('data-i18n');
      if (k === 'themeDark' || k === 'themeLight') return;
      n.textContent = this.i18n.t(k);
    });
    this.el.btnTheme.textContent = this.theme === 'light' ? this.i18n.t('themeDark') : this.i18n.t('themeLight');
    this.el.btnToggleLessons.textContent = this.lessonsVisible
      ? this.i18n.t('btnHideLessons')
      : this.i18n.t('btnShowLessons');
    this.el.searchInput.placeholder = this.i18n.t('searchPlaceholder');
    this._selectLesson(this.activeLesson);
    this._renderVisualLegend();
    if (this.plan) {
      const sel = this.viewport.selectedPath ? this.plan.buildingByPath.get(this.viewport.selectedPath) : null;
      this._renderInspector(sel);
    }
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
