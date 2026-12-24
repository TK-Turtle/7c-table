(() => {
  const TARGET_HASH = "a03a6c107d0c754d3a8971f0418f99d11fc21bbf540387c3bb5ef1f8cd88ea77";
  const STORE_KEY = "7c_sim_auth_v1";
  const PASS_KEY = "7c_sim_key_v1";
  let activePass = "";

  function getStoredPass() {
    try {
      return sessionStorage.getItem(PASS_KEY) || localStorage.getItem(PASS_KEY) || "";
    } catch {
      return "";
    }
  }

  function isUnlocked() {
    try {
      const hasHash =
        sessionStorage.getItem(STORE_KEY) === TARGET_HASH ||
        localStorage.getItem(STORE_KEY) === TARGET_HASH;
      const p = activePass || getStoredPass();
      if (hasHash && p) {
        activePass = p;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  function markUnlocked(passphrase) {
    activePass = passphrase;
    try {
      sessionStorage.setItem(STORE_KEY, TARGET_HASH);
      localStorage.setItem(STORE_KEY, TARGET_HASH);
      sessionStorage.setItem(PASS_KEY, passphrase);
      localStorage.setItem(PASS_KEY, passphrase);
    } catch {
      // ignore private-mode storage restrictions
    }
  }

  window.lock7cSim = () => {
    activePass = "";
    try {
      sessionStorage.removeItem(STORE_KEY);
      localStorage.removeItem(STORE_KEY);
      sessionStorage.removeItem(PASS_KEY);
      localStorage.removeItem(PASS_KEY);
    } catch {}
    location.reload();
  };

  let resolveUnlock = null;
  const unlockPromise = new Promise((res) => { resolveUnlock = res; });
  window.when7cUnlocked = () => (isUnlocked() ? Promise.resolve(true) : unlockPromise);
  window.get7cAuthToken = () => (isUnlocked() ? TARGET_HASH : "");

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function decryptEnvelope(env, passphrase) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error("HTTPS環境（WebCrypto対応ブラウザ）で開いてください");
    }
    const enc = new TextEncoder();
    const baseKey = await window.crypto.subtle.importKey(
      "raw",
      enc.encode(passphrase),
      "PBKDF2",
      false,
      ["deriveKey"]
    );
    const aesKey = await window.crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: b64ToBytes(env.salt),
        iterations: Number(env.iter) || 100000,
        hash: "SHA-256"
      },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );
    const plainBuf = await window.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64ToBytes(env.iv) },
      aesKey,
      b64ToBytes(env.ct)
    );
    return JSON.parse(new TextDecoder().decode(plainBuf));
  }

  window.fetch7cJson = async (url) => {
    await window.when7cUnlocked();
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`データの取得に失敗しました (${resp.status})`);
    const env = await resp.json();
    if (env && env.v === 1 && env.ct && env.iv && env.salt) {
      return decryptEnvelope(env, activePass || getStoredPass());
    }
    return env;
  };

  if (isUnlocked()) {
    resolveUnlock(true);
    return;
  }

  // Hide page content immediately before first paint
  document.documentElement.classList.add("is-locked");

  async function sha256Hex(str) {
    const bytes = new TextEncoder().encode(str);
    if (window.crypto && window.crypto.subtle) {
      const buf = await window.crypto.subtle.digest("SHA-256", bytes);
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
    const K = [
      0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
    ];
    const H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    const bitLen = bytes.length * 8;
    const padLen = ((bytes.length + 9 + 63) >> 6) << 6;
    const msg = new Uint8Array(padLen);
    msg.set(bytes);
    msg[bytes.length] = 0x80;
    const dv = new DataView(msg.buffer);
    dv.setUint32(padLen - 4, bitLen >>> 0, false);
    const W = new Uint32Array(64);
    for (let off = 0; off < padLen; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = ((W[i - 15] >>> 7) | (W[i - 15] << 25)) ^ ((W[i - 15] >>> 18) | (W[i - 15] << 14)) ^ (W[i - 15] >>> 3);
        const s1 = ((W[i - 2] >>> 17) | (W[i - 2] << 15)) ^ ((W[i - 2] >>> 19) | (W[i - 2] << 13)) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ ((~e) & g);
        const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    return H.map((v) => v.toString(16).padStart(8, "0")).join("");
  }

  function mountGate() {
    if (document.getElementById("authGate")) return;
    const gate = document.createElement("div");
    gate.id = "authGate";
    gate.className = "auth-gate";

    const card = document.createElement("form");
    card.className = "auth-card";
    card.setAttribute("autocomplete", "off");

    const bar = document.createElement("div");
    bar.className = "rainbow-bar";
    card.appendChild(bar);

    const body = document.createElement("div");
    body.className = "auth-body";

    const title = document.createElement("div");
    title.className = "auth-title";
    title.textContent = "7C Sim";
    body.appendChild(title);

    const sub = document.createElement("div");
    sub.className = "auth-sub";
    sub.textContent = "パスワードを入力してください";
    body.appendChild(sub);

    const input = document.createElement("input");
    input.type = "password";
    input.className = "auth-input";
    input.placeholder = "Passcode";
    input.setAttribute("autocomplete", "current-password");
    input.required = true;
    body.appendChild(input);

    const err = document.createElement("div");
    err.className = "auth-err";
    body.appendChild(err);

    const btn = document.createElement("button");
    btn.type = "submit";
    btn.className = "btn decide";
    btn.style.width = "100%";
    btn.style.marginTop = "10px";
    btn.textContent = "ログイン";
    body.appendChild(btn);

    card.appendChild(body);
    gate.appendChild(card);
    document.body.appendChild(gate);
    input.focus();

    card.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const val = input.value;
      const digest = await sha256Hex(val);
      if (digest === TARGET_HASH) {
        markUnlocked(val);
        document.documentElement.classList.remove("is-locked");
        gate.remove();
        if (resolveUnlock) resolveUnlock(true);
      } else {
        err.textContent = "パスワードが違います";
        input.value = "";
        input.focus();
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountGate);
  } else {
    mountGate();
  }
})();
