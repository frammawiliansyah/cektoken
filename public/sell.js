// Rough price impact when selling `amount` dollars of a token into pools holding `liquidity` dollars.
// Assumes a simple constant product pool, where half of the liquidity is on the other side of the trade.
export function sellEstimate(amount, liquidity) {
  if (!(amount > 0) || !(liquidity > 0)) return null
  const side = liquidity / 2
  const received = (side * amount) / (side + amount)
  return { received, lost: amount - received, lostPercent: ((amount - received) / amount) * 100 }
}
