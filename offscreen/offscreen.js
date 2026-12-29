// Runs the audio effects on captured tabs (see "Whole-tab processing" in background.js)
const { AudioChain } = VAMAudio;
const { defaultAudio } = VAMSettings;

const sessions = new Map(); // tabId -> { stream, context, chain }

const render = ({ chain }, state) => chain.update(state.enabled ? state.audioSettings : defaultAudio(), state.reverbQuality);

async function start(tabId, streamId, state) {
  stop(tabId, true);
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } }
  });
  const context = new AudioContext();
  const session = { stream, context, chain: new AudioChain(context) };
  sessions.set(tabId, session);

  // A captured tab goes silent, so its sound has to be played back from here
  context.createMediaStreamSource(stream).connect(session.chain.input);
  render(session, state);
  stream.getAudioTracks()[0].addEventListener('ended', () => stop(tabId));
}

function stop(tabId, quiet = false) {
  const session = sessions.get(tabId);
  if (session) {
    sessions.delete(tabId);
    session.stream.getTracks().forEach((track) => track.stop());
    session.context.close();
  }
  if (!quiet) chrome.runtime.sendMessage({ type: 'vam:capture-ended', tabId });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type !== 'vam:offscreen') return;
  switch (message.action) {
    case 'start':
      start(message.tabId, message.streamId, message.state).then(() => sendResponse({ ok: true }), (error) => {
        stop(message.tabId, true);
        sendResponse({ ok: false, error: error.message });
      });
      return true;
    case 'stop':
      stop(message.tabId);
      sendResponse({ ok: true });
      break;
    case 'state':
      for (const session of sessions.values()) render(session, message.state);
      break;
  }
});

// The spectrum in the popup
chrome.runtime.onConnect.addListener((port) => {
  if (!port.name.startsWith('vam:meter:')) return;
  const session = () => sessions.get(Number(port.name.split(':')[2]));
  session()?.chain.setMeter(true);
  port.onDisconnect.addListener(() => session()?.chain.setMeter(false));
  port.onMessage.addListener(() => {
    const spectrum = session()?.chain.readSpectrum();
    if (spectrum) port.postMessage({ type: 'spectrum', frame: 'tab', ...spectrum });
  });
});
