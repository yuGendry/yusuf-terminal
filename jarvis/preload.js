// Safe bridge between the UI and the main process.
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (ch) => (...args) => ipcRenderer.invoke(ch, ...args);
const on = (ch) => (cb) => {
  const fn = (_e, payload) => cb(payload);
  ipcRenderer.on(ch, fn);
  return () => ipcRenderer.removeListener(ch, fn);
};

contextBridge.exposeInMainWorld('jarvis', {
  init: invoke('init'),
  updateSettings: invoke('settings:update'),
  scanLibrary: invoke('library:scan'),
  launchGame: invoke('game:launch'),
  openStore: invoke('game:store'),
  openGameFolder: invoke('game:folder'),
  pickExe: invoke('game:pickExe'),
  addCustomGame: invoke('game:addCustom'),
  removeCustomGame: invoke('game:removeCustom'),
  activity: invoke('activity:summary'),
  snapshot: invoke('monitor:snapshot'),
  clearActivity: invoke('activity:clear'),
  topProcesses: invoke('processes:top'),
  closeProcess: invoke('process:close'),
  openApp: invoke('app:open'),
  openTarget: invoke('app:openTarget'),
  appIndex: invoke('app:index'),
  openUrl: invoke('url:open'),
  musicPlay: invoke('music:play'),
  musicControl: invoke('music:control'),
  musicState: invoke('music:state'),
  engageGameMode: invoke('gamemode:engage'),
  disengageGameMode: invoke('gamemode:disengage'),
  ask: invoke('ai:ask'),
  stop: invoke('ai:stop'),
  resetChat: invoke('ai:reset'),
  chatHistory: invoke('ai:history'),
  localStatus: invoke('local:status'),
  localRecommended: invoke('local:recommended'),
  localInstall: invoke('local:install'),
  localStart: invoke('local:start'),
  contactTest: invoke('contact:test'),
  contactAway: invoke('contact:away'),
  localPull: invoke('local:pull'),
  localCancelPull: invoke('local:cancelPull'),
  minimize: invoke('win:minimize'),
  maximize: invoke('win:maximize'),
  close: invoke('win:close'),
  quit: invoke('win:quit'),
  on: {
    stats: on('stats'),
    activity: on('activity'),
    alert: on('alert'),
    game: on('game'),
    library: on('library'),
    music: on('music'),
    gamemode: on('gamemode'),
    delta: on('ai:delta'),
    tool: on('ai:tool'),
    done: on('ai:done'),
    error: on('ai:error'),
    summon: on('ui:summon'),
    winState: on('win:state'),
    localProgress: on('local:progress'),
  },
});
