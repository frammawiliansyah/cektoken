// Turns raw CoinGecko onchain data into a short list of checks a beginner can read.
// Every check has a status: good, warn, bad or unknown. The wording lives in public/text.js.

const num = (v) => {
  const n = Number(v)
  return v === null || v === undefined || v === '' || !Number.isFinite(n) ? null : n
}

// Big, widely held tokens such as regulated stablecoins keep these powers on purpose.
const isWidelyUsed = (holders, liquidity) => (holders ?? 0) > 500_000 && (liquidity ?? 0) > 5_000_000

function authorityCheck(id, value, widelyUsed) {
  if (value === 'no') return { id, status: 'good', key: 'off' }
  if (value === 'yes') return widelyUsed ? { id, status: 'warn', key: 'onKnown' } : { id, status: 'bad', key: 'on' }
  return { id, status: 'unknown', key: 'unknown' }
}

function liquidityCheck(liquidity) {
  if (liquidity === null) return { id: 'liquidity', status: 'unknown', key: 'unknown' }
  const values = { liquidity }
  if (liquidity < 10_000) return { id: 'liquidity', status: 'bad', key: 'thin', values }
  if (liquidity < 100_000) return { id: 'liquidity', status: 'warn', key: 'medium', values }
  return { id: 'liquidity', status: 'good', key: 'deep', values }
}

function holdersCheck(top10, count) {
  if (top10 === null) return { id: 'holders', status: 'unknown', key: 'unknown' }
  const values = { top10, count }
  if (top10 > 60) return { id: 'holders', status: 'bad', key: 'concentrated', values }
  if (top10 > 30) return { id: 'holders', status: 'warn', key: 'some', values }
  return { id: 'holders', status: 'good', key: 'spread', values }
}

function ageCheck(days) {
  if (days === null) return { id: 'age', status: 'unknown', key: 'unknown' }
  const values = { days: Math.floor(days) }
  if (days < 3) return { id: 'age', status: 'bad', key: 'brandNew', values }
  if (days < 30) return { id: 'age', status: 'warn', key: 'young', values }
  return { id: 'age', status: 'good', key: 'older', values }
}

function sellingCheck(buys, sells, honeypot) {
  const values = { buys, sells }
  if (honeypot === 'yes') return { id: 'selling', status: 'bad', key: 'honeypot', values }
  if (buys + sells < 20) return { id: 'selling', status: 'warn', key: 'quiet', values }
  // many buyers and almost nobody getting out is the classic shape of a trap
  if (sells < buys * 0.05) return { id: 'selling', status: 'bad', key: 'noSells', values }
  if (sells > buys * 2) return { id: 'selling', status: 'warn', key: 'dumping', values }
  return { id: 'selling', status: 'good', key: 'twoWay', values }
}

export function overallVerdict(checks) {
  const count = (status) => checks.filter((c) => c.status === status).length
  if (count('bad') > 0) return 'danger'
  if (count('warn') >= 2 || count('unknown') >= 2) return 'careful'
  return 'ok'
}

/**
 * @param {object} data attributes from the token, token info, token pools and daily OHLCV endpoints
 * @param {number} now milliseconds
 */
export function buildReport({ token, info, pools, ohlcv }, now = Date.now()) {
  const liquidity = num(token.total_reserve_in_usd)
  const holderCount = num(info?.holders?.count)
  const top10 = num(info?.holders?.distribution_percentage?.top_10)
  const widelyUsed = isWidelyUsed(holderCount, liquidity)

  const created = pools.map((p) => Date.parse(p.pool_created_at)).filter(Number.isFinite)
  const ageDays = created.length ? (now - Math.min(...created)) / 86_400_000 : null

  const trades = pools.reduce(
    (sum, p) => ({
      buys: sum.buys + (p.transactions?.h24?.buys ?? 0),
      sells: sum.sells + (p.transactions?.h24?.sells ?? 0),
    }),
    { buys: 0, sells: 0 },
  )

  const checks = [
    liquidityCheck(liquidity),
    sellingCheck(trades.buys, trades.sells, info?.is_honeypot),
    holdersCheck(top10, holderCount),
    authorityCheck('mint', info?.mint_authority, widelyUsed),
    authorityCheck('freeze', info?.freeze_authority, widelyUsed),
    ageCheck(ageDays),
  ]

  // the API lists the newest day first
  const prices = (ohlcv ?? []).map((row) => num(row[4])).filter((v) => v !== null).reverse()

  return {
    token: {
      address: token.address,
      name: token.name,
      symbol: token.symbol,
      image: /^https:\/\//.test(token.image_url ?? '') ? token.image_url : null,
      price: num(token.price_usd),
      marketCap: num(token.market_cap_usd) ?? num(token.fdv_usd),
      volume24h: num(token.volume_usd?.h24),
      liquidity,
      holders: holderCount,
      listed: Boolean(token.coingecko_coin_id),
    },
    verdict: overallVerdict(checks),
    checks,
    distribution: info?.holders?.distribution_percentage ?? null,
    prices,
  }
}
