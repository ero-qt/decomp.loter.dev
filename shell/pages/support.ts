/** The last day that the site's server is paid for, like `2027-02-01`, and the server's monthly price in euros. */
export interface Coverage {
    paidUntil: string;
    price: number;
}

// counts a month as the average calendar month's days because paid time can span months of different lengths
const monthDays = 365.25 / 12;
const dayMilliseconds = 24 * 60 * 60 * 1000;
const goalMonths = 12;
const prices = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'EUR', trailingZeroDisplay: 'stripIfInteger' });
const monthCounts = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
// writes dates in Berlin's time zone because the host and the note's readers are in Germany
const dates = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' });

function isAmount(value: unknown): value is string {
    return typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value);
}

// checks the day against the calendar because `Date` turns a day like 2027-02-30 into a day of March
function isDay(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }

    const day = new Date(`${value}T00:00Z`);

    return !isNaN(day.getTime()) && day.toISOString().startsWith(value);
}

function countCoveredMonths({ paidUntil }: Coverage, now: Date): number {
    const days = (Date.parse(`${paidUntil}T00:00Z`) - Date.parse(`${dates.format(now)}T00:00Z`)) / dayMilliseconds;

    return Math.max(days / monthDays, 0);
}

/**
 * Reads the paid-until day and the monthly price from the text of `balance.json`, which the host keeps in the site's
 * folder. Returns `undefined` for a broken file.
 */
export function parseCoverage(text: string): Coverage | undefined {
    let file: Partial<Record<keyof Coverage, unknown>> | null;
    try {
        file = JSON.parse(text);
    } catch {
        return undefined;
    }

    const { paidUntil, price } = file ?? {};
    if (!isDay(paidUntil) || !isAmount(price) || Number(price) <= 0) {
        return undefined;
    }

    return { paidUntil, price: Number(price) };
}

/** The texts of the note's balance status and the share of the year's goal that the paid time covers. */
export interface CoverageStatus {
    lastDay: string;
    months: string;
    share: number;
}

/** Describes the paid-until day and the months from today to that day out of a year. */
export function describeCoverage(coverage: Coverage, now: Date): CoverageStatus {
    const covered = countCoveredMonths(coverage, now);

    return {
        lastDay: `paid until ${coverage.paidUntil}`,
        months: `${monthCounts.format(covered)} of ${goalMonths} months covered`,
        share: Math.min(covered / goalMonths, 1),
    };
}

/** Writes a price in euros in English form and without the cents of a whole price. */
export function formatPrice(price: number): string {
    return prices.format(price);
}

// reads `balance.json` as text, or an empty text without the file, because only the site's server has the file
async function fetchBalanceFile(): Promise<string> {
    try {
        const response = await fetch('balance.json');

        return response.ok ? await response.text() : '';
    } catch {
        return '';
    }
}

let balanceFile: Promise<string> | undefined;

// fetches `balance.json` once because each Support pane fills its own copy of the note
function readBalanceFile(): Promise<string> {
    balanceFile ??= fetchBalanceFile();

    return balanceFile;
}

function showBalanceStatus(element: HTMLElement, status: CoverageStatus) {
    for (const key of ['lastDay', 'months'] as const) {
        element.querySelector(`[data-status="${key}"]`)!.textContent = status[key];
    }

    const bar = element.querySelector<HTMLElement>('.status-bar')!;
    bar.setAttribute('aria-valuenow', String(status.share * goalMonths));
    bar.setAttribute('aria-valuetext', status.months);
    bar.querySelector<HTMLElement>('div')!.style.width = `${status.share * 100}%`;
    element.hidden = false;
}

/**
 * Shows the QR code at the URL in the support note and fills in the monthly price and the balance status from
 * `balance.json`.
 */
export async function fillSupportNote(note: HTMLElement, codeUrl: string) {
    note.querySelector('img')!.src = codeUrl;
    const coverage = parseCoverage(await readBalanceFile());
    if (coverage) {
        note.querySelector('.support-price')!.textContent = formatPrice(coverage.price);
        showBalanceStatus(note.querySelector<HTMLElement>('.support-status')!, describeCoverage(coverage, new Date()));
    }
}
