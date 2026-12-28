import { discoveryURL } from '../lib/providers.mjs'

const pending = new Map()

async function lookup(label, input) {
  const response = await fetch(discoveryURL(label, input), {
    redirect: 'manual', signal: AbortSignal.timeout(3500)
  })
  if(response.status===403)return {status:200,data:{source:label,delivery:'client',vttUrl:discoveryURL(label,input).href}}
  if (response.status === 404) return { status: 404, data: { source: label, error: 'missing' } }
  if (response.status !== 200) throw Error('upstream')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let size = 0, vtt = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 2000000) throw Error('size')
      vtt += decoder.decode(value, { stream: true })
    }
  } finally { await reader.cancel() }
  vtt += decoder.decode()
  if (!vtt.startsWith('WEBVTT') || !vtt.includes('#xywh=') || vtt.includes('?')) throw Error('unexpected VTT')
  return { status: 200, data: { source: label, vtt } }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    const match = /^\/v1\/(Mercury|Venus)\/(movie|tv)\/([1-9]\d{0,9})(?:\/(0|[1-9]\d{0,3})\/([1-9]\d{0,3}))?$/.exec(url.pathname)
    if (request.method !== 'GET' || url.search || !match || (match[2] === 'tv') !== !!match[4])
      return new Response(null, { status: 404 })
    const key = request.headers.get('CF-Connecting-IP') || 'local'
    const limit = await env.LOOKUPS.limit({ key })
    if (!limit.success) return Response.json({ error: 'rate_limit' }, {status: 429, headers: {'Retry-After':'60'}})
    const [, label, , tmdb, season, episode] = match
    const cache = caches.default
    const stored = await cache.match(url.href)
    if (stored) return stored
    try {
      if (!pending.has(url.href)) {
        const job = lookup(label, {tmdb, season, episode}).finally(() => pending.delete(url.href))
        pending.set(url.href, job)
      }
      const { status, data } = await pending.get(url.href)
      const result = Response.json(data, { status, headers: {'Access-Control-Allow-Origin':'*','Cache-Control': 'public, max-age=' + (status === 200 ? 3600 : 60)} })
      ctx.waitUntil(cache.put(url.href, result.clone()).catch(() => {}))
      return result
    } catch {
      return Response.json({ source: label, error: 'unavailable' }, { status: 502 })
    }
  }
}
