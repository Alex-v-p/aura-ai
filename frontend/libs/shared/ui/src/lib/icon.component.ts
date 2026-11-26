import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, Input, OnChanges, inject } from '@angular/core';
import {
  Archive, ArrowLeft, Bell, BookOpen, Bot, Brain, Calendar, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp,
  CircleAlert, CircleCheck, CircleHelp, CircleX, Clock, Copy, Download, Ellipsis, ExternalLink, Eye, EyeOff, FileText,
  Folder, Funnel, History, Inbox, Info, ListChecks, LoaderCircle, Lock, LogOut, Menu, MessageCircle, Monitor, Moon,
  PanelLeft, Paperclip, Pause, Pencil, Pin, Play, Plus, RefreshCw, Search, Send, Settings, ShieldCheck,
  SlidersHorizontal, Sparkles, Square, Star, Sun, Trash2, TriangleAlert, Undo2, Upload, User, Users, Workflow, X,
  type IconNode,
} from 'lucide';

/**
 * The curated Lucide set the redesign uses. Add a name here (one line) when a page needs
 * another icon, or pass any Lucide icon node directly through `[icon]`.
 */
export const AURA_ICONS = {
  archive: Archive, 'arrow-left': ArrowLeft, bell: Bell, 'book-open': BookOpen, bot: Bot, brain: Brain,
  calendar: Calendar, check: Check, 'chevron-down': ChevronDown, 'chevron-left': ChevronLeft, 'chevron-right': ChevronRight,
  'chevron-up': ChevronUp, 'circle-alert': CircleAlert, 'circle-check': CircleCheck, 'circle-help': CircleHelp,
  'circle-x': CircleX, clock: Clock, copy: Copy, download: Download, ellipsis: Ellipsis, 'external-link': ExternalLink,
  eye: Eye, 'eye-off': EyeOff, 'file-text': FileText, folder: Folder, filter: Funnel, history: History, inbox: Inbox,
  info: Info, 'list-checks': ListChecks, loader: LoaderCircle, lock: Lock, 'log-out': LogOut, menu: Menu,
  'message-circle': MessageCircle, monitor: Monitor, moon: Moon, 'panel-left': PanelLeft, paperclip: Paperclip,
  pause: Pause, pencil: Pencil, pin: Pin, play: Play, plus: Plus, refresh: RefreshCw, search: Search, send: Send,
  settings: Settings, 'shield-check': ShieldCheck, sliders: SlidersHorizontal, sparkles: Sparkles, stop: Square,
  star: Star, sun: Sun, trash: Trash2, 'triangle-alert': TriangleAlert, undo: Undo2, upload: Upload, user: User,
  users: Users, workflow: Workflow, x: X,
} as const satisfies Record<string, IconNode>;

export type AuraIconName = keyof typeof AURA_ICONS;

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Lucide icon, 1.8 stroke. Decorative by default (aria-hidden); pass `label` when the icon is
 * the only content that names something, which gives it role="img".
 * Sizes from the design: 18 nav, 16 buttons, 20 top bar.
 */
@Component({
  selector: 'aura-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '',
  host: {
    '[attr.aria-hidden]': 'label ? null : "true"',
    '[attr.role]': 'label ? "img" : null',
    '[attr.aria-label]': 'label || null',
    '[style.width.px]': 'size',
    '[style.height.px]': 'size',
  },
  styles: [':host { display: inline-flex; flex: 0 0 auto; line-height: 0; color: inherit; } :host ::ng-deep svg { width: 100%; height: 100%; }'],
})
export class IconComponent implements OnChanges {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly document = inject(DOCUMENT);
  @Input() name?: AuraIconName;
  /** Any Lucide icon node (`import { Rocket } from 'lucide'`), used when `name` is not set. */
  @Input() icon?: IconNode;
  @Input() size = 16;
  @Input() strokeWidth = 1.8;
  @Input() label = '';

  ngOnChanges(): void { this.render(); }

  private render(): void {
    const element = this.host.nativeElement;
    const node = this.icon ?? (this.name ? AURA_ICONS[this.name] : undefined);
    element.replaceChildren();
    if (!node) return;
    const svg = this.document.createElementNS(SVG_NS, 'svg');
    const attributes: Record<string, string> = {
      viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': String(this.strokeWidth),
      'stroke-linecap': 'round', 'stroke-linejoin': 'round', focusable: 'false', 'aria-hidden': 'true',
    };
    for (const [key, value] of Object.entries(attributes)) svg.setAttribute(key, value);
    for (const [tag, attrs] of node) {
      const child = this.document.createElementNS(SVG_NS, tag);
      for (const [key, value] of Object.entries(attrs)) if (value !== undefined) child.setAttribute(key, String(value));
      svg.appendChild(child);
    }
    element.appendChild(svg);
  }
}
