import '../styles/works-books.css';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

document.documentElement.classList.add('js-ready');
document.documentElement.dataset.motionReady = 'true';

// ── Active section indicator for desktop/mobile nav ──────────────────
let navCleanup: (() => void) | undefined;
const initActiveNav = () => {
  navCleanup?.();
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('.desktop-nav a, .mobile-menu a'));
  if (!links.length || !('IntersectionObserver' in window)) return;
  const map = new Map<string, HTMLAnchorElement[]>();
  links.forEach(link => {
    const id = link.getAttribute('href')?.split('#')[1];
    if (!id) return;
    map.set(id, [...(map.get(id) ?? []), link]);
  });
  const setActive = (id: string) => {
    links.forEach(link => {
      const linkId = link.getAttribute('href')?.split('#')[1];
      if (linkId === id) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });
  };
  const observer = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        setActive(entry.target.id);
        window.dispatchEvent(
          new CustomEvent('section:change', {
            detail: { sectionId: entry.target.id },
          })
        );
      }
    });
  }, { rootMargin: '-45% 0px -45% 0px' });
  map.forEach((_, id) => {
    const section = document.getElementById(id);
    if (section) observer.observe(section);
  });
  navCleanup = () => { observer.disconnect(); links.forEach(l => l.removeAttribute('aria-current')); };
};

let cleanup: (() => void) | undefined;
let booksCleanup: (() => void) | undefined;
let booksToken = 0;

const init = () => {
  cleanup?.();
  initActiveNav();
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ctx = gsap.context(() => {

    // ── Mobile menu ───────────────────────────────────────────────────
    const menuButton = document.querySelector<HTMLElement>('[data-menu-toggle]');
    const mobileMenu = document.querySelector<HTMLElement>('[data-mobile-menu]');
    const setMenu = (open: boolean) => {
      if (!menuButton || !mobileMenu) return;
      menuButton.setAttribute('aria-expanded', String(open));
      menuButton.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
      mobileMenu.classList.toggle('is-open', open);
      document.body.classList.toggle('menu-open', open);
    };
    const toggleMenu = () => setMenu(menuButton?.getAttribute('aria-expanded') !== 'true');
    const onMenuKeydown = (event: KeyboardEvent) => {
      if (!menuButton || !mobileMenu || menuButton.getAttribute('aria-expanded') !== 'true') return;
      if (event.key === 'Escape') { event.preventDefault(); setMenu(false); menuButton.focus(); return; }
      if (event.key !== 'Tab') return;
      const focusables = [menuButton, ...Array.from(mobileMenu.querySelectorAll<HTMLElement>('a[href], button'))].filter(el => el.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0]; const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    menuButton?.addEventListener('click', toggleMenu);
    document.addEventListener('keydown', onMenuKeydown);
    mobileMenu?.querySelectorAll('a').forEach(link => link.addEventListener('click', () => setMenu(false)));
    const menuCleanup = () => document.removeEventListener('keydown', onMenuKeydown);

    // ── Lightweight 3D tilt for project cards (no React island) ───────
    const tiltCleanups: (() => void)[] = [];
    if (!reduceMotion && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
      document.querySelectorAll<HTMLElement>('[data-project-tilt]').forEach((el) => {
        const onMove = (e: PointerEvent) => {
          const rect = el.getBoundingClientRect();
          const px = (e.clientX - rect.left) / rect.width - 0.5;
          const py = (e.clientY - rect.top) / rect.height - 0.5;
          el.style.transform = `perspective(900px) rotateX(${(-py * 7).toFixed(2)}deg) rotateY(${(px * 7).toFixed(2)}deg)`;
        };
        const onLeave = () => {
          el.style.transform = '';
        };
        el.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
        el.addEventListener('pointermove', onMove);
        el.addEventListener('pointerleave', onLeave);
        tiltCleanups.push(() => {
          el.removeEventListener('pointermove', onMove);
          el.removeEventListener('pointerleave', onLeave);
          el.style.transform = '';
        });
      });
    }

    // ── Drag carousel (pointer only — no wheel scroll) ────────────────
    const gallery    = document.querySelector<HTMLElement>('[data-drag-gallery]');
    const galleryTrack = gallery?.querySelector<HTMLElement>('[data-gallery-track]');
    const galleryCards = gallery ? Array.from(gallery.querySelectorAll<HTMLElement>('[data-gallery-card]')) : [];
    const galleryProgress = gallery?.querySelector<HTMLElement>('[data-gallery-progress]');
    let galleryCleanup: (() => void) | undefined;

    if (gallery && galleryTrack && galleryCards.length > 0) {
      const isMobile = () => window.matchMedia('(max-width: 640px)').matches;
      const state = { x: -Math.min(window.innerWidth * (isMobile() ? 0.48 : 0.11), 160) };
      let velocity = 0, lastX = 0, lastTime = 0;
      let pointerId: number | null = null;
      let dragging = false, stepping = false;
      let settleTween: gsap.core.Tween | undefined;
      let settleTarget = 0;
      let dragDistance = 0;

      const cardStep = () => {
        const ch = galleryTrack.children;
        const a = ch[0] as HTMLElement | undefined;
        const b = ch[1] as HTMLElement | undefined;
        return Math.abs(a && b ? b.offsetLeft - a.offsetLeft : a?.offsetWidth ?? 0);
      };

      const recycleTrack = () => {
        const step = cardStep();
        if (!Number.isFinite(step) || step <= 0) return;
        let g = 0;
        while (state.x < -step && g++ < 100) { const f = galleryTrack.firstElementChild; if (!f) break; galleryTrack.append(f); state.x += step; }
        g = 0;
        while (state.x > 0 && g++ < 100) { const l = galleryTrack.lastElementChild; if (!l) break; galleryTrack.prepend(l); state.x -= step; }
      };

      const galleryDots = gallery ? Array.from(gallery.querySelectorAll<HTMLButtonElement>('[data-gallery-dot]')) : [];

      const renderPosition = () => {
        gsap.set(galleryTrack, { x: state.x });
        const nearest = galleryCards.reduce((best, card) => {
          const center = card.offsetLeft + card.offsetWidth / 2 + state.x;
          const dist   = Math.abs(center - gallery.clientWidth * 0.32);
          return dist < best.dist ? { idx: Number(card.dataset.index ?? 0), dist } : best;
        }, { idx: 0, dist: Infinity });
        if (galleryProgress) galleryProgress.textContent = `${String(nearest.idx + 1).padStart(2,'0')} / ${String(galleryCards.length).padStart(2,'0')}`;
        galleryDots.forEach((dot) => {
          const active = Number(dot.dataset.galleryDot ?? -1) === nearest.idx;
          dot.classList.toggle('is-active', active);
          dot.setAttribute('aria-selected', active ? 'true' : 'false');
        });
      };

      const setPosition = (v: number) => { state.x = v; recycleTrack(); renderPosition(); };

      // 3-D cylinder + elastic drag transform (batch DOM reads before writes)
      const applyDragTransform = () => {
        const galleryWidth = gallery.clientWidth;
        const mid = gallery.getBoundingClientRect().left + galleryWidth * 0.5;
        const denom = galleryWidth * 0.45;
        const ratios = galleryCards.map(card => {
          const cr = card.getBoundingClientRect();
          return Math.max(-1.5, Math.min(1.5, (cr.left + cr.width / 2 - mid) / denom));
        });
        galleryCards.forEach((card, i) => {
          const ratio = ratios[i];
          gsap.set(card, { rotateY: ratio * 14, z: -Math.abs(ratio) * 36, overwrite: 'auto' });
        });
      };

      const resetDragTransform = () => {
        const galleryWidth = gallery.clientWidth;
        const mid = gallery.getBoundingClientRect().left + galleryWidth * 0.5;
        const denom = galleryWidth * 0.45;
        const ratios = galleryCards.map(card => {
          const cr = card.getBoundingClientRect();
          return Math.max(-1.5, Math.min(1.5, (cr.left + cr.width / 2 - mid) / denom));
        });
        galleryCards.forEach((card, i) => {
          const ratio = ratios[i];
          gsap.killTweensOf(card);
          gsap.to(card, { rotateY: ratio * 14, x: 0, y: 0, z: -Math.abs(ratio) * 36, scale: 1, duration: 0.42, ease: 'power2.out', overwrite: 'auto' });
        });
      };

      const snapToNearest = () => {
        stepping = false;
        const target = galleryCards.reduce((best, card) => {
          const desired = gallery.clientWidth * 0.32 - (card.offsetLeft + card.offsetWidth / 2);
          return Math.abs(desired - state.x) < Math.abs(best - state.x) ? desired : best;
        }, state.x);
        settleTween?.kill();
        settleTarget = target;
        settleTween = gsap.to(state, { x: target, duration: 0.65, ease: 'power3.out', onUpdate: () => setPosition(state.x), onComplete: resetDragTransform });
      };

      const animateTo = (target: number) => {
        settleTween?.kill(); settleTarget = target; stepping = true;
        settleTween = gsap.to(state, {
          x: target, duration: 0.55, ease: 'power3.out',
          onUpdate: renderPosition,
          onComplete: () => { stepping = false; setPosition(state.x); resetDragTransform(); },
        });
      };

      const stepGallery = (dir: number) => {
        if (dragging) return;
        if (stepping) { settleTween?.kill(); state.x = settleTarget; setPosition(state.x); resetDragTransform(); stepping = false; }
        const step = cardStep();
        if (!step) return;
        if (dir > 0) { const f = galleryTrack.firstElementChild; if (!f) return; galleryTrack.append(f); state.x += step; }
        else { const l = galleryTrack.lastElementChild; if (!l) return; galleryTrack.prepend(l); state.x -= step; }
        renderPosition();
        animateTo(state.x - dir * step);
      };

      // Inertia via gsap ticker
      let rafActive = false;
      const tick = () => {
        if (!rafActive || dragging) return;
        if (Math.abs(velocity) > 0.08) { setPosition(state.x + velocity); velocity *= 0.94; applyDragTransform(); }
        else { rafActive = false; gsap.ticker.remove(tick); snapToNearest(); }
      };

      const focusCardByIndex = (targetIdx: number) => {
        if (dragging || document.documentElement.classList.contains('work-detail-open')) return;
        const targetCard = galleryCards.find((c) => Number(c.dataset.index ?? -1) === targetIdx);
        if (!targetCard) return;
        const desired = gallery.clientWidth * 0.32 - (targetCard.offsetLeft + targetCard.offsetWidth / 2);
        animateTo(desired);
      };

      // Pointer drag handlers (axis-locked: vertikal -> lepas agar native scroll section, horizontal -> drag slider)
      let startX = 0, startY = 0, axis: 'x' | 'y' | null = null;
      const pointerDown = (e: PointerEvent) => {
        if (document.documentElement.classList.contains('work-detail-open')) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if ((e.target as HTMLElement | null)?.closest('[data-gallery-prev],[data-gallery-next],[data-gallery-nav]')) return;
        pointerId = e.pointerId; dragging = true; stepping = false; dragDistance = 0; axis = null;
        startX = e.clientX; startY = e.clientY;
        settleTween?.kill(); rafActive = false; gsap.ticker.remove(tick);
        gallery.setPointerCapture(e.pointerId);
        lastX = e.clientX; lastTime = performance.now(); velocity = 0;
        galleryCards.forEach(c => gsap.killTweensOf(c));
        gsap.killTweensOf(galleryTrack);
      };
      const pointerMove = (e: PointerEvent) => {
        if (!dragging || e.pointerId !== pointerId) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!axis) {
          if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
          axis = Math.abs(dy) > Math.abs(dx) ? 'y' : 'x'; // isolasi: vertikal dominan => jangan geser slider
          if (axis === 'y') {
            dragging = false; pointerId = null; axis = null;
            try { gallery.releasePointerCapture(e.pointerId); } catch {}
            gallery.classList.remove('is-dragging');
            return; // biarkan native vertical scroll (section #work) bekerja normal
          }
          gallery.classList.add('is-dragging');
        }
        if (axis !== 'x') return;
        if (e.cancelable) e.preventDefault();
        const now = performance.now();
        const delta = e.clientX - lastX;
        dragDistance += Math.abs(delta);
        velocity = delta / Math.max(8, now - lastTime) * 16;
        setPosition(state.x + delta * 1.18);
        applyDragTransform();
        lastX = e.clientX; lastTime = now;
      };
      const pointerUp = (e: PointerEvent) => {
        if (e.pointerId !== pointerId) return;
        const wasDragging = dragging && axis === 'x';
        dragging = false; pointerId = null; axis = null;
        try { gallery.releasePointerCapture(e.pointerId); } catch {}
        gallery.classList.remove('is-dragging');
        if (wasDragging) { rafActive = true; gsap.ticker.add(tick); }
      };
      const onClickCapture = (e: MouseEvent) => { if (dragDistance > 6) { e.preventDefault(); e.stopPropagation(); } };
      const onKeydown = (e: KeyboardEvent) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        if ((e.target as HTMLElement | null)?.closest('input,textarea,select,[contenteditable]')) return;
        e.preventDefault(); stepGallery(e.key === 'ArrowRight' ? 1 : -1);
      };
      const onFocusIn = (e: FocusEvent) => {
        const card = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-gallery-card]');
        if (!card || dragging) return;
        const gb = gallery.getBoundingClientRect(); const cb = card.getBoundingClientRect();
        if (cb.left >= gb.left && cb.right <= gb.right) return;
        stepGallery(cb.left < gb.left ? -1 : 1);
      };
      const onResize = () => { if (!dragging) { setPosition(state.x); resetDragTransform(); } };

      const prevBtn = gallery.querySelector<HTMLButtonElement>('[data-gallery-prev]');
      const nextBtn = gallery.querySelector<HTMLButtonElement>('[data-gallery-next]');
      gallery.addEventListener('pointerdown', pointerDown);
      gallery.addEventListener('pointermove', pointerMove);
      gallery.addEventListener('pointerup', pointerUp);
      gallery.addEventListener('pointercancel', pointerUp);
      gallery.addEventListener('click', onClickCapture, true);
      gallery.addEventListener('keydown', onKeydown);
      gallery.addEventListener('focusin', onFocusIn);
      prevBtn?.addEventListener('click', () => stepGallery(-1));
      nextBtn?.addEventListener('click', () => stepGallery(1));
      const dotHandlers: Array<[HTMLButtonElement, () => void]> = [];
      galleryDots.forEach((dot) => {
        const handler = () => focusCardByIndex(Number(dot.dataset.galleryDot ?? 0));
        dot.addEventListener('click', handler);
        dotHandlers.push([dot, handler]);
      });
      window.addEventListener('resize', onResize);
      setPosition(state.x); resetDragTransform();

      galleryCleanup = () => {
        rafActive = false; gsap.ticker.remove(tick); settleTween?.kill();
        dotHandlers.forEach(([dot, handler]) => dot.removeEventListener('click', handler));
        gallery.removeEventListener('pointerdown', pointerDown);
        gallery.removeEventListener('pointermove', pointerMove);
        gallery.removeEventListener('pointerup', pointerUp);
        gallery.removeEventListener('pointercancel', pointerUp);
        gallery.removeEventListener('click', onClickCapture, true);
        gallery.removeEventListener('keydown', onKeydown);
        gallery.removeEventListener('focusin', onFocusIn);
        window.removeEventListener('resize', onResize);
      };
    }

    // ── 3D book covers for the Works carousel (deferred so Hero LCP/TTI stays fast) ──
    const workStage = document.querySelector<HTMLElement>('[data-drag-gallery]');
    let booksLoaderCleanup: (() => void) | undefined;
    if (workStage) {
      const token = ++booksToken;
      let started = false;
      const loadBooks3D = () => {
        if (started || token !== booksToken || !workStage.isConnected) return;
        started = true;
        booksLoaderCleanup?.();
        booksLoaderCleanup = undefined;
        import('./work-books-3d')
          .then(({ initWorkBooks3D }) => {
            if (token !== booksToken || !workStage.isConnected) return;
            booksCleanup?.();
            booksCleanup = initWorkBooks3D(workStage);
          })
          .catch(() => {});
      };

      const onSectionChange = (e: Event) => {
        const id = (e as CustomEvent<{ sectionId?: string }>).detail?.sectionId;
        if (id === 'about' || id === 'work') loadBooks3D();
      };
      window.addEventListener('section:change', onSectionChange);

      let io: IntersectionObserver | undefined;
      if ('IntersectionObserver' in window) {
        io = new IntersectionObserver(
          (entries) => {
            if (entries.some((entry) => entry.isIntersecting)) loadBooks3D();
          },
          { rootMargin: '300px 0px' }
        );
        io.observe(workStage);
      }

      const idleId =
        typeof window.requestIdleCallback === 'function'
          ? window.requestIdleCallback(loadBooks3D, { timeout: 2200 })
          : globalThis.setTimeout(loadBooks3D, 1200);

      booksLoaderCleanup = () => {
        window.removeEventListener('section:change', onSectionChange);
        io?.disconnect();
        if (typeof window.cancelIdleCallback === 'function' && typeof window.requestIdleCallback === 'function') {
          window.cancelIdleCallback(idleId);
        } else {
          globalThis.clearTimeout(idleId);
        }
      };
    }

    // ── Section-reactive background state ─────────────────────────────
    if (!document.documentElement.dataset.section) {
      document.documentElement.dataset.section = 'hero';
    }
    const onSectionChange = (e: Event) => {
      const sectionId = (e as CustomEvent<{ sectionId?: string }>).detail?.sectionId;
      if (sectionId) document.documentElement.dataset.section = sectionId;
    };
    window.addEventListener('section:change', onSectionChange);

    // ── Cursor glow & dot-matrix spotlight ────────────────────────────
    let cursorCleanup: (() => void) | undefined;
    if (window.matchMedia('(pointer:fine)').matches) {
      const glow = document.querySelector<HTMLElement>('[data-cursor-glow]');
      const gridSpotlight = document.querySelector<HTMLElement>('[data-grid-spotlight]');
      let glowVisible = false;
      const moveX = glow ? gsap.quickTo(glow, 'x', { duration: 0.65, ease: 'power2.out' }) : null;
      const moveY = glow ? gsap.quickTo(glow, 'y', { duration: 0.65, ease: 'power2.out' }) : null;
      const spotPos = { x: window.innerWidth * 0.5, y: window.innerHeight * 0.5 };
      const spotX = gridSpotlight
        ? gsap.quickTo(spotPos, 'x', {
            duration: 0.35,
            ease: 'power2.out',
            onUpdate: () => gridSpotlight.style.setProperty('--cursor-x', `${spotPos.x.toFixed(1)}px`),
          })
        : null;
      const spotY = gridSpotlight
        ? gsap.quickTo(spotPos, 'y', {
            duration: 0.35,
            ease: 'power2.out',
            onUpdate: () => gridSpotlight.style.setProperty('--cursor-y', `${spotPos.y.toFixed(1)}px`),
          })
        : null;
      const move = (e: PointerEvent) => {
        if (!glowVisible) {
          glowVisible = true;
          if (glow) gsap.set(glow, { opacity: 1 });
          gridSpotlight?.classList.add('is-visible');
        }
        moveX?.(e.clientX);
        moveY?.(e.clientY);
        spotX?.(e.clientX);
        spotY?.(e.clientY);
      };
      const leaveViewport = () => {
        glowVisible = false;
        if (glow) gsap.to(glow, { opacity: 0, duration: 0.3 });
        gridSpotlight?.classList.remove('is-visible');
      };
      window.addEventListener('pointermove', move, { passive: true });
      document.addEventListener('pointerleave', leaveViewport);
      document.querySelectorAll<HTMLElement>('.magnetic').forEach(el => {
        const enter = (e: PointerEvent) => { const b = el.getBoundingClientRect(); gsap.to(el, { x: (e.clientX - b.left - b.width / 2) * 0.12, y: (e.clientY - b.top - b.height / 2) * 0.18, duration: 0.35 }); };
        const leave = () => gsap.to(el, { x: 0, y: 0, duration: 0.6, ease: 'elastic.out(1,.45)' });
        el.addEventListener('pointermove', enter);
        el.addEventListener('pointerleave', leave);
      });
      cursorCleanup = () => {
        window.removeEventListener('section:change', onSectionChange);
        window.removeEventListener('pointermove', move);
        document.removeEventListener('pointerleave', leaveViewport);
      };
    } else {
      cursorCleanup = () => window.removeEventListener('section:change', onSectionChange);
    }

    // ── Reduced motion: tampilkan semua, tanpa animasi/Observer ───────
    if (reduceMotion) {
      document.documentElement.classList.remove('is-fullpage');
      document.querySelectorAll<HTMLElement>('.project-card, .reveal-up, [data-reveal-text]').forEach(el => { el.style.opacity = '1'; el.style.transform = 'none'; });
      cleanup = () => { booksLoaderCleanup?.(); menuCleanup(); galleryCleanup?.(); cursorCleanup?.(); ctx.revert(); };
      return;
    }

    // ── Homepage fullpage (Desktop only >=1024px via matchMedia; Mobile = native scroll) ─
    // GSAP Observer + overflow-hidden hanya di desktop.
    const fullpageRoot = document.querySelector<HTMLElement>('main[data-fullpage], main[data-snap-scroll]');
    if (fullpageRoot) {
      let fullpage: { destroy: () => void } | undefined;
      let disposed = false;
      import('./fullpage').then(({ initFullpage }) => {
        if (!disposed) fullpage = initFullpage(fullpageRoot);
      }).catch(() => {});
      cleanup = () => {
        disposed = true;
        booksLoaderCleanup?.();
        menuCleanup(); galleryCleanup?.(); cursorCleanup?.();
        fullpage?.destroy();
        ctx.revert();
      };
      return;
    }

    // ── Non-homepage: Lenis + ScrollTrigger reveals ───────────────────
    document.documentElement.classList.remove('is-fullpage');
    let lenisInstance: { destroy: () => void } | undefined;
    let rafFn: ((t: number) => void) | undefined;
    let disposed = false;
    import('lenis').then(({ default: Lenis }) => {
      if (disposed) return;
      const lenis = new Lenis({ duration: 0.86, smoothWheel: true, wheelMultiplier: 0.82 });
      lenis.on('scroll', ScrollTrigger.update);
      rafFn = (t: number) => lenis.raf(t * 1000);
      gsap.ticker.add(rafFn);
      lenisInstance = lenis;
      gsap.delayedCall(0.15, () => ScrollTrigger.refresh());
    }).catch(() => {});

    gsap.utils.toArray<HTMLElement>('.reveal-up, [data-reveal-text]').forEach(el => {
      gsap.to(el, { opacity: 1, y: 0, duration: 0.85, ease: 'power3.out', scrollTrigger: { trigger: el, start: 'top 88%', once: true } });
    });
    const workSection = document.querySelector<HTMLElement>('#work');
    if (workSection) {
      const cards = Array.from(workSection.querySelectorAll<HTMLElement>('.project-card'));
      ScrollTrigger.create({
        trigger: workSection, start: 'top 80%', once: true,
        onEnter: () => gsap.to(cards, { opacity: 1, y: 0, duration: 0.65, ease: 'power3.out', stagger: 0.07 }),
      });
    }

    cleanup = () => {
      disposed = true;
      booksLoaderCleanup?.();
      menuCleanup(); galleryCleanup?.(); cursorCleanup?.();
      ctx.revert();
      lenisInstance?.destroy();
      if (rafFn) gsap.ticker.remove(rafFn);
    };
  });
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
