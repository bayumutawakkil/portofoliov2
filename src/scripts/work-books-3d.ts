import {
  BoxGeometry,
  CanvasTexture,
  DirectionalLight,
  Group,
  HemisphereLight,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
  type Material,
  type Texture,
} from 'three';

/*
 * Lightweight 3D hardcover books for the Works carousel.
 *
 * Performance notes:
 * - One WebGL context and one render loop for ALL cards (scissored viewports),
 *   instead of one context per card.
 * - Each book is a single BoxGeometry (12 triangles) with a small 288×400 cover texture.
 * - Only cards that are on-screen are drawn; the loop pauses when the section
 *   leaves the viewport or the tab is hidden.
 * - Pixel ratio is capped (1.5 desktop, 1.25 touch) and no shadow maps / env maps are used.
 * - Motion is damped per-frame (frame-rate independent), so it stays smooth without jitter.
 */

const COVER_BY_ACCENT: Record<string, string> = {
  blue: '#1A56A0',
  cyan: '#2E6B8A',
  violet: '#3B3566',
};

const PAGE_COLOR = '#EFE6D2';
const FOIL_COLOR = '#E8D9B5';
const BOOK_W = 0.72;
const BOOK_H = 1;
const BOOK_D = 0.14;
const CAMERA_Z = 2.6;
const FOV = 30;
const TEX_W = 288;
const TEX_H = 400;
const DAMPING = 9;

interface Pair {
  card: HTMLElement;
  visual: HTMLElement;
}

interface Book {
  card: HTMLElement;
  visual: HTMLElement;
  group: Group;
  seed: number;
  cur: { y: number; x: number; lift: number; scale: number };
  tgt: { y: number; x: number; lift: number; scale: number };
  disposables: Material[];
  textures: Texture[];
  geometry: BoxGeometry;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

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

function makeCoverTexture(
  title: string,
  category: string,
  index: number,
  color: string,
  display: string,
): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = TEX_W;
  canvas.height = TEX_H;
  const g = canvas.getContext('2d');
  if (g) {
    g.fillStyle = color;
    g.fillRect(0, 0, TEX_W, TEX_H);

    const sheen = g.createLinearGradient(0, 0, TEX_W, 0);
    sheen.addColorStop(0, 'rgba(255,255,255,0.14)');
    sheen.addColorStop(0.45, 'rgba(255,255,255,0)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.22)');
    g.fillStyle = sheen;
    g.fillRect(0, 0, TEX_W, TEX_H);

    // Gilt frame
    g.strokeStyle = FOIL_COLOR;
    g.globalAlpha = 0.85;
    g.lineWidth = 3;
    g.strokeRect(18, 18, TEX_W - 36, TEX_H - 36);
    g.lineWidth = 1;
    g.strokeRect(27, 27, TEX_W - 54, TEX_H - 54);
    g.globalAlpha = 1;

    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = FOIL_COLOR;
    g.font = `500 14px ${display}`;
    g.fillText(`No. ${String(index + 1).padStart(2, '0')}`, TEX_W / 2, 64);

    // Emblem
    g.beginPath();
    g.arc(TEX_W / 2, 118, 30, 0, Math.PI * 2);
    g.lineWidth = 1.5;
    g.strokeStyle = FOIL_COLOR;
    g.stroke();

    // Title, shrink-to-fit
    const maxW = TEX_W - 84;
    let fitted = { size: 18, lines: [title] as string[] };
    for (let size = 40; size >= 18; size -= 2) {
      g.font = `600 ${size}px ${display}`;
      const lines = wrapWords(g, title, maxW);
      if (lines.length * size * 1.08 <= 170 || size === 18) {
        fitted = { size, lines };
        break;
      }
    }
    g.font = `600 ${fitted.size}px ${display}`;
    const lineH = fitted.size * 1.08;
    const startY = 230 - ((fitted.lines.length - 1) * lineH) / 2;
    fitted.lines.forEach((line, i) => g.fillText(line, TEX_W / 2, startY + i * lineH));

    g.font = `500 11px ${display}`;
    g.globalAlpha = 0.85;
    g.fillText(category.toUpperCase(), TEX_W / 2, TEX_H - 64);
    g.globalAlpha = 1;
  }

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  return texture;
}

function makeHaloTexture(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const g = canvas.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(0,0,0,0.42)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.14)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  }
  return new CanvasTexture(canvas);
}

/**
 * Mounts one shared WebGL canvas over the works carousel and draws a 3D book
 * inside every `.project-visual`. Returns a cleanup function.
 */
export function initWorkBooks3D(stage: HTMLElement): () => void {
  const pairs: Pair[] = Array.from(stage.querySelectorAll<HTMLElement>('[data-gallery-card]'))
    .map((card) => ({ card, visual: card.querySelector<HTMLElement>('.project-visual') }))
    .filter((p): p is Pair => p.visual !== null);
  if (!pairs.length) return () => {};

  const canvas = document.createElement('canvas');
  canvas.className = 'works-book-canvas';
  canvas.setAttribute('aria-hidden', 'true');

  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  } catch {
    // No WebGL: keep the original CSS visuals.
    return () => {};
  }

  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarse ? 1.25 : 1.5));
  renderer.setClearColor(0x000000, 0);
  renderer.setScissorTest(false);
  stage.appendChild(canvas);

  const scene = new Scene();
  scene.add(new HemisphereLight(0xffffff, 0x3a3a48, 1.25));
  const key = new DirectionalLight(0xffffff, 1.5);
  key.position.set(-1.8, 2.6, 3.4);
  scene.add(key);
  const rim = new DirectionalLight(0xffffff, 0.45);
  rim.position.set(2.5, -1, -2);
  scene.add(rim);

  const camera = new PerspectiveCamera(FOV, BOOK_W / BOOK_H, 0.1, 20);
  camera.position.set(0, 0, CAMERA_Z);

  // Shared soft halo behind each book (one texture, one geometry, one material)
  const haloTex = makeHaloTexture();
  const haloGeo = new PlaneGeometry(0.96, 1.0);
  const haloMat = new MeshBasicMaterial({ map: haloTex, transparent: true, depthWrite: false });

  let books: Book[] = [];
  let disposed = false;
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
  let io: IntersectionObserver | undefined;
  let ro: ResizeObserver | undefined;

  const resizeIfNeeded = () => {
    const r = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    if (w !== lastW || h !== lastH) {
      lastW = w;
      lastH = h;
      renderer.setSize(w, h, false);
    }
    return r;
  };

  const render = (dt: number) => {
    if (!books.length) return;
    const cr = resizeIfNeeded();
    const aK = reduced ? 1 : 1 - Math.exp(-DAMPING * dt);
    const active = hoverIndex >= 0 ? hoverIndex : focusIndex;
    const stageCx = cr.left + cr.width / 2;

    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, cr.width, cr.height);
    renderer.clear(true, true, true);
    renderer.setScissorTest(true);

    books.forEach((b, i) => {
      b.group.visible = false;
      const r = b.visual.getBoundingClientRect();
      const onScreen =
        r.right > cr.left && r.left < cr.right && r.bottom > cr.top && r.top < cr.bottom &&
        parseFloat(getComputedStyle(b.card).opacity) > 0.02;
      if (!onScreen || r.width < 2 || r.height < 2) return;

      // Turn each book toward the carousel centre, like the cylinder layout
      const ratio = clamp((r.left + r.width / 2 - stageCx) / (cr.width * 0.45), -1.5, 1.5);
      const sway = reduced ? 0 : Math.sin(time * 0.7 + b.seed) * 0.06;
      const baseY = -0.32 - ratio * 0.22 + sway;
      const hovering = i === hoverIndex;
      const isActive = i === active;

      b.tgt.y = hovering ? baseY * 0.3 + hoverPx * 0.55 : baseY;
      b.tgt.x = hovering ? -hoverPy * 0.32 : reduced ? 0 : Math.sin(time * 0.5 + b.seed) * 0.03;
      b.tgt.lift = isActive ? 0.06 : 0;
      b.tgt.scale = isActive ? 1.04 : 1;

      b.cur.y += (b.tgt.y - b.cur.y) * aK;
      b.cur.x += (b.tgt.x - b.cur.x) * aK;
      b.cur.lift += (b.tgt.lift - b.cur.lift) * aK;
      b.cur.scale += (b.tgt.scale - b.cur.scale) * aK;

      b.group.rotation.set(b.cur.x, b.cur.y, 0);
      b.group.position.y = b.cur.lift;
      b.group.scale.setScalar(b.cur.scale);
      b.group.visible = true;

      // Viewport = the card's visual area (GL origin is bottom-left);
      // scissor is clamped to the stage so partly off-screen cards are clipped cleanly.
      const vx = r.left - cr.left;
      const vy = cr.bottom - r.bottom;
      const sx0 = Math.max(vx, 0);
      const sy0 = Math.max(vy, 0);
      const sx1 = Math.min(vx + r.width, cr.width);
      const sy1 = Math.min(vy + r.height, cr.height);
      if (sx1 <= sx0 || sy1 <= sy0) {
        b.group.visible = false;
        return;
      }

      camera.aspect = r.width / r.height;
      camera.updateProjectionMatrix();
      renderer.setViewport(vx, vy, r.width, r.height);
      renderer.setScissor(sx0, sy0, sx1 - sx0, sy1 - sy0);
      renderer.render(scene, camera);
      b.group.visible = false;
    });
  };

  const tick = (now: number) => {
    rafId = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    time += dt;
    render(dt);
  };

  const start = () => {
    if (running || disposed || reduced || !inView || document.hidden || !books.length) return;
    running = true;
    last = performance.now();
    rafId = requestAnimationFrame(tick);
  };

  const stop = () => {
    running = false;
    cancelAnimationFrame(rafId);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch' || stage.classList.contains('is-dragging')) {
      hoverIndex = -1;
      return;
    }
    let found = -1;
    books.forEach((b, i) => {
      const r = b.visual.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
        found = i;
        hoverPx = (e.clientX - r.left) / r.width - 0.5;
        hoverPy = (e.clientY - r.top) / r.height - 0.5;
      }
    });
    hoverIndex = found;
    if (reduced) render(0);
  };
  const onPointerLeave = () => {
    hoverIndex = -1;
    if (reduced) render(0);
  };
  const onFocusIn = (e: FocusEvent) => {
    focusIndex = books.findIndex((b) => b.card.contains(e.target as Node));
    if (reduced) render(0);
  };
  const onFocusOut = () => {
    focusIndex = -1;
    if (reduced) render(0);
  };
  const onVisibility = () => {
    if (document.hidden) stop();
    else start();
  };

  const boot = async () => {
    const display = getComputedStyle(document.documentElement).getPropertyValue('--display').trim() || 'sans-serif';
    try {
      await document.fonts.load(`600 40px ${display}`);
    } catch {
      /* fall back to the system face */
    }
    if (disposed) return;

    books = pairs.map(({ card, visual }, index) => {
      const title = card.querySelector('h3')?.textContent?.trim() ?? '';
      const category = card.dataset.category ?? '';
      const accent = /project-(blue|cyan|violet)/.exec(card.className)?.[1] ?? 'blue';
      const cover = COVER_BY_ACCENT[accent] ?? COVER_BY_ACCENT.blue;

      const coverTex = makeCoverTexture(title, category, index, cover, display);
      const front = new MeshStandardMaterial({ map: coverTex, roughness: 0.62, metalness: 0 });
      const cloth = new MeshStandardMaterial({ color: cover, roughness: 0.8, metalness: 0 });
      const pages = new MeshStandardMaterial({ color: PAGE_COLOR, roughness: 0.95, metalness: 0 });
      const geometry = new BoxGeometry(BOOK_W, BOOK_H, BOOK_D);
      // BoxGeometry face order: +x, -x, +y, -y, +z (front cover), -z (back cover)
      const mesh = new Mesh(geometry, [pages, cloth, pages, pages, front, cloth]);
      const halo = new Mesh(haloGeo, haloMat);
      halo.position.z = -0.3;

      const group = new Group();
      group.rotation.order = 'YXZ';
      group.add(mesh, halo);
      group.visible = false;
      scene.add(group);

      const state = { y: 0, x: 0, lift: 0, scale: 1 };
      return {
        card,
        visual,
        group,
        seed: index * 1.37 + 0.6,
        cur: { ...state },
        tgt: { ...state },
        disposables: [front, cloth, pages],
        textures: [coverTex],
        geometry,
      };
    });

    stage.addEventListener('pointermove', onPointerMove, { passive: true });
    stage.addEventListener('pointerleave', onPointerLeave);
    stage.addEventListener('focusin', onFocusIn);
    stage.addEventListener('focusout', onFocusOut);
    document.addEventListener('visibilitychange', onVisibility);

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
    io?.disconnect();
    ro?.disconnect();
    stage.removeEventListener('pointermove', onPointerMove);
    stage.removeEventListener('pointerleave', onPointerLeave);
    stage.removeEventListener('focusin', onFocusIn);
    stage.removeEventListener('focusout', onFocusOut);
    document.removeEventListener('visibilitychange', onVisibility);

    books.forEach((b) => {
      b.geometry.dispose();
      b.disposables.forEach((m) => m.dispose());
      b.textures.forEach((t) => t.dispose());
    });
    haloGeo.dispose();
    haloMat.dispose();
    haloTex.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
    stage.classList.remove('has-3d-books');
  };
}
