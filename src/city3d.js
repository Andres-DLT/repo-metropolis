/**
 * Motor 3D arquitectónico en Three.js (vendor/three.min.js) para Repo Metropolis:
 * - Distritos elevados con rótulos urbanos y avenidas limpias
 * - Rascacielos con texturas procedimentales de ventanas y coronas arquitectónicas por lenguaje
 * - Puentes parabólicos 3D de dependencias entre edificios
 * - Cámara orbital esférica suave (arrastrar, pan con clic derecho/Shift, rueda, fly-to)
 * - Iluminación arquitectónica Día / Noche + respaldo isométrico 2D si WebGL no está disponible
 */

import { LANGUAGES } from './github.js';
import { evaluateBuildingAtCommit } from './layout.js';

function createFacadeTexture(dark = false) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = dark ? '#38342e' : '#d8d2c6';
  ctx.fillRect(0, 0, c.width, c.height);

  // Bandas horizontales de pisos y ventanales arquitectónicos
  const rows = 16;
  const cols = 4;
  const rh = c.height / rows;
  const cw = c.width / cols;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const lit = ((r * 7 + col * 13) % 5) !== 0;
      ctx.fillStyle = dark
        ? lit
          ? 'rgba(240, 212, 152, 0.72)'
          : 'rgba(20, 19, 17, 0.72)'
        : lit
          ? 'rgba(255, 253, 248, 0.75)'
          : 'rgba(24, 22, 18, 0.24)';
      ctx.fillRect(col * cw + 5, r * rh + 4, cw - 10, rh - 7);
    }
  }
  const tex = new window.THREE.CanvasTexture(c);
  tex.wrapS = window.THREE.RepeatWrapping;
  tex.wrapT = window.THREE.RepeatWrapping;
  return tex;
}

function createLabelSprite(text, dark = false) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 96;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);

  ctx.font = '600 34px "IBM Plex Mono", monospace';
  const tw = Math.min(460, ctx.measureText(text).width + 36);
  const rx = (c.width - tw) / 2;

  ctx.fillStyle = dark ? 'rgba(23, 21, 18, 0.86)' : 'rgba(252, 251, 247, 0.90)';
  ctx.strokeStyle = dark ? 'rgba(236, 231, 220, 0.26)' : 'rgba(23, 21, 17, 0.22)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(rx, 18, tw, 58, 12);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = dark ? '#ece7dc' : '#171511';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text.slice(0, 24), c.width / 2, 48);

  const tex = new window.THREE.CanvasTexture(c);
  const mat = new window.THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new window.THREE.Sprite(mat);
  sprite.scale.set(9.5, 1.8, 1);
  return sprite;
}

function churnColor(norm, dark) {
  const t = Math.max(0, Math.min(1, norm));
  const c0 = dark ? [68, 76, 86] : [206, 200, 189];
  const c1 = dark ? [224, 109, 73] : [194, 69, 31];
  const r = Math.round(c0[0] + (c1[0] - c0[0]) * t);
  const g = Math.round(c0[1] + (c1[1] - c0[1]) * t);
  const b = Math.round(c0[2] + (c1[2] - c0[2]) * t);
  return (r << 16) | (g << 8) | b;
}

function degreeColor(norm, dark) {
  const t = Math.max(0, Math.min(1, norm));
  const c0 = dark ? [66, 70, 64] : [204, 198, 186];
  const c1 = dark ? [92, 152, 220] : [27, 77, 137];
  const r = Math.round(c0[0] + (c1[0] - c0[0]) * t);
  const g = Math.round(c0[1] + (c1[1] - c0[1]) * t);
  const b = Math.round(c0[2] + (c1[2] - c0[2]) * t);
  return (r << 16) | (g << 8) | b;
}

export class City3DViewport {
  constructor(container, callbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.plan = null;
    this.snapshot = null;
    this.colorMode = 'lang';
    this.showBridges = true;
    this.showLabels = true;
    this.autoOrbit = false;
    this.cameraPreset = 'iso';
    this.dark = false;
    this.selectedPath = null;
    this.hoveredPath = null;
    this.searchQuery = '';
    this.commitIdx = 0;

    // Estado de cámara esférica
    this.target = { x: 0, y: 2.5, z: 0 };
    this.desiredTarget = { x: 0, y: 2.5, z: 0 };
    this.spherical = { radius: 66, theta: Math.PI * 0.25, phi: 0.94 };
    this.desiredSpherical = { radius: 66, theta: Math.PI * 0.25, phi: 0.94 };

    this.isWebGL = false;
    this._meshMap = new Map();
    this._bridgeLines = [];
    this._labelSprites = [];
    this._pulseRings = [];
    this._raf = null;

    this._initRenderer();
    this._bindPointer();
    this._startLoop();
  }

  _prefersReducedMotion() {
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  }

  _initRenderer() {
    const THREE = window.THREE;
    try {
      if (!THREE) throw new Error('THREE no disponible');
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.canvas = this.renderer.domElement;
      this.canvas.style.width = '100%';
      this.canvas.style.height = '100%';
      this.canvas.style.display = 'block';
      this.container.innerHTML = '';
      this.container.appendChild(this.canvas);

      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 420);
      this.raycaster = new THREE.Raycaster();
      this.pointerNdc = new THREE.Vector2(-9, -9);

      // Luces arquitectónicas
      this.hemiLight = new THREE.HemisphereLight(0xfcfbf7, 0x8c8273, 0.85);
      this.scene.add(this.hemiLight);

      this.sunLight = new THREE.DirectionalLight(0xfff6e5, 0.95);
      this.sunLight.position.set(42, 68, 36);
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(1024, 1024);
      const d = 54;
      this.sunLight.shadow.camera.left = -d;
      this.sunLight.shadow.camera.right = d;
      this.sunLight.shadow.camera.top = d;
      this.sunLight.shadow.camera.bottom = -d;
      this.scene.add(this.sunLight);

      this.fillLight = new THREE.DirectionalLight(0x88b4e6, 0.35);
      this.fillLight.position.set(-40, 28, -32);
      this.scene.add(this.fillLight);

      this.cityGroup = new THREE.Group();
      this.scene.add(this.cityGroup);

      this.facadeLightTex = createFacadeTexture(false);
      this.facadeDarkTex = createFacadeTexture(true);

      this.isWebGL = true;
      this.applyTheme(this.dark);
    } catch {
      // Respaldo isométrico Canvas 2D si WebGL no está disponible
      this.isWebGL = false;
      this.canvas = document.createElement('canvas');
      this.canvas.style.width = '100%';
      this.canvas.style.height = '100%';
      this.canvas.style.display = 'block';
      this.container.innerHTML = '';
      this.container.appendChild(this.canvas);
    }

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = Math.max(240, this.container.clientWidth || 320);
    const h = Math.max(240, this.container.clientHeight || 360);
    if (this.isWebGL) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
    } else {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
  }

  applyTheme(dark) {
    this.dark = Boolean(dark);
    if (!this.isWebGL) return;
    const THREE = window.THREE;
    const bgHex = this.dark ? 0x141311 : 0xefeae0;
    this.scene.background = new THREE.Color(bgHex);
    this.scene.fog = new THREE.Fog(bgHex, 95, 220);
    this.hemiLight.color.setHex(this.dark ? 0xd9e2ec : 0xfcfbf7);
    this.hemiLight.groundColor.setHex(this.dark ? 0x26231e : 0x998f80);
    this.hemiLight.intensity = this.dark ? 0.65 : 0.9;
    this.sunLight.intensity = this.dark ? 0.8 : 0.98;
    if (this.plan) this.setCity(this.snapshot, this.plan, { keepCamera: true });
  }

  _bindPointer() {
    let dragging = false;
    let panMode = false;
    let downX = 0;
    let downY = 0;
    let lastX = 0;
    let lastY = 0;

    this.canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
    this.canvas.addEventListener('pointerdown', (ev) => {
      dragging = true;
      panMode = ev.button === 2 || ev.shiftKey;
      downX = lastX = ev.clientX;
      downY = lastY = ev.clientY;
      this.autoOrbit = false;
      this.callbacks.onAutoOrbitChange?.(false);
    });

    window.addEventListener('pointermove', (ev) => {
      const rect = this.canvas.getBoundingClientRect();
      if (this.isWebGL && rect.width > 0 && rect.height > 0) {
        this.pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
        this.pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      }

      if (!dragging) {
        if (
          ev.clientX >= rect.left &&
          ev.clientX <= rect.right &&
          ev.clientY >= rect.top &&
          ev.clientY <= rect.bottom
        ) {
          this._pickHover(ev.clientX - rect.left, ev.clientY - rect.top);
        }
        return;
      }

      const dx = ev.clientX - lastX;
      const dy = ev.clientY - lastY;
      lastX = ev.clientX;
      lastY = ev.clientY;

      if (panMode) {
        const panScale = this.desiredSpherical.radius * 0.0014;
        const cosT = Math.cos(this.desiredSpherical.theta);
        const sinT = Math.sin(this.desiredSpherical.theta);
        this.desiredTarget.x += (-dx * cosT - dy * sinT) * panScale;
        this.desiredTarget.z += (dx * sinT - dy * cosT) * panScale;
      } else {
        this.desiredSpherical.theta -= dx * 0.0065;
        this.desiredSpherical.phi = Math.max(0.18, Math.min(1.42, this.desiredSpherical.phi - dy * 0.0055));
      }
    });

    window.addEventListener('pointerup', (ev) => {
      if (!dragging) return;
      dragging = false;
      if (Math.hypot(ev.clientX - downX, ev.clientY - downY) < 6) {
        const rect = this.canvas.getBoundingClientRect();
        this._pickClick(ev.clientX - rect.left, ev.clientY - rect.top);
      }
    });

    this.canvas.addEventListener(
      'wheel',
      (ev) => {
        ev.preventDefault();
        const factor = ev.deltaY > 0 ? 1.09 : 0.92;
        this.desiredSpherical.radius = Math.max(16, Math.min(145, this.desiredSpherical.radius * factor));
      },
      { passive: false }
    );
  }

  _pickBuildingAt() {
    if (!this.isWebGL || !this._meshMap.size) return null;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const meshes = Array.from(this._meshMap.values())
      .filter((e) => e.group.visible)
      .map((e) => e.body);
    const hits = this.raycaster.intersectObjects(meshes, false);
    return hits.length ? hits[0].object.userData.path : null;
  }

  _pickHover(localX, localY) {
    const hit = this._pickBuildingAt();
    if (hit !== this.hoveredPath) {
      this.hoveredPath = hit;
      this.canvas.style.cursor = hit ? 'pointer' : 'grab';
      this.callbacks.onHover?.(hit ? this.plan.buildingByPath.get(hit) : null, localX, localY);
    } else if (hit) {
      this.callbacks.onHoverMove?.(localX, localY);
    }
  }

  _pickClick() {
    const hit = this._pickBuildingAt();
    if (hit) {
      this.selectBuilding(hit, true);
    }
  }

  setCameraPreset(mode) {
    this.cameraPreset = mode;
    this.autoOrbit = mode === 'orbit';
    this.callbacks.onAutoOrbitChange?.(this.autoOrbit);
    if (mode === 'iso' || mode === 'orbit') {
      this.desiredTarget = { x: 0, y: 2.5, z: 0 };
      this.desiredSpherical = { radius: 78, theta: Math.PI * 0.25, phi: 0.94 };
    } else if (mode === 'top') {
      this.desiredTarget = { x: 0, y: 0, z: 0 };
      this.desiredSpherical = { radius: 78, theta: 0, phi: 0.19 };
    } else if (mode === 'street') {
      this.desiredTarget = { x: 0, y: 4.5, z: 0 };
      this.desiredSpherical = { radius: 34, theta: Math.PI * 0.18, phi: 1.32 };
    }
  }

  refreshDistrictLabels() {
    if (!this.isWebGL || !this._labelSprites.length) return;
    const fmt = this.callbacks.formatDistrictName || ((n) => n);
    for (const sprite of this._labelSprites) {
      const raw = sprite.userData?.rawName;
      if (!raw) continue;
      const next = createLabelSprite(fmt(raw), this.dark);
      if (sprite.material.map) sprite.material.map.dispose();
      sprite.material.map = next.material.map;
      sprite.material.needsUpdate = true;
      next.material.dispose();
    }
  }

  selectBuilding(filePath, fly = true) {
    this.selectedPath = filePath;
    const b = this.plan?.buildingByPath.get(filePath) || null;
    if (b && fly) {
      this.desiredTarget = { x: b.cx, y: Math.max(2, b.height * 0.45), z: b.cz };
      this.desiredSpherical.radius = Math.min(this.desiredSpherical.radius, 34);
    }
    this._refreshHighlights();
    this.callbacks.onSelect?.(b);
  }

  setCity(snapshot, plan, { keepCamera = false } = {}) {
    this.snapshot = snapshot;
    this.plan = plan;
    this.commitIdx = Math.max(0, (snapshot.commits?.length || 1) - 1);
    if (!keepCamera) {
      this.selectedPath = null;
      this.setCameraPreset('iso');
    }
    if (!this.isWebGL) return;

    const THREE = window.THREE;
    while (this.cityGroup.children.length) {
      const ch = this.cityGroup.children.pop();
      ch.traverse?.((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
          else o.material.dispose();
        }
      });
    }
    this._meshMap.clear();
    this._bridgeLines = [];
    this._labelSprites = [];
    this._pulseRings = [];

    // Plataforma base arquitectónica de la ciudad
    const baseSize = plan.citySize + 8;
    const baseGeo = new THREE.BoxGeometry(baseSize, 1.2, baseSize);
    const baseMat = new THREE.MeshStandardMaterial({
      color: this.dark ? 0x1d1b18 : 0xe3dccf,
      roughness: 0.92,
      metalness: 0.05,
    });
    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    baseMesh.position.y = -0.6;
    baseMesh.receiveShadow = true;
    this.cityGroup.add(baseMesh);

    // Distritos (pedestales elevados + etiquetas)
    const fmtDistrict = this.callbacks.formatDistrictName || ((n) => n);
    for (const dist of plan.districts) {
      const plinthGeo = new THREE.BoxGeometry(dist.w, 0.42, dist.d);
      const plinthMat = new THREE.MeshStandardMaterial({
        color: this.dark ? 0x292622 : 0xf7f4ec,
        roughness: 0.88,
        metalness: 0.04,
      });
      const plinth = new THREE.Mesh(plinthGeo, plinthMat);
      plinth.position.set(dist.cx, 0.21, dist.cz);
      plinth.receiveShadow = true;
      this.cityGroup.add(plinth);

      // Borde sutil del distrito
      const edges = new THREE.EdgesGeometry(plinthGeo);
      const lineMat = new THREE.LineBasicMaterial({
        color: this.dark ? 0x4b463d : 0xc5bdb0,
      });
      const outline = new THREE.LineSegments(edges, lineMat);
      outline.position.copy(plinth.position);
      this.cityGroup.add(outline);

      if (dist.w > 4.5 && dist.d > 4.5) {
        const sprite = createLabelSprite(fmtDistrict(dist.name), this.dark);
        sprite.userData = { rawName: dist.name };
        sprite.position.set(dist.cx, 0.85, dist.z + 1.0);
        sprite.visible = this.showLabels;
        this.cityGroup.add(sprite);
        this._labelSprites.push(sprite);
      }
    }

    // Edificios (rascacielos con coronas por lenguaje)
    const facadeTex = this.dark ? this.facadeDarkTex : this.facadeLightTex;
    for (const b of plan.buildings) {
      const group = new THREE.Group();
      group.position.set(b.cx, 0.42, b.cz);

      const hex = this._resolveBuildingColor(b);
      const bodyGeo = new THREE.BoxGeometry(b.w, b.height, b.d);
      bodyGeo.translate(0, b.height / 2, 0);
      const bodyMat = new THREE.MeshStandardMaterial({
        color: hex,
        map: facadeTex,
        roughness: 0.55,
        metalness: 0.14,
      });
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      body.castShadow = true;
      body.receiveShadow = true;
      body.userData = { path: b.path };
      group.add(body);

      // Detalle arquitectónico en la azotea según lenguaje
      const roofStyle = LANGUAGES[b.lang]?.roof || 'flat';
      if (roofStyle === 'stepped' && b.height > 4) {
        const capGeo = new THREE.BoxGeometry(b.w * 0.65, Math.min(1.4, b.height * 0.14), b.d * 0.65);
        capGeo.translate(0, b.height + Math.min(0.7, b.height * 0.07), 0);
        const cap = new THREE.Mesh(capGeo, bodyMat);
        cap.castShadow = true;
        group.add(cap);
      } else if (roofStyle === 'spire' && b.height > 4) {
        const spireGeo = new THREE.ConeGeometry(Math.min(b.w, b.d) * 0.34, Math.min(2.4, b.height * 0.22), 4);
        spireGeo.translate(0, b.height + Math.min(1.2, b.height * 0.11), 0);
        const spire = new THREE.Mesh(spireGeo, bodyMat);
        group.add(spire);
      } else if (roofStyle === 'pavilion' && b.height > 3.5) {
        const pavGeo = new THREE.BoxGeometry(b.w * 0.82, 0.45, b.d * 0.82);
        pavGeo.translate(0, b.height + 0.22, 0);
        const pav = new THREE.Mesh(pavGeo, bodyMat);
        group.add(pav);
      }

      // Anillo de pulso para commits que modifican el edificio
      const ringGeo = new THREE.RingGeometry(Math.max(b.w, b.d) * 0.55, Math.max(b.w, b.d) * 0.72, 24);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xe06d49,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.y = 0.08;
      ring.visible = false;
      group.add(ring);

      this.cityGroup.add(group);
      this._meshMap.set(b.path, { group, body, material: bodyMat, ring, building: b });
      this._pulseRings.push(ring);
    }

    // Puentes parabólicos 3D de dependencias (imports)
    for (const br of plan.bridges) {
      const start = new THREE.Vector3(br.a.cx, 0.42 + br.a.height * 0.86, br.a.cz);
      const end = new THREE.Vector3(br.b.cx, 0.42 + br.b.height * 0.86, br.b.cz);
      const dist = start.distanceTo(end);
      const mid = new THREE.Vector3(
        (start.x + end.x) / 2,
        Math.max(start.y, end.y) + Math.min(11, 2.2 + dist * 0.22),
        (start.z + end.z) / 2
      );
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const pts = curve.getPoints(20);
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: this.dark ? 0x5c98dc : 0x1b4d89,
        transparent: true,
        opacity: 0.42,
      });
      const line = new THREE.Line(geo, mat);
      line.visible = this.showBridges;
      line.userData = { from: br.from, to: br.to };
      this.cityGroup.add(line);
      this._bridgeLines.push(line);
    }

    this.applyCommitTimeline(this.commitIdx);
  }

  _resolveBuildingColor(b) {
    if (this.colorMode === 'churn') return churnColor(b.churnNorm, this.dark);
    if (this.colorMode === 'degree') return degreeColor(b.degreeNorm, this.dark);
    const lang = LANGUAGES[b.lang] || LANGUAGES.other;
    return parseInt((this.dark ? lang.darkColor : lang.color).slice(1), 16);
  }

  setColorMode(mode) {
    this.colorMode = mode;
    this._refreshHighlights();
  }

  setShowBridges(flag) {
    this.showBridges = flag;
    this._refreshHighlights();
  }

  setShowLabels(flag) {
    this.showLabels = flag;
    for (const s of this._labelSprites) s.visible = flag;
  }

  setSearchQuery(q) {
    this.searchQuery = String(q || '').trim().toLowerCase();
    this._refreshHighlights();
  }

  applyCommitTimeline(commitIdx) {
    this.commitIdx = commitIdx;
    if (!this.plan || !this.snapshot) return;
    const commits = this.snapshot.commits || [];

    for (const [filePath, entry] of this._meshMap.entries()) {
      const state = evaluateBuildingAtCommit(entry.building, commits, commitIdx);
      entry.group.visible = state.visible;
      entry.group.scale.y = Math.max(0.05, state.heightScale);
      entry.ring.visible = state.visible && state.touchedNow;
      entry.touchedNow = state.touchedNow;
    }
    this._refreshHighlights();
  }

  _refreshHighlights() {
    if (!this.isWebGL || !this.plan) return;
    const sel = this.selectedPath;
    const selBuilding = sel ? this.plan.buildingByPath.get(sel) : null;
    const connected = new Set();
    if (selBuilding) {
      connected.add(sel);
      selBuilding.imports.forEach((p) => connected.add(p));
      selBuilding.dependents.forEach((p) => connected.add(p));
    }

    for (const [filePath, entry] of this._meshMap.entries()) {
      const baseHex = this._resolveBuildingColor(entry.building);
      entry.material.color.setHex(baseHex);

      const matchesSearch = !this.searchQuery || filePath.toLowerCase().includes(this.searchQuery);
      const isSelected = filePath === sel;
      const isConn = connected.has(filePath);

      if (isSelected) {
        entry.material.emissive.setHex(0xc2451f);
        entry.material.emissiveIntensity = 0.48;
      } else if (entry.touchedNow) {
        entry.material.emissive.setHex(0xd89b3c);
        entry.material.emissiveIntensity = 0.28;
      } else if (sel && isConn) {
        entry.material.emissive.setHex(0x1b4d89);
        entry.material.emissiveIntensity = 0.25;
      } else if (this.searchQuery && matchesSearch) {
        entry.material.emissive.setHex(0x1b4d89);
        entry.material.emissiveIntensity = 0.35;
      } else {
        entry.material.emissive.setHex(0x000000);
        entry.material.emissiveIntensity = 0;
      }

      entry.material.transparent = Boolean((this.searchQuery && !matchesSearch) || (sel && !isConn));
      entry.material.opacity = entry.material.transparent ? 0.32 : 1.0;
    }

    for (const line of this._bridgeLines) {
      const fromVis = this._meshMap.get(line.userData.from)?.group.visible ?? false;
      const toVis = this._meshMap.get(line.userData.to)?.group.visible ?? false;
      const touchesSel = !sel || line.userData.from === sel || line.userData.to === sel;
      line.visible = this.showBridges && fromVis && toVis && (touchesSel || !sel);
      line.material.opacity = sel && touchesSel ? 0.92 : 0.34;
      line.material.color.setHex(
        sel && line.userData.from === sel
          ? 0xe06d49
          : sel && line.userData.to === sel
            ? 0x49b3a9
            : this.dark
              ? 0x5c98dc
              : 0x1b4d89
      );
    }
  }

  _drawFallback2D() {
    if (!this.plan) return;
    const ctx = this.canvas.getContext('2d');
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.fillStyle = this.dark ? '#141311' : '#efeae0';
    ctx.fillRect(0, 0, W, H);

    const scale = Math.min(W, H) / (this.plan.citySize * 1.45);
    const ox = W / 2;
    const oy = H * 0.56;
    const proj = (x, y, z) => ({
      sx: ox + (x - z) * 0.78 * scale,
      sy: oy + (x + z) * 0.42 * scale - y * scale,
    });

    const sorted = [...this.plan.buildings].sort((a, b) => a.cx + a.cz - (b.cx + b.cz));
    for (const b of sorted) {
      const hex = `#${this._resolveBuildingColor(b).toString(16).padStart(6, '0')}`;
      const p0 = proj(b.cx, 0, b.cz);
      const p1 = proj(b.cx, b.height, b.cz);
      ctx.fillStyle = hex;
      const rw = Math.max(4, b.w * scale * 0.8);
      ctx.fillRect(p1.sx - rw / 2, p1.sy, rw, p0.sy - p1.sy);
    }
  }

  _startLoop() {
    const tick = (t) => {
      const reduced = this._prefersReducedMotion();
      if (this.autoOrbit && !reduced) {
        this.desiredSpherical.theta += 0.0028;
      }
      // Amortiguación suave de cámara (instantánea si prefers-reduced-motion)
      const lerp = reduced ? 1 : 0.1;
      this.target.x += (this.desiredTarget.x - this.target.x) * lerp;
      this.target.y += (this.desiredTarget.y - this.target.y) * lerp;
      this.target.z += (this.desiredTarget.z - this.target.z) * lerp;
      this.spherical.radius += (this.desiredSpherical.radius - this.spherical.radius) * lerp;
      this.spherical.theta += (this.desiredSpherical.theta - this.spherical.theta) * lerp;
      this.spherical.phi += (this.desiredSpherical.phi - this.spherical.phi) * lerp;

      if (this.isWebGL) {
        const { radius, theta, phi } = this.spherical;
        const sinPhi = Math.sin(phi);
        this.camera.position.set(
          this.target.x + radius * sinPhi * Math.sin(theta),
          this.target.y + radius * Math.cos(phi),
          this.target.z + radius * sinPhi * Math.cos(theta)
        );
        this.camera.lookAt(this.target.x, this.target.y, this.target.z);

        const pulse = reduced ? 1 : 1 + 0.14 * Math.sin(t * 0.006);
        for (const ring of this._pulseRings) {
          if (ring.visible) ring.scale.set(pulse, pulse, 1);
        }
        this.renderer.render(this.scene, this.camera);
      } else {
        this._drawFallback2D();
      }
      this._raf = requestAnimationFrame(tick);
    };
    this._raf = requestAnimationFrame(tick);
  }
}
