import { expect, test } from 'bun:test';
import { describeCoverage, formatPrice, parseCoverage } from './support';

test("parseCoverage reads the paid-until day and the monthly price of `balance.json`'s text", () => {
    const text = JSON.stringify({ paidUntil: '2027-02-01', price: '9.00' });

    expect(parseCoverage(text)).toEqual({ paidUntil: '2027-02-01', price: 9 });
});

test("parseCoverage leaves out the other fields of `balance.json`, like an old file's balance and its time", () => {
    const text = JSON.stringify({ paidUntil: '2027-02-01', price: '9.00', balance: '18.93', asOf: '2026-11-29T12:00+00:00' });

    expect(parseCoverage(text)).toEqual({ paidUntil: '2027-02-01', price: 9 });
});

test('parseCoverage returns `undefined` for a broken `balance.json`', () => {
    const texts = [
        '',
        '{"paidUntil": "2027-02-01"',
        'null',
        '[]',
        JSON.stringify({ price: '9.00' }),
        JSON.stringify({ paidUntil: '2027-02-01' }),
        JSON.stringify({ paidUntil: '2027-02-30', price: '9.00' }),
        JSON.stringify({ paidUntil: '01.02.2027', price: '9.00' }),
        JSON.stringify({ paidUntil: '2027-02-01T00:00Z', price: '9.00' }),
        JSON.stringify({ paidUntil: '2027-02-01', price: '9,00' }),
        JSON.stringify({ paidUntil: '2027-02-01', price: '0.00' }),
        JSON.stringify({ paidUntil: '2027-02-01', price: '-9.00' }),
        JSON.stringify({ balance: '12.50', price: '9.00', asOf: '2026-11-19T08:00+00:00' }),
    ];

    expect(texts.map(parseCoverage)).toEqual(texts.map(() => undefined));
});

test("parseCoverage returns `undefined` for a paid-until day or a price that isn't text", () => {
    const texts = [JSON.stringify({ paidUntil: 20270201, price: '9.00' }), JSON.stringify({ paidUntil: '2027-02-01', price: 9 })];

    expect(texts.map(parseCoverage)).toEqual(texts.map(() => undefined));
});

test('describeCoverage counts the months from today to the paid-until day', () => {
    const status = describeCoverage({ paidUntil: '2027-02-01', price: 9 }, new Date('2026-11-29T12:00Z'));

    expect(status).toEqual({ lastDay: 'paid until 2027-02-01', months: '2.1 of 12 months covered', share: 64 / 365.25 });
});

test('describeCoverage covers fewer months on a later day', () => {
    const status = describeCoverage({ paidUntil: '2027-02-01', price: 9 }, new Date('2026-12-30T12:00Z'));

    expect([status.months, status.share]).toEqual(['1.1 of 12 months covered', 33 / 365.25]);
});

test('describeCoverage covers no months on the paid-until day and after it', () => {
    const coverage = { paidUntil: '2027-02-01', price: 9 };
    const statuses = [new Date('2027-02-01T10:00Z'), new Date('2027-03-01T10:00Z')].map(now => describeCoverage(coverage, now));

    expect(statuses.map(status => [status.lastDay, status.months, status.share])).toEqual([
        ['paid until 2027-02-01', '0 of 12 months covered', 0],
        ['paid until 2027-02-01', '0 of 12 months covered', 0],
    ]);
});

test("describeCoverage counts from today in Berlin's time zone", () => {
    const status = describeCoverage({ paidUntil: '2027-02-01', price: 9 }, new Date('2026-11-29T23:30Z'));

    expect(status.share).toBe(63 / 365.25);
});

test('describeCoverage fills the share up to the whole year for more than 12 covered months', () => {
    const status = describeCoverage({ paidUntil: '2028-11-29', price: 9 }, new Date('2026-11-29T12:00Z'));

    expect([status.months, status.share]).toEqual(['24 of 12 months covered', 1]);
});

test('formatPrice leaves out the cents of a whole price', () => {
    expect([9, 10.5, 1200].map(formatPrice)).toEqual(['€9', '€10.50', '€1,200']);
});

test('formatPrice rounds a price to whole cents', () => {
    expect(formatPrice(9.999)).toBe('€10');
});
