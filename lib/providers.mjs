// Endpoint hosts are supplied by the operator or the trusted discovery client.
export const labels = Object.freeze(Object.fromEntries(
  'Mercury Venus Earth Mars Jupiter Saturn Uranus Neptune Pluto'.split(' ').map(key=>[key,key])
))
export const hosts = Object.seal({
  Mercury: 'mercury.invalid',
  Venus: 'venus.invalid',
  Earth: 'earth.invalid',
  EarthPage: 'earthpage.invalid',
  Mars: 'mars.invalid',
  MarsImages: 'marsimages.invalid',
  Jupiter: 'jupiter.invalid',
  JupiterMedia: 'jupitermedia.invalid',
  JupiterEmbed: 'jupiterembed.invalid',
  Saturn: 'saturn.invalid',
  SaturnImages: 'saturnimages.invalid',
  Uranus: 'uranus.invalid',
  UranusImages: 'uranusimages.invalid',
  Neptune: 'neptune.invalid',
  NeptuneImages: 'neptuneimages.invalid',
  Pluto: 'pluto.invalid',
})
export const configured = Boolean(globalThis.process?.env?.PREVIEWS_HOSTS)
if(configured){
 const entries=JSON.parse(globalThis.process.env.PREVIEWS_HOSTS)
 for(const [key,host] of Object.entries(entries)){
  if(!Object.hasOwn(hosts,key)||typeof host!=='string'||!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host))throw Error('Invalid source configuration')
  hosts[key]=host
 }
}
export const origin=key=>'https://'+hosts[key]

export function discoveryURL(label, {tmdb, season, episode}) {
  const tv = episode != null
  if (label === 'Earth') {
    const path=tv?'tv/'+tmdb+'/'+season+'/'+episode:'movie/'+tmdb
    return new URL(origin('Earth')+'/thumbnail/'+path+'/thumbnail.vtt')
  }
  if (label === 'Mercury') {
    const part = tv ? '/s' + season + '_e' + episode : ''
    return new URL(origin('Mercury')+'/storyboards/' + tmdb + part + '/thumbs.vtt')
  }
  if (label === 'Venus') {
    const part = tv ? '/' + season + '/' + episode : ''
    return new URL(origin('Venus')+'/thumbnails/providers/1/' + tmdb + part)
  }
}

// Only deterministic addresses belong in vttUrl. The other clients resolve
// the index on demand and validate the title before accepting the result.
export function httpCandidates(input) {
  const {tmdb,season,episode}=input
  const type=episode==null?'movie':'tv'
  const params=new URLSearchParams({type,tmdb})
  if(type==='tv'){params.set('season',season);params.set('episode',episode)}
  return [
    ...['Mercury','Venus','Earth'].map(source=>({source,vttUrl:discoveryURL(source,input).href})),
    {source:'Mars',resolver:'metadata',metadataUrl:origin('Mars')+'/api.php?'+params},
    {source:'Jupiter',resolver:'catalogue',detailsUrl:origin('Mercury')+'/api/details?id='+tmdb+'&type='+type}
  ]
}
