import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCommand, productMatches, voiceLine, nameMatch } from '../src/lib/voice.ts';
import { deliveredTotals } from '../src/lib/dashboard.ts';
import { toPayload, type Product } from '../src/lib/delivery.ts';

const half: Product = {
  id: 'p',
  name: 'Demo: Cow Milk 500 ml Packet',
  category: 'Cow',
  brand: 'Katraj',
  price_paise: 3000,
  active: true,
  demo_batch_id: null,
  unit: 'packet',
  packet_ml: 500,
};
const loose: Product = { ...half, id: 'l', unit: 'ml', packet_ml: null, name: 'Cow milk' };
const example = parseCommand('Prathmesh Sapkal, 2 liters cow milk.')!;
test('user command produces exactly 2 L and matches a milk category', () => {
  assert.deepEqual(example, { name: 'prathmesh sapkal', qty: 2000, unit: 'ml', product: 'cow milk' });
  assert.equal(productMatches(half, example.product), true);
  assert.deepEqual(toPayload([voiceLine(example, loose)!], [loose]), [{ product_id: 'l', qty: 2000 }]);
});
test('physical packet sizes determine counts, with no rounding or assumed size', () => {
  assert.equal(voiceLine(example, half)?.qty, '4');
  assert.equal(voiceLine(example, { ...half, packet_ml: 1000 })?.qty, '2');
  for (const packet_ml of [750, 0, null, undefined]) assert.equal(voiceLine(example, { ...half, packet_ml }), null);
  assert.equal(voiceLine(example, { ...half, active: false }), null);
});
test('spoken packets cannot become loose milk', () => {
  const cmd = parseCommand('Rahul two packets cow milk')!;
  assert.equal(voiceLine(cmd, loose), null);
  assert.equal(voiceLine(cmd, { ...half, packet_ml: null })?.qty, '2');
});
test('Marathi and Hindi number words, milk names and Devanagari digits', () => {
  for (const phrase of [
    'अमित पाटील दोन पॅकेट गाईचे दूध',
    'अमित पाटिल को २ पैकेट गाय का दूध दो',
    'Amit la don packet gayicha dudh dya',
    'Amit ko do packet gaay ka doodh do',
  ]) {
    const c = parseCommand(phrase)!;
    assert.equal(c.qty, 2);
    assert.equal(c.unit, 'packet');
    assert.equal(productMatches(half, c.product), true);
  }
  assert.equal(parseCommand('प्रथमेश सपकाळ दीड लिटर दूध')?.qty, 1500);
  assert.equal(parseCommand('अमित १.२५ लीटर दूध')?.qty, 1250);
  assert.equal(parseCommand('Rahul 250ml cow milk')?.qty, 250);
  assert.equal(parseCommand('Rahul half litre cow milk')?.qty, 500);
});
test('brand and type matching is token-based', () => {
  assert.equal(productMatches(half, 'Katraj cow milk'), true);
  for (const query of ['milk', 'Amul', 'Buffalo milk', 'cowboy', 'भैंस का दूध', 'म्हशीचे दूध'])
    assert.equal(productMatches(half, query), false);
  assert.equal(productMatches({ ...half, category: 'Buffalo', name: 'Whole milk' }, 'म्हशीचे दूध'), true);
});
test('unclear name matches are suggestions, never exact', () => {
  assert.equal(nameMatch('Prathmesh Sapkal', 'prathmesh sapkal'), 'exact');
  for (const n of ['Prathmesh', 'प्रथमेश सपकाळ', 'Prathamesh Sapkal', 'Parathmeh Sapkal'])
    assert.equal(nameMatch('Prathmesh Sapkal', n), 'suggestion');
  assert.equal(nameMatch('Rahul Sharma', 'Amit'), 'none');
});
test('unsafe quantities, negation and multiple stops are not accepted', () => {
  for (const s of [
    '',
    '2 packets',
    'Amit 1.5 packets milk',
    'Amit 0 L',
    'Amit -2 litres',
    'Amit 0.0001 L',
    'Amit 2',
    'Amit two litres cow Rahul three packets',
    'Amit 2 packets and 1',
    'Amit twenty two packets',
    'No Amit 1 L',
    'Amit 1/2 L',
    'Amit 1,000 packets',
    'Amit 2.5 ml',
  ])
    assert.equal(parseCommand(s), null, s);
  assert.equal(voiceLine(parseCommand('Amit 100 L')!, loose), null);
  for (const qty of ['0.0006', '1.2345', '100']) assert.throws(() => toPayload([{ product_id: 'l', qty }], [loose]));
});
const packet = {
  status: 'DELIVERED' as const,
  unit: 'packet' as const,
  actual_qty: 3,
  rate_paise: 3000,
  packet_ml_at_delivery: 500,
};
test('daily litres include packet volume exactly once and money uses saved rates', () => {
  const jug = { ...packet, actual_qty: 1250, unit: 'ml' as const, rate_paise: 6010 };
  const excluded = ['CUSTOMER_SKIP', 'PENDING', 'PAUSED', 'ABSENT', 'NOT_VISITED'] as const;
  assert.deepEqual(deliveredTotals([packet, jug, ...excluded.map((status) => ({ ...packet, status }))]), {
    packets: 3,
    ml: 2750,
    unknownPackets: 0,
    paise: 16513,
  });
});
test('unknown packet size preserves count and value with an explicit warning count', () => {
  assert.deepEqual(deliveredTotals([{ ...packet, packet_ml_at_delivery: null }]), {
    packets: 3,
    ml: 0,
    paise: 9000,
    unknownPackets: 3,
  });
  assert.deepEqual(deliveredTotals([]), { packets: 0, ml: 0, paise: 0, unknownPackets: 0 });
});
