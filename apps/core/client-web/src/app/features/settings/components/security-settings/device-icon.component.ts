import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { LucideAngularModule, Monitor, Smartphone, Tablet, Globe } from 'lucide-angular';
import type { DeviceIconId } from './device-presentation';

/**
 * El icono de una sesión en la lista de dispositivos.
 *
 * Las marcas (Apple, Windows, Android, Linux, Chrome y la propia Virtex) se dibujan como SVG en
 * línea con `currentColor` —el mismo patrón que el resto de iconos a medida del cliente—, así heredan
 * el color del contenedor y el tema sin cargar nada. Las formas genéricas (monitor, móvil, tableta,
 * globo) se toman de lucide, que ya es la fuente de iconos del producto. Añadir una marca nueva es
 * un `@case` aquí y una entrada en `DeviceIconId`.
 */
@Component({
  selector: 'app-device-icon',
  standalone: true,
  imports: [LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (icon) {
      @case ('virtex') {
        <svg viewBox="0 0 100 100" fill="currentColor" aria-hidden="true">
          <path d="M5 20.749Q5 5 20.749 5L34.41 5Q37.81 5 40.214 7.404L92.596 59.786Q95 62.19 95 65.59L95 79.251Q95 95 79.251 95L65.59 95Q62.19 95 59.786 92.596L7.404 40.214Q5 37.81 5 34.41Z M51.866 92.596Q54.271 95 50.871 95L27 95Q5 95 5 73L5 49.129Q5 45.729 7.404 48.134Z M48.134 7.404Q45.729 5 49.129 5L95 5L95 50.871Q95 54.271 92.596 51.866Z" />
        </svg>
      }
      @case ('apple') {
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M17.05 12.04c-.03-2.6 2.12-3.84 2.22-3.9-1.21-1.78-3.1-2.02-3.77-2.05-1.6-.16-3.13.94-3.94.94-.81 0-2.06-.92-3.39-.89-1.74.02-3.35 1.01-4.25 2.57-1.81 3.14-.46 7.79 1.3 10.34.86 1.25 1.88 2.65 3.21 2.6 1.29-.05 1.78-.84 3.34-.84 1.55 0 1.99.84 3.37.81 1.39-.02 2.27-1.27 3.12-2.53.98-1.46 1.39-2.87 1.41-2.94-.03-.01-2.7-1.04-2.73-4.11zM14.6 4.84c.72-.86 1.2-2.07 1.07-3.27-1.03.05-2.27.68-3.01 1.54-.66.76-1.24 1.98-1.08 3.15 1.15.09 2.32-.58 3.02-1.42z" />
        </svg>
      }
      @case ('windows') {
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M3 5.1l8-1.1v7.4H3V5.1zm9-1.24L21 2.6v9.3h-9V3.86zM3 12.9h8v7.1l-8-1.1v-6zm9 0h9v9.3l-9-1.26V12.9z" />
        </svg>
      }
      @case ('safari') {
        <svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true">
          <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 1.6a8.4 8.4 0 1 1 0 16.8 8.4 8.4 0 0 1 0-16.8z" />
          <path d="M16.8 7.2l-3.1 6.6-6.5 3 3-6.6 6.6-3zM12 10.8a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z" />
        </svg>
      }
      @case ('firefox') {
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M20.4 8.9c-.5-1.2-1.5-2.5-2.3-2.9.6 1.3.8 2.5.7 3.5v.1c-1-2.5-2.8-3.5-4.2-5.8-.4-.7-.7-1.3-.8-1.9-.3.2-1 .9-1.2 2.3-.6-.4-1-.5-1.6-.5.4.7.3 1.4.1 2-1.4.9-2 2.5-1.8 4.2.1.4.2.8.4 1.2a4.3 4.3 0 0 1-.6-1.6c-.7.8-1 1.9-.9 3.3 0 .3 0 1.1.5 2.1A8 8 0 1 0 20.4 8.9zM12 20a4 4 0 0 1-1.1-7.9c.8.9 1.8 1.3 3.2 1.5 2.1.3 2.6-.8 2.6-.8a4 4 0 0 1-4.7 7.2z" />
        </svg>
      }
      @case ('edge') {
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M21.3 15.6c-.3.1-.6.3-1 .4-1.1.4-2.3.6-3.4.6-4.5 0-8.4-3.1-8.4-7.1 0-1.1.6-2 1.2-2.6C6 7.6 4 10.6 4 13.5c0 3.6 2.6 6.7 6.2 6.4 2.6-.2 4-1.4 4-1.4-1.9.3-4.1-.4-5.1-2 1.2.8 2.9 1 4.6.9 2.9-.1 6.1-1.3 7.6-1.8z" />
          <path d="M3.6 10.3C4.6 6.2 8.3 3.5 12.4 3.5c3.6 0 6.3 1.9 7.3 4.7.5 1.4.4 2.6 0 3.4-.5-2.2-2.6-4-5.5-4-3 0-5.6 2-6 4.7-.2 1.6.3 3-.3 2.8-1.3-.5-3.7-2.5-4.3-4.8z" />
        </svg>
      }
      @case ('opera') {
        <svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true">
          <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2.2c2 0 3.3 3.5 3.3 7.8s-1.3 7.8-3.3 7.8-3.3-3.5-3.3-7.8S10 4.2 12 4.2z" />
        </svg>
      }
      @case ('android') {
        <svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true">
          <path d="M6 18c0 .55.45 1 1 1h1v3.5a1.5 1.5 0 0 0 3 0V19h2v3.5a1.5 1.5 0 0 0 3 0V19h1c.55 0 1-.45 1-1V8H6v10zM3.5 8A1.5 1.5 0 0 0 2 9.5v7a1.5 1.5 0 0 0 3 0v-7A1.5 1.5 0 0 0 3.5 8zm17 0a1.5 1.5 0 0 0-1.5 1.5v7a1.5 1.5 0 0 0 3 0v-7A1.5 1.5 0 0 0 20.5 8zm-4.97-5.84l1.3-1.3a.5.5 0 0 0-.71-.71l-1.48 1.48A6.97 6.97 0 0 0 12 1c-.96 0-1.86.23-2.66.63L7.85.15a.5.5 0 1 0-.71.71l1.31 1.31A6.98 6.98 0 0 0 6 7h12c0-2-.97-3.75-2.47-4.84zM10 5a1 1 0 1 1 0-2 1 1 0 0 1 0 2zm5 0a1 1 0 1 1 0-2 1 1 0 0 1 0 2z" />
        </svg>
      }
      @case ('linux') {
        <svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true">
          <path d="M12 1.6c-2.3 0-3.9 1.9-3.9 4.4 0 .8.1 1.3.1 2 0 1.1-1.3 2.4-2.3 4.4-.6 1.2-1.4 2.9-1.9 4-.3.7.1 1 .5 1.2.3.1.3.4.3.8 0 .9.6 1.4 1.5 1.6.8.2 1.4.6 2.1.8.5.1.9-.2 1.1-.6.4 0 1-.1 1.9-.1s1.5.1 1.9.1c.2.4.6.7 1.1.6.7-.2 1.3-.6 2.1-.8.9-.2 1.5-.7 1.5-1.6 0-.4 0-.7.3-.8.4-.2.8-.5.5-1.2-.5-1.1-1.3-2.8-1.9-4-1-2-2.3-3.3-2.3-4.4 0-.7.1-1.2.1-2 0-2.5-1.6-4.4-3.9-4.4zm-1.6 4.2c.5 0 .9.5.9 1.1s-.4 1.1-.9 1.1-.9-.5-.9-1.1.4-1.1.9-1.1zm3.2 0c.5 0 .9.5.9 1.1s-.4 1.1-.9 1.1-.9-.5-.9-1.1.4-1.1.9-1.1zm-1.6 2.9c.8 0 2.1.9 2.1 1.4 0 .3-.5.5-1 .7-.4.2-.8.5-1.1.5s-.7-.3-1.1-.5c-.5-.2-1-.4-1-.7 0-.5 1.3-1.4 2.1-1.4z" />
        </svg>
      }
      @case ('chrome') {
        <svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true">
          <path d="M12 2a10 10 0 0 1 8.66 5.01H12a5 5 0 0 0-4.78 3.53L3.37 5.9A9.98 9.98 0 0 1 12 2zm9.5 5.98A9.99 9.99 0 0 1 12.4 22l4.23-7.33A4.98 4.98 0 0 0 17 12a5 5 0 0 0-.82-2.74l5.32-1.28zM2.3 7.8l4.23 7.33A5 5 0 0 0 11 17c.2 0 .4-.01.6-.03L9.03 21.7A10 10 0 0 1 2.3 7.8zM12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z" />
        </svg>
      }
      @case ('smartphone') {
        <lucide-icon [img]="SmartphoneIcon" />
      }
      @case ('tablet') {
        <lucide-icon [img]="TabletIcon" />
      }
      @case ('monitor') {
        <lucide-icon [img]="MonitorIcon" />
      }
      @default {
        <lucide-icon [img]="GlobeIcon" />
      }
    }
  `,
  styles: [
    `
      :host {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 1.375rem;
        height: 1.375rem;
        line-height: 0;
      }
      svg {
        width: 100%;
        height: 100%;
        display: block;
      }
    `,
  ],
})
export class DeviceIconComponent {
  @Input({ required: true }) icon!: DeviceIconId;

  protected readonly SmartphoneIcon = Smartphone;
  protected readonly TabletIcon = Tablet;
  protected readonly MonitorIcon = Monitor;
  protected readonly GlobeIcon = Globe;
}
