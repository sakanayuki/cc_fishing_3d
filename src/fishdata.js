// The 18 fish shipped in public/fish, with hiragana names for small children.
export const FISH_LIST = [
  { id: "aji", name: "あじ" },
  { id: "saba", name: "さば" },
  { id: "tachiuo", name: "たちうお" },
  { id: "sawara", name: "さわら" },
  { id: "buri", name: "ぶり" },
  { id: "madai", name: "まだい" },
  { id: "hirame", name: "ひらめ" },
  { id: "kinmedai", name: "きんめだい" },
  { id: "sanma", name: "さんま" },
  { id: "shimaaji", name: "しまあじ" },
  { id: "shirozake", name: "しろざけ" },
  { id: "maiwashi", name: "まいわし" },
  { id: "nishin", name: "にしん" },
  { id: "suketoudara", name: "すけとうだら" },
  { id: "kawahagi", name: "かわはぎ" },
  { id: "katsuo", name: "かつお" },
  { id: "hokke", name: "ほっけ" },
  { id: "maanago", name: "まあなご" },
];

export const nameOf = (id) => FISH_LIST.find((f) => f.id === id)?.name ?? id;

/** Four different fish, chosen at random. */
export function pickFour() {
  const a = FISH_LIST.map((f) => f.id);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, 4);
}
