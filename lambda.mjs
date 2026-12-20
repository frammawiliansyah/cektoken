// Runs the unchanged Node server behind a Lambda Function URL.
let ready

async function load() {
  if (!process.env.COINGECKO_API_KEY) {
    const { SSMClient, GetParameterCommand } = await import('@aws-sdk/client-ssm')
    const out = await new SSMClient({}).send(
      new GetParameterCommand({ Name: process.env.KEY_PARAMETER, WithDecryption: true }),
    )
    process.env.COINGECKO_API_KEY = out.Parameter.Value
  }
  return (await import('./server.mjs')).server
}

export async function handler(event) {
  const headers = { ...event.headers }
  const secret = process.env.ORIGIN_SECRET
  // Once CloudFront is in front, direct calls to the function URL are refused.
  if (secret && headers['x-origin-secret'] !== secret) return { statusCode: 403, body: '' }
  // Never trust a client supplied address. CloudFront appends the real one last.
  const forwarded = secret ? headers['x-forwarded-for']?.split(',').pop().trim() : undefined
  headers['cf-connecting-ip'] = forwarded ?? event.requestContext.http.sourceIp

  const server = await (ready ??= load().catch((error) => { ready = undefined; throw error }))
  const query = event.rawQueryString ? `?${event.rawQueryString}` : ''
  const req = { method: event.requestContext.http.method, url: event.rawPath + query, headers, socket: {} }

  return new Promise((resolve) => {
    let statusCode = 200
    let responseHeaders = {}
    server.emit('request', req, {
      writeHead(status, values) { statusCode = status; responseHeaders = values },
      end(body = '') {
        resolve({ statusCode, headers: responseHeaders, body: Buffer.from(body).toString('base64'), isBase64Encoded: true })
      },
    })
  })
}
