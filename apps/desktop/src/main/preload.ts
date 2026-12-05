import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type Api, type AppEvent } from '../shared/ipc.ts'

const api: Api = {
  getState: () => ipcRenderer.invoke(IPC.getState),
  updateSettings: (patch) => ipcRenderer.invoke(IPC.updateSettings, patch),
  startSession: () => ipcRenderer.invoke(IPC.startSession),
  stopSession: () => ipcRenderer.invoke(IPC.stopSession),
  setDemo: (on) => ipcRenderer.invoke(IPC.setDemo, on),
  openJoinUrl: () => ipcRenderer.invoke(IPC.openJoinUrl),
  copyJoinUrl: () => ipcRenderer.invoke(IPC.copyJoinUrl),
  saveKey: (provider, key) => ipcRenderer.invoke(IPC.saveKey, provider, key),
  removeKey: (provider) => ipcRenderer.invoke(IPC.removeKey, provider),
  refreshModels: () => ipcRenderer.invoke(IPC.refreshModels),
  downloadSpeechModel: () => ipcRenderer.invoke(IPC.downloadSpeechModel),
  cancelSpeechModel: () => ipcRenderer.invoke(IPC.cancelSpeechModel),
  startListening: () => ipcRenderer.invoke(IPC.startListening),
  stopListening: () => ipcRenderer.invoke(IPC.stopListening),
  sendAudio: (pcm) => ipcRenderer.send(IPC.audio, pcm),
  pullOllamaModel: (model) => ipcRenderer.invoke(IPC.pullOllamaModel, model),
  cancelOllamaPull: () => ipcRenderer.invoke(IPC.cancelOllamaPull),
  onEvent: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, event: AppEvent) => listener(event)
    ipcRenderer.on(IPC.event, handler)
    return () => ipcRenderer.removeListener(IPC.event, handler)
  },
}

contextBridge.exposeInMainWorld('pentecost', api)
