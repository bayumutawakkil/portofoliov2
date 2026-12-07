import {
  BoxGeometry,
  CanvasTexture,
  DirectionalLight,
  Euler,
  Group,
  HemisphereLight,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
  TextureLoader,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
  type Texture,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { EnrichedWorkProject } from '../data/project-enrichment';

/*
 * Interactive 3D hardcover book shelf with:
 * - Articulated book rig (hinged front cover + 5 flippable interior spreads)
 * - Live website screenshot / Microlink / procedural fallback textures
 * - Spatial origin-to-detail transition (matrixWorld.decompose -> lerp/slerp)
 * - Delayed Detail Panel reveal once the book settles (>= 78% flight progress)
 * - Bounded OrbitControls + horizontal page drag-to-turn + Prev/Next + Arrow keys
 */

const SPINE_BY_ACCENT: Record<string, string> = {
  blue: '#1E2430',
  cyan: '#1B282C',
  violet: '#231F2E',
};

const ACCENT_HEX: Record<string, string> = {
  blue: '#F59E0B',
  cyan: '#FBBF24',
  violet: '#D98E04',
};

const PAGE_COLOR = '#EFE6D2';
const PAGE_FACE_BG = '#F6F0E4';
const BOOK_W = 0.72;
const BOOK_H = 1.0;
const BOOK_D = 0.13;
const COVER_THICK = 0.016;
const PAGE_W = BOOK_W - 0.036;
const PAGE_H = BOOK_H - 0.044;
const CAMERA_Z = 3.2;
const FOV = 32;
const TEX_W = 512;
const TEX_H = 710;
const DAMPING = 9;
const SPREAD_COUNT = 5;

type TransitionState = 'shelf' | 'entering' | 'inspecting' | 'exiting';

interface Pair {
  card: HTMLElement;
  visual: HTMLElement;
  index: number;
  slug: string;
  coverImage: string;
}

interface BookShelfPose {
  x: number;
  y: number;
  z: number;
  rotX: number;
  rotY: number;
  scale: number;
  opacity: number;
}

interface PageLeaf {
  pivot: Group;
  mesh: Mesh;
  frontMat: MeshStandardMaterial;
  backMat: MeshStandardMaterial;
  texture: CanvasTexture;
  curAngle: number;
  tgtAngle: number;
}

interface Book {
  card: HTMLElement;
  visual: HTMLElement;
  index: number;
  slug: string;
  meta: EnrichedWorkProject | undefined;
  group: Group;
  hitMesh: Mesh;
  frontCoverPivot: Group;
  frontCoverMesh: Mesh;
  backCoverMesh: Mesh;
  spineMesh: Mesh;
  pageBlockMesh: Mesh;
  halo: Mesh;
  haloMat: MeshBasicMaterial;
  frontMat: MeshStandardMaterial;
  clothMat: MeshStandardMaterial;
  pagesMat: MeshStandardMaterial;
  leaves: PageLeaf[];
  screenshotImage: HTMLImageElement | null;
  curCoverAngle: number;
  tgtCoverAngle: number;
  seed: number;
  cur: BookShelfPose;
  tgt: BookShelfPose;
  disposables: Material[];
  textures: Texture[];
  geometries: BoxGeometry[];
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

function wrapWords(g: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (g.measureText(test).width <= maxW || !line) {
      line = test;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function makePaperBumpTexture(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    const img = g.createImageData(size, size);
    const data = img.data;
    for (let i = 0; i < data.length; i += 4) {
      const n = 120 + Math.floor(Math.random() * 28);
      data[i] = n;
      data[i + 1] = n;
      data[i + 2] = n;
      data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }
  const tex = new CanvasTexture(canvas);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.repeat.set(3, 4);
  return tex;
}

function makeFallbackCoverTexture(
  title: string,
  category: string,
  accent: string,
  display: string,
): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = TEX_W;
  canvas.height = TEX_H;
  const g = canvas.getContext('2d');
  if (g) {
    const amber = ACCENT_HEX[accent] ?? '#F59E0B';
    const bgGrad = g.createLinearGradient(0, 0, TEX_W, TEX_H);
    bgGrad.addColorStop(0, '#1C1A17');
    bgGrad.addColorStop(1, '#121110');
    g.fillStyle = bgGrad;
    g.fillRect(0, 0, TEX_W, TEX_H);

    g.strokeStyle = 'rgba(245, 242, 235, 0.14)';
    g.lineWidth = 2;
    g.strokeRect(28, 36, TEX_W - 56, TEX_H - 72);

    g.fillStyle = amber;
    g.globalAlpha = 0.85;
    [52, 70, 88].forEach((cx) => {
      g.beginPath();
      g.arc(cx, 62, 4, 0, Math.PI * 2);
      g.fill();
    });
    g.globalAlpha = 1;

    g.strokeStyle = 'rgba(245, 158, 11, 0.08)';
    g.lineWidth = 1;
    for (let y = 120; y < TEX_H - 120; y += 48) {
      g.beginPath();
      g.moveTo(44, y);
      g.lineTo(TEX_W - 44, y);
      g.stroke();
    }

    const sheen = g.createLinearGradient(0, 0, TEX_W, 0);
    sheen.addColorStop(0, 'rgba(0,0,0,0.38)');
    sheen.addColorStop(0.06, 'rgba(255,255,255,0.08)');
    sheen.addColorStop(0.5, 'rgba(255,255,255,0)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.28)');
    g.fillStyle = sheen;
    g.fillRect(0, 0, TEX_W, TEX_H);

    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillStyle = '#F5F2EB';
    const maxW = TEX_W - 104;
    let fitted = { size: 28, lines: [title] as string[] };
    for (let size = 48; size >= 24; size -= 2) {
      g.font = `600 ${size}px ${display}`;
      const lines = wrapWords(g, title, maxW);
      if (lines.length * size * 1.12 <= 200 || size === 24) {
        fitted = { size, lines };
        break;
      }
    }
    g.font = `600 ${fitted.size}px ${display}`;
    const lineH = fitted.size * 1.12;
    const startY = TEX_H * 0.46 - ((fitted.lines.length - 1) * lineH) / 2;
    fitted.lines.forEach((line, i) => g.fillText(line, 52, startY + i * lineH));

    g.fillStyle = amber;
    g.font = `500 14px ${display}`;
    g.fillText(category.toUpperCase(), 52, TEX_H - 86);
  }

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  return texture;
}

function drawSpreadBase(g: CanvasRenderingContext2D, pageNum: number, heading: string, display: string) {
  g.fillStyle = PAGE_FACE_BG;
  g.fillRect(0, 0, TEX_W, TEX_H);

  // Subtle spine shadow on the left edge
  const gutter = g.createLinearGradient(0, 0, 48, 0);
  gutter.addColorStop(0, 'rgba(28, 26, 23, 0.14)');
  gutter.addColorStop(1, 'rgba(28, 26, 23, 0)');
  g.fillStyle = gutter;
  g.fillRect(0, 0, 48, TEX_H);

  // Editorial border rule
  g.strokeStyle = 'rgba(28, 26, 23, 0.12)';
  g.lineWidth = 1.5;
  g.strokeRect(32, 32, TEX_W - 64, TEX_H - 64);

  // Header
  g.textAlign = 'left';
  g.textBaseline = 'top';
  g.fillStyle = '#B06F00';
  g.font = `600 13px ${display}`;
  g.fillText(heading, 52, 54);

  // Page number footer
  g.fillStyle = 'rgba(28, 26, 23, 0.5)';
  g.font = `500 12px ${display}`;
  g.fillText(`0${pageNum} / 0${SPREAD_COUNT}`, 52, TEX_H - 64);
}

/**
 * Renders one of the 5 interior spreads onto a canvas texture.
 */
function renderSpreadCanvas(
  canvas: HTMLCanvasElement,
  spreadIndex: number,
  meta: EnrichedWorkProject | undefined,
  fallbackTitle: string,
  fallbackCat: string,
  display: string,
  screenshotImg: HTMLImageElement | null,
) {
  canvas.width = TEX_W;
  canvas.height = TEX_H;
  const g = canvas.getContext('2d');
  if (!g) return;

  const title = meta?.title ?? fallbackTitle;
  const category = meta?.category ?? fallbackCat;
  const year = meta?.year ?? '2026';
  const summary = meta?.summary ?? '';
  const problem = meta?.problem ?? summary;
  const features = meta?.features?.length ? meta.features : meta?.stack ?? [];
  const role = meta?.role ?? 'Design & Engineering';
  const stack = meta?.stack ?? [];
  const status = meta?.status ?? 'CASE STUDY';

  if (spreadIndex === 0) {
    // Page 1: Title Page
    drawSpreadBase(g, 1, `${category.toUpperCase()} · ${year}`, display);
    g.fillStyle = '#1C1A17';
    g.textBaseline = 'top';
    let fitted = { size: 32, lines: [title] as string[] };
    for (let size = 46; size >= 24; size -= 2) {
      g.font = `700 ${size}px ${display}`;
      const lines = wrapWords(g, title, TEX_W - 104);
      if (lines.length * size * 1.1 <= 180 || size === 24) {
        fitted = { size, lines };
        break;
      }
    }
    g.font = `700 ${fitted.size}px ${display}`;
    fitted.lines.forEach((line, i) => g.fillText(line, 52, 140 + i * fitted.size * 1.12));

    // Amber rule
    g.fillStyle = '#D98E04';
    g.fillRect(52, 340, 64, 3);

    // One-line summary
    g.fillStyle = '#4A443B';
    g.font = `400 18px ${display}`;
    const sumLines = wrapWords(g, summary, TEX_W - 104).slice(0, 6);
    sumLines.forEach((line, i) => g.fillText(line, 52, 370 + i * 28));
  } else if (spreadIndex === 1) {
    // Page 2: The Problem
    drawSpreadBase(g, 2, '02 / THE PROBLEM', display);
    g.fillStyle = '#1C1A17';
    g.font = `600 28px ${display}`;
    g.fillText('Context & Problem', 52, 110);

    g.fillStyle = '#3E3931';
    g.font = `400 19px ${display}`;
    const lines = wrapWords(g, problem, TEX_W - 104).slice(0, 11);
    lines.forEach((line, i) => g.fillText(line, 52, 174 + i * 32));
  } else if (spreadIndex === 2) {
    // Page 3: Visual Plate
    drawSpreadBase(g, 3, '03 / VISUAL PLATE', display);
    const frameX = 52;
    const frameY = 104;
    const frameW = TEX_W - 104;
    const frameH = 440;

    g.fillStyle = '#1C1A17';
    g.fillRect(frameX, frameY, frameW, frameH);

    if (screenshotImg && screenshotImg.naturalWidth > 0) {
      const imgAspect = screenshotImg.naturalWidth / screenshotImg.naturalHeight;
      const boxAspect = frameW / frameH;
      let drawW = frameW;
      let drawH = frameH;
      let dx = frameX;
      let dy = frameY;
      if (imgAspect > boxAspect) {
        drawH = frameW / imgAspect;
        dy = frameY + (frameH - drawH) / 2;
      } else {
        drawW = frameH * imgAspect;
        dx = frameX + (frameW - drawW) / 2;
      }
      g.drawImage(screenshotImg, dx, dy, drawW, drawH);
    } else {
      // Clean architectural plate fallback
      g.strokeStyle = 'rgba(245, 158, 11, 0.35)';
      g.lineWidth = 1.5;
      g.strokeRect(frameX + 24, frameY + 24, frameW - 48, frameH - 48);
      g.fillStyle = '#F59E0B';
      g.font = `600 15px ${display}`;
      g.fillText('SYSTEM ARCHITECTURE PLATE', frameX + 44, frameY + 60);
      g.fillStyle = '#F5F2EB';
      g.font = `500 22px ${display}`;
      const plateLines = wrapWords(g, title, frameW - 88);
      plateLines.forEach((l, i) => g.fillText(l, frameX + 44, frameY + 115 + i * 30));
    }

    g.fillStyle = '#575046';
    g.font = `500 14px ${display}`;
    g.fillText(`FIG. 01 — ${title} Interface & System View`, 52, frameY + frameH + 26);
  } else if (spreadIndex === 3) {
    // Page 4: Engineering Highlights (2-column bullet summary)
    drawSpreadBase(g, 4, '04 / ENGINEERING HIGHLIGHTS', display);
    g.fillStyle = '#1C1A17';
    g.font = `600 26px ${display}`;
    g.fillText('Key Features', 52, 108);

    const colW = (TEX_W - 124) / 2;
    const items = features.slice(0, 6);
    items.forEach((item, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 52 + col * (colW + 20);
      const y = 172 + row * 145;

      g.fillStyle = '#D98E04';
      g.font = `700 14px ${display}`;
      g.fillText(`0${idx + 1}`, x, y);

      g.fillStyle = '#2B2722';
      g.font = `500 16px ${display}`;
      const lines = wrapWords(g, item, colW).slice(0, 4);
      lines.forEach((l, li) => g.fillText(l, x, y + 26 + li * 23));
    });
  } else {
    // Page 5: Colophon
    drawSpreadBase(g, 5, '05 / COLOPHON', display);
    g.fillStyle = '#1C1A17';
    g.font = `600 26px ${display}`;
    g.fillText('Project Metadata', 52, 108);

    const drawMetaRow = (label: string, value: string, y: number) => {
      g.fillStyle = '#8C6214';
      g.font = `600 12px ${display}`;
      g.fillText(label, 52, y);
      g.fillStyle = '#1C1A17';
      g.font = `500 18px ${display}`;
      const lines = wrapWords(g, value, TEX_W - 104).slice(0, 3);
      lines.forEach((l, i) => g.fillText(l, 52, y + 22 + i * 26));
    };

    drawMetaRow('ROLE', role, 174);
    drawMetaRow('STATUS', `${status} · ${year}`, 284);
    drawMetaRow('TECH STACK', stack.length ? stack.join(' · ') : 'Web Systems', 394);
  }
}

function makeHaloTexture(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const g = canvas.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(0,0,0,0.48)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.16)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  }
  return new CanvasTexture(canvas);
}

/**
 * Mounts one unified WebGL canvas over the works stage and renders articulated
 * 3D books with screenshot covers, page flipping, and spatial origin-to-detail transitions.
 */
export function initWorkBooks3D(stage: HTMLElement): () => void {
  const cards = Array.from(stage.querySelectorAll<HTMLElement>('[data-gallery-card]'));
  const pairs: Pair[] = cards
    .map((card) => ({
      card,
      visual: card.querySelector<HTMLElement>('.project-visual'),
      index: Number(card.dataset.index ?? 0),
      slug: card.dataset.projectSlug ?? '',
      coverImage: card.dataset.coverImage ?? '',
    }))
    .filter((p): p is Pair => p.visual !== null);
  if (!pairs.length) return () => {};

  const workSection = stage.closest<HTMLElement>('#work');
  const detailPanel = workSection?.querySelector<HTMLElement>('[data-work-detail-panel]') ?? null;
  const projectsJsonEl = stage.querySelector<HTMLScriptElement>('[data-works-projects]');
  let projectsMeta: EnrichedWorkProject[] = [];
  if (projectsJsonEl?.textContent) {
    try {
      projectsMeta = JSON.parse(projectsJsonEl.textContent) as EnrichedWorkProject[];
    } catch {
      projectsMeta = [];
    }
  }

  const canvas = document.createElement('canvas');
  canvas.className = 'works-book-canvas';
  canvas.setAttribute('aria-hidden', 'true');

  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
  } catch {
    return () => {};
  }

  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy?.() || 4);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarse ? 1.35 : 1.75));
  renderer.setClearColor(0x000000, 0);
  stage.appendChild(canvas);

  const scene = new Scene();
  scene.add(new HemisphereLight(0xfff6e5, 0x26221e, 1.35));
  const keyLight = new DirectionalLight(0xfff8ed, 1.65);
  keyLight.position.set(-2.0, 2.8, 4.2);
  scene.add(keyLight);
  const rimLight = new DirectionalLight(0xf59e0b, 0.55);
  rimLight.position.set(2.8, -1.2, -2.2);
  scene.add(rimLight);

  const camera = new PerspectiveCamera(FOV, 1, 0.1, 30);
  camera.position.set(0, 0, CAMERA_Z);

  const controls = new OrbitControls(camera, canvas);
  controls.enabled = false;
  controls.enablePan = false;
  controls.enableZoom = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minPolarAngle = Math.PI * 0.28;
  controls.maxPolarAngle = Math.PI * 0.72;
  controls.minAzimuthAngle = -Math.PI * 0.45;
  controls.maxAzimuthAngle = Math.PI * 0.45;

  const raycaster = new Raycaster();
  const pointerNdc = new Vector2();
  const textureLoader = new TextureLoader();
  textureLoader.setCrossOrigin('anonymous');
  const paperBumpTex = makePaperBumpTexture();
  const haloTex = makeHaloTexture();
  const haloGeo = new PlaneGeometry(0.98, 1.08);

  let displayFont = 'sans-serif';
  let books: Book[] = [];
  let disposed = false;
  let contextLost = false;
  let inView = true;
  let running = false;
  let rafId = 0;
  let last = 0;
  let time = 0;
  let lastW = 0;
  let lastH = 0;
  let hoverIndex = -1;
  let hoverPx = 0;
  let hoverPy = 0;
  let focusIndex = -1;
  let inspectedIndex = -1;
  let transitionState: TransitionState = 'shelf';
  let flightProgress = 0;
  let panelRevealed = false;
  let bookOpen = false;
  let currentSpread = 0; // 0..4
  let draggingPage = false;
  let pageDragStartX = 0;
  let pageDragDelta = 0;

  const flightStartPos = new Vector3();
  const flightStartQuat = new Quaternion();
  const flightStartScale = new Vector3(1, 1, 1);
  const inspectTargetPos = new Vector3();
  const inspectTargetQuat = new Quaternion().setFromEuler(new Euler(0.05, -0.18, 0, 'YXZ'));
  const inspectTargetScale = new Vector3(1, 1, 1);
  const slotPos = new Vector3();
  const slotQuat = new Quaternion();
  const slotScale = new Vector3(1, 1, 1);

  let lastTriggerEl: HTMLElement | null = null;
  let pointerDownPos = { x: 0, y: 0 };
  let io: IntersectionObserver | undefined;
  let ro: ResizeObserver | undefined;

  const toggleBookBtn = detailPanel?.querySelector<HTMLButtonElement>('[data-work-detail-toggle-book]') ?? null;
  const pagePrevBtn = detailPanel?.querySelector<HTMLButtonElement>('[data-work-page-prev]') ?? null;
  const pageNextBtn = detailPanel?.querySelector<HTMLButtonElement>('[data-work-page-next]') ?? null;
  const pageIndicator = detailPanel?.querySelector<HTMLElement>('[data-work-page-indicator]') ?? null;
  const closeBtn = detailPanel?.querySelector<HTMLButtonElement>('[data-work-detail-close]') ?? null;

  const syncPageControls = () => {
    if (toggleBookBtn) {
      toggleBookBtn.textContent = bookOpen ? 'Close Book' : 'Open Book';
      toggleBookBtn.classList.toggle('is-active', bookOpen);
    }
    if (pageIndicator) {
      pageIndicator.textContent = bookOpen
        ? `0${currentSpread + 1} / 0${SPREAD_COUNT}`
        : 'COVER';
    }
    if (pagePrevBtn) pagePrevBtn.disabled = !bookOpen || currentSpread <= 0;
    if (pageNextBtn) pageNextBtn.disabled = !bookOpen || currentSpread >= SPREAD_COUNT - 1;
  };

  const getInspectPose = (visW: number, visH: number) => {
    const mobile = window.matchMedia('(max-width: 1023px)').matches;
    if (mobile) {
      return {
        x: bookOpen ? 0.14 : 0,
        y: visH * 0.17,
        z: 0.45,
        scale: clamp((visH * 0.34) / BOOK_H, 0.72, 1.1),
      };
    }
    return {
      x: bookOpen ? -visW * 0.14 : -visW * 0.23,
      y: 0,
      z: 0.55,
      scale: clamp((visH * 0.58) / BOOK_H, 0.92, 1.45),
    };
  };

  const resizeIfNeeded = () => {
    const r = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    if (w !== lastW || h !== lastH) {
      lastW = w;
      lastH = h;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    return r;
  };

  const setHoveredCursor = (hovering: boolean) => {
    if (transitionState !== 'shelf') {
      stage.style.cursor = '';
      return;
    }
    stage.style.cursor = hovering ? 'pointer' : '';
  };

  const populateDetailPanel = (meta: EnrichedWorkProject) => {
    if (!detailPanel) return;
    const q = <T extends HTMLElement>(sel: string) => detailPanel.querySelector<T>(sel);
    const catEl = q('[data-work-detail-category]');
    const yearEl = q('[data-work-detail-year]');
    const titleEl = q('[data-work-detail-title]');
    const summaryEl = q('[data-work-detail-summary]');
    const roleEl = q('[data-work-detail-role]');
    const statusEl = q('[data-work-detail-status]');
    const stackWrap = q('[data-work-detail-stack-wrap]');
    const stackEl = q('[data-work-detail-stack]');
    const featWrap = q('[data-work-detail-features-wrap]');
    const featEl = q('[data-work-detail-features]');
    const actionsEl = q('[data-work-detail-actions]');

    if (catEl) catEl.textContent = meta.category;
    if (yearEl) yearEl.textContent = meta.year;
    if (titleEl) titleEl.textContent = meta.title;
    if (summaryEl) summaryEl.textContent = meta.summary;
    if (roleEl) roleEl.textContent = meta.role || 'Design & Engineering';
    if (statusEl) statusEl.textContent = meta.status;

    if (stackEl && stackWrap) {
      stackEl.innerHTML = '';
      if (meta.stack.length) {
        stackWrap.hidden = false;
        meta.stack.forEach((item) => {
          const span = document.createElement('span');
          span.className = 'work-detail-chip';
          span.textContent = item;
          stackEl.appendChild(span);
        });
      } else {
        stackWrap.hidden = true;
      }
    }

    if (featEl && featWrap) {
      featEl.innerHTML = '';
      if (meta.features.length) {
        featWrap.hidden = false;
        meta.features.forEach((feat) => {
          const li = document.createElement('li');
          li.textContent = feat;
          featEl.appendChild(li);
        });
      } else {
        featWrap.hidden = true;
      }
    }

    if (actionsEl) {
      actionsEl.innerHTML = '';
      const addLink = (href: string, label: string, primary = false) => {
        const a = document.createElement('a');
        a.href = href;
        a.className = primary ? 'work-detail-action is-primary' : 'work-detail-action';
        if (href.startsWith('http')) {
          a.target = '_blank';
          a.rel = 'noreferrer';
        }
        a.innerHTML = `${label} <span aria-hidden="true">↗</span>`;
        actionsEl.appendChild(a);
      };
      if (meta.liveUrl) addLink(meta.liveUrl, 'Live Site', true);
      if (meta.repoUrl) addLink(meta.repoUrl, 'Repository', !meta.liveUrl);
      else if (meta.externalUrl) addLink(meta.externalUrl, 'Repository', !meta.liveUrl);
    }
  };

  const revealDetailPanel = () => {
    if (!detailPanel || panelRevealed) return;
    panelRevealed = true;
    detailPanel.hidden = false;
    detailPanel.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => {
      detailPanel.classList.add('is-open');
      closeBtn?.focus({ preventScroll: true });
    });
  };

  const openDetailView = (bookIdx: number, triggerEl?: HTMLElement | null) => {
    const book = books[bookIdx];
    if (!book || transitionState !== 'shelf') return;
    const meta = book.meta;
    if (!meta) return;

    // 1. Capture exact current world transform before leaving the shelf
    book.group.updateMatrixWorld(true);
    book.group.matrixWorld.decompose(flightStartPos, flightStartQuat, flightStartScale);

    inspectedIndex = bookIdx;
    hoverIndex = -1;
    bookOpen = false;
    currentSpread = 0;
    panelRevealed = false;
    flightProgress = reduced ? 1 : 0;
    transitionState = reduced ? 'inspecting' : 'entering';
    setHoveredCursor(false);
    lastTriggerEl = triggerEl ?? book.card.querySelector('a');

    populateDetailPanel(meta);
    syncPageControls();

    const cr = resizeIfNeeded();
    const fovRad = (FOV * Math.PI) / 180;
    const visH = 2 * CAMERA_Z * Math.tan(fovRad / 2);
    const visW = visH * (cr.width / Math.max(1, cr.height));
    const pose = getInspectPose(visW, visH);
    inspectTargetPos.set(pose.x, pose.y, pose.z);
    inspectTargetScale.setScalar(pose.scale);

    document.documentElement.classList.add('work-detail-open');
    workSection?.classList.add('is-detail-open');

    controls.target.set(pose.x, pose.y, pose.z);
    camera.position.set(pose.x, pose.y, CAMERA_Z);
    controls.update();
    controls.enabled = reduced;

    if (reduced) {
      revealDetailPanel();
      render(0);
    }
  };

  const closeDetailView = () => {
    if (inspectedIndex < 0 || transitionState === 'exiting' || transitionState === 'shelf') return;
    const book = books[inspectedIndex];
    if (!book) return;

    // 1. Hide Detail Panel first & close book pages
    bookOpen = false;
    currentSpread = 0;
    draggingPage = false;
    pageDragDelta = 0;
    syncPageControls();
    controls.enabled = false;
    camera.position.set(0, 0, CAMERA_Z);
    controls.target.set(0, 0, 0);

    if (detailPanel) {
      detailPanel.classList.remove('is-open');
      detailPanel.setAttribute('aria-hidden', 'true');
      window.setTimeout(() => {
        if (transitionState === 'shelf') detailPanel.hidden = true;
      }, reduced ? 0 : 260);
    }

    // 2. Capture current world transform and fly back to exact shelf slot
    book.group.updateMatrixWorld(true);
    book.group.matrixWorld.decompose(flightStartPos, flightStartQuat, flightStartScale);
    flightProgress = reduced ? 1 : 0;
    transitionState = reduced ? 'shelf' : 'exiting';

    if (reduced) {
      inspectedIndex = -1;
      document.documentElement.classList.remove('work-detail-open');
      workSection?.classList.remove('is-detail-open');
      lastTriggerEl?.focus({ preventScroll: true });
      lastTriggerEl = null;
      render(0);
    }
  };

  const setBookOpen = (open: boolean) => {
    if (inspectedIndex < 0) return;
    bookOpen = open;
    if (!open) currentSpread = 0;
    syncPageControls();
    if (reduced) render(0);
  };

  const stepPage = (dir: number) => {
    if (inspectedIndex < 0) return;
    if (!bookOpen) {
      if (dir > 0) setBookOpen(true);
      return;
    }
    const next = clamp(currentSpread + dir, 0, SPREAD_COUNT - 1);
    if (next !== currentSpread) {
      currentSpread = next;
      syncPageControls();
      if (reduced) render(0);
    }
  };

  const computeShelfSlot = (b: Book, i: number, cr: DOMRect, visW: number, visH: number) => {
    const r = b.visual.getBoundingClientRect();
    const cardOpacity = parseFloat(getComputedStyle(b.card).opacity || '1');
    const onScreen =
      r.right > cr.left - 80 &&
      r.left < cr.right + 80 &&
      r.bottom > cr.top &&
      r.top < cr.bottom &&
      r.width > 2 &&
      r.height > 2 &&
      cardOpacity > 0.02;

    const stageCx = cr.left + cr.width / 2;
    const ndcX = ((r.left + r.width / 2 - cr.left) / cr.width) * 2 - 1;
    const ndcY = -(((r.top + r.height / 2 - cr.top) / cr.height) * 2 - 1);
    const ratio = clamp((r.left + r.width / 2 - stageCx) / (cr.width * 0.45), -1.5, 1.5);
    const sway = reduced ? 0 : Math.sin(time * 0.7 + b.seed) * 0.05;
    const baseY = -0.28 - ratio * 0.2 + sway;
    const active = hoverIndex >= 0 ? hoverIndex : focusIndex;
    const hovering = i === hoverIndex && transitionState === 'shelf';
    const isActive = i === active && transitionState === 'shelf';

    b.tgt.x = ndcX * (visW / 2);
    b.tgt.y = ndcY * (visH / 2) + (isActive ? 0.045 : 0);
    b.tgt.z = isActive ? 0.14 : -Math.abs(ratio) * 0.12;
    b.tgt.rotY = hovering ? baseY * 0.35 + hoverPx * 0.5 : baseY;
    b.tgt.rotX = hovering ? -hoverPy * 0.28 : reduced ? 0 : Math.sin(time * 0.5 + b.seed) * 0.025;
    b.tgt.scale = ((r.height / cr.height) * (visH / BOOK_H)) * (isActive ? 1.04 : 1);
    b.tgt.opacity = onScreen ? cardOpacity : 0;
  };

  const applyBookOpacity = (b: Book, opacity: number) => {
    const visible = opacity > 0.015;
    b.group.visible = visible;
    if (!visible) return;
    const needsAlpha = opacity < 0.99;
    [b.frontMat, b.clothMat, b.pagesMat].forEach((mat) => {
      if (mat.transparent !== needsAlpha) {
        mat.transparent = needsAlpha;
        mat.needsUpdate = true;
      }
      mat.opacity = opacity;
    });
    b.haloMat.opacity = opacity * (inspectedIndex === b.index ? 0.7 : 1);
  };

  const updateArticulation = (b: Book, isInspected: boolean, aK: number) => {
    const targetCover = isInspected && bookOpen ? -Math.PI * 0.88 : 0;
    b.curCoverAngle += (targetCover - b.curCoverAngle) * aK;
    b.frontCoverPivot.rotation.y = b.curCoverAngle;

    b.leaves.forEach((leaf, li) => {
      let targetLeaf = 0;
      if (isInspected && bookOpen) {
        if (li < currentSpread) {
          targetLeaf = -Math.PI * 0.84 + li * 0.025;
        } else if (li === currentSpread && draggingPage) {
          targetLeaf = clamp(pageDragDelta * 2.4, -Math.PI * 0.84, 0);
        }
      }
      leaf.curAngle += (targetLeaf - leaf.curAngle) * aK;
      leaf.pivot.rotation.y = leaf.curAngle;
    });
  };

  const render = (dt: number) => {
    if (!books.length || contextLost) return;
    const cr = resizeIfNeeded();
    if (cr.width < 2 || cr.height < 2) return;

    const aK = reduced ? 1 : 1 - Math.exp(-DAMPING * dt);
    const fovRad = (FOV * Math.PI) / 180;
    const visH = 2 * CAMERA_Z * Math.tan(fovRad / 2);
    const visW = visH * (cr.width / cr.height);
    const pose = getInspectPose(visW, visH);
    inspectTargetPos.set(pose.x, pose.y, pose.z);
    inspectTargetScale.setScalar(pose.scale);

    if (transitionState === 'entering') {
      flightProgress = Math.min(1, flightProgress + dt * 2.1);
      if (flightProgress >= 0.78) revealDetailPanel();
      if (flightProgress >= 1) {
        transitionState = 'inspecting';
        controls.enabled = true;
      }
    } else if (transitionState === 'exiting') {
      flightProgress = Math.min(1, flightProgress + dt * 2.3);
      if (flightProgress >= 1) {
        transitionState = 'shelf';
        inspectedIndex = -1;
        document.documentElement.classList.remove('work-detail-open');
        workSection?.classList.remove('is-detail-open');
        if (detailPanel) detailPanel.hidden = true;
        lastTriggerEl?.focus({ preventScroll: true });
        lastTriggerEl = null;
      }
    } else if (transitionState === 'inspecting' && controls.enabled) {
      controls.target.lerp(inspectTargetPos, aK);
      controls.update();
    }

    books.forEach((b, i) => {
      const isInspected = i === inspectedIndex;

      if (transitionState === 'shelf') {
        computeShelfSlot(b, i, cr, visW, visH);
        b.cur.x += (b.tgt.x - b.cur.x) * aK;
        b.cur.y += (b.tgt.y - b.cur.y) * aK;
        b.cur.z += (b.tgt.z - b.cur.z) * aK;
        b.cur.rotX += (b.tgt.rotX - b.cur.rotX) * aK;
        b.cur.rotY += (b.tgt.rotY - b.cur.rotY) * aK;
        b.cur.scale += (b.tgt.scale - b.cur.scale) * aK;
        b.cur.opacity += (b.tgt.opacity - b.cur.opacity) * aK;

        b.group.position.set(b.cur.x, b.cur.y, b.cur.z);
        b.group.rotation.set(b.cur.rotX, b.cur.rotY, 0);
        b.group.scale.setScalar(b.cur.scale);
        applyBookOpacity(b, b.cur.opacity);
        updateArticulation(b, false, aK);
      } else if (isInspected) {
        if (transitionState === 'entering') {
          const e = easeOutCubic(flightProgress);
          b.group.position.lerpVectors(flightStartPos, inspectTargetPos, e);
          b.group.quaternion.slerpQuaternions(flightStartQuat, inspectTargetQuat, e);
          b.group.scale.lerpVectors(flightStartScale, inspectTargetScale, e);
          b.cur.opacity = 1;
        } else if (transitionState === 'inspecting') {
          b.group.position.lerp(inspectTargetPos, aK);
          b.group.quaternion.slerp(inspectTargetQuat, aK);
          b.group.scale.lerp(inspectTargetScale, aK);
          b.cur.opacity = 1;
        } else if (transitionState === 'exiting') {
          computeShelfSlot(b, i, cr, visW, visH);
          slotPos.set(b.tgt.x, b.tgt.y, b.tgt.z);
          slotQuat.setFromEuler(new Euler(b.tgt.rotX, b.tgt.rotY, 0, 'YXZ'));
          slotScale.setScalar(b.tgt.scale);
          const e = easeOutCubic(flightProgress);
          b.group.position.lerpVectors(flightStartPos, slotPos, e);
          b.group.quaternion.slerpQuaternions(flightStartQuat, slotQuat, e);
          b.group.scale.lerpVectors(flightStartScale, slotScale, e);
          b.cur.x = b.group.position.x;
          b.cur.y = b.group.position.y;
          b.cur.z = b.group.position.z;
          b.cur.rotX = b.group.rotation.x;
          b.cur.rotY = b.group.rotation.y;
          b.cur.scale = b.group.scale.x;
          b.cur.opacity = 1;
        }
        applyBookOpacity(b, 1);
        updateArticulation(b, transitionState === 'inspecting', aK);
      } else {
        // Non-inspected shelf books push back & fade out during Detail View
        if (transitionState === 'exiting') {
          computeShelfSlot(b, i, cr, visW, visH);
        } else {
          b.tgt.z = -1.8;
          b.tgt.scale = 0.72;
          b.tgt.opacity = 0;
        }
        b.cur.x += (b.tgt.x - b.cur.x) * aK;
        b.cur.y += (b.tgt.y - b.cur.y) * aK;
        b.cur.z += (b.tgt.z - b.cur.z) * aK;
        b.cur.rotX += (b.tgt.rotX - b.cur.rotX) * aK;
        b.cur.rotY += (b.tgt.rotY - b.cur.rotY) * aK;
        b.cur.scale += (b.tgt.scale - b.cur.scale) * aK;
        b.cur.opacity += (b.tgt.opacity - b.cur.opacity) * aK;

        b.group.position.set(b.cur.x, b.cur.y, b.cur.z);
        b.group.rotation.set(b.cur.rotX, b.cur.rotY, 0);
        b.group.scale.setScalar(b.cur.scale);
        applyBookOpacity(b, b.cur.opacity);
        updateArticulation(b, false, aK);
      }
    });

    renderer.render(scene, camera);
  };

  const tick = (now: number) => {
    rafId = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    time += dt;
    render(dt);
  };

  const start = () => {
    if (running || disposed || contextLost || reduced || !inView || document.hidden || !books.length) return;
    running = true;
    last = performance.now();
    rafId = requestAnimationFrame(tick);
  };

  const stop = () => {
    running = false;
    cancelAnimationFrame(rafId);
  };

  const updatePointerNdc = (clientX: number, clientY: number) => {
    const r = canvas.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    pointerNdc.x = ((clientX - r.left) / r.width) * 2 - 1;
    pointerNdc.y = -((clientY - r.top) / r.height) * 2 + 1;
    return true;
  };

  const raycastBook = (clientX: number, clientY: number): number => {
    if (!books.length || !updatePointerNdc(clientX, clientY)) return -1;
    raycaster.setFromCamera(pointerNdc, camera);
    const targets = books.filter((b) => b.group.visible).map((b) => b.hitMesh);
    const hits = raycaster.intersectObjects(targets, false);
    if (!hits.length) return -1;
    const hitMesh = hits[0].object;
    return books.findIndex((b) => b.hitMesh === hitMesh);
  };

  const raycastInspectedBook = (clientX: number, clientY: number): boolean => {
    if (inspectedIndex < 0 || !updatePointerNdc(clientX, clientY)) return false;
    const book = books[inspectedIndex];
    if (!book) return false;
    raycaster.setFromCamera(pointerNdc, camera);
    const targets = [
      book.hitMesh,
      book.frontCoverMesh,
      book.backCoverMesh,
      ...book.leaves.map((l) => l.mesh),
    ];
    return raycaster.intersectObjects(targets, false).length > 0;
  };

  const raycastInspectedPages = (clientX: number, clientY: number): boolean => {
    if (inspectedIndex < 0 || !bookOpen || !updatePointerNdc(clientX, clientY)) return false;
    const book = books[inspectedIndex];
    if (!book) return false;
    raycaster.setFromCamera(pointerNdc, camera);
    const pageTargets = book.leaves.map((l) => l.mesh);
    return raycaster.intersectObjects(pageTargets, false).length > 0;
  };

  const onPointerDown = (e: PointerEvent) => {
    pointerDownPos = { x: e.clientX, y: e.clientY };
    if (transitionState === 'inspecting' && bookOpen && raycastInspectedPages(e.clientX, e.clientY)) {
      draggingPage = true;
      pageDragStartX = e.clientX;
      pageDragDelta = 0;
      controls.enabled = false;
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (draggingPage) {
      pageDragDelta = clamp((e.clientX - pageDragStartX) / 180, -1, 1);
      if (reduced) render(0);
      return;
    }

    if (transitionState === 'inspecting') {
      if (e.pointerType !== 'touch') {
        canvas.style.cursor = raycastInspectedBook(e.clientX, e.clientY) ? 'pointer' : '';
      }
      return;
    }

    if (transitionState !== 'shelf' || e.pointerType === 'touch' || stage.classList.contains('is-dragging')) {
      hoverIndex = -1;
      setHoveredCursor(false);
      return;
    }

    const hitIdx = raycastBook(e.clientX, e.clientY);
    hoverIndex = hitIdx;
    setHoveredCursor(hitIdx >= 0);

    if (hitIdx >= 0) {
      const r = books[hitIdx].visual.getBoundingClientRect();
      hoverPx = r.width > 0 ? clamp((e.clientX - r.left) / r.width - 0.5, -0.5, 0.5) : 0;
      hoverPy = r.height > 0 ? clamp((e.clientY - r.top) / r.height - 0.5, -0.5, 0.5) : 0;
    }
    if (reduced) render(0);
  };

  const onPointerUp = () => {
    if (!draggingPage) return;
    draggingPage = false;
    if (pageDragDelta < -0.22) stepPage(1);
    else if (pageDragDelta > 0.22) stepPage(-1);
    pageDragDelta = 0;
    if (transitionState === 'inspecting') controls.enabled = true;
    if (reduced) render(0);
  };

  const onPointerLeave = () => {
    hoverIndex = -1;
    setHoveredCursor(false);
    if (reduced) render(0);
  };

  const onStageClick = (e: MouseEvent) => {
    const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
    if (dist > 6) return;

    if (transitionState === 'inspecting') {
      if ((e.target as HTMLElement | null)?.closest('.work-detail-sheet')) return;
      if (raycastInspectedBook(e.clientX, e.clientY)) {
        e.preventDefault();
        e.stopPropagation();
        setBookOpen(!bookOpen);
      } else if (e.target === canvas) {
        closeDetailView();
      }
      return;
    }

    if (transitionState !== 'shelf') return;
    if ((e.target as HTMLElement | null)?.closest('[data-gallery-nav]')) return;

    const hitIdx = raycastBook(e.clientX, e.clientY);
    if (hitIdx >= 0) {
      e.preventDefault();
      e.stopPropagation();
      openDetailView(hitIdx, books[hitIdx].card.querySelector('a'));
      return;
    }

    const cardEl = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-gallery-card]');
    if (cardEl) {
      const idx = books.findIndex((b) => b.card === cardEl);
      if (idx >= 0) {
        e.preventDefault();
        e.stopPropagation();
        openDetailView(idx, cardEl.querySelector('a'));
      }
    }
  };

  const onFocusIn = (e: FocusEvent) => {
    focusIndex = books.findIndex((b) => b.card.contains(e.target as Node));
    if (reduced) render(0);
  };

  const onFocusOut = () => {
    focusIndex = -1;
    if (reduced) render(0);
  };

  const onKeydown = (e: KeyboardEvent) => {
    if (inspectedIndex < 0) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeDetailView();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      stepPage(1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stepPage(-1);
    } else if (e.key === 'Tab' && detailPanel && !detailPanel.hidden) {
      const sheet = detailPanel.querySelector<HTMLElement>('.work-detail-sheet');
      if (!sheet) return;
      const focusables = Array.from(
        sheet.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), [tabindex]:not([tabindex="-1"])'),
      ).filter((el) => el.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && (document.activeElement === first || !sheet.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  const onVisibility = () => {
    if (document.hidden) stop();
    else start();
  };

  const onContextLost = (e: Event) => {
    e.preventDefault();
    contextLost = true;
    stop();
  };

  const onContextRestored = () => {
    contextLost = false;
    render(0);
    start();
  };

  const onCloseClick = () => closeDetailView();
  const onToggleBookClick = () => setBookOpen(!bookOpen);
  const onPrevPageClick = () => stepPage(-1);
  const onNextPageClick = () => stepPage(1);

  closeBtn?.addEventListener('click', onCloseClick);
  toggleBookBtn?.addEventListener('click', onToggleBookClick);
  pagePrevBtn?.addEventListener('click', onPrevPageClick);
  pageNextBtn?.addEventListener('click', onNextPageClick);

  const boot = async () => {
    displayFont = getComputedStyle(document.documentElement).getPropertyValue('--display').trim() || 'sans-serif';
    try {
      await document.fonts.load(`600 40px ${displayFont}`);
    } catch {
      /* fallback to system font */
    }
    if (disposed) return;

    const cr = resizeIfNeeded();
    const fovRad = (FOV * Math.PI) / 180;
    const visH = 2 * CAMERA_Z * Math.tan(fovRad / 2);
    const visW = visH * (cr.width / Math.max(1, cr.height));

    books = pairs.map((pair, idx) => {
      const { card, visual, index, slug, coverImage } = pair;
      const meta = projectsMeta.find((p) => p.slug === slug) ?? projectsMeta[index];
      const title = meta?.shortTitle ?? card.querySelector('h3')?.textContent?.trim() ?? '';
      const category = meta?.category ?? card.dataset.category ?? '';
      const accent = /project-(blue|cyan|violet)/.exec(card.className)?.[1] ?? 'blue';
      const spineColor = SPINE_BY_ACCENT[accent] ?? SPINE_BY_ACCENT.blue;

      const fallbackTex = makeFallbackCoverTexture(title, category, accent, displayFont);
      const frontMat = new MeshStandardMaterial({
        map: fallbackTex,
        bumpMap: paperBumpTex,
        bumpScale: 0.008,
        roughness: 0.58,
        metalness: 0.04,
      });
      const clothMat = new MeshStandardMaterial({
        color: spineColor,
        bumpMap: paperBumpTex,
        bumpScale: 0.01,
        roughness: 0.82,
        metalness: 0.02,
      });
      const pagesMat = new MeshStandardMaterial({
        color: PAGE_COLOR,
        roughness: 0.94,
        metalness: 0,
      });

      const textures: Texture[] = [fallbackTex];
      const geometries: BoxGeometry[] = [];
      const disposables: Material[] = [frontMat, clothMat, pagesMat];

      // Articulated book rig
      const group = new Group();
      group.rotation.order = 'YXZ';

      // Invisible hit target covering closed book bounds for fast raycasting
      const hitGeo = new BoxGeometry(BOOK_W, BOOK_H, BOOK_D);
      geometries.push(hitGeo);
      const hitMat = new MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
      disposables.push(hitMat);
      const hitMesh = new Mesh(hitGeo, hitMat);

      // Back cover board
      const backGeo = new BoxGeometry(BOOK_W, BOOK_H, COVER_THICK);
      geometries.push(backGeo);
      const backCoverMesh = new Mesh(backGeo, clothMat);
      backCoverMesh.position.z = -BOOK_D / 2 + COVER_THICK / 2;

      // Spine
      const spineGeo = new BoxGeometry(COVER_THICK, BOOK_H, BOOK_D);
      geometries.push(spineGeo);
      const spineMesh = new Mesh(spineGeo, clothMat);
      spineMesh.position.x = -BOOK_W / 2 + COVER_THICK / 2;

      // Solid inner page block (must sit behind all 5 hinged leaves)
      const blockD = BOOK_D - COVER_THICK * 2 - 0.028;
      const blockGeo = new BoxGeometry(PAGE_W, PAGE_H, blockD);
      geometries.push(blockGeo);
      const pageBlockMesh = new Mesh(blockGeo, pagesMat);
      pageBlockMesh.position.set(0.008, 0, -0.01);

      // Hinged front cover pivot at spine
      const frontCoverPivot = new Group();
      frontCoverPivot.position.set(-BOOK_W / 2, 0, BOOK_D / 2 - COVER_THICK / 2);
      const frontGeo = new BoxGeometry(BOOK_W, BOOK_H, COVER_THICK);
      geometries.push(frontGeo);
      const frontCoverMesh = new Mesh(frontGeo, [clothMat, clothMat, clothMat, clothMat, frontMat, clothMat]);
      frontCoverMesh.position.x = BOOK_W / 2;
      frontCoverPivot.add(frontCoverMesh);

      // 5 hinged interior page leaves
      const leafGeo = new BoxGeometry(PAGE_W, PAGE_H, 0.003);
      geometries.push(leafGeo);
      const leaves: PageLeaf[] = Array.from({ length: SPREAD_COUNT }, (_, li) => {
        const pageCanvas = document.createElement('canvas');
        renderSpreadCanvas(pageCanvas, li, meta, title, category, displayFont, null);
        const pageTex = new CanvasTexture(pageCanvas);
        pageTex.colorSpace = SRGBColorSpace;
        pageTex.anisotropy = maxAnisotropy;
        textures.push(pageTex);

        const leafFrontMat = new MeshStandardMaterial({ map: pageTex, roughness: 0.9, metalness: 0 });
        const leafBackMat = new MeshStandardMaterial({ color: '#EAE2D0', roughness: 0.92, metalness: 0 });
        disposables.push(leafFrontMat, leafBackMat);

        const leafMesh = new Mesh(leafGeo, [pagesMat, pagesMat, pagesMat, pagesMat, leafFrontMat, leafBackMat]);
        leafMesh.position.x = PAGE_W / 2;

        const pivot = new Group();
        pivot.position.set(-BOOK_W / 2 + COVER_THICK, 0, BOOK_D / 2 - COVER_THICK - 0.004 - li * 0.0035);
        pivot.add(leafMesh);
        group.add(pivot);

        return {
          pivot,
          mesh: leafMesh,
          frontMat: leafFrontMat,
          backMat: leafBackMat,
          texture: pageTex,
          curAngle: 0,
          tgtAngle: 0,
        };
      });

      const haloMat = new MeshBasicMaterial({ map: haloTex, transparent: true, depthWrite: false });
      disposables.push(haloMat);
      const halo = new Mesh(haloGeo, haloMat);
      halo.position.z = -0.22;

      group.add(hitMesh, backCoverMesh, spineMesh, pageBlockMesh, frontCoverPivot, halo);

      // Initialize at current card screen position
      const r = visual.getBoundingClientRect();
      const ndcX = cr.width > 0 ? ((r.left + r.width / 2 - cr.left) / cr.width) * 2 - 1 : 0;
      const ndcY = cr.height > 0 ? -(((r.top + r.height / 2 - cr.top) / cr.height) * 2 - 1) : 0;
      const initScale = cr.height > 0 ? (r.height / cr.height) * (visH / BOOK_H) : 1;
      const initPose: BookShelfPose = {
        x: ndcX * (visW / 2),
        y: ndcY * (visH / 2),
        z: 0,
        rotX: 0,
        rotY: -0.28,
        scale: initScale || 1,
        opacity: 1,
      };
      group.position.set(initPose.x, initPose.y, initPose.z);
      group.scale.setScalar(initPose.scale);
      scene.add(group);

      const bookObj: Book = {
        card,
        visual,
        index,
        slug,
        meta,
        group,
        hitMesh,
        frontCoverPivot,
        frontCoverMesh,
        backCoverMesh,
        spineMesh,
        pageBlockMesh,
        halo,
        haloMat,
        frontMat,
        clothMat,
        pagesMat,
        leaves,
        screenshotImage: null,
        curCoverAngle: 0,
        tgtCoverAngle: 0,
        seed: idx * 1.37 + 0.6,
        cur: { ...initPose },
        tgt: { ...initPose },
        disposables,
        textures,
        geometries,
      };

      // Load cover screenshot (local cached asset first, then Microlink liveUrl fallback)
      const applyLoadedTexture = (loadedTex: Texture) => {
        if (disposed) {
          loadedTex.dispose();
          return;
        }
        loadedTex.colorSpace = SRGBColorSpace;
        loadedTex.anisotropy = maxAnisotropy;
        frontMat.map = loadedTex;
        frontMat.needsUpdate = true;
        textures.push(loadedTex);

        // Update Page 3 (Visual Plate) with the loaded screenshot
        const img = loadedTex.image as HTMLImageElement | undefined;
        if (img && leaves[2]) {
          bookObj.screenshotImage = img;
          const plateCanvas = leaves[2].texture.image as HTMLCanvasElement;
          renderSpreadCanvas(plateCanvas, 2, meta, title, category, displayFont, img);
          leaves[2].texture.needsUpdate = true;
        }
        if (reduced) render(0);
      };

      const tryLoadUrl = (url: string, fallbackUrl: string | null) => {
        textureLoader.load(
          url,
          applyLoadedTexture,
          undefined,
          () => {
            if (fallbackUrl && !disposed) tryLoadUrl(fallbackUrl, null);
          },
        );
      };

      if (coverImage) {
        tryLoadUrl(coverImage, meta?.screenshotFallbackUrl ?? null);
      } else if (meta?.screenshotFallbackUrl) {
        tryLoadUrl(meta.screenshotFallbackUrl, null);
      }

      return bookObj;
    });

    stage.addEventListener('pointerdown', onPointerDown, { passive: true });
    canvas.addEventListener('pointerdown', onPointerDown, { passive: true });
    stage.addEventListener('pointermove', onPointerMove, { passive: true });
    canvas.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    stage.addEventListener('pointerleave', onPointerLeave);
    stage.addEventListener('click', onStageClick, true);
    stage.addEventListener('focusin', onFocusIn);
    stage.addEventListener('focusout', onFocusOut);
    document.addEventListener('keydown', onKeydown);
    document.addEventListener('visibilitychange', onVisibility);
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    io = new IntersectionObserver(
      (entries) => {
        inView = entries.some((e) => e.isIntersecting);
        if (inView) start();
        else stop();
      },
      { rootMargin: '120px 0px' },
    );
    io.observe(stage);

    ro = new ResizeObserver(() => {
      resizeIfNeeded();
      if (reduced) render(0);
    });
    ro.observe(stage);

    stage.classList.add('has-3d-books');
    render(0);
    start();
  };

  boot();

  return () => {
    disposed = true;
    stop();
    if (inspectedIndex >= 0) {
      document.documentElement.classList.remove('work-detail-open');
      workSection?.classList.remove('is-detail-open');
    }
    io?.disconnect();
    ro?.disconnect();
    controls.dispose();
    closeBtn?.removeEventListener('click', onCloseClick);
    toggleBookBtn?.removeEventListener('click', onToggleBookClick);
    pagePrevBtn?.removeEventListener('click', onPrevPageClick);
    pageNextBtn?.removeEventListener('click', onNextPageClick);
    stage.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointerdown', onPointerDown);
    stage.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    stage.removeEventListener('pointerleave', onPointerLeave);
    stage.removeEventListener('click', onStageClick, true);
    stage.removeEventListener('focusin', onFocusIn);
    stage.removeEventListener('focusout', onFocusOut);
    document.removeEventListener('keydown', onKeydown);
    document.removeEventListener('visibilitychange', onVisibility);
    canvas.removeEventListener('webglcontextlost', onContextLost);
    canvas.removeEventListener('webglcontextrestored', onContextRestored);

    books.forEach((b) => {
      b.geometries.forEach((g) => g.dispose());
      b.disposables.forEach((m) => m.dispose());
      b.textures.forEach((t) => t.dispose());
    });
    haloGeo.dispose();
    haloTex.dispose();
    paperBumpTex.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
    canvas.style.cursor = '';
    stage.style.cursor = '';
    stage.classList.remove('has-3d-books');
  };
}
