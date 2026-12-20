// Small web server with no dependencies. It serves the page and talks to CoinGecko,
// so the API key stays here and never reaches the browser.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net'
import { extname } from 'node:path'
import { buildReport } from './lib/report.mjs'

const KEY = process.env.COINGECKO_API_KEY
const PORT = Number(process.env.PORT ?? 8788)
const HOST = process.env.HOST ?? '127.0.0.1'
const API = 'https://pro-api.coingecko.com/api/v3'
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
}
const FILES = new Set(['/index.html', '/style.css', '/app.js', '/text.js', '/sell.js', '/icon.svg'])

if (!KEY) {
  console.error('Set COINGECKO_API_KEY first')
  process.exit(1)
}

class NotFound extends Error {}

// the default 250ms per address is too short on some networks and shows up as "fetch failed"
setDefaultAutoSelectFamilyAttemptTimeout(2000)

async function coingecko(path, attempt = 1) {
  let response
  try {
    response = await fetch(API + path, {
      headers: { 'x-cg-pro-api-key': KEY, accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    })
  } catch (error) {
    if (attempt < 3) return coingecko(path, attempt + 1)
    throw new Error(`CoinGecko unreachable: ${error.cause?.code ?? error.message}`)
  }
  if (response.status === 404) throw new NotFound()
  if (response.status >= 500 && attempt < 3) return coingecko(path, attempt + 1)
  if (!response.ok) throw new Error(`CoinGecko answered ${response.status}`)
  return response.json()
}

const cache = new Map()
function cached(key, ttl, load) {
  const hit = cache.get(key)
  if (hit && Date.now() < hit.until) return hit.value
  const value = load()
  cache.set(key, { value, until: Date.now() + ttl })
  value.catch(() => cache.delete(key))
  if (cache.size > 500) cache.delete(cache.keys().next().value)
  return value
}

const check = (address) =>
  cached(`check:${address}`, 60_000, async () => {
    const base = `/onchain/networks/solana/tokens/${address}`
    const [token, info, pools, ohlcv] = await Promise.all([
      coingecko(base),
      coingecko(`${base}/info`).catch(() => null),
      coingecko(`${base}/pools`),
      coingecko(`${base}/ohlcv/day?limit=30`).catch(() => null),
    ])
    return buildReport({
      token: token.data.attributes,
      info: info?.data.attributes ?? null,
      pools: pools.data.map((p) => p.attributes),
      ohlcv: ohlcv?.data.attributes.ohlcv_list ?? [],
    })
  })

// pool lists come with their tokens in `included`; keep one entry per token
function tokensFromPools(body) {
  const tokens = new Map((body.included ?? []).map((t) => [t.id, t.attributes]))
  const seen = new Map()
  for (const pool of body.data) {
    const token = tokens.get(pool.relationships.base_token.data.id)
    if (!token || !ADDRESS.test(token.address)) continue
    const liquidity = Number(pool.attributes.reserve_in_usd) || 0
    const old = seen.get(token.address)
    if (old) old.liquidity += liquidity
    else {
      seen.set(token.address, {
        address: token.address,
        name: token.name,
        symbol: token.symbol,
        image: /^https:\/\//.test(token.image_url ?? '') ? token.image_url : null,
        liquidity,
      })
    }
  }
  return [...seen.values()]
}

const trending = () =>
  cached('trending', 120_000, async () =>
    tokensFromPools(await coingecko('/onchain/networks/solana/trending_pools?include=base_token')).slice(0, 8),
  )

const search = (query) =>
  cached(`search:${query.toLowerCase()}`, 60_000, async () => {
    const body = await coingecko(
      `/onchain/search/pools?network=solana&include=base_token&query=${encodeURIComponent(query)}`,
    )
    // keep CoinGecko's relevance order: copycats can have more money in pools than the real token
    return tokensFromPools(body).slice(0, 6)
  })

const rates = () =>
  cached('rates', 300_000, async () => {
    const body = await coingecko('/simple/price?ids=usd-coin&vs_currencies=usd,idr')
    return { idrPerUsd: body['usd-coin'].idr / body['usd-coin'].usd }
  })

// keeps one visitor from using up the API quota for everyone
const visits = new Map()
function tooMany(ip) {
  const now = Date.now()
  const recent = (visits.get(ip) ?? []).filter((t) => now - t < 60_000)
  recent.push(now)
  visits.set(ip, recent)
  if (visits.size > 5000) visits.clear()
  return recent.length > 60
}

function send(res, status, body, type = 'application/json', maxAge = 0) {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer-when-downgrade',
  })
  res.end(type === 'application/json' ? JSON.stringify(body) : body)
}

export const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  try {
    if (req.method !== 'GET') return send(res, 405, { error: 'method' })

    if (url.pathname.startsWith('/api/')) {
      if (tooMany(req.headers['cf-connecting-ip'] ?? req.socket.remoteAddress)) return send(res, 429, { error: 'busy' })
      if (url.pathname === '/api/check') {
        const address = url.searchParams.get('token') ?? ''
        if (!ADDRESS.test(address)) return send(res, 400, { error: 'address' })
        return send(res, 200, await check(address))
      }
      if (url.pathname === '/api/search') {
        const query = (url.searchParams.get('q') ?? '').trim().slice(0, 40)
        if (query.length < 2) return send(res, 200, [])
        return send(res, 200, await search(query))
      }
      if (url.pathname === '/api/trending') return send(res, 200, await trending())
      if (url.pathname === '/api/rates') return send(res, 200, await rates())
      return send(res, 404, { error: 'not found' })
    }

    const path = url.pathname === '/' ? '/index.html' : url.pathname
    if (!FILES.has(path)) return send(res, 404, { error: 'not found' })
    const file = await readFile(new URL(`./public${path}`, import.meta.url))
    return send(res, 200, file, TYPES[extname(path)], 60)
  } catch (error) {
    if (error instanceof NotFound) return send(res, 404, { error: 'unknown token' })
    console.error(error.message)
    return send(res, 502, { error: 'upstream' })
  }
})

if (!process.env.AWS_LAMBDA_FUNCTION_NAME) server.listen(PORT, HOST, () => console.log(`CekToken on http://${HOST}:${PORT}`))
