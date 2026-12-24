// Compact shareable deck code encoder/decoder (7C1-...) + localStorage persistence

const STORAGE_KEY = "7c_custom_decks";
const LEGACY_KEY = "nijinana_custom_decks";

function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(b64u) {
  let b64 = b64u.replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4) b64 += "=";
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeDeckCode(channelDefId, cardDefIds) {
  if (!Number.isInteger(channelDefId) || channelDefId < 0) {
    throw new Error("チャンネルが未選択です");
  }
  if (!Array.isArray(cardDefIds) || cardDefIds.length !== 50) {
    throw new Error(`メインデッキは50枚ちょうどにしてください（現在 ${cardDefIds ? cardDefIds.length : 0} 枚）`);
  }
  const freq = new Map();
  for (const id of cardDefIds) {
    if (!Number.isInteger(id) || id < 0) throw new Error("不正なカードIDが含まれています");
    freq.set(id, (freq.get(id) || 0) + 1);
  }
  const pairs = [...freq.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([id, cnt]) => `${id.toString(36)}:${cnt}`)
    .join(",");
  const raw = `${channelDefId.toString(36)}|${pairs}`;
  return `7C1-${toBase64Url(raw)}`;
}

export function decodeDeckCode(codeStr) {
  const clean = String(codeStr || "").trim();
  if (!clean.startsWith("7C1-")) {
    throw new Error("デッキコードは 7C1- で始まる文字列を入力してください");
  }
  let raw = "";
  try {
    raw = fromBase64Url(clean.slice(4));
  } catch {
    throw new Error("デッキコードの形式が破損しています");
  }
  const parts = raw.split("|");
  if (parts.length !== 2) throw new Error("デッキコードの構文が不正です");
  const ch = parseInt(parts[0], 36);
  if (!Number.isInteger(ch) || ch < 0) throw new Error("チャンネルIDが不正です");

  const cards = [];
  for (const token of parts[1].split(",")) {
    if (!token) continue;
    const [idStr, cntStr] = token.split(":");
    const id = parseInt(idStr, 36);
    const cnt = parseInt(cntStr, 10);
    if (!Number.isInteger(id) || id < 0 || !Number.isInteger(cnt) || cnt < 1 || cnt > 4) {
      throw new Error("カード枚数またはIDが不正です");
    }
    for (let i = 0; i < cnt; i++) cards.push(id);
  }
  if (cards.length !== 50) {
    throw new Error(`デッキ枚数が50枚ではありません（${cards.length}枚）`);
  }
  return { ch, cards };
}

export function loadSavedDecks() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) {
      localStorage.setItem(STORAGE_KEY, legacy);
      localStorage.removeItem(LEGACY_KEY);
      return JSON.parse(legacy);
    }
    return [];
  } catch {
    return [];
  }
}

export function saveDeckList(list) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
}
