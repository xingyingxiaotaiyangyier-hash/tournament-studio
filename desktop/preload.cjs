const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('StudioVault',{
 status:()=>ipcRenderer.invoke('ts147:status'),
 load:(id,keys)=>ipcRenderer.invoke('ts147:load',id,keys),
 migrate:(rows,cards)=>ipcRenderer.invoke('ts147:migrate',rows,cards),
 save:(revision,changes,cards)=>ipcRenderer.invoke('ts147:save',revision,changes,cards),
 backup:(revision,label)=>ipcRenderer.invoke('ts147:backup',revision,label),
 list:()=>ipcRenderer.invoke('ts147:list'),
 verify:(id)=>ipcRenderer.invoke('ts147:verify',id)
});
