// Голос: прямые WebRTC-соединения со всеми в комнате (mesh), «вежливое» согласование,
// Opus с высоким битрейтом и защитой от потерь, громкость каждого до 200%, статистика связи.

function tuneOpus(sdp, kbps) {
  const m = sdp.match(/a=rtpmap:(\d+) opus\/48000/i);
  if (!m) return sdp;
  const pt = m[1];
  const re = new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`);
  const params = {};
  const f = sdp.match(re);
  if (f) for (const kv of f[1].split(';')) { const [k, v] = kv.trim().split('='); if (k) params[k] = v; }
  Object.assign(params, {
    minptime: '10', useinbandfec: '1', usedtx: '0', stereo: '0', 'sprop-stereo': '0',
    maxaveragebitrate: String(kbps * 1000), maxplaybackrate: '48000', cbr: '0',
  });
  const line = `a=fmtp:${pt} ` + Object.entries(params).map(([k, v]) => `${k}=${v}`).join(';');
  return f ? sdp.replace(re, line) : sdp.replace(new RegExp(`(a=rtpmap:${pt} opus/48000[^\\r\\n]*)`, 'i'), `$1\r\n${line}`);
}

export class Voice {
  constructor(net, mic) {
    this.net = net;
    this.mic = mic;
    this.peers = new Map();
    this.early = new Map();
    this.room = null;
    this.myId = null;
    this.ice = [];
    this.bitrate = 96;
    this.outputId = 'default';
    this.master = 1;
    this.deaf = false;
    this.userVol = {};
    this.relayOnly = false;
    this.listeners = new Set();
    this.statsTimer = setInterval(() => this._stats(), 2000);
  }
  onChange(fn) { this.listeners.add(fn); }
  _changed() { for (const fn of this.listeners) fn(); }

  start(room) { this.room = room; this._changed(); }
  stop() {
    for (const id of [...this.peers.keys()]) this._drop(id);
    this.room = null;
    this.early.clear();
    this._changed();
  }

  /** Сверить соединения со списком присутствия. */
  sync(users) {
    if (!this.room) return;
    const want = new Set(users.filter((u) => u.voice === this.room && u.id !== this.myId).map((u) => u.id));
    for (const id of want) if (!this.peers.has(id)) this._add(id);
    for (const id of [...this.peers.keys()]) if (!want.has(id)) this._drop(id);
  }

  _add(id) {
    const pc = new RTCPeerConnection({
      iceServers: this.ice, bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require',
      iceTransportPolicy: this.relayOnly ? 'relay' : 'all',
    });
    // инициатор — тот, у кого id меньше: встречных предложений не бывает
    const p = {
      id, pc, caller: this.myId < id, polite: this.myId > id, makingOffer: false, ignoreOffer: false, answerPending: false,
      chain: Promise.resolve(), audio: null, stream: null, boost: null,
      state: 'connecting', rtt: null, relay: false, lossPct: 0, bytesIn: 0, since: performance.now(),
    };
    this.peers.set(id, p);
    const dbg = (...a) => { if (this.debug) console.warn('[voice]', id, ...a); };
    p.dbg = dbg;
    dbg('создаю соединение, инициатор =', p.caller, 'ice =', JSON.stringify(this.ice));
    pc.onsignalingstatechange = () => dbg('signaling', pc.signalingState);
    pc.oniceconnectionstatechange = () => dbg('ice', pc.iceConnectionState);
    pc.onicegatheringstatechange = () => dbg('gathering', pc.iceGatheringState);
    p.localStream = new MediaStream([this.mic.track]);
    if (p.caller) p.sender = pc.addTransceiver(this.mic.track, { direction: 'sendrecv', streams: [p.localStream] }).sender;
    pc.onnegotiationneeded = async () => {
      if (!p.caller) return; // отвечающая сторона не предлагает сама
      try {
        p.makingOffer = true;
        const offer = await pc.createOffer();
        if (pc.signalingState !== 'stable') return;
        offer.sdp = tuneOpus(offer.sdp, this.bitrate);
        await pc.setLocalDescription(offer);
        this._signal(id, { description: pc.localDescription.toJSON() });
      } catch (e) { console.warn('offer', e); } finally { p.makingOffer = false; }
    };
    pc.onicecandidate = ({ candidate }) => { if (candidate) this._signal(id, { candidate: candidate.toJSON() }); };
    pc.ontrack = (e) => this._attach(p, e.streams[0] || new MediaStream([e.track]));
    pc.onconnectionstatechange = () => {
      p.state = pc.connectionState;
      if (p.state === 'connected') { p.since = performance.now(); this._applyBitrate(p); }
      if (p.state === 'failed') this._restart(p);
      if (p.state === 'disconnected') setTimeout(() => { if (pc.connectionState === 'disconnected') this._restart(p); }, 3000);
      this._changed();
    };
    const queued = this.early.get(id);
    if (queued) { this.early.delete(id); for (const d of queued) this.signal(id, d); }
    this._changed();
  }
  _restart(p) {
    if (p.caller) { try { p.pc.restartIce(); } catch { /* */ } }
    else this._signal(p.id, { restart: true }); // просим инициатора перезапустить связь
  }
  _drop(id) {
    const p = this.peers.get(id);
    if (!p) return;
    this.peers.delete(id);
    try { p.pc.close(); } catch { /* */ }
    if (p.audio) { p.audio.pause(); p.audio.srcObject = null; }
    if (p.boost) { try { p.boost.src.disconnect(); p.boost.gain.disconnect(); p.boost.lim.disconnect(); } catch { /* */ } }
    this._changed();
  }
  _signal(to, data) {
    const ok = this.net.send({ t: 'signal', to, data });
    if (this.debug) console.warn('[voice]', to, 'отправил', data.description ? data.description.type : 'candidate', ok ? '' : '(НЕ ОТПРАВЛЕНО)');
  }

  /** Входящий сигнал от участника. */
  signal(from, data) {
    const p = this.peers.get(from);
    if (!p) {
      if (!this.room) return;
      const q = this.early.get(from) || [];
      q.push(data); this.early.set(from, q.slice(-50));
      return;
    }
    p.chain = p.chain.then(() => this._handle(p, data)).catch((e) => console.warn('signal', e));
  }
  async _handle(p, data) {
    const pc = p.pc;
    p.dbg?.('получил', data.description ? data.description.type : 'candidate ' + (data.candidate?.candidate || '').split(' ').slice(4, 8).join(' '));
    if (data.description) {
      const d = data.description;
      const ready = !p.makingOffer && (pc.signalingState === 'stable' || p.answerPending);
      const collision = d.type === 'offer' && !ready;
      p.ignoreOffer = !p.polite && collision;
      if (p.ignoreOffer) return;
      p.answerPending = d.type === 'answer';
      await pc.setRemoteDescription(d);
      p.answerPending = false;
      if (d.type === 'offer') {
        if (!p.sender) {
          // отвечающая сторона: отдаём свой микрофон в полученный канал
          const tr = pc.getTransceivers().find((x) => x.receiver.track.kind === 'audio');
          if (tr) {
            tr.direction = 'sendrecv';
            await tr.sender.replaceTrack(this.mic.track);
            tr.sender.setStreams?.(p.localStream);
            p.sender = tr.sender;
          }
        }
        const ans = await pc.createAnswer();
        ans.sdp = tuneOpus(ans.sdp, this.bitrate);
        await pc.setLocalDescription(ans);
        this._signal(p.id, { description: pc.localDescription.toJSON() });
      }
    } else if (data.restart) {
      if (p.caller) { try { pc.restartIce(); } catch { /* */ } }
    } else if (data.candidate) {
      try { await pc.addIceCandidate(data.candidate); } catch (e) { if (!p.ignoreOffer) console.warn('ice', e); }
    }
  }

  async _applyBitrate(p) {
    if (!p.sender) return;
    try {
      const params = p.sender.getParameters();
      if (!params.encodings || !params.encodings.length) params.encodings = [{}];
      params.encodings[0].maxBitrate = this.bitrate * 1000;
      params.encodings[0].priority = 'high';
      params.encodings[0].networkPriority = 'high';
      await p.sender.setParameters(params);
    } catch (e) { console.warn('bitrate', e); }
  }
  setBitrate(kbps) {
    this.bitrate = kbps;
    for (const p of this.peers.values()) {
      this._applyBitrate(p);
      if (p.caller && p.pc.connectionState === 'connected') try { p.pc.restartIce(); } catch { /* новое согласование с новым битрейтом */ }
    }
  }

  // ---------- воспроизведение ----------
  _outCtx() {
    if (!this.outCtx) {
      this.outCtx = new AudioContext({ latencyHint: 'interactive' });
      if (this.outputId !== 'default') this.outCtx.setSinkId?.(this.outputId).catch(() => {});
    }
    if (this.outCtx.state === 'suspended') this.outCtx.resume();
    return this.outCtx;
  }
  _attach(p, stream) {
    p.stream = stream;
    if (!p.audio) { p.audio = new Audio(); p.audio.autoplay = true; }
    p.audio.srcObject = stream;
    p.audio.setSinkId(this.outputId === 'default' ? '' : this.outputId).catch(() => {});
    p.audio.play().catch(() => {});
    if (p.boost) { try { p.boost.src.disconnect(); } catch { /* */ } p.boost = null; }
    this._route(p);
  }
  _route(p) {
    if (!p.audio) return;
    const u = this.userVol[p.id] || {};
    const vol = u.vol ?? 1;
    // выше 100% шкала в децибелах: 200% = +9 дБ, 300% = +18 дБ (на слух заметно громче, а не «чуть-чуть»)
    const userGain = vol <= 1 ? vol : Math.pow(10, ((vol - 1) * 9) / 20);
    const v = this.deaf || u.mute ? 0 : userGain * this.master;
    if (v <= 1) {
      p.audio.muted = false;
      p.audio.volume = Math.max(0, v);
      if (p.boost) p.boost.gain.gain.value = 0;
    } else {
      // громче 100%: звук идёт через усилитель, элемент молчит, но держит поток
      p.audio.muted = true;
      if (!p.boost && p.stream) {
        const ctx = this._outCtx();
        const src = ctx.createMediaStreamSource(p.stream);
        const gain = ctx.createGain();
        // ограничитель: усиленный голос не хрипит на громких местах
        const lim = ctx.createDynamicsCompressor();
        lim.threshold.value = -3; lim.knee.value = 3; lim.ratio.value = 20;
        lim.attack.value = 0.002; lim.release.value = 0.12;
        src.connect(gain).connect(lim).connect(ctx.destination);
        p.boost = { src, gain, lim };
      }
      if (p.boost) p.boost.gain.gain.setTargetAtTime(v, p.boost.gain.context.currentTime, 0.02);
    }
  }
  setUserVolume(id, patch) {
    this.userVol[id] = { ...(this.userVol[id] || {}), ...patch };
    const p = this.peers.get(id); if (p) this._route(p);
  }
  setMaster(v) { this.master = v; for (const p of this.peers.values()) this._route(p); }
  setDeaf(d) { this.deaf = d; for (const p of this.peers.values()) this._route(p); }
  setOutput(id) {
    this.outputId = id || 'default';
    const sink = this.outputId === 'default' ? '' : this.outputId;
    for (const p of this.peers.values()) p.audio?.setSinkId(sink).catch(() => {});
    this.outCtx?.setSinkId?.(sink).catch(() => {});
  }

  // ---------- статистика ----------
  async _stats() {
    if (!this.peers.size) return;
    let changed = false;
    for (const p of this.peers.values()) {
      if (p.pc.connectionState !== 'connected') continue;
      try {
        const st = await p.pc.getStats();
        let pair = null, inbound = null;
        st.forEach((r) => {
          if (r.type === 'transport' && r.selectedCandidatePairId) pair = st.get(r.selectedCandidatePairId);
          if (r.type === 'inbound-rtp' && r.kind === 'audio') inbound = r;
        });
        if (pair) {
          const rtt = pair.currentRoundTripTime != null ? Math.round(pair.currentRoundTripTime * 1000) : null;
          const local = st.get(pair.localCandidateId), remote = st.get(pair.remoteCandidateId);
          const relay = local?.candidateType === 'relay' || remote?.candidateType === 'relay';
          if (rtt !== p.rtt || relay !== p.relay) { p.rtt = rtt; p.relay = relay; changed = true; }
        }
        if (inbound) {
          const lost = inbound.packetsLost - (p.prevLost || 0);
          const got = inbound.packetsReceived - (p.prevRecv || 0);
          p.prevLost = inbound.packetsLost; p.prevRecv = inbound.packetsReceived;
          const pct = got + lost > 0 ? Math.round((lost / (got + lost)) * 100) : 0;
          if (pct !== p.lossPct) { p.lossPct = pct; changed = true; }
          p.bytesIn = inbound.bytesReceived;
        }
      } catch { /* соединение закрылось */ }
    }
    if (changed) this._changed();
  }
  avgRtt() {
    const r = [...this.peers.values()].map((p) => p.rtt).filter((x) => x != null);
    return r.length ? Math.round(r.reduce((a, b) => a + b, 0) / r.length) : null;
  }
  /** Есть собеседники, но ни с кем нет связи дольше 8 секунд. */
  netProblem() {
    const ps = [...this.peers.values()];
    if (!ps.length) return false;
    const now = performance.now();
    return ps.every((p) => p.state !== 'connected' && now - p.since > 8000);
  }
}
