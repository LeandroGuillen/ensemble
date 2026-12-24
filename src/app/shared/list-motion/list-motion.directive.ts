import { Directive, ElementRef, Input, Injectable, Injector, OnChanges, OnDestroy, SimpleChanges, afterNextRender, inject } from '@angular/core';

const DURATION = 240;
const MAX_VISIBLE = 60;
const NEAR = 32;
const KEY = 'data-list-motion-key';

type ItemKey = string | number | boolean;
type Bounds = Pick<DOMRectReadOnly, 'top' | 'bottom' | 'left' | 'right'>;

interface Snapshot {
  node: HTMLElement;
  rect: DOMRectReadOnly;
  opacity: number;
  copy?: HTMLElement;
}

interface Frame {
  bounds: Bounds;
  cards: Map<string, Snapshot>;
  leavingCards: number;
  styles: HTMLStyleElement[];
}

interface Effect {
  node: HTMLElement;
  frames: Keyframe[];
  delay?: number;
  leaving?: string;
  rect?: DOMRectReadOnly;
}

/** Clip to the page's scroll viewport and to any enclosing clipped pane. */
function listViewport(host: HTMLElement): Bounds {
  const bounds = { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight };
  for (let node: HTMLElement | null = host; node; node = node.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(node);
    if (overflowX === 'visible' && overflowY === 'visible') continue;
    const rect = node.getBoundingClientRect();
    if (overflowX !== 'visible') {
      bounds.left = Math.max(bounds.left, rect.left);
      bounds.right = Math.min(bounds.right, rect.right);
    }
    if (overflowY !== 'visible') {
      bounds.top = Math.max(bounds.top, rect.top);
      bounds.bottom = Math.min(bounds.bottom, rect.bottom);
    }
  }
  return bounds;
}

function near(rect: DOMRectReadOnly, bounds: Bounds): boolean {
  return bounds.bottom > bounds.top && bounds.right > bounds.left && rect.width > 0 && rect.height > 0
    && rect.bottom > bounds.top - NEAR && rect.top < bounds.bottom + NEAR
    && rect.right > bounds.left - NEAR && rect.left < bounds.right + NEAR;
}

function movingDistance(from: DOMRectReadOnly, to: DOMRectReadOnly): string {
  const x = from.left + (from.width - to.width) / 2 - to.left;
  const y = from.top + (from.height - to.height) / 2 - to.top;
  return `translate(${x}px, ${y}px) scale(${from.width / to.width}, ${from.height / to.height})`;
}

function cardFrames(transform: string, fromOpacity: number, toOpacity: number): Keyframe[] {
  // The transform composes with the card's normal hover transform.
  return [
    { transform, composite: 'add', offset: 0 },
    { opacity: fromOpacity, offset: 0 },
    { transform: 'none', composite: 'add', offset: 1 },
    { opacity: toOpacity, offset: 1 },
  ];
}

function copyCard(node: HTMLElement): HTMLElement {
  const copy = node.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.list-motion-leaving').forEach(layer => layer.remove());
  for (const element of [copy, ...Array.from(copy.querySelectorAll('*'))]) {
    for (const { name } of Array.from(element.attributes)) {
      if (name.startsWith('data-') || ['id', 'tabindex', 'draggable', 'autofocus'].includes(name)) {
        element.removeAttribute(name);
      }
    }
  }
  copy.inert = true;
  copy.setAttribute('aria-hidden', 'true');
  return copy;
}

/** Prepare incremental views first. Then read every destination before writing any effects. */
@Injectable({ providedIn: 'root' })
export class ListMotionRender {
  private readonly injector = inject(Injector);
  private readonly pending = new Set<ListMotionDirective>();
  readonly mounted = new Set<ListMotionDirective>();

  /**
   * Call before a render that makes the page wider or narrower, as when the side
   * panel opens: the cards and the page's own buttons glide to their new places.
   */
  reflow(): void {
    for (const list of this.mounted) list.beforeReflow();
    const actions = document.querySelector<HTMLElement>('.page-header .header-right');
    if (!actions || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const before = actions.getBoundingClientRect().right;
    afterNextRender(() => {
      const distance = actions.isConnected ? before - actions.getBoundingClientRect().right : 0;
      if (Math.abs(distance) > 1) {
        actions.animate([{ transform: `translateX(${distance}px)` }, { transform: 'none' }], { duration: DURATION, easing: 'ease-out' });
      }
    }, { injector: this.injector });
  }

  queue(list: ListMotionDirective): void {
    if (!this.pending.size) {
      afterNextRender({ mixedReadWrite: () => this.flush() }, { injector: this.injector });
    }
    this.pending.add(list);
  }

  private flush(): void {
    const lists = new Set(this.pending);
    this.pending.clear();
    const scopes = new Set([...lists].map(list => list.scope));
    for (const scope of scopes) {
      for (const list of scope.lists()) {
        lists.add(list);
      }
    }
    // Prepare in DOM order so a growing group cannot push an already measured group down.
    const ordered = [...lists].sort((a, b) => a.host.compareDocumentPosition(b.host) & Node.DOCUMENT_POSITION_PRECEDING ? 1 : -1);
    const budget = { remaining: MAX_VISIBLE + 12 };
    let ready = true;
    for (const list of ordered) {
      if (!list.prepare(budget)) ready = false;
    }
    const plans = ordered.map(list => list.plan());
    const animate = ready && plans.reduce((count, plan) => count + plan.visible, 0) <= MAX_VISIBLE;
    const hasEffects = animate && plans.some(plan => plan.effects.length > 0);
    const deferred = new Set<(duration: number) => void>();
    ordered.forEach((list, index) => {
      if (hasEffects) {
        list.play(plans[index]);
        if (list.deferRemaining) deferred.add(list.deferRemaining);
      }
      if (!animate) list.stop();
    });
    deferred.forEach(defer => defer(DURATION));
  }
}

@Directive({
  selector: '[appListMotion]',
  exportAs: 'appListMotion',
  host: {
    '(dragstart)': 'stop()',
  },
})
export class ListMotionDirective<T = unknown> implements OnChanges, OnDestroy {
  @Input() appListMotion: readonly T[] = [];
  @Input() appListMotionKey: { key(item: T): ItemKey }['key'] = item =>
    (typeof item === 'object' && item !== null && 'id' in item ? item.id : item) as ItemKey;
  @Input() appListMotionKind: 'cards' | 'groups' | 'empty' = 'cards';
  @Input() appListMotionMode: unknown;
  @Input() appListMotionDisabled = false;

  readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly parent: ListMotionDirective | null = inject(ListMotionDirective, { optional: true, skipSelf: true });
  private readonly children = new Set<ListMotionDirective>();
  private readonly render = inject(ListMotionRender);
  private readonly reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  private keys: string[] | undefined;
  private before: Frame | undefined;
  private preparing = false;
  private destroyed = false;
  private readonly running = new Map<HTMLElement, Animation>();
  private readonly leaving = new Map<string, HTMLElement>();
  private layer?: { element: HTMLElement; bounds: Bounds };
  private scroller?: { element: HTMLElement; overflowX: string };
  private isolation = '';
  private hadStyle = false;
  private observer?: ResizeObserver;
  private styleObserver?: MutationObserver;
  /** The list shows something else altogether: place its cards without moving them. */
  private replaced = false;
  private reflowing = false;
  private readonly stopMotion = () => this.stop();
  private readonly stopOnScroll = ({ target }: Event) => {
    if (target instanceof Node && target.contains(this.host)) this.stop();
  };

  fillVisible?: (bounds: Bounds, budget: { remaining: number }) => boolean;
  deferRemaining?: (duration: number) => void;

  constructor() {
    this.parent?.children.add(this);
    this.render.mounted.add(this);
  }

  get scope(): ListMotionDirective {
    return this.parent?.scope ?? this;
  }

  *lists(): Iterable<ListMotionDirective> {
    yield this;
    for (const child of this.children) yield* child.lists();
  }

  private get disabled(): boolean {
    return this.appListMotionDisabled || this.parent?.disabled === true;
  }

  private get scopeReplaced(): boolean {
    return this.replaced || this.parent?.scopeReplaced === true;
  }

  get needsVisibleCards(): boolean {
    return this.preparing && !this.disabled;
  }

  ngOnChanges(changes: SimpleChanges): void {
    const previous = this.keys;
    const keys = this.appListMotion.map(item => String(this.appListMotionKey(item)));
    this.keys = keys;
    this.preparing = false;

    const replaced = !!changes['appListMotionMode'] && !changes['appListMotionMode'].firstChange;
    if (this.disabled || replaced) {
      this.stop();
      if (replaced) {
        this.replaced = true;
        this.render.queue(this);
      }
      return;
    }
    const changed = previous && (previous.length !== keys.length || previous.some((key, index) => key !== keys[index]));
    if (!changed && !(previous === undefined && this.parent?.needsVisibleCards)) return;

    this.preparing = true;
    if (changed && !this.scopeReplaced && !this.reduced.matches && this.host.isConnected) this.snapshot(keys);
    this.render.queue(this);
  }

  /** The page is about to change width: its cards move to their new places. */
  beforeReflow(): void {
    if (!this.keys || this.before || this.disabled || this.reduced.matches || !this.host.isConnected) return;
    this.snapshot(this.keys);
    this.reflowing = true;
    this.render.queue(this);
  }

  private snapshot(keys: string[]): void {
    this.before = this.measure(new Set(keys));
    // The old visual positions include any in-flight effects. Clear them before measuring layout.
    for (const node of this.running.keys()) {
      if (node.parentElement !== this.layer?.element) this.cancel(node);
    }
  }

  prepare(budget: { remaining: number }): boolean {
    const ready = this.destroyed || this.disabled || !this.fillVisible || this.fillVisible(listViewport(this.host), budget);
    this.preparing = false;
    return ready;
  }

  plan(): { effects: Effect[]; reflowing?: boolean; origin?: Bounds; pane?: Bounds; visible: number; styles?: HTMLStyleElement[] } {
    const old = this.before;
    const reflowing = this.reflowing;
    this.before = undefined;
    this.replaced = false;
    this.reflowing = false;
    if (this.destroyed || this.disabled || this.reduced.matches || !this.host.isConnected) {
      return { effects: [], visible: 0 };
    }
    const isCard = this.appListMotionKind === 'cards';
    if (!old) return { effects: [], visible: isCard ? this.measure().cards.size : 0 };
    const next = this.measure();
    // A scrollbar can appear as the list grows. Compare the pane edges so this
    // normal reflow can animate, while a page that changes width unannounced cancels motion.
    if (!reflowing && (Math.abs(next.bounds.right - old.bounds.right) > 1
      || Math.abs(next.bounds.left - old.bounds.left) > 1)) return { effects: [], visible: 0 };
    const visible = isCard ? Math.max(old.cards.size, next.cards.size) : old.leavingCards;
    const effects: Effect[] = [];
    for (const [key, card] of next.cards) {
      const prior = old.cards.get(key);
      if (prior) {
        if (isCard && (Math.abs(prior.rect.left - card.rect.left) > 0.5
          || Math.abs(prior.rect.top - card.rect.top) > 0.5
          || Math.abs(prior.rect.width - card.rect.width) > 0.5
          || Math.abs(prior.rect.height - card.rect.height) > 0.5
          || prior.opacity !== card.opacity || this.leaving.has(key))) {
          effects.push({ node: card.node, frames: cardFrames(movingDistance(prior.rect, card.rect), prior.opacity, card.opacity) });
        } else if (!isCard && this.leaving.has(key)) {
          effects.push({ node: card.node, frames: [{ opacity: prior.opacity }, { opacity: card.opacity }] });
        }
      } else {
        effects.push({
          node: card.node,
          delay: this.appListMotionKind === 'empty' ? DURATION : undefined,
          frames: isCard
            ? cardFrames('scale(.96)', 0, card.opacity)
            : [{ opacity: 0 }, { opacity: card.opacity }],
        });
      }
    }
    for (const [key, card] of old.cards) {
      if (!card.copy || next.cards.has(key)) continue;
      effects.push({
        node: card.copy, leaving: key, rect: card.rect,
        frames: isCard
          ? [{ opacity: card.opacity, transform: 'none' }, { opacity: 0, transform: 'scale(.96)' }]
          : [{ opacity: card.opacity }, { opacity: 0 }],
      });
    }
    return { effects, reflowing, origin: old.bounds, pane: next.bounds, visible, styles: old.styles };
  }

  play({ effects, reflowing, origin, pane, styles }: ReturnType<ListMotionDirective['plan']>): void {
    for (const effect of effects) {
      const { node, frames, delay, leaving, rect } = effect;
      if (leaving !== undefined && rect && origin) {
        const { element, bounds } = this.leavingLayer(origin);
        Object.assign(node.style, {
          position: 'absolute', boxSizing: 'border-box', margin: '0', transition: 'none', transform: 'none',
          left: `${rect.left - bounds.left}px`, top: `${rect.top - bounds.top}px`,
          width: `${rect.width}px`, height: `${rect.height}px`,
        });
        element.append(node);
        this.leaving.set(leaving, node);
      } else {
        const copy = this.leaving.get(node.getAttribute(KEY) ?? '');
        if (copy) this.cancel(copy);
      }
      const animation = node.animate(frames, {
        duration: delay ? 120 : DURATION, easing: 'ease-out', delay, fill: 'backwards',
        composite: 'replace',
      });
      this.running.set(node, animation);
      animation.onfinish = () => this.cancel(node);
    }
    if (reflowing && effects.length) this.hideSidewaysScroll();
    if (this.layer && styles) this.keepStyles(this.layer.element, styles);
    if (effects.length && pane) this.watch(pane);
  }

  /** Cards that start beyond a narrowed page would give it a scrollbar for a moment. */
  private hideSidewaysScroll(): void {
    if (this.scroller) return;
    let node: HTMLElement | null = this.host;
    while (node && !['auto', 'scroll'].includes(getComputedStyle(node).overflowX)) node = node.parentElement;
    if (!node) return;
    this.scroller = { element: node, overflowX: node.style.overflowX };
    node.style.overflowX = 'hidden';
  }

  private measure(next?: Set<string>): Frame {
    const bounds = listViewport(this.host);
    const cards = new Map<string, Snapshot>();
    for (const node of Array.from(this.host.children) as HTMLElement[]) {
      const key = node.getAttribute(KEY);
      if (key === null) continue;
      const rect = node.getBoundingClientRect();
      if (!near(rect, bounds)) continue;
      cards.set(key, { node, rect, opacity: Number(getComputedStyle(node).opacity) });
      if (cards.size > MAX_VISIBLE) break;
    }
    let leavingCards = 0;
    if (next && cards.size <= MAX_VISIBLE) {
      for (const [key, card] of cards) {
        if (next.has(key) || this.appListMotionKind === 'empty') continue;
        if (this.appListMotionKind === 'groups') {
          for (const child of Array.from(card.node.querySelectorAll(`[${KEY}]`))) {
            if (near(child.getBoundingClientRect(), bounds)) leavingCards++;
            if (leavingCards > MAX_VISIBLE) break;
          }
        }
        if (leavingCards > MAX_VISIBLE) break;
        card.copy = copyCard(card.node);
      }
      for (const [key, node] of this.leaving) {
        if (next.has(key)) {
          cards.set(key, { node, rect: node.getBoundingClientRect(), opacity: Number(getComputedStyle(node).opacity) });
        }
      }
    }
    const styles = next ? Array.from(this.host.ownerDocument.head.querySelectorAll('style')) : [];
    return { bounds, cards, leavingCards, styles };
  }

  private leavingLayer(bounds: Bounds): NonNullable<ListMotionDirective['layer']> {
    if (this.layer) return this.layer;
    const layer = this.host.ownerDocument.createElement('div');
    layer.className = 'list-motion-leaving';
    layer.inert = true;
    layer.setAttribute('aria-hidden', 'true');
    Object.assign(layer.style, {
      position: 'fixed', pointerEvents: 'none', overflow: 'clip', zIndex: '-1',
      left: `${bounds.left}px`, top: `${bounds.top}px`, width: `${bounds.right - bounds.left}px`,
      height: `${bounds.bottom - bounds.top}px`,
    });
    this.hadStyle = this.host.hasAttribute('style');
    this.isolation = this.host.style.isolation;
    this.host.style.isolation = 'isolate';
    this.host.append(layer);
    return this.layer = { element: layer, bounds };
  }

  /** Angular drops a component's stylesheet with its last instance, sometimes only later. The copies still need it. */
  private keepStyles(layer: HTMLElement, styles: HTMLStyleElement[]): void {
    const pending = new Set(styles);
    const keep = () => {
      for (const style of pending) {
        if (style.isConnected) continue;
        pending.delete(style);
        layer.append(style.cloneNode(true));
      }
    };
    keep();
    this.styleObserver?.disconnect();
    this.styleObserver = new MutationObserver(keep);
    this.styleObserver.observe(this.host.ownerDocument.head, { childList: true });
  }

  private watch(pane: Bounds): void {
    if (this.observer) return;
    // A scrollbar that comes or goes with the cards also resizes the list; only a resized pane ends the motion.
    this.observer = new ResizeObserver(() => {
      const now = listViewport(this.host);
      if (Math.abs(now.left - pane.left) > 1 || Math.abs(now.right - pane.right) > 1) this.stop();
    });
    this.observer.observe(this.host, { box: 'border-box' });
    this.reduced.addEventListener('change', this.stopMotion);
    window.addEventListener('resize', this.stopMotion);
    window.addEventListener('scroll', this.stopOnScroll, { capture: true, passive: true });
  }

  private cancel(node: HTMLElement): void {
    const animation = this.running.get(node);
    if (!animation) return;
    animation.onfinish = null;
    animation.cancel();
    this.running.delete(node);
    if (node.parentElement === this.layer?.element) {
      node.remove();
      for (const [key, copy] of this.leaving) {
        if (copy === node) this.leaving.delete(key);
      }
      if (!this.leaving.size) {
        this.styleObserver?.disconnect();
        this.styleObserver = undefined;
        this.layer?.element.remove();
        this.layer = undefined;
        this.host.style.isolation = this.isolation;
        if (!this.hadStyle && !this.host.style.length) this.host.removeAttribute('style');
      }
    }
    if (!this.running.size) {
      if (this.scroller) this.scroller.element.style.overflowX = this.scroller.overflowX;
      this.scroller = undefined;
      this.observer?.disconnect();
      this.observer = undefined;
      this.reduced.removeEventListener('change', this.stopMotion);
      window.removeEventListener('resize', this.stopMotion);
      window.removeEventListener('scroll', this.stopOnScroll, true);
    }
  }

  stop(): void {
    this.before = undefined;
    this.preparing = false;
    for (const node of this.running.keys()) this.cancel(node);
    for (const child of this.children) child.stop();
  }

  ngOnDestroy(): void {
    this.parent?.children.delete(this);
    this.render.mounted.delete(this);
    this.destroyed = true;
    this.stop();
  }
}
