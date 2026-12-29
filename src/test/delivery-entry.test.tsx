import { it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '../lib/i18n';
import type { Row } from '../lib/deliveryRows';
import type { Product } from '../lib/delivery';
import Deliveries from '../pages/Deliveries';

const db = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), role: 'owner' }));
vi.mock('../lib/supabase', () => ({ supabase: db, todayIST: () => '2026-12-29' }));
vi.mock('../lib/auth', () => ({
  useAuth: () => ({ businessId: 'b', session: { user: { id: 'owner1' } }, role: db.role }),
}));

const milk: Product = {
  id: 'pk',
  name: 'Cow 500 ml',
  category: 'Cow',
  unit: 'packet',
  packet_ml: 500,
  active: true,
  price_paise: 3000,
  demo_batch_id: null,
};
const litre: Product = { ...milk, id: 'litre', name: 'Cow 1 L', packet_ml: 1000, price_paise: 5800 };
function stop(id: string, name: string, delivered = false): Row {
  return {
    id,
    customer_id: 'c' + id,
    status: delivered ? 'DELIVERED' : 'PENDING',
    worker_id: null,
    version: delivered ? 1 : 0,
    demo_batch_id: null,
    delivered_at: delivered ? '2026-12-29T01:00:00Z' : null,
    customers: {
      name,
      area: 'North',
      address: 'Flat ' + id,
      phone: '999990000' + id,
      whatsapp: '999990000' + id,
      active: true,
      paused_from: null,
      language: 'en',
      instructions: null,
    },
    delivery_items: [
      {
        id: 'i' + id,
        products: { name: milk.name },
        product_id: 'pk',
        unit: 'packet',
        planned_qty: 1,
        actual_qty: delivered ? 3 : 0,
        rate_paise: 2000,
        packet_ml_at_delivery: delivered ? 500 : null,
      },
    ],
    whatsapp_logs: delivered ? { id: 'w', status: 'SENT', message: 'Original' } : null,
  };
}
let rows: Row[], products: Product[];
let active: MockSpeech;
class MockSpeech {
  lang = '';
  start() {
    active = this;
  }
  abort = vi.fn();
  onresult!: (e: unknown) => void;
  onerror!: (e: unknown) => void;
  onend!: () => void;
  say(text: string) {
    this.onresult({ results: [{ isFinal: true, 0: { transcript: text } }] });
  }
}
beforeEach(() => {
  db.role = 'owner';
  db.rpc.mockReset().mockResolvedValue({ error: null });
  rows = [stop('1', 'Prathmesh Sapkal'), stop('2', 'Amit Patil', true)];
  products = [milk, litre];
  db.from.mockImplementation((table: string) => {
    const data =
      table === 'delivery_records'
        ? rows
        : table === 'products'
          ? products
          : table === 'customer_product_plans'
            ? [
                {
                  product_id: 'pk',
                  customer_id: 'c1',
                  price_paise: 2500,
                  custom_price: true,
                  start_date: '2026-01-01',
                  end_date: null,
                },
              ]
            : [];
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: async () => ({ data, error: null }),
    };
    return query;
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const click = (name: string) => fireEvent.click(button(name));
const start = async () => {
  render(<Deliveries />);
  await screen.findByText('Prathmesh Sapkal');
};
const type = (s: string) =>
  fireEvent.change(screen.getByLabelText('Spoken or typed command'), { target: { value: s } });

it('microphone -> size choice -> explicit review -> existing price-checked RPC once', async () => {
  vi.stubGlobal('webkitSpeechRecognition', MockSpeech);
  await start();
  click('Voice entry');
  click('Speak');
  expect(active.lang).toBe('en-IN');
  act(() => active.say('Prathmesh Sapkal two litres cow milk'));
  expect(button('Review delivery').disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Milk product and size'), { target: { value: 'pk' } });
  expect(screen.getByText(/4 packets = 2 L/)).toBeTruthy();
  click('Review delivery');
  expect(db.rpc).not.toHaveBeenCalled();
  expect((screen.getByLabelText('Packets delivered') as HTMLInputElement).value).toBe('4');
  expect(screen.getByText('₹100.00', { selector: 'footer span' })).toBeTruthy();
  click('Confirm delivered');
  await screen.findByText('Delivery record saved.');
  expect(db.rpc).toHaveBeenCalledTimes(1);
  expect(db.rpc).toHaveBeenCalledWith(
    'save_delivery',
    expect.objectContaining({
      p_delivery: '1',
      p_version: 0,
      p_status: 'DELIVERED',
      p_items: [{ product_id: 'pk', qty: 4, unit: 'packet', packet_ml: 500, rate: 2500 }],
      p_message: expect.stringContaining('Prathmesh Sapkal'),
    })
  );
});
it('does not overwrite completed stops and allows typed input without a speech engine', async () => {
  await start();
  click('Voice entry');
  expect(screen.getByText(/Speech is unavailable/)).toBeTruthy();
  type('Amit Patil 2 packets cow milk');
  expect(button('Review delivery').disabled).toBe(true);
  expect(screen.getByRole('alert').textContent).toMatch(/Edit/);
  expect(db.rpc).not.toHaveBeenCalled();
});
it('does not auto-pick one of two identical customer names', async () => {
  rows.push(stop('3', 'Prathmesh Sapkal'));
  products = [milk];
  render(<Deliveries />);
  await screen.findByText('Amit Patil');
  click('Voice entry');
  type('Prathmesh Sapkal 1 litre cow milk');
  expect(button('Review delivery').disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Customer'), { target: { value: '3/0' } });
  click('Review delivery');
  expect(within(screen.getByRole('dialog')).getByText(/Flat 3/)).toBeTruthy();
  expect(db.rpc).not.toHaveBeenCalled();
});
it('supports permission denial, abort and late speech events without saving', async () => {
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  await start();
  click('Voice entry');
  fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'mr-IN' } });
  click('Speak');
  expect(active.lang).toBe('mr-IN');
  act(() => active.onerror({ error: 'not-allowed' }));
  expect(screen.getByRole('alert').textContent).toMatch(/denied/);
  click('Speak');
  click('Close');
  expect(active.abort).toHaveBeenCalledTimes(1);
  act(() => active.say('Prathmesh Sapkal 2 L cow'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(db.rpc).not.toHaveBeenCalled();
});
it('shows totals for the whole day and reloads them after undo', async () => {
  await start();
  fireEvent.change(screen.getByPlaceholderText('Search customer'), { target: { value: 'prathmesh' } });
  const summary = within(screen.getByTestId('delivery-totals'));
  expect(summary.getByText('1.5 L')).toBeTruthy();
  expect(summary.getByText('₹60.00', { selector: 'div.tabular-nums' })).toBeTruthy();
  fireEvent.change(screen.getByPlaceholderText('Search customer'), { target: { value: '' } });
  click('Undo');
  expect(screen.getByText(/WhatsApp message may/)).toBeTruthy();
  expect(db.rpc).not.toHaveBeenCalled();
  rows = [rows[0], stop('2', 'Amit Patil')];
  click('Return to pending');
  await screen.findByText('0 L');
  expect(db.rpc).toHaveBeenCalledWith('correct_delivery', { p_source: '2', p_version: 1 });
});
it('moves both records atomically with a recipient quote, including server rejection', async () => {
  await start();
  click('Move to another customer');
  expect(button('Confirm move').disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Correct customer'), { target: { value: '1/0' } });
  expect(screen.getByText('₹75.00')).toBeTruthy();
  db.rpc.mockResolvedValueOnce({ error: { message: 'BILLED' } });
  click('Confirm move');
  await screen.findByText(/already billed/);
  expect(db.rpc).toHaveBeenCalledTimes(1);
  expect(db.rpc).toHaveBeenCalledWith('correct_delivery', {
    p_source: '2',
    p_version: 1,
    p_target: '1',
    p_target_version: 0,
    p_rates: { pk: 2500 },
    p_message: expect.stringContaining('Prathmesh Sapkal'),
  });
});
it('corrects quantity at the old rate and prevents stale form edits', async () => {
  await start();
  click('Edit');
  fireEvent.change(screen.getByLabelText('Packets delivered'), { target: { value: '2' } });
  expect(screen.getByText('₹40.00', { selector: 'footer span' })).toBeTruthy();
  rows = [rows[0], { ...rows[1], version: 2 }];
  fireEvent.focus(window);
  await waitFor(() => expect(button('Save changes').disabled).toBe(true));
  expect(screen.getByRole('alert').textContent).toMatch(/changed/);
  expect(db.rpc).not.toHaveBeenCalled();
});
it('worker cannot see day sales or edit a different route', async () => {
  db.role = 'worker';
  rows[1].worker_id = 'other';
  await start();
  expect(screen.queryByText('Sales value')).toBeNull();
  expect(screen.queryByText('Undo')).toBeNull();
});
it('requires a new review when a packet changes size during confirmation', async () => {
  await start();
  click('Deliver');
  products = [{ ...milk, packet_ml: 1000 }, litre];
  fireEvent.focus(window);
  await waitFor(() => expect(button('Confirm delivered').disabled).toBe(true));
  expect(screen.getByRole('alert').textContent).toMatch(/size changed/);
  expect(db.rpc).not.toHaveBeenCalled();
});
it('does not offer a different milk type to satisfy an incompatible size', async () => {
  products = [milk, { ...litre, name: 'Buffalo 250 ml', category: 'Buffalo', packet_ml: 250 }];
  await start();
  click('Voice entry');
  type('Prathmesh Sapkal 250 ml cow milk');
  expect(screen.getByRole('alert').textContent).toMatch(/No exact size/);
  expect(button('Review delivery').disabled).toBe(true);
});
it('moves a single 2 L voice order into an editable loose milk form with an exact ml payload', async () => {
  products = [{ ...milk, id: 'loose', unit: 'ml', price_paise: 6600, name: 'Cow Milk', packet_ml: null }];
  await start();
  click('Voice entry');
  type('Prathmesh Sapkal 2 litres cow milk');
  click('Review delivery');
  expect(screen.getByText('₹132.00', { selector: 'footer span' })).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Litres delivered'), { target: { value: '1.5' } });
  click('Confirm delivered');
  await screen.findByText('Delivery record saved.');
  expect(db.rpc.mock.calls[0][1].p_items).toEqual([
    { product_id: 'loose', qty: 1500, rate: 6600, unit: 'ml', packet_ml: null },
  ]);
});
