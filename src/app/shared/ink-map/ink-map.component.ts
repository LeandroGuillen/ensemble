import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, Input, NgZone, OnChanges, OnDestroy, SimpleChanges, ViewChild, inject } from '@angular/core';
import { InkMap } from '../../core/utils/ink-map.utils';
import { INK_FONTS, InkMapRenderer, InkScene } from './ink-map-renderer';

/** The drawing under the pins: repaints on the next frame whenever the scene or its size changes. */
@Component({
  selector: 'app-ink-map',
  template: '<canvas #canvas aria-hidden="true"></canvas>',
  styles: [':host { position: absolute; inset: 0; display: block; pointer-events: none; } canvas { display: block; width: 100%; height: 100%; }'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InkMapComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input({ required: true }) map!: InkMap;
  @Input({ required: true }) scene!: InkScene;
  @ViewChild('canvas') private canvasRef!: ElementRef<HTMLCanvasElement>;

  private readonly zone = inject(NgZone);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private renderer: InkMapRenderer | null = null;
  private observer?: ResizeObserver;
  private frame = 0;
  private generation = 0;

  ngAfterViewInit(): void {
    this.zone.runOutsideAngular(() => {
      this.observer = new ResizeObserver(() => this.schedule());
      this.observer.observe(this.host.nativeElement);
    });
    void this.prepare();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['map'] && !changes['map'].firstChange) void this.prepare();
    this.schedule();
  }

  ngOnDestroy(): void {
    this.generation++;
    this.observer?.disconnect();
    cancelAnimationFrame(this.frame);
  }

  private async prepare(): Promise<void> {
    const generation = ++this.generation;
    const renderer = new InkMapRenderer(this.map);
    // A font that fails to load only means a plainer serif.
    await Promise.all([renderer.prepare(), ...INK_FONTS.map(font => document.fonts.load(font, 'aé').catch(() => []))]);
    if (generation !== this.generation) return;
    this.renderer = renderer;
    this.schedule();
  }

  private schedule(): void {
    if (this.frame || !this.canvasRef) return;
    this.zone.runOutsideAngular(() => {
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.paint();
      });
    });
  }

  private paint(): void {
    const { clientWidth: width, clientHeight: height } = this.host.nativeElement;
    if (!this.renderer || !width || !height) return;
    const canvas = this.canvasRef.nativeElement;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    const context = canvas.getContext('2d');
    if (context) this.renderer.draw(context, width, height, ratio, this.scene);
  }
}
