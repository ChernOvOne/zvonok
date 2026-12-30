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
  const out = f ? sdp.replace(re, line) : sdp.replace(new RegExp(`(a=rtpmap:${pt} opus/48000[^\\r\\n]*)`, 'i'), `$1\r\n${line}`);
  return stereoShareAudio(out);
}
// второй звуковой канал — звук трансляции (фильм, игра): стерео и высокий битрейт, без подавления тишины
function stereoShareAudio(sdp) {
  const parts = sdp.split(/(?=\r\nm=)/);
  let audio = 0;
  return parts.map((sec) => {
    if (!/^(\r\n)?m=audio/.test(sec) || ++audio !== 2) return sec;
    const m = sec.match(/a=rtpmap:(\d+) opus\/48000/i); if (!m) return sec;
    const re = new RegExp(`a=fmtp:${m[1]} ([^\\r\\n]*)`);
    const f = sec.match(re);
    const params = {};
    if (f) for (const kv of f[1].split(';')) { const [k, v] = kv.trim().split('='); if (k) params[k] = v; }
    Object.assign(params, { minptime: '10', useinbandfec: '1', usedtx: '0', stereo: '1', 'sprop-stereo': '1', maxaveragebitrate: '256000', maxplaybackrate: '48000' });
    const line = `a=fmtp:${m[1]} ` + Object.entries(params).map(([k, v]) => `${k}=${v}`).join(';');
    return f ? sec.replace(re, line) : sec.replace(new RegExp(`(a=rtpmap:${m[1]} opus/48000[^\\r\\n]*)`, 'i'), `$1\r\n${line}`);
  }).join('');
}

// на телефоне усилитель громче 100% не используем: звук через него идёт мимо эхоподавления
// Android, и на громкой связи собеседник слышит самого себя
const ANDROID = /Android/i.test(navigator.userAgent);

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
    this.master = 1; this.quiet = 1; this.quietScr = false;
    this.deaf = false;
    this.userVol = {};
    this.relayOnly = false;
    this.share = null;
    this.cam = null;        // моя камера (видеодорожка)      // моя трансляция экрана: { video, audio, fps, kbps, motion }
    this.watching = null;   // чью трансляцию смотрю я
    this.screenVol = 1;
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
    for (const id of [...this.peers.keys()]) {
      if (want.has(id)) continue;
      // сервер только что перезапустился: живой разговор не рвём, пока люди заново заходят в комнату
      const p = this.peers.get(id);
      if (this.graceUntil > Date.now() && p.pc.connectionState === 'connected') continue;
      this._drop(id);
    }
  }

  _rtcCfg() {
    return {
      iceServers: this.ice, bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require',
      iceTransportPolicy: this.relayOnly ? 'relay' : 'all',
    };
  }
  _add(id) {
    const pc = new RTCPeerConnection(this._rtcCfg());
    // инициатор — тот, у кого id меньше: встречных предложений не бывает
    const p = {
      id, pc, caller: this.myId < id, polite: this.myId > id, makingOffer: false, ignoreOffer: false, answerPending: false,
      chain: Promise.resolve(), audio: null, stream: null, boost: null,
      state: 'connecting', rtt: null, relay: false, relayOnly: this.relayOnly, lossPct: 0, bytesIn: 0, since: performance.now(),
    };
    this.peers.set(id, p);
    const dbg = (...a) => { if (this.debug) console.warn('[voice]', id, ...a); };
    p.dbg = dbg;
    dbg('создаю соединение, инициатор =', p.caller, 'ice =', JSON.stringify(this.ice));
    pc.onsignalingstatechange = () => dbg('signaling', pc.signalingState);
    pc.oniceconnectionstatechange = () => dbg('ice', pc.iceConnectionState);
    pc.onicegatheringstatechange = () => dbg('gathering', pc.iceGatheringState);
    p.localStream = new MediaStream([this.mic.track]);
    if (p.caller) {
      // три канала сразу: голос, экран, звук экрана. Экран включается без нового согласования
      p.tx = {
        mic: pc.addTransceiver(this.mic.track, { direction: 'sendrecv', streams: [p.localStream] }),
        vid: pc.addTransceiver('video', { direction: 'sendrecv' }),
        sa: pc.addTransceiver('audio', { direction: 'sendrecv' }),
        cam: pc.addTransceiver('video', { direction: 'sendrecv' }),
      };
      p.sender = p.tx.mic.sender;
    }
    // каналы данных для удалённого управления: быстрый (без повторов) — движения мыши, надёжный — клики и клавиши
    try {
      p.dcm = pc.createDataChannel('rcm', { negotiated: true, id: 7, ordered: false, maxRetransmits: 0 });
      p.dck = pc.createDataChannel('rck', { negotiated: true, id: 8, ordered: true });
      for (const dc of [p.dcm, p.dck]) dc.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } this.onRc?.(id, m); };
    } catch (e) { dbg('нет каналов данных', e); }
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
    pc.ontrack = (e) => {
      if (e.track.kind === 'audio' && (e.transceiver.mid === '0' || e.transceiver.mid == null)) this._attach(p, e.streams[0] || new MediaStream([e.track]));
    };
    pc.onconnectionstatechange = () => {
      p.state = pc.connectionState;
      if (p.state === 'connected') {
        p.since = performance.now(); this._applyBitrate(p);
        if (this.watching === id) {
          // соединение пересоздали — у трансляции новая дорожка, старая осталась бы чёрной
          if (p.tx?.vid && this.watchTrack !== p.tx.vid.receiver.track) this.onRewatch?.(id, this.watch(id));
          else this._signal(id, { watch: true });
        }
        this._applyScreen(p);
        this._applyCam(p);
      }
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
    if (this.watching === id) this._stopWatchAudio();
    this._changed();
  }
  _signal(to, data) {
    const ok = this.net.send({ t: 'signal', to, data });
    if (this.debug) console.warn('[voice]', to, 'отправил', data.description ? data.description.type : 'candidate', ok ? '' : '(НЕ ОТПРАВЛЕНО)');
    return ok;
  }

  /** Входящий сигнал от участника. */
  signal(from, data) {
    if (data.reset && this.peers.has(from)) { this._drop(from); this._add(from); return; }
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
          // отвечающая сторона: отдаём свой микрофон в полученный канал, остальные открываем на отправку
          const all = pc.getTransceivers();
          const byMid = (m) => all.find((x) => x.mid === m);
          p.tx = { mic: byMid('0') || all.find((x) => x.receiver.track.kind === 'audio'), vid: byMid('1'), sa: byMid('2'), cam: byMid('3') };
          const tr = p.tx.mic;
          if (tr) {
            tr.direction = 'sendrecv';
            await tr.sender.replaceTrack(this.mic.track);
            tr.sender.setStreams?.(p.localStream);
            p.sender = tr.sender;
          }
          if (p.tx.vid) p.tx.vid.direction = 'sendrecv';
          if (p.tx.sa) p.tx.sa.direction = 'sendrecv';
          if (p.tx.cam) p.tx.cam.direction = 'sendrecv';
        }
        const ans = await pc.createAnswer();
        ans.sdp = tuneOpus(ans.sdp, this.bitrate);
        await pc.setLocalDescription(ans);
        this._signal(p.id, { description: pc.localDescription.toJSON() });
      }
    } else if (data.shareQ !== undefined) {
      // зритель выбрал качество трансляции для себя: auto | high | mid | low
      p.shareQ = ['high', 'mid', 'low'].includes(data.shareQ) ? data.shareQ : 'auto';
      this._applyScreen(p);
    } else if (data.watch !== undefined) {
      p.watching = !!data.watch;
      this._applyScreen(p);
      this._changed();
    } else if (data.rc) {
      this.onRc?.(p.id, data.rc);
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
      if (this.outputId !== 'default') this.outCtx.setSinkId?.(this.outputId)?.catch(() => {});
    }
    if (this.outCtx.state === 'suspended') this.outCtx.resume();
    return this.outCtx;
  }
  _attach(p, stream) {
    p.stream = stream;
    if (!p.audio) { p.audio = new Audio(); p.audio.autoplay = true; }
    p.audio.srcObject = stream;
    p.audio.setSinkId?.(this.outputId === 'default' ? '' : this.outputId)?.catch(() => {});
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
    let v = this.deaf || u.mute ? 0 : userGain * this.master * this.quiet;
    if (ANDROID) v = Math.min(1, v);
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
  /** «Тише всех»: все голоса (и звук показа экрана, если так выбрано) разом тише или как были. Плавно, без щелчка. */
  setQuiet(v, screen) {
    clearInterval(this.quietT); this.quietScr = !!screen;
    const from = this.quiet, t0 = performance.now(), go = () => { const k = Math.min(1, (performance.now() - t0) / 140); this.quiet = from + (v - from) * k; for (const p of this.peers.values()) this._route(p); this._routeScreen(); if (k === 1) clearInterval(this.quietT); };
    this.quietT = setInterval(go, 16);
  }
  setMaster(v) { this.master = v; for (const p of this.peers.values()) this._route(p); this._routeScreen(); }
  setDeaf(d) { this.deaf = d; for (const p of this.peers.values()) this._route(p); this._routeScreen(); }
  setOutput(id) {
    this.outputId = id || 'default';
    const sink = this.outputId === 'default' ? '' : this.outputId;
    for (const p of this.peers.values()) p.audio?.setSinkId?.(sink)?.catch(() => {});
    this.screenAudio?.setSinkId?.(sink)?.catch(() => {});
    this.outCtx?.setSinkId?.(sink)?.catch(() => {});
  }

  // ---------- статистика ----------
  async _stats() {
    if (!this.peers.size) return;
    let changed = false;
    for (const p of this.peers.values()) {
      if (p.pc.connectionState !== 'connected') continue;
      try {
        const st = await p.pc.getStats();
        let pair = null, inbound = null, vin = null;
        st.forEach((r) => {
          if (r.type === 'transport' && r.selectedCandidatePairId) pair = st.get(r.selectedCandidatePairId);
          if (r.type === 'inbound-rtp' && r.kind === 'audio' && (r.mid == null || r.mid === '0') && !inbound) inbound = r;
          if (r.type === 'inbound-rtp' && r.kind === 'video') vin = r;
        });
        if (vin && this.watching === p.id) {
          const info = vin.frameWidth ? `${vin.frameWidth}×${vin.frameHeight} · ${Math.round(vin.framesPerSecond || 0)} к/с` : '';
          const kbps = p.prevVBytes != null ? Math.round(((vin.bytesReceived - p.prevVBytes) * 8) / 2000) : 0;
          p.prevVBytes = vin.bytesReceived;
          p.screenInfo = info ? `${info} · ${(kbps / 1000).toFixed(1).replace('.', ',')} Мбит/с` : '';
          p.framesIn = vin.framesDecoded || 0;
          changed = true;
        }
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
  // ---------- трансляция экрана ----------
  /** Начать/остановить свою трансляцию. Отправляется только тем, кто нажал «Смотреть». */
  setShare(share) {
    this.share = share;
    for (const p of this.peers.values()) { this._applyScreen(p); this._applyCam(p); }
    this._changed();
  }
  watchers() { return [...this.peers.values()].filter((p) => p.watching).length; }
  async _applyScreen(p) {
    if (!p.tx?.vid) return;
    const on = !!(this.share && p.watching);
    try {
      await p.tx.vid.sender.replaceTrack(on ? this.share.video : null);
      if (p.tx.sa) await p.tx.sa.sender.replaceTrack(on && this.share.audio ? this.share.audio : null);
      if (!on) return;
      const params = p.tx.vid.sender.getParameters();
      if (!params.encodings || !params.encodings.length) params.encodings = [{}];
      // качество, которое попросил этот зритель (у каждого свой поток)
      const cap = { high: 1, mid: 0.45, low: 0.18 }[p.shareQ] || 1;
      const qScale = { mid: 1.5, low: 2.25 }[p.shareQ] || 1;
      params.encodings[0].maxBitrate = Math.round(this.share.kbps * cap) * 1000;
      params.encodings[0].maxFramerate = this.share.fps;
      params.encodings[0].scaleResolutionDownBy = (this.share.scale || 1) * qScale;
      params.encodings[0].priority = this.share.movie ? 'high' : 'medium';
      params.encodings[0].networkPriority = this.share.movie ? 'high' : 'low';
      params.degradationPreference = this.share.movie ? 'balanced' : this.share.motion ? 'maintain-framerate' : 'maintain-resolution';
      await p.tx.vid.sender.setParameters(params);
      if (p.tx.sa && this.share.audio) {
        const ap = p.tx.sa.sender.getParameters();
        if (!ap.encodings || !ap.encodings.length) ap.encodings = [{}];
        ap.encodings[0].maxBitrate = (this.share.movie ? 192 : 128) * 1000;
        ap.encodings[0].priority = 'high';
        await p.tx.sa.sender.setParameters(ap).catch(() => {});
      }
    } catch (e) { console.warn('screen', e); }
  }
  /** Смотреть трансляцию участника. Возвращает поток с видео (и звуком) или null. */
  watch(id) {
    if (this.watching && this.watching !== id) this.unwatch();
    const p = this.peers.get(id);
    if (!p?.tx?.vid) return null;
    this.watching = id;
    this._signal(id, { watch: true });
    if (this.watchQ && this.watchQ !== 'auto') this._signal(id, { shareQ: this.watchQ });
    this.watchTrack = p.tx.vid.receiver.track;
    const tracks = [this.watchTrack];
    const stream = new MediaStream(tracks);
    if (p.tx.sa) {
      this._stopWatchAudio();
      const a = new Audio(); a.autoplay = true;
      a.srcObject = new MediaStream([p.tx.sa.receiver.track]);
      a.setSinkId?.(this.outputId === 'default' ? '' : this.outputId)?.catch(() => {});
      a.play().catch(() => {});
      this.screenAudio = a;
      this._routeScreen();
    }
    p.framesIn = 0; p.screenInfo = '';
    return stream;
  }
  /** Удалённое управление: сообщение участнику напрямую, а если канала нет — через сервер. */
  rcSend(id, msg, fast = false) {
    const p = this.peers.get(id);
    if (!p) return false;
    const dc = fast ? p.dcm : p.dck;
    if (dc?.readyState === 'open') { try { dc.send(JSON.stringify(msg)); return true; } catch { /* */ } }
    if (fast) { const now = performance.now(); if (now - (p.rcLast || 0) < 66) return false; p.rcLast = now; }
    this._signal(id, { rc: msg });
    return true;
  }
  rcDirect(id) { return this.peers.get(id)?.dck?.readyState === 'open'; }
  setWatchQ(q) { this.watchQ = q; if (this.watching && this.peers.has(this.watching)) this._signal(this.watching, { shareQ: q }); }
  unwatch() {
    const id = this.watching;
    if (!id) return;
    this.watching = null;
    this._stopWatchAudio();
    if (this.peers.has(id)) this._signal(id, { watch: false });
  }
  _stopWatchAudio() { if (this.screenAudio) { this.screenAudio.pause(); this.screenAudio.srcObject = null; this.screenAudio = null; } }
  /** Шёпот: голос уходит только одному участнику, остальным — тишина. null — снова всем. */
  whisper(id) {
    this.whisperTo = id || null;
    for (const p of this.peers.values()) if (p.sender) p.sender.replaceTrack(!this.whisperTo || p.id === this.whisperTo ? this.mic.track : null).catch(() => {});
  }
  /** Потоки собеседников — для записи разговора. */
  remoteStreams() { return [...this.peers.values()].filter((p) => p.stream).map((p) => ({ id: p.id, stream: p.stream })); }
  setScreenVol(v) { this.screenVol = v; this._routeScreen(); }
  _routeScreen() {
    if (!this.screenAudio) return;
    this.screenAudio.muted = this.deaf;
    this.screenAudio.volume = Math.max(0, Math.min(1, this.screenVol * this.master * (this.quietScr ? this.quiet : 1)));
  }
  // ---------- камера ----------
  setCam(track) {
    this.cam = track || null;
    for (const p of this.peers.values()) this._applyCam(p);
  }
  async _applyCam(p) {
    if (!p.tx?.cam) return;
    try {
      await p.tx.cam.sender.replaceTrack(this.cam);
      if (!this.cam) return;
      const params = p.tx.cam.sender.getParameters();
      if (!params.encodings || !params.encodings.length) params.encodings = [{}];
      // при трансляции экрана камере достаётся меньше, чтобы не забить канал
      params.encodings[0].maxBitrate = (this.share ? 500 : 1200) * 1000;
      params.encodings[0].maxFramerate = 30;
      params.degradationPreference = 'balanced';
      await p.tx.cam.sender.setParameters(params);
    } catch (e) { console.warn('cam', e); }
  }
  /** Видео с камеры участника (поток живёт, пока живо соединение). */
  camStream(id) {
    const p = this.peers.get(id);
    if (!p?.tx?.cam) return null;
    if (!p.camStream || p.camStream.getVideoTracks()[0] !== p.tx.cam.receiver.track) p.camStream = new MediaStream([p.tx.cam.receiver.track]);
    return p.camStream;
  }
  /** Пересоздать все соединения (например, сменился способ связи). */
  /** Сменить путь связи (напрямую / через сервер) посреди разговора.
   *  Перезапуска ICE мало: движок держится за старое прямое соединение, пока оно живо, — пересоздаём.
   *  everyone — путь сменился сразу у всех: начинает только инициатор, второй ждёт, иначе встречные сбросы порвут связь. */
  reroute(everyone = false) {
    const go = (id, p) => {
      if (this.peers.get(id) !== p || p.relayOnly === this.relayOnly) return; // уже пересоздали
      if (!this._signal(id, { reset: true })) return; // сервер недоступен — разговор важнее, сменим путь после возврата
      this._drop(id); this._add(id);
    };
    for (const [id, p] of [...this.peers]) {
      if (everyone && !p.caller) setTimeout(() => go(id, p), 4000); else go(id, p);
    }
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
