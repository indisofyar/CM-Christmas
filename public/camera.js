// The camera for uploaded looks.
// An uploaded look runs in a sandboxed frame with no origin of its own (so it can't reach the site, its cookies or the
// admin), and browsers never give such a frame the camera. So the site asks for the camera itself, on the look's
// behalf, and passes the picture in, frame by frame. Inside the look, navigator.mediaDevices.getUserMedia() works as
// usual (video only): the stream it gets is drawn from those frames. Nothing is recorded, stored or sent anywhere.

// Runs inside the look, before its own code (the server adds it to every uploaded page; the upload preview adds it too).
export function cameraShim() {
  const md = navigator.mediaDevices;
  if (!md) return;
  const fail = (name, message) => new DOMException(message, name);
  md.getUserMedia = constraints => new Promise((resolve, reject) => {
    const want = constraints && constraints.video;
    if (!want) return reject(fail('TypeError', 'Ask for video: only the camera can be used here.'));
    if (constraints.audio) return reject(fail('NotAllowedError', 'Only the camera can be used here, not the microphone.'));
    const { port1: port, port2 } = new MessageChannel();
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
    let track = null;
    port.onmessage = ({ data }) => {
      if (data.error) { port.close(); reject(fail(data.error, data.message || 'The camera isn’t available.')); }
      else if (data.size) {
        [canvas.width, canvas.height] = data.size;
        const stream = canvas.captureStream();
        track = stream.getVideoTracks()[0];
        const stop = track.stop.bind(track);
        track.stop = () => { try { port.postMessage('stop'); } catch {} port.close(); stop(); };
        resolve(stream);
      } else if (data.frame) {
        if (canvas.width !== data.frame.width || canvas.height !== data.frame.height) [canvas.width, canvas.height] = [data.frame.width, data.frame.height];
        ctx.drawImage(data.frame, 0, 0); data.frame.close();
        port.postMessage('more');   // ready for the next one
      } else if (data.ended && track) { track.stop(); track.dispatchEvent(new Event('ended')); }
    };
    parent.postMessage({ cm: 'camera', video: typeof want === 'object' ? want : {} }, '*', [port2]);
  });
}

// Runs in the site (and the admin page): answers camera requests from the frames that `allowed` accepts. The camera
// stops when the look stops it, as soon as its frame is gone, or once `allowed` stops accepting it.
export function relayCameras(allowed) {
  addEventListener('message', async e => {
    const d = e.data, port = e.ports && e.ports[0];
    if (!d || d.cm !== 'camera' || !port) return;
    const el = [...document.querySelectorAll('iframe')].find(f => f.contentWindow === e.source);
    if (!el || !allowed(el)) return port.postMessage({ error: 'NotAllowedError', message: 'Only the look on screen can use the camera.' });
    const v = d.video && typeof d.video === 'object' ? d.video : {}, video = {};
    for (const k of ['facingMode', 'width', 'height', 'aspectRatio', 'frameRate', 'deviceId']) if (k in v) video[k] = v[k];
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: Object.keys(video).length ? video : true }); }
    catch (err) { return port.postMessage({ error: err.name || 'NotAllowedError', message: err.message }); }
    let done = false, ready = true;
    const stop = () => { if (done) return; done = true; stream.getTracks().forEach(t => t.stop()); port.close(); };
    port.onmessage = ({ data }) => { if (data === 'more') ready = true; else if (data === 'stop') stop(); };
    stream.getVideoTracks()[0].addEventListener('ended', () => { try { port.postMessage({ ended: true }); } catch {} stop(); });
    const cam = document.createElement('video'); cam.muted = true; cam.playsInline = true; cam.srcObject = stream;
    await cam.play().catch(() => {});
    if (!cam.videoWidth) await new Promise(r => cam.addEventListener('loadedmetadata', r, { once: true }));
    // no wider than 960 pixels: plenty for a look, and light enough to pass in 30 times a second
    const k = Math.min(1, 960 / cam.videoWidth), w = Math.round(cam.videoWidth * k), h = Math.round(cam.videoHeight * k);
    port.postMessage({ size: [w, h] });
    const tick = async () => {
      if (done) return;
      if (!el.isConnected || el.contentWindow !== e.source) return stop();   // the look has gone
      if (!allowed(el)) { try { port.postMessage({ ended: true }); } catch {} return stop(); }   // no longer allowed (the screensaver started): off
      if (ready && cam.readyState >= 2) {
        ready = false;
        try { const frame = await createImageBitmap(cam, { resizeWidth: w, resizeHeight: h }); if (done) frame.close(); else port.postMessage({ frame }, [frame]); }
        catch { ready = true; }
      }
      setTimeout(tick, 33);
    };
    tick();
  });
}
