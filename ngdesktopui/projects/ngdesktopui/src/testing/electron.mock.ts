import { vi } from 'vitest';

// ---------------------------------------------------------------------------
// Minimal in-memory stand-in for the Electron renderer environment.
// NGDesktopUIService only talks to Electron through window.require(...):
//   require('electron')         -> ipcRenderer, webFrame
//   require('@electron/remote') -> Menu, Tray, BrowserView, BrowserWindow, getCurrentWindow()
//   require('os')               -> platform()
// The fake Menu builds a menu object from a template, the way Electron does, so
// the service's getters (getMenuCount, getMenuText, ...) can be tested against it.
// ---------------------------------------------------------------------------

export interface FakeMenuItem {
    label?: string;
    type?: string;
    role?: string;
    checked?: boolean;
    click?: (...args: any[]) => void;
    submenu?: FakeMenu;
}

export interface FakeMenu {
    items: FakeMenuItem[];
    template: any[];
}

function buildMenu(template: any[]): FakeMenu {
    return {
        template,
        items: template.map(t => ({
            label: t.label,
            role: t.role,
            checked: t.checked,
            click: t.click,
            // Electron derives the item type: explicit type, else submenu when it has children, else normal
            type: t.type ?? (Array.isArray(t.submenu) ? 'submenu' : 'normal'),
            submenu: Array.isArray(t.submenu) ? buildMenu(t.submenu) : undefined
        }))
    };
}

export interface FakeElectron {
    require: (name: string) => any;
    platform: string;
    /** value returned by ipcRenderer.sendSync('ngdesktop-menu', ...) */
    menuJSON: string;
    /** the menu currently set with Menu.setApplicationMenu */
    appMenu: FakeMenu | null;
    ipcRenderer: any;
    webFrame: any;
    window: any;
    trays: any[];
    browserViews: any[];
    browserWindows: any[];
}

export function createFakeElectron(options: { platform?: string; menuJSON?: string } = {}): FakeElectron {
    const fake: FakeElectron = {
        require: undefined as any,
        platform: options.platform ?? 'win32',
        menuJSON: options.menuJSON ?? '',
        appMenu: null,
        ipcRenderer: null,
        webFrame: null,
        window: null,
        trays: [],
        browserViews: [],
        browserWindows: []
    };

    const ipcListeners: Record<string, Array<(...args: any[]) => void>> = {};
    fake.ipcRenderer = {
        sendSync: vi.fn((channel: string, ...args: any[]) => {
            if (channel === 'ngdesktop-menu') return fake.menuJSON;
            // tray icons: echo back a marker so the test can see what was requested
            if (channel === 'ngdesktop-set-tray-icon') return args[0] ? 'icon:' + args[1] : null;
            return undefined;
        }),
        send: vi.fn(),
        on: vi.fn((channel: string, fn: (...args: any[]) => void) => {
            (ipcListeners[channel] ??= []).push(fn);
        }),
        removeListener: vi.fn((channel: string, fn: (...args: any[]) => void) => {
            ipcListeners[channel] = (ipcListeners[channel] ?? []).filter(l => l !== fn);
        }),
        emit: (channel: string, ...args: any[]) => (ipcListeners[channel] ?? []).forEach(fn => fn(...args)),
        listenerCount: (channel: string) => (ipcListeners[channel] ?? []).length
    };

    let zoom = 1;
    fake.webFrame = {
        getZoomFactor: vi.fn(() => zoom),
        setZoomFactor: vi.fn((z: number) => { zoom = z; })
    };

    fake.window = {
        webContents: { setDevToolsWebContents: vi.fn(), openDevTools: vi.fn() },
        show: vi.fn(), hide: vi.fn(), minimize: vi.fn(), maximize: vi.fn(), unmaximize: vi.fn(), restore: vi.fn(),
        setSize: vi.fn(), getSize: vi.fn(() => [800, 600]), setFullScreen: vi.fn(),
        isMinimized: vi.fn(() => false), isMaximized: vi.fn(() => true), isFullScreen: vi.fn(() => false),
        isNormal: vi.fn(() => true), isVisible: vi.fn(() => true),
        setMenuBarVisibility: vi.fn(), addBrowserView: vi.fn(), removeBrowserView: vi.fn()
    };

    const Menu = {
        buildFromTemplate: vi.fn((template: any[]) => buildMenu(template)),
        setApplicationMenu: vi.fn((menu: FakeMenu) => { fake.appMenu = menu; }),
        getApplicationMenu: vi.fn(() => fake.appMenu)
    };

    class Tray {
        image: any; pressedImage: any; title = ''; toolTip = ''; contextMenu: FakeMenu | null = null;
        constructor(image: any) {
            this.image = image;
            fake.trays.push(this);
        }
        setImage(image: any) { this.image = image; }
        setPressedImage(image: any) { this.pressedImage = image; }
        setTitle(title: string) { this.title = title; }
        setToolTip(tip: string) { this.toolTip = tip; }
        setContextMenu(menu: FakeMenu) { this.contextMenu = menu; }
    }

    class BrowserView {
        bounds: any;
        webContents = { loadURL: vi.fn(), executeJavaScript: vi.fn(async (_js: string) => 'result') };
        constructor() { fake.browserViews.push(this); }
        setBounds(bounds: any) { this.bounds = bounds; }
    }

    class BrowserWindow {
        bounds = { x: 0, y: 0, width: 100, height: 100 };
        webContents = {};
        constructor() { fake.browserWindows.push(this); }
        getBounds() { return { ...this.bounds }; }
        setBounds(bounds: any) { this.bounds = bounds; }
    }

    const remote = { Menu, Tray, BrowserView, BrowserWindow, getCurrentWindow: () => fake.window };
    const electron = { ipcRenderer: fake.ipcRenderer, webFrame: fake.webFrame };
    const os = { platform: () => fake.platform };

    fake.require = (name: string) => {
        if (name === 'electron') return electron;
        if (name === '@electron/remote') return remote;
        if (name === 'os') return os;
        throw new Error('unexpected require: ' + name);
    };
    return fake;
}
