import type { Line, Product } from './delivery.ts';

// One stop and one item per utterance. Only the review form can submit a delivery.
export interface Command {
  name: string;
  product: string;
  qty: number;
  unit: 'packet' | 'ml';
}
const numbers = new Map<string, number>();
for (const [n, words] of [
  [0.5, 'half aadha aadhi ardha अर्धा अर्धे आधा आधी'],
  [1, 'one ek एक'],
  [1.5, 'dedh deed डेढ़ डेढ दीड'],
  [2, 'two do don दो दोन'],
  [2.5, 'dhai adich ढाई अडीच'],
  [3, 'three teen tin तीन'],
  [4, 'four char chaar चार'],
  [5, 'five paanch pach पांच पाच'],
  [6, 'six chhe saha छह छः सहा'],
  [7, 'seven saat सात'],
  [8, 'eight aath आठ'],
  [9, 'nine nau नऊ नौ'],
  [10, 'ten das daha दस दहा'],
] as const)
  for (const w of words.split(' ')) numbers.set(w, n);

const norm = (s: string) =>
  s
    .normalize('NFC')
    .toLowerCase()
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 2406))
    .replace(/[,!?।:]/g, ' ')
    .replace(/\.(?!\d)/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
const units = new Map<string, number>();
for (const [n, words] of [
  [0, 'packet packets pkt pkts pack packs pouch pouches पैकेट पैकेट्स पॅकेट पॅकेट्स पाकीट पाकिटे पॅकेटं पाकीटं पिशवी पिशव्या'],
  [1, 'ml mls milliliter milliliters millilitre millilitres मिली मिलि एमएल'],
  [1000, 'l lt ltr ltrs liter liters litre litres लिटर लीटर लिटर्स लीटर्स'],
] as const)
  for (const w of words.split(' ')) units.set(w, n);

export function parseCommand(raw: string): Command | null {
  if (raw.length > 240 || /[-−+\/]|\d,\d/.test(raw)) return null;
  const words = norm(raw)
    .replace(/(\d)(?=[a-z\u0900-\u097f])/g, '$1 ')
    .split(' ');
  const positions = words.flatMap((w, i) => (units.has(w) ? [i] : []));
  if (positions.length !== 1) return null;
  const i = positions[0],
    token = words[i - 1];
  if (i < 2) return null;
  const n = numbers.get(token) ?? (/^(?:\d+|\d*\.\d{1,3})$/.test(token) ? Number(token) : NaN);
  const factor = units.get(words[i])!;
  const qty = Math.round(n * (factor || 1));
  if (!Number.isSafeInteger(qty) || qty <= 0 || qty / (factor || 1) !== n) return null;
  const name = words
    .slice(0, i - 1)
    .join(' ')
    .replace(/^(give |deliver to )/, '')
    .replace(/ (ko|la|को|ला)$/, '');
  const product = words
    .slice(i + 1)
    .join(' ')
    .replace(/ (dya|do|द्या|दो)$/, '');
  if (
    !name ||
    /\d/.test(name + ' ' + product) ||
    /(?:^| )(?:minus|negative|no|cancel|skip|not|नको|नहीं|माइनस)(?: |$)/.test(name + ' ' + product)
  )
    return null;
  // Do not interpret "twenty two" as two or ignore a second customer's order.
  if (
    name
      .split(' ')
      .some(
        (w) =>
          numbers.has(w) ||
          /^(eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|hundred|point|and)$/.test(
            w
          )
      ) ||
    product.split(' ').some((w) => numbers.has(w))
  )
    return null;
  return { name, product, qty, unit: factor ? 'ml' : 'packet' };
}

// Latin and Devanagari spellings may differ. A phonetic suggestion always
// requires choosing the customer, even when it is the only suggestion.
const consonants: Record<string, string> = {
  क: 'k',
  ख: 'kh',
  ग: 'g',
  घ: 'gh',
  च: 'ch',
  छ: 'ch',
  ज: 'j',
  झ: 'jh',
  ट: 't',
  ठ: 'th',
  ड: 'd',
  ढ: 'dh',
  ण: 'n',
  त: 't',
  थ: 'th',
  द: 'd',
  ध: 'dh',
  न: 'n',
  प: 'p',
  फ: 'ph',
  ब: 'b',
  भ: 'bh',
  म: 'm',
  य: 'y',
  र: 'r',
  ल: 'l',
  ळ: 'l',
  व: 'v',
  श: 'sh',
  ष: 'sh',
  स: 's',
  ह: 'h',
  'ं': 'n',
};
const soundKey = (s: string) =>
  [...norm(s)]
    .map((c) => consonants[c] ?? c)
    .join('')
    .replace(/w/g, 'v')
    .replace(/[^b-df-hj-np-tv-z]/g, '')
    .replace(/(.)\1+/g, '$1');
// Allow one missing consonant in a longer full name, as a suggestion only.
function similarKey(a: string, b: string) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) !== 1) return false;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < short.length && short[i] === long[i]) ++i;
  return short.slice(i) === long.slice(i + 1);
}
export function nameMatch(name: string, spoken: string): 'exact' | 'suggestion' | 'none' {
  if (norm(name) === norm(spoken)) return 'exact';
  const key = soundKey(spoken);
  if (
    norm(name).startsWith(norm(spoken) + ' ') ||
    (key.length >= 2 && [name, ...name.split(' ')].some((n) => similarKey(soundKey(n), key)))
  )
    return 'suggestion';
  return 'none';
}

function terms(s: string) {
  return norm(s)
    .split(' ')
    .map((w) => {
      if (/^(cow|cows|gai|gaay|gay|gayicha|gaayicha|गाय|गायीचे|गाईचे|गायीचं|गाईचं|गायचे|गायचं)$/.test(w)) return 'cow';
      if (/^(buffalo|bhains|bhais|mhais|mhashiche|म्हैस|म्हशीचे|म्हशीचं|भैंस|भैस)$/.test(w)) return 'buffalo';
      if (/^(दूध|दुध|doodh|dudh|milk|ka|ki|ke|का|की|के|of|चे|चं|demo)$/.test(w)) return '';
      return w;
    })
    .filter(Boolean);
}
export function productMatches(p: Product, spoken: string) {
  const want = terms(spoken.replace(/['’]s\b/g, ''));
  const have = terms([p.brand, p.name, p.category].filter(Boolean).join(' '));
  return want.length > 0 && want.every((x) => have.includes(x));
}
export function voiceLine(command: Command, product: Product): Line | null {
  if (!product.active || !Number.isSafeInteger(command.qty) || command.qty <= 0) return null;
  let qty = command.qty;
  if (command.unit === 'packet' && product.unit !== 'packet') return null;
  if (command.unit === 'ml' && product.unit === 'packet') {
    if (!product.packet_ml || qty % product.packet_ml !== 0) return null;
    qty /= product.packet_ml;
  }
  if (qty > 99999) return null;
  return { product_id: product.id, qty: String(product.unit === 'ml' ? qty / 1000 : qty) };
}
