const MIN_SCALE = 0.25;
const MAX_SCALE = 8;
const CONTAINER = '.docusaurus-mermaid-container';

const ZH = typeof document !== 'undefined' && document.documentElement.lang.toLowerCase().startsWith('zh');
const TXT = ZH
  ? {
      fallbackTitle: '图表预览',
      dialogLabel: '图表全屏预览',
      zoomOut: '缩小',
      reset: '重置缩放',
      zoomIn: '放大',
      close: '关闭预览',
      hintDesktop: '滚轮 / 双击缩放 · 拖拽移动 · Esc 关闭',
      hintMobile: '双指缩放 · 拖拽移动',
      clickToZoom: '点击放大',
      zoomAria: (title: string) => `放大查看图表：${title}`,
      zoomBtn: '放大',
      zoomBtnAria: '全屏查看图表',
    }
  : {
      fallbackTitle: 'Diagram preview',
      dialogLabel: 'Full-screen diagram preview',
      zoomOut: 'Zoom out',
      reset: 'Reset zoom',
      zoomIn: 'Zoom in',
      close: 'Close preview',
      hintDesktop: 'Scroll / double-click to zoom · drag to pan · Esc to close',
      hintMobile: 'Pinch to zoom · drag to pan',
      clickToZoom: 'Click to zoom',
      zoomAria: (title: string) => `Zoom in on diagram: ${title}`,
      zoomBtn: 'Zoom',
      zoomBtnAria: 'View diagram full screen',
    };

function clamp(value: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, value));
}

function headingFor(el: HTMLElement): string {
  let node: HTMLElement | null = el;
  while (node && node !== document.body) {
    let sib = node.previousElementSibling as HTMLElement | null;
    while (sib) {
      if (/^H[1-4]$/.test(sib.tagName)) return sib.textContent?.trim() || TXT.fallbackTitle;
      sib = sib.previousElementSibling as HTMLElement | null;
    }
    node = node.parentElement;
  }
  const h1 = document.querySelector('.markdown h1, article h1');
  return h1?.textContent?.trim() || TXT.fallbackTitle;
}

type Lightbox = {
  box: HTMLDivElement;
  stage: HTMLDivElement;
  canvas: HTMLDivElement;
  content: HTMLDivElement;
  title: HTMLParagraphElement;
  level: HTMLButtonElement;
  open: (container: HTMLElement) => void;
};

let lightbox: Lightbox | null = null;

function buildLightbox(): Lightbox {
  const box = document.createElement('div');
  box.className = 'mermaid-lightbox';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-hidden', 'true');
  box.setAttribute('aria-label', TXT.dialogLabel);
  box.innerHTML =
    '<div class="mermaid-lightbox-bar">' +
    '<p class="mermaid-lightbox-title" data-mermaid-title></p>' +
    '<div class="mermaid-lightbox-tools">' +
    `<button type="button" class="mermaid-tool" data-mermaid-zoom="out" aria-label="${TXT.zoomOut}">−</button>` +
    `<button type="button" class="mermaid-tool mermaid-tool-level" data-mermaid-fit aria-label="${TXT.reset}">100%</button>` +
    `<button type="button" class="mermaid-tool" data-mermaid-zoom="in" aria-label="${TXT.zoomIn}">+</button>` +
    `<button type="button" class="mermaid-tool mermaid-tool-close" data-mermaid-close aria-label="${TXT.close}">✕</button>` +
    '</div></div>' +
    '<div class="mermaid-lightbox-stage" data-mermaid-stage>' +
    '<div class="mermaid-lightbox-canvas" data-mermaid-canvas>' +
    '<div class="mermaid-lightbox-content" data-mermaid-content></div>' +
    '</div>' +
    `<p class="mermaid-lightbox-hint"><span class="mermaid-hint-desktop">${TXT.hintDesktop}</span><span class="mermaid-hint-mobile">${TXT.hintMobile}</span></p>` +
    '</div>';
  document.body.appendChild(box);

  const title = box.querySelector('[data-mermaid-title]') as HTMLParagraphElement;
  const level = box.querySelector('[data-mermaid-fit]') as HTMLButtonElement;
  const stage = box.querySelector('[data-mermaid-stage]') as HTMLDivElement;
  const canvas = box.querySelector('[data-mermaid-canvas]') as HTMLDivElement;
  const content = box.querySelector('[data-mermaid-content]') as HTMLDivElement;

  let lastFocus: HTMLElement | null = null;
  let fitScale = 1;
  let scale = 1;
  let tx = 0;
  let ty = 0;
  const pointers = new Map<number, {x: number; y: number}>();
  let drag: {x: number; y: number; tx: number; ty: number; moved: boolean} | null = null;
  let pinch: {dist: number; midX: number; midY: number} | null = null;
  let suppressClick = false;

  function apply() {
    canvas.style.transform = `translate3d(${tx}px,${ty}px,0) scale(${scale})`;
    level.textContent = `${Math.round((scale / fitScale) * 100)}%`;
  }

  function fit() {
    canvas.style.transform = 'none';
    const pad = 48;
    const availW = Math.max(120, stage.clientWidth - pad * 2);
    const availH = Math.max(120, stage.clientHeight - pad * 2);
    const w = content.offsetWidth || 1;
    const h = content.offsetHeight || 1;
    fitScale = clamp(Math.min(availW / w, availH / h), 0.1, 2.6);
    scale = fitScale;
    tx = 0;
    ty = 0;
    apply();
  }

  function zoomBy(factor: number, clientX?: number, clientY?: number) {
    const next = clamp(scale * factor, MIN_SCALE, MAX_SCALE);
    if (Math.abs(next - scale) < 0.0001) return;
    if (typeof clientX === 'number' && typeof clientY === 'number') {
      const rect = stage.getBoundingClientRect();
      const ox = clientX - rect.left - rect.width / 2;
      const oy = clientY - rect.top - rect.height / 2;
      const k = next / scale;
      tx = ox - (ox - tx) * k;
      ty = oy - (oy - ty) * k;
    }
    scale = next;
    apply();
  }

  function distance(a: {x: number; y: number}, b: {x: number; y: number}) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function close() {
    if (!box.classList.contains('is-open')) return;
    box.classList.remove('is-open');
    box.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('mermaid-zoom-open');
    lastFocus?.focus();
  }

  function open(container: HTMLElement) {
    lastFocus = document.activeElement as HTMLElement | null;
    title.textContent = headingFor(container);
    content.textContent = '';
    const svg = container.querySelector('svg');
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.removeAttribute('style');
    clone.style.maxWidth = 'none';
    clone.style.display = 'block';
    const vb = svg.viewBox?.baseVal;
    if (vb && vb.width) {
      clone.setAttribute('width', String(vb.width));
      clone.setAttribute('height', String(vb.height));
      clone.style.width = `${vb.width}px`;
      clone.style.height = `${vb.height}px`;
    }
    content.appendChild(clone);
    document.body.classList.add('mermaid-zoom-open');
    box.classList.add('is-open');
    box.setAttribute('aria-hidden', 'false');
    fit();
    (box.querySelector('[data-mermaid-close]') as HTMLButtonElement).focus();
  }

  box.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('[data-mermaid-close]')) {
      close();
      return;
    }
    const zoomBtn = target.closest('[data-mermaid-zoom]') as HTMLElement | null;
    if (zoomBtn) {
      zoomBy(zoomBtn.getAttribute('data-mermaid-zoom') === 'in' ? 1.25 : 0.8);
      return;
    }
    if (target.closest('[data-mermaid-fit]')) fit();
  });

  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      zoomBy(Math.exp(-e.deltaY * 0.0016), e.clientX, e.clientY);
    },
    {passive: false},
  );

  stage.addEventListener('dblclick', (e) => {
    if (scale > fitScale * 1.5) fit();
    else zoomBy((fitScale * 2.6) / scale, e.clientX, e.clientY);
  });

  stage.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
    try {
      stage.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    suppressClick = false;
    if (pointers.size === 1) {
      drag = {x: e.clientX, y: e.clientY, tx, ty, moved: false};
      pinch = null;
      stage.classList.add('is-dragging');
    } else if (pointers.size === 2) {
      const pts = [...pointers.values()];
      pinch = {
        dist: distance(pts[0], pts[1]),
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
      };
      drag = null;
    }
  });

  stage.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
    if (pointers.size >= 2 && pinch) {
      const pts = [...pointers.values()].slice(0, 2);
      const dist = distance(pts[0], pts[1]);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      if (pinch.dist > 0) zoomBy(dist / pinch.dist, midX, midY);
      tx += midX - pinch.midX;
      ty += midY - pinch.midY;
      pinch.dist = dist;
      pinch.midX = midX;
      pinch.midY = midY;
      suppressClick = true;
      apply();
      return;
    }
    if (drag && pointers.size === 1) {
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) > 3) {
        drag.moved = true;
        suppressClick = true;
      }
      if (drag.moved) {
        tx = drag.tx + dx;
        ty = drag.ty + dy;
        apply();
      }
    }
  });

  function release(e: PointerEvent) {
    pointers.delete(e.pointerId);
    if (pointers.size === 1) {
      const rest = [...pointers.values()][0];
      drag = {x: rest.x, y: rest.y, tx, ty, moved: true};
      pinch = null;
    } else if (pointers.size === 0) {
      drag = null;
      pinch = null;
      stage.classList.remove('is-dragging');
    }
  }

  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);

  stage.addEventListener('click', (e) => {
    const suppressed = suppressClick;
    suppressClick = false;
    if (suppressed) return;
    if ((e.target as HTMLElement).closest('[data-mermaid-content]')) return;
    close();
  });

  document.addEventListener('keydown', (e) => {
    if (!box.classList.contains('is-open')) return;
    if (e.key === 'Escape') {
      close();
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      zoomBy(1.25);
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      zoomBy(0.8);
    } else if (e.key === '0') {
      e.preventDefault();
      fit();
    } else if (e.key === 'Tab') {
      const focusable = [...box.querySelectorAll<HTMLButtonElement>('button')];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  window.addEventListener('resize', () => {
    if (box.classList.contains('is-open')) fit();
  });

  return {box, stage, canvas, content, title, level, open};
}

type EnhancedContainer = HTMLElement & {__mermaidZoomBound?: boolean};

function positionButton(container: EnhancedContainer) {
  const svg = container.querySelector('svg');
  const btn = container.querySelector<HTMLElement>('.mermaid-zoom-btn');
  if (!svg || !btn) return;
  const containerRect = container.getBoundingClientRect();
  const svgRect = svg.getBoundingClientRect();
  btn.style.right = `${Math.max(0, Math.round(containerRect.right - svgRect.right))}px`;
}

function enhance(container: EnhancedContainer) {
  const svg = container.querySelector('svg');
  if (!svg) return;
  container.dataset.mermaidZoom = 'true';
  container.classList.add('mermaid-zoomable');
  container.setAttribute('role', 'button');
  container.setAttribute('tabindex', '0');
  container.setAttribute('title', TXT.clickToZoom);
  container.setAttribute('aria-label', TXT.zoomAria(headingFor(container)));

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'mermaid-zoom-btn';
  btn.textContent = TXT.zoomBtn;
  btn.setAttribute('aria-label', TXT.zoomBtnAria);
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    (lightbox ??= buildLightbox()).open(container);
  });
  container.appendChild(btn);
  requestAnimationFrame(() => positionButton(container));

  if (container.__mermaidZoomBound) return;
  container.__mermaidZoomBound = true;
  container.addEventListener('click', () => {
    (lightbox ??= buildLightbox()).open(container);
  });
  container.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      (lightbox ??= buildLightbox()).open(container);
    }
  });
}

function scan() {
  document.querySelectorAll<EnhancedContainer>(CONTAINER).forEach((container) => {
    if (!container.dataset.mermaidZoom || !container.querySelector('.mermaid-zoom-btn')) {
      enhance(container);
    }
  });
}

if (typeof document !== 'undefined') {
  scan();
  const observer = new MutationObserver(() => scan());
  observer.observe(document.body, {childList: true, subtree: true});
  window.addEventListener('resize', () => {
    document.querySelectorAll<EnhancedContainer>(CONTAINER).forEach(positionButton);
  });
}
