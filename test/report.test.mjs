import assert from 'node:assert/strict'
import test from 'node:test'
import { buildReport, overallVerdict } from '../lib/report.mjs'
import { sellEstimate } from '../public/sell.js'

const NOW = Date.parse('2026-12-11T00:00:00Z')

function data({ token = {}, info = {}, pool = {} } = {}) {
  return {
    token: { address: 'x', name: 'Test', symbol: 'TST', total_reserve_in_usd: '500000', ...token },
    info: {
      mint_authority: 'no',
      freeze_authority: 'no',
      is_honeypot: 'unknown',
      holders: { count: 5000, distribution_percentage: { top_10: '18' } },
      ...info,
    },
    pools: [{ pool_created_at: '2026-01-01T00:00:00Z', transactions: { h24: { buys: 500, sells: 450 } }, ...pool }],
    ohlcv: [
      [2, 0, 0, 0, 3],
      [1, 0, 0, 0, 2],
    ],
  }
}

const status = (report, id) => report.checks.find((c) => c.id === id).status

test('a healthy token gets no red flags', () => {
  const report = buildReport(data(), NOW)
  assert.equal(report.verdict, 'ok')
  assert.ok(report.checks.every((c) => c.status === 'good'))
})

test('being able to mint more is a red flag for a small token', () => {
  const report = buildReport(data({ info: { mint_authority: 'yes' } }), NOW)
  assert.equal(status(report, 'mint'), 'bad')
  assert.equal(report.verdict, 'danger')
})

test('a widely used token with a freeze power is only a warning', () => {
  const report = buildReport(
    data({
      token: { total_reserve_in_usd: '90000000' },
      info: { freeze_authority: 'yes', holders: { count: 4_000_000, distribution_percentage: { top_10: '20' } } },
    }),
    NOW,
  )
  assert.equal(status(report, 'freeze'), 'warn')
  assert.equal(report.verdict, 'ok')
})

test('lots of buying and no selling looks like a trap', () => {
  const report = buildReport(data({ pool: { transactions: { h24: { buys: 400, sells: 2 } } } }), NOW)
  assert.equal(status(report, 'selling'), 'bad')
})

test('thin liquidity, a day old and a few big owners', () => {
  const report = buildReport(
    data({
      token: { total_reserve_in_usd: '3000' },
      info: { holders: { count: 40, distribution_percentage: { top_10: '85' } } },
      pool: { pool_created_at: '2026-12-10T12:00:00Z' },
    }),
    NOW,
  )
  assert.equal(status(report, 'liquidity'), 'bad')
  assert.equal(status(report, 'holders'), 'bad')
  assert.equal(status(report, 'age'), 'bad')
})

test('missing data is shown as unknown, never as good', () => {
  const report = buildReport({ ...data(), info: null }, NOW)
  assert.equal(status(report, 'mint'), 'unknown')
  assert.equal(status(report, 'holders'), 'unknown')
  assert.equal(report.verdict, 'careful')
})

test('two warnings are enough to say be careful', () => {
  assert.equal(overallVerdict([{ status: 'warn' }, { status: 'good' }]), 'ok')
  assert.equal(overallVerdict([{ status: 'warn' }, { status: 'warn' }]), 'careful')
})

test('prices come out oldest first', () => {
  assert.deepEqual(buildReport(data(), NOW).prices, [2, 3])
})

test('selling into a small pool loses much more than into a big one', () => {
  assert.equal(Math.round(sellEstimate(1000, 2000).lostPercent), 50)
  assert.ok(sellEstimate(1000, 2_000_000).lostPercent < 0.2)
  assert.equal(sellEstimate(100, 0), null)
})
