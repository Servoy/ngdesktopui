import { TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { LoggerFactory, ServoyPublicTestingModule, WindowRefService } from '@servoy/public';

import { NGDesktopUIService } from './ngdesktopui.service';
import { createFakeElectron, FakeElectron } from '../testing/electron.mock';

// ---------------------------------------------------------------------------
// NGDesktopUIService only works inside the NG Desktop (Electron) client, where it
// reaches Electron through window.require. Tests run it against an in-memory fake
// Electron (testing/electron.mock.ts) installed on a fake native window, with a
// user agent that contains " electron/".
// ---------------------------------------------------------------------------

const ELECTRON_UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 ngdesktop/2026.9 Chrome/130 Electron/33.0.0 Safari/537.36';

describe('NGDesktopUIService', () => {
    let electron: FakeElectron;
    let win: any;
    let warn: ReturnType<typeof vi.fn>;
    let error: ReturnType<typeof vi.fn>;

    function createService(options: { platform?: string; menuJSON?: string; electron?: boolean } = {}): NGDesktopUIService {
        // a test can create a second service (e.g. for macOS): start from a fresh TestBed
        TestBed.resetTestingModule();
        vi.restoreAllMocks();
        electron = createFakeElectron(options);
        win = { require: electron.require };
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(options.electron === false ? 'Mozilla/5.0 jsdom' : ELECTRON_UA);

        warn = vi.fn();
        error = vi.fn();
        const logger = { warn, error, debug: vi.fn(), info: vi.fn(), spam: vi.fn() };

        TestBed.configureTestingModule({
            imports: [ServoyPublicTestingModule],
            providers: [
                NGDesktopUIService,
                { provide: WindowRefService, useValue: { nativeWindow: win } },
                { provide: LoggerFactory, useValue: { getLogger: () => logger } }
            ]
        });
        return TestBed.inject(NGDesktopUIService);
    }

    // labels of the menu currently set on the (fake) application
    const appLabels = () => electron.appMenu!.items.map(i => i.label);

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('construction', () => {
        it('warns and stays inert outside Electron', () => {
            createService({ electron: false });
            expect(warn).toHaveBeenCalledWith(expect.stringContaining('none electron environment'));
        });

        it('starts with an empty clean menu on Windows/Linux', () => {
            const service = createService();
            expect(service.isCleanMenu()).toBe(true);
            expect(service.resetMenuToDefault()).toEqual([]);
        });

        it('starts with the minimal Quit menu on macOS', () => {
            const service = createService({ platform: 'darwin' });
            expect(service.isCleanMenu()).toBe(true);
            service.removeAllMenus();
            expect(appLabels()).toEqual(['App name']);
            expect(electron.appMenu!.items[0].submenu!.items[0].role).toBe('quit');
        });

        it('takes the default menu from the main process', () => {
            const menuJSON = JSON.stringify([{ label: 'File', submenu: [{ label: 'Open' }] }, { label: 'View', submenu: [{ label: 'Detach Developer Tools' }] }]);
            const service = createService({ menuJSON });
            expect(service.isCleanMenu()).toBe(false);
            const template = service.resetMenuToDefault();
            expect(template.map(t => t.label)).toEqual(['File', 'View']);
            expect(service.isCleanMenu()).toBe(false);
        });
    });

    describe('menu helpers', () => {
        let service: NGDesktopUIService;
        beforeEach(() => service = createService());

        it('isDevToolsAdded searches the template recursively', () => {
            expect(service.isDevToolsAdded([{ label: 'File', submenu: [{ label: 'Open' }] }])).toBe(false);
            expect(service.isDevToolsAdded([{ label: 'View', submenu: [{ label: 'Open Developer Tools' }] }])).toBe(true);
        });

        it('resetDevToolWindow wires the detach item to open detached dev tools', () => {
            const template: any[] = [{ label: 'View', submenu: [{ label: 'Detach Developer Tools' }] }];
            service.resetDevToolWindow(template);
            template[0].submenu[0].click();
            expect(electron.browserWindows.length).toBe(1);
            expect(electron.window.webContents.setDevToolsWebContents).toHaveBeenCalled();
            expect(electron.window.webContents.openDevTools).toHaveBeenCalledWith({ mode: 'detach' });
        });

        it('refreshMenuTemplate asks the main process for the current menu', () => {
            electron.menuJSON = JSON.stringify([{ label: 'Edit' }]);
            expect(service.refreshMenuTemplate()).toEqual([{ label: 'Edit' }]);
            expect(electron.ipcRenderer.sendSync).toHaveBeenCalledWith('ngdesktop-menu', true);
        });

        it('addRoleMenu inserts at an index or appends', () => {
            const [, first] = service.addRoleMenu(undefined, 'editMenu', 'Edit');
            const [template, second] = service.addRoleMenu(0, 'fileMenu', 'File');
            expect(first).toBe(0);
            expect(second).toBe(0);
            expect((template as any[]).map(t => t.role)).toEqual(['fileMenu', 'editMenu']);
        });
    });

    describe('old (deprecated) menu api', () => {
        let service: NGDesktopUIService;
        beforeEach(() => service = createService());

        it('adds menus and reads them back from the application menu', () => {
            expect(service.addMenu('File', undefined as any)).toBe(0);
            expect(service.addMenu('Help', undefined as any)).toBe(1);
            expect(service.addMenu('Edit', 1)).toBe(1);

            expect(appLabels()).toEqual(['File', 'Edit', 'Help']);
            expect(service.getMenuCount()).toBe(3);
            expect(service.getMenuText(2)).toBe('Help');
            expect(service.getMenuText(9)).toBeNull();
            expect(service.getMenuIndexByText('Edit')).toBe(1);
            expect(service.getMenuIndexByText('Nope')).toBe(-1);
            expect(service.getMenuAPIMode()).toBe('old-api');
        });

        it('adds items, checkboxes, radio buttons and separators with click callbacks', () => {
            service.addMenu('File', undefined as any);
            const cb = vi.fn();
            expect(service.addMenuItem(0, 'Open', cb, undefined as any, undefined as any)).toBe(0);
            expect(service.addCheckBox(0, 'Autosave', cb, true, undefined as any, undefined as any)).toBe(1);
            expect(service.addRadioButton(0, 'Mode A', cb, false, undefined as any, undefined as any)).toBe(2);
            expect(service.addSeparator(0, 1, undefined as any)).toBe(1);

            const items = electron.appMenu!.items[0].submenu!.items;
            expect(items.map(i => i.type)).toEqual(['normal', 'separator', 'checkbox', 'radio']);
            expect(items[2].checked).toBe(true);
            expect(service.getMenuItemsCount(0, undefined as any)).toBe(4);
            expect(service.getMenuItemIndexByText(0, 'Mode A')).toBe(3);
            expect(service.getMenuItemIndexByText(0, 'Nope')).toBe(-1);
            expect(service.getMenuItemText(0, 0)).toBe('Open');
            expect(service.getMenuItemText(0, 9)).toBeNull();

            items[0].click!({ label: 'Open', type: 'normal', checked: undefined });
            expect(cb).toHaveBeenCalledWith('Open', 'normal', undefined);
        });

        it('inserts an item at a position past the end by appending', () => {
            service.addMenu('File', undefined as any);
            service.addMenuItem(0, 'A', vi.fn(), undefined as any, undefined as any);
            expect(service.addMenuItem(0, 'B', vi.fn(), 99, undefined as any)).toBe(1);
        });

        it('builds nested submenus through itemIndex', () => {
            service.addMenu('File', undefined as any);
            service.addMenuItem(0, 'Recent', vi.fn(), undefined as any, undefined as any);
            // first child of a normal item: the item turns into a submenu
            expect(service.addMenuItem(0, 'a.txt', vi.fn(), 0, 0)).toBe(0);
            expect(service.addMenuItem(0, 'b.txt', vi.fn(), undefined as any, 0)).toBe(1);

            const recent = electron.appMenu!.items[0].submenu!.items[0];
            expect(recent.type).toBe('submenu');
            expect(recent.submenu!.items.map(i => i.label)).toEqual(['a.txt', 'b.txt']);
            expect(service.getMenuItemsCount(0, 0)).toBe(2);

            service.removeMenuItem(0, 0, 0);
            service.removeMenuItem(0, 0, 0);
            // the last child removed: the item becomes a normal item again
            expect(electron.appMenu!.items[0].submenu!.items[0].type).toBe('normal');
            expect(service.getMenuItemsCount(0, 0)).toBe(0);
        });

        it('removes menu items and whole menus', () => {
            service.addMenu('File', undefined as any);
            service.addMenu('Edit', undefined as any);
            service.addMenuItem(0, 'Open', vi.fn(), undefined as any, undefined as any);
            service.addMenuItem(0, 'Save', vi.fn(), undefined as any, undefined as any);

            service.removeMenuItem(0, 0, undefined as any);
            expect(service.getMenuItemText(0, 0)).toBe('Save');

            service.removeMenu(1);
            expect(appLabels()).toEqual(['File']);
            service.removeMenu(0);
            expect(service.isCleanMenu()).toBe(true);
        });

        it('removeAllMenuItems empties a menu or a submenu', () => {
            service.addMenu('File', undefined as any);
            service.addMenuItem(0, 'Recent', vi.fn(), undefined as any, undefined as any);
            service.addMenuItem(0, 'a.txt', vi.fn(), 0, 0);

            service.removeAllMenuItems(0, 0);
            expect(electron.appMenu!.items[0].submenu!.items[0].type).toBe('normal');

            service.removeAllMenuItems(0, undefined as any);
            expect(service.getMenuItemsCount(0, undefined as any)).toBe(0);
        });

        it('removeAllMenuItems on the only macOS menu falls back to the clean menu', () => {
            service = createService({ platform: 'darwin' });
            service.addMenu('File', undefined as any);
            service.removeAllMenuItems(0, undefined as any);
            expect(appLabels()).toEqual(['App name']);
        });

        it('adds role items and role menus', () => {
            service.addMenu('Edit', undefined as any);
            electron.menuJSON = JSON.stringify([{ label: 'Edit', submenu: [{ role: 'copy' }] }]);
            service.addRoleItem(0, 'copy', undefined as any, undefined as any, undefined as any);
            const copy = electron.appMenu!.items[0].submenu!.items[0];
            expect(copy.role).toBe('copy');

            service.addRoleItem(0, 'windowMenu', 'Window', undefined as any, undefined as any);
            expect(appLabels()).toContain('Window');
        });

        it('adds the developer tools menu only once and opens detached dev tools', () => {
            vi.useFakeTimers();
            try {
                expect(service.addDevToolsMenu()).toBe(0);
                expect(service.addDevToolsMenu()).toBe(0);
                expect(appLabels()).toEqual(['Developer Tools']);

                electron.appMenu!.items[0].submenu!.items[0].click!();
                expect(electron.window.webContents.openDevTools).toHaveBeenCalledWith({ mode: 'detach' });
                vi.advanceTimersByTime(10);
                expect(electron.browserWindows[0].bounds.width).toBe(110);
            } finally {
                vi.useRealTimers();
            }
        });

        it('returns 0 menus without an application menu', () => {
            expect(service.getMenuCount()).toBe(0);
            expect(service.getMenuText(0)).toBeNull();
            expect(service.getMenuIndexByText('x')).toBe(-1);
            expect(service.getMenuItemIndexByText(0, 'x')).toBe(-1);
            expect(service.getMenuItemText(0, 0)).toBeNull();
        });

        it('ignores calls with an invalid menu index', () => {
            service.addMenu('File', undefined as any);
            expect(service.addMenuItem(5, 'x', vi.fn(), undefined as any, undefined as any)).toBe(-1);
            expect(service.getMenuItemsCount(5, undefined as any)).toBe(-1);
            service.removeMenu(undefined as any);
            service.removeAllMenuItems(5, undefined as any);
            expect(appLabels()).toEqual(['File']);
        });
    });

    describe('new (JSMenu) menu api', () => {
        let service: NGDesktopUIService;
        beforeEach(() => service = createService());

        const jsMenu = {
            items: [
                {
                    itemID: 'file', menuText: 'File', items: [
                        { itemID: 'open', menuText: 'Open', tooltipText: 'Open a file', enabled: true, extraProperties: { NGDesktop: { accelerator: 'Ctrl+O', sublabel: 'sub' } } },
                        { itemID: 'auto', menuText: 'Autosave', extraProperties: { NGDesktop: { type: 'checkbox', checked: true } } },
                        { itemID: 'quit', menuText: 'Quit', extraProperties: { NGDesktop: { role: 'quit' } } }
                    ]
                },
                { itemID: 'help' }
            ]
        };

        it('setMenu converts a JSMenu to an Electron menu and routes clicks by itemID', () => {
            const cb = vi.fn();
            expect(service.setMenu(jsMenu, cb)).toBe(true);
            expect(appLabels()).toEqual(['File', 'help']);

            const file = electron.appMenu!.template[0];
            expect(file.submenu[0]).toMatchObject({ label: 'Open', toolTip: 'Open a file', enabled: true, accelerator: 'Ctrl+O', sublabel: 'sub' });
            expect(file.submenu[1]).toMatchObject({ type: 'checkbox', checked: true });
            expect(file.submenu[2].role).toBe('quit');
            expect(file.submenu[2].click).toBeUndefined();

            file.submenu[0].click();
            expect(cb).toHaveBeenCalledWith('open');
            expect(service.getMenuAPIMode()).toBe('new-api');
        });

        it('setMenu with an empty menu shows the clean menu', () => {
            expect(service.setMenu({ items: [] })).toBe(true);
            expect(electron.appMenu!.items).toEqual([]);
            expect(warn).toHaveBeenCalled();

            service = createService({ platform: 'darwin' });
            service.setMenu(null);
            expect(appLabels()).toEqual(['App name']);
        });

        it('updateMenu merges new items into the existing menu by label', () => {
            service.setMenu(jsMenu);
            expect(service.updateMenu({
                items: [
                    { itemID: 'file', menuText: 'File', items: [{ itemID: 'save', menuText: 'Save' }] },
                    { itemID: 'tools', menuText: 'Tools' }
                ]
            })).toBe(true);

            expect(appLabels()).toEqual(['File', 'help', 'Tools']);
            const fileItems = electron.appMenu!.template[0].submenu.map((i: any) => i.label);
            expect(fileItems).toEqual(['Open', 'Autosave', 'Quit', 'Save']);
        });

        it('updateMenu rejects a missing menu', () => {
            expect(service.updateMenu(null)).toBe(false);
        });

        it('blocks mixing the old and new api until the menu is reset', () => {
            service.setMenu(jsMenu);
            expect(service.addMenu('Old', undefined as any)).toBe(-1);
            expect(error).toHaveBeenCalledWith(expect.stringContaining('Cannot use addMenu()'));

            service.removeAllMenus();
            expect(service.getMenuAPIMode()).toBeNull();
            expect(service.addMenu('Old', undefined as any)).toBe(0);
            expect(service.setMenu(jsMenu)).toBe(false);
            expect(service.updateMenu(jsMenu)).toBe(false);
        });

        it('every old api method is blocked on a new api menu', () => {
            service.setMenu(jsMenu);
            const cb = vi.fn();
            expect(service.getMenuIndexByText('File')).toBe(-1);
            expect(service.getMenuText(0)).toBeNull();
            expect(service.getMenuCount()).toBe(0);
            expect(service.addSeparator(0, 0, undefined as any)).toBe(-1);
            expect(service.addMenuItem(0, 'x', cb, 0, undefined as any)).toBe(-1);
            expect(service.getMenuItemsCount(0, undefined as any)).toBe(-1);
            expect(service.addCheckBox(0, 'x', cb, true, 0, undefined as any)).toBe(-1);
            expect(service.addRadioButton(0, 'x', cb, true, 0, undefined as any)).toBe(-1);
            expect(service.addRoleItem(0, 'copy', 'x', 0, undefined as any)).toBe(-1);
            expect(service.getMenuItemIndexByText(0, 'x')).toBe(-1);
            expect(service.getMenuItemText(0, 0)).toBeNull();
            service.removeMenu(0);
            service.removeMenuItem(0, 0, undefined as any);
            service.removeAllMenuItems(0, undefined as any);
            expect(appLabels()).toEqual(['File', 'help']);
        });

        it('resetMenuToDefault also resets the api mode', () => {
            service.setMenu(jsMenu);
            service.resetMenuToDefault();
            expect(service.getMenuAPIMode()).toBeNull();
        });
    });

    describe('tray menu', () => {
        it('done() builds the tray with icon, title, tooltip and items', () => {
            const service = createService();
            const click = vi.fn();
            (service as any).trayMenu = {
                title: 'App', tooltip: 'My app', icon: [1, 2], pressedIcon: [3],
                trayMenuItems: [
                    { label: 'Show', type: 'normal', click },
                    { label: 'Notify', type: 'checkbox', checked: true, click },
                    { type: 'separator' },
                    { label: 'Quit', type: 'role', role: 'quit' }
                ]
            };
            (service as any).done();

            const tray = electron.trays[0];
            expect(tray.image).toBe('icon:trayIcon');
            expect(tray.pressedImage).toBe('icon:pressedTrayIcon');
            expect(tray.title).toBe('App');
            expect(tray.toolTip).toBe('My app');
            expect(tray.contextMenu.items.map((i: any) => i.type)).toEqual(['normal', 'checkbox', 'separator', 'normal']);
            expect(tray.contextMenu.items[3].role).toBe('quit');

            tray.contextMenu.items[0].click({ label: 'Show', type: 'normal', checked: undefined });
            expect(click).toHaveBeenCalledWith('Show', 'normal', undefined);

            // second call reuses the tray and clears title/tooltip when they are gone
            (service as any).trayMenu = { trayMenuItems: [], icon: [9] };
            (service as any).done();
            expect(electron.trays.length).toBe(1);
            expect(tray.title).toBe('');
            expect(tray.toolTip).toBe('');
        });
    });

    describe('window and browser views', () => {
        let service: NGDesktopUIService;
        beforeEach(() => service = createService());

        it('forwards the window calls', () => {
            service.showWindow();
            service.hideWindow();
            service.maximizeWindow();
            service.unmaximizeWindow();
            service.minimmizeWindow();
            service.restoreWindow();
            service.setWindowSize(1024, 768);
            service.setFullScreen(true);
            service.setMenuBarVisibility(false);
            const w = electron.window;
            expect(w.show).toHaveBeenCalled();
            expect(w.hide).toHaveBeenCalled();
            expect(w.maximize).toHaveBeenCalled();
            expect(w.unmaximize).toHaveBeenCalled();
            expect(w.minimize).toHaveBeenCalled();
            expect(w.restore).toHaveBeenCalled();
            expect(w.setSize).toHaveBeenCalledWith(1024, 768);
            expect(w.setFullScreen).toHaveBeenCalledWith(true);
            expect(w.setMenuBarVisibility).toHaveBeenCalledWith(false);

            expect(service.getWindowSize()).toEqual([800, 600]);
            expect(service.isMinimized()).toBe(false);
            expect(service.isMaximized()).toBe(true);
            expect(service.isFullScreen()).toBe(false);
            expect(service.isNormal()).toBe(true);
            expect(service.isVisible()).toBe(true);
        });

        it('hideWindow minimizes on macOS', () => {
            service = createService({ platform: 'darwin' });
            service.hideWindow();
            expect(electron.window.minimize).toHaveBeenCalled();
            expect(electron.window.hide).not.toHaveBeenCalled();
        });

        it('zoom factor accepts values in (0, 5] only', () => {
            expect(service.setZoomFactor(1.5)).toBe(true);
            expect(service.getZoomFactor()).toBe(1.5);
            expect(service.setZoomFactor(0)).toBe(false);
            expect(service.setZoomFactor(6)).toBe(false);
        });

        it('creates, scripts and closes browser views', async () => {
            const id = service.createBrowserView(10, 20, 300, 200, 'https://example.com');
            const view = electron.browserViews[0];
            expect(view.bounds).toEqual({ x: 10, y: 20, width: 300, height: 200 });
            expect(view.webContents.loadURL).toHaveBeenCalledWith('https://example.com');
            expect(electron.window.addBrowserView).toHaveBeenCalledWith(view);

            const cb = vi.fn();
            service.injectJSIntoBrowserView(id, 'document.title', cb);
            await Promise.resolve();
            await Promise.resolve();
            expect(cb).toHaveBeenCalledWith('result');

            view.webContents.executeJavaScript.mockRejectedValueOnce(new Error('boom'));
            service.injectJSIntoBrowserView(id, 'bad()', cb);
            await Promise.resolve();
            await Promise.resolve();
            expect(cb).toHaveBeenLastCalledWith(null, 'boom');

            service.closeBrowserView(id);
            expect(electron.window.removeBrowserView).toHaveBeenCalledWith(view);
            service.closeBrowserView(id); // unknown now: no-op
            expect(electron.window.removeBrowserView).toHaveBeenCalledTimes(1);
        });

        it('sets how external links are opened', () => {
            service.useDefaultBrowserForExternalLinks(true);
            expect(electron.ipcRenderer.send).toHaveBeenCalledWith('ngdesktop-useDefaultBrowserForExternal', true);
        });
    });

    describe('close callback', () => {
        let service: NGDesktopUIService;
        beforeEach(() => service = createService());

        it('registers once, answers the close request and unregisters', async () => {
            const callback = vi.fn(async () => false);
            expect(service.registerOnCloseMethod(callback as any)).toBe(true);
            expect(service.registerOnCloseMethod(callback as any)).toBe(false);
            expect(electron.ipcRenderer.send).toHaveBeenCalledWith('ngdesktop-enable-closeOnRequest', true);

            electron.ipcRenderer.emit('ngdesktop-close-request');
            await Promise.resolve();
            await Promise.resolve();
            expect(electron.ipcRenderer.send).toHaveBeenCalledWith('ngdesktop-close-response', false);

            service.unregisterOnCloseMethod();
            expect(electron.ipcRenderer.listenerCount('ngdesktop-close-request')).toBe(0);
            expect(electron.ipcRenderer.send).toHaveBeenCalledWith('ngdesktop-enable-closeOnRequest', false);
            service.unregisterOnCloseMethod(); // nothing registered: no-op
        });

        it('lets the window close when the callback fails', async () => {
            const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
            const failure = new Error('callback failed');
            service.registerOnCloseMethod((() => Promise.reject(failure)) as any);
            // the service rethrows inside the promise chain; swallow that here
            const unhandled = (e: PromiseRejectionEvent) => e.preventDefault();
            window.addEventListener('unhandledrejection', unhandled);
            const onUnhandled = () => undefined;
            process.on('unhandledRejection', onUnhandled);
            try {
                electron.ipcRenderer.emit('ngdesktop-close-request');
                await new Promise(resolve => setTimeout(resolve, 0));
                expect(electron.ipcRenderer.send).toHaveBeenCalledWith('ngdesktop-close-response', true);
                expect(log).toHaveBeenCalledWith(failure);
            } finally {
                window.removeEventListener('unhandledrejection', unhandled);
                process.off('unhandledRejection', onUnhandled);
            }
        });
    });
});
