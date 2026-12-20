# CekToken

Check a Solana token in plain language before you buy it. "Cek" is Indonesian for "check".

**Live: https://cektoken.framma.id**

| Search | High risk | Can you sell it? | Indonesian |
| --- | --- | --- | --- |
| <img src="docs/1-home.png" width="200" alt="Home page with a search box and trending tokens"> | <img src="docs/2-high-risk.png" width="200" alt="A new token marked as high risk"> | <img src="docs/3-sell-simulator.png" width="200" alt="Slider showing how much you lose when selling"> | <img src="docs/4-indonesian.png" width="200" alt="Result page in Indonesian"> |

Most people who buy a new token have no idea what a mint authority or a liquidity pool is. A friend sends an address, they buy, and only then find out they cannot sell it. CekToken answers the questions they should have asked first, without the jargon.

## What you get

- One verdict: **High risk**, **Be careful** or **No major red flags**
- Six questions with a green, yellow or red light, each with a short "why it matters"
  - Is there enough money to trade it?
  - Are people able to sell it?
  - Is it owned by just a few wallets?
  - Can the creator print more?
  - Can someone freeze your tokens?
  - How long has it been around?
- A sell simulator: pick an amount and see roughly how much you would get back
- Who owns it, and the price over the last 30 days
- English and Indonesian, with amounts in Rupiah for Indonesian
- A link you can send to a friend

## How CoinGecko API is used

| Endpoint | Used for |
| --- | --- |
| `/onchain/networks/solana/tokens/{address}` | name, price, market value, volume and total pool liquidity |
| `/onchain/networks/solana/tokens/{address}/info` | mint and freeze authority, honeypot flag, owner count and distribution |
| `/onchain/networks/solana/tokens/{address}/pools` | age of the oldest pool, buys and sells in the last 24 hours |
| `/onchain/networks/solana/tokens/{address}/ohlcv/day` | the 30 day price line |
| `/onchain/search/pools` | search by token name |
| `/onchain/networks/solana/trending_pools` | the trending tokens on the home page |
| `/simple/price` | the US dollar to Rupiah rate |

All calls are made by the server. The API key never reaches the browser, answers are cached, and each visitor has a request limit.

## How Solana is used

Everything CekToken says comes from Solana onchain data: the token's mint and freeze authority, how the supply is spread across wallets, the money in its pools and the trades happening there. You paste a Solana token address, or search by name and pick one.

## How the verdict works

The rules are in [`lib/report.mjs`](lib/report.mjs) and covered by tests.

| Check | Red | Yellow |
| --- | --- | --- |
| Pool liquidity | under $10,000 | under $100,000 |
| Selling | flagged honeypot, or sells under 5% of buys | under 20 trades a day, or twice as many sells as buys |
| Top 10 wallets | over 60% | over 30% |
| Mint and freeze authority | enabled | enabled on a token with 500,000+ owners and $5M+ liquidity, such as a major stablecoin |
| Age | under 3 days | under 30 days |

Any red means **High risk**. Two yellows, or two things that could not be checked, mean **Be careful**. Missing data is always shown as unknown, never as passed.

The sell estimate treats all pools as one constant product pool and ignores fees. It is meant to show the size of the problem, not to quote a trade.

A clean result is not a promise that a token is safe, and nothing here is financial advice.

## Run it

You need Node 20 or newer and a CoinGecko Pro API key. There are no packages to install.

```bash
git clone https://github.com/frammawiliansyah/cektoken
cd cektoken
cp .env.example .env    # put your key in it
node --env-file=.env server.mjs
```

Open http://127.0.0.1:8788

## Deploy

The live server runs on AWS Lambda behind CloudFront. The API key is read from SSM Parameter Store (`/coingecko/api-key`). With AWS CLI access, update the code with:

```
./deploy.sh
```

## Tests

```bash
npm test
```

## Built for

The Long Tail hackathon (Consumer Apps track). Everything here was written from 1 December 2026 onwards.

Data powered by [CoinGecko](https://www.coingecko.com).
