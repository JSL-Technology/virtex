// Preload: the only bridge between the trusted main process and the web renderer.
//
// Everything here is exposed on `window.virtexDesktop` behind contextBridge, so the renderer can
// tell it is running inside the desktop shell (and read the app version) without gaining any Node
// capability. Nothing that can touch the filesystem, spawn a process, or open arbitrary URLs is
// exposed — that is the whole point of a preload over `nodeIntegration: true`.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('virtexDesktop', {
  isDesktop: true,
  platform: process.platform,
  /**
   * Tell the shell which language the interface is in, so the NATIVE menu matches.
   *
   * One-way and value-only: the renderer can name a language and can do nothing else through this.
   * The main process validates it against the languages it has a catalogue for and ignores anything
   * else, so a compromised renderer gains no capability here.
   */
  setLanguage: (language) => ipcRenderer.send('virtex:language', String(language ?? '')),
  /**
   * Open the passkey sign-in handoff in the system browser (Electron has no authenticator of its
   * own). The main process accepts only a first-party `/desktop-auth` URL and ignores anything else,
   * so this cannot be used to open arbitrary links. Resolves true when the browser was asked to open.
   */
  openSignIn: (url) => ipcRenderer.invoke('virtex:open-sign-in', String(url ?? '')),
  /**
   * Los controles de ventana del topbar (minimizar, maximizar/restaurar, cerrar).
   *
   * Superficie mínima y de una sola dirección: el renderer pide una acción o el
   * estado maximizado, y nada más. No hay forma de mover, redimensionar ni
   * posicionar la ventana desde aquí, así que un renderer comprometido no gana
   * control sobre ella. `onMaximized` devuelve la función para desuscribirse,
   * de modo que el componente puede limpiar su escucha al destruirse.
   */
  windowControls: {
    minimize: () => ipcRenderer.send('virtex:window-minimize'),
    toggleMaximize: () => ipcRenderer.send('virtex:window-maximize-toggle'),
    close: () => ipcRenderer.send('virtex:window-close'),
    isMaximized: () => ipcRenderer.invoke('virtex:window-is-maximized'),
    onMaximized: (callback) => {
      const listener = (_event, state) => callback(Boolean(state));
      ipcRenderer.on('virtex:window-maximized', listener);
      return () => ipcRenderer.removeListener('virtex:window-maximized', listener);
    },
  },
  /**
   * The till's devices (apps/pos/src/app/devices/byte-channel.ts, `DesktopDevicesBridge`).
   *
   * Only the point-of-sale origin is served; the main process refuses every other sender. Bytes go
   * to a printer on the shop's network (private address, ports 9100–9109, at most 256 KiB), and
   * nothing comes back but whether it went — see device-policy.js.
   */
  devices: {
    printRaw: async (host, port, data) => {
      const bytes = data instanceof Uint8Array ? data : new Uint8Array(0);
      const result = await ipcRenderer.invoke('virtex:devices-print-raw', String(host ?? ''), Number(port), bytes);
      if (!result || result.ok !== true) throw new Error(result?.reason || 'print_refused');
    },
    openCustomerDisplay: () => ipcRenderer.invoke('virtex:devices-open-customer-display'),
  },
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
});
