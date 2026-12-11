import { sellEstimate } from './sell.js'
import { TEXT } from './text.js'

const $ = (selector) => document.querySelector(selector)
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

let lang = localStorage.getItem('lang') || (navigator.language.startsWith('id') ? 'id' : 'en')
let idrPerUsd = null
let report = null
let sellStep = 3

const t = () => TEXT[lang]

// token names come from strangers, so everything is escaped before it reaches the page
const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

const rupiah = () => lang === 'id' && idrPerUsd
const format = {
  // amounts arrive in US dollars; Indonesian readers get them in Rupiah
  money(usd, compact = true) {
    if (usd === null || usd === undefined) return '-'
    const value = rupiah() ? usd * idrPerUsd : usd
    return new Intl.NumberFormat(rupiah() ? 'id-ID' : 'en-US', {
      style: 'currency',
      currency: rupiah() ? 'IDR' : 'USD',
      notation: compact && value >= 100_000 ? 'compact' : 'standard',
      maximumFractionDigits: rupiah() || value >= 1000 ? (compact && value >= 100_000 ? 1 : 0) : 2,
      minimumFractionDigits: 0,
    }).format(value)
  },
  price(usd) {
    if (usd === null) return '-'
    const value = rupiah() ? usd * idrPerUsd : usd
    const number = new Intl.NumberFormat(rupiah() ? 'id-ID' : 'en-US', { maximumSignificantDigits: 4 }).format(value)
    return (rupiah() ? 'Rp' : '$') + number
  },
  count(n) {
    if (n === null || n === undefined) return '-'
    return new Intl.NumberFormat(lang === 'id' ? 'id-ID' : 'en-US', { notation: n >= 100_000 ? 'compact' : 'standard' }).format(n)
  },
}

const ICONS = {
  good: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  warn: '<path d="M12 6v7"/><path d="M12 17.5v.5"/>',
  bad: '<path d="M7 7l10 10M17 7L7 17"/>',
  unknown: '<path d="M9 9a3 3 0 115 2.2c-1.2.8-2 1.4-2 2.8"/><path d="M12 17.5v.5"/>',
}
const icon = (status) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[status]}</svg>`

const avatar = (token) =>
  token.image
    ? `<img class="avatar" src="${esc(token.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : `<span class="avatar letter">${esc((token.symbol || '?').slice(0, 1))}</span>`

async function api(path) {
  const response = await fetch(path)
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(body.error), { status: response.status })
  return body
}

function translatePage() {
  document.documentElement.lang = lang
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t()[el.dataset.t]
  $('#query').placeholder = t().placeholder
  for (const button of document.querySelectorAll('[data-lang]')) button.classList.toggle('on', button.dataset.lang === lang)
}

function showHome() {
  report = null
  $('#result').innerHTML = ''
  document.body.classList.remove('checking')
  $('#query').value = ''
}

function sparkline(prices) {
  if (prices.length < 2) return ''
  const min = Math.min(...prices)
  const range = Math.max(...prices) - min || 1
  const points = prices.map((p, i) => `${((i / (prices.length - 1)) * 300).toFixed(1)},${(64 - ((p - min) / range) * 58).toFixed(1)}`)
  const up = prices.at(-1) >= prices[0]
  const change = ((prices.at(-1) - prices[0]) / prices[0]) * 100
  return `<div class="spark ${up ? 'up' : 'down'}">
    <div class="spark-head"><span>${t().month}</span><b>${up ? '+' : ''}${change.toFixed(1)}%</b></div>
    <svg viewBox="0 0 300 70" preserveAspectRatio="none">
      <path class="area" d="M0,70 L${points.join(' L')} L300,70 Z"/>
      <polyline points="${points.join(' ')}"/>
    </svg>
  </div>`
}

function holdersChart(distribution) {
  if (!distribution) return ''
  const colors = { top_10: '#7c5cff', '11_20': '#a893ff', '21_40': '#d3c8ff', rest: '#17c79a' }
  let start = 0
  const slices = []
  const rows = []
  for (const [key, color] of Object.entries(colors)) {
    const value = Number(distribution[key]) || 0
    slices.push(`${color} ${start}% ${start + value}%`)
    start += value
    rows.push(`<li><i style="background:${color}"></i>${t().who[key]}<b>${value.toFixed(1)}%</b></li>`)
  }
  return `<article class="card who">
    <h2>${t().whoTitle}</h2>
    <div class="who-body">
      <div class="donut" style="background:conic-gradient(${slices.join(',')})"><div><b>${Math.round(Number(distribution.top_10))}%</b><span>Top 10</span></div></div>
      <ul>${rows.join('')}</ul>
    </div>
    <p class="note">${t().whoNote}</p>
  </article>`
}

// the slider moves in even steps but the amounts grow quickly, with round numbers in either currency
const USD_STEPS = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000]
const IDR_STEPS = [100e3, 250e3, 500e3, 1e6, 2.5e6, 5e6, 10e6, 25e6, 50e6, 100e6]
const sellDollars = () => (rupiah() ? IDR_STEPS[sellStep] / idrPerUsd : USD_STEPS[sellStep])

function updateSell() {
  const box = $('#sell-result')
  if (!box) return
  const amount = sellDollars()
  $('#sell-amount').textContent = format.money(amount, false)
  const estimate = sellEstimate(amount, report.token.liquidity)
  if (!estimate) {
    box.innerHTML = `<p class="sell-warn bad">${t().sellNoData}</p>`
    return
  }
  const lost = estimate.lostPercent
  const tone = lost > 15 ? 'bad' : lost > 3 ? 'warn' : 'good'
  const percent = `${lost.toFixed(1)}%`
  const message =
    lost < 0.1 ? t().sellFree : (tone === 'good' ? t().sellFine : t().sellLose)(percent, format.money(estimate.lost, false))
  box.innerHTML = `
    <p class="sell-label">${t().sellGet}</p>
    <p class="sell-get ${tone}">${format.money(estimate.received, false)}</p>
    <div class="meter"><span class="${tone}" style="width:${Math.max(2, 100 - lost)}%"></span></div>
    <p class="sell-warn ${tone}">${message}</p>`
}

function render() {
  const { token, verdict, checks, distribution, prices } = report
  const good = checks.filter((c) => c.status === 'good').length
  const order = { bad: 0, warn: 1, unknown: 2, good: 3 }
  const sorted = [...checks].sort((a, b) => order[a.status] - order[b.status])
  const face = { danger: 'bad', careful: 'warn', ok: 'good' }[verdict]

  $('#result').innerHTML = `
    <div class="verdict ${verdict}">
      <div class="verdict-token">
        ${avatar(token)}
        <div><b>${esc(token.name)}</b><span>${esc(token.symbol)} &middot; ${esc(token.address.slice(0, 4))}...${esc(token.address.slice(-4))}</span></div>
      </div>
      <div class="badge">${icon(face)}</div>
      <h2>${t().verdict[verdict].title}</h2>
      <p>${t().verdict[verdict].body}</p>
      <div class="lights">${sorted.map((c) => `<i class="${c.status}"></i>`).join('')}</div>
      <small>${t().score(good, checks.length)}</small>
    </div>

    <div class="stats">
      <div><span>${t().price}</span><b>${format.price(token.price)}</b></div>
      <div><span>${t().marketCap}</span><b>${format.money(token.marketCap)}</b></div>
      <div><span>${t().volume}</span><b>${format.money(token.volume24h)}</b></div>
      <div><span>${t().holders}</span><b>${format.count(token.holders)}</b></div>
    </div>

    <article class="card sell">
      <h2>${t().sellTitle}</h2>
      <p class="note">${t().sellAsk}</p>
      <p class="sell-amount" id="sell-amount"></p>
      <input id="slider" type="range" min="0" max="${USD_STEPS.length - 1}" value="${sellStep}" aria-label="${t().sellAsk}">
      <div id="sell-result"></div>
      <p class="note">${t().sellNote}</p>
    </article>

    <h2 class="section">${t().checksTitle}</h2>
    <div class="checks">
      ${sorted
        .map((c, i) => {
          const q = t().q[c.id]
          return `<details class="check ${c.status}" style="animation-delay:${i * 70}ms">
            <summary>
              <span class="dot">${icon(c.status)}</span>
              <span class="check-text"><b>${q.title}</b><span>${q[c.key](c.values ?? {}, format)}</span></span>
              <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
            </summary>
            <p><b>${t().why}:</b> ${q.why}</p>
          </details>`
        })
        .join('')}
    </div>

    <div class="grid">
      ${holdersChart(distribution)}
      ${prices.length > 1 ? `<article class="card">${sparkline(prices)}</article>` : ''}
    </div>

    <div class="actions">
      <button class="primary" id="share">${t().share}</button>
      <button class="soft" id="another">${t().another}</button>
    </div>`

  $('#slider').addEventListener('input', (e) => {
    sellStep = Number(e.target.value)
    updateSell()
  })
  $('#another').addEventListener('click', () => {
    history.pushState({}, '', '/')
    showHome()
    window.scrollTo({ top: 0, behavior: 'smooth' })
    $('#query').focus()
  })
  $('#share').addEventListener('click', async (e) => {
    const data = { title: `CekToken: ${token.symbol}`, text: `${token.symbol}: ${t().verdict[verdict].title}`, url: location.href }
    if (navigator.share) return navigator.share(data).catch(() => {})
    await navigator.clipboard.writeText(location.href)
    e.target.textContent = t().copied
  })
  updateSell()
}

let latest = 0
async function check(address) {
  const mine = ++latest
  report = null
  document.body.classList.add('checking')
  $('#suggest').hidden = true
  $('#query').value = address
  $('#query').blur()
  $('#result').innerHTML = `<div class="loading"><div class="radar"></div><p>${t().loading}</p></div>`
  try {
    const data = await api(`/api/check?token=${encodeURIComponent(address)}`)
    if (mine !== latest) return
    report = data
    render()
  } catch (error) {
    if (mine !== latest) return
    const message =
      error.status === 400 ? t().errAddress : error.status === 404 ? t().errUnknown : error.status === 429 ? t().errBusy : t().errUpstream
    $('#result').innerHTML = `<div class="card error"><p>${message}</p><button class="soft" id="retry">${t().retry}</button></div>`
    $('#retry').addEventListener('click', () => check(address))
  }
}

function open(address) {
  history.pushState({}, '', `/?t=${address}`)
  check(address)
}

let suggestions = []
let timer
function suggest(query, wait = 300) {
  clearTimeout(timer)
  const box = $('#suggest')
  if (query.length < 2 || ADDRESS.test(query)) {
    box.hidden = true
    return
  }
  timer = setTimeout(async () => {
    const results = await api(`/api/search?q=${encodeURIComponent(query)}`).catch(() => null)
    if (!results || $('#query').value.trim() !== query) return
    suggestions = results
    box.innerHTML = results.length
      ? `<p class="copy-warn">${t().copycats}</p>` +
        results
          .map(
            (r) => `<button type="button" data-address="${esc(r.address)}">${avatar(r)}
              <span><b>${esc(r.symbol)}</b><small>${esc(r.name)} &middot; ${esc(r.address.slice(0, 4))}...${esc(r.address.slice(-4))}</small></span>
              <em>${format.money(r.liquidity)} ${t().inPools}</em></button>`,
          )
          .join('')
      : `<p>${t().noMatch}</p>`
    box.hidden = false
  }, wait)
}

async function loadTrending() {
  const tokens = await api('/api/trending').catch(() => [])
  $('#trending').innerHTML = tokens
    .map((token) => `<button type="button" data-address="${esc(token.address)}">${avatar(token)}${esc(token.symbol)}</button>`)
    .join('')
}

$('#form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const query = $('#query').value.trim()
  if (!query) return $('#query').focus()
  if (ADDRESS.test(query)) return open(query)
  // many tokens copy each other's names, so the visitor picks instead of us guessing
  suggest(query, 0)
})
$('#query').addEventListener('input', (e) => suggest(e.target.value.trim()))
document.addEventListener('click', (e) => {
  const pick = e.target.closest('[data-address]')
  if (pick) return open(pick.dataset.address)
  if (!e.target.closest('#form')) $('#suggest').hidden = true
})
for (const button of document.querySelectorAll('[data-lang]')) {
  button.addEventListener('click', () => {
    lang = button.dataset.lang
    localStorage.setItem('lang', lang)
    translatePage()
    $('#suggest').hidden = true
    if (report) render()
  })
}
$('#home').addEventListener('click', (e) => {
  e.preventDefault()
  history.pushState({}, '', '/')
  showHome()
})

function route() {
  const address = new URLSearchParams(location.search).get('t')
  if (address) check(address)
  else showHome()
}
window.addEventListener('popstate', route)

translatePage()
const ready = api('/api/rates')
  .then((r) => (idrPerUsd = r.idrPerUsd))
  .catch(() => {})
loadTrending()
ready.then(route)
