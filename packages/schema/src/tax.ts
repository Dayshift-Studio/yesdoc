// A tax rate is whole hundredths of a percent (bps), so what is signed holds
// whole numbers only. Some rates are finer, such as 14.975% in Quebec: the
// rest is hundredths of a bps.
type Rate = { bps: number; bpsHundredths?: number };

/** Tax on an amount, rounded half up to the cent. */
export function taxOn(net: number, rate: Rate | undefined): number {
  if (!rate) return 0;
  if (!rate.bpsHundredths) return Math.floor((net * rate.bps + 5000) / 10000);
  const top = BigInt(net) * BigInt(rate.bps * 100 + rate.bpsHundredths) + 500_000n;
  const cents = top / 1_000_000n;
  return Number(top < 0n && cents * 1_000_000n !== top ? cents - 1n : cents);
}

/** "5%", "9.75%", "14.975%". */
export const rateSays = ({ bps, bpsHundredths = 0 }: Rate) => `${((bps * 100 + bpsHundredths) / 10_000).toFixed(4).replace(/\.?0+$/, "")}%`;
