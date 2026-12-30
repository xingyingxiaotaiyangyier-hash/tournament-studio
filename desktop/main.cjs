const { app, BrowserWindow, Menu, protocol, net, session } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const origin = 'studio://app';
protocol.registerSchemesAsPrivileged([{scheme:'studio', privileges:{standard:true, secure:true, supportFetchAPI:true, corsEnabled:true, stream:true}}]);
app.setName('Tournament Studio');
app.setAppUserModelId('studio.tournament.desktop');
const profile = app.commandLine.getSwitchValue('user-data-dir');
app.setPath('userData', profile && path.isAbsolute(profile) ? profile : path.join(app.getPath('appData'), 'Tournament Studio'));

function openWindow() {
  const win = new BrowserWindow({
    width:1440, height:920, minWidth:800, minHeight:600, backgroundColor:'#101926',
    icon:path.join(__dirname,'resources','icon.ico'),
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true, nodeIntegration:false, sandbox:true, webSecurity:true}
  });
  win.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  win.webContents.on('will-navigate',(event,url) => { if(url !== origin + '/') event.preventDefault(); });
  win.webContents.on('will-attach-webview',event => event.preventDefault());
  win.loadURL(origin + '/');
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if(app.isReady()) openWindow(); });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    session.defaultSession.setPermissionRequestHandler((_wc,_permission,callback) => callback(false));
    session.defaultSession.webRequest.onHeadersReceived((details, done) => done({responseHeaders:{...details.responseHeaders, 'Content-Security-Policy': ["default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'none'"]}}));
    const root = path.join(__dirname,'renderer');
    protocol.handle('studio', request => {
      const url = new URL(request.url);
      if (url.host !== 'app' || request.method !== 'GET') return new Response(null,{status:403});
      const name = decodeURIComponent(url.pathname).slice(1) || 'index.html';
      if (!/^(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+$/.test(name) || name.split('/').some(s=>s==='.' || s==='..')) return new Response(null,{status:403});
      return net.fetch(pathToFileURL(path.join(root,name)).href);
    });
    const {ipcMain}=require('electron');
    const vault=require('./vault.cjs').createVault(path.join(app.getPath('userData'),'tournaments-147.sqlite'));
    const marker='升级完结版前 · V1.5.9';
    try{
      const current=vault.status();
      if(current.source!=null&&!vault.list().snapshots.some(s=>s.label===marker)){
        vault.backup(current.revision,marker);
      }
    }catch(error){
      require('electron').dialog.showErrorBox('无法建立升级恢复点',String(error));
      vault.close();app.quit();return;
    }
    for(const key of ['status','load','migrate','save','backup','verify','list']){
      ipcMain.handle('ts147:'+key,(event,...args)=>{
        if(event.senderFrame!==event.sender.mainFrame||event.senderFrame.url!==origin+'/')throw Error('仅限赛事工作室主窗口');
        return vault[key](...args);
      });
    }
    app.on('will-quit',()=>vault.close());
    openWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
