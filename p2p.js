// Lightweight WebRTC P2P lockstep battle client (PeerJS lazy-loaded on demand)

const PEERJS_CDN = "https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js";
const ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" }
];

let peerJsLoadPromise = null;

function loadPeerJs() {
  if (typeof window.Peer === "function") return Promise.resolve(window.Peer);
  if (peerJsLoadPromise) return peerJsLoadPromise;
  peerJsLoadPromise = new Promise((resolve, reject) => {
    const sc = document.createElement("script");
    sc.src = PEERJS_CDN;
    sc.async = true;
    sc.crossOrigin = "anonymous";
    sc.onload = () => {
      if (typeof window.Peer === "function") resolve(window.Peer);
      else reject(new Error("PeerJS の初期化に失敗しました"));
    };
    sc.onerror = () => {
      peerJsLoadPromise = null;
      reject(new Error("WebRTC ライブラリの読み込みに失敗しました"));
    };
    document.head.appendChild(sc);
  });
  return peerJsLoadPromise;
}

export function generateRoomId() {
  const buf = new Uint8Array(8);
  crypto.getRandomValues(buf);
  const hex = Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
  return `7c-${hex}`;
}

export function randomSeed() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return (buf[0] & 0x7fffffff) || 1;
}

export class P2PBattleClient {
  constructor(handlers) {
    this.handlers = handlers; // { onStatus, onStart, onAction, onResync, onRematchReq, onDisconnect, onError }
    this.peer = null;
    this.conn = null;
    this.role = null; // "host" | "guest" | null
    this.roomId = null;
    this.localDeck = null;
    this.remoteDeck = null;
    this.authToken = null;
    this.connected = false;
  }

  _emitStatus(text) {
    if (this.handlers.onStatus) this.handlers.onStatus(text);
  }

  _emitError(msg) {
    if (this.handlers.onError) this.handlers.onError(msg);
  }

  async host(localDeck, authToken) {
    this.disconnect(true);
    this.role = "host";
    this.localDeck = localDeck;
    this.authToken = authToken;
    this.roomId = generateRoomId();
    this._emitStatus("シグナリング接続中...");

    const PeerCtor = await loadPeerJs();
    return new Promise((resolve, reject) => {
      let opened = false;
      const peer = new PeerCtor(this.roomId, {
        debug: 0,
        secure: location.protocol === "https:",
        config: { iceServers: ICE_SERVERS }
      });
      this.peer = peer;

      peer.on("open", (id) => {
        opened = true;
        this.roomId = id;
        this._emitStatus("ルーム作成完了・相手の参加待機中...");
        resolve(id);
      });

      peer.on("connection", (conn) => {
        if (this.conn && this.conn.open) {
          try { conn.close(); } catch {}
          return;
        }
        this._attachConn(conn);
      });

      peer.on("error", (err) => {
        const msg = `接続エラー (${err.type || "unknown"}): ${err.message || err}`;
        this._emitError(msg);
        if (!opened) reject(new Error(msg));
      });

      peer.on("disconnected", () => {
        if (this.peer && !this.peer.destroyed && !this.connected) {
          try { this.peer.reconnect(); } catch {}
        }
      });
    });
  }

  async join(roomId, localDeck, authToken) {
    this.disconnect(true);
    const cleanId = String(roomId || "").trim();
    if (!cleanId) throw new Error("ルームIDを入力してください");

    this.role = "guest";
    this.localDeck = localDeck;
    this.authToken = authToken;
    this.roomId = cleanId;
    this._emitStatus("ホストへ接続中...");

    const PeerCtor = await loadPeerJs();
    return new Promise((resolve, reject) => {
      let resolved = false;
      const peer = new PeerCtor(undefined, {
        debug: 0,
        secure: location.protocol === "https:",
        config: { iceServers: ICE_SERVERS }
      });
      this.peer = peer;

      const timer = setTimeout(() => {
        if (!resolved) {
          this.disconnect(true);
          reject(new Error("接続がタイムアウトしました（ルームIDまたは回線状況を確認してください）"));
        }
      }, 15000);

      peer.on("open", () => {
        const conn = peer.connect(cleanId, { reliable: true, serialization: "json" });
        this._attachConn(conn, () => {
          resolved = true;
          clearTimeout(timer);
          conn.send({ type: "hello", auth: this.authToken, deck: this.localDeck });
          this._emitStatus("認証・デッキ同期中...");
          resolve(cleanId);
        });
      });

      peer.on("error", (err) => {
        clearTimeout(timer);
        const msg = `接続エラー (${err.type || "unknown"}): ${err.message || err}`;
        this._emitError(msg);
        if (!resolved) reject(new Error(msg));
      });
    });
  }

  _isValidDeck(d) {
    return Boolean(
      d && typeof d === "object" &&
      Number.isInteger(d.ch) && d.ch >= 0 &&
      Array.isArray(d.cards) && d.cards.length === 50 &&
      d.cards.every((x) => Number.isInteger(x) && x >= 0)
    );
  }

  _attachConn(conn, onOpenCb) {
    this.conn = conn;
    conn.on("open", () => {
      this.connected = true;
      if (onOpenCb) onOpenCb();
    });

    conn.on("data", (msg) => {
      if (!msg || typeof msg !== "object") return;
      if (this.role === "host") {
        if (msg.type === "hello") {
          if (msg.auth !== this.authToken) {
            try { conn.send({ type: "reject", reason: "認証に失敗しました" }); } catch {}
            setTimeout(() => { try { conn.close(); } catch {} }, 150);
            return;
          }
          if (!this._isValidDeck(msg.deck)) {
            try { conn.send({ type: "reject", reason: "不正なデッキ形式です" }); } catch {}
            setTimeout(() => { try { conn.close(); } catch {} }, 150);
            return;
          }
          this.remoteDeck = msg.deck;
          const seed = randomSeed();
          const payload = { type: "start", seed, p1Deck: this.localDeck, p2Deck: this.remoteDeck };
          conn.send(payload);
          this._emitStatus("接続済み（P1 / ホスト）");
          if (this.handlers.onStart) this.handlers.onStart(payload);
        } else if (msg.type === "act") {
          if (Number.isInteger(msg.idx) && msg.idx >= 0 && this.handlers.onAction) this.handlers.onAction(msg);
        } else if (msg.type === "rematchReq") {
          if (this.handlers.onRematchReq) this.handlers.onRematchReq(msg);
        }
      } else if (this.role === "guest") {
        if (msg.type === "reject") {
          this._emitError(msg.reason || "ホストにより接続が拒否されました");
          this.disconnect(false);
        } else if (msg.type === "start") {
          this._emitStatus("接続済み（P2 / ゲスト）");
          if (this.handlers.onStart) this.handlers.onStart(msg);
        } else if (msg.type === "act") {
          if (Number.isInteger(msg.idx) && msg.idx >= 0 && this.handlers.onAction) this.handlers.onAction(msg);
        } else if (msg.type === "resync") {
          if (this.handlers.onResync) this.handlers.onResync(msg);
        }
      }
    });

    conn.on("close", () => {
      const wasConnected = this.connected;
      this.connected = false;
      if (wasConnected && this.handlers.onDisconnect) {
        this.handlers.onDisconnect("相手との接続が切断されました");
      }
    });

    conn.on("error", (err) => {
      this._emitError(`通信エラー: ${err.message || err}`);
    });
  }

  sendAction(seq, idx) {
    if (!this.conn || !this.conn.open) return false;
    this.conn.send({ type: "act", seq, idx });
    return true;
  }

  startRematch(newLocalDeck) {
    if (this.role !== "host" || !this.conn || !this.conn.open || !this.remoteDeck) return false;
    if (newLocalDeck) this.localDeck = newLocalDeck;
    const seed = randomSeed();
    const payload = { type: "start", seed, p1Deck: this.localDeck, p2Deck: this.remoteDeck };
    this.conn.send(payload);
    if (this.handlers.onStart) this.handlers.onStart(payload);
    return true;
  }

  requestRematch(newLocalDeck) {
    if (this.role !== "guest" || !this.conn || !this.conn.open) return false;
    if (newLocalDeck) this.localDeck = newLocalDeck;
    this.conn.send({ type: "rematchReq", deck: this.localDeck });
    return true;
  }

  sendResync(session) {
    if (this.role !== "host" || !this.conn || !this.conn.open) return false;
    this.conn.send({ type: "resync", session });
    return true;
  }

  disconnect(silent = false) {
    const hadSession = Boolean(this.peer || this.conn);
    if (this.conn) {
      try { this.conn.close(); } catch {}
      this.conn = null;
    }
    if (this.peer) {
      try { this.peer.destroy(); } catch {}
      this.peer = null;
    }
    this.connected = false;
    this.role = null;
    this.roomId = null;
    this.remoteDeck = null;
    if (!silent && hadSession && this.handlers.onDisconnect) {
      this.handlers.onDisconnect("オンライン対戦を終了しました");
    }
  }
}
