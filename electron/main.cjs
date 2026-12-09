// Desktop shell: serves dist/ on localhost and opens a window. Steamworks hooks go here later.
const { app, BrowserWindow, globalShortcut } = require('electron');
const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', 'dist');
// Prefer the dedicated graphics card on laptops / multi-GPU PCs and never fall back to software rendering.
app.commandLine.appendSwitch('force_high_performance_gpu');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.vrm': 'model/gltf-binary', '.glb': 'model/gltf-binary', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.spz': 'application/octet-stream', '.ply': 'application/octet-stream', '.wasm': 'application/wasm' };
function serve() {
  return new Promise((res) => {
    const srv = http.createServer((req, rsp) => {
      const p = path.normalize(path.join(ROOT, decodeURIComponent(req.url.split('?')[0]) === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0])));
      if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { rsp.writeHead(404); return rsp.end(); }
      rsp.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', 'Content-Length': fs.statSync(p).size });
      if (req.method === 'HEAD') return rsp.end();
      fs.createReadStream(p).pipe(rsp);
    }).listen(0, '127.0.0.1', () => res(srv.address().port));
  });
}
app.whenReady().then(async () => {
  const port = await serve();
  const win = new BrowserWindow({ width: 1600, height: 900, backgroundColor: '#07050a', autoHideMenuBar: true, title: 'Deadlight', webPreferences: { backgroundThrottling: false } });
  win.setMenu(null);
  win.loadURL(`http://127.0.0.1:${port}/index.html`);
  globalShortcut.register('F11', () => win.setFullScreen(!win.isFullScreen()));
  globalShortcut.register('F12', () => win.webContents.toggleDevTools());
});
app.on('window-all-closed', () => app.quit());
