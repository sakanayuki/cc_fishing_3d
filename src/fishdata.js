// The 24 racers (23 fish in public/fish and a squid in public/squid), with hiragana names for small children
// and a hidden running style (see race.js):
//   nige 逃げ: fast open-water swimmers   sashi 差し: schooling all-rounders
//   oikomi 追込: bottom and ambush fish that wait, then dash
export const FISH_LIST = [
  { id: "aji", name: "あじ", style: "sashi" },
  { id: "saba", name: "さば", style: "sashi" },
  { id: "tachiuo", name: "たちうお", style: "oikomi" },
  { id: "sawara", name: "さわら", style: "nige" },
  { id: "buri", name: "ぶり", style: "nige" },
  { id: "madai", name: "まだい", style: "sashi" },
  { id: "hirame", name: "ひらめ", style: "oikomi", flat: true }, // flatfish: swims with its white side down
  { id: "kinmedai", name: "きんめだい", style: "sashi" },
  { id: "sanma", name: "さんま", style: "nige" },
  { id: "shimaaji", name: "しまあじ", style: "nige" },
  { id: "shirozake", name: "しろざけ", style: "sashi" },
  { id: "maiwashi", name: "まいわし", style: "nige" },
  { id: "nishin", name: "にしん", style: "sashi" },
  { id: "suketoudara", name: "すけとうだら", style: "oikomi" },
  { id: "kawahagi", name: "かわはぎ", style: "oikomi" },
  { id: "katsuo", name: "かつお", style: "nige" },
  { id: "hokke", name: "ほっけ", style: "oikomi" },
  { id: "maanago", name: "まあなご", style: "oikomi" },
  // added from nachat-aquarium-models.zip
  { id: "nodoguro", name: "のどぐろ", style: "sashi" },
  { id: "kibinago", name: "きびなご", style: "nige" },
  { id: "torafugu", name: "とらふぐ", style: "oikomi" },
  { id: "amadai", name: "あまだい", style: "sashi" },
  { id: "kue", name: "くえ", style: "oikomi" },
  // a squid (squid-shrimp kit): built in code, not a baked fish
  { id: "aori", name: "あおりいか", style: "nige", squid: true },
];

export const nameOf = (id) => FISH_LIST.find((f) => f.id === id)?.name ?? id;
/** Flatfish swim lying on their side, white (blind) side facing the sea floor. */
export const isFlat = (id) => !!FISH_LIST.find((f) => f.id === id)?.flat;
/** Squid use the squid kit instead of the fish kit. */
export const isSquid = (id) => !!FISH_LIST.find((f) => f.id === id)?.squid;
export const styleOf = (id) => FISH_LIST.find((f) => f.id === id)?.style ?? "sashi";

/** Four different fish, chosen at random. */
export function pickFour() {
  const a = FISH_LIST.map((f) => f.id);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, 4);
}
